# DeepSeek Harness Android 完整开发文档

> 面向维护、扩展、构建、测试与发布 DeepSeek Harness 移动端（Android）的开发者。
> 当前版本：`0.5.6 (12)` · 文档日期：2026-12-16（0.5.6 为启动页鲸鱼完整播放一遍后再进入；0.5.5 为桥接状态节流、宿主统一脱敏审计/作用域复核与契约双向兼容矩阵；0.5.4 为发布自动核验与本地 CLI 面板；0.5.3 为稳定性矩阵口径与夹具；0.5.2 为宿主身份持久化与 CI 门禁；0.5.0 连接与布局变更以总纲及两份 0.5.0 现行专项方案为准）
> 协议：v1（`/api/mobile/v1`） · 许可证：客户端 `AGPL-3.0-only`，第三方声明见 `THIRD_PARTY_NOTICES.md`，目录级授权见 `LICENSING.md`。

> **文档层级**：现行 `0.5.6` 实现维护手册（迁移起点/回退基线），不是 P-04 目标规格；目标架构以 `docs/spec` 与 `docs/plan` 为准，文档地图见 [`docs/README.md`](../README.md)。

本文是项目的维护手册；项目总入口为 [`DeepSeek-Harness-插件与APK总体规格书.md`](../spec/DeepSeek-Harness-插件与APK总体规格书.md)。APK 发布细节、界面设计、协议字段和专项方案分别有独立文档（见末尾索引）；与总纲冲突时以总纲为准并同步修正。

> **架构转向（2026-12-16）**：用户决定“转向上游，引入，立项”，已引入 [`DeepSeek-Harness-规格增补条文.md`](../spec/DeepSeek-Harness-规格增补条文.md) 并立项 **P-04 上游架构迁移**（[`DeepSeek-Harness-上游架构迁移立项书.md`](../plan/DeepSeek-Harness-上游架构迁移立项书.md)、[`DeepSeek-Harness-上游架构迁移落地计划书.md`](../plan/DeepSeek-Harness-上游架构迁移落地计划书.md)）。本文描述 `0.5.6` 独立插件/v1-only 现行实现，作为迁移起点与回退参考；目标架构（上游 `lib/mobile-v1/`、统一 v1 端点、官方 `/api/`、本地 Host edition、发布列车）由总纲 v2.0、增补条文与 P-04 文档约束。M0 已完成（G0 条件通过），P-04 进入 M1；本文不因目标迁移而失效，但只描述 `0.5.6` 现行实现，不再新增独立架构能力。

---

## 1. 项目概览

### 1.1 产品定位

DeepSeek Harness 移动端由三部分组成：

1. **Flutter 前端 `flutter_ui/`**：唯一用户界面前端。`FlutterMainActivity` 是 Manifest 中唯一的 launcher，并接管 `dshpair://` 深链。
2. **Kotlin Android 核心 `android/`**：负责 v1 协议、E2EE 信封、设备凭据与 Keystore、P2P/tsnet 传输、前台服务、通知、扫码、WebView 面板、文件/终端桥接。
3. **Node 宿主插件 `host-plugin/`**：以 `dsh-mobile-gateway` 身份嵌入 DeepSeek Harness 宿主，提供 v1 REST/SSE 网关、设备配对与管理、插件内容聚合、WebRTC 隧道、LAN/tailnet/Cloudflare 入口，以及桌面端设置页的“移动网关”配对面板。

它不是 WebView 套壳：除了宿主显式配置 `webUi.url` 后出现的实验 Web 面板，日常界面全部由 Flutter 原生绘制；业务数据在应用层加密后再经 TLS/隧道传输。

### 1.2 当前状态（0.5.6）

| 项 | 值 |
|---|---|
| applicationId | `dev.dsh.mobile` |
| versionName / versionCode | `0.5.6` / `12` |
| minSdk / targetSdk / compileSdk | `26` / `36` / `36` |
| NDK | `28.2.13676358`（固定，避免 release Flutter 引擎符号未剥离） |
| Flutter | `3.50.3` stable |
| Gradle / AGP / Kotlin | `8.13` / `8.7.3` / `2.0.21` |
| Java / Kotlin 目标 | 17（`tools/env.sh` 默认 JDK 21） |
| 发布 ABI | 仅 `arm64-v8a` |
| Debug 默认 ABI | `x86_64`（真机可用 `-PdshDebugAbi=arm64-v8a`） |
| Flutter 测试基线 | 209 个测试；12 张 golden |
| 宿主插件测试基线 | 151 个测试 |
| 契约夹具 | `contract/fixtures/*`，由 `contract/validate.py` 校验 |

当前能力（0.5.6 补丁与 0.5.5/0.4.0/0.5.0 增量）：

- **启动动画完整播放（0.5.6）**：`PixelWhale` 改为单次完整播放并提供 `onCompleted`（图集加载失败或 `disableAnimations` 时立即回调）；`SplashScreen` 新增 `animationActive`/`onAnimationCompleted`，在 `systemSplashGone` 后才开始播放；`DshFlutterApp` 移除 900ms 固定最短展示，改为 `_splashReady = systemSplashGone && splashAnimationDone`，鲸鱼完整播完一遍（2× 速度、约 2.85s）且根状态就绪后才进入主页面；保留 5s 平台事件兜底与 8s 动画兜底。新增 `startup_test.dart` 并扩展 `splash_test.dart`。
- **桥接节流与统一审计（0.5.5）**：`DshBridge` 以 `StatePushThrottle`（100ms/≤10Hz）合并全量状态，首帧立即推送、窗口内仅保留最新尾部状态，`revision` 只在真正推送时递增；`audit.js` 扩展为通用脱敏审计，覆盖配对签发/领取、设备改名/作用域/撤销、终端打开/输入/关闭与插件/插件包开关，仅记录 `deviceId/action/targetId/result`（开关附加 `enabled`），不写设备名、终端输入、token 或设备密钥。作用域口径按 `PROTOCOL.md` §4.1 复核并文档化，修复 `viewer` 设备可自我改名/撤销的越权（现在需 `operator`）；审批 `always` 经核对 Host 未声明该结果，暂不加入契约。
- **契约兼容矩阵（0.5.5，P-03 初版）**：新增 `contract/deprecations.json`、`contract/compat_matrix.json`、`contract/CHANGELOG.md` 与 `fixtures/compat/` 双向夹具；`contract/validate.py`（及独立 `check_compat.py`）检查废弃字段至少保留 1 个完整发布周期、旧宿主能力位回退与新宿主增量字段夹具；当前无移除字段。
- **发布核验与本地 CLI 面板（0.5.4）**：`tools/verify-release.sh` 自动核验 release APK 的包名/版本/标签/ABI、v2+v3 签名、zipalign、源码地址注入与 SHA-256；P-04 M6 起增加 `--manifest FILE` 与 `scripts/release-manifest.mjs`（`compute-release-id`/`verify-manifest`/`verify-triple`/`lifecycle`/`rollback`/`skew`，仅输出决策字段，不打印 manifest 载荷）。`tools/panel.mjs` 以本地 CLI 提供 `status/pair/devices/rename/scope/revoke`，只调用 `/api/mobile-gateway/panel/*` 并沿用本地来源守卫，不发送设备凭据。原 0.6 轨道已拆为 W1–W11 并入 `0.5.x`，P-01/P-02/P-03 正式立项（见立项书）。
- **稳定性矩阵口径（0.5.3）**：`tools/stability_matrix.sh` 的流式 `gap` 场景要求重连后游标到达 `fresh` 且观测到 baseline，补齐重复计数与命令失败原因；`wifi`/`sleep` 必须有显式 `--wifi-cmd`/`--sleep-cmd` 并观察到恢复才可通过，不再把手机侧 adb 飞行模式误当作宿主侧探针的中断；`tools/stability_probe.mjs watch` 原始输出 `firstRetryMs` 置空，仅用 `recoveryMs`；新增 `tools/test_stability_matrix.sh` 离线夹具。
- **宿主身份与工具门禁（0.5.2）**：未配置 `instanceId` 时首次生成 8 位实例号并原子持久化到 `$DSH_HOME/storages/dsh-mobile-gateway/instance.json`（0600），重启复用且显式配置优先；`tools/pair.mjs new` 省略 `--instance` 时读取该文件；CI `host` job 增加稳定性探针/矩阵语法与无凭据 `skipped` 路径检查。
- **连接稳定性（0.5.0）**：固定底部 `ConnectionDock`/上拉 `DockSheet` 以 Kotlin 派生 `ConnectionLine` 为唯一真相面；状态机 `phase`（`offline/connecting/connected/recovering`）与 `peerState`（`valid/expiring/revoked/none`）、单调时钟退避、baseline 首帧 15s 超时、SSE 心跳 15s/看门狗 35s、`POST /connection/rehandshake` 30s 节流；`Idempotency-Key` 去重、插件 `expectedRevision`/`stale-revision` 乐观锁与 `audit.jsonl` 脱敏审计；能力位未启用返回 `409 capability-disabled`。
- **会话模式**：宿主 `/agent-presets` 与 `/sessions/{id}/mode`；空白首页选择模式并随 `createSession(agentPreset)` 提交；未开始的会话可在输入区切换，开始后锁定只读；非管理员仅查看；旧宿主无该服务时隐藏选择器。
- **插件分组（0.5.0 布局 v1.1）**：宿主插件清单保留 `groups`/`protected`；Flutter `HostPage` 按运行状态重排为“需要关注 / 运行中 / 已关闭”，网关/官方/自装作为行内标签；折叠头与开关命中分离，官方与自装插件包可管理员确认后整体开关；旧宿主无 `groups` 时回退平铺列表。协议字段不变。
- **设置与连接状态（0.5.0 布局 v1.1）**：连接状态收敛到固定底部 `ConnectionDock`（唯一真相面，Kotlin 派生 `ConnectionLine`）与上拉 `DockSheet`（四层健康、四动作、脱敏诊断、设备区）；左导航壳不读取连接摘要。设置收敛为单页「设置」（外观/版本基线/关于与许可证/删除配对），设备管理在 DockSheet；「这台电脑」为全屏页（主机/工作区/插件状态分组）；无子页路由。
- **左右面板与手势（0.5.0 布局 v1.1）**：左导航壳（主机会话切换/会话列表/两台入口）与右抽屉壳（原会话工具内容）为 overlay，高度止于 Dock 上沿且互斥；消息流中段横滑或 AppBar 按钮呼出，方向跟随 `Directionality`；会话配置条只读摘要并可呼出右抽屉。

### 1.3 命名约定

- 产品显示名为 **DeepSeek Harness**；界面、文档、通知中不使用旧缩写作为产品名。
- 为兼容既有配对、构建和协议，以下内部标识保持 `dsh`：
  - applicationId：`dev.dsh.mobile`
  - 深链：`dshpair://`
  - 环境变量：`DSH_*`（如 `DSH_HOME`、`DSH_SOURCE_URL`）
  - v1 路由：`/api/mobile/v1`
  - Kotlin 包名：`dev.dsh.mobile.*`
  - 宿主插件包名/Cordis 模块名：`dsh-mobile-gateway`
  - 桌面面板路由：`/api/mobile-gateway/panel/*`
  - 存储目录：`$DSH_HOME/storages/dsh-mobile-gateway/`
- 文档文件名统一 `DeepSeek-Harness-*.md` 或各模块 `README.md`。

### 1.4 交付物与发布物红线

- 文档、UI、夹具、测试和脚本中**不得包含个人身份信息**：不写用户家目录路径中的用户名、个人 GitHub 账号、个人域名/令牌；路径用 `/path/to/dsh-mobile`、`$HOME`、占位符。
- **源码地址 `DSH_SOURCE_URL` 不设内置默认值**：发布构建时通过 `--dart-define`/`-Pdart-defines` 注入；仓库普通构建与测试保持为空或占位。
- 设备密钥、配对凭据、token、签名密码不进仓库、不写日志、不跨 Flutter bridge。
- 发布构建与签名密钥存放在仓库外，并通过权限 `0600` 的文件或环境变量提供。

---

## 2. 总体架构

### 2.1 组件关系

