# DeepSeek Harness 手机端 0.5.0 连接稳定性与工程硬化方案（v1.4 整合版）

> **状态**：已实施（0.5.0，2026-12-16 提交 `34596101` / `b11a1f32`）；实际门禁：宿主 144、Flutter 206 测试 / 12 golden、contract 与 Android 单测 + lint 通过；0.5.0 release 构建待执行。总纲见 [`DeepSeek-Harness-插件与APK总体规格书.md`](../spec/DeepSeek-Harness-插件与APK总体规格书.md)
> **基线**：`0.4.0 (6)` 已发布；Flutter 181 测试 / 12 golden、宿主插件 139 测试、v2 契约夹具通过
> **输入文档**：《DeepSeek Harness 手机端 0.4.0 优化方案（v1.3 整合版）》《0.4.0 工程实现细则增补（v1.3）》
> **定位**：把 v1.3 的「连接四层模型 + 状态机 + 稳定性 + 工程实现细则」与当前代码库对齐，形成可落地的 0.5.0 方案。0.4.0 已交付的四项功能不重做；本方案补的是连接可观测性、可恢复性、幂等/并发/升级/诊断等工程硬化。
> **建议版本**：`0.5.0 (7)`
> **0.5.0 UI 回写（2026-12-16）**：界面布局以《DeepSeek-Harness-界面布局重构方案-v1.1.md》为准：`ConnectionDock`/`DockSheet` 取代设置子页稳定性面板与左抽屉主机卡；左导航壳纯导航、右抽屉承载原会话工具内容；设置收敛为单页「设置」，另设全屏「这台电脑」；插件按状态分组；会话配置条 + 左右 overlay + 中段横滑。下文 §2.10 中关于 `ConnectionSettingsScreen` 稳定性面板与左抽屉主机卡的描述转为 0.4.0 历史对照；协议、`ConnectionSummary` 20 字段、状态机、时序与能力位仍以本文为准。
> **原则**：不新增权限、不新增原生第三方依赖、不改 E2EE / Keystore / 签名 / `applicationId` 边界；协议只做向后兼容增量；所有新增能力按 `capabilities.features` 协商，不伪造未实现能力。

---

## 0. 整合结论（一页）

### 0.1 0.4.0 已经完成的部分

- **会话模式**：`GET /agent-presets`、`POST /sessions/{id}/mode`、`agentPresets` 能力位；Flutter 空白页和未开始会话可选模式，开始后只读锁定，非管理员只读，旧宿主隐藏选择器。
- **插件分组**：`GET /plugins` 增加可选 `groups`/`protected`，分组为网关/官方/自装，默认折叠；单条目与插件包开关（admin + 二次确认）；旧宿主平铺回退。
- **设置页收敛**：主页面入口化，连接与线路、外观、已配对设备、关于子页。
- **左抽屉连接摘要**：Kotlin `ConnectionSummary`（5 字段：`mode/label/signal/latencyMs/connected`）、抽屉信号格/模式/延迟；打开抽屉触发 30s 节流当前 origin 探测。
- **既有稳定性基础**：SSE 15s 心跳 + 35s 看门狗、`/messages?after=` 多页缺口修复、`resyncRequired` 全量重建、会话恢复、断线重连、P2P 失败回退、Tailnet/Cloudflare 多线路。

### 0.2 v1.3 带来的增量与本代码库的真实差距

| v1.3 主题 | 当前状态 | 0.5.0 要做的事 |
|---|---|---|
| 四层连接模型 L1/L2/L3/L4 | 仅散落在 `transports`/`p2p`/`tailnet`/`connected`/`pending` | 在 Kotlin 聚合 `ConnectionSummary` 全字段与状态机；Flutter 只渲染 |
| `phase` / `peerState` / `cursorState` / `linkState` / `streamState` | 无统一字段 | 扩展摘要、桥状态、稳定性面板、语义 |
| 重连退避与超时 | `backoff` 500ms→8s 固定档、无抖动、无 15s/baseline 超时分类 | 对齐 500ms/1s/2s/4s/8s/10s、50%–100% 抖动、首帧超时、取消/后台不改 phase |
| 单调时钟 | `refreshConnection` 与看门狗用 `System.currentTimeMillis()` | 全部节流/退避/超时改 `SystemClock.elapsedRealtime()`，可注入测试时钟 |
| 幂等 | 仅 `prompt` 的 `clientMessageId`；模式/创建/插件开关无幂等键 | 复用协议 `Idempotency-Key`；宿主 5 分钟去重；客户端重试复用同一 key |
| 插件并发与审计 | 无 `revision`/`expectedRevision`/审计 | `/plugins` 返回 `revision`；开关带 `expectedRevision`，冲突 409 `stale-revision`；追加本地脱敏审计 |
| 能力位服务端约束 | `features` 仅作声明，端点未按能力位拒绝对应调用 | 能力关闭时服务端拒绝对应端点；客户端按最低能力集降级 |
| 状态乱序/兜底 | Bridge 有 `revision`，Flutter 只丢弃 `<`；部分 `as` 强转 | 统一用 `revision` 单调丢弃 `<=`；所有 `fromMap` 类型安全、缺字段保守降级 |
| 稳定性面板/排障 | 设置子页只有“当前连接 + 线路列表” | 增加稳定性面板、可执行动作、统一文案表、L1–L4 排障手册 |
| 诊断/导出脱敏 | 无诊断导出，仅零散错误文本 | 本地脱敏诊断快照/导出，禁止 token/凭据/路径/预设诊断 |
| 压测脚本 | 无 | 适配 v2 E2EE 的探针脚本 + 四场景压测（非 curl bearer） |
| 升级/发布顺序 | 无 6→7 覆盖安装验证、无回滚验证 | 覆盖安装与回滚测试；宿主先行发布顺序与 checklist |

### 0.3 与 v1.3 的架构差异与适配结论（关键）

v1.3 假设的是「独立网关 + `/api/mobile/v1` + `/connect` 签名 Cookie + 明文 REST bearer」；本项目实际是「DSH 宿主内插件 `dsh-mobile-gateway` + `/api/mobile/v1` + 每请求 E2EE 信封 + 设备凭据 + SSE 每帧独立加密」。不能照搬的部分做如下适配：

