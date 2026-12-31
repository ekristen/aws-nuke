'use strict';
// Scheduled settings: rule semantics, overlaps, overrides, the settings-source file, quick add
// pointers, and the server route that reads a chosen settings file.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const SC = require('../src/ui/schedule-core.js');
const QA = require('../src/ui/quickadd.js');
const { SETTINGS } = require('../src/ui/explain.js');
const { createServer } = require('../src/server/server');
const { FAKE_NUKE, FAKE_AWS, tmp } = require('./helpers');

// Local wall-clock dates. 2026-03-02 is a Monday.
const D = (y, mo, d, h = 0, mi = 0) => new Date(y, mo - 1, d, h, mi);
const rule = (o) => { const c = SC.checkRule(Object.assign({ id: 'r1', label: 'Rule', days: 'every', start: '09:00', end: '17:00', values: { theme: 'light' } }, o)); assert.ok(c.ok, c.errors.join(' ')); return c.rule; };

test('every day applies on all seven weekdays; a weekday list only on those days', () => {
  const every = rule({});
  for (let d = 1; d <= 7; d++) assert.ok(SC.ruleActiveAt(every, D(2026, 3, d, 12)), `day ${d}`);
  const weekdays = rule({ days: [1, 2, 3, 4, 5] });
  assert.ok(SC.ruleActiveAt(weekdays, D(2026, 3, 2, 12)), 'Monday');
  assert.ok(SC.ruleActiveAt(weekdays, D(2026, 3, 6, 12)), 'Friday');
  assert.ok(!SC.ruleActiveAt(weekdays, D(2026, 3, 7, 12)), 'Saturday');
  assert.ok(!SC.ruleActiveAt(weekdays, D(2026, 3, 8, 12)), 'Sunday');
  // The window is [start, end).
  assert.ok(SC.ruleActiveAt(every, D(2026, 3, 2, 9, 0)));
  assert.ok(!SC.ruleActiveAt(every, D(2026, 3, 2, 17, 0)));
  assert.ok(!SC.ruleActiveAt(every, D(2026, 3, 2, 8, 59)));
  // Seven listed days are the same as every day; disabled rules never apply.
  assert.strictEqual(rule({ days: [6, 5, 4, 3, 2, 1, 0] }).days, 'every');
  assert.ok(!SC.ruleActiveAt(rule({ enabled: false }), D(2026, 3, 2, 12)));
});

test('a range that ends before it starts crosses midnight and belongs to its start day', () => {
  const night = rule({ days: [5], start: '22:00', end: '06:00' }); // Friday night
  assert.ok(SC.ruleActiveAt(night, D(2026, 3, 6, 23)), 'Friday 23:00');
  assert.ok(SC.ruleActiveAt(night, D(2026, 3, 7, 5, 59)), 'Saturday 05:59 still belongs to Friday');
  assert.ok(!SC.ruleActiveAt(night, D(2026, 3, 7, 6)), 'ends at 06:00');
  assert.ok(!SC.ruleActiveAt(night, D(2026, 3, 7, 23)), 'Saturday night is not selected');
  assert.ok(!SC.ruleActiveAt(night, D(2026, 3, 6, 5)), 'Friday early morning belongs to Thursday');
  // start == end is the whole day.
  const whole = rule({ days: [1], start: '00:00', end: '00:00' });
  assert.ok(SC.ruleActiveAt(whole, D(2026, 3, 2, 0)));
  assert.ok(SC.ruleActiveAt(whole, D(2026, 3, 2, 23, 59)));
  assert.ok(!SC.ruleActiveAt(whole, D(2026, 3, 3, 0)));
  assert.match(SC.describeRule(night), /22:00 to 06:00 \(next day\)/);
  const segs = SC.weekSegments(rule({ days: [6], start: '22:00', end: '06:00' }));
  assert.deepStrictEqual(segs.map((s) => [s.from, s.to]), [[6 * 1440 + 1320, 7 * 1440], [0, 360]], 'Saturday night wraps to the start of the week');
});

