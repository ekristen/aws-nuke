'use strict';
// The battlefield shown during real runs. Every unit is a resource reported by aws-nuke in this run,
// and every animation is started by a state change the engine reported. Nothing is scripted.
(function () {
  const { h } = window.UI;
  const MAX_UNITS = 40;
  const W = 1000; const HGT = 560;

  class Battle {
    constructor(dependsOn = {}) {
      this.dependsOn = dependsOn;
      this.units = new Map();
      this.groups = false;
      this.reduce = matchMedia('(prefers-reduced-motion: reduce)').matches || document.documentElement.classList.contains('calm-motion');
      this.field = h('div.battle', { role: 'img', 'aria-label': 'Battlefield: each unit is a resource in this run' }, h('div.sky'), h('div.banner', h('b', '☢ REAL RUN IN PROGRESS ☢')));
      this.log = h('div.report', { role: 'log', 'aria-live': 'polite', 'aria-label': 'Battle report' });
      this.stats = { removed: 0, failed: 0, kept: 0, fighting: 0 };
      this.statsEl = h('div.legend');
      this.layoutSoon = null;
      this.el = h('div.stack', this.field, this.statsEl, h('div.card', h('h2', 'Battle report'), this.log));
      this.timers = new Set();
      this.drawStats();
    }

    destroy() { for (const t of this.timers) clearInterval(t); this.timers.clear(); }

    key(ev) { return this.groups ? ev.type : `${ev.region}|${ev.type}|${ev.id}`; }

    depthOf(type, present, seen = new Set()) {
      if (seen.has(type)) return 0;
      seen.add(type);
      const ds = (this.dependsOn[type] || []).filter((t) => present.has(t));
      return ds.length ? 1 + Math.max(...ds.map((t) => this.depthOf(t, present, seen))) : 0;
    }

    unitFor(ev) {
      if (!this.groups && this.units.size >= MAX_UNITS) this.regroup();
      const k = this.key(ev);
      let u = this.units.get(k);
      if (!u) {
        u = { key: k, type: ev.type, id: this.groups ? '' : ev.id, region: ev.region, big: !!ev.big, members: new Map(), state: 'queued' };
        u.hp = h('i', { style: { width: '100%' } });
        u.badge = h('span.badge', { hidden: true });
        u.el = h('div.unit' + (u.big ? '.big' : ''), h('div.t', ev.type), h('div.i', this.groups ? '' : `${ev.id} · ${ev.region}`), h('div.hp', u.hp), u.badge);
        this.units.set(k, u);
        this.field.append(u.el);
        this.scheduleLayout();
      }
      if (ev.big) u.big = true;
      return u;
    }

    regroup() {
      this.groups = true;
      const old = [...this.units.values()];
      this.units.clear();
      for (const o of old) o.el.remove();
      for (const o of old) for (const [mk, m] of o.members) { const g = this.unitFor(m); g.members.set(mk, m); }
      for (const u of this.units.values()) this.refresh(u);
      this.say('k', `More than ${MAX_UNITS} resources: units now stand for resource types.`);
    }

    scheduleLayout() {
      clearTimeout(this.layoutSoon);
      this.layoutSoon = setTimeout(() => this.layout(), 60);
    }

    layout() {
      const present = new Set([...this.units.values()].map((u) => u.type));
      const cols = new Map();
      for (const u of this.units.values()) { const d = this.depthOf(u.type, present); (cols.get(d) || cols.set(d, []).get(d)).push(u); }
      const maxD = Math.max(0, ...cols.keys());
      const fw = this.field.clientWidth || W; const fh = (this.field.clientHeight || HGT + 80) - 60;
      for (const [d, list] of cols) {
        list.forEach((u, i) => {
          const w = u.big ? 180 : 156;
          const x = 120 + (maxD ? d * ((fw - 120 - w - 40) / maxD) : (fw - w) / 2 - 120);
          const slot = fh / list.length;
          const y = 50 + (i + 0.5) * slot - (u.big ? 46 : 38);
          Object.assign(u.el.style, { left: `${Math.round(x)}px`, top: `${Math.round(Math.max(44, y))}px`, width: `${w}px` });
        });
      }
    }

    center(u) { return { x: u.el.offsetLeft + u.el.offsetWidth / 2, y: u.el.offsetTop + u.el.offsetHeight / 2 }; }

    fx(cls, x, y, life = 1800) {
      if (this.reduce) return;
      const e = h('div.' + cls, { style: { left: `${x}px`, top: `${y}px` } });
      this.field.append(e);
      setTimeout(() => e.remove(), life);
    }

    attack(u) {
      if (u.attackTimer || this.reduce) return;
      const c = () => this.center(u);
      const squad = [0, 1, 2].map((i) => { const s = h('div.soldier'); this.field.append(s); return s; });
      u.squad = squad;
      const place = () => { const p = c(); squad.forEach((s, i) => { s.style.left = `${p.x - u.el.offsetWidth / 2 - 50 - i * 18}px`; s.style.top = `${p.y - 10 + (i - 1) * 16}px`; }); };
      place();
      u.attackTimer = setInterval(() => {
        place();
        const p = c();
        const t = h('div.tracer', { style: { left: `${p.x - u.el.offsetWidth / 2 - 72}px`, top: `${p.y + (Math.random() * 30 - 15)}px` } });
        this.field.append(t);
        setTimeout(() => t.remove(), 400);
      }, 260);
      this.timers.add(u.attackTimer);
      if (u.big) {
        const p = c();
        this.fx('missile', p.x - 5, p.y - 60, 1000);
      }
    }

    ceasefire(u) {
      if (u.attackTimer) { clearInterval(u.attackTimer); this.timers.delete(u.attackTimer); u.attackTimer = null; }
      if (u.squad) { u.squad.forEach((s) => s.remove()); u.squad = null; }
    }

    refresh(u) {
      const states = [...u.members.values()].map((m) => m.state);
      const n = states.length || 1;
      const removed = states.filter((s) => s === 'removed').length;
      let st = 'queued';
      if (states.some((s) => s === 'removing')) st = 'fighting';
      else if (states.some((s) => s === 'failed')) st = 'blocked';
      else if (states.length && states.every((s) => s === 'filtered')) st = 'kept';
      else if (states.length && states.every((s) => s === 'removed' || s === 'filtered')) st = 'removed';
      else if (states.some((s) => s === 'waiting' || s === 'hold')) st = 'held';
      u.hp.style.width = `${Math.round(100 * (1 - removed / n))}%`;
      if (this.groups) u.el.querySelector('.i').textContent = `${n} resource${n === 1 ? '' : 's'} · ${removed} down`;
      if (st === u.state) return;
      const prev = u.state;
      u.state = st;
      u.el.classList.remove('fighting', 'removed', 'blocked', 'held', 'kept');
      if (st !== 'queued') u.el.classList.add(st);
      u.badge.hidden = !['blocked', 'held', 'kept'].includes(st);
      u.badge.textContent = st === 'blocked' ? 'BLOCKED' : st === 'held' ? 'WAITING' : st === 'kept' ? 'KEPT' : '';
      if (st === 'kept' && !u.el.querySelector('.shieldfx')) u.el.append(h('div.shieldfx'));
      if (st === 'fighting') this.attack(u); else this.ceasefire(u);
      if (st === 'removed' && prev !== 'removed') {
        const p = this.center(u);
        this.fx('smoke', p.x - 20, p.y - 20);
        if (u.big) {
          this.fx('flashfx', 0, 0, 700);
          this.fx('mushroom', p.x - 80, p.y - 150, 2600);
          this.fx('shockring', p.x - 60, p.y - 60, 1300);
          if (!this.reduce) { this.field.style.animation = 'shake .12s 6'; setTimeout(() => { this.field.style.animation = ''; }, 800); }
        }
      }
    }

    say(cls, text) {
      const line = h('div.' + cls, `${new Date().toLocaleTimeString([], { hour12: false })}  ${text}`);
      this.log.prepend(line);
      while (this.log.childNodes.length > 400) this.log.lastChild.remove();
    }

    drawStats() {
      const s = this.stats;
      this.statsEl.replaceChildren(
        h('span', `⚔ fighting ${s.fighting}`), h('span', `☠ removed ${s.removed}`), h('span', `⛔ blocked ${s.failed}`), h('span', `🛡 kept by filters ${s.kept}`),
        h('span', 'Soldiers attack normal resources. Big resources, like VPCs, clusters and buckets, get a nuke.'));
    }

    event(ev) {
      if (ev.kind !== 'item') return;
      const u = this.unitFor(ev);
      const mk = `${ev.region}|${ev.type}|${ev.id}`;
      const before = (u.members.get(mk) || {}).state;
      u.members.set(mk, { region: ev.region, type: ev.type, id: ev.id, state: ev.state, big: ev.big });
      if (before !== ev.state) {
        const name = `${ev.type} ${ev.id} (${ev.region})`;
        if (ev.state === 'removing') this.say('b', `${ev.big ? '☢ Nuke inbound on' : '⚔ Attacking'} ${name}`);
        if (ev.state === 'removed') { this.stats.removed++; this.say('r', `☠ ${name} is down`); }
        if (ev.state === 'failed') { this.stats.failed++; this.say('f', `⛔ ${name} is blocked${ev.reason ? `: ${ev.reason}` : ''}`); }
        if (ev.state === 'filtered') { this.stats.kept++; this.say('k', `🛡 ${name} is kept by a filter`); }
        if (ev.state === 'waiting') this.say('b', `⏳ ${name} waits for ${ev.reason || 'its dependents'}`);
      }
      this.refresh(u);
      this.stats.fighting = [...this.units.values()].filter((x) => x.state === 'fighting').length;
      this.drawStats();
    }

    dependencyPass(d) {
      this.say('b', `↻ Dependency pass: deleting dependents first, then retrying ${d.blocked.length} blocked resource(s). Types: ${d.types.join(', ')}`);
    }

    done(rec) {
      for (const u of this.units.values()) this.ceasefire(u);
      const banner = this.field.querySelector('.banner b');
      if (banner) banner.textContent = rec && rec.code === 0 ? '✔ RUN COMPLETE' : '⚠ RUN ENDED WITH BLOCKED RESOURCES';
      this.say(rec && rec.code === 0 ? 'r' : 'f', rec && rec.code === 0 ? 'Run complete.' : 'Run ended. Some resources are still blocked; see Results.');
    }
  }

  window.Battle = Battle;
})();
