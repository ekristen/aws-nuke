'use strict';
// Azure and Google Cloud support through the other libnuke tools, azure-nuke and gcp-nuke.
// Each cloud has a nuke engine (downloaded from its GitHub release and checked against the published
// checksums) and a command line tool for signing in (the Azure CLI or the Google Cloud CLI), which the
// app installs for you when it is missing. Sign-in is guided: the app shows the code or link the CLI
// prints, and secrets typed by the user are kept in a file only this user can read and are passed to
// the engine through its environment, never on the command line or in a log.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { EventEmitter } = require('events');
const installers = require('./installers');

const CLOUDS = {
  aws: { id: 'aws', label: 'Amazon Web Services', engine: 'aws-nuke', repo: 'ekristen/aws-nuke', cli: 'aws', target: 'account' },
  azure: { id: 'azure', label: 'Microsoft Azure', engine: 'azure-nuke', repo: 'ekristen/azure-nuke', cli: 'az', target: 'tenant',
    regions: ['global', 'eastus', 'eastus2', 'westus2', 'westus3', 'centralus', 'northeurope', 'westeurope', 'uksouth', 'canadacentral', 'canadaeast', 'australiaeast', 'japaneast', 'southeastasia'] },
  gcp: { id: 'gcp', label: 'Google Cloud', engine: 'gcp-nuke', repo: 'ekristen/gcp-nuke', cli: 'gcloud', target: 'project',
    regions: ['global', 'us-central1', 'us-east1', 'us-east4', 'us-west1', 'us-west2', 'northamerica-northeast1', 'northamerica-northeast2', 'europe-west1', 'europe-west2', 'europe-west4', 'asia-east1', 'asia-northeast1', 'australia-southeast1'] },
};
const exe = installers.exe;

// Target IDs: Azure tenants and subscriptions are GUIDs, Google Cloud projects follow Google's project ID rules.
const GUID = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;
const PROJECT = /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/;
const TARGET_ID = { aws: /^\d{12}$/, azure: GUID, gcp: PROJECT };
function checkCloud(cloud) {
  if (!CLOUDS[cloud]) throw Object.assign(new Error('Pick Amazon Web Services, Microsoft Azure or Google Cloud.'), { status: 400 });
  return CLOUDS[cloud];
}
function validTarget(cloud, id) { return TARGET_ID[cloud].test(String(id || '')); }
function targetHint(cloud) {
  return { aws: 'an AWS account ID is 12 digits', azure: 'an Azure tenant or subscription ID looks like 00000000-0000-0000-0000-000000000000', gcp: 'a Google Cloud project ID is 6 to 30 lowercase letters, digits and dashes' }[cloud];
}

function envKey(name) { return 'MATERIAL_' + name.toUpperCase().replace(/-/g, '_') + '_BIN'; }

function findEngine(cloud, env = process.env, resourcesDir, dataDir) {
  const c = checkCloud(cloud);
  if (cloud === 'aws') return installers.findAwsNuke(env, resourcesDir, dataDir);
  if (env[envKey(c.engine)]) return env[envKey(c.engine)];
  for (const dir of [resourcesDir && path.join(resourcesDir, 'bin'), dataDir && path.join(dataDir, 'bin')]) {
    if (dir && fs.existsSync(path.join(dir, exe(c.engine)))) return path.join(dir, exe(c.engine));
  }
  return installers.which(c.engine, env);
}

function cliCandidates(cloud, home = os.homedir()) {
  if (cloud === 'azure') {
    if (process.platform === 'win32') return ['C:\\Program Files\\Microsoft SDKs\\Azure\\CLI2\\wbin\\az.cmd', 'C:\\Program Files (x86)\\Microsoft SDKs\\Azure\\CLI2\\wbin\\az.cmd'];
    return ['/usr/local/bin/az', '/opt/homebrew/bin/az', '/usr/bin/az'];
  }
  if (process.platform === 'win32') return [path.join(home, 'AppData', 'Local', 'Google', 'Cloud SDK', 'google-cloud-sdk', 'bin', 'gcloud.cmd'), 'C:\\Program Files (x86)\\Google\\Cloud SDK\\google-cloud-sdk\\bin\\gcloud.cmd'];
  return ['/usr/local/bin/gcloud', '/opt/homebrew/bin/gcloud', '/usr/bin/gcloud', path.join(home, 'google-cloud-sdk', 'bin', 'gcloud')];
}

