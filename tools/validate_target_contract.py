#!/usr/bin/env python3
"""Validate the target P-04 contract layout (M1-08 baseline).

This script is additive: the 0.5.6 regression contract is still validated by
`contract/validate.py`. It checks that the target contract documents,
schemas, enumerations and fixtures exist and are internally consistent.
"""
from __future__ import annotations

import json
import re
import sys
from pathlib import Path

try:
    import jsonschema
except Exception as exc:  # pragma: no cover - CI installs jsonschema
    print(f"target contract validation requires jsonschema: {exc}", file=sys.stderr)
    sys.exit(2)

ROOT = Path(__file__).resolve().parents[1]
CONTRACT = ROOT / "contract"

REQUIRED_FILES = [
    "INDEX.md",
    "official/PROTOCOL.md",
    "official/rpc-envelope.schema.json",
    "official/rpc-methods.md",
    "v1/PROTOCOL.md",
    "v1/openapi.yaml",
    "v1/features.json",
    "v1/fixtures/capability-gates.json",
    "shared/capabilities.md",
    "shared/errors.json",
    "shared/redaction.json",
    "shared/gate-evidence.schema.json",
    "shared/release-manifest.schema.json",
    "shared/fixtures/release-manifest.json",
    "shared/fixtures/gate-evidence.json",
]

SURFACE_KEYS = [
    "commands", "fileReferences", "askUser", "permissionPresets", "workspaceAttach",
    "sessionTitle", "feedback", "goalsJobsTodosSkills", "runtimePanels",
    "settingsSubsurfaces", "nativeNotifications", "clipboardTheme", "privilegedSurfaces",
]

LINE_CHANNELS = ["lan", "cloudflared", "tailnet", "zeronews", "iepose-map", "iepose-mesh"]
ACCESS_LAYERS = ["basic-auth", "ip-allowlist", "geo-fence", "access-password", "source-limit"]
ERROR_CODES = ["FORBIDDEN_ORIGIN", "UNAUTHORIZED", "SCOPE_DENIED", "ACTIVATING", "STALE_CURSOR", "SANDBOX_UNAVAILABLE", "409"]
PRIVILEGED = [
    "llm.listProviders", "llm.listConfigurableProviders", "llm.discoverModels",
    "agentPreset.read", "host.pickDirectory", "host.openPath", "agentPreset.copy",
    "agentPreset.openDocument", "agentPreset.remove", "credentials.*", "settings.*",
]

errors: list[str] = []


def load_json(rel: str):
    path = CONTRACT / rel
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except Exception as exc:
        errors.append(f"{rel}: invalid JSON: {exc}")
        return None


def check_schema(rel: str):
    schema = load_json(rel)
    if schema is None:
        return None
    try:
        jsonschema.Draft202012Validator.check_schema(schema)
    except Exception as exc:
        errors.append(f"{rel}: invalid schema: {exc}")
        return None
    return schema


def validate_fixture(rel_schema: str, schema, rel_fixture: str):
    if schema is None:
        return
    value = load_json(rel_fixture)
    if value is None:
        return
    validator = jsonschema.Draft202012Validator(schema)
    for err in sorted(validator.iter_errors(value), key=lambda e: list(e.path)):
        errors.append(f"{rel_fixture}: {err.message}")


for rel in REQUIRED_FILES:
    if not (CONTRACT / rel).is_file():
        errors.append(f"missing target contract file: contract/{rel}")

envelope = check_schema("official/rpc-envelope.schema.json")
gate_schema = check_schema("shared/gate-evidence.schema.json")
manifest_schema = check_schema("shared/release-manifest.schema.json")

if envelope is not None:
    official_fixtures = sorted((CONTRACT / "official" / "fixtures").glob("*.json"))
    if len(official_fixtures) < 5:
        errors.append("official/fixtures: expected at least 5 envelope fixtures")
    for fixture in official_fixtures:
        validate_fixture("official/rpc-envelope.schema.json", envelope, f"official/fixtures/{fixture.name}")
    # Negative check: failed RpcResultT without details must be rejected.
    bad = {
        "type": "server-response", "rpcId": "r-bad",
        "result": {"ok": False, "error": {"code": "X", "message": "m"}},
    }
    if jsonschema.Draft202012Validator(envelope).is_valid(bad):
        errors.append("official envelope schema must require error.details")

if gate_schema is not None:
    validate_fixture("shared/gate-evidence.schema.json", gate_schema, "shared/fixtures/gate-evidence.json")
    bad_gate = {"caseId": "c1", "releaseId": "rel-1", "status": "maybe", "evidence": []}
    if jsonschema.Draft202012Validator(gate_schema).is_valid(bad_gate):
        errors.append("gate-evidence schema must reject unknown status")

