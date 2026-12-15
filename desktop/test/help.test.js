'use strict';
// Help: the Markdown reader, the bundled documentation, the info-button inventory and the settings
// explanations.
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');
const M = require('../src/ui/markdown.js');
const { INFO, SETTINGS, ALIASES, provenanceOf } = require('../src/ui/explain.js');

const ROOT = path.join(__dirname, '..', '..');
const UI = path.join(__dirname, '..', 'src', 'ui');
const BUNDLER = path.join(__dirname, '..', 'scripts', 'bundle-docs.mjs');
const BUNDLE = path.join(__dirname, '..', 'data', 'docs.json');
const html = (md, opts) => M.toHTML(M.parse(md), opts);

// ---------- Markdown constructs ----------
test('headings get mkdocs-style anchors, unique on the page', () => {
  const out = html('# Hello World\n\n## Config & Filters!\n\n## Config & Filters!\n\nSetext title\n------------\n');
  assert.match(out, /<h1 id="hello-world" class="mdh">Hello World <a href="#" class="mdanchor" data-anchor="hello-world"/);
  assert.match(out, /<h2 id="config-filters" /);
  assert.match(out, /<h2 id="config-filters_1" /);
  assert.match(out, /<h2 id="setext-title" /);
  assert.strictEqual(M.slugify('Café: Über-Fast  Mode'), 'cafe-uber-fast-mode');
});

