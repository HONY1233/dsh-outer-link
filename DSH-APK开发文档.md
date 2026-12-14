# DSH APK 开发文档

本文面向构建、调试、发布和验收 DSH Android APK 的开发者。它只描述 **APK 侧**；宿主插件、协议和传输细节见文末文档索引。

## 1. 形态与边界

DSH APK 是 **Flutter 原生客户端**，不是 WebView 套壳：

- Flutter 是唯一用户前端：`FlutterMainActivity` 是唯一 launcher，并接管 `dshpair://` 深链。
- Kotlin 负责协议、E2EE、设备凭据、P2P/tsnet、前台服务、扫码、通知和平台能力。
- Node 插件是宿主侧 v2 网关；APK 不打包 DSH 的 Web 页面，也不依赖系统浏览器完成日常使用。
- 无 iOS 客户端；iPhone/iPad 走宿主提供的 Web App，不在本 APK 范围内。

这意味着 APK 的验收重点是 **Flutter 界面 + Kotlin 桥 + 宿主 v2 链路**，而不是 WebView 兼容性。唯一的 WebView 是右抽屉底部、宿主显式配置 `webUi.url` 后才出现的实验入口（见 §7），用于显示任意浏览器插件面板。

### 当前版本事实

| 项 | 值 |
|---|---|
| applicationId | `dev.dsh.mobile` |
| versionName / versionCode | `0.2.1` / `3` |
| minSdk / targetSdk / compileSdk | 26 / 36 / 36 |
| NDK | `28.2.13676358`（固定，见 §5） |
| Flutter | 3.50.3 stable |
| Gradle / AGP / Kotlin | 8.13 / 8.7.3 / 2.0.21 |
| JDK | 环境使用 21；Kotlin/Java 目标字节码为 17 |
| 发布 ABI | `arm64-v8a` |
| Debug 默认 ABI | `x86_64`（模拟器）；真机用 `-PdshDebugAbi=arm64-v8a` |

当前工作区实测体积：Debug 约 125 MB（x86_64），Release 0.2.1 为 64,576,252 B（约 61.6 MB，arm64）。体积会随 Flutter 引擎、tsnet AAR 和依赖变化，发布记录应写实际值。

## 2. APK 分层

| 层 | 内容 |
|---|---|
| Flutter UI | `flutter_ui/`：会话列表、对话、Markdown、审批/提问、工作区、设置、终端、左右抽屉 |
| Bridge | `dev.dsh.mobile/bridge` 方法通道；`dev.dsh.mobile/state` 事件通道，状态整体替换并带 revision |
| Kotlin 协议层 | `core:net`：E2EE 信封、签名请求、SSE；`core:model`：DTO |
| 平台能力 | Keystore 凭据、扫码 CameraX + ZXing、前台服务/通知、P2P WebRTC、tsnet |
| 传输 | 直连 LAN、Cloudflare、P2P（Node/werift + TURN）、内嵌 tsnet 回环 SOCKS5 |
| 宿主 | `host-plugin/` Node 插件：v2 网关、会话、工作区、P2P 信令 |

APK 内的关键大件：Flutter 引擎（`libflutter.so`）、AOT 代码（`libapp.so`）、tsnet（`libgojni.so`）、WebRTC（`libjingle_peerconnection_so.so`）、CameraX/ZXing，以及 `assets/flutter_assets` 和 `assets/legal`。

### 品牌资源与启动画面

