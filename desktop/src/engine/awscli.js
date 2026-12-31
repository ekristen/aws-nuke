'use strict';
// Guided AWS CLI sign-in: detect the CLI, read the signed-in identity, and set up profiles
// for IAM Identity Center (SSO), access keys or an assumed role. Secrets typed by the user
// go straight into the AWS CLI's own files and are never logged or sent anywhere else.
const { spawn, execFile } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

function awsDir(env = process.env) { return env.AWS_CONFIG_DIR_OVERRIDE || path.join(os.homedir(), '.aws'); }
function configFile(env = process.env) { return env.AWS_CONFIG_FILE || path.join(awsDir(env), 'config'); }
function credentialsFile(env = process.env) { return env.AWS_SHARED_CREDENTIALS_FILE || path.join(awsDir(env), 'credentials'); }

function run(bin, args, opts = {}) {
  return new Promise((resolve) => {
    const isJs = /\.js$/.test(bin);
    const env = Object.assign({}, process.env, opts.env || {}, isJs ? { ELECTRON_RUN_AS_NODE: '1' } : {});
    execFile(isJs ? process.execPath : bin, isJs ? [bin, ...args] : args, { env, timeout: opts.timeout || 30000, windowsHide: true, maxBuffer: 8 << 20 }, (err, stdout, stderr) => {
      resolve({ code: err ? (typeof err.code === 'number' ? err.code : 1) : 0, stdout: String(stdout), stderr: String(stderr), error: err && !stdout && !stderr ? err.message : '' });
    });
  });
}

