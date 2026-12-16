# DeepSeek Harness 插件与 APK 总体规格书

> **状态**：生效（v1.02 · 2026-12-16）；由《DeepSeek Harness 插件与 APK 总体规格书》整理而来，已按三项拍板结果本地化，并按 2026-12-16 指示把原 0.6 事项并入 0.5.x、启用 P-01/P-02/P-03 立项
> **定位**：项目唯一总纲。架构、宿主插件、APK、契约、发布与验收口径以本文为准；专项方案与本文冲突时以本文为准，并回写专项文档或降为历史对照
> **当前基线**：应用 `0.5.4 (10)`，协议 v2（`/api/mobile/v2`），宿主插件 `host-plugin/`（`dsh-mobile-gateway`）
> **拍板记录**：① 保留独立 `host-plugin`，不迁移薄 fork；② 保留桌面配对/设备管理面板；③ 本文为新总纲；④ 原 0.6 轨道并入 `0.5.x`，未立项候选正式立项（见立项书）
> **关联**：[`README.md`](README.md)、[`contract/PROTOCOL.md`](contract/PROTOCOL.md)、[`DeepSeek-Harness-完整开发文档.md`](DeepSeek-Harness-完整开发文档.md)、[`DeepSeek-Harness-0.5.0连接稳定性与工程硬化方案.md`](DeepSeek-Harness-0.5.0连接稳定性与工程硬化方案.md)、[`DeepSeek-Harness-界面布局重构方案-v1.1.md`](DeepSeek-Harness-界面布局重构方案-v1.1.md)、[`DeepSeek-Harness-后续迭代立项书.md`](DeepSeek-Harness-后续迭代立项书.md)

---

## 1. 产品形态与边界

1. **客户端**：Android APK `dev.dsh.mobile`，Flutter 是唯一用户前端（launcher、`dshpair://` 深链、通知均直达 `FlutterMainActivity`）；Kotlin 负责 E2EE、签名、凭据、传输、前台服务、扫码、通知与平台能力。
2. **宿主**：Node ESM Cordis 插件 `host-plugin/`，包/Cordis 模块名 `dsh-mobile-gateway`，显示名“DeepSeek Harness 移动网关”，可作为 DSH 桌面插件 bundle 安装。
3. **协议**：v2，路径 `/api/mobile/v2`；契约在 `contract/`。本仓库不提供 `/api/mobile/v1/*`，上游 v1 插件与官方 App 不在本网关范围内，二者互不依赖。
4. **非目标**：iOS 客户端、WebView 套壳前端、系统 PiP、终端流式输出（后续单独立项）、fork 上游薄分支。

---

## 2. 总体架构

```text
Flutter UI (flutter_ui/)  ── MethodChannel/EventChannel（仅展示字段）──┐
                                                                      │
Kotlin (android/)                                                     ▼
  ├─ core:net      E2EE、签名请求、SSE                          SessionRepository / Bridge
  ├─ core:model    v2 DTO / 事件
  ├─ core:tailnet  内嵌 tsnet
  └─ app           Flutter 宿主、Keystore、扫码、通知、前台服务、Web 面板封装
                         │ v2 HTTPS/SSE + E2EE（LAN / P2P / tsnet / Cloudflare）
                         ▼
Node host-plugin (host-plugin/, dsh-mobile-gateway)
  ├─ 会话 / 流 / 审批 / 提问 / 交互
  ├─ 插件内容 / 插件分组 / 会话模式 / 工作区 / 终端 / Git / 统计
  ├─ 配对 / 设备管理 / 面板
  └─ 线路：ingress / Cloudflare / mDNS / RTC P2P 信令
```

**宿主集成裁决（已拍板）**：采用独立 `host-plugin/` 作为 DSH 插件 bundle，不 fork `dsh-outer-link`，不引入 `lib/mobile-v2/` 子目录，不做 v1/v2 共存。上游方案的 `adopt()` 四门、staging/live 蓝绿分派、`activationState` 属于 fork 架构，在本仓库**不适用**；宿主插件的长活资源使用 Cordis `ctx.effect` 生命周期管理（`apply` 注册，dispose 清理）。

---

## 3. 宿主插件规格

### 3.1 安装与元数据

- `package.json`：`dsh.bundle.patch`、`dsh.client`、`exports["./client"]`、`locale`、`icon`、`cordis.patch.yml`。
- 显示名统一为 DeepSeek Harness；内部标识保持：包名 `dsh-mobile-gateway`、存储 `$DSH_HOME/storages/dsh-mobile-gateway/`、mDNS 服务类型占位 `_dsh-v2._tcp`、DataChannel `dsh`。
- 网关自身在插件页置顶、只读、受保护（`protected` / `readOnly`）；服务端对关闭请求返回 409。

