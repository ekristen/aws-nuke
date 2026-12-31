'use strict';
// Tools: Base64 core, job queue, presets, folder choice, path checks and the external editor.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { createServer } = require('../src/server/server');
const config = require('../src/engine/config');
const tools = require('../src/engine/tools');
const B64 = require('../src/ui/b64core');
const JobQueue = require('../src/ui/jobqueue');
const TC = require('../src/ui/toolscore');
const { FAKE_NUKE, FAKE_AWS, ACCOUNT, IDENTITY, tmp, fakeAccount, SAMPLE, clone, wait } = require('./helpers');

const META = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'resource-meta.json'), 'utf8'));

// ---------- Base64 core ----------
test('Base64 matches Node for random binary, in both alphabets, with and without padding', () => {
  for (let n = 0; n < 70; n++) {
    const bytes = crypto.randomBytes(n);
    const std = B64.encode(bytes);
    assert.strictEqual(std, bytes.toString('base64'));
    assert.strictEqual(B64.encode(bytes, { url: true, pad: false }), bytes.toString('base64url'));
    assert.strictEqual(B64.encodedLength(n), std.length);
    for (const [text, url] of [[std, false], [bytes.toString('base64url'), true]]) {
      const d = B64.decode(text, { url: 'auto' });
      assert.ok(d.ok, d.error);
      assert.deepStrictEqual(Buffer.from(d.bytes), bytes);
      if (n % 3 && url) assert.strictEqual(d.variant, /[-_]/.test(text) ? 'url' : d.variant);
    }
  }
});

test('Base64 wrapping, strict checks and helpful errors', () => {
  const bytes = crypto.randomBytes(500);
  const wrapped = B64.encode(bytes, { wrap: 76 });
  const lines = wrapped.split('\r\n');
  assert.ok(lines.length > 1 && lines.every((l) => l.length <= 76));
  assert.deepStrictEqual(Buffer.from(B64.decode(wrapped).bytes), bytes);
  assert.strictEqual(B64.decode(wrapped, { strict: true }).ok, false, 'strict refuses line breaks');
  const bad = B64.decode('aGVs*G8=');
  assert.strictEqual(bad.ok, false);
  assert.strictEqual(bad.offset, 4);
  assert.strictEqual(B64.decode('ab+c-d__').ok, false, 'mixed alphabets are refused');
  assert.strictEqual(B64.decode('aGVsbG8', { strict: true }).ok, false, 'strict wants padding');
  assert.strictEqual(Buffer.from(B64.decode('aGVsbG8').bytes).toString(), 'hello');
  assert.strictEqual(B64.decode('a').ok, false);
});

test('Base64 text encodings, data URLs, detection and names', () => {
  for (const enc of ['utf8', 'utf16le', 'utf16be', 'latin1']) {
    const s = enc === 'latin1' ? 'café' : 'café 漢字';
    const b = B64.textToBytes(s, enc);
    assert.ok(b.ok);
    assert.strictEqual(B64.bytesToText(b.bytes, enc).text, s);
  }
  assert.strictEqual(B64.textToBytes('漢', 'latin1').ok, false);
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);
  assert.strictEqual(B64.detect(png).mime, 'image/png');
  const url = B64.dataUrl(png, 'image/png');
  const p = B64.parseDataUrl(url);
  assert.ok(p.ok && p.mime === 'image/png');
  assert.deepStrictEqual(Buffer.from(p.bytes), png);
  assert.strictEqual(B64.sniff('hello world').kind, 'text');
  assert.strictEqual(B64.sniff('aGVsbG8gd29ybGQ=').kind, 'base64');
  assert.strictEqual(B64.sniff(url).kind, 'dataurl');
  assert.strictEqual(B64.encodedName('report.pdf'), 'report.pdf.base64.txt');
  assert.strictEqual(B64.decodedName('report.pdf.base64.txt', B64.detect(png)).name, 'report.pdf');
  const taken = new Set(['report.pdf', 'report (1).pdf']);
  assert.strictEqual(B64.uniqueName('report.pdf', (n) => taken.has(n)), 'report (2).pdf');
  assert.match(B64.hexDump(png), /89 50 4e 47/);
});

