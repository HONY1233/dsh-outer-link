# DSH 移动端开发方案 v2

> 状态：重写版 · 日期：2026-12-14 · 适用范围：Android 客户端 + DSH 宿主移动网关
> 基线：`/path/to/deepseek-harness`（DSH 0.2.3-alpha.4）、`/path/to/dsh-mobile/{contract,host-plugin,android,tools}`
> 旧版：`/path/to/dsh-mobile/DSH-移动端开发方案.v1.md`（原生 Android-only 版本，已被本文件取代）
> APK 构建/签名/发布/安装/验收的最新事实以 [`DSH-APK开发文档.md`](DSH-APK开发文档.md) 为准；本文保留总体架构、协议与路线图。

**状态标记**

| 标记 | 含义 |
|---|---|
| ✅ | 已完成并有构建/测试/运行证据 |
| 🚧 | 主路径可用，但有明确缺口 |
| 🧪 | 已实现，只在模拟器验证，缺真机/真实网络验证 |
| ⬜ | 未开始或仅规划 |
| ❌ | 明确不做 |

**维护规则**：只有代码、测试和文档三者齐备，并且有可复现命令/证据，才标 ✅；模拟器验证但缺真机/真实网络的标 🧪；有主路径但仍有明确缺口的标 🚧。每次完成一项，同时更新本表和附录 C。

---

## 0. 一页结论

| 项 | 决定 |
|---|---|
| 客户端形态 | **Flutter 做前端 + Kotlin 做协议核心**（Android add-to-app）；不做 iOS/KMP |
| 宿主网关 | 保留并扩展现有 Node `host-plugin`；**Go 宿主进程归档**，P2P 用 `werift`，tailnet 用 APK 内 `tsnet` |
| 协议 | v2：`/api/mobile/v2` HTTP/SSE + 设备凭据 + 逐请求签名 + AES-256-GCM 信封 |
| 网络路径 | LAN 直连 → WebRTC P2P → tailnet（APK 内）→ Cloudflare；**直连优先，中继兜底** |
| P2P | Node `werift` 对端 + App WebRTC；`/rtc/ws` 协议不变 |
| 后台 | **Kotlin 前台服务 + SessionRepository 持有 SSE**；Flutter Activity 可被杀，核心连接不丢 |
| 安全 | 设备级凭据、作用域、撤销、Keystore；Flutter/Go 均不接触 deviceKey；E2EE 不终止在网络层 |
| 当前状态 | 原生 Android 基线 ✅；扫码/LAN 发现 ✅；Flutter M2c ✅；A（Node/werift P2P + ingress）✅；B（APK 内 tsnet）代码/构建/登录态 ✅，真实 tailnet 数据面待账号授权 |
| 最大风险 | werift 长连接稳定性；tsnet 的 Android netmon/包体；tailnet 账号依赖；Cloudflare 公网鉴权 |
| 交付节奏 | 原生基线 ✅ → Flutter parity + Tailscale（6–8 周）→ Node P2P + APK tailnet（4 周）→ P1 完整性 → 硬化发布 |

**一句话**：原生 Android 已经能日常使用；接下来不是“再加一个 UI”，而是把 UI 换成 Flutter、把网络层扩成 P2P + 多路径，同时保持 Kotlin 协议核心不变。

---

## 1. 目标与非目标

### 1.1 目标

1. **日常入口**：在手机上看/控一个 DSH Session：流式输出、工具过程、审批、提问、中断、排队、附件。
2. **P2P 优先**：手机和宿主能直连时数据不经过第三方；不能直连时自动回退 Tailscale/Cloudflare。
3. **后台可靠**：退后台、锁屏、切网络后仍能收流和提醒；恢复后不丢消息、不重复、不跳序。
4. **Flutter 前端**：UI 用 Flutter 统一实现，视觉/交互与桌面 DSH 同源；Kotlin 只暴露明文视图模型。
5. **安全同源**：配对需宿主签发的一次性票据；设备凭据可撤销；隧道/中继看不到消息明文。
6. **可验证**：每个“完成”都有构建、单测、instrumented test 或模拟器/真机证据，不靠主观判断。

### 1.2 非目标（明确不做）

- ❌ iOS、macOS、Windows 客户端；Flutter 只出 Android。
- ❌ KMP/共享业务层；Flutter 只做 UI，Kotlin 保留协议核心。
- ❌ WebView/PWA 作为主形态。
- ❌ 多租户公网 relay、计费、HA、运营级滥用防护；当前是**单用户**。
- ❌ 自研公网中继/打洞协议；P2P 用 WebRTC，穿透用 Tailscale/Cloudflare。
- ❌ 语义协议转换（v2 ↔ 旧版/第三方协议）；只做传输层转换。
- ❌ 终端写操作、文件写操作、Git push；后续最多做只读。
- ❌ 离线执行任务；App 离线时只读缓存。
- ❌ 多 Host 聚合；一个 App 同一时间只连一台 Host。
- ❌ 局域网零接触配对（宿主自动确认）；当前只做发现，票据仍走扫码/粘贴。

---

## 2. 当前状态（2026-12-12）

### 2.1 完成度总览

| 模块 | 状态 | 说明 |
|---|---|---|
| v2 契约 | ✅ | OpenAPI、SSE schema、PROTOCOL、fixtures、校验脚本 |
| Node 宿主网关 | ✅ | 配对、设备、会话、消息、SSE、prompt、cancel、审批/提问、工具/上下文节点 |
| 宿主 mDNS 发现 | ✅ | `_dsh-v2._tcp`，非回环绑定时广播 |
| 原生 Android 主路径 | ✅ | 配对、列表、对话、Markdown、工具卡、审批/提问、设置、通知、重连、多电脑切换、进程恢复、锁屏审批 |
| 扫码配对 | ✅ | CameraX + ZXing core（Apache-2.0）；模拟器相机黑屏，解码由设备端测试覆盖 |
| LAN 发现（App） | ✅ | `NsdManager` 浏览、TXT 过滤、预填地址；设备端测试通过 |
| Flutter 前端 | 🚧 | M2a/M2b 主路径全通（扫码/深链/通知/FGS/审批提问）；M2c 多 URL/自动选路/失败回退已完成；多电脑切换/改名/删除已完成；Tailscale/Cloudflare 直连待配 |
| Go 宿主网关 | 🚧 | health、HTTP/SSE 代理、WS 控制通道、`/rtc/ws` 信令 + DataChannel HTTP/SSE 隧道、内嵌 TURN（UDP/TCP） |
| Tailscale P2P | ⬜ | 未接入 |
| WebRTC/Pion P2P | 🧪 | 模拟器打通 SDP/ICE、DataChannel ping、v2 HTTP/SSE 隧道，并作为可持久化的 P2P 线路（重启/网关重启自动恢复、15s keepalive 回退、换网重建、TURN relay-only）；ICE restart 未做 |
| P1 对话完整性 | 🚧 | 工作区选择/浏览、附件/图片、多电脑/韧性、Git/终端/统计、运行中排队/引导发送、rich tool cards 已做 |
| 硬化/发布 | 🚧 | 进程恢复、锁屏审批、多电脑凭据库已完成；性能门禁、CI 发布未做 |

### 2.2 已完成（✅）

#### 契约与宿主

- ✅ `contract/openapi.yaml`、`events.schema.json`、`PROTOCOL.md`、`fixtures/`、`validate.py` 已冻结并通过校验。
- ✅ v2 配对：`dshpair://v1`、120 秒一次性票据、365 天设备凭据。
- ✅ 设备身份：`GET/PATCH/DELETE /devices`；viewer/operator/admin；撤销立即生效。
- ✅ 会话：`GET /sessions`（基础全量列表）、`GET /sessions/{id}`（详情）、`POST /sessions`（admin）。列表的 `archived/before/limit` 已进契约，宿主尚未实现。
- ✅ 消息：`GET /sessions/{id}/messages?before=&after=&limit=`，返回 `hasMore/oldestSeq/lastSeq`。
- ✅ SSE：`baseline`、`user/message`、`context`、`assistant/chunk`、`assistant/message`、`tool/call`、`tool/result`、`turn/start`、`turn/end`、审批/提问、心跳。
- ✅ 输入：`POST /prompt` 支持 `auto|queue|steer`；`POST /cancel`；`POST /stop`（别名）。
- ✅ 会话管理（P1）：`POST /sessions/{id}/rename`、`GET /sessions/search?q=`、`GET /sessions/{id}/models`、`POST /sessions/{id}/model`。模型目录在 DSH 0.2.3 上经 `typertGateway` 的 `models.catalog` + `session/projections` 读取；正文检索关闭时如实回 503，不伪造空结果。
- ✅ 交互：`POST /approvals/{rpcId}`、`POST /questions/{rpcId}`。
- ✅ 节点折叠：工具按 `callId` 合并；上下文 `kind:"context"`；`turn/end` reason 规范化为 `completed|cancelled|failed|interrupted` + `error`。
- ✅ 工具标题：技能名、首个问题、命令/路径等优先，UI 不再显示 `<skill_content…>` 包装。
- ✅ 宿主 mDNS：非回环绑定时发布 `_dsh-v2._tcp`（PTR/SRV/TXT/A，TXT `proto=2`），不含凭据；真实查询已验证。
- ✅ 宿主单测 **80/80** 通过。

#### Android 原生

- ✅ 四模块：`app`、`core:model`、`core:net`、`core:design`；Kotlin 2.0.21 / AGP 8.7.3 / compileSdk 36 / minSdk 26。
- ✅ E2EE：AES-256-GCM、HKDF-SHA256、HMAC-SHA256、base64url；与宿主 `e2ee-vectors.json` 逐字节一致。
- ✅ 真实宿主集成测试：配对 → 会话 → 消息 → SSE → 设备 → 撤销。
- ✅ 配对页：粘贴、`dshpair://` 深链、前台热深链、扫码、LAN 发现、手填地址。
- ✅ 扫码：CameraX 1.4.1 + ZXing core 3.5.3，QR only，只接受 `dshpair://`，权限被拒可回退；直接解码 CameraX Y 平面，设备端测试 2/2。
- ✅ 会话列表：刷新、空态、错误态、按钮刷新、管理员新建会话、operator 隐藏入口；搜索（宿主正文检索）、长按重命名。
- ✅ 对话页：历史分页（加载更早）、实时流、Markdown（标题/粗斜体/行内代码/围栏代码/列表/任务列表/引用/表格/链接/实体）、推理、上下文折叠、工具卡、审批卡、提问卡、发送/停止、失败提示、模型目录与选择（含推理档位）。
- ✅ 设置：设备列表、作用域调整（admin 设备）、撤销、断开本机。
- ✅ 凭据：Android Keystore AES-256-GCM 加密后存 SharedPreferences。
- ✅ 前台服务 + 常驻通知；审批/提问后台高优先级通道 `dsh-actions`；通知点回会话；回前台清除。
- ✅ 多电脑与韧性（本轮）：`CredentialStore` 改为 Keystore 加密的多主机凭据库（active + hosts，旧单凭据自动迁移），会话页标题即入口，支持切换、改名（别名仅本机）和删除当前电脑（自动切到下一台）；`OpenSessionStore` 记录打开的会话，进程回收后重启直接回到该会话；`StreamService` 改 `START_STICKY`，空 intent 用保存的会话恢复常驻通知。审批通知加「拒绝 / 允许一次」动作与 `VISIBILITY_PUBLIC`（锁屏可操作），动作由未导出的 `ApprovalActionReceiver` 走同一 `answerApproval`；仓库在进程刚重启时会等会话恢复再提交。模拟器验证：两台本机宿主（dev4001:3090 / dev4002:3091）切换、改名、删除；force-stop 后重启回到原会话；锁屏通知「允许一次」后宿主实际执行 `echo lock-screen-test`。
- ✅ 停宿主/重启后自动重连，错误文案为“网络中断，请确认宿主仍在运行”。
- ✅ 模拟器真实 UI 全链路：配对、列表、历史、上下文、工具、设置、通知点回、断线重连。
- ✅ 完整提问闭环：新建会话 → 手机发送 → 实时提问卡 → 退后台通知 → 点回 → 选 Blue → 提交 → agent 继续。

#### Flutter M2a/M2b

