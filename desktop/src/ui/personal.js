'use strict';
// Personal features: personal wording files, action sounds, the spoken narrator, renaming the app,
// focus modes, school mode and the dim sum surprise. Everything here is local to this computer.
(function () {
  const { h, ic } = window.UI;
  const App = () => window.App;
  const prefs = () => App().S.prefs;
  const save = () => App().savePrefs();
  const t = (s) => (window.UI.t ? window.UI.t(s) : s);
  const SHIPPED_NAME = 'Material AWS Nuke';

  function modal(title, body, actions) {
    const box = h('div.modalwrap', { role: 'dialog', 'aria-modal': 'true', 'aria-label': title }, h('div.modal.card', h('h2', title), body, h('div.row.end', actions)));
    const close = () => box.remove();
    box.addEventListener('click', (e) => { if (e.target === box) close(); });
    box.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
    document.body.append(box);
    const f = box.querySelector('input, button'); if (f) f.focus();
    return close;
  }

  // ---------- Local history: an append-only record of personal changes ----------
  const HKEY = 'localHistory';
  function history() { try { const l = JSON.parse(localStorage.getItem(HKEY) || '[]'); return Array.isArray(l) ? l : []; } catch { return []; } }
  function record(kind, detail) {
    const l = history(); l.push({ at: Date.now(), kind, detail }); while (l.length > 200) l.shift();
    localStorage.setItem(HKEY, JSON.stringify(l));
  }

  // ---------- School mode: one shared switch, forces English and hides the playful extras ----------
  const SKEY = 'schoolMode';
  function school() { try { const s = JSON.parse(localStorage.getItem(SKEY) || 'null'); return s && typeof s === 'object' ? s : { on: false, name: 'School mode' }; } catch { return { on: false, name: 'School mode', unreadable: true }; } }
  const schoolOn = () => !!school().on;
  async function sha(text) { const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`material-aws-nuke-school:${text}`)); return [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join(''); }
  function setSchool(s) { localStorage.setItem(SKEY, JSON.stringify(s)); applyAll(); }
  function schoolOnFlow(after) {
    const pad = window.UI.keypadEntry('Pick a PIN of 4 to 8 digits', 8);
    const close = modal(`Turn on ${school().name || 'School mode'}?`, h('div.stack',
      h('p.muted', 'English only, no jokes, no emoji, no personal wording and no dim sum. Turning it off needs this PIN.'),
      h('p.muted.small', 'This is a user-experience lock, not a security boundary. Clearing this app\'s data resets it.'), pad.el),
    [window.App.btn('Cancel', () => { close(); after(); }, 'text'), window.App.btn('Turn on', async () => {
      if (!/^\d{4,8}$/.test(pad.value())) return window.UI.toast('Use 4 to 8 digits.');
      const s = school(); setSchool(Object.assign(s, { on: true, pin: await sha(pad.value()) })); record('school-mode', 'on'); close(); after(); window.UI.toast(`${s.name || 'School mode'} is on.`, 'plain');
    }, '', 'lock')]);
    return close;
  }
  function schoolOffFlow(after) {
    const pad = window.UI.keypadEntry('PIN', 8);
    const close = modal(`Turn off ${school().name || 'School mode'}?`, h('div.stack', h('p.muted', 'Enter the PIN that was picked when it was turned on.'), pad.el),
      [window.App.btn('Cancel', () => { close(); after(); }, 'text'), window.App.btn('Turn off', async () => {
        const s = school();
        if (!s.pin || (await sha(pad.value())) !== s.pin) { play('invalid'); pad.clear(); return window.UI.toast('That PIN is not right.', 'plain'); }
        setSchool(Object.assign(s, { on: false, pin: undefined })); record('school-mode', 'off'); close(); after(); window.UI.toast(`${s.name || 'School mode'} is off.`, 'plain');
      }, '', 'key')]);
    return close;
  }
  // Turning it on in another window applies here at once.
  window.addEventListener('storage', (e) => { if (e.key === SKEY || e.key === VKEY) { applyAll(); if (App().S.route) App().go(App().S.route); } });

  // ---------- Personal wording file (schemaVersion 1, entries: { "shipped words": "your words" }) ----------
  const VKEY = 'personalWording';
  const LIMITS = { bytes: 256 * 1024, depth: 8, key: 160, value: 1000 };
  const BAD_KEYS = new Set(['__proto__', 'prototype', 'constructor']);
  const CTRL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;
  const cp = (s) => [...s].length;
  // A strict JSON reader that also rejects duplicate keys and deep nesting.
  function strictParse(text) {
    let i = 0;
    const fail = (m) => { throw new Error(m); };
    const ws = () => { while (i < text.length && ' \t\n\r'.includes(text[i])) i++; };
    function str() {
      const start = i; i++;
      while (i < text.length && text[i] !== '"') { if (text[i] === '\\') i++; i++; }
      if (text[i] !== '"') fail('A string is not closed.');
      i++;
      return JSON.parse(text.slice(start, i));
    }
    function val(depth) {
      if (depth > LIMITS.depth) fail(`The file nests deeper than ${LIMITS.depth} levels.`);
      ws();
      const c = text[i];
      if (c === '{') {
        i++; const out = Object.create(null); const seen = new Set(); ws();
        if (text[i] === '}') { i++; return out; }
        for (;;) {
          ws(); if (text[i] !== '"') fail('Expected a key in quotes.');
          const k = str(); if (seen.has(k)) fail(`The key "${k.slice(0, 40)}" appears twice.`); seen.add(k);
          ws(); if (text[i] !== ':') fail('Expected a colon.'); i++;
          out[k] = val(depth + 1); ws();
          if (text[i] === ',') { i++; continue; }
          if (text[i] === '}') { i++; return out; }
          fail('Expected a comma or a closing brace.');
        }
      }
      if (c === '[') {
        i++; const out = []; ws();
        if (text[i] === ']') { i++; return out; }
        for (;;) { out.push(val(depth + 1)); ws(); if (text[i] === ',') { i++; continue; } if (text[i] === ']') { i++; return out; } fail('Expected a comma or a closing bracket.'); }
      }
      if (c === '"') return str();
      const m = /^(-?\d+(\.\d+)?([eE][+-]?\d+)?|true|false|null)/.exec(text.slice(i, i + 40));
      if (!m) fail('This is not valid JSON.');
      i += m[0].length;
      return JSON.parse(m[0]);
    }
    const v = val(1); ws(); if (i !== text.length) fail('There is extra text after the JSON.');
    return v;
  }
  // Validates the whole file before anything is applied. Returns { entries } or throws.
  function validateWording(text) {
    if (typeof text !== 'string') throw new Error('This is not a text file.');
    if (new TextEncoder().encode(text).length > LIMITS.bytes) throw new Error('The file is bigger than 256 KiB.');
    const d = strictParse(text.replace(/^﻿/, ''));
    if (!d || typeof d !== 'object' || Array.isArray(d)) throw new Error('The file must be a JSON object.');
    for (const k of Object.keys(d)) if (k !== 'schemaVersion' && k !== 'entries') throw new Error(`Unexpected field "${k.slice(0, 40)}".`);
    if (d.schemaVersion !== 1) throw new Error('Only schemaVersion 1 is supported.');
    const e = d.entries;
    if (!e || typeof e !== 'object' || Array.isArray(e)) throw new Error('"entries" must be an object.');
    const out = {};
    for (const [k, v] of Object.entries(e)) {
      if (!k.length || cp(k) > LIMITS.key) throw new Error(`Keys must be 1 to ${LIMITS.key} characters.`);
      if (BAD_KEYS.has(k)) throw new Error('The file uses a key that is not allowed.');
      if (typeof v !== 'string') throw new Error('Every replacement must be text.');
      if (cp(v) > LIMITS.value) throw new Error(`Replacements must be at most ${LIMITS.value} characters.`);
      if (CTRL.test(v) || CTRL.test(k)) throw new Error('The file has control characters.');
      out[k] = v;
    }
    return { entries: out };
  }
  // The cache is checked again on every load. A broken cache falls back to the shipped wording.
  function cachedWording() {
    const raw = localStorage.getItem(VKEY);
    if (!raw) return { state: 'none' };
    try { const c = JSON.parse(raw); return { state: 'loaded', entries: validateWording(c.text).entries, count: Object.keys(validateWording(c.text).entries).length, at: c.at }; } catch { return { state: 'corrupt' }; }
  }
  let lastWordingError = '';
  function headlineFor(entries) {
    const k = Object.keys(entries).find((x) => x.toLowerCase() === 'private vocabulary');
    return k ? entries[k] : t('Personal wording applied');
  }
  function applyWordingText(text, viaDrop) {
    let parsed;
    try { parsed = validateWording(text); } catch (e) {
      lastWordingError = e.message; play('invalid');
      window.UI.toast(`That wording file was not applied: ${e.message} Nothing changed.`, 'plain');
      return false;
    }
    lastWordingError = '';
    localStorage.setItem(VKEY, JSON.stringify({ text, at: Date.now() }));
    record('personal-wording', 'applied'); // the file and its words are never recorded
    buildReplacer(); retranslate();
    play('tada');
    celebrate(headlineFor(parsed.entries));
    if (!viaDrop && App().S.route === 'settings') App().VIEWS.settings();
    return true;
  }
  function clearWording() {
    localStorage.removeItem(VKEY); lastWordingError = '';
    record('personal-wording', 'cleared');
    buildReplacer(); restoreAll();
    window.UI.toast('Personal wording cleared. The shipped wording is back.', 'plain');
    if (App().S.route === 'settings') App().VIEWS.settings();
  }
  function pickWordingFile() {
    const f = h('input', { type: 'file', accept: 'application/json,.json', style: { display: 'none' } });
    f.onchange = async () => { const file = f.files[0]; f.remove(); if (!file) return; if (file.size > LIMITS.bytes) { play('invalid'); return window.UI.toast('That wording file was not applied: the file is bigger than 256 KiB. Nothing changed.', 'plain'); } applyWordingText(await file.text(), false); };
    document.body.append(f); f.click();
  }

  // Replacement engine: longest phrase first, whole words, keeps a leading capital.
  let replacer = null;
  const reEsc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  function buildReplacer() {
    replacer = null;
    if (schoolOn()) return;
    const c = cachedWording();
    if (c.state !== 'loaded') return;
    const map = new Map();
    for (const [k, v] of Object.entries(c.entries)) { map.set(k.toLowerCase(), v); if (!(`${k}s` in c.entries)) map.set(`${k.toLowerCase()}s`, `${v}s`); }
    const keys = [...map.keys()].sort((a, b) => b.length - a.length);
    if (!keys.length) return;
    const parts = keys.map((k) => `${/^\w/.test(k) ? '\\b' : ''}${reEsc(k)}${/\w$/.test(k) ? '\\b' : ''}`);
    replacer = { re: new RegExp(parts.join('|'), 'gi'), map };
  }
  function replaceText(s) {
    if (!replacer || !s || !/[A-Za-z]/.test(s)) return s;
    return s.replace(replacer.re, (m) => {
      const v = replacer.map.get(m.toLowerCase());
      if (v == null) return m;
      return /^[A-Z]/.test(m) && /^[a-z]/.test(v) ? v[0].toUpperCase() + v.slice(1) : v;
    });
  }
  const originals = new WeakMap(); // text node -> { orig, shown }
  const attrOrig = new WeakMap(); // element -> { attr: { orig, shown } }
  const ATTRS = ['placeholder', 'aria-label', 'title', 'alt'];
  const SKIP = 'script, style, textarea, code, pre, .mono, .yaml, [data-novocab], [contenteditable]';
  function skip(el) { return !el || el.closest(SKIP); }
  function doText(n) {
    if (skip(n.parentElement)) return;
    const rec = originals.get(n);
    const cur = n.nodeValue;
    const orig = rec && rec.shown === cur ? rec.orig : cur;
    const next = replaceText(orig);
    if (next !== orig || rec) { originals.set(n, { orig, shown: next }); if (cur !== next) n.nodeValue = next; }
  }
  function doAttrs(el) {
    if (skip(el)) return;
    for (const a of ATTRS) {
      if (!el.hasAttribute(a)) continue;
      const all = attrOrig.get(el) || {};
      const cur = el.getAttribute(a);
      const orig = all[a] && all[a].shown === cur ? all[a].orig : cur;
      const next = replaceText(orig);
      if (next !== orig || all[a]) { all[a] = { orig, shown: next }; attrOrig.set(el, all); if (cur !== next) el.setAttribute(a, next); }
    }
  }
  function walk(root) {
    if (root.nodeType === 3) return doText(root);
    if (root.nodeType !== 1) return;
    doAttrs(root);
    const tw = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
    for (let n = tw.nextNode(); n; n = tw.nextNode()) { if (n.nodeType === 3) doText(n); else doAttrs(n); }
  }
  let observer = null;
  function retranslate() {
    if (observer) observer.disconnect();
    walk(document.body);
    document.title = replaceText(document.title);
    if (observer) observer.observe(document.body, OBS);
  }
  function restoreAll() { replacer = null; retranslate(); }
  const OBS = { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ATTRS };
  function startObserver() {
    observer = new MutationObserver((muts) => {
      if (!replacer && !muts.length) return;
      observer.disconnect();
      for (const m of muts) {
        if (m.type === 'childList') m.addedNodes.forEach(walk);
        else if (m.type === 'characterData') doText(m.target);
        else if (m.type === 'attributes') doAttrs(m.target);
      }
      observer.observe(document.body, OBS);
    });
    observer.observe(document.body, OBS);
  }

  // Drop a wording file anywhere on the window.
  let dragDepth = 0;
  const isFileDrag = (e) => e.dataTransfer && [...e.dataTransfer.types].includes('Files');
  window.addEventListener('dragenter', (e) => { if (!isFileDrag(e)) return; dragDepth++; document.documentElement.classList.add('dropping'); });
  window.addEventListener('dragleave', () => { dragDepth = Math.max(0, dragDepth - 1); if (!dragDepth) document.documentElement.classList.remove('dropping'); });
  window.addEventListener('dragover', (e) => { if (isFileDrag(e)) e.preventDefault(); });
  window.addEventListener('drop', async (e) => {
    if (!isFileDrag(e)) return;
    e.preventDefault(); dragDepth = 0; document.documentElement.classList.remove('dropping');
    if (schoolOn()) return window.UI.toast(`Personal wording is not available while ${school().name || 'School mode'} is on.`, 'plain');
    const file = e.dataTransfer.files[0];
    if (!file) return;
    if (!/json$/i.test(file.type) && !/\.json$/i.test(file.name)) { play('invalid'); return window.UI.toast('Only a personal wording JSON file can be dropped here. Nothing changed.', 'plain'); }
    if (file.size > LIMITS.bytes) { play('invalid'); return window.UI.toast('That wording file was not applied: the file is bigger than 256 KiB. Nothing changed.', 'plain'); }
    applyWordingText(await file.text(), true);
  });
  function celebrate(headline) {
    const live = document.getElementById('celelive') || document.body.appendChild(h('div#celelive.sr-only', { 'aria-live': 'polite' }));
    live.textContent = headline;
    const el = h('div.celebrate', { 'aria-hidden': 'true', 'data-novocab': '' }, h('div.celebeams'), h('div.celehead', headline));
    document.body.append(el);
    setTimeout(() => el.classList.add('out'), 3300);
    setTimeout(() => el.remove(), 4000);
  }

  // ---------- Action sounds, made in the browser so nothing is downloaded ----------
  let actx = null;
  function inQuietHours(p) {
    const q = p.quietHours; if (!q || !q.on) return false;
    const now = new Date(); const m = now.getHours() * 60 + now.getMinutes();
    const [fh, fm] = String(q.from || '22:00').split(':').map(Number); const [th, tm] = String(q.to || '07:00').split(':').map(Number);
    const a = fh * 60 + fm; const b = th * 60 + tm;
    return a <= b ? m >= a && m < b : m >= a || m < b;
  }
  const CUES = {
    tap: [[660, 0, 0.05, 'triangle']],
    success: [[523, 0, 0.12, 'sine'], [784, 0.1, 0.18, 'sine']],
    tada: [[523, 0, 0.12, 'triangle'], [659, 0.1, 0.12, 'triangle'], [784, 0.2, 0.12, 'triangle'], [1047, 0.3, 0.35, 'triangle']],
    invalid: [[180, 0, 0.18, 'sawtooth'], [140, 0.16, 0.22, 'sawtooth']],
    arm: [[440, 0, 0.08, 'square'], [880, 0.1, 0.08, 'square'], [440, 0.2, 0.08, 'square']],
    launch: [[200, 0, 0.6, 'sawtooth'], [90, 0.15, 0.9, 'sine']],
  };
  function play(cue, force) {
    const p = prefs ? prefs() : {};
    if (!force && (p.sounds === false || inQuietHours(p))) return false;
    const notes = CUES[cue]; if (!notes) return false;
    try {
      actx = actx || new (window.AudioContext || window.webkitAudioContext)();
      const vol = Math.max(0, Math.min(1, (p.volume == null ? 60 : p.volume) / 100)) * 0.25;
      const t0 = actx.currentTime;
      for (const [f, at, dur, type] of notes) {
        const o = actx.createOscillator(); const g = actx.createGain();
        o.type = type; o.frequency.setValueAtTime(f, t0 + at);
        g.gain.setValueAtTime(0.0001, t0 + at); g.gain.exponentialRampToValueAtTime(vol || 0.0001, t0 + at + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t0 + at + dur);
        o.connect(g).connect(actx.destination); o.start(t0 + at); o.stop(t0 + at + dur + 0.02);
      }
      return true;
    } catch { return false; } // no audio device: the visible message still says everything
  }

  // ---------- Spoken narrator: off by default, one line at a time ----------
  const synth = window.speechSynthesis;
  let voices = [];
  function loadVoices() { voices = synth ? synth.getVoices() : []; }
  if (synth) { loadVoices(); synth.addEventListener && synth.addEventListener('voiceschanged', () => { loadVoices(); if (App() && App().S.route === 'settings') App().VIEWS.settings(); }); }
  const isYue = (v) => /^(yue|zh-HK)/i.test(v.lang);
  const isEn = (v) => /^en/i.test(v.lang);
  function voiceFor(track) {
    const p = prefs(); const want = track === 'yue' ? p.voiceYue : p.voiceEn;
    const pool = voices.filter(track === 'yue' ? isYue : isEn);
    return (want && voices.find((v) => v.voiceURI === want)) || pool.find((v) => v.default) || pool.find((v) => v.localService) || pool[0] || null;
  }
  const queue = []; let speaking = false; const lastByKind = {}; let lastLine = '';
  function speakNext() {
    if (speaking || !queue.length || !synth) return;
    const [text, track] = queue.shift();
    const u = new SpeechSynthesisUtterance(text);
    const v = voiceFor(track); if (v) { u.voice = v; u.lang = v.lang; } else u.lang = track === 'yue' ? 'zh-HK' : 'en';
    const p = prefs();
    u.rate = Math.max(0.5, Math.min(2, Number(p.voiceRate || 1)));
    u.pitch = Math.max(0, Math.min(2, Number(p.voicePitch || 1)));
    speaking = true;
    u.onend = u.onerror = () => { speaking = false; speakNext(); };
    synth.speak(u);
  }
  function narrate(text, category) {
    const p = prefs ? prefs() : {};
    if (!p.narrate || !synth) return;
    const kind = category || 'info';
    const now = Date.now();
    const urgent = kind === 'err';
    if (!urgent && (text === lastLine || now - (lastByKind[kind] || 0) < 2500)) return;
    lastByKind[kind] = now; lastLine = text;
    if (queue.length > 4 && !urgent) return;
    const lang = schoolOn() ? 'en' : p.lang || 'en';
    const yue = window.UI.t && p.lang !== 'en' ? (() => { const old = p.lang; p.lang = 'yue'; const r = window.UI.t(text); p.lang = old; return r; })() : text;
    if (lang !== 'yue') queue.push([replaceText(text), 'en']);
    if (lang !== 'en' && yue !== text) queue.push([yue, 'yue']);
    if (lang === 'yue' && yue === text) queue.push([text, 'en']);
    speakNext();
  }

  // Every message the app shows can be spoken and can play a cue.
  function onToast(text, kind) {
    const tone = /error|fail|wrong|not valid|expired|blocked|locked|not applied|not right/i.test(text) ? 'err' : /finished|saved|installed|done|applied|exported|imported/i.test(text) ? 'ok' : 'info';
    if (kind !== 'quiet') { if (tone === 'err' && !/not applied/.test(text)) play('invalid'); else if (tone === 'ok' && !/applied/.test(text)) play('success'); }
    narrate(text, tone);
  }

  // ---------- The name the app shows you ----------
  function appName() { const n = (prefs() || {}).displayName; return n && n.trim() ? n.trim() : SHIPPED_NAME; }
  function renameFlow() {
    const inp = h('input', { value: appName(), maxlength: 60, 'aria-label': 'New name' });
    const close = modal('Rename the app', h('div.stack', h('label.field', 'Name shown in the title bar, the menu and messages', inp), h('p.muted.small', 'Only the name you see changes. Data folders, updates and diagnostics keep the shipped name.')),
      [window.App.btn('Cancel', () => close(), 'text'), window.App.btn('Rename', () => {
        const v = inp.value.trim(); if (!v || v.length > 60) return window.UI.toast('Use 1 to 60 characters.', 'plain');
        const from = appName(); prefs().displayName = v === SHIPPED_NAME ? '' : v; save(); record('display-name', { from, to: appName() }); close(); applyAll(); App().go(App().S.route || 'settings');
        window.UI.toast(`The app is now called ${appName()}.`, 'plain');
      }, '', 'check')]);
  }
  function resetName() { const from = appName(); prefs().displayName = ''; save(); record('display-name', { from, to: SHIPPED_NAME }); applyAll(); App().go(App().S.route || 'settings'); window.UI.toast(`Name reset to ${SHIPPED_NAME}.`, 'plain'); }

  // ---------- Focus modes ----------
  const MODES = [
    ['focus', 'Focus', 'Dims everything except the panel you are working in. Nothing is hidden.'],
    ['lowstim', 'Low stimulation', 'Drops the glow, the moving background and most animation. Works with Reduce motion.'],
    ['time', 'Time awareness', 'Shows how long this session has run, and says so plainly every 25 minutes.'],
    ['one', 'One thing at a time', 'Folds every panel except the one you open. Click a panel title to open it.'],
    ['momentum', 'Momentum', 'Shows the one next step at the top of each screen.'],
  ];
  const adhd = () => (prefs().adhd = prefs().adhd || {});
  const sessionStart = Date.now();
  let timeTimer = null;
  function applyModes() {
    const r = document.documentElement; const a = (prefs() || {}).adhd || {};
    for (const [k] of MODES) r.classList.toggle(`adhd-${k}`, !!a[k]);
    if (a.lowstim) r.classList.add('calm-motion'); else r.classList.toggle('calm-motion', !!prefs().reduceMotion);
    clearInterval(timeTimer); timeTimer = null;
    if (a.time) {
      let told = Math.floor((Date.now() - sessionStart) / 1500000);
      timeTimer = setInterval(() => {
        const el = document.getElementById('sessclock'); if (el) el.textContent = elapsed();
        const n = Math.floor((Date.now() - sessionStart) / 1500000); if (n > told) { told = n; window.UI.toast(`${n * 25} minutes in this session.`, 'plain'); }
      }, 1000);
    }
  }
  function elapsed() { const s = Math.floor((Date.now() - sessionStart) / 1000); const hh = Math.floor(s / 3600); const mm = Math.floor((s % 3600) / 60); return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`; }
  function nextStep() {
    const A = App(); const st = A.S.state || {};
    if (!st.installed || !st.installed.awsCli || !st.installed.awsNuke) return ['deps', 'Install what is missing on the Dependencies screen.'];
    if (!st.identity) return ['signin', 'Sign in to an AWS account.'];
    if (!st.launchCodeSet) return ['settings', 'Set a launch code in Settings.'];
    const hist = A.S.history || [];
    if (!hist.length) return ['run', 'Start a dry run to see what would be deleted.'];
    return ['results', 'Review what the last run found.'];
  }
  // Runs after each screen is drawn.
  function decorateScreen(route) {
    applyModes(); // prefs can change from the palette, an import or another screen
    const content = document.getElementById('content'); if (!content) return;
    const a = (prefs() || {}).adhd || {};
    if (a.momentum) {
      const [r, text] = nextStep();
      if (r !== route) content.prepend(h('div.momentum', { role: 'note' }, ic('play', 18), h('b', `${t('Next step')}: `), h('span', text), h('span.grow'), window.App.btn(t('Go to'), () => App().go(r), 'tonal small')));
    }
    if (a.time) {
      const strip = content.querySelector(':scope > .consolestrip');
      const box = h('div.seg7', { title: 'How long this session has run' }, h('span.digits#sessclock', elapsed()), h('span.s7lbl', t('Session')));
      if (strip) strip.insertBefore(box, strip.querySelector('.annun')); else content.prepend(h('div.row.tight', box));
    }
    if (a.one) {
      const cards = [...content.querySelectorAll('.card')].filter((c) => !c.parentElement.closest('.card'));
      cards.forEach((c, i) => {
        c.classList.toggle('folded', i !== 0);
        const head = c.querySelector(':scope > h2, :scope > .cardhead');
        if (head) { head.tabIndex = 0; head.setAttribute('role', 'button'); head.setAttribute('aria-expanded', String(i === 0)); }
        const open = () => { cards.forEach((x) => { x.classList.add('folded'); const hh = x.querySelector(':scope > h2, :scope > .cardhead'); if (hh) hh.setAttribute('aria-expanded', 'false'); }); c.classList.remove('folded'); if (head) head.setAttribute('aria-expanded', 'true'); };
        if (head) { head.addEventListener('click', open); head.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); } }); }
      });
    }
    if (replacer) retranslate();
  }

  // ---------- Dim sum surprise: 1 launch in 10, from the public catalogue only ----------
  let dimSumDrawn = false;
  async function dimSum(force) {
    if (schoolOn()) return;
    const busy = App().S.run && App().S.run.status !== 'done';
    if (!force && (dimSumDrawn || !prefs().onboarded || busy || App().S.state && App().S.state.locked)) return;
    dimSumDrawn = true;
    if (!force && Math.random() >= 0.1) return;
    let d;
    try { d = await window.UI.api('GET', '/api/dimsum'); } catch (e) { if (force) window.UI.toast(`No dim sum right now: ${e.message}`, 'plain'); return; }
    if (!force && App().S.run && App().S.run.status !== 'done') return;
    const calm = document.documentElement.classList.contains('calm-motion');
    const pic = d.image ? h('img', { src: d.image, alt: d.alt, width: 112, height: 112 }) : h('div.dsmissing', { role: 'img', 'aria-label': `No picture of ${d.en} is available` }, ic('alert', 26), h('small', 'Picture unavailable'));
    const el = h('aside.dimsum' + (calm ? '.calm' : ''), { role: 'status', 'aria-label': `Dim sum surprise: ${d.en}`, 'data-novocab': '' },
      pic, h('div', h('div.muted.small', '🥟 Dim sum surprise'), h('b', d.en), d.yue ? h('div', `${d.yue}${d.jyutping ? ` · ${d.jyutping}` : ''}`) : null),
      h('button.hbtn', { type: 'button', 'aria-label': 'Close the dim sum surprise', onclick: () => el.remove() }, ic('x', 16)));
    document.body.append(el);
    setTimeout(() => { el.classList.add('out'); setTimeout(() => el.remove(), 600); }, 9000);
  }

  // ---------- Settings rows ----------
  function rows({ sw, A }) {
    const p = prefs(); const s = school(); const sc = schoolOn();
    const redraw = () => A.VIEWS.settings();
    const wc = cachedWording();
    const wordingStatus = sc ? ['', `Not available while ${s.name || 'School mode'} is on.`] : lastWordingError ? ['alarm', `Last file refused: ${lastWordingError}`] : wc.state === 'loaded' ? ['ok', `Loaded: ${wc.count} phrase${wc.count === 1 ? '' : 's'}, applied ${window.UI.time(wc.at)}.`] : wc.state === 'corrupt' ? ['alarm', 'The saved file was damaged, so the shipped wording is showing. Load the file again.'] : ['', 'No file yet. The shipped wording is showing.'];
    const vRow = (track) => {
      const pool = voices.filter(track === 'yue' ? isYue : isEn);
      const key = track === 'yue' ? 'voiceYue' : 'voiceEn';
      const cur = voiceFor(track);
      return h('div.stack.tight', window.UI.pick([['', 'Choose automatically'], ...pool.map((v) => [v.voiceURI, `${v.name} (${v.lang})${v.localService ? '' : ' · online'}`])], p[key] || '', (v) => { p[key] = v; save(); redraw(); }, track === 'yue' ? 'Cantonese voice' : 'English voice'),
        h('div.muted.small', !synth ? 'Speech is not available on this computer.' : cur ? `In use: ${cur.name} (${cur.lang})` : `No ${track === 'yue' ? 'Cantonese' : 'English'} voice is installed, so this track is skipped.`));
    };
    const quiet = p.quietHours || { on: false, from: '22:00', to: '07:00' };
    const hist = history().filter((x) => x.kind === 'display-name').slice(-3).reverse();
    return [
      { grp: 'lang', label: 'Personal wording file', keys: 'personal vocabulary wording words json file upload drop replace clear', help: 'A JSON file of your own words for the ones the app uses. It stays on this computer and is never exported. You can also drop the file anywhere on the window.', hide: sc,
        control: () => h('div.stack.tight', h('div.annun.mini', { role: 'list' }, h('span' + (wordingStatus[0] ? '.' + wordingStatus[0] : ''), { role: 'listitem' }, wc.state === 'loaded' ? t('Loaded') : t('No file'))), h('div.muted.small', wordingStatus[1]),
          h('div.row.tight', { style: { gap: '8px', flexWrap: 'wrap' } }, A.btn(wc.state === 'loaded' ? t('Replace file') : t('Load a file'), pickWordingFile, 'outline small', 'doc'), wc.state !== 'none' ? A.btn(t('Clear'), clearWording, 'text small', 'x') : null)) },
      { grp: 'lang', label: s.name || 'School mode', keys: 'school mode kids english only lock pin classroom', help: sc ? 'On: English only, no jokes, emoji, personal wording or dim sum. Turning it off needs the PIN.' : 'English only, no jokes, emoji, personal wording or dim sum. Not a security boundary: clearing app data resets it.',
        control: () => h('div.row.tight', { style: { gap: '8px', flexWrap: 'wrap', alignItems: 'center' } }, sw(sc, () => { if (sc) schoolOffFlow(redraw); else schoolOnFlow(redraw); }),
          A.btn(t('Rename'), () => { const inp = h('input', { value: s.name || 'School mode', maxlength: 40, 'aria-label': 'New name' }); const close = modal('Rename the school switch', h('label.field', 'Name', inp), [A.btn('Cancel', () => close(), 'text'), A.btn('Rename', () => { const v = inp.value.trim(); if (!v) return; setSchool(Object.assign(school(), { name: v })); record('school-mode', 'renamed'); close(); redraw(); }, '', 'check')]); }, 'text small')) },
      { grp: 'sound', label: 'Action sounds', keys: 'sound audio cue beep tada mute', help: 'Short cues for good news, problems, arming and launching. Every message is also shown on screen.', control: () => sw(p.sounds !== false, (v) => { p.sounds = v; save(); if (v) play('success'); }) },
      { grp: 'sound', label: 'Volume', keys: 'volume loud quiet sound', help: 'How loud the cues are.', control: () => window.UI.dial([['20', '20'], ['40', '40'], ['60', '60'], ['80', '80'], ['100', '100']], String(p.volume == null ? 60 : p.volume), (v) => { p.volume = Number(v); save(); play('tap', true); }, 'Volume') },
      { grp: 'sound', label: 'Quiet hours', keys: 'quiet hours night silence mute schedule', help: 'No cues between these times. Messages still show.',
        control: () => h('div.row.tight', { style: { gap: '8px', alignItems: 'center', flexWrap: 'wrap' } }, sw(!!quiet.on, (v) => { p.quietHours = Object.assign({}, quiet, { on: v }); save(); }),
          h('input', { type: 'time', value: quiet.from, 'aria-label': 'Quiet from', onchange: (e) => { p.quietHours = Object.assign({}, quiet, { from: e.target.value }); save(); } }), h('span.muted', 'to'),
          h('input', { type: 'time', value: quiet.to, 'aria-label': 'Quiet until', onchange: (e) => { p.quietHours = Object.assign({}, quiet, { to: e.target.value }); save(); } })) },
      { grp: 'sound', label: 'Hear the cues', keys: 'test sound preview cue map', help: 'Good news, problem, arming, launch and the wording tada.', control: () => h('div.row.tight', { style: { gap: '6px', flexWrap: 'wrap' } }, ...['success', 'invalid', 'arm', 'launch', 'tada'].map((c) => A.btn(c, () => play(c, true), 'outline small'))) },
      { grp: 'sound', label: 'Spoken narrator', keys: 'narrator speech voice read aloud speak', help: 'Reads messages out loud, one at a time. Problems are always read. Uses the language setting.', control: () => sw(!!p.narrate, (v) => { p.narrate = v; save(); if (v) narrate('The narrator is on.', 'err'); else if (synth) synth.cancel(); }) },
      { grp: 'sound', label: 'English voice', keys: 'voice english narrator', help: 'The voices this computer has.', control: () => vRow('en') },
      { grp: 'sound', label: 'Cantonese voice', keys: 'voice cantonese hong kong narrator', help: 'A Hong Kong Cantonese voice when one is installed.', hide: sc, control: () => vRow('yue') },
      { grp: 'sound', label: 'Speed and pitch', keys: 'rate speed pitch voice', help: 'From slow and low to quick and high.',
        control: () => h('div.row.tight', { style: { gap: '10px', flexWrap: 'wrap' } }, window.UI.dial([['0.75', 'Slow'], ['1', 'Normal'], ['1.25', 'Quick'], ['1.5', 'Fast']], String(p.voiceRate || 1), (v) => { p.voiceRate = Number(v); save(); }, 'Speed'),
          window.UI.dial([['0.8', 'Low'], ['1', 'Normal'], ['1.2', 'High']], String(p.voicePitch || 1), (v) => { p.voicePitch = Number(v); save(); }, 'Pitch')) },
      ...MODES.map(([k, label, help]) => ({ grp: 'focus', label, keys: `adhd focus mode ${k} ${label}`, help, control: () => sw(!!adhd()[k], (v) => { adhd()[k] = v; save(); applyModes(); record('focus-mode', `${k} ${v ? 'on' : 'off'}`); }) })),
      { grp: 'about', label: 'App name', keys: 'name rename title display brand', help: `Shown as "${appName()}". ${hist.length ? `Last change ${window.UI.time(hist[0].at)}.` : 'Never renamed.'}`,
        control: () => h('div.row.tight', { style: { gap: '8px', flexWrap: 'wrap' } }, A.btn(t('Rename'), renameFlow, 'outline small', 'doc'), appName() !== SHIPPED_NAME ? A.btn(t('Reset'), resetName, 'text small', 'reset') : null) },
      { grp: 'about', label: 'Dim sum surprise', keys: 'dim sum surprise food picture har gow', help: 'One launch in ten shows a dish from the public dim sum catalogue. It cannot be turned off.', hide: sc,
        control: () => h('div.row.tight', { style: { gap: '8px', alignItems: 'center' } }, sw(true, () => { window.UI.toast('Nice try. The dim sum surprise cannot be turned off. 🥟', 'plain'); setTimeout(redraw, 650); }), A.btn(t('Show one now'), () => dimSum(true), 'text small', 'eye')) },
    ].filter((r) => !r.hide);
  }
  const GROUPS = [['sound', 'bolt', 'Sound and voice'], ['focus', 'eye', 'Focus modes']];
  // Settings these features add to a preferences export. Personal wording is never exported.
  const EXPORT_KEYS = ['sounds', 'volume', 'quietHours', 'narrate', 'voiceEn', 'voiceYue', 'voiceRate', 'voicePitch', 'adhd', 'displayName'];

  function applyAll() { if (schoolOn()) document.querySelectorAll('.dimsum').forEach((e) => e.remove()); buildReplacer(); applyModes(); retranslate(); const b = document.querySelector('.rail .brand span'); if (b) b.textContent = replaceText(appName()); }

  function boot() {
    startObserver();
    applyAll();
  }
  window.Personal = { rows, GROUPS, EXPORT_KEYS, onToast, play, narrate, appName, decorateScreen, dimSum, schoolOn, school, validateWording, applyWordingText, clearWording, replaceText, history, boot };
  boot();
})();
