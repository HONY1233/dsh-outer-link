# DeepSeek Harness Android

DeepSeek Harness 的 Android 客户端。Flutter 是唯一前端（`FlutterMainActivity` 为 launcher），协议层仍是 Kotlin。协议是 `contract/` 里的 v1：设备凭据 + 每请求签名 + AES-256-GCM 信封，SSE 每帧单独加密。

> 当前源码版本 `0.5.6 (12)`，applicationId `dev.dsh.mobile`，minSdk 26 / targetSdk 36。APK 构建、签名、发布、安装与验收见 [`../DeepSeek-Harness-APK开发文档.md`](../docs/dev/DeepSeek-Harness-APK开发文档.md)；Flutter 结构见 [`../flutter_ui/README.md`](../flutter_ui/README.md)。
>
> Debug 与 Release 共用同一个 applicationId 但签名不同，不能互相覆盖安装；不要用卸载来切换，否则会丢 Android Keystore 中的配对凭据。

## 模块

| 模块 | 职责 |
|---|---|
| `core:model` | 契约 DTO（消息页 `kind` 并集、SSE `type` 并集、配对、设备） |
| `core:net` | E2EE 字节原语、签名请求、响应开箱、SSE、`DshApi`、配对串解析 |
| `core:tailnet` | 内嵌 tsnet 节点（gomobile AAR）、回环 SOCKS5、登录 URL 与状态 |
| `core:design` | DeepSeek Harness 令牌（4/8/12/16/20/28dp）、配色、排版、基础组件 |
| `app` | 配对、会话列表、对话（消息/上下文/工具卡/审批/提问/输入）、设置；手工依赖图 |
| `flutter_ui` | Flutter 前端（M2a）：配对入口、会话列表、对话、发送；只通过 bridge 拿明文视图模型 |

## Flutter M2a/M2b