| v1.3 假设 | 本项目现实 | 适配后的方案 |
|---|---|---|
| `/api/mobile/v1/*` | 已冻结 `/api/mobile/v1`；新增不改路径版本 | 沿用 `/api/mobile/v1`，只加可选字段/端点；不新增 v1 兼容层 |
| 独立网关终止 TLS、`/connect` 取 Cookie、`PeerScope` | Kotlin `DshApi` 每请求签名/E2EE；SSE 每帧独立信封；设备凭据在 Keystore | L2 的「凭据层」映射为设备凭据/E2EE 鉴权状态；不做 Cookie/`/connect`；`peerState` 由 401/时钟偏移/凭据过期/撤销推断；`rehandshake` 见 §2.4 |
| `seqBuffer` + `gatewaySeq` 环形缓冲 | 宿主无事件日志，但已有 `/messages?after=` 多页缺口修复 + `resyncRequired` | **不新增重复的事件缓冲**；把 `cursorState` 映射到既有修复：`fresh`（连续）/`buffered`（历史回填中/成功）/`stale`（`resyncRequired` 全量重建）；新增 `sessionRepair` 能力位，不声明未实现的 `seqBuffer` |
| `ready` 首帧 + `generation` | SSE baseline 无 `generation` 字段 | 在 baseline 增加可选 `generation`（宿主每次流生成短随机串）；旧宿主缺失时客户端置 `null`，不伪造 |
| 审批 `once/always/reject` | 当前契约只有 `allowed-once`/`rejected`；`always` 规则未有宿主契约 | 0.5.0 保持现有两态；`always` 与规则撤销单列为后续需求，不伪造支持 |
| `pushFallback` 多推送渠道 | 无第三方推送后端；当前只有前台服务本地通知 | 0.5.0 **不声明** `pushFallback`；稳定性面板显示“推送兜底未配置”；未来单独立项 |
| 服务端 `/connection` 等新端点 | 目前只有 `/health`/`/capabilities` 等 | 新增最小认证探针 `POST /connection/rehandshake`（viewer），返回 `serverTime`/`scope`/`contract`，仅用于时钟同步 + 强制重握手 |
| `curl` + Bearer 压测脚本 | 所有业务请求需签名 + AES-GCM 信封，`curl` 无法直接调用 | 公共 `/health` 可 `curl`；业务压测用 Node/Python 复用现有 E2EE 实现生成签名/信封；禁止关闭 TLS 校验 |
| 远程监控上报 | 自托管产品，无遥测后端 | 仅本地脱敏计数/诊断日志；不做外发遥测 |
| `versionCode 4→5` | 0.4.0 已是 `versionCode 6` | 0.5.0 为 `0.5.0 (7)`，升级验证为 `6→7`，回滚验证回 `0.4.0 (6)` |

---

## 1. 目标、范围与版本

### 1.1 目标

1. 把「连不上 / 一直转圈 / 审批重复 / 状态回退」变成可观测、可定位、可恢复的状态机。
2. 将 v1.3 第 13 章工程细则落入代码：单调时钟、幂等、乱序防护、保守降级、升级回滚、生命周期、R8/序列化、文案/无障碍、性能上限、脱敏、失败注入、排障手册。
3. 保持 0.4.0 已发布 UI/协议完全兼容；旧 APK 连新宿主不退化，新 APK 连旧宿主正常降级。

### 1.2 非目标 / 明确不做

- 不重做 0.4.0 四项功能，不改变其既有交互与默认值。
- 不新增权限、不新增第三方原生依赖、不改 E2EE/Keystore/签名/`applicationId`。
- 不引入 v1 API、Cookie `/connect`、`seqBuffer` 双缓冲、`always` 审批、第三方推送渠道；这些如确需，另立专项。
- 不提供公网遥测上报；不把开发宿主默认暴露到公网。

### 1.3 版本与工作量

- 版本：`0.5.0 (7)`（协议为向后兼容增量；功能面明显大于补丁）。
- 估算：**6–8 人日**（0.4.0 已消化四项功能；本次为状态机、宿主稳定性/并发、工程细则、压测与发布）。

---

## 2. 详细设计

### 2.1 `ConnectionSummary` 完整契约（Kotlin 派生，Flutter 只渲染）

在现有 5 字段基础上扩展为 v1.3 的完整字段集（以下字段名与桥接保持一致）：

```kotlin
data class ConnectionSummary(
    // 展示层
    val mode: String = "offline",      // p2p|tailnet|lan|loopback|cloudflare|https|offline
    val label: String = "未连接",       // 中文展示，随 phase 追加状态
    val signal: Int = 0,               // 0..4，越界钳制
    val latencyMs: Long? = null,
    val connected: Boolean = false,    // == (phase == connected)
    // 状态机
    val phase: String = "offline",     // offline|connecting|connected|recovering
    val generation: String? = null,    // baseline 可选 generation 短标识
    val peerState: String = "none",    // valid|expiring|revoked|none
    val cursorState: String = "fresh", // fresh|buffered|stale
    val channel: String? = null,       // 当前线路标识；切换中 "switching"
    val lastProbeAtMs: Long? = null,   // 本地单调时钟读数，仅进程内节流比较
    val reason: String? = null,        // 封闭原因码，不含内部诊断原文
    // 四层可观测
    val linkState: String = "unknown",        // up|degraded|down|unknown (L1)
    val streamState: String = "down",         // live|reopening|rebuilding|down (L3)
    val pendingApprovals: Int = 0,            // L4 pending 条数
    val pendingReplayed: Boolean = false,     // 当前 generation 是否已回放
    val rehandshakeCount: Int = 0,            // 本轮恢复周期重新握手次数
    val retryTierMs: Long? = null,            // 500/1000/2000/4000/8000/10000 或 null
    val contract: String = "",                // 网关契约日期
)
```

字段来源与更新时机：

| 字段 | 来源 | 默认 | 更新时机 |
|---|---|---|---|
| `mode`/`label` | `connectionSummary` 线路分类 + `phase` 文案函数 | `offline`/`未连接` | 线路/状态变化 |
| `signal` | phase + 延迟阈值 | 0 | 探测、状态切换 |
| `latencyMs` | p2p 生效：`p2p.latencyMs → p2pTunnel.healthMs → current.latencyMs`；否则 `current.latencyMs` | null | 探测/选路 |
| `phase` | 状态机 | offline | 状态机事件 |
| `generation` | SSE baseline 可选 `generation` | null | 新流 baseline / 重建 |
| `peerState` | 最近一次鉴权/E2EE/401 结果 | none | 请求/流成功、401、撤销、重握手 |
| `cursorState` | 缺口修复状态 | fresh | 断线补缝/全量重建 |
| `channel` | 当前 `TransportRow` 标识或 `switching` | null | 切线路/容灾 |
| `lastProbeAtMs` | 单调时钟 | null | 当前 origin 探测 |
| `reason` | 状态机原因码 | null | 降级/失败/超时 |
| `linkState` | transports 可达性 + P2P/Tailnet 状态 | unknown | 探测/网络变化 |
| `streamState` | streamJob 状态 | down | 断流/重连/重建/baseline |
| `pendingApprovals` | `session.pending.size` | 0 | 交互帧/基线 |
| `pendingReplayed` | baseline/重放流程 | false | 新 generation 回放完成 |
| `rehandshakeCount` | 恢复周期计数 | 0 | 手动/自动重握手 |
| `retryTierMs` | 重连循环 | null | 每次重试/恢复 |
| `contract` | `/capabilities.contract` | `""` | 能力刷新 |

**信号最终口径**：

- `phase != "connected"` → `0` 格；保留上次延迟可用于文案但必须标注“重连中/需重新配对/正在切换线路”，不得伪造在线。
- `connected` 且当前 transport `reachable == false` → `0` 格。
- `connected` 有延迟：`<=80ms →4`、`<=200ms →3`、`<=500ms →2`、`>500ms →1`；未知延迟 →中性 `3` 格并显示 `— ms`。
- 任何输入 `signal` 进入 Flutter 前和 `DshSignalBars` 内均 `clamp(0,4)`。

**`reason` 封闭枚举（0.5.0）**：`route-change`、`no-reachable-line`、`state-incomplete`、`baseline-timeout`、`cursor-stale`、`peer-revoked`、`transport-error`、`host-unavailable`、`clock-skew`、`auth-failed`、`probe-timeout`；新增值必须同步文案表、诊断字段表和测试，不得回显服务端自由文本。