// Ini files: keep every section and key we do not touch.
function readIni(file) {
  const out = {};
  if (!fs.existsSync(file)) return out;
  let sec = null;
  for (const raw of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const line = raw.trim();
    const s = /^\[(.+)\]$/.exec(line);
    if (s) { sec = s[1].trim(); out[sec] = out[sec] || {}; continue; }
    const kv = /^([^=#;]+?)\s*=\s*(.*)$/.exec(line);
    if (kv && sec) out[sec][kv[1].trim()] = kv[2];
  }
  return out;
}
function writeIni(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const text = Object.entries(data).map(([sec, kv]) => `[${sec}]\n` + Object.entries(kv).map(([k, v]) => `${k} = ${v}`).join('\n')).join('\n\n') + '\n';
  fs.writeFileSync(file, text, { mode: 0o600 });
}

const PROFILE_RE = /^[A-Za-z0-9_.-]{1,64}$/;
function checkProfile(name) { if (!PROFILE_RE.test(String(name || ''))) throw new Error('Profile names use letters, numbers, dot, dash and underscore.'); }

function setProfile(name, kv, env) {
  checkProfile(name);
  const file = configFile(env);
  const ini = readIni(file);
  const sec = name === 'default' ? 'default' : `profile ${name}`;
  ini[sec] = Object.assign({}, ini[sec] || {}, kv);
  writeIni(file, ini);
}

const CLI = {
  async detect(bin) {
    const r = await run(bin, ['--version']);
    if (r.code !== 0) return { installed: false, error: r.stderr || r.error };
    const m = /aws-cli\/(\S+)/.exec(r.stdout + r.stderr);
    return { installed: true, version: m ? m[1] : 'unknown', major: m ? Number(m[1].split('.')[0]) : 0 };
  },

  async identity(bin, profile, env) {
    const args = ['sts', 'get-caller-identity', '--output', 'json'];
    if (profile) args.push('--profile', profile);
    const r = await run(bin, args, { env });
    if (r.code !== 0) return { signedIn: false, error: (r.stderr || r.error).trim().split('\n').pop() };
    try {
      const j = JSON.parse(r.stdout);
      return { signedIn: true, accountId: j.Account, arn: j.Arn, userId: j.UserId };
    } catch { return { signedIn: false, error: 'The AWS CLI returned something unexpected.' }; }
  },

  async profiles(bin, env) {
    const r = await run(bin, ['configure', 'list-profiles'], { env });
    return r.code === 0 ? r.stdout.split(/\r?\n/).map((s) => s.trim()).filter(Boolean) : [];
  },

  // Finds the first profile (or the environment) that is signed in.
  async findSignedIn(bin, env) {
    const fromEnv = await CLI.identity(bin, null, env);
    if (fromEnv.signedIn) return Object.assign({ profile: (env || process.env).AWS_PROFILE || 'default' }, fromEnv);
    for (const p of await CLI.profiles(bin, env)) {
      const id = await CLI.identity(bin, p, env);
      if (id.signedIn) return Object.assign({ profile: p }, id);
    }
    return { signedIn: false };
  },

  setupSso({ profile, startUrl, ssoRegion, accountId, roleName, region }, env) {
    if (!/^https:\/\/[^\s]+$/.test(startUrl || '')) throw new Error('The start URL begins with https://');
    if (!/^\d{12}$/.test(accountId || '')) throw new Error('The account ID is 12 digits.');
    if (!/^[\w+=,.@-]{1,64}$/.test(roleName || '')) throw new Error('Enter the permission set role name.');
    setProfile(profile, { sso_start_url: startUrl, sso_region: ssoRegion, sso_account_id: accountId, sso_role_name: roleName, region: region || ssoRegion, output: 'json' }, env);
  },

  setupAccessKeys({ profile, accessKeyId, secretAccessKey, sessionToken, region }, env) {
    checkProfile(profile);
    if (!/^(AKIA|ASIA)[A-Z0-9]{12,}$/.test(accessKeyId || '')) throw new Error('Access key IDs start with AKIA or ASIA.');
    if (!secretAccessKey || secretAccessKey.length < 20) throw new Error('Paste the full secret access key.');
    const file = credentialsFile(env);
    const ini = readIni(file);
    ini[profile] = { aws_access_key_id: accessKeyId, aws_secret_access_key: secretAccessKey };
    if (sessionToken) ini[profile].aws_session_token = sessionToken;
    writeIni(file, ini);
    setProfile(profile, { region: region || 'us-east-1', output: 'json' }, env);
  },

  setupAssumeRole({ profile, roleArn, sourceProfile, externalId, region }, env) {
    if (!/^arn:aws[\w-]*:iam::\d{12}:role\/.+$/.test(roleArn || '')) throw new Error('Role ARNs look like arn:aws:iam::123456789012:role/Name');
    checkProfile(sourceProfile);
    const kv = { role_arn: roleArn, source_profile: sourceProfile, region: region || 'us-east-1', output: 'json' };
    if (externalId) kv.external_id = externalId;
    setProfile(profile, kv, env);
  },

  // Starts "aws sso login" and reports the verification URL and code as they appear.
  ssoLogin(bin, profile, onUpdate, env) {
    checkProfile(profile);
    const isJs = /\.js$/.test(bin);
    const child = spawn(isJs ? process.execPath : bin, [...(isJs ? [bin] : []), 'sso', 'login', '--profile', profile], { env: Object.assign({}, process.env, env || {}, isJs ? { ELECTRON_RUN_AS_NODE: '1' } : {}), windowsHide: true });
    let text = '';
    const info = { url: null, code: null, done: false, ok: false };
    const feed = (c) => {
      text += c.toString();
      const url = /(https:\/\/device\.sso\.[^\s]+|https:\/\/[^\s]+\/start\/#\/device[^\s]*)/.exec(text);
      const code = /\b([A-Z0-9]{4}-[A-Z0-9]{4})\b/.exec(text);
      if (url) info.url = url[1];
      if (code) info.code = code[1];
      onUpdate(Object.assign({}, info));
    };
    child.stdout.on('data', feed);
    child.stderr.on('data', feed);
    child.on('close', (code) => { info.done = true; info.ok = code === 0; onUpdate(Object.assign({}, info)); });
    return { cancel: () => child.kill() };
  },

  async enabledRegions(bin, profile, env) {
    const r = await run(bin, ['account', 'list-regions', '--region-opt-status-contains', 'ENABLED', 'ENABLED_BY_DEFAULT', '--output', 'json', ...(profile ? ['--profile', profile] : [])], { env });
    try { return JSON.parse(r.stdout).Regions.map((x) => x.RegionName); } catch { return []; }
  },

  async accountAlias(bin, profile, env) {
    const r = await run(bin, ['iam', 'list-account-aliases', '--output', 'json', ...(profile ? ['--profile', profile] : [])], { env });
    try { return JSON.parse(r.stdout).AccountAliases[0] || null; } catch { return null; }
  },
};

module.exports = { CLI, readIni, writeIni, setProfile, configFile, credentialsFile, run };
