'use strict';
// Tools: the path drop helper beside every path box, the profile and save folder choice, the
// external editor for the config YAML, blank-slate presets, the Base64 toolkit page, and the job
// queue that lets scans wait their turn instead of being refused. Everything stays on this computer.
(function () {
  const { h, ic, api, toast, on } = window.UI;
  const App = () => window.App;
  const TC = window.ToolsCore;
  const B = window.B64;
  const prefs = () => App().S.prefs;
  const savePrefs = () => App().savePrefs();
  const calm = () => !!prefs().reduceMotion || (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  const btn = (label, fn, kind, icon, attrs) => { const b = h('button.btn' + (kind ? '.' + kind.split(' ').join('.') : ''), Object.assign({ type: 'button', onclick: fn }, attrs || {}), icon ? ic(icon, 18) : null, label); return b; };
  const isDesktop = () => { const st = App().S.state; return !st || st.mode !== 'web'; };
  const fill = (el, ...kids) => el.replaceChildren(...kids.flat(Infinity).filter((k) => k != null && k !== false));
  const searchx = (o) => (window.Shell && window.Shell.searchx ? window.Shell.searchx(o) : window.UI.searchx(o));

  // ---------- Modal ----------
  function modal(title, body, actions, opts = {}) {
    const opener = document.activeElement;
    const box = h('div.modalwrap.tl-wrap', { role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
      h('div.modal.card.tl-modal' + (opts.wide ? '.wide' : ''), h('div.cardhead', h('h2', title), h('span.grow'), h('button.btn.text.small', { type: 'button', 'aria-label': 'Close', onclick: () => close() }, ic('x', 16))), body, actions && actions.length ? h('div.row.end.tl-actions', actions) : null));
    const close = () => { box.remove(); document.removeEventListener('keydown', esc, true); if (opts.onclose) opts.onclose(); if (opener && opener.focus) opener.focus(); };
    const esc = (e) => { if (e.key === 'Escape' && document.body.contains(box)) { e.stopPropagation(); close(); } };
    document.addEventListener('keydown', esc, true);
    box.addEventListener('click', (e) => { if (e.target === box) close(); });
    document.body.append(box);
    const first = box.querySelector('input, textarea, select, button:not(.text)');
    if (first) setTimeout(() => first.focus(), 30);
    return close;
  }

  // ---------- Folder and file browser (when the system picker is not available) ----------
  function browseDialog({ kind = 'folder', ext, title, start }) {
    return new Promise((resolve) => {
      let cur = null; let done = false;
      const list = h('div.tl-fslist', { role: 'listbox', 'aria-label': kind === 'file' ? 'Files and folders' : 'Folders' });
      const crumbs = h('div.tl-crumbs');
      const rootsEl = h('div.chips');
      const err = h('div.err-text', { role: 'alert' });
      const q = searchx({ placeholder: kind === 'file' ? 'Search this folder' : 'Search folders here', label: 'Search this folder', sample: () => (cur ? cur.entries.slice(0, 10).map((e) => e.name) : []), onchange: () => draw(), count: () => [cur ? cur.entries.filter((e) => q.test(e.name)).length : 0, cur ? cur.entries.length : 0] });
      const finish = (v) => { if (done) return; done = true; close(); resolve(v); };
      async function load(p) {
        err.textContent = '';
        try { cur = await api('GET', `/api/tools/ls?path=${encodeURIComponent(p || '')}&kind=${kind}&ext=${encodeURIComponent([].concat(ext || []).join(','))}`); } catch (e) { err.textContent = e.message; return; }
        q.set('');
        draw();
      }
      function draw() {
        if (!cur) return;
        fill(crumbs, h('span.mono', cur.path));
        fill(rootsEl, ...cur.roots.map((r) => h('button.chip', { type: 'button', onclick: () => load(r) }, ic('box', 14), r)), cur.parent ? h('button.chip', { type: 'button', onclick: () => load(cur.parent) }, ic('reset', 14), 'Up one folder') : null);
        const rows = cur.entries.filter((e) => q.test(e.name));
        fill(list, ...(rows.length ? rows.map((e, i) => h('button.tl-fsrow' + (e.isDir ? '.dir' : ''), { type: 'button', role: 'option', 'data-i': i, tabindex: i === 0 ? '0' : '-1',
          onclick: () => (e.isDir ? load(e.path) : finish(e.path)),
          onkeydown: (ev) => { const all = [...list.querySelectorAll('.tl-fsrow')]; const k = all.indexOf(ev.currentTarget); if (ev.key === 'ArrowDown' && all[k + 1]) { ev.preventDefault(); all[k + 1].focus(); } if (ev.key === 'ArrowUp' && all[k - 1]) { ev.preventDefault(); all[k - 1].focus(); } if (ev.key === 'Backspace' && cur.parent) { ev.preventDefault(); load(cur.parent); } } },
        ic(e.isDir ? 'box' : 'doc', 16), h('span', e.name))) : [h('p.muted', cur.entries.length ? 'Nothing here matches the search.' : kind === 'file' ? 'No matching files or folders here.' : 'No folders inside this one.')]));
      }
      const close = modal(title || (kind === 'file' ? 'Choose a file' : 'Choose a folder'), h('div.stack', rootsEl, crumbs, q.el, list, err),
        [btn('Cancel', () => finish(null), 'text'), kind === 'folder' ? btn('Use this folder', () => finish(cur && cur.path), '', 'check') : null].filter(Boolean), { onclose: () => { if (!done) { done = true; resolve(null); } } });
      load(start || '');
    });
  }

  // ---------- Path box with its drop helper ----------
  // pathBox({ kind: 'folder' | 'file', ext, value, label, onchange(path), placeholder }) -> { el, value(), set(v), check() }
  // The box stays typeable, Browse stays the keyboard route, and the helper beside it takes one
  // dropped item of the right kind. The server confirms the path before anything is set.
  function pathBox(o = {}) {
    const kind = o.kind === 'file' ? 'file' : 'folder';
    const what = kind === 'file' ? `a file${o.ext ? ` (${[].concat(o.ext).join(', ')})` : ''}` : 'a folder';
    const input = h('input.tl-pathin', { value: o.value || '', placeholder: o.placeholder || (kind === 'file' ? 'Full path of the file' : 'Full path of the folder'), 'aria-label': o.label || (kind === 'file' ? 'File path' : 'Folder path'), spellcheck: 'false', autocomplete: 'off' });
    const status = h('div.tl-pathstatus', { role: 'status', 'aria-live': 'polite' });
    const drop = h('div.tl-drop', { tabindex: '-1', 'aria-hidden': 'false', title: `Drop ${what} here` }, ic('down', 18), h('span.tl-droplbl', kind === 'file' ? 'Drop a file' : 'Drop a folder'));
    let last = o.value || '';
    const setState = (s, text) => { drop.dataset.state = s; drop.querySelector('.tl-droplbl').textContent = text; };
    setState('idle', kind === 'file' ? 'Drop a file' : 'Drop a folder');
    const say = (ok, text) => { status.className = 'tl-pathstatus ' + (ok ? 'ok-text' : 'err-text'); status.textContent = text; };
    async function check(p, from) {
      if (!p) { say(false, 'No path yet.'); return null; }
      let r;
      try { r = await api('POST', '/api/tools/path-check', { path: p, kind, ext: o.ext, allowNew: !!o.allowNew }); } catch (e) { r = { ok: false, reason: e.message }; }
      if (!r.ok) {
        say(false, `${from === 'drop' ? 'Drop refused' : 'Not usable'}: ${r.reason}${from === 'drop' ? ' The box keeps its old value.' : ''}`);
        if (from === 'drop') { setState('bad', 'Refused'); setTimeout(() => setState('idle', kind === 'file' ? 'Drop a file' : 'Drop a folder'), 2600); }
        return null;
      }
      input.value = r.resolved; last = r.resolved;
      say(true, `${from === 'drop' ? 'Dropped' : r.exists === false ? 'New folder, made when applied' : 'Found'}: ${r.resolved}`);
      if (from === 'drop') { setState('good', 'Accepted'); setTimeout(() => setState('idle', kind === 'file' ? 'Drop a file' : 'Drop a folder'), 2600); }
      if (o.onchange) o.onchange(r.resolved);
      return r.resolved;
    }
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); check(input.value.trim(), 'type'); } });
    input.addEventListener('change', () => { if (input.value.trim() !== last) check(input.value.trim(), 'type'); });
    input.addEventListener('paste', () => setTimeout(() => check(input.value.trim(), 'paste'), 0));
    const browse = btn('Browse…', async () => {
      let r = null;
      try { r = await api('POST', '/api/tools/browse', { kind, ext: o.ext, title: o.label, start: input.value.trim() || undefined }); } catch (e) { say(false, e.message); return; }
      if (r && r.native) { if (r.cancelled) return; if (!r.ok) { say(false, r.reason); return; } check(r.resolved, 'browse'); return; }
      const picked = await browseDialog({ kind, ext: o.ext, title: o.label, start: input.value.trim() });
      if (picked) check(picked, 'browse');
    }, 'outline small', 'box', { 'aria-label': `Browse for ${what}` });
    // Drag and drop. The window-wide wording-file drop steps aside while the pointer is here.
    const html = document.documentElement;
    const over = (e) => { e.preventDefault(); e.stopPropagation(); html.classList.add('pathdrop-over'); if (drop.dataset.state === 'idle' || drop.dataset.state === 'over') setState('over', 'Release to use it'); };
    const leave = (e) => { e.stopPropagation(); html.classList.remove('pathdrop-over'); if (drop.dataset.state === 'over') setState('idle', kind === 'file' ? 'Drop a file' : 'Drop a folder'); };
    for (const t of [drop, input]) {
      t.addEventListener('dragenter', over); t.addEventListener('dragover', over); t.addEventListener('dragleave', leave);
      t.addEventListener('drop', (e) => {
        e.preventDefault(); e.stopPropagation(); html.classList.remove('pathdrop-over'); html.classList.remove('dropping');
        const files = [...(e.dataTransfer.files || [])];
        let items = files.map((f) => ({ name: f.name, path: window.materialNuke && window.materialNuke.pathForFile ? window.materialNuke.pathForFile(f) : '' }));
        if (!files.length) { const p = TC.pathFromText(e.dataTransfer.getData('text/uri-list') || e.dataTransfer.getData('text/plain')); if (p) items = [{ name: p, path: p }]; }
        const c = TC.checkDropped(items, kind, o.ext);
        if (!c.ok) { say(false, `Drop refused: ${c.reason} The box keeps its old value.`); setState('bad', 'Refused'); setTimeout(() => setState('idle', kind === 'file' ? 'Drop a file' : 'Drop a folder'), 2600); return; }
        check(c.path, 'drop');
      });
    }
    const el = h('div.tl-pathbox', { 'data-kind': kind }, h('div.tl-pathrow', input, browse, drop), status);
    return { el, input, value: () => input.value.trim(), set: (v) => { input.value = v || ''; last = input.value; }, check: () => check(input.value.trim(), 'type') };
  }

  // ---------- Profile folder and save folder ----------
  let foldersCache = null;
  async function folders(force) { if (!foldersCache || force) foldersCache = await api('GET', '/api/tools/folders'); return foldersCache; }

  function folderRow(which) {
    const box = h('div.tl-folder', h('div.muted.small', 'Reading…'));
    (async () => {
      let f;
      try { f = await folders(); } catch (e) { fill(box, h('div.err-text', e.message)); return; }
      const d = f[which];
      if (f.fixed) { fill(box, h('div.mono.small', d.current), h('p.muted.small', f.fixedReason)); return; }
      const lamps = h('div.annun.mini.tl-lamps', { role: 'list', 'aria-label': `${which === 'profile' ? 'Profile' : 'Save'} folder lights` },
        h('span' + (d.chosen ? '.ok' : ''), { role: 'listitem' }, d.chosen ? 'Chosen' : 'Default'),
        which === 'profile' ? h('span' + (d.pending ? '.warn' : ''), { role: 'listitem' }, d.pending ? 'Restart needed' : 'In use') : h('span' + (d.exists ? '.ok' : ''), { role: 'listitem' }, d.exists ? 'Exists' : 'Made on first save'),
        h('span' + (d.commits ? '.ok' : ''), { role: 'listitem' }, d.commits ? `${d.commits} versions` : 'No history yet'),
        which === 'profile' && d.problem ? h('span.alarm', { role: 'listitem' }, 'Not reachable') : null);
      fill(box,
        h('div.tl-fpath', h('span.muted.small', 'In use: '), h('span.mono', d.current)),
        which === 'profile' && d.pending ? h('div.notice.tl-note', ic('reset', 18), h('div.grow', `After a restart the app uses ${d.pending}.`), f.restart ? btn('Restart now', restart, 'small', 'reset') : h('span.muted.small', 'Close and start the app again to finish.')) : null,
        which === 'profile' && d.problem ? h('div.notice.err.tl-note', ic('alert', 18), h('div.grow', `${d.problem.reason} (${d.problem.path}) The app started on the default folder instead.`), btn('Point at it again', () => changeFolder(which, f, d.problem.path), 'small outline'), btn('Use the default', () => resetFolder(which), 'small text')) : null,
        h('div.tl-fpath', h('span.muted.small', 'Default: '), h('span.mono.small', d.defaultLabel), h('span.muted.small', ` → ${d.default}`)),
        lamps,
        h('div.row.tight.tl-fbtns', btn('Change…', () => changeFolder(which, f), 'outline small', 'box'), d.chosen ? btn('Reset to default', () => resetFolder(which), 'text small', 'reset') : null,
          d.previous ? btn('Remove the old folder…', () => removeOld(which, d.previous, d.current), 'text small danger', 'x') : null));
    })();
    return box;
  }
  const redrawSettings = () => { foldersCache = null; if (App().S.route === 'settings') App().VIEWS.settings(); };
  async function restart() {
    const r = await api('POST', '/api/tools/restart', {}).catch((e) => ({ ok: false, reason: e.message }));
    toast(r.ok ? 'Restarting…' : r.reason);
  }
  async function resetFolder(which) {
    const ok = await window.Games.play({ level: 1, title: `Go back to the default ${which} folder?`, lines: ['Nothing is deleted. The chosen folder keeps its files.', which === 'profile' ? 'It takes effect after a restart.' : 'New files are saved in the default folder.'], verify: async () => ({ ok: true }) });
    if (!ok) return;
    const r = await api('POST', '/api/tools/folders/reset', { which });
    toast(r.restartNeeded ? 'The default folder is used after a restart.' : `Using the default ${which} folder.`);
    redrawSettings();
  }
  async function removeOld(which, old, now) {
    const name = old.split(/[\\/]/).filter(Boolean).pop();
    const ok = await window.Games.play({ level: 2, title: `Remove the old ${which} folder?`, lines: [`${old} is deleted for good.`, `The data now lives in ${now} and was checked file by file when it moved.`], verify: async () => ({ ok: true }) });
    if (!ok) return;
    try { await api('POST', '/api/tools/folders/remove-old', { which, path: old, confirm: name }); toast('The old folder was removed.'); } catch (e) { toast(e.message); }
    redrawSettings();
  }
  function changeFolder(which, f, startPath) {
    const d = f[which];
    let action = 'move';
    const pb = pathBox({ kind: 'folder', allowNew: true, label: `New ${which} folder`, value: startPath || '', onchange: () => preview() });
    const out = h('div.tl-plan', { 'aria-live': 'polite' });
    const bar = h('div.bar', h('i', { style: { width: '0%' } }));
    const actions = window.UI.seg([['move', 'Move the data'], ['copy', 'Copy the data'], ['fresh', 'Start fresh']], 'move', (v) => { action = v; preview(); }, 'What happens to the data');
    let plan = null;
    async function preview() {
      plan = null; apply.disabled = true;
      if (!pb.value()) { fill(out, h('p.muted', 'Choose a folder with Browse, drop one on the helper, or type its path.')); return; }
      try { plan = await api('POST', '/api/tools/folders/check', { which, path: pb.value(), action }); } catch (e) { fill(out, h('div.err-text', e.message)); return; }
      if (!plan.ok) { fill(out, h('div.err-text', { role: 'alert' }, h('b', 'This folder cannot be used. Nothing changed.'), ...plan.reasons.map((r) => h('div', `• ${r}`)))); return; }
      fill(out, h('div.stack.tight',
        h('b', action === 'fresh' ? `Start fresh in ${plan.resolved}` : `${action === 'move' ? 'Move' : 'Copy'} ${plan.files} file${plan.files === 1 ? '' : 's'} (${B.fmtBytes(plan.needBytes)}) to ${plan.resolved}`),
        action !== 'fresh' && plan.sample.length ? h('div.muted.small.mono', plan.sample.join(' · ') + (plan.files > plan.sample.length ? ' …' : '')) : null,
        h('div.muted.small', action === 'move' ? `The old folder (${plan.current}) is kept until you remove it yourself, after the new copy is checked.` : action === 'copy' ? `The old folder (${plan.current}) stays as it is.` : 'Nothing is copied; the app starts with empty data in the new folder. The old folder stays as it is.'),
        plan.free != null ? h('div.muted.small', `${B.fmtBytes(plan.free)} free there.`) : null,
        which === 'profile' ? h('div.muted.small', 'The app switches to it after a restart, so nothing is half changed.') : null));
      apply.disabled = false;
    }
    const apply = btn('Apply', async () => {
      if (!plan || !plan.ok || apply.disabled) return;
      apply.disabled = true;
      bar.firstChild.style.width = '35%';
      out.append(h('div.muted.small', action === 'fresh' ? 'Preparing the folder…' : 'Copying and checking every file…'));
      let r;
      try { r = await api('POST', '/api/tools/folders/apply', { which, path: pb.value(), action }); } catch (e) { r = { ok: false, reasons: [e.message] }; }
      bar.firstChild.style.width = '100%';
      if (!r.ok) { fill(out, h('div.err-text', { role: 'alert' }, h('b', `Nothing changed. The old folder (${r.kept || d.current}) is still the one in use.`), ...(r.reasons || []).map((x) => h('div', `• ${x}`)), r.total ? h('div', `${r.copied} of ${r.total} files had copied; those copies were removed.${r.failedAt ? ` It stopped at ${r.failedAt}.` : ''}`) : null)); apply.disabled = false; return; }
      close();
      toast(`${action === 'fresh' ? 'Ready' : `${r.copied.files} files ${action === 'move' ? 'moved' : 'copied'} and checked`}: ${r.path}.${r.history && r.history.ok ? ' Local history is on there.' : ''}${r.restartNeeded ? ' Restart to use it.' : ''}`);
      redrawSettings();
      if (r.restartNeeded && f.restart) setTimeout(async () => { const go = await window.Games.play({ level: 1, title: 'Restart now to use the new folder?', lines: ['The app closes and opens again.'], verify: async () => ({ ok: true }) }); if (go) restart(); }, 300);
    }, '', 'check');
    apply.disabled = true;
    const close = modal(`Choose the ${which} folder`, h('div.stack', h('p.muted', which === 'profile' ? 'The profile folder holds settings, run history, saved account states and generated configs.' : 'The save folder is where the app writes files you ask it to keep, such as Base64 conversions.'), pb.el, h('div', h('div.muted.small', 'What happens to the data in the current folder'), actions), out, bar), [btn('Cancel', () => close(), 'text'), apply]);
    if (startPath) pb.check();
    preview();
  }

  // ---------- External editor ----------
  let edPoll = null;
  let edSeen = 0;
  function editorButton(getYaml, apply) {
    return btn('Open in editor', async () => {
      const yaml = getYaml();
      if (!yaml) return toast('Fix the config first; the editor gets the generated YAML.');
      try { const r = await api('POST', '/api/tools/editor/open', { yaml }); toast(`Opened in ${r.editor}. Save there and the change comes back here for you to check.`); edSeen = 0; watchEditor(apply); } catch (e) { toast(e.message); }
    }, 'tonal small', 'terminal', { 'data-info': 'tools.editor', title: 'Edit the generated YAML in your own editor' });
  }
  function watchEditor(apply) {
    clearInterval(edPoll);
    edPoll = setInterval(async () => {
      let s;
      try { s = await api('GET', '/api/tools/editor/status'); } catch { return; }
      if (!s.open) { clearInterval(edPoll); return; }
      if (s.error) { toast(s.error); clearInterval(edPoll); api('POST', '/api/tools/editor/close', {}); return; }
      if (s.version > edSeen && s.changed) { edSeen = s.version; reloadPrompt(s, apply); }
      else if (!s.running && !s.changed && s.version === 0 && Date.now() % 1 === 0) { /* keep watching: some editors return at once */ }
    }, 1500);
  }
  function reloadPrompt(s, apply) {
    const diff = TC.lineDiff(s.original, s.yaml);
    const st = TC.diffStats(diff);
    const view = h('pre.tl-diff', { 'aria-label': 'Changes from your editor' }, diff.filter((x, i, a) => x.op !== ' ' || (a[i - 1] && a[i - 1].op !== ' ') || (a[i + 1] && a[i + 1].op !== ' ')).slice(0, 400).map((x) => h('div.' + (x.op === '+' ? 'add' : x.op === '-' ? 'del' : 'ctx'), `${x.op} ${x.text}`)));
    const errs = h('div.err-text', { role: 'alert' });
    const close = modal('Your editor saved a change', h('div.stack', h('p.muted', `${st.added} line${st.added === 1 ? '' : 's'} added, ${st.removed} removed. Nothing changes in the Config studio until you load it.`), view, errs), [
      btn('Stop watching', async () => { await api('POST', '/api/tools/editor/close', {}); clearInterval(edPoll); close(); toast('Stopped watching the editor copy.'); }, 'text'),
      btn('Ignore this change', () => close(), 'outline'),
      btn('Load into the Config studio', async () => {
        const r = await api('POST', '/api/config/import', { yaml: s.yaml }).catch((e) => ({ ok: false, errors: [e.message] }));
        if (!r.ok) { fill(errs, ...r.errors.map((e) => h('div', `• ${e}`))); return; }
        await api('POST', '/api/tools/editor/accepted', {});
        close();
        apply(r.model, r.errors && r.errors.length ? `Loaded from your editor with ${r.errors.length} thing(s) to fix. Undo brings back the old config.` : 'Loaded the change from your editor. Undo brings back the old config.');
      }, '', 'down'),
    ], { wide: true });
  }
  function editorRow() {
    const box = h('div.stack.tight', h('div.muted.small', 'Looking for editors…'));
    (async () => {
      let r;
      try { r = await api('GET', '/api/tools/editors'); } catch (e) { fill(box, h('div.err-text', e.message)); return; }
      if (!r.desktop) { fill(box, h('p.muted.small', 'The web version cannot open programs on the server. Use Export YAML instead.')); return; }
      const opts = r.detected.map((e) => [e.id, `${e.label} (${e.bin})`]);
      if (r.system) opts.push(['system', 'System default app for .yaml files']);
      opts.push(['custom', 'Another program…']);
      const cur = r.chosen ? r.chosen.id : (r.detected[0] ? r.detected[0].id : (r.system ? 'system' : 'custom'));
      const custom = pathBox({ kind: 'file', label: 'Editor program', value: r.chosen && r.chosen.id === 'custom' ? r.chosen.bin : '', onchange: async (p) => { try { await api('POST', '/api/tools/editor', { id: 'custom', bin: p }); toast('Editor saved.'); } catch (e) { toast(e.message); } } });
      custom.el.hidden = cur !== 'custom';
      const pick = window.UI.pick(opts, cur, async (v) => {
        custom.el.hidden = v !== 'custom';
        if (v === 'custom') return;
        try { await api('POST', '/api/tools/editor', { id: v }); toast('Editor saved.'); } catch (e) { toast(e.message); }
      }, 'Editor');
      fill(box, pick, custom.el,
        r.detected.length ? null : h('p.muted.small', 'Visual Studio Code was not found on this computer. Get it from https://code.visualstudio.com/ or choose another program.'),
        h('p.muted.small', 'Only this program is started, with the config file as its one argument. No shell or command line is involved.'));
    })();
    return box;
  }

  // ---------- Presets ----------
  const REGISTRY = {};
  const STATE_PRESETS = [
    { id: 'baseline', icon: 'camera', title: 'Clean baseline', what: 'Saves the account as it is now, before any test work, so Reset can bring it back here later.', sets: ['Name: Clean baseline', 'Scans every enabled region and resource type (a dry run, nothing is deleted)'], value: { name: 'Clean baseline' } },
    { id: 'before-workshop', icon: 'clock', title: 'Before a workshop', what: 'Saves the state right before people start building, so everything they add can be found and cleaned up.', sets: ['Name: Before a workshop', 'Scans every enabled region and resource type (a dry run, nothing is deleted)'], value: { name: 'Before a workshop' } },
    { id: 'default', icon: 'reset', title: 'Default name', what: 'Uses the name the app gives a state when you leave the name empty.', sets: ['Name: Profile', 'Scans every enabled region and resource type (a dry run, nothing is deleted)'], value: { name: 'Profile' } },
  ];
  function registerPresets(kind, list) { REGISTRY[kind] = list; }
  async function presetList(kind) {
    if (REGISTRY[kind]) return REGISTRY[kind];
    if (kind === 'states') return STATE_PRESETS;
    if (kind === 'config' || kind === 'filters') { const r = await api('GET', '/api/tools/presets'); return kind === 'config' ? r.config.filter((p) => !p.errors.length).map((p) => Object.assign(p, { value: p.model })) : r.filters.map((p) => Object.assign(p, { value: p })); }
    return [];
  }
  // presets(kind, apply, opts) -> element with one card per preset. apply(value, preset) runs on a press.
  function presets(kind, apply, opts = {}) {
    const grid = h('div.tgrid.tl-presets', { role: 'list', 'aria-label': opts.title || 'Presets' });
    const wrap = h('div.tl-blank', opts.title ? h('div.cardhead', h('h2', opts.title)) : null, opts.text ? h('p.muted', opts.text) : null, grid);
    presetList(kind).then((list) => {
      if (!list.length) { fill(wrap, h('p.muted', 'No presets for this yet.')); return; }
      fill(grid, ...list.map((p) => h('div.tcard.tl-preset', { role: 'listitem' }, h('div.ticon', ic(p.icon || 'bolt', 24)), h('b', p.title), h('span.muted.small', p.what),
        p.sets && p.sets.length ? h('details.tl-sets', h('summary', `What it sets (${p.sets.length})`), h('ul', p.sets.map((x) => h('li', x)))) : null,
        btn('Use this', () => { apply(JSON.parse(JSON.stringify(p.value)), p); toast(`${p.title}: ${p.sets && p.sets.length ? p.sets.slice(0, 2).join('; ') : 'applied'}.${opts.undo ? ' Undo takes it back.' : ''}`); }, 'tonal small', 'check', { 'aria-label': `Use the preset ${p.title}` }))));
    }).catch((e) => fill(wrap, h('div.err-text', e.message)));
    return wrap;
  }
  // The Config studio's blank slate: shipped-default configs get whole-config presets; a config with
  // no keep rules gets keep-rule presets added to the current account.
  function studioBlank({ m, accountId, apply }) {
    const slot = h('div');
    api('GET', '/api/tools/presets').then((r) => {
      if (TC.isDefault(m, r.base)) fill(slot, h('section.card', { 'data-info': 'tools.presets' }, presets('config', (model) => apply(model, null), { undo: true, title: 'Start from a preset', text: 'This config is still the shipped default. Pick a starting point; each card says exactly what it sets, and Undo takes it back.' })));
      else if (TC.hasNoRules(m)) fill(slot, h('section.card', { 'data-info': 'tools.presets' }, presets('filters', (p) => { const nm = JSON.parse(JSON.stringify(m)); nm.accounts[accountId] = nm.accounts[accountId] || { filters: {} }; nm.accounts[accountId].filters = nm.accounts[accountId].filters || {}; TC.applyFilters(nm.accounts[accountId].filters, p); apply(nm, null); }, { undo: true, title: 'No keep rules yet', text: `Without keep rules, everything in scope is deleted. Add a starting set to account ${accountId}:` })));
    }).catch(() => {});
    return slot;
  }

  // ---------- Job queue ----------
  const QUEUEABLE = { dry: 'Dry run', 'full-nuke-dry': 'Full dry run', snapshot: 'Account state scan', 'reset-dry': 'Preview reset' };
  const Q = window.JobQueue.create(localStorage.getItem('jobQueue') || null);
  const lastCount = JSON.parse(localStorage.getItem('jobLastCount') || '{}');
  const persist = () => { try { localStorage.setItem('jobQueue', Q.serialize()); } catch { /* storage full */ } };
  let pumping = false;
  let passNext = false; // the queue's own start goes straight through, once
  const Jobs = {
    starting: false,
    core: Q,
    // Called at the top of App.startRun. True means the run was queued (or refused as a duplicate).
    intercept(kind, extra) {
      if (passNext) { passNext = false; return false; }
      if (!(kind in QUEUEABLE) || (extra && extra.token) || prefs().queueScans === false) return false;
      const S = App().S;
      const outside = S.run && S.run.status === 'running' && !(Q.running() && Q.running().runId === S.run.meta.id);
      if (outside) Q.setOutside({ label: labelOfRun(S.run.meta), id: S.run.meta.id });
      if (!outside && !Q.running() && !Q.waiting().length) return false;
      const label = QUEUEABLE[kind] + (extra && extra.name ? ` “${extra.name}”` : '');
      const r = Q.enqueue({ kind, label, args: extra || {} });
      persist();
      if (!r.ok) { toast(r.reason); return true; }
      toast(`${label} is queued, number ${r.position} in line. It starts by itself after ${Q.waitsFor(r.job.id) || 'the current job'}.`);
      decorateAll();
      return true;
    },
    open: () => queuePanel(),
  };
  const labelOfRun = (m) => (m.real ? `Real run (${m.kind})` : QUEUEABLE[m.kind] || m.kind);
  async function pump() {
    if (pumping) return;
    pumping = true;
    try {
      const S = App().S;
      if (S.run && S.run.status === 'running' && S.run.meta && !Q.all().some((x) => x.runId === S.run.meta.id)) { Q.setOutside({ label: labelOfRun(S.run.meta), id: S.run.meta.id }); persist(); decorateAll(); return; }
      const j = Q.next();
      if (!j) return;
      Q.start(j.id); persist(); decorateAll();
      toast(`Queued ${j.label} is starting now.`);
      Jobs.starting = true; passNext = true;
      try {
        await App().startRun(j.kind, j.args);
        const S = App().S;
        if (S.run && S.run.meta && !j.runId) { j.runId = S.run.meta.id; Q.progress(j.id, { percent: lastCount[j.kind] ? 0 : null, stage: 'Scanning' }); }
      } catch (e) { Q.finish(j.id, false, e.message); toast(`${j.label} could not start: ${e.message}`); }
      finally { Jobs.starting = false; passNext = false; persist(); decorateAll(); }
    } finally { pumping = false; }
    if (Q.next()) setTimeout(pump, 50);
  }
  // A queued job owns a run once the run has started; events can arrive before startRun returns.
  const mine = (j, runId) => { if (!j) return false; if (!j.runId && Jobs.starting && App().S.run && App().S.run.meta && App().S.run.meta.id === runId) j.runId = runId; return j.runId === runId; };
  let seenKeys = new Set();
  let seenRun = null;
  on('run-event', ({ runId, ev }) => {
    const j = Q.running();
    if (!mine(j, runId) || ev.kind !== 'item') return;
    if (seenRun !== runId) { seenRun = runId; seenKeys = new Set(); }
    seenKeys.add(`${ev.region}|${ev.type}|${ev.id}`);
    const seen = seenKeys.size;
    const est = lastCount[j.kind];
    Q.progress(j.id, { percent: est ? Math.min(95, (100 * seen) / est) : null, stage: j.progress && j.progress.stage && j.progress.stage !== 'Starting' ? j.progress.stage : 'Scanning', detail: `${seen} resource${seen === 1 ? '' : 's'} seen` });
    throttleDecorate();
  });
  on('run-status', (s) => { const j = Q.running(); if (mine(j, s.runId) && s.pass) { Q.progress(j.id, { percent: j.progress && j.progress.percent, stage: `Pass ${s.pass}`, detail: j.progress && j.progress.detail }); throttleDecorate(); } });
  on('run-done', (rec) => {
    const j = Q.running();
    if (mine(j, rec.runId)) {
      const n = Object.values(rec.counts || {}).reduce((a, b) => a + b, 0);
      if (rec.code === 0 && n) { lastCount[j.kind] = n; localStorage.setItem('jobLastCount', JSON.stringify(lastCount)); }
      Q.finish(j.id, rec.code === 0, rec.code === 0 ? null : `exit code ${rec.code}`, { counts: rec.counts });
      toast(rec.code === 0 ? `${j.label} finished.` : `${j.label} failed (exit code ${rec.code}).${Q.waiting()[0] && Q.waiting()[0].state === 'paused' ? ' The next queued job is paused until you choose.' : ''}`);
      seenKeys = new Set(); seenRun = null;
    } else if (Q.outside() && Q.outside().id === rec.runId) Q.setOutside(null);
    persist(); decorateAll();
    setTimeout(pump, 400);
  });
  // After a reload: a job saved as running is checked against the server's active runs and history.
  async function reconcile() {
    try {
      const r = await api('GET', '/api/runs');
      Q.reconcile((j) => r.active.some((a) => a.id === j.runId), (j) => { const x = r.history.find((y) => y.id === j.runId); return x ? { ok: x.code === 0, reason: `exit code ${x.code}` } : null; });
      const ext = r.active.find((a) => !(Q.running() && Q.running().runId === a.id));
      Q.setOutside(ext ? { label: labelOfRun(ext), id: ext.id } : null);
      persist(); decorateAll(); pump();
    } catch { setTimeout(reconcile, 3000); }
  }

  // Progress where it was started: the buttons that start scans show the ring, percent and stage,
  // or where their queued job stands.
  const STARTERS = [['[data-info="run.dry"] .btn', ['dry']], ['[data-info="fullnuke.dry"] .btn', ['full-nuke-dry']], ['[data-info="states.save"] .btn', ['snapshot']], ['[data-info="states.reset"] > div:first-child .btn', ['reset-dry']]];
  let decoTimer = null;
  const throttleDecorate = () => { if (!decoTimer) decoTimer = setTimeout(() => { decoTimer = null; decorateAll(); }, 250); };
  function ring(percent) {
    const p = percent == null ? 30 : percent;
    return h('span.tl-ring' + (percent == null ? '.spin' : ''), { style: { '--p': p }, 'aria-hidden': 'true' }, h('i'));
  }
  function decorateAll() {
    const S = App() && App().S;
    if (!S) return;
    for (const [sel, kinds] of STARTERS) for (const b of document.querySelectorAll(sel)) decorate(b, kinds);
    const pill = document.getElementById('tl-qpill');
    const waiting = Q.waiting().length; const run = Q.running();
    if (pill) { pill.hidden = !waiting && !run; pill.querySelector('b').textContent = String(waiting + (run ? 1 : 0)); }
    mo.takeRecords();
  }
  function decorate(b, kinds) {
    if (!b.dataset.tlLabel) { const t = [...b.childNodes].reverse().find((n) => n.nodeType === 3); b.dataset.tlLabel = t ? t.textContent : ''; }
    const textNode = [...b.childNodes].reverse().find((n) => n.nodeType === 3);
    const host = b.parentElement;
    let badge = host.querySelector(':scope > .tl-jobbadge');
    const mine = Q.all().filter((j) => kinds.includes(j.kind) && ['running', 'queued', 'paused'].includes(j.state));
    const runningJob = mine.find((j) => j.state === 'running');
    const S = App().S;
    const busyOutside = S.run && S.run.status === 'running' && !(Q.running() && S.run.meta && Q.running().runId === S.run.meta.id);
    const busy = Q.running() || busyOutside ? (Q.running() ? Q.running().label : labelOfRun(S.run.meta)) : null;
    const want = busy && prefs().queueScans !== false && !runningJob ? `Queue after ${busy}` : b.dataset.tlLabel;
    if (textNode && textNode.textContent !== want) textNode.textContent = want;
    if (mine.length) b.setAttribute('aria-describedby', `tlb-${kinds[0]}`); else b.removeAttribute('aria-describedby');
    if (!mine.length) { if (badge) badge.remove(); return; }
    if (!badge) { badge = h('div.tl-jobbadge', { id: `tlb-${kinds[0]}`, role: 'status', 'aria-live': 'polite' }); host.append(badge); }
    const kids = [];
    if (runningJob) {
      const p = runningJob.progress || {};
      kids.push(h('div.tl-jobline', ring(p.percent), h('b.tl-pct', p.percent == null ? '…' : `${p.percent}%`), h('span', `${p.stage || 'Running'}${p.detail ? ` · ${p.detail}` : ''}${p.percent != null && p.percent < 100 ? ' (estimated from the last scan)' : ''}`)));
    }
    for (const j of mine.filter((x) => x.state !== 'running')) {
      kids.push(h('div.tl-jobline' + (j.state === 'paused' ? '.paused' : ''), ic(j.state === 'paused' ? 'alert' : 'clock', 16),
        h('span', j.state === 'paused' ? `${j.label} is paused: ${j.reason}` : Q.waitsFor(j.id) ? `${j.label} runs after ${Q.waitsFor(j.id)} (number ${Q.position(j.id)} in line)` : `${j.label} starts in a moment`),
        j.state === 'paused' ? btn('Choose…', () => queuePanel(), 'text small') : btn('Cancel', () => { Q.cancel(j.id); persist(); decorateAll(); toast(`${j.label} was taken out of the queue.`); }, 'text small'),
        btn('Open queue', () => queuePanel(), 'text small')));
    }
    fill(badge, ...kids);
  }
  // Re-decorate when a page redraws; the decoration's own changes are taken off the record.
  const mo = new MutationObserver(() => throttleDecorate());
  mo.observe(document.getElementById('app') || document.body, { childList: true, subtree: true });

  let qpanel = null;
  function queuePanel() {
    if (qpanel) { qpanel.redraw(); return; }
    const list = h('div.tl-qlist');
    const line = (j) => `${j.label} ${j.state} ${j.reason || ''} ${j.kind}`;
    const q = searchx({ placeholder: 'Search the queue', label: 'Search the queue', sample: () => Q.all().slice(-10).map(line), onchange: () => draw(), count: () => [Q.all().filter((j) => q.test(line(j))).length, Q.all().length] });
    const off = Q.on(() => draw());
    function row(j, i, n) {
      const t = (ms) => (ms ? window.UI.time(ms) : '');
      const controls = [];
      if (j.state === 'queued' || j.state === 'paused') {
        controls.push(btn('', () => { Q.move(j.id, -1); persist(); decorateAll(); }, 'text small', 'down', { 'aria-label': `Move ${j.label} earlier`, disabled: i === 0, class: 'tl-up' }));
        controls.push(btn('', () => { Q.move(j.id, 1); persist(); decorateAll(); }, 'text small', 'down', { 'aria-label': `Move ${j.label} later`, disabled: i === n - 1 }));
      }
      if (j.state === 'paused') {
        controls.push(btn('Try again', () => { const failed = Q.all().filter((x) => x.state === 'failed').pop(); const r = failed ? Q.retry(failed.id) : { ok: false, reason: 'Nothing failed to try again.' }; if (!r.ok) toast(r.reason); persist(); pump(); }, 'tonal small', 'reset'));
        controls.push(btn('Run now', async () => { const ok = await window.Games.play({ level: 1, title: `Run ${j.label} now?`, lines: [j.reason, 'It is a dry run and deletes nothing.'], verify: async () => ({ ok: true }) }); if (ok) { Q.resume(j.id); persist(); pump(); } }, 'small', 'play'));
      }
      if (j.state === 'queued' || j.state === 'paused') controls.push(btn('Cancel', () => { Q.cancel(j.id); persist(); decorateAll(); }, 'text small', 'x'));
      if (j.state === 'failed' || j.state === 'cancelled') controls.push(btn('Try again', () => { const r = Q.retry(j.id); if (!r.ok) toast(r.reason); persist(); pump(); }, 'text small', 'reset'));
      const p = j.progress || {};
      return h('div.tl-qrow.' + j.state, { draggable: j.state === 'queued' || j.state === 'paused' ? 'true' : null, 'data-id': j.id },
        j.state === 'running' ? ring(p.percent) : ic({ queued: 'clock', paused: 'alert', done: 'check', failed: 'alert', cancelled: 'x' }[j.state], 18),
        h('div.grow', h('b', j.label), h('div.muted.small', j.state === 'running' ? `${p.percent == null ? 'Running' : `${p.percent}%`} · ${p.stage || ''}${p.detail ? ` · ${p.detail}` : ''}` : j.state === 'queued' ? `${Q.waitsFor(j.id) ? `Waits for ${Q.waitsFor(j.id)}` : 'Starts in a moment'} · queued ${t(j.queuedAt)}` : j.state === 'paused' ? j.reason : `${j.state} ${t(j.endedAt)}${j.reason ? ` · ${j.reason}` : ''}`)),
        h('span.pill' + (j.state === 'failed' ? '.err' : j.state === 'done' ? '.ok' : j.state === 'paused' ? '.warn' : j.state === 'running' ? '.acc' : ''), j.state), ...controls);
    }
    function draw() {
      const all = Q.all().filter((j) => q.test(line(j)));
      const run = all.filter((j) => j.state === 'running');
      const wait = Q.waiting().filter((j) => all.includes(j));
      const past = all.filter((j) => ['done', 'failed', 'cancelled'].includes(j.state)).reverse();
      const out = Q.outside();
      fill(list,
        h('h3', 'Running now'), run.length ? run.map((j) => row(j, 0, 1)) : out ? h('div.tl-qrow.running', ring(null), h('div.grow', h('b', out.label), h('div.muted.small', 'Started outside the queue. Queued jobs wait for it.'))) : h('p.muted.small', 'Nothing is running.'),
        h('h3', `Waiting (${wait.length})`), wait.length ? wait.map((j, i) => row(j, i, wait.length)) : h('p.muted.small', q.value() ? 'No waiting job matches the search.' : 'Nothing is waiting. Start a dry run while another runs and it waits here.'),
        h('h3', 'Finished'), past.length ? past.slice(0, 30).map((j) => row(j, 0, 1)) : h('p.muted.small', 'No finished jobs yet.'));
      for (const r of list.querySelectorAll('.tl-qrow[draggable]')) {
        r.addEventListener('dragstart', (e) => { e.dataTransfer.setData('text/x-job', r.dataset.id); });
        r.addEventListener('dragover', (e) => e.preventDefault());
        r.addEventListener('drop', (e) => { e.preventDefault(); e.stopPropagation(); const id = e.dataTransfer.getData('text/x-job'); const to = Q.waiting().findIndex((x) => x.id === r.dataset.id); if (id && to >= 0) { Q.moveTo(id, to); persist(); decorateAll(); } });
      }
    }
    const close = modal('Job queue', h('div.stack', h('p.muted.small', `Scans you start while another job runs wait here and start by themselves, one at a time. Real runs never wait in this queue: they always ask for their own confirmation right before they start. The queue is kept in this window's storage, so it survives a reload.`), q.el, list), [
      btn('Clear finished', () => { Q.clearFinished(); persist(); }, 'text'),
      btn('Cancel all waiting', async () => { const n = Q.waiting().length; if (!n) return toast('Nothing is waiting.'); const ok = await window.Games.play({ level: 1, title: `Cancel all ${n} waiting job${n === 1 ? '' : 's'}?`, lines: ['Nothing that runs now is stopped.'], verify: async () => ({ ok: true }) }); if (ok) { Q.cancelAll(); persist(); decorateAll(); } }, 'outline', 'x'),
    ], { wide: true, onclose: () => { off(); qpanel = null; } });
    qpanel = { redraw: draw, close };
    draw();
  }

  // ---------- Base64 toolkit page ----------
  const B64S = { input: '', mode: 'auto', last: null, undo: [], redo: [], files: [] };
  const b64Hist = () => JSON.parse(localStorage.getItem('b64History') || '[]');
  const addHist = (e) => { const all = b64Hist(); all.unshift(Object.assign({ at: Date.now() }, e)); localStorage.setItem('b64History', JSON.stringify(all.slice(0, 300))); };
  const sha256 = async (bytes) => { const d = await crypto.subtle.digest('SHA-256', bytes); return [...new Uint8Array(d)].map((x) => x.toString(16).padStart(2, '0')).join(''); };
  const download = (blob, name) => { const a = h('a', { href: URL.createObjectURL(blob), download: name }); document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); };
  const copyText = async (t) => { try { await navigator.clipboard.writeText(t); toast('Copied.'); } catch { toast('This window is not allowed to use the clipboard.'); } };
  const opt = () => ({ url: prefs().b64Url === true, pad: prefs().b64Pad !== false, wrap: Number(prefs().b64Wrap || 0), strict: prefs().b64Strict === true, enc: prefs().b64Enc || 'utf8' });

  function seg7(value, label) { return h('div.seg7.tl-s7', h('span.digits', value), h('span.s7lbl', label)); }

  async function toolsPage() {
    const A = App();
    const o = opt();
    const input = h('textarea.code.tl-in', { rows: 9, placeholder: 'Type or paste text, Base64, Base64url or a data: URL', 'aria-label': 'Input', spellcheck: 'false' });
    input.value = B64S.input;
    const output = h('textarea.code.tl-out', { rows: 9, readonly: true, 'aria-label': 'Output', spellcheck: 'false' });
    const msg = h('div.tl-msg', { role: 'status', 'aria-live': 'polite' });
    const sizes = h('div.row.tight.tl-sizes');
    const lamps = h('div.annun.mini.tl-lamps', { role: 'list', 'aria-label': 'What the input looks like' });
    const preview = h('div.tl-preview');
    let outBytes = null; let outText = ''; let outName = 'decoded.bin'; let outMime = 'application/octet-stream';

    const snapshot = () => JSON.stringify({ input: input.value, mode: B64S.mode, o: opt() });
    const pushUndo = () => { const s = snapshot(); if (B64S.undo[B64S.undo.length - 1] !== s) { B64S.undo.push(s); if (B64S.undo.length > 500) B64S.undo.shift(); B64S.redo = []; } };
    const restoreSnap = (s) => { const v = JSON.parse(s); input.value = v.input; B64S.mode = v.mode; Object.assign(prefs(), { b64Url: v.o.url, b64Pad: v.o.pad, b64Wrap: v.o.wrap, b64Strict: v.o.strict, b64Enc: v.o.enc }); savePrefs(); A.VIEWS.tools(); };

    function setLamps(kind) {
      fill(lamps, ...[['text', 'Text'], ['base64', 'Base64'], ['base64url', 'Base64url'], ['dataurl', 'Data URL']].map(([k, l]) => h('span' + (kind === k ? '.ok' : ''), { role: 'listitem' }, l)));
    }
    function convert() {
      B64S.input = input.value;
      const op = opt();
      const sn = B.sniff(input.value);
      const look = sn.kind === 'base64' ? (sn.variant === 'url' ? 'base64url' : 'base64') : sn.kind;
      setLamps(look);
      const dir = B64S.mode === 'auto' ? (sn.kind === 'base64' || sn.kind === 'dataurl' ? 'decode' : 'encode') : B64S.mode;
      outBytes = null; outText = ''; fill(preview);
      const inBytes = B.textToBytes(input.value, op.enc);
      if (!input.value) { output.value = ''; msg.className = 'tl-msg muted'; msg.textContent = 'Empty input. Type or paste something, or drop a file below.'; fill(sizes, seg7('0', 'bytes in'), seg7('0', 'bytes out')); return; }
      if (dir === 'encode') {
        if (!inBytes.ok) { output.value = ''; msg.className = 'tl-msg err-text'; msg.textContent = `${inBytes.error} (character ${inBytes.offset + 1}). Choose another text encoding.`; return; }
        outText = B.encode(inBytes.bytes, op);
        output.value = outText;
        msg.className = 'tl-msg ok-text'; msg.textContent = `Encoded ${B.fmtBytes(inBytes.bytes.length)} of ${op.enc.toUpperCase()} text as ${op.url ? 'Base64url' : 'Base64'}${op.wrap ? `, ${op.wrap} characters a line` : ''}${op.pad ? '' : ', no padding'}.`;
        fill(sizes, seg7(String(inBytes.bytes.length), 'bytes in'), seg7(String(outText.length), 'chars out'), seg7(`${Math.round((100 * outText.length) / Math.max(1, inBytes.bytes.length))}%`, 'size'));
        B64S.last = { direction: 'encode', inBytes: inBytes.bytes.length, outChars: outText.length };
        return;
      }
      let d;
      if (sn.kind === 'dataurl') { d = B.parseDataUrl(input.value); if (d.ok) { outMime = d.mime; } }
      else d = B.decode(input.value, { url: op.url ? true : 'auto', strict: op.strict });
      if (!d.ok) { output.value = ''; msg.className = 'tl-msg err-text'; msg.textContent = `${d.error}${d.offset != null ? ` At character ${d.offset + 1}.` : ''}`; fill(sizes, seg7(String(input.value.length), 'chars in'), seg7('—', 'bytes out')); return; }
      outBytes = d.bytes;
      const det = B.detect(outBytes);
      if (sn.kind !== 'dataurl') outMime = det.mime;
      outName = B.decodedName('decoded', det, sn.kind === 'dataurl' ? outMime : null).name;
      const t = B.bytesToText(outBytes, op.enc);
      output.value = t.ok && det.kind !== 'image' ? t.text : `(${B.fmtBytes(outBytes.length)} of ${det.mime}; see the preview below)`;
      outText = output.value;
      msg.className = 'tl-msg ok-text'; msg.textContent = `Decoded ${sn.kind === 'dataurl' ? 'a data URL' : (d.variant === 'url' ? 'Base64url' : 'Base64')} to ${B.fmtBytes(outBytes.length)}. Looks like ${det.mime}.`;
      fill(sizes, seg7(String(input.value.length), 'chars in'), seg7(String(outBytes.length), 'bytes out'), seg7(det.ext.toUpperCase(), 'type'));
      drawPreview(outBytes, det, outMime);
      B64S.last = { direction: 'decode', inChars: input.value.length, outBytes: outBytes.length, mime: outMime };
    }
    // Safe preview: media through object URLs in plain elements, text as text, the rest as hex. Nothing runs.
    function drawPreview(bytes, det, mime) {
      const kind = /^image\//.test(mime) ? 'image' : /^audio\//.test(mime) ? 'audio' : /^video\//.test(mime) ? 'video' : det.kind;
      const url = (['image', 'audio', 'video'].includes(kind) && bytes.length < 64 * 1048576) ? URL.createObjectURL(new Blob([bytes], { type: mime })) : null;
      const media = !url ? null : kind === 'image' ? h('img.tl-img', { src: url, alt: `Decoded ${mime} image` }) : kind === 'audio' ? h('audio', { src: url, controls: true }) : h('video.tl-img', { src: url, controls: true });
      fill(preview, h('div.cardhead', h('h3', 'Preview'), h('span.muted.small', `${mime}, ${B.fmtBytes(bytes.length)}`)), media, h('details', { open: !media }, h('summary', 'Hex view'), h('pre.tl-hex', B.hexDump(bytes, 4096))));
    }
    const ops = h('div.tl-ops', { 'data-info': 'tools.base64' },
      h('div', h('div.muted.small', 'Direction'), window.UI.seg([['auto', 'Auto-detect'], ['encode', 'Encode'], ['decode', 'Decode']], B64S.mode, (v) => { pushUndo(); B64S.mode = v; convert(); }, 'Direction')),
      h('div', h('div.muted.small', 'Alphabet'), window.UI.seg([['std', 'Standard'], ['url', 'URL-safe']], o.url ? 'url' : 'std', (v) => { pushUndo(); prefs().b64Url = v === 'url'; savePrefs(); convert(); }, 'Alphabet')),
      h('div', h('div.muted.small', 'Line wrapping'), window.UI.dial([['0', 'None'], ['64', '64'], ['76', 'MIME 76'], ['120', '120']], String(o.wrap || 0), (v) => { pushUndo(); prefs().b64Wrap = Number(v); savePrefs(); convert(); }, 'Line wrapping')),
      h('div', h('div.muted.small', 'Text encoding'), window.UI.pick(B.ENCODINGS, o.enc, (v) => { pushUndo(); prefs().b64Enc = v; savePrefs(); convert(); }, 'Text encoding')),
      h('div.stack.tight', window.UI.toggle('Padding (=)', o.pad, (v) => { pushUndo(); prefs().b64Pad = v; savePrefs(); convert(); }), window.UI.toggle('Strict decoding', o.strict, (v) => { pushUndo(); prefs().b64Strict = v; savePrefs(); convert(); })));
    let typing = null;
    input.addEventListener('input', () => { clearTimeout(typing); typing = setTimeout(() => { pushUndo(); convert(); }, 160); });
    const actions = h('div.row.tight.tl-acts',
      btn('Undo', () => { if (!B64S.undo.length) return toast('Nothing to undo.'); B64S.redo.push(snapshot()); restoreSnap(B64S.undo.pop()); }, 'text small', 'reset'),
      btn('Redo', () => { if (!B64S.redo.length) return toast('Nothing to redo.'); B64S.undo.push(snapshot()); restoreSnap(B64S.redo.pop()); }, 'text small'),
      btn('Paste', async () => { try { const t = await navigator.clipboard.readText(); pushUndo(); input.value = t; convert(); } catch { toast('This window is not allowed to read the clipboard. Press Ctrl+V in the box instead.'); } }, 'outline small', 'doc'),
      btn('Swap', () => { if (!output.value || (outBytes && !B.bytesToText(outBytes, opt().enc).ok)) return toast('Only text output can be swapped back into the input.'); pushUndo(); input.value = output.value; B64S.mode = 'auto'; A.VIEWS.tools(); }, 'outline small', 'reset'),
      btn('Copy output', () => (output.value ? copyText(output.value) : toast('Nothing to copy yet.')), 'tonal small', 'doc'),
      btn('Download output', () => { if (outBytes) { download(new Blob([outBytes], { type: outMime }), outName); addHist({ direction: 'decode', name: outName, size: outBytes.length }); } else if (outText) { download(new Blob([outText], { type: 'text/plain' }), 'encoded.base64.txt'); addHist({ direction: 'encode', name: 'encoded.base64.txt', size: outText.length }); } else toast('Nothing to download yet.'); }, 'tonal small', 'down'),
      btn('As data URL', () => {
        const op = opt(); const b = outBytes || B.textToBytes(input.value, op.enc).bytes;
        if (!b || !b.length) return toast('Nothing to turn into a data URL yet.');
        const mime = outBytes ? outMime : `text/plain;charset=${{ utf8: 'utf-8', latin1: 'iso-8859-1', utf16le: 'utf-16le', utf16be: 'utf-16be' }[op.enc]}`;
        copyText(B.dataUrl(b, mime.split(';')[0], mime.includes('charset') ? { charset: mime.split('charset=')[1] } : null));
      }, 'tonal small', 'globe'),
      btn('Save to the save folder', async () => {
        if (!isDesktop()) return toast('The web version downloads files instead.');
        if (!outBytes && !outText) return toast('Nothing to save yet.');
        try { const r = await api('POST', '/api/tools/save-file', outBytes ? { name: outName, base64: B.encode(outBytes) } : { name: 'encoded.base64.txt', text: outText }); toast(`Saved: ${r.path}`); addHist({ direction: outBytes ? 'decode' : 'encode', name: r.path, size: outBytes ? outBytes.length : outText.length }); drawHist(); } catch (e) { toast(e.message); }
      }, 'outline small', 'box'),
      btn('Export record (JSON)', async () => {
        if (!B64S.last) return toast('Convert something first.');
        const rec = Object.assign({ app: 'material-aws-nuke', kind: 'base64-conversion', version: 1, at: new Date().toISOString(), variant: opt().url ? 'base64url' : 'base64', padding: opt().pad, wrap: opt().wrap, strict: opt().strict, textEncoding: opt().enc }, B64S.last,
          outBytes ? { outSha256: await sha256(outBytes) } : { inSha256: await sha256(B.textToBytes(input.value, opt().enc).bytes || new Uint8Array()) });
        download(new Blob([JSON.stringify(rec, null, 2)], { type: 'application/json' }), 'base64-conversion.json');
      }, 'text small', 'down'));

    // ----- Files -----
    const fileList = h('div.tl-files');
    const fileInput = (dir) => h('input', { type: 'file', multiple: true, hidden: true, 'aria-label': dir === 'encode' ? 'Choose files to encode' : 'Choose Base64 files to decode', onchange: (e) => { takeFiles([...e.target.files], dir); e.target.value = ''; } });
    const target = (dir) => {
      const fi = fileInput(dir);
      const z = h('div.dropzone.tl-target', { 'data-dir': dir, tabindex: '0', role: 'button', 'aria-label': dir === 'encode' ? 'Encode files: drop here or press Enter to choose' : 'Decode files: drop here or press Enter to choose', onclick: () => fi.click(), onkeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fi.click(); } } },
        ic(dir === 'encode' ? 'down' : 'reset', 26), h('div', h('b', dir === 'encode' ? 'Encode' : 'Decode'), h('div.muted.small', dir === 'encode' ? (isDesktop() ? 'Writes name.ext.base64.txt next to each file' : 'Downloads name.ext.base64.txt') : (isDesktop() ? 'Writes the original file back next to it' : 'Downloads the original file'))), fi);
      const html = document.documentElement;
      z.addEventListener('dragenter', (e) => { e.preventDefault(); e.stopPropagation(); html.classList.add('pathdrop-over'); z.classList.add('over'); });
      z.addEventListener('dragover', (e) => { e.preventDefault(); e.stopPropagation(); });
      z.addEventListener('dragleave', (e) => { e.stopPropagation(); html.classList.remove('pathdrop-over'); z.classList.remove('over'); });
      z.addEventListener('drop', (e) => { e.preventDefault(); e.stopPropagation(); html.classList.remove('pathdrop-over', 'dropping'); z.classList.remove('over'); takeFiles([...e.dataTransfer.files], dir); });
      return z;
    };
    function takeFiles(files, dir) {
      for (const f of files) {
        const real = window.materialNuke && window.materialNuke.pathForFile ? window.materialNuke.pathForFile(f) : '';
        const job = real && isDesktop() ? serverJob(real, f.name, dir) : browserJob(f, dir);
        B64S.files.unshift(job);
      }
      drawFiles();
    }
    // Desktop: the server streams the file and writes the result beside it, verified by SHA-256.
    function serverJob(p, name, dir) {
      const job = { name, dir, where: 'beside', state: 'running', percent: 0, out: null, error: null };
      api('POST', '/api/tools/b64file', Object.assign({ path: p, direction: dir }, opt())).then((s) => {
        job.id = s.id;
        const t = setInterval(async () => {
          let st; try { st = await api('GET', `/api/tools/b64file/status?id=${s.id}`); } catch (e) { job.state = 'failed'; job.error = e.message; clearInterval(t); drawFiles(); return; }
          Object.assign(job, { state: st.state, percent: st.percent, out: st.out, error: st.error, sha: st.sha256, verified: st.verified, paused: st.paused, from: st.nameFrom });
          if (st.state !== 'running') { clearInterval(t); addHist({ direction: dir, name, out: st.out, size: st.total, sha256: st.sha256, verified: st.verified, state: st.state }); drawHist(); }
          drawFiles();
        }, 300);
      }).catch((e) => { job.state = 'failed'; job.error = e.message; drawFiles(); });
      job.control = (a) => api('POST', '/api/tools/b64file/control', { id: job.id, action: a }).then(() => { if (a === 'pause') job.paused = true; if (a === 'resume') job.paused = false; drawFiles(); });
      return job;
    }
    // Browser: reads the file in slices, so a big file never sits in memory twice, then verifies.
    function browserJob(f, dir) {
      const job = { name: f.name, dir, where: 'download', state: 'running', percent: 0, paused: false, cancelled: false };
      job.control = (a) => { if (a === 'pause') job.paused = true; if (a === 'resume') job.paused = false; if (a === 'cancel') job.cancelled = true; drawFiles(); };
      (async () => {
        const op = opt();
        const CH = 3 * 1024 * 1024;
        const parts = []; let col = 0;
        try {
          if (dir === 'encode') {
            for (let off = 0; off < f.size; off += CH) {
              while (job.paused && !job.cancelled) await new Promise((r) => setTimeout(r, 120));
              if (job.cancelled) throw new Error('Cancelled. Nothing was saved.');
              const b = new Uint8Array(await f.slice(off, off + CH).arrayBuffer());
              let t = B.encode(b, { url: op.url, pad: off + CH >= f.size ? op.pad : true });
              if (op.wrap) { const w = B.wrapLines(t, op.wrap, '\r\n', col); t = w.text; col = w.col; }
              parts.push(t);
              job.percent = Math.round((100 * Math.min(f.size, off + CH)) / Math.max(1, f.size)); drawFiles();
            }
            const blob = new Blob(parts, { type: 'text/plain' });
            if (f.size <= 512 * 1048576) {
              const back = B.decode(await blob.text(), { url: op.url ? true : 'auto' });
              job.verified = back.ok && (await sha256(back.bytes)) === (await sha256(new Uint8Array(await f.arrayBuffer())));
              if (!job.verified) throw new Error('The round-trip check did not match. Nothing was saved.');
            } else job.note = 'Too big to verify in the browser; the desktop app verifies files of any size.';
            job.out = B.encodedName(f.name); download(blob, job.out);
          } else {
            let text = await f.text();
            let mime = null;
            const m = /^\s*data:([^,]*?);base64,/i.exec(text);
            if (m) { mime = (m[1].split(';')[0] || '').toLowerCase() || null; text = text.slice(m[0].length); }
            const d = B.decode(text, { url: op.url ? true : 'auto', strict: op.strict });
            if (!d.ok) throw new Error(`${d.error} At character ${d.offset + 1}.`);
            job.percent = 80; drawFiles();
            const det = B.detect(d.bytes);
            const n = B.decodedName(f.name, det, mime);
            const blob = new Blob([d.bytes], { type: mime || det.mime });
            job.verified = (await sha256(new Uint8Array(await blob.arrayBuffer()))) === (await sha256(d.bytes));
            job.out = n.name; job.from = n.from; download(blob, n.name);
          }
          job.state = 'done'; job.percent = 100;
        } catch (e) { job.state = e.message.startsWith('Cancelled') ? 'cancelled' : 'failed'; job.error = e.message; }
        addHist({ direction: dir, name: f.name, out: job.out || null, size: f.size, verified: !!job.verified, state: job.state }); drawHist();
        drawFiles();
      })();
      return job;
    }
    function drawFiles() {
      if (!document.body.contains(fileList)) return;
      fill(fileList, ...B64S.files.slice(0, 20).map((j) => h('div.tl-filerow.' + j.state,
        ring(j.state === 'running' ? j.percent : j.state === 'done' ? 100 : 0),
        h('div.grow', h('b', `${j.dir === 'encode' ? 'Encode' : 'Decode'}: ${j.name}`),
          h('div.muted.small', j.state === 'running' ? `${j.percent}%${j.paused ? ' · paused' : ''}` : j.state === 'done' ? `${j.where === 'beside' ? 'Written' : 'Downloaded'}: ${j.out}${j.verified ? ' · SHA-256 round trip checked' : ''}${j.from ? ` · name from the ${j.from}` : ''}${j.note ? ` · ${j.note}` : ''}` : j.error || j.state)),
        j.state === 'running' ? btn(j.paused ? 'Resume' : 'Pause', () => j.control(j.paused ? 'resume' : 'pause'), 'text small') : null,
        j.state === 'running' ? btn('Cancel', () => j.control('cancel'), 'text small', 'x') : null,
        j.state === 'done' && j.where === 'beside' ? btn('Show in folder', () => api('POST', '/api/tools/reveal', { path: j.out }).then((r) => { if (!r.ok) toast(`${r.reason} ${r.path || ''}`); }).catch((e) => toast(e.message)), 'text small', 'box') : null)));
    }

    // ----- History -----
    const histBox = h('div');
    const hline = (x) => `${x.direction} ${x.name} ${x.out || ''} ${x.state || ''}`;
    const hq = searchx({ placeholder: 'Search conversion history', label: 'Search conversion history', sample: () => b64Hist().slice(0, 10).map(hline), onchange: () => drawHist(), count: () => [b64Hist().filter((x) => hq.test(hline(x))).length, b64Hist().length] });
    function drawHist() {
      const rows = b64Hist().filter((x) => hq.test(hline(x)));
      fill(histBox, rows.length ? h('table', h('thead', h('tr', h('th', 'When'), h('th', 'Direction'), h('th', 'File or source'), h('th', 'Result'), h('th', 'Size'))),
        h('tbody', rows.slice(0, 200).map((x) => h('tr', h('td', window.UI.time(x.at)), h('td', x.direction), h('td.mono', x.name), h('td.mono', x.out || (x.state && x.state !== 'done' ? x.state : '')), h('td', x.size != null ? B.fmtBytes(x.size) : '')))))
        : h('p.muted', b64Hist().length ? 'No conversions match the search.' : 'No file conversions yet. Only names, sizes and checks are kept here, never the content.'));
    }

    A.shell('Tools', 'A Base64 toolkit that works entirely on this computer: nothing is uploaded.', [
      h('section.card', h('div.cardhead', h('h2', 'Base64 text'), h('span.grow'), lamps), ops, h('div.tl-io', h('label.field', 'Input', input), h('label.field', 'Output', output)), msg, sizes, actions),
      h('section.card.tl-prevcard', preview),
      h('section.card', { 'data-info': 'tools.files' }, h('h2', 'Files'), h('p.muted', isDesktop() ? 'Drop or pick any number of files. Each result is written in the same folder as its source and never replaces a file: a clash gets a number, like report (1).pdf.' : 'Drop or pick any number of files. Results download with the same names the desktop app would write.'),
        h('div.tl-targets', target('encode'), target('decode')), fileList),
      h('section.card', h('div.cardhead', h('h2', 'Conversion history'), h('span.grow'), btn('Clear history', async () => { const ok = await window.Games.play({ level: 2, title: 'Clear the Base64 conversion history?', lines: [`${b64Hist().length} entries are removed from this window.`, 'Files that were written are not touched.'], verify: async () => ({ ok: true }) }); if (ok) { localStorage.removeItem('b64History'); drawHist(); toast('Conversion history cleared.'); } }, 'text small danger', 'x')), hq.el, histBox),
    ]);
    convert(); drawFiles(); drawHist();
  }
  // Context menu: send selected text to the toolkit.
  function contextItems() {
    const sel = String(window.getSelection ? window.getSelection() : '').trim();
    if (!sel || sel.length > 200000) return [];
    return [
      { icon: 'terminal', label: 'Encode selection as Base64', run: () => { B64S.input = sel; B64S.mode = 'encode'; App().go('tools'); } },
      { icon: 'terminal', label: 'Decode selection from Base64', run: () => { B64S.input = sel; B64S.mode = 'decode'; App().go('tools'); } },
    ];
  }

  // ---------- Settings rows and palette commands ----------
  const GROUPS = [['folders', 'box', 'Folders and editor'], ['tools', 'terminal', 'Tools and queue']];
  const EXPORT_KEYS = ['b64Url', 'b64Pad', 'b64Wrap', 'b64Enc', 'b64Strict', 'queueScans'];
  function rows({ sw }) {
    const p = prefs();
    const set = (k, v) => { p[k] = v; savePrefs(); };
    return [
      { grp: 'folders', label: 'Profile folder', keys: 'profile data folder location move copy appdata directory', help: 'Where settings, run history and saved states live. Moving it takes effect after a restart.', control: () => folderRow('profile') },
      { grp: 'folders', label: 'Save folder', keys: 'save folder documents output files location directory', help: 'Where the app writes files you ask it to keep.', control: () => folderRow('save') },
      { grp: 'folders', label: 'Local history', keys: 'git history versions snapshot commit backup', help: 'Keeps versions of the profile and save folders with git, on this computer only.', control: () => historyRow(sw) },
      { grp: 'folders', label: 'External editor', keys: 'editor vs code visual studio code yaml open program', help: 'The program Open in editor uses for the config YAML.', control: () => editorRow() },
      { grp: 'tools', label: 'Base64 alphabet', keys: 'base64 url safe alphabet variant', help: 'Standard uses + and /; URL-safe uses - and _.', control: () => window.UI.seg([['std', 'Standard'], ['url', 'URL-safe']], p.b64Url ? 'url' : 'std', (v) => set('b64Url', v === 'url'), 'Base64 alphabet') },
      { grp: 'tools', label: 'Base64 line wrapping', keys: 'base64 wrap line length mime 76', help: 'MIME mail uses 76 characters a line.', control: () => window.UI.dial([['0', 'None'], ['64', '64'], ['76', 'MIME 76'], ['120', '120']], String(p.b64Wrap || 0), (v) => set('b64Wrap', Number(v)), 'Base64 line wrapping') },
      { grp: 'tools', label: 'Base64 text encoding', keys: 'base64 utf-8 utf-16 latin-1 encoding charset', help: 'How text becomes bytes before encoding, and bytes become text after decoding.', control: () => window.UI.pick(B.ENCODINGS, p.b64Enc || 'utf8', (v) => set('b64Enc', v), 'Base64 text encoding') },
      { grp: 'tools', label: 'Job queue', keys: 'queue wait scan dry run job order', help: 'Scans started while another job runs wait their turn and start by themselves.', control: () => h('div.row.tight', { style: { gap: '10px', alignItems: 'center', flexWrap: 'wrap' } }, sw(p.queueScans !== false, (v) => set('queueScans', v)), btn('Open the queue', () => queuePanel(), 'outline small', 'list')) },
    ];
  }
  function historyRow(sw) {
    const box = h('div.row.tight', { style: { gap: '10px', alignItems: 'center', flexWrap: 'wrap' } }, h('span.muted.small', 'Reading…'));
    folders().then((f) => {
      if (f.fixed) { fill(box, h('span.muted.small', f.fixedReason)); return; }
      if (!f.history.available) { fill(box, h('span.muted.small', 'Git is not installed on this computer, so local history is off. Install Git to turn it on.')); return; }
      fill(box, sw(f.history.on, async (v) => { try { await api('POST', '/api/tools/folders/history', { on: v }); toast(v ? 'Local history is on.' : 'Local history is off. Existing versions are kept.'); foldersCache = null; } catch (e) { toast(e.message); } }),
        seg7(String(f.profile.commits), 'versions'),
        btn('Record a version now', async () => { try { const r = await api('POST', '/api/tools/folders/snapshot', {}); toast(r.committed ? `Recorded. ${r.commits} versions in all.` : 'Nothing changed since the last version.'); redrawSettings(); } catch (e) { toast(e.message); } }, 'outline small', 'check'));
    }).catch((e) => fill(box, h('span.err-text', e.message)));
    return box;
  }
  const goSetting = (label, grp) => () => { prefs().settingsGroup = grp; savePrefs(); return App().go('settings').then(() => setTimeout(() => { const el = document.querySelector(`[data-setting="${label}"]`); if (el) { el.scrollIntoView({ block: 'center', behavior: calm() ? 'auto' : 'smooth' }); el.classList.add('tl-flash'); setTimeout(() => el.classList.remove('tl-flash'), 1600); } }, 120)); };
  function commands() {
    return [
      { icon: 'terminal', label: 'Base64 toolkit', keys: 'base64 encode decode data url tools', run: () => App().go('tools') },
      { icon: 'list', label: 'Job queue', keys: 'queue jobs waiting scans', run: () => queuePanel() },
      { icon: 'box', label: 'Choose the profile folder', keys: 'profile folder data move', run: goSetting('Profile folder', 'folders') },
      { icon: 'box', label: 'Choose the save folder', keys: 'save folder documents', run: goSetting('Save folder', 'folders') },
      { icon: 'terminal', label: 'Choose the external editor', keys: 'editor vs code', run: goSetting('External editor', 'folders') },
    ];
  }

  // ---------- Register the page and the queue pill ----------
  const A = App();
  if (A && !A.NAV.some((n) => n[0] === 'tools')) {
    const at = A.NAV.findIndex((n) => n[0] === 'docs');
    A.NAV.splice(at < 0 ? A.NAV.length - 1 : at, 0, ['tools', 'terminal', 'Tools']);
    A.VIEWS.tools = () => toolsPage();
  }
  document.body.append(h('button.tl-qpill#tl-qpill', { type: 'button', hidden: true, 'aria-label': 'Open the job queue', onclick: () => queuePanel() }, ic('list', 16), h('span', 'Queue'), h('b', '0')));
  // Report an unreachable profile folder once the app is up, and pick up the queue where it was.
  setTimeout(async () => {
    try { const f = await folders(true); if (f.profile && f.profile.problem) toast(`${f.profile.problem.reason} The app started on the default folder. See Settings, Folders and editor.`); } catch { /* signed out or web */ }
    reconcile();
  }, 2000);

  window.Jobs = Jobs;
  window.Tools = { pathBox, browseDialog, presets, registerPresets, studioBlank, editorButton, rows, GROUPS, EXPORT_KEYS, commands, contextItems, queue: queuePanel, jobs: Jobs };
})();
