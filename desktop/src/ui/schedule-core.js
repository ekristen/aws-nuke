'use strict';
// Scheduled settings: pure logic shared by the browser (window.ScheduleCore) and node (tests and
// the server's settings-source route). No DOM, no storage, no clock of its own: every function
// takes the time it should evaluate as a Date.
//
// Semantics (also stated on the Settings screen):
// - Times are wall-clock times in the computer's local time zone. When daylight saving time skips
//   an hour, a window that starts inside the skipped hour starts at the first minute after it;
//   when an hour repeats, the wall clock is followed, so the window covers both passes.
// - A window [start, end) belongs to the day it starts on. If end is earlier than start, the
//   window crosses midnight and ends on the next day. If start equals end, the window covers the
//   whole day (24 hours from start).
// - "Every day" is one rule for all seven weekdays. A weekday list selects only those days
//   (0 = Sunday ... 6 = Saturday), always judged by the day the window starts on.
// - Optional date bounds (from, to) are inclusive and are also judged by the start day, so a
//   22:00 to 06:00 window that starts on the last allowed date still runs until 06:00.
// - Overlaps resolve per setting: the higher priority wins; on equal priority the rule further
//   down the list wins. Rules that set different settings both apply.
// - An empty schedule, or no matching rule, leaves the base settings in effect.
// - External source < schedule rules: a value from a settings source file applies unless a
//   matching rule sets the same setting. A locked setting is never changed by either.
(function (root, f) { if (typeof module === 'object' && module.exports) module.exports = f(); else root.ScheduleCore = f(); })(typeof self !== 'undefined' ? self : this, function () {
  const VERSION = 1;
  const MAX_RULES = 50;
  const MAX_SOURCE_BYTES = 64 * 1024;
  const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const DAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

  const HEX6 = /^#[0-9A-Fa-f]{6}$/;
  // Every setting a rule or a source file may set: its preference path, label and validator.
  const FIELDS = {
    lang: { path: 'lang', label: 'Language', type: 'enum', values: ['en', 'yue', 'both'], names: { en: 'English', yue: 'Cantonese', both: 'Both' } },
    theme: { path: 'theme', label: 'Theme', type: 'enum', values: ['dark', 'light'], names: { dark: 'Dark', light: 'Light' } },
    accent: { path: 'accent', label: 'Accent', type: 'color' },
    glow: { path: 'glow', label: 'Glow', type: 'color' },
    density: { path: 'density', label: 'Density', type: 'enum', values: ['comfortable', 'compact'], names: { comfortable: 'Roomy', compact: 'Compact' } },
    reduceMotion: { path: 'reduceMotion', label: 'Reduce motion', type: 'bool' },
    funny: { path: 'funny', label: 'Funny level', type: 'int', min: 0, max: 3, names: { 0: 'Off', 1: 'Mild', 2: 'Cheeky', 3: 'Wild' } },
    emoji: { path: 'emoji', label: 'Emoji in messages', type: 'bool' },
    focus: { path: 'adhd.focus', label: 'Focus mode', type: 'bool' },
    lowstim: { path: 'adhd.lowstim', label: 'Low stimulation', type: 'bool' },
    fontSize: { path: 'lookFontSize', label: 'Base font size', type: 'int', min: 12, max: 22 },
  };
  const FIELD_KEYS = Object.keys(FIELDS);

  function checkValue(key, v) {
    const f = FIELDS[key];
    if (!f) return { error: `"${key}" is not a setting that can be scheduled.` };
    if (f.type === 'enum') return f.values.includes(v) ? { value: v } : { error: `${f.label} must be one of ${f.values.join(', ')}.` };
    if (f.type === 'bool') return typeof v === 'boolean' ? { value: v } : { error: `${f.label} must be true or false.` };
    if (f.type === 'color') return typeof v === 'string' && HEX6.test(v) ? { value: v.toUpperCase() } : { error: `${f.label} must be a colour like #FFB300.` };
    if (f.type === 'int') return Number.isInteger(v) && v >= f.min && v <= f.max ? { value: v } : { error: `${f.label} must be a whole number from ${f.min} to ${f.max}.` };
    return { error: `${f.label} has an unknown type.` };
  }
  function describeValue(key, v) {
    const f = FIELDS[key];
    if (!f) return String(v);
    if (f.names && f.names[v] != null) return f.names[v];
    if (f.type === 'bool') return v ? 'On' : 'Off';
    if (key === 'fontSize') return `${v} px`;
    return String(v);
  }
  // Strict: every key must be known and every value valid, or nothing is accepted.
  function checkValues(obj, where) {
    const errors = [];
    const values = {};
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return { ok: false, values, errors: [`${where} must be an object of settings.`] };
    const keys = Object.keys(obj);
    if (!keys.length) errors.push(`${where} sets nothing.`);
    for (const k of keys) { const r = checkValue(k, obj[k]); if (r.error) errors.push(`${where}: ${r.error}`); else values[k] = r.value; }
    return { ok: !errors.length, values, errors };
  }

  // ---------- Times and dates ----------
  const TIME = /^([01]\d|2[0-3]):([0-5]\d)$/;
  const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
  function minutesOf(s) { const m = TIME.exec(String(s)); return m ? Number(m[1]) * 60 + Number(m[2]) : null; }
  function hhmm(min) { const m = ((min % 1440) + 1440) % 1440; return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`; }
  function validDate(s) {
    const m = DATE.exec(String(s)); if (!m) return false;
    const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    return d.getFullYear() === Number(m[1]) && d.getMonth() === Number(m[2]) - 1 && d.getDate() === Number(m[3]);
  }
  const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const dayAt = (date, offset) => new Date(date.getFullYear(), date.getMonth(), date.getDate() + offset);
  const at = (day, min) => new Date(day.getFullYear(), day.getMonth(), day.getDate(), Math.floor(min / 60), min % 60);

  // ---------- Rules ----------
  const ID = /^[a-z0-9][a-z0-9-]{0,39}$/;
  function newId(existing, seed) {
    const used = new Set(existing || []);
    let n = (seed || Date.now()) % 1679616;
    for (;;) { const id = `rule-${n.toString(36)}`; if (!used.has(id)) return id; n = (n + 7919) % 1679616; }
  }
  // Returns { ok, rule, errors }. The rule comes back normalised (days sorted, colours upper case).
  function checkRule(r, index) {
    const where = `Rule ${index == null ? '' : index + 1}`.trim();
    const errors = [];
    if (!r || typeof r !== 'object' || Array.isArray(r)) return { ok: false, rule: null, errors: [`${where} is not an object.`] };
    const out = {};
    if (typeof r.id !== 'string' || !ID.test(r.id)) errors.push(`${where}: the id must be 1 to 40 lower-case letters, digits or dashes.`); else out.id = r.id;
    const label = typeof r.label === 'string' ? r.label.trim() : '';
    if (!label || label.length > 60) errors.push(`${where}: the name must be 1 to 60 characters.`); else out.label = label;
    out.enabled = r.enabled !== false;
    if (r.enabled != null && typeof r.enabled !== 'boolean') errors.push(`${where}: enabled must be true or false.`);
    if (r.days === 'every') out.days = 'every';
    else if (Array.isArray(r.days) && r.days.length && r.days.every((d) => Number.isInteger(d) && d >= 0 && d <= 6) && new Set(r.days).size === r.days.length) out.days = r.days.length === 7 ? 'every' : r.days.slice().sort((a, b) => a - b);
    else errors.push(`${where}: days must be "every" or a list of distinct weekdays 0 (Sunday) to 6 (Saturday), at least one.`);
    if (minutesOf(r.start) == null) errors.push(`${where}: the start time must be HH:MM on a 24-hour clock.`); else out.start = r.start;
    if (minutesOf(r.end) == null) errors.push(`${where}: the end time must be HH:MM on a 24-hour clock.`); else out.end = r.end;
    for (const k of ['from', 'to']) {
      if (r[k] == null || r[k] === '') out[k] = null;
      else if (validDate(r[k])) out[k] = r[k];
      else errors.push(`${where}: the ${k === 'from' ? 'first' : 'last'} date must be a real date written YYYY-MM-DD.`);
    }
    if (out.from && out.to && out.to < out.from) errors.push(`${where}: the last date is before the first date.`);
    const pr = r.priority == null ? 0 : r.priority;
    if (!Number.isInteger(pr) || pr < -100 || pr > 100) errors.push(`${where}: priority must be a whole number from -100 to 100.`); else out.priority = pr;
    const v = checkValues(r.values, `${where} settings`);
    errors.push(...v.errors); out.values = v.values;
    const known = new Set(['id', 'label', 'enabled', 'days', 'start', 'end', 'from', 'to', 'priority', 'values']);
    for (const k of Object.keys(r)) if (!known.has(k)) errors.push(`${where}: "${k}" is not a rule field.`);
    return { ok: !errors.length, rule: errors.length ? null : out, errors };
  }

  // Reads a stored or imported schedule. strict: any problem rejects the whole thing (imports);
  // otherwise bad rules are dropped and listed (stored state written by an older build).
  function migrate(raw, strict) {
    const empty = { version: VERSION, rules: [] };
    if (raw == null) return { schedule: empty, errors: [] };
    if (typeof raw !== 'object' || Array.isArray(raw)) return { schedule: empty, errors: ['The schedule is not an object.'] };
    let doc = raw;
    if (doc.version == null && Array.isArray(doc.rules)) {
      // Version 0 (unreleased drafts): days could be "all" and priority was missing.
      doc = { version: 1, rules: doc.rules.map((r) => Object.assign({}, r, { days: r && r.days === 'all' ? 'every' : r && r.days })) };
    }
    if (doc.version !== VERSION) return { schedule: empty, errors: [`Schedule version ${doc.version} is not supported; this build reads version ${VERSION}.`] };
    if (!Array.isArray(doc.rules)) return { schedule: empty, errors: ['The schedule has no rules list.'] };
    const errors = [];
    if (doc.rules.length > MAX_RULES) errors.push(`At most ${MAX_RULES} rules are kept.`);
    const rules = [];
    const ids = new Set();
    doc.rules.slice(0, MAX_RULES).forEach((r, i) => {
      const c = checkRule(r, i);
      if (c.ok && ids.has(c.rule.id)) { errors.push(`Rule ${i + 1}: the id ${c.rule.id} is used twice.`); return; }
      if (c.ok) { ids.add(c.rule.id); rules.push(c.rule); } else errors.push(...c.errors);
    });
    if (strict && errors.length) return { schedule: null, errors };
    return { schedule: { version: VERSION, rules }, errors };
  }

  function dayAllowed(rule, day) {
    if (rule.days !== 'every' && !rule.days.includes(day.getDay())) return false;
    const s = ymd(day);
    if (rule.from && s < rule.from) return false;
    if (rule.to && s > rule.to) return false;
    return true;
  }
  // The window of a rule that starts on a given day: [startDate, endDate).
  function windowOn(rule, day) {
    const s = minutesOf(rule.start); const e = minutesOf(rule.end);
    const start = at(day, s);
    let end;
    if (e > s) end = at(day, e);
    else end = at(dayAt(day, 1), e); // crosses midnight, or start == end: the whole day
    return [start, end];
  }
  function ruleActiveAt(rule, date) {
    if (!rule || rule.enabled === false) return false;
    for (const off of [0, -1]) {
      const day = dayAt(date, off);
      if (!dayAllowed(rule, day)) continue;
      const [a, b] = windowOn(rule, day);
      if (date >= a && date < b) return true;
    }
    return false;
  }

  // Which value each setting takes now, and which rule set it.
  function effective(rules, date) {
    const order = (rules || []).map((r, i) => ({ r, i })).filter(({ r }) => ruleActiveAt(r, date))
      .sort((x, y) => (x.r.priority || 0) - (y.r.priority || 0) || x.i - y.i);
    const values = {}; const by = {};
    for (const { r } of order) for (const [k, v] of Object.entries(r.values)) { values[k] = v; by[k] = r.id; }
    return { values, by, active: order.map(({ r }) => r.id) };
  }
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  // The next moment the effective values change, within the horizon (default eight days).
  function nextChange(rules, date, horizonDays) {
    const H = horizonDays || 8;
    const live = (rules || []).filter((r) => r.enabled !== false);
    if (!live.length) return null;
    const now = effective(live, date);
    const times = new Set();
    for (let off = -1; off <= H; off++) {
      const day = dayAt(date, off);
      for (const r of live) { const [a, b] = windowOn(r, day); times.add(a.getTime()); times.add(b.getTime()); }
      times.add(day.getTime()); // date bounds turn over at midnight
    }
    const list = [...times].filter((t) => t > date.getTime()).sort((a, b) => a - b);
    for (const t of list) {
      const e = effective(live, new Date(t));
      if (!same(e.values, now.values) || !same(e.by, now.by)) return { at: new Date(t), values: e.values, by: e.by };
    }
    return null;
  }

  // Week view: the windows of a rule as minute ranges in a Sunday-based week, ignoring date bounds.
  function weekSegments(rule) {
    const s = minutesOf(rule.start); const e = minutesOf(rule.end);
    const days = rule.days === 'every' ? [0, 1, 2, 3, 4, 5, 6] : rule.days;
    const len = e > s ? e - s : 1440 - s + e;
    const out = [];
    for (const d of days) {
      const a = d * 1440 + s; const b = a + len;
      if (b <= 7 * 1440) out.push({ day: d, from: a, to: b });
      else { out.push({ day: d, from: a, to: 7 * 1440 }); out.push({ day: d, from: 0, to: b - 7 * 1440, wrapped: true }); }
    }
    return out;
  }
  function describeRule(rule) {
    const days = rule.days === 'every' ? 'every day' : rule.days.length === 5 && [1, 2, 3, 4, 5].every((d) => rule.days.includes(d)) ? 'on weekdays' : rule.days.length === 2 && rule.days.includes(0) && rule.days.includes(6) ? 'at weekends' : `on ${rule.days.map((d) => DAY_SHORT[d]).join(', ')}`;
    const s = minutesOf(rule.start); const e = minutesOf(rule.end);
    const span = s === e ? `all day from ${rule.start}` : `${rule.start} to ${rule.end}${e < s ? ' (next day)' : ''}`;
    const bounds = rule.from || rule.to ? `, ${rule.from ? `from ${rule.from}` : ''}${rule.from && rule.to ? ' ' : ''}${rule.to ? `until ${rule.to}` : ''}` : '';
    const sets = Object.entries(rule.values).map(([k, v]) => `${FIELDS[k] ? FIELDS[k].label : k} ${describeValue(k, v)}`).join(', ');
    return `${sets}, ${days}, ${span}${bounds}`;
  }

  // ---------- External settings source file ----------
  // { "app": "material-aws-nuke", "kind": "settings-source", "version": 1, "settings": {...}, "note"? }
  function checkSource(doc) {
    const errors = [];
    if (!doc || typeof doc !== 'object' || Array.isArray(doc)) return { ok: false, values: {}, errors: ['The file must hold one JSON object.'] };
    if (doc.app !== 'material-aws-nuke') errors.push('"app" must be "material-aws-nuke".');
    if (doc.kind !== 'settings-source') errors.push('"kind" must be "settings-source".');
    if (doc.version !== 1) errors.push(`"version" must be 1${doc.version != null ? `, not ${JSON.stringify(doc.version)}` : ''}.`);
    // A file that does not say what it is gets no further checks, so nothing else about it is echoed back.
    if (errors.length) return { ok: false, values: {}, errors };
    if (doc.note != null && (typeof doc.note !== 'string' || doc.note.length > 200)) errors.push('"note" must be text of at most 200 characters.');
    for (const k of Object.keys(doc)) if (!['app', 'kind', 'version', 'settings', 'note'].includes(k)) errors.push(`"${k}" is not allowed at the top level.`);
    const v = checkValues(doc.settings, 'settings');
    errors.push(...v.errors);
    return errors.length ? { ok: false, values: {}, errors } : { ok: true, values: v.values, note: doc.note || '', errors: [] };
  }
  function parseSource(text) {
    if (typeof text !== 'string') return { ok: false, values: {}, errors: ['Nothing was read.'] };
    if (text.length > MAX_SOURCE_BYTES) return { ok: false, values: {}, errors: [`The file is larger than ${MAX_SOURCE_BYTES / 1024} KB.`] };
    let doc; try { doc = JSON.parse(text); } catch { return { ok: false, values: {}, errors: ['The file is not valid JSON.'] }; }
    return checkSource(doc);
  }

  // ---------- Applying an overlay to the preferences without losing the base values ----------
  const getPath = (o, p) => String(p).split('.').reduce((x, k) => (x && typeof x === 'object' ? x[k] : undefined), o);
  function setPath(o, p, v) {
    const parts = String(p).split('.'); let cur = o;
    for (const k of parts.slice(0, -1)) { if (!cur[k] || typeof cur[k] !== 'object') cur[k] = {}; cur = cur[k]; }
    if (v === undefined) delete cur[parts[parts.length - 1]]; else cur[parts[parts.length - 1]] = v;
  }
  const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  // Merges source values (lower) and rule values (higher) into one overlay with its origin.
  function layers(sourceValues, ruleEff) {
    const values = {}; const from = {};
    for (const [k, v] of Object.entries(sourceValues || {})) { values[k] = v; from[k] = 'source'; }
    for (const [k, v] of Object.entries((ruleEff && ruleEff.values) || {})) { values[k] = v; from[k] = `rule:${ruleEff.by[k]}`; }
    return { values, from };
  }
  // A value the person changed by hand while an overlay held it: that key is now theirs.
  function captureManual(prefs, mem) {
    const changed = [];
    for (const k of Object.keys(mem.applied)) {
      if (!same(getPath(prefs, FIELDS[k].path), mem.applied[k])) { changed.push(k); delete mem.applied[k]; delete mem.base[k]; }
    }
    return changed;
  }
  // Puts overlay values into prefs, remembering each base value once; restores the base when a
  // key leaves the overlay. opts.locked(key) and opts.paused(key) keep a key untouched.
  function applyOverlay(prefs, mem, overlay, opts) {
    const o = opts || {}; const changed = []; const skipped = {};
    for (const k of FIELD_KEYS) {
      const path = FIELDS[k].path;
      const wants = own(overlay, k);
      if (o.locked && o.locked(k)) {
        if (own(mem.applied, k)) { delete mem.applied[k]; delete mem.base[k]; } // adopt the locked value as the base
        if (wants) skipped[k] = 'locked';
        continue;
      }
      if (wants && !(o.paused && o.paused(k))) {
        if (!own(mem.applied, k)) mem.base[k] = getPath(prefs, path);
        if (!same(getPath(prefs, path), overlay[k])) { setPath(prefs, path, overlay[k]); changed.push(k); }
        mem.applied[k] = overlay[k];
      } else {
        if (wants) skipped[k] = 'paused';
        if (own(mem.applied, k)) {
          const back = mem.base[k];
          if (!same(getPath(prefs, path), back)) { setPath(prefs, path, back); changed.push(k); }
          delete mem.applied[k]; delete mem.base[k];
        }
      }
    }
    return { changed, skipped };
  }
  // What should be saved as the person's own settings: overlay values swapped back to the base.
  function persistable(prefs, mem) {
    if (!Object.keys(mem.applied).length) return prefs;
    const out = JSON.parse(JSON.stringify(prefs));
    for (const k of Object.keys(mem.applied)) setPath(out, FIELDS[k].path, mem.base[k]);
    return out;
  }

  // ---------- Manual override ----------
  // override: { all: null | { until: ms | null }, keys: [field keys] }
  function paused(override, key, nowMs) {
    if (!override) return false;
    if (Array.isArray(override.keys) && override.keys.includes(key)) return true;
    return !!(override.all && (override.all.until == null || nowMs < override.all.until));
  }
  function overrideActive(override, nowMs) { return !!override && ((Array.isArray(override.keys) && override.keys.length > 0) || !!(override.all && (override.all.until == null || nowMs < override.all.until))); }

  // Seven-segment friendly countdown: "HH:MM:SS" under a day, "Dd HH:MM" beyond.
  function countdown(ms) {
    if (ms == null || !Number.isFinite(ms) || ms < 0) return '--:--:--';
    const s = Math.floor(ms / 1000); const d = Math.floor(s / 86400); const hh = Math.floor((s % 86400) / 3600); const mm = Math.floor((s % 3600) / 60); const ss = s % 60;
    const p = (n) => String(n).padStart(2, '0');
    return d ? `${d}d ${p(hh)}:${p(mm)}` : `${p(hh)}:${p(mm)}:${p(ss)}`;
  }

  return {
    VERSION, MAX_RULES, MAX_SOURCE_BYTES, FIELDS, FIELD_KEYS, DAY_NAMES, DAY_SHORT,
    checkValue, checkValues, describeValue, minutesOf, hhmm, validDate, ymd, newId, checkRule, migrate,
    ruleActiveAt, effective, nextChange, weekSegments, describeRule, checkSource, parseSource,
    getPath, setPath, layers, captureManual, applyOverlay, persistable, paused, overrideActive, countdown,
  };
});
