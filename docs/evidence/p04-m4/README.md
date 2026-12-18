# P-04 M4 证据（本地 Host edition 基线）

> **状态**：**M4 完成 / G4 通过（本地库级 + Android 15 x86_64 模拟器范围）**，2026-12-18 续三十一。退出检查逐项满足或按明确理由登记豁免；真机/渠道/完整上游 Host 闭包/真实 SAF 与双活 UI 等未实测项**不声称已通过**，详见 §G4 退出检查与豁免。
> **范围声明**：当前本地精简 Host 闭包固定 Node 24.22.1 移动 lite + 36 文件 `rootfs.bundle`，不宣称与完整上游 Host `engines`/插件生态兼容；分发按侧载/企业优先评估，不声明渠道可用；构建期自签名伴生件不等于发布信任锚。

## 已落地（M4 总览）

| 工作包 | 状态 | 产物/测试 |
|---|---|---|
| M4-01 引擎/闭包构建与分发 | **通过（可行性范围限定 + 渠道/完整上游闭包豁免）** | 见 [`m4-01-feasibility.md`](m4-01-feasibility.md)：`android/engine`（JNI 启动器 + Node 24.22.1 移动 lite `libnode.so`，x86_64/arm64-v8a）、`scripts/build-local-engine.mjs`/`tools/build-local-engine.sh` 产出 `engine-release.aar`（约 49.6 MB）、`rootfs.bundle`（**36 文件**，含 `trust-fence.js` 与 `android-provider.js`；`releaseId=local-0.5.6-3ca34e5b5427`，`runtimeClosureHash=3ca34e5b5427c5ab535328c1f410288b03cf84fb4bbdc152599607734f1bce40`，`rootfsBundleSha256=e7f89b59a051bf97865737a3f1f1a4d95546bce9fdd224516eaef301ca31ea00`）、RSA/SHA-256 构建期自签名 `companion.json` 与 `closure.json`；release APK 133,435,457 字节（SHA-256 `3d6c5917fd2f9f546086d20d3c3809b611455b33156c4e08eefbbda67ec3bed5`），`zipalign -c -P 16 4` 通过，仅含 `arm64-v8a`，Node 许可证随包；`local-engine-closure.test.js` 校验内置闭包/伴生件签名与篡改拒绝。**Node 决策**：最新移动预编译 `v26.12.1-0`（Node 26.12.1）仍低于 `>=26.13.1`，最新 `v24.22.1-0` 低于 `^24.22.3`，最新官方 Node `v26.15.1` 无 Android 移动预编译产物；固定 Node 24.22.1 为本地精简 Host 基线。**豁免**：完整上游 Host 插件闭包/engines 对齐、arm64 真机/Android 14+ 只读/W^X/jitless/渠道验证、正式发布签名信任锚均由 M6/后续上游整合复验，不声明渠道可用。 |
| M4-02 引擎启动与生命周期 | **通过（库级 + 模拟器；真实 LMK 豁免登记）** | `local-host.js` 显式三元组逐键缺失 fail-closed/无 `~/.dsh` 回退/launch 校验/单跳兑换/六步 Cookie/路由注册；`local-engine.js` 与 `local-engine-main.js` 环回端口启动、stdout 单行 ready token、单跳 `GET /`→303 Cookie、二次 401、`/api/` 需签名 Cookie、错误行仅失败码；新增 `NativeNodeEngine`/`dsh_node_engine.cpp`（native 线程 `node::Start`、stdout/stderr 管道回调、不落 logcat/文件）、`LocalEngineSupport.kt`（伴生件验签、rootfs 解包/hash/0400、`/connect` 兑换、`host.describe` 校验、跨进程只读 `status.json`）、`LocalHostRuntime.kt`（`desired.json` 持久化、`status.json` 原子写入、`Os.kill(pid,0)` 存活检查、前台返回重启）；`LocalHostService` starting/退出 watcher/停止清理子进程、`FlutterMainActivity.onResume` 恢复入口。`LocalHostServiceTest` 在 Android 15 x86_64 模拟器 `OK (2 tests)`：真实内嵌 Node 24.22.1 启动、令牌单跳、`host.describe`、`/api/mobile/v1/capabilities`、`status.json` 无 token/cookie、强杀后前台返回重启新 pid/同 instanceId+port、只重建持久事件且 jobs 不复活。真实 LMK 设备级行为登记豁免。 |
| M4-03 Android Provider | **通过（库级 + 真实 Cordis 挂载；Android 原生 SAF 执行桥/POC 设备启用豁免）** | `lib/mobile-v1/android-provider.js` 扩展完整 `fs` 常见面（resolve/stat/lstat/readText/streamText/readBytes/readByteRange/listDir/writeText/writeBytes/editText/deleteFile/moveFile 等；`patchText` 保留显式 `FS_IO_ERROR`）、`subprocess` 适配（resolveExecutable/terminalEnvironment/spawn/spawnTerminal）与 `createAndroidProviderPlugin(group)`，可挂到真实 `@deepseek-ai/cordis` Context 的 `ctx.fs`/`ctx.subprocess`，`ctx.sandbox` 保持 absent 仅 descriptor 策略声明；共享不透明 AES-256-GCM `targetKey`（`tk1.*`）、`processPath`/`processPathFromHostPath`/`fileUrl`/`safUri`/`contains`（父包含子语义）、符号链接逃逸/跨根/跨工作区结构化拒绝；模式路由仅 `read-only`/`workspace-write` 走 Provider、`danger-full-access` 直出、缺 Provider 抛 `SANDBOX_UNAVAILABLE`，`runnerFailureRules` 先于后端局部 `denialSignatures`（不取并集），探测超时 ≤5000ms 缓存，POC 强制 `enforcement=partial`/`sandboxed=false`/`admin`/审计/到期迁移项/过期 fail-closed，`fs-observation-policy` 默认 `disabled:true` 且事件闭集；policy 随每次调用传入、工具参数/结果/元数据不二次 DTO。`android-provider.test.js` **10 例**（含真实 Cordis Context 挂载/卸载、真实 `child_process.spawn`）。**豁免**：真实 Android 原生 SAF/ContentProvider 根、设备级执行世界与 POC 设备启用/UI 权限档未执行，登记豁免。 |
| M4-04 双 edition 仲裁 | **通过（双键/切换/深链回落；双活 UI/L2 重握手豁免）** | `createEditionArbiter()`/`local-host.js` `(local,instanceId)` 双键、`snapshotMatches`/`selectEdition` 切换 resetPending、`lines` 回环+可选外出、`linesRevision`、`capabilities` 本地 edition 声明与诊断封闭字段；新增 `LocalEdition.deepLinkEditionMismatch()` 与 `SessionRepository.openSessionById` 深链 `edition`/`instanceId` 不匹配回落会话列表（清空 session 并给可操作错误）；`DshBridge.openSession`/`FlutterMainActivity` 透传 extras，Flutter `bridge.dart`/`main.dart` 深链 metadata 透传及 `startup_test.dart` widget 测试；`LocalEditionTest` 覆盖匹配/版本/instance/无效 edition/未知本地 id 矩阵。**豁免**：双 edition 同时存活的实时线路/pending/Dock 高度与 L2 重握手 UI 未接入，登记豁免至 M6/后续。 |
| M4-05 本地能力面与发布 | **通过（本地精简闭包；完整插件集/正式发布列车见豁免）** | `local-host.js`/`local-engine.js` GET `/api/mobile/v1/health` 与 `/api/mobile/v1/capabilities`（环回信任栅栏，非法 Host 403 `FORBIDDEN_ORIGIN`）、Android `verifyCapabilities` 要求 `edition=local`/`linesRevision>=1`/`sandboxProviderState=absent`/回环 line 并拒绝 token/cookie；`checkClosureChange()`/`acceptsRelease` 闭包变更必须新 `releaseId`；`engineAssets` schema/校验与 `verifyTriple` 三方比对扩展；`rootfs.bundle` 更新为 36 文件并重建 `closure.json`/`companion.json`，`local-engine-closure.test.js` 校验闭包/伴生件 RSA SHA-256 与篡改/错闭包拒绝；Cookie 30 天约束与 ABI 校验保留。**豁免**：完整本地业务 features/真实外出线路设备验证/正式发布 manifest 与 releaseId 发布联动由 M6 承接。 |
| M4-06 存储/升级/导出/低电量 | **通过（库级 + 模拟器演练 + 保存桥；真实 SAF 选择器/真实 LMK 豁免）** | `local-lifecycle.js`/`LocalLifecycle.kt`：显式 `DSH_SESSION_ROOT` JSONL 0700/0600、跳过 ephemeral、坏日志 fail-closed、重建只回持久事件且 `jobs=[]`/`jobsResurrected=false`、未闭合 turn 标记；版本化 `(edition,instanceId)` 安装缓存不触碰 session root；低电量只停分块/探测不停引擎且不改 `phase`；脱敏导出（排除凭据/jobs、0600）；回环 + 可选 HTTPS 外出线路上限 16；`LocalExportSupport.kt` 校验显式绝对 `DSH_SESSION_ROOT`（拒绝相对/`~`/`.dsh` 段）；`DshBridge` `exportLocalSessions`（系统 `ACTION_CREATE_DOCUMENT`，取消返回 null）与 `saveDiagnosticPackage`（≤256 KiB JSON）；设置/关于/诊断页入口与 Flutter 桥接 UI 测试。模拟器已验证覆盖安装保留 `instance-id`/会话 JSONL、`pm clear` 清空、卸载重装无残留、rootfs 36 文件重建后 `LocalHostServiceTest` 仍通过。真实 SAF 保存选择器端到端与真实 LMK 登记豁免。 |
| M4-07 本地 edition 测试矩阵 | **通过（x86_64 模拟器 + 库级；真机/SAF/双活 UI 豁免登记）** | Android 15 x86_64 模拟器（`zcode_test`）：`LocalHostServiceTest` `OK (2 tests)`；覆盖缺显式三元组 fail-closed `local-config-missing`、真实启动 `:bg` 内嵌 Node 24.22.1、令牌单跳/`host.describe`/`capabilities`/`status` 无凭据、SIGKILL 后前台返回重启（新 pid/同 instanceId+port、durable 事件重建、jobs 空不复活）、停止写 `running=false`；设备 `files/local-engine/local-0.5.6-3ca34e5b5427` 提取目录与 `instance-id`/`status.json` 可见。逐键缺三元组由 Node 与 Kotlin 单测覆盖；Provider/Cordis/闭包/深链/导出脱敏单测与 widget 测试通过。**豁免**：arm64 真机/Android 14+ 渠道、真实 LMK、伴生件缺失设备级注入、真实 SAF/ContentProvider 根与系统保存选择器端到端、双 edition 双活 UI、完整上游四消费者与手机端插件集热更（X7/X9/X10/X11/X13/X15/X24/X36/J17–J20）登记明确豁免，待 M6 真机渠道门禁与后续上游整合复验。 |

