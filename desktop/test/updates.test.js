'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { Updates, errorExcerpt, buildOf } = require('../src/engine/updates');

const R = 'https://api.github.com/repos/Ding-Ding-Projects/material-aws-nuke';
function fake(map) {
  const calls = [];
  const fetchJson = async (url) => { calls.push(url); for (const [k, v] of Object.entries(map)) if (url.startsWith(R + k)) { if (v instanceof Error) throw v; return typeof v === 'function' ? v(url) : v; } throw new Error(`unexpected ${url}`); };
  return { fetchJson, calls };
}
const rel = (n, sha) => ({ tag_name: `desktop-v0.1.0-build.${n}`, target_commitish: sha, published_at: `2026-12-15T16:${10 + n}:00Z`, html_url: `https://x/r/${n}`, draft: false });
const run = (n, status, conclusion, sha = 'b'.repeat(40)) => ({ id: 100 + n, run_number: n, status, conclusion, head_sha: sha, html_url: `https://x/run/${n}`, display_title: `run ${n}`, run_started_at: '2026-12-15T16:00:00Z', created_at: '2026-12-15T16:00:00Z', updated_at: '2026-12-15T16:10:00Z' });
const jobs = { jobs: [
  { id: 1, name: 'test', status: 'completed', conclusion: 'success', html_url: 'https://x/job/1', steps: [{ number: 1, name: 'check out', status: 'completed', conclusion: 'success' }] },
  { id: 2, name: 'build (windows-latest)', status: 'in_progress', conclusion: null, html_url: 'https://x/job/2', steps: [{ number: 1, name: 'check out', status: 'completed', conclusion: 'success' }, { number: 2, name: 'package', status: 'in_progress', conclusion: null }] },
] };

test('build numbers come from release tags', () => {
  assert.strictEqual(buildOf('desktop-v0.1.0-build.12'), 12);
  assert.strictEqual(buildOf('v3.0.0'), null);
});

test('a newer build in flight shows as coming, with real job and step progress', async () => {
  const f = fake({ '/releases': [rel(9, 'a'.repeat(40))], '/actions/workflows': { workflow_runs: [run(11, 'in_progress', null), run(9, 'completed', 'success')] }, '/actions/runs/111/jobs': jobs, '/compare/': { commits: [{ sha: 'c1', commit: { message: 'feat: one\n\nbody' } }] } });
  const u = new Updates({ version: '0.1.0', build: 9, sha: 'a'.repeat(40), fetchJson: f.fetchJson });
  const s = await u.status();
  assert.strictEqual(s.state, 'coming');
  assert.strictEqual(s.build.number, 11);
  assert.strictEqual(s.build.jobs.length, 2);
  assert.strictEqual(s.build.jobs[1].steps[1].url, 'https://x/job/2#step:2:1');
  assert.strictEqual(s.build.progress, (1 + 0.5) / 2);
  assert.strictEqual(s.build.estimateMs, 600000);
  assert.deepStrictEqual(s.build.contents, [{ sha: 'c1', text: 'feat: one' }]);
});

test('a failed newer build links its error line', async () => {
  const bad = { jobs: [{ id: 3, name: 'test', status: 'completed', conclusion: 'failure', html_url: 'https://x/job/3', steps: [{ number: 4, name: 'unit tests', status: 'completed', conclusion: 'failure' }] }] };
  const log = ['2026-12-15T16:00:00.0Z ok', '2026-12-15T16:00:01.0Z ##[error]boom', 'after'].join('\n');
  const f = fake({ '/releases': [rel(9, 'a'.repeat(40))], '/actions/workflows': { workflow_runs: [run(10, 'completed', 'failure')] }, '/actions/runs/110/jobs': bad, '/compare/': { commits: [] }, '/actions/jobs/3/logs': log });
  const s = await new Updates({ build: 9, fetchJson: f.fetchJson }).status();
  assert.strictEqual(s.state, 'failed');
  assert.strictEqual(s.build.failure.step, 'unit tests');
  assert.strictEqual(s.build.failure.url, 'https://x/job/3#step:4:2');
  assert.ok(s.build.failure.lines.find((l) => l.error).text.includes('boom'));
});

test('published newer release is offered, and no build info is unknown', async () => {
  const f = fake({ '/releases': [rel(12, 'a'.repeat(40))], '/actions/workflows': { workflow_runs: [run(12, 'completed', 'success')] } });
  assert.strictEqual((await new Updates({ build: 9, fetchJson: f.fetchJson }).status()).state, 'available');
  assert.strictEqual((await new Updates({ build: 12, fetchJson: f.fetchJson }).status()).state, 'current');
  assert.strictEqual((await new Updates({ build: null, fetchJson: f.fetchJson }).status()).state, 'unknown');
});

test('offline is reported and results are cached', async () => {
  let n = 0;
  const u = new Updates({ build: 1, fetchJson: async () => { n++; throw new Error('no network'); } });
  assert.strictEqual((await u.status()).state, 'offline');
  await u.status();
  assert.strictEqual(n, 1);
});

test('error excerpt keeps line numbers', () => {
  const e = errorExcerpt('a\nb\n##[error]c', 'https://x/j', 7);
  assert.strictEqual(e.line, 3);
  assert.strictEqual(e.url, 'https://x/j#step:7:3');
});