### 2.2 四层连接模型与本项目映射

| 层 | 本项目对象 | 建立/探测 | 失败表现 | 恢复 | 影响 generation |
|---|---|---|---|---|---|
| L1 链路 | transports（loopback/LAN/Cloudflare/tailnet/P2P） | `GET /health`、选路探测、P2P 隧道健康 | 网络超时、`unreachable`、P2P 回退提示 | 换线路/容灾、P2P 重试、恢复直连 | 否（可触发 L3 重建） |
| L2 凭据 | Android Keystore 设备凭据 + E2EE 签名 | 每请求鉴权 + 重握手探针 | 401 `unpaired`/`credential-expired`、`clock-skew`、403 `scope-denied` | 时钟同步后重试一次；无效/撤销则重新配对；`revoked` 短路 | 否 |
| L3 事件流 | SSE 会话流 + 历史缺口修复 | baseline/心跳/断线重连 | 断流、35s 静默、`resyncRequired` | 重开流 + `messages?after=` 补缝/全量重建 + 过期游标降级 | 是 |
| L4 审批 | pending 审批/提问 | `requested` 帧/baseline `pendingInteractions` | 重复/丢失卡 | 原 rpcId 回放 + `resolved` 收敛 + `not-pending` 幂等 | 随 L3 |

**`peerState` 四态（适配 v2）**：

| 值 | 判定 | 允许操作 | UI |
|---|---|---|---|
| `valid` | 最近一次请求/流成功鉴权 | 全部 | 已连接 |
| `expiring` | 单次 401 `clock-skew`；或连续 401 一次 | 一次重握手（30s 节流） | 正在建立连接 |
| `revoked` | 401 `unpaired`/`credential-expired` 连续 ≥2，或设备被撤销/凭据清空 | 仅重新配对，**短路重连循环** | 需重新配对 |
| `none` | 无凭据/手动断连/解配 | 完整配对流程 | 未连接 |

- `scope-denied`（403）不是凭据失效，进入 `reason=host-unavailable` / 操作级权限文案，不进重连风暴。
- `clock-skew` 时用 `/connection/rehandshake` 返回的 `serverTime` 更新 `clockOffsetMs` 后重试一次；仍失败按 `expiring`/提示检查时间处理。

### 2.3 状态机

**phase**：`offline`、`connecting`、`connected`、`recovering`。只有 `connected` 允许显示在线信号/在线模式。

**事件-动作表（与 v1.3 对齐并适配）**：

| 事件 | 当前态 | 动作 | 新态 | 更新字段 |
|---|---|---|---|---|
| `NETWORK_ONLINE` / 首次启动 | offline | 有凭据且 `peerState != revoked` 时触发握手 | connecting | `peerState=expiring?`, `linkState=up` |
| `HANDSHAKE_OK` + `BASELINE` | connecting/recovering | 记录 generation，重放 pending，建立流 | connected | `generation`, `streamState=live`, `pendingReplayed=true` |
| `HANDSHAKE_401`（一次） | 任意 | 重握手一次（30s 节流） | connecting | `peerState=expiring`, `rehandshakeCount++` |
| `HANDSHAKE_401`（≥2 / unpaired） | 任意 | 短路重连 | offline | `peerState=revoked`, `streamState=down`, `reason=peer-revoked` |
| `PEER_REVOKED` | 任意 | 清凭据状态/停流 | offline | `peerState=revoked`, `linkState=down` |
| `STREAM_CLOSED` | connected | 抖动重连、保留 pending | recovering | `streamState=reopening`, `retryTierMs=500` |
| `BASELINE_TIMEOUT`（15s） | connecting | 中止、进入退避 | recovering | `retryTierMs`, `reason=baseline-timeout` |
| `CURSOR_REPAIR_OK` | recovering | 缺口回填成功 | connected | `cursorState=buffered→fresh` |
| `CURSOR_STALE` / `resyncRequired` | recovering | 全量重建 | recovering→connected | `cursorState=stale→fresh`, `streamState=rebuilding` |
| `ROUTE_CHANGE` | connected | 切线路、重新探测/鉴权、保留 pending | recovering | `channel=switching`, `reason=route-change` |
| `GENERATION_CHANGED`（新 baseline） | recovering | 重放 pending → 修复 → fold → resolved | connected | `generation`, `pendingApprovals`, `pendingReplayed` |
| `PROBE_TIMEOUT` | 任意 | 仅降级信号/写 reason，不改 phase | 不变 | `signal`, `latencyMs=null`, `reason=probe-timeout` |
| `APP_BACKGROUND` | 任意 | 暂停探测；依赖前台恢复 | 不变 | `linkState=unknown` |
| `MANUAL_DISCONNECT` | 任意 | 停自动重连 | offline | `peerState=none`, `streamState=down` |

**各状态允许操作矩阵**：

| 操作 | offline | connecting | recovering | connected |
|---|---|---|---|---|
| 读缓存/已加载界面 | ✓ | ✓ | ✓ | ✓ |
| 手动重握手 | 仅 `none` | — | — | — |
| 发送消息 | ✗（保留草稿） | 排队上限 1 或禁用提示 | 排队上限 1 或禁用提示 | ✓ |
| 模式切换 / 插件开关 / 插件包开关 | ✗ | ✗ | ✗ | ✓（且满足 admin/空白/草案规则） |
| 审批/提问应答 | 由本地通知/深链拉起 | 排队 | 排队 | ✓ |
| 线路探测 | 手动 | ✗ | 仅自动选路 | 手动 + 30s 节流 |
| 设置/关于/外观/设备只读 | ✓ | ✓ | ✓ | ✓ |

**不变量（模型测试断言）**：

```text
I1: pending 仅在新的 generation/baseline 后回放；重连/换线路不清空未结算 pending
I2: phase != connected 时 signal == 0 且不得展示在线模式
I3: peerState == revoked 不进入任何重试循环
I4: PROBE_TIMEOUT / APP_BACKGROUND 不改变 phase
I5: Bridge revision 单调递增；迟到快照不生效
I6: 去重键优先级 官方事件 seq → rpcId → clientMessageId；无重复帧
```

### 2.4 重连、探测与「重新握手」

- **重连退避**：500ms → 1s → 2s → 4s → 8s → 10s 上限，50%–100% 抖动；达到 10s 后保持终档继续尝试直到恢复或进入 `offline`。`peerState=revoked` 直接短路；网络离线暂停，回网重置序列。重连相关计时全部使用单调时钟。
- **baseline 首帧超时**：每次流建立后等待首个 `BaselineEvent`，15s 未到记 `baseline-timeout`，取消本次尝试并进入下一档退避；不修改业务数据。
- **SSE 心跳**：保留 15s 心跳与 35s 静默看门狗（改为单调时钟 `elapsedRealtime`）；看门狗触发仅断流重连，不伪造在线。
- **探测分层**：
  - 抽屉打开且距上次当前 origin 探测 >30s、且应用前台且 `phase == connected` 时，发一次 `HEAD /health`（无 body）测当前 origin 延迟；不扫全部线路、不重开流、不改 generation、不触发重握手。取消/超时只写 `reason=probe-timeout`/降级信号，不改 phase。
  - 选路探测只在启动/回前台/换网/手动“探测线路”触发；完成可达性排序与切换，必要时走重握手。
  - 前台/后台切换先去重注册再探测；后台不常驻轮询。
