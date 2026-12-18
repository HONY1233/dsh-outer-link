# DeepSeek Harness 移动网关（dsh-mobile-gateway）

DeepSeek Harness Host 内的桌面插件与移动网关：对原生 Android 客户端提供版本化的 REST + SSE 契约。显示名为“DeepSeek Harness 移动网关”；包名、Cordis 模块名、存储路径与协议标识保持 `dsh-mobile-gateway` / `dsh` 不变（见根目录命名约定）。

**状态：P0 宿主侧完成，会话核心 P1 已补，桌面配对/设备管理面板已补，0.4.0 会话模式与插件分组、0.5.0 连接稳定性与工程硬化、0.5.5 统一脱敏审计与作用域口径复核已补。** 已实现配对、设备凭据、设备管理与撤销；会话列表/详情/分页、SSE 实时流、prompt、cancel、改名、正文检索、模型目录与选择、会话模式清单与空白会话模式切换；插件分组清单与插件包开关；工作区列表与只读文件浏览；图片/文件附件；审批/提问卡片；消息页的消息/上下文/工具节点并集与实时 `tool/call` / `tool/result` / `context`；只读 Git 状态/差异/日志、会话统计与持久终端。桌面设置页提供“移动网关”面板：生成一次性配对二维码、复制配对串、查看宿主线路与设备列表、改名/调作用域/撤销。`capabilities.features` 只列出已完成的能力。

0.5.0 增量：`GET /connection` 已认证探针与 `POST /connection/rehandshake` 重新握手；`capabilities.features` 新增 `pluginGroups` / `connectionSummary` / `sessionRepair` / `rehandshake`（RTC 开启时含 `p2p`），未启用时返回 `409 capability-disabled`；`baseline` 带可选 `generation`；`GET /plugins` 返回 `revision`，开关支持 `expectedRevision`（冲突 `409 stale-revision`）并写本地脱敏审计 `$DSH_HOME/storages/dsh-mobile-gateway/audit.jsonl`；创建会话/切换模式/插件开关支持 `Idempotency-Key` 5 分钟去重。

0.5.5 增量：配对签发/领取、设备改名/作用域/撤销、终端打开/输入/关闭与插件/插件包开关统一写入同一脱敏审计文件（0600、5 MiB 轮转）：仅 `deviceId`、`action`、`targetId`、`result`，开关类附加 `enabled`，不记录设备名、终端输入、token 或设备密钥。作用域沿用 `viewer < operator < admin`，按 `PROTOCOL.md` §4.1 复核；审批作答仍仅 `allowed-once` / `rejected`，`always` 需宿主先声明能力。

## 作为 DeepSeek Harness 桌面插件安装

本目录同时是一个可被宿主插件管理器识别的桌面插件 bundle：

- `package.json` 的 `dsh.bundle.patch` 指向 [`cordis.patch.yml`](cordis.patch.yml)，在 profile 里选中本包后自动挂载 `id: mobile-gateway` / `name: dsh-mobile-gateway`。
- `locale/zh.json`、`locale/en.json` 提供标题“DeepSeek Harness 移动网关”与描述；`icon.png` 是插件图标（宿主会转成 `data:image/png;base64,...` 展示）。
- 桌面端：在“设置 → 插件”安装/启用本包；本地开发也可把本目录以 `link:` 加入目标 profile 的 `dependencies`，并把 `dsh-mobile-gateway` 加进该 profile `package.json` 的 `dsh.profile.bundles`，然后重启宿主。
- 配置仍写在 profile 的 `cordis.patch.yml`，按 `id: mobile-gateway` 覆盖（例如 `instanceId`/`instanceName`）；不要再额外 `insert` 同一个 id，避免重复挂载。
- 与上游 `dsh-mobile-plugin`、`dsh-outer-link` 互斥：同一 profile 只启用一个移动插件。
- 插件页中网关自身固定置顶，带 `readOnly: true` 与 `protected: true`；手机端因此禁用开关，服务端仍对关闭请求返回 409 `plugin-protected`。
- 桌面客户端入口：`package.json` 的 `exports["./client"]` 指向 [`client/client.js`](client/client.js)，`dsh.client` 声明 `platform: "web"`、`immediately: true`，并注入 `@deepseek-ai/dsh-client-locale` 与 `@deepseek-ai/dsh-client-ui-renderer`；重启宿主后，在“设置 → 移动网关”打开配对/设备管理面板。该文件是无构建的普通 JS，由宿主的 client module 系统直接提供。

## 桌面配对/设备管理面板

设置页的“移动网关”面板读取下面这组本地控制面路由（与手机统一 v1 契约分开挂载，**不在 `/api/mobile/v1` 下**）：

