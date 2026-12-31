'use strict';
// Sign-in for the web versions. The first account created becomes the owner.
const crypto = require('crypto');

const SESSION_MS = 12 * 60 * 60 * 1000;

function hashPassword(pw, salt = crypto.randomBytes(16).toString('hex')) {
  return { salt, hash: crypto.scryptSync(String(pw), salt, 64, { N: 16384, r: 8, p: 1 }).toString('hex') };
}

class Auth {
  constructor(store, now = () => Date.now()) { this.store = store; this.now = now; this.sessions = new Map(); this.failures = new Map(); }
  hasOwner() { return !!this.store.get('owner'); }
  // Sign-up is open only until the first account exists.
  setup(username, password, confirm) {
    if (this.hasOwner()) return { ok: false, error: 'Sign-up is closed. This server already has its owner.' };
    if (!/^[A-Za-z0-9_.-]{3,32}$/.test(username || '')) return { ok: false, error: 'User names are 3 to 32 letters, numbers, dot, dash or underscore.' };
    if (!password || password.length < 12) return { ok: false, error: 'Use a password of at least 12 characters.' };
    if (password !== confirm) return { ok: false, error: 'The two passwords do not match.' };
    this.store.set('owner', Object.assign({ username }, hashPassword(password)));
    return this.issue(username);
  }
  login(username, password, ip = '') {
    const f = this.failures.get(ip) || { n: 0, until: 0 };
    if (f.until > this.now()) return { ok: false, error: 'Too many tries. Wait a few minutes.' };
    const o = this.store.get('owner');
    let ok = false;
    if (o && username === o.username) {
      const h = hashPassword(password || '', o.salt).hash;
      ok = crypto.timingSafeEqual(Buffer.from(h, 'hex'), Buffer.from(o.hash, 'hex'));
    }
    if (!ok) {
      const n = f.n + 1;
      this.failures.set(ip, { n, until: n >= 5 ? this.now() + 5 * 60 * 1000 : 0 });
      return { ok: false, error: 'Wrong user name or password.' };
    }
    this.failures.delete(ip);
    return this.issue(username);
  }
  issue(username) {
    const sid = crypto.randomBytes(32).toString('hex');
    const csrf = crypto.randomBytes(16).toString('hex');
    this.sessions.set(sid, { username, csrf, expires: this.now() + SESSION_MS });
    return { ok: true, sid, csrf, username };
  }
  check(sid) {
    const s = sid && this.sessions.get(sid);
    if (!s || s.expires < this.now()) { if (sid) this.sessions.delete(sid); return null; }
    return s;
  }
  logout(sid) { this.sessions.delete(sid); }
}

module.exports = { Auth, hashPassword };
