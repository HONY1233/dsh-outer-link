# DeepSeek Harness 上游架构迁移落地计划书（P-04）

> **状态**：执行中（v1.25 · 2026-12-18，M0 完成并 G0 条件通过；M1 完成并 G1 通过（官方 53 方法基线已从 GitHub 上游快照补录；统一 v1 能力位冻结为 28 项已发布名称词表，默认 23 项 + 动态 `p2p`）；原 v2 统一并入 v1 且旧 v1 回退入口已剔除；M1 官方宿主桥接/双 WS 下行/设备与插件写重放完成；**M2 完成并 G2 通过**（宿主侧 provider 面板与线路、自举运行时/可执行 CLI、workspace targetKey/分块路由、特权 BFF、本地 Host session、0.5.6 迁移脚本、宿主 `/connect` API operator Cookie 链、Cookie 同验签续期、Android `OfficialConnect` 连接库与本地引擎 `/connect` 接线、JVM TLS 私有 CA/过期/失配模拟矩阵、宿主 DeviceStore AES-256-GCM 静态加密与迁移、模拟器本地引擎/Keystore 验收）；**M3 完成并 G3 通过**（文件/工作区传输、四层连接与单 SSE 多路复用、审批/提问与队列隔离、通知权限与真实系统双通道通知投递、六通道推送健康、外部通道消费呈现/门禁、面板 zh-CN/en 本地化、诊断包限额脱敏、预算/日志/语义边界与自动化稳定性包；模拟器 instrumentation 验证）；**M4 完成并 G4 通过**（本地库级 + Android 15 x86_64 模拟器范围；真机/渠道/完整上游 Host 闭包/真实 SAF/双活 UI 等按 G4 退出检查登记明确豁免，待 M6 真机渠道门禁与后续上游整合复验）；**M5 完成并 G5 通过（范围限定，明确豁免登记）**（P0 工作区强制/引导、P1 只读面板与 loadOlder 50 / loadThrough 200 同 fold 去重、P2 设置子页/通知/本地主题与剪贴板、surfaceStates 入口降级、特权三档 BFF/客户端只读与余额快照 `supported:false` 占位；交互/凭据真实宿主 wire、真实账号面板/通道端到端与真机/整机矩阵登记豁免至 M6/后续）；**M6 完成并 G6 条件通过（纯模拟器范围，明确豁免；用户决定 2026-12-18）**（AVD `zcode_test` Android 15 x86_64 仪器测试 11 例 + 首页冷启动通过；真实设备/账号/外部通道/灰度/物理归档按明确豁免或待实际切换，不记为已通过；**2026-12-19 用户批准当前公开仓库源码地址并指示发布**：已构建/核验 `0.5.6 (12)` 发布候选并发布 GitHub Release `v0.5.6`，不记为真机通过）；阶段退出门禁 G1/G2/G3/G4/G5 通过、G6 条件通过）
> **依据**：[`DeepSeek-Harness-上游架构迁移立项书.md`](DeepSeek-Harness-上游架构迁移立项书.md)、[`DeepSeek-Harness-规格增补条文.md`](../spec/DeepSeek-Harness-规格增补条文.md)（修订版，已引入）、[`DeepSeek-Harness-插件与APK总体规格书.md`](../spec/DeepSeek-Harness-插件与APK总体规格书.md)（v2.0 迁移目标基线）
> **当前产物**：[`docs/migration/README.md`](../migration/README.md)（M0 产物索引）、[`docs/evidence/p04-m0/README.md`](../evidence/p04-m0/README.md)（证据/门禁状态）、[`docs/migration/m0-05-contract-baseline-design.md`](../migration/m0-05-contract-baseline-design.md)（契约基线设计草案）、[`docs/migration/p04-traceability-matrix.md`](../migration/p04-traceability-matrix.md)（追踪矩阵骨架）
> **基线**：现行实现 `0.5.6 (12)`（迁移起点与回退实现）。本计划书把立项书 M0–M6 展开为可执行工作包、交付物、依赖与退出门禁；不改变“M0 通过前不改生产协议/宿主架构实现”的约束。
> **版本规则**：默认仍只在 `0.5.x` 内递增，除非用户明确指定版本序列；阶段完成时是否升版、升到多少由用户确认。

---

## 0. 执行摘要

1. **路线**：以上游架构为目标（上游插件 fork + `lib/mobile-v1/`、统一 v1 端点、官方 `/api/` 与双下行、`adopt()`/蓝绿、本地 Host edition、发布列车、外部通道/自举/特权集），以修订版《规格增补条文》为完整目标规格。
2. **关键路径**：`M0 基线重写/ADR/追踪矩阵` → `M1 上游宿主与契约基线` → `M2 安全/配对/凭据/自举` → `M3 文件/稳定性/推送`（可在 M1 后并行启动）→ `M4 本地 Host edition`（M0 ADR-3 先行）→ `M5 功能入口/特权集/APK 体验`（M1 后并行）→ `M6 发布列车/全量门禁/切换`。
3. **M0 是硬闸门**：仓库当前缺少增补条文引用的上游完整规格底稿与锁定版上游代码；未核实前不能按 §12 完成一次原子并入，不能编造缺失章节。M0 先锁定基线，再重写总纲 v2.0 并建立 ADR/追踪矩阵。
4. **现状门禁（0.5.6 基线）**：契约夹具与 P-03 双向兼容矩阵、宿主 151 测试、Flutter 209 测试/12 golden、Android 各模块单测 + lint 均通过（2026-12-16 本地验证）；迁移期间旧路径作为回退，任何阶段不得让已有验证无解释归零。
5. **当前外部依赖与已处理项**：① 上游代码基线 `v0.5.183`/`403f1717`（MIT）已锁，上游完整规格底稿缺失已登记（不编造，按总纲 v2.0 合并版推进）；② 许可证清单已登记；③ 本地 Host edition 已采纳方案 A，M4-01 可行性门先验；④ 认证迁移已采纳 ADR-2 方案 C；⑤ 旧 `host-plugin/` 与桌面面板保留至 M6。

---

## 1. 计划范围与执行原则

### 1.1 范围

- **纳入**：立项书 M0–M6 全部范围；增补条文 U1–U27、OA-01…OA-14、ED-01…ED-08、N-01…N-30、§4.5–§4.10、§5.4 十项、F15–F28、A19–A30、J9–J20、X1–X60、§12 D-01…D-80 与 G1–G10。
- **不纳入**：iOS 客户端、WebView 套壳、系统 PiP、绕过官方权限栅栏、替用户登录第三方 provider、把 provider 客户端/凭据打进 APK 或闭包、未经用户确认的对外发布。
- **旧实现定位**：`host-plugin/`、`contract/`（v1）、`android/`、`flutter_ui/` 的现有能力作为迁移来源与回退，不再按独立插件架构新增能力；迁移前只接阻断性缺陷修复。

### 1.2 执行原则

1. **规格优先**：M0 总纲 v2.0 + ADR 是后续实现唯一依据；实现发现规格缺口时先回写规格与 ADR，再改代码。
2. **原子口径**：G1–G10 十组并入动作同一次并入操作、不留部分口径中间态；迁移代码即使分批开发，也不把混合口径路径作为默认发布路径暴露。
3. **证据驱动**：每个工作包完成必须附可复现证据（测试日志、夹具、矩阵输出、设备记录）；未执行写 `skipped`，不得写成通过。
4. **回退可用**：阶段内保留 0.5.6 回退实现；M6 切换前完成升级/回退演练，数据迁移不清空用户归档。
5. **安全与卫生**：TLS 不降级、不 `curl -k`；单一脱敏 tap；无个人信息/真实凭据/密钥入库；对外 Release 单独确认。
6. **门禁制**：阶段退出评审未通过不进入依赖阶段；阶段状态与证据回填本计划书、立项书、总纲与计划书。

---

## 2. 现状基线与迁移映射

### 2.1 当前仓库资产（0.5.6，迁移来源）

| 现有资产 | 现状 | 迁移方向（目标） | 处理方式 |
|---|---|---|---|
| `host-plugin/` | 独立 `dsh-mobile-gateway` 插件；v1-only；配对/E2EE/线路/会话/终端/插件内容/面板；151 测试 | 上游插件 fork/组合包 + `lib/mobile-v1/` + 官方 `/api/` 共存；`host-plugin` 代码作为功能迁移来源 | 冻结后逐步迁出；保留至 M6 回退窗口，完成切换后归档 |
| `contract/` | v1 `PROTOCOL.md`/`openapi.yaml`/`events.schema.json`/fixtures + P-03 兼容矩阵 | 统一 v1 端点族契约 + 官方 `/api/` 语义挂接 + `releaseId` 兼容与机读 schema | 保留现有 v1 夹具做回归；M1 起扩展并拆清来源 |
| `android/` | Kotlin `app`、`core:model`、`core:net`、`core:design`、`core:tailnet`；E2EE/Keystore/tsnet/P2P/前台服务/通知/扫码 | 远程客户端升级 + 本地 Host edition 引擎/闭包/Provider + 双 edition/双键隔离 + 新认证/证书固定 | 模块逐层改造；保留现有传输能力按阶段替换/适配 |
| `flutter_ui/` | 唯一 UI 前端（Flutter）；ConnectionDock/抽屉/信息架构 v3/像素鲸鱼启动动画 | `surfaceStates`/`privilegedStates` 驱动入口、设置子页、文件传输/工作区、官方功能入口、无障碍、A19–A30 等 | 保持既有视觉资产；按规格补入口与状态降级；M5 收口 |
| `tools/` | `build-android.sh`、`dev.sh`、`pair.mjs`、`panel.mjs`、`verify-release.sh`、稳定性工具 | 自举 CLI 命令面（`status`、`pair`、`bootstrap verify` / `retry`、`revoke --device`、`doctor`）与发布列车/门禁脚本 | 继续作为基线工具；按 M2/M6 逐步替换或扩展 |
| 根 `lib/`、`config/`、`scripts/`、`test/`、`locale/`、`gateway/` | 空目录/历史网关/预留位；无根 `package.json` | 上游 fork 结构落点（M0 核对后确定） | M0 决定去留，不先搬运或删除 |
| `docs/archive/插件集成方案-v4.md` | 上游薄 fork 结构参考（0.5.177 仅旧线索） | P-04 M0 重新核对基线版本后作为参考 | 不直接照抄旧版本结论 |

### 2.2 现有门禁（迁移期间必须持续可跑或明确替换）

| 门禁 | 当前命令/入口 | 当前结果 |
|---|---|---|
| 契约夹具 + P-03 兼容矩阵 | `python3 contract/validate.py` | 通过 |
| 宿主单测 | `cd host-plugin && npm test` | 151/151 通过 |
| Flutter 静态与测试 | `cd flutter_ui && flutter analyze && flutter test` | 0 issue；209/209，12 golden |
| Android 单测 + lint | Gradle `:core:model`/`:core:net`/`:app` 测试 + `:app:lintDebug` | 通过 |
| 稳定性工具夹具 | `bash tools/test_stability_matrix.sh`、`node tools/test_panel_cli.mjs` | 通过 |
| 发布产物核验 | `tools/verify-release.sh`（版本/ABI/签名/zipalign/源码地址/SHA-256） | 本地 0.5.6 通过 |

> 每阶段结束时，旧门禁若被替换，必须在证据中给出“旧路径对照/新路径通过”的映射，禁止静默删除断言。

---

## 3. 总体路线图与依赖

| 阶段 | 核心目标 | 入口条件 | 退出交付与门禁 | 主要覆盖 |
|---|---|---|---|---|
| **M0** 基线重写与迁移设计 | 锁定上游完整基线，重写总纲 v2.0，定 ADR 与追踪矩阵 | 立项生效；本计划生效 | 总纲 v2.0；§12 并入留痕；追踪矩阵；ADR-1…4；门禁骨架；G0 | §12 D-01…D-80、G1–G10、B.1–B.9 |
| **M1** 上游宿主与契约基线 | 上游插件/`lib/mobile-v1/`、官方入口、统一 v1 输出、基础能力字段 | M0 退出 | 上游宿主可构建；`/api/` 与双下行、`RpcReceipt`/`details`；v1 能力隔离；契约/夹具；G1 初版 | OA/§5、§5.4、`adopt`/蓝绿、字段字典 |
| **M2** 安全、配对、凭据与自举 | 官方认证链、配对/二维码、设备库、外部通道发布、登录面板、自举与 CLI | M1 基线 | 6 步验签/Cookie/续期/证书固定；QR proto2；自举/CLI；面板 localOnly；F17–F22/F26–F28、X37–X60 可执行部分 | U13–U20、§3.2、§4.5–§4.10 |
| **M3** 文件、稳定性与推送 | 文件/工作区传输、四层连接/SSE 多路复用、审批/提问、推送/外部通道消费 | M1 契约基线 | v1 文件端点；分块/续传/SHA-256；连接 20 字段与回滚收敛；通知/推送降级；G3 | U1–U12、U21–U27、F15–F24、A19–A30、J9–J16 |
| **M4** 本地 Host edition | Android 内置精简 Host、Node 引擎/闭包、Provider 接缝、双 edition 隔离 | M0 ADR-3；M1/M2 核心接口 | 本地引擎可启动；显式三元组；Provider 七契约；双键切换/生命周期；G4 | ED/N-01…N-10、§6、X7–X18、X24、X36、J17–J20 |
| **M5** 功能入口、特权集与 APK 体验 | `surfaceStates`/`privilegedStates`、P0/P1/P2 入口、三档白名单、客户端收口 | M1/M2；M4 视本地入口依赖 | P0/P1/P2 可用；特权三档；设置子页/通知/剪贴板；G5 | N-11…N-30、§7、§8、A19–A30 |
| **M6** 发布列车、全量门禁与切换 | `releaseId`/manifest/闭包/倾斜窗口/整列回滚；全量 F/A/J/X；迁移切换 | M1–M5 退出 | 发布清单与三方比对；回滚演练；全量门禁证据；文档闭环；G6–G8 | §10 全部、§12.3、F/A/J/X 全量、切换与回退 |

### 3.1 依赖关系与并行边界

- **硬前置**：M0 全部工作 → M1 生产代码；M1 契约与官方接口 → M2/M3/M5；M0 ADR-3/可行性验证 → M4 规模化实现；M1–M5 完成 → M6 全量发布列车与切换。
- **可并行**：M0 内可并行梳理资产、起草 ADR、搭门禁骨架；M3 文件/稳定性可在 M1 契约冻结后与 M2 自举/面板并行；M4 可行性 POC 可在 M0 ADR-3 之后提前验证但不进入默认路径；M5 入口可在 M1 合同字段确定并 M2 认证可用后开展。
- **不可跳序**：G1–G10 原子并入一次完成；认证/凭据迁移（ADR-2）不先斩后奏；本地 edition 发布渠道风险不后置到发版前；发布列车不得在阶段未关闭前作为对外发布依据。
- **默认路径纪律**：分支/特性开关内可小步开发，但默认构建与对外产物必须保持单一可用口径（旧 0.5.6 或已验收阶段产物），不暴露半迁移的双写/双认证混合态。

### 3.2 迭代与版本节奏建议

- 阶段是**门禁单位**，不强制等同一次发版；阶段内可拆多个内部提交/构建，但只在退出评审通过后形成阶段发布候选。
- 版本号默认按 `0.5.x` 递增，具体版本位在阶段进入退出评审时由用户确认；不预设 `0.6.0` 序列。
- 每阶段结束必须同步：总纲/立项书/本计划书状态、证据索引、回退说明、遗留项（带原因与目标阶段）。

---

## 4. M0：基线重写与迁移设计（当前启动）

**目标**：把“现有仓库 + 增补条文 + 上游基线”合成可执行的单一目标基线；不修改生产协议/宿主架构代码。

