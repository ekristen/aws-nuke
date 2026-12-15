"""Sample extension for Material AWS Nuke, written in Python 3 with the standard library only.

It handles the config.lint hook: it warns when the cleanup config selects regions outside
ALLOWED. The protocol is newline-delimited JSON over standard input and output; see
docs/extensions.md. Anything that is not a protocol message goes to standard error.
On Windows, change "python3" to "py" or "python" in extension.json if python3 is not found.
"""
import json
import sys

ALLOWED = {"global", "us-east-1", "us-west-2", "eu-west-1"}


def send(message):
    sys.stdout.write(json.dumps(message) + "\n")
    sys.stdout.flush()


def lint(payload):
    config = payload.get("config") or {}
    regions = config.get("regions") or []
    findings = []
    for region in regions:
        if region not in ALLOWED:
            findings.append({
                "level": "warn",
                "message": f"Region {region} is outside the allowed list: {', '.join(sorted(ALLOWED))}.",
                "path": "regions",
                "hint": "Remove it or extend ALLOWED",
            })
    if not findings:
        findings.append({"level": "info", "message": f"All {len(regions)} selected regions are allowed."})
    return {"findings": findings}


def main():
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        try:
            message = json.loads(line)
        except ValueError:
            sys.stderr.write("Ignored a line that is not JSON.\n")
            continue
        kind = message.get("type")
        if kind == "hello":
            send({"type": "hello", "protocol": 1})
        elif kind == "request":
            try:
                send({"type": "response", "id": message["id"], "result": lint(message.get("payload") or {})})
            except Exception as error:  # report any failure as a protocol error, never as a crash
                send({"type": "response", "id": message.get("id"), "error": {"message": str(error)}})
        elif kind == "bye":
            break


if __name__ == "__main__":
    main()