if manifest_schema is not None:
    validate_fixture("shared/release-manifest.schema.json", manifest_schema, "shared/fixtures/release-manifest.json")
    cookie = manifest_schema.get("properties", {}).get("cookieMaxAgeDays", {})
    if cookie.get("default") != 30:
        errors.append("release manifest schema: cookieMaxAgeDays default must be 30")
    required = set(manifest_schema.get("required", []))
    for field in ("runtimeClosureHash", "cliAssetsHash", "cookieMaxAgeDays"):
        if field not in required:
            errors.append(f"release manifest schema: {field} must be required")
    bad_manifest = load_json("shared/fixtures/release-manifest.json")
    if bad_manifest:
        bad_manifest.pop("runtimeClosureHash", None)
        if jsonschema.Draft202012Validator(manifest_schema).is_valid(bad_manifest):
            errors.append("release manifest schema must require runtimeClosureHash")

errors_doc = load_json("shared/errors.json") or {}
codes = {item.get("code") for item in errors_doc.get("codes", []) if isinstance(item, dict)}
for code in ERROR_CODES:
    if code not in codes:
        errors.append(f"shared/errors.json missing code {code}")
if errors_doc.get("singleMapping") is not True:
    errors.append("shared/errors.json must declare singleMapping=true")

redaction = load_json("shared/redaction.json") or {}
if "details" not in redaction.get("dropKeys", []):
    errors.append("shared/redaction.json must drop details free text")
for key in ("cookie", "launchToken", "ticket", "authKey"):
    if key not in redaction.get("redactedKeys", []):
        errors.append(f"shared/redaction.json missing redacted key {key}")
if redaction.get("auditDiagnosticSeparation") is not True:
    errors.append("shared/redaction.json must separate audit and diagnostics")

capabilities_md = (CONTRACT / "shared" / "capabilities.md").read_text(encoding="utf-8") if (CONTRACT / "shared" / "capabilities.md").is_file() else ""
for key in SURFACE_KEYS:
    if key not in capabilities_md:
        errors.append(f"shared/capabilities.md missing surfaceStates key {key}")
for channel in LINE_CHANNELS:
    if channel not in capabilities_md:
        errors.append(f"shared/capabilities.md missing channel {channel}")
for layer in ACCESS_LAYERS:
    if layer not in capabilities_md:
        errors.append(f"shared/capabilities.md missing accessLayer {layer}")
for method in PRIVILEGED:
    if method not in capabilities_md:
        errors.append(f"shared/capabilities.md missing privileged method {method}")
v1_features = load_json("v1/features.json") or {}
feature_rows = v1_features.get("features") if isinstance(v1_features.get("features"), list) else []
feature_names = [row.get("name") for row in feature_rows if isinstance(row, dict)]
if v1_features.get("contract") != "v1" or v1_features.get("status") != "frozen":
    errors.append("v1/features.json must declare contract v1 and status frozen")
if len(feature_rows) != 28 or len(set(feature_names)) != 28 or None in feature_names:
    errors.append("v1/features.json must declare 28 unique named features")
for row in feature_rows:
    if not isinstance(row, dict):
        errors.append("v1/features.json features must be objects")
        continue
    name = row.get("name")
    status = row.get("status")
    if status not in {"active", "dynamic", "mapped", "staged"}:
        errors.append(f"v1/features.json {name}: unknown status {status!r}")
    if not isinstance(row.get("defaultEnabled"), bool):
        errors.append(f"v1/features.json {name}: defaultEnabled must be boolean")
    if row.get("defaultEnabled") and status != "active":
        errors.append(f"v1/features.json {name}: only active features may be defaultEnabled")
    if status == "dynamic" and not isinstance(row.get("condition"), str):
        errors.append(f"v1/features.json {name}: dynamic feature needs a condition")
    if status == "mapped" and not isinstance(row.get("targetFeature"), str):
        errors.append(f"v1/features.json {name}: mapped feature needs targetFeature")
    if status == "staged" and not isinstance(row.get("phase"), str):
        errors.append(f"v1/features.json {name}: staged feature needs phase")
    if status == "active" and not isinstance(row.get("endpoints"), list):
        errors.append(f"v1/features.json {name}: active feature needs endpoint mapping")
defaults = [row.get("name") for row in feature_rows if isinstance(row, dict) and row.get("defaultEnabled") is True]
if len(defaults) != 23:
    errors.append(f"v1/features.json: expected 23 defaultEnabled features, got {len(defaults)}")
by_name = {row.get("name"): row for row in feature_rows if isinstance(row, dict)}
if by_name.get("p2p", {}).get("status") != "dynamic" or by_name.get("p2p", {}).get("condition") != "rtc.enabled":
    errors.append("v1/features.json: p2p must be dynamic under rtc.enabled")
