# v1 端点族契约（统一版，M1-04/M3-01/M3-02）

> 状态：2026-12-16 用户决定将 v2 统一改为 v1；`/api/mobile/v1/*` 为**唯一移动端点族**，不再保留 v1/v2 并列输出、`features[7]` 双能力面或 v2 协议路径。
> 能力位已于 2026-12-18 冻结为现行契约已发布的 **28 项封闭词表**（机读见 [`features.json`](features.json)），不新增第二套能力位或新名称：默认启用 23 项，RTC 开启时动态追加 `p2p`，`queue`/`push`/`pluginGroups` 分阶段保留，`sessionRepair` 映射到 `stream`。能力位关闭时服务端同步拒绝对应端点并返回 `409 capability-disabled`（带 `details.missing`），深链不能绕过。

## 已明确的 7 条端点

| 方法与路径 | 权限 | 约束 |
|---|---|---|
| `GET /api/mobile/v1/workspaces` | viewer | 工作区列表；`targetKey` 不透明坐标 |
| `POST /api/mobile/v1/workspaces/{id}/attach` | admin | `session/create` 带 `workspaceId` 才走 `attachSession` |
| `GET /api/mobile/v1/workspaces/{id}/tree?targetKey=…` | viewer | 目录浏览；相对路径与展示元数据，不泄露宿主家目录 |
| `GET /api/mobile/v1/workspaces/{id}/preview?targetKey=…` | viewer | 白名单文本/代码/Markdown/图片（按签名识别）/PDF |
| `POST /api/mobile/v1/files/chunks` | admin | 256 KiB 分块、`requestId` 幂等续传、整文件 SHA-256 |
| `GET /api/mobile/v1/files/chunks/{id}` | viewer | 分块下载与幂等续传 |
| `POST /api/mobile/v1/files/complete` | admin | 整文件 SHA-256 校验落盘；取消/断线清理临时块 |
| `GET /api/mobile/v1/commands?sessionId=…` | viewer | 斜杠命令发现投影（gateway `commands.list`，缺失降级空表） |
| `GET /api/mobile/v1/permission-presets?sessionId=…` | viewer | 权限预设发现投影（`permissionPresets.catalog()` 的 `defaultOptions`，缺失降级 `available:false`；切换走 `/permission <value>` 命令，不写 `settings.*`） |
| `GET /api/mobile/v1/file-references?sessionId=…&query=…` | viewer | 文件/目录引用候选（gateway `fileReferences.list`） |
| `GET /api/mobile/v1/session-references?sessionId=…&query=…` | viewer | 会话 mention 候选（gateway `sessionReferenceResolver.candidates`） |
| `GET /api/mobile/v1/skills?sessionId=…` | viewer | 本会话可用技能目录（优先 `apiProxy.skills.list`，否则 gateway `skills/list`；规范化 name/description/modelInvocable 并限 200 条；会话不存在 404 `skills-session-not-found`，缺服务 503 `skills-unavailable`） |
| `POST /api/mobile/v1/session/goal` | admin | 目标条 CAS 动作（`{sessionId,action:'edit'|'pause'|'resume'|'complete'|'clear',ref:{id,revision},objective?,maxGoalRounds?}`；优先 `apiProxy.goals.*`，否则 gateway `goals` `{agentId,ref,request}`；过期 409 `goal-stale-revision`，缺服务 503 `goals-unavailable`） |
| `POST /api/mobile/v1/lsp/query` | viewer | 直接调用宿主 `ctx.lsp.query`（仅四种闭包操作 `goToDefinition`/`findReferences`/`goToImplementation`/`hover`；`{operation,filePath,workspaceRoot,position:{line,character}}` 使用 seam 的零基 UTF-16 坐标）；闭包结果规范化并附 `displayPath`（按 `resolvedWorkspaceUri` 相对化）与 `resolvedWorkspaceUri`；缺服务/无提供方 503 `lsp-unavailable`、超时 504、坏结果 502 `lsp-malformed` |
| `GET/POST /api/mobile/v1/cordis/inspect` | viewer | 只读 tool-cordis 目录/查询：`GET`（或 `HEAD`）经 `ctx.get('cordisInspect').list()` 返回 Host/Client provider 与方法的有界规范化目录（无需 live Agent）；`POST` `{sessionId,platform:'host'|'client',provider,method,input?}` 要求会话存在 live Agent（缺失 409 `cordis-agent-not-live`），经 `inspect.query(..., AbortSignal.timeout(15000))` 查询，输入 ≤16 KiB/结果 ≤256 KiB；缺服务 503 `cordis-unavailable`、Client 页面不可用 503 `cordis-client-unavailable`、provider/method/target 缺失 404、输入非法 400、超时 504 `cordis-timeout`、坏输出/失败 502；只读，不提供插件变更/热更 |
| `GET /api/mobile/v1/stream?sessionIds=…&after=…` | viewer | 单 SSE 多会话多路复用（1–16 个会话；连接级 `seq`、逐会话 `sessionId`/`sessionSeq`、跨会话 `pendingApprovals`/`pendingInteractions`、`stale-cursor`） |
| `GET /api/mobile/v1/schedule/catalog` | viewer | 只读定时任务目录（`ctx.get('schedule').catalog()`；宿主无服务返回 503 `schedule-unavailable`） |
| `GET /api/mobile/v1/schedule/list?sessionId=…[&brief=1]` | viewer | 按会话筛选任务；`brief=1` 只回活动数量与最近任务 id |
| `GET /api/mobile/v1/schedule/view?id=…` | viewer | 单任务详情；优先 `schedule.view`，缺失回退 `catalog` |
| `GET /api/mobile/v1/schedule/history?id=…&limit=…&before=…[&sessionId=…]` | viewer | 只读投递记录 1–100 条/页；返回 `earlierRecordsUnavailable`/`earlierRecordsPruned`/`retention`/`nextBefore` |
| `POST /api/mobile/v1/schedule/create` | admin | 新建任务（`title`/`prompt`/`timing`/可选 `target`），优先宿主 `remoteCreate`，回退 `create`；不合法参数 400，缺服务 503 `schedule-unavailable` |
| `POST /api/mobile/v1/schedule/update` | admin | 编辑白名单字段（`title`/`prompt`/`timing`/`target`/`active`），透传 `expectedUpdatedAt` CAS；冲突 409 |
| `POST /api/mobile/v1/schedule/pause` / `resume` | admin | 通过宿主 `edit` 的 `patch.active=false/true` 暂停/恢复，透传 CAS |
| `POST /api/mobile/v1/schedule/run` | admin | 立即执行一次；宿主执行中回 200 `ran:false, code:'schedule_execution_pending'` |
| `POST /api/mobile/v1/schedule/delete` | admin | 优先 `edit` 的 `action:'delete'`，旧宿主回退 `delete`；不存在按幂等成功并带 `code:'schedule_not_found'` |
| `GET /api/mobile/v1/feedback/messages?sessionId=…` | viewer | 消息反馈只读列表（gateway `messageFeedback.list`，精确 `{request:{sessionId}}`）；规范化丢弃坏行，会话不存在 404 `feedback-session-not-found`，缺服务 503 `feedback-unavailable` |
| `POST /api/mobile/v1/feedback/messages/put` | admin | 新建/更新单条 assistant 消息反馈（`{sessionId,messageId,rating,note?,ifVersion}`，CAS；`ifVersion:null` 仅新建）；冲突 409 `feedback-version-conflict`、目标不存在 404 `feedback-target-not-found`、备注空白/超长 400 |
| `POST /api/mobile/v1/feedback/messages/delete` | admin | 按 `{sessionId,messageId,ifVersion}` 删除消息反馈；已不存在按 `{absent:true}` 幂等成功，版本冲突 409 |
| `POST /api/mobile/v1/feedback/session` | admin | 会话级反馈（gateway `sessionFeedback.record`，`{sessionId,text?,category?}`，固定 7 类分类）；仅写日志事件 `feedback/record`，不进入模型上下文；会话不存在 404 |
| `GET/POST /api/mobile/v1/privileged/*` | 只读 viewer+；交互/受保护 admin+6 步+确认+`requestId` | 固定 BFF 端点：只读经 gateway 适配 `llm.listProviders`/`agentPreset.read`/`settings.read`；受保护 `settings/write` 经已确认的 `settings/mutate`（`{ns, ops, expectedRevision?}`，严格校验 `ops` 形状）适配；未确认的交互/受保护方法保持 `absent`；写操作需六步 Cookie 校验 hook、确认、`requestId` 与审计；不复活 `llm.balance`/`command.execute` |

