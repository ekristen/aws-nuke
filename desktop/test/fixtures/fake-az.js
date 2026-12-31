#!/usr/bin/env node
'use strict';
// A stand-in for the Azure CLI used by tests and demo mode. It never talks to Azure.
// Sign-in state lives in the folder named by FAKE_AZ_HOME.
const fs = require('fs');
const path = require('path');

const argv = process.argv.slice(2);
const home = process.env.FAKE_AZ_HOME || path.join(require('os').tmpdir(), 'fake-az');
fs.mkdirSync(home, { recursive: true });
const stateFile = path.join(home, 'state.json');
const read = () => { try { return JSON.parse(fs.readFileSync(stateFile, 'utf8')); } catch { return { signedIn: false }; } };
const write = (s) => fs.writeFileSync(stateFile, JSON.stringify(s));
const TENANT = '11111111-1111-4111-8111-111111111111';
const SUBS = [
  { id: '22222222-2222-4222-8222-222222222222', name: 'Sandbox subscription', tenantId: TENANT, isDefault: true, state: 'Enabled', user: { name: 'tester@example.com' } },
  { id: '33333333-3333-4333-8333-333333333333', name: 'Lab subscription', tenantId: TENANT, isDefault: false, state: 'Enabled', user: { name: 'tester@example.com' } },
];
const is = (...w) => w.every((x, i) => argv[i] === x);

if (argv[0] === '--version' || argv[0] === 'version') { console.log('azure-cli 2.99.0-fake'); process.exit(0); }
if (is('login')) {
  process.stderr.write('To sign in, use a web browser to open the page https://microsoft.com/devicelogin and enter the code FAKECODE1 to authenticate.\n');
  setTimeout(() => {
    if (process.env.FAKE_AZ_LOGIN_FAILS === '1') { process.stderr.write('ERROR: The sign-in was declined.\n'); process.exit(1); }
    write({ signedIn: true });
    console.log(JSON.stringify(SUBS));
    process.exit(0);
  }, Number(process.env.FAKE_AZ_DELAY_MS || 50));
} else if (is('account', 'show')) {
  if (!read().signedIn) { console.error('ERROR: Please run az login to setup account.'); process.exit(1); }
  console.log(JSON.stringify(SUBS[0]));
} else if (is('account', 'list')) {
  if (!read().signedIn) { console.error('ERROR: Please run az login to setup account.'); process.exit(1); }
  console.log(JSON.stringify(SUBS));
} else if (is('ad', 'sp', 'create-for-rbac')) {
  if (!read().signedIn) { console.error('ERROR: Please run az login to setup account.'); process.exit(1); }
  console.log(JSON.stringify({ appId: '44444444-4444-4444-8444-444444444444', displayName: argv[argv.indexOf('--name') + 1], password: 'fake-secret-value-123', tenant: TENANT }));
} else { console.error(`fake az: unknown command ${argv.join(' ')}`); process.exit(2); }