- ✅ `flutter_ui/` add-to-app module；Flutter 3.50.3 / Dart 3.14.3。
- ✅ `DshBridge`：`snapshot()` + `dev.dsh.mobile/state` revision 事件；命令覆盖配对/会话/发送/取消/审批/提问/设备。
- ✅ Flutter 只接收明文视图模型；`credential`、`deviceKey` 不出现在 bridge 映射中（有 Kotlin 单测）。
- ✅ 页面：配对（粘贴/地址）、会话列表（搜索/长按重命名）、对话（历史、上下文、工具卡、推理、模型选择、发送/停止）、设置。
- ✅ 模拟器跑通：Flutter 列表 → 打开会话 → 历史/工具/上下文 → 输入 `hi` → 收到助手回复。
- ✅ `FlutterMainActivity` 为唯一 launcher，并接管 `dshpair://`；Compose `MainActivity` 已退化为无 UI 旧通知转发壳，原生设置/列表/对话不再可达。
- ✅ Flutter 配对闭环：`scanPairQr` 拉起原生 `QrScanActivity`（复用现有 CameraX + ZXing），深链 `dshpair://` 经 `FlutterMainActivity` 落到配对页并回填；模拟器用 189 字符深链完成配对，列表显示 operator。模拟器无相机，扫码只验证到权限/预览界面。
- ✅ Markdown：标题、粗斜体、行内/围栏代码（复制/超长折叠）、列表/任务列表、引用、表格、链接、分隔线；模拟器验证。
- ✅ 审批/提问卡：Flutter 侧可渲染、选择/提交，widget 测试覆盖 `answerQuestion`/`answerApproval` 参数。
- ✅ Flutter 打开会话时由 bridge 同步启动 `StreamService`；回到列表停止。模拟器确认 `isForeground=true`。
- ✅ Markdown 链接经 Kotlin 校验后交给系统浏览器；只允许 http(s)。
- ✅ 深链/通知路由：`UiPrefs.target()` 恒为 `FlutterMainActivity`；`StreamService`/`InteractionAlerts` 的 PendingIntent 直达 Flutter，旧通知由无 UI 的 `MainActivity` 转发；`DshBridge` 用 `ready()` 重放冷启动期间缓冲的深链。模拟器确认：`resolve-activity` 的 launcher 与 `dshpair://` 均为 `.FlutterMainActivity`。
- ✅ 真实宿主 pending 闭环（本轮）：Flutter 新建会话 → 发送提问 → `ask_user_question` 实时提问卡 → 选 Blue/提交 → 工具卡 `ok` 且 agent 继续；再触发 sandbox 升级审批 → `允许一次` → `bash · ok · dsh-approval-test`。两条 pending 路径均已在模拟器跑通。
- ✅ Flutter 设置页补齐管理员操作：设备作用域切换（viewer/operator/admin）与撤销确认；系统返回键回到会话列表而不是退出 App（`PopScope` + `closeSession`）；只有 Flutter 入口时也会请求通知权限。
- ✅ 多 URL/选路（M2c）：配对 payload 的 `urls` 全部落入 `Credentials.altUrls`；设置页可添加/移除、并发探测 `/health`（可达/延迟）、手动切换（自动关闭）、自动选路开关。启动、回前台、网络变化都会重探；SSE 连续失败约 3.5 秒后自动切到可用线路。已用 Go 网关 `127.0.0.1:3091` 验证探测、切换、会话/SSE，并验证“持久化的首选线路不可达时冷启动自动切回 3090”。
- ✅ 多电脑（本轮）：会话页主机名变为入口，底部弹层列出全部已配对电脑（当前标记、切换、改名、删除）并带「添加电脑」；添加走同一配对页（AppBar 返回、`PopScope`），配对成功后自动切到新电脑，旧电脑凭据保留；深链 `dshpair://` 在已配对时进入添加流程。模拟器用第二台本机宿主完成添加/切换/删除，widget 测试覆盖 hosts 解析与五个主机命令的转发。

#### Go 网关

- ✅ `gateway/` 单二进制：`/gateway/health`、`/api/mobile/v2/*` HTTP/SSE 代理、`GET /ws` 控制通道。
- ✅ Host 重写为上游 authority；SSE `FlushInterval=-1`、禁压缩、`X-Accel-Buffering: no`。
- ✅ Go 单测 7/7（health、代理 Host/SSE 头、WS ping、RTC DataChannel ping、HTTP/SSE 隧道、TURN relay-only、hello 载荷），`go vet` 通过；对真实宿主 `127.0.0.1:3090` 代理 health 成功。
- ✅ `/rtc/ws`：Pion 应答 SDP、非 trickle answer、DataChannel `dsh` 上 ping→pong；Android 侧用 `io.github.webrtc-sdk:android` 建通道并显示 RTT（模拟器 22ms）。
- ✅ DataChannel 二进制分帧（`[type][id][len][payload]`，12 KiB 分片）承载真实 v2 HTTP/SSE：App 内 `P2pTunnel` 暴露 loopback HTTP 代理，`DshApi` 原样使用；模拟器验证 health、签名会话列表、SSE baseline 均经 WebRTC。
- ✅ 持久 P2P 线路：`Credentials.tunnelEnabled` 落盘；仓库把 OkHttp 指向 loopback HTTP 代理（必须用 IPv4 `127.0.0.1`，`getLoopbackAddress()` 在 Android 上可能给出 `::1`）；进程启动自动重建，5s ping/15s 无响应判定断开并回退直连，10s 后自动重试。模拟器验证：重启 App 自动恢复、杀掉网关回退、网关恢复后自动重连并继续走隧道。
- ✅ 内嵌 TURN + relay-only：`DSH_TURN_ENABLE=1` 起 Pion TURN（UDP 与 TCP 同址），`hello` 下发 `iceServers` 与 `relayOnly`；客户端等 `hello` 后再 offer，`DSH_RTC_RELAY_ONLY=1` 时用 `IceTransportsType.RELAY`。模拟器（`adb reverse` 3478）确认：仅存在 TURN TCP 连接与 `127.0.0.1` 中继分配，隧道请求全部 200；进程内单测同样覆盖 relay-only。
- ✅ 换网重建：`ConnectivityManager.registerDefaultNetworkCallback.onAvailable` → `restartTunnel()` 关闭旧隧道、清理状态并重新建连。模拟器用飞行模式开关验证：旧通道先 closed，0.7s 内新通道 open，会话/设备请求继续 200。
- 🚧 ICE restart（当前用重建而非 in-place restart）、弱网矩阵、背压与多路公平性未做。

#### 工具与开发环境

- ✅ `tools/dev.sh start|stop|restart|status|smoke`，独立 `mobile-dev` profile，默认 `127.0.0.1:3090`。
- ✅ `DSH_DEV_HOST=<LAN IP>` 绑定局域网地址；模拟器已直连 `192.168.0.101:3090` 完成配对。
- ✅ `tools/pair.mjs new|claim|devices|revoke|new-session|prompt|cancel|stream`。
- ✅ `mobile-dev` 默认模型指向本地 magpie（`opencode-go/deepseek-v4.1-flash`），新会话可真实跑回合。
- ✅ 上游插件自动更新已停用，测试不使用用户真实会话写入。

#### 测试证据

| 测试 | 结果 |
|---|---|
| 宿主 `npm test` | ✅ 89/89 |
| 契约 fixtures | ✅ `contract/validate.py` OK |
| `:core:design:testDebugUnitTest` | ✅ 5/5 Markdown |
| `:core:net:testDebugUnitTest` | ✅ E2EE/配对/集成用例 |
| `:app:assembleDebug` / `:app:lintDebug` | ✅ 0 error |
| `QrDecodeTest` | ✅ 2/2（ZXing 生成二维码 → Y 平面 → `QrDecoder`；非配对内容被忽略） |
| `LanDiscoveryTest` | ✅ 2/2（IPv6 URL + NSD 自注册/发现） |
| `:app:testDebugUnitTest` | ✅ 7/7 bridge 映射（凭据裁剪、工具/待办、P2P、隧道、持久线路、统计/终端/Git） |
| Flutter `flutter analyze` / `test` | ✅ 0 issue / 120/120（含 10 张 golden、双抽屉、玻璃三档、流式 Markdown、本地搜索/吸顶、入场动效、模型选择器、插件页、像素鲸鱼与启动页） |
| Go `go test` / `go vet` | ✅ 7/7 / 通过 |
| 模拟器 UI | ✅ 原生配对/列表/对话/工具/审批/提问/通知/重连；Flutter 列表/对话/发送 |
| 真机 | ⬜ 尚未系统验证 |

### 2.3 部分完成（🚧）

| 能力 | 已有 | 缺口 |
|---|---|---|
| 会话列表 | 标题/cwd 本地即时过滤；正文搜索；运行中/最近/更早吸顶分组；长按改名 | 宿主 `GET /sessions` 未实现 archived/before/limit；无会话列表无限滚动、归档视图、今天/昨天细分 |
| 工具卡 | terminal/diff/search/read/web/image 分型、状态、退出码、路径、增删行、展开参数/输出 | 无 subagent/plan 专用卡；无子代理进入 |
| 排队/steer | 运行中发送弹出“排队发送 / 打断并引导”；宿主支持 `auto/queue/steer` | 无排队消息区/删除 |
| 工作区/模型 | 会话级模型目录与选择（含推理档位）；`GET /workspaces` + 新建会话选工作区；只读工作区文件浏览（目录/文本页） | 无工作区改名/排序/新建；文件只读，无编辑/下载/搜索；单页 1000 行 |
| 附件/图片 | 图片内联 prompt、其他文件上传拿 receiptId、历史图片按需读回并显示 | 无拍摄、无多选批量、无重试断点；Flutter 依赖原生 picker |
| 设备管理 | 列表/作用域/撤销/重命名 | 无审计日志 |
| 进程死亡 | 前台服务降低被杀概率 | 进程被杀后不恢复 SSE；需服务持有连接 + 进程重建 |
| 扫码实拍 | 模拟器权限/界面/返回/解码测试 | 模拟器 `hw.camera.back=emulated` 黑屏；未用真机对准二维码 |
| LAN 跨机 mDNS | 宿主广播、App NSD 自注册测试 | WSL 与 Windows 模拟器多播不互通；未跨机端到端 |
| 错误恢复 | 断线提示/重连 | 缺口修复、resync 全量替换、弱网矩阵未系统化 |
| Flutter 构建 | add-to-app 可用 | Flutter 要求 Gradle 9.3/AGP 9.1，宿主仍是 8.13/8.7.3；靠 `-PskipDependencyChecks=true` + 显式 assets 同步 |
| Flutter 状态 | revision 全量快照 | 流式仍可能整棵树重建；未做 item diff/append；扫码/通知未 parity |

### 2.4 未开始（⬜）

- 子代理、计划/待办 UI。
- 会话归档/分组、审计日志。
- 离线缓存、性能门禁、CI 发布。
- 局域网零接触配对（明确后置）。
- 平板双栏、多语言（P2/P3）。

### 2.5 当前运行态

| 项 | 值 |
|---|---|
| 开发宿主 | `mobile-dev` profile，默认 `127.0.0.1:3090` |
| 模拟器 | Android 16 `dsh_test`（Windows `emulator.exe`），Wi-Fi 已连 `AndroidWifi` |
| 配对方式 | 默认 `adb reverse tcp:3090 tcp:3090` + `127.0.0.1`；LAN 模式直连宿主局域网 IP |
| 模型 | `magpie` / `opencode-go/deepseek-v4.1-flash` |
| APK | `android/app/build/outputs/apk/debug/app-debug.apk`；x86_64 debug 约 141 MB（Flutter 引擎已按 `ndkVersion` 剥离符号）；release arm64 约 60 MB（配置签名时为正式签名包） |
| Flutter | 3.50.3 / Dart 3.14.3，`/path/to/tooling/flutter` |
| Go | 1.27.5，`/path/to/tooling/go` |
| Android SDK | 35 + 36，build-tools 36.0.0，CMake 3.22.1 |
| Tailscale | 环境中有 `100.66.8.3` 地址，但 WSL 内无 `tailscale` CLI；需在 Windows/宿主侧配置 |

---

## 3. 已确认决策

| # | 决策 | 结论 | 状态 |
|---|---|---|---|
| 1 | 目标平台 | **仅 Android**；不做 iOS/KMP | ✅ 已确认 |
| 2 | 前端 | **Flutter 做前端**，add-to-app 嵌入现有 Android | ✅ 已确认，未开始 |
| 3 | 协议核心 | **Kotlin 保留** E2EE、SSE、凭据、Keystore、FGS、通知、LAN 发现 | ✅ 已确认 |
| 4 | Flutter 边界 | Flutter 只拿明文视图模型；不接触 deviceKey/credential；不直连宿主 | ✅ 已确认 |
| 5 | Go 边界 | **Go 只跑宿主侧**；做 WS/P2P/协议转换；不进手机、不重写 Node 网关 | ✅ 已确认，未开始 |
| 6 | P2P | **P2P 最优先**；Tailscale 与 WebRTC 都要，分阶段 | ✅ 已确认 |
| 7 | 穿透/中继 | 用 **Tailscale + Cloudflare**；不建多租户公网 relay | ✅ 已确认 |
| 8 | 网络优先级 | LAN → P2P（Tailscale/WebRTC）→ Cloudflare；可手动切换 | ✅ 已确认 |
| 9 | 协议转换 | 只做传输层（HTTP/SSE ↔ WS/DataChannel）；不做语义转换 | ✅ 已确认 |
| 10 | 规模 | **单用户**；无多租户、计费、HA | ✅ 已确认 |
| 11 | 新设备作用域 | 默认 `operator`；终端/写入默认关闭 | ✅ 已实现 |
| 12 | LAN 发现 | `_dsh-v2._tcp`；不复用上游 `_dsh-mobile._tcp`；不做零接触配对 | ✅ 已实现 |
| 13 | 推送 | P2 做自建 relay，可自托管；当前不做第三方推送 | ✅ 已确认，未开始 |
| 14 | 自动更新 | 禁止 App/插件进程内自更新，显式发版 | ✅ 已停用 |

### 3.1 与 v1 的差异

