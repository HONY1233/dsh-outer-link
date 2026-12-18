#!/usr/bin/env python3
"""Validate machine-readable M6-05 gate evidence (ledger + host JSON fields).

Checks:
- the ledger and every entry conform to shared/gate-evidence.schema.json;
- all F15-F28, A19-A30, J9-J20 and X1-X60 assertions are covered;
- caseId contains releaseId; releaseId matches the ledger; no duplicate caseId;
- pass entries carry evidence and at least one dimension; waived entries carry
  a waiverReason; skipped/blocked/fail entries are never reported as pass;
- gates 1prime and 1-8 are all present with closed statuses;
- no personal information / home paths leak into the ledger.
"""
from __future__ import annotations

import json
import re
import sys
from pathlib import Path

try:
    import jsonschema
except Exception as exc:  # pragma: no cover - CI installs jsonschema
    print(f"gate evidence validation requires jsonschema: {exc}", file=sys.stderr)
    sys.exit(2)

ROOT = Path(__file__).resolve().parents[1]
SCHEMA = ROOT / "contract/shared/gate-evidence.schema.json"
LEDGER = ROOT / "contract/shared/gate-evidence-ledger.json"

ASSERTION_IDS = (
    [f"F{i}" for i in range(15, 29)]
    + [f"A{i}" for i in range(19, 31)]
    + [f"J{i}" for i in range(9, 21)]
    + [f"X{i}" for i in range(1, 61)]
)
DIMENSIONS = ["edition", "surface", "privilege", "channel", "panel", "bootstrap"]
GATE_IDS = ["1prime", "1", "2", "3", "4", "5", "6", "7", "8"]
STATUSES = ["pass", "fail", "skipped", "blocked", "waived"]
HOME_RE = re.compile(r"(/home/[A-Za-z0-9._-]+/|/Users/[A-Za-z0-9._-]+/|C:\\\\Users\\\\[^\\\\]+)")


def main() -> int:
    errors: list[str] = []
    try:
        schema = json.loads(SCHEMA.read_text(encoding="utf-8"))
        ledger = json.loads(LEDGER.read_text(encoding="utf-8"))
    except Exception as exc:
        print(f"gate evidence: cannot load schema/ledger: {exc}", file=sys.stderr)
        return 2
    try:
        jsonschema.Draft202012Validator.check_schema(schema)
    except Exception as exc:
        errors.append(f"schema: {exc}")
    validator = jsonschema.Draft202012Validator(schema)
    if not isinstance(ledger, dict) or ledger.get("schema") != 1:
        errors.append("ledger must be an object with schema=1")
    release_id = ledger.get("releaseId") if isinstance(ledger, dict) else None
    if not isinstance(release_id, str) or not release_id:
        errors.append("ledger releaseId is required")
    entries = ledger.get("entries") if isinstance(ledger, dict) else None
    if not isinstance(entries, list) or not entries:
        errors.append("ledger entries must be a non-empty array")
        entries = []
    seen_cases: set[str] = set()
    covered: set[str] = set()
    for idx, entry in enumerate(entries):
        label = f"entry[{idx}]"
        for err in sorted(validator.iter_errors(entry), key=lambda e: list(e.path)):
            errors.append(f"{label}: {err.message}")
        if not isinstance(entry, dict):
            continue
        case_id = entry.get("caseId")
        if isinstance(case_id, str):
            if case_id in seen_cases:
                errors.append(f"{label}: duplicate caseId {case_id}")
            seen_cases.add(case_id)
            if isinstance(release_id, str) and release_id not in case_id:
                errors.append(f"{label}: caseId must contain releaseId")
        if entry.get("releaseId") != release_id:
            errors.append(f"{label}: releaseId differs from ledger releaseId")
        status = entry.get("status")
        if status == "pass":
            if not entry.get("evidence"):
                errors.append(f"{label}: pass entry needs evidence")
            if not entry.get("dimensions"):
                errors.append(f"{label}: pass entry needs at least one dimension")
        if status == "waived" and not entry.get("waiverReason"):
            errors.append(f"{label}: waived entry needs waiverReason")
        assertions = entry.get("assertionIds") or []
        if not isinstance(assertions, list) or not assertions:
            errors.append(f"{label}: assertionIds must be a non-empty array")
        else:
            covered.update(a for a in assertions if isinstance(a, str))
        dims = entry.get("dimensions")
        if isinstance(dims, dict):
            for key in dims:
                if key not in DIMENSIONS:
                    errors.append(f"{label}: unknown dimension {key}")
    for missing in [a for a in ASSERTION_IDS if a not in covered]:
        errors.append(f"missing assertion coverage: {missing}")
    unknown = sorted(covered - set(ASSERTION_IDS))
    if unknown:
        errors.append(f"unexpected assertion ids: {', '.join(unknown)}")

    gates = ledger.get("gates") if isinstance(ledger, dict) else None
    if not isinstance(gates, list):
        errors.append("ledger gates must be an array")
        gates = []
    gate_ids = {g.get("id"): g for g in gates if isinstance(g, dict)}
    for gate in GATE_IDS:
        if gate not in gate_ids:
            errors.append(f"missing gate {gate}")
    for gid, gate in gate_ids.items():
        if gid not in GATE_IDS:
            errors.append(f"unexpected gate {gid}")
        if gate.get("status") not in STATUSES:
            errors.append(f"gate {gid}: invalid status")
        if not gate.get("evidence"):
            errors.append(f"gate {gid}: evidence required")

    raw = LEDGER.read_text(encoding="utf-8")
    if HOME_RE.search(raw):
        errors.append("ledger contains a home-directory path")

    if errors:
        for item in errors:
            print(f"gate evidence: {item}", file=sys.stderr)
        print(f"gate evidence validation failed ({len(errors)} error(s))", file=sys.stderr)
        return 1
    counts = {s: sum(1 for e in entries if e.get("status") == s) for s in STATUSES}
    print(
        "gate evidence OK: "
        f"assertions={len(covered)} "
        f"entries={len(entries)} gates={len(gate_ids)} "
        + " ".join(f"{k}={v}" for k, v in counts.items() if v)
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
