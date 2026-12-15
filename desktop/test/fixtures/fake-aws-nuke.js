#!/usr/bin/env node
'use strict';
// A stand-in for the aws-nuke binary used by tests, demo mode and screenshots.
// It never talks to AWS. Resources live in the JSON file named by FAKE_AWS_STATE.
const fs = require('fs');

const argv = process.argv.slice(2);
const cmd = argv[0];
const flag = (n) => argv.includes(n);
const values = (n) => argv.flatMap((a, i) => (a === n ? [argv[i + 1]] : a.startsWith(n + '=') ? [a.slice(n.length + 1)] : []));
const json = values('--log-format')[0] === 'json' || flag('--json');

if (cmd === 'version') { console.log('aws-nuke version 3.0.0-fake'); process.exit(0); }
if (cmd === 'resource-types' || cmd === 'list-resources') {
  for (const t of ['EC2Instance', 'EC2NetworkInterface', 'EC2SecurityGroup', 'EC2Subnet', 'EC2VPC', 'IAMRole', 'IAMUser', 'LambdaFunction', 'S3Bucket', 'S3Object']) console.log(t);
  process.exit(0);
}
if (cmd !== 'run' && cmd !== 'nuke') { console.error(`fake aws-nuke: unknown command ${cmd}`); process.exit(2); }

const statePath = process.env.FAKE_AWS_STATE;
if (!statePath) { console.error('FAKE_AWS_STATE is not set'); process.exit(2); }
const state = JSON.parse(fs.readFileSync(statePath, 'utf8'));
const cfgPath = values('--config')[0] || values('-c')[0];
const model = cfgPath && fs.existsSync(cfgPath + '.json') ? JSON.parse(fs.readFileSync(cfgPath + '.json', 'utf8')) : { accounts: {} };
const account = Object.keys(model.accounts || {})[0];
if (account && state.accountId && account !== state.accountId) { console.error(`account ${state.accountId} is not in the config`); process.exit(1); }
if ((model.blocklist || []).map(String).includes(String(state.accountId))) { console.error('account is on the blocklist'); process.exit(1); }
const acc = (model.accounts && model.accounts[account]) || {};
const filters = {};
for (const src of [...(acc.presets || []).map((p) => ((model.presets || {})[p] || {}).filters || {}), acc.filters || {}]) {
  for (const [t, list] of Object.entries(src)) filters[t] = [...(filters[t] || []), ...list];
}
const fm = require('../../src/engine/filtermatch');
const groups = values('--feature-flag').includes('filter-groups');
const includes = values('--include').concat(values('--target'), ((model.resourceTypes || {}).includes || []), ((acc.resourceTypes || {}).includes || []));
const excludes = values('--exclude').concat(((model.resourceTypes || {}).excludes || []), ((acc.resourceTypes || {}).excludes || []));
const dryRun = !flag('--no-dry-run');
const maxRetries = Number(values('--max-wait-retries')[0] || 4);
const filtered = (r) => fm.apply(filters, [r], { groups }).kept.length === 1;
const inScope = (r) => (!includes.length || includes.includes(r.type)) && !excludes.includes(r.type);

// FAKE_STEP_MS slows the output down so demos and screenshots can show the live view.
const stepMs = Number(process.env.FAKE_STEP_MS || 0);
const pause = () => { if (stepMs) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, stepMs); };
function print(r, st, msg) {
  pause();
  const codes = { new: 0, pending: 3, waiting: 5, failed: 6, filtered: 7, finished: 8 };
  if (json) {
    const o = { level: 'info', msg, owner: r.region, type: r.type, name: r.id, state: st, state_code: codes[st] };
    for (const [k, v] of Object.entries(r.props || {})) o['prop:' + k] = v;
    console.log(JSON.stringify(o));
  } else {
    const props = Object.entries(r.props || {}).sort().map(([k, v]) => `${k}: ${JSON.stringify(v)}`).join(', ');
    console.log(`${r.region} - ${r.type} - ${r.id} - [${props}] - ${msg}`);
  }
}

const items = state.resources.filter(inScope).map((r) => ({ r, st: filtered(r) ? 'filtered' : 'new' }));
for (const it of items) print(it.r, it.st, it.st === 'filtered' ? 'filtered: filtered by config' : 'would remove');
const nukeable = items.filter((i) => i.st !== 'filtered');
console.log(`Scan complete: ${items.length} total, ${nukeable.length} nukeable, ${items.length - nukeable.length} filtered.`);
if (dryRun) { console.log('The above resources would be deleted with the supplied configuration. Provide --no-dry-run to actually destroy resources.'); process.exit(0); }

const exists = (id) => state.resources.some((r) => r.id === id);
let round = 0;
let pending = nukeable;
while (pending.length && round <= maxRetries) {
  round++;
  for (const it of pending) {
    const blockers = (it.r.blockedBy || []).filter(exists);
    if (blockers.length) { it.st = 'failed'; it.reason = `DependencyViolation: ${blockers.join(', ')}`; print(it.r, 'failed', 'failed'); continue; }
    state.resources = state.resources.filter((r) => r.id !== it.r.id);
    it.st = 'finished';
    print(it.r, 'pending', 'triggered remove');
    print(it.r, 'finished', 'removed');
  }
  pending = pending.filter((i) => i.st === 'failed');
  const fin = nukeable.filter((i) => i.st === 'finished').length;
  console.log(`Removal requested: 0 waiting, ${pending.length} failed, ${items.length - nukeable.length} skipped, ${fin} finished`);
}
fs.writeFileSync(statePath, JSON.stringify(state, null, 2));
const fin = nukeable.filter((i) => i.st === 'finished').length;
console.log(`Nuke complete: ${pending.length} failed, ${items.length - nukeable.length} skipped, ${fin} finished.`);
process.exit(pending.length ? 1 : 0);
