# DeepSeek Harness Mobile Protocol v1

状态：**Draft（M0 冻结中）** · 契约日期：2026-12-12 · 适用范围：Android App ↔ Host 内移动网关

本文件与 `openapi.yaml`、`events.schema.json` 共同构成统一 v1 契约。三者冲突时，以本文件为准；`openapi.yaml` 描述解密后的逻辑 JSON，本文件描述线上的加密信封。

---

## 1. 传输

- 基址：`https://<host>:<port>/api/mobile/v1`（明文 HTTP 仅在局域网调试时允许）。
- 所有请求带 `X-Dsh-Proto: 2`。
- 请求体、响应体、SSE 帧均为**应用层信封**，与 TLS 相互独立：即使经由用户自建隧道，隧道方也看不到明文。
- 字符集 UTF-8；JSON 不保证字段顺序；客户端必须忽略未知字段。

### 1.1 请求头

| 头 | 必填 | 说明 |
|---|---|---|
| `X-Dsh-Proto` | 是 | 固定 `2` |
| `X-Dsh-Device-Credential` | 是（配对除外） | 每设备凭据 |
| `X-Dsh-Instance` | 建议 | 目标实例号；带上则必须与宿主一致 |
| `X-Dsh-Device` | 建议 | `deviceId`，用于宿主侧审计 |
| `X-Dsh-Key-Id` | 是 | 16 位小写十六进制 |
| `X-Dsh-Ts` | 是 | 毫秒时间戳 |
| `X-Dsh-Nonce` | 是 | 16 字节随机数的 base64url（22 字符，无填充） |
| `X-Dsh-Sig` | 是 | 见 1.3 |
| `Idempotency-Key` | 写操作建议 | 见 1.6 |

### 1.2 请求体

明文逻辑 JSON 按 `openapi.yaml` 构造后，用上行密钥加密：

```
{"v":2,"c":"<base64( nonce(12) || 密文 || tag(16) )>"}
```

- AEAD：AES-256-GCM，tag 16 字节，nonce 12 字节随机。
- AAD：`v2|up|<METHOD>|<path>`（path 为 `/api/mobile/v1/...`，不含 query）。
- GET 无请求体时，线上 body 为空字节，不构造信封；签名对空字节计算。
- base64 一律**标准 base64**（含 `+/=`），与 `X-Dsh-Nonce` 的 base64url 不同。

### 1.3 签名

规范串（UTF-8，`\n` 分隔，末尾无换行；首行 `v2` 是既有签名格式版本标识，保留以兼容签名向量，不代表协议族名）：

```
v2
<METHOD>
<path>
<query>
<ts>
<nonce>
<sha256(body) 的小写十六进制>
```

- `query` 为原始查询串，不含 `?`；无查询时为空串。
- `body` 是**线上原样字节**（已加密的信封字节），不是明文。
- `X-Dsh-Sig` = `base64url(HMAC-SHA256(sigKey, canonical))`，无填充。
- 时间窗 ±120s；nonce 去重窗口 ≥ 5 分钟。

### 1.4 密钥派生

```
deviceKey (32B)
  ├─ up   = HKDF-SHA256(deviceKey, salt="",  info="dsh-v2|up")
  ├─ down = HKDF-SHA256(deviceKey, salt="",  info="dsh-v2|down")
  └─ sig  = HKDF-SHA256(deviceKey, salt="",  info="dsh-v2|sig")
```

配对阶段：

```
pairKey = HKDF-SHA256(ticket(32B), salt=instanceId, info="dsh-pair-v2")
pairAad = "pair|v2|<instanceId>"
```

### 1.5 响应

三种形态，客户端按顺序判断：

1. **单信封**：`{"v":2,"n":"<base64url nonce>","c":"<base64 密文+tag>"}`
   AAD：`v2|down|<METHOD>|<path>|<ts>|<nonce>`（ts/nonce 取**请求**的值）。
