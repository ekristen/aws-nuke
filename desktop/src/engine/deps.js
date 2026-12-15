'use strict';
// Dependency-first deletion. Plans delete order inside one run and decides which dependents
// to delete first when a resource is blocked. Never adds anything outside the run's scope.
const path = require('path');
const fs = require('fs');

let registry = {};
try { registry = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'data', 'dependencies.json'), 'utf8')).dependsOn; } catch { registry = {}; }

// Instance-level relationships aws-nuke does not register as type dependencies.
const EXTRA = {
  EC2SecurityGroup: ['EC2Instance', 'EC2NetworkInterface', 'EC2LaunchTemplate', 'ELBv2', 'ELB', 'RDSInstance', 'LambdaFunction'],
  EC2InternetGateway: ['EC2InternetGatewayAttachment'],
  EC2Subnet: ['EC2Instance', 'EC2NATGateway', 'LambdaFunction', 'RDSDBSubnetGroup', 'ELBv2'],
  IAMRole: ['IAMRolePolicyAttachment', 'IAMRolePolicy', 'IAMInstanceProfileRole'],
  IAMUser: ['IAMUserPolicyAttachment', 'IAMUserPolicy', 'IAMUserAccessKey', 'IAMLoginProfile', 'IAMUserGroupAttachment', 'IAMUserMFADevice', 'IAMUserSSHPublicKey'],
  IAMGroup: ['IAMGroupPolicyAttachment', 'IAMGroupPolicy', 'IAMUserGroupAttachment'],
  IAMPolicy: ['IAMRolePolicyAttachment', 'IAMUserPolicyAttachment', 'IAMGroupPolicyAttachment'],
  IAMInstanceProfile: ['IAMInstanceProfileRole'],
  RDSDBCluster: ['RDSInstance'],
  RDSDBSubnetGroup: ['RDSDBCluster', 'RDSInstance'],
  EKSCluster: ['EKSNodegroup', 'EKSFargateProfile'],
  ECSCluster: ['ECSService', 'ECSClusterInstance', 'ECSTask'],
  KMSKey: [],
};

function dependsOn(type, extra = true) {
  const set = new Set([...(registry[type] || []), ...(extra ? EXTRA[type] || [] : [])]);
  return [...set];
}

const key = (r) => `${r.region}|${r.type}|${r.id}`;
const sameScope = (a, b) => a.region === b.region || a.region === 'global' || b.region === 'global';

// items: [{ region, type, id, state }] where state is aws-nuke's state for the run.
// Returns waves: arrays of items; wave 0 goes first.
function planWaves(items) {
  const inRun = items.filter((i) => i.state !== 'filtered');
  const types = new Set(inRun.map((i) => i.type));
  const memo = {};
  const depth = (type, seen = new Set()) => {
    if (memo[type] !== undefined) return memo[type];
    if (seen.has(type)) return 0; // cycle guard
    seen.add(type);
    const ds = dependsOn(type).filter((t) => types.has(t));
    const d = ds.length ? 1 + Math.max(...ds.map((t) => depth(t, seen))) : 0;
    memo[type] = d;
    return d;
  };
  const waves = [];
  for (const it of inRun) { const d = depth(it.type); (waves[d] = waves[d] || []).push(it); }
  return waves.filter(Boolean);
}

// blocked: an item that failed or keeps waiting. scope: every item of the run (any state).
// Returns { deleteFirst: [items in the run], keptBecause: [items outside the run or filtered] }.
function resolveBlocked(blocked, scope) {
  const types = new Set(dependsOn(blocked.type));
  const candidates = scope.filter((i) => types.has(i.type) && sameScope(i, blocked) && key(i) !== key(blocked));
  const deleteFirst = candidates.filter((i) => i.state !== 'filtered' && i.state !== 'removed');
  const keptBecause = candidates.filter((i) => i.state === 'filtered');
  return { deleteFirst, keptBecause };
}

// Builds the follow-up pass: resource types to include again, limited to types that were already in the run.
function followUpTypes(blockedItems, scope) {
  const runTypes = new Set(scope.filter((i) => i.state !== 'filtered').map((i) => i.type));
  const out = new Set();
  for (const b of blockedItems) {
    for (const d of resolveBlocked(b, scope).deleteFirst) if (runTypes.has(d.type)) out.add(d.type);
    if (runTypes.has(b.type)) out.add(b.type);
  }
  return [...out].sort();
}

const BIG_TYPES = new Set(['EC2VPC', 'EKSCluster', 'RDSDBCluster', 'ECSCluster', 'S3Bucket', 'DynamoDBTable', 'OpenSearchServiceDomain', 'RedshiftCluster', 'ElasticacheReplicationGroup', 'EC2TGW', 'CloudFormationStack', 'MSKCluster']);
function isBig(item, scope = []) {
  if (BIG_TYPES.has(item.type)) return true;
  const types = new Set(dependsOn(item.type));
  return scope.filter((i) => types.has(i.type)).length >= 5;
}

module.exports = { dependsOn, planWaves, resolveBlocked, followUpTypes, isBig, key, EXTRA };
