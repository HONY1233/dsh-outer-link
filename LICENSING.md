# Licensing

本仓库包含多个可独立分发的程序，许可证按目录划分。根目录 `LICENSE` 是客户端 AGPL-3.0-only 全文，不改变下表中其他目录的授权。

| 目录 | 许可证 | 说明 |
|---|---|---|
| `android/` | **AGPL-3.0-only** | Android 客户端（Kotlin 协议/网络核心 + Flutter add-to-app 宿主） |
| `flutter_ui/` | **AGPL-3.0-only** | 客户端 Flutter 前端，随 APK 一起分发 |
| `host-plugin/` | 未声明 | 宿主侧统一 v1 网关；独立程序，不受客户端 AGPL 约束。若要开源发布，建议 MIT 以与上游一致 |
| `gateway/` | 未声明 | Go 网关（已归档/被 Node 取代）；独立程序 |
| `contract/` | 未声明 | 协议文档与样例；是否随客户端发布另行决定 |
| `docs/`、根目录文档 | 未声明 | 文档 |

## 为什么客户端是 AGPL-3.0

为了让客户端可以复用 AGPL-3.0 项目的代码（例如 `Chevey339/kelivo` 的界面实现），整个客户端按 AGPL-3.0-only 发布。

这意味着：

- 分发 APK 时，必须向接收者提供 Corresponding Source（AGPL §6）；
- 如果客户端提供网络交互，网络用户有权获得源码（AGPL §13）；
- 不能把客户端再按闭源或 MIT 条款分发；
- 可以与 MIT/BSD/Apache-2.0 代码共存（这些许可证与 AGPL 兼容），但整体分发物按 AGPL-3.0 处理。

上游 `WNLUO/dsh-mobile-plugin` 与本仓库早期二改分支 `dsh-outer-link` 的 MIT 代码保持原许可证；本客户端没有把它们的代码重新授权。

## 第三方组件

见 `THIRD_PARTY_NOTICES.md`，其中列出了运行时依赖与上游归属；扫码已换成 Apache-2.0 的 ZXing，当前无专有运行时依赖。

## 发布前检查

- [x] 移除 `com.google.mlkit:barcode-scanning`，扫码改用 CameraX + ZXing（Apache-2.0）
- [ ] 在“关于/开源许可”页面提供源码仓库地址
- [ ] 在 `THIRD_PARTY_NOTICES.md` 填入真实源码地址
- [ ] 为所有分发物附上 `android/LICENSE` 与 `flutter_ui/LICENSE`
- [ ] 复核新增依赖的许可证，禁止引入 AGPL 不兼容的专有库