2. **列表外层**：`{"ok":true,"revision":N,"generatedAt":T,"env":{"v":2,"n":"...","c":"..."}}`
   解 `env` 后得到正文；`revision` 用于判断列表是否变化，`generatedAt` 用于展示新鲜度。
3. **明文**：401 / 403 / 429 / 503 与业务错误，没有 `v` 字段，原样读 `error`。

**认证失败必须整条失败，禁止回退明文解析。** 解不开就是失败，重连或重新配对。

### 1.6 幂等

- `POST .../prompt` 用 `clientMessageId` 去重：同值重复提交返回首次结果，不重复执行。
  `mode: auto` 由宿主决定；当前 BFF 解析为 `queue`（与 Web 输入框默认的忙碌行为一致），
  要打断当前回合必须显式发 `steer`。回执里的 `sent`/`queued` 依据提交前的 `state().running`
  判定，落定状态以 SSE 的用户消息为准。
- 其它写操作带 `Idempotency-Key`（UUID v4）；重试必须复用同一个 key。
- 服务端保留窗口 ≥ 10 分钟。

### 1.7 时钟

配对成功时宿主返回 `serverTime`。客户端记录偏移；请求 `X-Dsh-Ts` 用"本地时间 + 偏移"。偏移超过 ±120s 时宿主返回 `clock-skew`，客户端应重新配对或提示校准。

---

## 2. 会话流（SSE）

`GET /sessions/{sessionId}/stream?after=<seq>`

- 响应 `Content-Type: text/event-stream`，逐帧发送；每帧 `data:` 是一个**独立信封**：
  `{"v":2,"n":"...","c":"..."}`。
- 帧 AAD：`v2|down|sse|<path>|<ts>|<nonce>|<frameSeq>`；`frameSeq` 从 1 起，**每帧递增，心跳也计数**。
- 解封后的逻辑帧见 `events.schema.json`，形如：

```
id: 8412
event: message
data: {"type":"assistant/chunk","seq":8412,"time":1733900000000,"data":{"text":"…"}}
```

- `id:` 是会话事件 `seq`；心跳与 baseline 也带 `id`（等于当前水位）。
- `context` 帧承载宿主注入的上下文（环境快照、时间、技能目录等），`data` 形如
  `{"kind":"context","id":"…","sourceKind":"runtime-context","text":"…"}`。它不是用户说的
  话，客户端应折叠展示；历史页 `items` 中的 `kind:"context"` 节点同义。
- 重连：优先 `Last-Event-ID`，其次 `?after=<watermark>`；网关把该值回显在 `baseline.data.resumeFrom`。
  网关没有事件日志，**不重放持久帧**：重连后仍从当前尾部开始，由客户端补缺口。
- `baseline.data.pendingApprovals` 是跨会话审批总数（提问独立通道，不计入）；
  若 `resumeFrom` 落后当前水位，`baseline.data.cursorState="stale"` 并在 baseline 后紧接一帧
  `stale-cursor`（`data.code="STALE_CURSOR"`，HTTP 仍 200），客户端重拉 `messages?after=` 后补缝。
- 服务端必须在 baseline 之后按 `seq` 单调递增发送；客户端丢弃 `seq <= watermark` 的帧。
  例外一：`assistant/chunk` 是过程内草稿增量，`seq` 重复当前水位且**不参与去重**；它只用于渲染草稿，落定后由 `assistant/message` 覆盖。
  例外二：`approval/requested`、`approval/resolved`、`approval/expired`、`question/requested`、`question/resolved` 是**实时交互帧**，同样复用当前水位且不参与去重；它们没有持久 `seq`，重连后以 `baseline.data.pendingInteractions` 为准（或直接消失，如果宿主侧已结算）。
- 缺口补齐：`GET /messages?after=<watermark>&limit=200` 由服务端从尾部向前翻页，直到某页出现原始事件 `seq <= watermark` 为止（最多 10 页），返回水位之后的全部投影项；无法证明连续时返回 `resyncRequired: true`，客户端丢弃本地窗口并按新的 `baseline` 重建。
- 心跳：服务端每 15s 发一次 `session/heartbeat`；客户端记录最后帧时间，连续 2 次缺失（≥35s）即主动断开重连。
- 服务端在以下情况关闭流：会话结束且无订阅、设备撤销、实例重启。客户端按 4.3 的退避重连；撤销设备会立即中止该设备的所有活动 SSE。

