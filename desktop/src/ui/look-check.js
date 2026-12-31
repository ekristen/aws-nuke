'use strict';
// Pure checks and builders for the appearance editor and the logo editor. No DOM access except
// through the small element-like objects passed in, so this works in the browser
// (window.LookCheck), in the logo decoder Web Worker (importScripts) and under node (require).
(function (root, f) { if (typeof module === 'object' && module.exports) module.exports = f(); else root.LookCheck = f(); })(typeof self !== 'undefined' ? self : this, function () {
  // ---------- Uploaded logo images ----------
  const IMAGE_LIMITS = { maxBytes: 5 * 1024 * 1024, maxSide: 4096, maxPixels: 16000000 };
  const TYPES = { png: 'image/png', jpeg: 'image/jpeg', webp: 'image/webp' };

  const u32 = (b, i) => ((b[i] << 24) >>> 0) + (b[i + 1] << 16) + (b[i + 2] << 8) + b[i + 3];
  const u24le = (b, i) => b[i] | (b[i + 1] << 8) | (b[i + 2] << 16);
  const u16le = (b, i) => b[i] | (b[i + 1] << 8);
  const ascii = (b, i, n) => String.fromCharCode(...b.slice(i, i + n));

  // Which format the bytes really are, from their signature only (never the file name).
  function sniff(b) {
    if (b.length >= 8 && b[0] === 0x89 && ascii(b, 1, 3) === 'PNG' && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a) return 'png';
    if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpeg';
    if (b.length >= 12 && ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 4) === 'WEBP') return 'webp';
    if (b.length >= 6 && (ascii(b, 0, 6) === 'GIF87a' || ascii(b, 0, 6) === 'GIF89a')) return 'gif';
    if (b.length >= 2 && b[0] === 0x42 && b[1] === 0x4d) return 'bmp';
    if (b.length >= 5 && /^\s*<(\?xml|svg)/i.test(ascii(b, 0, Math.min(64, b.length)))) return 'svg';
    return 'unknown';
  }

  // PNG: IHDR gives the size and colour type; acTL before IDAT means an animated PNG.
  function pngInfo(b) {
    if (b.length < 33 || ascii(b, 12, 4) !== 'IHDR') return { error: 'The PNG header is damaged.' };
    const width = u32(b, 16); const height = u32(b, 20); const colorType = b[25];
    let hasAlpha = colorType === 4 || colorType === 6; let animated = false; let sawData = false;
    let i = 8;
    while (i + 8 <= b.length) {
      const len = u32(b, i); const type = ascii(b, i + 4, 4);
      if (type === 'acTL') animated = true;
      if (type === 'tRNS') hasAlpha = true;
      if (type === 'IDAT') { sawData = true; break; }
      if (type === 'IEND') break;
      if (len > b.length) return { error: 'The PNG chunk list is damaged.' };
      i += 12 + len;
    }
    if (!sawData) return { error: 'The PNG has no image data.' };
    return { width, height, hasAlpha, animated };
  }

  // JPEG: walk the markers to the first start-of-frame. JPEG has no transparency.
  function jpegInfo(b) {
    const SOF = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf]);
    let i = 2;
    while (i + 4 <= b.length) {
      if (b[i] !== 0xff) return { error: 'The JPEG markers are damaged.' };
      let m = b[i + 1];
      while (m === 0xff && i + 2 < b.length) { i++; m = b[i + 1]; }
      if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { i += 2; continue; }
      if (m === 0xd9 || m === 0xda) break;
      const len = (b[i + 2] << 8) | b[i + 3];
      if (len < 2) return { error: 'The JPEG markers are damaged.' };
      if (SOF.has(m)) {
        if (i + 9 > b.length) break;
        return { height: (b[i + 5] << 8) | b[i + 6], width: (b[i + 7] << 8) | b[i + 8], hasAlpha: false, animated: false };
      }
      i += 2 + len;
    }
    return { error: 'The JPEG has no frame header.' };
  }

  // WebP: RIFF chunks. VP8X carries the canvas size and the animation and alpha flags;
  // an ANIM chunk anywhere also means animated.
  function webpInfo(b) {
    let i = 12; let info = null; let animated = false; let hasAlpha = false;
    while (i + 8 <= b.length) {
      const type = ascii(b, i, 4); const len = b[i + 4] | (b[i + 5] << 8) | (b[i + 6] << 16) | ((b[i + 7] << 24) >>> 0);
      const d = i + 8;
      if (type === 'VP8X' && d + 10 <= b.length) {
        const flags = b[d];
        if (flags & 0x02) animated = true;
        if (flags & 0x10) hasAlpha = true;
        info = { width: u24le(b, d + 4) + 1, height: u24le(b, d + 7) + 1 };
      } else if (type === 'ANIM' || type === 'ANMF') animated = true;
      else if (type === 'ALPH') hasAlpha = true;
      else if (type === 'VP8 ' && !info && d + 10 <= b.length) {
        if (b[d + 3] !== 0x9d || b[d + 4] !== 0x01 || b[d + 5] !== 0x2a) return { error: 'The WebP frame header is damaged.' };
        info = { width: u16le(b, d + 6) & 0x3fff, height: u16le(b, d + 8) & 0x3fff };
      } else if (type === 'VP8L' && !info && d + 5 <= b.length) {
        if (b[d] !== 0x2f) return { error: 'The WebP lossless header is damaged.' };
        const bits = b[d + 1] | (b[d + 2] << 8) | (b[d + 3] << 16) | ((b[d + 4] << 24) >>> 0);
        info = { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
        if ((bits >>> 28) & 1) hasAlpha = true;
      }
      i = d + len + (len & 1);
    }
    if (!info) return { error: 'The WebP has no image header.' };
    return Object.assign(info, { hasAlpha, animated });
  }

  // checkImage(bytes) -> { ok, type, mime, width, height, hasAlpha, error }.
  // Accepts PNG, JPEG and WebP only, checked by their real signature, never animated.
  function checkImage(bytes, limits) {
    const L = Object.assign({}, IMAGE_LIMITS, limits || {});
    const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    const fail = (error, extra) => Object.assign({ ok: false, error }, extra || {});
    if (!b.length) return fail('The file is empty.');
    if (b.length > L.maxBytes) return fail(`The file is ${(b.length / 1048576).toFixed(1)} MB. The limit is ${L.maxBytes / 1048576} MB.`);
    const type = sniff(b);
    if (type === 'gif') return fail('GIF images are not accepted. Use PNG, JPEG or WebP.', { type });
    if (!TYPES[type]) return fail(type === 'unknown' ? 'This file is not a PNG, JPEG or WebP image.' : `${type.toUpperCase()} images are not accepted. Use PNG, JPEG or WebP.`, { type });
    const info = type === 'png' ? pngInfo(b) : type === 'jpeg' ? jpegInfo(b) : webpInfo(b);
    if (info.error) return fail(info.error, { type });
    if (info.animated) return fail(type === 'png' ? 'Animated PNG images are not accepted. Use a still image.' : 'Animated WebP images are not accepted. Use a still image.', { type });
    const out = { type, mime: TYPES[type], width: info.width, height: info.height, hasAlpha: !!info.hasAlpha };
    const s = checkSize(info.width, info.height, L);
    if (s) return fail(s, out);
    return Object.assign({ ok: true }, out);
  }
  function checkSize(w, h, limits) {
    const L = Object.assign({}, IMAGE_LIMITS, limits || {});
    if (!(w > 0 && h > 0)) return 'The image has no width or height.';
    if (w > L.maxSide || h > L.maxSide) return `The image is ${w} x ${h} pixels. Each side must be at most ${L.maxSide} pixels.`;
    if (w * h > L.maxPixels) return `The image is ${(w * h / 1e6).toFixed(1)} megapixels. The limit is ${L.maxPixels / 1e6} megapixels.`;
    return '';
  }

  // ---------- Logo crop geometry ----------
  // Where the source image lands in a size x size square. fit 'contain' shows the whole image,
  // 'cover' fills the square. zoom (1 to 4) enlarges from there. The focal point (fx, fy, as
  // fractions of the source) is kept in the centre when it can be without leaving a gap.
  function layout(w, h, size, opts) {
    const o = Object.assign({ fit: 'contain', zoom: 1, fx: 0.5, fy: 0.5 }, opts || {});
    const base = o.fit === 'cover' ? size / Math.min(w, h) : size / Math.max(w, h);
    const scale = base * Math.max(1, Math.min(4, Number(o.zoom) || 1));
    const dw = w * scale; const dh = h * scale;
    const place = (d, f) => {
      if (d <= size) return (size - d) / 2;
      return Math.min(0, Math.max(size - d, size / 2 - f * d));
    };
    return { dx: place(dw, clampF(o.fx)), dy: place(dh, clampF(o.fy)), dw, dh, scale };
  }
  const clampF = (x) => Math.max(0, Math.min(1, Number(x)));
  const LOGO_SIZES = [32, 64, 128, 256];

  // Everything the user should know before a logo is used: upscaling, cropping, flattening.
  function lossReport(src, opts, sizes) {
    const o = Object.assign({ background: 'transparent' }, opts || {});
    const out = [];
    const big = Math.max(...(sizes || LOGO_SIZES));
    const g = layout(src.width, src.height, big, o);
    if (g.scale > 1.001) out.push({ kind: 'upscaled', text: `Upscaled ${g.scale.toFixed(1)} times at ${big} px, so the largest logo may look soft.` });
    const cutW = Math.max(0, g.dw - big) / g.dw; const cutH = Math.max(0, g.dh - big) / g.dh;
    if (cutW > 0.001 || cutH > 0.001) out.push({ kind: 'cropped', text: `About ${Math.round((1 - (1 - cutW) * (1 - cutH)) * 100)}% of the image is cropped away.` });
    if (src.hasAlpha && o.background && o.background !== 'transparent') out.push({ kind: 'flattened', text: `Transparent parts are filled with ${o.background}.` });
    if (src.width !== src.height && o.fit === 'contain' && (o.background === 'transparent' || !o.background) && (Number(o.zoom) || 1) <= 1.001) out.push({ kind: 'letterbox', text: 'The image is not square, so the logo has empty bands at the sides. Nothing is lost.' });
    return out;
  }

  // ---------- Stable element keys ----------
  // Key scheme (the selector an override is stored under):
  //  1. An element with data-ae="name" is keyed [data-ae="name"].
  //  2. Otherwise walk up from the element to the nearest anchor: an element with an id, a
  //     data-setting, data-group or data-route attribute, a role together with an aria-label,
  //     or a page landmark (header, nav, main, aside, footer). The anchor gives the first part:
  //     #id, [data-setting="..."], [data-group="..."], [data-route="..."],
  //     [role="..."][aria-label="..."] or the landmark tag with its classes (header.top).
  //     With no anchor, #app is used.
  //  3. When the element is not the anchor itself, its tag and class list are added as a
  //     descendant step: "<anchor> button.btn.outline". State classes that come and go
  //     (on, shine, show, dim, clunk and anything starting look-) are left out so the key
  //     survives re-renders. The same key may match a few look-alike siblings under one anchor,
  //     which keeps edits stable when a screen is drawn again.
  const LANDMARK = /^(header|nav|main|aside|footer)$/i;
  const VOLATILE = /^(on|shine|show|dim|clunk|rip|bad|open|active|focus|hover|calm|look-.*|ae-.*)$/;
  const qa = (v) => `"${String(v).replace(/["\\]/g, '\\$&').replace(/\n/g, ' ')}"`;
  const ident = (s) => String(s).replace(/[^a-zA-Z0-9_-]/g, (ch) => `\\${ch}`).replace(/^(\d)/, '\\3$1 ');
  function anchorOf(el) {
    const g = (k) => (el.getAttribute ? el.getAttribute(k) : null);
    if (g('data-ae')) return `[data-ae=${qa(g('data-ae'))}]`;
    if (el.id && el.id !== 'app') return `#${ident(el.id)}`;
    if (el.id === 'app') return '#app';
    for (const k of ['data-setting', 'data-group', 'data-route']) if (g(k)) return `[${k}=${qa(g(k))}]`;
    if (g('role') && g('aria-label')) return `[role=${qa(g('role'))}][aria-label=${qa(g('aria-label'))}]`;
    if (LANDMARK.test(String(el.tagName || ''))) return stepOf(el);
    return null;
  }
  function stepOf(el) {
    const cls = [...(el.classList || [])].filter((c) => !VOLATILE.test(c)).map((c) => `.${ident(c)}`).join('');
    return `${String(el.tagName || 'div').toLowerCase()}${cls}`;
  }
  function elementKey(el) {
    if (!el) return null;
    const own = el.getAttribute && el.getAttribute('data-ae');
    if (own) return `[data-ae=${qa(own)}]`;
    let cur = el;
    while (cur) {
      const a = anchorOf(cur);
      if (a) return cur === el ? a : `${a} ${stepOf(el)}`;
      cur = cur.parentElement;
    }
    return `#app ${stepOf(el)}`;
  }

  // ---------- Overrides: validation and CSS ----------
  const STATES = ['normal', 'hover', 'focus', 'active', 'disabled'];
  const STATE_LABELS = { normal: 'Normal', hover: 'Hover', focus: 'Keyboard focus', active: 'Pressed', disabled: 'Disabled' };
  const ANIMS = ['none', 'fade', 'slide', 'zoom', 'pulse', 'glow'];
  const EASINGS = ['ease', 'ease-in', 'ease-out', 'ease-in-out', 'linear', 'cubic-bezier(.2,1,.3,1)'];
  const COLOR = /^(#[0-9a-fA-F]{3,8}|[a-zA-Z]{3,24}|(rgba?|hsla?|hwb|lab|lch|oklab|oklch)\([-+0-9.%,\s/a-z]{1,80}\))$/;
  const LEN = /^-?\d{1,4}(\.\d{1,3})?(px|em|rem|%)?$/;
  const PROPS = {
    'font-family': (v) => /^[a-zA-Z0-9 ,"'_-]{1,160}$/.test(v),
    'font-size': (v) => /^\d{1,3}(\.\d{1,2})?px$/.test(v) && parseFloat(v) >= 6 && parseFloat(v) <= 160,
    'font-weight': (v) => /^[1-9]00$/.test(v),
    'font-style': (v) => ['normal', 'italic'].includes(v),
    'letter-spacing': (v) => /^-?\d{1,2}(\.\d{1,2})?px$/.test(v),
    'line-height': (v) => /^\d(\.\d{1,2})?$/.test(v) && parseFloat(v) >= 0.6 && parseFloat(v) <= 4,
    'text-transform': (v) => ['none', 'uppercase', 'lowercase', 'capitalize'].includes(v),
    color: (v) => COLOR.test(v),
    'background-color': (v) => COLOR.test(v),
    'border-color': (v) => COLOR.test(v),
    'border-width': (v) => /^\d{1,2}px$/.test(v),
    'border-style': (v) => ['none', 'solid', 'dashed', 'dotted', 'double', 'groove', 'ridge', 'inset', 'outset'].includes(v),
    'border-radius': (v) => LEN.test(v),
    padding: (v) => /^(\d{1,3}px)( \d{1,3}px){0,3}$/.test(v),
    'box-shadow': (v) => v === 'none' || /^(inset )?-?\d{1,3}px -?\d{1,3}px \d{1,3}px -?\d{1,3}px (#[0-9a-fA-F]{3,8}|[a-zA-Z]{3,24}|(rgba?|hsla?)\([-+0-9.%,\s/]{1,60}\))$/.test(v),
  };
  function checkSelector(sel) {
    return typeof sel === 'string' && sel.length > 0 && sel.length <= 400 && !/[{};<>]|\/\*|@/.test(sel) && /^(#|\[|(header|nav|main|aside|footer)([.\s]|$))/.test(sel);
  }
  function checkAnim(a) {
    if (a == null) return '';
    if (typeof a !== 'object') return 'animation is not an object';
    if (!ANIMS.includes(a.name)) return `animation "${a.name}" is not one of ${ANIMS.join(', ')}`;
    const n = (x, lo, hi) => typeof x === 'number' && x >= lo && x <= hi;
    if (!n(a.duration, 50, 10000)) return 'animation duration must be 50 to 10000 ms';
    if (!n(a.delay, 0, 10000)) return 'animation delay must be 0 to 10000 ms';
    if (!EASINGS.includes(a.easing)) return `animation easing "${a.easing}" is not allowed`;
    if (!(a.iterations === 'infinite' || n(a.iterations, 1, 20))) return 'animation iterations must be 1 to 20 or infinite';
    return '';
  }
  // validateEntry(entry) -> list of problems (empty when fine).
  function validateEntry(e, where) {
    const errs = [];
    const at = where ? `${where}: ` : '';
    if (!e || typeof e !== 'object' || Array.isArray(e)) return [`${at}entry is not an object`];
    for (const k of Object.keys(e)) if (!['states', 'anim', 'label'].includes(k)) errs.push(`${at}unknown field "${k}"`);
    if (e.label != null && (typeof e.label !== 'string' || e.label.length > 120)) errs.push(`${at}label must be short text`);
    const st = e.states || {};
    if (typeof st !== 'object' || Array.isArray(st)) errs.push(`${at}states is not an object`);
    else for (const [s, props] of Object.entries(st)) {
      if (!STATES.includes(s)) { errs.push(`${at}unknown state "${s}"`); continue; }
      if (!props || typeof props !== 'object' || Array.isArray(props)) { errs.push(`${at}${s} is not an object`); continue; }
      for (const [p, v] of Object.entries(props)) {
        if (!PROPS[p]) errs.push(`${at}property "${p}" is not editable`);
        else if (typeof v !== 'string' || !PROPS[p](v.trim())) errs.push(`${at}${s} ${p} value "${String(v).slice(0, 40)}" is not allowed`);
      }
    }
    const a = checkAnim(e.anim); if (a) errs.push(at + a);
    return errs;
  }
  // validateExport(json) -> { ok, errors, overrides }. All or nothing: any problem rejects the file.
  function validateExport(d) {
    const errors = [];
    if (!d || typeof d !== 'object') return { ok: false, errors: ['The file is not a JSON object.'] };
    if (d.app !== 'material-aws-nuke') errors.push('The file is not from Material AWS Nuke.');
    if (d.kind !== 'appearance') errors.push('The file is not an appearance export.');
    if (d.version !== 1) errors.push(`Version ${d.version} is not supported. This app reads version 1.`);
    if (!d.overrides || typeof d.overrides !== 'object' || Array.isArray(d.overrides)) errors.push('The file has no overrides object.');
    if (errors.length) return { ok: false, errors };
    const keys = Object.keys(d.overrides);
    if (keys.length > 2000) return { ok: false, errors: ['The file has more than 2000 element overrides.'] };
    for (const sel of keys) {
      if (!checkSelector(sel)) { errors.push(`"${sel.slice(0, 60)}" is not an element key this app makes.`); continue; }
      errors.push(...validateEntry(d.overrides[sel], sel.slice(0, 60)));
    }
    return errors.length ? { ok: false, errors } : { ok: true, errors: [], overrides: JSON.parse(JSON.stringify(d.overrides)) };
  }
  const makeExport = (overrides, at) => ({ app: 'material-aws-nuke', kind: 'appearance', version: 1, savedAt: at || new Date().toISOString(), overrides });

  const STATE_SEL = { normal: (s) => s, hover: (s) => `${s}:hover`, focus: (s) => `${s}:focus-visible`, active: (s) => `${s}:active`, disabled: (s) => `${s}:disabled, ${s}[aria-disabled="true"]` };
  // overridesToCss(overrides) -> stylesheet text. Values are checked again here so a bad entry
  // in storage never reaches the page. Animations only run when motion is allowed.
  function overridesToCss(overrides) {
    const out = [];
    for (const [sel, e] of Object.entries(overrides || {})) {
      if (!checkSelector(sel) || !e || typeof e !== 'object') continue;
      for (const s of STATES) {
        const props = e.states && e.states[s];
        if (!props) continue;
        const decl = Object.entries(props).filter(([p, v]) => PROPS[p] && typeof v === 'string' && PROPS[p](v.trim())).map(([p, v]) => `${p}:${v.trim()} !important`);
        if (decl.length) out.push(`${STATE_SEL[s](sel)}{${decl.join(';')}}`);
      }
      if (e.anim && e.anim.name !== 'none' && !checkAnim(e.anim)) {
        const a = e.anim;
        out.push(`@media (prefers-reduced-motion: no-preference){:root:not(.calm-motion) :is(${sel}){animation:look-${a.name} ${a.duration}ms ${a.easing} ${a.delay}ms ${a.iterations} both !important}}`);
      }
    }
    return out.join('\n');
  }

  // Undo and redo over whole snapshots. push() drops the redo branch, the stack keeps `max`.
  function undoStack(max) {
    const limit = max || 100; let past = []; let future = [];
    return {
      push(snap) { past.push(JSON.stringify(snap)); if (past.length > limit) past.shift(); future = []; },
      undo(current) { if (!past.length) return null; future.push(JSON.stringify(current)); return JSON.parse(past.pop()); },
      redo(current) { if (!future.length) return null; past.push(JSON.stringify(current)); return JSON.parse(future.pop()); },
      canUndo: () => past.length > 0, canRedo: () => future.length > 0, clear() { past = []; future = []; },
    };
  }
  // Append-only history capped to the newest `max` entries.
  const appendHistory = (list, entry, max) => (list || []).concat([entry]).slice(-(max || 200));

  return {
    IMAGE_LIMITS, LOGO_SIZES, sniff, checkImage, checkSize, pngInfo, jpegInfo, webpInfo, layout, lossReport,
    elementKey, STATES, STATE_LABELS, ANIMS, EASINGS, PROPS, checkSelector, validateEntry, validateExport, makeExport, overridesToCss, undoStack, appendHistory,
  };
});
