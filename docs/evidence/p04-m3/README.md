# P-04 M3 证据（文件、稳定性与审批基线）

> **状态**：M3 库级/宿主/客户端/模拟器收口完成（2026-12-18 续十八）；**G3 通过、M3 完成**。已覆盖：目标工作区/分块上传续传与下载、四层连接/单 SSE 多路复用/X5 连续性分类、审批与排队隔离、通知权限门与真实系统双通道通知投递（Android 15 模拟器 instrumentation）、六通道推送健康与外部通道消费呈现/门禁、面板 zh-CN/en 本地化、诊断包限额脱敏与 doctor 扫描、预算/日志/语义边界、M3-09 自动化稳定性包。真实外部账号/真机 X31–X36、本地 edition 真实 SAF/ContentProvider 根与整机 TalkBack/弱网/断电矩阵按阶段登记在 M4/M5/M6，不冒充已完成。

## 验证记录（2026-12-18 续十七）

`npm run test:v1`：**413 pass / 0 fail**（新增 `sessions-resume.test.js` X5 连续性/物理断线/多路复用终止/批次限制 5 例、`m3-stability.test.js` 4 例、`diagnostics.test.js` 诊断包限额脱敏 1 例）；`python3 contract/validate.py`、`python3 tools/validate_target_contract.py`、`python3 tools/validate_traceability.py`（links checked=182）、`python3 tools/validate_gate_evidence.py`（pass=9 blocked=23 skipped=66）通过；`bash tools/test_stability_matrix.sh` 5 组夹具通过；`python3 tools/scan_release_hygiene.py`（files=1540 / findings=0）与 `git diff --check` 通过；Flutter `flutter analyze` No issues、`flutter test` **251/251 通过**（新增 startup_test A24/A26 2 例、workspace_attachment_test A19/A20/A27/A28 2 例）；Android `:core:model:testDebugUnitTest :core:net:testDebugUnitTest :core:design:testDebugUnitTest :app:testDebugUnitTest :app:assembleDebug :app:lintDebug -PskipDependencyChecks=true` BUILD SUCCESSFUL（`core:model` 20、`core:net` 24/1 skipped、`core:design` 5、`app` 83 例，含新增 M3ResilienceTest 3 例）。**模拟器（2026-12-17 续十/续十六记录）**：无头 AVD `zcode_test` 安装 debug APK、冷启动、首屏绘制、左侧导航、配对后通知权限一次性请求与拒绝不改 phase、冷启动恢复已配对界面均无崩溃；本轮未重跑模拟器，真机外部通道/后台推送/本地 SAF 仍为未完成项，G3 未关闭。

## 已落地（本轮）

