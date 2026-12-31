'use strict';
// Pure helpers for the Tools module: blank-slate presets for the aws-nuke config, a line diff for
// the external editor's reload preview, and the checks a path drop helper runs on what was dropped.
// Shared by the browser, the server (which builds presets from the real defaults) and the tests.
(function (root, f) { if (typeof module === 'object' && module.exports) module.exports = f(); else root.ToolsCore = f(); })(typeof self !== 'undefined' ? self : this, function () {
  const clone = (x) => JSON.parse(JSON.stringify(x));

  // ---------- Presets ----------
  // Every config preset starts from `base`, the app's own empty model (config.emptyModel on the
  // server), so a preset and the shipped defaults can never disagree. `types` is the list of
  // resource types aws-nuke knows. `region` is the region a single-region sweep keeps.
  const KEEP_SIGN_IN = [
    ['IAMRole', { type: 'glob', value: 'AWSReservedSSO_*' }],
    ['IAMRole', { type: 'exact', value: 'OrganizationAccountAccessRole' }],
    ['IAMRolePolicyAttachment', { type: 'glob', value: 'AWSReservedSSO_*' }],
    ['IAMRolePolicyAttachment', { type: 'glob', value: 'OrganizationAccountAccessRole -> *' }],
  ];
  const KEEP_TAGGED = ['__global__', { property: 'tag:keep', type: 'In', values: ['true', 'yes'] }];

  function addFilter(model, accountId, type, rule) {
    const a = (model.accounts[accountId] = model.accounts[accountId] || { filters: {} });
    a.filters = a.filters || {};
    (a.filters[type] = a.filters[type] || []).push(clone(rule));
  }

  const CONFIG_PRESETS = [
    { id: 'defaults', icon: 'reset', title: 'Start from the shipped defaults', what: 'The same empty config a fresh install starts with. Nothing is kept by a rule, so add keep rules before a real run.',
      build: (m) => m },
    { id: 'sandbox', icon: 'shield', title: 'Sandbox account cleanup', what: 'Scans every enabled region and keeps the roles people sign in with, so you can still get back into the account afterwards.',
      build: (m, o) => { m.regions = ['all']; for (const [t, r] of KEEP_SIGN_IN) addFilter(m, o.accountId, t, r); return m; } },
    { id: 'tagged', icon: 'eye', title: 'Keep tagged resources', what: 'Keeps every resource tagged keep = true or keep = yes in the shipped default regions. Everything else in scope goes.',
      build: (m, o) => { addFilter(m, o.accountId, KEEP_TAGGED[0], KEEP_TAGGED[1]); return m; } },
    { id: 'region', icon: 'globe', title: 'Single region sweep', what: 'Limits the run to one region and leaves global resources such as IAM alone.',
      build: (m, o) => { m.regions = [o.region || (m.regions || []).find((r) => r !== 'global') || 'us-east-1']; return m; } },
    { id: 'noiam', icon: 'lock', title: 'Everything except IAM', what: 'Skips every IAM resource type, so users, roles, policies and keys are never touched.',
      build: (m, o) => { const iam = (o.types || []).filter((t) => /^IAM/.test(t)).sort(); m.resourceTypes = Object.assign({ includes: [], excludes: [], alternatives: [] }, m.resourceTypes); m.resourceTypes.excludes = [...new Set([...m.resourceTypes.excludes, ...iam])]; return m; } },
  ];

  // Lines that say exactly what a preset sets compared with the defaults.
  function describe(model, base, accountId) {
    const out = [];
    const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
    if (!same(model.regions, base.regions)) out.push(`Regions: ${model.regions.includes('all') ? 'every enabled region' : model.regions.join(', ')}`);
    else out.push(`Regions: ${model.regions.join(', ')} (the default)`);
    out.push(`Blocklist: ${(model.blocklist || []).join(', ')}${same(model.blocklist, base.blocklist) ? ' (the default placeholder; put a production account here)' : ''}`);
    out.push(`Target account: ${accountId || 'none yet'}`);
    let rules = 0;
    for (const a of Object.values(model.accounts || {})) for (const [t, list] of Object.entries(a.filters || {})) for (const f of list) {
      rules++;
      const o = typeof f === 'string' ? { type: 'exact', value: f } : f;
      out.push(`Keep ${t === '__global__' ? 'any resource' : t} where ${o.property || 'its name'} ${o.type === 'In' ? `is one of ${o.values.join(', ')}` : o.type === 'glob' ? `matches ${o.value}` : `is ${o.value}`}`);
    }
    if (!rules) out.push('Keep rules: none, so everything in scope would be deleted');
    const ex = ((model.resourceTypes || {}).excludes || []);
    if (ex.length) out.push(`Skipped resource types: ${ex.length} (${ex.slice(0, 4).join(', ')}${ex.length > 4 ? ', …' : ''})`);
    return out;
  }

  // -> [{ id, icon, title, what, sets: [lines], model }]
  function configPresets(o) {
    return CONFIG_PRESETS.map((p) => {
      const model = p.build(clone(o.base), o);
      return { id: p.id, icon: p.icon, title: p.title, what: p.what, sets: describe(model, o.base, o.accountId), model };
    });
  }

  // Keep-rule presets that add to the filters of one account or preset without touching anything else.
  const FILTER_PRESETS = [
    { id: 'sign-in', icon: 'shield', title: 'Keep the roles people sign in with', what: 'Adds rules that keep IAM Identity Center roles and OrganizationAccountAccessRole with their policy attachments.', rules: KEEP_SIGN_IN },
    { id: 'tagged', icon: 'eye', title: 'Keep tagged resources', what: 'Adds one rule that keeps any resource tagged keep = true or keep = yes.', rules: [KEEP_TAGGED] },
  ];
  function filterPresets() { return FILTER_PRESETS.map((p) => Object.assign({}, p, { rules: clone(p.rules), sets: p.rules.map(([t, r]) => `Keep ${t === '__global__' ? 'any resource' : t} where ${r.property || 'its name'} ${r.type === 'In' ? `is one of ${r.values.join(', ')}` : r.type === 'glob' ? `matches ${r.value}` : `is ${r.value}`}`) })); }
  function applyFilters(filters, preset) { for (const [t, r] of preset.rules) (filters[t] = filters[t] || []).push(clone(r)); return filters; }

  // True when a config holds no keep rules anywhere (accounts or shared presets).
  function hasNoRules(m) {
    const all = [...Object.values((m && m.accounts) || {}), ...Object.values((m && m.presets) || {})];
    return all.every((a) => !a || !a.filters || Object.values(a.filters).every((l) => !l || !l.length));
  }
  // True when a config is still exactly the shipped default (run options aside).
  function isDefault(m, base) {
    const strip = (x) => { const c = clone(x || {}); delete c.runOptions; delete c.cloud; for (const a of Object.values(c.accounts || {})) { if (a.filters && !Object.keys(a.filters).length) delete a.filters; } return c; };
    return canon(strip(m)) === canon(strip(base));
  }
  // JSON with object keys sorted at every level, so key order never makes two equal configs differ.
  function canon(x) {
    if (Array.isArray(x)) return `[${x.map(canon).join(',')}]`;
    if (x && typeof x === 'object') return `{${Object.keys(x).sort().map((k) => `${JSON.stringify(k)}:${canon(x[k])}`).join(',')}}`;
    return JSON.stringify(x === undefined ? null : x);
  }

  // ---------- Line diff (for the editor reload preview) ----------
  // -> [{ op: ' ' | '+' | '-', text }]. Common lines at both ends are trimmed first; the middle
  // uses a longest-common-subsequence table bounded to 1500 x 1500 lines, after which the rest
  // is shown as removed then added, which is still correct, only less tidy.
  function lineDiff(a, b) {
    const A = String(a).replace(/\r\n/g, '\n').split('\n');
    const B = String(b).replace(/\r\n/g, '\n').split('\n');
    let s = 0;
    while (s < A.length && s < B.length && A[s] === B[s]) s++;
    let e = 0;
    while (e < A.length - s && e < B.length - s && A[A.length - 1 - e] === B[B.length - 1 - e]) e++;
    const head = A.slice(0, s).map((text) => ({ op: ' ', text }));
    const tail = A.slice(A.length - e).map((text) => ({ op: ' ', text }));
    const a2 = A.slice(s, A.length - e); const b2 = B.slice(s, B.length - e);
    let mid = [];
    if (a2.length > 1500 || b2.length > 1500) mid = a2.map((text) => ({ op: '-', text })).concat(b2.map((text) => ({ op: '+', text })));
    else {
      const n = a2.length; const m = b2.length;
      const T = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
      for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) T[i][j] = a2[i] === b2[j] ? T[i + 1][j + 1] + 1 : Math.max(T[i + 1][j], T[i][j + 1]);
      let i = 0; let j = 0;
      while (i < n && j < m) {
        if (a2[i] === b2[j]) { mid.push({ op: ' ', text: a2[i] }); i++; j++; } else if (T[i + 1][j] >= T[i][j + 1]) { mid.push({ op: '-', text: a2[i] }); i++; } else { mid.push({ op: '+', text: b2[j] }); j++; }
      }
      while (i < n) mid.push({ op: '-', text: a2[i++] });
      while (j < m) mid.push({ op: '+', text: b2[j++] });
    }
    return head.concat(mid, tail);
  }
  const diffStats = (d) => ({ added: d.filter((x) => x.op === '+').length, removed: d.filter((x) => x.op === '-').length });

  // ---------- Path drop helper checks ----------
  // items: [{ path, name }] from a drop. kind: 'folder' | 'file'. ext: e.g. '.yaml' or ['.yaml', '.yml'].
  // -> { ok, path } or { ok: false, reason }. The server still confirms the path exists and its kind.
  function checkDropped(items, kind, ext) {
    if (!items || !items.length) return { ok: false, reason: 'Nothing was dropped.' };
    if (items.length > 1) return { ok: false, reason: `Drop exactly one ${kind}. You dropped ${items.length} items.` };
    const it = items[0];
    if (!it.path) return { ok: false, reason: 'This window cannot see where the dropped item lives. Use Browse, or paste the path into the box.' };
    const exts = [].concat(ext || []).map((x) => String(x).toLowerCase());
    if (kind === 'file' && exts.length && !exts.some((x) => it.path.toLowerCase().endsWith(x))) return { ok: false, reason: `This box takes a ${exts.join(' or ')} file. ${it.name || it.path} is not one.` };
    return { ok: true, path: it.path };
  }
  // A path dragged as text (for example from a file manager's address bar or a file:// link).
  function pathFromText(text) {
    const t = String(text || '').trim().split(/\r?\n/)[0].trim();
    if (!t) return null;
    if (/^file:\/\//i.test(t)) {
      try { const u = new URL(t); let p = decodeURIComponent(u.pathname); if (/^\/[A-Za-z]:/.test(p)) p = p.slice(1).replace(/\//g, '\\'); return u.host && !/^[A-Za-z]:/.test(p) ? `\\\\${u.host}${p.replace(/\//g, '\\')}` : p; } catch { return null; }
    }
    if (/^(\/|[A-Za-z]:[\\/]|\\\\|~[\\/])/.test(t)) return t.replace(/^"(.*)"$/, '$1');
    return null;
  }

  return { CONFIG_PRESETS, FILTER_PRESETS, configPresets, filterPresets, applyFilters, describe, hasNoRules, isDefault, lineDiff, diffStats, checkDropped, pathFromText };
});