```text
┌──────────────────────────── Android App (dev.dsh.mobile) ────────────────────────────┐
│ Flutter UI (flutter_ui/)                                                              │
│   状态驱动导航；会话/对话/抽屉/插件/设置/工作区/配对/Markdown/动效                   │
│        │ MethodChannel: dev.dsh.mobile/bridge                                         │
│        │ EventChannel:  dev.dsh.mobile/state（整体状态快照 + revision）                │
│ Kotlin app / bridge / data / ui                                                       │
│   CredentialStore(Keystore) · SessionRepository · StreamService · 通知/扫码/WebView   │
│        │ core:model · core:net (DshApi/E2EE/SSE) · core:tailnet (tsnet AAR)           │
└───────────────────────────────────┬───────────────────────────────────────────────────┘
                                    │ v1 HTTPS/SSE + E2EE 信封
            ┌───────────────────────┼────────────────────────┐
            │                       │                        │
      LAN / adb reverse      Cloudflare 命名/临时隧道    P2P WebRTC / tsnet
            │                       │                        │
┌───────────┴───────────────────────┴────────────────────────┴────────────────────────┐
│ DeepSeek Harness Host                                                                │
│   host-plugin/ (dsh-mobile-gateway)：v1 网关、会话、插件内容、工作区、终端、P2P、    │
│   设备存储、配对票据、面板 /api/mobile-gateway/panel/*、LAN/tailnet/Cloudflare 入口   │
│   Host 服务：session/controller、agentPresets、pluginManager、workspaceRegistry、     │
│   models/stats/plugins 投影、todos/plan、jobs、subagents 等                          │
└──────────────────────────────────────────────────────────────────────────────────────┘
```

### 2.2 关键原则

- **Flutter 是唯一前端**：原生 Compose 页面已冻结，`MainActivity` 只作为旧通知的转发壳保留；不要恢复原生业务页面。
- **Kotlin 守边界**：设备凭据、Keystore、签名、隧道、P2P/tsnet、终端、文件读写、通知等平台能力在 Kotlin 完成；Flutter 只拿展示字段。
- **协议契约驱动**：新增端点/字段/事件先改 `contract/` 与夹具，再改宿主、Kotlin 模型/API、Flutter 模型/UI，并补测试。
- **增量兼容**：v1 不因新增可选字段或端点升版本；客户端按 `capabilities.features` 和字段存在性做能力协商与回退，不按宿主版本号猜能力。
- **失败显式**：鉴权、网络、旧宿主能力缺失都要有稳定的错误码/文案和可操作下一步；不静默伪造空数据。
- **状态整体替换**：EventChannel 每个事件是带 `revision` 的完整快照；UI 不用旧状态增量猜测，较旧 revision 丢弃。

### 2.3 传输路径

| 路径 | 用途 | 说明 |
|---|---|---|
| `localhost` / `127.0.0.1`（`adb reverse`） | 模拟器/USB 开发 | 开发宿主默认只监听 `127.0.0.1:3090`；手机端通过 `adb reverse tcp:3090 tcp:3090` 访问 `http://127.0.0.1:3090`。**不要使用 `10.0.2.2:3090`**，宿主 Web 校验会拒绝非本机 Host 并返回 403。 |
| LAN 直连 | 同 Wi-Fi | 宿主绑定 LAN 地址并加入 Host 允许列表；可用 mDNS 发现预填地址。 |
| Cloudflare 隧道 | 公网访问 | 插件支持 `quick`（临时 `trycloudflare.com`）与 `named`（已有域名），可配置 token 文件、edge IP 版本、protocol。 |
| 内嵌 tsnet | tailnet 访问 | `core:tailnet` 运行 userspace Tailscale 节点，仅对 tailnet 目标通过回环 SOCKS5；**不建 VpnService、不接管整机流量**。 |
| WebRTC P2P | 直连/中继 | 手机为 offerer，宿主进程内 `/rtc/ws` 信令 + `werift` DataChannel 隧道；失败回退直连并提示，**不使用 MQTT**。 |

所有 v1 业务请求仍是 HTTP + E2EE 信封；隧道/代理只承载字节，不替代应用层加密与签名。

---

## 3. 仓库结构

| 路径 | 职责 |
|---|---|
| `android/` | Android 工程根：`app`、`core:model`、`core:net`、`core:tailnet`、`core:design` |
| `flutter_ui/` | Flutter 前端与测试、golden；通过 add-to-app 编入 `:flutter` 模块 |
| `host-plugin/` | Node ESM 宿主插件（`src/`、`test/`、`client/`、`locale/`、`package.json`） |
| `contract/` | `PROTOCOL.md`、`openapi.yaml`、`events.schema.json`、`fixtures/`、`validate.py` |
| `config/`、`scripts/`、`lib/`、`test/`、`locale/` | 早期/上游兼容遗留与配置资源；维护时确认是否仍被当前构建引用，不要随意删除 |
| `gateway/` | 早期 Go 网关（归档参考），当前由 `host-plugin/` 取代 |
| `design/` | 品牌源图与设计资源 |
| `tools/` | `env.sh`、`build-android.sh`、`dev.sh`、`pair.mjs`、`generate_branding.mjs` |
| `.github/workflows/ci.yml` | CI：contract、host、flutter、android 四个 job |
| `DeepSeek-Harness-*.md` | 专项方案、开发文档与发布记录 |

### 3.1 宿主插件源码模块

| 文件/目录 | 作用 |
|---|---|
| `src/index.js` | 插件入口：`DEFAULT_CONFIG`、`normalizeConfig`、`apply`，注册路由/发现/面板/ingress/Cloudflare/RTC |
| `src/routes.js` | 公开/设备路由注册与总装：`/health`、`/capabilities`、`/pair/claim`、`/devices`，调用各功能注册器 |
| `src/auth.js` | v1 鉴权、凭据校验、加密响应封装 |
| `src/http.js` | JSON/错误响应辅助 |
| `src/store.js` | 设备与配对票据持久化（原子写、SHA-256 存凭据哈希） |
| `src/pairing.js` | 一次性配对票据与配对串构造 |
| `src/sessions.js` | 会话列表/详情/消息/SSE/prompt/cancel/search/rename/pin/archive/model/mode 路由与投影 |
| `src/modes.js` | Agent 预设清单与模式切换（0.4.0） |
| `src/plugins.js` | 插件清单、分组 `groups`、受保护标记、条目与插件包开关（0.4.0 分组扩展） |
| `src/plugin-content.js` | 六区插件内容聚合、交付物读取、后台任务输出与停止 |
| `src/workspaces.js`、`src/git.js`、`src/stats.js`、`src/terminals.js` | 工作区只读浏览、Git、统计、持久终端 |
| `src/models.js`、`src/model-catalog.js` | 模型目录/选择与会话模型投影 |
| `src/project.js`、`src/interactions.js` | 宿主消息/工具事件折叠、审批/提问与实时交互订阅 |
| `src/panel.js` | 桌面“移动网关”面板 `/api/mobile-gateway/panel/*` |
| `src/rtc/` | WebRTC 信令、DataChannel 隧道与转发 |
| `src/ingress.js`、`src/cloudflare.js`、`src/discovery.js` | 移动入口、Cloudflare 子进程、mDNS DNS-SD |
| `src/vendor/e2ee-request.cjs` | 请求读取/解密等底层工具 |
| `client/client.js` | 桌面客户端设置页面板脚本（无构建） |
| `locale/zh.json`、`locale/en.json` | 桌面插件标题/描述本地化 |

### 3.2 Kotlin 模块

| 模块 | 职责 |
|---|---|
| `core:model` | 契约 DTO、事件类型、线路模型 `Line`/`Lines`、`Credentials` |
| `core:net` | E2EE（HKDF/AES-GCM/HMAC）、请求签名、SSE 解帧、`DshApi`、配对串解析、P2P 客户端/隧道 |
| `core:tailnet` | 内嵌 tsnet AAR 封装、状态/登录 URL/SOCKS5 回环 |
| `core:design` | 共享颜色/排版/圆角等设计令牌、Markdown 渲染组件 |
| `app` | Android 宿主、`DshApp`/`AppContainer`、Keystore 凭据库、`SessionRepository`、Bridge、前台服务、通知、扫码、Web 面板、Flutter activity |

### 3.3 Flutter 源码模块

| 文件 | 作用 |
|---|---|
| `lib/main.dart` | 入口、根状态订阅、绑定 Flux/深链/启动页/生命周期 |
| `lib/bridge.dart` | MethodChannel/EventChannel 类型化封装与流式事件 |
| `lib/models.dart` | `DshAppState` 及会话/对话/模型/线路/插件分组/连接摘要/`ConnectionLine` 等视图模型 |
| `lib/connection_dock.dart` | `ConnectionDock`、`DockSheet`、`DshFoldableHeader` |
| `lib/layout_shell.dart` | `DshGlassPanel`、`NavShell`、`RightDrawerShell`、`SessionConfigBar` |
| `lib/plugins_status.dart` | 插件按状态分组与包开关 |
| `lib/panel_gesture.dart` | 局部横滚优先与面板边界交接 |
| `lib/screens/host_page.dart` | 全屏「这台电脑」 |
| `lib/screens/settings_page.dart` | 全屏单页「设置」 |
| `lib/screens/conversation_screen.dart` | 根对话/空白首页、输入区、模式选择、审批/提问、统计、终端入口与浮窗挂载 |
| `lib/screens/plugins_screen.dart` | 插件分类折叠、条目开关、插件包开关、旧宿主平铺回退 |
| `lib/screens/settings_screen.dart` | 旧设置入口与子页（保留供兼容测试，App 使用 `SettingsPage`） |
| `lib/screens/pair_screen.dart` | 扫码/粘贴配对、添加电脑 |
| `lib/screens/workspace_screen.dart` | 工作区文件浏览、Git、diff、附件选文件 |
| `lib/screens/sessions_screen.dart` | 旧独立会话列表（保留兼容与测试，不是根路由） |
| `lib/session_list_panel.dart` | 会话列表（工作区/归档 Tab、搜索、筛选、置顶/归档/重命名）；嵌入左导航壳 |
| `lib/drawers.dart` | 玻璃抽屉基础组件与条目（旧左抽屉/主机卡保留供兼容测试） |
| `lib/session_tools_sheet.dart` | `⋮ → 会话工具` 全高 Sheet（环境/插件内容/工具/Web 面板） |
| `lib/plugin_content.dart`、`lib/plugin_float.dart` | 插件内容六区 UI 与应用内非模态浮窗 |
| `lib/model_picker.dart` | 模型 seat 两级选择 Sheet |
| `lib/host_switcher.dart`、`lib/new_session.dart`、`lib/workspace_filter.dart` | 主机切换/新建会话/工作区过滤 |
| `lib/glass.dart`、`lib/theme.dart`、`lib/widgets.dart` | 玻璃层级、令牌、通用组件（含 `DshSignalBars`、错误条） |
| `lib/vector_motion.dart`、`lib/splash.dart`、`lib/pixel_whale.dart` | 矢量动效、启动页、像素鲸鱼图集 |
| `lib/markdown.dart`、`lib/streaming_markdown.dart`、`lib/composer_usage.dart` | Markdown、流式节流渲染、输入区用量摘要 |

---

## 4. 开发环境与工具链

### 4.1 必需组件

- Linux/WSL 或 macOS 构建机；Android 真机/模拟器。
- Android SDK Platform 36、Build Tools 36.0.0、Platform Tools、NDK `28.2.13676358`、CMake `3.22.1`。
- JDK 17+（`tools/env.sh` 默认使用 JDK 21）。
- Flutter `3.50.3` stable；Node.js `24`；Go 仅在重建内嵌 tailnet AAR 时需要。
- `python3` + `jsonschema`（契约夹具校验）。

### 4.2 统一环境脚本

```sh
cd /path/to/dsh-mobile
source tools/env.sh
```

`tools/env.sh` 读取 `DSH_TOOLING`（默认 `$HOME/Zcode/.tooling`），导出：

- `JAVA_HOME`、`ANDROID_HOME`、`ANDROID_SDK_ROOT`、`FLUTTER_HOME`、`GO_HOME`
- `PATH` 加入 Flutter、Go、JDK、platform-tools
- `FLUTTER_STORAGE_BASE_URL`、`PUB_HOSTED_URL`、`GOPROXY` 默认指向镜像，可按本地网络覆盖。

