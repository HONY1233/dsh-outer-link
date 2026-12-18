# M0-05 契约基线设计（草案）

> **状态**：草案 v0.1（2026-12-16）— 已可依据增补条文确定骨架；**上游完整规格底稿缺失**，涉及上游基线的字段/枚举/方法全集标为待 M0-04 冻结
> **阶段**：P-04 M0-05
> **依据**：[`DeepSeek-Harness-规格增补条文.md`](../spec/DeepSeek-Harness-规格增补条文.md)（重点 §2.2、§5.1–§5.4、§7.1、§8.1–§8.2、§9.1–§9.3、§10.4）、[`DeepSeek-Harness-上游架构迁移落地计划书.md`](../plan/DeepSeek-Harness-上游架构迁移落地计划书.md) §4/§5、[`baseline.md`](../evidence/p04-m0/baseline.md)、[`asset-inventory.md`](../evidence/p04-m0/asset-inventory.md)

---

## 1. 目标、依据优先级与边界

**目标**：定义迁移后的契约文件布局、统一 v1 端点族边界、官方 `/api/` 入口与信封基线、能力/诊断字段、错误与脱敏口径，为 M1-02/M1-04/M1-08 提供落点；旧 v1 路由/回退契约剔除，不再保留并行对照入口。

**依据优先级**：

1. 增补条文（约束性）；其中与上游完整规格书章号/正文的并入以 M0-04 为准。
2. 迁移立项书/落地计划书中的门禁与治理约束。
3. 当前仓库 `contract/`（0.5.6 现行 v1 契约）——迁移来源与回退基线，不反向覆盖目标。
4. `$HOME/dsh-mobile-plugin`（`v0.5.183`）与 `$HOME/deepseek-harness`（`dsh-v0.3.0-rc.1`）源码——仅作实现线索；与条文存在差异时以条文为准并登记待裁决项。

**边界**：

- 本阶段不修改生产契约、OpenAPI、宿主插件或客户端；只产出设计文档与校验门禁。
- 不新增能力位、不新增 `capabilities` 字段、不新开订阅/下行 socket、不新注册同义官方 method（增补 §5.4 / §7 / §8.2）。
- 不编造上游完整规格底稿的章节、字段或枚举值；未在条文中出现的值一律标记“待 M0-04/上游规格确认”。

---

## 2. 目标契约文件布局

M0 不移动现有文件；M1-01/M1-08 按下列布局拆分，现有路径在过渡期保留并重定向到 v1 兼容入口。

| 路径 | 内容 | 产生阶段 |
|---|---|---|
| `contract/INDEX.md` | 契约总索引：官方/v1/shared 一览、版本与兼容窗口、校验命令 | M1-08 |
| `contract/official/PROTOCOL.md` | 官方 `/api/` 统一入口、四象限桥接、双下行 WS、`RpcResultT`/`details`、信任栅栏与启动授信边界 | M1-02/M1-06 |
| `contract/official/rpc-envelope.schema.json` | `client-request` / `server-response` / `server-request` / `client-response` 信封与错误/回执 schema 草稿 | M1-02/M1-08 |
| `contract/official/rpc-methods.md` | 官方约 50 方法登记、BFF 投影白名单、三档特权与不设时限例外；以官方 `method` 为唯一定位锚 | M1-02/M5-05 |
| `contract/official/fixtures/` | 官方信封、错误、四象限回填、服务端拒绝/未受理夹具 | M1-08 |
| `contract/v1/PROTOCOL.md` | 唯一 `/api/mobile/v1/*` 端点族、统一 v1 能力清单（具体名称待上游规格）、文件/工作区与分块规则；不保留旧 v1 回退 | M1-04/M3-01/M1-08 |
| `contract/v1/openapi.yaml` | 统一 v1 逻辑 JSON 端点（至少 §2.2 七条）与错误引用 | M1-04/M1-08 |
| `contract/v1/events.schema.json` | v1 事件与连接对象（与 shared 共用引用） | M1-04 |
| `contract/v1/fixtures/` | 统一 v1 夹具：能力位关闭拒端点、偏移/分块/幂等/错误 | M1-08 |
| `contract/shared/capabilities.md` | §9.1 字段字典、只读诊断位、`surfaceStates`/`privilegedStates` 枚举、派生禁令 | M1-04/M5-01 |
| `contract/shared/errors.json` | §9.2 错误码唯一映射（码/分类/HTTP/文案键/按钮/落点） | M1-02/M1-08 |
| `contract/shared/redaction.json` | §9.3 单一 tap 脱敏白名单与审计/诊断分离规则 | M1-02/M2-10 |
| `contract/shared/gate-evidence.schema.json` | §10.4 机读判定线与宿主 JSON 字段、`caseId`/`releaseId` 校验 | M1-08/M6-05 |
| `contract/shared/release-manifest.schema.json` | §10 manifest：`cookieMaxAgeDays=30`、`runtimeClosureHash`、`cliAssetsHash`、peer 范围/豁免、Node 引擎资产等 | M6-01（M1 先登记字段） |
| `contract/deprecations.json`、`compat_matrix.json`、`check_compat.py`、`CHANGELOG.md`、`validate.py` | 升级为 v1/official 多族校验与 ≥2 个 `releaseId` 保留周期；入口仍为 `python3 contract/validate.py` | M1-08 |
| `contract/fixtures/compat/`、`fixtures/`（现状） | 保留为 v1 回归/双向兼容夹具，M1 起扩充族标签 | M1-08 |