- **v1**：原生 Compose Android-only；**v2**：Flutter 前端 + Kotlin 核心，仍 Android-only。
- **v1**：自建 relay/推送为 P2；**v2**：P2P 优先，Tailscale/Cloudflare 兜底，WebRTC 作为 App 原生 P2P。
- **v1**：假设旧 `dsh-mobile-plugin` 基线；**v2**：使用新 `host-plugin` + `contract/`，旧插件只作参考。
- **v1**：UI 规范直接落 Compose；**v2**：同一套令牌落 Flutter，Compose 作为 parity 参考并最终冻结。
- **v1**：大而全；**v2**：按“已完成/部分/未开始”重排，避免把规划写成现状。

---

## 4. 总体架构

### 4.1 目标架构

```text
┌──────────────────────────────────────────────────────┐
│ Flutter UI（Dart）                                    │
│  配对 / 会话 / 对话 / 设置 / 线路状态                  │
│  只拿明文视图模型，不持有凭据                          │
└───────────────────────┬──────────────────────────────┘
                        │ MethodChannel + EventChannel
┌───────────────────────▼──────────────────────────────┐
│ Kotlin Core（Android，当前已存在）                     │
│  SessionRepository / DshApi / E2ee / CredentialStore  │
│  StreamService（FGS）/ InteractionAlerts / LanDiscovery│
│  DshTransport：HTTP/SSE | WebRTC DataChannel（规划）   │
└───────┬───────────────────────────────┬──────────────┘
        │ HTTP/SSE                      │ WebRTC DataChannel
        │                               │
        │                     ┌─────────▼──────────────┐
        │                     │ Go Host Agent（规划）   │
        │                     │ Pion Peer + Signaling  │
        │                     │ HTTP/SSE ↔ DataChannel │
        │                     └─────────┬──────────────┘
        │                               │ local HTTP/SSE
┌───────▼───────────────────────────────▼──────────────┐
│ DSH Host Plugin（Node，已存在）                        │
│  /api/mobile/v2：配对、设备、会话、SSE、输入、交互      │
└───────────────────────┬──────────────────────────────┘
                        │ 进程内扩展点
┌───────────────────────▼──────────────────────────────┐
│ DSH Host（Session / Agent / Workspace / ...）          │
└──────────────────────────────────────────────────────┘

外部路径：
  LAN 直连 / Tailscale（私有 P2P 或 DERP）/ Cloudflare Tunnel（公网兜底）
  WebRTC 信令：经 Tailscale/Cloudflare 暴露的 Go 服务
```

### 4.2 职责划分

| 组件 | 职责 | 不做什么 |
|---|---|---|
| Flutter | UI、导航、Markdown、工具卡、设置、草稿、线路展示 | 不实现 E2EE/SSE/凭据；不直连宿主 |
| Kotlin Core | 协议、E2EE、SSE、重连、Keystore、FGS、通知、LAN 发现、传输选择 | 不做页面；不把凭据交给 Flutter |
| Go Host Gateway/Agent | WS、P2P signaling、Pion peer、HTTP/SSE 桥、Host 重写、STUN/TURN（可选） | 不解密 v2；不存凭据；不进手机 |
| Tailscale | 私有 ingress、WireGuard P2P/DERP 兜底 | 不参与应用层协议 |
| Cloudflare Tunnel | 公网 ingress、兜底 | 不参与应用层协议 |
| Node host-plugin | v2 契约、设备/作用域、会话投影、SSE | 不感知 Flutter/Go/Tailscale |

### 4.3 Flutter 与 Kotlin 的边界

Flutter 通过 `DshBridge` 与 Kotlin 通信：

```text
MethodChannel("dev.dsh.mobile/bridge")
  snapshot()
  pair(uri, baseUrl)
  unpair()
  refreshSessions()
  createSession(workspaceId?, cwd?, agentPreset?)
  openSession(sessionId) / closeSession()
  loadOlder()
  send(text, mode)
  cancel()
  answerApproval(rpcId, outcome)
  answerQuestion(rpcId, answers)
  loadDevices() / revokeDevice(id) / renameDevice(id,name) / setScope(id,scope)
  lanStart() / lanStop()
  selectTransport(id) / probeTransports()

EventChannel("dev.dsh.mobile/state")
  app               凭据、会话摘要、设备、作用域、配对/错误、当前线路
  conversation/snapshot
  conversation/items（add/update/append）
  conversation/pending
  conversation/status
  lan/hosts
  transport/state
```

约束：

- 所有事件带 `revision`；Flutter 丢弃旧 revision；Activity 重挂时先 `snapshot()` 再订阅。
- 流式文本只传 `append` 增量，不每个 token 发全量会话。
- **凭据、deviceKey、签名密钥永不出现在 Channel 参数/日志里**。
- Flutter 卸载/被杀不影响 Kotlin repository 与 FGS；回来重新 snapshot 补齐。
- QR 解码在 Flutter（`mobile_scanner`），结果交给 Kotlin `pair()`；LAN 发现留在 Kotlin。
- 附件（未来）：Flutter 选择 URI → Kotlin 读取/上传；Flutter 不实现 v2 上传协议。

### 4.4 Go 宿主网关边界（已归档，见 5.9）

> v4.0 起 Go 宿主进程不再随产品发布；下列内容仅记录历史实现。P2P 对端迁入 Node 插件（`werift`），入口由 `mobile-ingress` 承担。

规划中的 Go 进程（单二进制，默认 `127.0.0.1:3091`）：

- `/api/mobile/v2/*`：HTTP/SSE 透明代理。
- `/ws`：WebSocket 统一传输（请求/事件/取消/心跳）。
- `/rtc/ws`：WebRTC 信令（SDP/ICE）；DataChannel `dsh` 已用于 P2P 探测，后续承载 v2 HTTP/SSE 帧。
- `/gateway/health`：本机与上游健康。
- Host 重写为 `127.0.0.1:3090`，避免每个公网域名都配置 DSH `--trusted-host`。
- SSE 逐帧 flush，禁缓冲；连接/背压/限流（单用户轻量）。
- Pion peer：把 DataChannel 帧桥到本地 HTTP/SSE。
- **不终止 E2EE、不重新签名、不记录请求体/凭据**。
- 不做多租户、计费、HA、Node 网关重写。
- Tailscale/Cloudflare 指向 Go Gateway；P2P 建立后数据不经过它们。

### 4.5 为什么保留 BFF

DSH 的内部 Typert API 是 pre-stable、按 Host 构建期生成，Kotlin/Flutter 直连会把内部类型编译进 APK。BFF 是唯一能按 App 节奏发版、做事件折叠/分页/权限/兼容的地方。移动正式面控制在约 30 个端点，其余实验路由不再扩展。

### 4.6 设备身份与作用域

| 概念 | 设计 | 状态 |
|---|---|---|
| 设备 | 配对生成 `deviceId` + 名称 + 平台/型号 + 首次/最后在线 | ✅ |
| 凭据 | 每设备 256bit 主密钥；宿主只存摘要；`X-Dsh-Device-Credential` | ✅ |
| 配对票据 | 单次、120 秒、绑定 `instanceId`；二维码/深链 | ✅ |
| 作用域 | `viewer` < `operator` < `admin`；新设备默认 operator | ✅ |
| 撤销 | `DELETE /devices/{id}` 立即失效；下一请求 401 | ✅ |
| 审计 | 配对/撤销/作用域变更/新建会话留痕，保留 30 天 | ⬜ |
| 重命名 | `PATCH /devices/{id}` name 字段 + App 设置页铅笔入口 | ✅ |

### 4.7 后台模型

- Kotlin `AppContainer` 属于 Application，`SessionRepository` 在进程存活期间持续持有 SSE。
- `StreamService` 是 `dataSync` 前台服务，只负责保持进程优先级和常驻通知，不持有协议状态。
- Flutter Activity 销毁不影响 repository；重新挂载时 `snapshot()` 补齐。
- 进程被系统杀死后目前**不会**自动恢复 SSE；这是 M5 的工作：服务持有连接/进程重建/通知恢复。
- 通知点击、`dshpair://` 深链仍由 Activity 接收并写入 Kotlin repository；Flutter 只按状态导航。

---

## 5. 传输与可达性

### 5.1 传输栈

```text
DshTransport（Kotlin 接口）
  ├─ LanHttpTransport        LAN 直连
  ├─ TailscaleHttpTransport  Tailscale 内 HTTP/SSE
  ├─ CloudflareHttpTransport Cloudflare Tunnel
  └─ WebRtcTransport         DataChannel（阶段 2）
```

| 路径 | 状态 | 数据是否直连 | 说明 |
|---|---|---|---|
| LAN 直连 | ✅ | 是 | 最低延迟；模拟器/真机同网 |
| LAN mDNS 发现 | ✅ | — | 只预填地址，不配对 |
| Tailscale HTTP/SSE | ⬜ | 取决于 Tailscale（direct/DERP） | 手机需装 Tailscale；私有 |
| Cloudflare Tunnel | ⬜ | 否，中继 | 公网兜底；可加 Access |
| Tailscale P2P | ⬜ | WireGuard direct 优先 | 阶段 1 |
| WebRTC/Pion P2P | 🧪 | UDP 直连优先，对称 NAT 走 TURN | 持久线路 + relay-only 已验证；ICE restart/弱网未做 |
| 自建公网 relay / P2P 打洞 | ❌ | — | 不做 |

默认优先级建议：

1. **LAN**（同网、低延迟）
2. **Tailscale**（已启用且 direct）
3. **WebRTC P2P**（无 Tailscale 或 Tailscale 不可用）
4. **Cloudflare**（兜底）

允许用户在设置里把 WebRTC 置顶；线路选择必须可解释、可手动切换。

### 5.2 LAN 与 mDNS

- 宿主绑定非回环地址时发布 `_dsh-v2._tcp`：
  - PTR：`_dsh-v2._tcp.local` → `<name> (<instanceId>)._dsh-v2._tcp.local`
  - SRV：实例名 → 端口/target
  - TXT：`proto=2`、`instance`、`path`、`name`
  - A/AAAA：绑定地址
- App `NsdManager` 浏览，过滤 `proto=2`，选中后填 base URL；仍要扫码/粘贴票据。
- 旧版 `_dsh-mobile._tcp` 属于上游 0.5.x，不复用。
- 绑定 `127.0.0.1` 时不广播；WSL 与 Windows 模拟器多播不互通，跨机 mDNS 未端到端验证。

### 5.3 Tailscale（阶段 1）

- 宿主加入 tailnet；手机装 Tailscale 并登录同一 tailnet。
- `tailscale serve --bg 3091` 暴露 Go Gateway，或直接用 tailnet IP + 端口。
- ACL 只允许单用户设备；Tailscale 负责 WireGuard direct/DERP。
- App 保存 Tailscale MagicDNS URL；`/health` 探活；显示“直连/中继”状态。
- 验收：`tailscale status`/`tailscale ping` 确认 direct/relay；关 Tailscale 自动落 Cloudflare。
- 当前 WSL 环境无 `tailscale` CLI，需在 Windows/宿主侧配置；WSL 有 `100.66.8.3` 地址可作参考。

### 5.4 Cloudflare Tunnel

- `cloudflared tunnel` 指向 `127.0.0.1:3091`；公网 HTTPS/WSS。
- 可选 Cloudflare Access 做单用户身份层；v2 设备凭据仍是最终授权。
- SSE 需禁缓冲、逐帧 flush；WebSocket 需心跳。
- 作为 Tailscale/P2P 失败时的兜底；不作为默认路径。

### 5.5 P2P 阶段 1：Tailscale

目标：用最低成本验证“P2P 优先、失败中继”的产品体验。

- 配对串包含 LAN/Tailscale/Cloudflare 多个 URL。
- App 依序探测；记录当前线路、延迟、直连/中继。
- 不写 WebRTC，不改 Kotlin 协议。
- 预计 1 周；阶段结束 P2P 已可用（依赖 Tailscale 客户端）。

### 5.6 P2P 阶段 2：WebRTC/Pion（v4.0 起改由 Node/werift 承载，见 5.9）

> 协议（`/rtc/ws`、hello、二进制帧、12 KiB 分片）保持不变；实现从 Go/Pion 迁到 Node/`werift`，Android 端不改。

```text
Android Kotlin core
  WebRTC PeerConnection + DataChannel
  Signaling WSS client
        │ SDP/ICE（经 Tailscale/Cloudflare 暴露的 Go 服务）
        ▼
Go Host Agent
  Pion PeerConnection + DataChannel
  Signaling WebSocket
  DataChannel ↔ HTTP/SSE 桥
        │
        ▼
DSH host-plugin（127.0.0.1:3090）
```

状态（2026-12-13）：信令、DataChannel 与 HTTP/SSE 隧道均已实现并在模拟器打通（`/rtc/ws`；health 54ms、8 个会话、SSE baseline 1 帧）。实际帧格式为二进制 `[type:1][streamId:4][len:4][payload]`，12 KiB 分片；下面的 JSON 示例仅保留为语义参考。

规则：

- Kotlin 仍是协议核心；DataChannel 只承载现有 v2 加密信封。
- Go 只在宿主侧；不做 gomobile，不进手机。
- 信令只交换 SDP/ICE；消息数据不走信令。
- 配对串下发 `signalUrl`、`signalToken`、`hostFingerprint`；App 校验 DTLS 指纹，防中间人。
- DataChannel 帧（示例）：

```json
{"t":"req","id":"1","method":"GET","path":"/api/mobile/v2/sessions","body":""}
{"t":"res","id":"1","status":200,"body":"<base64>"}
{"t":"evt","id":"1","seq":42,"data":"<base64 SSE 帧>"}
{"t":"end","id":"1"}
```

