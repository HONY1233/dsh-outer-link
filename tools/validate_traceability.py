#!/usr/bin/env python3
"""Validate the P-04 traceability matrix skeleton and M0 artifacts.

Run from anywhere:
    python3 tools/validate_traceability.py
"""
from __future__ import annotations

import pathlib
import re
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
MATRIX = ROOT / "docs/migration/p04-traceability-matrix.md"

REQUIRED_DOCS = [
    "docs/evidence/p04-m0/baseline.md",
    "docs/evidence/p04-m0/asset-inventory.md",
    "docs/migration/p04-traceability-matrix.md",
    "docs/migration/m0-05-contract-baseline-design.md",
    "docs/migration/adr-001-upstream-fork-and-migration.md",
    "docs/migration/adr-002-auth-credential-migration.md",
    "docs/migration/adr-003-local-host-edition.md",
    "docs/migration/adr-004-project-consolidation-and-fallback.md",
    "docs/evidence/p04-m0/README.md",
]

REQUIRED_GROUPS = [
    "U1–U3",
    "U4–U7",
    "U8–U12",
    "U13–U20",
    "U21–U27",
    "OA-01…OA-14",
    "ED-01…ED-08",
    "N-01…N-10",
    "N-11…N-22",
    "N-23…N-30",
    "§4.5",
    "§4.6",
    "§4.7",
    "§4.8",
    "§4.9",
    "§4.10",
]


def check_ids(text: str, prefix: str, numbers: range, label: str, errors: list[str]) -> None:
    found = re.findall(rf"^\|\s*({re.escape(prefix)}\d+)\s*\|", text, flags=re.M)
    expected = [f"{prefix}{n:02d}" if prefix == "D-" else f"{prefix}{n}" for n in numbers]
    counts = {key: found.count(key) for key in expected}
    missing = [key for key, count in counts.items() if count == 0]
    duplicate = [key for key, count in counts.items() if count > 1]
    unexpected = sorted(set(found) - set(expected))
    if missing:
        errors.append(f"{label}: missing {', '.join(missing)}")
    if duplicate:
        errors.append(f"{label}: duplicated {', '.join(duplicate)}")
    if unexpected:
        errors.append(f"{label}: unexpected {', '.join(unexpected)}")


def check_links(path: pathlib.Path, errors: list[str]) -> int:
    text = path.read_text(encoding="utf-8")
    links = re.findall(r"\[[^\]]*\]\(([^)]+)\)", text)
    checked = 0
    for target in links:
        clean = target.split("#", 1)[0]
        if not clean or re.match(r"^[a-z]+://", clean) or clean.startswith("mailto:"):
            continue
        checked += 1
        if not (path.parent / clean).exists():
            errors.append(f"{path.relative_to(ROOT)}: broken link {target}")
    return checked


def main() -> int:
    errors: list[str] = []
    for rel in REQUIRED_DOCS:
        if not (ROOT / rel).exists():
            errors.append(f"missing required artifact: {rel}")
    if not MATRIX.exists():
        for e in errors:
            print(e)
        print("traceability validation failed")
        return 1

    text = MATRIX.read_text(encoding="utf-8")
    check_ids(text, "D-", range(1, 81), "D items", errors)
    check_ids(text, "X", range(1, 61), "X assertions", errors)
    check_ids(text, "F", range(15, 29), "F assertions", errors)
    check_ids(text, "A", range(19, 31), "A assertions", errors)
    check_ids(text, "J", range(9, 21), "J assertions", errors)
    for n in range(1, 11):
        if f"| G{n} |" not in text:
            errors.append(f"atomic group G{n} missing")
    for n in range(1, 10):
        if f"| B.{n} |" not in text:
            errors.append(f"appendix B.{n} checklist row missing")
    for group in REQUIRED_GROUPS:
        if group not in text:
            errors.append(f"required clause group missing: {group}")

    link_count = 0
    for rel in REQUIRED_DOCS:
        p = ROOT / rel
        if p.exists() and p.suffix == ".md":
            link_count += check_links(p, errors)
    for rel in [
        "docs/README.md",
        "docs/migration/README.md",
        "docs/plan/DeepSeek-Harness-上游架构迁移落地计划书.md",
        "docs/plan/DeepSeek-Harness-上游架构迁移立项书.md",
        "docs/spec/DeepSeek-Harness-插件与APK总体规格书.md",
        "README.md",
    ]:
        p = ROOT / rel
        if p.exists():
            link_count += check_links(p, errors)

    if errors:
        for e in errors:
            print(e)
        print(f"traceability validation failed ({len(errors)} error(s))")
        return 1
    print(
        "traceability matrix OK: D-01..D-80, X1..X60, F15..F28, A19..A30, "
        f"J9..J20, G1..G10, B.1..B.9; links checked={link_count}"
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
