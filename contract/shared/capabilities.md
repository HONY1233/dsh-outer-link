# `capabilities` 共享字段字典（M1-04/M5-01）

> 只读诊断位为封闭枚举，**不进** `ConnectionLine` 派生、不参与 v1 能力清单 / 能力位推导、不触发 `CONTRACT` 变更。实现见 `lib/mobile-v1/diagnostics.js` 与 `lib/mobile-v1/privileged.js`。

## `surfaceStates`（13 键，默认全部 `absent`）

值枚举：`available | locked | absent`

1. `commands`
2. `fileReferences`
3. `askUser`
4. `permissionPresets`
5. `workspaceAttach`
6. `sessionTitle`
7. `feedback`
8. `goalsJobsTodosSkills`
9. `runtimePanels`
10. `settingsSubsurfaces`
11. `nativeNotifications`
12. `clipboardTheme`
13. `privilegedSurfaces`（第 13 键为特权集汇总，不对应新增功能项）

## `privilegedStates`（三档 × 方法键，默认全部 `absent`）

值枚举：`available | locked | absent`

- `readonly`：`llm.listProviders`、`llm.listConfigurableProviders`、`llm.discoverModels`、`agentPreset.read`、`settings.read`（BFF 投影键，待官方 method 冻结）
- `interactive`：`host.pickDirectory`、`host.openPath`、`agentPreset.copy`、`agentPreset.openDocument`、`agentPreset.remove`
- `protected`：`credentials.*`、`settings.*`

`command.execute` 不在三档内且不设时限；`llm.balance` 不复活；`agentPreset.list` / `agentPreset.select` 在特权集外。

宿主侧派生：`lib/mobile-v1/privileged-bff.js` 只为已确认的 gateway wire 形状登记方法（当前只读 `llm.listProviders`、`agentPreset.read`、`settings.read`，受保护 `settings.set` 经 `settings/mutate` 并校验 `{ns, ops, expectedRevision?}`），其余保持 `absent`；`surfaceStates.privilegedSurfaces` 跟随派生结果汇总，部署显式诊断值优先。

`surfaceStates.goalsJobsTodosSkills` 由宿主 `jobs`/`goals`/`skills` 服务或 `apiProxy.skills.list` 是否组合派生；`surfaceStates.runtimePanels` 由 `lsp`/`subagents`/`workflowEngine`/`cordisInspect` 是否组合派生。会话投影 `goal` 与 `tool-workflow/*` 运行记录随 `/sessions/{id}/plugin-content` 的 `goal` 与 `workflows` 分区下发；`GET /skills?sessionId=…` 提供技能目录，`POST /session/goal` 走 admin CAS 动作；`POST /lsp/query` 只读转发 `ctx.lsp.query` 四种闭包操作（缺服务 503 `lsp-unavailable`）；`GET/POST /cordis/inspect` 只读列出 `cordisInspect` provider/方法目录并按 live Agent 查询（缺服务 503 `cordis-unavailable`、Client 不可用 503 `cordis-client-unavailable`、无 live Agent 409 `cordis-agent-not-live`）。

`surfaceStates.feedback` 由宿主 `messageFeedback`/`sessionFeedback` 服务是否组合派生；对应 v1 路由为只读 `GET /feedback/messages`（`messageFeedback.list`）、admin 写 `POST /feedback/messages/put|delete`（compare-and-set `version`）与 `POST /feedback/session`（仅写日志 `feedback/record`）。消息反馈不进入模型历史，未组合服务时路由返回 503 `feedback-unavailable`。

## 线路元数据

- `linesRevision`：非负单调计数，配置变更触发 +1；不是能力位。
- `lines[].channel`：`lan | cloudflared | tailnet | zeronews | iepose-map | iepose-mesh`，缺省按 `lan`。
- `lines[].accessLayer`：`basic-auth | ip-allowlist | geo-fence | access-password | source-limit` 组合，缺省 `[]`。
- `lines[].quota`：只读快照（条数/流量/中转带宽/`p2p`），缺省不显示。

## 只读诊断枚举

- `sandboxProviderState`：`absent | policy-only | poc`
- `answererState`：`stub | available`
- `edition`：`remote | local`
- `bootstrapState`：`absent | deploying | ready | failed`
- `bootstrapFailure`：`ASSET_MISSING | CHECKSUM_MISMATCH | PLATFORM_MISMATCH | SUPERVISOR_FAILED | PORT_CONFLICT`
- `cliAssetsHash`：资产清单摘要短标识（截断至 32 字符）
- `runtimeClosureHash`：manifest 闭包字段，缺失即硬拦截；变更需新 `releaseId`

## 能力位

- 原 v1/v2 能力位口径已于 2026-12-16 统一为 v1 单一能力输出面（字段 `features`）；2026-12-18 将 `contract/openapi.yaml` 已发布的 **28 项名称**冻结为统一 v1 唯一封闭词表（机读契约 [`contract/v1/features.json`](../v1/features.json)），不新增名称、不编造第二套能力位。
- 28 项词表：`sessions`、`prompt`、`cancel`、`approvals`、`questions`、`tools`、`stream`、`queue`、`attachments`、`workspaces`、`models`、`search`、`terminal`、`files`、`push`、`create`、`rename`、`stats`、`git`、`plugins`、`pluginContent`、`sessionLifecycle`、`agentPresets`、`pluginGroups`、`connectionSummary`、`sessionRepair`、`rehandshake`、`p2p`。
- 默认启用 23 项：`sessions`、`stream`、`prompt`、`cancel`、`approvals`、`questions`、`tools`、`create`、`rename`、`search`、`models`、`workspaces`、`files`、`attachments`、`stats`、`git`、`terminal`、`plugins`、`pluginContent`、`sessionLifecycle`、`agentPresets`、`connectionSummary`、`rehandshake`。
- 动态/映射/分阶段：`p2p` 仅在 `rtc.enabled === true` 时派生追加，静态配置不能伪造；`sessionRepair` 映射到 `stream`；`queue`（M3/M5）、`push`（M3）、`pluginGroups`（M5）保留在词表但不默认宣告。
- 端点门禁（`lib/mobile-v1/capability-gates.js`）：关闭对应能力时在鉴权/handler 前返回 `409 capability-disabled` 且 `error.details.missing` 列出缺失项；配置出现 28 项之外的名称时拒绝加载。
