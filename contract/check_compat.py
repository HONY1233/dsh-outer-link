#!/usr/bin/env python3
"""Check contract deprecation lifecycle and the compatibility matrix.

Runs as part of `contract/validate.py` and can also be invoked directly:

    python3 contract/check_compat.py
"""
from __future__ import annotations

import json
import pathlib
import re
import sys

from jsonschema import Draft202012Validator

ROOT = pathlib.Path(__file__).parent
FIXTURES = ROOT / "fixtures"
OPENAPI = ROOT / "openapi.yaml"
DEPRECATIONS = ROOT / "deprecations.json"
MATRIX = ROOT / "compat_matrix.json"
EVENTS = ROOT / "events.schema.json"
CHANGELOG = ROOT / "CHANGELOG.md"

DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
FEATURE_RE = re.compile(r"^[A-Za-z][A-Za-z0-9]*$")


def load_json(path: pathlib.Path):
    with path.open(encoding="utf-8") as handle:
        return json.load(handle)


def contract_date(openapi_text: str | None = None) -> str:
    text = openapi_text if openapi_text is not None else OPENAPI.read_text(encoding="utf-8")
    match = re.search(r"^x-contract-date:\s*[\"']?([^\"'\s]+)", text, re.MULTILINE)
    if match is None:
        raise ValueError("contract/openapi.yaml is missing x-contract-date")
    return match.group(1)


def known_features(openapi_text: str | None = None) -> set[str]:
    text = openapi_text if openapi_text is not None else OPENAPI.read_text(encoding="utf-8")
    block = re.search(
        r"^    Capabilities:\n(.*?)(?=^    [A-Za-z][A-Za-z0-9]*:\n)",
        text,
        re.MULTILINE | re.DOTALL,
    )
    if block is None:
        raise ValueError("contract/openapi.yaml has no Capabilities schema")
    features_block = re.search(
        r"^        features:\n(.*?)(?=^        \w+:)",
        block.group(1),
        re.MULTILINE | re.DOTALL,
    )
    if features_block is None:
        raise ValueError("contract/openapi.yaml Capabilities schema has no features enum")
    return set(re.findall(r"^\s*-\s+([A-Za-z0-9]+)\s*$", features_block.group(1), re.MULTILINE))


def validate_deprecations(meta: object, current: str, features: set[str] | None = None) -> list[str]:
    """Validate deprecation metadata; pure so the retention rules can be self-tested."""
    errors: list[str] = []
    if not isinstance(meta, dict):
        return ["deprecations.json: root must be an object"]
    if meta.get("schemaVersion") != 1:
        errors.append("deprecations.json: schemaVersion must be 1")
    if meta.get("contract") != current:
        errors.append(f"deprecations.json: contract must match openapi x-contract-date ({current})")

    releases = meta.get("contractReleases")
    release_dates: list[str] = []
    if not isinstance(releases, list) or len(releases) == 0:
        errors.append("deprecations.json: contractReleases must be a non-empty array")
    else:
        for index, release in enumerate(releases):
            if not isinstance(release, dict):
                errors.append(f"deprecations.json: contractReleases[{index}] must be an object")
                continue
            value = release.get("contract")
            if not isinstance(value, str) or not DATE_RE.match(value):
                errors.append(f"deprecations.json: contractReleases[{index}].contract must be YYYY-MM-DD")
                continue
            if value in release_dates:
                errors.append(f"deprecations.json: duplicate contract release {value}")
                continue
            release_dates.append(value)
        if release_dates != sorted(release_dates):
            errors.append("deprecations.json: contractReleases must be chronological")
        if release_dates and release_dates[-1] != current:
            errors.append("deprecations.json: latest contract release must equal current contract")
        if current not in release_dates:
            errors.append(f"deprecations.json: contractReleases must include current contract {current}")
        current_rows = [r for r in releases if isinstance(r, dict) and r.get("contract") == current]
        if current_rows and current_rows[0].get("status") != "current":
            errors.append("deprecations.json: current contract release must have status=current")
        for index, release in enumerate(releases):
            if isinstance(release, dict) and release.get("contract") != current and release.get("status") == "current":
                errors.append("deprecations.json: only the current release may have status=current")

    retention = meta.get("retentionCycles")
    if not isinstance(retention, int) or isinstance(retention, bool) or retention < 1:
        errors.append("deprecations.json: retentionCycles must be a positive integer")
        retention = 1

    fields = meta.get("deprecated")
    if not isinstance(fields, list):
        errors.append("deprecations.json: deprecated must be an array")
        return errors

    seen: set[str] = set()
    for index, entry in enumerate(fields):
        prefix = f"deprecations.json: deprecated[{index}]"
        if not isinstance(entry, dict):
            errors.append(f"{prefix} must be an object")
            continue
        field = entry.get("field")
        if not isinstance(field, str) or field.strip() == "":
            errors.append(f"{prefix}.field must be a non-empty string")
        elif field in seen:
            errors.append(f"{prefix}.field duplicates {field}")
        else:
            seen.add(field)

        since = entry.get("deprecatedIn")
        if not isinstance(since, str) or since not in release_dates:
            errors.append(f"{prefix}.deprecatedIn must name a contract release")
        replacement_feature = entry.get("replacementFeature")
        if not isinstance(replacement_feature, str) or not FEATURE_RE.match(replacement_feature):
            errors.append(f"{prefix}.replacementFeature must be a capability feature name")
        elif features is not None and replacement_feature not in features:
            errors.append(f"{prefix}.replacementFeature is not declared in capabilities.features: {replacement_feature}")

        removed = entry.get("removedIn")
        if removed is None:
            continue
        if not isinstance(removed, str) or removed not in release_dates:
            errors.append(f"{prefix}.removedIn must name a contract release")
            continue
        if isinstance(since, str) and since in release_dates:
            gap = release_dates.index(removed) - release_dates.index(since)
            if gap < retention + 1:
                errors.append(
                    f"{prefix}: field {field} must be retained for at least "
                    f"{retention} full release cycle(s) before removal"
                )
    return errors


