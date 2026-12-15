'use strict';
// Small helpers shared by every screen: element builder, API client, events, icons, toasts.
(function () {
  const ICONS = {
    home: '<path d="M3 11l9-8 9 8"/><path d="M5 10v10h14V10"/>',
    key: '<circle cx="8" cy="15" r="4"/><path d="M11 12l9-9M17 6l3 3M15 8l2 2"/>',
    doc: '<path d="M6 3h9l4 4v14H6z"/><path d="M14 3v5h5M9 13h7M9 17h7"/>',
    grid: '<rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/>',
    play: '<path d="M7 4l13 8-13 8z"/>',
    list: '<path d="M8 6h13M8 12h13M8 18h13M3 6h1M3 12h1M3 18h1"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 3"/>',
    bolt: '<path d="M13 2L4 14h7l-1 8 9-12h-7z"/>',
    server: '<rect x="3" y="4" width="18" height="7" rx="2"/><rect x="3" y="13" width="18" height="7" rx="2"/><path d="M7 7.5h.01M7 16.5h.01"/>',
    box: '<path d="M3 7l9-4 9 4v10l-9 4-9-4z"/><path d="M3 7l9 4 9-4M12 11v10"/>',
    gear: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M4.9 19.1L7 17M17 7l2.1-2.1"/>',
    shield: '<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/>',
    lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 018 0v4"/>',
    alert: '<path d="M12 3l10 18H2z"/><path d="M12 10v5M12 18h.01"/>',
    down: '<path d="M12 4v12M6 10l6 6 6-6M4 20h16"/>',
    check: '<path d="M4 12l5 5L20 6"/>',
    x: '<path d="M6 6l12 12M18 6L6 18"/>',
    globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18"/>',
    puzzle: '<path d="M5 5h4a2.5 2.5 0 0 1 5 0h4v4a2.5 2.5 0 0 1 0 5v5h-4a2.5 2.5 0 0 0-5 0H5v-5a2.5 2.5 0 0 0 0-5z"/>',
    terminal: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 9l3 3-3 3M12 15h5"/>',
    eye: '<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
    camera: '<path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="4"/>',
    reset: '<path d="M4 4v6h6"/><path d="M5 15a8 8 0 102-9l-3 4"/>',
    out: '<path d="M10 17l5-5-5-5M15 12H3M14 3h6v18h-6"/>',
  };
  const icon = (name, size = 20) => `<svg aria-hidden="true" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${ICONS[name] || ''}</svg>`;

  // h('div.card', {onclick}, child, ...) -> Element. Strings are text, never HTML, unless wrapped with raw().
  function h(tag, attrs, ...kids) {
    const m = /^([a-z0-9]+)?((?:\.[\w-]+)*)(#[\w-]+)?$/i.exec(tag);
    const el = document.createElement((m && m[1]) || 'div');
    if (m && m[2]) el.className = m[2].slice(1).replace(/\./g, ' ');
    if (m && m[3]) el.id = m[3].slice(1);
    if (attrs && (typeof attrs !== 'object' || attrs instanceof Node || Array.isArray(attrs) || attrs.__raw)) { kids.unshift(attrs); attrs = null; }
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false) continue;
      if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
      else if (k === 'class') el.className += ' ' + v;
      else el.setAttribute(k, v === true ? '' : v);
    }
    const add = (k) => {
      if (k == null || k === false) return;
      if (Array.isArray(k)) return k.forEach(add);
      if (k.__raw) { const t = document.createElement('template'); t.innerHTML = k.__raw; el.append(t.content); return; }
      el.append(k instanceof Node ? k : document.createTextNode(String(k)));
    };
    kids.forEach(add);
    return el;
  }
  const raw = (s) => ({ __raw: s });
  const ic = (name, size) => raw(icon(name, size));

  // Desktop builds pass a per-launch token in the address; web builds use the sign-in cookie.
  const hashToken = /[#&]t=([\w-]+)/.exec(location.hash);
  if (hashToken) { sessionStorage.setItem('t', hashToken[1]); history.replaceState(null, '', location.pathname); }
  const token = sessionStorage.getItem('t');
  let csrf = '';

  async function api(method, url, body) {
    const headers = { 'Content-Type': 'application/json' };
    if (token) headers['x-app-token'] = token;
    if (csrf) headers['x-csrf'] = csrf;
    const res = await fetch(url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), credentials: 'same-origin' });
    const data = await res.json().catch(() => ({}));
    if (data.csrf) csrf = data.csrf;
    if (!res.ok) { const e = new Error(data.error || `Request failed (${res.status})`); e.status = res.status; e.data = data; throw e; }
    return data;
  }

  const listeners = {};
  let es;
  function connect() {
    if (es) es.close();
    es = new EventSource('/api/events' + (token ? `?t=${token}` : ''));
    for (const type of ['run-event', 'run-status', 'run-done', 'dependency-pass', 'sso', 'install-progress']) {
      es.addEventListener(type, (e) => { const d = JSON.parse(e.data); (listeners[type] || []).forEach((f) => f(d)); });
    }
  }
  const on = (type, fn) => { (listeners[type] = listeners[type] || []).push(fn); return () => { listeners[type] = listeners[type].filter((f) => f !== fn); }; };

  let toastTimer;
  function toast(text, kind) {
    const t = document.getElementById('toast');
    if (window.UI && window.UI.flavor) text = window.UI.flavor(text, kind);
    t.textContent = text;
    document.dispatchEvent(new CustomEvent('app-note', { detail: { text, kind: kind || '', at: Date.now() } }));
    if (window.Personal) window.Personal.onToast(text, kind);
    t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('show'), 3500);
  }

  const time = (ms) => (ms ? new Date(ms).toLocaleString([], { hour12: false, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }) : '');
  const ago = (ms) => { const s = Math.round((Date.now() - ms) / 1000); return s < 60 ? `${s}s ago` : s < 3600 ? `${Math.round(s / 60)} min ago` : `${Math.round(s / 3600)} h ago`; };

  // ---------- Graphical controls ----------
  function toggle(label, checked, onchange) {
    const input = h('input', { type: 'checkbox', role: 'switch', checked: !!checked, onchange: (e) => onchange(e.target.checked) });
    return h('label.switch', input, h('span.track', h('i.lever')), h('span.led', { 'aria-hidden': 'true' }), label ? h('span.slbl', label) : null);
  }
  function seg(options, value, onchange, label) {
    const wrap = h('div.seg', { role: 'radiogroup', 'aria-label': label || '' });
    const draw = (v) => wrap.replaceChildren(...options.map(([val, text]) => h('button' + (val === v ? '.on' : ''), { type: 'button', role: 'radio', 'aria-checked': String(val === v), onclick: () => { draw(val); onchange(val); } }, text)));
    draw(value);
    return wrap;
  }
  // A rotary selector knob: tap a label, drag the knob, scroll, or use the arrow keys.
  function dial(options, value, onchange, label) {
    let i = Math.max(0, options.findIndex(([v]) => v === value));
    const n = options.length;
    const span = Math.min(270, 60 * (n - 1));
    const angle = (k) => (n === 1 ? 0 : -span / 2 + (span * k) / (n - 1));
    const knob = h('div.knob', { role: 'slider', tabindex: '0', 'aria-label': label || '', 'aria-valuemin': '0', 'aria-valuemax': String(n - 1) }, h('i.notch'));
    const labels = options.map(([v, t], k) => {
      const a = (angle(k) - 90) * (Math.PI / 180);
      return h('button.dlabel', { type: 'button', style: { left: `${50 + Math.cos(a) * 47}%`, top: `${50 + Math.sin(a) * 47}%` }, onclick: () => set(k) }, t);
    });
    const ticks = options.map((_, k) => h('i.dtick', { style: { transform: `rotate(${angle(k)}deg)` } }));
    const wrap = h('div.dial', h('div.dface', ...ticks, knob), ...labels);
    function draw() {
      knob.style.transform = `rotate(${angle(i)}deg)`;
      knob.setAttribute('aria-valuenow', String(i));
      knob.setAttribute('aria-valuetext', options[i][1]);
      labels.forEach((l, k) => l.classList.toggle('on', k === i));
      ticks.forEach((t, k) => t.classList.toggle('on', k === i));
    }
    function set(k) { k = Math.max(0, Math.min(n - 1, k)); if (k === i) return; i = k; draw(); wrap.classList.remove('clunk'); void wrap.offsetWidth; wrap.classList.add('clunk'); onchange(options[i][0]); }
    knob.addEventListener('keydown', (e) => { if (e.key === 'ArrowRight' || e.key === 'ArrowUp') { e.preventDefault(); set(i + 1); } if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') { e.preventDefault(); set(i - 1); } });
    wrap.addEventListener('wheel', (e) => { e.preventDefault(); set(i + (e.deltaY > 0 ? 1 : -1)); }, { passive: false });
    knob.addEventListener('pointerdown', (e) => {
      knob.setPointerCapture(e.pointerId);
      const r = wrap.querySelector('.dface').getBoundingClientRect();
      const move = (ev) => {
        const deg = (Math.atan2(ev.clientY - (r.top + r.height / 2), ev.clientX - (r.left + r.width / 2)) * 180) / Math.PI + 90;
        const d = ((deg + 540) % 360) - 180;
        let best = 0;
        options.forEach((_, k) => { if (Math.abs(angle(k) - d) < Math.abs(angle(best) - d)) best = k; });
        set(best);
      };
      const up = () => { knob.removeEventListener('pointermove', move); knob.removeEventListener('pointerup', up); };
      knob.addEventListener('pointermove', move);
      knob.addEventListener('pointerup', up);
    });
    draw();
    return wrap;
  }
  function pick(options, value, onchange, label) {
    return h('select.pick', { 'aria-label': label || '', onchange: (e) => onchange(e.target.value) },
      options.map((o) => { const [v, t] = Array.isArray(o) ? o : [o, o]; return h('option', { value: v, selected: v === value }, t); }));
  }
  function swatches(colors, value, onchange) {
    return h('div.chips', colors.map((c) => h('button.swatch' + (c === value ? '.on' : ''), { type: 'button', style: { background: c, color: c }, 'aria-label': `Color ${c}`, 'aria-pressed': String(c === value), onclick: () => onchange(c) })));
  }
  // A keypad that fills a code without a text box. Returns { el, value(), clear() }.
  function keypadEntry(label, max = 8) {
    let code = '';
    const slots = h('div.code', { 'aria-label': label, 'aria-live': 'polite' });
    const draw = () => slots.replaceChildren(...Array.from({ length: max }, (_, i) => h('i' + (i < code.length ? '.f' : ''), i < code.length ? '•' : '')));
    draw();
    const pad = h('div.keypad.small', ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'C', '0', '⌫'].map((d) => h('button', { type: 'button', 'aria-label': `${label}: ${d === '⌫' ? 'delete' : d === 'C' ? 'clear' : d}`, onclick: () => { if (d === 'C') code = ''; else if (d === '⌫') code = code.slice(0, -1); else if (code.length < max) code += d; draw(); } }, d)));
    return { el: h('div', h('div.muted', label), slots, pad), value: () => code, clear: () => { code = ''; draw(); } };
  }

  // Ripple on every press, and numbers that count up when they appear.
  document.addEventListener('pointerdown', (e) => {
    const t = e.target.closest('.btn, .chip, .seg button, .shieldbtn, .keypad button, .nav, .swatch, .keyswitch');
    if (!t || document.documentElement.classList.contains('calm-motion')) return;
    const r = t.getBoundingClientRect();
    const d = document.createElement('span');
    d.className = 'rip';
    d.style.left = `${e.clientX - r.left}px`;
    d.style.top = `${e.clientY - r.top}px`;
    t.append(d);
    setTimeout(() => d.remove(), 650);
  });
  new MutationObserver((muts) => {
    for (const m of muts) for (const n of m.addedNodes) {
      if (!(n instanceof Element)) continue;
      for (const b of n.matches('[data-countup]') ? [n] : n.querySelectorAll('[data-countup]')) {
        const end = Number(b.textContent);
        if (!Number.isFinite(end) || end <= 0 || end > 100000 || b.dataset.counted) continue;
        b.dataset.counted = '1';
        const t0 = performance.now();
        const step = (t) => { const k = Math.min(1, (t - t0) / 700); b.textContent = String(Math.round(end * (1 - Math.pow(1 - k, 3)))); if (k < 1) requestAnimationFrame(step); };
        requestAnimationFrame(step);
      }
    }
  }).observe(document.documentElement, { childList: true, subtree: true });

  window.UI = { toggle, seg, dial, pick, swatches, keypadEntry, h, raw, ic, icon, api, connect, on, toast, time, ago, desktop: !!token, setCsrf: (v) => { csrf = v; } };
})();