- 单消息约 16KB，SSE 大帧分片/重组；控制帧与流帧分两条 channel，避免队头阻塞。
- STUN 必选；TURN 可选。P2P 失败先回退 Cloudflare/Tailscale HTTPS，不强制 TURN。
- ICE restart、Wi-Fi/蜂窝切换、Doze/FGS 必须验证。
- 安全：DTLS + v2 E2EE 双层；信令/TURN 只见密文/元数据；日志不记明文。
- P2P 无法保证 100%；UI 必须显示“直连/中继”，不能把中继伪装成 P2P。

### 5.7 多 URL 与选路

P2P 线路开启时，`tunnelEnabled` 会禁用自动选路与其他线路切换；所有 v2 请求经本地 HTTP 代理进入 DataChannel。关闭后回到普通多 URL 逻辑。

配对 payload 已有 `urls` 数组；扩展宿主 CLI：

```sh
node tools/pair.mjs new --instance dev4001 \
  --url http://192.168.0.101:3091 \
  --url https://dsh-host.tailnet.ts.net \
  --url https://dsh.example.com
```

App 现状：

- ✅ 配对时保存 `urls`；设置页「线路」可添加/删除、并发探测、手动切换，选择持久化到加密凭据。
- ✅ 探测显示可达/延迟；切换到第二线路（Go 网关）后会话列表与 SSE 正常。
- ✅ 自动选路：启动/回前台/网络变化并发探测；当前线路可达时保持不动，否则切到第一个可达线路；最近成功的 origin 就是持久化的 `baseUrl`，下次优先。
- ✅ 失败回退：SSE 连续失败 2 次（约 3.5 秒）且开启自动选路时，探测其他 origin 并切换后重放历史。
- ⬜ 用户自定义优先级（目前顺序 = 当前 + 添加顺序）；Tailscale/Cloudflare 地址仍由用户手工加入，宿主 CLI 已支持重复 `--url`。

### 5.8 后台与网络切换

- Kotlin FGS + repository 持有 SSE；Flutter Activity 可被杀。
- 回前台：`snapshot()` + 增量补齐。
- 网络切换：立即重连；失败按 0.5s→1s→2s→…→30s 退避 + 抖动。
- 心跳 15 秒；连续 2 次丢失视为断线。
- 进程死亡恢复、缺口修复、resync 全量替换：M5。

### 5.9 v4.0 传输架构修订（2026-12-13，规划中）

本节取代 4.4（Go 宿主网关）与 5.6（Pion P2P）中的运行时实现部分。目标：**去掉 Go 宿主进程**，把 WebRTC 对端搬进 Node 插件，把 tailnet 嵌进 APK，同时保留 Cloudflare 作为正式线路。

#### 决策

| 项 | 决定 |
|---|---|
| Go 宿主侧 | 功能对齐后归档删除；不再维护二进制、Pion/TURN 升级与独立端口 |
| P2P | Node 插件内用 `werift` 做 `/rtc/ws` 对端，协议与帧格式保持不变，Android 零改动 |
| tailnet | App 内用 `tsnet` + gomobile（AAR），只覆盖 App 自身流量；交互式登录，不做整机 VPN |
| Cloudflare | 保留为正式线路：快速隧道 + 命名隧道，可选 Access Service Token |
| MQTT | **不做**（公共 broker 会让 HTTP 头/凭据明文过第三方） |
| 移动入口 | 插件内新增独立 `mobile-ingress` HTTP 服务，Host 改写到回环上游；**不依赖 `--trusted-host`** |
| 线路模型 | `{url,name,transport,source}`；`http` 本期实现，`tcp` 预留；宿主下发只读 |
| 安全 | `/rtc/ws` 握手校验设备凭据；未配对/已撤销设备拒绝；日志不含密钥与请求体 |
| 稳定性 | 长连接由稳定层持有，插件热更新不重建隧道；声明 DSH 代际 `peerDependencies` |

#### 拓扑

```text
Android App
  ├─ Flutter UI / Kotlin 协议核心（v2 信封、SSE、Keystore）
  ├─ 直连线路 ──────────────► mobile-ingress :51887
  ├─ SOCKS5 → tsnet ───────► mobile-ingress（tailnet IP）
  ├─ P2pTunnel → DataChannel ► plugin /rtc/ws（WebRTC/werift）
  └─ https 线路 ───────────► Cloudflare → mobile-ingress

mobile-ingress（Node，仅 /api/mobile/v2/* 与 /rtc/ws）
  Host: 127.0.0.1:<DSH web port>，剥离逐跳头，SSE 直通
        │
        ▼
DSH webServer + host-plugin（现有 v2 路由）
```

#### 为什么用独立入口（“更稳”选项）

- DSH 的 `trustedHosts` 默认只信回环与绑定地址；Cloudflare/tailnet 的 Host 会被 403，且不同部署的 Host 组合不可穷举。
- 入口只转发移动 API 与信令，不暴露完整 DSH Web UI；Host 统一改写为 `127.0.0.1:<port>`，任何外部域名都无需改 DSH 启动参数。
- 同一入口同时服务 LAN、tailnet、Cloudflare：换端口只需重配线路，不需要动 DSH 本身。
- 路径白名单：`/api/mobile/v2/*`、`/rtc/ws`；其余 404。升级请求按原始 socket 转发。

#### 线路模型（对齐上游 `docs/line-integration.md`）

```kotlin
data class Line(
  val url: String,                 // http(s) 或 host:port（tcp 预留）
  val name: String = "",
  val transport: String = "http",  // http | tcp
  val source: String = "user",     // pair | host | user
)
```

- 最多 16 条，`name` ≤80，`url` ≤300，去重，禁止用户名密码/查询串/`#`。
- `source=host` 由宿主心跳/能力接口下发，App 只读；`source=user` 手填，不被宿主覆盖。
- 旧凭据的 `altUrls` 反序列化为 `Line(source="pair")`。
- 线路只解决“怎么走到宿主”，握手/鉴权/加密仍走同一套 v2 信封。

落地（2026-12-13）：
- `core:model/Lines.kt` 是唯一规则源：`migrate(baseUrl, altUrls)`、`merge(saved, baseUrl, hostLines)`、`sameUrl`；`LinesTest` 5/5。
- `Capabilities.lines` 承载宿主线路；`SessionRepository` 在启动、回前台、探测前拉取，合并进 `state.transports`，`readOnly=true` 的行不能删除/改名/排序。
- `Credentials.lines` 落盘；旧 `altUrls` 在加载时迁移，之后只写 `lines`。活跃 origin 仍是 `baseUrl`，宿主线路轮换后自动选路会把它补成 `pair` 行。
- 当前客户端只接受 `transport=http`；`tcp` 行会被过滤并提示“暂不支持”，留到需要裸 TCP 转发时再实现。
- UI：Flutter 设置页显示名称+URL+锁图标，添加对话框支持名称；bridge 新增 `addLine(url,name)`，旧 `addTransport` 保留。

#### P2P

- `/rtc/ws` 仍由 `hello{version,iceServers,relayOnly}` → offer → answer 驱动；帧格式 `[type:1][id:4][len:4][payload]` 与 12 KiB 分片不变。
- 握手加 `Authorization: Bearer <device credential>`，插件查设备库；空/撤销设备直接 401，不建 PeerConnection。
- 路径状态对外显示 `direct | punching | relay | failed`；`direct` 只在 ICE 连通且 DataChannel 打开后置上。
- 候选经已通的信令交换；ICE 只走 UDP，tailnet/CF 等 TCP 中继 origin 不启 P2P。
- TURN 不内嵌；需要中继时用 tailnet/DERP 或外部 TURN 配置。

#### tailnet in APK

- `android/tailnet-go`：`tsnet.Server` + 本地 SOCKS5；gomobile 只导出字符串/整数，固定错误码，密钥不出 Go 层。
  - 导出面：`Start(dir, hostname, authKey) (*Node, error)`、`ProxyAddr()`、`LoginURL()`、`StatusJSON()`、`Close()`；authKey 留高级入口，默认交互登录。
  - SOCKS5 只支持 no-auth + CONNECT（IPv4/IPv6/域名），域名在 tailnet 内解析；不支持 BIND/UDP ASSOCIATE。
- Android 必须带 netmon 兜底：`net.Interfaces` 被拒时用 UDP 出口地址合成接口（对齐上游 `tailcat-host/mobile/android_net.go`）。
  - 兜底只在 `GOOS=android` 且 `net.Interfaces` 失败后触发；用 `feature.Register("dshandroidnet")` 注册，不污染桌面构建。
- 状态目录在 App 私有目录，`allowBackup=false`；登录用 AuthURL，AuthKey 仅高级选项存 Keystore。
  - Kotlin 从 tsnet 日志里提取 `https://login.tailscale.com/...`，设置页直接打开浏览器；轮询 `StatusJSON()` 直到 `running`。
- 构建用 `ts_omit_*` 裁剪 AAR；AAR 入库，避免每次构建跑 gomobile。
  - 现行命令：`gomobile bind -target=android/amd64,android/arm64 -androidapi 26 -javapkg=dev.dsh.mobile.tailnet`；x86_64 AAR 约 16 MB，debug APK 增加约 33 MB。
  - `go.mod` 需要 `tool golang.org/x/mobile/cmd/gobind`（新版 gomobile 强制），tailscale.com 与上游 tailcat-host 同版本锁定。
- 节点名 `dsh-phone-<deviceId 后 8 位>`；只监听回环 SOCKS，不对 tailnet 开入站。
  - 路由判定：URL host 落在 `100.64.0.0/10` 或 `fd7a:115c:a1e0::/48` 且 tailnet 已运行、P2P 未占用时，OkHttp 走 SOCKS；其余线路仍直连。
  - 线路里填宿主 tailnet IP（如 `http://100.x.y.z:3090` 或 ingress 端口）；MagicDNS 名称暂不支持，因为 OkHttp 会先做本地 DNS。
  - `filesDir/tailnet` 在解配时不删除，换配对不用重新审批；整机不建 VpnService。

#### Cloudflare

- 两档：`trycloudflare` 快速隧道用于验证；命名隧道 + 自有域名用于长期。
- `cloudflared` ingress 指向 `http://127.0.0.1:51887`；宿主侧自动写 ingress/CNAME，端口变更跟随。
- CF API Token 只在宿主；手机只拿到 URL。Access 可选，启用时对匹配 host 注入 `CF-Access-Client-Id/Secret`，存 Keystore。
- SSE 依赖现有 15s heartbeat 保活；Cloudflare 侧不缓存、不改写。

落地（2026-12-13）：
- `src/cloudflare.js` 由插件拉起 `cloudflared`：quick 从日志解析 `https://*.trycloudflare.com`，named 用 token + 配置域名；1s→30s 退避重启，卸载 SIGTERM，token 不进 URL/日志。
- 就绪后经 `capabilities.lines` 下发 `{url,name,transport:'http',source:'host'}`；手机只读显示，重启/回前台重新拉取。`cloudflare.enabled` 默认关闭，`ingress.enabled=false` 时只告警不启动。
- 命名隧道的 DNS 与 tunnel ingress 需用户提前指向 `http://127.0.0.1:51887`；插件不调用 Cloudflare API（没有 zone 凭据时不假装能自动写 DNS）。
- **未做**：Access Service Token 的端到端注入（需要把 client id/secret 安全地放进手机 Keystore 并在 OkHttp/WS 上带 `CF-Access-Client-Id/Secret`），留到 D 阶段；当前若开了 Access，手机请求会被 302 拦下。

#### 稳定性与兼容

- `src/shell/transport-host.js` 持有 RTC 会话与入口服务；业务代热更新不重建长连接。
- 路由只用 `ctx.webServer.register/registerUpgrade`，避免与旧代重复注册。
- `peerDependencies` 按 DSH 代际声明；发版前跑渠道解析检查；无头部署注明 Node 版本下限。
- 契约补 E2EE 测试向量、`serverTime`/`credentialExpiresAt`、设备元数据与旧配对错误码。

#### 里程碑（v4.0）

| 阶段 | 内容 | 工期 |
|---|---|---|
| A | werift `/rtc/ws` PoC → 隧道移植 → 模拟器 | ✅ 2026-12-13 |
| B | tsnet Go 封装/SOCKS + AAR + Kotlin + 路由 | ✅ 代码/构建/登录态；数据面待账号授权 |
| C | mobile-ingress + Cloudflare 双档 + 线路模型 | 5–6 天（ingress 已完成） |
| D | 热更新/兼容/契约加固 | 3–4 天 |
| E | 文档、Go 归档、记忆 | 2 天 |

验收：Node P2P 会话/SSE；tailnet 登录后冷启动免登录；CF 线路 30 分钟 SSE；Host 非白名单返回 403 的反向用例；三线路切换与失败回退。

---

## 6. 协议设计

### 6.1 v2 信封