- `FlutterMainActivity` 是 manifest 唯一 launcher，并接管 `dshpair://` 深链；Compose `MainActivity` 只剩无 UI 的旧通知转发壳，原生列表/对话/设置不再可达。
- 根导航是状态驱动：splash → 配对 → 空白对话页 ↔ 对话（v4）；对话是根状态，不是 Navigator route，已配对后始终落在 `ConversationScreen`，会话列表不再是首页。只有一个根 Scaffold：左抽屉承载品牌/电脑卡、新建会话、会话列表（工作区/已归档、搜索、筛选、置顶/归档/重命名）与插件/工作区/设置；右抽屉已移除，环境、插件内容与工具进入 `⋮ → 会话工具` Sheet，插件内容可打开应用内浮窗。设置、工作区、终端、Git Diff 保留返回箭头，不加抽屉。
- 抽屉/Sheet 打开时 Android 返回键先关闭；对话页再按一次才 `closeSession` 回到空白对话页（子会话先回父会话），空白页无抽屉时退出到桌面。边缘滑动打开已禁用，入口是 `☰` 按钮。
- 命令通道 `dev.dsh.mobile/bridge`，事件通道 `dev.dsh.mobile/state`；事件带 revision，状态整体替换。全量状态经 `StatePushThrottle` 合并到 ≤10Hz（首帧立即、尾部最新，revision 仅在推送时递增）。
- Flutter 不接触 `credential`/`deviceKey`，只拿 `baseUrl`、`instanceId`、`deviceName` 等展示字段。
- 已验证：会话列表、打开对话、历史/上下文/工具卡、发送并收到助手回复；Markdown（标题/强调/链接/代码块/任务列表/表格）在模拟器渲染；打开 Flutter 会话会启动 `StreamService`，回到列表会停止。
- 会话核心（Flutter；Compose 实现冻结）：列表搜索（宿主正文检索，未开索引时显式报错）、长按/标题重命名、停止当前回合、输入区模型 seat（两级模型/推理档位选择）、会话模式选择（空白首页与未开始会话可切换；发送首条消息后锁定；非管理员只读）。
- 插件页（Flutter，0.4.0）：按网关 / 官方插件 / 自己安装的插件分组，默认折叠可展开；插件包开关需管理员二次确认并调用 `setPluginBundleEnabled`；受保护/只读条目锁定；旧宿主无分组时平铺回退。
- 设置与抽屉（Flutter，0.4.0）：设置主页面收敛为「连接与线路 / 外观 / 已配对设备 / 关于」入口，线路/P2P/Tailnet/自动选路进入连接子页；左抽屉主机卡显示信号格、连接模式与延迟（`ConnectionSummary` 由 `SessionRepository` 派生，打开抽屉触发节流探测）。
- 会话模式与插件桥字段：`agentPresets`、`conversation.agentPreset/blank/selectingMode/modeError`、`connection`、`plugins[].protected`、`pluginGroups`；设备密钥与凭据仍不跨桥。模型目录在 0.2.3 宿主上经 `typertGateway` 的 `models.catalog` + `session/projections` 读取；目录异步到达时选择器跟随状态刷新，超时可强制重试。运行中发送用输入区的「排队 / 插话」分段（宿主 `queue`/`steer`；`auto` 在运行中实际也是排队）。
- 对话结构（Flutter v4）：连续助手文本/工具/上下文归入 `DshTurn`（已去掉左侧竖轨）；消息流去掉助手头像与日期分隔；工具卡按 `meta.kind` 分型（terminal 命令/失败行、diff 增删底色、search `path:line`、read 路径头、web 域名摘要、image 占位），头部收敛为单行标题与紧凑状态行。
- Flutter 视觉：`lib/glass.dart` 提供 G1 真玻璃（顶栏/输入栏/弹层/回到底部）、G2 磨砂卡（会话/工具/审批/提问/用户气泡/设置行）、G3 实心（代码/终端）；`DshBackdrop` 只铺一次静态环境光。设置→外观可切换「全玻璃 / 仅悬浮层 / 关闭」，选择存 `UiPrefs.glass_strength` 并在 `ready()` 读回；测试与 golden 用 `DshGlassPolicy.debugDisable` 走实心。
- 工具卡：v4 头部只保留标题、状态文字与摘要/路径；展开看完整输出、格式化参数与截断标记；运行/完成状态用矢量进度弧与勾选绘制。
- 工作区与附件（Flutter；Compose 实现已冻结）：新建会话时选择工作区（或默认目录）；只读工作区文件浏览（逐层目录 + 文本文件一页，越界路径由宿主拒绝）；输入框旁的 `+` 菜单提供图片/文件/电脑工作区文件——图片以 base64 内联进 prompt，其他文件先上传拿 `receiptId` 再随 prompt 发送；工作区文件由宿主原位读取并经 `fileUploads` 生成 receipt，字节不经过手机；历史消息里的图片点按按需读回并显示。输入框下方常驻用量条（上下文占用、token、缓存、回合/步数），会话打开与回合结束后刷新。
- 品牌与启动：Manifest 使用 `@mipmap/ic_launcher`（API 26+ adaptive，蓝紫渐变 + 白鲸，无 wordmark）。`FlutterMainActivity` 使用 `Theme.DshMobile.Splash`：API 31+ 由 `values-v31` 的 `windowSplashScreen*` 显示图标 splash，API ≤ 30 由 `launch_background` 显示整张卡片；`NormalTheme` 首帧后切回 `Theme.DshMobile`。Android 12+ 系统 splash 会在首帧后继续覆盖 Flutter，Activity 通过 `SplashScreen.setOnExitAnimationListener` 发 `systemSplashGone`（API ≤ 30 用 `onWindowFocusChanged`），Dart 收到后才开始播放启动页像素鲸鱼，并等它完整播完一遍（2× 速度、主题蓝，约 2.85s）且根状态就绪后才进入主页面；reduced-motion 或图集加载失败直接放行，动画另有 8 秒兜底。Flutter 启动页（`SplashScreen`）同时显示 `DeepSeek Harness / 移动控制台` wordmark、连接 spinner；原静态卡片保留为 API ≤ 30 窗口背景与资源。v4 空白首页不再显示像素鲸鱼。资源由 `tools/generate_branding.mjs` 生成。
- 多电脑（Flutter；Compose 实现已冻结）：Keystore 加密的凭据库支持同时保存多台电脑并记住当前电脑；左抽屉当前电脑卡片与会话列表主机行可打开切换/改名/删除；别名只存本机，删除当前电脑会自动切到最近使用的另一台，删除最后一台才回到配对页。「添加电脑」进入同一配对页（可返回），扫码/粘贴配对串后不会丢掉原电脑。同一宿主重新配对会替换旧凭据，不会留下两行。
- 韧性：打开的会话写入 `OpenSessionStore`，进程被系统回收后（含 `StreamService` 因 `START_STICKY` 以空 intent 重建）重新打开 App 会直接回到该会话；`StreamService` 的常驻通知也能从保存的会话恢复。审批通知带「拒绝 / 允许一次」两个动作（未导出的 `ApprovalActionReceiver`），锁屏可见（`VISIBILITY_PUBLIC`），动作直接走仓库的 `answerApproval`，进程刚重启时会等待会话恢复后再提交。
- v4 顶栏：根会话为 `☰ / 标题 / ⋮`，子会话保留返回箭头；`⋮` 提供重命名、会话工具、插件浮窗、停止（running）、结束会话。空白页只有悬浮 `☰`、品牌与输入卡。
- 启动页（Flutter）：像素鲸鱼图集（`assets/branding/pixel_whale_atlas.webp`，137 帧/5.7s/24fps）2× 速度完整播放一遍（约 2.85s）后再进入；v4 空白对话页不显示鲸鱼，`disableAnimations` 下不播放且立即完成启动门控。点阵按 alpha/半径分桶批量绘制，图集缺失时静默跳过并立即释放启动门控。
- Git / 统计 / 终端（Flutter；Compose 实现已冻结）：对话页 `⋮ → 会话工具` Sheet 打开会话统计与终端；工作区浏览顶部「Git」看分支/工作区计数/最近提交，文件页「差异」可在未暂存/已暂存之间切换。统计读宿主投影（`sessionStats`/`tokenUsage`/`contextPressure`），手机不重算；终端是**管理员专属**，用宿主用户权限跑在会话目录，输出由宿主剥离 ANSI 后按 `after` 轮询，返回/关闭即 `DELETE` 宿主进程。终端 transcript 通过一次性 `terminalOutput` 推送（`reset` 表示整段替换），不塞进每个 state 事件；离开会话、切换电脑、删除电脑都会停轮询并关闭宿主终端。
- 插件内容与浮窗（Flutter；v4 从右抽屉迁移到 `⋮ → 会话工具` Sheet）：宿主 `GET /api/mobile/v1/sessions/{id}/plugin-content` 聚合官方五区（交付物/子智能体/共享任务/后台任务/计划与待办），未适配插件以“其他插件数据”（第六区）显示脱敏 JSON；空区隐藏、每区计数与 5 行折叠、单区失败可重试；打开抽屉拉取、运行中 3 秒刷新、展开后台任务输出按 1 秒增量（宿主 `readAt` 不推进模型游标），停止按钮两次点击确认。交付物文本/图片内嵌预览，其他文件写入 `cache/deliverables/` 后经 `FileProvider`（authority `${applicationId}.fileprovider`，仅该目录）交给系统应用。子智能体行打开子会话并保留父栈，一次性/外部子会话只读并显示提示条，系统返回先回父会话。宿主配置 `webUi.url` 时会话工具 Sheet 底部出现“电脑 Web 面板（实验）”，由原生 `ui.WebPanelActivity` 加载完整 Web UI：只允许同源导航、无 JS bridge、拒绝文件选择/下载/权限请求，退出时清 cookie/storage/cache；未配置则入口隐藏，宿主不推导回环地址。
- 审批/提问卡已在真实宿主跑通：Flutter 新建会话 → `ask_user_question` 实时提问 → 选 Blue 提交 → 工具 `ok`；另触发 sandbox 升级审批 → 允许一次 → `bash · ok · dsh-approval-test`。widget 测试同时断言 `answerApproval`/`answerQuestion` 参数。
- 设置页支持管理员切换设备作用域（viewer/operator/admin，需二次确认撤销）；系统返回键回到会话列表；`FlutterMainActivity` 自己会请求通知权限。
- 设置页「线路」：配对 payload 的 `urls` 全部保存为候选；支持添加/移除、并发探测 `/health`（显示可达与延迟）、点击切换。切换会清空会话/设备缓存并按新 origin 重拉。已验证多线路（LAN/`mobile-ingress` 等）间的探测、切换与会话/SSE 重拉。
- 线路模型：`Line{url,name,transport,source}`（`core:model/Lines.kt`），最多 16 条；旧 `altUrls` 加载时迁移成 `source=pair`。宿主通过 `capabilities.lines` 下发 `source=host` 的运行时线路（当前是 Cloudflare），手机只读显示（锁图标），不能改名/删除/排序；`transport` 目前只支持 http。添加对话框可填名称。
- 宿主线路在启动、回前台、探测前重新拉取；Flutter 通过 `appResumed` 触发，Compose 的 `MainActivity.onResume` 已不再参与导航。
- 自动选路：启动、回前台、网络变化都会并发探测；当前线路可达则保持，否则切到首个可达线路。SSE 连续失败 2 次（约 3.5 秒）自动探测并切换后重放历史。手动选择会关闭自动开关。已验证“首选线路不可达时冷启动自动切回可达线路”。
- Markdown 链接经 Kotlin 校验后交给系统浏览器，只放行 http(s)。
- Flutter 内配对：`scanPairQr` 通过 `startActivityForResult` 拉起 `ui.QrScanActivity`（复用 CameraX/ZXing），取消按普通结果处理；深链 `dshpair://` 由 `FlutterMainActivity` 交给 `DshBridge`，冷启动先用 `ready()` 重放缓冲链接。模拟器用 189 字符深链完成配对（模拟器无相机，只验证到扫码预览）。
- 深链/通知路由：`UiPrefs.target()` 恒为 `FlutterMainActivity`；`StreamService`/`InteractionAlerts` 的 PendingIntent 直达 Flutter，旧通知由无 UI 的 `MainActivity` 转发。launcher 与 `dshpair://` 都已切到 `FlutterMainActivity`。
- Flutter 3.50.3 的 Gradle 插件要求 Gradle 9.3.1 / AGP 9.1.1 / Kotlin 2.4.10；当前宿主仍在 8.13 / 8.7.3 / Kotlin 2.0.21，因此构建必须带 `-PskipDependencyChecks=true`。插件没有把生成的 assets 注册进 AGP 8.7 的 variant，`app/build.gradle.kts` 里加了 `syncFlutterAssets*` 显式拷贝；升级 AGP 后可删。
- Android 16 模拟器上 Impeller/GLES 黑屏，Manifest 暂时关闭 Impeller；真机可再打开验证。