## G4 退出检查（逐项）

- [x] **引擎/闭包/伴生件构建与分发可行性结论明确，渠道风险已落文档与决策记录** — 见 [`m4-01-feasibility.md`](m4-01-feasibility.md) 与计划书 M4 进展续三十一；可行性结论、Node 决策、侧载/企业优先与渠道风险均已落文档与决策记录。
- [x] **配置三元组缺失硬失败、无 `~/.dsh` 偷读、launch token 单跳、Cookie authority 绑定通过** — 逐键缺失（Node/Kotlin 单测）+ 模拟器缺配置失败、单跳 303/二次 401、非法 Host 403/Cookie 约束、`status.json`/`capabilities` 无 token/cookie 测试通过；真实设备抓包/扫描登记豁免（X13）。
- [x] **Provider 七契约与 fail-closed 通过；POC 若存在仅临时且标注 `enforcement=partial`** — `android-provider.test.js` 10 例（含真实 Cordis Context 挂载、`ctx.sandbox` absent、`SANDBOX_UNAVAILABLE`、POC descriptor `enforcement=partial`/审计/到期 fail-closed），参数/结果透传与 policy 传递测试通过；POC 未进入默认路径，设备启用/UI 权限档豁免（X9/X11）。
- [x] **双键隔离/切换/深链回落/LMK/覆盖安装/导出/卸载行为通过** — 库级双键/切换/快照隔离；深链 `edition`/`instanceId` 不匹配回落列表（Kotlin 单测 + Flutter widget/桥接测试）；模拟器 SIGKILL→前台返回重启/durable 重建；覆盖安装保留、清数据清空、卸载重装无残留；导出/诊断保存桥与脱敏测试通过。真实 LMK、真实 SAF 选择器、双活 UI/L2 重握手登记豁免（X15/X16 注记）。
- [x] **闭包热更被拒、三方比对扩展与本地 edition 矩阵通过（或登记明确豁免与理由）** — 闭包变更需新 `releaseId`、36 文件 rootfs/伴生件验签与篡改拒绝、`engineAssets` 三方比对通过；本地 edition 矩阵在 x86_64 模拟器与库级测试通过；完整上游四消费者/手机端插件集热更、双活 UI 设备矩阵、J17–J20 上游逐条定义缺失项按明确豁免登记（X7/X9/X10/X11/X13/X15/X24/X36/J17–J20）。

