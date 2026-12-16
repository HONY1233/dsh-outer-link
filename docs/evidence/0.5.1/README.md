# 0.5.1 稳定性验证证据（2026-12-16）

- **环境**：WSL 本机 `mobile-dev` DSH profile，回环地址 `http://127.0.0.1:3090`；探针使用短生命周期 CLI 设备凭据（测试后已撤销），凭据未写入本目录。
- **命令**：
  ```sh
  tools/stability_matrix.sh --creds <device-creds.json> --out <dir> \
    --duration 12 --interval 500 --stream-session <session-id> \
    --restart-cmd '<repo>/tools/dev.sh restart' \
    --gap-cmd '<repo>/tools/dev.sh restart'
  ```
- **结果摘要**（`summary.json`）：`passed=2 failed=0 skipped=2`
  - `gap`：pass；`connections=2`、`baselineMs=1`、`firstRetryMs=500`、`duplicateEvents=0`；流重建后 cursor 从 `buffered` 收敛到 `fresh`。
  - `restart`：pass；宿主重启期间观察到 `offline`，恢复后 `connected`，`recoveryMs≈4019`、`duplicateEvents=0`。
  - `wifi`：skipped（`no adb device available`，本环境无可用 adb 设备）。
  - `sleep`：skipped（`manual-only: host sleep/hibernate is not automated`）。
- **说明**：`firstRetryMs` 仅由 `stream` 模式观测客户端重连延迟；`watch` 场景使用 `recoveryMs` 表示探针观测到的恢复耗时。本证据不代表真机/公网弱网验收通过。