**过渡期规则**：M1 完成前，根 `contract/PROTOCOL.md`、`contract/openapi.yaml`、`contract/events.schema.json`、`contract/fixtures/` 保持现行 v1 语义与测试；新增文件不改变现有 `contract/validate.py` 通过结果。

---

## 3. 官方接口基线（`/api/`）

### 3.1 入口、下行与就绪

| 项 | 约束（增补条文口径） | 落点/断言 |
|---|---|---|
| 一元入口 | `POST /api/` 统一分发；约 50 方法登记在 `rpc-map.ts` | X1、X25、D-01…D-16 |
| 入口信封 | `{"type":"client-request","rpcId","method","payload"}` | §5.1、§5.4 |
| 四象限 tag | `client-request` / `server-response` / `server-request` / `client-response` | §5.1、§5.4 |
| 应答 | 业务应答为 `RpcReceipt`；`RpcResultT = {ok:true;value} \| {ok:false;error}`，业务错误不 throw，transport 故障另分一层 | §5.1、§5.4、X4 |
| 统一错误模型 | `error.details` 在服务端必填；BFF 边界按 §9.3 脱敏但**不得省略字段**；UI/日志/诊断包/CLI 0 回显自由文本 | X4、X56、§5.4 |
| 下行 | `/api/events.mux` 与 `/api/events.host` 两条 WS；对下行路径发起 `GET` 返回 `426`，无 SSE 回退 | §5.1、X1 |
| `events.host` 归属 | 仅宿主侧 BFF 消费；不进 APK、不进 `ConnectionLine`/Dock、不进 `capabilities.lines`；不得与 BFF SSE 互相伪装/合并 | §5.4、X1、X21 |
| 就绪 | 需 `host.describe` 成功；无 `protocolVersion` 字段；client 与 host 绑定发布，独立客户端版本耦合由 manifest 承担 | §5.1、X1 |
| 续传 cursor | 不做续传 cursor；`since` 签名留座但传了忽略 | §5.1 |
| 超时 | unary 默认 30s `AbortSignal.timeout`；`host.pickDirectory`、`command.execute` 不设时限（BFF 侧对官方未设时限者自行计时） | §5.1、§5.4、X6 |
| 未知 method | 在信封 parse 即 `bad-request` | §5.1 |
| 四象限回填 | `server-request` 经 BFF 投影为“请求帧 + 稳定 `rpcId` + 同一 Peer 回填”；`client-response` 只作回填载体，不新注册 method、不造第二套 DTO；审批与人工提问仍是两条独立通道，不并入通用回填、不进 L4 pending | §4.2、§5.4、X1/X6 |
| BFF SSE | 网关自造，不得伪装 `events.mux`、不得复用 `toFetchHandler` 的 SSE 给网络端 | §5.1、X1 |

**待 M0-04 裁决的参考差异**：本地 `$HOME/deepseek-harness` `dsh-v0.3.0-rc.1` 源码使用 `server-response` + `result`（`packages/client/connection/src/rpc.ts`），WebSocket mux 路径为 `/api/remote.mux`，未见 `RpcReceipt`、`rpc-map.ts` 与 `events.mux`/`events.host` 分离实现；归档笔记提及旧版双流设计。故本草案只冻结增补条文明确写出的语义，**不在 M0 强行决定 `RpcReceipt` 与 HTTP 应答体的精确映射**；M0-04 需以完整规格底稿确认所钉上游版本，再定 schema 字段。

