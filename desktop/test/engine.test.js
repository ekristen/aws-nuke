'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const config = require('../src/engine/config');
const { parseLine, Tracker } = require('../src/engine/logparse');
const deps = require('../src/engine/deps');
const { fullNukeModel, keepFilters } = require('../src/engine/fullnuke');
const { Safety } = require('../src/engine/safety');
const { Run, buildArgs, assertRealRunAllowed, writeConfig } = require('../src/engine/runner');
const { FAKE_NUKE, ACCOUNT, tmp, fakeAccount, SAMPLE, clone } = require('./helpers');

const memStore = () => { const d = {}; return { get: (k) => d[k], set: (k, v) => { d[k] = v; } }; };

function runToEnd(r) { return new Promise((resolve) => { r.on('done', resolve); r.start(); }); }

function model(extra = {}) {
  return Object.assign({ regions: ['global', 'us-east-1'], blocklist: ['999999999999'], accounts: { [ACCOUNT]: { filters: {} } } }, extra);
}

test('config: validation catches the mistakes aws-nuke would refuse', () => {
  assert.deepStrictEqual(config.validate(model()), []);
  assert.ok(config.validate(model({ blocklist: [] })).some((e) => /blocklisted/.test(e)));
  assert.ok(config.validate(model({ blocklist: [ACCOUNT] })).some((e) => /blocklist/.test(e)));
  assert.ok(config.validate(model({ accounts: { 123: {} } })).some((e) => /12 digits/.test(e)));
  const yaml = config.build(model({ accounts: { [ACCOUNT]: { filters: { IAMRole: ['Admin', { type: 'glob', value: 'keep-*' }] } } } }));
  assert.match(yaml, /blocklist:/);
  assert.match(yaml, /type: glob/);
  assert.strictEqual(config.hash(yaml), config.hash(yaml));
});

test('log parser reads JSON and text item lines and summaries', () => {
  const j = parseLine(JSON.stringify({ msg: 'removed', owner: 'us-east-1', type: 'EC2VPC', name: 'vpc-1', state: 'finished', state_code: 8, 'prop:IsDefault': false }));
  assert.strictEqual(j.state, 'removed');
  assert.strictEqual(j.props.IsDefault, 'false');
  const t = parseLine('us-east-1 - EC2Subnet - subnet-1 - [VpcID: "vpc-1"] - waiting on dependencies (EC2Instance)');
  assert.strictEqual(t.state, 'waiting');
  assert.strictEqual(t.reason, 'EC2Instance');
  assert.deepStrictEqual(parseLine('Scan complete: 8 total, 6 nukeable, 2 filtered.'), { kind: 'scan-complete', total: 8, nukeable: 6, filtered: 2 });
  const tr = new Tracker();
  tr.push(j);
  assert.strictEqual(tr.list().length, 1);
});

test('dependency planning orders dependents first and never widens scope', () => {
  const items = [
    { region: 'us-east-1', type: 'EC2VPC', id: 'vpc-1', state: 'failed' },
    { region: 'us-east-1', type: 'EC2Subnet', id: 'subnet-1', state: 'would-remove' },
    { region: 'us-east-1', type: 'EC2Subnet', id: 'subnet-keep', state: 'filtered' },
  ];
  const waves = deps.planWaves(items);
  assert.ok(waves[0].some((i) => i.type === 'EC2Subnet'));
  assert.ok(waves[waves.length - 1].some((i) => i.type === 'EC2VPC'));
  const r = deps.resolveBlocked(items[0], items);
  assert.deepStrictEqual(r.deleteFirst.map((i) => i.id), ['subnet-1']);
  assert.deepStrictEqual(r.keptBecause.map((i) => i.id), ['subnet-keep']);
  assert.deepStrictEqual(deps.followUpTypes([items[0]], items), ['EC2Subnet', 'EC2VPC']);
  // A type that is not in the run is never added.
  assert.ok(!deps.followUpTypes([items[0]], items).includes('EC2Instance'));
});

