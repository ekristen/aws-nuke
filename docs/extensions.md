# Desktop App Extensions

The Material AWS Nuke desktop app and web app can run **extensions**: small programs, written in any
language, that plug into the steps of a cleanup. An extension can review a dry-run plan, check a
cleanup config, summarize run results, or add an export format. Extensions are managed on the
**Extensions** screen, which lists every extension with its state, hooks, permissions, recent runs
and any manifest problem.

Extensions never delete anything and never see your credentials. The app starts an extension only
when one of its hooks runs, sends it one request, reads one answer, and stops it.

## Where extensions live

| Folder | What is in it |
| --- | --- |
| `extensions/` inside the app's data folder | Extensions you add. Shown on the Extensions screen with **Open folder**. |
| `extensions/` inside the app install (`desktop/extensions` in the source) | Built-in extensions shipped with the app. |

Each extension is one folder holding an `extension.json` manifest and its program. To add one, use
**Add from folder** on the Extensions screen (desktop app), or copy the folder into your extensions
folder and press **Reload**. On a server (the web app), copy the folder into the server's data
folder under `extensions/` and press Reload.

A folder in your extensions folder with the same `id` as a built-in extension replaces the built-in
one. Built-in extensions can be turned off but not removed; the app updates them only while you have
not replaced them with your own copy.

## Built-in extensions

| Extension | Hook | What it does |
| --- | --- | --- |
| Cost hints | `plan.review` | Flags planned deletions of resource types that usually cost the most to leave running (NAT gateways, databases, Kubernetes clusters, search domains, Redshift and more), from a table inside the extension. No network. |
| Markdown summary | `results.summary`, `export.format` | Writes a Markdown summary of run results and can save them as a Markdown report. |
| Tag checker | `config.lint` | Warns when the config has no account blocklist, no tag-based keep rules, or accounts without keep rules. |

Like every extension, they stay off until you allow their permissions.

## Hooks

| Hook | When it runs | Needs permissions | Answer |
| --- | --- | --- | --- |
| `plan.review` | **Review the plan** on the Results screen after a dry run | `read-plan` | `{ findings, notes? }` |
| `results.summary` | **Summarize** on the Results screen | `read-results` | `{ title?, text?, table? }` |
| `config.lint` | **Check the saved config** on the Config studio screen | `read-config` | `{ findings }` |
| `export.format` | **Export as ...** on the Results screen | `read-results`, `add-export` | `{ text, fileName?, mime? }` |

Every answer is shown labelled with the name and version of the extension it came from. Every
extension also has a **Test with sample data** button that runs a hook on built-in fake data.

## Permissions

| Permission | What it allows |
| --- | --- |
| `read-plan` | Receive the resources a dry run would delete: type, ID, region, state and properties. |
| `read-results` | Receive the resources of a finished run with their state, and the run counts. |
| `read-config` | Receive the cleanup config: regions, account blocklist, keep rules, presets and settings. |
| `add-export` | Offer its own export format next to the built-in exports. |
| `notify` | Show one short message in the app when it finishes. Without it, any `notify` in an answer is dropped. |

A new extension, and any extension whose **version or permissions change**, stays off until you
allow exactly what it asks for in the consent prompt. The app never calls a hook unless the
extension is on, you allowed its current version and permissions, and those permissions cover the
hook. The master switch on the Extensions screen holds every extension off at once.

### What the app enforces, and what it cannot

The app enforces:

- the data each hook receives: only what its permissions cover, gathered by the app itself;
- removal of credentials and secret-looking values before anything is sent (see below);
- a minimal environment: no AWS, Azure or Google Cloud variables, and no home folder variable;
- the time limit, the size limits and the shape of every answer.

