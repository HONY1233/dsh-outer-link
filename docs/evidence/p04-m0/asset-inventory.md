# M0-02 现有资产清单与迁移映射（0.5.6 → 上游目标）

> **状态**：初版完成（M0-02）
> **日期**：2026-12-16
> **范围**：本仓库当前工作区（应用 `0.5.6 (12)`，含未提交的 0.5.5/0.5.6 变更）作为迁移来源与回退实现。
> **说明**：本清单只做盘点与映射，不搬代码、不删代码；目标实现位置以 M0-06 ADR-1 最终定稿为准。

---

## 1. 基线总览

| 项 | 值 |
|---|---|
| 仓库 | DeepSeek Harness Mobile（`main` 分支，最新提交 `1fe933e5` + 本地未提交 0.5.5/0.5.6 变更） |
| 应用 | `dev.dsh.mobile`，`0.5.6 (12)` |
| 协议 | v1 only（`/api/mobile/v1`） |
| 前端 | Flutter 3.50.3，Dart 33 个生产文件，209 测试 / 12 golden |
| Android | Kotlin 模块 `:app`、`:core:model`、`:core:net`、`:core:design`、`:core:tailnet`；17 个测试文件 |
| 宿主插件 | `host-plugin/`（`dsh-mobile-gateway`），24 个生产 JS 文件，151 测试 |
| 契约 | `contract/` v1：PROTOCOL/openapi/events schema/fixtures + P-03 兼容矩阵 |
| 工具 | `tools/` 构建/开发/配对/面板/稳定性/发布核验脚本 |
| 发布 | 签名配置位于仓库外；`tools/verify-release.sh` 核验版本/ABI/v1+v3 签名/zipalign/源码地址/SHA-256 |

**基线与目标的关键差距**：当前无官方 `/api/` 统一入口、无 统一 v1 端点族、无 `lib/mobile-v1/`、无 `activeEdition`/本地 Host edition、无官方签名 Cookie/6 步验签、无 `bootstrapState`/自举 CLI 资产、无 `surfaceStates`/`privilegedStates`、无 `releaseId`/manifest/闭包发布列车。上述均为 P-04 新增目标（细节见追踪矩阵）。

---

## 2. `host-plugin/`（当前独立 v1 网关）

### 2.1 元数据与配置

- `package.json`：包名 `dsh-mobile-gateway`，`type: module`，`license: MIT`，`main: src/index.js`；`exports` 含 `.`、`./client`、`locale`。
- `dsh.bundle.patch: ./cordis.patch.yml`；`dsh.client` 声明 web 面板客户端；依赖 `multicast-dns`、`qrcode`、`werift`、`ws`（无原生第三方依赖）。
- 安装/配置/端点详细表见 [`host-plugin/README.md`](../../../host-plugin/README.md)。
- 配置域：`basePath`、`instanceId`、`features`、`limits`、`discovery`、`rtc`、`ingress`、`cloudflare`、`pluginContent`、`webUi`。
- 持久化路径（当前）：`$DSH_HOME/storages/dsh-mobile-gateway/`：`devices.json`、`instance.json`、`pairing.json`、`audit.jsonl`（0600；具体实现见 `store.js`/`audit.js`）。

### 2.2 源码模块（24 文件）

