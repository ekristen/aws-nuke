'use strict';
// Job queue core: jobs the user starts while another is running wait in line instead of being
// refused. Pure state, no timers and no network, so the browser, the tests and any later
// server use share the same rules.
//
// States: queued -> running -> done | failed, and queued | paused -> cancelled.
// A job that waited behind one that failed is paused with the reason, never run blind; the user
// then chooses Try again (the failed job goes back to the front), Run now, or Cancel.
// One job runs at a time. A job started outside the queue (for example a real run, which always
// asks for its own confirmations right before it starts) is an "outside" job: the queue waits for it.
(function (root, f) { if (typeof module === 'object' && module.exports) module.exports = f(); else root.JobQueue = f(); })(typeof self !== 'undefined' ? self : this, function () {
  const STATES = ['queued', 'running', 'paused', 'done', 'failed', 'cancelled'];
  const FINISHED = new Set(['done', 'failed', 'cancelled']);
  const KEEP_FINISHED = 50;

  function create(saved, now = () => Date.now()) {
    const q = { jobs: [], outside: null, seq: 0 };
    if (saved) load(saved);
    let listeners = [];
    const emit = (what, job) => { for (const fn of listeners) { try { fn(what, job); } catch { /* a listener never breaks the queue */ } } };

    function load(data) {
      let d;
      try { d = typeof data === 'string' ? JSON.parse(data) : data; } catch { return; } // a damaged save starts an empty queue
      if (!d || !Array.isArray(d.jobs)) return;
      q.jobs = d.jobs.filter((j) => j && j.id && STATES.includes(j.state)).map((j) => Object.assign({}, j));
      q.seq = Number(d.seq) || q.jobs.length;
    }
    const sameWork = (a, b) => a.kind === b.kind && JSON.stringify(a.args || {}) === JSON.stringify(b.args || {});
    const get = (id) => q.jobs.find((j) => j.id === id) || null;
    const waiting = () => q.jobs.filter((j) => j.state === 'queued' || j.state === 'paused');
    const running = () => q.jobs.find((j) => j.state === 'running') || null;
    const busyLabel = () => (running() ? running().label : q.outside ? q.outside.label : null);
    function prune() {
      const done = q.jobs.filter((j) => FINISHED.has(j.state));
      if (done.length <= KEEP_FINISHED) return;
      const drop = new Set(done.sort((a, b) => (a.endedAt || 0) - (b.endedAt || 0)).slice(0, done.length - KEEP_FINISHED).map((j) => j.id));
      q.jobs = q.jobs.filter((j) => !drop.has(j.id));
    }
    // The order of waiting jobs is the order of q.jobs; finished ones stay where they were for history.
    function moveWaiting(id, toIndex) {
      const list = waiting();
      const from = list.findIndex((j) => j.id === id);
      if (from < 0) return false;
      const to = Math.max(0, Math.min(list.length - 1, toIndex));
      if (to === from) return false;
      const [job] = list.splice(from, 1);
      list.splice(to, 0, job);
      const rest = q.jobs.filter((j) => j.state !== 'queued' && j.state !== 'paused');
      q.jobs = rest.concat(list);
      return true;
    }

    const api = {
      // { kind, label, args } -> { ok, job, position, after } or { ok: false, reason, job }.
      // A job identical to one already waiting or running is refused, so a double press cannot
      // start the same scan twice.
      enqueue(spec) {
        if (!spec || !spec.kind) return { ok: false, reason: 'A job needs a kind.' };
        const dup = q.jobs.find((j) => (j.state === 'queued' || j.state === 'paused' || j.state === 'running') && sameWork(j, spec));
        if (dup) return { ok: false, reason: dup.state === 'running' ? `${dup.label} is already running.` : `${dup.label} is already in the queue.`, job: dup };
        const job = { id: `job-${++q.seq}`, kind: spec.kind, label: spec.label || spec.kind, args: spec.args || {}, state: 'queued', queuedAt: now(), after: busyLabel(), attempts: 0, progress: null };
        q.jobs.push(job);
        prune();
        emit('queued', job);
        return { ok: true, job, position: api.position(job.id), after: job.after };
      },
      // The next job to start, or null while something runs, nothing waits, or the head is paused.
      next() {
        if (running() || q.outside) return null;
        const head = waiting()[0];
        return head && head.state === 'queued' ? head : null;
      },
      start(id) {
        const j = get(id);
        if (!j || j.state !== 'queued' || running() || q.outside) return false;
        j.state = 'running'; j.startedAt = now(); j.attempts += 1; j.progress = { percent: null, stage: 'Starting' }; j.reason = null;
        emit('started', j);
        return true;
      },
      // p: { percent (0-100 or null when unknown), stage, detail }
      progress(id, p) {
        const j = get(id);
        if (!j || j.state !== 'running') return false;
        const percent = p.percent == null ? null : Math.max(0, Math.min(100, Math.round(p.percent)));
        j.progress = { percent, stage: p.stage || (j.progress && j.progress.stage) || '', detail: p.detail || '' };
        emit('progress', j);
        return true;
      },
      // Ends the running job. A failure pauses the job that waited right behind it.
      finish(id, ok, reason, result) {
        const j = get(id);
        if (!j || j.state !== 'running') return false;
        j.state = ok ? 'done' : 'failed'; j.endedAt = now(); j.reason = ok ? null : (reason || 'It did not finish.'); j.result = result || null;
        if (ok) j.progress = { percent: 100, stage: 'Finished', detail: '' };
        if (!ok) { const head = waiting()[0]; if (head && head.state === 'queued') { head.state = 'paused'; head.reason = `${j.label} failed: ${j.reason}`; emit('paused', head); } }
        emit(ok ? 'done' : 'failed', j);
        prune();
        return true;
      },
      cancel(id) {
        const j = get(id);
        if (!j || (j.state !== 'queued' && j.state !== 'paused')) return false;
        j.state = 'cancelled'; j.endedAt = now();
        emit('cancelled', j);
        return true;
      },
      cancelAll() { let n = 0; for (const j of waiting()) if (api.cancel(j.id)) n++; return n; },
      // Try again: a failed or cancelled job goes back to the front of the line as a new attempt.
      retry(id) {
        const j = get(id);
        if (!j || (j.state !== 'failed' && j.state !== 'cancelled')) return { ok: false, reason: 'Only a failed or cancelled job can be tried again.' };
        const r = api.enqueue({ kind: j.kind, label: j.label, args: j.args });
        if (!r.ok) return r;
        r.job.retryOf = j.id;
        moveWaiting(r.job.id, 0);
        for (const w of waiting()) if (w.state === 'paused') { w.state = 'queued'; w.reason = null; }
        moveWaiting(r.job.id, 0);
        emit('reordered', r.job);
        return Object.assign(r, { position: api.position(r.job.id) });
      },
      // Run now: a paused job goes to the front and may start as soon as nothing runs.
      resume(id) {
        const j = get(id);
        if (!j || j.state !== 'paused') return false;
        j.state = 'queued'; j.reason = null;
        moveWaiting(id, 0);
        emit('resumed', j);
        return true;
      },
      move(id, delta) { const i = waiting().findIndex((j) => j.id === id); if (i < 0) return false; const ok = moveWaiting(id, i + delta); if (ok) emit('reordered', get(id)); return ok; },
      moveTo(id, index) { const ok = moveWaiting(id, index); if (ok) emit('reordered', get(id)); return ok; },
      // A job running outside the queue: { label } or null when it ends.
      setOutside(job) { q.outside = job ? { label: job.label || 'Another job', id: job.id || null } : null; emit('outside', q.outside); },
      outside: () => q.outside,
      // 1-based place among waiting jobs; 0 when it is not waiting.
      position(id) { const i = waiting().findIndex((j) => j.id === id); return i + 1; },
      // What a waiting job waits for: the job ahead of it, or what runs now.
      waitsFor(id) {
        const list = waiting();
        const i = list.findIndex((j) => j.id === id);
        if (i < 0) return null;
        if (i > 0) return list[i - 1].label;
        return busyLabel();
      },
      get, running, waiting, busyLabel,
      all: () => q.jobs.slice(),
      clearFinished() { const before = q.jobs.length; q.jobs = q.jobs.filter((j) => !FINISHED.has(j.state)); return before - q.jobs.length; },
      // After a reload: a job saved as running is checked against what really runs now.
      // isActive(job) -> true when it still runs; otherwise ended(job) -> { ok, reason } or null if unknown.
      reconcile(isActive, ended) {
        for (const j of q.jobs.filter((x) => x.state === 'running')) {
          if (isActive(j)) continue;
          const r = ended ? ended(j) : null;
          j.state = r && r.ok ? 'done' : 'failed'; j.endedAt = now(); j.reason = r && r.ok ? null : ((r && r.reason) || 'The app restarted before it finished.');
          if (j.state === 'failed') { const head = waiting()[0]; if (head && head.state === 'queued') { head.state = 'paused'; head.reason = `${j.label} failed: ${j.reason}`; } }
        }
      },
      serialize: () => JSON.stringify({ version: 1, seq: q.seq, jobs: q.jobs }),
      on(fn) { listeners.push(fn); return () => { listeners = listeners.filter((x) => x !== fn); }; },
    };
    return api;
  }

  return { create, STATES };
});