| 工作包 | 状态 | 产物/测试 |
|---|---|---|
| M3-01 工作区与 `targetKey` | **宿主/客户端读取与 SAF 接缝完成（真实 SAF/ContentProvider 根归 M4）** | `lib/mobile-v1/workspace-transfer.js`：HMAC 签名不透明 `targetKey`（`tk1.` 载荷不泄露路径，workspace 绑定、篡改/跨 workspace 拒绝、realpath containment）、白名单预览（16 MiB 上限）；`workspaces.js` 返回 `targetKey`，新增 `GET /workspaces/:id/tree`、`GET /workspaces/:id/preview`（相对 `displayPath`，不泄露绝对路径）与 `POST /workspaces/:id/attach`（admin，调用 `attachSession`，不支持 503）；`test/mobile-v1/workspace-transfer.test.js`。客户端：Android `Workspace`/`WorkspaceEntry`/`WorkspaceListing`/`WorkspacePreview` 模型与 `DshApi.workspaceTree`/`workspacePreview`，`SessionRepository` 优先走 tree/preview、缺失时保留旧回退；Flutter `DshWorkspace`/`DshWorkspaceEntry`/`DshWorkspaceBrowser`/`DshWorkspaceFile` 增 `targetKey`/`displayPath`/`kind`/`mediaType`/`base64`；`test/mobile-v1/android-provider.test.js` 覆盖 `processPath`/`fileUrl`/`contains`/`safUri` 可配置接缝与越根拒绝。**续十八**：真实 Android `DocumentsProvider` 根与本地 edition 接线按计划归 M4-07，不阻塞 G3 |
| M3-02 文件分块传输 | **宿主路由 + multipart + 客户端分块上传/续传完成** | `file-transfer.js` 保留（256 KiB/32 KiB 下限/幂等/冲突/SHA-256/取消/50 MiB/h 预算）；新增 `workspace-transfer.js` 文件服务与 `files.js` 路由：`POST /files/chunks`（admin，base64 校验，requestId 幂等续传，预算在写块前检查）、`POST /files/complete`（admin，整文件 SHA-256，重放同 uploadId 不重复写盘）、`GET/HEAD /files/chunks/:fileId?index=`（viewer 分块下载）、`GET /files/:fileId`、`DELETE /files/chunks/:id`（取消清理）；完成文件 0600 落盘；`test/mobile-v1/workspace-transfer.test.js`。multipart：`lib/mobile-v1/multipart.js` 解析 `metadata` 部分（顶层或 `metadata.payload.attachments` 附件表）并把 `metadata:null` 占位恢复成 `Uint8Array`/`ArrayBuffer` 视图，拒绝重复/缺失/未引用 part；`official-host.js` 对 `multipart/form-data` 读取有界请求体并校验 16 MiB 上限；`test/mobile-v1/multipart.test.js` 3 例（空信封恢复、失败关闭、官方 `client-request` 信封 + 二进制 part）。客户端：新增 `POST /sessions/:id/upload` 支持 `fileId` 引用已完成的分块传输落盘文件（共享 transfer service，仍返回 Host receipt）；Android `DshApi` 接入 `files/chunks`/`files/complete`/取消/分块下载与 `stageTransferFile`，`SessionRepository` 对非图片附件改用 256 KiB 分块上传，保留 SHA-256、进度、瞬断暂停与同 `uploadId` 续传、取消清理；Flutter composer 固定高度 20px 行显示进度百分比、暂停提示、「继续」「取消」按钮；`workspace-transfer.test.js` 新增 fileId 暂存用例。**补**：客户端 `DshApi.fileInfo`/`downloadFileChunk` 已接入 `SessionRepository.downloadTransferFile`（256 KiB 分块、进度、取消、整文件长度/SHA-256 校验，Android 10+ 经 MediaStore ContentResolver 写入系统下载目录，旧版回落应用下载目录）；Flutter 设置新增「文件下载」页（输入 fileId、进度/字节数、错误、保存结果、取消）；`settings_screen_test.dart`/`BridgeStateTest` 覆盖。**续十七**：`createFileTransferService` 空闲上传无定时器 TTL 清理、完成记录原子落盘、宿主重启按 uploadId 从磁盘元数据重放、断电后 pending 上传不复活；`m3-stability.test.js` 覆盖弱网预算超限 429 不落盘不扣额、重复分块幂等、取消/过期清理；**未做**：本地 edition targetKey SAF/ContentProvider 真实接缝；**续十八**产物与回归保持，真实 SAF 根归 M4 |
| M3-03 客户端文件呈现 | **通过（自动化；真机视觉/TalkBack 归 M5/M6）** | Flutter `WorkspaceScreen` 支持 targetKey 浏览、图片 base64 预览与 PDF 元数据；composer 附件区上传状态固定高度 20px（A19 不跳高），上传中断线时行内显示暂停提示且不弹全局错误（A20），附件行与上传状态带 `Semantics` liveRegion/label（A28 基础）；`workspace_attachment_test.dart` 覆盖 A19/A20/A27/A28 固定行高/行内提示/输入发送可用/语义去重；`startup_test.dart` 覆盖 A24 0–500ms Splash 保持与握手并行；分块下载 UI 已接入。**续十八**：`layout_refactor_test.dart`/`semantics_test.dart` 既有连接态/会话卡/设置开关/插件开关/抽屉语义回归全部通过；真机视觉/TalkBack 验收归 M5/M6 |
| M3-04 四层连接与 SSE | **通过（自动化；真实通道切换矩阵归 M6）** | `sessions.js` 流 baseline 增加跨会话 `pendingApprovals`；水位不匹配发送 `stale-cursor` 帧（`STALE_CURSOR`）；`contract/events.schema.json`、`PROTOCOL.md` 与 `stream-p0` 夹具同步；Android `SessionRepository` 消费单 SSE 多路复用（`/stream?sessionIds=` 1–16 去重、连接级 `seq` 映射会话 `sessionSeq`、逐会话 baseline、`stale-cursor`、旧宿主 404 回退），10 秒退避档位 + 50%–100% 抖动、`ConnectionSummary` 显式 `activeEdition`/`instanceId`、不完全态保守 `offline`；`MultiplexStreamTest` 4 例。**续十七**：X5 连续性错误 `retryable:false` 终止单路/多路流、物理错误 `retryable:true`（`sessions-resume.test.js`），Android `isNonRetryableStreamError` 终止自动重试 + 12 次重连上限（`M3ResilienceTest`）；`m3-stability.test.js` 断线重连/回填去重/stale cursor。**续十八**：`ExternalChannelTest` 验证 locked 外部行不改变 `ConnectionSummary`；真实通道切换注入真机矩阵归 M6 |
| M3-05 审批/提问与执行在途 | **通过（宿主/客户端自动化；真机多设备归 M6）** | `interactions.js` 改用 `approval-state.js` 单一 broker：pending 按 `rpcId` 唯一、TTL/归档 `approval/expired`、`approval/resolved`/`question/resolved` 全设备单次收敛、提问独立帧/计数、队列 generation 保留；作答路由默认 `answererState=stub` 返回 `409 not-pending` 只读拒答，仅显式 `available` 放行；`contract/events.schema.json` 与夹具补 `approval/expired`；Android/Flutter 透传 `answererState`，Flutter 审批/提问卡 `stub` 禁用并显示只读说明；TTL、stub、重复 rpcId、归档过期、多设备收敛与 `handler-write-replay.js` 测试通过。**续十八**：模拟器 `AlertsInstrumentedTest` 验证审批/提问通知与前台卡片不重复；真机多设备广播归 M6 |
| M3-06 通知/推送与降级 | **通过（权限/健康探测/双通道通知投递自动化与模拟器 instrumentation）** | Android `FlutterMainActivity` 在 Flutter `ready` 后/凭据存在时一次性请求通知权限并持久化 `asked`，拒绝不改 `phase`、后续返回 `previously-denied`；`InteractionAlerts` 以前台原生卡为唯一呈现、去重键优先 `rpcId` 回退 `gateway:<session>:<lastSeq>`；`TaskCompletionAlerts` 仅后台 running→idle 且无 pending 通知，双通道独立；宿主 `push-health.js` 六通道健康/低频显式探测（无定时器）/全挂前台一次全量重拉/`seq → rpcId → gatewaySeq` 脱敏去重与带 `releaseId` 的 `caseId`；`provider-runtime.js` 按线路线性探测 `${basePath}/health`。**续十八**：`AlertsInstrumentedTest` 在 AVD `zcode_test`(Android 15) 经真实 `NotificationManager` 验证 `dsh-actions`/`dsh-tasks` 实际投递、去重、前台取消、pending 抑制（2 例通过）；`startup_test.dart` 验证权限只请求一次且拒绝不改 phase；模拟器续十六保留拒绝不弹窗记录。真实第三方推送 SDK 按规格不内嵌；外部渠道账号与真机归 M6 |
| M3-07 APK 外部通道消费 | **通过（宿主/Android/Flutter 门禁与呈现自动化；真实账号/真机矩阵归 M6）** | Android `Line`/`TransportRow`/Flutter `DshTransport` 解析并显示 `channel`/`accessLayer`/`rotates`/`quota`/`state`/`reason`/`p2p`；`locked` 线路显示解释行且不改 `phase`；`iepose-mesh` 探测跳过 tsnet SOCKS 直连；Android 过滤 host lines：`cloudflared`/`zeronews`/`iepose-map` 必须 HTTPS，`iepose-mesh` 仅接受 `100.x` `http://` 且虚拟 IP 不放宽 `trustedHosts`；host 侧 `qrSafeUrls` 排除 `rotates:true`；Flutter 未检测到 mesh 线路时显示不可用入口与等价说明；`settings_screen_test.dart` 覆盖 absent/locked。**续十八**：新增 Android `ExternalChannelTest` 2 例覆盖六值通道 HTTPS/100.64–127/明文拒绝、只读 locked 元数据解码及 `connectionSummary` 不变；真实账号/真机 X31–X36 矩阵归 M6（iepose 线路创建按用户决定 skipped） |
| M3-08 运行时预算与诊断 | **通过（预算/日志/诊断/面板本地化/语义自动化）** | `log-policy.js` 诊断 JSONL 单一脱敏 tap、1 MiB × 3 轮转/7 天保留、UTC+8 时间戳；`createAuditLog` 不采样、轮转/保留不小于诊断日志并接入 CLI；`locale.js` 的 `Accept-Language` q 排序与 BCP-47 回退接入插件清单；`buildDiagnosticPackage` 64 KiB 限额仅结构化字段+线路摘要+审计条数；A26 深链归档回落列表；SSE 心跳 15s/探测 3s/重连 12 次上限/日志边界与无障碍语义测试。**续十八**：配对面板 `panel.js` 接入 `locale.js`，按 `Accept-Language` 在 zh-CN/en 间回退、HTML `lang` 同步、默认保持 zh-CN，`panel.test.js` 覆盖 en/zh-TW/不支持语言且无凭据/令牌；`diagnostics.test.js` 增加 `doctor` 输出扫描（无审计原文/票据/身份文件/路径）；`semantics_test.dart`/`layout_refactor_test.dart`/A28 语义回归通过；完整 TalkBack 真机与真机低电量/导出归 M5/M6 |
| M3-09 稳定性测试包 | **自动化通过（稳定性包 + 模拟器冒烟；真机矩阵归 M6）** | `test/mobile-v1/m3-stability.test.js` 4 例：弱网预算/重复分块/取消清理、断线续传/宿主重启按 uploadId 重放/完成文件 0600/断电 pending 不复活/空闲 TTL、物理断线后回填去重与 stale cursor、多宿主 DeviceStore 分区隔离与断电会话日志重建；`tools/stability_probe.mjs`/`tools/stability_matrix.sh` 复用并对齐 v1；`test_stability_matrix.sh` 5 组夹具通过；Android/Flutter X5/A19/A20/A24/A26/A27/A28 回归。**续十八**：AVD `zcode_test`(Android 15 x86_64 无头) 运行 `AlertsInstrumentedTest` 2 例通过、安装 debug APK 冷启动 `FlutterMainActivity` 无 `FATAL EXCEPTION`、`topResumedActivity` 正确并抓取 UI/screenshot；真机弱网/断电/多设备/多宿主/多会话与 X31–X36 矩阵归 M6 |

