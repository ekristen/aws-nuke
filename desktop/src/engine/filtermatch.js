'use strict';
// Tests keep rules against scanned resources, following the matching rules
// in libnuke's filter package. Used for the live "what does this rule keep" view.
// Works in Node and in the browser (window.FilterMatch).
(function (root) {
  const UNITS = { ns: 1e-6, us: 1e-3, 'µs': 1e-3, ms: 1, s: 1e3, m: 6e4, h: 36e5 };
  function durationMs(v) {
    const s = String(v).trim();
    if (s === '0') return 0;
    const sign = s.startsWith('-') ? -1 : 1;
    const body = s.replace(/^[-+]/, '');
    const re = /(\d+(?:\.\d+)?|\.\d+)(ns|us|µs|ms|s|m|h)/g;
    let total = 0, used = 0, m;
    while ((m = re.exec(body))) { total += parseFloat(m[1]) * UNITS[m[2]]; used += m[0].length; }
    if (!used || used !== body.length) return null;
    return sign * total;
  }
  function parseDate(v) {
    if (/^\d+$/.test(v)) { const n = Number(v); return new Date(n < 1e12 ? n * 1000 : n); }
    const d = new Date(v);
    return isNaN(d) ? null : d;
  }
  function globToRe(g) {
    let re = '^';
    for (const c of g) re += c === '*' ? '.*' : c === '?' ? '.' : c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
    return new RegExp(re + '$');
  }
  function norm(f) { return typeof f === 'string' ? { type: 'exact', value: f } : Object.assign({ type: 'exact' }, f); }
  function subject(f, item) {
    if (!f.property) return item.id;
    const p = item.props || {};
    if (f.property in p) return p[f.property] == null ? '' : String(p[f.property]);
    return '';
  }
  function matchValue(f, o, now) {
    switch (f.type) {
      case 'exact': case '': return f.value === o;
      case 'contains': return o.includes(f.value);
      case 'prefix': return o.startsWith(f.value);
      case 'suffix': return o.endsWith(f.value);
      case 'glob': return globToRe(f.value).test(o);
      case 'regex': return new RegExp(f.value).test(o);
      case 'In': return (f.values || []).includes(o);
      case 'NotIn': return !(f.values || []).includes(o);
      case 'dateOlderThan': case 'dateOlderThanNow': {
        if (!o) return false;
        const d = durationMs(f.value); const t = parseDate(o);
        if (d == null || !t) return false;
        return f.type === 'dateOlderThan' ? t.getTime() + d > now : now + d > t.getTime();
      }
      default: return false;
    }
  }
  // True when the rule keeps the item (the item is filtered out of deletion).
  function keeps(rule, item, now = Date.now()) {
    const f = norm(rule);
    let hit;
    try { hit = matchValue(f, subject(f, item), now); } catch { return false; }
    return f.invert ? !hit : hit;
  }
  // Applies a whole filter map ({ Type: [rules], __global__: [rules] }) to items.
  // With groups on, rules in different groups must all match (AND); within a group any rule may match (OR).
  function apply(filters, items, opts = {}) {
    const now = opts.now || Date.now();
    const out = { kept: [], removed: [], byRule: new Map() };
    for (const item of items) {
      const rules = [...((filters || {}).__global__ || []), ...((filters || {})[item.type] || [])];
      let kept = false;
      if (opts.groups) {
        const groups = {};
        for (const r of rules) { const g = (typeof r === 'object' && r.group) || 'default'; (groups[g] = groups[g] || []).push(r); }
        const names = Object.keys(groups);
        kept = names.length > 0 && names.every((g) => groups[g].some((r) => keeps(r, item, now)));
      } else kept = rules.some((r) => keeps(r, item, now));
      for (const r of rules) if (keeps(r, item, now)) out.byRule.set(r, (out.byRule.get(r) || 0) + 1);
      (kept ? out.kept : out.removed).push(item);
    }
    return out;
  }
  const api = { keeps, apply, durationMs, globToRe };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.FilterMatch = api;
})(typeof window !== 'undefined' ? window : globalThis);
