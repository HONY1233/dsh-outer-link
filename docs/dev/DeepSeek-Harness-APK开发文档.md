# DeepSeek Harness APK 开发文档

> **文档层级**：现行 `0.5.6` APK 开发/发布手册（迁移起点/回退基线）；目标架构与 P-04 计划以 `docs/spec`、`docs/plan` 为准，文档地图见 [`docs/README.md`](../README.md)。

本文面向构建、调试、发布和验收 DeepSeek Harness Android APK 的开发者。它只描述 **APK 侧**；宿主插件、协议和传输细节见文末文档索引。

> **架构转向（2026-12-16）**：用户决定“转向上游，引入，立项”，已引入 [`DeepSeek-Harness-规格增补条文.md`](../spec/DeepSeek-Harness-规格增补条文.md) 并立项 **P-04 上游架构迁移**（[`DeepSeek-Harness-上游架构迁移立项书.md`](../plan/DeepSeek-Harness-上游架构迁移立项书.md)）。本文描述 `0.5.6` 现行远程客户端实现（迁移起点/回退实现）；目标中的本地 Host edition、Node 引擎/闭包、官方认证与发布列车会改变 APK 形态与构建门禁，具体以总纲 v2.0、增补条文与 P-04 M0–M6 为准。

## 1. 形态与边界

DeepSeek Harness APK 是 **Flutter 原生客户端**，不是 WebView 套壳：

- Flutter 是唯一用户前端：`FlutterMainActivity` 是唯一 launcher，并接管 `dshpair://` 深链。
- Kotlin 负责协议、E2EE、设备凭据、P2P/tsnet、前台服务、扫码、通知和平台能力。
- Node 插件是宿主侧 v1 网关；APK 不打包 DeepSeek Harness 的 Web 页面，也不依赖系统浏览器完成日常使用。
- 无 iOS 客户端；iPhone/iPad 走宿主提供的 Web App，不在本 APK 范围内。

这意味着 APK 的验收重点是 **Flutter 界面 + Kotlin 桥 + 宿主 v1 链路**，而不是 WebView 兼容性。唯一的 WebView 是会话工具 Sheet 底部、宿主显式配置 `webUi.url` 后才出现的实验入口（见 §7），用于显示任意浏览器插件面板。

### 当前版本事实

| 项 | 值 |
|---|---|
| applicationId | `dev.dsh.mobile` |
| versionName / versionCode | `0.5.6` / `12` |
| minSdk / targetSdk / compileSdk | 26 / 36 / 36 |
| NDK | `28.2.13676358`（固定，见 §5） |
| Flutter | 3.50.3 stable |
| Gradle / AGP / Kotlin | 8.13 / 8.7.3 / 2.0.21 |
| JDK | 环境使用 21；Kotlin/Java 目标字节码为 17 |
| 发布 ABI | `arm64-v8a` |
| Debug 默认 ABI | `x86_64`（模拟器）；真机用 `-PdshDebugAbi=arm64-v8a` |

当前工作区实测体积：Debug 约 125 MB（x86_64）；Release 0.5.6 发布候选为 133,435,457 B（约 127.3 MiB，arm64，含本地引擎资产，2026-12-19 构建并发布核验通过），0.5.5 为 64,845,038 B（本地构建已核验），0.5.4 为 64,845,038 B（本地构建已核验），0.5.3 为 64,845,038 B（本地构建已核验），0.5.2 为 64,845,038 B（本地构建已核验），0.5.0 为 64,845,038 B（已发布），0.4.0 为 64,861,422 B，0.3.1 为 64,845,038 B。体积会随 Flutter 引擎、tsnet AAR 和依赖变化，发布记录应写实际值。

## 2. APK 分层

| 层 | 内容 |
|---|---|
| Flutter UI | `flutter_ui/`：主场对话（含空白首页/配置条）、Markdown、审批/提问、工作区、全屏「这台电脑」「设置」、终端、底部 `ConnectionDock`/`DockSheet`、左右 overlay 面板、插件状态分组与浮窗 |
| Bridge | `dev.dsh.mobile/bridge` 方法通道；`dev.dsh.mobile/state` 事件通道，状态整体替换并带 revision |
| Kotlin 协议层 | `core:net`：E2EE 信封、签名请求、SSE；`core:model`：DTO |
| 平台能力 | Keystore 凭据、扫码 CameraX + ZXing、前台服务/通知、P2P WebRTC、tsnet |
| 传输 | 直连 LAN、Cloudflare、P2P（Node/werift + TURN）、内嵌 tsnet 回环 SOCKS5 |
| 宿主 | `host-plugin/` Node 插件：v1 网关、会话、工作区、P2P 信令 |

APK 内的关键大件：Flutter 引擎（`libflutter.so`）、AOT 代码（`libapp.so`）、tsnet（`libgojni.so`）、WebRTC（`libjingle_peerconnection_so.so`）、CameraX/ZXing，以及 `assets/flutter_assets` 和 `assets/legal`。

### 品牌资源与启动画面

- 源图：`design/branding/app-icon-source.png`；生成脚本 `tools/generate_branding.mjs`（`tools` 下私有 npm 包依赖 `sharp`）。
- 桌面图标：蓝紫渐变底 + 白色鲸鱼，**不含 deepseek 小字**。API 26+ 用 adaptive icon（`mipmap-anydpi-v26/ic_launcher.xml`，透明鲸鱼前景 + `drawable/ic_launcher_background.xml` 渐变），低版本用 `mipmap-*dpi/ic_launcher.png` / `ic_launcher_round.png`；Manifest 已声明 `android:icon` 与 `android:roundIcon`。
- 启动画面：API ≤ 30 由 `launch_background.xml` 显示整张卡片背景；API 31+ 系统启动画面只能显示图标。进入 Flutter 后统一由 `SplashScreen`（`lib/splash.dart`）显示启动动画：与桌面端同源的像素鲸鱼图集完整播放一遍（2× 速度、主题蓝，约 2.85s），下方为 `DeepSeek Harness / 移动控制台` wordmark、连接 spinner 与“正在连接电脑…”。原静态卡片 `assets/branding/splash_card.webp` 与 `drawable-*dpi/splash_card.png` 保留，当前不参与 Flutter 启动页显示。
- Android 12+ 的系统启动画面会在首帧之后继续覆盖 Flutter 视图一段时间。`FlutterMainActivity` 用 `SplashScreen.setOnExitAnimationListener` 在系统 splash 真正退出时通过 bridge 发送 `systemSplashGone`，Flutter 收到后才开始播放启动页鲸鱼，并等待 `PixelWhale.onCompleted`——完整播完 137 帧（2×，约 2.85s）后，结合已到达的根状态才进入主页面；`disableAnimations` 或图集加载失败时立即放行，8 秒动画兜底防止卡住。平台不回传 `systemSplashGone` 时 5 秒兜底。API ≤ 30 由 `onWindowFocusChanged` 发送同一事件。启动页卸载时鲸鱼 ticker 自动释放。
- 重新生成：`cd tools && npm run branding`。生成后确认 `aapt2 dump badging` 的 `application-icon-*` 指向 adaptive icon，并重新跑一次冷启动验收。