- 源图：`design/branding/app-icon-source.png`；生成脚本 `tools/generate_branding.mjs`（`tools` 下私有 npm 包依赖 `sharp`）。
- 桌面图标：蓝紫渐变底 + 白色鲸鱼，**不含 deepseek 小字**。API 26+ 用 adaptive icon（`mipmap-anydpi-v26/ic_launcher.xml`，透明鲸鱼前景 + `drawable/ic_launcher_background.xml` 渐变），低版本用 `mipmap-*dpi/ic_launcher.png` / `ic_launcher_round.png`；Manifest 已声明 `android:icon` 与 `android:roundIcon`。
- 启动画面：API ≤ 30 由 `launch_background.xml` 显示整张卡片背景；API 31+ 系统启动画面只能显示图标。进入 Flutter 后统一由 `SplashScreen`（`lib/splash.dart`）显示启动动画：与空会话共用的像素鲸鱼图集循环播放（2× 速度、主题蓝），下方为 `DSH / 移动控制台` wordmark、连接 spinner 与“正在连接电脑…”。原静态卡片 `assets/branding/splash_card.webp` 与 `drawable-*dpi/splash_card.png` 保留，当前不参与 Flutter 启动页显示。
- Android 12+ 的系统启动画面会在首帧之后继续覆盖 Flutter 视图一段时间。`FlutterMainActivity` 用 `SplashScreen.setOnExitAnimationListener` 在系统 splash 真正退出时通过 bridge 发送 `systemSplashGone`，Flutter 收到后才开始 900ms 最短展示；平台不回传时 5 秒兜底，避免卡在启动图。API ≤ 30 由 `onWindowFocusChanged` 发送同一事件。启动页卸载时鲸鱼 ticker 自动释放。
- 重新生成：`cd tools && npm run branding`。生成后确认 `aapt2 dump badging` 的 `application-icon-*` 指向 adaptive icon，并重新跑一次冷启动验收。

### 前端导航事实

- 根导航是状态驱动：splash → 配对 → 会话列表 ↔ 对话；对话不是 Navigator route。
- 左右抽屉只挂在 `SessionsScreen` 和 `ConversationScreen` 两个根 Scaffold 上；设置、工作区、终端、Git Diff 等 pushed routes 保留返回箭头。
- 左抽屉 = 品牌头 + 当前电脑卡 + 新建会话（admin）+ 全局面板（插件/自动化任务占位）+ 工作区过滤 + 底部设置；右抽屉（仅对话页）= 当前会话环境 + 插件内容六区（交付物/子智能体/共享任务/后台任务/计划与待办/其他插件数据）+ 工具（文件/终端/变更/统计）+ 电脑 Web 面板（宿主配置后）。
- 模型选择在输入区右侧 seat，两级 Sheet（模型/推理等级）；会话操作在 AppBar `⋮`；列表页无右抽屉、无 FAB。
- 系统返回键：抽屉打开时先关抽屉；对话页再按一次才回会话列表。实现见 `drawers.dart` 与两个根页面的 `PopScope`。
- 边缘滑动打开抽屉被关闭，避免与 Android 返回手势竞争；入口是显式按钮。
- 信息架构与验收见 [`DSH-界面设计方案.md`](DSH-界面设计方案.md)（v3，已实现）。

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
- 生成 v2 + v3 APK 签名（minSdk 26，v2 已足够安装，v3 为未来密钥轮换留元数据）。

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

当前生产材料为 PKCS12、RSA 4096、别名 `dsh`、v2+v3 签名。JKS 也可用，但不要转换现有正式密钥后重新发布，否则已安装设备无法升级。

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

1. 启动宿主插件，确认 v2 网关可用。
2. 生成一次性配对串（120 秒有效）：

```sh
cd /path/to/dsh-mobile
node tools/pair.mjs new --instance dev4001 --url http://127.0.0.1:3090
```

3. 在 App 扫码、粘贴配对串，或直接打开 `dshpair://...`。
4. 给电脑命名；配对成功后进入会话列表。

### 网络路径

- **USB / 模拟器**：`adb reverse tcp:3090 tcp:3090`，配对串地址用 `http://127.0.0.1:3090`。
- **不要用 `10.0.2.2:3090`**：开发宿主只监听 `127.0.0.1`，DSH Web 会对非本机 Host 返回 403，App 只能显示“请求失败”。
- **LAN**：宿主绑定 `0.0.0.0`，把手机访问地址加入 DSH 的 Host 允许列表，并确认防火墙放行。
- **P2P**：Node/werift + TURN；配对串里包含信令/中继信息时自动启用。
- **tsnet**：仅当宿主地址落在 `100.64.0.0/10` / `fd7a:115c:a1e0::/48` 时走内嵌 SOCKS5；MagicDNS 名称暂不支持。
- **Cloudflare**：宿主插件下发运行时线路；手机只读显示，不能改名/删除。

不要把开发宿主无确认地暴露到公网、Tailnet 或局域网；需要远程验收时使用临时隧道并在结束后关闭。

## 7. 安全边界

| 控制项 | DSH APK 的行为 |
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

