'use strict';
// Explanations for the info buttons and the settings "More" panels. Data only.
// INFO[key]     the info button on a control marked data-info="key": what it does, guided steps,
//               a worked example and a practice copy (play) that changes nothing real.
// SETTINGS[row] every settings row by its label: a full explanation, the preference key it is
//               saved under (null for actions), and the built-in default.
// play kinds: toggle, seg, dial, swatches, keypad, pick, text, slider, button, search.
(function (root, f) { if (typeof module === 'object' && module.exports) module.exports = f(); else root.Explain = f(); })(typeof self !== 'undefined' ? self : this, function () {
  const REGIONS = ['global', 'us-east-1', 'us-east-2', 'us-west-2', 'eu-west-1', 'eu-central-1', 'ap-southeast-2', 'sa-east-1'];

  const INFO = {
    // ----- Sign-in -----
    'signin.methods': {
      title: 'Ways to sign in',
      what: 'The app never keeps its own copy of your AWS sign-in. It writes a profile into the AWS CLI on this computer and reads the signed-in identity back from it. These chips pick how that profile is made.',
      steps: ['Pick IAM Identity Center (SSO) if your organisation has a start URL; it gives short-lived sign-ins.', 'Pick Use an existing profile when the AWS CLI already has one that works.', 'Use Access keys or Assume a role only when SSO is not available.', 'Fill in the panel that opens below and press its button.'],
      example: 'Your company signs in at https://example.awsapps.com/start. Pick SSO, type that start URL, account 111122223333 and role AdministratorAccess, then approve the code AWS shows.',
      play: { kind: 'seg', options: [['sso', 'SSO'], ['profile', 'Profile'], ['keys', 'Access keys'], ['role', 'Assume a role']], value: 'sso' },
      doc: 'docs/auth.md',
    },
    'signin.profile': {
      title: 'Use an existing profile',
      what: 'Lists the profiles in your AWS CLI configuration. Pressing one switches the app to it and checks that it is really signed in before anything unlocks.',
      steps: ['Use the search bar if you have many profiles.', 'Press the profile you want.', 'If it says it is not signed in and it uses SSO, sign in with the SSO tab instead.'],
      example: 'You have the profiles default, sandbox and prod. Press sandbox: the header then shows sandbox and its 12-digit account.',
      play: { kind: 'search', label: 'Search practice profiles', sample: ['default', 'sandbox', 'sandbox-eu', 'prod', 'prod-readonly', 'build'] },
    },
    'signin.sso': {
      title: 'Save and sign in with SSO',
      what: 'Writes an SSO profile into the AWS CLI, then starts the device sign-in. AWS shows a code; you check it matches and approve it in a browser. The app never sees your password.',
      steps: ['Type a profile name, your start URL and the SSO region.', 'Type the 12-digit account ID and the role name you are allowed to use.', 'Press Save and sign in.', 'Open the link that appears, check the code matches, approve.', 'The app unlocks by itself once AWS confirms the sign-in.'],
      example: 'Profile material-nuke, start URL https://example.awsapps.com/start, SSO region us-east-1, account 111122223333, role AdministratorAccess.',
      play: { kind: 'text', label: 'Practice: a 12-digit account ID', placeholder: '111122223333', pattern: '^\\d{12}$', good: 'That is a valid account ID shape.', bad: 'Account IDs are exactly 12 digits.' },
    },
    'signin.keys': {
      title: 'Access keys',
      what: 'Saves an access key pair into the AWS CLI credentials file on this computer, then checks it with AWS. The secret is cleared from the screen at once and never shown, logged or sent anywhere else.',
      steps: ['Type a profile name.', 'Paste the access key ID and the secret access key.', 'Add a session token only if your keys are temporary.', 'Press Save and check.'],
      example: 'Profile material-nuke with key ID AKIAIOSFODNN7EXAMPLE (the documented AWS example ID) and its secret.',
      play: { kind: 'text', label: 'Practice: an access key ID shape', placeholder: 'AKIAIOSFODNN7EXAMPLE', pattern: '^(AKIA|ASIA)[A-Z0-9]{16}$', good: 'That looks like an access key ID.', bad: 'Access key IDs start with AKIA or ASIA and have 20 characters.' },
    },
    'signin.role': {
      title: 'Assume a role',
      what: 'Makes a profile that signs in through another profile and then switches into a role, for example a sandbox account role your main account may assume.',
      steps: ['Type a profile name for the new role profile.', 'Paste the role ARN.', 'Pick the source profile that is allowed to assume it.', 'Add an external ID only if the role requires one.', 'Press Save and check.'],
      example: 'Role ARN arn:aws:iam::111122223333:role/SandboxAdmin with source profile default.',
      play: { kind: 'text', label: 'Practice: a role ARN', placeholder: 'arn:aws:iam::111122223333:role/SandboxAdmin', pattern: '^arn:aws[\\w-]*:iam::\\d{12}:role\\/[\\w+=,.@\\/-]+$', good: 'That is a valid role ARN shape.', bad: 'A role ARN looks like arn:aws:iam::<12 digits>:role/<name>.' },
    },
    'clouds.azure': {
      title: 'Sign in to Azure',
      what: 'Starts a device-code sign-in with the Azure CLI. Microsoft shows a short code that you type on their page in any browser; your password never passes through this app.',
      steps: ['Press Sign in with a device code.', 'Copy the code shown here.', 'Open the Microsoft sign-in page and type the code.', 'Finish signing in there; this screen moves on by itself.'],
      example: 'The app shows the code F7K2QX9PL. You type it at the Microsoft page and approve; the readiness lamps light up.',
      play: { kind: 'button', label: 'Sign in with a device code', says: 'A real press would ask the Azure CLI for a device code and show it here.' },
    },
    'clouds.gcp': {
      title: 'Sign in to Google Cloud',
      what: 'Signs the Google Cloud CLI in with Application Default Credentials. You sign in on Google\'s own page and paste back the one-time code it gives you.',
      steps: ['Press Sign in with Google.', 'Open the Google sign-in page and allow access.', 'Copy the code Google shows.', 'Paste it into the Code box and press Finish sign-in.'],
      example: 'Google shows a code starting with 4/0A. Paste it whole into the Code box.',
      play: { kind: 'text', label: 'Practice: paste a code', placeholder: '4/0Aexample-code', pattern: '^\\S{8,}$', good: 'A code of that length would be sent to the Google Cloud CLI.', bad: 'Paste the whole code without spaces.' },
    },
    // ----- Run -----
    'run.dry': {
      title: 'Start a dry run',
      what: 'Runs aws-nuke in its listing mode. It scans every region and resource type in your config and lists what would be deleted. Nothing in your account changes, so it is always safe.',
      steps: ['Check the config in Config studio first.', 'Press Start dry run.', 'Watch the counters fill in as resources are found.', 'Open Results to search the full list or export it as CSV.'],
      example: 'A dry run of a sandbox finds 42 resources: 38 would be removed, 4 are kept by your filters.',
      play: { kind: 'button', label: 'Start dry run', says: 'A real press would start a scan that lists resources and deletes nothing.' },
      doc: 'docs/quick-start.md',
    },
    'run.real': {
      title: 'Arm a real run',
      what: 'Deletes everything the dry run listed, except what your filters keep. Before it starts you pass a confirmation that matches the danger: two keys and the arm slider. It cannot be undone.',
      steps: ['Do a dry run first and read its results.', 'Press Arm real run.', 'Complete the confirmation.', 'Watch the battlefield; Emergency stop is always available.'],
      example: 'After a dry run lists 38 resources in account 111122223333, arming and confirming deletes those 38, dependents first.',
      play: { kind: 'toggle', label: 'Practice arm switch (not connected)' },
      doc: 'docs/warning.md',
    },
    // ----- Full nuke -----
    'fullnuke.stays': {
      title: 'What a full nuke keeps',
      what: 'A full nuke covers every enabled region and every resource type. It keeps only what you need to sign in again: your own role or user, SSO roles, the organisation access role, service-linked roles and identity providers.',
      steps: ['Read both lists before going further.', 'Make sure every account that must never be touched is on the blocklist.', 'Anything not on these lists, in every enabled region, will be deleted.'],
      example: 'Signed in as role Admin through SSO: Admin, AWSReservedSSO_* roles and service-linked roles stay; a forgotten EC2 instance in sa-east-1 goes.',
      play: { kind: 'search', label: 'Practice: which of these stay?', sample: ['AWSReservedSSO_Admin_1a2b', 'OrganizationAccountAccessRole', 'AWSServiceRoleForSupport', 'old-ci-deployer', 'build-artifacts'] },
    },
    'fullnuke.dry': {
      title: 'Step 1: full dry run',
      what: 'A full nuke is only allowed after a clean full dry run in the last hour. The dry run shows exactly what a full nuke would delete and deletes nothing.',
      steps: ['Press Run full dry run.', 'Wait for it to finish cleanly.', 'Check the results.', 'Launch within one hour, or run it again.'],
      example: 'You run the full dry run at 14:00. The launch stays available until 15:00.',
      play: { kind: 'button', label: 'Run full dry run', says: 'A real press would scan every region and type and delete nothing.' },
    },
    'fullnuke.code': {
      title: 'Step 2: launch code',
      what: 'Full nuke asks for your own launch code on every launch. Five wrong codes lock full nuke for one hour. Only a scrambled copy of the code is stored.',
      steps: ['Open Settings, Safety, Launch code.', 'Type 6 to 8 digits twice.', 'Press Set code.'],
      example: 'You choose 482913 and type it on the keypad twice.',
      play: { kind: 'keypad', label: 'Practice keypad (nothing is saved)', max: 8 },
    },
    'fullnuke.launch': {
      title: 'Step 3: launch',
      what: 'Arms the full nuke once step 1 and step 2 are done and full nuke is not locked. You enter the launch code, press LAUNCH, and then have 10 seconds to abort.',
      steps: ['Check that steps 1 and 2 show as done.', 'Press Arm full nuke.', 'Enter your launch code and press LAUNCH.', 'Abort within 10 seconds if anything looks wrong.'],
      example: 'Account 111122223333, clean dry run 20 minutes ago, launch code set: the button is lit and ready.',
      play: { kind: 'toggle', label: 'Practice guard cover (not connected)' },
    },
    // ----- Account states -----
    'states.save': {
      title: 'Take a profile',
      what: 'Scans every region and resource type and saves the list as a named profile of how this account looks right now. It is a dry run and deletes nothing.',
      steps: ['Type a name that says what the state is.', 'Press Take profile.', 'Wait for the scan to finish; the profile appears in the list.'],
      example: 'Name it "Clean sandbox, December" right after setting up a fresh sandbox.',
      play: { kind: 'text', label: 'Practice: profile name', placeholder: 'Clean sandbox, December', pattern: '^.{1,80}$', good: 'A profile with this name would be saved after the scan.', bad: 'Type a name of 1 to 80 characters.' },
    },
    'states.reset': {
      title: 'Preview, reset or delete a profile',
      what: 'Preview reset lists what was added since the profile was taken. Reset to this deletes those additions and keeps your sign-in access. Delete removes only the saved profile, never resources.',
      steps: ['Press Preview reset and read the list.', 'Check the warning about resources that are gone and cannot be brought back.', 'Press Reset to this and confirm, or Delete to drop the profile.'],
      example: 'Since "Clean sandbox" was taken, 7 resources were added: a reset deletes exactly those 7.',
      play: { kind: 'seg', options: [['preview', 'Preview'], ['reset', 'Reset'], ['delete', 'Delete']], value: 'preview' },
    },
    // ----- Servers -----
    'servers.selector': {
      title: 'Where the web app runs',
      what: 'Turn the selector to light up the way of running the web version that fits you. The choice is remembered and only changes which panel is highlighted.',
      steps: ['Turn the knob, drag it, scroll, or use the arrow keys.', 'Read the panel that lights up.', 'Docker and SD card have their own panels; SSH and AWS use the deployment app.'],
      example: 'Turn to SD card: the appliance image panel lights up.',
      play: { kind: 'dial', options: [['docker', 'Docker'], ['ssh', 'SSH'], ['aws', 'AWS'], ['sd', 'SD card']], value: 'docker' },
    },
    'servers.docker': {
      title: 'Docker command',
      what: 'One command that starts the web version in a container with the AWS CLI and aws-nuke inside. Your sign-in lives in a named volume, and the first person to open it creates the owner account.',
      steps: ['Press Copy command.', 'Paste it into a terminal on a machine with Docker.', 'Open http://<that machine>:8740 and create the owner account.'],
      example: 'On a server at 192.0.2.10, open http://192.0.2.10:8740 after running the command.',
      play: { kind: 'button', label: 'Copy command', says: 'A real press copies the docker run command to the clipboard.' },
    },
    'servers.appliance': {
      title: 'Appliance image',
      what: 'A ready-to-flash system image for a small computer. It has two system slots: updates go to the spare slot and roll back on their own if the new one does not start.',
      steps: ['Write the image to an SD card with the deployment app or any image writer.', 'Put the card in the computer and power it on.', 'Open http://nuke-web.local:8740.'],
      example: 'Flash a 16 GB card, start the board, then open http://nuke-web.local:8740 from a laptop on the same network.',
      play: { kind: 'pick', label: 'Practice: board', options: [['x86-64', 'x86-64 mini PC'], ['arm64', 'arm64 board']], value: 'arm64' },
    },
    // ----- Config studio -----
    'studio.toolbar': {
      title: 'Config studio toolbar',
      what: 'Undo and Redo step through your edits. Quick starts add common setups. Import reads an existing aws-nuke YAML; Export YAML saves the generated file. Save stores the config this app runs with.',
      steps: ['Make changes in the tabs below.', 'Use Undo if something went wrong.', 'Press Save when the health readout is green.'],
      example: 'Import an existing nuke-config.yml, fix the reported problems, then Save.',
      play: { kind: 'button', label: 'Save', says: 'A real press would save the config for the next run.' },
      doc: 'docs/config.md',
    },
    'studio.regions': {
      title: 'Regions',
      what: 'The regions aws-nuke scans. Global covers services such as IAM, Route 53 and CloudFront. All enabled regions lets aws-nuke ask AWS which regions your account has turned on.',
      steps: ['Click regions on the map or the chips to turn them on and off.', 'Use the group buttons to add a whole area at once.', 'Turn on Include global when IAM and other global services should be cleaned.', 'Add a custom region name only for custom endpoints.'],
      example: 'A sandbox used only in Europe: global, eu-west-1 and eu-central-1.',
      play: { kind: 'search', label: 'Practice: find a region', sample: REGIONS },
      doc: 'docs/features/enabled-regions.md',
    },
    'studio.targets': {
      title: 'Target accounts',
      what: 'aws-nuke only runs against accounts listed here. The account you are signed in to is added for you. Each account can have its own keep rules and presets.',
      steps: ['Type a 12-digit account ID on the keypad.', 'Press Add target account.', 'Press Edit rules on an account to give it its own keep rules.'],
      example: 'Add 111122223333 as a sandbox target with the preset "sso" switched on.',
      play: { kind: 'keypad', label: 'Practice keypad: account ID', max: 12 },
    },
    'studio.blocklist': {
      title: 'Blocklist',
      what: 'aws-nuke refuses to touch any account on this list, even if it is asked to. aws-nuke needs at least one entry. Add every production account.',
      steps: ['Type a 12-digit account ID on the keypad.', 'Press Protect this account.', 'Removing an account asks you to confirm.'],
      example: 'Protect 444455556666, the production account, so no config can ever target it.',
      play: { kind: 'keypad', label: 'Practice keypad: account ID', max: 12 },
      doc: 'docs/config.md',
    },
    'studio.composer': {
      title: 'Build a keep rule',
      what: 'A keep rule (an aws-nuke filter) says which resources stay. Pick a resource type, the property to match and how to match it. The live preview shows what the rule keeps from your last dry run.',
      steps: ['Pick a resource type, or every type.', 'Pick the property to match, or leave Name or ID.', 'Pick how to match (exact, glob, regex, date and more) and type the value.', 'Check the live preview, then press Add keep rule.'],
      example: 'Keep every S3 bucket whose tag:keep is true: type S3Bucket, property tag:keep, match exact, value true.',
      play: { kind: 'search', label: 'Practice: does a rule match?', sample: ['build-artifacts', 'logs-2026-12', 'resize-images', 'golden-image', 'old-image'] },
      doc: 'docs/config-filtering.md',
    },
    'studio.engine': {
      title: 'Run engine behaviour',
      what: 'How aws-nuke behaves while it runs: wait on dependencies so things are deleted in a safe order, require all filter groups to match, hide kept resources from the log, and how much detail to log.',
      steps: ['Leave Wait on dependencies on unless you have a reason.', 'Turn on Filter groups only if your rules use group names.', 'Raise Log detail when you need to report a problem.'],
      example: 'For a noisy account, turn Quiet on and set Log detail to Warnings.',
      play: { kind: 'dial', options: [['error', 'Errors'], ['warn', 'Warnings'], ['info', 'Normal'], ['debug', 'Debug'], ['trace', 'Trace']], value: 'info' },
      doc: 'docs/cli-options.md',
    },
    'studio.yaml': {
      title: 'Generated aws-nuke config',
      what: 'The exact YAML file the app hands to aws-nuke, built from everything in the other tabs. Problems are listed above it, and it only appears once the config is valid.',
      steps: ['Fix anything listed in red.', 'Press Copy or Export YAML to use it with the aws-nuke command line.'],
      example: 'Export it as nuke-config.yml and run aws-nuke run -c nuke-config.yml for a dry run in a terminal.',
      play: { kind: 'button', label: 'Copy', says: 'A real press copies the YAML to the clipboard.' },
      doc: 'docs/config.md',
    },
    // ----- Tools -----
    'tools.editor': {
      title: 'Open in editor',
      what: 'Writes the generated YAML to a private temporary file and opens it in your editor: Visual Studio Code when it is installed, otherwise the program chosen in Settings. Each save there is offered back here with a line-by-line preview before anything changes.',
      steps: ['Press Open in editor.', 'Edit the file and save it in your editor.', 'Check the changes in the preview, then press Load into the Config studio, or Ignore this change.'],
      example: 'Rename a preset across many accounts with your editor\'s find and replace, save, and load the change back with one press.',
      play: { kind: 'button', label: 'Open in editor', says: 'A real press opens the config YAML in your chosen editor.' },
      doc: 'docs/config.md',
    },
    'tools.presets': {
      title: 'Start from a preset',
      what: 'Cards that fill an empty editor with a valid starting point. Each card lists exactly what it sets, and Undo takes it back, so a preset is never a hidden change.',
      steps: ['Open What it sets on a card to read every value it fills in.', 'Press Use this on the card that fits.', 'Adjust the result in the tabs, or press Undo to go back.'],
      example: 'A new sandbox account: use Sandbox account cleanup, then add the role names your team signs in with as extra keep rules.',
      play: { kind: 'button', label: 'Use this', says: 'A real press fills the config with the preset and tells you what it set.' },
    },
    'tools.base64': {
      title: 'Base64 options',
      what: 'Choose the direction (or let the app detect it), the standard or URL-safe alphabet, line wrapping, padding, strict checking and the text encoding. The output updates as you type, and everything stays on this computer.',
      steps: ['Paste text, Base64 or a data: URL into Input.', 'Leave Direction on Auto-detect, or pick Encode or Decode.', 'Copy, download or save the output.'],
      example: 'Paste aGVsbG8gd29ybGQ= and the output shows hello world, with the Base64 lamp lit.',
      play: { kind: 'seg', options: [['auto', 'Auto-detect'], ['encode', 'Encode'], ['decode', 'Decode']], value: 'auto' },
    },
    'tools.files': {
      title: 'Encode and decode files',
      what: 'Drop or pick any number of files on Encode or Decode. The desktop app writes each result in the same folder as its source and never replaces a file; the web version downloads it. Every result is checked with a SHA-256 round trip.',
      steps: ['Drop files on Encode or Decode, or press Enter on one to choose files.', 'Pause, resume or cancel a large file while it runs.', 'Use Show in folder to find the result.'],
      example: 'Drop logo.png on Encode and logo.png.base64.txt appears beside it; drop that on Decode and logo (1).png appears, because logo.png already exists.',
      play: { kind: 'button', label: 'Encode', says: 'A real press opens a file picker for files to encode.' },
    },
    // ----- Documentation browser -----
    'docs.search': {
      title: 'Search the documentation',
      what: 'Searches every bundled article, both titles and full text, on this computer. The list shows how many times each article matches, and matches are highlighted in the open article.',
      steps: ['Type a word or phrase.', 'Turn on Regex and use the builder for patterns.', 'Open an article and use the arrows to jump between highlighted matches.'],
      example: 'Search tag:keep to find every article that mentions keeping resources by tag.',
      play: { kind: 'search', label: 'Practice search', sample: ['Filtering', 'Presets', 'Enabled Regions', 'Global Filters', 'Quick Start'] },
    },
    // ----- Extensions -----
    'ext.master': {
      title: 'Master switch for extensions',
      what: 'One switch that holds every extension off at once. While it is off the app starts no extension program at all, not even the test button, and the per-extension switches keep their positions for when you turn it back on.',
      steps: ['Lift the guard cover and flip the switch off to hold every extension.', 'Flip it back on to let the extensions that are on run again.'],
      example: 'Before a demo you want no add-on output, so you flip the master switch off; afterwards you flip it on and Cost hints is back as it was.',
      play: { kind: 'toggle', label: 'Practice master switch (not connected)' },
      doc: 'docs/extensions.md',
    },
    'ext.search': {
      title: 'Search extensions',
      what: 'Filters the extension cards by name, id, version, description, hooks, permissions, state and manifest errors. Turn on Regex to build a pattern with the block builder.',
      steps: ['Type part of a name, a hook such as plan.review, or a state such as consent.', 'Turn on Regex for patterns, for example every extension that reads results.'],
      example: 'Type read-config to see every extension that may read your cleanup config.',
      play: { kind: 'search', label: 'Practice extension search', sample: ['Cost hints plan.review read-plan', 'Markdown summary results.summary export.format', 'Tag checker config.lint read-config'] },
      doc: 'docs/extensions.md',
    },
    'ext.toggle': {
      title: 'Turn an extension on or off',
      what: 'Each extension has a guarded switch. A new extension, or one whose version or permissions changed, stays off until you allow exactly what it asks for in the consent prompt. Turning one off never deletes it.',
      steps: ['Lift the guard cover and flip the switch on.', 'Read the permissions in the consent prompt, then press Allow and turn on, or Cancel to leave it off.'],
      example: 'Tag checker asks only to read the cleanup config. You allow it, and the Config studio gets an Extension checks panel that uses it.',
      play: { kind: 'toggle', label: 'Practice extension switch (not connected)' },
      doc: 'docs/extensions.md',
    },
    'ext.test': {
      title: 'Test with sample data',
      what: 'Runs one hook of the extension against built-in fake data (example account 111122223333, made-up resources), so you can see what it answers without a real run. The answer and its timing appear on the card and in its recent runs.',
      steps: ['Pick the hook to test when the extension has more than one.', 'Press Test with sample data. If it still needs your consent, the consent prompt comes first.'],
      example: 'Testing Cost hints flags the sample NAT gateway, database and Kubernetes cluster as usually expensive.',
      play: { kind: 'button', label: 'Test with sample data', says: 'The real button runs the extension on fake data and shows its answer.' },
      doc: 'docs/extensions.md',
    },
    'ext.add': {
      title: 'Add an extension from a folder',
      what: 'Copies a folder that holds an extension.json into your extensions folder. The manifest is checked first, and if an extension with the same id is already there, the app asks before replacing it. A new or replaced extension stays off until you allow it.',
      steps: ['Type the folder path, or press Browse to pick it.', 'Press Add from folder.', 'Turn the new extension on and allow its permissions.'],
      example: 'Add the Node sample from docs/extensions/samples/node-word-count to try writing your own extension.',
      play: { kind: 'button', label: 'Add from folder', says: 'The real button checks and copies the folder into the extensions folder.' },
      doc: 'docs/extensions.md',
    },
    'ext.consent': {
      title: 'Allowing an extension',
      what: 'The consent prompt lists every permission the extension asks for and what each one lets it receive. New permissions are marked. The app enforces these permissions on what it sends and what it accepts back, but an extension is still a program running as you.',
      steps: ['Read each permission and the program that will run.', 'Press Allow and turn on only if you trust the extension, or Cancel to keep it off.'],
      example: 'Markdown summary 1.1.0 adds the notify permission. The prompt marks it as new; until you allow it, the extension stays off.',
      play: { kind: 'button', label: 'Allow and turn on', says: 'The real button records your consent for this exact version and these permissions.' },
      doc: 'docs/extensions.md',
    },
  };

  const def = (what, prefKey, d, defLabel, play, note) => ({ what, prefKey, def: d, defLabel, play: play || null, note: note || null });
  const ACCENTS = ['#FFB300', '#FF3D00', '#39FF88', '#D0BCFF', '#00E5FF'];

  const SETTINGS = {
    // Safety
    'Launch code': def('The secret code full nuke asks for every time it launches. You choose 6 to 8 digits; nobody hands one out. Five wrong codes in a row lock full nuke for one hour. Only a scrambled (scrypt) copy is kept by the app, so it can check the code but cannot show it.', null, null, 'none', { kind: 'keypad', label: 'Practice keypad', max: 8 }, 'Kept by the app as a scrambled copy, not in your preferences.'),
    'Safety lights': def('A read-out of the safety system: whether a launch code exists, whether wrong codes have locked full nuke, whether an account is signed in, and whether a real run currently holds the screen.', null, null, 'none', null, 'Status only, nothing saved.'),
    // Look
    Theme: def('Switches the whole interface between the dark control room and a light version for bright rooms. It changes colours only; every control works the same in both.', 'theme', 'dark', 'Dark', { kind: 'seg', options: [['dark', 'Dark'], ['light', 'Light']], value: 'dark' }),
    Accent: def('The colour used for lit keys, focus rings, gauges and seven-segment read-outs. Pick one that stands out for you against the background.', 'accent', '#FFB300', 'Amber (#FFB300)', { kind: 'swatches', colors: ACCENTS, value: '#FFB300' }),
    Glow: def('The colour of the soft background glow and of the good-news lamps. It is decoration and status colour only.', 'glow', '#39FF88', 'Green (#39FF88)', { kind: 'swatches', colors: ['#39FF88', '#FF3D00', '#00E5FF', '#E040FB'], value: '#39FF88' }),
    Density: def('How much space sits around rows and panels. Compact fits more rows on small screens; Roomy is easier to read and to hit with a pointer.', 'density', 'comfortable', 'Roomy', { kind: 'dial', options: [['comfortable', 'Roomy'], ['compact', 'Compact']], value: 'comfortable' }),
    // Motion
    'Reduce motion': def('Turns off sliding, pulsing and moving background effects while keeping every message and state change on screen. The app also follows the reduced-motion setting of your operating system.', 'reduceMotion', false, 'Off', { kind: 'toggle', label: 'Reduce motion' }),
    // Language and personality
    Language: def('The language of menus, tabs, the setup wizard and the tour. Both shows English with Cantonese beside it, which helps when learning either.', 'lang', 'en', 'English', { kind: 'seg', options: [['en', 'English'], ['yue', '廣東話'], ['both', 'Both']], value: 'en' }),
    'Funny level': def('Adds a short playful line after good news, such as a finished run or a saved setting. Warnings and errors are never changed, at any level.', 'funny', 0, 'Off', { kind: 'dial', options: [['0', 'Off'], ['1', 'Mild'], ['2', 'Cheeky'], ['3', 'Wild']], value: '0' }),
    'Emoji in messages': def('Puts a small symbol in front of notifications so you can tell good news, stops and problems apart at a glance.', 'emoji', false, 'Off', { kind: 'toggle', label: 'Emoji in messages' }),
    'Try a message': def('Shows a sample notification using your current language, funny level and emoji choice, so you can see the effect before a real run.', null, null, 'none', { kind: 'button', label: 'Try a sample message', says: 'The real button shows "Dry run finished." with your current style.' }),
    'Personal wording file': def('Lets you replace words the app uses with your own, from a JSON file you choose. The file stays on this computer, is never exported and is checked before use; a damaged file is refused and the shipped wording stays.', null, null, 'none', { kind: 'button', label: 'Load a file', says: 'The real button opens a file picker for a JSON wording file.' }, 'Kept in this browser apart from your preferences, never exported.'),
    'School mode': def('A classroom switch: English only, no jokes, no emoji, no personal wording and no dim sum surprise. Turning it off needs the PIN you set. It is a convenience lock, not a security boundary.', null, null, 'Off', { kind: 'toggle', label: 'School mode' }, 'Kept in this browser apart from your preferences.'),
    // Sound and voice
    'Action sounds': def('Short sound cues for good news, problems, arming and launching. Every cue also has a message on screen, so nothing depends on hearing it.', 'sounds', true, 'On', { kind: 'toggle', label: 'Action sounds', value: true }),
    Volume: def('How loud the sound cues are, as a percentage of their full level.', 'volume', 60, '60', { kind: 'dial', options: [['20', '20'], ['40', '40'], ['60', '60'], ['80', '80'], ['100', '100']], value: '60' }),
    'Quiet hours': def('A daily window with no sound cues, for example overnight. Messages still appear on screen during quiet hours.', 'quietHours', null, 'Off, 22:00 to 07:00', { kind: 'toggle', label: 'Quiet hours' }),
    'Hear the cues': def('Plays each sound cue once so you know what they mean: good news, a problem, arming, launching and the wording tada.', null, null, 'none', { kind: 'button', label: 'success', says: 'The real buttons play each cue once.' }),
    'Spoken narrator': def('Reads notifications aloud with your computer\'s speech voices, one at a time. Problems are always read. It follows the language setting.', 'narrate', false, 'Off', { kind: 'toggle', label: 'Spoken narrator' }),
    'English voice': def('Which installed English voice the narrator uses. Choose automatically picks the best voice this computer has.', 'voiceEn', '', 'Choose automatically', { kind: 'pick', options: [['', 'Choose automatically'], ['a', 'Practice voice A'], ['b', 'Practice voice B']], value: '' }),
    'Cantonese voice': def('Which installed Cantonese voice the narrator uses. When none is installed, the Cantonese track is skipped.', 'voiceYue', '', 'Choose automatically', { kind: 'pick', options: [['', 'Choose automatically'], ['a', 'Practice voice A']], value: '' }),
    'Speed and pitch': def('How fast and how high the narrator speaks, from slow and low to quick and high.', ['voiceRate', 'voicePitch'], 1, 'Normal speed, normal pitch', { kind: 'dial', options: [['0.75', 'Slow'], ['1', 'Normal'], ['1.25', 'Quick'], ['1.5', 'Fast']], value: '1' }),
    // Focus modes
    Focus: def('Dims everything except the panel you are working in, so the rest of the screen stays visible but quiet. Nothing is hidden or disabled.', 'adhd.focus', false, 'Off', { kind: 'toggle', label: 'Focus' }),
    'Low stimulation': def('Removes the glow, the moving background and most animation for a calmer screen. Works together with Reduce motion.', 'adhd.lowstim', false, 'Off', { kind: 'toggle', label: 'Low stimulation' }),
    'Time awareness': def('Shows how long this session has been open and says so plainly every 25 minutes, to help keep track of time.', 'adhd.time', false, 'Off', { kind: 'toggle', label: 'Time awareness' }),
    'One thing at a time': def('Folds every panel except the one you open, so only one task is in view. Click a panel title to open it.', 'adhd.one', false, 'Off', { kind: 'toggle', label: 'One thing at a time' }),
    Momentum: def('Shows the single next step at the top of each screen, such as "Run a dry run" after a config change.', 'adhd.momentum', false, 'Off', { kind: 'toggle', label: 'Momentum' }),
    // Layout and tabs
    'Status console on every screen': def('The strip of seven-segment read-outs, clock and status lamps across the top of each screen. Turning it off gives more room to the content.', 'consoleStrip', true, 'On', { kind: 'toggle', label: 'Status console', value: true }),
    Tabs: def('Every screen opens as a tab. A tab you close stays closed until you open it again here, from New tab, or with Open every tab.', null, null, 'Every screen open', { kind: 'button', label: 'Open every tab', says: 'The real button reopens every closed tab.' }, 'Kept automatically as you open and close tabs.'),
    'Where the web app runs': def('Remembers which way of running the web version you prefer, so the Servers screen lights up that panel. It does not install or change anything.', 'serverTarget', 'docker', 'Docker', { kind: 'dial', options: [['docker', 'Docker'], ['ssh', 'SSH'], ['aws', 'AWS'], ['sd', 'SD card']], value: 'docker' }),
    // Help and setup
    'Guided tour': def('A step-by-step tour that points at the real controls with a highlight ring. Take a tour covers the whole app; Tour this screen covers only the current screen.', null, null, 'none', { kind: 'button', label: 'Take a tour', says: 'The real button starts the guided tour.' }),
    Setup: def('Runs the first-run setup again: language, look and the safety check. Your current answers are kept as the starting point.', null, null, 'none', { kind: 'button', label: 'Run setup again', says: 'The real button opens the setup wizard.' }),
    'Keyboard shortcuts': def('Lists every keyboard shortcut. Ctrl+Shift+F opens the command palette and F1 tours the current screen.', null, null, 'none', { kind: 'button', label: 'Keyboard shortcuts', says: 'The real button opens the list of shortcuts.' }),
    'Clean-up reminder': def('Every few hours, a small reminder asks whether you have cleaned up your test resources. It never blocks the screen; the dial sets how often.', ['messReminder', 'messHours'], true, 'On, every 3 hours', { kind: 'dial', options: [['3', '3 h'], ['4', '4 h'], ['6', '6 h'], ['8', '8 h']], value: '3' }),
    // Folders and editor
    'Profile folder': def('The folder that holds settings, run history, saved account states and generated configs. Change moves or copies the data to a new folder with a preview, checks every file, and switches after a restart. The old folder is kept until you remove it yourself.', null, null, 'The app data folder of this computer', { kind: 'text', label: 'Practice path', placeholder: '/home/me/nuke-data', pattern: '^(/|~|[A-Za-z]:\\\\).+', good: 'That looks like a full folder path.', bad: 'Give the full path of a folder.' }, 'Kept in folder-choice.json beside the default folder, not in your preferences.'),
    'Save folder': def('The folder where the app writes files you ask it to keep, such as Base64 conversions saved from the Tools page. It is made the first time something is saved there.', null, null, 'Documents/Material AWS Nuke', { kind: 'text', label: 'Practice path', placeholder: '/home/me/Documents/Material AWS Nuke', pattern: '^(/|~|[A-Za-z]:\\\\).+', good: 'That looks like a full folder path.', bad: 'Give the full path of a folder.' }, 'Kept in folder-choice.json beside the default folder, not in your preferences.'),
    'Local history': def('Keeps versions of the profile and save folders with git on this computer, every few minutes while something changed, so an earlier state can be brought back. Nothing is pushed anywhere. Secrets and run logs are left out.', null, null, 'On when Git is installed', { kind: 'toggle', label: 'Local history', value: true }, 'Kept in folder-choice.json beside the default folder, not in your preferences.'),
    'External editor': def('The program that Open in editor in the Config studio starts for the generated YAML. Visual Studio Code is used when it is installed; otherwise the system default app for .yaml files, or a program you pick. Only that program is started, with the file as its one argument.', null, null, 'Visual Studio Code if installed', { kind: 'pick', options: [['code', 'Visual Studio Code'], ['system', 'System default app'], ['custom', 'Another program']], value: 'code' }, 'Kept with the app settings on this computer, not in your preferences.'),
    // Tools and queue
    'Base64 alphabet': def('Standard Base64 uses + and / and is what mail and most files use. URL-safe Base64url uses - and _ so the result can go into a web address or a file name unchanged.', 'b64Url', false, 'Standard', { kind: 'seg', options: [['std', 'Standard'], ['url', 'URL-safe']], value: 'std' }),
    'Base64 line wrapping': def('Breaks encoded output into lines of a fixed length. MIME mail uses 76 characters a line; None keeps everything on one line.', 'b64Wrap', 0, 'None', { kind: 'dial', options: [['0', 'None'], ['64', '64'], ['76', 'MIME 76'], ['120', '120']], value: '0' }),
    'Base64 text encoding': def('How typed text becomes bytes before it is encoded, and how decoded bytes are shown as text. UTF-8 suits almost everything; UTF-16 and Latin-1 are for older systems.', 'b64Enc', 'utf8', 'UTF-8', { kind: 'pick', options: [['utf8', 'UTF-8'], ['utf16le', 'UTF-16 LE'], ['utf16be', 'UTF-16 BE'], ['latin1', 'Latin-1']], value: 'utf8' }),
    'Job queue': def('When on, a dry run or account scan started while another job runs waits in a queue and starts by itself, with its progress shown on the button that started it. Real runs are never queued; they always ask for their own confirmation.', 'queueScans', true, 'On', { kind: 'toggle', label: 'Job queue', value: true }),
    // Data
    'Export settings': def('Saves your look, language, layout and tab choices to a JSON file you can keep or move to another computer. It never contains your launch code, AWS sign-in or personal wording.', null, null, 'none', { kind: 'button', label: 'Export settings', says: 'The real button downloads a settings file.' }),
    'Import settings': def('Loads a file made by Export settings and applies only the known look, language and layout choices in it. Anything else in the file is ignored.', null, null, 'none', { kind: 'button', label: 'Import settings', says: 'The real button opens a file picker.' }),
    'Reset settings': def('Puts look, language, layout and tabs back to their built-in defaults after asking you. Your launch code, AWS sign-in and run history are not touched.', null, null, 'none', { kind: 'button', label: 'Reset settings', says: 'The real button asks before resetting.' }),
    // About
    Version: def('The version of the app you are running, and whether it is the desktop app or the web version.', null, null, 'none', null, 'Read-only, nothing saved.'),
    Dependencies: def('Whether the AWS CLI and aws-nuke are installed. The Dependencies screen has the details and installs anything missing from its official source.', null, null, 'none', null, 'Read-only, nothing saved.'),
    'App name': def('The name shown in the window title and the side rail. Renaming keeps a short history of changes; Reset brings back the shipped name.', 'displayName', '', 'Material AWS Nuke', { kind: 'text', label: 'Practice name', placeholder: 'Material AWS Nuke', pattern: '^.{1,40}$', good: 'This would be the new name.', bad: 'Use 1 to 40 characters.' }),
    'Dim sum surprise': def('Now and then, on launch, a dish from the public dim sum catalogue appears in a corner for a few seconds. It is always on; Show one now brings one up straight away.', null, null, 'Always on', { kind: 'button', label: 'Show one now', says: 'The real button shows a dim sum picture.' }, 'Always on, nothing saved.'),
    Changelog: def('Every change to the app, grouped by release, with a link to the exact commit for each one.', null, null, 'none', { kind: 'button', label: 'Changelog', says: 'The real button opens the changelog.' }),
    Updates: def('Watches the public release workflow and tells you when a new build is coming or ready. Nothing installs by itself.', null, null, 'none', { kind: 'button', label: 'Check now', says: 'The real button checks the release workflow once.' }),
    // Appearance (the look editor)
    'Interface font': def('The typeface for every piece of interface text. Only fonts already installed on this computer are offered, so nothing is downloaded.', 'lookFont', '', 'Built-in interface font', { kind: 'pick', options: [['', 'Built-in'], ['system', 'System font'], ['serif', 'Serif']], value: '' }),
    'Base font size': def('The size of body text in pixels. Headings and seven-segment read-outs keep their own sizes; Default puts it back.', 'lookFontSize', 16, '16 px', { kind: 'slider', min: 12, max: 22, step: 1, value: 16, unit: 'px' }),
    'Seed colour': def('One colour from which a matching accent, glow and text-on-accent colour are worked out, so the palette stays readable together. Picking a seed also sets Accent and Glow.', 'lookSeed', null, 'None (Accent and Glow are set directly)', { kind: 'swatches', colors: ACCENTS, value: '#FFB300' }),
    'Rainbow speed': def('How fast the colours cycle when Accent or Glow is set to the animated rainbow. With reduced motion the rainbow settles on one colour.', 'rainbowSpeed', 3, '3 (middle)', { kind: 'dial', options: [['1', 'Slow'], ['2', '2'], ['3', '3'], ['4', '4'], ['5', 'Fast']], value: '3' }),
    'Edit any element': def('Changes the look of any single element: right-click it and choose Edit appearance, or press Ctrl+Shift+E on the focused element. Every change is listed in the change history and can be undone.', null, null, 'none', { kind: 'button', label: 'Edit the main header', says: 'The real button opens the element editor on the main header.' }, 'Element edits are kept in this browser apart from your preferences.'),
    'Appearance file': def('Saves every element edit to one versioned file, or loads such a file. A file with any problem is refused as a whole, so a half-applied look never happens.', null, null, 'none', { kind: 'seg', options: [['export', 'Export'], ['import', 'Import']], value: 'export' }),
    'Reset all appearance': def('Clears every element edit, the interface font, the base font size, the seed colour and the rainbow speed after asking you. The logo has its own reset.', null, null, 'none', { kind: 'button', label: 'Reset all appearance', says: 'The real button asks first, then resets the look.' }),
    Logo: def('The picture beside the app name: one of the presets or your own image, cropped to fit. It stays on this computer.', null, null, 'Shipped logo', { kind: 'pick', options: [['shipped', 'Shipped logo'], ['preset', 'A preset'], ['own', 'Your own image']], value: 'shipped' }, 'Kept in this browser apart from your preferences.'),
    'Reset logo': def('Goes back to the shipped logo and forgets the picture you chose.', null, null, 'none', { kind: 'button', label: 'Reset logo', says: 'The real button brings back the shipped logo.' }),
    // Schedules and the settings file
    'Schedule status': def('Shows which scheduled values are in force right now, which rule or file set each one, and a countdown to the next change. Resume schedule ends a manual override; Pause holds the current values until the next change.', null, null, 'none', { kind: 'button', label: 'Resume schedule', says: 'The real button hands control back to the schedule.' }, 'Status only; the override is kept with the schedule.'),
    'Scheduled rules': def('Rules that switch language, theme, accent, motion, focus mode and text size at chosen times, every day or on chosen weekdays, optionally between two dates. A range that ends before it starts runs past midnight. When rules overlap, the higher priority wins, then the rule lower in the list. Drag ranges on the week view or use the arrow keys.', null, null, 'none', { kind: 'seg', options: [['every', 'Every day'], ['week', 'Weekdays'], ['weekend', 'Weekend']], value: 'every' }, 'Kept in this browser with the schedule, apart from your preferences.'),
    'Settings file': def('A JSON file on this computer whose look and language values are applied under your schedule. It is re-read on a timer, checked strictly, and refused as a whole if anything in it is wrong. It never changes a locked value.', null, null, 'Off', { kind: 'text', label: 'Practice path', placeholder: '/home/me/look.json', pattern: '^(/|[A-Za-z]:\\\\).+\\.json$', good: 'That looks like a full path to a .json file.', bad: 'Give the full path of a .json file.' }, 'The path and timer are kept with the schedule.'),
    'Schedule file': def('Saves every scheduled rule to one versioned JSON file, or loads such a file. A file with any problem is refused as a whole, so a half-loaded schedule never happens.', null, null, 'none', { kind: 'seg', options: [['export', 'Export'], ['import', 'Import']], value: 'export' }),
    'Time zone and clock changes': def('Schedules follow the wall clock of this computer. On the night the clocks go forward a missing time is skipped; when they go back a repeated hour is treated as one. The current time zone is shown here.', null, null, 'none', null, 'Read-only, nothing saved.'),
    // Toy locks
    'Toy locks': def('Every lock you have set on a setting value, a tab or a single element, with a search box. A toy lock stops accidental changes in this app; it is not a security measure, and the recovery line explains how to clear it.', null, null, 'none', { kind: 'button', label: 'Manage locks', says: 'The real list unlocks, relocks and removes locks.' }, 'Kept in this browser apart from your preferences.'),
    'Lock a setting value': def('Pins a look or language value as it is now. Settings, schedules, the settings file, the appearance editor and imports then leave it alone and say so, until you unlock it with a hold, a PIN or a password.', null, null, 'none', { kind: 'pick', options: [['theme', 'Theme'], ['lang', 'Language'], ['accent', 'Accent']], value: 'theme' }),
    'Lock a tab': def('Keeps a tab from opening until it is unlocked. The tab shows a padlock, and choosing it asks for the unlock step instead of opening it.', null, null, 'none', { kind: 'pick', options: [['run', 'Run'], ['history', 'History'], ['settings', 'Settings']], value: 'run' }),
    'Unlock duration': def('How long an unlocked item stays open before it locks itself again. You can also pick a different time each time you unlock.', 'lockUnlockMinutes', 5, '5 minutes', { kind: 'seg', options: [['5', '5 min'], ['30', '30 min'], ['0', 'Until the app closes']], value: '5' }),
    'Locked-out recovery': def('What to do if you forget a lock PIN or password: close the app and delete its local data folder shown here, or clear this site\'s data in a browser. That clears every lock at once, along with the other choices kept there.', null, null, 'none', null, 'Read-only, nothing saved.'),
  };

  // Rows whose label can be renamed at run time, found by a word in their search keys.
  const ALIASES = [['school mode', 'School mode']];

  // Where a settings row's value comes from, given the saved preferences object:
  // "Saved by you", "Built-in default: <label>", or for rows that save nothing, their note.
  const getPath = (o, p) => String(p).split('.').reduce((x, k) => (x && typeof x === 'object' && Object.prototype.hasOwnProperty.call(x, k) ? x[k] : undefined), o);
  function provenanceOf(entry, prefs) {
    if (!entry) return 'No explanation yet.';
    const keys = entry.prefKey == null ? [] : [].concat(entry.prefKey);
    if (!keys.length) return entry.note || 'Action, nothing saved';
    return keys.some((k) => getPath(prefs || {}, k) !== undefined) ? 'Saved by you' : `Built-in default: ${entry.defLabel}`;
  }

  return { INFO, SETTINGS, ALIASES, provenanceOf };
});
