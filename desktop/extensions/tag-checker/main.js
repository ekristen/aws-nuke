'use strict';
// Built-in extension "Tag checker" for the config.lint hook.
// Looks for missing safety nets in a cleanup config: no account blocklist, no keep rules based on
// tags, every region selected, accounts without keep rules. Plain Node, no packages, no network.
// Protocol: one JSON message per line on stdin and stdout.
const readline = require('readline');

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
// Every filter in a filters map, as objects: { type, filter }.
function filtersOf(map) {
  const out = [];
  if (!isObj(map)) return out;
  for (const [type, list] of Object.entries(map)) for (const f of Array.isArray(list) ? list : []) out.push({ type, filter: typeof f === 'string' ? { type: 'exact', value: f } : (f || {}) });
  return out;
}
const isTagRule = (f) => /^tag:/i.test(String(f.filter.property || '')) || /^tag:/i.test(String(f.filter.value || ''));

function lint(payload) {
  const c = isObj(payload && payload.config) ? payload.config : {};
  const cloud = (payload && payload.cloud) || c.cloud || 'aws';
  const findings = [];
  const accounts = isObj(c.accounts) ? c.accounts : {};
  const presets = isObj(c.presets) ? c.presets : {};
  const all = [];
  for (const [id, a] of Object.entries(accounts)) {
    const own = filtersOf(a && a.filters);
    const fromPresets = ((a && a.presets) || []).flatMap((p) => filtersOf(presets[p] && presets[p].filters));
    all.push(...own, ...fromPresets);
    if (!own.length && !fromPresets.length) findings.push({ level: 'warn', message: `Account ${id} has no keep rules, so everything aws-nuke can delete in the chosen regions would go.`, path: `accounts.${id}.filters`, hint: 'Add at least one keep rule' });
  }
  if (cloud === 'aws' && !(Array.isArray(c.blocklist) && c.blocklist.length)) findings.push({ level: 'error', message: 'The account blocklist is empty. aws-nuke needs at least one account it must never touch, such as your production account.', path: 'blocklist', hint: 'Add your production account ids' });
  if (!all.some(isTagRule)) findings.push({ level: 'warn', message: 'No keep rule uses a tag. Tag rules such as tag:keep = true are the easiest way to protect resources that should stay.', path: 'accounts.*.filters', hint: 'Keep resources tagged keep=true' });
  if (!Object.keys(accounts).length) findings.push({ level: 'error', message: 'The config has no accounts, so a run has nothing to target.', path: 'accounts' });
  const regions = Array.isArray(c.regions) ? c.regions : [];
  if (!regions.length) findings.push({ level: 'warn', message: 'No regions are selected.', path: 'regions' });
  else if (regions.some((r) => r === 'all')) findings.push({ level: 'info', message: 'Every enabled region is selected. Narrow the list if you only use a few.', path: 'regions' });
  if (!findings.length) findings.push({ level: 'info', message: 'The blocklist and tag-based keep rules are in place.' });
  return { findings };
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
      if (msg.hook !== 'config.lint') return send({ type: 'response', id: msg.id, error: { message: `Tag checker does not handle ${msg.hook}.` } });
      try { send({ type: 'response', id: msg.id, result: lint(msg.payload) }); } catch (e) { send({ type: 'response', id: msg.id, error: { message: e.message } }); }
    } else if (msg.type === 'bye') rl.close();
  });
}

module.exports = { lint };
