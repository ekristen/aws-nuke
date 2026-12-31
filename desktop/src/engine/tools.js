'use strict';
// Server side of the Tools module: where the profile folder and the save folder live (with a
// safe move, copy or fresh start and local git history), path checks for the path drop helper,
// a small folder browser, the external editor for the config YAML, and Base64 conversion of
// files written next to the original. Desktop only where it touches the user's own disk.
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFile, spawn } = require('child_process');
const B64 = require('../ui/b64core');
const TC = require('../ui/toolscore');

const err = (message, status = 400) => Object.assign(new Error(message), { status });
const isWin = (pl) => (pl || process.platform) === 'win32';

// ---------- The folder choice file ----------
// Kept next to (never inside) the default profile folder, so it is found before the profile is.
const EMPTY_CHOICE = () => ({ version: 1, profile: null, save: null, previous: {}, history: true });
function readChoice(file) {
  try { const d = JSON.parse(fs.readFileSync(file, 'utf8')); return Object.assign(EMPTY_CHOICE(), d && typeof d === 'object' ? d : {}); } catch { return EMPTY_CHOICE(); }
}
function writeChoice(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, file);
}
// Which profile folder to use at launch. A chosen folder that cannot be reached is reported,
// never silently replaced: the app starts on the default and says so.
function resolveDataDir(defaultDir, choiceFile) {
  const c = readChoice(choiceFile);
  if (!c.profile) return { dir: defaultDir, chosen: false, problem: null };
  try {
    if (!fs.statSync(c.profile).isDirectory()) return { dir: defaultDir, chosen: true, problem: { path: c.profile, reason: 'The chosen profile folder is a file, not a folder.' } };
    fs.accessSync(c.profile, fs.constants.R_OK | fs.constants.W_OK);
    return { dir: c.profile, chosen: true, problem: null };
  } catch (e) {
    return { dir: defaultDir, chosen: true, problem: { path: c.profile, reason: e.code === 'ENOENT' ? 'The chosen profile folder cannot be found. Is a drive or network share missing?' : 'The chosen profile folder cannot be read and written.' } };
  }
}
function defaultLabel(which, platform) {
  const pl = platform || process.platform;
  if (which === 'save') return pl === 'win32' ? '%USERPROFILE%\\Documents\\Material AWS Nuke' : '$HOME/Documents/Material AWS Nuke';
  if (pl === 'win32') return '%APPDATA%\\Material AWS Nuke\\data';
  if (pl === 'darwin') return '$HOME/Library/Application Support/Material AWS Nuke/data';
  return '$XDG_CONFIG_HOME/Material AWS Nuke/data (usually ~/.config)';
}

// ---------- Paths ----------
function expand(p) {
  if (typeof p !== 'string' || !p.trim() || p.includes('\0')) return null;
  let s = p.trim().replace(/^"(.*)"$/, '$1');
  if (s === '~' || /^~[\\/]/.test(s)) s = path.join(os.homedir(), s.slice(1));
  if (!path.isAbsolute(s)) return null;
  return path.resolve(s);
}
const inside = (child, parent) => { const r = path.relative(parent, child); return r === '' || (!!r && !r.startsWith('..') && !path.isAbsolute(r)); };
const sameOrInside = (a, b) => { const x = isWin() ? a.toLowerCase() : a; const y = isWin() ? b.toLowerCase() : b; return inside(x, y); };

// Checks a path typed, pasted, dropped or picked. kind: 'folder' | 'file' | 'any'. ext: '.yaml' or a list.
// allowNew: a folder that does not exist yet is fine when a folder above it does (it is created later).
function checkPath(p, kind = 'any', ext, allowNew) {
  const resolved = expand(p);
  if (!resolved) return { ok: false, reason: 'Type a full path, for example /home/you/folder or C:\\Users\\you\\folder.' };
  let st;
  try { st = fs.statSync(resolved); } catch {
    if (allowNew && kind === 'folder') { const up = nearestExisting(resolved); if (up && fs.statSync(up).isDirectory()) return { ok: true, resolved, exists: false, isDir: true, createdIn: up }; }
    return { ok: false, resolved, exists: false, reason: `Nothing exists at ${resolved}.` };
  }
  const isDir = st.isDirectory();
  if (kind === 'folder' && !isDir) return { ok: false, resolved, exists: true, isDir, reason: 'This is a file. This box takes a folder.' };
  if (kind === 'file' && isDir) return { ok: false, resolved, exists: true, isDir, reason: 'This is a folder. This box takes a file.' };
  const exts = [].concat(ext || []).map((x) => String(x).toLowerCase());
  if (kind === 'file' && exts.length && !exts.some((x) => resolved.toLowerCase().endsWith(x))) return { ok: false, resolved, exists: true, isDir, reason: `This box takes a ${exts.join(' or ')} file.` };
  return { ok: true, resolved, exists: true, isDir, size: isDir ? null : st.size };
}