### 前端导航事实

- 根导航是状态驱动：splash → 配对 → 空白对话页 ↔ 对话；对话不是 Navigator route，会话列表不再是首页。
- 根布局遵循 0.5.0 布局 v1.1（`DeepSeek-Harness-界面布局重构方案-v1.1.md`）：`ConversationScreen` 是唯一根 Scaffold，`Column(Expanded(Stack(主内容 + 左/右 overlay 面板 + DockSheet + 浮窗)), ConnectionDock)`；Dock 底行全程可见，任何 overlay 高度止于 Dock 上沿。
- `ConnectionDock` 只渲染 Kotlin 派生 `ConnectionLine`（一句话/三态/动作/信号/stale）；上拉 `DockSheet` 承载四层健康、四动作（探测线路/重新握手/重新配对/查看诊断）、脱敏诊断、设备区。「这台电脑」「设置」是全屏 pushed 页面（无子页路由）；工作区/终端/Git 保留返回箭头。
- 左导航壳 `NavShell` 纯导航（主机切换行/会话列表/两台入口，零连接字段）；右抽屉壳原样承载原会话工具内容（环境、插件内容六区、文件/终端/变更/统计/Web 面板）；消息流中段横滑或 AppBar 按钮打开面板，方向跟随 `Directionality`，代码块/宽表格局部横滚优先并在边界交接。
- 顶栏根会话为 `☰ / 标题 / 上下文 / ⋮`，子会话保留返回箭头；`⋮` 包含重命名、会话工具、插件浮窗、停止生成、结束会话；空白页保留悬浮 `☰`、品牌与两行输入卡。
- 系统返回键：左右面板、DockSheet、浮窗先关闭；根会话与空白页再回空白页/桌面，子会话回父会话。实现见 `conversation_screen.dart`、`connection_dock.dart`、`layout_shell.dart`、`session_tools_sheet.dart` 与 `plugin_float.dart`。
- 深链 `target=dock/connection/stability` 映射为打开会话并展开 DockSheet；面板展开态不进入深链。
- 信息架构与验收以 [`DeepSeek-Harness-界面布局重构方案-v1.1.md`](../archive/DeepSeek-Harness-界面布局重构方案-v1.1.md) 为准；v3/v4 方案为历史对照。

## 3. 环境要求

### 必需

- Linux/WSL（当前开发环境）或可用的 Android 构建机。
- Android SDK 36、Build Tools 36.0.0、NDK `28.2.13676358`。
- JDK 17 及以上；仓库的 `tools/env.sh` 使用 JDK 21。
- Flutter 3.50.3 stable（`flutter --version`）。
- Node.js 24（宿主插件与配对脚本）。
- `android/local.properties` 指向 SDK，或设置 `ANDROID_HOME`。

```sh
cd /path/to/dsh-mobile
source tools/env.sh
```

`tools/env.sh` 还会设置 Flutter/Go 镜像和 PATH；换机器时优先改这个文件，而不是散落导出变量。

### 不需要

- 构建 APK 不需要 Rust：tsnet 以预编译 AAR 形式放在 `android/local-maven/`。
- 不需要重新生成 gomobile AAR；只有修改 `android/tailnet-go/` 时才需要 Go/gomobile，见该目录 README。
- 不需要 Docker、Kubernetes 或 MQTT broker。

### 版本门禁

Flutter 3.50 的 Gradle 插件要求 Gradle 9.3 / AGP 9.1；当前宿主仍是 Gradle 8.13 / AGP 8.7.3。`tools/build-android.sh` 会自动追加：

```text
-PskipDependencyChecks=true
```

直接调用 `./gradlew` 时必须自己加，否则会在版本检查阶段失败。升级 AGP/Gradle 后应移除这个绕过，而不是长期保留。

## 4. 构建矩阵

| 目标 | 命令 | 产物 | ABI |
|---|---|---|---|
| 模拟器 Debug | `./tools/build-android.sh :app:assembleDebug` | `android/app/build/outputs/apk/debug/app-debug.apk` | x86_64 |
| 真机 Debug | `./tools/build-android.sh :app:assembleDebug -PdshDebugAbi=arm64-v8a` | 同上 | arm64-v8a |
| Release | `./tools/build-android.sh :app:assembleRelease` | `android/app/build/outputs/apk/release/app-release.apk` | arm64-v8a |
| 未签名 Release 冒烟 | 不配置签名直接 `assembleRelease` | `app-release-unsigned.apk` | arm64-v8a |

Debug 与 Release **共用同一个 applicationId**，但签名不同，因此不能互相覆盖安装。详见 §7。

### Release 构建

```sh
cd /path/to/dsh-mobile
source tools/env.sh

# 必须：传入“关于”页源码地址（AGPL §6）
DEF=$(printf %s 'DSH_SOURCE_URL=https://github.com/your-org/dsh-mobile' | base64 -w0)
./tools/build-android.sh :app:assembleRelease -Pdart-defines="$DEF"
```

构建会自动：

- 把 `android/LICENSE` 与根目录 `THIRD_PARTY_NOTICES.md` 拷到 `assets/legal/`；
- 读取 `BuildConfig` 的 versionName/versionCode，设置页“关于”显示；
- 使用 `android/keystore.properties` 或 `DSH_RELEASE_*` 环境变量签名；
- 生成 v1 + v3 APK 签名（minSdk 26，v1 已足够安装，v3 为未来密钥轮换留元数据）。

### 为什么固定 ndkVersion

`android/app/build.gradle.kts` 固定 `ndkVersion = 28.2.13676358`。否则 AGP 不会剥离 Flutter release 引擎的调试符号，`libflutter.so` 会从约 11 MB 膨胀到 162 MB，APK 从约 60 MB 涨到 228 MB。不要为了“用本机 NDK”随意删除这一行。

### Flutter 资产同步

Flutter 3.50 插件没有把生成的 assets 注册进 AGP 8.7 的 variant，`app/build.gradle.kts` 里的 `syncFlutterAssets*` 会显式拷贝并挂到 lint 依赖上。缺少它时可能出现 Flutter 黑屏、`assets/flutter_assets/...` 不存在或 Dart isolate 为空。升级 AGP 后可评估删除。

## 5. 签名与密钥

生产签名只放在仓库外：

```sh
cp android/keystore.properties.example android/keystore.properties
# 编辑 storeFile/storePassword/keyAlias/keyPassword
```

或使用环境变量：

```sh
export DSH_RELEASE_STORE_FILE=/absolute/path/to/dsh-release.p12
export DSH_RELEASE_STORE_PASSWORD=...
export DSH_RELEASE_KEY_ALIAS=dsh
export DSH_RELEASE_KEY_PASSWORD=...
```

当前生产材料为 PKCS12、RSA 4096、别名 `dsh`、v1+v3 签名。JKS 也可用，但不要转换现有正式密钥后重新发布，否则已安装设备无法升级。

### 红线