首次构建使用 `android/local.properties` 或环境变量 `ANDROID_HOME` 指定 SDK。该文件和签名配置均被 git 忽略。

### 4.3 版本门禁说明

Flutter 3.50 的 Gradle 插件要求 Gradle 9.3.1 / AGP 9.1.1 / Kotlin 2.4.10，而工程当前是 Gradle 8.13 / AGP 8.7.3 / Kotlin 2.0.21。当前通过 `-PskipDependencyChecks=true` 绕过**版本门禁**，并未跳过实际构建任务。`tools/build-android.sh` 会自动追加该参数。升级 Gradle/AGP 前必须重新验证：

- Flutter engine AAR 与 `:flutter` 资产同步；
- `lintDebug`/`lintVitalRelease` 的 lint 模型；
- release 引擎符号剥离与 APK 体积。

### 4.4 开发宿主

```sh
tools/dev.sh start      # 在 127.0.0.1:3090 启动隔离 profile（默认 mobile-dev）
tools/dev.sh status
tools/dev.sh smoke      # health/capabilities/405/契约夹具检查
tools/dev.sh restart    # 插件代码改动后重启
tools/dev.sh stop
```

- 宿主源码位置可用 `DSH_REPO` 覆盖（默认 `$HOME/deepseek-harness`）。
- 开发 profile 通过 `link:` 挂载 `host-plugin/`，改代码后重启即可生效。
- 默认只监听回环，避免把开发宿主暴露到 LAN/公网；需要 LAN 时显式 `DSH_DEV_HOST=<LAN IPv4>`，并确认宿主可信来源。
- 临时验收宿主应关闭 v1 自动 Cloudflare 旁路与自动 LAN/tailnet 暴露；不要在没有确认时使用 `trycloudflare` 对外发布。

---

## 5. 宿主插件（host-plugin）

### 5.1 安装与加载

`host-plugin/package.json` 同时是桌面插件 bundle：

- `dsh.bundle.patch` → `cordis.patch.yml`，在宿主插件页安装/启用后自动挂载 `id: mobile-gateway` / `name: dsh-mobile-gateway`。
- 本地开发也可把目录以 `link:` 加入目标 profile 的 `dependencies`，并把 `dsh-mobile-gateway` 加进该 profile 的 `dsh.profile.bundles`，重启宿主。
- 配置在 profile 的 `cordis.patch.yml` 中按 `id: mobile-gateway` 覆盖，不要再额外 `insert` 同 id。
- 与上游 `dsh-mobile-plugin`、`dsh-outer-link` 互斥，同一 profile 只启用一个移动插件。
- 插件页中网关自身置顶显示，带 `readOnly: true` 与 `protected: true`；手机端不能关闭，服务端对关闭请求返回 409 `plugin-protected`。
- 桌面客户端设置页“移动网关”面板由 `client/client.js` 提供（无构建，`dsh.client.platform = web`、`immediately: true`）。

### 5.2 配置项

所有配置均在 `normalizeConfig` 校验，非法值在加载时失败（fail loud），不静默回退。

| 字段 | 默认 | 说明 |
|---|---|---|
| `basePath` | `/api/mobile/v1` | 挂载点；必须以 `/` 开头且无尾斜杠 |
| `instanceId` | 首次随机生成 8 位并持久化 | 宿主实例标识；未配置时写入 `$DSH_HOME/storages/dsh-mobile-gateway/instance.json` 并跨重启复用，显式配置优先 |
| `instanceName` | 空 | 展示给手机的宿主名；空则不下发 |
| `features` | 默认列表（见 `src/index.js`） | 契约枚举内的能力名数组；默认含 `sessions, stream, prompt, cancel, approvals, questions, tools, create, rename, search, models, workspaces, files, attachments, stats, git, terminal, plugins, pluginContent, sessionLifecycle, agentPresets` |
| `limits.messagePage` | `50` | 消息分页上限 |
| `limits.attachmentBytes` | `26214400` | 附件大小上限 |
| `limits.eventBatch` | `200` | 事件批上限 |
| `discovery.enabled` | `true` | DNS-SD 广播开关；回环监听时自动跳过 |
| `discovery.serviceType` | `_dsh-v2._tcp` | mDNS 服务类型（与旧版区分） |
| `discovery.address` | 空 | 空表示使用 Host 绑定地址 |
| `discovery.ttl` | `120` | 广播 TTL |
| `rtc.enabled` | `true` | 是否在 `/rtc/ws` 提供 WebRTC 信令 |
| `rtc.iceServers` | `[]` | 下发给手机的 RTCIceServer 列表 |
| `rtc.relayOnly` | `false` | 是否要求只使用中继候选 |
| `rtc.upstream` | 空 | 隧道转发目标；空表示本机 webServer 端口 |
| `ingress.enabled` | `false` | 是否启动独立移动入口（LAN/tailnet/Cloudflare 用） |
| `ingress.host` | `127.0.0.1` | 入口绑定地址 |
| `ingress.port` | `51887` | 入口端口 |
| `cloudflare.enabled` | `false` | 是否启动 Cloudflare 隧道并把 URL 作为宿主线路下发 |
| `cloudflare.mode` | `quick` | `quick` 临时域名或 `named` 已有隧道 |
| `cloudflare.binary` | `cloudflared` | 可执行文件路径 |
| `cloudflare.token` | 空 | 命名隧道 token；只留在宿主；不要写进配置日志 |
| `cloudflare.tokenFile` | 空 | 命名隧道 token 文件（支持裸 token 或 `CLOUDFLARE_TUNNEL_TOKEN=...` 行）；与 `token` 二选一，`token` 优先 |
| `cloudflare.edgeIpVersion` | 空 | `4` / `6`，传给 cloudflared |
| `cloudflare.protocol` | 空 | `auto` / `quic` / `http2` |
| `cloudflare.hostname` | 空 | 命名隧道公网域名 |
| `cloudflare.name` | 空 | 手机上显示的名称；空用模式默认名 |
| `pluginContent.pluginRecords` | `false` | 是否把 `plugin:*` 持久事件纳入“其他插件数据” |
| `webUi.url` | 空 | 手机可访问的桌面 Web UI 地址；不配置则隐藏实验入口，不自动推导回环 |

**敏感文件**：`cloudflare.tokenFile`、签名配置、`devices.json`/`pairing.json` 均应保持 `0600` 权限且不进入版本控制；不要打印 token 或凭据。

### 5.3 v1 HTTP 端点

除公开端点外，均需 v1 设备凭据、每请求签名与 E2EE 信封。作用域：`viewer < operator < admin`。

| 方法 | 路径（`{base}` = `basePath`） | 作用域 | 说明 |
|---|---|---|---|
| GET/HEAD | `/health` | 匿名 | 探活；连接页/隧道使用 |
| GET/HEAD | `/capabilities` | 匿名 | 协议版本、能力 `features`、限制、宿主信息、`lines`、可选 `webUi` |
| POST | `/pair/claim` | 一次性票据 | 解封配对请求，签发设备凭据 |
| GET | `/devices` | ≥ operator | 列出已配对设备 |
| PATCH | `/devices/{deviceId}` | 本人改名 ≥ operator；改作用域/改他人 ≥ admin | 改名或调整作用域 |
| DELETE | `/devices/{deviceId}` | 本人 ≥ operator；他人 ≥ admin | 撤销设备，立即失效凭据并断开 SSE |
| GET | `/sessions` | ≥ viewer | 会话列表；`?archived=true` 只列归档；行带 `pinned`/`archived`/`blank`/`agentPreset` 等 |
| POST | `/sessions` | admin | 新建会话；`workspaceId` / `cwd` 二选一，缺省默认目录；可选 `agentPreset` |
| GET | `/sessions/search?q=` | ≥ viewer | 消息正文检索；宿主未开索引返回 503，不伪造空结果 |
| GET | `/sessions/{id}` | ≥ viewer | 会话摘要与水位 |
| GET | `/sessions/{id}/messages?before=&after=&limit=` | ≥ viewer | 消息分页；`after` 用于重连缺口回填并带 `resyncRequired` |
| GET | `/sessions/{id}/stream` | ≥ viewer | SSE：baseline + 增量 + 落定消息 + 回合边界 + 心跳；支持 `?after=` / `Last-Event-ID` |
| POST | `/sessions/{id}/prompt` | ≥ operator | 提交文本/内联图片/文件收据；`clientMessageId` 幂等；模式 `queue`/`steer`/`auto` |
| POST | `/sessions/{id}/cancel` | ≥ operator | 停止当前回合；返回 `cancelled` |
| POST | `/sessions/{id}/stop` | ≥ operator | `/cancel` 别名，额外回 `accepted` |
| POST | `/sessions/{id}/rename` | ≥ operator | 改名；返回规范化后的标题与 `seq` |
| POST | `/sessions/{id}/pin` | ≥ operator | 置顶/取消置顶 `{pinned}` |
| POST | `/sessions/{id}/archive` | ≥ operator | 归档/恢复 `{archived}`；运行中 409 `session-active`；已归档不可置顶 |
| GET | `/agent-presets` | ≥ viewer | Agent 预设/模式清单；宿主无服务时 `{ok:true,unavailable:true,items:[]}`，不返回内部诊断 |
| POST | `/sessions/{id}/mode` | admin | 首条消息前切换会话模式 `{agentPreset}`；已开始 409 `mode-locked`，未知 404 `mode-not-found` |
| GET | `/sessions/{id}/models` | ≥ viewer | 模型目录与本会话当前模型 |
| POST | `/sessions/{id}/model` | ≥ operator | 修改本会话模型选择 |
| GET | `/sessions/{id}/stats` | ≥ viewer | 会话统计、token 用量、上下文压力投影 |
| GET | `/sessions/{id}/terminals` | admin | 本设备在该会话下仍存活的终端 |
| POST | `/sessions/{id}/terminals` | admin | 以宿主用户 shell 打开持久终端（cwd=会话目录） |
| POST | `/sessions/{id}/terminals/{tid}/input` | admin | 写入终端输入（≤8 KiB，可带换行） |
| GET | `/sessions/{id}/terminals/{tid}/output?after=` | admin | 轮询去 ANSI 的输出增量，返回 `next` |
| DELETE | `/sessions/{id}/terminals/{tid}` | admin | 结束宿主 shell 并释放槽位 |
| POST | `/sessions/{id}/upload` | ≥ operator | 暂存一个文件附件，返回一次性 `receiptId` |
| POST | `/sessions/{id}/attach-workspace` | ≥ operator | 暂存工作区内文件，返回一次性 `receiptId` |
| POST | `/sessions/{id}/attachment` | ≥ viewer | 按历史消息引用读回附件 base64 |
| GET | `/workspaces` | ≥ viewer | 宿主注册的工作区 |
| GET | `/workspaces/{id}/files?path=` | ≥ viewer | 工作区目录列表；越界 403 |
| GET | `/workspaces/{id}/file?path=&offset=&limit=` | ≥ viewer | 文本文件分页；二进制 415 |
| GET | `/workspaces/{id}/git` | ≥ viewer | 只读 Git 摘要 |
| GET | `/workspaces/{id}/git/diff?path=&staged=` | ≥ viewer | 受限单文件 diff |
| GET | `/workspaces/{id}/git/log?limit=` | ≥ viewer | 最近提交（新→旧） |
| GET | `/plugins?refresh=1` | ≥ operator | 插件清单/分组；网关置顶带 `readOnly/protected`；缓存 30 秒；`groups` 见 5.5 |
| POST | `/plugins/{pluginId}/enabled` | admin | 开关单个插件；受保护/只读/宿主自身 409 |
| POST | `/plugins/bundles/{groupId}/enabled` | admin | 按 `groups[].id` 开关插件包；受保护/只读/核心包 409 |
| GET | `/sessions/{id}/plugin-content` | ≥ operator | 六区插件内容（交付物/子智能体/共享任务/后台任务/计划待办/其他）与 `sources` |
| GET | `/sessions/{id}/plugin-content/jobs/{jobId}/output?from=` | ≥ operator | 后台任务输出增量（`readAt`，≤32 KiB，不推进模型游标） |
| POST | `/sessions/{id}/plugin-content/jobs/{jobId}/stop` | ≥ operator | 停止本会话后台任务（校验 owner） |
| GET | `/sessions/{id}/plugin-content/files?path=` | ≥ operator | 读取本会话 present 过的交付物（文本/图片/base64，≤25 MB） |
| POST | `/approvals/{rpcId}` | ≥ operator | 审批作答；`allowed-once` / `rejected`；已结算 409 `not-pending` |
| POST | `/questions/{rpcId}` | ≥ operator | 提问作答；必须覆盖每个问题一次；已结算 409 `not-pending` |

