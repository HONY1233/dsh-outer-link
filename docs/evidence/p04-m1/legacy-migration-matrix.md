# P-04 M1-07 旧能力迁移归属矩阵（逐项）

> 状态：2026-12-18；来源为未挂载的旧 `lib/routes/mobile-api.js` 路由表（冻结参考）。
> 判定口径：**已迁移**＝统一 v1 已有对应端点与宿主测试；**按阶段迁移**＝归属明确阶段，旧路由不挂载、能力冻结；**明确废弃**＝目标架构不再提供该入口。

## 1. 汇总

| 归属 | 旧路径数 |
|---|---:|
| 已迁移 | 68 |
| 按阶段迁移 | 150 |
| 明确废弃 | 6 |
| **合计** | **224** |

旧路由装配约束：`lib/impl.js` 不再 require/调用 `registerMobileRoutes`，`/api/mobile/v1/*` 只能由 `mountMobileV1` 注册；`test/assembly-layer.test.cjs`、`test/mobile-routes.test.cjs`、`test/mobile-v1/legacy-migration.test.js` 共同覆盖静态与运行时不可达。

## 2. 能力域矩阵

| 能力域 | 旧路径数 | 已迁移 | 按阶段迁移 | 明确废弃 | 归属与说明 |
|---|---:|---:|---:|---:|---|
| 健康/能力/诊断 | 5 | 5 | 0 | 0 | `health` / `status` / `connection-info` 并入 `/health` 与 `/capabilities`（含 `proto:1`、诊断与线路）；运行态监控/Web 面板按阶段。 |
| 配对/设备/认证 | 13 | 4 | 5 | 4 | `pair`、`paired-devices*`、`device-credential/revoke` 已迁到 `/pair/claim` 与 `/devices`；旧凭据升级/同步/identity 留待 M2（ADR-2）；旧中转/会合入口废弃。 |
| 会话 | 36 | 16 | 20 | 0 | 核心读写、流、模型、统计、置顶/归档、goal 已迁移到 `/sessions*`；过程视图/交付物读模型与 fork/queue/side-question 等按阶段。 |
| 交互 | 3 | 2 | 1 | 0 | `approval/respond`、`question/respond` 改为 `/approvals/{rpcId}`、`/questions/{rpcId}`；操作卡应答按阶段迁移。 |
| 命令/引用 | 2 | 2 | 0 | 0 | `/commands`、`/file-references`、`/session-references` 已迁移。 |
| 定时任务 | 10 | 10 | 0 | 0 | 旧 10 条 `/schedule/*` 全部迁移到统一 `/schedule/*`。 |
| 工作区/文件 | 25 | 15 | 10 | 0 | 工作区列表、签名树/预览、分块上传与 Git 只读汇总/差异/日志已迁移；工作区/文件写操作按 M3 补齐。 |
| 插件 | 19 | 1 | 18 | 0 | 插件清单与开关已迁移到 `/plugins`、`/plugins/{id}/enabled`；市场/自更新/目录按 M5。 |
| Git | 43 | 5 | 38 | 0 | 只读汇总、diff、log 已迁移到 `/workspaces/{id}/git*`；写操作、PR/Forge、worktree 按阶段。 |
| 统计 | 1 | 0 | 1 | 0 | 会话级统计已迁移；全局 `stats/overview` 按 M3。 |
| 预设/模型目录 | 12 | 7 | 4 | 1 | provider 列表、模型目录、settings 读写、预设读/复制/删除经 `/privileged/*` 蒸发；旧账号余额接口明确废弃；预设名单/默认项与 model-meta 按 M5。 |
| 技能 | 8 | 1 | 7 | 0 | `/skills` 会话技能目录已迁移；技能写侧/回收站按 M5。 |
| 线路/外部通道 | 14 | 0 | 14 | 0 | 旧 `relay/*` 控制面冻结，线路由 provider 面板与 capabilities 承载，按 M5 收敛；`channels/*` 按 M2/M5。 |
| 运行时面板/扩展 | 33 | 0 | 32 | 1 | 子代理、扩展卡/市场、收件箱、后台任务取消、语音、设备画像/学习开关等按阶段迁移；`jobs/start` 明确废弃。 |

旧路由未包含但统一 v1 已新增的迁移目标：`/api/mobile/v1/sessions/{id}/plugin-content`（含 `jobs/{jobId}/output|stop`、`files`）、`/sessions/{id}/terminals`、`/permission-presets`、`/cordis/inspect`、`/lsp/query`、`/feedback/*`。

## 3. 逐项归属（224 条旧路径）

### 健康/能力/诊断

