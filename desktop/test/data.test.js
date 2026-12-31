'use strict';
// Pure data-tool logic: export encoders, secret stripping, the ZIP writer, results import,
// the bulk selection model and the chart maths.
const test = require('node:test');
const assert = require('node:assert');
const X = require('../src/ui/exportfmt');

const ITEMS = [
  { region: 'us-east-1', type: 'EC2Instance', id: 'i-0abc', state: 'removed', props: { 'tag:Name': 'web, "one"', LaunchTime: '2026-12-01' } },
  { region: 'eu-west-1', type: 'S3Bucket', id: 'logs\tbucket', state: 'failed', reason: 'line one\nline two', props: { KeyName: 'should-go', Count: 3 } },
];
const OPTS = { exported: '2026-12-15T10:00:00.000Z', title: 'Test export' };

test('CSV quotes commas, quotes, line breaks and edge spaces, and flattens nested objects', () => {
  const out = X.csv([{ a: 'plain', b: 'x,y', c: 'say "hi"', d: 'two\nlines', e: ' pad', n: { deep: { v: 1 } } }], { eol: '\n' });
  const [head, row] = out.trimEnd().split('\n').reduce((acc, l) => { if (acc.length < 1) acc.push(l); else acc[1] = acc[1] ? acc[1] + '\n' + l : l; return acc; }, []);
  assert.strictEqual(head, 'a,b,c,d,e,n.deep.v');
  assert.strictEqual(row, 'plain,"x,y","say ""hi""","two\nlines"," pad",1');
});

test('CSV guards spreadsheet formulas unless turned off, and uses CRLF by default', () => {
  const guarded = X.csv([{ f: '=SUM(A1:A2)', g: '-1', h: '@cmd' }]);
  assert.ok(guarded.endsWith('\r\n'));
  assert.strictEqual(guarded.split('\r\n')[1], "'=SUM(A1:A2),'-1,'@cmd");
  const raw = X.csv([{ f: '=SUM(A1:A2)' }], { guardFormulas: false, eol: '\n' });
  assert.strictEqual(raw.split('\n')[1], '=SUM(A1:A2)');
});

test('TSV escapes tabs, line breaks and backslashes', () => {
  const out = X.tsv([{ a: 'one\ttwo', b: 'x\ny\rz', c: 'back\\slash' }]);
  assert.strictEqual(out, 'a\tb\tc\none\\ttwo\tx\\ny\\rz\tback\\\\slash\n');
  assert.strictEqual(X.tsv([{ a: 1 }], { eol: '\r\n' }), 'a\r\n1\r\n');
});

test('YAML writes nested objects and lists, and quotes strings a reader would retype', () => {
  const out = X.yaml([{ name: 'web', props: { 'tag:env': 'dev', list: [1, { a: 'b' }], empty: {}, none: [] }, flag: true, n: null }], OPTS);
  assert.ok(out.startsWith('# schema: material-aws-nuke.export\n# schemaVersion: 1\n'));
  assert.ok(out.includes('- name: web\n  props:\n    tag:env: dev\n    list:\n      - 1\n      - a: b\n    empty: {}\n    none: []\n  flag: true\n  "n": null\n'), 'the key n is quoted because YAML 1.1 reads it as false');
  const specials = { s1: 'yes', s2: 'No', s3: '123', s4: '1.5e3', s5: '2026-12-15', s6: 'a: b', s7: '#comment', s8: '', s9: '- dash', s10: 'null', s11: ' lead', s12: 'tab\there', s13: '0x1F', s14: 'ok text', s15: 'say "x"' };
  const y = X.yaml([specials]);
  const val = (k) => new RegExp(`^  ${k}: (.*)$`, 'm').exec(y.replace(/^- /m, '  '))[1];
  assert.strictEqual(val('s1'), '"yes"');
  assert.strictEqual(val('s2'), '"No"');
  assert.strictEqual(val('s3'), '"123"');
  assert.strictEqual(val('s4'), '"1.5e3"');
  assert.strictEqual(val('s5'), '"2026-12-15"');
  assert.strictEqual(val('s6'), '"a: b"');
  assert.strictEqual(val('s7'), '"#comment"');
  assert.strictEqual(val('s8'), '""');
  assert.strictEqual(val('s9'), '"- dash"');
  assert.strictEqual(val('s10'), '"null"');
  assert.strictEqual(val('s11'), '" lead"');
  assert.strictEqual(val('s12'), '"tab\\there"');
  assert.strictEqual(val('s13'), '"0x1F"');
  assert.strictEqual(val('s14'), 'ok text');
  assert.strictEqual(val('s15'), 'say "x"');
  assert.ok(X.yaml([]).trimEnd().endsWith('[]'));
});

