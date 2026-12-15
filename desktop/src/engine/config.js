'use strict';
// Builds aws-nuke configuration files from the app's config model, and reads
// existing aws-nuke configs back into that model.
const crypto = require('crypto');
const { toYaml, parseYaml } = require('./yaml');

const FILTER_TYPES = ['exact', 'glob', 'regex', 'contains', 'prefix', 'suffix', 'dateOlderThan', 'dateOlderThanNow', 'In', 'NotIn'];
const LIST_TYPES = ['In', 'NotIn'];
const DATE_TYPES = ['dateOlderThan', 'dateOlderThanNow'];
const DURATION = /^[-+]?((\d+(\.\d+)?|\.\d+)(ns|us|µs|ms|s|m|h))+$/;
const ACCOUNT = /^\d{12}$/;
// The same config shape serves azure-nuke (accounts are Azure tenants) and gcp-nuke (accounts are projects).
const TARGETS = {
  aws: { re: ACCOUNT, tool: 'aws-nuke', what: 'Account ID', rule: 'must be 12 digits' },
  azure: { re: /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/, tool: 'azure-nuke', what: 'Tenant ID', rule: 'must look like 00000000-0000-0000-0000-000000000000' },
  gcp: { re: /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/, tool: 'gcp-nuke', what: 'Project ID', rule: 'must be 6 to 30 lowercase letters, digits and dashes' },
};
function targetOf(model) { return TARGETS[(model && model.cloud) || 'aws'] || TARGETS.aws; }

function isDuration(v) { return DURATION.test(String(v)) || String(v) === '0'; }

function checkFilter(f) {
  if (typeof f === 'string') { if (!f) throw new Error('A keep rule has an empty value.'); return; }
  if (!f || typeof f !== 'object') throw new Error('A keep rule is not readable.');
  const type = f.type || 'exact';
  if (!FILTER_TYPES.includes(type)) throw new Error(`Unknown match type: ${type}`);
  if (LIST_TYPES.includes(type)) {
    if (!Array.isArray(f.values) || !f.values.length) throw new Error(`A "${type}" rule needs at least one value.`);
  } else if ((f.value == null || f.value === '') && !f.property) throw new Error('A keep rule needs a value.');
  if (type === 'regex') { try { new RegExp(f.value); } catch { throw new Error(`The pattern ${f.value} is not valid.`); } }
  if (DATE_TYPES.includes(type) && !isDuration(f.value)) throw new Error(`"${f.value}" is not a duration. Use values like 24h, -12h or 90m.`);
}

function filterEntry(f) {
  checkFilter(f);
  if (typeof f === 'string') return f;
  const out = {};
  if (f.property) out.property = f.property;
  out.type = f.type || 'exact';
  if (LIST_TYPES.includes(out.type)) out.values = f.values.map(String);
  else out.value = String(f.value ?? '');
  if (f.invert) out.invert = true;
  if (f.group && f.group !== 'default') out.group = String(f.group);
  return out;
}

function eachFilter(model, fn) {
  for (const [id, acc] of Object.entries(model.accounts || {})) for (const [type, list] of Object.entries(acc.filters || {})) (list || []).forEach((f, i) => fn(f, { where: `account ${id}`, type, i }));
  for (const [name, p] of Object.entries(model.presets || {})) for (const [type, list] of Object.entries(p.filters || {})) (list || []).forEach((f, i) => fn(f, { where: `preset ${name}`, type, i }));
}