| 旧路径（`/api/mobile/v1/` 之后） | 归属 | 目标 / 阶段 | 说明 |
|---|---|---|---|
| `connection-info` | 已迁移 | /api/mobile/v1/capabilities | 线路/诊断字段并入统一 capabilities |
| `events/stream` | 已迁移 | /api/mobile/v1/stream | 自造单 SSE 多路复用，不伪装 /api/events.mux |
| `health` | 已迁移 | /api/mobile/v1/health |  |
| `mux` | 已迁移 | /api/mobile/v1/stream | 自造单 SSE 多路复用，不伪装 /api/events.mux |
| `status` | 已迁移 | /api/mobile/v1/capabilities + /health | 旧 status 响应形态退役，身份/线路信息由 capabilities 承载 |

### 配对/设备/认证

| 旧路径（`/api/mobile/v1/` 之后） | 归属 | 目标 / 阶段 | 说明 |
|---|---|---|---|
| `device-credential/revoke` | 已迁移 | /api/mobile/v1/devices | 列表/PATCH/DELETE，撤销即时断开 SSE |
| `device-credential/sync-identity` | 按阶段迁移 | 阶段 M2 | ADR-2 旧凭据/设备迁移与重配对流程 |
| `device-credential/upgrade` | 按阶段迁移 | 阶段 M2 | ADR-2 旧凭据/设备迁移与重配对流程 |
| `history-key` | 按阶段迁移 | 阶段 M2 | ADR-2 旧凭据/设备迁移与重配对流程 |
| `p2p/rendezvous` | 明确废弃 | — | 由 RTC 门、ingress/Cloudflare 与 /pair/claim 替代，旧中转/会合入口不保留 |
| `pair` | 已迁移 | /api/mobile/v1/pair/claim | proto=1 密封配对负载 |
| `paired-devices` | 已迁移 | /api/mobile/v1/devices | 列表/PATCH/DELETE，撤销即时断开 SSE |
| `paired-devices/revoke` | 已迁移 | /api/mobile/v1/devices | 列表/PATCH/DELETE，撤销即时断开 SSE |
| `remote-computers/pair` | 明确废弃 | — | 由 RTC 门、ingress/Cloudflare 与 /pair/claim 替代，旧中转/会合入口不保留 |
| `remote-computers/tunnel` | 明确废弃 | — | 由 RTC 门、ingress/Cloudflare 与 /pair/claim 替代，旧中转/会合入口不保留 |
| `sync/ack` | 按阶段迁移 | 阶段 M2 | ADR-2 旧凭据/设备迁移与重配对流程 |
| `sync/tickets` | 按阶段迁移 | 阶段 M2 | ADR-2 旧凭据/设备迁移与重配对流程 |
| `tunnel` | 明确废弃 | — | 由 RTC 门、ingress/Cloudflare 与 /pair/claim 替代，旧中转/会合入口不保留 |

### 会话