未匹配方法返回 405 + `Allow`；所有响应 `Cache-Control: no-store`。错误体格式见 §6.6。

### 5.3.1 作用域矩阵与脱敏审计（0.5.5 复核）

| 作用域 | 能力 |
|---|---|
| `viewer` | 读取会话列表/详情/消息/流、搜索、模型与统计、工作区文件与 Git、会话模式清单、连接探测/重握手、附件读回 |
| `operator` | `viewer` + 发送/停止/改名/置顶/归档会话、选模型、上传/暂存附件、读取插件内容与后台任务、回答审批/提问、读取插件清单、设备列表与本设备改名/撤销 |
| `admin` | `operator` + 新建会话、首回合前切换会话模式、终端全部操作、插件/插件包开关、修改/撤销其它设备、修改任何设备作用域（不能修改自己的作用域） |

- 作用域在宿主路由内用 `scopeAllows` 校验，Host 仍做最终授权；未启用能力位返回 `409 capability-disabled`，作用域不足返回 `403 scope-denied`。
- `$DSH_HOME/storages/dsh-mobile-gateway/audit.jsonl`（0600、5 MiB 轮转）统一记录管理操作：`pair-claim`、`pairing-issue`、`device-rename`、`device-scope`、`device-revoke`、`terminal-open`/`input`/`close`、`plugin`、`bundle`。
- 通用记录仅含 `time/deviceId/action/targetId/result`，开关类（`plugin`/`bundle`）附加 `enabled`；不记录设备名、终端输入内容、token、设备密钥或票据。

### 5.4 桌面配对/设备管理面板

面板路由**不在 `/api/mobile/v1` 下**，独立挂载在 `/api/mobile-gateway/panel`：

| 方法 | 路径 | 说明 |
|---|---|---|
| GET/HEAD | `/status` | 宿主身份、服务版本、宿主线路、聚合配对地址、通道开关；不返回 token/凭据 |
| POST | `/pairing` | 签发一次性配对票据，返回 `uri`、`qrSvg`、`expiresAt`、`ttlMs`、`urls` |
| GET/HEAD | `/devices` | 设备列表（无密钥/凭据哈希） |
| PATCH | `/devices/{id}` | 改名/调整作用域 |
| DELETE | `/devices/{id}` | 撤销设备并立即断开 SSE |

安全约束：

- 注册为 `auth: 'anonymous'`，但处理函数强制只允许本地来源（回环或私有/链路本地/CGNAT/ULA 地址）。
- `Host` 必须是 `localhost` 或本地地址字面量；拒绝 `Forwarded`/`Via`/`X-Forwarded-*`/`X-DSH-Via`/`X-DSH-Instance`、代理 cookie（`dsh_pair`/`dsh_lan`）与跨站 `Sec-Fetch-Site`；`Origin` 若存在必须同源。
- POST/PATCH 必须 `Content-Type: application/json`。
- 移动入口/隧道只放行 `{basePath}/*` 与 `/rtc/ws`，面板路由不会经手机入口或 Cloudflare 暴露；即使经本机反代进入也会被转发头/代理 cookie 检查拒绝。
- 配对地址聚合顺序：宿主运行时线路（Cloudflare 等）→ `ingress.host:ingress.port`（`0.0.0.0`/`::` 枚举非回环 IPv4）→ 回退 `webServer.host:port`（默认 `127.0.0.1:3090`，供 `adb reverse` 开发使用）。
- 二维码由 `qrcode` 本地生成 SVG，不请求外部服务；面板用 `<img src="data:image/svg+xml,...">`，避免 `innerHTML`。
- 配对票据 120 秒、一次性；配对/claim 按来源 + 实例限流（20 次/分钟）；设备凭据存 SHA-256 哈希，凭据 TTL 365 天；`devices.json`/`pairing.json` 原子写入且权限 `0600`。

### 5.5 插件分组与开关（0.4.0）

`GET /plugins` 返回：

- 兼容旧客户端的 `items` 平铺列表（仅仍可展示的 live 条目，自装在前），以及 `unavailable`。
- 新客户端优先渲染 `groups`：每个分组 `{id, title, description, kind, defaultExpanded, bundle:{enabled,toggleable,protected}?, items}`。
  - `kind = gateway`：网关自身，置顶，`protected`，不可关闭。
  - `kind = official`：官方/内置插件，包括核心内置组与官方可选/实验 bundle；`bundle` 存在且 `toggleable` 时显示包开关。
  - `kind = installed`：自己安装的插件包；支持按 `groupId` 开关；没有则显示空态。
- 分组 ID、条目 ID 使用不透明稳定 ID（基于值的短哈希），响应中不暴露内部模块名/包路径/诊断文本；条目的 `protected` 字段穿透到客户端。
- 开关规则：
  - 单条目 `POST /plugins/{pluginId}/enabled`：admin；受保护/只读/网关自身返回 409。
  - 插件包 `POST /plugins/bundles/{groupId}/enabled`：admin；只接受 `groups[].id`；受保护/只读/核心 bundle 不可切换；成功后清理清单缓存，客户端刷新列表。
  - 宿主没有插件管理器时返回 `{ok:true,unavailable:true,items:[],groups:[]}`，客户端显示兼容空态。
  - 旧宿主无 `groups` 时，Flutter 使用原平铺列表逻辑，不伪造分组；`PluginStatusGroups` 在客户端按运行状态重排为需要关注/运行中/已关闭，来源标签与包开关仍在行内。

### 5.6 会话插件内容（plugin-content）

- 六区来源：
  - `deliverables`：`deliverables/presented` 事件，尾部向前折叠 ≤10×200 条消息，保留 `turn/seq/index`。
  - `subagents`：`subagentCatalog`/`subagentTiming` + 子会话列表（≤30）。
  - `tasks`：`agentTeam` 投影（≤50，过滤 deleted，进行中优先）。
  - `jobs`：`ctx.jobs.list(sessionId)`（≤30，仅 owner===sessionId，运行中优先）。
  - `plan`：`todos`/`plan` 投影（≤30）。
  - `others`：未知 wire projection（默认）+ `plugin:*` 事件（需 `pluginContent.pluginRecords`），统一脱敏、深树/长串截断。
- 每区独立 try/catch，失败只影响该区（`{error, retryable:true}`）。
- `others` 键名命中 `token|secret|key|password|credential|authorization|cookie` 时值替换为 `[已隐藏]`；单值 >8 KiB 丢弃；不返回模块名、配置或路径。
- 响应附 `sources` 索引与 `pluginTitle`（解析到宿主插件标题，未知回退原始前缀）。
- jobs 输出使用 `jobs.readAt`（不推进模型读取游标）；停止前校验 owner。
- 交付物读取仅接受本会话 present 白名单内的路径，拒绝符号链接；>25 MB 回 413。

### 5.7 WebRTC 隧道（v4.0）

- `/rtc/ws` 由插件进程直接应答；手机始终为 offerer，创建 `dsh` DataChannel。
- 插件回 `hello{version, iceServers, relayOnly}` 与 answer。
- DataChannel 二进制帧格式：`[type:1][streamId:4][len:4][payload]`（12 KiB 分片），类型 `0x01..0x09`；文本 `{"t":"ping"}` 用于探测回 pong。
- 隧道把请求转发到本机 DeepSeek Harness origin，Host 重写为回环；SSE 逐帧转发；手机提前关闭会取消上游请求。
- 信令升级必须携带 `X-Dsh-Device-Credential`（或 `Authorization: Bearer`）；未配对/撤销/过期直接 401。
- P2P 建立后先用同代理路径探 `/health`，失败则关闭隧道、回退直连并提示“P2P 隧道不可用，已回退直连”；HTTPS 目标在隧道内统一改写为逻辑 HTTP 源，转发仅处理 path（见 `TunnelOriginTest`）。

### 5.8 Cloudflare / ingress / discovery

- `ingress` 只放行 `{basePath}/*` 与 `/rtc/ws`，将 Host 改写为本机回环 origin；默认关闭，升级不会自动增加监听。
- Cloudflare 子进程由插件拉起，目标固定为移动入口；`quick` 打印临时 `trycloudflare` URL；`named` 通过 `cloudflared tunnel run --token ...` 运行并发布配置域名。插件不调用 Cloudflare API，token 不离开宿主；Cloudflare 侧 DNS/ingress 需提前指向 `http://127.0.0.1:<ingress.port>`。
- 进程退出按 1s→30s 退避重启；插件卸载时 SIGTERM；`enabled=true` 但 `ingress.enabled=false` 只告警不启动。
- mDNS：宿主绑定非回环地址时发布 DNS-SD 记录；App 只用 `proto=1` 结果预填 base URL，配对票据仍必须扫码/粘贴获得；广播不含任何凭据或票据。零接触配对尚未实现。

---

## 6. 协议 v1 摘要

完整规范性内容见 `contract/PROTOCOL.md`、`contract/openapi.yaml`、`contract/events.schema.json` 与 `contract/fixtures/`。以下为开发常用要点。

### 6.1 请求头

| 头 | 必填 | 说明 |
|---|---|---|
| `X-Dsh-Proto` | 是 | 固定 `2` |
| `X-Dsh-Device-Credential` | 是（配对除外） | 每设备凭据 |
| `X-Dsh-Instance` | 建议 | 带上则必须与宿主一致 |
| `X-Dsh-Device` | 建议 | `deviceId`，用于审计 |
| `X-Dsh-Key-Id` | 是 | 16 位小写十六进制 |
| `X-Dsh-Ts` | 是 | 毫秒时间戳，时间窗 ±120s |
| `X-Dsh-Nonce` | 是 | 16 字节随机数 base64url（22 字符，无填充） |
| `X-Dsh-Sig` | 是 | 请求签名 |
| `Idempotency-Key` | 写操作建议 | 幂等重试必须复用 |

### 6.2 请求体与签名

- 明文 JSON 加密为 `{"v":2,"c":"<base64(nonce(12) || ciphertext || tag(16))>"}`，AES-256-GCM，标准 base64。
- AAD：`v1|up|<METHOD>|<path>`（path 为 `/api/mobile/v1/...`，不含 query）。
- GET 无请求体时线上 body 为空字节，签名对空字节计算。
- 签名规范串（`\n` 分隔，无末尾换行）：

```text
v1
<METHOD>
<path>
<query>
<ts>
<nonce>
<sha256(raw wire body) hex>
```

- `X-Dsh-Sig = base64url(HMAC-SHA256(sigKey, canonical))`，无填充；`body` 是线上原样字节（已加密信封）。
- 密钥派生：

```text
// 注：E2EE 域标签中的 `dsh-v2` / `v2|...` 是既有加密格式标识，保留以兼容签名/解密向量，不代表协议族名。
up   = HKDF-SHA256(deviceKey, salt="", info="dsh-v2|up")
down = HKDF-SHA256(deviceKey, salt="", info="dsh-v2|down")
sig  = HKDF-SHA256(deviceKey, salt="", info="dsh-v2|sig")
pairKey = HKDF-SHA256(ticket, salt=instanceId, info="dsh-pair-v2")
```

### 6.3 响应形态

1. 单信封：`{"v":2,"n":"<base64url nonce>","c":"<base64 密文+tag>"}`；AAD `v1|down|<METHOD>|<path>|<ts>|<nonce>`（取请求 ts/nonce）。
2. 列表外层：`{"ok":true,"revision":N,"generatedAt":T,"env":{...}}`，解 `env` 得到正文。
3. 明文：401/403/429/503 与业务错误，无 `v` 字段。认证失败必须整条失败，**禁止回退明文解析**。

### 6.4 SSE 与续传