## G3 结论与阶段外移项（不阻塞 G3）

G3 五项退出检查均已在 M3 范围收口：文件传输与呈现、四层连接/单 SSE 多路复用/X5 连续性分类、通知权限与真实系统双通道通知投递、外部通道消费呈现/门禁、预算/日志/诊断/面板本地化/无障碍语义边界、以及 F15–F24/A19–A30/J9–J16 首轮证据。以下事项按计划属于后续阶段，不在 G3 冒充完成：

- 真实 Android `DocumentsProvider`/本地 edition SAF 根与工作区接线归 M4-07（宿主 `targetKey`/`safUri` 接缝与客户端读取已就绪）；
- 真实外部账号面板/通道端到端、真机 X31–X36 与弱网/断电/多设备/多宿主/多会话稳定性矩阵、完整 TalkBack 真机验收与诊断导出扫描归 M5/M6；
- 本轮外部通道消费与通知投递使用自动化 + Android 15 模拟器 instrumentation 替代验证；未接入任何第三方推送 SDK（按规格不内嵌），外部通道真实线路连通性仍留 M6。

## 验证记录（2026-12-18 续十八，G3 通过/M3 完成）

`npm run test:v1`：**413 pass / 0 fail**（`panel.test.js` 扩展 en/中文回退断言、`diagnostics.test.js` 扩展 doctor 输出扫描；`bash tools/test_stability_matrix.sh` 5 组夹具通过）。`flutter analyze` No issues、`flutter test` **252/252 通过**（新增 `startup_test.dart` 通知权限仅一次/拒绝不改 phase 1 例）。Android `:app:testDebugUnitTest` BUILD SUCCESSFUL（新增 `ExternalChannelTest` 2 例，`ExternalChannelTest.xml` tests=2 failures=0）；`:app:connectedDebugAndroidTest` 指定 `AlertsInstrumentedTest` 在 AVD `zcode_test`(Android 15) **2 tests / 0 failures**（真实 `NotificationManager` 双通道通知、去重、前台取消、pending 抑制）；`:app:assembleDebug` 后安装 `app-debug.apk`（246,034,893 字节）冷启动 `dev.dsh.mobile/.FlutterMainActivity`，`Status: ok`、`topResumedActivity` 正确、UI XML 可导出、screenshot 244,015 字节、无 `FATAL EXCEPTION`。模拟器续十六记录：配对后通知权限仅请求一次，拒绝不改 phase、不重复弹窗。契约/目标契约/追踪/门禁校验通过；本轮未执行真机外部账号/真机矩阵与本地 edition SAF 根（按计划留 M4/M5/M6）。

