'use strict';
// Finds, bundles and installs what the app needs: aws-nuke and the AWS CLI v2.
const fs = require('fs');
const os = require('os');
const path = require('path');
const https = require('https');
const crypto = require('crypto');
const { execFile } = require('child_process');

const AWS_NUKE_REPO = 'ekristen/aws-nuke';
const exe = (n) => (process.platform === 'win32' ? n + '.exe' : n);

function which(name, env = process.env) {
  const dirs = String(env.PATH || '').split(path.delimiter);
  const exts = process.platform === 'win32' ? (env.PATHEXT || '.EXE;.CMD;.BAT').split(';') : [''];
  for (const d of dirs) for (const e of exts) {
    const p = path.join(d, name + e);
    try { if (fs.statSync(p).isFile()) return p; } catch { /* keep looking */ }
  }
  return null;
}

function awsCliCandidates(home = os.homedir()) {
  if (process.platform === 'win32') return ['C:\\Program Files\\Amazon\\AWSCLIV2\\aws.exe', path.join(home, 'AppData', 'Local', 'Programs', 'Amazon', 'AWSCLIV2', 'aws.exe')];
  if (process.platform === 'darwin') return ['/usr/local/bin/aws', '/opt/homebrew/bin/aws', path.join(home, 'aws-cli', 'aws'), path.join(home, '.local', 'bin', 'aws')];
  return ['/usr/local/bin/aws', '/usr/bin/aws', path.join(home, '.local', 'bin', 'aws')];
}

function findAwsCli(env = process.env, dataDir) {
  if (env.MATERIAL_AWS_CLI) return env.MATERIAL_AWS_CLI;
  const own = dataDir ? path.join(dataDir, 'aws-cli', 'bin', exe('aws')) : null;
  if (own && fs.existsSync(own)) return own;
  return which('aws', env) || awsCliCandidates().find((p) => fs.existsSync(p)) || null;
}

function findAwsNuke(env = process.env, resourcesDir, dataDir) {
  if (env.MATERIAL_AWS_NUKE_BIN) return env.MATERIAL_AWS_NUKE_BIN;
  const bundled = resourcesDir ? path.join(resourcesDir, 'bin', exe('aws-nuke')) : null;
  if (bundled && fs.existsSync(bundled)) return bundled;
  const own = dataDir ? path.join(dataDir, 'bin', exe('aws-nuke')) : null;
  if (own && fs.existsSync(own)) return own;
  return which('aws-nuke', env);
}

// Official AWS CLI v2 installers.
function awsCliInstaller(platform = process.platform, arch = process.arch) {
  if (platform === 'win32') return { url: 'https://awscli.amazonaws.com/AWSCLIV2.msi', file: 'AWSCLIV2.msi', kind: 'msi' };
  if (platform === 'darwin') return { url: 'https://awscli.amazonaws.com/AWSCLIV2.pkg', file: 'AWSCLIV2.pkg', kind: 'pkg' };
  const a = arch === 'arm64' ? 'aarch64' : 'x86_64';
  return { url: `https://awscli.amazonaws.com/awscli-exe-linux-${a}.zip`, file: 'awscliv2.zip', kind: 'zip' };
}

function download(url, dest, onProgress, redirects = 5) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    if (u.protocol !== 'https:') return reject(new Error('Only https downloads are allowed.'));
    https.get(u, { headers: { 'User-Agent': 'material-aws-nuke' } }, (res) => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location && redirects > 0) {
        res.resume();
        return resolve(download(new URL(res.headers.location, u).toString(), dest, onProgress, redirects - 1));
      }
      if (res.statusCode !== 200) { res.resume(); return reject(new Error(`Download failed with HTTP ${res.statusCode}`)); }
      const total = Number(res.headers['content-length'] || 0);
      let got = 0;
      const hash = crypto.createHash('sha256');
      const out = fs.createWriteStream(dest);
      res.on('data', (c) => { got += c.length; hash.update(c); if (onProgress) onProgress(got, total); });
      res.pipe(out);
      out.on('finish', () => resolve({ path: dest, sha256: hash.digest('hex'), bytes: got }));
      out.on('error', reject);
    }).on('error', reject);
  });
}

function exec(cmd, args, opts = {}) {
  return new Promise((resolve) => execFile(cmd, args, Object.assign({ windowsHide: true, timeout: 10 * 60 * 1000 }, opts), (err, so, se) => resolve({ code: err ? err.code || 1 : 0, stdout: String(so), stderr: String(se) })));
}