| ID | 工作包 | 交付物与验收 | 依赖 | 当前状态 |
|---|---|---|---|---|
| M0-01 | 上游基线锁定 | 核对并锁定上游完整规格底稿、插件版本/tag/commit、Node/DSH 版本范围、许可证与第三方清单；记录获取来源与核对日期；不把未经核对版本当最终基线 | 外部输入/上游访问 | **完成（底稿缺口登记）**：代码基线 `upstream/main`=`403f1717` / `v0.5.183`（上游仓库 `https://github.com/WNLUO/dsh-mobile-plugin`，`dsh-mobile-plugin`，MIT）已锁；2026-12-16 远端观察 main 已到 `0.5.194`/`d0221b5c`（领先 181 提交），升级需重走 M0-01；旧 `feat/mobile-v1` 记为参考；上游完整规格底稿缺失登记于 [`baseline.md`](../evidence/p04-m0/baseline.md) 与总纲头部 |
| M0-02 | 现状资产盘点 | 逐项清点 `host-plugin/`、`contract/`、`android/`、`flutter_ui/`、`tools/`、空目录；标注路径、端点、字段、数据格式、测试；输出“保留/改造/废弃/归档”映射 | 无 | **初版完成**：[`asset-inventory.md`](../evidence/p04-m0/asset-inventory.md) |
| M0-03 | 条文追踪矩阵 | 每条 U/OA/ED/N/§4.5–§4.10/§5.4 及每个 D-01…D-80 → 总纲章节 → F/A/J/X → 门禁/测试 → 实现位置；无悬空引用 | M0-01 | **完成**：[`p04-traceability-matrix.md`](../migration/p04-traceability-matrix.md)（D-01…D-80/X1–X60/F/A/J/G/B 已展开；总纲章节与合并状态已回填） |
| M0-04 | 总纲 v2.0 重写与并入 | 按 §12.1 唯一性定位规则执行 D-01…D-80；G1–G10 同一次并入；同步 §10 门禁/判定线/断言/机读 schema、§11 排障、附录 A/B；B.1–B.9 无未解释未勾项；旧独立插件内容明确标为迁移历史 | M0-01/03 | **完成（合并版）**：[`总纲 v2.0`](../spec/DeepSeek-Harness-插件与APK总体规格书.md)；缺上游完整底稿已显式登记，未编造章节；D/G/B 回填 |
| M0-05 | 契约基线设计 | 明确统一 v1 端点族、官方 `/api/` 入口/双下行/`RpcReceipt`、`details` 必填、能力位/`features`（v1 能力清单）/字段字典与错误分类的契约文件布局；不保留旧 v1 回退契约 | M0-03/04 | **完成（合并版基线）**：[`m0-05-contract-baseline-design.md`](../migration/m0-05-contract-baseline-design.md)；未确认上游枚举保留在差异记录，不伪称完整 |
| M0-06 | ADR-1 上游 fork 与迁移映射 | 上游 fork/包名/发布命名/根目录结构（`lib/mobile-v1/` 等）；旧 `host-plugin` 代码与数据迁移映射；与上游包冲突处理；许可证归属 | M0-01/02 | **已采纳**：[`adr-001`](../migration/adr-001-upstream-fork-and-migration.md) |
| M0-07 | ADR-2 认证与凭据迁移 | 官方 6 步验签/Cookie/launch token/`authorizeIndex` 与现行 E2EE/Keystore/设备凭据兼容矩阵；旧设备迁移/重配对/回退；待用户确认的取舍 | M0-01/04 | **已采纳**：[`adr-002`](../migration/adr-002-auth-credential-migration.md) |
| M0-08 | ADR-3 本地 Host edition 可行性 | Node 引擎 AAR/rootfs/ABI/伴生件构建方案、APK 体积与签名、W^X/动态加载/Play 政策/侧载渠道、Provider 接缝与 POC 边界、到期迁移项 | M0-01/04 | **已采纳**：[`adr-003`](../migration/adr-003-local-host-edition.md) |
| M0-09 | ADR-4 项目归口与发布策略 | P-01/P-02/P-03、W 项与本计划合并关系；旧 0.5.x 回退/归档；发布列车与外部发布确认流程 | M0-04 | **已采纳**：[`adr-004`](../migration/adr-004-project-consolidation-and-fallback.md) |
| M0-10 | 门禁骨架与断言登记 | 建立 F/A/J/X 断言登记、机读 schema 校验框架、`caseId/releaseId` 约定、证据目录与 CI 挂点占位；不伪造通过结果 | M0-03 | **完成**：`tools/validate_traceability.py` + CI `contract` job 校验步骤 + [`docs/evidence/p04-m0/README.md`](../evidence/p04-m0/README.md) |
| M0-11 | M1–M6 细化与退出评审 | 产出各阶段任务清单/负责人/风险日志/回退方案；完成 G0 检查并获用户确认后进入 M1 | M0-01…10 | **完成（G0 条件通过）**：用户授权自主推进，按 ADR 默认路线进入 M1；见 [`p04-m0/README.md`](../evidence/p04-m0/README.md) §4 |

**G0 退出检查（条件通过；2026-12-16）**

- [x] 上游代码基线 `v0.5.183`/`403f1717`（MIT）与许可证已锁定可追溯；**上游完整规格底稿缺失已显式登记**，总纲 v2.0 以增补条文 + 本地代码基线合并重写（不编造章节）；按用户“全做完，最后审核，拿不准的再找我”授权进入 M1，后续取得底稿再复核。
- [x] 总纲 v2.0 合并版完成并入（[`DeepSeek-Harness-插件与APK总体规格书.md`](../spec/DeepSeek-Harness-插件与APK总体规格书.md)），D-01…D-80/G1–G10/B.1–B.9 已留痕，悬空引用校验通过。
- [x] 追踪矩阵覆盖增补条文、80 个 D 项、60 个 X 断言与 §5.4 十项挂接，总纲章节与合并状态已回填。
- [x] ADR-1…4 已采纳；默认路线与残余在 [`docs/evidence/p04-m0/README.md`](../evidence/p04-m0/README.md) §4 记录。
- [x] 现有 v1 契约/测试保留为回退，v1/官方契约对照与替换计划见 [`m0-05-contract-baseline-design.md`](../migration/m0-05-contract-baseline-design.md) 与 M1 证据。

---

## 5. M1：上游宿主与契约基线

**目标**：建立上游宿主工程骨架、官方入口与官方契约基线，并接入 统一 v1 输出与基础只读字段。**入口**：G0 通过。

| ID | 工作包 | 交付物与验收 | 主要依据 |
|---|---|---|---|
| M1-01 | 上游宿主工程化 | 按 ADR-1 建立上游 fork/组合包结构、`lib/mobile-v1/`、依赖/引擎范围与包冲突处理、许可证/第三方声明；可构建可测试 | ADR-1、OA |
| M1-02 | 官方入口与 RPC 基线 | `POST /api/` 统一分发、约 50 方法映射基线、请求/响应四象限、`RpcReceipt`、`RpcResultT`（`details` 必填）、`host.describe` 就绪、GET 下行 426；未知 method 在信封解析即 `bad-request`；unary 30s 超时与 `host.pickDirectory`/`command.execute` 例外 | OA-01…OA-14、§5.1/§5.2/§5.4、X1/X4/X6/X25 |
| M1-03 | 双下行与 BFF 边界 | `/api/events.mux`、`/api/events.host` 职责；`events.host` 仅宿主 BFF 消费，不进 APK/Dock/lines/派生；BFF SSE 自造且不伪装 `events.mux`；不新开订阅/socket | §5.1/§5.2/§5.4、X1/X21 |
| M1-04 | 统一 v1 输出与能力字段 | 唯一 `/api/mobile/v1/*` 端点族与单一 v1 能力输出（`features` 冻结为现行契约已发布 28 项封闭词表，默认 23 项 + 动态 `p2p`；机读 `contract/v1/features.json`）；`capabilities` 增补字段/错误字典/脱敏白名单骨架；`lines`/`linesRevision` 字段模型 | §9.1/§9.2/§9.3、X18/X20/X29 |
| M1-05 | `adopt()`/蓝绿与在途写 | 四门、staging/live 代际、`activationState`、`ACTIVATING 503`、`requestId` 复用、在途写分类、队列不进 pending、generation/pending 规则；不改官方边界 | §3.3–§3.5、U13–U22、F22/F23 |
| M1-06 | 信任栅栏与 ingress 基础 | 回环/绑定 IP/`trustedHosts:host:port` 精确匹配、不采信转发头/Origin、`--host 0.0.0.0` 仍不支持、TLS 不自动放行 trustedHosts、basePath/cookie Path 规则；ingress door → lan-proxy 旁路 → 蓝绿分发表 → handler → sessionController 骨架 | §5.2、OA/§3.2、X32/X25 |
| M1-07 | 现有能力迁移 | 将 0.5.6 会话/插件内容/插件开关/终端/Git/统计/模型目录等映射到新宿主接口；建立兼容对照测试；旧插件进入冻结维护 | 现状基线、OA-07 |
| M1-08 | 契约/夹具/CI 升级 | 统一 v1/官方夹具与 schema；旧 v1 路由与回退契约剔除；废弃字段生命周期升级为 ≥2 个 `releaseId` 规则（先登记机制）；CI 门禁占位接入 | P-03、§5 |
| M1-09 | M1 验证包 | X1/X4/X5/X6/X25 等首轮可执行结果（X5 按追踪矩阵归属 M3，M1 记录 deferred、不冒称通过）；宿主单测；契约校验；证据归档 | §10 |

**G1 退出检查**

- [x] 上游宿主骨架可构建，官方 `/api/` + 双下行 + `RpcReceipt`/`details` 有自动化测试。
- [x] 统一 v1 能力门禁与端点拒绝（关闭时 409/拒端点）；BFF SSE 不伪装；`events.host` 不进 APK。
- [x] `adopt()`/蓝绿/在途写测试通过；信任栅栏零放宽。
- [x] 统一 v1 契约、夹具、兼容矩阵与 CI 接入通过；旧 v1 回退已剔除并验证不可达。
- [x] 现有功能迁移清单逐项有归属（已迁移/按阶段迁移/明确废弃）。

**G1 判定（2026-12-18，通过）**：宿主侧 5 项均有自动化/文档证据（`official*`、`features`、`route-feature-gate`、`events-host-boundary`、`adopt-registry`、`handler-write-replay`、`legacy-migration`、`m1-full-chain`、契约/CI 校验与 [`legacy-migration-matrix.md`](../evidence/p04-m1/legacy-migration-matrix.md)）；官方 `/api/` 53 方法全集已从 GitHub 上游 `deepseek-ai/deepseek-harness` 历史快照 `a2981207…` 补录并接入解析校验（`official-rpc-map.js`/`contract/official/rpc-methods.md`）；统一 v1 能力位已冻结为现行契约已发布的 28 项封闭词表（`contract/v1/features.json`/`lib/mobile-v1/features.js`：默认 23 项、`p2p` 动态派生、`sessionRepair` 映射 `stream`、`queue`/`push`/`pluginGroups` 分阶段），不再作为条件项。

**M1 实施进展（2026-12-16，v1.7 更新）**：已导入上游 v0.5.183 文件树与旧 `lib/mobile-v1` 参考模块并挂接 `mountMobileV1`；`lib/relay/lan-proxy.js` 补 v1 HTTP/WS 旁路；旧上游 `mobile-api` 路由已从装配层剔除（不再挂载/回退）；依赖/锁文件/CI `upstream-host` job 同步。新增库级基线：`official.js`（四象限信封、`details` 必填、30s 超时例外、GET 下行 426）、`diagnostics.js`（13 键 `surfaceStates`/三档 `privilegedStates`/线路元数据/只读诊断枚举并接入 capabilities）、`capability-gates.js`（端点能力门禁 409 `capability-disabled`）、`error-model.js`、`redaction.js`、`release-manifest.js`、`bootstrap-assets.js`、`auth/official-cookie.js`、`trust-fence.js`、`activation-gate.js`（共享门禁接入路由与蓝绿生命周期）；目标契约目录 `contract/{INDEX.md,official,v1,shared}` 与 `tools/validate_target_contract.py`（接入 CI `contract` job）。`npm run test:v1` 270 pass / 0 fail；旧 `host-plugin` 151 pass / 0 fail；target contract 校验通过。信任栅栏、能力门禁与激活窗口已真实接入统一 v1 HTTP 路由（代理 `webServer.register`）与本地面板；续四补齐 `official-host.js` 官方 `/api/` 桥接与双 WS 下行、`GET /` Cookie 兑换、设备/插件 handler 级 `requestId` 重放、workspace targetKey/文件分块路由、provider 面板/线路、bootstrap 运行时/CLI、privileged BFF、本地 Host session 与迁移脚本（均有 `test/mobile-v1/` 用例）；续六将 sessions/workspaces/terminals 主要写 handler 接入 `requestId` 成功结果一次重放（失败不缓存），`npm run test:v1` **288 pass / 0 fail**。**M1 收口（2026-12-18 续三十四）**：新增 `test/mobile-v1/m1-full-chain.test.js` 覆盖 ingress→RTC upgrade（未授权 401/设备凭据）→DataChannel 帧隧道→统一 v1 `capabilities` 全链；新增 [`legacy-migration-matrix.md`](../evidence/p04-m1/legacy-migration-matrix.md) 对旧 `mobile-api.js` 224 条路径逐项归属（68 已迁移/150 按阶段/6 明确废弃），`legacy-migration.test.js` 验证旧专属路径在统一 v1 挂载后运行时 404 不可达；`events-host-boundary.test.js` 验证 `events.host`/`events.mux` 不进入 APK/Flutter 源码；`npm run test:v1` **383 pass / 0 fail**。M1 本地可验收范围完成，详见 [`docs/evidence/p04-m1/README.md`](../evidence/p04-m1/README.md)。**能力位决议（2026-12-18，v1.15）**：统一 v1 能力位冻结为 `contract/openapi.yaml` 已发布的 28 项名称（`contract/v1/features.json`、`lib/mobile-v1/features.js`），不新增第二套能力位；默认启用 23 项，`p2p` 仅在 `rtc.enabled` 时动态追加，`sessionRepair` 映射 `stream`，`queue`/`push`/`pluginGroups` 分阶段保留；配置拒绝词表外名称；新增 `GET /connection`、`POST /connection/rehandshake` 真实路由与门禁映射（`details.missing`）；`npm run test:v1` **389 pass / 0 fail**；M1 完成、G1 通过，G2–G6 仍未关闭。

---

## 6. M2：安全、配对、凭据与自举

**目标**：完成官方认证链、配对生命周期、设备库、外部通道宿主发布、登录接口面板与安装后自举。**入口**：G1 通过；ADR-2 已定。