- `keystore.properties`、`*.p12`、`*.jks`、`*.keystore` 已在 `.gitignore` 中；永远不要提交。
- 密钥和密码至少离线备份两份；丢失后无法给已安装设备发更新。
- 不要把正式签名密钥放进 CI 日志、构建缓存或聊天记录。
- Debug 签名不能替代正式签名验收；未签名 Release 只能做冒烟。

### 发布产物核验

```sh
cd /path/to/dsh-mobile/android/app/build/outputs/apk/release

BT=$ANDROID_HOME/build-tools/36.0.0
$BT/apksigner verify --verbose --print-certs app-release.apk
$BT/zipalign -c -v 4 app-release.apk
$BT/aapt2 dump badging app-release.apk | head -5
sha256sum app-release.apk > app-release.apk.sha256

# 确认只有 arm64，且法律文本在包内
unzip -l app-release.apk | grep -E 'lib/(arm64-v8a|armeabi-v7a|x86|x86_64)/' | awk '{print $4}' | cut -d/ -f2 | sort -u
unzip -l app-release.apk | grep 'assets/legal/'
```

发布记录至少包含：versionName/versionCode、文件大小、SHA-256、签名证书摘要、ABI、是否含 tsnet/WebRTC 原生库、构建命令、验证设备与未验证项。

## 6. 安装、升级与配对

### 安装

```sh
adb install -r android/app/build/outputs/apk/debug/app-debug.apk
adb shell am start -n dev.dsh.mobile/.FlutterMainActivity
```

- 升级同一签名、同一 applicationId 的包时用 `install -r`，**不要卸载**。
- 卸载或清除应用数据会删除 Android Keystore 中的设备凭据，配对的电脑需要重新配对。
- Debug 与 Release 签名不同：先装 Debug 再装 Release 会报签名不一致；反之亦然。需要切换时只能卸载，代价是丢凭据。当前版本没有 `.debug` 独立包名，不能并存。
- 模拟器通常装 Debug（x86_64）；真机 Debug 需要 arm64 构建；Release 只含 arm64。

### 配对

1. 启动宿主插件，确认 v1 网关可用。
2. 生成一次性配对串（120 秒有效）：

```sh
cd /path/to/dsh-mobile
node tools/pair.mjs new --instance dev4001 --url http://127.0.0.1:3090
```

3. 在 App 扫码、粘贴配对串，或直接打开 `dshpair://...`。
4. 给电脑命名；配对成功后进入会话列表。

### 网络路径

- **USB / 模拟器**：`adb reverse tcp:3090 tcp:3090`，配对串地址用 `http://127.0.0.1:3090`。
- **不要用 `10.0.2.2:3090`**：开发宿主只监听 `127.0.0.1`，DeepSeek Harness Web 会对非本机 Host 返回 403，App 只能显示“请求失败”。
- **LAN**：宿主绑定 `0.0.0.0`，把手机访问地址加入 DeepSeek Harness 的 Host 允许列表，并确认防火墙放行。
- **P2P**：Node/werift + TURN；配对串里包含信令/中继信息时自动启用。
- **tsnet**：仅当宿主地址落在 `100.64.0.0/10` / `fd7a:115c:a1e0::/48` 时走内嵌 SOCKS5；MagicDNS 名称暂不支持。
- **Cloudflare**：宿主插件下发运行时线路；手机只读显示，不能改名/删除。

不要把开发宿主无确认地暴露到公网、Tailnet 或局域网；需要远程验收时使用临时隧道并在结束后关闭。

## 7. 安全边界

| 控制项 | DeepSeek Harness APK 的行为 |
|---|---|
| 传输 | 允许 HTTP/HTTPS（开发宿主常为回环 HTTP）；业务载荷由协议信封保护，TLS 可用时优先。 |
| E2EE | 每请求签名 + AES-256-GCM 信封；SSE 每帧单独加密。 |
| 设备身份 | 设备密钥保存在 Android Keystore；配对记录用 AES-256-GCM 加密后存 SharedPreferences。 |
| Bridge | 只向 Flutter 暴露展示字段；不暴露 `credential`/`deviceKey`，不提供任意 Android API。 |
| 深链 | 只接受 `dshpair://`；扫码只识别该前缀，其他二维码继续扫描。 |
| 权限 | 相机按需申请；通知权限由 `FlutterMainActivity` 请求；前台服务使用 `dataSync` 类型。 |
| 高危操作 | 新建会话、终端、设备作用域修改需要 admin；宿主持有最终拒绝权。 |
| P2P | WebRTC DataChannel + 可选 TURN 中继；不使用 MQTT，不建整机 VPN。 |
| tsnet | userspace 节点 + 回环 SOCKS5，不创建 VpnService，不接管整机流量。 |
| 凭据 | 不跨 Flutter bridge，不写日志，不随 APK 或仓库分发。 |
| 交付物 | 仅本会话 `deliverables/presented` 白名单；写入应用缓存 `deliverables/`，经 `FileProvider`（authority `${applicationId}.fileprovider`，只导出该目录）以读权限交给系统应用。 |
| Web 面板 | 默认隐藏；仅 `capabilities.webUi.url` 非空时可用。原生 WebView 只允许同源导航，无 `addJavascriptInterface`，拒绝文件选择/下载/摄像头麦克风权限，退出时清 cookie/storage/cache；不把设备凭据或 Keystore 交给页面，不放宽 ingress。 |
| 依赖 | 客户端 AGPL-3.0-only；第三方声明随包进 `assets/legal/`。 |

## 8. 测试与质量门禁

### Flutter

```sh
cd flutter_ui
flutter analyze
flutter test
```

当前基线：**209 个测试全部通过**；golden 共 12 张：`pair`、`chat_blank`、`chat_left_drawer_sessions`、`plugins`、`conversation`、`conversation_left_drawer`、`chat_session_tools`、`conversation_plugin_content`、`chat_plugin_float`、`pixel_whale`、`splash`、`settings`。布局测试覆盖 390×844 @2x 和 320×640，包括空白对话页、左抽屉会话列表、会话工具 Sheet、插件浮窗、模型选择、审批/提问、统计与终端。新增覆盖：空白页首条消息创建会话并发送/失败恢复草稿/附件禁用、左抽屉工作区与已归档 Tab、搜索与归档、会话工具 Sheet、插件浮窗拖动/缩放/最小化/关闭、矢量动效与 reduced-motion 回退、morphnext 图标形变、输入区模型 seat 与两级选择器、排队/插话、插件命名保护态与来源分组、断线缺口修复条、Web 面板入口 gating、TalkBack 合并语义；0.4.0 增加会话模式（空白页选择/未开始切换/锁定/非管理员/不可用隐藏/错误条）、插件分组折叠与插件包开关、设置入口与连接子页、左抽屉信号与连接模式；0.5.0 增加 `layout_refactor_test.dart`（Dock/DockSheet/NavShell/SessionConfigBar/PluginStatusGroups/HostPage/SettingsPage、G1–G12 手势、RTL、320dp@200%、语义互斥）；0.5.6 增加 `startup_test.dart`（系统 splash 退出后完整播放一遍鲸鱼且不提前进入）与 `splash_test.dart`（完整播放完成回调、平台 splash 门控、reduced-motion 立即完成）。

