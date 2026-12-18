#!/usr/bin/env bash
# Orchestrate the four v1 stability scenarios and write JSON evidence.
#
#   tools/stability_matrix.sh [options]
#
# Options:
#   --base URL             Override the host base URL from the credentials file
#   --creds FILE           Device credentials (default /tmp/dsh-mobile-pair.json)
#   --out DIR              Output directory (default /tmp/dsh-stability-<timestamp>)
#   --duration SEC         Probe/watch duration per scenario (default 20)
#   --interval MS          Watch probe interval (default 500)
#   --cases LIST           Comma list: wifi,gap,restart,sleep (default all)
#   --stream-session ID    Session used for the gap scenario
#   --wifi-cmd CMD         Command that interrupts this probe client's network
#                          (Wi-Fi/cellular switch); run on the client side
#   --gap-cmd CMD          Command that interrupts the stream / creates backlog
#   --restart-cmd CMD      Command that restarts the DSH host
#   --sleep-cmd CMD        Optional sleep/hibernate simulation command
#
# Scenarios whose prerequisites are missing are written with
# `"skipped": true, "pass": false` — never as pass. TLS verification is never
# disabled by this script.
set -uo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PROBE="${DSH_PROBE:-$ROOT/tools/stability_probe.mjs}"
CREDS="${DSH_CREDS:-/tmp/dsh-mobile-pair.json}"
BASE=""
OUT=""
DURATION=20
INTERVAL=500
CASES="wifi,gap,restart,sleep"
STREAM_SESSION=""
WIFI_CMD=""
GAP_CMD=""
RESTART_CMD=""
SLEEP_CMD=""

usage() {
  sed -n '2,24p' "$0" | sed 's/^# \{0,1\}//'
}

while [ $# -gt 0 ]; do
  case "$1" in
    --base) BASE="${2:-}"; shift 2 ;;
    --creds) CREDS="${2:-}"; shift 2 ;;
    --out) OUT="${2:-}"; shift 2 ;;
    --duration) DURATION="${2:-}"; shift 2 ;;
    --interval) INTERVAL="${2:-}"; shift 2 ;;
    --cases) CASES="${2:-}"; shift 2 ;;
    --stream-session) STREAM_SESSION="${2:-}"; shift 2 ;;
    --wifi-cmd) WIFI_CMD="${2:-}"; shift 2 ;;
    --gap-cmd) GAP_CMD="${2:-}"; shift 2 ;;
    --restart-cmd) RESTART_CMD="${2:-}"; shift 2 ;;
    --sleep-cmd) SLEEP_CMD="${2:-}"; shift 2 ;;
    -h|--help) usage; exit 0 ;;
    *) echo "unknown option: $1" >&2; usage >&2; exit 2 ;;
  esac
done

if [ -z "$OUT" ]; then
  OUT="/tmp/dsh-stability-$(date +%Y%m%d-%H%M%S)"
fi
mkdir -p "$OUT"

PROBE_ARGS=(--creds "$CREDS")
if [ -n "$BASE" ]; then PROBE_ARGS+=(--base "$BASE"); fi

