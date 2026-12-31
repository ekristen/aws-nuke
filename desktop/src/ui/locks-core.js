'use strict';
// Toy locks: pure logic for the browser (window.LocksCore) and node tests. A toy lock is a
// self-imposed speed bump for this computer, not a security boundary: it keeps a value, a tab or
// an element from being changed by accident until it is unlocked on purpose.
//
// A lock: { id, kind: 'pref' | 'tab' | 'element', target, label, policy, value?, route?, createdAt }
//   pref     target is a schedulable setting key (see ScheduleCore.FIELDS); value is the locked value
//   tab      target is a screen route, e.g. "fullnuke"
//   element  target is a selector made by the appearance editor's elementKey(); route is the screen
//            it lives on, or null for the side rail and header that every screen shares
// policy: 'hold' (press and hold to unlock), 'pin' (4 to 8 digits) or 'password' (8 to 128 characters).
// Each lock has its own credential; nothing is shared or inherited between locks.
(function (root, f) { if (typeof module === 'object' && module.exports) module.exports = f(); else root.LocksCore = f(); })(typeof self !== 'undefined' ? self : this, function () {
  const VERSION = 1;
  const MAX_LOCKS = 200;
  const POLICIES = { hold: 'Press and hold', pin: 'PIN', password: 'Password' };
  const KINDS = { pref: 'Setting value', tab: 'Tab', element: 'Element' };
  // Settings whose value can be locked, with the preference path each lives under.
  const PREFS = {
    lang: { path: 'lang', label: 'Language' },
    theme: { path: 'theme', label: 'Theme' },
    accent: { path: 'accent', label: 'Accent' },
    glow: { path: 'glow', label: 'Glow' },
    density: { path: 'density', label: 'Density' },
    reduceMotion: { path: 'reduceMotion', label: 'Reduce motion' },
    funny: { path: 'funny', label: 'Funny level' },
    emoji: { path: 'emoji', label: 'Emoji in messages' },
    focus: { path: 'adhd.focus', label: 'Focus mode' },
    lowstim: { path: 'adhd.lowstim', label: 'Low stimulation' },
    fontSize: { path: 'lookFontSize', label: 'Base font size' },
    lookFont: { path: 'lookFont', label: 'Interface font' },
    lookSeed: { path: 'lookSeed', label: 'Seed colour' },
    rainbowSpeed: { path: 'rainbowSpeed', label: 'Rainbow speed' },
    consoleStrip: { path: 'consoleStrip', label: 'Status console on every screen' },
    sounds: { path: 'sounds', label: 'Action sounds' },
  };
  // Settings rows (by their label on the Settings screen) that write a lockable value.
  const ROW_TO_PREF = { Theme: 'theme', Accent: 'accent', Glow: 'glow', Density: 'density', 'Reduce motion': 'reduceMotion', Language: 'lang', 'Funny level': 'funny', 'Emoji in messages': 'emoji', Focus: 'focus', 'Low stimulation': 'lowstim', 'Base font size': 'fontSize', 'Interface font': 'lookFont', 'Seed colour': 'lookSeed', 'Rainbow speed': 'rainbowSpeed', 'Status console on every screen': 'consoleStrip', 'Action sounds': 'sounds' };

  const getPath = (o, p) => String(p).split('.').reduce((x, k) => (x && typeof x === 'object' ? x[k] : undefined), o);
  function setPath(o, p, v) {
    const parts = String(p).split('.'); let cur = o;
    for (const k of parts.slice(0, -1)) { if (!cur[k] || typeof cur[k] !== 'object') cur[k] = {}; cur = cur[k]; }
    if (v === undefined) delete cur[parts[parts.length - 1]]; else cur[parts[parts.length - 1]] = v;
  }
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

  function idFor(kind, target) {
    let h = 2166136261;
    for (const ch of `${kind}:${target}`) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619) >>> 0; }
    return `${kind}-${h.toString(36)}`;
  }
  function checkPin(pin) { return typeof pin === 'string' && /^\d{4,8}$/.test(pin) ? null : 'A PIN is 4 to 8 digits.'; }
  function checkPassword(pw) { return typeof pw === 'string' && pw.length >= 8 && pw.length <= 128 ? null : 'A password is 8 to 128 characters.'; }

  // Validates one lock entry as stored or imported. Credentials are never part of a lock entry.
  function checkLock(l) {
    const errors = [];
    if (!l || typeof l !== 'object') return ['A lock is not an object.'];
    if (!KINDS[l.kind]) errors.push('Unknown lock kind.');
    if (typeof l.target !== 'string' || !l.target || l.target.length > 400) errors.push('A lock needs a target.');
    if (l.kind === 'pref' && !PREFS[l.target]) errors.push(`"${l.target}" is not a lockable setting.`);
    if (l.kind === 'tab' && !/^[a-z][a-z0-9-]{0,30}$/.test(String(l.target))) errors.push('A tab lock needs a screen name.');
    if (!POLICIES[l.policy]) errors.push('Unknown unlock policy.');
    if (typeof l.label !== 'string' || !l.label || l.label.length > 120) errors.push('A lock needs a label of at most 120 characters.');
    if (l.id !== idFor(l.kind, l.target)) errors.push('The lock id does not match its target.');
    for (const k of Object.keys(l)) if (!['id', 'kind', 'target', 'label', 'policy', 'value', 'route', 'createdAt'].includes(k)) errors.push(`"${k}" is not a lock field.`);
    return errors;
  }
  function load(raw) {
    if (!raw || raw.version !== VERSION || !Array.isArray(raw.locks)) return { version: VERSION, locks: [] };
    const seen = new Set();
    return { version: VERSION, locks: raw.locks.slice(0, MAX_LOCKS).filter((l) => !checkLock(l).length && !seen.has(l.id) && seen.add(l.id)) };
  }
  function makeLock(kind, target, opts) {
    const o = opts || {};
    const l = { id: idFor(kind, target), kind, target, label: String(o.label || target).slice(0, 120), policy: o.policy || 'hold', createdAt: o.now || Date.now() };
    if (kind === 'pref') l.value = o.value === undefined ? null : o.value;
    if (kind === 'element') l.route = o.route || null;
    const errors = checkLock(l);
    return errors.length ? { ok: false, errors } : { ok: true, lock: l };
  }

  // Unlocked state for this session: { [id]: until } where until is a time in ms or 0 for
  // "until the app closes". A lock with no entry, or an expired one, is locked.
  function isOpen(open, id, nowMs) { if (!open || !Object.prototype.hasOwnProperty.call(open, id)) return false; const u = open[id]; return u === 0 || nowMs < u; }
  function expired(open, nowMs) { return Object.keys(open || {}).filter((id) => open[id] !== 0 && nowMs >= open[id]); }

  // Puts every locked setting back to its locked value. Returns the labels of settings it reverted.
  function guardPrefs(prefs, locks, open, nowMs) {
    const reverted = [];
    for (const l of locks) {
      if (l.kind !== 'pref' || isOpen(open, l.id, nowMs)) continue;
      const path = PREFS[l.target].path;
      const want = l.value === null ? undefined : l.value;
      if (!same(getPath(prefs, path), want)) { setPath(prefs, path, want); reverted.push(PREFS[l.target].label); }
    }
    return reverted;
  }
  function prefLocked(locks, key, open, nowMs) { return locks.some((l) => l.kind === 'pref' && l.target === key && !isOpen(open, l.id, nowMs)); }
  function tabLocked(locks, route, open, nowMs) { return locks.some((l) => l.kind === 'tab' && l.target === route && !isOpen(open, l.id, nowMs)); }
  // Wrong-answer budget: five wrong answers, then a pause that doubles each time (30 s, 60 s, ...,
  // at most 15 minutes). It never wipes anything and never escalates beyond a pause.
  function attempt(state, ok, nowMs) {
    const s = Object.assign({ wrong: 0, waitUntil: 0, rounds: 0 }, state || {});
    if (nowMs < s.waitUntil) return { state: s, allowed: false, waitMs: s.waitUntil - nowMs };
    if (ok) return { state: { wrong: 0, waitUntil: 0, rounds: 0 }, allowed: true, waitMs: 0 };
    s.wrong += 1;
    if (s.wrong >= 5) { s.rounds += 1; s.wrong = 0; s.waitUntil = nowMs + Math.min(15 * 60000, 30000 * Math.pow(2, s.rounds - 1)); }
    return { state: s, allowed: true, waitMs: Math.max(0, s.waitUntil - nowMs) };
  }
  function canTry(state, nowMs) { return !state || nowMs >= (state.waitUntil || 0); }

  // Salted SHA-256 of a secret, as hex. digest(bytes) -> Promise<ArrayBuffer> is injected so the
  // browser uses crypto.subtle and node can do the same in tests.
  async function hashSecret(secret, salt, digest) {
    const data = new TextEncoder().encode(`${salt}:${secret}`);
    const buf = await digest(data);
    return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
  }
  function constantEqual(a, b) { if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0; }

  return { VERSION, MAX_LOCKS, POLICIES, KINDS, PREFS, ROW_TO_PREF, idFor, checkLock, load, makeLock, checkPin, checkPassword, isOpen, expired, guardPrefs, prefLocked, tabLocked, attempt, canTry, hashSecret, constantEqual, getPath, setPath };
});
