#!/usr/bin/env node
'use strict';
// A stand-in for the gcp-nuke binary used by tests and demo mode. It never talks to a cloud.
// It checks the arguments the app passes, then behaves like the fake aws-nuke on the resources in FAKE_CLOUD_STATE.
const argv = process.argv.slice(2);
const val = (n) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : undefined; };
if (argv[0] === 'version') { console.log('gcp-nuke version 1.0.0-fake'); process.exit(0); }
if (argv[0] === 'resource-types') {
  for (const t of ['ComputeInstance', 'ComputeDisk', 'StorageBucket', 'IAMServiceAccount', 'CloudFunction']) console.log(t);
  process.exit(0);
}
if (argv[0] === 'run') {
  if (!val('--project-id')) { console.error('gcp-nuke: --project-id is required'); process.exit(1); }
}
process.env.FAKE_AWS_STATE = process.env.FAKE_CLOUD_STATE || process.env.FAKE_AWS_STATE;
require('./fake-aws-nuke.js');
