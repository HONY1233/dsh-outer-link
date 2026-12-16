#!/usr/bin/env bash
# Offline checks for tools/stability_matrix.sh using a fake probe.
#
# Verifies the no-credential skip path, strict pass criteria, and honest
# failure reasons without touching a host or printing credentials.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

printf '{"base":"http://127.0.0.1:1"}\n' >"$TMP/creds.json"
cat >"$TMP/fake_probe.mjs" <<'JS'
const cmd = process.argv[2]
const mode = process.env.FAKE_MODE ?? 'pass'
let out
if (cmd === 'stream') {
  const stale = mode === 'stale-gap'
  out = {
    mode: 'stream', ok: true, connections: 2, baselineMs: 2, firstRetryMs: 500,
    duplicateEvents: 0, duplicateApprovals: 0, generation: 'g1',
    phaseTrace: [{ atMs: 0, phase: 'connecting' }, { atMs: 1, phase: 'connected' }],
    peerStateTrace: [{ atMs: 1, peerState: 'valid' }],
    cursorStateTrace: stale
      ? [{ atMs: 1, state: 'buffered' }]
      : [{ atMs: 1, state: 'buffered' }, { atMs: 2, state: 'fresh', seq: 1 }],
  }
} else {
  out = {
    mode: 'watch', ok: true, baselineMs: 2, firstRetryMs: null,
    recoveryMs: mode === 'no-recovery' ? null : 500,
    duplicateEvents: 0, duplicateApprovals: 0, generation: null,
    phaseTrace: [{ atMs: 0, phase: 'connected' }],
    peerStateTrace: [{ atMs: 0, peerState: 'valid' }],
    cursorStateTrace: [],
  }
}
console.log(JSON.stringify(out, null, 2))
JS

# 1. Missing credentials: every requested case is skipped, never passed.
"$ROOT/tools/stability_matrix.sh" --creds "$TMP/missing.json" --out "$TMP/no-creds" \
  --cases wifi,gap,restart,sleep >/dev/null
python3 -I - "$TMP/no-creds/summary.json" <<'PY'
import json, sys
s = json.load(open(sys.argv[1], encoding='utf-8'))
assert (s['passed'], s['failed'], s['skipped']) == (0, 0, 4), s
assert all(c['skipped'] is True and c['pass'] is False and c['reason'] for c in s['cases']), s
PY

# 2. All prerequisites met: every case passes with normalized fields.
DSH_PROBE="$TMP/fake_probe.mjs" "$ROOT/tools/stability_matrix.sh" \
  --creds "$TMP/creds.json" --out "$TMP/pass" --duration 1 \
  --stream-session ses_test --wifi-cmd true --gap-cmd true --restart-cmd true --sleep-cmd true \
  >/dev/null
python3 -I - "$TMP/pass/summary.json" <<'PY'
import json, sys
s = json.load(open(sys.argv[1], encoding='utf-8'))
assert (s['passed'], s['failed'], s['skipped']) == (4, 0, 0), s
by = {c['case']: c for c in s['cases']}
assert by['gap']['firstRetryMs'] == 500 and by['gap']['connections'] == 2, by['gap']
assert by['wifi']['firstRetryMs'] is None and by['wifi']['recoveryMs'] == 500, by['wifi']
PY

# 3. Incomplete gap cursor is a failure, not a pass.
FAKE_MODE=stale-gap DSH_PROBE="$TMP/fake_probe.mjs" "$ROOT/tools/stability_matrix.sh" \
  --creds "$TMP/creds.json" --out "$TMP/stale" --duration 1 \
  --cases gap --stream-session ses_test --gap-cmd true >/dev/null
python3 -I - "$TMP/stale/gap.json" <<'PY'
import json, sys
c = json.load(open(sys.argv[1], encoding='utf-8'))
assert c['pass'] is False and c['skipped'] is False, c
assert c['reason'] == 'cursor did not reach fresh after reconnect', c
PY

# 4. Watch scenario without an observed outage is a failure with a clear reason.
FAKE_MODE=no-recovery DSH_PROBE="$TMP/fake_probe.mjs" "$ROOT/tools/stability_matrix.sh" \
  --creds "$TMP/creds.json" --out "$TMP/no-recovery" --duration 1 \
  --cases restart --restart-cmd true >/dev/null
python3 -I - "$TMP/no-recovery/restart.json" <<'PY'
import json, sys
c = json.load(open(sys.argv[1], encoding='utf-8'))
assert c['pass'] is False and c['skipped'] is False, c
assert c['reason'] == 'host never became unavailable; restart/outage not observed', c
PY

# 5. Wi-Fi and sleep stay skipped unless explicit interruption commands are given.
DSH_PROBE="$TMP/fake_probe.mjs" "$ROOT/tools/stability_matrix.sh" \
  --creds "$TMP/creds.json" --out "$TMP/skip" --cases wifi,sleep >/dev/null
python3 -I - "$TMP/skip/summary.json" <<'PY'
import json, sys
s = json.load(open(sys.argv[1], encoding='utf-8'))
assert (s['passed'], s['failed'], s['skipped']) == (0, 0, 2), s
by = {c['case']: c for c in s['cases']}
assert 'requires --wifi-cmd' in by['wifi']['reason'], by['wifi']
assert by['sleep']['reason'] == 'manual-only: host sleep/hibernate is not automated', by['sleep']
PY

echo "stability matrix fixture tests passed"