## 内嵌 Tailnet

- `android/local-maven/dev/dsh/tailnet/tailnet/1.0.0/tailnet-1.0.0.aar` 由 `android/tailnet-go` 用 gomobile 生成（`android/amd64,android/arm64`），以 `dev.dsh.tailnet:tailnet:1.0.0` 从仓库内本地 Maven 引入；源码和重建命令见该目录 README。
- 设置页「内嵌 Tailnet」开关启动 userspace 节点；不建 VpnService、不接管整机。首次启动等浏览器授权，设置页显示「打开 Tailscale 登录页」。
- 线路里填宿主的 tailnet 地址（`http://100.x.y.z:3090`，或 ingress 的 tailnet 端口）。只有 host 落在 `100.64.0.0/10` / `fd7a:115c:a1e0::/48` 时 OkHttp 才走本机 SOCKS5；MagicDNS 名称暂不支持（OkHttp 会先本地解析）。
- 节点身份保存在 `filesDir/tailnet`，解配不删除；节点名 `dsh-phone-<deviceId 后 8 位>`。
- AAR 约 31 MB（含 x86_64/arm64 两个 `libgojni.so`）；debug APK 只打包 x86_64（约 23 MB），release 只打包 arm64。

## 构建

WSL 里的工具链不在 PATH，先加载统一环境：

