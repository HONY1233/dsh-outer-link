# DSH Mobile

DSH 的 Android 客户端与宿主插件。Flutter 是唯一用户前端，Kotlin 负责协议、E2EE、凭据、P2P、前台服务与平台能力，Node 插件作为宿主侧 v2 网关。

## 目录

| 路径 | 内容 |
|---|---|
| `android/` | Android 工程：Kotlin 协议/网络核心、Flutter 宿主、二维码扫描、前台服务 |
| `flutter_ui/` | Flutter 前端：会话列表、对话、Markdown、审批/提问、设置、工作区、终端 |
| `host-plugin/` | 宿主侧 Node 插件：v2 网关、会话、工作区、P2P 信令、Cloudflare/Tailscale 线路 |
| `gateway/` | 早期 Go 网关（归档参考，已被 Node 插件取代） |
| `contract/` | v2 协议文档、OpenAPI 与测试夹具 |
| `tools/` | 本地构建与配对脚本 |

## 构建 App

```sh
# WSL/Linux：JDK、Android SDK、Flutter 都在 tools/env.sh 里
source tools/env.sh
./tools/build-android.sh :app:assembleDebug
# 真机 debug：
# ./tools/build-android.sh :app:assembleDebug -PdshDebugAbi=arm64-v8a
```

首次构建需在 `android/local.properties` 写入 `sdk.dir=...`（或设置 `ANDROID_HOME`）；该文件与签名配置都被 git 忽略。安装后通过 `adb reverse tcp:3090 tcp:3090` 或局域网地址连接宿主。更完整的调试、配对与网络说明见 `android/README.md`。

## 发布构建

生产签名放在仓库外，通过 `android/keystore.properties` 或 `DSH_RELEASE_*` 环境变量提供；不要把 keystore 或密码提交到仓库。

```sh
source tools/env.sh
./tools/build-android.sh :app:assembleRelease
# 产物：android/app/build/outputs/apk/release/app-release.apk
```

`LICENSE`、`THIRD_PARTY_NOTICES.md` 会由构建自动打进 APK，设置 → 关于可阅读。源码地址默认指向
<https://github.com/your-org/dsh-outer-link>，可在发布时用 base64 编码的 `DSH_SOURCE_URL`
Dart define 覆盖。

## 测试

```sh
cd flutter_ui && flutter analyze && flutter test
cd ../host-plugin && npm test
cd ../android && ./gradlew :app:testDebugUnitTest :app:lintDebug -PskipDependencyChecks=true
```

## 许可证

客户端（`android/`、`flutter_ui/`）为 **AGPL-3.0-only**，全文见根目录 `LICENSE`；目录级说明见 `LICENSING.md`，第三方声明见 `THIRD_PARTY_NOTICES.md`。
