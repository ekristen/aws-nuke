'use strict';
// Parses aws-nuke output (JSON or text log format) into events the app understands.
const ANSI = /\x1b\[[0-9;]*m/g;
const CODE_STATE = ['would-remove', 'would-remove', 'hold', 'removing', 'waiting', 'waiting', 'failed', 'filtered', 'removed'];
const MSG_STATE = [
  [/^would remove after dependencies/, 'would-remove'],
  [/^would remove/, 'would-remove'],
  [/^waiting for parent removal/, 'hold'],
  [/^triggered remove/, 'removing'],
  [/^waiting on dependencies/, 'waiting'],
  [/^waiting for removal/, 'waiting'],
  [/^failed/, 'failed'],
  [/^filtered/, 'filtered'],
  [/^removed/, 'removed'],
];

function stateFromMessage(msg) {
  for (const [re, st] of MSG_STATE) if (re.test(msg)) return st;
  return null;
}

function parseProps(s) {
  const props = {};
  const re = /([\w:./-]+): "((?:[^"\\]|\\.)*)"/g;
  let m;
  while ((m = re.exec(s))) props[m[1]] = m[2].replace(/\\"/g, '"');
  return props;
}

function parseLine(raw) {
  const line = String(raw).replace(ANSI, '').trimEnd();
  if (!line) return null;
  if (line.startsWith('{')) {
    try {
      const o = JSON.parse(line);
      if (o.type && o.owner !== undefined && o.name !== undefined) {
        const props = {};
        for (const [k, v] of Object.entries(o)) if (k.startsWith('prop:') && !k.startsWith('prop:_')) props[k.slice(5)] = String(v);
        const state = typeof o.state_code === 'number' ? CODE_STATE[o.state_code] : stateFromMessage(o.msg || '');
        return { kind: 'item', region: o.owner, type: o.type, id: o.name, props, state: state || 'unknown', message: o.msg || '', reason: reasonOf(o.msg) };
      }
      return { kind: 'log', level: o.level || 'info', message: o.msg || line, fields: o };
    } catch { /* fall through to text parsing */ }
  }
  const m = /^(\S+) - (\S+) - (.*?) - \[(.*)\] - (.+)$/.exec(line);
  if (m) {
    return { kind: 'item', region: m[1], type: m[2], id: m[3], props: parseProps(m[4]), state: stateFromMessage(m[5]) || 'unknown', message: m[5], reason: reasonOf(m[5]) };
  }
  const scan = /Scan complete: (\d+) total, (\d+) nukeable, (\d+) filtered/.exec(line);
  if (scan) return { kind: 'scan-complete', total: +scan[1], nukeable: +scan[2], filtered: +scan[3] };
  const rem = /Removal requested: (\d+) waiting, (\d+) failed, (\d+) skipped, (\d+) finished/.exec(line);
  if (rem) return { kind: 'progress', waiting: +rem[1], failed: +rem[2], skipped: +rem[3], finished: +rem[4] };
  if (/Nuke complete: (\d+) failed, (\d+) skipped, (\d+) finished/.test(line)) {
    const n = /Nuke complete: (\d+) failed, (\d+) skipped, (\d+) finished/.exec(line);
    return { kind: 'complete', failed: +n[1], skipped: +n[2], finished: +n[3] };
  }
  if (/The above resources would be deleted with the supplied configuration/.test(line)) return { kind: 'dry-run-complete' };
  return { kind: 'log', level: /level=error|error/i.test(line) ? 'error' : 'info', message: line };
}

function reasonOf(msg) {
  if (!msg) return '';
  const p = /\((.*)\)$/.exec(msg);
  if (/^filtered: /.test(msg)) return msg.slice(10);
  return p ? p[1] : '';
}

const isDependencyError = (text) => /DependencyViolation|has dependencies|has a dependent object|in use by|is being used|still (has|contains)|BucketNotEmpty|DeleteConflict|must be (detached|deleted|empty)/i.test(String(text || ''));

class Tracker {
  constructor() { this.items = new Map(); this.summary = { total: 0, nukeable: 0, filtered: 0 }; this.lastProgress = null; this.complete = null; }
  push(ev) {
    if (!ev) return;
    if (ev.kind === 'item') {
      const k = `${ev.region}|${ev.type}|${ev.id}`;
      const prev = this.items.get(k) || {};
      this.items.set(k, Object.assign(prev, ev, { history: [...(prev.history || []), ev.state] }));
    } else if (ev.kind === 'scan-complete') this.summary = ev;
    else if (ev.kind === 'progress') this.lastProgress = ev;
    else if (ev.kind === 'complete') this.complete = ev;
  }
  list() { return [...this.items.values()]; }
  counts() {
    const c = {};
    for (const it of this.items.values()) c[it.state] = (c[it.state] || 0) + 1;
    return c;
  }
}

module.exports = { parseLine, parseProps, isDependencyError, Tracker, CODE_STATE };