- 请求头：`X-Dsh-Proto: 2`、`X-Dsh-Device-Credential`、`X-Dsh-Key-Id`、`X-Dsh-Ts`、`X-Dsh-Nonce`、`X-Dsh-Sig`。
- 请求体：`{"v":2,"c":"<base64(nonce||ciphertext||tag)>"}`。
- 响应：`{v,n,c}`；401/403/503 可保留明文，便于配对排错。
- AAD：`v2|up|METHOD|PATH`；响应 `v2|down|METHOD|PATH|ts|nonce`；SSE `v2|down|sse|PATH|ts|nonce|seq`。
- 规范串：`v2\nMETHOD\nPATH\nQUERY\nTS\nNONCE\nHEX(sha256(wireBody))`。
- 时间窗 ±120 秒；nonce 去重 ≥5 分钟；重放拒绝。
- 配对：`dshpair://v1?data=base64url(JSON)`，票据 120 秒、一次性、绑定 `instanceId`；凭据 365 天。
- E2EE 与 TLS 独立；隧道/中继不可见明文。

### 6.2 端点面

| 端点 | 状态 | 说明 |
|---|---|---|
| `GET /health` | ✅ | 探活 |
| `GET /capabilities` | ✅ | proto/contract/features/limits/host |
| `POST /pair/claim` | ✅ | 一次性票据兑换 |
| `GET /devices` | ✅ | 设备列表 + 当前设备 |
| `PATCH /devices/{id}` | ✅ | 改作用域、重命名 |
| `DELETE /devices/{id}` | ✅ | 撤销 |
| `GET /sessions` | 🚧 | 基础列表已实现；archived/before/limit 未实现，当前 hasMore=false |
| `POST /sessions` | ✅ | admin；workspaceId/cwd/agentPreset |
| `GET /sessions/{id}` | ✅ | 会话详情/水位 |
| `PATCH /sessions/{id}` | ⬜ | 模型/预设/归档 |
| `GET /sessions/{id}/messages` | ✅ | before/after/limit |
| `GET /sessions/{id}/stream` | ✅ | SSE |
| `POST /sessions/{id}/prompt` | ✅ | auto/queue/steer |
| `POST /sessions/{id}/cancel` | ✅ | 停止 |
| `POST /sessions/{id}/queue` | ⬜ | 队列快照/删除 |
| `POST /approvals/{rpcId}` | ✅ | 审批 |
| `POST /questions/{rpcId}` | ✅ | 提问 |
| `GET /workspaces` | ✅ | 工作区列表 |
| `GET /workspaces/{id}/files` | ✅ | 目录列表（只读） |
| `GET /workspaces/{id}/file` | ✅ | 文本页（只读） |
| `GET /sessions/{id}/models` | ✅ | 模型列表 |
| `POST /sessions/{id}/model` | ✅ | 会话模型选择 |
| `POST /sessions/{id}/upload` | ✅ | 文件暂存 → receiptId |
| `POST /sessions/{id}/attachment` | ✅ | 历史图片读回 |
| `GET /search` | ✅ | 消息正文检索（宿主索引关闭时 503） |
| `GET /workspaces/{id}/git` | ✅ | 只读摘要：分支/HEAD/上游/工作区计数 |
| `GET /workspaces/{id}/git/diff` | ✅ | 单文件受限 diff（仓内路径、200 KiB） |
| `GET /workspaces/{id}/git/log` | ✅ | 最近提交（新→旧） |
| `GET /sessions/{id}/stats` | ✅ | 宿主投影统计/token/上下文压力 |
| `GET/POST /sessions/{id}/terminals` | ✅ | admin 专属持久 shell（宿主用户权限） |
| `POST …/terminals/{tid}/input` | ✅ | 命令行输入 ≤ 8 KiB |
| `GET …/terminals/{tid}/output` | ✅ | `after` 轮询去 ANSI 增量 |
| `DELETE …/terminals/{tid}` | ✅ | 结束宿主进程 |
| `POST /pair/request` | ❌ | 零接触配对，不做 |

正式面目标 ≤30；当前实现 15 条主路径。

### 6.3 SSE 语义

- 首帧 `baseline { lastSeq, running, status, pendingInteractions }`。
- 之后按 `seq` 单调递增；`seq <= watermark` 丢弃；同 seq 只应用一次。
- 缺口：`GET /messages?after=watermark` 补齐；`resyncRequired` 时重拉 baseline + 尾部一页并整表替换（🚧 未完整实现）。
- 心跳 15 秒；2 次丢失断线。
- 前后台：退后台由前台服务保持 SSE，不主动断开；回前台先 snapshot 再用 `after` 补齐。
- 网络切换：立即重连；其他失败指数退避 + 抖动。
- 流式合帧目标：16–33ms 合并 `assistant/chunk`，不改最终文本；当前消息合并逻辑已按事件去重。
- `turn/end` 规范化：`completed|cancelled|failed|interrupted` + 可选 `error`。

### 6.4 节点并集

| 节点 | 状态 | 说明 |
|---|---|---|
| `message`（user/assistant，含 reasoning） | ✅ | 文本 + 推理 |
| `tool` | ✅ | 按 callId 合并 call/result；标题/输出/truncated |
| `context` | ✅ | `kind:"context"`，默认折叠 |
| 审批/提问 | ✅ | 待办卡片 + 通知 |
| 回合状态 | ✅ | running/completed/failed/cancelled |
| 未知事件 | 🚧 | 建议保留 `type` 折叠；当前 DTO 未完整覆盖 |
| terminal/diff/read/search/web/image | 🚧 | `meta.kind` 已有，UI 通用渲染 |
| subagent/plan/todo/goal/deliverable | ⬜ | 需契约 + UI |

原则：信息不丢，只分层；折叠内容一次点击可见；错误/审批命令不折叠。

### 6.5 WS/P2P 帧（规划）

- 传输层统一 `req/res/evt/end/cancel/ping/pong`。
- 请求保留 method/path/query/headers/body；Go 不重签、不解密。
- SSE 帧逐条 `evt`，保序；`end` 结束；慢客户端断开。
- DataChannel 大帧分片；控制/流分离。
- 信令：`hello/offer/answer/ice/ready/error`；单用户 token + 指纹校验。

### 6.6 LAN 发现

- 服务类型：`_dsh-v2._tcp`。
- 广播不含凭据/票据；只用于预填地址。
- App 只接受 TXT `proto=2`；不把旧 `_dsh-mobile._tcp` 混入。
- 发现不等于配对；配对仍需票据。

### 6.7 错误、幂等、时钟

- 统一 `{ok:false,error:{code,message,retryable,details?}}`；`code` 稳定，`message` 可本地化。
- 写操作 `Idempotency-Key`/`clientMessageId`；重复请求返回首次结果。
- 时钟偏移：宿主返回 `serverTime`；App 记录 offset；±120 秒窗口。
- 版本：`capabilities.proto/contract/minApp/features`；未知字段忽略；未知事件保留类型。

---

## 7. Flutter 前端

### 7.1 形态

- Flutter module `flutter_ui/`，add-to-app 嵌入现有 Android 工程。
- Flutter `FlutterMainActivity` 是唯一 launcher；Compose `MainActivity` 仅保留无 UI 的旧通知转发，防止历史 PendingIntent 落到空白原生页。
- 设置、配对、列表、对话全部由 Flutter 承担；不再提供“切回原生”入口。
- 使用缓存 `FlutterEngine`，避免每次进入重建；Flutter 与 Kotlin 同进程。
- Flutter 只产出 Android；不使用 Flutter Web/Desktop。

### 7.2 Bridge

命令/事件见 4.3。实现要求：

- `MethodChannel` 参数用 typed map；复杂工具参数用 JSON 字符串。
- `EventChannel` 用 revision + 增量；流式文本 `append`。
- Kotlin 侧 `BridgeController` 观察 `SessionRepository.state`，做 diff；不修改 repository 语义。
- 命令返回 `{ok,error?}`；错误文案来自现有 `friendly()`。
- Bridge 层单测覆盖：snapshot、session 切换、item diff、pending、错误映射。

### 7.3 状态与导航

- Flutter 状态管理建议 Riverpod；`AppStore` 持有 app snapshot + conversation。
- 导航：
  - 无凭据 → 配对页
  - 有凭据、无打开会话 → 会话列表
  - 打开会话 → 对话页
  - 设置/设备为独立页
- 通知/深链由 Kotlin 打开会话，Flutter 根据 state 自动导航。
- 回前台强制 `snapshot()`，避免 Activity 重建后状态过期。

### 7.4 页面

| 页面 | 内容 |
|---|---|
| 配对 | 扫码、粘贴、深链、LAN 发现、多 URL 选择、失败分类 |
| 会话列表 | 刷新、空态/错误、管理员新建、作用域门禁、线路状态 |
| 对话 | 流式文本、推理、上下文、工具卡、审批/提问、发送/停止、加载更早 |
| 设置 | 设备列表/作用域/撤销/重命名、线路选择、关于 |
| 线路 | 当前路径、延迟、直连/中继、手动切换 |

### 7.5 设计规范

令牌与 DSH/Compose 同源：

| 项 | 值 |
|---|---|
| 圆角 | 4/8/12/16/20/28 dp |
| 字号 | 13 行详情 / 15–16 正文 / 20 标题；字重 ≤500 |
| 颜色 | `DshColors` 语义 token；禁止 Material You 动态取色 |
| 动效 | 160ms `cubic-bezier(0.4,0,0.2,1)`；reduce motion 置 0 |
| 触控 | ≥48dp 热区；无 hover-only 操作 |
| 输入 | ≥16sp；不自动聚焦/弹键盘；`imePadding` |
| 布局 | 390dp 首要验收；正文最大 720dp；200% 字体不裁切（`layout_test.dart` 覆盖插件内容/模型选择/审批提问/统计/终端） |
| Markdown | 标题/粗斜体/行内代码/围栏代码/列表/任务列表/引用/表格/链接/实体；代码块复制；>200 行折叠 |
| 错误/审批 | 不折叠；审批命令完整；危险操作二次确认 |
| 无障碍 | 图标 contentDescription、TalkBack 顺序、RTL；开关/会话卡/抽屉项/插件开关合并语义，`semantics_test.dart` 断言 label 与 role |

Flutter 实现建议：

- `DshTheme` + `DshSpace` + `DshRadius` + `DshColors` 扩展；Material 3 只做骨架。
- Markdown 解析用 Dart `markdown` + 自定义 block/inline widget，保留 Compose 版行为；表格/代码/链接单独 golden test。
- 列表用 `ListView.builder`/`CustomScrollView`；流式合并 16–33ms。
- 不把 Markdown 渲染成 WebView。

### 7.6 平台集成

| 能力 | 实现 |
|---|---|
| 扫码 | 原生 `QrScanActivity`（CameraX + ZXing）→ `bridge.pair(uri)` |
| 通知 | Kotlin `InteractionAlerts`；Flutter 不创建通道 |
| 前台服务 | Kotlin `StreamService`；Flutter 不持有 |
| 通知点回 | Kotlin 打开 session；Flutter 按 state 导航 |
| 深链 | Activity 接收 `dshpair://`；Kotlin 配对 |
| LAN 发现 | Kotlin `LanDiscovery` → events |
| 凭据 | Kotlin Keystore；Flutter 无接口读取 |
| 文件/图片（未来） | Flutter 选择 URI → Kotlin 上传/读取 |

### 7.7 Parity 与冻结

- 先做只读 parity：列表、对话、Markdown、工具、审批/提问、设置。
- 再做写操作：发送/停止/审批/提问/新建会话。
- ✅ Parity 清单已通过，Flutter 设为 launcher；Compose 前端冻结且不可达。
- 冻结后不再同时改两套 UI；协议/网络改动只动 Kotlin，Flutter 通过 bridge 适配。

---

### 7.8 会话右抽屉的插件内容（v5.12）

桌面端会话面板（`conversation.session.panel.section`）是浏览器 React slot，宿主没有“会话级 UI 清单”，因此移动端分三层实现：

| 层 | 内容 | 数据来源 |
|---|---|---|
| 官方六区（原生） | 交付物、子智能体、共享任务、后台任务、计划与待办 | 宿主 `GET /v2/sessions/{id}/plugin-content` |
| 通用回退 | 未适配插件的 wire projection / `plugin:*` record，原始 JSON | 同一响应里的 `others`（默认仅 projection；record 需宿主配置 `pluginContent.pluginRecords`） |
| Web 面板（实验） | 任意浏览器插件面板原样显示 | 主人配置的 `webUi.url`；手机原生 WebView 打开完整 Web UI |

- 右抽屉顺序：会话卡 → 环境 → 官方六区/其他插件数据 → 工具（文件/终端/变更/统计）→ 电脑 Web 面板（仅配置后）。
- 空区隐藏；每区超过 5 行折叠；每区独立 `error`/`retryable`，抽屉打开时拉取，运行中 3 秒刷新。
- 计划与待办：读 `todos`/`plan` 投影，行状态 completed/in_progress/pending，`active` 显示“计划模式”；无投影时整区隐藏。
- 交付物：文本/图片内嵌预览；其他文件用 `FileProvider` 写入 `cache/deliverables/` 后交给系统应用。
- 后台任务：展开按 1 秒增量读取输出（宿主 `readAt`，不推进模型游标）；停止按钮两次点击确认。
- 子智能体：打开子会话并记录父栈；一次性/外部子会话隐藏输入区，返回键先回父会话。
- Web 面板：`webUi.url` 来自 capability，宿主不自动推导 `127.0.0.1`；只允许同源导航，无 JS bridge，禁止文件选择/下载，退出时清 cookie、storage 与缓存；不扩展 ingress，也不把设备凭据带进 WebView。
- 契约：`contract/openapi.yaml` 的四个 `plugin-content` 路由与 `PluginContent*` schema；`features` 增加 `pluginContent`。