// Installs the AWS CLI for the current user where the platform allows it.
async function installAwsCli({ dataDir, onProgress = () => {} }) {
  const inst = awsCliInstaller();
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'awscli-'));
  onProgress({ step: 'download', url: inst.url });
  const dl = await download(inst.url, path.join(tmp, inst.file), (got, total) => onProgress({ step: 'download', got, total }));
  onProgress({ step: 'install', sha256: dl.sha256 });
  let r;
  if (inst.kind === 'msi') {
    // Windows verifies the installer's signature; msiexec asks for administrator approval itself.
    r = await exec('msiexec.exe', ['/i', dl.path, '/passive', '/norestart']);
  } else if (inst.kind === 'pkg') {
    const choices = path.join(tmp, 'choices.xml');
    const target = path.join(dataDir, 'aws-cli');
    fs.writeFileSync(choices, `<?xml version="1.0" encoding="UTF-8"?><!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd"><plist version="1.0"><array><dict><key>choiceAttribute</key><string>customLocation</string><key>attributeSetting</key><string>${dataDir}</string><key>choiceIdentifier</key><string>default</string></dict></array></plist>`);
    r = await exec('installer', ['-pkg', dl.path, '-target', 'CurrentUserHomeDirectory', '-applyChoiceChangesXML', choices]);
    const bin = path.join(dataDir, 'aws-cli', 'bin');
    fs.mkdirSync(bin, { recursive: true });
    if (fs.existsSync(path.join(target, 'aws')) && !fs.existsSync(path.join(bin, 'aws'))) fs.symlinkSync(path.join(target, 'aws'), path.join(bin, 'aws'));
  } else {
    r = await exec('unzip', ['-q', '-o', dl.path, '-d', tmp]);
    if (r.code === 0) r = await exec(path.join(tmp, 'aws', 'install'), ['-i', path.join(dataDir, 'aws-cli', 'dist'), '-b', path.join(dataDir, 'aws-cli', 'bin'), '--update']);
  }
  fs.rmSync(tmp, { recursive: true, force: true });
  if (r.code !== 0) throw new Error(`The AWS CLI installer stopped: ${(r.stderr || r.stdout).trim().split('\n').pop()}`);
  onProgress({ step: 'done' });
  return findAwsCli(process.env, dataDir);
}

// Downloads a libnuke tool (aws-nuke, azure-nuke or gcp-nuke) from its GitHub release and checks it
// against the release's checksums file before it is installed. Nothing unverified is ever installed.
function pickAsset(rel, name, platform = process.platform, archName = process.arch) {
  const osName = { win32: 'windows', darwin: 'darwin', linux: 'linux' }[platform];
  const arch = { x64: 'amd64', arm64: 'arm64', arm: 'arm' }[archName];
  const re = new RegExp(`^${name}-v?[0-9][\\w.-]*?-${osName}-${arch}\\.(tar\\.gz|zip)$`);
  const asset = (rel.assets || []).find((a) => re.test(a.name));
  const sums = (rel.assets || []).find((a) => /checksums\.txt$/.test(a.name));
  return asset && sums ? { asset, sums, osName, arch } : null;
}

async function installNukeTool({ repo, name, dataDir, version = 'latest', onProgress = () => {}, fetchJson }) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), name + '-'));
  const getJson = fetchJson || (async (url) => { const f = path.join(tmp, 'api.json'); await download(url, f); return JSON.parse(fs.readFileSync(f, 'utf8')); });
  try {
    let rels;
    if (version === 'latest') {
      // Some tools only publish pre-releases, so look through the newest releases for one that has this platform.
      rels = await getJson(`https://api.github.com/repos/${repo}/releases?per_page=15`);
    } else rels = [await getJson(`https://api.github.com/repos/${repo}/releases/tags/${version}`)];
    const usable = (rels || []).filter((r) => !r.draft && pickAsset(r, name));
    const rel = usable.find((r) => !r.prerelease) || usable[0];
    if (!rel) throw new Error(`No ${name} download for ${process.platform}/${process.arch} in the latest releases of ${repo}.`);
    const { asset, sums } = pickAsset(rel, name);
    onProgress({ step: 'download', name: asset.name });
    const dl = await download(asset.browser_download_url, path.join(tmp, asset.name), (got, total) => onProgress({ step: 'download', got, total }));
    const sumFile = await download(sums.browser_download_url, path.join(tmp, 'checksums.txt'));
    const expected = fs.readFileSync(sumFile.path, 'utf8').split('\n').map((l) => l.trim().split(/\s+/)).find((p) => p[1] === asset.name);
    if (!expected || expected[0] !== dl.sha256) throw new Error(`The ${name} download did not match its published checksum, so it was not installed.`);
    onProgress({ step: 'install', sha256: dl.sha256 });
    const out = path.join(tmp, 'x');
    fs.mkdirSync(out);
    const r = asset.name.endsWith('.zip') ? await exec('tar', ['-xf', dl.path, '-C', out]) : await exec('tar', ['-xzf', dl.path, '-C', out]);
    if (r.code !== 0) throw new Error(`Could not unpack ${name}.`);
    const found = fs.readdirSync(out).find((f) => f === exe(name));
    if (!found) throw new Error(`The ${name} archive had no program in it.`);
    const binDir = path.join(dataDir, 'bin');
    fs.mkdirSync(binDir, { recursive: true });
    const dest = path.join(binDir, exe(name));
    fs.copyFileSync(path.join(out, found), dest);
    fs.chmodSync(dest, 0o755);
    onProgress({ step: 'done', version: rel.tag_name });
    return dest;
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

function installAwsNuke({ dataDir, version = 'latest', onProgress = () => {}, fetchJson }) {
  return installNukeTool({ repo: AWS_NUKE_REPO, name: 'aws-nuke', dataDir, version, onProgress, fetchJson });
}

module.exports = { which, exe, exec, findAwsCli, findAwsNuke, awsCliInstaller, installAwsCli, installAwsNuke, installNukeTool, pickAsset, download, AWS_NUKE_REPO };