- **重新握手（适配 v2）**：
  - 新增 `POST /connection/rehandshake`（viewer，加密 + 签名），响应 `{ ok: true, serverTime, scope, contract }`；只做鉴权探针与服务器时间同步，不创建/修改任何业务状态。
  - 客户端触发：`peerState ∈ {expiring, none}`、手动点“重新握手”、clock-skew 校准。步骤：取消当前退避 → 调用 rehandshake → 更新 `clockOffsetMs`（如 serverTime 可用）→ 重新 `capabilities`/当前 origin 探测 → 依据当前会话水位重开 SSE/触发缺口修复或全量重建 → 成功置 `peerState=valid`、`phase=connected`。
  - 同 `reason` 30s 内最多自动一次；失败进入退避，除非 `revoked` 短路。
  - 换线路后必须重新校验凭据/重握手（因为目标是新 authority 的签名请求，不复用旧连接状态），但 v2 无 Cookie，所谓“重新握手”即鉴权探针 + 新流建立。
- **操作门禁**：`phase != connected` 时模式切换、插件条目/包开关、发送等操作在 UI 上禁用或走队列/草稿保留；服务端仍需独立鉴权/业务校验，禁止只靠客户端隐藏。

### 2.5 时钟与时间源

| 用途 | 时钟 | 说明 |
|---|---|---|
| 抽屉探测 30s 节流、重连退避、baseline 15s、watchdog 35s、重握手 30s 节流、请求超时 | **单调时钟**（`SystemClock.elapsedRealtime()`） | 用户改系统时间/NTP 回拨不得绕过节流或卡死；测试可注入 `MonotonicClock` |
| 配对票据 120s 过期、设备凭据 TTL | **服务端时钟** | 客户端只展示，不自行判断过期 |
| `serverTime` / `clockOffsetMs` | 服务端返回 + 本地墙钟偏移 | 仅用于 `X-Dsh-Ts`；clock-skew 校准后更新 |
| `lastProbeAtMs` | 单调时钟 | 仅本地进程内节流；不得跨进程/跨设备比较或当 UTC 写诊断；诊断另记 `probeAtUtc`（展示/日志） |
| 事件 `time`、`updatedAt`、诊断 UTC | UTC 墙钟 | 展示/排序/日志，不参与任何超时/节流判定 |

**改造点**：`SessionRepository.lastConnectionProbeAt`、流看门狗 `lastFrame`、重连/退避、`pauseUntilOnline`、`retryTunnelSoon` 等统一走 `MonotonicClock`；`StreamService`/请求超时如有墙钟也一起审查。保留 `System.currentTimeMillis()` 仅用于 `clockOffsetMs`/展示/协议时间字段。

### 2.6 幂等、连点与并发

**幂等键统一复用协议 `Idempotency-Key`**（客户端 mint；重试/重放必须复用同一个值）：

| 端点/动作 | 幂等键 | 宿主去重窗口 | 重复响应 |
|---|---|---|---|
| `POST /sessions`（含首条消息 `agentPreset`） | `Idempotency-Key` | 5 min | 首次创建的 `Session`，不新建第二个 |
| `POST /sessions/{id}/prompt` | 既有 `clientMessageId`（不叠加 requestId） | 宿主已有幂等 | 首次回执 |
| `POST /sessions/{id}/mode` | `Idempotency-Key` + `agentPreset` | 5 min | 首次 `agentPreset` |
| `POST /plugins/{id}/enabled` | `Idempotency-Key` | 5 min | 首次结果 |
| `POST /plugins/bundles/{groupId}/enabled` | `Idempotency-Key` + `expectedRevision` | 5 min | 首次 `enabled` 与最新清单 |
| 审批/提问 `POST /approvals/{rpcId}`、`POST /questions/{rpcId}` | 既有稳定 `rpcId`（**不叠 requestId**） | `not-pending` 幂等 | 幂等忽略 / 已结算 |
| `POST /connection/rehandshake` | 节流 `reason` | 30s 节流 | 返回进行中/当前探针结果 |

- **宿主去重缓存**：内存 Map，key = `(deviceId, method, path, idempotencyKey)`；保留首次成功响应（含必要摘要）5 分钟；缓存不落盘、重启清空；过期清理避免无限增长。仅对成功响应缓存（或按明确规则缓存稳定错误），避免把瞬时错误锁死。
- **客户端连点防护**：
  - `_sendFirst`/`createSession` 失败恢复草稿后重试**复用同一 `Idempotency-Key`**，直到成功或用户改变工作区/模式内容（改变时可重新 mint，因参数已变）。
  - 模式 Sheet 选择后立刻 `selectingMode=true` 禁用列表；成功/失败复位；失败保留已选模式不回滚默认；同一请求复用 key。
  - bundle/entry 开关在 `pluginTogglingId`（bundle 用 `bundle:<id>` 前缀）期间禁用对应开关，避免互抢禁用态。
  - 重连期间排队的一元请求保留原 key，重放不产生新副作用。
  - 审批应答沿用稳定 rpcId；`not-pending` 当成功收敛，不弹错误。
- **插件并发乐观锁**：
  - `GET /plugins?refresh=1` 返回 `revision`（清单内容+启用状态的稳定哈希/版本串；不透明）。
  - 开关请求体可带 `expectedRevision`；与当前 revision 不一致返回 `409 stale-revision` 及最新清单快照（或要求客户端重新 GET），客户端刷新后让用户重新确认。
  - 开关成功后服务端主动清缓存并返回/触发最新清单。
- **审计**：插件条目/包开关记录到宿主本地审计日志 `$DSH_HOME/storages/dsh-mobile-gateway/audit.jsonl`（权限 `0600`，追加写），字段仅脱敏标识：`time`（UTC ISO）、`deviceId`、`action`、`targetId`（不透明 group/entry id）、`enabled`、`result`；不记录模块名、包名、路径、token。可后续对接宿主 durable 事件，但 0.5.0 以本地审计落盘为准。

### 2.7 状态推送、序列化与能力位

- **状态序列**：延续现有 Bridge `revision` 作为唯一单调序列（不再另造 `stateSeq` 双轨）。
  - Kotlin 每次状态推送 `revision += 1`；快照/事件同一来源（单一 StateFlow）。
  - Flutter `_onState` 丢弃 `next.revision <= _lastRevision`（当前仅丢弃 `<`，收紧为 `<=`）；`snapshot` 同样按 revision 合并；避免重复/迟到快照覆盖。
  - 如后续实测推送频率过高，再在 Kotlin 侧做状态合并/≤10Hz 节流，但同一时刻只保留最新快照并保持序列单调。
- **保守兜底**（Flutter `fromMap` 与 Kotlin 缺省值统一）：
  - 缺 `phase`/`peerState`/`linkState`/`streamState` → `offline`/`none`/`unknown`/`down`，`signal=0`、`reason="state-incomplete"`；不得伪造在线。
  - 缺 `cursorState` → `fresh`；缺 `contract`/能力位 → 最低能力集（隐藏新增入口）。
  - 未知枚举 → `offline`/`unknown`，不崩溃不猜测。
  - `signal` 钳制 `[0,4]`；`pendingApprovals` 非负；`retryTierMs` 仅允许 `{500,1000,2000,4000,8000,10000,null}`；显式 null 与缺键统一按“未知/未提供”处理。
  - Flutter 解析用安全的类型检查（`is`/helper，避免裸 `as String?` 在类型不符时 throw）；Dart 模型字段用字符串枚举常量，不用 ordinal。