function validate(model, meta) {
  const errors = [];
  if (!model || typeof model !== 'object') return ['The config is empty.'];
  const tg = targetOf(model);
  const aws = tg === TARGETS.aws;
  if (!Array.isArray(model.regions) || !model.regions.length) errors.push('Choose at least one region.');
  if (!Array.isArray(model.blocklist) || !model.blocklist.length) errors.push(aws ? 'aws-nuke needs at least one blocklisted account. Add a production account you never want touched.' : `${tg.tool} needs at least one blocklist entry. Add one you never want touched.`);
  const accounts = Object.keys(model.accounts || {});
  if (!accounts.length) errors.push(aws ? 'Add the account this run is for.' : `Add the ${tg.what.replace(' ID', '').toLowerCase()} this run is for.`);
  for (const id of [...accounts, ...(model.blocklist || [])]) if (!tg.re.test(String(id))) errors.push(`${tg.what} ${id} ${tg.rule}.`);
  for (const id of model.bypassAliasCheckAccounts || []) if (!ACCOUNT.test(String(id))) errors.push(`Account ID ${id} must be 12 digits.`);
  for (const id of accounts) if ((model.blocklist || []).map(String).includes(String(id))) errors.push(`Account ${id} is on the blocklist, so it cannot be a target.`);
  for (const [id, acc] of Object.entries(model.accounts || {})) {
    for (const p of acc.presets || []) if (!(model.presets || {})[p]) errors.push(`Account ${id} uses the preset "${p}", which does not exist.`);
  }
  for (const name of Object.keys(model.presets || {})) if (!/^[A-Za-z0-9_.-]+$/.test(name)) errors.push(`Preset names can use letters, numbers, dots, dashes and underscores ("${name}").`);
  eachFilter(model, (f, at) => { try { checkFilter(f); } catch (e) { errors.push(`${e.message} (${at.where}, ${at.type})`); } });
  if (aws && meta && meta.settings) {
    for (const [type, s] of Object.entries(model.settings || {})) {
      const known = meta.settings[type];
      if (!known) { errors.push(`${type} has no settings in aws-nuke.`); continue; }
      for (const k of Object.keys(s || {})) if (!known.includes(k)) errors.push(`${type} has no setting called ${k}.`);
    }
  }
  for (const ep of model.endpoints || []) {
    if (!ep.region) errors.push('Every custom endpoint group needs a region name.');
    for (const s of ep.services || []) {
      if (!s.service) errors.push(`An endpoint in ${ep.region || 'a region'} is missing its service name.`);
      if (!/^https?:\/\/\S+$/.test(s.url || '')) errors.push(`The endpoint URL for ${s.service || 'a service'} must start with http:// or https://.`);
    }
  }
  return errors;
}

function rtOut(rt, withAlt) {
  const out = {};
  if (!rt) return out;
  if (rt.includes && rt.includes.length) out.includes = rt.includes.slice();
  if (rt.excludes && rt.excludes.length) out.excludes = rt.excludes.slice();
  if (withAlt && rt.alternatives && rt.alternatives.length) out.alternatives = rt.alternatives.slice();
  return out;
}

function cleanSettings(settings) {
  const out = {};
  for (const [type, s] of Object.entries(settings || {})) {
    const on = Object.fromEntries(Object.entries(s || {}).filter(([, v]) => v === true || (typeof v === 'string' && v)));
    if (Object.keys(on).length) out[type] = on;
  }
  return out;
}

function build(model, meta) {
  const errors = validate(model, meta);
  if (errors.length) { const e = new Error(errors.join(' ')); e.errors = errors; throw e; }
  const cfg = { regions: model.regions.slice() };
  cfg.blocklist = model.blocklist.map(String);
  if (model.bypassAliasCheckAccounts && model.bypassAliasCheckAccounts.length) cfg['bypass-alias-check-accounts'] = model.bypassAliasCheckAccounts.map(String);
  const rt = rtOut(model.resourceTypes, true);
  if (Object.keys(rt).length) cfg['resource-types'] = rt;
  const settings = cleanSettings(model.settings);
  if (Object.keys(settings).length) cfg.settings = settings;
  if (model.endpoints && model.endpoints.length) {
    cfg.endpoints = model.endpoints.map((ep) => {
      const o = { region: ep.region };
      if (ep.tlsInsecureSkipVerify) o.tls_insecure_skip_verify = true;
      o.services = (ep.services || []).map((s) => ({ service: s.service, url: s.url }));
      return o;
    });
  }
  if (model.presets && Object.keys(model.presets).length) {
    cfg.presets = {};
    for (const [name, p] of Object.entries(model.presets)) cfg.presets[name] = { filters: mapFilters(p.filters) };
  }
  cfg.accounts = {};
  for (const [id, acc] of Object.entries(model.accounts)) {
    const a = {};
    if (acc.presets && acc.presets.length) a.presets = acc.presets.slice();
    const f = mapFilters(acc.filters);
    if (Object.keys(f).length) a.filters = f;
    const art = rtOut(acc.resourceTypes, false);
    if (Object.keys(art).length) a['resource-types'] = art;
    cfg.accounts[String(id)] = a;
  }
  return toYaml(cfg);
}

function mapFilters(filters) {
  const out = {};
  for (const [type, list] of Object.entries(filters || {})) if (list && list.length) out[type] = list.map(filterEntry);
  return out;
}

function readFilters(obj) {
  const out = {};
  for (const [type, list] of Object.entries(obj || {})) {
    out[type] = (list || []).map((f) => {
      if (typeof f !== 'object' || f === null) return String(f);
      const o = {};
      if (f.property) o.property = String(f.property);
      o.type = f.type || 'exact';
      if (Array.isArray(f.values)) o.values = f.values.map(String);
      if (f.value != null) o.value = String(f.value);
      if (f.invert === true || f.invert === 'true') o.invert = true;
      if (f.group && f.group !== 'default') o.group = String(f.group);
      return o;
    });
  }
  return out;
}

