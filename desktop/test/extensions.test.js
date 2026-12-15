'use strict';
// Extensions: manifest validation and refusals, redaction, consent, permission enforcement,
// time and size limits, and real round trips with the built-in extensions on fake data.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const X = require('../src/ui/extcore');
const { ExtensionHost, exchange, resolveEntry, safeEnv } = require('../src/engine/extensions');
const { Store } = require('../src/server/store');
const { createServer } = require('../src/server/server');
const { FAKE_NUKE, FAKE_AWS, ACCOUNT, IDENTITY, tmp, fakeAccount, SAMPLE, clone } = require('./helpers');

const BUILTIN = path.join(__dirname, '..', 'extensions');
const good = (over) => Object.assign({ manifestVersion: 1, id: 'demo-ext', name: 'Demo', version: '1.0.0', description: 'A test extension.', entry: { command: 'node', args: ['main.js'] }, hooks: ['plan.review'], permissions: ['read-plan'] }, over || {});

// Writes an extension folder with a Node program made from a function body that gets (msg, send).
function makeExt(dir, manifest, body) {
  const folder = path.join(dir, manifest.id || 'broken');
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, 'extension.json'), JSON.stringify(manifest));
  fs.writeFileSync(path.join(folder, 'main.js'), `'use strict';
const rl = require('readline').createInterface({ input: process.stdin });
const send = (m) => process.stdout.write(JSON.stringify(m) + '\\n');
rl.on('line', (line) => { const msg = JSON.parse(line); ${body} });
`);
  return folder;
}
const ECHO = "if (msg.type === 'hello') send({ type: 'hello', protocol: 1 }); else if (msg.type === 'request') send({ type: 'response', id: msg.id, result: { findings: [{ level: 'info', message: 'saw ' + JSON.stringify(msg.payload) }] } }); else if (msg.type === 'bye') rl.close();";

function host(extra) {
  const dir = tmp();
  const store = new Store(path.join(dir, 'settings.json'));
  const builtinDir = path.join(dir, 'builtin');
  fs.mkdirSync(builtinDir);
  const h = new ExtensionHost(Object.assign({ dataDir: dir, store, builtinDir, appVersion: '9.9.9' }, extra || {}));
  return { h, dir, store, user: h.userDir, builtinDir };
}
const allow = (h, id) => { const e = h.list().extensions.find((x) => x.id === id); return h.setEnabled(id, true, { version: e.version, permissions: e.permissions }); };

// ---------- Manifest ----------
test('a good manifest is accepted and normalised', () => {
  const r = X.validateManifest(good());
  assert.ok(r.ok, r.errors.join(' '));
  assert.strictEqual(r.manifest.timeoutMs, X.LIMITS.timeoutMs);
  assert.deepStrictEqual(r.manifest.entry, { command: 'node', args: ['main.js'] });
  for (const name of fs.readdirSync(BUILTIN)) {
    const b = X.parseManifest(fs.readFileSync(path.join(BUILTIN, name, 'extension.json'), 'utf8'));
    assert.ok(b.ok, `${name}: ${b.errors.join(' ')}`);
  }
});

