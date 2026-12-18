# DeepSeek Harness 插件开发文档

> **定位（2026-12-16）**：v2 契约与端点参考。原“薄 fork”集成路线（[`DeepSeek-Harness-插件集成方案-v4.md`](DeepSeek-Harness-插件集成方案-v4.md)）未采用；现行宿主形态与边界以 [`DeepSeek-Harness-插件与APK总体规格书.md`](../spec/DeepSeek-Harness-插件与APK总体规格书.md) 为准。

> **基座：`WNLUO/dsh-mobile-plugin` 0.5.x（上游参考）**
> **客户端：自研 APK `dev.dsh.mobile`（Flutter + Kotlin），走 v2 协议**
> **做法：当前为独立 `host-plugin/`（`dsh-mobile-gateway`），v2-only；下文“并入上游 v1 子模块”的描述已废弃**
>
> 本机检出：`/path/to/dsh-outer-link`（二改版 `dsh-outer-link` 0.5.177，协议身份保持 `dsh-mobile-plugin`）
> v2 参考实现：`/path/to/dsh-mobile/host-plugin`（`dsh-mobile-gateway`）
> 契约：`/path/to/dsh-mobile/contract/PROTOCOL.md`

---

## 0. 目标与最终形态

一个插件、两套协议、两类客户端：

```
                    ┌──────────────── dsh-mobile-plugin（宿主内）────────────────┐
官方 App ── v1 ────▶ │ /api/mobile/v1/*   上游原有：会话、事件流、配对、扩展页      │
                    │                                                            │
自研 APK ── v2 ────▶ │ /api/mobile/v1/*   新增子模块：配对、设备作用域、SSE、审批  │
                    │                                                            │
                    │ 共用：Cordis 生命周期、会话控制器、宿主事件、线路、mDNS    │
                    └────────────────────────────────────────────────────────────┘
```

三条不可动摇的约束：

1. **APK 不改**：它已经实现了 v2 的配对、信封、签名、SSE、Bridge；宿主必须按 `contract/` 提供它认识的东西。
2. **v1 不拆**：官方 App、扩展页、上游线路照旧工作；v2 只新增前缀，不修改 v1 的响应。
3. **两套协议不共用状态**：配对票据、设备凭据、作用域、SSE 帧格式各自独立；只在 `instanceId`、会话投影、宿主事件上共用。

---

## 1. 为什么不能直接互通

| | 上游 v1 | 自研 v2 |
|---|---|---|
| 基址 | `/api/mobile/v1` | `/api/mobile/v1` |
| 配对二维码 | `dshpair://v1?data=<URI-encoded JSON>` | 同 scheme，`data=<base64url JSON>`，含 `proto:1` |
| 配对密钥 | `pairKey = HKDF(ticket, salt=instanceId, info="dsh-pair-v2")` | 同算法，但票据/实例号来自 v2 自己的票据表 |
| 凭据 | T1（token/cookie/设备凭据合一） | 每设备凭据 + `deviceKey` 派生签名 |
| 请求保护 | 加密信封 | 加密信封 + HMAC 签名 + 时间窗 + nonce |
| 权限 | 配对档位（full 等） | `viewer` < `operator` < `admin` |
| 会话流 | `/events/stream`、`/session/stream` | `/sessions/{id}/stream`，每帧独立信封 + `frameSeq` |
| 客户端 | 官方 App | 自研 APK |

由此得出三件事，**不能省**：

- **二维码必须分两张**：同一张码不可能既被 URI-decode 又被 base64url-decode；官方 App 扫 v2 码会报错，APK 扫 v1 码也会报错。
- **凭据必须分两套**：LAN proxy/中转按 v1 凭据鉴权；v2 请求带的是 `X-Dsh-Device-Credential` + 签名，v1 那层不认识。
- **事件必须分两套**：v1 的 SSE 帧是它自己的形状；v2 每帧是独立信封，AAD 带 `frameSeq`。共用一个流会把两边都弄坏。

---

## 2. 集成架构：v2 作为插件内的子模块

### 2.1 目录布局

把 `host-plugin/src/` 整体搬进上游插件，作为独立子目录，**不要**散落进 `lib/mobile/`：

