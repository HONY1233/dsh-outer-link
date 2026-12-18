# DeepSeek Harness 总体规格书对齐整理

> **状态**：整理稿（2026-12-16），待拍板后迭代为正式方案；**后续改判（2026-12-16）：D1=A 已废止**，用户决定“转向上游，引入，立项”，改走 D1=B（上游架构迁移）并立项 P-04，见 [`DeepSeek-Harness-上游架构迁移立项书.md`](../plan/DeepSeek-Harness-上游架构迁移立项书.md) 与 [`DeepSeek-Harness-规格增补条文.md`](../spec/DeepSeek-Harness-规格增补条文.md)。本稿保留为历史对齐记录。
> **输入**：外部《DeepSeek Harness 插件与 APK 总体规格书》（尚未入库，以下称“总纲”）
> **对照基线**：`main` @ `e40618ec`，应用版本 `0.5.0 (7)`；工作区含未提交的 0.5.0 连接/布局改动
> **用途**：先把“总纲、现有文档、当前代码”三套口径对齐，再基于结论迭代方案。本稿不改代码。

---

## 0. 一页结论

1. **总纲不是现状描述**：它描述的是“在 `dsh-outer-link 0.5.177` 上做薄 fork、v2 放进 `lib/mobile-v1/`、v1/v2 共存、四门 adopt + 蓝绿分派”的目标架构；仓库实际是**独立 `host-plugin/`（`dsh-mobile-gateway`）+ v2-only APK**，且已推进到 0.5.0。
2. **文档层已出现分叉**：仓库内的《插件集成方案 v4》也写了薄 fork 路线，但代码没有按它落地；多份 0.3.0/0.4.0/0.5.0 方案仍标着“方案待确认”，与已实施事实不符。
3. **可先无争议修正的差异只有几项**：quick tunnel URL 不应进入配对二维码；`cloudflare.protocol` 措辞分层说明；文档状态与版本基线数字。
4. **必须先拍板的是三件事**：宿主形态（独立插件 / 薄 fork）、桌面配对面板去留、总纲与现有文档谁做总入口。这三项决定后续方案怎么迭代。

---

## 1. 当前基线

| 项 | 现状 |
|---|---|
| 分支 / 提交 | `main` @ `e40618ec`（0.4.0 发布记录） |
| 工作区 | 大量未提交修改：Android、Flutter、contract、host-plugin、README 等（0.5.0 连接稳定性与界面布局改动） |
| 应用版本 | `0.5.0 (7)`（`android/app/build.gradle.kts`） |
| 宿主形态 | `host-plugin/`，包名/Cordis 模块 `dsh-mobile-gateway`，DSH 桌面插件 bundle（`dsh.bundle.patch` + `dsh.client`） |
| 协议 | `/api/mobile/v1`；`features` 在 `host-plugin/src/index.js` 默认 25+ 项；无 v1 业务路由 |
| 宿主线路 | `installCloudflare` / `installRtc` / `installIngress` / `startDiscovery` 均在 `apply` 内经 `ctx.effect` 启动 |
| 面板 | 桌面设置面板：`host-plugin/client/client.js`，路由 `/api/mobile-gateway/panel/*`（`panel.js` 的 `PANEL_BASE`） |
| 文档数字（按 README） | Flutter 206 测试 / 12 golden；宿主插件 144；契约夹具通过 |

> 注：上述测试数字来自工作区 README，未提交；若以 `main` 提交为准需重跑门禁确认。

---

## 2. 现有文档盘点与整理建议

建议把根目录方案文档分成三层，避免“计划、方案、现状”混在一起：

### A. 权威现行（唯一事实来源）

| 文档 | 现状问题 | 建议 |
|---|---|---|
| `README.md` | 已是 0.5.0 文案，但依赖未提交代码 | 保留为总索引；整理论证后同步一次 |
| `contract/PROTOCOL.md`、`openapi.yaml` | 随工作区改动，需要和 0.5.0 新增字段复核 | 保留为协议事实来源 |
| `DeepSeek-Harness-0.5.0连接稳定性与工程硬化方案.md` | 状态仍写“方案稿待确认”；0.5.0 代码已大幅落地 | 改为“实施中/已实施”状态；作为 0.5.0 协议与状态机权威 |
| `DeepSeek-Harness-界面布局重构方案-v1.1.md` | 0.5.0 UI 唯一入口，但未入库 | 保留为 UI 权威；入库时补状态 |
| `DeepSeek-Harness-完整开发文档.md` | 原写当前版本 `0.4.0 (6)`；已升至 `0.5.0 (7)` 并补连接/布局摘要（2026-12-16） | 已处理 |
| `DeepSeek-Harness-APK开发文档.md` | 已随工作区更新 | 保留为构建/发布权威 |

