'use strict';
// Starts the app against the fake engine (no AWS involved) for demos and screenshots.
// usage: node scripts/demo-server.js [port] [desktop|web]
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createServer } = require('../src/server/server');
const { Updates } = require('../src/engine/updates');
const { execFileSync } = require('child_process');

const port = Number(process.argv[2] || 8741);
const mode = process.argv[3] || 'desktop';
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'man-demo-'));
const fx = path.join(__dirname, '..', 'test', 'fixtures');
const idFile = path.join(dir, 'identity.json');
const state = path.join(dir, 'state.json');
const R = (region, type, id, props = {}, blockedBy) => ({ region, type, id, props, blockedBy });
const ago = (d) => new Date(Date.now() - d * 864e5).toISOString();
fs.writeFileSync(state, JSON.stringify({ accountId: '000000000000', resources: [
  R('us-east-1', 'EC2VPC', 'vpc-0a1b2c', { IsDefault: 'false', 'tag:env': 'dev' }, ['subnet-11', 'subnet-12', 'sg-web']),
  R('us-east-1', 'EC2Subnet', 'subnet-11', { 'tag:env': 'dev' }, ['i-web-1']), R('us-east-1', 'EC2Subnet', 'subnet-12', { 'tag:env': 'dev' }, ['i-web-2']),
  R('us-east-1', 'EC2SecurityGroup', 'sg-web', { GroupName: 'web' }, ['i-web-1', 'i-web-2']),
  R('us-east-1', 'EC2Instance', 'i-web-1', { 'tag:Name': 'web-1', 'tag:env': 'dev', LaunchTime: ago(2) }), R('us-east-1', 'EC2Instance', 'i-web-2', { 'tag:Name': 'web-2', 'tag:env': 'prod', LaunchTime: ago(40) }),
  R('us-east-1', 'S3Bucket', 'build-artifacts', { CreationDate: ago(90), 'tag:keep': 'true' }, ['build-artifacts/app.zip']), R('us-east-1', 'S3Object', 'build-artifacts/app.zip', { Bucket: 'build-artifacts' }),
  R('us-east-1', 'S3Bucket', 'logs-2026-12', { CreationDate: ago(3) }),
  R('us-east-1', 'LambdaFunction', 'resize-images', { LastModified: ago(12), 'tag:env': 'dev' }), R('global', 'IAMRole', 'Admin', { RoleName: 'Admin', CreateDate: ago(400) }),
  R('global', 'IAMRole', 'AWSReservedSSO_Admin_1a2b', { RoleName: 'AWSReservedSSO_Admin_1a2b', CreateDate: ago(300) }),
  R('global', 'IAMRole', 'old-ci-deployer', { RoleName: 'old-ci-deployer', CreateDate: ago(800) }), R('eu-west-1', 'DynamoDBTable', 'sessions', { 'tag:env': 'prod' }),
  R('eu-west-1', 'EC2Image', 'ami-0golden', { CreationDate: ago(1), Name: 'golden-image' }), R('eu-west-1', 'EC2Image', 'ami-0old', { CreationDate: ago(60), Name: 'old-image' }),
] }, null, 2));
if (process.env.DEMO_SIGNED_IN !== '0') fs.writeFileSync(idFile, JSON.stringify({ Account: '000000000000', Arn: 'arn:aws:sts::000000000000:assumed-role/Admin/demo', UserId: 'AROADEMO:demo' }));
const app = createServer({
  mode, dataDir: path.join(dir, 'data'), awsBin: path.join(fx, 'fake-aws.js'), awsNukeBin: path.join(fx, 'fake-aws-nuke.js'),
  appToken: process.env.DEMO_TOKEN || 'demo',
  // DEMO_GH_BUILD=8 reads the real public workflow through an authenticated gh CLI and pretends to be that build.
  updates: process.env.DEMO_GH_BUILD ? new Updates({ version: '0.1.0', build: Number(process.env.DEMO_GH_BUILD), sha: null, fetchJson: async (url) => { const out = execFileSync('gh', ['api', url.replace('https://api.github.com/', '')], { encoding: 'utf8', maxBuffer: 64 << 20 }); try { return JSON.parse(out); } catch { return out; } } }) : undefined,
  env: { FAKE_AWS_IDENTITY_FILE: idFile, AWS_CONFIG_FILE: path.join(dir, 'aws', 'config'), AWS_SHARED_CREDENTIALS_FILE: path.join(dir, 'aws', 'credentials'), FAKE_AWS_PROFILES: 'sandbox', FAKE_SSO_DELAY: process.env.FAKE_SSO_DELAY || '6000', FAKE_SSO_SIGNS_IN: JSON.stringify({ Account: '000000000000', Arn: 'arn:aws:sts::000000000000:assumed-role/Admin/demo', UserId: 'AROADEMO:demo' }) },
  runEnv: { FAKE_AWS_STATE: state, FAKE_STEP_MS: process.env.FAKE_STEP_MS || '350' },
});
app.store.set('configModel', { regions: ['global', 'us-east-1', 'eu-west-1'], blocklist: ['111111111111', '222222222222'], accounts: { '000000000000': { presets: ['sso'], filters: { IAMRole: ['Admin'], __global__: [{ property: 'tag:keep', type: 'In', values: ['true', 'yes'] }] } } }, presets: { sso: { filters: { IAMRole: [{ type: 'glob', value: 'AWSReservedSSO_*' }] } } }, resourceTypes: { includes: [], excludes: ['S3Object'], alternatives: [] }, settings: { EC2Instance: { DisableDeletionProtection: true } }, endpoints: [], bypassAliasCheckAccounts: [] });
app.server.listen(port, '127.0.0.1', () => console.log(`demo on http://127.0.0.1:${port}/#t=${app.appToken} data=${dir}`));