- `GET /sessions/{id}/stream?after=<seq>`，每帧独立信封；帧 AAD `v1|down|sse|<path>|<ts>|<nonce>|<frameSeq>`，`frameSeq` 从 1 递增（心跳也计数）。
- 逻辑事件样本：`id: <seq>`、`event: message`、`data: {"type":"...","seq":...,"time":...,"data":{...}}`。
- 重连优先 `Last-Event-ID`，其次 `?after=`；网关无事件日志，**不重放持久帧**，客户端从当前尾部开始并自行补缺口。
- 缺口补齐：`GET /messages?after=<watermark>&limit=200` 由服务端从尾部向前翻页直到出现 `seq <= watermark`（最多 10 页）；无法证明连续返回 `resyncRequired: true`，客户端按新 baseline 全量重建。
- 心跳每 15s 一次；客户端连续 2 次缺失（≥35s）主动断开重连。
- 去重例外：`assistant/chunk` 过程草稿、实时交互帧（`approval/requested`、`approval/resolved`、`question/requested`、`question/resolved`）复用当前水位，不参与 `seq` 去重；交互以 baseline 的 `pendingInteractions` 为准。
- 未知事件类型渲染为 `unknown` 卡并保留 `type`，不崩溃、不丢弃整条流。

### 6.5 配对与设备

- 配对串：`dshpair://v1?data=<base64url(JSON)>`，含 `instanceId`、`ticket`、`urls`、`proto:1`。
- App 生成随机 `deviceKey`（32B）与 `keyId`（16 hex），派生出 pairKey，POST `/pair/claim` 提交 `sealed`；宿主返回加密的 `token`（即 `X-Dsh-Device-Credential`）、`deviceId`、`serverTime` 等。
- 票据一次性、120s；claim 限流返回 429 `rate-limited`；设备撤销立即失效并断 SSE。
- 时间偏移：配对记录 `serverTime` 与本地时间偏移，后续 `X-Dsh-Ts` 用本地时间 + 偏移；宿主返回 `clock-skew` 时重新同步/重新配对。

### 6.6 错误码（稳定，不按 message 分支）

| code | HTTP | retryable | 含义/客户端动作 |
|---|---|---|---|
| `unpaired` | 401 | 否 | 无凭据或凭据无效 → 回配对页 |
| `credential-expired` | 401 | 否 | 凭据过期 → 重新配对 |
| `clock-skew` | 401 | 是（校准后） | 时间偏移超窗 → 校准后重试一次 |
| `scope-denied` | 403 | 否 | 权限不足 → 提示宿主授权 |
| `not-found` | 404 | 否 | 资源不存在 → 刷新 |
| `not-pending` | 409 | 否 | 审批/提问已结算 → 收卡 |
| `rate-limited` | 429 | 是 | 按 `Retry-After` 退避 |
| `unsupported-version` | 426 | 否 | 契约过旧 → 只读页 + 升级提示 |
| `resync-required` | 409 | 是（重拉） | 窗口失效 → 重新 baseline |
| `invalid-argument` | 400 | 否 | 参数错误 |
| `host-error` | 500 | 是 | 宿主错误 → 退避重试 |

0.4.0 新增业务码：`mode-locked`（409，会话已开始不可改模式）、`mode-not-found`（404，未知/不可用模式）、`modes-unavailable`（503，宿主无模式服务）、`host-busy`（409，会话忙/写锁）、`plugin-protected`（409，受保护条目/插件包不可关闭）、`plugin-read-only`（409，只读条目）。

0.5.0 新增：`stale-revision`（409，插件清单变化后需刷新）、`capability-disabled`（409，宿主未启用对应能力位）。客户端仍以 `code` 为准，UI 文案可本地化。

### 6.7 能力协商与演进

- `GET /capabilities` 返回 `proto`、`contract`、`minApp`、`features`、`limits`、`host`、`bff`、可选 `webUi`、`lines`。
- UI 显隐按 `features` 取交集，不按宿主版本号猜能力；新能力只追加 `features` 枚举。
- 契约变更同步更新：`openapi.yaml`、`events.schema.json`、`fixtures/`、`PROTOCOL.md`（如涉及语义）、`contract/validate.py` 的响应键校验（如新增响应字段）。
- v1 只在破坏性变更时升版本；删除字段前至少保留一个发布周期（`deprecations.json` 的 `retentionCycles` 与 `removedIn` 索引差 ≥ `retentionCycles + 1`，由 `contract/check_compat.py` 校验）。
- 双向兼容夹具登记在 `compat_matrix.json` 与 `fixtures/compat/`：新客户端遇旧宿主缺少能力位/可选字段时按回退路径隐藏或扁平化，不伪造能力；旧客户端遇新宿主新增可选字段时忽略并保留 required 字段。
- 审批作答当前仅 `allowed-once` / `rejected`；`always` 需 Host 先声明可持久授权结果与能力位。

---

## 7. Android / Kotlin 开发

### 7.1 启动与导航状态流

- `DshApp` 初始化 `AppContainer`（API、仓库、tsnet、P2P、Keystore 凭据库）。
- `FlutterMainActivity` 承载 Flutter 与 `dshpair://` 深链；生命周期事件通过 bridge 通知 Flutter。
- `SessionRepository` 维护单个 `StateFlow<AppState>`，通过 `DshBridge` 序列化为 Map 并推送到 `dev.dsh.mobile/state`；revision 单调递增。
- 根路由完全由状态决定：

```text
state == null          -> SplashScreen（等待系统 splash 退出 + 鲸鱼完整播放一遍；reduced-motion/图集失败直接放行）
credentials == null    -> PairScreen
addingHost == true     -> PairScreen(adding: true)
已配对                 -> ConversationScreen（conversation 为空即空白对话页）
```

- 对话不是 Navigator route：`closeSession()` 清空当前会话回空白页；「这台电脑」「设置」、工作区、Git Diff、终端、Web 面板是 pushed routes，保留返回箭头；没有设置子页路由。
- 返回键：左右 overlay 面板、DockSheet、浮窗先关闭；子会话回父会话；根会话/空白页再返回回到空白/桌面。
- 根布局：`ConversationScreen` 使用 `Column(Expanded(Stack(主内容 + 左右面板 + DockSheet + 浮窗)), ConnectionDock)`，任何 overlay 都不遮挡 Dock 底行。面板高度止于 Dock 上沿，宽度 ≤85% 屏宽且 ≥280dp；左右互斥。
- 手势：消息流中段横滑呼出左/右面板（左右缘 24dp 排除，方向跟随 `Directionality`，代码块/表格局部横滚优先并在边界交接）；AppBar 左菜单/右上下文按钮为等价入口；DockSheet 打开时禁用横滑。

### 7.2 Bridge 边界

通道：

- MethodChannel：`dev.dsh.mobile/bridge`
- EventChannel：`dev.dsh.mobile/state`（事件 `{"type":"state","state":{...}}`）；全量状态经 `StatePushThrottle` 合并到 ≤10Hz（首帧立即、尾部最新，`revision` 仅在推送时递增）
- 附件/终端等增量数据走单独的一次性方法/流（`attachmentImage`、`terminalOutput`、`deliverable` 等），不塞进每个 state 快照。

**Kotlin 不允许跨桥的字段**：`credential`、`deviceKey`、签名密钥、token、宿主本地文件路径、内部诊断。`BridgeState` 只序列化展示字段。

常用方法分组（完整列表见 `DshBridge.kt` 的 `when (call.method)`）：

- 启动/配对/主机：`ready`、`snapshot`、`pair`、`unpair`、`beginAddHost`、`cancelAddHost`、`switchHost`、`forgetHost`、`renameHost`、`scanPairQr`、`startLanDiscovery`/`stopLanDiscovery`、`appResumed`。
- 会话/对话：`refreshSessions`、`createSession`、`loadAgentPresets`、`selectSessionMode`、`clearModeError`、`openSession`、`closeSession`、`loadOlder`、`send`、`cancel`、`renameSession`、`pinSession`、`archiveSession`、`searchSessions`、`clearSearch`、`loadModels`、`selectModel`、`loadStats`。
- 审批/提问：`answerApproval`、`answerQuestion`。
- 工作区/附件/终端：`openWorkspace`、`browseWorkspace`、`openWorkspaceFile`、`loadGit`、`loadGitDiff`、`attachWorkspaceFile`、`addAttachment`、`loadAttachment`、`openTerminal`、`terminalInput`、`closeTerminal`。
- 插件/插件内容：`loadPlugins`、`setPluginEnabled`、`setPluginBundleEnabled`、`loadPluginContent`、`loadJobOutput`、`stopJob`、`loadDeliverable`、`openDeliverable`、`openSubagent`、`openWebPanel`。
- 线路/连接：`probeTransports`、`probeP2p`、`testP2pTunnel`、`setP2pTunnel`、`setTailnetEnabled`、`openTailnetLogin`、`selectTransport`、`addTransport`/`addLine`、`removeTransport`、`moveTransport`、`setAutoTransport`、`refreshConnection`。
- 设置：`loadDevices`、`renameDevice`、`revokeDevice`、`setScope`、`setGlassStrength`、`legalDoc`、`openUrl`。

### 7.3 Keystore 凭据库

- `CredentialStore` 使用 Android Keystore 中一个 AES-256-GCM 密钥加密整个多主机 vault，保存到 `SharedPreferences("dsh-credentials")`；文件只含 `iv || ciphertext || tag` 的 base64。
- 启动读取时若认证失败会清空 vault，不暴露半损坏凭据；旧单主机 blob 自动迁移为 `Vault(active, hosts)`。
- `Credentials` 包含 `baseUrl`、`instanceId`、`deviceId`、`credential`、`deviceKey`、`keyId`、`serverTime`、`clockOffsetMs`、`alias`、`lines`、`altUrls`、`tunnelEnabled`、`tailnetEnabled` 等；别名只存本地，不上传宿主。
- **不要卸载应用或在未备份签名密钥时清数据**：Keystore 凭据会丢失，必须重新配对。
- 同 applicationId 的 Debug 与 Release 签名不同，不能互相覆盖；同签名覆盖安装可保留配对。

### 7.4 会话仓库与本地状态

`SessionRepository` 负责：

- 线路探测/自动选路/回退、P2P 隧道启停与健康回退、tsnet 开关与 SOCKS5。
- 会话列表、详情、SSE 订阅、水位去重、缺口修复（`repairing`、`repairFromSeq`、`repairTargetSeq`）、`resyncRequired` 全量重建；35s 心跳看门狗。
- 输入草稿、附件上传收据、发送队列/排队插话、审批/提问、统计、终端、Git、工作区浏览、插件内容与浮窗轮询。
- 会话模式：`agentPresets` 列表/加载/错误/不可用；`ConversationState` 的 `agentPreset`、`blank`、`selectingMode`、`modeError`；`selectSessionMode` 错误映射（`mode-locked`、`mode-not-found`、`modes-unavailable`、`host-busy`）；首条消息发送前保持 `blank=true`，失败恢复草稿与模式，成功/用户消息事件后置 `blank=false`。
- 插件分组：`plugins` 平铺兼容 + `pluginGroups`；`setPluginBundleEnabled(groupId, enabled)` 切换时设置 `pluginTogglingId = "bundle:<trimmed>"`，成功后刷新列表；`setPluginEnabled` 保持单条目行为。
- 连接摘要：`AppState.connection` 由 `connectionSummary(state)` 派生：

| 条件（优先级） | mode | label |
|---|---|---|
| `credentials.tunnelEnabled && p2pLine.active` | `p2p` | `P2P 直连` |
| `tailnetEnabled && tailnet.running && isTailnetUrl(baseUrl)` | `tailnet` | `Tailnet` |
| `isLoopbackUrl(baseUrl)` | `loopback` | `本机转发` |
| `isCloudflareLine(baseUrl, current)` | `cloudflare` | `Cloudflare` |
| `isLanUrl(baseUrl)` | `lan` | `局域网` |
| 其他 | `https` | `公网 HTTPS` |

  - 在线判定：有 session 时看 `session.connected`；否则当前 transport 显式 `reachable=false` 则离线，否则在线；离线返回 `offline/未连接/0 格`。
  - 延迟优先级：p2p 生效时 `p2p.latencyMs → p2pTunnel.healthMs → current.latencyMs`；否则 `current.latencyMs`。
  - 信号：延迟 `<=80 →4`、`<=200 →3`、`<=500 →2`、`>500 →1`、未知在线 `3`；离线 `0`。
  - `refreshConnection()` 带 30s 节流（P2P 活跃时跳过），探测当前 origin 并更新 transports；打开面板/DockSheet 时触发；`onAppResumed`/网络变化也会刷新。