## 8. 路线图与验收

### 8.1 M2：Flutter parity + 传输基础（6–8 周）

| 子阶段 | 内容 | 状态 |
|---|---|---|
| M2a PoC | Flutter module、bridge、只读会话/对话、发送 | 🧪 已完成，模拟器验证 |
| M2b UI parity | 配对/列表/对话/设置/工具/审批/提问/Markdown | ✅ 主路径、真实 pending、扫码/深链/通知/FGS 全通 |
| M2c 传输基础 | 多 URL、线路 UI、自动选路、Tailscale/Cloudflare | 🚧 多 URL/探测/切换/自动选路/失败回退已完成；Tailscale/Cloudflare 待配 |
| M2d 测试 | widget/golden/bridge/integration | ✅ 28 个 widget/bridge 用例 + 4 张 golden + 390dp/200% 布局守卫；真实宿主集成测试与模拟器 P2P 隧道验证通过 |

验收：

- Flutter 能完成原生 App 当前全部主路径。
- 线路可在 LAN/Tailscale/Cloudflare 间切换；失败自动回退。
- 通知/深链/前台服务行为与原生一致。
- Flutter 不出现 deviceKey/credential。
- 390dp、200% 字体、深色无裁切。

### 8.2 M3：P2P（8–12 周）

| 子阶段 | 内容 | 状态 |
|---|---|---|
| M3a Tailscale | 多 URL、`tailscale serve`、ACL、直连/中继显示、Cloudflare 兜底 | ⬜ 1 周 |
| M3b WebRTC PoC | Go Pion + Kotlin WebRTC + 信令 + DataChannel 跑通 v2 SSE | ✅ 信令、DataChannel、HTTP/SSE 隧道、持久线路/keepalive/自动重连、内嵌 TURN relay-only、换网重建已通；ICE restart/弱网矩阵待做 |
| M3c 生产化 | ICE/STUN、可选 TURN、ICE restart、切网、FGS、指纹校验、分片/背压 | ⬜ 4–6 周 |
| M3d 硬化 | NAT/蜂窝/长稳/耗电/安全审计 | ⬜ 1–2 周 |

验收矩阵：LAN、家庭 NAT、蜂窝、CGNAT、对称 NAT、IPv6、Wi-Fi↔蜂窝、后台 30 分钟、1 小时长连接。

### 8.3 M4：P1 对话完整性（4–6 周）

- 附件/图片：宿主上传/下载、App picker/预览/重试；20MB；作用域校验。
- 工作区/模型：`GET /workspaces`、`GET /models`、`PATCH /sessions/{id}`；新建/切换 UI。
- 排队/steer：App 发送模式、排队区、删除；宿主队列快照/事件。
- Rich tool cards：terminal/diff/read/search/web/image/plan；子代理进入/返回。
- 会话列表：无限滚动、归档、本地搜索、分组。
- 设备：审计日志（重命名已完成）。
- 验收：5 工具 + 审批 + 提问顺序与桌面一致；20MB 图片；队列可见可删；子代理返回位置不丢。

### 8.4 M5：硬化与发布（2–3 周）

- 进程死亡恢复：服务持有连接、进程重建、通知恢复。
- 缺口修复/resync、弱网矩阵、时钟偏移。
- 200% 字体/深色/TalkBack/RTL；390dp 截图基线。
- 性能：冷启动、1 小时流、内存、耗电。
- CI：契约、宿主、Kotlin、Flutter、Go、instrumented、lint、APK 产物。
- 签名、版本号、升级说明、许可证/NOTICE。

### 8.5 P2/P3 待办

- 宿主 FTS 搜索。
- 文件/终端/Git 只读。
- 推送 relay（自建可托管）。
- 多设备记录/切换。
- 平板/折叠双栏。
- 8 语言、离线缓存。
- 局域网零接触配对（需宿主确认 UI/4 位码；当前不做）。

---

## 9. 工程结构

### 9.1 当前

```text
/path/to/dsh-mobile/
├── contract/
│   ├── openapi.yaml
│   ├── events.schema.json
│   ├── PROTOCOL.md
│   ├── fixtures/
│   └── validate.py
├── host-plugin/
│   ├── src/
│   │   ├── index.js
│   │   ├── routes.js / sessions.js / project.js / interactions.js
│   │   ├── pairing.js / store.js / auth.js / http.js / discovery.js
│   │   └── vendor/
│   ├── test/                 # 40 tests
│   └── README.md
├── android/
│   ├── app/src/main/kotlin/dev/dsh/mobile/
│   │   ├── MainActivity.kt / DshApp.kt / AppContainer.kt
│   │   ├── StreamService.kt / Alerts.kt / AppViewModel.kt
│   │   ├── data/{SessionRepository,CredentialStore,LanDiscovery,Errors}.kt
│   │   └── ui/{PairScreen,SessionsScreen,ConversationScreen,Cards,SettingsScreen,QrScannerScreen,Format}.kt
│   ├── app/src/androidTest/kotlin/dev/dsh/mobile/{QrDecodeTest,LanDiscoveryTest}.kt
│   ├── core/model/           # Contract.kt / Events.kt
│   ├── core/net/             # DshApi.kt / E2ee.kt / PairingUri.kt
│   └── core/design/          # Theme.kt / Components.kt / Markdown.kt
├── flutter_ui/               # Flutter module（lib/bridge、screens、theme）
├── gateway/                  # Go：health、HTTP/SSE proxy、WS 控制通道
├── tools/
│   ├── dev.sh
│   ├── env.sh                # JDK/SDK/Flutter/Go 与镜像
│   ├── build-android.sh
│   └── pair.mjs
└── DSH-移动端开发方案.md
```

### 9.2 目标

```text
/path/to/dsh-mobile/
├── contract/
├── host-plugin/              # 不变
├── android/                  # Kotlin host/core；保留 FlutterMainActivity + bridge
├── flutter_ui/               # Flutter module（内部自带 android/）
│   ├── lib/bridge/           # 命令/事件/DTO
│   ├── lib/features/         # pairing/sessions/conversation/settings
│   ├── lib/design/           # DSH 令牌/主题/Markdown
│   └── lib/platform/         # 仅极薄平台适配
├── gateway/                  # Go 宿主侧
│   ├── main.go               # HTTP/SSE proxy、WS 控制通道、health
│   ├── main_test.go          # proxy/WS/health 单测
│   └── internal/             # 后续拆出 p2p/signal（阶段 2）
├── tools/
└── docs/
```

### 9.3 模块边界

- `android/core:net` 是唯一协议实现；Flutter/Go 不得重新实现 E2EE。
- `android/core:model` 契约 DTO；Flutter 的 DTO 只对应 bridge 明文视图模型。
- `flutter_ui` 不依赖 Android 内部类；只依赖 bridge。
- Go 不依赖 Node 内部模块；只通过本地 HTTP/SSE 与 host-plugin 通信。
- `contract/` 与 `e2ee-vectors.json` 是跨语言唯一真相。

### 9.4 构建集成

- Flutter module 与 `android/` 平级，避免 `android/android` 命名冲突。
- `android/settings.gradle.kts` 引入 `flutter_ui`，`app` 依赖该 module。
- `FlutterMainActivity` 为 launcher；`MainActivity` 仅做旧通知转发。
- Go 单独 `go build` 产出二进制；不作为 Android 依赖。

---

## 10. 构建、运行、测试

### 10.1 工具链

| 工具 | 当前状态 | 路径/版本 |
|---|---|---|
| JDK | ✅ | `/path/to/tooling/jdk-21.0.2` |
| Android SDK | ✅ | `/path/to/tooling/android-sdk` |
| Gradle | ✅ | 8.13 |
| Node | ✅ | v24.24.0 |
| pnpm | ✅ | 9.15.9 |
| Flutter | ✅ | 3.50.3 / Dart 3.14.3；`/path/to/tooling/flutter` |
| Go | ✅ | 1.27.5；`/path/to/tooling/go` |
| Android SDK | ✅ | platform 35/36、build-tools 36.0.0、CMake 3.22.1 |
| Tailscale | 🚧 | WSL 无 CLI；需 Windows/宿主配置；环境有 `100.66.8.3` |

### 10.2 宿主开发

```sh
cd /path/to/dsh-mobile
tools/dev.sh start
tools/dev.sh status
tools/dev.sh smoke
tools/dev.sh restart
```

- 默认 `127.0.0.1:3090`，profile `mobile-dev`。
- LAN：`DSH_DEV_HOST=192.168.0.101 tools/dev.sh restart`。
- 日志：`/tmp/dsh-mobile-dev.log`。
- 模型：`~/.dsh/profiles/mobile-dev/cordis.patch.yml` 的 `agent-default-model`。

### 10.3 原生 Android

```sh
cd /path/to/dsh-mobile
source tools/env.sh
tools/build-android.sh                 # :app:assembleDebug
tools/build-android.sh :app:lintDebug
cd android
./gradlew :app:testDebugUnitTest -PskipDependencyChecks=true
./gradlew :core:design:testDebugUnitTest -PskipDependencyChecks=true
./gradlew :core:net:testDebugUnitTest -PskipDependencyChecks=true
```

模拟器：

```sh
adb reverse tcp:3090 tcp:3090
adb install -r app/build/outputs/apk/debug/app-debug.apk
adb shell am start -n dev.dsh.mobile/.FlutterMainActivity
```

设备端测试：

```sh
./gradlew :app:connectedDebugAndroidTest \
  -Pandroid.testInstrumentationRunnerArguments.class=dev.dsh.mobile.QrDecodeTest
./gradlew :app:connectedDebugAndroidTest \
  -Pandroid.testInstrumentationRunnerArguments.class=dev.dsh.mobile.LanDiscoveryTest
```

### 10.4 Flutter

```sh
cd /path/to/dsh-mobile
source tools/env.sh
cd flutter_ui
flutter pub get
flutter analyze
flutter test
cd ../android
./gradlew :app:assembleDebug -PskipDependencyChecks=true
```

- 当前 debug APK 默认只含 `x86_64`（约 141 MB）；真机 debug 用 `-PdshDebugAbi=arm64-v8a`；release 只含 `arm64-v8a`（约 60 MB）。
- Flutter 3.50 要求 Gradle 9.3/AGP 9.1；宿主暂不升级，构建带 `-PskipDependencyChecks=true`。
- 宿主 AGP 8.7 不识别 Flutter 生成的 assets，`app/build.gradle.kts` 的 `syncFlutterAssets*` 显式拷贝；缺失时表现为黑屏且 Dart isolate 为空。
- Android 16 模拟器 Impeller/GLES 黑屏，Manifest 暂时关闭 Impeller。

### 10.5 Go 网关

```sh
cd /path/to/dsh-mobile
source tools/env.sh
cd gateway
go test ./...
go vet ./...
go build -o /tmp/dsh-gateway .
/tmp/dsh-gateway -listen 127.0.0.1:3091 -upstream http://127.0.0.1:3090
```

### 10.6 质量门禁

| 层级 | 门禁 |
|---|---|
| 契约 | `python3 -I contract/validate.py`；OpenAPI/schema/fixtures 全过 |
| 宿主 | `cd host-plugin && npm test`（98/98） |
| Kotlin 单测 | `core:design`、`core:net`；E2EE 向量逐字节 |
| Kotlin lint | `:app:lintDebug` 0 error |
| 设备端 | QR 解码、NSD 发现、通知/流 smoke |
| Flutter | `flutter analyze` 0 issue；`flutter test` 120/120（含 10 张 golden、双抽屉、流式 Markdown、本地搜索/吸顶、入场动效、模型选择器、插件页、像素鲸鱼与启动页）；Kotlin bridge 映射 7/7 |
| Go | `go test` 7/7；`go vet`；SSE flush、WS、DataChannel HTTP/SSE 隧道、TURN relay-only |
| 集成 | 真实宿主配对→列表→SSE→审批→通知 |
| 安全 | 无明文日志/凭据；撤销 401；P2P 指纹校验 |

---

## 11. 安全与隐私

| 面 | 措施 | 状态 |
|---|---|---|
| 配对 | 一次性票据 120s + 宿主签发 + 设备命名 | ✅ |
| 凭据 | 每设备密钥；宿主存摘要；Keystore | ✅ |
| 作用域 | viewer/operator/admin；写操作默认关闭 | ✅ |
| 撤销 | 下一请求 401；SSE 关闭 | ✅ |
| 传输 | E2EE v2；TLS 建议；HTTP 时 UI 警示 | ✅ |
| 日志 | 不记 body/credential/pairing URI；deviceId 只留前 8 位 | ✅ |
| 缓存 | 当前不缓存消息正文；未来缓存需 Keystore 包裹密钥 | 🚧 |
| Flutter | 不接触 deviceKey/credential；bridge 映射有单测 | 🧪 |
| Go | 不终止 E2EE；不重签；不持久化请求体 | 🚧 代理已具备，公网入口鉴权未接 |
| P2P | DTLS + E2EE；信令 token；DTLS 指纹校验 | ⬜ |
| Tailscale/Cloudflare | 只见密文/元数据；ACL/Access 单用户 | ⬜ |
| 供应链 | 锁定版本、许可证/NOTICE；禁 OTA 自更新 | ✅ |

威胁模型：

