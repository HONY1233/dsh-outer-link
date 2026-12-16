# DeepSeek Harness Mobile

DeepSeek Harness 的 Android 客户端与宿主插件。**Flutter 是唯一用户前端**；Kotlin 负责 E2EE、凭据、传输、前台服务与平台能力；Node 插件以 v2 网关身份嵌入 DeepSeek Harness 宿主，也可独立作为插件分发。

| 项 | 值 |
|---|---|
| 应用 | `dev.dsh.mobile`，`0.5.4 (10)`，minSdk 26 / targetSdk 36 |
| 协议 | v2（`/api/mobile/v2`），契约与夹具在 [`contract/`](contract/) |
| 前端 | Flutter 3.50.3（add-to-app，Android only） |
| 基线 | Flutter 206 个测试 / 12 张 golden；宿主插件 145 个测试；契约夹具通过；Kotlin JVM 测试 + lint 通过 |

## 命名约定

- 产品显示名统一为 **DeepSeek Harness**（旧称/内部缩写 `DSH`）。
- 为兼容既有配对、构建与协议，以下内部标识保持 `dsh` / `DSH` 不变：applicationId `dev.dsh.mobile`、深链 `dshpair://`、`DSH_*` 环境变量、v2 路由 `/api/mobile/v2`、Kotlin 包名与仓库目录名。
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
- **矢量动效**：零依赖 CustomPainter 基元（勾选/进度弧/重连扫线）与 `morphnext` 图标形变；遵循 reduced-motion，启动页保留像素鲸鱼。
- **子会话导航**：点开子智能体会话并保留父栈；一次性/外部子会话只读，返回先回父会话。
- **工具**：只读工作区文件浏览、Git 摘要/单文件 diff/提交记录、会话统计、管理员专属宿主终端。
- **传输**：LAN 直连、Cloudflare 隧道、内嵌 userspace Tailscale（tsnet）、WebRTC P2P；全程 v2 信封 + 每请求签名 + AES-256-GCM。
- **设置与连接状态**：连接状态收敛到全局 `ConnectionDock` 与 `DockSheet`（探测线路、重新握手、重新配对、查看诊断；设备配对/已配对设备在 DockSheet 内管理）；左导航壳不读取连接摘要。「设置」为单页（外观 / 版本基线 / 关于与许可证 / 删除配对），无子页路由；「这台电脑」承载主机信息、工作区与按状态分组的插件。
- **实验 Web 面板**：仅当主人在宿主配置 `webUi.url` 时出现，用原生 WebView 打开完整桌面 Web UI（同源导航、无 JS bridge、退出清会话）。

## 形态与边界

这不是 WebView 套壳：

- `FlutterMainActivity` 是唯一 launcher，并接管 `dshpair://`；原生 Compose 前端已冻结，只保留无 UI 的旧通知转发壳。
- Flutter 渲染列表、对话、Markdown、审批/提问、工作区、设置与终端；Kotlin 通过 `dev.dsh.mobile/bridge` / `dev.dsh.mobile/state` 只传展示字段，设备密钥与配对凭据不跨桥。
- 桌面端浏览器专属的插件面板（如 forge 变更请求、sidechat）没有宿主数据接口，不会原生渲染；要原样查看只能用上面的实验 Web 面板，且没有逐面板深链。

## 架构

```text
Flutter UI (flutter_ui/)
    │  MethodChannel / EventChannel（只传展示字段）
Kotlin core (android/)
    ├─ core:net        E2EE、签名请求、SSE
    ├─ core:model      v2 DTO
    ├─ core:design     Markdown 等共享渲染
    ├─ core:tailnet    内嵌 tsnet（gomobile AAR）
    └─ app             Flutter 宿主、Keystore、扫码、通知、前台服务、原生 Web 面板
    │  v2 HTTPS/SSE + E2EE（LAN / P2P / tsnet / Cloudflare）
Node host plugin (host-plugin/)
    └─ v2 网关：会话、插件内容、工作区、终端、P2P 信令、运行时线路
```

## 目录

| 路径 | 内容 |
|---|---|
| `android/` | Android 工程：Kotlin 协议/网络核心、Flutter 宿主、扫码、前台服务 |
| `flutter_ui/` | Flutter 前端：会话、对话、抽屉、插件内容、Markdown、审批/提问、设置、工作区、终端 |
| `host-plugin/` | 宿主侧 Node 插件：v2 网关、会话、插件内容、工作区、P2P 信令、线路 |
| `contract/` | v2 协议文档、OpenAPI、事件 schema 与测试夹具 |
| `gateway/` | 早期 Go 网关（归档参考，已被 Node 插件取代） |
| `design/`、`tools/` | 品牌源图、构建/配对/开发脚本 |
| 根目录 `DeepSeek-Harness-*.md` | 总体方案、界面设计、插件开发、APK 开发与发布文档 |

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

# 契约夹具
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
  --version 0.5.4 --version-code 10 --expect-sha256 <hex>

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
  --version 0.5.4 --version-code 10
