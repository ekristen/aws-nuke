#!/usr/bin/env node
'use strict';
// A stand-in for the azure-nuke binary used by tests and demo mode. It never talks to a cloud.
// It checks the arguments the app passes, then behaves like the fake aws-nuke on the resources in FAKE_CLOUD_STATE.
const argv = process.argv.slice(2);
const val = (n) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : undefined; };
if (argv[0] === 'version') { console.log('azure-nuke version 1.0.0-fake'); process.exit(0); }
if (argv[0] === 'resource-types') {
  for (const t of ['ResourceGroup', 'VirtualMachine', 'StorageAccount', 'KeyVault', 'ManagedIdentity']) console.log(t);
  process.exit(0);
}
if (argv[0] === 'run') {
  const e = process.env;
  if (!e.AZURE_TENANT_ID || !e.AZURE_CLIENT_ID || !e.AZURE_CLIENT_SECRET) { console.error('azure-nuke: no service principal credentials'); process.exit(1); }
  if (val('--tenant-id') !== e.AZURE_TENANT_ID) { console.error('azure-nuke: --tenant-id does not match the credentials'); process.exit(1); }
  if (argv.some((a) => a.includes(e.AZURE_CLIENT_SECRET))) { console.error('azure-nuke: the secret must not be on the command line'); process.exit(1); }
}
process.env.FAKE_AWS_STATE = process.env.FAKE_CLOUD_STATE || process.env.FAKE_AWS_STATE;
require('./fake-aws-nuke.js');