# Build one scenario JSON with the documented common fields.
# usage: build_case NAME RAW_FILE SKIPPED REASON PASS_OVERRIDE MODE
build_case() {
  local name="$1" raw="$2" skipped="$3" reason="$4" pass_override="$5" mode="${6:-watch}"
  python3 - "$OUT/$name.json" "$name" "$raw" "$skipped" "$reason" "$pass_override" "$mode" <<'PY'
import json, pathlib, sys
out, name, raw_path, skipped, reason, pass_override, mode = sys.argv[1:]
data = {
    "case": name,
    "firstRetryMs": None,
    "baselineMs": None,
    "cursorStateTrace": [],
    "phaseTrace": [],
    "peerStateTrace": [],
    "duplicateEvents": 0,
    "duplicateApprovals": 0,
    "generation": None,
    "pass": False,
    "skipped": skipped == "1",
}
if reason:
    data["reason"] = reason
raw = {}
if raw_path and pathlib.Path(raw_path).exists():
    try:
        raw = json.loads(pathlib.Path(raw_path).read_text(encoding="utf-8"))
    except Exception as exc:
        data["reason"] = f"invalid probe output: {exc}"
    else:
        # Watch probes observe socket-level recovery latency; only the stream
        # probe measures the client's first reconnect retry delay.
        data["firstRetryMs"] = raw.get("firstRetryMs") if mode == "stream" else None
        if mode == "watch":
            data["recoveryMs"] = raw.get("recoveryMs")
        if raw.get("connections") is not None:
            data["connections"] = raw.get("connections")
        data["baselineMs"] = raw.get("baselineMs")
        data["cursorStateTrace"] = raw.get("cursorStateTrace") or []
        data["phaseTrace"] = raw.get("phaseTrace") or []
        data["peerStateTrace"] = raw.get("peerStateTrace") or []
        data["duplicateEvents"] = raw.get("duplicateEvents") or 0
        data["duplicateApprovals"] = raw.get("duplicateApprovals") or 0
        data["generation"] = raw.get("generation")
        if raw.get("error") and not (pass_override == "false" and reason):
            data["reason"] = raw.get("error")
        if skipped != "1":
            if mode == "stream":
                recovered = int(raw.get("connections") or 0) >= 2
                trace = data["cursorStateTrace"]
                fresh_after_reconnect = bool(trace) and isinstance(trace[-1], dict) and trace[-1].get("state") == "fresh"
                has_baseline = raw.get("baselineMs") is not None
                data["pass"] = bool(
                    raw.get("ok") is True
                    and int(data["duplicateEvents"] or 0) == 0
                    and int(data["duplicateApprovals"] or 0) == 0
                    and recovered
                    and fresh_after_reconnect
                    and has_baseline
                )
                if raw.get("ok") is True and not data["pass"] and not data.get("reason"):
                    if not recovered:
                        data["reason"] = "stream did not reconnect; outage not observed"
                    elif not fresh_after_reconnect:
                        data["reason"] = "cursor did not reach fresh after reconnect"
                    elif not has_baseline:
                        data["reason"] = "baseline latency not observed"
            else:
                recovered = raw.get("recoveryMs") is not None
                has_baseline = raw.get("baselineMs") is not None
                data["pass"] = bool(raw.get("ok") is True and recovered and has_baseline)
                if raw.get("ok") is True and not data["pass"] and not data.get("reason"):
                    if not recovered:
                        data["reason"] = "host never became unavailable; restart/outage not observed"
                    elif not has_baseline:
                        data["reason"] = "baseline latency not observed"
if pass_override == "true":
    data["pass"] = True
elif pass_override == "false":
    data["pass"] = False
if skipped == "1":
    data["pass"] = False
    data["firstRetryMs"] = None
pathlib.Path(out).write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
PY
}

has_case() {
  case ",$CASES," in
    *",$1,"*) return 0 ;;
    *) return 1 ;;
  esac
}

cleanup_bg() {
  if [ -n "${BG_PID:-}" ] && kill -0 "$BG_PID" 2>/dev/null; then
    kill "$BG_PID" 2>/dev/null || true
    wait "$BG_PID" 2>/dev/null || true
  fi
  BG_PID=""
}
trap cleanup_bg EXIT INT TERM

if [ ! -f "$CREDS" ]; then
  for c in wifi gap restart sleep; do
    if has_case "$c"; then
      build_case "$c" "" 1 "credentials file not found: $CREDS" false watch
    fi
  done