```
dsh-mobile-plugin/
├── lib/
│   ├── impl.js                 # 装配点：挂 v1 路由之后，再挂 v2
│   ├── routes/mobile-api.js    # v1（不动）
│   ├── mobile/                 # v1 投影/审批/扩展（不动）
│   └── mobile-v1/              # 新增
│       ├── index.js            # registerV2Routes(...)
│       ├── routes.js           # /api/mobile/v1/*
│       ├── auth.js
│       ├── store.js            # devices.json / pairing.json
│       ├── pairing.js
│       ├── sessions.js
│       ├── project.js
│       ├── interactions.js
│       ├── discovery.js        # _dsh-v2._tcp
│       └── vendor/e2ee*.cjs    # 与 host-plugin 相同的算法副本
```

命名空间隔离的好处：v1 升级不会碰 v2，v2 也可以单独开关/回滚。

### 2.2 装配点

`lib/impl.js` 里已经有：

```js
mount('移动端路由', () => registerMobileRoutes({ registerRoute, ... }))
```

在它后面加一行（位置很关键：`registerRoute`、`mount`、`warn`、`state` 都已在作用域里）：

```js
const { registerV2Routes } = require('./mobile-v1/index.js')

mount('v2 网关', () => registerV2Routes({
  ctx,
  registerRoute,
  warn,
  getInstanceId: () => state.instanceId,
  getInstanceName: () => state.name,
  getLanPort: () => lanPortInUse(),
  safeLanCandidates: (port) => phoneCandidates(
    withPublicIpv4Fallback(advertisedCandidates(port), port),
    { preferred: state.preferredLanAddress, manual: state.manualLanUrl },
  ),
}))
```

注意：

- `mount()` 会捕获单条装配失败，不会带走整棵 fiber；v2 出问题最多是 v2 路由 404，v1 照常。
- `registerRoute` 已经包了 `ctx.effect` 和“重复路径只丢这一条”；v2 内部不要再包一层 `ctx.effect`，否则重复注册会被吞两次。
- **不要**把 v2 的路由交给 v1 的 `guarded`。v1 的 `guarded` 验的是 T1 凭据；v2 有自己的 `authenticate()`。

### 2.3 路由注册

v2 的 handler 是 `(req, res)`；`registerRoute` 只是把路由对象交给 `ctx.webServer.register`，不会改写签名：

```js
// lib/mobile-v1/index.js
function registerV2Routes({ ctx, registerRoute, warn, getInstanceId, getInstanceName, getLanPort, safeLanCandidates }) {
  const config = normalizeConfig({
    instanceId: getInstanceId(),
    instanceName: getInstanceName(),
  })

  const register = (route) => registerRoute({
    ...route,
    auth: 'anonymous',          // 身份由 v2 自己在 handler 里验
  })

  registerRoutes({ ctx, config, register, warn })
  installInteractionAnswerers(ctx)
  startDiscovery({ ctx, config, getLanPort, safeLanCandidates, warn })
}
```

为什么统一 `auth: 'anonymous'`：手机没有桌面浏览器的 Peer，宿主 webServer 对未声明 `auth` 的路由按 `required` 处理；v1 代码里也是这么做的（`anonymousRoute`）。v2 的 `/health`、`/capabilities`、`/pair/claim` 本来就要匿名；其余端点由 `authenticate()` 验签。

### 2.4 配置、实例号、存储

| 项 | 取值 | 说明 |
|---|---|---|
| `basePath` | `/api/mobile/v1` | 固定；APK 的 `DshApi` 写死了这个前缀 |
| `instanceId` | **复用** `state.instanceId` | 与 v1 的二维码/线路/mDNS 保持同一台宿主身份 |
| `instanceName` | `state.name` | 手机显示名 |
| 配置覆盖 | `$DSH_HOME/storages/dsh-mobile-gateway/config.json` | 不想改上游 `apply(ctx)` 的签名，就把 v2 配置独立落盘 |
| 设备/票据 | `$DSH_HOME/storages/dsh-mobile-gateway/` | 与 v1 的凭据库分开；`0600`、原子写 |

**`instanceId` 复用是双刃剑**：

