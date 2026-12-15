'use strict';
// Look: the infinite colour picker and translator, the per-element appearance editor and logo
// customization. Pure math lives in colormath.js and look-check.js; image decoding runs in the
// look-decoder.js Web Worker. Everything is stored in this browser only.
(function () {
  const { h, ic } = window.UI;
  const CM = window.ColorMath;
  const LC = window.LookCheck;
  const App = () => window.App;
  const prefs = () => App().S.prefs;
  const save = () => App().savePrefs();
  const t = (s) => (window.UI.t ? window.UI.t(s) : s);
  const toast = (s) => window.UI.toast(s, 'plain');
  const searchx = (o) => (window.Shell && window.Shell.searchx ? window.Shell.searchx(o) : window.UI.searchx(o));
  const calm = () => document.documentElement.classList.contains('calm-motion') || (window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches);
  const clone = (x) => JSON.parse(JSON.stringify(x));
  const load = (k, d) => { try { const v = JSON.parse(localStorage.getItem(k)); return v == null ? d : v; } catch { return d; } };
  const store = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { toast(`This could not be saved on this computer: ${e.message}`); return false; } };
  const K = { overrides: 'lookOverrides', history: 'lookHistory', presets: 'lookPresets', colors: 'lookColors', logo: 'lookLogo', clip: 'lookClip' };
  const download = (name, text) => { const a = h('a', { href: URL.createObjectURL(new Blob([text], { type: 'application/json' })), download: name }); document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 2000); };
  const copyText = (text, what) => (navigator.clipboard ? navigator.clipboard.writeText(text) : Promise.reject()).then(() => toast(`Copied ${what || text}.`), () => toast('Copy is not allowed here.'));

  // ---------- Change history (append-only, newest 200, this computer only) ----------
  function record(kind, target, text) { store(K.history, LC.appendHistory(load(K.history, []), { at: Date.now(), kind, target: String(target || '').slice(0, 200), text: String(text).slice(0, 300) }, 200)); }

  // ---------- Floating panels: non-modal, placed beside what opened them ----------
  function place(panel, anchor) {
    const r = anchor && anchor.isConnected ? anchor.getBoundingClientRect() : { left: innerWidth / 2 - 10, right: innerWidth / 2 + 10, top: 90, bottom: 110 };
    const pw = panel.offsetWidth; const ph = panel.offsetHeight;
    let x = r.right + 12;
    if (x + pw > innerWidth - 8) x = r.left - pw - 12;
    if (x < 8) x = Math.min(innerWidth - pw - 8, Math.max(8, r.left));
    const y = Math.max(8, Math.min(r.top, innerHeight - ph - 8));
    panel.style.left = `${Math.max(8, x)}px`; panel.style.top = `${y}px`;
  }
  function draggable(panel, handle) {
    handle.addEventListener('pointerdown', (e) => {
      if (e.target.closest('button, input, select')) return;
      const r = panel.getBoundingClientRect(); const ox = e.clientX - r.left; const oy = e.clientY - r.top;
      handle.setPointerCapture(e.pointerId);
      const move = (ev) => { panel.style.left = `${Math.max(0, Math.min(innerWidth - 60, ev.clientX - ox))}px`; panel.style.top = `${Math.max(0, Math.min(innerHeight - 40, ev.clientY - oy))}px`; };
      const up = () => { handle.removeEventListener('pointermove', move); handle.removeEventListener('pointerup', up); };
      handle.addEventListener('pointermove', move); handle.addEventListener('pointerup', up);
    });
  }
  function floating(panel, anchor, onclose) {
    const prev = document.activeElement;
    document.body.append(panel);
    place(panel, anchor);
    let open = true;
    const close = () => {
      if (!open) return; open = false;
      panel.remove();
      if (onclose) onclose();
      const back = prev && prev !== document.body && prev.isConnected ? prev : anchor && anchor.isConnected ? anchor : null;
      if (back && back.focus) { if (back.tabIndex < 0 && !back.hasAttribute('tabindex')) back.setAttribute('tabindex', '-1'); back.focus(); }
    };
    panel.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); } });
    return close;
  }

  // Pointer tracking for 2D fields and strips: calls fn(x, y) with 0..1 fractions.
  function track(el, fn) {
    el.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      const f = e.target.closest && e.target.closest('button, [tabindex]');
      (f && el.contains(f) ? f : el).focus();
      el.setPointerCapture(e.pointerId);
      const at = (ev) => { const r = el.getBoundingClientRect(); fn(Math.max(0, Math.min(1, (ev.clientX - r.left) / r.width)), Math.max(0, Math.min(1, (ev.clientY - r.top) / r.height)), ev.type === 'pointerup'); };
      at(e);
      const up = (ev) => { at(ev); el.removeEventListener('pointermove', at); el.removeEventListener('pointerup', up); };
      el.addEventListener('pointermove', at); el.addEventListener('pointerup', up);
    });
  }
  // A native range with Shift+arrow for ten steps, a live readout and a commit callback.
  function slider(label, min, max, step, value, fmt, oninput, onchange, fk) {
    const out = h('span.lk-val', fmt(value));
    const inp = h('input.lk-range', { type: 'range', min, max, step, value, 'aria-label': label, 'data-fk': fk || label,
      oninput: (e) => { out.textContent = fmt(Number(e.target.value)); oninput(Number(e.target.value)); },
      onchange: (e) => { if (onchange) onchange(Number(e.target.value)); } });
    inp.addEventListener('keydown', (e) => {
      if (!e.shiftKey || !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) return;
      e.preventDefault();
      const d = (e.key === 'ArrowRight' || e.key === 'ArrowUp' ? 1 : -1) * Number(step) * 10;
      inp.value = String(Math.max(Number(min), Math.min(Number(max), Number(inp.value) + d)));
      inp.dispatchEvent(new Event('input')); inp.dispatchEvent(new Event('change'));
    });
    return h('div.lk-slider', inp, out);
  }

  // ---------- Background behind an element, for contrast ----------
  function backdrop(el) {
    const root = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim();
    let out = (CM.parse(root) || CM.parse('#07060B')).color;
    const stack = [];
    for (let n = el; n && n.nodeType === 1; n = n.parentElement) {
      const c = CM.parse(getComputedStyle(n).backgroundColor);
      if (c && c.color.a > 0) { stack.push(c.color); if (c.color.a >= 1) break; }
    }
    for (let i = stack.length - 1; i >= 0; i--) out = CM.over(stack[i], out);
    return out;
  }

  // ---------- Recent and saved colours ----------
  const colors = () => Object.assign({ recent: [], saved: [] }, load(K.colors, {}));
  function addRecent(v) { const c = colors(); c.recent = [v].concat(c.recent.filter((x) => x !== v)).slice(0, 24); store(K.colors, c); }

  // ---------- The colour picker ----------
  // colorPicker({ value, onchange(value), label, anchor, rainbow, against }) opens a non-modal
  // popover. value and the result are CSS colour strings, or 'rainbow' when rainbow is allowed.
  let openPicker = null;
  function colorPicker(opts) {
    if (openPicker) openPicker();
    const o = Object.assign({ label: 'Colour', rainbow: false }, opts || {});
    let rainbow = o.rainbow && o.value === 'rainbow';
    const first = CM.parse(o.value === 'rainbow' ? '#FFB300' : o.value) || CM.parse('#FFB300');
    let col = first.color;
    let space = first.space === 'named' || first.space === 'hex8' ? 'hex' : first.space;
    let hsv = CM.rgbToHsv(CM.toGamut(col));
    const against = o.against || (o.anchor ? backdrop(o.anchor) : CM.parse('#07060B').color);
    const original = o.value;

    const swNew = h('i.lk-swnew'); const swOld = h('i.lk-swold', { title: `Before: ${original}` });
    const thumb = h('i.lk-thumb');
    const field = h('div.lk-sv', { role: 'slider', tabindex: '0', 'aria-label': 'Saturation (left to right) and brightness (bottom to top)', 'aria-valuemin': '0', 'aria-valuemax': '100' }, thumb);
    const hueThumb = h('i.lk-sthumb');
    const hue = h('div.lk-strip.lk-hue', { role: 'slider', tabindex: '0', 'aria-label': 'Hue', 'aria-valuemin': '0', 'aria-valuemax': '360' }, hueThumb);
    const alphaThumb = h('i.lk-sthumb');
    const alphaFill = h('i.lk-afill');
    const alpha = h('div.lk-strip.lk-alpha', { role: 'slider', tabindex: '0', 'aria-label': 'Opacity', 'aria-valuemin': '0', 'aria-valuemax': '100' }, alphaFill, alphaThumb);
    const spaceName = h('b.lk-spacename');
    const nums = h('div.lk-nums');
    const rowsBox = h('div.lk-trans', { role: 'table', 'aria-label': 'Every representation of this colour' });
    const gamut = h('div.lk-gamut', { role: 'status', 'aria-live': 'polite' });
    const contrastBox = h('div.lk-contrast');
    const applyBtn = h('button.btn.small', { type: 'button', onclick: () => apply() }, ic('check', 16), h('span', 'Apply'));
    const inputs = {};

    function setFromHsv(next, why) {
      hsv = next;
      col = CM.hsvToRgb(hsv, col.a);
      if (space === 'named' || space === 'hex8') space = 'hex';
      rainbow = false;
      draw(why);
    }
    function setColor(c, from, why) {
      col = c;
      const g = CM.rgbToHsv(CM.toGamut(c));
      hsv = { h: g.s === 0 || g.v === 0 ? hsv.h : g.h, s: g.v === 0 ? hsv.s : g.s, v: g.v };
      if (from) space = from;
      rainbow = false;
      draw(why);
    }
    const numericSpace = () => (CM.CHANNELS[space] ? space : 'rgb');
    function drawNums() {
      const sp = numericSpace();
      const vals = CM.channels(col, sp);
      nums.replaceChildren(...CM.CHANNELS[sp].map(([k, label, min, max, step]) => h('label.lk-num', h('span', label),
        h('input', { type: 'number', min, max, step, value: String(vals[k]), 'aria-label': `${CM.SPACE_LABELS[sp]} ${label}`, 'data-fk': `num-${k}`,
          oninput: (e) => {
            const v = Number(e.target.value); if (!Number.isFinite(v)) return;
            const cur = CM.channels(col, sp); cur[k] = v;
            const c = CM.fromChannels(cur, sp, col.a); if (c) setColor(c, sp, 'nums');
          } }))),
      h('label.lk-num', h('span', 'Opacity %'), h('input', { type: 'number', min: 0, max: 100, step: 1, value: String(CM.round(col.a * 100, 1)), 'aria-label': 'Opacity percent', 'data-fk': 'num-alpha',
        oninput: (e) => { const v = Number(e.target.value); if (!Number.isFinite(v)) return; setColor(Object.assign({}, col, { a: Math.max(0, Math.min(1, v / 100)) }), null, 'nums'); } })));
    }
    function buildRows() {
      rowsBox.replaceChildren(...CM.SPACES.map((s) => {
        const inp = h('input.lk-tin', { type: 'text', spellcheck: 'false', 'aria-label': `${CM.SPACE_LABELS[s]} value`,
          oninput: (e) => {
            const p = CM.parse(e.target.value);
            e.target.setAttribute('aria-invalid', p ? 'false' : 'true');
            if (p) setColor(p.color, p.space === 'named' ? 'named' : s === 'hex8' && p.space === 'hex' ? 'hex' : p.space, s);
          },
          onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); apply(); } } });
        inputs[s] = inp;
        return h('div.lk-trow', { role: 'row', 'data-space': s }, h('span.lk-tlbl', { role: 'rowheader' }, CM.SPACE_LABELS[s]), h('span', { role: 'cell' }, inp),
          h('button.lk-copy', { type: 'button', 'aria-label': `Copy ${CM.SPACE_LABELS[s]}`, title: 'Copy', onclick: () => copyText(inp.value || inp.placeholder, CM.SPACE_LABELS[s]) }, ic('doc', 14)));
      }));
    }
    function lamp(text, on) { return h('span' + (on ? '.ok' : '.alarm'), text); }
    function contrastRow(label, bg) {
      const r = CM.contrast(col, bg); const g = CM.grade(r);
      return h('div.lk-crow', h('span.lk-clbl', label), h('div.seg7', h('span.digits', `${r.toFixed(2)}:1`)), h('div.annun.mini.lk-lamps', { role: 'list', 'aria-label': `${label} contrast grades` }, lamp('AA', g.aa), lamp('AAA', g.aaa), lamp('AA large', g.aaLarge)));
    }
    function draw(why) {
      const shown = CM.toGamut(col);
      const css = CM.toCssHex(shown);
      const hueCss = `hsl(${hsv.h} 100% 50%)`;
      field.style.background = `linear-gradient(to top, #000, transparent), linear-gradient(to right, #fff, ${hueCss})`;
      thumb.style.left = `${hsv.s * 100}%`; thumb.style.top = `${(1 - hsv.v) * 100}%`; thumb.style.background = CM.toHex(shown);
      field.setAttribute('aria-valuenow', String(Math.round(hsv.s * 100)));
      field.setAttribute('aria-valuetext', `Saturation ${Math.round(hsv.s * 100)} percent, brightness ${Math.round(hsv.v * 100)} percent`);
      hueThumb.style.left = `${(hsv.h / 360) * 100}%`; hue.setAttribute('aria-valuenow', String(Math.round(hsv.h))); hue.setAttribute('aria-valuetext', `${Math.round(hsv.h)} degrees`);
      alphaFill.style.background = `linear-gradient(to right, transparent, ${CM.toHex(shown)})`;
      alphaThumb.style.left = `${col.a * 100}%`; alpha.setAttribute('aria-valuenow', String(Math.round(col.a * 100))); alpha.setAttribute('aria-valuetext', `${Math.round(col.a * 100)} percent opaque`);
      swNew.style.background = rainbow ? '' : css; swNew.classList.toggle('lk-rb', rainbow);
      spaceName.textContent = rainbow ? 'Animated rainbow' : CM.SPACE_LABELS[space] || space.toUpperCase();
      // Wide spaces show the exact colour; sRGB spaces cannot, so they show the clamped one.
      const exact = CM.formatAll(col); const mapped = CM.formatAll(shown); const wide = ['lab', 'lch', 'oklab', 'oklch'];
      const outside = !CM.inGamut(col);
      for (const s of CM.SPACES) {
        const inp = inputs[s]; if (!inp) continue;
        const row = inp.closest('.lk-trow');
        row.classList.toggle('on', s === space);
        row.classList.toggle('lk-clamped', outside && !wide.includes(s));
        row.title = outside && !wide.includes(s) ? 'Clamped to sRGB: this space cannot hold the exact colour' : '';
        if (why === s && document.activeElement === inp) continue;
        const v = wide.includes(s) ? exact[s] : mapped[s];
        if (s === 'named') { const near = CM.nearestName(shown); inp.value = v; inp.placeholder = v ? '' : `nearest: ${near.name}`; } else inp.value = v;
        inp.setAttribute('aria-invalid', 'false');
      }
      if (why !== 'nums') drawNums();
      const inside = CM.inGamut(col);
      gamut.replaceChildren(h('div.annun.mini.lk-lamps', h('span' + (inside ? '.ok' : '.warn'), inside ? 'In sRGB' : 'Outside sRGB')),
        inside ? h('span.muted.small', 'Every value above is exact.') : h('span.lk-warn', `This colour is outside the sRGB range a screen can show. Apply will clamp it to ${css} (same lightness and hue, less chroma). Lower the chroma to keep it exact.`));
      applyBtn.lastChild.textContent = inside || rainbow ? 'Apply' : 'Clamp and apply';
      contrastBox.replaceChildren(h('div.lk-chead', 'Contrast (WCAG)'), contrastRow('Panel', against), contrastRow('White', { r: 1, g: 1, b: 1, a: 1 }), contrastRow('Black', { r: 0, g: 0, b: 0, a: 1 }));
      rbSwitch && rbSwitch.querySelector('input') && (rbSwitch.querySelector('input').checked = rainbow);
    }

    // Keyboard on the field and strips. Shift moves ten times further.
    field.addEventListener('keydown', (e) => {
      const k = e.shiftKey ? 0.1 : 0.01; const m = { ArrowLeft: [-k, 0], ArrowRight: [k, 0], ArrowUp: [0, k], ArrowDown: [0, -k] }[e.key];
      if (!m) return; e.preventDefault();
      setFromHsv({ h: hsv.h, s: Math.max(0, Math.min(1, hsv.s + m[0])), v: Math.max(0, Math.min(1, hsv.v + m[1])) });
    });
    const stripKeys = (el, get, setv, max, small, big) => el.addEventListener('keydown', (e) => {
      const d = e.key === 'ArrowRight' || e.key === 'ArrowUp' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowDown' ? -1 : 0;
      if (e.key === 'Home') { e.preventDefault(); setv(0); return; }
      if (e.key === 'End') { e.preventDefault(); setv(max); return; }
      if (!d) return; e.preventDefault(); setv(Math.max(0, Math.min(max, get() + d * (e.shiftKey ? big : small))));
    });
    stripKeys(hue, () => hsv.h, (v) => setFromHsv(Object.assign({}, hsv, { h: v })), 360, 1, 15);
    stripKeys(alpha, () => col.a * 100, (v) => setColor(Object.assign({}, col, { a: v / 100 }), null, 'alpha'), 100, 1, 10);
    track(field, (x, y) => setFromHsv({ h: hsv.h, s: x, v: 1 - y }));
    track(hue, (x) => setFromHsv(Object.assign({}, hsv, { h: Math.min(359.9, x * 360) })));
    track(alpha, (x) => setColor(Object.assign({}, col, { a: x }), null, 'alpha'));

    // Animated rainbow choice (accent and glow only).
    let rbSwitch = null;
    const rbBox = o.rainbow ? h('div.lk-rbbox') : null;
    if (rbBox) {
      rbSwitch = window.UI.toggle('Animated rainbow', rainbow, (v) => { rainbow = v; draw(); });
      const sp = Number(prefs().rainbowSpeed) || 3;
      rbBox.append(rbSwitch, h('div.lk-rbspeed', h('span.muted.small', 'Speed'), window.UI.seg([['1', '1'], ['2', '2'], ['3', '3'], ['4', '4'], ['5', '5']], String(sp), (v) => { prefs().rainbowSpeed = Number(v); save(); }, 'Rainbow speed')),
        h('div.muted.small', 'Cycles every hue. With reduced motion it settles on one amber hue.'));
    }

    // Recent and saved colours, filtered by a search bar.
    const listBox = h('div.lk-clist');
    const nameIn = h('input.lk-tin', { type: 'text', placeholder: 'Name for this colour', 'aria-label': 'Name for the saved colour', maxlength: '40' });
    const lq = searchx({ placeholder: 'Search recent and saved colours', label: 'Search recent and saved colours', sample: () => { const c = colors(); return c.recent.concat(c.saved.map((s) => `${s.name} ${s.value}`)); }, onchange: () => drawList(), count: () => { const c = colors(); const all = c.recent.length + c.saved.length; return [shownCount, all]; } });
    let shownCount = 0;
    function chip(value, name, onDelete) {
      const p = CM.parse(value); const hex = p ? CM.toCssHex(CM.toGamut(p.color)) : value;
      return h('span.lk-chipwrap', h('button.lk-chip', { type: 'button', title: name ? `${name}: ${value}` : value, 'aria-label': `Use ${name ? `${name}, ` : ''}${value}`, onclick: () => { if (p) setColor(p.color, p.space === 'named' ? 'named' : p.space); } }, h('i', { style: { background: hex } }), name ? h('span', name) : null),
        onDelete ? h('button.lk-x', { type: 'button', 'aria-label': `Delete saved colour ${name}`, onclick: onDelete }, ic('x', 12)) : null);
    }
    function drawList() {
      const c = colors();
      const rec = c.recent.filter((v) => lq.test(v));
      const sav = c.saved.filter((s) => lq.test(`${s.name} ${s.value}`));
      shownCount = rec.length + sav.length;
      listBox.replaceChildren(h('div.lk-chead', `Recent (${rec.length})`), h('div.lk-chips', rec.length ? rec.map((v) => chip(v)) : h('span.muted.small', c.recent.length ? 'No recent colour matches.' : 'Colours you apply appear here.')),
        h('div.lk-chead', `Saved (${sav.length})`), h('div.lk-chips', sav.length ? sav.map((s) => chip(s.value, s.name, () => { const cc = colors(); cc.saved = cc.saved.filter((x) => !(x.name === s.name && x.value === s.value)); store(K.colors, cc); drawList(); })) : h('span.muted.small', c.saved.length ? 'No saved colour matches.' : 'Name a colour and save it to keep it here.')));
    }
    const saveBtn = h('button.btn.outline.small', { type: 'button', onclick: () => {
      const name = nameIn.value.trim(); if (!name) { nameIn.focus(); toast('Type a name for the colour first.'); return; }
      const c = colors(); const v = CM.toCssHex(CM.toGamut(col));
      c.saved = c.saved.filter((s) => s.name !== name).concat([{ name, value: v }]).slice(-100); store(K.colors, c); nameIn.value = ''; drawList(); toast(`Saved ${name}.`);
    } }, ic('down', 16), 'Save colour');

    function apply() {
      let value;
      if (rainbow) value = 'rainbow';
      else {
        const c = CM.inGamut(col) ? CM.clampRgb(col) : CM.toGamut(col);
        value = CM.toCssHex(c);
        addRecent(value);
      }
      close();
      if (value !== original && o.onchange) o.onchange(value);
    }

    buildRows();
    const head = h('div.lk-head', h('b.grow', `${o.label}`), h('span.lk-active', 'Active space: ', spaceName), h('button.hbtn.lk-close', { type: 'button', 'aria-label': 'Close the colour picker', onclick: () => close() }, ic('x', 16)));
    const panel = h('div.lk-pop.lk-picker', { role: 'dialog', 'aria-modal': 'false', 'aria-label': `${o.label} colour picker` },
      head,
      h('div.lk-pgrid',
        h('div.lk-pleft', field, hue, alpha, h('div.lk-swatches', h('div.lk-swpair', { 'aria-hidden': 'true' }, swOld, swNew), h('span.muted.small', 'Before and after')), nums, rbBox),
        h('div.lk-pright', rowsBox, gamut, contrastBox)),
      h('details.lk-lists', h('summary', 'Recent and saved colours'), lq.el, listBox, h('div.row.tight.lk-saverow', nameIn, saveBtn)),
      h('div.row.end.lk-foot', h('button.btn.text.small', { type: 'button', onclick: () => close() }, 'Cancel'), applyBtn));
    swOld.style.background = original === 'rainbow' ? '' : (CM.parse(original) ? CM.toCssHex(CM.toGamut(CM.parse(original).color)) : '');
    swOld.classList.toggle('lk-rb', original === 'rainbow');
    draggable(panel, head);
    panel.addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); apply(); } });
    const close = floating(panel, o.anchor, () => { if (openPicker === close) openPicker = null; });
    openPicker = close;
    draw(); drawList();
    field.focus();
    return { close, panel };
  }

  // A compact button that shows a colour and opens the picker.
  function colorControl(value, onchange, label, opts) {
    const o = Object.assign({ rainbow: true }, opts || {});
    let cur = value;
    const sw = h('i.lk-ccsw'); const txt = h('span.lk-cctxt');
    const btn = h('button.lk-cc', { type: 'button', 'data-fk': o.fk || `cc-${label}`, onclick: () => colorPicker({ value: cur, label: label || 'Colour', anchor: btn, rainbow: o.rainbow, against: o.against, onchange: (v) => { cur = v; draw(); onchange(v); } }) }, sw, txt, ic('eye', 14));
    function draw() {
      const p = cur === 'rainbow' ? null : CM.parse(cur);
      sw.classList.toggle('lk-rb', cur === 'rainbow');
      sw.style.background = p ? CM.toCssHex(CM.toGamut(p.color)) : '';
      txt.textContent = cur === 'rainbow' ? 'Rainbow' : cur || 'Default';
      btn.setAttribute('aria-label', `${label || 'Colour'}: ${cur === 'rainbow' ? 'animated rainbow' : cur || 'default'}. Open the colour picker`);
    }
    draw();
    return btn;
  }

  // ---------- Global look: rainbow, custom accents, seed colour, font ----------
  const RB_SPEED = [0, 24, 14, 9, 5, 2.5];
  const RB = 'hsl(var(--look-rbh) 100% 58%)';
  const mine = new Set();
  function setVar(k, v) { const r = document.documentElement.style; mine.add(k); if (r.getPropertyValue(k) !== v) r.setProperty(k, v); }
  function dropVar(k) { if (!mine.has(k)) return; mine.delete(k); document.documentElement.style.removeProperty(k); }
  const isHex6 = (v) => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v);
  const withAlpha = (c, a) => CM.toHex8(Object.assign({}, CM.toGamut(c), { a: a * (c.a == null ? 1 : c.a) }));
  function applyLook() {
    if (!window.App || !App().S) return;
    const p = prefs(); const root = document.documentElement;
    const rb = p.accent === 'rainbow' || p.glow === 'rainbow';
    if (root.classList.contains('look-rainbow') !== rb) root.classList.toggle('look-rainbow', rb);
    const sp = Math.max(1, Math.min(5, Number(p.rainbowSpeed) || 3));
    if (rb) setVar('--look-rb-dur', `${RB_SPEED[sp]}s`); else dropVar('--look-rb-dur');
    // app.js already handles a six-digit accent; everything else is finished here.
    let accent = null;
    const ACC = ['--acc', '--glow', '--acc-c'];
    if (!p.accent || isHex6(p.accent)) for (const k of ACC) { if (isHex6(p.accent)) mine.delete(k); else dropVar(k); }
    if (p.accent === 'rainbow') { setVar('--acc', RB); setVar('--glow', 'hsl(var(--look-rbh) 100% 58% / .53)'); setVar('--acc-c', 'hsl(var(--look-rbh) 100% 58% / .22)'); }
    else if (p.accent && !isHex6(p.accent)) {
      const c = CM.parse(p.accent);
      if (c) { accent = c.color; setVar('--acc', CM.toCssHex(CM.toGamut(c.color))); setVar('--glow', withAlpha(c.color, 0.53)); setVar('--acc-c', withAlpha(c.color, 0.22)); }
    } else if (p.accent) accent = CM.parse(p.accent).color;
    if (p.glow === 'rainbow') setVar('--tox', 'hsl(calc(var(--look-rbh) + 150) 100% 60%)');
    else if (mine.has('--tox')) { if (p.glow) { mine.delete('--tox'); root.style.setProperty('--tox', p.glow); } else dropVar('--tox'); }
    // Readable text on the accent: keep the theme's choice unless it is too faint.
    const seed = p.lookSeed ? CM.seedPalette(p.lookSeed) : null;
    const seeded = seed && p.accent && seed.accent.toLowerCase() === String(p.accent).toLowerCase();
    const light = root.classList.contains('light');
    if (seeded) { setVar('--on-acc', seed.onAccent); if (light) dropVar('--on-acc-c'); else setVar('--on-acc-c', seed.onAccentContainer); }
    else if (accent) {
      dropVar('--on-acc-c');
      // The theme's own text-on-accent colours (app.css): dark text in the dark theme, white in the light one.
      const themeOn = CM.parse(light ? '#FFFFFF' : '#1A1200').color;
      if (CM.contrast(themeOn, CM.toGamut(Object.assign({}, accent, { a: 1 }))) < 3) setVar('--on-acc', CM.onColor(CM.toHex(accent))); else dropVar('--on-acc');
    } else { dropVar('--on-acc'); dropVar('--on-acc-c'); }
    // Font and base size.
    let g = document.getElementById('look-global');
    if (!g) { g = h('style#look-global'); document.head.append(g); }
    const font = FONTS.some(([v]) => v === p.lookFont) ? p.lookFont : '';
    const size = Number(p.lookFontSize) >= 12 && Number(p.lookFontSize) <= 22 ? Number(p.lookFontSize) : 0;
    const css = `${font ? `:root{font-family:${font}}` : ''}${size ? `body{font-size:${size}px}` : ''}`;
    if (g.textContent !== css) g.textContent = css;
  }
  const FONTS = [
    ['', 'App default (Roboto, Inter, system)'],
    ['system-ui, -apple-system, "Segoe UI", Roboto, sans-serif', 'System interface'],
    ['"Segoe UI", Tahoma, Geneva, Verdana, sans-serif', 'Segoe UI'],
    ['Inter, Roboto, "Helvetica Neue", Arial, sans-serif', 'Inter'],
    ['"Helvetica Neue", Helvetica, Arial, sans-serif', 'Helvetica and Arial'],
    ['Verdana, Geneva, sans-serif', 'Verdana (wide and very legible)'],
    ['"Atkinson Hyperlegible", Verdana, sans-serif', 'Atkinson Hyperlegible (if installed)'],
    ['Georgia, "Times New Roman", serif', 'Georgia (serif)'],
    ['"Palatino Linotype", Palatino, "Book Antiqua", serif', 'Palatino (serif)'],
    ['"JetBrains Mono", "Cascadia Mono", ui-monospace, Menlo, Consolas, monospace', 'Monospace (control-room readouts)'],
    ['"Trebuchet MS", "Lucida Grande", sans-serif', 'Trebuchet'],
    ['"Comic Sans MS", "Comic Neue", cursive', 'Comic (casual)'],
  ];
  // app.js applies preferences on every save; finish the parts it cannot handle right after.
  // takeRecords() drops the records our own changes just queued, so this never loops.
  const lookMo = new MutationObserver(() => { applyLook(); lookMo.takeRecords(); });
  lookMo.observe(document.documentElement, { attributes: true, attributeFilter: ['style', 'class'] });

  // ---------- Element overrides ----------
  function loadOverrides() {
    const raw = load(K.overrides, {});
    const good = {};
    for (const [sel, e] of Object.entries(raw && typeof raw === 'object' ? raw : {})) {
      if (LC.checkSelector(sel) && !LC.validateEntry(e).length) good[sel] = e;
      else console.warn('Appearance override skipped because it is not valid:', sel);
    }
    return good;
  }
  let OV = loadOverrides();
  const undo = LC.undoStack(100);
  function applyOverrides(skip) {
    let s = document.getElementById('look-overrides');
    if (!s) { s = h('style#look-overrides'); document.head.append(s); }
    const src = skip ? Object.fromEntries(Object.entries(OV).map(([k, e]) => [k, k === skip ? Object.assign({}, e, { anim: undefined }) : e])) : OV;
    s.textContent = LC.overridesToCss(src);
  }
  function tidy(key) {
    const e = OV[key]; if (!e) return;
    for (const s of Object.keys(e.states || {})) if (!Object.keys(e.states[s]).length) delete e.states[s];
    if (!Object.keys(e.states || {}).length && (!e.anim || e.anim.name === 'none')) delete OV[key];
  }
  const countProps = (e) => (e ? Object.values(e.states || {}).reduce((n, s) => n + Object.keys(s).length, 0) + (e.anim && e.anim.name !== 'none' ? 1 : 0) : 0);
  function persist(kind, target, text) { if (!store(K.overrides, OV)) return false; record(kind, target, text); return true; }
  function replaceAll(next, target, text) { undo.push(OV); OV = next; applyOverrides(); persist('element', target, text); }

  // ---------- The appearance editor ----------
  let ed = null;
  const ring = h('div.lk-ring', { 'aria-hidden': 'true' });
  function ringLoop() {
    if (!ed) { ring.remove(); return; }
    let el = ed.target;
    if (!el || !el.isConnected) { try { el = document.querySelector(ed.key); } catch { el = null; } if (el) ed.target = el; }
    if (el && el.isConnected) {
      const r = el.getBoundingClientRect();
      Object.assign(ring.style, { display: 'block', left: `${r.left - 4}px`, top: `${r.top - 4}px`, width: `${r.width + 8}px`, height: `${r.height + 8}px` });
    } else ring.style.display = 'none';
    requestAnimationFrame(ringLoop);
  }
  const describe = (el) => { const txt = (el.getAttribute('aria-label') || el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 32); return `${el.tagName.toLowerCase()}${txt ? `: ${txt}` : ''}`; };
  const pickable = (el) => { let n = el; if (n && n.closest && n.closest('svg')) n = n.closest('svg').parentElement; return n && n.closest && n.closest('#app') ? n : null; };
  const clip = () => load(K.clip, null);

  const SHADOWS = { none: null, soft: [0, 4, 14, 0, '#00000066', false], lifted: [0, 12, 30, -4, '#000000AA', false], glow: [0, 0, 22, 2, '#FFB30099', false], inset: [0, 2, 8, 0, '#00000099', true] };
  function parseShadow(v) {
    const m = /^(inset )?(-?\d+)px (-?\d+)px (\d+)px (-?\d+)px (.+)$/.exec(v || '');
    return m ? { inset: !!m[1], x: +m[2], y: +m[3], blur: +m[4], spread: +m[5], color: m[6] } : null;
  }
  const shadowCss = (s) => `${s.inset ? 'inset ' : ''}${s.x}px ${s.y}px ${s.blur}px ${s.spread}px ${s.color}`;

  function openEditor(target) {
    const el = pickable(target) || document.querySelector('header.top') || document.getElementById('app');
    if (!el) return;
    if (ed) { ed.target = el; ed.key = LC.elementKey(el); ed.base = null; ed.placed = false; ed.render(); return; }
    ed = { target: el, key: LC.elementKey(el), state: 'normal', tab: 'text', base: null };
    const title = h('div.lk-ttl');
    const body = h('div.lk-body');
    const head = h('div.lk-head', h('span.lk-grip', { 'aria-hidden': 'true' }, '⠿'), title, h('button.hbtn.lk-close', { type: 'button', 'aria-label': 'Close the appearance editor', onclick: () => close() }, ic('x', 16)));
    const panel = h('div.lk-pop.lk-editor', { role: 'dialog', 'aria-modal': 'false', 'aria-label': 'Edit appearance' }, head, body);
    draggable(panel, head);
    panel.addEventListener('keydown', (e) => {
      const k = e.key.toLowerCase();
      if ((e.ctrlKey || e.metaKey) && k === 'z' && !e.shiftKey && !e.target.matches('input[type=text], input[type=number]')) { e.preventDefault(); doUndo(); }
      if ((e.ctrlKey || e.metaKey) && (k === 'y' || (k === 'z' && e.shiftKey)) && !e.target.matches('input[type=text], input[type=number]')) { e.preventDefault(); doRedo(); }
    });
    const close = floating(panel, el, () => { ed = null; ring.remove(); });
    ed.close = close;
    document.body.append(ring);
    requestAnimationFrame(ringLoop);

    const entry = () => OV[ed.key];
    const val = (prop, state) => { const e = entry(); return e && e.states && e.states[state || ed.state] ? e.states[state || ed.state][prop] : undefined; };
    const computed = (prop) => (ed.target && ed.target.isConnected ? getComputedStyle(ed.target).getPropertyValue(prop) : '');
    // Live edits change the page at once; the undo snapshot is taken before the first one.
    function setProp(prop, value, commit) {
      if (!ed.base) ed.base = clone(OV);
      const e = OV[ed.key] || (OV[ed.key] = { states: {} });
      e.states = e.states || {};
      const st = e.states[ed.state] || (e.states[ed.state] = {});
      if (value == null || value === '') delete st[prop]; else st[prop] = value;
      tidy(ed.key); applyOverrides();
      if (commit) commitNow(`${LC.STATE_LABELS[ed.state]} ${prop} ${value == null || value === '' ? 'reset' : `set to ${value}`}`);
    }
    function setAnim(patch, commit) {
      if (!ed.base) ed.base = clone(OV);
      const e = OV[ed.key] || (OV[ed.key] = { states: {} });
      e.anim = Object.assign({ name: 'none', duration: 500, delay: 0, easing: 'ease-out', iterations: 1 }, e.anim || {}, patch);
      tidy(ed.key); applyOverrides();
      if (commit) commitNow(`Animation ${e.anim ? `${e.anim.name}, ${e.anim.duration} ms` : 'reset'}`);
    }
    function commitNow(text) { if (ed.base) { undo.push(ed.base); ed.base = null; } persist('element', ed.key, text); marks(); }
    function doUndo() { const prev = undo.undo(OV); if (!prev) { toast('Nothing to undo.'); return; } OV = prev; applyOverrides(); persist('element', ed.key, 'Undo'); render(); }
    function doRedo() { const next = undo.redo(OV); if (!next) { toast('Nothing to redo.'); return; } OV = next; applyOverrides(); persist('element', ed.key, 'Redo'); render(); }
    function resetElement() { if (!entry()) return; undo.push(OV); delete OV[ed.key]; applyOverrides(); persist('element', ed.key, 'Reset this element'); render(); }
    function resetAll() {
      if (!Object.keys(OV).length) { toast('There are no element edits to reset.'); return; }
      if (!window.confirm(`Reset every edited element (${Object.keys(OV).length})? You can undo this while the editor is open.`)) return;
      replaceAll({}, '(all)', 'Reset every element'); render();
    }
    function copyStyle() { const e = entry(); if (!e) { toast('This element has no edited style to copy.'); return; } store(K.clip, clone(e)); toast('Style copied. Open another element and choose Paste style.'); render(); }
    function pasteStyle() {
      const c = clip(); if (!c || LC.validateEntry(c).length) { toast('There is no copied style to paste.'); return; }
      undo.push(OV); OV[ed.key] = clone(c); applyOverrides(); persist('element', ed.key, 'Pasted a copied style'); render();
    }
    function marks() {
      for (const b of body.querySelectorAll('[data-prop]')) {
        const has = val(b.dataset.prop) != null;
        b.disabled = !has; b.closest('.lk-prow').classList.toggle('edited', has);
      }
      const n = countProps(entry());
      const c = panel.querySelector('.lk-count'); if (c) c.textContent = n ? `${n} edited` : 'Not edited';
    }

    // Property row: label, control, reset button. data-prop lets marks() refresh it.
    const prow = (label, prop, control) => h('div.lk-prow' + (val(prop) != null ? '.edited' : ''), h('span.lk-plbl', label, h('i.lk-dot', { 'aria-hidden': 'true' })), h('div.lk-pctl', control),
      h('button.lk-x', { type: 'button', 'data-prop': prop, 'aria-label': `Reset ${label}`, title: `Reset ${label}`, disabled: val(prop) == null, onclick: () => { setProp(prop, null, true); render(); } }, ic('reset', 14)));
    const pxNum = (prop, fallback) => { const v = val(prop) != null ? val(prop) : computed(prop); const n = parseFloat(v); return Number.isFinite(n) ? n : fallback; };
    const range = (label, prop, min, max, step, unit, fallback) => prow(label, prop, slider(label, min, max, step, pxNum(prop, fallback), (v) => `${v}${unit}`, (v) => setProp(prop, `${v}${unit}`), (v) => setProp(prop, `${v}${unit}`, true), `p-${prop}`));
    const colorRow = (label, prop) => {
      const v = val(prop) || (() => { const c = CM.parse(computed(prop)); return c ? CM.toCssHex(c.color) : '#FFFFFF'; })();
      return prow(label, prop, colorControl(v, (nv) => { setProp(prop, nv, true); render(); }, `${label} (${LC.STATE_LABELS[ed.state]})`, { rainbow: false, fk: `c-${prop}`, against: prop === 'color' ? backdrop(ed.target) : undefined }));
    };

    function textTab() {
      const fam = val('font-family') || '';
      return [
        prow('Font family', 'font-family', window.UI.pick(FONTS.map(([v, l]) => [v, l]), FONTS.some(([v]) => v === fam) ? fam : '', (v) => setProp('font-family', v || null, true), 'Font family')),
        range('Size', 'font-size', 8, 96, 1, 'px', 16),
        prow('Weight', 'font-weight', slider('Weight', 100, 900, 100, pxNum('font-weight', 400), (v) => String(v), (v) => setProp('font-weight', String(v)), (v) => setProp('font-weight', String(v), true), 'p-weight')),
        prow('Italic', 'font-style', window.UI.toggle('', val('font-style') === 'italic', (v) => setProp('font-style', v ? 'italic' : 'normal', true))),
        range('Letter spacing', 'letter-spacing', -3, 12, 0.5, 'px', 0),
        prow('Line height', 'line-height', slider('Line height', 0.8, 3, 0.05, Number(val('line-height')) || 1.4, (v) => v.toFixed(2), (v) => setProp('line-height', String(CM.round(v, 2))), (v) => setProp('line-height', String(CM.round(v, 2)), true), 'p-lh')),
        prow('Transform', 'text-transform', window.UI.seg([['none', 'Aa'], ['uppercase', 'AA'], ['lowercase', 'aa'], ['capitalize', 'Ab Cd']], val('text-transform') || 'none', (v) => setProp('text-transform', v, true), 'Text transform')),
        colorRow('Colour', 'color'),
      ];
    }
    function boxTab() {
      const sh = parseShadow(val('box-shadow')) || { inset: false, x: 0, y: 6, blur: 18, spread: 0, color: '#00000088' };
      const setSh = (patch, commit) => setProp('box-shadow', shadowCss(Object.assign(sh, patch)), commit);
      const preset = val('box-shadow') ? (Object.entries(SHADOWS).find(([, s]) => s && shadowCss({ x: s[0], y: s[1], blur: s[2], spread: s[3], color: s[4], inset: s[5] }) === val('box-shadow')) || ['custom'])[0] : 'none';
      return [
        colorRow('Background', 'background-color'),
        colorRow('Border colour', 'border-color'),
        range('Border width', 'border-width', 0, 12, 1, 'px', 0),
        prow('Border style', 'border-style', window.UI.pick(['none', 'solid', 'dashed', 'dotted', 'double', 'groove', 'ridge', 'inset', 'outset'], val('border-style') || computed('border-top-style') || 'none', (v) => setProp('border-style', v, true), 'Border style')),
        range('Corner radius', 'border-radius', 0, 60, 1, 'px', 0),
        prow('Padding', 'padding', slider('Padding', 0, 60, 1, parseFloat(val('padding') || computed('padding-top')) || 0, (v) => `${v}px`, (v) => setProp('padding', `${v}px`), (v) => setProp('padding', `${v}px`, true), 'p-padding')),
        prow('Shadow', 'box-shadow', h('div.stack.lk-shadow',
          window.UI.seg([['none', 'None'], ['soft', 'Soft'], ['lifted', 'Lifted'], ['glow', 'Glow'], ['inset', 'Inset']].concat(preset === 'custom' ? [['custom', 'Custom']] : []), preset, (v) => {
            const s = SHADOWS[v]; if (v === 'custom') return;
            setProp('box-shadow', s ? shadowCss({ x: s[0], y: s[1], blur: s[2], spread: s[3], color: s[4], inset: s[5] }) : 'none', true); render();
          }, 'Shadow preset'),
          slider('Shadow offset down', -20, 40, 1, sh.y, (v) => `${v}px down`, (v) => setSh({ y: v }), (v) => setSh({ y: v }, true), 'sh-y'),
          slider('Shadow blur', 0, 80, 1, sh.blur, (v) => `${v}px blur`, (v) => setSh({ blur: v }), (v) => setSh({ blur: v }, true), 'sh-b'),
          slider('Shadow spread', -20, 40, 1, sh.spread, (v) => `${v}px spread`, (v) => setSh({ spread: v }), (v) => setSh({ spread: v }, true), 'sh-s'),
          h('div.row.tight', { style: { gap: '8px', alignItems: 'center' } }, h('span.muted.small', 'Shadow colour'), colorControl(sh.color, (nv) => { setSh({ color: nv }, true); render(); }, 'Shadow colour', { rainbow: false, fk: 'sh-c' })))),
      ];
    }
    function statesTab() {
      const e = entry() || { states: {} };
      return [h('p.muted.small', 'Choose which state the Text and Box tabs edit. Hover and Pressed follow the mouse, Keyboard focus shows when you Tab to the element, Disabled applies to switched-off controls.'),
        h('div.lk-states', { role: 'radiogroup', 'aria-label': 'State to edit' }, ...LC.STATES.map((s) => {
          const n = Object.keys((e.states || {})[s] || {}).length;
          return h('div.lk-srow' + (s === ed.state ? '.on' : ''),
            h('button.chip' + (s === ed.state ? '.on' : ''), { type: 'button', role: 'radio', 'aria-checked': String(s === ed.state), 'data-fk': `st-${s}`, onclick: () => { ed.state = s; render(); } }, LC.STATE_LABELS[s]),
            h('span.muted.small.grow', n ? `${n} edited` : 'Not edited'),
            s !== 'normal' ? h('button.btn.text.small', { type: 'button', disabled: !Object.keys((e.states || {}).normal || {}).length, onclick: () => { undo.push(OV); const x = OV[ed.key]; x.states[s] = Object.assign({}, x.states.normal); applyOverrides(); persist('element', ed.key, `Copied Normal to ${LC.STATE_LABELS[s]}`); render(); } }, 'Copy Normal here') : null,
            h('button.lk-x', { type: 'button', 'aria-label': `Reset ${LC.STATE_LABELS[s]}`, disabled: !n, onclick: () => { undo.push(OV); delete OV[ed.key].states[s]; tidy(ed.key); applyOverrides(); persist('element', ed.key, `Reset ${LC.STATE_LABELS[s]}`); render(); } }, ic('reset', 14)));
        }))];
    }
    function animTab() {
      const a = Object.assign({ name: 'none', duration: 500, delay: 0, easing: 'ease-out', iterations: 1 }, (entry() || {}).anim || {});
      return [
        calm() ? h('div.notice.lk-note', ic('eye', 18), h('span', 'Motion is reduced on this computer, so entrance animations do not play. Your choice is kept for when motion is on.')) : null,
        h('div.lk-prow' + (a.name !== 'none' ? '.edited' : ''), h('span.lk-plbl', 'Entrance'), h('div.lk-pctl', window.UI.seg(LC.ANIMS.map((n) => [n, n[0].toUpperCase() + n.slice(1)]), a.name, (v) => { setAnim({ name: v }, true); render(); }, 'Entrance animation')),
          h('button.lk-x', { type: 'button', 'aria-label': 'Reset the animation', disabled: a.name === 'none', onclick: () => { setAnim({ name: 'none' }, true); render(); } }, ic('reset', 14))),
        h('div.lk-prow', h('span.lk-plbl', 'Duration'), h('div.lk-pctl', slider('Animation duration', 100, 4000, 50, a.duration, (v) => `${v} ms`, (v) => setAnim({ duration: v }), (v) => setAnim({ duration: v }, true), 'a-dur')), h('span')),
        h('div.lk-prow', h('span.lk-plbl', 'Delay'), h('div.lk-pctl', slider('Animation delay', 0, 4000, 50, a.delay, (v) => `${v} ms`, (v) => setAnim({ delay: v }), (v) => setAnim({ delay: v }, true), 'a-delay')), h('span')),
        h('div.lk-prow', h('span.lk-plbl', 'Easing'), h('div.lk-pctl', window.UI.pick(LC.EASINGS.map((x) => [x, x.startsWith('cubic') ? 'Springy' : x]), a.easing, (v) => setAnim({ easing: v }, true), 'Animation easing')), h('span')),
        h('div.lk-prow', h('span.lk-plbl', 'Repeat'), h('div.lk-pctl', window.UI.dial([['1', '1'], ['2', '2'], ['3', '3'], ['5', '5'], ['infinite', '∞']], String(a.iterations), (v) => setAnim({ iterations: v === 'infinite' ? 'infinite' : Number(v) }, true), 'Animation repeat count')), h('span')),
        h('div.row.tight', h('button.btn.outline.small', { type: 'button', disabled: a.name === 'none' || calm(), onclick: () => { applyOverrides(ed.key); if (ed.target) void ed.target.offsetWidth; applyOverrides(); } }, ic('play', 16), 'Play now')),
      ];
    }

    // Presets, history, import and export.
    function presetsBox() {
      const presets = load(K.presets, {});
      const names = Object.keys(presets).sort();
      const list = h('div.lk-plist');
      const pq = searchx({ placeholder: 'Search presets', label: 'Search presets', sample: () => names, onchange: () => drawP(), count: () => [names.filter((n) => pq.test(n)).length, names.length] });
      function drawP() {
        const vis = names.filter((n) => pq.test(n));
        list.replaceChildren(...(vis.length ? vis.map((n) => h('div.lk-prow', h('span.lk-plbl', n), h('span.muted.small', `${countProps(presets[n])} settings`),
          h('div.row.tight', h('button.btn.text.small', { type: 'button', onclick: () => { if (LC.validateEntry(presets[n]).length) { toast('That preset is damaged and was not applied.'); return; } undo.push(OV); OV[ed.key] = clone(presets[n]); applyOverrides(); persist('preset', ed.key, `Applied preset ${n}`); render(); } }, 'Apply'),
            h('button.lk-x', { type: 'button', 'aria-label': `Delete preset ${n}`, onclick: () => { const p = load(K.presets, {}); delete p[n]; store(K.presets, p); record('preset', n, `Deleted preset ${n}`); render(); } }, ic('x', 14))))) : [h('span.muted.small', names.length ? 'No preset matches.' : 'No presets yet. Edit an element, name the style and save it.')]));
      }
      drawP();
      const nm = h('input.lk-tin', { type: 'text', maxlength: '40', placeholder: 'Preset name', 'aria-label': 'Preset name' });
      return h('details.lk-sub', h('summary', `Presets (${names.length})`), pq.el, list,
        h('div.row.tight', nm, h('button.btn.outline.small', { type: 'button', onclick: () => {
          const n = nm.value.trim(); const e = entry();
          if (!n) { nm.focus(); toast('Type a name for the preset first.'); return; }
          if (!e) { toast('This element has no edited style to save.'); return; }
          const p = load(K.presets, {}); p[n] = clone(e); if (store(K.presets, p)) { record('preset', n, `Saved preset ${n}`); toast(`Saved preset ${n}.`); render(); }
        } }, ic('down', 16), 'Save as preset')));
    }
    function moreBox() {
      return h('details.lk-sub', h('summary', 'History, import and export'),
        h('div.row.tight.lk-wrap', h('button.btn.outline.small', { type: 'button', onclick: () => openHistory(panel) }, ic('clock', 16), 'Change history'),
          h('button.btn.outline.small', { type: 'button', onclick: exportOverrides }, ic('down', 16), 'Export all'),
          h('button.btn.outline.small', { type: 'button', onclick: () => importOverrides(() => render()) }, ic('doc', 16), 'Import'),
          h('button.btn.danger.small', { type: 'button', onclick: resetAll }, ic('reset', 16), 'Reset every element')));
    }

    function render() {
      const focusables = () => [...body.querySelectorAll('button:not([disabled]), input, select, [tabindex="0"]')];
      const inside = document.activeElement && body.contains(document.activeElement);
      const fk = inside ? document.activeElement.getAttribute('data-fk') : null;
      const fi = inside ? focusables().indexOf(document.activeElement) : -1;
      title.replaceChildren(h('b', 'Edit appearance'), h('span.lk-what', describe(ed.target)), h('code.lk-key', { title: 'Element key' }, ed.key));
      const tabs = [['text', 'Text'], ['box', 'Box'], ['states', 'States'], ['anim', 'Animation']];
      const c = clip();
      body.replaceChildren(
        h('div.row.tight.lk-tools',
          h('button.hbtn', { type: 'button', title: 'Undo (Ctrl+Z)', 'aria-label': 'Undo', disabled: !undo.canUndo(), onclick: doUndo, 'data-fk': 'undo' }, ic('reset', 16)),
          h('button.hbtn.lk-redo', { type: 'button', title: 'Redo (Ctrl+Y)', 'aria-label': 'Redo', disabled: !undo.canRedo(), onclick: doRedo, 'data-fk': 'redo' }, ic('reset', 16)),
          h('button.btn.text.small', { type: 'button', onclick: copyStyle, 'data-fk': 'copy' }, 'Copy style'),
          h('button.btn.text.small', { type: 'button', onclick: pasteStyle, disabled: !c, 'data-fk': 'paste' }, 'Paste style'),
          h('button.btn.text.small', { type: 'button', 'data-fk': 'parent', disabled: !(ed.target && ed.target.parentElement && ed.target.parentElement.closest('#app')), onclick: () => { const p = ed.target.parentElement; if (p && p.closest('#app')) openEditor(p); } }, 'Select parent'),
          h('span.grow'), h('span.pill.lk-count', ''), h('button.btn.text.small', { type: 'button', onclick: resetElement, disabled: !entry(), 'data-fk': 'reset-el' }, ic('reset', 14), 'Reset element')),
        h('div.row.tight.lk-staterow', h('span.muted.small', 'Editing state'), window.UI.seg(LC.STATES.map((s) => [s, LC.STATE_LABELS[s]]), ed.state, (v) => { ed.state = v; render(); }, 'State to edit')),
        h('div.lk-tabs', { role: 'tablist', 'aria-label': 'Appearance editor sections' }, ...tabs.map(([id, label]) => h('button.lk-tab' + (id === ed.tab ? '.on' : ''), { type: 'button', role: 'tab', 'aria-selected': String(id === ed.tab), 'data-fk': `tab-${id}`, tabindex: id === ed.tab ? '0' : '-1',
          onclick: () => { ed.tab = id; render(); },
          onkeydown: (e) => { const i = tabs.findIndex((x) => x[0] === id); const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0; if (!d) return; e.preventDefault(); ed.tab = tabs[(i + d + tabs.length) % tabs.length][0]; render(); body.querySelector('.lk-tab.on').focus(); } }, label))),
        h('div.lk-tabpanel', { role: 'tabpanel' }, ...(ed.tab === 'text' ? textTab() : ed.tab === 'box' ? boxTab() : ed.tab === 'states' ? statesTab() : animTab())),
        presetsBox(), moreBox(),
        h('div.muted.small.lk-hint', 'Ctrl+Z undo, Ctrl+Y redo, Esc closes. Edits are saved on this computer only.'));
      marks();
      const f = fk ? body.querySelector(`[data-fk="${CSS.escape(fk)}"]`) : null;
      if (f) f.focus(); else if (fi >= 0) { const all = focusables(); if (all.length) all[Math.min(fi, all.length - 1)].focus(); }
      if (!ed.placed) { place(panel, ed.target); ed.placed = true; }
    }
    ed.render = render;
    render();
    const first = body.querySelector('.lk-tab.on'); if (first) first.focus();
  }

  function exportOverrides() {
    download(`material-aws-nuke-appearance-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(LC.makeExport(OV), null, 2));
    record('export', '(all)', `Exported ${Object.keys(OV).length} element overrides`);
    toast(`Exported ${Object.keys(OV).length} element overrides.`);
  }
  function importOverrides(after) {
    const f = h('input', { type: 'file', accept: 'application/json,.json', style: { display: 'none' } });
    f.onchange = async () => {
      try {
        const file = f.files[0]; if (!file) return;
        if (file.size > 2 * 1024 * 1024) throw new Error('The file is larger than 2 MB, so it is not an appearance export.');
        let d; try { d = JSON.parse(await file.text()); } catch { throw new Error('The file is not valid JSON.'); }
        const v = LC.validateExport(d);
        if (!v.ok) throw new Error(`Nothing was changed. ${v.errors.slice(0, 3).join(' ')}${v.errors.length > 3 ? ` (and ${v.errors.length - 3} more)` : ''}`);
        const n = Object.keys(v.overrides).length;
        if (!window.confirm(`Replace your ${Object.keys(OV).length} element overrides with the ${n} in this file?`)) return;
        const before = OV;
        undo.push(OV); OV = v.overrides; applyOverrides();
        if (!store(K.overrides, OV)) { OV = before; applyOverrides(); return; }
        record('import', '(all)', `Imported ${n} element overrides`);
        toast(`Imported ${n} element overrides.`);
        if (after) after();
      } catch (e) { toast(e.message || 'That file could not be read.'); } finally { f.remove(); }
    };
    document.body.append(f); f.click();
  }

  // Change history viewer with its own search bar.
  function openHistory(anchor) {
    const list = h('div.lk-hist', { role: 'list' });
    const all = load(K.history, []).slice().reverse();
    const q = searchx({ placeholder: 'Search the change history', label: 'Search the change history', sample: () => all.map((x) => x.text), onchange: () => draw(), count: () => [all.filter(m).length, all.length] });
    const m = (x) => q.test(`${x.kind} ${x.target} ${x.text} ${window.UI.time(x.at)}`);
    function draw() { const vis = all.filter(m); list.replaceChildren(...(vis.length ? vis.map((x) => h('div.lk-hrow', { role: 'listitem' }, h('span.mono.small', window.UI.time(x.at)), h('span.pill', x.kind), h('span.grow', x.text), h('code.lk-key', x.target))) : [h('span.muted.small', all.length ? 'No change matches.' : 'No changes yet.')])); }
    draw();
    const head = h('div.lk-head', h('b.grow', `Change history (${all.length}, newest first)`), h('button.hbtn.lk-close', { type: 'button', 'aria-label': 'Close the change history', onclick: () => close() }, ic('x', 16)));
    const panel = h('div.lk-pop.lk-histpanel', { role: 'dialog', 'aria-modal': 'false', 'aria-label': 'Appearance change history' }, head, h('p.muted.small', 'Kept on this computer only. The newest 200 changes are kept.'), q.el, list);
    draggable(panel, head);
    const close = floating(panel, anchor);
    q.focus();
  }

  // Ctrl+Shift+E edits the focused element.
  document.addEventListener('keydown', (e) => {
    if (!(e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 'e')) return;
    const a = document.activeElement;
    if (a && a.closest && a.closest('#app')) { e.preventDefault(); openEditor(a); }
    else if (!a || a === document.body) { e.preventDefault(); toast('Tab to an element first, then press Ctrl+Shift+E to edit its appearance.'); }
  });

  function contextItems(target) {
    const el = pickable(target);
    if (!el) return [];
    const has = !!OV[LC.elementKey(el)];
    return [
      { icon: 'eye', label: 'Edit appearance…', keys: 'Ctrl+Shift+E', run: () => openEditor(el) },
      { icon: 'doc', label: 'Copy style', disabled: !has, run: () => { store(K.clip, clone(OV[LC.elementKey(el)])); toast('Style copied.'); } },
      { icon: 'doc', label: 'Paste style', disabled: !clip(), run: () => { const c = clip(); if (!c || LC.validateEntry(c).length) return; const k = LC.elementKey(el); undo.push(OV); OV[k] = clone(c); applyOverrides(); persist('element', k, 'Pasted a copied style'); toast('Style pasted.'); } },
      { sep: true },
    ];
  }

  // ---------- Logos ----------
  const trefoil = () => {
    const sector = (a0, a1, r1, r2) => { const p = (r, a) => `${(32 + r * Math.cos((a * Math.PI) / 180)).toFixed(2)} ${(32 + r * Math.sin((a * Math.PI) / 180)).toFixed(2)}`; return `M${p(r1, a0)}L${p(r2, a0)}A${r2} ${r2} 0 0 1 ${p(r2, a1)}L${p(r1, a1)}A${r1} ${r1} 0 0 0 ${p(r1, a0)}Z`; };
    return `<circle cx="32" cy="32" r="5"/>${[-90, 30, 150].map((c) => `<path d="${sector(c - 30, c + 30, 9, 25)}"/>`).join('')}`;
  };
  const LOGOS = [
    { id: 'shipped', name: 'Shipped bolt', keys: 'lightning default original', body: '<path d="M35 8L14 37h14l-3 19 22-29H33z"/>' },
    { id: 'reactor', name: 'Reactor core', keys: 'core rods ring nuclear', body: '<circle cx="32" cy="32" r="22" fill="none" stroke="currentColor" stroke-width="4"/><circle cx="32" cy="32" r="14" fill="none" stroke="currentColor" stroke-width="2" stroke-dasharray="4 3"/><circle cx="32" cy="32" r="7"/><path d="M32 6v10M32 48v10M6 32h10M48 32h10" stroke="currentColor" stroke-width="4" stroke-linecap="round"/>' },
    { id: 'trefoil', name: 'Radiation trefoil', keys: 'radiation hazard warning', body: trefoil() },
    { id: 'cloud', name: 'Mushroom cloud', keys: 'explosion blast boom', body: '<path d="M18 31c-7 0-9-10-2-13 0-8 10-11 15-6 4-6 15-4 16 2 8 0 10 10 3 13-1 3-5 4-8 4H22c-1 0-3 0-4 0z"/><path d="M28 35h8l3 13H25z"/><path d="M10 57c4-6 12-9 22-9s18 3 22 9z"/>' },
    { id: 'key', name: 'Control key', keys: 'launch key turn', body: '<circle cx="21" cy="32" r="11" fill="none" stroke="currentColor" stroke-width="5"/><circle cx="21" cy="32" r="3"/><path d="M32 32h24M46 32v9M54 32v6" fill="none" stroke="currentColor" stroke-width="5" stroke-linecap="round"/>' },
    { id: 'broom', name: 'Broom', keys: 'clean sweep tidy', body: '<path d="M50 8L32 33" fill="none" stroke="currentColor" stroke-width="5" stroke-linecap="round"/><path d="M26 29l14 10-5 17c-9-1-20-7-23-14z"/><path d="M17 47l7-4M22 53l7-5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" opacity=".55"/>' },
    { id: 'button', name: 'Big red button', keys: 'launch press stop emergency', body: '<circle cx="32" cy="34" r="22" fill="none" stroke="currentColor" stroke-width="4"/><ellipse cx="32" cy="32" rx="14" ry="12"/><path d="M12 54h40" stroke="currentColor" stroke-width="4" stroke-linecap="round"/>' },
    { id: 'atom', name: 'Atom', keys: 'orbit electron science', body: '<g fill="none" stroke="currentColor" stroke-width="3.5"><ellipse cx="32" cy="32" rx="25" ry="9"/><ellipse cx="32" cy="32" rx="25" ry="9" transform="rotate(60 32 32)"/><ellipse cx="32" cy="32" rx="25" ry="9" transform="rotate(-60 32 32)"/></g><circle cx="32" cy="32" r="5"/>' },
  ];
  const logoSvg = (l, size) => `<svg viewBox="0 0 64 64" width="${size || 22}" height="${size || 22}" fill="currentColor" aria-hidden="true">${l.body}</svg>`;
  const logoDataUrl = (l, fg, bg) => `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="16" fill="${bg || '#FFB300'}"/><g fill="${fg || '#1A1200'}" color="${fg || '#1A1200'}">${l.body}</g></svg>`)}`;
  const logoState = () => { const s = load(K.logo, null); if (!s) return null; if (s.kind === 'preset' && LOGOS.some((l) => l.id === s.id)) return s; if (s.kind === 'custom' && s.variants && LC.LOGO_SIZES.every((n) => typeof s.variants[n] === 'string' && s.variants[n].startsWith('data:image/png;base64,'))) return s; return null; };

  function logoNode(state, size) {
    if (!state) return null;
    if (state.kind === 'preset') return h('span.lk-svgwrap', window.UI.raw(logoSvg(LOGOS.find((l) => l.id === state.id), size)));
    return h('img', { src: state.variants[size > 40 ? 128 : 64], alt: '', width: size, height: size });
  }
  function applyLogo() {
    const s = logoState();
    for (const el of document.querySelectorAll('.brand .logo')) {
      const sig = s ? (s.kind === 'preset' ? `p:${s.id}` : `c:${s.at}`) : '';
      if ((el.dataset.lookLogo || '') === sig) continue;
      if (!el._lookOrig) el._lookOrig = [...el.childNodes].map((n) => n.cloneNode(true));
      el.classList.remove('lk-logo', 'lk-logo-img');
      if (!s) el.replaceChildren(...el._lookOrig.map((n) => n.cloneNode(true)));
      else { el.replaceChildren(logoNode(s, 22)); el.classList.add('lk-logo'); if (s.kind === 'custom') { el.classList.add('lk-logo-img'); el.firstChild.width = 32; el.firstChild.height = 32; } }
      el.dataset.lookLogo = sig;
    }
    const icon = document.querySelector('link[rel="icon"]');
    if (icon) {
      const href = !s ? 'icon.svg' : s.kind === 'preset' ? logoDataUrl(LOGOS.find((l) => l.id === s.id)) : s.variants[64];
      if (icon.getAttribute('href') !== href) icon.setAttribute('href', href);
    }
  }
  let logoQueued = false;
  new MutationObserver(() => { if (logoQueued) return; logoQueued = true; requestAnimationFrame(() => { logoQueued = false; applyLogo(); }); }).observe(document.getElementById('app') || document.body, { childList: true, subtree: true });

  // The logo decoder worker. A request that takes too long stops the worker.
  let worker = null; let seq = 0; const waits = new Map();
  function stopWorker(msg) { if (worker) worker.terminate(); worker = null; for (const [, w] of waits) { clearTimeout(w.timer); w.rej(new Error(msg)); } waits.clear(); }
  function ask(msg, transfer, ms) {
    if (!worker) {
      try { worker = new Worker('look-decoder.js'); } catch (e) { return Promise.reject(new Error(`The image decoder could not start: ${e.message}`)); }
      worker.onmessage = (e) => { const w = waits.get(e.data.id); if (!w) return; waits.delete(e.data.id); clearTimeout(w.timer); if (e.data.ok) w.res(e.data); else w.rej(new Error(e.data.error)); };
      worker.onerror = (e) => { e.preventDefault(); stopWorker(`The image decoder stopped: ${e.message || 'unknown error'}.`); };
    }
    const id = ++seq;
    return new Promise((res, rej) => {
      const timer = setTimeout(() => stopWorker('The image took too long to process and was stopped. Try a smaller image.'), ms || 10000);
      waits.set(id, { res, rej, timer });
      worker.postMessage(Object.assign({ id }, msg), transfer || []);
    });
  }

  function openLogo() {
    const cur = logoState();
    const st = { pick: cur ? (cur.kind === 'preset' ? cur.id : 'custom') : 'shipped', custom: null, params: Object.assign({ fit: 'contain', zoom: 1, fx: 0.5, fy: 0.5, background: 'transparent' }, cur && cur.kind === 'custom' && cur.meta ? cur.meta.params : {}), safe: true, busy: false };
    const msg = h('div.lk-msg', { role: 'alert' });
    const canvas = h('canvas.lk-canvas', { width: 256, height: 256, 'aria-hidden': 'true' });
    const dot = h('button.lk-focal', { type: 'button', 'aria-label': 'Focal point. Drag it, or use the arrow keys', title: 'Focal point' });
    const safe = h('i.lk-safe', { 'aria-hidden': 'true' });
    const presetView = h('div.lk-presetview');
    const stage = h('div.lk-stage', { 'aria-label': 'Logo preview. Drop a PNG, JPEG or WebP image here' }, canvas, presetView, safe, dot);
    const smalls = h('div.lk-smalls', { 'aria-label': 'Logo sizes' });
    const controls = h('div.stack.lk-lctl');
    const loss = h('ul.lk-loss', { 'aria-live': 'polite' });
    const grid = h('div.lk-logogrid', { role: 'radiogroup', 'aria-label': 'Logo' });
    const lq = searchx({ placeholder: 'Search logos', label: 'Search logos', sample: () => LOGOS.map((l) => l.name), onchange: () => drawGrid(), count: () => [LOGOS.filter((l) => lq.test(`${l.name} ${l.keys}`)).length, LOGOS.length] });
    const file = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp', style: { display: 'none' }, onchange: () => { if (file.files[0]) take(file.files[0]); file.value = ''; } });
    const applyBtn = h('button.btn.small', { type: 'button', onclick: () => apply() }, ic('check', 16), 'Apply');

    function drawGrid() {
      grid.replaceChildren(...LOGOS.filter((l) => lq.test(`${l.name} ${l.keys}`)).map((l) => h('button.lk-logoopt' + (st.pick === l.id ? '.on' : ''), { type: 'button', role: 'radio', 'aria-checked': String(st.pick === l.id), onclick: () => { st.pick = l.id; drawAll(); } }, h('span.lk-logoico', window.UI.raw(logoSvg(l, 30))), h('span', l.name))),
        st.custom ? h('button.lk-logoopt' + (st.pick === 'custom' ? '.on' : ''), { type: 'button', role: 'radio', 'aria-checked': String(st.pick === 'custom'), onclick: () => { st.pick = 'custom'; drawAll(); } }, h('span.lk-logoico', ic('camera', 26)), h('span', `Your image (${st.custom.name})`)) : null);
    }
    function drawCanvas() {
      const isCustom = st.pick === 'custom' && st.custom;
      canvas.hidden = !isCustom; presetView.hidden = isCustom; dot.hidden = !isCustom;
      safe.hidden = !st.safe;
      if (!isCustom) {
        const l = LOGOS.find((x) => x.id === st.pick) || LOGOS[0];
        presetView.replaceChildren(h('span.lk-svgwrap', window.UI.raw(logoSvg(l, 150))));
        smalls.replaceChildren(...[32, 64, 128].map((n) => h('img', { src: logoDataUrl(l), width: Math.min(n, 64), height: Math.min(n, 64), alt: `${n} pixel preview` })));
        return;
      }
      const ctx = canvas.getContext('2d'); const S = 256; const p = st.params; const src = st.custom.preview;
      ctx.clearRect(0, 0, S, S);
      if (p.background && p.background !== 'transparent') { ctx.fillStyle = p.background; ctx.fillRect(0, 0, S, S); }
      const g = LC.layout(src.width, src.height, S, p);
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(src, g.dx, g.dy, g.dw, g.dh);
      // The dot sits where the focal point lands in the square.
      dot.style.left = `${((g.dx + p.fx * g.dw) / S) * 100}%`; dot.style.top = `${((g.dy + p.fy * g.dh) / S) * 100}%`;
      dot.setAttribute('aria-valuetext', `${Math.round(p.fx * 100)} percent across, ${Math.round(p.fy * 100)} percent down`);
      smalls.replaceChildren(...[32, 64, 128].map((n) => { const c = h('canvas', { width: n, height: n, 'aria-label': `${n} pixel preview`, role: 'img', style: { width: `${Math.min(n, 64)}px`, height: `${Math.min(n, 64)}px` } }); c.getContext('2d').drawImage(canvas, 0, 0, n, n); return c; }));
    }
    function drawControls() {
      if (st.pick !== 'custom' || !st.custom) { controls.replaceChildren(h('p.muted.small', 'Presets are drawn as sharp vector shapes in your accent colours. Upload an image to crop and fit your own.')); loss.replaceChildren(); return; }
      const p = st.params;
      controls.replaceChildren(
        h('div.lk-prow', h('span.lk-plbl', 'Zoom'), h('div.lk-pctl', slider('Zoom', 1, 4, 0.05, p.zoom, (v) => `${v.toFixed(2)}x`, (v) => { p.zoom = v; drawCanvas(); drawLoss(); }, null, 'lz')), h('span')),
        h('div.lk-prow', h('span.lk-plbl', 'Fit'), h('div.lk-pctl', window.UI.seg([['contain', 'Whole image'], ['cover', 'Fill the square']], p.fit, (v) => { p.fit = v; drawCanvas(); drawLoss(); }, 'Fit')), h('span')),
        h('div.lk-prow', h('span.lk-plbl', 'Safe area'), h('div.lk-pctl', window.UI.toggle('Show the round safe-area guide', st.safe, (v) => { st.safe = v; drawCanvas(); })), h('span')),
        h('div.lk-prow', h('span.lk-plbl', 'Background'), h('div.lk-pctl.row.tight', window.UI.toggle('Transparent', p.background === 'transparent', (v) => { p.background = v ? 'transparent' : '#1A1200'; drawControls(); drawCanvas(); drawLoss(); }),
          p.background !== 'transparent' ? colorControl(p.background, (v) => { p.background = v; drawCanvas(); drawLoss(); }, 'Logo background', { rainbow: false }) : null), h('span')));
      drawLoss();
    }
    function drawLoss() {
      if (st.pick !== 'custom' || !st.custom) { loss.replaceChildren(); return; }
      const r = LC.lossReport({ width: st.custom.width, height: st.custom.height, hasAlpha: st.custom.hasAlpha }, st.params);
      loss.replaceChildren(h('li.lk-losshead', r.length ? 'Before you apply:' : 'Nothing is lost at any size.'), ...r.map((x) => h('li' + (x.kind === 'letterbox' ? '.ok' : '.warn'), x.text)));
    }
    function drawAll() { drawGrid(); drawCanvas(); drawControls(); }

    async function take(f) {
      msg.textContent = '';
      if (st.busy) return;
      if (f.size > LC.IMAGE_LIMITS.maxBytes) { msg.textContent = `${f.name} is ${(f.size / 1048576).toFixed(1)} MB. The limit is 5 MB. Your current logo is unchanged.`; return; }
      st.busy = true; msg.textContent = `Checking ${f.name}…`;
      try {
        const buf = await f.arrayBuffer();
        const check = LC.checkImage(new Uint8Array(buf));
        if (!check.ok) throw new Error(check.error);
        const res = await ask({ op: 'decode', buffer: buf }, [buf], 10000);
        if (st.custom && st.custom.preview && st.custom.preview.close) st.custom.preview.close();
        st.custom = { name: f.name.slice(0, 60), width: res.width, height: res.height, hasAlpha: res.hasAlpha, type: res.type, preview: res.preview };
        st.pick = 'custom';
        st.params = { fit: 'contain', zoom: 1, fx: 0.5, fy: 0.5, background: 'transparent' };
        msg.textContent = `${f.name}: ${res.type.toUpperCase()}, ${res.width} x ${res.height} pixels${res.hasAlpha ? ', with transparency' : ''}. Adjust it, then press Apply.`;
        drawAll();
      } catch (e) { msg.textContent = `${e.message} Your current logo is unchanged.`; } finally { st.busy = false; }
    }
    async function apply() {
      if (st.busy) return;
      msg.textContent = '';
      if (st.pick !== 'custom') {
        if (!store(K.logo, { kind: 'preset', id: st.pick, at: Date.now() })) return;
        applyLogo(); record('logo', st.pick, `Logo set to ${LOGOS.find((l) => l.id === st.pick).name}`); toast('Logo changed.'); close(); return;
      }
      if (!st.custom) { msg.textContent = 'Upload an image first.'; return; }
      st.busy = true; applyBtn.disabled = true; msg.textContent = 'Drawing the logo sizes…';
      try {
        const res = await ask({ op: 'render', params: Object.assign({}, st.params), sizes: LC.LOGO_SIZES }, [], 15000);
        if (!LC.LOGO_SIZES.every((n) => typeof res.variants[n] === 'string' && res.variants[n].startsWith('data:image/png;base64,'))) throw new Error('Some logo sizes could not be drawn.');
        const lost = LC.lossReport({ width: st.custom.width, height: st.custom.height, hasAlpha: st.custom.hasAlpha }, st.params).map((x) => x.text);
        const next = { kind: 'custom', at: Date.now(), variants: res.variants, meta: { name: st.custom.name, width: st.custom.width, height: st.custom.height, type: st.custom.type, params: Object.assign({}, st.params), loss: lost } };
        if (!store(K.logo, next)) throw new Error('There is not enough room to save this logo on this computer.');
        applyLogo(); record('logo', st.custom.name, `Logo set to an uploaded image (${st.custom.width} x ${st.custom.height})${lost.length ? `. ${lost.join(' ')}` : ''}`);
        toast('Logo changed.'); close();
      } catch (e) { msg.textContent = `${e.message} Your current logo is unchanged.`; } finally { st.busy = false; applyBtn.disabled = false; }
    }
    function resetLogo() {
      if (!logoState()) { toast('The shipped logo is already in use.'); return; }
      localStorage.removeItem(K.logo); applyLogo(); record('logo', 'shipped', 'Logo reset to the shipped logo'); toast('The shipped logo is back.'); close();
    }

    // Focal point: drag the dot, click the picture, or arrow keys (Shift for bigger steps).
    const setFocal = (fx, fy) => { st.params.fx = Math.max(0, Math.min(1, fx)); st.params.fy = Math.max(0, Math.min(1, fy)); drawCanvas(); drawLoss(); };
    const toFocal = (x, y) => { const g = LC.layout(st.custom.preview.width, st.custom.preview.height, 256, st.params); setFocal((x * 256 - g.dx) / g.dw, (y * 256 - g.dy) / g.dh); };
    track(stage, (x, y) => { if (st.pick === 'custom' && st.custom) toFocal(x, y); });
    dot.addEventListener('keydown', (e) => { const k = e.shiftKey ? 0.1 : 0.02; const m = { ArrowLeft: [-k, 0], ArrowRight: [k, 0], ArrowUp: [0, -k], ArrowDown: [0, k] }[e.key]; if (!m) return; e.preventDefault(); e.stopPropagation(); setFocal(st.params.fx + m[0], st.params.fy + m[1]); });
    stage.addEventListener('dragover', (e) => { e.preventDefault(); stage.classList.add('lk-drop'); });
    stage.addEventListener('dragleave', () => stage.classList.remove('lk-drop'));
    stage.addEventListener('drop', (e) => { e.preventDefault(); stage.classList.remove('lk-drop'); const f = e.dataTransfer.files && e.dataTransfer.files[0]; if (f) take(f); });

    const box = h('div.modalwrap.lk-logowrap', { role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Change logo' },
      h('div.modal.card.wide.lk-logomodal', h('h2', 'Change logo'),
        h('div.lk-logocols',
          h('div.stack', stage, smalls, loss, msg),
          h('div.stack', lq.el, grid, h('div.row.tight', h('button.btn.outline.small', { type: 'button', onclick: () => file.click() }, ic('camera', 16), 'Upload image…'), h('span.muted.small', 'PNG, JPEG or WebP, up to 5 MB and 4096 x 4096. Or drop it on the preview.')), controls, file)),
        h('div.row.end', h('button.btn.danger.small', { type: 'button', onclick: resetLogo }, ic('reset', 16), 'Reset to shipped logo'), h('button.btn.text.small', { type: 'button', onclick: () => close() }, 'Cancel'), applyBtn)));
    const prev = document.activeElement;
    function close() { box.remove(); if (st.custom && st.custom.preview && st.custom.preview.close) st.custom.preview.close(); if (worker) ask({ op: 'drop' }).catch(() => {}); if (prev && prev.isConnected && prev.focus) prev.focus(); }
    box.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { e.preventDefault(); close(); }
      if (e.key === 'Tab') { const f = [...box.querySelectorAll('button:not([disabled]):not([hidden]), input:not([type=file]), select, [tabindex="0"]')].filter((x) => x.offsetParent); if (!f.length) return; const i = f.indexOf(document.activeElement); if (e.shiftKey && i <= 0) { e.preventDefault(); f[f.length - 1].focus(); } else if (!e.shiftKey && i === f.length - 1) { e.preventDefault(); f[0].focus(); } }
    });
    box.addEventListener('click', (e) => { if (e.target === box) close(); });
    document.body.append(box);
    drawAll();
    const on = grid.querySelector('.on') || grid.querySelector('button'); if (on) on.focus();
    if (cur && cur.kind === 'custom') msg.textContent = `In use: ${cur.meta ? cur.meta.name : 'your image'}. Upload it again to re-crop it.`;
  }

  // ---------- Settings rows ----------
  const GROUPS = [['appearance', 'eye', 'Appearance']];
  const EXPORT_KEYS = ['lookFont', 'lookFontSize', 'lookSeed', 'rainbowSpeed'];
  function logoPreview() {
    const s = logoState();
    return h('div.lk-logoprev' + (s && s.kind === 'custom' ? '.img' : ''), { role: 'img', 'aria-label': s ? (s.kind === 'preset' ? `Logo: ${LOGOS.find((l) => l.id === s.id).name}` : `Logo: ${s.meta ? s.meta.name : 'uploaded image'}`) : 'Logo: shipped' }, s ? logoNode(s, 30) : ic('bolt', 24));
  }
  function rows({ sw, A }) {
    const p = prefs();
    const redraw = () => { save(); if (A.VIEWS && A.VIEWS.settings) A.VIEWS.settings(); };
    const n = Object.keys(OV).length;
    return [
      { grp: 'appearance', label: 'Interface font', keys: 'font typeface family text letters', help: 'The typeface for the whole interface. Only fonts already on this computer are used.', control: () => window.UI.pick(FONTS, FONTS.some(([v]) => v === p.lookFont) ? p.lookFont : '', (v) => { const was = p.lookFont || ''; p.lookFont = v; record('global', 'font', `Interface font: ${was || 'default'} to ${v || 'default'}`); redraw(); }, 'Interface font') },
      { grp: 'appearance', label: 'Base font size', keys: 'text size bigger smaller zoom scale', help: 'The size of body text. Headings and readouts keep their own sizes.', control: () => h('div.row.tight', { style: { gap: '10px', alignItems: 'center' } },
        slider('Base font size', 12, 22, 1, Number(p.lookFontSize) || 16, (v) => `${v}px`, (v) => { p.lookFontSize = v; applyLook(); }, (v) => { p.lookFontSize = v; save(); record('global', 'font size', `Base font size set to ${v}px`); }, 'g-size'),
        A.btn('Default', () => { delete p.lookFontSize; redraw(); }, 'text small', 'reset')) },
      { grp: 'appearance', label: 'Seed colour', keys: 'seed palette theme material you colour color generate', help: 'Pick one colour and the accent, glow and text-on-accent colours are worked out from it.', control: () => colorControl(p.lookSeed || p.accent && p.accent !== 'rainbow' && p.accent || '#FFB300', (v) => {
        const pal = CM.seedPalette(v); if (!pal) return;
        p.lookSeed = pal.seed; p.accent = pal.accent; p.glow = pal.glow; record('global', 'seed', `Seed colour ${pal.seed}: accent ${pal.accent}, glow ${pal.glow}`); redraw();
        toast(`Palette from ${pal.seed}: accent ${pal.accent}, glow ${pal.glow}.`);
      }, 'Seed colour', { rainbow: false }) },
      { grp: 'appearance', label: 'Rainbow speed', keys: 'rainbow animated cycle speed hue', help: 'For an Accent or Glow set to Animated rainbow. Reduced motion settles it on one hue.', control: () => window.UI.dial([['1', 'Slow'], ['2', '2'], ['3', '3'], ['4', '4'], ['5', 'Fast']], String(Math.max(1, Math.min(5, Number(p.rainbowSpeed) || 3))), (v) => { p.rainbowSpeed = Number(v); save(); }, 'Rainbow speed') },
      { grp: 'appearance', label: 'Edit any element', keys: 'element appearance editor override style css right click', help: `Right-click anything and choose Edit appearance, or press Ctrl+Shift+E on the focused element. ${n} element${n === 1 ? '' : 's'} edited.`, control: () => h('div.row.tight', { style: { gap: '8px', flexWrap: 'wrap' } },
        A.btn('Edit the main header', () => openEditor(document.querySelector('header.top')), 'outline small', 'eye'),
        A.btn('Change history', (e) => openHistory(e.currentTarget), 'text small', 'clock')) },
      { grp: 'appearance', label: 'Appearance file', keys: 'export import backup appearance overrides json', help: 'Every element edit in one versioned file. A file with any problem is refused whole.', control: () => h('div.row.tight', { style: { gap: '8px', flexWrap: 'wrap' } }, A.btn('Export', exportOverrides, 'outline small', 'down'), A.btn('Import', () => importOverrides(() => A.VIEWS.settings()), 'outline small', 'doc')) },
      { grp: 'appearance', label: 'Reset all appearance', keys: 'reset appearance defaults clear overrides font seed', help: 'Clears every element edit, the interface font, base size, seed colour and rainbow speed. The logo has its own reset.', control: () => A.btn('Reset all appearance', () => {
        if (!window.confirm('Reset every element edit, the interface font, base font size, seed colour and rainbow speed?')) return;
        undo.push(OV); OV = {}; applyOverrides(); store(K.overrides, OV);
        for (const k of EXPORT_KEYS) delete p[k];
        record('global', '(all)', 'Reset all appearance'); redraw(); toast('Appearance reset.');
      }, 'danger small', 'reset') },
      { grp: 'appearance', label: 'Logo', keys: 'logo icon brand image picture upload', help: 'Pick a preset or upload your own image for the logo beside the app name.', control: () => h('div.row.tight', { style: { gap: '10px', alignItems: 'center' } }, logoPreview(), A.btn('Change logo…', openLogo, 'outline small', 'camera')) },
      { grp: 'appearance', label: 'Reset logo', keys: 'logo reset shipped default', help: 'Goes back to the shipped logo.', control: () => A.btn('Reset logo', () => { if (!logoState()) { toast('The shipped logo is already in use.'); return; } localStorage.removeItem(K.logo); applyLogo(); record('logo', 'shipped', 'Logo reset to the shipped logo'); A.VIEWS.settings(); toast('The shipped logo is back.'); }, 'text small', 'reset') },
    ];
  }

  applyOverrides();
  applyLook();
  applyLogo();
  window.addEventListener('storage', (e) => { if (e.key === K.overrides) { OV = loadOverrides(); applyOverrides(); } if (e.key === K.logo) applyLogo(); });

  window.Look = { colorPicker, colorControl, contextItems, rows, GROUPS, EXPORT_KEYS, openEditor, openLogo, openHistory, applyLook, applyLogo, LOGOS, FONTS };
})();