### 2.1 单 SSE 多路复用

`GET /stream?sessionIds=<sessionId>,<sessionId>,...&after=<seq>`（权限 viewer）

- `sessionIds` 为 1–16 个不重复的非空会话 id；为空、重复或超过上限返回 `400 invalid-argument`。
- 与单会话流共用同一套逐帧独立信封与 AAD 规则，AAD 的 `<path>` 为 `/api/mobile/v1/stream`；`frameSeq` 每帧递增（含心跳）。
- 首个逻辑帧为 `baseline`，`data` 含：`lastSeq`（连接级序号，连接建立时为 0）、
  `sessions`（按订阅顺序逐项给 `sessionId`/`lastSeq`/`running`/`pendingInteractions`）、
  `pendingInteractions`（跨会话聚合，每项带 `sessionId`）与 `pendingApprovals`（跨会话审批总数）。
- 顶层 `seq` 是**全连接序号**，仅在折叠为持久会话事件的帧上递增；`assistant/chunk` 与
  `approval/*`/`question/*` 实时交互帧复用当前连接序号。实时帧额外带顶层 `sessionId` 与
  `sessionSeq`（该会话自己的水位/游标），客户端按 `sessionId` 分发、按 `sessionSeq` 折叠。
- 重连仍优先 `Last-Event-ID`、其次 `?after=<连接序号>`；`resumeFrom` 与当前连接水位不一致时
  `baseline.data.cursorState="stale"` 并紧接一帧 `stale-cursor`（`data.lastSeq` 为当前连接水位）。
  网关不重放持久帧，客户端按 `sessions[].lastSeq` 对各会话分别拉取
  `/sessions/{sessionId}/messages?after=` 补缝后以新 baseline 重建。
- 撤销设备会立即中止该设备的所有活动流（包括多路复用流）；每条会话流保持原有的退出与心跳语义。
- 单会话端点 `GET /sessions/{sessionId}/stream` 保持兼容，客户端可按需二选一。

### 2.2 会话生命周期

- `GET /sessions` 默认只返回未归档会话；`?archived=true` 返回归档集合。每行带 `pinned` / `archived`。
- `POST /sessions/{id}/pin` `{pinned}` 与 `POST /sessions/{id}/archive` `{archived}` 需要 operator 及以上；置顶与归档互斥（归档会清掉置顶），运行中的会话归档返回 `409 session-active`。
- 置顶顺序由宿主注册表维护，客户端按返回的 `pinned` 布尔值分区展示即可。

---

## 3. 配对

### 3.1 扫码配对

1. 宿主设置页展示二维码：`dshpair://v1?data=<base64url(JSON)>`，JSON 含 `instanceId`、`ticket`（32 字节 base64url）、`urls`、`proto:1`。
2. App 解码票据，生成 `deviceKey`（32B）与 `keyId`（16 位小写十六进制），派生 `pairKey`。
3. `POST /pair/claim`：

```json
{"instanceId":"<可选>","sealed":"<base64(pairKey 加密)>"}
```

明文：`{"deviceKey":"<43 字符 base64url>","keyId":"<16 hex>","device":{"name":"Pixel 8","platform":"android"}}`

4. 回包：

```json
{"ok":true,"proto":1,"sealed":"<base64>"}
```

明文：`token`、`deviceId`、`credentialExpiresAt`、`serverTime`、`lanUrls?`、`hostPlatform?`。`token` 即 `X-Dsh-Device-Credential`。

5. 配对资格一次性消费；同一二维码不能配对第二次。

### 3.2 局域网发现（可选）

宿主绑定到非回环地址时，通过 DNS-SD 发布 `_dsh-v2._tcp.local`（旧版 `_dsh-mobile._tcp` 属于上游 0.5.x，v2 不复用）：