| 旧路径（`/api/mobile/v1/` 之后） | 归属 | 目标 / 阶段 | 说明 |
|---|---|---|---|
| `session` | 已迁移 | /api/mobile/v1/sessions/{id} |  |
| `session-log` | 按阶段迁移 | 阶段 M3 | 过程视图/交付物读模型按目标面板协议补齐 |
| `session-references` | 已迁移 | /api/mobile/v1/session-references |  |
| `session/answer-sources` | 按阶段迁移 | 阶段 M3 | 过程视图/交付物读模型按目标面板协议补齐 |
| `session/archive` | 已迁移 | /api/mobile/v1/sessions/{id}/archive |  |
| `session/artifacts` | 按阶段迁移 | 阶段 M3 | 过程视图/交付物读模型按目标面板协议补齐 |
| `session/attachment` | 已迁移 | /api/mobile/v1/sessions/{id}/attachment |  |
| `session/changes` | 按阶段迁移 | 阶段 M3 | 过程视图/交付物读模型按目标面板协议补齐 |
| `session/delivery` | 按阶段迁移 | 阶段 M3 | 过程视图/交付物读模型按目标面板协议补齐 |
| `session/file` | 按阶段迁移 | 阶段 M3 | 过程视图/交付物读模型按目标面板协议补齐 |
| `session/fork` | 按阶段迁移 | 阶段 M3/M5 | 会话辅助写动作按目标协议补齐 |
| `session/goal` | 已迁移 | /api/mobile/v1/session/goal |  |
| `session/head` | 按阶段迁移 | 阶段 M3 | 过程视图/交付物读模型按目标面板协议补齐 |
| `session/local-image` | 按阶段迁移 | 阶段 M3 | 过程视图/交付物读模型按目标面板协议补齐 |
| `session/messages` | 已迁移 | /api/mobile/v1/sessions/{id}/messages |  |
| `session/model-option` | 按阶段迁移 | 阶段 M3/M5 | 会话辅助写动作按目标协议补齐 |
| `session/models` | 已迁移 | /api/mobile/v1/sessions/{id}/models |  |
| `session/new` | 已迁移 | POST /api/mobile/v1/sessions |  |
| `session/queue/update` | 按阶段迁移 | 阶段 M3/M5 | 会话辅助写动作按目标协议补齐 |
| `session/read` | 按阶段迁移 | 阶段 M3 | 过程视图/交付物读模型按目标面板协议补齐 |
| `session/rename` | 已迁移 | /api/mobile/v1/sessions/{id}/rename |  |
| `session/run-timeline` | 按阶段迁移 | 阶段 M3 | 过程视图/交付物读模型按目标面板协议补齐 |
| `session/search` | 已迁移 | /api/mobile/v1/sessions/search |  |
| `session/select-model` | 已迁移 | /api/mobile/v1/sessions/{id}/model |  |
| `session/send` | 已迁移 | /api/mobile/v1/sessions/{id}/prompt |  |
| `session/side-question` | 按阶段迁移 | 阶段 M3/M5 | 会话辅助写动作按目标协议补齐 |
| `session/stats` | 已迁移 | /api/mobile/v1/sessions/{id}/stats |  |
| `session/step` | 按阶段迁移 | 阶段 M3 | 过程视图/交付物读模型按目标面板协议补齐 |
| `session/stop` | 已迁移 | /api/mobile/v1/sessions/{id}/stop | 取消同路径 /cancel |
| `session/stop-summary` | 按阶段迁移 | 阶段 M3 | 过程视图/交付物读模型按目标面板协议补齐 |
| `session/stream` | 已迁移 | /api/mobile/v1/sessions/{id}/stream |  |
| `session/team-mode` | 按阶段迁移 | 阶段 M3/M5 | 会话辅助写动作按目标协议补齐 |
| `session/turn-outline` | 按阶段迁移 | 阶段 M3 | 过程视图/交付物读模型按目标面板协议补齐 |
| `session/turn-steps` | 按阶段迁移 | 阶段 M3 | 过程视图/交付物读模型按目标面板协议补齐 |
| `session/write-body` | 按阶段迁移 | 阶段 M3 | 过程视图/交付物读模型按目标面板协议补齐 |
| `sessions` | 已迁移 | /api/mobile/v1/sessions | 列表/新建及生命周期统一到 /sessions 前缀 |

### 交互

| 旧路径（`/api/mobile/v1/` 之后） | 归属 | 目标 / 阶段 | 说明 |
|---|---|---|---|
| `action-card/act` | 按阶段迁移 | 阶段 M5 | 官方操作卡应答并入统一交互 broker |
| `approval/respond` | 已迁移 | /api/mobile/v1/approvals/{rpcId} |  |
| `question/respond` | 已迁移 | /api/mobile/v1/questions/{rpcId} |  |

### 命令/引用

| 旧路径（`/api/mobile/v1/` 之后） | 归属 | 目标 / 阶段 | 说明 |
|---|---|---|---|
| `commands` | 已迁移 | /api/mobile/v1/commands |  |
| `file-references` | 已迁移 | /api/mobile/v1/file-references |  |

### 定时任务

| 旧路径（`/api/mobile/v1/` 之后） | 归属 | 目标 / 阶段 | 说明 |
|---|---|---|---|
| `schedule/catalog` | 已迁移 | /api/mobile/v1/schedule/catalog |  |
| `schedule/create` | 已迁移 | /api/mobile/v1/schedule/create |  |
| `schedule/delete` | 已迁移 | /api/mobile/v1/schedule/delete |  |
| `schedule/history` | 已迁移 | /api/mobile/v1/schedule/history |  |
| `schedule/list` | 已迁移 | /api/mobile/v1/schedule/list |  |
| `schedule/pause` | 已迁移 | /api/mobile/v1/schedule/pause |  |
| `schedule/resume` | 已迁移 | /api/mobile/v1/schedule/resume |  |
| `schedule/run` | 已迁移 | /api/mobile/v1/schedule/run |  |
| `schedule/update` | 已迁移 | /api/mobile/v1/schedule/update |  |
| `schedule/view` | 已迁移 | /api/mobile/v1/schedule/view |  |

### 工作区/文件

