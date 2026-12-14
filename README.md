# DSH Mobile

DSH 的 Android 客户端与宿主插件。**Flutter 是唯一用户前端**，Kotlin 负责协议、E2EE、凭据、P2P、前台服务与平台能力，Node 插件作为宿主侧 v2 网关。

当前源码版本：`0.1.0 (1)`，applicationId `dev.dsh.mobile`，minSdk 26 / targetSdk 36。APK 构建、签名、发布与验收的完整说明见 **[`DSH-APK开发文档.md`](DSH-APK开发文档.md)**。

## 形态

这不是 WebView 套壳：

- `FlutterMainActivity` 是唯一 launcher，并接管 `dshpair://` 深链；原生 Compose 只保留无 UI 的兼容转发壳。
- Flutter 直接渲染会话列表、对话、Markdown、审批/提问、工作区、设置和终端。
- Kotlin 通过 `dev.dsh.mobile/bridge` / `dev.dsh.mobile/state` 提供明文视图模型；设备密钥与配对凭据不跨桥。
- 宿主侧 Node 插件提供 v2 网关、会话投影、工作区、P2P 信令和 Cloudflare/Tailscale 线路。

## 架构

```text
Flutter UI (flutter_ui/)
    │  MethodChannel / EventChannel（只传展示字段）
Kotlin core (android/)
    ├─ core:net        E2EE、签名请求、SSE
    ├─ core:model      v2 DTO
    ├─ core:tailnet    内嵌 tsnet（gomobile AAR）
    └─ app             Flutter 宿主、Keystore、扫码、通知、前台服务
    │  v2 HTTPS/SSE + E2EE（LAN / P2P / tsnet / Cloudflare）
Node host plugin (host-plugin/)
    └─ DSH v2 网关、会话、工作区、P2P 信令
```

## 目录

| 路径 | 内容 |
|---|---|
| `android/` | Android 工程：Kotlin 协议/网络核心、Flutter 宿主、扫码、前台服务 |
| `flutter_ui/` | Flutter 前端：会话、对话、抽屉、Markdown、审批/提问、设置、工作区、终端 |
| `host-plugin/` | 宿主侧 Node 插件：v2 网关、会话、工作区、P2P 信令、线路 |
| `contract/` | v2 协议文档、OpenAPI 与测试夹具 |
| `gateway/` | 早期 Go 网关（归档参考，已被 Node 插件取代） |
| `tools/` | 本地工具链、构建与配对脚本 |
| 根目录 `DSH-*.md` | 总体方案、插件文档、APK 开发文档 |

## 快速开始

### 1. 工具链

```sh
cd /home/user/DSH
source tools/env.sh
```

需要 Android SDK 36、NDK `28.2.13676358`、JDK 17+、Flutter 3.50.3、Node.js 24。首次构建在 `android/local.properties` 写入 `sdk.dir=...`（或设置 `ANDROID_HOME`）；该文件与签名配置都被 git 忽略。

### 2. 启动宿主

按 [`host-plugin/README.md`](host-plugin/README.md) 安装/加载宿主插件，或使用开发脚本：

```sh
cd /home/user/DSH
tools/dev.sh start
tools/dev.sh status
tools/dev.sh smoke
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

> 不要卸载应用：设备凭据在 Android Keystore 中，卸载/清数据会丢失配对。Debug 与 Release 共用 `dev.dsh.mobile` 但签名不同，不能互相覆盖安装。

### 4. 连接宿主

```sh
adb reverse tcp:3090 tcp:3090
node tools/pair.mjs new --instance dev4001 --url http://127.0.0.1:3090
```

把输出的 `dshpair://...` 扫码或粘贴到 App。**不要用 `10.0.2.2:3090`**：开发宿主只监听 `127.0.0.1`，DSH Web 会对非本机 Host 返回 403。LAN 场景需要宿主绑定局域网地址并把访问来源加入 Host 允许列表。

## 构建与发布

```sh
source tools/env.sh

# 生产签名：android/keystore.properties 或 DSH_RELEASE_* 环境变量
./tools/build-android.sh :app:assembleRelease

# 覆盖“关于”页源码地址
DEF=$(printf %s 'DSH_SOURCE_URL=https://github.com/your-org/dsh-outer-link' | base64 -w0)
./tools/build-android.sh :app:assembleRelease -Pdart-defines="$DEF"
```

产物：`android/app/build/outputs/apk/release/app-release.apk`（arm64，约 60 MB）。`LICENSE` 与 `THIRD_PARTY_NOTICES.md` 会自动打进 `assets/legal/`，设置 → 关于可阅读。

签名、`apksigner` / `zipalign` 核验、ABI/体积检查、装机验收清单见 [`DSH-APK开发文档.md`](DSH-APK开发文档.md) §5、§9。