- 隧道/中继服务商不可信 → E2EE 默认开启。
- 设备可能丢失 → 30 秒内可撤销。
- 局域网不可信 → 配对仍需票据，不自动信任同网。
- P2P 信令可能被劫持 → token + DTLS 指纹校验；失败回退可信路径。
- 单用户不等于无攻击面 → Go/Cloudflare 公网入口仍需认证、限流、日志脱敏。

---

## 12. 风险与对策

| 风险 | 概率/影响 | 对策 |
|---|---|---|
| P2P 无法 100% 直连（CGNAT/对称 NAT） | 高/高 | 强制 Tailscale/Cloudflare 兜底；TURN 可选；UI 显示直连/中继 |
| WebRTC Android 库兼容/16KB/包体 | 中/高 | PoC 先验证；`stream-webrtc-android`；ABI 拆分 |
| Tailscale/Cloudflare 依赖/配置复杂 | 中/中 | 明确支持矩阵；一键诊断；Cloudflare Access |
| Flutter bridge 状态量过大 | 中/高 | revision + 增量 + append；不在每个 token 发全量 |
| Flutter/Kotlin 双状态不一致 | 中/高 | Kotlin 唯一真相；回前台强制 snapshot |
| Go + Flutter + Kotlin + Node 四语言 | 中/高 | Go 限宿主侧 ~2k 行；契约/日志统一 |
| add-to-app Gradle/AGP 兼容 | 已发生/中 | 8.13/8.7.3 可用但需跳过版本检查；下阶段升级 Gradle 9.3/AGP 9.1 后移除 assets 同步/跳过开关 |
| Flutter debug 包体过大 | 已发生/中 | debug 只打 x86_64；release arm64；后续按 ABI 拆分 |
| Flutter 状态整树重建 | 中/中 | M2b 做 item diff/append；流式节流 |
| 进程被杀后 SSE 丢失 | 高/中 | M5 服务持有连接/进程重建；当前明确限制 |
| DSH pre-stable 内部 API 漂移 | 高/高 | BFF 隔离；契约测试；版本矩阵；fail loud |
| 隧道/代理缓冲 SSE | 中/高 | 逐帧 flush、禁缓存、心跳；PoC 实测 |
| 模拟器相机黑屏 | 已知/中 | 解码用 instrumented test；真机补实拍 |
| 测试设备不足 | 中/中 | 模拟器矩阵 + 1 台真机；P2P 需双网络 |

---

## 13. 里程碑与工作量

| 阶段 | 产出 | 状态 | 工期 |
|---|---|---|---|
| M0 契约与骨架 | contract/host-plugin/Android 四模块 | ✅ | 已完成 |
| M1 原生 P0 + 扫码/LAN | 当前日常可用基线 | ✅/🚧 | 已完成主路径 |
| M2 Flutter parity + 传输基础 | Flutter UI、bridge、多 URL、Tailscale/Cloudflare | ⬜ | 6–8 周 |
| M3 P2P | Tailscale 1 周 + WebRTC PoC 2 周 + 生产 4–6 周 | ⬜ | 8–12 周 |
| M4 P1 完整性 | 附件、工作区/模型、排队、rich tools、列表、审计 | ⬜ | 4–6 周 |
| M5 硬化/发布 | 进程恢复、性能、无障碍、CI/签名 | 🚧 无障碍/CI/签名已落地；性能与 RTL 未专项 | 2–3 周 |

单人总计约 **20–29 周**；两人并行（Flutter 与 Go/P2P 分轨）约 **14–18 周**。  
Tailscale P2P 可在 2 周内先可用；WebRTC 是独立风险，不阻塞 Flutter parity。

关键路径：

1. Flutter PoC（1 周）→ bridge → parity。
2. 传输抽象 + Go Gateway → Tailscale → Cloudflare。
3. WebRTC PoC → 生产化。
4. P1 功能在 parity 后并行。

---

## 14. 变更记录

| 版本 | 日期 | 变更 |
|---|---|---|
| v1 | 2026-12-12 | 原生 Android-only；旧插件基线；自建 relay/P2P 为后置 |
| v2 | 2026-12-12 | 重写：Flutter 前端 + Kotlin 核心；Go 宿主网关；Tailscale/Cloudflare；P2P 分阶段；按完成度重排 |
| v2.1 | 2026-12-12 | 装 Flutter 3.50.3/Go 1.27.5/SDK 36；M2a bridge + Flutter 列表/对话/发送跑通；Go health/HTTP/SSE/WS 控制通道 |
| v2.2 | 2026-12-12 | M2b 第一刀：Flutter Markdown、审批/提问卡、Flutter 会话前台服务、Markdown 链接；测试 9/9 |
| v2.3 | 2026-12-12 | M2b 第二刀：Flutter 原生扫码、`dshpair://` 深链回填、通知/深链路由到 Flutter（`UiPrefs` + `ready()` 重放）；测试 15/15 |
| v2.4 | 2026-12-12 | M2b 收尾：真实宿主提问/审批 pending 闭环、设备作用域与撤销确认、返回键回列表、Flutter 入口通知权限；测试 18/18 |
| v2.5 | 2026-12-12 | M2c 第一刀：多 URL 持久化、线路探测/切换/增删、设置页实时跟随状态；`pair.mjs` 支持重复 `--url`；测试 21/21 |
| v2.6 | 2026-12-12 | M2c 自动选路：启动/回前台/换网探测、SSE 失败自动回退、自动选路开关；模拟器验证首选线路不可达时冷启动自动切回；测试 23/23 |
| v2.7 | 2026-12-13 | 线路优先级上移/下移（持久化到 altUrls 顺序）；390dp + 200% 字体布局守卫（配对/列表/对话/设置）；测试 25/25 |
| v2.8 | 2026-12-13 | 设备重命名（设置页铅笔 → `renameDevice` → `PATCH /devices/{id}`，1–64 字符校验，宿主/UI 同步）；测试 26/26 |
| v2.9 | 2026-12-13 | M3b 第一刀：Go `/rtc/ws` Pion 信令 + DataChannel；Kotlin `P2pClient`（WebRTC SDK）；设置页 P2P 探测；模拟器通道 22ms；Flutter 27/27、网关 4/4 |
| v3.0 | 2026-12-13 | M3b 第二刀 + M2d：DataChannel 二进制分帧 + 本地 HTTP 代理，真实 health/签名会话/SSE baseline 经隧道（54ms / 8 会话）；修复早停 SSE 的 cancel；4 张 golden；Flutter 32/32、网关 5/5、Kotlin 5/5 |
| v3.1 | 2026-12-13 | P2P 持久线路：`tunnelEnabled` 落盘、OkHttp 走 IPv4 loopback 代理、启动自动重建、5s 心跳/15s 超时回退、10s 自动重试；模拟器验证重启恢复与网关重启自动重连；Flutter 33/33、Kotlin 6/6 |
| v3.2 | 2026-12-13 | M3b 第三刀：内嵌 Pion TURN（UDP/TCP）+ `hello` 下发 `iceServers`/`relayOnly`，客户端等 hello 后 offer 并支持 `RELAY`；默认网络变化重建隧道。模拟器验证 TURN relay-only 隧道（仅 TURN TCP 连接 + loopback 中继分配）与飞行模式换网 0.7s 重连；网关 7/7、Flutter 33/33、Kotlin 6/6 |
| v4.0 | 2026-12-13 | 传输重构规划：Go 宿主归档；P2P 对端迁入 Node（werift）；APK 内嵌 tsnet（仅 App 流量）；新增 mobile-ingress 统一 Host 改写；Cloudflare 快速/命名双档保留；不做 MQTT；线路模型加 `name/transport/source`；P2P 信令加设备凭据鉴权 |
| v4.1 | 2026-12-13 | A 阶段完成：werift `/rtc/ws` 与二进制帧隧道（HTTP/POST/SSE）移植进 `host-plugin`，经 3090 直接可用；模拟器「已连接 11ms / 隧道正常 78ms · 8 会话 · SSE 1 帧」；host-plugin 47/47 |
| v4.2 | 2026-12-13 | A3：`/rtc/ws` 升级校验设备凭据（无/撤销/过期 401，Bearer 兼容），Android 信令带 `X-Dsh-Device-Credential`；新增 `mobile-ingress`（仅 v2 + 信令、Host 改写到回环、HTTP/SSE/WS 透传）。模拟器鉴权后 50ms / 隧道 93ms；入口 health 200、根路径 404、匿名 WS 401；host-plugin 51/51 |
| v4.3 | 2026-12-13 | B：`android/tailnet-go`（tsnet + 回环 SOCKS5 + netmon 兜底 + 路径修正）→ gomobile AAR（x86_64/arm64）；`core:tailnet` + Compose/Flutter 开关、登录按钮、状态；`100.64/10`、`fd7a:115c:a1e0::/48` 线路自动走 SOCKS。模拟器：开关后 10s 内出现「等待浏览器登录授权」并打开真实 `login.tailscale.com` 链接，关闭后回到「未启用」；Go SOCKS 3/3、Flutter 33/33、Kotlin 6/6、host-plugin 51/51 |
| v4.4 | 2026-12-13 | C1：线路模型落地（`Line{url,name,transport,source}`、旧 `altUrls` 迁移、宿主线路只读、`Lines` 规则 + 5 测试）；C2：插件内 `cloudflared` 快速/命名隧道，就绪后经 `capabilities.lines` 下发；手机端名称/锁图标/添加对话框。host-plugin 57/57；Access Service Token 注入留 D |
| v4.5 | 2026-12-13 | 多电脑与韧性：Keystore 凭据库（`credentials_v2`，多主机 + 当前主机）、会话页主机切换/改名/删除、添加电脑复用配对页、`OpenSessionStore` 进程恢复、`START_STICKY` 空 intent 恢复通知、锁屏审批动作（`ApprovalActionReceiver`）；Flutter 45/45、host-plugin 80/80 |
| v4.6 | 2026-12-13 | P2 只读能力：工作区 Git 摘要/diff/log（`execFile`、仓内路径、200 KiB）、会话统计/token/上下文压力（宿主投影）、管理员持久终端（`spawnTerminal`、ANSI 剥离、`after` 轮询、4/12 槽位、30 分钟空闲）；原生与 Flutter 均接入，终端 transcript 走 `terminalOutput` 一次性推送；host-plugin 89/89、Flutter 51/51、契约样例校验通过 |
| v4.7 | 2026-12-13 | 运行中发送选择「排队/打断并引导」（`send(mode)` 透传宿主 `queue`/`steer`）；Git diff 已暂存/未暂存切换；StatsSheet 增加快照兜底；新增 StatsSheet/TerminalScreen/GitSheet/GitDiff/排队选择组件测试；Flutter 57/57 |
| v4.8 | 2026-12-13 | rich tool cards：Flutter 工具卡补齐 kind/退出码/路径/`+N −M`/截断标签，与 Compose 信息密度一致；新增工具卡 widget 测试；Flutter 58/58 |
| v4.9 | 2026-12-13 | M5 发布硬化：扫码从专有 ML Kit 换成 CameraX Y 平面 + ZXing core（Apache-2.0），移除模型资产与依赖；release 构建修复本地 gomobile AAR lint 阻断，固定 `ndkVersion = 28.2.13676358` 让 AGP 剥离 Flutter 调试符号，APK 228 MB → 60 MB（未签名）；gomobile AAR 改发布到仓库内本地 Maven，`lintDebug` 与 `lintVitalRelease` 恢复通过（42 warning / 0 error）；设备端 `QrDecodeTest` 2/2 |
| v5.0 | 2026-12-13 | 界面美化 P2.5：`lib/glass.dart` 三级玻璃（G1 真玻璃/G2 磨砂/G3 实心）+ `DshBackdrop` 静态环境光；顶栏/输入栏/弹层/卡片/气泡/代码/终端全表面接入；设置→外观「全玻璃/仅悬浮层/关闭」持久化到 `UiPrefs.glass_strength`；`flutter_test_config` 用 `DshGlassPolicy.debugDisable` 稳定 golden；Flutter 65/65 |
| v5.1 | 2026-12-13 | 界面美化 P2：对话回合化（`DshTurn` 左侧 2px 轨，连续 assistant message/tool/context 同轨）；工具卡按 `meta.kind` 分型（terminal 命令前缀/失败行、diff 增删底色、search `path:line`、read 路径头、web 域名摘要、image 占位）；web/image 无对应元数据时防御性兜底；新增 6 个回合/工具测试；Flutter 71/71 |
| v5.2 | 2026-12-13 | 界面美化 P1：`DshStreamingMarkdown` 零依赖回退，90ms 节流；未闭合围栏保留 Markdown 前缀 + 等宽半截代码，围栏闭合/流结束整段解析；`_MessageBubble` 接入；新增 4 个流式测试；Flutter 75/75 |
| v5.3 | 2026-12-13 | 界面美化 P3：会话标题/cwd 本地即时过滤，宿主消息搜索继续防抖转发；运行中/最近/更早标题改用 `SliverPersistentHeader` 吸顶 + G1 材质；空结果“没有匹配的会话”；sessions golden 重生成，新增 2 个搜索/吸顶测试；Flutter 77/77 |
| v5.4 | 2026-12-13 | 界面美化 P4：`DshEnterMotion` 入场动效（活跃 turn 80ms 淡入+4dp、审批/提问 120ms 0.98→1、自己发送 120ms 淡入；`disableAnimations` 跳过）；令牌补 focus/hover/highlight/splash、输入错误/禁用描边、按钮禁用态、文本选择色；新增 2 个动效测试；Flutter 81/81 |
| v5.5 | 2026-12-13 | 前端收口：`FlutterMainActivity` 改为 manifest 唯一 launcher 并接管 `dshpair://`；`UiPrefs.target()` 恒指向 Flutter，通知/深链不再有原生分支；Compose `MainActivity` 改为无 UI 旧通知转发壳；删除原生设置里的 Flutter 预览入口/开关。模拟器冷启动确认直接进入 Flutter 会话页，launcher 与深链 resolver 均为 `.FlutterMainActivity` |
| v5.6 | 2026-12-14 | 发布硬化：`app/build.gradle.kts` 支持 `keystore.properties`/`DSH_RELEASE_*` 签名（无密钥时仍产出 unsigned 冒烟包）；`android/LICENSE` 与根 `THIRD_PARTY_NOTICES.md` 自动打进 `assets/legal/`；bridge `ready` 回传版本、新增 `legalDoc`；设置→关于显示版本/源码地址（`DSH_SOURCE_URL` Dart define）/许可证全文；debug 与 unsigned release 均 60MB 级构建通过，Flutter 81/81 |
| v5.7 | 2026-12-14 | 前端双抽屉：`DshGlassDrawer`/`DshLeftDrawer` + 玻璃条目；根页面左抽屉（导航/当前电脑/最近会话）与右抽屉（列表工具/会话工具）；对话头部模型 chip 与“更多”移入右抽屉；抽取 `host_switcher.dart`；修复抽屉打开时 Android 返回直接退出应用；新增 `drawers_test.dart` 与 4 张抽屉 golden，Flutter 93/93、8 张 golden；新增 `DSH-APK开发文档.md`，重写根 README 与 `flutter_ui/README.md` |
| v5.8 | 2026-12-14 | 界面信息架构 v2 设计稿（未实现）：左抽屉收敛为工作区过滤/连接/设置；右抽屉改为已安装插件（只读）+ 当前项目 + 快捷操作；会话工具迁至 AppBar `⋮`；输入区新增项目/分支/模型/上下文 chip、附件缩略图、排队/引导；新增 `DSH-界面设计方案.md`，并登记宿主 `GET /v2/plugins` 只读代理需求 |
| v5.9 | 2026-12-14 | 信息架构 v3 落地（对齐桌面端）：模型 seat 移入输入区（两级模型/档位 Sheet、>4 搜索、异步目录跟随、键盘上移、12s 超时强制重试）；排队/插话常驻分段；左抽屉改为品牌/电脑卡 + 新建会话 + 全局面板（插件页/自动化占位）+ 工作区过滤 + 底部设置，移除列表页 FAB 与最近会话；右抽屉改为环境 + 工具，会话操作进 AppBar `⋮`；宿主新增 `GET /v2/plugins` 与 admin `POST /v2/plugins/{id}/enabled`（30s 缓存、受保护条目只读），Kotlin/Flutter 全链路与插件页；Flutter 113/113、宿主 98/98、8 张 golden，模拟器验证模型选择、插件页、左右抽屉与 `⋮` |
| v5.10 | 2026-12-14 | 空会话背景：移植桌面端官方 `home-whale` 点阵鲸鱼（137 帧 192×108 图集、5.7s、24fps）；仅空白会话显示，进入自动播放一次、点击空白重播，有消息后移除；点阵按 alpha/半径分桶、`drawRawPoints` 批量绘制，`disableAnimations` 不播放，图集缺失静默跳过；新增 `pixel_whale.dart`、3 个组件测试与 `pixel_whale.png` golden，Flutter 117/117、9 张 golden，模拟器验证自动播放与点击重播 |
| v5.11 | 2026-12-14 | 启动动画：启动页改用同一像素鲸鱼（2× 速度循环、3.2× 墨量、主题蓝），下方保留 `DSH / 移动控制台` wordmark 与连接/错误态；启动页抽到 `lib/splash.dart`（`SplashScreen`），底部内容限高 42% 可滚动；新增 2 个启动页测试与 `splash.png` golden；Flutter 120/120、10 张 golden，模拟器冷启动确认系统图标 splash → 鲸鱼启动页 → 根页面 |