| 方法 | 路径 | 说明 |
|---|---|---|
| GET/HEAD | `/api/mobile-gateway/panel/status` | 宿主身份、服务版本、宿主线路、聚合配对地址、通道开关；不返回任何 token/凭据 |
| POST | `/api/mobile-gateway/panel/pairing` | 签发一次性配对票据，返回 `uri`、`qrSvg`、`expiresAt`、`ttlMs`、`urls`；票据只出现在 `dshpair://` URI 内 |
| GET/HEAD | `/api/mobile-gateway/panel/devices` | 已配对设备列表（无密钥/凭据哈希） |
| PATCH | `/api/mobile-gateway/panel/devices/{id}` | 改名（1–64 字符）或调整作用域（`viewer`/`operator`/`admin`），JSON 请求体 |
| DELETE | `/api/mobile-gateway/panel/devices/{id}` | 撤销设备：凭据立即失效并断开该设备的 SSE |

- 所有 `/api/mobile-gateway/panel/*` 路由注册为 `auth: 'anonymous'`（桌面浏览器会话与桌面壳不共享手机设备凭据），但 handler 内部强制只允许本地来源：peer 必须是回环或私有/链路本地/CGNAT/ULA 地址，`Host` 必须是 `localhost` 或本地地址字面量，拒绝 `Forwarded`/`Via`/`X-Forwarded-*`/`X-DSH-Via`/`X-DSH-Instance`、代理 cookie（`dsh_pair`/`dsh_lan`）与 `Sec-Fetch-Site: cross-site`，`Origin` 若存在必须与 `Host` 同源；否则 403。POST/PATCH 还必须 `Content-Type: application/json`。
- 移动入口/隧道只放行 `{basePath}/*` 与 `/rtc/ws`，所以面板路由不会经手机入口或 Cloudflare 暴露；即使经本机反代进入也会被转发头/代理 cookie 检查拒绝。
- 配对地址按顺序聚合：`hostLines()` 的运行时稳定线路（跳过 `stable === false` 与 `*.trycloudflare.com`；quick 隧道每次重启变化，不进二维码）→ 启用时的 `ingress.host:ingress.port`（`0.0.0.0`/`::` 枚举非回环 IPv4）→ 未产生地址时回退到 `webServer.host:port`（默认 `127.0.0.1:3090`，供 `adb reverse` 开发用）。
- 二维码由依赖 `qrcode` 在宿主本地生成 SVG，不请求外部服务；面板 UI 用 `<img src="data:image/svg+xml,...">` 展示，避免 `innerHTML`。
- 开发验证：`tools/dev.sh restart` 后执行 `curl -s http://127.0.0.1:3090/api/mobile-gateway/panel/status`；改插件客户端 JS 后需要重启宿主让 client module 重新取 bundle。
- 本地 CLI（P-02 阶段 1）：`node tools/panel.mjs status|pair|devices|rename <id> --name …|scope <id> --scope …|revoke <id> [--base http://127.0.0.1:3090] [--json]`；仅调用以上面板路由，不发送设备凭据、不返回设备密钥，配对串仅由 `pair` 一次性输出。

## 契约

- `../contract/PROTOCOL.md` — 信封、签名、AAD、SSE、错误、版本演进（规范性）
- `../contract/openapi.yaml` — 逻辑 JSON 端点与 schema
- `../contract/events.schema.json` — SSE 事件联合类型
- `../contract/fixtures/` — 黄金样例；`python3 ../contract/validate.py` 校验

## 已注册端点

