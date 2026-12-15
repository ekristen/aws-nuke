'use strict';
// Confirmation minigames. The level follows how much an action can destroy:
// 1 hold to confirm, 2 cut the right wire, 3 turn two keys and slide to arm, 4 launch code and launch button.
(function () {
  const { h, ic } = window.UI;
  const NAMES = { 1: 'Hold to confirm', 2: 'Cut the wires', 3: 'Two keys and the slider', 4: 'Launch code' };
  const GAME = { 1: 'hold', 2: 'wires', 3: 'keys', 4: 'launch' };

  function frame(level, title, lines, body, onCancel) {
    const meter = h('div.level', { 'aria-label': `Danger level ${level} of 4` }, [1, 2, 3, 4].map((i) => h('i' + (i <= level ? '.on' : ''))));
    return h('div.card.game' + (level >= 3 ? '.hot' : ''), { role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
      meter,
      h('h2', title),
      h('div.muted', `Level ${level}: ${NAMES[level]}`),
      h('div.stack', { style: { margin: '14px 0', textAlign: 'left' } }, lines.map((l) => h('div.notice' + (level >= 3 ? '.err' : ''), ic('alert', 20), h('div', l)))),
      body,
      h('div', { style: { marginTop: '16px' } }, h('button.btn.outline', { onclick: onCancel }, 'Cancel')));
  }

  function hold(done) {
    const btn = h('button.hold', { 'aria-label': 'Press and hold for two seconds' }, h('span', 'HOLD'));
    let p = 0; let timer = null;
    const tick = () => { p = Math.min(100, p + 4); btn.style.setProperty('--p', p); if (p >= 100) { stop(); done({ game: 'hold' }); } };
    const start = (e) => { if (e) e.preventDefault(); if (!timer) timer = setInterval(tick, 80); };
    const stop = () => { clearInterval(timer); timer = null; if (p < 100) { p = 0; btn.style.setProperty('--p', 0); } };
    btn.addEventListener('pointerdown', start);
    ['pointerup', 'pointerleave', 'pointercancel'].forEach((ev) => btn.addEventListener(ev, stop));
    btn.addEventListener('keydown', (e) => { if (e.key === ' ' || e.key === 'Enter') start(e); });
    btn.addEventListener('keyup', stop);
    return h('div', h('div.muted', 'Press and hold the button until the ring fills.'), btn);
  }

  function wires(done) {
    const colors = [['red', '#FF5A4E'], ['blue', '#5AA9FF'], ['yellow', '#FFD54F'], ['green', '#39FF88']];
    const wrap = h('div');
    const deal = () => {
      const pool = colors.slice().sort(() => Math.random() - 0.5);
      const target = pool[Math.floor(Math.random() * pool.length)];
      wrap.replaceChildren(
        h('div', { style: { fontSize: '20px', fontWeight: 700 } }, 'Cut the ', h('span', { style: { color: target[1] } }, target[0].toUpperCase()), ' wire'),
        h('div.wires', pool.map(([name, color]) => h('button.wire', {
          style: { background: color }, 'aria-label': `${name} wire`,
          onclick: (e) => {
            e.currentTarget.classList.add('cut');
            if (name === target[0]) setTimeout(() => done({ game: 'wires' }), 350);
            else { window.UI.toast('Wrong wire. New wires coming.'); setTimeout(deal, 600); }
          },
        }))));
    };
    deal();
    return wrap;
  }

  function keys(done) {
    const state = { a: false, b: false };
    const slider = h('input.arm', { type: 'range', min: 0, max: 100, value: 0, disabled: true, 'aria-label': 'Slide all the way to arm' });
    const check = () => { slider.disabled = !(state.a && state.b); };
    const key = (k, label) => h('button.keyswitch', { 'aria-pressed': 'false', onclick: (e) => { state[k] = !state[k]; e.currentTarget.classList.toggle('on', state[k]); e.currentTarget.setAttribute('aria-pressed', String(state[k])); check(); } }, h('span', h('span.k', window.UI.ic('key', 40)), h('div', label)));
    slider.addEventListener('change', () => { if (Number(slider.value) >= 100) done({ game: 'keys' }); else slider.value = 0; });
    return h('div', h('div.muted', 'Turn both keys, then slide all the way to arm.'), h('div.keys', key('a', 'Key A'), key('b', 'Key B')), slider);
  }

  function launch(done, verify, setError) {
    let code = '';
    const slots = h('div.code', { 'aria-live': 'polite' });
    const draw = () => slots.replaceChildren(...Array.from({ length: 8 }, (_, i) => h('i' + (i < code.length ? '.f' : ''), i < code.length ? '•' : '')));
    draw();
    const press = (d) => { if (d === '⌫') code = code.slice(0, -1); else if (code.length < 8) code += d; draw(); };
    const pad = h('div.keypad', ['1', '2', '3', '4', '5', '6', '7', '8', '9', '⌫', '0', 'C'].map((d) => h('button', { 'aria-label': d === '⌫' ? 'Delete' : d === 'C' ? 'Clear' : d, onclick: () => { if (d === 'C') { code = ''; draw(); } else press(d); } }, d)));
    const btn = h('button.launch', { onclick: async () => {
      if (code.length < 6) return setError('Enter your 6 to 8 digit launch code.');
      btn.disabled = true;
      const r = await verify({ game: 'launch', code });
      btn.disabled = false;
      if (r && r.ok) done({ game: 'launch', code }, r);
      else { code = ''; draw(); setError(r && r.error ? r.error + (r.triesLeft !== undefined ? ` ${r.triesLeft} tries left.` : '') : 'Wrong launch code.'); }
    } }, 'LAUNCH');
    const onKey = (e) => { if (/^\d$/.test(e.key)) press(e.key); if (e.key === 'Backspace') press('⌫'); };
    document.addEventListener('keydown', onKey);
    const wrap = h('div', h('div.muted', 'Type the launch code on the keypad (or your keyboard), then press LAUNCH.'), slots, pad, btn);
    wrap._cleanup = () => document.removeEventListener('keydown', onKey);
    return wrap;
  }

  function countdown(seconds) {
    return new Promise((resolve) => {
      const ov = document.getElementById('overlay');
      let n = seconds;
      const num = h('div.countdown', String(n));
      const abort = h('button.btn.outline', { onclick: () => { clearInterval(t); resolve(false); } }, 'ABORT');
      ov.replaceChildren(h('div.card.game.hot', h('h2', 'Launch in'), num, h('div.muted', 'Press ABORT to stop. Nothing is deleted until the count reaches zero.'), h('div', { style: { marginTop: '16px' } }, abort)));
      abort.focus();
      document.body.classList.add('red-alert');
      const t = setInterval(() => {
        n--;
        if (n <= 0) { clearInterval(t); resolve(true); return; }
        const fresh = h('div.countdown', String(n));
        num.replaceWith(fresh);
        fresh.id = 'cd';
      }, 1000);
    }).finally(() => document.body.classList.remove('red-alert'));
  }

  // Shows the game for `level`, asks the server for a confirmation token, returns { token } or null.
  function play({ level, title, lines = [], verify }) {
    return new Promise((resolve) => {
      const ov = document.getElementById('overlay');
      const err = h('div.err-text', { role: 'alert', style: { minHeight: '22px', marginTop: '8px' } });
      const setError = (m) => { err.textContent = m; };
      let body;
      const close = (val) => { if (body && body._cleanup) body._cleanup(); ov.hidden = true; ov.replaceChildren(); resolve(val); };
      const finish = async (proof, already) => {
        const r = already || await verify(proof);
        if (!r || !r.ok) return setError((r && r.error) || 'The server did not accept the confirmation.');
        if (level === 4) {
          if (body && body._cleanup) body._cleanup();
          const go = await countdown(10);
          ov.hidden = true; ov.replaceChildren();
          return resolve(go ? r : null);
        }
        close(r);
      };
      body = level === 1 ? hold(finish) : level === 2 ? wires(finish) : level === 3 ? keys(finish) : launch(finish, verify, setError);
      ov.replaceChildren(frame(level, title, lines, h('div', body, err), () => close(null)));
      ov.hidden = false;
      const first = ov.querySelector('button, input');
      if (first) first.focus();
      if (level >= 3) document.body.classList.add('red-alert');
      ov.addEventListener('keydown', (e) => { if (e.key === 'Escape') { document.body.classList.remove('red-alert'); close(null); } }, { once: true });
    }).finally(() => document.body.classList.remove('red-alert'));
  }

  window.Games = { play, NAMES, GAME };
})();