- 好处：v1/v2 指向同一台宿主，线路、显示名、排障都一致；
- 风险：上游有身份轮换（`identity-rotate`）。轮换后 v1 会重建身份，v2 记录里的 `instanceId`、旧票据、App 里保存的宿主身份都会与新的不一致（v2 验签本身不查 `instanceId`，旧设备仍能连，但配对/发现/显示会错位）。**轮换时必须清空 v2 票据**，并按产品决定是否让设备重新配对；或者给 v2 一个独立的 `instanceIdOverride`，代价是与 v1 的发现/显示不一致。

### 2.5 不碰 v1 的边界

- 不改 `lib/routes/mobile-api.js` 的任何响应；
- 不改 v1 的 `pairing-payload.cjs` / 二维码格式；
- 不改 v1 的凭据库、权限档位、设备表；
- 不把 v2 的 SSE 帧混进 `/api/mobile/v1/events/stream`；
- v2 的审批钩子必须 `next()`，不能吞掉 v1 已经处理的请求。

---

## 3. v2 模块移植清单

从 `host-plugin/src/` 搬过来，按下面的差异改：

| 文件 | 直接复用 | 要改 |
|---|---|---|
| `routes.js` | 路由表、`guard`、`readJson` | 用传入的 `register` 而不是 `ctx.effect(...register)`；`base` 从 config |
| `auth.js` | 验签/解密 | 无 |
| `store.js` | 设备/票据、原子写 | 路径保持 `storages/dsh-mobile-gateway/`；`dshHome()` 复用上游的 |
| `pairing.js` | 票据签发/claim | 增加一个 **v2 二维码生成器**（见第 5 章） |
| `sessions.js` | 会话列表/历史/流/输入 | `controllerOf(ctx)` 要确认在上游的隔离 ctx 里能拿到 `sessionController` |
| `project.js` | 投影 | 无 |
| `interactions.js` | 审批/提问 waterfall | 与 v1 的钩子共存（见第 6 章） |
| `discovery.js` | `_dsh-v2._tcp` | 地址/端口改用 `safeLanCandidates` / `getLanPort`，不要直接用 `ctx.webServer.host` |
| `vendor/e2ee*.cjs` | 算法 | 与 APK 的 `E2ee.kt` 逐字节一致 |

### 3.1 先确认 `sessionController`

v2 的会话投影只依赖：

```js
const controller = ctx.get('sessionController')
```

上游的 `ctx` 在 `apply` 里被 `ctx.isolate('apiProxy')` 过；isolate 只隔离服务命名空间，父级服务仍应可见。但在旧宿主/无头组合里可能没有这个服务。处理方式：

- 能拿到：直接用；
- 拿不到：v2 的 `/sessions*` 返回 `503 host-error`，其余端点（health/capabilities/pairing/devices）照常；
- 不要为了它把整个插件的 `inject` 加上 `sessionController`，否则 v2 会跟着整行 PENDING。

写一条集成测试钉住：`controllerOf(ctx)` 为 `null` 时，`/sessions` 是 503 而不是崩溃。

### 3.2 算法副本

`vendor/e2ee*.cjs` 与 APK 的 `E2ee.kt` 是同一套字节口径。**不要**在合并时“顺手优化”：

- HKDF info、AAD 字符串、nonce 排布、base64 标准/URL 变体，差一个字符就全部 401；
- 契约的测试向量（`test/e2ee-vectors.json`）与 APK 的单测必须同时绿；
- v1 的 E2EE 与 v2 的不是同一套，别互相引用。

---

## 4. 传输层：让 v2 真的能到插件

APK 现在能直连宿主，也能走线路。把 v2 挂进插件之后，**每条线路都要单独确认它是否放行 `/api/mobile/v1`**。

### 4.1 直连宿主 web 端口

最省事的一条：APK 直接打 `http://<host>:<webPort>/api/mobile/v1`。

前提：

- 宿主 web 服务绑定到局域网地址（不是 `127.0.0.1`）；
- DeepSeek Harness 的 Host 检查放行该地址（`--trusted-host` 或等价配置）；
- 防火墙放行端口。

开发期就是这条：`adb reverse tcp:3090 tcp:3090` + `http://127.0.0.1:3090`。

### 4.2 LAN proxy 旁路（关键）

