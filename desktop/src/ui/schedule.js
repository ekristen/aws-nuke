'use strict';
// Scheduled settings and an external settings file. Rules switch the language, the look and focus
// mode at chosen times; a JSON file on this computer can set the same values. Neither replaces the
// settings you chose yourself: those stay saved underneath and come back when a rule ends. A value
// you change by hand while a rule holds it stays yours until you press Resume schedule, and a
// locked value is never touched. The rules live in this browser's storage; nothing leaves the computer.
(function () {
  const { h, ic } = window.UI;
  const SC = window.ScheduleCore;
  const App = () => window.App;
  const prefs = () => App().S.prefs;
  const t = (s) => (window.UI.t ? window.UI.t(s) : s);
  const toast = (m, k) => window.UI.toast(m, k || 'plain');
  const KEY = 'scheduledSettings';
  const clampEvery = (n) => Math.max(15, Math.min(3600, Math.round(Number(n) || 60)));

  // ---------- Stored state ----------
  function loadState() {
    let raw = null; try { raw = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch { raw = null; }
    const m = SC.migrate(raw && { version: raw.version, rules: raw.rules }, false);
    const src = (raw && raw.source) || {};
    const ov = (raw && raw.override) || {};
    return {
      version: SC.VERSION, rules: m.schedule.rules, dropped: m.errors,
      source: { path: typeof src.path === 'string' ? src.path.slice(0, 1024) : '', on: !!src.on, every: clampEvery(src.every) },
      override: { all: ov.all && (ov.all.until == null || Number.isFinite(ov.all.until)) ? { until: ov.all.until == null ? null : Number(ov.all.until) } : null, keys: Array.isArray(ov.keys) ? ov.keys.filter((k) => SC.FIELDS[k]) : [] },
    };
  }
  const st = loadState();
  const saveState = () => localStorage.setItem(KEY, JSON.stringify({ version: st.version, rules: st.rules, source: st.source, override: st.override }));
  function record(detail) {
    try { const l = JSON.parse(localStorage.getItem('localHistory') || '[]'); l.push({ at: Date.now(), kind: 'schedule', detail }); while (l.length > 200) l.shift(); localStorage.setItem('localHistory', JSON.stringify(l)); } catch { /* best effort */ }
  }
  if (st.dropped.length) setTimeout(() => toast(`Some saved schedule rules could not be read and were left out: ${st.dropped.slice(0, 2).join(' ')}`), 1200);

  // Values held by a rule or the file, and the base values underneath them (memory only).
  const mem = { base: {}, applied: {} };
  let source = { values: {}, ok: null, at: 0, errors: [], mtime: 0, note: '' };
  let last = { layers: { values: {}, from: {} }, skipped: {}, eff: { values: {}, by: {}, active: [] }, next: null };
  const locked = (k) => !!(window.Locks && window.Locks.prefLocked(k));
  const paused = (k) => SC.paused(st.override, k, Date.now());

  // ---------- Applying ----------
  let deferredRedraw = false;
  function afterChange(keys) {
    const p = prefs(); const r = document.documentElement; const a = p.adhd || {};
    r.classList.toggle('adhd-focus', !!a.focus); r.classList.toggle('adhd-lowstim', !!a.lowstim);
    if (keys.includes('fontSize') && window.Look && window.Look.applyLook) window.Look.applyLook();
    if (keys.some((k) => ['lang', 'focus', 'lowstim', 'funny', 'emoji'].includes(k))) redrawSoon();
  }
  function redrawSoon() {
    // Only redraw a screen that is already showing; the first render after start-up picks the values up itself.
    if (!document.getElementById('content') || !App().S.state || App().S.state.locked) return;
    const a = document.activeElement;
    if (a && a.matches && a.matches('input, textarea, select') && a.closest('#content')) { deferredRedraw = true; return; }
    deferredRedraw = false; App().go(App().S.route);
  }
  document.addEventListener('focusout', () => { if (deferredRedraw) setTimeout(() => { if (deferredRedraw) redrawSoon(); }, 300); });

  let nextTimer = null;
  function tick() {
    if (!App() || !App().S) return;
    const now = new Date();
    if (st.override.all && st.override.all.until != null && now.getTime() >= st.override.all.until) { st.override.all = null; saveState(); toast('The schedule pause ended, so the schedule is running again.'); }
    last.eff = SC.effective(st.rules, now);
    last.layers = SC.layers(st.source.on ? source.values : {}, last.eff);
    const res = SC.applyOverlay(prefs(), mem, last.layers.values, { locked, paused });
    last.skipped = res.skipped;
    last.next = SC.nextChange(st.rules, now);
    if (res.changed.length) { App().savePrefs(); afterChange(res.changed); }
    paintAll();
    clearTimeout(nextTimer);
    if (last.next) { const ms = last.next.at.getTime() - Date.now() + 250; if (ms < 2147483000) nextTimer = setTimeout(tick, Math.max(250, ms)); }
  }
  // Called from App.savePrefs: a value changed by hand while a rule held it becomes the person's own.
  function persistable(p) {
    const changed = SC.captureManual(p, mem);
    if (changed.length) {
      st.override.keys = [...new Set(st.override.keys.concat(changed))]; saveState();
      toast(`You changed ${changed.map((k) => SC.FIELDS[k].label).join(', ')} yourself, so the schedule leaves ${changed.length > 1 ? 'them' : 'it'} alone until you press Resume schedule.`);
      setTimeout(paintAll, 0);
    }
    return SC.persistable(p, mem);
  }
  function resume() { st.override = { all: null, keys: [] }; saveState(); record('Resumed the schedule'); tick(); toast('The schedule is running again.'); }
  function pause(untilNext) {
    st.override.all = { until: untilNext && last.next ? last.next.at.getTime() : null }; saveState();
    record(untilNext ? 'Paused the schedule until the next change' : 'Paused the schedule'); tick();
    toast(untilNext && last.next ? `The schedule is paused until ${hm(last.next.at)}.` : 'The schedule is paused until you resume it.');
  }
  setInterval(tick, 15000);
  document.addEventListener('locks-changed', () => { tick(); App().savePrefs(); });
  window.addEventListener('storage', (e) => { if (e.key === KEY) { Object.assign(st, loadState()); tick(); } });

  // ---------- External settings file ----------
  let gen = 0; let srcTimer = null; let lastErr = '';
  async function readSource(manual) {
    const my = ++gen;
    if (!st.source.on || !st.source.path) { source = { values: {}, ok: null, at: 0, errors: [], mtime: 0, note: '' }; tick(); return; }
    let r;
    try { r = await window.UI.api('POST', '/api/settings-source', { path: st.source.path }); } catch (e) { r = { ok: false, errors: [e.message || 'The file could not be read.'] }; }
    if (my !== gen) return; // an older read finished after a newer one started
    if (r.ok) {
      const moved = JSON.stringify(r.values) !== JSON.stringify(source.values);
      source = { values: r.values, ok: true, at: Date.now(), errors: [], mtime: r.mtime || 0, note: r.note || '' };
      lastErr = '';
      if (moved || manual) toast(manual ? 'Settings file read and applied.' : 'The settings file changed and was applied.');
    } else {
      // Keep the last valid values; say plainly that the new content was not applied.
      source = Object.assign({}, source, { ok: false, at: Date.now(), errors: r.errors || ['The file could not be read.'] });
      const msg = source.errors[0];
      if (manual || msg !== lastErr) toast(`Settings file not applied: ${msg}${Object.keys(source.values).length ? ' The last good values stay in effect.' : ''}`);
      lastErr = msg;
    }
    tick();
  }
  function restartSource() {
    clearInterval(srcTimer); srcTimer = null;
    if (st.source.on && st.source.path) srcTimer = setInterval(() => readSource(false), st.source.every * 1000);
    readSource(false);
  }

  // ---------- Readouts ----------
  const hm = (d) => d.toLocaleTimeString([], { hour12: false, hour: '2-digit', minute: '2-digit' });
  const dayName = (d) => SC.DAY_NAMES[d.getDay()];
  const ruleName = (id) => { const r = st.rules.find((x) => x.id === id); return r ? r.label : id; };
  const painters = new Set();
  function paintAll() { for (const p of [...painters]) { if (!p.el.isConnected) painters.delete(p); else p.paint(); } }
  setInterval(() => { for (const p of painters) if (p.el.isConnected && p.fast) p.fast(); }, 1000);
  function tzLine() {
    const tz = (Intl.DateTimeFormat().resolvedOptions().timeZone) || 'this computer\'s time zone';
    const jan = new Date(new Date().getFullYear(), 0, 1).getTimezoneOffset(); const jul = new Date(new Date().getFullYear(), 6, 1).getTimezoneOffset();
    return `Times follow this computer's clock in ${tz}${jan !== jul ? ', which changes for daylight saving time; rules follow the wall clock, so 22:00 stays 22:00 after the change' : ', which has no daylight saving changes'}.`;
  }

  function statusPanel() {
    const why = h('div.sc-why', { role: 'status', 'aria-live': 'polite' });
    const digits = h('span.digits', { 'aria-hidden': 'true' }, '--:--:--');
    const cdLabel = h('span.s7lbl', 'Next change');
    const cd = h('div.seg7.sc-cd', { role: 'timer', 'aria-label': 'Time to the next scheduled change' }, digits, cdLabel);
    const lamps = h('div.annun.mini.sc-lamps', { role: 'list', 'aria-label': 'Schedule lights' });
    const actions = h('div.row.tight.sc-actions');
    const fast = () => {
      if (!last.next) { digits.textContent = '--:--:--'; cd.setAttribute('aria-valuetext', 'No change coming'); return; }
      const ms = last.next.at.getTime() - Date.now(); digits.textContent = SC.countdown(ms);
      cd.setAttribute('aria-label', `Next change at ${hm(last.next.at)} on ${dayName(last.next.at)}`);
    };
    const paint = () => {
      const now = Date.now();
      const lamp = (text, tone) => h('span' + (tone ? '.' + tone : ''), { role: 'listitem', 'aria-label': `${text}: ${tone ? 'on' : 'off'}` }, text);
      const ovOn = SC.overrideActive(st.override, now);
      lamps.replaceChildren(lamp('Schedule', st.rules.some((r) => r.enabled) ? 'ok' : ''), lamp('Rule active', last.eff.active.length ? 'warn' : ''), lamp('Paused', ovOn ? 'alarm' : ''),
        lamp('Settings file', st.source.on ? (source.ok === false ? 'alarm' : source.ok ? 'ok' : 'warn') : ''), lamp('Locked skip', Object.values(last.skipped).includes('locked') ? 'warn' : ''));
      const lines = [];
      const keys = Object.keys(last.layers.values);
      if (!keys.length) lines.push(h('p', st.rules.length || st.source.on ? 'Nothing scheduled right now, so your own settings are in effect.' : 'No rules yet. Add one below, or drag across a day on the week view.'));
      for (const k of keys) {
        const from = last.layers.from[k];
        const src = from === 'source' ? 'the settings file' : `rule “${ruleName(from.slice(5))}”`;
        const sk = last.skipped[k];
        lines.push(h('div.sc-line' + (sk ? '.skip' : ''), h('b', SC.FIELDS[k].label), ` ${SC.describeValue(k, last.layers.values[k])} `, h('span.muted', sk === 'locked' ? `would come from ${src}, but the value is locked` : sk === 'paused' ? `would come from ${src}, but you changed it yourself or paused the schedule` : `from ${src}`)));
      }
      if (last.eff.active.length > 1) lines.push(h('p.muted.small', `Several rules match. For each setting the higher priority wins, then the rule lower in the list.`));
      if (last.next) lines.push(h('p.muted.small', `Next change at ${hm(last.next.at)} on ${dayName(last.next.at)}: ${Object.keys(last.next.values).length ? Object.entries(last.next.values).map(([k, v]) => `${SC.FIELDS[k].label} ${SC.describeValue(k, v)}`).join(', ') : 'back to your own settings'}.`));
      if (st.override.all) lines.push(h('p.small', st.override.all.until ? `Paused until ${hm(new Date(st.override.all.until))}.` : 'Paused until you resume it.'));
      if (st.override.keys.length) lines.push(h('p.small', `Left to you after a manual change: ${st.override.keys.map((k) => SC.FIELDS[k].label).join(', ')}.`));
      why.replaceChildren(...lines);
      actions.replaceChildren(
        ovOn ? App().btn(t('Resume schedule'), resume, '', 'play') : App().btn('Pause until next change', () => pause(true), 'outline small', 'clock'),
        ovOn ? null : App().btn('Pause until I resume', () => pause(false), 'text small', 'x'));
      fast();
    };
    const el = h('div.sc-status', h('div.sc-top', cd, lamps), why, actions, h('p.muted.small', tzLine()));
    painters.add({ el, paint, fast });
    paint();
    return el;
  }

  // ---------- Week timeline: drag to create, move and resize ranges ----------
  const SNAP = 15;
  const snap = (m) => Math.round(m / SNAP) * SNAP;
  function commitRule(r, note) {
    const c = SC.checkRule(r);
    if (!c.ok) { toast(c.errors[0]); return false; }
    const i = st.rules.findIndex((x) => x.id === r.id);
    if (i >= 0) st.rules[i] = c.rule; else st.rules.push(c.rule);
    saveState(); if (note) record(note); tick();
    return true;
  }
  function addRule(day, start, end, fromWeek) {
    if (st.rules.length >= SC.MAX_RULES) { toast(`At most ${SC.MAX_RULES} rules.`); return; }
    const id = SC.newId(st.rules.map((r) => r.id));
    const r = { id, label: `Rule ${st.rules.length + 1}`, enabled: true, days: day == null ? 'every' : [day], start: SC.hhmm(start), end: SC.hhmm(end), from: null, to: null, priority: 0, values: { theme: 'light' } };
    if (commitRule(r, `Added the rule ${r.label}`)) { openRule = id; redrawEditor(); toast(fromWeek ? `${r.label} added. Pick what it changes below.` : `${r.label} added.`); }
  }
  let openRule = null;
  let editorHost = null;
  function redrawEditor() { if (editorHost && editorHost.isConnected) editorHost.replaceChildren(...editorKids()); }

  function weekView() {
    const grid = h('div.sc-week', { role: 'group', 'aria-label': 'Week view of the schedule. Drag across a day to add a rule.' });
    const hours = h('div.sc-hours', { 'aria-hidden': 'true' }, h('span'), ...[0, 3, 6, 9, 12, 15, 18, 21].map((x) => h('i', { style: { left: `${(x / 24) * 100}%` } }, `${String(x).padStart(2, '0')}`)));
    grid.append(hours);
    const now = new Date();
    for (let d = 0; d < 7; d++) {
      const track = h('div.sc-track', { 'data-day': String(d) });
      for (let x = 1; x < 24; x++) track.append(h('i.sc-tick' + (x % 6 ? '' : '.big'), { style: { left: `${(x / 24) * 100}%` }, 'aria-hidden': 'true' }));
      if (d === now.getDay()) track.append(h('i.sc-now', { style: { left: `${((now.getHours() * 60 + now.getMinutes()) / 1440) * 100}%` }, 'aria-hidden': 'true' }));
      st.rules.forEach((r, ri) => {
        for (const sgm of SC.weekSegments(r)) {
          const day = Math.floor(sgm.from / 1440); if (day !== d) continue;
          const a = sgm.from - day * 1440; const b = sgm.to - day * 1440;
          track.append(segment(r, ri, a, Math.min(1440, b), sgm));
        }
      });
      track.addEventListener('pointerdown', (e) => createDrag(e, track, d));
      grid.append(h('div.sc-row', h('span.sc-dl', SC.DAY_SHORT[d]), track));
    }
    return h('div.sc-weekwrap', grid, h('p.muted.small', 'Drag across a day to add a rule. Drag a range to move it, or its edges to change the start and end. With the keyboard: Tab to a range, arrows move it by 15 minutes, Shift with arrows changes the end, Alt with arrows changes the start, Enter opens the rule.'));
  }
  function segment(r, ri, a, b, sgm) {
    const label = `${r.label}: ${SC.describeRule(r)}`;
    const el = h('div.sc-seg.c' + (ri % 6) + (r.enabled ? '' : '.off') + (openRule === r.id ? '.sel' : ''), {
      style: { left: `${(a / 1440) * 100}%`, width: `${Math.max(0.6, ((b - a) / 1440) * 100)}%` }, tabindex: sgm.wrapped ? '-1' : '0', role: 'button', 'aria-label': label, title: label,
      onkeydown: (e) => segKeys(e, r), onclick: () => { if (!dragMoved) { openRule = r.id; redrawEditor(); } },
    }, h('i.sc-h.l', { 'aria-hidden': 'true' }), h('span.sc-sl', r.label), h('i.sc-h.r', { 'aria-hidden': 'true' }));
    el.addEventListener('pointerdown', (e) => { e.stopPropagation(); segDrag(e, el, r); });
    return el;
  }
  function shifted(r, ds, de) {
    const s = SC.minutesOf(r.start); const e = SC.minutesOf(r.end);
    return Object.assign({}, r, { start: SC.hhmm(s + ds), end: SC.hhmm(e + de) });
  }
  function segKeys(e, r) {
    const dir = e.key === 'ArrowRight' || e.key === 'ArrowUp' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowDown' ? -1 : 0;
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openRule = r.id; redrawEditor(); return; }
    if (!dir) return;
    e.preventDefault();
    const step = SNAP * dir;
    const next = e.shiftKey ? shifted(r, 0, step) : e.altKey ? shifted(r, step, 0) : shifted(r, step, step);
    if (commitRule(next)) { const id = r.id; redrawEditor(); const f = editorHost && editorHost.querySelector(`.sc-seg[aria-label^="${CSS.escape(next.label)}:"]`); if (f) f.focus(); record(`Moved the rule ${next.label} to ${next.start} to ${next.end}`); openRule = id; }
  }
  let dragMoved = false;
  function minuteAt(track, x) { const rc = track.getBoundingClientRect(); return Math.max(0, Math.min(1440, ((x - rc.left) / rc.width) * 1440)); }
  function segDrag(e, el, r) {
    if (e.button !== 0) return;
    const track = el.parentElement; const m0 = minuteAt(track, e.clientX);
    const mode = e.target.classList.contains('l') ? 'start' : e.target.classList.contains('r') ? 'end' : 'move';
    el.setPointerCapture(e.pointerId); dragMoved = false;
    let draft = r;
    const move = (ev) => {
      const dm = snap(minuteAt(track, ev.clientX) - m0); if (dm) dragMoved = true;
      draft = mode === 'move' ? shifted(r, dm, dm) : mode === 'start' ? shifted(r, dm, 0) : shifted(r, 0, dm);
      el.title = `${draft.start} to ${draft.end}`; el.querySelector('.sc-sl').textContent = `${draft.start}–${draft.end}`;
      const s = SC.minutesOf(draft.start); const en = SC.minutesOf(draft.end); const len = en > s ? en - s : 1440 - s + en;
      el.style.left = `${(s / 1440) * 100}%`; el.style.width = `${(Math.min(len, 1440 - s) / 1440) * 100}%`;
    };
    const up = () => { el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); if (dragMoved && commitRule(draft, `Changed the times of ${draft.label} to ${draft.start} to ${draft.end}`)) redrawEditor(); setTimeout(() => { dragMoved = false; }, 0); };
    el.addEventListener('pointermove', move); el.addEventListener('pointerup', up);
  }
  function createDrag(e, track, day) {
    if (e.button !== 0) return;
    const a = snap(minuteAt(track, e.clientX));
    const ghost = h('div.sc-seg.ghost', { style: { left: `${(a / 1440) * 100}%`, width: '0%' } });
    track.append(ghost); track.setPointerCapture(e.pointerId);
    let b = a;
    const move = (ev) => { b = snap(minuteAt(track, ev.clientX)); const lo = Math.min(a, b); ghost.style.left = `${(lo / 1440) * 100}%`; ghost.style.width = `${(Math.abs(b - a) / 1440) * 100}%`; ghost.textContent = `${SC.hhmm(lo)}–${SC.hhmm(Math.max(a, b))}`; };
    const up = () => { track.removeEventListener('pointermove', move); track.removeEventListener('pointerup', up); ghost.remove(); if (Math.abs(b - a) >= SNAP) addRule(day, Math.min(a, b), Math.max(a, b) % 1440, true); };
    track.addEventListener('pointermove', move); track.addEventListener('pointerup', up);
  }

  // ---------- Rule cards: native date and time pickers, weekday keys, the settings to change ----------
  function valueControl(k, v, set) {
    const f = SC.FIELDS[k];
    if (f.type === 'enum') return window.UI.seg(f.values.map((x) => [x, f.names[x] || x]), v, set, f.label);
    if (f.type === 'bool') return window.UI.toggle(`${f.label} on`, !!v, set);
    if (f.type === 'color') return window.Look && window.Look.colorControl ? window.Look.colorControl(v || '#FFB300', (c) => { if (/^#[0-9A-Fa-f]{6}$/.test(c)) set(c.toUpperCase()); else toast('Schedules take a plain colour like #FFB300.'); }, f.label, { rainbow: false }) : window.UI.swatches(['#FFB300', '#FF3D00', '#39FF88', '#D0BCFF', '#00E5FF'], v, set);
    if (k === 'funny') return window.UI.dial([['0', 'Off'], ['1', 'Mild'], ['2', 'Cheeky'], ['3', 'Wild']], String(v == null ? 0 : v), (x) => set(Number(x)), f.label);
    const out = h('span.mono', `${v} px`);
    return h('div.row.tight', { style: { gap: '8px', alignItems: 'center' } }, h('input', { type: 'range', min: String(f.min), max: String(f.max), step: '1', value: String(v), 'aria-label': f.label, oninput: (e) => { out.textContent = `${e.target.value} px`; }, onchange: (e) => set(Number(e.target.value)) }), out);
  }
  const DEFAULTS = { lang: 'yue', theme: 'light', accent: '#FFB300', glow: '#39FF88', density: 'compact', reduceMotion: true, funny: 0, emoji: false, focus: true, lowstim: true, fontSize: 16 };
  function ruleCard(r, ri) {
    let draft = JSON.parse(JSON.stringify(r));
    const err = h('div.err-text.small', { role: 'alert' });
    const save = (note) => {
      const c = SC.checkRule(draft);
      if (!c.ok) { err.textContent = c.errors.join(' '); card.classList.add('bad'); return; }
      err.textContent = ''; card.classList.remove('bad');
      commitRule(draft, note);
      const s = card.querySelector('.sc-sum'); if (s) s.textContent = SC.describeRule(c.rule);
      const w = editorHost && editorHost.querySelector('.sc-weekwrap'); if (w) w.replaceWith(weekView());
    };
    const timeIn = (k, label) => h('label.field.inline', label, h('input', { type: 'time', step: '60', value: draft[k], 'aria-label': `${label} for ${draft.label}`, onchange: (e) => { draft[k] = e.target.value; save(`Set the ${label.toLowerCase()} of ${draft.label} to ${e.target.value || 'nothing'}`); } }));
    const dateIn = (k, label) => h('label.field.inline', label, h('div.row.tight', { style: { gap: '4px' } }, h('input', { type: 'date', value: draft[k] || '', 'aria-label': `${label} for ${draft.label}`, onchange: (e) => { draft[k] = e.target.value || null; save(`Set the ${label.toLowerCase()} of ${draft.label}`); } }),
      h('button.hbtn', { type: 'button', 'aria-label': `Clear the ${label.toLowerCase()}`, onclick: (e) => { draft[k] = null; e.currentTarget.previousSibling.value = ''; save(`Cleared the ${label.toLowerCase()} of ${draft.label}`); } }, ic('x', 14))));
    const days = h('div.sc-days', { role: 'group', 'aria-label': 'Days' });
    const drawDays = () => {
      const every = draft.days === 'every';
      days.replaceChildren(
        h('button.chip' + (every ? '.on' : ''), { type: 'button', 'aria-pressed': String(every), onclick: () => { draft.days = every ? [new Date().getDay()] : 'every'; drawDays(); save(`Changed the days of ${draft.label}`); } }, 'Every day'),
        ...SC.DAY_SHORT.map((n, d) => { const on = every || draft.days.includes(d); return h('button.chip.sc-wd' + (on ? '.on' : ''), { type: 'button', 'aria-pressed': String(on), 'aria-label': SC.DAY_NAMES[d], onclick: () => { let list = every ? [0, 1, 2, 3, 4, 5, 6] : draft.days.slice(); list = on ? list.filter((x) => x !== d) : list.concat(d); draft.days = list.length === 7 ? 'every' : list; drawDays(); save(`Changed the days of ${draft.label}`); } }, n); }));
    };
    drawDays();
    const vals = h('div.sc-vals');
    const drawVals = () => vals.replaceChildren(...SC.FIELD_KEYS.map((k) => {
      const on = Object.prototype.hasOwnProperty.call(draft.values, k);
      return h('div.sc-val' + (on ? '.on' : ''), h('div.sc-vh', window.UI.toggle(SC.FIELDS[k].label, on, (v) => { if (v) draft.values[k] = DEFAULTS[k]; else delete draft.values[k]; drawVals(); save(`${v ? 'Added' : 'Removed'} ${SC.FIELDS[k].label} in ${draft.label}`); })),
        on ? valueControl(k, draft.values[k], (v) => { draft.values[k] = v; save(`Set ${SC.FIELDS[k].label} to ${SC.describeValue(k, v)} in ${draft.label}`); }) : null,
        on && locked(k) ? h('span.pill.warn', 'Locked, will be skipped') : null);
    }));
    drawVals();
    const move = (d) => { const i = st.rules.findIndex((x) => x.id === r.id); const j = i + d; if (j < 0 || j >= st.rules.length) return; [st.rules[i], st.rules[j]] = [st.rules[j], st.rules[i]]; saveState(); record(`Moved ${r.label} ${d < 0 ? 'up' : 'down'} the list`); tick(); redrawEditor(); };
    const del = () => {
      const i = st.rules.findIndex((x) => x.id === r.id); if (i < 0) return;
      const [gone] = st.rules.splice(i, 1); saveState(); record(`Deleted the rule ${gone.label}`); tick(); redrawEditor();
      undoable(gone, i);
    };
    const open = openRule === r.id;
    const card = h('details.sc-rule.c' + (ri % 6), { open, ontoggle: (e) => { if (e.target.open) openRule = r.id; else if (openRule === r.id) openRule = null; } },
      h('summary', h('i.sc-dot', { 'aria-hidden': 'true' }), h('b', r.label), h('span.sc-sum.muted.small', SC.describeRule(r)), r.enabled ? null : h('span.pill', 'Off')),
      h('div.stack.sc-body',
        h('div.row.tight.sc-line1',
          h('label.field.inline', 'Name', h('input', { value: draft.label, maxlength: '60', onchange: (e) => { draft.label = e.target.value; save(`Renamed a rule to ${e.target.value}`); } })),
          window.UI.toggle('On', draft.enabled, (v) => { draft.enabled = v; save(`${v ? 'Turned on' : 'Turned off'} ${draft.label}`); }),
          h('label.field.inline', 'Priority', h('input', { type: 'number', min: '-100', max: '100', step: '1', value: String(draft.priority), onchange: (e) => { draft.priority = Number(e.target.value); save(`Set the priority of ${draft.label} to ${e.target.value}`); } }))),
        h('div', h('div.small', 'Days'), days),
        h('div.row.tight.sc-times', timeIn('start', 'Start time'), timeIn('end', 'End time'), dateIn('from', 'First date'), dateIn('to', 'Last date')),
        h('p.muted.small', 'An end time earlier than the start runs past midnight into the next day. The same start and end time means the whole day. Dates are optional and count by the day a window starts.'),
        h('div', h('div.small', 'What this rule sets'), vals),
        err,
        h('div.row.tight', { style: { gap: '8px', flexWrap: 'wrap' } },
          App().btn('Move up', () => move(-1), 'text small'), App().btn('Move down', () => move(1), 'text small'),
          App().btn('Duplicate', () => { const c = Object.assign(JSON.parse(JSON.stringify(st.rules.find((x) => x.id === r.id) || r)), { id: SC.newId(st.rules.map((x) => x.id)), label: `${r.label} copy`.slice(0, 60) }); if (commitRule(c, `Duplicated ${r.label}`)) { openRule = c.id; redrawEditor(); } }, 'text small', 'doc'),
          App().btn('Delete', del, 'danger small', 'x'))));
    return card;
  }
  let undoBox = null;
  function undoable(rule, index) {
    if (undoBox) undoBox.remove();
    undoBox = h('div.sc-undo', { role: 'status' }, `Deleted “${rule.label}”.`, App().btn('Undo', () => { st.rules.splice(Math.min(index, st.rules.length), 0, rule); saveState(); record(`Restored the rule ${rule.label}`); tick(); redrawEditor(); undoBox.remove(); }, 'text small', 'reset'));
    if (editorHost) editorHost.prepend(undoBox);
    setTimeout(() => { if (undoBox) undoBox.remove(); }, 10000);
  }
  function editorKids() {
    const list = h('div.sc-rules');
    const q = window.UI.searchx({ placeholder: 'Search rules', label: 'Search rules', sample: () => st.rules.map((r) => `${r.label} ${SC.describeRule(r)}`), onchange: () => filter(), count: () => [st.rules.filter((r) => q.test(`${r.label} ${SC.describeRule(r)}`)).length, st.rules.length] });
    const cards = st.rules.map((r, i) => ruleCard(r, i));
    const filter = () => cards.forEach((c, i) => c.classList.toggle('search-hidden', !q.test(`${st.rules[i].label} ${SC.describeRule(st.rules[i])}`)));
    const SCHEDULE_PRESETS = [
      { title: 'Evening: dark and calm', icon: 'clock', what: 'Every day from 19:00 to 07:00.', sets: ['Theme dark', 'Reduce motion on', 'Low stimulation on'], value: { label: 'Evening', days: 'every', start: '19:00', end: '07:00', values: { theme: 'dark', reduceMotion: true, lowstim: true } } },
      { title: 'Work hours: focus', icon: 'clock', what: 'Monday to Friday from 09:00 to 17:00.', sets: ['Focus mode on', 'Funny level off'], value: { label: 'Work hours', days: [1, 2, 3, 4, 5], start: '09:00', end: '17:00', values: { focus: true, funny: 0 } } },
      { title: 'Weekend: Cantonese', icon: 'clock', what: 'All day Saturday and Sunday.', sets: ['Language Cantonese', 'Funny level cheeky'], value: { label: 'Weekend', days: [0, 6], start: '00:00', end: '00:00', values: { lang: 'yue', funny: 2 } } },
    ];
    if (window.Tools && window.Tools.registerPresets) window.Tools.registerPresets('schedules', SCHEDULE_PRESETS);
    list.append(...(cards.length ? cards : [window.Tools && window.Tools.presets
      ? window.Tools.presets('schedules', (v) => preset(v.label, v.days, v.start, v.end, v.values), { title: 'No rules yet', text: 'Start from one of these, or drag across a day on the week view. Each card says exactly what it changes.' })
      : h('p.muted.small', 'No rules yet.')]));
    const presets = h('div.row.tight', { style: { gap: '8px', flexWrap: 'wrap' } },
      App().btn('Add a rule', () => addRule(null, 19 * 60, 7 * 60), 'tonal small', 'clock'),
      App().btn('Evening: dark and calm', () => preset('Evening', 'every', '19:00', '07:00', { theme: 'dark', reduceMotion: true, lowstim: true }), 'text small'),
      App().btn('Work hours: focus', () => preset('Work hours', [1, 2, 3, 4, 5], '09:00', '17:00', { focus: true, funny: 0 }), 'text small'),
      App().btn('Weekend: Cantonese', () => preset('Weekend', [0, 6], '00:00', '00:00', { lang: 'yue', funny: 2 }), 'text small'));
    return [weekView(), presets, st.rules.length > 3 ? q.el : null, list].filter(Boolean);
  }
  function preset(label, days, start, end, values) {
    const r = { id: SC.newId(st.rules.map((x) => x.id)), label, enabled: true, days, start, end, from: null, to: null, priority: 0, values };
    if (commitRule(r, `Added the preset rule ${label}`)) { openRule = r.id; redrawEditor(); toast(`${label} added: ${SC.describeRule(r)}.`); }
  }
  function editor() { editorHost = h('div.stack.sc-editor'); editorHost.replaceChildren(...editorKids()); return editorHost; }

  // ---------- Settings file controls ----------
  function sourcePanel() {
    const err = h('div.err-text.small', { role: 'alert' });
    const lampBox = h('div.annun.mini', { role: 'list', 'aria-label': 'Settings file lights' });
    const info = h('div.small.sc-srcinfo', { 'aria-live': 'polite' });
    const path = h('input.mono', { value: st.source.path, placeholder: '/home/you/material-aws-nuke-settings.json', 'aria-label': 'Path of the settings file', spellcheck: 'false' });
    const paint = () => {
      const lamp = (text, tone) => h('span' + (tone ? '.' + tone : ''), { role: 'listitem' }, text);
      lampBox.replaceChildren(lamp('On', st.source.on ? 'ok' : ''), lamp('Read', source.ok ? 'ok' : ''), lamp('Problem', source.ok === false ? 'alarm' : ''));
      const vals = Object.entries(source.values);
      info.replaceChildren(
        source.at ? h('div', `Last read at ${hm(new Date(source.at))}${source.mtime ? `, file saved ${new Date(source.mtime).toLocaleString([], { hour12: false })}` : ''}.`) : h('div.muted', st.source.on ? 'Not read yet.' : 'Off.'),
        source.ok === false ? h('div.err-text', `Not applied: ${source.errors.slice(0, 3).join(' ')}`) : null,
        vals.length ? h('div', `Applying from this file: ${vals.map(([k, v]) => `${SC.FIELDS[k].label} ${SC.describeValue(k, v)}${locked(k) ? ' (locked, skipped)' : ''}`).join(', ')}. Matching rules win over the file.`) : null,
        source.note ? h('div.muted', `File note: ${source.note}`) : null);
    };
    const apply = () => {
      const v = path.value.trim();
      if (v && (!/\.json$/i.test(v) || v.length > 1024)) { err.textContent = 'Give the full path of a .json file.'; return; }
      err.textContent = ''; st.source.path = v; saveState(); record(v ? 'Chose a settings file' : 'Cleared the settings file'); restartSource();
    };
    path.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); apply(); } });
    const el = h('div.stack.sc-src',
      h('div.row.tight', { style: { gap: '8px', alignItems: 'end', flexWrap: 'wrap' } }, h('label.field', { style: { flex: '1', minWidth: '240px' } }, 'Settings file', path), App().btn('Use this file', apply, 'outline small', 'doc')),
      h('div.row.tight', { style: { gap: '14px', alignItems: 'center', flexWrap: 'wrap' } },
        window.UI.toggle('Read the settings file', st.source.on, (v) => { st.source.on = v; saveState(); record(v ? 'Turned the settings file on' : 'Turned the settings file off'); restartSource(); }),
        h('div', h('div.small', 'Read again every'), window.UI.dial([['15', '15 s'], ['60', '1 min'], ['300', '5 min'], ['900', '15 min'], ['3600', '1 h']], String(st.source.every), (v) => { st.source.every = clampEvery(v); saveState(); restartSource(); }, 'Read again every')),
        App().btn('Read now', () => readSource(true), 'tonal small', 'reset'), lampBox),
      info, err,
      h('details.sc-format', h('summary', 'What the file looks like'), h('pre.mono.small', JSON.stringify({ app: 'material-aws-nuke', kind: 'settings-source', version: 1, note: 'Office laptop', settings: { theme: 'light', lang: 'both', accent: '#00E5FF', focus: true } }, null, 2)),
        h('p.muted.small', `Allowed settings: ${SC.FIELD_KEYS.join(', ')}. Anything else, or any bad value, and the whole file is refused; the last good values stay. Files over ${SC.MAX_SOURCE_BYTES / 1024} KB are refused. The file is only read, never changed, and only the allowed settings are taken from it.`)));
    painters.add({ el, paint });
    paint();
    return el;
  }

  // ---------- Schedule file: export and import ----------
  function exportSchedule() {
    const doc = { app: 'material-aws-nuke', kind: 'schedule', version: SC.VERSION, savedAt: new Date().toISOString(), rules: st.rules };
    const blob = new Blob([JSON.stringify(doc, null, 2)], { type: 'application/json' });
    const a = h('a', { href: URL.createObjectURL(blob), download: `material-aws-nuke-schedule-${new Date().toISOString().slice(0, 10)}.json` });
    document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    toast(`Exported ${st.rules.length} rules.`);
  }
  function importSchedule() {
    const f = h('input', { type: 'file', accept: 'application/json,.json', style: { display: 'none' } });
    f.onchange = async () => {
      try {
        const file = f.files[0]; if (!file) return;
        if (file.size > SC.MAX_SOURCE_BYTES * 4) throw new Error('The file is too large to be a schedule.');
        let d; try { d = JSON.parse(await file.text()); } catch { throw new Error('The file is not valid JSON.'); }
        if (!d || d.app !== 'material-aws-nuke' || d.kind !== 'schedule') throw new Error('This file is not a Material AWS Nuke schedule.');
        const m = SC.migrate({ version: d.version, rules: d.rules }, true);
        if (!m.schedule) throw new Error(`Nothing was changed. ${m.errors.slice(0, 3).join(' ')}`);
        if (st.rules.length && !window.confirm(`Replace your ${st.rules.length} rules with the ${m.schedule.rules.length} in this file?`)) return;
        st.rules = m.schedule.rules; saveState(); record(`Imported ${st.rules.length} schedule rules`); tick(); redrawEditor();
        toast(`Imported ${st.rules.length} rules.`);
      } catch (e) { toast(e.message || 'That file could not be read.'); } finally { f.remove(); }
    };
    document.body.append(f); f.click();
  }

  // ---------- Settings rows, palette commands ----------
  const GROUPS = [['schedule', 'clock', 'Schedules']];
  function rows() {
    return [
      { grp: 'schedule', label: 'Schedule status', keys: 'schedule now active why next change countdown override resume pause', help: 'What the schedule and the settings file are changing right now, why, and when the next change comes.', block: statusPanel },
      { grp: 'schedule', label: 'Scheduled rules', keys: 'schedule rule time day weekday every day week timeline language theme accent motion focus', help: 'Each rule changes chosen settings during a time window on every day or on chosen weekdays.', block: editor },
      { grp: 'schedule', label: 'Settings file', keys: 'external source file json path read watch timer', help: 'A JSON file on this computer that sets look and language values. It is re-read on a timer.', block: sourcePanel },
      { grp: 'schedule', label: 'Schedule file', keys: 'export import backup schedule json', help: 'Save the rules to a file, or load rules from one.', control: () => h('div.row.tight', { style: { gap: '8px', flexWrap: 'wrap' } }, App().btn('Export rules', exportSchedule, 'outline small', 'down'), App().btn('Import rules', importSchedule, 'outline small', 'doc')) },
      { grp: 'schedule', label: 'Time zone and clock changes', keys: 'time zone daylight saving dst clock local', help: 'How times in rules are read.', control: () => h('p.small', tzLine()) },
    ];
  }
  function openPage() { prefs().settingsGroup = 'schedule'; App().savePrefs(); App().go('settings'); }
  function commands() {
    return [
      { icon: 'clock', label: 'Open schedules', keys: 'schedule rules timeline', run: openPage },
      { icon: 'play', label: t('Resume schedule'), keys: 'schedule override resume', run: resume },
      { icon: 'clock', label: 'Pause the schedule until the next change', keys: 'schedule pause override', run: () => pause(true) },
      { icon: 'reset', label: 'Read the settings file now', keys: 'settings file source external', run: () => (st.source.path ? readSource(true) : (openPage(), toast('Choose a settings file first.'))) },
      { icon: 'clock', label: 'Add a schedule rule', keys: 'schedule new rule', run: () => { addRule(null, 19 * 60, 7 * 60); openPage(); } },
    ];
  }

  window.Schedule = { tick, persistable, resume, pause, rows, GROUPS, commands, readSource, state: () => JSON.parse(JSON.stringify(st)), active: () => JSON.parse(JSON.stringify(last)) };
  tick();
  restartSource();
})();
