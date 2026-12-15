'use strict';
// Built-in extension "Markdown summary" for the results.summary and export.format hooks.
// Turns run results into a Markdown summary, and into a Markdown report file on export.
// Plain Node, no packages, no network. Protocol: one JSON message per line on stdin and stdout.
const readline = require('readline');

const esc = (s) => String(s == null ? '' : s).replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
const tally = (items, f) => Object.entries(items.reduce((a, i) => { const k = f(i) || 'unknown'; a[k] = (a[k] || 0) + 1; return a; }, {})).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
const when = (ms) => (ms ? new Date(ms).toISOString().replace('T', ' ').slice(0, 16) + ' UTC' : 'unknown');

function heading(p) {
  const kind = p.real ? 'Real run' : 'Dry run';
  const items = p.items || [];
  return [`# ${kind} summary`, '', `- Cloud: ${p.cloud || 'aws'}`, `- Kind: ${p.kind || (p.real ? 'real' : 'dry')}`, `- Started: ${when(p.startedAt)}`, `- Finished: ${when(p.finishedAt)}`, `- Resources: ${items.length}`];
}

function summary(p) {
  const items = Array.isArray(p.items) ? p.items : [];
  const states = tally(items, (i) => i.state);
  const lines = heading(p);
  lines.push('', '## By state', '', '| State | Count |', '| --- | ---: |', ...states.map(([k, v]) => `| ${esc(k)} | ${v} |`));
  lines.push('', '## Busiest regions', '', ...tally(items, (i) => i.region).slice(0, 10).map(([k, v]) => `- ${k}: ${v}`));
  lines.push('', '## Most common types', '', ...tally(items, (i) => i.type).slice(0, 15).map(([k, v]) => `- ${k}: ${v}`));
  if (p.truncated) lines.push('', `_Only the first ${p.truncated.sent} of ${p.truncated.total} resources were included._`);
  const table = { columns: ['Type', 'Count', 'Regions'], rows: tally(items, (i) => i.type).slice(0, 200).map(([t, n]) => [t, n, [...new Set(items.filter((i) => i.type === t).map((i) => i.region))].sort().join(', ').slice(0, 480)]) };
  return { title: `${p.real ? 'Real' : 'Dry'} run: ${items.length} resources`, text: lines.join('\n'), table };
}

function report(p) {
  const items = Array.isArray(p.items) ? p.items : [];
  const lines = heading(p);
  for (const [type] of tally(items, (i) => i.type)) {
    lines.push('', `## ${type}`, '', '| Region | ID | State |', '| --- | --- | --- |');
    for (const i of items.filter((x) => x.type === type)) lines.push(`| ${esc(i.region)} | ${esc(i.id)} | ${esc(i.state)} |`);
  }
  if (p.truncated) lines.push('', `_Only the first ${p.truncated.sent} of ${p.truncated.total} resources were included._`);
  return { text: `${lines.join('\n')}\n`, fileName: 'aws-nuke-report.md', mime: 'text/markdown' };
}

function handle(hook, payload) {
  if (hook === 'results.summary') return summary(payload || {});
  if (hook === 'export.format') {
    if (payload.format !== 'markdown-report') throw new Error(`Unknown export format ${payload.format}.`);
    return report(payload || {});
  }
  throw new Error(`Markdown summary does not handle ${hook}.`);
}

const send = (m) => process.stdout.write(`${JSON.stringify(m)}\n`);
if (require.main === module) {
  const rl = readline.createInterface({ input: process.stdin });
  rl.on('line', (line) => {
    if (!line.trim()) return;
    let msg;
    try { msg = JSON.parse(line); } catch { return; }
    if (msg.type === 'hello') send({ type: 'hello', protocol: 1 });
    else if (msg.type === 'request') {
      try { send({ type: 'response', id: msg.id, result: handle(msg.hook, msg.payload) }); } catch (e) { send({ type: 'response', id: msg.id, error: { message: e.message } }); }
    } else if (msg.type === 'bye') rl.close();
  });
}

module.exports = { handle, summary, report };
