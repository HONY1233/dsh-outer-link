# P-04 附录 B 检查清单核对（B.1–B.9）

> **状态**：M6-07 文档核对记录（2026-12-18）；不是验收通过声明，验收仍只有规格书两份入口。
> **口径**：`[x]` 表示已在仓库库级/模拟器/契约/文档范围内核对并有证据；`[ ]` 表示未执行（真机、真实账号、外部通道、完整上游闭包）或已登记明确豁免，均不得写成通过。用户 2026-12-18 决定 M6 按纯模拟器范围收口后，本文所有 `[ ]` 项按“明确豁免（纯模拟器范围）”登记；2026-12-19 用户批准公开仓库源码地址并指示发布后，已构建/核验 `0.5.6 (12)` 候选并创建 GitHub Release `v0.5.6`（详见 `switch-archive-plan.md`），不改变纯模拟器与 `[ ]` 豁免口径；`host-plugin/`、旧桌面面板与 `规格增补条文` 的物理归档条件（模拟器验证通过）已满足，但实际移动待生产切换动作执行。来源为 [`规格增补条文`](../../spec/DeepSeek-Harness-规格增补条文.md) 附录 B 原文；逐项对应证据见追踪矩阵、`gate-evidence-ledger.json` 与各阶段证据 README。

## B.1 条文完整性

- [x] U1 插入后交叉引用无悬空；章号重排映射已应用 — `python3 tools/validate_traceability.py` 链接/ID 校验通过；上游完整底稿缺失仍按 M0 缺口登记。
- [x] U2/U4 事件-动作表与状态机不变量一致；U3 固定失败是安全红线 — `activation-gate.test.js`/`m3-stability.test.js` 与拒绝降级策略测试通过（库级）。
- [x] U13/U14 前置项同批并入；U15 `instanceId` 分区不与 `releaseId` 全局列车号冲突 — `DeviceStore` 双键分区与 `release-train.js` `releaseId` 测试通过。
- [x] U18 运行时 `features` 只能关不能增；U20 宿主重启未造第二层状态重建 — `capabilities`/`local-engine.test.js`、`capabilities.js` 测试通过。
- [x] U21 排队项未并入 L4 pending 表；U22 回滚不产生新列车号、不改 CONTRACT、不清凭据 — `interactions.test.js`、`release-train.test.js` 通过。
- [x] U23 比对失败属发布门禁层、未映射手机端错误码；U26 审计不进诊断包 — `diagnostics.test.js`、`security-field-scan.test.js` 与错误分层测试通过；真实发布批次未接线。
- [x] F1–F28 / A1–A30 / J1–J20 / X1–X60 在门禁、判定线、落点表一致 — `validate_traceability.py` 与 `validate_gate_evidence.py` 覆盖 98 项；未冻结上游项按豁免登记。
- [x] §4 类七处配套修订全部落盘 — 总纲 v2.0 合并版、矩阵、计划书与门禁台账已同步。

## B.2 官方基线与 edition

