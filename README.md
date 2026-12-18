# DeepSeek Harness Mobile

DeepSeek Harness 的 Android 客户端与宿主插件。**Flutter 是唯一用户前端**；Kotlin 负责 E2EE、凭据、传输、前台服务与平台能力；Node 插件以 v1 网关身份嵌入 DeepSeek Harness 宿主，也可独立作为插件分发。

> **架构转向公告（2026-12-16）**：已按用户决定“转向上游，引入，立项”引入《[`DeepSeek-Harness-规格增补条文.md`](docs/spec/DeepSeek-Harness-规格增补条文.md)》，并立项 **P-04 上游架构迁移**（[`立项书`](docs/plan/DeepSeek-Harness-上游架构迁移立项书.md)、[`落地计划书`](docs/plan/DeepSeek-Harness-上游架构迁移落地计划书.md)）。**M0 已完成（G0 条件通过），M1–M6 已收口/G1–G5 通过、G6 条件通过（M4/M6 为纯模拟器/本地范围，M5 含明确豁免）**：仓库根已导入上游 `dsh-mobile-plugin@0.5.183` / `403f1717`（上游仓库 `WNLUO/dsh-mobile-plugin`，MIT；远端 main 已到 `0.5.194` / `d0221b5c`，升级需按 M0-01 重锁），`lib/mobile-v1/` 已挂接入口、目标契约与信任栅栏等基线；旧 `host-plugin/`、Android/Flutter 为 `0.5.6` 现行实现与回退路径，迁移完成前仅做阻断性修复。M6 按用户 2026-12-18 决定以纯模拟器范围收口（AVD `zcode_test` Android 15 x86_64 仪器测试 11 例与首页冷启动通过）；真实设备、真实账号、外部通道端到端、灰度数据与物理归档按明确豁免/暂缓登记，不声称通过；2026-12-19 用户批准当前公开仓库源码地址并指示发布后，已构建并核验 `0.5.6 (12)` 发布候选并发布 GitHub Release `v0.5.6`（不改变纯模拟器验收口径）。M6 证据与矩阵见 [`docs/evidence/p04-m6/`](docs/evidence/p04-m6/README.md)。完整文档地图见 [`docs/README.md`](docs/README.md)。

| 项 | 值 |
|---|---|
| 应用 | `dev.dsh.mobile`，`0.5.6 (12)`，minSdk 26 / targetSdk 36 |
| 协议 | v1（`/api/mobile/v1`），契约与夹具在 [`contract/`](contract) |
| 前端 | Flutter 3.50.3（add-to-app，Android only） |
| 基线 | Flutter 262 个测试 / 12 张 golden；P-04 宿主 v1 测试 430 个；旧宿主插件 151 个测试；契约夹具与双向兼容矩阵通过；Kotlin JVM 测试 + lint 通过 |

## 命名约定

- 产品显示名统一为 **DeepSeek Harness**（旧称/内部缩写 `DSH`）。
- 为兼容既有配对、构建与协议，以下内部标识保持 `dsh` / `DSH` 不变：applicationId `dev.dsh.mobile`、深链 `dshpair://`、`DSH_*` 环境变量、v1 路由 `/api/mobile/v1`、Kotlin 包名与仓库目录名。
- 宿主插件只改显示名（“DeepSeek Harness 移动网关”）；包名/Cordis 模块名 `dsh-mobile-gateway`、存储路径 `$DSH_HOME/storages/dsh-mobile-gateway/`、mDNS 服务类型 `_dsh-v2._tcp` 与 DataChannel `dsh` 保持，详见 [`DeepSeek-Harness-插件命名与对齐方案.md`](docs/archive/DeepSeek-Harness-插件命名与对齐方案.md)。
- 文档文件名统一为 `DeepSeek-Harness-*.md`；不再使用旧的 `DSH-*.md` 名称。

## 能力