### 明确豁免登记（G4 通过的范围边界）

1. **上游版本/完整闭包豁免**：最新移动预编译 Node（24.22.1 / 26.12.1）仍低于上游完整 `engines`（`^24.22.3 || >=26.13.1`），官方 Node 26.15.1 无 Android 移动预编译。G4 按本地精简 Host 36 文件闭包通过；不宣称完整上游 Host peer/插件生态兼容。完整上游 Host/Cordis 插件闭包、原生扩展与满足 engines 的移动运行时是后续上游整合前置条件，须在引入时重新验证。
2. **真机/渠道豁免**：arm64 实体设备冷启动、Android 14+ 只读加载/W^X/jitless、Play DCL、侧载/企业分发实测未执行；模拟器替代验证经用户授权。分发决策按侧载/企业优先评估，不声明渠道可用；由 M6 真机渠道门禁复验。
3. **设备矩阵豁免**：真实 LMK 设备级注入、伴生件缺失设备级注入、真实 Android SAF/ContentProvider 根、系统保存选择器端到端、双 edition 双活 UI/实时线路/pending/Dock/L2 重握手未执行；库级/模拟器替代验证已登记。
4. **插件生态/发布豁免**：完整手机端可热更插件集与 ①′ 设备级比对、正式发布列车实体与本地 edition 外出线路设备交叉、发布签名信任锚归 M6/后续；当前伴生件是构建期自签名，不是生产信任锚。
5. **上游规格缺口豁免**：J17–J20 上游逐条定义底稿缺失，按 M0 决议不编造、以增补条文与本地基线推进，登记豁免并在底稿补录后复验。