else
  # ① Wi-Fi <-> cellular / network switch: requires a command that interrupts
  #    the probe client's own connectivity. Toggling a phone's airplane mode
  #    from adb does not affect a host-side probe and is not treated as a pass.
  if has_case wifi; then
    if [ -z "$WIFI_CMD" ]; then
      build_case wifi "" 1 "requires --wifi-cmd (client-side network switch; phone airplane mode does not affect a host-side probe)" false watch
    else
      RAW="$OUT/raw_wifi.json"
      node "$PROBE" watch "${PROBE_ARGS[@]}" --duration "$DURATION" --interval "$INTERVAL" --json >"$RAW" 2>"$OUT/wifi.err" &
      BG_PID=$!
      sleep 1
      if bash -lc "$WIFI_CMD" >"$OUT/wifi-cmd.log" 2>&1; then
        wait "$BG_PID" 2>/dev/null || true
        BG_PID=""
        build_case wifi "$RAW" 0 "" "" watch
      else
        cleanup_bg
        build_case wifi "$RAW" 0 "wifi command failed; see wifi-cmd.log" false watch
      fi
    fi
  fi

  # ② Gap / rebuild: requires a session and a command that interrupts the stream.
  if has_case gap; then
    if [ -z "$STREAM_SESSION" ] || [ -z "$GAP_CMD" ]; then
      build_case gap "" 1 "requires --stream-session and --gap-cmd" false stream
    else
      RAW="$OUT/raw_gap.json"
      node "$PROBE" stream "${PROBE_ARGS[@]}" --session "$STREAM_SESSION" --duration "$DURATION" --reconnect --json >"$RAW" 2>"$OUT/gap.err" &
      BG_PID=$!
      sleep 2
      if bash -lc "$GAP_CMD" >"$OUT/gap-cmd.log" 2>&1; then
        wait "$BG_PID" 2>/dev/null || true
        BG_PID=""
        build_case gap "$RAW" 0 "" "" stream
      else
        cleanup_bg
        build_case gap "$RAW" 0 "gap command failed; see gap-cmd.log" false stream
      fi
    fi
  fi

  # ③ DSH restart / crash self-heal.
  if has_case restart; then
    if [ -z "$RESTART_CMD" ]; then
      build_case restart "" 1 "requires --restart-cmd" false watch
    else
      RAW="$OUT/raw_restart.json"
      node "$PROBE" watch "${PROBE_ARGS[@]}" --duration "$DURATION" --interval "$INTERVAL" --json >"$RAW" 2>"$OUT/restart.err" &
      BG_PID=$!
      sleep 1
      if bash -lc "$RESTART_CMD" >"$OUT/restart-cmd.log" 2>&1; then
        wait "$BG_PID" 2>/dev/null || true
        BG_PID=""
        build_case restart "$RAW" 0 "" "" watch
      else
        cleanup_bg
        build_case restart "$RAW" 0 "restart command failed; see restart-cmd.log" false watch
      fi
    fi
  fi

  # ④ Sleep/hibernate: cannot be automated by default; only an explicit
  #    simulation command gives an observed result, otherwise skipped.
  if has_case sleep; then
    if [ -z "$SLEEP_CMD" ]; then
      build_case sleep "" 1 "manual-only: host sleep/hibernate is not automated" false watch
    else
      RAW="$OUT/raw_sleep.json"
      node "$PROBE" watch "${PROBE_ARGS[@]}" --duration "$DURATION" --interval "$INTERVAL" --json >"$RAW" 2>"$OUT/sleep.err" &
      BG_PID=$!
      sleep 1
      if bash -lc "$SLEEP_CMD" >"$OUT/sleep-cmd.log" 2>&1; then
        wait "$BG_PID" 2>/dev/null || true
        BG_PID=""
        build_case sleep "$RAW" 0 "" "" watch
      else
        cleanup_bg
        build_case sleep "$RAW" 0 "sleep command failed; see sleep-cmd.log" false watch
      fi
    fi
  fi
fi

python3 - "$OUT" <<'PY'
import json, pathlib, sys
out = pathlib.Path(sys.argv[1])
cases = []
for name in ("wifi", "gap", "restart", "sleep"):
    p = out / f"{name}.json"
    if not p.exists():
        continue
    try:
        cases.append(json.loads(p.read_text(encoding="utf-8")))
    except Exception:
        pass
summary = {
    "generatedAt": __import__("datetime").datetime.now(__import__("datetime").timezone.utc).isoformat(),
    "cases": cases,
    "passed": sum(1 for c in cases if c.get("pass") is True),
    "failed": sum(1 for c in cases if not c.get("skipped") and c.get("pass") is not True),
    "skipped": sum(1 for c in cases if c.get("skipped") is True),
}
(out / "summary.json").write_text(json.dumps(summary, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
print(f"stability matrix written to {out}/summary.json (passed={summary['passed']} failed={summary['failed']} skipped={summary['skipped']})")
PY

python3 - "$OUT/summary.json" <<'PY'
import json, pathlib, sys
summary = json.loads(pathlib.Path(sys.argv[1]).read_text(encoding="utf-8"))
for case in summary["cases"]:
    state = "skipped" if case.get("skipped") else ("pass" if case.get("pass") else "fail")
    reason = f" — {case['reason']}" if case.get("reason") else ""
    print(f"  {case['case']}: {state}{reason}")
sys.exit(0)
PY