| ID | 工作包 | 交付物与验收 | 主要依据 |
|---|---|---|---|
| M2-01 | 官方认证链与凭据续期 | 每进程 launch token、`authorizeIndex` 仅 `GET /` 单跳换 authority 绑定签名 Cookie、303 干净路径；Cookie 属性/Path/host-only/30 天；6 步验签；`peerState` `valid/expiring/revoked/unknown`；续期不清 pending；401 分层；审计 | U13–U20、§3.2、§5.2、§6.2、F17–F19、F26、X13/X14 |
| M2-02 | 旧认证兼容/迁移 | 按 ADR-2 落地现行 E2EE/Keystore/设备凭据与官方认证的兼容或替换；旧设备迁移/重配对流程；旧路径回退；旧数据不丢 | ADR-2、迁移兼容矩阵 |
| M2-03 | 配对与二维码 | `dshpair://` proto:1、`(instanceId, ticket)` 双键、120s 单调钟、首扫作废、并发单一 winner、撤销优先、`source_network_untrusted` 与过期分开；二维码零凭据、`rotates:true` 不进码；两处同源同票据 | §4.8–§4.10、U23、F26、X45/X51/X58 |
| M2-04 | 证书固定与传输安全 | TLS 证书固定、私有 CA 过期/固定失败直接 offline + 需重新配对；禁止信任降级/`-k`/静默更新信任锚；外部通道只 HTTPS | §4.3/§4.6、U3、F18、A22、X45 |
| M2-05 | 设备库与身份 | `devices.json` 双键 `(activeEdition, instanceId)` 分区、凭据/固定 CA 引用加密、0600/0700、单实例上限 16、解密失败报错误不覆盖、重命名排序只改显示、撤销不留幽灵；`identity.json`/`instanceId` 只生成一次 | §4.9.4、U15、X52/X46 |
| M2-06 | 外部通道宿主发布 | `zeronews`/`iepose-map`/`iepose-mesh` 及既有 `lan`/`cloudflared`/`tailnet` 六值封闭；`source=host` 只读、上限 16、`linesRevision`；`accessLayer`/`quota` 只读；Funnel 不发布；provider 客户端/凭据不进闭包/APK；配额耗尽 locked 不触发重配对 | §4.5、D-51…D-56、X31–X36 |
| M2-07 | 登录接口面板 | localOnly 网页 + CLI（不进桌面面板/APK）；四家 provider 登录/绑定/解绑；五态状态机；写需 admin + 6 步验签 + 二次确认 + `requestId` 幂等 + 审计；只触发 `linesRevision`；错误分层不映射手机端; 凭据零外泄 | §4.7、D-57…D-62、X37–X42 |
| M2-08 | 自举资产与安装 | `lib/mobile-v1/bin/` + `cli-assets.json` 七字段；SHA-256、0700/0600/只读、三平台 `os/arch` 钉扎、`version` 与 peer 范围对齐；共装身份比对先于自举；不联网下载未验签二进制；失败五分类；卸载撤销资产不影响归档 | §4.8/§4.9、D-63…D-74、F27、X43–X54 |
| M2-09 | 首次运行与 CLI 命令面 | 引导一次性同源；相机/通知/电池权限时序与拒绝降级；`status`/`pair`/`bootstrap verify`/`bootstrap retry`/`revoke --device`/`doctor` 六命令、只读写分流与 scope、单一 tap 脱敏、诊断包限额、UTC+8/单调钟边界 | §4.10、D-75…D-80、X55–X60 |
| M2-10 | 安全测试包 | F17–F22/F26–F28 与 X37–X60 可执行部分首轮证据；凭据/二维码/日志/诊断包扫描；证书固定/并发扫码/503 重试/端口冲突/平台不匹配夹具 | §10 |
| M2-11 | 自举失败与恢复演练 | 资产缺失/校验失败/伴生件缺失/共装冲突/503/覆盖安装/卸载重装/并发扫码/撤销并发的可复现演练与处置文案 | §4.9/§4.10、B.6–B.8 |

**M2 实施进展（2026-12-18 续十四，G2 通过/M2 完成）**：① Cookie 续期：`renewOfficialCookieDecision()` 走同一六步/API 验签，保留 `jti`/`operatorId` 与 authority/kind，刷新过期时间并支持 `Secure`/`basePath`，过期/撤销/篡改/错 authority/跨 kind 失败关闭，不触碰 pending/instanceId；`official-host` 暴露 `renewSession()`（API 续期要求 operator 仍发布）并补单测。② 无外部账号全链：新增 `g2-flow.test.js` 以真实文件自举部署→`ready`、本机稳定线路、`dshpair://` proto:1 扫码载荷与密封 claim、`/connect` API Cookie→`/api/` `host.describe`、Cookie 续期、下行 426、`CHECKSUM_MISMATCH` 可操作错误与 retry 恢复全链验证；修复本地引擎 rootfs 闭包漏打包 `official-rpc-map.js` 并新增 `local-engine-closure.test.js` 导入闭包守卫。③ 设备库加密：新增 `device-crypto.js`（AES-256-GCM、AAD 绑定 partition/deviceId/field、0600/0700 密钥文件、缺失/损坏密钥或密文互换 fail-closed 不覆盖、旧明文兼容升级、`migration.js` 写入加密与旧分区迁移续行），新增 `device-crypto.test.js` 与迁移/分区测试断言。④ 模拟器验收：重建 rootfs/APK 后在 `zcode_test` 模拟器运行 `LocalHostServiceTest`（真实 Node 24 引擎 `/connect` 交换通过）及新增 `CredentialStoreTest`（AndroidKeyStore 加密多宿主 vault、旧单宿主 blob 迁移、损坏 vault 清空 3 例）通过；`QrDecodeTest` 通过，`LanDiscoveryTest.discoversV1Host` 在无头模拟器 NSD 注册超时（环境项，非 G2 验收）。⑤ 验证：`npm run test:v1` **404 pass / 0 fail**；Android `:core:net` **24 tests（1 skipped 集成）**、`:app` **80 tests**；更新追踪矩阵 F18–F28/A22/A25/X31–X60 与 M2 证据。**阶段内后续项（不阻塞 G2，按阶段登记）**：Android 远程设备流/Web 消费 `/connect` 与自动续期接线归 M3/M5；真实账号面板/外部通道端到端（iepose 按用户决定 skipped）归 M6；真机 TLS 外部通道、覆盖安装/卸载、APK 截图/复制文本扫描归 M4/M5/M6。

**M2 实施进展（2026-12-18 续十三，G2 未关闭）**：新增 `security-field-scan.test.js` 2 例，覆盖二维码白名单/零凭据/`rotates:true` 排除与诊断日志/摘要 §9.3 全字段 0 泄漏（X41/X45 宿主侧部分证据）；`npm run test:v1` **396 pass / 0 fail**。**未完成**：面板错误/APK/截图/复制文本真机扫描与 X37–X60。

**M2 实施进展（2026-12-18 续十二，G2 未关闭）**：M2-04 新增私有测试 CA 与有效/过期叶证书夹具（仅测试自签、无个人信息），`TlsPinning.pinnedClient/capturingClient` 支持注入链校验 TrustManager（生产默认系统信任库），`TlsPinningSimulatorTest` 4 例以真实 TLS 握手验证匹配 pin 成功/捕获、pin 失配失败关闭、过期证书失败、系统信任库拒绝私有 CA；Android `:core:net` **24 tests / 0 fail / 1 skipped**，`:app` **80 / 0**。**未完成**：真机/模拟器 TLS 矩阵、外部通道实测与 X37–X60。

**M2 实施进展（2026-12-18 续十一，G2 未关闭）**：Android `core:net` 新增 `OfficialConnect.kt`（`GET /connect` 禁重定向、校验 302/Location/单 Cookie/HttpOnly/SameSite=Strict/Path/basePath/Max-Age/host-only/TLS Secure，不记录 token 与 Cookie，提供 `apiUrl`/`muxUrl`）；`LocalEngineExchange` 改为 `/connect` 取 API Cookie 后探测 `/api/`；`OfficialConnectTest` 5 例与 `LocalEngineExchangeTest` 2 例通过；`:core:net:testDebugUnitTest` 20 tests（1 skipped）与 `:app:testDebugUnitTest` 通过。**未完成**：Android 远程设备流/Flutter 消费 `/connect` 与 6 步验签全链、真机 TLS/Keystore/旧设备演练、X37–X60。

**M2 实施进展（2026-12-18 续十，G2 未关闭）**：M2-01 宿主侧补齐 `/connect`：`authorizeConnectDecision` 在验证 launch token/authority 后按 `interactions`（默认 `none`，仅 `answer`/`none`）发布 API operator，下发 v2 API Cookie 并 302 `./api/remote.mux`；非法声明 400、令牌/方法/host 失败 401 且不发布；`verifySixStepCookie` 仅接受 browser Cookie，`verifyApiCookie` 仅接受 API Cookie；`official-host`/`local-host`/`local-engine` 接线 `/connect` 与 API 下行认证。`npm run test:v1` **394 pass / 0 fail**。**未完成**：Android/Web 客户端 `/connect` 接入、真机 TLS/Keystore/旧设备演练、X37–X60。

**M2 实施进展（2026-12-18 续九，G2 未关闭）**：M2-11 新增本地自举失败/重试演练记录（校验失败修复后 retry、端口冲突解除后 retry、ready 幂等、快照篡改失败关闭）与对应单测；M2-02 按 ADR-2 显式迁移/重配对路线标注部分完成（旧 Keystore 单宿主 blob 自动迁移 + 迁移脚本，不保留旧 E2EE 并行兼容）。真机覆盖安装/卸载重装/并发扫码/503 仍未执行。

**M2 实施进展（2026-12-18 续八，G2 未关闭）**：M2-04 Android 接线完成：HTTPS 配对经 `DshApi.captureTlsPin` 捕获叶 SPKI 存入 Keystore 加密凭据 `Credentials.tlsPin`，直连/SOCKS 客户端强制固定，pin 不匹配/证书失败映射 `peerState=revoked`/`pin-mismatch` 与「需重新配对」；固定 TrustManager/捕获/失败识别单测通过。**未完成**：真机/模拟器 TLS 过期/不匹配/私有 CA 端到端演练与外部通道实测。

**M2 实施进展（2026-12-18 续七，G2 未关闭）**：M2-04 补齐传输安全库级策略（`transport-safety.js`：外部通道 HTTPS、100.64/10 不可信、SPKI pin 规范化与失败关闭 offline/需重新配对、禁止 `-k`/TLS 降级）与 Android `TlsPinning.kt` 工具及单测；`npm run test:v1` **377 pass / 0 fail**、`:core:net` 单测通过。**未完成**：Android 配对捕获 pin 与请求链强制固定接线、真机 TLS 夹具；配对载荷仍无 pin/CA 字段。

**M2 实施进展（2026-12-16 续五，G2 未关闭）**：`auth/official-cookie.js`、`pairing-contract.js`、`device-store-contract.js`、`bootstrap.js`、`bootstrap-assets.js`、`cli-commands.js` 基线保留；实际 `store.js` 加固 0600/0700/上限 16/单调钟/锁定损坏不覆盖，`pairing.js` 面板与 CLI 共用当前有效票据、撤销作废；新增 `providers.js`（四 provider 五态/三通道/HTTPS/accessLayer/配额/`linesRevision`/localOnly 面板）、`bootstrap-runtime.js`（校验/0700/0600/只读部署/状态持久化）、`cli-runner.js` + 可执行 `lib/cli/mobile-v1.cjs`（六命令、admin+6 步+确认+requestId+审计）、`official-host.js`（Cookie 兑换/六步验签/WS 下行）。续五新增 `provider-runtime.js`（从宿主公开 relay 状态/活动 Cloudflare door/非回环 ingress 下的 Tailscale 私网接口发现并采用 provider 线路，不读凭据文件、不内嵌或启动第三方客户端，仅 ingress 开启时发布，面板 unbind/降级不被发现覆盖），并补外部通道请求经 ingress Host 改写进入真实 v1 信任栅栏的集成用例、面板五类错误/`ACTIVATING` 幂等/凭据零外泄用例；`npm run test:v1` **280 pass / 0 fail**。**未完成**：Android/Web 客户端 `/connect` 接线、TLS 证书固定、旧认证/Keystore 兼容迁移、实际 `DeviceStore` 双键分区与 Keystore 引用、真实账号端到端面板/手机联动（iepose 线路创建 skipped）、真机 X37–X60。续六将实际 `DeviceStore` 改为 `(edition,instanceId)` 分区文件（默认从 identity/config 解析实例、信封错键 fail-closed，迁移/备份恢复同步按分区路径处理），`npm run test:v1` **289 pass / 0 fail**；OS 凭据存储/Keystore 引用仍未接线。详见 [`docs/evidence/p04-m2/README.md`](../evidence/p04-m2/README.md)。

**G2 退出检查**

- [x] 6 步验签/签名 Cookie/launch token 单跳/续期/证书固定全部有测试，无凭据泄露。
- [x] 无外部账号即可完成安装 → 自举 → 扫码 → `ready`；至少一条稳定线路；失败分类可操作。
- [x] 面板 localOnly、管理员写路径、幂等与审计通过；`linesRevision` 单边刷新成立。
- [x] 设备库双键/加密/上限/损坏保护与旧设备迁移路径通过。
- [x] F17–F22、F26–F28 相关项与 X37–X60 首轮通过或有明确阶段内后续项。

---

## 7. M3：文件、稳定性与推送

**目标**：补齐文件/工作区传输、连接与会话稳定性、审批/提问、通知/推送与外部通道消费。**入口**：G1 通过（与 M2 可并行，共享认证接口）。

| ID | 工作包 | 交付物与验收 | 主要依据 |
|---|---|---|---|
| M3-01 | 工作区与 `targetKey` | v1 工作区端点 `/workspaces`、`attach`、`tree`、`preview`；`targetKey` 不透明坐标；Provider `processPath`/`fileUrl`/`contains`；SAF/ContentProvider 接缝；不泄露宿主家目录 | U1、§2.1/§2.2、X9 |
| M3-02 | 文件分块传输 | `/files/chunks`（上传/下载）、`/files/complete`；256 KiB 分块、整文件 SHA-256、`requestId` 幂等续传、取消/断线清理、自适应下限 32 KiB、后台流量上限 50 MiB/h、multipart null 信封 | U1–U3、§2、F15/F16、X9 |
| M3-03 | 客户端文件呈现 | 行内进度不改高度、断线行内暂停提示无全局错误、文本溢出优先级、语义标签不截断、弱网预算不阻塞 UI；A19/A20/A27/A28 | §2.3、A19–A28 |
| M3-04 | 四层连接与 SSE | L1–L4 独立失败恢复；`ConnectionSummary` 20 字段；`phase`/`generation`/`peerState`/`cursorState`/`channel`/`reason`；单 SSE 多路复用与 `lastSeq`；抖动重连 500ms–10s；无 cursor 重建与同一条 fold；去重 `seq → rpcId → gatewaySeq`；`STALE_CURSOR` 规则 | U4–U20、§3、§4.1–§4.4、F21/F24、J9–J16 |
| M3-05 | 审批/提问与执行在途 | 宿主侧 pending 唯一、按 `rpcId` 广播、`resolved` 全设备收敛、`approval/expired`；`question/requested` 独立通道/卡；排队项不进 pending、generation 不清队列；在途一元重放一次；`answererState=stub` 只读框架降级；轮换/回滚收敛 | U21/U22、§3.4/§3.5、§4.2、F17/F22/F23/F24、X2/X3 |
| M3-06 | 通知/推送与降级 | 原生通知与推送分流去重、权限被拒不改 `phase`/不反复申请、推送渠道健康与全挂时前台全量重拉、低频探测不新增常驻轮询；证书失败/通知拒绝/推送全挂判定线 | U4–U6、U14、§4.3、F20、A23、X23 |
| M3-07 | APK 外部通道消费 | APK 不内嵌 provider SDK；`lines[].channel` 呈现与二维码筛选；`rotates:true` 不进码；`locked`/`absent` 解释；`iepose-mesh` 未装客户端提示；`100.x` 不放宽 trustedHosts；明文拒绝；P2P/中转不改变派生 | §4.6、D-53、X31–X36 |
| M3-08 | 运行时预算与诊断 | SSE 心跳 15s、探测 3s、重连 12 次上限、日志 1 MiB×3/7 天、locale 回退、UTC+8 日志与单调钟分离、诊断包限额与脱敏、无障碍语义；低电量不改 `phase` | U8–U12、U25–U27、§4.4/§4.10.5、A28/A30 |
| M3-09 | 稳定性测试包 | 弱网/断线/回填/重启/断电保存/多设备/多宿主/多会话测试；旧 0.5.6 稳定性探针脚本复用或替代；F15–F24、A19–A30、J9–J16 相关项证据 | §10、门禁 ⑤⑥⑦ |



**M3/M5 实施进展（2026-12-17 续十，G3/G5 未关闭）**：补齐非图片附件 256 KiB 分块上传链路（`POST /sessions/:id/upload` 支持已完成 `fileId` 暂存为 receipt；Android 进度/断线暂停/同 uploadId 续传/取消清理；Flutter 固定高度上传行显示百分比与继续/取消）；宿主 `provider-runtime` 接入六通道显式低频推送健康探测（无定时器，默认探测 `${basePath}/health`，缺线路降级）；新增 `GET /commands?sessionId=…`（gateway `commands.list`）与 slash 命令 `commands.execute` 优先派发（未知/缺注册表回退普通 prompt），新增 `GET /file-references`、`GET /session-references` 精确转发与候选白名单；Android/Flutter 透传命令与文件引用并在 composer 提供 `/` 与 `@` 建议行；`npm run test:v1` **314 pass / 0 fail**，Flutter `analyze` 0 issue / **219/219**，Android 单测通过。**未完成**：Android SAF/ContentProvider、分块下载 UI、Android 客户端消费单 SSE 多路复用流、权限预设与 `read_image`、P1/P2 全量入口、真机 F/A/J 稳定性矩阵。详见 [`docs/evidence/p04-m3/README.md`](../evidence/p04-m3/README.md)。

