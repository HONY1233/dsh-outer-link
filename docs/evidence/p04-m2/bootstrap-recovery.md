# 自举失败分类与恢复演练记录（M2-11 本地部分）

> 范围：本地隔离目录/bootstrap 文件运行时，不含真机覆盖安装、卸载重装、并发扫码与 503 实测。  
> 约定：失败只落在封闭五分类 `ASSET_MISSING | CHECKSUM_MISMATCH | PLATFORM_MISMATCH | SUPERVISOR_FAILED | PORT_CONFLICT`，不伪造 `ready`；`bootstrapState` 0600 持久化，失败后 `retry` 递增 `attempts` 并可恢复。

## 本地演练（2026-12-18）

1. **资产校验失败 → 修复后重试**
   - 预置篡改后的 `dsh-mobile-cli`（manifest 摘要不匹配），运行 `createFileBootstrapRuntime.run()`：
     - 结果 `bootstrapState=failed`、`bootstrapFailure=CHECKSUM_MISMATCH`、`attempts=1`；
     - `loadBootstrapState()` 读取到同一失败状态，未写入伪 `ready`；
   - 恢复资产为正确字节后调用 `retry()`：
     - 结果 `bootstrapState=ready`、`attempts=2`；
     - 部署目录 0700、只读可执行文件 0500、状态文件 0600；
   - 再次 `run()` 保持 `ready` 且 `attempts` 不再增加（幂等）。
2. **端口冲突 → 释放后重试**
   - `probePort` 首次抛 `PORT_CONFLICT`：`failed/PORT_CONFLICT`、`attempts=1`；
   - 解除冲突后 `retry()`：`ready`、`attempts=2`，后续 `run()` 幂等。
3. **快照/整目录恢复失败关闭**
   - 对已部署目录做快照，再部署新版本；快照被篡改时 `restoreBootstrapAssets` 返回 `CHECKSUM_MISMATCH` 且当前目标目录保持可用版本不被破坏。

## 未执行（不记为通过）

真机/模拟器覆盖安装、卸载重装、并发扫码（同票据多端竞争）、升级换代 503 与旧实现回退联动；需 M4-07/M6-06 真机矩阵执行。
