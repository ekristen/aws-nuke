'use strict';
// Toy locks: lock any element, tab or setting value from its right-click menu. A locked thing is
// really disabled (clicks, keys, typing, drags and its menu actions are refused) and opens its own
// unlock prompt instead. Locked setting values are put back whenever anything else tries to change
// them: Settings, schedules, the external settings file, the appearance editor or an import.
// It is a speed bump against accidents on this computer, not security, and the screens say so.
(function () {
  const { h, ic } = window.UI;
  const LC = window.LocksCore;
  const App = () => window.App;
  const prefs = () => App().S.prefs;
  const t = (s) => (window.UI.t ? window.UI.t(s) : s);
  const toast = (m, k) => window.UI.toast(m, k || 'plain');
  const K = { locks: 'toyLocks', secrets: 'toyLockSecrets', open: 'toyLocksOpen', tries: 'toyLockTries' };
  const read = (s, k, d) => { try { const v = JSON.parse(s.getItem(k) || 'null'); return v == null ? d : v; } catch { return d; } };
  let db = LC.load(read(localStorage, K.locks, null));
  let open = read(sessionStorage, K.open, {});
  let tries = read(sessionStorage, K.tries, {});
  const now = () => Date.now();
  const saveLocks = () => localStorage.setItem(K.locks, JSON.stringify(db));
  const saveOpen = () => sessionStorage.setItem(K.open, JSON.stringify(open));
  const saveTries = () => sessionStorage.setItem(K.tries, JSON.stringify(tries));
  const secrets = () => read(localStorage, K.secrets, {});
  const changed = () => { mark(); document.dispatchEvent(new CustomEvent('locks-changed')); };
  const reduced = () => !!(prefs().reduceMotion || (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches));

  // The local version history shared with the rest of the app. A lock's credential never goes in.
  function record(kind, detail) {
    try { const l = JSON.parse(localStorage.getItem('localHistory') || '[]'); l.push({ at: now(), kind, detail }); while (l.length > 200) l.shift(); localStorage.setItem('localHistory', JSON.stringify(l)); } catch { /* history is best effort */ }
  }

  const isOpen = (l) => LC.isOpen(open, l.id, now());
  const prefLocked = (key) => LC.prefLocked(db.locks, key, open, now());
  const tabLocked = (route) => LC.tabLocked(db.locks, route, open, now());
  const routeLabel = (r) => { const n = App().NAV.find((x) => x[0] === r); return n ? t(n[2]) : r; };

  // ---------- Guard for every preference save (hooked into App.savePrefs) ----------
  let lastGuardToast = 0;
  function guard(p) {
    const reverted = LC.guardPrefs(p, db.locks, open, now());
    if (reverted.length && now() - lastGuardToast > 1500) {
      lastGuardToast = now();
      toast(`${reverted.join(', ')} ${reverted.length > 1 ? 'are' : 'is'} locked, so ${reverted.length > 1 ? 'they stay' : 'it stays'} as ${reverted.length > 1 ? 'they were' : 'it was'}. Unlock from the right-click menu or Settings, Locks.`);
      if (App().S.route === 'settings') setTimeout(() => App().VIEWS.settings(), 0);
    }
    return reverted;
  }

  // ---------- Which elements a lock covers ----------
  function nodesOf(l) {
    if (l.kind === 'tab') return [...document.querySelectorAll(`[data-tab="${CSS.escape(l.target)}"], .nav[data-route="${CSS.escape(l.target)}"]`)];
    if (l.kind === 'pref') {
      const labels = Object.keys(LC.ROW_TO_PREF).filter((lbl) => LC.ROW_TO_PREF[lbl] === l.target);
      return labels.flatMap((lbl) => [...document.querySelectorAll(`#content [data-setting="${CSS.escape(lbl)}"]`)]);
    }
    if (l.route && l.route !== App().S.route) return [];
    try { return [...document.querySelectorAll(l.target)].filter((n) => n.closest('#app')); } catch { return []; }
  }
  function mark() {
    const want = new Map();
    for (const l of db.locks) for (const n of nodesOf(l)) want.set(n, { l, openNow: isOpen(l) });
    for (const n of document.querySelectorAll('.tl-locked, .tl-open')) if (!want.has(n)) { n.classList.remove('tl-locked', 'tl-open'); n.removeAttribute('data-lockid'); if (n.dataset.tlAria) { n.removeAttribute('aria-disabled'); delete n.dataset.tlAria; } }
    for (const [n, { l, openNow }] of want) {
      n.classList.toggle('tl-locked', !openNow); n.classList.toggle('tl-open', openNow);
      n.setAttribute('data-lockid', l.id);
      if (!openNow) { if (!n.hasAttribute('aria-disabled')) { n.setAttribute('aria-disabled', 'true'); n.dataset.tlAria = '1'; } }
      else if (n.dataset.tlAria) { n.removeAttribute('aria-disabled'); delete n.dataset.tlAria; }
    }
  }
  let queued = false;
  const queueMark = () => { if (queued) return; queued = true; requestAnimationFrame(() => { queued = false; mark(); }); };
  const appRoot = document.getElementById('app');
  if (appRoot) new MutationObserver(queueMark).observe(appRoot, { childList: true, subtree: true });

  const lockOf = (el) => { const n = el && el.closest && el.closest('.tl-locked'); return n ? db.locks.find((l) => l.id === n.dataset.lockid) : null; };

  // ---------- Every route into a locked element is refused and opens its unlock prompt ----------
  const PASS_KEYS = (e) => e.key === 'Tab' || e.key === 'Escape' || e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10') || (window.Keys && window.Keys.matches('Mod+Shift+L', e));
  function intercept(e) {
    if (e.target && e.target.closest && e.target.closest('.tl-pop')) return;
    const l = lockOf(e.target); if (!l) return;
    if (e.type === 'keydown' && PASS_KEYS(e)) return;
    if ((e.type === 'pointerdown' || e.type === 'mousedown' || e.type === 'auxclick') && e.button === 2) return;
    if (e.type === 'wheel' && !e.target.closest('.dial, .knob, input[type=range], .tl-wheel')) return;
    e.preventDefault(); e.stopImmediatePropagation();
    const activate = (e.type === 'click' && e.button === 0) || (e.type === 'keydown' && (e.key === 'Enter' || e.key === ' '));
    if (activate) unlockPrompt(l, e.target.closest('.tl-locked'));
  }
  for (const type of ['click', 'dblclick', 'auxclick', 'pointerdown', 'mousedown', 'keydown', 'beforeinput', 'input', 'change', 'paste', 'cut', 'drop', 'dragstart', 'submit']) window.addEventListener(type, intercept, { capture: true });
  window.addEventListener('wheel', intercept, { capture: true, passive: false });

  // Navigation through the shared App.go (tab strip, palette, shortcuts) asks before entering a locked tab.
  const realGo = App().go;
  App().go = function (route) {
    const l = db.locks.find((x) => x.kind === 'tab' && x.target === route);
    if (l && route !== App().S.route && !isOpen(l)) { unlockPrompt(l, document.querySelector(`[data-tab="${CSS.escape(route)}"]`) || document.querySelector(`.nav[data-route="${CSS.escape(route)}"]`), () => realGo(route)); return Promise.resolve(); }
    return realGo(route);
  };

  // ---------- Hold-to-confirm button ----------
  function holdButton(label, ms, onDone) {
    let start = 0; let raf = 0; let done = false;
    const fill = h('i.tl-fill', { 'aria-hidden': 'true' });
    const b = h('button.btn.tl-hold', { type: 'button', 'aria-label': `${label}. Press and hold for ${(ms / 1000).toFixed(1)} seconds.` }, fill, ic('lock', 18), h('span', label));
    const paint = (k) => { b.style.setProperty('--p', String(k)); };
    const step = () => { const k = Math.min(1, (now() - start) / ms); paint(k); if (k >= 1) { stop(); done = true; b.classList.add('tl-done'); onDone(); return; } raf = requestAnimationFrame(step); };
    const go = () => { if (start || done) return; start = now(); b.classList.add('tl-holding'); raf = requestAnimationFrame(step); };
    const stop = () => { cancelAnimationFrame(raf); start = 0; b.classList.remove('tl-holding'); if (!done) paint(0); };
    b.addEventListener('pointerdown', (e) => { if (e.button === 0) { b.setPointerCapture(e.pointerId); go(); } });
    for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) b.addEventListener(ev, stop);
    b.addEventListener('keydown', (e) => { if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) { e.preventDefault(); go(); } });
    b.addEventListener('keyup', (e) => { if (e.key === ' ' || e.key === 'Enter') stop(); });
    b.addEventListener('click', (e) => e.preventDefault());
    return b;
  }

  // ---------- Anchored, non-modal panels ----------
  let pop = null;
  function closePop() { if (pop) { const back = pop.back; pop.el.remove(); pop = null; if (back && back.focus && document.body.contains(back)) back.focus(); } }
  function floating(el, anchor) {
    closePop();
    const wrap = h('div.tl-pop', { role: 'dialog', 'aria-modal': 'false' }, el);
    document.body.append(wrap);
    const r = anchor && document.body.contains(anchor) ? anchor.getBoundingClientRect() : { left: window.innerWidth / 2 - 180, bottom: 120, top: 100 };
    const w = wrap.offsetWidth; const hh = wrap.offsetHeight;
    let top = r.bottom + 8; if (top + hh > window.innerHeight - 8) top = Math.max(8, r.top - hh - 8);
    wrap.style.left = `${Math.max(8, Math.min(r.left, window.innerWidth - w - 8))}px`; wrap.style.top = `${top}px`;
    pop = { el: wrap, back: anchor || document.activeElement };
    wrap.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closePop(); } });
    const f = wrap.querySelector('.tl-hold, input.tl-secret, input[type=password]') || wrap.querySelector('button'); if (f) f.focus();
    return wrap;
  }
  document.addEventListener('pointerdown', (e) => { if (pop && !pop.el.contains(e.target) && !e.target.closest('.ctxmenu')) closePop(); });

  let dataFolder = null;
  async function folder() {
    if (dataFolder !== null) return dataFolder;
    try { const r = await window.UI.api('GET', '/api/local-data'); dataFolder = r.folder || ''; } catch { dataFolder = ''; }
    return dataFolder;
  }
  function recoveryLine() {
    const line = h('p.muted.small.tl-recover', 'Locked out? This is a toy lock. Close the app and delete its local data folder, or clear this site\'s data in your browser for the web version; that clears every lock at once.');
    folder().then((f) => { if (f) line.replaceChildren('Locked out? This is a toy lock. Close the app and delete its local data folder: ', h('code.tl-path', f), ' . That clears every lock at once, and everything else the app keeps on this computer.'); });
    return line;
  }
  const disclosure = () => h('p.tl-honest', { role: 'note' }, 'A toy lock: it stops accidental changes on this computer. It is not security and does not encrypt or protect anything from someone else at this computer.');

  // ---------- Unlocking ----------
  function minutesChoice() { return Number(prefs().lockUnlockMinutes == null ? 5 : prefs().lockUnlockMinutes); }
  function unlockPrompt(l, anchor, after) {
    if (!l) return;
    let mins = minutesChoice();
    const err = h('div.err-text.small', { role: 'alert' });
    const finish = () => {
      open[l.id] = mins === 0 ? 0 : now() + mins * 60000; saveOpen();
      record('lock', `Unlocked ${l.label}`);
      closePop(); changed();
      toast(`${l.label} is unlocked ${mins === 0 ? 'until the app closes' : `for ${mins} minutes`}. Lock again from its right-click menu.`);
      if (after) after();
    };
    const check = async (secret) => {
      const st = tries[l.id];
      if (!LC.canTry(st, now())) { err.textContent = `Too many wrong tries. Try again in ${Math.ceil((st.waitUntil - now()) / 1000)} seconds.`; return; }
      const s = secrets()[l.id];
      let ok = false;
      if (s && s.hash) ok = LC.constantEqual(await LC.hashSecret(secret, s.salt, digest), s.hash);
      const r = LC.attempt(st, ok, now()); tries[l.id] = r.state; saveTries();
      if (ok) return finish();
      err.textContent = r.waitMs ? `That did not match. Wrong tries are paused for ${Math.ceil(r.waitMs / 1000)} seconds.` : 'That did not match. Try again, or see the line below if you are locked out.';
    };
    const dur = window.UI.seg([['5', '5 min'], ['30', '30 min'], ['0', 'Until the app closes']], String(mins), (v) => { mins = Number(v); }, 'Unlock for');
    let body;
    if (l.policy === 'hold') body = h('div.stack', h('p.small', 'Press and hold the button until the ring fills. Space or Enter held down works too.'), holdButton(`Unlock ${l.label}`, 1500, finish));
    else {
      const input = h('input.tl-secret', { type: 'password', autocomplete: 'off', 'aria-label': l.policy === 'pin' ? 'PIN' : 'Password', inputmode: l.policy === 'pin' ? 'numeric' : null, maxlength: l.policy === 'pin' ? '8' : '128', onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); check(input.value); } } });
      body = h('div.stack', h('label.field', l.policy === 'pin' ? 'PIN' : 'Password', input), l.policy === 'pin' ? pinPad(input) : null,
        App().btn('Unlock', () => check(input.value), '', 'lock'));
    }
    floating(h('div.stack.tl-panel', h('div.row.tight', ic('lock', 20), h('b.grow', `Unlock “${l.label}”`), h('button.hbtn', { type: 'button', 'aria-label': 'Cancel', onclick: closePop }, ic('x', 16))),
      h('div.muted.small', `${LC.KINDS[l.kind]} · ${LC.POLICIES[l.policy]}`), disclosure(), h('div', h('div.small', 'Unlock for'), dur), body, err, recoveryLine()), anchor);
  }
  // Keypad that types into the same box as the keyboard, so both feed one check.
  function pinPad(input) {
    const press = (d) => { if (d === 'C') input.value = ''; else if (d === '⌫') input.value = input.value.slice(0, -1); else if (input.value.length < 8) input.value += d; input.focus(); };
    return h('div.keypad.small.tl-pad', { role: 'group', 'aria-label': 'PIN keypad' }, ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'C', '0', '⌫'].map((d) => h('button', { type: 'button', 'aria-label': d === '⌫' ? 'Delete one digit' : d === 'C' ? 'Clear' : `Digit ${d}`, onclick: () => press(d) }, d)));
  }
  const digest = (data) => crypto.subtle.digest('SHA-256', data);

  function relock(l) { delete open[l.id]; saveOpen(); if (l.kind === 'pref') capture(l); record('lock', `Locked ${l.label} again`); changed(); toast(`${l.label} is locked again.`); }
  // When a setting lock closes again, it keeps the value the setting has now.
  function capture(l) { const v = LC.getPath(prefs(), LC.PREFS[l.target].path); l.value = v === undefined ? null : v; saveLocks(); }
  setInterval(() => {
    const gone = LC.expired(open, now());
    if (!gone.length) return;
    for (const id of gone) { delete open[id]; const l = db.locks.find((x) => x.id === id); if (l && l.kind === 'pref') capture(l); }
    saveOpen(); changed();
    toast(gone.length > 1 ? `${gone.length} locks closed again.` : 'An unlocked item is locked again.');
  }, 5000);

  // ---------- Creating a lock ----------
  function lockWizard(spec, anchor) {
    const existing = db.locks.find((l) => l.id === LC.idFor(spec.kind, spec.target));
    if (existing) return unlockPrompt(existing, anchor);
    let policy = 'hold'; let understood = false;
    const err = h('div.err-text.small', { role: 'alert' });
    const creds = h('div.stack');
    const a = h('input', { type: 'password', autocomplete: 'new-password' }); const b = h('input', { type: 'password', autocomplete: 'new-password' });
    const drawCreds = () => {
      a.value = ''; b.value = '';
      if (policy === 'hold') return creds.replaceChildren(h('p.muted.small', 'No code: unlocking means pressing and holding a button for 1.5 seconds.'));
      const pin = policy === 'pin';
      a.setAttribute('aria-label', pin ? 'New PIN' : 'New password'); b.setAttribute('aria-label', pin ? 'Type the PIN again' : 'Type the password again');
      a.inputMode = pin ? 'numeric' : 'text'; b.inputMode = a.inputMode; a.maxLength = pin ? 8 : 128; b.maxLength = a.maxLength;
      creds.replaceChildren(h('label.field', pin ? 'New PIN (4 to 8 digits)' : 'New password (8 to 128 characters)', a), pin ? pinPad(a) : null, h('label.field', 'Type it again', b));
    };
    drawCreds();
    const create = async () => {
      err.textContent = '';
      if (!understood) { err.textContent = 'Tick the box to confirm you understand this is a toy lock.'; return; }
      if (policy !== 'hold') {
        const bad = policy === 'pin' ? LC.checkPin(a.value) : LC.checkPassword(a.value);
        if (bad) { err.textContent = bad; return; }
        if (a.value !== b.value) { err.textContent = 'The two entries are different.'; return; }
      }
      const value = spec.kind === 'pref' ? LC.getPath(prefs(), LC.PREFS[spec.target].path) : undefined;
      const r = LC.makeLock(spec.kind, spec.target, { label: spec.label, policy, value: value === undefined ? null : value, route: spec.route });
      if (!r.ok) { err.textContent = r.errors.join(' '); return; }
      if (policy !== 'hold') {
        const salt = [...crypto.getRandomValues(new Uint8Array(16))].map((x) => x.toString(16).padStart(2, '0')).join('');
        const s = secrets(); s[r.lock.id] = { salt, hash: await LC.hashSecret(a.value, salt, digest) };
        localStorage.setItem(K.secrets, JSON.stringify(s));
      }
      a.value = ''; b.value = '';
      db.locks.push(r.lock); saveLocks(); delete open[r.lock.id]; saveOpen();
      record('lock', `Locked ${r.lock.label} (${LC.POLICIES[policy]})`);
      closePop(); changed();
      toast(`${r.lock.label} is locked. Its right-click menu or Settings, Locks unlocks it.`);
    };
    floating(h('div.stack.tl-panel', h('div.row.tight', ic('lock', 20), h('b.grow', `Lock “${spec.label}”`), h('button.hbtn', { type: 'button', 'aria-label': 'Cancel', onclick: closePop }, ic('x', 16))),
      h('div.muted.small', `${LC.KINDS[spec.kind]}${spec.kind === 'pref' ? `, kept at its current value` : spec.kind === 'element' ? ` on ${spec.route ? routeLabel(spec.route) : 'every screen'}` : ''}`),
      disclosure(),
      h('div', h('div.small', 'How it unlocks'), window.UI.seg(Object.entries(LC.POLICIES), policy, (v) => { policy = v; drawCreds(); }, 'How it unlocks')),
      creds,
      window.UI.toggle('I understand this is a toy lock, and that deleting the app\'s local data clears it', false, (v) => { understood = v; }),
      recoveryLine(), err,
      h('div.row.tight', { style: { gap: '8px' } }, App().btn('Lock it', create, '', 'lock'), App().btn('Cancel', closePop, 'text'))), anchor);
  }

  function removeLock(l, anchor) {
    const doRemove = () => {
      db.locks = db.locks.filter((x) => x.id !== l.id); saveLocks();
      const s = secrets(); delete s[l.id]; localStorage.setItem(K.secrets, JSON.stringify(s));
      delete open[l.id]; saveOpen(); delete tries[l.id]; saveTries();
      record('lock', `Removed the lock on ${l.label}`); changed(); toast(`The lock on ${l.label} is removed.`);
      if (App().S.route === 'settings') App().VIEWS.settings();
    };
    if (isOpen(l)) return doRemove();
    unlockPrompt(l, anchor, doRemove);
  }

  // ---------- Right-click menu entries ----------
  const PICK = 'button, a, input, select, textarea, [role="tab"], [role="switch"], [role="slider"], .setrow, .setblock, .seg, .dial, .chip, .pill, h2, label, tr, .card';
  function elementSpec(target) {
    const el = target.closest(PICK) || target;
    if (!el.closest('#app') || el.closest('.tl-pop') || el.matches('#app, main, #content, .content, header.top, nav.rail')) return null;
    const key = window.LookCheck && window.LookCheck.elementKey ? window.LookCheck.elementKey(el) : null;
    if (!key) return null;
    const name = (el.getAttribute('aria-label') || el.dataset.setting || el.textContent || el.tagName).replace(/\s+/g, ' ').trim().slice(0, 48) || el.tagName.toLowerCase();
    return { kind: 'element', target: key, label: name, route: el.closest('#content') ? App().S.route : null, el };
  }
  function contextItems(target) {
    const items = [];
    const lockedHere = lockOf(target);
    const openHere = (() => { const n = target.closest('.tl-open'); return n ? db.locks.find((l) => l.id === n.dataset.lockid) : null; })();
    if (lockedHere) items.push({ icon: 'lock', label: `Unlock “${lockedHere.label}”…`, shortcut: 'lockElement', lockItem: true, run: () => unlockPrompt(lockedHere, target.closest('.tl-locked')) });
    if (openHere) items.push({ icon: 'lock', label: `Lock “${openHere.label}” again`, lockItem: true, run: () => relock(openHere) });
    if (!lockedHere && !openHere) {
      const tab = target.closest('[data-tab], .nav[data-route]');
      if (tab) { const r = tab.dataset.tab || tab.dataset.route; items.push({ icon: 'lock', label: `Lock the ${routeLabel(r)} tab…`, lockItem: true, run: () => lockWizard({ kind: 'tab', target: r, label: `${routeLabel(r)} tab` }, tab) }); }
      const row = target.closest('[data-setting]');
      const pk = row && LC.ROW_TO_PREF[row.dataset.setting];
      if (pk) items.push({ icon: 'lock', label: `Lock the ${LC.PREFS[pk].label} value…`, lockItem: true, run: () => lockWizard({ kind: 'pref', target: pk, label: LC.PREFS[pk].label }, row) });
      const spec = elementSpec(target);
      if (spec && !tab) items.push({ icon: 'lock', label: 'Lock this element…', shortcut: 'lockElement', lockItem: true, run: () => lockWizard(spec, spec.el) });
    }
    if (db.locks.length) items.push({ icon: 'list', label: `Manage locks (${db.locks.length})`, lockItem: true, run: manage });
    if (items.length) items.push({ sep: true });
    return items;
  }
  // Inside a locked element, every other menu action is shown but refused.
  function guardItems(target, items) {
    if (!lockOf(target)) return items;
    return items.map((it) => (it.sep || it.lockItem || it.safe ? it : Object.assign({}, it, { disabled: true, label: `${it.label} (locked)` })));
  }

  function manage() { prefs().settingsGroup = 'locks'; App().savePrefs(); App().go('settings'); }
  if (window.Keys) {
    window.Keys.bind({ id: 'lockElement', combo: 'Mod+Shift+L', label: 'Lock or unlock the focused element', run: () => {
      const a = document.activeElement;
      if (!a || a === document.body || !a.closest('#app')) { toast('Tab to an element first, then press the shortcut to lock or unlock it.'); return; }
      const l = lockOf(a); if (l) return unlockPrompt(l, a.closest('.tl-locked'));
      const n = a.closest('.tl-open'); if (n) { const ol = db.locks.find((x) => x.id === n.dataset.lockid); if (ol) return relock(ol); }
      const spec = elementSpec(a); if (spec) lockWizard(spec, spec.el);
    } });
  }

  // ---------- Settings: the Locks list and quick lock controls ----------
  function locksList() {
    const list = h('div.tl-list', { role: 'list', 'aria-label': 'Locks' });
    const text = (l) => `${l.label} ${LC.KINDS[l.kind]} ${LC.POLICIES[l.policy]} ${isOpen(l) ? 'unlocked' : 'locked'} ${l.kind === 'tab' ? routeLabel(l.target) : l.target}`;
    const q = window.UI.searchx({ placeholder: 'Search locks', label: 'Search locks', sample: () => db.locks.map((l) => l.label), onchange: () => draw(), count: () => [db.locks.filter((l) => q.test(text(l))).length, db.locks.length] });
    function draw() {
      const vis = db.locks.filter((l) => q.test(text(l)));
      list.replaceChildren(...(vis.length ? vis.map((l) => {
        const o = isOpen(l);
        const until = o ? (open[l.id] === 0 ? 'until the app closes' : `until ${new Date(open[l.id]).toLocaleTimeString([], { hour12: false, hour: '2-digit', minute: '2-digit' })}`) : '';
        const row = h('div.tl-row', { role: 'listitem' },
          h('span.tl-pad-ic' + (o ? '.open' : ''), { 'aria-hidden': 'true' }, ic('lock', 18)),
          h('div.grow', h('b', l.label), h('div.muted.small', `${LC.KINDS[l.kind]} · ${LC.POLICIES[l.policy]} · ${o ? `unlocked ${until}` : 'locked'}${l.kind === 'pref' ? ` · kept at ${JSON.stringify(l.value)}` : ''}`)),
          o ? App().btn('Lock again', () => { relock(l); draw(); }, 'outline small', 'lock') : App().btn('Unlock…', (e) => unlockPrompt(l, e.currentTarget, draw), 'tonal small', 'lock'),
          App().btn('Remove…', (e) => removeLock(l, e.currentTarget), 'text small', 'x'));
        return row;
      }) : [h('p.muted.small', db.locks.length ? 'No lock matches.' : 'No locks yet. Right-click anything and choose Lock this element, or use the controls below.')]));
    }
    draw();
    const exp = window.Data && window.Data.exportDialog ? App().btn('Export the list', () => window.Data.exportDialog('Export the lock list', db.locks.map((l) => ({ label: l.label, kind: LC.KINDS[l.kind], policy: LC.POLICIES[l.policy], state: isOpen(l) ? 'unlocked' : 'locked', target: l.target, created: new Date(l.createdAt).toISOString() })), { name: 'locks' }), 'text small', 'down') : null;
    return h('div.stack.tl-manage', q.el, list, exp);
  }
  function quickPref() {
    let key = 'theme';
    return h('div.row.tight', { style: { gap: '8px', flexWrap: 'wrap', alignItems: 'center' } },
      window.UI.pick(Object.entries(LC.PREFS).map(([k, v]) => [k, v.label]), key, (v) => { key = v; }, 'Setting to lock'),
      App().btn('Lock it…', (e) => lockWizard({ kind: 'pref', target: key, label: LC.PREFS[key].label }, e.currentTarget), 'outline small', 'lock'));
  }
  function quickTab() {
    let r = App().NAV[0][0];
    return h('div.row.tight', { style: { gap: '8px', flexWrap: 'wrap', alignItems: 'center' } },
      window.UI.pick(App().NAV.map((n) => [n[0], t(n[2])]), r, (v) => { r = v; }, 'Tab to lock'),
      App().btn('Lock it…', (e) => lockWizard({ kind: 'tab', target: r, label: `${routeLabel(r)} tab` }, e.currentTarget), 'outline small', 'lock'));
  }
  const GROUPS = [['locks', 'lock', 'Locks']];
  function rows({ A }) {
    const p = prefs();
    return [
      { grp: 'locks', label: 'Toy locks', keys: 'lock locked unlock padlock pin password hold list toy', help: 'Everything you have locked. Right-click anything to lock it; locked things show a padlock.', control: locksList },
      { grp: 'locks', label: 'Lock a setting value', keys: 'lock setting value theme language accent', help: 'Keeps a setting at its current value until you unlock it. Schedules and settings files skip it.', control: quickPref },
      { grp: 'locks', label: 'Lock a tab', keys: 'lock tab screen route', help: 'A locked tab asks to be unlocked before it opens.', control: quickTab },
      { grp: 'locks', label: 'Unlock duration', keys: 'unlock minutes duration session relock', help: 'How long something stays unlocked before it locks again by itself. Every lock is locked again when the app starts.', control: () => window.UI.seg([['5', '5 min'], ['30', '30 min'], ['0', 'Until the app closes']], String(p.lockUnlockMinutes == null ? 5 : p.lockUnlockMinutes), (v) => { p.lockUnlockMinutes = Number(v); A.savePrefs(); }, 'Unlock duration') },
      { grp: 'locks', label: 'Locked-out recovery', keys: 'forgot pin password recovery reset locked out data folder', help: 'What to do if you forget a PIN or password.', control: () => h('div.stack', disclosure(), recoveryLine()) },
    ];
  }
  function commands() {
    return [
      { icon: 'lock', label: 'Manage locks', keys: 'locks toy lock unlock padlock', run: manage },
      { icon: 'lock', label: 'Lock or unlock the focused element', keys: 'lock element', shortcut: 'lockElement', run: () => { const b = window.Keys && window.Keys.get('lockElement'); if (b) b.run(); } },
      ...db.locks.filter((l) => !isOpen(l)).map((l) => ({ icon: 'lock', label: `Unlock ${l.label} (locked)`, keys: `unlock locked ${l.kind}`, run: () => unlockPrompt(l, nodesOf(l)[0]) })),
    ];
  }

  // A locked value also wins over whatever was saved before the lock was last checked.
  if (LC.guardPrefs(prefs(), db.locks, open, now()).length) App().savePrefs();
  mark();
  window.Locks = { guard, contextItems, guardItems, prefLocked, tabLocked, mark, rows, GROUPS, commands, lockWizard, unlockPrompt, holdButton, list: () => db.locks.slice(), isOpen };
})();
