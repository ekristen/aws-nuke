'use strict';
// Important-button shine, the "clean the mess" reminder, the changelog viewer and "Update coming soon".
(function () {
  const { h, ic } = window.UI;
  const App = () => window.App;
  const prefs = () => App().S.prefs;
  const save = () => App().savePrefs();
  const t = (s) => (window.UI.t ? window.UI.t(s) : s);
  const hhmm = (d) => (d ? new Date(d).toLocaleTimeString([], { hour12: false, hour: '2-digit', minute: '2-digit' }) : '');
  const stamp = (d) => (d ? window.UI.time(new Date(d).getTime()) : '');
  const dur = (ms) => { if (ms == null || ms < 0) return 'unknown'; const s = Math.round(ms / 1000); const m = Math.floor(s / 60); return m ? `${m} min ${String(s % 60).padStart(2, '0')} s` : `${s} s`; };

  function modal(title, body, actions, wide) {
    const box = h('div.modalwrap', { role: 'dialog', 'aria-modal': 'true', 'aria-label': title }, h('div.modal.card' + (wide ? '.wide' : ''), h('h2', title), body, h('div.row.end', actions || [])));
    const prev = document.activeElement;
    const close = () => { box.remove(); if (prev && prev.focus) prev.focus(); };
    box.addEventListener('click', (e) => { if (e.target === box) close(); });
    box.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
    document.body.append(box);
    const f = box.querySelector('input, button'); if (f) f.focus();
    return close;
  }

  // ---------- Shine: only the main action of each card, dialog and wizard step ----------
  const SECONDARY = ['outline', 'text', 'tonal', 'danger', 'small'];
  function markImportant(root) {
    for (const box of root.querySelectorAll('section.card, .modal, .wizard')) {
      if (box.parentElement && box.parentElement.closest('section.card') && box.matches('section.card')) continue;
      const btns = [...box.querySelectorAll('button.btn')].filter((b) => b.closest('section.card, .modal, .wizard') === box || box.matches('.modal'));
      const main = btns.find((b) => !b.disabled && !SECONDARY.some((c) => b.classList.contains(c)));
      for (const b of btns) b.classList.toggle('shine', b === main);
    }
  }
  let shineQueued = false;
  new MutationObserver(() => { if (shineQueued) return; shineQueued = true; requestAnimationFrame(() => { shineQueued = false; markImportant(document.body); }); })
    .observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['disabled'] });

  // ---------- "Did you clean the mess yet?" at most once every 3 hours ----------
  const MKEY = 'messReminder';
  const mess = () => { try { return JSON.parse(localStorage.getItem(MKEY) || '{}'); } catch { return {}; } };
  const setMess = (m) => localStorage.setItem(MKEY, JSON.stringify(m));
  const HOURS = (p) => Math.max(3, Number(p.messHours || 3));
  function quiet() { const q = prefs().quietHours; if (!q || !q.on) return false; const n = new Date(); const m = n.getHours() * 60 + n.getMinutes(); const [a, b] = [q.from || '22:00', q.to || '07:00'].map((x) => { const [hh, mm] = x.split(':').map(Number); return hh * 60 + mm; }); return a <= b ? m >= a && m < b : m >= a || m < b; }
  function messDue() {
    const p = prefs(); if (p.messReminder === false || !p.onboarded) return false;
    const m = mess(); const now = Date.now();
    if (!m.last) { setMess(Object.assign(m, { last: now })); return false; }
    if (m.snoozeUntil && now < m.snoozeUntil) return false;
    return now - m.last >= HOURS(p) * 3600000;
  }
  function showMess(force) {
    if (!force && (!messDue() || quiet() || document.querySelector('.messnote'))) return;
    const m = mess(); m.last = Date.now(); delete m.snoozeUntil; setMess(m); // claim it before showing, so other windows skip
    const el = h('aside.messnote' + (document.documentElement.classList.contains('calm-motion') ? '.calm' : ''), { role: 'status', 'aria-live': 'polite' },
      h('div.messicon', ic('alert', 22)),
      h('div.grow', h('b', 'Did you clean the mess yet?'), h('div.small', "Your brother's expectations are sky high. Even an atom growing wrong will start a war!"),
        h('div.row.tight', { style: { gap: '6px', marginTop: '8px', flexWrap: 'wrap' } },
          App().btn('Start a dry run', () => { el.remove(); App().go('run'); }, 'tonal small', 'play'),
          App().btn('Remind me in 1 hour', () => { setMess(Object.assign(mess(), { snoozeUntil: Date.now() + 3600000, last: Date.now() - (HOURS(prefs()) - 1) * 3600000 })); el.remove(); }, 'text small', 'clock'),
          App().btn('Turn off', () => { prefs().messReminder = false; save(); el.remove(); window.UI.toast('The clean-up reminder is off. Turn it back on in Settings, Help and setup.', 'plain'); }, 'text small', 'x'))),
      h('button.hbtn', { type: 'button', 'aria-label': 'Dismiss the reminder', onclick: () => el.remove() }, ic('x', 16)));
    document.body.append(el);
    if (window.Personal) window.Personal.play('tap');
    document.dispatchEvent(new CustomEvent('app-note', { detail: { text: 'Did you clean the mess yet?', kind: 'plain', at: Date.now() } }));
  }
  setInterval(() => showMess(false), 60000);
  window.addEventListener('storage', (e) => { if (e.key === MKEY && !messDue()) document.querySelectorAll('.messnote').forEach((x) => x.remove()); });

  // ---------- Changelog viewer ----------
  let changelogData = null;
  async function changelog() {
    if (!changelogData) { try { changelogData = await window.UI.api('GET', '/api/changelog'); } catch (e) { return window.UI.toast(`The changelog could not be read: ${e.message}`, 'plain'); } }
    const data = changelogData;
    const kinds = [...new Set(data.versions.flatMap((v) => v.entries.map((e) => e.category)))];
    const picked = new Set(kinds);
    const err = h('div.err-text.small', { role: 'alert' });
    const parse = (s) => { if (!s.trim()) return null; const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s.trim()); if (!m) return NaN; const d = new Date(`${m[1]}-${m[2]}-${m[3]}T00:00:00`); return d.getMonth() + 1 === Number(m[2]) && d.getDate() === Number(m[3]) ? d.getTime() : NaN; };
    const mkDate = (label) => { const i = h('input', { type: 'text', inputmode: 'numeric', placeholder: 'YYYY-MM-DD', 'aria-label': label, style: { width: '130px' } }); const cal = h('input', { type: 'date', 'aria-label': `${label}, calendar`, onchange: () => { i.value = cal.value; redraw(); } }); i.addEventListener('input', () => redraw()); return { el: h('label.field.inline', label, h('div.row.tight', { style: { gap: '4px' } }, i, cal)), get: () => parse(i.value), raw: () => i.value.trim() }; };
    const from = mkDate('From'); const to = mkDate('To');
    const q = window.UI.searchx({ placeholder: 'Search the changelog', sample: () => data.versions.flatMap((v) => v.entries.map((e) => e.text)), onchange: () => draw(), count: () => [visible().length, data.versions.reduce((a, v) => a + v.entries.length, 0)] });
    const chips = h('div.chips', ...kinds.map((c) => h('button.chip.on', { type: 'button', 'aria-pressed': 'true', onclick: (e) => { if (picked.has(c)) picked.delete(c); else picked.add(c); e.currentTarget.classList.toggle('on'); e.currentTarget.setAttribute('aria-pressed', String(picked.has(c))); redraw(); } }, c)));
    const list = h('div.clog');
    const redraw = () => (q.refresh ? q.refresh() : draw());
    function visible() {
      const a = from.get(); const b = to.get();
      const lo = Number.isNaN(a) ? null : a; const hi = Number.isNaN(b) || b == null ? null : b + 86400000;
      return data.versions.map((v) => Object.assign({}, v, { entries: v.entries.filter((e) => picked.has(e.category) && q.test(`${e.text} ${e.scope} ${e.category} ${e.sha}`) && (lo == null || Date.parse(e.date) >= lo) && (hi == null || Date.parse(e.date) < hi)) })).filter((v) => v.entries.length);
    }
    function draw() {
      const bad = [[from, 'From'], [to, 'To']].filter(([d]) => Number.isNaN(d.get())).map(([d, l]) => `${l} "${d.raw()}" is not a date like 2026-12-15.`);
      err.textContent = bad.join(' ');
      const vs = visible();
      list.replaceChildren(...(vs.length ? vs.map((v) => h('section.clogv', h('div.row.tight', { style: { alignItems: 'baseline', gap: '10px' } }, h('h3', v.version), v.date ? h('span.muted.small', stamp(v.date)) : h('span.pill.warn', 'Not released yet')),
        ...[...new Set(v.entries.map((e) => e.category))].map((c) => h('div', h('div.cloghd', c), h('ul', ...v.entries.filter((e) => e.category === c).map((e) => h('li', h('a.mono', { href: `${data.repository}/commit/${e.sha}`, target: '_blank', rel: 'noopener noreferrer', title: e.sha }, e.sha.slice(0, 7)), ' ', e.text, h('span.muted.small', ` · ${stamp(e.date)}`)))))))) : [h('p.muted', data.missing ? 'This copy has no changelog file.' : 'Nothing matches these filters.')]));
    }
    function asText() { const vs = visible(); return [`Material AWS Nuke changelog${from.raw() || to.raw() ? ` (${from.raw() || 'start'} to ${to.raw() || 'now'})` : ''}`, ...vs.flatMap((v) => [``, `${v.version}${v.date ? ` (${stamp(v.date)})` : ''}`, ...v.entries.map((e) => `- [${e.category}] ${e.text} (${e.sha})`)])].join('\n'); }
    function exportAs(kind) {
      const vs = visible(); const range = { from: from.raw() || null, to: to.raw() || null, search: q.value() || null, categories: [...picked] };
      const body = kind === 'json' ? JSON.stringify({ repository: data.repository, range, versions: vs }, null, 2) : kind === 'csv' ? ['version,date,category,sha,text', ...vs.flatMap((v) => v.entries.map((e) => [v.version, e.date, e.category, e.sha, e.text].map((x) => `"${String(x).replace(/"/g, '""')}"`).join(',')))].join('\n') : asText();
      const a = h('a', { href: URL.createObjectURL(new Blob([body], { type: kind === 'json' ? 'application/json' : 'text/plain' })), download: `material-aws-nuke-changelog.${kind === 'txt' ? 'md' : kind}` });
      document.body.append(a); a.click(); a.remove();
      window.UI.toast(`Changelog exported: ${vs.reduce((n, v) => n + v.entries.length, 0)} entries.`, 'plain');
    }
    draw();
    modal(t('Changelog'), h('div.stack', h('div.row.tight', { style: { gap: '12px', flexWrap: 'wrap', alignItems: 'flex-end' } }, from.el, to.el, q.el), chips, err, list), [
      App().btn('Copy', () => navigator.clipboard.writeText(asText()).then(() => window.UI.toast('Copied the filtered changelog.', 'plain'), () => window.UI.toast('Copy is not allowed here.', 'plain')), 'text small', 'doc'),
      App().btn('Export CSV', () => exportAs('csv'), 'outline small', 'down'), App().btn('Export JSON', () => exportAs('json'), 'outline small', 'down'), App().btn('Export text', () => exportAs('txt'), 'outline small', 'down')], true);
  }

  // ---------- Update coming soon ----------
  let upd = null; let updTimer = null;
  async function checkUpdates(force) {
    try { upd = await window.UI.api('GET', `/api/updates${force ? '?force=1' : ''}`); } catch (e) { upd = { state: 'offline', message: e.message }; }
    drawUpdPill();
    const open = document.querySelector('.modal.updmodal'); if (open) fillUpd(open.querySelector('.updbody'));
    return upd;
  }
  function schedule() { clearInterval(updTimer); updTimer = setInterval(() => { if (!document.hidden) checkUpdates(false); }, upd && upd.state === 'coming' ? 30000 : 180000); }
  const LABEL = { coming: 'Update coming soon', available: 'Update available', failed: 'Next build failed', current: 'Up to date', unknown: 'Build unknown', offline: 'Updates offline' };
  function drawUpdPill() {
    const tools = document.querySelector('.htools'); if (!tools) return;
    let pill = document.getElementById('updpill');
    const show = upd && ['coming', 'available', 'failed'].includes(upd.state);
    if (!show) { if (pill) pill.remove(); return; }
    const text = upd.state === 'coming' ? `${LABEL.coming} · ${Math.round(upd.build.progress * 100)}%` : upd.state === 'available' ? `${LABEL.available}: build ${upd.latest.build}` : LABEL.failed;
    if (!pill) { pill = h('button#updpill.updpill', { type: 'button', onclick: openUpd }); tools.prepend(pill); }
    pill.className = `updpill ${upd.state}`;
    pill.replaceChildren(h('i.led'), h('span', text));
    pill.setAttribute('aria-label', text);
    schedule();
  }
  const CHIP = (s, c) => (s === 'completed' ? (c === 'success' ? ['ok', 'Passed', 'check'] : c === 'skipped' ? ['', 'Skipped', 'x'] : c === 'cancelled' ? ['warn', 'Cancelled', 'x'] : ['err', 'Failed', 'alert']) : s === 'in_progress' ? ['warn', 'Running', 'play'] : ['', 'Waiting', 'clock']);
  function fillUpd(body) {
    if (!body) return;
    const u = upd || { state: 'unknown' };
    const cur = u.current || {};
    const tone = u.state === 'current' ? 'ok' : u.state === 'failed' || u.state === 'offline' ? 'err' : 'warn';
    const head = h('div.row.tight', { style: { gap: '8px', flexWrap: 'wrap', alignItems: 'center' } }, h('span.pill.' + tone, LABEL[u.state] || u.state),
      h('span.pill.idle', `This copy: ${cur.version || '?'}${cur.build != null ? ` build ${cur.build}` : ''}`), u.latest ? h('span.pill.idle', `Published: build ${u.latest.build}`) : null);
    const parts = [head];
    if (u.message) parts.push(h('p.muted', u.message));
    if (u.state === 'available') parts.push(h('p', 'A newer build is published. Download it from the release page when you are ready; nothing installs by itself.'), h('a.btn.tonal', { href: u.latest.url, target: '_blank', rel: 'noopener noreferrer' }, ic('down', 18), 'Open the release page'));
    if (u.build) {
      const b = u.build; const elapsed = Date.now() - Date.parse(b.startedAt);
      parts.push(h('div.row.tight', { style: { gap: '10px', flexWrap: 'wrap' } },
        h('div.seg7', h('span.digits', String(b.number).padStart(3, '0')), h('span.s7lbl', 'Build')), h('div.seg7', h('span.digits', hhmm(b.startedAt)), h('span.s7lbl', 'Started')),
        h('div.seg7', h('span.digits', dur(elapsed).replace(' min ', ':').replace(' s', '')), h('span.s7lbl', 'Elapsed')),
        h('div.seg7', h('span.digits', b.estimateMs ? dur(b.estimateMs).replace(' min ', ':').replace(' s', '') : '--:--'), h('span.s7lbl', b.estimateMs ? 'Estimate (average of recent builds)' : 'Estimate (no finished build yet)'))),
      h('div.segbar', { role: 'img', 'aria-label': `Whole build ${Math.round(b.progress * 100)} percent` }, ...b.jobs.map((j) => { const [tone] = CHIP(j.status, j.conclusion); return h('i.' + (tone || 'idle'), { style: { flex: '1' }, title: j.name }, h('b', { style: { width: `${Math.round(j.progress * 100)}%` } })); })),
      h('div.jobgrid', ...b.jobs.map((j) => { const [tone, label, icon] = CHIP(j.status, j.conclusion); return h('div.jobcard', h('div.row.tight', { style: { gap: '8px', alignItems: 'center' } }, ic(icon, 18), h('b.grow', j.name), h('span.pill' + (tone ? '.' + tone : ''), label)),
        h('div.bar', { role: 'progressbar', 'aria-valuenow': String(Math.round(j.progress * 100)), 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-label': `${j.name} progress` }, h('i' + (tone ? '.' + tone : ''), { style: { width: `${Math.round(j.progress * 100)}%` } })),
        h('ol.jobsteps', ...j.steps.map((s) => { const [st, sl] = CHIP(s.status, s.conclusion); return h('li.' + (st || 'idle'), h('a', { href: s.url, target: '_blank', rel: 'noopener noreferrer' }, s.name), h('span.muted.small', ` ${sl}${s.startedAt && s.completedAt ? ` · ${dur(Date.parse(s.completedAt) - Date.parse(s.startedAt))}` : ''}`)); }))); })));
      parts.push(h('div.console', { role: 'log', 'aria-label': 'Build console' }, ...(b.failure && b.failure.lines.length ? [h('div.muted', `${b.failure.job} › ${b.failure.step || 'log'}`), ...b.failure.lines.map((l) => h('div' + (l.error ? '.err' : ''), h('span.ln', String(l.n).padStart(4)), ' ', l.text)), h('a', { href: b.failure.url, target: '_blank', rel: 'noopener noreferrer' }, `Open line ${b.failure.line} on GitHub`)]
        : b.jobs.flatMap((j) => j.steps.filter((s) => s.status !== 'queued').map((s) => h('div', h('span.ln', hhmm(s.completedAt || s.startedAt) || '     '), ` ${j.name} › ${s.name}: ${CHIP(s.status, s.conclusion)[1].toLowerCase()}`))).concat(b.failure && b.failure.note ? [h('div.muted', b.failure.note)] : [h('div.muted', 'Full log text appears on GitHub once each job finishes.')]))));
      if (b.contents.length) parts.push(h('div', h('div.cloghd', `What build ${b.number} will contain`), h('ul', ...b.contents.slice(0, 30).map((c) => h('li', h('span.mono', c.sha.slice(0, 7)), ' ', c.text)))));
      parts.push(h('a', { href: b.url, target: '_blank', rel: 'noopener noreferrer' }, 'Open this build on GitHub'));
    }
    if (u.checkedAt) parts.push(h('div.muted.small', `Checked ${stamp(u.checkedAt)}.`));
    body.replaceChildren(...parts);
  }
  function openUpd() {
    const body = h('div.stack.updbody');
    const close = modal(upd && upd.state === 'coming' ? 'Update coming soon' : 'Updates', body, [App().btn('Check now', () => checkUpdates(true), 'outline small', 'reset'), App().btn('Close', () => close(), '', 'check')], true);
    document.querySelector('.modalwrap:last-of-type .modal').classList.add('updmodal');
    fillUpd(body);
    if (!upd) checkUpdates(false);
  }

  // ---------- Settings rows, palette commands, help menu ----------
  function rows({ sw, A }) {
    const p = prefs();
    return [
      { grp: 'help', label: 'Clean-up reminder', keys: 'clean mess reminder three hours', help: `"Did you clean the mess yet?" at most once every ${HOURS(p)} hours. Never blocks the screen.`,
        control: () => h('div.row.tight', { style: { gap: '8px', alignItems: 'center', flexWrap: 'wrap' } }, sw(p.messReminder !== false, (v) => { p.messReminder = v; save(); }), window.UI.dial([['3', '3 h'], ['4', '4 h'], ['6', '6 h'], ['8', '8 h']], String(HOURS(p)), (v) => { p.messHours = Number(v); save(); }, 'Reminder interval'), A.btn('Show now', () => showMess(true), 'text small', 'eye')) },
      { grp: 'about', label: 'Changelog', keys: 'changelog changes release notes history version', help: 'Every change, by release, with links to the exact commit.', control: () => A.btn(t('Changelog'), changelog, 'outline small', 'list') },
      { grp: 'about', label: 'Updates', keys: 'update coming soon build release new version', help: upd ? `${LABEL[upd.state] || upd.state}.${upd.checkedAt ? ` Checked ${stamp(upd.checkedAt)}.` : ''} Nothing installs by itself.` : 'Watches the public release workflow. Nothing installs by itself.',
        control: () => h('div.row.tight', { style: { gap: '8px' } }, A.btn('Details', openUpd, 'outline small', 'bolt'), A.btn('Check now', () => checkUpdates(true).then(() => A.VIEWS.settings()), 'text small', 'reset')) },
    ];
  }
  const commands = () => [
    { icon: 'list', label: t('Changelog'), keys: 'changes release notes', run: changelog },
    { icon: 'bolt', label: 'Update status', keys: 'update coming soon build', run: openUpd },
    { icon: 'alert', label: 'Did you clean the mess yet?', keys: 'reminder clean', run: () => showMess(true) },
  ];
  const EXPORT_KEYS = ['messReminder', 'messHours'];

  window.Extras = { rows, commands, EXPORT_KEYS, changelog, openUpd, checkUpdates, showMess, markImportant, afterScreen: () => drawUpdPill() };
  setTimeout(() => { checkUpdates(false); showMess(false); }, 4000);
})();