视觉改动后重新生成基准图，并人工检查：

```sh
flutter test --update-goldens test/golden_test.dart
```

### Android

```sh
cd android
./gradlew :app:testDebugUnitTest :app:lintDebug -PskipDependencyChecks=true
./gradlew :core:net:testDebugUnitTest -PskipDependencyChecks=true
```

`core:net` 的 `E2eeVectorTest` 直接读 `host-plugin/test/vectors/e2ee-vectors.json`，保证 Kotlin 与 Node 的加密实现逐字节一致。`PluginContentContractTest` 覆盖六区/jobs 输出/停止/交付物/计划的 wire 形状，`PluginContentBridgeTest` 覆盖桥接字段，`WebPanelPolicyTest` 覆盖 Web 面板的地址与同源规则。

真实宿主集成测试：

```sh
cd /path/to/dsh-mobile
URI=$(node tools/pair.mjs new --instance dev4001 --url http://127.0.0.1:3090)
cd android
DSH_PAIR_URI="$URI" ./gradlew :core:net:testDebugUnitTest \
  --tests '*DshApiIntegrationTest*' -PskipDependencyChecks=true
```

### 宿主插件

```sh
cd host-plugin
npm test
```

### 设备端（可选）

```sh
# 二维码解码
./gradlew :app:connectedDebugAndroidTest \
  -Pandroid.testInstrumentationRunnerArguments.class=dev.dsh.mobile.QrDecodeTest \
  -PskipDependencyChecks=true

# 局域网发现
./gradlew :app:connectedDebugAndroidTest \
  -Pandroid.testInstrumentationRunnerArguments.class=dev.dsh.mobile.LanDiscoveryTest \
  -PskipDependencyChecks=true
```

### 当前缺口

`.github/workflows/ci.yml` 在 push/PR 上跑契约夹具、宿主 `npm test`、`flutter analyze`/`flutter test`、Android 单测与 lint（Flutter 3.50.3 + JDK 21 + `-PskipDependencyChecks=true`）。release 构建与签名仍只能在本机完成（`DSH_RELEASE_*` 或 `android/keystore.properties`），CI 不接触正式签名材料。

## 9. 发布验收清单

### 构建与包体

- [ ] `flutter analyze` 无问题，`flutter test` 全绿
- [ ] `:app:testDebugUnitTest`、`:app:lintDebug`、`core:net`、`core:model` 单测通过（`-PskipDependencyChecks=true`）
- [ ] `host-plugin` 的 `npm test` 通过
- [ ] versionName/versionCode 已递增
- [ ] Release 使用正式签名，未使用 debug/unsigned 包代替验收
- [ ] `apksigner verify` 显示 v2/v3，证书摘要与上一版一致
- [ ] `zipalign -c -v 4` 通过
- [ ] SHA-256 已生成并记录
- [ ] 只含 `arm64-v8a`（Release）
- [ ] `assets/legal/LICENSE` 与 `THIRD_PARTY_NOTICES.md` 存在
- [ ] 桌面图标为蓝底白鲸、无 deepseek 小字；`aapt2 dump badging` 的 `application-icon-*` 指向 adaptive icon
- [ ] 包内含 `assets/flutter_assets/assets/branding/pixel_whale_atlas.webp`；`splash_card.webp` / `res/drawable-*dpi/splash_card.png` 保留但 Flutter 启动页不再引用
- [ ] “设置 → 关于”显示正确版本与源码地址

### 装机与升级

- [ ] 同一签名覆盖安装成功，配对和会话保留
- [ ] 冷启动：API 31+ 系统图标 splash → Flutter 像素鲸鱼启动页（系统 splash 退出后才开始，2× 完整播放一遍约 2.85s，播完且状态就绪）→ 正确根页面
- [ ] 冷启动进入正确根页面（列表或上次会话）
- [ ] 未配对时进入配对页；`dshpair://` 冷启动可用
- [ ] 通知权限流程正常

### 核心界面

- [ ] 固定底部 `ConnectionDock`：连接一句话/三态/信号条/动作；所有面板与 DockSheet 下仍可见；`DockSheet` 四层健康/四动作/脱敏诊断/设备区/复制，≤70% 屏高
- [ ] 左导航壳：主机切换行（无信号/延迟/模式字段）、会话列表（搜索/刷新/长按重命名/置顶/归档/已归档分区）、这台电脑/设置入口；宽度 ≤85% 且 ≥280dp，高度止于 Dock
- [ ] 右抽屉：环境（目录/分支/变更/会话模式/模型）、插件内容六区、文件/终端/变更/统计/Web 面板；不含连接摘要
- [ ] 消息流中段左右横滑与 AppBar 按钮等价；RTL 镜像；边缘 24dp 不呼出；代码块局部横滚优先、边界交接；同时只一侧；DockSheet 展开时禁用横滑
- [ ] 输入区上方配置条只读摘要；点击打开右抽屉；锁定态置灰+锁图标；无预设能力位时隐藏模式段
- [ ] 「这台电脑」页：主机信息/工作区/插件按状态分组（需要关注/运行中/已关闭、来源行内标签、admin 二次确认开关/包开关）
- [ ] 「设置」单页：外观/版本基线/关于与许可证/删除配对；设备管理在 DockSheet；无设置子页路由
- [ ] 对话：历史、发送、流式 Markdown、工具卡、审批/提问；Dock 显示状态/补缺口按 ConnectionLine 呈现
- [ ] 输入框下方显示上下文/token/回合用量；点击展开明细；打开会话和回合结束后刷新，失败可重试
- [ ] `+` 菜单包含图片、文件、电脑工作区文件；工作区选文件后出现附件 chip，发送后进入 prompt
- [ ] 输入区模型 seat 显示模型名/档位；两级 Sheet 可搜索、切模型、切档位；超时可重试
- [ ] 运行中且有草稿显示“排队/插话”，发送按当前模式提交
- [ ] 空白会话背景显示桌面端像素鲸鱼，自动播放一次，点击空白重播；有消息后消失
- [ ] 会话工具 Sheet：环境（目录/分支/变更）、插件内容六区（空区隐藏、5 行折叠、单区重试、计划与待办状态）、工具（文件/终端/变更/统计）、插件浮窗入口
- [ ] AppBar `⋮`：重命名、统计、终端（admin）、停止（running）、结束会话
- [ ] 插件分组：admin 可确认后开关；非 admin 只读；受保护条目显示“连接依赖 · 不可关闭”/“电脑端管理”
- [ ] 面板/DockSheet/浮窗打开时系统返回先关闭；再次返回才离开当前页面
- [ ] 工作区、Git、diff、终端（admin）可用
- [ ] 320dp 与 2x 字体无 RenderFlex/裁切（含插件内容、模型选择、审批/提问、统计、终端）
- [ ] TalkBack：Dock 连接串互斥、面板不出现连接字段、配置条、会话卡、插件折叠/开关、设置具名并朗读状态