| 旧路径（`/api/mobile/v1/` 之后） | 归属 | 目标 / 阶段 | 说明 |
|---|---|---|---|
| `directory/create` | 按阶段迁移 | 阶段 M3 | 工作区内新建目录写操作 |
| `directory/list` | 已迁移 | /api/mobile/v1/workspaces/{id}/tree | 工作区列表+签名 targetKey 目录浏览 |
| `directory/listing` | 已迁移 | /api/mobile/v1/workspaces/{id}/tree | 工作区列表+签名 targetKey 目录浏览 |
| `directory/roots` | 已迁移 | /api/mobile/v1/workspaces/{id}/tree | 工作区列表+签名 targetKey 目录浏览 |
| `file/create` | 按阶段迁移 | 阶段 M3 | 工作区文件写操作 |
| `file/delete` | 按阶段迁移 | 阶段 M3 | 工作区文件写操作 |
| `file/read` | 已迁移 | /api/mobile/v1/workspaces/{id}/tree + /preview |  |
| `file/rename` | 按阶段迁移 | 阶段 M3 | 工作区文件写操作 |
| `file/stat` | 已迁移 | /api/mobile/v1/workspaces/{id}/tree + /preview |  |
| `preview` | 已迁移 | /api/mobile/v1/workspaces/{id}/preview |  |
| `upload/abort` | 已迁移 | /api/mobile/v1/files/chunks + /complete | 256 KiB 分块/整文件 SHA-256 新协议，旧四段上传协议退役 |
| `upload/begin` | 已迁移 | /api/mobile/v1/files/chunks + /complete | 256 KiB 分块/整文件 SHA-256 新协议，旧四段上传协议退役 |
| `upload/chunk` | 已迁移 | /api/mobile/v1/files/chunks + /complete | 256 KiB 分块/整文件 SHA-256 新协议，旧四段上传协议退役 |
| `upload/finish` | 已迁移 | /api/mobile/v1/files/chunks + /complete | 256 KiB 分块/整文件 SHA-256 新协议，旧四段上传协议退役 |
| `workspace/archive-session` | 已迁移 | /api/mobile/v1/sessions/{id}/archive |  |
| `workspace/clear-archived` | 按阶段迁移 | 阶段 M3 | 工作区变更写操作按目标协议补齐（当前仅列表/树/预览/Git/attach） |
| `workspace/create` | 按阶段迁移 | 阶段 M3 | 工作区变更写操作按目标协议补齐（当前仅列表/树/预览/Git/attach） |
| `workspace/delete` | 按阶段迁移 | 阶段 M3 | 工作区变更写操作按目标协议补齐（当前仅列表/树/预览/Git/attach） |
| `workspace/move` | 按阶段迁移 | 阶段 M3 | 工作区变更写操作按目标协议补齐（当前仅列表/树/预览/Git/attach） |
| `workspace/move-session` | 按阶段迁移 | 阶段 M3 | 工作区变更写操作按目标协议补齐（当前仅列表/树/预览/Git/attach） |
| `workspace/pin-session` | 已迁移 | /api/mobile/v1/sessions/{id}/pin |  |
| `workspace/rename` | 按阶段迁移 | 阶段 M3 | 工作区变更写操作按目标协议补齐（当前仅列表/树/预览/Git/attach） |
| `workspace/unarchive-session` | 已迁移 | /api/mobile/v1/sessions/{id}/archive |  |
| `workspace/unpin-session` | 已迁移 | /api/mobile/v1/sessions/{id}/pin |  |
| `workspaces` | 已迁移 | /api/mobile/v1/workspaces |  |

### 插件