## 验证记录（2026-12-18 续三十一，M4 完成/G4 通过）

- Node：`npm run test:v1` **418 pass / 0 fail**（`android-provider.test.js` 10 例含真实 Cordis Context 挂载/卸载、policy 随调用传递、工具参数/结果无二次 DTO、真实 spawn；`local-host.test.js` 与 `local-engine-closure.test.js` 补逐键配置缺失与内置闭包/伴生件签名完整性；`local-engine.test.js` health/capabilities/403）。
- Flutter：`flutter analyze` 0 issue；`flutter test` **253/253 pass**（新增深链 `edition`/`instanceId` 透传 widget 测试）。
- Android：`:core:model:testDebugUnitTest :core:net:testDebugUnitTest :engine:testDebugUnitTest :app:testDebugUnitTest :app:lintDebug :app:assembleDebug :app:assembleDebugAndroidTest :app:assembleRelease -PskipDependencyChecks=true` **BUILD SUCCESSFUL**；`LocalEditionTest` 覆盖逐键环境缺失、`deepLinkEditionMismatch`/深链回落矩阵。
- Android 15 x86_64 模拟器（zcode_test，headless）：安装本轮 debug/androidTest APK 后 `LocalHostServiceTest` **OK (2 tests)**（真实 Node 24.22.1 启动/令牌单跳/能力校验/SIGKILL 前台返回重启/durable 重建/jobs 空）；`run-as dev.dsh.mobile ls files/local-engine` 可见 `local-0.5.6-3ca34e5b5427`、`instance-id`、`cordis.yml`、`status.json`。
- Release APK：`app-release.apk` **133,435,457 字节**，SHA-256 `3d6c5917fd2f9f546086d20d3c3809b611455b33156c4e08eefbbda67ec3bed5`；`zipalign -c -P 16 4` 通过；`aapt2` native-code 仅 `arm64-v8a`；`assets/local-engine/closure.json` 显示 `releaseId=local-0.5.6-3ca34e5b5427`/36 文件闭包，`assets/legal/LICENSE.node.txt` 随包。
- 校验器：`python3 contract/validate.py`、`python3 tools/validate_target_contract.py`、`python3 tools/validate_traceability.py`、`python3 tools/validate_gate_evidence.py`、`python3 tools/scan_release_hygiene.py`、`git diff --check` 通过（本轮最终复跑记录见计划书续三十一）。
- 追踪矩阵/ledger 已同步：X7/X9/X10/X11/X13/X15/X24/X36/J17–J20 标记豁免并填写明确理由；X8/X12/X14/X16/X17 标记通过并附维度；M4-01 feasibility 与计划书 G4 退出检查更新。G4 通过（范围限定+豁免），G5/G6 未关闭。