### 网络与后台

- [ ] `adb reverse` / LAN 至少一条链路可用
- [ ] P2P、tsnet、Cloudflare 中至少验证本次改动涉及的路径
- [ ] 后台通知、审批动作、会话恢复符合改动范围
- [ ] 未验证项在发布记录中明确列出，不写成“已通过”

### 0.5.6 验收记录（2026-12-16；2026-12-19 发布候选复核）

| 项 | 结果 |
|---|---|
| 构建门禁 | ✅ `contract/validate.py` 通过；宿主 151/151；`flutter analyze` 0 issue / 209 测试（12 golden）通过；Android `:core:model:testDebugUnitTest`（16）、`:core:net:testDebugUnitTest`、`:core:design:testDebugUnitTest`（5）、`:app:testDebugUnitTest`（43）、`:app:lintDebug` 通过 |
| 0.5.6 迭代 | ✅ 启动动画完整播放：`PixelWhale` 改为单次完整播放并提供 `onCompleted`（图集失败/reduced-motion 立即完成）；`SplashScreen` 新增 `animationActive`/`onAnimationCompleted`，系统 splash 退出后才起播；`DshFlutterApp` 移除 900ms 固定最短展示，改为等完整鲸鱼播放（2×，约 2.85s）和根状态都就绪后才进入，保留 5s 平台事件兜底与 8s 动画兜底；新增 `startup_test.dart` 与扩展 `splash_test.dart`，golden 未变化 |
| 包体与签名 | ✅ 发布候选 133,435,457 B，`0.5.6 (12)`，仅 `arm64-v8a`，v2+v3，证书 SHA-256 `9fe8eb77cc85434b61831e329770e92cbd7f73967068bd9d9e192daf63580498`，APK SHA-256 `6c8971478c40f8ca73153f5f7e8c0d278c9b2ec40f74d343c0e32b8448de11aa`；按用户确认的当前公开仓库地址注入 `DSH_SOURCE_URL`，`tools/verify-release.sh --source-url ... --version 0.5.6 --version-code 12 --json` 核验通过（含 v2+v3、`zipalign -c -P 16 4` 与源码地址存在性）；`tools/scan_release_hygiene.py` 1551 files / 0 findings；契约/目标契约/追踪矩阵/门禁证据/`git diff --check` 通过 |
| GitHub Release 资产 | ✅ tag `v0.5.6` 已推送；`dsh-mobile-0.5.6-arm64-v8a.apk` 已上传（133,435,457 B），GitHub asset digest `sha256:6c8971478c40f8ca73153f5f7e8c0d278c9b2ec40f74d343c0e32b8448de11aa` 与本地 SHA-256 一致；Release 标题 `DeepSeek Harness 0.5.6` |
| 未验证 | ⚠️ 发布候选 APK 未在真机/模拟器手动安装冷启动；M6 纯模拟器验收为 AVD `zcode_test` Android 15 x86_64 instrumentation 11/11 与 debug 首页冷启动；启动门控由 Flutter widget 测试与 release 构建核验覆盖，真机系统 splash 退出时序与 2.85s 完整播放观感待真机补冒烟。真实设备、真实账号、外部通道、灰度数据按明确豁免登记，不声称通过 |

### 0.5.5 验收记录（2026-12-16）

| 项 | 结果 |
|---|---|
| 构建门禁 | ✅ `contract/validate.py` 通过（含 P-03 废弃字段周期与双向兼容矩阵）；宿主 151/151；`flutter analyze` 0 issue / 206 测试（12 golden）通过；Android `:core:model:testDebugUnitTest`（16）、`:core:net:testDebugUnitTest`、`:core:design:testDebugUnitTest`（5）、`:app:testDebugUnitTest`（43）、`:app:lintDebug` 通过；`tools/test_stability_matrix.sh`、`tools/test_panel_cli.mjs` 通过 |
| 0.5.5 迭代 | ✅ W1：`DshBridge` 以 `StatePushThrottle`（100ms/≤10Hz）合并状态，首帧立即、尾部最新、revision 单调，新增 `StatePushThrottleTest`；W5：`audit.js` 通用脱敏审计覆盖配对签发/领取、设备改名/作用域/撤销、终端打开/输入/关闭、插件/插件包开关（0600、5 MiB 轮转、字段白名单，不写名称/输入/token/密钥），并复核作用域口径写入 `PROTOCOL.md` §4.1 与 openapi 描述，同时修复 `viewer` 设备可自我改名/撤销的越权（现在需 `operator` 及以上）；P-03 初版：新增 `deprecations.json`/`compat_matrix.json`/`fixtures/compat/` 夹具/`CHANGELOG.md` 与自测；审批 `always` 经核对 Host 未声明结果，未改契约 |
| 包体与签名 | ✅ 64,845,038 B，`0.5.5 (11)`，仅 `arm64-v8a`，v1+v3，证书 SHA-256 `9fe8eb77cc85434b61831e329770e92cbd7f73967068bd9d9e192daf63580498`，APK SHA-256 `af966077c7d3b7b8ac86cf810ed55026200f89a5f1d11c016cdaf0af6ff8fb2b`，`tools/verify-release.sh` 核验通过（含 `zipalign -c -P 16 4` 与源码地址注入） |
| GitHub Release 资产 | ⏳ 尚未创建 tag `v0.5.5` / 上传 `dsh-mobile-0.5.5-arm64-v8a.apk`（对外发布需用户明确确认） |
| 未验证 | ⚠️ 未启动模拟器或真机做 0.5.5 手动验收；桥接节流为纯 Kotlin 单测 + release 构建覆盖，真实设备上的 UI 状态合并/审计路径待按上文清单补冒烟 |

### 0.5.4 验收记录（2026-12-16）

| 项 | 结果 |
|---|---|
| 构建门禁 | ✅ `contract/validate.py` 通过；宿主 145/145；`flutter analyze` 0 issue / 206 测试（12 golden）通过；Android `:core:model:testDebugUnitTest`、`:core:net:testDebugUnitTest`、`:core:design:testDebugUnitTest`、`:app:testDebugUnitTest`、`:app:lintDebug` 通过；`tools/test_stability_matrix.sh`、`tools/test_panel_cli.mjs` 通过 |
| 0.5.4 迭代 | ✅ W10：新增 `tools/verify-release.sh`（版本/包名/ABI/v1+v3 签名/zipalign/源码地址/SHA-256 自动核验）；P-02 阶段 1：新增 `tools/panel.mjs` 本地 CLI 面板（`status/pair/devices/rename/scope/revoke`，仅调用 `/api/mobile-gateway/panel/*`，不发送设备凭据）及离线测试；总纲 v1.02、计划书、`DeepSeek-Harness-后续迭代立项书.md` 将原 0.6 轨道并入 0.5.x（W1–W11）并正式立项 P-01/P-02/P-03；协议、UI、E2EE/Keystore 边界无改动 |
| 包体与签名 | ✅ 64,845,038 B，`0.5.4 (10)`，仅 `arm64-v8a`，v1+v3，证书 SHA-256 `9fe8eb77cc85434b61831e329770e92cbd7f73967068bd9d9e192daf63580498`，APK SHA-256 `afa658964c2aeb5c7e88386d0f5bad827e1446fd125e000642cb7d5df23391ae`，`tools/verify-release.sh` 全新核验通过（含 `zipalign -c -P 16 4` 与源码地址注入） |
| GitHub Release 资产 | ⏳ 尚未创建 tag `v0.5.4` / 上传 `dsh-mobile-0.5.4-arm64-v8a.apk`（对外发布需用户明确确认） |
| 未验证 | ⚠️ 未启动模拟器或真机做 0.5.4 手动验收；0.5.4 为工具/文档/版本递增，待按上文清单补覆盖安装与关键路径冒烟 |

