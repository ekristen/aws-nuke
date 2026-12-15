'use strict';
// Runs aws-nuke as a child process and turns its output into events.
const { spawn } = require('child_process');
const { EventEmitter } = require('events');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { parseLine, Tracker } = require('./logparse');
const deps = require('./deps');

function isFakeBinary(bin) {
  return /fake-(aws|azure|gcp)-nuke/.test(path.basename(String(bin)));
}

// Guard: automated environments may only ever do real runs against the fake binary.
function assertRealRunAllowed(bin, env = process.env) {
  if (isFakeBinary(bin)) return;
  if (env.CI || env.GITHUB_ACTIONS || env.MATERIAL_AWS_NUKE_NO_REAL_RUNS === '1') {
    throw new Error('Real runs are disabled in automated environments. Use the fake engine for tests.');
  }
}

function buildArgs(opts) {
  if (opts.cloud && opts.cloud !== 'aws') return require('./clouds').buildArgs(opts.cloud, opts);
  const a = ['run', '--config', opts.configPath, '--log-format', 'json'];
  if (opts.real) a.push('--no-dry-run', '--no-prompt', '--prompt-delay', String(opts.promptDelay ?? 3));
  for (const t of opts.include || []) a.push('--include', t);
  for (const t of opts.exclude || []) a.push('--exclude', t);
  for (const t of opts.cloudControl || []) a.push('--cloud-control', t);
  if (opts.quiet) a.push('--quiet');
  if (opts.waitOnDependencies !== false) a.push('--feature-flag', 'wait-on-dependencies');
  if (opts.filterGroups) a.push('--feature-flag', 'filter-groups');
  if (opts.parallelQueries) a.push('--parallel-queries', String(opts.parallelQueries));
  if (opts.runSleepDelay) a.push('--run-sleep-delay', `${opts.runSleepDelay}s`);
  if (opts.noAliasCheck) a.push('--no-alias-check');
  if (opts.maxWaitRetries != null) a.push('--max-wait-retries', String(opts.maxWaitRetries));
  if (opts.profile) a.push('--profile', opts.profile);
  if (opts.defaultRegion) a.push('--default-region', opts.defaultRegion);
  if (opts.assumeRoleArn) a.push('--assume-role-arn', opts.assumeRoleArn);
  if (opts.logLevel) a.push('--log-level', opts.logLevel);
  return a;
}

class Run extends EventEmitter {
  constructor(opts) {
    super();
    this.id = opts.id || crypto.randomBytes(6).toString('hex');
    this.opts = opts;
    this.tracker = new Tracker();
    this.lines = [];
    this.status = 'starting';
    this.passes = 0;
  }

  start() {
    const { bin, real } = this.opts;
    if (real) assertRealRunAllowed(bin, Object.assign({}, process.env, this.opts.env || {}));
    this.startedAt = Date.now();
    this.pass(this.opts.include || []);
    return this;
  }

  pass(include) {
    this.passes++;
    const args = buildArgs(Object.assign({}, this.opts, { include }));
    const env = Object.assign({}, process.env, this.opts.env || {}, { NO_COLOR: '1' });
    if (this.opts.profile) env.AWS_PROFILE = this.opts.profile;
    const cmd = /\.js$/.test(this.opts.bin) ? process.execPath : this.opts.bin;
    const argv = /\.js$/.test(this.opts.bin) ? [this.opts.bin, ...args] : args;
    if (/\.js$/.test(this.opts.bin)) env.ELECTRON_RUN_AS_NODE = '1';
    this.status = 'running';
    this.emit('status', { status: this.status, pass: this.passes, args });
    const child = spawn(cmd, argv, { env, windowsHide: true });
    this.child = child;
    let buf = '';
    const onData = (chunk) => {
      buf += chunk.toString();
      let i;
      while ((i = buf.indexOf('\n')) >= 0) { this.line(buf.slice(0, i)); buf = buf.slice(i + 1); }
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    child.on('close', (code) => {
      if (buf) this.line(buf);
      this.child = null;
      this.afterPass(code);
    });
    child.on('error', (err) => { this.status = 'error'; this.emit('error-message', err.message); this.emit('done', this.result(1)); });
  }

  line(raw) {
    const ev = parseLine(raw);
    if (!ev) return;
    this.lines.push(raw);
    if (this.lines.length > 20000) this.lines.shift();
    this.tracker.push(ev);
    if (ev.kind === 'item' && this.opts.real && (ev.state === 'removing' || ev.state === 'removed' || ev.state === 'failed')) {
      ev.big = deps.isBig(ev, this.tracker.list());
    }
    this.emit('event', ev);
  }

  afterPass(code) {
    if (this.stopped) { this.status = 'stopped'; return this.emit('done', this.result(code)); }
    const items = this.tracker.list();
    const failed = items.filter((i) => i.state === 'failed');
    // Dependency-first follow-up: one extra pass that retries blocked items together with their in-run dependents.
    // azure-nuke and gcp-nuke have no --include flag, so the follow-up pass is for aws-nuke only.
    if (this.opts.real && failed.length && (!this.opts.cloud || this.opts.cloud === 'aws') && this.passes < (this.opts.maxPasses || 3)) {
      const types = deps.followUpTypes(failed, items);
      const allowed = this.opts.include && this.opts.include.length ? types.filter((t) => this.opts.include.includes(t)) : types;
      if (allowed.length) {
        this.emit('dependency-pass', { types: allowed, blocked: failed.map((f) => ({ region: f.region, type: f.type, id: f.id })) });
        return this.pass(allowed);
      }
    }
    this.status = code === 0 ? 'done' : 'failed';
    this.emit('done', this.result(code));
  }

  result(code) {
    return { id: this.id, code, real: !!this.opts.real, passes: this.passes, counts: this.tracker.counts(), summary: this.tracker.summary, finishedAt: Date.now(), startedAt: this.startedAt, items: this.tracker.list().map(({ history, ...rest }) => rest) };
  }

  stop() {
    this.stopped = true;
    if (this.child) this.child.kill(os.platform() === 'win32' ? undefined : 'SIGINT');
  }
}

function writeConfig(dir, yaml, model) {
  fs.mkdirSync(dir, { recursive: true });
  const p = path.join(dir, `config-${Date.now()}.yaml`);
  fs.writeFileSync(p, yaml, { mode: 0o600 });
  fs.writeFileSync(p + '.json', JSON.stringify(model, null, 2), { mode: 0o600 });
  return p;
}

module.exports = { Run, buildArgs, assertRealRunAllowed, isFakeBinary, writeConfig };
