'use strict';
// Pure helpers for the data tools: export encoders (JSON, NDJSON, CSV, TSV, YAML, Markdown,
// HTML, XML, plain text), secret-field stripping, a store-only ZIP writer and reader with
// CRC-32, results-file import validation, the multi-select model used by bulk actions, and
// the small maths behind the live charts. No DOM and no network; runs in the browser and node.
(function (root, f) { if (typeof module === 'object' && module.exports) module.exports = f(); else root.ExportFmt = f(); })(typeof self !== 'undefined' ? self : this, function () {
  const SCHEMA_PREFIX = 'material-aws-nuke';
  const RESULTS_SCHEMA = `${SCHEMA_PREFIX}.results`;
  const RESULTS_VERSION = 1;

  // ---------- Secret stripping ----------
  // Any field whose name looks like it could hold a credential is removed before export.
  const SECRET_NAME = /key|secret|token|passw|pwd|credential|session|cookie|authorization|private/i;
  const SECRET_VALUE = /^(?:AKIA|ASIA|AIDA|AROA)[A-Z0-9]{16}$/;
  const isSecretName = (name) => SECRET_NAME.test(String(name));

  function stripSecrets(records) {
    const removed = new Set();
    let redactedValues = 0;
    const walk = (v, path) => {
      if (Array.isArray(v)) return v.map((x, i) => walk(x, path ? `${path}.${i}` : String(i)));
      if (v && typeof v === 'object') {
        const out = {};
        for (const [k, x] of Object.entries(v)) {
          const p = path ? `${path}.${k}` : k;
          if (isSecretName(k)) { removed.add(p.replace(/\.\d+(?=\.|$)/g, '.*')); continue; }
          out[k] = walk(x, p);
        }
        return out;
      }
      if (typeof v === 'string' && SECRET_VALUE.test(v)) { redactedValues++; return '[removed: looked like an access key id]'; }
      return v;
    };
    const out = (records || []).map((r) => walk(r, ''));
    return { records: out, removed: [...removed].sort(), redactedValues };
  }

  // ---------- Flattening ----------
  function flatten(obj, prefix, out) {
    out = out || {};
    if (Array.isArray(obj)) {
      if (!obj.length && prefix) out[prefix] = '';
      obj.forEach((v, i) => flatten(v, prefix ? `${prefix}.${i}` : String(i), out));
    } else if (obj && typeof obj === 'object' && !(obj instanceof Date)) {
      const keys = Object.keys(obj);
      if (!keys.length && prefix) out[prefix] = '';
      for (const k of keys) flatten(obj[k], prefix ? `${prefix}.${k}` : k, out);
    } else if (prefix) out[prefix] = obj instanceof Date ? obj.toISOString() : obj;
    else out.value = obj;
    return out;
  }
  function columns(flat) {
    const seen = new Set();
    const cols = [];
    for (const r of flat) for (const k of Object.keys(r)) if (!seen.has(k)) { seen.add(k); cols.push(k); }
    return cols;
  }
  const cell = (v) => (v == null ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v));
  const join = (lines, eol) => lines.join(eol) + eol;
  const headerInfo = (o) => ({ schema: (o.schema && o.schema.name) || `${SCHEMA_PREFIX}.export`, version: (o.schema && o.schema.version) || 1, exported: o.exported || new Date().toISOString(), title: o.title || '' });

  // ---------- Encoders ----------
  function json(records, o = {}) {
    const hd = headerInfo(o);
    const doc = { schema: hd.schema, schemaVersion: hd.version, exported: hd.exported, title: hd.title, encoding: 'UTF-8', count: records.length };
    if (o.meta) doc.meta = o.meta;
    doc.records = records;
    return JSON.stringify(doc, null, 2).split('\n').join(o.eol || '\n') + (o.eol || '\n');
  }
  function ndjson(records, o = {}) { return join(records.map((r) => JSON.stringify(r)), o.eol || '\n'); }

  const FORMULA = /^[=+\-@\t\r]/;
  function csvField(v, guard) {
    let s = cell(v);
    if (guard && FORMULA.test(s)) s = `'${s}`;
    return /[",\r\n]|^\s|\s$/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  }
  function csv(records, o = {}) {
    const flat = records.map((r) => flatten(r));
    const cols = o.columns || columns(flat);
    const guard = o.guardFormulas !== false;
    return join([cols.map((c) => csvField(c, guard)).join(','), ...flat.map((r) => cols.map((c) => csvField(r[c], guard)).join(','))], o.eol || '\r\n');
  }
  const tsvField = (v) => cell(v).replace(/\\/g, '\\\\').replace(/\t/g, '\\t').replace(/\r/g, '\\r').replace(/\n/g, '\\n');
  function tsv(records, o = {}) {
    const flat = records.map((r) => flatten(r));
    const cols = o.columns || columns(flat);
    return join([cols.map(tsvField).join('\t'), ...flat.map((r) => cols.map((c) => tsvField(r[c])).join('\t'))], o.eol || '\n');
  }

  // YAML 1.2 (and safe for 1.1 readers): quote anything a reader could take as another type.
  const YAML_PLAIN_BAD = /^(?:[-?:,[\]{}#&*!|>'"%@`]|\s)|\s$|: |\s#|[\u0000-\u001f\u007f\u2028\u2029]|:$/;
  const YAML_RESERVED = /^(?:~|null|true|false|yes|no|on|off|y|n)$/i;
  const YAML_NUMBERLIKE = /^[-+]?(?:\d[\d_]*(?:\.\d*)?(?:e[-+]?\d+)?|\.\d+(?:e[-+]?\d+)?|\.inf|\.nan|0x[0-9a-f]+|0o[0-7]+|0b[01]+|\d+(?::\d+)+)$/i;
  const YAML_DATELIKE = /^\d{4}-\d\d?-\d\d?/;
  const yq = (s) => JSON.stringify(s).replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
  function yamlScalar(v) {
    if (v == null) return 'null';
    if (typeof v === 'boolean') return v ? 'true' : 'false';
    if (typeof v === 'number') return Number.isFinite(v) ? String(v) : v !== v ? '.nan' : v > 0 ? '.inf' : '-.inf';
    if (v instanceof Date) return yq(v.toISOString());
    const s = String(v);
    if (s === '' || YAML_PLAIN_BAD.test(s) || YAML_RESERVED.test(s) || YAML_NUMBERLIKE.test(s) || YAML_DATELIKE.test(s) || s === '-' || s === '---' || s === '...') return yq(s);
    return s;
  }
  const isPlainObj = (v) => v && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Date);
  function yamlNode(v, ind) {
    const pad = ' '.repeat(ind);
    if (Array.isArray(v)) {
      if (!v.length) return ' []';
      return '\n' + v.map((x) => {
        if (isPlainObj(x) && Object.keys(x).length) { const body = yamlNode(x, ind + 2).replace(/^\n/, ''); return `${pad}- ${body.slice(ind + 2)}`; }
        if (Array.isArray(x) && x.length) return `${pad}-${yamlNode(x, ind + 2)}`;
        return `${pad}-${yamlNode(x, ind + 2)}`;
      }).join('\n');
    }
    if (isPlainObj(v)) {
      const keys = Object.keys(v);
      if (!keys.length) return ' {}';
      return '\n' + keys.map((k) => `${pad}${yamlScalar(k)}:${yamlNode(v[k], ind + 2)}`).join('\n');
    }
    return ' ' + yamlScalar(v);
  }
  function yaml(records, o = {}) {
    const hd = headerInfo(o);
    const eol = o.eol || '\n';
    const head = [`# schema: ${hd.schema}`, `# schemaVersion: ${hd.version}`, `# exported: ${hd.exported}`, '# encoding: UTF-8'];
    if (hd.title) head.push(`# title: ${hd.title.replace(/[\r\n]+/g, ' ')}`);
    const body = records.length ? yamlNode(records, 0).replace(/^\n/, '') : '[]';
    return (head.join('\n') + '\n' + body).split('\n').join(eol) + eol;
  }

  const mdCell = (v) => cell(v).replace(/\\/g, '\\\\').replace(/\|/g, '\\|').replace(/\r?\n|\r/g, '<br>');
  function markdown(records, o = {}) {
    const hd = headerInfo(o);
    const flat = records.map((r) => flatten(r));
    const cols = o.columns || columns(flat);
    const lines = [`<!-- schema: ${hd.schema} · schemaVersion: ${hd.version} · exported: ${hd.exported} -->`];
    if (hd.title) lines.push('', `# ${mdCell(hd.title)}`);
    lines.push('');
    if (!cols.length) lines.push('_No records._');
    else {
      lines.push(`| ${cols.map(mdCell).join(' | ')} |`, `| ${cols.map(() => '---').join(' | ')} |`);
      for (const r of flat) lines.push(`| ${cols.map((c) => mdCell(r[c])).join(' | ')} |`);
    }
    return join(lines, o.eol || '\n');
  }

  const htmlEsc = (s) => cell(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  function html(records, o = {}) {
    const hd = headerInfo(o);
    const flat = records.map((r) => flatten(r));
    const cols = o.columns || columns(flat);
    const title = hd.title || 'Export';
    const lines = ['<!doctype html>', '<html lang="en">', '<head>', '<meta charset="utf-8">', `<meta name="schema" content="${htmlEsc(hd.schema)}">`, `<meta name="schema-version" content="${htmlEsc(hd.version)}">`, `<meta name="exported" content="${htmlEsc(hd.exported)}">`,
      `<title>${htmlEsc(title)}</title>`, '<style>body{font:14px system-ui,sans-serif;margin:24px}table{border-collapse:collapse}th,td{border:1px solid #999;padding:4px 8px;text-align:left;vertical-align:top}th{background:#eee}</style>', '</head>', '<body>',
      `<h1>${htmlEsc(title)}</h1>`, `<p>${records.length} record${records.length === 1 ? '' : 's'}, exported ${htmlEsc(hd.exported)}.</p>`, '<table>',
      `<thead><tr>${cols.map((c) => `<th scope="col">${htmlEsc(c)}</th>`).join('')}</tr></thead>`, '<tbody>'];
    for (const r of flat) lines.push(`<tr>${cols.map((c) => `<td>${htmlEsc(r[c])}</td>`).join('')}</tr>`);
    lines.push('</tbody>', '</table>', '</body>', '</html>');
    return join(lines, o.eol || '\n');
  }

  // XML 1.0 cannot carry most control characters at all, so they are dropped.
  const xmlText = (s) => cell(s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f￾￿]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;').replace(/\r/g, '&#13;');
  function xmlNode(name, v, ind) {
    const pad = '  '.repeat(ind);
    const attr = name == null ? '' : ` name="${xmlText(name)}"`;
    if (Array.isArray(v)) return [`${pad}<list${attr}>`, ...v.map((x) => xmlNode(null, x, ind + 1)), `${pad}</list>`].join('\n');
    if (isPlainObj(v)) return [`${pad}<map${attr}>`, ...Object.keys(v).map((k) => xmlNode(k, v[k], ind + 1)), `${pad}</map>`].join('\n');
    const type = v == null ? 'null' : typeof v === 'number' ? 'number' : typeof v === 'boolean' ? 'boolean' : 'string';
    return `${pad}<value${attr} type="${type}">${v == null ? '' : xmlText(v)}</value>`;
  }
  function xml(records, o = {}) {
    const hd = headerInfo(o);
    const lines = ['<?xml version="1.0" encoding="UTF-8"?>', `<!-- ${xmlText(hd.title || 'Export').replace(/--/g, '- -')} -->`,
      `<records schema="${xmlText(hd.schema)}" schemaVersion="${xmlText(hd.version)}" exported="${xmlText(hd.exported)}" count="${records.length}">`];
    for (const r of records) lines.push(xmlNode(null, r, 1));
    lines.push('</records>');
    return join(lines.join('\n').split('\n'), o.eol || '\n');
  }

  function text(records, o = {}) {
    const hd = headerInfo(o);
    const lines = [hd.title || 'Export', `Schema ${hd.schema}, version ${hd.version}. Exported ${hd.exported}. ${records.length} record${records.length === 1 ? '' : 's'}.`, ''];
    records.forEach((r, i) => {
      lines.push(`Record ${i + 1}`);
      const flat = flatten(r);
      for (const [k, v] of Object.entries(flat)) lines.push(`  ${k}: ${cell(v).replace(/\r?\n|\r/g, ' ⏎ ')}`);
      lines.push('');
    });
    return join(lines, o.eol || '\n');
  }

  const FORMATS = {
    json: { label: 'JSON', ext: 'json', mime: 'application/json', encode: json, header: true, note: 'Keeps every field, nesting and type. The file starts with the schema name and version, and Results exports can be imported back.' },
    ndjson: { label: 'NDJSON', ext: 'ndjson', mime: 'application/x-ndjson', encode: ndjson, header: false, note: 'One JSON record per line. Keeps nesting and types, but there is no header line, so the schema version is not in the file.' },
    csv: { label: 'CSV', ext: 'csv', mime: 'text/csv', encode: csv, header: false, note: 'Flattens nested objects to dotted columns (props.tag:Name) and turns every value into text, so numbers, true/false and empty versus missing are no longer told apart. No header slot for the schema version.' },
    tsv: { label: 'TSV', ext: 'tsv', mime: 'text/tab-separated-values', encode: tsv, header: false, note: 'Like CSV: dotted columns, all text. Tabs, line breaks and backslashes inside values are written as \\t, \\n and \\\\. No header slot for the schema version.' },
    yaml: { label: 'YAML', ext: 'yaml', mime: 'application/yaml', encode: yaml, header: true, note: 'Keeps nesting and types. Strings that YAML could read as numbers, dates, yes/no or null are quoted. Schema version is in comment lines at the top.' },
    markdown: { label: 'Markdown table', ext: 'md', mime: 'text/markdown', encode: markdown, header: true, note: 'One table with dotted columns, all text. Pipes are escaped and line breaks become <br>. Schema version is in an HTML comment at the top.' },
    html: { label: 'HTML table', ext: 'html', mime: 'text/html', encode: html, header: true, note: 'A standalone page with one table: dotted columns, all text, safely escaped. Schema version is in meta tags.' },
    xml: { label: 'XML', ext: 'xml', mime: 'application/xml', encode: xml, header: true, note: 'Keeps nesting, and each value carries a type attribute. Control characters XML cannot hold are dropped. Schema version is on the root element.' },
    text: { label: 'Plain text', ext: 'txt', mime: 'text/plain', encode: text, header: true, note: 'Readable key: value blocks with dotted keys. Types are lost and line breaks inside values become ⏎. Schema version is on the second line.' },
  };
  function encode(format, records, o) {
    const f = FORMATS[format];
    if (!f) throw new Error(`Unknown export format: ${format}`);
    return f.encode(records, o || {});
  }

  // ---------- UTF-8, CRC-32 and a store-only ZIP ----------
  const utf8 = (s) => (typeof TextEncoder !== 'undefined' ? new TextEncoder().encode(s) : Uint8Array.from(Buffer.from(s, 'utf8')));
  const utf8dec = (b) => (typeof TextDecoder !== 'undefined' ? new TextDecoder('utf-8').decode(b) : Buffer.from(b).toString('utf8'));
  let CRC_TABLE = null;
  function crc32(bytes) {
    if (typeof bytes === 'string') bytes = utf8(bytes);
    if (!CRC_TABLE) {
      CRC_TABLE = new Uint32Array(256);
      for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; CRC_TABLE[n] = c >>> 0; }
    }
    let c = 0xFFFFFFFF;
    for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xFF] ^ (c >>> 8);
    return (c ^ 0xFFFFFFFF) >>> 0;
  }
  function safeZipPath(name) {
    const parts = String(name).replace(/\\/g, '/').split('/').filter((p) => p && p !== '.' && p !== '..');
    const out = parts.map((p) => p.replace(/[\u0000-\u001f<>:"|?*]/g, '_')).join('/');
    if (!out) throw new Error('A file in the archive has no usable name.');
    return out;
  }
  function dosDateTime(d) {
    const y = Math.max(1980, d.getFullYear());
    return { time: (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1), date: ((y - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate() };
  }
  // files: [{ name, data: string | Uint8Array }] -> Uint8Array of a ZIP with no compression.
  function zip(files, when) {
    const dt = dosDateTime(when || new Date());
    const parts = [];
    const central = [];
    let offset = 0;
    const seen = new Set();
    for (const f of files) {
      const name = safeZipPath(f.name);
      if (seen.has(name)) throw new Error(`Two files in the archive are both called ${name}.`);
      seen.add(name);
      const nameB = utf8(name);
      const data = typeof f.data === 'string' ? utf8(f.data) : f.data;
      const crc = crc32(data);
      const lh = new DataView(new ArrayBuffer(30));
      lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(6, 0x0800, true); lh.setUint16(8, 0, true);
      lh.setUint16(10, dt.time, true); lh.setUint16(12, dt.date, true); lh.setUint32(14, crc, true);
      lh.setUint32(18, data.length, true); lh.setUint32(22, data.length, true); lh.setUint16(26, nameB.length, true); lh.setUint16(28, 0, true);
      parts.push(new Uint8Array(lh.buffer), nameB, data);
      const ch = new DataView(new ArrayBuffer(46));
      ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true); ch.setUint16(8, 0x0800, true); ch.setUint16(10, 0, true);
      ch.setUint16(12, dt.time, true); ch.setUint16(14, dt.date, true); ch.setUint32(16, crc, true); ch.setUint32(20, data.length, true); ch.setUint32(24, data.length, true);
      ch.setUint16(28, nameB.length, true); ch.setUint16(30, 0, true); ch.setUint16(32, 0, true); ch.setUint16(34, 0, true); ch.setUint16(36, 0, true);
      ch.setUint32(38, 0, true); ch.setUint32(42, offset, true);
      central.push(new Uint8Array(ch.buffer), nameB);
      offset += 30 + nameB.length + data.length;
      if (offset > 0xFFFFFFFF) throw new Error('The archive would be larger than 4 GB, which a simple ZIP cannot hold.');
    }
    const cdSize = central.reduce((n, b) => n + b.length, 0);
    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true); end.setUint16(4, 0, true); end.setUint16(6, 0, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true);
    end.setUint32(12, cdSize, true); end.setUint32(16, offset, true); end.setUint16(20, 0, true);
    const all = [...parts, ...central, new Uint8Array(end.buffer)];
    const out = new Uint8Array(all.reduce((n, b) => n + b.length, 0));
    let p = 0;
    for (const b of all) { out.set(b, p); p += b.length; }
    return out;
  }
  // Reads a store-only ZIP back (used by the tests and to double-check an archive before saving).
  function unzip(bytes) {
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let e = bytes.length - 22;
    while (e >= 0 && dv.getUint32(e, true) !== 0x06054b50) e--;
    if (e < 0) throw new Error('Not a ZIP file: no end of central directory.');
    const count = dv.getUint16(e + 10, true);
    let p = dv.getUint32(e + 16, true);
    const out = [];
    for (let i = 0; i < count; i++) {
      if (dv.getUint32(p, true) !== 0x02014b50) throw new Error('Broken central directory.');
      const method = dv.getUint16(p + 10, true);
      const crc = dv.getUint32(p + 16, true);
      const size = dv.getUint32(p + 24, true);
      const nlen = dv.getUint16(p + 28, true); const xlen = dv.getUint16(p + 30, true); const clen = dv.getUint16(p + 32, true);
      const lho = dv.getUint32(p + 42, true);
      const name = utf8dec(bytes.subarray(p + 46, p + 46 + nlen));
      if (dv.getUint32(lho, true) !== 0x04034b50) throw new Error(`Broken local header for ${name}.`);
      const lnlen = dv.getUint16(lho + 26, true); const lxlen = dv.getUint16(lho + 28, true);
      const localName = utf8dec(bytes.subarray(lho + 30, lho + 30 + lnlen));
      const data = bytes.subarray(lho + 30 + lnlen + lxlen, lho + 30 + lnlen + lxlen + size);
      out.push({ name, localName, method, crc, size, data, crcOk: crc32(data) === crc, flags: dv.getUint16(lho + 6, true) });
      p += 46 + nlen + xlen + clen;
    }
    return out;
  }

  // ---------- Results files: build and import ----------
  const RESULT_FIELDS = ['region', 'type', 'id', 'state'];
  function resultsDocument(items, meta, o = {}) {
    const clean = stripSecrets(items || []);
    return json(clean.records, Object.assign({}, o, { schema: { name: RESULTS_SCHEMA, version: RESULTS_VERSION }, meta: meta || {} }));
  }
  // Validates the whole file before anything is shown: either every record is good or nothing is applied.
  function importResults(textIn) {
    let doc;
    try { doc = JSON.parse(String(textIn).replace(/^﻿/, '')); } catch (e) { return { ok: false, errors: [`This is not valid JSON: ${e.message}`] }; }
    const errors = [];
    if (!doc || typeof doc !== 'object' || Array.isArray(doc)) return { ok: false, errors: ['The file must hold one JSON object with a records list.'] };
    if (doc.schema !== RESULTS_SCHEMA) errors.push(`The schema is “${doc.schema == null ? 'missing' : doc.schema}”, not ${RESULTS_SCHEMA}. Export it from the Results screen as JSON.`);
    if (doc.schemaVersion !== RESULTS_VERSION) errors.push(`Schema version ${doc.schemaVersion == null ? 'is missing' : doc.schemaVersion + ' is not supported'}; this app reads version ${RESULTS_VERSION}.`);
    if (!Array.isArray(doc.records)) errors.push('The records list is missing.');
    else {
      if (typeof doc.count === 'number' && doc.count !== doc.records.length) errors.push(`The file says ${doc.count} records but holds ${doc.records.length}; it may be cut short.`);
      doc.records.forEach((r, i) => {
        if (errors.length > 20) return;
        if (!r || typeof r !== 'object' || Array.isArray(r)) { errors.push(`Record ${i + 1} is not an object.`); return; }
        for (const f of RESULT_FIELDS) if (typeof r[f] !== 'string' || !r[f]) errors.push(`Record ${i + 1} has no ${f}.`);
        if (r.props != null && (typeof r.props !== 'object' || Array.isArray(r.props))) errors.push(`Record ${i + 1} has props that are not an object.`);
      });
    }
    if (errors.length) return { ok: false, errors };
    const meta = doc.meta && typeof doc.meta === 'object' ? doc.meta : {};
    return { ok: true, meta, exported: doc.exported || '', items: doc.records.map((r) => Object.assign({}, r)) };
  }

  // ---------- Multi-select model for bulk actions ----------
  // order: the visible keys in display order. Keys are strings.
  class Selection {
    constructor() { this.set = new Set(); this.anchor = null; this.focus = null; }
    has(k) { return this.set.has(k); }
    get size() { return this.set.size; }
    keys() { return [...this.set]; }
    toggle(k) { if (this.set.has(k)) this.set.delete(k); else this.set.add(k); this.anchor = k; this.focus = k; return this.set.has(k); }
    // Shift-click: add every key between the anchor and k (inclusive), keeping what was already selected.
    range(order, k) {
      const a = this.anchor != null ? order.indexOf(this.anchor) : -1;
      const b = order.indexOf(k);
      if (b < 0) return;
      if (a < 0) { this.set.add(k); this.anchor = k; this.focus = k; return; }
      const [lo, hi] = a < b ? [a, b] : [b, a];
      for (let i = lo; i <= hi; i++) this.set.add(order[i]);
      this.focus = k;
    }
    // Shift+Arrow: move the focus by one and extend from the anchor.
    extend(order, dir) {
      if (!order.length) return null;
      const cur = this.focus != null ? order.indexOf(this.focus) : -1;
      const next = order[Math.max(0, Math.min(order.length - 1, cur < 0 ? 0 : cur + dir))];
      if (this.anchor == null || order.indexOf(this.anchor) < 0) this.anchor = cur < 0 ? next : order[cur];
      this.range(order, next);
      return next;
    }
    selectAll(keys) { for (const k of keys) this.set.add(k); }
    invert(keys) { for (const k of keys) { if (this.set.has(k)) this.set.delete(k); else this.set.add(k); } }
    clear() { this.set.clear(); this.anchor = null; }
    retain(validKeys) { const v = new Set(validKeys); for (const k of [...this.set]) if (!v.has(k)) this.set.delete(k); }
    counts(visible, matching) {
      const vis = visible.filter((k) => this.set.has(k)).length;
      const mat = matching.filter((k) => this.set.has(k)).length;
      return { selected: this.set.size, visibleSelected: vis, visible: visible.length, matchingSelected: mat, matching: matching.length, hidden: this.set.size - mat };
    }
  }

  // ---------- Chart maths ----------
  function niceStep(span, ticks) {
    const raw = span / Math.max(1, ticks);
    const mag = Math.pow(10, Math.floor(Math.log10(raw || 1)));
    const n = raw / mag;
    return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * mag;
  }
  // A rounded y range that holds every value with a little headroom. Never invents data.
  function niceRange(values, ticks = 4) {
    const v = values.filter((x) => Number.isFinite(x));
    if (!v.length) return { min: 0, max: 1, step: 0.25 };
    let lo = Math.min(...v); let hi = Math.max(...v);
    if (lo >= 0 && lo <= hi * 0.5) lo = 0;
    if (lo === hi) { hi = lo + (Math.abs(lo) || 1); if (lo > 0) lo = 0; }
    const step = niceStep((hi - lo) * 1.08, ticks);
    return { min: Math.floor(lo / step) * step, max: Math.ceil((hi + (hi - lo) * 0.04) / step) * step, step };
  }
  function summarize(points) {
    if (!points.length) return null;
    const vals = points.map((p) => p.v);
    const last = vals[vals.length - 1];
    const ref = vals[Math.max(0, vals.length - 6)];
    const trend = vals.length < 2 || last === ref ? 'steady' : last > ref ? 'rising' : 'falling';
    return { latest: last, min: Math.min(...vals), max: Math.max(...vals), trend, count: vals.length, at: points[points.length - 1].t };
  }
  // Index of the point closest in time to t (points sorted by t).
  function nearest(points, t) {
    if (!points.length) return -1;
    let lo = 0; let hi = points.length - 1;
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (points[mid].t < t) lo = mid; else hi = mid; }
    return Math.abs(points[lo].t - t) <= Math.abs(points[hi].t - t) ? lo : hi;
  }
  // One step of a critically-damped spring: smooth, with momentum, no overshoot runaway.
  function spring(state, target, dt) {
    const k = 120; const d = 2 * Math.sqrt(k) * 0.9;
    const steps = Math.max(1, Math.ceil(dt / 0.016));
    const h = dt / steps;
    for (let i = 0; i < steps; i++) { const a = k * (target - state.x) - d * state.v; state.v += a * h; state.x += state.v * h; }
    if (Math.abs(target - state.x) < 1e-4 && Math.abs(state.v) < 1e-4) { state.x = target; state.v = 0; }
    return state;
  }
  const hms = (t) => { const d = new Date(t); const p = (n) => String(n).padStart(2, '0'); return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`; };

  return { SCHEMA_PREFIX, RESULTS_SCHEMA, RESULTS_VERSION, FORMATS, isSecretName, stripSecrets, flatten, columns, encode, json, ndjson, csv, tsv, yaml, markdown, html, xml, text, utf8, crc32, zip, unzip, safeZipPath, resultsDocument, importResults, Selection, niceRange, summarize, nearest, spring, hms };
});