### 7.5 平台能力

- **前台服务 `StreamService`**：打开会话时启动、回空白/关闭时停止；`START_STICKY` 重建后可按 `OpenSessionStore` 恢复会话；通知带审批/提问快捷动作（未导出的 `ApprovalActionReceiver`），锁屏可见性 `PUBLIC`。
- **进程死亡恢复**：`OpenSessionStore` 保存打开会话；重启后恢复并在会话存在时重拉历史。
- **二维码**：`scanPairQr` 通过 `QrScanActivity`（CameraX + ZXing）返回 `dshpair://`；模拟器无相机时可粘贴配对串/深链。
- **深链**：`dshpair://` 由 `FlutterMainActivity` 处理；冷启动缓冲重放；已配对时扫码/深链进入“添加电脑”。
- **文件/交付物**：附件图片在 Kotlin 侧读字节并通过单独流推送；工作区文件由宿主读取生成 receipt；交付物仅写应用 cache 的 `deliverables/` 目录，通过 `FileProvider`（authority `${applicationId}.fileprovider`）单目录共享；路径清洗、限长。
- **实验 Web 面板**：`WebPanelActivity` 只在宿主配置 `webUi.url` 时出现；同源导航、无 JS bridge、拒绝文件选择/下载/权限请求、退出清 cookie/storage/cache；策略校验在 `WebPanelPolicy`。
- **原生 Compose 遗留**：`MainActivity` 只是旧通知转发壳；`ui/` 下 Compose 文件保留但不再是可达业务界面，除非明确计划不要恢复。

---

## 8. Flutter 前端

### 8.1 状态与布局

- `DshBridge.states` 是全局状态流；`DshFlutterApp` 订阅后以 `DshAppState.fromMap` 重建，revision 更旧的事件丢弃；`snapshot()` 处理订阅前状态。
- `DshAppState` 关键字段：`revision`、`credentials`、`myScope`、`devices`、`hosts`、`workspaces`、`sessions`、`archivedSessions`、`search`、`conversation`、`agentPresets(+Loading/Error/Unavailable/selecting)`、`connection`、`plugins`、`pluginGroups`、`transports`、`p2p`、`p2pLine`、`p2pTunnel`、`tailnet`、`pluginsLoading/Error/Unavailable/pluginTogglingId` 等。
- 视觉：`lib/glass.dart` 提供 G1 真玻璃（顶栏/输入栏/弹层）、G2 磨砂卡（会话/工具/用户气泡/设置行）、G3 实心（代码/终端）；`DshBackdrop` 只铺一次静态环境光；`DshGlassPolicy.debugDisable` 让测试/golden 走实心；外观强度存 `UiPrefs.glass_strength`。
- 动效：零依赖 `vector_motion.dart`（勾选/进度弧/重连扫线、`morphnext` 图标形变）与 reduced-motion 回退；启动页使用像素鲸鱼图集（137 帧/5.7s/24fps，2× 完整播放一遍约 2.85s 后进入根页面），空白对话页已不显示鲸鱼。

### 8.2 关键界面

#### ConnectionDock / DockSheet

- `ConnectionDock` 是唯一连接真相面，固定底部 44–56dp，只渲染 `state.connectionLine`（`sentence/word/action/signal/stale`）；缺字段或非法 word 整行保守回退 `未连接/需你处理/查看诊断/0/stale=true`。语义互斥：非“可操作”禁止出现“强/中/弱”，统一“无信号”；stale 追加“离线数据”；信号条 `ExcludeSemantics`，动作按钮独立语义。
- `DockSheet` 为主 Stack 内底部 overlay（≤70% 屏高，内部滚动，不遮挡 Dock）：四层健康（链路/凭据/事件流/审批 + 游标/代次/通道/重连间隔/原因/推送兜底“未配置”）、四动作（探测线路/重新握手/重新配对/查看诊断）、可折叠脱敏诊断与“复制诊断”、设备区（已配对列表/添加电脑）、硬约束说明。展开态是页面内布尔量，不随状态快照重置。
- 左导航壳 `NavShell` 只做主机会话切换与入口，零连接状态字段；主机切换行语义 `主机名，双击切换电脑，切换主机`；高度止于 Dock，宽度 ≤85% 且 ≥280dp。右侧 `RightDrawerShell` 嵌入 `SessionToolsSheet(embedded: true)`，保留环境、插件内容六区与工具，不复制连接摘要。
- `SessionConfigBar` 位于输入区上方，显示工作区 · 模式 · 模型摘要；首条消息后锁定置灰 + 锁图标；点击呼出右抽屉；`agentPresetsUnavailable` 时隐藏模式段。

#### 对话与空白首页

- 空白页：首条消息触发 `createSession(workspaceId, agentPreset)`；会话出现后仅发送一次；失败/超时恢复草稿并保留所选模式/工作区；创建会话前 `+` 附件禁用并提示；可选工作目录与模式选择器（隐藏条件：`agentPresetsUnavailable` 或列表为空）。
- 模式选择：统一 `_ModeSheet`（实时订阅状态流，支持加载/空/不可用/错误重试；不可用预设不可选；“默认”标记）；空白页选择写入 `_blankPresetId`，会话内通过 `selectSessionMode` 调用宿主；已开始或运行中只读并提示“会话已开始，模式不可更改”；非管理员提示“需要管理员设备才能切换会话模式”；错误通过 `modeError` ErrorBanner 展示。
- 输入区：模型 seat（两级模型/推理档位 Sheet、>4 搜索、12s 超时重试）、模式 chip（锁定/切换语义）、附件/发送/停止、运行中“排队/插话”分段、常驻用量摘要（点击展开明细）；消息流含助手文本、工具卡、上下文卡、审批/提问卡、只读子会话提示。
- 会话工具 Sheet：环境（目录/分支/变更）、插件内容六区、文件/终端/变更/统计/实验 Web 面板、插件浮窗入口；打开时负责插件轮询，关闭即停。

#### 插件页

- 若 `pluginGroups` 非空：先渲染网关条目（平铺置顶），再“官方插件”分组、再“自己安装的插件”分组（空则空态提示）。
- `_PluginGroupCard`：默认按 `defaultExpanded` 折叠，头部为可展开按钮（key `plugin-group-toggle:<id>`，语义含 `expanded`）；摘要显示计数/启用/失败；bundle 开关（key `plugin-group-switch:<id>`）仅 `toggleable && !protected` 且管理员可点，确认对话框“关闭/启用插件包？”后调用 `setPluginBundleEnabled`；组件行展开后显示，单条目开关 key `plugin-switch:<id>`，受保护/只读/非管理员锁定。
- 旧宿主（`pluginGroups` 为空）走原平铺 `_PluginCard` 列表，保持兼容。

#### 设置与「这台电脑」

- `SettingsPage` 是单个全屏页（无子页路由）：外观（玻璃强度三档）、版本基线（App 版本/网关契约/宿主能力数）、关于（源码地址来自 `DSH_SOURCE_URL`、AGPL 许可证与第三方声明 `legalDoc`）、删除配对（二次确认）。
- 连接诊断/线路与设备管理不在设置页：统一在 `ConnectionDock` / `DockSheet`；设备列表、添加电脑（重新配对）由 DockSheet 承载。
- `HostPage` 是「这台电脑」全屏页：主机信息卡、工作区列表（点击进入 `WorkspaceScreen`）、插件 `PluginStatusGroups`（需要关注/运行中/已关闭；运行中默认展开、已关闭默认收起；网关/官方/自装行内标签；admin 二次确认开关插件/插件包）。
- 旧的 `SettingsScreen`/`PluginsScreen` 仅保留在代码中供历史测试兼容，App 导航不再触达。

#### 配对、工作区与主机切换

- `PairScreen`：扫码、粘贴配对串、局域网发现主机预填、添加电脑模式（可返回）、显示当前配对状态/错误。
- `WorkspaceScreen`：只读目录浏览、文本文件分页、Git 摘要/分支/工作区计数/最近提交、单文件 diff（未暂存/已暂存切换）；`pickFile` 模式把所选文件交给 `attachWorkspaceFile`。
- `HostSwitcher`：主机列表、当前标记、改名、删除、添加电脑；删除当前主机自动切到最近使用的其他主机，删最后一台回配对页。

### 8.3 Flutter 状态模型注意事项

- 模型 `fromMap` 必须对缺失字段给出安全默认值（旧宿主兼容）：如 `agentPresetsUnavailable` 默认 `false`、`pluginGroups` 默认空、`connection` 默认离线摘要。
- 任何新的状态字段都要同步：`Kotlin AppState` → `BridgeState` 序列化 → `Flutter DshAppState.fromMap` → UI/测试 fixture。
- `showDshSheet`/`showDshDialog` 统一走玻璃弹层；不要在页面重复铺 `DshBackdrop`。
- 语义/无障碍：可交互行用 `Semantics` 合并并带明确 label/button/expanded/checked 状态；文本输入/开关保留原生语义；200% 字体与 320dp 宽度不得溢出。

---

## 9. 扩展开发指南

### 9.1 新增/修改 v1 端点（端到端清单）

1. **契约**：更新 `contract/openapi.yaml`（路径、请求/响应 schema、作用域）、必要时 `events.schema.json`、`PROTOCOL.md`（语义/错误码），在 `contract/fixtures/` 增加/更新黄金样例，并在 `contract/validate.py` 的响应键集合中登记新响应结构（如适用）；运行 `python3 contract/validate.py`。
2. **宿主**：在 `host-plugin/src/` 对应模块实现路由与校验；注册到 `routes.js` 或相应安装函数；所有注册必须通过 `ctx.effect(() => ctx.webServer.register(...))`，确保插件卸载可清理；新增能力名加入 `DEFAULT_CONFIG.features` 与相关测试。
   - 作用域用 `scopeAllows`/明确的 `scopeAllows(auth.device, 'admin')` 校验；方法不匹配 405 + `Allow`；错误用稳定 `code` 和 `sendError`。
   - 响应只返回展示字段，敏感值脱敏/截断；新错误码同步 PROTOCOL。
3. **宿主测试**：使用 `e2ee-vectors` 风格签名辅助（参考 `test/modes.test.js`、`test/plugins.test.js`），至少覆盖成功、权限不足、参数错误、宿主能力缺失、错误码映射；运行 `cd host-plugin && npm test`。
4. **Kotlin 模型与 API**：在 `core:model/Contract.kt` 添加 `@Serializable` DTO；在 `core:net/DshApi.kt` 添加类型化方法（注意路径编码、响应解包与错误映射）；补 `core:net`/`core:model` 单测。
5. **仓库/桥**：在 `AppState`、`SessionRepository` 增状态与操作；在 `DshBridge.kt` 增方法处理与参数校验；在 `BridgeState.kt` 增 Map 序列化字段；补 `app` 单测（`BridgeStateTest` 等）。
6. **Flutter**：在 `models.dart` 增模型与 `fromMap` 默认值；在 `bridge.dart` 增封装方法；在对应 Screen/Widget 展示/交互；兼容旧宿主缺失字段（隐藏或回退）。
7. **Flutter 测试**：更新/新增 widget/model/bridge 测试；若视觉变化更新 golden 并人工检查；运行 `flutter analyze` 与 `flutter test`。
8. **文档**：更新根 `README.md`、`host-plugin/README.md`、`flutter_ui/README.md`、`android/README.md` 与 APK/方案文档中的端点、能力、基线数字（如测试数变化）。注意不含个人信息。

### 9.2 新增会话模式/预设来源

- 宿主 `modes.js` 通过 `ctx.get('agentPresets')` 读取 `list()`/`defaultId`，切换时先 `controller.resolveAgent(sessionId)` 再 `service.select(found.agent, wanted)`；两者都做超时保护。
- 内置预设中文名/描述在 `BUILTIN_PRESETS`；未知名回退宿主 id；broken/诊断文本不跨线，仅标记 `available:false`。
- 客户端只在 `blank && !running` 允许切换；发送首条消息后锁定只读；宿主仍以 `agent-preset/locked` 最终拒绝。
- 如需新增预设：优先读取宿主返回的 `name`/`description`，只在确属内置且宿主缺省时补 `BUILTIN_PRESETS`；不要在客户端硬编码宿主私有配置。

### 9.3 新增插件分组/开关