| 记录 | 内容 |
|---|---|
| PTR | `_dsh-v2._tcp.local` → `<name> (<instanceId>)._dsh-v2._tcp.local` |
| SRV | 实例名 → `port`，target 为 `<host>-<instanceId>.local` |
| TXT | `proto=1`、`instance=<instanceId>`、`path=<basePath>`、`name=<显示名>` |
| A/AAAA | target → 宿主绑定的地址 |

App 只把 `proto=1` 的发现结果用于**预填 base URL**；配对票据仍必须通过 3.1 的扫码/粘贴获得。广播不包含设备凭据或票据。

零接触配对（`POST /pair/request` 等待宿主确认）尚未实现；实现前不得在广播里放任何可用于配对的秘密。

### 3.3 设备撤销

`DELETE /devices/{deviceId}` 立即失效该设备凭据，并中止它所有活动 SSE；撤销是唯一可靠的"手机丢了"处置手段，必须在 30s 内生效。

`POST /pair/claim` 按来源地址 + 实例限流（20 次/分钟）；超限返回 `429 rate-limited`，客户端应退避后重试。

---

## 4. 错误

统一错误体：

```json
{"ok":false,"error":{"code":"scope-denied","message":"这台设备没有发送消息的权限","retryable":false,"details":{}}}
```

| code | HTTP | retryable | 含义 / 客户端动作 |
|---|---|---|---|
| `unpaired` | 401 | 否 | 无凭据或凭据无效 → 回配对页 |
| `credential-expired` | 401 | 否 | 凭据过期 → 重新配对 |
| `clock-skew` | 401 | 是（校准后） | 时间偏移超窗 → 校准后重试一次 |
| `scope-denied` | 403 | 否 | 作用域不足 → 提示宿主开权限 |
| `not-found` | 404 | 否 | 资源不存在 → 刷新列表 |
| `not-pending` | 409 | 否 | 审批/提问已被处理或撤销 → 收卡 |
| `rate-limited` | 429 | 是 | 按 `Retry-After` 退避 |
| `unsupported-version` | 426 | 否 | 契约过旧 → 只读页 + 升级提示 |
| `resync-required` | 409 | 是（重拉） | 窗口失效 → 重新 baseline |
| `invalid-argument` | 400 | 否 | 参数错误（客户端 bug） |
| `host-error` | 500 | 是 | 宿主内部错误 → 退避重试 |
| `capability-disabled` | 409 | 否 | 宿主未启用对应能力位 → 隐藏/降级入口 |
| `stale-revision` | 409 | 否 | 插件清单已变化 → 刷新清单后重新确认 |

要求：
- `code` 稳定、可枚举；`message` 可本地化，客户端**不得**按 message 分支。
- 所有错误必须让 UI 能给出一句人话 + 下一步动作；禁止只弹 HTTP 状态码。

### 4.1 作用域矩阵（0.5.5 复核）

| 作用域 | 允许的能力 |
|---|---|
| `viewer` | 读取会话列表/详情/消息/流、搜索、模型与统计、工作区文件与 Git、会话模式清单、连接探测/重握手、附件读回 |
| `operator` | `viewer` + 发送/停止/改名/置顶/归档会话、选模型、上传/暂存附件、读取插件内容与后台任务、回答审批/提问、读取插件清单、设备列表与本设备改名/撤销 |
| `admin` | `operator` + 新建会话、首回合前切换会话模式、终端全部操作、插件与插件包开关、修改/撤销其它设备、修改任何设备作用域（不能修改自己的作用域） |

宿主对每个请求做最终校验；未启用能力位与作用域不足分别返回 `409 capability-disabled` 与 `403 scope-denied`。

---

## 5. 能力协商

`GET /capabilities`（公开，无需配对）：