- [ ] OA-02 宿主侧 answerer 能力状态已实测，审批链按「框架就绪/执行未落地」降级 — 客户端默认 fail-closed `answererState=stub` 与只读审批/提问卡测试已通过；**真实上游 answerer 实测未执行**（豁免登记至 M6/上游冻结）。
- [x] OA-03 `interactions` 按设备角色分流；OA-07 prompt `requestId` 与 BFF 幂等键显式映射 — `interactions.test.js`、`handler-write-replay.test.js`、`official-host.test.js` 通过（库级；真实上游抓包未执行）。
- [x] 官方信任栅栏零放宽 — `transport-safety.js`/`trustedHosts`/cookie Path 与请求头拒绝测试通过。
- [x] ED-02「A 收编 B」唯一裁决，Node 内未叠加正式 `ctx.sandbox` Provider — ADR-003/ED 库级边界与 `local-engine` 测试通过。
- [x] ED-05 七条契约清单复刻、fail-closed 未静默吞掉；ED-06 `targetKey` 不透明 — `local-engine-closure.test.js`、`targetKey` 测试通过。
- [x] N-01 启动令牌只经 stdout→门卫单跳 — `local-engine.test.js`/`security-field-scan.test.js` 通过（库级；真机日志/诊断验证未执行）。
- [x] N-02 配置三元组显式注入，缺项失败且无 `~/.dsh` 偷读 — `local-engine` 环境构造与测试通过。
- [x] N-03 双键分区同一时刻一个 active；N-04 引擎重启只重建 durable event — `local-edition.test.js`/`local-engine.test.js` 通过。
- [x] N-05 内置插件闭包绑定 `releaseId`，热更被拒 — `local-engine-closure.test.js`、`release-train.test.js` 通过（完整上游闭包豁免）。
- [x] §5.4 十项逐项落盘 — `docs/migration/p04-traceability-matrix.md` §1.2 十行与 `events-host-boundary.test.js` 等通过。
- [x] `details` 服务端必填、BFF 脱敏不省略 — `official.test.js`、`security-field-scan.test.js`、`diagnostics.test.js` 通过。
- [x] Cookie 30 天进 manifest、不与 `peerState=expiring` 互推；`authenticatedUrl` 只在宿主启动授信链 — `release-manifest.test.js`、`redaction.js` 与字段扫描测试通过（真实设备抓包豁免）。
- [x] 历史分页 `loadOlder` 50 / `loadThrough` 200 同 fold — `sessions-resume.test.js`、`M5HistoryTest`、`bridge_test.dart` 通过。
- [x] `fs-observation-policy` 默认 `disabled:true`，白名单外不输出 — `local-engine`/策略测试通过（四消费者集成豁免）。
- [x] 状态诊断位只读，未新增能力位/未进 `ConnectionLine` 派生 — `diagnostics.test.js`、`m5-discipline.test.js`、Flutter/Android 状态投影测试通过。

## B.3 功能入口与特权集

- [x] `surfaceStates` 13 键只读；P0 五项落点齐备、`session/create` 必带 `workspaceId`、无工作区引导 — 宿主/Android/Flutter 测试与模拟器验证通过（真机矩阵待执行）。
- [x] P1 只读面板复用单一事件流，`session-query` 缺失入口 `absent`、jobs 不谎称恢复 — M5 运行态面板测试与客户端降级测试通过（真机待执行）。
- [x] `discoverModels` 只读档、`llm.balance` 未复活、`tool-cordis` 受闭包绑定 — `privileged-bff.test.js`、`m5-discipline.test.js`、M5 面板测试通过。
- [x] 原生通知与六渠道推送不重复，U14 权限门生效 — `AlertsTest`、`startup_test.dart`、模拟器验证通过（真机待执行）。
- [x] 三档白名单逐方法 scope、6 步验签、二次确认、`requestId` 幂等、审计 — `privileged-bff.test.js`、`handler-write-replay.test.js` 通过（未冻结交互/凭据 wire 豁免登记）。
- [x] 凭据经 Keystore 封装，值不进二维码/静态资源/日志/诊断包/审计原文 — Android Keystore/模拟器 `CredentialStoreTest` 与脱敏测试通过（真实设备验收待执行）。
- [x] `privilegedStates` 只读、未进能力位与 `ConnectionLine` 派生 — `privileged.test.js`、`diagnostics.test.js`、Flutter 设置页测试通过。
- [x] 规格书 §13 的 6 类旧口径已由 D-47 同步为「旧结论 → 现行」 — 总纲 v2.0 与追踪矩阵已落盘。

## B.4 外部通道