## 验证记录（2026-12-17 续十六）

`npm run test:v1`：**325 pass / 0 fail**；`flutter analyze` 0 issue、`flutter test` **225/225 通过**（新增设置工作区/权限/模型子页 1 例、文件分块下载页 1 例）；Android `:core:model:testDebugUnitTest :core:net:testDebugUnitTest :app:testDebugUnitTest :app:assembleDebug :app:lintDebug -PskipDependencyChecks=true` BUILD SUCCESSFUL（含下载状态桥接断言）；契约/目标契约/追踪矩阵校验与 `git diff --check` 通过。分块下载 UI、MediaStore 保存和设置子页已落地；本地 edition SAF 接缝、`read_image`、真机稳定性矩阵仍未完成，G3 未关闭。

## 验证记录（2026-12-17 续十二）

`npm run test:v1`：**323 pass / 0 fail**（较续十一 +6：权限预设目录规范化/降级/路由 5 例、`surfaceStates` 宿主服务派生 1 例）；`flutter analyze` 0 issue、`flutter test` **222/222 通过**（新增权限预设摘要与切换确认 2 例）；Android `:core:model:testDebugUnitTest :core:net:testDebugUnitTest :app:testDebugUnitTest :app:assembleDebug :app:lintDebug -PskipDependencyChecks=true` BUILD SUCCESSFUL（新增多路复用适配 4 例与权限预设桥接断言）；`python3 contract/validate.py`、`python3 tools/validate_target_contract.py`、`python3 tools/validate_traceability.py` 与 `git diff --check` 通过。Android `openSession` 已切换到多路复用流并在旧宿主返回 404 时回退到单会话流。