上游的手机通常连的是 sidecar 的局域网入口（`lan-proxy.js`），不是宿主 web 端口。这个入口在转发前会做 **v1 鉴权**：

```js
const auth = authOutcome(req)
if (!auth.ok) { … 401/404 … }
proxyToUpstream(req, res)
```

v2 请求带的是 `X-Dsh-Device-Credential` + 签名，`authOutcome` 不认识，会被挡在门外。必须在鉴权**之前**加一条透明旁路：

```js
// lib/relay/lan-proxy.js，handleRequest 里、authOutcome 之前
if (url.pathname === '/api/mobile/v1' || url.pathname.startsWith('/api/mobile/v1/')) {
  proxyToUpstream(req, res, { snapshot: false })   // ← 必须跳过镜像快照
  return
}
```

两个细节：

1. **跳过快照**。`proxyToUpstream` 对 GET 会先查 `readSnapshot`；v2 的 GET 如果命中 v1 的镜像缓存，会拿到明文/旧数据，甚至绕过 v2 鉴权。给函数加一个 `{ snapshot: false }` 选项，或在旁路里直接走裸转发。
2. **不改写请求**。v2 的签名覆盖方法、路径、查询串、时间戳、nonce、**线上原样 body**；代理只要重写 body、增删头、改查询串，签名就废。旁路必须原样转发，包括 `x-dsh-*` 头。

SSE 的上限（`maxUpstreamSse`）会把 v2 流一起计数；如果 APK 同时开多个会话流，确认上限够用，或给 v2 单独计数。

### 4.3 中转 / 隧道

上游的 Cloudflare / FRP / relay 最终都落到同一台宿主入口。逐个确认：

- 转发的是 **LAN proxy** 还是 **web 端口**？
  - 前者：4.2 的旁路覆盖；
  - 后者：v2 直接可用。
- 隧道是否缓冲响应？SSE 需要 `X-Accel-Buffering: no`、不压缩、及时 flush；
- 隧道是否改写 Host/Origin？v2 的签名不含 Host，但宿主的 Host 检查可能拦；必要时把隧道域名加进 trusted hosts。

验证方法：`curl` 一条 v2 health 穿过隧道，再看 `capabilities` 与一条 SSE 是否能持续收到心跳。

### 4.4 mDNS：两套服务类型

- v1：`_dsh-mobile._tcp`（上游已有，不动）；
- v2：`_dsh-v2._tcp`（新增，APK 的 `LanDiscovery` 只认这个）。

v2 的 TXT：

| 键 | 值 |
|---|---|
| `proto` | `2` |
| `instance` | `state.instanceId` |
| `path` | `/api/mobile/v1` |
| `name` | `state.name` |

地址/端口不要用 `ctx.webServer.host/port` 直接填：无头宿主里 web 服务在回环上，手机连不上。用上游的候选策略（候选是 `{ url, … }`，从 URL 里取 host/port）：

```js
const candidates = safeLanCandidates(getLanPort())       // [{ url: 'http://192.168.1.5:51887', … }]
const parsed = candidates[0]?.url ? new URL(candidates[0].url) : null
const address = parsed?.hostname.replace(/^\[|\]$/g, '') // IPv6 去掉方括号
const port = parsed ? Number(parsed.port) : 0
if (address && port) startDiscovery({ address, port, ... })
```

如果手机走的是 LAN proxy，广播的必须是 **LAN proxy 的地址和端口**（v2 旁路已经放行）；如果手机直连 web 端口，就广播 web 端口。二选一，别广播一个拨不通的地址。

同样：绑定回环时跳过广播，只打一行日志。

### 4.5 P2P

APK 现有的 P2P 是 WebRTC → 我们的 Go 网关（`gateway/rtc.go`），不是上游的 `lib/p2p`。两条路：

- **推荐（先跑通）**：v2 继续走「直连 / LAN proxy / 隧道」；P2P 仍由 Go 网关提供，作为一条独立线路。上游的 `lib/p2p` 不参与 v2。
- **以后合并**：把 Go 的 `/rtc/ws` 与隧道并进上游 sidecar；但这是传输层工程，不要和“把 v2 路由挂进来”混在一个里程碑。

