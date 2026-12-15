'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { createServer } = require('../src/server/server');
const { FAKE_NUKE, FAKE_AWS, ACCOUNT, IDENTITY, tmp, fakeAccount, SAMPLE, clone, wait } = require('./helpers');

async function boot(mode, extra = {}) {
  const dir = tmp();
  const idFile = path.join(dir, 'identity.json');
  const state = fakeAccount(dir, clone(SAMPLE));
  const env = { FAKE_AWS_IDENTITY_FILE: idFile, AWS_CONFIG_FILE: path.join(dir, 'aws', 'config'), AWS_SHARED_CREDENTIALS_FILE: path.join(dir, 'aws', 'credentials'), AWS_PROFILE: '' };
  const app = createServer(Object.assign({ mode, dataDir: path.join(dir, 'data'), awsBin: FAKE_AWS, awsNukeBin: FAKE_NUKE, env, runEnv: { FAKE_AWS_STATE: state } }, extra));
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  let cookie = '';
  let csrf = '';
  const call = async (method, url, body, headers = {}) => {
    const h = Object.assign({ 'Content-Type': 'application/json' }, headers);
    if (mode === 'desktop' && !('x-app-token' in headers)) h['x-app-token'] = app.appToken;
    if (cookie) h.cookie = cookie;
    if (csrf) h['x-csrf'] = csrf;
    const res = await fetch(base + url, { method, headers: h, body: body ? JSON.stringify(body) : undefined });
    const sc = res.headers.get('set-cookie');
    if (sc) cookie = sc.split(';')[0];
    const json = await res.json().catch(() => ({}));
    if (json.csrf) csrf = json.csrf;
    return { status: res.status, body: json };
  };
  const signIn = () => fs.writeFileSync(idFile, JSON.stringify(IDENTITY));
  const close = () => new Promise((r) => app.server.close(r));
  return { app, call, signIn, state, close, setCsrf: (v) => { csrf = v; } };
}

async function finish(call, id) {
  for (let i = 0; i < 200; i++) {
    const r = await call('GET', `/api/runs/${id}`);
    if (r.body.status && r.body.status !== 'running' && r.body.status !== 'starting') { await wait(30); return (await call('GET', `/api/runs/${id}`)).body; }
    await wait(25);
  }
  throw new Error('run did not finish');
}

test('desktop: token required, locked until the AWS CLI is signed in', async () => {
  const s = await boot('desktop');
  try {
    assert.strictEqual((await s.call('GET', '/api/state', null, { 'x-app-token': 'nope' })).status, 401);
    const st = await s.call('GET', '/api/state');
    assert.strictEqual(st.body.locked, true);
    assert.deepStrictEqual(st.body.installed, { awsCli: true, awsNuke: true });
    assert.strictEqual((await s.call('GET', '/api/config')).status, 423);
    assert.strictEqual((await s.call('POST', '/api/runs', { kind: 'dry' })).status, 423);
    s.signIn();
    const id = await s.call('GET', '/api/aws/identity');
    assert.strictEqual(id.body.accountId, ACCOUNT);
    assert.strictEqual((await s.call('GET', '/api/state')).body.locked, false);
    assert.strictEqual((await s.call('GET', '/api/config')).status, 200);
  } finally { await s.close(); }
});

test('desktop: assisted SSO sign-in streams the device code to the page', async () => {
  const s = await boot('desktop');
  try {
    const set = await s.call('POST', '/api/aws/sso', { profile: 'sandbox', startUrl: 'https://example.awsapps.com/start', ssoRegion: 'us-east-1', accountId: ACCOUNT, roleName: 'Admin', region: 'us-east-1' });
    assert.strictEqual(set.status, 200, JSON.stringify(set.body));
    const cfg = fs.readFileSync(path.join(path.dirname(s.state), 'aws', 'config'), 'utf8');
    assert.match(cfg, /\[profile sandbox\]/);
    assert.match(cfg, /sso_start_url = https:\/\/example\.awsapps\.com\/start/);
    const ctrl = new AbortController();
    const res = await fetch(`http://127.0.0.1:${s.app.server.address().port}/api/events`, { headers: { 'x-app-token': s.app.appToken }, signal: ctrl.signal });
    const reader = res.body.getReader();
    await s.call('POST', '/api/aws/sso-login', { profile: 'sandbox' });
    let text = '';
    while (!/"done":true/.test(text)) { const { value, done } = await reader.read(); if (done) break; text += Buffer.from(value).toString(); }
    ctrl.abort();
    assert.match(text, /QWER-TYUI/);
    assert.match(text, /https:\/\/device\.sso\.us-east-1\.amazonaws\.com/);
  } finally { await s.close(); }
});

