'use strict';
// Data tools: live charts fed by real run events, collapsible filter and statistics panels,
// bulk selection with previews, results and undo, and the export dialog (nine formats, or
// several at once in a ZIP). Everything stays on this computer.
(function () {
  const { h, ic } = window.UI;
  const X = window.ExportFmt;
  const App = () => window.App;
  const t = (s) => (window.UI.t ? window.UI.t(s) : s);
  const toast = (s, k) => window.UI.toast(s, k);
  const searchx = (o) => (window.Shell && window.Shell.searchx ? window.Shell.searchx(o) : window.UI.searchx(o));
  const plural = (n, one, many) => `${n} ${n === 1 ? one : many || one + 's'}`;
  const store = {
    get(k, d) { try { const v = JSON.parse(localStorage.getItem(k)); return v == null ? d : v; } catch { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage full or blocked: keep working */ } },
  };
  function reduced() {
    const p = (App() && App().S && App().S.prefs) || {};
    return !!p.reduceMotion || document.documentElement.classList.contains('calm-motion') || (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  }
  const dateTime = (ms) => { const d = new Date(ms); const p = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`; };

  // ---------- Modal with a focus trap ----------
  function modal(title, body, actions, opts = {}) {
    const box = h('div.modalwrap.dmodal', { role: opts.alert ? 'alertdialog' : 'dialog', 'aria-modal': 'true', 'aria-label': title },
      h('div.modal.card' + (opts.wide ? '.wide' : ''), h('h2', title), body, h('div.row.end.dactions', actions || [])));
    const prev = document.activeElement;
    let closed = false;
    const close = () => { if (closed) return; closed = true; box.remove(); if (opts.onclose) opts.onclose(); if (prev && prev.focus && document.contains(prev)) prev.focus(); };
    if (!opts.blocking) box.addEventListener('click', (e) => { if (e.target === box) close(); });
    box.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !opts.blocking) { e.stopPropagation(); close(); }
      if (e.key === 'Tab') {
        const f = [...box.querySelectorAll('button, input, select, textarea, [tabindex]:not([tabindex="-1"])')].filter((x) => !x.disabled && x.offsetParent !== null);
        if (!f.length) return;
        if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f[f.length - 1].focus(); } else if (!e.shiftKey && document.activeElement === f[f.length - 1]) { e.preventDefault(); f[0].focus(); }
      }
    });
    document.body.append(box);
    const first = box.querySelector(opts.focus || 'input, button'); if (first) first.focus();
    return close;
  }
  const btn = (label, onclick, kind, icon) => App().btn(label, onclick, kind, icon);

  function download(name, data, mime) {
    const blob = new Blob([data], { type: mime || 'application/octet-stream' });
    const url = URL.createObjectURL(blob);
    const a = h('a', { href: url, download: name, hidden: true });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  }
  async function copyText(s) {
    try { await navigator.clipboard.writeText(s); return true; } catch { /* fall back below */ }
    const ta = h('textarea', { style: { position: 'fixed', left: '-9999px' } }, s);
    document.body.append(ta); ta.select();
    let ok = false; try { ok = document.execCommand('copy'); } catch { ok = false; }
    ta.remove();
    return ok;
  }

  // =====================================================================
  // Live chart
  // =====================================================================
  function resolveColor(el, c) {
    const m = /^var\((--[\w-]+)\)$/.exec(String(c || '').trim());
    const v = m ? getComputedStyle(el).getPropertyValue(m[1]).trim() : c;
    return v || '#FFB300';
  }
  const scratch = typeof document !== 'undefined' ? document.createElement('canvas').getContext('2d') : null;
  function withAlpha(c, a) {
    if (!scratch) return c;
    scratch.fillStyle = '#000'; scratch.fillStyle = c;
    const v = scratch.fillStyle;
    if (v[0] === '#') { const n = parseInt(v.slice(1), 16); return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`; }
    const m = /rgba?\(([^)]+)\)/.exec(v); if (!m) return v;
    const [r, g, b] = m[1].split(',').map((x) => x.trim());
    return `rgba(${r},${g},${b},${a})`;
  }
  const fmtNum = (v) => (Math.abs(v) >= 1000 ? Math.round(v).toLocaleString() : Number.isInteger(v) ? String(v) : v.toFixed(Math.abs(v) < 10 ? 2 : 1));

  // liveChart({ label, unit, series:[{name,color}], live, windowMs, staleAfterMs, emptyText, timeFormat, dots, height })
  function liveChart(opts) {
    const o = Object.assign({ live: true, windowMs: 120000, staleAfterMs: 20000, emptyText: 'No data yet.', height: 220, unit: '' }, opts || {});
    const fmtT = o.timeFormat === 'datetime' ? dateTime : X.hms;
    const series = (o.series || []).map((s) => ({ name: s.name, color: s.color || 'var(--acc)', pts: [], ease: { x: 0, v: 0 }, seen: false }));
    let state = o.live ? 'loading' : 'empty';
    let stateNote = '';
    let ended = !o.live;
    let pausedAt = null;
    let pausedCounts = null;
    let lastPush = 0;
    let scrubT = null;
    let scrubByKey = false;
    let destroyed = false;
    const yr = { min: { x: 0, v: 0 }, max: { x: 1, v: 0 }, init: false };

    const canvas = h('canvas.dchart-cv', { tabindex: '0', role: 'img', 'aria-label': `${o.label} chart. Use the Left and Right arrow keys, Home and End to read each point.` });
    const tip = h('div.dchart-tip', { 'aria-hidden': 'true', hidden: true });
    const ovl = h('div.dchart-ovl', { 'aria-hidden': 'true' });
    const sr = h('div.dsr', { 'aria-live': 'polite', role: 'status' });
    const scrubSr = h('div.dsr', { 'aria-live': 'assertive' });
    const legend = h('div.dchart-legend', { role: 'list' }, series.map((s) => h('span.dchart-key', { role: 'listitem' }, h('i', { style: { background: s.color } }), s.name)));
    const pauseBtn = o.live ? h('button.btn.text.small.dchart-pause', { type: 'button', 'aria-pressed': 'false', onclick: () => togglePause() }, 'Pause') : null;
    const head = h('div.dchart-head', h('b', o.label), o.unit ? h('span.muted.small', o.unit) : null, h('span.grow'), legend, pauseBtn);
    const plot = h('div.dchart-plot', { style: { height: `${o.height}px` } }, canvas, tip, ovl);
    const el = h('div.dchart', { role: 'group', 'aria-label': o.label }, head, plot, sr, scrubSr);
    sr.id = `dsr-${Math.random().toString(36).slice(2, 9)}`;
    canvas.setAttribute('aria-describedby', sr.id);

    let W = 0; let H = 0; let dpr = 1;
    const ctx = canvas.getContext('2d');
    function resize() {
      const r = plot.getBoundingClientRect();
      dpr = Math.max(1, window.devicePixelRatio || 1);
      W = Math.max(10, r.width); H = Math.max(10, r.height);
      canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
      canvas.style.width = `${W}px`; canvas.style.height = `${H}px`;
      kick();
    }
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => resize()) : null;
    if (ro) ro.observe(plot);

    // What is drawn: while paused, only the points received before the pause.
    const visiblePts = (s) => (pausedAt == null ? s.pts : s.pts.slice(0, pausedCounts[series.indexOf(s)]));
    const allTimes = () => { const set = new Set(); for (const s of series) for (const p of visiblePts(s)) set.add(p.t); return [...set].sort((a, b) => a - b); };
    const hasData = () => series.some((s) => visiblePts(s).length);

    function domain() {
      const times = allTimes();
      if (!times.length) { const n = Date.now(); return [n - o.windowMs, n]; }
      const first = times[0]; const last = times[times.length - 1];
      if (!o.live || ended || pausedAt != null) {
        const end = pausedAt != null && !ended ? pausedAt : last;
        const span = Math.max(o.live ? 10000 : 60000, end - first);
        const pad = o.live ? 0 : span * 0.04;
        return [Math.min(first, end - span) - pad, end + pad];
      }
      const now = Date.now();
      return [Math.max(first, now - o.windowMs) - (now - first < 10000 ? 10000 - (now - first) : 0), now];
    }

    function drawOverlay() {
      let txt = '';
      if (state === 'loading') txt = stateNote || 'Waiting for the first reading…';
      else if (state === 'empty') txt = stateNote || o.emptyText;
      else if (state === 'stale') txt = stateNote || `No new readings since ${lastPush ? X.hms(lastPush) : 'the start'}.`;
      else if (pausedAt != null) txt = `Paused at ${X.hms(pausedAt)}. ${plural(series.reduce((n, s, i) => n + s.pts.length - pausedCounts[i], 0), 'new reading')} waiting.`;
      ovl.textContent = txt;
      ovl.className = 'dchart-ovl' + (txt ? ` on ${pausedAt != null && state !== 'stale' ? 'paused' : state}` : '');
      el.dataset.state = pausedAt != null ? 'paused' : state;
    }

    let srTimer = 0;
    function announce(force) {
      const now = Date.now();
      if (!force && now - srTimer < 5000) return;
      srTimer = now;
      const parts = series.map((s) => { const m = X.summarize(visiblePts(s)); return m ? `${s.name}: ${fmtNum(m.latest)}${o.unit ? ' ' + o.unit : ''}, lowest ${fmtNum(m.min)}, highest ${fmtNum(m.max)}, ${m.trend}` : `${s.name}: no readings`; });
      const lead = state === 'empty' ? (stateNote || o.emptyText) : state === 'loading' ? 'Waiting for the first reading.' : state === 'stale' ? 'No new readings for a while.' : pausedAt != null ? 'Paused.' : ended && o.live ? 'Ended.' : '';
      sr.textContent = `${o.label}. ${lead} ${hasData() ? parts.join('. ') + '.' : ''}`.replace(/\s+/g, ' ').trim();
    }

    let raf = 0; let sleepT = 0; let lastFrame = 0;
    function kick() { if (destroyed || raf) return; clearTimeout(sleepT); raf = requestAnimationFrame(frame); }
    function frame(ts) {
      raf = 0;
      if (destroyed) return;
      if (!el.isConnected) { sleepT = setTimeout(kick, 600); return; }
      if (!W) resize();
      const dt = Math.min(0.1, lastFrame ? (ts - lastFrame) / 1000 : 0.016);
      lastFrame = ts;
      const moving = draw(dt, ts);
      if (state === 'live' && o.live && !ended && pausedAt == null && lastPush && Date.now() - lastPush > o.staleAfterMs) { state = 'stale'; drawOverlay(); announce(true); }
      const scrolling = o.live && !ended && pausedAt == null && (state === 'live' || state === 'stale');
      // Under reduced motion the time axis steps once a second instead of gliding.
      if (scrolling && !moving && reduced()) { lastFrame = 0; sleepT = setTimeout(kick, 1000); } else if (moving || scrolling) raf = requestAnimationFrame(frame);
      else lastFrame = 0;
    }

    function draw(dt, ts) {
      const calm = reduced();
      const c = ctx;
      c.setTransform(dpr, 0, 0, dpr, 0, 0);
      c.clearRect(0, 0, W, H);
      const padL = 44; const padR = 58; const padT = 12; const padB = 24;
      const pw = Math.max(10, W - padL - padR); const ph = Math.max(10, H - padT - padB);
      const [t0, t1] = domain();
      const xs = (tt) => padL + ((tt - t0) / Math.max(1, t1 - t0)) * pw;
      let moving = false;
      // Ease every series' newest value toward what was received, and the y range toward its nice bounds.
      for (const s of series) {
        const pts = visiblePts(s);
        if (!pts.length) continue;
        const target = pts[pts.length - 1].v;
        if (!s.seen || calm) { s.ease.x = target; s.ease.v = 0; s.seen = true; } else { X.spring(s.ease, target, dt); if (s.ease.x !== target) moving = true; }
      }
      const vals = []; for (const s of series) for (const p of visiblePts(s)) if (p.t >= t0 - 1) vals.push(p.v);
      const nr = X.niceRange(vals);
      if (!yr.init || calm) { yr.min.x = nr.min; yr.max.x = nr.max; yr.init = vals.length > 0; } else { X.spring(yr.min, nr.min, dt); X.spring(yr.max, nr.max, dt); if (yr.min.x !== nr.min || yr.max.x !== nr.max) moving = true; }
      const lo = yr.min.x; const hi = yr.max.x === yr.min.x ? yr.min.x + 1 : yr.max.x;
      const ys = (v) => padT + ph - ((v - lo) / (hi - lo)) * ph;
      const css = getComputedStyle(el);
      const ink = css.color || '#ccc';
      // Quiet grid and axes.
      c.lineWidth = 1;
      c.font = '11px ui-monospace, Menlo, Consolas, monospace';
      c.textBaseline = 'middle';
      const step = nr.step || (hi - lo) / 4;
      for (let v = Math.ceil(lo / step) * step, n = 0; v <= hi + 1e-9 && n < 12; v += step, n++) {
        const y = Math.round(ys(v)) + 0.5;
        c.strokeStyle = withAlpha(ink, 0.08); c.beginPath(); c.moveTo(padL, y); c.lineTo(padL + pw, y); c.stroke();
        c.fillStyle = withAlpha(ink, 0.5); c.textAlign = 'right'; c.fillText(fmtNum(Math.round(v * 100) / 100), padL - 8, y);
      }
      c.textAlign = 'center'; c.textBaseline = 'top'; c.fillStyle = withAlpha(ink, 0.45);
      const nt = Math.max(2, Math.min(5, Math.floor(pw / 110)));
      const axisT = o.timeFormat === 'datetime' ? (tt) => dateTime(tt).slice(5) : X.hms;
      for (let i = 0; i <= nt; i++) { const tt = t0 + ((t1 - t0) * i) / nt; const lbl = axisT(tt); const half = c.measureText(lbl).width / 2 + 2; c.fillText(lbl, Math.min(padL + pw - half, Math.max(padL + half, xs(tt))), padT + ph + 6); }
      c.save(); c.beginPath(); c.rect(padL, padT - 2, pw + 2, ph + 4); c.clip();
      const badges = [];
      series.forEach((s) => {
        const pts = visiblePts(s).filter((p, i, a) => p.t >= t0 || (a[i + 1] && a[i + 1].t >= t0));
        if (!pts.length) return;
        const col = resolveColor(el, s.color);
        const path = pts.map((p, i) => [xs(p.t), ys(i === pts.length - 1 ? s.ease.x : p.v)]);
        // Fill gradient from the series colour.
        const g = c.createLinearGradient(0, padT, 0, padT + ph);
        g.addColorStop(0, withAlpha(col, 0.28)); g.addColorStop(1, withAlpha(col, 0));
        c.beginPath(); c.moveTo(path[0][0], padT + ph);
        for (const [x, y] of path) c.lineTo(x, y);
        c.lineTo(path[path.length - 1][0], padT + ph); c.closePath(); c.fillStyle = g; c.fill();
        c.beginPath(); path.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y)));
        c.lineJoin = 'round'; c.lineCap = 'round'; c.lineWidth = 2.2; c.strokeStyle = col; c.shadowColor = withAlpha(col, 0.6); c.shadowBlur = calm ? 0 : 6; c.stroke(); c.shadowBlur = 0;
        if (o.dots || path.length === 1) for (const [x, y] of path) { c.beginPath(); c.arc(x, y, 3, 0, Math.PI * 2); c.fillStyle = col; c.fill(); }
        const [lx, ly] = path[path.length - 1];
        if (o.live && !ended && pausedAt == null) {
          if (!calm) { const k = (Math.sin((ts || 0) / 260) + 1) / 2; c.beginPath(); c.arc(lx, ly, 5 + k * 7, 0, Math.PI * 2); c.fillStyle = withAlpha(col, 0.25 * (1 - k)); c.fill(); }
          c.beginPath(); c.arc(lx, ly, 4, 0, Math.PI * 2); c.fillStyle = col; c.fill();
          c.lineWidth = 1.5; c.strokeStyle = withAlpha('#000', 0.6); c.stroke();
        }
        badges.push({ y: ly, v: visiblePts(s)[visiblePts(s).length - 1].v, col });
      });
      c.restore();
      // Value badges on the latest values, nudged apart so they never overlap.
      badges.sort((a, b) => a.y - b.y);
      for (let i = 1; i < badges.length; i++) if (badges[i].y - badges[i - 1].y < 18) badges[i].y = badges[i - 1].y + 18;
      c.textAlign = 'left'; c.textBaseline = 'middle'; c.font = '700 11.5px ui-monospace, Menlo, Consolas, monospace';
      for (const b of badges) {
        const txt = fmtNum(b.v); const w = c.measureText(txt).width + 12; const x = padL + pw + 6; const y = Math.min(padT + ph, Math.max(padT, b.y));
        c.fillStyle = b.col; roundRect(c, x, y - 9, w, 18, 6); c.fill();
        c.fillStyle = '#120d00'; c.fillText(txt, x + 6, y + 0.5);
      }
      // Scrub crosshair: only real received points are read out.
      if (scrubT != null && hasData()) {
        const x = xs(scrubT);
        if (x >= padL - 1 && x <= padL + pw + 1) {
          c.strokeStyle = withAlpha(ink, 0.55); c.setLineDash([4, 4]); c.beginPath(); c.moveTo(Math.round(x) + 0.5, padT); c.lineTo(Math.round(x) + 0.5, padT + ph); c.stroke(); c.setLineDash([]);
          const rows = [];
          for (const s of series) {
            const pts = visiblePts(s); const i = X.nearest(pts, scrubT); if (i < 0) continue;
            const p = pts[i]; const col = resolveColor(el, s.color);
            c.beginPath(); c.arc(xs(p.t), ys(p.v), 4.5, 0, Math.PI * 2); c.fillStyle = col; c.fill(); c.strokeStyle = '#000'; c.lineWidth = 1.5; c.stroke();
            rows.push([s.name, p.v, col]);
          }
          tip.hidden = false;
          tip.replaceChildren(h('b', fmtT(scrubT)), ...rows.map(([n, v, col]) => h('div', h('i', { style: { background: col } }), `${n}: ${fmtNum(v)}${o.unit ? ' ' + o.unit : ''}`)));
          const tw = tip.offsetWidth || 140;
          tip.style.left = `${Math.min(W - tw - 4, Math.max(4, x + 12 + tw > W ? x - tw - 12 : x + 12))}px`;
          tip.style.top = `${padT + 4}px`;
        } else tip.hidden = true;
      } else tip.hidden = true;
      return moving;
    }
    function roundRect(c, x, y, w, hh, r) { c.beginPath(); c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + hh, r); c.arcTo(x + w, y + hh, x, y + hh, r); c.arcTo(x, y + hh, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath(); }

    function timeAtX(clientX) {
      const r = canvas.getBoundingClientRect(); const [t0, t1] = domain();
      const padL = 44; const pw = Math.max(10, r.width - 44 - 58);
      const tt = t0 + ((clientX - r.left - padL) / pw) * (t1 - t0);
      const times = allTimes(); if (!times.length) return null;
      return times[Math.max(0, X.nearest(times.map((x) => ({ t: x })), tt))];
    }
    canvas.addEventListener('pointermove', (e) => { if (!hasData()) return; scrubByKey = false; scrubT = timeAtX(e.clientX); kick(); });
    canvas.addEventListener('pointerdown', (e) => { if (!hasData()) return; canvas.setPointerCapture(e.pointerId); scrubT = timeAtX(e.clientX); kick(); });
    canvas.addEventListener('pointerleave', () => { if (!scrubByKey) { scrubT = null; kick(); } });
    canvas.addEventListener('blur', () => { if (scrubByKey) { scrubT = null; scrubByKey = false; kick(); } });
    canvas.addEventListener('keydown', (e) => {
      const times = allTimes();
      if (!times.length) return;
      let i = scrubT == null ? times.length : times.indexOf(scrubT);
      if (e.key === 'ArrowLeft') i = Math.max(0, i - 1);
      else if (e.key === 'ArrowRight') i = Math.min(times.length - 1, i + 1);
      else if (e.key === 'Home') i = 0;
      else if (e.key === 'End') i = times.length - 1;
      else if (e.key === 'Escape' && scrubT != null) { scrubT = null; scrubByKey = false; kick(); e.preventDefault(); e.stopPropagation(); return; } else return;
      e.preventDefault();
      scrubByKey = true; scrubT = times[i];
      const vals = series.map((s) => { const pts = visiblePts(s); const p = pts.find((x) => x.t === scrubT); return p ? `${s.name} ${fmtNum(p.v)}` : null; }).filter(Boolean);
      scrubSr.textContent = `${fmtT(scrubT)}: ${vals.join(', ') || 'no reading for this series at this time'}. Point ${i + 1} of ${times.length}.`;
      kick();
    });

    function togglePause() {
      if (pausedAt == null) { pausedAt = Date.now(); pausedCounts = series.map((s) => s.pts.length); } else { pausedAt = null; pausedCounts = null; }
      if (pauseBtn) { pauseBtn.textContent = pausedAt == null ? 'Pause' : 'Resume'; pauseBtn.setAttribute('aria-pressed', String(pausedAt != null)); }
      drawOverlay(); announce(true); kick();
    }

    const api = {
      el,
      push(i, time, value) {
        const s = series[i];
        if (!s || !Number.isFinite(Number(value))) return;
        const tt = Number(time) || Date.now();
        const pts = s.pts;
        if (pts.length && tt < pts[pts.length - 1].t) { let j = pts.length; while (j > 0 && pts[j - 1].t > tt) j--; pts.splice(j, 0, { t: tt, v: Number(value) }); } else pts.push({ t: tt, v: Number(value) });
        if (pts.length > 20000) { pts.shift(); if (pausedCounts) pausedCounts[i] = Math.max(0, pausedCounts[i] - 1); }
        lastPush = Date.now();
        const woke = state === 'loading' || state === 'stale' || state === 'empty';
        if (woke) { state = 'live'; stateNote = ''; }
        drawOverlay(); announce(woke); kick();
      },
      setState(s, note) {
        if (!['loading', 'live', 'paused', 'empty', 'stale'].includes(s)) return;
        if (s === 'paused') { if (pausedAt == null) togglePause(); return; }
        if (s === 'live' && pausedAt != null) togglePause();
        state = s; stateNote = note || '';
        if (s === 'loading' || s === 'live') ended = !o.live;
        drawOverlay(); announce(true); kick();
      },
      // The data stops here: the chart stops scrolling and pulsing and shows the whole span.
      end(note) { ended = true; if (pausedAt != null) togglePause(); if (pauseBtn) pauseBtn.hidden = true; if (!hasData()) { state = 'empty'; stateNote = note || o.emptyText; } else stateNote = ''; el.dataset.ended = '1'; drawOverlay(); announce(true); kick(); },
      clear() { for (const s of series) { s.pts = []; s.seen = false; } yr.init = false; scrubT = null; kick(); },
      points: (i) => (series[i] ? series[i].pts.slice() : []),
      state: () => (pausedAt != null ? 'paused' : state),
      destroy() { destroyed = true; cancelAnimationFrame(raf); clearTimeout(sleepT); if (ro) ro.disconnect(); el.remove(); },
    };
    drawOverlay(); announce(true);
    requestAnimationFrame(() => resize());
    return api;
  }

  // ---------- Run telemetry: sampled from the real run events ----------
  const runs = {};
  const LIVE_WAIT = new Set(['waiting', 'hold', 'removing']);
  function runRec(runId) {
    if (!runs[runId]) runs[runId] = { id: runId, states: new Map(), log: [], samples: [], chart: null, timer: 0, done: null, real: null, startedAt: Date.now() };
    return runs[runId];
  }
  function counts(r) {
    const c = { found: r.states.size, removed: 0, failed: 0, waiting: 0, would: 0, kept: 0 };
    for (const st of r.states.values()) {
      if (st === 'removed') c.removed++; else if (st === 'failed') c.failed++; else if (LIVE_WAIT.has(st)) c.waiting++; else if (st === 'would-remove') c.would++; else if (st === 'filtered') c.kept++;
    }
    return c;
  }
  function isReal(r) {
    if (r.real != null) return r.real;
    const S = App() && App().S;
    if (S && S.run && S.run.meta.id === r.id) r.real = !!S.run.real;
    return r.real;
  }
  function sample(r) {
    r.timer = 0;
    const c = counts(r); const at = Date.now();
    r.samples.push(Object.assign({ at }, c));
    if (r.samples.length > 5000) r.samples.shift();
    if (r.chart) pushSample(r, r.chart, r.samples[r.samples.length - 1]);
  }
  function pushSample(r, chart, s) {
    if (isReal(r)) { chart.push(0, s.at, s.removed); chart.push(1, s.at, s.failed); chart.push(2, s.at, s.waiting); } else { chart.push(0, s.at, s.found); chart.push(1, s.at, s.would); }
  }
  function schedule(r) { if (!r.timer) r.timer = setTimeout(() => sample(r), 250); }
  window.UI.on('run-event', ({ runId, ev }) => {
    if (!runId || !ev) return;
    const r = runRec(runId);
    if (ev.kind === 'item') { r.states.set(`${ev.region}|${ev.type}|${ev.id}`, ev.state); schedule(r); }
    else if (ev.kind === 'log') { r.log.push({ at: Date.now(), level: ev.level || 'info', message: ev.message || '' }); if (r.log.length > 5000) r.log.shift(); }
    else schedule(r);
  });
  window.UI.on('run-done', (rec) => {
    const r = runRec(rec.runId);
    r.done = rec; r.real = !!rec.real;
    clearTimeout(r.timer); sample(r);
    if (r.chart) r.chart.end(`Run finished at ${X.hms(rec.finishedAt || Date.now())}.`);
  });

  // The live chart card for the Run screen. With no run it shows the honest empty state.
  let idleChart = null;
  function runPanel(run) {
    if (!run) {
      if (!idleChart) idleChart = liveChart({ label: 'Live run readings', series: [{ name: 'Removed', color: 'var(--tox)' }, { name: 'Failed', color: 'var(--err)' }, { name: 'Waiting', color: 'var(--acc)' }], emptyText: 'No run in progress. Start a dry run or a real run to see live readings here.' });
      idleChart.setState('empty', 'No run in progress. Start a dry run or a real run to see live readings here.');
      return h('section.card.dchart-card', idleChart.el);
    }
    const r = runRec(run.meta.id);
    r.real = !!run.real;
    if (!r.chart) {
      for (const other of Object.values(runs)) if (other !== r && other.chart) { other.chart.destroy(); other.chart = null; }
      r.chart = run.real
        ? liveChart({ label: 'Real run: resources over time', series: [{ name: 'Removed', color: 'var(--tox)' }, { name: 'Failed', color: 'var(--err)' }, { name: 'Waiting', color: 'var(--acc)' }] })
        : liveChart({ label: 'Dry run scan: resources found', series: [{ name: 'Found', color: 'var(--acc)' }, { name: 'Would be removed', color: 'var(--err)' }] });
      for (const s of r.samples) pushSample(r, r.chart, s);
      if (run.status === 'done' || r.done) r.chart.end('This run finished before readings were collected in this window.');
    }
    const note = h('p.muted.small', run.real ? 'Counts come from the run’s own item events, sampled four times a second. Waiting includes resources being removed or held for a parent.' : 'Cumulative resources aws-nuke has reported so far, sampled four times a second. Nothing is deleted in a dry run.');
    return h('section.card.dchart-card', r.chart.el, note);
  }
  async function runLogRecords(runId) {
    const r = runs[runId];
    try {
      const res = await window.UI.api('GET', `/api/runs/${runId}`);
      if (Array.isArray(res.log) && res.log.length) return { source: 'server', records: res.log.map((line, i) => ({ n: i + 1, line: String(line) })) };
    } catch { /* fall back to what this window saw */ }
    if (r && r.log.length) return { source: 'window', records: r.log.map((x, i) => ({ n: i + 1, at: new Date(x.at).toISOString(), level: x.level, line: x.message })) };
    return { source: 'none', records: [] };
  }
  async function exportRunLog(runId, label) {
    const got = await runLogRecords(runId);
    if (!got.records.length) return toast('No log lines are available for this run. The app keeps a run’s log only while it is still running or was started in this session.');
    exportDialog(`Run log${label ? `: ${label}` : ''}`, got.records, { name: `run-log-${runId.slice(0, 8)}`, schema: { name: `${X.SCHEMA_PREFIX}.run-log`, version: 1 },
      note: got.source === 'server' ? 'The newest 500 lines the app kept for this run.' : 'Lines this window received while the run was going.' });
  }

  // History chart: resources removed per past run, read from the real run history.
  function historyChart(hist) {
    const ch = liveChart({ label: 'Resources per past run', live: false, dots: true, timeFormat: 'datetime', height: 200, emptyText: 'No finished runs yet. Past runs appear here after they finish.',
      series: [{ name: 'Removed (real runs)', color: 'var(--tox)' }, { name: 'Would remove (dry runs)', color: 'var(--acc)' }, { name: 'Failed', color: 'var(--err)' }] });
    const done = (hist || []).filter((x) => x.finishedAt && x.counts).slice().sort((a, b) => a.finishedAt - b.finishedAt);
    for (const x of done) {
      if (x.real) ch.push(0, x.finishedAt, x.counts.removed || 0);
      else ch.push(1, x.finishedAt, x.counts['would-remove'] || 0);
      ch.push(2, x.finishedAt, x.counts.failed || 0);
    }
    ch.end(); return ch;
  }

  // =====================================================================
  // Collapsible panels
  // =====================================================================
  function collapsible(content, opts) {
    const o = Object.assign({ title: 'Filters', startCollapsed: false }, opts || {});
    const key = `collapse:${o.id}`;
    const saved = store.get(key, null);
    let collapsed = saved == null ? !!o.startCollapsed : !!saved;
    const bodyId = `dcb-${String(o.id).replace(/[^\w-]/g, '-')}`;
    const lamp = h('span.dc-lamp', { role: 'status', 'aria-live': 'polite' });
    const chev = h('span.dc-chev', { 'aria-hidden': 'true' }, '▸');
    const head = h('button.dc-head', { type: 'button', 'aria-expanded': String(!collapsed), 'aria-controls': bodyId }, chev, h('span.dc-title', o.title), lamp);
    const body = h('div.dc-body', { id: bodyId }, content);
    const wrap = h('div.dc', head, body);
    function refresh() {
      const n = o.activeCount ? Number(o.activeCount()) || 0 : 0;
      const show = collapsed && n > 0;
      lamp.textContent = show ? `${plural(n, 'filter')} on` : '';
      lamp.classList.toggle('on', show);
      head.setAttribute('aria-label', `${o.title}, ${collapsed ? 'collapsed' : 'expanded'}${show ? `, ${plural(n, 'filter')} on` : ''}`);
    }
    function set(c) {
      collapsed = c; store.set(key, c);
      head.setAttribute('aria-expanded', String(!c));
      wrap.classList.toggle('closed', c);
      body.hidden = c;
      refresh();
    }
    head.addEventListener('click', () => set(!collapsed));
    head.addEventListener('keydown', (e) => { if (e.key === 'ArrowRight' && collapsed) { e.preventDefault(); set(false); } if (e.key === 'ArrowLeft' && !collapsed) { e.preventDefault(); set(true); } });
    body.addEventListener('input', () => setTimeout(refresh));
    body.addEventListener('change', () => setTimeout(refresh));
    body.addEventListener('click', () => setTimeout(refresh));
    set(collapsed);
    wrap.refresh = refresh;
    wrap.setCollapsed = set;
    return wrap;
  }

  // =====================================================================
  // Bulk actions
  // =====================================================================
  const BULK_KEY = 'bulkHistory';
  const UNDO = {};
  function registerUndo(kind, fn) { UNDO[kind] = fn; }
  const bulkHistory = () => store.get(BULK_KEY, []);
  function recordBatch(b) { const all = bulkHistory(); all.unshift(b); store.set(BULK_KEY, all.slice(0, 100)); }
  function markUndone(id) { const all = bulkHistory(); const b = all.find((x) => x.id === id); if (b) b.undone = Date.now(); store.set(BULK_KEY, all); }

  function openBulkHistory() {
    const list = h('div.stack.dbh-list');
    let shown = 0;
    const all = () => bulkHistory();
    const line = (b) => `${b.label} ${b.screen || ''} ${plural(b.done, 'item')} ${dateTime(b.at)} ${b.undone ? 'undone' : ''}`;
    const q = searchx({ placeholder: 'Search bulk history', sample: () => all().slice(0, 10).map(line), onchange: () => draw(), count: () => [shown, all().length] });
    function draw() {
      const rows = all().filter((b) => q.test(line(b)));
      shown = rows.length;
      list.replaceChildren(...(rows.length ? rows.map((b) => h('div.notice.dbh-row', ic(b.undo ? 'reset' : 'list', 18),
        h('div.grow', h('b', `${b.label} · ${plural(b.done, 'item')}`), h('div.muted.small', `${dateTime(b.at)}${b.screen ? ` · ${b.screen}` : ''}${b.skipped ? ` · ${b.skipped} skipped` : ''}${b.undone ? ` · undone ${dateTime(b.undone)}` : ''}`)),
        b.undo && !b.undone && UNDO[b.undo.kind] ? btn('Undo', async () => {
          try { const r = await UNDO[b.undo.kind](b.undo.data); markUndone(b.id); toast(r && r.message ? r.message : 'Undone.'); draw(); } catch (e) { toast(`Undo failed: ${e.message}`); }
        }, 'tonal small', 'reset') : h('span.muted.small', b.undo ? (b.undone ? 'Undone' : 'Undo not available here') : 'Nothing to undo'))) : [h('p.muted', all().length ? 'No batches match this search.' : 'No bulk actions yet. The last 100 batches are kept on this computer.')]));
    }
    draw();
    modal('Bulk history', h('div.stack', h('p.muted', 'The last 100 bulk actions on this computer. Actions that changed something you can take back have an Undo button.'), q.el, list), [btn('Clear history', () => { store.set(BULK_KEY, []); draw(); }, 'text small'), btn('Close', (e) => e.target.closest('.modalwrap').remove(), 'outline')], { wide: true });
  }

  // bulk(listEl, { itemSelector, keyOf, labelOf, allKeys, actions, screen })
  function bulk(listEl, opts) {
    const o = Object.assign({ itemSelector: 'tbody tr', screen: '' }, opts || {});
    const sel = new X.Selection();
    const items = () => [...listEl.querySelectorAll(o.itemSelector)].filter((x) => x.dataset.bkey != null || o.keyOf(x) != null);
    const keyOfEl = (el) => (el.dataset.bkey != null ? el.dataset.bkey : String(o.keyOf(el)));
    const visibleKeys = () => items().filter((x) => !x.classList.contains('search-hidden')).map(keyOfEl);
    const matchingKeys = () => (o.allKeys ? o.allKeys().map(String) : visibleKeys());
    const labelFor = (k) => { if (o.labelOf) return o.labelOf(k); const el = items().find((x) => keyOfEl(x) === k); return el ? el.textContent.replace(/\s+/g, ' ').trim() : k; };

    const countEl = h('b.bk-count', { 'aria-live': 'polite' });
    const detail = h('span.muted.small.bk-detail');
    const actionsEl = h('div.bk-actions', (o.actions || []).map((a) => h('button.btn.small' + (a.destructive ? '.danger' : '.tonal'), { type: 'button', 'data-act': a.id, onclick: () => runAction(a) }, a.icon ? ic(a.icon, 16) : null, a.label)));
    const bar = h('div.bulkbar', { role: 'toolbar', 'aria-label': 'Bulk actions' },
      h('span.bk-lamp', { 'aria-hidden': 'true' }), countEl, detail, h('span.grow'), actionsEl,
      h('button.btn.text.small', { type: 'button', onclick: () => { sel.clear(); paint(); } }, 'Clear'));
    const pageBtn = h('button.btn.text.small', { type: 'button', onclick: () => { sel.selectAll(visibleKeys()); paint(); } }, 'Select this page');
    const allBtn = h('button.btn.text.small', { type: 'button', onclick: () => { sel.selectAll(matchingKeys()); paint(); } }, 'Select every match');
    const tools = h('div.bk-tools', { role: 'toolbar', 'aria-label': 'Selection' }, h('span.muted.small', 'Select:'), pageBtn, allBtn,
      h('button.btn.text.small', { type: 'button', onclick: () => { sel.invert(visibleKeys()); paint(); } }, 'Invert this page'),
      h('button.btn.text.small', { type: 'button', onclick: () => { sel.clear(); paint(); } }, 'Clear'),
      h('span.grow'), h('button.btn.text.small', { type: 'button', onclick: openBulkHistory }, ic('clock', 15), 'Bulk history'));

    function paint() {
      const vis = visibleKeys(); const mat = matchingKeys();
      const c = sel.counts(vis, mat);
      countEl.textContent = `${c.selected} selected`;
      const bits = [`${c.visibleSelected} of ${c.visible} on this page`];
      if (c.matching !== c.visible) bits.push(`${c.matchingSelected} of ${c.matching} matches`);
      if (c.hidden > 0) bits.push(`${c.hidden} hidden by the current search`);
      detail.textContent = bits.join(' · ');
      bar.classList.toggle('on', c.selected > 0);
      bar.hidden = c.selected === 0;
      pageBtn.textContent = `Select this page (${c.visible})`;
      allBtn.textContent = `Select every match (${c.matching})`;
      for (const el of items()) {
        const k = keyOfEl(el); const on = sel.has(k);
        el.classList.toggle('bk-sel', on);
        const cb = el.querySelector(':scope > .bk-cell input, :scope > .bk-check input');
        if (cb) cb.checked = on;
      }
      const hcb = listEl.querySelector('.bk-head input');
      if (hcb) { hcb.checked = c.visible > 0 && c.visibleSelected === c.visible; hcb.indeterminate = c.visibleSelected > 0 && c.visibleSelected < c.visible; }
    }

    function decorate() {
      obs.disconnect();
      for (const table of listEl.querySelectorAll('table')) {
        const hr = table.querySelector('thead tr');
        if (hr && !hr.querySelector('.bk-head')) {
          const hcb = h('input', { type: 'checkbox', 'aria-label': 'Select every row on this page', onchange: (e) => { if (e.target.checked) sel.selectAll(visibleKeys()); else for (const k of visibleKeys()) sel.set.delete(k); paint(); } });
          hr.prepend(h('th.bk-head', hcb));
        }
      }
      for (const el of items()) {
        if (el.dataset.bkDone) continue;
        el.dataset.bkDone = '1';
        const k = String(o.keyOf(el)); el.dataset.bkey = k;
        el.tabIndex = 0;
        const cb = h('input', { type: 'checkbox', 'aria-label': `Select ${labelFor(k)}`, tabindex: '-1' });
        cb.addEventListener('click', (e) => { e.stopPropagation(); clickItem(el, e); });
        if (el.tagName === 'TR') el.prepend(h('td.bk-cell', cb)); else el.prepend(h('label.bk-check', cb));
        el.addEventListener('click', (e) => { if ((e.ctrlKey || e.metaKey || e.shiftKey) && !e.target.closest('button, a, input, select, textarea')) { e.preventDefault(); clickItem(el, e); } });
      }
      paint();
      obs.observe(listEl, { childList: true, subtree: true });
    }
    function clickItem(el, e) {
      const k = keyOfEl(el);
      if (e.shiftKey) sel.range(visibleKeys(), k); else sel.toggle(k);
      paint();
    }
    listEl.addEventListener('keydown', (e) => {
      if (e.target.closest('input:not([type=checkbox]), textarea, select')) return;
      const el = e.target.closest(o.itemSelector);
      if ((e.ctrlKey || e.metaKey) && (e.key === 'a' || e.key === 'A')) { e.preventDefault(); sel.selectAll(visibleKeys()); paint(); toast(`${visibleKeys().length} visible items selected.`, 'plain'); return; }
      if (!el || !listEl.contains(el)) return;
      const vis = visibleKeys(); const k = keyOfEl(el);
      if (e.key === ' ' || e.key === 'Spacebar') { e.preventDefault(); if (e.shiftKey) sel.range(vis, k); else sel.toggle(k); paint(); return; }
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        const dir = e.key === 'ArrowDown' ? 1 : -1;
        let next;
        if (e.shiftKey) { sel.focus = k; if (sel.anchor == null) sel.anchor = k; next = sel.extend(vis, dir); paint(); } else next = vis[Math.max(0, Math.min(vis.length - 1, vis.indexOf(k) + dir))];
        const nel = items().find((x) => keyOfEl(x) === next); if (nel) nel.focus();
      }
      if (e.key === 'Escape' && sel.size) { e.preventDefault(); sel.clear(); paint(); }
    });
    let pending = false;
    const obs = new MutationObserver(() => { if (pending) return; pending = true; Promise.resolve().then(() => { pending = false; decorate(); }); });
    listEl.before(tools);
    listEl.after(bar);
    decorate();

    async function runAction(a) {
      const keys = sel.keys();
      if (!keys.length) return;
      const prevList = h('div.stack.bk-prev');
      let shown = keys.length;
      const q = searchx({ placeholder: 'Search the selected items', sample: () => keys.slice(0, 10).map(labelFor), onchange: () => drawPrev(), count: () => [shown, keys.length] });
      const drawPrev = () => {
        const rows = keys.filter((k) => q.test(labelFor(k)));
        shown = rows.length;
        prevList.replaceChildren(...rows.slice(0, 500).map((k) => h('div.bk-pitem.mono', labelFor(k))), rows.length > 500 ? h('p.muted.small', `…and ${rows.length - 500} more. Every one of them is included.`) : null);
      };
      drawPrev();
      const ok = await new Promise((resolve) => {
        const close = modal(`${a.label}: review ${plural(keys.length, 'item')}`, h('div.stack',
          a.explain ? h('div.notice', ic(a.destructive ? 'alert' : 'eye', 20), h('div', typeof a.explain === 'function' ? a.explain(keys) : a.explain)) : null,
          h('p.muted', `${a.reversible ? 'You can undo this from Bulk history afterwards.' : a.destructive ? 'This cannot be undone.' : 'Nothing is changed by this action.'}`),
          q.el, prevList), [
          btn('Cancel', () => { close(); resolve(false); }, 'text'),
          btn(`${a.label} (${keys.length})`, () => { resolve(true); close(); }, a.destructive ? 'danger' : '', a.icon),
        ], { wide: true, onclose: () => resolve(false) });
      });
      if (!ok) return;
      if (a.destructive) {
        const sure = await window.Games.play({ level: 2, title: `${a.label}: ${plural(keys.length, 'item')}?`, lines: ['This cannot be undone.'], verify: async () => ({ ok: true }) });
        if (!sure) return toast('Cancelled. Nothing changed.');
      }
      const bar2 = h('i', { style: { width: '0%' } });
      const msg = h('div.muted', { 'aria-live': 'polite' }, 'Working…');
      const closeProg = modal(a.label, h('div.stack', h('div.bar', { role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': '100' }, bar2), msg), [], { blocking: true });
      const progress = (n) => { const p = Math.round((n / keys.length) * 100); bar2.style.width = `${p}%`; bar2.parentElement.setAttribute('aria-valuenow', String(p)); msg.textContent = `${n} of ${keys.length}`; };
      let res;
      try { res = (await a.run(keys, progress)) || {}; } catch (e) { closeProg(); return showResult(a, keys, { done: 0, skipped: [], error: e.message }); }
      progress(keys.length);
      closeProg();
      showResult(a, keys, res);
    }
    function showResult(a, keys, res) {
      const skipped = res.skipped || [];
      const done = res.done != null ? res.done : keys.length - skipped.length;
      const batch = { id: Math.random().toString(36).slice(2, 10), at: Date.now(), action: a.id, label: a.label, screen: o.screen, count: keys.length, done, skipped: skipped.length, undo: res.undo || null };
      if (!res.error) recordBatch(batch);
      const skipList = h('div.stack.bk-prev');
      let shown = skipped.length;
      const q = skipped.length > 6 ? searchx({ placeholder: 'Search skipped items', sample: () => skipped.slice(0, 10).map((s) => `${labelFor(s.key)} ${s.why}`), onchange: () => draw(), count: () => [shown, skipped.length] }) : null;
      const draw = () => { const rows = skipped.filter((s) => !q || q.test(`${labelFor(s.key)} ${s.why}`)); shown = rows.length; skipList.replaceChildren(...rows.map((s) => h('div.bk-pitem', h('b.mono', labelFor(s.key)), h('span.muted', ` · ${s.why}`)))); };
      draw();
      const close = modal(res.error ? `${a.label} failed` : `${a.label}: done`, h('div.stack',
        res.error ? h('div.notice.err', ic('alert', 20), h('div', res.error, h('div.muted.small', 'Nothing was recorded in Bulk history.'))) : null,
        h('div.row.tight', { style: { gap: '22px' } }, h('div.stat', h('b', String(done)), h('span.muted', 'done')), h('div.stat', h('b', String(skipped.length)), h('span.muted', 'skipped'))),
        res.message ? h('p', res.message) : null,
        skipped.length ? h('div.stack', h('b', 'Skipped, and why'), q ? q.el : null, skipList) : null), [
        res.undo && UNDO[res.undo.kind] ? btn('Undo now', async () => { try { const r = await UNDO[res.undo.kind](res.undo.data); markUndone(batch.id); toast(r && r.message ? r.message : 'Undone.'); close(); } catch (e) { toast(`Undo failed: ${e.message}`); } }, 'outline', 'reset') : null,
        btn('Close', () => close(), ''),
      ].filter(Boolean), { wide: skipped.length > 0 });
      if (!res.error && done) { sel.clear(); paint(); }
    }
    return { selection: sel, refresh: decorate, keys: () => sel.keys(), clear: () => { sel.clear(); paint(); } };
  }

  // =====================================================================
  // Export dialog
  // =====================================================================
  function exportDialog(title, records, opts) {
    const o = Object.assign({ name: 'export' }, opts || {});
    const schema = o.schema || { name: `${X.SCHEMA_PREFIX}.${String(o.name).replace(/[^\w-]+/g, '-')}`, version: 1 };
    const clean = X.stripSecrets(records || []);
    const st = { formats: ['json'], several: false, eol: '\n', guard: true, name: String(o.name).replace(/[^\w.-]+/g, '-') };
    const keys = Object.keys(X.FORMATS);
    const fmtGrid = h('div.dx-formats', { role: 'group', 'aria-label': 'Formats' });
    const notes = h('div.stack.dx-notes');
    const preview = h('pre.dx-preview', { tabindex: '0', 'aria-label': 'Preview of the file' });
    const nameIn = h('input', { value: st.name, 'aria-label': 'File name', spellcheck: 'false', oninput: (e) => { st.name = e.target.value.replace(/[^\w.-]+/g, '-') || 'export'; drawAll(); } });
    const extEl = h('span.mono.muted');
    const guardRow = h('div', window.UI.toggle('Guard spreadsheet formulas (cells starting with = + - @ get a leading apostrophe)', st.guard, (v) => { st.guard = v; drawAll(); }));
    const severalTg = window.UI.toggle('Several formats at once (saved as one ZIP)', false, (v) => { st.several = v; if (!v) st.formats = st.formats.slice(0, 1); drawAll(); });
    const eolSeg = window.UI.seg([['\n', 'LF (Linux, macOS)'], ['\r\n', 'CRLF (Windows)']], st.eol, (v) => { st.eol = v; drawAll(); }, 'Line endings');
    const exported = new Date().toISOString();
    const encOpts = () => ({ title, eol: st.eol, schema, exported, guardFormulas: st.guard, meta: o.meta });
    const fileName = (f) => `${st.name}.${X.FORMATS[f].ext}`;

    function build() {
      if (!st.several) { const f = st.formats[0]; const text = X.encode(f, clean.records, encOpts()); return { name: fileName(f), data: text, mime: `${X.FORMATS[f].mime};charset=utf-8`, text }; }
      const files = st.formats.map((f) => ({ name: `${st.name}/${fileName(f)}`, data: X.utf8(X.encode(f, clean.records, encOpts())), format: f }));
      const manifest = {
        schema: `${X.SCHEMA_PREFIX}.export-manifest`, schemaVersion: 1, exported, title, records: clean.records.length, dataSchema: schema, encoding: 'UTF-8', lineEndings: st.eol === '\n' ? 'LF' : 'CRLF',
        removedFields: clean.removed, redactedValues: clean.redactedValues, archive: 'ZIP, stored without compression. 7z is not offered.',
        files: files.map((f) => ({ path: f.name, format: X.FORMATS[f.format].label, bytes: f.data.length, crc32: X.crc32(f.data).toString(16).padStart(8, '0'), whatIsLost: X.FORMATS[f.format].note })),
      };
      const mtext = JSON.stringify(manifest, null, 2).split('\n').join(st.eol) + st.eol;
      const bytes = X.zip([{ name: `${st.name}/manifest.json`, data: mtext }, ...files]);
      return { name: `${st.name}.zip`, data: bytes, mime: 'application/zip', text: mtext };
    }
    function drawAll() {
      if (!st.formats.length) st.formats = ['json'];
      fmtGrid.replaceChildren(...keys.map((k) => {
        const on = st.formats.includes(k);
        return h('button.dx-fmt' + (on ? '.on' : ''), { type: 'button', role: st.several ? 'checkbox' : 'radio', 'aria-checked': String(on), onclick: () => {
          if (st.several) { st.formats = on ? st.formats.filter((x) => x !== k) : keys.filter((x) => x === k || st.formats.includes(x)); } else st.formats = [k];
          drawAll();
          const b = fmtGrid.querySelector(`[data-fmt="${k}"]`); if (b) b.focus();
        }, 'data-fmt': k }, h('i.dx-led', { 'aria-hidden': 'true' }), h('b', X.FORMATS[k].label), h('span.mono.small', `.${X.FORMATS[k].ext}`));
      }));
      fmtGrid.setAttribute('role', st.several ? 'group' : 'radiogroup');
      fmtGrid.onkeydown = (e) => {
        const bs = [...fmtGrid.querySelectorAll('.dx-fmt')]; const i = bs.indexOf(document.activeElement);
        if (i < 0) return;
        const d = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
        if (!d) return;
        e.preventDefault();
        const n = bs[(i + d + bs.length) % bs.length];
        if (st.several) n.focus(); else n.click();
      };
      notes.replaceChildren(...st.formats.map((f) => h('div.dx-note', h('b', `${X.FORMATS[f].label}: `), X.FORMATS[f].note)));
      guardRow.hidden = !st.formats.includes('csv');
      const out = build();
      extEl.textContent = st.several ? '.zip' : `.${X.FORMATS[st.formats[0]].ext}`;
      const lines = out.text.split(/\r?\n/);
      preview.textContent = (st.several ? `${out.name} holds ${st.formats.length + 1} files. manifest.json:\n` : '') + lines.slice(0, 40).join('\n') + (lines.length > 41 ? `\n… ${lines.length - 41} more lines` : '');
      const size = typeof out.data === 'string' ? X.utf8(out.data).length : out.data.length;
      sizeEl.textContent = `${out.name} · ${size.toLocaleString()} bytes`;
      return out;
    }
    const sizeEl = h('span.muted.small', { 'aria-live': 'polite' });
    const secretNote = h('div.notice', ic('shield', 20), h('div',
      h('b', 'Secrets are never exported. '), 'Fields named like key, secret, token, password, credential or session are left out, and values that look like access key ids are blanked. ',
      clean.removed.length ? h('span', `Left out here: ${clean.removed.slice(0, 12).join(', ')}${clean.removed.length > 12 ? ` and ${clean.removed.length - 12} more` : ''}.`) : h('span', 'None of these records had such fields.'),
      clean.redactedValues ? h('span', ` ${plural(clean.redactedValues, 'value')} blanked.`) : null));
    drawAll();
    const body = h('div.stack.dx',
      h('p.muted', `${plural(clean.records.length, 'record')} · encoding UTF-8 (no byte order mark) · schema ${schema.name}, version ${schema.version}${o.note ? ` · ${o.note}` : ''}`),
      severalTg, fmtGrid,
      h('div', h('b', 'What each format loses'), notes),
      h('div.notice', ic('box', 20), h('div', 'Several formats are saved as one ZIP archive (stored, not compressed) with a manifest.json listing every file, its size and CRC-32. 7z is not offered.')),
      h('div.row.tight.dx-opts', h('div', h('div.muted.small', 'Line endings'), eolSeg), guardRow),
      secretNote,
      h('label.field', 'File name', h('div.row.tight', { style: { alignItems: 'center', gap: '6px' } }, nameIn, extEl)),
      h('div', h('div.row.tight', h('b', 'Preview'), h('span.grow'), sizeEl), preview));
    const close = modal(`Export: ${title}`, body, [
      btn('Cancel', () => close(), 'text'),
      btn('Copy', async () => { if (st.several) return toast('A ZIP cannot be copied as text. Save it instead.'); const ok = await copyText(build().text); toast(ok ? 'Copied.' : 'Copy is not allowed here.'); }, 'outline', 'doc'),
      btn('Save', () => { const out = build(); download(out.name, out.data, out.mime); toast(`Saved ${out.name}.`); close(); }, '', 'down'),
    ], { wide: true, focus: '.dx-fmt.on' });
    return close;
  }

  // =====================================================================
  // Results: import a JSON results file to view offline
  // =====================================================================
  function importResultsFile(onOk) {
    const input = h('input', { type: 'file', accept: '.json,application/json', hidden: true });
    input.addEventListener('change', async () => {
      const f = input.files && input.files[0];
      input.remove();
      if (!f) return;
      if (f.size > 64 * 1048576) return toast('That file is larger than 64 MB, so it was not read.');
      const r = X.importResults(await f.text());
      if (!r.ok) {
        modal('This results file was not loaded', h('div.stack', h('p', 'Nothing from the file was applied. Fix these and try again:'), h('ul', r.errors.slice(0, 20).map((e) => h('li', e)))), [btn('Close', (e) => e.target.closest('.modalwrap').remove(), '')]);
        return;
      }
      onOk(Object.assign(r, { fileName: f.name }));
    });
    document.body.append(input);
    input.click();
  }

  // =====================================================================
  // Keep rules from a bulk selection (the same model path the Config studio uses)
  // =====================================================================
  async function addKeepRules(accountId, pairs) {
    const api = window.UI.api;
    const model = (await api('GET', '/api/config')).model || {};
    model.accounts = model.accounts || {};
    const acct = (model.accounts[accountId] = model.accounts[accountId] || { filters: {} });
    const filters = (acct.filters = acct.filters || {});
    const added = []; const skipped = [];
    for (const [type, id, key] of pairs) {
      const list = (filters[type] = filters[type] || []);
      if (list.some((f) => f === id || (f && typeof f === 'object' && f.type === 'exact' && !f.property && f.value === id))) { skipped.push({ key, why: 'already has a keep rule for this exact ID' }); continue; }
      list.push(id); added.push([type, id]);
    }
    if (added.length) {
      const r = await api('PUT', '/api/config', { model });
      if (!r.ok) throw new Error((r.errors || ['The config was not accepted.']).join(' '));
      syncStudio(accountId, (f) => { for (const [type, id] of added) { const l = (f[type] = f[type] || []); if (!l.includes(id)) l.push(id); } });
    }
    return { added, skipped };
  }
  async function removeKeepRules(data) {
    const api = window.UI.api;
    const model = (await api('GET', '/api/config')).model || {};
    const f = model.accounts && model.accounts[data.accountId] && model.accounts[data.accountId].filters;
    let removed = 0;
    if (f) for (const [type, id] of data.rules) { const l = f[type]; if (!l) continue; const i = l.indexOf(id); if (i >= 0) { l.splice(i, 1); removed++; if (!l.length) delete f[type]; } }
    if (removed) {
      const r = await api('PUT', '/api/config', { model });
      if (!r.ok) throw new Error((r.errors || ['The config was not accepted.']).join(' '));
      syncStudio(data.accountId, (ff) => { for (const [type, id] of data.rules) { const l = ff[type]; if (!l) continue; const i = l.indexOf(id); if (i >= 0) l.splice(i, 1); if (!l.length) delete ff[type]; } });
    }
    return { message: `${plural(removed, 'keep rule')} taken back${removed < data.rules.length ? `; ${data.rules.length - removed} were already gone` : ''}.` };
  }
  registerUndo('keep-rules', removeKeepRules);
  // Mirror the saved change into the open Config studio without marking its own edits as saved.
  function syncStudio(accountId, fn) {
    const S = App() && App().S;
    if (!S || !S.model) return;
    const wasClean = S.studio && JSON.stringify(S.model) === S.studio.saved;
    S.model.accounts = S.model.accounts || {};
    const a = (S.model.accounts[accountId] = S.model.accounts[accountId] || { filters: {} });
    fn((a.filters = a.filters || {}));
    if (S.studio && wasClean) { S.studio.saved = JSON.stringify(S.model); S.studio.lastState = S.studio.saved; }
  }

  // Bulk actions for a list of run items (Results screen).
  function resultActions(getItem, ctx) {
    const label = (k) => { const i = getItem(k); return i ? `${i.type} ${i.id} (${i.region})` : k; };
    return [
      { id: 'keep', label: 'Keep these', icon: 'shield', reversible: true,
        explain: (keys) => `Adds one keep rule per resource (its exact ID, under its type) to account ${ctx.accountId() || 'unknown'} and saves the config, the same way the Config studio’s shields do. Unsaved edits in the Config studio are not saved by this. ${plural(keys.length, 'resource')} selected.`,
        async run(keys, progress) {
          const accountId = ctx.accountId();
          const skipped = []; const pairs = [];
          const cloudOk = ctx.cloudOk();
          keys.forEach((k, n) => {
            const i = getItem(k);
            if (!i) skipped.push({ key: k, why: 'no longer in this list' });
            else if (!accountId) skipped.push({ key: k, why: 'the account of this result is not known' });
            else if (!cloudOk) skipped.push({ key: k, why: 'this result is from another cloud than the one selected now' });
            else if (i.state === 'filtered') skipped.push({ key: k, why: 'already kept by a filter in that run' });
            else if (i.type === '__global__') skipped.push({ key: k, why: 'not a resource type' });
            else pairs.push([i.type, i.id, k]);
            if (n % 50 === 0) progress(n);
          });
          if (!pairs.length) return { done: 0, skipped };
          const r = await addKeepRules(accountId, pairs);
          return { done: r.added.length, skipped: skipped.concat(r.skipped), undo: r.added.length ? { kind: 'keep-rules', data: { accountId, rules: r.added } } : null,
            message: r.added.length ? `${plural(r.added.length, 'keep rule')} saved to the config for ${accountId}. The next run keeps these resources.` : '' };
        } },
      { id: 'copy', label: 'Copy names', icon: 'doc',
        explain: 'Copies one line per resource (type, ID and region, separated by tabs) to the clipboard.',
        async run(keys) { const lines = keys.map((k) => { const i = getItem(k); return i ? `${i.type}\t${i.id}\t${i.region}` : null; }).filter(Boolean); const ok = await copyText(lines.join('\n')); if (!ok) throw new Error('This window is not allowed to use the clipboard.'); return { done: lines.length, skipped: keys.filter((k) => !getItem(k)).map((k) => ({ key: k, why: 'no longer in this list' })), message: `${plural(lines.length, 'line')} copied.` }; } },
      { id: 'export', label: 'Export selected', icon: 'down',
        explain: 'Opens the export dialog with only the selected resources.',
        async run(keys) { const recs = keys.map(getItem).filter(Boolean).map(itemRecord); setTimeout(() => exportDialog(`${plural(recs.length, 'selected resource')}`, recs, { name: 'aws-nuke-results-selected', schema: { name: X.RESULTS_SCHEMA, version: X.RESULTS_VERSION }, meta: ctx.meta && ctx.meta() }), 0); return { done: recs.length, skipped: [] }; } },
    ].map((a) => Object.assign(a, { labelOf: label }));
  }
  const itemRecord = (i) => ({ region: i.region, type: i.type, id: i.id, state: i.state, reason: i.reason || '', props: i.props || {} });

  // ---------- Notifications centre: bulk copy and export without touching shell.js ----------
  registerUndo('notes', async (list) => { window.Shell.notesApi.restore(list); return { message: 'Notifications put back. Open the centre again to see them.' }; });
  function decorateNotes(panel) {
    const list = panel.querySelector('.ncentre');
    if (!list || list.dataset.bulk) return;
    list.dataset.bulk = '1';
    const notes = () => { try { return JSON.parse(sessionStorage.getItem('notes') || '[]'); } catch { return []; } };
    const recOf = (k) => { const n = notes()[Number(k)]; if (n) return { text: n.text, kind: n.kind || '', at: new Date(n.at).toISOString() }; const el = list.querySelectorAll('.ntoast')[Number(k)]; return el ? { text: el.querySelector('b') ? el.querySelector('b').textContent : el.textContent, kind: '', at: '' } : null; };
    bulk(list, { itemSelector: '.ntoast', screen: 'Notifications', keyOf: (el) => String([...list.querySelectorAll('.ntoast')].indexOf(el)), labelOf: (k) => { const r = recOf(k); return r ? r.text : k; },
      actions: [
        { id: 'copy', label: 'Copy', icon: 'doc', explain: 'Copies the selected notifications, one per line, with their times.', async run(keys) { const rs = keys.map(recOf).filter(Boolean); const ok = await copyText(rs.map((r) => `${r.at}\t${r.text}`).join('\n')); if (!ok) throw new Error('This window is not allowed to use the clipboard.'); return { done: rs.length, skipped: [] }; } },
        { id: 'export', label: 'Export', icon: 'down', explain: 'Opens the export dialog with the selected notifications.', async run(keys) { const rs = keys.map(recOf).filter(Boolean); setTimeout(() => exportDialog('Notifications', rs, { name: 'notifications' }), 0); return { done: rs.length, skipped: [] }; } },
      ].concat(window.Shell && window.Shell.notesApi ? [
        { id: 'delete', label: 'Delete', icon: 'x', reversible: true, explain: 'Removes the selected notifications from the centre. Undo puts them back.',
          async run(keys) { const api = window.Shell.notesApi; const before = api.list(); api.remove(keys.map(Number)); setTimeout(() => { const c = panel.querySelector('.ncentre'); if (c) c.dispatchEvent(new CustomEvent('notes-changed')); }, 0); return { done: keys.length, skipped: [], undo: { kind: 'notes', data: before } }; } },
      ] : []) });
  }
  new MutationObserver((muts) => {
    for (const m of muts) for (const n of m.addedNodes) if (n instanceof Element) { const p = n.matches('.npanel') ? n : n.querySelector && n.querySelector('.npanel'); if (p) decorateNotes(p); }
  }).observe(document.body, { childList: true, subtree: true });

  window.Data = { liveChart, collapsible, bulk, exportDialog, runPanel, historyChart, exportRunLog, runLogRecords, importResultsFile, resultActions, itemRecord, registerUndo, openBulkHistory, addKeepRules, removeKeepRules, modal, download, copyText, reduced };
})();