### 0.5.3 验收记录（2026-12-16）

| 项 | 结果 |
|---|---|
| 构建门禁 | ✅ `contract/validate.py` 通过；宿主 145/145；`flutter analyze` 0 issue / 206 测试（12 golden）通过；Android `:core:model:testDebugUnitTest`、`:core:net:testDebugUnitTest`、`:core:design:testDebugUnitTest`、`:app:testDebugUnitTest`、`:app:lintDebug` 通过；`tools/test_stability_matrix.sh` 离线夹具通过 |
| 0.5.3 补丁 | ✅ 矩阵 `gap` 要求重连后游标 `fresh`、重复计数 0、观测到 baseline；`wifi`/`sleep` 需显式 `--wifi-cmd`/`--sleep-cmd` 并观测到恢复，移除误导性的手机 adb 飞行模式自动分支；命令失败带原因；`watch` 原始 `firstRetryMs` 置空；CI `host` job 改跑离线夹具；协议、UI、E2EE/Keystore 边界无改动 |
| 包体与签名 | ✅ 64,845,038 B，`0.5.3 (9)`，仅 `arm64-v8a`，v1+v3，证书 SHA-256 `9fe8eb77cc85434b61831e329770e92cbd7f73967068bd9d9e192daf63580498`，APK SHA-256 `0054b38ae252065197a445edfad93656ee400bc1ebd50d9111cf8c0ed0f0014f`，`zipalign -c -P 16 4` 通过；构建时注入 `DSH_SOURCE_URL` |
| GitHub Release 资产 | ⏳ 尚未创建 tag `v0.5.3` / 上传 `dsh-mobile-0.5.3-arm64-v8a.apk`（对外发布需用户明确确认） |
| 未验证 | ⚠️ 未启动模拟器或真机做 0.5.3 手动验收；0.5.3 为稳定性矩阵/工具/CI 补丁，APK 仅版本递增，待按上文清单补覆盖安装与关键路径冒烟 |

### 0.5.2 验收记录（2026-12-16）

| 项 | 结果 |
|---|---|
| 构建门禁 | ✅ `contract/validate.py` 通过；宿主 145/145；`flutter analyze` 0 issue / 206 测试（12 golden）通过；Android `:core:model:testDebugUnitTest`、`:core:net:testDebugUnitTest`、`:core:design:testDebugUnitTest`、`:app:testDebugUnitTest`、`:app:lintDebug` 通过 |
| 0.5.2 补丁 | ✅ 宿主未配置 `instanceId` 时首次生成并持久化 `$DSH_HOME/storages/dsh-mobile-gateway/instance.json`（0600），重启复用、显式配置优先；`tools/pair.mjs new` 省略 `--instance` 时读取持久化实例号；CI `host` job 增加稳定性工具语法检查与无凭据矩阵四场景 `skipped` 断言；协议、UI、E2EE/Keystore 边界无改动 |
| 包体与签名 | ✅ 64,845,038 B，`0.5.2 (8)`，仅 `arm64-v8a`，v1+v3，证书 SHA-256 `9fe8eb77cc85434b61831e329770e92cbd7f73967068bd9d9e192daf63580498`，APK SHA-256 `f83f5bde71e95341f38a5568284641352ed8948677eddaac72878b845bb3ef1d`，`zipalign -c -P 16 4` 通过；构建时注入 `DSH_SOURCE_URL` |
| GitHub Release 资产 | ⏳ 尚未创建 tag `v0.5.2` / 上传 `dsh-mobile-0.5.2-arm64-v8a.apk`（对外发布需用户明确确认） |
| 未验证 | ⚠️ 未启动模拟器或真机做 0.5.2 手动验收；0.5.2 为宿主/工具/CI 补丁，APK 仅版本递增，待按上文清单补覆盖安装与关键路径冒烟 |

### 0.5.0 验收记录（2026-12-16）

| 项 | 结果 |
|---|---|
| 构建门禁 | ✅ `contract/validate.py` 通过；宿主 144/144；`flutter analyze` 0 issue / 206 测试（12 golden）通过；Android `:core:model:testDebugUnitTest`、`:core:net:testDebugUnitTest`、`:app:testDebugUnitTest`、`:app:lintDebug` 通过 |
| 0.5.0 功能 | ✅ 连接四层/状态机、`ConnectionLine`、`ConnectionDock`/`DockSheet`、布局 v1.1（左右 overlay、纯导航壳、只读配置条、横滑交接）、插件状态分组、单页「设置」与「这台电脑」、重握手/幂等/乐观锁/审计/能力位、线路 `stable` 与 quick URL 排除 |
| 包体与签名 | ✅ 64,845,038 B，`0.5.0 (7)`，仅 `arm64-v8a`，v1+v3，证书 SHA-256 `9fe8eb77cc85434b61831e329770e92cbd7f73967068bd9d9e192daf63580498`，APK SHA-256 `e708f8dbf417894c142e5a6c626c49a2d3cc0dfc24af4d86fac4e2d68403ceb8`，`zipalign -c -P 16 4` 通过；构建时注入 `DSH_SOURCE_URL`（对应仓库 tag `v0.5.0`） |
| GitHub Release 资产 | ✅ `dsh-mobile-0.5.0-arm64-v8a.apk` 已上传至 tag `v0.5.0`，大小 64,845,038 B；远端资产下载复核 SHA-256 与本地一致 |
| 未验证 | ⚠️ 本会话未启动模拟器或真机做 0.5.0 手动验收；需按上文清单补一次覆盖安装与关键路径冒烟 |

### 0.4.0 验收记录（2026-12-15）

