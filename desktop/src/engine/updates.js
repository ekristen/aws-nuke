'use strict';
// Watches the project's public releases and its desktop build workflow so the app can say
// "Update coming soon" with the real progress of a newer build, or offer a published update.
// It only reads. It never downloads or installs anything.
const https = require('https');

const REPO = 'Ding-Ding-Projects/material-aws-nuke';
const API = 'https://api.github.com';

function getJson(url, redirects = 3) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    if (u.protocol !== 'https:') return reject(new Error('Only https is allowed.'));
    https.get(u, { headers: { 'User-Agent': 'material-aws-nuke', Accept: 'application/vnd.github+json' }, timeout: 15000 }, (res) => {
      if ([301, 302, 307, 308].includes(res.statusCode) && res.headers.location && redirects > 0) { res.resume(); return resolve(getJson(new URL(res.headers.location, u).toString(), redirects - 1)); }
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (c) => { body += c; if (body.length > 8 * 1024 * 1024) res.destroy(new Error('Response too large.')); });
      res.on('end', () => {
        if (res.statusCode !== 200) return reject(Object.assign(new Error(`GitHub answered HTTP ${res.statusCode}`), { status: res.statusCode }));
        if (/json/.test(res.headers['content-type'] || '')) { try { return resolve(JSON.parse(body)); } catch (e) { return reject(e); } }
        resolve(body);
      });
    }).on('error', reject).on('timeout', function () { this.destroy(new Error('GitHub did not answer in time.')); });
  });
}

const buildOf = (tag) => { const m = /-build\.(\d+)$/.exec(tag || ''); return m ? Number(m[1]) : null; };
const ms = (a, b) => (a && b ? new Date(b) - new Date(a) : null);

function stepView(s, jobUrl) {
  return { number: s.number, name: s.name, status: s.status, conclusion: s.conclusion, startedAt: s.started_at, completedAt: s.completed_at, url: `${jobUrl}#step:${s.number}:1` };
}
function jobView(j) {
  const steps = (j.steps || []).map((s) => stepView(s, j.html_url));
  const done = steps.filter((s) => s.status === 'completed').length;
  return { id: j.id, name: j.name, status: j.status, conclusion: j.conclusion, startedAt: j.started_at, completedAt: j.completed_at, url: j.html_url, steps, progress: steps.length ? done / steps.length : (j.status === 'completed' ? 1 : 0) };
}

// The lines around the first error in a finished job's log, each linked to its line on GitHub.
function errorExcerpt(log, jobUrl, step) {
  const lines = String(log).split('\n').map((l) => l.replace(/^\d{4}-\d\d-\d\dT[\d:.]+Z\s?/, ''));
  let at = lines.findIndex((l) => /##\[error\]/.test(l));
  if (at < 0) at = lines.length - 1;
  const from = Math.max(0, at - 12);
  return { line: at + 1, url: step ? `${jobUrl}#step:${step}:${at + 1}` : jobUrl, lines: lines.slice(from, at + 3).map((text, i) => ({ n: from + i + 1, text: text.slice(0, 400), error: from + i === at })) };
}

class Updates {
  constructor({ version = '0.0.0', build = null, sha = null, fetchJson = getJson, now = () => Date.now(), ttl = 60000 } = {}) {
    Object.assign(this, { version, build, sha, fetchJson, now, ttl });
    this.cache = null;
  }

  async status(force) {
    if (!force && this.cache && this.now() - this.cache.at < this.ttl) return this.cache.value;
    let value;
    try { value = await this.compute(); } catch (e) { value = { state: 'offline', message: `Could not reach GitHub: ${e.message}`, current: this.current() }; }
    value.checkedAt = new Date(this.now()).toISOString();
    this.cache = { at: this.now(), value };
    return value;
  }

  current() { return { version: this.version, build: this.build, sha: this.sha }; }

  async compute() {
    const current = this.current();
    const rels = (await this.fetchJson(`${API}/repos/${REPO}/releases?per_page=20`)).filter((r) => /^desktop-v/.test(r.tag_name) && !r.draft)
      .map((r) => ({ tag: r.tag_name, build: buildOf(r.tag_name), sha: r.target_commitish, publishedAt: r.published_at, url: r.html_url }))
      .sort((a, b) => (b.build || 0) - (a.build || 0));
    const latest = rels[0] || null;
    const runs = ((await this.fetchJson(`${API}/repos/${REPO}/actions/workflows/desktop.yml/runs?branch=main&event=push&per_page=10`)).workflow_runs || []);
    const newestKnown = Math.max(current.build || 0, latest ? latest.build || 0 : 0);
    const newer = runs.filter((r) => r.run_number > newestKnown).sort((a, b) => b.run_number - a.run_number);
    // Estimate from the last finished successful runs, clearly labelled as an estimate.
    const durations = runs.filter((r) => r.conclusion === 'success').map((r) => ms(r.run_started_at, r.updated_at)).filter((d) => d > 0).slice(0, 5);
    const estimateMs = durations.length ? Math.round(durations.reduce((a, b) => a + b, 0) / durations.length) : null;

    const inflight = newer.find((r) => r.status !== 'completed');
    const failed = !inflight && newer.find((r) => r.status === 'completed' && r.conclusion !== 'success' && r.conclusion !== 'skipped' && r.conclusion !== 'cancelled');
    const run = inflight || failed;
    if (run) {
      const jobs = ((await this.fetchJson(`${API}/repos/${REPO}/actions/runs/${run.id}/jobs?per_page=50`)).jobs || []).map(jobView);
      let contents = [];
      const base = latest ? latest.sha : current.sha;
      if (base) { try { contents = ((await this.fetchJson(`${API}/repos/${REPO}/compare/${base}...${run.head_sha}`)).commits || []).map((c) => ({ sha: c.sha, text: String(c.commit.message).split('\n')[0] })).reverse(); } catch { contents = []; } }
      let failure = null;
      const bad = jobs.find((j) => j.conclusion === 'failure');
      if (bad) {
        const step = bad.steps.find((s) => s.conclusion === 'failure');
        try { failure = Object.assign({ job: bad.name, step: step ? step.name : null }, errorExcerpt(await this.fetchJson(`${API}/repos/${REPO}/actions/jobs/${bad.id}/logs`), bad.url, step && step.number)); } catch { failure = { job: bad.name, step: step ? step.name : null, url: step ? step.url : bad.url, lines: [], note: 'GitHub has not published this log yet.' }; }
      }
      const total = jobs.length || 1;
      return {
        state: inflight ? 'coming' : 'failed', current, latest,
        build: { number: run.run_number, sha: run.head_sha, title: run.display_title, url: run.html_url, status: run.status, conclusion: run.conclusion, startedAt: run.run_started_at || run.created_at, estimateMs, jobs, progress: jobs.reduce((a, j) => a + j.progress, 0) / total, contents, failure },
      };
    }
    if (latest && current.build != null && (latest.build || 0) > current.build) return { state: 'available', current, latest };
    if (current.build == null) return { state: 'unknown', current, latest, message: 'This copy was not made by the release workflow, so it cannot tell which build it is.' };
    return { state: 'current', current, latest };
  }
}

module.exports = { Updates, errorExcerpt, buildOf, REPO };