- **字段演进**：只增不删、不改名、不改类型；废弃字段保留 ≥2 个契约版本；`contract/fixtures` 双向兼容测试。
- **能力位（`features`）**：
  - 保留现有能力；0.5.0 新增：`pluginGroups`、`connectionSummary`、`sessionRepair`、`rehandshake`。
  - **不声明**未实现/未采用：`seqBuffer`（采用现有 `sessionRepair` 替代）、`pushFallback`（无推送后端）。
  - **服务端约束**：能力位关闭时，服务端拒绝对应端点/字段（返回统一错误码 `capability-disabled`，HTTP 404/409 由契约定义）；不能只靠客户端隐藏按钮。客户端按能力交集渲染：无 `pluginGroups` → 插件页保持旧平铺且不显示包开关；无 `connectionSummary` → 使用 0.4.0 简化摘要或隐藏稳定性面板；无 `sessionRepair`/`rehandshake` → 隐藏对应按钮/按旧重连路径。
  - 能力位与 `GET /agent-presets` 返回 `unavailable:true` 冲突时按不支持处理，不做重试风暴；未声明能力但端点存在时不主动启用。
- **新增/变更契约**：
  - `GET /plugins` 响应可选 `revision`；`POST /plugins/.../enabled` 请求可选 `expectedRevision`，冲突 `409 stale-revision`。
  - `baseline` 事件可选 `generation`（短随机串）；旧宿主缺失时 `generation=null`。
  - 新增 `POST /connection/rehandshake`（viewer）：`{}` → `{ok:true, serverTime, scope, contract}`；加密响应；无业务副作用。
  - 错误码新增：`capability-disabled`、`stale-revision`（409）、`mode-locked`/`mode-not-found`/`modes-unavailable`/`host-busy`/`plugin-protected`/`plugin-read-only` 已在 0.4.0；补充 `reason` 是客户端/Bridge 内部封闭枚举，不是 HTTP 自由文本。
  - `features` 增量、`openapi.yaml`、`events.schema.json`、`PROTOCOL.md`、`fixtures`、`validate.py` 同步；`validate.py` 覆盖旧宿主（无新字段/无新能力）与新宿主双向。

### 2.8 生命周期与资源释放

| 资源 | 注册时机 | 释放时机 | 约束 |
|---|---|---|---|
| SSE 订阅 | 打开会话/重连成功 | 切会话先取消旧流、关闭会话、页面销毁 | 禁止两路流写同一 session fold |
| Bridge 状态监听 | 应用级 `DshFlutterApp` | 应用销毁 | 与页面生命周期解耦；revision 去重 |
| 抽屉 30s 探测 | 抽屉打开且前台且 >30s | 抽屉关闭/页面销毁/后台 | 取消不得改 phase；迟到结果需校验当前 origin/会话 |
| 模式 Sheet 加载 | Sheet 打开 | Sheet 关闭/dispose | 迟到结果不得 setState 已 dispose |
| 插件页加载/开关 | 进入插件页/点击开关 | 页面销毁 | 30s 宿主缓存；`?refresh=1` 绕过；开关期间禁用 |
| 前台服务 | 打开会话 | 回空白/关闭会话 | 不后台常驻轮询；`START_STICKY` 按 `OpenSessionStore` 恢复 |
| 重连协程/退避 | `phase=recovering` | 恢复/offline/取消 | 结构化作用域，取消即停，无孤儿 delay |
| 终端轮询等 | 终端打开 | 离开/关闭/切换主机 | 既有逻辑复用，审计无泄漏 |

所有异步回调以 `isActive`/`mounted`/会话 id 守卫；回前台先取消旧注册/去重再探测。

### 2.9 性能与上限

| 项 | 策略 |
|---|---|
| BridgeState 推送 | 状态变化驱动；如超频再做合并/节流（目标 ≤10Hz），保持 revision 单调 |
| SSE 历史/修复 | 复用 `/messages?after=` 最多 10 页×200 的现有修复；不做无界缓存；`resyncRequired` 直接全量重建 |
| 插件分组列表 | 折叠组只 build 头部 + 已展开组的可见项；展开状态 Page 级维护；大列表用 builder/slivers |
| `DshSignalBars` | 改为轻量 `CustomPainter` 或带 `shouldRepaint` 的绘制，只比较 `signal` 与高对比度标志；未点亮格不能仅靠透明度区分（高对比度用描边/实心差异） |
| 大会话 | 保留最近页 + 上滑加载；修复不重复拉取全量；列表去重键固定 |
| 探测流量 | 仅当前 origin `HEAD /health`，无 body；选路不并发风暴；30s 节流 |
| 模式/插件清单 | 复用宿主 30s 缓存与 `revision`，打开 Sheet 不无条件重拉 |
| 审计/去重缓存 | 宿主内存去重 Map 按时清理；审计 JSONL 按大小/时间滚动（建议 ≤5 MiB，保留最近轮转），权限 0600 |

### 2.10 UI、文案与无障碍

**连接与线路子页（`ConnectionSettingsScreen`）**：

- 顶部“当前连接”卡扩展为摘要：模式/信号格、延迟、phase 文案（已连接/重连中/正在切换线路/需重新配对）、当前地址/线路、作用域。
- 下方新增**稳定性面板**（不新建页面、不新增依赖）：
  - 当前状态：`phase` + `peerState` → 文案（已连接/正在建立连接/重连中/需重新配对）。
  - 四层健康：链路（`linkState`）/凭据（`peerState`）/事件流（`streamState`）/审批（`pendingApprovals`，`pendingReplayed`）。
  - `generation` 短标识（有则显示，无则“—”）、`cursorState`（新鲜/缓冲补发/历史重建/游标过期）、当前 `channel`（切换中显示“正在切换线路”）。
  - 重连纪律只读展示：`retryTierMs`/`reason`（映射为中文文案，不回显内部原文）。
  - 推送兜底：显示“未配置（后台通知依赖前台服务）”而不是伪造可用。
  - 操作按钮：“探测线路”（节流/转圈/失败只降级提示）、“重新握手”（仅 `peerState != valid`/`none` 或需要恢复时可用；按 30s 节流，不无限连点）。
  - 底部弱化硬约束说明：电脑休眠/合盖/DSH 退出无法连接；免费隧道无可用性保证；Quick Tunnel 重启后地址变化需重扫。
- 线路列表/P2P/Tailnet/自动选路保持 0.4.0 功能与排序，操作失败在面板内提示。

**左抽屉主机卡**：

- 第一行：主机名 + 信号格；第二行：`连接模式 · 延迟 · 权限`；`phase != connected` 时显示 `重连中/正在切换线路/需重新配对`，信号 0 格（或置灰并标注，不得显示“强/在线”）。
- 语义合并示例：`主机名，信号强，P2P 直连，延迟 32 毫秒，管理员，双击切换电脑`；非 connected：`主机名，重连中，无信号，管理员，双击切换电脑`；切换线路追加“正在切换线路”；信号条 `ExcludeSemantics`，由合并语义串承载等级。
- 主线切换中仍可点击进入主机切换/管理。

**统一文案表**（建议抽公共映射，避免散落）：