| 方法 | 路径 | 认证 | 说明 |
|---|---|---|---|
| GET/HEAD | `{basePath}/health` | 匿名 | 探活；隧道与 App 连接页使用 |
| GET/HEAD | `{basePath}/capabilities` | 匿名 | 版本与能力协商 |
| GET | `{basePath}/connection` | 设备（≥ viewer） | 已认证连接探测：校验凭据、时钟与 E2EE；返回 `serverTime`/`scope`/`contract` |
| POST | `{basePath}/pair/claim` | 匿名（一次性票据） | 解封配对请求，签发设备凭据 |
| GET | `{basePath}/devices` | 设备（≥ operator） | 列出已配对设备 |
| PATCH | `{basePath}/devices/{id}` | 设备（自己改名 ≥ operator；改作用域/改他人 ≥ admin） | 改名或调整作用域 |
| DELETE | `{basePath}/devices/{id}` | 设备（自己 ≥ operator；他人 ≥ admin） | 撤销设备，凭据立即失效并断开该设备的 SSE |
| GET | `{basePath}/sessions` | 设备（≥ viewer） | 会话列表（行带 `pinned`/`archived`）；`?archived=true` 只列已归档；标题取自 Host 投影 |
| POST | `{basePath}/sessions` | 设备（= admin） | 新建会话；`workspaceId` / `cwd` 二选一，缺省用 Host 默认目录；可选 `agentPreset` |
| GET | `{basePath}/sessions/search?q=` | 设备（≥ viewer） | 消息正文检索；宿主未开启索引时回 503，不伪造空结果 |
| GET | `{basePath}/agent-presets` | 设备（≥ viewer） | Agent 预设/模式清单；宿主无 `agentPresets` 服务时返回 `unavailable:true`；隐藏内部诊断 |
| GET | `{basePath}/sessions/{id}` | 设备（≥ viewer） | 会话摘要与当前水位；行带 `blank` / `agentPreset` |
| POST | `{basePath}/sessions/{id}/mode` | 设备（= admin） | 在首条消息前切换会话模式（`{agentPreset}`）；已开始 409 `mode-locked`，未知模式 404 `mode-not-found` |
| GET | `{basePath}/sessions/{id}/messages` | 设备（≥ viewer） | 消息分页；`before` / `after` / `limit`；`after` 从尾部向前多页回填并带 `resyncRequired` |
| GET | `{basePath}/sessions/{id}/stream` | 设备（≥ viewer） | SSE：baseline（含 `resumeFrom`）+ 文本增量 + 落定消息 + 回合边界 + 心跳；接受 `?after=` / `Last-Event-ID` |
| POST | `{basePath}/sessions/{id}/rename` | 设备（≥ operator） | 改名；回传宿主导航化后的标题与 `seq` |
| POST | `{basePath}/sessions/{id}/pin` | 设备（≥ operator） | 置顶/取消置顶（`{pinned}`，走宿主 workspaceRegistry） |
| POST | `{basePath}/sessions/{id}/archive` | 设备（≥ operator） | 归档/恢复（`{archived}`；运行中 409 `session-active`，已归档不可置顶 409 `session-archived`） |
| POST | `{basePath}/sessions/{id}/stop` | 设备（≥ operator） | `/cancel` 的别名，额外回 `accepted` |
| GET | `{basePath}/sessions/{id}/models` | 设备（≥ viewer） | 模型目录 + 本会话当前模型；0.2.3 宿主经 `typertGateway` 读取 |
| POST | `{basePath}/sessions/{id}/model` | 设备（≥ operator） | 只改本会话的模型选择 |
| GET | `{basePath}/workspaces` | 设备（≥ viewer） | 宿主注册的工作区；只读 |
| GET | `{basePath}/workspaces/{id}/files?path=` | 设备（≥ viewer） | 工作区内目录列表；越界路径 403 |
| GET | `{basePath}/workspaces/{id}/file?path=&offset=&limit=` | 设备（≥ viewer） | 文本文件的一页；二进制 415 |
| GET | `{basePath}/workspaces/{id}/git` | 设备（≥ viewer） | 只读 Git 摘要：分支/HEAD/上游/领先落后/工作区计数 |
| GET | `{basePath}/workspaces/{id}/git/diff?path=&staged=` | 设备（≥ viewer） | 单个工作区文件的受限 diff；路径必须留在仓内 |
| GET | `{basePath}/workspaces/{id}/git/log?limit=` | 设备（≥ viewer） | 最近提交（新→旧），空仓库返回空列表 |
| GET | `{basePath}/sessions/{id}/stats` | 设备（≥ viewer） | 会话统计、token 用量与上下文压力投影；缺失字段为 null |
| GET | `{basePath}/sessions/{id}/terminals` | 设备（= admin） | 本设备在该会话下仍存活的终端 |
| POST | `{basePath}/sessions/{id}/terminals` | 设备（= admin） | 用宿主用户的 shell 打开一个持久终端（cwd = 会话目录） |
| POST | `{basePath}/sessions/{id}/terminals/{tid}/input` | 设备（= admin） | 写入命令行（≤ 8 KiB，可带换行） |
| GET | `{basePath}/sessions/{id}/terminals/{tid}/output?after=` | 设备（= admin） | 轮询去 ANSI 的输出增量；`next` 用作下一次 `after` |
| DELETE | `{basePath}/sessions/{id}/terminals/{tid}` | 设备（= admin） | 结束宿主 shell 并释放槽位 |
| POST | `{basePath}/sessions/{id}/prompt` | 设备（≥ operator） | 提交文本/内联图片/文件收据；`clientMessageId` 幂等 |
| POST | `{basePath}/sessions/{id}/upload` | 设备（≥ operator） | 暂存一个文件附件，返回一次性 `receiptId` |
| POST | `{basePath}/sessions/{id}/attach-workspace` | 设备（≥ operator） | 暂存一个已注册工作区内的文件，返回一次性 `receiptId` |
| POST | `{basePath}/sessions/{id}/attachment` | 设备（≥ viewer） | 按历史消息里的图片引用读回 base64 |
| GET | `{basePath}/plugins?refresh=1` | 设备（≥ operator） | 电脑端插件清单（只返回展示字段；`items` 兼容平铺，`groups` 按网关/官方/自装分组并带 `bundle{enabled,toggleable,protected}`；网关自身置顶并带 `readOnly`/`protected`；缓存 30 秒，`refresh=1` 绕过） |
| POST | `{basePath}/plugins/{id}/enabled` | 设备（= admin） | 开关单个电脑端插件；受保护/只读/宿主自身条目 409 |
| POST | `{basePath}/plugins/bundles/{groupId}/enabled` | 设备（= admin） | 开关一个插件包（`groupId` 使用 `groups[].id` 不透明 ID）；受保护/只读/核心包 409 |
| GET | `{basePath}/sessions/{id}/plugin-content` | 设备（≥ operator） | 右抽屉六区：交付物/子智能体/共享任务/后台任务/计划待办 + 其他插件数据回退，附增量 `sources` 分组与 `pluginTitle` |
| GET | `{basePath}/sessions/{id}/plugin-content/jobs/{jobId}/output?from=` | 设备（≥ operator） | 后台任务输出增量（`readAt`，≤32 KiB，不推进模型游标） |
| POST | `{basePath}/sessions/{id}/plugin-content/jobs/{jobId}/stop` | 设备（≥ operator） | 停止本会话的后台任务（校验 owner） |
| GET | `{basePath}/sessions/{id}/plugin-content/files?path=` | 设备（≥ operator） | 读取本会话 present 过的交付物（文本/图片/base64，≤25 MB） |
| POST | `{basePath}/sessions/{id}/cancel` | 设备（≥ operator） | 停止当前回合；`cancelled` 表示请求时是否确有运行中的回合 |
| POST | `{basePath}/approvals/{rpcId}` | 设备（≥ operator） | 审批作答；`outcome` 为 `allowed-once` / `rejected`；已结算返回 409 `not-pending` |
| POST | `{basePath}/questions/{rpcId}` | 设备（≥ operator） | 提问作答；`answers` 必须覆盖每个问题一次；已结算返回 409 `not-pending` |