- 宿主 `plugins.js` 负责从插件管理器 `listPlugins()`/`listBundles()` 构造 `items` 与 `groups`；分组标题/描述使用已本地化文案，不回传包名/路径/诊断。
- `protected` 条目必须同时满足：UI 禁用开关、服务端拒绝关闭（409 `plugin-protected`），不能只做前端隐藏。
- 插件包开关要校验 `groupId` 是本次清单签发的不透明 ID，并拒绝核心 bundle；成功后让缓存失效以反映最新状态。
- 旧宿主兼容路径（无 `groups`）必须保留到宿主最低要求升级，并在测试中覆盖。

### 9.4 新增 Bridge 字段/方法

- **只加展示字段**：不把 `credential`/`deviceKey`/内部路径/宿主模块名带入 `BridgeState`。
- 方法通道参数只接受基本类型/Map/List，Kotlin 侧做空值、范围、权限校验；不要在 Flutter 侧做安全决策。
- 状态更新走 `SessionRepository` 的单一状态流；避免多个入口各自维护副本。异步结果若晚于状态切换，需用 revision/会话 id 校验避免污染新会话。
- 新状态字段在 `BridgeStateTest` 增加序列化断言，并在 Flutter `models_test.dart`/相关屏幕测试增加解析与渲染断言。

### 9.5 UI/视觉改动

- 颜色、间距、圆角、动效令牌统一来自 `lib/theme.dart`；玻璃层用 `DshGlass`/`DshGlassLevel`，不要新造颜色常量。
- 交互行/卡片遵循现有 `Semantics` 合并与 label 约定；点击目标与 320dp/200% 字体布局需在 `layout_test.dart`/`semantics_test.dart` 覆盖。
- 视觉变更后运行：

```sh
cd flutter_ui
flutter test --update-goldens test/golden_test.dart
# 人工检查 test/goldens/*.png，确认布局与预期一致后再提交
```

  `test/flutter_test_config.dart` 会关闭玻璃模糊并固定测试配置；新增 golden 不要绕过它，否则本地与 CI 会漂移。

---

## 10. 测试与质量门禁

### 10.1 本地命令

```sh
# 契约夹具
python3 contract/validate.py

# 宿主插件（Node 内置 test runner）
cd host-plugin && npm ci && npm test      # 151 tests

# 稳定性工具离线夹具
bash tools/test_stability_matrix.sh

# Flutter
cd flutter_ui
flutter analyze                            # 0 issues
flutter test                               # 209 tests + 12 goldens

# Android（需 source tools/env.sh）
cd android
./gradlew :core:model:testDebugUnitTest :core:net:testDebugUnitTest \
  :core:design:testDebugUnitTest :app:testDebugUnitTest :app:lintDebug \
  -PskipDependencyChecks=true --console=plain
```

可选真实宿主集成测试（需要一次性配对票据，结束后自动撤销本次配对设备）：

```sh
cd /path/to/dsh-mobile
URI=$(node tools/pair.mjs new --instance dev4001 --url http://127.0.0.1:3090)
cd android
DSH_PAIR_URI="$URI" ./gradlew :core:net:testDebugUnitTest \
  --tests '*DshApiIntegrationTest*' -PskipDependencyChecks=true
```

### 10.2 测试覆盖说明

- **契约**：`validate.py` 校验 fixtures 对 `openapi.yaml` 的结构与响应键，并转入 `check_compat.py` 校验废弃字段保留周期、`compat_matrix.json` 双向夹具与能力位回退；`agent-presets.json`、`plugins-grouped.json` 为 0.4.0 新增夹具，`connection.json`、`rehandshake.json` 为 0.5.0 新增夹具，`fixtures/compat/` 为 0.5.5 P-03 兼容矩阵夹具。
- **宿主**：151 个测试覆盖配对/设备/作用域/撤销、会话/SSE/缺口回填、工作区/Git/统计/终端、模型、插件内容六区与脱敏、插件分组/受保护/包开关、模式清单/切换权限/错误码、面板本地来源校验、RTC/ingress/Cloudflare 配置、自动生成 `instanceId` 的跨重启持久化与显式配置优先、统一审计（字段白名单/0600/5 MiB 轮转）与各管理操作审计钩子等。
- **Kotlin**：`core:net` 包含跨端 E2EE 向量（读取宿主 `test/vectors/e2ee-vectors.json`）、隧道源改写回归 `TunnelOriginTest`、附件/插件内容契约、真实宿主集成；`app` 包含 `BridgeStateTest`（凭据不跨桥、插件 protected、模式/连接状态）、`StatePushThrottleTest`（≤10Hz、首帧立即、尾部合并、边界不重复推送）、`ConnectionSummaryTest`（模式分类、信号阈值、离线判定）、`UnpairRevokeTest`、`WebPanelPolicyTest` 等。
- **Flutter**：
  - 模型/桥：`models_test.dart`、`bridge_test.dart`
  - 会话/模式：`v4_test.dart`、`session_mode_test.dart`、`session_extras_test.dart`、`session_admin_test.dart`、`conversation_pending_test.dart`、`conversation_repair_test.dart`
  - 插件：`plugins_test.dart`（分组折叠、包开关确认/取消、非管理员、空态、旧宿主平铺）、`plugin_content_test.dart`、`plugin float`
  - 设置/抽屉：`settings_screen_test.dart`、`drawers_test.dart`、`glass_test.dart`
  - 工作区/附件/模型/工具：`workspace_attachment_test.dart`、`model_picker_test.dart`、`tool_types_test.dart`、`markdown_test.dart`、`streaming_markdown_test.dart`
  - 视觉/无障碍/布局：`golden_test.dart`（12 张）、`layout_test.dart`（390×844@2x 与 320×640、200% 字体）、`semantics_test.dart`（TalkBack 合并语义）、`motion_test.dart`、`splash_test.dart`、`startup_test.dart`、`pixel_whale_test.dart`

### 10.3 CI

`.github/workflows/ci.yml` 在 push `main` 与 PR 上触发，并发取消旧运行：

| job | 内容 |
|---|---|
| `contract` | Python 3.12 + `jsonschema`，运行 `python3 contract/validate.py`（含 P-03 废弃字段周期与双向兼容矩阵校验） |
| `host` | Node 24，`npm ci && npm test`（`working-directory: host-plugin`）；检查 `tools/stability_probe.mjs`/`tools/panel.mjs`/工具脚本语法，并运行 `tools/test_stability_matrix.sh` 与 `tools/test_panel_cli.mjs` |
| `flutter` | Flutter 3.50.3，`flutter pub get`、`flutter analyze`、`flutter test` |
| `android` | Temurin 21；使用 runner 预装 SDK，显式安装 platform 35/36、build-tools 36.0.0、platform-tools、NDK `28.2.13676358`、CMake `3.22.1`；`flutter pub get && flutter build apk --config-only` 生成 `flutter_ui/.android`；运行 `:core:model`、`:core:net`、`:core:design`、`:app` 单测与 `:app:lintDebug`，失败时上传测试报告 artifact |

注意：

- CI 不包含 release 签名与发布构建；签名密钥不进仓库。
- Android job 不使用 `android-actions/setup-android`（其 `sdkmanager "tools"` 在 cmdline-tools 16.x 失败），而是使用 runner 预装 SDK 并显式安装包。
- 本地 `tools/env.sh` 与 CI 的镜像环境变量默认值可能不同，但 `pubspec.lock` 已锁定依赖，需保持 `PUB_HOSTED_URL` 与 lock 一致。

### 10.4 手动验收建议

自动化测试不能完全替代设备验收。发布前至少冒烟：

- 空白首页选择模式 → 发送首条消息 → 会话按所选模式创建且只发送一次；会话内模式锁定/错误提示。
- 插件页分组折叠/展开、bundle 开关确认与宿主生效、非管理员/受保护锁定、旧宿主平铺回退。
- ConnectionDock/DockSheet：四层健康、探测线路/重新握手/重新配对/查看诊断四动作、脱敏诊断、设备管理；`phase != connected` 时信号为 0，`peerState=revoked` 短路重试。
- 布局 v1.1：左导航壳零连接字段、右抽屉内容完整、中段横滑与返回键/面板互斥正确；「这台电脑」与单页「设置」入口可达。
- Dock 在 LAN/P2P/Tailnet/Cloudflare/离线间切换时信号格与模式文案正确；离线 0 格。
- 320dp 与 200% 字体无溢出；TalkBack 朗读信号/模式/开关状态。
- 安装升级：同签名覆盖保留配对；Debug/Release 不互相覆盖；卸载前确认已备份必要信息（卸载必丢 Keystore 配对）。

模拟器注意：Android 16 模拟器上 Impeller/GLES 可能黑屏，Manifest 已关闭 Impeller；WSL 无窗口模拟器需要 KVM 权限；软件 TCG 模拟不可靠。具体命令见 `android/README.md` 与 APK 文档。

---

## 11. 构建、签名与发布

### 11.1 Debug 构建与安装

```sh
cd /path/to/dsh-mobile
source tools/env.sh
./tools/build-android.sh :app:assembleDebug
# 真机 arm64 debug：
./tools/build-android.sh :app:assembleDebug -PdshDebugAbi=arm64-v8a

adb install -r android/app/build/outputs/apk/debug/app-debug.apk
adb shell am start -n dev.dsh.mobile/.FlutterMainActivity
```

Debug 默认只打包 `x86_64`；真机需要 `-PdshDebugAbi=arm64-v8a`。`tools/build-android.sh` 自动加 `-PskipDependencyChecks=true`。

### 11.2 Release 构建

```sh
# 1) 准备签名：复制 android/keystore.properties.example 并填值，或设置环境变量
#    DSH_RELEASE_STORE_FILE / DSH_RELEASE_STORE_PASSWORD /
#    DSH_RELEASE_KEY_ALIAS / DSH_RELEASE_KEY_PASSWORD
#    文件权限 0600，且不要提交到仓库。
# 2) 注入源码地址（AGPL §6；不要写默认值到源码/文档）
DEF=$(printf %s 'DSH_SOURCE_URL=https://github.com/your-org/your-repo' | base64 -w0)
./tools/build-android.sh :app:assembleRelease -Pdart-defines="$DEF"
```

- 未配置签名时产出 unsigned APK，仅用于构建冒烟，不能发布。
- 产物：`android/app/build/outputs/apk/release/app-release.apk`（仅 `arm64-v8a`）。
- 构建自动把根目录 `LICENSE`、`THIRD_PARTY_NOTICES.md` 同步到 APK 的 `assets/legal/`，设置→关于可阅读。
- `syncFlutterAssets*` 显式复制 Flutter 产物到 `assets/flutter_assets/`（Flutter 3.50 + AGP 8.7 兼容处理）；缺少会黑屏/空 Dart isolate。
- 固定 `ndkVersion = 28.2.13676358`：否则 release 引擎调试符号不剥离，APK 会从约 62 MB 膨胀到 200+ MB。

### 11.3 发布前核验

```sh
APK=android/app/build/outputs/apk/release/app-release.apk
ls -l "$APK" && sha256sum "$APK"
BT=$(ls -d "$ANDROID_HOME"/build-tools/* | sort -V | tail -1)
"$BT/aapt2" dump badging "$APK" | head -3
"$BT/zipalign" -c -P 16 4 "$APK" && echo ZIPALIGN_OK
"$BT/apksigner" verify --print-certs "$APK"
unzip -l "$APK" | grep -E 'libgojni|libflutter|libapp.so|assets/legal'
```

检查：版本号与 versionCode、仅 `arm64-v8a`、v1+v3 签名、证书 SHA-256 与既有签名一致、`zipalign` 通过、包含 `assets/legal/LICENSE` 与 `THIRD_PARTY_NOTICES.md`、`assets/flutter_assets` 存在。发布记录写入大小、SHA-256、签名证书摘要、构建命令与未验证项（见 APK 开发文档发布记录）。

### 11.4 版本与发布流程

1. 更新 `android/app/build.gradle.kts` 的 `versionCode`（严格递增）与 `versionName`。
2. 更新文档中的版本事实、测试基线与变更说明（README、APK 文档、模块 README、移动端方案记录）。
3. 运行 §10 全部门禁与 release 构建核验。
4. 提交并推送代码；创建附注 tag（如 `v0.4.0`）并推送。
5. 创建 GitHub Release，上传资产命名 `dsh-mobile-<version>-arm64-v8a.apk`，核对 GitHub asset digest 与本地 SHA-256 一致；补充文档发布记录提交。
6. 标签/资产需与代码提交对应；不要再把未验证项写成已通过。