function roots() {
  if (isWin()) { const out = []; for (let c = 67; c <= 90; c++) { const d = `${String.fromCharCode(c)}:\\`; try { fs.accessSync(d); out.push(d); } catch { /* no such drive */ } } return out.concat(os.homedir()); }
  return ['/', os.homedir()];
}
function listDir(p, kind = 'any', ext) {
  const dir = expand(p || os.homedir()) || os.homedir();
  let ents;
  try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { throw err(e.code === 'ENOENT' ? `${dir} does not exist.` : `${dir} cannot be opened.`); }
  const exts = [].concat(ext || []).map((x) => String(x).toLowerCase());
  const entries = [];
  for (const d of ents) {
    if (entries.length >= 2000) break;
    const full = path.join(dir, d.name);
    let isDir = d.isDirectory();
    if (d.isSymbolicLink()) { try { isDir = fs.statSync(full).isDirectory(); } catch { continue; } }
    if (!isDir && kind === 'folder') continue;
    if (!isDir && exts.length && !exts.some((x) => d.name.toLowerCase().endsWith(x))) continue;
    entries.push({ name: d.name, path: full, isDir, hidden: d.name.startsWith('.') });
  }
  entries.sort((a, b) => (a.isDir === b.isDir ? a.name.localeCompare(b.name) : a.isDir ? -1 : 1));
  const parent = path.dirname(dir);
  return { path: dir, parent: parent !== dir ? parent : null, entries, truncated: ents.length > entries.length && entries.length >= 2000, roots: roots() };
}