test('XML escapes markup, keeps types and drops characters XML cannot hold', () => {
  const out = X.xml([{ a: '<b>&"\'', n: 5, ok: false, z: null, bad: 'x\u0001y', list: ['p'] }], OPTS);
  assert.ok(out.startsWith('<?xml version="1.0" encoding="UTF-8"?>\n'));
  assert.ok(out.includes('<records schema="material-aws-nuke.export" schemaVersion="1" exported="2026-12-15T10:00:00.000Z" count="1">'));
  assert.ok(out.includes('<value name="a" type="string">&lt;b&gt;&amp;&quot;&apos;</value>'));
  assert.ok(out.includes('<value name="n" type="number">5</value>'));
  assert.ok(out.includes('<value name="ok" type="boolean">false</value>'));
  assert.ok(out.includes('<value name="z" type="null"></value>'));
  assert.ok(out.includes('<value name="bad" type="string">xy</value>'));
  assert.ok(out.includes('<list name="list">'));
  assert.ok(!/[\u0001]/.test(out));
});

test('Markdown tables escape pipes and line breaks', () => {
  const out = X.markdown([{ a: 'x|y', b: 'one\ntwo', c: 'back\\' }], OPTS);
  assert.ok(out.includes('| a | b | c |\n| --- | --- | --- |\n| x\\|y | one<br>two | back\\\\ |\n'));
  assert.ok(out.startsWith('<!-- schema: material-aws-nuke.export'));
});

test('HTML tables escape every cell and carry the schema in meta tags', () => {
  const out = X.html([{ a: '<script>alert(1)</script>', b: "it's" }], OPTS);
  assert.ok(out.includes('<td>&lt;script&gt;alert(1)&lt;/script&gt;</td>'));
  assert.ok(out.includes('<td>it&#39;s</td>'));
  assert.ok(out.includes('<meta name="schema-version" content="1">'));
  assert.ok(!out.includes('<script>'));
});

test('JSON, NDJSON and text keep the records and honour the line ending', () => {
  const j = JSON.parse(X.json(ITEMS, OPTS));
  assert.strictEqual(j.schemaVersion, 1);
  assert.strictEqual(j.count, 2);
  assert.deepStrictEqual(j.records, ITEMS);
  const crlf = X.json(ITEMS, Object.assign({ eol: '\r\n' }, OPTS));
  assert.ok(crlf.includes('\r\n') && !/[^\r]\n/.test(crlf));
  const nd = X.ndjson(ITEMS).trimEnd().split('\n').map((l) => JSON.parse(l));
  assert.deepStrictEqual(nd, ITEMS);
  const txt = X.text(ITEMS, OPTS);
  assert.ok(txt.includes('Record 2\n  region: eu-west-1'));
  assert.ok(txt.includes('reason: line one ⏎ line two'));
  for (const f of Object.keys(X.FORMATS)) assert.ok(typeof X.encode(f, ITEMS, OPTS) === 'string' && X.FORMATS[f].note.length > 20, f);
  assert.throws(() => X.encode('7z', ITEMS));
});

test('Secret-like fields are stripped at any depth and access key ids are blanked', () => {
  const recs = [{ id: 'a', password: 'p', props: { KeyName: 'k', 'tag:keep': 'true', nested: [{ SessionToken: 's', fine: 1 }] }, owner: 'AKIAIOSFODNN7EXAMPLE', apiToken: 't', Credentials: {} }];
  const r = X.stripSecrets(recs);
  assert.deepStrictEqual(r.records, [{ id: 'a', props: { 'tag:keep': 'true', nested: [{ fine: 1 }] }, owner: '[removed: looked like an access key id]' }]);
  assert.deepStrictEqual(r.removed, ['Credentials', 'apiToken', 'password', 'props.KeyName', 'props.nested.*.SessionToken']);
  assert.strictEqual(r.redactedValues, 1);
  assert.strictEqual(recs[0].password, 'p', 'the input is not changed');
  for (const n of ['key', 'secret', 'token', 'password', 'credential', 'session', 'AccessKeyId', 'client_secret']) assert.ok(X.isSecretName(n), n);
  for (const n of ['region', 'type', 'id', 'state', 'tag:keep', 'props']) assert.ok(!X.isSecretName(n), n);
});