当前基线：**146 个测试全部通过**；golden 共 11 张：`pair`、`sessions`、`sessions_left_drawer`、`plugins`、`conversation`、`conversation_left_drawer`、`conversation_right_drawer`、`conversation_plugin_content`、`pixel_whale`、`splash`、`settings`。布局测试覆盖 390×844 @2x 和 320×640，包括左抽屉、对话右抽屉、插件内容、模型选择、审批/提问、统计与终端。新增覆盖：输入区模型 seat 与两级选择器（搜索/档位/异步目录/键盘上移/超时重试）、排队/插话、插件页（列表/开关/非 admin/不可用/失败）、左抽屉新结构、右抽屉环境与工具、AppBar `⋮`、空白会话像素鲸鱼（图集绘制/非空移除/reduced-motion）、启动页（循环鲸鱼/连接态/桥接失败重试）、右抽屉插件内容（六区计数/空区隐藏/5 行折叠/单区重试/后台输出与两击停止/子智能体打开/JSON 查看器/交付物预览/计划与待办状态）、会话置顶与归档/恢复、断线缺口修复条、Web 面板入口 gating、TalkBack 合并语义（开关行/会话卡/抽屉项/插件开关）。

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
- [ ] 冷启动：API 31+ 系统图标 splash → Flutter 像素鲸鱼启动页（约 0.9s，鲸鱼循环）→ 正确根页面
- [ ] 冷启动进入正确根页面（列表或上次会话）
- [ ] 未配对时进入配对页；`dshpair://` 冷启动可用
- [ ] 通知权限流程正常

### 核心界面

- [ ] 会话列表：搜索、刷新、主机切换、长按重命名/置顶/归档；置顶/运行中/最近/更早/已归档分区；无 FAB、无右抽屉
- [ ] 左抽屉：新建会话（admin）、插件页、自动化任务占位、工作区过滤、底部设置/版本/状态
- [ ] 对话：历史、发送、流式 Markdown、工具卡、审批/提问；断线重连显示“重连中”，补缺口显示“补缺口中”
- [ ] 输入框下方显示上下文/token/回合用量；点击展开明细；打开会话和回合结束后刷新，失败可重试
- [ ] `+` 菜单包含图片、文件、电脑工作区文件；工作区选文件后出现附件 chip，发送后进入 prompt
- [ ] 输入区模型 seat 显示模型名/档位；两级 Sheet 可搜索、切模型、切档位；超时可重试
- [ ] 运行中且有草稿显示“排队/插话”，发送按当前模式提交
- [ ] 空白会话背景显示桌面端像素鲸鱼，自动播放一次，点击空白重播；有消息后消失
- [ ] 右抽屉：环境（目录/分支/变更）、插件内容六区（空区隐藏、5 行折叠、单区重试、计划与待办状态）、工具（文件/终端/变更/统计）
- [ ] AppBar `⋮`：重命名、统计、终端（admin）、停止（running）、结束会话
- [ ] 插件页：admin 可确认后开关；非 admin 只读；受保护条目显示“电脑端管理”
- [ ] 抽屉打开时系统返回只关抽屉；再次返回才离开当前页
- [ ] 工作区、Git、diff、终端（admin）可用
- [ ] 320dp 与 2x 字体无 RenderFlex/裁切（含插件内容、模型选择、审批/提问、统计、终端）
- [ ] TalkBack：抽屉项、会话卡、设置开关、插件开关具名并朗读开关状态

### 网络与后台

- [ ] `adb reverse` / LAN 至少一条链路可用
- [ ] P2P、tsnet、Cloudflare 中至少验证本次改动涉及的路径
- [ ] 后台通知、审批动作、会话恢复符合改动范围
- [ ] 未验证项在发布记录中明确列出，不写成“已通过”

### 0.2.1 验收记录（2026-12-15）

