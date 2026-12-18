# DeepSeek Harness 开发文档地图

> **更新**：2026-12-18
> **定位**：仓库项目文档的唯一导航入口。根目录 [`README.md`](../README.md) 负责项目速览、构建与测试命令；本页负责“先读什么、什么是最新口径、什么只是历史记录”。
> **上游归属**：上游插件文档仍保留在 [`docs/*.md`](extension-authoring.md)（作者/扩展/线路/远程电脑等）与 [`docs/upstream-plugin/README.md`](upstream-plugin/README.md)（上游插件项目说明）；本页不改变其内容归属。

## 1. 先看哪里（按角色）

| 你要做什么 | 首先阅读 | 再看 |
|---|---|---|
| 了解目标架构与规范 | [`docs/spec/DeepSeek-Harness-插件与APK总体规格书.md`](spec/DeepSeek-Harness-插件与APK总体规格书.md) | [`规格增补条文`](spec/DeepSeek-Harness-规格增补条文.md)、[`contract/INDEX.md`](../contract/INDEX.md) |
| 推进/验收 P-04 迁移 | [`docs/plan/DeepSeek-Harness-上游架构迁移落地计划书.md`](plan/DeepSeek-Harness-上游架构迁移落地计划书.md) | [`立项书`](plan/DeepSeek-Harness-上游架构迁移立项书.md)、[`docs/migration/README.md`](migration/README.md)、[`docs/evidence/`](evidence/p04-m1/README.md) |
| 维护/调试现行 0.5.6 实现 | [`docs/dev/DeepSeek-Harness-完整开发文档.md`](dev/DeepSeek-Harness-完整开发文档.md) | [`APK 开发文档`](dev/DeepSeek-Harness-APK开发文档.md)、[`手机端美化开发文档`](dev/DeepSeek-Harness-手机端美化开发文档.md) |
| 核对协议与夹具 | [`contract/INDEX.md`](../contract/INDEX.md) | [`contract/PROTOCOL.md`](../contract/PROTOCOL.md)、[`contract/openapi.yaml`](../contract/openapi.yaml)、[`contract/official/PROTOCOL.md`](../contract/official/PROTOCOL.md) |
| 查历史方案/为什么改过 | [`docs/archive/README.md`](archive/README.md) | 归档内各文档 |

## 2. 当前阶段基线（2026-12-18）

| 项 | 状态 |
|---|---|
| 现行实现/回退基线 | `0.5.6 (12)`：`android/` + `flutter_ui/` + 旧 `host-plugin/`（`dsh-mobile-gateway`）；迁移完成前只做阻断性修复 |
| 迁移项目 | **P-04 上游架构迁移**：M0 已完成（总纲 v2.0 合并版，G0 条件通过；上游完整规格底稿缺失已登记，未编造章节）；M1–M6 已收口/G1–G5 通过、**G6 条件通过（M6 按用户 2026-12-18 决定纯模拟器范围收口，明确豁免）**。模拟器复验：AVD `zcode_test` Android 15 x86_64 仪器测试 11 例 + 首页冷启动通过。已登记豁免/未执行：真实设备、真实上游 Host、真实 provider 账号、外部通道端到端、灰度数据、旧实现物理归档（条件已满足，待实际切换）；2026-12-19 用户批准当前公开仓库源码地址并指示发布后已构建/核验 `0.5.6 (12)` 候选并发布 GitHub Release `v0.5.6`（纯模拟器验收与豁免口径不变，不得写成真机通过）；发布记录以实际 Release 与证据为准 |
| 上游代码基线 | 锁定 `https://github.com/WNLUO/dsh-mobile-plugin` 的 `dsh-mobile-plugin@0.5.183` / `403f1717`（MIT）。2026-12-16 远端观察 `main` 已到 `0.5.194` / `d0221b5c`（领先锁定基线 181 提交）；升级需按 M0-01 重新锁定并重跑测试 |
| 根工程结构 | 根目录已是上游插件 fork 形态（`package.json` 包名 `dsh-mobile-plugin`、`lib/mobile-v1/`、`test/mobile-v1/`）；旧 `host-plugin/`、`android/`、`flutter_ui/` 保留为 0.5.6 回退与客户端工程 |
| 当前验证口径 | 以 [`docs/evidence/p04-m1/README.md`](evidence/p04-m1/README.md)、[`docs/evidence/p04-m0/README.md`](evidence/p04-m0/README.md) 与各模块 README 的最新实际执行记录为准；历史文档中的测试数字不是当前门禁 |

## 3. 文档分层