| 项 | 结果 |
|---|---|
| 构建门禁 | ✅ `contract/validate.py` 通过；宿主 139/139；`flutter analyze` 0 issue / 181 测试（12 golden）通过；Android `:app:testDebugUnitTest`、`:core:net:testDebugUnitTest`、`:core:model:testDebugUnitTest`、`:app:lintDebug` 通过（含新增 `ConnectionSummaryTest` 与桥字段测试） |
| 0.4.0 功能 | ✅ 会话模式端到端（`/agent-presets`、`/sessions/{id}/mode`、Kotlin/Flutter 模型与选择器/锁定）；插件 `groups`/`protected`/bundle 开关与折叠分组 UI、旧宿主平铺回退；设置主页面入口化与四个子页；左抽屉信号格/连接模式/延迟（`ConnectionSummary` 派生 + 节流刷新） |
| 手动回归 / 模拟器 | ⚠️ 本会话未启动模拟器或真机；需按 `test/goldens` 与验收清单补一次实机/模拟器冒烟（模式创建/锁定、插件包开关、设置子页、抽屉离线/在线切换、320dp@2x） |
| 包体与签名 | ✅ 64,861,422 B，`0.4.0 (6)`，仅 `arm64-v8a`，v1+v3，证书 SHA-256 `9fe8eb77cc85434b61831e329770e92cbd7f73967068bd9d9e192daf63580498`，APK SHA-256 `bd2e1bcf08c457b0814cd33de01d4c44e2f357a762d624869b3b4a807c46ea95`，`zipalign -c -P 16 4` 通过；构建时注入 `DSH_SOURCE_URL` |
| GitHub Release 资产 | ✅ `dsh-mobile-0.4.0-arm64-v8a.apk` 已上传至 `v0.4.0`（Latest），大小 64,861,422 B，GitHub asset digest 与本地 SHA-256 一致 |

### 0.3.1 热点修复（2026-12-15）

| 项 | 结果 |
|---|---|
| 修复 | ✅ P2P DataChannel 已连接但 HTTPS 线路请求失败：OkHttp 对 `https://` 目标先发 `CONNECT`，而隧道只承载 HTTP。`DshApi` 增加 `originOverride`，隧道内改用 `http://dsh-tunnel.local` 逻辑源；新增 `TunnelOriginTest` 防回归 |
| 回退 | ✅ P2P 建链后用同一代理路径探一次 `/health`；失败则关闭隧道、回退直连并显示「P2P 隧道不可用，已回退直连」，不再卡在“已连接但无法操作” |
| 构建门禁 | ✅ `:core:net:testDebugUnitTest`（含 `TunnelOriginTest`）与 `:app:compileDebugKotlin` 通过；release 以 `-PskipDependencyChecks=true` 构建 |
| 包体与签名 | ✅ 64,845,038 B，`0.3.1 (5)`，仅 `arm64-v8a`，v1+v3，证书 SHA-256 `9fe8eb77cc85434b61831e329770e92cbd7f73967068bd9d9e192daf63580498`，APK SHA-256 `182e6d7434d809bd8149a0ef8b652f65010524a7d5e53eaa5b3b13fbf4301a85`，`zipalign -c -P 16 4` 通过；构建时注入 `DSH_SOURCE_URL` |
| GitHub Release 资产 | ✅ `dsh-mobile-0.3.1-arm64-v8a.apk` 已上传至 `v0.3.1`，大小 64,845,038 B，GitHub asset digest 与本地 SHA-256 一致 |
| 未验证 | ⚠️ 未在真机/蜂窝网络复测 P2P 跨网连通；宿主侧已验证 DataChannel 内的 `/health` 与签名 `/sessions`，公网 Cloudflare 从当前网络仍有偶发超时 |

### 0.3.0 验收记录（2026-12-15）

| 项 | 结果 |
|---|---|
| 构建门禁 | ✅ `contract/validate.py`、宿主 130/130、v1 插件 142/142、`flutter analyze` 0 issue / 167 测试（12 golden）通过；Gradle 单测 + lint + debug 构建通过 |
| 包体与签名 | ✅ 64,845,038 B，仅 `arm64-v8a`，v1+v3，证书 SHA-256 `9fe8eb77cc85434b61831e329770e92cbd7f73967068bd9d9e192daf63580498`，APK SHA-256 `996851a037d95fd1597e440001de78c8cda2533ef6d4dc2c7a63ba4c0812d630`，`zipalign -c -P 16 4` 通过 |
| 资源/元数据 | ✅ `assets/legal/` 与启动页鲸鱼图集存在；`aapt2 dump badging` 版本 `0.3.0 (4)`、label `DeepSeek Harness`；发布版以 `DSH_SOURCE_URL` 注入源码地址 |
| 界面 v4 | ✅ 空白对话页首条消息创建并发送/失败恢复草稿/附件禁用；左抽屉工作区与已归档 Tab、搜索、置顶/归档；`⋮ → 会话工具`；消息流去头像/竖轨/日期分隔；320dp@2x 布局测试通过 |
| 插件体验 | ✅ 网关保护态与来源分组复核；`PluginFloatWindow` 拖动/缩放/最小化/关闭与轮询清理测试通过 |
| 动效 | ✅ Tier 0 矢量基元与 Tier 1 `morphnext` 图标形变；reduced-motion 回退测试通过；Skia 配置未改 |
| 模拟器 / 真机手动回归 | ⚠️ 本会话未重新启动模拟器或真机；此前 0.2.1 的 x86_64 AVD 与设备端验证记录保留在下一行，0.3.0 发布前建议按变更范围补一次手动冒烟 |
| TalkBack / 200% 字体 | ✅ `semantics_test.dart` 与 320dp/2x 布局用例通过；未做真人 TalkBack 全程走查 |
| CI | ✅ 已推送并触发 Actions 全量通过（contract / host / flutter / android 单测与 lint），run `49492306552` |
| GitHub Release 资产 | ✅ `dsh-mobile-0.3.0-arm64-v8a.apk` 已上传至 `v0.3.0`，重新下载校验 SHA-256 与本地一致 |

### 0.2.1 验收记录（2026-12-15）

| 项 | 结果 |
|---|---|
| 构建门禁 | ✅ `contract/validate.py`、宿主 130/130、`flutter analyze` 0 issue / 152 测试、Gradle 单测 + lint 通过 |
| 包体与签名 | ✅ 64,576,252 B，仅 `arm64-v8a`，v1+v3，证书 SHA-256 `9fe8eb77cc85434b61831e329770e92cbd7f73967068bd9d9e192daf63580498`，APK SHA-256 `d023d6323310deeb32e18c837fadc17a101ac42d8b7537f8ae0907729f2ab618`，`zipalign -c 4` 通过 |
| 资源/元数据 | ✅ `assets/legal/` 与像素鲸鱼图集存在；`aapt2 dump badging` 版本 `0.2.1 (3)` |
| 模拟器（x86_64 AVD，Android 15） | ✅ debug x86_64 安装、启动到配对页；置顶/取消置顶/归档/恢复在设备端验证并核对宿主 `workspace.json`；断线修复条、Plugins 开关、抽屉与 `⋮` 等由测试/前序同代码线验证 |
| TalkBack / 200% 字体 | ✅ `semantics_test.dart` 4 例与 `layout_test.dart` 2x 用例通过；未做真人 TalkBack 全程走查 |
| arm64 真机 / release 装机 | ⚠️ 未验证：本机只有 x86_64 AVD，arm64 release 报 `INSTALL_FAILED_NO_MATCHING_ABIS`；待真机补验 |
| CI | ⚠️ 首跑 contract/host/flutter 通过，android job 因 `setup-android` 的 `tools` 包失败；CI 修复提交待 `workflow` scope 授权推送后复验（方案 §15） |
| GitHub Release 资产 | ✅ `dsh-mobile-0.2.1-arm64-v8a.apk` 已上传，重新下载校验 SHA-256 与本地一致（方案 §15） |