| 旧路径（`/api/mobile/v1/` 之后） | 归属 | 目标 / 阶段 | 说明 |
|---|---|---|---|
| `plugin/catalog` | 按阶段迁移 | 阶段 M5 | 插件市场/自更新/目录管理面按阶段迁移 |
| `plugin/market` | 按阶段迁移 | 阶段 M5 | 插件市场/自更新/目录管理面按阶段迁移 |
| `plugin/market/cancel` | 按阶段迁移 | 阶段 M5 | 插件市场/自更新/目录管理面按阶段迁移 |
| `plugin/market/detail` | 按阶段迁移 | 阶段 M5 | 插件市场/自更新/目录管理面按阶段迁移 |
| `plugin/market/enabled` | 按阶段迁移 | 阶段 M5 | 插件市场/自更新/目录管理面按阶段迁移 |
| `plugin/market/inspect` | 按阶段迁移 | 阶段 M5 | 插件市场/自更新/目录管理面按阶段迁移 |
| `plugin/market/install` | 按阶段迁移 | 阶段 M5 | 插件市场/自更新/目录管理面按阶段迁移 |
| `plugin/market/progress` | 按阶段迁移 | 阶段 M5 | 插件市场/自更新/目录管理面按阶段迁移 |
| `plugin/market/registries` | 按阶段迁移 | 阶段 M5 | 插件市场/自更新/目录管理面按阶段迁移 |
| `plugin/market/remove` | 按阶段迁移 | 阶段 M5 | 插件市场/自更新/目录管理面按阶段迁移 |
| `plugin/market/update` | 按阶段迁移 | 阶段 M5 | 插件市场/自更新/目录管理面按阶段迁移 |
| `plugin/market/versions` | 按阶段迁移 | 阶段 M5 | 插件市场/自更新/目录管理面按阶段迁移 |
| `plugin/self` | 按阶段迁移 | 阶段 M5 | 插件市场/自更新/目录管理面按阶段迁移 |
| `plugin/self/auto` | 按阶段迁移 | 阶段 M5 | 插件市场/自更新/目录管理面按阶段迁移 |
| `plugin/update/apply` | 按阶段迁移 | 阶段 M5 | 插件市场/自更新/目录管理面按阶段迁移 |
| `plugin/update/check` | 按阶段迁移 | 阶段 M5 | 插件市场/自更新/目录管理面按阶段迁移 |
| `plugin/update/defer` | 按阶段迁移 | 阶段 M5 | 插件市场/自更新/目录管理面按阶段迁移 |
| `plugin/update/status` | 按阶段迁移 | 阶段 M5 | 插件市场/自更新/目录管理面按阶段迁移 |
| `plugins` | 已迁移 | /api/mobile/v1/plugins + /plugins/{id}/enabled |  |

### Git