---

| v5.12 | 2026-12-14 | 会话右抽屉插件内容：宿主 `GET /v2/sessions/{id}/plugin-content` 聚合交付物/子智能体/共享任务/后台任务 + 未适配插件的 projection/`plugin:*` 原始数据回退（脱敏、限长、每区独立失败）；jobs 输出增量（`readAt`，不推进游标）与归属校验停止、交付物白名单/符号链接/25MB 限制；Kotlin/Flutter 模型、桥接、子会话父栈、只读输入区、FileProvider 系统打开；右抽屉五区 UI（计数、5 行折叠、JSON 查看器、预览 Sheet）与 `conversation_plugin_content` golden；原生硬化 WebView（同源导航、无 JS bridge、退出清会话）仅在宿主配置 `webUi.url` 时出现；宿主 104/104、Flutter 132/132、11 张 golden、Kotlin 单测通过 |
| v5.13 | 2026-12-14 | 发布 0.2.0：`versionCode 2` / `versionName 0.2.0`；release 62 MB、仅 `arm64-v8a`、v2+v3 签名（证书 SHA-256 `9fe8eb77…`）、`zipalign -c 4` 通过、APK SHA-256 `c238b840…d106bd`；源码地址经 `DSH_SOURCE_URL` 注入并在“关于”页显示；包内含 `assets/legal/` 与像素鲸鱼资源；模拟器验收：卸载 debug → 装 release → 重配对 → 冷启动回到上次会话 → `install -r` 后配对/会话保留；设置→关于显示 `0.2.0 (2)` |
| v5.14 | 2026-12-14 | 可靠性与功能对齐：宿主 `messages?after=` 多页回填（≤10×200，按原始 record seq 判连续性、未覆盖才 `resyncRequired`），SSE 接受 `?after`/`Last-Event-ID` 并在 baseline 返回 `resumeFrom`；设备撤销即断流，配对按来源 60s/20 次限流（429 `rate-limited`）；客户端水位去重、缺口修复状态（`repairing/repairFromSeq/repairTargetSeq` + 修复条）、35s 心跳看门狗、`session/resync-required`/`tool/update` 事件；会话置顶/归档（宿主 workspaceRegistry、`/pin`/`/archive`、列表分区与恢复，宿主无分页故客户端分区）；右抽屉新增“计划与待办”区（`todos`/`plan` 投影，六区）；契约 `sessionLifecycle` feature、pin/archive schema、`PluginPlan`；宿主 114/114、Flutter 146/146、11 张 golden、Kotlin 单测通过 |
| v5.15 | 2026-12-14 | 工程质量：新增 `.github/workflows/ci.yml`（契约夹具、宿主 `npm test`、`flutter analyze/test`、Android 单测/lint，JDK 21 + `-PskipDependencyChecks=true`，release 签名不进 CI）；无障碍合并语义（设置开关行、插件开关卡、会话卡、抽屉项/主机卡、底部动作行），补 workspace 返回按钮 tooltip；200% 字体把发送模式 chip、配对按钮改为最小高度，分区头随字体缩放，统计值列可换行；新增 `semantics_test.dart`（4 例）并扩展 `layout_test.dart` 到插件内容/模型选择/审批提问/统计/终端；Flutter 146/146、宿主 114/114、11 张 golden |
| v5.16 | 2026-12-14 | 发布 0.2.1：`versionCode 3` / `versionName 0.2.1`；release 61.6 MB（64,576,252 B）、仅 `arm64-v8a`、v2+v3 签名（证书 SHA-256 `9fe8eb77…`）、`zipalign -c 4` 通过、APK SHA-256 `d023d632…`；源码地址经 `DSH_SOURCE_URL` 注入；本机 AVD 只有 x86_64 镜像（arm64 release 报 `INSTALL_FAILED_NO_MATCHING_ABIS`），改用 debug x86_64 验证 0.2.1 安装/启动/配对页；置顶/归档/缺口修复沿用 0.2.0 同代码线的模拟器验收；Flutter 146/146、宿主 114/114 |

## 附录 A：参考文档

| 主题 | 路径 |
|---|---|
| DSH 仓库规则 | `/path/to/deepseek-harness/AGENTS.md` |
| 架构/扩展点 | `docs/architecture.md`、`docs/subsystems/web-client.md` |
| 会话语义 | `docs/subsystems/conversation.md` |
| Web 载体/信任围栏 | `docs/subsystems/web-server.md`、`docs/user/guide/public-deployments.md` |
| API/权限 | `docs/api-gateway.md`、`packages/api/remote-access/README.md` |
| 配对 | `packages/client/remote-connection/README.md` |
| 移动端 UI 规范 | `.agents/skills/dsh-responsive-ui/SKILL.md`、`docs/ui-radius.md`、`docs/web-styling.md` |
| 本项目契约 | `/path/to/dsh-mobile/contract/` |
| 界面信息架构 | `/path/to/dsh-mobile/DSH-界面设计方案.md` |
| 宿主插件 | `/path/to/dsh-mobile/host-plugin/README.md` |
| Android 运行说明 | `/path/to/dsh-mobile/android/README.md` |

## 附录 B：当前工程事实

| 项 | 值 |
|---|---|
| 原生 Android | 32 个 `.kt` / 5,430 行；模块 `app`、`core:model`、`core:net`、`core:design` |
| Flutter 测试 | 120/120（模型/bridge/Markdown/待办卡/配对/设置/线路/搜索改名/工作区附件/多电脑/统计终端 Git/玻璃三档/回合轨与工具分型/流式 Markdown 节流/本地搜索与吸顶分区/入场动效/双抽屉/模型选择器/插件页/像素鲸鱼/启动页/布局/10 张 golden） |
| 宿主测试 | 98/98 |
| Design Markdown 单测 | 5/5 |
| 设备端测试 | 4/4（QR 2 + NSD 2） |
| APK | debug x86_64 约 141 MB；release arm64 约 60 MB（配置签名时生成正式签名包） |
| 宿主端点 | 15 条主路径（目标 ≤30） |
| 协议 | v2 / `dshpair://v1` / AES-256-GCM / HKDF-SHA256 / HMAC-SHA256 |
| 开发宿主 | `mobile-dev`，`127.0.0.1:3090` |
| 局域网宿主 | `DSH_DEV_HOST=192.168.0.101`，已验证直连配对 |
| 模型 | magpie / `opencode-go/deepseek-v4.1-flash` |
| 模拟器 | Android 16 `dsh_test`，1080×2400；Wi-Fi `AndroidWifi` |
| Flutter | 3.50.3 / Dart 3.14.3；9 个 Dart 文件，`flutter_ui/` |
| Go | 1.27.5，`gateway/`；单测 3/3 |

## 附录 C：Backlog

### 已完成

- [x] v2 契约 + 校验 + fixtures
- [x] 配对/设备/作用域/撤销
- [x] 会话/消息/SSE/prompt/cancel/审批/提问/工具/上下文
- [x] 宿主 mDNS
- [x] 原生 Android 四模块、E2EE 向量、真实宿主集成
- [x] 扫码、LAN 发现、深链
- [x] Markdown、工具卡、审批/提问、设置
- [x] 前台服务、通知、点回、断线重连
- [x] 宿主 89 测试、Design 5、设备端 4
- [x] Flutter add-to-app + bridge（M2a）
- [x] Go gateway health/HTTP/SSE/WS 控制通道

### 待办（按优先级）

- [ ] Flutter parity（审批/提问/Markdown/扫码/通知/线路）
- [x] 多 URL 持久化 + 健康探测 + 线路 UI + 自动选路/失败回退
- [ ] Go Gateway（HTTP/SSE/WS/health）
- [ ] Tailscale + Cloudflare 路径
- [x] WebRTC/Pion PoC（信令/DataChannel/隧道/持久线路/TURN relay-only）
- [ ] WebRTC 生产化（ICE restart/弱网矩阵/指纹/分片）
- [x] 附件/图片（内联图片、文件上传收据、历史图片读回）
- [x] 工作区/模型（列表、新建选工作区、只读文件浏览、模型选择）
- [x] 排队/steer UI
- [x] Rich tool cards（子代理/计划/待办仍未 parity）
- [ ] 会话归档/搜索/分组/无限滚动
- [ ] 设备审计日志（重命名已完成）
- [ ] 进程死亡恢复/缺口修复
- [ ] 性能/无障碍/200% 字体
- [ ] CI/发布/签名
- [ ] 推送 relay、多设备、平板、多语言（P2/P3）
- [ ] 局域网零接触配对（后置）

## 附录 D：术语

| 术语 | 含义 |
|---|---|
| Host | 运行 DSH 的电脑/服务器 |
| Session | 一次会话 |
| Turn | 一次 agent 回合 |
| BFF | Host 内的移动网关（`host-plugin`） |
| E2EE | 应用层端到端加密（v2 信封） |
| FGS | Android 前台服务 |
| P2P | 手机与 Host 直连（Tailscale direct 或 WebRTC） |
| DERP | Tailscale 的中继兜底 |
| TURN | WebRTC 的中继兜底 |
| Bridge | Flutter 与 Kotlin 的 MethodChannel/EventChannel |
| Parity | Flutter 功能与原生 App 对齐 |
