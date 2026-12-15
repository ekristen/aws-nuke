'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const log = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'changelog.json'), 'utf8'));
const entries = log.versions.flatMap((v) => v.entries);

test('changelog entries are well formed', () => {
  assert.ok(entries.length > 0);
  for (const e of entries) {
    assert.match(e.sha, /^[0-9a-f]{40}$/);
    assert.ok(!Number.isNaN(Date.parse(e.date)), e.date);
    assert.ok(e.text && e.category);
  }
});

test('every changelog commit exists in this repository', (t) => {
  try { execFileSync('git', ['rev-parse', 'HEAD'], { stdio: 'ignore' }); } catch { return t.skip('not a git checkout'); }
  for (const e of entries) {
    try { execFileSync('git', ['rev-parse', '--verify', '--quiet', `${e.sha}^{commit}`], { stdio: 'ignore' }); } catch {
      // Shallow checkouts in the build only hold recent history.
      const shallow = execFileSync('git', ['rev-parse', '--is-shallow-repository'], { encoding: 'utf8' }).trim() === 'true';
      if (shallow) continue;
      assert.fail(`missing commit ${e.sha}`);
    }
  }
});