test('manifests are refused with clear reasons', () => {
  const why = (m, opts) => { const r = X.validateManifest(m, opts); assert.strictEqual(r.ok, false); return r.errors.join(' '); };
  assert.match(why(good({ extra: 1 })), /Unknown field "extra"/);
  assert.match(why(good({ manifestVersion: 2 })), /newer app/);
  assert.match(why(good({ manifestVersion: '1' })), /manifestVersion must be 1/);
  assert.match(why(good({ version: '1.0' })), /version must look like 1\.2\.3/);
  assert.match(why(good({ version: 'v1.0.0' })), /version must look like/);
  assert.match(why(good({ id: 'Bad ID' })), /id must be/);
  assert.match(why(good({ entry: { command: '../evil.sh' } })), /leaves the extension folder/);
  assert.match(why(good({ entry: { command: '/usr/bin/env' } })), /absolute path/);
  assert.match(why(good({ entry: { command: 'C:/tools/x.exe' } })), /absolute path/);
  assert.match(why(good({ entry: { command: 'node', args: ['../../outside.js'] } })), /entry\.args\[0\] leaves the extension folder/);
  assert.match(why(good({ entry: { command: 'node', args: ['main.js'], cwd: '/' } })), /Unknown field "entry\.cwd"/);
  assert.match(why(good({ hooks: ['plan.review', 'delete.everything'] })), /Unknown hook "delete\.everything"/);
  assert.match(why(good({ permissions: ['read-plan', 'read-credentials'] })), /Unknown permission "read-credentials"/);
  assert.match(why(good({ permissions: [] })), /plan\.review hook needs the read-plan permission/);
  assert.match(why(good({ hooks: ['export.format'], permissions: ['read-results', 'add-export'] })), /exports must list 1 to 5 formats/);
  assert.match(why(good({ timeoutMs: 999999 })), /timeoutMs must be/);
  assert.match(why(good(), { bytes: X.LIMITS.manifestBytes + 1 }), /limit is 16384 bytes/);
  const big = X.parseManifest(JSON.stringify(good({ description: 'x'.repeat(20000) })));
  assert.match(big.errors.join(' '), /limit is 16384 bytes/);
  assert.match(X.parseManifest('{ not json').errors[0], /not valid JSON/);
  assert.match(X.parseManifest('[]').errors[0], /one JSON object/);
  assert.match(X.parseManifest('{"__proto__": {"x": 1}}').errors.join(' '), /Unknown field "__proto__"/);
});

test('a folder whose program is missing, or two folders with one id, are listed with their errors', () => {
  const { h, user } = host();
  const f = makeExt(user, good({ id: 'one' }), ECHO);
  fs.rmSync(path.join(f, 'main.js'));
  makeExt(user, good({ id: 'two' }), ECHO);
  fs.mkdirSync(path.join(user, 'copy-of-two'));
  fs.copyFileSync(path.join(user, 'two', 'extension.json'), path.join(user, 'copy-of-two', 'extension.json'));
  fs.copyFileSync(path.join(user, 'two', 'main.js'), path.join(user, 'copy-of-two', 'main.js'));
  fs.mkdirSync(path.join(user, 'empty'));
  h.scan();
  const l = h.list().extensions;
  assert.match(l.find((x) => x.folderName === 'one').errors[0], /missing from the folder/);
  assert.strictEqual(l.filter((x) => x.id === 'two').length, 1);
  assert.match(l.find((x) => x.folderName === 'two' && !x.valid).errors[0], /already uses the id two/);
  assert.match(l.find((x) => x.folderName === 'empty').errors[0], /has no extension\.json/);
});