```sh
cd /path/to/dsh-mobile
source tools/env.sh
tools/build-android.sh                 # 默认 :app:assembleDebug
tools/build-android.sh :app:lintDebug
```

等价的原生命令（Flutter 版本检查是必须绕过的，见上）：

```sh
cd /path/to/dsh-mobile/android
./gradlew :app:assembleDebug -PskipDependencyChecks=true
./gradlew :app:testDebugUnitTest -PskipDependencyChecks=true
./gradlew :core:net:testDebugUnitTest -PskipDependencyChecks=true
./gradlew :app:lintDebug -PskipDependencyChecks=true
```

`local.properties` 已指向本机 SDK；换机器时改它或设置 `ANDROID_HOME`。

Debug 构建默认只打包 `x86_64`（模拟器），当前约 125 MB；真机 debug 加 `-PdshDebugAbi=arm64-v8a`。Release 只打包 `arm64-v8a`。Debug APK 里的 Flutter 资源路径必须是 `assets/flutter_assets/…`，缺了会表现为 Flutter 黑屏且 Dart isolate 为空。

Release 构建：

```sh
# 生产签名：复制 keystore.properties.example，或设置 DSH_RELEASE_* 环境变量。
# 未配置签名时产物为 app-release-unsigned.apk（仅用于冒烟）。
DEF=$(printf %s 'DSH_SOURCE_URL=https://github.com/your-org/dsh-mobile' | base64 -w0)
./gradlew :app:assembleRelease -PskipDependencyChecks=true -Pdart-defines="$DEF"
# 产物：app/build/outputs/apk/release/app-release.apk（约 60 MB）
```

