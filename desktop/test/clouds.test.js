'use strict';
// Azure and Google Cloud support, tested end to end against stand-in programs only.
// Nothing here talks to a real cloud account.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { createServer } = require('../src/server/server');
const clouds = require('../src/engine/clouds');
const config = require('../src/engine/config');
const installers = require('../src/engine/installers');
const { buildArgs, isFakeBinary } = require('../src/engine/runner');
const { FAKE_NUKE, FAKE_AWS, tmp, clone, wait } = require('./helpers');


const FX = path.join(__dirname, 'fixtures');
const FAKE_AZ = path.join(FX, 'fake-az.js');
const FAKE_GCLOUD = path.join(FX, 'fake-gcloud.js');
const FAKE_AZURE_NUKE = path.join(FX, 'fake-azure-nuke.js');
const FAKE_GCP_NUKE = path.join(FX, 'fake-gcp-nuke.js');
const TENANT = '11111111-1111-4111-8111-111111111111';
const SUB = '22222222-2222-4222-8222-222222222222';
const BLOCK_TENANT = '99999999-9999-4999-8999-999999999999';

const AZ_RES = [
  { region: 'global', type: 'ResourceGroup', id: 'rg-sandbox', props: { Name: 'rg-sandbox' }, blockedBy: ['vm-1'] },
  { region: 'eastus', type: 'VirtualMachine', id: 'vm-1', props: { Name: 'vm-1' } },
  { region: 'eastus', type: 'StorageAccount', id: 'keepme', props: { Name: 'keepme' } },
];
const GCP_RES = [
  { region: 'us-central1', type: 'ComputeInstance', id: 'web-1', props: { Name: 'web-1' } },
  { region: 'global', type: 'StorageBucket', id: 'logs-bucket', props: { Name: 'logs-bucket' } },
];