test('desktop: dry run, real run with the game token, full nuke with the launch code', async () => {
  const s = await boot('desktop');
  try {
    s.signIn();
    await s.call('GET', '/api/aws/identity');
    const model = { regions: ['global', 'us-east-1'], blocklist: ['999999999999'], accounts: { [ACCOUNT]: { filters: { S3Bucket: ['logs'] } } } };
    assert.strictEqual((await s.call('PUT', '/api/config', { model })).body.ok, true);
    const bad = await s.call('PUT', '/api/config', { model: Object.assign({}, model, { blocklist: [] }) });
    assert.strictEqual(bad.body.ok, false);

    const dry = await s.call('POST', '/api/runs', { kind: 'dry' });
    assert.strictEqual(dry.status, 200, JSON.stringify(dry.body));
    const dryDone = await finish(s.call, dry.body.id);
    assert.strictEqual(dryDone.counts['would-remove'], SAMPLE.length - 1);
    assert.strictEqual(JSON.parse(fs.readFileSync(s.state)).resources.length, SAMPLE.length);

    assert.strictEqual((await s.call('POST', '/api/runs', { kind: 'real' })).status, 403);
    const noGame = await s.call('POST', '/api/confirm', { action: 'run.real', proof: {} });
    assert.strictEqual(noGame.body.ok, false);
    const tok = await s.call('POST', '/api/confirm', { action: 'run.real', proof: { game: 'keys' } });
    assert.ok(tok.body.ok);
    const real = await s.call('POST', '/api/runs', { kind: 'real', token: tok.body.token, include: ['EC2Instance'] });
    assert.strictEqual(real.status, 200, JSON.stringify(real.body));
    await finish(s.call, real.body.id);
    assert.ok(!JSON.parse(fs.readFileSync(s.state)).resources.some((r) => r.id === 'i-1'));
    assert.strictEqual((await s.call('POST', '/api/runs', { kind: 'real', token: tok.body.token })).status, 403, 'tokens are single use');

    assert.ok((await s.call('POST', '/api/launch-code', { code: '48151623' })).body.ok);
    const fnTok = await s.call('POST', '/api/confirm', { action: 'run.full-nuke', proof: { game: 'launch', code: '48151623' } });
    assert.ok(fnTok.body.ok);
    assert.strictEqual((await s.call('POST', '/api/runs', { kind: 'full-nuke', token: fnTok.body.token })).status, 409, 'full nuke needs a fresh dry run');
    const fnDry = await s.call('POST', '/api/runs', { kind: 'full-nuke-dry' });
    await finish(s.call, fnDry.body.id);
    const wrong = await s.call('POST', '/api/confirm', { action: 'run.full-nuke', proof: { game: 'launch', code: '11111111' } });
    assert.strictEqual(wrong.body.ok, false);
    const fnTok2 = await s.call('POST', '/api/confirm', { action: 'run.full-nuke', proof: { game: 'launch', code: '48151623' } });
    const fn = await s.call('POST', '/api/runs', { kind: 'full-nuke', token: fnTok2.body.token, maxWaitRetries: 0 });
    assert.strictEqual(fn.status, 200, JSON.stringify(fn.body));
    await finish(s.call, fn.body.id);
    const left = JSON.parse(fs.readFileSync(s.state)).resources.map((r) => r.id).sort();
    assert.deepStrictEqual(left, ['AWSReservedSSO_Admin_1', 'Admin']);
    const hist = await s.call('GET', '/api/runs');
    assert.strictEqual(hist.body.history.length, 4);
  } finally { await s.close(); }
});

