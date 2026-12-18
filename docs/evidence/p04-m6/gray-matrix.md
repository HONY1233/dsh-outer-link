# P-04 M6 真机 / 模拟器 / 灰度矩阵

> **状态**：M6/G6 按用户决定（2026-12-18）以**纯模拟器范围**收口并登记明确豁免。2026-12-18 已在 AVD `zcode_test`（Android 15 x86_64）完成 instrumentation 11 例与应用冷启动复验并全部通过；**真实设备、真实上游 Host、真实 provider 账号、外部通道端到端与灰度批次均未执行，按明确豁免登记，不写成通过**。门禁 ⑦ 八个矩阵节点与门禁 ⑧ 灰度指标定义及实测记录模板在此落盘。

## 1. 环境与执行口径

| 项 | 当前记录 |
|---|---|
| 真实设备 | **明确豁免（纯模拟器范围；未执行真机）** |
| 模拟器 | AVD `zcode_test` Android 15 x86_64（WSL 无头）；2026-12-18 复验 11 例仪器测试 + 首页冷启动通过，详见 §5 |
| 真实上游 Host | **明确豁免（纯模拟器范围；上游完整底稿/部分方法 wire 未冻结）**；F19/X6/A21/X7–X13/X24/X27/X36/J9–J16 豁免登记 |
| 真实 provider 账号 | **明确豁免（纯模拟器范围；未提供测试账号，不写真实账号/凭据）** |
| 灰度批次 | **明确豁免（纯模拟器范围；灰度数据未采集；2026-12-19 发布候选已构建并发布 v0.5.6，不改变灰度豁免）** |
| 结果取值 | `库级通过` / `模拟器通过` / `明确豁免` / `待执行`；不得把未执行或豁免写成通过 |

> **纯模拟器收口说明**：下文中所有标注“真机待执行”“真实账号待执行”“外部通道端到端待执行”“灰度未采集”的条目，已按用户 2026-12-18 决定统一登记为明确豁免；库级与模拟器证据保留为实际通过范围，不将豁免项改写为通过。F25/A29 因无实际发布批次按明确豁免登记（库级/CLI 逻辑已测，不记为通过）。

## 2. 门禁 ⑦ 八个矩阵

### 2.1 真机六链路与稳定性四件套

| 节点 | 当前状态 | 证据/缺口 |
|---|---|---|
| LAN 直连链路 | 库级通过；真机待执行 | 宿主机/客户端自动化与模拟器连接测试；真实设备同 LAN 未测 |
| Cloudflare 链路 | 库级通过；真机/真实隧道待执行 | `providers.js`/通道消费测试；无真实账号隧道 |
| P2P / WebRTC | 库级通过；真机待执行 | 信令/状态派生与转发测试；无真实设备间 P2P |
| tsnet / Tailscale | 库级通过；真机待执行 | `provider-runtime.test.js`/原生层测试；无真实 tailnet 节点 |
| 断线重连/四层健康 | 库级通过；模拟器部分通过 | 连接状态机/`ConnectionDock`/重连预算测试 |
| 前台服务/通知/后台 | 库级通过；真机待执行 | `AlertsTest`/模拟器通知验收；真机厂商后台限制未测 |
| 稳定性：弱网/重连/大文件/低电量（四件套） | 库级通过；真机待执行 | `m3-stability.test.js`、`tools/stability_matrix.sh` 离线夹具；`wifi/sleep` 真机脚本需设备与命令（未执行） |

### 2.2 本地 edition 真机矩阵

| 节点 | 当前状态 | 证据/缺口 |
|---|---|---|
| 引擎冷启动 + 伴生件验签 | 模拟器通过（Android 15 x86_64）；真机待执行 | M4 `local-engine`/模拟器启动与 token 单跳；arm64 真机/Android 14+ 限制未测 |
| 伴生件缺失/校验失败硬失败 | 库级/模拟器通过 | `local-engine-closure.test.js`/`bootstrap-runtime` |
| SAF 目录选择/Provider 挂载 | 库级接缝；真机待执行 | Android Provider 七契约库级接缝；真实 SAF 交互未测 |
| LMK/进程重建/双 edition 切换 | 库级/模拟器部分通过 | `local-edition.test.js`/生命周期测试；真实 LMK 与双活 UI 未测 |
| 覆盖安装/清数据/卸载撤销 | 模拟器通过；真机待执行 | M4 模拟器覆盖安装/清数据记录；真实渠道升级未测 |
| 导出/诊断包保存 UI | 模拟器通过 | M4 导出/诊断包保存测试；真实设备存储策略未测 |