| 分类 | 错误/原因例子 | 文案/按钮 |
|---|---|---|
| 可重试 | `transport-error`、`host-unavailable`、`probe-timeout`、`cursor-stale`、`rate-limited`、`host-error` | 中文说明 +「重试」（带退避/节流，不无限连点） |
| 需用户操作 | `peer-revoked`、`unpaired`、`credential-expired`、`clock-skew`、`scope-denied`、`mode-locked`、`plugin-protected`、`plugin-read-only`、`stale-revision` | 明确动作：「重新配对」/「重新握手」/「查看线路」/「重新加载插件」/「知道了」 |
| 不可恢复 | 电脑休眠/合盖/DSH 退出、无可用线路 | 弱化说明 + 硬约束文案，不诱导误判为 App bug |
| 降级/状态 | `state-incomplete`、`route-change`、`no-reachable-line`、`baseline-timeout` | 状态文案（重连中/正在切换线路/正在同步）+ 不阻断已加载内容 |

- 320dp + 200% 字体预算：组合行溢出优先省略地址行/缩短延迟文案，**不能截断 TalkBack 语义标签**。
- 折叠头 `Semantics(button, expanded)` 展开态更新；开关状态由语义提供（非仅颜色）；focus 顺序：主机卡 → 连接与线路入口 → 应用入口 → 删除配对；子页返回在首位。
- reduced-motion：展开/折叠与状态切换无隐式长动画；信号条静态无动画。

### 2.11 安全与脱敏

- **诊断/导出脱敏清单（禁止落盘或导出）**：token、设备凭据、`deviceKey`/E2EE 密钥材料、签名 Cookie（如未来引入）、配对串/二维码内容、bundle/module 包名与路径、本地绝对路径、预设 YAML/配置、内部激活诊断原文、`addressHint` 凭据部分、对话正文/消息内容。允许字段：`contract`、`gatewayVersion`、`dshVersion`、`generation`、`phase`、`peerState`、`cursorState`、`channel`（不透明显示）、`reason`、`retryTierMs`、`lastSeq`、`rpcId`、`pendingApprovals` 等脱敏标识；诊断导出仅本地用户主动触发，不含消息文本。
- **配对安全**：现有 120s 一次性票据 + 用完即消费（首次成功配对后立即作废）+ 20 次/分钟限流 + 设备撤销即断开 SSE；0.5.0 复核并补测试（重复 claim 必须失败）。
- **证书/明文**：
  - 不自签/自建 CA；HTTPS 入口走系统信任校验；如未来支持自签/私有 CA 入口，不得关闭系统校验，需在配对时固定 CA（另行设计，不新增第三方依赖）。
  - 明文 HTTP 仅用于本地开发/loopback/局域网调试；应用层 E2EE 仍保护载荷；生产公网入口优先 HTTPS。
  - 不以“方便调试”为由全局关闭 TLS 校验或把 remote 改为 IP 直连。
- **能力位一致性**：`features` 关闭某能力时服务端同步拒绝对应端点/字段（`capability-disabled`），并补成对测试（客户端隐藏 + 服务端拒绝）。
- **服务端敏感信息**：插件分组/模式/错误只返回稳定 code 与展示字段；不返回模块名、包路径、配置、宿主内部错误原文；`reason`/错误 code 封闭映射，不回显自由文本。
- 保持现有边界：无整机 VPN、无 MQTT、不新建第三方遥测、不默认暴露开发宿主、Cloudflare token 仅宿主侧且文件 0600。

---

## 3. 实施里程碑

| 里程碑 | 内容 | 交付 | 估算 |
|---|---|---|---|
| M0 契约与基础 | `features` 增量（`pluginGroups`/`connectionSummary`/`sessionRepair`/`rehandshake`）、`/connection/rehandshake`、baseline `generation`、`/plugins` revision/expectedRevision、错误码/`reason` 文案、fixtures 双向兼容矩阵、`validate.py` | 契约文档/夹具/宿主契约测试 | 1 人日 |
| M1 宿主稳定性与并发 | Idempotency-Key 去重缓存、插件 revision 乐观锁与 `stale-revision`、插件开关审计 JSONL、能力位服务端拒绝、rehandshake 路由与 clock/scope 返回、baseline generation、宿主测试 | 宿主 139 → ~160 测试 | 1.5 人日 |
| M2 Kotlin 状态机与摘要 | `ConnectionSummary` 全字段、四层映射、phase 状态机、单调时钟注入、重连抖动/15s baseline 超时/撤销短路、重握手流程、cursorState 映射、操作门禁、BridgeState 扩展、Kotlin 单测 | Kotlin 单测 + 既有测试更新 | 2 人日 |
| M3 Flutter 状态与 UI | `DshConnectionSummary` 全量解析与保守兜底、revision `<=` 去重、稳定性面板、抽屉 phase/信号/语义、高对比度与 CustomPainter、统一文案表、模式/插件操作门禁、模型安全解析、Material/Flutter widget 测试 + golden 更新 | Flutter 181 → ~200+ 测试 | 1.5 人日 |
| M4 工程硬化与观测 | 客户端幂等 key 复用（createSession/mode/plugins）、生命周期/dispose 审计、诊断导出脱敏、推送兜底文案、性能上限（列表懒构建/信号应绘制）、文档/排障手册、release R8/手动冒烟与覆盖安装/回滚脚本 | 诊断/测试/文档 | 1 人日 |
| M5 压测验收发布 | E2EE 稳定性探针与四场景 JSON（Wi-Fi↔流量 / 长任务回填溢出或 `resyncRequired` / DSH 重启 / 合盖休眠）、全量测试/lint/release、`0.5.0 (7)` 与发布记录 | release APK + 验收记录 | 1 人日 |
| **合计** | | | **~7 人日** |

> M1/M2 可并行推进；契约 M0 必须先冻结，避免宿主/Kotlin/Flutter 字段漂移。每个里程碑结束跑对应测试，不等到 M5 集中修。

### 3.1 关键文件变更预估

- **宿主**：`src/index.js`（features/校验/能力位 guard）、`src/routes.js`（idempotency 包装或公共 helper）、`src/plugins.js`（revision/乐观锁/审计/能力位）、`src/sessions.js`（baseline generation、mode 幂等、能力位）、`src/interactions.js`（幂等说明/测试）、`src/connection.js`（新增 rehandshake/探针）、`src/auth.js`/`src/http.js`（错误码/能力拒绝对应）、`test/*`、`contract/*`。
- **Kotlin**：`core/model/Contract.kt`（ConnectionSummary/响应/错误类型/可选 generation/revision）、`core/net/DshApi.kt`（rehandshake、Idempotency-Key 透传、revision/expectedRevision）、`app/.../data/SessionRepository.kt`（状态机/单调时钟/重连/摘要/持久化兼容）、`bridge/BridgeState.kt`/`DshBridge.kt`（字段/方法）、`app/src/test/...`。
- **Flutter**：`models.dart`（全量字段/安全解析）、`bridge.dart`（新方法/字段）、`screens/settings_screen.dart`（稳定性面板/动作/文案）、`drawers.dart`/`widgets.dart`（信号/主机卡/语义）、`screens/conversation_screen.dart`（操作门禁/重试 key）、`screens/plugins_screen.dart`（门禁/revision 冲突刷新）、`test/*`、`goldens/*`。
- **工具/文档**：`tools/stability_probe.mjs`（E2EE 探针）、`tools/stability_matrix.sh`（可选网络/重启场景编排）、`README.md`、`host-plugin/README.md`、`flutter_ui/README.md`、`android/README.md`、`DeepSeek-Harness-APK开发文档.md`、`DeepSeek-Harness-移动端开发方案.md`、本文档验收记录。

