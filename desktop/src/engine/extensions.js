'use strict';
// Extensions: folders with an extension.json manifest and a program in any language.
// The app starts the program only when one of its hooks runs, talks to it with newline-delimited
// JSON over stdin and stdout, and stops it after the answer or when the time limit runs out.
// A broken or slow extension can never take the app down, and it never receives credentials.
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const X = require('../ui/extcore');

const BUILTIN_DIR = path.join(__dirname, '..', '..', 'extensions');
// Only these variables reach an extension. AWS, Azure and Google settings and keys never do.
const ENV_KEEP = ['PATH', 'Path', 'PATHEXT', 'SystemRoot', 'SYSTEMROOT', 'WINDIR', 'windir', 'COMSPEC', 'TEMP', 'TMP', 'TMPDIR', 'LANG', 'LC_ALL', 'LC_CTYPE'];
const fail = (message, status) => Object.assign(new Error(message), { status: status || 400 });

function safeEnv(base) {
  const env = {};
  for (const k of ENV_KEEP) if (base[k] != null) env[k] = base[k];
  env.MATERIAL_AWS_NUKE_EXTENSION_PROTOCOL = String(X.PROTOCOL_VERSION);
  env.PYTHONIOENCODING = 'utf-8';
  env.PYTHONDONTWRITEBYTECODE = '1';
  return env;
}