- **配对与多电脑**：扫码、粘贴、`dshpair://` 深链；Keystore 加密的凭据库可同时保存多台电脑并记住当前电脑。桌面端设置 → “移动网关”提供配对二维码与设备管理面板（改名/作用域/撤销，仅本地/同源访问）。
- **会话**：列表、正文检索、新建（admin）、改名、置顶、归档/恢复、停止；SSE 实时流（断线按水位续传并回填缺口）；消息/上下文/工具卡/审批/提问；加载更早。
- **会话模式**：读取宿主 Agent 预设清单（标准/PTC/极简/创造等）；空白首页与未开始的会话可选模式，首条消息按所选模式创建；会话开始后锁定只读，非管理员只能查看。
- **插件分组**：「这台电脑」页按运行状态分组（需要关注 / 运行中 / 已关闭），网关 / 官方 / 自装作为行内标签；折叠头与开关分离，受保护/只读条目仍锁定；官方与自装插件包支持管理员确认后整体开关；旧宿主无 `groups` 时回退平铺列表。
- **输入区**：模型 seat（两级选择：模型 + 推理档位，可搜索）、图片/手机文件/电脑工作区文件三种附件、运行中的「排队 / 插话」、常驻上下文与 token 用量条。
- **主界面（0.5.0 布局 v1.1）**：两级三极——主场对话页（含只读会话配置条）、固定底部 `ConnectionDock`（连接状态唯一真相面）、左右 overlay 面板与「这台电脑 / 设置」两个全屏页。`ConnectionDock` 只渲染 Kotlin 派生的 `ConnectionLine`（一句话 + 三态 + 动作 + 信号 + stale）；上拉 `DockSheet` 承载四层健康、四动作、脱敏诊断、设备管理。左导航壳纯导航（主机切换行/会话列表/两个入口，零连接字段）；右侧抽屉原样承载环境、插件内容与工具；消息流中段横滑或 AppBar 按钮打开面板，方向跟随 `Directionality`，Dock 全程可见。
- **插件内容与浮窗**：宿主聚合官方六区——交付物、子智能体、共享任务、后台任务、计划与待办——加上未适配插件的“其他插件数据”（脱敏 JSON，按插件来源分组）。空区隐藏、每区计数与 5 行折叠、单区失败可重试；后台任务可增量看输出并两击停止；交付物支持文本/图片内嵌预览。插件内容可在应用内非模态浮窗中拖动、缩放、最小化。
- **矢量动效**：零依赖 CustomPainter 基元（勾选/进度弧/重连扫线）与 `morphnext` 图标形变；遵循 reduced-motion，启动页在系统 splash 退出后完整播放一遍像素鲸鱼（2×，约 2.85s）再进入根页面。
- **子会话导航**：点开子智能体会话并保留父栈；一次性/外部子会话只读，返回先回父会话。
- **工具**：只读工作区文件浏览、Git 摘要/单文件 diff/提交记录、会话统计、管理员专属宿主终端。
- **传输**：LAN 直连、Cloudflare 隧道、内嵌 userspace Tailscale（tsnet）、WebRTC P2P；全程 v1 信封 + 每请求签名 + AES-256-GCM。
- **设置与连接状态**：连接状态收敛到全局 `ConnectionDock` 与 `DockSheet`（探测线路、重新握手、重新配对、查看诊断；设备配对/已配对设备在 DockSheet 内管理）；左导航壳不读取连接摘要。「设置」为单页（外观 / 版本基线 / 关于与许可证 / 删除配对），无子页路由；「这台电脑」承载主机信息、工作区与按状态分组的插件。
- **桥接节流与脱敏审计（0.5.5）**：Bridge 全量状态推送合并到 ≤10Hz（首帧立即、随后只推最新尾部状态，`revision` 单调递增）；宿主把配对签发/领取、设备改名/作用域/撤销、终端打开/输入/关闭与插件/插件包开关统一写入 `$DSH_HOME/storages/dsh-mobile-gateway/audit.jsonl`（0600、5 MiB 轮转、仅脱敏字段），并完成作用域口径复核（修复 viewer 设备可自我改名/撤销的越权，现需 operator 及以上）。
- **契约兼容矩阵（0.5.5）**：`contract/validate.py` 校验 `deprecations.json` 保留周期（至少 1 个完整发布周期）与 `compat_matrix.json` 双向夹具（旧宿主/新客户端能力位回退、旧客户端/新宿主增量字段）；新增 `contract/CHANGELOG.md`，当前无移除字段。
- **启动动画完整播放（0.5.6）**：系统 splash 退出后才开始播放启动页像素鲸鱼，单次跑完 137 帧（2× 速度，约 2.85s）并由 `PixelWhale.onCompleted` 回传完成；`DshFlutterApp` 仅在系统 splash 已退出且动画完成（并已有根状态）后进入主页面，reduced-motion 或图集加载失败时直接放行，另有动画兜底超时。
- **实验 Web 面板**：仅当主人在宿主配置 `webUi.url` 时出现，用原生 WebView 打开完整桌面 Web UI（同源导航、无 JS bridge、退出清会话）。