// Reads an aws-nuke YAML config into the app's model.
function fromYaml(text) {
  const c = parseYaml(text) || {};
  if (typeof c !== 'object' || Array.isArray(c)) throw new Error('This file is not an aws-nuke config.');
  const strs = (v) => (Array.isArray(v) ? v.map(String) : []);
  const rtIn = (r) => ({ includes: strs((r || {}).includes || (r || {}).targets), excludes: strs((r || {}).excludes), alternatives: strs((r || {}).alternatives || (r || {})['cloud-control']) });
  const m = {
    regions: strs(c.regions),
    blocklist: strs(c.blocklist || c['account-blocklist']),
    bypassAliasCheckAccounts: strs(c['bypass-alias-check-accounts']),
    resourceTypes: rtIn(c['resource-types']),
    settings: {},
    presets: {},
    accounts: {},
    endpoints: [],
  };
  for (const [type, s] of Object.entries(c.settings || {})) m.settings[type] = Object.fromEntries(Object.entries(s || {}).map(([k, v]) => [k, v === true || v === 'true']));
  for (const [name, p] of Object.entries(c.presets || {})) m.presets[name] = { filters: readFilters((p || {}).filters) };
  for (const [id, a] of Object.entries(c.accounts || {})) {
    const acc = { filters: readFilters((a || {}).filters) };
    if (a && a.presets) acc.presets = strs(a.presets);
    if (a && a['resource-types']) { const r = rtIn(a['resource-types']); acc.resourceTypes = { includes: r.includes, excludes: r.excludes }; }
    m.accounts[String(id)] = acc;
  }
  for (const ep of c.endpoints || []) m.endpoints.push({ region: String(ep.region || ''), tlsInsecureSkipVerify: ep.tls_insecure_skip_verify === true, services: (ep.services || []).map((s) => ({ service: String(s.service || ''), url: String(s.url || '') })) });
  const ff = c['feature-flags'] || {};
  const ddp = ff['disable-deletion-protection'] || {};
  const legacy = { RDSInstance: ddp.RDSInstance, EC2Instance: ddp.EC2Instance, CloudFormationStack: ddp.CloudformationStack, ELBv2: ddp.ELBv2, QLDBLedger: ddp.QLDBLedger };
  for (const [type, on] of Object.entries(legacy)) if (on) (m.settings[type] = m.settings[type] || {}).DisableDeletionProtection = true;
  if (ff['disable-ec2-instance-stop-protection']) (m.settings.EC2Instance = m.settings.EC2Instance || {}).DisableStopProtection = true;
  if (ff['force-delete-lightsail-addons']) (m.settings.LightsailInstance = m.settings.LightsailInstance || {}).ForceDeleteAddOns = true;
  return m;
}

function hash(yaml) {
  return crypto.createHash('sha256').update(yaml).digest('hex');
}

const RUN_DEFAULTS = { waitOnDependencies: true, filterGroups: false, maxWaitRetries: 0, promptDelay: 3, quiet: false, logLevel: 'info', parallelQueries: 16, runSleepDelay: 5 };

function runOptions(model) {
  const o = Object.assign({}, RUN_DEFAULTS, (model && model.runOptions) || {});
  o.maxWaitRetries = Math.max(0, Math.min(1000, Number(o.maxWaitRetries) || 0));
  o.promptDelay = Math.max(3, Math.min(60, Number(o.promptDelay) || 3));
  if (!['trace', 'debug', 'info', 'warn', 'error'].includes(o.logLevel)) o.logLevel = 'info';
  o.parallelQueries = Math.max(1, Math.min(64, Math.round(Number(o.parallelQueries) || 16)));
  o.runSleepDelay = Math.max(1, Math.min(120, Math.round(Number(o.runSleepDelay) || 5)));
  o.waitOnDependencies = o.waitOnDependencies !== false;
  o.filterGroups = !!o.filterGroups;
  o.quiet = !!o.quiet;
  return o;
}

function emptyModel(accountId) {
  return {
    regions: ['global', 'us-east-1'],
    blocklist: ['999999999999'],
    bypassAliasCheckAccounts: [],
    accounts: accountId ? { [accountId]: { filters: {} } } : {},
    presets: {},
    resourceTypes: { includes: [], excludes: [], alternatives: [] },
    settings: {},
    endpoints: [],
    runOptions: Object.assign({}, RUN_DEFAULTS),
  };
}

module.exports = { TARGETS, build, validate, hash, emptyModel, fromYaml, runOptions, isDuration, FILTER_TYPES, LIST_TYPES, DATE_TYPES, RUN_DEFAULTS };