- [x] 两家服务未进 `lib/mobile-v1/` / `runtimeClosureHash` / APK 交付物 / `releaseId` 发版 — `provider-runtime.test.js` 与闭包测试通过（真实账号端到端未执行）。
- [x] 三条 `channel` 均 `source=host` 只读、上限 16、`linesRevision` 单次刷新 — `providers.test.js`、`provider-runtime.test.js`、`linesRevision` 测试通过。
- [x] ZeroNews 经 ingress door；回环来源约束、TLS 终止不放行 trustedHosts、cookie Path 绑定 — 策略/信任栅栏测试通过（真实通道端到端豁免）。
- [x] BasicAuth/IP 白名单/地址围栏/访问密码/来源限定不替代 6 步验签，403 与 `SCOPE_DENIED` 分层 — `providers.test.js`、`transport-safety.test.js` 与错误分层测试通过。
- [x] 节点小宝配额耗尽 → `locked` + 解释行 + 切通道，不改 `phase`；`rotates:true` 不进二维码 — `providers.test.js`、`ExternalChannelTest` 通过（真实配额场景豁免）。
- [x] `iepose-mesh` 未装客户端入口 `absent` 且有等价可点入口；`100.x` 未放宽 trustedHosts — `ExternalChannelTest`、`providers.test.js` 通过。
- [x] 明文 `http://` 被拒、P2P↔中转不改变派生、无后台常驻轮询 — 安全/通道消费测试通过。
- [x] AuthToken/账号凭据/隧道密钥在脱敏白名单，交付物与日志零命中 — 脱敏/字段扫描测试通过（真实设备全量扫描待执行）。
- [ ] X31–X36 挂门禁 ⑥，门禁 ⑦ 外部通道矩阵节点就位，`channel` 维度生效 — 门禁 ⑥ 台账与矩阵行已就位（`channel` 维度已写入）；**真实账号五态/外部通道端到端矩阵未执行**，仅库级/模拟器消费验收。

## B.5 登录接口面板

- [ ] 面板为 `localOnly` 网页 + CLI，未进桌面面板/APK、未内嵌四家登录 SDK — 库级 `providers.js` 面板路由/localOnly/无 SDK 依赖测试通过；**未在桌面面板/APK 外真实容器跑端到端**。
- [ ] 四家 provider 均可完成登录/绑定/解绑并发布 `channel`；写侧/读侧成立 — 状态机/解绑/线路刷新库级测试通过；**真实 provider 账号登录端到端未执行**（缺真实账号与上游冻结）。
- [x] 面板写需 `admin` + 6 步验签 + 二次确认 + `requestId` 幂等；匿名写被拒 — `providers.test.js`、激活门禁与重放测试通过。
- [x] 五态状态机不进 `capabilities`、不新增能力位、不进 `ConnectionLine`；配置变更只触发 `linesRevision` — `providers.test.js`、`provider-runtime.test.js` 通过。
- [x] `ACTIVATING 503` 复用同一 `requestId`；`enabled` true→false 不热更闭包 — `providers.test.js`、`handler-write-replay.test.js` 通过。
- [ ] auth key/tunnel token/AuthToken/账号凭据在二维码/静态资源/日志/诊断包/审计/APK 中 0 命中 — 库级脱敏/字段扫描通过；**真实交付物与 APK 全量扫描未执行**。
- [x] 五类面板错误分层、不映射手机端错误码；手机端只见 `locked`/`absent` + 解释行 — `providers.test.js`、`ExternalChannelTest`/Flutter 模型测试通过。
- [ ] X37–X42 挂门禁 ⑥，门禁 ⑦ 面板矩阵节点就位，`panel` 维度生效 — 门禁/维度与矩阵节点已登记；**真实账号面板端到端未执行**。

## B.6 安装后自举与扫码即用

