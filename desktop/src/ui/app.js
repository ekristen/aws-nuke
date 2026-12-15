'use strict';
// Material AWS Nuke: the single-page app shared by the desktop app and the web versions.
(function () {
  const { h, ic, api, connect, on, toast, time, ago } = window.UI;
  const root = document.getElementById('app');
  window.addEventListener('unhandledrejection', (e) => console.error('Unhandled:', e.reason && (e.reason.stack || e.reason.message || e.reason)));
  const S = { state: null, route: 'home', model: null, types: null, run: null, lastResult: null, battle: null, prefs: JSON.parse(localStorage.getItem('prefs') || '{}') };

  const NAV = [
    ['home', 'home', 'Home'], ['signin', 'key', 'AWS sign-in'], ['config', 'doc', 'Config studio'], ['types', 'grid', 'Resource types'],
    ['run', 'play', 'Run'], ['results', 'list', 'Results'], ['history', 'clock', 'History'], ['fullnuke', 'bolt', 'Full nuke'], ['states', 'camera', 'Account states'],
    ['servers', 'server', 'Servers'], ['deps', 'box', 'Dependencies'], ['settings', 'gear', 'Settings'],
  ];
  const REGIONS = ['global', 'us-east-1', 'us-east-2', 'us-west-1', 'us-west-2', 'ca-central-1', 'eu-west-1', 'eu-west-2', 'eu-central-1', 'eu-north-1', 'ap-southeast-1', 'ap-southeast-2', 'ap-northeast-1', 'ap-south-1', 'sa-east-1'];

  // ---------- Preferences ----------
  function applyPrefs() {
    const p = S.prefs;
    const r = document.documentElement;
    r.classList.toggle('light', p.theme === 'light');
    r.classList.toggle('compact', p.density === 'compact');
    r.classList.toggle('calm-motion', !!p.reduceMotion);
    if (p.accent) { r.style.setProperty('--acc', p.accent); r.style.setProperty('--glow', p.accent + '88'); r.style.setProperty('--acc-c', p.accent + '38'); }
    if (p.glow) r.style.setProperty('--tox', p.glow);
  }
  const savePrefs = () => { localStorage.setItem('prefs', JSON.stringify(S.prefs)); applyPrefs(); };
  applyPrefs();

  // ---------- Shell ----------
  function shell(title, sub, body) {
    const id = S.state && S.state.identity;
    const rail = h('nav.rail', { 'aria-label': 'Main' },
      h('div.brand', h('div.logo', ic('bolt', 18)), h('span', 'Material AWS Nuke')),
      NAV.map(([r, i, label]) => h('button.nav' + (S.route === r ? '.on' : '') + (r === 'fullnuke' ? '.danger' : ''), { onclick: () => go(r), 'aria-current': S.route === r ? 'page' : null }, ic(i, 21), h('span', label))),
      h('div.foot', `v${S.state ? S.state.version : ''}`, window.UI.desktop ? '' : h('div', h('button.btn.text.small', { onclick: signOut }, ic('out', 16), 'Sign out'))));
    const top = h('header.top', h('div.grow', h('h1', title), sub ? h('div.sub', sub) : null),
      id ? h('div.acct', { title: id.arn }, ic('shield', 16), `${id.profile || 'default'} · ${id.accountId}`) : null);
    root.replaceChildren(rail, h('main', top, h('div.content', { id: 'content' }, body)));
  }
  const card = (title, ...kids) => h('section.card', title ? h('h2', title) : null, ...kids);
  const btn = (label, onclick, kind = '', icon) => h('button.btn' + (kind ? '.' + kind.split(' ').join('.') : ''), { onclick }, icon ? ic(icon, 18) : null, label);
  const field = (label, input) => h('label.field', label, input);
  const pill = (text, tone = '') => h('span.pill' + (tone ? '.' + tone : ''), text);

  // While a real run is going, the battlefield is locked in place so nobody wanders off by accident.
  // The emergency stop on the battlefield always works.
  const runRoute = (kind) => (kind.startsWith('full-nuke') ? 'fullnuke' : ['snapshot', 'reset-dry', 'reset'].includes(kind) ? 'states' : 'run');
  const locked = () => !!(S.run && S.run.real && S.run.status === 'running');
  async function emergencyStop() {
    if (!S.run) return;
    await api('POST', `/api/runs/${S.run.meta.id}/stop`, {});
    toast('Emergency stop sent. aws-nuke is stopping.');
  }
  function syncLock() {
    const on = locked();
    document.body.classList.toggle('battle-lock', on);
    let bar = document.getElementById('lockbar');
    if (on && !bar) {
      bar = h('div#lockbar', { role: 'status' }, ic('lock', 18), h('b', 'Locked to the battlefield'), h('span', 'until this real run ends'), h('span.grow'), btn('Emergency stop', emergencyStop, 'danger small', 'x'));
      document.body.append(bar);
    } else if (!on && bar) bar.remove();
  }
  window.addEventListener('beforeunload', (e) => { if (locked()) { e.preventDefault(); e.returnValue = ''; } });

  async function go(route) {
    if (locked() && route !== runRoute(S.run.meta.kind)) {
      toast('A real run is in progress, so you stay on the battlefield. Use Emergency stop to halt it.');
      const bar = document.getElementById('lockbar');
      if (bar) { bar.classList.remove('nudge'); void bar.offsetWidth; bar.classList.add('nudge'); }
      if (S.route === runRoute(S.run.meta.kind)) return;
      route = runRoute(S.run.meta.kind);
    }
    S.route = route;
    if (S.battle && route !== 'run' && route !== 'fullnuke') { /* keep the battle running in the background */ }
    try { await (VIEWS[route] || VIEWS.home)(); } catch (e) { console.error(e); if (e.status === 423) return boot(); toast(e.message); }
    const c = document.getElementById('content');
    if (c) c.scrollTop = 0;
  }

  async function refreshState() { S.state = await api('GET', '/api/state'); return S.state; }

  // ---------- Web sign-up / sign-in ----------
  async function webGate() {
    const st = await api('GET', '/api/auth/status');
    if (st.signedIn) { window.UI.setCsrf(st.csrf); return true; }
    const err = h('div.err-text', { role: 'alert' });
    const user = h('input', { autocomplete: 'username', required: true });
    const pass = h('input', { type: 'password', autocomplete: st.hasOwner ? 'current-password' : 'new-password', required: true });
    const confirm = h('input', { type: 'password', autocomplete: 'new-password', required: true });
    const first = !st.hasOwner;
    return new Promise((resolve) => {
      const submit = async (e) => {
        e.preventDefault();
        err.textContent = '';
        if (first && pass.value !== confirm.value) { err.textContent = 'The two passwords do not match.'; return; }
        try {
          const r = await api('POST', first ? '/api/auth/setup' : '/api/auth/login', first ? { username: user.value, password: pass.value, confirm: confirm.value } : { username: user.value, password: pass.value });
          window.UI.setCsrf(r.csrf);
          S.justCreatedOwner = first;
          resolve(true);
        } catch (x) { err.textContent = x.message; }
      };
      root.replaceChildren(h('div.lock', h('form.card.panel', { onsubmit: submit, style: { maxWidth: '560px' } },
        h('div.shield', ic('lock', 48)),
        h('h1', { style: { margin: '0 0 6px', fontSize: '34px' } }, first ? 'Create the owner account' : 'Sign in'),
        h('p.muted', first ? 'You are the first person here, so you become the owner. Sign-up closes as soon as this account exists.' : 'Sign in to this Material AWS Nuke server.'),
        h('div.stack', field('User name', user), field(first ? 'Password (at least 12 characters)' : 'Password', pass), first ? field('Confirm password', confirm) : null, err,
          h('button.btn', { type: 'submit' }, first ? 'Create account' : 'Sign in')))));
      user.focus();
    });
  }
  async function signOut() { await api('POST', '/api/auth/logout', {}); location.reload(); }

  // ---------- Lock screen: the app stays locked until the AWS CLI has a signed-in account ----------
  async function lockScreen() {
    const st = S.state;
    const steps = [
      ['AWS CLI', st.seeFuts.awsCli],
      ['aws-nuke', st.seeFuts.awsNuke],
      ['Signed in to AWS', !!st.identity],
    ];
    const nowIdx = steps.findIndex((s) => !s[1]);
    const stepper = h('div.steps', steps.map(([n, ok], i) => h('span' + (ok ? '.done' : i === nowIdx ? '.now' : ''), ok ? ic('check', 16) : ic('lock', 16), n)));
    let body;
    if (!st.seeFuts.awsCli) body = installPanel('aws-cli', 'The AWS CLI is not installed', 'Material AWS Nuke reads your AWS sign-in from the AWS CLI. Install it now; the official installer from AWS is downloaded and set up for you.');
    else if (!st.seeFuts.awsNuke) body = installPanel('aws-nuke', 'aws-nuke is not installed', 'The aws-nuke release for your system is downloaded from GitHub and checked against its published checksums.');
    else body = await signInPanel(true);
    root.replaceChildren(h('div.lock', h('div.panel.stack',
      h('div.card', h('div.shield', ic('lock', 48)), h('h1', { style: { margin: '0 0 6px', fontSize: '36px', fontWeight: 800 } }, 'Locked until AWS is signed in'),
        h('p.muted', 'Nothing can run until the AWS CLI on this machine is signed in to an account. Follow the steps below.'), stepper),
      body)));
  }

  function installPanel(what, title, text) {
    const bar = h('i', { style: { width: '0%' } });
    const msg = h('div.muted', 'Ready to install.');
    const b = btn('Install now', async () => {
      b.disabled = true;
      const off = on('seefut', (p) => { if (p.what !== what) return; if (p.percent != null) bar.style.width = `${p.percent}%`; if (p.message) msg.textContent = p.message; });
      try { await api('POST', '/api/seefuts/install', { what }); toast('Installed.'); off(); await boot(); }
      catch (e) { off(); msg.textContent = e.message; b.disabled = false; }
    }, '', 'down');
    return card(title, h('p', text), h('div.bar', bar), msg, h('div', { style: { marginTop: '14px' } }, b));
  }

  async function signInPanel(locked) {
    let profiles = [];
    try { profiles = (await api('GET', '/api/aws/profiles')).profiles; } catch { /* none yet */ }
    const out = h('div.stack');
    const tabs = [['sso', 'IAM Identity Center (SSO)'], ['profile', 'Use an existing profile'], ['keys', 'Access keys'], ['role', 'Assume a role']];
    let tab = profiles.length ? 'profile' : 'sso';
    const pane = h('div');
    const err = h('div.err-text', { role: 'alert' });
    const done = async () => { identityToast(await api('GET', '/api/aws/identity')); await boot(); };
    const draw = () => {
      chips.replaceChildren(...tabs.map(([k, l]) => h('button.chip' + (k === tab ? '.on' : ''), { onclick: () => { tab = k; draw(); } }, l)));
      err.textContent = '';
      pane.replaceChildren(panes[tab]());
    };
    const inp = (attrs) => h('input', Object.assign({ autocomplete: 'off', spellcheck: 'false' }, attrs));
    const regionPick = (v) => window.UI.pick(REGIONS.filter((r) => r !== 'global'), v, () => {}, 'Region');
    const panes = {
      profile: () => {
        if (!profiles.length) return h('p.muted', 'No profiles were found in your AWS CLI config yet. Use one of the other ways to sign in.');
        return h('div.stack', h('div.chips', profiles.map((p) => h('button.chip', { onclick: async () => {
          try { const id = await api('POST', '/api/aws/use', { profile: p }); if (!id.signedIn) { err.textContent = `${p} is not signed in. ${id.error || ''} If it uses SSO, sign in with the SSO tab.`; return; } done(); } catch (e) { err.textContent = e.message; }
        } }, p))));
      },
      sso: () => {
        const f = { profile: inp({ value: 'material-nuke' }), startUrl: inp({ placeholder: 'https://your-org.awsapps.com/start' }), ssoRegion: regionPick('us-east-1'), accountId: inp({ placeholder: '12-digit account ID', inputmode: 'numeric' }), roleName: inp({ placeholder: 'AdministratorAccess' }), region: regionPick('us-east-1') };
        const device = h('div');
        return h('div.stack',
          h('div.row', field('Profile name', f.profile), field('Start URL', f.startUrl)),
          h('div.row', field('SSO region', f.ssoRegion), field('Account ID', f.accountId)),
          h('div.row', field('Role name', f.roleName), field('Default region', f.region)),
          h('div', btn('Save and sign in', async () => {
            const body = Object.fromEntries(Object.entries(f).map(([k, v]) => [k, v.value.trim()]));
            try {
              await api('POST', '/api/aws/sso', body);
              const off = on('sso', async (s) => {
                device.replaceChildren(card('Approve this sign-in',
                  s.code ? h('div.devicecode', s.code) : h('div.muted', 'Waiting for AWS…'),
                  s.url ? h('p', 'Open ', h('a', { href: s.url, target: '_blank', rel: 'noopener noreferrer' }, s.url), ' on any device, check the code matches, and approve.') : null,
                  s.done ? h('div' + (s.ok ? '.ok-text' : '.err-text'), s.ok ? 'Signed in.' : 'The sign-in did not finish. Try again.') : null));
                if (s.done) { off(); if (s.ok) done(); }
              });
              await api('POST', '/api/aws/sso-login', { profile: body.profile });
            } catch (e) { err.textContent = e.message; }
          }, '', 'key')), device);
      },
      keys: () => {
        const f = { profile: inp({ value: 'material-nuke' }), accessKeyId: inp({ placeholder: 'Access key ID' }), secretAccessKey: inp({ type: 'password', placeholder: 'Secret access key' }), sessionToken: inp({ type: 'password', placeholder: 'Optional' }), region: regionPick('us-east-1') };
        return h('div.stack',
          h('div.notice', ic('shield', 20), h('div', 'Keys are written only to your AWS CLI credentials file on this machine. They are never shown again, logged or sent anywhere else. Short-lived SSO sign-in is safer when you have it.')),
          h('div.row', field('Profile name', f.profile), field('Access key ID', f.accessKeyId)),
          h('div.row', field('Secret access key', f.secretAccessKey), field('Session token', f.sessionToken)),
          field('Default region', f.region),
          h('div', btn('Save and check', async () => {
            const body = Object.fromEntries(Object.entries(f).map(([k, v]) => [k, v.value.trim()]));
            f.secretAccessKey.value = ''; f.sessionToken.value = '';
            try { const id = await api('POST', '/api/aws/keys', body); if (!id.signedIn) err.textContent = `AWS did not accept these keys. ${id.error || ''}`; else done(); } catch (e) { err.textContent = e.message; }
          }, '', 'key')));
      },
      role: () => {
        const f = { profile: inp({ value: 'material-nuke-role' }), roleArn: inp({ placeholder: 'arn:aws:iam::123456789012:role/Name' }), sourceProfile: profiles.length ? window.UI.pick(profiles, profiles[0], () => {}, 'Source profile') : inp({ value: 'default' }), externalId: inp({ placeholder: 'Optional' }), region: regionPick('us-east-1') };
        return h('div.stack',
          h('div.row', field('Profile name', f.profile), field('Role ARN', f.roleArn)),
          h('div.row', field('Source profile', f.sourceProfile), field('External ID', f.externalId)),
          field('Default region', f.region),
          h('div', btn('Save and check', async () => {
            const body = Object.fromEntries(Object.entries(f).map(([k, v]) => [k, v.value.trim()]));
            try { const id = await api('POST', '/api/aws/assume-role', body); if (!id.signedIn) err.textContent = `The role could not be assumed. ${id.error || ''}`; else done(); } catch (e) { err.textContent = e.message; }
          }, '', 'key')));
      },
    };
    const chips = h('div.chips');
    draw();
    out.append(card(locked ? 'Sign in to AWS' : 'Switch AWS account', h('p.muted', 'Pick how you sign in. You type your own details here; they go straight into the AWS CLI on this machine.'), chips, h('div', { style: { marginTop: '18px' } }, pane), err));
    return out;
  }
  function identityToast(id) { if (id && id.signedIn) toast(`Signed in to ${id.accountId}`); }

  // ---------- Runs ----------
  async function startRun(kind, extra = {}) {
    const r = await api('POST', '/api/runs', Object.assign({ kind }, extra));
    S.run = { meta: r, items: new Map(), real: r.real, status: 'running', log: [] };
    if (r.real) {
      let dependsOn = {};
      S.battle = new window.Battle(dependsOn);
      S.battle.lazyDeps = true;
    } else S.battle = null;
    await go(runRoute(kind));
    syncLock();
  }

  const depCache = {};
  on('run-event', async ({ runId, ev }) => {
    if (!S.run || S.run.meta.id !== runId) return;
    if (ev.kind === 'item') S.run.items.set(`${ev.region}|${ev.type}|${ev.id}`, ev);
    if (S.battle) {
      if (ev.kind === 'item' && !(ev.type in depCache)) {
        depCache[ev.type] = [];
        api('GET', `/api/deps?types=${encodeURIComponent(ev.type)}`).then((d) => { Object.assign(depCache, d.dependsOn); S.battle.dependsOn = depCache; S.battle.scheduleLayout(); }).catch(() => {});
        S.battle.dependsOn = depCache;
      }
      S.battle.event(ev);
    }
    liveTable();
  });
  on('dependency-pass', (d) => { if (S.battle && S.run && d.runId === S.run.meta.id) S.battle.dependencyPass(d); });
  on('run-done', (rec) => {
    if (!S.run || S.run.meta.id !== rec.runId) return;
    S.run.status = 'done';
    S.run.done = rec;
    syncLock();
    if (S.battle) S.battle.done(rec);
    toast(rec.code === 0 ? 'Run finished.' : 'Run finished with blocked resources.');
    if (rec.kind === 'snapshot' || rec.kind === 'reset-dry') { if (S.route === 'states') VIEWS.states(); return liveTable(); }
    if (S.route === 'run' || S.route === 'fullnuke' || S.route === 'states') { const c = document.getElementById('run-status'); if (c) c.replaceWith(runStatus()); }
    liveTable();
  });

  function runStatus() {
    const r = S.run;
    if (!r) return h('div#run-status');
    const items = [...r.items.values()];
    const count = (st) => items.filter((i) => i.state === st).length;
    const done = r.status === 'done';
    return h('div#run-status.card' + (r.real && !done ? '.hot' : ''),
      h('h2', r.real ? (done ? 'Real run finished' : 'Real run in progress') : (done ? 'Dry run finished' : 'Dry run in progress')),
      h('div.row', { style: { gap: '18px' } },
        h('div.stat', h('b', String(items.length)), h('span.muted', 'resources seen')),
        h('div.stat', h('b', String(r.real ? count('removed') : count('would-remove'))), h('span.muted', r.real ? 'removed' : 'would be removed')),
        h('div.stat', h('b', String(count('filtered'))), h('span.muted', 'kept by filters')),
        h('div.stat', h('b', String(count('failed'))), h('span.muted', 'blocked'))),
      done ? h('div.row', { style: { marginTop: '14px' } }, h('div', btn('Open results', () => go('results'), 'tonal', 'list'))) : h('div', { style: { marginTop: '14px' } }, (r.real ? btn('Emergency stop', emergencyStop, 'danger huge', 'x') : btn('Stop', emergencyStop, 'outline', 'x'))));
  }

  let tableTimer;
  function liveTable() {
    clearTimeout(tableTimer);
    tableTimer = setTimeout(() => {
      const st = document.getElementById('run-status');
      if (st) st.replaceWith(runStatus());
      const t = document.getElementById('live-items');
      if (t && S.run) t.replaceWith(itemsTable([...S.run.items.values()], 'live-items'));
    }, 120);
  }

  function itemsTable(items, id, filter = '') {
    const f = filter.toLowerCase();
    const rows = items.filter((i) => !f || `${i.type} ${i.id} ${i.region} ${i.state}`.toLowerCase().includes(f)).slice(0, 2000);
    const tone = { removed: 'ok', 'would-remove': 'acc', filtered: 'warn', failed: 'err', removing: 'warn', waiting: '' };
    return h('div' + (id ? '#' + id : ''), { style: { overflow: 'auto', maxHeight: '520px' } }, h('table',
      h('thead', h('tr', h('th', 'Region'), h('th', 'Type'), h('th', 'Resource'), h('th', 'State'), h('th', 'Details'))),
      h('tbody', rows.map((i) => h('tr', h('td', i.region), h('td', i.type), h('td.mono', i.id), h('td', pill(i.state, tone[i.state])), h('td.muted', i.reason || Object.entries(i.props || {}).slice(0, 3).map(([k, v]) => `${k}: ${v}`).join(', ')))))));
  }

  async function confirmAndRun(kind, action, level, title, lines, extra, confirmExtra) {
    const r = await window.Games.play({ level, title, lines, verify: (proof) => api('POST', '/api/confirm', Object.assign({ action, proof }, confirmExtra || {})).catch((e) => ({ ok: false, error: e.message })) });
    if (!r) return toast('Cancelled. Nothing was deleted.');
    try { await startRun(kind, Object.assign({ token: r.token }, extra || {})); } catch (e) { toast(e.message); }
  }

  // ---------- Views ----------
  const VIEWS = {
    async home() {
      await refreshState();
      let hist = [];
      try { hist = (await api('GET', '/api/runs')).history; } catch { /* ignore */ }
      const last = hist[0];
      shell('Mission control', 'Plan, dry run, confirm, then watch every deletion live.', [
        h('div.row',
          card('Account', h('div.big', { style: { fontSize: '30px', wordBreak: 'break-all' } }, S.state.identity.accountId), h('div.muted.mono', S.state.identity.arn), h('div', { style: { marginTop: '14px' } }, btn('Switch account', () => go('signin'), 'outline', 'key'))),
          card('Last run', last ? [h('div.big', last.real ? 'Real run' : 'Dry run'), h('div.muted', `${time(last.finishedAt)} · ${last.counts ? Object.entries(last.counts).map(([k, v]) => `${v} ${k}`).join(', ') : ''}`)] : h('p.muted', 'No runs yet. Start with a dry run; it never deletes anything.'), h('div', { style: { marginTop: '14px' } }, btn('Go to Run', () => go('run'), '', 'play'))),
          card('Safety', h('div.stack',
            h('div', (S.state.lock && S.state.lock.lockedUntil) ? pill('Full nuke locked for now', 'err') : pill('Blocklist on, always', 'ok')),
            h('div', S.state.launchCodeSet ? pill('Launch code set', 'ok') : pill('No launch code yet', 'warn')),
            h('div.muted', 'Real runs need two keys and the arm slider. Full nuke needs your launch code.')))),
        card('How a run works', h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(200px,1fr))', gap: '20px' } },
          h('div.stack', { style: { alignItems: 'flex-start' } }, pill('1', 'acc'), h('b', 'Build the config'), h('span.muted', 'Regions, a blocklist of accounts never to touch, filters for what to keep.')),
          h('div.stack', { style: { alignItems: 'flex-start' } }, pill('2', 'acc'), h('b', 'Dry run'), h('span.muted', 'aws-nuke lists what it would delete. Nothing changes.')),
          h('div.stack', { style: { alignItems: 'flex-start' } }, pill('3', 'acc'), h('b', 'Confirm'), h('span.muted', 'A minigame that matches the danger. Bigger runs, harder games.')),
          h('div.stack', { style: { alignItems: 'flex-start' } }, pill('4', 'acc'), h('b', 'Watch'), h('span.muted', 'Real runs play out on the battlefield, one unit per real resource.')))),
      ]);
    },

    async signin() {
      await refreshState();
      shell('AWS sign-in', 'The app reads your sign-in from the AWS CLI on this machine.', [
        card('Signed in', h('div.mono', S.state.identity.arn), h('div.muted', `Profile ${S.state.identity.profile || 'default'}`)),
        await signInPanel(false),
      ]);
    },

    async config() {
      await window.Studio.render({ S, shell, card, btn, field, lastScanItems });
    },

    async types() {
      if (!S.model) S.model = (await api('GET', '/api/config')).model;
      if (!S.types) S.types = await api('GET', '/api/resource-types');
      const m = S.model;
      m.resourceTypes = m.resourceTypes || { includes: [], excludes: [] };
      const q = h('input', { placeholder: 'Search resource types or services', type: 'search' });
      const svcOf = (t) => (S.types.services || {})[t] || 'other';
      const svcs = [...new Set(S.types.types.map(svcOf))].sort();
      let svc = '';
      const svcPick = window.UI.pick([['', `All ${svcs.length} services`], ...svcs.map((x) => [x, x.toUpperCase()])], '', (v) => { svc = v; draw(); }, 'Service');
      const list = h('div');
      const draw = () => {
        const f = q.value.toLowerCase();
        const all = S.types.types.filter((t) => (!svc || svcOf(t) === svc) && (t.toLowerCase().includes(f) || svcOf(t).includes(f)));
        const rows = all.slice(0, 400);
        list.replaceChildren(
          all.length > rows.length ? h('p.muted.small', `Showing the first ${rows.length} of ${all.length}. Search or pick a service to narrow it down.`) : null,
          h('table', h('thead', h('tr', h('th', 'Type'), h('th', 'Service'), h('th', 'Delete first'), h('th', 'Only these'), h('th', 'Skip'))),
          h('tbody', rows.map((t) => {
            const inc = m.resourceTypes.includes.includes(t); const exc = m.resourceTypes.excludes.includes(t);
            const toggle = (k) => { const arr = m.resourceTypes[k]; const i = arr.indexOf(t); if (i >= 0) arr.splice(i, 1); else arr.push(t); draw(); };
            return h('tr', h('td.mono', t), h('td', h('span.pill', svcOf(t).toUpperCase())), h('td.muted', (S.types.dependsOn[t] || []).join(', ')),
              h('td', window.UI.toggle(null, inc, () => toggle('includes'))),
              h('td', window.UI.toggle(null, exc, () => toggle('excludes'))));
          }))));
      };
      q.addEventListener('input', draw);
      const stat = (n, label) => h('div.bigcount', h('b', String(n)), h('span.muted', label));
      shell('Resource types', `Every type aws-nuke can delete, ${S.types.types.length} in all. “Delete first” shows what aws-nuke removes before each type.`, [
        card(null, h('div.row.tight', { style: { gap: '28px' } }, stat(S.types.types.length, 'types'), stat(svcs.length, 'services'), stat((S.types.cloudControl || []).length, 'Cloud Control'), stat(S.types.installed || 0, 'reported by the installed aws-nuke'))),
        card(null, h('div.row', { style: { alignItems: 'end' } }, field('Search', q), field('Service', svcPick), h('div', { style: { flex: '0 0 auto', minWidth: 0 } }, btn('Save choices', async () => { const r = await api('PUT', '/api/config', { model: m }); toast(r.ok ? 'Saved.' : r.errors.join(' ')); }, 'tonal'))),
          h('p.muted', `Only: ${m.resourceTypes.includes.length || 'all types'} · Skipped: ${m.resourceTypes.excludes.length}`), list),
      ]);
      draw();
    },

    async run() {
      await refreshState();
      const r = S.run;
      const live = r && !r.meta.kind.startsWith('full-nuke');
      const realLive = live && S.battle;
      shell('Run', 'Dry runs list what would go. Real runs delete it, and play out on the battlefield.', [
        realLive ? S.battle.el : null,
        live ? runStatus() : null,
        h('div.row',
          card('Dry run', h('p.muted', 'Safe. aws-nuke scans your account and lists what the config would delete. Dry runs never show the battlefield.'), btn('Start dry run', () => startRun('dry').catch((e) => toast(e.message)), '', 'play')),
          card('Real run', h('p.muted', 'Deletes everything the dry run listed, except what your filters keep. Dependents are deleted first automatically, but only if they are already in this run.'),
            btn('Arm real run', () => confirmAndRun('real', 'run.real', 3, 'Start a real run?', [`Account ${S.state.identity.accountId} will lose every resource the dry run listed.`, 'This cannot be undone.']), 'danger', 'alert'))),
        live && !S.battle ? card('Dry run results', h('p.muted', 'This is a dry run, so there is no battlefield. Nothing was or will be deleted.'), itemsTable([...r.items.values()], 'live-items')) : null,
      ]);
      if (live && S.battle) setTimeout(() => S.battle.layout(), 50);
    },

    async results() {
      let items; let meta;
      if (S.run) { items = [...S.run.items.values()]; meta = S.run.meta; } else {
        const hist = (await api('GET', '/api/runs')).history;
        if (hist[0]) { const res = await api('GET', `/api/runs/${hist[0].id}`); items = res.items; meta = hist[0]; }
      }
      const q = h('input', { type: 'search', placeholder: 'Filter by type, id, region or state' });
      const wrap = h('div', itemsTable(items || [], null));
      q.addEventListener('input', () => wrap.replaceChildren(itemsTable(items || [], null, q.value)));
      shell('Results', meta ? `${meta.real ? 'Real run' : 'Dry run'} · ${meta.kind} · ${time(meta.startedAt)}` : 'No runs yet.', [
        card(null, field('Filter', q), h('div', { style: { marginTop: '14px' } }, wrap),
          items ? h('div', { style: { marginTop: '14px' } }, btn('Export CSV', () => {
            const csv = ['region,type,id,state'].concat(items.map((i) => [i.region, i.type, i.id, i.state].map((x) => `"${String(x).replace(/"/g, '""')}"`).join(','))).join('\n');
            const a = h('a', { href: URL.createObjectURL(new Blob([csv], { type: 'text/csv' })), download: 'aws-nuke-results.csv' }); a.click();
          }, 'outline', 'down')) : null),
      ]);
    },

    async history() {
      const hist = (await api('GET', '/api/runs')).history;
      shell('History', 'Every run on this machine, newest first.', [card(null, hist.length ? h('table',
        h('thead', h('tr', h('th', 'Started'), h('th', 'Kind'), h('th', 'Account'), h('th', 'Result'), h('th', 'Counts'))),
        h('tbody', hist.map((x) => h('tr', h('td', time(x.startedAt)), h('td', x.real ? pill(x.kind, 'err') : pill(x.kind, 'acc')), h('td.mono', x.accountId), h('td', x.code === 0 ? pill('ok', 'ok') : pill(`exit ${x.code}`, 'err')), h('td.muted', Object.entries(x.counts || {}).map(([k, v]) => `${v} ${k}`).join(', '))))))
        : h('p.muted', 'No runs yet.'))]);
    },

    async fullnuke() {
      await refreshState();
      const st = S.state;
      const fresh = st.lastFullNukeDry && st.lastFullNukeDry.clean && st.lastFullNukeDry.at > Date.now() - 3600000;
      const r = S.run && S.run.meta.kind.startsWith('full-nuke') ? S.run : null;
      const locked = st.lock && st.lock.lockedUntil > Date.now();
      shell('Full nuke', 'Every region, every resource type. Only what you need to sign in again is kept.', [
        h('div.card.hot', h('h2', 'What stays'), h('div.row',
          h('ul', h('li', 'The role or user you are signed in as, with its policies and keys'), h('li', 'IAM Identity Center (SSO) roles: AWSReservedSSO_*'), h('li', 'OrganizationAccountAccessRole and AWS service-linked roles')),
          h('ul', h('li', 'SAML and OpenID Connect identity providers'), h('li', 'Accounts on your blocklist are refused outright'), h('li', 'Everything else in every enabled region is deleted')))),
        h('div.row',
          card('Step 1: full dry run', h('p.muted', 'Required, and it counts for one hour.'), fresh ? pill(`Clean dry run ${ago(st.lastFullNukeDry.at)}`, 'ok') : pill('Not done yet', 'warn'), h('div', { style: { marginTop: '14px' } }, btn('Run full dry run', () => startRun('full-nuke-dry').catch((e) => toast(e.message)), '', 'play'))),
          card('Step 2: launch code', st.launchCodeSet ? pill('Launch code set', 'ok') : [pill('Not set', 'warn'), h('div', { style: { marginTop: '12px' } }, btn('Set it in Settings', () => go('settings'), 'outline', 'gear'))], locked ? h('p.err-text', `Locked after 5 wrong codes until ${time(st.lock.lockedUntil)}.`) : null),
          card('Step 3: launch', h('p.muted', 'Enter the launch code, press LAUNCH, then 10 seconds to abort.'),
            h('button.btn.danger', { disabled: !(fresh && st.launchCodeSet && !locked), onclick: () => confirmAndRun('full-nuke', 'run.full-nuke', 4, `FULL NUKE ${st.identity.accountId}?`, ['Every resource in every enabled region will be deleted, except sign-in access.', 'This cannot be undone.']) }, ic('bolt', 18), 'Arm full nuke'))),
        r && S.battle ? S.battle.el : null,
        r ? runStatus() : null,
        r && !S.battle ? card('Full dry run results', itemsTable([...r.items.values()], 'live-items')) : null,
      ]);
      if (r && S.battle) setTimeout(() => S.battle.layout(), 50);
    },

    async servers() {
      shell('Servers', 'Run Material AWS Nuke as a web app on your network, or as its own small machine.', [
        h('div.row',
          card('Docker web app', h('p.muted', 'One container with the AWS CLI and aws-nuke inside. Your AWS sign-in lives on a mounted folder. The first person to open it creates the owner account.'),
            h('pre', 'docker run -d --name material-aws-nuke -p 8740:8740 \\\n  -v material-aws-nuke:/data \\\n  ghcr.io/ding-ding-projects/material-aws-nuke:latest')),
          card('Appliance image', h('p.muted', 'A ready-to-flash system image for a small computer such as a Raspberry Pi. Two system slots: updates install to the spare slot and roll back on their own if the new one fails to start.'),
            h('p', 'Flash it with the deployment app or any image writer, plug it in, then open http://nuke-web.local:8740.'))),
        card('Deployment app', h('p.muted', 'The deployment app sets up the web version for you: on this computer with Docker, on another machine over SSH, on AWS (ECS on Fargate behind a load balancer, returning a link), or by writing the appliance image to an SD card.')),
      ]);
    },

    async deps() {
      await refreshState();
      const row = (what, name, ok, text) => card(name, ok ? pill('Installed', 'ok') : pill('Missing', 'err'), h('p.muted', text), ok ? null : installPanel(what, `Install ${name}`, 'Downloaded from the official source and checked before use.'));
      shell('Dependencies', 'Everything the app needs is bundled or installed for you.', [h('div.row',
        row('aws-cli', 'AWS CLI', st().seeFuts.awsCli, 'Reads your AWS sign-in and lists enabled regions.'),
        row('aws-nuke', 'aws-nuke', st().seeFuts.awsNuke, 'Does the scanning and deleting.'))]);
      function st() { return S.state; }
    },

    async settings() {
      await refreshState();
      shell('Settings', null, [h('div.row', launchCodeCard(() => VIEWS.settings()), lookCard())]);
    },

    async states() {
      await refreshState();
      const profiles = (await api('GET', '/api/snapshots')).profiles.filter((p) => p.accountId === S.state.identity.accountId);
      const ld = S.run && S.run.meta.kind === 'reset-dry' && S.run.status === 'done' ? S.run : null;
      const name = h('input', { value: `Clean state ${new Date().toLocaleDateString()}`, 'aria-label': 'Profile name' });
      const live = S.run && ['snapshot', 'reset-dry', 'reset'].includes(S.run.meta.kind) ? S.run : null;
      let diffCard = null;
      if (ld && ld.done && ld.done.code === 0) {
        const d = await api('POST', '/api/snapshots/diff', { profileId: ld.meta.profileId, runId: ld.meta.id }).catch(() => null);
        if (d) diffCard = card(`Reset preview: ${d.profile.name}`, h('div.row',
          h('div.stat', h('b', String(d.added.length)), h('span.muted', 'added since the profile, will be deleted')),
          h('div.stat', h('b', String(d.missing.length)), h('span.muted', 'gone since the profile, cannot be brought back'))),
          d.missing.length ? h('div.notice.err', { style: { marginTop: '12px' } }, ic('alert', 20), h('div', `${d.missing.length} resource(s) from the profile were deleted after it was taken. A reset does not recreate them.`)) : null,
          itemsTable(d.added.map((i) => Object.assign({ state: 'would-remove' }, i)), null));
      }
      shell('Account states', 'Save what a sandbox looks like now, then reset it back whenever you like.', [
        h('div.notice', ic('alert', 20), h('div', h('b', 'What a reset does: '), 'it deletes everything that was not in the account when the profile was taken, in every enabled region, and keeps your sign-in access. It does not recreate resources deleted after the profile was taken, and it does not undo changes made to the resources it keeps.')),
        h('div.row',
          card('Save the current state', h('p.muted', 'Scans every region and resource type. This is a dry run and deletes nothing.'), field('Name', name),
            h('div', { style: { marginTop: '14px' } }, btn('Take profile', () => startRun('snapshot', { name: name.value.trim() || 'Profile' }).catch((e) => toast(e.message)), '', 'camera'))),
          card('Profiles for this account', profiles.length ? h('div.stack', profiles.map((p) => h('div.notice', ic('camera', 20), h('div', { style: { flex: 1 } }, h('b', p.name), h('div.muted', `${p.count} resources · ${time(p.createdAt)}`),
            h('div.row', { style: { marginTop: '10px', gap: '8px' } },
              h('div', btn('Preview reset', () => startRun('reset-dry', { profileId: p.id }).catch((e) => toast(e.message)), 'tonal small', 'eye')),
              h('div', btn('Reset to this', () => confirmAndRun('reset', 'run.reset', 3, `Reset ${S.state.identity.accountId} to “${p.name}”?`, ['Everything added since this profile, in every enabled region, will be deleted.', 'Run Preview reset first. This cannot be undone.'], { profileId: p.id }, { profileId: p.id }), 'danger small', 'reset')),
              h('div', btn('Delete', async () => { const ok = await window.Games.play({ level: 2, title: `Delete the profile “${p.name}”?`, lines: ['Resources are not touched. Only the saved profile goes.'], verify: async () => ({ ok: true }) }); if (ok) { await api('POST', '/api/snapshots/delete', { profileId: p.id }); VIEWS.states(); } }, 'outline small', 'x')))))))
            : h('p.muted', 'No profiles yet.'))),
        diffCard,
        live && S.battle ? S.battle.el : null,
        live ? runStatus() : null,
      ]);
      if (live && S.battle) setTimeout(() => S.battle.layout(), 50);
    },
  };

  function launchCodeCard(after) {
    const set = S.state.launchCodeSet;
    const cur = window.UI.keypadEntry('Current code');
    const c1 = window.UI.keypadEntry('New code, 6 to 8 digits');
    const c2 = window.UI.keypadEntry('Same code again');
    const err = h('div.err-text', { role: 'alert' });
    return card('Launch code', h('p.muted', 'You choose it, nobody hands it out. Full nuke asks for it on every launch. Five wrong codes lock full nuke for one hour. Only a scrambled (scrypt) copy is stored.'),
      h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(230px,1fr))', gap: '18px' } }, set ? cur.el : null, c1.el, c2.el), err,
      h('div', { style: { marginTop: '12px' } }, btn(set ? 'Change code' : 'Set code', async () => {
        err.textContent = '';
        if (c1.value() !== c2.value()) { err.textContent = 'The two codes do not match.'; c2.clear(); return; }
        try { const r = await api('POST', '/api/launch-code', { code: c1.value(), current: cur.value() }); if (!r.ok) { err.textContent = r.error; return; } toast('Launch code saved.'); after(); } catch (e) { err.textContent = e.message; }
      }, '', 'lock')));
  }

  function lookCard() {
    const p = S.prefs;
    const set = (fn) => { fn(); savePrefs(); VIEWS.settings(); };
    const row = (label, ctl) => h('div', h('div', { style: { fontWeight: 700, marginBottom: '8px' } }, label), ctl);
    return card('Look', h('div.stack',
      row('Theme', window.UI.seg([['dark', '🌑 Dark'], ['light', '☀ Light']], p.theme === 'light' ? 'light' : 'dark', (v) => set(() => { p.theme = v; }), 'Theme')),
      row('Accent', window.UI.swatches(['#FFB300', '#FF3D00', '#39FF88', '#D0BCFF', '#00E5FF'], p.accent || '#FFB300', (c) => set(() => { p.accent = c; }))),
      row('Glow', window.UI.swatches(['#39FF88', '#FF3D00', '#00E5FF', '#E040FB'], p.glow || '#39FF88', (c) => set(() => { p.glow = c; }))),
      row('Density', window.UI.seg([['comfortable', 'Comfortable'], ['compact', 'Compact']], p.density || 'comfortable', (v) => set(() => { p.density = v; }), 'Density')),
      row('Motion', window.UI.toggle('Reduce motion (for comfort; drama is the default)', !!p.reduceMotion, (v) => set(() => { p.reduceMotion = v; })))));
  }


  async function lastScanItems() {
    if (S.run && S.run.items.size && !S.run.real) return [...S.run.items.values()];
    try {
      const hist = (await api('GET', '/api/runs')).history.filter((x) => !x.real && x.code === 0);
      if (!hist[0]) return [];
      return (await api('GET', `/api/runs/${hist[0].id}`)).items || [];
    } catch { return []; }
  }

  function itemsFilterTable(filters, changed) {
    const rows = [];
    for (const [type, list] of Object.entries(filters)) list.forEach((f, i) => rows.push([type, f, i]));
    if (!rows.length) return h('p.muted', 'No filters yet. Without filters, everything in the chosen regions goes.');
    return h('table', h('thead', h('tr', h('th', 'Type'), h('th', 'Property'), h('th', 'Match'), h('th', 'Value'), h('th', ''))),
      h('tbody', rows.map(([type, f, i]) => {
        const o = typeof f === 'string' ? { type: 'exact', value: f } : f;
        return h('tr', h('td.mono', type), h('td', o.property || 'id'), h('td', (o.invert ? 'not ' : '') + (o.type || 'exact')), h('td.mono', o.value),
          h('td', h('button.btn.text.small', { 'aria-label': `Remove filter ${o.value}`, onclick: () => { filters[type].splice(i, 1); if (!filters[type].length) delete filters[type]; changed(); } }, 'Remove')));
      })));
  }

  // ---------- Boot ----------
  async function boot() {
    if (!window.UI.desktop) { await webGate(); }
    connect();
    await refreshState();
    if (S.justCreatedOwner && !S.state.launchCodeSet) {
      await new Promise((resolve) => root.replaceChildren(h('div.lock', h('div.panel.stack', h('div.card', h('div.shield', ic('bolt', 48)), h('h1', { style: { margin: '0 0 6px', fontSize: '34px' } }, 'Choose your launch code'), h('p.muted', 'Full nuke on this server asks for it every time. Pick 6 to 8 digits you will remember.')), launchCodeCard(resolve)))));
      S.justCreatedOwner = false;
      await refreshState();
    }
    if (S.state.locked) return lockScreen();
    go(S.route || 'home');
  }
  boot().catch((e) => root.replaceChildren(h('div.lock', h('div.card.panel', h('h1', 'Something went wrong'), h('p', e.message), btn('Try again', () => location.reload())))));
  // Re-check the lock from time to time, so signing in from a terminal also unlocks the app.
  setInterval(async () => { if (S.state && S.state.locked) { try { await api('GET', '/api/aws/identity'); const st = await refreshState(); if (!st.locked) go('home'); } catch { /* keep waiting */ } } }, 5000);
})();