### 3.2 官方 method 锚点（仅列条文明示项）

| method | 类别/档位 | 时限 | 说明 |
|---|---|---|---|
| `host.describe` | 就绪/只读 | 默认 30s | 成功后判定官方入口就绪；无 `protocolVersion` |
| `session/create` | 会话 | 默认 30s | 接受 `cwd` 或 `workspaceId`；只传 `cwd` 不挂 workspace；带 `workspaceId` 才调 `attachSession`；P0 新建会话必传 `workspaceId`，回退 `cwd` 给弱化提示 |
| `session/event` | 事件 | 默认 30s | `session.event` 经该 method 发送；历史与 live 增量同一条 fold |
| `command.execute` | 会话级在途一元 | **不设时限** | 不在 §5.2 特权集、不进 §8.2 三档白名单；用户显式取消；取消不产生 L4 pending、不弹审批；在途一元按 `requestId` 重放一次 |
| `host.pickDirectory` | 交互档（admin） | **不设时限** | 可取消；接 SAF/Intent |
| `host.openPath` | 交互档（admin） | 默认 30s | 接 SAF/Intent |
| `agentPreset.list` | 普通/只读 | 默认 30s | 在特权集外；只给 id + 信任级别，展示元数据由 BFF 派生 |
| `agentPreset.select` | 普通 | 默认 30s | 在特权集外 |
| `agentPreset.read` | 只读档（viewer+） | 默认 30s | 只回投影快照，不下发路径/凭据/配置原文 |
| `agentPreset.copy` / `openDocument` / `remove` | 交互档（admin） | 默认 30s | 6 步验签 + 二次确认 + `requestId` 幂等 + 审计 |
| `llm.listProviders` / `llm.listConfigurableProviders` / `llm.discoverModels` | 只读档（viewer+） | 默认 30s | 喂模型选择子页；只回投影快照 |
| `llm.balance` | **不复活** | — | 官方 Remote 已移除；手机端消费 BFF 侧余额快照端点，`supported:false` 弱化占位，Key 不跨边界 |
| `credentials.*` / `settings.*` 写入 | 最高档（admin，安全封装） | 默认 30s | 不透传任意字段；配置写走 `configEditor` 字段白名单表单；凭据只在 BFF 侧注入；二次确认 + 审计 + `requestId` 幂等 + `locked` 解释行 |
| `settings` 读取投影 | 只读档（viewer+） | 默认 30s | 只回投影快照 |
| `$events` / `$events/result` | 受控审批/交互通道 | 按官方 | `interactions=none` 的设备在审批 waterfall 上被拒；仅 owner 同 Peer 可回填；BFF 不自建同义 method |

其余约 50 方法、完整入参/出参及各方法 scope 映射：**待 M0-04 上游完整规格底稿与 M1-02 核对后补录**；公开 sources 只列 X25 等断言中明确出现的名字，不用推测填充。

---

## 4. v1 端点族（`/api/mobile/v1/*`）

### 4.1 已明确的端点（增补 §2.2）

| 方法与路径 | 权限 | 约束 |
|---|---|---|
| `GET /api/mobile/v1/workspaces` | viewer | 工作区列表；坐标用不透明 `targetKey` |
| `POST /api/mobile/v1/workspaces/{id}/attach` | admin（按 §2.1 权限表） | 工作区 attach；`session/create` 带 `workspaceId` 才走 `attachSession` |
| `GET /api/mobile/v1/workspaces/{id}/tree?targetKey=…` | viewer | 目录浏览；返回相对路径与展示元数据；禁止解析 `targetKey`、不得假设本地绝对路径、不下发宿主家目录结构 |
| `GET /api/mobile/v1/workspaces/{id}/preview?targetKey=…` | viewer | 白名单：文本、代码、Markdown、图片（PNG/JPEG/WebP/GIF，含按文件签名识别的无扩展名路径）、PDF；`displayPath` 仅供展示 |
| `POST /api/mobile/v1/files/chunks` | 上传 admin | 分块 256 KiB；每块带 `requestId` 幂等续传、`sha256`；整文件校验 |
| `GET /api/mobile/v1/files/chunks/{id}` | 下载 viewer | 分块下载；`requestId` 幂等续传 |
| `POST /api/mobile/v1/files/complete` | admin | 整文件 SHA-256 校验 + 落盘；取消/断线清理临时块 |

