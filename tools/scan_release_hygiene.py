#!/usr/bin/env python3
"""Release hygiene scan (M6-08).

Scans repository text files for personal home paths, TLS verification bypass
switches, and private-key material. Placeholder strings in docs/fixtures and
the policy module/test files that define the banned switches are allowlisted.

Run from anywhere:
    python3 tools/scan_release_hygiene.py
"""
from __future__ import annotations

import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
EXCLUDE_DIRS = {
    ".git", "node_modules", "build", ".gradle", ".dart_tool", ".idea",
    "dist", ".auto", ".cxx", ".android", "tools/node_modules",
}
SKIP_SUFFIXES = {".png", ".jpg", ".jpeg", ".gif", ".webp", ".pdf", ".apk", ".aar",
                 ".so", ".jar", ".class", ".zip", ".gz", ".tgz", ".woff", ".ttf",
                 ".ico", ".mp4", ".webm", ".keystore", ".jks", ".p12"}
TEXT_SUFFIXES = {".md", ".txt", ".json", ".yml", ".yaml", ".js", ".mjs", ".cjs",
                 ".ts", ".tsx", ".py", ".sh", ".kt", ".kts", ".dart", ".go",
                 ".cpp", ".h", ".xml", ".html", ".css", ".gradle", ".properties",
                 ".toml", ".service", ".conf", ".env", ".example"}

HOME_RE = re.compile(r"(?:/home/|/Users/|C:\\\\Users\\\\)([A-Za-z0-9._-]+)[/\\\\]")
PRIVATE_KEY_RE = re.compile(r"-----BEGIN [A-Z ]*PRIVATE KEY-----")
TLS_BYPASS_PATTERNS = [
    ("curl-k", re.compile(r"\bcurl\b[^\n]*?(?:^|\s)-k(?:\s|$)")),
    ("curl-insecure", re.compile(r"\bcurl\b[^\n]*?--insecure\b")),
    ("node-tls-off", re.compile(r"NODE_TLS_REJECT_UNAUTHORIZED\s*=\s*['\"]?0")),
    ("reject-unauthorized-false", re.compile(r"rejectUnauthorized\s*:\s*false")),
    ("insecure-skip-verify", re.compile(r"insecureSkipVerify\s*:\s*true")),
    ("trust-all", re.compile(r"\btrustAll\s*:\s*true")),
]
# The policy module enumerates banned switch names; tests may exercise them.
# Relay preview tools dial a local/private dev upstream with self-signed certs
# and are not part of the mobile transport or release artifact path.
BYPASS_ALLOWLIST = {
    "lib/mobile-v1/transport-safety.js",
    "tools/scan_release_hygiene.py",
    "lib/relay/preview.js",
    "lib/relay/preview-webapp.cjs",
}
PLACEHOLDER_HOME_RE = re.compile(r"^(user|me|example|x|u\d*)$")


def allowed(path: Path, rel: str) -> bool:
    if path.suffix.lower() in SKIP_SUFFIXES:
        return False
    if path.suffix.lower() not in TEXT_SUFFIXES and path.name not in {"Dockerfile", "Makefile"}:
        return False
    if any(part in EXCLUDE_DIRS for part in path.parts):
        return False
    # Build outputs and generated trees.
    if any(part in {"build", ".gradle", ".dart_tool"} for part in rel.split("/")):
        return False
    return True


def repo_files() -> list[Path]:
    try:
        out = subprocess.check_output(
            ["git", "ls-files", "--cached", "--others", "--exclude-standard"],
            cwd=ROOT, text=True, stderr=subprocess.DEVNULL,
        )
        return [ROOT / line for line in out.splitlines() if line]
    except Exception:
        return sorted(ROOT.rglob("*"))


def scan() -> tuple[list[str], int]:
    errors: list[str] = []
    checked = 0
    for path in repo_files():
        if not path.is_file():
            continue
        rel = path.relative_to(ROOT).as_posix()
        if not allowed(path, rel):
            continue
        try:
            text = path.read_text(encoding="utf-8")
        except Exception:
            continue
        checked += 1
        for lineno, line in enumerate(text.splitlines(), 1):
            for match in HOME_RE.finditer(line):
                # Test fixture for a Windows path is not a personal home path.
                if rel == "test/local-images.test.cjs" and "C:\\\\Users\\\\a.png" in line:
                    continue
                if PLACEHOLDER_HOME_RE.match(match.group(1)):
                    continue
                errors.append(f"{rel}:{lineno}: personal home path pattern")
            if PRIVATE_KEY_RE.search(line) and rel != "test/preview-pipe.test.cjs":
                errors.append(f"{rel}:{lineno}: private key material pattern")
            if rel in BYPASS_ALLOWLIST or rel.startswith("test/") or rel.startswith("docs/") or rel.endswith(".md"):
                continue
            for name, pattern in TLS_BYPASS_PATTERNS:
                if pattern.search(line):
                    errors.append(f"{rel}:{lineno}: TLS bypass pattern {name}")
    return errors, checked


def main() -> int:
    errors, checked = scan()
    if errors:
        for item in errors:
            print(f"hygiene: {item}", file=sys.stderr)
        print(f"release hygiene failed ({len(errors)} finding(s), {checked} files)", file=sys.stderr)
        return 1
    print(f"release hygiene OK: files={checked}, findings=0")
    return 0


if __name__ == "__main__":
    sys.exit(main())