test('paragraphs, emphasis, strong, strikethrough, inline code and line breaks', () => {
  const out = html('One *two* **three** ~~four~~ `five` _six_ snake_case_name.\nSame paragraph.  \nAfter a break.\n\nSecond paragraph.');
  assert.match(out, /<p>One <em>two<\/em> <strong>three<\/strong> <del>four<\/del> <code>five<\/code> <em>six<\/em> snake_case_name\. Same paragraph\.<br>After a break\.<\/p>/);
  assert.match(out, /<p>Second paragraph\.<\/p>/);
  assert.match(html('Use `` a`b `` here'), /<code>a`b<\/code>/);
  assert.match(html('Literal \\*stars\\*'), /<p>Literal \*stars\*<\/p>/);
});

test('fenced code blocks keep their text and carry a copy button hook', () => {
  const out = html('```yaml\nregions:\n  - us-east-1 # <b>\n```\n\n    indented code\n');
  assert.match(out, /<div class="mdcode"><div class="mdcodebar"><span class="mdlang">yaml<\/span><button type="button" class="mdcopy" aria-label="Copy this code">Copy<\/button><\/div><pre><code data-lang="yaml">regions:\n {2}- us-east-1 # &lt;b&gt;<\/code><\/pre><\/div>/);
  assert.match(out, /<pre><code>indented code<\/code><\/pre>/);
  const tree = M.parse('~~~\n```not a fence end\n~~~');
  assert.strictEqual(tree[0].text, '```not a fence end');
});

test('lists: bullets, ordered with a start, nesting, tasks and lazy lines', () => {
  const out = html('- a\n- b\n  - b1\n  - b2\n- c\n  continued\n\n3. three\n4. four\n\n- [x] done\n- [ ] open\n');
  assert.match(out, /<ul><li><span class="mdtight">a<\/span><\/li><li><span class="mdtight">b<\/span><ul><li><span class="mdtight">b1<\/span><\/li><li><span class="mdtight">b2<\/span><\/li><\/ul><\/li><li><span class="mdtight">c continued<\/span><\/li><\/ul>/);
  assert.match(out, /<ol start="3"><li><span class="mdtight">three<\/span><\/li><li><span class="mdtight">four<\/span><\/li><\/ol>/);
  assert.match(out, /<ul class="tasks"><li class="task"><span class="taskbox done" role="img" aria-label="Done">☑<\/span><span class="mdtight">done<\/span><\/li><li class="task"><span class="taskbox" role="img" aria-label="Not done">☐<\/span>/);
  // A tab-indented continuation, as the generated resource pages use.
  assert.match(html('- `tag:<key>:`: tags are\n\tadded as properties'), /<code>tag:&lt;key&gt;:<\/code>: tags are added as properties/);
  // Loose items keep their paragraphs.
  assert.match(html('- one\n\n- two\n'), /<li><p>one<\/p><\/li><li><p>two<\/p><\/li>/);
});

test('tables with alignment, escaped pipes and code containing pipes', () => {
  const out = html('| Name | Count | Note |\n| :--- | ---: | :---: |\n| a \\| b | 3 | `x|y` |\n');
  assert.match(out, /<th class="al-left">Name<\/th><th class="al-right">Count<\/th><th class="al-center">Note<\/th>/);
  assert.match(out, /<td class="al-left">a \| b<\/td><td class="al-right">3<\/td><td class="al-center"><code>x\|y<\/code><\/td>/);
});

test('blockquotes and mkdocs admonitions in every title style', () => {
  assert.match(html('> quoted *text*\n> more'), /<blockquote><p>quoted <em>text<\/em> more<\/p><\/blockquote>/);
  const a = html('!!! warning\n    Be careful.\n\n!!! note "ProTip"\n    Use presets.\n\n!!! note - Using Properties\n    Filters use them.\n\n??? info "Folded"\n    Hidden.\n\n???+ tip\n    Shown.\n\n!!! note ""\n    No title.\n');
  assert.match(a, /<aside class="admon admon-warning" role="note" aria-label="Warning"><p class="admon-title">Warning<\/p><p>Be careful\.<\/p><\/aside>/);
  assert.match(a, /<p class="admon-title">ProTip<\/p><p>Use presets\.<\/p>/);
  assert.match(a, /<p class="admon-title">Using Properties<\/p><p>Filters use them\.<\/p>/);
  assert.match(a, /<details class="admon admon-info"><summary class="admon-title">Folded<\/summary><p>Hidden\.<\/p><\/details>/);
  assert.match(a, /<details class="admon admon-tip" open><summary class="admon-title">Tip<\/summary>/);
  assert.match(a, /<aside class="admon admon-note" role="note" aria-label="note"><p>No title\.<\/p><\/aside>/);
});

test('links resolve inside the bundle; images become their alt text', () => {
  const known = new Set(['docs/config-filtering.md', 'docs/features/overview.md', 'docs/index.md']);
  const out = html('[Filters](../config-filtering.md#types) [Here](#top) [Web](https://example.com/a "Site") [Mail](mailto:a@example.com) [Bad](javascript:alert(1)) [Gone](nope.md) <https://example.org> ![Diagram of runs](img/runs.png)', { path: 'docs/features/x.md', known });
  assert.match(out, /<a href="#" class="mdlink" data-doc="docs\/config-filtering.md" data-anchor="types">Filters<\/a>/);
  assert.match(out, /<a href="#" class="mdlink" data-anchor="top">Here<\/a>/);
  assert.match(out, /<a href="https:\/\/example.com\/a" class="mdlink ext" data-ext="https:\/\/example.com\/a" rel="noopener noreferrer" target="_blank" title="Site">Web<\/a>/);
  assert.match(out, /data-ext="mailto:a@example.com"/);
  assert.match(out, /<span class="mdlink blocked" [^>]*>Bad<\/span>/);
  assert.doesNotMatch(out, /href="javascript/);
  assert.match(out, /<span class="mdlink missing" title="docs\/features\/nope.md is not part of the bundled documentation.">Gone<\/span>/);
  assert.match(out, /<a href="https:\/\/example.org" class="mdlink ext"/);
  assert.match(out, /<span class="mdimg" role="img" aria-label="Image: Diagram of runs. Images are not bundled with the offline documentation."[^>]*>\[Image: Diagram of runs\]<\/span>/);
  assert.deepStrictEqual(M.resolveLink('docs/index.md', 'features/overview.md', known), { kind: 'doc', path: 'docs/features/overview.md', anchor: '' });
  assert.deepStrictEqual(M.resolveLink('README.md', 'docs/index.md', known), { kind: 'doc', path: 'docs/index.md', anchor: '' });
  assert.deepStrictEqual(M.resolveLink('docs/index.md', 'features/overview/', known), { kind: 'doc', path: 'docs/features/overview.md', anchor: '' });
});

test('HTML in an article is shown as text, never run', () => {
  const out = html('<script>alert(1)</script>\n\nText <img src=x onerror=alert(1)> & "quotes"\n\n[x](https://example.com/" onmouseover="alert(1))\n\n# <b>Head</b>\n\n| <i>cell</i> |\n| --- |\n| <svg onload=alert(1)> |');
  assert.doesNotMatch(out, /<script|<img|<b>|<i>|<svg|" onmouseover|<[a-z]+[^>]* onerror=/);
  // Every attribute value stays inside its quotes.
  for (const m of out.matchAll(/<[a-z0-9]+((?:\s+[a-z-]+(?:="[^"]*")?)*)\s*>/g)) assert.doesNotMatch(m[1].replace(/"[^"]*"/g, '""'), /\s(on\w+)=/);
  assert.match(out, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.match(out, /&lt;img src=x onerror=alert\(1\)&gt; &amp; &quot;quotes&quot;/);
  assert.match(out, /&lt;svg onload=alert\(1\)&gt;/);
  assert.strictEqual(M.escapeHtml(`<a href="x">'&'</a>`), '&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;');
});

test('front matter is dropped; table of contents and search helpers work', () => {
  const tree = M.parse('---\ngenerated: true\n---\n# Title\n\n## One\n\ntext about filters\n\n### Two\n\n```\nFilters in code\n```\n');
  assert.strictEqual(tree[0].type, 'heading');
  assert.deepStrictEqual(M.toc(tree), [{ level: 2, id: 'one', text: 'One' }, { level: 3, id: 'two', text: 'Two' }]);
  const text = M.textOf(tree);
  const re = M.searchRegex('filters');
  assert.strictEqual(M.countMatches(text, re), 2);
  assert.strictEqual(M.countMatches(text, M.searchRegex('filters', { icase: false })), 1);
  assert.strictEqual(M.countMatches(text, M.searchRegex('f[a-z]+s', { regex: true })), 2);
  assert.strictEqual(M.searchRegex('(', { regex: true }), null);
  assert.strictEqual(M.countMatches('axb a.b', M.searchRegex('a.b')), 1);
  assert.deepStrictEqual(M.splitMatches('Use filters and Filters', re), [{ text: 'Use ', hit: false }, { text: 'filters', hit: true }, { text: ' and ', hit: false }, { text: 'Filters', hit: true }]);
});

test('every bundled article parses and renders without raw HTML', () => {
  const docs = JSON.parse(fs.readFileSync(BUNDLE, 'utf8'));
  const known = new Set(docs.map((d) => d.path));
  for (const d of docs) {
    const out = M.toHTML(M.parse(d.body), { path: d.path, known });
    assert.ok(out.length > 0, d.path);
    assert.doesNotMatch(out, /<(script|iframe|object|embed|style|img|svg)\b/i, d.path);
  }
});

// ---------- The documentation bundle ----------
function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : e.name.endsWith('.md') ? [path.join(dir, e.name)] : []));
}

test('docs.json holds every Markdown article under docs/ and none is stale', (t) => {
  const docsDir = path.join(ROOT, 'docs');
  if (!fs.existsSync(docsDir)) return t.skip('the repository docs folder is not present');
  const bundle = JSON.parse(fs.readFileSync(BUNDLE, 'utf8'));
  const byPath = new Map(bundle.map((d) => [d.path, d]));
  const files = walk(docsDir).map((f) => path.relative(ROOT, f).split(path.sep).join('/'));
  const missing = files.filter((f) => !byPath.has(f));
  assert.deepStrictEqual(missing, [], `missing from desktop/data/docs.json; run npm run docs in desktop/: ${missing.join(', ')}`);
  const stale = files.filter((f) => byPath.get(f).hash !== crypto.createHash('sha256').update(fs.readFileSync(path.join(ROOT, f))).digest('hex'));
  assert.deepStrictEqual(stale, [], `stale in desktop/data/docs.json; run npm run docs in desktop/: ${stale.join(', ')}`);
  for (const d of bundle) { assert.ok(d.title && d.section && typeof d.body === 'string', d.path); }
  assert.strictEqual(bundle[0].path, 'docs/index.md', 'the bundle follows the mkdocs nav order');
  if (fs.existsSync(path.join(ROOT, 'README.md'))) assert.ok(byPath.has('README.md'));
});

test('bundle-docs --check passes on the committed bundle and fails on a stale one', (t) => {
  if (!fs.existsSync(path.join(ROOT, 'docs'))) return t.skip('the repository docs folder is not present');
  execFileSync(process.execPath, [BUNDLER, '--check'], { stdio: 'pipe' });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'docs-check-'));
  const out = path.join(dir, 'docs.json');
  const bundle = JSON.parse(fs.readFileSync(BUNDLE, 'utf8'));
  bundle[1].hash = '0'.repeat(64);
  bundle.splice(2, 1);
  fs.writeFileSync(out, JSON.stringify(bundle));
  const r = spawnSync(process.execPath, [BUNDLER, '--check'], { env: Object.assign({}, process.env, { DOCS_BUNDLE_OUT: out }), encoding: 'utf8' });
  assert.strictEqual(r.status, 1);
  assert.match(r.stderr, /stale/);
  assert.match(r.stderr, /missing: /);
  assert.match(r.stderr, /changed: /);
});

test('the server hands out the bundle even while the app is locked', async () => {
  const { createServer } = require('../src/server/server');
  const { FAKE_AWS, FAKE_NUKE, tmp } = require('./helpers');
  const dir = tmp();
  const app = createServer({ mode: 'desktop', dataDir: path.join(dir, 'data'), awsBin: FAKE_AWS, awsNukeBin: FAKE_NUKE, env: { FAKE_AWS_IDENTITY_FILE: path.join(dir, 'none.json'), AWS_CONFIG_FILE: path.join(dir, 'c'), AWS_SHARED_CREDENTIALS_FILE: path.join(dir, 'k'), AWS_PROFILE: '' } });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  try {
    const base = `http://127.0.0.1:${app.server.address().port}`;
    const st = await (await fetch(`${base}/api/state`, { headers: { 'x-app-token': app.appToken } })).json();
    assert.strictEqual(st.locked, true);
    const res = await fetch(`${base}/api/docs`, { headers: { 'x-app-token': app.appToken } });
    assert.strictEqual(res.status, 200);
    const body = await res.json();
    assert.ok(Array.isArray(body.docs) && body.docs.length > 10);
    assert.ok(body.docs.every((d) => d.path && d.title && typeof d.body === 'string'));
    assert.strictEqual((await fetch(`${base}/api/docs`)).status, 401);
  } finally { await new Promise((r) => app.server.close(r)); }
});

// ---------- Info buttons ----------
const uiSources = () => fs.readdirSync(UI).filter((f) => f.endsWith('.js') && f !== 'explain.js').map((f) => ({ f, s: fs.readFileSync(path.join(UI, f), 'utf8') }));

test('every data-info key in the UI has an explanation, and every explanation is used', () => {
  const used = new Map();
  for (const { f, s } of uiSources()) {
    for (const m of s.matchAll(/'data-info':\s*'([^']+)'/g)) used.set(m[1], f);
    for (const m of s.matchAll(/infoButton\('([^']+)'/g)) used.set(m[1], f);
  }
  assert.ok(used.size >= 20, `only ${used.size} marked controls found`);
  const missing = [...used.keys()].filter((k) => !INFO[k]);
  assert.deepStrictEqual(missing, [], `data-info keys without an INFO entry in explain.js: ${missing.map((k) => `${k} (${used.get(k)})`).join(', ')}`);
  const unused = Object.keys(INFO).filter((k) => !used.has(k));
  assert.deepStrictEqual(unused, [], `INFO entries no control uses: ${unused.join(', ')}`);
  for (const [k, v] of Object.entries(INFO)) {
    assert.ok(v.title && v.what && v.what.length > 40, `${k}: title and a full explanation`);
    assert.ok(Array.isArray(v.steps) && v.steps.length >= 2, `${k}: guided steps`);
    assert.ok(v.example, `${k}: a worked example`);
    assert.ok(v.play && v.play.kind, `${k}: a practice copy`);
  }
});

test('the marked screens all carry info buttons', () => {
  const src = Object.fromEntries(uiSources().map(({ f, s }) => [f, s]));
  const keys = (f) => [...src[f].matchAll(/'data-info':\s*'([^.']+)\./g)].map((m) => m[1]);
  assert.deepStrictEqual([...new Set(keys('app.js'))].sort(), ['fullnuke', 'run', 'servers', 'signin', 'states']);
  assert.deepStrictEqual([...new Set(keys('studio.js'))], ['studio']);
  assert.deepStrictEqual([...new Set(keys('clouds.js'))], ['clouds']);
  assert.match(src['shell.js'], /HP\.settingInfo\(r\)/, 'every settings row gets an info button through rowEl');
  assert.match(src['shell.js'], /HP\.settingMore\(r\)/, 'every settings row gets a More panel through rowEl');
});

// ---------- Settings that explain themselves ----------
function settingLabels() {
  const labels = new Map();
  for (const { f, s } of uiSources()) {
    for (const m of s.matchAll(/\{\s*grp:\s*'[^']+',\s*label:\s*(?:[\w.()]+\s*\|\|\s*)?'((?:[^'\\]|\\.)+)'/g)) labels.set(m[1].replace(/\\'/g, "'"), f);
  }
  // Focus modes are built from a list: ['key', 'Label', 'Help'].
  const personal = fs.readFileSync(path.join(UI, 'personal.js'), 'utf8');
  const modes = /const MODES = \[([\s\S]*?)\n\s*\];/.exec(personal);
  if (modes) for (const m of modes[1].matchAll(/\['\w+',\s*'([^']+)'/g)) labels.set(m[1], 'personal.js');
  return labels;
}

test('every settings row label has an explanation with a default', () => {
  const labels = settingLabels();
  assert.ok(labels.size >= 40, `only ${labels.size} settings rows found`);
  for (const must of ['Launch code', 'Theme', 'Volume', 'Focus', 'School mode', 'Clean-up reminder', 'Changelog']) assert.ok(labels.has(must), must);
  const missing = [...labels.keys()].filter((l) => !SETTINGS[l]);
  assert.deepStrictEqual(missing, [], `settings rows without a SETTINGS entry in explain.js: ${missing.map((l) => `${l} (${labels.get(l)})`).join(', ')}`);
  for (const [label, e] of Object.entries(SETTINGS)) {
    assert.ok(e.what && e.what.length > 30 && e.what.toLowerCase() !== label.toLowerCase(), `${label}: a full explanation`);
    if (e.prefKey != null) assert.ok(e.defLabel, `${label}: a default label`);
  }
  for (const [word, label] of ALIASES) assert.ok(SETTINGS[label], word);
});

test('provenance says who set a value', () => {
  assert.strictEqual(provenanceOf(SETTINGS.Theme, {}), 'Built-in default: Dark');
  assert.strictEqual(provenanceOf(SETTINGS.Theme, { theme: 'light' }), 'Saved by you');
  assert.strictEqual(provenanceOf(SETTINGS.Theme, { theme: 'dark' }), 'Saved by you');
  assert.strictEqual(provenanceOf(SETTINGS.Focus, { adhd: { lowstim: true } }), 'Built-in default: Off');
  assert.strictEqual(provenanceOf(SETTINGS.Focus, { adhd: { focus: false } }), 'Saved by you');
  assert.strictEqual(provenanceOf(SETTINGS['Speed and pitch'], { voicePitch: 1.2 }), 'Saved by you');
  assert.strictEqual(provenanceOf(SETTINGS['Export settings'], { theme: 'light' }), 'Action, nothing saved');
  assert.strictEqual(provenanceOf(SETTINGS.Version, {}), 'Read-only, nothing saved.');
  assert.strictEqual(provenanceOf(undefined, {}), 'No explanation yet.');
});
