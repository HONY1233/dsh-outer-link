# P-04 M6 证据（发布列车与门禁基线）

> **状态**：**M6/G6 条件通过（纯模拟器范围，明确豁免；用户决定 2026-12-18）**。模拟器验证通过：AVD `zcode_test`（Android 15 x86_64）仪器测试 11 例与首页冷启动通过；真实设备、真实上游 Host、真实 provider 账号、外部通道端到端、灰度数据与旧实现物理归档未执行或按明确豁免登记，不声称通过。**2026-12-19 用户批准公开仓库源码地址并指示发布**：已构建 `0.5.6 (12)` 发布候选（arm64，133,435,457 B，SHA-256 `6c8971478c40f8ca73153f5f7e8c0d278c9b2ec40f74d343c0e32b8448de11aa`，v2+v3，源码地址注入），`tools/verify-release.sh`、发布卫生与契约/追踪/门禁校验通过，并创建 GitHub Release `v0.5.6`（资产 `dsh-mobile-0.5.6-arm64.apk`，远端 digest 与本地一致）；纯模拟器验收口径不变，真机/账号/外部通道/灰度/F25/A29 实体批次仍为豁免。

## 已落地（本轮）

| 工作包 | 状态 | 产物/测试 |
|---|---|---|
| M6-01 发布 manifest 与 `releaseId` | 库级 + 校验 CLI 完成 | `release-manifest.js` 必填字段/`cookieMaxAgeDays=30`/闭包哈希；`release-train.js` 确定性 `releaseId` 与不可变字段检查；`contract/shared/release-manifest.schema.json` + fixture；`release-train.test.js`；新增 `scripts/release-manifest.mjs`（`compute-release-id`/`verify-manifest`/`verify-triple`/`lifecycle`/`rollback`/`skew`，仅输出决策字段，不回显 manifest/capabilities 载荷）与 `test/mobile-v1/release-manifest-cli.test.js` 5 例 |
| M6-02 批次状态与三方比对 | 库级基线 + CLI | `release-train.js` `verifyTriple`（manifest↔capabilities↔engine 闭包/插件集）、`createRollbackMonitor`（generation404≥3、401 超基线 2 倍、cliChecksumFailRate 超阈值；回滚不产生新 releaseId/CONTRACT）；`release-train.test.js`；`scripts/release-manifest.mjs verify-triple|rollback` 可脚本化校验。真实发布批次/整列回滚执行未接线 |
| M6-03 版本倾斜与资产纪律 | 库级完成 | `release-train.js` 实现 semver 解析/比较/范围（`||`、比较器合取、`^`/`~`、预发布匹配规则），`evaluatePeerSkew` 使用真实 semver 评估，越窗只告警不断连不清凭据；`bootstrap-runtime.js` 新增 `snapshotBootstrapAssets`/`restoreBootstrapAssets`（校验部署清单/摘要、0700/0600/0400/0500 权限、原子交换、篡改或缺失失败关闭且不动目标目录）；对应测试通过 |
| M6-04 升级/回退与数据迁移 | **迁移/备份/回退脚本 + 操作手册 + 本地隔离演练完成（真机覆盖安装未做）** | 新增操作手册 [`migration-runbook.md`](migration-runbook.md) 与本地隔离演练记录（临时 `DSH_HOME`：plan/dry-run/backup/backups/rollback 全通，权限 700/600、输出脱敏、legacy 保留）；新增 CLI `--backup`/`rollback` 脱敏用例（`migration.test.js` 6 例）。原有 `lib/mobile-v1/migration.js` 与 `scripts/migrate-mobile-v1.mjs`：`plan`/`migrate`/`backups`/`rollback`；只读巡检不返回设备名/凭据/ticket 值；复制 legacy `devices.json`/`instance.json` 到统一 v1 路径（0600/0700、原子写、设备按身份合并、冲突拒绝、上限 16 检查），不删除/不改动 legacy 目录以保留旧实现回退，配对票据不迁移并告警；配置映射丢弃 `cloudflare.tokenFile` 等凭据文件引用并告警、保留 safe 字段、生成 `mobile-v1.json`；`backup` 生成快照并可按 `backupId` 原子恢复；`test/mobile-v1/migration.test.js` 覆盖巡检/迁移/冲突/备份恢复/配置映射/CLI。真实覆盖安装与重配对演练未执行 |
| M6-05 全量门禁自动化 | 库级基线 + CI 接入 + 台账收口 | `tools/validate_gate_evidence.py` + `contract/shared/gate-evidence-ledger.json`：逐项覆盖 F15–F28/A19–A30/J9–J20/X1–X60（98 项）、门禁 ①′–⑧、`caseId` 含 `releaseId`、pass 必须带证据+维度、waived 必须带理由、禁止家目录路径；`lib/mobile-v1/host-json-fields.js` 校验宿主 JSON 可选字段类型/封闭枚举且不默认填充；新增 `test/mobile-v1/host-json-fields.test.js`；CI `contract` job 已挂 `validate_gate_evidence.py`。当前台账 **pass=72 / waived=26 / skipped=0**（F25、A29 按纯模拟器范围明确豁免）；门禁 ①′/⑥/⑦/⑧ 为 waived，门禁 ⑤ 覆盖 98 项逐项登记 |
| M6-06 真机与灰度矩阵 | 完成（纯模拟器范围收口；真实设备/账号/灰度明确豁免） | 新增 [`gray-matrix.md`](gray-matrix.md)：门禁 ⑦ 八类矩阵节点、已有库级/模拟器证据、门禁 ⑧ 四指标/渠道比例/换代率与自动回滚阈值定义及实测记录模板；2026-12-18 模拟器复验记录见下。真实设备、真实上游 Host/provider 账号、外部通道端到端与灰度数据按用户决定明确豁免，不记为通过 |
| M6-07 文档与检查清单闭环 | 完成（核对记录与索引同步；物理归档待实际切换执行） | 新增 [`checklists.md`](checklists.md)：B.1–B.9 逐项核对（库级/模拟器可核对项与未执行/豁免项分列）；同步 `docs/migration/README.md`、`docs/README.md` 与根 README 阶段状态；`规格增补条文` 与旧实现物理归档条件按用户决定为模拟器验证通过（现已满足），但 `host-plugin/` 仍被 CI/脚本/测试直接引用、回退路径未切换，物理移动待实际切换动作，本文件不声称已归档 |
| M6-08 切换与发布就绪 | 完成（候选已构建/核验并发布 v0.5.6；物理归档待实际切换） | `tools/verify-release.sh --manifest FILE` 接入 `scripts/release-manifest.mjs verify-manifest` 校验 schema/版本匹配，CLI/文本输出附 manifest 校验状态；[`switch-archive-plan.md`](switch-archive-plan.md) 记录发布候选/回退包/切换/旧实现归档策略。2026-12-19 按用户批准用当前公开仓库地址注入 `DSH_SOURCE_URL` 构建 `0.5.6 (12)` 候选并通过 `verify-release.sh --source-url ... --version 0.5.6 --version-code 12 --json`（v2+v3、zipalign、ABI、源码地址、SHA-256）；推送 tag `v0.5.6` 并创建 GitHub Release，资产 `dsh-mobile-0.5.6-arm64.apk` 远端 digest 与本地一致；`tools/scan_release_hygiene.py` 1551 files / 0 findings |