`DSH_SOURCE_URL` 会显示在设置→关于，并供 AGPL §6 的 Corresponding Source 使用；源码里没有内置默认值，发布构建必须通过上面的 Dart define 传入真实地址。Gradle 会自动把 `android/LICENSE` 与根目录 `THIRD_PARTY_NOTICES.md` 拷进 APK 的 `assets/legal/`，设置页可直接阅读。签名、`apksigner`/`zipalign` 核验和发布验收清单见 [`../DeepSeek-Harness-APK开发文档.md`](../docs/dev/DeepSeek-Harness-APK开发文档.md)。

`app/build.gradle.kts` 固定 `ndkVersion = 28.2.13676358`，否则 AGP 不会剥离 Flutter release 引擎的调试符号（解压后 `libflutter.so` 会从 11 MB 膨胀到 162 MB，APK 从 60 MB 涨到 228 MB）。gomobile AAR 发布为本地 Maven 模块后，lint 能正常建模依赖：`lintDebug` 与 release 的 `lintVitalRelease` 都通过（0 error；warning 数随 AGP 版本变化，不设门禁）。`syncFlutterAssets*` 同时被声明为对应 variant 的 lint 任务依赖，避免 lint 模型与资产拷贝竞态。签名配置只从 `android/keystore.properties` 或环境变量读取，仓库内不保存密钥。

Flutter 自身检查和测试：

```sh
cd /path/to/dsh-mobile/flutter_ui
flutter analyze
flutter test            # 209/209：模型两级选择器/插件页/排队插话/bridge/Markdown/待办卡/配对页/设置/线路/自动选路/会话搜索改名/置顶归档恢复/计划与待办/断线缺口修复/TalkBack 语义/工作区与附件/多电脑/统计终端 Git/玻璃三档/回合轨与工具分型/流式 Markdown 节流/本地搜索与吸顶分区/入场动效/关于与许可证/v4 空白对话页/左抽屉会话列表/会话工具 Sheet/插件浮窗/矢量动效/输入区两行卡与用量单行页脚/启动页完整播放门控/390dp+320dp 与 2x 布局/会话模式/插件分组/设置子页/抽屉信号/12 张 golden
# 视觉改动后重新生成：flutter test --update-goldens test/golden_test.dart
```

## 测试

- **跨端向量**：`core:net` 的 `E2eeVectorTest` 直接读 `host-plugin/test/vectors/e2ee-vectors.json`，逐字节对齐宿主实现。
- **真实宿主集成**：先签发一张一次性票据，再跑：

```sh
cd /path/to/dsh-mobile
URI=$(node tools/pair.mjs new --instance dev4001 --url http://127.0.0.1:3090)
cd android
DSH_PAIR_URI="$URI" ./gradlew :core:net:testDebugUnitTest \
  --tests '*DshApiIntegrationTest*' -PskipDependencyChecks=true
```

覆盖：capabilities → 配对 → 会话列表 → 消息页 → SSE baseline → 设备列表 → 自我撤销。测试结束会撤销它自己配对的设备。

## 运行

模拟器/真机均可。**不要用 `10.0.2.2:3090`**：开发宿主只监听 `127.0.0.1`，且 DeepSeek Harness Web 会以
`403 forbidden` 拒绝非本机 Host 头（响应不是 JSON，App 只能显示“请求失败”）。统一先做端口反向映射：

```sh
$ANDROID_HOME/platform-tools/adb reverse tcp:3090 tcp:3090
# 配对串里的地址用 http://127.0.0.1:3090
node tools/pair.mjs new --instance dev4001 --url http://127.0.0.1:3090
```