It **cannot** enforce what the program does on its own. An extension is a program that runs as you
on your computer (or as the server's user on a server), so it could read files by itself. Only add
extensions you trust.

### Values that never reach an extension

Before a request is sent, the app removes:

- any field whose name looks like a secret: passwords, secrets, tokens, session tokens, access keys,
  credentials, private keys, cookies, launch codes and their hashes, API keys, PINs and the like;
- any value that looks like an access key ID (`AKIA...`, `ASIA...`), a secret access key, a long
  session token, a web token, a bearer token or a private key;
- user names and passwords inside addresses such as `https://user:pass@host`.

Profiles, sign-in details and the launch code are never part of any payload in the first place.
Answers show how many fields and values were removed.

## The manifest

`extension.json` is one JSON object of at most 16 KB. Unknown fields are refused.

```json
{
  "manifestVersion": 1,
  "id": "sample-region-count",
  "name": "Region count (Node sample)",
  "version": "1.0.0",
  "description": "Counts the planned deletions in each region of a dry run.",
  "author": "Your name",
  "entry": { "command": "node", "args": ["main.js"] },
  "hooks": ["plan.review"],
  "permissions": ["read-plan", "notify"],
  "timeoutMs": 5000
}
```

| Field | Required | Rules |
| --- | --- | --- |
| `manifestVersion` | yes | Must be `1`. |
| `id` | yes | 1 to 64 lower-case letters, digits, dots or hyphens. Unique. |
| `name` | yes | 1 to 60 characters. |
| `version` | yes | `major.minor.patch`, with an optional `-label`, such as `1.2.0` or `2.0.0-beta.1`. |
| `description` | yes | 1 to 400 characters. |
| `author` | no | Up to 80 characters. |
| `homepage` | no | An `https://` address. |
| `entry.command` | yes | `node`, `python3`, `python`, `py`, or a program path inside the folder such as `bin/check`. |
| `entry.args` | no | Up to 16 strings. Paths must stay inside the folder: no absolute paths, no `..`, forward slashes only. |
| `hooks` | yes | One or more of the hooks above. |
| `permissions` | yes | The permissions it needs. Each hook's permissions must be listed. |
| `exports` | with `export.format` | 1 to 5 formats: `{ "id", "label", "extension", "mime" }`, such as `{ "id": "csv-plus", "label": "CSV with notes", "extension": "csv", "mime": "text/csv" }`. |
| `timeoutMs` | no | 500 to 60000. Default 10000. |

`node` always works: the app runs it with its own built-in runtime, so users do not need to install
Node. For other languages, the program must be installed on the computer. The program runs with the
extension folder as its working folder.

## The protocol

Extensions talk to the app with **newline-delimited JSON** over standard input and standard output:
one JSON object per line, UTF-8. Anything else, such as debugging output, goes to standard error
(the app keeps the last few lines for error messages).

1. The app starts the program and writes a hello:
   `{"type":"hello","protocol":1,"app":"material-aws-nuke","appVersion":"0.1.0","extension":{"id":"...","version":"..."},"granted":["read-plan"],"limits":{"timeoutMs":5000,"answerBytes":262144}}`
2. The extension answers with its own hello: `{"type":"hello","protocol":1}`. A different protocol
   number is refused.
3. The app sends one request: `{"type":"request","id":"r1","hook":"plan.review","payload":{...}}`
4. The extension answers: `{"type":"response","id":"r1","result":{...}}`, or reports a failure with
   `{"type":"response","id":"r1","error":{"message":"what went wrong"}}`.
5. The app writes `{"type":"bye"}`, closes standard input and stops the program shortly after.

At any time before its response the extension may write log lines,
`{"type":"log","message":"..."}`; up to 50 are shown in the extension's recent runs.

### Payloads

```json
{ "kind": "dry", "cloud": "aws", "items": [{ "region": "us-east-1", "type": "EC2NATGateway", "id": "nat-0example1", "state": "would remove", "props": { "tag:env": "dev" } }] }
```

- `plan.review`: `{ kind, cloud, items }`
- `results.summary`: `{ kind, real, cloud, startedAt, finishedAt, counts, items }`
- `config.lint`: `{ cloud, config }`, where `config` holds `regions`, `blocklist`, `accounts`
  (with `presets` and `filters`), `presets`, `resourceTypes` and `settings`
- `export.format`: `{ format, kind, real, items }`, where `format` is one of your `exports` ids

When a plan is too large for the request limit, the item list is cut and the payload carries
`"truncated": { "total": 30000, "sent": 21000 }`.

### Answers

Findings, for `plan.review` and `config.lint` (at most 200):

```json
{ "level": "warn", "message": "Up to 500 characters.", "item": { "type": "...", "id": "...", "region": "..." }, "hint": "Up to 80 characters" }
```

`level` is `info`, `warn` or `error`. `item` is for `plan.review`; `config.lint` uses `"path": "blocklist"`
instead. `plan.review` may add `notes` (up to 4000 characters).

`results.summary` returns `title` (up to 120 characters), `text` (Markdown, up to 64000 characters;
links are shown as plain text) and/or `table` (`{ "columns": [...], "rows": [[...]] }`, up to 12
columns and 1000 rows).

`export.format` returns `text` (the file contents), and optionally `fileName` and `mime`.

Any answer may add `notify` (up to 200 characters) when the extension has the `notify` permission.
Fields that are not listed here are refused.

## Limits

| Limit | Value |
| --- | --- |
| Manifest size | 16 KB |
| Request size | 1 MB (long item lists are cut to fit) |
| Answer size | 256 KB; 4 MB for `export.format` |
| Time limit | 10 seconds by default, 0.5 to 60 seconds with `timeoutMs` |
| Findings per answer | 200 |
| Log lines kept | 50 per run; the last 10 runs per extension |

An extension that runs past its time limit or writes more than the answer limit is stopped at once.
Every failure is shown in plain words with the extension's name, for example
"Cost hints: It did not answer within 5.0 s, so the app stopped it."

## Samples

Two runnable samples live in the repository under
[`docs/extensions/samples`](https://github.com/Ding-Ding-Projects/material-aws-nuke/tree/main/docs/extensions/samples):

- `node-region-count`: a `plan.review` extension in plain Node that counts planned deletions per
  region and uses the `notify` permission.
- `python-region-guard`: a `config.lint` extension in Python 3 (standard library only) that warns
  about regions outside an allowed list. On Windows, change `python3` to `py` in its manifest if
  `python3` is not found.

To try one, press **Add from folder** on the Extensions screen and pick the sample folder, turn it
on, allow its permissions, and press **Test with sample data**.

You can also try a program by hand from a terminal, without the app:

```sh
printf '%s\n' '{"type":"hello","protocol":1}' \
  '{"type":"request","id":"r1","hook":"plan.review","payload":{"items":[{"region":"us-east-1","type":"EC2NATGateway","id":"nat-1"}]}}' \
  '{"type":"bye"}' | node main.js
```

### A worked example

The Node sample's whole program is a line reader and one function:

```js
const readline = require('readline');
const send = (message) => process.stdout.write(`${JSON.stringify(message)}\n`);

function review(payload) {
  const perRegion = {};
  for (const item of payload.items || []) perRegion[item.region] = (perRegion[item.region] || 0) + 1;
  return { findings: Object.entries(perRegion).map(([region, n]) => ({ level: 'info', message: `${n} planned deletions in ${region}.` })) };
}

const input = readline.createInterface({ input: process.stdin });
input.on('line', (line) => {
  const message = JSON.parse(line);
  if (message.type === 'hello') send({ type: 'hello', protocol: 1 });
  else if (message.type === 'request') send({ type: 'response', id: message.id, result: review(message.payload) });
  else if (message.type === 'bye') input.close();
});
```

After a dry run, open **Results** and press **Review the plan**. The answer appears under
"From extension: Region count (Node sample) 1.0.0".
