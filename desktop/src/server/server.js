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
const seefuts = require('../engine/seefuts');
const deps = require('../engine/deps');
const snapshot = require('../engine/snapshot');

const UI_DIR = path.join(__dirname, '..', 'ui');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json', '.woff2': 'font/woff2' };
const META = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'data', 'resource-meta.json'), 'utf8'));
const FILTERMATCH_JS = path.join(__dirname, '..', 'engine', 'filtermatch.js');
const FULL_NUKE_DRY_MS = 60 * 60 * 1000;

function createServer(opts) {
  const mode = opts.mode || 'desktop'; // 'desktop' | 'web'
  const dataDir = opts.dataDir;
  fs.mkdirSync(dataDir, { recursive: true });
  const store = new Store(path.join(dataDir, 'settings.json'));
  const safety = new Safety(store, opts.now);
  const auth = new Auth(store, opts.now);
  const appToken = opts.appToken || crypto.randomBytes(24).toString('hex');
  const env = Object.assign({}, process.env, opts.env || {});
  const clients = new Set();
  const runs = new Map();
  let identityCache = null;

  const bins = () => ({
    awsNuke: opts.awsNukeBin || seefuts.findAwsNuke(env, opts.resourcesDir, dataDir),
    aws: opts.awsBin || seefuts.findAwsCli(env, dataDir),
  });
  const profile = () => store.get('profile') || env.AWS_PROFILE || null;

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

  function currentModel() {
    return store.get('configModel') || config.emptyModel();
  }

  const REAL_KINDS = { real: 'run.real', 'full-nuke': 'run.full-nuke', reset: 'run.reset' };
  const DRY_FOR = { 'full-nuke': 'full-nuke-dry', reset: 'reset-dry' };
  const KINDS = new Set(['dry', 'real', 'full-nuke-dry', 'full-nuke', 'snapshot', 'reset-dry', 'reset']);

  // Builds the aws-nuke config model for a kind of run. Everything that decides what gets deleted lives here.
  async function modelFor(kind, body, id) {
    if (!KINDS.has(kind)) throw Object.assign(new Error('Unknown kind of run.'), { status: 400 });
    const b = bins();
    if (kind === 'dry' || kind === 'real') {
      const model = currentModel();
      if (!model.accounts || !model.accounts[id.accountId]) throw Object.assign(new Error(`The config has no entry for account ${id.accountId}, the one you are signed in to.`), { status: 400 });
      return model;
    }
    const regions = await CLI.enabledRegions(b.aws, profile(), env);
    const blocklist = currentModel().blocklist;
    if (kind.startsWith('full-nuke')) return fullNukeModel({ accountId: id.accountId, identity: id, enabledRegions: regions, blocklist });
    if (kind === 'snapshot') return snapshot.scanModel({ accountId: id.accountId, enabledRegions: regions, blocklist });
    const prof = (store.get('snapshots') || []).find((x) => x.id === body.profileId);
    if (!prof) throw Object.assign(new Error('That account state profile no longer exists.'), { status: 404 });
    return snapshot.resetModel({ profile: prof, identity: id, enabledRegions: regions, blocklist });
  }

  async function startRun(body, who) {
    const id = await identity(true);
    if (!id.signedIn) throw Object.assign(new Error('Sign in to AWS first.'), { status: 423 });
    const b = bins();
    if (!b.awsNuke) throw Object.assign(new Error('aws-nuke is not installed yet.'), { status: 409 });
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
    const r = new Run({ bin: b.awsNuke, configPath: cfgPath, real, profile: profile(), include: body.include || [], exclude: body.exclude || [], env: opts.runEnv || {},
      quiet: ro.quiet, maxWaitRetries: ro.maxWaitRetries || undefined, promptDelay: ro.promptDelay, waitOnDependencies: ro.waitOnDependencies, logLevel: ro.logLevel !== 'info' ? ro.logLevel : undefined,
      parallelQueries: ro.parallelQueries !== 16 ? ro.parallelQueries : undefined, runSleepDelay: ro.runSleepDelay !== 5 ? ro.runSleepDelay : undefined,
      filterGroups: ownConfig && ro.filterGroups, noAliasCheck: ownConfig && (model.bypassAliasCheckAccounts || []).map(String).includes(String(id.accountId)) });
    const meta = { id: r.id, kind, real, accountId: id.accountId, startedBy: who.username, startedAt: Date.now(), subject, configPath: cfgPath, profileId: body.profileId, profileName: body.name };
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

  const routes = {
    'GET /api/state': async () => {
      const b = bins();
      const id = await identity();
      return {
        mode,
        version: opts.version || '0.0.0',
        seeFuts: { awsCli: !!b.aws, awsNuke: !!b.awsNuke },
        locked: !id.signedIn,
        identity: id.signedIn ? { accountId: id.accountId, arn: id.arn, profile: id.profile } : null,
        launchCodeSet: safety.hasLaunchCode(),
        lock: safety.lockState(),
        lastFullNukeDry: store.get('lastFullNukeDry') || null,
      };
    },
    'POST /api/seefuts/install': async (body) => {
      const what = body.what;
      const onProgress = (p) => {
        const percent = p.step === 'done' ? 100 : p.total ? Math.round((90 * p.got) / p.total) : p.step === 'install' ? 92 : undefined;
        const message = p.step === 'download' ? (p.total ? `Downloading ${Math.round(p.got / 1048576)} of ${Math.round(p.total / 1048576)} MB` : 'Downloading…') : p.step === 'install' ? 'Checking and installing…' : p.step === 'done' ? 'Installed.' : undefined;
        broadcast('seefut', { what, step: p.step, percent, message });
      };
      if (what === 'aws-cli') return { path: await seefuts.installAwsCli({ dataDir, onProgress }) };
      if (what === 'aws-nuke') return { path: await seefuts.installAwsNuke({ dataDir, onProgress }) };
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
      const errors = config.validate(body.model, META);
      if (errors.length) return { ok: false, errors };
      body.model.runOptions = config.runOptions(body.model);
      store.set('configModel', body.model);
      return { ok: true, yaml: config.build(body.model, META) };
    },
    'POST /api/config/preview': async (body) => {
      const errors = config.validate(body.model, META);
      return errors.length ? { ok: false, errors } : { ok: true, yaml: config.build(body.model, META), hash: config.hash(config.build(body.model, META)) };
    },
    'GET /api/config/meta': async () => ({ settings: META.settings, alternatives: META.alternatives, filterTypes: config.FILTER_TYPES, runDefaults: config.RUN_DEFAULTS }),
    'POST /api/config/import': async (body) => {
      if (typeof body.yaml !== 'string' || body.yaml.length > 512 * 1024) throw Object.assign(new Error('Paste an aws-nuke config of up to 512 KB.'), { status: 400 });
      let model;
      try { model = config.fromYaml(body.yaml); } catch (e) { return { ok: false, errors: [e.message] }; }
      model.runOptions = config.runOptions(currentModel());
      return { ok: true, model, errors: config.validate(model, META) };
    },
    'GET /api/resource-types': async () => {
      // The installed aws-nuke is the source of truth; the bundled catalog fills in when it is missing or older.
      const b = bins();
      let installed = [];
      if (b.awsNuke) {
        const r = await runCmd(b.awsNuke, ['resource-types'], { env: opts.runEnv || {} }).catch(() => ({ stdout: '' }));
        installed = r.stdout.split(/\r?\n/).map((s) => s.trim()).filter((t) => /^[A-Za-z0-9:]+$/.test(t));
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
        const id = await identity();
        if (!id.signedIn) throw Object.assign(new Error('Sign in to AWS first.'), { status: 423 });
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
    'GET /api/runs': async () => ({ history: store.get('history') || [], active: [...runs.values()].filter((x) => x.run.status === 'running').map((x) => x.meta) }),
  };

  const LOCK_FREE = new Set(['GET /api/state', 'POST /api/seefuts/install', 'GET /api/aws/profiles', 'POST /api/aws/use', 'POST /api/aws/sso', 'POST /api/aws/sso-login', 'POST /api/aws/keys', 'POST /api/aws/assume-role', 'GET /api/aws/identity', 'POST /api/launch-code']);

  async function api(req, res, who) {
    const url = new URL(req.url, 'http://x');
    const routeKey = `${req.method} ${url.pathname}`;
    const runMatch = /^\/api\/runs\/([a-f0-9]+)(\/stop|\/items)?$/.exec(url.pathname);
    try {
      if (!LOCK_FREE.has(routeKey)) {
        const id = await identity();
        if (!id.signedIn) return send(res, 423, { error: 'Locked until an AWS account is signed in on the AWS CLI.', locked: true });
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
      return send(res, e.status || 400, { error: e.message, errors: e.errors });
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

  return { server, appToken, store, safety, auth, runs, broadcast };
}

module.exports = { createServer };