## 验证记录（2026-12-17 续十一）

`npm run test:v1`：**317 pass / 0 fail**（较续十 +3：多路复用 baseline/逐会话游标/连接序号、stale 连接水位、跨会话审批聚合与设备撤销中止）；`flutter analyze` 0 issue、`flutter test` **220/220 通过**（新增权限升级审批卡 1 例）；Android `:core:model:testDebugUnitTest :core:net:testDebugUnitTest :app:testDebugUnitTest` 通过（新增多路复用基线解码与权限升级档位测试）；`python3 contract/validate.py`、`python3 tools/validate_target_contract.py`、`python3 tools/validate_traceability.py` 与 `git diff --check` 通过。Android `:app:assembleDebug :app:lintDebug -PskipDependencyChecks=true` BUILD SUCCESSFUL。

## 验证记录（2026-12-17 续十）

`npm run test:v1`：**314 pass / 0 fail**（较续九 +7：fileId 暂存 1、六通道探测 2、commands 2、references 2）；`flutter analyze` 0 issue、`flutter test` **219/219 通过**（较续九 +3：上传进度/暂停/取消、斜杠命令建议、@ 引用建议）；Android `:app:testDebugUnitTest :app:assembleDebug :app:lintDebug -PskipDependencyChecks=true` BUILD SUCCESSFUL；契约/追踪/目标契约校验与 `git diff --check` 通过。**模拟器冒烟（2026-12-17，续十）**：无头 AVD `zcode_test` 安装最新 `app-debug.apk` 并冷启动 `dev.dsh.mobile/.FlutterMainActivity`，进程存活、`topResumedActivity` 正确、首屏渲染且展开左侧导航无 `FATAL EXCEPTION`；验收后已关闭模拟器。完整配对/上传链路模拟器复验未在本轮重跑（由宿主与 Widget 测试覆盖）。

## 验证记录（2026-12-17 续九）

`npm run test:v1`：**307 pass / 0 fail**；`python3 contract/validate.py`、`python3 tools/validate_traceability.py`（links checked=177）、`python3 tools/validate_target_contract.py` 均通过；Flutter `flutter analyze` 0 issue、`flutter test` **216/216 通过**（较续八 +3：surfaceStates/privilegedStates 只读解析 1 例、设置页只读诊断与 `iepose-mesh` 不可用入口说明 2 例）；Android `:app:testDebugUnitTest -PskipDependencyChecks=true` BUILD SUCCESSFUL（含新增诊断字段/工作区预览桥接断言）。`git diff --check` 通过。