## 统一能力位（28 项封闭词表，2026-12-18 决议）

- 词表来源：`contract/openapi.yaml` 的 `Capabilities.features` 枚举已发布 28 个名称；本决议将其冻结为统一 v1 唯一能力词表（[`features.json`](features.json)），**不新增名称、不从旧 v2 反推第二套能力位**。
- 默认启用 23 项（`DEFAULT_V1_FEATURES`，`lib/mobile-v1/features.js`）：
  `sessions`、`stream`、`prompt`、`cancel`、`approvals`、`questions`、`tools`、`create`、`rename`、`search`、`models`、`workspaces`、`files`、`attachments`、`stats`、`git`、`terminal`、`plugins`、`pluginContent`、`sessionLifecycle`、`agentPresets`、`connectionSummary`、`rehandshake`。
- 动态 1 项：`p2p` 仅在 `rtc.enabled === true` 时由 `capabilities.features` 派生追加；静态配置不能伪造宣告（关闭 RTC 时即使配置包含 `p2p` 也不输出，`/rtc/ws` 不挂载）。
- 映射 1 项：`sessionRepair` → `stream`（`GET /stream` 与 `GET /sessions/{id}/stream` 的 `stale-cursor`/缺口修复）。
- 分阶段保留 3 项（不进入默认宣告）：`queue`（M3/M5）、`push`（M3）、`pluginGroups`（M5）。
- 配置校验：`mobile-v1.json` 的 `features` 只接受上述 28 个名称，未知名称拒绝加载（`dsh-mobile-v1: unknown features: …`）。
- 端点门禁映射（`lib/mobile-v1/capability-gates.js`）：
  - `/connection` → `connectionSummary`；`/connection/rehandshake` → `rehandshake`；`/stream` → `stream`；`/sessions/{id}/stream` → `stream`。
  - `/commands`、`/skills`、`/session/goal`、`/lsp/query`、`/cordis/inspect`、`/schedule/*`、`/feedback/*`、`/permission-presets` → `tools`。
  - `/file-references`、`/session-references` → `prompt`。
  - `/privileged/presets/{read,copy,open-document,remove}` → `agentPresets`。
  - `/privileged/providers`、`/privileged/providers/configurable`、`/privileged/models/discover` → `models`。
  - 关闭任一能力时，在鉴权与 handler 之前返回 `409 capability-disabled`，`error.details.missing` 列出缺失能力名。