## 形态与边界

这不是 WebView 套壳：

- `FlutterMainActivity` 是唯一 launcher，并接管 `dshpair://`；原生 Compose 前端已冻结，只保留无 UI 的旧通知转发壳。
- Flutter 渲染列表、对话、Markdown、审批/提问、工作区、设置与终端；Kotlin 通过 `dev.dsh.mobile/bridge` / `dev.dsh.mobile/state` 只传展示字段，设备密钥与配对凭据不跨桥。
- 桌面端浏览器专属的插件面板（如 forge 变更请求、sidechat）没有宿主数据接口，不会原生渲染；要原样查看只能用上面的实验 Web 面板，且没有逐面板深链。

## 架构

> 下图为 `0.5.6` 现行实现（迁移起点）；P-04 目标架构见增补条文与迁移立项书。

```text
Flutter UI (flutter_ui/)
    │  MethodChannel / EventChannel（只传展示字段）
Kotlin core (android/)
    ├─ core:net        E2EE、签名请求、SSE
    ├─ core:model      v1 DTO
    ├─ core:design     Markdown 等共享渲染
    ├─ core:tailnet    内嵌 tsnet（gomobile AAR）
    └─ app             Flutter 宿主、Keystore、扫码、通知、前台服务、原生 Web 面板
    │  v1 HTTPS/SSE + E2EE（LAN / P2P / tsnet / Cloudflare）
Node host plugin (host-plugin/)
    └─ v1 网关：会话、插件内容、工作区、终端、P2P 信令、运行时线路
```

## 目录

| 路径 | 内容 |
|---|---|
| `android/` | Android 工程：Kotlin 协议/网络核心、Flutter 宿主、扫码、前台服务（0.5.6 现行实现） |
| `flutter_ui/` | Flutter 前端：会话、对话、抽屉、插件内容、Markdown、审批/提问、设置、工作区、终端（0.5.6 现行实现） |
| `host-plugin/` | 0.5.6 旧独立宿主插件（`dsh-mobile-gateway`，冻结至 M6 切换完成，保留为回退实现） |
| `lib/`、`test/`、`host.js`、`package.json` 等 | 上游插件 fork 根结构（当前基线 `dsh-mobile-plugin@0.5.183`，P-04 M1 进行中；`lib/mobile-v1/` 为目标网关） |
| `contract/` | 现行 v1 协议/OpenAPI/事件 schema/夹具与 P-04 目标 v1/官方/共享契约 |
| `docs/` | 项目文档入口 [`docs/README.md`](docs/README.md)：目标规格、P-04 计划/迁移/证据、现行 0.5.6 开发手册、历史归档与上游插件文档 |
| `gateway/` | 早期 Go 网关（归档参考，已被 Node 插件取代） |
| `design/`、`tools/` | 品牌源图、构建/配对/开发/校验脚本 |

