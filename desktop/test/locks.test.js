'use strict';
// Toy locks (pure logic) and the keyboard shortcut registry used by menus and the palette.
const test = require('node:test');
const assert = require('node:assert');
const { webcrypto } = require('crypto');
const LC = require('../src/ui/locks-core.js');
const K = require('../src/ui/keys.js');
const SC = require('../src/ui/schedule-core.js');

test('locks are validated and keep no credential', () => {
  const m = LC.makeLock('pref', 'theme', { label: 'Theme', value: 'dark', policy: 'pin', now: 1 });
  assert.ok(m.ok, (m.errors || []).join(' '));
  assert.strictEqual(m.lock.id, LC.idFor('pref', 'theme'));
  assert.deepStrictEqual(Object.keys(m.lock).sort(), ['createdAt', 'id', 'kind', 'label', 'policy', 'target', 'value']);
  assert.ok(LC.makeLock('tab', 'fullnuke', { label: 'Full nuke tab' }).ok);
  assert.ok(LC.makeLock('element', 'header.top > h1', { route: null }).ok);
  assert.ok(!LC.makeLock('pref', 'launchCode', { value: '1' }).ok, 'only known settings can be locked');
  assert.ok(!LC.makeLock('tab', 'Not A Route').ok);
  assert.ok(!LC.makeLock('pref', 'theme', { policy: 'face' }).ok);
  assert.ok(LC.checkLock(Object.assign({}, m.lock, { pin: '1234' })).length, 'a credential field is refused');
  assert.ok(LC.checkLock(Object.assign({}, m.lock, { id: 'pref-forged' })).length, 'the id must match the target');
  const loaded = LC.load({ version: LC.VERSION, locks: [m.lock, m.lock, { kind: 'pref', target: 'nope' }] });
  assert.strictEqual(loaded.locks.length, 1, 'duplicates and bad entries are dropped');
  assert.deepStrictEqual(LC.load({ version: 99, locks: [m.lock] }).locks, []);
  // Every lockable setting that a schedule can set uses the same preference path.
  for (const [k, f] of Object.entries(SC.FIELDS)) assert.strictEqual(LC.PREFS[k] && LC.PREFS[k].path, f.path, k);
  for (const k of Object.values(LC.ROW_TO_PREF)) assert.ok(LC.PREFS[k], k);
});

test('a locked value refuses every change until it is unlocked', () => {
  const lock = LC.makeLock('pref', 'focus', { label: 'Focus mode', value: true }).lock;
  const tab = LC.makeLock('tab', 'fullnuke', { label: 'Full nuke' }).lock;
  const locks = [lock, tab];
  const prefs = { adhd: { focus: false }, theme: 'light' };
  assert.deepStrictEqual(LC.guardPrefs(prefs, locks, {}, 0), ['Focus mode']);
  assert.strictEqual(prefs.adhd.focus, true, 'reverted to the locked value');
  assert.deepStrictEqual(LC.guardPrefs(prefs, locks, {}, 0), [], 'nothing to revert the second time');
  assert.ok(LC.prefLocked(locks, 'focus', {}, 0));
  assert.ok(!LC.prefLocked(locks, 'theme', {}, 0));
  assert.ok(LC.tabLocked(locks, 'fullnuke', {}, 0));
  assert.ok(!LC.tabLocked(locks, 'run', {}, 0));
  // Unlocked for five minutes: changes go through, then it locks again.
  const open = { [lock.id]: 300000 };
  prefs.adhd.focus = false;
  assert.deepStrictEqual(LC.guardPrefs(prefs, locks, open, 1000), []);
  assert.strictEqual(prefs.adhd.focus, false);
  assert.ok(!LC.prefLocked(locks, 'focus', open, 1000));
  assert.ok(LC.prefLocked(locks, 'focus', open, 300000));
  assert.deepStrictEqual(LC.expired(open, 300000), [lock.id]);
  assert.ok(LC.isOpen({ [lock.id]: 0 }, lock.id, 9e15), '0 means until the app closes');
  // A lock on an unset value keeps it unset.
  const unset = LC.makeLock('pref', 'lookSeed', { label: 'Seed colour', value: null }).lock;
  const p2 = { lookSeed: '#FF3D00' };
  LC.guardPrefs(p2, [unset], {}, 0);
  assert.ok(!('lookSeed' in p2));
  // Schedules skip a locked key (see schedule.test.js); here the same check, through the lock list.
  const mem = { base: {}, applied: {} };
  const p3 = { adhd: { focus: true } };
  const r = SC.applyOverlay(p3, mem, { focus: false }, { locked: (k) => LC.prefLocked(locks, k, {}, 0) });
  assert.strictEqual(p3.adhd.focus, true);
  assert.strictEqual(r.skipped.focus, 'locked');
});