### B. 阶段方案（已实施，冻结为记录）

| 文档 | 现状问题 | 建议 |
|---|---|---|
| `DeepSeek-Harness-0.4.0优化方案.md` | 仍写“方案待确认”，但 0.4.0 已由 `708c7a2e` 实现并发布 | 状态改“已实施（0.4.0）”，只留验收记录 |
| `DeepSeek-Harness-下一阶段开发计划.md` | 仍以 0.3.0 为“当前” | 标“0.3.0 历史计划” |
| `DeepSeek-Harness-界面设计方案-v4.md`、`手机端美化开发文档.md`、`矢量动效方案.md`、`插件悬浮窗方案.md`、`插件命名与对齐方案.md` | 已实现，但分散多处且部分链接指向旧版本 | 保留为 0.3.0 专项记录；在总索引注明“已实现，历史对照” |
| `DeepSeek-Harness-移动端开发方案.md` | 日期 2026-12-14，未覆盖 0.5.0 | 要么并入完整开发文档，要么标“截至 0.4.0” |
| `DeepSeek-Harness-移动端开发方案.v1.md` | 原生 Android-only 旧版 | 移入历史归档或明确标注废弃 |

### C. 与现状冲突、需要改写或降级的方案

| 文档 | 冲突点 | 建议 |
|---|---|---|
| `DeepSeek-Harness-插件集成方案-v4.md` | 写的是 fork 上游 + `lib/mobile-v1/` + v1/v2 共存；代码实际是独立 `host-plugin/`，v2-only | 等“宿主形态”拍板后改写为现状或迁移计划 |
| `DeepSeek-Harness-插件开发文档.md` | 描述薄 fork/子模块集成，与独立 `host-plugin` 现状冲突 | 已归档至 `docs/archive/`；现行宿主参考改为 `host-plugin/README.md` 与总纲 |
| （新）总体规格书 | 未入库；多项与当前实现冲突 | 拍板后决定入库位置与定位（见 §4） |

另：`DeepSeek-Harness-手机端美化参考项目与落地方案.md`、`DeepSeek-Harness-界面设计方案.md`（v3）可归为历史参考。

---

## 3. 总纲 vs 当前实现差距矩阵

| ID | 项 | 总纲 | 当前实现 | 类型 | 建议 |
|---|---|---|---|---|---|
| G1 | 宿主集成形态 | fork `dsh-outer-link 0.5.177`，v2 放 `lib/mobile-v1/`，只改 3 个文件 | 独立 `host-plugin/`（`dsh-mobile-gateway`），无 `lib/mobile-v1/`、无 fork | 架构冲突 | **D1 拍板** |
| G2 | 长活资源托管 | `adopt()` 四门、指纹复用/重建、staging/live 蓝绿、`apply` 禁 `listen`/`spawn`、`activationState` | `installCloudflare`/`installRtc`/`installIngress`/`startDiscovery` 都在 `apply` 里经 `ctx.effect` 直接启动；无 `adopt` | 架构冲突（依赖 G1） | 随 D1；若保留独立插件则改写总纲该章 |
| G3 | 面板落点 | 明文“localOnly 网页 + CLI，不进桌面面板” | 桌面面板已实现并有测试：`dsh.client` + `/api/mobile-gateway/panel/*` | 直接冲突 | **D2 拍板** |
| G4 | 面板路由 | `/__mobile_v1/pair` 等 | `/api/mobile-gateway/panel/*` | 命名差异 | 随 D2；若保留现状则改总纲 |
| G5 | v1/v2 共存 | v1 保留，6 能力位属 `/api/mobile/v1/*`，`features[7]` 属 v2 | v2-only；无 v1 路由 | 架构冲突（依赖 G1） | 随 D1 |
| G6 | 二维码线路 | 仅稳定线路，quick URL 不进二维码 | **已修复（2026-12-16）**：Cloudflare 线路输出 `stable` 标记（quick=false / named=true）；`pairingUrls()` 过滤 `stable === false` 及 `*.trycloudflare.com`；面板与 cloudflare 测试已更新，144/144 通过 | 已解决 | 无需再改 |
| G7 | Cloudflare 传输 | 源站 HTTP/1.1 固定，“不可透传 `--protocol http2`” | 插件/profile 已支持 `cloudflare.protocol: http2`（作用于 cloudflared 的 edge 传输，不是源站协议） | 语义冲突 | 核对总纲所指层级；建议区分 `edgeProtocol`（cloudflared）与源站 HTTP/1.1 表述 |
| G8 | 版本基线 | 基线 0.3.0 (4)，目标 0.4.0 (5)，宿主 126 / v2 142 | 0.5.0 (7)，宿主 144 / Flutter 206（工作区） | 文档基线滞后 | 整理文档时统一更新，不改代码 |
| G9 | 协议/能力位 | 6 能力位 + ConnectionSummary 20 字段 + 发布列车 | ConnectionSummary/ConnectionLine/DockSheet/重握手已实现；无发布列车（releaseId/manifest/skewBudget 整列回滚） | 部分缺失 | 确认“发布列车”是否仍要纳入；与移动端当前发布流程差异大 |

