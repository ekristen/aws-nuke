'use strict';
// HTTP server shared by the desktop app (localhost, per-launch token) and the web versions
// (Docker web app and appliance, owner sign-in). Serves the UI and a JSON + SSE API.
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { Store } = require('./store');
const { Auth } = require('./auth');
const { Safety } = require('../engine/safety');
const config = require('../engine/config');
const { fullNukeModel } = require('../engine/fullnuke');
const { Run, writeConfig } = require('../engine/runner');
const { CLI, run: runCmd } = require('../engine/awscli');
const installers = require('../engine/installers');
const clouds = require('../engine/clouds');
const deps = require('../engine/deps');
const snapshot = require('../engine/snapshot');
const { DimSum } = require('../engine/dimsum');
const { Updates } = require('../engine/updates');
const toolsEngine = require('../engine/tools');
const { ExtensionHost } = require('../engine/extensions');

const UI_DIR = path.join(__dirname, '..', 'ui');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json', '.woff2': 'font/woff2' };
let docsCache = null;
const META = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'data', 'resource-meta.json'), 'utf8'));
const FILTERMATCH_JS = path.join(__dirname, '..', 'engine', 'filtermatch.js');
const FULL_NUKE_DRY_MS = 60 * 60 * 1000;

function createServer(opts) {
  const mode = opts.mode || 'desktop'; // 'desktop' | 'web'
  const dataDir = opts.dataDir;
  fs.mkdirSync(dataDir, { recursive: true });
  const store = new Store(path.join(dataDir, 'settings.json'));
  const dimsum = opts.dimsum || new DimSum({ dataDir });
  let buildInfo = {};
  try { buildInfo = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'data', 'build.json'), 'utf8')); } catch { /* not a release build */ }
  const updates = opts.updates || new Updates({ version: opts.version || '0.0.0', build: Number.isInteger(buildInfo.build) ? buildInfo.build : null, sha: /^[0-9a-f]{40}$/.test(buildInfo.sha || '') ? buildInfo.sha : null });
  const safety = new Safety(store, opts.now);
  const extensions = opts.extensions || new ExtensionHost({ dataDir, store, appVersion: opts.version, builtinDir: opts.extensionsBuiltinDir });
  const auth = new Auth(store, opts.now);
  const appToken = opts.appToken || crypto.randomBytes(24).toString('hex');
  const env = Object.assign({}, process.env, opts.env || {});
  const clients = new Set();
  const runs = new Map();
  let identityCache = null;

  const bins = () => ({
    awsNuke: opts.awsNukeBin || installers.findAwsNuke(env, opts.resourcesDir, dataDir),
    aws: opts.awsBin || installers.findAwsCli(env, dataDir),
  });
  const profile = () => store.get('profile') || env.AWS_PROFILE || null;
  const cloud = () => (clouds.CLOUDS[store.get('cloud')] ? store.get('cloud') : 'aws');
  const engineBin = (c) => (c === 'aws' ? bins().awsNuke : (c === 'azure' ? opts.azureNukeBin : opts.gcpNukeBin) || clouds.findEngine(c, env, opts.resourcesDir, dataDir));
  const cliBin = (c) => (c === 'aws' ? bins().aws : (c === 'azure' ? opts.azBin : opts.gcloudBin) || clouds.findCli(c, env, dataDir));
  const cloudCache = {};
  const logins = {};

  // The signed-in state of Azure or Google Cloud, plus the tenant or project the user picked as the target.
  async function cloudIdentity(c, force) {
    if (c === 'aws') return identity(force);
    if (cloudCache[c] && !force && cloudCache[c].at > Date.now() - 60000) return cloudCache[c].value;
    const bin = cliBin(c);
    let value;
    if (!bin) value = { signedIn: false, cli: false };
    else if (c === 'azure') {
      const who = await clouds.Azure.signedIn(bin, env);
      const target = store.get('azureTarget') || null;
      value = Object.assign({ cli: true }, who, { target, signedIn: !!(who.signedIn && target), cliSignedIn: !!who.signedIn, accountId: target && target.tenantId, servicePrincipal: clouds.publicServicePrincipal(dataDir) });
    } else {
      const who = await clouds.Gcp.signedIn(bin, env);
      const target = store.get('gcpTarget') || null;
      value = Object.assign({ cli: true }, who, { target, signedIn: !!(who.signedIn && target), cliSignedIn: !!who.signedIn, accountId: target && target.projectId });
    }
    cloudCache[c] = { at: Date.now(), value };
    return value;
  }
  const activeIdentity = (force) => cloudIdentity(cloud(), force);
  const forget = (c) => { delete cloudCache[c]; };

  function broadcast(type, data) {
    const msg = `event: ${type}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const c of clients) c.write(msg);
  }

  async function identity(force) {
    if (identityCache && !force && identityCache.at > Date.now() - 60000) return identityCache.value;
    const b = bins();
    let value;
    if (!b.aws) value = { signedIn: false, cli: false };
    else {
      const p = profile();
      value = p ? await CLI.identity(b.aws, p, env) : await CLI.findSignedIn(b.aws, env);
      if (value.signedIn && !p && value.profile) store.set('profile', value.profile);
      value.cli = true;
      value.profile = value.profile || p;
    }
    identityCache = { at: Date.now(), value };
    return value;
  }

  const send = (res, code, body, headers = {}) => {
    res.writeHead(code, Object.assign({ 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }, headers));
    res.end(JSON.stringify(body));
  };
  const readBody = (req) => new Promise((resolve, reject) => {
    let b = '';
    req.on('data', (c) => { b += c; if (b.length > 2e6) { reject(new Error('Body too large')); req.destroy(); } });
    req.on('end', () => { try { resolve(b ? JSON.parse(b) : {}); } catch { reject(new Error('Invalid JSON')); } });
  });
  const cookies = (req) => Object.fromEntries(String(req.headers.cookie || '').split(';').map((c) => c.trim().split('=')).filter((p) => p[0]));

  function authorize(req) {
    if (mode === 'desktop') {
      const t = req.headers['x-app-token'] || new URL(req.url, 'http://x').searchParams.get('t');
      return t && crypto.timingSafeEqual(Buffer.from(String(t).padEnd(48).slice(0, 48)), Buffer.from(appToken.padEnd(48).slice(0, 48))) ? { username: 'local' } : null;
    }
    const s = auth.check(cookies(req).sid);
    if (!s) return null;
    if (req.method !== 'GET' && req.headers['x-csrf'] !== s.csrf) return null;
    return s;
  }

  function subjectFor(yaml, accountId) { return `${config.hash(yaml)}|${accountId}`; }

  function currentModel(c = cloud()) {
    if (c === 'aws') return store.get('configModel') || config.emptyModel();
    const m = store.get(`configModel.${c}`) || Object.assign(clouds.emptyModel(c), { runOptions: Object.assign({}, config.RUN_DEFAULTS) });
    m.cloud = c;
    return m;
  }

  const REAL_KINDS = { real: 'run.real', 'full-nuke': 'run.full-nuke', reset: 'run.reset' };
  const DRY_FOR = { 'full-nuke': 'full-nuke-dry', reset: 'reset-dry' };
  const KINDS = new Set(['dry', 'real', 'full-nuke-dry', 'full-nuke', 'snapshot', 'reset-dry', 'reset']);

  // Builds the aws-nuke config model for a kind of run. Everything that decides what gets deleted lives here.
  async function modelFor(kind, body, id) {
    if (!KINDS.has(kind)) throw Object.assign(new Error('Unknown kind of run.'), { status: 400 });
    const b = bins();
    const c = cloud();
    if (kind === 'dry' || kind === 'real') {
      const model = currentModel();
      const what = { aws: 'account', azure: 'tenant', gcp: 'project' }[c];
      if (!model.accounts || !model.accounts[id.accountId]) throw Object.assign(new Error(`The config has no entry for ${what} ${id.accountId}, the one you picked.`), { status: 400 });
      return model;
    }
    if (c !== 'aws') throw Object.assign(new Error('Full nuke and account state profiles work with AWS for now. Azure and Google Cloud have dry runs and real runs.'), { status: 400 });
    const regions = await CLI.enabledRegions(b.aws, profile(), env);
    const blocklist = currentModel().blocklist;
    if (kind.startsWith('full-nuke')) return fullNukeModel({ accountId: id.accountId, identity: id, enabledRegions: regions, blocklist });
    if (kind === 'snapshot') return snapshot.scanModel({ accountId: id.accountId, enabledRegions: regions, blocklist });
    const prof = (store.get('snapshots') || []).find((x) => x.id === body.profileId);
    if (!prof) throw Object.assign(new Error('That account state profile no longer exists.'), { status: 404 });
    return snapshot.resetModel({ profile: prof, identity: id, enabledRegions: regions, blocklist });
  }

  async function startRun(body, who) {
    const c = cloud();
    const C = clouds.CLOUDS[c];
    const id = await activeIdentity(true);
    if (!id.signedIn) throw Object.assign(new Error(`Sign in to ${C.label} first.`), { status: 423 });
    const engine = engineBin(c);
    if (!engine) throw Object.assign(new Error(`${C.engine} is not installed yet.`), { status: 409 });
    const cloudEnv = c === 'aws' ? {} : clouds.runEnv(c, { dataDir, gcpKeyFile: store.get('gcpKeyFile') });
    const kind = body.kind || 'dry';
    const model = await modelFor(kind, body, id);
    const yaml = config.build(model);
    const subject = subjectFor(yaml, id.accountId);
    const real = kind in REAL_KINDS;
    if (real) {
      if (!safety.consumeToken(body.token, REAL_KINDS[kind], subject)) throw Object.assign(new Error('Finish the confirmation game for this exact config first.'), { status: 403 });
      if (DRY_FOR[kind]) {
        const last = (store.get('lastDry') || {})[subject];
        if (!last || !last.clean || last.at < Date.now() - FULL_NUKE_DRY_MS) throw Object.assign(new Error('Run a clean dry run of this first. It counts for one hour.'), { status: 409 });
      }
    }
    const cfgPath = writeConfig(path.join(dataDir, 'configs'), yaml, model);
    const ro = config.runOptions(currentModel());
    const ownConfig = kind === 'dry' || kind === 'real';
    const r = new Run({ bin: engine, cloud: c, tenantId: c === 'azure' ? id.accountId : undefined, subscriptionIds: c === 'azure' ? (id.target.subscriptionIds || []) : undefined, projectId: c === 'gcp' ? id.accountId : undefined,
      configPath: cfgPath, real, profile: c === 'aws' ? profile() : undefined, include: body.include || [], exclude: body.exclude || [], env: Object.assign({}, opts.runEnv || {}, cloudEnv),
      quiet: ro.quiet, maxWaitRetries: ro.maxWaitRetries || undefined, promptDelay: ro.promptDelay, waitOnDependencies: ro.waitOnDependencies, logLevel: ro.logLevel !== 'info' ? ro.logLevel : undefined,
      parallelQueries: ro.parallelQueries !== 16 ? ro.parallelQueries : undefined, runSleepDelay: ro.runSleepDelay !== 5 ? ro.runSleepDelay : undefined,
      filterGroups: ownConfig && ro.filterGroups, noAliasCheck: ownConfig && (model.bypassAliasCheckAccounts || []).map(String).includes(String(id.accountId)) });
    const meta = { id: r.id, kind, real, cloud: c, accountId: id.accountId, startedBy: who.username, startedAt: Date.now(), subject, configPath: cfgPath, profileId: body.profileId, profileName: body.name };
    runs.set(r.id, { run: r, meta });
    r.on('event', (ev) => broadcast('run-event', { runId: r.id, ev }));
    r.on('status', (s) => broadcast('run-status', Object.assign({ runId: r.id }, s)));
    r.on('dependency-pass', (d) => broadcast('dependency-pass', Object.assign({ runId: r.id }, d)));
    r.on('done', (result) => {
      const rec = Object.assign({}, meta, { finishedAt: Date.now(), counts: result.counts, summary: result.summary, code: result.code, passes: result.passes });
      if (kind === 'full-nuke-dry') store.set('lastFullNukeDry', { subject, at: Date.now(), clean: result.code === 0 });
      if (kind === 'full-nuke-dry' || kind === 'reset-dry') {
        const ld = store.get('lastDry') || {};
        for (const [k, v] of Object.entries(ld)) if (v.at < Date.now() - FULL_NUKE_DRY_MS) delete ld[k];
        ld[subject] = { at: Date.now(), clean: result.code === 0, kind, profileId: body.profileId };
        store.set('lastDry', ld);
      }
      if (kind === 'snapshot' && result.code === 0) {
        const prof = Object.assign(snapshot.fromScan({ name: body.name, accountId: id.accountId, items: result.items }), { id: r.id });
        const all = (store.get('snapshots') || []).filter((x) => x.id !== prof.id);
        all.unshift(prof);
        store.set('snapshots', all);
        rec.profileId = prof.id;
      }
      const hist = store.get('history') || [];
      hist.unshift(rec);
      store.set('history', hist.slice(0, 500));
      fs.writeFileSync(path.join(dataDir, 'configs', `${r.id}.result.json`), JSON.stringify(result));
      broadcast('run-done', Object.assign({ runId: r.id }, rec));
    });
    r.start();
    return Object.assign({}, meta, { yaml });
  }

  function progressFor(key) {
    return (p) => {
      const percent = p.step === 'done' ? 100 : p.total ? Math.round((90 * p.got) / p.total) : p.step === 'install' ? 92 : undefined;
      const message = p.message || (p.step === 'download' ? (p.total ? `Downloading ${Math.round(p.got / 1048576)} of ${Math.round(p.total / 1048576)} MB` : 'Downloading…') : p.step === 'install' ? 'Checking and installing…' : p.step === 'done' ? 'Installed.' : undefined);
      broadcast('install-progress', { what: key, step: p.step, percent, message });
    };
  }

  // Sign-in and setup for Azure and Google Cloud. None of these delete anything.
  function cloudRoutes() {
    const need = (c) => { const b = cliBin(c); if (!b) throw Object.assign(new Error(`Install the ${c === 'azure' ? 'Azure' : 'Google Cloud'} CLI first.`), { status: 409 }); return b; };
    return {
      'GET /api/clouds': async () => {
        const out = { current: cloud(), clouds: {} };
        for (const c of Object.keys(clouds.CLOUDS)) {
          const C = clouds.CLOUDS[c];
          const id = c === cloud() ? await cloudIdentity(c) : (cloudCache[c] ? cloudCache[c].value : null);
          out.clouds[c] = { id: c, label: C.label, engine: C.engine, cli: C.cli, target: C.target, regions: C.regions || null, engineReady: !!engineBin(c), cliReady: !!cliBin(c),
            signedIn: id ? !!id.signedIn : null, cliSignedIn: id ? !!(id.cliSignedIn ?? id.signedIn) : null, accountId: id && id.accountId, targetInfo: id && id.target, servicePrincipal: c === 'azure' ? clouds.publicServicePrincipal(dataDir) : undefined,
            gcpKeyFile: c === 'gcp' ? !!store.get('gcpKeyFile') : undefined, signingIn: !!(logins[c] && logins[c].state === 'waiting') };
        }
        return out;
      },
      'POST /api/clouds/use': async (body) => {
        const runningNow = [...runs.values()].some((x) => x.run.status === 'running');
        if (runningNow) throw Object.assign(new Error('Wait for the running scan or nuke to finish before you switch clouds.'), { status: 409 });
        clouds.checkCloud(body.cloud);
        store.set('cloud', body.cloud);
        forget(body.cloud);
        return { ok: true, cloud: body.cloud, identity: await cloudIdentity(body.cloud, true) };
      },
      'POST /api/clouds/install': async (body) => {
        const c = body.cloud;
        clouds.checkCloud(c);
        if (c === 'aws') throw Object.assign(new Error('Install aws-nuke and the AWS CLI from the AWS screens.'), { status: 400 });
        const key = `${c}-${body.what}`;
        if (body.what === 'engine') return { path: await clouds.installEngine({ cloud: c, dataDir, onProgress: progressFor(key) }) };
        if (body.what === 'cli') { const p = await clouds.installCli({ cloud: c, dataDir, onProgress: progressFor(key) }); forget(c); return { path: p }; }
        throw Object.assign(new Error('Unknown dependency.'), { status: 400 });
      },
      'POST /api/azure/login': async () => {
        const bin = need('azure');
        if (logins.azure && logins.azure.state === 'waiting') return { ok: true, code: logins.azure.code, url: logins.azure.url };
        const l = new clouds.AzureLogin(bin, env);
        logins.azure = l;
        const first = new Promise((resolve) => { l.once('code', resolve); l.once('done', resolve); });
        l.on('code', (d) => broadcast('cloud-login', Object.assign({ cloud: 'azure', step: 'code' }, d)));
        l.on('done', (d) => { forget('azure'); broadcast('cloud-login', { cloud: 'azure', step: d.ok ? 'done' : 'failed', error: d.error, subscriptions: d.accounts.length }); });
        l.start();
        const d = await first;
        if (d && d.ok === false) throw Object.assign(new Error(d.error), { status: 400 });
        return { ok: true, code: l.code, url: l.url };
      },
      'POST /api/azure/login/cancel': async () => { if (logins.azure) logins.azure.cancel(); return { ok: true }; },
      'GET /api/azure/accounts': async () => ({ accounts: await clouds.Azure.accounts(need('azure'), env), target: store.get('azureTarget') || null }),
      'POST /api/azure/target': async (body) => {
        const accounts = await clouds.Azure.accounts(need('azure'), env);
        const subs = (body.subscriptionIds || []).map(String);
        if (!clouds.GUID.test(String(body.tenantId || ''))) throw Object.assign(new Error('Pick the Azure tenant to clean up.'), { status: 400 });
        const known = accounts.filter((a) => a.tenantId === body.tenantId);
        if (!known.length) throw Object.assign(new Error('That tenant is not one your Azure sign-in can see.'), { status: 400 });
        for (const sid of subs) if (!known.some((a) => a.subscriptionId === sid)) throw Object.assign(new Error(`Subscription ${sid} is not in that tenant.`), { status: 400 });
        store.set('azureTarget', { tenantId: body.tenantId, subscriptionIds: subs, name: (known.find((a) => subs.includes(a.subscriptionId)) || known[0]).name });
        forget('azure');
        return { ok: true, identity: await cloudIdentity('azure', true) };
      },
      'GET /api/azure/sp': async () => clouds.publicServicePrincipal(dataDir),
      'POST /api/azure/sp': async (body) => { const r = clouds.saveServicePrincipal(dataDir, body); forget('azure'); return r; },
      'POST /api/azure/sp/forget': async () => { const r = clouds.forgetServicePrincipal(dataDir); forget('azure'); return r; },
      'POST /api/azure/sp/create': async (body) => {
        // This writes to the user's Azure directory, so the user has to type the exact name to confirm it.
        if (!body.name || body.confirmName !== body.name) throw Object.assign(new Error('Type the service principal name exactly to confirm.'), { status: 400 });
        const sp = await clouds.Azure.createServicePrincipal(need('azure'), { name: body.name, subscriptionId: body.subscriptionId, role: body.role || 'Contributor' }, env);
        const saved = clouds.saveServicePrincipal(dataDir, sp);
        forget('azure');
        return saved;
      },
      'POST /api/gcp/login': async () => {
        const bin = need('gcp');
        if (logins.gcp && logins.gcp.state === 'waiting') return { ok: true, url: logins.gcp.url };
        const l = new clouds.GcloudLogin(bin, env);
        logins.gcp = l;
        const first = new Promise((resolve) => { l.once('url', resolve); l.once('done', resolve); });
        l.on('url', (d) => broadcast('cloud-login', Object.assign({ cloud: 'gcp', step: 'url' }, d)));
        l.on('done', (d) => { forget('gcp'); broadcast('cloud-login', { cloud: 'gcp', step: d.ok ? 'done' : 'failed', error: d.error }); });
        l.start();
        const d = await first;
        if (d && d.ok === false) throw Object.assign(new Error(d.error), { status: 400 });
        return { ok: true, url: l.url };
      },
      'POST /api/gcp/login/code': async (body) => {
        const l = logins.gcp;
        if (!l || l.state !== 'waiting') throw Object.assign(new Error('Start the Google sign-in first.'), { status: 409 });
        const done = new Promise((resolve) => l.once('done', resolve));
        l.submit(body.code);
        const d = await done;
        if (!d.ok) throw Object.assign(new Error(d.error), { status: 400 });
        return { ok: true, identity: await cloudIdentity('gcp', true) };
      },
      'POST /api/gcp/login/cancel': async () => { if (logins.gcp) logins.gcp.cancel(); return { ok: true }; },
      'GET /api/gcp/projects': async () => ({ projects: await clouds.Gcp.projects(need('gcp'), env), target: store.get('gcpTarget') || null }),
      'POST /api/gcp/target': async (body) => {
        const projects = await clouds.Gcp.projects(need('gcp'), env);
        const p = projects.find((x) => x.projectId === body.projectId);
        if (!p) throw Object.assign(new Error('Pick one of the active projects your Google sign-in can see.'), { status: 400 });
        store.set('gcpTarget', { projectId: p.projectId, name: p.name });
        forget('gcp');
        return { ok: true, identity: await cloudIdentity('gcp', true) };
      },
    };
  }

  // Extensions: list, consent, test, run hooks. The data each hook gets is gathered here, on the
  // server, so the browser cannot widen what an extension receives.
  function extensionRoutes() {
    const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
    const runData = (body) => {
      if (body.runId) {
        const rid = String(body.runId).replace(/[^a-f0-9]/g, '');
        const entry = runs.get(rid);
        if (entry) return { items: entry.run.tracker.list(), counts: entry.run.tracker.counts(), meta: entry.meta };
        const f = path.join(dataDir, 'configs', `${rid}.result.json`);
        if (rid && fs.existsSync(f)) { const r = JSON.parse(fs.readFileSync(f, 'utf8')); return { items: r.items || [], counts: r.counts, meta: (store.get('history') || []).find((x) => x.id === rid) || { real: r.real } }; }
        throw Object.assign(new Error('That run is not on this computer any more.'), { status: 404 });
      }
      if (Array.isArray(body.items)) {
        if (body.items.length > 50000) throw Object.assign(new Error('Send at most 50000 items.'), { status: 413 });
        return { items: body.items.filter(isObj), meta: isObj(body.meta) ? body.meta : {} };
      }
      throw Object.assign(new Error('Pick a run first.'), { status: 400 });
    };
    const sourceFor = (hook, body) => (hook === 'config.lint' ? { config: currentModel(), meta: { cloud: cloud() } } : Object.assign(runData(body), { format: body.format }));
    // Opens the folder in the file manager when the desktop shell offers it; otherwise only the path is shown.
    const canOpen = mode === 'desktop' && (typeof opts.openPath === 'function' || !!process.versions.electron);
    const openFolder = (p) => {
      if (!canOpen) return false;
      try { if (typeof opts.openPath === 'function') opts.openPath(p); else require('electron').shell.openPath(p); return true; } catch { return false; }
    };
    const withCaps = (list) => Object.assign(list, { canInstall: mode === 'desktop', canOpen, canPick: mode === 'desktop' && typeof opts.pickPath === 'function', exportFormats: extensions.exportFormats() });
    return {
      'GET /api/extensions': async () => withCaps(extensions.list()),
      'POST /api/extensions/reload': async () => { extensions.scan(); return withCaps(extensions.list()); },
      'POST /api/extensions/enable': async (body) => withCaps(extensions.setEnabled(String(body.id || ''), !!body.enabled, body.allow)),
      'POST /api/extensions/master': async (body) => withCaps(extensions.setMaster(!!body.off)),
      'POST /api/extensions/open': async () => ({ path: extensions.userDir, opened: openFolder(extensions.userDir) }),
      'POST /api/extensions/pick': async () => {
        if (mode !== 'desktop' || typeof opts.pickPath !== 'function') throw Object.assign(new Error('Type the folder path instead.'), { status: 409 });
        return { path: await opts.pickPath({ kind: 'folder', title: 'Choose an extension folder' }) };
      },
      'POST /api/extensions/install': async (body) => {
        if (mode !== 'desktop') throw Object.assign(new Error('On a server, copy extension folders into the extensions folder and press Reload.'), { status: 403 });
        return withCaps(extensions.install(body.path, !!body.replace));
      },
      'POST /api/extensions/remove': async (body) => withCaps(extensions.remove(String(body.id || ''))),
      'POST /api/extensions/test': async (body) => {
        const hook = String(body.hook || '');
        const ext = extensions.find(String(body.id || ''));
        const fmt = hook === 'export.format' && ext.manifest ? (ext.manifest.exports[0] || {}).id : undefined;
        return extensions.invoke(String(body.id || ''), hook, require('../ui/extcore').sample(hook, fmt), { test: true });
      },
      'POST /api/extensions/run': async (body) => {
        const hook = String(body.hook || '');
        if (hook === 'export.format') {
          if (!body.id) throw Object.assign(new Error('Pick the extension that makes this format.'), { status: 400 });
          const r = await extensions.invoke(String(body.id), hook, sourceFor(hook, body));
          return { masterOff: false, results: [r] };
        }
        return extensions.runHook(hook, sourceFor(hook, body), body.id ? String(body.id) : null);
      },
    };
  }

  const routes = {
    'GET /api/state': async () => {
      const b = bins();
      const c = cloud();
      const id = await activeIdentity();
      return {
        mode,
        cloud: c,
        engineReady: !!engineBin(c),
        version: opts.version || '0.0.0',
        installed: { awsCli: !!b.aws, awsNuke: !!b.awsNuke },
        locked: !id.signedIn,
        identity: id.signedIn ? { accountId: id.accountId, arn: id.arn, profile: id.profile, cloud: c, name: (id.target && (id.target.name || id.target.projectId)) || undefined } : null,
        launchCodeSet: safety.hasLaunchCode(),
        lock: safety.lockState(),
        lastFullNukeDry: store.get('lastFullNukeDry') || null,
      };
    },
    // Scheduled settings: reads the settings file the person chose. Read-only, .json files only,
    // at most 64 KB, and only the validated look and language values come back, never the file text.
    'POST /api/settings-source': async (body) => {
      const SCORE = require('../ui/schedule-core.js');
      const p = typeof body.path === 'string' ? body.path.trim() : '';
      if (!p || p.length > 1024 || p.includes('\0') || !path.isAbsolute(p) || !/\.json$/i.test(p)) return { ok: false, errors: ['Give the full path of a .json file.'] };
      let real; let stat;
      try { real = fs.realpathSync(p); stat = fs.statSync(real); } catch { return { ok: false, errors: ['The file was not found or cannot be opened.'] }; }
      if (!/\.json$/i.test(real) || !stat.isFile()) return { ok: false, errors: ['That path does not lead to a .json file.'] };
      if (stat.size > SCORE.MAX_SOURCE_BYTES) return { ok: false, errors: [`The file is larger than ${SCORE.MAX_SOURCE_BYTES / 1024} KB.`] };
      const r = SCORE.parseSource(fs.readFileSync(real, 'utf8'));
      return r.ok ? { ok: true, values: r.values, note: r.note, mtime: stat.mtimeMs } : { ok: false, errors: r.errors.slice(0, 5) };
    },
    // Where the desktop app keeps its local data, so a toy-lock recovery line can name the folder.
    'GET /api/local-data': async () => ({ folder: mode === 'desktop' && process.versions.electron ? path.dirname(dataDir) : '' }),
    'POST /api/deps/install': async (body) => {
      const what = body.what;
      const onProgress = (p) => {
        const percent = p.step === 'done' ? 100 : p.total ? Math.round((90 * p.got) / p.total) : p.step === 'install' ? 92 : undefined;
        const message = p.step === 'download' ? (p.total ? `Downloading ${Math.round(p.got / 1048576)} of ${Math.round(p.total / 1048576)} MB` : 'Downloading…') : p.step === 'install' ? 'Checking and installing…' : p.step === 'done' ? 'Installed.' : undefined;
        broadcast('install-progress', { what, step: p.step, percent, message });
      };
      if (what === 'aws-cli') return { path: await installers.installAwsCli({ dataDir, onProgress }) };
      if (what === 'aws-nuke') return { path: await installers.installAwsNuke({ dataDir, onProgress }) };
      throw Object.assign(new Error('Unknown dependency.'), { status: 400 });
    },
    'GET /api/aws/profiles': async () => ({ profiles: bins().aws ? await CLI.profiles(bins().aws, env) : [], current: profile() }),
    'POST /api/aws/use': async (body) => { store.set('profile', body.profile); identityCache = null; return identity(true); },
    'POST /api/aws/sso': async (body) => { CLI.setupSso(body, env); store.set('profile', body.profile); identityCache = null; return { ok: true }; },
    'POST /api/aws/sso-login': async (body) => {
      const b = bins();
      if (!b.aws) throw Object.assign(new Error('Install the AWS CLI first.'), { status: 409 });
      CLI.ssoLogin(b.aws, body.profile || profile(), (info) => { broadcast('sso', info); if (info.done) identityCache = null; }, env);
      return { started: true };
    },
    'POST /api/aws/keys': async (body) => { CLI.setupAccessKeys(body, env); store.set('profile', body.profile); identityCache = null; return identity(true); },
    'POST /api/aws/assume-role': async (body) => { CLI.setupAssumeRole(body, env); store.set('profile', body.profile); identityCache = null; return identity(true); },
    'GET /api/aws/identity': async () => identity(true),
    'GET /api/config': async () => ({ model: currentModel() }),
    'PUT /api/config': async (body) => {
      if (body.model && typeof body.model === 'object') body.model.cloud = cloud();
      const errors = config.validate(body.model, META);
      if (errors.length) return { ok: false, errors };
      body.model.runOptions = config.runOptions(body.model);
      body.model.cloud = cloud();
      store.set(cloud() === 'aws' ? 'configModel' : `configModel.${cloud()}`, body.model);
      return { ok: true, yaml: config.build(body.model, META) };
    },
    'POST /api/config/preview': async (body) => {
      if (body.model && typeof body.model === 'object') body.model.cloud = cloud();
      const errors = config.validate(body.model, META);
      return errors.length ? { ok: false, errors } : { ok: true, yaml: config.build(body.model, META), hash: config.hash(config.build(body.model, META)) };
    },
    'GET /api/config/meta': async () => ({ settings: META.settings, alternatives: META.alternatives, filterTypes: config.FILTER_TYPES, runDefaults: config.RUN_DEFAULTS }),
    'POST /api/config/import': async (body) => {
      if (typeof body.yaml !== 'string' || body.yaml.length > 512 * 1024) throw Object.assign(new Error('Paste an aws-nuke config of up to 512 KB.'), { status: 400 });
      let model;
      try { model = config.fromYaml(body.yaml); } catch (e) { return { ok: false, errors: [e.message] }; }
      model.cloud = cloud();
      model.runOptions = config.runOptions(currentModel());
      return { ok: true, model, errors: config.validate(model, META) };
    },
    'GET /api/resource-types': async () => {
      // The installed aws-nuke is the source of truth; the bundled catalog fills in when it is missing or older.
      const c = cloud();
      const engine = engineBin(c);
      let installed = [];
      if (engine) {
        const r = await runCmd(engine, ['resource-types'], { env: opts.runEnv || {} }).catch(() => ({ stdout: '' }));
        installed = r.stdout.split(/\r?\n/).map((s) => s.trim()).filter((t) => /^[A-Za-z0-9:]+$/.test(t));
      }
      if (c !== 'aws') {
        // azure-nuke and gcp-nuke list their own types; group them by the first word of the name.
        const types = installed.sort();
        const services = Object.fromEntries(types.map((t) => [t, (/^[A-Z][a-z0-9]+/.exec(t) || ['other'])[0].toLowerCase()]));
        return { cloud: c, types, services, installed: types.length, catalog: 0, cloudControl: [], dependsOn: Object.fromEntries(types.map((t) => [t, []])) };
      }
      const catalog = Object.keys(META.types || {});
      const types = [...new Set([...installed, ...catalog])].sort();
      const services = Object.fromEntries(types.map((t) => [t, (META.services || {})[t] || (t.startsWith('AWS::') ? t.split('::')[1].toLowerCase() : 'other')]));
      return { types, services, installed: installed.length, catalog: catalog.length, cloudControl: types.filter((t) => t.startsWith('AWS::')), dependsOn: Object.fromEntries(types.map((t) => [t, deps.dependsOn(t)])) };
    },
    'GET /api/deps': async (body, req) => {
      const types = (new URL(req.url, 'http://x').searchParams.get('types') || '').split(',').filter((t) => /^[A-Za-z0-9:]+$/.test(t)).slice(0, 2000);
      return { dependsOn: Object.fromEntries(types.map((t) => [t, deps.dependsOn(t)])) };
    },
    'POST /api/launch-code': async (body) => safety.setLaunchCode(body.code, body.current),
    'POST /api/confirm': async (body) => {
      let subject = body.subject || null;
      const kind = Object.keys(REAL_KINDS).find((k) => REAL_KINDS[k] === body.action);
      if (kind) {
        const id = await activeIdentity();
        if (!id.signedIn) throw Object.assign(new Error(`Sign in to ${clouds.CLOUDS[cloud()].label} first.`), { status: 423 });
        subject = subjectFor(config.build(await modelFor(kind, body, id)), id.accountId);
      }
      return safety.issueToken(body.action, subject, body.proof || {});
    },
    'GET /api/snapshots': async () => ({ profiles: (store.get('snapshots') || []).map(({ items, ...p }) => Object.assign(p, { count: items.length })) }),
    'POST /api/snapshots/diff': async (body) => {
      const prof = (store.get('snapshots') || []).find((x) => x.id === body.profileId);
      if (!prof) throw Object.assign(new Error('That profile no longer exists.'), { status: 404 });
      const f = body.runId && path.join(dataDir, 'configs', `${String(body.runId).replace(/[^a-f0-9]/g, '')}.result.json`);
      const current = f && fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')).items : [];
      return Object.assign({ profile: { id: prof.id, name: prof.name, count: prof.items.length } }, snapshot.diff(prof, current));
    },
    'POST /api/snapshots/delete': async (body) => {
      const all = store.get('snapshots') || [];
      store.set('snapshots', all.filter((x) => x.id !== body.profileId));
      return { ok: true };
    },
    'POST /api/runs': async (body, req, who) => startRun(body, who),
    'GET /api/updates': async (body, req) => {
      if (opts.offline) return { state: 'offline', message: 'This server is set to work offline.' };
      return updates.status(new URL(req.url, 'http://x').searchParams.get('force') === '1');
    },
    'GET /api/changelog': async () => {
      try { return JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'data', 'changelog.json'), 'utf8')); } catch { return { repository: '', versions: [], missing: true }; }
    },
    // The bundled documentation (data/docs.json, made by scripts/bundle-docs.mjs), read once and kept.
    'GET /api/docs': async () => {
      if (!docsCache) { try { docsCache = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'data', 'docs.json'), 'utf8')); } catch { return { docs: [], missing: true }; } }
      return { docs: docsCache };
    },
    'GET /api/dimsum': async () => {
      if (opts.offline) throw Object.assign(new Error('Dim sum pictures need the internet.'), { status: 503 });
      return dimsum.pick();
    },
    ...cloudRoutes(),
    ...toolsEngine.routes({ mode, dataDir, opts, store, identity: () => activeIdentity(), config, meta: META }),
    ...extensionRoutes(),
    'GET /api/runs': async () => ({ history: store.get('history') || [], active: [...runs.values()].filter((x) => x.run.status === 'running').map((x) => x.meta) }),
  };

  const LOCK_FREE = new Set(['GET /api/clouds', 'POST /api/clouds/use', 'POST /api/clouds/install', 'POST /api/azure/login', 'POST /api/azure/login/cancel', 'GET /api/azure/accounts', 'POST /api/azure/target',
    'GET /api/azure/sp', 'POST /api/azure/sp', 'POST /api/azure/sp/create', 'POST /api/azure/sp/forget', 'POST /api/gcp/login', 'POST /api/gcp/login/code', 'POST /api/gcp/login/cancel', 'GET /api/gcp/projects', 'POST /api/gcp/target',
    'GET /api/state', 'GET /api/dimsum', 'GET /api/changelog', 'GET /api/docs', 'GET /api/updates', 'POST /api/deps/install', 'GET /api/aws/profiles', 'POST /api/aws/use', 'POST /api/aws/sso', 'POST /api/aws/sso-login', 'POST /api/aws/keys', 'POST /api/aws/assume-role', 'GET /api/aws/identity', 'POST /api/launch-code']);

  for (const k of toolsEngine.LOCK_FREE) LOCK_FREE.add(k);
  LOCK_FREE.add('POST /api/settings-source'); LOCK_FREE.add('GET /api/local-data');

  async function api(req, res, who) {
    const url = new URL(req.url, 'http://x');
    const routeKey = `${req.method} ${url.pathname}`;
    const runMatch = /^\/api\/runs\/([a-f0-9]+)(\/stop|\/items)?$/.exec(url.pathname);
    try {
      if (!LOCK_FREE.has(routeKey)) {
        const id = await activeIdentity();
        if (!id.signedIn) return send(res, 423, { error: cloud() === 'aws' ? 'Locked until an AWS account is signed in on the AWS CLI.' : `Locked until you sign in to ${clouds.CLOUDS[cloud()].label} and pick a ${clouds.CLOUDS[cloud()].target}.`, locked: true });
      }
      if (runMatch) {
        const entry = runs.get(runMatch[1]);
        if (runMatch[2] === '/stop' && req.method === 'POST') { if (entry) entry.run.stop(); return send(res, 200, { ok: !!entry }); }
        if (entry) return send(res, 200, Object.assign({}, entry.meta, { status: entry.run.status, items: entry.run.tracker.list(), counts: entry.run.tracker.counts(), log: entry.run.lines.slice(-500) }));
        const f = path.join(dataDir, 'configs', `${runMatch[1]}.result.json`);
        if (fs.existsSync(f)) return send(res, 200, JSON.parse(fs.readFileSync(f, 'utf8')));
        return send(res, 404, { error: 'No such run.' });
      }
      const handler = routes[routeKey];
      if (!handler) return send(res, 404, { error: 'Not found' });
      const body = req.method === 'GET' ? {} : await readBody(req);
      return send(res, 200, await handler(body, req, who));
    } catch (e) {
      return send(res, e.status || 400, { error: e.message, errors: e.errors, consent: e.consent, needsReplace: e.needsReplace, current: e.current, incoming: e.incoming });
    }
  }

  function serveStatic(req, res) {
    const url = new URL(req.url, 'http://x');
    let p = decodeURIComponent(url.pathname);
    if (p === '/' || !path.extname(p)) p = '/index.html';
    const file = p === '/filtermatch.js' ? FILTERMATCH_JS : path.normalize(path.join(UI_DIR, p));
    if (file !== FILTERMATCH_JS && !file.startsWith(UI_DIR)) { res.writeHead(403); return res.end(); }
    fs.readFile(file, (err, data) => {
      if (err) { res.writeHead(404); return res.end('Not found'); }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
      res.end(data);
    });
  }

  const secHeaders = {
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'",
  };

  const server = http.createServer(async (req, res) => {
    for (const [k, v] of Object.entries(secHeaders)) res.setHeader(k, v);
    const url = new URL(req.url, 'http://x');
    if (url.pathname === '/healthz') return send(res, 200, { ok: true });
    if (mode === 'web' && url.pathname.startsWith('/api/auth/')) {
      try {
        const body = req.method === 'GET' ? {} : await readBody(req);
        const ip = req.socket.remoteAddress;
        const cookieOpts = (sid) => `sid=${sid}; HttpOnly; SameSite=Strict; Path=/${opts.secureCookies ? '; Secure' : ''}`;
        if (url.pathname === '/api/auth/status') { const s = auth.check(cookies(req).sid); return send(res, 200, { hasOwner: auth.hasOwner(), signedIn: !!s, username: s && s.username, csrf: s && s.csrf }); }
        if (url.pathname === '/api/auth/setup' && req.method === 'POST') { const r = auth.setup(body.username, body.password, body.confirm); return r.ok ? send(res, 200, { ok: true, username: r.username, csrf: r.csrf }, { 'Set-Cookie': cookieOpts(r.sid) }) : send(res, 400, r); }
        if (url.pathname === '/api/auth/login' && req.method === 'POST') { const r = auth.login(body.username, body.password, ip); return r.ok ? send(res, 200, { ok: true, username: r.username, csrf: r.csrf }, { 'Set-Cookie': cookieOpts(r.sid) }) : send(res, 401, r); }
        if (url.pathname === '/api/auth/logout' && req.method === 'POST') { auth.logout(cookies(req).sid); return send(res, 200, { ok: true }, { 'Set-Cookie': 'sid=; Max-Age=0; Path=/' }); }
        return send(res, 404, { error: 'Not found' });
      } catch (e) { return send(res, 400, { error: e.message }); }
    }
    if (url.pathname.startsWith('/api/')) {
      const who = authorize(req);
      if (!who) return send(res, 401, { error: 'Sign in first.' });
      if (url.pathname === '/api/events') {
        res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
        res.write('retry: 2000\n\n');
        clients.add(res);
        req.on('close', () => clients.delete(res));
        return undefined;
      }
      return api(req, res, who);
    }
    return serveStatic(req, res);
  });

  return { server, appToken, store, safety, auth, runs, broadcast, extensions };
}

module.exports = { createServer };