## 快速开始

### 1. 工具链

```sh
cd /path/to/dsh-mobile
source tools/env.sh
```

需要 Android SDK 36、NDK `28.2.13676358`、JDK 21、Flutter 3.50.3、Node.js 24。首次构建在 `android/local.properties` 写入 `sdk.dir=...`（或设置 `ANDROID_HOME`）；该文件与签名配置都被 git 忽略。

### 2. 启动宿主

按 [`host-plugin/README.md`](host-plugin/README.md) 安装/加载宿主插件，或使用隔离的开发 profile：

```sh
cd /path/to/dsh-mobile
tools/dev.sh start       # 127.0.0.1:3090，手机侧需 adb reverse
tools/dev.sh status
tools/dev.sh smoke
tools/dev.sh restart     # 宿主插件代码改动后必须重启
```

可选配置（加到 `mobile-gateway` 的 `config` 下，改完重启宿主）：

```yaml
pluginContent:
  pluginRecords: true   # 把 plugin:* 持久事件也纳入“其他插件数据”（默认关闭）
webUi:
  url: https://dsh.example.com   # 手机可访问的桌面 Web UI；不配置则隐藏实验入口
```

### 3. 构建并安装 Debug APK

```sh
# 模拟器（x86_64）
./tools/build-android.sh :app:assembleDebug

# 真机（arm64）
./tools/build-android.sh :app:assembleDebug -PdshDebugAbi=arm64-v8a
```

```sh
adb install -r android/app/build/outputs/apk/debug/app-debug.apk
adb shell am start -n dev.dsh.mobile/.FlutterMainActivity
```

`tools/build-android.sh` 会带上 `-PskipDependencyChecks=true`：Flutter 3.50 的 Gradle 插件要求 Gradle 9.3.1 / AGP 9.1.1 / Kotlin 2.4.10，而工程当前是 Gradle 8.13 / AGP 8.7.3 / Kotlin 2.0.21，绕过的是版本门禁而不是实际构建。

> 不要卸载应用：设备凭据在 Android Keystore 中，卸载/清数据会丢失配对。Debug 与 Release 共用 `dev.dsh.mobile` 但签名不同，不能互相覆盖安装。

### 4. 连接宿主

```sh
adb reverse tcp:3090 tcp:3090
node tools/pair.mjs new --instance dev4001 --url http://127.0.0.1:3090
```

把输出的 `dshpair://...` 扫码或粘贴到 App。**不要用 `10.0.2.2:3090`**：开发宿主只监听 `127.0.0.1`，DeepSeek Harness Web 会对非本机 Host 返回 403。LAN 场景需要宿主绑定局域网地址并把访问来源加入 Host 允许列表。

## 测试与门禁

```sh
# Flutter
cd flutter_ui && flutter analyze && flutter test

# 宿主插件（Node 内置 test runner）
cd host-plugin && npm test

# 契约夹具与双向兼容矩阵
cd contract && python3 validate.py

# 稳定性探针（需已配对设备凭据，默认 /tmp/dsh-mobile-pair.json；不打印凭据）
node tools/stability_probe.mjs check
tools/stability_matrix.sh --out /tmp/dsh-stability   # 四场景；wifi/sleep 需 --wifi-cmd/--sleep-cmd，否则 skipped
bash tools/test_stability_matrix.sh                  # 离线伪探针夹具：跳过/通过/失败口径回归
node tools/test_panel_cli.mjs                        # 本地面板 CLI 离线测试（假面板服务）

# 本地 CLI 面板（P-02 阶段 1，调用 /api/mobile-gateway/panel/*，不发设备凭据）
node tools/panel.mjs status
node tools/panel.mjs pair                            # 输出一次性配对串
node tools/panel.mjs devices
node tools/panel.mjs scope dev_<16hex> --scope operator
node tools/panel.mjs revoke dev_<16hex>

# 发布产物自动核验（W10；source URL 必须显式传入或通过 DSH_SOURCE_URL 环境变量）
tools/verify-release.sh --source-url https://github.com/your-org/dsh-mobile \
  --version 0.5.6 --version-code 12 --expect-sha256 <hex>

# Kotlin JVM 测试 + lint
cd android
./gradlew :app:testDebugUnitTest :app:lintDebug -PskipDependencyChecks=true
./gradlew :core:net:testDebugUnitTest -PskipDependencyChecks=true
```