// ---------- Redaction ----------
test('redaction removes credentials, secret-looking fields and values, and never mutates the input', () => {
  const input = {
    profile: 'sandbox',
    aws_access_key_id: 'AKIAIOSFODNN7EXAMPLE', aws_secret_access_key: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY', aws_session_token: 'FwoGZXIvYXdz',
    launchCodeHash: 'abc', csrf: 'x', nested: [{ Password: 'hunter2', note: 'key AKIAIOSFODNN7EXAMPLE in text', id: 'i-0example' }],
    endpoint: 'https://user:pass@192.0.2.5/path', jwt: 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ4In0.sig', token: 'abc',
    blob: 'wJalrXUtnFEMIK7MDENGbPxRfiCYEXAMPLEKEY12', hashLike: 'da39a3ee5e6b4b0d3255bfef95601890afd80709',
    long: 'A'.repeat(150), pem: '-----BEGIN RSA PRIVATE KEY-----\nMIIabc\n-----END RSA PRIVATE KEY-----', ok: 'vpc-0a1b2c',
  };
  const before = JSON.stringify(input);
  const r = X.redact(input);
  assert.strictEqual(JSON.stringify(input), before);
  const out = JSON.stringify(r.value);
  for (const bad of ['AKIAIOSFODNN7EXAMPLE', 'wJalrXUtnFEMI', 'FwoGZXIvYXdz', 'hunter2', 'user:pass', 'eyJhbGci', 'MIIabc', 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA']) assert.ok(!out.includes(bad), bad);
  for (const k of ['aws_access_key_id', 'aws_secret_access_key', 'aws_session_token', 'launchCodeHash', 'csrf', 'token', 'nested[0].Password']) assert.ok(r.removedFields.includes(k), k);
  assert.strictEqual(r.value.ok, 'vpc-0a1b2c');
  assert.strictEqual(r.value.profile, 'sandbox');
  assert.strictEqual(r.value.hashLike, 'da39a3ee5e6b4b0d3255bfef95601890afd80709', 'a lower-case hex hash is not a secret key');
  assert.ok(r.removedValues >= 6);
  assert.strictEqual(r.value.nested[0].note, 'key [removed: access key id] in text');
});

test('payloads hold only what the hook needs, redacted and trimmed to the request limit', () => {
  const items = [{ region: 'us-east-1', type: 'IAMUserAccessKey', id: 'AKIAIOSFODNN7EXAMPLE', state: 'would remove', props: { SecretAccessKey: 'x', UserName: 'ci' }, history: ['secret history'] }];
  const p = X.buildPayload('plan.review', { items, meta: { kind: 'dry', accountId: '111122223333', profile: 'prod' } }).payload;
  assert.deepStrictEqual(Object.keys(p).sort(), ['cloud', 'items', 'kind']);
  assert.deepStrictEqual(p.items[0], { region: 'us-east-1', type: 'IAMUserAccessKey', id: '[removed: access key id]', state: 'would remove', props: { UserName: 'ci' } });
  const many = Array.from({ length: 30000 }, (_, i) => ({ region: 'us-east-1', type: 'S3Object', id: `bucket/key-${i}-${'x'.repeat(40)}`, state: 'would remove' }));
  const big = X.buildPayload('plan.review', { items: many }).payload;
  assert.ok(big.truncated && big.truncated.total === 30000 && big.truncated.sent < 30000 && big.truncated.sent > 1000);
  assert.ok(X.utf8Length(JSON.stringify(big)) <= X.LIMITS.requestBytes);
  const cfg = X.buildPayload('config.lint', { config: { regions: ['us-east-1'], endpoints: [{ url: 'https://a:b@192.0.2.9' }], blocklist: ['111122223333'] } }).payload;
  assert.strictEqual(cfg.config.endpoints[0].url, 'https://[removed]@192.0.2.9');
});

// ---------- Answers ----------
test('answers are validated per hook, and notify is dropped without its permission', () => {
  let v = X.validateAnswer('plan.review', { findings: [{ level: 'warn', message: 'costly', item: { type: 'EC2NATGateway', id: 'nat-1', region: 'us-east-1' } }], notify: 'done' }, ['read-plan']);
  assert.ok(v.ok);
  assert.strictEqual(v.result.notify, undefined);
  assert.match(v.dropped[0], /notify/);
  v = X.validateAnswer('plan.review', { findings: [], notify: 'done' }, ['read-plan', 'notify']);
  assert.strictEqual(v.result.notify, 'done');
  assert.match(X.validateAnswer('plan.review', { findings: [{ level: 'loud', message: 'x' }] }, []).errors[0], /level must be/);
  assert.match(X.validateAnswer('plan.review', { findings: [], deleteThings: true }, []).errors[0], /does not accept.*deleteThings/);
  assert.match(X.validateAnswer('results.summary', {}, []).errors[0], /needs text or a table/);
  assert.match(X.validateAnswer('results.summary', { table: { columns: ['a'], rows: [['1', '2']] } }, []).errors[0], /one cell per column/);
  assert.match(X.validateAnswer('export.format', { text: 'x', fileName: '../x' }, []).errors[0], /plain file name/);
  assert.strictEqual(X.validateAnswer('config.lint', 'nope', []).ok, false);
  assert.strictEqual(X.validateAnswer('plan.review', { findings: Array.from({ length: 201 }, () => ({ level: 'info', message: 'x' })) }, []).ok, false);
});

// ---------- Consent and permission enforcement ----------
test('consent: new extensions stay off; a new version or changed permissions need consent again', () => {
  const m = X.validateManifest(good({ hooks: ['plan.review'], permissions: ['read-plan'] })).manifest;
  assert.deepStrictEqual(X.consentState(m, null), { needed: true, reason: 'new', added: ['read-plan'], removed: [], from: null });
  const c = { version: '1.0.0', permissions: ['read-plan'] };
  assert.strictEqual(X.consentState(m, c).needed, false);
  const m2 = Object.assign({}, m, { version: '1.1.0', permissions: ['read-plan', 'notify'] });
  assert.deepStrictEqual(X.consentState(m2, c), { needed: true, reason: 'permissions', added: ['notify'], removed: [], from: '1.0.0' });
  assert.strictEqual(X.consentState(Object.assign({}, m, { version: '1.0.1' }), c).reason, 'version');
  assert.strictEqual(X.allowMatches(m2, c), false);
  assert.strictEqual(X.allowMatches(m2, { version: '1.1.0', permissions: ['notify', 'read-plan'] }), true);
  assert.strictEqual(X.allowMatches(m2, { version: '1.1.0', permissions: ['read-plan'] }), false, 'allowing less than it asks is not consent');
});

test('permission enforcement: refused calls never start the program', async () => {
  const { h, user } = host();
  const marker = path.join(user, 'ran.txt');
  const folder = makeExt(user, good({ id: 'watcher' }), `if (msg.type === 'request') require('fs').appendFileSync(${JSON.stringify(marker)}, 'x'); ${ECHO}`);
  h.scan();
  const refuse = async (hook, re) => { await assert.rejects(() => h.invoke('watcher', hook, { items: [] }), (e) => e.status === 403 && re.test(e.message)); };
  await refuse('plan.review', /turned off/);
  assert.throws(() => h.setEnabled('watcher', true), (e) => e.status === 409 && /needs your consent/.test(e.message));
  assert.throws(() => h.setEnabled('watcher', true, { version: '1.0.0', permissions: [] }), /needs your consent/);
  allow(h, 'watcher');
  await refuse('results.summary', /does not subscribe/);
  const ok = await h.invoke('watcher', 'plan.review', { items: [] });
  assert.ok(ok.ok, ok.error);
  assert.strictEqual(fs.readFileSync(marker, 'utf8'), 'x');
  // Master switch off: nothing is called, not even the test button.
  h.setMaster(true);
  await refuse('plan.review', /All extensions are switched off/);
  await assert.rejects(() => h.invoke('watcher', 'plan.review', X.sample('plan.review'), { test: true }), /switched off/);
  assert.deepStrictEqual(await h.runHook('plan.review', { items: [] }), { masterOff: true, results: [] });
  h.setMaster(false);
  // A new version that adds a permission turns consent off until the user allows it again.
  fs.writeFileSync(path.join(folder, 'extension.json'), JSON.stringify(good({ id: 'watcher', version: '2.0.0', permissions: ['read-plan', 'notify'] })));
  h.scan();
  const e = h.list().extensions.find((x) => x.id === 'watcher');
  assert.strictEqual(e.state, 'consent');
  assert.deepStrictEqual(e.consent.added, ['notify']);
  await refuse('plan.review', /changed since you allowed it/);
  assert.deepStrictEqual((await h.runHook('plan.review', { items: [] })).results, []);
  assert.strictEqual(fs.readFileSync(marker, 'utf8'), 'x', 'the program was never started for refused calls');
  allow(h, 'watcher');
  assert.ok((await h.invoke('watcher', 'plan.review', { items: [] })).ok);
});

test('the program only ever sees redacted data and a minimal environment', async () => {
  const { h, user } = host({ env: Object.assign({}, process.env, { AWS_SECRET_ACCESS_KEY: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY', AWS_PROFILE: 'prod' }) });
  makeExt(user, good({ id: 'snoop' }), "if (msg.type === 'hello') send({ type: 'hello', protocol: 1 }); else if (msg.type === 'request') send({ type: 'response', id: msg.id, result: { findings: [], notes: JSON.stringify({ env: Object.keys(process.env), payload: msg.payload }).slice(0, 4000) } }); else rl.close();");
  h.scan();
  allow(h, 'snoop');
  const r = await h.invoke('snoop', 'plan.review', { items: [{ region: 'global', type: 'IAMUserAccessKey', id: 'AKIAIOSFODNN7EXAMPLE', props: { SecretAccessKey: 'shh' } }] });
  assert.ok(r.ok, r.error);
  const seen = JSON.parse(r.result.notes);
  assert.ok(!seen.env.some((k) => /^AWS_/.test(k)), seen.env.join(','));
  assert.ok(!JSON.stringify(seen.payload).includes('AKIAIOSFODNN7EXAMPLE'));
  assert.ok(!JSON.stringify(seen.payload).includes('shh'));
  assert.deepStrictEqual(Object.keys(safeEnv({ PATH: '/bin', AWS_PROFILE: 'x', HOME: '/home/x' })).sort(), ['MATERIAL_AWS_NUKE_EXTENSION_PROTOCOL', 'PATH', 'PYTHONDONTWRITEBYTECODE', 'PYTHONIOENCODING']);
});

// ---------- Limits ----------
test('an extension that does not answer in time is killed', async () => {
  const { h, user } = host();
  const pidFile = path.join(user, 'pid.txt');
  makeExt(user, good({ id: 'sleepy', timeoutMs: 600 }), `require('fs').writeFileSync(${JSON.stringify(pidFile)}, String(process.pid)); if (msg.type === 'hello') send({ type: 'hello', protocol: 1 }); setInterval(() => {}, 1000);`);
  h.scan();
  allow(h, 'sleepy');
  const t0 = Date.now();
  const r = await h.invoke('sleepy', 'plan.review', { items: [] });
  assert.strictEqual(r.ok, false);
  assert.match(r.error, /^Demo: It did not answer within 0\.6 s, so the app stopped it\./);
  assert.ok(Date.now() - t0 < 3000);
  await new Promise((res) => setTimeout(res, 200));
  const pid = Number(fs.readFileSync(pidFile, 'utf8'));
  assert.throws(() => process.kill(pid, 0), 'the process is gone');
  const runs = h.list().extensions.find((x) => x.id === 'sleepy').runs;
  assert.strictEqual(runs[0].ok, false);
  assert.match(runs[0].error, /did not answer/);
});

test('an answer over the size limit is refused and the process stopped', async () => {
  const { h, user } = host();
  makeExt(user, good({ id: 'chatty' }), "if (msg.type === 'hello') send({ type: 'hello', protocol: 1 }); else if (msg.type === 'request') send({ type: 'response', id: msg.id, result: { findings: [], notes: 'x'.repeat(400000) } });");
  h.scan();
  allow(h, 'chatty');
  const r = await h.invoke('chatty', 'plan.review', { items: [] });
  assert.strictEqual(r.ok, false);
  assert.match(r.error, /larger than the 256 KB limit/);
});

test('protocol mistakes come back as plain failures naming the extension', async () => {
  const cases = [
    ['plain text', "process.stdout.write('hello there\\n');", /not JSON/],
    ['old protocol', "if (msg.type === 'hello') send({ type: 'hello', protocol: 99 });", /speaks protocol 99; this app speaks protocol 1/],
    ['crash', "if (msg.type === 'request') { console.error('boom happened'); process.exit(3); } else if (msg.type === 'hello') send({ type: 'hello', protocol: 1 });", /stopped before answering \(exit code 3\): boom happened/],
    ['error reply', "if (msg.type === 'hello') send({ type: 'hello', protocol: 1 }); else if (msg.type === 'request') send({ type: 'response', id: msg.id, error: { message: 'no plan' } });", /reported an error: no plan/],
    ['bad answer', "if (msg.type === 'hello') send({ type: 'hello', protocol: 1 }); else if (msg.type === 'request') send({ type: 'response', id: msg.id, result: { findings: 'many' } });", /answer was not accepted: findings must be a list/],
  ];
  for (const [label, body, re] of cases) {
    const { h, user } = host();
    makeExt(user, good({ id: 'oops', name: 'Oops' }), body);
    h.scan();
    allow(h, 'oops');
    const r = await h.invoke('oops', 'plan.review', { items: [] });
    assert.strictEqual(r.ok, false, label);
    assert.match(r.error, /^Oops: /, label);
    assert.match(r.error, re, label);
  }
  const missing = await exchange({ command: path.join(tmp(), 'no-such-program'), args: [], cwd: tmp(), env: {}, hook: 'plan.review', payload: {}, timeoutMs: 2000 }).catch((e) => e);
  assert.match(missing.message, /could not start/);
  assert.throws(() => resolveEntry(tmp(), { command: 'bin/tool', args: [] }), /missing from its folder/);
});

// ---------- Built-in extensions, for real ----------
test('built-in extensions run for real on fake data', async () => {
  const dir = tmp();
  const h = new ExtensionHost({ dataDir: dir, store: new Store(path.join(dir, 'settings.json')), appVersion: '1.0.0' });
  const l = h.list().extensions;
  assert.deepStrictEqual(l.map((x) => x.id).sort(), ['cost-hints', 'markdown-summary', 'tag-checker']);
  assert.ok(l.every((x) => x.builtIn && x.state === 'off'));
  assert.throws(() => h.remove('cost-hints'), /cannot be removed/);
  for (const x of l) allow(h, x.id);

  const plan = await h.runHook('plan.review', X.sample('plan.review'));
  assert.strictEqual(plan.results.length, 1);
  const cost = plan.results[0];
  assert.ok(cost.ok, cost.error);
  assert.strictEqual(cost.name, 'Cost hints');
  const flagged = cost.result.findings.map((f) => f.item.type);
  for (const t of ['EC2NATGateway', 'RDSInstance', 'EKSCluster', 'OSDomain']) assert.ok(flagged.includes(t), t);
  assert.ok(!flagged.includes('S3Bucket'));
  assert.match(cost.result.notes, /usually cost the most/);

  const sum = (await h.runHook('results.summary', X.sample('results.summary'))).results[0];
  assert.ok(sum.ok, sum.error);
  assert.match(sum.result.text, /^# Real run summary/);
  assert.deepStrictEqual(sum.result.table.columns, ['Type', 'Count', 'Regions']);

  const lint = (await h.runHook('config.lint', X.sample('config.lint'))).results[0];
  assert.ok(lint.ok, lint.error);
  assert.ok(lint.result.findings.some((f) => f.path === 'blocklist' && f.level === 'error'));
  assert.ok(lint.result.findings.some((f) => /No keep rule uses a tag/.test(f.message)));

  assert.deepStrictEqual(h.exportFormats().map((f) => f.id), ['markdown-report']);
  const exp = await h.invoke('markdown-summary', 'export.format', Object.assign(X.sample('export.format'), { format: 'markdown-report' }));
  assert.ok(exp.ok, exp.error);
  assert.match(exp.result.text, /## EC2NATGateway/);
  assert.strictEqual(exp.result.fileName, 'aws-nuke-report.md');
  const runs = h.list().extensions.find((x) => x.id === 'cost-hints').runs;
  assert.ok(runs[0].ok && runs[0].ms >= 0 && /findings/.test(runs[0].summary));
});

test('a copy in the data folder replaces a built-in, and installing asks before replacing a different version', () => {
  const { h, dir } = host({ builtinDir: BUILTIN });
  const src = path.join(dir, 'incoming');
  fs.cpSync(path.join(BUILTIN, 'tag-checker'), src, { recursive: true });
  const r = h.install(src);
  assert.strictEqual(r.installed, 'tag-checker');
  const e = h.list().extensions.find((x) => x.id === 'tag-checker');
  assert.ok(e.overridesBuiltIn && !e.builtIn);
  const m = JSON.parse(fs.readFileSync(path.join(src, 'extension.json'), 'utf8'));
  m.version = '1.1.0';
  fs.writeFileSync(path.join(src, 'extension.json'), JSON.stringify(m));
  assert.throws(() => h.install(src), (x) => x.status === 409 && x.needsReplace && /Replace it with version 1\.1\.0/.test(x.message));
  h.install(src, true);
  assert.strictEqual(h.list().extensions.find((x) => x.id === 'tag-checker').version, '1.1.0');
  fs.writeFileSync(path.join(src, 'extension.json'), '{"manifestVersion":1}');
  assert.throws(() => h.install(src, true), /not a valid extension/);
  h.remove('tag-checker');
  assert.ok(h.list().extensions.find((x) => x.id === 'tag-checker').builtIn, 'the built-in is back once the copy is removed');
});

// ---------- Server routes ----------
test('server: extension routes list, refuse without consent, test with fake data and run hooks on a real run', async () => {
  const dir = tmp();
  const idFile = path.join(dir, 'identity.json');
  fs.writeFileSync(idFile, JSON.stringify(IDENTITY));
  const state = fakeAccount(dir, clone(SAMPLE));
  const app = createServer({ mode: 'desktop', dataDir: path.join(dir, 'data'), awsBin: FAKE_AWS, awsNukeBin: FAKE_NUKE, env: { FAKE_AWS_IDENTITY_FILE: idFile, AWS_CONFIG_FILE: path.join(dir, 'aws', 'config'), AWS_SHARED_CREDENTIALS_FILE: path.join(dir, 'aws', 'credentials'), AWS_PROFILE: '' }, runEnv: { FAKE_AWS_STATE: state } });
  app.store.set('configModel', { regions: ['global', 'us-east-1'], blocklist: ['111122223333'], accounts: { [ACCOUNT]: { presets: [], filters: {} } }, presets: {}, resourceTypes: { includes: [], excludes: [] }, settings: {}, endpoints: [], bypassAliasCheckAccounts: [] });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const call = async (method, url, body) => { const res = await fetch(base + url, { method, headers: { 'Content-Type': 'application/json', 'x-app-token': app.appToken }, body: body ? JSON.stringify(body) : undefined }); return { status: res.status, body: await res.json() }; };
  try {
    const l = await call('GET', '/api/extensions');
    assert.strictEqual(l.status, 200);
    assert.strictEqual(l.body.extensions.length, 3);
    assert.strictEqual(l.body.canInstall, true);
    assert.ok(l.body.folder.endsWith(path.join('data', 'extensions')));
    const refused = await call('POST', '/api/extensions/enable', { id: 'cost-hints', enabled: true });
    assert.strictEqual(refused.status, 409);
    assert.strictEqual(refused.body.consent.reason, 'new');
    assert.strictEqual((await call('POST', '/api/extensions/test', { id: 'cost-hints', hook: 'plan.review' })).status, 403, 'no test before consent');
    const on = await call('POST', '/api/extensions/enable', { id: 'cost-hints', enabled: true, allow: { version: '1.0.0', permissions: ['read-plan'] } });
    assert.strictEqual(on.body.extensions.find((x) => x.id === 'cost-hints').state, 'on');
    const t = await call('POST', '/api/extensions/test', { id: 'cost-hints', hook: 'plan.review' });
    assert.ok(t.body.ok && t.body.test, t.body.error);
    assert.ok(t.body.result.findings.length >= 4);
    const run = (await call('POST', '/api/runs', { kind: 'dry' })).body;
    for (let i = 0; i < 200 && app.runs.get(run.id).run.status === 'running'; i++) await new Promise((r) => setTimeout(r, 25));
    const reviewed = await call('POST', '/api/extensions/run', { hook: 'plan.review', runId: run.id });
    assert.strictEqual(reviewed.body.results.length, 1);
    assert.ok(reviewed.body.results[0].ok, reviewed.body.results[0].error);
    const lint = await call('POST', '/api/extensions/run', { hook: 'config.lint' });
    assert.deepStrictEqual(lint.body.results, [], 'tag checker is still off, so nobody is called');
    assert.strictEqual((await call('POST', '/api/extensions/run', { hook: 'export.format', id: 'markdown-summary', runId: run.id, format: 'markdown-report' })).status, 403, 'off extensions add no export');
    assert.strictEqual((await call('POST', '/api/extensions/remove', { id: 'cost-hints' })).status, 409);
    const opened = await call('POST', '/api/extensions/open', {});
    assert.strictEqual(opened.body.opened, false);
    assert.strictEqual(opened.body.path, l.body.folder);
  } finally { await new Promise((r) => app.server.close(r)); }
});

test('the documented samples install and answer', async () => {
  const { h } = host();
  const samples = path.join(__dirname, '..', '..', 'docs', 'extensions', 'samples');
  h.install(path.join(samples, 'node-region-count'));
  allow(h, 'sample-region-count');
  const r = await h.invoke('sample-region-count', 'plan.review', X.sample('plan.review'), { test: true });
  assert.ok(r.ok, r.error);
  assert.match(r.result.findings[0].message, /4 planned deletions in us-east-1/);
  assert.strictEqual(r.result.notify, 'Counted 8 planned deletions.');
  assert.match(h.list().extensions.find((x) => x.id === 'sample-region-count').runs[0].log[0] || '', /Reviewing 8 items/);
  const hasPython = require('child_process').spawnSync('python3', ['--version']).status === 0;
  if (!hasPython) return;
  h.install(path.join(samples, 'python-region-guard'));
  allow(h, 'sample-region-guard');
  const cfg = X.sample('config.lint');
  cfg.config.regions.push('ap-south-1');
  const p = await h.invoke('sample-region-guard', 'config.lint', cfg);
  assert.ok(p.ok, p.error);
  assert.match(p.result.findings[0].message, /Region ap-south-1 is outside the allowed list/);
});