def resolve_path(obj: object, dotted: str) -> tuple[bool, object]:
    current = obj
    for part in dotted.split("."):
        if not isinstance(current, dict) or part not in current:
            return False, None
        current = current[part]
    return True, current


def validate_matrix(matrix: object, current: str, features: set[str]) -> list[str]:
    errors: list[str] = []
    if not isinstance(matrix, dict):
        return ["compat_matrix.json: root must be an object"]
    if matrix.get("schemaVersion") != 1:
        errors.append("compat_matrix.json: schemaVersion must be 1")
    if matrix.get("contract") != current:
        errors.append(f"compat_matrix.json: contract must match openapi x-contract-date ({current})")
    scenarios = matrix.get("scenarios")
    if not isinstance(scenarios, list) or len(scenarios) == 0:
        errors.append("compat_matrix.json: scenarios must be a non-empty array")
        return errors

    events_schema = load_json(EVENTS)
    seen: set[str] = set()
    covered_features: set[str] = set()
    for index, scenario in enumerate(scenarios):
        prefix = f"compat_matrix.json: scenarios[{index}]"
        if not isinstance(scenario, dict):
            errors.append(f"{prefix} must be an object")
            continue
        scenario_id = scenario.get("id")
        if not isinstance(scenario_id, str) or scenario_id == "":
            errors.append(f"{prefix}.id must be a non-empty string")
            continue
        if scenario_id in seen:
            errors.append(f"{prefix}.id duplicates {scenario_id}")
        seen.add(scenario_id)

        capabilities_path = scenario.get("capabilities")
        if not isinstance(capabilities_path, str):
            errors.append(f"{prefix}.capabilities must be a relative fixture path")
        else:
            cap_file = ROOT / capabilities_path
            if not cap_file.is_file():
                errors.append(f"{prefix}.capabilities fixture not found: {capabilities_path}")
            else:
                caps = load_json(cap_file)
                if not isinstance(caps, dict):
                    errors.append(f"{capabilities_path}: must be an object")
                else:
                    for key in ("proto", "contract", "features", "limits"):
                        if key not in caps:
                            errors.append(f"{capabilities_path}: missing required key {key}")
                    if caps.get("proto") != 2:
                        errors.append(f"{capabilities_path}: proto must be 2")
                    if caps.get("contract") != current:
                        errors.append(f"{capabilities_path}: contract must be {current}")
                    cap_features = caps.get("features")
                    if not isinstance(cap_features, list) or not all(isinstance(f, str) for f in cap_features):
                        errors.append(f"{capabilities_path}: features must be an array of strings")
                    else:
                        unknown = sorted(set(cap_features) - features)
                        if unknown:
                            errors.append(f"{capabilities_path}: unknown features {unknown}")
                        for feature in scenario.get("absentFeatures", []):
                            if feature in cap_features:
                                errors.append(f"{capabilities_path}: feature {feature} must be absent")
                        for feature in scenario.get("presentFeatures", []):
                            if feature not in cap_features:
                                errors.append(f"{capabilities_path}: feature {feature} must be present")

        checks = scenario.get("checks")
        if not isinstance(checks, list) or not checks:
            errors.append(f"{prefix}.checks must be a non-empty array")
            continue
        for check_index, check in enumerate(checks):
            check_prefix = f"{prefix}.checks[{check_index}]"
            if not isinstance(check, dict):
                errors.append(f"{check_prefix} must be an object")
                continue
            fixture = check.get("fixture")
            if not isinstance(fixture, str):
                errors.append(f"{check_prefix}.fixture must be a relative fixture path")
                continue
            path = ROOT / fixture
            if not path.is_file():
                errors.append(f"{check_prefix}: fixture not found: {fixture}")
                continue
            body = load_json(path)
            if not isinstance(body, dict):
                errors.append(f"{fixture}: must be an object")
                continue
            for key in check.get("requiredKeys", []):
                if key not in body:
                    errors.append(f"{fixture}: missing required key {key}")
            for key in check.get("forbiddenKeys", []):
                if key in body:
                    errors.append(f"{fixture}: key {key} must be absent for this scenario")
            for dotted in check.get("missingOptional", []):
                present, _ = resolve_path(body, dotted)
                if present:
                    errors.append(f"{fixture}: optional field {dotted} must be absent for this scenario")
            event_def = check.get("eventDef")
            if isinstance(event_def, str):
                if event_def not in events_schema.get("$defs", {}):
                    errors.append(f"{fixture}: unknown event definition {event_def}")
                else:
                    validator = Draft202012Validator({
                        "$schema": events_schema.get("$schema"),
                        "$defs": events_schema["$defs"],
                        "$ref": f"#/$defs/{event_def}",
                    })
                    for error in validator.iter_errors(body):
                        location = "/".join(str(part) for part in error.path) or "<root>"
                        errors.append(f"{fixture}: {location}: {error.message}")
        covered_features.update(str(feature) for feature in scenario.get("absentFeatures", []))
        covered_features.update(str(feature) for feature in scenario.get("presentFeatures", []))
    missing_features = sorted(features - covered_features)
    if missing_features:
        errors.append(f"compat_matrix.json: capability features missing from scenarios: {missing_features}")
    return errors