// Works out the program and arguments for a manifest entry, all inside the extension folder.
function resolveEntry(folder, entry, baseEnv) {
  const env = safeEnv(baseEnv || process.env);
  const args = entry.args.slice();
  let command;
  if (entry.command === 'node') { command = process.execPath; env.ELECTRON_RUN_AS_NODE = '1'; }
  else if (X.RUNTIMES.includes(entry.command)) command = entry.command;
  else {
    const p = path.resolve(folder, entry.command);
    if (!isInside(folder, p)) throw fail(`Its program ${entry.command} is outside its folder.`);
    if (!fs.existsSync(p)) throw fail(`Its program ${entry.command} is missing from its folder.`);
    command = p;
  }
  return { command, args, env };
}
function isInside(dir, p) {
  const rel = path.relative(path.resolve(dir), path.resolve(p));
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

// Runs one exchange: hello, one request, one response. Resolves { result, ms, log, stderr } or
// rejects with an Error whose message says in plain words what went wrong.
function exchange(o) {
  const t0 = Date.now();
  const maxOut = o.maxOutput || X.LIMITS.answerBytes;
  const timeoutMs = o.timeoutMs || X.LIMITS.timeoutMs;
  const requestLine = JSON.stringify({ type: 'request', id: o.requestId || 'r1', hook: o.hook, payload: o.payload }) + '\n';
  if (Buffer.byteLength(requestLine) > X.LIMITS.requestBytes) return Promise.reject(fail(`The request is ${Buffer.byteLength(requestLine)} bytes; the limit is ${X.LIMITS.requestBytes}.`));
  return new Promise((resolve, reject) => {
    let child;
    try { child = spawn(o.command, o.args, { cwd: o.cwd, env: o.env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, shell: false }); } catch (e) { return reject(fail(`It could not start: ${e.message}`)); }
    let done = false;
    let outBytes = 0;
    let buf = '';
    let stderr = '';
    let said = false;
    let lineNo = 0;
    const log = [];
    const finish = (err, result) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (err) { try { child.kill('SIGKILL'); } catch { /* already gone */ } }
      else {
        try { child.stdin.end(JSON.stringify({ type: 'bye' }) + '\n'); } catch { /* closed */ }
        setTimeout(() => { try { if (child.exitCode == null) child.kill('SIGKILL'); } catch { /* gone */ } }, 500).unref();
      }
      const ms = Date.now() - t0;
      if (err) { err.ms = ms; err.log = log; err.stderr = stderr; reject(err); } else resolve({ result, ms, log, stderr });
    };
    const timer = setTimeout(() => finish(fail(`It did not answer within ${(timeoutMs / 1000).toFixed(1)} s, so the app stopped it.`, 504)), timeoutMs);
    const write = (obj) => { try { child.stdin.write(JSON.stringify(obj) + '\n'); } catch { /* the exit handler reports it */ } };
    child.on('error', (e) => finish(fail(e.code === 'ENOENT' ? `It could not start: the program ${o.label || o.command} was not found on this computer.` : `It could not start: ${e.message}`, 502)));
    child.stdin.on('error', () => { /* the extension closed its input early; the exit handler reports it */ });
    child.stderr.on('data', (d) => { if (stderr.length < X.LIMITS.stderrBytes) stderr = (stderr + d.toString('utf8')).slice(0, X.LIMITS.stderrBytes); });
    child.stdout.on('data', (d) => {
      if (done) return;
      outBytes += d.length;
      if (outBytes > maxOut) return finish(fail(`Its answer is larger than the ${Math.round(maxOut / 1024)} KB limit, so the app stopped it.`, 413));
      buf += d.toString('utf8');
      let i;
      while (!done && (i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).replace(/\r$/, '');
        buf = buf.slice(i + 1);
        lineNo++;
        if (!line.trim()) continue;
        let msg;
        try { msg = JSON.parse(line); } catch { return finish(fail(`Line ${lineNo} of its output is not JSON. Extensions must write one JSON message per line and send any other text to stderr.`, 502)); }
        if (!msg || typeof msg !== 'object') return finish(fail(`Line ${lineNo} of its output is not a JSON object.`, 502));
        if (msg.type === 'log') { if (log.length < X.LIMITS.logLines) log.push(String(msg.message == null ? '' : msg.message).slice(0, 300)); continue; }
        if (msg.type === 'hello') {
          if (said) continue;
          if (msg.protocol !== X.PROTOCOL_VERSION) return finish(fail(`It speaks protocol ${JSON.stringify(msg.protocol)}; this app speaks protocol ${X.PROTOCOL_VERSION}.`, 502));
          said = true;
          child.stdin.write(requestLine);
          continue;
        }
        if (msg.type === 'response') {
          if (!said) return finish(fail('It answered before saying hello.', 502));
          if (msg.id !== (o.requestId || 'r1')) return finish(fail('It answered a request the app did not send.', 502));
          if (msg.error) return finish(fail(`It reported an error: ${String((msg.error && msg.error.message) || msg.error).slice(0, 300)}`, 502));
          if (!('result' in msg)) return finish(fail('Its response has neither result nor error.', 502));
          return finish(null, msg.result);
        }
        return finish(fail(`It sent a message of an unknown type: ${String(msg.type).slice(0, 40)}.`, 502));
      }
    });
    child.on('exit', (code, signal) => {
      if (done) return;
      const tail = stderr.trim().split(/\r?\n/).slice(-3).join(' | ').slice(0, 300);
      finish(fail(`It stopped before answering (${signal ? `signal ${signal}` : `exit code ${code}`})${tail ? `: ${tail}` : '.'}`, 502));
    });
    write({ type: 'hello', protocol: X.PROTOCOL_VERSION, app: 'material-aws-nuke', appVersion: o.appVersion || '0.0.0', extension: o.extension || null, granted: o.granted || [], limits: { timeoutMs, answerBytes: maxOut } });
  });
}