---

## 4. 测试、验收与压测

### 4.1 自动化门禁

- 契约：`python3 contract/validate.py`；fixtures 覆盖：旧宿主（无 `groups`/无新 `features`/无 `revision`/无 `generation`）、新宿主完整、`unavailable:true`、`capability-disabled`、`mode-locked`、`stale-revision`、各 `phase` 的 Bridge 快照、越界 `signal`/未知枚举/缺字段。
- 宿主：`npm test`（目标 ~160+），覆盖幂等窗口/重复请求/参数相同/参数变化、revision 冲突、审计脱敏、能力位拒端点、rehandshake、baseline generation、旧宿主兼容、插件分组/模式既有测试不回归。
- Kotlin：状态机模型测试（14 事件 × 4 phase + 乱序/重复），断言 I1–I6；`ConnectionSummary` 全字段/信号阈值/离线与缺字段保守；单调时钟 fake clock 测试（改墙钟不影响节流/退避）；重连抖动档位/15s 超时/revoked 短路；重握手/时钟校准；幂等 key 复用；撤销/配对一次性；`BridgeStateTest` 全字段。
- Flutter：`flutter analyze` 0 issue；`flutter test`（~200+ 含 golden）；新增 `connection_stability_test.dart`、模型兼容/安全解析测试、操作门禁测试、统一文案测试、抽屉 phase/语义断言、稳定性面板交互测试。
- Android：`:core:model`、`:core:net`、`:core:design`、`:app` 单测 + `:app:lintDebug`；release `assembleRelease` 编译与真机冒烟（配对/握手/模式/插件展开与开关/信号条/稳定性面板/诊断字段；debug 通过不代表 release 通过）。
- CI：保持 contract/host/flutter/android 四 job；新测试在 CI 复跑。

### 4.2 Golden / 无障碍矩阵

- 重点页面 390×844 / 320×640 × 100% / 200% 字体 × 明/暗 × reduced-motion 抽检；至少新增/更新：设置主页面、连接与线路（含稳定性面板）、左抽屉（在线 P2P/局域网/离线重连）、插件分组展开、模式 Sheet。
- TalkBack 语义快照：主机卡各 phase、连接入口/稳定性面板按钮、插件折叠头 expanded、开关状态、禁用态原因；320dp@200% 不截断语义标签。
- reduced-motion：状态/抽屉/折叠无隐式长动画；信号条静态；无动画导致的测试 flake。

### 4.3 稳定性压测（适配 v2 E2EE）

**工具**：
- 公共 `/health` 可用 `curl` 检查存活；业务请求用 `tools/stability_probe.mjs`（Node 24，复用 `host-plugin` 的 E2EE 实现或共享测试向量/工具，通过设备凭据签名+加密，不依赖 bearer/`curl`）。
- `tools/stability_matrix.sh` 负责编排/记录：adb 切 Wi-Fi/蜂窝/飞行模式（设备可用时）、宿主 kill/重启、运行长任务制造大量事件、输出 JSON 结果。无设备时对应场景标记 `skipped/unverified`，不得写成 pass。
  - **已提供（0.5.1 迭代，2026-12-16）**：`node tools/stability_probe.mjs check|watch|stream …` 与 `tools/stability_matrix.sh --out <dir> …`；输出每场景 JSON 与 `summary.json`。本地 WSL `mobile-dev` 宿主证据见 `docs/evidence/0.5.1/`：`gap`（`connections=2`、`firstRetryMs=500`、`duplicateEvents=0`）与 `restart`（`recoveryMs≈4019`、`duplicateEvents=0`）通过；`wifi` 因无 adb 设备 skipped、`sleep` 为手工项 skipped。真实设备/公网弱网证据仍待按 §4.5 补录，未执行场景保持 `skipped: true, pass: false`。
- 压测参数不写死 2100 帧：先读 `/capabilities`/`/health` 获取限制与能力；以实际触发 `resyncRequired` 或超过修复窗口为准。
- HTTPS 使用系统信任证书/代理可信 CA；禁止 `curl -k` 或关闭 TLS 校验；开发回环 HTTP 场景标注仅限本地调试。

**四场景与判定**：

| 场景 | 步骤 | 判定 |
|---|---|---|
| ① Wi-Fi ↔ 流量切换 | 设备切飞行模式 3s/切网络；探针保持会话 SSE、记录重连 | 首个重试 ≤500ms 档位启动；无重复事件/重复审批卡；恢复后 fragment 连续；若不可自动化标记未验证 |
| ② 缺口/重建（对应 v1.3 缓冲溢出） | 断 SSE，宿主持续产生 > 修复窗口事件（或触发 `resyncRequired`），恢复连接 | `cursorState` 走 `buffered→fresh` 或 `stale→fresh`；消息/审批不丢不重；UI 不伪造连续 |
| ③ DSH 重启/崩溃自愈 | kill DSH/重启宿主；宿主重新加载插件 | 客户端进入 `recovering`，重试退避生效，恢复后新 generation/重握手成功，pending 审批按 rpcId 回放；`peerState` 不误判 revoked 死循环（除非凭据真无效） |
| ④ 合盖/休眠（不可恢复验证） | 电脑真睡/断网；客户端探测 | 进入限制状态/`offline` 或 `recovering` 按策略收敛，不无限风暴；显示硬约束文案；唤醒后按退避/网络事件恢复 |

每场景落盘 JSON：`{case, firstRetryMs, baselineMs, cursorStateTrace, phaseTrace, peerStateTrace, duplicateEvents, duplicateApprovals, generation, pass, skipped}`；失败/未执行如实记录。

### 4.4 升级、回滚与发布顺序

- **覆盖安装验证**：真机/模拟器安装 0.4.0 (6) 配对 → 覆盖安装 0.5.0 (7)（同签名）→ 凭据/线路/外观/已配主机保留、无需重配对、会话可恢复、新字段生效。
- **回滚验证**：卸载 0.5.0 装回 0.4.0 (6) 或降级测试（注意同签名限制；如无法直接降级需记录限制）。0.4.0 解析 0.5.0 新增字段/存储键必须忽略且不崩、不清凭据；新缓存带格式版本，不符丢弃回源。
- **发布顺序**：
  1. 宿主插件（新端点/字段/能力位纯增量）先发布；验证 0.4.0 旧 APK 连新宿主功能不退化（模式/插件/设置/抽屉照常）。
  2. 验证新 APK 连旧宿主降级路径（隐藏新 UI、不崩、不重试风暴）。
  3. 发布 APK `0.5.0 (7)`；宿主与 APK 独立更新，但文档建议先升级宿主。
- **能力位灰度**：`features` 服务端可关闭单项，客户端隐藏对应 UI；关闭时服务端同步拒绝端点。`pushFallback`/`seqBuffer` 不在本版声明，文档与面板明确未配置/采用替代机制。

### 4.5 验收清单（整合 v1.3 F + 13.15 并标注 0.4.0 已覆盖）