| 项 | 结果 |
|---|---|
| 构建门禁 | ✅ `contract/validate.py`、宿主 114/114、`flutter analyze` 0 issue / 146 测试、Gradle 单测 + lint 通过 |
| 包体与签名 | ✅ 64,576,252 B，仅 `arm64-v8a`，v2+v3，证书 SHA-256 `9fe8eb77cc85434b61831e329770e92cbd7f73967068bd9d9e192daf63580498`，APK SHA-256 `d023d6323310deeb32e18c837fadc17a101ac42d8b7537f8ae0907729f2ab618`，`zipalign -c 4` 通过 |
| 资源/元数据 | ✅ `assets/legal/` 与像素鲸鱼图集存在；`aapt2 dump badging` 版本 `0.2.1 (3)` |
| 模拟器（x86_64 AVD，Android 15） | ✅ debug x86_64 安装、启动到配对页；置顶/取消置顶/归档/恢复在设备端验证并核对宿主 `workspace.json`；断线修复条、Plugins 开关、抽屉与 `⋮` 等由测试/前序同代码线验证 |
| TalkBack / 200% 字体 | ✅ `semantics_test.dart` 4 例与 `layout_test.dart` 2x 用例通过；未做真人 TalkBack 全程走查 |
| arm64 真机 / release 装机 | ⚠️ 未验证：本机只有 x86_64 AVD，arm64 release 报 `INSTALL_FAILED_NO_MATCHING_ABIS`；待真机补验 |
| CI | ⚠️ 首跑 contract/host/flutter 通过，android job 因 `setup-android` 的 `tools` 包失败；修复提交 `03ec7931` 待 `workflow` scope 推送后复验（方案 §15） |
| GitHub Release 资产 | ✅ `dsh-mobile-0.2.1-arm64-v8a.apk` 已上传，重新下载校验 SHA-256 与本地一致（方案 §15） |

## 10. 已知限制

- **Debug/Release 不能共存**：同一个 `dev.dsh.mobile`，签名不同；切换必须卸载并丢配对。未来可考虑 `.debug` 独立包名，当前未实现。
- **CI 不构建 release、无自动更新**：Actions 只跑测试与 lint；版本检查、下载、安装与签名均需手动完成。
- **仅 Android**：无 iOS 原生 App；平板仍是单列布局，未做双栏。
- **抽屉只覆盖根页面**：设置/工作区/终端等深页没有抽屉；边缘滑动打开被禁用，只用按钮。
- **模型选择在输入区**：`loadModels` 在宿主侧是异步的；选择器会跟随状态刷新，并在 12 秒未返回时提供“重试”（强制刷新）。
- **会话 → 工作区映射是启发式**：按 `sessionIds` 与 `cwd` 最长前缀匹配；未登记时右抽屉禁用“变更”并显示说明。
- **插件开关仅 admin**：受保护条目与移动网关自身条目只读；手机端不做插件安装/配置。
- **终端是轮询输出**：不是低延迟终端复用，`vim`/`top` 等全屏交互体验有限。
- **P2P 未做 ICE restart/弱网矩阵**：网络切换会重建隧道，期间可能短暂回退直连。
- **tsnet 不支持 MagicDNS**：只对 `100.64.0.0/10` 等地址走 SOCKS5。
- **minSdk 26**：理论支持 Android 8+，当前主要在 Android 16 模拟器/真机验证；旧 WebView/厂商后台策略未覆盖。
- **Release 历史尚短**：当前源码 `0.2.1 (3)`，发布记录必须自行维护，不能依赖应用商店。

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

| 文档 | 内容 |
|---|---|
| `README.md` | 项目入口、快速开始、目录与构建摘要 |
| `DSH-界面设计方案.md` | v3 信息架构：左/右抽屉内容、输入区模型与用量、插件清单/开关接口 |
| `DSH-移动端开发方案.md` | 总体架构、协议、传输、路线图与验收 |
| `DSH-插件开发文档.md` | Node 宿主插件集成与 v2 网关 |
| `DSH-插件集成方案-v4.md` | v4 传输与插件装配 |
| `contract/PROTOCOL.md` | v2 协议与端点 |
| `android/README.md` | Kotlin 模块、桥、配对、运行与深度实现笔记 |
| `flutter_ui/README.md` | Flutter 结构、状态导航、双抽屉、视觉与测试 |
| `LICENSING.md` / `THIRD_PARTY_NOTICES.md` | 许可证与第三方声明 |

## 13. 文档维护约定

- 版本号、包名、minSdk/targetSdk、ABI、签名方式变化时，必须同步更新本文 §1、§4、§5。
- 新增/删除构建任务、测试数量、golden 数量时，更新 §8。
- 任何“已验证/未验证”的结论都要带设备和日期；没有证据的路径写“未验证”。
- 不把密钥、配对串、真实设备 ID、宿主公网地址写进文档或提交记录。
- 本文与 `android/README.md` 冲突时，以 Gradle/Manifest/脚本的实际行为为准，并修文档。