无论哪条，**P2P 隧道里的请求仍然是 v2 信封 + 签名**，代理只搬运字节；本地代理地址必须是 `127.0.0.1`（IPv4），不要用 `InetAddress.getLoopbackAddress()`（可能得到 `::1`）。

---

## 5. 配对与身份

### 5.1 v2 票据与二维码

v2 需要自己的票据表（120s、一次性、绑定 `instanceId`）。生成二维码时必须是 APK 认识的形状：

```js
// lib/mobile-v1/pairing.js
const payload = {
  v: 1,
  proto: 2,
  instanceId,                                  // 与 v1 同一个
  ticket: b64url(randomBytes(32)),
  ...(urls.length > 0 ? { urls } : {}),        // APK 会全部存成 altUrls
  ...(instanceName ? { name: instanceName } : {}),
}
const uri = `dshpair://v1?data=${Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url')}`
```

与 v1 的区别：

- v1：`data=<encodeURIComponent(JSON.stringify(payload))>`，载荷有 `type`、`version`、`code`、`relayUrl`、`lanUrls`；
- v2：`data=<base64url(JSON)>`，载荷有 `v`、`proto:1`、`ticket`、`urls`。

**两张码分开展示**：面板/CLI 给 v1 一张、v2 一张（或一个“给自研 App”开关）。不要把两张码拼成一张——扫错的那一端只会得到解码失败。

### 5.2 device store 与作用域

- v2 设备库独立：`devices.json`，凭据只存 SHA-256，`deviceKey` 保留用于验签；
- 作用域：`viewer` / `operator` / `admin`，新设备默认 `operator`；
- 与 v1 的权限档位**不映射**：v1 的 full 不等于 v2 的 admin；v2 的 admin 也不改 v1 的档位；
- 撤销只在各自的设备库里生效。**同时撤销两台**是产品问题，不是代码自动同步。

### 5.3 身份轮换

上游轮换 `instanceId` 时：

- v1 自己会处理；
- v2 同步清空 `pairing.json`（旧票据按 `instanceId` 绑定，轮换后本来就解不开）；
- 已配对设备是否一起失效由产品决定：v2 验签不查 `instanceId`，旧 `devices.json` 里的设备仍能通过签名；但 App 里保存的宿主身份会与新的不一致。要“换身份就重配”，就一并清 `devices.json` 并让 App 回配对页；
- 如果不希望联动，给 v2 配一个独立的 `instanceIdOverride`，代价是 mDNS/显示名与 v1 不一致。

---

## 6. 会话、SSE、审批共存

### 6.1 会话投影

v2 的 `sessions.js` / `project.js` 直接读 `sessionController`，与 v1 的投影互不影响：

- v1 可以继续用它的 `apiProxy` / host bridge；
- v2 只读控制器，不写会话状态；
- 两边各自维护自己的水位（v1 的 seq 与 v2 的 seq 不是同一个东西）。

### 6.2 SSE

v2 的 `/sessions/{id}/stream`：

- 每帧独立信封，AAD 带 `frameSeq`；
- 15s 心跳；
- 断开时清订阅；
- 设备撤销后主动关流（当前 `host-plugin` 未实现，合并时补上：`dropDeviceStreams` 已有现成机制，复用）。

### 6.3 审批/提问：两个钩子

上游 v1 已经挂了审批/提问；v2 再加一个：

```js
ctx.on('approval/request', (event, next) => answerApproval(event, next), { prepend: true })
ctx.on('user-questions/request', (event, next) => answerQuestion(event, next), { prepend: true })
```

规则：

- **只有该会话有打开的 v2 SSE** 时才参与作答；否则立刻 `next()`；
- 两边都出卡片时，先答的一方生效，另一边靠 `approval/resolved` / `question/resolved` 收卡；
- v2 的 `rpcId` 自己生成，不复用 v1 的 id；
- 加一条集成测试：v1 设备与 v2 设备同时在线，各自答一次，确认只结算一次、另一边收卡。

风险：上游的钩子可能在 v1 设备“在线”时就参与；如果它也总是先答，v2 的卡会永远收不到。合并时先把两边的参与条件对齐（都以“该客户端有打开的流”为准），再联调。

---

### 6.4 让插件内容出现在手机右抽屉

手机右抽屉的“插件内容”是**数据面**，不是浏览器 UI：

- **官方六区**（交付物/子智能体/共享任务/后台任务/计划与待办）由 `host-plugin/src/plugin-content.js` 直接从
  `deliverables/presented`、`subagentCatalog`/`subagentTiming`、`agentTeam`、`ctx.jobs`、`todos`/`plan` 组装，
  插件无需改代码；计划区读会话 projection 的 `todos`（`{content,status}`）与 `plan`（`{active,pending}`）；
- **第三方回退**：插件只要在会话 projection 里写入带 `wire` 的键，宿主就把未知键作为
  “其他插件数据”下发给手机（脱敏、限长、只读 JSON）。键名不要命中
  `token|secret|key|password|credential|authorization|cookie`，否则值会被整体隐藏；
- **可选**：持久事件 `plugin:<plugin>/<type>` 也能进入回退，但默认关闭，需要宿主在
  `cordis.yml` 里设置 `pluginContent.pluginRecords: true` 才上报——写事件前先确认内存/审计成本；
- **不要**依赖 slot 注册的 React 面板在手机上出现。手机没有逐面板深链；需要原样显示浏览器面板
  只能由主人显式配置 `webUi.url`，用实验 Web 面板打开完整 Web UI。

返回给手机的行必须可 JSON 序列化且不带凭据；后台任务请通过宿主的 `ctx.jobs` 登记（手机按
`owner === sessionId` 过滤），这样输出读取与停止按钮才能工作。

## 7. APK 侧确认清单（不改代码）

插件要满足这些，APK 才能原样工作：

| APK 的行为 | 插件必须提供 |
|---|---|
| 配对前 `GET /capabilities`，要求 `proto === 2` | v2 capabilities 必须在配对前可匿名访问 |
| `PairingUri.parse` 接受 `dshpair://v1?data=<base64url>` | v2 二维码用 base64url JSON，不是 URI-encoded |
| `DshApi` 全部路径 `/api/mobile/v1/...` | 前缀必须逐字一致，不能改成 `/v2/mobile` |
| 请求带 `x-dsh-device-credential` / `x-dsh-key-id` / `x-dsh-ts` / `x-dsh-nonce` / `x-dsh-sig` | LAN proxy/隧道必须原样转发，不能改写 body/查询串 |
| 响应按信封解 | v2 路由必须用 `reply()` 加密；错误可以是明文 |
| SSE 每帧独立信封 + `frameSeq` | 不能用 v1 的 SSE 帧格式 |
| 设备撤销后下一请求 401 | v2 store 撤销即时生效 |
| 多线路 `altUrls` + health 探测 | `/health` 必须匿名、快速、无副作用 |
| `instanceId` 参与配对密钥派生与 AAD（`derivePairKey(ticket, instanceId)`） | 配对后必须稳定；轮换会让未用票据解不开，需重新配对 |

