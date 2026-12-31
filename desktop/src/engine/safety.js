'use strict';
// Launch code, lockout, confirmation levels and single-use confirmation tokens.
const crypto = require('crypto');

const LEVELS = {
  1: { name: 'Hold to confirm', game: 'hold' },
  2: { name: 'Cut the wires', game: 'wires' },
  3: { name: 'Two keys and the slider', game: 'keys' },
  4: { name: 'Launch code', game: 'launch' },
};

// Which level each action needs.
const ACTION_LEVEL = {
  'config.save': 1, 'history.clear-one': 1, 'export': 1,
  'blocklist.remove': 2, 'preset.delete': 2, 'config.overwrite': 2, 'history.clear-all': 2, 'signout': 2,
  'run.real': 3, 'run.reset': 3, 'snapshot.delete': 2,
  'run.full-nuke': 4,
};

const MAX_TRIES = 5;
const LOCK_MS = 60 * 60 * 1000;
const TOKEN_MS = 2 * 60 * 1000;
const CODE_RE = /^\d{6,8}$/;

function hashCode(code, salt = crypto.randomBytes(16).toString('hex')) {
  if (!CODE_RE.test(String(code))) throw new Error('A launch code is 6 to 8 digits.');
  const hash = crypto.scryptSync(String(code), salt, 32, { N: 16384, r: 8, p: 1 }).toString('hex');
  return { salt, hash, algo: 'scrypt-16384-8-1' };
}

class Safety {
  // store: { get(key), set(key, value) } persisted by the caller.
  constructor(store, now = () => Date.now()) { this.store = store; this.now = now; this.tokens = new Map(); }

  hasLaunchCode() { return !!this.store.get('launchCode'); }

  setLaunchCode(newCode, currentCode) {
    if (this.hasLaunchCode()) {
      const v = this.verifyLaunchCode(currentCode);
      if (!v.ok) return v;
    }
    this.store.set('launchCode', hashCode(newCode));
    this.store.set('launchTries', { count: 0, lockedUntil: 0 });
    return { ok: true };
  }

  lockState() {
    const t = this.store.get('launchTries') || { count: 0, lockedUntil: 0 };
    if (t.lockedUntil && t.lockedUntil <= this.now()) return { count: 0, lockedUntil: 0 };
    return t;
  }

  verifyLaunchCode(code) {
    const saved = this.store.get('launchCode');
    if (!saved) return { ok: false, error: 'Set a launch code in Settings first.' };
    const t = this.lockState();
    if (t.lockedUntil > this.now()) return { ok: false, locked: true, lockedUntil: t.lockedUntil, error: 'Full nuke is locked after 5 wrong codes.' };
    let ok = false;
    if (CODE_RE.test(String(code || ''))) {
      const h = crypto.scryptSync(String(code), saved.salt, 32, { N: 16384, r: 8, p: 1 });
      ok = crypto.timingSafeEqual(h, Buffer.from(saved.hash, 'hex'));
    }
    if (ok) { this.store.set('launchTries', { count: 0, lockedUntil: 0 }); return { ok: true }; }
    const count = t.count + 1;
    const lockedUntil = count >= MAX_TRIES ? this.now() + LOCK_MS : 0;
    this.store.set('launchTries', { count, lockedUntil });
    return { ok: false, triesLeft: Math.max(0, MAX_TRIES - count), locked: !!lockedUntil, lockedUntil, error: lockedUntil ? 'Full nuke is locked for 1 hour.' : 'Wrong launch code.' };
  }

  // The UI calls this when the minigame for `action` is finished. Level 4 also needs the launch code.
  issueToken(action, subject, proof = {}) {
    const level = ACTION_LEVEL[action];
    if (!level) return { ok: false, error: `Unknown action ${action}.` };
    if (level >= 3 && proof.game !== LEVELS[level].game) return { ok: false, error: 'Finish the confirmation game first.' };
    if (level === 4) {
      const v = this.verifyLaunchCode(proof.code);
      if (!v.ok) return v;
    }
    const token = crypto.randomBytes(24).toString('hex');
    this.tokens.set(token, { action, subject, expires: this.now() + TOKEN_MS });
    return { ok: true, token, level, expires: this.now() + TOKEN_MS };
  }

  // Single use. subject ties the token to one exact config and account.
  consumeToken(token, action, subject) {
    const t = this.tokens.get(token);
    this.tokens.delete(token);
    if (!t) return false;
    return t.action === action && t.subject === subject && t.expires > this.now();
  }
}

module.exports = { Safety, LEVELS, ACTION_LEVEL, hashCode, MAX_TRIES, LOCK_MS };