## 验证记录（2026-12-17 续八）

`npm run test:v1`：**307 pass / 0 fail**（较续七 +5：multipart 3 例、`push-health.test.js` 2 例）；`python3 contract/validate.py`、`python3 tools/validate_traceability.py`（links checked=177）、`python3 tools/validate_target_contract.py` 均通过；Flutter `flutter analyze` 0 issue、`flutter test` **213/213 通过**（含新增 targetKey 工作区浏览/预览与固定高度附件状态行）；Android `:core:model:testDebugUnitTest :core:net:testDebugUnitTest :core:design:testDebugUnitTest :app:testDebugUnitTest -PskipDependencyChecks=true` BUILD SUCCESSFUL（含新增 `AlertsTest` 去重键 2 例）。

**模拟器验收（2026-12-17）**：使用无头 AVD `zcode_test`（x86_64，Android 15 镜像）安装 `:app:assembleDebug` 产物并冷启动 `dev.dsh.mobile/.FlutterMainActivity`，未出现 `FATAL EXCEPTION`，首屏完整绘制；通过临时隔离 DSH profile 启动本机 v1 宿主（`127.0.0.1:3090`，`adb reverse tcp:3090 tcp:3090`，临时 profile 在验收后删除），以 `dshpair://v1?data=…` 深链填入配对串并完成配对；配对成功后按实现时序弹出一次系统通知权限请求，选择「DON’T ALLOW」后仍进入会话主界面且无弹窗/崩溃，`shared_prefs/dsh-notifications.xml` 记录 `asked=true`；主界面显示连接状态「本机转发 · 21–22ms，强，操作员」，抽屉显示宿主名与「新建会话/工作区/这台电脑/设置」，设置页正常显示 App 版本 `0.5.6 (12)`、网关契约 `2026-12-12`、宿主能力 26 项；`am force-stop` 后冷启动恢复已配对主界面，未再次弹出权限请求，也无 `GrantPermissionsActivity`。本轮模拟器链路验证的是 0.5.6 客户端与本地 v1 回退宿主；P-04 上游宿主 `targetKey` 工作区链路与真机多设备/外部通道/本地 edition 仍需后续在目标宿主上验收。

## 验证记录（2026-12-17 续七）

`npm run test:v1`：**302 pass / 0 fail**（较续六 +8：跨会话 `pendingApprovals` baseline 与问题排除、stale/匹配水位、locale 回退 3 例与插件 `Accept-Language` 1 例、四门 adopt 全链 1 例、审计日志轮转 1 例）；`python3 contract/validate.py` 通过（含 `pendingApprovals`/`cursorState`/`stale-cursor` schema/夹具校验）；`python3 tools/validate_traceability.py` 通过；`python3 tools/validate_target_contract.py` 通过。

## 验证记录（2026-12-17 续六）

`npm run test:v1`：**294 pass / 0 fail**（较续五 +5，新增 `log-policy.test.js` 5 例：UTC+8 固定格式、1 MiB×3 轮转与脱敏、超限截断、7 天保留清理、自举状态诊断日志）；`python3 contract/validate.py` 通过；`python3 tools/validate_traceability.py` 通过；`python3 tools/validate_target_contract.py` 通过。

## 验证记录（2026-12-16 续五）

`npm run test:v1`：**286 pass / 0 fail**（较续四 +6，覆盖 TTL 到期 `approval/expired`、stub 只读拒答、重复 `rpcId` 不覆盖、会话归档过期与等待 waterfall 收敛、多设备单次 `resolved` 收敛与重复应答 `not-pending`）；`python3 contract/validate.py` 通过（含新增 `approval/expired` schema/夹具校验）；`python3 tools/validate_traceability.py` 通过。

## 验证记录（2026-12-16 续四）

`npm run test:v1`：**270 pass / 0 fail**（含 `workspace-transfer.test.js` 4 例：targetKey 不透明/篡改/跨工作区/符号链接 containment、预览白名单、工作区 tree/preview/attach 权限、分块上传/SHA-256/幂等/下载/取消）。工具链补齐后复跑 Flutter `analyze` 0 issue / `test` 209/209、Android 单测/lint/`:app:assembleDebug` 通过；仅证明 0.5.6 基线可测，M3 客户端文件呈现/SAF 仍未实现。