// ---------- Job queue ----------
test('queue: jobs wait their turn, report progress and finish', () => {
  let t = 1000;
  const q = JobQueue.create(null, () => t++);
  const a = q.enqueue({ kind: 'dry', label: 'Dry run' });
  assert.ok(a.ok && a.position === 1);
  assert.strictEqual(q.enqueue({ kind: 'dry', label: 'Dry run' }).ok, false, 'a duplicate is refused');
  const b = q.enqueue({ kind: 'snapshot', label: 'Scan', args: { name: 'Base' } });
  assert.strictEqual(q.next().id, a.job.id);
  assert.ok(q.start(a.job.id));
  assert.strictEqual(q.next(), null, 'one job at a time');
  assert.strictEqual(q.waitsFor(b.job.id), 'Dry run');
  q.progress(a.job.id, { percent: 41.6, stage: 'Scanning' });
  assert.strictEqual(q.get(a.job.id).progress.percent, 42);
  q.finish(a.job.id, true);
  assert.strictEqual(q.get(a.job.id).state, 'done');
  assert.strictEqual(q.next().id, b.job.id);
  q.setOutside({ label: 'Real run', id: 'r1' });
  assert.strictEqual(q.next(), null, 'a job outside the queue holds it');
  q.setOutside(null);
  assert.strictEqual(q.next().id, b.job.id);
});

test('queue: a failure pauses the next job; retry, resume, cancel and reorder', () => {
  const q = JobQueue.create();
  const a = q.enqueue({ kind: 'dry', label: 'A' }).job;
  const b = q.enqueue({ kind: 'snapshot', label: 'B' }).job;
  const c = q.enqueue({ kind: 'reset-dry', label: 'C', args: { profileId: 'p1' } }).job;
  q.start(a.id);
  q.finish(a.id, false, 'exit code 1');
  assert.strictEqual(q.get(b.id).state, 'paused');
  assert.match(q.get(b.id).reason, /A failed: exit code 1/);
  assert.strictEqual(q.next(), null, 'nothing starts behind a paused job');
  const r = q.retry(a.id);
  assert.ok(r.ok && r.position === 1);
  assert.strictEqual(q.get(b.id).state, 'queued');
  assert.strictEqual(q.next().id, r.job.id);
  assert.ok(q.move(c.id, -1));
  assert.deepStrictEqual(q.waiting().map((j) => j.label), ['A', 'C', 'B']);
  assert.ok(q.moveTo(b.id, 0));
  assert.deepStrictEqual(q.waiting().map((j) => j.label), ['B', 'A', 'C']);
  assert.ok(q.cancel(c.id));
  assert.strictEqual(q.get(c.id).state, 'cancelled');
  assert.strictEqual(q.retry(b.id).ok, false, 'only failed or cancelled jobs can be retried');
  assert.strictEqual(q.cancelAll(), 2);
});

test('queue: persistence survives a reload and reconciles a job that was running', () => {
  const q = JobQueue.create();
  const a = q.enqueue({ kind: 'dry', label: 'A' }).job;
  const b = q.enqueue({ kind: 'full-nuke-dry', label: 'B' }).job;
  q.start(a.id);
  q.get(a.id).runId = 'run-1';
  const saved = q.serialize();
  const q2 = JobQueue.create(saved);
  assert.strictEqual(q2.running().id, a.id);
  q2.reconcile(() => false, (j) => (j.runId === 'run-1' ? { ok: true } : null));
  assert.strictEqual(q2.get(a.id).state, 'done');
  assert.strictEqual(q2.next().id, b.id);
  const q3 = JobQueue.create(saved);
  q3.reconcile(() => false, () => null);
  assert.strictEqual(q3.get(a.id).state, 'failed');
  assert.strictEqual(q3.get(b.id).state, 'paused');
  assert.strictEqual(JobQueue.create('not json').all().length, 0, 'a damaged save starts empty');
  const fresh = JobQueue.create(saved);
  const after = fresh.enqueue({ kind: 'snapshot', label: 'C' });
  assert.notStrictEqual(after.job.id, a.id);
  assert.notStrictEqual(after.job.id, b.id);
});