### 3.2 配置模型

配置根下包含：`basePath`、`instanceId`、`features`、`limits`、`discovery`、`rtc`、`ingress`、`cloudflare`、`pluginContent`、`webUi`。

- `ingress`：`enabled` / `host` / `port`；默认 loopback，公网暴露需显式配置 `0.0.0.0` 与端口转发。
- `cloudflare`：`enabled` / `mode`（`quick` | `named`）/ `binary` / `token` / `tokenFile` / `hostname` / `name` / `edgeIpVersion`（`''|'4'|'6'`）/ `protocol`（`''|'auto'|'quic'|'http2'`）。`tokenFile` 支持原始 token 或 `KEY=VALUE` 行；token 不写入日志与状态输出。
- `rtc`：`enabled` / `iceServers`（需配置 STUN 才能获得 srflx 候选）。
- `discovery`：`enabled` / `address` / `serviceType` / `name`；ingress 绑定通配地址时按局域网 IPv4 与 `ingress.port` 发布。
- `features`：字符串数组；未配置时使用默认能力集（会话、流、提示、审批、提问、工具、设置、生命周期、插件、插件内容、会话模式、插件分组、连接摘要、会话修复、重握手等）。

### 3.3 路由与能力协商

- 业务协议全部在 `/api/mobile/v2` 下；路由经 `ctx.effect()` 注册，随插件卸载移除。
- 能力按 `features` 协商；客户端不得伪造宿主未声明能力；新增字段必须向后兼容，旧宿主缺字段时客户端回退。
- 配对、设备、连接摘要与重握手相关端点见 `contract/PROTOCOL.md`、`contract/openapi.yaml`。

### 3.4 安全边界

- E2EE 信封 + 每请求签名 + AES-256-GCM；SSE 每帧单独加密。
- 设备密钥只存在 Android Keystore；配对凭据不跨 Flutter bridge、不写日志。
- admin 边界由宿主最终校验：终端、新建会话、修改设备作用域、插件开关等管理操作需要 admin。
- 面板仅允许本机/同源本地请求，拒绝代理 cookie 与跨站请求，不返回 token 或设备密钥。
- 插件内容只读：交付物白名单与符号链接拒绝；后台任务 owner 校验；`others` 统一脱敏与限长。
- 仓库、文档、UI、夹具不得含个人信息或真实凭据；发布版源码地址通过 `DSH_SOURCE_URL` 注入。

### 3.5 线路与配对

- 线路模型：`Line{url, name, transport, source}`；客户端展示 Kotlin 派生的连接摘要与线路列表，不直接信任“已连接”布尔值。
- 线路类型：LAN/ingress 直连、Cloudflare 隧道（quick/named）、APK 内嵌 Tailscale（tsnet）、WebRTC P2P、本机转发。
- **Cloudflare 分层**：源站到 ingress 始终是 HTTP/1.1（`http://127.0.0.1:<ingress.port>`）；`cloudflare.protocol` 仅指 cloudflared 到 Cloudflare 边缘的传输协议，不得与源站协议混为一谈。总纲禁止的是“要求源站使用 HTTP/2”，不是 cloudflared edge 的 `--protocol http2`。
- **配对二维码（强制规则）**：二维码只放稳定线路。quick tunnel URL 每次重启变化，**不得进入配对二维码**；`pairingUrls()` 必须过滤快速隧道来源，仅保留 named 隧道、ingress/LAN 等稳定地址。面板状态可单独展示 quick URL 通道。
- 设备配对应可撤销、可改名、可设作用域；撤销后中断该设备 SSE 流。
- P2P 仅在同网络或已有中继/NAT 条件可用；不可达时客户端探测失败必须回退直连线路，不得停留在“已连接但不可操作”状态。

### 3.6 会话与插件内容

- 会话：列表、正文检索、新建（admin）、改名、置顶、归档/恢复、停止、子会话导航、模式读取。
- SSE：断线按水位续传并回填缺口。
- 插件内容：官方六区（交付物、子智能体、共享任务、后台任务、计划与待办）加 `others` 回退；按来源分组、空区隐藏、计数与折叠、单区失败重试、后台任务增量输出与停止、交付物文本/图片预览。
- 插件分组：按运行状态（需要关注/运行中/已关闭）分组，官方/自装/网关作为标签；受保护/只读项锁定；旧宿主无 `groups` 时回退平铺。

### 3.7 桌面配对/设备管理面板（保留）