```json
{
  "proto": 1,
  "contract": "2026-12-12",
  "minApp": 1,
  "features": ["sessions","stream","prompt","cancel","approvals","questions","tools","create","rename","search","models","workspaces","files","attachments","stats","git","terminal","plugins","pluginContent","sessionLifecycle","agentPresets","connectionSummary","rehandshake","p2p"],
  "limits": {"messagePage": 50, "attachmentBytes": 26214400, "eventBatch": 200},
  "host": {"instanceId":"a1b2c3d4","name":"书房主机","version":"0.2.3-alpha.4"},
  "bff": {"version":"2.0.0"}
}
```

规则：
- `features` 取交集决定 UI 显隐；**不按版本号猜能力**。
- `contract` 低于 App 的 `minContract` → 进入只读页并提示升级宿主。
- `minApp` 高于 App 版本 → 宿主提示升级 App。
- 能力位词表冻结为现行契约已发布的 28 项封闭名称（机读见 `contract/v1/features.json`）：默认 23 项，RTC 开启时动态追加 `p2p`，`sessionRepair` 映射到 `stream`，`queue`/`push`/`pluginGroups` 分阶段且不默认宣告；静态配置不能伪造 `p2p`。配置包含词表外名称时拒绝加载。
- 新增能力只加 `features` 项，不改变既有语义；关闭任一能力时服务端在鉴权/handler 前返回 `409 capability-disabled` 并带 `error.details.missing`。
- 可选 `lines`：宿主运行时线路数组 `{url, name, transport:"http", source:"host", stable?}`；手机只读展示。`stable === false`（如 Cloudflare quick tunnel，`*.trycloudflare.com`）不得进入配对二维码。

### 5.1 已认证连接探测

`GET /connection`（需 **viewer** 及以上，走 v1 签名 + E2EE）返回逻辑 JSON：

```json
{"ok":true,"serverTime":1765502400000,"scope":"viewer","contract":"2026-12-12"}
```

- App 用它确认线路不仅 TCP/公开 `/health` 可达，而且设备凭据、时钟偏移、签名与响应解密都有效。
- 只有健康检查与已认证探测同时通过，线路才标记为可达；401（`unpaired`/`credential-expired`/`clock-skew`）表示凭据层不可用，UI 必须离线并提示对应原因，而不是显示“已连接”。
- 兼容旧宿主：`/connection` 返回 404 时，App 回退到已认证的 `GET /sessions` 完成同一判定。
- 宿主未启用 `connectionSummary` 能力位时返回 `409 capability-disabled`。
- 返回时间 `serverTime` 用于校准客户端时钟偏移；`contract` 用于稳定性面板展示。

### 5.2 重新握手

`POST /connection/rehandshake`（需 **viewer** 及以上，走 v1 签名 + E2EE，无业务副作用）返回：

```json
{"ok":true,"serverTime":1765502400000,"scope":"viewer","contract":"2026-12-12"}
```

- 用途：凭据层恢复（`peerState=expiring`/`none`）、手动“重新握手”、401 `clock-skew` 校准。
- 客户端 30s 节流；刷新 `clockOffsetMs`、重新探测当前 origin 并按会话水位重开流或修复缺口。
- 设备凭据失效/撤销（401 `unpaired`/`credential-expired`）短路重连循环，置 `peerState=revoked`，UI 提示重新配对。
- 宿主未启用 `rehandshake` 能力位时返回 `409 capability-disabled`；旧宿主 404 时客户端隐藏按钮并按旧重连路径处理。

### 5.3 0.5.0 增量能力与数据

- 审批作答结果目前仅定义 `allowed-once` / `rejected`；`always` 需要宿主先提供可持久授权结果及对应能力位，在确认前不加入契约。
- `capabilities.features` 新增 `pluginGroups`、`connectionSummary`、`sessionRepair`、`rehandshake`；RTC 开启时追加 `p2p`。
  未启用对应能力位时宿主返回 `409 capability-disabled`（`pluginGroups` 关闭时插件清单退回旧扁平结构，不含 `groups`/`revision`）。
