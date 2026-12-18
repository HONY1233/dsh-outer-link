# ADR-001：上游 fork 结构与迁移映射

> **状态**：**已采纳（M0-06，2026-12-16）**
> **日期**：2026-12-16
> **依据**：[`docs/evidence/p04-m0/baseline.md`](../evidence/p04-m0/baseline.md)、[`DeepSeek-Harness-规格增补条文.md`](../spec/DeepSeek-Harness-规格增补条文.md)、[`DeepSeek-Harness-上游架构迁移立项书.md`](../plan/DeepSeek-Harness-上游架构迁移立项书.md)
> **决策状态**：方案 B 生效（用户授权按 M0 建议推进）；本 ADR 自 M1 起改变仓库结构。

## 背景

- 用户已决定“转向上游，引入，立项”，目标为上游架构。
- M0-01 核对到上游公开仓库 `https://github.com/WNLUO/dsh-mobile-plugin`（MIT）代码基线：`upstream/main` = `v0.5.183` / `403f17170644f832137e9b0fa165e7f48d24a8db`，包名 `dsh-mobile-plugin`。2026-12-16 远端观察 main 已到 `0.5.194`/`d0221b5c…`（领先锁定基线 181 提交），是否升级按决策 1 重走 M0-01。
- 仓库外本地 `feat/mobile-v1`（`56826843…`）基于 `0.5.177` 的旧基线（`2ed433ad…`），相对当前上游主线 17 ahead / 84 behind；其 `lib/mobile-v1/` 与 20 个 v1 测试是可用参考，但不能直接作为目标基线。
- 增补条文目标能力（官方 `/api/` 统一入口、启动授信、自举、`surfaceStates`/`privilegedStates`、发布闭包等）在上游 v0.5.183 与旧参考分支均无现成实现。
- 当前独立 `host-plugin/`（`dsh-mobile-gateway`）保留为功能迁移来源与回退实现；根预留目录 `lib/`、`config/`、`scripts/`、`test/` 为空，无根 `package.json`。

## 考虑的方案

| 方案 | 描述 | 结论 |
|---|---|---|
| A. 升级旧 `feat/mobile-v1` | 把 17 个领先提交重放到 v0.5.183 并继续开发 | 暂不选：基线落后 84 提交，历史差异大；需核对冲突/上游修复是否被回退 |
| **B. 以 `v0.5.183` 建干净上游 fork，再移植 v1 模块** | 以 `403f1717` 为基线建立目标工程；按需从旧 `feat/mobile-v1` 对照移植 `lib/mobile-v1/`（逐模块评估/改写）；保留本仓库 `host-plugin/` 为旧实现参考与回退 | **建议方案**（待评审） |
| C. 继续独立插件 | 维持 0.5.6 结构 | 已由用户决策废止 |

## 决策（已采纳）

1. **代码基线**：以 `https://github.com/WNLUO/dsh-mobile-plugin` 的 `dsh-mobile-plugin@0.5.183` / `403f1717` 为 fork 基线；后续更新上游版本必须重新走 M0-01 锁定并记录 commit/tag。
2. **目录形态**：沿用上游根结构（`host.js`、`lib/`、`config/`、`docs/`、`locale/`、`packages/`、`scripts/`、`test/` 等），新增 `lib/mobile-v1/**` 与其测试；不把旧参考分支的 `android/` 直接搬入目标工程（本仓库 `android/`/`flutter_ui/` 为客户端主工程，M4 的本地 Host 引擎另按 ADR-003 接入）。
3. **包身份与共装（已定）**：
   - 目标 fork 保留上游包名 `dsh-mobile-plugin`、版本基线 `0.5.183` 与 MIT 声明；**同一台宿主不同时安装上游原包与本 fork**（同包名由 fork 替换上游原包）。
   - 本仓库独立 `host-plugin/` 的 `dsh-mobile-gateway` 标识仅保留至迁移切换前；M1 后新宿主包不沿用旧标识。
4. **移植范围**：
   - 从旧 `feat/mobile-v1` 移植参考模块（`auth/pairing/store/sessions/plugin-content/plugins/workspaces/terminals/rtc/cloudflare/discovery/ingress/panel/vendor e2ee/*`）时逐个做差异评估与许可证/安全检查，不整树照搬；先移植可在 v0.5.183 独立运行的最小闭环并补测试。
   - 旧 `host-plugin/test` + `contract/` v1 测试作为行为对照；新模块测试落在目标工程 `test/mobile-v1/`。
   - 增补条文新增能力（官方 `/api/`、统一 v1 输出、启动授信、自举、发布闭包等）在 M1–M6 新建，不从旧代码伪造。
5. **旧实现与回退**：
   - 当前仓库 `host-plugin/` 冻结新增（仅阻断性修复），保留至 M6 切换完成；
   - 旧 `feat/mobile-v1` 分支仅作为参考，不作为发布分支或回退分支；
   - M6 迁移切换完成后按 ADR-004 归档旧实现。
6. **数据与存储**：
   - 旧 `$DSH_HOME/storages/dsh-mobile-gateway/` 中的设备/身份数据不在 M1 静默迁移到新存储；
   - M2/M6 根据 ADR-002 提供显式迁移/重配对路径与回退步骤；
   - 新存储命名与双键隔离按增补条文 §3.3/§4.9.4 设计。
7. **许可证/归属**：
   - 上游 MIT 许可证与版权声明保留；新增的客户端/网关代码按仓库与 `LICENSING.md` 的既有约定处理；M1 更新 `THIRD_PARTY_NOTICES.md` 与任何新增改动说明。
8. **同步策略**：以工作树方式在仓库根导入上游 v0.5.183 受版本控制文件；不改远端/remote；后续上游同步通过可重放的导入记录与差异核对进行。

## 影响与验收

- M1-01 自本决策生效起执行；上游基线版本/许可证、包名策略、移植范围、回退路径均已定稿。
- **关闭条件**：已满足（① 基线/许可证/方案 B；② 包名与共装策略；③ 移植清单与差异评估计划；④ 旧实现/旧分支处置与回退）。

## 变更记录

| 日期 | 变更 |
|---|---|
| 2026-12-16 | 草案：基于 v0.5.183 基线与旧 `feat/mobile-v1` 差异分析，提出方案 B；待 M0 评审 |
| 2026-12-16 | 已采纳：方案 B、包名 `dsh-mobile-plugin`、工作树导入策略与旧实现回退路径定稿 |
| 2026-12-16 | 补充上游公开仓库来源 `WNLUO/dsh-mobile-plugin`；记录远端 main 已到 `0.5.194`/`d0221b5c`（相对锁定 0.5.183 领先 181 提交），基线仍锁 `403f1717`，升级需重走 M0-01 |