- 落点：桌面设置面板（`dsh.client` + `host-plugin/client/client.js`），路由前缀 `/api/mobile-gateway/panel`。
- 端点：`GET /status`、`POST /pairing`（生成配对串与二维码 SVG）、`GET /devices`、`PATCH /devices/<id>`（改名/作用域）、`DELETE /devices/<id>`（撤销）。
- 访问守卫：仅本机/私人网络同源；拒绝转发头与跨站请求；不返回 token。
- 本地 Web 面板 / CLI 入口已按 P-02 立项（见 [`DeepSeek-Harness-后续迭代立项书.md`](DeepSeek-Harness-后续迭代立项书.md)）：阶段 1 `tools/panel.mjs` 复用上述面板路由与本地来源守卫；不撤销、不替代桌面面板。

---

## 4. APK 规格

### 4.1 协议与安全

- 使用 v2 信封 + 每请求签名 + AES-256-GCM；凭据在 Keystore；Flutter 只拿展示字段。
- 传输：LAN 直连、Cloudflare、tsnet、WebRTC P2P；HTTPS 线路经 P2P 隧道时以逻辑 origin 发请求（不得向 HTTP 隧道发 `CONNECT`），启用前先健康探测，失败关闭隧道并回退直连。

### 4.2 连接状态与界面信息架构（0.5.0）

- 连接四层模型与状态机以《0.5.0 连接稳定性与工程硬化方案》为准；`ConnectionSummary` 为 Kotlin 派生真相，`ConnectionLine` 为 Dock 渲染模型。
- 两级三极：主场对话页（含只读会话配置条）、固定底部 `ConnectionDock`、左右 overlay 面板、全屏“这台电脑”与“设置”。
- `ConnectionDock` 是连接状态唯一真相面（一句话 + 三态 + 动作 + 信号 + stale）；上拉 `DockSheet` 承载四层健康、四动作、脱敏诊断与设备管理。
- 左导航壳纯导航（主机切换行、会话列表、两个入口），零连接字段；右侧抽屉保留环境、插件内容与工具；消息流中段横滑或 AppBar 按钮打开面板，Dock 全程可见。
- 设置单页（外观/版本基线/关于与许可证/删除配对），无子页路由。

### 4.2.1 连接四层、状态机与恢复（摘要）

详见《0.5.0 连接稳定性与工程硬化方案》；总纲固化以下约束：

- **四层**：L1 链路（线路探测 / P2P 隧道健康）、L2 凭据（Keystore + 每请求签名 / 重握手）、L3 事件流（SSE baseline / 心跳 / 缺口修复）、L4 审批（pending 回放与 `resolved` 收敛）。
- **phase**：`offline` / `connecting` / `connected` / `recovering`；只有 `connected` 允许展示在线信号与在线模式。`peerState`：`valid` / `expiring` / `revoked` / `none`；`revoked` 短路所有重试循环，只能重新配对。
- **不变量**：pending 只在新的 `generation`/baseline 后回放；`phase != connected` 时 `signal == 0`；探测超时与前后台切换不改变 `phase`；Bridge revision 单调递增，迟到快照丢弃；事件去重优先级为 seq → rpcId → clientMessageId。
- **超时与退避**：重连退避 500ms → 1s → 2s → 4s → 8s → 10s 上限（含抖动）；baseline 首帧超时 15s；SSE 心跳 15s、静默看门狗 35s；自动重握手同原因 30s 节流；所有节流/超时使用单调时钟，配对过期与 `serverTime` 使用服务端时钟。
- **重新握手**：`POST /connection/rehandshake`（viewer，加密 + 签名）只做鉴权探针与时间同步，返回 `{ok, serverTime, scope, contract}`，不产生业务副作用；换线路后必须重新校验凭据并重开流。
- **幂等与并发**：`Idempotency-Key` 覆盖创建会话、模式切换、插件条目/包开关；宿主按 `(deviceId, method, path, key)` 缓存成功响应 5 分钟（不落盘）；审批/提问使用稳定 `rpcId`；插件开关支持 `expectedRevision` 乐观锁，冲突返回 `409 stale-revision`；连点与重连重放复用同一幂等键。
- **能力位**：新增能力必须由宿主 `features` 声明，客户端按交集渲染；能力关闭时服务端拒绝相应端点/字段；客户端缺字段/未知枚举一律保守降级为离线/未知，不伪造在线。

### 4.3 功能集

会话与输入区（模型 seat 两级选择、排队/插话、三种附件、用量条）、会话模式、插件页面与分组开关、插件内容与浮窗、子会话导航、只读文件/ Git/统计/管理员终端、矢量动效（reduced-motion 回退）与启动页像素鲸鱼、实验 Web 面板（仅主人显式配置 `webUi.url`，原生 WebView、无 JS bridge）。

### 4.4 构建与发布