test('wrong answers pause unlocking, doubling up to fifteen minutes', () => {
  let s;
  let r;
  for (let i = 0; i < 4; i++) { r = LC.attempt(s, false, 0); s = r.state; assert.strictEqual(r.waitMs, 0); }
  r = LC.attempt(s, false, 0); s = r.state;
  assert.strictEqual(r.waitMs, 30000);
  assert.ok(!LC.canTry(s, 29999));
  assert.strictEqual(LC.attempt(s, true, 1000).allowed, false, 'no answer is checked during the pause');
  assert.ok(LC.canTry(s, 30000));
  for (let i = 0; i < 5; i++) { r = LC.attempt(s, false, 30000); s = r.state; }
  assert.strictEqual(r.waitMs, 60000);
  for (let round = 0; round < 10; round++) for (let i = 0; i < 5; i++) { const t = s.waitUntil; r = LC.attempt(s, false, t); s = r.state; }
  assert.strictEqual(r.waitMs, 15 * 60000, 'never more than fifteen minutes');
  assert.deepStrictEqual(LC.attempt(s, true, s.waitUntil).state, { wrong: 0, waitUntil: 0, rounds: 0 });
});

test('PINs and passwords are checked and stored only as salted hashes', async () => {
  assert.strictEqual(LC.checkPin('1234'), null);
  assert.ok(LC.checkPin('123'));
  assert.ok(LC.checkPin('12a4'));
  assert.ok(LC.checkPin('123456789'));
  assert.strictEqual(LC.checkPassword('correct horse'), null);
  assert.ok(LC.checkPassword('short'));
  const digest = (d) => webcrypto.subtle.digest('SHA-256', d);
  const a = await LC.hashSecret('2468', 'salt-a', digest);
  const b = await LC.hashSecret('2468', 'salt-b', digest);
  assert.match(a, /^[0-9a-f]{64}$/);
  assert.notStrictEqual(a, b, 'the salt changes the hash');
  assert.ok(!a.includes('2468'));
  assert.ok(LC.constantEqual(a, await LC.hashSecret('2468', 'salt-a', digest)));
  assert.ok(!LC.constantEqual(a, b));
  assert.ok(!LC.constantEqual(a, a.slice(1)));
});

test('shortcuts are shown in each platform\'s notation', () => {
  assert.strictEqual(K.format('Mod+Shift+F', 'windows'), 'Ctrl+Shift+F');
  assert.strictEqual(K.format('Mod+Shift+F', 'linux'), 'Ctrl+Shift+F');
  assert.strictEqual(K.format('Mod+Shift+F', 'mac'), '⇧⌘F');
  assert.strictEqual(K.format('Ctrl+Alt+W', 'mac'), '⌃⌥W');
  assert.strictEqual(K.format('Ctrl+Shift+Tab', 'windows'), 'Ctrl+Shift+Tab');
  assert.strictEqual(K.format('Ctrl+Shift+Tab', 'mac'), '⌃⇧⇥');
  assert.strictEqual(K.format('Shift+F10', 'linux'), 'Shift+F10');
  assert.strictEqual(K.format('Meta+K', 'windows'), 'Win+K');
  assert.strictEqual(K.format('Meta+K', 'linux'), 'Super+K');
  assert.strictEqual(K.format('Escape', 'windows'), 'Esc');
  assert.strictEqual(K.format('Menu', 'windows'), 'Menu');
  assert.strictEqual(K.aria('Mod+Shift+F', 'windows'), 'Control+Shift+F');
  assert.strictEqual(K.aria('Mod+Shift+F', 'mac'), 'Shift+Meta+F');
  assert.throws(() => K.parse('Hyper+F'));
  assert.throws(() => K.parse('Ctrl++'));
  assert.strictEqual(K.detectPlatform({ platform: 'MacIntel' }), 'mac');
  assert.strictEqual(K.detectPlatform({ userAgent: 'Mozilla/5.0 (Windows NT 10.0)' }), 'windows');
  assert.strictEqual(K.detectPlatform({ platform: 'Linux x86_64' }), 'linux');
  assert.strictEqual(K.detectPlatform(undefined), 'linux');
});