test('CRC-32 matches the known vector', () => {
  // The classic English pangram test vector, given as UTF-8 bytes.
  const pangram = new Uint8Array(Buffer.from('54686520717569636b2062726f776e20666f78206a756d7073206f76657220746865206c617a7920646f67', 'hex'));
  assert.strictEqual(pangram.length, 43);
  assert.strictEqual(X.crc32(pangram), 0x414FA339);
  assert.strictEqual(X.crc32(''), 0);
  assert.strictEqual(X.crc32('123456789'), 0xCBF43926);
});

test('The ZIP writer produces a store-only archive whose headers read back', () => {
  const files = [{ name: 'export/manifest.json', data: '{"a":1}\n' }, { name: 'export/data.csv', data: 'a,b\r\n1,2\r\n' }, { name: 'export/naïve.txt', data: X.utf8('héllo') }];
  const zip = X.zip(files, new Date(2026, 11, 15, 10, 30, 20));
  const buf = Buffer.from(zip);
  assert.strictEqual(buf.readUInt32LE(0), 0x04034b50);
  // Walk the local headers by hand.
  let p = 0; const seen = [];
  while (buf.readUInt32LE(p) === 0x04034b50) {
    assert.strictEqual(buf.readUInt16LE(p + 8), 0, 'stored, no compression');
    assert.strictEqual(buf.readUInt16LE(p + 6) & 0x0800, 0x0800, 'UTF-8 names');
    const size = buf.readUInt32LE(p + 18); const nlen = buf.readUInt16LE(p + 26);
    assert.strictEqual(size, buf.readUInt32LE(p + 22));
    const name = buf.slice(p + 30, p + 30 + nlen).toString('utf8');
    const data = buf.slice(p + 30 + nlen, p + 30 + nlen + size);
    assert.strictEqual(buf.readUInt32LE(p + 14), X.crc32(data));
    seen.push([name, data.toString('utf8')]);
    p += 30 + nlen + size;
  }
  assert.deepStrictEqual(seen, [['export/manifest.json', '{"a":1}\n'], ['export/data.csv', 'a,b\r\n1,2\r\n'], ['export/naïve.txt', 'héllo']]);
  assert.strictEqual(buf.readUInt32LE(p), 0x02014b50, 'central directory follows the data');
  const back = X.unzip(zip);
  assert.deepStrictEqual(back.map((e) => [e.name, e.localName === e.name, e.crcOk, e.method]), files.map((f) => [f.name, true, true, 0]));
  const end = buf.length - 22;
  assert.strictEqual(buf.readUInt32LE(end), 0x06054b50);
  assert.strictEqual(buf.readUInt16LE(end + 10), 3);
  // Dates are stored as DOS date and time.
  const dosDate = buf.readUInt16LE(12);
  assert.deepStrictEqual([(dosDate >> 9) + 1980, (dosDate >> 5) & 15, dosDate & 31], [2026, 12, 15]);
});

test('ZIP paths are made relative and safe, and duplicates are refused', () => {
  assert.strictEqual(X.safeZipPath('/etc/../x/./y.txt'), 'etc/x/y.txt');
  assert.strictEqual(X.safeZipPath('..\\..\\win\\a:b.txt'), 'win/a_b.txt');
  assert.throws(() => X.safeZipPath('../..'));
  assert.throws(() => X.zip([{ name: 'a', data: '1' }, { name: '/a', data: '2' }]), /both called a/);
  assert.throws(() => X.unzip(new Uint8Array([1, 2, 3])), /Not a ZIP/);
});