## 范围与豁免（纯模拟器收口）

- **已实测**：AVD `zcode_test` Android 15 x86_64，Wi-Fi 连接 AndroidWifi 后，Android instrumentation 11 例全部通过（`AlertsInstrumentedTest` 2、`CredentialStoreTest` 3、`QrDecodeTest` 2、`LanDiscoveryTest` 2、`LocalHostServiceTest` 2）；debug APK 冷启动 `dev.dsh.mobile/.FlutterMainActivity` 成功（Top resumed，无 FATAL）。`AlertsInstrumentedTest` 对异步通知发送/清除改为有界轮询（测试稳定性修复）。
- **明确豁免/未执行**：真实设备六链路与稳定性四件套、真实上游 Host 逐方法抓包、真实 provider 账号登录/绑定/解绑、ZeroNews/节点小宝真实外部通道端到端、灰度四指标/渠道比例/换代率采集、0.5.6 → 新形态真机覆盖安装与旧 host-plugin 实际回退启动、旧实现物理归档（待实际切换）。
- **台账**：F15–F28/A19–A30/J9–J20/X1–X60 共 98 项：72 pass / 26 waived / 0 skipped；F25/A29 的库级/CLI 逻辑已测但实体发布列车/发布批次未执行，按明确豁免登记，不记为通过。
- **归档与发布执行**：用户选择“纯模拟器”范围收口；归档时点为模拟器验证通过后（条件已满足，物理归档待实际切换）；2026-12-19 用户批准当前公开仓库源码地址并指示提交/推送/发布后，已构建并核验 `0.5.6 (12)` 发布候选并创建 GitHub Release `v0.5.6`；未创建发布列车批次、未做灰度采集、未做旧实现物理归档。

## 验证记录（2026-12-19，发布候选与 GitHub Release）