- 版本号在 `android/app/build.gradle.kts`；发布版必须传 `DSH_SOURCE_URL`（AGPL §6 对应源码）；客户端 AGPL-3.0-only。
- 签名密钥只在仓库外；`apksigner`/`zipalign`/ABI/体积核验后再发布；不得提交密钥、token、设备凭据。
- 发布门禁：Flutter analyze/test/golden、`host-plugin npm test`、`contract/validate.py`、Kotlin JVM 测试与 lint、release 构建核验。

---

## 5. 契约与兼容性

- 协议版本 v2；字段增量只做可选字段，旧客户端/旧宿主按缺失回退。
- 旧宿主无插件分组、无连接摘要扩展字段时客户端必须可用，不伪造能力。
- v1 上游插件不在本仓库契约内；如未来需要兼容官方 App，另行立项，不改变本总纲的独立插件形态。

---

## 6. 发布列车（已立项，纳入 0.5.x）

总纲原稿的发布列车（`releaseId`、manifest、`skewBudget`、整列回滚、兼容矩阵与 F/A/J 门禁）**尚未实现**。

**历史评估（2026-12-16 早先，保留为背景）**：曾因当前发布单元是单个 APK + 独立宿主插件 + v2 契约、三者版本独立、已有能力位协商与单包 release 核验而延后，列为 P2 候选。

**立项决定（2026-12-16，用户指示）**：不再以 0.6 或“触发制”延后，正式立项为 **P-01 发布列车**，纳入 `0.5.x` 分阶段交付；原 0.6 轨道一并并入 `0.5.x`。范围、里程碑与验收见 [`DeepSeek-Harness-后续迭代立项书.md`](DeepSeek-Harness-后续迭代立项书.md)。约束：

1. 可选叠加，不替代现有 `0.5.x` 独立版本发布与 `tools/verify-release.sh` 核验；
2. 先做离线 manifest/兼容矩阵校验，再接批次状态与整列回滚；
3. 不改变既有签名、Keystore、E2EE 与发布确认边界。

§7 中 G9 状态同步为“已立项（P-01，纳入 0.5.x）”。

---

## 7. 现状差距与后续动作

| ID | 项 | 现状 | 动作 |
|---|---|---|---|
| G6 | quick tunnel URL 进入配对二维码 | **已修复（2026-12-16）**：Cloudflare 线路带 `stable` 标记（quick 为 `false`），`pairingUrls()` 过滤 `stable === false` 与 `*.trycloudflare.com`；宿主 144/144 测试通过 | 无需再改 |
| G7 | Cloudflare `protocol` 表述 | 已按 §3.5 分层澄清 | 总纲/文档统一用词 |
| G8 | 文档版本基线 | 0.4.0/0.5.0 方案状态头与版本数字滞后 | 文档整理时统一刷新 |
| G9 | 发布列车 | 未实现（原 0.6 轨道其他项一并并入 0.5.x） | 已立项 **P-01**，纳入 `0.5.x` 分阶段交付（§6、立项书） |

---

## 8. 文档体系

- **总纲**：本文（唯一权威）。
- **协议**：`contract/PROTOCOL.md`、`contract/openapi.yaml`、`contract/events.schema.json`、夹具。
- **现行专项**：0.5.0 连接方案、界面布局重构 v1.1、完整开发文档、APK 开发文档、`host-plugin/README.md`（宿主插件安装/配置/端点参考）、[`DeepSeek-Harness-后续迭代立项书.md`](DeepSeek-Harness-后续迭代立项书.md)（0.6 并入 0.5.x 与 P-01/P-02/P-03 立项）。
- **阶段记录（冻结）**：0.4.0 优化方案、0.3.0 系列方案（界面 v4、美化、矢量动效、插件悬浮窗、命名对齐、下一阶段计划）。
- **历史对照**：`移动端开发方案.v1.md`、界面设计方案 v3、插件集成方案 v4（薄 fork 路线未采用，仅保留历史参考）。

---

## 9. 变更记录

| 日期 | 变更 |
|---|---|
| 2026-12-16 | v1.0：以外部总纲为底稿整理为项目唯一总纲；按拍板保留独立 `host-plugin` 与桌面面板；明确 v2-only、`cloudflare.protocol` 分层、quick URL 不进二维码、发布列车列为未实施目标 |
| 2026-12-16 | v1.01：补 §4.2.1 连接四层/状态机/退避/重握手/幂等/能力位摘要；G6 标记已修复 |
| 2026-12-16 | v1.02：按用户指示原 0.6 轨道并入 0.5.x；§6 发布列车改为已立项 P-01；§3.7 本地 CLI 面板按 P-02 启动；新增后续迭代立项书引用，G9 同步 |