**四项功能（0.4.0 已完成，回归保持）**：模式选择/锁定/非管理员/旧宿主隐藏；插件分组折叠/开关/受保护/自装/旧宿主平铺；设置入口与子页功能不丢；抽屉信号/模式/离线 0 格/点击主机切换；320dp/200% 无溢出、TalkBack 语义。

**新增/硬化（0.5.0 目标）**：

```
时钟与幂等
[ ] 改系统时间/NTP 回拨后 30s 节流与退避仍生效；配对过期以服务端为准
[ ] createSession/mode/bundle/entry 重试/连点不产生双会话、双消息、双开关
[ ] 审批沿用稳定 rpcId；not-pending 幂等，不弹错误
[ ] 插件 revision/expectedRevision：并发/过期操作返回 409 stale-revision 并引导刷新
[ ] 插件开关写入脱敏审计日志（0600，无包名/路径/token）

状态与序列化
[ ] revision 单调，迟到/重复快照被丢弃（<= 丢弃），状态不回退
[ ] 缺 phase/peerState/linkState/streamState → offline/unknown/0 格/state-incomplete
[ ] 未知枚举、越界 signal、显式 null、类型不符均不崩且保守降级
[ ] features 关闭时服务端拒绝端点；客户端按最低能力集隐藏
[ ] 字段只增不删不改名不改类型；枚举用字符串

连接状态机
[ ] 四层可观测：linkState/peerState/streamState/pendingApprovals/pendingReplayed
[ ] 只有 phase=connected 且可达才显示在线信号；connecting/recovering 0 格并标注
[ ] peerState=revoked 短路重连，无无限 401/重试风暴
[ ] 断线后 ≤500ms 档位首次重试；500ms→10s + 50–100% 抖动；15s baseline 超时不改业务数据
[ ] PROBE_TIMEOUT/取消抽屉探测不改 phase、不重开流、不改 generation、不触发重握手
[ ] 切线路时重新探测/鉴权并保留 pending；channel=switching 文案正确
[ ] baseline generation 更新与 pending 按 rpcId 回放；resolved 收敛
[ ] 操作门禁：非 connected 时模式/插件开关/发送按矩阵禁用或排队，不碰运气发请求

升级与发布
[ ] 覆盖安装 0.4.0 (6) → 0.5.0 (7) 保留凭据/线路/外观/主机
[ ] 回滚/旧 APK 连新宿主、新 APK 连旧宿主降级验证
[ ] release assembleRelease 真机冒烟（R8/序列化/模式/插件/信号/面板）通过
[ ] 发布顺序宿主→APK与 checklist 签署；版本基线与未验证项如实记录

生命周期/性能/文案/安全
[ ] 切会话先取消旧流；dispose 后迟到回调不更新 UI；回前台去重注册
[ ] 插件分组列表懒构建；DshSignalBars shouldRepaint 仅信号/高对比度；未点亮格非仅透明度
[ ] 统一文案表分类/按钮正确；320dp@200% 不截断语义标签
[ ] 诊断/导出不含脱敏清单任何项；不新增远程遥测
[ ] 配对票据首次成功即作废；撤销立即失效并断 SSE；TLS 校验不降级
[ ] 失败注入清单（401/403/503/clock-skew/stale-revision/缺失字段/乱序/握手超时/撤销/证书/上下文断开）通过
[ ] 稳定性四场景 JSON 落盘（含 skipped/未验证项），不写成全通过
```

---

## 5. 风险与决策点

| 风险/决策 | 说明 | 应对 |
|---|---|---|
| 与 v1.3 的能力位/端点命名分歧 | v1.3 要求 `seqBuffer`/`pushFallback` 等，但本项目用历史修复且无推送后端 | 不伪造声明：`sessionRepair` 替代 `seqBuffer`，`rehandshake` 适配 v2；`pushFallback`/`seqBuffer` 留作后续专项，文档明确 |
| 重握手语义差异 | v2 无 Cookie，单次请求独立鉴权 | 新增 `POST /connection/rehandshake` 作为轻量认证/时钟探针 + 重开流；不引入 Cookie/会话 |
| `always` 审批 | 宿主契约只有两态 | 0.5.0 不做，不伪造三态；后续与宿主协议一起设计 |
| 压测工具复杂度 | v2 E2EE 签名/信封，不能 curl | 复用现有 Node/Kotlin E2EE 实现做探针；公共 `/health` 可 curl；无设备场景如实标注 skipped |
| 旧 APK 兼容 | 宿主字段/响应新增可能影响 0.4.0 解析 | 所有新增字段可选、类型宽松；验证旧 APK 连新宿主；服务端能力位行增量 |
| 状态机改动回归 | Kotlin 现有重连/会话逻辑复杂 | 先加模型测试/不变量与 fake clock，再逐段替换；保留 0.4.0 测试全量通过 |
| 版本号 | 0.5.0 (7) vs 0.4.1 (7) | 协议新增端点/字段 + 状态机叙事，建议 0.5.0 (7)；如希望收紧范围可拆成 0.4.1，功能不变 |
| 诊断/审计隐私 | JSONL/导出可能含敏感信息 | 严格脱敏白名单、0600、本地不自动外发；测试扫描禁止字段 |
| 性能/电量 | 状态推送、探测、列表重绘 | 状态变化驱动、30s 节流、只测当前 origin、懒构建、shouldRepaint |

**待确认默认选择（如无异议按此实施）**：

1. 以 0.5.0 (7) 交付连接状态机/工程硬化；不再改四项 0.4.0 功能交互。
2. 采用 `sessionRepair` 复用现有 `/messages?after=` 修复，不新增 `seqBuffer` 双缓冲；`pushFallback` 不在本版。
3. 新增 `POST /connection/rehandshake` 作为 v2 认证/时钟探针，不做 Cookie/`/connect`。
4. 插件清单引入 `revision` + `expectedRevision`，冲突 `409 stale-revision`；开关写本地脱敏审计 JSONL。
5. 客户端 Bridge 使用现有 `revision` 单调去重，不另造 `stateSeq`；所有新增摘要字段保守兜底。
6. 压测采用 Node E2EE 探针 + 场景脚本，不写死 2100 帧、不用 `curl -k`；无法自动化的设备场景标注未验证。
7. 版本发布顺序宿主插件先行；覆盖安装验证为 `6→7`，回滚目标 `0.4.0 (6)`。

---

## 6. 文档关系与后续

- 本文档整合并取代 v1.3 方案在本项目中的落地口径；v1.3 原文保留为需求来源文档。
- 0.4.0 四个功能的设计细节见 `docs/archive/DeepSeek-Harness-0.4.0优化方案.md` 与 `DeepSeek-Harness-完整开发文档.md`；本次硬化落地后，同步更新：
  - `contract/PROTOCOL.md`、`contract/openapi.yaml`、`contract/events.schema.json`、`contract/fixtures/`、`contract/validate.py`
  - `host-plugin/README.md`、`flutter_ui/README.md`、`android/README.md`
  - `DeepSeek-Harness-APK开发文档.md` 验收记录（`0.5.0 (7)`）
  - `DeepSeek-Harness-移动端开发方案.md` 版本历史
  - `DeepSeek-Harness-完整开发文档.md` 的连接模型/测试/发布章节
- 下一阶段（不在本方案承诺）：`pushFallback` 推送渠道、`always` 审批与规则撤销、可选 seq 环形缓冲、自签 CA 固定、应用内更新/审计导出 UI 等。