真机走 USB 时同样适用；走 LAN 则需要宿主改为监听 `0.0.0.0` 并把访问地址加入 DeepSeek Harness 的 Host 允许列表。

```sh
$ANDROID_HOME/platform-tools/adb install -r app/build/outputs/apk/debug/app-debug.apk
$ANDROID_HOME/platform-tools/adb shell am start -n dev.dsh.mobile/.FlutterMainActivity
```

WSL 里启动无窗口模拟器需要 KVM 权限。若已 `usermod -aG kvm` 但当前 shell 尚未重登，可用
`sg kvm -c '…'` 临时取得组权限：

```sh
sg kvm -c "$ANDROID_HOME/emulator/emulator -avd zcode_test -no-window -no-audio -gpu swiftshader_indirect"
```

软件模拟（`ANDROID_I_WANT_MY_TCG=yes`）实测不可用：QEMU 线程会挂起并被看门狗杀掉。

## 配对

宿主签发：

```sh
node tools/pair.mjs new --instance dev4001 --url http://127.0.0.1:3090
```

把输出的 `dshpair://…` 粘贴到 App，点「扫码配对」扫它的二维码，或直接点开链接（Manifest 注册了
`dshpair` scheme；App 已在前台时也会处理）。票据 120 秒、一次性；配对串里没带地址时手动填宿主地址。

扫码用 CameraX 取景 + ZXing core 解码（`camera-* 1.4.1`、`zxing:core 3.5.3`，均为 Apache-2.0），
只接受 `dshpair://` 前缀，其他二维码继续扫描。首次进入请求相机权限；拒绝后可以直接返回粘贴配对串。
解码在分析线程上直接读 CameraX 的 Y 平面（支持带 padding 的 rowStride），QR 的定位图案使旋转不影响识别；
不再打包 ML Kit 模型，release APK 因此少了约 6 MB。模拟器的 `hw.camera.back=emulated` 取景可能是
黑屏（没有可拍的场景），解码本身由设备端 instrumented test 覆盖：

```sh
./gradlew :app:connectedDebugAndroidTest \
  -Pandroid.testInstrumentationRunnerArguments.class=dev.dsh.mobile.QrDecodeTest \
  -PskipDependencyChecks=true
```

它用 ZXing 现场生成二维码并转成 Y 平面，交给生产用的 `QrDecoder`，断言取回原串；另一条断言非 `dshpair://` 内容被忽略。

### 局域网发现

`LanDiscovery.kt`（`NsdManager` 浏览 `_dsh-v2._tcp`，只接受 TXT 里 `proto=2` 的 v2 宿主）通过 `DshBridge` 提供给 Flutter 配对页的“发现局域网宿主”入口，选中结果只预填宿主地址；原生 Compose 配对界面保留同一能力。**发现也不配对**：票据仍要扫码或粘贴。宿主必须是
统一 v1 网关绑定在局域网地址上（`DSH_DEV_HOST=<LAN IP> tools/dev.sh restart`）；宿主监听 `127.0.0.1` 时不会广播，
App 会提示检查同一局域网/绑定地址。旧版 `_dsh-mobile._tcp` 属于上游 0.5.x，不会出现在列表里。

设备端测试会先向 Android 的 NSD 注册一个 `_dsh-v2-test._tcp` 服务，再用 App 的浏览器解析并断言 TXT、
端口和 URL；模拟器上需要先连上虚拟 AP（`cmd wifi connect-network AndroidWifi open`）：

```sh
./gradlew :app:connectedDebugAndroidTest \
  -Pandroid.testInstrumentationRunnerArguments.class=dev.dsh.mobile.LanDiscoveryTest \
  -PskipDependencyChecks=true
```

设置页「删除这台电脑的配对」会先尽力向宿主撤销当前设备凭据（`DELETE /api/mobile/v1/devices/{deviceId}`，2.5 秒超时；走 P2P/Tailnet 时先等撤销请求再拆线路），离线也不阻塞本地解配；其他已配对电脑不受影响。

设备凭据用 Android Keystore 的 AES-256-GCM 加密后存 SharedPreferences，换机/清除应用数据即失效。

## 前台服务与通知

打开会话时启动 `StreamService`（`dataSync` 前台服务 + 常驻通知），离开 App 后进程与 SSE 连接继续存活；通知点回直接打开该会话。Android 13+ 首次启动会请求通知权限。

