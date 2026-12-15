'use strict';
// Keyboard shortcut registry. One place defines every shortcut: the key handler dispatches from it,
// and right-click menus, the command palette and the shortcuts list display from it, so what a
// menu shows is always the binding that really runs. Combos are written "Mod+Shift+F", where Mod
// is Ctrl on Windows and Linux and Command on macOS; "Ctrl" always means the Control key.
// In node this file exports the pure functions; in a browser it sets window.Keys to a registry.
(function (root, f) {
  const M = f();
  if (typeof module === 'object' && module.exports) module.exports = M;
  else { root.Keys = M.createRegistry(M.detectPlatform(root.navigator)); if (root.document) root.Keys.install(root.document); }
})(typeof self !== 'undefined' ? self : this, function () {
  const NAMED = { esc: 'Escape', escape: 'Escape', del: 'Delete', delete: 'Delete', tab: 'Tab', enter: 'Enter', return: 'Enter', space: ' ', menu: 'ContextMenu', contextmenu: 'ContextMenu', up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight', home: 'Home', end: 'End', backspace: 'Backspace', pageup: 'PageUp', pagedown: 'PageDown' };

  function detectPlatform(nav) {
    const n = nav || {};
    const s = `${(n.userAgentData && n.userAgentData.platform) || ''} ${n.platform || ''} ${n.userAgent || ''}`;
    if (/mac|iphone|ipad/i.test(s)) return 'mac';
    if (/win/i.test(s)) return 'windows';
    return 'linux';
  }

  // "Mod+Shift+F" -> { mod, ctrl, alt, shift, meta, key }
  function parse(combo) {
    const out = { mod: false, ctrl: false, alt: false, shift: false, meta: false, key: '' };
    const parts = String(combo || '').split('+').map((x) => x.trim());
    // A literal "+" key is written "Shift+=" or "Plus"; an empty part after a split is not allowed.
    if (!parts.length || parts.some((p) => !p)) throw new Error(`Shortcut "${combo}" is not valid.`);
    for (const p of parts.slice(0, -1)) {
      const k = p.toLowerCase();
      if (k === 'mod') out.mod = true; else if (k === 'ctrl' || k === 'control') out.ctrl = true; else if (k === 'alt' || k === 'option') out.alt = true;
      else if (k === 'shift') out.shift = true; else if (k === 'meta' || k === 'cmd' || k === 'command' || k === 'win' || k === 'super') out.meta = true;
      else throw new Error(`Shortcut "${combo}" has an unknown modifier "${p}".`);
    }
    const last = parts[parts.length - 1];
    out.key = NAMED[last.toLowerCase()] || (/^f([1-9]|1[0-2])$/i.test(last) ? last.toUpperCase() : last.length === 1 ? last.toUpperCase() : last);
    if (out.key === 'Plus') out.key = '+';
    return out;
  }

  const MAC_KEY = { Escape: 'Esc', Delete: '⌦', Backspace: '⌫', Tab: '⇥', Enter: '↩', ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→', ' ': 'Space', ContextMenu: 'Menu' };
  const PC_KEY = { Escape: 'Esc', ' ': 'Space', ContextMenu: 'Menu', ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right' };
  // Platform notation: macOS uses symbols in the order Control Option Shift Command, others "Ctrl+Alt+Shift+Key".
  function format(combo, platform) {
    const c = parse(combo);
    if (platform === 'mac') {
      return `${c.ctrl ? '⌃' : ''}${c.alt ? '⌥' : ''}${c.shift ? '⇧' : ''}${c.mod || c.meta ? '⌘' : ''}${MAC_KEY[c.key] || c.key}`;
    }
    const mods = [];
    if (c.ctrl || c.mod) mods.push('Ctrl');
    if (c.alt) mods.push('Alt');
    if (c.shift) mods.push('Shift');
    if (c.meta) mods.push(platform === 'windows' ? 'Win' : 'Super');
    return [...mods, PC_KEY[c.key] || c.key].join('+');
  }
  // The value for aria-keyshortcuts (WAI-ARIA names: Control, Alt, Shift, Meta).
  function aria(combo, platform) {
    const c = parse(combo);
    const mods = [];
    if (c.ctrl || (c.mod && platform !== 'mac')) mods.push('Control');
    if (c.alt) mods.push('Alt');
    if (c.shift) mods.push('Shift');
    if (c.meta || (c.mod && platform === 'mac')) mods.push('Meta');
    const key = c.key === ' ' ? 'Space' : c.key;
    return [...mods, key].join('+');
  }
  // Does a keyboard event (or a plain {key, ctrlKey, ...} object) press this combo?
  function matches(combo, e, platform) {
    const c = parse(combo);
    const wantCtrl = c.ctrl || (c.mod && platform !== 'mac');
    const wantMeta = c.meta || (c.mod && platform === 'mac');
    let ctrl = !!e.ctrlKey; let meta = !!e.metaKey;
    // On macOS, Mod also answers to Control so the documented Ctrl+Shift+F keeps working there.
    if (platform === 'mac' && c.mod && !c.ctrl && !meta && ctrl) { ctrl = false; meta = true; }
    if (ctrl !== wantCtrl || meta !== wantMeta || !!e.altKey !== c.alt || !!e.shiftKey !== c.shift) return false;
    const k = String(e.key || '');
    if (c.key.length === 1) return k.toUpperCase() === c.key || (e.code && e.code === `Key${c.key}`);
    return k === c.key;
  }

  function createRegistry(platform) {
    const plat = platform || 'linux';
    const list = [];
    const byId = new Map();
    // bind({ id, combo, label, run(e), when(e), keepDefault, owner })
    // run: what the shortcut does. Leave run out for a binding another module handles itself
    // (owner names it); it is still listed and displayed, and never dispatched here.
    function bind(b) {
      if (!b || !b.id || !b.combo) throw new Error('A shortcut needs an id and a combo.');
      parse(b.combo);
      const clash = list.find((x) => x.id !== b.id && x.combo.toLowerCase() === b.combo.toLowerCase() && !x.scope && !b.scope);
      if (clash) throw new Error(`${b.combo} is already used by "${clash.label || clash.id}".`);
      unbind(b.id);
      const entry = Object.assign({ label: b.id }, b);
      list.push(entry); byId.set(b.id, entry);
      return entry;
    }
    function unbind(id) { const e = byId.get(id); if (!e) return; list.splice(list.indexOf(e), 1); byId.delete(id); }
    const comboOf = (idOrCombo) => { const e = byId.get(idOrCombo); return e ? e.combo : idOrCombo; };
    const has = (id) => byId.has(id);
    function label(idOrCombo) { try { return idOrCombo ? format(comboOf(idOrCombo), plat) : ''; } catch { return ''; } }
    function ariaOf(idOrCombo) { try { return idOrCombo ? aria(comboOf(idOrCombo), plat) : ''; } catch { return ''; } }
    function find(e) { return list.filter((b) => matches(b.combo, e, plat)); }
    function dispatch(e) {
      for (const b of find(e)) {
        if (typeof b.run !== 'function') continue;
        if (b.when && !b.when(e)) continue;
        if (!b.keepDefault) e.preventDefault && e.preventDefault();
        b.run(e);
        return true;
      }
      return false;
    }
    let installed = false;
    function install(doc) { if (installed) return; installed = true; doc.addEventListener('keydown', (e) => { if (!e.defaultPrevented || e.key === 'Escape') dispatch(e); }); }
    return {
      platform: plat, bind, unbind, has, get: (id) => byId.get(id) || null, label, aria: ariaOf, list: () => list.slice(), find, dispatch, install, combo: comboOf,
      format: (c) => format(c, plat), parse, matches: (c, e) => matches(c, e, plat),
    };
  }

  return { detectPlatform, parse, format, aria, matches, createRegistry };
});
