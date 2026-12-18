# Third-Party Notices

本文件覆盖 **`android/` 与 `flutter_ui/`**（AGPL-3.0-only）。
`host-plugin/`、`gateway/`、`contract/`、`docs/` 是独立程序，不在本文件的授权范围内。

## 上游与协议来源

| 项目 | 许可证 | 关系 |
|---|---|---|
| [WNLUO/dsh-mobile-plugin](https://github.com/WNLUO/dsh-mobile-plugin) | MIT | 移动 API 契约、协议设计与扩展机制参考；本客户端按契约独立实现 |
| `dsh-outer-link`（自维护二改分支） | MIT | 早期客户端代码来源之一 |

上游 MIT 代码的版权声明继续有效；本客户端没有把上游代码重新授权为 AGPL 以外的条款。

## 运行时依赖

| 组件 | 版本 | 许可证 | 说明 |
|---|---|---|---|
| Flutter SDK / Engine | 3.50.x | BSD-3-Clause | Flutter 与 Dart 作者版权 |
| `material_ui`（Flutter Material 库） | 1.14.0 | BSD-3-Clause | Flutter 作者版权 |
| `markdown` | 7.4.0 | BSD-3-Clause | Dart 项目作者版权 |
| `morphnext` | 0.8.0 | MIT | KickNext；纯 Flutter 图标轮廓形变，无原生库 |
| `cupertino_icons` | 1.0.9 | MIT | Vladimir Kharlampidi |
| AndroidX / Jetpack Compose / CameraX | 按 `libs.versions.toml` | Apache-2.0 | Google / AndroidX |
| Kotlin / kotlinx.serialization | 按 `libs.versions.toml` | Apache-2.0 | JetBrains |
| OkHttp | 4.12.0 | Apache-2.0 | Square |
| ZXing core（扫码解码 + 设备端测试） | 3.5.3 | Apache-2.0 | ZXing authors |
| `io.github.webrtc-sdk:android` | 150.7871.10 | BSD-3-Clause | WebRTC project authors |
| `libtailnet.aar`（tsnet / Tailscale） | 见 `android/tailnet-go` | BSD-3-Clause | Tailscale Inc. |
| Go 运行时（AAR 内） | 1.27.x | BSD-3-Clause | The Go Authors |
| Node.js 内置运行时（`:engine` AAR） | 24.22.1 | MIT | Node.js contributors；Android 构建来自 `fogtape/nodejs-mobile` 24.22.1-0 配方（MIT），完整许可证随 `legal/LICENSE.node.txt` 打包，Node 二进制内含 V8/OpenSSL/ICU 等按其上游许可证分发 |

## 已知非自由依赖（发布阻断项）

无。扫码已从 `com.google.mlkit:barcode-scanning` 换成 CameraX 取景 + ZXing core（Apache-2.0）；
`QrScannerScreen` 直接读 CameraX 的 Y 平面解码，ML Kit 依赖与模型资产均已从 APK 移除。

## 源码获取（AGPL-3.0 §13）

本客户端以 AGPL-3.0-only 发布。分发 APK 或提供网络交互时，必须向接收者提供 Corresponding Source：

- 源码仓库：构建发布版时通过 `DSH_SOURCE_URL` 指定；设置→关于会显示并可直接打开
- 构建时可用 base64 编码的 `DSH_SOURCE_URL` Dart define 覆盖（例如发布镜像/独立分支）
- 构建说明：`android/README.md` 与仓库根构建脚本（`tools/build-android.sh`、`tools/env.sh`）
- 修改版本：以同一仓库的 tag/commit 为准
- 随包材料：构建自动把 `android/LICENSE` 与本文件拷进 `assets/legal/`，设置→关于可阅读

发布前必须在 App 的“关于/开源许可”页面与本文档填入真实地址；只写“见 GitHub”不算履行义务。源码里没有内置默认地址，构建发布版时必须通过 base64 编码的 `DSH_SOURCE_URL` 传入。

## 参考但未引入代码的项目

以下项目仅用于视觉/交互参考，未复制代码或素材：

- `Chevey339/kelivo`（AGPL-3.0）——若后续复制其代码，本客户端整体保持 AGPL-3.0 即可兼容，并需保留其版权声明；
- `lobehub/lobehub`（LobeHub Community License）——衍生作品需商业许可，不复制；
- `open-webui/open-webui`（Open WebUI License）——含品牌保留条款，不复制；
- `assistant-ui`、`big-AGI`、`LibreChat`、`huggingface/chat-ui`、`flutter_chat_ui` 等（MIT/Apache-2.0）——如复制代码，按其许可证保留声明。
