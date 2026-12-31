'use strict';
// Minimal YAML emitter and reader for aws-nuke configs: maps, lists, strings, numbers, booleans.
// The reader covers the block style aws-nuke configs use, plus simple flow lists and maps.
const SAFE = /^[A-Za-z0-9_./@:*-][A-Za-z0-9_ ./@:*-]*$/;
const RESERVED = /^(true|false|yes|no|on|off|null|~|y|n)$/i;

function scalar(v) {
  if (v === null || v === undefined) return 'null';
  if (typeof v === 'boolean' || typeof v === 'number') return String(v);
  const s = String(v);
  if (s === '' || !SAFE.test(s) || RESERVED.test(s) || /^[0-9.+-]+$/.test(s) || /: |\s$|^\s|^[-*&!|>%@`]/.test(s)) return JSON.stringify(s);
  return s;
}

function emit(value, indent = 0) {
  const pad = '  '.repeat(indent);
  if (Array.isArray(value)) {
    if (!value.length) return ' []';
    return value.map((item) => {
      if (item && typeof item === 'object' && !Array.isArray(item)) {
        const keys = Object.keys(item);
        if (!keys.length) return `\n${pad}- {}`;
        const body = emit(item, indent + 1).replace(/^\n\s*/, '');
        return `\n${pad}- ${body}`;
      }
      return `\n${pad}- ${scalar(item)}`;
    }).join('');
  }
  if (value && typeof value === 'object') {
    const keys = Object.keys(value);
    if (!keys.length) return ' {}';
    return keys.map((k) => {
      const v = value[k];
      const key = scalar(k);
      if (v && typeof v === 'object') return `\n${pad}${key}:${emit(v, indent + 1)}`;
      return `\n${pad}${key}: ${scalar(v)}`;
    }).join('');
  }
  return ' ' + scalar(value);
}

function toYaml(obj) {
  return emit(obj, 0).replace(/^\n/, '') + '\n';
}

// ---- Reader ----
function stripComment(line) {
  let q = null;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) { if (c === '\\' && q === '"') i++; else if (c === q) q = null; continue; }
    if (c === '"' || c === "'") q = c;
    else if (c === '#' && (i === 0 || /\s/.test(line[i - 1]))) return line.slice(0, i);
  }
  return line;
}

function splitFlow(s) {
  const parts = [];
  let depth = 0, q = null, cur = '';
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) { cur += c; if (c === '\\' && q === '"') { cur += s[++i]; } else if (c === q) q = null; continue; }
    if (c === '"' || c === "'") { q = c; cur += c; continue; }
    if (c === '[' || c === '{') depth++;
    if (c === ']' || c === '}') depth--;
    if (c === ',' && depth === 0) { parts.push(cur.trim()); cur = ''; continue; }
    cur += c;
  }
  if (cur.trim()) parts.push(cur.trim());
  return parts;
}

function keySplit(s) {
  // Returns [key, rest] for "key: rest" or "key:" outside quotes, else null.
  let q = null;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) { if (c === '\\' && q === '"') i++; else if (c === q) q = null; continue; }
    if ((c === '"' || c === "'") && i === 0) { q = c; continue; }
    if (c === ':' && (i === s.length - 1 || s[i + 1] === ' ')) return [parseScalar(s.slice(0, i).trim(), true), s.slice(i + 1).trim()];
    if (c === '[' || c === '{') return null;
  }
  return null;
}

function parseScalar(t, asKey) {
  t = t.trim();
  if (t.startsWith('"')) return JSON.parse(t);
  if (t.startsWith("'")) return t.slice(1, -1).replace(/''/g, "'");
  if (asKey) return t;
  if (t.startsWith('[')) return splitFlow(t.slice(1, -1)).map((x) => parseScalar(x));
  if (t.startsWith('{')) {
    const o = {};
    for (const part of splitFlow(t.slice(1, -1))) { const kv = keySplit(part); if (kv) o[kv[0]] = kv[1] === '' ? null : parseScalar(kv[1]); }
    return o;
  }
  if (t === '' || t === '~' || t === 'null') return null;
  if (/^(true|yes|on)$/i.test(t)) return true;
  if (/^(false|no|off)$/i.test(t)) return false;
  if (/^-?\d+(\.\d+)?$/.test(t) && !/^0\d/.test(t) && t.length < 12) return Number(t);
  return t;
}

function parseYaml(text) {
  const lines = [];
  String(text).replace(/\r/g, '').split('\n').forEach((raw, n) => {
    if (/^\s*(---|\.\.\.)\s*$/.test(raw)) return;
    if (/\t/.test(raw.match(/^\s*/)[0])) throw new Error(`Line ${n + 1}: tabs are not allowed for indentation.`);
    const s = stripComment(raw).replace(/\s+$/, '');
    if (!s.trim()) return;
    lines.push({ indent: s.match(/^ */)[0].length, text: s.trim(), n: n + 1 });
  });
  let i = 0;
  function block(indent) {
    if (i >= lines.length) return null;
    const first = lines[i];
    if (first.indent < indent) return null;
    const ind = first.indent;
    if (first.text.startsWith('- ') || first.text === '-') {
      const arr = [];
      while (i < lines.length && lines[i].indent === ind && (lines[i].text.startsWith('- ') || lines[i].text === '-')) {
        const ln = lines[i];
        const rest = ln.text === '-' ? '' : ln.text.slice(2).trim();
        i++;
        if (!rest) { arr.push(block(ind + 1)); continue; }
        const kv = keySplit(rest);
        if (kv) {
          // A map that starts on the dash line; its other keys sit at dash indent + 2.
          lines.splice(i, 0, { indent: ind + 2, text: rest, n: ln.n });
          arr.push(mapBlock(ind + 2));
        } else arr.push(parseScalar(rest));
      }
      return arr;
    }
    return mapBlock(ind);
  }
  function mapBlock(ind) {
    const obj = {};
    while (i < lines.length && lines[i].indent === ind) {
      const ln = lines[i];
      if (ln.text.startsWith('- ')) break;
      const kv = keySplit(ln.text);
      if (!kv) throw new Error(`Line ${ln.n}: expected "key: value".`);
      i++;
      const [k, rest] = kv;
      if (rest === '') {
        const nxt = lines[i];
        if (nxt && (nxt.indent > ind || (nxt.indent === ind && nxt.text.startsWith('- ')))) obj[k] = block(nxt.indent);
        else obj[k] = null;
      } else if (rest === '|' || rest === '>') throw new Error(`Line ${ln.n}: block text is not supported here.`);
      else obj[k] = parseScalar(rest);
    }
    if (i < lines.length && lines[i].indent > ind) throw new Error(`Line ${lines[i].n}: unexpected indentation.`);
    return obj;
  }
  const out = block(0);
  if (i < lines.length) throw new Error(`Line ${lines[i].n}: could not read this line.`);
  return out || {};
}

module.exports = { toYaml, scalar, parseYaml };