0.5.0 发布物参考：`dsh-mobile-0.5.0-arm64-v8a.apk`，大小 `64,845,038 B`，SHA-256 `e708f8dbf417894c142e5a6c626c49a2d3cc0dfc24af4d86fac4e2d68403ceb8`，签名证书 SHA-256 `9fe8eb77cc85434b61831e329770e92cbd7f73967068bd9d9e192daf63580498`；tag `v0.5.0`，自动化门禁与 release 构建/下载校验通过，未做真机/模拟器手动验收。

0.4.0 发布物参考：`dsh-mobile-0.4.0-arm64-v8a.apk`，大小 `64,861,422 B`，SHA-256 `bd2e1bcf08c457b0814cd33de01d4c44e2f357a762d624869b3b4a807c46ea95`，签名证书 SHA-256 `9fe8eb77cc85434b61831e329770e92cbd7f73967068bd9d9e192daf63580498`；0.4.0 已完成自动化测试与构建，但未做真机/模拟器手动验收。

---

## 12. 安全、隐私与运维红线

### 12.1 密钥与凭据

- 设备凭据、`deviceKey` 只在 Android Keystore 加密的 vault 中；不经 Flutter bridge、不写日志、不放入备份（`allowBackup=false`）。
- 宿主 `devices.json` 只存凭据 SHA-256 哈希和设备密钥（用于验签）；文件权限 `0600`；配对票据 120s 一次性。
- 签名密钥只存仓库外（`android/keystore.properties` 或 `DSH_RELEASE_*` 环境变量），至少离线备份两份；文件权限 `0600`。
- Cloudflare token 只留宿主（`tokenFile` 推荐，避免写入 profile）；不要打印 token，不提交 token/证书/私钥。

### 12.2 网络暴露

- 开发宿主默认监听回环；确认前不要把开发宿主暴露到 LAN/tailnet/公网，不要随意运行 `trycloudflare` 对外发布。
- 生产使用 Cloudflare 命名隧道或显式 LAN/tailnet 入口时，确认 `ingress` 只放行 `{basePath}/*` 与 `/rtc/ws`，面板路由仅本地来源可访问。
- 不修改现有的其他 Cloudflare 隧道或域名；不要禁用 TLS 校验、不要把 remote 改成 IP 直连来绕过网络问题。
- tsnet 不建 VpnService、不接管整机流量；P2P 不使用 MQTT；所有业务请求仍有 E2EE 信封与每请求签名。

### 12.3 数据与界面

- 插件内容 `others` 脱敏与截断；交付物仅会话 present 白名单内路径，拒绝符号链接；后台任务停止校验 owner；终端仅 admin，宿主用户权限运行。
- 实验 Web 面板默认关闭，不注入设备凭据、不放宽 ingress、无 JS bridge、同源导航、退出清会话。
- 文档/UI/夹具/测试中不写个人用户名、个人 GitHub 账号、个人域名、真实 token；源码 URL 用构建期注入，不写默认值。
- Android 13+ 通知权限由 `FlutterMainActivity` 请求；通知不包含敏感凭据。

### 12.4 许可与归属

- 客户端（`android/`、`flutter_ui/`）为 AGPL-3.0-only；根 `LICENSE` 与 `LICENSING.md`、`THIRD_PARTY_NOTICES.md` 为唯一来源，APK 构建自动打入 `assets/legal/`。
- 发布包必须能访问 Corresponding Source（通过 `DSH_SOURCE_URL` 在关于页展示，为空则提示）。
- 修改第三方代码或新增依赖必须同步 `THIRD_PARTY_NOTICES.md` 与 `LICENSING.md`。

---

## 13. 故障排查

| 现象 | 常见原因/处理 |
|---|---|
| 模拟器访问 `10.0.2.2:3090` 返回 403/失败 | 开发宿主只监听 `127.0.0.1` 且校验 Host；改用 `adb reverse tcp:3090 tcp:3090` 并配对 `http://127.0.0.1:3090` |
| 安装报不同签名/无法覆盖 | Debug 与 Release 同 applicationId 不同签名；不要卸载丢配对，使用同签名包或备份后处理 |
| Release APK 体积巨大 | 检查 `ndkVersion` 是否被改；固定 `28.2.13676358` 让 AGP 剥离引擎符号 |
| Flutter 黑屏/空 Dart isolate | 确认 `assets/flutter_assets` 被 `syncFlutterAssets*` 同步、`:flutter` 已构建、`flutter_ui/.android` 存在（`flutter pub get && flutter build apk --config-only`）；检查 Manifest Impeller 开关 |
| Gradle 提示 Flutter 依赖版本不满足 | 需带 `-PskipDependencyChecks=true`（`tools/build-android.sh` 已带）；不要降级 Flutter 或跳过实际构建任务 |
| 插件页仍平铺/没有分组 | 宿主旧版本无 `groups`；检查 `/capabilities` 与 `/plugins` 响应并经宿主插件管理器提供 `listBundles`/分组；客户端保留兼容回退 |
| 模式选择器不显示 | 宿主无 `agentPresets` 服务（`/agent-presets` 返回 `unavailable:true`）或预设列表为空；检查宿主版本与能力声明 |
| 模式切换报“会话已开始，模式不可更改” | 宿主只允许首条消息前切换；确认会话 `blank`，已开始只能新会话；检查是否被其他端占用（`host-busy`） |
| 插件/插件包开关点不动 | 非管理员、条目/包受保护或只读、核心 bundle 或宿主网关自身均锁定；服务端返回 409 `plugin-protected`/`plugin-read-only` |
| P2P 显示已连接但请求失败 | 隧道内 HTTPS 源改写/回退逻辑见 5.7；先看 `/health` 探测与客户端“P2P 隧道不可用，已回退直连”提示 |
| 断线后消息不完整 | 客户端按 35s 心跳看门狗重连并走 `/messages?after=` 缺口回填；`resyncRequired` 时按 baseline 全量重建；检查宿主版本与日志 |
| 宿主 token/凭据问题 | 检查 `devices.json`/`pairing.json` 权限与内容结构；重新配对或撤销设备；不要打印 token |
| GitHub 推送超时但网页/API 可访问 | 本机可能把 `github.com` 钉到不可达 IP；优先建议修正 `/etc/hosts` 到可达地址；应急可在 `/tmp` 起本地 CONNECT 转发到可达 IP 并用 `git -c http.proxy=http://127.0.0.1:<port> push`（保持 TLS 校验，不改 remote 为 IP），用完停止转发 |
| 模拟器无窗口启动失败 | WSL 需要 KVM 权限；按 `android/README.md` 用 `sg kvm` 或确认用户组；软件 TCG 不可靠 |
| 发布记录/测试基线不一致 | 同步更新 README、APK 文档、模块 README 与移动端方案记录；以实际运行命令结果为准 |

---

## 14. 已知限制与后续方向

### 已知限制

- 会话模式只允许在首条消息前切换；开始后宿主锁定，客户端只读显示，不支持中途切换。
- 插件分组依赖宿主插件管理器的 `listBundles`/元数据格式；旧宿主回退平铺列表，部分高级分组/开关不可用。
- 插件内容六区只覆盖已适配投影与脱敏回退，不能替代桌面 Web UI 的任意面板；复杂面板只能通过实验 Web 面板查看（需宿主显式配置 `webUi.url`）。
- WebRTC P2P 的弱网矩阵、ICE restart、DTLS 指纹、背压/长稳尚需生产化；跨网/蜂窝下公网 Cloudflare 偶发超时。
- 未做真机 arm64 全量手动验收（本环境常只有 x86_64 AVD）；发布记录需明确未验证项。
- 已具备统一脱敏管理审计（0.5.5，仅元数据不记内容）；仍无事件日志/重放、无应用内更新、无列表服务端分页/增量滚动、无平板/多语言（P2/P3）。
- 审批 `always` 尚未支持（Host 未声明可持久授权结果）；当前仅 `allowed-once` / `rejected`。
- Debug/Release 共用 applicationId，不能共存；安装/升级需注意签名与 Keystore 配对。
- Android 16 模拟器需关闭 Impeller；WSL 软件模拟不可用。

### 建议的后续路线

- 生产化 P2P（ICE restart、弱网、DTLS 指纹校验、背压与长稳测试）。
- 设备审计日志、应用内更新、`.debug` 独立包名。
- 更多真机/厂商 ROM 验收与发布自动化（release 资产校验、arm64 真机 smoke）。
- 按需增加列表分页/增量、终端流式输出、RTL/平板/国际化。
- 持续保持契约、夹具、宿主/Kotlin/Flutter 测试与文档版本号一致。

---

## 15. 文档索引与维护约定

完整文档地图与当前状态见 [`docs/README.md`](../README.md)；本节只列与 0.5.6 现行实现直接相关的入口。

| 文档 | 内容 |
|---|---|
| [`README.md`](../../README.md) | 项目速览、快速开始、安全底线、目录与测试/发布命令 |
| [`docs/README.md`](../README.md) | 文档地图与唯一事实源约定（目标规格/计划/证据/开发/归档） |
| [`总体规格书 v2.0`](../spec/DeepSeek-Harness-插件与APK总体规格书.md) | 项目唯一总纲（现行 0.5.6 说明 + 迁移目标口径） |
| [`规格增补条文`](../spec/DeepSeek-Harness-规格增补条文.md) | 已引入的目标规格基线 |
| [`P-04 上游架构迁移落地计划书`](../plan/DeepSeek-Harness-上游架构迁移落地计划书.md)、[`立项书`](../plan/DeepSeek-Harness-上游架构迁移立项书.md) | P-04 M0–M6 工作包、门禁、证据与执行队列 |
| [`后续迭代立项书`](../plan/DeepSeek-Harness-后续迭代立项书.md) | W1–W11 与 P-01/P-02/P-03 归口及 0.5.x 前序记录 |
| [`完整开发文档`](DeepSeek-Harness-完整开发文档.md)（本文） | 0.5.6 维护手册：架构、模块、协议、扩展、测试、发布、安全与排障 |
| [`APK 开发文档`](DeepSeek-Harness-APK开发文档.md) | APK 构建矩阵、签名、安装配对、发布验收清单与历次发布记录 |
| [`手机端美化开发文档`](DeepSeek-Harness-手机端美化开发文档.md) | 视觉令牌、玻璃层级、组件与动效验收 |
| [`docs/archive/README.md`](../archive/README.md) | 历史归档索引（0.5.0 布局/连接方案、0.3.0/0.4.0 阶段方案、旧版信息架构、薄 fork 参考等） |
| [`host-plugin/README.md`](../../host-plugin/README.md) | 0.5.6 旧独立宿主插件安装/配置、v1 端点、面板与开发说明 |
| [`android/README.md`](../../android/README.md)、[`flutter_ui/README.md`](../../flutter_ui/README.md) | 客户端各模块开发细节 |
| [`contract/INDEX.md`](../../contract/INDEX.md)、[`contract/PROTOCOL.md`](../../contract/PROTOCOL.md)、[`contract/openapi.yaml`](../../contract/openapi.yaml) | 契约总览、现行 v1 协议规范、接口/事件契约 |
| [`LICENSING.md`](../../LICENSING.md)、[`LICENSE`](../../LICENSE)、[`THIRD_PARTY_NOTICES.md`](../../THIRD_PARTY_NOTICES.md) | 许可证与第三方归属 |

维护约定：

- 代码、测试、契约、夹具、文档在同一提交或紧邻提交中同步更新；版本号与测试基线以实际命令输出为准。
- 文档分层与状态前缀见 [`docs/README.md`](../README.md)；新文档沿用 `DeepSeek-Harness-*.md` 命名，专项方案实施后移入 `docs/archive/` 并登记归档索引，避免过期信息留在活跃阅读路径。
- 提交信息遵循现有风格：`feat(...)`、`fix(...)`、`docs(...)`、`test(...)`、`release(...)`；不改 `applicationId`、签名算法、E2EE 语义、Keystore 边界、权限清单与隐私策略，除非有明确需求与安全评审。