test('key events match the platform\'s modifier', () => {
  const ev = (key, m = {}) => Object.assign({ key, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false }, m);
  assert.ok(K.matches('Mod+Shift+F', ev('F', { ctrlKey: true, shiftKey: true }), 'windows'));
  assert.ok(!K.matches('Mod+Shift+F', ev('F', { metaKey: true, shiftKey: true }), 'windows'));
  assert.ok(K.matches('Mod+Shift+F', ev('F', { metaKey: true, shiftKey: true }), 'mac'));
  assert.ok(K.matches('Mod+Shift+F', ev('F', { ctrlKey: true, shiftKey: true }), 'mac'), 'Control also works on a Mac');
  assert.ok(!K.matches('Mod+Shift+F', ev('F', { ctrlKey: true }), 'windows'), 'Shift is required');
  assert.ok(!K.matches('Mod+F', ev('f', { ctrlKey: true, altKey: true }), 'windows'), 'extra modifiers do not match');
  assert.ok(K.matches('Mod+F', ev('f', { ctrlKey: true }), 'linux'), 'letters ignore case');
  assert.ok(K.matches('Ctrl+Shift+Tab', ev('Tab', { ctrlKey: true, shiftKey: true }), 'mac'));
  assert.ok(K.matches('F1', ev('F1'), 'windows'));
  assert.ok(K.matches('Shift+F10', ev('F10', { shiftKey: true }), 'windows'));
});

test('the registry refuses clashes and dispatches only what applies', () => {
  const R = K.createRegistry('windows');
  const ran = [];
  R.bind({ id: 'palette', combo: 'Mod+Shift+F', label: 'Command palette', run: () => ran.push('palette') });
  assert.throws(() => R.bind({ id: 'other', combo: 'mod+shift+f', run() {} }), /already used/);
  R.bind({ id: 'copyRow', combo: 'Mod+C', label: 'Copy row', when: (e) => e.rowSelected, run: () => ran.push('copy') });
  R.bind({ id: 'editLook', combo: 'Ctrl+Shift+E', label: 'Edit appearance', owner: 'look.js' });
  let prevented = 0;
  const ev = (key, m = {}) => Object.assign({ key, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, preventDefault: () => { prevented++; } }, m);
  assert.ok(R.dispatch(ev('F', { ctrlKey: true, shiftKey: true })));
  assert.strictEqual(prevented, 1);
  assert.ok(!R.dispatch(ev('c', { ctrlKey: true })), 'when() says no: the normal copy is left alone');
  assert.strictEqual(prevented, 1);
  assert.ok(R.dispatch(ev('c', { ctrlKey: true, rowSelected: true })));
  assert.ok(!R.dispatch(ev('E', { ctrlKey: true, shiftKey: true })), 'a display-only binding is handled by its owner');
  assert.deepStrictEqual(ran, ['palette', 'copy']);
  // Menus and the palette read the same bindings.
  assert.strictEqual(R.label('palette'), 'Ctrl+Shift+F');
  assert.strictEqual(R.label('editLook'), 'Ctrl+Shift+E');
  assert.strictEqual(R.aria('copyRow'), 'Control+C');
  assert.strictEqual(R.label('Shift+F10'), 'Shift+F10', 'a combo can be shown without a binding');
  assert.strictEqual(R.label(null), '');
  assert.deepStrictEqual(R.list().map((b) => b.id), ['palette', 'copyRow', 'editLook']);
  R.unbind('copyRow');
  assert.ok(!R.has('copyRow'));
  assert.strictEqual(K.createRegistry('mac').label('Mod+Shift+L'), '⇧⌘L');
});