未匹配的方法回 405 + `Allow`；所有响应 `Cache-Control: no-store`。业务错误体见 `../contract/PROTOCOL.md` §4。

`turn/end` 把 Host 的 `reason` 对象规范成契约枚举（`completed` / `cancelled` / `failed` / `interrupted`），
失败时附带截断后的 `error` 文本，客户端据此显示失败原因而不是静默结束。

## 配置

全部可选项都从 profile 的 `cordis.yml` 覆盖，没有隐藏常量：

| 字段 | 默认 | 说明 |
|---|---|---|
| `basePath` | `/api/mobile/v1` | 挂载点，必须 `/` 开头且无尾斜杠 |
| `instanceId` | 首次随机生成 8 位并持久化 | 宿主实例号；未配置时写入 `instance.json` 并跨重启复用，显式配置优先 |
| `instanceName` | 空 | 展示给手机的宿主名；空则不出现 |
| `features` | `sessions, stream, prompt, cancel, approvals, questions, tools, create, rename, search, models, workspaces, files, attachments, stats, git, terminal, plugins, pluginContent, sessionLifecycle, agentPresets` | 实际实现的能力名，必须是契约枚举内的字符串 |
| `limits.messagePage` | 50 | 单页消息上限 |
| `limits.attachmentBytes` | 26214400 | 附件上限 |
| `limits.eventBatch` | 200 | 单批事件上限 |
| `rtc.enabled` | `true` | 是否在 `/rtc/ws` 提供 WebRTC 信令 |
| `rtc.iceServers` | `[]` | 下发给手机的 RTCIceServer 列表；空则只用 host 候选 |
| `rtc.relayOnly` | `false` | 要求手机只使用中继候选（配合外部 TURN） |
| `rtc.upstream` | 空 | 隧道转发目标；空表示本机 `webServer.port` |
| `ingress.enabled` | `false` | 是否启动独立移动入口（LAN/tailnet/Cloudflare 用） |
| `ingress.host` | `127.0.0.1` | 入口绑定地址；对外线路改成 LAN/tailnet 地址 |
| `ingress.port` | `51887` | 入口端口；`cloudflared`/tailnet 指向它 |
| `cloudflare.enabled` | `false` | 是否启动 Cloudflare 隧道并把 URL 作为宿主线路下发 |
| `cloudflare.mode` | `quick` | `quick`（trycloudflare 临时域名）或 `named`（已有命名隧道） |
| `cloudflare.binary` | `cloudflared` | cloudflared 可执行文件路径 |
| `cloudflare.token` | 空 | 命名隧道 token；只在宿主，不下发 |
| `cloudflare.tokenFile` | 空 | 命名隧道 token 文件（支持裸 token 或 `CLOUDFLARE_TUNNEL_TOKEN=...` 行）；与 `token` 二选一，`token` 优先；避免把 token 写进 profile 配置 |
| `cloudflare.edgeIpVersion` | 空 | 可选 `4` / `6`，传给 cloudflared `--edge-ip-version`；跨境网络下可固定 IPv4 规避不稳定 IPv6 边缘 |
| `cloudflare.protocol` | 空 | 可选 `auto` / `quic` / `http2`，传给 cloudflared `--protocol`；QUIC 不稳时可用 `http2` |
| `cloudflare.hostname` | 空 | 命名隧道公网域名（如 `dsh.example.com`） |
| `cloudflare.name` | 空 | 手机上显示的名称；空则用模式默认名 |
| `pluginContent.pluginRecords` | `false` | 是否把会话里 `plugin:*` 持久事件纳入“其他插件数据”（wire projection 始终纳入） |
| `webUi.url` | 空 | 主人显式配置的手机可访问桌面 Web UI 地址；空则手机隐藏实验入口，不自动推导回环 |