```

产物：`android/app/build/outputs/apk/release/app-release.apk`（arm64，约 60 MB）。`LICENSE` 与 `THIRD_PARTY_NOTICES.md` 会自动打进 `assets/legal/`，设置 → 关于可阅读。签名、`apksigner`/`zipalign` 核验、ABI/体积检查与装机验收清单见 [`DeepSeek-Harness-APK开发文档.md`](DeepSeek-Harness-APK开发文档.md)。

## 安全底线

- 设备密钥只存在 Android Keystore；配对凭据不跨 Flutter bridge、不写日志。
- 业务载荷每请求签名 + AES-256-GCM；SSE 每帧单独加密。
- 终端、新建会话、修改设备作用域需要 admin，宿主最终拒绝越权请求。
- tsnet 是 userspace 节点 + 回环 SOCKS5，不建 VpnService、不接管整机流量；P2P 不使用 MQTT。
- 插件内容只读：交付物仅限本会话 `deliverables/presented` 白名单，拒绝符号链接；后台任务停止前校验 owner；`others` 统一脱敏与限长。
- 实验 Web 面板默认关闭，只能由主人显式配置 URL；不注入设备凭据、不放宽 ingress、不提供 JS bridge。
- 桌面配对/设备管理面板路由位于 `/api/mobile-gateway/panel/*`，不属于手机 v2 入口；仅允许本地/私人网络同源请求，拒绝转发头、代理 cookie 与跨站请求，不返回任何 token 或设备密钥。
- 不要把开发宿主无确认地暴露到公网/Tailnet；临时隧道用完关闭。
- 正式签名密钥只放在仓库外，至少离线备份两份。

## 文档索引

| 文档 | 内容 |
|---|---|
| [`DeepSeek-Harness-插件与APK总体规格书.md`](DeepSeek-Harness-插件与APK总体规格书.md) | **项目唯一总纲：独立宿主插件、APK、协议、面板、线路与发布口径（2026-12-16）** |
| [`DeepSeek-Harness-总体规格书对齐整理.md`](DeepSeek-Harness-总体规格书对齐整理.md) | 总纲与现状差距矩阵、文档分层与拍板记录 |
| [`DeepSeek-Harness-总纲落地计划书.md`](DeepSeek-Harness-总纲落地计划书.md) | 按总纲拆解的 WBS、M0–M4 里程碑、验收门禁、风险与 0.5.x 迭代队列 |
| [`DeepSeek-Harness-后续迭代立项书.md`](DeepSeek-Harness-后续迭代立项书.md) | 原 0.6 轨道并入 `0.5.x`（W1–W11）与 P-01/P-02/P-03 正式立项 |
| [`DeepSeek-Harness-界面布局重构方案-v1.1.md`](DeepSeek-Harness-界面布局重构方案-v1.1.md) | **0.5.0 界面布局唯一入口：两级三极、ConnectionDock/DockSheet、左右面板、手势与验收清单** |
| [`DeepSeek-Harness-0.5.0连接稳定性与工程硬化方案.md`](DeepSeek-Harness-0.5.0连接稳定性与工程硬化方案.md) | **0.5.0 连接方案（v1.4 整合）：连接四层模型、状态机、幂等/并发/升级与工程硬化** |
| [`DeepSeek-Harness-完整开发文档.md`](DeepSeek-Harness-完整开发文档.md) | **完整开发手册：架构、模块、协议、扩展、测试、发布、安全与排障** |
| [`host-plugin/README.md`](host-plugin/README.md) | 宿主插件安装/配置、v2 契约端点与桌面配对面板 |
| [`DeepSeek-Harness-手机端美化开发文档.md`](DeepSeek-Harness-手机端美化开发文档.md) | 手机端视觉总文档：令牌、玻璃、组件、动效与验收 |
| [`docs/archive/README.md`](docs/archive/README.md) | 历史归档索引（0.3.0/0.4.0 阶段方案、旧版信息架构、薄 fork 方案、旧版开发方案等 12 份） |
| [`android/README.md`](android/README.md) | Kotlin 模块、Flutter 宿主、配对、运行细节 |
| [`flutter_ui/README.md`](flutter_ui/README.md) | Flutter 结构、状态导航、会话工具/浮窗、视觉与测试 |
| [`contract/PROTOCOL.md`](contract/PROTOCOL.md) | v2 协议、端点和能力协商 |
| [`contract/openapi.yaml`](contract/openapi.yaml) | 机器可读契约 |
| [`LICENSING.md`](LICENSING.md) | 许可证说明 |

## 许可证

客户端（`android/`、`flutter_ui/`）为 **AGPL-3.0-only**，全文见根目录 `LICENSE`；目录级说明见 `LICENSING.md`，第三方声明见 `THIRD_PARTY_NOTICES.md`。`host-plugin/`、`gateway/`、`contract/` 的授权状态见 `LICENSING.md`。