**M3-04 续十一（2026-12-17，G3/G5 未关闭）**：新增 `GET /api/mobile/v1/stream?sessionIds=…` 单 SSE 多会话多路复用端点：1–16 个去重会话、逐帧独立信封与既有 AAD 规则、`baseline.data.sessions[]` 逐会话水位、连接级 `seq`、实时帧 `sessionId`/`sessionSeq`、聚合 `pendingInteractions` 与跨会话 `pendingApprovals`、连接级 `stale-cursor`、设备撤销中止；`events.schema.json` 新增 `MultiplexBaseline` 与夹具，`PROTOCOL.md`/`openapi.yaml`/`v1/PROTOCOL.md`/`CHANGELOG.md` 同步；新增 3 例宿主测试，`npm run test:v1` **317 pass / 0 fail**，契约/追踪/目标契约校验通过。既有 `/sessions/{id}/stream` 保持兼容；Android 已补 `DshApi.streamMultiplex`/`MultiplexSseFrame`/`BaselineData.sessions` 解码接缝与模型测试，会话页切换消费仍待做；同时补齐权限升级审批卡语义（Flutter 卡片标「权限升级」+档位徽标，Android 通知标题/正文同步标识）。Flutter `test` **220/220**、Android 模型/网络/app 单测通过。

**M3-04/M5-02 续十二（2026-12-17，G3/G5 未关闭）**：Android `SessionRepository.openSession` 切换为单 SSE 多路复用消费（连接级 `seq` 映射会话 `sessionSeq`、逐会话 baseline 行、`stale-cursor` 映射、旧宿主 404 回退 `/sessions/{id}/stream`，补 4 例适配单测）；新增 `GET /api/mobile/v1/permission-presets?sessionId=…`（`permissionPresets.catalog()` 的 `defaultOptions` 规范化、缺失降级 `available:false`，5 例宿主测试）；Android/Flutter 透传预设目录，会话配置条显示只读摘要并提供切换入口，危险档 `danger-full-access` 二次确认，切换经 `/permission <value>` 会话级命令且不写 `settings.*`；新建会话默认目录加弱回退提示。`npm run test:v1` **323 pass / 0 fail**（含 `surfaceStates` 宿主服务保守派生 1 例）、Flutter `test` **222/222**、Android `:core:model:testDebugUnitTest :core:net:testDebugUnitTest :app:testDebugUnitTest :app:assembleDebug :app:lintDebug` 通过。

**M3 实施进展（2026-12-18 续十七，G3 未关闭）**：补齐 X5 业务连续性错误 vs 物理断线分类（宿主 `classifyStreamFailure` 连续性错误 `retryable:false` 终止单路/多路流，物理错误 `retryable:true` 结束供抖动重连；Android `isNonRetryableStreamError` 终止自动重试并新增单轮 12 次重连上限；`sessions-resume.test.js` 5 例、`M3ResilienceTest` 3 例）；A26 归档/缺失会话深链回落会话列表（Android `resolveDeepLinkedSession` 双列表查询、BridgeState `sessionListFallback`、Flutter 根页面切 `SessionsScreen` 与提示）；A24 首屏 0–500ms Splash 不变且握手并行（`startup_test.dart`）；A19/A20/A27/A28 上传固定高度、行内暂停、输入/发送可用与语义去重（`workspace_attachment_test.dart`）；M3-02 空闲上传无定时器过期清理、完成记录原子落盘、宿主重启按 uploadId 重放、断电 pending 不复活；M3-08 新增 `buildDiagnosticPackage` 64 KiB 限额/结构化字段/审计条数且不含审计原文；M3-09 新增 `test/mobile-v1/m3-stability.test.js` 4 例（弱网预算/断线续传/重启/断电/多宿主隔离/会话日志重建）并将旧稳定性探针/矩阵脚本统一到 v1 路径。`npm run test:v1`、Flutter、Android、契约/追踪/门禁校验全部通过；**未完成**：Android 本地 edition SAF/ContentProvider 真实接入、后台推送渠道实际投递端到端、真机外部通道 X31–X36 矩阵、真机 TalkBack/弱网/断电与完整诊断包导出扫描。详见 [`docs/evidence/p04-m3/README.md`](../evidence/p04-m3/README.md)。

**M3 实施进展（2026-12-18 续十八，G3 通过/M3 完成）**：收口 G3 剩余边界——`lib/mobile-v1/panel.js` 接入 `locale.js`，按 `Accept-Language` 在 zh-CN/en 间回退并同步 `<html lang>`，默认 zh-CN，`panel.test.js` 覆盖 en/zh-TW/不支持语言且无凭据/令牌；`diagnostics.test.js` 增加 `doctor` CLI 输出扫描（无审计原文/票据/身份文件/路径）；新增 Android `ExternalChannelTest` 2 例（六值通道 HTTPS/100.64–127/明文拒绝、只读 locked 元数据与 `ConnectionSummary` 不变）；新增 `AlertsInstrumentedTest` 在 Android 15 模拟器经真实 `NotificationManager` 验证 `dsh-actions`/`dsh-tasks` 双通道投递、去重、前台取消与 pending 抑制（2 例通过）；`startup_test.dart` 新增权限只请求一次且拒绝不改 phase 的 widget 测试；模拟器安装 debug APK 冷启动无 `FATAL EXCEPTION`。`npm run test:v1` **413 pass / 0 fail**、Flutter `flutter test` **252/252**、Android JVM `ExternalChannelTest` 2 例通过、模拟器 instrumentation 2 例通过；契约/目标契约/追踪/门禁校验通过。真实外部账号/真机 X31–X36、本地 edition 真实 SAF/ContentProvider 根（M4-07）与完整 TalkBack/弱网/断电/诊断导出矩阵（M5/M6）按阶段外移，不阻塞 G3。详见 [`docs/evidence/p04-m3/README.md`](../evidence/p04-m3/README.md)。

**G3 退出检查**

- [x] 文件传输整文件 SHA-256、续传/取消/断线清理与 UI 呈现通过（自动化首轮；真机大文件验收归 M6）。
- [x] 四层连接、SSE 多路复用、回滚收敛、排队/审批隔离测试通过（自动化首轮；X5 连续性/物理断线分类与 12 次重连上限已补）。
- [x] 通知/推送降级、权限拒绝、外部通道消费呈现通过（权限一次请求/拒绝不改 phase、推送健康六通道/无定时器、真实系统双通道通知投递 instrumentation、Android/Flutter 通道门禁与 locked/absent 呈现均通过；真实账号/真机 X31–X36 留 M6）。
- [x] 预算/日志/诊断/无障碍边界通过；无新增常驻轮询（诊断包限额脱敏与 doctor 扫描、面板 zh-CN/en 本地化、语义回归测试通过；完整 TalkBack 真机与低电量/导出扫描留 M5/M6）。
- [x] F15–F24、A19–A30、J9–J16 相关项首轮结果入证据库。

---

## 8. M4：本地 Host edition

**目标**：按 §6 实现 Android 内置精简 Host 与双 edition 隔离；可行性/分发风险前置登记。**入口**：M0 ADR-3；M1/M2 核心接口；M4-01 可行性通过。

| ID | 工作包 | 交付物与验收 | 主要依据 |
|---|---|---|---|
| M4-01 | 引擎/闭包构建与分发验证 | Node 引擎 AAR/rootfs.bundle/伴生件/ABI 声明构建与签名；APK 体积/NDK/加载方式评估；Android 14+ 只读、DCL/Play 政策、W^X、jitless、侧载/企业分发登记；许可证清单 | §6.4、ED-06/07、X10/X17 |
| M4-02 | 本地引擎启动与生命周期 | 引擎在 `:bg` 前台服务；`DSH_HOME`/`DSH_CORDIS_CONFIG`/`DSH_SESSION_ROOT`(/`DSH_CWD`) 显式注入，缺任一失败且无可操作错误；不偷读 `~/.dsh`；stdout launch token → 门卫单跳 → `authorizeIndex` → 签名 Cookie；LMK/强停由显式用户动作或前台返回重启；只重建持久事件，jobs 不重建 | §6.2/§6.4、N-01…N-05、X10/X13/X14/X16 |
| M4-03 | Android Provider 与执行世界 | `ctx.fs`+`ctx.subprocess` 整组换 Android Provider；`ctx.sandbox` 不挂载/仅策略声明；`targetKey`、`processPath`/`fileUrl`/`contains`；七条契约与 fail-closed；POC Provider 仅限临时且 `enforcement=partial`/审计/到期迁移项；`fs-observation-policy` 默认 disabled | §6.3、ED-01…ED-05、X7–X9/X11 |
| M4-04 | 双 edition 仲裁与分区 | 远程为默认；`activeEdition ∈ {remote, local}` + `instanceId` 双键；同一时刻一个 active；线路/pending/快照/缓存按 active 键取；切换为显式动作并走 L2 重握手，不合并；双活时本地引擎不参与投影；本地回环/自举 ingress 分端口、authority、Cookie Path | §3.3/§4.9.6/§6.1、N-03、X12/X15/X54 |
| M4-05 | 本地 edition 能力面与发布 | 本地 `capabilities.lines` 仅回环 + 可选外出；配对/E2EE/隧道降为连电脑时可选；组合包内置 Host；`runtimeClosureHash` 闭包绑定；闭包变更必须新 `releaseId`，拒绝热更；manifest 新增 Node AAR/rootfs/伴生件/ABI | §6.1/§6.4、N-05、X17/X24/X36 |
| M4-06 | 存储/升级/导出/低电量 | 会话 JSONL 位于 `DSH_SESSION_ROOT`；覆盖安装缓存格式版本化 + 双键，session root 不清空不迁移错位；清数据/卸载即丢并提供显式导出；低电量只影响分块/探测不停止引擎；诊断位只读 | §6.4、ED-08、X16/X18 |
| M4-07 | 本地 edition 测试矩阵 | 引擎冷启动/伴生件缺失/SAF 目录/Provider coherence/LMK/双 edition 切换/覆盖安装/清数据/卸载重装真机矩阵；X7–X18、X24、X36、J17–J20 证据 | §10、门禁 ⑦ |

**M4 实施进展（2026-12-16 续四，G4 未关闭）**：`local-edition.js` 保留；新增 `local-host.js`（显式三元组/无 `~/.dsh` 回退/launch 校验/`GET /` 单跳 Cookie 兑换/本地 authority 六步验签/`(local,instanceId)` 仲裁与快照匹配/闭包变更必须新 releaseId/`installLocalHostRoutes`）。**未完成**：引擎 AAR/rootfs/伴生件构建、`:bg` 前台服务、Android Provider 七契约、存储/导出/低电量、矩阵与 X7–X18。详见 [`docs/evidence/p04-m4/README.md`](../evidence/p04-m4/README.md)。

**M6 实施进展（2026-12-19 续十二，发布执行）**：按用户指示“提交推送，发布”与确认的当前公开仓库源码地址，注入 `DSH_SOURCE_URL` 构建 `0.5.6 (12)` 候选；`tools/verify-release.sh --source-url ... --version 0.5.6 --version-code 12 --json` 通过（arm64，133,435,457 B，SHA-256 `6c8971478c40f8ca73153f5f7e8c0d278c9b2ec40f74d343c0e32b8448de11aa`，v2+v3，zipalign，源码地址存在，未提供 manifest 文件）；`scan_release_hygiene.py` 1551 files / 0 findings；契约/目标契约/追踪/门禁/`git diff --check` 通过；推送 tag `v0.5.6`（构建源提交 `e90b5c02`），创建 GitHub Release `DeepSeek Harness 0.5.6` 并上传 `dsh-mobile-0.5.6-arm64.apk`，远端 digest 与本地一致。纯模拟器豁免口径不变，真实设备/账号/外部通道/灰度/F25/A29 实体批次与物理归档仍未执行/不声称通过。

**M6 实施进展（2026-12-18 续三十三，G6 未关闭）**：M6-08 新增发布卫生扫描 `tools/scan_release_hygiene.py`（个人信息路径/私钥块/TLS 降级开关，按 git 交付文件扫描，1520 files / 0 findings）并接入 CI；仍未构建发布候选、未切换旧实现、未对外发布。

**M6 实施进展（2026-12-18 续三十二，G6 未关闭）**：M6-04 新增迁移/回退操作手册与本地临时 `DSH_HOME` 演练记录（plan/dry-run/backup/backups/rollback、700/600 权限、输出脱敏、legacy 保留），迁移 CLI 备份/回退脱敏测试补齐；真机覆盖安装与旧实现回退演练仍未执行。

**M6 实施进展（2026-12-18 续三十一，G6 未关闭）**：M6-05 新增机读门禁台账（覆盖 98 项 F/A/J/X 与 ①′–⑧，未执行记为 skipped/blocked）、`tools/validate_gate_evidence.py`（CI 挂接）与宿主 JSON 可选字段校验模块及单测；本地三个契约/追踪/门禁校验器通过。真实功能矩阵与真机证据仍未补齐。

**M6 实施进展（2026-12-18 续三十，G6 未关闭）**：M6-03 补齐真实 semver 解析/比较/范围评估（越窗仅告警不断连不清凭据）与自举资产整目录快照/恢复（摘要与权限校验、原子交换、篡改/缺失失败关闭），对应单测通过；`npm run test:v1` **368 pass / 0 fail**。真实发布批次资产切换/回退演练、全量门禁自动化、真机灰度与旧实现切换仍未完成。

**M4 实施进展（2026-12-18 续三十一，M4 完成/G4 通过并登记豁免）**：补齐 G4 收口项——`android-provider.js` 扩展 `fs` 全常见读写/stat/listDir/edit/delete/move、`subprocess` spawn/terminal 与 `createAndroidProviderPlugin` 真实 Cordis 挂载（`ctx.reflect.provide('fs'/'subprocess')`，`ctx.sandbox` 保持 absent），Provider 测试 10 例（含真实 Cordis Context、policy 随调用传递、工具参数/结果原样透传）；`rootfs.bundle` 纳入 `android-provider.js` 并重建为 36 文件（`releaseId=local-0.5.6-3ca34e5b5427`，`runtimeClosureHash=3ca34e5b5427c5ab535328c1f410288b03cf84fb4bbdc152599607734f1bce40`），`local-engine-closure.test.js` 校验闭包/伴生件 RSA 签名与篡改拒绝；`local-host.test.js` 与 `LocalEditionTest` 分别按三个环境键逐项缺失验证 `local-config-missing`；深链带 `edition`/`instanceId` 时 `SessionRepository` 校验不匹配回落会话列表，Flutter `bridge.openSession`/启动深链透传并有单测/widget 测试；Android Provider `contains` 语义与 policy 透传修正。Node **418 pass / 0 fail**、Flutter `analyze` 0 issue / **253/253 pass**、Android 单测/lint/debug/androidTest/release 构建通过；模拟器 `LocalHostServiceTest` 通过；release APK 133,435,457 字节（SHA-256 `3d6c5917fd2f9f546086d20d3c3809b611455b33156c4e08eefbbda67ec3bed5`，`zipalign -c -P 16 4` 通过，仅含 `arm64-v8a`）。**G4 退出豁免登记**：最新移动预编译 Node 仍低于上游完整 `engines` 下界，本轮按决策固定 Node 24.22.1 移动 lite + 精简本地 Host 36 文件闭包，不宣称完整上游 Host peer/插件生态；arm64 真机/Android 14+ 只读/W^X/jitless/渠道、真实 LMK、真实 SAF/ContentProvider 根与系统保存选择器端到端、双 edition 双活 UI 与 L2 重握手、完整手机端插件集热更、J17–J20 上游逐条定义缺失项，均按 G4 退出检查登记明确豁免并由 M6 真机渠道门禁/后续上游整合复验；构建期自签名伴生件不等于发布信任锚。详见 [`docs/evidence/p04-m4/README.md`](../evidence/p04-m4/README.md) 与 [`m4-01-feasibility.md`](../evidence/p04-m4/m4-01-feasibility.md)。