test('full nuke keeps sign-in access and the signed-in role', () => {
  const m = fullNukeModel({ accountId: ACCOUNT, identity: { arn: `arn:aws:sts::${ACCOUNT}:assumed-role/Admin/swift` }, enabledRegions: ['us-east-1'] });
  assert.deepStrictEqual(m.regions, ['global', 'us-east-1']);
  const f = m.accounts[ACCOUNT].filters;
  assert.ok(f.IAMRole.includes('Admin'));
  assert.ok(f.IAMRole.some((x) => x.value === 'AWSReservedSSO_*'));
  assert.ok(keepFilters({ arn: `arn:aws:iam::${ACCOUNT}:user/ops/alice` }).IAMUserAccessKey.some((x) => x.value === 'alice'));
  assert.throws(() => fullNukeModel({ accountId: '1', identity: { arn: 'x' } }));
});

test('safety: games, launch code lockout and single-use tokens', () => {
  let now = 1000;
  const s = new Safety(memStore(), () => now);
  assert.strictEqual(s.issueToken('run.real', 'a', {}).ok, false);
  const t = s.issueToken('run.real', 'a', { game: 'keys' });
  assert.ok(t.ok);
  assert.strictEqual(s.consumeToken(t.token, 'run.real', 'b'), false);
  const t2 = s.issueToken('run.real', 'a', { game: 'keys' });
  assert.strictEqual(s.consumeToken(t2.token, 'run.real', 'a'), true);
  assert.strictEqual(s.consumeToken(t2.token, 'run.real', 'a'), false);
  assert.throws(() => s.setLaunchCode('12'));
  assert.ok(s.setLaunchCode('48151623').ok);
  for (let i = 0; i < 4; i++) assert.strictEqual(s.issueToken('run.full-nuke', 'x', { game: 'launch', code: '00000000' }).ok, false);
  const locked = s.issueToken('run.full-nuke', 'x', { game: 'launch', code: '00000000' });
  assert.ok(locked.locked);
  assert.strictEqual(s.issueToken('run.full-nuke', 'x', { game: 'launch', code: '48151623' }).ok, false);
  now += 60 * 60 * 1000 + 1;
  assert.ok(s.issueToken('run.full-nuke', 'x', { game: 'launch', code: '48151623' }).ok);
});

test('runner refuses real runs of a real binary in automated environments', () => {
  assert.throws(() => assertRealRunAllowed('/usr/local/bin/aws-nuke', { CI: 'true' }));
  assert.doesNotThrow(() => assertRealRunAllowed(FAKE_NUKE, { CI: 'true' }));
  const a = buildArgs({ configPath: 'c.yaml', real: true, include: ['EC2VPC'] });
  assert.ok(a.includes('--no-dry-run') && a.includes('wait-on-dependencies') && a.includes('json'));
  assert.ok(!buildArgs({ configPath: 'c.yaml' }).includes('--no-dry-run'));
});

test('dry run against the fake engine lists everything and deletes nothing', async () => {
  const dir = tmp();
  const state = fakeAccount(dir, clone(SAMPLE));
  const cfg = writeConfig(dir, config.build(model()), model());
  const res = await runToEnd(new Run({ bin: FAKE_NUKE, configPath: cfg, env: { FAKE_AWS_STATE: state } }));
  assert.strictEqual(res.code, 0);
  assert.strictEqual(res.items.length, SAMPLE.length);
  assert.ok(res.items.every((i) => i.state === 'would-remove'));
  assert.strictEqual(JSON.parse(fs.readFileSync(state)).resources.length, SAMPLE.length);
});