非法配置在加载时抛错（fail loud），不会静默使用默认值。

## 会话插件内容（plugin-content）

桌面会话面板是浏览器 React slot，宿主没有会话级 UI 清单；本插件提供数据等价的一层：

| 区 | 来源 | 上限 | 说明 |
|---|---|---|---|
| `deliverables` | `deliverables/presented` 事件 | 30 | 尾部向前折叠 ≤10×200 条消息；`turn/seq/index` 保留 |
| `subagents` | `subagentCatalog` / `subagentTiming` + 子会话列表 | 30 | 状态 running/completed/idle，token 与耗时 |
| `tasks` | `agentTeam` 投影 | 50 | 过滤 `deleted`，进行中优先 |
| `jobs` | `ctx.jobs.list(sessionId)` | 30 | 只保留 `owner === sessionId`，运行中优先 |
| `plan` | `todos` / `plan` 投影 | 30 | 待办清单（pending/in_progress/completed）+ 计划模式标记 |
| `others` | 未知 wire projection（默认）+ `plugin:*` 事件（需配置） | 10 | 统一脱敏、深树/长串截断，客户端标注“原始数据” |

- 每区独立 try/catch，失败返回 `{error, retryable:true}`，不拖垮其他区。
- `others` 的键名命中 `token|secret|key|password|credential|authorization|cookie` 时值替换为 `[已隐藏]`；单值 >8 KiB 丢弃；不返回模块名、配置或路径。
- 响应附带可选 `sources` 索引（内置区 `builtin:*` + 按 `plugin` 前缀分组的 `plugin:*`）；`others` 行在宿主插件清单解析到标题时附 `pluginTitle`，未知 id 回退原始前缀。
- jobs 输出用 `jobs.readAt`（**不是** `read`，避免推进模型读取游标）；停止前校验 owner。
- 交付物读取只接受本会话 present 白名单内的路径，拒绝符号链接；>25 MB 回 413。
- `webUi.url` 只是能力声明：宿主不会据此放宽 `ingress`，也不会把设备凭据交给 Web UI；手机在未配置时隐藏入口。

## WebRTC 隧道（v4.0）

`/rtc/ws` 由本进程直接应答，不再需要独立的 Go/Pion 进程：

- 手机始终是 offerer，创建 `dsh` DataChannel；插件回 `hello{version,iceServers,relayOnly}` 与 answer。
- DataChannel 二进制帧为 `[type:1][streamId:4][len:4][payload]`（12 KiB 分片），类型 `0x01..0x09` 与旧网关一致；文本 `{"t":"ping"}` 回 pong 只用于探测。
- 隧道把请求转发到本机 DeepSeek Harness origin，Host 改写为回环；SSE 逐帧转发，手机提前关闭会取消上游请求。
- 信令升级必须携带 `X-Dsh-Device-Credential`（或 `Authorization: Bearer`）；未配对、已撤销或过期设备直接 401，不建 PeerConnection。每个被转发的请求仍带完整的统一 v1 签名/E2EE 信封。

```sh
node tools/rtc-poc.mjs   # 独立 3091 验证入口，转发到 127.0.0.1:3090
```

单元测试覆盖信令、hello 载荷、HTTP 转发、POST 分片重组、SSE 流式与二进制 ping/pong。

### 移动入口（`ingress`）

LAN、tailnet、Cloudflare 都指向这个入口，而不是 DeepSeek Harness Web 端口：

- 只放行 `/api/mobile/v1/*` 与 `/rtc/ws`，其余 404；不暴露完整 DeepSeek Harness Web UI。
- 转发时把 `Host` 改写为 `127.0.0.1:<webServer.port>`，因此不需要给每个外部域名配置 `--trusted-host`。
- HTTP/SSE 与 WebSocket 升级都按原始流透传；手机提前关闭 SSE 会终止上游请求。
- `cordis.patch.yml` 示例：

```yaml
- id: mobile-gateway
  config:
    ingress: { enabled: true, host: 127.0.0.1, port: 51887 }
```

Cloudflare 命名隧道的 ingress 指向 `http://127.0.0.1:51887`；tailnet 场景把 `ingress.host` 改成 tailnet 地址（或继续用 `tailscale serve` 反代回环入口）。

### Cloudflare（`cloudflare`）

插件自己拉起 `cloudflared`，目标固定为移动入口（`ingress.port`），不碰 DeepSeek Harness Web 端口：