**M4 实施进展（2026-12-18 续三十，G4 未关闭）**：`local-host.js` 暴露 `activeEdition`/`lines`/`linesRevision`/`diagnostics`/`capabilities`/`closure` 并将 `lines` 固定为回环+可选外出；`local-engine.js` 增加 GET `/api/mobile/v1/health` 与 `/api/mobile/v1/capabilities` 并对非法 Host 返回 403 `FORBIDDEN_ORIGIN`；`scripts/build-local-engine.mjs` 将 `trust-fence.js` 纳入 rootfs（当前 35 文件）并重建闭包。Android 新增 `LocalHostRuntime.kt`：仅在显式环境校验通过后持久化 `desired.json`，`status.json` 原子写入且无 token/cookie，使用 `Os.kill(pid,0)` 检查存活，`FlutterMainActivity.onResume` 仅在 `:bg` 已死亡时触发前台返回重启；`LocalHostService` 增加 starting/engineStarted 状态、引擎退出 watcher、服务销毁时清理 `:bg` 进程，避免伪造 running；`LocalEngineExchange.verifyCapabilities` 校验本地 edition/回环 line/封闭诊断。新增 `android-provider.test.js` 真实 `child_process.spawn` 执行世界测试；`LocalEngineSupportTest`/`LocalHostServiceTest` 扩展，Android 15 x86_64 模拟器 `OK (2 tests)` 覆盖强杀后前台返回重启、durable 事件重建且 jobs 不复活；验证覆盖安装保留 `instance-id`/会话目录、`pm clear` 清空、卸载重装不残留。Node **414 pass / 0 fail**、Flutter **252/252**、Android 单测/lint 与契约/追踪/门禁/卫生校验通过，重建 release APK 133,407,689 字节（`zipalign -c -P 16 4` 通过）。**M4-01 Node 决策**：最新移动预编译 v26.12.1-0（Node 26.12.1）仍低于上游 `>=26.13.1`，最新 Node 24 移动版 v24.22.1-0 低于 `^24.22.3`，最新官方 Node v26.15.1 无 Android 移动预编译且自建未完成，故继续阻塞。**未完成**：满足 engines 的移动运行时、完整上游 Host/Cordis 插件闭包、arm64 真机/Android 14+ 渠道、真实 SAF/Provider 挂载、系统保存选择器与双 edition UI 切换。详见 [`docs/evidence/p04-m4/README.md`](../evidence/p04-m4/README.md)。

**M4 实施进展（2026-12-18 续二十九，G4 未关闭）**：`LocalHostService.onDestroy` 在服务正常停止时写入 `running=false`/空错误码，避免状态伪造运行；Android 15 x86_64 模拟器手工 `am instrument` 运行 `LocalHostServiceTest` 通过（缺配置失败关闭、真实内嵌 Node 24 启动、令牌单跳、`host.describe`、无 token/cookie 状态、停止状态），并验证 `adb install -r` 保留 `instance-id`/本地会话目录、`pm clear` 清空数据；重建 release APK。**未完成**：真机/arm64、LMK/强停、设备级伴生件缺失、SAF 保存端到端、双 edition 切换、卸载重装与 Provider 真机执行世界。

**M4 实施进展（2026-12-18 续二十八，G4 未关闭）**：补齐 M4-03 Provider 库级接缝：`lib/mobile-v1/android-provider.js` 实现 Android 执行世界 `fs`+`subprocess` 共用不透明 `targetKey`、`processPath`/`processPathFromHostPath`/`fileUrl`/`safUri`/`contains`，模式路由仅 `read-only`/`workspace-write` 进 Provider、`danger-full-access` 直出、缺 Provider 抛 `SANDBOX_UNAVAILABLE`，`runnerFailureRules` 先于后端局部 `denialSignatures`，探测超时 ≤5000 且缓存，POC 强制 `enforcement=partial`/审计/权限档/到期迁移项，`fs-observation-policy` 默认 disabled、启用仅闭集事件，`ctx.sandbox` 仅策略声明；新增 Node 测试 6 例。**未完成**：上游 `ctx.fs`/`ctx.subprocess` Definition 缺失导致未挂载真实 Cordis 消费方与 Android 原生执行桥、X7–X9/X11 真机证据。详见 [`docs/evidence/p04-m4/README.md`](../evidence/p04-m4/README.md)。

**M4 实施进展（2026-12-18 续二十七，G4 未关闭）**：补齐 M4-06 设置/关于入口：`LocalExportSupport.kt` 对显式绝对 `DSH_SESSION_ROOT` 校验并脱敏导出；`FlutterMainActivity` 增加 `ACTION_CREATE_DOCUMENT` 保存桥接，`DshBridge` 新增 `exportLocalSessions`/`saveDiagnosticPackage`；关于页与设置页新增“导出本地会话”“保存诊断包”入口，连接诊断新增“保存诊断包”；Flutter 新增 2 例、Kotlin 新增 1 例导出校验/脱敏测试；真机系统选择器与覆盖安装/清数据/卸载演练仍未执行。

**M4 实施进展（2026-12-18 续二十六，G4 未关闭）**：落地真实 Node 24 移动引擎与启动器：`android/engine`（JNI `dsh_node_engine.cpp` + 固定 SHA-256 的 `fogtape/nodejs-mobile` v24.22.1-0 Android lite `libnode.so`，x86_64/arm64-v8a）与 `scripts/build-local-engine.mjs`/`tools/build-local-engine.sh`（生成 `engine-release.aar` 约 49.6 MB、`rootfs.bundle`、构建期 RSA/SHA-256 自签名 `companion.json`、`closure.json`）；`lib/mobile-v1/local-engine.js`/`local-engine-main.js` 实现环回启动、stdout 单行 ready token、一次性 `GET /` 兑换与 Cookie 守卫；Android `NativeNodeEngine`/`LocalEngineSupport.kt`/`LocalHostService` 完成闭包伴生件验签、rootfs 解包校验（0400）、真实 `node::Start`、stdout 管道回调（不落 logcat/文件）、令牌单跳、`host.describe` 验证与跨进程只读 `status.json`；新增 Node 测试 3 例、Kotlin 6 例与 Android 15 x86_64 模拟器 `LocalHostServiceTest` 通过；release APK 132,965,290 字节、`zipalign -P 16 4` 通过、Node 许可证并入 legal assets；Node 测试 **360 pass / 0 fail**、Flutter **245/245**、Android 单测/构建/lint 通过。**未完成**：Node 24.22.1 与上游 `engines` `^24.22.3` 的补丁差、完整上游 Host/插件闭包、arm64 真机/Android 14+ 渠道约束、LMK 重启、Android Provider 七契约、导出 UI 与真机矩阵。详见 [`docs/evidence/p04-m4/README.md`](../evidence/p04-m4/README.md)。

**M4 实施进展（2026-12-18 续二十五，G4 未关闭）**：补齐 M4-06 生命周期库（`local-lifecycle.js` + Android `LocalLifecycle.kt`）：显式 `DSH_SESSION_ROOT` 会话 JSONL（0700/0600、跳过 ephemeral、坏日志 fail-closed、重建 `jobs=[]` 不复活）、版本化 `(edition,instanceId)` 双键覆盖安装缓存且不触碰 session root、低电量只停分块/探测不停引擎且不改 `phase`、显式脱敏导出（排除凭据/jobs）、本地线路仅回环+可选 HTTPS 外出；`release-manifest.js`/schema 新增有效 `engineAssets` 清单校验并纳入 `verifyTriple`；新增 `docs/evidence/p04-m4/m4-01-feasibility.md` 如实登记 M4-01 阻塞（缺 Node 引擎 AAR/rootfs/伴生件/构建管线/启动器）；`npm run test:v1` **357 pass / 0 fail**、Android 单测/构建/lint 通过。**未完成**：Node 引擎产物与真实启动器/JNI、Android Provider 七契约、设置/关于导出 UI、真机覆盖安装/清数据/卸载与 X7–X18 矩阵。

**M4 实施进展（2026-12-18 续二十四，G4 未关闭）**：Android 侧补齐本地 edition fail-closed 契约（`LocalEdition.kt`：显式绝对环境三元组/拒绝 `~` 与 `~/.dsh`、launch plan、闭包变更 releaseId 门、`EditionArbiter` 单 active 键、`LocalEngineClosure` 校验）与 `:bg` `LocalHostService` 前台服务外壳（校验环境/`assets/local-engine/closure.json`/资产存在性，缺真实启动器时记录 `local-engine-launcher-unavailable` 并停止，不伪造启动成功）；`LocalEditionTest` 5 例；Android 单测/`:app:assembleDebug`/lint 通过。**未完成**：Node 引擎 AAR/rootfs/伴生件与真实启动器/JNI、Android Provider 七契约、真实 `:bg` 引擎启动/stdout token/LMK、本地线路/配对真机、存储/导出/低电量与 X7–X18 矩阵。

**G4 退出检查**

- [x] 引擎/闭包/伴生件构建与分发可行性结论明确，渠道风险已落文档与决策记录（[`m4-01-feasibility.md`](../evidence/p04-m4/m4-01-feasibility.md)：可复现 Node 24.22.1 移动 lite AAR/36 文件 rootfs/构建期自签名伴生件；分发按侧载/企业优先评估、渠道未实测与完整上游 `engines`/插件闭包登记豁免，不声明渠道可用）。
- [x] 配置三元组缺失硬失败、无 `~/.dsh` 偷读、launch token 单跳、Cookie authority 绑定通过（逐键缺三元组 `local-config-missing`、Node/模拟器单跳与 403、Cookie 验签与 authority 约束、`status.json` 无 token/cookie；真实设备抓包扫描豁免登记）。
- [x] Provider 七契约与 fail-closed 通过；POC 若存在仅临时且标注 `enforcement=partial`（10 例 Provider 测试 + 真实 Cordis `ctx.fs`/`ctx.subprocess` 挂载且 `ctx.sandbox` 不挂载、`SANDBOX_UNAVAILABLE`、POC descriptor 审计/到期；Android 原生 SAF 执行桥与 POC 设备启用豁免登记）。
- [x] 双键隔离/切换/深链回落/LMK/覆盖安装/导出/卸载行为通过（库级仲裁/快照隔离、深链 `edition`/`instanceId` 不匹配回落列表、模拟器 SIGKILL 前台返回重启/durable 重建、`adb install -r`/`pm clear`/卸载重装演练、导出桥与脱敏校验；真实 LMK、真实 SAF 保存选择器、双活 UI/L2 重握手豁免登记）。
- [x] 闭包热更被拒、三方比对扩展与本地 edition 矩阵通过（或登记明确豁免与理由）（闭包变更需新 `releaseId`、rootfs/伴生件验签与完整性测试、`engineAssets` 三方比对、回环能力/线路/本地矩阵；完整上游四消费者/手机端插件集热更、双 edition 设备矩阵、J17–J20 上游逐条定义缺失项按显式豁免登记）。

---

## 9. M5：功能入口、特权集与 APK 体验

**目标**：让“连上之后能点什么”完整可用且受能力/权限派生控制；完成特权方法集三档与 APK 交互收口。**入口**：M1/M2（本地功能依赖 M4）。

| ID | 工作包 | 交付物与验收 | 主要依据 |
|---|---|---|---|
| M5-01 | 只读状态派生与呈现 | `surfaceStates` 13 键、`privilegedStates` 三档×方法键；只读封闭枚举、不可达/超时全部 `absent`；不进能力位、不进 `ConnectionLine` 派生、不触发 `CONTRACT`；客户端据此显示/隐藏/锁定入口 | §7.1、§8.4、§9.1、X18/X20/X29 |
| M5-02 | P0 输入与审批闭环 | 5 项：斜杠命令（`ctx.commands` 发现投影，不新注册 method）、`@` 引用+图片（`ctx.fileReferences`/`read_image` 分块上传）、人工提问（独立通道/卡片、稳定 `rpcId`、`client-response`）、权限预设（会话级、升级卡、不写 `settings.*`）、工作区 attach（`session/create` 必带 `workspaceId`、`attachSession`、`cwd` 回退弱化提示） | §7.2、U13、N-11…N-15、X19 |
| M5-03 | P1 运行态只读面板 | 单一事件流 + `SessionControlStream` baseline；标题/搜索/轨迹、`session-query` 缺失则 `absent`；消息/会话反馈不写入模型历史；Goals/Jobs/Todo/Skills 只读投影（jobs 不谎称恢复）；LSP/subagent/workflow/schedule/tool-cordis；历史分页 `loadOlder` 50 / `loadThrough` 200，seq 区间去重同一条 fold | §7.3、§5.4、N-16…N-20、X21 |
| M5-04 | P2 系统能力映射 | 设置型子页（外观/工作区/权限/模型）入口化结构；原生通知与推送不重复；主题/剪贴板仅本地呈现、用户主动粘贴；桌面壳专属不对齐；其余官方 `ui-*` 统一 `absent`、不回填 `surfaceStates` 键 | §7.4、§5.4、N-21/N-22、X20/X22/X23 |
| M5-05 | 特权方法集三档 | 只读档（viewer+：`llm.listProviders`/`listConfigurableProviders`/`discoverModels`/`agentPreset.read`/settings 读取投影/BFF 余额快照）；交互档（admin：`host.pickDirectory`/`host.openPath`/`agentPreset.copy` / `openDocument` / `remove`）；最高档（admin：`credentials.*`/`settings.*` 写入安全封装）；每个 BFF 端点映射官方 method、不自建同义 method；二次确认+审计+`requestId`；`llm.balance` 不复活；`command.execute` 不进三档、不设时限；越档 `SCOPE_DENIED` 不显示 `details` 原文 | §8、§5.4、N-23…N-30、D-43…D-50、X25–X30/X56 |
| M5-06 | Flutter/Android 客户端收口 | 设置子页实际导航；连接/文件/渠道/工作区入口与能力降级；通知权限按 `ready` 后/首次任务前显式申请（修正当前启动即申请）；保留 `PixelWhale` 启动动画完整播放；Text/RTL/200% 字体/无障碍语义；golden 更新有评审 | §4.2/§7、A19–A30、N-11…N-30 |
| M5-07 | 语言/无障碍/诊断 | locale 回退链、UTC+8 日志、诊断包限额、TalkBack 语义不重复朗读、焦点顺序；遥测不新增常驻轮询 | U8–U12/U27/A28/A30 |
| M5-08 | M5 验证包 | X19–X30、A19–A30 与本阶段 UI 测试、手工功能对齐矩阵、特权矩阵、设置子页/通知测试证据 | §10、门禁 ⑤⑥⑦ |

**M5 实施进展（2026-12-18 续二十六，M0–M5 证据同步收口）**：完成 M6 前状态与证据一致性收口：Flutter/Android `answererState` 默认由 `available` 改为 fail-closed `stub` 并补 Flutter 只读卡片 widget 测试；单一 tap 脱敏覆盖 `authenticatedUrl`，新增日志/摘要/诊断扫描与 provider lines 排除断言；同步追踪矩阵 D-01…D-80、U/OA/§4.5–§4.10、§5.4 与 F/A/J/X 证据，`gate-evidence-ledger.json` 变为 **pass=72 / waived=24 / skipped=2**（仅 F25/A29 M6 待执行，F19/X6 远端续期驱动、J9–J16 上游组定义与 A21/X7–X13/X24/X27/X36 等按明确豁免）；M5-02…M5-07 过期状态/未做描述校正。验证：Node **425 pass / 0 fail**、Flutter **262/262**（analyze 0 issue）、Android 单测/lint/debug/release **BUILD SUCCESSFUL**、契约/目标契约/追踪/门禁/发布卫生/`git diff --check` 通过；G6 仍未关闭，真实上游/账号/通道/真机/发布候选项不记为通过。详见 [`docs/evidence/p04-m5/README.md`](../evidence/p04-m5/README.md)。