已一致、无需改的部分：v2 信封、E2EE/签名/Keystore 边界、配对与多电脑、四层连接健康、插件六区内容与 `others`、会话模式/插件分组、SSE 断线续传与缺口回填、AGPL 源地址注入与 CI 门禁。

---

## 4. 待拍板事项

| 编号 | 决策 | 选项 | 拍板结果（2026-12-16） |
|---|---|---|---|
| D1 | 宿主集成形态 | A 保留独立 `host-plugin`，把总纲的 fork/adopt 章节改成现状说明；B 按总纲迁移到 `dsh-outer-link` 薄 fork（`lib/mobile-v1/` + v1/v2 共存，改造量大）；C 独立插件与 fork 并存 | ~~**A：保留独立 `host-plugin`**，不迁移薄 fork~~ → **2026-12-16 改判为 B（P-04 上游架构迁移）** |
| D2 | 桌面配对/设备面板 | A 保留现有桌面面板，总纲改为“允许桌面面板”；B 按总纲撤掉桌面面板，只留 localOnly 网页 + CLI | **A：保留桌面面板** |
| D3 | 文档总入口 | A 以现有文档 + 完整开发文档为总入口，总纲作为目标参考并入；B 以总纲为新总纲，回写现有文档以它为准 | **B：以总纲为新总纲** |

### 已执行的整理动作

- 新建 [`DeepSeek-Harness-插件与APK总体规格书.md`](../spec/DeepSeek-Harness-插件与APK总体规格书.md)（v1.0 生效）：以外部总纲为底稿，按 D1/D2 改为独立插件 + 保留桌面面板 + v2-only + Cordis `ctx.effect` 生命周期；`adopt()`/蓝绿分派/v1 兼容标注为不适用；发布列车标为未实施目标。
- 总纲内明确 quick tunnel URL 不进配对二维码（G6 待修）、`cloudflare.protocol` 是 edge 层而非源站协议（G7）。
- 已完成 G6：`cloudflare.js` 输出 `stable`、`panel.js` 的 `pairingUrls()` 过滤 quick tunnel（含 `*.trycloudflare.com` 兜底），测试 144/144 通过。
- 后续待办：将剩余历史文档标注归位；在下一轮总纲迭代中决定是否并入 0.5.0 状态机/重握手细节及是否保留发布列车候选。
- 2026-12-16 迭代：总纲补 §4.2.1 连接状态机摘要；契约/宿主 README 补线路 `stable` 字段说明；发布列车评估结论为不纳入本期（保留 P2 候选）；G6 已修复并测试 144/144 通过。

无论 D1–D3 如何，下列整理可先行：G6（quick URL 不进二维码）、G7 措辞澄清、G8 版本数字、§2 的状态标注与历史归并。

---

## 5. 建议的迭代顺序

1. **第 1 轮（整理）**：确认本稿 §2 文档分层与状态修正；确认 D1–D3；把总纲入库并加“定位/差异说明”头。
2. **第 2 轮（小修）**：修 G6 并补单测；澄清 G7；刷新版本/测试基线数字；清理“待确认”状态头。
3. **第 3 轮（按 D1/D2 分叉）**：
   - 若 D1=A：修订总纲“插件集成/长活资源”章节为 `host-plugin` 现状，说明不采用薄 fork 的原因；补 v1 兼容是否需要。
   - 若 D1=B：产出迁移方案与分期（`lib/mobile-v1/` 剥离、adopt 四门、蓝绿分派、v1 回归）。
4. **第 4 轮（缺口清单）**：对剩余 G 项（发布列车、协议差异等）逐项决定“纳入下一版 / 降为参考 / 不做”，形成下一版方案。

---

## 6. 变更记录

| 日期 | 变更 |
|---|---|
| 2026-12-16 | 初稿：整理现有文档分层，建立总纲与当前实现的差距矩阵与待拍板事项 |
| 2026-12-16 | 后续改判：用户决定“转向上游，引入，立项”，原 D1=A（独立插件）废止，改为 P-04 上游架构迁移；增补条文已引入，目标规格与阶段见迁移立项书 |