- `quick`：`cloudflared tunnel --url http://127.0.0.1:51887`，从日志里取 `https://*.trycloudflare.com`。
- `named`：`cloudflared tunnel run --token …`，公网域名由 `cloudflare.hostname` 给出；**DNS 和 tunnel ingress 需提前指向 `http://127.0.0.1:51887`**，插件不调用 Cloudflare API，token 不出宿主。
- 隧道就绪后，`GET /api/mobile/v1/capabilities` 的 `lines` 里出现一条 `{url, name, transport:'http', source:'host', stable}`：named 为 `stable: true`，quick 为 `stable: false`；手机把它标成只读，重启/换网后重新拉取。`stable: false` 的线路不会进入配对二维码。
- 进程退出按 1s→30s 退避重启；插件卸载时 SIGTERM。`enabled` 但 `ingress.enabled=false` 时只告警、不启动。
- 两种模式都会把入口发布到公网，默认关闭；开启前确认这是你要的暴露面。

```yaml
- id: mobile-gateway
  config:
    ingress: { enabled: true, host: 127.0.0.1, port: 51887 }
    cloudflare: { enabled: true, mode: quick, name: '家里 CF' }
```

```yaml
    cloudflare:
      enabled: true
      mode: named
      binary: /path/to/cloudflared
      tokenFile: /path/to/cloudflare-named.secret   # 或直接写 token
      edgeIpVersion: "4"
      protocol: http2
      hostname: dsh.example.com
      name: 'Cloudflare'
```

命名隧道要求 Cloudflare 侧该域名的 Public Hostname service 指向本插件的 ingress 端口（例如 `http://127.0.0.1:51888`）；若 Cloudflare 侧仍指向旧端口，访问会落到其它进程或 502。`mobile`/`ws` 等高级配置沿用 cloudflared 本身行为，插件不解析也不改写隧道侧规则。

## 工作区与附件

- `GET /workspaces` 直接读 `ctx.workspaceRegistry.list()`，只返回宿主已注册的工作区；没有注册表时 503，
  不伪造空列表。新建会话仍由 `POST /sessions` 的 `workspaceId` 指定。
- 文件浏览是只读的：`/files` 列一层，`/file` 按行返回一页（默认 1000 行、最多 4000 行、单页 1 MiB）。
  路径先按工作区根解析再 `realpath`，逃出根目录（`..` 或符号链接）一律 403；含 NUL 的文件按二进制 415。
- 图片走 prompt 内联：`{"type":"image","mediaType":"image/png","data":"<base64>","name":"…"}`。
  宿主 `attachments.admitPromptContent()` 会重新校验格式、尺寸与总量（`limits.attachmentBytes`）。
- 其他文件先 `POST /sessions/{id}/upload` 暂存（`ctx.fileUploads.uploadStream`），再把返回的
  `receiptId` 作为 `{"type":"file","receiptId":"…"}` 放进 prompt；收据由宿主签发，客户端无法引用别人的附件。
- 历史消息的 `attachments[]` 带完整图片引用；`POST /sessions/{id}/attachment` 原样传回引用即可取回 base64。
  图片加载按需触发，不在每页消息里内联字节。

## Git、统计与终端

- Git 全部只读，通过 `execFile('git', ['-C', <root>, …])` 执行，不经过 shell；设置
  `GIT_OPTIONAL_LOCKS=0`、`LC_ALL=C`，避免手机侧的读取抢锁或受语言环境影响。
  `/git` 解析 `porcelain=v2 -z` 的计数；`/git/diff` 只接受工作区内的相对路径（先按根解析再
  `realpath`，逃出即 403），输出上限 200 KiB；`/git/log` 默认 20 条、最多 100 条。空仓库返回
  `isRepo: true` + 空提交列表。宿主没有 `git` 可执行文件时回 503。
- `/sessions/{id}/stats` 读宿主投影 `sessionStats` / `tokenUsage` / `contextPressure`，不在手机上重算；
  投影缺失的字段保持 `null`，客户端显示“未知”而不是 0。
- 终端是**管理员专属**的新增能力，用宿主用户权限运行（不是沙箱）。宿主经
  `ctx.subprocess.spawnTerminal` 启动 `$SHELL`（Windows 为 `cmd.exe`），cwd 固定为会话目录，
  `TERM=xterm-256color`、`HISTFILE=/dev/null`，客户端不能指定命令、shell、cwd 或环境变量。
  输出由宿主剥离 ANSI/控制序列后分块保存（每终端 256 KiB），手机用 `after` 轮询 `output`；
  单块 4 KiB、单次响应 64 KiB、单行输入 8 KiB。
- 终端槽位：每会话 4 个、每设备 12 个；30 分钟无输入自动结束；插件卸载时统一终止。
  设备侧离开会话/切换电脑/删除电脑都会尽力 `DELETE`，但仍以宿主空闲回收兜底。

## 开发

```sh
cd host-plugin
npm ci && npm test  # 等价于 node --test test/*.test.js
```

插件为纯 ESM、无构建步骤：DeepSeek Harness Loader 直接 import `src/index.js`。注册一律通过 `ctx.effect()`，随插件 fiber 卸载。桌面端安装可用 bundle patch（见上），开发 profile 则继续通过 `cordis.patch.yml` 的 `insert` 显式挂载。

### 在 WSL 里跑开发实例

已建独立 profile `~/.dsh/profiles/mobile-dev`（从 web 模板初始化，**不影响正在使用的 web profile**），以 `link:` 依赖挂载本目录，端口 3090：