if by_name.get("sessionRepair", {}).get("status") != "mapped" or by_name.get("sessionRepair", {}).get("targetFeature") != "stream":
    errors.append("v1/features.json: sessionRepair must map to stream")
if sorted(name for name, row in by_name.items() if row.get("status") == "staged") != ["pluginGroups", "push", "queue"]:
    errors.append("v1/features.json: staged features must be pluginGroups, push, queue")

if "v1/features.json" not in capabilities_md:
    errors.append("shared/capabilities.md missing reference to v1/features.json")
for name in feature_names:
    if f"`{name}`" not in capabilities_md:
        errors.append(f"shared/capabilities.md missing feature name {name}")
v1_protocol_md = (CONTRACT / "v1" / "PROTOCOL.md").read_text(encoding="utf-8") if (CONTRACT / "v1" / "PROTOCOL.md").is_file() else ""
if "features.json" not in v1_protocol_md:
    errors.append("v1/PROTOCOL.md missing reference to features.json")



def root_openapi_feature_enum() -> list[str]:
    """Read Capabilities.features enum from the root v1 openapi without PyYAML."""
    path = CONTRACT / "openapi.yaml"
    if not path.is_file():
        return []
    lines = path.read_text(encoding="utf-8").splitlines()

    def indent(line: str) -> int:
        return len(line) - len(line.lstrip(" "))

    for i, line in enumerate(lines):
        if line.strip() != "Capabilities:" or indent(line) != 4:
            continue
        for j in range(i + 1, len(lines)):
            current = lines[j]
            if current.strip() and indent(current) <= 4:
                break
            if current.strip() != "features:" or indent(current) != 8:
                continue
            for k in range(j + 1, len(lines)):
                candidate = lines[k]
                if candidate.strip() and indent(candidate) <= 8:
                    break
                if candidate.strip() != "enum:" or indent(candidate) != 12:
                    continue
                values = []
                for item in lines[k + 1:]:
                    if item.strip() and indent(item) <= 12:
                        break
                    if item.strip().startswith("- "):
                        values.append(item.strip()[2:].strip())
                return values
    return []


openapi_features = root_openapi_feature_enum()
if feature_names and openapi_features != feature_names:
    errors.append("v1/features.json must match contract/openapi.yaml Capabilities.features enum (same names and order)")

v1_gates = load_json("v1/fixtures/capability-gates.json") or {}
if v1_gates.get("contract") != "v1" or not isinstance(v1_gates.get("gates"), list) or not v1_gates["gates"]:
    errors.append("v1/fixtures/capability-gates.json must declare contract v1 and gates")
else:
    for gate in v1_gates["gates"]:
        if not isinstance(gate, dict):
            errors.append("v1/fixtures/capability-gates.json gates must be objects")
            continue
        capability = gate.get("capability")
        if capability not in feature_names:
            errors.append(f"v1/fixtures/capability-gates.json: unknown capability {capability!r}")
        when = gate.get("whenDisabled") if isinstance(gate.get("whenDisabled"), dict) else {}
        if when.get("status") != 409 or when.get("code") != "capability-disabled":
            errors.append(f"v1/fixtures/capability-gates.json: {capability} disabled response must be 409 capability-disabled")
    if {"workspaces", "files", "connectionSummary", "rehandshake"} - {gate.get("capability") for gate in v1_gates["gates"] if isinstance(gate, dict)}:
        errors.append("v1/fixtures/capability-gates.json must cover workspaces, files, connectionSummary, rehandshake")

# Personal-information hygiene: target contract files must not contain absolute home paths.
home_pattern = re.compile(r"(/home/[A-Za-z0-9._-]+/|C:\\\\Users\\\\[^\\\\]+)")
TARGET_DIRS = [CONTRACT / "official", CONTRACT / "v1", CONTRACT / "shared"]
TARGET_FILES = [CONTRACT / "INDEX.md"]
for base in TARGET_DIRS:
    TARGET_FILES.extend(path for path in base.rglob("*") if path.is_file())
for path in TARGET_FILES:
    if path.suffix not in {".md", ".json", ".yaml", ".yml", ".py"}:
        continue
    text = path.read_text(encoding="utf-8", errors="ignore")
    if home_pattern.search(text):
        errors.append(f"{path.relative_to(ROOT)}: contains a home-directory path")

if errors:
    for item in errors:
        print(f"target contract: {item}", file=sys.stderr)
    print(f"target contract validation failed ({len(errors)} error(s))", file=sys.stderr)
    sys.exit(1)

print(
    "target contract OK: "
    f"official fixtures={len(list((CONTRACT / 'official' / 'fixtures').glob('*.json')))}, "
    f"features={len(feature_names)}, error codes={len(ERROR_CODES)}, surfaceStates={len(SURFACE_KEYS)}, privileged methods={len(PRIVILEGED)}"
)