APK 当前**不读** `features` / `minApp` / `contract`，所以不能靠这些字段做兼容门控；新增能力必须同版发 APK。

---

## 8. 测试与验收

### 8.1 分层

```sh
# v2 契约
python3 contract/validate.py

# v2 网关单测（搬进上游后仍保留）
node --test test/mobile-v1/*.test.js

# 上游回归（v1 不能坏）
node --test --test-concurrency=1 test/*.test.cjs

# APK
cd android && ./gradlew :core:net:testDebugUnitTest :app:testDebugUnitTest -PskipDependencyChecks=true
cd flutter_ui && flutter test
```

### 8.2 合并后的真实链路

```sh
# 1) 起宿主（桌面或 host.js），确认 v1 与 v2 都在
curl -s http://127.0.0.1:3080/api/mobile/v1/health
curl -s http://127.0.0.1:3080/api/mobile/v1/health
curl -s http://127.0.0.1:3080/api/mobile/v1/capabilities

# 2) 生成 v2 二维码并用 CLI 走一遍
node tools/pair-v1.mjs new --instance <id> --url http://127.0.0.1:3080
node tools/pair-v1.mjs claim --uri '<dshpair://…>' --base http://127.0.0.1:3080
node tools/pair-v1.mjs sessions --creds /tmp/v2.json
node tools/pair-v1.mjs stream --creds /tmp/v2.json --session <id> --frames 3

# 3) 走 LAN proxy
curl -s http://<LAN>:<sidecarPort>/api/mobile/v1/health
# 4) 走隧道/中转（如果启用）
```