- `baseline` 事件新增可选 `generation`（16 位十六进制短串）；旧宿主缺失时为 `null`。
- `GET /plugins` 新增可选 `revision`（清单内容与启用状态的稳定短哈希）；开关请求可带
  `expectedRevision`，不一致返回 `409 stale-revision`；成功开关写入本地脱敏审计
  `$DSH_HOME/storages/dsh-mobile-gateway/audit.jsonl`（0600，5 MiB 轮转，仅 deviceId/action/targetId/enabled/result）。
- 写操作 `Idempotency-Key`：`POST /sessions`、`POST /sessions/{id}/mode`、
  `POST /plugins/{id}/enabled`、`POST /plugins/bundles/{groupId}/enabled` 在宿主内存去重 5 分钟，
  缓存键 `(deviceId, method, path, key)`，同 key 不同请求体返回 409 `invalid-argument`；
  客户端重试复用同一 key，成功后清除。
- 连接摘要（Kotlin 派生，Flutter 仅渲染）扩展 `phase/generation/peerState/cursorState/channel/lastProbeAtMs/reason/linkState/streamState/pendingApprovals/pendingReplayed/rehandshakeCount/retryTierMs/contract`；
  `phase != connected` 时信号为 0，`peerState=revoked` 时不重试。缺 `phase` 的旧快照按 `offline` 保守降级并记 `reason=state-incomplete`。
- 客户端重连退避档位 500/1000/2000/4000/8000/10000ms，50%–100% 抖动；基线首帧超时 15s；
  Bridge 状态 revision 单调，Flutter 丢弃 `<=` 重复/迟到快照。

---

## 6. 版本演进

- 路径版本（`/v1`）只在**破坏性**变更时升级；新增可选字段、新增事件类型不升版本。
- 未知事件类型：客户端渲染为 `unknown` 卡并保留 `type`，不得崩溃或丢弃整条流。
- 删除字段前至少保留一个发布周期，并在 `capabilities.features` 里给出替代能力名。
- 契约文件变更必须同时更新：`openapi.yaml`、`events.schema.json`、`fixtures/`、`CHANGELOG.md`。

### 6.1 废弃字段生命周期（P-03）

唯一登记表：`contract/deprecations.json`。

- `contractReleases` 按时间列出已发布契约日期（最新项 `status: current`），并必须与
  `openapi.yaml` 的 `x-contract-date` 一致。
- 每个废弃字段登记 `field`、`deprecatedIn`、`replacementFeature`；需要移除时另填
  `removedIn`。`retentionCycles` 默认为 1，表示废弃后至少保留 1 个完整契约发布周期：
  `removedIn` 与 `deprecatedIn` 在 `contractReleases` 中的下标差必须 ≥ `retentionCycles + 1`
  （即后续至少还有一个完整发布的契约日期不删除该字段）。
- 移除前检查表：
  1. 在 `deprecations.json` 补齐 `removedIn`，并确认 `replacementFeature` 已在
     `capabilities.features` 与开放 API 枚举中声明；客户端按能力位回退，不按版本猜测。
  2. 更新 `openapi.yaml` / `events.schema.json` 并删除或改写对应夹具。
  3. 更新 `CHANGELOG.md` 说明废弃/移除与替代方案；若为破坏性变更，升级路径版本而非继续 `/v1`。
  4. 运行 `python3 contract/validate.py`；删除门禁失败时不得合入。
- 当前 v1 无立即移除字段；机制先建立，不做破坏性删除。

### 6.2 双向兼容矩阵（P-03）

夹具与场景登记在 `contract/compat_matrix.json`，由 `contract/validate.py`
（也可单独运行 `python3 contract/check_compat.py`）校验：

- **新客户端对旧宿主**：`fixtures/compat/capabilities-old-host.json` 缺少
  `pluginGroups`/`connectionSummary`/`sessionRepair`/`rehandshake`/`p2p`；对应夹具
  `plugins-flat-old-host.json` 只有扁平 `items`、无 `groups`/`revision`，
  `baseline-old-host.json` 无 `generation`/`resumeFrom`。客户端必须按能力位/字段缺失回退，
  隐藏未启用入口，不得伪造在线或能力。