test('real run on the fake engine deletes blockers first with a follow-up pass', async () => {
  const dir = tmp();
  const state = fakeAccount(dir, clone(SAMPLE));
  const m = model({ accounts: { [ACCOUNT]: { filters: { IAMRole: ['Admin'] } } } });
  const cfg = writeConfig(dir, config.build(m), m);
  const r = new Run({ bin: FAKE_NUKE, configPath: cfg, real: true, maxWaitRetries: 0, env: { FAKE_AWS_STATE: state } });
  const passes = [];
  r.on('dependency-pass', (p) => passes.push(p));
  const res = await runToEnd(r);
  assert.strictEqual(res.code, 0, JSON.stringify(res.items));
  assert.ok(passes.length >= 1);
  assert.ok(passes[0].types.includes('EC2VPC'));
  const left = JSON.parse(fs.readFileSync(state)).resources.map((x) => x.id);
  assert.deepStrictEqual(left, ['Admin']);
});

test('follow-up pass stays inside --include', async () => {
  const dir = tmp();
  const state = fakeAccount(dir, clone(SAMPLE));
  const cfg = writeConfig(dir, config.build(model()), model());
  const r = new Run({ bin: FAKE_NUKE, configPath: cfg, real: true, include: ['EC2VPC'], maxWaitRetries: 0, env: { FAKE_AWS_STATE: state } });
  const passes = [];
  r.on('dependency-pass', (p) => passes.push(p));
  const res = await runToEnd(r);
  assert.notStrictEqual(res.code, 0);
  for (const p of passes) assert.deepStrictEqual(p.types, ['EC2VPC']);
  const left = JSON.parse(fs.readFileSync(state)).resources.map((x) => x.id);
  assert.ok(left.includes('vpc-1') && left.includes('subnet-1') && left.includes('i-1'));
});

test('dependencies data was extracted from the aws-nuke registry', () => {
  const d = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'dependencies.json'), 'utf8'));
  assert.ok(Object.keys(d.dependsOn).length > 20);
});

test('config: every filter type, presets, settings and endpoints survive a YAML round trip', () => {
  const config = require('../src/engine/config');
  const meta = require('../data/resource-meta.json');
  const m = config.emptyModel('123456789012');
  m.presets.sso = { filters: { IAMRole: [{ type: 'glob', value: 'AWSReserved*' }] } };
  m.accounts['123456789012'].presets = ['sso'];
  m.accounts['123456789012'].filters = {
    __global__: [{ property: 'tag:keep', type: 'In', values: ['yes', 'true'] }],
    EC2Image: [{ property: 'CreationDate', type: 'dateOlderThanNow', value: '-24h', invert: true }],
    S3Bucket: [{ type: 'prefix', value: 'logs-' }, { type: 'suffix', value: '-tf', group: 'g1' }, { property: 'Name', type: 'NotIn', values: ['a'] }],
  };
  m.accounts['123456789012'].resourceTypes = { includes: [], excludes: ['S3Object'] };
  m.resourceTypes.alternatives = ['AWS::EC2::VPC'];
  m.settings = { EC2Instance: { DisableDeletionProtection: true, DisableStopProtection: false } };
  m.endpoints = [{ region: 'demo10', tlsInsecureSkipVerify: true, services: [{ service: 'ec2', url: 'https://example.test/ec2' }] }];
  m.bypassAliasCheckAccounts = ['123456789012'];
  const yaml = config.build(m, meta);
  assert.match(yaml, /DisableDeletionProtection: true/);
  assert.doesNotMatch(yaml, /DisableStopProtection/);
  const back = config.fromYaml(yaml);
  assert.deepEqual(back.accounts['123456789012'].filters, m.accounts['123456789012'].filters);
  assert.deepEqual(back.presets, m.presets);
  assert.deepEqual(back.endpoints, m.endpoints);
  assert.deepEqual(back.resourceTypes.alternatives, ['AWS::EC2::VPC']);
  assert.equal(config.build(back, meta), yaml);
});

