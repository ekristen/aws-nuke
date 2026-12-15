'use strict';
// Azure and Google Cloud: a rotary cloud selector, engine and CLI installers, assisted sign-in
// (Azure device code, Google Cloud pasted code), target pickers with search and the regex builder,
// the Azure service principal, and the lock screen for whichever cloud is active.
(function () {
  const { h, ic, api, on, toast } = window.UI;
  const App = () => window.App;
  const LABEL = { aws: 'AWS', azure: 'Azure', gcp: 'Google Cloud' };
  const DIAL = [['aws', 'AWS'], ['azure', 'Azure'], ['gcp', 'Google Cloud']];
  let offLogin = null;

  const card = (...a) => App().card(...a);
  const btn = (...a) => App().btn(...a);
  const pill = (...a) => App().pill(...a);
  const searchx = (o) => (window.Shell && window.Shell.searchx ? window.Shell.searchx(o) : window.UI.searchx(o));

  function seg7(text, label) {
    return h('div.seg7.big', { role: 'group', 'aria-label': `${label}: ${text}` }, h('span.digits', { 'aria-hidden': 'true' }, text), h('span.s7lbl', label));
  }
  function lamp(text, ok) { return h('span.cloudlamp' + (ok ? '.on' : ''), { role: 'listitem', 'aria-label': `${text}: ${ok ? 'ready' : 'not yet'}` }, h('i'), text); }

  // ---------- The rotary cloud selector ----------
  function switcher(current, after) {
    const msg = h('div.muted.small', { 'aria-live': 'polite' });
    const dial = window.UI.dial(DIAL, current || 'aws', async (v) => {
      msg.textContent = `Switching to ${LABEL[v]}…`;
      try {
        await api('POST', '/api/clouds/use', { cloud: v });
        document.documentElement.dataset.cloud = v;
        toast(`Now cleaning up ${LABEL[v]}.`);
        await App().refreshState();
        if (after) after(v); else if (App().reboot) App().reboot();
      } catch (e) { msg.textContent = e.message; }
    }, 'Cloud to clean up');
    return h('div.cloudswitch', dial, h('div.stack', h('b', 'Cloud selector'), h('span.muted', 'Turn the knob to pick which cloud the studio, runs and history work on. Each cloud keeps its own config.'), msg));
  }

  // ---------- Install the engine and the CLI with a live progress bar ----------
  function installer(c, what, name, text) {
    const bar = h('i', { style: { width: '0%' } });
    const msg = h('div.muted', 'Ready to install.');
    const key = `${c}-${what}`;
    const b = btn(`Install ${name}`, async () => {
      b.disabled = true;
      const off = on('install-progress', (p) => { if (p.what !== key) return; if (p.percent != null) bar.style.width = `${p.percent}%`; if (p.message) msg.textContent = p.message; });
      try { await api('POST', '/api/clouds/install', { cloud: c, what }); off(); toast(`${name} installed.`); redraw(); } catch (e) { off(); msg.textContent = e.message; b.disabled = false; }
    }, '', 'down');
    return card(`Install ${name}`, h('p.muted', text), h('div.bar', bar), msg, h('div', { style: { marginTop: '12px' } }, b));
  }

  // ---------- Azure ----------
  function azureSignIn(info) {
    const out = h('div.stack');
    const err = h('div.err-text', { role: 'alert' });
    const start = btn('Sign in with a device code', async () => {
      start.disabled = true; err.textContent = '';
      try {
        const r = await api('POST', '/api/azure/login');
        const copy = btn('Copy code', () => { navigator.clipboard.writeText(r.code).then(() => toast('Copied.')); }, 'tonal small', 'doc');
        out.replaceChildren(
          h('div.row.tight', { style: { alignItems: 'center', gap: '18px', flexWrap: 'wrap' } }, seg7(r.code, 'Device code'), h('div.stack', copy, h('a.btn.outline.small', { href: r.url, target: '_blank', rel: 'noopener' }, ic('globe', 16), 'Open the Microsoft sign-in page'))),
          h('p.muted', 'Type this code on the Microsoft page and sign in there. This screen moves on by itself when you are done.'),
          h('div.scanline', { 'aria-hidden': 'true' }),
          btn('Cancel sign-in', async () => { await api('POST', '/api/azure/login/cancel', {}); redraw(); }, 'text small', 'x'));
      } catch (e) { err.textContent = e.message; start.disabled = false; }
    }, '', 'key');
    out.append(h('p', { 'data-info': 'clouds.azure' }, 'Microsoft shows you a short code. You type it on their page in any browser and sign in there; your password never passes through this app.'), start);
    return card(info.cliSignedIn ? 'Signed in to the Azure CLI' : 'Sign in to Azure', out, err);
  }

  async function azureTarget(info) {
    const err = h('div.err-text', { role: 'alert' });
    let data;
    try { data = await api('GET', '/api/azure/accounts'); } catch (e) { return card('Pick a tenant', h('p.err-text', e.message)); }
    const tenants = [...new Map(data.accounts.map((a) => [a.tenantId, a])).values()];
    const cur = data.target || {};
    let tenant = cur.tenantId || (tenants[0] && tenants[0].tenantId);
    const chosen = new Set(cur.subscriptionIds || data.accounts.filter((a) => a.isDefault).map((a) => a.subscriptionId));
    const list = h('div.stack');
    const line = (a) => `${a.name} ${a.subscriptionId} ${a.tenantId}`;
    const q = searchx({ placeholder: 'Search subscriptions by name or ID', sample: () => data.accounts.slice(0, 6).map(line), onchange: () => draw(), count: () => [data.accounts.filter((a) => a.tenantId === tenant && q.test(line(a))).length, data.accounts.filter((a) => a.tenantId === tenant).length] });
    const tenantPick = window.UI.pick(tenants.map((tn) => [tn.tenantId, `${'Tenant'} · ${tn.tenantId}`]), tenant, (v) => { tenant = v; chosen.clear(); draw(); }, 'Tenant');
    function draw() {
      list.replaceChildren(...data.accounts.filter((a) => a.tenantId === tenant && q.test(line(a))).map((a) =>
        h('div.row.tight.subrow', { style: { alignItems: 'center' } }, window.UI.toggle(null, chosen.has(a.subscriptionId), (v) => { if (v) chosen.add(a.subscriptionId); else chosen.delete(a.subscriptionId); }),
          h('div.grow', h('b', a.name), h('div.muted.small', a.subscriptionId)), a.isDefault ? pill('Default', 'acc') : null)));
    }
    draw();
    const save = btn('Use this tenant', async () => {
      err.textContent = '';
      try { await api('POST', '/api/azure/target', { tenantId: tenant, subscriptionIds: [...chosen] }); toast('Tenant saved.'); redraw(); } catch (e) { err.textContent = e.message; }
    }, '', 'check');
    return card(info.targetInfo ? 'Tenant and subscriptions' : 'Pick a tenant to clean up', h('p.muted', 'azure-nuke works on one tenant at a time. Leave every subscription off to cover them all.'),
      App().field('Tenant', tenantPick), (window.Data ? window.Data.collapsible(q.el, { id: 'azure-subs-filter', title: 'Search', activeCount: () => (q.value() ? 1 : 0) }) : q.el), h('div', { style: { marginTop: '10px' } }, list), h('div', { style: { marginTop: '12px' } }, save), err);
  }

  function servicePrincipal(info) {
    const sp = info.servicePrincipal || {};
    const err = h('div.err-text', { role: 'alert' });
    if (sp.saved) {
      return card('Service principal', pill('Saved on this machine', 'ok'), h('p.muted', `App ID ${sp.clientId} in tenant ${sp.tenantId}. The secret stays on this machine and is never shown again.`),
        btn('Forget it', async () => { await api('POST', '/api/azure/sp/forget', {}); toast('Service principal forgotten.'); redraw(); }, 'outline small', 'x'));
    }
    // Create one in the user's directory: they must type the exact name to confirm.
    const name = h('input', { value: 'material-aws-nuke', 'aria-label': 'Service principal name' });
    const confirm = h('input', { placeholder: 'Type the name again to confirm', 'aria-label': 'Type the name again to confirm' });
    const subs = (info.targetInfo && info.targetInfo.subscriptionIds) || [];
    const role = window.UI.seg([['Contributor', 'Contributor'], ['Owner', 'Owner']], 'Contributor', () => {}, 'Role');
    let roleVal = 'Contributor';
    role.addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) roleVal = b.textContent; });
    const create = btn('Create and save', async () => {
      err.textContent = '';
      try { await api('POST', '/api/azure/sp/create', { name: name.value, confirmName: confirm.value, subscriptionId: subs[0], role: roleVal }); toast('Service principal saved.'); redraw(); } catch (e) { err.textContent = e.message; }
    }, '', 'key');
    // Or paste one made elsewhere.
    const f = { clientId: h('input', { placeholder: 'Application (client) ID' }), clientSecret: h('input', { type: 'password', placeholder: 'Client secret', autocomplete: 'off' }) };
    const paste = btn('Save these details', async () => {
      err.textContent = '';
      try { await api('POST', '/api/azure/sp', { tenantId: info.accountId, clientId: f.clientId.value, secret: f.clientSecret.value }); f.clientSecret.value = ''; toast('Service principal saved.'); redraw(); } catch (e) { err.textContent = e.message; }
    }, 'tonal', 'check');
    return card('Service principal for azure-nuke', pill('Needed before a run', 'warn'),
      h('p.muted', 'azure-nuke signs in as an app registration, not as you. Create one here with the role you pick, or paste the details of one you already have.'),
      h('div.row', h('div.stack', App().field('Name', name), App().field('Confirm', confirm), App().field('Role', role), create),
        h('div.stack', App().field('Client ID', f.clientId), App().field('Client secret', f.clientSecret), paste)), err);
  }

  // ---------- Google Cloud ----------
  function gcpSignIn(info) {
    const out = h('div.stack');
    const err = h('div.err-text', { role: 'alert' });
    const start = btn('Sign in with Google', async () => {
      start.disabled = true; err.textContent = '';
      try {
        const r = await api('POST', '/api/gcp/login');
        const code = h('input', { placeholder: 'Paste the code Google shows you', 'aria-label': 'Code from Google', spellcheck: 'false' });
        const send = btn('Finish sign-in', async () => {
          err.textContent = '';
          try { await api('POST', '/api/gcp/login/code', { code: code.value.trim() }); toast('Signed in to Google Cloud.'); redraw(); } catch (e) { err.textContent = e.message; }
        }, '', 'check');
        out.replaceChildren(h('a.btn.outline', { href: r.url, target: '_blank', rel: 'noopener' }, ic('globe', 16), 'Open the Google sign-in page'),
          h('p.muted', 'Sign in on that page, allow access, then copy the code it shows and paste it here.'), App().field('Code', code), h('div.row.tight', send, btn('Cancel', async () => { await api('POST', '/api/gcp/login/cancel', {}); redraw(); }, 'text small', 'x')));
      } catch (e) { err.textContent = e.message; start.disabled = false; }
    }, '', 'key');
    out.append(h('p', { 'data-info': 'clouds.gcp' }, 'Google Cloud uses Application Default Credentials. You sign in on Google\'s own page and paste back a one-time code.'), start);
    return card('Sign in to Google Cloud', out, err);
  }

  async function gcpTarget(info) {
    const err = h('div.err-text', { role: 'alert' });
    let data;
    try { data = await api('GET', '/api/gcp/projects'); } catch (e) { return card('Pick a project', h('p.err-text', e.message)); }
    let chosen = (info.targetInfo && info.targetInfo.projectId) || (data.projects[0] && data.projects[0].projectId);
    const line = (p) => `${p.name || ''} ${p.projectId} ${p.number || ''}`;
    const list = h('div.stack', { role: 'radiogroup', 'aria-label': 'Project' });
    const q = searchx({ placeholder: 'Search projects by name, ID or number', sample: () => data.projects.slice(0, 6).map(line), onchange: () => draw(), count: () => [data.projects.filter((p) => q.test(line(p))).length, data.projects.length] });
    function draw() {
      list.replaceChildren(...data.projects.filter((p) => q.test(line(p))).map((p) =>
        h('button.projrow' + (p.projectId === chosen ? '.on' : ''), { type: 'button', role: 'radio', 'aria-checked': String(p.projectId === chosen), onclick: () => { chosen = p.projectId; draw(); } },
          h('i.led'), h('div.grow', h('b', p.name || p.projectId), h('div.muted.small', p.projectId)))));
    }
    draw();
    const save = btn('Use this project', async () => {
      err.textContent = '';
      try { await api('POST', '/api/gcp/target', { projectId: chosen }); toast('Project saved.'); redraw(); } catch (e) { err.textContent = e.message; }
    }, '', 'check');
    return card(info.targetInfo ? 'Project' : 'Pick a project to clean up', h('p.muted', 'gcp-nuke works on one project at a time. Projects already being deleted are hidden.'), (window.Data ? window.Data.collapsible(q.el, { id: 'gcp-projects-filter', title: 'Search', activeCount: () => (q.value() ? 1 : 0) }) : q.el), h('div', { style: { marginTop: '10px' } }, list), h('div', { style: { marginTop: '12px' } }, save), err);
  }

  // ---------- One panel for the active cloud ----------
  async function panel(c, info) {
    const C = info;
    const lamps = h('div.cloudlamps', { role: 'list', 'aria-label': 'Readiness' },
      lamp(`${C.engine}`, C.engineReady), lamp(`${C.cli} CLI`, C.cliReady), lamp('Signed in', C.cliSignedIn), lamp(c === 'azure' ? 'Tenant' : 'Project', !!C.targetInfo),
      c === 'azure' ? lamp('Service principal', !!(C.servicePrincipal && C.servicePrincipal.saved)) : null);
    const parts = [card(`${LABEL[c]} readiness`, lamps, C.accountId ? h('p', 'Target ', h('b.mono', C.accountId)) : h('p.muted', 'Work through the panels below. Each one lights up when it is done.'))];
    if (!C.engineReady) parts.push(installer(c, 'engine', C.engine, `The ${C.engine} release for your system is downloaded from GitHub and checked against its published checksums.`));
    if (!C.cliReady) parts.push(installer(c, 'cli', c === 'azure' ? 'Azure CLI' : 'Google Cloud CLI', c === 'azure' ? 'Installed from Microsoft into this app\'s own folder, so it does not change the rest of your system.' : 'The official Google Cloud CLI archive is downloaded from Google and unpacked into this app\'s own folder.'));
    if (C.cliReady) {
      if (c === 'azure') {
        if (!C.cliSignedIn) parts.push(azureSignIn(C));
        else { parts.push(await azureTarget(C)); if (C.targetInfo) parts.push(servicePrincipal(C)); }
      } else if (!C.cliSignedIn) parts.push(gcpSignIn(C));
      else parts.push(await gcpTarget(C));
    }
    return parts;
  }

  let mount = null;
  async function redraw() { if (mount) await mount(); }

  async function cloudPage() {
    const host = h('div.stack');
    mount = async () => {
      const data = await api('GET', '/api/clouds');
      const c = data.current;
      document.documentElement.dataset.cloud = c;
      const parts = [card('Which cloud', switcher(c, () => redraw()))];
      if (c === 'aws') parts.push(card('AWS', h('p.muted', 'AWS sign-in lives on its own screen.'), btn('Open AWS sign-in', () => App().go('signin'), 'tonal', 'key')));
      else parts.push(...await panel(c, data.clouds[c]));
      const tbl = h('table.tbl', h('thead', h('tr', h('th', 'Cloud'), h('th', 'Engine'), h('th', 'CLI'), h('th', 'Signed in'), h('th', 'Target'))),
        h('tbody', Object.values(data.clouds).map((x) => h('tr' + (x.id === c ? '.on' : ''), h('td', h('b', LABEL[x.id])), h('td', x.engineReady ? pill('Ready', 'ok') : pill('Missing', 'warn')), h('td', x.cliReady ? pill('Ready', 'ok') : pill('Missing', 'warn')),
          h('td', x.signedIn == null ? h('span.muted', 'Not checked') : x.signedIn ? pill('Yes', 'ok') : pill('No', 'warn')), h('td.mono', x.accountId || '')))));
      parts.push(card('Every cloud at a glance', tbl));
      host.replaceChildren(...parts);
    };
    await mount();
    return host;
  }

  // ---------- Lock screen for Azure and Google Cloud ----------
  async function lockScreen(root, reboot) {
    const draw = async () => {
      const data = await api('GET', '/api/clouds');
      const c = data.current;
      const info = data.clouds[c];
      if (info.signedIn) return reboot();
      root.replaceChildren(h('div.lock', h('div.panel.stack',
        h('div.card', h('div.shield', ic('lock', 48)), h('h1', { style: { margin: '0 0 6px', fontSize: '36px', fontWeight: 800 } }, `Locked until ${LABEL[c]} is signed in`),
          h('p.muted', `Nothing can run until you are signed in to ${LABEL[c]} and have picked a ${info.target}.`), switcher(c, () => reboot())),
        ...await panel(c, info))));
    };
    mount = draw;
    await draw();
  }

  // Sign-in finishing in the browser moves the screen on by itself.
  if (offLogin) offLogin();
  offLogin = on('cloud-login', (d) => {
    if (d.step === 'done') { toast(`Signed in to ${LABEL[d.cloud]}.`); redraw(); }
    if (d.step === 'failed') { toast(d.error || 'Sign-in did not finish.'); redraw(); }
  });

  // ---------- Register the page ----------
  const A = App();
  if (A && !A.NAV.some((n) => n[0] === 'clouds')) {
    const at = A.NAV.findIndex((n) => n[0] === 'signin');
    A.NAV.splice(at + 1, 0, ['clouds', 'globe', 'Clouds']);
    A.VIEWS.clouds = async () => { const body = await cloudPage(); A.shell('Clouds', 'Clean up AWS, Azure or Google Cloud with the same studio, runs and history.', [body]); };
  }
  window.Clouds = { switcher, lockScreen, cloudPage, LABEL };
})();