| 旧路径（`/api/mobile/v1/` 之后） | 归属 | 目标 / 阶段 | 说明 |
|---|---|---|---|
| `git/branches` | 按阶段迁移 | 阶段 M3/M5 | Git 写操作、PR/Forge、worktree 按阶段迁移 |
| `git/checkout` | 按阶段迁移 | 阶段 M3/M5 | Git 写操作、PR/Forge、worktree 按阶段迁移 |
| `git/commit` | 按阶段迁移 | 阶段 M3/M5 | Git 写操作、PR/Forge、worktree 按阶段迁移 |
| `git/commit-message` | 按阶段迁移 | 阶段 M3/M5 | Git 写操作、PR/Forge、worktree 按阶段迁移 |
| `git/diff` | 已迁移 | /api/mobile/v1/workspaces/{id}/git/diff |  |
| `git/forge/capabilities` | 按阶段迁移 | 阶段 M3/M5 | Git 写操作、PR/Forge、worktree 按阶段迁移 |
| `git/forge/checks` | 按阶段迁移 | 阶段 M3/M5 | Git 写操作、PR/Forge、worktree 按阶段迁移 |
| `git/forge/commits` | 按阶段迁移 | 阶段 M3/M5 | Git 写操作、PR/Forge、worktree 按阶段迁移 |
| `git/forge/diff` | 按阶段迁移 | 阶段 M3/M5 | Git 写操作、PR/Forge、worktree 按阶段迁移 |
| `git/forge/dismiss` | 按阶段迁移 | 阶段 M3/M5 | Git 写操作、PR/Forge、worktree 按阶段迁移 |
| `git/forge/merge` | 按阶段迁移 | 阶段 M3/M5 | Git 写操作、PR/Forge、worktree 按阶段迁移 |
| `git/forge/ready` | 按阶段迁移 | 阶段 M3/M5 | Git 写操作、PR/Forge、worktree 按阶段迁移 |
| `git/forge/request-reviews` | 按阶段迁移 | 阶段 M3/M5 | Git 写操作、PR/Forge、worktree 按阶段迁移 |
| `git/forge/rerun-checks` | 按阶段迁移 | 阶段 M3/M5 | Git 写操作、PR/Forge、worktree 按阶段迁移 |
| `git/forge/review` | 按阶段迁移 | 阶段 M3/M5 | Git 写操作、PR/Forge、worktree 按阶段迁移 |
| `git/forge/review-write` | 按阶段迁移 | 阶段 M3/M5 | Git 写操作、PR/Forge、worktree 按阶段迁移 |
| `git/forge/reviewers` | 按阶段迁移 | 阶段 M3/M5 | Git 写操作、PR/Forge、worktree 按阶段迁移 |
| `git/forge/state` | 按阶段迁移 | 阶段 M3/M5 | Git 写操作、PR/Forge、worktree 按阶段迁移 |
| `git/forge/submit-review` | 按阶段迁移 | 阶段 M3/M5 | Git 写操作、PR/Forge、worktree 按阶段迁移 |
| `git/forge/track` | 按阶段迁移 | 阶段 M3/M5 | Git 写操作、PR/Forge、worktree 按阶段迁移 |
| `git/forge/update-branch` | 按阶段迁移 | 阶段 M3/M5 | Git 写操作、PR/Forge、worktree 按阶段迁移 |
| `git/forge/viewed` | 按阶段迁移 | 阶段 M3/M5 | Git 写操作、PR/Forge、worktree 按阶段迁移 |
| `git/log` | 已迁移 | /api/mobile/v1/workspaces/{id}/git/log |  |
| `git/overview` | 已迁移 | /api/mobile/v1/workspaces/{id}/git | 只读汇总 |
| `git/pr/checks` | 按阶段迁移 | 阶段 M3/M5 | Git 写操作、PR/Forge、worktree 按阶段迁移 |
| `git/pr/comments` | 按阶段迁移 | 阶段 M3/M5 | Git 写操作、PR/Forge、worktree 按阶段迁移 |
| `git/pr/merge` | 按阶段迁移 | 阶段 M3/M5 | Git 写操作、PR/Forge、worktree 按阶段迁移 |
| `git/pr/ready` | 按阶段迁移 | 阶段 M3/M5 | Git 写操作、PR/Forge、worktree 按阶段迁移 |
| `git/prs` | 按阶段迁移 | 阶段 M3/M5 | Git 写操作、PR/Forge、worktree 按阶段迁移 |
| `git/push` | 按阶段迁移 | 阶段 M3/M5 | Git 写操作、PR/Forge、worktree 按阶段迁移 |
| `git/repo` | 已迁移 | /api/mobile/v1/workspaces/{id}/git | 只读汇总 |
| `git/show` | 按阶段迁移 | 阶段 M3/M5 | Git 写操作、PR/Forge、worktree 按阶段迁移 |
| `git/stage` | 按阶段迁移 | 阶段 M3/M5 | Git 写操作、PR/Forge、worktree 按阶段迁移 |
| `git/status` | 已迁移 | /api/mobile/v1/workspaces/{id}/git | 只读汇总 |
| `git/unstage` | 按阶段迁移 | 阶段 M3/M5 | Git 写操作、PR/Forge、worktree 按阶段迁移 |
| `git/worktree/cancel` | 按阶段迁移 | 阶段 M3/M5 | Git 写操作、PR/Forge、worktree 按阶段迁移 |
| `git/worktree/cleanup` | 按阶段迁移 | 阶段 M3/M5 | Git 写操作、PR/Forge、worktree 按阶段迁移 |
| `git/worktree/continue` | 按阶段迁移 | 阶段 M3/M5 | Git 写操作、PR/Forge、worktree 按阶段迁移 |
| `git/worktree/request` | 按阶段迁移 | 阶段 M3/M5 | Git 写操作、PR/Forge、worktree 按阶段迁移 |
| `git/worktree/restore` | 按阶段迁移 | 阶段 M3/M5 | Git 写操作、PR/Forge、worktree 按阶段迁移 |
| `git/worktree/retry` | 按阶段迁移 | 阶段 M3/M5 | Git 写操作、PR/Forge、worktree 按阶段迁移 |
| `git/worktree/state` | 按阶段迁移 | 阶段 M3/M5 | Git 写操作、PR/Forge、worktree 按阶段迁移 |
| `git/worktree/stop` | 按阶段迁移 | 阶段 M3/M5 | Git 写操作、PR/Forge、worktree 按阶段迁移 |

### 统计

| 旧路径（`/api/mobile/v1/` 之后） | 归属 | 目标 / 阶段 | 说明 |
|---|---|---|---|
| `stats/overview` | 按阶段迁移 | 阶段 M3 | 全局统计概览；会话级统计已迁移 |

### 预设/模型目录

| 旧路径（`/api/mobile/v1/` 之后） | 归属 | 目标 / 阶段 | 说明 |
|---|---|---|---|
| `agent-presets` | 按阶段迁移 | 阶段 M5 | 预设名单/默认选择按目标协议补齐 |
| `agent-presets/copy` | 已迁移 | /api/mobile/v1/privileged/presets/copy |  |
| `agent-presets/default` | 按阶段迁移 | 阶段 M5 | 预设名单/默认选择按目标协议补齐 |
| `agent-presets/read` | 已迁移 | /api/mobile/v1/privileged/presets/read |  |
| `agent-presets/remove` | 已迁移 | /api/mobile/v1/privileged/presets/remove |  |
| `deepseek-account` | 明确废弃 | — | 统一契约不复活 llm.balance/账号余额直连接口 |
| `host-settings` | 已迁移 | /api/mobile/v1/privileged/settings/read |  |
| `host-settings/mutate` | 已迁移 | /api/mobile/v1/privileged/settings/write | 受保护档，需六步/确认/requestId/审计 |
| `llm/models` | 已迁移 | /api/mobile/v1/sessions/{id}/models + /privileged/models/discover |  |
| `llm/providers` | 已迁移 | /api/mobile/v1/privileged/providers | 经特权 BFF 适配只读 provider 列表 |
| `model-meta` | 按阶段迁移 | 阶段 M5 | 模型元数据写入按目标协议补齐 |
| `model-meta/apply` | 按阶段迁移 | 阶段 M5 | 模型元数据写入按目标协议补齐 |