// ---------- Presets ----------
test('every config preset validates and builds; filter presets add keep rules', () => {
  const base = config.emptyModel(ACCOUNT);
  const list = TC.configPresets({ base, accountId: ACCOUNT, types: Object.keys(META.types || {}) });
  assert.ok(list.length >= 4);
  for (const t of ['Sandbox account cleanup', 'Keep tagged resources', 'Single region sweep', 'Everything except IAM']) assert.ok(list.some((p) => p.title === t), t);
  for (const p of list) {
    assert.deepStrictEqual(config.validate(p.model, META), [], `${p.title} is valid`);
    assert.ok(config.build(p.model, META).length > 20, `${p.title} builds`);
    assert.ok(p.sets.length, `${p.title} says what it sets`);
  }
  assert.ok(TC.isDefault(base, config.emptyModel(ACCOUNT)));
  assert.ok(TC.hasNoRules(base));
  for (const f of TC.filterPresets()) {
    const m = clone(base);
    TC.applyFilters(m.accounts[ACCOUNT].filters, f);
    assert.ok(!TC.hasNoRules(m), f.title);
    assert.deepStrictEqual(config.validate(m, META), [], `${f.title} is valid`);
  }
  const d = TC.lineDiff('a\nb\nc', 'a\nx\nc');
  assert.deepStrictEqual(TC.diffStats(d), { added: 1, removed: 1 });
  assert.deepStrictEqual(TC.checkDropped([{ name: 'a' }, { name: 'b' }], 'folder').ok, false);
  assert.strictEqual(TC.pathFromText('file:///home/me/My%20Data'), '/home/me/My Data');
});

// ---------- External editor command ----------
test('the editor command is a program and arguments, never a shell line', () => {
  const file = '/tmp/edit/aws-nuke-config.yaml';
  assert.deepStrictEqual(tools.editorCommand({ bin: '/usr/bin/code' }, file, 'linux'), { bin: '/usr/bin/code', args: ['--wait', '--new-window', file], waits: true, vscode: true });
  assert.deepStrictEqual(tools.editorCommand({ bin: '/opt/kate/bin/kate' }, file, 'linux').args, [file]);
  const tricky = '/tmp/x; rm -rf ~/a.yaml';
  assert.deepStrictEqual(tools.editorCommand({ bin: '/usr/bin/gedit' }, tricky, 'linux').args, [tricky], 'the path stays one argument');
  const win = tools.editorCommand({ bin: 'C:\\Users\\me\\AppData\\Local\\Programs\\Microsoft VS Code\\bin\\code.cmd' }, 'C:\\Temp\\a.yaml', 'win32');
  assert.strictEqual(win.bin, 'C:\\Users\\me\\AppData\\Local\\Programs\\Microsoft VS Code\\Code.exe');
  assert.deepStrictEqual(win.args, ['--new-window', 'C:\\Temp\\a.yaml']);
  const ins = tools.editorCommand({ bin: 'C:\\VS\\bin\\code-insiders.cmd' }, 'C:\\Temp\\a.yaml', 'win32');
  assert.strictEqual(ins.bin, 'C:\\VS\\Code - Insiders.exe');
  assert.throws(() => tools.editorCommand({ bin: 'C:\\tools\\run.bat' }, 'C:\\Temp\\a.yaml', 'win32'), /Batch files/);
  assert.throws(() => tools.editorCommand({ bin: '/usr/bin/code' }, 'relative.yaml', 'linux'), /full path/);
  assert.throws(() => tools.editorCommand(null, file, 'linux'), /Choose an editor/);
});

test('an unreachable profile folder is reported, not replaced', () => {
  const dir = tmp();
  const choice = path.join(dir, 'folder-choice.json');
  const def = path.join(dir, 'data');
  assert.deepStrictEqual(tools.resolveDataDir(def, choice), { dir: def, chosen: false, problem: null });
  tools.writeChoice(choice, Object.assign(tools.readChoice(choice), { profile: path.join(dir, 'gone') }));
  const r = tools.resolveDataDir(def, choice);
  assert.strictEqual(r.dir, def);
  assert.strictEqual(r.problem.path, path.join(dir, 'gone'));
  assert.strictEqual(tools.readChoice(choice).profile, path.join(dir, 'gone'), 'the choice is kept for when the drive is back');
  fs.mkdirSync(path.join(dir, 'gone'));
  assert.strictEqual(tools.resolveDataDir(def, choice).dir, path.join(dir, 'gone'));
});