// ---------- Folders ----------
function readManifest(folder) {
  const file = path.join(folder, X.MANIFEST_FILE);
  let st;
  try { st = fs.lstatSync(file); } catch { return { ok: false, manifest: null, errors: [`The folder has no ${X.MANIFEST_FILE}.`] }; }
  if (!st.isFile()) return { ok: false, manifest: null, errors: [`${X.MANIFEST_FILE} is not a plain file.`] };
  if (st.size > X.LIMITS.manifestBytes) return X.validateManifest(null, { bytes: st.size });
  const r = X.parseManifest(fs.readFileSync(file, 'utf8'));
  if (!r.ok) return r;
  // The program, or for node and python the script given as the first argument, must be in the folder.
  const e = r.manifest.entry;
  const program = X.RUNTIMES.includes(e.command) ? (e.args[0] && !e.args[0].startsWith('-') ? e.args[0] : null) : e.command;
  if (program && !fs.existsSync(path.join(folder, program))) return { ok: false, manifest: null, errors: [`Its program ${program} is missing from the folder.`] };
  return r;
}
function subfolders(dir) {
  try { return fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory() && !e.name.startsWith('.')).map((e) => e.name).sort(); } catch { return []; }
}
// Copies an extension folder: plain files and folders only, no links, bounded in size and count.
function copyFolder(from, to) {
  let files = 0;
  let bytes = 0;
  const walk = (a, b) => {
    fs.mkdirSync(b, { recursive: true });
    for (const e of fs.readdirSync(a, { withFileTypes: true })) {
      const s = path.join(a, e.name);
      const d = path.join(b, e.name);
      if (e.isSymbolicLink()) continue;
      if (e.isDirectory()) { if (e.name === 'node_modules' || e.name === '.git') continue; walk(s, d); continue; }
      if (!e.isFile()) continue;
      files++;
      bytes += fs.statSync(s).size;
      if (files > 500 || bytes > 20 * 1048576) throw fail('That folder is too large for an extension (more than 500 files or 20 MB).');
      fs.copyFileSync(s, d);
    }
  };
  walk(from, to);
}

class ExtensionHost {
  constructor(o) {
    this.dataDir = o.dataDir;
    this.userDir = path.join(o.dataDir, 'extensions');
    this.builtinDir = o.builtinDir || BUILTIN_DIR;
    this.store = o.store;
    this.appVersion = o.appVersion || '0.0.0';
    this.env = o.env || process.env;
    fs.mkdirSync(this.userDir, { recursive: true });
    this.scan();
  }

  // Reads every extension folder. A copy in the data folder with a built-in's id replaces the built-in.
  scan() {
    const byId = new Map();
    const broken = [];
    const add = (dir, name, builtIn) => {
      const folder = path.join(dir, name);
      const r = readManifest(folder);
      if (!r.ok) { broken.push({ key: `${builtIn ? 'builtin' : 'folder'}:${name}`, folder, builtIn, folderName: name, errors: r.errors }); return; }
      const m = r.manifest;
      const prev = byId.get(m.id);
      if (prev && !prev.builtIn) { broken.push({ key: `folder:${name}`, folder, builtIn, folderName: name, errors: [`Another folder (${prev.folderName}) already uses the id ${m.id}.`] }); return; }
      byId.set(m.id, { key: m.id, id: m.id, folder, folderName: name, builtIn, overridesBuiltIn: !!(prev && prev.builtIn), manifest: m, errors: [] });
    };
    for (const n of subfolders(this.builtinDir)) add(this.builtinDir, n, true);
    for (const n of subfolders(this.userDir)) add(this.userDir, n, false);
    this.entries = [...byId.values()].sort((a, b) => a.manifest.name.localeCompare(b.manifest.name)).concat(broken);
    return this.entries;
  }

  cfg() { return Object.assign({ states: {}, masterOff: false }, this.store.get('extensions') || {}); }
  saveCfg(c) { this.store.set('extensions', c); }
  stateOf(id) { const c = this.cfg(); return Object.assign({ enabled: false, consent: null }, c.states[id] || {}, { masterOff: !!c.masterOff }); }
  find(id) { const e = this.entries.find((x) => x.id === id || x.key === id); if (!e) throw fail('There is no extension with that id. Press Reload if you just added it.', 404); return e; }

  runsOf(id) { return ((this.store.get('extensionRuns') || {})[id] || []); }
  record(id, rec) {
    const all = this.store.get('extensionRuns') || {};
    all[id] = [rec].concat(all[id] || []).slice(0, X.LIMITS.runsKept);
    this.store.set('extensionRuns', all);
  }