按用户指示“提交推送，发布”与确认的当前公开仓库源码地址，执行 `./tools/build-android.sh :app:assembleRelease -Pdart-defines="$DEF"`（`DEF` 为 base64 编码的 `DSH_SOURCE_URL`）生成候选；`tools/verify-release.sh --source-url <当前公开仓库地址> --version 0.5.6 --version-code 12 --json` 返回 `ok:true`：`package=dev.dsh.mobile`、`versionName=0.5.6`、`versionCode=12`、`label=DeepSeek Harness`、仅 arm64、`sizeBytes=133435457`、`sha256=6c8971478c40f8ca73153f5f7e8c0d278c9b2ec40f74d343c0e32b8448de11aa`、v2+v3 签名且证书 SHA-256 `9fe8eb77cc85434b61831e329770e92cbd7f73967068bd9d9e192daf63580498`、`zipalign=true`、`sourceUrlPresent=true`；本次未提供 release manifest 文件（`manifest:null`；`--manifest` 可选校验保留，发布列车/实体批次仍豁免）。`python3 tools/scan_release_hygiene.py` 报告 1551 files / 0 findings；`validate_traceability.py`、`contract/validate.py`、`validate_target_contract.py`、`validate_gate_evidence.py` 与 `git diff --check` 均通过。已推送 tag `v0.5.6`（指向构建源提交 `e90b5c02f7fcda01df8d6b5679ec6cca9c7d0dce`）并创建 GitHub Release `DeepSeek Harness 0.5.6`，上传 `dsh-mobile-0.5.6-arm64.apk`；`gh release view v0.5.6` 返回资产大小 133,435,457 B、digest `sha256:6c8971478c40f8ca73153f5f7e8c0d278c9b2ec40f74d343c0e32b8448de11aa`（与本地一致）、`state=uploaded`。纯模拟器豁免口径不变，真实设备/账号/外部通道/灰度/F25/A29 实体批次未执行、不声称通过。

## 验证记录（2026-12-18 续十一，纯模拟器收口）

用户决定后执行模拟器复验：先 `./gradlew --stop`/清理 Kotlin daemon 并按 AVD 配置启动 headless emulator；连接 AndroidWifi 后安装 debug 与 androidTest APK；运行 `adb shell am instrument` 覆盖全部 5 个 instrumentation 测试类共 **11/11 通过**（含真实嵌入式 Node 引擎启动/令牌单跳/LMK 前台恢复、Keystore 凭据隔离、通知渠道、NSD 发现、QR 解码）；`am start -W` 冷启动首页成功（TotalTime 3075ms，Top resumed `FlutterMainActivity`，logcat 无 `FATAL EXCEPTION`）。发现并处理两类环境/测试问题：`AlertsInstrumentedTest` 对异步通知改用有界等待；headless emulator 需连接 AndroidWifi 后 NsdManager 才完成注册。
同步：`contract/shared/gate-evidence-ledger.json` F25/A29 改为 waived（豁免字段说明纯模拟器范围且不记为通过），门禁 ①′/⑥/⑦/⑧ waived、⑤ pass；`docs/migration/p04-traceability-matrix.md` 状态/记录更新；`gray-matrix.md`、`checklists.md`、根 README、`docs/README.md`、`docs/migration/README.md`、计划书与立项书同步为 M6/G6 条件通过（纯模拟器范围，明确豁免）。未构建发布候选、未创建 GitHub Release、未做物理归档、未修改版本号。

## 验证记录（2026-12-18 续十，M6 首轮）

新增 `scripts/release-manifest.mjs`（六命令校验 CLI）与 `test/mobile-v1/release-manifest-cli.test.js` 5 例；`tools/verify-release.sh --manifest` 接入 manifest 校验并用现有 APK 验证拒绝版本不匹配/匹配 manifest 继续到源码地址检查（当前缺省构建未注入 URL，不是合规候选）；新增 `docs/evidence/p04-m6/{gray-matrix.md,checklists.md,switch-archive-plan.md}` 并将 M6-06/M6-07/M6-08 状态与实际执行情况同步到迁移索引、根 README、docs 索引与计划书。真机/真实账号/外部通道/灰度/合规候选构建与切换均未执行，不记为通过。

## 验证记录（2026-12-18 续九，M0–M5 证据同步）