test('date bounds are inclusive and judged by the start day', () => {
  const r = rule({ start: '22:00', end: '06:00', from: '2026-03-02', to: '2026-03-04' });
  assert.ok(!SC.ruleActiveAt(r, D(2026, 3, 1, 23)), 'before the first date');
  assert.ok(!SC.ruleActiveAt(r, D(2026, 3, 2, 3)), 'early on the first date belongs to the day before');
  assert.ok(SC.ruleActiveAt(r, D(2026, 3, 2, 23)), 'first date');
  assert.ok(SC.ruleActiveAt(r, D(2026, 3, 5, 5)), 'the window that starts on the last date runs past midnight');
  assert.ok(!SC.ruleActiveAt(r, D(2026, 3, 5, 23)), 'after the last date');
  const bad = SC.checkRule({ id: 'x', label: 'X', days: 'every', start: '09:00', end: '10:00', from: '2026-03-04', to: '2026-03-02', values: { theme: 'dark' } });
  assert.ok(!bad.ok && /before the first date/.test(bad.errors.join(' ')));
  assert.ok(!SC.checkRule({ id: 'x', label: 'X', days: 'every', start: '09:00', end: '10:00', from: '2026-02-30', values: { theme: 'dark' } }).ok, 'not a real date');
  assert.ok(!SC.checkRule({ id: 'x', label: 'X', days: 'every', start: '24:00', end: '10:00', values: { theme: 'dark' } }).ok, 'not a real time');
  assert.ok(!SC.checkRule({ id: 'x', label: 'X', days: [], start: '09:00', end: '10:00', values: { theme: 'dark' } }).ok, 'no days');
  assert.ok(!SC.checkRule({ id: 'x', label: 'X', days: 'every', start: '09:00', end: '10:00', values: { theme: 'dark' }, extra: 1 }).ok, 'unknown field');
});

test('overlaps: higher priority wins per setting, then the rule further down the list', () => {
  const a = rule({ id: 'a', values: { theme: 'light', lang: 'en' } });
  const b = rule({ id: 'b', values: { theme: 'dark' } });
  const c = rule({ id: 'c', priority: -5, values: { theme: 'light', funny: 2 } });
  const e = SC.effective([a, b, c], D(2026, 3, 2, 12));
  assert.deepStrictEqual(e.values, { theme: 'dark', lang: 'en', funny: 2 });
  assert.deepStrictEqual(e.by, { theme: 'b', lang: 'a', funny: 'c' });
  const top = rule({ id: 'top', priority: 10, values: { theme: 'light' } });
  assert.strictEqual(SC.effective([top, a, b], D(2026, 3, 2, 12)).values.theme, 'light', 'priority beats order');
  assert.deepStrictEqual(SC.effective([a, b], D(2026, 3, 2, 20)).values, {}, 'no rule matches: base settings stay');
});

test('next change and countdown', () => {
  const r = rule({ start: '09:00', end: '17:00' });
  const n = SC.nextChange([r], D(2026, 3, 2, 12));
  assert.strictEqual(n.at.getTime(), D(2026, 3, 2, 17).getTime());
  assert.deepStrictEqual(n.values, {});
  const n2 = SC.nextChange([r], D(2026, 3, 2, 18));
  assert.strictEqual(n2.at.getTime(), D(2026, 3, 3, 9).getTime());
  assert.strictEqual(SC.nextChange([], D(2026, 3, 2, 12)), null);
  const bounded = rule({ to: '2026-03-02' });
  assert.strictEqual(SC.nextChange([bounded], D(2026, 3, 2, 18)), null, 'nothing left after the last date');
  assert.strictEqual(SC.countdown(3723000), '01:02:03');
  assert.strictEqual(SC.countdown(90000000), '1d 01:00');
  assert.strictEqual(SC.countdown(-1), '--:--:--');
});