// ---------- Server routes ----------
async function boot(mode, extra = {}) {
  const dir = tmp();
  const idFile = path.join(dir, 'identity.json');
  const state = fakeAccount(dir, clone(SAMPLE));
  const env = { FAKE_AWS_IDENTITY_FILE: idFile, AWS_CONFIG_FILE: path.join(dir, 'aws', 'config'), AWS_SHARED_CREDENTIALS_FILE: path.join(dir, 'aws', 'credentials'), AWS_PROFILE: '' };
  const dataDir = path.join(dir, 'data');
  const app = createServer(Object.assign({ mode, dataDir, defaultDataDir: dataDir, folderChoiceFile: path.join(dir, 'folder-choice.json'), defaultSaveDir: path.join(dir, 'saved'), installDir: path.join(dir, 'install'), gitBin: null, awsBin: FAKE_AWS, awsNukeBin: FAKE_NUKE, env, runEnv: { FAKE_AWS_STATE: state } }, extra));
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  let cookie = '';
  let csrf = '';
  const call = async (method, url, body) => {
    const h = { 'Content-Type': 'application/json' };
    if (mode === 'desktop') h['x-app-token'] = app.appToken;
    if (cookie) h.cookie = cookie;
    if (csrf) h['x-csrf'] = csrf;
    const res = await fetch(base + url, { method, headers: h, body: body ? JSON.stringify(body) : undefined });
    const sc = res.headers.get('set-cookie');
    if (sc) cookie = sc.split(';')[0];
    const json = await res.json().catch(() => ({}));
    if (json.csrf) csrf = json.csrf;
    return { status: res.status, body: json };
  };
  fs.writeFileSync(idFile, JSON.stringify(IDENTITY));
  await call('GET', '/api/aws/identity');
  return { app, call, dir, dataDir, close: () => new Promise((r) => app.server.close(r)) };
}

test('path check and folder listing validate what a box or a drop is given', async () => {
  const s = await boot('desktop');
  try {
    const d = path.join(s.dir, 'pick');
    fs.mkdirSync(path.join(d, 'sub'), { recursive: true });
    fs.writeFileSync(path.join(d, 'a.yaml'), 'x: 1\n');
    fs.writeFileSync(path.join(d, 'b.txt'), 'x');
    let r = await s.call('POST', '/api/tools/path-check', { path: d, kind: 'folder' });
    assert.ok(r.body.ok && r.body.resolved === d);
    r = await s.call('POST', '/api/tools/path-check', { path: path.join(d, 'a.yaml'), kind: 'folder' });
    assert.strictEqual(r.body.ok, false);
    assert.match(r.body.reason, /file/);
    r = await s.call('POST', '/api/tools/path-check', { path: path.join(d, 'b.txt'), kind: 'file', ext: ['.yaml', '.yml'] });
    assert.strictEqual(r.body.ok, false);
    r = await s.call('POST', '/api/tools/path-check', { path: path.join(d, 'nothing'), kind: 'file' });
    assert.match(r.body.reason, /Nothing exists/);
    r = await s.call('POST', '/api/tools/path-check', { path: path.join(d, 'new', 'deeper'), kind: 'folder', allowNew: true });
    assert.ok(r.body.ok && r.body.exists === false, 'a new folder is fine where a folder above it exists');
    r = await s.call('POST', '/api/tools/path-check', { path: 'relative/path', kind: 'folder' });
    assert.strictEqual(r.body.ok, false);
    r = await s.call('GET', `/api/tools/ls?path=${encodeURIComponent(d)}&kind=folder`);
    assert.deepStrictEqual(r.body.entries.map((e) => e.name), ['sub']);
    r = await s.call('GET', `/api/tools/ls?path=${encodeURIComponent(d)}&kind=file&ext=.yaml`);
    assert.deepStrictEqual(r.body.entries.map((e) => e.name).sort(), ['a.yaml', 'sub']);
    r = await s.call('POST', '/api/tools/browse', { kind: 'folder' });
    assert.strictEqual(r.body.native, false, 'without a system picker the in-app browser is used');
  } finally { await s.close(); }
});