审批/提问到达时，若 App 不在前台，会通过独立的高优先级通知通道（`dsh-actions`）提醒，点开直达会话的待办卡片；单项审批可在通知（含锁屏）上直接「拒绝 / 允许一次」，多项合并成一条，回到 App 即清除。退到后台时仍存在的待办也会补发提醒。

设备作用域为 `admin` 时，会话列表右上角出现「+」：按宿主默认目录新建会话并直接打开；`operator` 看不到该入口（宿主同样会拒绝）。作用域来自 `GET /devices` 的 `current` 行，每次刷新会话列表时同步。

限制：`START_STICKY` 只覆盖系统回收后重建；用户在设置里「强行停止」或手动划掉后 Android 不会自动拉起，下次启动 App 才会按 `OpenSessionStore` 恢复会话。

## Markdown

助手消息按块渲染：标题、段落、粗体/斜体、行内代码、围栏代码块（带语言标签）、有序/无序列表、任务列表（`- [ ]` / `- [x]`）、引用、分隔线、管道表格、可点击链接；`&#…;` 数字实体与常用命名实体会解码。未识别的语法按原文显示，用户消息保持纯文本。实现在 `core:design` 的 `Markdown.kt`，解析器有 JVM 单测（`:core:design:testDebugUnitTest`）。

## 目前未做

- 单抽屉没有边缘滑动打开（避免与系统返回手势竞争），只用按钮；会话 → 工作区按 `sessionIds` / `cwd` 最长前缀匹配，未登记时会话工具 Sheet 禁用“变更”并提示；插件面板只原生等价官方六区（计划区是清单视图，不是完整计划编辑器），其余插件面板需用会话工具 Sheet 底部的实验 Web 面板（完整 Web UI，无逐面板深链）；不做时间线面板，自动化任务仅占位。见 [`../DeepSeek-Harness-界面设计方案.md`](../docs/archive/DeepSeek-Harness-界面设计方案.md)
- Debug/Release 共用 `dev.dsh.mobile` 但签名不同，不能并存或互相覆盖；切换需卸载并丢配对，尚未拆 `.debug` 包名
- CI 覆盖契约夹具、宿主测试、Flutter analyze/test、Android 单测与 lint（`.github/workflows/ci.yml`）；release 构建与签名仍需本地 `DSH_RELEASE_*`，见 `../DeepSeek-Harness-APK开发文档.md`
- 应用内自动更新未做
- 局域网零接触配对（宿主确认后免扫码；目前发现只预填地址，票据仍走扫码/粘贴）
- 文件浏览只读（无上传到工作区、无编辑/删除）；单页上限 1000 行/1 MiB，二进制只报错不预览
- Git 只读：不做 add/commit/push/stash；diff 只按单文件（未暂存/已暂存可切换），200 KiB 上限
- 终端需要设备作用域为 admin（宿主拒绝 operator），且用宿主用户权限运行；输出是轮询的，不是低延迟终端复用，交互式全屏程序（vim/top）体验有限
- 有“加载更早”，但未做双向无限滚动
- P2P 已作为持久线路：统一 v1 HTTP/SSE 经本地 IPv4 loopback 代理进入 DataChannel；5s 心跳/15s 超时回退、10s 自动重试。信令 `hello` 携带 ICE 服务器与 `relayOnly`，客户端等 `hello` 后再发 offer；`RELAY` 策略下经内嵌 TURN（TCP）走通。默认网络变化（`onAvailable`）会关闭并重建隧道，重协商期间短暂回退直连。ICE restart、弱网矩阵未做
- 审计日志

设备作用域可在设置页调整（只读/操作员/管理员），但宿主只允许 **admin 设备** 修改他人权限，而当前配对流程签发的设备默认 `operator`——要试用该入口，需先由宿主侧把一台设备提升为 admin。

## 许可证

客户端（`android/` 与 `flutter_ui/`）以 **AGPL-3.0-only** 发布，见本目录 `LICENSE` 与仓库根 `THIRD_PARTY_NOTICES.md`。

发布前必须：

- 用上面的 `DSH_SOURCE_URL` 传入真实源码仓库地址（设置→关于可见）；
- 配置生产签名（`keystore.properties` 或 `DSH_RELEASE_*`）；
- `LICENSE` 与第三方声明已由构建自动打进 APK，设置页“开源许可证/第三方声明”可读。
