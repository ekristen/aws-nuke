'use strict';
// Pure rules for extensions, shared by the server (node) and the Extensions screen (browser):
// the hooks and permissions this app offers, manifest validation with plain refusal reasons,
// consent bookkeeping, the redaction that keeps sensitive values away from every extension,
// payload building and fitting, answer validation, and fake sample data for the test button.
// No DOM, no file system and no network.
(function (root, f) { if (typeof module === 'object' && module.exports) module.exports = f(); else root.ExtCore = f(); })(typeof self !== 'undefined' ? self : this, function () {
  const PROTOCOL_VERSION = 1;
  const MANIFEST_VERSION = 1;
  const MANIFEST_FILE = 'extension.json';

  const LIMITS = {
    manifestBytes: 16 * 1024, // largest extension.json the app reads
    requestBytes: 1024 * 1024, // largest request line the app sends; long plans are trimmed to fit
    answerBytes: 256 * 1024, // largest total output accepted from an extension (export.format allows more)
    exportAnswerBytes: 4 * 1024 * 1024,
    timeoutMs: 10000, // default time limit for one run
    minTimeoutMs: 500,
    maxTimeoutMs: 60000,
    findings: 200,
    logLines: 50,
    stderrBytes: 8 * 1024,
    runsKept: 10,
  };

  // What an extension may receive and do. Every hook needs all of its permissions.
  const PERMISSIONS = {
    'read-plan': { label: 'Read the dry-run plan', what: 'Resource types, IDs, regions and properties that a dry run would delete. Credentials and secret-looking values are removed first.' },
    'read-results': { label: 'Read run results', what: 'The resources from a finished run with their state and the run counts. Credentials and secret-looking values are removed first.' },
    'read-config': { label: 'Read the cleanup config', what: 'Regions, account blocklist, keep rules, presets and resource settings of your aws-nuke config, with secret-looking fields removed.' },
    'add-export': { label: 'Add an export format', what: 'Offer its own file format next to the built-in exports. You still choose when to export and where the file goes.' },
    notify: { label: 'Show notifications', what: 'Show one short message in the app when it finishes. Without this permission any message it sends is dropped.' },
  };

  const HOOKS = {
    'plan.review': { label: 'Plan review', needs: ['read-plan'], what: 'Reads the dry-run plan and returns warnings and notes.' },
    'results.summary': { label: 'Results summary', needs: ['read-results'], what: 'Reads run results and returns a summary as text or a table.' },
    'config.lint': { label: 'Config check', needs: ['read-config'], what: 'Reads the cleanup config and returns findings.' },
    'export.format': { label: 'Export format', needs: ['read-results', 'add-export'], what: 'Turns results into a file format of its own.' },
  };

  // Programs the app knows how to find without a path. "node" always works: the app runs it with its own runtime.
  const RUNTIMES = ['node', 'python3', 'python', 'py'];

  const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
  const isStr = (v, min, max) => typeof v === 'string' && v.length >= min && v.length <= max;
  const sameSet = (a, b) => Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((x) => b.includes(x));
  const utf8Length = (s) => { let n = 0; for (const ch of String(s)) { const c = ch.codePointAt(0); n += c < 0x80 ? 1 : c < 0x800 ? 2 : c < 0x10000 ? 3 : 4; } return n; };

  const ID_RE = /^[a-z0-9](?:[a-z0-9.-]{0,62}[a-z0-9])?$/;
  const VERSION_RE = /^(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})(?:-[0-9A-Za-z.-]{1,40})?$/;
  const PROGRAM_RE = /^[A-Za-z0-9_.\-/]+$/;

  // A path given in a manifest must stay inside the extension folder.
  function pathProblem(p) {
    const s = String(p);
    if (/^[\\/]/.test(s) || /^[A-Za-z]:/.test(s) || s.includes('\\')) return 'is an absolute path or uses backslashes; use a path relative to the extension folder with forward slashes';
    if (s.split('/').some((seg) => seg === '..')) return 'leaves the extension folder (it contains ..)';
    if (s.includes('\0')) return 'contains a null character';
    return null;
  }

  // ---------- Manifest ----------
  const TOP_KEYS = ['manifestVersion', 'id', 'name', 'version', 'description', 'author', 'homepage', 'entry', 'hooks', 'permissions', 'exports', 'timeoutMs'];
  const ENTRY_KEYS = ['command', 'args'];
  const EXPORT_KEYS = ['id', 'label', 'extension', 'mime'];

  // validateManifest(object, { bytes }) -> { ok, manifest, errors }. Every refusal is a full sentence.
  function validateManifest(m, opts) {
    const o = opts || {};
    const errors = [];
    if (o.bytes != null && o.bytes > LIMITS.manifestBytes) return { ok: false, manifest: null, errors: [`${MANIFEST_FILE} is ${o.bytes} bytes; the limit is ${LIMITS.manifestBytes} bytes.`] };
    if (!isObj(m)) return { ok: false, manifest: null, errors: [`${MANIFEST_FILE} must hold one JSON object.`] };
    for (const k of Object.keys(m)) if (!TOP_KEYS.includes(k)) errors.push(`Unknown field "${k}". Allowed fields: ${TOP_KEYS.join(', ')}.`);
    if (m.manifestVersion !== MANIFEST_VERSION) {
      errors.push(Number.isInteger(m.manifestVersion) && m.manifestVersion > MANIFEST_VERSION
        ? `manifestVersion ${m.manifestVersion} is for a newer app; this app reads manifest version ${MANIFEST_VERSION}.`
        : `manifestVersion must be ${MANIFEST_VERSION}.`);
    }
    if (!isStr(m.id, 1, 64) || !ID_RE.test(m.id)) errors.push('id must be 1 to 64 lower-case letters, digits, dots or hyphens, starting and ending with a letter or digit.');
    if (!isStr(m.name, 1, 60) || !m.name.trim()) errors.push('name must be text of 1 to 60 characters.');
    if (!isStr(m.version, 5, 60) || !VERSION_RE.test(m.version)) errors.push('version must look like 1.2.3 (major.minor.patch, with an optional -label).');
    if (!isStr(m.description, 1, 400)) errors.push('description must be text of 1 to 400 characters.');
    if (own(m, 'author') && !isStr(m.author, 1, 80)) errors.push('author must be text of up to 80 characters.');
    if (own(m, 'homepage') && !(isStr(m.homepage, 8, 300) && /^https:\/\/[^\s]+$/.test(m.homepage))) errors.push('homepage must be an https:// address of up to 300 characters.');

    // entry: how to start the program.
    if (!isObj(m.entry)) errors.push('entry must be an object with command and args.');
    else {
      for (const k of Object.keys(m.entry)) if (!ENTRY_KEYS.includes(k)) errors.push(`Unknown field "entry.${k}". Allowed: command, args.`);
      const cmd = m.entry.command;
      if (!isStr(cmd, 1, 200)) errors.push('entry.command must be text: node, python3, python, py, or a program path inside the extension folder.');
      else if (!RUNTIMES.includes(cmd)) {
        const why = pathProblem(cmd);
        if (why) errors.push(`entry.command ${why}.`);
        else if (!PROGRAM_RE.test(cmd)) errors.push('entry.command may only use letters, digits, dots, dashes, underscores and forward slashes.');
      }
      if (own(m.entry, 'args')) {
        if (!Array.isArray(m.entry.args) || m.entry.args.length > 16) errors.push('entry.args must be a list of at most 16 strings.');
        else m.entry.args.forEach((a, i) => {
          if (!isStr(a, 0, 256)) errors.push(`entry.args[${i}] must be text of up to 256 characters.`);
          else { const why = pathProblem(a); if (why) errors.push(`entry.args[${i}] ${why}.`); }
        });
      }
    }

    // hooks and permissions.
    const hooks = Array.isArray(m.hooks) ? m.hooks : null;
    const perms = Array.isArray(m.permissions) ? m.permissions : null;
    if (!hooks || !hooks.length) errors.push(`hooks must list at least one of: ${Object.keys(HOOKS).join(', ')}.`);
    else {
      hooks.forEach((x) => { if (!own(HOOKS, x)) errors.push(`Unknown hook "${x}". This app offers: ${Object.keys(HOOKS).join(', ')}.`); });
      if (new Set(hooks).size !== hooks.length) errors.push('hooks lists the same hook twice.');
    }
    if (!perms) errors.push(`permissions must be a list (it may be empty). Known permissions: ${Object.keys(PERMISSIONS).join(', ')}.`);
    else {
      perms.forEach((x) => { if (!own(PERMISSIONS, x)) errors.push(`Unknown permission "${x}". Known permissions: ${Object.keys(PERMISSIONS).join(', ')}.`); });
      if (new Set(perms).size !== perms.length) errors.push('permissions lists the same permission twice.');
    }
    if (hooks && perms) for (const hk of hooks) if (own(HOOKS, hk)) for (const p of HOOKS[hk].needs) if (!perms.includes(p)) errors.push(`The ${hk} hook needs the ${p} permission; add it to permissions.`);

    // exports: the file formats an export.format extension adds.
    const wantsExport = hooks && hooks.includes('export.format');
    if (own(m, 'exports') || wantsExport) {
      if (!Array.isArray(m.exports) || !m.exports.length || m.exports.length > 5) errors.push('exports must list 1 to 5 formats when the export.format hook is used.');
      else {
        if (!wantsExport) errors.push('exports is only used with the export.format hook.');
        const seen = new Set();
        m.exports.forEach((x, i) => {
          if (!isObj(x)) { errors.push(`exports[${i}] must be an object.`); return; }
          for (const k of Object.keys(x)) if (!EXPORT_KEYS.includes(k)) errors.push(`Unknown field "exports[${i}].${k}". Allowed: ${EXPORT_KEYS.join(', ')}.`);
          if (!isStr(x.id, 1, 40) || !/^[a-z0-9-]+$/.test(x.id)) errors.push(`exports[${i}].id must be 1 to 40 lower-case letters, digits or hyphens.`);
          else if (seen.has(x.id)) errors.push(`exports[${i}].id "${x.id}" is used twice.`); else seen.add(x.id);
          if (!isStr(x.label, 1, 40)) errors.push(`exports[${i}].label must be text of 1 to 40 characters.`);
          if (!isStr(x.extension, 1, 10) || !/^[a-z0-9]+$/.test(x.extension)) errors.push(`exports[${i}].extension must be 1 to 10 lower-case letters or digits, without the dot.`);
          if (!isStr(x.mime, 3, 80) || !/^[a-z]+\/[a-z0-9.+-]+$/.test(x.mime)) errors.push(`exports[${i}].mime must look like text/plain.`);
        });
      }
    }
    if (own(m, 'timeoutMs') && !(Number.isInteger(m.timeoutMs) && m.timeoutMs >= LIMITS.minTimeoutMs && m.timeoutMs <= LIMITS.maxTimeoutMs)) errors.push(`timeoutMs must be a whole number from ${LIMITS.minTimeoutMs} to ${LIMITS.maxTimeoutMs}.`);

    if (errors.length) return { ok: false, manifest: null, errors };
    const manifest = {
      manifestVersion: m.manifestVersion, id: m.id, name: m.name.trim(), version: m.version, description: m.description,
      author: m.author || '', homepage: m.homepage || '',
      entry: { command: m.entry.command, args: (m.entry.args || []).slice() },
      hooks: hooks.slice(), permissions: perms.slice(), exports: (m.exports || []).map((x) => ({ id: x.id, label: x.label, extension: x.extension, mime: x.mime })),
      timeoutMs: m.timeoutMs || LIMITS.timeoutMs,
    };
    return { ok: true, manifest, errors: [] };
  }

  // Reads manifest text. Refuses oversize text before parsing it.
  function parseManifest(text) {
    const bytes = utf8Length(text);
    if (bytes > LIMITS.manifestBytes) return validateManifest(null, { bytes });
    let obj;
    try { obj = JSON.parse(String(text).replace(/^﻿/, '')); } catch (e) { return { ok: false, manifest: null, errors: [`${MANIFEST_FILE} is not valid JSON: ${e.message}`] }; }
    return validateManifest(obj, { bytes });
  }

  // ---------- Consent ----------
  // consent = { version, permissions } as the user allowed it, or null.
  function consentState(manifest, consent) {
    if (!manifest) return { needed: false, reason: null, added: [], removed: [] };
    if (!consent || !Array.isArray(consent.permissions)) return { needed: true, reason: 'new', added: manifest.permissions.slice(), removed: [], from: null };
    const added = manifest.permissions.filter((p) => !consent.permissions.includes(p));
    const removed = consent.permissions.filter((p) => !manifest.permissions.includes(p));
    if (consent.version === manifest.version && !added.length && !removed.length) return { needed: false, reason: null, added: [], removed: [] };
    return { needed: true, reason: added.length || removed.length ? 'permissions' : 'version', added, removed, from: consent.version || null };
  }
  // An allow request must name exactly the version and permissions the manifest asks for.
  const allowMatches = (manifest, allow) => !!(manifest && allow && allow.version === manifest.version && sameSet(allow.permissions, manifest.permissions));
  function granted(manifest, consent) {
    if (!manifest || consentState(manifest, consent).needed) return [];
    return manifest.permissions.slice();
  }
  // Whether the app may call this hook on this extension right now. Returns null, or the reason it may not.
  function hookBlock(hook, manifest, state) {
    const st = state || {};
    if (!own(HOOKS, hook)) return `There is no hook called ${hook}.`;
    if (!manifest) return 'Its manifest is not valid.';
    if (!manifest.hooks.includes(hook)) return `It does not subscribe to ${hook}.`;
    if (st.masterOff) return 'All extensions are switched off.';
    if (!st.enabled) return 'It is turned off.';
    const c = consentState(manifest, st.consent);
    if (c.needed) return c.reason === 'new' ? 'You have not allowed its permissions yet.' : 'Its version or permissions changed since you allowed it; allow it again.';
    const g = granted(manifest, st.consent);
    const missing = HOOKS[hook].needs.filter((p) => !g.includes(p));
    if (missing.length) return `It does not have the ${missing.join(' and ')} permission.`;
    return null;
  }

  // ---------- Redaction ----------
  // Field names that could hold a credential or a secret are dropped whole.
  const SECRET_KEY = /secret|passw|pwd|passphrase|token|credential|private.?key|session|cookie|authori[sz]ation|launch.?code|code.?hash|api.?key|access.?key|signature|^sid$|csrf|^pin$|^(?:mfa|otp|totp)(?:.?code)?$|client.?secret|account.?key|connection.?string|sas$/i;
  const VALUE_RULES = [
    [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g, '[removed: private key]'],
    [/\beyJ[\w-]{4,}\.eyJ[\w-]{4,}\.[\w-]*/g, '[removed: web token]'],
    [/\bBearer\s+[\w.~+/=-]{8,}/gi, '[removed: bearer token]'],
    [/\b(?:AKIA|ASIA|ABIA|ACCA)[A-Z0-9]{16}\b/g, '[removed: access key id]'],
    [/[A-Za-z0-9/+=]{100,}/g, '[removed: long token]'],
    [/(?<![A-Za-z0-9/+=])(?=[A-Za-z0-9/+]{40}(?![A-Za-z0-9/+=]))(?=[^\s]*[A-Z])(?=[^\s]*[a-z])(?=[^\s]*[0-9])[A-Za-z0-9/+]{40}/g, '[removed: secret key]'],
    [/(\b[a-z][a-z0-9+.-]*:\/\/)[^/\s:@]+:[^/\s@]+@/gi, '$1[removed]@'],
  ];
  function scrubString(s) {
    let out = s;
    let n = 0;
    for (const [re, rep] of VALUE_RULES) out = out.replace(re, (...m) => { n++; return rep.replace('$1', m[1] || ''); });
    return { text: out, n };
  }
  // redact(value) -> { value, removedFields: [paths], removedValues: count }. Never mutates its input.
  function redact(input) {
    const removedFields = [];
    let removedValues = 0;
    const walk = (v, p, depth) => {
      if (depth > 24) { removedFields.push(`${p} (too deep)`); return undefined; }
      if (typeof v === 'string') { const r = scrubString(v); removedValues += r.n; return r.text; }
      if (typeof v === 'number' || typeof v === 'boolean' || v === null) return v;
      if (Array.isArray(v)) return v.map((x, i) => walk(x, `${p}[${i}]`, depth + 1)).filter((x) => x !== undefined);
      if (isObj(v)) {
        const out = {};
        for (const k of Object.keys(v)) {
          const q = p ? `${p}.${k}` : k;
          if (SECRET_KEY.test(k) || k === '__proto__' || k === 'constructor' || k === 'prototype') { removedFields.push(q); continue; }
          const x = walk(v[k], q, depth + 1);
          if (x !== undefined) out[k] = x;
        }
        return out;
      }
      return undefined; // functions, undefined and the like never cross over
    };
    return { value: walk(input, '', 0), removedFields, removedValues };
  }

  // ---------- Payloads ----------
  const cleanItem = (i) => {
    const o = { region: String(i.region || ''), type: String(i.type || ''), id: String(i.id || '') };
    if (i.state) o.state = String(i.state);
    if (isObj(i.props)) o.props = i.props;
    return o;
  };
  // Only what each hook needs, then redacted. src: { items, meta, counts, config, format }.
  function buildPayload(hook, src) {
    const s = src || {};
    const meta = isObj(s.meta) ? s.meta : {};
    let p;
    if (hook === 'plan.review') p = { kind: String(meta.kind || 'dry'), cloud: String(meta.cloud || 'aws'), items: (s.items || []).map(cleanItem) };
    else if (hook === 'results.summary') p = { kind: String(meta.kind || ''), real: !!meta.real, cloud: String(meta.cloud || 'aws'), startedAt: meta.startedAt || null, finishedAt: meta.finishedAt || null, counts: isObj(s.counts) ? s.counts : countStates(s.items || []), items: (s.items || []).map(cleanItem) };
    else if (hook === 'config.lint') p = { cloud: String((s.config && s.config.cloud) || meta.cloud || 'aws'), config: isObj(s.config) ? s.config : {} };
    else if (hook === 'export.format') p = { format: String(s.format || ''), kind: String(meta.kind || ''), real: !!meta.real, items: (s.items || []).map(cleanItem) };
    else throw new Error(`There is no hook called ${hook}.`);
    const r = redact(p);
    return Object.assign(fit(r.value), { redacted: { fields: r.removedFields.length, values: r.removedValues } });
  }
  function countStates(items) { const c = {}; for (const i of items) { const k = String(i.state || 'unknown'); c[k] = (c[k] || 0) + 1; } return c; }
  // Trims the item list until the request line fits the request limit, and says so in the payload.
  function fit(payload) {
    const size = (x) => utf8Length(JSON.stringify(x));
    if (size(payload) <= LIMITS.requestBytes - 4096) return { payload };
    if (!Array.isArray(payload.items)) throw new Error(`The data is larger than the ${Math.round(LIMITS.requestBytes / 1024)} KB request limit.`);
    const total = payload.items.length;
    let n = total;
    let out = payload;
    while (n > 0) {
      n = Math.floor(n * 0.8);
      out = Object.assign({}, payload, { items: payload.items.slice(0, n), truncated: { total, sent: n } });
      if (size(out) <= LIMITS.requestBytes - 4096) return { payload: out };
    }
    return { payload: Object.assign({}, payload, { items: [], truncated: { total, sent: 0 } }) };
  }

  // ---------- Answers ----------
  const LEVELS = ['info', 'warn', 'error'];
  function checkFindings(list, errors, withItem) {
    if (!Array.isArray(list)) { errors.push('findings must be a list.'); return []; }
    if (list.length > LIMITS.findings) errors.push(`It returned ${list.length} findings; the limit is ${LIMITS.findings}.`);
    return list.slice(0, LIMITS.findings).map((f, i) => {
      if (!isObj(f)) { errors.push(`findings[${i}] must be an object.`); return null; }
      const allowed = withItem ? ['level', 'message', 'item', 'hint'] : ['level', 'message', 'path', 'hint'];
      for (const k of Object.keys(f)) if (!allowed.includes(k)) errors.push(`findings[${i}] has a field this app does not accept: ${k}.`);
      if (!LEVELS.includes(f.level)) errors.push(`findings[${i}].level must be info, warn or error.`);
      if (!isStr(f.message, 1, 500)) errors.push(`findings[${i}].message must be text of 1 to 500 characters.`);
      if (own(f, 'hint') && !isStr(f.hint, 0, 80)) errors.push(`findings[${i}].hint must be text of up to 80 characters.`);
      const out = { level: f.level, message: f.message };
      if (f.hint) out.hint = f.hint;
      if (withItem && own(f, 'item')) {
        if (!isObj(f.item) || !['type', 'id', 'region'].every((k) => !own(f.item, k) || isStr(f.item[k], 0, 300)) || Object.keys(f.item).some((k) => !['type', 'id', 'region'].includes(k))) errors.push(`findings[${i}].item may only hold type, id and region as text.`);
        else out.item = { type: f.item.type || '', id: f.item.id || '', region: f.item.region || '' };
      }
      if (!withItem && own(f, 'path')) { if (!isStr(f.path, 0, 200)) errors.push(`findings[${i}].path must be text of up to 200 characters.`); else out.path = f.path; }
      return out;
    }).filter(Boolean);
  }
  // validateAnswer(hook, result, grantedPermissions, { exportIds }) -> { ok, result, errors, dropped }
  function validateAnswer(hook, result, perms, opts) {
    const errors = [];
    const dropped = [];
    const g = perms || [];
    if (!isObj(result)) return { ok: false, result: null, errors: ['Its answer must be a JSON object.'], dropped };
    const out = {};
    const allow = (keys) => { for (const k of Object.keys(result)) if (!keys.includes(k) && k !== 'notify') errors.push(`It answered with a field this app does not accept for ${hook}: ${k}.`); };
    if (hook === 'plan.review') {
      allow(['findings', 'notes']);
      out.findings = checkFindings(result.findings || [], errors, true);
      if (own(result, 'notes')) { if (!isStr(result.notes, 0, 4000)) errors.push('notes must be text of up to 4000 characters.'); else out.notes = result.notes; }
    } else if (hook === 'config.lint') {
      allow(['findings']);
      out.findings = checkFindings(result.findings || [], errors, false);
    } else if (hook === 'results.summary') {
      allow(['title', 'text', 'table']);
      if (own(result, 'title')) { if (!isStr(result.title, 0, 120)) errors.push('title must be text of up to 120 characters.'); else out.title = result.title; }
      if (own(result, 'text')) { if (!isStr(result.text, 0, 64000)) errors.push('text must be text of up to 64000 characters.'); else out.text = result.text; }
      if (own(result, 'table')) {
        const t = result.table;
        if (!isObj(t) || !Array.isArray(t.columns) || !Array.isArray(t.rows) || Object.keys(t).some((k) => !['columns', 'rows'].includes(k))) errors.push('table must be { columns: [...], rows: [[...]] }.');
        else if (!t.columns.length || t.columns.length > 12 || !t.columns.every((c) => isStr(c, 1, 80))) errors.push('table.columns must be 1 to 12 headings of up to 80 characters.');
        else if (t.rows.length > 1000) errors.push('table.rows may hold at most 1000 rows.');
        else if (!t.rows.every((r) => Array.isArray(r) && r.length === t.columns.length && r.every((c) => (typeof c === 'number' && Number.isFinite(c)) || isStr(c, 0, 500)))) errors.push('every table row must have one cell per column, each text of up to 500 characters or a number.');
        else out.table = { columns: t.columns.slice(), rows: t.rows.map((r) => r.slice()) };
      }
      if (!out.text && !out.table && !errors.length) errors.push('A summary needs text or a table.');
    } else if (hook === 'export.format') {
      allow(['text', 'fileName', 'mime']);
      if (!isStr(result.text, 0, LIMITS.exportAnswerBytes)) errors.push('text must be the file contents as text.'); else out.text = result.text;
      if (own(result, 'fileName')) { if (!isStr(result.fileName, 1, 120) || !/^[\w][\w.-]*$/.test(result.fileName)) errors.push('fileName must be a plain file name of up to 120 characters.'); else out.fileName = result.fileName; }
      if (own(result, 'mime')) { if (!isStr(result.mime, 3, 80) || !/^[a-z]+\/[a-z0-9.+-]+$/.test(result.mime)) errors.push('mime must look like text/plain.'); else out.mime = result.mime; }
    } else errors.push(`There is no hook called ${hook}.`);
    if (own(result, 'notify')) {
      if (!g.includes('notify')) dropped.push('notify (it does not have the notify permission)');
      else if (!isStr(result.notify, 1, 200)) errors.push('notify must be text of 1 to 200 characters.');
      else out.notify = result.notify;
    }
    return errors.length ? { ok: false, result: null, errors, dropped } : { ok: true, result: out, errors, dropped };
  }

  // A one-line description of an answer for the run log.
  function describe(hook, result) {
    if (!result) return '';
    if (result.findings) { const n = result.findings.length; const w = result.findings.filter((f) => f.level !== 'info').length; return n ? `${n} finding${n === 1 ? '' : 's'}${w ? `, ${w} needing a look` : ''}` : 'No findings'; }
    if (hook === 'results.summary') return result.table ? `Summary with ${result.table.rows.length} table rows` : `Summary of ${String(result.text || '').length} characters`;
    if (hook === 'export.format') return `File of ${utf8Length(result.text || '')} bytes`;
    return 'Answered';
  }

  // ---------- Fake sample data for the test button ----------
  // Example ids and RFC 5737 addresses only; nothing here is a real account.
  const SAMPLE_ITEMS = [
    { region: 'us-east-1', type: 'EC2NATGateway', id: 'nat-0example1', state: 'would remove', props: { 'tag:env': 'dev', PublicIp: '192.0.2.10' } },
    { region: 'us-east-1', type: 'RDSInstance', id: 'db-orders-dev', state: 'would remove', props: { InstanceClass: 'db.r6g.large', 'tag:env': 'dev' } },
    { region: 'us-east-1', type: 'EKSCluster', id: 'platform-dev', state: 'would remove', props: {} },
    { region: 'eu-west-1', type: 'OSDomain', id: 'search-logs', state: 'would remove', props: {} },
    { region: 'eu-west-1', type: 'EC2Instance', id: 'i-0example2', state: 'would remove', props: { InstanceType: 't3.micro', PrivateIP: '192.0.2.21' } },
    { region: 'us-east-1', type: 'S3Bucket', id: 'example-build-artifacts', state: 'filtered', props: { 'tag:keep': 'true' } },
    { region: 'global', type: 'IAMRole', id: 'example-ci-deployer', state: 'would remove', props: { RoleName: 'example-ci-deployer' } },
    { region: 'us-west-2', type: 'LambdaFunction', id: 'resize-images', state: 'would remove', props: {} },
  ];
  const SAMPLE_CONFIG = {
    cloud: 'aws',
    regions: ['global', 'us-east-1', 'eu-west-1'],
    blocklist: [],
    accounts: { 111122223333: { presets: [], filters: { IAMRole: ['Admin'] } } },
    presets: {},
    resourceTypes: { includes: [], excludes: ['S3Object'] },
    settings: {},
  };
  function sample(hook, format) {
    const items = SAMPLE_ITEMS.map((x) => JSON.parse(JSON.stringify(x)));
    if (hook === 'config.lint') return { config: JSON.parse(JSON.stringify(SAMPLE_CONFIG)), meta: { cloud: 'aws' } };
    if (hook === 'results.summary') return { items: items.map((x) => Object.assign(x, { state: x.state === 'filtered' ? 'filtered' : 'removed' })), meta: { kind: 'real', real: true, cloud: 'aws', startedAt: 1765800000000, finishedAt: 1765800090000 } };
    return { items, meta: { kind: 'dry', real: false, cloud: 'aws' }, format: format || '' };
  }

  return { PROTOCOL_VERSION, MANIFEST_VERSION, MANIFEST_FILE, LIMITS, PERMISSIONS, HOOKS, RUNTIMES, validateManifest, parseManifest, pathProblem,
    consentState, allowMatches, granted, hookBlock, redact, buildPayload, validateAnswer, describe, sample, sameSet, utf8Length, SAMPLE_ITEMS, SAMPLE_CONFIG };
});
