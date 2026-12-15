// Reads the aws-nuke resource registrations and writes the DependsOn graph to data/dependencies.json.
// Run from the desktop folder: node scripts/extract-dependencies.mjs
import fs from 'node:fs';
import path from 'node:path';

const resourcesDir = path.resolve(process.argv[2] || '../resources');
const consts = {};
const registrations = [];
for (const file of fs.readdirSync(resourcesDir)) {
  if (!file.endsWith('.go') || file.endsWith('_test.go') || file.endsWith('_mock_test.go')) continue;
  const src = fs.readFileSync(path.join(resourcesDir, file), 'utf8');
  for (const m of src.matchAll(/^\s*(?:const\s+)?(\w+Resource)\s*=\s*"([^"]+)"/gm)) consts[m[1]] = m[2];
  for (const m of src.matchAll(/registry\.Register\(&registry\.Registration\{([\s\S]*?)\n\t\}\)/g)) {
    const body = m[1];
    const name = /Name:\s*(\w+|"[^"]+")/.exec(body);
    const deps = /DependsOn:\s*\[\]string\{([\s\S]*?)\}/.exec(body);
    if (name) registrations.push({ name: name[1], deps: deps ? deps[1].split(',').map((s) => s.trim()).filter(Boolean) : [] });
  }
}
const resolve = (v) => (v.startsWith('"') ? v.slice(1, -1) : consts[v] || v);
const graph = {};
for (const r of registrations) {
  const deps = r.deps.map(resolve);
  if (deps.length) graph[resolve(r.name)] = deps.sort();
}
const out = { source: 'aws-nuke resource registrations (DependsOn)', types: Object.keys(graph).length, dependsOn: Object.fromEntries(Object.entries(graph).sort()) };
fs.mkdirSync('data', { recursive: true });
fs.writeFileSync('data/dependencies.json', JSON.stringify(out, null, 2) + '\n');
console.log(`wrote ${out.types} resource types with dependencies`);