| 模块组 | 文件 | 当前职责 | 迁移去向（候选） |
|---|---|---|---|
| 入口/路由 | `index.js`、`routes.js`、`http.js` | Cordis `ctx.effect` 注册、v1 路由分发、加密/签名校验 | M1 上游宿主组合装配 + BFF 路由骨架参考；不直接保留独立网关形态 |
| 认证/配对/存储 | `auth.js`、`pairing.js`、`store.js`、`idempotency.js` | 设备凭据、一次性票据（当前 `TICKET_TTL_MS=120s`）、设备/身份存储、幂等缓存 | M2 官方认证链/设备库/配对生命周期重构；数据结构与键值映射需 ADR-2；`instanceId` 持久化规则参考 |
| 连接/交互/会话 | `sessions.js`、`modes.js`、`interactions.js`、`project.js`、`model-catalog.js`、`models.js` | REST 会话列表/创建/重命名/置顶/归档/搜索/消息/SSE、模型/模式、审批/提问、工作区 | M1 接入官方宿主接口；M3 四层连接/SSE 多路复用/审批/队列；M5 入口能力 |
| 插件内容 | `plugins.js`、`plugin-content.js` | 插件列表/分组/开关、官方六区交付物/子代理/共享任务/后台任务/计划待办/others、预览 | M1/M5 只读投影与统一事件流；旧六区 UI 可保留，但 DTO/入口映射到新合同 |
| 工作区/工具 | `workspaces.js`、`git.js`、`stats.js`、`terminals.js` | 工作区目录/文件、Git、统计、管理员终端 | M3 `targetKey`/文件分块端点、官方 tool 投影；M5 P0/P1 只读面板 |
| 媒体/传输 | `ingress.js`、`cloudflare.js`、`discovery.js`、`rtc/register.js`、`rtc/server.js`、`rtc/tunnel.js` | 回环 ingress、Cloudflare quick/named、mDNS、werift DataChannel 与 HTTP/SSE 隧道 | M1 ingress door/蓝绿分发表参考；M2 外部通道发布（zeronews/iepose/cloudflareN/tailnet）；M3/M4 隧道与外出线路 |
| 管理/审计/面板 | `audit.js`、`panel.js`、`client/client.js` | 脱敏审计、桌面配对/设备管理面板（`/api/mobile-gateway/panel/*`） | M2 面板 localOnly 与桌面面板去留待 ADR-4；审计白名单扩展；`client.js` 旧面板参考 |
| 加密参考 | `vendor/e2ee*.cjs` | E2EE 信封/请求签名，与 Kotlin/contract 向量对齐 | ADR-2 决定保留为远程 edition 可选能力或替换为官方 Cookie/验签；向量测试保留对照 |

### 2.3 端点面（当前 `{basePath}=/api/mobile/v1`）

权威列表见 `host-plugin/README.md`「已注册端点」。按类别：

- **健康/能力/连接**：`GET /health`、`GET /capabilities`、`GET /connection`、`POST /connection/rehandshake`。
- **配对/设备**：`POST /pair/claim`、`GET/PATCH/DELETE /devices`（含设备作用域/审计）。
- **会话/交互**：`/sessions`、`/sessions/{id}`（messages/stream/rename/pin/archive/stop/models/model/prompt/upload/attach-workspace/attachment/cancel）、`/agent-presets`；`/approvals/{rpcId}`、`/questions/{rpcId}`。
- **工作区/工具**：`/workspaces`、`/workspaces/{id}/files|file|git|git/diff|git/log`、`/sessions/{id}/stats`、`/sessions/{id}/terminals*`。
- **插件**：`/plugins`、`/plugins/{id}/enabled`、`/plugins/bundles/{groupId}/enabled`、`/sessions/{id}/plugin-content*`。
- **面板**：`/api/mobile-gateway/panel/*`（本地/私人网络来源守卫）。

> 迁移到 M1 后：v1 仍保留对应端点族（`features`（v1 能力清单）），但必须改由上游主机/BFF 架构承载并映射到官方语义；v1 六能力位族与官方 `/api/` 为新增，不复用本 plugins 结构作为权威。

### 2.4 测试与夹具

- `host-plugin/test/` 18 个测试文件：`audit`、`cloudflare`、`discovery`、`index`、`ingress`、`interactions`、`modes`、`panel`、`plugin-content`、`plugins`、`project`、`rtc`、`session-admin`、`sessions-input`、`sessions-resume`、`stats-terminal`、`workspaces` 等，共 151 用例。
- `test/vectors/`：E2EE 向量（与 `android/core/net` 共用/对照）。
- 回归策略：M1 起旧测试保留对照；新断言不能删旧覆盖，除非有替代测试与评审记录。

---

## 3. `contract/`（v1 契约）