**M5 实施进展（2026-12-18 续二十五，G5 通过（范围限定，明确豁免登记））**：M5 收口完成：Flutter 新建会话/空白首页 composer 必须选择已登记工作区（移除“默认目录/使用默认目录”入口，无工作区显示引导不创建，失败重试重新进入选择），Android `SessionRepository`/`DshBridge` 拒绝空 `workspaceId`，Compose `SessionsScreen` 移除默认目录按钮并同步无工作区引导；Android `SessionRepository.loadThrough(seq)` 以 `after=seq, limit=200` 走与 `loadOlder` 相同的 `mergeItems` 身份合并/seq 去重，`resyncRequired` 回退全量 baseline，`DshBridge`/Flutter 桥透传；Flutter 右抽屉 LSP/Cordis（`runtimePanels`）与反馈（`feedback`）、左抽屉搜索/重命名与会话菜单重命名按 `surfaceStates` 降级隐藏（缺省 map 兼容旧宿主）；BFF `GET /privileged/balance` 返回 `{ok,supported,snapshot}`，客户端设置只读页显式读取并仅在 `supported:false` 显示弱化占位、不调用 `llm.balance`；新增 `test/mobile-v1/m5-discipline.test.js`（13 键封闭投影、三档白名单、固定端点唯一映射、缺省 `absent`、`SCOPE_DENIED` 无 `details` 与审计元数据）、`M5HistoryTest`、`m5_surface_gating_test.dart` 等。验证：`npm run test:v1` **425 pass / 0 fail**、`flutter analyze` 0 issue / `flutter test` **261/261 通过**、Android `:core:model:testDebugUnitTest :core:net:testDebugUnitTest :engine:testDebugUnitTest :app:testDebugUnitTest :app:lintDebug :app:assembleDebug :app:assembleDebugAndroidTest :app:assembleRelease` 通过；release APK 133,435,457 字节 SHA-256 `b063c17b2997c991eb1ce0decd84258ffc4b89569c6e93b70a185dec381257f1`；契约/目标契约/追踪矩阵/门禁证据/发布卫生/`git diff --check` 通过。**明确豁免（不记为通过）**：交互档 `host.pickDirectory`/`host.openPath`/`agentPreset.copy|openDocument|remove` 与 `credentials.set` 真实宿主 wire 未冻结，BFF 端点映射在但处理器保持 `absent` 不猜测（A21/X27 及 X30 整列回滚演练豁免至 M6/后续）；真实上游 Host 逐方法抓包/真实账号面板/Cloudflare/ZeroNews 通道端到端与真实 `discoverModels` 探测豁免至 M6；真机/整机覆盖安装、深链、真实 SAF/ContentProvider、TalkBack、200% 字体/RTL、弱网/低电量与本地 edition 真实引擎入口沿用 G4/M6 豁免清单。详见 [`docs/evidence/p04-m5/README.md`](../evidence/p04-m5/README.md)。

**M5 实施进展（2026-12-18 续二十四，G5 未关闭）**：补齐 P1 运行态 tool-cordis 只读面板与 `read_image` 工具结果附件闭环：宿主 v1 新增 `GET/POST /cordis/inspect`（viewer；GET/HEAD 返回有界规范化 Host/Client provider 与方法目录，无需 live Agent；POST 校验 `{sessionId,platform,provider,method,input?}` 并要求会话 live Agent，否则 409 `cordis-agent-not-live`，经 `inspect.query` 查询且输入 ≤16 KiB/结果 ≤256 KiB，缺服务 503、Client 不可用 503、缺失 404、非法输入 400、超时 504、坏输出/失败 502；只读不提供插件变更/热更）；`surfaceStates.runtimePanels` 派生纳入 `cordisInspect`；`project.js` 将 `read_image` 等工具结果图片块投影为 `ToolNode.attachments` 与实时 `tool/result` 的 `data.attachments`，Android/Flutter 模型、事件、工具卡附件条与 `/sessions/{id}/attachment` 加载接通；`npm run test:v1` **351 pass / 0 fail**、Flutter **245/245**、Android 单测/构建/lint 通过。**未完成**：本地 edition 真实引擎/Provider、P1/P2 真机矩阵、G3/G5 真机与外部通道验证。

**M5 实施进展（2026-12-17 续二十三，G5 未关闭）**：补齐 P1 运行态 LSP 查询面板：宿主 v1 新增只读 `POST /lsp/query`（viewer；直接 `ctx.lsp.query`，仅 goToDefinition/findReferences/goToImplementation/hover 四种闭包操作，零基 UTF-16 坐标校验，结果规范化并按 `resolvedWorkspaceUri` 生成相对 `displayPath`，缺服务/无提供方 503、超时 504、坏结果 502）；Android/Flutter 新增模型/API/状态/Bridge 与 `LspSheet`（右抽屉「LSP 查询」入口、一基行列输入、位置与 hover 只读展示）；`npm run test:v1` **347 pass / 0 fail**、Flutter **241/241**、Android 单测/构建/lint 通过。**未完成**：运行态 tool-cordis、`read_image`（宿主自有工具）、本地 edition 引擎、P1/P2 真机矩阵、G3/G5 真机与外部通道验证。

**M5 实施进展（2026-12-17 续二十二，G5 未关闭）**：补齐 P1 运行态面板：宿主 v1 `GET /skills`（viewer，优先 `apiProxy.skills.list`，否则 gateway `skills/list`，缺服务 503）、admin `POST /session/goal`（优先 `apiProxy.goals.*`，否则 gateway `goals` `{agentId,ref,request}`，CAS 冲突 409、缺服务 503），`/sessions/{id}/plugin-content` 新增 `goal`/`skills`/`workflows`（从持久 `tool-workflow/*` 事件折运行树，保留中断/阶段语义）；`surfaceStates` 派生纳入 skills/workflowEngine。Android/Flutter 渲染目标卡（管理员编辑/暂停/恢复/完成/清除）、工作流树详情、技能列表，composer `/` 菜单加入技能候选；`npm run test:v1` **345 pass / 0 fail**、Flutter **237/237**、Android 单测/构建/lint 通过。**未完成**：运行态 LSP/tool-cordis、`read_image`（宿主自有工具）、本地 edition 引擎、P1/P2 真机矩阵、G3/G5 真机与外部通道验证。

**M5 实施进展（2026-12-17 续二十一，G5 未关闭）**：补齐消息/会话反馈面：宿主 v1 `GET /feedback/messages`（viewer，gateway `messageFeedback.list`）、admin `POST /feedback/messages/put|delete`（CAS `ifVersion`，冲突 409/目标或会话 404/备注校验 400）与 `POST /feedback/session`（`sessionFeedback.record`，七类分类，仅写日志不进模型上下文），缺服务 503 `feedback-unavailable`，激活门禁归类 admin；Android 模型/API/状态/Bridge 与 Flutter `FeedbackSheet`（会话反馈、消息反馈列表、评分/备注 CAS 编辑/移除、右抽屉入口与助手消息下方反馈按钮直达，只读设备隐藏写操作）；`npm run test:v1` **338 pass / 0 fail**、Flutter **234/234**、Android 单测/构建/lint 通过。**未完成**：运行态 LSP/workflow/工具面板、`read_image`（宿主自有工具）、本地 edition 引擎、P1/P2 真机矩阵、G3/G5 真机与外部通道验证。

**M5 实施进展（2026-12-17 续二十，G5 未关闭）**：补齐定时任务管理面：宿主 v1 `POST /schedule/create|update|pause|resume|run|delete`（admin，E2EE body，`remoteCreate/create`/`remoteEdit/edit`/`run`/`delete` 已确认写形状，timing/target/patch 白名单与 `expectedUpdatedAt` CAS，执行中回执与冲突 409，激活门禁归类 admin）；Android 模型/API/状态/Bridge 与 Flutter `AutomationSheet` 管理员新建/编辑/暂停/恢复/立即运行/删除及只读设备隐藏动作；`npm run test:v1` **332 pass / 0 fail**、Flutter **230/230**、Android 单测/构建/lint 通过。**未完成**：消息/会话反馈、运行态 LSP/workflow 剩余入口、`read_image`（宿主自有工具）、本地 edition 引擎、P1/P2 真机矩阵、G3/G5 真机与外部通道验证。

**M5 实施进展（2026-12-17 续十九，G5 未关闭）**：P1 定时任务只读面板端到端落地：宿主 v1 新增 `GET /schedule/catalog|list|view|history`（viewer，`ctx.get('schedule')`，缺失 503 `schedule-unavailable`，任务/投递记录规范化与游标/保留策略），Android 新增模型/API/状态/Bridge，Flutter 左抽屉「自动化任务」改为 `AutomationSheet` 只读列表 + 单任务运行记录面板并替代“暂不支持”占位；`npm run test:v1` **331 pass / 0 fail**、Flutter **228/228**、Android 单测/构建/lint 通过。**未完成**：任务写操作（创建/暂停/恢复/立即运行/删除）、消息/会话反馈、运行态 LSP/workflow 剩余入口、`read_image`（宿主自有工具）、本地 edition 引擎、P1/P2 真机矩阵、G3/G5 真机与外部通道验证。

**M5 实施进展（2026-12-17 续十八，G5 未关闭）**：受保护特权 `settings.set` 接入已确认的宿主 `settings/mutate` wire（`{ns, ops, expectedRevision?}`，严格校验 `ops` 形状），继续走 admin+6 步 hook+确认+`requestId`+审计与重放门禁；交互端点（`host.pickDirectory`/`openPath`/`agentPreset.copy|openDocument|remove`）与 `credentials.set` 因宿主签名未冻结保持 `absent` 不猜测；`npm run test:v1` **325 pass / 0 fail**（扩展特权 BFF 网关与路由写门禁断言）。**未完成**：交互/`credentials` 真实宿主 wire、`read_image`、本地 edition 真机入口、P1/P2 真机矩阵、G3/G5 真机与外部通道验证。

**M5 实施进展（2026-12-17 续十七，G5 未关闭）**：补齐三个已确认只读特权方法的客户端路径：`llm.listProviders`、`settings.read`、`agentPreset.read` 均可从设置只读页显式触发，仅展示顶层字段名/项数；宿主 `GET /privileged/presets/read?agentPreset=…` 查询参数并入 payload。Flutter `test` **226/226**、Node **325 pass**、Android 单测/构建/lint 通过。**未完成**：交互/受保护端点真实宿主 wire（签名未冻结，不猜测）、`read_image`、本地 edition 真机入口、P1/P2 真机矩阵、G3/G5 真机与外部通道验证。

**M5 实施进展（2026-12-17 续十六，G5 未关闭）**：Flutter 设置主页新增工作区/权限/模型三个入口化子页（工作区 targetKey 浏览、权限会话级切换+danger 二次确认、模型与推理按当前会话切换）；Android/Flutter 新增分块下载 UI（`DshApi.fileInfo` + 分块拉取、进度/取消、整文件长度/SHA-256 校验、Android 10+ MediaStore/ContentResolver 保存到下载目录）；Flutter `test` **225/225**、Android 单测/构建/lint 通过。**未完成**：其余只读特权方法客户端 UI、交互/受保护端点、本地 edition SAF/真机入口、`read_image`、P1/P2 真机矩阵、G5 验证矩阵。

**M5 实施进展（2026-12-17 续十五，G5 未关闭）**：客户端接入刚挂载的特权只读提供方端点（Android `DshApi.privilegedProviders`/`SessionRepository.loadPrivilegedProviders`/Bridge 透传，Flutter 设置「功能入口与特权（只读）」页显式按钮与列表展示，仅在宿主声明可用时可点，规范化/去重/上限与错误降级均有测试）；`flutter test` **223/223**、Android 单测/构建/lint 通过。**未完成**：其余只读方法客户端 UI、交互/受保护端点、设置主页工作区/权限/模型子页、剪贴板/主题、分块下载 UI、SAF、`read_image`、P1/P2 剩余入口、Keystore 与 G5 验证矩阵。

**M5 实施进展（2026-12-17 续十四，G5 未关闭）**：Android 新增后台回合完成/失败原生通知（独立渠道与通知 id，按 sessionId/lastSeq/error 去重；仅后台且无待处理交互时触发，新回合/切会话清理；与待审批通知分流）；Android 单测/构建/lint 通过。**未完成**：设置主页工作区/权限/模型入口、剪贴板/主题策略、分块下载 UI、SAF、`read_image`、特权交互/受保护端点、Keystore 与 G5 验证矩阵。

**M5 实施进展（2026-12-17 续十三，G5 未关闭）**：特权 BFF 正式挂入统一 v1 路由（`/api/mobile/v1/privileged/*`），新增 `createGatewayPrivilegedMethods` 仅对已由旧 host-bridge 钉死 wire 形状的只读方法（`llm.listProviders`、`agentPreset.read`、`settings.read`）做 gateway 适配并携带 `peer`/`signal`，未确认的交互/受保护方法保持 `absent` 不猜测；capabilities 的 `privilegedStates` 与 `surfaceStates.privilegedSurfaces` 改为由 BFF 服务派生（显式诊断覆盖优先）；`npm run test:v1` **325 pass / 0 fail**。**未完成**：交互/受保护端点真实 wire、Flutter/客户端实际调用与 Keystore 封装、P0/P1/P2 真实入口、分块下载 UI、SAF/`read_image` 与 G5 验证矩阵。

**M5 实施进展（2026-12-16 续四，G5 未关闭）**：`privileged.js` 与 `diagnostics.js` 保留；新增 `privileged-bff.js` 固定端点映射（只读/交互/最高档，`llm.balance`/`command.execute` 不复活）、`/api/mobile/v1/privileged/*` E2EE 路由、admin+6 步 hook+确认+requestId+审计、余额快照投影与共享激活门禁重放。**未完成**：Keystore 封装、Flutter/Android 实际调用与设置子页、P0/P1/P2 真实入口、通知/无障碍/矩阵与 X19–X30。详见 [`docs/evidence/p04-m5/README.md`](../evidence/p04-m5/README.md)。

**G5 退出检查**

- [x] `surfaceStates`/`privilegedStates` 只读且全键呈现正确，不可达降级 `absent`（宿主派生、Android 透传、Flutter 只读页与入口降级测试通过）。
- [x] P0 五项可用；`session/create` 客户端必带 `workspaceId`；无工作区给引导（宿主保留 `cwd` 二选一契约，移动客户端不再发送/提供默认目录入口）。
- [x] P1 只读面板复用单一事件流/无新订阅；历史分页 `loadOlder` 50 / `loadThrough` 200 按 seq 同 fold 去重，无自造 `since`/游标世代。
- [x] P2 设置子页/原生通知/本地主题与剪贴板可用；桌面专属不对齐；其余 `ui-*` 登记 `absent`、不回填 `surfaceStates` 键、不新增能力位/等价入口。
- [x] 三档白名单/逐方法 scope/二次确认/审计/余额快照 `supported:false` 占位通过；`llm.balance` 不复活、`command.execute` 不入三档不设时限；`credentials.set` 与交互档真实宿主 wire 按证据豁免登记（不记为通过，待上游签名冻结/M6 复验）。Keystore 设备凭据封装沿用模拟器验收，真机验收豁免至 M6。
- [x] X19–X30、A19–A30 相关项通过或按明确豁免登记（A21/X27 交互/凭据真实宿主 wire 与真机/整机矩阵豁免至 M6/后续）；启动动画与既有视觉基线无回归（Flutter 261 测含 golden/语义/启动测试）。

---

## 10. M6：发布列车、全量门禁与切换

**目标**：把发布列车、兼容边界、全量 F/A/J/X 门禁、迁移与切换收口为可发布、可回滚的整套交付。**入口**：G1–G5 通过（或明确豁免）。