### 8.3 验收清单

- [ ] v1 官方 App / CLI：配对、会话、事件流照旧；
- [ ] v2 APK：扫码/深链配对、列表、发送、流式、审批/提问、设备管理；
- [ ] 两条协议同时在线：v1 与 v2 各自收卡、各自结算，互不吞；
- [ ] LAN proxy 放行 v2，且 **没有** 命中快照；
- [ ] 隧道/中转不改写 body，签名不失败；
- [ ] SSE 心跳、断线重连、缺口修复；
- [ ] 撤销 v2 设备后下一请求 401；
- [ ] 身份轮换后 v2 票据/设备行为符合设计；
- [ ] v1 的扩展页/官方 App 功能没有回归。

---

## 9. 安全

| 面 | 必须守住 |
|---|---|
| v2 旁路 | 只放行 `/api/mobile/v1/`；v2 handler 是唯一鉴权点，必须拒绝无签名/坏签名 |
| 快照 | v2 旁路必须跳过镜像快照，不能把 v1 缓存当 v2 响应 |
| body | 代理不得改写请求体/查询串；签名覆盖它们 |
| 凭据 | v2 设备库独立、`0600`、哈希存储；`deviceKey` 明文是已知缺口 |
| 作用域 | 服务端再判一次；v1 的 full 不自动等于 v2 admin |
| 双协议 | v1 的撤销不影响 v2，反之亦然；文档/UI 要说清楚 |
| 日志 | 不记正文、token、票据、deviceKey |

---

## 10. 故障速查

| 现象 | 最可能原因 | 处理 |
|---|---|---|
| APK 配对提示“宿主协议版本为 0/其它” | v2 没挂上；或连到了只跑 v1 的端口 | `curl /api/mobile/v1/capabilities`；查 `mount('v2 网关')` |
| 直连能用，走 LAN/隧道就 401/404 | LAN proxy 在 v2 鉴权前挡了 | 加 4.2 的前缀旁路 |
| 走隧道后签名全部失败 | 代理改写了 body/查询串/头 | 透明转发；不要重新序列化 JSON |
| v2 GET 返回 v1 的旧数据 | LAN proxy 命中了镜像快照 | 旁路加 `{ snapshot: false }` |
| SSE 没有帧/很快断 | 代理压缩、缓冲、超时 | `X-Accel-Buffering: no`、不压缩、关读超时 |
| 审批卡两边都出现但只有一边能答 | 两个钩子的参与条件不一致 | 都以“该客户端有打开的流”为准 |
| 手机先答，桌面卡不消失 | 上游没有撤销信号 | 已知边角；等到回合结束/手动关 |
| 重启后 v2 设备失效 | `instanceId` 轮换/未固定 | 固定或轮换时清 v2 票据 |
| v2 路由重复注册报错 | 上一代 fiber 没卸干净 | 交给 `registerRoute` 的 mount 捕获；确认没有双重 `ctx.effect` |
| 官方 App 扫了 v2 码 | 两张码混用 | 面板分开显示，标注“自研 App” |
| APK 扫了 v1 码 | 同上 | 同上 |

---

## 11. 附录

### A. 与上游 v1 / 扩展页的关系

- v1 继续服务官方 App、扩展页、线路；本文不改它；
- 自研 APK **不支持**扩展页（没有 WebView 扩展运行时），所以不要给 APK 设计 `dshMobileExtensions`；
- 两套设备库、两套二维码、两套 SSE；共享的是宿主进程、会话控制器、线路和 mDNS 策略；
- 如果只想服务自研 APK，可以后续再裁剪 v1；先把两套跑通，别一开始就删。

### B. v2 端点速查

