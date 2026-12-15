'use strict';
// Quick add: wherever the app points at a setting or another screen ("set it in Settings",
// "uses the language setting", "details are on the Dependencies screen"), a small + button sits
// right beside the pointer and does it inline. A quick entry writes the very same stored value as
// its Settings row, through the same save, so the two can never disagree.
// LINKS is the hand-written list of every pointer; the tests check each against the Settings rows.
// Any element can also opt in with data-quickadd="<link id>".
(function (root, f) {
  const M = f();
  if (typeof module === 'object' && module.exports) module.exports = M;
  else if (root.document) root.QuickAdd = M.install(root);
})(typeof self !== 'undefined' ? self : this, function () {
  // kind: 'launchCode' (the launch code, saved by the server exactly like Settings, Safety),
  //       'seg' | 'toggle' (a preference, prefKey must match the Settings row's key in explain.js),
  //       'route' (opens a screen), 'command' (runs a palette command), 'group' (opens a Settings group).
  const LINKS = [
    { id: 'launch-code', label: 'Set the launch code', target: 'Launch code', kind: 'launchCode', when: 'noLaunchCode', textHas: 'launch code',
      at: ['[data-info="fullnuke.code"]', '.momentum', '.consolestrip [title^="No launch code"]', '[data-setting="Safety lights"] .setctl'] },
    { id: 'narrator-language', label: 'Language', target: 'Language', kind: 'seg', prefKey: 'lang', options: [['en', 'English'], ['yue', '廣東話'], ['both', 'Both']],
      at: ['[data-setting="Spoken narrator"] .setctl'] },
    { id: 'rainbow-motion', label: 'Reduce motion', target: 'Reduce motion', kind: 'toggle', prefKey: 'reduceMotion', at: ['[data-setting="Rainbow speed"] .setctl'] },
    { id: 'focus-motion', label: 'Reduce motion', target: 'Reduce motion', kind: 'toggle', prefKey: 'reduceMotion', at: ['[data-setting="Low stimulation"] .setctl'] },
    { id: 'deps-screen', label: 'Open the Dependencies screen', target: 'deps', kind: 'route', at: ['[data-setting="Dependencies"] .setctl'] },
    { id: 'servers-screen', label: 'Open the Servers screen', target: 'servers', kind: 'route', at: ['[data-setting="Where the web app runs"] .setctl'] },
    { id: 'shortcut-palette', label: 'Open the command palette', target: 'palette', kind: 'command', at: ['[data-setting="Keyboard shortcuts"] .setctl'] },
    { id: 'lock-schedules', label: 'Open the schedules', target: 'schedule', kind: 'group', at: ['[data-setting="Lock a setting value"] .setctl'] },
    { id: 'schedule-locks', label: 'Open the locks', target: 'locks', kind: 'group', at: ['[data-setting="Schedule status"] .setlbl'] },
  ];
  const CODE = /^\d{6,8}$/;

  function install(win) {
    const { h, ic } = win.UI;
    const App = () => win.App;
    const prefs = () => App().S.prefs;
    const toast = (m) => win.UI.toast(m, 'plain');
    const byId = Object.fromEntries(LINKS.map((l) => [l.id, l]));
    const getPath = (o, p) => String(p).split('.').reduce((x, k) => (x && typeof x === 'object' ? x[k] : undefined), o);
    const setPath = (o, p, v) => { const parts = p.split('.'); let c = o; for (const k of parts.slice(0, -1)) { if (!c[k] || typeof c[k] !== 'object') c[k] = {}; c = c[k]; } c[parts[parts.length - 1]] = v; };
    const applies = (l, host) => {
      const st = App().S.state || {};
      if (l.when === 'noLaunchCode' && st.launchCodeSet) return false;
      if (l.textHas && !host.matches('[data-setting] .setctl') && !host.textContent.toLowerCase().includes(l.textHas) && !(host.title || '').toLowerCase().includes(l.textHas)) return false;
      return true;
    };
    // Same save path as the Settings rows: write the preference, then App.savePrefs (locks and schedules apply).
    function savePref(l, v) {
      const p = prefs(); const before = JSON.stringify(getPath(p, l.prefKey));
      setPath(p, l.prefKey, v); App().savePrefs();
      if (JSON.stringify(getPath(p, l.prefKey)) === before && JSON.stringify(v) !== before) return; // refused (locked); the lock says why
      toast(`${l.label} saved.`);
      if (l.prefKey === 'lang') setTimeout(() => App().go(App().S.route), 0);
    }
    function panelFor(l, close) {
      if (l.kind === 'launchCode') {
        const err = h('div.err-text.small', { role: 'alert' });
        const a = h('input', { type: 'password', inputmode: 'numeric', maxlength: '8', autocomplete: 'new-password', 'aria-label': 'New launch code, 6 to 8 digits' });
        const b = h('input', { type: 'password', inputmode: 'numeric', maxlength: '8', autocomplete: 'new-password', 'aria-label': 'Type the launch code again' });
        const go = async () => {
          err.textContent = '';
          if (!CODE.test(a.value)) { err.textContent = 'A launch code is 6 to 8 digits.'; return; }
          if (a.value !== b.value) { err.textContent = 'The two codes are different.'; return; }
          try {
            const r = await win.UI.api('POST', '/api/launch-code', { code: a.value });
            a.value = ''; b.value = '';
            if (!r.ok) { err.textContent = r.error || 'The launch code was not saved.'; return; }
            toast('Launch code saved.'); close();
            await App().refreshState(); App().go(App().S.route);
          } catch (e) { err.textContent = e.message; }
        };
        b.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); go(); } });
        return h('div.stack', h('div.small', 'Choose a code of 6 to 8 digits. Full nuke asks for it every time. Only a scrambled copy is kept.'),
          h('div.row.tight.qa-fields', h('label.field', 'Launch code', a), h('label.field', 'Again', b)), err, App().btn('Save the launch code', go, 'small', 'lock'));
      }
      if (l.kind === 'seg') return h('div.stack', h('div.small', l.label), win.UI.seg(l.options, getPath(prefs(), l.prefKey) || l.options[0][0], (v) => savePref(l, v), l.label));
      if (l.kind === 'toggle') return h('div', win.UI.toggle(l.label, !!getPath(prefs(), l.prefKey), (v) => savePref(l, v)));
      return null;
    }
    function run(l) {
      if (l.kind === 'route') return App().go(l.target);
      if (l.kind === 'command' && l.target === 'palette') return win.Shell && win.Shell.palette();
      if (l.kind === 'group') { prefs().settingsGroup = l.target; App().savePrefs(); return App().go('settings'); }
      return null;
    }
    function button(l, host) {
      const direct = ['route', 'command', 'group'].includes(l.kind);
      const b = h('button.qa-plus', { type: 'button', 'data-qa': l.id, 'aria-label': `Quick add: ${l.label}`, title: l.label, 'aria-expanded': direct ? null : 'false' }, h('b', { 'aria-hidden': 'true' }, '+'), h('span.qa-l', l.label));
      b.addEventListener('click', () => {
        if (direct) return run(l);
        const old = host.querySelector(`.qa-panel[data-qa="${l.id}"]`);
        if (old) { old.remove(); b.setAttribute('aria-expanded', 'false'); b.focus(); return; }
        const close = () => { const p = host.querySelector(`.qa-panel[data-qa="${l.id}"]`); if (p) p.remove(); b.setAttribute('aria-expanded', 'false'); if (document.body.contains(b)) b.focus(); };
        const panel = h('div.qa-panel', { 'data-qa': l.id, role: 'group', 'aria-label': l.label, onkeydown: (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } } }, panelFor(l, close));
        b.after(panel); b.setAttribute('aria-expanded', 'true');
        const f = panel.querySelector('input, button'); if (f) f.focus();
      });
      return b;
    }
    function decorate() {
      if (!App() || !App().S) return;
      const hosts = [];
      for (const l of LINKS) for (const sel of l.at) for (const el of document.querySelectorAll(sel)) hosts.push([l, el]);
      for (const el of document.querySelectorAll('[data-quickadd]')) { const l = byId[el.dataset.quickadd]; if (l) hosts.push([l, el]); }
      for (const [l, el] of hosts) {
        const has = el.querySelector(`:scope > .qa-plus[data-qa="${l.id}"]`) || (el.nextElementSibling && el.nextElementSibling.matches(`.qa-plus[data-qa="${l.id}"]`));
        const ok = applies(l, el);
        if (has && !ok) has.remove();
        if (has || !ok) continue;
        const b = button(l, el.matches('span, i, b') ? el.parentElement : el);
        if (el.matches('span, i, b')) el.after(b); else el.append(b);
      }
    }
    let queued = false;
    const queue = () => { if (queued) return; queued = true; requestAnimationFrame(() => { queued = false; decorate(); }); };
    const rootEl = document.getElementById('app');
    if (rootEl) new MutationObserver((muts) => { if (muts.some((m) => [...m.addedNodes].some((n) => !(n instanceof Element) || !n.matches('.qa-plus, .qa-panel')))) queue(); }).observe(rootEl, { childList: true, subtree: true });
    queue();
    return { LINKS, decorate };
  }
  return { LINKS, install };
});