```sh
tools/dev.sh start      # 启动，等到 /health 可用
tools/dev.sh status
tools/dev.sh smoke      # health + capabilities + 405 + 契约样例校验
tools/dev.sh restart    # 改完源码后重启（软链，无需重装）
tools/dev.sh stop
```

来源编辑 → `restart` → `curl` 即可验证，不经过打包。日志在 `/tmp/dsh-mobile-dev.log`。

profile 的挂载行在 `~/.dsh/profiles/mobile-dev/cordis.patch.yml`：

```yaml
- insert:
    - id: mobile-gateway
      name: dsh-mobile-gateway
      config: { instanceId: dev4001, instanceName: WSL Dev }
```

## 局域网发现

统一 v1 网关在 **绑定的不是回环地址** 时，自动通过 mDNS 发布 `_dsh-v2._tcp`（旧版 `_dsh-mobile._tcp` 属于上游 0.5.x，不复用，避免两套协议在同一列表里混淆）：

| 记录 | 值 |
|---|---|
| PTR | `_dsh-v2._tcp.local` → `<显示名> (<instanceId>)._dsh-v2._tcp.local` |
| SRV | 上面实例名 → `port=3090`，target `<hostname>-<instanceId>.local` |
| TXT | `proto=1`、`instance=<instanceId>`、`path=/api/mobile/v1`、`name=<instanceName>` |
| A / AAAA | target → 绑定的地址 |

广播只有元数据，不含设备凭据或配对票据；配对仍然必须走二维码/配对串。App 只把 `proto=1` 的结果用来预填地址。

配置（profile 的 `cordis.patch.yml`，默认值如下）：

```yaml
- id: mobile-gateway
  config:
    instanceId: dev4001
    instanceName: WSL Dev
    discovery: { enabled: true, serviceType: '_dsh-v2._tcp', address: '', ttl: 120 }
```

`address: ''` 表示用 Web Server 的绑定地址；`ttl` 单位秒，每 60 秒重播一次。绑定 `127.0.0.1` 时只打一条日志、不广播——在回环上发布一个手机连不上的地址没有意义。启用 `ingress` 时优先按 ingress 发布：通配绑定（`0.0.0.0`/`::`）自动选一个非回环 IPv4（优先 RFC1918 私网地址，也可用 `discovery.address` 显式指定），端口用 `ingress.port`；这样 Web UI 可以继续只监听回环，而 mDNS 仍能指向手机入口。

开发实例要开发现，绑定 WSL 的局域网地址（同时给 Web 的 Host 检查加白）：

```sh
DSH_DEV_HOST=192.168.0.101 tools/dev.sh restart
# 健康检查变成 http://192.168.0.101:3090/api/mobile/v1/health
```

宿主侧 mDNS 查询验证（无需手机）：

```sh
node --input-type=module -e "import m from './host-plugin/node_modules/multicast-dns/index.js'; const q=m({loopback:true}); q.on('response',p=>console.log(JSON.stringify(p.answers))); setTimeout(()=>q.query({questions:[{name:'_dsh-v2._tcp.local',type:'PTR'}]}),300); setTimeout(()=>process.exit(),1500)"
```

## 配对与设备

- 未显式配置 `instanceId` 时，首次启动生成 8 位实例号并原子写入 `$DSH_HOME/storages/dsh-mobile-gateway/instance.json`（0600），之后重启复用；显式配置不读写该文件。
- 票据存在 `$DSH_HOME/storages/dsh-mobile-gateway/pairing.json`，默认 120s、一次性、绑定 `instanceId`。
- 设备存在 `$DSH_HOME/storages/dsh-mobile-gateway/devices.json`（0600）：凭据只存 SHA-256，`deviceKey` 必须保留以便逐请求验签。
- 作用域：`viewer` < `operator` < `admin`；新设备默认 `operator`。`viewer` 只读且不能改名/撤销设备；`operator` 可发送/管理会话、上传/暂存附件、读取插件内容、回答审批/提问并管理本设备改名/撤销；`admin` 额外可新建会话、切换首回合前模式、使用终端、开关插件/插件包、修改其它设备与任何设备的作用域（不能改自己的作用域）。宿主始终做最终授权校验，完整矩阵见 `../contract/PROTOCOL.md` §4.1。
- 管理审计：配对签发/领取、设备改名/作用域/撤销、终端打开/输入/关闭与插件/插件包开关统一写入 `$DSH_HOME/storages/dsh-mobile-gateway/audit.jsonl`（0600、5 MiB 轮转）。仅记录 `deviceId`/`action`/`targetId`/`result`（开关附加 `enabled`），不写设备名、终端输入、token 或设备密钥。
- 凭据有效期 365 天；过期返回 `credential-expired`，需重新配对。
- 撤销立即生效：下一请求即 401，该设备的活动 SSE 立即中止。

## 交互卡片

Host 的审批与提问都是 Cordis waterfall，没有「按 id 作答」的接口，因此：

