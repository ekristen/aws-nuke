'use strict';
// Extensions manager screen, the consent prompt, and the panels that show extension output on
// the Results and Config studio screens. Every answer is labelled with the extension it came from.
// The server decides what each extension receives; this screen only asks and shows.
(function () {
  const { h, ic, api, toast } = window.UI;
  const X = window.ExtCore;
  const App = () => window.App;
  const searchx = (o) => (window.Shell && window.Shell.searchx ? window.Shell.searchx(o) : window.UI.searchx(o));
  const reduced = () => !!(App().S.prefs.reduceMotion || (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches));
  const STATES = {
    on: ['On', 'ok'], off: ['Off', 'dark'], consent: ['Needs your consent', 'warn'], error: ['Manifest error', 'alarm'], 'master-off': ['Held by the master switch', 'dark'],
  };
  const VS = { q: null, out: {}, busy: {} };
  let data = null;

  async function load(method, url, body) { data = await api(method || 'GET', url || '/api/extensions', body); return data; }

  // ---------- Small parts ----------
  const seg7 = (text, label) => h('div.seg7.xseg', { role: 'group', 'aria-label': `${label}: ${text}` }, h('span.digits', { 'aria-hidden': 'true' }, text), h('span.s7lbl', { 'aria-hidden': 'true' }, label));
  const lamp = (state) => { const [label, tone] = STATES[state] || STATES.off; return h('span.xlamp.' + tone, { role: 'img', 'aria-label': `Status: ${label}`, title: label }); };
  const pad = (n, w) => String(Math.max(0, Math.min(Number(n) || 0, 10 ** w - 1))).padStart(w, '0');
  const chip = (label, title, on) => h('span.xchip' + (on ? '.on' : ''), { title }, label);
  const permChips = (e) => h('div.xchips', { role: 'list', 'aria-label': 'Permissions' }, e.permissions.length ? e.permissions.map((p) => h('span', { role: 'listitem' }, chip(X.PERMISSIONS[p].label, X.PERMISSIONS[p].what + (e.granted.includes(p) ? ' (allowed)' : ' (not allowed yet)'), e.granted.includes(p)))) : h('span.muted.small', 'Asks for no permissions'));
  const hookChips = (e) => h('div.xchips', { role: 'list', 'aria-label': 'Hooks' }, e.hooks.map((k) => h('span', { role: 'listitem' }, chip(X.HOOKS[k].label, X.HOOKS[k].what, true))));
  const lineOf = (e) => [e.name, e.id, e.version, e.description, e.author, e.state, (e.hooks || []).join(' '), (e.permissions || []).join(' '), e.builtIn ? 'built-in' : 'added', (e.errors || []).join(' ')].join(' ');
  const when = (ms) => window.UI.time(ms);

  // ---------- Consent prompt ----------
  // Resolves true when the user allows exactly what the extension asks for.
  function consentDialog(e) {
    return new Promise((resolve) => {
      const c = e.consent || { reason: 'new', added: e.permissions, removed: [] };
      const prev = document.activeElement;
      const headline = c.reason === 'new' ? `Allow ${e.name} ${e.version}?` : `${e.name} changed. Allow version ${e.version}?`;
      const permRow = (p) => h('li.xperm' + (c.added.includes(p) ? '.new' : ''), h('b', X.PERMISSIONS[p].label), c.added.includes(p) && c.reason !== 'new' ? h('span.pill.warn', 'New') : null, h('div.muted.small', X.PERMISSIONS[p].what));
      let done = false;
      const finish = (v) => { if (done) return; done = true; box.remove(); if (prev && prev.focus && document.contains(prev)) prev.focus(); resolve(v); };
      const allowBtn = App().btn(`Allow and turn on`, () => finish(true), '', 'check');
      const box = h('div.modalwrap.dmodal.xconsent', { role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'xc-title', 'aria-describedby': 'xc-desc' },
        h('div.modal.card', { 'data-info': 'ext.consent' },
          h('h2#xc-title', headline),
          h('div#xc-desc.stack',
            h('p', c.reason === 'new' ? `${e.builtIn ? 'This built-in extension' : 'This extension'} stays off until you allow exactly what it asks for.`
              : c.reason === 'version' ? `It was updated from version ${c.from} to ${e.version}. Its permissions are the same, but it is a different program now.`
                : `It was updated from version ${c.from || 'an earlier version'} to ${e.version} and its permissions changed.`),
            h('div.muted.small', `Hooks: ${e.hooks.map((k) => X.HOOKS[k].label).join(', ')}. Program: ${e.entry.command} ${e.entry.args.join(' ')}`.trim()),
            e.permissions.length ? h('ul.xperms', e.permissions.map(permRow)) : h('p.muted', 'It asks for no permissions, so it receives no data.'),
            c.removed.length ? h('p.muted.small', `No longer asks for: ${c.removed.map((p) => X.PERMISSIONS[p] ? X.PERMISSIONS[p].label : p).join(', ')}.`) : null,
            h('div.notice.xlimits', ic('shield', 18), h('div', h('b', 'What the app enforces: '), 'it only sends the data these permissions cover, removes credentials and secret-looking values first, stops the program after its time limit and refuses oversize or malformed answers. ',
              h('b', 'What it cannot enforce: '), 'an extension is a program running as you on this computer, so it could read your files by itself. Only allow extensions you trust.'))),
          h('div.row.end.dactions', App().btn('Cancel', () => finish(false), 'outline'), allowBtn)));
      box.addEventListener('keydown', (ev) => {
        if (ev.key === 'Escape') { ev.stopPropagation(); finish(false); }
        if (ev.key === 'Tab') {
          const f = [...box.querySelectorAll('button, [tabindex]:not([tabindex="-1"])')].filter((x) => !x.disabled);
          if (!f.length) return;
          if (ev.shiftKey && document.activeElement === f[0]) { ev.preventDefault(); f[f.length - 1].focus(); } else if (!ev.shiftKey && document.activeElement === f[f.length - 1]) { ev.preventDefault(); f[0].focus(); }
        }
      });
      box.addEventListener('click', (ev) => { if (ev.target === box) finish(false); });
      document.body.append(box);
      if (window.Help) window.Help.decorate(box);
      allowBtn.focus();
    });
  }

  // Turns one extension on or off, asking for consent when it is due.
  async function setEnabled(e, on) {
    try {
      if (on && e.consent && e.consent.needed) {
        if (!(await consentDialog(e))) { toast(`${e.name} stays off. Nothing was allowed.`); return false; }
        await load('POST', '/api/extensions/enable', { id: e.id, enabled: true, allow: { version: e.version, permissions: e.permissions } });
      } else await load('POST', '/api/extensions/enable', { id: e.id, enabled: on });
      toast(on ? `${e.name} is on.` : `${e.name} is off.`);
      return true;
    } catch (x) { toast(x.message, 'error'); return false; }
  }

  // ---------- Showing answers ----------
  const LEVEL = { info: ['Note', 'acc'], warn: ['Warning', 'warn'], error: ['Problem', 'err'] };
  function mdBlock(text) {
    const MD = window.Markdown;
    const box = h('div.xmd');
    if (!MD) { box.append(h('pre', text)); return box; }
    // Links in extension output are shown as plain text, never opened.
    const el = (tag, attrs, kids) => h(tag === 'a' ? 'span' : tag, Object.fromEntries(Object.entries(attrs || {}).filter(([k]) => !['href', 'target', 'data-ext', 'data-doc'].includes(k))), ...(kids || []));
    try { box.append(...MD.render(MD.parse(text), el, {}).filter(Boolean)); } catch { box.replaceChildren(h('pre', text)); }
    return box;
  }
  function download(name, text, mime) {
    const url = URL.createObjectURL(new Blob([text], { type: `${mime || 'text/plain'};charset=utf-8` }));
    const a = h('a', { href: url, download: name, hidden: true });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  }
  // One labelled block per extension answer. Failures are named and explained in plain words.
  function renderResult(r) {
    const head = h('div.xfrom', ic('terminal', 16), h('b', `From extension: ${r.name}`), h('span.mono.small', r.version || ''), r.builtIn ? h('span.pill.acc', 'Built-in') : h('span.pill', 'Added by you'), r.test ? h('span.pill.warn', 'Test with sample data') : null, h('span.grow'),
      r.ok ? h('span.mono.small', `${r.ms} ms`) : null);
    if (!r.ok) return h('section.xresult.fail', { role: 'alert' }, head, h('p.err-text', r.error));
    const res = r.result || {};
    const notes = [];
    if (r.redacted && (r.redacted.fields || r.redacted.values)) notes.push(`Before it saw the data, the app removed ${r.redacted.fields} secret-looking field${r.redacted.fields === 1 ? '' : 's'} and ${r.redacted.values} secret-looking value${r.redacted.values === 1 ? '' : 's'}.`);
    if (r.truncated) notes.push(`It received the first ${r.truncated.sent} of ${r.truncated.total} items; the rest did not fit the request limit.`);
    if (r.dropped && r.dropped.length) notes.push(`Ignored from its answer: ${r.dropped.join(', ')}.`);
    const body = [];
    if (res.findings) {
      body.push(res.findings.length ? h('ul.xfindings', res.findings.map((f) => h('li.xfinding.' + f.level, h('span.pill.' + LEVEL[f.level][1], LEVEL[f.level][0]), h('div.grow', h('div', f.message), f.item ? h('div.mono.small.muted', `${f.item.type} · ${f.item.id} · ${f.item.region}`) : null, f.path ? h('div.mono.small.muted', f.path) : null),
        f.hint ? h('span.xhint', f.hint) : null))) : h('p.muted', 'No findings.'));
    }
    if (res.notes) body.push(h('p.xnotes', res.notes));
    if (res.title) body.push(h('h3', res.title));
    if (res.text) body.push(mdBlock(res.text));
    if (res.table) body.push(h('div.xtable', h('table', h('thead', h('tr', res.table.columns.map((c) => h('th', c)))), h('tbody', res.table.rows.slice(0, 300).map((row) => h('tr', row.map((c) => h('td', String(c)))))))), res.table.rows.length > 300 ? h('p.muted.small', `Showing 300 of ${res.table.rows.length} rows.`) : null);
    if (r.hook === 'export.format' && typeof res.text === 'string') {
      const name = res.fileName || 'export.txt';
      body.push(h('div.row.tight', { style: { alignItems: 'center', gap: '10px' } }, h('span', `${name} is ready (${new Blob([res.text]).size} bytes).`), App().btn('Save file', () => download(name, res.text, res.mime), 'outline small', 'down')));
    }
    if (res.notify) toast(`${r.name}: ${res.notify}`);
    return h('section.xresult', head, ...body, notes.length ? h('div.muted.small.xnote', notes.join(' ')) : null);
  }
  const EXT_PRESETS = [
    { title: 'Plan review', icon: 'shield', what: 'Reads the dry-run plan and adds warnings before a run.', sets: ['Hook plan.review', 'Permission read-plan'], value: { how: 'Copy docs/extensions/samples/node-region-count into the extensions folder, then press Reload.' } },
    { title: 'Results summary', icon: 'doc', what: 'Turns results into a short summary or table.', sets: ['Hook results.summary', 'Permission read-results'], value: { how: 'Start from the built-in Markdown summary extension: copy its folder, rename the id, then press Reload.' } },
    { title: 'Config check', icon: 'check', what: 'Looks at the config and lists problems.', sets: ['Hook config.lint', 'Permission read-config'], value: { how: 'Copy docs/extensions/samples/python-region-guard into the extensions folder, then press Reload.' } },
  ];
  function renderResults(out, emptyText) {
    if (out.masterOff) return [h('p.muted', 'All extensions are switched off by the master switch on the Extensions screen.')];
    if (!out.results.length) return [h('p.muted', emptyText || 'No extension that is on handles this.')];
    return out.results.map(renderResult);
  }

  // ---------- The manager screen ----------
  function extCard(e, redraw) {
    const [stateLabel] = STATES[e.state] || STATES.off;
    const out = h('div.xout', { 'aria-live': 'polite' }, VS.out[e.key] || null);
    const last = (e.runs || [])[0];
    const kids = [
      h('div.xhead', lamp(e.state), h('div.grow', h('h3', e.name), h('div.muted.small.mono', e.id ? `${e.id} · ${e.version}` : `folder ${e.folderName}`)),
        e.builtIn ? h('span.pill.acc', 'Built-in') : e.overridesBuiltIn ? h('span.pill.warn', 'Replaces the built-in') : h('span.pill', 'Added by you'),
        seg7(last ? pad(last.ms, 5) : '-----', 'Last run ms')),
      h('div.xstate', h('b', stateLabel), e.state === 'consent' ? ` · ${e.consent.reason === 'new' ? 'Allow its permissions to turn it on.' : `Changed since you allowed version ${e.consent.from || ''}. Allow it again to turn it on.`}` : ''),
    ];
    if (!e.valid) {
      kids.push(h('p.muted.small.mono', e.folder), h('ul.err-text.xerrs', e.errors.map((x) => h('li', x))));
      if (!e.builtIn) kids.push(h('div.row.tight', App().btn('Remove folder', () => remove(e, redraw), 'text small', 'x')));
      return h('article.xcard.' + e.state, { 'data-key': e.key }, ...kids);
    }
    kids.push(h('p.xdesc', e.description), h('div.xgrid', h('div', h('div.s7lbl', 'Hooks'), hookChips(e)), h('div', h('div.s7lbl', 'Permissions'), permChips(e))));
    if (e.exports.length) kids.push(h('div.muted.small', `Adds export formats: ${e.exports.map((x) => `${x.label} (.${x.extension})`).join(', ')}`));
    const sw = window.UI.toggle(e.enabled ? 'On' : 'Off', e.enabled, async (v) => { const ok = await setEnabled(e, v); if (!ok) { input.checked = e.enabled; return; } redraw(); });
    sw.classList.add('guarded');
    sw.title = 'Guarded: lift the cover to flip';
    const input = sw.querySelector('input');
    input.setAttribute('aria-label', `Turn ${e.name} on or off`);
    const hookPick = e.hooks.length > 1 ? window.UI.pick(e.hooks.map((k) => [k, X.HOOKS[k].label]), e.hooks[0], () => {}, `Hook to test for ${e.name}`) : null;
    const testBtn = App().btn('Test with sample data', async () => {
      const hook = hookPick ? hookPick.value : e.hooks[0];
      if (e.consent.needed) {
        if (!(await consentDialog(e))) return toast('Not tested. It needs your consent first.');
        try { await load('POST', '/api/extensions/enable', { id: e.id, enabled: true, allow: { version: e.version, permissions: e.permissions } }); } catch (x) { return toast(x.message, 'error'); }
      }
      testBtn.disabled = true;
      try {
        const r = await api('POST', '/api/extensions/test', { id: e.id, hook });
        VS.out[e.key] = renderResult(r);
        toast(r.ok ? `${e.name} answered in ${r.ms} ms.` : r.error, r.ok ? '' : 'error');
      } catch (x) { VS.out[e.key] = h('p.err-text', { role: 'alert' }, x.message); }
      await load();
      redraw();
    }, 'outline small', 'play');
    const actions = h('div.xactions', h('div', { 'data-info': 'ext.toggle' }, sw), h('div.row.tight', { 'data-info': 'ext.test', style: { alignItems: 'center', gap: '8px', flexWrap: 'wrap' } }, hookPick, testBtn),
      !e.builtIn ? App().btn('Remove', () => remove(e, redraw), 'text small', 'x') : null);
    kids.push(actions, out);
    if (e.runs && e.runs.length) {
      kids.push(h('details.xruns', h('summary', `Recent runs (${e.runs.length})`), h('ol', e.runs.map((r) => h('li' + (r.ok ? '' : '.fail'),
        h('div.row.tight', { style: { gap: '8px', flexWrap: 'wrap', alignItems: 'center' } }, h('span.xled.' + (r.ok ? 'ok' : 'alarm'), { 'aria-hidden': 'true' }), h('span.mono.small', when(r.at)), h('span', X.HOOKS[r.hook] ? X.HOOKS[r.hook].label : r.hook), r.test ? h('span.pill', 'Test') : null, h('span.mono.small', `${r.ms} ms`)),
        h('div.small' + (r.ok ? '.muted' : '.err-text'), r.ok ? r.summary : r.error),
        r.log && r.log.length ? h('pre.xlog', r.log.join('\n')) : null)))));
    }
    return h('article.xcard.' + e.state, { 'data-key': e.key }, ...kids);
  }

  async function remove(e, redraw) {
    const ok = window.confirm(`Remove ${e.name} from this computer? Its folder is deleted from the extensions folder. Built-in extensions are not affected.`);
    if (!ok) return;
    try { await load('POST', '/api/extensions/remove', { id: e.id || e.key }); toast(`${e.name} was removed.`); redraw(); } catch (x) { toast(x.message, 'error'); }
  }

  async function addFromFolder(pathInput, redraw) {
    const p = pathInput.value.trim();
    if (!p) { toast('Type the path of a folder that holds an extension.json.'); pathInput.focus(); return; }
    try { await load('POST', '/api/extensions/install', { path: p }); } catch (x) {
      if (!(x.data && x.data.needsReplace)) return toast(x.message, 'error');
      if (!window.confirm(x.message)) return toast('Nothing was replaced.');
      try { await load('POST', '/api/extensions/install', { path: p, replace: true }); } catch (y) { return toast(y.message, 'error'); }
    }
    pathInput.value = '';
    toast(`Added ${data.installed}. It stays off until you allow it.`);
    redraw();
  }

  async function view() {
    const A = App();
    try { await load(); } catch (x) {
      A.shell('Extensions', 'Add-on programs that review plans, check configs, summarize results and add export formats.', [A.card('Extensions are not available', h('p.err-text', x.message), A.btn('Try again', () => A.go('extensions'), 'outline', 'reset'))]);
      return;
    }
    const grid = h('div.xcards', { role: 'list', 'aria-label': 'Extensions' });
    const counts = h('div.xreadouts');
    const masterHost = h('div', { 'data-info': 'ext.master' });
    let shown = 0;
    const q = searchx({ placeholder: 'Search extensions by name, hook, permission or state', label: 'Search extensions', sample: () => data.extensions.slice(0, 10).map(lineOf), onchange: () => draw(), count: () => [shown, data.extensions.length] });
    VS.q = q;
    const pathInput = h('input', { type: 'text', placeholder: 'Folder that holds an extension.json', 'aria-label': 'Folder to add an extension from', spellcheck: 'false' });
    function draw() {
      const list = data.extensions.filter((e) => q.test(lineOf(e)));
      shown = list.length;
      const n = (f) => data.extensions.filter(f).length;
      counts.replaceChildren(seg7(pad(data.extensions.length, 2), 'Installed'), seg7(pad(n((e) => e.state === 'on'), 2), 'On'), seg7(pad(n((e) => e.state === 'consent'), 2), 'Consent'), seg7(pad(n((e) => e.state === 'error'), 2), 'Errors'));
      const m = window.UI.toggle(data.masterOff ? 'Master switch: every extension is held off' : 'Master switch: extensions may run', !data.masterOff, async (v) => {
        try { await load('POST', '/api/extensions/master', { off: !v }); toast(v ? 'Extensions that are on may run again.' : 'Every extension is held off. Nothing will be started.'); } catch (x) { toast(x.message, 'error'); }
        draw();
      });
      m.classList.add('guarded');
      m.querySelector('input').setAttribute('aria-label', 'Master switch for every extension');
      masterHost.replaceChildren(m);
      grid.replaceChildren(...(list.length ? list.map((e) => h('div', { role: 'listitem' }, extCard(e, draw))) : [data.extensions.length ? h('p.muted', 'No extension matches the search.') : (window.Tools && window.Tools.presets ? (window.Tools.registerPresets('extensions', EXT_PRESETS), window.Tools.presets('extensions', (v) => { if (window.UI.toast) window.UI.toast(v.how); }, { title: 'No extensions yet', text: 'The built-in extensions are missing from this install. These are the kinds you can add; each card says how.' })) : h('p.muted', 'No extensions yet.'))]));
      document.documentElement.classList.toggle('xcalm', reduced());
    }
    const openBtn = A.btn('Open folder', async () => {
      try {
        const r = await api('POST', '/api/extensions/open', {});
        folderLine.textContent = r.path;
        toast(r.opened ? 'Opened the extensions folder.' : `The extensions folder is ${r.path}`);
      } catch (x) { toast(x.message, 'error'); }
    }, 'outline small', 'box');
    const folderLine = h('span.mono.small.xpath', data.folder);
    const top = A.card('Extension control',
      h('div.xtop', counts, masterHost, h('div.row.tight', { style: { gap: '8px', flexWrap: 'wrap' } },
        A.btn('Reload', async () => { try { await load('POST', '/api/extensions/reload', {}); toast('Extensions reloaded from their folders.'); draw(); } catch (x) { toast(x.message, 'error'); } }, 'outline small', 'reset'), openBtn)),
      h('div.muted.small', 'Your extensions folder: ', folderLine),
      data.canInstall ? h('div.row.tight.xadd', { 'data-info': 'ext.add', style: { gap: '8px', alignItems: 'center', flexWrap: 'wrap' } }, h('label.field.grow', pathInput),
        data.canPick ? A.btn('Browse…', async () => { try { const r = await api('POST', '/api/extensions/pick', {}); if (r.path) pathInput.value = r.path; } catch (x) { toast(x.message, 'error'); } }, 'outline small', 'box') : null,
        A.btn('Add from folder', () => addFromFolder(pathInput, draw), 'small', 'down'))
        : h('p.muted.small', 'On a server, copy extension folders into the extensions folder above, then press Reload.'),
      h('p.muted.small', `Extensions are programs in any language. The app starts one only when its hook runs, speaks protocol ${data.protocol} with it over standard input and output, and stops it after ${Math.round(data.limits.timeoutMs / 1000)} seconds unless its manifest sets another limit. They never receive credentials. `,
        h('a.mdlink', { href: '#', onclick: (ev) => { ev.preventDefault(); if (window.Help) window.Help.openDoc('docs/extensions.md'); } }, 'How to write an extension')));
    A.shell('Extensions', 'Add-on programs that review plans, check configs, summarize results and add export formats.', [top, A.card(null, h('div', { 'data-info': 'ext.search' }, q.el), h('div', { style: { marginTop: '14px' } }, grid))]);
    draw();
  }

  // ---------- Panels on other screens ----------
  // Results screen: plan review (dry runs), summaries, and the export formats extensions add.
  function resultsPanel(o) {
    const items = o.items || [];
    const meta = o.meta || {};
    const out = h('div.xpanelout', { 'aria-live': 'polite' });
    const actions = h('div.row.tight', { style: { gap: '8px', flexWrap: 'wrap' } });
    const src = () => (o.runId ? { runId: o.runId } : { items, meta: { kind: meta.kind, real: !!meta.real, cloud: meta.cloud, startedAt: meta.startedAt, finishedAt: meta.finishedAt } });
    const run = async (hook, extra, label) => {
      out.replaceChildren(h('p.muted', `${label}: waiting for the extensions…`));
      try { const r = await api('POST', '/api/extensions/run', Object.assign({ hook }, src(), extra || {})); out.replaceChildren(...renderResults(r)); } catch (x) { out.replaceChildren(h('p.err-text', { role: 'alert' }, x.message)); }
    };
    api('GET', '/api/extensions').then((d) => {
      const live = d.extensions.filter((e) => e.state === 'on');
      const has = (hook) => live.some((e) => e.hooks.includes(hook));
      if (d.masterOff || !live.length) {
        actions.replaceChildren(h('span.muted', d.masterOff ? 'All extensions are switched off.' : 'No extension is on.'), App().btn('Open Extensions', () => App().go('extensions'), 'text small', 'terminal'));
        return;
      }
      actions.replaceChildren(...[
        !meta.real && has('plan.review') ? App().btn('Review the plan', () => run('plan.review', null, 'Plan review'), 'outline small', 'eye') : null,
        has('results.summary') ? App().btn('Summarize', () => run('results.summary', null, 'Summary'), 'outline small', 'list') : null,
        ...(d.exportFormats || []).map((f) => App().btn(`Export as ${f.label}`, () => run('export.format', { id: f.extensionId, format: f.id }, f.label), 'outline small', 'down')),
      ].filter(Boolean));
      if (!actions.children.length) actions.append(h('span.muted', 'The extensions that are on do not handle results.'));
    }).catch((x) => actions.replaceChildren(h('span.err-text', x.message)));
    return App().card('Extensions', h('p.muted.small', `Run your extensions on these ${items.length} resources. Each answer is labelled with the extension it came from.`), actions, out);
  }

  // Config studio: config checks on the saved config.
  function configPanel() {
    const out = h('div.xpanelout', { 'aria-live': 'polite' });
    const go = async () => {
      out.replaceChildren(h('p.muted', 'Checking the saved config…'));
      try { out.replaceChildren(...renderResults(await api('POST', '/api/extensions/run', { hook: 'config.lint' }), 'No extension that is on checks configs. Turn on Tag checker on the Extensions screen.')); } catch (x) { out.replaceChildren(h('p.err-text', { role: 'alert' }, x.message)); }
    };
    return App().card('Extension checks', h('p.muted.small', 'Runs the config checks of every extension that is on against your saved config. Save first to check your latest changes.'),
      h('div.row.tight', { style: { gap: '8px' } }, App().btn('Check the saved config', go, 'outline small', 'check'), App().btn('Extensions', () => App().go('extensions'), 'text small', 'terminal')), out);
  }
  function afterConfig() {
    const c = document.getElementById('content');
    if (c && !c.querySelector('.xconfigpanel')) { const p = configPanel(); p.classList.add('xconfigpanel'); c.append(p); }
  }

  // ---------- Command palette ----------
  function commands() {
    const A = App();
    return [
      { icon: 'terminal', label: 'Open Extensions', keys: 'extensions plugins add-ons manager', run: () => A.go('extensions') },
      { icon: 'reset', label: 'Reload extensions', keys: 'extensions reload rescan', run: async () => { try { await load('POST', '/api/extensions/reload', {}); toast(`Reloaded ${data.extensions.length} extensions.`); if (A.S.route === 'extensions') view(); } catch (x) { toast(x.message, 'error'); } } },
      { icon: 'box', label: 'Show the extensions folder', keys: 'extensions folder open', run: async () => { try { const r = await api('POST', '/api/extensions/open', {}); toast(r.opened ? 'Opened the extensions folder.' : `The extensions folder is ${r.path}`); } catch (x) { toast(x.message, 'error'); } } },
      { icon: 'x', label: 'Hold every extension off', keys: 'extensions master switch off disable', run: async () => { try { await load('POST', '/api/extensions/master', { off: true }); toast('Every extension is held off.'); if (A.S.route === 'extensions') view(); } catch (x) { toast(x.message, 'error'); } } },
      { icon: 'check', label: 'Let extensions run again', keys: 'extensions master switch on enable', run: async () => { try { await load('POST', '/api/extensions/master', { off: false }); toast('Extensions that are on may run again.'); if (A.S.route === 'extensions') view(); } catch (x) { toast(x.message, 'error'); } } },
    ];
  }

  window.Extensions = { view, resultsPanel, configPanel, afterConfig, commands, consentDialog, renderResult, renderResults };
})();