M6 前置项核对完成：M0–M5 追踪矩阵/门禁台账已同步为 **pass=72 / waived=24 / skipped=2**（仅 M6 的 F25、A29 保持 skipped；F19/X6 远端续期驱动、A21/X7–X13/X24/X27/X36 与 J9–J16 上游定义缺口登记明确豁免并附理由）；Flutter/Android `answererState` 默认 fail-closed `stub`，`authenticatedUrl` 纳入单 tap 脱敏与字段扫描。验证：Node **425 pass / 0 fail**、Flutter **262/262**（analyze 0 issue）、Android 测试/lint/debug/release 构建通过；契约/目标契约/追踪/门禁/发布卫生/`git diff --check` 通过。M6 仍未关闭：真实上游 Host/账号/外部通道端到端、真机/灰度矩阵、迁移覆盖安装与旧实现回退、发布候选/发布卫生终审与对外发布仍未执行；无发布候选、未对外发布。

## 验证记录（2026-12-18 续八）

M6-08 卫生基线：新增 `tools/scan_release_hygiene.py` 并接入 CI `contract` job；按 `git ls-files --cached --others --exclude-standard` 扫描 1520 个交付文件，检查个人家目录路径（占位用户名白名单）、私钥块与 TLS 降级开关（测试/文档/transport-safety 策略模块与本地 relay preview 工具按理由白名单），结果 0 findings。检查期间确认未跟踪的 `android/keystore.properties`/`local.properties`/Flutter 临时生成文件被 git 忽略，不属于交付物；未发现真实密钥或个人信息。发布候选构建、旧实现切换与 GitHub Release 仍未执行，均待用户确认。

## 验证记录（2026-12-18 续七）

M6-04 补齐操作手册 [`migration-runbook.md`](migration-runbook.md) 与本地临时目录演练：`plan` 摘要不含设备名/凭据/ticket；`migrate --dry-run` 不落盘；`migrate --backup` 产出快照并告警未迁移票据/凭据文件引用；`backups`/`rollback` 恢复迁移前 v1 文件；目录/文件权限 700/600；legacy 目录保留；迁移输出扫描无占位密钥/票据/凭据路径泄漏。`test/mobile-v1/migration.test.js` 扩充至 6 例（CLI backup/rollback 脱敏与权限）。`npm run test:v1` 后续复跑 **378 pass / 0 fail**。真机/模拟器覆盖安装与旧实现回退仍未执行，不记为 G6 通过。

## 验证记录（2026-12-18 续六）

M6-05 补齐库级门禁自动化：`contract/shared/gate-evidence-ledger.json` 以机读行登记全部 98 项 F/A/J/X（当前 88 skipped、10 blocked，未把未执行写成通过）与 ①′–⑧ 门禁；`tools/validate_gate_evidence.py` 校验 schema、覆盖完整性、`caseId` 携带 `releaseId`、pass 证据与维度、waived 理由、门禁齐全与个人信息路径扫描，并接入 CI `contract` job。新增 `lib/mobile-v1/host-json-fields.js` 与 4 例单测，校验 29 个宿主 JSON 可选字段的类型、封闭枚举、surface/privileged 键与闭包摘要格式，缺失字段保持缺失不默认 `true`。`python3 tools/validate_gate_evidence.py`、`validate_target_contract.py`、`validate_traceability.py` 均通过。G6 仍需真实功能/真机矩阵逐项证据。

## 验证记录（2026-12-18 续五）

M6-03 补齐：`release-train.js` 新增 `parseSemver`/`compareSemver`/`satisfiesSemverRange` 并让 `evaluatePeerSkew` 按真实 semver 范围判定（含预发布只在同 major.minor.patch 元组携带预发布时允许匹配、非法版本/范围/缺失范围分别给出 reason；越窗仍仅 `warn:true`，`disconnect:false`、`clearCredentials:false`）。`bootstrap-runtime.js` 新增 `snapshotBootstrapAssets`/`restoreBootstrapAssets` 整目录快照与恢复，验证 `deployed.json` 与每个文件摘要，目录/可执行文件/普通文件按 0700/0600/0400/0500 权限重建并原子交换；快照缺失、被篡改或非预期权限时失败关闭且保留当前目标目录。`npm run test:v1`：**368 pass / 0 fail**（`release-train.test.js` 6 例、`bootstrap-runtime-cli.test.js` 6 例）。M6-03 库级完成；真实发布列车的资产目录切换/恢复演练仍待 M6-04/M6-06/M6-08。

## 验证记录（2026-12-16 续四）

`npm run test:v1`：**270 pass / 0 fail**（含 `migration.test.js` 5 例与迁移 CLI 子进程检查）。工具链已补齐并复跑 Flutter `analyze` 0 issue / `test` 209/209、Android 单测/lint/`:app:assembleDebug`、Go 全模块通过（见 M1 续五）；仍未创建 release candidate、未做真机覆盖安装/迁移演练、未上传/发布 GitHub Release。
