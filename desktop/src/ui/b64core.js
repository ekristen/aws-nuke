'use strict';
// Base64 toolkit core: pure functions shared by the browser page, the server and the tests.
// Standard Base64 (RFC 4648 section 4), Base64url (section 5), MIME wrapping, strict and
// lenient decoding with exact error offsets, text encodings, data URLs, file-type detection
// from leading bytes, hex dumps and output names. Nothing here touches the network or disk.
(function (root, f) { if (typeof module === 'object' && module.exports) module.exports = f(); else root.B64 = f(); })(typeof self !== 'undefined' ? self : this, function () {
  const STD = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const URL_SAFE = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  const ENCODINGS = [['utf8', 'UTF-8'], ['utf16le', 'UTF-16 LE'], ['utf16be', 'UTF-16 BE'], ['latin1', 'Latin-1']];
  const MIME_WRAP = 76;

  const lookup = (alpha) => { const t = new Int16Array(128).fill(-1); for (let i = 0; i < 64; i++) t[alpha.charCodeAt(i)] = i; return t; };
  const LSTD = lookup(STD);
  const LURL = lookup(URL_SAFE);

  // Bytes -> Base64 text. opts: { url, pad (default true), wrap (0 = no line breaks), eol }
  function encode(bytes, opts = {}) {
    const alpha = opts.url ? URL_SAFE : STD;
    const pad = opts.pad !== false;
    const n = bytes.length;
    let out = '';
    const parts = [];
    let i = 0;
    for (; i + 2 < n; i += 3) {
      const v = (bytes[i] << 16) | (bytes[i + 1] << 8) | bytes[i + 2];
      out += alpha[(v >> 18) & 63] + alpha[(v >> 12) & 63] + alpha[(v >> 6) & 63] + alpha[v & 63];
      if (out.length > 8192) { parts.push(out); out = ''; }
    }
    if (n - i === 1) { const v = bytes[i] << 16; out += alpha[(v >> 18) & 63] + alpha[(v >> 12) & 63] + (pad ? '==' : ''); }
    else if (n - i === 2) { const v = (bytes[i] << 16) | (bytes[i + 1] << 8); out += alpha[(v >> 18) & 63] + alpha[(v >> 12) & 63] + alpha[(v >> 6) & 63] + (pad ? '=' : ''); }
    parts.push(out);
    const text = parts.join('');
    return opts.wrap ? wrapLines(text, opts.wrap, opts.eol || '\r\n', 0).text : text;
  }

  // Breaks text into lines of `width` characters. `col` is how many characters the current
  // line already holds, so chunks of a stream wrap exactly like one long string.
  function wrapLines(text, width, eol = '\r\n', col = 0) {
    if (!width || width < 1) return { text, col: col + text.length };
    let out = '';
    let i = 0;
    while (i < text.length) {
      if (col === width) { out += eol; col = 0; }
      const take = Math.min(width - col, text.length - i);
      out += text.slice(i, i + take);
      i += take; col += take;
    }
    return { text: out, col };
  }

  const isSpace = (c) => c === 32 || c === 9 || c === 10 || c === 13 || c === 12 || c === 11;

  // Base64 text -> bytes. opts: { url: true | false | 'auto' (default), strict }
  // Strict accepts only the chosen alphabet, with exact padding, and nothing else (no line breaks).
  // Lenient ignores whitespace and line breaks and accepts missing padding.
  // Returns { ok, bytes, variant } or { ok: false, error, offset }.
  function decode(text, opts = {}) {
    const s = String(text);
    const strict = !!opts.strict;
    let mode = opts.url === true ? 'url' : opts.url === false ? 'std' : 'auto';
    if (mode === 'auto') {
      const iStd = s.search(/[+/]/); const iUrl = s.search(/[-_]/);
      if (iStd >= 0 && iUrl >= 0) return { ok: false, error: 'This text mixes the standard alphabet (+ /) with the URL-safe one (- _).', offset: Math.max(iStd, iUrl) };
      mode = iUrl >= 0 ? 'url' : 'std';
    }
    const L = mode === 'url' ? LURL : LSTD;
    const vals = [];
    let padAt = -1;
    let pads = 0;
    for (let i = 0; i < s.length; i++) {
      const c = s.charCodeAt(i);
      if (c === 61) { // '='
        if (padAt < 0) padAt = vals.length;
        pads++;
        if (pads > 2) return { ok: false, error: 'There are more than two padding characters (=).', offset: i };
        continue;
      }
      if (isSpace(c)) { if (strict) return { ok: false, error: c === 10 || c === 13 ? 'Strict decoding does not accept line breaks. Turn strict off for wrapped text.' : 'Strict decoding does not accept spaces.', offset: i }; continue; }
      const v = c < 128 ? L[c] : -1;
      if (v < 0) return { ok: false, error: `The character ${JSON.stringify(s[i])} is not in the ${mode === 'url' ? 'URL-safe' : 'standard'} Base64 alphabet.`, offset: i };
      if (padAt >= 0) return { ok: false, error: 'Padding (=) can only come at the very end.', offset: i };
      vals.push(v);
    }
    const rem = vals.length % 4;
    if (rem === 1) return { ok: false, error: 'The text has one character too many or too few to be Base64.', offset: s.length };
    if (strict) {
      const want = rem === 0 ? 0 : 4 - rem;
      if (pads !== want) return { ok: false, error: want ? `Strict decoding expects ${want} padding character${want === 1 ? '' : 's'} (=) at the end.` : 'This text has padding (=) it does not need.', offset: s.length };
    } else if (pads && rem === 0) return { ok: false, error: 'This text has padding (=) it does not need.', offset: s.length };
    const outLen = Math.floor((vals.length * 3) / 4);
    const bytes = new Uint8Array(outLen);
    let o = 0;
    let i = 0;
    for (; i + 3 < vals.length; i += 4) {
      const v = (vals[i] << 18) | (vals[i + 1] << 12) | (vals[i + 2] << 6) | vals[i + 3];
      bytes[o++] = (v >> 16) & 255; bytes[o++] = (v >> 8) & 255; bytes[o++] = v & 255;
    }
    if (rem === 2) {
      if (strict && (vals[i + 1] & 15)) return { ok: false, error: 'The last character carries bits that do not belong to any byte.', offset: s.length - 1 };
      bytes[o++] = ((vals[i] << 2) | (vals[i + 1] >> 4)) & 255;
    } else if (rem === 3) {
      if (strict && (vals[i + 2] & 3)) return { ok: false, error: 'The last character carries bits that do not belong to any byte.', offset: s.length - 1 };
      bytes[o++] = ((vals[i] << 2) | (vals[i + 1] >> 4)) & 255;
      bytes[o++] = ((vals[i + 1] << 4) | (vals[i + 2] >> 2)) & 255;
    }
    return { ok: true, bytes, variant: mode };
  }

  // ---------- Text encodings ----------
  function textToBytes(str, enc = 'utf8') {
    const s = String(str);
    if (enc === 'utf8') return { ok: true, bytes: new TextEncoder().encode(s) };
    if (enc === 'latin1') {
      const b = new Uint8Array(s.length);
      for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); if (c > 255) return { ok: false, error: `${JSON.stringify(s[i])} cannot be written in Latin-1.`, offset: i }; b[i] = c; }
      return { ok: true, bytes: b };
    }
    if (enc === 'utf16le' || enc === 'utf16be') {
      const b = new Uint8Array(s.length * 2);
      for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); const hi = c >> 8; const lo = c & 255; if (enc === 'utf16le') { b[2 * i] = lo; b[2 * i + 1] = hi; } else { b[2 * i] = hi; b[2 * i + 1] = lo; } }
      return { ok: true, bytes: b };
    }
    return { ok: false, error: `The text encoding ${enc} is not supported.` };
  }
  function bytesToText(bytes, enc = 'utf8') {
    if (enc === 'utf8') {
      try { return { ok: true, text: new TextDecoder('utf-8', { fatal: true }).decode(bytes) }; } catch { return { ok: false, error: 'These bytes are not valid UTF-8 text. Pick another encoding or view them as hex.' }; }
    }
    if (enc === 'latin1') { let t = ''; for (let i = 0; i < bytes.length; i++) t += String.fromCharCode(bytes[i]); return { ok: true, text: t }; }
    if (enc === 'utf16le' || enc === 'utf16be') {
      if (bytes.length % 2) return { ok: false, error: 'UTF-16 text needs an even number of bytes.' };
      let t = '';
      for (let i = 0; i < bytes.length; i += 2) t += String.fromCharCode(enc === 'utf16le' ? bytes[i] | (bytes[i + 1] << 8) : (bytes[i] << 8) | bytes[i + 1]);
      return { ok: true, text: t };
    }
    return { ok: false, error: `The text encoding ${enc} is not supported.` };
  }

  // ---------- Data URLs ----------
  function dataUrl(bytes, mime, params) {
    const p = Object.entries(params || {}).map(([k, v]) => `;${k}=${v}`).join('');
    return `data:${mime || 'application/octet-stream'}${p};base64,${encode(bytes)}`;
  }
  function parseDataUrl(str) {
    const s = String(str).trim();
    const m = /^data:([^,]*),([\s\S]*)$/i.exec(s);
    if (!m) return { ok: false, error: 'This is not a data: URL. It should start with data: and contain a comma.' };
    const head = m[1].split(';').map((x) => x.trim()).filter(Boolean);
    const isB64 = head.length && head[head.length - 1].toLowerCase() === 'base64';
    if (isB64) head.pop();
    const mime = head[0] && head[0].includes('/') ? head.shift().toLowerCase() : 'text/plain';
    const params = {};
    for (const x of head) { const i = x.indexOf('='); if (i > 0) params[x.slice(0, i).toLowerCase()] = x.slice(i + 1); }
    if (!head.length && !m[1].includes('/') && !Object.keys(params).length) params.charset = params.charset || 'US-ASCII';
    if (isB64) {
      const d = decode(m[2], { strict: false });
      if (!d.ok) return { ok: false, error: d.error, offset: d.offset + 5 + m[1].length + 1 };
      return { ok: true, mime, params, base64: true, bytes: d.bytes };
    }
    try { return { ok: true, mime, params, base64: false, bytes: new TextEncoder().encode(decodeURIComponent(m[2])) }; } catch { return { ok: false, error: 'The data in this URL has a broken percent escape.' }; }
  }

  // ---------- File type from the first bytes (bounded: at most 512 bytes are read) ----------
  const SIGS = [
    [[0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 'image/png', 'png', 'image'],
    [[0xff, 0xd8, 0xff], 'image/jpeg', 'jpg', 'image'],
    [[0x47, 0x49, 0x46, 0x38], 'image/gif', 'gif', 'image'],
    [[0x42, 0x4d], 'image/bmp', 'bmp', 'image'],
    [[0x00, 0x00, 0x01, 0x00], 'image/x-icon', 'ico', 'image'],
    [[0x25, 0x50, 0x44, 0x46, 0x2d], 'application/pdf', 'pdf', 'binary'],
    [[0x50, 0x4b, 0x03, 0x04], 'application/zip', 'zip', 'binary'],
    [[0x1f, 0x8b], 'application/gzip', 'gz', 'binary'],
    [[0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c], 'application/x-7z-compressed', '7z', 'binary'],
    [[0x49, 0x44, 0x33], 'audio/mpeg', 'mp3', 'audio'],
    [[0xff, 0xfb], 'audio/mpeg', 'mp3', 'audio'],
    [[0x4f, 0x67, 0x67, 0x53], 'audio/ogg', 'ogg', 'audio'],
    [[0x66, 0x4c, 0x61, 0x43], 'audio/flac', 'flac', 'audio'],
    [[0x1a, 0x45, 0xdf, 0xa3], 'video/webm', 'webm', 'video'],
    [[0x7f, 0x45, 0x4c, 0x46], 'application/x-elf', 'elf', 'binary'],
    [[0x4d, 0x5a], 'application/x-msdownload', 'exe', 'binary'],
  ];
  const at = (b, off, arr) => arr.every((x, i) => b[off + i] === x);
  const ascii = (b, off, s) => at(b, off, [...s].map((c) => c.charCodeAt(0)));
  function detect(bytes) {
    const b = bytes.length > 512 ? bytes.subarray(0, 512) : bytes;
    if (!b.length) return { mime: 'application/octet-stream', ext: 'bin', kind: 'empty' };
    for (const [sig, mime, ext, kind] of SIGS) if (at(b, 0, sig)) return { mime, ext, kind };
    if (ascii(b, 0, 'RIFF') && ascii(b, 8, 'WEBP')) return { mime: 'image/webp', ext: 'webp', kind: 'image' };
    if (ascii(b, 0, 'RIFF') && ascii(b, 8, 'WAVE')) return { mime: 'audio/wav', ext: 'wav', kind: 'audio' };
    if (ascii(b, 4, 'ftyp')) return ascii(b, 8, 'M4A') ? { mime: 'audio/mp4', ext: 'm4a', kind: 'audio' } : { mime: 'video/mp4', ext: 'mp4', kind: 'video' };
    const t = bytesToText(b.length === bytes.length ? b : trimUtf8(b), 'utf8');
    if (t.ok && !/[\u0000-\u0008\u000e-\u001f]/.test(t.text)) {
      const head = t.text.trimStart();
      if (/^<svg[\s>]|^<\?xml[\s\S]*<svg[\s>]/i.test(head)) return { mime: 'image/svg+xml', ext: 'svg', kind: 'text' };
      if (/^[{[]/.test(head)) return { mime: 'application/json', ext: 'json', kind: 'text' };
      if (/^<!doctype html|^<html/i.test(head)) return { mime: 'text/html', ext: 'html', kind: 'text' };
      if (/^%YAML|^---\s|^[A-Za-z_][\w-]*:\s/m.test(head)) return { mime: 'text/yaml', ext: 'yaml', kind: 'text' };
      return { mime: 'text/plain', ext: 'txt', kind: 'text' };
    }
    return { mime: 'application/octet-stream', ext: 'bin', kind: 'binary' };
  }
  // Drops a UTF-8 sequence cut off at the end of a 512-byte sample, so detection is not fooled.
  function trimUtf8(b) {
    let end = b.length;
    for (let k = 1; k <= 3 && end - k >= 0; k++) { const c = b[end - k]; if ((c & 0xc0) === 0xc0) { end -= k; break; } if ((c & 0x80) === 0) break; }
    return b.subarray(0, end);
  }
  const EXT_MIME = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml', pdf: 'application/pdf', json: 'application/json', txt: 'text/plain', yaml: 'text/yaml', yml: 'text/yaml', html: 'text/html', mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', mp4: 'video/mp4', webm: 'video/webm', zip: 'application/zip', csv: 'text/csv' };
  const MIME_EXT = Object.fromEntries(Object.entries(EXT_MIME).map(([e, m]) => [m, e]));

  // What kind of thing was pasted: a data: URL, Base64, Base64url, or plain text.
  function sniff(text) {
    const s = String(text).trim();
    if (!s) return { kind: 'empty' };
    if (/^data:[^,]*,/i.test(s)) return { kind: 'dataurl' };
    // Words are not Base64: spaces inside a line, very short text, or text without the
    // digits, mixed case or padding real Base64 almost always has, read as plain text.
    if (/[ \t]/.test(s.replace(/\r?\n/g, ''))) return { kind: 'text' };
    const compact = s.replace(/\s+/g, '');
    const looks = /=$/.test(compact) || /[0-9+/_-]/.test(compact) || (/[a-z]/.test(compact) && /[A-Z]/.test(compact) && compact.length % 4 === 0);
    if (compact.length < 8 || !looks) return { kind: 'text' };
    if (compact.length >= 4 && /^[A-Za-z0-9+/]+={0,2}$/.test(compact) && compact.replace(/=+$/, '').length % 4 !== 1) return { kind: 'base64', variant: 'std', strictOk: decode(s, { strict: true, url: false }).ok };
    if (compact.length >= 4 && /^[A-Za-z0-9_-]+={0,2}$/.test(compact) && /[-_]/.test(compact) && compact.replace(/=+$/, '').length % 4 !== 1) return { kind: 'base64', variant: 'url', strictOk: decode(s, { strict: true, url: true }).ok };
    return { kind: 'text' };
  }

  function hexDump(bytes, max = 4096) {
    const n = Math.min(bytes.length, max);
    const lines = [];
    for (let o = 0; o < n; o += 16) {
      const row = bytes.subarray(o, Math.min(o + 16, n));
      const hex = [...row].map((x) => x.toString(16).padStart(2, '0'));
      const left = hex.slice(0, 8).join(' '); const right = hex.slice(8).join(' ');
      const asc = [...row].map((x) => (x >= 32 && x < 127 ? String.fromCharCode(x) : '.')).join('');
      lines.push(`${o.toString(16).padStart(8, '0')}  ${left.padEnd(23)}  ${right.padEnd(23)}  |${asc}|`);
    }
    if (bytes.length > n) lines.push(`… ${bytes.length - n} more bytes not shown`);
    return lines.join('\n');
  }

  // Length of the Base64 text for n bytes.
  function encodedLength(n, opts = {}) {
    const core = opts.pad === false ? Math.ceil((n * 4) / 3) : Math.ceil(n / 3) * 4;
    if (!opts.wrap || !core) return core;
    const breaks = Math.ceil(core / opts.wrap) - 1;
    return core + breaks * (opts.eol || '\r\n').length;
  }

  // Output file names: report.pdf -> report.pdf.base64.txt, and back again.
  function encodedName(name) { return `${name}.base64.txt`; }
  function decodedName(name, det, mime) {
    const base = String(name);
    if (/\.base64\.txt$/i.test(base)) return { name: base.replace(/\.base64\.txt$/i, ''), from: 'name' };
    const stem = base.replace(/\.(b64|base64|txt)$/i, '');
    if (mime && MIME_EXT[mime]) return { name: `${stem}.${MIME_EXT[mime]}`, from: 'mime' };
    if (det && det.ext && det.ext !== 'bin' && det.kind !== 'empty') return { name: `${stem}.${det.ext}`, from: 'signature' };
    return { name: `${stem}.bin`, from: 'fallback' };
  }
  // report.pdf -> report (1).pdf when taken. exists(name) -> bool. Keeps a double extension like .base64.txt whole.
  function uniqueName(name, exists) {
    if (!exists(name)) return name;
    const m = /^(.*?)((?:\.base64)?\.[^.\\/]+)?$/.exec(name);
    const stem = m[1] || name; const ext = m[2] || '';
    for (let i = 1; i < 10000; i++) { const n = `${stem} (${i})${ext}`; if (!exists(n)) return n; }
    throw new Error('Could not find a free file name.');
  }

  const fmtBytes = (n) => (n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} KiB` : n < 1073741824 ? `${(n / 1048576).toFixed(1)} MiB` : `${(n / 1073741824).toFixed(2)} GiB`);

  return { STD, URL_SAFE, ENCODINGS, MIME_WRAP, EXT_MIME, encode, decode, wrapLines, textToBytes, bytesToText, dataUrl, parseDataUrl, detect, sniff, hexDump, encodedLength, encodedName, decodedName, uniqueName, fmtBytes };
});