async function boot(which) {
  const dir = tmp();
  const azState = path.join(dir, 'azure-state.json');
  const gcpState = path.join(dir, 'gcp-state.json');
  fs.writeFileSync(azState, JSON.stringify({ accountId: TENANT, resources: clone(AZ_RES) }));
  fs.writeFileSync(gcpState, JSON.stringify({ accountId: 'sandbox-project-1', resources: clone(GCP_RES) }));
  const env = { FAKE_AZ_HOME: path.join(dir, 'az'), FAKE_GCLOUD_HOME: path.join(dir, 'gcloud'), FAKE_AWS_IDENTITY_FILE: path.join(dir, 'none.json') };
  const app = createServer({ mode: 'desktop', dataDir: path.join(dir, 'data'), awsBin: FAKE_AWS, awsNukeBin: FAKE_NUKE, azBin: FAKE_AZ, gcloudBin: FAKE_GCLOUD,
    azureNukeBin: FAKE_AZURE_NUKE, gcpNukeBin: FAKE_GCP_NUKE, env, runEnv: { FAKE_CLOUD_STATE: which === 'gcp' ? gcpState : azState } });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const call = async (method, url, body) => {
    const res = await fetch(base + url, { method, headers: { 'Content-Type': 'application/json', 'x-app-token': app.appToken }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, body: await res.json().catch(() => ({})) };
  };
  return { app, call, dir, azState, gcpState, close: () => new Promise((r) => app.server.close(r)) };
}

async function finish(call, id) {
  for (let i = 0; i < 200; i++) {
    const r = await call('GET', `/api/runs/${id}`);
    if (r.body.status && r.body.status !== 'running' && r.body.status !== 'starting') { await wait(30); return (await call('GET', `/api/runs/${id}`)).body; }
    await wait(25);
  }
  throw new Error('run did not finish');
}

test('config: Azure tenants and Google Cloud projects are checked with their own ID rules', () => {
  const az = Object.assign(clouds.emptyModel('azure', TENANT), { cloud: 'azure', blocklist: [BLOCK_TENANT] });
  assert.deepStrictEqual(config.validate(az), []);
  assert.match(config.build(az), new RegExp(TENANT));
  const bad = Object.assign(clouds.emptyModel('azure', '123456789012'), { cloud: 'azure', blocklist: [BLOCK_TENANT] });
  assert.ok(config.validate(bad).some((e) => /Tenant ID 123456789012/.test(e)));
  const gcp = Object.assign(clouds.emptyModel('gcp', 'sandbox-project-1'), { cloud: 'gcp', blocklist: ['prod-project-1'] });
  assert.deepStrictEqual(config.validate(gcp), []);
  const gbad = Object.assign(clouds.emptyModel('gcp', 'Bad_Project'), { cloud: 'gcp', blocklist: [] });
  const errs = config.validate(gbad);
  assert.ok(errs.some((e) => /Project ID Bad_Project/.test(e)));
  assert.ok(errs.some((e) => /gcp-nuke needs at least one blocklist entry/.test(e)));
  const aws = config.emptyModel('123456789012');
  assert.deepStrictEqual(config.validate(aws), [], 'AWS configs are unchanged');
});

test('engines: release assets are matched per platform, including pre-release versions', () => {
  const rel = { tag_name: 'v1.0.0-beta.12', assets: [
    { name: 'azure-nuke-v1.0.0-beta.12-linux-amd64.tar.gz' }, { name: 'azure-nuke-v1.0.0-beta.12-darwin-arm64.tar.gz' },
    { name: 'azure-nuke-v1.0.0-beta.12-windows-amd64.zip' }, { name: 'checksums.txt' }] };
  assert.strictEqual(installers.pickAsset(rel, 'azure-nuke', 'linux', 'x64').asset.name, 'azure-nuke-v1.0.0-beta.12-linux-amd64.tar.gz');
  assert.strictEqual(installers.pickAsset(rel, 'azure-nuke', 'darwin', 'arm64').asset.name, 'azure-nuke-v1.0.0-beta.12-darwin-arm64.tar.gz');
  assert.strictEqual(installers.pickAsset(rel, 'azure-nuke', 'win32', 'x64').asset.name, 'azure-nuke-v1.0.0-beta.12-windows-amd64.zip');
  assert.strictEqual(installers.pickAsset(rel, 'gcp-nuke', 'linux', 'x64'), null, 'never picks another tool');
  assert.strictEqual(installers.pickAsset({ assets: [{ name: 'azure-nuke-v1.0.0-linux-amd64.tar.gz' }] }, 'azure-nuke', 'linux', 'x64'), null, 'no checksums file, no install');
});

test('engines: an install with no matching download stops before anything is written', async () => {
  const dir = tmp();
  await assert.rejects(clouds.installEngine({ cloud: 'gcp', dataDir: dir, fetchJson: async () => [{ tag_name: 'v1', assets: [{ name: 'gcp-nuke-v1-plan9-amd64.tar.gz' }] }] }), /No gcp-nuke download/);
  assert.strictEqual(fs.existsSync(path.join(dir, 'bin')), false);
});

test('CLI installers: official sources for every platform', () => {
  assert.match(clouds.cliInstaller('gcp', 'linux', 'x64').url, /^https:\/\/dl\.google\.com\/.+linux-x86_64\.tar\.gz$/);
  assert.match(clouds.cliInstaller('gcp', 'darwin', 'arm64').url, /darwin-arm\.tar\.gz$/);
  assert.match(clouds.cliInstaller('gcp', 'win32', 'x64').url, /windows-x86_64-bundled-python\.zip$/);
  assert.strictEqual(clouds.cliInstaller('azure', 'win32', 'x64').kind, 'msi');
  assert.deepStrictEqual(clouds.cliInstaller('azure', 'linux', 'x64'), { kind: 'pip', pkg: 'azure-cli' });
});

test('runner: Azure and Google Cloud arguments, secrets never on the command line', () => {
  const a = buildArgs({ cloud: 'azure', configPath: '/c.yaml', tenantId: TENANT, subscriptionIds: [SUB], real: true, promptDelay: 3 });
  assert.deepStrictEqual(a, ['run', '--config', '/c.yaml', '--tenant-id', TENANT, '--subscription-id', SUB, '--no-dry-run', '--no-prompt', '--prompt-delay', '3']);
  assert.deepStrictEqual(buildArgs({ cloud: 'gcp', configPath: '/c.yaml', projectId: 'sandbox-project-1' }), ['run', '--config', '/c.yaml', '--project-id', 'sandbox-project-1']);
  assert.ok(isFakeBinary(FAKE_AZURE_NUKE) && isFakeBinary(FAKE_GCP_NUKE));
  assert.ok(!isFakeBinary('/usr/local/bin/azure-nuke'));
});

test('Azure: device code sign-in, tenant pick, confirmed service principal, dry run then real run on fakes', async () => {
  const s = await boot('azure');
  try {
    assert.strictEqual((await s.call('POST', '/api/clouds/use', { cloud: 'mars' })).status, 400);
    const use = await s.call('POST', '/api/clouds/use', { cloud: 'azure' });
    assert.strictEqual(use.status, 200, JSON.stringify(use.body));
    let st = await s.call('GET', '/api/state');
    assert.strictEqual(st.body.cloud, 'azure');
    assert.strictEqual(st.body.locked, true, 'locked until Azure is signed in and a tenant is picked');
    assert.strictEqual((await s.call('GET', '/api/config')).status, 423);

    const login = await s.call('POST', '/api/azure/login');
    assert.strictEqual(login.status, 200, JSON.stringify(login.body));
    assert.strictEqual(login.body.code, 'FAKECODE1');
    assert.match(login.body.url, /^https:\/\/microsoft\.com\/devicelogin/);
    let accounts;
    for (let i = 0; i < 100; i++) { accounts = await s.call('GET', '/api/azure/accounts'); if (accounts.status === 200) break; await wait(20); }
    assert.strictEqual(accounts.body.accounts.length, 2);

    assert.strictEqual((await s.call('POST', '/api/azure/target', { tenantId: BLOCK_TENANT })).status, 400, 'only tenants the sign-in can see');
    const tgt = await s.call('POST', '/api/azure/target', { tenantId: TENANT, subscriptionIds: [SUB] });
    assert.strictEqual(tgt.status, 200, JSON.stringify(tgt.body));
    st = await s.call('GET', '/api/state');
    assert.strictEqual(st.body.locked, false);
    assert.strictEqual(st.body.identity.accountId, TENANT);

    const cfg = (await s.call('GET', '/api/config')).body.model;
    assert.strictEqual(cfg.cloud, 'azure');
    cfg.accounts = { [TENANT]: { filters: { StorageAccount: [{ type: 'exact', property: 'Name', value: 'keepme' }] } } };
    cfg.blocklist = [BLOCK_TENANT];
    const put = await s.call('PUT', '/api/config', { model: cfg });
    assert.strictEqual(put.body.ok, true, JSON.stringify(put.body));

    assert.strictEqual((await s.call('POST', '/api/runs', { kind: 'dry' })).status, 409, 'no service principal yet');
    assert.strictEqual((await s.call('POST', '/api/azure/sp/create', { name: 'material-aws-nuke', confirmName: 'material', subscriptionId: SUB })).status, 400, 'typed name must match');
    const sp = await s.call('POST', '/api/azure/sp/create', { name: 'material-aws-nuke', confirmName: 'material-aws-nuke', subscriptionId: SUB });
    assert.strictEqual(sp.status, 200, JSON.stringify(sp.body));
    assert.strictEqual(sp.body.saved, true);
    assert.strictEqual(sp.body.secret, undefined, 'the secret never goes back to the window');
    const spFile = path.join(s.dir, 'data', 'azure-service-principal.json');
    if (process.platform !== 'win32') assert.strictEqual(fs.statSync(spFile).mode & 0o777, 0o600);

    const dry = await s.call('POST', '/api/runs', { kind: 'dry' });
    assert.strictEqual(dry.status, 200, JSON.stringify(dry.body));
    const dr = await finish(s.call, dry.body.id);
    assert.strictEqual(dr.cloud, 'azure');
    assert.strictEqual(dr.items.filter((i) => i.state === 'would-remove').length, 2);
    assert.strictEqual(dr.items.find((i) => i.id === 'keepme').state, 'filtered');
    assert.ok(!dr.log.some((l) => l.includes('fake-secret-value-123')), 'secret never in the log');
    assert.strictEqual(JSON.parse(fs.readFileSync(s.azState, 'utf8')).resources.length, 3, 'a dry run deletes nothing');

    assert.strictEqual((await s.call('POST', '/api/runs', { kind: 'full-nuke-dry' })).status, 400, 'full nuke stays AWS only for now');
    const tok = await s.call('POST', '/api/confirm', { action: 'run.real', proof: { game: 'keys' } });
    const real = await s.call('POST', '/api/runs', { kind: 'real', token: tok.body.token });
    assert.strictEqual(real.status, 200, JSON.stringify(real.body));
    await finish(s.call, real.body.id);
    const left = JSON.parse(fs.readFileSync(s.azState, 'utf8')).resources.map((r) => r.id);
    assert.ok(left.includes('keepme'), 'filtered resources are kept');
    assert.ok(!left.includes('vm-1'), 'the fake engine removed the VM');

    const types = await s.call('GET', '/api/resource-types');
    assert.ok(types.body.types.includes('ResourceGroup'));
    assert.strictEqual(types.body.cloud, 'azure');
  } finally { await s.close(); }
});

test('Google Cloud: no-browser sign-in with a pasted code, project pick, dry run on fakes', async () => {
  const s = await boot('gcp');
  try {
    await s.call('POST', '/api/clouds/use', { cloud: 'gcp' });
    const login = await s.call('POST', '/api/gcp/login');
    assert.strictEqual(login.status, 200, JSON.stringify(login.body));
    assert.match(login.body.url, /^https:\/\/accounts\.google\.com\//);
    assert.strictEqual((await s.call('POST', '/api/gcp/login/code', { code: 'bad code with spaces' })).status, 400);
    const ok = await s.call('POST', '/api/gcp/login/code', { code: 'fake-code-123' });
    assert.strictEqual(ok.status, 200, JSON.stringify(ok.body));
    assert.strictEqual((await s.call('GET', '/api/state')).body.locked, true, 'still locked until a project is picked');
    const projects = await s.call('GET', '/api/gcp/projects');
    assert.deepStrictEqual(projects.body.projects.map((p) => p.projectId), ['sandbox-project-1'], 'projects being deleted are hidden');
    assert.strictEqual((await s.call('POST', '/api/gcp/target', { projectId: 'old-project-9' })).status, 400);
    assert.strictEqual((await s.call('POST', '/api/gcp/target', { projectId: 'sandbox-project-1' })).status, 200);
    assert.strictEqual((await s.call('GET', '/api/state')).body.locked, false);

    const cfg = (await s.call('GET', '/api/config')).body.model;
    cfg.accounts = { 'sandbox-project-1': { filters: {} } };
    cfg.blocklist = ['prod-project-1'];
    assert.strictEqual((await s.call('PUT', '/api/config', { model: cfg })).body.ok, true);
    const dry = await s.call('POST', '/api/runs', { kind: 'dry' });
    assert.strictEqual(dry.status, 200, JSON.stringify(dry.body));
    const dr = await finish(s.call, dry.body.id);
    assert.strictEqual(dr.items.filter((i) => i.state === 'would-remove').length, 2);
    assert.strictEqual(JSON.parse(fs.readFileSync(s.gcpState, 'utf8')).resources.length, 2);

    const switchBack = await s.call('POST', '/api/clouds/use', { cloud: 'aws' });
    assert.strictEqual(switchBack.status, 200);
    assert.strictEqual((await s.call('GET', '/api/state')).body.cloud, 'aws');
  } finally { await s.close(); }
});