- **旧客户端对新宿主**：`fixtures/compat/capabilities-current.json` 声明新增能力位，
  响应新增字段仍为可选增量；旧客户端忽略未知字段后保持原有 required 字段可用。
- 每条场景登记能力位缺失/存在断言、夹具必需/禁止字段与失败回退；矩阵覆盖每条已发布能力位，
  新增能力必须同时补场景与夹具并过校验。矩阵是夹具级静态校验，真机/旧 APK 实机兼容仍需手动验收。

---

## 7. 保留路径（P1/P2，未全部冻结）

已落地（P1，见 `openapi.yaml`）：`sessions`（POST 新建）、`sessions/{id}/rename`、
`sessions/{id}/stop`、`sessions/search`、`sessions/{id}/models`、`sessions/{id}/model`、
`workspaces`、`workspaces/{id}/files`、`workspaces/{id}/file`、
`sessions/{id}/upload`（文件暂存）、`sessions/{id}/attach-workspace`（电脑工作区文件暂存）、`sessions/{id}/attachment`（历史图片读回）。

已落地（P2，只读为主）：`workspaces/{id}/git`、`/git/diff`、`/git/log`（需 **viewer**）、
`sessions/{id}/stats`（需 **viewer**，读宿主 `sessionStats`/`tokenUsage`/`contextPressure` 投影）、
`sessions/{id}/terminals` 及其 `/input`、`/output`（需 **admin**）。终端按设备与会话隔离，
shell/工作目录/环境由宿主决定，客户端只能给行列与行输入；输出是去掉 ANSI 的增量块，
空闲 30 分钟回收。终端以宿主用户权限运行，不经过 Agent 沙箱。

已落地（P2，会话插件内容）：

会话右抽屉的数据面（需 **operator**）；插件清单自身的展示/保护字段（`readOnly`、可选
`protected`，以及自身网关行置顶与展示元数据兜底）见 `/plugins` 契约：

- `GET sessions/{id}/plugin-content`：六个分区 `deliverables`/`subagents`/`tasks`/`jobs`/`plan`/`others`，
  前五类清单区形如 `{count, items, error?, retryable?}`，单区失败不影响其他区；行数上限
  30/30/50/30/30/10。`deliverables` 来自 `deliverables/presented`，`subagents` 来自
  `subagentCatalog`/`subagentTiming`，`tasks` 来自 `agentTeam`（过滤 `deleted`），
  `jobs` 只含 `owner === sessionId` 的后台任务。
- `plan` 来自 `session.projections` 的 `todos`/`plan`：`{count, items:[{id,subject,status}],
  active, pending?, error?, retryable?}`，`status` 为 `pending`/`in_progress`/`completed`，
  `active` 表示会话处于计划模式。没有投影时为空清单（客户端不渲染该区）。
- `others` 是未适配插件的回退：会话 `session.projections` 中未知键的 wire 值（默认），
  以及（宿主配置 `pluginContent.pluginRecords: true` 时）`plugin:*` 持久事件；键名命中
  `token|secret|key|password|credential|authorization|cookie` 的值替换为 `[已隐藏]`，
  深度/长度/总大小均截断。客户端须标注“原始数据，仅供排查”。
- 响应可选增量字段 `sources`（旧客户端忽略）：`[{id,title,kind,count?}]`，内置六区为
  `builtin:*`，`others` 按 `plugin` 前缀归组为 `plugin:<prefix>`；`title` 由宿主插件清单
  解析，匹配不到回退原始 id，不暴露模块路径/配置。`others` 行匹配成功时附带
  `pluginTitle`。新字段均为增量、可选，不改变 `pluginRecords` 默认关闭与脱敏语义。
- `GET sessions/{id}/plugin-content/jobs/{jobId}/output?from=`：`jobs.readAt` 增量，
  单次 ≤32 KiB，`lossy` 表示较早输出已被宿主丢弃；**不推进模型读取游标**。