// Where the app installs a CLI for this user, so no administrator rights are needed on macOS and Linux.
function ownCli(cloud, dataDir) {
  if (!dataDir) return null;
  if (cloud === 'azure') return process.platform === 'win32' ? null : path.join(dataDir, 'azure-cli', 'bin', 'az');
  return path.join(dataDir, 'google-cloud-sdk', 'bin', process.platform === 'win32' ? 'gcloud.cmd' : 'gcloud');
}

function findCli(cloud, env = process.env, dataDir) {
  const c = checkCloud(cloud);
  if (cloud === 'aws') return installers.findAwsCli(env, dataDir);
  const override = cloud === 'azure' ? env.MATERIAL_AZ_BIN : env.MATERIAL_GCLOUD_BIN;
  if (override) return override;
  const own = ownCli(cloud, dataDir);
  if (own && fs.existsSync(own)) return own;
  return installers.which(c.cli, env) || cliCandidates(cloud).find((p) => fs.existsSync(p)) || null;
}

// Official download locations. Google publishes one archive per platform; Microsoft publishes an MSI for
// Windows and the azure-cli package on PyPI, which installs into a private virtual environment elsewhere.
function cliInstaller(cloud, platform = process.platform, arch = process.arch) { // eslint-disable-line default-param-last
  if (cloud === 'azure') {
    if (platform === 'win32') return { kind: 'msi', url: 'https://aka.ms/installazurecliwindowsx64', file: 'azure-cli.msi' };
    return { kind: 'pip', pkg: 'azure-cli' };
  }
  if (cloud === 'gcp') {
    const base = 'https://dl.google.com/dl/cloudsdk/channels/rapid/downloads/';
    if (platform === 'win32') return { kind: 'zip', url: base + 'google-cloud-cli-windows-x86_64-bundled-python.zip', file: 'google-cloud-cli.zip' };
    const osName = platform === 'darwin' ? 'darwin' : 'linux';
    const a = arch === 'arm64' ? 'arm' : 'x86_64';
    return { kind: 'tar', url: `${base}google-cloud-cli-${osName}-${a}.tar.gz`, file: 'google-cloud-cli.tar.gz' };
  }
  throw new Error('The AWS CLI is installed from the AWS sign-in screen.');
}