test('web: first user creates the owner with a confirmed password, then sign-up closes', async () => {
  const s = await boot('web');
  try {
    assert.strictEqual((await s.call('GET', '/api/auth/status')).body.hasOwner, false);
    assert.strictEqual((await s.call('GET', '/api/state')).status, 401);
    const mismatch = await s.call('POST', '/api/auth/setup', { username: 'owner', password: 'correct horse battery', confirm: 'correct horse battery!' });
    assert.strictEqual(mismatch.status, 400);
    assert.match(mismatch.body.error, /do not match/);
    const short = await s.call('POST', '/api/auth/setup', { username: 'owner', password: 'short', confirm: 'short' });
    assert.strictEqual(short.status, 400);
    const ok = await s.call('POST', '/api/auth/setup', { username: 'owner', password: 'correct horse battery', confirm: 'correct horse battery' });
    assert.strictEqual(ok.status, 200);
    assert.strictEqual((await s.call('GET', '/api/state')).status, 200);
    const again = await s.call('POST', '/api/auth/setup', { username: 'other', password: 'another long password', confirm: 'another long password' });
    assert.strictEqual(again.status, 400);
    assert.match(again.body.error, /closed/);
    s.setCsrf('wrong');
    assert.strictEqual((await s.call('POST', '/api/launch-code', { code: '12345678' })).status, 401, 'writes need the CSRF token');
  } finally { await s.close(); }
});

test('web: wrong passwords lock the sign-in for a while', async () => {
  const s = await boot('web');
  try {
    await s.call('POST', '/api/auth/setup', { username: 'owner', password: 'correct horse battery', confirm: 'correct horse battery' });
    for (let i = 0; i < 5; i++) assert.strictEqual((await s.call('POST', '/api/auth/login', { username: 'owner', password: 'nope' })).status, 401);
    const locked = await s.call('POST', '/api/auth/login', { username: 'owner', password: 'correct horse battery' });
    assert.match(locked.body.error, /Too many/);
  } finally { await s.close(); }
});

test('account state profiles: snapshot, then reset deletes only what was added since', async () => {
  const s = await boot('desktop');
  try {
    s.signIn();
    await s.call('GET', '/api/aws/identity');
    await s.call('PUT', '/api/config', { model: { regions: ['global', 'us-east-1'], blocklist: ['999999999999'], accounts: { [ACCOUNT]: { filters: {} } } } });
    const snap = await s.call('POST', '/api/runs', { kind: 'snapshot', name: 'Clean sandbox' });
    assert.strictEqual(snap.status, 200, JSON.stringify(snap.body));
    await finish(s.call, snap.body.id);
    const profiles = (await s.call('GET', '/api/snapshots')).body.profiles;
    assert.strictEqual(profiles.length, 1);
    assert.strictEqual(profiles[0].count, SAMPLE.length);
    assert.strictEqual(JSON.parse(fs.readFileSync(s.state)).resources.length, SAMPLE.length, 'taking a profile deletes nothing');

    // Someone adds resources to the sandbox after the profile was taken.
    const st = JSON.parse(fs.readFileSync(s.state));
    st.resources.push({ region: 'us-east-1', type: 'EC2Instance', id: 'i-new', props: {} }, { region: 'eu-west-1', type: 'S3Bucket', id: 'scratch', props: {} });
    fs.writeFileSync(s.state, JSON.stringify(st));

    const pid = profiles[0].id;
    const tok = await s.call('POST', '/api/confirm', { action: 'run.reset', profileId: pid, proof: { game: 'keys' } });
    assert.ok(tok.body.ok);
    assert.strictEqual((await s.call('POST', '/api/runs', { kind: 'reset', profileId: pid, token: tok.body.token })).status, 409, 'a reset needs a clean dry run first');
    const dry = await s.call('POST', '/api/runs', { kind: 'reset-dry', profileId: pid });
    const dryRes = await finish(s.call, dry.body.id);
    const would = (dryRes.items || []).filter((i) => i.state === 'would-remove').map((i) => i.id).sort();
    assert.deepStrictEqual(would, ['i-new', 'scratch']);
    const diff = await s.call('POST', '/api/snapshots/diff', { profileId: pid, runId: dry.body.id });
    assert.deepStrictEqual(diff.body.added.map((i) => i.id).sort(), ['i-new', 'scratch']);
    const tok2 = await s.call('POST', '/api/confirm', { action: 'run.reset', profileId: pid, proof: { game: 'keys' } });
    const reset = await s.call('POST', '/api/runs', { kind: 'reset', profileId: pid, token: tok2.body.token });
    assert.strictEqual(reset.status, 200, JSON.stringify(reset.body));
    await finish(s.call, reset.body.id);
    const left = JSON.parse(fs.readFileSync(s.state)).resources.map((r) => r.id).sort();
    assert.deepStrictEqual(left, SAMPLE.map((r) => r.id).sort());
  } finally { await s.close(); }
});
