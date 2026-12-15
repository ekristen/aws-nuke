'use strict';
// Sample extension for Material AWS Nuke, written in plain Node with no packages.
// It handles the plan.review hook: it counts planned deletions per region.
//
// The protocol is newline-delimited JSON over standard input and output:
//   app -> extension  {"type":"hello","protocol":1,...}
//   extension -> app  {"type":"hello","protocol":1}
//   app -> extension  {"type":"request","id":"r1","hook":"plan.review","payload":{...}}
//   extension -> app  {"type":"response","id":"r1","result":{...}}
//   app -> extension  {"type":"bye"}   (then standard input closes)
// Anything that is not a protocol message must go to standard error, never to standard output.
const readline = require('readline');

function review(payload) {
  const items = Array.isArray(payload.items) ? payload.items : [];
  const perRegion = {};
  for (const item of items) perRegion[item.region] = (perRegion[item.region] || 0) + 1;
  const sorted = Object.entries(perRegion).sort((a, b) => b[1] - a[1]);
  const findings = sorted.map(([region, n]) => ({ level: 'info', message: `${n} planned deletion${n === 1 ? '' : 's'} in ${region}.`, hint: region }));
  const busiest = sorted[0];
  return {
    findings,
    notes: busiest ? `The busiest region is ${busiest[0]} with ${busiest[1]} of ${items.length} planned deletions.` : 'The plan is empty.',
    notify: `Counted ${items.length} planned deletions.`,
  };
}

const send = (message) => process.stdout.write(`${JSON.stringify(message)}\n`);
const input = readline.createInterface({ input: process.stdin });
input.on('line', (line) => {
  if (!line.trim()) return;
  let message;
  try { message = JSON.parse(line); } catch { process.stderr.write('Ignored a line that is not JSON.\n'); return; }
  if (message.type === 'hello') send({ type: 'hello', protocol: 1 });
  else if (message.type === 'request') {
    send({ type: 'log', message: `Reviewing ${(message.payload.items || []).length} items.` });
    try { send({ type: 'response', id: message.id, result: review(message.payload) }); } catch (e) { send({ type: 'response', id: message.id, error: { message: e.message } }); }
  } else if (message.type === 'bye') input.close();
});