- [ ] 无外部账号完成安装→自举→扫码→`ready`；至少一条稳定可扫线路；Quick Tunnel 未作默认 — 库级 `g2-flow.test.js` 与模拟器 `LocalHostServiceTest` 自举/`/connect` 通过；**真机安装与真实扫码链路未执行**。
- [x] CLI 资产随 `releaseId` 发版并进 `runtimeClosureHash`/三方比对；第三方客户端与凭据未进闭包 — `release-manifest.test.js`、`local-engine-closure.test.js`、`release-train.test.js` 通过。
- [x] SHA-256 逐项通过、目录 0700/文件 0600 只读、不联网下载未验签二进制；共装身份比对先于自举 — `bootstrap-runtime`/`local-engine-closure.test.js` 与权限测试通过。
- [x] 二维码 `dshpair://` proto:1/120s/双键/零凭据/首扫作废；`rotates:true` 不进码 — `pairing-contract.test.js`、`g2-flow.test.js`、`providers.test.js` 通过。
- [x] 扫码经 `/connect` 且未绕过 6 步验签；过期/已用/来源不受信任收敛正确 — `g2-flow.test.js`、`transport-safety.test.js` 通过（真机扫码未执行）。
- [x] `instanceId` 只生成一次；503 复用 `requestId`；卸载撤销资产不清归档 — `local-edition.test.js`、`bootstrap-runtime`/模拟器测试通过。
- [x] 校验失败/伴生件缺失硬失败不静默降级；provider 登录失败不阻断扫码；无后台常驻轮询 — `bootstrap-runtime`、`providers.test.js` 通过。
- [x] `bootstrapState` 只读、不新增能力位、不与面板五态互相推导；X43–X48 门禁/`bootstrap` 维度生效 — `diagnostics.test.js`/台账覆盖；真实设备字段抓包未执行（豁免登记）。
- [x] `sha256` 完整性不冒充来源认证；不执行工作区同名二进制/用户可写路径资产 — `bootstrap-runtime`/`local-engine-closure.test.js` 通过。
- [x] 截图/复制文本不写日志、不进诊断包、不自动上传；回环探测不回显资产版本与路径 — 脱敏/诊断包/UI 测试通过（真机截图验证待执行）。

## B.7 自举重入与配对生命周期

- [x] 八类重入幂等、`instanceId` 跨重入稳定；仅资产哈希变随新 `releaseId` 重解包+重发码+`linesRevision`+1 — `bootstrap-runtime`/`release-train.test.js` 通过（库级）。
- [x] `cli-assets.json` 七字段进闭包与三方比对；三平台 `os/arch` 与 `dsh --version` peer 范围对齐 — `local-engine-closure.test.js`/`release-train.test.js` 通过；三平台真机/完整闭包豁免。
- [x] 失败五分类封闭；不联网下载未验签二进制、不改 PATH、不写全局配置、不注册开机自启 — `bootstrap-runtime`/失败分类测试与策略扫描通过。
- [x] 面板与 CLI stdout 同源同票据；可达性预判只提示不改码、不改 `phase`；复制文本零凭据 — `g2-flow.test.js`/本地 CLI 测试通过。
- [x] `ready` 不自动建会话、首会话 `workspaceId` 必传；撤销只作用目标 `instanceId`、切换电脑不重扫 — `g2-flow.test.js`、Android/Flutter 测试通过。
- [x] 120s 单调钟；诊断包不带资产二进制/清单原文/票据值/`identity.json`；审计只记类型与资产名 — `pairing-contract.test.js`、`diagnostics.test.js`、`security-field-scan.test.js` 通过。
- [x] 回环端口/authority/cookie Path 分离；`PORT_CONFLICT` 硬失败，换端口重发码+`linesRevision`+1 — `bootstrap-runtime`/`providers.test.js` 通过。
- [x] `bootstrapState`/`cliAssetsHash`/`bootstrapFailure` 只读；X49–X54 门禁/自举运维矩阵节点就位 — 台账/矩阵已登记（真机矩阵未执行，维度已覆盖）。
- [x] `devices.json` 双键分区/凭据引用加密/0600/上限 16/解密失败不覆盖；撤销删目标行 — `DeviceStore`/`CredentialStoreTest`/`migration.test.js` 通过（真机 Keystore 验收豁免）。
- [x] 倾斜窗口内资产目录按宿主新清单、不因 APK 倾斜回退、不热更资产、废弃字段 ≥2 个 `releaseId` — `release-train.test.js`、`bootstrap-runtime` 快照/恢复、`local-edition.test.js` 通过（真实倾斜真机演练未执行）。

## B.8 首次运行与 CLI 运维

