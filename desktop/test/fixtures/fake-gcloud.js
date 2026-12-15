#!/usr/bin/env node
'use strict';
// A stand-in for the Google Cloud CLI used by tests and demo mode. It never talks to Google.
// Sign-in state lives in the folder named by FAKE_GCLOUD_HOME. The right verification code is fake-code-123.
const fs = require('fs');
const path = require('path');

const argv = process.argv.slice(2);
const home = process.env.FAKE_GCLOUD_HOME || path.join(require('os').tmpdir(), 'fake-gcloud');
fs.mkdirSync(home, { recursive: true });
const stateFile = path.join(home, 'state.json');
const read = () => { try { return JSON.parse(fs.readFileSync(stateFile, 'utf8')); } catch { return { signedIn: false }; } };
const is = (...w) => w.every((x, i) => argv[i] === x);

if (argv[0] === '--version' || argv[0] === 'version') { console.log('Google Cloud SDK 999.0.0-fake'); process.exit(0); }
if (is('auth', 'application-default', 'login')) {
  process.stderr.write('Go to the following link in your browser:\n\n    https://accounts.google.com/o/oauth2/auth?client_id=fake&response_type=code\n\nEnter authorization code: ');
  let buf = '';
  process.stdin.on('data', (c) => {
    buf += c;
    if (!buf.includes('\n')) return;
    if (buf.trim() === 'fake-code-123') {
      fs.writeFileSync(stateFile, JSON.stringify({ signedIn: true }));
      process.stderr.write('\nCredentials saved to file.\n');
      process.exit(0);
    }
    process.stderr.write('\nERROR: (gcloud.auth.application-default.login) The code was not accepted.\n');
    process.exit(1);
  });
} else if (is('auth', 'application-default', 'print-access-token')) {
  if (!read().signedIn) { console.error('ERROR: Your default credentials were not found.'); process.exit(1); }
  console.log('fake-token-not-real');
} else if (is('config', 'get-value', 'account')) {
  console.log('tester@example.com');
} else if (is('projects', 'list')) {
  if (!read().signedIn) { console.error('ERROR: You do not currently have an active account selected.'); process.exit(1); }
  console.log(JSON.stringify([{ projectId: 'sandbox-project-1', name: 'Sandbox', projectNumber: '100000000001', lifecycleState: 'ACTIVE' }, { projectId: 'old-project-9', name: 'Old', projectNumber: '100000000009', lifecycleState: 'DELETE_REQUESTED' }]));
} else { console.error(`fake gcloud: unknown command ${argv.join(' ')}`); process.exit(2); }
