'use strict';
// A small, safe Markdown reader for the offline documentation browser.
// parse(markdown) turns text into a plain data tree; render(tree, el, opts) walks that tree with an
// element factory, so the same walk builds DOM nodes in the app and an escaped HTML string in tests.
// Nothing from an article is ever treated as HTML: tags in the source come out as visible text.
(function (root, f) { if (typeof module === 'object' && module.exports) module.exports = f(); else root.Markdown = f(); })(typeof self !== 'undefined' ? self : this, function () {
  // ---------- Small helpers ----------
  const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const escapeRe = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  // Leading tabs become four spaces so indentation can be measured; the rest of the line is kept.
  const expandTabs = (line) => line.replace(/^[ \t]+/, (ws) => ws.replace(/\t/g, '    '));
  const indentOf = (line) => /^ */.exec(line)[0].length;
  const isBlank = (line) => /^\s*$/.test(line);
  const dedent = (line, n) => line.slice(Math.min(n, indentOf(line)));

  // Heading anchors the way the mkdocs table-of-contents extension makes them, so links keep working.
  function slugify(text) {
    const ascii = String(text).normalize('NFKD').replace(/[^\x00-\x7f]/g, '');
    return ascii.replace(/[^\w\s-]/g, '').trim().toLowerCase().replace(/[-\s]+/g, '-');
  }

  // ---------- Inline text ----------
  const PUNCT = /[!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~]/;
  function findClose(s, from, delim) {
    for (let j = from; j <= s.length - delim.length; j++) {
      if (s[j] === '\\') { j++; continue; }
      if (s[j] === '`') { const run = /^`+/.exec(s.slice(j))[0]; const end = s.indexOf(run, j + run.length); if (end > 0) { j = end + run.length - 1; continue; } }
      if (s.startsWith(delim, j) && !/\s/.test(s[j - 1] || ' ')) {
        if (delim[0] === '_' && /\w/.test(s[j + delim.length] || '')) continue;
        if (delim.length === 1 && s[j + 1] === delim) { j++; continue; }
        return j;
      }
    }
    return -1;
  }
  // Finds the bracket that closes the one at `open`, allowing nested brackets and code spans.
  function closeBracket(s, open) {
    let depth = 0;
    for (let j = open; j < s.length; j++) {
      const c = s[j];
      if (c === '\\') { j++; continue; }
      if (c === '`') { const run = /^`+/.exec(s.slice(j))[0]; const end = s.indexOf(run, j + run.length); if (end > 0) { j = end + run.length - 1; continue; } }
      if (c === '[') depth++;
      if (c === ']' && --depth === 0) return j;
    }
    return -1;
  }
  // "(url "title")" right after a link's closing bracket.
  function linkTarget(s, at) {
    if (s[at] !== '(') return null;
    let depth = 0;
    for (let j = at; j < s.length; j++) {
      if (s[j] === '\\') { j++; continue; }
      if (s[j] === '(') depth++;
      if (s[j] === ')' && --depth === 0) {
        const inner = s.slice(at + 1, j).trim();
        const m = /^<?([^\s>]*)>?(?:\s+(?:"([^"]*)"|'([^']*)'))?$/.exec(inner);
        return { href: m ? m[1] : inner, title: m ? (m[2] || m[3] || '') : '', end: j + 1 };
      }
    }
    return null;
  }

  function parseInline(s) {
    const out = [];
    let buf = '';
    const flush = () => { if (buf) { out.push({ t: 'text', v: buf }); buf = ''; } };
    for (let i = 0; i < s.length;) {
      const c = s[i];
      const rest = s.slice(i);
      if (c === '\\' && PUNCT.test(s[i + 1] || '')) { buf += s[i + 1]; i += 2; continue; }
      if (c === '\\' && s[i + 1] === '\n') { flush(); out.push({ t: 'br' }); i += 2; continue; }
      if (c === ' ' && /^ {2,}\n/.test(rest)) { flush(); out.push({ t: 'br' }); i += /^ +\n/.exec(rest)[0].length; continue; }
      if (c === '\n') { buf += ' '; i++; continue; }
      if (c === '`') {
        const run = /^`+/.exec(rest)[0];
        const end = s.indexOf(run, i + run.length);
        if (end > 0 && s[end + run.length] !== '`') {
          let code = s.slice(i + run.length, end).replace(/\n/g, ' ');
          if (/^ .* $/.test(code) && code.trim()) code = code.slice(1, -1);
          flush(); out.push({ t: 'code', v: code }); i = end + run.length; continue;
        }
        buf += run; i += run.length; continue;
      }
      if (c === '!' && s[i + 1] === '[') {
        const close = closeBracket(s, i + 1);
        const tgt = close > 0 ? linkTarget(s, close + 1) : null;
        if (tgt) { flush(); out.push({ t: 'img', alt: plain(parseInline(s.slice(i + 2, close))), src: tgt.href }); i = tgt.end; continue; }
      }
      if (c === '[') {
        const close = closeBracket(s, i);
        const tgt = close > 0 ? linkTarget(s, close + 1) : null;
        if (tgt) { flush(); out.push({ t: 'link', href: tgt.href, title: tgt.title, kids: parseInline(s.slice(i + 1, close)) }); i = tgt.end; continue; }
      }
      if (c === '<') {
        const m = /^<((?:https?:\/\/|mailto:)[^\s<>]+|[^\s<>@]+@[^\s<>@]+\.[a-z]{2,})>/i.exec(rest);
        if (m) { const href = /^(https?:|mailto:)/i.test(m[1]) ? m[1] : `mailto:${m[1]}`; flush(); out.push({ t: 'link', href, title: '', kids: [{ t: 'text', v: m[1] }] }); i += m[0].length; continue; }
      }
      if ((c === 'h' || c === 'H') && !/\w/.test(s[i - 1] || '')) {
        const m = /^https?:\/\/[^\s<>]*[^\s<>.,:;"')\]*_]/i.exec(rest);
        if (m) { flush(); out.push({ t: 'link', href: m[0], title: '', kids: [{ t: 'text', v: m[0] }] }); i += m[0].length; continue; }
      }
      if (c === '~' && s[i + 1] === '~') {
        const end = findClose(s, i + 2, '~~');
        if (end > i + 2) { flush(); out.push({ t: 'del', kids: parseInline(s.slice(i + 2, end)) }); i = end + 2; continue; }
      }
      if ((c === '*' || c === '_') && !(c === '_' && /\w/.test(s[i - 1] || ''))) {
        const dbl = s[i + 1] === c;
        const delim = dbl ? c + c : c;
        const next = s[i + delim.length] || '';
        if (next && !/\s/.test(next)) {
          const end = findClose(s, i + delim.length, delim);
          if (end > i + delim.length - 1 && end > i) { flush(); out.push({ t: dbl ? 'strong' : 'em', kids: parseInline(s.slice(i + delim.length, end)) }); i = end + delim.length; continue; }
        }
        buf += delim; i += delim.length; continue;
      }
      buf += c; i++;
    }
    flush();
    return out;
  }
  function plain(nodes) {
    return (nodes || []).map((n) => (n.t === 'text' || n.t === 'code' ? n.v : n.t === 'img' ? n.alt : n.t === 'br' ? ' ' : plain(n.kids))).join('');
  }

  // ---------- Blocks ----------
  const RE = {
    fence: /^( {0,3})(`{3,}|~{3,})[ \t]*([^`\s]*)[^`]*$/,
    heading: /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?(?:[ \t]+#+)?[ \t]*$/,
    hr: /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/,
    admon: /^ {0,3}(!!!|\?\?\?\+?)[ \t]+([\w-]+)(?:[ \t]+(?:-[ \t]+)?(?:"([^"]*)"|(.*?)))?[ \t]*$/,
    quote: /^ {0,3}> ?/,
    list: /^( {0,3})([-*+]|\d{1,9}[.)])([ \t]+|$)(.*)$/,
    tableSep: /^ {0,3}\|?[ \t]*:?-+:?[ \t]*(\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$/,
    setext: /^ {0,3}(=+|-+)[ \t]*$/,
  };
  const startsBlock = (line) => RE.fence.test(line) || RE.heading.test(line) || RE.hr.test(line) || RE.admon.test(line) || RE.quote.test(line) || RE.list.test(line);
  function splitRow(line) {
    let s = line.trim();
    if (s.startsWith('|')) s = s.slice(1);
    if (s.endsWith('|') && !s.endsWith('\\|')) s = s.slice(0, -1);
    const cells = [];
    let cur = '';
    let code = false;
    for (let i = 0; i < s.length; i++) {
      if (s[i] === '\\' && s[i + 1] === '|') { cur += '|'; i++; continue; }
      if (s[i] === '`') code = !code;
      if (s[i] === '|' && !code) { cells.push(cur.trim()); cur = ''; continue; }
      cur += s[i];
    }
    cells.push(cur.trim());
    return cells;
  }

  function parseBlocks(lines, ids) {
    const out = [];
    let i = 0;
    while (i < lines.length) {
      const line = lines[i];
      if (isBlank(line)) { i++; continue; }
      let m;
      // Fenced code
      if ((m = RE.fence.exec(line))) {
        const ind = m[1].length; const fence = m[2]; const body = [];
        i++;
        while (i < lines.length && !new RegExp(`^ {0,3}${escapeRe(fence[0])}{${fence.length},}[ \\t]*$`).test(lines[i])) { body.push(dedent(lines[i], ind)); i++; }
        i++;
        out.push({ type: 'code', lang: (m[3] || '').toLowerCase(), text: body.join('\n') });
        continue;
      }
      // Indented code (four spaces) when it does not continue anything
      if (indentOf(line) >= 4) {
        const body = [];
        while (i < lines.length && (indentOf(lines[i]) >= 4 || isBlank(lines[i]))) { body.push(lines[i].slice(4)); i++; }
        while (body.length && isBlank(body[body.length - 1])) body.pop();
        out.push({ type: 'code', lang: '', text: body.join('\n') });
        continue;
      }
      if ((m = RE.heading.exec(line))) { out.push(heading(m[1].length, m[2] || '', ids)); i++; continue; }
      if (RE.hr.test(line)) { out.push({ type: 'hr' }); i++; continue; }
      // Admonition: !!! note "Title", !!! note - Title, ??? note (folded), ???+ note (open)
      if ((m = RE.admon.exec(line))) {
        const body = [];
        i++;
        while (i < lines.length && (isBlank(lines[i]) || indentOf(lines[i]) >= 4)) { body.push(dedent(lines[i], 4)); i++; }
        while (body.length && isBlank(body[body.length - 1])) body.pop();
        const kind = m[2].toLowerCase();
        const title = m[3] !== undefined ? m[3] : (m[4] || kind.charAt(0).toUpperCase() + kind.slice(1));
        out.push({ type: 'admon', kind, title, fold: m[1].startsWith('???') ? (m[1].endsWith('+') ? 'open' : 'closed') : null, blocks: parseBlocks(body, ids) });
        continue;
      }
      if (RE.quote.test(line)) {
        const body = [];
        while (i < lines.length && !isBlank(lines[i]) && (RE.quote.test(lines[i]) || !startsBlock(lines[i]))) { body.push(lines[i].replace(RE.quote, '')); i++; }
        out.push({ type: 'quote', blocks: parseBlocks(body, ids) });
        continue;
      }
      // Table: a header row, a separator row, then rows that contain a pipe
      if (line.includes('|') && i + 1 < lines.length && RE.tableSep.test(lines[i + 1]) && lines[i + 1].includes('-')) {
        const head = splitRow(line);
        const align = splitRow(lines[i + 1]).map((c) => (/^:-+:$/.test(c) ? 'center' : /^-+:$/.test(c) ? 'right' : /^:-+$/.test(c) ? 'left' : ''));
        i += 2;
        const rows = [];
        while (i < lines.length && !isBlank(lines[i]) && lines[i].includes('|')) { rows.push(splitRow(lines[i])); i++; }
        out.push({ type: 'table', align: head.map((_, k) => align[k] || ''), head: head.map(parseInline), rows: rows.map((r) => head.map((_, k) => parseInline(r[k] || ''))) });
        continue;
      }
      if ((m = RE.list.exec(line))) { i = list(lines, i, out, ids); continue; }
      // Paragraph, or a setext heading when underlined
      const para = [];
      while (i < lines.length && !isBlank(lines[i]) && (para.length === 0 || !startsBlock(lines[i]) || RE.setext.test(lines[i]))) {
        if (para.length && RE.setext.test(lines[i])) {
          const level = lines[i].trim()[0] === '=' ? 1 : 2;
          out.push(heading(level, para.join(' ').trim(), ids));
          para.length = 0; i++;
          break;
        }
        if (para.length && lines[i].includes('|') && i + 1 < lines.length && RE.tableSep.test(lines[i + 1])) break;
        para.push(lines[i].replace(/^ {0,3}/, '')); i++;
      }
      if (para.length) out.push({ type: 'para', inl: parseInline(para.join('\n').replace(/[ \t]+$/, '')) });
    }
    return out;
  }
  function heading(level, text, ids) {
    const inl = parseInline(text.trim());
    const base = slugify(plain(inl)) || 'section';
    let id = base;
    for (let n = 1; ids.has(id); n++) id = `${base}_${n}`;
    ids.add(id);
    return { type: 'heading', level, id, inl };
  }
  // A list and its items. Lines indented to the item's content column (or lazily continuing a
  // paragraph) belong to the item; they are parsed again as blocks, which gives nested lists.
  function list(lines, i, out, ids) {
    const first = RE.list.exec(lines[i]);
    const ordered = /\d/.test(first[2]);
    const node = { type: 'list', ordered, start: ordered ? parseInt(first[2], 10) : 1, items: [], loose: false };
    const baseIndent = first[1].length;
    while (i < lines.length) {
      const m = RE.list.exec(lines[i]);
      if (!m || m[1].length > baseIndent + 3 || /\d/.test(m[2]) !== ordered) break;
      const content = m[1].length + m[2].length + (m[3].length > 4 || !m[4] ? 1 : m[3].length);
      const body = [m[4]];
      i++;
      let sawBlank = false;
      while (i < lines.length) {
        const l = lines[i];
        if (isBlank(l)) { body.push(''); i++; sawBlank = true; continue; }
        if (indentOf(l) >= content) { if (sawBlank) node.loose = node.loose || body.slice(0, -1).some((x) => x !== ''); body.push(dedent(l, content)); i++; sawBlank = false; continue; }
        if (!sawBlank && !startsBlock(l)) { body.push(l.trim()); i++; continue; }
        break;
      }
      while (body.length && body[body.length - 1] === '') body.pop();
      const nextItem = i < lines.length ? RE.list.exec(lines[i]) : null;
      if (sawBlank && nextItem && nextItem[1].length <= baseIndent + 3 && /\d/.test(nextItem[2]) === ordered) node.loose = true;
      let task = null;
      const tm = /^\[([ xX])\][ \t]+/.exec(body[0]);
      if (tm) { task = tm[1] !== ' '; body[0] = body[0].slice(tm[0].length); }
      node.items.push({ task, blocks: parseBlocks(body, ids) });
      if (sawBlank && !(i < lines.length && RE.list.test(lines[i]))) break;
    }
    out.push(node);
    return i;
  }

  function parse(markdown) {
    let text = String(markdown || '').replace(/\r\n?/g, '\n');
    const fm = /^---\n[\s\S]*?\n---\n?/.exec(text);
    if (fm) text = text.slice(fm[0].length);
    const lines = text.split('\n').map(expandTabs);
    return parseBlocks(lines, new Set());
  }

  // ---------- Links ----------
  // Where a link in an article goes: another bundled article, a heading on this page, or the web.
  function resolveLink(fromPath, href, known) {
    const h = String(href || '').trim();
    if (!h) return { kind: 'none' };
    if (h.startsWith('#')) return { kind: 'anchor', anchor: decodeURIComponent(h.slice(1)) };
    if (/^(https?:)\/\//i.test(h)) return { kind: 'external', url: h };
    if (/^mailto:/i.test(h)) return { kind: 'external', url: h };
    if (/^[a-z][a-z0-9+.-]*:/i.test(h) || h.startsWith('//')) return { kind: 'blocked', url: h };
    const [pathPart, anchor] = h.split('#');
    const dir = String(fromPath || '').split('/').slice(0, -1);
    const parts = pathPart.startsWith('/') ? [] : dir.slice();
    for (const seg of decodeURIComponent(pathPart).split('/')) {
      if (!seg || seg === '.') continue;
      if (seg === '..') parts.pop(); else parts.push(seg);
    }
    let target = parts.join('/');
    const has = (p) => (known ? known.has(p) : /\.md$/i.test(p));
    if (!has(target)) {
      const candidates = [`${target.replace(/\/$/, '')}.md`, `${target.replace(/\/$/, '')}/index.md`, `docs/${target}`, `docs/${target.replace(/\/$/, '')}.md`];
      const hit = candidates.find(has);
      if (hit) target = hit;
      else return { kind: 'missing', path: target, anchor: anchor || '' };
    }
    return { kind: 'doc', path: target, anchor: anchor ? decodeURIComponent(anchor) : '' };
  }

  // ---------- Rendering ----------
  // el(tag, attrs, children) builds one element; children are elements or plain strings (text).
  // opts: { path, known (Set of article paths) }
  function render(tree, el, opts = {}) {
    const inline = (nodes) => nodes.map((n) => {
      switch (n.t) {
        case 'text': return n.v;
        case 'code': return el('code', {}, [n.v]);
        case 'strong': return el('strong', {}, inline(n.kids));
        case 'em': return el('em', {}, inline(n.kids));
        case 'del': return el('del', {}, inline(n.kids));
        case 'br': return el('br', {}, []);
        case 'img': return el('span', { class: 'mdimg', role: 'img', 'aria-label': `Image: ${n.alt || 'no description'}. Images are not bundled with the offline documentation.`, title: 'Images are not bundled with the offline documentation.' }, [`[Image: ${n.alt || 'no description'}]`]);
        case 'link': {
          const r = resolveLink(opts.path, n.href, opts.known);
          const kids = inline(n.kids);
          if (r.kind === 'doc') return el('a', { href: '#', class: 'mdlink', 'data-doc': r.path, 'data-anchor': r.anchor || null, title: n.title || null }, kids);
          if (r.kind === 'anchor') return el('a', { href: '#', class: 'mdlink', 'data-anchor': r.anchor, title: n.title || null }, kids);
          if (r.kind === 'external') return el('a', { href: r.url, class: 'mdlink ext', 'data-ext': r.url, rel: 'noopener noreferrer', target: '_blank', title: n.title || r.url }, kids);
          if (r.kind === 'missing') return el('span', { class: 'mdlink missing', title: `${r.path} is not part of the bundled documentation.` }, kids);
          return el('span', { class: 'mdlink blocked', title: 'This link is not opened by the documentation browser.' }, kids);
        }
        default: return '';
      }
    });
    const block = (b, tight) => {
      switch (b.type) {
        case 'heading': return el(`h${b.level}`, { id: b.id, class: 'mdh' }, [...inline(b.inl), ' ', el('a', { href: '#', class: 'mdanchor', 'data-anchor': b.id, 'aria-label': `Link to this section: ${plain(b.inl)}` }, ['#'])]);
        case 'para': return tight ? el('span', { class: 'mdtight' }, inline(b.inl)) : el('p', {}, inline(b.inl));
        case 'hr': return el('hr', {}, []);
        case 'code': return el('div', { class: 'mdcode' }, [
          el('div', { class: 'mdcodebar' }, [el('span', { class: 'mdlang' }, [b.lang || 'text']), el('button', { type: 'button', class: 'mdcopy', 'aria-label': 'Copy this code' }, ['Copy'])]),
          el('pre', {}, [el('code', { 'data-lang': b.lang || null }, [b.text])])]);
        case 'quote': return el('blockquote', {}, b.blocks.map((x) => block(x)));
        case 'admon': {
          const kids = b.blocks.map((x) => block(x));
          if (b.fold) return el('details', { class: `admon admon-${b.kind}`, open: b.fold === 'open' ? true : null }, [el('summary', { class: 'admon-title' }, [b.title]), ...kids]);
          return el('aside', { class: `admon admon-${b.kind}`, role: 'note', 'aria-label': b.title || b.kind }, [b.title ? el('p', { class: 'admon-title' }, [b.title]) : null, ...kids]);
        }
        case 'list': return el(b.ordered ? 'ol' : 'ul', { start: b.ordered && b.start !== 1 ? String(b.start) : null, class: b.items.some((x) => x.task !== null) ? 'tasks' : null },
          b.items.map((it) => el('li', { class: it.task !== null ? 'task' : null }, [
            it.task !== null ? el('span', { class: `taskbox${it.task ? ' done' : ''}`, role: 'img', 'aria-label': it.task ? 'Done' : 'Not done' }, [it.task ? '☑' : '☐']) : null,
            ...it.blocks.map((x, k) => block(x, !b.loose && x.type === 'para' && k === 0))])));
        case 'table': return el('div', { class: 'mdtable' }, [el('table', {}, [
          el('thead', {}, [el('tr', {}, b.head.map((c, k) => el('th', { class: b.align[k] ? `al-${b.align[k]}` : null }, inline(c))))]),
          el('tbody', {}, b.rows.map((r) => el('tr', {}, r.map((c, k) => el('td', { class: b.align[k] ? `al-${b.align[k]}` : null }, inline(c))))))])]);
        default: return null;
      }
    };
    return tree.map((b) => block(b));
  }

  // An HTML string from the tree, with every piece of text and every attribute escaped.
  function toHTML(tree, opts) {
    const VOID = new Set(['br', 'hr']);
    const el = (tag, attrs, kids) => {
      const a = Object.entries(attrs || {}).filter(([, v]) => v != null && v !== false).map(([k, v]) => (v === true ? ` ${k}` : ` ${k}="${escapeHtml(v)}"`)).join('');
      if (VOID.has(tag)) return `<${tag}${a}>`;
      return `<${tag}${a}>${(kids || []).filter((k) => k != null).map((k) => (typeof k === 'string' ? escapeHtml(k) : k.html)).join('')}</${tag}>`;
    };
    const wrap = (tag, attrs, kids) => ({ html: el(tag, attrs, kids) });
    return render(tree, wrap, opts).filter(Boolean).map((x) => x.html).join('\n');
  }

  // Headings for a table of contents.
  function toc(tree, maxLevel = 3) {
    const out = [];
    const walk = (blocks) => blocks.forEach((b) => {
      if (b.type === 'heading' && b.level >= 2 && b.level <= maxLevel) out.push({ level: b.level, id: b.id, text: plain(b.inl) });
      if (b.blocks) walk(b.blocks);
      if (b.items) b.items.forEach((it) => walk(it.blocks));
    });
    walk(tree);
    return out;
  }

  // The visible words of an article, for searching and counting.
  function textOf(tree) {
    const parts = [];
    const walk = (blocks) => blocks.forEach((b) => {
      if (b.inl) parts.push(plain(b.inl));
      if (b.type === 'code') parts.push(b.text);
      if (b.type === 'admon' && b.title) parts.push(b.title);
      if (b.type === 'table') { parts.push(b.head.map(plain).join(' ')); b.rows.forEach((r) => parts.push(r.map(plain).join(' '))); }
      if (b.blocks) walk(b.blocks);
      if (b.items) b.items.forEach((it) => walk(it.blocks));
    });
    walk(tree);
    return parts.join('\n');
  }

  // A global regular expression for a search box value, or null when there is nothing valid to find.
  function searchRegex(value, { regex = false, icase = true } = {}) {
    if (!value) return null;
    try { const re = new RegExp(regex ? value : escapeRe(value), icase ? 'gi' : 'g'); return re.test('') ? null : (re.lastIndex = 0, re); } catch { return null; }
  }
  function countMatches(text, re, cap = 9999) {
    if (!re) return 0;
    re.lastIndex = 0;
    let n = 0;
    let m;
    while ((m = re.exec(text)) && n < cap) { n++; if (m[0] === '') re.lastIndex++; }
    re.lastIndex = 0;
    return n;
  }
  // Splits text into [{ text, hit }] pieces for highlighting.
  function splitMatches(text, re) {
    if (!re) return [{ text, hit: false }];
    re.lastIndex = 0;
    const out = [];
    let last = 0;
    let m;
    while ((m = re.exec(text))) {
      if (m[0] === '') { re.lastIndex++; continue; }
      if (m.index > last) out.push({ text: text.slice(last, m.index), hit: false });
      out.push({ text: m[0], hit: true });
      last = m.index + m[0].length;
    }
    if (last < text.length) out.push({ text: text.slice(last), hit: false });
    re.lastIndex = 0;
    return out;
  }

  return { parse, parseInline, render, toHTML, toc, textOf, resolveLink, slugify, escapeHtml, searchRegex, countMatches, splitMatches, plain };
});