## 验证记录（2026-12-18 续三十）

- Node：`npm run test:v1` **414 pass / 0 fail**（真实 spawn 适配器、能力/线路/仲裁切换、health/capabilities/403）。
- Flutter：`flutter analyze` 0 issue、`flutter test` **252/252 pass**。
- Android：`:core:model`/`:core:net`/`:engine`/`:app` 单测 BUILD SUCCESSFUL；Android 15 x86_64 模拟器 `LocalHostServiceTest` `OK (2 tests)`；覆盖安装保留 `instance-id`/会话 JSONL、`pm clear` 清空、卸载重装后本地引擎目录不存在。
- 上轮 release APK 133,407,689 字节（35 文件 rootfs）已被续三十一 36 文件闭包重建替代；G4 当时未关闭。

## 验证记录（2026-12-18 续二十九）

Android 15 x86_64 模拟器手工 `am instrument` 运行 `LocalHostServiceTest`：`OK (1 test)`；`adb install -r` 后 `instance-id` 一致且本地会话测试目录保留，`pm clear` 后清空。上轮 release APK 132,990,197 字节；`zipalign` 通过、仅含 `arm64-v8a`；Node 366 pass、Flutter 247/247。

## 验证记录（2026-12-18 续二十八）

`npm run test:v1` **366 pass / 0 fail**（新增 `android-provider.test.js` 6 例覆盖七契约、POC 诚实标注/到期、观察策略默认关闭、fail-closed 与执行世界坐标/符号链接逃逸）；`flutter analyze` 0 issue、`flutter test` **247/247**；Android app 单测通过。当轮 G4 未关闭，后续由续三十一收口。

## 验证记录（2026-12-18 续二十七）

`flutter analyze` 0 issue，`flutter test` **247/247**（关于导出路径与诊断包保存 2 例）；Android `:app:testDebugUnitTest` BUILD SUCCESSFUL（`LocalLifecycleTest` 显式导出拒绝隐式路径/脱敏 1 例，共 6 例；app JVM 测试 78 例）。

## 验证记录（2026-12-18 续二十六）

`npm run test:v1` **360 pass / 0 fail**（ABI 端口解析、缺显式环境不输出令牌、stdout 令牌单跳/二次 401/Cookie API/426）；`flutter analyze` 0 issue、`flutter test` **245/245**（About 新增 Node 许可证入口）；Android 单测/`:app:assembleDebug`/lint BUILD SUCCESSFUL；Android 15 模拟器 `LocalHostServiceTest` 真实 `:bg` Node 启动/令牌单跳/`host.describe`/状态无 token 通过；release APK 132,965,290 字节，`zipalign` 通过、仅含 `arm64-v8a`。

## 验证记录（2026-12-18 续二十五）

`npm run test:v1` **357 pass / 0 fail**（`local-lifecycle.test.js` 5 例 JSONL/缓存/低电量/导出/本地线路，`release-manifest.test.js` engineAssets 校验，`release-train.test.js` 三方比对）；Android 单测/`:app:assembleDebug`/lint BUILD SUCCESSFUL（`LocalLifecycleTest` 5 例与 `LocalEditionTest` 5 例）；当轮 G4 未关闭。

## 验证记录（2026-12-18 续二十四）

`npm run test:v1` **351 pass / 0 fail**；`flutter analyze` 0 issue、`flutter test` **245/245**；Android 单测/`:app:assembleDebug`/lint BUILD SUCCESSFUL（`LocalEditionTest` 5 例：显式环境三元组/相对路径/cwd、launch plan、闭包 releasesId 门、edition 仲裁、引擎闭包清单校验）。

## 验证记录（2026-12-16 续四）

`npm run test:v1` **270 pass / 0 fail**（`local-host.test.js` 3 例）；工具链补齐并复跑 Flutter `analyze` 0 issue / `test` 209/209、Android 单测/lint/`:app:assembleDebug`、Go 全模块通过；当轮尚未构建引擎/`:bg`/Provider/矩阵。
