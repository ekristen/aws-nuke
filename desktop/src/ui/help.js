'use strict';
// Help: the offline documentation browser, info buttons with explanations and a practice copy of
// each control, and the self-explaining settings rows (a "More" panel and where the value came from).
(function () {
  const { h, ic } = window.UI;
  const App = () => window.App;
  const MD = window.Markdown;
  const EX = window.Explain || { INFO: {}, SETTINGS: {}, ALIASES: [], provenanceOf: () => '' };
  const t = (s) => (window.UI.t ? window.UI.t(s) : s);
  const toast = (s, k) => window.UI.toast(s, k);
  const calm = () => document.documentElement.classList.contains('calm-motion') || !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  const copyText = (text) => (navigator.clipboard ? navigator.clipboard.writeText(text) : Promise.reject()).then(() => toast('Copied.'), () => toast('Copy is not allowed here.'));
  const INFO_ICON = '<svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="9.5"/><path d="M12 11v6"/><circle cx="12" cy="7.6" r=".6" fill="currentColor"/></svg>';

  // ---------- Practice copies of controls ----------
  // Each playground is a local copy: its handlers only update the read-out beside it.
  function playground(spec) {
    if (!spec) return null;
    const out = h('div.playout', { role: 'status', 'aria-live': 'polite' }, 'Try the control above. Nothing real changes.');
    const say = (v) => { out.textContent = `Practice value: ${v}. Nothing real changed.`; };
    const labelOf = (opts, v) => { const o = (opts || []).find((x) => x[0] === v); return o ? o[1] : String(v); };
    let ctl;
    switch (spec.kind) {
      case 'toggle': ctl = window.UI.toggle(spec.label || 'Practice switch', !!spec.value, (v) => say(v ? 'On' : 'Off')); break;
      case 'seg': ctl = window.UI.seg(spec.options, spec.value, (v) => say(labelOf(spec.options, v)), spec.label || 'Practice choice'); break;
      case 'dial': ctl = window.UI.dial(spec.options, spec.value, (v) => say(labelOf(spec.options, v)), spec.label || 'Practice knob'); break;
      case 'pick': ctl = window.UI.pick(spec.options, spec.value, (v) => say(labelOf(spec.options, v)), spec.label || 'Practice list'); break;
      case 'swatches': {
        const box = h('div');
        const draw = (v) => box.replaceChildren(window.UI.swatches(spec.colors, v, (c) => { draw(c); say(c); const b = box.querySelector('.swatch.on'); if (b) b.focus(); }));
        draw(spec.value);
        ctl = box;
        break;
      }
      case 'keypad': {
        const pad = window.UI.keypadEntry(spec.label || 'Practice keypad', spec.max || 8);
        ctl = h('div.stack.tight', pad.el, App().btn('Check', () => say(`${pad.value().length} digit${pad.value().length === 1 ? '' : 's'} entered`), 'outline small', 'check'));
        break;
      }
      case 'text': {
        const re = spec.pattern ? new RegExp(spec.pattern) : null;
        const input = h('input', { placeholder: spec.placeholder || '', 'aria-label': spec.label || 'Practice text', spellcheck: 'false', autocomplete: 'off' });
        input.addEventListener('input', () => {
          const v = input.value.trim();
          out.textContent = !v ? 'Type something to try it.' : !re || re.test(v) ? `${spec.good || 'That works.'} Nothing real changed.` : spec.bad || 'That does not fit.';
          out.classList.toggle('bad', !!(v && re && !re.test(v)));
        });
        ctl = h('label.field', spec.label || 'Practice text', input);
        break;
      }
      case 'slider': {
        const input = h('input', { type: 'range', min: spec.min, max: spec.max, step: spec.step || 1, value: spec.value, 'aria-label': spec.label || 'Practice slider' });
        input.addEventListener('input', () => say(`${input.value}${spec.unit ? ` ${spec.unit}` : ''}`));
        ctl = input;
        break;
      }
      case 'button': ctl = App().btn(spec.label || 'Press', () => { out.textContent = `Pressed. ${spec.says || 'In the real screen this would act.'} Nothing real happened.`; }, 'outline small', 'bolt'); break;
      case 'search': {
        const list = h('div.playlist');
        let shown = 0;
        const q = window.UI.searchx({ placeholder: spec.label || 'Practice search', label: spec.label || 'Practice search', sample: () => spec.sample, onchange: () => draw(), count: () => [shown, spec.sample.length] });
        const draw = () => {
          const hits = spec.sample.filter((s) => q.test(s));
          shown = hits.length;
          list.replaceChildren(...spec.sample.map((s) => h('span.chip' + (hits.includes(s) ? '.on' : '.off'), s)));
          out.textContent = q.value() ? `${hits.length} of ${spec.sample.length} match. Nothing real changed.` : 'Type to see which practice items match.';
        };
        draw();
        ctl = h('div.stack.tight', q.el, list);
        break;
      }
      default: return null;
    }
    return h('div.playground', h('div.playhead', ic('eye', 16), h('b', 'Try it here'), h('span.muted.small', 'A practice copy. It is not connected to anything.')), ctl, out);
  }

  // ---------- Info popover ----------
  let pop = null;
  function closePopover(restore = true) {
    if (!pop) return;
    const { el, opener } = pop;
    pop = null;
    el.remove();
    if (opener) opener.setAttribute('aria-expanded', 'false');
    if (restore && opener && document.contains(opener)) opener.focus();
  }
  document.addEventListener('pointerdown', (e) => { if (pop && !pop.el.contains(e.target) && e.target !== pop.opener && !(pop.opener && pop.opener.contains(e.target))) closePopover(false); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && pop) { e.preventDefault(); e.stopPropagation(); closePopover(true); } }, true);

  function openPopover(opener, key, spec) {
    if (pop && pop.opener === opener) return closePopover(true);
    closePopover(false);
    const id = `infopop-${Math.random().toString(36).slice(2, 8)}`;
    const locked = !!(App() && App().S.state && App().S.state.locked);
    const head = h('h3', { id: `${id}-t`, tabindex: '-1' }, spec.title || key);
    const el = h('div.infopop', { role: 'dialog', 'aria-modal': 'false', 'aria-labelledby': `${id}-t`, id },
      h('div.infohead', h('span.infoglyph', window.UI.raw(INFO_ICON)), head, h('span.grow'),
        h('button.hbtn.small', { type: 'button', 'aria-label': 'Close explanation', onclick: () => closePopover(true) }, ic('x', 16))),
      h('p', spec.what || ''),
      spec.steps && spec.steps.length ? h('div', h('div.infosub', 'Step by step'), h('ol.infosteps', spec.steps.map((s) => h('li', s)))) : null,
      spec.example ? h('div', h('div.infosub', 'Worked example'), h('div.infoexample', spec.example)) : null,
      typeof spec.playground === 'function' ? spec.playground() : playground(spec.play),
      spec.doc && !locked && docExists(spec.doc) !== false ? h('div.row.tight', { style: { marginTop: '10px' } }, App().btn('Read the documentation', () => { closePopover(false); openDoc(spec.doc); }, 'text small', 'doc')) : null,
      h('div.muted.small.infofoot', 'Esc closes this panel.'));
    document.body.append(el);
    pop = { el, opener };
    opener.setAttribute('aria-expanded', 'true');
    opener.setAttribute('aria-controls', id);
    // Place it under the button, inside the window.
    const r = opener.getBoundingClientRect();
    const w = Math.min(420, window.innerWidth - 24);
    el.style.width = `${w}px`;
    el.style.left = `${Math.max(12, Math.min(r.left - 12, window.innerWidth - w - 12))}px`;
    const below = r.bottom + 8;
    el.style.top = `${below}px`;
    const height = el.getBoundingClientRect().height;
    if (below + height > window.innerHeight - 12) el.style.top = `${Math.max(12, Math.min(r.top - height - 8, window.innerHeight - height - 12))}px`;
    if (calm()) el.classList.add('calm');
    head.focus();
  }

  // The specification for a key: an explicit spec, the INFO inventory, or a settings row.
  function specFor(key, given) {
    if (given) return Object.assign({}, EX.INFO[key] || {}, given);
    if (EX.INFO[key]) return EX.INFO[key];
    if (key.startsWith('setting:')) {
      const label = key.slice(8);
      const s = EX.SETTINGS[label];
      if (s) return { title: label, what: s.what, steps: null, example: provenance(s), play: s.play };
    }
    return { title: 'About this control', what: 'No explanation has been written for this control yet.' };
  }

  // infoButton(key, { title, what, steps, example, playground }) -> a compact info icon button.
  function infoButton(key, spec) {
    const s = specFor(key, spec);
    const b = h('button.infobtn', { type: 'button', 'aria-label': `Explain: ${s.title || key}`, title: `What is this? ${s.title || ''}`.trim(), 'aria-haspopup': 'dialog', 'aria-expanded': 'false', 'data-info-for': key },
      window.UI.raw(INFO_ICON));
    b.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); openPopover(b, key, specFor(key, spec)); });
    return b;
  }
  // A control with its info button directly above it.
  const above = (control, button) => h('div.infowrap', h('div.infoline', button), control);

  // Finds controls marked data-info="key" under root and puts an info button directly above each.
  function decorate(rootEl) {
    const scope = rootEl || document.getElementById('app');
    if (!scope || !scope.querySelectorAll) return 0;
    let n = 0;
    for (const target of scope.querySelectorAll('[data-info]')) {
      const key = target.getAttribute('data-info');
      const hasBtn = (target.firstElementChild && target.firstElementChild.classList.contains('infoline') && target.firstElementChild.querySelector(`[data-info-for="${CSS.escape(key)}"]`)) ||
        (target.previousElementSibling && target.previousElementSibling.classList.contains('infoline'));
      if (hasBtn) continue;
      const line = h('div.infoline', infoButton(key));
      if (target.matches('.card, section, .notice')) { target.prepend(line); n++; continue; }
      const parent = target.parentElement;
      if (!parent) continue;
      const cs = window.getComputedStyle(parent);
      const sideways = (/flex/.test(cs.display) && !/column/.test(cs.flexDirection)) || /grid/.test(cs.display);
      if (sideways) {
        const wrap = h('div.infowrap');
        if (target.style.flex) wrap.style.flex = target.style.flex;
        parent.insertBefore(wrap, target);
        wrap.append(line, target);
      } else parent.insertBefore(line, target);
      n++;
    }
    return n;
  }
  // Screens redraw parts of themselves after clicks and typing, so decorating is scheduled after
  // input as well as after each screen is drawn. Marked controls are found with one selector.
  let pending = false;
  const schedule = () => { if (pending) return; pending = true; requestAnimationFrame(() => { pending = false; decorate(document.getElementById('app')); }); };
  for (const type of ['click', 'keyup', 'change']) document.addEventListener(type, () => setTimeout(schedule, 60), true);
  setInterval(() => { if (document.visibilityState !== 'hidden') schedule(); }, 1500);

  // ---------- Settings that explain themselves ----------
  function savedPrefs() { try { const p = JSON.parse(localStorage.getItem('prefs') || '{}'); return p && typeof p === 'object' ? p : {}; } catch { return {}; } }
  function entryFor(row) {
    const label = typeof row === 'string' ? row : row.label;
    if (EX.SETTINGS[label]) return { label, entry: EX.SETTINGS[label] };
    const keys = typeof row === 'object' ? String(row.keys || '') : '';
    const alias = (EX.ALIASES || []).find(([word]) => keys.includes(word));
    if (alias && EX.SETTINGS[alias[1]]) return { label: alias[1], entry: EX.SETTINGS[alias[1]] };
    return { label, entry: null };
  }
  // Where a row's value comes from: "Saved by you", "Built-in default: ...", or an action.
  const provenance = (entry, prefs) => EX.provenanceOf(entry, prefs || savedPrefs());
  function settingMore(row) {
    const { label, entry } = entryFor(row);
    const prov = provenance(entry);
    const tone = prov === 'Saved by you' ? 'ok' : prov.startsWith('Built-in') ? 'acc' : '';
    return h('details.setmore', h('summary', h('span', t('More')), h('span.muted.small.provline', prov)),
      h('div.setmorebody', h('p', entry ? entry.what : `No explanation has been written for “${label}” yet.`),
        h('div.prov', h('span.pill' + (tone ? '.' + tone : ''), prov), entry && entry.prefKey ? h('span.muted.small', `Saved as ${[].concat(entry.prefKey).join(' and ')}`) : null)));
  }
  function settingInfo(row) { const { label } = entryFor(row); return infoButton(`setting:${label}`); }

  // ---------- Documentation browser ----------
  let DOCS = null;
  let loading = null;
  const parsed = new Map();
  const texts = new Map();
  function load() {
    if (DOCS) return Promise.resolve(DOCS);
    if (!loading) loading = window.UI.api('GET', '/api/docs').then((d) => { DOCS = Array.isArray(d) ? d : (d.docs || []); return DOCS; }).catch((e) => { loading = null; throw e; });
    return loading;
  }
  const known = () => new Set((DOCS || []).map((d) => d.path));
  function docExists(path) { return DOCS ? DOCS.some((d) => d.path === path) : undefined; }
  const treeOf = (d) => { if (!parsed.has(d.path)) parsed.set(d.path, MD.parse(d.body)); return parsed.get(d.path); };
  const textOf = (d) => { if (!texts.has(d.path)) texts.set(d.path, `${d.title}\n${MD.textOf(treeOf(d))}`); return texts.get(d.path); };

  // Builds DOM from the Markdown tree. Heading ids get a prefix so they never clash with app ids.
  function dom(tag, attrs, kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false) continue;
      if (k === 'id') el.id = `md-${v}`;
      else el.setAttribute(k, v === true ? '' : String(v));
    }
    for (const k of kids || []) if (k != null) el.append(typeof k === 'string' ? document.createTextNode(k) : k);
    return el;
  }

  const VS = { path: null, back: [], fwd: [], query: null };
  const LAST = 'docs.last';
  function remember(path, anchor) { try { localStorage.setItem(LAST, JSON.stringify({ path, anchor: anchor || '' })); } catch { /* storage full */ } }
  function lastRead() { try { return JSON.parse(localStorage.getItem(LAST) || 'null'); } catch { return null; } }

  // Opens the docs screen at an article.
  async function openDoc(path, anchor) {
    VS.pendingOpen = { path, anchor: anchor || '' };
    await App().go('docs');
  }

  async function docsView() {
    const A = App();
    let docs;
    try { docs = await load(); } catch (e) {
      A.shell('Documentation', 'The aws-nuke documentation, bundled with the app.', [A.card('Documentation is not available', h('p.muted', `The bundled documentation could not be read: ${e.message}`), A.btn('Try again', () => A.go('docs'), 'outline', 'reset'))]);
      return;
    }
    if (!docs.length) {
      A.shell('Documentation', 'The aws-nuke documentation, bundled with the app.', [A.card('No documentation is bundled', h('p.muted', 'This build has no documentation bundle. Run npm run docs in the desktop folder to make one.'))]);
      return;
    }
    const byPath = new Map(docs.map((d) => [d.path, d]));
    const sections = [...new Set(docs.map((d) => d.section))];
    const list = h('div.doclist', { role: 'navigation', 'aria-label': 'Articles' });
    const summary = h('div.muted.small.docsum', { 'aria-live': 'polite' });
    const art = h('article.docart', { tabindex: '-1', 'aria-live': 'off' });
    const tocBox = h('nav.doctoc', { 'aria-label': 'On this page' });
    const crumbs = h('div.doccrumbs');
    const hitNav = h('div.dochitnav');
    const backB = h('button.hbtn', { type: 'button', 'aria-label': 'Back', title: 'Back (Alt+Left)', onclick: () => step(-1) }, h('span', { 'aria-hidden': 'true' }, '←'));
    const fwdB = h('button.hbtn', { type: 'button', 'aria-label': 'Forward', title: 'Forward (Alt+Right)', onclick: () => step(1) }, h('span', { 'aria-hidden': 'true' }, '→'));
    let matchCount = new Map();
    let shown = docs.length;

    const flags = () => {
      const keys = q.el.querySelectorAll('.searchx .rxkey');
      const caseKey = [...keys].find((k) => k.getAttribute('title') === 'Match case');
      const rxKey = [...keys].find((k) => k.hasAttribute('aria-expanded'));
      return { regex: !!(rxKey && rxKey.getAttribute('aria-pressed') === 'true'), icase: !(caseKey && caseKey.getAttribute('aria-pressed') === 'true') };
    };
    const regex = () => MD.searchRegex(q.value(), flags());
    const q = window.UI.searchx({
      placeholder: 'Search titles and full text', label: 'Search the documentation', sample: () => docs.slice(0, 10).map((d) => d.title),
      onchange: () => { drawList(); highlight(); }, count: () => [shown, docs.length],
    });
    q.el.classList.add('docsearch');

    function drawList() {
      const value = q.value();
      const re = regex();
      matchCount = new Map();
      let total = 0;
      for (const d of docs) {
        if (!value) continue;
        const n = re ? MD.countMatches(textOf(d), re) : (q.test(textOf(d)) ? 1 : 0);
        if (n || q.test(d.title)) { matchCount.set(d.path, Math.max(n, 1)); total += n; }
      }
      shown = value ? matchCount.size : docs.length;
      summary.textContent = value ? (shown ? `${total} match${total === 1 ? '' : 'es'} in ${shown} article${shown === 1 ? '' : 's'}` : 'No article matches. Try fewer words, or turn off Regex.') : `${docs.length} articles, all on this computer.`;
      const groups = sections.map((s) => {
        const items = docs.filter((d) => d.section === s && (!value || matchCount.has(d.path)));
        if (!items.length) return null;
        const expanded = !!value || items.some((d) => d.path === VS.path) || (s === sections[0] && !VS.path);
        return h('details.docgroup', { open: expanded },
          h('summary', h('span.grow', s), h('span.doccount', String(items.length))),
          h('ul', items.map((d) => h('li', h('button.docitem' + (d.path === VS.path ? '.on' : ''), { type: 'button', 'data-path': d.path, 'aria-current': d.path === VS.path ? 'page' : null, onclick: () => open(d.path, '', true) },
            h('span.grow', value ? marked(d.title, re) : d.title), value ? h('span.dochits', { 'aria-label': `${matchCount.get(d.path)} matches` }, String(matchCount.get(d.path))) : null)))));
      }).filter(Boolean);
      list.replaceChildren(...groups);
    }
    const marked = (text, re) => MD.splitMatches(text, re).map((p) => (p.hit ? h('mark', p.text) : p.text));

    let hits = [];
    let cur = -1;
    function highlight() {
      for (const m of art.querySelectorAll('mark.dochit')) m.replaceWith(document.createTextNode(m.textContent));
      art.normalize();
      hits = [];
      cur = -1;
      const re = regex();
      if (re && q.value()) {
        const walker = document.createTreeWalker(art, NodeFilter.SHOW_TEXT, { acceptNode: (n) => (n.parentElement.closest('.mdcodebar, .mdanchor, button') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT) });
        const nodes = [];
        while (walker.nextNode()) nodes.push(walker.currentNode);
        for (const n of nodes) {
          if (hits.length > 2000) break;
          const parts = MD.splitMatches(n.nodeValue, re);
          if (parts.length < 2 && !(parts[0] && parts[0].hit)) continue;
          const frag = document.createDocumentFragment();
          for (const p of parts) { if (p.hit) { const m = h('mark.dochit', p.text); hits.push(m); frag.append(m); } else frag.append(p.text); }
          n.replaceWith(frag);
        }
      }
      drawHitNav();
    }
    function drawHitNav() {
      if (!q.value()) { hitNav.replaceChildren(); return; }
      const go = (d) => {
        if (!hits.length) return;
        if (cur >= 0) hits[cur].classList.remove('cur');
        cur = (cur + d + hits.length) % hits.length;
        hits[cur].classList.add('cur');
        hits[cur].scrollIntoView({ block: 'center', behavior: calm() ? 'auto' : 'smooth' });
        drawHitNav();
      };
      hitNav.replaceChildren(h('span.muted.small', hits.length ? `${cur >= 0 ? `${cur + 1} of ` : ''}${hits.length} in this article` : 'No matches in this article'),
        h('button.hbtn.small', { type: 'button', 'aria-label': 'Previous match', disabled: !hits.length, onclick: () => go(-1) }, h('span', { 'aria-hidden': 'true' }, '▲')),
        h('button.hbtn.small', { type: 'button', 'aria-label': 'Next match', disabled: !hits.length, onclick: () => go(1) }, h('span', { 'aria-hidden': 'true' }, '▼')));
    }

    function scrollToAnchor(anchor) {
      const target = anchor ? art.querySelector(`#${CSS.escape(`md-${anchor}`)}`) : null;
      if (target) { target.scrollIntoView({ block: 'start', behavior: calm() ? 'auto' : 'smooth' }); target.classList.remove('teleport'); void target.offsetWidth; target.classList.add('teleport'); return true; }
      const c = document.getElementById('content'); if (c && !anchor) c.scrollTop = 0;
      return false;
    }

    function open(path, anchor, push) {
      const d = byPath.get(path) || docs[0];
      if (!d) return;
      if (push && VS.path && (VS.path !== d.path || anchor)) { VS.back.push({ path: VS.path, anchor: VS.anchor || '' }); VS.fwd = []; }
      VS.path = d.path;
      VS.anchor = anchor || '';
      remember(d.path, anchor);
      const tree = treeOf(d);
      art.replaceChildren(...MD.render(tree, dom, { path: d.path, known: known() }).filter(Boolean));
      if (!tree.length || tree[0].type !== 'heading' || tree[0].level !== 1) art.prepend(dom('h1', { class: 'mdh' }, [d.title]));
      const toc = MD.toc(tree);
      tocBox.replaceChildren(...(toc.length ? [h('div.infosub', 'On this page'), h('ul', toc.map((x) => h('li.l' + x.level, h('button.toclink', { type: 'button', onclick: () => { scrollToAnchor(x.id); } }, x.text))))] : []));
      tocBox.hidden = !toc.length;
      crumbs.replaceChildren(h('span.muted.small', d.section), h('span.muted.small', ' › '), h('b', d.title), h('span.muted.small.mono.docpath', d.path));
      backB.disabled = !VS.back.length; fwdB.disabled = !VS.fwd.length;
      drawList();
      highlight();
      const on = list.querySelector('.docitem.on'); if (on) on.scrollIntoView({ block: 'nearest' });
      if (!scrollToAnchor(anchor)) art.focus({ preventScroll: true });
    }
    function step(dir) {
      const from = dir < 0 ? VS.back : VS.fwd;
      const to = dir < 0 ? VS.fwd : VS.back;
      if (!from.length) return;
      to.push({ path: VS.path, anchor: VS.anchor || '' });
      const x = from.pop();
      open(x.path, x.anchor, false);
    }

    // Links inside an article: other articles open here, headings scroll, web links leave the app.
    art.addEventListener('click', (e) => {
      const copyB = e.target.closest('.mdcopy');
      if (copyB) { const code = copyB.closest('.mdcode').querySelector('pre code'); copyText(code ? code.textContent : ''); return; }
      const a = e.target.closest('a');
      if (!a) return;
      if (a.dataset.doc) { e.preventDefault(); open(a.dataset.doc, a.dataset.anchor || '', true); return; }
      if (a.dataset.anchor) { e.preventDefault(); if (!a.classList.contains('mdanchor')) { VS.back.push({ path: VS.path, anchor: VS.anchor || '' }); VS.fwd = []; backB.disabled = false; fwdB.disabled = true; } VS.anchor = a.dataset.anchor; remember(VS.path, VS.anchor); scrollToAnchor(a.dataset.anchor); return; }
      if (a.dataset.ext) {
        // https links go out through the app's own route for web links (a new window that the
        // desktop app hands to the system browser). Anything else is shown with a copy button.
        if (/^https:\/\//i.test(a.dataset.ext)) return;
        e.preventDefault();
        showUrl(a, a.dataset.ext);
      }
    });
    function showUrl(anchorEl, url) {
      const old = art.querySelector('.urlnote'); if (old) old.remove();
      const note = h('span.urlnote', { role: 'status' }, h('span.mono', url), App().btn('Copy', () => copyText(url), 'text small', 'doc'), h('button.hbtn.small', { type: 'button', 'aria-label': 'Close', onclick: () => note.remove() }, ic('x', 14)));
      anchorEl.after(note);
      note.querySelector('button').focus();
    }

    const view = h('div.docs', { onkeydown: (e) => { if (e.altKey && e.key === 'ArrowLeft') { e.preventDefault(); step(-1); } if (e.altKey && e.key === 'ArrowRight') { e.preventDefault(); step(1); } } },
      h('aside.docside.card', h('div.row.tight.dochead', { style: { alignItems: 'center' } }, h('b', 'Articles'), h('span.grow'), infoButton('docs.search')), q.el, summary, list),
      h('section.docmain.card', h('div.docbar', backB, fwdB, crumbs, h('span.grow'), hitNav), h('div.docbody', art, tocBox)));
    view.addEventListener('auxclick', (e) => { if (e.button === 3) step(-1); if (e.button === 4) step(1); });
    A.shell('Documentation', 'The aws-nuke documentation, bundled with the app. It works offline.', [view]);

    const want = VS.pendingOpen || (VS.path ? { path: VS.path, anchor: VS.anchor } : lastRead()) || { path: docs[0].path, anchor: '' };
    if (VS.pendingOpen && VS.path && VS.path !== VS.pendingOpen.path) { VS.back.push({ path: VS.path, anchor: VS.anchor || '' }); VS.fwd = []; }
    VS.pendingOpen = null;
    open(byPath.has(want.path) ? want.path : docs[0].path, want.anchor || '', false);
    if (VS.focusSearch) { VS.focusSearch = false; q.focus(); }
  }

  // Command palette entries: search the documentation, and every article by title.
  function commands() {
    const out = [{ icon: 'search', label: 'Search the documentation', keys: 'docs help manual find', run: () => { VS.focusSearch = true; App().go('docs'); } }];
    for (const d of DOCS || []) out.push({ group: 'Documentation', icon: 'doc', label: d.title, keys: `${d.section} ${d.path}`, run: () => openDoc(d.path), hint: d.section });
    if (window.Extensions) out.push(...window.Extensions.commands());
    return out;
  }
  // Articles are fetched quietly once so the palette can list them.
  setTimeout(() => { load().catch(() => {}); }, 2500);

  window.Help = { infoButton, decorate, above, settingMore, settingInfo, provenance, docsView, openDoc, commands, playground, INFO: EX.INFO, SETTINGS: EX.SETTINGS };
})();