**通用约束**：分块自适应下限 32 KiB；后台流量上限 50 MiB/h；低电量不改 `phase` / 不改 `ConnectionSummary` 20 字段口径；分块走一元 RPC，不占 SSE seq；multipart 字节附件用 `metadata` null 占位信封 + 附件表恢复为 `ArrayBuffer` 视图，不造第二套 DTO；`requestId` 与官方 prompt `requestId` 在 BFF 桥接处显式映射、不互相覆盖（OA-07）。

### 4.2 能力位与降级

- `/api/mobile/v1/*` 是唯一移动端点族；`features`（统一 v1 能力清单）是唯一能力输出面，统一门禁与降级；能力位关闭时服务端同步拒对应端点，深链不能绕过；旧 v1 路由/回退不再挂载。
- **已解决（2026-12-18）**：统一 v1 能力位冻结为现行契约已发布的 28 项封闭词表（`contract/v1/features.json`）：默认 23 项、`p2p` 仅在 `rtc.enabled` 时动态追加、`sessionRepair` 映射 `stream`、`queue`/`push`/`pluginGroups` 分阶段保留；不新增名称、不从旧 v2 反推。其余端点（除已明示端点外）仍按阶段登记。

---

## 5. 统一 v1 端点族（`/api/mobile/v1/*`）与契约收敛

### 5.1 现行资产

当前 `contract/openapi.yaml` 定义 **48 条路径**（`x-contract-date: 2026-12-12`），`Capabilities.features` 当前枚举 28 个值；`contract/PROTOCOL.md` 覆盖 v1 信封/签名/AAD/SSE/错误/作用域/能力协商/版本演进（P-03 1 周期废弃与双向矩阵）。

分组：

| 组 | 现行 v1 路径（前缀/主题） | 迁移方向（草案，M1 核实） |
|---|---|---|
| 探活与能力 | `/health`、`/capabilities` | 保留 v1 能力/健康端点；`capabilities` 增 §9.1 字段；官方 `host.describe` 另行就绪 |
| 连接与配对 | `/connection`、`/connection/rehandshake`、`/pair/*` | M2 认证/配对迁移，凭据/设备迁移按 ADR-2；旧 v1 回退路由不保留 |
| 设备 | `/devices`、`/devices/{deviceId}` | M2 设备库/双键分区与官方 scope 对齐；旧 token 语义待 ADR-2 |
| 工作区/文件/Git | `/workspaces*`、`/sessions/{id}/upload`、`/attachment` | M3 对齐统一 v1 工作区/分块与 `targetKey`；旧 v1 端点不保留 |
| 预设/模型 | `/agent-presets`、`/sessions/{id}/models`、`/model`、`/mode` | M5 对齐官方 `agentPreset.*` / `llm.*` / `session/create`；`llm.balance` 不复活 |
| 会话与子资源 | `/sessions*`（列表/消息/流/输入/统计/搜索/改名/置顶/归档/停止） | M1-M07 + M3/M5 对齐官方 `session/*` 与单一事件流；SSE 与 `events.mux` 关系按 M1 契约 |
| 终端 | `/sessions/{id}/terminals*` | M2/M5 特权/执行边界对齐；保留 admin scope |
| 审批/提问 | `/approvals/{id}`、`/questions/{requestId}` | M3 对齐 §4.2 两条独立通道 + `client-response` 回填；不并入 L4 pending |
| 插件 | `/plugins*`、插件内容子路径 | M1 迁移到上游 `ctx.*` 投影；插件数据只读/白名单约束保留 |

### 5.2 统一 v1 能力清单与现行 28 项 `features`

- 按 2026-12-16 用户决定，`/api/mobile/v1/*` 使用单一统一 v1 能力输出（`features`），不再有原 v1/v2 两套能力位并列。
- 当前 0.5.6 v1 契约的 `features` 枚举为 **28 项**（见 `contract/openapi.yaml` `Capabilities.features`），属于独立插件实现的历史能力清单。
- **不静默映射/截断**：统一 v1 直接采用现行契约已发布的 28 项名称作为封闭词表（不新增），并按实现状态分为默认 23 项、动态 `p2p`、映射 `sessionRepair→stream`、分阶段 `queue`/`push`/`pluginGroups`（见 `contract/v1/features.json` 与 `lib/mobile-v1/features.js`）。