// ---------- Folder validation, copy and rollback ----------
function systemFolders(platform) {
  if (isWin(platform)) {
    const e = process.env;
    return [e.SystemRoot || 'C:\\Windows', e.ProgramFiles || 'C:\\Program Files', e['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', e.ProgramData || 'C:\\ProgramData'].filter(Boolean);
  }
  const common = ['/bin', '/boot', '/dev', '/etc', '/lib', '/lib64', '/proc', '/run', '/sbin', '/sys', '/usr', '/var/lib', '/var/log', '/var/run', '/var/cache'];
  return platform === 'darwin' ? common.concat(['/System', '/Library', '/Applications', '/private/etc', '/private/var/db']) : common;
}
const ROOT_LIKE = (p) => path.parse(p).root === p;

function nearestExisting(p) { let cur = p; while (cur && !fs.existsSync(cur)) { const up = path.dirname(cur); if (up === cur) return null; cur = up; } return cur; }
function canWrite(dir) {
  const probe = path.join(dir, `.write-check-${process.pid}-${crypto.randomBytes(4).toString('hex')}`);
  try { fs.writeFileSync(probe, 'x', { flag: 'wx' }); fs.unlinkSync(probe); return true; } catch { return false; }
}
function freeBytes(dir) { try { const s = fs.statfsSync(dir); return Number(s.bavail) * Number(s.bsize); } catch { return null; } }

// Every file under dir, relative, with sizes. Skips sockets and other special files.
function walk(dir, limit = 200000) {
  const files = [];
  let bytes = 0;
  const go = (rel) => {
    for (const d of fs.readdirSync(path.join(dir, rel), { withFileTypes: true })) {
      if (files.length >= limit) throw err('This folder holds too many files to move safely from the app.');
      const r = path.join(rel, d.name);
      if (d.isDirectory()) go(r);
      else if (d.isFile()) { const s = fs.statSync(path.join(dir, r)).size; files.push({ rel: r, size: s }); bytes += s; }
    }
  };
  if (fs.existsSync(dir)) go('');
  return { files, bytes };
}

// Is `target` a good home for the profile or save folder? Changes nothing.
function validateFolder(target, o) {
  const reasons = [];
  const resolved = expand(target);
  if (!resolved) return { ok: false, reasons: ['Choose a full folder path.'] };
  const exists = fs.existsSync(resolved);
  if (exists && !fs.statSync(resolved).isDirectory()) reasons.push('That path is a file, not a folder.');
  const base = exists ? resolved : nearestExisting(resolved);
  if (!base) reasons.push('Neither the folder nor any folder above it exists.');
  else if (!fs.statSync(base).isDirectory()) reasons.push(`${base} is a file, so the folder cannot be created there.`);
  else if (!canWrite(base)) reasons.push(exists ? 'The app cannot write into that folder.' : `The folder would be created inside ${base}, which the app cannot write to.`);
  if (ROOT_LIKE(resolved)) reasons.push('A whole drive or the root folder cannot hold the app\'s data. Pick or create a folder inside it.');
  for (const s of systemFolders(o.platform)) if (sameOrInside(resolved, path.resolve(s))) { reasons.push(`${s} is a system folder. Pick a folder of your own.`); break; }
  if (o.installDir && (sameOrInside(resolved, o.installDir) || sameOrInside(o.installDir, resolved))) reasons.push('That is the app\'s install folder (or holds it). Updates replace it, so data there would be lost.');
  if (o.other && (sameOrInside(resolved, o.other) || sameOrInside(o.other, resolved))) reasons.push(`It is the same as, inside, or around the ${o.which === 'profile' ? 'save' : 'profile'} folder (${o.other}). Keep the two apart.`);
  if (o.current && sameOrInside(resolved, o.current) && resolved !== o.current) reasons.push('That folder is inside the current one, so the data would be copied into itself.');
  if (o.current && resolved === path.resolve(o.current)) reasons.push('That is already the folder in use.');
  if (exists && o.action !== 'fresh' && fs.statSync(resolved).isDirectory()) {
    const left = fs.readdirSync(resolved).filter((n) => !n.startsWith('.write-check-'));
    if (left.length) reasons.push('The folder is not empty. Moving or copying needs an empty or new folder; choose Start fresh to use a folder that already has files.');
  }
  const free = base ? freeBytes(base) : null;
  const need = o.needBytes || 0;
  if (free != null && need && free < need * 1.1 + 1048576) reasons.push(`Not enough free space: ${B64.fmtBytes(need)} needs to move and ${B64.fmtBytes(free)} is free.`);
  return { ok: !reasons.length, reasons, resolved, exists, free, needBytes: need };
}

const sha256File = (f) => new Promise((resolve, reject) => { const h = crypto.createHash('sha256'); fs.createReadStream(f).on('data', (d) => h.update(d)).on('end', () => resolve(h.digest('hex'))).on('error', reject); });

// Copies src into dst (which must be empty or new), checks every file's SHA-256, and on any failure
// removes only what it created. -> { files, bytes } or throws with .copied and .failedAt.
async function copyTree(src, dst, onProgress) {
  const { files, bytes } = walk(src);
  const created = [];
  const madeDirs = [];
  const mk = (d) => { const missing = []; let c = d; while (!fs.existsSync(c)) { missing.unshift(c); c = path.dirname(c); } for (const m of missing) { fs.mkdirSync(m); madeDirs.push(m); } };
  let done = 0;
  try {
    mk(dst);
    for (const f of files) {
      const from = path.join(src, f.rel); const to = path.join(dst, f.rel);
      mk(path.dirname(to));
      fs.copyFileSync(from, to, fs.constants.COPYFILE_EXCL);
      created.push(to);
      if ((await sha256File(from)) !== (await sha256File(to))) throw err(`${f.rel} did not copy correctly.`);
      done += f.size;
      if (onProgress) onProgress({ done, total: bytes, file: f.rel });
    }
    return { files: files.length, bytes };
  } catch (e) {
    rollback(created, madeDirs);
    throw Object.assign(e, { copied: created.length, failedAt: files[created.length] ? files[created.length].rel : null, total: files.length });
  }
}
function rollback(created, madeDirs) {
  for (const f of created.slice().reverse()) { try { fs.unlinkSync(f); } catch { /* already gone */ } }
  for (const d of (madeDirs || []).slice().reverse()) { try { fs.rmdirSync(d); } catch { /* not empty or gone */ } }
}

// ---------- Local history with git ----------
const GITIGNORE = [
  '# Written by Material AWS Nuke. Rebuildable and temporary files stay out of the history.',
  '*.tmp', '*.part', '*.lock', '*.log', 'logs/', 'cache/', 'Cache/', 'GPUCache/', 'Code Cache/', 'Crashpad/', 'Crash Reports/', 'tmp/', '.write-check-*', 'bin/', 'downloads/', '',
].join('\n');
function findOnPath(name, env, platform) {
  const e = env || process.env;
  const exts = isWin(platform) ? (e.PATHEXT || '.EXE;.CMD;.BAT').split(';').concat(['']) : [''];
  for (const dir of String(e.PATH || e.Path || '').split(path.delimiter).filter(Boolean)) {
    for (const x of exts) {
      const f = path.join(dir, name + x.toLowerCase());
      const g = path.join(dir, name + x);
      for (const c of [g, f]) { try { const s = fs.statSync(c); if (s.isFile()) { if (!isWin(platform)) fs.accessSync(c, fs.constants.X_OK); return c; } } catch { /* keep looking */ } }
    }
  }
  return null;
}
const runFile = (bin, args, cwd, timeout = 20000) => new Promise((resolve) => {
  execFile(bin, args, { cwd, timeout, windowsHide: true, maxBuffer: 4 << 20, env: Object.assign({}, process.env, { GIT_TERMINAL_PROMPT: '0' }) }, (e, stdout, stderr) => resolve({ ok: !e, code: e ? e.code : 0, stdout: String(stdout || ''), stderr: String(stderr || '') }));
});
class History {
  constructor(bin) { this.bin = bin; this.busy = new Set(); }
  available() { return !!this.bin; }
  async isRepo(dir) { return fs.existsSync(path.join(dir, '.git')); }
  async count(dir) { if (!this.bin || !(await this.isRepo(dir))) return 0; const r = await runFile(this.bin, ['rev-list', '--count', 'HEAD'], dir); return r.ok ? Number(r.stdout.trim()) || 0 : 0; }
  // Reuses an existing repository as it is; otherwise starts one with the app's .gitignore.
  async ensure(dir) {
    if (!this.bin) return { ok: false, reason: 'Git is not installed, so local history is off.' };
    fs.mkdirSync(dir, { recursive: true });
    let created = false;
    if (!(await this.isRepo(dir))) {
      const r = await runFile(this.bin, ['init', '-q'], dir);
      if (!r.ok) return { ok: false, reason: r.stderr.trim() || 'git init failed.' };
      created = true;
    }
    const gi = path.join(dir, '.gitignore');
    if (!fs.existsSync(gi) || fs.readFileSync(gi, 'utf8').startsWith('# Written by Material AWS Nuke')) fs.writeFileSync(gi, GITIGNORE);
    await runFile(this.bin, ['config', 'user.name', 'Material AWS Nuke'], dir);
    await runFile(this.bin, ['config', 'user.email', 'history@material-aws-nuke.invalid'], dir);
    await runFile(this.bin, ['config', 'commit.gpgsign', 'false'], dir);
    if (created) await this.snapshot(dir, 'Start local history');
    return { ok: true, created, commits: await this.count(dir) };
  }
  // Records a version when anything changed. Never throws; never runs twice at once for a folder.
  async snapshot(dir, message) {
    if (!this.bin || this.busy.has(dir) || !(await this.isRepo(dir))) return { committed: false };
    this.busy.add(dir);
    try {
      const st = await runFile(this.bin, ['status', '--porcelain'], dir);
      if (!st.ok || !st.stdout.trim()) return { committed: false };
      const add = await runFile(this.bin, ['add', '-A'], dir);
      if (!add.ok) return { committed: false, error: add.stderr.trim() };
      const c = await runFile(this.bin, ['commit', '-q', '-m', message || 'Settled change'], dir);
      return { committed: c.ok, error: c.ok ? null : c.stderr.trim() };
    } finally { this.busy.delete(dir); }
  }
}

// ---------- External editor ----------
const EDITORS = [
  { id: 'code', label: 'Visual Studio Code', cmd: 'code', exe: 'Code.exe', paths: { win32: ['%LOCALAPPDATA%\\Programs\\Microsoft VS Code\\bin\\code.cmd', '%ProgramFiles%\\Microsoft VS Code\\bin\\code.cmd'], darwin: ['/Applications/Visual Studio Code.app/Contents/Resources/app/bin/code'], linux: ['/usr/bin/code', '/snap/bin/code', '/usr/share/code/bin/code'] } },
  { id: 'code-insiders', label: 'Visual Studio Code Insiders', cmd: 'code-insiders', exe: 'Code - Insiders.exe', paths: { win32: ['%LOCALAPPDATA%\\Programs\\Microsoft VS Code Insiders\\bin\\code-insiders.cmd'], darwin: ['/Applications/Visual Studio Code - Insiders.app/Contents/Resources/app/bin/code'], linux: ['/usr/bin/code-insiders', '/snap/bin/code-insiders'] } },
  { id: 'codium', label: 'VSCodium', cmd: 'codium', exe: 'VSCodium.exe', paths: { win32: ['%LOCALAPPDATA%\\Programs\\VSCodium\\bin\\codium.cmd'], darwin: ['/Applications/VSCodium.app/Contents/Resources/app/bin/codium'], linux: ['/usr/bin/codium', '/snap/bin/codium'] } },
];
const envPath = (p, env) => p.replace(/%([A-Za-z_()0-9]+)%/g, (_, k) => (env || process.env)[k] || '');
function detectEditors(env, platform) {
  const pl = platform || process.platform;
  const out = [];
  for (const e of EDITORS) {
    const onPath = findOnPath(e.cmd, env, pl);
    const known = (e.paths[pl] || []).map((p) => envPath(p, env)).find((p) => { try { return fs.statSync(p).isFile(); } catch { return false; } });
    const bin = onPath || known;
    if (bin) out.push({ id: e.id, label: e.label, bin, vscode: true });
  }
  return out;
}
// The exact program and arguments the editor is started with. Never a shell: the file is always
// one argument of its own, and nothing typed by anyone is ever split into more arguments.
function editorCommand(editor, file, platform) {
  const pl = platform || process.platform;
  if (!editor || !editor.bin) throw err('Choose an editor first.');
  const P = isWin(pl) ? path.win32 : path.posix;
  if (typeof file !== 'string' || !P.isAbsolute(file) || file.includes('\0')) throw err('The file to open must be a full path.');
  const base = P.basename(editor.bin).toLowerCase();
  const vscode = editor.vscode || /^(code|code-insiders|codium)(\.cmd)?$/.test(base);
  let bin = editor.bin;
  if (isWin(pl) && /\.(cmd|bat)$/i.test(bin)) {
    // Batch files cannot be started without a shell, so use the editor's own program next to it.
    const known = EDITORS.find((e) => base.replace(/\.(cmd|bat)$/, '') === e.cmd);
    if (!known) throw err('Batch files cannot be used as the editor. Choose the editor\'s program file (.exe) instead.');
    bin = P.join(P.dirname(P.dirname(bin)), known.exe);
    return { bin, args: ['--new-window', file], waits: false, vscode: true };
  }
  return vscode ? { bin, args: ['--wait', '--new-window', file], waits: true, vscode: true } : { bin, args: [file], waits: false, vscode: false };
}

// ---------- Base64 files written next to the original ----------
class B64Job {
  constructor({ src, direction, url, pad, wrap, strict, outDir }) {
    this.id = crypto.randomBytes(8).toString('hex');
    Object.assign(this, { src, direction, url: !!url, pad: pad !== false, wrap: Number(wrap) || 0, strict: !!strict, outDir: outDir || path.dirname(src) });
    this.state = 'running'; this.done = 0; this.total = fs.statSync(src).size; this.paused = false; this.cancelled = false;
    this.startedAt = Date.now();
  }
  status() { return { id: this.id, state: this.state, done: this.done, total: this.total, percent: this.total ? Math.round((100 * this.done) / this.total) : 100, src: this.src, out: this.out || null, error: this.error || null, sha256: this.sha256 || null, verified: !!this.verified, detected: this.detected || null, nameFrom: this.nameFrom || null, paused: this.paused }; }
  control(action) {
    if (this.state !== 'running') return false;
    if (action === 'pause') this.paused = true; else if (action === 'resume') this.paused = false; else if (action === 'cancel') this.cancelled = true; else return false;
    return true;
  }
  async gate() { while (this.paused && !this.cancelled) await new Promise((r) => setTimeout(r, 80)); if (this.cancelled) throw Object.assign(new Error('Cancelled. No file was written.'), { cancelled: true }); }
  async run() {
    const tmp = path.join(this.outDir, `.${path.basename(this.src)}.${this.id}.part`);
    let ws;
    try {
      ws = fs.createWriteStream(tmp, { flags: 'wx', mode: 0o644 });
      const write = (s) => new Promise((resolve, reject) => { if (ws.write(s)) resolve(); else { ws.once('drain', resolve); ws.once('error', reject); } });
      const hIn = crypto.createHash('sha256'); const hOut = crypto.createHash('sha256');
      const rs = fs.createReadStream(this.src, { highWaterMark: 3 * 65536 });
      if (this.direction === 'encode') {
        let carry = Buffer.alloc(0); let col = 0;
        const emit = async (buf) => { let t = B64.encode(buf, { url: this.url, pad: this.pad }); if (this.wrap) { const w = B64.wrapLines(t, this.wrap, '\r\n', col); t = w.text; col = w.col; } await write(t); };
        for await (const chunk of rs) {
          await this.gate();
          hIn.update(chunk); this.done += chunk.length;
          const buf = Buffer.concat([carry, chunk]);
          const cut = buf.length - (buf.length % 3);
          carry = buf.subarray(cut);
          if (cut) await emit(buf.subarray(0, cut));
        }
        if (carry.length) await emit(carry);
        this.sha256 = hIn.digest('hex');
        this.detected = B64.detect(fs.readFileSync(this.src).subarray(0, 512));
      } else {
        let carry = ''; let first = true; let mime = null; let padded = false;
        for await (const chunk of rs) {
          await this.gate();
          this.done += chunk.length;
          let text = carry + chunk.toString('latin1');
          if (first) {
            first = false;
            const m = /^\s*data:([^,]*?);base64,/i.exec(text);
            if (m) { mime = (m[1].split(';')[0] || '').toLowerCase() || null; text = text.slice(m[0].length); }
          }
          if (this.strict && /\s/.test(text)) throw err('Strict decoding does not accept line breaks or spaces. Turn strict off for wrapped Base64.');
          const compact = text.replace(/\s+/g, '');
          const keep = compact.length % 4;
          carry = compact.slice(compact.length - keep);
          const body = compact.slice(0, compact.length - keep);
          if (body && padded) throw err('Padding (=) can only come at the very end.');
          if (body) {
            padded = /=$/.test(body);
            const d = B64.decode(body, { url: this.url ? true : 'auto', strict: this.strict });
            if (!d.ok) throw err(`${d.error} (near character ${this.done - chunk.length + d.offset})`);
            const out = Buffer.from(d.bytes);
            if (!this.detected) this.detected = B64.detect(out.subarray(0, 512));
            hOut.update(out); await write(out);
          }
        }
        if (carry) {
          if (padded) throw err('Padding (=) can only come at the very end.');
          const d = B64.decode(carry, { url: this.url ? true : 'auto', strict: this.strict });
          if (!d.ok) throw err(d.error);
          const out = Buffer.from(d.bytes); hOut.update(out); await write(out);
          if (!this.detected) this.detected = B64.detect(out);
        }
        this.sha256 = hOut.digest('hex');
        this.mime = mime;
      }
      await new Promise((resolve, reject) => ws.end((e) => (e ? reject(e) : resolve())));
      // Pick the final name now that the content is known, without ever overwriting.
      let name;
      if (this.direction === 'encode') name = B64.encodedName(path.basename(this.src));
      else { const n = B64.decodedName(path.basename(this.src), this.detected, this.mime); name = n.name; this.nameFrom = n.from; }
      name = B64.uniqueName(name, (x) => fs.existsSync(path.join(this.outDir, x)));
      const out = path.join(this.outDir, name);
      try { fs.linkSync(tmp, out); fs.unlinkSync(tmp); } catch (e) {
        // linkSync fails rather than replacing a file that appeared meanwhile. Drives without
        // hard links (FAT, exFAT, some shares) get a checked rename instead.
        if (e.code === 'EEXIST' || fs.existsSync(out)) throw err('A file with the output name appeared while converting. Nothing was overwritten; try again.');
        fs.renameSync(tmp, out);
      }
      this.out = out;
      // Verify by a SHA-256 round trip before calling it done.
      if (this.direction === 'encode') {
        const back = B64.decode(fs.readFileSync(out, 'latin1'), { url: this.url ? true : 'auto', strict: false });
        this.verified = back.ok && crypto.createHash('sha256').update(back.bytes).digest('hex') === this.sha256;
      } else this.verified = (await sha256File(out)) === this.sha256;
      if (!this.verified) throw err('The written file did not match on the round-trip check. It was kept so you can look at it, but treat it as broken.');
      this.state = 'done';
    } catch (e) {
      if (ws && !ws.closed) ws.destroy();
      try { fs.unlinkSync(tmp); } catch { /* not written */ }
      this.state = e.cancelled ? 'cancelled' : 'failed';
      this.error = e.message;
    }
    this.endedAt = Date.now();
    return this.status();
  }
}

// ---------- Routes ----------
// ctx: { mode, dataDir, opts, store, identity: async () => ({ accountId }), config, meta }
function routes(ctx) {
  const { mode, opts } = ctx;
  const defaultDataDir = opts.defaultDataDir || ctx.dataDir;
  const choiceFile = opts.folderChoiceFile || path.join(path.dirname(defaultDataDir), 'folder-choice.json');
  const defaultSaveDir = opts.defaultSaveDir || path.join(os.homedir(), 'Documents', 'Material AWS Nuke');
  const installDir = opts.installDir || path.resolve(__dirname, '..', '..');
  const history = new History(opts.gitBin === undefined ? findOnPath('git') : opts.gitBin);
  const jobs = new Map();
  let editor = null; // the open editor session
  const desk = () => { if (mode !== 'desktop') throw err('Only the desktop app can do this. The web version keeps its data in the folder its server was started with.', 403); };
  const choice = () => readChoice(choiceFile);
  const saveDir = () => choice().save || defaultSaveDir;
  const pendingProfile = () => { const c = choice(); const want = c.profile || defaultDataDir; return path.resolve(want) !== path.resolve(ctx.dataDir) ? want : null; };

  // Background history: the profile folder is recorded at most every five minutes when it changed.
  const tick = async () => { try { if (mode === 'desktop' && choice().history !== false && history.available() && fs.existsSync(path.join(ctx.dataDir, '.git'))) await history.snapshot(ctx.dataDir, 'Settled changes'); } catch (e) { console.error('Local history:', e.message); } };
  const timer = setInterval(tick, opts.historyEveryMs || 5 * 60 * 1000);
  if (timer.unref) timer.unref();
  const later = (dir, msg) => { if (choice().history !== false) setTimeout(() => history.snapshot(dir, msg).catch(() => {}), 50).unref?.(); };

  async function foldersInfo() {
    const c = choice();
    const profileStats = walk(ctx.dataDir);
    return {
      mode,
      fixed: mode !== 'desktop',
      fixedReason: mode !== 'desktop' ? 'The web version keeps its data in the folder its server was started with (DATA_DIR, usually a mounted volume). Change it where the server is deployed.' : null,
      restart: !!opts.onRestart,
      platform: process.platform,
      profile: { current: ctx.dataDir, chosen: c.profile, default: defaultDataDir, defaultLabel: defaultLabel('profile'), pending: pendingProfile(), previous: c.previous.profile || null, problem: opts.folderProblem || null, files: profileStats.files.length, bytes: profileStats.bytes, commits: await history.count(ctx.dataDir) },
      save: { current: saveDir(), chosen: c.save, default: defaultSaveDir, defaultLabel: defaultLabel('save'), previous: c.previous.save || null, exists: fs.existsSync(saveDir()), commits: await history.count(saveDir()) },
      history: { available: history.available(), on: c.history !== false },
    };
  }

  function plan(which, target, action) {
    const c = choice();
    const current = which === 'profile' ? ctx.dataDir : saveDir();
    const other = which === 'profile' ? saveDir() : ctx.dataDir;
    const stats = action === 'fresh' ? { files: [], bytes: 0 } : walk(current);
    const v = validateFolder(target, { which, current, other, installDir, action, needBytes: stats.bytes });
    return Object.assign(v, { which, action, current, files: stats.files.length, sample: stats.files.slice(0, 12).map((f) => f.rel), restartNeeded: which === 'profile', choice: c });
  }

  return {
    'GET /api/tools/folders': async () => foldersInfo(),
    'POST /api/tools/folders/check': async (b) => { desk(); if (!['profile', 'save'].includes(b.which)) throw err('Pick the profile folder or the save folder.'); if (!['move', 'copy', 'fresh'].includes(b.action || 'move')) throw err('Choose move, copy or start fresh.'); const p = plan(b.which, b.path, b.action || 'move'); delete p.choice; return p; },
    'POST /api/tools/folders/apply': async (b) => {
      desk();
      const action = b.action || 'move';
      const p = plan(b.which, b.path, action);
      if (!p.ok) return { ok: false, reasons: p.reasons };
      const target = p.resolved;
      const c = p.choice;
      let copied = { files: 0, bytes: 0 };
      try {
        if (action === 'fresh') fs.mkdirSync(target, { recursive: true });
        else if (fs.existsSync(p.current)) copied = await copyTree(p.current, target);
        else fs.mkdirSync(target, { recursive: true });
      } catch (e) {
        return { ok: false, reasons: [`Nothing changed: ${e.message}`], copied: e.copied || 0, total: e.total || 0, failedAt: e.failedAt || null, kept: p.current };
      }
      // A moved folder keeps its history: check it arrived whole before switching.
      let commitsBefore = 0; let commitsAfter = 0;
      if (action !== 'fresh' && history.available() && fs.existsSync(path.join(p.current, '.git'))) {
        commitsBefore = await history.count(p.current); commitsAfter = await history.count(target);
        if (commitsBefore !== commitsAfter) { rollback(walk(target).files.map((f) => path.join(target, f.rel)), []); return { ok: false, reasons: [`The folder's history did not arrive whole (${commitsAfter} of ${commitsBefore} versions). Nothing changed.`], kept: p.current }; }
      }
      let hist = null;
      if (c.history !== false && history.available()) { hist = await history.ensure(target); if (hist.ok) await history.snapshot(target, action === 'fresh' ? 'Fresh start' : `${action === 'move' ? 'Moved' : 'Copied'} here from ${p.current}`); }
      c[b.which] = path.resolve(target) === path.resolve(b.which === 'profile' ? defaultDataDir : defaultSaveDir) ? null : target;
      c.previous = Object.assign({}, c.previous, action === 'move' ? { [b.which]: p.current } : {});
      writeChoice(choiceFile, c);
      return { ok: true, which: b.which, action, path: target, copied, history: hist, commitsBefore, commitsAfter, restartNeeded: b.which === 'profile', oldKept: p.current };
    },
    'POST /api/tools/folders/reset': async (b) => {
      desk();
      if (!['profile', 'save'].includes(b.which)) throw err('Pick the profile folder or the save folder.');
      const c = choice(); c[b.which] = null; writeChoice(choiceFile, c);
      return { ok: true, which: b.which, path: b.which === 'profile' ? defaultDataDir : defaultSaveDir, restartNeeded: b.which === 'profile' && path.resolve(defaultDataDir) !== path.resolve(ctx.dataDir) };
    },
    // Removing the old folder is its own step, offered only after a move, and only for that exact folder.
    'POST /api/tools/folders/remove-old': async (b) => {
      desk();
      const c = choice();
      const old = c.previous && c.previous[b.which];
      if (!old || path.resolve(String(b.path || '')) !== path.resolve(old)) throw err('Only the folder you moved away from can be removed here.');
      const live = b.which === 'profile' ? ctx.dataDir : saveDir();
      if (path.resolve(old) === path.resolve(live)) throw err('That folder is still the one in use. Restart the app first so the new folder takes over.');
      if (b.confirm !== path.basename(old)) throw err(`Type the folder name (${path.basename(old)}) to confirm.`);
      const now = walk(live);
      if (!now.files.length) throw err('The new folder looks empty, so the old one is kept.');
      fs.rmSync(old, { recursive: true, force: false });
      delete c.previous[b.which]; writeChoice(choiceFile, c);
      return { ok: true, removed: old };
    },
    'POST /api/tools/folders/history': async (b) => {
      desk();
      const c = choice(); c.history = !!b.on; writeChoice(choiceFile, c);
      let r = null;
      if (c.history && history.available()) { r = await history.ensure(ctx.dataDir); if (fs.existsSync(saveDir())) await history.ensure(saveDir()); }
      return { ok: true, on: c.history, result: r };
    },
    'POST /api/tools/folders/snapshot': async () => {
      desk();
      if (!history.available()) throw err('Git is not installed, so there is no local history to record.');
      const r = await history.ensure(ctx.dataDir);
      if (!r.ok) throw err(r.reason);
      const s = await history.snapshot(ctx.dataDir, 'Recorded by you');
      return { ok: true, committed: s.committed, commits: await history.count(ctx.dataDir) };
    },
    'POST /api/tools/restart': async () => {
      if (!opts.onRestart) return { ok: false, reason: 'This copy of the app cannot restart itself. Close it and start it again.' };
      setTimeout(() => opts.onRestart(), 300);
      return { ok: true };
    },
    'POST /api/tools/path-check': async (b) => { desk(); return checkPath(b.path, b.kind || 'any', b.ext, !!b.allowNew); },
    'GET /api/tools/ls': async (b, req) => { desk(); const q = new URL(req.url, 'http://x').searchParams; return listDir(q.get('path') || '', q.get('kind') || 'any', (q.get('ext') || '').split(',').filter(Boolean)); },
    'POST /api/tools/browse': async (b) => {
      desk();
      if (!opts.pickPath) return { ok: false, native: false };
      const picked = await opts.pickPath({ kind: b.kind === 'file' ? 'file' : 'folder', ext: [].concat(b.ext || []), title: String(b.title || '').slice(0, 120), start: expand(b.start || '') || undefined });
      if (!picked) return { ok: false, native: true, cancelled: true };
      return Object.assign({ native: true }, checkPath(picked, b.kind || 'any', b.ext));
    },
    // ----- External editor -----
    'GET /api/tools/editors': async () => {
      const chosen = ctx.store.get('editor') || null;
      return { desktop: mode === 'desktop', detected: mode === 'desktop' ? detectEditors() : [], chosen, system: !!opts.openPath, session: editor ? { file: editor.file, changed: editor.version > 0, version: editor.version, running: editor.running } : null };
    },
    'POST /api/tools/editor': async (b) => {
      desk();
      if (b.id === 'system') { if (!opts.openPath) throw err('The system default app is only available in the desktop app.'); ctx.store.set('editor', { id: 'system', label: 'System default app' }); return { ok: true, editor: ctx.store.get('editor') }; }
      if (b.id === 'none') { ctx.store.set('editor', null); return { ok: true, editor: null }; }
      const found = detectEditors().find((e) => e.id === b.id);
      if (found) { ctx.store.set('editor', found); return { ok: true, editor: found }; }
      // A program the user picked: it must exist and be a file. It is only ever started with the file path as its argument.
      const c = checkPath(b.bin, 'file');
      if (!c.ok) throw err(c.reason);
      if (!isWin() && !(fs.statSync(c.resolved).mode & 0o111)) throw err('That file is not a program the system can run.');
      if (isWin() && /\.(cmd|bat|ps1|vbs|js)$/i.test(c.resolved)) throw err('Scripts cannot be used as the editor. Choose the editor\'s program file (.exe).');
      const ed = { id: 'custom', label: path.basename(c.resolved), bin: c.resolved, vscode: /^(code|code-insiders|codium)(\.exe)?$/i.test(path.basename(c.resolved)) };
      ctx.store.set('editor', ed);
      return { ok: true, editor: ed };
    },
    'POST /api/tools/editor/open': async (b) => {
      desk();
      if (typeof b.yaml !== 'string' || !b.yaml.trim() || b.yaml.length > 512 * 1024) throw err('There is no valid config to open yet. Fix the config first.');
      let ed = ctx.store.get('editor');
      if (!ed) { const d = detectEditors(); ed = d[0] || (opts.openPath ? { id: 'system', label: 'System default app' } : null); }
      if (!ed) throw err('No editor was found. Install Visual Studio Code (https://code.visualstudio.com/) or choose an editor program in Settings.', 409);
      if (editor) { try { fs.unwatchFile(editor.file); } catch { /* not watched */ } }
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'material-aws-nuke-editor-'));
      const file = path.join(dir, 'aws-nuke-config.yaml');
      fs.writeFileSync(file, b.yaml, { mode: 0o600 });
      const session = { file, original: b.yaml, latest: b.yaml, version: 0, running: true, editor: ed.label, opened: Date.now() };
      editor = session;
      fs.watchFile(file, { interval: 700 }, () => {
        let text;
        try { text = fs.readFileSync(file, 'utf8'); } catch { return; }
        if (text !== session.latest) { session.latest = text; session.version += 1; session.changedAt = Date.now(); }
      });
      if (ed.id === 'system') {
        const e = await opts.openPath(file);
        if (e) throw err(`The system could not open the file: ${e}`);
        session.running = false;
      } else {
        const cmd = editorCommand(ed, file);
        const child = spawn(cmd.bin, cmd.args, { shell: false, stdio: 'ignore', windowsHide: false, detached: !cmd.waits });
        child.on('error', (e) => { session.running = false; session.error = `The editor did not start: ${e.message}`; });
        child.on('exit', () => { session.running = false; });
        if (!cmd.waits) { child.unref(); session.running = false; }
      }
      return { ok: true, file, editor: ed.label };
    },
    'GET /api/tools/editor/status': async () => (editor ? { open: true, file: editor.file, version: editor.version, changed: editor.latest !== editor.original, running: editor.running, error: editor.error || null, yaml: editor.version ? editor.latest : null, original: editor.original, editor: editor.editor } : { open: false }),
    'POST /api/tools/editor/accepted': async () => { if (editor) editor.original = editor.latest; return { ok: true }; },
    'POST /api/tools/editor/close': async () => {
      if (editor) { try { fs.unwatchFile(editor.file); fs.rmSync(path.dirname(editor.file), { recursive: true, force: true }); } catch { /* already gone */ } editor = null; }
      return { ok: true };
    },
    // ----- Base64 files -----
    'POST /api/tools/b64file': async (b) => {
      desk();
      const c = checkPath(b.path, 'file');
      if (!c.ok) throw err(c.reason);
      if (!['encode', 'decode'].includes(b.direction)) throw err('Choose encode or decode.');
      const outDir = b.toSaveFolder ? saveDir() : path.dirname(c.resolved);
      if (b.toSaveFolder) fs.mkdirSync(outDir, { recursive: true });
      if (!canWrite(outDir)) throw err(`The app cannot write into ${outDir}. Use the save folder instead.`);
      const job = new B64Job({ src: c.resolved, direction: b.direction, url: b.url, pad: b.pad, wrap: b.wrap, strict: b.strict, outDir });
      jobs.set(job.id, job);
      for (const [id, j] of jobs) if (j.state !== 'running' && Date.now() - (j.endedAt || 0) > 3600000) jobs.delete(id);
      job.run().then(() => { if (job.state === 'done' && b.toSaveFolder) later(outDir, `Saved ${path.basename(job.out)}`); });
      return job.status();
    },
    'GET /api/tools/b64file/status': async (b, req) => { const j = jobs.get(new URL(req.url, 'http://x').searchParams.get('id')); if (!j) throw err('No such conversion.', 404); return j.status(); },
    'POST /api/tools/b64file/control': async (b) => { const j = jobs.get(b.id); if (!j) throw err('No such conversion.', 404); return { ok: j.control(b.action), status: j.status() }; },
    // Writes a file the user asked to keep into the save folder, never overwriting.
    'POST /api/tools/save-file': async (b) => {
      desk();
      const name = String(b.name || '').replace(/[\\/:*?"<>|\0]/g, '_').slice(0, 180);
      if (!name || name === '.' || name === '..') throw err('Give the file a name.');
      const data = typeof b.base64 === 'string' ? Buffer.from(b.base64, 'base64') : Buffer.from(String(b.text || ''), 'utf8');
      if (data.length > 64 * 1048576) throw err('Files over 64 MiB are saved with Download instead.');
      const dir = saveDir();
      fs.mkdirSync(dir, { recursive: true });
      const final = B64.uniqueName(name, (x) => fs.existsSync(path.join(dir, x)));
      fs.writeFileSync(path.join(dir, final), data, { flag: 'wx' });
      later(dir, `Saved ${final}`);
      return { ok: true, path: path.join(dir, final) };
    },
    'POST /api/tools/reveal': async (b) => {
      desk();
      const p = expand(b.path);
      const allowed = p && (sameOrInside(p, saveDir()) || [...jobs.values()].some((j) => j.out && path.resolve(j.out) === p));
      if (!allowed) throw err('Only files the app wrote can be shown from here.');
      if (!opts.showItem) return { ok: false, reason: 'Showing a file in its folder needs the desktop app.', path: p };
      opts.showItem(p);
      return { ok: true };
    },
    'GET /api/tools/presets': async () => {
      let accountId = null;
      try { const id = await ctx.identity(); accountId = id && id.accountId ? String(id.accountId) : null; } catch { /* not signed in */ }
      const base = ctx.config.emptyModel(accountId);
      const types = Object.keys((ctx.meta && ctx.meta.types) || {});
      return { base, config: TC.configPresets({ base, accountId, types }).map((p) => Object.assign(p, { errors: ctx.config.validate(p.model, ctx.meta) })), filters: TC.filterPresets() };
    },
  };
}
const LOCK_FREE = ['GET /api/tools/folders', 'POST /api/tools/folders/reset', 'POST /api/tools/restart'];

module.exports = { routes, LOCK_FREE, resolveDataDir, readChoice, writeChoice, defaultLabel, checkPath, listDir, validateFolder, copyTree, walk, History, findOnPath, detectEditors, editorCommand, B64Job, EDITORS, GITIGNORE };
