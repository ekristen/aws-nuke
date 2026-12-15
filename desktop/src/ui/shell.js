'use strict';
// App shell: tabs, the Ctrl+Shift+F command palette, right-click menus, the notification centre,
// search bars with a visual regex builder, control-room instruments, languages and personality,
// the first-run setup wizard and the guided tour.
(function () {
  const { h, ic } = window.UI;
  const App = () => window.App;
  const prefs = () => App().S.prefs;
  const save = () => App().savePrefs();

  // ---------- Languages: English, Cantonese, or both side by side ----------
  const YUE = {
    Home: '主頁', 'AWS sign-in': 'AWS 登入', 'Config studio': '設定工作室', 'Resource types': '資源類型', Run: '執行', Results: '結果', History: '紀錄',
    'Full nuke': '全面核爆', 'Account states': '帳戶狀態', Servers: '伺服器', Dependencies: '依賴項目', Settings: '設定', 'Mission control': '指揮中心',
    Next: '下一步', Back: '上一步', 'Skip this step': '跳過呢步', Close: '關閉', Finish: '搞掂', 'Take a tour': '睇下導覽', 'Command palette': '指令面板',
    Notifications: '通知', Help: '幫助', 'Search this page': '搜尋呢頁', 'Open every tab': '打開所有分頁', 'New tab': '新分頁', 'Clear all': '全部清除', 'Local time': '本地時間', Account: '帳戶', 'Status console': '狀態控制台', 'Status lights': '狀態燈', 'Signed in': '已登入', 'Launch code': '發射密碼', 'Code lock': '密碼鎖', Idle: '待命', 'Dry run': '試行', 'Real run': '真刪', 'Battle lock': '戰場鎖', 'Web app': '網頁版', Desktop: '桌面版', Found: '搵到', Ready: '準備好', Missing: '唔見咗', 'Check again': '再檢查', 'Status console on every screen': '每頁都有狀態控制台',
    'Language and personality': '語言同性格', 'Help and setup': '幫助同設定', Language: '語言', 'Funny level': '搞笑程度', 'Emoji in messages': '訊息加 emoji',
    'Run setup again': '重新設定', 'Tour this screen': '導覽呢個畫面', 'Keyboard shortcuts': '鍵盤快捷鍵', 'Copy row': '複製呢行', 'Copy this cell': '複製呢格',
    'Search for this': '搜尋呢個', 'Regex builder': '正則表達式積木', 'Add block': '加積木', 'Ignore case': '唔理大細楷', 'Whole name': '成個名',
    'Live preview': '即時預覽', 'Starts with': '開頭係', 'Ends with': '結尾係', Text: '文字', 'Any text': '任何文字', Digits: '數字', 'One of': '其中一個', Optional: '可有可無',
    Clear: '清除', Use: '用呢個', 'Settings, changed right here': '喺度直接改設定', 'Go to': '去', Commands: '指令', Sections: '段落',
  };
  function t(s) {
    const lang = window.Personal && window.Personal.schoolOn() ? 'en' : (prefs && App() && prefs().lang) || 'en';
    if (lang === 'en' || !YUE[s]) return s;
    return lang === 'yue' ? YUE[s] : `${s} · ${YUE[s]}`;
  }
  window.UI.t = t;

  // ---------- Personality: funny level and emoji, applied to every notification ----------
  const FLAVOR = {
    1: ['', ' Nice.', ' Done and dusted.'],
    2: [' Chicken dinner.', ' Smooth like milk tea.', ' Nobody panicked.'],
    3: [' Boom. Responsibly.', ' The control room applauds.', ' Somebody get this operator a pineapple bun.'],
  };
  const EMOJI = [[/finished|saved|installed|done|ok/i, '✅'], [/cancel|stop/i, '🛑'], [/error|fail|wrong|not valid|blocked/i, '⚠️'], [/copied/i, '📋'], [/tab/i, '🗂️'], [/./, '💥']];
  window.UI.flavor = (text, kind) => {
    const p = (App() && prefs()) || {};
    let out = text;
    if (window.Personal && window.Personal.schoolOn()) return out;
    const lvl = Number(p.funny || 0);
    if (lvl > 0 && /finished|saved|installed/i.test(text) && kind !== 'plain') { const list = FLAVOR[lvl]; out += list[Math.floor(Math.random() * list.length)]; }
    if (p.emoji && kind !== 'plain') { const e = EMOJI.find(([re]) => re.test(text)); out = `${e[1]} ${out}`; }
    return out;
  };

  // ---------- Notification centre ----------
  const notes = JSON.parse(sessionStorage.getItem('notes') || '[]');
  let unread = Number(sessionStorage.getItem('unread') || 0);
  document.addEventListener('app-note', (e) => {
    notes.unshift(e.detail); notes.length = Math.min(notes.length, 60); unread += 1;
    sessionStorage.setItem('notes', JSON.stringify(notes)); sessionStorage.setItem('unread', String(unread));
    const b = document.getElementById('bellbtn'); if (b) { b.dataset.count = String(unread); b.classList.remove('ping'); void b.offsetWidth; b.classList.add('ping'); }
  });
  function toneOf(text) { return /error|fail|wrong|not valid|expired|blocked|locked/i.test(text) ? 'err' : /finished|saved|installed|done/i.test(text) ? 'ok' : ''; }
  function openNotes() {
    unread = 0; sessionStorage.setItem('unread', '0');
    const b = document.getElementById('bellbtn'); if (b) b.dataset.count = '0';
    const list = h('div.ncentre');
    const draw = () => list.replaceChildren(...(notes.length ? notes.map((n) => h('div.ntoast.' + (toneOf(n.text) || 'info'), ic(toneOf(n.text) === 'err' ? 'alert' : toneOf(n.text) === 'ok' ? 'check' : 'bolt', 18), h('div', h('b', n.text), h('span.muted.small', window.UI.time(n.at))))) : [h('p.muted', 'Nothing yet. Runs, saves and warnings show up here.')]));
    draw();
    list.addEventListener('notes-changed', draw);
    popover('#bellbtn', h('div.npanel', { role: 'dialog', 'aria-label': t('Notifications') },
      h('div.row.tight', { style: { alignItems: 'center' } }, h('h2', { style: { margin: 0 } }, t('Notifications')), h('span.grow'), h('button.btn.text.small', { type: 'button', onclick: () => { notes.length = 0; sessionStorage.setItem('notes', '[]'); draw(); } }, t('Clear all'))), list));
  }

  // A floating panel anchored under a header button. Esc or a click outside closes it.
  let openPop = null;
  function closePop() { if (openPop) { openPop.remove(); openPop = null; } }
  function popover(anchorSel, el) {
    closePop();
    const a = document.querySelector(anchorSel);
    const r = a ? a.getBoundingClientRect() : { right: window.innerWidth - 20, bottom: 70 };
    const wrap = h('div.popwrap', { style: { top: `${r.bottom + 10}px`, right: `${Math.max(12, window.innerWidth - r.right)}px` } }, el);
    document.body.append(wrap);
    openPop = wrap;
    const f = wrap.querySelector('button, input, [tabindex]'); if (f) f.focus();
    return wrap;
  }
  document.addEventListener('pointerdown', (e) => { if (openPop && !openPop.contains(e.target) && !e.target.closest('.hbtn')) closePop(); });

  // ---------- Search bar with a visual regex builder ----------
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const BLOCKS = {
    start: { label: 'Starts with', sym: '^', re: () => '^' },
    text: { label: 'Text', sym: 'abc', input: 'EC2', re: (b) => esc(b.v || '') },
    any: { label: 'Any text', sym: '.*', re: () => '.*' },
    digits: { label: 'Digits', sym: '0-9', re: () => '\\d+' },
    oneof: { label: 'One of', sym: '( | )', input: 'Instance, Volume', re: (b) => `(${(b.v || '').split(',').map((x) => esc(x.trim())).filter(Boolean).join('|')})` },
    opt: { label: 'Optional', sym: '?', re: () => '?' },
    end: { label: 'Ends with', sym: '$', re: () => '$' },
  };
  function blocksToRegex(blocks) {
    let out = '';
    let prev = '';
    for (const b of blocks) {
      const def = BLOCKS[b.k];
      if (b.k === 'opt') { if (prev) { out = out.slice(0, out.length - prev.length) + `(?:${prev})?`; prev = ''; } continue; }
      prev = def.re(b);
      out += prev;
    }
    return out;
  }
  // searchx({ placeholder, sample: () => [texts], onchange }) -> { el, test(text), value() }
  function searchx(opts = {}) {
    const st = { regex: false, icase: true, whole: false, blocks: [] };
    const input = h('input', { type: 'search', placeholder: opts.placeholder || 'Search', 'aria-label': opts.label || opts.placeholder || 'Search', spellcheck: 'false' });
    const hits = h('span.hits', { 'aria-live': 'polite' });
    const aa = h('button.rxkey', { type: 'button', 'aria-pressed': 'false', title: 'Match case', onclick: () => { st.icase = !st.icase; aa.classList.toggle('on', !st.icase); aa.setAttribute('aria-pressed', String(!st.icase)); fire(); } }, 'Aa');
    const rx = h('button.rxkey', { type: 'button', 'aria-pressed': 'false', 'aria-expanded': 'false', title: t('Regex builder'), onclick: () => setRegex(!st.regex) }, '.*  Regex');
    const bar = h('div.searchx', ic('search', 18), input, hits, aa, rx);
    const builder = h('div.rxb', { role: 'group', 'aria-label': t('Regex builder'), hidden: true });
    const el = h('div.searchwrap', bar, builder);
    let matcher = () => true;
    function compile() {
      const q = input.value;
      bar.classList.remove('bad');
      if (!q) return () => true;
      if (!st.regex) { const f = st.icase ? q.toLowerCase() : q; return (s) => (st.icase ? String(s).toLowerCase() : String(s)).includes(f); }
      try { const re = new RegExp(st.whole ? `^(?:${q})$` : q, st.icase ? 'i' : ''); return (s) => re.test(String(s)); } catch { bar.classList.add('bad'); return () => false; }
    }
    function fire() {
      matcher = compile();
      if (!builder.hidden) drawBuilder();
      if (opts.onchange) opts.onchange();
      if (opts.count) { const c = opts.count(); hits.textContent = input.value ? (bar.classList.contains('bad') ? 'Pattern not valid' : `${c[0]} of ${c[1]}`) : ''; }
    }
    function setRegex(on) {
      st.regex = on; rx.classList.toggle('on', on); rx.setAttribute('aria-pressed', String(on)); rx.setAttribute('aria-expanded', String(on));
      builder.hidden = !on; if (on) drawBuilder(); fire();
    }
    function fromBlocks() { input.value = blocksToRegex(st.blocks); fire(); }
    function drawBuilder() {
      const chips = st.blocks.map((b, i) => {
        const def = BLOCKS[b.k];
        const kids = [h('i', def.sym), t(def.label)];
        if (def.input !== undefined) kids.push(h('input.blkin', { value: b.v || '', 'aria-label': `${t(def.label)} value`, size: Math.max(4, (b.v || '').length), oninput: (e) => { b.v = e.target.value; e.target.size = Math.max(4, b.v.length); input.value = blocksToRegex(st.blocks); matcher = compile(); if (opts.onchange) opts.onchange(); drawPreview(); } }));
        kids.push(h('button.blkx', { type: 'button', 'aria-label': `Remove ${t(def.label)}`, onclick: () => { st.blocks.splice(i, 1); fromBlocks(); } }, ic('x', 12)));
        const chip = h('span.blk', { draggable: 'true', title: `${t(def.label)}: ${def.re(Object.assign({ v: def.input }, b))}` }, ...kids);
        chip.addEventListener('dragstart', (e) => e.dataTransfer.setData('text/plain', String(i)));
        chip.addEventListener('dragover', (e) => e.preventDefault());
        chip.addEventListener('drop', (e) => { e.preventDefault(); const from = Number(e.dataTransfer.getData('text/plain')); const [m] = st.blocks.splice(from, 1); st.blocks.splice(i, 0, m); fromBlocks(); });
        chip.addEventListener('keydown', (e) => { if (e.altKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) { const j = i + (e.key === 'ArrowLeft' ? -1 : 1); if (j < 0 || j >= st.blocks.length) return; [st.blocks[i], st.blocks[j]] = [st.blocks[j], st.blocks[i]]; fromBlocks(); } });
        return chip;
      });
      const quick = Object.entries(BLOCKS).map(([k, def]) => h('button.chip', { type: 'button', onclick: () => { st.blocks.push({ k, v: def.input }); fromBlocks(); } }, ic('plus', 14), t(def.label)));
      const flags = h('div.flags', window.UI.toggle(t('Ignore case'), st.icase, (v) => { st.icase = v; aa.classList.toggle('on', !v); fire(); }), window.UI.toggle(t('Whole name'), st.whole, (v) => { st.whole = v; fire(); }));
      builder.replaceChildren(
        h('div.row.tight', { style: { alignItems: 'center', gap: '12px' } }, h('b', t('Regex builder')), h('span.muted.small', 'Click blocks to add them, drag to reorder (or Alt+arrows), or type a pattern straight into the search bar.'), h('span.grow'),
          h('button.btn.text.small', { type: 'button', onclick: () => { st.blocks = []; input.value = ''; fire(); } }, t('Clear'))),
        h('div.blocks', chips.length ? chips : h('span.muted.small', 'No blocks yet. Start with “Starts with” or “Text”.')),
        h('div.row.tight', { style: { gap: '8px', flexWrap: 'wrap', alignItems: 'center' } }, h('span.muted.small', `${t('Add block')}:`), ...quick),
        h('div.row.tight', { style: { gap: '14px', alignItems: 'center', marginTop: '10px' } }, h('div.pattern', { style: { flex: 1 } }, input.value || '(empty pattern matches everything)'), flags),
        h('div.preview', { 'aria-live': 'polite' }));
      drawPreview();
    }
    function drawPreview() {
      const box = builder.querySelector('.preview'); if (!box) return;
      const pat = builder.querySelector('.pattern'); if (pat) pat.textContent = input.value || '(empty pattern matches everything)';
      const sample = (opts.sample ? opts.sample() : []).slice(0, 10);
      let re = null;
      try { re = input.value ? new RegExp(st.whole ? `^(?:${input.value})$` : input.value, st.icase ? 'i' : '') : null; } catch { box.replaceChildren(h('div.err-text', 'This pattern is not valid yet. Keep building, or remove the last block.')); return; }
      box.replaceChildren(h('div.muted.small', `${t('Live preview')} (${sample.length})`), ...sample.map((s) => {
        if (!re) return h('div.m', s);
        const m = re.exec(s);
        if (!m) return h('div.n', s);
        return h('div.m', s.slice(0, m.index), h('mark', m[0] || ' '), s.slice(m.index + m[0].length));
      }));
    }
    input.addEventListener('input', fire);
    input.addEventListener('keydown', (e) => { if (e.key === 'Escape' && input.value) { e.stopPropagation(); input.value = ''; fire(); } });
    return { el, input, test: (s) => matcher(s), value: () => input.value, set: (v) => { input.value = v; fire(); }, focus: () => input.focus(), refresh: fire };
  }
  window.UI.searchx = searchx;

  // Search bar with a regex builder that filters the children of any list in place.
  // Children match on data-q when set, else on their visible text. The last search per key
  // is remembered for the session so a redraw keeps it.
  const listMemo = {};
  function listSearch(placeholder, wrap, key) {
    const kids = () => [...wrap.children].filter((c) => c.tagName !== 'DATALIST');
    const textOf = (el) => el.dataset.q || el.textContent.replace(/\s+/g, ' ').trim();
    let shown = 0;
    let total = 0;
    const apply = () => {
      if (key) listMemo[key] = q.value();
      shown = 0; total = 0;
      for (const c of kids()) { total++; const ok = !q.value() || q.test(textOf(c)); c.classList.toggle('search-hidden', !ok); if (ok) shown++; }
    };
    const q = searchx({ placeholder, sample: () => kids().map(textOf).slice(0, 10), onchange: apply, count: () => { apply(); return [shown, total]; } });
    if (key && listMemo[key]) q.input.value = listMemo[key];
    apply();
    return q.el;
  }
  window.UI.listSearch = listSearch;

  // Page search in every header: filters the sections and rows on the current screen.
  function pageSearch() {
    let lastTotal = 0;
    const s = searchx({
      placeholder: 'Search this page', label: t('Search this page'),
      sample: () => [...document.querySelectorAll('#content .card h2, #content tbody tr')].slice(0, 10).map((x) => x.textContent.trim().slice(0, 80)),
      onchange: () => {
        const cards = [...document.querySelectorAll('#content .card')];
        let shown = 0;
        for (const c of cards) {
          const rows = [...c.querySelectorAll('tbody tr')];
          let rowHit = false;
          for (const r of rows) { const ok = s.test(r.textContent); r.classList.toggle('search-hidden', !ok); rowHit = rowHit || ok; }
          const ok = s.test(c.textContent) || rowHit;
          c.classList.toggle('search-hidden', !ok);
          if (ok) shown += 1;
        }
        lastTotal = cards.length;
        s.shown = shown;
      },
      count: () => [s.shown || 0, lastTotal],
    });
    s.el.id = 'pagesearch';
    s.el.classList.add('compact');
    return s;
  }

  // ---------- Tabs ----------
  function tabState() {
    const p = prefs();
    const all = App().NAV.map((n) => n[0]);
    if (!Array.isArray(p.tabs)) { p.tabs = all.slice(); p.tabsOffered = all.slice(); save(); }
    const offered = new Set(p.tabsOffered || []);
    const fresh = all.filter((r) => !offered.has(r));
    if (fresh.length) { p.tabs.push(...fresh); p.tabsOffered = [...offered, ...fresh]; save(); }
    p.tabs = p.tabs.filter((r) => all.includes(r));
    return p.tabs;
  }
  const labelOf = (r) => { const n = App().NAV.find((x) => x[0] === r); return n ? t(n[2]) : r; };
  const iconOf = (r) => { const n = App().NAV.find((x) => x[0] === r); return n ? n[1] : 'doc'; };
  function closeTab(r) {
    const tabs = tabState();
    const i = tabs.indexOf(r); if (i < 0) return;
    tabs.splice(i, 1); save();
    if (App().S.route === r) App().go(tabs[Math.min(i, tabs.length - 1)] || 'home');
    else redrawTabs();
  }
  function openEvery() { const p = prefs(); p.tabs = App().NAV.map((n) => n[0]); save(); redrawTabs(); window.UI.toast('Every tab is open again.'); }
  function tabstrip() {
    const tabs = tabState();
    const cur = App().S.route;
    const strip = h('div.tabstrip#tabstrip', { role: 'tablist', 'aria-label': 'Open screens' },
      tabs.map((r) => h('div.tab' + (r === cur ? '.on' : '') + (r === 'fullnuke' ? '.hot' : ''), { role: 'tab', tabindex: r === cur ? '0' : '-1', 'aria-selected': String(r === cur), 'data-tab': r, onclick: (e) => { if (!e.target.closest('.x')) App().go(r); }, onauxclick: (e) => { if (e.button === 1) closeTab(r); }, onkeydown: (e) => tabKeys(e, r) },
        h('i.led'), ic(iconOf(r), 15), h('span.tlbl', labelOf(r)), h('button.x', { type: 'button', tabindex: '-1', 'aria-label': `${t('Close')} ${labelOf(r)}`, onclick: () => closeTab(r) }, ic('x', 13)))),
      h('button.newtab', { type: 'button', 'aria-label': t('New tab'), title: t('New tab'), onclick: newTabMenu }, ic('plus', 16)));
    setTimeout(() => { const on = strip.querySelector('.tab.on'); if (on) on.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }, 0);
    return strip;
  }
  function tabKeys(e, r) {
    const tabs = tabState(); const i = tabs.indexOf(r);
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { e.preventDefault(); const n = tabs[(i + (e.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length]; App().go(n).then(() => { const el = document.querySelector(`[data-tab="${n}"]`); if (el) el.focus(); }); }
    if (e.key === 'Delete') closeTab(r);
  }
  function redrawTabs() { const old = document.getElementById('tabstrip'); if (old) old.replaceWith(tabstrip()); }
  function newTabMenu() {
    const open = new Set(tabState());
    const closed = App().NAV.filter((n) => !open.has(n[0]));
    const items = [...closed.map((n) => ({ icon: n[1], label: t(n[2]), run: () => { tabState().push(n[0]); save(); App().go(n[0]); } })), { sep: true }, { icon: 'grid', label: t('Open every tab'), run: openEvery }];
    if (!closed.length) items.unshift({ icon: 'check', label: 'Every screen is already open', disabled: true });
    const b = document.querySelector('.newtab').getBoundingClientRect();
    menu(items, b.left, b.bottom + 6);
  }
  function opened(route) { const tabs = tabState(); if (!tabs.includes(route)) { tabs.push(route); save(); } }

  // ---------- Right-click menus ----------
  let openMenu = null;
  function closeMenu() { if (openMenu) { openMenu.remove(); openMenu = null; } }
  function menu(items, x, y) {
    closeMenu();
    // Shortcuts come from the shared registry (window.Keys), in this platform's notation, right-aligned.
    const K = window.Keys;
    const sc = (it) => it.shortcut || it.keys || null;
    const el = h('div.ctxmenu', { role: 'menu' }, items.map((it) => (it.sep ? h('hr') : h('button.mi' + (it.danger ? '.danger' : ''), { type: 'button', role: 'menuitem', disabled: !!it.disabled, 'aria-keyshortcuts': sc(it) && K ? K.aria(sc(it)) || null : null, onclick: () => { closeMenu(); it.run && it.run(); } }, ic(it.icon || 'doc', 16), h('span.grow', it.label), sc(it) ? h('span.kbd', { 'aria-hidden': 'true' }, K ? K.label(sc(it)) : sc(it)) : null))));
    document.body.append(el);
    const r = el.getBoundingClientRect();
    el.style.left = `${Math.min(x, window.innerWidth - r.width - 10)}px`;
    el.style.top = `${Math.min(y, window.innerHeight - r.height - 10)}px`;
    openMenu = el;
    const btns = [...el.querySelectorAll('.mi:not([disabled])')];
    if (btns[0]) btns[0].focus();
    el.addEventListener('keydown', (e) => {
      const i = btns.indexOf(document.activeElement);
      if (e.key === 'ArrowDown') { e.preventDefault(); btns[(i + 1) % btns.length].focus(); }
      if (e.key === 'ArrowUp') { e.preventDefault(); btns[(i - 1 + btns.length) % btns.length].focus(); }
      if (e.key === 'Escape') { e.preventDefault(); closeMenu(); }
    });
  }
  document.addEventListener('pointerdown', (e) => { if (openMenu && !openMenu.contains(e.target)) closeMenu(); });
  const copy = (text) => { (navigator.clipboard ? navigator.clipboard.writeText(text) : Promise.reject()).then(() => window.UI.toast('Copied.'), () => window.UI.toast('Copy is not allowed here.')); };
  function searchFor(text, from) {
    const box = (from && from.closest('.card') && from.closest('.card').querySelector('.searchwrap input')) || document.querySelector('#pagesearch input');
    if (box) { box.value = text; box.dispatchEvent(new Event('input')); box.focus(); }
  }
  function contextItems(target) {
    const row = target.closest('tbody tr');
    const cell = target.closest('td');
    const card = target.closest('.card');
    const items = [];
    if (row) {
      lastRow = row;
      items.push({ icon: 'doc', label: t('Copy row'), shortcut: 'copyRow', run: () => copy([...row.cells].map((c) => c.textContent.trim()).join('\t')) });
      if (cell && cell.textContent.trim()) {
        items.push({ icon: 'doc', label: t('Copy this cell'), run: () => copy(cell.textContent.trim()) });
        items.push({ icon: 'search', label: `${t('Search for this')}: ${cell.textContent.trim().slice(0, 28)}`, run: () => searchFor(cell.textContent.trim(), row) });
      }
      items.push({ sep: true });
    }
    if (card) {
      const title = card.querySelector('h2');
      if (title) items.push({ icon: 'eye', label: `Copy section name: ${title.textContent.trim().slice(0, 28)}`, run: () => copy(title.textContent.trim()) });
    }
    items.push(...(window.Look ? window.Look.contextItems(target) : []));
    items.push(...(window.Tools ? window.Tools.contextItems(target) : []));
    items.push(...(window.Locks ? window.Locks.contextItems(target) : []));
    items.push({ icon: 'search', label: t('Search this page'), shortcut: 'pageSearch', safe: true, run: () => { const i = document.querySelector('#pagesearch input'); if (i) i.focus(); } });
    items.push({ icon: 'bolt', label: t('Command palette'), shortcut: 'palette', safe: true, run: palette });
    items.push({ icon: 'eye', label: t('Tour this screen'), shortcut: 'screenTour', safe: true, run: screenTour });
    return window.Locks ? window.Locks.guardItems(target, items) : items;
  }
  // The row the last right-click or click landed on, for the Copy row shortcut.
  let lastRow = null;
  document.addEventListener('pointerdown', (e) => { const r = e.target.closest && e.target.closest('#content tbody tr'); if (r) lastRow = r; });
  document.addEventListener('contextmenu', (e) => {
    if (e.target.closest('input, textarea, select, .ctxmenu')) return;
    if (!e.target.closest('#app')) return;
    e.preventDefault();
    menu(contextItems(e.target), e.clientX, e.clientY);
  });

  // ---------- Command palette (Ctrl+Shift+F) ----------
  const SECTION_SEEDS = {
    home: ['Account', 'Last run', 'Safety', 'How a run works'], run: ['Dry run', 'Real run'], fullnuke: ['What stays', 'Step 1: full dry run', 'Step 2: launch code', 'Step 3: launch'],
    states: ['Save the current state', 'Profiles for this account'], settings: ['Launch code', 'Look', 'Language and personality', 'Help and setup'], servers: ['Docker web app', 'Appliance image', 'Deployment app'],
  };
  function sectionIndex() { return Object.assign({}, SECTION_SEEDS, JSON.parse(localStorage.getItem('sections') || '{}')); }
  function rememberSections(route) {
    const titles = [...document.querySelectorAll('#content .card > h2')].map((x) => x.textContent.trim()).filter(Boolean);
    if (!titles.length) return;
    const all = JSON.parse(localStorage.getItem('sections') || '{}');
    all[route] = [...new Set(titles)].slice(0, 30);
    localStorage.setItem('sections', JSON.stringify(all));
  }
  async function teleport(route, title) {
    await App().go(route);
    const hit = [...document.querySelectorAll('#content .card > h2')].find((x) => x.textContent.trim() === title);
    if (!hit) return;
    const c = hit.closest('.card');
    c.scrollIntoView({ block: 'center', behavior: prefs().reduceMotion ? 'auto' : 'smooth' });
    c.classList.remove('teleport'); void c.offsetWidth; c.classList.add('teleport');
    const f = c.querySelector('button, input, select, [tabindex]'); if (f) f.focus({ preventScroll: true });
  }
  function settingControls() {
    const p = prefs();
    const redraw = () => { save(); if (App().S.route === 'settings') App().VIEWS.settings(); else App().go(App().S.route); };
    return [
      { label: 'Theme', keys: 'theme dark light', control: () => window.UI.seg([['dark', 'Dark'], ['light', 'Light']], p.theme === 'light' ? 'light' : 'dark', (v) => { p.theme = v; save(); }, 'Theme') },
      { label: 'Status console', keys: 'console lamps lights clock readout strip', control: () => window.UI.toggle('', prefs().consoleStrip !== false, (v) => { prefs().consoleStrip = v; save(); consoleStrip(App().S.route); }) },
      { label: 'Reduce motion', keys: 'motion animation calm', control: () => window.UI.toggle('', !!p.reduceMotion, (v) => { p.reduceMotion = v; save(); }) },
      { label: 'Density', keys: 'compact comfortable', control: () => window.UI.seg([['comfortable', 'Comfortable'], ['compact', 'Compact']], p.density || 'comfortable', (v) => { p.density = v; save(); }, 'Density') },
      { label: t('Language'), keys: 'language cantonese english both 廣東話', control: () => window.UI.seg([['en', 'English'], ['yue', '廣東話'], ['both', 'Both']], p.lang || 'en', (v) => { p.lang = v; redraw(); }, 'Language') },
      { label: t('Funny level'), keys: 'funny humour humor jokes', control: () => window.UI.seg([['0', 'Off'], ['1', 'Mild'], ['2', 'Cheeky'], ['3', 'Wild']], String(p.funny || 0), (v) => { p.funny = Number(v); save(); }, 'Funny level') },
      { label: t('Emoji in messages'), keys: 'emoji', control: () => window.UI.toggle('', !!p.emoji, (v) => { p.emoji = v; save(); }) },
      { label: 'Action sounds', keys: 'sound audio cue mute', control: () => window.UI.toggle('', p.sounds !== false, (v) => { p.sounds = v; save(); }) },
      { label: 'Spoken narrator', keys: 'narrator speech voice read aloud', control: () => window.UI.toggle('', !!p.narrate, (v) => { p.narrate = v; save(); if (!v && window.speechSynthesis) window.speechSynthesis.cancel(); }) },
      ...[['focus', 'Focus mode'], ['lowstim', 'Low stimulation'], ['time', 'Time awareness'], ['one', 'One thing at a time'], ['momentum', 'Momentum']].map(([k, label]) => ({ label, keys: `adhd focus ${k}`, control: () => window.UI.toggle('', !!(p.adhd && p.adhd[k]), (v) => { p.adhd = p.adhd || {}; p.adhd[k] = v; save(); redraw(); }) })),
      { label: 'Accent colour', keys: 'accent colour color', control: () => window.UI.swatches(['#FFB300', '#FF3D00', '#39FF88', '#D0BCFF', '#00E5FF'], p.accent || '#FFB300', (c) => { p.accent = c; save(); }) },
    ];
  }
  function paletteIndex() {
    const A = App();
    const items = [];
    for (const s of settingControls()) items.push({ group: t('Settings, changed right here'), icon: 'gear', label: s.label, keys: s.keys, control: s.control });
    for (const [r, i, label] of A.NAV) items.push({ group: t('Go to'), icon: i, label: t(label), keys: label, run: () => A.go(r) });
    const idx = sectionIndex();
    for (const [r, titles] of Object.entries(idx)) for (const title of titles) items.push({ group: t('Sections'), icon: iconOf(r), label: `${labelOf(r)} › ${title}`, run: () => teleport(r, title), hint: 'jumps to the exact section' });
    items.push(
      { group: t('Commands'), icon: 'play', label: 'Start a dry run', keys: 'scan', run: () => A.go('run').then(() => A.startRun('dry')).catch((e) => window.UI.toast(e.message)) },
      { group: t('Commands'), icon: 'eye', label: t('Take a tour'), keys: 'help tour', run: () => tour() },
      { group: t('Commands'), icon: 'eye', label: t('Tour this screen'), keys: 'help', shortcut: 'screenTour', run: screenTour },
      { group: t('Commands'), icon: 'reset', label: t('Run setup again'), keys: 'onboarding wizard', run: () => wizard(0) },
      { group: t('Commands'), icon: 'grid', label: t('Open every tab'), keys: 'tabs', run: openEvery },
      { group: t('Commands'), icon: 'bolt', label: t('Notifications'), keys: 'bell', run: openNotes },
      { group: t('Commands'), icon: 'terminal', label: t('Keyboard shortcuts'), keys: 'keys', run: shortcuts },
      ...(window.Extras ? window.Extras.commands().map((c) => Object.assign({ group: t('Commands') }, c)) : []),
      ...(window.Tools ? window.Tools.commands().map((c) => Object.assign({ group: t('Commands') }, c)) : []),
      { group: t('Commands'), icon: 'search', label: t('Search this page'), keys: 'find filter regex', shortcut: 'pageSearch', run: () => { const i = document.querySelector('#pagesearch input'); if (i) i.focus(); } },
      ...(window.Help ? window.Help.commands().map((c) => Object.assign({ group: t('Commands') }, c)) : []),
      ...(window.Schedule ? window.Schedule.commands().map((c) => Object.assign({ group: t('Commands') }, c)) : []),
      ...(window.Locks ? window.Locks.commands().map((c) => Object.assign({ group: t('Commands') }, c)) : []),
    );
    return items;
  }
  let palOpen = null;
  function palette() {
    if (palOpen) { palOpen.querySelector('input').focus(); return; }
    const items = paletteIndex();
    const input = h('input', { placeholder: 'Type a screen, section, setting or command', 'aria-label': t('Command palette'), role: 'combobox', 'aria-expanded': 'true', 'aria-controls': 'pal-list' });
    const list = h('div#pal-list', { role: 'listbox' });
    let sel = 0; let shown = [];
    const mark = (label, q) => { const i = q ? label.toLowerCase().indexOf(q) : -1; return i < 0 ? label : [label.slice(0, i), h('mark', label.slice(i, i + q.length)), label.slice(i + q.length)]; };
    function draw() {
      const q = input.value.trim().toLowerCase();
      shown = items.filter((it) => !q || `${it.label} ${it.keys || ''} ${it.group}`.toLowerCase().includes(q)).slice(0, 40);
      sel = Math.min(sel, Math.max(0, shown.length - 1));
      let last = '';
      const kids = [];
      shown.forEach((it, i) => {
        if (it.group !== last) { kids.push(h('div.pgroup', it.group)); last = it.group; }
        kids.push(h('div.pitem' + (i === sel ? '.on' : ''), { role: 'option', id: `pal-${i}`, 'aria-selected': String(i === sel), 'aria-keyshortcuts': it.shortcut && window.Keys && window.Keys.has(it.shortcut) ? window.Keys.aria(it.shortcut) : null, onclick: (e) => { if (it.control && e.target.closest('.pctl')) return; choose(i); }, onpointermove: () => { if (sel !== i) { sel = i; draw(); } } },
          ic(it.icon, 18), h('span.grow', mark(it.label, q)), it.control ? h('span.pctl', it.control()) : it.shortcut && window.Keys && window.Keys.has(it.shortcut) ? h('span.kbd', { 'aria-hidden': 'true' }, window.Keys.label(it.shortcut)) : it.hint ? h('small', it.hint) : null));
      });
      if (!shown.length) kids.push(h('div.pitem', h('span.muted', 'Nothing matches. Try another word.')));
      list.replaceChildren(...kids);
      input.setAttribute('aria-activedescendant', shown.length ? `pal-${sel}` : '');
      const on = list.querySelector('.pitem.on'); if (on) on.scrollIntoView({ block: 'nearest' });
    }
    function choose(i) { const it = shown[i]; if (!it) return; if (it.control) { const c = list.querySelector(`#pal-${i} .pctl button, #pal-${i} .pctl input`); if (c) c.focus(); return; } close(); it.run(); }
    function close() { palOpen.remove(); palOpen = null; }
    input.addEventListener('input', () => { sel = 0; draw(); });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown') { e.preventDefault(); sel = Math.min(shown.length - 1, sel + 1); draw(); }
      if (e.key === 'ArrowUp') { e.preventDefault(); sel = Math.max(0, sel - 1); draw(); }
      if (e.key === 'Enter') { e.preventDefault(); choose(sel); }
    });
    const box = h('div.palette', { role: 'dialog', 'aria-modal': 'true', 'aria-label': t('Command palette') }, h('div.phead', ic('search', 20), input, h('span.kbd', 'Esc')), list);
    palOpen = h('div.palwrap', { onclick: (e) => { if (e.target === palOpen) close(); }, onkeydown: (e) => { if (e.key === 'Escape') { e.preventDefault(); close(); } } }, box);
    document.body.append(palOpen);
    draw();
    input.focus();
  }

  // Every shortcut is listed from the registry, so the list, the menus and the keys never disagree.
  function shortcuts() {
    const K = window.Keys;
    const rows = K.list().filter((b) => b.label && !b.hidden).map((b) => [K.label(b.id), b.label]).concat([['Arrow keys on a tab', 'Move between tabs']]);
    const el = h('div.npanel', { role: 'dialog', 'aria-label': t('Keyboard shortcuts') }, h('h2', t('Keyboard shortcuts')), h('table', h('tbody', rows.map(([k, v]) => h('tr', h('td', h('span.kbd', k)), h('td', v))))));
    popover('#helpbtn', el);
  }

  // ---------- Keyboard shortcuts, registered once in window.Keys (keys.js) ----------
  const keyMenu = () => {
    const a = document.activeElement && document.activeElement !== document.body ? document.activeElement : document.querySelector('#content .card');
    if (!a) return;
    const r = a.getBoundingClientRect();
    menu(contextItems(a), r.left + 10, r.bottom);
  };
  const cycleTab = (d) => { const tabs = tabState(); const i = tabs.indexOf(App().S.route); App().go(tabs[(i + d + tabs.length) % tabs.length]); };
  const noSelection = () => !(window.getSelection && String(window.getSelection()).length);
  [
    { id: 'palette', combo: 'Mod+Shift+F', label: 'Command palette: every screen, section, setting and command', run: () => palette() },
    { id: 'pageSearch', combo: 'Mod+F', label: 'Search this page (with the regex builder)', when: () => !!document.querySelector('#pagesearch input'), run: () => { const i = document.querySelector('#pagesearch input'); i.focus(); i.select(); } },
    { id: 'nextTab', combo: 'Ctrl+Tab', label: 'Next tab', run: () => cycleTab(1) },
    { id: 'prevTab', combo: 'Ctrl+Shift+Tab', label: 'Previous tab', run: () => cycleTab(-1) },
    { id: 'closeTab', combo: 'Ctrl+Alt+W', label: 'Close this tab', run: () => closeTab(App().S.route) },
    { id: 'screenTour', combo: 'F1', label: 'Tour this screen', run: () => screenTour() },
    { id: 'contextMenu', combo: 'Shift+F10', label: 'Right-click menu for what has focus', run: keyMenu },
    { id: 'contextMenuKey', combo: 'Menu', label: 'Right-click menu for what has focus (Menu key)', run: keyMenu },
    { id: 'copyRow', combo: 'Mod+C', label: 'Copy the table row you last clicked, when no text is selected', when: () => !!(lastRow && lastRow.isConnected) && noSelection() && !(document.activeElement && document.activeElement.matches('input, textarea, select, [contenteditable]')), run: () => copy([...lastRow.cells].map((c) => c.textContent.trim()).join('\t')) },
    { id: 'editAppearance', combo: 'Ctrl+Shift+E', label: 'Edit the appearance of the focused element', owner: 'look.js' },
    { id: 'closeAll', combo: 'Escape', label: 'Close a menu, the palette or the tour', keepDefault: true, run: () => { closeMenu(); closePop(); } },
  ].forEach((b) => window.Keys.bind(b));

  // ---------- Control-room instruments for a run ----------
  function gauge(value, max, label, shown) {
    const p = max ? Math.max(0, Math.min(1, value / max)) : 0;
    return h('div.gauge', { role: 'meter', 'aria-label': label, 'aria-valuemin': '0', 'aria-valuemax': String(max), 'aria-valuenow': String(value) },
      h('div.arc'), h('div.needle', { style: { transform: `rotate(${-135 + p * 270 + 180}deg)` } }), h('div.hub'), h('div.gval', shown != null ? shown : String(value)), h('div.glbl', label));
  }
  function instruments(run, items, state, isLocked) {
    const c = (s) => items.filter((i) => i.state === s).length;
    const done = run.status === 'done';
    const gone = run.real ? c('removed') : c('would-remove');
    const settled = c('removed') + c('filtered') + c('failed') + (run.real ? 0 : c('would-remove'));
    const pct = done ? 100 : items.length ? Math.round((settled / items.length) * 100) : 0;
    const st = state || {};
    const lamp = (text, tone) => h('span' + (tone ? '.' + tone : ''), text);
    const full = run.meta.kind.startsWith('full-nuke');
    return h('div.instruments',
      h('div.gauges', gauge(items.length, Math.max(50, items.length), 'Scanned'), gauge(gone, Math.max(10, items.length), run.real ? 'Removed' : 'To delete'), gauge(pct, 100, 'Progress', `${pct}%`)),
      h('div.annun', { role: 'list', 'aria-label': 'Status lights' },
        lamp('Signed in', st.identity ? 'ok' : 'alarm'), lamp('CLI found', st.installed && st.installed.awsCli ? 'ok' : 'alarm'), lamp('aws-nuke', st.installed && st.installed.awsNuke ? 'ok' : 'alarm'), lamp(run.real ? 'Real run' : 'Dry run', run.real ? (done ? 'warn' : 'alarm') : 'ok'),
        lamp('Kept', c('filtered') ? 'ok' : ''), lamp('Blocked', c('failed') ? 'warn' : ''), lamp('Full nuke', full && run.real ? 'alarm' : ''), lamp('Battle lock', isLocked ? 'alarm' : ''),
        lamp('Launch code', st.launchCodeSet ? 'ok' : 'warn'), lamp('Code lock', st.lock && st.lock.lockedUntil > Date.now() ? 'alarm' : ''), lamp('Finished', done ? (run.done && run.done.code ? 'warn' : 'ok') : ''), lamp('Running', done ? '' : 'warn')));
  }

  // ---------- Settings cards ----------
  function settingsCards() {
    const A = App(); const p = prefs();
    const row = (label, ctl, help) => h('div', h('div', { style: { fontWeight: 700, marginBottom: '8px' } }, label), ctl, help ? h('div.muted.small', { style: { marginTop: '6px' } }, help) : null);
    const redraw = () => { save(); A.VIEWS.settings(); };
    return h('div.row',
      A.card(t('Language and personality'), h('div.stack',
        row(t('Language'), window.UI.seg([['en', 'English'], ['yue', '廣東話 Cantonese'], ['both', 'Both']], p.lang || 'en', (v) => { p.lang = v; redraw(); }, 'Language'), 'Both shows English with Cantonese beside it on menus, tabs and the setup screens.'),
        row(t('Funny level'), window.UI.dial([['0', 'Off'], ['1', 'Mild'], ['2', 'Cheeky'], ['3', 'Wild']], String(p.funny || 0), (v) => { p.funny = Number(v); save(); }, 'Funny level'), 'Adds a playful line to good news. Warnings always stay plain.'),
        window.UI.toggle(t('Emoji in messages'), !!p.emoji, (v) => { p.emoji = v; save(); }),
        window.UI.toggle(t('Status console on every screen'), p.consoleStrip !== false, (v) => { p.consoleStrip = v; save(); consoleStrip('settings'); }),
        h('div', A.btn('Try a sample message', () => window.UI.toast('Dry run finished.'), 'text small', 'bolt')))),
      A.card(t('Help and setup'), h('div.stack',
        h('p.muted', 'The tour points at the real controls one by one. Setup walks through language, look and safety again; your answers are kept.'),
        h('div.row.tight', { style: { gap: '10px', flexWrap: 'wrap' } },
          A.btn(t('Take a tour'), () => tour(), '', 'eye'), A.btn(t('Tour this screen'), screenTour, 'tonal', 'eye'), A.btn(t('Run setup again'), () => wizard(0), 'outline', 'reset'),
          A.btn(t('Open every tab'), openEvery, 'outline', 'grid'), A.btn(t('Keyboard shortcuts'), shortcuts, 'text', 'terminal')))));
  }

  // ---------- Header: page search, palette, notifications, help ----------
  function decorate({ main, top, route }) {
    main.prepend(tabstrip());
    const ps = pageSearch();
    const acct = top.querySelector('.acct');
    const tools = h('div.htools',
      ps.el,
      h('button.hbtn#palbtn', { type: 'button', title: `${t('Command palette')} (Ctrl+Shift+F)`, 'aria-label': t('Command palette'), onclick: palette }, ic('terminal', 19)),
      h('button.hbtn#bellbtn', { type: 'button', title: t('Notifications'), 'aria-label': t('Notifications'), 'data-count': String(unread), onclick: openNotes }, ic('bolt', 19)),
      h('button.hbtn#helpbtn', { type: 'button', title: t('Help'), 'aria-label': t('Help'), onclick: () => { const b = document.getElementById('helpbtn').getBoundingClientRect(); menu([{ icon: 'eye', label: t('Take a tour'), run: () => tour() }, { icon: 'eye', label: t('Tour this screen'), keys: 'F1', run: screenTour }, { icon: 'reset', label: t('Run setup again'), run: () => wizard(0) }, { icon: 'terminal', label: t('Keyboard shortcuts'), run: shortcuts }, { icon: 'doc', label: t('Documentation'), run: () => App().go('docs') }].concat(window.Extras ? [{ icon: 'list', label: t('Changelog'), run: () => window.Extras.changelog() }, { icon: 'bolt', label: 'Update status', run: () => window.Extras.openUpd() }] : []), b.left - 180, b.bottom + 6); } }, h('b', '?')));
    if (acct) top.insertBefore(tools, acct); else top.append(tools);
    consoleStrip(route);
    if (window.Help) window.Help.decorate(main);
    if (window.Personal) window.Personal.decorateScreen(route);
    if (window.Extras) window.Extras.afterScreen(route);
    setTimeout(() => rememberSections(route), 400);
  }

  // ---------- First-run setup wizard ----------
  const STEPS = [
    { title: 'How should the app talk to you?', body: (p, A) => h('div.stack',
      h('div', h('b', t('Language')), h('div', { style: { marginTop: '8px' } }, window.UI.seg([['en', 'English'], ['yue', '廣東話'], ['both', 'Both']], p.lang || 'en', (v) => { p.lang = v; save(); wizard(); }, 'Language'))),
      h('div', h('b', t('Funny level')), h('div', { style: { marginTop: '8px' } }, window.UI.seg([['0', 'Off'], ['1', 'Mild'], ['2', 'Cheeky'], ['3', 'Wild']], String(p.funny == null ? 2 : p.funny), (v) => { p.funny = Number(v); save(); }, 'Funny level'))),
      window.UI.toggle(t('Emoji in messages'), p.emoji !== false, (v) => { p.emoji = v; save(); }),
      h('div', A.btn('Hear a sample', () => window.UI.toast('Dry run finished.'), 'text small', 'bolt'))) },
    { title: 'Pick the look of your control room', body: (p) => h('div.stack',
      window.UI.seg([['dark', 'Dark control room'], ['light', 'Daylight']], p.theme === 'light' ? 'light' : 'dark', (v) => { p.theme = v; save(); }, 'Theme'),
      window.UI.swatches(['#FFB300', '#FF3D00', '#39FF88', '#D0BCFF', '#00E5FF'], p.accent || '#FFB300', (c) => { p.accent = c; save(); wizard(); }),
      window.UI.toggle('Reduce motion (the drama stays off until you turn it back on)', !!p.reduceMotion, (v) => { p.reduceMotion = v; save(); })) },
    { title: 'Safety check', optional: true, body: (p, A) => {
      const st = A.S.state || {};
      const line = (ok, text) => h('div.row.tight', { style: { gap: '10px', alignItems: 'center' } }, h('span.pill.' + (ok ? 'ok' : 'warn'), ok ? 'Ready' : 'To do'), text);
      return h('div.stack', line(st.installed && st.installed.awsCli, 'The AWS CLI is installed'), line(st.installed && st.installed.awsNuke, 'aws-nuke is installed'), line(!!st.identity, `Signed in${st.identity ? ` to ${st.identity.accountId}` : ''}`),
        line(st.launchCodeSet, 'A launch code is set for full nuke'), h('p.muted', 'Real runs always need two keys and the arm slider. Full nuke also needs your launch code. Dry runs never delete anything.'),
        st.launchCodeSet ? null : h('div', A.btn('Set the launch code after setup', () => { p.afterSetup = 'settings'; save(); }, 'outline small', 'lock')));
    } },
    { title: 'Your first dry run', optional: true, body: (p, A) => h('div.stack',
      h('p.muted', 'A dry run scans the account and lists what your config would delete. It deletes nothing, and you can start one right now.'),
      h('div', A.btn('Start a dry run when setup closes', () => { p.afterSetup = 'dry'; save(); window.UI.toast('A dry run will start when setup closes.', 'plain'); }, 'tonal', 'play'))) },
    { title: 'All set', body: () => h('div.stack', h('p.muted', 'Every screen is open in its own tab. Press Ctrl+Shift+F any time to find a screen, a section or a setting. The tour shows where everything is.')) },
  ];
  let wiz = null;
  function wizard(start) {
    const p = prefs(); const A = App();
    if (start != null) p.onboardStep = start;
    const i = Math.max(0, Math.min(STEPS.length - 1, p.onboardStep || 0));
    p.onboardStep = i; save();
    const s = STEPS[i];
    const go = (n) => { p.onboardStep = n; save(); wizard(); };
    const finish = async (withTour) => {
      p.onboarded = true; p.onboardStep = 0; const after = p.afterSetup; delete p.afterSetup; save();
      if (wiz) { wiz.remove(); wiz = null; }
      if (after === 'settings') await A.go('settings');
      else if (after === 'dry') { await A.go('run'); A.startRun('dry').catch((e) => window.UI.toast(e.message)); }
      else await A.go(A.S.route);
      if (withTour) tour();
    };
    const card = h('div.card.wizard', { role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'wiz-title' },
      h('div.steps', { 'aria-hidden': 'true' }, STEPS.map((_, k) => h('span' + (k < i ? '.done' : k === i ? '.on' : '')))),
      h('div.muted.small', `Step ${i + 1} of ${STEPS.length} · saved as you go, close any time and pick up here later`),
      h('h2#wiz-title', { style: { fontSize: '26px', margin: '8px 0 14px' } }, s.title),
      s.body(p, A),
      h('div.row.tight', { style: { gap: '10px', marginTop: '24px', alignItems: 'center' } },
        i > 0 ? A.btn(t('Back'), () => go(i - 1), 'outline') : null,
        s.optional ? A.btn(t('Skip this step'), () => go(i + 1), 'text') : null,
        h('span.grow'),
        i === STEPS.length - 1 ? [A.btn('Go to mission control', () => finish(false), 'outline'), A.btn(t('Take a tour'), () => finish(true), '', 'eye')] : A.btn(t('Next'), () => go(i + 1), '', 'play')),
      h('button.hbtn.wizx', { type: 'button', 'aria-label': `${t('Close')}. Setup resumes at this step next time.`, title: 'Close (setup resumes here next time)', onclick: () => { wiz.remove(); wiz = null; } }, ic('x', 18)));
    const shell = h('div.wizwrap', { onkeydown: (e) => { if (e.key === 'Escape') { wiz.remove(); wiz = null; } } }, card);
    if (wiz) wiz.replaceWith(shell); else document.body.append(shell);
    wiz = shell;
    const f = card.querySelector('.seg button.on, button, input'); if (f) f.focus();
  }
  function afterBoot() { if (!prefs().onboarded) wizard(); else if (window.Personal) setTimeout(() => window.Personal.dimSum(false), 1500); }

  // ---------- Guided tour ----------
  const TOUR = [
    ['[data-route="home"]', 'Mission control', 'Your account, the last run and the safety switches at a glance.'],
    ['#tabstrip', 'Tabs', 'Every screen starts open in its own tab. Close the ones you do not need; New tab brings them back.'],
    ['[data-route="config"]', 'Config studio', 'Every aws-nuke option as a real control. The YAML is written for you.'],
    ['[data-route="types"]', 'Resource types', 'All the types aws-nuke knows, grouped by AWS service, with a search and regex builder.'],
    ['[data-route="run"]', 'Run', 'Dry run first. Real runs need two keys and the arm slider, then play out on the battlefield.'],
    ['[data-route="fullnuke"]', 'Full nuke', 'Deletes everything except your sign-in. It needs a clean full dry run and your launch code.'],
    ['[data-route="states"]', 'Account states', 'Save how a sandbox looks now and reset it back later.'],
    ['#pagesearch', 'Search this page', 'Filters the sections and rows on screen. The .* button opens the regex builder with a live preview.'],
    ['#palbtn', 'Command palette', 'Ctrl+Shift+F finds any screen, section, setting or command. Settings change right inside the results.'],
    ['#bellbtn', 'Notifications', 'Every message the app shows is kept here for this session.'],
    ['#helpbtn', 'Help', 'Start this tour again, tour just the current screen, or rerun setup.'],
  ];
  let tourEls = null;
  function endTour() { if (tourEls) { tourEls.forEach((x) => x.remove()); tourEls = null; document.removeEventListener('keydown', tourKeys, true); } }
  let tourNav = null;
  function tourKeys(e) { if (!tourNav) return; if (e.key === 'Escape') { e.preventDefault(); endTour(); } if (e.key === 'ArrowRight') { e.preventDefault(); tourNav(1); } if (e.key === 'ArrowLeft') { e.preventDefault(); tourNav(-1); } }
  function runTour(steps) {
    endTour();
    steps = steps.filter(([sel]) => (typeof sel === 'string' ? document.querySelector(sel) : sel));
    if (!steps.length) return;
    let i = 0;
    const ring = h('div.tourring', { 'aria-hidden': 'true' });
    const coach = h('div.coach.floating', { role: 'dialog', 'aria-live': 'polite', 'aria-label': t('Take a tour') });
    document.body.append(ring, coach);
    tourEls = [ring, coach];
    document.addEventListener('keydown', tourKeys, true);
    function show() {
      const [sel, title, text] = steps[i];
      const el = typeof sel === 'string' ? document.querySelector(sel) : sel;
      if (!el) { if (i < steps.length - 1) { i += 1; return show(); } return endTour(); }
      el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      const r = el.getBoundingClientRect();
      Object.assign(ring.style, { left: `${r.left - 6}px`, top: `${r.top - 6}px`, width: `${r.width + 12}px`, height: `${r.height + 12}px` });
      coach.replaceChildren(
        h('div.cstep', `Step ${i + 1} of ${steps.length}`), h('b', title), h('div', text),
        h('div.row.tight', { style: { gap: '8px', marginTop: '12px', alignItems: 'center' } },
          h('button.btn.text.small', { type: 'button', disabled: i === 0, onclick: () => tourNav(-1) }, t('Back')),
          h('button.btn.text.small', { type: 'button', onclick: () => tourNav(1) }, t('Skip this step')), h('span.grow'),
          h('button.btn.small', { type: 'button', onclick: () => tourNav(1) }, i === steps.length - 1 ? t('Finish') : t('Next'))),
        h('button.hbtn.coachx', { type: 'button', 'aria-label': t('Close'), onclick: endTour }, ic('x', 14)));
      const cw = 340; const ch = coach.offsetHeight || 170;
      let left = r.right + 18; let top = r.top;
      if (left + cw > window.innerWidth - 10) { left = Math.max(10, Math.min(r.left, window.innerWidth - cw - 10)); top = r.bottom + 16; }
      if (top + ch > window.innerHeight - 10) top = Math.max(10, r.top - ch - 16);
      Object.assign(coach.style, { left: `${left}px`, top: `${top}px` });
      const nb = coach.querySelectorAll('.btn'); nb[nb.length - 1].focus();
    }
    tourNav = (d) => { i += d; if (i < 0) i = 0; if (i >= steps.length) return endTour(); show(); };
    show();
  }
  function tour() { prefs().toured = true; save(); runTour(TOUR); }
  function screenTour() {
    const cards = [...document.querySelectorAll('#content .card')].filter((c) => c.offsetParent);
    const steps = cards.slice(0, 12).map((c) => { const h2 = c.querySelector('h2'); const p = c.querySelector('p.muted, .muted'); return [c, h2 ? h2.textContent.trim() : 'This section', p ? p.textContent.trim().slice(0, 180) : 'Controls for this part of the screen.']; });
    runTour([['#tabstrip', labelOf(App().S.route), 'This tour walks through each section of the current screen.'], ...steps]);
  }
  window.addEventListener('resize', () => { if (tourEls && tourNav) tourNav(0); });


  // ---------- Console strip: live readouts and status lights on every screen ----------
  let clockTimer = null;
  function seg7(text, label) {
    return h('div.seg7', { role: 'group', 'aria-label': label }, h('span.digits', { 'aria-hidden': 'true' }, text), h('span.s7lbl', label));
  }
  function consoleStrip(route) {
    const A = App();
    const content = document.getElementById('content');
    if (!content) return;
    const old = content.querySelector(':scope > .consolestrip');
    if (old) old.remove();
    if (clockTimer) { clearInterval(clockTimer); clockTimer = null; }
    if (prefs().consoleStrip === false) return;
    const st = A.S.state || {};
    const run = A.S.run;
    const running = run && run.status !== 'done';
    const lamp = (text, tone, help) => h('span' + (tone ? '.' + tone : ''), { role: 'listitem', title: help || text, 'aria-label': `${text}: ${tone === 'ok' ? 'on' : tone === 'warn' ? 'caution' : tone === 'alarm' ? 'alarm' : 'off'}` }, t(text));
    const now = () => new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
    const clock = seg7(now(), t('Local time'));
    const acct = seg7(st.identity ? String(st.identity.accountId).slice(-4) : '----', t('Account'));
    const runLamp = running ? (run.real ? lamp('Real run', 'alarm') : lamp('Dry run', 'warn')) : lamp('Idle', 'ok', 'No run in progress');
    const strip = h('div.consolestrip', { role: 'region', 'aria-label': t('Status console') },
      h('div.screws', { 'aria-hidden': 'true' }),
      clock, acct,
      h('div.annun.mini', { role: 'list', 'aria-label': t('Status lights') },
        lamp('Signed in', st.identity ? 'ok' : 'alarm'),
        lamp('AWS CLI', st.installed && st.installed.awsCli ? 'ok' : 'alarm'),
        lamp('aws-nuke', st.installed && st.installed.awsNuke ? 'ok' : 'alarm'),
        lamp('Launch code', st.launchCodeSet ? 'ok' : 'warn', st.launchCodeSet ? 'Launch code is set' : 'No launch code yet, set one in Settings'),
        lamp('Code lock', st.lock && st.lock.lockedUntil > Date.now() ? 'alarm' : '', 'Full nuke locks for an hour after five wrong codes'),
        runLamp,
        lamp('Battle lock', A.locked && A.locked() ? 'alarm' : ''),
        lamp(st.mode === 'web' ? 'Web app' : 'Desktop', 'ok')),
      h('button.hbtn.stripx', { type: 'button', 'aria-label': t('Hide the status console'), title: t('Hide the status console (bring it back in Settings)'), onclick: () => { prefs().consoleStrip = false; save(); strip.remove(); window.UI.toast('Status console hidden. Turn it back on in Settings.', 'plain'); } }, ic('x', 16)));
    content.prepend(strip);
    clockTimer = setInterval(() => { if (!document.body.contains(clock)) { clearInterval(clockTimer); clockTimer = null; return; } clock.querySelector('.digits').textContent = now(); }, 1000);
  }

  // ---------- Hardware panels for the dependency and server screens ----------
  function depPanel(ok, what, onCheck) {
    const lamp = (text, tone) => h('span' + (tone ? '.' + tone : ''), { role: 'listitem' }, t(text));
    return h('div.hwpanel',
      h('div.annun.mini', { role: 'list', 'aria-label': `${what} status lights` },
        lamp('Found', ok ? 'ok' : 'alarm'), lamp('Ready', ok ? 'ok' : ''), lamp('Missing', ok ? '' : 'alarm')),
      h('button.btn.outline.small', { type: 'button', onclick: onCheck }, ic('reset', 16), t('Check again')));
  }
  function serverSelector(onPick, value) {
    return window.UI.dial([['docker', 'Docker'], ['ssh', 'SSH'], ['aws', 'AWS'], ['sd', 'SD card']], value || 'docker', onPick, 'Where to run the web app');
  }

  // ---------- Settings: categories, search with regex builder, hardware on every row ----------
  function settingsPage(launchCodeBlock) {
    const A = App(); const p = prefs(); const st = A.S.state || {};
    const redraw = () => { save(); A.VIEWS.settings(); };
    const lamp = (text, tone) => h('span' + (tone ? '.' + tone : ''), { role: 'listitem' }, t(text));
    const sw = (on, fn) => window.UI.toggle('', on, fn);
    const exportPrefs = () => {
      const blob = new Blob([JSON.stringify({ app: 'material-aws-nuke', kind: 'preferences', version: 1, savedAt: new Date().toISOString(), prefs: p }, null, 2)], { type: 'application/json' });
      const a = h('a', { href: URL.createObjectURL(blob), download: `material-aws-nuke-settings-${new Date().toISOString().slice(0, 10)}.json` });
      document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
      window.UI.toast('Settings exported. The file holds look and layout choices only, never your launch code or AWS sign-in.');
    };
    const importPrefs = () => {
      const f = h('input', { type: 'file', accept: 'application/json,.json', style: { display: 'none' } });
      f.onchange = async () => {
        try {
          const d = JSON.parse(await f.files[0].text());
          if (!d || d.app !== 'material-aws-nuke' || d.kind !== 'preferences' || typeof d.prefs !== 'object') throw new Error('This file is not a Material AWS Nuke settings export.');
          const allowed = ['theme', 'accent', 'glow', 'density', 'reduceMotion', 'lang', 'funny', 'emoji', 'consoleStrip', 'tabs', 'tabsOffered', 'serverTarget', 'settingsGroup'].concat(window.Personal ? window.Personal.EXPORT_KEYS : []).concat(window.Extras ? window.Extras.EXPORT_KEYS : []).concat(window.Look ? window.Look.EXPORT_KEYS : []).concat(window.Tools ? window.Tools.EXPORT_KEYS : []);
          for (const k of allowed) if (k in d.prefs) p[k] = d.prefs[k];
          redraw(); window.UI.toast('Settings imported.');
        } catch (e) { window.UI.toast(e.message || 'That file could not be read.'); }
        f.remove();
      };
      document.body.append(f); f.click();
    };
    const resetPrefs = () => {
      const keep = { onboarded: p.onboarded, toured: p.toured };
      if (!window.confirm('Reset look, language, layout and tabs to their defaults? Your launch code, AWS sign-in and run history are not touched.')) return;
      Object.keys(p).forEach((k) => delete p[k]); Object.assign(p, keep); redraw(); window.UI.toast('Settings reset to defaults.');
    };
    const GROUPS = [
      ['safety', 'shield', 'Safety'], ['look', 'eye', 'Look'], ['motion', 'bolt', 'Motion'], ['lang', 'globe', 'Language and personality'],
      ...(window.Personal ? window.Personal.GROUPS : []), ...(window.Look ? window.Look.GROUPS : []), ...(window.Schedule ? window.Schedule.GROUPS : []), ...(window.Locks ? window.Locks.GROUPS : []), ...(window.Tools ? window.Tools.GROUPS : []), ['layout', 'grid', 'Layout and tabs'], ['help', 'terminal', 'Help and setup'], ['data', 'down', 'Data'], ['about', 'box', 'About'],
    ];
    // Every setting: category, label, search words, help, control.
    const ROWS = [
      { grp: 'safety', label: 'Launch code', keys: 'code pin keypad full nuke lock', help: 'Full nuke asks for it on every launch. Five wrong codes lock full nuke for one hour.', block: launchCodeBlock },
      { grp: 'safety', label: 'Safety lights', keys: 'status lamp lock code set', help: 'What the safety system sees right now.', control: () => h('div.annun.mini', { role: 'list', 'aria-label': 'Safety lights' },
        lamp('Launch code', st.launchCodeSet ? 'ok' : 'warn'), lamp('Code lock', st.lock && st.lock.lockedUntil > Date.now() ? 'alarm' : ''), lamp('Signed in', st.identity ? 'ok' : 'alarm'), lamp('Battle lock', A.locked() ? 'alarm' : '')) },
      { grp: 'look', label: 'Theme', keys: 'dark light colour color', help: 'Dark is the control room. Light is for bright offices.', control: () => window.UI.seg([['dark', 'Dark'], ['light', 'Light']], p.theme === 'light' ? 'light' : 'dark', (v) => { p.theme = v; redraw(); }, 'Theme') },
      { grp: 'look', label: 'Accent', keys: 'colour color amber orange highlight', help: 'The colour of lit keys, gauges and readouts.', control: () => (window.Look ? window.Look.colorControl(p.accent || '#FFB300', (c) => { p.accent = c; redraw(); }, 'Accent') : window.UI.swatches(['#FFB300', '#FF3D00', '#39FF88', '#D0BCFF', '#00E5FF'], p.accent || '#FFB300', (c) => { p.accent = c; redraw(); })) },
      { grp: 'look', label: 'Glow', keys: 'colour color glow radiation green', help: 'The colour of the background glow and good-news lamps.', control: () => (window.Look ? window.Look.colorControl(p.glow || '#39FF88', (c) => { p.glow = c; redraw(); }, 'Glow') : window.UI.swatches(['#39FF88', '#FF3D00', '#00E5FF', '#E040FB'], p.glow || '#39FF88', (c) => { p.glow = c; redraw(); })) },
      { grp: 'look', label: 'Density', keys: 'compact comfortable spacing size', help: 'Compact fits more rows on small screens.', control: () => window.UI.dial([['comfortable', 'Roomy'], ['compact', 'Compact']], p.density || 'comfortable', (v) => { p.density = v; save(); }, 'Density') },
      { grp: 'motion', label: 'Reduce motion', keys: 'animation calm drama movement accessibility', help: 'Drama is the default. This keeps the meaning and drops the movement.', control: () => sw(!!p.reduceMotion, (v) => { p.reduceMotion = v; save(); }) },
      { grp: 'lang', label: 'Language', keys: 'english cantonese chinese both translate', help: 'Both shows English with Cantonese beside it on menus, tabs and setup.', control: () => window.UI.seg([['en', 'English'], ['yue', '廣東話'], ['both', 'Both']], p.lang || 'en', (v) => { p.lang = v; redraw(); }, 'Language') },
      { grp: 'lang', label: 'Funny level', keys: 'humour humor playful jokes personality', help: 'Adds a playful line to good news. Warnings always stay plain.', control: () => window.UI.dial([['0', 'Off'], ['1', 'Mild'], ['2', 'Cheeky'], ['3', 'Wild']], String(p.funny || 0), (v) => { p.funny = Number(v); save(); }, 'Funny level') },
      { grp: 'lang', label: 'Emoji in messages', keys: 'emoji icons messages toast', help: 'Puts an emoji in front of good news.', control: () => sw(!!p.emoji, (v) => { p.emoji = v; save(); }) },
      { grp: 'lang', label: 'Try a message', keys: 'sample preview toast', help: 'Shows a message with your current language and funny level.', control: () => A.btn(t('Try a sample message'), () => window.UI.toast('Dry run finished.'), 'outline small', 'bolt') },
      { grp: 'layout', label: 'Status console on every screen', keys: 'console lamps clock readout strip', help: 'The strip of readouts and status lights at the top of each screen.', control: () => sw(p.consoleStrip !== false, (v) => { p.consoleStrip = v; save(); consoleStrip('settings'); }) },
      { grp: 'layout', label: 'Tabs', keys: 'tabs open close reopen strip', help: `${(p.tabs || []).length} of ${A.NAV.length} screens are open as tabs.`, control: () => h('div.row.tight', { style: { gap: '8px', flexWrap: 'wrap' } }, A.btn(t('Open every tab'), () => { openEvery(); redraw(); }, 'outline small', 'grid')) },
      { grp: 'layout', label: 'Where the web app runs', keys: 'server docker ssh aws sd card deploy', help: 'Remembered for the Servers screen.', control: () => serverSelector((v) => { p.serverTarget = v; save(); }, p.serverTarget) },
      { grp: 'help', label: 'Guided tour', keys: 'tour help walkthrough coach', help: 'Points at the real controls one by one.', control: () => h('div.row.tight', { style: { gap: '8px', flexWrap: 'wrap' } }, A.btn(t('Take a tour'), () => tour(), 'outline small', 'eye'), A.btn(t('Tour this screen'), screenTour, 'text small', 'eye')) },
      { grp: 'help', label: 'Setup', keys: 'setup wizard onboarding first run', help: 'Walks through language, look and safety again. Your answers are kept.', control: () => A.btn(t('Run setup again'), () => wizard(0), 'outline small', 'reset') },
      { grp: 'help', label: 'Keyboard shortcuts', keys: 'keys keyboard hotkeys shortcuts', help: 'Ctrl+Shift+F opens the command palette, F1 tours the screen.', control: () => A.btn(t('Keyboard shortcuts'), shortcuts, 'outline small', 'terminal') },
      { grp: 'data', label: 'Export settings', keys: 'export backup save file json', help: 'Look, language, layout and tabs only. Never your launch code or AWS sign-in.', control: () => A.btn(t('Export settings'), exportPrefs, 'outline small', 'down') },
      { grp: 'data', label: 'Import settings', keys: 'import restore load file json', help: 'Loads a file made by Export settings.', control: () => A.btn(t('Import settings'), importPrefs, 'outline small', 'doc') },
      { grp: 'data', label: 'Reset settings', keys: 'reset defaults clear', help: 'Puts look, language, layout and tabs back to defaults.', control: () => A.btn(t('Reset settings'), resetPrefs, 'danger small', 'reset') },
      { grp: 'about', label: 'Version', keys: 'version build release about', help: 'The app you are running.', control: () => h('div.seg7', h('span.digits', `v${st.version || '0.0.0'}`), h('span.s7lbl', st.mode === 'web' ? 'Web app' : 'Desktop')) },
      { grp: 'about', label: 'Dependencies', keys: 'aws cli aws-nuke installed dependencies', help: 'Bundled or installed for you. Details are on the Dependencies screen.', control: () => h('div.annun.mini', { role: 'list', 'aria-label': 'Dependency lights' }, lamp('AWS CLI', st.installed && st.installed.awsCli ? 'ok' : 'alarm'), lamp('aws-nuke', st.installed && st.installed.awsNuke ? 'ok' : 'alarm')) },
    ].concat(window.Personal ? window.Personal.rows({ sw, A }) : []).concat(window.Extras ? window.Extras.rows({ sw, A }) : []).concat(window.Look ? window.Look.rows({ sw, A }) : []).concat(window.Schedule ? window.Schedule.rows({ sw, A }) : []).concat(window.Locks ? window.Locks.rows({ sw, A }) : []).concat(window.Tools ? window.Tools.rows({ sw, A }) : []);
    if (window.Personal && window.Personal.schoolOn()) {
      const locked = `Set by ${window.Personal.school().name || 'School mode'}.`;
      for (const r of ROWS) if (['Language', 'Funny level', 'Emoji in messages', 'Try a message'].includes(r.label)) { r.help = `${locked} ${r.help}`; r.control = () => h('div.annun.mini', h('span.warn', 'Locked')); }
    }
    const words = (r) => `${r.label} ${t(r.label)} ${r.keys} ${r.help} ${GROUPS.find((c) => c[0] === r.grp)[2]}`;
    let grp = GROUPS.some((c) => c[0] === p.settingsGroup) ? p.settingsGroup : 'safety';
    const panel = h('div.setpanel', { role: 'tabpanel' });
    const keys = h('div.grpkeys', { role: 'tablist', 'aria-orientation': 'vertical', 'aria-label': t('Settings categories') });
    const q = searchx({ placeholder: t('Search settings'), label: t('Search settings'), sample: () => ROWS.map((r) => r.label), onchange: () => draw(), count: () => [ROWS.filter((r) => q.test(words(r))).length, ROWS.length] });
    // Each row: label, help, a "More" panel with the full explanation and where the value came from
    // (window.Help), and an info button directly above the control.
    const HP = window.Help;
    const rowEl = (r) => r.block ? h('div.setblock', { 'data-setting': r.label }, h('div.setlbl', t(r.label)), HP ? HP.settingMore(r) : null, HP ? HP.above(r.block(), HP.settingInfo(r)) : r.block()) :
      h('div.setrow', { 'data-setting': r.label }, h('div.setinfo', h('div.setlbl', t(r.label)), h('div.muted.small', r.help), HP ? HP.settingMore(r) : null), h('div.setctl', HP ? HP.above(r.control(), HP.settingInfo(r)) : r.control()));
    function drawKeys() {
      keys.replaceChildren(...GROUPS.map(([id, icon, label]) => {
        const n = ROWS.filter((r) => r.grp === id && (!q.value() || q.test(words(r)))).length;
        const on = id === grp && !q.value();
        return h('button.grpkey' + (on ? '.on' : '') + (q.value() && !n ? '.dim' : ''), { type: 'button', role: 'tab', 'aria-selected': String(on), 'data-group': id,
          onclick: () => { grp = id; p.settingsGroup = id; save(); q.set(''); draw(); },
          onkeydown: (e) => { const i = GROUPS.findIndex((c) => c[0] === id); const nx = e.key === 'ArrowDown' ? i + 1 : e.key === 'ArrowUp' ? i - 1 : -1; if (nx >= 0 && nx < GROUPS.length) { e.preventDefault(); grp = GROUPS[nx][0]; p.settingsGroup = grp; save(); draw(); keys.querySelector(`[data-group="${grp}"]`).focus(); } } },
          h('i.led'), ic(icon, 18), h('span.ckl', t(label)), h('span.ckn', String(n)));
      }));
    }
    function draw() {
      drawKeys();
      if (q.value()) {
        const hits = ROWS.filter((r) => q.test(words(r)));
        panel.replaceChildren(hits.length ? h('div.stack', ...GROUPS.filter(([id]) => hits.some((r) => r.grp === id)).map(([id, , label]) =>
          A.card(t(label), ...hits.filter((r) => r.grp === id).map(rowEl)))) : A.card(t('No settings match'), h('p.muted', 'Try fewer words, or turn off Regex.')));
      } else {
        const [, , label] = GROUPS.find((c) => c[0] === grp);
        panel.replaceChildren(A.card(t(label), ...ROWS.filter((r) => r.grp === grp).map(rowEl)));
      }
    }
    draw();
    return h('div.setstudio', h('div.setside', q.el, keys), panel);
  }

  // Lets other modules act on the notification centre's list (bulk delete) without owning it.
  const notesApi = {
    list: () => notes.slice(),
    remove(indexes) { const drop = new Set(indexes); const kept = notes.filter((_, i) => !drop.has(i)); notes.length = 0; notes.push(...kept); sessionStorage.setItem('notes', JSON.stringify(notes)); return kept.length; },
    restore(list) { notes.length = 0; notes.push(...list); sessionStorage.setItem('notes', JSON.stringify(notes)); },
  };
  window.Shell = { notesApi, settingsPage, consoleStrip, depPanel, serverSelector, decorate, opened, instruments, settingsCards, afterBoot, palette, tour, screenTour, wizard, searchx };
})();