## 10. 已知限制

- **Debug/Release 不能共存**：同一个 `dev.dsh.mobile`，签名不同；切换必须卸载并丢配对。未来可考虑 `.debug` 独立包名，当前未实现。
- **CI 不构建 release、无自动更新**：Actions 只跑测试与 lint；本地可用 `tools/verify-release.sh` 自动核验版本/签名/ABI/对齐/源码地址，并可用 `--manifest FILE` 校验 P-04 发布 manifest（`scripts/release-manifest.mjs`），GitHub 发布、下载与安装仍需手动完成且对外发布需用户明确确认。
- **仅 Android**：无 iOS 原生 App；平板仍是单列布局，未做双栏。
- **抽屉只覆盖根页面**：设置/工作区/终端等深页没有抽屉；边缘滑动打开被禁用，只用按钮。
- **模型选择在输入区**：`loadModels` 在宿主侧是异步的；选择器会跟随状态刷新，并在 12 秒未返回时提供“重试”（强制刷新）。
- **会话 → 工作区映射是启发式**：按 `sessionIds` 与 `cwd` 最长前缀匹配；未登记时会话工具 Sheet 禁用“变更”并显示说明。
- **插件开关仅 admin**：受保护条目与移动网关自身条目只读；手机端不做插件安装/配置。
- **终端是轮询输出**：不是低延迟终端复用，`vim`/`top` 等全屏交互体验有限。
- **P2P 未做 ICE restart/弱网矩阵**：网络切换会重建隧道，期间可能短暂回退直连。
- **tsnet 不支持 MagicDNS**：只对 `100.64.0.0/10` 等地址走 SOCKS5。
- **minSdk 26**：理论支持 Android 8+，当前主要在 Android 16 模拟器/真机验证；旧 WebView/厂商后台策略未覆盖。
- **Release 历史尚短**：当前源码 `0.5.6 (12)`，发布记录必须自行维护，不能依赖应用商店。

## 11. 故障排查

| 现象 | 原因 | 处理 |
|---|---|---|
| App 显示“请求失败”，宿主日志 403 | 用了 `10.0.2.2` 或非允许的 Host | `adb reverse` + `http://127.0.0.1:3090`；LAN 时配置 Host 允许列表 |
| Flutter 黑屏、Dart isolate 为空 | Flutter assets 没进 APK / 路径不对 | 检查 `assets/flutter_assets/`；确认 `syncFlutterAssets*` 生效 |
| Gradle 在 dependency check 失败 | Flutter 3.50 要求 Gradle 9.3/AGP 9.1 | 用 `tools/build-android.sh` 或加 `-PskipDependencyChecks=true` |
| Release APK 228 MB | NDK 未剥离 Flutter 引擎符号 | 保留 `ndkVersion = 28.2.13676358` |
| `INSTALL_FAILED_UPDATE_INCOMPATIBLE` | Debug/Release 签名不同 | 不要卸载正式版；改用同签名包，或确认可丢数据后再卸载 |
| 安装后配对丢失 | 卸载/清数据删除了 Keystore 记录 | 重新配对；以后只用 `install -r` |
| 模拟器启动黑屏 | Impeller/GLES 兼容问题 | 当前 Manifest 已关闭 Impeller；不要在模拟器强行开启 |
| 模拟器起不来 | WSL 无 KVM 权限 | `sg kvm -c '…emulator…'`，或 `usermod -aG kvm` 后重登 |
| `adb: command not found` | 未加载工具链 | `source tools/env.sh` 或使用 `$ANDROID_HOME/platform-tools/adb` |
| 通知不出现 | 未授权/通道被关/电池限制 | 检查系统通知权限、`dsh-actions` 通道、厂商后台策略 |
| tsnet 登录卡住 | 未完成浏览器授权 | 设置页打开 Tailscale 登录页；确认节点身份目录 |
| 真机 Debug 装不上 | 默认只打 x86_64 | 加 `-PdshDebugAbi=arm64-v8a` 重新构建 |

## 12. 文档索引

完整文档地图与当前状态见 [`docs/README.md`](../README.md)。

| 文档 | 内容 |
|---|---|
| [`README.md`](../../README.md) | 项目入口、快速开始、目录与构建摘要 |
| [`docs/README.md`](../README.md) | 文档地图与维护规则 |
| [`总体规格书 v2.0`](../spec/DeepSeek-Harness-插件与APK总体规格书.md) | 项目唯一总纲（形态、宿主、APK、契约与目标口径） |
| [`规格增补条文`](../spec/DeepSeek-Harness-规格增补条文.md) | 已引入的目标规格基线 |
| [`P-04 上游架构迁移落地计划书`](../plan/DeepSeek-Harness-上游架构迁移落地计划书.md) | P-04 工作包、门禁与执行队列 |
| [`后续迭代立项书`](../plan/DeepSeek-Harness-后续迭代立项书.md) | W1–W11 与 P-01/P-02/P-03 归口及 0.5.x 前序记录 |
| [`完整开发文档`](DeepSeek-Harness-完整开发文档.md) | 0.5.6 维护手册（本文侧重 APK 构建/发布/验收） |
| [`手机端美化开发文档`](DeepSeek-Harness-手机端美化开发文档.md) | 视觉令牌、玻璃、组件与动效验收 |
| [`host-plugin/README.md`](../../host-plugin/README.md) | 0.5.6 旧独立宿主插件安装/配置、v1 端点与桌面面板 |
| [`contract/INDEX.md`](../../contract/INDEX.md)、[`contract/PROTOCOL.md`](../../contract/PROTOCOL.md) | 契约总览与 v1 协议端点 |
| [`android/README.md`](../../android/README.md) | Kotlin 模块、桥、配对、运行与深度实现笔记 |
| [`flutter_ui/README.md`](../../flutter_ui/README.md) | Flutter 结构、状态导航、视觉与测试 |
| [`docs/archive/README.md`](../archive/README.md) | 历史归档索引（0.5.0 布局/连接方案、旧版信息架构、薄 fork 参考等） |
| [`LICENSING.md`](../../LICENSING.md)、[`THIRD_PARTY_NOTICES.md`](../../THIRD_PARTY_NOTICES.md) | 许可证与第三方声明 |

## 13. 文档维护约定

- 版本号、包名、minSdk/targetSdk、ABI、签名方式变化时，必须同步更新本文 §1、§4、§5。
- 新增/删除构建任务、测试数量、golden 数量时，更新 §8。
- 任何“已验证/未验证”的结论都要带设备和日期；没有证据的路径写“未验证”。
- 不把密钥、配对串、真实设备 ID、宿主公网地址写进文档或提交记录。
- 本文与 `android/README.md` 冲突时，以 Gradle/Manifest/脚本的实际行为为准，并修文档。
