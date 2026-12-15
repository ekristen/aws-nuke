'use strict';
// Colour math for the colour picker and translator. Pure functions, no DOM, works in the
// browser (window.ColorMath), in a Web Worker and under node (require).
//
// Internal colour model: { r, g, b, a } with r, g, b as gamma-encoded sRGB in 0..1 and a in 0..1.
// Channels may sit outside 0..1 when a colour typed in a wider space (CIELAB, LCH, OKLab, OKLCH)
// is outside the sRGB gamut. Nothing is clamped until toGamut() or clampRgb() is called, so the
// interface can warn before a value changes.
//
// CIELAB and LCH here use the D65 white point (the classic CIE values, so #FF0000 is
// lab(53.24 80.09 67.2)). CSS lab() and lch() use D50, so the picker labels these rows "D65".
(function (root, f) { if (typeof module === 'object' && module.exports) module.exports = f(); else root.ColorMath = f(); })(typeof self !== 'undefined' ? self : this, function () {
  // ---------- The 148 named CSS colours ----------
  const NAMES = {
    aliceblue: 'f0f8ff', antiquewhite: 'faebd7', aqua: '00ffff', aquamarine: '7fffd4', azure: 'f0ffff', beige: 'f5f5dc', bisque: 'ffe4c4', black: '000000',
    blanchedalmond: 'ffebcd', blue: '0000ff', blueviolet: '8a2be2', brown: 'a52a2a', burlywood: 'deb887', cadetblue: '5f9ea0', chartreuse: '7fff00', chocolate: 'd2691e',
    coral: 'ff7f50', cornflowerblue: '6495ed', cornsilk: 'fff8dc', crimson: 'dc143c', cyan: '00ffff', darkblue: '00008b', darkcyan: '008b8b', darkgoldenrod: 'b8860b',
    darkgray: 'a9a9a9', darkgreen: '006400', darkgrey: 'a9a9a9', darkkhaki: 'bdb76b', darkmagenta: '8b008b', darkolivegreen: '556b2f', darkorange: 'ff8c00', darkorchid: '9932cc',
    darkred: '8b0000', darksalmon: 'e9967a', darkseagreen: '8fbc8f', darkslateblue: '483d8b', darkslategray: '2f4f4f', darkslategrey: '2f4f4f', darkturquoise: '00ced1', darkviolet: '9400d3',
    deeppink: 'ff1493', deepskyblue: '00bfff', dimgray: '696969', dimgrey: '696969', dodgerblue: '1e90ff', firebrick: 'b22222', floralwhite: 'fffaf0', forestgreen: '228b22',
    fuchsia: 'ff00ff', gainsboro: 'dcdcdc', ghostwhite: 'f8f8ff', gold: 'ffd700', goldenrod: 'daa520', gray: '808080', green: '008000', greenyellow: 'adff2f',
    grey: '808080', honeydew: 'f0fff0', hotpink: 'ff69b4', indianred: 'cd5c5c', indigo: '4b0082', ivory: 'fffff0', khaki: 'f0e68c', lavender: 'e6e6fa',
    lavenderblush: 'fff0f5', lawngreen: '7cfc00', lemonchiffon: 'fffacd', lightblue: 'add8e6', lightcoral: 'f08080', lightcyan: 'e0ffff', lightgoldenrodyellow: 'fafad2', lightgray: 'd3d3d3',
    lightgreen: '90ee90', lightgrey: 'd3d3d3', lightpink: 'ffb6c1', lightsalmon: 'ffa07a', lightseagreen: '20b2aa', lightskyblue: '87cefa', lightslategray: '778899', lightslategrey: '778899',
    lightsteelblue: 'b0c4de', lightyellow: 'ffffe0', lime: '00ff00', limegreen: '32cd32', linen: 'faf0e6', magenta: 'ff00ff', maroon: '800000', mediumaquamarine: '66cdaa',
    mediumblue: '0000cd', mediumorchid: 'ba55d3', mediumpurple: '9370db', mediumseagreen: '3cb371', mediumslateblue: '7b68ee', mediumspringgreen: '00fa9a', mediumturquoise: '48d1cc', mediumvioletred: 'c71585',
    midnightblue: '191970', mintcream: 'f5fffa', mistyrose: 'ffe4e1', moccasin: 'ffe4b5', navajowhite: 'ffdead', navy: '000080', oldlace: 'fdf5e6', olive: '808000',
    olivedrab: '6b8e23', orange: 'ffa500', orangered: 'ff4500', orchid: 'da70d6', palegoldenrod: 'eee8aa', palegreen: '98fb98', paleturquoise: 'afeeee', palevioletred: 'db7093',
    papayawhip: 'ffefd5', peachpuff: 'ffdab9', peru: 'cd853f', pink: 'ffc0cb', plum: 'dda0dd', powderblue: 'b0e0e6', purple: '800080', rebeccapurple: '663399',
    red: 'ff0000', rosybrown: 'bc8f8f', royalblue: '4169e1', saddlebrown: '8b4513', salmon: 'fa8072', sandybrown: 'f4a460', seagreen: '2e8b57', seashell: 'fff5ee',
    sienna: 'a0522d', silver: 'c0c0c0', skyblue: '87ceeb', slateblue: '6a5acd', slategray: '708090', slategrey: '708090', snow: 'fffafa', springgreen: '00ff7f',
    steelblue: '4682b4', tan: 'd2b48c', teal: '008080', thistle: 'd8bfd8', tomato: 'ff6347', turquoise: '40e0d0', violet: 'ee82ee', wheat: 'f5deb3',
    white: 'ffffff', whitesmoke: 'f5f5f5', yellow: 'ffff00', yellowgreen: '9acd32',
  };

  const SPACES = ['named', 'hex', 'hex8', 'rgb', 'hsl', 'hsv', 'hwb', 'lab', 'lch', 'oklab', 'oklch', 'cmyk'];
  const SPACE_LABELS = { named: 'Named', hex: 'HEX', hex8: 'HEX8', rgb: 'RGB(A)', hsl: 'HSL', hsv: 'HSV', hwb: 'HWB', lab: 'CIELAB (D65)', lch: 'LCH (D65)', oklab: 'OKLab', oklch: 'OKLCH', cmyk: 'CMYK' };

  const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
  const clamp01 = (x) => clamp(x, 0, 1);
  const round = (x, d = 0) => { const k = Math.pow(10, d); const v = Math.round(x * k) / k; return Object.is(v, -0) ? 0 : v; };
  const mod = (x, n) => ((x % n) + n) % n;

  // ---------- sRGB transfer and matrices ----------
  const toLin = (c) => { const s = Math.sign(c) || 1; const a = Math.abs(c); return s * (a <= 0.04045 ? a / 12.92 : Math.pow((a + 0.055) / 1.055, 2.4)); };
  const fromLin = (c) => { const s = Math.sign(c) || 1; const a = Math.abs(c); return s * (a <= 0.0031308 ? a * 12.92 : 1.055 * Math.pow(a, 1 / 2.4) - 0.055); };
  const WHITE = [0.95047, 1, 1.08883]; // D65

  function rgbToXyz({ r, g, b }) {
    const R = toLin(r), G = toLin(g), B = toLin(b);
    return [0.4124564 * R + 0.3575761 * G + 0.1804375 * B, 0.2126729 * R + 0.7151522 * G + 0.072175 * B, 0.0193339 * R + 0.119192 * G + 0.9503041 * B];
  }
  function xyzToRgb([X, Y, Z], a = 1) {
    return {
      r: fromLin(3.2404542 * X - 1.5371385 * Y - 0.4985314 * Z),
      g: fromLin(-0.969266 * X + 1.8760108 * Y + 0.041556 * Z),
      b: fromLin(0.0556434 * X - 0.2040259 * Y + 1.0572252 * Z), a,
    };
  }
  const E = 216 / 24389; const K = 24389 / 27;
  function rgbToLab(c) {
    const xyz = rgbToXyz(c).map((v, i) => v / WHITE[i]);
    const f = xyz.map((t) => (t > E ? Math.cbrt(t) : (K * t + 16) / 116));
    return { L: 116 * f[1] - 16, a: 500 * (f[0] - f[1]), b: 200 * (f[1] - f[2]) };
  }
  function labToRgb({ L, a, b }, alpha = 1) {
    const fy = (L + 16) / 116; const fx = fy + a / 500; const fz = fy - b / 200;
    const inv = (f) => (f * f * f > E ? f * f * f : (116 * f - 16) / K);
    const X = inv(fx) * WHITE[0]; const Y = (L > K * E ? Math.pow(fy, 3) : L / K) * WHITE[1]; const Z = inv(fz) * WHITE[2];
    return xyzToRgb([X, Y, Z], alpha);
  }
  const toPolar = (x, y) => { const C = Math.hypot(x, y); return { C, H: C < 1e-9 ? 0 : mod((Math.atan2(y, x) * 180) / Math.PI, 360) }; };
  const fromPolar = (C, H) => [C * Math.cos((H * Math.PI) / 180), C * Math.sin((H * Math.PI) / 180)];
  function rgbToLch(c) { const { L, a, b } = rgbToLab(c); const { C, H } = toPolar(a, b); return { L, C, H }; }
  function lchToRgb({ L, C, H }, alpha = 1) { const [a, b] = fromPolar(C, H); return labToRgb({ L, a, b }, alpha); }

  function rgbToOklab({ r, g, b }) {
    const R = toLin(r), G = toLin(g), B = toLin(b);
    const l = Math.cbrt(0.4122214708 * R + 0.5363325363 * G + 0.0514459929 * B);
    const m = Math.cbrt(0.2119034982 * R + 0.6806995451 * G + 0.1073969566 * B);
    const s = Math.cbrt(0.0883024619 * R + 0.2817188376 * G + 0.6299787005 * B);
    return { L: 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, a: 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, b: 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s };
  }
  function oklabToRgb({ L, a, b }, alpha = 1) {
    const l = Math.pow(L + 0.3963377774 * a + 0.2158037573 * b, 3);
    const m = Math.pow(L - 0.1055613458 * a - 0.0638541728 * b, 3);
    const s = Math.pow(L - 0.0894841775 * a - 1.291485548 * b, 3);
    return {
      r: fromLin(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
      g: fromLin(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
      b: fromLin(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s), a: alpha,
    };
  }
  function rgbToOklch(c) { const { L, a, b } = rgbToOklab(c); const { C, H } = toPolar(a, b); return { L, C, H }; }
  function oklchToRgb({ L, C, H }, alpha = 1) { const [a, b] = fromPolar(C, H); return oklabToRgb({ L, a, b }, alpha); }

  // ---------- Cylindrical sRGB spaces (inputs and outputs in gamut) ----------
  function rgbToHsv({ r, g, b }) {
    r = clamp01(r); g = clamp01(g); b = clamp01(b);
    const max = Math.max(r, g, b); const min = Math.min(r, g, b); const d = max - min;
    let h = 0;
    if (d > 1e-12) h = max === r ? 60 * mod((g - b) / d, 6) : max === g ? 60 * ((b - r) / d + 2) : 60 * ((r - g) / d + 4);
    return { h: mod(h, 360), s: max === 0 ? 0 : d / max, v: max };
  }
  function hsvToRgb({ h, s, v }, a = 1) {
    h = mod(h, 360); s = clamp01(s); v = clamp01(v);
    const f = (n) => { const k = mod(n + h / 60, 6); return v - v * s * Math.max(0, Math.min(k, 4 - k, 1)); };
    return { r: f(5), g: f(3), b: f(1), a };
  }
  function rgbToHsl(c) {
    const { h, s: sv, v } = rgbToHsv(c);
    const l = v * (1 - sv / 2);
    return { h, s: l === 0 || l === 1 ? 0 : (v - l) / Math.min(l, 1 - l), l };
  }
  function hslToRgb({ h, s, l }, a = 1) {
    s = clamp01(s); l = clamp01(l);
    const v = l + s * Math.min(l, 1 - l);
    return hsvToRgb({ h, s: v === 0 ? 0 : 2 * (1 - l / v), v }, a);
  }
  function rgbToHwb(c) { const { h, s, v } = rgbToHsv(c); return { h, w: (1 - s) * v, b: 1 - v }; }
  function hwbToRgb({ h, w, b }, a = 1) {
    w = clamp01(w); b = clamp01(b);
    if (w + b >= 1) { const g = w / (w + b); return { r: g, g, b: g, a }; }
    const v = 1 - b;
    return hsvToRgb({ h, s: 1 - w / v, v }, a);
  }
  function rgbToCmyk({ r, g, b }) {
    r = clamp01(r); g = clamp01(g); b = clamp01(b);
    const k = 1 - Math.max(r, g, b);
    if (k >= 1 - 1e-12) return { c: 0, m: 0, y: 0, k: 1 };
    return { c: (1 - r - k) / (1 - k), m: (1 - g - k) / (1 - k), y: (1 - b - k) / (1 - k), k };
  }
  function cmykToRgb({ c, m, y, k }, a = 1) { return { r: (1 - clamp01(c)) * (1 - clamp01(k)), g: (1 - clamp01(m)) * (1 - clamp01(k)), b: (1 - clamp01(y)) * (1 - clamp01(k)), a }; }

  // ---------- Gamut ----------
  const inGamut = (c, eps = 1e-4) => [c.r, c.g, c.b].every((v) => v >= -eps && v <= 1 + eps);
  const clampRgb = (c) => ({ r: clamp01(c.r), g: clamp01(c.g), b: clamp01(c.b), a: clamp01(c.a == null ? 1 : c.a) });
  // Brings an out-of-gamut colour into sRGB by lowering OKLCH chroma at the same lightness and hue
  // (the approach in CSS Color 4), then clipping the last rounding error.
  function toGamut(c) {
    if (inGamut(c)) return clampRgb(c);
    const lch = rgbToOklch(c);
    if (lch.L >= 1) return { r: 1, g: 1, b: 1, a: clamp01(c.a) };
    if (lch.L <= 0) return { r: 0, g: 0, b: 0, a: clamp01(c.a) };
    let lo = 0; let hi = lch.C;
    for (let i = 0; i < 40; i++) { const mid = (lo + hi) / 2; if (inGamut(oklchToRgb({ L: lch.L, C: mid, H: lch.H }), 0)) lo = mid; else hi = mid; }
    return clampRgb(oklchToRgb({ L: lch.L, C: lo, H: lch.H }, c.a));
  }

  // ---------- Contrast (WCAG 2) ----------
  const luminance = (c) => { const x = clampRgb(c); return 0.2126 * toLin(x.r) + 0.7152 * toLin(x.g) + 0.0722 * toLin(x.b); };
  // Paints a translucent colour over an opaque background.
  const over = (fg, bg) => { const a = clamp01(fg.a == null ? 1 : fg.a); const b = clampRgb(bg); const f = clampRgb(fg); return { r: f.r * a + b.r * (1 - a), g: f.g * a + b.g * (1 - a), b: f.b * a + b.b * (1 - a), a: 1 }; };
  function contrast(fg, bg) {
    const back = Object.assign(clampRgb(bg), { a: 1 });
    const L1 = luminance(over(fg, back)); const L2 = luminance(back);
    return (Math.max(L1, L2) + 0.05) / (Math.min(L1, L2) + 0.05);
  }
  // Lamps for normal text: AA 4.5, AAA 7. Large text: AA 3, AAA 4.5.
  const grade = (ratio) => ({ aa: ratio >= 4.5, aaa: ratio >= 7, aaLarge: ratio >= 3, aaaLarge: ratio >= 4.5 });

  // ---------- Parsing ----------
  const hex2 = (n) => Math.round(clamp01(n) * 255).toString(16).padStart(2, '0');
  function fromHex(s) {
    const m = /^#?([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(String(s).trim());
    if (!m) return null;
    let x = m[1];
    if (x.length <= 4) x = x.split('').map((ch) => ch + ch).join('');
    const n = (i) => parseInt(x.slice(i, i + 2), 16) / 255;
    return { r: n(0), g: n(2), b: n(4), a: x.length === 8 ? n(6) : 1 };
  }
  // A number token with an optional unit. pctScale maps 100% to that value.
  function num(tok, pctScale, isHue) {
    const m = /^([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)(%|deg|rad|grad|turn)?$/i.exec(tok);
    if (!m) return NaN;
    const v = Number(m[1]); const u = (m[2] || '').toLowerCase();
    if (u === '%') return pctScale == null ? NaN : (v / 100) * pctScale;
    if (isHue) return u === 'rad' ? (v * 180) / Math.PI : u === 'grad' ? v * 0.9 : u === 'turn' ? v * 360 : v;
    if (u) return NaN;
    return v;
  }
  function args(body, n) {
    let main = body; let alpha = null;
    const slash = body.split('/');
    if (slash.length > 2) return null;
    if (slash.length === 2) { main = slash[0]; alpha = slash[1].trim(); }
    let parts = main.includes(',') ? main.split(',').map((x) => x.trim()) : main.trim().split(/\s+/);
    if (main.includes(',') && parts.length === n + 1 && alpha == null) { alpha = parts[n]; parts = parts.slice(0, n); }
    if (parts.some((x) => !x)) return null;
    return { parts, alpha };
  }
  const alphaOf = (tok) => { if (tok == null) return 1; const v = num(tok, 1); return Number.isFinite(v) ? clamp01(v) : NaN; };

  // parse(text) -> { color: {r,g,b,a}, space } or null. Accepts every format the translator shows.
  function parse(text) {
    const s = String(text == null ? '' : text).trim().toLowerCase();
    if (!s) return null;
    if (s === 'transparent') return { color: { r: 0, g: 0, b: 0, a: 0 }, space: 'named' };
    if (NAMES[s]) return { color: fromHex(NAMES[s]), space: 'named' };
    if (/^#?[0-9a-f]+$/.test(s)) { const c = fromHex(s); if (!c) return null; const len = s.replace('#', '').length; return { color: c, space: len === 8 || len === 4 ? 'hex8' : 'hex' }; }
    const m = /^([a-z-]+)\(\s*(.*?)\s*\)$/.exec(s);
    if (!m) return null;
    const fn = m[1]; const a = args(m[2], fn === 'cmyk' || fn === 'device-cmyk' ? 4 : 3);
    if (!a || a.parts.length < 3) return null;
    const P = a.parts; const A = alphaOf(a.alpha);
    if (Number.isNaN(A)) return null;
    let color = null; let space = fn;
    const ok = (...xs) => xs.every(Number.isFinite);
    if (fn === 'rgb' || fn === 'rgba') {
      if (P.length !== 3) return null;
      const v = P.map((x) => num(x, 255) / 255); if (!ok(...v)) return null;
      color = { r: v[0], g: v[1], b: v[2], a: A }; space = 'rgb';
    } else if (fn === 'hsl' || fn === 'hsla') {
      if (P.length !== 3) return null;
      const H = num(P[0], null, true); const S = num(P[1], 1); const L = num(P[2], 1); if (!ok(H, S, L)) return null;
      color = hslToRgb({ h: H, s: S, l: L }, A); space = 'hsl';
    } else if (fn === 'hsv' || fn === 'hsb') {
      if (P.length !== 3) return null;
      const H = num(P[0], null, true); const S = num(P[1], 1); const V = num(P[2], 1); if (!ok(H, S, V)) return null;
      color = hsvToRgb({ h: H, s: S, v: V }, A); space = 'hsv';
    } else if (fn === 'hwb') {
      if (P.length !== 3) return null;
      const H = num(P[0], null, true); const W = num(P[1], 1); const B = num(P[2], 1); if (!ok(H, W, B)) return null;
      color = hwbToRgb({ h: H, w: W, b: B }, A);
    } else if (fn === 'lab') {
      if (P.length !== 3) return null;
      const L = num(P[0], 100); const x = num(P[1], 125); const y = num(P[2], 125); if (!ok(L, x, y)) return null;
      color = labToRgb({ L, a: x, b: y }, A);
    } else if (fn === 'lch') {
      if (P.length !== 3) return null;
      const L = num(P[0], 100); const C = num(P[1], 150); const H = num(P[2], null, true); if (!ok(L, C, H)) return null;
      color = lchToRgb({ L, C: Math.max(0, C), H }, A);
    } else if (fn === 'oklab') {
      if (P.length !== 3) return null;
      const L = num(P[0], 1); const x = num(P[1], 0.4); const y = num(P[2], 0.4); if (!ok(L, x, y)) return null;
      color = oklabToRgb({ L, a: x, b: y }, A);
    } else if (fn === 'oklch') {
      if (P.length !== 3) return null;
      const L = num(P[0], 1); const C = num(P[1], 0.4); const H = num(P[2], null, true); if (!ok(L, C, H)) return null;
      color = oklchToRgb({ L, C: Math.max(0, C), H }, A);
    } else if (fn === 'cmyk' || fn === 'device-cmyk') {
      if (P.length !== 4) return null;
      const v = P.map((x) => num(x, 1)); if (!ok(...v)) return null;
      color = cmykToRgb({ c: v[0], m: v[1], y: v[2], k: v[3] }, A); space = 'cmyk';
    } else return null;
    if (![color.r, color.g, color.b].every(Number.isFinite)) return null;
    return { color, space };
  }

  // ---------- Formatting ----------
  const pct = (x, d = 1) => `${round(x * 100, d)}%`;
  const aTail = (a, comma) => (a < 1 ? (comma ? `, ${round(a, 3)}` : ` / ${round(a, 3)}`) : '');
  function toHex(c) { const x = clampRgb(c); return `#${hex2(x.r)}${hex2(x.g)}${hex2(x.b)}`.toUpperCase(); }
  function toHex8(c) { const x = clampRgb(c); return `#${hex2(x.r)}${hex2(x.g)}${hex2(x.b)}${hex2(x.a)}`.toUpperCase(); }
  // The shortest exact hex: #RRGGBB when opaque, #RRGGBBAA otherwise.
  const toCssHex = (c) => (clamp01(c.a == null ? 1 : c.a) < 1 ? toHex8(c) : toHex(c));
  function nameOf(c) {
    if (clamp01(c.a == null ? 1 : c.a) < 1) return clamp01(c.a) === 0 ? 'transparent' : null;
    const hx = toHex(c).slice(1).toLowerCase();
    return Object.keys(NAMES).find((n) => NAMES[n] === hx) || null;
  }
  function nearestName(c) {
    const o = rgbToOklab(clampRgb(c)); let best = null; let bd = Infinity;
    for (const [n, hx] of Object.entries(NAMES)) {
      const p = rgbToOklab(fromHex(hx)); const d = Math.hypot(o.L - p.L, o.a - p.a, o.b - p.b);
      if (d < bd) { bd = d; best = n; }
    }
    return { name: best, distance: bd };
  }
  function format(c, space) {
    const a = clamp01(c.a == null ? 1 : c.a);
    const g = clampRgb(c);
    switch (space) {
      case 'named': return nameOf(c) || '';
      case 'hex': return toHex(c);
      case 'hex8': return toHex8(c);
      case 'rgb': return a < 1 ? `rgba(${Math.round(g.r * 255)}, ${Math.round(g.g * 255)}, ${Math.round(g.b * 255)}${aTail(a, true)})` : `rgb(${Math.round(g.r * 255)}, ${Math.round(g.g * 255)}, ${Math.round(g.b * 255)})`;
      case 'hsl': { const x = rgbToHsl(g); return `hsl(${round(x.h, 1)} ${pct(x.s)} ${pct(x.l)}${aTail(a)})`; }
      case 'hsv': { const x = rgbToHsv(g); return `hsv(${round(x.h, 1)} ${pct(x.s)} ${pct(x.v)}${aTail(a)})`; }
      case 'hwb': { const x = rgbToHwb(g); return `hwb(${round(x.h, 1)} ${pct(x.w)} ${pct(x.b)}${aTail(a)})`; }
      case 'lab': { const x = rgbToLab(c); return `lab(${round(x.L, 2)} ${round(x.a, 2)} ${round(x.b, 2)}${aTail(a)})`; }
      case 'lch': { const x = rgbToLch(c); return `lch(${round(x.L, 2)} ${round(x.C, 2)} ${round(x.H, 2)}${aTail(a)})`; }
      case 'oklab': { const x = rgbToOklab(c); return `oklab(${round(x.L, 4)} ${round(x.a, 4)} ${round(x.b, 4)}${aTail(a)})`; }
      case 'oklch': { const x = rgbToOklch(c); return `oklch(${round(x.L, 4)} ${round(x.C, 4)} ${round(x.H, 2)}${aTail(a)})`; }
      case 'cmyk': { const x = rgbToCmyk(g); return `cmyk(${pct(x.c)} ${pct(x.m)} ${pct(x.y)} ${pct(x.k)}${aTail(a)})`; }
      default: return '';
    }
  }
  const formatAll = (c) => Object.fromEntries(SPACES.map((s) => [s, format(c, s)]));

  // Channels of each space for numeric entry: [key, label, min, max, step].
  const CHANNELS = {
    rgb: [['r', 'Red', 0, 255, 1], ['g', 'Green', 0, 255, 1], ['b', 'Blue', 0, 255, 1]],
    hsl: [['h', 'Hue', 0, 360, 1], ['s', 'Saturation %', 0, 100, 1], ['l', 'Lightness %', 0, 100, 1]],
    hsv: [['h', 'Hue', 0, 360, 1], ['s', 'Saturation %', 0, 100, 1], ['v', 'Value %', 0, 100, 1]],
    hwb: [['h', 'Hue', 0, 360, 1], ['w', 'Whiteness %', 0, 100, 1], ['b', 'Blackness %', 0, 100, 1]],
    lab: [['L', 'Lightness', 0, 100, 0.1], ['a', 'a', -128, 128, 0.1], ['b', 'b', -128, 128, 0.1]],
    lch: [['L', 'Lightness', 0, 100, 0.1], ['C', 'Chroma', 0, 150, 0.1], ['H', 'Hue', 0, 360, 0.1]],
    oklab: [['L', 'Lightness', 0, 1, 0.001], ['a', 'a', -0.4, 0.4, 0.001], ['b', 'b', -0.4, 0.4, 0.001]],
    oklch: [['L', 'Lightness', 0, 1, 0.001], ['C', 'Chroma', 0, 0.4, 0.001], ['H', 'Hue', 0, 360, 0.1]],
    cmyk: [['c', 'Cyan %', 0, 100, 1], ['m', 'Magenta %', 0, 100, 1], ['y', 'Yellow %', 0, 100, 1], ['k', 'Black %', 0, 100, 1]],
  };
  // channels(c, space) -> { key: number } in the units CHANNELS uses.
  function channels(c, space) {
    const g = clampRgb(c);
    const P = (x) => round(x * 100, 2);
    switch (space) {
      case 'rgb': return { r: round(g.r * 255, 2), g: round(g.g * 255, 2), b: round(g.b * 255, 2) };
      case 'hsl': { const x = rgbToHsl(g); return { h: round(x.h, 2), s: P(x.s), l: P(x.l) }; }
      case 'hsv': { const x = rgbToHsv(g); return { h: round(x.h, 2), s: P(x.s), v: P(x.v) }; }
      case 'hwb': { const x = rgbToHwb(g); return { h: round(x.h, 2), w: P(x.w), b: P(x.b) }; }
      case 'lab': { const x = rgbToLab(c); return { L: round(x.L, 2), a: round(x.a, 2), b: round(x.b, 2) }; }
      case 'lch': { const x = rgbToLch(c); return { L: round(x.L, 2), C: round(x.C, 2), H: round(x.H, 2) }; }
      case 'oklab': { const x = rgbToOklab(c); return { L: round(x.L, 4), a: round(x.a, 4), b: round(x.b, 4) }; }
      case 'oklch': { const x = rgbToOklch(c); return { L: round(x.L, 4), C: round(x.C, 4), H: round(x.H, 2) }; }
      case 'cmyk': { const x = rgbToCmyk(g); return { c: P(x.c), m: P(x.m), y: P(x.y), k: P(x.k) }; }
      default: return {};
    }
  }
  function fromChannels(v, space, a = 1) {
    const q = (x) => x / 100;
    switch (space) {
      case 'rgb': return { r: v.r / 255, g: v.g / 255, b: v.b / 255, a };
      case 'hsl': return hslToRgb({ h: v.h, s: q(v.s), l: q(v.l) }, a);
      case 'hsv': return hsvToRgb({ h: v.h, s: q(v.s), v: q(v.v) }, a);
      case 'hwb': return hwbToRgb({ h: v.h, w: q(v.w), b: q(v.b) }, a);
      case 'lab': return labToRgb({ L: v.L, a: v.a, b: v.b }, a);
      case 'lch': return lchToRgb({ L: v.L, C: Math.max(0, v.C), H: v.H }, a);
      case 'oklab': return oklabToRgb({ L: v.L, a: v.a, b: v.b }, a);
      case 'oklch': return oklchToRgb({ L: v.L, C: Math.max(0, v.C), H: v.H }, a);
      case 'cmyk': return cmykToRgb({ c: q(v.c), m: q(v.m), y: q(v.y), k: q(v.k) }, a);
      default: return null;
    }
  }

  // ---------- A tonal palette from one seed colour ----------
  // Accent keeps the seed hue, lifted to stay readable on the dark control-room background;
  // glow is the seed hue turned 150 degrees in OKLCH; on-colours pick the side with more contrast.
  function seedPalette(seedText) {
    const p = parse(seedText);
    if (!p) return null;
    const s = toGamut(Object.assign({}, p.color, { a: 1 }));
    const o = rgbToOklch(s);
    const acc = toGamut(oklchToRgb({ L: clamp(o.L, 0.66, 0.86), C: o.C, H: o.H }));
    const glow = toGamut(oklchToRgb({ L: 0.86, C: Math.max(0.12, Math.min(0.22, o.C)), H: mod(o.H + 150, 360) }));
    const black = { r: 0, g: 0, b: 0, a: 1 }; const white = { r: 1, g: 1, b: 1, a: 1 };
    const onAcc = contrast(black, acc) >= contrast(white, acc) ? '#000000' : '#FFFFFF';
    const onAccC = toGamut(oklchToRgb({ L: 0.93, C: Math.min(0.06, o.C), H: o.H }));
    return { seed: toHex(s), accent: toHex(acc), glow: toHex(glow), onAccent: onAcc, accentContainer: toHex8(Object.assign({}, acc, { a: 0.22 })), onAccentContainer: toHex(onAccC) };
  }

  // Readable on-colour (black or white) for any background.
  function onColor(bgText) { const p = parse(bgText); if (!p) return '#000000'; const bg = toGamut(Object.assign({}, p.color, { a: 1 })); return contrast({ r: 0, g: 0, b: 0, a: 1 }, bg) >= contrast({ r: 1, g: 1, b: 1, a: 1 }, bg) ? '#000000' : '#FFFFFF'; }

  return {
    NAMES, SPACES, SPACE_LABELS, CHANNELS,
    parse, format, formatAll, channels, fromChannels, fromHex, toHex, toHex8, toCssHex, nameOf, nearestName,
    rgbToHsv, hsvToRgb, rgbToHsl, hslToRgb, rgbToHwb, hwbToRgb, rgbToLab, labToRgb, rgbToLch, lchToRgb, rgbToOklab, oklabToRgb, rgbToOklch, oklchToRgb, rgbToCmyk, cmykToRgb, rgbToXyz,
    inGamut, clampRgb, toGamut, luminance, contrast, over, grade, seedPalette, onColor, round,
  };
});