### 2.3 功能对齐矩阵

| 节点 | 当前状态 | 证据/缺口 |
|---|---|---|
| 斜杠命令 / `@` 文件引用 | 库级/Flutter 测试通过；真机待执行 | M5 `commands`/`file-references`、composer 测试 |
| 图片/工作区附件与 `read_image` | 库级/Flutter 测试通过；真机待执行 | `tool/result` 附件投影、附件加载与图片预览测试 |
| 人工提问 / 审批卡 / 权限升级 | 库级/Flutter 测试通过；真机待执行 | `interactions`/`approval-state`/只读 `answererState=stub` 测试 |
| 权限预设发现与切换 | 库级/Flutter 测试通过；真机待执行 | M5 `permission-presets` 与 composer 切换测试 |
| workspace attach / `session/create` | 库级/Flutter 测试通过；真机待执行 | 无工作区引导、强制 `workspaceId` 测试 |
| 只读面板投影（交付物/子智能体/任务/计划/其他） | 库级/Flutter 测试通过；真机待执行 | M5 插件内容/运行态面板测试 |
| 原生通知与推送分流 | 库级/模拟器通过；真机待执行 | `AlertsTest`、通知权限一次性测试 |
| 桌面专属 `ui-*` 入口 | 库级通过（统一 `absent`） | `m5-discipline.test.js`；真实上游抓包豁免 |

### 2.4 特权方法集矩阵

| 节点 | 当前状态 | 证据/缺口 |
|---|---|---|
| 三档白名单逐方法/scope 绑定 | 库级通过 | `privileged-bff.test.js`/`privileged.test.js` |
| 6 步验签/二次确认/`requestId` 幂等/审计 | 库级通过 | `privileged-bff.test.js`/重放/审计测试 |
| Keystore 封装与零回显 | 库级/模拟器通过；真机待执行 | `CredentialStoreTest`、脱敏/字段扫描 |
| `llm.balance` 快照占位（不复活） | 库级/Flutter 测试通过 | `supported:false` 弱化占位与只读页测试 |
| 交互类 `host.pickDirectory`/`host.openPath`/`agentPreset.*` 与 `credentials.set` | **豁免登记（未冻结 wire）** | 固定 BFF 端点返回 `absent`，不猜测宿主方法；见 G5 豁免 |
| 栅栏零放宽（trustedHosts/回环/cookie Path） | 库级通过 | `transport-safety`/`providers` 测试 |

### 2.5 外部通道矩阵

| 节点 | 当前状态 | 证据/缺口 |
|---|---|---|
| ZeroNews HTTPS 隧道发布/消费 | 库级通过；真实账号端到端待执行 | `providers`/`provider-runtime`/`ExternalChannelTest`；无真实账号 |
| 节点小宝穿透/组网 | 库级通过；真实账号/客户端待执行 | `iepose-mesh` `absent` 入口与模型测试；客户端未装/真实组网未测 |
| 配额耗尽 → `locked` + 解释行 + 切通道 | 库级通过；真机待执行 | `ExternalChannelTest`/`providers.test.js` |
| 通道层门禁与 6 步验签叠加、403 分层 | 库级通过；真实入口待执行 | `providers.test.js`/`transport-safety.test.js` |
| 明文入口拒绝、`100.x` 不视为可信来源 | 库级通过 | `transport-safety.test.js`/通道消费测试 |
| P2P↔中转切换不改派生、无常驻轮询 | 库级通过 | 状态派生/通道测试 |
| `rotates:true` 不进二维码、`linesRevision` 单次刷新 | 库级通过 | `providers`/QR 测试 |
| AuthToken/账号凭据/隧道密钥零外泄（真实交付物全量扫描） | 库级通过；真机/APK 全量待执行 | 脱敏/字段扫描测试；X31–X36 真实矩阵待执行 |