  // Everything the manager screen shows.
  list() {
    const c = this.cfg();
    return {
      masterOff: !!c.masterOff,
      folder: this.userDir,
      builtinFolder: this.builtinDir,
      protocol: X.PROTOCOL_VERSION,
      manifestVersion: X.MANIFEST_VERSION,
      limits: X.LIMITS,
      extensions: this.entries.map((e) => {
        if (!e.manifest) return { key: e.key, id: null, name: e.folderName, folderName: e.folderName, builtIn: e.builtIn, folder: e.folder, valid: false, errors: e.errors, state: 'error', runs: [] };
        const st = this.stateOf(e.id);
        const consent = X.consentState(e.manifest, st.consent);
        const state = !st.enabled ? 'off' : consent.needed ? 'consent' : c.masterOff ? 'master-off' : 'on';
        return Object.assign({ key: e.key, folderName: e.folderName, builtIn: e.builtIn, overridesBuiltIn: e.overridesBuiltIn, folder: e.folder, valid: true, errors: [], enabled: !!st.enabled, state, consent, granted: X.granted(e.manifest, st.consent), runs: this.runsOf(e.id) }, e.manifest);
      }),
    };
  }

  // Turning one on needs an allow that names exactly its current version and permissions when consent is due.
  setEnabled(id, enabled, allow) {
    const e = this.find(id);
    if (!e.manifest) throw fail('This extension cannot be turned on until its manifest is fixed.', 409);
    const c = this.cfg();
    const st = Object.assign({ enabled: false, consent: null }, c.states[e.id] || {});
    if (enabled) {
      const need = X.consentState(e.manifest, st.consent);
      if (need.needed) {
        if (!X.allowMatches(e.manifest, allow)) throw Object.assign(fail(`${e.manifest.name} ${e.manifest.version} needs your consent for exactly these permissions: ${e.manifest.permissions.join(', ') || 'none'}.`, 409), { consent: need });
        st.consent = { version: e.manifest.version, permissions: e.manifest.permissions.slice(), at: Date.now() };
      }
    }
    st.enabled = !!enabled;
    c.states[e.id] = st;
    this.saveCfg(c);
    return this.list();
  }
  setMaster(off) { const c = this.cfg(); c.masterOff = !!off; this.saveCfg(c); return this.list(); }

  // Runs one hook on one extension. Refuses, without starting anything, unless it is on and allowed.
  async invoke(id, hook, src, opts) {
    const o = opts || {};
    const e = this.find(id);
    const st = this.stateOf(e.id);
    // The test button may run a turned-off extension, but only with permissions the user allowed
    // before, and never while the master switch has every extension off.
    const testState = o.test ? Object.assign({}, st, { enabled: true }) : st;
    const block = X.hookBlock(hook, e.manifest, testState);
    if (block) throw fail(`${e.manifest ? e.manifest.name : e.folderName} was not called: ${block}`, 403);
    const m = e.manifest;
    if (hook === 'export.format' && !m.exports.some((x) => x.id === (src && src.format))) throw fail(`${m.name} does not offer that export format.`, 400);
    const granted = X.granted(m, st.consent);
    const built = X.buildPayload(hook, src);
    const rec = { at: Date.now(), hook, test: !!o.test, ok: false, ms: 0, summary: '', error: null, log: [], redacted: built.redacted, truncated: built.payload.truncated || null };
    try {
      const entry = resolveEntry(e.folder, m.entry, this.env);
      const r = await exchange({ command: entry.command, args: entry.args, env: entry.env, cwd: e.folder, label: m.entry.command, hook, payload: built.payload, timeoutMs: m.timeoutMs,
        maxOutput: hook === 'export.format' ? X.LIMITS.exportAnswerBytes : X.LIMITS.answerBytes, appVersion: this.appVersion, extension: { id: m.id, version: m.version }, granted });
      rec.ms = r.ms;
      rec.log = r.log;
      const v = X.validateAnswer(hook, r.result, granted);
      if (!v.ok) throw Object.assign(fail(`Its answer was not accepted: ${v.errors.slice(0, 3).join(' ')}`, 502), { ms: r.ms, log: r.log });
      rec.ok = true;
      rec.summary = X.describe(hook, v.result) + (v.dropped.length ? ` (ignored: ${v.dropped.join(', ')})` : '');
      this.record(m.id, rec);
      return { id: m.id, name: m.name, version: m.version, builtIn: e.builtIn, hook, ok: true, ms: r.ms, result: v.result, dropped: v.dropped, truncated: rec.truncated, redacted: built.redacted, test: !!o.test };
    } catch (err) {
      rec.ms = err.ms || rec.ms;
      rec.log = err.log || rec.log;
      rec.error = err.message;
      this.record(m.id, rec);
      return { id: m.id, name: m.name, version: m.version, builtIn: e.builtIn, hook, ok: false, ms: rec.ms, error: `${m.name}: ${err.message}`, test: !!o.test };
    }
  }