| ID | 工作包 | 交付物与验收 | 主要依据 |
|---|---|---|---|
| M6-01 | 发布 manifest 与 `releaseId` | manifest 字段：组件版本、`dsh --version` peer 范围/精确版本豁免、`cookieMaxAgeDays=30`、`runtimeClosureHash`、`cliAssetsHash`、Node 引擎 AAR/rootfs/伴生件/ABI、`appVersion`/`contract`/`minApp`/`features` 交集；不可变规则与 `caseId` 约定 | §10、§12、N-05、X4/X14/X46/X50 |
| M6-02 | 批次状态与三方比对 | ①′ CONTRACT/BFF_VERSION/向量/manifest/闭包一致性冻结前置；发布期鉴权缺失整列拦截；整列回滚与 6 步失败收敛；自动回滚触发器（换代 404≥3/401 超基线 2 倍/`cliChecksumFailRate` 超阈值）；不产生新列车号/不产生新 `CONTRACT` | §8.4、§10.1、U4/U22、F25、X30/X57 |
| M6-03 | 版本倾斜与资产纪律 | skew window 内契约只增不删、废弃字段 ≥2 个 `releaseId`、资产不因 APK 倾斜回退不热更、三方一致性照常执行、超窗只告警不断连不清凭据；资产目录整目录恢复权限 0700/0600 | §4.10.3、D-77、X50/X57 |
| M6-04 | 升级/回退与数据迁移 | 0.5.6 → 新形态迁移：设备/身份/凭据/配置/会话/归档的相容或重配对流程；备份/恢复脚本与操作手册；回退到旧实现的步骤；不静默清数据；演练记录 | 立项书 M6、ADR-2 |
| M6-05 | 全量门禁自动化 | F15–F28、A19–A30、J9–J20、X1–X60 逐项登记状态/证据/豁免；机读线 schema 与宿主 JSON 字段校验；门禁 ①′–⑧；`caseId` 维度（edition/surface/privilege/channel/panel/bootstrap）；CI 与本地脚本 | §10.1–§10.4、附录 B |
| M6-06 | 真机与灰度矩阵 | 八类门禁 ⑦ 矩阵：真机六链路+稳定性四件套、本地 edition 矩阵、功能对齐、特权集、外部通道、登录面板、自举扫码、首次运行/CLI；记录实测/模拟/跳过；灰度四指标与渠道比例 | §10.1 ⑦⑧ |
| M6-07 | 文档与检查清单闭环 | 总纲 v2.0 终版；排障 §11 全部分支；B.1–B.9 逐项勾选；README/完整开发/APK/宿主/CLI/迁移手册同步；增补条文标“已并入”后归档；许可证/第三方声明更新 | §11、附录 B |
| M6-08 | 切换与发布就绪 | 发布候选构建与 `tools/verify-release.sh`/manifest 校验；安全卫生扫描（无个人信息/凭据/密钥/`-k`）；旧实现归档策略；发布说明与回退包；对外发布待用户明确确认 | 全量门禁、治理规则 |

**M6/G6 收口（2026-12-18 续十一，纯模拟器范围，明确豁免）**：用户决定 M6 按纯模拟器范围收口、暂不构建发布候选、模拟器验证通过后归档（条件已满足）、GitHub Release 仅候选通过后授权（当前无候选）。在 AVD `zcode_test`（Android 15 x86_64）复验：安装 debug/androidTest 后运行全部 5 个 instrumentation 测试类共 **11/11 通过**（Alerts/CredentialStore/QrDecode/LanDiscovery/LocalHostService），`dev.dsh.mobile/.FlutterMainActivity` 冷启动成功（Top resumed，无 FATAL）；测试侧修复异步通知有界等待，headless emulator 需连接 AndroidWifi 后 NsdManager 才注册成功。台账更新为 **pass=72 / waived=26 / skipped=0**（F25/A29 按纯模拟器范围明确豁免，不记为通过），门禁 ①′/⑥/⑦/⑧ waived、⑤ pass；`gray-matrix.md`/`checklists.md`/`switch-archive-plan.md`、追踪矩阵、根 README、docs 索引与迁移索引同步为 M6/G6 条件通过（纯模拟器范围，明确豁免）。物理归档与发布候选/切换/对外发布仍未执行。

**M6 实施进展（2026-12-18 续十，M6 首轮，G6 未关闭）**：新增 `scripts/release-manifest.mjs`（`compute-release-id` / `verify-manifest` / `verify-triple` / `lifecycle` / `rollback` / `skew`，只输出决策字段）与 `test/mobile-v1/release-manifest-cli.test.js`（5 例）；`tools/verify-release.sh` 新增 `--manifest FILE` 接入 manifest schema/版本匹配校验并冒烟验证（现有缺省构建未注入源码地址，不是合规候选）。新增 [`docs/evidence/p04-m6/gray-matrix.md`](../evidence/p04-m6/gray-matrix.md)（门禁 ⑦ 八类矩阵节点与门禁 ⑧ 灰度四指标/渠道比例/换代率/回滚触发器定义，真实设备/账号/灰度均标待执行）、[`checklists.md`](../evidence/p04-m6/checklists.md)（B.1–B.9 逐项核对，未执行/豁免不记为通过）、[`switch-archive-plan.md`](../evidence/p04-m6/switch-archive-plan.md)（发布候选/回退包/切换/旧实现归档策略，均待用户确认执行）；同步迁移索引、根 README、docs 索引、M6 证据 README。M0–M5 台账状态保持 pass=72 / waived=24 / skipped=2（仅 F25、A29 待 M6 实际发布批次）。

**M6 实施进展（2026-12-16 续四，G6 未关闭）**：`release-manifest.js`、`release-train.js` 与 `contract/shared/release-manifest.schema.json` 保留；新增 `migration.js` + `scripts/migrate-mobile-v1.mjs`（legacy 巡检摘要/设备与 identity 合并迁移/冲突拒绝/0600/0700/不改动 legacy/票据不迁移告警/配置映射丢弃凭据文件引用/备份快照与恢复，CLI `plan|migrate|backups|rollback`）。**未完成**：全量 F/A/J/X 与真机/灰度矩阵、实际发布列车批次、迁移真机演练、旧实现归档、发布候选构建/安全卫生终审与对外发布（需用户明确确认）。详见 [`docs/evidence/p04-m6/README.md`](../evidence/p04-m6/README.md)。

**G6–G8 退出检查**

- [x] ①′ 三方比对、整列回滚、自动触发器、倾斜窗口资产纪律与发布清单测试通过（纯模拟器范围：库级/CLI 测试通过；实际发布批次豁免）。
- [x] F15–F28、A19–A30、J9–J20、X1–X60 全量有状态、证据可追溯；未执行/豁免逐项说明（台账 98 项：72 pass / 26 waived / 0 skipped；F25/A29 明确豁免）。
- [x] 全量真机/模拟器矩阵与证据归档；无“未执行写成通过”（纯模拟器范围：AVD Android 15 x86_64 仪器测试 11 例 + 首页冷启动通过；真实设备/账号/外部通道/灰度明确豁免且未写成通过）。
- [ ] 旧 0.5.6 → 新形态升级与回退演练通过；数据不丢失（**明确豁免（纯模拟器范围）**：本地迁移隔离演练与模拟器仪器测试通过；真机覆盖安装/旧 host-plugin 实际回退启动/重配对未执行，不记为通过）。
- [x] 文档闭环、附录 B 检查清单闭合、合规与脱敏扫描通过；2026-12-19 按用户授权已完成发布候选构建/核验与 GitHub Release `v0.5.6` 发布（纯模拟器验收口径不变；物理归档待实际切换）。

---

## 11. 验证与证据计划

### 11.1 门禁层次

| 门禁 | 内容 | 执行阶段 | 证据目录（约定） |
|---|---|---|---|
| G0 规格完整性 | 总纲 v2.0 §12 并入、追踪矩阵、附录 B、ADR | M0 | `docs/evidence/p04-m0/` |
| G1 官方契约 | `/api/`、双下行、`RpcReceipt`/`details`、v1、能力位、错误/脱敏 | M1 | `docs/evidence/p04-m1/` |
| G2 安全/配对/自举 | 6 步验签、Cookie/续期、证书固定、QR/设备库、面板、自举/CLI | M2 | `docs/evidence/p04-m2/` |
| G3 文件/稳定性 | 分块传输、四层连接、审批/排队、推送/外部通道消费、预算 | M3 | `docs/evidence/p04-m3/` |
| G4 本地 edition | 引擎/闭包、Provider、双键/切换/LMK/覆盖/卸载/导出 | M4 | `docs/evidence/p04-m4/` |
| G5 入口/特权 | surface/privileged、P0/P1/P2、三档白名单、客户端收口 | M5 | `docs/evidence/p04-m5/` |
| G6 发布列车/全量 | manifest/闭包/回滚/倾斜窗口、全量 F/A/J/X、真机矩阵 | M6 | `docs/evidence/p04-m6/` |
| G7 工程门禁 | contract/宿主/Flutter/Android/lint/release 核验 | 全程 | CI 日志 + 阶段证据 |
| G8 安全卫生 | 无个人信息/真实凭据/密钥；TLS 不降级；无未确认发布 | 全程 | 扫描与评审记录 |

### 11.2 追踪矩阵口径

- 总表列：`条文/断言 → 总纲章节 → 门禁/判定线 → 自动化或手工 → 实现位置 → 状态（未开始/进行中/通过/阻塞/豁免）→ 证据路径`。
- 必覆盖：U1–U27、OA-01…OA-14、ED-01…ED-08、N-01…N-30、§4.5–§4.10、§5.4 十项、F15–F28、A19–A30、J9–J20、X1–X60、D-01…D-80、G1–G10、B.1–B.9。
- 断言与机读字段必须一一映射；字段缺失按该判定线未通过处理，不静默置 true；`trustDowngrade==false` 保留为唯一否定式。
- `caseId` 带 `releaseId`；位置字段/维度按 §10.4 使用 `edition`、`surface`、`privilege`、`channel`、`panel`、`bootstrap`。

### 11.3 证据纪律

1. 每阶段结束提交/保存：命令、版本/commit、环境、耗时、原始输出或摘要、失败/跳过项与原因。
2. 真实设备项必须记录设备/模拟器、系统版本、网络条件、操作步骤与结果；无设备写 `skipped: true` 并保留待办。
3. 禁止把临时跳过写成通过；不允许只凭文档宣称门禁通过。
4. 证据文件不得含个人信息、真实凭据、Cookie/token、原始配对票据、设备密钥或用户家目录绝对路径。

---

## 12. 依赖、待决策项与风险

### 12.1 外部依赖与待用户确认

| 项 | 需求时点 | 当前状态 | 处理建议 |
|---|---|---|---|
| 上游完整规格书/版本/commit | M0-01/M0-04 前 | 代码基线已锁 `v0.5.183`；**上游完整规格底稿未找到/未入库** | 不编造章节；已按用户授权用增补条文 + 本地代码基线合并重写总纲 v2.0 并登记缺口；取得底稿后按追踪矩阵复核 |
| 上游插件源码基线与许可证 | M0-06/M1-01 前 | 已核对 `v0.5.183` / `403f1717` MIT；ADR-1 已采纳根包名 fork 方案 | 已导入根目录（`LICENSE.upstream`、`docs/upstream-plugin/` 保留）；见 `docs/evidence/p04-m0/baseline.md` 与 `docs/evidence/p04-m1/README.md` |
| 认证路线（ADR-2） | M0 评审 | 已采纳方案 C | 官方 6 步验签/Cookie 为主，E2EE/Keystore 作为可选上层载荷加密；旧 0.5.6 兼容到 M6 显式迁移/重配对；设备库重建 |
| 桌面配对面板去留 | M0 ADR-4 | 已采纳：保留至 M6 | 旧桌面面板与 §4.7 localOnly 登录面板并行独立；M6 切换后再归档 |
| 本地 Host edition 分发渠道 | M0 ADR-3 | 已采纳方案 A（侧载/企业优先，M4-01 可行性门先验） | Node 引擎 AAR/rootfs/伴生件 + `:bg` + Android Provider；Play/W^X 风险登记；POC 仅临时 |
| provider 测试账号/设备 | M2/M6 面板与通道矩阵 | 未提供 | 不影响默认扫码路径；可先用离线/模拟夹具，矩阵标注待实测 |
| 真机/模拟器矩阵 | M4–M6 | 部分可用 | 沿用 W11 持续项，按阶段收集设备证据 |
| 生产签名与对外发布 | M6/每次发布 | 密钥在仓库外 | 按既有签名流程；每次对外 Release 仍需用户确认 |

### 12.2 主要风险与应对

| 风险 | 触发信号 | 应对 | 责任阶段 |
|---|---|---|---|
| 上游规格/代码无法获得或版本不符 | M0-01 无法锁定 | 代码基线已锁；上游完整规格缺失按缺口登记并采用合并版总纲，取得后复核；始终不编造章节 | M0 |
| 总纲并入出现悬空引用/部分口径 | 追踪矩阵红项、B.9 不通过 | 按 §12 唯一性定位与 G1–G10 原子并入；未通过不进入 M1 | M0 |
| 认证迁移造成旧设备不可用 | ADR-2 兼容矩阵出现断点 | 保留回退路径/迁移重配对工具；在 M2 做旧端联合测试；不静默清数据 | M0–M2 |
| 本地 Node Host 分发受限 | ADR-3/真机出现 W^X、动态加载、体积或渠道阻断 | 先做可行性门禁与渠道决策；如实登记风险；不宣称已沙箱/可上架 | M0/M4 |
| 上游版本漂移或外部通道变化 | 上游发布新版本、provider API/配额变化 | 锁定基线；provider 仅发现/采用/发布不内嵌 SDK；变更走新 `releaseId`；保留多通道降级 | M1/M2/M6 |
| 多阶段范围膨胀 | 阶段退出长期拖延、证据不齐 | 以 M0 追踪矩阵拆最小可验收切片；阶段门禁未过不扩张范围；保留旧 0.5.6 回退 | 全程 |
| 旧功能回归或测试丢失 | 旧门禁数量/夹具下降无解释 | 每阶段保留旧/新对照；删除断言需明确替代与评审 | 全程 |
| 隐私/凭据外泄 | 日志/二维码/诊断包/面板扫描命中 | 单一 tap 白名单、静态/动态扫描、专门负向测试；泄露即阻断阶段 | 全程 |

---

## 13. 近期执行队列（M0 启动包，已完成记录）

1. **立即（无外部依赖）**
   - [x] M0-02 细化资产清单：将 §2.1 展开到文件/端点/字段/测试清单，形成迁移映射表（`docs/evidence/p04-m0/asset-inventory.md`）。
   - [x] M0-03 建立追踪矩阵骨架：从增补条文 §1/§10/§12 抽取 U/OA/ED/N/D/F/A/J/X 条目，预填落点与负责阶段（`docs/migration/p04-traceability-matrix.md`；80 D / 60 X / F/A/J / G / B）。
   - [x] M0-10 门禁骨架：定义 `docs/evidence/p04-m0/` 与追踪矩阵检查方式（`tools/validate_traceability.py` + CI `contract` job 步骤）；登记现有 0.5.6 基线门禁为“必须保持可跑”。
   - [x] M0-06/07/08/09 ADR 定稿：ADR-1…4 已采纳（`docs/migration/adr-*.md`），默认路线与残余见证据。
2. **需先取得/确认的输入**
   - [x] M0-01 代码基线锁定：`upstream/main`=`403f1717` / `v0.5.183`（MIT）；旧 `feat/mobile-v1` 记为参考。
   - [x] M0-01 上游完整规格底稿：**仍未获得**；已登记缺口，按用户授权用合并版总纲推进（未编造），后续取得再复核。
   - [x] 用户 2026-12-16 授权“全做完，最后审核，拿不准的再找我”，ADR-2 方案 C、ADR-3 方案 A、面板保留至 M6 等默认路线生效。
   - [x] M0-04 总纲 v2.0 合并版重写并入并回填矩阵。
3. **M0 退出评审**
   - [x] G0 条件通过，证据归档于 `docs/evidence/p04-m0/`；已更新状态并进入 M1。
   - [x] M1 上游导入与库级基线已落地，详见 `docs/evidence/p04-m1/README.md`（部分完成，未完成项如实登记）。

