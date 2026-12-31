'use strict';
const test = require('node:test');
const assert = require('node:assert');
const zlib = require('zlib');
const C = require('../src/ui/colormath.js');
const L = require('../src/ui/look-check.js');

const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg || ''} expected ${b}, got ${a}`);
const rgbNear = (a, b, tol = 1e-6) => { for (const k of ['r', 'g', 'b', 'a']) near(a[k], b[k], tol, k); };

test('there are exactly 148 named CSS colours and lookups work both ways', () => {
  assert.strictEqual(Object.keys(C.NAMES).length, 148);
  assert.strictEqual(C.toHex(C.parse('rebeccapurple').color), '#663399');
  assert.strictEqual(C.toHex(C.parse('LightGoldenrodYellow').color), '#FAFAD2');
  assert.strictEqual(C.nameOf(C.parse('#FF0000').color), 'red');
  assert.strictEqual(C.nameOf(C.parse('#FF0001').color), null);
  assert.strictEqual(C.nearestName(C.parse('#FE0102').color).name, 'red');
  assert.deepStrictEqual(C.parse('transparent').color, { r: 0, g: 0, b: 0, a: 0 });
});

test('#FF0000 has the known CIELAB, LCH, OKLab, OKLCH, HSL, HWB and CMYK values', () => {
  const red = C.parse('#FF0000').color;
  const lab = C.rgbToLab(red);
  near(lab.L, 53.24, 0.01); near(lab.a, 80.09, 0.01); near(lab.b, 67.2, 0.01);
  assert.strictEqual(C.format(red, 'lab'), 'lab(53.24 80.09 67.2)');
  const ok = C.rgbToOklch(red);
  near(ok.L, 0.628, 0.001); near(ok.C, 0.2577, 0.0005); near(ok.H, 29.23, 0.05);
  assert.strictEqual(C.format(red, 'hsl'), 'hsl(0 100% 50%)');
  assert.strictEqual(C.format(red, 'hwb'), 'hwb(0 0% 0%)');
  assert.strictEqual(C.format(red, 'cmyk'), 'cmyk(0% 100% 100% 0%)');
  assert.strictEqual(C.format(C.parse('#008080').color, 'cmyk'), 'cmyk(100% 0% 0% 49.8%)');
  near(C.rgbToOklab(C.parse('#FFFFFF').color).L, 1, 1e-4);
});

test('every space round-trips within tolerance and keeps alpha', () => {
  const samples = ['#FF0000', '#00FF00', '#0000FF', '#123456', '#ABCDEF80', '#FFB30000', '#7F7F7F', '#000000', '#FFFFFF', '#39FF88CC'];
  for (const hex of samples) {
    const c = C.parse(hex).color;
    for (const space of ['hex8', 'rgb', 'hsl', 'hsv', 'hwb', 'lab', 'lch', 'oklab', 'oklch', 'cmyk']) {
      const text = C.format(c, space);
      const back = C.parse(text);
      assert.ok(back, `${space} text ${text} parses`);
      rgbNear(back.color, c, space === 'hex8' ? 1e-9 : space === 'rgb' ? 0.001 : 0.004);
    }
    for (const space of Object.keys(C.CHANNELS)) rgbNear(C.fromChannels(C.channels(c, space), space, c.a), c, 0.004);
  }
});

test('parser accepts modern and legacy syntax and rejects junk', () => {
  const hex = (s) => C.toHex8(C.parse(s).color);
  assert.strictEqual(hex('rgb(255 0 0 / 50%)'), '#FF000080');
  assert.strictEqual(hex('rgba(255, 0, 0, 0.5)'), '#FF000080');
  assert.strictEqual(hex('hsla(120, 100%, 50%, 1)'), '#00FF00FF');
  assert.strictEqual(hex('hsl(0.5turn 100% 50%)'), '#00FFFFFF');
  assert.strictEqual(hex('#f008'), '#FF000088');
  assert.strictEqual(hex('device-cmyk(0, 1, 1, 0)'), '#FF0000FF');
  assert.strictEqual(hex('oklch(62.8% 0.2577 29.23)'), '#FF0000FF');
  for (const bad of ['', 'rgb(1,2)', 'hsl(red, 1, 2)', '#12345', 'notacolour', 'rgb(1 2 3 / 4 / 5)', 'lab(1px 2 3)']) assert.strictEqual(C.parse(bad), null, bad);
});

test('gamut check spots colours a screen cannot show and clamps without losing alpha', () => {
  const vivid = C.parse('oklch(0.7 0.35 150 / 0.5)').color;
  assert.strictEqual(C.inGamut(vivid), false);
  const g = C.toGamut(vivid);
  assert.strictEqual(C.inGamut(g), true);
  near(g.a, 0.5, 1e-9);
  near(C.rgbToOklch(g).L, 0.7, 0.01, 'lightness kept');
  near(C.rgbToOklch(g).H, 150, 2, 'hue kept');
  assert.strictEqual(C.inGamut(C.parse('#FFB300').color), true);
});

test('WCAG contrast: black on white is 21, same colours are 1, alpha is painted first', () => {
  const black = C.parse('black').color; const white = C.parse('white').color;
  near(C.contrast(black, white), 21, 1e-9);
  near(C.contrast(white, black), 21, 1e-9);
  near(C.contrast(white, white), 1, 1e-9);
  near(C.contrast(C.parse('#00000000').color, white), 1, 1e-9);
  near(C.contrast(C.parse('#777777').color, white), 4.48, 0.01);
  assert.deepStrictEqual(C.grade(4.6), { aa: true, aaa: false, aaLarge: true, aaaLarge: true });
});

test('seed palette and on-colours are readable', () => {
  const p = C.seedPalette('#3355FF');
  assert.match(p.accent, /^#[0-9A-F]{6}$/);
  assert.ok(C.contrast(C.parse(p.onAccent).color, C.parse(p.accent).color) >= 4.5);
  assert.strictEqual(C.onColor('#FFB300'), '#000000');
  assert.strictEqual(C.onColor('#202060'), '#FFFFFF');
  assert.strictEqual(C.seedPalette('nope'), null);
});

// ---------- Image validators ----------
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const crc = Buffer.alloc(4);
  return Buffer.concat([len, Buffer.from(type, 'ascii'), data, crc]);
}
function png(w, h, extra, colorType = 6) {
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = colorType;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), ...(extra || []), chunk('IDAT', zlib.deflateSync(Buffer.alloc(4))), chunk('IEND', Buffer.alloc(0))]);
}
function jpeg(w, h) {
  const app0 = Buffer.from([0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 1, 1, 0, 0, 1, 0, 1, 0, 0]);
  const sof = Buffer.from([0xff, 0xc0, 0x00, 0x11, 0x08, h >> 8, h & 255, w >> 8, w & 255, 3, 1, 0x11, 0, 2, 0x11, 1, 3, 0x11, 1]);
  return Buffer.concat([Buffer.from([0xff, 0xd8]), app0, sof, Buffer.from([0xff, 0xda, 0, 2, 0xff, 0xd9])]);
}
function riff(chunks) {
  const body = Buffer.concat(chunks.map(([type, data]) => { const len = Buffer.alloc(4); len.writeUInt32LE(data.length); return Buffer.concat([Buffer.from(type, 'ascii'), len, data, data.length % 2 ? Buffer.alloc(1) : Buffer.alloc(0)]); }));
  const size = Buffer.alloc(4); size.writeUInt32LE(body.length + 4);
  return Buffer.concat([Buffer.from('RIFF'), size, Buffer.from('WEBP'), body]);
}
const vp8x = (w, h, flags) => { const d = Buffer.alloc(10); d[0] = flags; d.writeUIntLE(w - 1, 4, 3); d.writeUIntLE(h - 1, 7, 3); return ['VP8X', d]; };
const vp8l = (w, h, alpha) => { const d = Buffer.alloc(5); d[0] = 0x2f; d.writeUInt32LE(((w - 1) | ((h - 1) << 14) | ((alpha ? 1 : 0) << 28)) >>> 0, 1); return ['VP8L', d]; };
const vp8 = (w, h) => { const d = Buffer.alloc(10); d[3] = 0x9d; d[4] = 0x01; d[5] = 0x2a; d.writeUInt16LE(w, 6); d.writeUInt16LE(h, 8); return ['VP8 ', d]; };

test('real magic bytes decide the type, not the name', () => {
  assert.strictEqual(L.sniff(png(2, 2)), 'png');
  assert.strictEqual(L.sniff(jpeg(2, 2)), 'jpeg');
  assert.strictEqual(L.sniff(riff([vp8(2, 2)])), 'webp');
  assert.strictEqual(L.sniff(Buffer.from('GIF89a......')), 'gif');
  assert.strictEqual(L.sniff(Buffer.from('<svg xmlns="x"></svg>')), 'svg');
  assert.strictEqual(L.sniff(Buffer.from('hello world')), 'unknown');
  assert.match(L.checkImage(Buffer.from('<svg></svg>')).error, /SVG images are not accepted/);
  assert.match(L.checkImage(Buffer.from('GIF89a\x01\x00\x01\x00')).error, /GIF/);
  assert.match(L.checkImage(Buffer.from('MZ not an image')).error, /not a PNG, JPEG or WebP/);
  assert.match(L.checkImage(new Uint8Array(0)).error, /empty/);
});

test('PNG, JPEG and WebP sizes and transparency are read from their headers', () => {
  assert.deepStrictEqual(L.checkImage(png(300, 200)), { ok: true, type: 'png', mime: 'image/png', width: 300, height: 200, hasAlpha: true });
  assert.strictEqual(L.checkImage(png(10, 10, [], 2)).hasAlpha, false);
  assert.strictEqual(L.checkImage(png(10, 10, [chunk('tRNS', Buffer.alloc(6))], 2)).hasAlpha, true);
  assert.deepStrictEqual(L.checkImage(jpeg(640, 480)), { ok: true, type: 'jpeg', mime: 'image/jpeg', width: 640, height: 480, hasAlpha: false });
  assert.deepStrictEqual(L.checkImage(riff([vp8(120, 90)])), { ok: true, type: 'webp', mime: 'image/webp', width: 120, height: 90, hasAlpha: false });
  const lossless = L.checkImage(riff([vp8l(1000, 500, true)]));
  assert.deepStrictEqual([lossless.width, lossless.height, lossless.hasAlpha], [1000, 500, true]);
  const ext = L.checkImage(riff([vp8x(64, 32, 0x10), ['ALPH', Buffer.alloc(4)], vp8(64, 32)]));
  assert.deepStrictEqual([ext.ok, ext.width, ext.height, ext.hasAlpha], [true, 64, 32, true]);
});

test('animated PNG and animated WebP are refused', () => {
  const apng = png(10, 10, [chunk('acTL', Buffer.alloc(8))]);
  assert.strictEqual(L.pngInfo(apng).animated, true);
  assert.match(L.checkImage(apng).error, /Animated PNG/);
  assert.match(L.checkImage(riff([vp8x(10, 10, 0x02), ['ANIM', Buffer.alloc(6)]])).error, /Animated WebP/);
  assert.match(L.checkImage(riff([vp8x(10, 10, 0), ['ANIM', Buffer.alloc(6)], ['ANMF', Buffer.alloc(16)]])).error, /Animated WebP/);
  assert.match(L.checkImage(riff([vp8x(10, 10, 0x02)])).error, /Animated WebP/);
});

test('file, side and megapixel limits', () => {
  assert.match(L.checkImage(Buffer.alloc(5 * 1024 * 1024 + 1)).error, /limit is 5 MB/);
  assert.match(L.checkImage(png(4097, 10)).error, /at most 4096/);
  assert.match(L.checkImage(png(4096, 4096)).error, /16 megapixels/);
  assert.strictEqual(L.checkImage(png(4096, 3900)).ok, true);
  assert.strictEqual(L.checkSize(0, 10), 'The image has no width or height.');
  assert.match(L.checkImage(Buffer.concat([png(10, 10).subarray(0, 20)])).error, /damaged/);
});

test('logo layout centres, covers, follows the focal point and reports loss', () => {
  const c = L.layout(200, 100, 256, { fit: 'contain' });
  assert.deepStrictEqual([c.dw, c.dh, c.dx, c.dy], [256, 128, 0, 64]);
  const v = L.layout(200, 100, 256, { fit: 'cover', fx: 0 });
  assert.deepStrictEqual([v.dw, v.dh, v.dx, v.dy], [512, 256, 0, 0]);
  const r = L.layout(200, 100, 256, { fit: 'cover', fx: 1 });
  assert.strictEqual(r.dx, 256 - 512);
  const mid = L.layout(200, 100, 256, { fit: 'cover', fx: 0.5 });
  assert.strictEqual(mid.dx, -128);
  const kinds = (src, o) => L.lossReport(src, o).map((x) => x.kind);
  assert.deepStrictEqual(kinds({ width: 64, height: 64, hasAlpha: false }, { fit: 'contain' }), ['upscaled']);
  assert.deepStrictEqual(kinds({ width: 1024, height: 512, hasAlpha: true }, { fit: 'cover', background: '#000000' }), ['cropped', 'flattened']);
  assert.deepStrictEqual(kinds({ width: 1024, height: 512, hasAlpha: true }, { fit: 'contain' }), ['letterbox']);
  assert.deepStrictEqual(kinds({ width: 512, height: 512, hasAlpha: false }, { fit: 'contain' }), []);
});

// ---------- Element keys, overrides, undo ----------
function el(tag, attrs, classes, parent) {
  return { tagName: tag.toUpperCase(), id: attrs.id || '', classList: classes || [], parentElement: parent || null, getAttribute: (k) => (k in attrs ? attrs[k] : null) };
}

test('element keys follow the documented scheme', () => {
  const app = el('div', { id: 'app' }, ['app']);
  const row = el('div', { 'data-setting': 'Accent' }, ['setrow'], app);
  const btn = el('button', {}, ['btn', 'outline', 'on', 'shine'], row);
  assert.strictEqual(L.elementKey(row), '[data-setting="Accent"]');
  assert.strictEqual(L.elementKey(btn), '[data-setting="Accent"] button.btn.outline');
  assert.strictEqual(L.elementKey(el('span', { 'data-ae': 'brand' }, ['x'], row)), '[data-ae="brand"]');
  assert.strictEqual(L.elementKey(el('h1', {}, [], el('header', { id: 'top' }, [], app))), '#top h1');
  assert.strictEqual(L.elementKey(el('nav', { role: 'navigation', 'aria-label': 'Main "rail"' }, ['rail'], app)), '[role="navigation"][aria-label="Main \\"rail\\""]');
  assert.strictEqual(L.elementKey(el('p', {}, ['muted'], el('section', {}, ['card'], app))), '#app p.muted');
  const top = el('header', {}, ['top'], el('main', {}, [], app));
  assert.strictEqual(L.elementKey(el('h1', {}, [], top)), 'header.top h1');
  assert.strictEqual(L.elementKey(top), 'header.top');
  assert.ok(L.checkSelector('header.top h1') && L.checkSelector('nav.rail') && !L.checkSelector('div.x') && !L.checkSelector('headers p'));
  assert.strictEqual(L.elementKey(el('i', {}, [], el('div', { id: '3d' }, []))), '#\\33 d i');
});

test('override files are validated whole and turned into safe CSS', () => {
  const good = { '#top h1': { states: { normal: { 'font-size': '40px', color: '#FFB300', 'box-shadow': '0px 6px 18px 0px #00000088' }, hover: { 'text-transform': 'uppercase' } }, anim: { name: 'slide', duration: 400, delay: 0, easing: 'ease-out', iterations: 1 } } };
  const v = L.validateExport(L.makeExport(good));
  assert.strictEqual(v.ok, true);
  const css = L.overridesToCss(v.overrides);
  assert.match(css, /#top h1\{font-size:40px !important;color:#FFB300 !important;box-shadow:0px 6px 18px 0px #00000088 !important\}/);
  assert.match(css, /#top h1:hover\{text-transform:uppercase !important\}/);
  assert.match(css, /prefers-reduced-motion: no-preference\)\{:root:not\(\.calm-motion\) :is\(#top h1\)\{animation:look-slide 400ms ease-out 0ms 1 both/);
  const bad = clone(good); bad['#top h1'].states.normal.color = 'red; background:url(x)';
  const r = L.validateExport(L.makeExport(bad));
  assert.strictEqual(r.ok, false); assert.strictEqual(r.overrides, undefined);
  assert.strictEqual(L.validateExport({ app: 'other', kind: 'appearance', version: 1, overrides: {} }).ok, false);
  assert.strictEqual(L.validateExport({ app: 'material-aws-nuke', kind: 'appearance', version: 2, overrides: {} }).ok, false);
  assert.strictEqual(L.validateExport(L.makeExport({ 'body{}': { states: {} } })).ok, false);
  assert.strictEqual(L.validateExport(L.makeExport({ '#a': { states: { normal: { position: 'fixed' } } } })).ok, false);
  assert.strictEqual(L.validateExport(L.makeExport({ '#a': { states: {}, anim: { name: 'spin', duration: 1, delay: 0, easing: 'ease', iterations: 1 } } })).ok, false);
  assert.strictEqual(L.overridesToCss({ '#a': { states: { normal: { color: 'x}y' } } } }), '');
});
function clone(x) { return JSON.parse(JSON.stringify(x)); }

test('undo stack and append-only history', () => {
  const u = L.undoStack(3);
  assert.strictEqual(u.undo({ n: 0 }), null);
  u.push({ n: 1 }); u.push({ n: 2 });
  assert.deepStrictEqual(u.undo({ n: 3 }), { n: 2 });
  assert.deepStrictEqual(u.redo({ n: 2 }), { n: 3 });
  u.push({ n: 3 }); u.push({ n: 4 }); u.push({ n: 5 });
  assert.strictEqual(u.canRedo(), false);
  let h = [];
  for (let i = 0; i < 250; i++) h = L.appendHistory(h, { i }, 200);
  assert.strictEqual(h.length, 200); assert.strictEqual(h[0].i, 50); assert.strictEqual(h[199].i, 249);
});
