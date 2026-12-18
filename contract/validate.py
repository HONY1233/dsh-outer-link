#!/usr/bin/env python3
"""Validate contract fixtures against the JSON Schemas.

Run: python3 contract/validate.py
Exit code 0 means every fixture parses and satisfies its schema.
"""
from __future__ import annotations

import json
import pathlib
import sys

from jsonschema import Draft202012Validator

import check_compat

ROOT = pathlib.Path(__file__).parent
FIXTURES = ROOT / "fixtures"

# Response fixtures are logical bodies; their authoritative schemas live in
# openapi.yaml. This file checks the required top-level members so a fixture
# edit cannot silently drift from the documented contract.
RESPONSE_KEYS = {
    "sessions-list.json": {"ok", "items", "hasMore"},
    "connection.json": {"ok", "serverTime", "scope"},
    "rehandshake.json": {"ok", "serverTime", "scope", "contract"},
    "messages-page.json": {"ok", "items", "hasMore", "lastSeq"},
    "agent-presets.json": {"ok", "unavailable", "items"},
    "plugins-grouped.json": {"ok", "unavailable", "items", "groups", "revision"},
}


def load_events_validator() -> Draft202012Validator:
    schema = json.loads((ROOT / "events.schema.json").read_text(encoding="utf-8"))
    Draft202012Validator.check_schema(schema)
    return Draft202012Validator(schema)


def main() -> int:
    errors = 0
    validator = load_events_validator()

    stream = FIXTURES / "stream-p0.jsonl"
    for line_no, line in enumerate(stream.read_text(encoding="utf-8").splitlines(), 1):
        if not line.strip():
            continue
        try:
            frame = json.loads(line)
        except json.JSONDecodeError as exc:
            print(f"{stream.name}:{line_no}: invalid JSON: {exc}")
            errors += 1
            continue
        for error in validator.iter_errors(frame):
            location = "/".join(str(part) for part in error.path) or "<root>"
            print(f"{stream.name}:{line_no}: {location}: {error.message}")
            errors += 1

    for name, required in RESPONSE_KEYS.items():
        path = FIXTURES / name
        body = json.loads(path.read_text(encoding="utf-8"))
        missing = required - body.keys()
        if missing:
            print(f"{name}: missing members: {sorted(missing)}")
            errors += 1

    compat_errors, compat_summary = check_compat.collect_errors()
    for message in compat_errors:
        print(message)
    errors += len(compat_errors)

    if errors:
        print(f"{errors} contract error(s)")
        return 1
    print("contract fixtures OK")
    print(compat_summary)
    return 0


if __name__ == "__main__":
    sys.exit(main())