## 界面现状

- 根导航：splash → 配对 → 会话列表 ↔ 对话；对话是根状态，不是 Navigator route。
- **左抽屉**：品牌头 + 当前电脑卡、新建会话（admin）、全局面板（插件页 / 自动化任务占位）、工作区过滤、底部设置。
- **右抽屉**（仅对话页）：当前会话环境（目录/分支/变更）与工具（文件/终端/变更/统计）；会话操作在 AppBar `⋮`。
- 抽屉只挂在两个根页面；设置、工作区、终端、Git Diff 保留返回箭头。
- 系统返回键先关抽屉；对话页再按一次才回会话列表。
- **输入区**：输入框右侧模型 seat（两级 Sheet：模型/推理等级，支持搜索与档位）、下方常驻上下文用量（可点开明细）；`+` 菜单提供图片、手机文件、电脑工作区文件三种来源；运行中且有草稿显示“排队 / 插话”。
- **空会话背景 / 启动动画**：桌面端官方像素鲸鱼（137 帧点阵图集）在空白会话下自动播放一次，点击空白重播；启动页以 2× 速度循环播放同一动画。有消息后移除，reduced-motion 下不播放。
- 视觉使用 `DshGlass` G1/G2/G3，测试与 golden 走实心模式。
- 品牌：蓝底白鲸 adaptive 桌面图标；API 31+ 系统图标 splash → Flutter 像素鲸鱼启动页（约 0.9 秒最短展示，可循环）。源图与生成脚本在 `design/branding/`、`tools/generate_branding.mjs`。

> 完整信息架构与验收见 [`DSH-界面设计方案.md`](DSH-界面设计方案.md)（v3，已实现）。

## 测试

```sh
cd flutter_ui && flutter analyze && flutter test
cd ../host-plugin && npm test
cd ../android && ./gradlew :app:testDebugUnitTest :app:lintDebug -PskipDependencyChecks=true
```

当前 Flutter 基线：**120 个测试**，10 张 golden（pair/sessions/sessions_left_drawer/plugins/conversation/conversation_left_drawer/conversation_right_drawer/pixel_whale/splash/settings），布局覆盖 390×844 @2x 与 320×640。宿主插件 98 个测试。视觉改动后：

```sh
cd flutter_ui
flutter test --update-goldens test/golden_test.dart
```

`core:net` 的跨端加密向量直接读取 `host-plugin/test/vectors/e2ee-vectors.json`；真实宿主集成测试命令见 `android/README.md`。仓库当前未配置 CI，发布前必须本地跑完门禁。

## 安全底线

- 设备密钥只存在 Android Keystore；配对凭据不跨 Flutter bridge、不写日志。
- 业务载荷每请求签名 + AES-256-GCM；SSE 每帧加密。
- 终端、新建会话、设备作用域修改需要 admin，宿主最终拒绝越权请求。
- tsnet 是 userspace 节点 + 回环 SOCKS5，不建 VpnService、不接管整机流量；P2P 不使用 MQTT。
- 不要把开发宿主无确认地暴露到公网/Tailnet；临时隧道用完关闭。
- 正式签名密钥只放在仓库外，至少离线备份两份。

## 文档索引

| 文档 | 内容 |
|---|---|
| [`DSH-APK开发文档.md`](DSH-APK开发文档.md) | **APK 构建、签名、发布、安装、验收、安全、排障** |
| [`DSH-界面设计方案.md`](DSH-界面设计方案.md) | **v3 信息架构：左抽屉（新建/面板/工作区）、右抽屉（环境/工具）、输入区模型与用量** |
| [`DSH-移动端开发方案.md`](DSH-移动端开发方案.md) | 总体架构、协议、传输、路线图 |
| [`DSH-插件开发文档.md`](DSH-插件开发文档.md) | Node 宿主插件集成与 v2 网关 |
| [`DSH-插件集成方案-v4.md`](DSH-插件集成方案-v4.md) | v4 传输与插件装配 |
| [`android/README.md`](android/README.md) | Kotlin 模块、Flutter 宿主、配对、运行细节 |
| [`flutter_ui/README.md`](flutter_ui/README.md) | Flutter 结构、状态导航、双抽屉、视觉与测试 |
| [`contract/PROTOCOL.md`](contract/PROTOCOL.md) | v2 协议与端点 |
| [`LICENSING.md`](LICENSING.md) | 许可证说明 |

## 许可证

客户端（`android/`、`flutter_ui/`）为 **AGPL-3.0-only**，全文见根目录 `LICENSE`；目录级说明见 `LICENSING.md`，第三方声明见 `THIRD_PARTY_NOTICES.md`。`host-plugin/`、`gateway/`、`contract/` 的授权状态见 `LICENSING.md`。