test('manual override and resume: an overlay keeps the base values recoverable', () => {
  const prefs = { theme: 'dark', lang: 'en', adhd: { focus: false } };
  const mem = { base: {}, applied: {} };
  let r = SC.applyOverlay(prefs, mem, { theme: 'light', focus: true });
  assert.deepStrictEqual(r.changed.sort(), ['focus', 'theme']);
  assert.strictEqual(prefs.theme, 'light');
  assert.strictEqual(prefs.adhd.focus, true);
  // What is saved is the person's own setting, not the scheduled one.
  const saved = SC.persistable(prefs, mem);
  assert.strictEqual(saved.theme, 'dark');
  assert.strictEqual(saved.adhd.focus, false);
  assert.strictEqual(prefs.theme, 'light', 'persistable does not change the live prefs');
  // A hand change while the overlay holds a value becomes the person's own.
  prefs.theme = 'dark';
  assert.deepStrictEqual(SC.captureManual(prefs, mem), ['theme']);
  const override = { all: null, keys: ['theme'] };
  assert.ok(SC.paused(override, 'theme', 0));
  assert.ok(!SC.paused(override, 'focus', 0));
  assert.ok(SC.overrideActive(override, 0));
  r = SC.applyOverlay(prefs, mem, { theme: 'light', focus: true }, { paused: (k) => SC.paused(override, k, 0) });
  assert.strictEqual(prefs.theme, 'dark', 'an overridden key keeps the manual value');
  assert.strictEqual(r.skipped.theme, 'paused');
  // Resume: the override is cleared and the schedule takes the key again.
  const resumed = { all: null, keys: [] };
  assert.ok(!SC.overrideActive(resumed, 0));
  SC.applyOverlay(prefs, mem, { theme: 'light', focus: true }, { paused: (k) => SC.paused(resumed, k, 0) });
  assert.strictEqual(prefs.theme, 'light');
  // When a key leaves the overlay its base value comes back.
  SC.applyOverlay(prefs, mem, {});
  assert.strictEqual(prefs.theme, 'dark');
  assert.strictEqual(prefs.adhd.focus, false);
  assert.deepStrictEqual(mem, { base: {}, applied: {} });
  // Pause everything until a time.
  const all = { all: { until: 1000 }, keys: [] };
  assert.ok(SC.paused(all, 'lang', 999));
  assert.ok(!SC.paused(all, 'lang', 1000));
});

test('a locked setting is never changed by the overlay and its value is adopted', () => {
  const prefs = { theme: 'dark' };
  const mem = { base: {}, applied: {} };
  SC.applyOverlay(prefs, mem, { theme: 'light' });
  assert.strictEqual(prefs.theme, 'light');
  // Locked while the overlay held it: the current value is kept and becomes the base.
  const r = SC.applyOverlay(prefs, mem, { theme: 'dark' }, { locked: (k) => k === 'theme' });
  assert.strictEqual(prefs.theme, 'light');
  assert.strictEqual(r.skipped.theme, 'locked');
  assert.deepStrictEqual(mem.applied, {});
  assert.strictEqual(SC.persistable(prefs, mem).theme, 'light');
});

test('source values sit under rule values', () => {
  const l = SC.layers({ theme: 'dark', lang: 'yue' }, { values: { theme: 'light' }, by: { theme: 'r9' } });
  assert.deepStrictEqual(l.values, { theme: 'light', lang: 'yue' });
  assert.deepStrictEqual(l.from, { theme: 'rule:r9', lang: 'source' });
});

test('settings source files are validated strictly', () => {
  const good = { app: 'material-aws-nuke', kind: 'settings-source', version: 1, settings: { theme: 'light', accent: '#00e5ff', fontSize: 18 }, note: 'Team look' };
  const r = SC.parseSource(JSON.stringify(good));
  assert.ok(r.ok);
  assert.deepStrictEqual(r.values, { theme: 'light', accent: '#00E5FF', fontSize: 18 });
  assert.strictEqual(r.note, 'Team look');
  // Any problem rejects the whole file.
  for (const bad of [
    Object.assign({}, good, { settings: { theme: 'light', accent: 'red' } }),
    Object.assign({}, good, { settings: { theme: 'light', launchCode: '123456' } }),
    Object.assign({}, good, { settings: { fontSize: 40 } }),
    Object.assign({}, good, { settings: {} }),
    Object.assign({}, good, { extra: true }),
    Object.assign({}, good, { note: 'x'.repeat(201) }),
  ]) { const x = SC.checkSource(bad); assert.ok(!x.ok, JSON.stringify(bad)); assert.deepStrictEqual(x.values, {}); }
  // A file that does not say what it is gets no further checks, so none of its keys are echoed.
  const other = SC.checkSource({ secretName: 1, version: 1 });
  assert.ok(!other.ok);
  assert.ok(!other.errors.join(' ').includes('secretName'));
  assert.ok(!SC.parseSource('{not json').ok);
  assert.ok(!SC.parseSource(' '.repeat(SC.MAX_SOURCE_BYTES + 1)).ok);
  assert.ok(!SC.parseSource('[1]').ok);
});