- 只有**手机正在看这个会话**（该会话有打开的 SSE）时，网关才参与作答；否则原样 `next()`，桌面端行为不变。
- 网关把请求**同时**交给下游（桌面桥），两边都会出现卡片，先答的一方生效；另一边的卡片由 `approval/resolved` / `question/resolved` 关闭。
- 审批的 `rpcId` / `approvalId` 由网关生成（Host 的审计 id 不对外）；提问优先用工具调用的 `callId` 作 `rpcId`，便于和会话里的调用对上。
- 重连时 `baseline.data.pendingInteractions` 是唯一可信来源；请求/结算帧是实时帧，没有持久 `seq`，见 `PROTOCOL.md` §2 例外二。
- 写作用域不足（viewer）能看见卡片但不能作答，返回 403 `scope-denied`。
- 审批作答仅支持 `allowed-once` / `rejected`；`always` 需要 Host 先声明可持久授权结果与能力位，当前未进入契约。
- 已知边角：手机先答时，桌面端已弹出的卡片不会立刻消失（Host 没有撤销信号），会一直留到用户点掉或回合结束。

## 消息节点并集

`GET /sessions/{id}/messages` 的 `items` 是消息、上下文与工具节点的并集，用 `kind` 判别：

- `kind: "message"` — 用户/助手文本与推理（`ChatMessage`）。
- `kind: "context"` — 宿主注入的上下文（`runtime-context`、`time-context`、`skill-catalog` 等，
  记录里 `source.kind !== "user"` 的 user/message）。节点带 `sourceKind`、可选 `form` 与
  `text`；客户端应折叠展示，不要当成用户说的话。实时流对应 `context` 帧。
- `kind: "tool"` — 一次工具调用；`tool/call` 与 `tool/result` 按 `callId` 合并成一张卡（`ToolNode`）。
  `status` 为 `running` / `ok` / `error`，`arguments` 是解析后的对象，`output` 是结果文本。
- `title` 由宿主从参数里取一行业务摘要（命令、模式、路径、URL、技能名），客户端缺省时回退到 `name`。
- 参数中的超长字符串与结果输出都会截断；结果超过 16000 字符时置 `meta.truncated`。
  `meta` 只保留契约声明的字段（`kind`、`exitCode`、`path`、`additions`、`deletions`、`truncated`），未知 `kind` 归为 `other`。
- 实时流另发 `tool/call` 与 `tool/result`，客户端按 `callId` 更新同一张卡。

## 后续里程碑

1. 排队变更（`updateQueue`）、steer 队列项
2. 能力级作用域细化（基础审计与作用域口径复核已于 0.5.5 完成）
3. LAN 零接触配对（设置页二维码已实现）
4. 真机弱网下的缺口修复验证

## 输入语义

- `auto` 解析为 `queue`：这与 Web 输入框的默认 busy 行为一致；要打断当前回合必须显式发 `steer`。
- `mode` 回执里的 `sent`/`queued` 依据提交前的 `state().running` 判定，属于尽力而为；落定状态以 SSE 的用户消息为准。
- `clientMessageId` 直接作为 Host 的 `requestId`，Host 按它去重；同一 id 的重投返回首次结果。
- 请求体上限 256 KiB，文本上限 100000 字符；超限在到达 Host 前就返回 `invalid-argument`。

## 已知限制

- `devices.json` 里的 `deviceKey` 是明文（0600）。验签必须用到它；若要求静态加密，需要引入宿主级密钥环。
- 尚未接入 DeepSeek Harness 的 `remote-access` 主体模型；作用域在 BFF 内自行判定，Host 仍做最终授权。
- 审批暂不支持 `always`：Host waterfall 未声明可持久授权结果，手机端仅提交 `allowed-once` / `rejected`。
- 配对按来源地址 + 实例限流（20 次/分钟，`429 rate-limited`）；设置页二维码已实现，LAN 零接触尚未实现；命令行仍可用 `tools/pair.mjs new` 签发（省略 `--instance` 时读取当前 `DSH_HOME` 的 `instance.json`）。
- 桌面面板令牌/密码保护尚未接入宿主 `remote-access` 主体模型：目前靠本地来源 + 同源/转发头检查保护，仅应在受信本机/局域网使用。
- 网关没有事件日志：流只回显 `resumeFrom`，不重放持久帧；重连缺口由 `/messages?after=` 从尾部回填（最多 10 页），无法证明连续时返回 `resyncRequired`。
- 工具卡展示结果文本与 `meta`，但没有实时的 stdout/stderr 增量（Host 没有对应的持久事件）；终端/ diff 的专用渲染由 App 根据 `meta.kind` 与 `output` 决定。
- 计划与待办在右抽屉通过 `plugin-content` 的 `plan` 区读取 `todos`/`plan` 投影；完整计划编辑/时间线面板未做；`assistant/attempt` 与失败重试不单独出卡。
- SSE 的 `assistant/chunk` 与四类交互帧复用当前水位 `seq`，按 `PROTOCOL.md` §2 不参与去重。