### 5.3 旧文件迁移/处置对照

| 现行文件 | 处置 | M1 前 |
|---|---|---|
| `contract/PROTOCOL.md` | 拆出官方/v1/shared 文档；旧文保留为当前 v1 兼容说明并标注迁移中 | 保留原样可读 |
| `contract/openapi.yaml` | 迁入 `v1/openapi.yaml` 并扩展诊断字段；新增 `v1/openapi.yaml` 与官方 schema | 保留原文件，不破坏 `validate.py` |
| `contract/events.schema.json` | 迁入 v1；官方四象限/事件/诊断位另立 schema | 保留原文件 |
| `contract/fixtures/*.json`、`stream-p0.jsonl` | 保留为 v1 回归夹具；扩充四象限/官方/v1 夹具 | 保留 |
| `contract/deprecations.json`、`compat_matrix.json`、`check_compat.py`、`validate.py` | 升级为多族与 ≥2 个 `releaseId` 保留周期（当前 1 周期）；`validate.py` 继续作为统一入口 | 保留并通过 |
| `contract/CHANGELOG.md` | 记录 v1/official 契约发布与废弃生命周期 | 保留 |

**兼容原则**：统一 v1 是唯一移动端点族，旧 v1 路由/回退已剔除；历史夹具仅作迁移核对，不挂载为兼容入口。任何字段删除仍按目标 ≥2 个 `releaseId` 保留并登记替代项。

---

## 6. `capabilities` 字段契约（增补 §9.1）

### 6.1 增补字段（逐项，不增不改名）

| 字段 | 类型/枚举 | 默认降级 | 分组/约束 |
|---|---|---|---|
| `features`（v1 能力清单） | 单一 v1 能力输出（28 项冻结词表 `contract/v1/features.json`） | `[]` 保守渲染 | 能力位；v1 端点族门禁；契约变更才需新契约列车 |
| `linesRevision` | 单调计数（非能力位） | 沿用上次 | 线路元数据；只刷新线路区，不改能力位/不进 `ConnectionLine` |
| `lines[].channel` | `lan`、`cloudflared`、`tailnet`、`zeronews`、`iepose-map`、`iepose-mesh` | 缺省按 `lan` | 六值封闭；`source=host` 只读、上限 16 |
| `lines[].accessLayer` | 只读枚举组合：`basic-auth`、`ip-allowlist`、`geo-fence`、`access-password`、`source-limit` | `[]` | 通道层门禁归因；不替代 6 步验签 |
| `lines[].quota` | 只读诊断快照（条数/流量/中转带宽/`p2p` 标记） | 缺省不显示 | 仅解释行/门禁；详细字段名待 M0-04 对齐 |
| `surfaceStates` | 13 键只读映射（见 6.2） | 全部 `absent` | 只读诊断；非能力位、不进派生、不触发 `CONTRACT` |
| `privilegedStates` | 三档 × 方法键 → `available` / `locked` / `absent` | 全部 `absent` | 只读诊断；由能力探测 + 逐方法 scope 派生 |
| `sandboxProviderState` | `absent` / `policy-only` / `poc` | `absent` | 只读诊断；正式 edition 不报 `enforcement=partial` |
| `answererState` | `stub` / `available` | `stub` | 只读诊断；不宣称未落地能力可执行 |
| `edition` | `remote` / `local` | `remote` | 双键分区与门禁 |
| `runtimeClosureHash` | 闭包哈希 | 本地 edition 缺失即硬拦截 | **manifest 闭包字段，不属诊断位**；变更必须新 `releaseId`、拒绝热更 |
| `bootstrapState` | `absent` / `deploying` / `ready` / `failed` | `absent` | 安装级只读诊断；不与面板 provider 五态互推 |
| `cliAssetsHash` | 资产清单摘要短标识（只读） | 缺省不显示 | 只读；清单/资产版本变更随闭包新 `releaseId`，哈希本身不是列车触发器 |
| `bootstrapFailure` | `ASSET_MISSING` / `CHECKSUM_MISMATCH` / `PLATFORM_MISMATCH` / `SUPERVISOR_FAILED` / `PORT_CONFLICT` | 缺省不显示 | 只读封闭枚举；宿主侧分层，不映射手机端错误码、不触发 UI 动作 |