  // Runs a hook on every extension that is on and allowed to receive it. Failures come back as results.
  async runHook(hook, src, only) {
    if (!X.HOOKS[hook]) throw fail(`There is no hook called ${hook}.`);
    const c = this.cfg();
    if (c.masterOff) return { masterOff: true, results: [] };
    const targets = this.entries.filter((e) => e.manifest && (!only || e.id === only) && !X.hookBlock(hook, e.manifest, this.stateOf(e.id)));
    const results = await Promise.all(targets.map((e) => this.invoke(e.id, hook, src)));
    return { masterOff: false, results };
  }

  // Export formats offered by extensions that are on and allowed to add them.
  exportFormats() {
    if (this.cfg().masterOff) return [];
    return this.entries.filter((e) => e.manifest && !X.hookBlock('export.format', e.manifest, this.stateOf(e.id)))
      .flatMap((e) => e.manifest.exports.map((x) => Object.assign({ extensionId: e.id, extensionName: e.manifest.name }, x)));
  }

  // Copies a folder into the data folder. Asks (status 409) before replacing an installed copy.
  install(from, replace) {
    const src = path.resolve(String(from || ''));
    if (!from || !fs.existsSync(src) || !fs.statSync(src).isDirectory()) throw fail('Pick a folder that holds an extension.json.');
    if (isInside(this.userDir, src)) throw fail('That folder is already inside the extensions folder. Press Reload instead.');
    const r = readManifest(src);
    if (!r.ok) throw Object.assign(fail(`That folder is not a valid extension: ${r.errors.join(' ')}`), { errors: r.errors });
    const m = r.manifest;
    const dest = path.join(this.userDir, m.id);
    const existing = this.entries.find((x) => x.id === m.id && !x.builtIn);
    if (existing && !replace) {
      const same = existing.manifest.version === m.version;
      throw Object.assign(fail(same ? `${m.name} ${m.version} is already installed. Replace it with this copy?` : `${m.name} ${existing.manifest.version} is installed. Replace it with version ${m.version}? It stays off until you allow it again.`, 409), { needsReplace: true, current: existing.manifest.version, incoming: m.version });
    }
    const tmp = `${dest}.incoming-${process.pid}-${Date.now()}`;
    try { copyFolder(src, tmp); } catch (e) { fs.rmSync(tmp, { recursive: true, force: true }); throw e; }
    if (existing) fs.rmSync(existing.folder, { recursive: true, force: true });
    fs.rmSync(dest, { recursive: true, force: true });
    fs.renameSync(tmp, dest);
    this.scan();
    return Object.assign(this.list(), { installed: m.id });
  }

  // Removes an extension that lives in the data folder. Built-in extensions can only be turned off.
  remove(key) {
    const e = this.entries.find((x) => x.id === key || x.key === key);
    if (!e) throw fail('There is no extension with that id.', 404);
    if (e.builtIn) throw fail('Built-in extensions cannot be removed. Turn it off instead.', 409);
    if (!isInside(this.userDir, e.folder) || path.resolve(e.folder) === path.resolve(this.userDir)) throw fail('That folder is not inside the extensions folder.', 409);
    fs.rmSync(e.folder, { recursive: true, force: true });
    if (e.id) { const c = this.cfg(); delete c.states[e.id]; this.saveCfg(c); const runs = this.store.get('extensionRuns') || {}; delete runs[e.id]; this.store.set('extensionRuns', runs); }
    this.scan();
    return this.list();
  }
}

module.exports = { ExtensionHost, exchange, resolveEntry, readManifest, safeEnv, BUILTIN_DIR };