| 文件 | 内容 | 迁移动作 |
|---|---|---|
| `PROTOCOL.md` | v1 信封/签名/AAD/SSE/错误/作用域/能力协商 | M0-05 设计统一 v1+官方契约布局；M1 扩展/拆分；旧实现文档保留归档对照，旧 v1 路由已剔除 |
| `openapi.yaml` | v1 逻辑 JSON 端点 schema（含 `Capabilities.lines.stable` 等） | M1 更新；新增 v1/官方挂接 schema |
| `events.schema.json`、`fixtures/` | SSE 事件联合类型与黄金样例（stream/sessions/messages/agent-presets/plugins/connection/rehandshake） | M1 扩展四象限/官方事件/诊断位/文件；旧夹具保留兼容回归 |
| `deprecations.json`、`compat_matrix.json`、`check_compat.py`、`CHANGELOG.md`、`fixtures/compat/` | P-03 废弃字段 1 周期 + 双向兼容矩阵 | M1/M6 升级为 统一 v1 族、废弃字段 ≥2 `releaseId`、`releaseId`/manifest 关联；保留现有自测 |
| `validate.py` | 校验 fixtures、schema、compat | M1 扩展；M0-10 接入追踪矩阵校验（另立脚本） |

---

## 4. `android/`（Kotlin 核心与宿主）

| 模块 | 主要文件/职责 | 迁移方向 | 备注 |
|---|---|---|---|
| `:app` | `FlutterMainActivity`（唯一 launcher/深链/系统 splash 事件）、`DshBridge`/`BridgeState`/`StatePushThrottle`、`SessionRepository`、`StreamService`/`Alerts`/`ApprovalActionReceiver`、`CredentialStore`/`OpenSessionStore`/`LanDiscovery`、`QrScanActivity`、`WebPanelActivity` | M2 认证/配对/二维码/Cookie/证书固定/设备库；M3 连接/SSE/推送/通知；M4 本地 edition/Provider；M5 入口/设置/权限时序 | 现有 `DshBridge` 只传展示字段（保持）；`FlutterMainActivity` splash 逻辑保留；启动时通知权限申请需按 §4.10.1 调整 |
| `:core:model` | `Contract.kt`、`Events.kt`、`Lines.kt` 等 DTO/线路模型 | M1/M3/M5 扩展 v1 DTO、20 字段 `ConnectionSummary`、channels/diagnostics；旧模型保留兼容字段 | 16 个测试（摘要）、`Lines.kt` 5 单测等 |
| `:core:net` | `DshApi`、`E2ee`、`PairingUri`、`P2pClient`/`P2pTunnel`、`P2P` RTС、p2p隧道 | M2 新认证/证书固定/HTTPS-only；M3 可靠传输/文件分块；ADR-2 决定 E2EE 去留 | P2P/tunnel 目前基于 werift 信令+DataChannel，迁移时与上游 `lib/mobile-v1` RTC 对齐 |
| `:core:tailnet` | `TailnetClient`（内嵌 tsnet AAR） | M2/M4 外部通道/tailnet 线路；本地 edition 外出线路 | `local-maven` 预编译 AAR；分发/许可需持续核对 |
| `:core:design` | `Theme`/`Components`/`Markdown` | 保留共享渲染；M5 视觉/无障碍 | Flutter 是唯一 UI；Compose 仅旧通知转发/扫码工具 |

**Android 特殊项（迁移注意）**

- 当前 `applicationId=dev.dsh.mobile`、签名、`ndkVersion` 固定为 28.2.13676358；本地 Host edition（M4）将增加 Node 引擎/rootfs/伴生件与分发渠道约束，须先过 ADR-3。
- `lanDiscovery` 当前使用 mDNS 服务类型占位符；新上游 mDNS 服务类型以 M0/M1 规格为准。
- `WebPanelActivity` 实验 Web 面板保持无 JS bridge；上游 Web UI/本地 edition 接入不改变该安全边界。

---

## 5. `flutter_ui/`（唯一用户前端）

- 33 个生产 Dart 文件；209 测试 / 12 golden（见 `flutter_ui/test/` 28 个测试文件 + golden 资产/失败快照目录，失败快照不应入库/应清理，见 `flutter_ui/test/failures/` 待处置）。
- 主要区域：`screens/`（会话、工作区、配对、插件、设置）、`drawers.dart`/`layout_shell.dart`（左导航/右抽屉）、`connection_dock.dart`（连接状态唯一真相面）、`plugin_content.dart`/`plugin_float.dart`、`model_picker.dart`、`composer_usage.dart`、`workspace_filter.dart`、`vector_motion.dart`、`pixel_whale.dart`/`splash.dart`。
- 迁移动作：
  - M3：文件分块行内进度、断线行内提示、弱网预算；
  - M4/M5：`surfaceStates`/`privilegedStates` 驱动入口、设置子页（外观/工作区/权限/模型）、工作区必填提示、审批/提问独立卡、通知/权限时序、无障碍；
  - 保留：现有视觉资产/像素鲸鱼启动动画（A19–A30 与 golden 回归）；
  - `flutter_ui/test/failures/` 目录为历史 golden 差异输出，M0-02 标记为清理候选（不参与测试计数）。