test('A JSON results export can be imported back, and bad files apply nothing', () => {
  const doc = X.resultsDocument(ITEMS, { kind: 'dry', accountId: '111122223333' }, OPTS);
  const r = X.importResults(doc);
  assert.ok(r.ok, JSON.stringify(r.errors));
  assert.strictEqual(r.items.length, 2);
  assert.strictEqual(r.meta.accountId, '111122223333');
  assert.strictEqual(r.items[1].props.KeyName, undefined, 'secrets never reach the file');
  assert.strictEqual(X.importResults('﻿' + doc).ok, true, 'a byte order mark is tolerated');
  const bad = (mut) => { const d = JSON.parse(doc); mut(d); return X.importResults(JSON.stringify(d)); };
  assert.match(bad((d) => { d.schema = 'other'; }).errors[0], /schema/);
  assert.match(bad((d) => { d.schemaVersion = 2; }).errors[0], /version 2/);
  assert.match(bad((d) => { delete d.records; }).errors.join(' '), /records list is missing/);
  assert.match(bad((d) => { d.records[1].id = ''; }).errors.join(' '), /Record 2 has no id/);
  assert.match(bad((d) => { d.count = 9; }).errors.join(' '), /cut short/);
  assert.match(bad((d) => { d.records[0].props = []; }).errors.join(' '), /props/);
  assert.strictEqual(bad((d) => { d.records[1].id = ''; }).items, undefined, 'no partial apply');
  assert.match(X.importResults('not json').errors[0], /not valid JSON/);
  assert.match(X.importResults('[1,2]').errors[0], /one JSON object/);
});

test('Selection: toggle, shift ranges, keyboard extend, select all, invert and honest counts', () => {
  const order = ['a', 'b', 'c', 'd', 'e', 'f'];
  const s = new X.Selection();
  s.toggle('b');
  s.range(order, 'e');
  assert.deepStrictEqual(s.keys().sort(), ['b', 'c', 'd', 'e']);
  s.toggle('c');
  assert.ok(!s.has('c'));
  s.range(order, 'a');
  assert.deepStrictEqual(s.keys().sort(), ['a', 'b', 'c', 'd', 'e'], 'range from the new anchor c back to a, additive');
  s.clear();
  assert.strictEqual(s.size, 0);
  s.toggle('c');
  assert.strictEqual(s.extend(order, 1), 'd');
  assert.strictEqual(s.extend(order, 1), 'e');
  assert.deepStrictEqual(s.keys().sort(), ['c', 'd', 'e']);
  assert.strictEqual(s.extend(order, 5), 'f', 'clamped at the end');
  s.clear(); s.selectAll(['a', 'b']); s.invert(['a', 'b', 'c']);
  assert.deepStrictEqual(s.keys(), ['c']);
  s.selectAll(['x', 'y']);
  const c = s.counts(['a', 'b', 'c'], ['a', 'b', 'c', 'x']);
  assert.deepStrictEqual(c, { selected: 3, visibleSelected: 1, visible: 3, matchingSelected: 2, matching: 4, hidden: 1 });
  s.retain(['c']);
  assert.deepStrictEqual(s.keys(), ['c']);
  const fresh = new X.Selection();
  fresh.range(order, 'd');
  assert.deepStrictEqual(fresh.keys(), ['d'], 'shift-click with no anchor selects just that item');
});

test('Chart maths: nice ranges, summaries, nearest points and a settling spring', () => {
  assert.deepStrictEqual(X.niceRange([]), { min: 0, max: 1, step: 0.25 });
  const r = X.niceRange([3, 17, 42]);
  assert.ok(r.min === 0 && r.max >= 42 && r.step > 0);
  const flat = X.niceRange([5, 5]);
  assert.ok(flat.min <= 5 && flat.max > 5);
  const neg = X.niceRange([-12, -3]);
  assert.ok(neg.min <= -12 && neg.max >= -3);
  const pts = [{ t: 1, v: 0 }, { t: 2, v: 4 }, { t: 3, v: 9 }];
  assert.deepStrictEqual(X.summarize(pts), { latest: 9, min: 0, max: 9, trend: 'rising', count: 3, at: 3 });
  assert.strictEqual(X.summarize([]), null);
  assert.strictEqual(X.summarize([{ t: 1, v: 5 }, { t: 2, v: 2 }]).trend, 'falling');
  assert.strictEqual(X.nearest(pts, 2.4), 1);
  assert.strictEqual(X.nearest(pts, 99), 2);
  assert.strictEqual(X.nearest([], 1), -1);
  const st = { x: 0, v: 0 };
  for (let i = 0; i < 120; i++) X.spring(st, 10, 1 / 60);
  assert.ok(Math.abs(st.x - 10) < 0.01, `settled at ${st.x}`);
  assert.match(X.hms(new Date(2026, 0, 1, 16, 5, 9).getTime()), /^16:05:09$/);
});