### 6.2 `surfaceStates` 13 键（增补 §7.1）

`commands`、`fileReferences`、`askUser`、`permissionPresets`、`workspaceAttach`、`sessionTitle`、`feedback`、`goalsJobsTodosSkills`、`runtimePanels`、`settingsSubsurfaces`、`nativeNotifications`、`clipboardTheme`、`privilegedSurfaces`。

- 前 12 键对应 §7.2–§7.4 的 12 项功能入口；第 13 键 `privilegedSurfaces` 是 `privilegedStates` 的汇总键，不对应新增功能项、不新增能力位。
- 不可达时按上次成功快照 + 时效标签，超时后全部 `absent` 且入口隐藏；其余未列入官方 `ui-*` 统一登记为 `absent`，不回填新键、不新增等价入口。
- 状态值封闭为 `available | locked | absent`。

### 6.3 全局规则

- 所有诊断位只读封闭枚举，不参与 v1 能力清单推导，不进 `ConnectionLine` 的 `word`/`action`/`signal`/`stale` 派生，不触发 `CONTRACT` 变更。
- `features`（v1 能力清单）是唯一能力输出面，统一门禁与降级；能力位关闭时服务端同步拒端点，深链不能绕过。
- §4.7 面板状态（五态）与 bootstrap 诊断位均**不新增** `capabilities` 字段；面板状态机制只经 `linesRevision` 影响线路区刷新；`bootstrapState` 是安装级诊断，与面板五态统一口径。
- `runtimeClosureHash` 与 `cliAssetsHash` 的值是诊断/比对标识，不是“哈希变了就开新列车”的触发器；资产清单/版本变更属闭包变更，随同一次新 `releaseId` 发布。

---

## 7. 错误码与脱敏契约

### 7.1 手机端错误码（增补 §9.2，唯一映射）

| 码 | 分类 | 文案/按钮 | 落点 |
|---|---|---|---|
| `FORBIDDEN_ORIGIN` | 官方栅栏 | 来源不可信 | 403，稳定性面板 |
| `UNAUTHORIZED` | 未认证 | 需重新握手 | 401，细状态条 |
| `SCOPE_DENIED` | locked 原因片段 | 权限不足 + 解释行 | 入口行副标题槽位 |
| `ACTIVATING` | 换代窗口 | `word=等待`，复用 `requestId` | 503，细状态条 |
| `STALE_CURSOR` | SSE 帧内类型 | 顶部细「正在同步历史」 | `ready.cursorState=stale` + `stale-cursor` 帧 |
| `SANDBOX_UNAVAILABLE` | 平台不可用 | 可操作错误出口 | 本地 edition 诊断 |
| 409（模式/作用域冲突） | 冲突 | 状态已变化 + 重试 | 细状态条/入口行 |

**分层不映射**：§4.7 面板五类错误（`AUTH_REQUIRED` / `PROVIDER_OFFLINE` / `QUOTA_EXHAUSTED` / `TUNNEL_CONFLICT` / `ACCESS_LAYER_REJECTED`）、§4.9.2 自举失败五分类（即 `bootstrapFailure`）、发布门禁三方比对错误，均为宿主侧分层，**不进本表、不映射到手机端错误码**；通道层 401/403 与本表分层归因。

**与现行实现的差异（M1 必须显式桥接）**：当前错误码为小写短横线（如 `scope-denied`、`unpaired`、`capability-disabled`），且 `message` 参与文案；目标表使用大写语义码且文案/分类/按钮/落点唯一映射。M1-02/M1-08 需定出当前码 → 目标码的映射与过渡规则，不静默改变已发布客户端行为。

### 7.2 `details` 与单一 tap 脱敏（增补 §9.3）

