'use strict';
// Account state profiles. A profile records every resource an account has at one moment.
// Resetting to a profile deletes everything that is not in it, across every enabled region.
// It does not recreate resources deleted after the profile was taken, and it does not undo
// changes made to resources that are kept.
const { fullNukeModel } = require('./fullnuke');

// The scan behind a profile: every region and type, nothing filtered, always a dry run.
function scanModel({ accountId, enabledRegions, blocklist }) {
  if (!/^\d{12}$/.test(String(accountId || ''))) throw new Error('A profile needs the 12-digit account ID you are signed in to.');
  return {
    regions: enabledRegions && enabledRegions.length ? ['global', ...enabledRegions] : ['all'],
    blocklist: blocklist && blocklist.length ? blocklist : ['999999999999'],
    accounts: { [accountId]: { filters: {} } },
    presets: {},
    resourceTypes: { includes: [], excludes: [] },
    settings: {},
  };
}

function fromScan({ name, accountId, items }) {
  const seen = new Set();
  const list = [];
  for (const i of items || []) {
    if (!i || !i.type || i.id == null) continue;
    const k = `${i.region}|${i.type}|${i.id}`;
    if (seen.has(k)) continue;
    seen.add(k);
    list.push({ region: i.region, type: i.type, id: String(i.id) });
  }
  list.sort((a, b) => (a.type + a.region + a.id).localeCompare(b.type + b.region + b.id));
  return { name: String(name || 'Profile').slice(0, 60), accountId, createdAt: Date.now(), items: list };
}

// Keep filters for a reset: everything in the profile, plus sign-in access like full nuke.
// aws-nuke filters are not tied to a region, so a resource with the same type and id in another
// region is kept too. That errs on the side of keeping.
function resetModel({ profile, identity, enabledRegions, blocklist }) {
  if (!profile || !Array.isArray(profile.items)) throw new Error('Pick an account state profile.');
  if (identity.accountId !== profile.accountId) throw new Error(`This profile is for account ${profile.accountId}, but you are signed in to ${identity.accountId}.`);
  const m = fullNukeModel({ accountId: identity.accountId, identity, enabledRegions, blocklist });
  const f = m.accounts[identity.accountId].filters;
  for (const it of profile.items) {
    const list = (f[it.type] = f[it.type] || []);
    if (!list.includes(it.id)) list.push(it.id);
  }
  delete m.fullNuke;
  m.reset = profile.name;
  return m;
}

// What a reset would change, for the profile screen.
function diff(profile, current) {
  const k = (i) => `${i.region}|${i.type}|${i.id}`;
  const keep = new Set(profile.items.map(k));
  const now = new Set(current.map(k));
  return {
    added: current.filter((i) => !keep.has(k(i))),
    missing: profile.items.filter((i) => !now.has(k(i))),
  };
}

module.exports = { scanModel, fromScan, resetModel, diff };
