// Bundles the project documentation into desktop/data/docs.json so the app can show it offline.
// Reads every Markdown article under docs/ (recursively), the root README.md and desktop/README.md
// when present, and writes [{ path, title, section, hash, body }] in the order of the mkdocs.yml nav.
// usage: node scripts/bundle-docs.mjs          writes the bundle
//        node scripts/bundle-docs.mjs --check  exits 1 when the bundle is missing an article or is stale
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', '..');
// DOCS_BUNDLE_OUT points --check (or a write) at another file; the tests use it.
const OUT = process.env.DOCS_BUNDLE_OUT ? path.resolve(process.env.DOCS_BUNDLE_OUT) : path.join(root, 'desktop', 'data', 'docs.json');

const posix = (p) => p.split(path.sep).join('/');
const hashOf = (text) => crypto.createHash('sha256').update(text).digest('hex');

// Every .md file under docs/, as repository-relative POSIX paths.
function walk(dir) {
  if (!fs.existsSync(dir)) return [];
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...walk(p));
    else if (e.isFile() && e.name.toLowerCase().endsWith('.md')) out.push(posix(path.relative(root, p)));
  }
  return out.sort();
}

// A small reader for the `nav:` block of mkdocs.yml: section headings and `Title: file.md` leaves.
function readNav() {
  const file = path.join(root, 'mkdocs.yml');
  if (!fs.existsSync(file)) return [];
  const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
  const start = lines.findIndex((l) => /^nav:\s*$/.test(l));
  if (start < 0) return [];
  const out = [];
  const stack = [];
  for (const line of lines.slice(start + 1)) {
    if (/^\S/.test(line)) break;
    const leaf = /^(\s*)- (?:(.+?):\s+)?([^\s:]+\.md)\s*$/.exec(line);
    const head = /^(\s*)- (.+?):\s*$/.exec(line);
    if (leaf) {
      const depth = leaf[1].length;
      while (stack.length && stack[stack.length - 1].depth >= depth) stack.pop();
      out.push({ path: `docs/${leaf[3]}`, title: leaf[2] ? unquote(leaf[2]) : null, section: stack.map((s) => s.title).join(' › ') || 'Documentation' });
    } else if (head) {
      const depth = head[1].length;
      while (stack.length && stack[stack.length - 1].depth >= depth) stack.pop();
      stack.push({ depth, title: unquote(head[2]) });
    }
  }
  return out;
}
const unquote = (s) => s.trim().replace(/^(['"])(.*)\1$/, '$2');

// Drops a leading YAML front matter block (mkdocs metadata such as `generated: true`).
export function stripFrontMatter(text) {
  const m = /^---\r?\n[\s\S]*?\r?\n---\r?\n?/.exec(text);
  return m ? text.slice(m[0].length) : text;
}
function firstHeading(body) {
  const m = /^#\s+(.+?)\s*#*\s*$/m.exec(body);
  return m ? m[1].replace(/[`*_]/g, '') : null;
}
const prettyName = (p) => path.posix.basename(p, '.md').replace(/[-_]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());

export function build() {
  const nav = readNav();
  const files = walk(path.join(root, 'docs'));
  const extra = ['README.md', 'desktop/README.md'].filter((p) => fs.existsSync(path.join(root, p)));
  const seen = new Set();
  const order = [];
  for (const n of nav) if (files.includes(n.path) && !seen.has(n.path)) { seen.add(n.path); order.push(n); }
  for (const p of files) if (!seen.has(p)) { seen.add(p); order.push({ path: p, title: null, section: 'More documentation' }); }
  for (const p of extra) order.push({ path: p, title: p === 'README.md' ? 'Project README' : 'Desktop app README', section: 'Project' });
  return order.map((n) => {
    const source = fs.readFileSync(path.join(root, n.path), 'utf8');
    const body = stripFrontMatter(source).replace(/\r\n/g, '\n');
    return { path: n.path, title: n.title || firstHeading(body) || prettyName(n.path), section: n.section, hash: hashOf(source), body };
  });
}

export const serialize = (docs) => `${JSON.stringify(docs, null, 1)}\n`;

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const docs = build();
  const text = serialize(docs);
  if (process.argv.includes('--check')) {
    const current = fs.existsSync(OUT) ? fs.readFileSync(OUT, 'utf8') : '';
    if (current === text) { console.log(`docs.json is up to date (${docs.length} articles).`); process.exit(0); }
    let have = [];
    try { have = JSON.parse(current); } catch { /* missing or damaged */ }
    const byPath = new Map(have.map((d) => [d.path, d]));
    const missing = docs.filter((d) => !byPath.has(d.path)).map((d) => d.path);
    const stale = docs.filter((d) => byPath.has(d.path) && byPath.get(d.path).hash !== d.hash).map((d) => d.path);
    const gone = have.filter((d) => !docs.some((x) => x.path === d.path)).map((d) => d.path);
    console.error('desktop/data/docs.json is stale. Run: node desktop/scripts/bundle-docs.mjs');
    for (const [label, list] of [['missing', missing], ['changed', stale], ['removed', gone]]) if (list.length) console.error(`  ${label}: ${list.slice(0, 20).join(', ')}${list.length > 20 ? ` and ${list.length - 20} more` : ''}`);
    process.exit(1);
  }
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, text);
  console.log(`Wrote ${path.relative(root, OUT)}: ${docs.length} articles, ${(text.length / 1024).toFixed(0)} KB.`);
}