- 服务端 `error.details` 必填，不得因脱敏省略字段；BFF 边界按单一 tap 脱敏，UI/日志/诊断包/CLI 输出不回显自由文本、不回显白名单内的值或原文。
- 白名单范围（实现时以 `shared/redaction.json` 收口）：
  - `launch token`、`authenticatedUrl`（仅在宿主启动授信链使用）；
  - `DEEPSEEK_API_KEY`、Keystore 取出的凭据值、设备 token、Cookie 值；
  - Tailscale auth key、Cloudflare 隧道凭据/tunnel token、ZeroNews AuthToken、节点小宝账号凭据与隧道密钥；
  - `groupId` 内部映射、路径与包名；
  - 一次性配对码与 `(instanceId, ticket)` 票据值、`identity.json` 内容、`devices.json` 内容与凭据引用；
  - `cli-assets.json` 原文与资产二进制、CLI 敏感输出字段、`doctor` 诊断报告敏感正文、`details` 自由文本、清单外任何内嵌密钥。
- 审计与诊断两条管道独立：诊断包审计侧只带条数、不含审计原文；结构化诊断内容按 §4.10.5 限额，只带只读诊断位/失败分类/短标识/线路摘要。

---

## 8. 机读门禁与输出 schema 契约（增补 §10.4）

- 机读判定线字段按 §10.4 列出的固定字段集输出；字段缺失按对应判定线未通过处理，不静默置 `true`；`trustDowngrade == false` 是全表唯一否定式字段。
- 宿主 JSON 可选字段（原样登记，M1 生成 schema 时逐项定类型）：`chunkSha256Ok`、`pendingOwner`、`expiredApprovals`、`instanceId`、`credentialRenewed`、`auditRetained`、`executionIntact`、`cacheConverged`、`vectorMatch`、`answererState`、`interactions`、`officialMethod`、`edition`、`sandboxProviderState`、`runtimeClosureHash`、`surfaceStates`、`privilegedStates`、`lineChannel`、`lineQuota`、`accessLayer`、`panelProvider`、`panelState`、`bootstrapState`、`cliAssetsHash`、`bootstrapFailure`、`onboardingState`、`cliCommand`、`deviceStore`、`bootMetrics`。
- 定位字段：`caseId` 命名带 `releaseId`；用例维度六项：`edition`、`surface`、`privilege`、`channel`、`panel`、`bootstrap`；`releaseId` 是定位字段不是维度，未列维度不新增编号。
- 本阶段只登记 schema 计划（`contract/shared/gate-evidence.schema.json`），M1-08 才落地校验并接入 `contract/validate.py`；当前用 `tools/validate_traceability.py` 校验追踪矩阵骨架。

---

## 9. 待决项与验收

### 9.1 待 M0-04 / 上游完整规格底稿冻结

1. ~~`features` 能力位名称与映射~~ **已解决（2026-12-18）**：统一 v1 冻结为现行契约已发布的 28 项封闭词表（`contract/v1/features.json`），默认 23 项 + 动态 `p2p` + `sessionRepair→stream` + 分阶段 `queue`/`push`/`pluginGroups`。
2. 官方约 50 方法完整清单与入参/出参、各方法 scope、`server-request`/`client-response` 帧 schema，以及 `RpcReceipt` 与 `server-response` 的精确关系。
3. `/api/events.mux` + `/api/events.host` 与本地参考源码 `/api/remote.mux` 的术语/版本差异裁决。
4. `lines[].quota` 的具体字段、`manifest` 完整字段和 `caseId` 机读 schema。
5. v1 除 §2.2 七条外的端点；v1 官方对齐后的完整路径清单与替代关系。
6. 统一 v1 现行错误码/字段到目标错误码与字段的逐项映射表（M1 实施前完成）。

### 9.2 本草案已满足

- 明确契约文件布局与过渡期不破坏现状的规则。
- 完整登记 §9.1 增补字段、`surfaceStates` 13 键、§9.2 错误表和 §9.3 脱敏边界。
- 明确统一 v1 七条已知端点及文件/分块约束、现行 48 路径迁移分组、统一能力清单与 28 项旧枚举的差异风险。
- 记录官方参考源码与增补条文的差异，不伪造上游章节。

### 9.3 验收命令（本轮）

```sh
python3 tools/validate_traceability.py
python3 contract/validate.py
git diff --check
```

### 9.4 变更记录

| 日期 | 变更 |
|---|---|
| 2026-12-16 | 草案 v0.1：定义契约布局、官方/v1 端点与信封基线、`capabilities` 字段、错误/脱敏/门禁 schema 与待 M0-04 冻结项 |
| 2026-12-16 | 按用户决定统一原 v2→v1 并剔除旧 v1 回退；更新为唯一 `/api/mobile/v1/*` 端点族与单一能力输出口径 |
