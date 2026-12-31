'use strict';
// Config studio: every aws-nuke config option as a graphical control, with a live
// preview of what each keep rule saves from the last dry run.
(function () {
  const { h, ic, api, toast } = window.UI;

  const REGION_GROUPS = [
    ['North America', [['us-east-1', 'N. Virginia', -77.5, 39], ['us-east-2', 'Ohio', -83, 40], ['us-west-1', 'N. California', -122, 37.5], ['us-west-2', 'Oregon', -120, 45.8], ['ca-central-1', 'Canada Central', -73.6, 45.5], ['ca-west-1', 'Calgary', -114, 51], ['mx-central-1', 'Mexico', -100, 20.6]]],
    ['South America', [['sa-east-1', 'São Paulo', -46.6, -23.5]]],
    ['Europe', [['eu-west-1', 'Ireland', -6.3, 53.3], ['eu-west-2', 'London', -0.1, 51.5], ['eu-west-3', 'Paris', 2.35, 48.9], ['eu-central-1', 'Frankfurt', 8.7, 50.1], ['eu-central-2', 'Zurich', 8.5, 47.4], ['eu-north-1', 'Stockholm', 18, 59.3], ['eu-south-1', 'Milan', 9.2, 45.5], ['eu-south-2', 'Spain', -0.9, 41.6]]],
    ['Middle East and Africa', [['me-south-1', 'Bahrain', 50.6, 26], ['me-central-1', 'UAE', 54.4, 24.5], ['il-central-1', 'Tel Aviv', 34.8, 32], ['af-south-1', 'Cape Town', 18.4, -33.9]]],
    ['Asia Pacific', [['ap-east-1', 'Hong Kong', 114.2, 22.3], ['ap-south-1', 'Mumbai', 72.9, 19], ['ap-south-2', 'Hyderabad', 78.5, 17.4], ['ap-southeast-1', 'Singapore', 103.8, 1.35], ['ap-southeast-2', 'Sydney', 151.2, -33.9], ['ap-southeast-3', 'Jakarta', 106.8, -6.2], ['ap-southeast-4', 'Melbourne', 145, -37.8], ['ap-southeast-5', 'Malaysia', 101.7, 3.1], ['ap-southeast-7', 'Thailand', 100.5, 13.75], ['ap-northeast-1', 'Tokyo', 139.7, 35.7], ['ap-northeast-2', 'Seoul', 127, 37.5], ['ap-northeast-3', 'Osaka', 135.5, 34.7]]],
    ['GovCloud', [['us-gov-east-1', 'US-East', -84, 37], ['us-gov-west-1', 'US-West', -123, 43]]],
  ];

  const MATCH = [
    ['exact', 'Exactly', '=', 'The value is exactly this.'],
    ['contains', 'Contains', '⊃', 'The value has this text anywhere.'],
    ['prefix', 'Starts with', 'a…', 'The value begins with this.'],
    ['suffix', 'Ends with', '…z', 'The value ends with this.'],
    ['glob', 'Wildcard', '✱', '* matches anything, ? one character.'],
    ['regex', 'Pattern', '.*', 'A regular expression.'],
    ['In', 'Any of', '∈', 'The value is one of a list.'],
    ['NotIn', 'None of', '∉', 'The value is not in a list.'],
    ['dateOlderThanNow', 'Older than', '⏳', 'The date is further back than this.'],
    ['dateOlderThan', 'Newer than', '⌛', 'The date is more recent than this.'],
  ];
  const MATCH_NAME = Object.fromEntries(MATCH.map(([k, n]) => [k, n.toLowerCase()]));

  const SETTING_TEXT = {
    DisableDeletionProtection: ['Turn off deletion protection first', 'aws-nuke switches the protection off, then deletes.', true],
    DisableClusterDeletionProtection: ['Turn off the cluster’s deletion protection', 'Needed when the cluster blocks deleting its last instance.', true],
    DisableStopProtection: ['Turn off stop protection first', 'Lets aws-nuke stop protected instances before deleting them.', true],
    DisableTerminationProtection: ['Turn off termination protection first', 'Lets aws-nuke terminate protected resources.', true],
    DisableDeregistrationProtection: ['Turn off deregistration protection', 'Lets aws-nuke deregister protected images.', true],
    IncludeDeprecated: ['Include deprecated images', 'Deprecated images are skipped unless this is on.', false],
    IncludeDisabled: ['Include disabled images', 'Disabled images are skipped unless this is on.', false],
    CreateRoleToDeleteStack: ['Create a role to delete stacks', 'Makes a temporary role when a stack’s own role is gone.', false],
    UseCurrentRoleToDeleteStack: ['Use the signed-in role for stacks', 'Deletes stacks with your role instead of the stack’s role.', false],
    IncludeServiceLinkedRoles: ['Include service-linked roles', 'Service-linked roles are skipped unless this is on.', true],
    IgnorePermissionBoundary: ['Ignore permission boundaries', 'Deletes users even when a boundary is attached.', false],
    DeleteInUseKeys: ['Delete keys that are in use', 'KMS keys still used by other resources get scheduled for deletion.', true],
    ForceDeleteAddOns: ['Force delete add-ons', 'Removes Lightsail add-ons that block deleting an instance.', false],
    BypassGovernanceRetention: ['Bypass governance retention', 'Deletes objects locked in governance mode.', true],
    RemoveObjectLegalHold: ['Remove legal holds', 'Clears legal holds so locked objects can be deleted.', true],
    StartClusterToDelete: ['Start stopped clusters to delete them', 'Some clusters must be running before they can be deleted.', false],
    CreateRoleToDelete: ['Create a role to delete', 'Makes a temporary role when the resource needs one to delete.', false],
  };

  const TEMPLATES = [
    ['shield', 'Keep the people who sign in', 'Keeps AWS SSO roles and the role you are signed in with.', (m, a, id) => { addRule(m, a, 'IAMRole', { type: 'glob', value: 'AWSReservedSSO_*' }); if (id.arn && /:assumed-role\/([^/]+)/.test(id.arn)) addRule(m, a, 'IAMRole', /:assumed-role\/([^/]+)/.exec(id.arn)[1]); }],
    ['eye', 'Keep anything tagged keep', 'Keeps every resource tagged keep = true or yes.', (m, a) => addRule(m, a, '__global__', { property: 'tag:keep', type: 'In', values: ['true', 'yes'] })],
    ['clock', 'Only delete things older than 7 days', 'Keeps everything created in the last week.', (m, a) => { for (const [t, p] of [['EC2Instance', 'LaunchTime'], ['EC2Image', 'CreationDate'], ['S3Bucket', 'CreationDate'], ['IAMRole', 'CreateDate'], ['LambdaFunction', 'LastModified']]) addRule(m, a, t, { property: p, type: 'dateOlderThanNow', value: '-168h', invert: true }); }],
    ['terminal', 'Keep the audit trail', 'Keeps CloudTrail trails, AWS Config and GuardDuty.', (m, a) => { const rt = (m.accounts[a].resourceTypes = m.accounts[a].resourceTypes || { includes: [], excludes: [] }); for (const t of ['CloudTrailTrail', 'ConfigServiceConfigurationRecorder', 'ConfigServiceDeliveryChannel', 'GuardDutyDetector']) if (!rt.excludes.includes(t)) rt.excludes.push(t); }],
    ['globe', 'Every enabled region', 'Scans all regions your account has turned on.', (m) => { m.regions = ['all']; }],
  ];

  function addRule(m, acct, type, rule) {
    const f = (m.accounts[acct].filters = m.accounts[acct].filters || {});
    const list = (f[type] = f[type] || []);
    if (!list.some((x) => JSON.stringify(x) === JSON.stringify(rule))) list.push(rule);
  }

  const guard = (el) => { el.classList.add('guarded'); el.title = 'Guarded: lift the cover to flip'; return el; };
  const norm = (f) => (typeof f === 'string' ? { type: 'exact', value: f } : Object.assign({ type: 'exact' }, f));
  function sentence(type, f) {
    const o = norm(f);
    const what = type === '__global__' ? 'any resource' : type;
    const prop = o.property ? `its ${o.property}` : 'its name or ID';
    const val = o.values ? o.values.join(', ') : o.value;
    let how;
    if (o.type === 'dateOlderThanNow') how = `is older than ${dur(o.value)}`;
    else if (o.type === 'dateOlderThan') how = `is newer than ${dur(o.value)}`;
    else how = `${{ exact: 'is', contains: 'contains', prefix: 'starts with', suffix: 'ends with', glob: 'matches', regex: 'matches the pattern', In: 'is any of', NotIn: 'is none of' }[o.type] || o.type} ${val}`;
    return `${o.invert ? 'Keep everything except' : 'Keep'} ${what} where ${prop} ${how}`;
  }
  function dur(v) {
    const ms = Math.abs(window.FilterMatch.durationMs(v) || 0);
    if (ms >= 864e5 && ms % 864e5 === 0) return `${ms / 864e5} day${ms === 864e5 ? '' : 's'}`;
    if (ms >= 36e5) return `${+(ms / 36e5).toFixed(1)} hours`;
    return `${Math.round(ms / 6e4)} minutes`;
  }

  function slider(label, min, max, step, value, fmt, onchange) {
    const out = h('b.sval', fmt(value));
    const input = h('input.range', { type: 'range', min, max, step, value, 'aria-label': label, oninput: (e) => { const v = Number(e.target.value); out.textContent = fmt(v); paint(); onchange(v); } });
    const paint = () => input.style.setProperty('--p', `${((input.value - min) / (max - min)) * 100}%`);
    paint();
    return h('div.slider', h('div.slabel', h('span', label), out), input);
  }

  function chipInput(values, onchange, placeholder) {
    const wrap = h('div.chipin');
    const input = h('input', { placeholder, 'aria-label': placeholder, onkeydown: (e) => { if ((e.key === 'Enter' || e.key === ',') && input.value.trim()) { e.preventDefault(); values.push(input.value.trim()); input.value = ''; draw(); onchange(values); } else if (e.key === 'Backspace' && !input.value && values.length) { values.pop(); draw(); onchange(values); } } });
    const draw = () => wrap.replaceChildren(...values.map((v, i) => h('span.chip.on.pop', v, h('button.btn.text.small', { type: 'button', 'aria-label': `Remove ${v}`, onclick: () => { values.splice(i, 1); draw(); onchange(values); } }, '×'))), input);
    draw();
    return { el: wrap, add: (v) => { if (!values.includes(v)) { values.push(v); draw(); onchange(values); } } };
  }

  function burst(el, color) {
    if (document.documentElement.classList.contains('calm-motion') || !el) return;
    const r = el.getBoundingClientRect();
    for (let i = 0; i < 18; i++) {
      const p = h('i.burst');
      const a = (Math.PI * 2 * i) / 18;
      p.style.left = `${r.left + r.width / 2}px`;
      p.style.top = `${r.top + r.height / 2}px`;
      p.style.setProperty('--dx', `${Math.cos(a) * (60 + Math.random() * 50)}px`);
      p.style.setProperty('--dy', `${Math.sin(a) * (60 + Math.random() * 50)}px`);
      if (color) p.style.background = color;
      document.body.append(p);
      setTimeout(() => p.remove(), 800);
    }
  }

  function modal(title, body, actions) {
    const box = h('div.modalwrap', { role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
      h('div.modal.card', h('h2', title), body, h('div.row.end', actions)));
    const close = () => box.remove();
    box.addEventListener('click', (e) => { if (e.target === box) close(); });
    document.body.append(box);
    return close;
  }

  function yamlView(text) {
    return h('pre.yaml', text.split('\n').map((line) => {
      const m = /^(\s*)(- )?([^:#]+?:)( .*)?$/.exec(line);
      if (!m) {
        const d = /^(\s*)(- )(.*)$/.exec(line);
        return d ? h('div', d[1], h('span.y-dash', d[2]), h('span.y-val', d[3])) : h('div', line || ' ');
      }
      return h('div', m[1], m[2] ? h('span.y-dash', m[2]) : null, h('span.y-key', m[3]), m[4] ? h('span.y-val', m[4]) : null);
    }));
  }

  async function render(ctx) {
    const { S, shell, card, btn, field, lastScanItems } = ctx;
    if (!S.model) S.model = (await api('GET', '/api/config')).model;
    if (!S.types) S.types = await api('GET', '/api/resource-types').catch(() => ({ types: [], dependsOn: {} }));
    if (!S.meta) S.meta = await api('GET', '/api/config/meta');
    const scan = await lastScanItems();
    const id = S.state.identity;
    const m = S.model;
    m.accounts = m.accounts || {};
    m.presets = m.presets || {};
    m.settings = m.settings || {};
    m.endpoints = m.endpoints || [];
    m.bypassAliasCheckAccounts = m.bypassAliasCheckAccounts || [];
    m.resourceTypes = Object.assign({ includes: [], excludes: [], alternatives: [] }, m.resourceTypes || {});
    m.runOptions = Object.assign({}, S.meta.runDefaults, m.runOptions || {});
    if (!m.accounts[id.accountId]) m.accounts[id.accountId] = { filters: {} };
    const ST = S.studio = S.studio || { tab: 'targets', target: `account:${id.accountId}`, undo: [], redo: [], saved: JSON.stringify(m), rule: null };
    if (!ST.rule) ST.rule = { type: '__global__', property: '', type2: 'exact', value: '', values: [], invert: false, group: '', amount: 7, unit: 'd' };

    const accountIds = () => Object.keys(m.accounts);
    const activeAcct = () => (accountIds().includes(ST.activeAcct) ? ST.activeAcct : id.accountId);
    const targetFilters = () => {
      const [kind, name] = ST.target.split(':');
      if (kind === 'preset' && m.presets[name]) return (m.presets[name].filters = m.presets[name].filters || {});
      const a = m.accounts[name] ? name : id.accountId;
      ST.target = `account:${a}`;
      return (m.accounts[a].filters = m.accounts[a].filters || {});
    };
    const mergedFilters = (acct) => {
      const out = {};
      const a = m.accounts[acct] || {};
      for (const src of [...(a.presets || []).map((p) => (m.presets[p] || {}).filters || {}), a.filters || {}]) for (const [t, l] of Object.entries(src)) out[t] = [...(out[t] || []), ...l];
      return out;
    };
    const inScope = (i, acct) => {
      const a = m.accounts[acct] || {};
      const inc = [...m.resourceTypes.includes, ...((a.resourceTypes || {}).includes || [])];
      const exc = [...m.resourceTypes.excludes, ...((a.resourceTypes || {}).excludes || [])];
      const regionOk = m.regions.includes('all') || m.regions.includes(i.region) || (i.region === 'global' && m.regions.includes('global'));
      return regionOk && (!inc.length || inc.includes(i.type)) && !exc.includes(i.type);
    };

    // ----- Live header: health, impact, undo, import, export -----
    const health = h('div.health');
    const impact = h('div.impact');
    const dirty = h('span.dirty');
    let lastYaml = '';
    let lastErrors = [];
    const yamlBox = h('div');
    const refresh = async () => {
      const r = await api('POST', '/api/config/preview', { model: m }).catch((e) => ({ ok: false, errors: [e.message] }));
      lastErrors = r.errors || [];
      lastYaml = r.yaml || '';
      const ok = !lastErrors.length;
      health.className = 'health ' + (ok ? 'good' : 'bad');
      health.replaceChildren(h('div.ring', { style: { '--p': ok ? 100 : Math.max(8, 100 - lastErrors.length * 18) } }, h('b', ok ? ic('check', 26) : String(lastErrors.length))),
        h('div', h('div.hl', ok ? 'Config is valid' : `${lastErrors.length} thing${lastErrors.length === 1 ? '' : 's'} to fix`), h('div.muted.small', ok ? `Fingerprint ${r.hash.slice(0, 12)}` : lastErrors[0])));
      if (!ok) { health.classList.remove('shake'); void health.offsetWidth; health.classList.add('shake'); }
      const acct = activeAcct();
      const items = scan.filter((i) => inScope(i, acct));
      const res = window.FilterMatch.apply(mergedFilters(acct), items, { groups: !!m.runOptions.filterGroups });
      const total = scan.length;
      impact.replaceChildren(total
        ? h('div', h('div.impbar', h('i.kept', { style: { width: `${(res.kept.length / Math.max(1, total)) * 100}%` } }), h('i.gone', { style: { width: `${(res.removed.length / Math.max(1, total)) * 100}%` } })),
          h('div.impnums', h('span.k', h('b', { 'data-countup': '' }, String(res.kept.length)), ' kept'), h('span.g', h('b', { 'data-countup': '' }, String(res.removed.length)), ' would be deleted'), h('span.muted', `${total - items.length} out of scope · from the last dry run`)))
        : h('div.muted', 'Run a dry run to see live what this config keeps and deletes.'));
      const isDirty = JSON.stringify(m) !== ST.saved;
      dirty.className = 'dirty' + (isDirty ? ' on' : '');
      dirty.textContent = isDirty ? 'Unsaved changes' : 'Saved';
      if (ST.tab === 'yaml') drawYaml();
    };
    const commit = (redraw = true) => {
      ST.undo.push(ST.lastState || ST.saved);
      if (ST.undo.length > 60) ST.undo.shift();
      ST.redo = [];
      ST.lastState = JSON.stringify(m);
      if (redraw) drawTab();
      refresh();
    };
    ST.lastState = ST.lastState || JSON.stringify(m);
    const restore = (json) => { const v = JSON.parse(json); for (const k of Object.keys(m)) delete m[k]; Object.assign(m, v); ST.lastState = json; drawTab(); refresh(); };
    const undo = () => { if (!ST.undo.length) return toast('Nothing to undo.'); ST.redo.push(JSON.stringify(m)); restore(ST.undo.pop()); };
    const redo = () => { if (!ST.redo.length) return toast('Nothing to redo.'); ST.undo.push(JSON.stringify(m)); restore(ST.redo.pop()); };

    const save = async () => {
      if (lastErrors.length) { toast('Fix the items in red first.'); return; }
      const ok = await window.Games.play({ level: 1, title: 'Save this config?', lines: ['The next runs use it.'], verify: async () => ({ ok: true }) });
      if (!ok) return;
      const r = await api('PUT', '/api/config', { model: m });
      if (r.ok) { ST.saved = JSON.stringify(m); toast('Config saved.'); burst(saveBtn, 'var(--tox)'); refresh(); }
      else toast(r.errors.join(' '));
    };
    const exportYaml = () => {
      if (!lastYaml) return toast('Fix the config first.');
      const a = h('a', { href: URL.createObjectURL(new Blob([lastYaml], { type: 'text/yaml' })), download: 'aws-nuke-config.yaml' });
      document.body.append(a); a.click(); a.remove();
    };
    const importYaml = () => {
      const ta = h('textarea.code', { rows: 14, placeholder: 'Paste an aws-nuke config here, or drop a .yaml file', 'aria-label': 'aws-nuke config' });
      const errs = h('div.err-text', { role: 'alert' });
      const fileIn = h('input', { type: 'file', accept: '.yaml,.yml,.txt', 'aria-label': 'Choose a config file', onchange: async (e) => { const f = e.target.files[0]; if (f) ta.value = await f.text(); } });
      const drop = h('div.dropzone', ic('down', 28), h('div', 'Drop a config file here or'), h('label.btn.tonal.small', 'Choose file', fileIn));
      drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); });
      drop.addEventListener('dragleave', () => drop.classList.remove('over'));
      drop.addEventListener('drop', async (e) => { e.preventDefault(); drop.classList.remove('over'); const f = e.dataTransfer.files[0]; if (f) ta.value = await f.text(); });
      const close = modal('Import an aws-nuke config', h('div.stack', drop, ta, errs), [
        btn('Cancel', () => close(), 'text'),
        btn('Import', async () => {
          const r = await api('POST', '/api/config/import', { yaml: ta.value });
          if (!r.ok) { errs.replaceChildren(...r.errors.map((e) => h('div', '• ' + e))); return; }
          const ok = await window.Games.play({ level: 1, title: 'Replace the current config?', lines: [`${Object.keys(r.model.accounts).length} account(s), ${r.model.regions.length} region entries and ${Object.keys(r.model.presets).length} preset(s) come in.`, 'You can undo this.'], verify: async () => ({ ok: true }) });
          if (!ok) return;
          close();
          ST.undo.push(JSON.stringify(m));
          for (const k of Object.keys(m)) delete m[k];
          Object.assign(m, r.model);
          if (!m.accounts[id.accountId]) m.accounts[id.accountId] = { filters: {} };
          ST.lastState = JSON.stringify(m);
          drawTab(); refresh();
          toast(r.errors.length ? `Imported with ${r.errors.length} thing(s) to fix.` : 'Config imported.');
        }, '', 'down')]);
      ta.focus();
    };
    const templates = () => {
      const close = modal('Quick starts', h('div.tgrid', TEMPLATES.map(([icon, name, text, fn]) => h('button.tcard', { type: 'button', onclick: (e) => { fn(m, activeAcct(), id); close(); commit(); burst(e.currentTarget); toast(`${name}: added.`); } }, h('div.ticon', ic(icon, 26)), h('b', name), h('span.muted', text)))), [btn('Close', () => close(), 'text')]);
    };

    // Replaces the whole model (a preset or a change saved in the external editor); Undo takes it back.
    const replaceModel = (nm, msg) => {
      ST.undo.push(JSON.stringify(m)); ST.redo = [];
      const keep = { cloud: m.cloud, runOptions: m.runOptions };
      for (const k of Object.keys(m)) delete m[k];
      Object.assign(m, nm);
      if (!m.cloud && keep.cloud) m.cloud = keep.cloud;
      if (!m.runOptions) m.runOptions = keep.runOptions;
      if (!m.accounts[id.accountId]) m.accounts[id.accountId] = { filters: {} };
      ST.lastState = JSON.stringify(m);
      if (blank) blank.remove();
      drawTab(); refresh();
      if (msg) toast(msg);
    };
    const blank = window.Tools ? window.Tools.studioBlank({ m, accountId: id.accountId, apply: replaceModel }) : null;
    const saveBtn = btn('Save', save, '', 'check');
    const header = h('section.card.studiohead',
      h('div.shead', health, h('div.grow', impact), dirty),
      h('div.toolbar', { 'data-info': 'studio.toolbar' },
        btn('Undo', undo, 'tonal small', 'reset'), btn('Redo', redo, 'tonal small'),
        btn('Quick starts', templates, 'tonal small', 'bolt'), btn('Import', importYaml, 'tonal small', 'down'), btn('Export YAML', exportYaml, 'tonal small', 'doc'),
        window.Tools ? window.Tools.editorButton(() => lastYaml, replaceModel) : null,
        h('span.grow'), saveBtn));

    // ----- Tabs -----
    const TABS = [
      ['targets', 'globe', 'Targets'], ['rules', 'shield', 'Keep rules'], ['presets', 'box', 'Presets'], ['types', 'grid', 'Resource types'],
      ['settings', 'gear', 'Resource settings'], ['endpoints', 'server', 'Endpoints'], ['engine', 'bolt', 'Run engine'], ['yaml', 'terminal', 'YAML'],
    ];
    const tabBar = h('div.stabs', { role: 'tablist' });
    const pane = h('div.spane');
    const drawTabs = () => tabBar.replaceChildren(...TABS.map(([k, i, label]) => {
      let badge = null;
      if (k === 'rules') badge = Object.values(targetFiltersCount()).reduce((a, b) => a + b, 0);
      if (k === 'presets') badge = Object.keys(m.presets).length;
      if (k === 'settings') badge = Object.values(m.settings).reduce((a, s) => a + Object.values(s || {}).filter(Boolean).length, 0);
      if (k === 'endpoints') badge = m.endpoints.length;
      return h('button.stab' + (ST.tab === k ? '.on' : ''), { role: 'tab', 'aria-selected': String(ST.tab === k), onclick: () => { ST.tab = k; drawTab(); } }, ic(i, 18), h('span', label), badge ? h('i.badge', String(badge)) : null);
    }));
    const targetFiltersCount = () => { const c = {}; for (const a of accountIds()) c[a] = Object.values(m.accounts[a].filters || {}).reduce((x, l) => x + l.length, 0); return c; };
    function drawTab() {
      drawTabs();
      const view = { targets, rules, presets, types, settings, endpoints, engine, yaml: () => yamlBox }[ST.tab] || targets;
      const el = view();
      el.classList && el.classList.add('flipin');
      pane.replaceChildren(el);
      if (ST.tab === 'yaml') drawYaml();
    }

    // ===== Targets =====
    function targets() {
      const sel = new Set(m.regions);
      const all = sel.has('all');
      const map = h('div.worldmap');
      const svg = ['<svg viewBox="0 0 360 150" preserveAspectRatio="xMidYMid meet" aria-hidden="true">'];
      for (let x = 0; x <= 360; x += 15) svg.push(`<line x1="${x}" y1="0" x2="${x}" y2="150" class="gl"/>`);
      for (let y = 0; y <= 150; y += 15) svg.push(`<line x1="0" y1="${y}" x2="360" y2="${y}" class="gl"/>`);
      svg.push('<rect class="sweep" x="0" y="0" width="40" height="150"/>');
      svg.push('</svg>');
      map.append(window.UI.raw ? h('div.mapbg', window.UI.raw(svg.join(''))) : h('div'));
      for (const [, list] of REGION_GROUPS) for (const [code, name, lon, lat] of list) {
        const on = all || sel.has(code);
        map.append(h('button.rdot' + (on ? '.on' : ''), { type: 'button', title: `${code} · ${name}`, 'aria-label': `${code} ${name}`, 'aria-pressed': String(on), style: { left: `${((lon + 180) / 360) * 100}%`, top: `${((75 - lat) / 150) * 100}%` }, onclick: () => flipRegion(code) }, h('i'), h('span', code)));
      }
      const flipRegion = (code) => {
        if (m.regions.includes('all')) m.regions = ['global'];
        m.regions = m.regions.includes(code) ? m.regions.filter((r) => r !== code) : [...m.regions, code];
        commit();
      };
      const ALL_REGIONS = REGION_GROUPS.flatMap(([g, list]) => list.map(([code, name]) => `${code} ${name} ${g}`));
      const groups = h('div.rgroups');
      const rq = window.UI.searchx({ placeholder: 'Search regions by code, city or area', sample: () => ALL_REGIONS.slice(0, 10), onchange: () => { ST.regQ = rq.value(); drawGroups(); }, count: () => [ALL_REGIONS.filter((x) => rq.test(x)).length, ALL_REGIONS.length] });
      if (ST.regQ) rq.input.value = ST.regQ;
      const drawGroups = () => { map.querySelectorAll('.rdot').forEach((d) => d.classList.toggle('search-hidden', !!rq.value() && !rq.test(d.getAttribute('aria-label')))); groups.replaceChildren(...REGION_GROUPS.map(([g, full]) => {
        const list = rq.value() ? full.filter(([code, name]) => rq.test(`${code} ${name} ${g}`)) : full;
        if (!list.length) return null;
        const codes = list.map((r) => r[0]);
        const n = codes.filter((c) => all || sel.has(c)).length;
        return h('div.rgroup', h('div.rghead', h('b', g), h('span.muted', `${n}/${codes.length}`), h('button.btn.text.small', { onclick: () => { if (m.regions.includes('all')) m.regions = ['global']; const allOn = codes.every((c) => m.regions.includes(c)); m.regions = allOn ? m.regions.filter((r) => !codes.includes(r)) : [...new Set([...m.regions, ...codes])]; commit(); } }, n === codes.length ? 'None' : 'All')),
          h('div.chips', list.map(([code, name]) => h('button.chip.rchip' + (all || sel.has(code) ? '.on' : ''), { 'aria-pressed': String(all || sel.has(code)), onclick: () => flipRegion(code) }, h('b', code), h('span', name)))));
      }).filter(Boolean)); };
      drawGroups();
      const customs = m.regions.filter((r) => r !== 'all' && r !== 'global' && !REGION_GROUPS.some(([, l]) => l.some((x) => x[0] === r)));
      const customIn = h('input', { placeholder: 'Other region name, for example a custom endpoint region', 'aria-label': 'Other region' });

      const blockPad = window.UI.keypadEntry('Account ID to protect (12 digits)', 12);
      const targetPad = window.UI.keypadEntry('Account ID to target (12 digits)', 12);
      let acctGrid;
      let blockWall;
      const acctSearch = h('div');
      const blockSearch = h('div');
      const done = (tree) => { acctSearch.replaceWith(listSearch('acctQ', 'Search target accounts', acctGrid)); blockSearch.replaceWith(listSearch('blockQ', 'Search the blocklist', blockWall)); return tree; };
      return done(h('div.stack',
        h('section.card', { 'data-info': 'studio.regions' },
          h('div.cardhead', h('h2', 'Regions'), h('span.count', String(all ? 'All' : m.regions.length)), h('span.grow'),
            window.UI.toggle('Include global (IAM, Route 53, CloudFront and other global services)', all || sel.has('global'), (v) => { if (m.regions.includes('all')) return toast('“All enabled regions” already covers global.'); m.regions = v ? [...new Set([...m.regions, 'global'])] : m.regions.filter((r) => r !== 'global'); commit(); }),
            window.UI.toggle('★ All enabled regions', all, (v) => { m.regions = v ? ['all'] : ['global', 'us-east-1']; commit(); })),
          rq.el, map, groups,
          h('div.row', { style: { marginTop: '12px' } }, field('Other region', customIn), h('div', btn('Add region', () => { const v = customIn.value.trim(); if (!/^[a-z0-9-]+$/.test(v)) return toast('Region names use lowercase letters, numbers and dashes.'); if (m.regions.includes('all')) m.regions = ['global']; if (!m.regions.includes(v)) m.regions.push(v); commit(); }, 'tonal', 'globe'))),
          customs.length ? h('div.chips', customs.map((r) => h('span.chip.on', r, h('button.btn.text.small', { 'aria-label': `Remove ${r}`, onclick: () => { m.regions = m.regions.filter((x) => x !== r); commit(); } }, '×')))) : null),
        h('div.row',
          h('section.card', { 'data-info': 'studio.targets' },
            h('div.cardhead', h('h2', 'Target accounts'), h('span.count', String(accountIds().length))),
            h('p.muted', 'aws-nuke only runs against accounts listed here. The one you are signed in to is added for you.'),
            acctSearch,
            acctGrid = h('div.acctgrid', accountIds().map((a) => {
              const bypass = m.bypassAliasCheckAccounts.includes(a);
              const rules = Object.values(m.accounts[a].filters || {}).reduce((x, l) => x + l.length, 0);
              return h('div.acctcard' + (a === id.accountId ? '.me' : ''), { 'data-q': `${a} ${a === id.accountId ? 'signed in' : ''} ${(m.accounts[a].presets || []).join(' ')} ${bypass ? 'alias check skipped' : ''}` },
                h('div.acctnum', ic(a === id.accountId ? 'key' : 'box', 18), h('b', a), a === id.accountId ? h('span.pill.ok', 'signed in') : null),
                h('div.muted.small', `${rules} keep rule${rules === 1 ? '' : 's'} · ${(m.accounts[a].presets || []).length} preset(s)`),
                guard(window.UI.toggle('Skip the account alias check', bypass, async (v) => {
                  if (v) {
                    const ok = await window.Games.play({ level: 2, title: `Skip the alias check for ${a}?`, lines: ['aws-nuke normally refuses accounts without an alias, as a guard against production.', 'Only do this for sandbox accounts you are sure about.'], verify: async () => ({ ok: true }) });
                    if (!ok) return drawTab();
                    m.bypassAliasCheckAccounts.push(a);
                  } else m.bypassAliasCheckAccounts = m.bypassAliasCheckAccounts.filter((x) => x !== a);
                  commit();
                })),
                h('div.row.end', btn('Edit rules', () => { ST.target = `account:${a}`; ST.activeAcct = a; ST.tab = 'rules'; drawTab(); refresh(); }, 'text small', 'shield'),
                  a === id.accountId ? null : btn('Remove', async () => {
                    const ok = await window.Games.play({ level: 2, title: `Stop targeting ${a}?`, lines: ['Its keep rules are removed from this config too.'], verify: async () => ({ ok: true }) });
                    if (ok) { delete m.accounts[a]; m.bypassAliasCheckAccounts = m.bypassAliasCheckAccounts.filter((x) => x !== a); commit(); }
                  }, 'text small')));
            })),
            h('div', { style: { marginTop: '12px' } }, targetPad.el, btn('Add target account', () => {
              const v = targetPad.value();
              if (!/^\d{12}$/.test(v)) return toast('Account IDs are 12 digits.');
              if (m.blocklist.includes(v)) return toast('That account is on the blocklist.');
              if (!m.accounts[v]) m.accounts[v] = { filters: {} };
              targetPad.clear(); commit();
            }, 'tonal', 'box'))),
          h('section.card.blockcard', { 'data-info': 'studio.blocklist' },
            h('div.cardhead', h('h2', 'Blocklist'), h('span.count', String(m.blocklist.length))),
            h('p.muted', 'aws-nuke refuses to touch any account on this list. Add every production account.'),
            blockSearch,
            blockWall = h('div.shieldwall', m.blocklist.map((b) => h('div.shieldtile', { 'data-q': b }, ic('shield', 28), h('b', b), h('button.btn.text.small', { 'aria-label': `Remove ${b} from the blocklist`, onclick: async () => {
              if (m.blocklist.length === 1) return toast('aws-nuke needs at least one blocklisted account.');
              const ok = await window.Games.play({ level: 2, title: `Remove ${b} from the blocklist?`, lines: ['The blocklist protects accounts that must never be touched.'], verify: async () => ({ ok: true }) });
              if (ok) { m.blocklist = m.blocklist.filter((x) => x !== b); commit(); }
            } }, 'Remove')))),
            h('div', { style: { marginTop: '12px' } }, blockPad.el, btn('Protect this account', () => {
              const v = blockPad.value();
              if (!/^\d{12}$/.test(v)) return toast('Account IDs are 12 digits.');
              if (m.accounts[v]) return toast('That account is a target. Remove it from targets first.');
              if (!m.blocklist.includes(v)) m.blocklist.push(v);
              blockPad.clear(); commit();
            }, 'tonal', 'shield'))))));
    }

    // Search bar with a regex builder over the children of a list. Each child is matched on
    // its data-q text when set (inputs hide their values from textContent), else its text.
    function listSearch(key, placeholder, wrap) {
      const textOf = (el) => el.dataset.q || el.textContent.replace(/\s+/g, ' ').trim();
      let shown = 0;
      let total = 0;
      const apply = () => {
        ST[key] = q.value();
        shown = 0; total = 0;
        for (const c of wrap.children) {
          if (c.tagName === 'DATALIST') continue;
          total++;
          const ok = !q.value() || q.test(textOf(c));
          c.classList.toggle('search-hidden', !ok);
          if (ok) shown++;
        }
      };
      const q = window.UI.searchx({ placeholder, sample: () => [...wrap.children].filter((c) => c.tagName !== 'DATALIST').map(textOf).slice(0, 10), onchange: apply, count: () => { apply(); return [shown, total]; } });
      if (ST[key]) q.input.value = ST[key];
      apply();
      return q.el;
    }

    // ===== Keep rules =====
    function rules() {
      const filters = targetFilters();
      const R = ST.rule;
      const types = [...new Set([...scan.map((i) => i.type), ...(S.types.types || []), ...Object.keys(filters)])].filter((t) => t !== '__global__').sort();
      const targetSeg = window.UI.pick([...accountIds().map((a) => [`account:${a}`, `Account ${a}`]), ...Object.keys(m.presets).map((p) => [`preset:${p}`, `Preset: ${p}`])], ST.target, (v) => { ST.target = v; if (v.startsWith('account:')) ST.activeAcct = v.slice(8); drawTab(); refresh(); }, 'Whose rules');

      // Composer
      const composer = h('div.stack');
      const preview = h('div.rulepreview');
      const buildRule = () => {
        const o = {};
        if (R.property) o.property = R.property;
        o.type = R.type2;
        if (R.type2 === 'In' || R.type2 === 'NotIn') o.values = R.values.slice();
        else if (R.type2 === 'dateOlderThanNow' || R.type2 === 'dateOlderThan') o.value = `${R.type2 === 'dateOlderThanNow' ? '-' : ''}${R.unit === 'd' ? R.amount * 24 : R.amount}${R.unit === 'm' ? 'm' : 'h'}`;
        else o.value = R.value;
        if (R.invert) o.invert = true;
        if (R.group) o.group = R.group;
        if (o.type === 'exact' && !o.property && !o.invert && !o.group) return o.value;
        return o;
      };
      const ruleReady = () => {
        if (R.type2 === 'In' || R.type2 === 'NotIn') return R.values.length > 0;
        if (R.type2.startsWith('date')) return R.property && R.amount > 0;
        if (R.type2 === 'regex') { try { new RegExp(R.value); } catch { return false; } }
        return !!R.value;
      };
      const drawPreview = () => {
        const pool = scan.filter((i) => R.type === '__global__' || i.type === R.type);
        if (!scan.length) { preview.replaceChildren(h('p.muted', 'Run a dry run and this panel shows live which resources the rule keeps.')); return; }
        if (!ruleReady()) { preview.replaceChildren(h('div.bigcount', h('b', '–'), h('span', `of ${pool.length} ${R.type === '__global__' ? 'resources' : R.type} kept`)), h('p.muted', 'Finish the rule to see what it keeps.')); return; }
        const rule = buildRule();
        const hits = pool.filter((i) => window.FilterMatch.keeps(rule, i));
        preview.replaceChildren(
          h('div.bigcount' + (hits.length ? '.hit' : ''), h('b', { 'data-countup': '' }, String(hits.length)), h('span', `of ${pool.length} ${R.type === '__global__' ? 'resources' : R.type} kept`)),
          h('div.sentence', sentence(R.type, rule)),
          h('div.hitlist', hits.slice(0, 14).map((i, n) => h('span.hit', { style: { animationDelay: `${n * 40}ms` } }, ic('shield', 14), h('b', i.id), h('span.muted', i.type))), hits.length > 14 ? h('span.muted', `and ${hits.length - 14} more`) : null));
      };
      const drawComposer = () => {
        const ofType = scan.filter((i) => R.type === '__global__' || i.type === R.type);
        const props = [...new Set([...ofType.flatMap((i) => Object.keys(i.props || {})), 'tag:Name', 'tag:keep', 'tag:env', 'tag:Owner'])].sort();
        const values = [...new Set(ofType.map((i) => (R.property ? (i.props || {})[R.property] : i.id)).filter((v) => v != null && v !== ''))].sort().slice(0, 300);
        const listId = 'vals-' + Math.random().toString(36).slice(2);
        let valueCtl;
        if (R.type2 === 'In' || R.type2 === 'NotIn') {
          const ci = chipInput(R.values, () => drawPreview(), 'Type a value and press Enter');
          valueCtl = h('div.stack', ci.el, values.length ? h('div.chips.suggest', values.slice(0, 40).map((v) => h('button.chip', { type: 'button', onclick: () => ci.add(v) }, '+ ', v))) : null);
        } else if (R.type2.startsWith('date')) {
          const tl = h('div.timeline');
          const drawTl = () => {
            const older = R.type2 === 'dateOlderThanNow';
            const keepSide = R.invert ? !older : older;
            tl.replaceChildren(h('div.tlbar', h('i.tlkeep', { style: keepSide ? { left: '0', width: '62%' } : { left: '62%', width: '38%' } }), h('i.tlcut', { style: { left: '62%' } }), h('span.tlnow', 'now'), h('span.tlcutl', `${R.amount} ${{ m: 'min', h: 'h', d: 'days' }[R.unit]} ago`)),
              h('div.muted.small', `Shield side: ${keepSide ? 'older' : 'newer'} resources are kept.`));
          };
          drawTl();
          valueCtl = h('div.stack',
            slider('How long', 1, R.unit === 'm' ? 120 : R.unit === 'h' ? 168 : 365, 1, R.amount, (v) => `${v} ${{ m: 'minutes', h: 'hours', d: 'days' }[R.unit]}`, (v) => { R.amount = v; drawTl(); drawPreview(); }),
            window.UI.seg([['m', 'Minutes'], ['h', 'Hours'], ['d', 'Days']], R.unit, (v) => { R.unit = v; R.amount = Math.min(R.amount, v === 'm' ? 120 : v === 'h' ? 168 : 365); drawComposer(); }, 'Unit'),
            tl, R.property ? null : h('div.err-text', 'Pick a date property above, such as CreationDate or LaunchTime.'));
        } else {
          const vin = h('input', { value: R.value, list: listId, placeholder: values.length ? 'Pick or type a value' : 'Value', 'aria-label': 'Value', oninput: (e) => { R.value = e.target.value; lamp(); drawPreview(); } });
          const light = h('span.lamp');
          const lamp = () => { if (R.type2 !== 'regex') { light.className = 'lamp hidden'; return; } let ok = true; try { new RegExp(R.value); } catch { ok = false; } light.className = 'lamp ' + (ok ? 'ok' : 'bad'); light.textContent = ok ? 'valid pattern' : 'invalid pattern'; };
          lamp();
          valueCtl = h('div.stack', h('div.row.tight', vin, light), h('datalist', { id: listId }, values.map((v) => h('option', { value: v }))),
            values.length ? h('div.chips.suggest', values.slice(0, 24).map((v) => h('button.chip', { type: 'button', onclick: () => { R.value = v; vin.value = v; lamp(); drawPreview(); } }, v))) : null);
        }
        const groupsInUse = [...new Set(Object.values(filters).flat().map((f) => typeof f === 'object' && f.group).filter(Boolean))];
        composer.replaceChildren(
          h('div.row',
            field('Resource type', window.UI.pick([['__global__', '★ Every type (__global__)'], ...types], R.type, (v) => { R.type = v; R.property = ''; R.value = ''; drawComposer(); }, 'Resource type')),
            field('Match on', window.UI.pick([['', 'Name or ID'], ...props.map((p) => [p, p])], R.property, (v) => { R.property = v; R.value = ''; drawComposer(); }, 'Property'))),
          h('div', h('div.muted.small', 'How to match'), h('div.matchgrid', MATCH.map(([k, name, glyph, desc]) => h('button.mtile' + (R.type2 === k ? '.on' : ''), { type: 'button', 'aria-pressed': String(R.type2 === k), title: desc, onclick: () => { R.type2 = k; if (k.startsWith('date') && !R.property) R.property = props.find((p) => /date|time|created|modified/i.test(p)) || ''; drawComposer(); } }, h('i', glyph), h('b', name), h('span', desc))))),
          valueCtl,
          h('div.row.tight',
            window.UI.toggle('Invert: keep everything that does NOT match', R.invert, (v) => { R.invert = v; drawComposer(); }),
            m.runOptions.filterGroups
              ? field('Group (rules in different groups must all match)', h('input', { value: R.group, list: 'grp-list', placeholder: 'default', oninput: (e) => { R.group = e.target.value.trim(); } }))
              : h('span.muted.small', 'Turn on filter groups in Run engine to combine rules with AND.'),
            h('datalist#grp-list', groupsInUse.map((g) => h('option', { value: g })))),
          h('div.row.end', btn('Add keep rule', (e) => {
            if (!ruleReady()) return toast('Finish the rule first.');
            const rule = buildRule();
            (filters[R.type] = filters[R.type] || []).push(rule);
            burst(e.currentTarget, 'var(--tox)');
            R.value = ''; R.values = [];
            commit();
          }, 'huge', 'shield')));
        drawPreview();
      };
      drawComposer();

      // Rule list
      const counts = scan.length ? (() => { const res = window.FilterMatch.apply(filters, scan, { groups: !!m.runOptions.filterGroups }); return res.byRule; })() : new Map();
      const typesWithRules = Object.keys(filters).filter((t) => (filters[t] || []).length).sort((a, b) => (a === '__global__' ? -1 : b === '__global__' ? 1 : a.localeCompare(b)));
      const ruleText = (t, f) => { const o = norm(f); return `${t === '__global__' ? 'Every type' : t} ${sentence(t, f)} ${o.property || ''} ${o.value || ''} ${(o.values || []).join(' ')} ${o.group || ''}`; };
      const allRules = typesWithRules.flatMap((t) => filters[t].map((f) => ruleText(t, f)));
      const ruleWrap = h('div');
      const ruleQ = window.UI.searchx({ placeholder: 'Search rules by type, property or value', sample: () => allRules.slice(0, 10), onchange: () => drawRules(), count: () => [allRules.filter((x) => ruleQ.test(x)).length, allRules.length] });
      if (ST.ruleQ) ruleQ.input.value = ST.ruleQ;
      const drawRules = () => { ST.ruleQ = ruleQ.value(); const vis = (t, f) => !ruleQ.value() || ruleQ.test(ruleText(t, f)); const tl = typesWithRules.filter((t) => filters[t].some((f) => vis(t, f))); ruleWrap.replaceChildren(ruleList(tl, vis)); };
      const ruleList = (typesShown, vis) => typesShown.length ? h('div.rulelist', typesShown.map((t) => h('div.ruletype',
        h('div.rthead', ic(t === '__global__' ? 'globe' : 'box', 16), h('b', t === '__global__' ? 'Every type' : t), h('span.muted', `${filters[t].length} rule${filters[t].length === 1 ? '' : 's'}`)),
        filters[t].map((f, i) => {
          if (!vis(t, f)) return null;
          const o = norm(f);
          return h('div.rulerow' + (o.invert ? '.inv' : ''),
            h('div.rtext', h('div', sentence(t, f)), h('div.chips', h('span.pill', MATCH_NAME[o.type] || o.type), o.property ? h('span.pill', o.property) : null, o.group ? h('span.pill.warn', `group ${o.group}`) : null, o.invert ? h('span.pill.warn', 'inverted') : null)),
            scan.length ? h('div.rhits', h('b', { 'data-countup': '' }, String(counts.get(f) || 0)), h('span', 'kept')) : null,
            h('div.ractions',
              h('button.btn.text.small', { 'aria-label': 'Edit rule', onclick: () => { Object.assign(R, { type: t, property: o.property || '', type2: o.type, value: o.value || '', values: (o.values || []).slice(), invert: !!o.invert, group: o.group || '' }); if (o.type.startsWith('date')) { const ms = Math.abs(window.FilterMatch.durationMs(o.value) || 0); if (ms % 864e5 === 0) { R.unit = 'd'; R.amount = ms / 864e5; } else if (ms % 36e5 === 0) { R.unit = 'h'; R.amount = ms / 36e5; } else { R.unit = 'm'; R.amount = Math.round(ms / 6e4); } } filters[t].splice(i, 1); if (!filters[t].length) delete filters[t]; commit(); toast('Rule moved to the editor.'); } }, 'Edit'),
              h('button.btn.text.small', { 'aria-label': 'Duplicate rule', onclick: () => { filters[t].splice(i + 1, 0, JSON.parse(JSON.stringify(f))); commit(); } }, 'Copy'),
              h('button.btn.text.small.danger', { 'aria-label': 'Delete rule', onclick: (e) => { const row = e.currentTarget.closest('.rulerow'); row.classList.add('vanish'); setTimeout(() => { filters[t].splice(i, 1); if (!filters[t].length) delete filters[t]; commit(); }, 280); } }, 'Delete')));
        })))) : typesWithRules.length ? h('div.empty', ic('search', 34), h('b', 'No rules match the search'), h('span.muted', 'Try fewer words, or turn off Regex.')) : h('div.empty', ic('alert', 34), h('b', 'No keep rules yet'), h('span.muted', 'Without rules, everything in scope is deleted. Build one on the left, tap shields below, or use a quick start.'));
      drawRules();

      // Keep from the last scan
      const keepLine = (i) => `${i.type} ${i.id} ${i.region}`;
      const keepQ = window.UI.searchx({ placeholder: 'Find a resource by type, ID or region', sample: () => scan.slice(0, 10).map(keepLine), onchange: () => drawKeep(), count: () => [scan.filter((i) => keepQ.test(keepLine(i))).length, scan.length] });
      const keepWrap = h('div');
      const isKept = (i) => (filters[i.type] || []).some((f) => f === i.id || (f && f.type === 'exact' && !f.property && f.value === i.id));
      const drawKeep = () => {
        if (!scan.length) { keepWrap.replaceChildren(h('p.muted', 'Run a dry run first. Every resource it finds shows up here with a shield you can tap to keep it.')); return; }
        const merged = mergedFilters(activeAcct());
        const rows = scan.filter((i) => !keepQ.value() || keepQ.test(keepLine(i))).slice(0, 300);
        keepWrap.replaceChildren(h('div.scrollbox', h('table', h('thead', h('tr', h('th', 'Keep'), h('th', 'Type'), h('th', 'Resource'), h('th', 'Region'), h('th', 'Fate'))),
          h('tbody', rows.map((i) => {
            const kept = isKept(i);
            const safe = window.FilterMatch.apply(merged, [i], { groups: !!m.runOptions.filterGroups }).kept.length === 1;
            const flip = () => { if (kept) { filters[i.type] = (filters[i.type] || []).filter((f) => f !== i.id && !(f && f.value === i.id && !f.property && f.type === 'exact')); if (!filters[i.type].length) delete filters[i.type]; } else (filters[i.type] = filters[i.type] || []).push(i.id); commit(); };
            return h('tr.keeprow' + (kept ? '.kept' : ''), { onclick: flip },
              h('td', h('button.shieldbtn' + (kept ? '.on' : ''), { type: 'button', 'aria-pressed': String(kept), 'aria-label': `${kept ? 'Stop keeping' : 'Keep'} ${i.type} ${i.id}`, onclick: (e) => { e.stopPropagation(); flip(); } }, ic('shield', 18))),
              h('td', i.type), h('td.mono', i.id), h('td', i.region), h('td', safe ? h('span.pill.ok', 'kept') : h('span.pill.err', 'deleted')));
          })))));
      };
      drawKeep();

      return h('div.stack',
        h('div.row.tight', field('Editing the rules of', targetSeg), h('span.grow'), h('span.muted.small', ST.target.startsWith('preset:') ? 'Preset rules apply to every account that uses the preset.' : 'These rules apply to this account only.')),
        h('div.row',
          h('section.card.composer', { 'data-info': 'studio.composer' }, h('div.cardhead', h('h2', 'Build a keep rule'), h('span.grow'), btn('Clear', () => { Object.assign(R, { property: '', value: '', values: [], invert: false, group: '' }); drawComposer(); }, 'text small')), composer),
          h('section.card.live', h('div.cardhead', h('h2', 'Live preview'), h('span.livedot', 'LIVE')), preview)),
        h('section.card', h('div.cardhead', h('h2', 'Rules'), h('span.count', String(Object.values(filters).reduce((a, l) => a + l.length, 0)))), typesWithRules.length ? ruleQ.el : null, ruleWrap),
        h('section.card', h('div.cardhead', h('h2', 'Keep from the last dry run')), keepQ.el, keepWrap));
    }

    // ===== Presets =====
    function presets() {
      const nameIn = h('input', { placeholder: 'Preset name, for example sso-roles', 'aria-label': 'Preset name' });
      const names = Object.keys(m.presets);
      const presetBox = (grid) => h('div.stack', listSearch('presetQ', 'Search presets by name or account', grid), grid);
      return h('div.stack',
        h('section.card', h('h2', 'Presets'), h('p.muted', 'A preset is a named set of keep rules you can switch on for any account. Edit its rules in Keep rules.'),
          h('div.row.tight', nameIn, btn('Create preset', (e) => {
            const v = nameIn.value.trim();
            if (!/^[A-Za-z0-9_.-]+$/.test(v)) return toast('Use letters, numbers, dots, dashes and underscores.');
            if (m.presets[v]) return toast('That preset already exists.');
            m.presets[v] = { filters: {} };
            burst(e.currentTarget);
            commit();
          }, '', 'box'))),
        names.length ? presetBox(h('div.presetgrid', names.map((p) => {
          const n = Object.values(m.presets[p].filters || {}).reduce((a, l) => a + l.length, 0);
          return h('section.card.presetcard', { 'data-q': `${p} ${n} rules ${accountIds().filter((a) => (m.accounts[a].presets || []).includes(p)).join(' ')}` },
            h('div.cardhead', h('div.picon', ic('box', 22)), h('h2', p), h('span.count', `${n} rule${n === 1 ? '' : 's'}`)),
            h('div.muted.small', 'Used by'),
            h('div.stack.tight', accountIds().map((a) => window.UI.toggle(`Account ${a}`, (m.accounts[a].presets || []).includes(p), (v) => { const list = (m.accounts[a].presets = m.accounts[a].presets || []); if (v && !list.includes(p)) list.push(p); if (!v) m.accounts[a].presets = list.filter((x) => x !== p); commit(); }))),
            h('div.row.end',
              btn('Edit rules', () => { ST.target = `preset:${p}`; ST.tab = 'rules'; drawTab(); }, 'text small', 'shield'),
              btn('Rename', () => {
                const inp = h('input', { value: p, 'aria-label': 'New name' });
                const close = modal(`Rename ${p}`, field('New name', inp), [btn('Cancel', () => close(), 'text'), btn('Rename', () => {
                  const v = inp.value.trim();
                  if (!/^[A-Za-z0-9_.-]+$/.test(v) || m.presets[v]) return toast('Pick a new, valid name.');
                  m.presets[v] = m.presets[p]; delete m.presets[p];
                  for (const a of accountIds()) m.accounts[a].presets = (m.accounts[a].presets || []).map((x) => (x === p ? v : x));
                  if (ST.target === `preset:${p}`) ST.target = `preset:${v}`;
                  close(); commit();
                })]);
              }, 'text small'),
              btn('Delete', async () => {
                const ok = await window.Games.play({ level: 2, title: `Delete the preset ${p}?`, lines: [`Its ${n} keep rule(s) stop protecting every account that uses it.`], verify: async () => ({ ok: true }) });
                if (!ok) return;
                delete m.presets[p];
                for (const a of accountIds()) m.accounts[a].presets = (m.accounts[a].presets || []).filter((x) => x !== p);
                commit();
              }, 'text small danger')));
        }))) : h('div.empty', ic('box', 34), h('b', 'No presets yet'), h('span.muted', 'Create one to share keep rules between accounts.')));
    }

    // ===== Resource types =====
    function types() {
      const all = (S.types.types || []).slice().sort();
      ST.typeScope = ST.typeScope || 'all';
      const rt = ST.typeScope === 'all' ? m.resourceTypes : (m.accounts[activeAcct()].resourceTypes = m.accounts[activeAcct()].resourceTypes || { includes: [], excludes: [] });
      rt.includes = rt.includes || []; rt.excludes = rt.excludes || [];
      const state = (t) => (rt.includes.includes(t) ? 'only' : rt.excludes.includes(t) ? 'never' : 'auto');
      const setState = (t, s) => { rt.includes = rt.includes.filter((x) => x !== t); rt.excludes = rt.excludes.filter((x) => x !== t); if (s === 'only') rt.includes.push(t); if (s === 'never') rt.excludes.push(t); };
      const svcMap = S.types.services || {};
      const service = (t) => svcMap[t] || (/^([A-Z0-9]+(?=[A-Z][a-z])|[A-Z][a-z0-9]+)/.exec(t) || [t])[0].toLowerCase();
      const grid = h('div');
      let shownN = all.length;
      const q = window.UI.searchx({ placeholder: 'Search resource types or services', sample: () => all.filter((x, i) => i % Math.max(1, Math.floor(all.length / 10)) === 0).slice(0, 10), onchange: () => { ST.typeQ = q.value(); draw(); }, count: () => [shownN, all.length] });
      const draw = () => {
        const f = q.value();
        const shown = f ? all.filter((t) => q.test(t) || q.test(service(t))) : all;
        shownN = shown.length;
        const bySvc = {};
        for (const t of shown) (bySvc[service(t)] = bySvc[service(t)] || []).push(t);
        const groups = Object.entries(bySvc).sort(([a], [b]) => a.localeCompare(b));
        grid.replaceChildren(h('div.muted.small', `${shown.length} of ${all.length} types in ${groups.length} services. Tap a service to open it.`), ...groups.map(([svc, list]) => h('details.svcgroup', { open: !!f || list.some((t) => state(t) !== 'auto') },
          h('summary.rghead', h('b', svc.toUpperCase()), h('span.count', `${list.length}`), list.some((t) => state(t) === 'only') ? h('span.pill.ok', 'only') : null, list.some((t) => state(t) === 'never') ? h('span.pill.err', 'never') : null, h('span.grow'),
            h('button.btn.text.small', { onclick: (e) => { e.preventDefault(); list.forEach((t) => setState(t, 'only')); commit(); } }, 'Only these'),
            h('button.btn.text.small', { onclick: (e) => { e.preventDefault(); list.forEach((t) => setState(t, 'never')); commit(); } }, 'Never'),
            h('button.btn.text.small', { onclick: (e) => { e.preventDefault(); list.forEach((t) => setState(t, 'auto')); commit(); } }, 'Reset')),
          h('div.chips', list.map((t) => {
            const s = state(t);
            return h('button.tri.' + s, { type: 'button', title: `${t}: ${s === 'auto' ? 'follows the default' : s === 'only' ? 'only these run' : 'never touched'}. Tap to change.`, 'aria-label': `${t}, ${s}`, onclick: () => { setState(t, { auto: 'only', only: 'never', never: 'auto' }[s]); commit(); } }, h('i'), t);
          })))));
      };
      if (ST.typeQ) q.input.value = ST.typeQ;
      draw();
      const alts = Object.entries(S.meta.alternatives || {});
      return h('div.stack',
        h('section.card',
          h('div.cardhead', h('h2', 'Which resource types run'), h('span.grow'), window.UI.seg([['all', 'Every account'], ['acct', `Account ${activeAcct()}`]], ST.typeScope, (v) => { ST.typeScope = v; drawTab(); }, 'Scope')),
          h('div.trilegend', h('span.tri.auto', h('i'), 'Default'), h('span.tri.only', h('i'), 'Only these'), h('span.tri.never', h('i'), 'Never')),
          h('div.chips', h('span.pill.ok', `${rt.includes.length} only`), h('span.pill.err', `${rt.excludes.length} never`), h('span.muted.small', rt.includes.length ? 'With any “only” types set, every other type is skipped.' : 'No “only” types: every type runs except the “never” ones.')),
          q.el, all.length ? grid : h('p.muted', 'Install aws-nuke to list resource types.')),
        h('section.card',
          h('div.cardhead', h('h2', 'Cloud Control alternatives'), h('span.count', String(m.resourceTypes.alternatives.length))),
          h('p.muted', 'Some types can be deleted through the AWS Cloud Control API instead. When switched on, the Cloud Control version replaces the built-in one, and fewer properties are available for keep rules.'),
          h('div.altgrid', alts.map(([native, cc]) => {
            const on = m.resourceTypes.alternatives.includes(cc);
            return h('div.altcard' + (on ? '.on' : ''), h('div', h('b', native), h('div.mono.small', cc)), h('div.altarrow', on ? '→ Cloud Control' : '→ built-in'),
              window.UI.toggle('', on, (v) => { m.resourceTypes.alternatives = v ? [...new Set([...m.resourceTypes.alternatives, cc])] : m.resourceTypes.alternatives.filter((x) => x !== cc); commit(); }));
          }))));
    }

    // ===== Resource settings =====
    function settings() {
      const grid = h('div.setgrid');
      const setTypes = Object.keys(S.meta.settings || {});
      const q = window.UI.searchx({ placeholder: 'Find a resource type or setting', sample: () => setTypes.slice(0, 10), onchange: () => { ST.setQ = q.value(); draw(); }, count: () => [setTypes.filter((t) => q.test(t + ' ' + (S.meta.settings[t] || []).join(' '))).length, setTypes.length] });
      const draw = () => {
        grid.replaceChildren(...Object.entries(S.meta.settings || {}).filter(([t, list]) => !q.value() || q.test(t + ' ' + list.join(' '))).map(([t, list]) => {
          const cur = m.settings[t] || {};
          const onCount = list.filter((k) => cur[k]).length;
          return h('section.card.setcard' + (onCount ? '.armed' : ''),
            h('div.cardhead', h('div.picon', ic('gear', 20)), h('h2', t), onCount ? h('span.pill.warn', `${onCount} on`) : null),
            list.map((k) => {
              const [label, text, danger] = SETTING_TEXT[k] || [k, '', false];
              const sw = window.UI.toggle(label, !!cur[k], async (v) => {
                if (v && danger) {
                  const ok = await window.Games.play({ level: 2, title: `${label} for ${t}?`, lines: [text, 'Protected resources in scope can then be deleted.'], verify: async () => ({ ok: true }) });
                  if (!ok) return drawTab();
                }
                const s = (m.settings[t] = m.settings[t] || {});
                if (v) s[k] = true; else delete s[k];
                if (!Object.keys(s).length) delete m.settings[t];
                commit();
              });
              return h('div.setrow', danger ? guard(sw) : sw, h('div.muted.small', text, danger ? h('span.pill.err', 'removes a safeguard') : null));
            }));
        }));
      };
      if (ST.setQ) q.input.value = ST.setQ;
      draw();
      return h('div.stack', h('section.card', h('h2', 'Resource settings'), h('p.muted', 'Some resources protect themselves from deletion. These switches tell aws-nuke what it may do about that. Anything marked “removes a safeguard” asks you to confirm.'), q.el), grid);
    }

    // ===== Endpoints =====
    function endpoints() {
      const SERVICES = ['acm', 'autoscaling', 'cloudformation', 'cloudwatch', 'dynamodb', 'ec2', 'ecr', 'ecs', 'efs', 'eks', 'elasticache', 'elbv2', 'emr', 'iam', 'kms', 'lambda', 'logs', 'rds', 'route53', 's3', 'sns', 'sqs', 'sts'];
      const epBox = (list) => h('div.stack', listSearch('epQ', 'Search endpoint groups by region, service or URL', list), list);
      return h('div.stack',
        h('section.card', h('h2', 'Custom endpoints'), h('p.muted', 'Point aws-nuke at non-default endpoints, for example a local test stack or an S3-compatible appliance. Each group needs a region name, which is also added to your regions.'),
          btn('Add endpoint group', () => { const r = `custom-${m.endpoints.length + 1}`; m.endpoints.push({ region: r, tlsInsecureSkipVerify: false, services: [{ service: 'ec2', url: 'https://' }] }); if (!m.regions.includes('all') && !m.regions.includes(r)) m.regions.push(r); commit(); }, 'tonal', 'server')),
        h('datalist#svc-list', SERVICES.map((s) => h('option', { value: s }))),
        m.endpoints.length ? epBox(h('div.stack', m.endpoints.map((ep, n) => h('section.card.epcard', { 'data-q': `${ep.region} ${ep.tlsInsecureSkipVerify ? 'tls skipped' : ''} ${ep.services.map((x) => `${x.service} ${x.url}`).join(' ')}` },
          h('div.cardhead', h('div.picon', ic('server', 20)), field('Region name', h('input', { value: ep.region, 'aria-label': 'Region name', onchange: (e) => { const old = ep.region; ep.region = e.target.value.trim(); m.regions = m.regions.map((r) => (r === old ? ep.region : r)); commit(); } })), h('span.grow'),
            guard(window.UI.toggle('Skip TLS certificate checks', !!ep.tlsInsecureSkipVerify, async (v) => {
              if (v) { const ok = await window.Games.play({ level: 2, title: 'Skip TLS certificate checks?', lines: ['Only for test endpoints you control. Traffic could be intercepted.'], verify: async () => ({ ok: true }) }); if (!ok) return drawTab(); }
              ep.tlsInsecureSkipVerify = v; commit();
            })),
            btn('Remove group', () => { m.endpoints.splice(n, 1); m.regions = m.regions.filter((r) => r !== ep.region); commit(); }, 'text small danger')),
          h('table', h('thead', h('tr', h('th', 'Service'), h('th', 'URL'), h('th', ''))),
            h('tbody', ep.services.map((s, k) => h('tr',
              h('td', h('input', { value: s.service, list: 'svc-list', 'aria-label': 'Service', onchange: (e) => { s.service = e.target.value.trim(); commit(false); } })),
              h('td', h('input.mono', { value: s.url, 'aria-label': 'URL', onchange: (e) => { s.url = e.target.value.trim(); commit(false); } })),
              h('td', h('button.btn.text.small', { onclick: () => { ep.services.splice(k, 1); commit(); } }, 'Remove')))))),
          btn('Add service', () => { ep.services.push({ service: '', url: 'https://' }); commit(); }, 'text small'))))) : null);
    }

    // ===== Run engine =====
    function engine() {
      const ro = m.runOptions;
      const set = (k) => (v) => { ro[k] = v; commit(false); };
      return h('div.row',
        h('section.card.stack', { 'data-info': 'studio.engine' },
          h('h2', 'Behaviour'),
          window.UI.toggle('Wait on dependencies: delete things in a safe order (recommended)', ro.waitOnDependencies !== false, (v) => { ro.waitOnDependencies = v; commit(); }),
          window.UI.toggle('Filter groups: rules with different group names must all match', !!ro.filterGroups, (v) => { ro.filterGroups = v; commit(); }),
          window.UI.toggle('Quiet: hide resources that are kept from the log', !!ro.quiet, (v) => { ro.quiet = v; commit(); }),
          h('div', h('div.muted.small', 'Log detail'), window.UI.dial([['error', 'Errors'], ['warn', 'Warnings'], ['info', 'Normal'], ['debug', 'Debug'], ['trace', 'Trace']], ro.logLevel || 'info', set('logLevel'), 'Log detail'))),
        h('section.card.stack',
          h('h2', 'Timing and limits'),
          slider('Retries while waiting for deletions', 0, 100, 1, ro.maxWaitRetries || 0, (v) => (v ? `${v}` : 'aws-nuke default'), set('maxWaitRetries')),
          slider('Parallel scans', 1, 64, 1, ro.parallelQueries || 16, (v) => `${v} at once`, set('parallelQueries')),
          slider('Pause between deletion rounds', 1, 60, 1, ro.runSleepDelay || 5, (v) => `${v} s`, set('runSleepDelay')),
          slider('Countdown before a real run starts', 3, 30, 1, ro.promptDelay || 3, (v) => `${v} s`, set('promptDelay')),
          h('p.muted.small', 'Parallel scans above 16 can hit AWS rate limits. These settings are saved with the config and apply to every run started from this app.')));
    }

    function drawYaml() {
      yamlBox.replaceChildren(h('section.card', { 'data-info': 'studio.yaml' },
        h('div.cardhead', h('h2', 'Generated aws-nuke config'), h('span.grow'),
          btn('Copy', async () => { try { await navigator.clipboard.writeText(lastYaml); toast('Copied.'); } catch { toast('Copy is not available here. Use Export YAML.'); } }, 'tonal small', 'doc'),
          btn('Export YAML', exportYaml, 'tonal small', 'down')),
        lastErrors.length ? h('div.err-text', { role: 'alert' }, lastErrors.map((e) => h('div', '• ' + e))) : null,
        lastYaml ? yamlView(lastYaml) : h('p.muted', 'The YAML appears once the config is valid.')));
    }

    shell('Config studio', 'Every aws-nuke option as a control. The YAML is written for you.', [header, blank, tabBar, pane]);
    drawTab();
    refresh();
  }

  window.Studio = { render };
})();
