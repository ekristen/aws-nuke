'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');

const FAKE_NUKE = path.join(__dirname, 'fixtures', 'fake-aws-nuke.js');
const FAKE_AWS = path.join(__dirname, 'fixtures', 'fake-aws.js');
const ACCOUNT = '123456789012';
const IDENTITY = { Account: ACCOUNT, Arn: `arn:aws:sts::${ACCOUNT}:assumed-role/Admin/swift`, UserId: 'AROAFAKE:swift' };

function tmp() { return fs.mkdtempSync(path.join(os.tmpdir(), 'man-test-')); }

function fakeAccount(dir, resources) {
  const p = path.join(dir, 'state.json');
  fs.writeFileSync(p, JSON.stringify({ accountId: ACCOUNT, resources }, null, 2));
  return p;
}

const SAMPLE = [
  { region: 'us-east-1', type: 'EC2VPC', id: 'vpc-1', props: { IsDefault: 'false' }, blockedBy: ['subnet-1', 'subnet-2'] },
  { region: 'us-east-1', type: 'EC2Subnet', id: 'subnet-1', props: {}, blockedBy: ['i-1'] },
  { region: 'us-east-1', type: 'EC2Subnet', id: 'subnet-2', props: {} },
  { region: 'us-east-1', type: 'EC2Instance', id: 'i-1', props: { Name: 'web' } },
  { region: 'global', type: 'IAMRole', id: 'Admin', props: { RoleName: 'Admin' } },
  { region: 'global', type: 'IAMRole', id: 'old-ci', props: { RoleName: 'old-ci' } },
  { region: 'global', type: 'IAMRole', id: 'AWSReservedSSO_Admin_1', props: { RoleName: 'AWSReservedSSO_Admin_1' } },
  { region: 'us-east-1', type: 'S3Bucket', id: 'logs', props: {} },
];

const clone = (x) => JSON.parse(JSON.stringify(x));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

module.exports = { FAKE_NUKE, FAKE_AWS, ACCOUNT, IDENTITY, tmp, fakeAccount, SAMPLE, clone, wait };