视觉改动后重新生成 golden 并人工检查：

```sh
cd flutter_ui
flutter test --update-goldens test/golden_test.dart
```

`core:net` 的跨端加密向量直接读取 `host-plugin/test/vectors/e2ee-vectors.json`；真实宿主集成测试命令见 `android/README.md`。`.github/workflows/ci.yml` 在 push/PR 上复跑契约、宿主、Flutter 与 Android 单测/lint；release 签名与构建仍只在本机完成。

## 发布

```sh
source tools/env.sh

# 生产签名：android/keystore.properties 或 DSH_RELEASE_* 环境变量
./tools/build-android.sh :app:assembleRelease

# 发布版必须传入源码地址（AGPL §6 的 Corresponding Source）
DEF=$(printf %s 'DSH_SOURCE_URL=https://github.com/your-org/dsh-mobile' | base64 -w0)
./tools/build-android.sh :app:assembleRelease -Pdart-defines="$DEF"

# 产物核验（版本/ABI/签名 v2+v3/zipalign/源码地址/SHA-256）
tools/verify-release.sh --source-url https://github.com/your-org/dsh-mobile \
  --version 0.5.6 --version-code 12

# P-04 发布 manifest 校验（可选；需提供 release-manifest.json；不打印载荷）
node scripts/release-manifest.mjs verify-manifest --file /path/to/release-manifest.json \
  --apk-version 0.5.6
tools/verify-release.sh --source-url https://github.com/your-org/dsh-mobile \
  --version 0.5.6 --version-code 12 --manifest /path/to/release-manifest.json
```

产物：`android/app/build/outputs/apk/release/app-release.apk`（arm64，约 60 MB）。`LICENSE` 与 `THIRD_PARTY_NOTICES.md` 会自动打进 `assets/legal/`，设置 → 关于可阅读。签名、`apksigner`/`zipalign` 核验、ABI/体积检查与装机验收清单见 [`DeepSeek-Harness-APK开发文档.md`](docs/dev/DeepSeek-Harness-APK开发文档.md)。

## 安全底线

- 设备密钥只存在 Android Keystore；配对凭据不跨 Flutter bridge、不写日志。
- 业务载荷每请求签名 + AES-256-GCM；SSE 每帧单独加密。
- 终端、新建会话、切换首回合前模式、插件开关、修改他人设备/作用域需要 admin；作用域口径见 `contract/PROTOCOL.md` §4.1。
- 管理操作（配对签发/领取、设备改名/作用域/撤销、终端打开/输入/关闭、插件开关）写入脱敏审计 `audit.jsonl`（0600，5 MiB 轮转），不记录设备名、终端输入、token 或设备密钥。
- tsnet 是 userspace 节点 + 回环 SOCKS5，不建 VpnService、不接管整机流量；P2P 不使用 MQTT。
- 插件内容只读：交付物仅限本会话 `deliverables/presented` 白名单，拒绝符号链接；后台任务停止前校验 owner；`others` 统一脱敏与限长。
- 实验 Web 面板默认关闭，只能由主人显式配置 URL；不注入设备凭据、不放宽 ingress、不提供 JS bridge。
- 桌面配对/设备管理面板路由位于 `/api/mobile-gateway/panel/*`，不属于手机 v1 入口；仅允许本地/私人网络同源请求，拒绝转发头、代理 cookie 与跨站请求，不返回任何 token 或设备密钥。
- 不要把开发宿主无确认地暴露到公网/Tailnet；临时隧道用完关闭。
- 正式签名密钥只放在仓库外，至少离线备份两份。