### 技能

| 旧路径（`/api/mobile/v1/` 之后） | 归属 | 目标 / 阶段 | 说明 |
|---|---|---|---|
| `skill/content` | 按阶段迁移 | 阶段 M5 | 技能写侧/list/content/trash 按目标协议补齐 |
| `skill/create` | 按阶段迁移 | 阶段 M5 | 技能写侧/list/content/trash 按目标协议补齐 |
| `skill/delete` | 按阶段迁移 | 阶段 M5 | 技能写侧/list/content/trash 按目标协议补齐 |
| `skill/list` | 按阶段迁移 | 阶段 M5 | 技能写侧/list/content/trash 按目标协议补齐 |
| `skill/save` | 按阶段迁移 | 阶段 M5 | 技能写侧/list/content/trash 按目标协议补齐 |
| `skill/trash` | 按阶段迁移 | 阶段 M5 | 技能写侧/list/content/trash 按目标协议补齐 |
| `skill/trash/restore` | 按阶段迁移 | 阶段 M5 | 技能写侧/list/content/trash 按目标协议补齐 |
| `skills` | 已迁移 | /api/mobile/v1/skills |  |

### 线路/外部通道

| 旧路径（`/api/mobile/v1/` 之后） | 归属 | 目标 / 阶段 | 说明 |
|---|---|---|---|
| `channels` | 按阶段迁移 | 阶段 M2/M5 | 模型服务商配置经全权 BFF/管理面收敛 |
| `channels/delete` | 按阶段迁移 | 阶段 M2/M5 | 模型服务商配置经全权 BFF/管理面收敛 |
| `channels/discover` | 按阶段迁移 | 阶段 M2/M5 | 模型服务商配置经全权 BFF/管理面收敛 |
| `channels/save` | 按阶段迁移 | 阶段 M2/M5 | 模型服务商配置经全权 BFF/管理面收敛 |
| `relay/check-port` | 按阶段迁移 | 阶段 M5 | 旧中继控制面冻结，线路配置/诊断由 provider 面板与 capabilities 承载 |
| `relay/config` | 按阶段迁移 | 阶段 M5 | 旧中继控制面冻结，线路配置/诊断由 provider 面板与 capabilities 承载 |
| `relay/config/save` | 按阶段迁移 | 阶段 M5 | 旧中继控制面冻结，线路配置/诊断由 provider 面板与 capabilities 承载 |
| `relay/diagnostics` | 按阶段迁移 | 阶段 M5 | 旧中继控制面冻结，线路配置/诊断由 provider 面板与 capabilities 承载 |
| `relay/enabled` | 按阶段迁移 | 阶段 M5 | 旧中继控制面冻结，线路配置/诊断由 provider 面板与 capabilities 承载 |
| `relay/pairing-code` | 按阶段迁移 | 阶段 M5 | 旧中继控制面冻结，线路配置/诊断由 provider 面板与 capabilities 承载 |
| `relay/probe` | 按阶段迁移 | 阶段 M5 | 旧中继控制面冻结，线路配置/诊断由 provider 面板与 capabilities 承载 |
| `relay/reconnect` | 按阶段迁移 | 阶段 M5 | 旧中继控制面冻结，线路配置/诊断由 provider 面板与 capabilities 承载 |
| `relay/restart-sidecar` | 按阶段迁移 | 阶段 M5 | 旧中继控制面冻结，线路配置/诊断由 provider 面板与 capabilities 承载 |
| `relay/revoke-all` | 按阶段迁移 | 阶段 M5 | 旧中继控制面冻结，线路配置/诊断由 provider 面板与 capabilities 承载 |

### 运行时面板/扩展