async function installCli({ cloud, dataDir, onProgress = () => {}, exec = installers.exec, download = installers.download, python }) {
  const inst = cliInstaller(cloud);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), cloud + '-cli-'));
  try {
    let r;
    if (inst.kind === 'pip') {
      const py = python || installers.which('python3') || installers.which('python');
      if (!py) throw new Error('The Azure CLI needs Python 3. Install Python 3, then press Install again.');
      const venv = path.join(dataDir, 'azure-cli');
      onProgress({ step: 'install', message: 'Making a private Python environment for the Azure CLI' });
      r = await exec(py, ['-m', 'venv', venv]);
      if (r.code === 0) {
        onProgress({ step: 'install', message: 'Installing the Azure CLI from PyPI' });
        r = await exec(path.join(venv, 'bin', 'pip'), ['install', '--disable-pip-version-check', '--quiet', inst.pkg]);
      }
    } else {
      onProgress({ step: 'download', url: inst.url });
      const dl = await download(inst.url, path.join(tmp, inst.file), (got, total) => onProgress({ step: 'download', got, total }));
      onProgress({ step: 'install', sha256: dl.sha256 });
      if (inst.kind === 'msi') r = await exec('msiexec.exe', ['/i', dl.path, '/passive', '/norestart']); // Windows asks for administrator approval itself.
      else {
        fs.mkdirSync(dataDir, { recursive: true });
        r = await exec('tar', [inst.kind === 'zip' ? '-xf' : '-xzf', dl.path, '-C', dataDir]);
      }
    }
    if (!r || r.code !== 0) throw new Error(`The ${CLOUDS[cloud].label} command line installer stopped: ${String((r && (r.stderr || r.stdout)) || '').trim().split('\n').pop()}`);
    onProgress({ step: 'done' });
    return findCli(cloud, process.env, dataDir);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

function installEngine({ cloud, dataDir, onProgress, fetchJson }) {
  const c = checkCloud(cloud);
  return installers.installNukeTool({ repo: c.repo, name: c.engine, dataDir, onProgress, fetchJson });
}

// Runs a CLI and collects its output. A .js path runs under Node so tests can use stand-in programs.
function run(bin, args, opts = {}) {
  return new Promise((resolve) => {
    const isJs = /\.js$/.test(bin);
    const env = Object.assign({}, process.env, opts.env || {}, isJs ? { ELECTRON_RUN_AS_NODE: '1' } : {});
    const child = spawn(isJs ? process.execPath : bin, isJs ? [bin, ...args] : args, { env, windowsHide: true, shell: !isJs && /\.cmd$/i.test(bin) });
    let stdout = '', stderr = '';
    const timer = setTimeout(() => child.kill(), opts.timeout || 60000);
    child.stdout.on('data', (c) => { stdout += c; });
    child.stderr.on('data', (c) => { stderr += c; });
    child.on('error', (e) => { clearTimeout(timer); resolve({ code: 1, stdout, stderr, error: e.message }); });
    child.on('close', (code) => { clearTimeout(timer); resolve({ code: code ?? 1, stdout, stderr }); });
  });
}
function parseJson(s, fallback) { try { return JSON.parse(s); } catch { return fallback; } }

// ---------- Azure ----------
const AZ_CODE = /(https:\/\/\S*devicelogin\S*)[^\n]*?\b([A-Z0-9]{8,9})\b/;

class AzureLogin extends EventEmitter {
  constructor(bin, env) { super(); this.bin = bin; this.env = env || {}; this.state = 'idle'; }
  start() {
    const isJs = /\.js$/.test(this.bin);
    const env = Object.assign({}, process.env, this.env, isJs ? { ELECTRON_RUN_AS_NODE: '1' } : {});
    const args = ['login', '--use-device-code', '--allow-no-subscriptions', '--output', 'json'];
    this.child = spawn(isJs ? process.execPath : this.bin, isJs ? [this.bin, ...args] : args, { env, windowsHide: true, shell: !isJs && /\.cmd$/i.test(this.bin) });
    this.state = 'waiting';
    let err = '', out = '';
    this.child.stderr.on('data', (c) => {
      err += c;
      const m = AZ_CODE.exec(err);
      if (m && !this.code) { this.code = m[2]; this.url = m[1].replace(/[.,]$/, ''); this.emit('code', { code: this.code, url: this.url }); }
    });
    this.child.stdout.on('data', (c) => { out += c; });
    this.child.on('close', (code) => {
      this.child = null;
      this.state = code === 0 ? 'done' : 'failed';
      const accounts = code === 0 ? parseJson(out, []) : [];
      this.emit('done', { ok: code === 0, accounts: Array.isArray(accounts) ? accounts.map(azAccount) : [], error: code === 0 ? '' : lastLine(err) || 'The Azure sign-in did not finish.' });
    });
    this.child.on('error', (e) => { this.state = 'failed'; this.emit('done', { ok: false, accounts: [], error: e.message }); });
    return this;
  }
  cancel() { if (this.child) this.child.kill(); }
}
function lastLine(s) { return String(s || '').trim().split(/\r?\n/).filter(Boolean).pop() || ''; }
function azAccount(a) { return { subscriptionId: a.id, name: a.name, tenantId: a.tenantId, isDefault: !!a.isDefault, state: a.state }; }

const Azure = {
  async signedIn(bin, env) {
    const r = await run(bin, ['account', 'show', '--output', 'json'], { env });
    if (r.code !== 0) return { signedIn: false };
    const a = parseJson(r.stdout, null);
    return a ? { signedIn: true, tenantId: a.tenantId, subscriptionId: a.id, name: a.name, user: a.user && a.user.name } : { signedIn: false };
  },
  async accounts(bin, env) {
    const r = await run(bin, ['account', 'list', '--all', '--output', 'json'], { env });
    if (r.code !== 0) throw new Error(lastLine(r.stderr) || 'Could not list your Azure subscriptions.');
    return (parseJson(r.stdout, []) || []).map(azAccount);
  },
  // Creates a service principal for azure-nuke on one subscription. This changes the user's Azure
  // directory, so the server only calls it after the user confirms the exact name, role and scope.
  async createServicePrincipal(bin, { name, subscriptionId, role = 'Contributor' }, env) {
    if (!/^[A-Za-z0-9 ._-]{3,60}$/.test(String(name || ''))) throw new Error('Use 3 to 60 letters, numbers, spaces, dots, dashes or underscores for the name.');
    if (!GUID.test(String(subscriptionId || ''))) throw new Error('Pick a subscription first.');
    if (!['Contributor', 'Owner'].includes(role)) throw new Error('The role must be Contributor or Owner.');
    const r = await run(bin, ['ad', 'sp', 'create-for-rbac', '--name', name, '--role', role, '--scopes', `/subscriptions/${subscriptionId}`, '--output', 'json'], { env, timeout: 120000 });
    if (r.code !== 0) throw new Error(lastLine(r.stderr) || 'Azure did not create the service principal.');
    const o = parseJson(r.stdout, null);
    if (!o || !o.appId || !o.password || !o.tenant) throw new Error('Azure returned an answer the app could not read.');
    return { tenantId: o.tenant, clientId: o.appId, secret: o.password, name };
  },
};

// The service principal azure-nuke signs in with. The secret stays in this file (readable by this user
// only) and goes to azure-nuke through its environment. It is never sent to the window.
function spFile(dataDir) { return path.join(dataDir, 'azure-service-principal.json'); }
function saveServicePrincipal(dataDir, sp) {
  if (!GUID.test(String(sp.tenantId || ''))) throw new Error('The tenant ID looks like 00000000-0000-0000-0000-000000000000.');
  if (!GUID.test(String(sp.clientId || ''))) throw new Error('The client (application) ID looks like 00000000-0000-0000-0000-000000000000.');
  if (typeof sp.secret !== 'string' || sp.secret.length < 8 || sp.secret.length > 400) throw new Error('Paste the client secret value, not its ID.');
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(spFile(dataDir), JSON.stringify({ tenantId: sp.tenantId, clientId: sp.clientId, secret: sp.secret, name: sp.name || '', savedAt: Date.now() }), { mode: 0o600 });
  return publicServicePrincipal(dataDir);
}
function readServicePrincipal(dataDir) { try { return JSON.parse(fs.readFileSync(spFile(dataDir), 'utf8')); } catch { return null; } }
function publicServicePrincipal(dataDir) {
  const sp = readServicePrincipal(dataDir);
  return sp ? { saved: true, tenantId: sp.tenantId, clientId: sp.clientId, name: sp.name, savedAt: sp.savedAt } : { saved: false };
}
function forgetServicePrincipal(dataDir) { fs.rmSync(spFile(dataDir), { force: true }); return { saved: false }; }

// ---------- Google Cloud ----------
class GcloudLogin extends EventEmitter {
  constructor(bin, env) { super(); this.bin = bin; this.env = env || {}; this.state = 'idle'; }
  start() {
    const isJs = /\.js$/.test(this.bin);
    const env = Object.assign({}, process.env, this.env, isJs ? { ELECTRON_RUN_AS_NODE: '1' } : {});
    const args = ['auth', 'application-default', 'login', '--no-launch-browser'];
    this.child = spawn(isJs ? process.execPath : this.bin, isJs ? [this.bin, ...args] : args, { env, windowsHide: true, shell: !isJs && /\.cmd$/i.test(this.bin) });
    this.state = 'waiting';
    let all = '';
    const onData = (c) => {
      all += c;
      const m = /(https:\/\/accounts\.google\.com\/\S+)/.exec(all);
      if (m && !this.url) { this.url = m[1]; this.emit('url', { url: this.url }); }
    };
    this.child.stderr.on('data', onData);
    this.child.stdout.on('data', onData);
    this.child.on('close', (code) => {
      this.child = null;
      this.state = code === 0 ? 'done' : 'failed';
      this.emit('done', { ok: code === 0, error: code === 0 ? '' : lastLine(all.replace(/https:\/\/\S+/g, '')) || 'The Google sign-in did not finish.' });
    });
    this.child.on('error', (e) => { this.state = 'failed'; this.emit('done', { ok: false, error: e.message }); });
    return this;
  }
  // The verification code Google shows after sign-in goes straight to the CLI's input.
  submit(code) {
    if (!this.child) throw new Error('Start the Google sign-in first.');
    if (!/^[\w/.-]{4,200}$/.test(String(code || '').trim())) throw new Error('Paste the whole code Google showed you.');
    this.child.stdin.write(String(code).trim() + '\n');
  }
  cancel() { if (this.child) this.child.kill(); }
}

const Gcp = {
  async signedIn(bin, env) {
    // Only the exit code is used; the access token itself is thrown away.
    const r = await run(bin, ['auth', 'application-default', 'print-access-token'], { env });
    if (r.code !== 0) return { signedIn: false };
    const acct = await run(bin, ['config', 'get-value', 'account'], { env });
    return { signedIn: true, account: acct.code === 0 ? acct.stdout.trim() : '' };
  },
  async projects(bin, env) {
    const r = await run(bin, ['projects', 'list', '--format=json'], { env });
    if (r.code !== 0) throw new Error(lastLine(r.stderr) || 'Could not list your Google Cloud projects.');
    return (parseJson(r.stdout, []) || []).filter((p) => !p.lifecycleState || p.lifecycleState === 'ACTIVE').map((p) => ({ projectId: p.projectId, name: p.name, number: p.projectNumber }));
  },
};

// ---------- Running the engines ----------
function buildArgs(cloud, opts) {
  if (cloud === 'aws') throw new Error('aws-nuke arguments come from the runner.');
  const a = ['run', '--config', opts.configPath];
  if (cloud === 'azure') {
    if (opts.tenantId) a.push('--tenant-id', opts.tenantId);
    for (const s of opts.subscriptionIds || []) a.push('--subscription-id', s);
  }
  if (cloud === 'gcp' && opts.projectId) a.push('--project-id', opts.projectId);
  if (opts.real) a.push('--no-dry-run', '--no-prompt', '--prompt-delay', String(opts.promptDelay ?? 3));
  if (opts.logLevel) a.push('--log-level', opts.logLevel);
  return a;
}

// Environment for one run. Azure gets the saved service principal; Google Cloud uses the application
// default credentials the sign-in wrote, or a key file the user picked.
function runEnv(cloud, { dataDir, gcpKeyFile } = {}) {
  if (cloud === 'azure') {
    const sp = readServicePrincipal(dataDir);
    if (!sp) throw Object.assign(new Error('Save or create the service principal azure-nuke signs in with first.'), { status: 409 });
    return { AZURE_TENANT_ID: sp.tenantId, AZURE_CLIENT_ID: sp.clientId, AZURE_CLIENT_SECRET: sp.secret };
  }
  if (cloud === 'gcp' && gcpKeyFile) return { GOOGLE_APPLICATION_CREDENTIALS: gcpKeyFile };
  return {};
}

function emptyModel(cloud, targetId) {
  const c = checkCloud(cloud);
  return {
    regions: c.regions ? c.regions.slice(0, 2) : ['global', 'us-east-1'],
    blocklist: [],
    bypassAliasCheckAccounts: [],
    accounts: targetId ? { [targetId]: { filters: {} } } : {},
    presets: {},
    resourceTypes: { includes: [], excludes: [], alternatives: [] },
    settings: {},
    endpoints: [],
  };
}

module.exports = {
  CLOUDS, GUID, PROJECT, checkCloud, validTarget, targetHint, findEngine, findCli, cliInstaller, installCli, installEngine,
  AzureLogin, Azure, GcloudLogin, Gcp, saveServicePrincipal, readServicePrincipal, publicServicePrincipal, forgetServicePrincipal,
  buildArgs, runEnv, emptyModel, run,
};