| 方法 | 路径 | 鉴权 |
|---|---|---|
| GET/HEAD | `/health` | 匿名 |
| GET/HEAD | `/capabilities` | 匿名 |
| POST | `/pair/claim` | 匿名（一次性票据） |
| GET | `/sessions` | 设备 ≥ viewer |
| POST | `/sessions` | 设备 = admin |
| GET | `/sessions/{id}` | 设备 ≥ viewer |
| GET | `/sessions/{id}/messages` | 设备 ≥ viewer |
| GET | `/sessions/{id}/stream` | 设备 ≥ viewer |
| POST | `/sessions/{id}/prompt` | 设备 ≥ operator |
| POST | `/sessions/{id}/cancel` | 设备 ≥ operator |
| POST | `/approvals/{rpcId}` | 设备 ≥ operator |
| POST | `/questions/{rpcId}` | 设备 ≥ operator |
| GET | `/devices` | 设备 ≥ operator |
| PATCH/DELETE | `/devices/{id}` | 见作用域规则 |

### C. 参考索引

| 主题 | 文件 |
|---|---|
| v2 参考实现 | `/path/to/dsh-mobile/host-plugin/src/*` |
| v2 契约 | `/path/to/dsh-mobile/contract/PROTOCOL.md` |
| 上游装配 | `dsh-mobile-plugin/lib/impl.js`（`mount('移动端路由')` 附近） |
| 上游 v1 路由 | `dsh-mobile-plugin/lib/routes/mobile-api.js` |
| LAN proxy | `dsh-mobile-plugin/lib/relay/lan-proxy.js`（`proxyToUpstream` / `authOutcome`） |
| 线路候选 | `dsh-mobile-plugin/lib/relay/lan-network.cjs`（`advertisedCandidates`） |
| 上游配对 | `dsh-mobile-plugin/lib/relay/pairing-payload.cjs`、`lib/mobile/pairing.js` |
| 上游扩展 | `dsh-mobile-plugin/lib/mobile/extensions.js`、`third-party-extensions.js` |
| APK 客户端 | `/path/to/dsh-mobile/android/core/net/.../DshApi.kt` |
| APK 状态 | `/path/to/dsh-mobile/android/app/.../SessionRepository.kt` |
| APK 桥 | `/path/to/dsh-mobile/android/app/.../bridge/DshBridge.kt` |

### D. 术语

| 术语 | 含义 |
|---|---|
| v1 / v2 | 两套移动协议；前缀、凭据、事件格式都不同 |
| T1 凭据 | v1 的每设备凭据（token/cookie/设备凭据合一） |
| v2 设备凭据 | 每请求签名所用的凭据，配 `deviceKey` 派生 `up/down/sig` |
| 信封 | AES-256-GCM 加密的应用层载荷 |
| 水位 / seq | 会话事件序号；两边各自维护 |
| baseline | v2 SSE 建立时的完整水位快照 |
| LAN proxy | 上游 sidecar 的局域网入口；v2 必须旁路放行 |
| 镜像快照 | LAN proxy 对 v1 GET 的本地缓存；v2 必须跳过 |

---

## 12. 一页纸

1. **一个插件、两套协议**：v1 原样保留，v2 作为 `lib/mobile-v1/` 子模块挂进去；APK 不改。
2. **装配点**：`impl.js` 的 `mount('移动端路由')` 之后，再 `mount('v2 网关', registerV2Routes(...))`。
3. **v2 路由用 `registerRoute` + `auth:'anonymous'`**，身份由 v2 自己的 `authenticate()` 验；不要再套 v1 的 `guarded`。
4. **`instanceId` 复用 `state.instanceId`**；身份轮换时同步清 v2 票据/设备，或给 v2 独立实例号。
5. **LAN proxy 必须在 v1 鉴权前旁路 `/api/mobile/v1/`**，并**跳过镜像快照**；body/头原样转发，否则签名必挂。
6. **两张二维码**：v1 是 URI-encoded JSON，v2 是 base64url JSON；不能混用。
7. **两套设备库/作用域**：v1 的 full 不等于 v2 的 admin；撤销互不联动。
8. **审批/提问两个钩子**：只在各自客户端有打开的流时参与，其余时刻 `next()`。
9. **mDNS 两套服务类型**：`_dsh-mobile._tcp` 与 `_dsh-v2._tcp`；v2 广播手机真正能拨到的地址。
10. **验收先 v1 回归、再 v2 全链路、最后两条协议同时在线**。