## 文档索引

完整分层、各阶段状态与维护约定见 [`docs/README.md`](docs/README.md)。核心入口：

| 分类 | 文档入口 | 内容 |
|---|---|---|
| 总入口 | [`docs/README.md`](docs/README.md) | 文档地图、当前阶段基线、唯一事实源与维护规则 |
| 目标规格 | [`总体规格书 v2.0`](docs/spec/DeepSeek-Harness-插件与APK总体规格书.md)、[`规格增补条文`](docs/spec/DeepSeek-Harness-规格增补条文.md) | 项目唯一总纲（迁移目标与现行实现说明）与已引入的目标规格基线 |
| P-04 计划 | [`上游架构迁移立项书`](docs/plan/DeepSeek-Harness-上游架构迁移立项书.md)、[`上游架构迁移落地计划书`](docs/plan/DeepSeek-Harness-上游架构迁移落地计划书.md) | M0–M6 工作包、退出条件、G0–G8 门禁、证据与执行队列 |
| 迭代治理 | [`后续迭代立项书`](docs/plan/DeepSeek-Harness-后续迭代立项书.md) | W1–W11 与 P-01/P-02/P-03 归口及 0.5.x 前序记录 |
| 现行开发手册 | [`完整开发文档`](docs/dev/DeepSeek-Harness-完整开发文档.md)、[`APK 开发文档`](docs/dev/DeepSeek-Harness-APK开发文档.md)、[`手机端美化开发文档`](docs/dev/DeepSeek-Harness-手机端美化开发文档.md) | 0.5.6 独立插件/v1-only 现行实现与回退基线的维护、构建、发布与视觉规范 |
| 迁移产物/证据 | [`docs/migration/README.md`](docs/migration/README.md)、[`docs/evidence/p04-m0/README.md`](docs/evidence/p04-m0/README.md)、[`docs/evidence/p04-m1/README.md`](docs/evidence/p04-m1/README.md) | 基线/资产清单/ADR/追踪矩阵、M0–M6 分阶段证据与未关闭门禁 |
| 协议契约 | [`contract/INDEX.md`](contract/INDEX.md)、[`contract/PROTOCOL.md`](contract/PROTOCOL.md)、[`contract/openapi.yaml`](contract/openapi.yaml) | 现行 v1 与目标 v1/官方/共享契约、夹具与校验器 |
| 模块文档 | [`host-plugin/README.md`](host-plugin/README.md)、[`android/README.md`](android/README.md)、[`flutter_ui/README.md`](flutter_ui/README.md) | 模块安装、配置、开发与测试细节 |
| 历史归档 | [`docs/archive/README.md`](docs/archive/README.md) | 0.3.0–0.5.6 已实施方案、旧版文档、历史拍板记录与旧参考分支说明 |
| 上游文档 | [`docs/upstream-plugin/README.md`](docs/upstream-plugin/README.md)、[`docs/extension-authoring.md`](docs/extension-authoring.md) | 上游插件项目说明与扩展/线路/远程电脑等上游文档 |
| 许可证 | [`LICENSING.md`](LICENSING.md)、[`LICENSE`](LICENSE)、[`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md) | 客户端 AGPL-3.0-only、上游 MIT 归属与第三方声明 |

## 许可证

客户端（`android/`、`flutter_ui/`）为 **AGPL-3.0-only**，全文见根目录 `LICENSE`；目录级说明见 `LICENSING.md`，第三方声明见 `THIRD_PARTY_NOTICES.md`。`host-plugin/`、`gateway/`、`contract/` 的授权状态见 `LICENSING.md`。