- `POST sessions/{id}/plugin-content/jobs/{jobId}/stop`：校验任务 owner，返回
  `{requested, status}`；二次确认由客户端负责。
- `GET sessions/{id}/plugin-content/files?path=`：仅接受本会话 `deliverables/presented`
  白名单内的绝对路径；拒绝符号链接；文本/图片内嵌，其他二进制 ≤12 MiB 以 base64 返回，
  超过 25 MiB 返回 413。手机只在应用缓存内落盘并通过 FileProvider 交给系统应用。

浏览器专属的 React 面板（forge change-requests、sidechat 等）没有宿主数据接口，不在上述
范围；宿主可在 capability 里显式配置 `webUi: {url}`，手机据此显示“电脑 Web 面板（实验）”
入口，用原生 WebView 打开完整 Web UI（同源导航、无 JS bridge、退出清会话）。未配置时
手机必须隐藏入口；宿主不得自动推导回环地址或放宽 ingress。

已落地（P1，运行态只读）：`cordis/inspect`（需 **viewer**，`GET`/`HEAD` 读取
`ctx.get('cordisInspect').list()` 的 Host/Client provider 与方法目录；`POST` 要求会话 live
Agent 后经 `inspect.query` 查询，输入/结果有界，缺服务 503 `cordis-unavailable`、Client
不可用 503 `cordis-client-unavailable`、会话无 live Agent 409 `cordis-agent-not-live`、
provider/method/target 缺失 404、输入非法 400、超时 504、坏输出/失败 502；只读，不提供
插件变更/热更）。工具结果（历史 `ToolNode` 与实时 `tool/result`）可携带 `attachments`；
`read_image` 等宿主工具的图片块投影为 `ImageAttachmentRef`/`FileAttachmentRef` 列表，图片
经 `sessions/{id}/attachment` 读回并在工具卡内展示。

已落地（P2，插件）：`plugins`（需 **operator**，只返回带展示元数据的条目，脱敏并缓存 30 秒，
`?refresh=1` 绕过缓存；响应保留扁平 `items`，并新增可选 `groups`：网关置顶 `kind: gateway`、
官方基础条目汇总 `g_core`、官方可选/实验性 bundle 与 profile 安装的自装插件各一组，
组 id 为稳定不透明哈希，不下发包名/模块路径；不含 `groups` 时客户端按 `items` 平铺回退）、
`plugins/{id}/enabled`（需 **admin**，立即在电脑端加载/卸载插件；受保护、宿主自身与只读条目返回 409）、
`plugins/bundles/{groupId}/enabled`（需 **admin**，开关官方可选或自装插件包；内置基础包、受保护与只读返回 409，
未知 id 返回 404，宿主服务不可用返回 503）。

已落地（P1，连接稳定性）：`connection`（需 **viewer**，轻量已认证探测，校验设备凭据、签名时钟与 E2EE 信封；旧宿主无此路由时客户端回退到 `sessions`）、`connection/rehandshake`（需 **viewer**，POST，重新鉴权并返回服务器时间；无业务副作用）。

已落地（P2，会话模式）：`agent-presets`（需 **viewer**，读取 Agent 预设清单，内置模式解析中文名称与说明，
不可用预设只标 `available: false`，不下发诊断文本；宿主无预设服务返回 `unavailable: true`）、
`sessions/{id}/mode`（需 **admin**，请求 `{agentPreset}`，仅允许第一回合前切换；会话已开始返回
`409 mode-locked`，未知/不可用预设返回 `404 mode-not-found`，会话不存在返回 404，服务缺失返回
`503 modes-unavailable`）。`POST /sessions` 已支持可选 `agentPreset`，列表/摘要行携带 `agentPreset` 与 `blank`。
`capabilities.features` 新增 `agentPresets` 供客户端协商。

仍保留：`queue`、`push`。

未实现的路径在 v1 下保留命名空间；实现前不得由 App 调用，宿主应返回 `not-found` 而不是 501。
