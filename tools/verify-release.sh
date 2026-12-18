#!/usr/bin/env bash
# Verify a release APK against the documented release gate.
#
#   tools/verify-release.sh --source-url URL [options]
#
# Options:
#   --apk FILE            APK path (default android/app/build/outputs/apk/release/app-release.apk)
#   --version NAME        Expected versionName (e.g. 0.5.4)
#   --version-code N      Expected versionCode (e.g. 10)
#   --expected-abi ABI    Expected native ABI (default arm64-v8a)
#   --expect-sha256 HEX   Expected APK SHA-256
#   --source-url URL      Source URL expected inside libapp.so (required; or DSH_SOURCE_URL env)
#   --package ID          Expected applicationId (default dev.dsh.mobile)
#   --manifest FILE       Verify release manifest via scripts/release-manifest.mjs
#                         and require manifest appVersion == APK versionName
#   --json                Print a machine-readable summary
#   -h, --help            Show this help
#
# Checks: package/version/label/ABI via aapt2; APK Signature Scheme v2+v3;
# zipalign -c -P 16 4; SHA-256/length; the injected source URL string in
# the arm64 libapp.so; optional release manifest validation. Never disables
# TLS and never prints signing secrets.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
APK="$ROOT/android/app/build/outputs/apk/release/app-release.apk"
EXPECT_VERSION=""
EXPECT_CODE=""
EXPECT_ABI="arm64-v8a"
EXPECT_SHA=""
SOURCE_URL="${DSH_SOURCE_URL:-}"
EXPECT_PACKAGE="dev.dsh.mobile"
MANIFEST=""
JSON=false

usage() {
  sed -n '2,22p' "$0" | sed 's/^# \{0,1\}//'
}

while [ $# -gt 0 ]; do
  case "$1" in
    --apk) APK="${2:-}"; shift 2 ;;
    --version) EXPECT_VERSION="${2:-}"; shift 2 ;;
    --version-code)
      EXPECT_CODE="${2:-}"
      case "$EXPECT_CODE" in ''|*[!0-9]*) echo "invalid --version-code: $EXPECT_CODE" >&2; exit 2 ;; esac
      shift 2 ;;
    --expected-abi) EXPECT_ABI="${2:-}"; shift 2 ;;
    --expect-sha256) EXPECT_SHA="${2:-}"; shift 2 ;;
    --source-url) SOURCE_URL="${2:-}"; shift 2 ;;
    --package) EXPECT_PACKAGE="${2:-}"; shift 2 ;;
    --manifest) MANIFEST="${2:-}"; shift 2 ;;
    --json) JSON=true; shift ;;
    -h|--help) usage; exit 0 ;;
    *) echo "unknown option: $1" >&2; usage >&2; exit 2 ;;
  esac
done

fail() {
  echo "verify-release: $*" >&2
  exit 1
}

[ -f "$APK" ] || fail "APK not found: $APK"
[ -n "$SOURCE_URL" ] || fail "--source-url is required (do not embed a default source URL)"
[ -n "$EXPECT_ABI" ] || fail "--expected-abi is required"

ANDROID_SDK="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-}}"
[ -n "$ANDROID_SDK" ] || fail "ANDROID_HOME is required (source tools/env.sh)"
BUILD_TOOLS="$(find "$ANDROID_SDK/build-tools" -mindepth 1 -maxdepth 1 -type d 2>/dev/null | sort -V | tail -1)"
[ -n "$BUILD_TOOLS" ] || fail "no Android build-tools found under $ANDROID_SDK"
AAPT2="$BUILD_TOOLS/aapt2"
APKSIGNER="$BUILD_TOOLS/apksigner"
ZIPALIGN="$BUILD_TOOLS/zipalign"
for tool in "$AAPT2" "$APKSIGNER" "$ZIPALIGN"; do
  [ -x "$tool" ] || fail "missing build-tool: $tool"
done
command -v unzip >/dev/null 2>&1 || fail "unzip is required"
command -v strings >/dev/null 2>&1 || fail "strings is required"
command -v sha256sum >/dev/null 2>&1 || fail "sha256sum is required"

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

SIZE_BYTES="$(wc -c < "$APK" | tr -d '[:space:]')"
SHA256="$(sha256sum "$APK" | awk '{print $1}')"
if [ -n "$EXPECT_SHA" ] && [ "${SHA256,,}" != "${EXPECT_SHA,,}" ]; then
  fail "SHA-256 mismatch: expected $EXPECT_SHA, got $SHA256"
fi

"$AAPT2" dump badging "$APK" >"$TMP/badging.txt" || fail "aapt2 dump badging failed"
PACKAGE_LINE="$(grep -m1 '^package:' "$TMP/badging.txt" || true)"
[ -n "$PACKAGE_LINE" ] || fail "aapt2 did not report a package line"
PACKAGE_NAME="$(printf '%s\n' "$PACKAGE_LINE" | sed -n "s/.* name='\([^']*\)'.*/\1/p")"
VERSION_CODE="$(printf '%s\n' "$PACKAGE_LINE" | sed -n "s/.* versionCode='\([^']*\)'.*/\1/p")"
VERSION_NAME="$(printf '%s\n' "$PACKAGE_LINE" | sed -n "s/.* versionName='\([^']*\)'.*/\1/p")"
[ "$PACKAGE_NAME" = "$EXPECT_PACKAGE" ] || fail "package mismatch: expected $EXPECT_PACKAGE, got $PACKAGE_NAME"
if [ -n "$EXPECT_VERSION" ] && [ "$VERSION_NAME" != "$EXPECT_VERSION" ]; then
  fail "versionName mismatch: expected $EXPECT_VERSION, got $VERSION_NAME"