| 旧路径（`/api/mobile/v1/` 之后） | 归属 | 目标 / 阶段 | 说明 |
|---|---|---|---|
| `device-profile` | 按阶段迁移 | 阶段 M5 | 设备画像/学习开关不进入首版契约，旧模块冻结待设置面评估 |
| `device-profile/refresh` | 按阶段迁移 | 阶段 M5 | 设备画像/学习开关不进入首版契约，旧模块冻结待设置面评估 |
| `device-profile/study` | 按阶段迁移 | 阶段 M5 | 设备画像/学习开关不进入首版契约，旧模块冻结待设置面评估 |
| `extension/action` | 按阶段迁移 | 阶段 M5 | 扩展卡/市场/开发入口按阶段迁移 |
| `extension/card-state` | 按阶段迁移 | 阶段 M5 | 扩展卡/市场/开发入口按阶段迁移 |
| `extension/cards` | 按阶段迁移 | 阶段 M5 | 扩展卡/市场/开发入口按阶段迁移 |
| `extension/catalog` | 按阶段迁移 | 阶段 M5 | 扩展卡/市场/开发入口按阶段迁移 |
| `extension/catalog/archive` | 按阶段迁移 | 阶段 M5 | 扩展卡/市场/开发入口按阶段迁移 |
| `extension/catalog/file` | 按阶段迁移 | 阶段 M5 | 扩展卡/市场/开发入口按阶段迁移 |
| `extension/data` | 按阶段迁移 | 阶段 M5 | 扩展卡/市场/开发入口按阶段迁移 |
| `extension/dev/archive` | 按阶段迁移 | 阶段 M5 | 扩展卡/市场/开发入口按阶段迁移 |
| `extension/dev/file` | 按阶段迁移 | 阶段 M5 | 扩展卡/市场/开发入口按阶段迁移 |
| `extension/dev/packages` | 按阶段迁移 | 阶段 M5 | 扩展卡/市场/开发入口按阶段迁移 |
| `host-web` | 按阶段迁移 | 阶段 M5 | 宿主机 Web 面板入口按目标协议补齐 |
| `inbox/auto` | 按阶段迁移 | 阶段 M3 | 收件箱/通知面按阶段迁移 |
| `inbox/clear` | 按阶段迁移 | 阶段 M3 | 收件箱/通知面按阶段迁移 |
| `inbox/status` | 按阶段迁移 | 阶段 M3 | 收件箱/通知面按阶段迁移 |
| `jobs/cancel` | 按阶段迁移 | 阶段 M3 | 后台任务取消按目标协议补齐 |
| `jobs/start` | 明确废弃 | — | 旧 jobs/start 恒 501，不暴露任意命令启动面 |
| `learning-switches` | 按阶段迁移 | 阶段 M5 | 设备画像/学习开关不进入首版契约，旧模块冻结待设置面评估 |
| `monitor` | 按阶段迁移 | 阶段 M5 | 运行态监控并入目标诊断面 |
| `narration` | 按阶段迁移 | 阶段 M5 | 过程播报开关并入目标设置面 |
| `project/writes` | 按阶段迁移 | 阶段 M3 | 工作区写入暂停并入文件写操作阶段 |
| `subagents` | 按阶段迁移 | 阶段 M3 | 子代理控制面按目标协议补齐 |
| `subagents/interrupt` | 按阶段迁移 | 阶段 M3 | 子代理控制面按目标协议补齐 |
| `subagents/prompt` | 按阶段迁移 | 阶段 M3 | 子代理控制面按目标协议补齐 |
| `voice/capabilities` | 按阶段迁移 | 阶段 M5 | 语音输入网关保留旧模块，统一 v1 路由按阶段接入 |
| `voice/lexicon/learn` | 按阶段迁移 | 阶段 M5 | 语音输入网关保留旧模块，统一 v1 路由按阶段接入 |
| `voice/note` | 按阶段迁移 | 阶段 M5 | 语音输入网关保留旧模块，统一 v1 路由按阶段接入 |
| `voice/speak` | 按阶段迁移 | 阶段 M5 | 语音输入网关保留旧模块，统一 v1 路由按阶段接入 |
| `voice/speak-capabilities` | 按阶段迁移 | 阶段 M5 | 语音输入网关保留旧模块，统一 v1 路由按阶段接入 |
| `voice/stream` | 按阶段迁移 | 阶段 M5 | 语音输入网关保留旧模块，统一 v1 路由按阶段接入 |
| `voice/transcribe` | 按阶段迁移 | 阶段 M5 | 语音输入网关保留旧模块，统一 v1 路由按阶段接入 |

## 4. 验证

- `npm run test:v1` 覆盖统一 v1 端点、能力门禁、激活窗口、官方 `/api/`、双 WS 下行、四门 adopt、RTC/ingress 全链；
- 运行时不可达：统一 v1 挂载后对旧专属路径发请求返回 404（`test/mobile-v1/legacy-migration.test.js`）；
- 旧模块 `lib/routes/mobile-api.js` 与旧夹具仅保留作上游参考/直接单测对象，不属于默认装配路径。
