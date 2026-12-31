#!/usr/bin/env node
'use strict';
// A stand-in for the AWS CLI. Identity comes from FAKE_AWS_IDENTITY (JSON) and profiles from FAKE_AWS_PROFILES (comma list).
const argv = process.argv.slice(2);
const has = (...a) => a.every((x, i) => argv[i] === x);
if (argv[0] === '--version') { console.log('aws-cli/2.27.0 Python/3.13.0 Linux/6 exe/x86_64 (fake)'); process.exit(0); }
if (has('sts', 'get-caller-identity')) {
  const fs = require('fs');
  const f = process.env.FAKE_AWS_IDENTITY_FILE;
  const id = f && fs.existsSync(f) ? fs.readFileSync(f, 'utf8').trim() : process.env.FAKE_AWS_IDENTITY;
  if (!id) { console.error('\nUnable to locate credentials. You can configure credentials by running "aws configure".'); process.exit(255); }
  console.log(id); process.exit(0);
}
if (has('configure', 'list-profiles')) { for (const p of (process.env.FAKE_AWS_PROFILES || '').split(',').filter(Boolean)) console.log(p); process.exit(0); }
if (has('sso', 'login')) {
  console.log('Attempting to automatically open the SSO authorization page in your default browser.');
  console.log('If the browser does not open or you wish to use a different device to authorize this request, open the following URL:\n');
  console.log('https://device.sso.us-east-1.amazonaws.com/\n');
  console.log('Then enter the code:\n');
  console.log('QWER-TYUI');
  setTimeout(() => {
    // FAKE_SSO_SIGNS_IN: finishing the device-code sign-in also signs the fake CLI in.
    if (process.env.FAKE_SSO_SIGNS_IN && process.env.FAKE_AWS_IDENTITY_FILE) require('fs').writeFileSync(process.env.FAKE_AWS_IDENTITY_FILE, process.env.FAKE_SSO_SIGNS_IN);
    console.log('Successfully logged into Start URL: https://example.awsapps.com/start'); process.exit(0);
  }, Number(process.env.FAKE_SSO_DELAY || 50));
} else if (has('account', 'list-regions')) {
  console.log(JSON.stringify({ Regions: [{ RegionName: 'us-east-1', RegionOptStatus: 'ENABLED_BY_DEFAULT' }, { RegionName: 'eu-west-1', RegionOptStatus: 'ENABLED_BY_DEFAULT' }] }));
} else if (has('iam', 'list-account-aliases')) {
  console.log(JSON.stringify({ AccountAliases: ['sandbox-dev'] }));
} else { console.error('fake aws: unsupported ' + argv.join(' ')); process.exit(2); }