fi
if [ -n "$EXPECT_CODE" ] && [ "$VERSION_CODE" != "$EXPECT_CODE" ]; then
  fail "versionCode mismatch: expected $EXPECT_CODE, got $VERSION_CODE"
fi

MANIFEST_RELEASE_ID=""
if [ -n "$MANIFEST" ]; then
  [ -f "$MANIFEST" ] || fail "manifest not found: $MANIFEST"
  command -v node >/dev/null 2>&1 || fail "node is required for --manifest"
  node "$ROOT/scripts/release-manifest.mjs" verify-manifest --file "$MANIFEST" --apk-version "$VERSION_NAME" >"$TMP/manifest.json" || {
    cat "$TMP/manifest.json" >&2
    fail "release manifest verification failed"
  }
  MANIFEST_RELEASE_ID="$(python3 -I -c 'import json,sys; print(json.load(open(sys.argv[1], encoding="utf-8")).get("releaseId", ""))' "$TMP/manifest.json")" || fail "could not read manifest verification result"
  [ -n "$MANIFEST_RELEASE_ID" ] || fail "manifest verification result missing releaseId"
fi

LABEL="$(grep -m1 '^application-label:' "$TMP/badging.txt" | sed -n "s/^application-label:'\(.*\)'$/\1/p" || true)"
ABI_LINE="$(grep -m1 '^native-code:' "$TMP/badging.txt" || true)"
ABI="$(printf '%s\n' "$ABI_LINE" | sed -n "s/.*'\([^']*\)'.*/\1/p")"
[ "$ABI" = "$EXPECT_ABI" ] || fail "native ABI mismatch: expected $EXPECT_ABI, got '$ABI'"

SIG_OUT="$TMP/apksigner.txt"
"$APKSIGNER" verify --verbose --print-certs "$APK" >"$SIG_OUT" 2>&1 || { cat "$SIG_OUT" >&2; fail "apksigner verification failed"; }
SIG_V2="$(grep -c 'Verified using v2 scheme (APK Signature Scheme v2): true' "$SIG_OUT" || true)"
SIG_V3="$(grep -c 'Verified using v3 scheme (APK Signature Scheme v3): true' "$SIG_OUT" || true)"
[ "$SIG_V2" = "1" ] || fail "APK Signature Scheme v2 not verified"
[ "$SIG_V3" = "1" ] || fail "APK Signature Scheme v3 not verified"
SIGNER_CERT="$(sed -n 's/^Signer #1 certificate SHA-256 digest: //p' "$SIG_OUT" | head -1)"
[ -n "$SIGNER_CERT" ] || fail "could not read signer certificate SHA-256"

"$ZIPALIGN" -c -P 16 4 "$APK" >/dev/null 2>&1 || fail "zipalign -c -P 16 4 failed"

LIBAPP="$TMP/libapp.so"
unzip -p "$APK" "lib/$ABI/libapp.so" >"$LIBAPP" 2>/dev/null || fail "cannot extract lib/$ABI/libapp.so"
strings "$LIBAPP" >"$TMP/libapp.strings"
grep -Fq -- "$SOURCE_URL" "$TMP/libapp.strings" || fail "injected source URL not found in lib/$ABI/libapp.so"

if [ "$JSON" = true ]; then
  python3 -I - "$PACKAGE_NAME" "$VERSION_NAME" "$VERSION_CODE" "$LABEL" "$ABI" "$SIZE_BYTES" "$SHA256" "$SIGNER_CERT" "$EXPECT_PACKAGE" "$MANIFEST_RELEASE_ID" <<'PY'
import json, sys
package, version, code, label, abi, size, sha, cert, expect_package, manifest_release_id = sys.argv[1:]
print(json.dumps({
    "ok": True,
    "package": package,
    "versionName": version,
    "versionCode": int(code),
    "label": label,
    "abi": abi,
    "sizeBytes": int(size),
    "sha256": sha,
    "signature": {"v2": True, "v3": True, "certSha256": cert},
    "zipalign": True,
    "sourceUrlPresent": True,
    "manifest": ({"verified": True, "releaseId": manifest_release_id} if manifest_release_id else None),
}, ensure_ascii=False, indent=2))
PY
else
  echo "verify-release: PASS"
  echo "  package: $PACKAGE_NAME"
  echo "  version: $VERSION_NAME ($VERSION_CODE)"
  echo "  label: $LABEL"
  echo "  abi: $ABI"
  echo "  size: $SIZE_BYTES bytes"
  echo "  sha256: $SHA256"
  echo "  signature: v2+v3, cert sha256 $SIGNER_CERT"
  echo "  zipalign: ok"
  echo "  source url: present in lib/$ABI/libapp.so"
  if [ -n "$MANIFEST_RELEASE_ID" ]; then
    echo "  manifest: verified (releaseId $MANIFEST_RELEASE_ID)"
  fi
fi