> 说明：M0 计划中的追踪矩阵、证据骨架与 ADR 均为可交付文档/夹具，不改变 0.5.6 生产行为；涉及上游源码引入与代码迁移从 M1 开始。

---

## 14. 变更记录

| 日期 | 变更 |
|---|---|
| 2026-12-16 | 初稿 v1.0：依据立项书与修订版增补条文编制 P-04 详细落地计划；拆解 M0–M6 工作包、退出检查、追踪矩阵口径、验证与证据计划、外部依赖/待决策/风险与 M0 启动队列；建立 `docs/evidence/p04-m*` 证据目录约定 |
| 2026-12-16 | v1.1 M0 首批落地：锁定上游代码基线 `v0.5.183`/`403f1717`（MIT，规格底稿仍缺）；完成资产清单初版；建立追踪矩阵骨架；起草 ADR-1…4；新增 `tools/validate_traceability.py` 并接入 CI；创建 `docs/migration/` 与 `docs/evidence/p04-m0/`；M0-04 保持阻塞 |
| 2026-12-16 | v1.2 M0-05 契约基线设计草案 v0.1（契约布局、官方 `/api/`、v1 端点族、`capabilities`/错误/脱敏/门禁 schema、契约迁移对照）；补充官方宿主本地参考基线与术语差异记录；待 M0-04 冻结上游枚举/方法全集 |
| 2026-12-16 | v1.3 M0 完成/G0 条件通过：ADR-1…4 采纳、总纲 v2.0 合并版重写并回填追踪矩阵；M1 导入上游 v0.5.183 与参考 `lib/mobile-v1`，新增官方信封/诊断/错误/脱敏/manifest/自举资产/官方 Cookie 库级基线，v1 测试 186 通过、上游主套件 4509 tests / 4465 pass / 0 fail / 44 skipped；M1 其余项与 M2–M6 继续 |
| 2026-12-16 | v1.4 推进 M1–M6 库级基线：新增配对/设备库/自举状态机/CLI 命令面/分块传输/审批队列/本地 edition/特权门禁/发布列车模块与目标契约目录/校验器；`npm run test:v1` 225 pass；`validate_target_contract.py` 通过并接入 CI；M1–M6 阶段门禁仍未关闭，证据分阶段登记 |
| 2026-12-16 | v1.5 记录上游仓库 `WNLUO/dsh-mobile-plugin` 与远端观察（main `0.5.194`/`d0221b5c`，基线仍锁 `0.5.183`/`403f1717`）；信任栅栏真实接入全部 v1 HTTP 路由与本地面板，补 `trustedHosts` 配置、默认端口/`sec-fetch-site`/Origin 校验与 `route-trust-fence.test.js`；`npm run test:v1` **229 pass / 0 fail**；M1–M6 阶段门禁仍未关闭 |
| 2026-12-16 | v1.6 按用户决定将原 v2 统一并入 v1，并剔除旧 v1 路由/回退（`lib/impl.js` 不再挂载旧 mobile-api，`/api/mobile/v1` 仅由统一 v1 注册）；能力端点门禁、激活窗口共享门禁接入路由与蓝绿生命周期；`npm run test:v1` 234 pass / 0 fail；`npm test` 4503 tests / 4459 pass / 0 fail / 44 skipped + e2e 通过；`host-plugin` 151 pass / 0 fail；详见 M1 证据 |
| 2026-12-16 | v1.7 补全并验证工具链：`source tools/env.sh` 后 Go `gateway`/`android/tailnet-go`/`tailcat-host` 全包通过（修复内置 DERP IPv6 假死连接导致的会合偶发超时与配对集成测试冷启动抖动）；Flutter `analyze` 0 issue / `test` 209/209；Android 单测/lint/`:app:assembleDebug` 通过；均为现有基线回归，P-04 客户端/本地 edition/真机矩阵仍未实现 |
| 2026-12-18 | v1.14 M1 收口：RTC/ingress 全链 E2E、旧能力 224 路径归属矩阵与运行时不可达测试、`events.host` 不进 APK 边界测试；`npm run test:v1` 383 pass / 0 fail；G1 条件通过（官方 53 方法基线已从 GitHub 上游快照 `a2981207…` 补录；统一 v1 能力位命名待目标底稿），G2–G6 未关闭 |
| 2026-12-18 | v1.15 能力位决议：冻结 28 项已发布名称（`contract/v1/features.json` + `lib/mobile-v1/features.js`），默认 23 项/动态 `p2p`/映射 `sessionRepair→stream`/分阶段 `queue,push,pluginGroups`；补 `/connection` 与 `/connection/rehandshake` 路由及门禁 `details.missing`；`features.test.js` + 连接端点测试；`npm run test:v1` 389 pass / 0 fail；M1 完成、G1 通过，G2–G6 未关闭 |
| 2026-12-18 | v1.16 M2 宿主侧 `/connect`：`official-cookie.js` 区分 browser v1/API v2 签名 Cookie，新增 `authorizeConnectDecision`/`verifyApiCookie`（interactions 默认 `none` 仅 `answer`/`none`，非法 400、token/方法/host 401 且不发布，成功 302 `./api/remote.mux`）；`official-host`/`local-host`/`local-engine` 接线 `/connect` 与 API Cookie 下行认证；补负例/集成测试；`npm run test:v1` **394 pass / 0 fail**；G2–G6 未关闭 |
| 2026-12-18 | v1.17 M2 Android 连接库 `/connect`：新增 `OfficialConnect.kt`（禁重定向交换、302/Location/单 Cookie/HttpOnly/SameSite=Strict/Path/basePath/Max-Age/host-only/Secure 校验、`apiUrl`/`muxUrl`），`LocalEngineExchange` 改走 `/connect` 后探测 `/api/`；新增 `OfficialConnectTest` 5 例、`LocalEngineExchangeTest` 2 例；Android `:core:net` 20 tests（1 skipped）与 `:app` 单测通过；G2–G6 未关闭 |
| 2026-12-18 | v1.18 M2 TLS 模拟夹具：新增私有 CA/有效叶/过期叶测试证书，`TlsPinning` 支持注入 TrustManager，`TlsPinningSimulatorTest` 4 例真实 TLS 握手验证匹配/失配/过期/不受信任 CA；Android `:core:net` 24 tests（1 skipped）、`:app` 80 tests 通过；真机/模拟器矩阵仍未做，G2–G6 未关闭 |
| 2026-12-18 | v1.19 M2 全字段安全扫描：新增 `security-field-scan.test.js`（二维码白名单/零凭据/`rotates:true` 排除；诊断日志/摘要 §9.3 全字段 0 泄漏），更新 X41/X45 宿主侧进展；`npm run test:v1` **396 pass / 0 fail**；G2–G6 未关闭 |
| 2026-12-18 | v1.20 G2 通过/M2 完成：Cookie 同验签续期（保留 jti/operatorId、失败关闭）；`g2-flow.test.js` 无外部账号自举→扫码→`/connect`→ready 全链；DeviceStore AES-256-GCM 静态加密/迁移与篡改/缺钥 fail-closed 测试；rootfs 闭包补 `official-rpc-map.js` 并加闭包守卫；模拟器 `LocalHostServiceTest`（真实 Node `/connect`）与 `CredentialStoreTest`（Keystore 加密/旧 blob 迁移/损坏清空）通过；`npm run test:v1` **404 pass / 0 fail**、`:core:net` 24（1 skipped）、`:app` 80；追踪矩阵与 M2 证据更新；G2 通过、G3–G6 未关闭 |
| 2026-12-18 | v1.22 G3 通过/M3 完成：配对面板 zh-CN/en 本地化与 `Accept-Language` 回退；诊断包 doctor 输出扫描；Android `ExternalChannelTest` 2 例；`AlertsInstrumentedTest` 在 Android 15 模拟器经真实 `NotificationManager` 验证双通道通知/去重/前台取消/pending 抑制 2 例；Flutter 权限一次请求/拒绝不改 phase 测试；模拟器冷启动无崩溃；`npm run test:v1` **413 pass / 0 fail**、Flutter **252/252**、Android 单测与 instrumentation 通过；追踪矩阵/ledger/M3 证据更新；G3 通过、G4–G6 未关闭 |
| 2026-12-18 | v1.23 M4 完成/G4 通过（含明确豁免登记）：Provider Cordis 挂载与七契约透传、深链 edition/instance 回落、逐键配置缺失、闭包 36 文件完整性校验；`npm run test:v1` **418 pass / 0 fail**、Flutter **253/253**、Android 单测/lint/debug/androidTest/release 构建与模拟器 `LocalHostServiceTest` 通过；release APK 133,435,457 字节 SHA-256 `3d6c5917fd2f9f546086d20d3c3809b611455b33156c4e08eefbbda67ec3bed5`；真机/渠道/完整上游闭包/真实 SAF/双活 UI/POC 设备启用等登记豁免，G5/G6 未关闭 |
| 2026-12-19 | 发布执行（用户批准当前公开仓库源码地址并指示发布）：注入 `DSH_SOURCE_URL` 构建 `0.5.6 (12)` 候选；`verify-release.sh --source-url ... --version 0.5.6 --version-code 12 --json` 通过（133,435,457 B，SHA-256 `6c8971478c40f8ca73153f5f7e8c0d278c9b2ec40f74d343c0e32b8448de11aa`，v2+v3，zipalign，源码地址存在）；卫生扫描 1551 files / 0 findings；契约/追踪/门禁校验通过；推送 tag `v0.5.6`（构建源提交 `e90b5c02`）并创建 GitHub Release `DeepSeek Harness 0.5.6`、上传 `dsh-mobile-0.5.6-arm64.apk`，远端 digest 与本地一致；纯模拟器豁免口径不变，真机/账号/外部通道/灰度/F25/A29 实体批次与物理归档未执行、不声称通过 |
| 2026-12-18 | v1.25 M6 完成/G6 条件通过（纯模拟器范围，明确豁免；用户决定）：发布 manifest/发布列车校验 CLI（`scripts/release-manifest.mjs` + 5 例测试）与 `verify-release.sh --manifest`；AVD `zcode_test` Android 15 x86_64 仪器测试 11/11（Alerts/CredentialStore/QrDecode/LanDiscovery/LocalHostService）与 `FlutterMainActivity` 冷启动通过；台账 pass=72 / waived=26 / skipped=0（F25/A29 明确豁免）；`gray-matrix.md`/`checklists.md`/`switch-archive-plan.md` 与索引同步；真实设备/账号/外部通道/灰度/发布候选/物理归档/对外发布按明确豁免或暂缓，不记为通过 |
| 2026-12-18 | v1.24 M5 完成/G5 通过（范围限定，明确豁免登记）：P0 客户端工作区强制/引导、P1 反馈/定时任务/技能目标/工作流/LSP/tool-cordis/read_image 面板与 `loadThrough(seq)` 200 同 fold 去重、P2 设置子页/通知/本地主题剪贴板、`surfaceStates` 入口降级、特权三档 BFF/客户端只读与余额快照 `supported:false` 弱化占位；`npm run test:v1` **425 pass / 0 fail**、Flutter `analyze` 0 issue / **261/261**、Android 单测/lint/debug/androidTest/release 构建通过；release APK 133,435,457 字节 SHA-256 `b063c17b2997c991eb1ce0decd84258ffc4b89569c6e93b70a185dec381257f1`；交互/凭据真实宿主 wire、真实账号/外部通道与真机/整机矩阵登记豁免，G6 未关闭 |
| 2026-12-16 | v1.7 补宿主侧接线：官方 `/api/` 桥接 + Cookie 兑换 + 双 WS 下行；设备库硬化/上限 16/单调钟/撤销清票/面板与 CLI 同票据；`targetKey`/tree/preview/attach 与 `/files/chunks`/`complete` 真实路由；provider 五态/三通道/`linesRevision`/localOnly 面板；bootstrap 文件运行时 + 六命令可执行 CLI；privileged BFF 固定端点；本地 Host session；0.5.6 迁移/备份恢复脚本；设备/插件 handler 级 `requestId` 重放；`npm run test:v1` **270 pass / 0 fail**；G1–G6 仍未关闭，详见各阶段证据 |
| 2026-12-17 | v1.13 补齐宿主侧流 baseline：跨会话审批总数 `pendingApprovals`（提问不计入）、水位不匹配时 `cursorState=stale` + `stale-cursor` 帧及契约/夹具/测试；新增 `locale.js`（`Accept-Language` q 排序、BCP-47 逐级回退、默认 locale）并接入插件清单本地化与按 locale 缓存；`adopt-registry` 覆盖 ingress/Cloudflare/mDNS/RTC 四门沿用/重建/禁用并修复 ingress 在 listen 前 `stop()` 残留句柄；`createAuditLog` 接入 CLI 审计并保证审计不留存短于诊断日志；`npm run test:v1` **302 pass / 0 fail**；G1–G6 未关闭 |
| 2026-12-17 | v1.12 新增宿主诊断日志策略 `log-policy.js`：单一脱敏 tap 后写 0600 JSONL、默认 1 MiB × 3 文件轮转与 7 天保留清理、固定 UTC+8 ISO 时间戳、超限截断；`bootstrap-runtime.js` 将自举状态/失败分类写入诊断日志；补 `log-policy.test.js` 5 例；`npm run test:v1` **294 pass / 0 fail**；locale 回退/无障碍与客户端运行时预算仍未完成，G1–G6 未关闭 |
| 2026-12-17 | v1.11 实际 `DeviceStore` 按 `(edition,instanceId)` 双键分区：稳定哈希分区文件、信封校验错键拒绝、默认实例从 identity/config 解析、迁移/备份恢复写读分区文件并兼容旧 v1 `devices.json`；补 remote/local 同 instanceId 隔离与迁移分区用例；`npm run test:v1` **289 pass / 0 fail**；OS 凭据存储/Keystore 引用、TLS 固定/旧认证迁移与真机矩阵仍未完成，G1–G6 未关闭 |
| 2026-12-17 | v1.10 补齐宿主侧写 handler 级 `requestId` 重放：sessions 创建/提示（缺省回退 `clientMessageId`）/取消/停止/重命名/模型选择/上传/工作区附件/置顶/归档、plugin-content stop、terminals 创建/输入/关闭、workspaces attach；仅成功结果重放一次且失败不缓存，重放带 `replayed:true`；补 handler-write-replay 与 stats-terminal 用例；`npm run test:v1` **288 pass / 0 fail**；G1–G6 仍未关闭 |
| 2026-12-16 | v1.9 合并 `approval-state.js` 与 `interactions.js` 单一 pending broker：按 `rpcId` 唯一、TTL/归档 `approval/expired`、`resolved` 全设备收敛、提问独立计数、队列 generation 保留；作答路由默认 `answererState=stub` 返回 `409 not-pending` 只读拒答，仅显式 `diagnostics.answererState=available` 放行；补 `contract/events.schema.json` 的 `approval/expired` 与夹具；`npm run test:v1` **286 pass / 0 fail**；G1–G6 仍未关闭 |
| 2026-12-16 | v1.8 补宿主侧 provider 运行时与 ingress 信任边界：`provider-runtime.js` 从公开 relay/Cloudflare door/Tailscale 私网接口发现并采用线路（凭据文件不读、第三方客户端不内嵌/不启动、仅 ingress 开启发布、revoked/degraded/authorizing 不被覆盖、online 通道刷新幂等），`mountMobileV1` 接入 capabilities/panel 读取；修正直建回退丢 provider lines、Cloudflare door 去重丢 channel 与解绑漏发；补面板五类错误/ACTIVATING/凭据零外泄/外部通道经 ingress 进入信任栅栏集成测试；`npm run test:v1` **280 pass / 0 fail**；另新增 `cloudflare.edgeIpVersion`（`auto|4|6`，默认 `auto`，同步迁移映射与配置指纹）修复 WSL 上 cloudflared 自动选 IPv6 边缘失败退出；真实 Cloudflare 公网端到端因当前 WSL TLS Client Hello 超时记为 pending，未记为通过；G1–G6 仍未关闭 |