test('config: validation catches bad rules, missing presets and unknown settings', () => {
  const config = require('../src/engine/config');
  const meta = require('../data/resource-meta.json');
  const m = config.emptyModel('123456789012');
  m.accounts['123456789012'].presets = ['nope'];
  m.accounts['123456789012'].filters = { EC2Image: [{ type: 'dateOlderThanNow', value: 'yesterday' }], IAMRole: [{ type: 'In', values: [] }], X: [{ type: 'regex', value: '(' }] };
  m.settings = { EC2Instance: { Explode: true } };
  m.endpoints = [{ region: 'r', services: [{ service: 'ec2', url: 'ftp://x' }] }];
  const errs = config.validate(m, meta).join('\n');
  for (const want of ['preset "nope"', 'not a duration', 'needs at least one value', 'not valid', 'no setting called Explode', 'http://']) assert.ok(errs.includes(want), want);
});

test('config: legacy feature flags import as settings', () => {
  const config = require('../src/engine/config');
  const m = config.fromYaml('regions: [global]\naccount-blocklist: ["111111111111"]\nfeature-flags:\n  disable-deletion-protection:\n    RDSInstance: true\n  disable-ec2-instance-stop-protection: true\naccounts:\n  "123456789012": {}\n');
  assert.deepEqual(m.blocklist, ['111111111111']);
  assert.equal(m.settings.RDSInstance.DisableDeletionProtection, true);
  assert.equal(m.settings.EC2Instance.DisableStopProtection, true);
});

test('filter matching follows libnuke, including groups', () => {
  const fm = require('../src/engine/filtermatch');
  const now = Date.parse('2026-12-15T12:00:00Z');
  const items = [
    { type: 'S3Bucket', id: 'logs-1', props: { 'tag:env': 'dev', 'tag:team': 'a' } },
    { type: 'S3Bucket', id: 'data-tf', props: { 'tag:env': 'dev', 'tag:team': 'b' } },
    { type: 'EC2Image', id: 'ami-old', props: { CreationDate: '2026-12-01T00:00:00Z' } },
    { type: 'EC2Image', id: 'ami-new', props: { CreationDate: '2026-12-15T11:00:00Z' } },
  ];
  const ids = (r) => r.kept.map((i) => i.id).sort();
  assert.deepEqual(ids(fm.apply({ S3Bucket: [{ type: 'prefix', value: 'logs-' }] }, items, { now })), ['logs-1']);
  assert.deepEqual(ids(fm.apply({ S3Bucket: [{ type: 'suffix', value: '-tf' }] }, items, { now })), ['data-tf']);
  assert.deepEqual(ids(fm.apply({ __global__: [{ property: 'tag:env', type: 'In', values: ['dev'] }] }, items, { now })), ['data-tf', 'logs-1']);
  assert.deepEqual(ids(fm.apply({ EC2Image: [{ property: 'CreationDate', type: 'dateOlderThanNow', value: '-24h' }] }, items, { now })), ['ami-old']);
  assert.deepEqual(ids(fm.apply({ EC2Image: [{ property: 'CreationDate', type: 'dateOlderThanNow', value: '-24h', invert: true }] }, items, { now })), ['ami-new']);
  const grouped = { S3Bucket: [{ property: 'tag:env', value: 'dev', group: 'g1' }, { property: 'tag:team', value: 'a', group: 'g2' }] };
  assert.deepEqual(ids(fm.apply(grouped, items, { now })), ['data-tf', 'logs-1']);
  assert.deepEqual(ids(fm.apply(grouped, items, { now, groups: true })), ['logs-1']);
});

test('run options become aws-nuke flags', () => {
  const { buildArgs } = require('../src/engine/runner');
  const a = buildArgs({ configPath: 'c.yaml', filterGroups: true, parallelQueries: 4, runSleepDelay: 10, noAliasCheck: true, maxWaitRetries: 7 });
  assert.ok(a.join(' ').includes('--feature-flag filter-groups'));
  assert.ok(a.join(' ').includes('--parallel-queries 4'));
  assert.ok(a.join(' ').includes('--run-sleep-delay 10s'));
  assert.ok(a.includes('--no-alias-check'));
  assert.ok(a.join(' ').includes('--max-wait-retries 7'));
});