test('folder change: refuse unsafe targets, move with a check, keep the old folder until asked', async () => {
  const s = await boot('desktop');
  try {
    fs.writeFileSync(path.join(s.dataDir, 'extra.json'), JSON.stringify({ hello: 'world' }));
    let f = (await s.call('GET', '/api/tools/folders')).body;
    assert.strictEqual(f.fixed, false);
    assert.strictEqual(f.profile.current, s.dataDir);
    assert.strictEqual(f.history.available, false);
    const full = path.join(s.dir, 'full');
    fs.mkdirSync(full); fs.writeFileSync(path.join(full, 'x'), 'x');
    for (const [p, why] of [[full, /not empty/], [path.join(s.dataDir, 'inner'), /inside the current/], [s.dataDir, /already the folder/], ['/etc/nuke', /system folder/], [path.join(s.dir, 'install', 'd'), /install folder/], [path.join(s.dir, 'saved'), /save folder/]]) {
      const r = await s.call('POST', '/api/tools/folders/check', { which: 'profile', path: p, action: 'move' });
      assert.strictEqual(r.body.ok, false, p);
      assert.ok(r.body.reasons.some((x) => why.test(x)), `${p}: ${r.body.reasons.join(' | ')}`);
    }
    const target = path.join(s.dir, 'new-profile');
    const plan = (await s.call('POST', '/api/tools/folders/check', { which: 'profile', path: target, action: 'move' })).body;
    assert.ok(plan.ok, plan.reasons && plan.reasons.join(' '));
    assert.ok(plan.files >= 1 && plan.sample.includes('extra.json'));
    const r = await s.call('POST', '/api/tools/folders/apply', { which: 'profile', path: target, action: 'move' });
    assert.ok(r.body.ok, JSON.stringify(r.body));
    assert.strictEqual(r.body.restartNeeded, true);
    assert.strictEqual(fs.readFileSync(path.join(target, 'extra.json'), 'utf8'), fs.readFileSync(path.join(s.dataDir, 'extra.json'), 'utf8'));
    assert.ok(fs.existsSync(path.join(s.dataDir, 'extra.json')), 'the old folder is kept');
    f = (await s.call('GET', '/api/tools/folders')).body;
    assert.strictEqual(f.profile.pending, target);
    assert.strictEqual(f.profile.previous, s.dataDir);
    assert.strictEqual(tools.resolveDataDir(s.dataDir, path.join(s.dir, 'folder-choice.json')).dir, target, 'the next start uses the new folder');
    const rm = await s.call('POST', '/api/tools/folders/remove-old', { which: 'profile', path: s.dataDir, confirm: 'data' });
    assert.strictEqual(rm.status, 400, 'the folder in use is never removed');
    assert.ok(fs.existsSync(s.dataDir));
    const reset = await s.call('POST', '/api/tools/folders/reset', { which: 'profile' });
    assert.ok(reset.body.ok);
    assert.strictEqual(tools.resolveDataDir(s.dataDir, path.join(s.dir, 'folder-choice.json')).dir, s.dataDir);
  } finally { await s.close(); }
});

test('a failed copy rolls back and leaves nothing half done', async () => {
  const src = tmp();
  fs.writeFileSync(path.join(src, 'a.txt'), 'a');
  fs.mkdirSync(path.join(src, 'deep'));
  fs.writeFileSync(path.join(src, 'deep', 'b.txt'), 'b');
  const dst = path.join(tmp(), 'out');
  const ok = await tools.copyTree(src, dst);
  assert.strictEqual(ok.files, 2);
  assert.strictEqual(fs.readFileSync(path.join(dst, 'deep', 'b.txt'), 'utf8'), 'b');
  // The second copy meets an existing file and must remove what it had already copied.
  const dst2 = path.join(tmp(), 'out2');
  fs.mkdirSync(path.join(dst2, 'deep'), { recursive: true });
  fs.writeFileSync(path.join(dst2, 'deep', 'b.txt'), 'someone else');
  await assert.rejects(() => tools.copyTree(src, dst2));
  assert.strictEqual(fs.existsSync(path.join(dst2, 'a.txt')), false, 'copied files were rolled back');
  assert.strictEqual(fs.readFileSync(path.join(dst2, 'deep', 'b.txt'), 'utf8'), 'someone else', 'existing files are untouched');
});

test('web mode keeps its folder fixed and refuses server paths', async () => {
  const s = await boot('web');
  try {
    const f = await s.call('GET', '/api/tools/folders');
    assert.ok(f.status === 200 ? f.body.fixed : f.status === 401);
    const r = await s.call('POST', '/api/tools/path-check', { path: os.tmpdir(), kind: 'folder' });
    assert.ok([401, 403].includes(r.status));
  } finally { await s.close(); }
});