- [x] 引导一次性不常驻不轮询；权限按需申请，拒绝不反复弹窗、不改 `phase`、不伪装连接失败 — `startup_test.dart`、模拟器权限拒绝记录通过（真机待执行）。
- [x] `ready` 不自动建会话；首会话 `workspaceId` 必传，无工作区给引导不静默回退 `cwd` — `g2-flow.test.js`、Android/Flutter 测试通过。
- [x] CLI 六命令读写分流；写命令 `admin`+6 步验签+二次确认+`requestId`；CLI 不因本机跳过验签 — 宿主 CLI/路由与权限矩阵测试通过。
- [x] `status`/`verify`/`doctor` 输出单一 tap 脱敏，不显资产原文/票据值/`identity.json`/`details` — `redaction.js`/`security-field-scan.test.js`/CLI 测试通过。
- [x] 回滚后 `cliAssetsHash`↔`runtimeClosureHash`↔ manifest 一致；资产目录与鉴权链同进退、不发新 `releaseId` — `release-train.test.js` 三方比对 + `bootstrap-runtime` 整目录快照/恢复通过（真实整列回滚演练未执行）。
- [x] 并发扫码原子单一 winner；loser 可操作收敛、不自动重发码；撤销优先、503 挂起复用同一 `requestId` — `pairing-contract.test.js`、`g2-flow.test.js`、重放测试通过。
- [x] 自举日志 UTC+8 与单调钟不混用；`doctor` 诊断包限额达标；审计只记命令名与操作类型；无后台常驻轮询 — `log-policy.js`/`diagnostics.test.js`/`audit` 测试通过。
- [ ] X55–X60 挂门禁 ⑥，门禁 ⑦ 首次运行 CLI 矩阵节点就位 — 台账门禁 ⑥ 与矩阵节点已登记；**真机首次运行/并发扫码/整列回滚实测未执行**。
- [x] 自举四项指标只进灰度门禁、`cliChecksumFailRate` 超阈值自动整列回滚、不另开采集通道 — `release-train.js` `ROLLBACK_DEFAULTS.cliChecksumFailRate=0.05` + `release-manifest-cli.test.js` 验证；真实灰度数据未采集。
- [ ] `deviceStoreIntact`/`skewAssetConverged` 机读线生效；排障补设备库/倾斜/敏感材料三分支 — 口径与矩阵已登记；**真机实测未执行**（见 `gray-matrix.md`）。

## B.9 执行纪律

- [x] 所有 D 项按 §12.1 定位规则在规格书正文唯一定位或小节级定位；未使用 replace-all — `validate_traceability.py` D-01…D-80 唯一性检查通过；总纲 v2.0 已落盘。
- [x] 唯一性计数只在规格书正文进行；本文/代码块/附录未作为替换目标 — M0 并入留痕与总纲变更记录已记录。
- [x] G1–G10 十组同步并入、无交集无遗漏 — 总纲 v2.0 与矩阵 G1–G10 回填通过。
- [x] 并入后悬空引用 = 0，规格书新正文成为唯一依据 — 文档链接检查通过；上游底稿缺失仍登记为缺口而非伪造。
- [ ] 门禁 ⑥ 挂 F15–F28 / X1–X60，门禁 ⑦ 八个真机矩阵节点就位 — 门禁 ⑥ 台账与门禁 ⑦ 矩阵定义已在 `gray-matrix.md` 落盘；**真机矩阵执行未完成**。
- [ ] 验收仍只有两份入口；本文标注「已并入」后归档 — 验收入口保持不变；`规格增补条文` 作为条文索引仍被活跃引用，**归档动作待 M6 收口确认后执行**。

## 汇总

- `[x]` 项为库级/模拟器/契约/文档可核对项；`[ ]` 项集中在真实设备、真实上游 Host、真实 provider 账号、外部通道端到端、真机解码/并发/灰度与规格底稿归档。用户 2026-12-18 决定 M6 按纯模拟器范围收口后，所有 `[ ]` 项均作为明确豁免登记（含 F25/A29 无实际发布批次），继续在追踪矩阵、门禁台账与 `docs/evidence/p04-m6/README.md` 保留“未执行/豁免”状态，不记为通过；2026-12-19 发布候选已构建/核验并发布 v0.5.6，仍不改变上述 `[ ]` 豁免与不声称通过口径。
- 机器校验：`python3 tools/validate_traceability.py`、`python3 tools/validate_gate_evidence.py`（pass=72 / waived=26 / skipped=0）、`python3 contract/validate.py` 均通过。