## 统一后的实现与回归基线

- 统一版 web 实现位于 `lib/mobile-v1/`，默认配置 `<DSH_HOME>/mobile-v1.json`（`DSH_MOBILE_V1_CONFIG` 可覆盖），公共 API 基路径 `/api/mobile/v1`，`capabilities.proto=1`，配对负载 `proto:1`，mDNS TXT 为 `proto=1`。
- 统一版是 `/api/mobile/v1` 命名空间的唯一实现：旧上游 `lib/routes/mobile-api.js`（旧 v1）路由已剔除，不挂载、不作为回退；统一版未启用或配置损坏时不提供该命名空间，避免同路径碰撞。
- 根 [`contract/PROTOCOL.md`](../PROTOCOL.md) 与 [`contract/openapi.yaml`](../openapi.yaml) 已同步统一到 v1 路径，仍由 `python3 contract/validate.py` 校验；`capabilities` 的只读诊断位与 `linesRevision` 等增补字段按增补条文 §9.1 保留。
- BFF SSE 自造，不伪装 `/api/events.mux` / `/api/events.host`；`events.host` 仅宿主消费，不进入 APK/lines/派生。
- 工具结果节点（历史 `ToolNode` 与实时 `tool/result`）可携带 `attachments`（`ImageAttachmentRef`/`FileAttachmentRef`），用于 `read_image` 等宿主工具结果的图片块；图片经 `/sessions/{id}/attachment` 读回，客户端在工具卡内展示并加载。

## 分块与预算

- 分块默认 256 KiB，自适应下限 32 KiB；后台流量上限 50 MiB/h。
- 整文件 SHA-256 必填；重复块幂等，冲突块拒绝；取消清理；低电量不改 `phase`/不停止引擎。
- multipart 字节附件用 `metadata: null` 占位信封 + 附件表恢复；`requestId` 与官方 prompt `requestId` 在 BFF 桥接处显式映射。
- `POST /api/mobile/v1/sessions/{id}/upload` 兼容 `{data, name?}` 内联上传与 `{fileId, name?}` 引用已完成分块传输（`files/complete` 返回的 `fileId`）暂存为附件 receipt；客户端对非图片附件走 256 KiB 分块上传并在瞬断后按同 `uploadId` 续传。

## 验收夹具

`fixtures/capability-gates.json` 覆盖能力关闭时拒绝端点的期望分类（`409 capability-disabled`）；实现见 `lib/mobile-v1/features.js`、`capability-gates.js`、`workspace-transfer.js`、`files.js`、`providers.js`、`privileged-bff.js`、`local-host.js`、`file-transfer.js`、`local-edition.js`、`trust-fence.js` 与对应测试。能力位名称与映射以 [`features.json`](features.json) 为唯一机读契约。