test('Base64 files are written beside the source, never over an existing file, and verified', async () => {
  const s = await boot('desktop');
  try {
    const d = path.join(s.dir, 'conv');
    fs.mkdirSync(d);
    const bytes = crypto.randomBytes(200000);
    fs.writeFileSync(path.join(d, 'blob.bin'), bytes);
    const run = async (p, direction, extra) => {
      let st = (await s.call('POST', '/api/tools/b64file', Object.assign({ path: p, direction }, extra || {}))).body;
      for (let i = 0; i < 200 && st.state === 'running'; i++) { await wait(20); st = (await s.call('GET', `/api/tools/b64file/status?id=${st.id}`)).body; }
      return st;
    };
    const enc = await run(path.join(d, 'blob.bin'), 'encode', { wrap: 76 });
    assert.strictEqual(enc.state, 'done', enc.error);
    assert.strictEqual(enc.out, path.join(d, 'blob.bin.base64.txt'));
    assert.ok(enc.verified);
    const dec = await run(enc.out, 'decode');
    assert.strictEqual(dec.state, 'done', dec.error);
    assert.strictEqual(dec.out, path.join(d, 'blob (1).bin'), 'the original is not replaced');
    assert.deepStrictEqual(fs.readFileSync(dec.out), bytes);
    assert.deepStrictEqual(fs.readFileSync(path.join(d, 'blob.bin')), bytes);
    fs.writeFileSync(path.join(d, 'bad.base64.txt'), 'abc*def');
    const bad = await run(path.join(d, 'bad.base64.txt'), 'decode');
    assert.strictEqual(bad.state, 'failed');
    assert.ok(!fs.readdirSync(d).some((n) => n.startsWith('bad') && n !== 'bad.base64.txt'), 'a failed decode leaves no file behind');
    const saved = await s.call('POST', '/api/tools/save-file', { name: '../escape.txt', text: 'hi' });
    assert.ok(saved.body.ok);
    assert.strictEqual(path.dirname(saved.body.path), path.join(s.dir, 'saved'), 'saves stay in the save folder');
  } finally { await s.close(); }
});

test('external editor: only the chosen program runs, with the file as its argument, and saves come back', { skip: process.platform === 'win32' }, async () => {
  const s = await boot('desktop');
  try {
    const bin = path.join(s.dir, 'fake-editor');
    fs.writeFileSync(bin, `#!${process.execPath}\nrequire('fs').appendFileSync(process.argv[2], 'regions:\\n  - eu-west-1\\n');\n`, { mode: 0o755 });
    const notExec = path.join(s.dir, 'plain.txt');
    fs.writeFileSync(notExec, 'x', { mode: 0o644 });
    assert.strictEqual((await s.call('POST', '/api/tools/editor', { id: 'custom', bin: notExec })).status, 400);
    assert.ok((await s.call('POST', '/api/tools/editor', { id: 'custom', bin })).body.ok);
    const open = await s.call('POST', '/api/tools/editor/open', { yaml: 'blocklist:\n  - "999999999999"\n' });
    assert.ok(open.body.ok, JSON.stringify(open.body));
    assert.strictEqual(path.dirname(path.dirname(open.body.file)), fs.realpathSync(os.tmpdir()) === os.tmpdir() ? os.tmpdir() : path.dirname(path.dirname(open.body.file)));
    let st;
    for (let i = 0; i < 60; i++) { st = (await s.call('GET', '/api/tools/editor/status')).body; if (st.version > 0) break; await wait(100); }
    assert.ok(st.version > 0 && st.changed, 'the save was noticed');
    assert.match(st.yaml, /eu-west-1/);
    assert.ok((await s.call('POST', '/api/tools/editor/accepted', {})).body.ok);
    assert.strictEqual((await s.call('GET', '/api/tools/editor/status')).body.changed, false);
    assert.ok((await s.call('POST', '/api/tools/editor/close', {})).body.ok);
    assert.strictEqual((await s.call('GET', '/api/tools/editor/status')).body.open, false);
  } finally { await s.close(); }
});

test('presets route returns only valid configs for the signed-in account', async () => {
  const s = await boot('desktop');
  try {
    const r = (await s.call('GET', '/api/tools/presets')).body;
    assert.ok(r.base.accounts[ACCOUNT]);
    assert.ok(r.config.length >= 4);
    for (const p of r.config) assert.deepStrictEqual(p.errors, [], p.title);
    assert.ok(r.filters.length >= 2);
  } finally { await s.close(); }
});
