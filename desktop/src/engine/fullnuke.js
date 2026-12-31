'use strict';
// Full nuke: every region and every resource type, keeping only what is needed to sign in again.

const KEEP_ALWAYS = {
  IAMRole: [{ type: 'glob', value: 'AWSReservedSSO_*' }, 'OrganizationAccountAccessRole', { type: 'glob', value: 'AWSServiceRoleFor*' }],
  IAMRolePolicyAttachment: [{ property: 'RoleName', type: 'glob', value: 'AWSReservedSSO_*' }, { property: 'RoleName', value: 'OrganizationAccountAccessRole' }, { property: 'RoleName', type: 'glob', value: 'AWSServiceRoleFor*' }],
  IAMRolePolicy: [{ property: 'role:RoleName', type: 'glob', value: 'AWSReservedSSO_*' }, { property: 'role:RoleName', value: 'OrganizationAccountAccessRole' }],
  IAMSAMLProvider: [{ type: 'glob', value: '*' }],
  IAMOpenIDConnectProvider: [{ type: 'glob', value: '*' }],
};

// identity: { arn, userName?, roleName?, accessKeyIds?: [] } from sts get-caller-identity / explain-account.
function keepFilters(identity = {}) {
  const f = JSON.parse(JSON.stringify(KEEP_ALWAYS));
  const add = (type, entry) => { (f[type] = f[type] || []).push(entry); };
  const arn = identity.arn || '';
  const role = identity.roleName || (/:assumed-role\/([^/]+)\//.exec(arn) || [])[1];
  const user = identity.userName || (/:user\/(?:.*\/)?([^/]+)$/.exec(arn) || [])[1];
  if (role) {
    add('IAMRole', role);
    add('IAMRolePolicyAttachment', { property: 'RoleName', value: role });
    add('IAMRolePolicy', { property: 'role:RoleName', value: role });
  }
  if (user) {
    add('IAMUser', user);
    add('IAMUserPolicyAttachment', { property: 'UserName', value: user });
    add('IAMUserPolicy', { property: 'UserName', value: user });
    add('IAMUserAccessKey', { property: 'UserName', value: user });
    add('IAMLoginProfile', user);
    add('IAMUserGroupAttachment', { property: 'UserName', value: user });
    add('IAMUserMFADevice', { property: 'UserName', value: user });
  }
  return f;
}

function fullNukeModel({ accountId, identity, enabledRegions, blocklist }) {
  if (!/^\d{12}$/.test(String(accountId || ''))) throw new Error('Full nuke needs the 12-digit account ID you are signed in to.');
  if (!identity || !identity.arn) throw new Error('Full nuke needs your signed-in identity so it can keep it.');
  return {
    // 'all' covers every enabled region and adds 'global' by itself.
    regions: enabledRegions && enabledRegions.length ? ['global', ...enabledRegions] : ['all'],
    blocklist: blocklist && blocklist.length ? blocklist : ['999999999999'],
    accounts: { [accountId]: { filters: keepFilters(identity) } },
    presets: {},
    resourceTypes: { includes: [], excludes: [] },
    settings: {},
    fullNuke: true,
  };
}

module.exports = { fullNukeModel, keepFilters, KEEP_ALWAYS };