### 2.6 登录接口面板矩阵

| 节点 | 当前状态 | 证据/缺口 |
|---|---|---|
| `localOnly` 网页 + CLI，无四家登录 SDK 依赖 | 库级通过；真实容器端到端待执行 | `providers.test.js`；未在真实桌面/外部浏览器端到端 |
| 四家 provider 登录/绑定/解绑/发布 channel | **待执行（真实账号缺失）** | 状态机/绑定/解绑库级测试已覆盖；无真实 provider 账号 |
| `admin` + 6 步验签 + 二次确认 + `requestId` 幂等 | 库级通过 | `providers.test.js`/激活门禁/重放测试 |
| 五态注入/不新增能力位/`linesRevision` 单向 | 库级通过 | `providers`/`provider-runtime` 测试 |
| `ACTIVATING 503` 复用 `requestId`、禁用不热更闭包 | 库级通过 | `providers`/重放/闭包测试 |
| 凭据零外泄（二维码/静态/日志/诊断/审计/APK） | 库级通过；真实全量待执行 | 脱敏/字段扫描测试；X37–X42 真机矩阵待执行 |
| 面板五类错误分层、手机端只见 `locked`/`absent` | 库级通过 | `providers.test.js`/客户端模型测试 |

### 2.7 自举与扫码矩阵

| 节点 | 当前状态 | 证据/缺口 |
|---|---|---|
| 无外部账号安装→自举→扫码→`ready` | 库级通过；模拟器部分通过；真机待执行 | `g2-flow.test.js`、模拟器 `LocalHostServiceTest` `/connect`；真实安装/扫码未测 |
| CLI 资产校验/0700/0600/不联网下载未验签二进制 | 库级/模拟器通过 | `bootstrap-runtime`/`local-engine-closure` 测试 |
| 二维码 `dshpair://` proto:1/120s/双键/零凭据/首扫作废 | 库级通过；真机扫码待执行 | `pairing-contract.test.js`/`g2-flow.test.js` |
| `instanceId` 稳定、503 复用 `requestId`、卸载撤销资产 | 库级/模拟器通过 | `local-edition`/`bootstrap-runtime`/模拟器测试 |
| 校验失败/伴生件缺失硬失败、失败五分类 | 库级通过 | `bootstrap-runtime`/失败分类测试 |
| 八类重入/资产平台钉扎/端口冲突/单调钟 | 库级通过 | `bootstrap-runtime`/`local-engine-closure`/策略测试 |
| 快照整目录恢复/回滚后三方一致/自动触发器 | 库级通过；真实整列回滚演练待执行 | `restoreBootstrapAssets`、`release-train.test.js`、CLI 回滚决策测试 |
| 真实账号 provider 登录失败不阻断扫码 | 库级通过（真实 provider 待执行） | `providers.test.js`；无真实账号 |

### 2.8 首次运行与 CLI 运维矩阵

| 节点 | 当前状态 | 证据/缺口 |
|---|---|---|
| 首次运行引导一次性/权限按需申请/拒绝不改 phase | 库级/模拟器部分通过；真机待执行 | `startup_test.dart`、模拟器权限拒绝记录 |
| `ready` 不自动建会话、`workspaceId` 必传 | 库级/Flutter 测试通过；真机待执行 | `g2-flow.test.js`/M5 客户端测试 |
| CLI 六命令读写分流/`admin` + 6 步验签 + 确认 + `requestId` | 库级通过 | CLI/路由/权限矩阵测试 |
| `status`/`verify`/`doctor` 单一 tap 脱敏、诊断限额 | 库级通过 | `redaction.js`/`diagnostics.test.js`/CLI 测试 |
| 并发扫码单一 winner / loser 收敛 / 撤销优先 | 库级通过；真机并发待执行 | `pairing-contract.test.js`/`g2-flow.test.js` |
| 自举日志 UTC+8/诊断包/审计只记类型 | 库级通过；真机日志待执行 | `log-policy.js`/诊断包测试 |
| 自举四项指标 + 自动回滚触发器 | 库级通过；灰度实测待执行 | `release-train.js` 阈值与 `release-manifest-cli.test.js`；无灰度数据 |
| `deviceStoreIntact`/`skewAssetConverged` 机读线 | 口径已定义；真机/灰度待执行 | 见下节；无真实观测数据 |

