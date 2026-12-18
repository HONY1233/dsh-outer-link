# P-04 迁移文档与 M0 证据

> **状态**：M0 完成（总纲 v2.0 合并版，G0 条件通过）；M1–M5 完成/G1–G5 通过（M4 为本地库级 + Android 15 x86_64 模拟器范围，M5 含明确豁免）；**M6 完成/G6 条件通过（纯模拟器范围，明确豁免；用户决定 2026-12-18）**；2026-12-19 用户批准公开仓库源码地址并指示发布后已构建/核验 `0.5.6 (12)` 候选并发布 GitHub Release `v0.5.6`（纯模拟器豁免口径不变）。
> **入口**：[`DeepSeek-Harness-上游架构迁移落地计划书.md`](../plan/DeepSeek-Harness-上游架构迁移落地计划书.md) · [`DeepSeek-Harness-上游架构迁移立项书.md`](../plan/DeepSeek-Harness-上游架构迁移立项书.md) · [`DeepSeek-Harness-规格增补条文.md`](../spec/DeepSeek-Harness-规格增补条文.md)

## 当前 M0 产物

| 工作包 | 产物 | 状态 |
|---|---|---|
| M0-01 | [`docs/evidence/p04-m0/baseline.md`](../evidence/p04-m0/baseline.md) — 代码基线 `v0.5.183`/`403f1717`（MIT）；旧 `feat/mobile-v1` 参考差异；上游完整规格底稿缺失登记 | 完成（缺口登记） |
| M0-02 | [`docs/evidence/p04-m0/asset-inventory.md`](../evidence/p04-m0/asset-inventory.md) — 当前 0.5.6 资产清单与迁移映射 | 初版完成 |
| M0-03 | [`docs/migration/p04-traceability-matrix.md`](p04-traceability-matrix.md) — U/OA/ED/N、§4.5–§4.10、§5.4、F/A/J、D-01…D-80、X1–X60、G1–G10、B.1–B.9 | 完成（章节/合并状态已回填） |
| M0-06 | [`docs/migration/adr-001-upstream-fork-and-migration.md`](adr-001-upstream-fork-and-migration.md) | 已采纳 |
| M0-07 | [`docs/migration/adr-002-auth-credential-migration.md`](adr-002-auth-credential-migration.md) | 已采纳 |
| M0-08 | [`docs/migration/adr-003-local-host-edition.md`](adr-003-local-host-edition.md) | 已采纳 |
| M0-09 | [`docs/migration/adr-004-project-consolidation-and-fallback.md`](adr-004-project-consolidation-and-fallback.md) | 已采纳 |
| M0-04 | 总纲 v2.0 合并版（增补条文 + 本地代码基线）；D-01…D-80/G1–G10/B.1–B.9 | 完成（合并版；缺上游底稿已登记，未编造） |
| M0-05 | [`docs/migration/m0-05-contract-baseline-design.md`](m0-05-contract-baseline-design.md) — 契约布局、官方 `/api/` 与统一 v1 端点族、`capabilities` 字段、错误/脱敏/门禁 schema、旧 v1 回退剔除 | 完成（合并版基线；未确认枚举保留差异记录） |
| M0-10 | `tools/validate_traceability.py` + CI 追踪矩阵校验门禁 | 完成 |
| M0-11 | M1–M6 细化与 G0 退出评审 | 完成（G0 条件通过，进入 M1） |
| M1 | [`docs/evidence/p04-m1/README.md`](../evidence/p04-m1/README.md) — 上游导入、官方 RPC/诊断/错误/脱敏/Cookie、信任栅栏/能力门禁/激活窗口（已接入统一 v1 HTTP 路由与蓝绿生命周期）、目标契约目录；旧 v1 路由/回退已剔除 | 完成（G1 通过；真实上游 Host 抓包按明确豁免登记） |
| M2 | [`docs/evidence/p04-m2/README.md`](../evidence/p04-m2/README.md) — 官方 Cookie/配对/设备库/自举状态机/CLI 命令面 | 完成（G2 通过；F19/X6 远端续期 wire 明确豁免） |
| M3 | [`docs/evidence/p04-m3/README.md`](../evidence/p04-m3/README.md) — 文件/稳定性/通知推送与外部通道消费/面板本地化/诊断 | 完成（G3 通过；真机/账号项归 M6 待实测） |
| M4 | [`docs/evidence/p04-m4/README.md`](../evidence/p04-m4/README.md) — 真实 Node 24 本地引擎/能力端点/前台返回重启/Provider 库级接缝/存储与模拟器演练 | 完成（G4 通过，本地库级 + Android 15 x86_64 模拟器范围；arm64 真机/渠道/完整上游闭包/真实 SAF/双活 UI 等明确豁免） |
| M5 | [`docs/evidence/p04-m5/README.md`](../evidence/p04-m5/README.md) — 三档特权门禁/状态派生 | 完成（G5 通过，范围限定，含交互/凭据真实宿主 wire 与真机矩阵明确豁免） |
| M6 | [`docs/evidence/p04-m6/README.md`](../evidence/p04-m6/README.md) — 发布列车/`releaseId` 不可变/三方比对/回滚阈值/迁移脚本/发布 manifest CLI；[`checklists.md`](../evidence/p04-m6/checklists.md)、[`gray-matrix.md`](../evidence/p04-m6/gray-matrix.md)、[`switch-archive-plan.md`](../evidence/p04-m6/switch-archive-plan.md) | 完成/G6 条件通过（纯模拟器范围，明确豁免）：AVD `zcode_test` Android 15 x86_64 仪器测试 11 例 + 首页冷启动通过；真实设备/账号/外部通道/灰度/物理归档按明确豁免或待实际切换，不声称通过；2026-12-19 已按用户授权构建/核验候选并发布 v0.5.6 |

## 已处理决策与残余

1. **上游完整规格底稿缺失**：未编造章节；总纲 v2.0 以增补条文 + 本地代码基线合并重写，缺口在总纲头部/基线证据/矩阵登记；后续获取底稿再按矩阵 §7 复核。
2. **官方基线术语差异**：按增补条文目标术语记录（`/api/events.mux` + `/api/events.host`、`RpcReceipt`、`details` 必填）；本地参考源码 `/api/remote.mux` 等差异保留待完整底稿确认。
3. **ADR-2 认证/加密路线**：已采纳方案 C（官方 6 步验签/Cookie 为主，E2EE/Keystore 可选上层，旧 0.5.6 兼容至 M6）。
4. **ADR-3 本地 Host edition**：已采纳方案 A（Node 引擎 AAR/rootfs/伴生件 + `:bg` + Android Provider；侧载/企业渠道；M4-01 可行性门先验）。
5. **ADR-1/4 包名、fork 方式、桌面面板去留**：已采纳（根包名 `dsh-mobile-plugin` 基线 0.5.183，旧 `host-plugin/` 与面板保留至 M6，版本继续 0.5.x）。

## 校验命令

```sh
python3 tools/validate_traceability.py
python3 contract/validate.py
python3 tools/validate_target_contract.py
git diff --check
```

证据目录约定：`docs/evidence/p04-m0/` … `docs/evidence/p04-m6/`。
