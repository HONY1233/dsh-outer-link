#!/usr/bin/env bash
# WSL dev loop for the DSH mobile gateway.
#
#   tools/dev.sh start|stop|restart|status|smoke
#
# Runs an isolated `mobile-dev` DSH profile on 127.0.0.1:3090. The profile
# mounts `host-plugin/` through a `link:` dependency, so source edits are live
# after a restart — no reinstall.
set -euo pipefail

REPO="${DSH_REPO:-$HOME/deepseek-harness}"
PROFILE=mobile-dev
PORT=3090
# Loopback by default. Export DSH_DEV_HOST=<LAN IPv4> to bind the LAN address
# so phones can reach the gateway and mDNS advertisement turns on.
HOST="${DSH_DEV_HOST:-127.0.0.1}"
BASE="http://${HOST}:${PORT}/api/mobile/v2"
LOG=/tmp/dsh-mobile-dev.log
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

pid_on_port() {
  ss -ltnp 2>/dev/null | awk -v p=":${PORT}" '$4 ~ p { match($0, /pid=[0-9]+/); if (RSTART) print substr($0, RSTART + 4, RLENGTH - 4) }' | head -1
}

wait_up() {
  for _ in $(seq 1 60); do
    if curl -sf --max-time 1 "${BASE}/health" >/dev/null 2>&1; then
      return 0
    fi
    sleep 1
  done
  echo "dev host did not become ready; last log lines:" >&2
  tail -20 "$LOG" >&2
  return 1
}

start() {
  if pid_on_port >/dev/null && [ -n "$(pid_on_port)" ]; then
    echo "already running on ${PORT} (pid $(pid_on_port))"
    return 0
  fi
  echo "starting ${PROFILE} on ${HOST}:${PORT}…"
  (
    cd "$REPO"
    nohup pnpm --silent dsh --profile "$PROFILE" --no-open --host "$HOST" --port "$PORT" \
      --trusted-host "${HOST}:${PORT}" >"$LOG" 2>&1 &
    disown
  )
  wait_up
  echo "ready: ${BASE}/health"
}

stop() {
  local pid
  pid="$(pid_on_port || true)"
  if [ -z "${pid:-}" ]; then
    echo "not running"
    return 0
  fi
  echo "stopping pid ${pid}…"
  kill "$pid" 2>/dev/null || true
  for _ in $(seq 1 20); do
    if [ -z "$(pid_on_port)" ]; then
      echo "stopped"
      return 0
    fi
    sleep 1
  done
  echo "graceful stop timed out; killing" >&2
  kill -9 "$pid" 2>/dev/null || true
}

status() {
  local pid
  pid="$(pid_on_port || true)"
  if [ -n "${pid:-}" ]; then
    echo "running on ${PORT} (pid ${pid})"
    curl -s --max-time 2 "${BASE}/capabilities" || true
    echo
  else
    echo "not running"
    return 1
  fi
}

smoke() {
  start >/dev/null
  echo "health:"
  curl -sf "${BASE}/health" | python3 -m json.tool
  echo "capabilities:"
  curl -sf "${BASE}/capabilities" | python3 -m json.tool
  echo "method guard:"
  code="$(curl -s -o /dev/null -w '%{http_code}' -X POST "${BASE}/health")"
  [ "$code" = "405" ] || { echo "expected 405, got ${code}" >&2; return 1; }
  echo "405 ok"
  echo "contract fixtures:"
  python3 -I "${ROOT}/contract/validate.py"
}

case "${1:-}" in
  start) start ;;
  stop) stop ;;
  restart) stop; start ;;
  status) status ;;
  smoke) smoke ;;
  *) echo "usage: $0 start|stop|restart|status|smoke" >&2; exit 2 ;;
esac