---

## 6. `tools/`、`docs/` 与仓库预留结构

| 路径 | 内容 | 迁移映射 |
|---|---|---|
| `tools/build-android.sh`、`env.sh`、`dev.sh` | 构建/工具链/开发宿主 | 持续维护；M4 增加本地 edition 构建/校验；M6 接入发布列车构建 |
| `tools/pair.mjs`、`panel.mjs` | 迁移起点配对/面板 CLI | 参考 M2 CLI 命令面（`status`、`pair`、`bootstrap verify` / `retry`、`revoke --device`、`doctor`）；旧命令保留至迁移切换，对应旧路由不保留 |
| `tools/verify-release.sh` | 版本/ABI/签名/zipalign/源码地址/SHA-256 核验 | M6 扩展 manifest/闭包/三方比对；保留现有核验 |
| `tools/stability_probe.mjs`、`stability_matrix.sh`、`test_*.sh/mjs` | 连接稳定性探针/矩阵/离线夹具 | M3/M6 复用或替换为 F/A/J/X 门禁脚本；保留证据对照 |
| `docs/archive/` | 12 份历史方案（含重启的插件集成方案 v4） | 仅参考；不直接迭代 |
| `docs/evidence/` | 证据根目录（新增 `p04-m*` 子目录约定） | 本阶段创建 `p04-m0/`；后续按计划归档 |
| 根 `lib/`、`config/`、`scripts/`、`test/`、`locale/`、`gateway/` | 当前空目录/历史 Go 网关/预留位；无根 `package.json` | M0-06 ADR-1 决定是否作为上游 fork 结构落点；M0 不擅自删除/搬迁 |

---

## 7. 初始迁移映射摘要（“保留 / 改造 / 废弃 / 归档”）

| 资产 | 结论 | 阶段 |
|---|---|---|
| 当前 `host-plugin/` 功能实现 | 迁移来源；冻结新增；M6 切换后归档/保留回退分支 | M1–M6 |
| `contract/` v1 契约与夹具 | 保留并统一为 v1 + 官方挂接；旧 v1 回退入口剔除 | M1–M6 |
| `android/` Kotlin 核心 | 改造：认证/连接/文件/edition/Provider/通知；保留 Keystore/扫码/tsnet 基础 | M2–M5 |
| `flutter_ui/` | 保留视觉与交互资产；改造入口/设置/文件/通知/无障碍 | M3–M5 |
| `tools/` 现有脚本 | 保留基础构建/核验；M2/M6 扩展 CLI/发布列车/门禁 | M2/M6 |
| `gateway/`（旧 Go 网关） | 归档参考，不迁移 | 无 |
| `docs/archive/插件集成方案-v4` | 上游结构参考（需按 v0.5.183 重新核对） | M0-06 |
| 空预留目录 | M0-06 决定；不在 M0 清理 | M0-06 |

---

## 8. 本次盘点发现的待处理项（不阻塞计划，纳入对应阶段）

1. `flutter_ui/test/failures/` 为历史 golden diff 输出，建议在 M0 内确认是否清理/忽略（不删证据文件前先检查 `.gitignore`/测试逻辑）。
2. 当前 `DshBridge`/Android 在应用启动即申请通知权限的路径需在 M5-04/M5-06 按 §4.10.1 改为 `ready` 后/首次任务完成前申请。
3. 当前 `host-plugin/src/pairing.js` 的 120s TTL 使用墙钟 `Date.now()`；M2 需改为宿主单调钟并纳入测试。
4. 当前 `host-plugin/src/store.js` 的 `deviceKey`/目录权限安全等级需在 ADR-2/M2 设备库设计中复核（目标：凭据引用/固定 CA 加密、0600/0700、解密失败不覆盖、上限 16）。
5. 当前仓库无根 `package.json`、无上游 fork 结构；M1-01 将按 ADR-1 新建工程壳，不直接覆盖现有模块。