test('stored schedules migrate; imports are all or nothing', () => {
  const v0 = { rules: [{ id: 'old', label: 'Old', days: 'all', start: '08:00', end: '09:00', values: { lang: 'both' } }] };
  const m = SC.migrate(v0, true);
  assert.deepStrictEqual(m.errors, []);
  assert.strictEqual(m.schedule.rules[0].days, 'every');
  assert.strictEqual(m.schedule.rules[0].priority, 0);
  assert.ok(SC.migrate({ version: 9, rules: [] }, false).errors.length, 'unknown version');
  const mixed = { version: 1, rules: [v0.rules[0], { id: 'bad', label: 'Bad', days: 'every', start: 'x', end: '09:00', values: { lang: 'en' } }] };
  mixed.rules[0] = Object.assign({}, mixed.rules[0], { days: 'every' });
  assert.strictEqual(SC.migrate(mixed, true).schedule, null, 'strict import rejects the whole file');
  const loose = SC.migrate(mixed, false);
  assert.strictEqual(loose.schedule.rules.length, 1, 'stored state keeps the good rules');
  assert.ok(loose.errors.length);
  const dup = { version: 1, rules: [mixed.rules[0], mixed.rules[0]] };
  assert.strictEqual(SC.migrate(dup, true).schedule, null, 'duplicate ids');
});

test('quick add pointers write the same value as their Settings row', () => {
  const appSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'ui', 'app.js'), 'utf8');
  const routes = new Set([...appSrc.matchAll(/\['([a-z]+)', '[a-z]+', '[^']+'\]/g)].map((m) => m[1]));
  const ids = new Set();
  for (const l of QA.LINKS) {
    assert.ok(!ids.has(l.id), `duplicate ${l.id}`); ids.add(l.id);
    assert.ok(Array.isArray(l.at) && l.at.length, `${l.id}: where it appears`);
    if (l.kind === 'seg' || l.kind === 'toggle') {
      assert.ok(SETTINGS[l.target], `${l.id}: ${l.target} is a Settings row`);
      assert.strictEqual(SETTINGS[l.target].prefKey, l.prefKey, `${l.id}: same stored value as the row`);
    }
    if (l.kind === 'launchCode') assert.ok(SETTINGS[l.target], `${l.id}: ${l.target} is a Settings row`);
    if (l.kind === 'route') assert.ok(routes.has(l.target), `${l.id}: ${l.target} is a screen`);
    if (l.kind === 'group') assert.ok(['schedule', 'locks'].includes(l.target), `${l.id}: ${l.target} is a Settings group`);
  }
});

async function boot() {
  const dir = tmp();
  const app = createServer({ mode: 'desktop', dataDir: path.join(dir, 'data'), awsBin: FAKE_AWS, awsNukeBin: FAKE_NUKE, env: {} });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const post = async (body) => {
    const res = await fetch(`${base}/api/settings-source`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-app-token': app.appToken }, body: JSON.stringify(body) });
    return res.json();
  };
  return { dir, post, close: () => new Promise((r) => app.server.close(r)) };
}

test('the settings-source route reads only a chosen, valid, small .json file', async () => {
  const s = await boot();
  try {
    const good = path.join(s.dir, 'look.json');
    fs.writeFileSync(good, JSON.stringify({ app: 'material-aws-nuke', kind: 'settings-source', version: 1, settings: { lang: 'both', reduceMotion: true } }));
    const r = await s.post({ path: good });
    assert.strictEqual(r.ok, true);
    assert.deepStrictEqual(r.values, { lang: 'both', reduceMotion: true });
    assert.ok(r.mtime > 0);
    assert.strictEqual((await s.post({ path: 'look.json' })).ok, false, 'relative paths are refused');
    const txt = path.join(s.dir, 'look.txt'); fs.writeFileSync(txt, '{}');
    assert.strictEqual((await s.post({ path: txt })).ok, false, 'only .json files');
    assert.strictEqual((await s.post({ path: path.join(s.dir, 'missing.json') })).ok, false);
    const big = path.join(s.dir, 'big.json'); fs.writeFileSync(big, ' '.repeat(SC.MAX_SOURCE_BYTES + 10));
    assert.match((await s.post({ path: big })).errors[0], /larger/);
    const secret = path.join(s.dir, 'other.json'); fs.writeFileSync(secret, JSON.stringify({ token: 'abc-not-real' }));
    const r2 = await s.post({ path: secret });
    assert.strictEqual(r2.ok, false);
    assert.ok(!JSON.stringify(r2).includes('abc-not-real'), 'the file text never comes back');
    const dirAsJson = path.join(s.dir, 'folder.json'); fs.mkdirSync(dirAsJson);
    assert.strictEqual((await s.post({ path: dirAsJson })).ok, false, 'a folder is not a file');
  } finally { await s.close(); }
});
