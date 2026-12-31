// Writes data/changelog.json from the repository history: every commit that changed the desktop app,
// its design boards or its release workflow, grouped by the release that first shipped it.
// usage: node scripts/changelog.mjs [releases.json]
// releases.json is the output of `gh api repos/<owner>/<repo>/releases` (optional; without it every
// entry is listed as unreleased).
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', '..');
const git = (...a) => execFileSync('git', a, { cwd: root, encoding: 'utf8' }).trim();
const REPO = 'https://github.com/Ding-Ding-Projects/material-aws-nuke';
const KINDS = { feat: 'Added', fix: 'Fixed', perf: 'Improved', refactor: 'Changed', docs: 'Documentation', design: 'Design', ci: 'Build and release', test: 'Tests', build: 'Build and release', chore: 'Maintenance' };

const log = git('log', '--format=%H%x1f%cI%x1f%s', '--', 'desktop', 'design', '.github/workflows/desktop.yml');
const commits = log ? log.split('\n').map((l) => { const [sha, date, subject] = l.split('\x1f'); return { sha, date, subject }; }) : [];
const releases = (process.argv[2] ? JSON.parse(fs.readFileSync(process.argv[2], 'utf8')) : [])
  .filter((r) => /^desktop-v/.test(r.tag_name) && /^[0-9a-f]{40}$/.test(r.target_commitish || ''))
  .map((r) => ({ tag: r.tag_name, sha: r.target_commitish, date: r.published_at }));

// The release that first contains a commit is the oldest release whose target has it as an ancestor.
const order = releases.slice().sort((a, b) => a.date.localeCompare(b.date));
const isAncestor = (a, b) => { try { execFileSync('git', ['merge-base', '--is-ancestor', a, b], { cwd: root }); return true; } catch { return false; } };
function releaseOf(sha) { for (const r of order) if (isAncestor(sha, r.sha)) return r; return null; }

const groups = new Map();
for (const c of commits) {
  const m = /^(\w+)(\([^)]*\))?!?:\s*(.+)$/.exec(c.subject);
  const type = m ? m[1] : 'chore';
  const entry = { sha: c.sha, date: c.date, category: KINDS[type] || 'Changed', scope: m && m[2] ? m[2].slice(1, -1) : '', text: m ? m[3] : c.subject };
  const r = releaseOf(c.sha);
  const key = r ? r.tag : 'unreleased';
  if (!groups.has(key)) groups.set(key, { version: r ? r.tag.replace(/^desktop-v/, '') : 'Unreleased', tag: r ? r.tag : null, date: r ? r.date : null, entries: [] });
  groups.get(key).entries.push(entry);
}
const versions = [...groups.values()].sort((a, b) => (b.date || '9999').localeCompare(a.date || '9999'));
const out = { repository: REPO, generatedFrom: git('rev-parse', 'HEAD'), versions };
fs.writeFileSync(path.join(here, '..', 'data', 'changelog.json'), JSON.stringify(out, null, 2) + '\n');
console.log(`changelog: ${commits.length} entries in ${versions.length} versions`);