| 目录/文档 | 层级 | 说明 |
|---|---|---|
| [`docs/spec/`](spec/DeepSeek-Harness-插件与APK总体规格书.md) | **目标规格（权威）** | [总体规格书 v2.0](spec/DeepSeek-Harness-插件与APK总体规格书.md)（项目唯一总纲）、[规格增补条文](spec/DeepSeek-Harness-规格增补条文.md)（已引入的目标规格基线） |
| [`docs/plan/`](plan/DeepSeek-Harness-上游架构迁移落地计划书.md) | **活跃立项与计划（权威）** | [P-04 立项书](plan/DeepSeek-Harness-上游架构迁移立项书.md)、[P-04 落地计划书](plan/DeepSeek-Harness-上游架构迁移落地计划书.md)、[后续迭代立项书](plan/DeepSeek-Harness-后续迭代立项书.md)（W1–W11 / P-01–P-03 归口与前序记录；P-04 接管后续架构演进） |
| [`docs/dev/`](dev/DeepSeek-Harness-完整开发文档.md) | **现行实现开发手册（0.5.6 基线）** | [完整开发文档](dev/DeepSeek-Harness-完整开发文档.md)、[APK 开发文档](dev/DeepSeek-Harness-APK开发文档.md)、[手机端美化开发文档](dev/DeepSeek-Harness-手机端美化开发文档.md)。描述 0.5.6 独立插件/v1-only 现行实现与回退基线；目标架构冲突处以 `docs/spec` 与 `docs/plan` 为准 |
| [`docs/migration/`](migration/README.md) | **P-04 迁移产物** | M0 契约基线设计、ADR-001…004、[P-04 追踪矩阵](migration/p04-traceability-matrix.md)、[迁移文档索引](migration/README.md) |
| [`docs/evidence/`](evidence/p04-m1/README.md) | **执行证据** | M0 基线/资产清单/M0 门禁、M1–M6 分阶段证据与未关闭缺口（M6 含检查清单核对、真机/灰度矩阵、切换/归档清单）；历史 0.5.1 稳定性探针结果 |
| [`docs/archive/`](archive/README.md) | **历史归档（非现行）** | 0.3.0/0.4.0/0.5.0 已实施方案、旧版信息架构、薄 fork 参考、总纲落地计划书（0.5.x 历史）、总体规格对齐整理（历史拍板记录）、旧 `feat/mobile-v1` 参考文档等 |
| [`docs/*.md`](extension-authoring.md)、[`docs/upstream-plugin/README.md`](upstream-plugin/README.md) | **上游插件文档** | 上游插件 fork 随包的扩展/线路/远程电脑/更新连续性文档与上游项目 README；修改上游文档须同步上游归属与许可证约束 |
| [`contract/`](../contract/INDEX.md) | **协议事实来源** | 现行 v1 协议/OpenAPI/事件 schema（`contract/`）与 P-04 目标 v1/官方/共享契约（`contract/{official,v1,shared}`）；夹具与校验器为机器可读真源 |
| 模块 README | **模块级说明** | [`host-plugin/README.md`](../host-plugin/README.md)（0.5.6 回退宿主）、[`android/README.md`](../android/README.md)、[`flutter_ui/README.md`](../flutter_ui/README.md)；[`LICENSING.md`](../LICENSING.md)、[`THIRD_PARTY_NOTICES.md`](../THIRD_PARTY_NOTICES.md) |

## 4. 当前状态与未关闭项

- P-04 阶段门禁 **G0 条件通过，G1–G5 通过，G6 条件通过（纯模拟器范围，明确豁免）；工程门禁 G7/G8 持续执行**。已完成的是库级基线、模拟器验收与部分真实接线，未实现/未验证项在各阶段证据中逐项标为 `pending` / `skipped` / 豁免，不得写成通过。M6 当前证据见 [`docs/evidence/p04-m6/README.md`](evidence/p04-m6/README.md)，检查清单核对见 [`checklists.md`](evidence/p04-m6/checklists.md)，真机/灰度矩阵与模拟器复验记录见 [`gray-matrix.md`](evidence/p04-m6/gray-matrix.md)，切换/发布决定与清单见 [`switch-archive-plan.md`](evidence/p04-m6/switch-archive-plan.md)。
- 本机开发工具链已补齐并验证（`source tools/env.sh`）：Go（`gateway`/`android/tailnet-go`/`tailcat-host`）、Flutter（analyze 0 issue / 245 tests）、Android（单测/lint/`:app:assembleDebug`）均通过；这是 0.5.6 基线回归，不代表 P-04 客户端目标已完成。
- 上游完整规格底稿缺失是已登记缺口；目标契约中依赖上游底稿的名称/全集（如 v1 能力清单具体名称、官方约 50 方法全集）不编造，由调用方注入或保留待确认。
- 待决策：是否将上游代码基线从 `0.5.183` 升级到远端 `0.5.194`（需按 ADR-1 重走 M0-01 重锁、记录差异并重跑全量测试）。

## 5. 文档维护规则

1. **一个事实源**：目标口径以 `docs/spec/DeepSeek-Harness-插件与APK总体规格书.md` 与 `docs/spec/DeepSeek-Harness-规格增补条文.md` 为准；活跃执行以 `docs/plan/` 与 `docs/evidence/` 为准；现行实现细节以 `docs/dev/` 与模块 README/契约校验为准。专项文档与总纲冲突时改专项或降为归档。
2. **状态前置**：文档文首写明状态（`目标规格` / `活跃计划` / `现行实现` / `已实施归档` / `草稿`）与更新日期；历史方案移入 `docs/archive/` 并在 [`archive/README.md`](archive/README.md) 登记，不再留在活跃阅读路径。
3. **数字与门禁**：测试数量、门禁状态只写实际执行结果；执行记录保留命令与日期；未验证项写 `未执行/未实现/跳过`，不得预填通过。
4. **命名与链接**：项目专项文档沿用 `DeepSeek-Harness-*.md`；跨目录引用使用相对路径，新增/移动文档后执行链接校验（`python3 tools/validate_traceability.py` 及仓库 Markdown 链接检查）。
5. **合规红线**：文档/示例/夹具不含家目录用户名、个人 GitHub 账号/凭据/真实 token 或可识别设备信息（使用 `$HOME`、`/path/to/...`、`{{SECRET_*}}` 占位符）；上游 MIT 归属、客户端 AGPL-3.0-only 与第三方声明保持；不编造上游缺失章节或验证结果。
6. **同步更新**：代码、测试、契约、夹具与文档在同一提交或紧邻提交同步；版本号默认只在 `0.5.x` 递增，除非用户明确指定版本序列；对外 GitHub Release 需用户明确确认。