def _self_test() -> list[str]:
    """Exercise retention boundaries so the gate cannot silently weaken."""
    base = {
        "schemaVersion": 1,
        "contract": "2026-01-01",
        "contractReleases": [
            {"contract": "2026-01-01", "status": "current"},
            {"contract": "2026-02-01", "status": "released"},
            {"contract": "2026-03-01", "status": "released"},
        ],
        "retentionCycles": 1,
        "deprecated": [],
    }
    current = "2026-03-01"
    cases = [
        ("same-cycle removal", 0, "pluginGroups", True),
        ("next-cycle removal", 1, "pluginGroups", True),
        ("after-full-cycle removal", 2, "pluginGroups", False),
        ("missing replacement feature", 2, None, True),
    ]
    failures: list[str] = []
    # Use a two-release history where current is the second release to test removal.
    meta = {
        **base,
        "contract": "2026-03-01",
        "contractReleases": [
            {"contract": "2026-01-01", "status": "released"},
            {"contract": "2026-02-01", "status": "released"},
            {"contract": "2026-03-01", "status": "current"},
        ],
    }
    for name, gap_index, replacement, expect_error in cases:
        removed = meta["contractReleases"][gap_index]["contract"]
        entry = {"field": "legacy.field", "deprecatedIn": "2026-01-01", "removedIn": removed}
        if replacement is not None:
            entry["replacementFeature"] = replacement
        errors = validate_deprecations({**meta, "deprecated": [entry]}, current, {"pluginGroups"})
        got_error = bool(errors)
        if got_error != expect_error:
            failures.append(f"deprecation self-test failed: {name} (errors={errors})")
    return failures


def collect_errors() -> tuple[list[str], str]:
    openapi_text = OPENAPI.read_text(encoding="utf-8")
    current = contract_date(openapi_text)
    features = known_features(openapi_text)
    errors: list[str] = []
    errors.extend(validate_deprecations(load_json(DEPRECATIONS), current, features))
    errors.extend(validate_matrix(load_json(MATRIX), current, features))
    errors.extend(_self_test())

    changelog = CHANGELOG.read_text(encoding="utf-8") if CHANGELOG.is_file() else ""
    if current not in changelog:
        errors.append(f"CHANGELOG.md: must mention current contract date {current}")

    deprecations = load_json(DEPRECATIONS)
    deprecated = deprecations.get("deprecated", []) if isinstance(deprecations, dict) else []
    modified = deprecations.get("contractReleases", []) if isinstance(deprecations, dict) else []
    summary = (
        f"compat matrix OK ({len(deprecated)} deprecated field(s), "
        f"{len(modified)} contract release(s), "
        f"retention={deprecations.get('retentionCycles') if isinstance(deprecations, dict) else '?'} cycle(s))"
    )
    return errors, summary


def main() -> int:
    errors, summary = collect_errors()
    if errors:
        for error in errors:
            print(error)
        print(f"{len(errors)} contract compatibility error(s)")
        return 1
    print(summary)
    return 0


if __name__ == "__main__":
    sys.exit(main())
