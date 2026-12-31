// Reads the aws-nuke resource registrations and writes per-type settings and
// Cloud Control alternatives to data/resource-meta.json.
// Run from the desktop folder: node scripts/extract-resource-meta.mjs
import fs from 'node:fs';
import path from 'node:path';

const resourcesDir = path.resolve(process.argv[2] || '../resources');
const consts = {};
const regs = [];
const fileService = {};
for (const file of fs.readdirSync(resourcesDir)) {
  if (!file.endsWith('.go') || file.endsWith('_test.go')) continue;
  const src = fs.readFileSync(path.join(resourcesDir, file), 'utf8');
  for (const m of src.matchAll(/^\s*(?:const\s+)?(\w+)\s*=\s*"([^"]+)"/gm)) consts[m[1]] = m[2];
  const svc = /aws-sdk-go(?:-v2)?\/service\/([a-z0-9]+)"/.exec(src);
  for (const m of src.matchAll(/registry\.Register\(&registry\.Registration\{([\s\S]*?)\n\t\}\)/g)) {
    const body = m[1];
    const name = /Name:\s*(\w+|"[^"]+")/.exec(body);
    const settings = /Settings:\s*\[\]string\{([\s\S]*?)\}/.exec(body);
    const alt = /AlternativeResource:\s*("[^"]+"|\w+)/.exec(body);
    const scope = /Scope:\s*nuke\.(\w+)/.exec(body);
    if (name) regs.push({ service: svc ? svc[1] : null, name: name[1], settings: settings ? settings[1].split(',').map((s) => s.trim()).filter(Boolean) : [], alt: alt ? alt[1] : null, scope: scope ? scope[1] : 'Account' });
  }
}
const resolve = (v) => (v.startsWith('"') ? v.slice(1, -1) : consts[v] || v);
const settings = {};
const alternatives = {};
const types = {};
const services = {};
for (const r of regs) {
  const n = resolve(r.name);
  if (r.service) services[n] = r.service;
  if (r.settings.length) settings[n] = r.settings.map(resolve).sort();
  if (r.alt) alternatives[n] = resolve(r.alt);
  types[n] = r.scope;
}
for (const file of fs.readdirSync(resourcesDir)) {
  if (!file.endsWith('.go') || file.endsWith('_test.go')) continue;
  const src = fs.readFileSync(path.join(resourcesDir, file), 'utf8');
  for (const m of src.matchAll(/RegisterCloudControl\("(AWS::[A-Za-z0-9]+::[A-Za-z0-9]+)"\)/g)) { types[m[1]] = 'CloudControl'; services[m[1]] = m[1].split('::')[1].toLowerCase(); }
}
const sortObj = (o) => Object.fromEntries(Object.entries(o).sort());
const out = { source: 'aws-nuke resource registrations (Settings, AlternativeResource)', settings: sortObj(settings), alternatives: sortObj(alternatives), types: sortObj(types), services: sortObj(services) };
fs.mkdirSync('data', { recursive: true });
fs.writeFileSync('data/resource-meta.json', JSON.stringify(out, null, 2) + '\n');
console.log(`wrote ${Object.keys(types).length} types, settings for ${Object.keys(settings).length} types and ${Object.keys(alternatives).length} alternatives`);