## 3. 灰度四指标与渠道比例（门禁 ⑧）

| 指标/维度 | 定义/阈值 | 当前观测 | 状态 |
|---|---|---|---|
| `bootstrapSuccessRate` | 自举成功次数 / 自举尝试次数；仅灰度门禁，不进 capabilities | 无灰度批次 | 未采集 |
| `pairSuccessRate` | 配对成功次数 / 配对尝试次数；同上 | 无灰度批次 | 未采集 |
| `qrExpiryRate` | 二维码过期次数 / 二维码签发次数；同上 | 无灰度批次 | 未采集 |
| `cliChecksumFailRate` | CLI 资产校验失败率；超过默认阈值 `0.05` 触发整列回滚；与诊断/审计同源，不另开采集通道 | 无灰度批次 | 未采集 |
| 自动回滚触发器 | 换代 404 连续 ≥3；401 率 > 基线 2 倍；`cliChecksumFailRate` > 阈值；不产生新 `releaseId`/`CONTRACT`/第二实例 | 仅库级/CLI 单测 | 未在真实批次验证 |
| APK 渠道比例 | 侧载/企业等实际分发渠道的批次占比（不内置地方案，后续灰度/渠道批次记录） | 无灰度/渠道数据（v0.5.6 仅作为 GitHub Release 发布包上传，未开展灰度采集） | 未采集（豁免） |
| 换代率 | 新旧 edition/版本切换窗口内完成换代的比例；与三方比对、倾斜窗口告警联动 | 无灰度批次 | 未采集 |

## 4. 实测记录模板（后续执行）

每次真机/灰度执行追加一行，禁止写入设备序列号、家目录、真实凭据或 packet 原文：

| 日期 | 矩阵节点 | 环境（设备占位/Android/ABI/网络） | 步骤/命令 | 结果 | 证据路径 |
|---|---|---|---|---|---|
| — | — | — | — | 待执行（真实设备/账号/灰度已按纯模拟器范围豁免） | — |

## 5. 2026-12-18 纯模拟器复验记录

- 环境：AVD `zcode_test`，Android 15（API 35）x86_64；headless emulator，启动前停止 Gradle/Kotlin daemon；连接 AndroidWifi 后 NsdManager 可注册/发现。
- 安装：`adb install -r` debug APK 与 androidTest APK 成功（保留应用数据，未卸载）。
- Instrumentation（`adb shell am instrument -w -e class ... dev.dsh.mobile.test/androidx.test.runner.AndroidJUnitRunner`）全部通过，共 **11/11**：
  - `AlertsInstrumentedTest`：2 passed（通知渠道/去重/前台取消/待处理抑制；测试已改为对异步通知有界轮询）
  - `CredentialStoreTest`：3 passed（Keystore 加密/多宿主/切换/零明文泄漏）
  - `QrDecodeTest`：2 passed（二维码解码）
  - `LanDiscoveryTest`：2 passed（NSD 服务注册与 v1 发现，需 Wi-Fi 连接）
  - `LocalHostServiceTest`：2 passed（真实嵌入式 Node v24.x 引擎启动、token 单跳、LMK 重启仅恢复 durable session）
- 应用冷启动：`adb shell am start -W -n dev.dsh.mobile/.FlutterMainActivity` 成功（TotalTime 3075ms，Top resumed 为 `FlutterMainActivity`），logcat 无 `FATAL EXCEPTION`。
- 未执行/豁免：真实设备、真实账号、外部通道端到端、灰度采集、真机覆盖安装/旧实现回退、灰度/渠道数据（发布候选已于 2026-12-19 构建并发布 v0.5.6，仍不改变纯模拟器豁免口径）。
