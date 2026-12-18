# DeepSeek Harness 插件集成方案 v4

> **⚠️ 历史参考 → 已重启采用（2026-12-16 改判）**：用户决定“转向上游，引入，立项”，废止原独立插件路线作为目标并立项 **P-04 上游架构迁移**。本方案的“薄 fork 上游 + `lib/mobile-v1/` + v1/v2 共存 + adopt 四门”路线**重新作为上游结构参考**；但具体基线版本（本文参考 0.5.177）与实现细节须在 P-04 M0 按《[`DeepSeek-Harness-规格增补条文.md`](../spec/DeepSeek-Harness-规格增补条文.md)》重新核对锁定，目标与阶段以 [`DeepSeek-Harness-上游架构迁移立项书.md`](../plan/DeepSeek-Harness-上游架构迁移立项书.md) 和总纲 v2.0 为准。
>
> 基线（仅旧参考）：WNLUO/dsh-mobile-plugin（npm `dsh-outer-link`）**0.5.177**，MIT。
> 本文取代 `DeepSeek-Harness-插件开发文档.md` 里与 v4 冲突的结论（尤其是"P2P 留在 Go 网关"），
> 被取代处见 §14。移动端 v4 传输设计见 `DeepSeek-Harness-移动端开发方案.md` v4.x。
>
> 一句话：**不另造外壳，把我们的 v2 网关作为上游插件的"一代实现"里的子模块
> `lib/mobile-v1/` 装进去；v1 原样保留，v2 的路由、存储、二维码、SSE、mDNS 全部独立；
> 长活传输通过上游通用的 `dshMobileTransportExtraLines` 登记表交给外壳托管。**

---

## 0. 结论摘要

1. **形态**：fork 上游包做宿主侧底座（薄分支），v2 以 `lib/mobile-v1/` 子目录随代发布。
   不改 `lib/shell/*`，只改 `lib/impl.js` 的装配点和 `lib/relay/lan-proxy.js` 的一个旁路。
2. **v1 不动**：官方 App、旧配对二维码、旧 device store、旧 SSE、旧审批钩子全部保持；
   两套协议只在"会话投影"和"宿主服务"上有交集。
3. **长活资源归外壳**：`mobile-ingress`、`cloudflare`、`rtc`（werift 主机实例）、
   `_dsh-v2._tcp` 广播都走 `dshMobileTransportExtraLines.adopt()`，按指纹沿用/重建，
   换代不断监听、不断隧道。**禁止在 `apply` 里直接 `listen`/`spawn`。**
4. **路由走蓝绿分发表**：v2 全部 `ctx.webServer.register/registerUpgrade`，`auth:'anonymous'`
   （凭据校验在 handler 内），换代原子切换、无 404 空窗。
5. **线路模型不变**：`Line{url,name,transport,source}`，宿主只读线路由 v2 capabilities 下发；
   v1 自己的线路清单不合并、不互改。
6. **tsnet 仍在 APK**：宿主侧没有 Go、没有 VpnService；宿主只负责发布可达的线路地址。
   Cloudflare 保留，quick/named 都由宿主管理，token 不出宿主。

---

## 1. 上游事实核对（0.5.177）

| 事实 | 位置 | 对我们的约束 |
|---|---|---|
| 稳定外壳 = `lib/shell/*` + `lib/http/routing.js` + 少量 `lib/shared/*`，启动冻结 | `docs/update-continuity.md` | 改外壳要重启 DeepSeek Harness；我们的 diff 必须留在"代"里 |
| 代 = `lib/impl.js`，可热换；路由/线路实现/业务都在代里 | 同上 | v2 代码放代里才能热更 |
| 蓝绿：代注册的路由进 staging，提交时原子切 live；失败回滚旧代 | `lib/shell/runtime.js` `beginActivation/registerRoute` | v2 路由不能绕过 `ctx.webServer.register` |
| 分派器保留 `auth` 等字段 | `lib/shell/runtime.js:141` | v2 的 `auth:'anonymous'` 不会被宿主准入挡掉 |
| 稳定外壳向代提供 `shellApiVersion`（当前 1）与 `shellCapabilities` | `lib/index.js:198`、`lib/shell/runtime.js:29` | 新代可在旧外壳上降级，不因外壳旧而崩 |
| 新增可选线路：代里 `adopt({name,fingerprint,providers,mount})`，同指纹沿用、变了重建 | `lib/shell/transport-host.js:327`、`lib/shell/optional-lines.js` | ingress/CF/mDNS/RTC 按这个契约托管，**加线路不用改外壳** |
| 新增传输必须挂 `transport-host.js`，不许挂 `apply` | `docs/update-continuity.md` | v2 常驻资源一律 adopt，不直接建 |
| 路线注册：`register(route)` / `registerUpgrade(route)`，`kind` 由宿主解释 | `lib/routes/mobile-api.js` | v2 的 `kind:'exact'/'prefix'` 原样保留 |
| LAN proxy 在 v1 鉴权前放行少数路径（health、pair），其余要 token | `lib/relay/lan-proxy.js:1168–1210` | v2 必须在 `authOutcome` 之前旁路，否则全部 401 |
| v1 与 v2 是两代协议，但**同一进程、同一 webServer** | 源码 | 端口、Host 校验、路由前缀必须错开 |
| 包是 MIT，`engines.dsh >=0.2.0-0`；Node 要求见 `host-compat.md`（≥24.22.3 或 ≥26.13.1） | `package.json` | fork 可发布；我们的 `engines.node` 要抬到同一档 |

> 结论：上游已经把"更新不断"的骨架做好了。我们只需要按它的形状把 v2 装进"代"，
> 并把常驻资源登记进外壳。自己再造一套外壳没有收益。

---

## 2. 集成形态：三个选项与取舍

| 选项 | 做法 | 优点 | 代价 | 结论 |
|---|---|---|---|---|
| A 独立共装 | 保留现在的 `dsh-mobile-gateway`，与 `dsh-outer-link` 并列安装 | 版本完全独立，现有 57 个测试不动 | v2 路由/SSE 在插件热更时直接断；常驻 ingress/CF 无外壳托管；两套 mDNS/二维码/端口需要人工避让；蓝绿不覆盖 v2 | 备选（回退通道） |
| B 薄分支（推荐） | fork 上游 → 加 `lib/mobile-v1/` → `impl.js` 一行装配 | 路由蓝绿、常驻资源托管、v1 零改动、单包分发 | 需要跟上游版本同步；fork 的发布名要定 | **采用** |
| C 只依赖公开服务 | 独立插件，只 `adopt` 线路，路由自己挂 | 不改上游 | 只能拿到线路托管，拿不到路由蓝绿；v2 更新仍会断 SSE/RTC | 不采用 |

选 B 的理由：我们真正要的"稳"有两件事——**换代不掐断手机连接**、**不重复实现外壳**。
这两件只有"住进代里 + adopt 常驻资源"能同时满足。A/C 都能跑，但每次插件升级都会让
手机端的 SSE/RTC 断一次，和 v4 的目标相反。

**薄分支纪律**（写进 fork 的 CONTRIBUTING）：

- 只允许改：`lib/impl.js`（装配点）、`lib/relay/lan-proxy.js`（v2 旁路）、
  `package.json`（名称/版本/engines）、新增 `lib/mobile-v1/**` 与 `test/mobile-v1/**`、
  文档。**不改 `lib/shell/*`。**
- 上游同步：`git remote add upstream`，按 tag rebase；冲突面就是上面三个文件。
- 上游的 `test/assembly-layer.test.cjs`、`test/shell-boundary.test.cjs` 必须继续通过
  （它们钉着"装配层要小""外壳不许引业务"）。
- 上游的 `npm run release:check` 进 CI；我们的发布脚本先跑上游测试再跑 v2 测试。

发布名待定（`@dsh-mobile/link` 或 `dsh-mobile-link`），但**不能与 `dsh-outer-link` 同时装**：
两者都会提供 `dshMobilePluginRuntime`、都会占 LAN proxy 与 sidecar 端口。安装文档要写死
"先卸上游，再装本包"，并保留配置迁移脚本（`relay.json` 原样可用）。
唯一例外是选项 A 的回退包，它不提供这些服务，可以并存。

---

## 3. 目录与模块边界

```text
dsh-mobile-plugin/                  # fork；发布名待定
  lib/
    index.js                        # 上游稳定外壳（不改）
    impl.js                         # 上游装配层；只加 v2 装配（约 6 行）
    relay/…                         # 上游 v1 线路实现
    relay/lan-proxy.js              # + v2 旁路（约 25 行）
    mobile-v1/                      # ★ 我们的整棵子树（从 host-plugin/src 平移）
      index.js                      #   mountMobileV1(ctx, options) 唯一入口
      config.js                     #   DEFAULT_CONFIG + normalizeConfig（现有校验保留）
      config-store.js               #   ~/.dsh/mobile-v1.json（0600，原子写）
      routes.js                     #   health/capabilities/pair/claim/devices
      sessions.js project.js        #   会话投影、SSE、输入/取消
      interactions.js               #   审批/提问应答
      pairing.js auth.js store.js   #   v2 票据、签名、设备库
      http.js                       #   sendJson/sendError
      ingress.js                    #   mobile-ingress（改为 door 形态）
      cloudflare.js                 #   quick/named（改为 door 形态）
      discovery.js                  #   _dsh-v2._tcp（改为 door 形态）
      rtc/register.js rtc/host.js   #   werift 主机实例（door）+ 路由委托
      vendor/e2ee*.cjs              #   E2EE 原语副本（与向量测试同源）
      lines.js                      #   宿主线路计算（只读）
      panel.js                      #   localOnly 配对页 / 状态页
  test/
    mobile-v1/                      # 现有 v2 单测整体平移
```

边界规则：

- `lib/mobile-v1/` 只依赖 Node 标准库 + `ws` + `werift` + 宿主服务
  （`sessionController`、`webServer`、`dshMobileTransportExtraLines`），
  **不 require 上游 v1 的业务模块**（`relay/*`、`mobile/*`），避免两边一起坏。
- 反向也不允许：上游 v1 不 require `mobile-v1`。
- `impl.js` 里只有装配：读配置 → `mountMobileV1(ctx, { hostLines, instanceId })`。
- 现有 `host-plugin` 包保留为"独立回退实现"和 v2 代码的唯一上游；fork 用
  `git mv src lib/mobile-v1` 平移，测试一起搬，避免两份实现漂移。回退包与 fork 共用
  契约版本号 `CONTRACT`，由 CI 比对。

---

## 4. 装配契约

### 4.1 唯一挂载点

```js
// lib/impl.js（diff 约 6 行）
const { mountMobileV1 } = require('./mobile-v1')

// 在 v1 路由注册完之后
mountMobileV1(ctx, {
  // 宿主侧只提供"谁在跑"的事实，不把 v1 的线路模型塞给 v2
  instanceId: core.state?.instanceId ?? '',
  webPort: () => ctx.webServer.port,
})
```

`mountMobileV1` 内部：

```js
export function mountMobileV1(ctx, host) {
  const config = loadConfig()                    // mobile-v1.json + 默认值 + 校验
  if (!config.enabled) return                    // 默认关闭：不装就不会凭空多监听
  const lines = mountV2Lines(ctx, config)        // §5，adopt 进外壳
  registerV2Routes(ctx, config, lines)           // §4.2
  registerV2Upgrades(ctx, config, lines)         // /rtc/ws
  return { config, lines }
}
```

### 4.2 路由注册

全部走 `ctx.effect(() => ctx.webServer.register(...))`，形状与现在一致：

| 路径 | kind | auth | 说明 |
|---|---|---|---|
| `/api/mobile/v1/health` | exact | anonymous | 探活，回 contract/bffVersion |
| `/api/mobile/v1/capabilities` | exact | anonymous | 含 `lines`（宿主只读线路） |
| `/api/mobile/v1/pair/claim` | exact | anonymous | 密封配对请求，票据一次性 |
| `/api/mobile/v1/devices` | prefix | anonymous | handler 内验签 + 作用域 |
| `/api/mobile/v1/sessions` | prefix | anonymous | 列表/历史/发送/停止 |
| `/api/mobile/v1/approvals`、`/questions` | prefix | anonymous | 应答 |
| `/rtc/ws` | upgrade | anonymous | handler 先验设备凭据 |

要点：

- `auth:'anonymous'` 不是"不鉴权"，是"宿主准入层不认识 v2 设备凭据"，校验在 handler
  第一行完成（现状如此）。分派器会原样保留这个字段（`runtime.js:141`）。
- `kind:'prefix'` 的路由在分派表里按 `path` 字符串登记；一个前缀只登记一次，换代时
  staging 表原子替换，不撞 duplicate route。
- 路由 handler 里**不缓存** `ctx` 闭包以外的长活状态；设备库、票据、待办从 store 现读。

### 4.3 会话与 SSE

- 会话投影仍走 `ctx.get('sessionController')`，只读；不改 v1 的投影。
- SSE 路径 `/api/mobile/v1/sessions/stream`，帧格式、心跳、序号与 v4 契约一致；
  `Last-Event-ID`/`since` 重放由代内 `streamRegistry` 负责。**换代时这一条会续传一次**，
  与上游 v1 的已知限制同级（`docs/update-continuity.md` "SSE 事件流"）。
- 审批/提问：v2 只应答 `approvals`/`questions` 前缀；待办列表以 controller 的当前
  待办为准，不维护第二份"已回答"缓存，避免 v1 回答后 v2 卡片不消失。重复应答按
  `requestId` 幂等，controller 已处理时回 `409 conflict`（v1 同样）。
- 设备事件流 `/api/mobile/v1/events/stream` 与 v1 的 `/events/stream` 分开挂。

---

## 5. 长活资源：adopt 与门面

前提：这些资源**不能**在一代的 `apply` 里创建，否则每次热更都会停监听、断隧道。
统一走 `ctx.get('dshMobileTransportExtraLines')`。

```js
// lib/mobile-v1/lines.js
export function mountV2Lines(ctx, config, host) {
  const registry = ctx.get?.('dshMobileTransportExtraLines')
  if (!registry) {
    // 旧外壳：没有通用登记表。降级为"代内直建"，并在 capabilities 里标
    // restartRequiredForContinuity=true，提示重启 DeepSeek Harness 后恢复不断线。
    return directMount(ctx, config, host)
  }

  const ingress = registry.adopt({
    name: 'mobile-v1-ingress',
    fingerprint: hash({ host: config.ingress.host, port: config.ingress.port, base: config.basePath }),
    providers: {
      upstreamPort: () => host.webPort(),
      logger: () => ctx.logger,
    },
    mount: bag => createIngressDoor(bag, config),
  })

  const cloudflare = registry.adopt({
    name: 'mobile-v1-cloudflare',
    // token/hostname 进指纹：换隧道必须重建；同配置沿用，quick URL 不轮换
    fingerprint: hash({ mode: config.cloudflare.mode, token: config.cloudflare.token,
                        hostname: config.cloudflare.hostname, ingress: ingressUrl(config) }),
    providers: { ingressUrl: () => ingressUrl(config), logger: () => ctx.logger },
    mount: bag => createCloudflareDoor(bag, config),
  })

  const mdns = registry.adopt({
    name: 'mobile-v1-mdns',
    fingerprint: hash({ type: config.discovery.serviceType, address: config.discovery.address,
                        port: config.discovery.port, ttl: config.discovery.ttl }),
    providers: { port: () => host.webPort() },
    mount: bag => createDiscoveryDoor(bag, config),
  })

  // werift 主机实例：信令路由在代里，Peer/DataChannel 在门面里，换代不断已建连接
  const rtc = registry.adopt({
    name: 'mobile-v1-rtc',
    fingerprint: hash({ iceServers: config.rtc.iceServers, relayOnly: config.rtc.relayOnly }),
    providers: { upstream: () => `http://127.0.0.1:${host.webPort()}` },
    mount: bag => createRtcDoor(bag),
  })

  return { ingress, cloudflare, mdns, rtc, registry }
}
```

门面契约（照 `optional-lines.js`）：

- `mount(bag)` 返回 `{ start?, stop, status? }`；`status()` 必须同步、无副作用。
- 同指纹沿用：**不重连、不重开端口**，只刷新 `providers`（闭包别抓旧 ctx）。
- 指纹变化：先 `stop` 旧实例，再按新声明建。
- `bag.effect(fn)` 登记的资源随这条线路生命周期回收（重建/卸载一起撤）。
- v2 的配置热更（改端口、换 CF token）表现为**这一条线路短暂重连**，不是 DeepSeek Harness 重启。

资源归属表：

| 资源 | 归属 | 换代行为 | 备注 |
|---|---|---|---|
| mobile-ingress 监听 | adopt | 指纹不变 → 不断；变了 → 换端口重开 | 默认 `127.0.0.1:51887` |
| Cloudflare 子进程 | adopt | 同配置不断；换 token/模式 → 重建 | token 只在宿主内存/配置文件 |
| `_dsh-v2._tcp` 广播 | adopt | 同配置不断 | 与 v1 的 `_dsh-mobile._tcp` 并存 |
| werift Peer/DataChannel | adopt（RTC door） | 实例沿用，已有连接不断 | 信令路由由分发表切 |
| v2 SSE / 事件流 | 代 | 换代会续传一次 | 靠 `since`/`Last-Event-ID` 重放 |
| v2 device store / 票据 | 磁盘 + 代内缓存 | 新代重读磁盘 | 原子写；换代期间不做并发管理操作 |
| v2 面板/配对页 | 代（localOnly 路由） | 无状态 | 与 v1 面板并列 |

---

## 6. 线路模型

- v2 `capabilities.lines` 每次请求现算，来源只有三处：
  1. **ingress 的局域网地址**：仅当 `ingress.host` 是 `0.0.0.0` 或非回环地址时发布
     `http://<LAN IP>:<ingressPort>`；
  2. **Cloudflare**：quick 的 `https://*.trycloudflare.com` 或 named 的
     `https://<hostname>`，`source:'host'`，`transport:'http'`；
  3. **宿主自身 tailnet 地址**：仅当检测到 `tailscale0`/100.64.0.0/10 地址且
     ingress 监听在该接口上时发布 `http://100.x.y.z:<port>`；APK 的 tsnet 直接连它。
- 手机端的 `Lines.merge` 逻辑不变：`source=host` 只读、带锁、不可改名/删除/排序；
  用户自己添加的线路 `source=user`；配对串里的 `source=pair`。上限仍 16。
- 快隧道 URL 每次重建都会变——这是 Cloudflare 语义，不是 bug。`status()` 里带
  `rotates:true`，手机端不把它设为长期首选；named 隧道 URL 稳定。
- **v1 的 `providerLinesOf` 不并入 v2**：两套协议各自算各自的，避免"v1 停用后 v2 线路
  跟着消失"。反过来 v2 也不改 v1 的线路清单。
- 宿主线路不下发密钥：只有 URL、name、transport、source；CF token / Access 凭据永不出现。

---

## 7. 入口与传输

### 7.1 LAN proxy 旁路（必须）

`lib/relay/lan-proxy.js` 在 v1 鉴权前已有"放行 health/pair"的位置；v2 插在同一处：

```js
// 伪代码，位置在 authOutcome(req) 之前
const v2 = String(req.url || '').split('?')[0]
if (v2.startsWith(v2BasePath) || v2 === '/rtc/ws') {
  // 不给它换 v1 token，也不做 v1 快照；v2 自己在 handler 里验签
  return forward(req, res, { snapshot: false })
}
```

- 覆盖 HTTP 与 upgrade 两条路径（upgrade 在 `lan-proxy.js:684` 附近）。
- 不把 v1 的 `upstreamToken` 注入 v2 请求，两条信任域不混。
- 顺序必须早于 `authOutcome`，否则手机经 LAN/隧道进来的 v2 请求全部 401。

### 7.2 mobile-ingress

- 默认只监听 `127.0.0.1:51887`，只转发 `${basePath}/*` 与 `/rtc/ws`，其余 404；
  转发时把 `Host` 改写成回环 origin，DeepSeek Harness 的 `trustedHosts` 不用为每个公网域名加白。
- LAN / tailnet 线路需要发布时，把 `ingress.host` 显式改成 `0.0.0.0` 或对应接口地址；
  这是用户可见的"对外监听"开关，默认关。
- Cloudflare 只指向 ingress，不指向 3090 全量 Web UI。
- QUIC/HTTP2：cloudflared 到源站走 HTTP/1.1，SSE 不受影响；ingress 不缓冲响应。

### 7.3 Cloudflare

- quick：`cloudflared tunnel --url http://127.0.0.1:51887`，正则只认
  `https://[a-z0-9][a-z0-9-]*\.trycloudflare\.com`；解析不到就退避重试（1s→30s）。
- named：`cloudflared tunnel run --token <token>`，发布配置里的 hostname；
  token 只存 `mobile-v1.json`（0600），不进 status、不进二维码、不进日志。
- 默认关闭；两种模式都会把宿主暴露到公网，开启必须是一次显式配置动作。
- `cloudflared` 不存在时只告警，不阻塞 v2 其他线路。

### 7.4 tailnet（APK 侧，不改）

- APK 内 tsnet 用户态节点 + 本地 SOCKS5；宿主侧零改动。
- 宿主只负责把 `100.x` 地址作为 `source:'host'` 线路发布（可选）。
- 不做整机 VPN、不建 VpnService。

### 7.5 P2P（v4 与旧文档的差异）

- werift 主机在插件进程内，`/rtc/ws` 只做信令；DataChannel 里跑 v2 的 HTTP/SSE 帧。
- **不再需要 Go 网关**；旧文档 §4.5 的"P2P 留在 Go 网关"作废。
- RTC 实例进 adopt（`mobile-v1-rtc`），换代沿用，已建 Peer 不断；信令连接断则由手机
  按 5s 心跳/10s 重试重建。

---

## 8. 配对、身份与存储

- **两套票据、两套二维码、两套设备库**：
  - v1：`/api/mobile/v1/pair`，`_dsh-mobile._tcp`，v1 store；
  - v2：`/api/mobile/v1/pair/claim`，`_dsh-v2._tcp`，`~/.dsh/storages/dsh-mobile-v1/`。
- v2 目录：`devices.json`（凭据哈希、作用域、过期）、`pairing.json`（一次性票据，
  120s）、`identity.json`（实例号，若配置未指定）。原子写（tmp + rename），0600。
- 二维码载荷：`dshpair://` + base64url(JSON{ticket, urls, instanceId, proto:1})；
  CLI `tools/pair-v1.mjs` 与 localOnly 面板页 `/__mobile_v1/pair` 共用同一个拼装函数。
- 实例号：优先 `mobile-v1.json`，其次宿主 `core.state.instanceId`，最后随机 8 位；
  只读使用，不写回 v1。
- 作用域：viewer/operator/admin 语义沿用 v2 契约；v2 不读取也不修改 v1 的作用域。
- 解配：`DELETE /devices/{deviceId}` 撤销当前设备凭据（离线时本地解配仍完成，撤销为尽力而为并带短超时）；设备库按 `deviceId` 删行，不整表清空。

---

## 9. 更新不断：行为矩阵

| 场景 | 期望 | 依据 |
|---|---|---|
| npm 热更 / OTA 换代（同指纹线路） | ingress/CF/mDNS/RTC 不断；v2 路由原子切换；SSE 续传一次 | 蓝绿 + adopt 沿用 |
| 改 ingress 端口 / 换 CF token | 这一条线路短暂重连（1–3s）；其他线路不动 | adopt 指纹变化 |
| 新代自检失败回滚 | 旧代继续服务；待建实例丢弃；旧监听/隧道未动 | `swap.rollback` |
| 手机在 SSE 中 | 断点重放，不丢消息（客户端带 `since`） | streamRegistry |
| 手机在 P2P 中 | Peer 不断；信令重连后恢复 | RTC door 沿用 |
| 回滚到不认识 v2 的旧版 | v2 路由消失，v1 正常；手机回落到其他线路 | 有界降级 |
| 旧外壳（无 `shellApiVersion`/登记表） | v2 降级直建，capabilities 标"重启后恢复不断线" | shell-compat 思路 |
| 首次装入运行中的 DeepSeek Harness | 需要重启一次 | 上游同款限制 |

禁止清单（review 时逐条对照）：

- 不在 `apply` 里 `server.listen` / `spawn` / `setInterval` 长活任务；
- 不绕过 `ctx.webServer.register` 直挂真服务器；
- 不在 v2 里 require v1 业务模块；
- 不把 v1 token 注入 v2 请求；
- 不在换代期间清空设备库或重签票据；
- 不把 CF token / 设备凭据写进 status、日志、二维码。

---

## 10. 配置面

存放：`~/.dsh/mobile-v1.json`（0600，原子写）。默认 `enabled:false`，安装后不凭空多监听。

```json
{
  "enabled": true,
  "basePath": "/api/mobile/v1",
  "instanceId": "",
  "features": ["sessions", "stream", "prompt", "cancel", "approvals", "questions", "tools"],
  "limits": { "messagePage": 50, "attachmentBytes": 26214400, "eventBatch": 200 },
  "ingress": { "enabled": true, "host": "127.0.0.1", "port": 51887 },
  "rtc": { "enabled": true, "iceServers": [], "relayOnly": false, "upstream": "" },
  "discovery": { "enabled": true, "serviceType": "_dsh-v2._tcp", "address": "", "ttl": 120 },
  "cloudflare": {
    "enabled": false, "mode": "quick",
    "binary": "cloudflared", "token": "", "hostname": "", "name": ""
  }
}
```

- 校验沿用现在的 `normalizeConfig`（basePath 无尾斜杠、limits 正整数、named 必须有
  token+hostname、`instanceId` 字符集等），错误信息带前缀 `dsh-mobile-v1:`。
- 配置读取失败或校验不过：记一条 error，**v2 整体不启动**，v1 不受影响。
- 面板（localOnly）显示：实例号、线路（含 CF 轮换标记）、配对二维码、设备数、
  ingress/CF/RTC 状态；不显示凭据与 token。
- 环境变量只保留调试用（`DSH_MOBILE_V1_CONFIG` 指另一份配置文件），不作为常规配置面。

---

## 11. 安全边界

- 两条信任域：v1 的 token/cookie 与 v2 的设备凭据互不识别、互不转发。
- 设备私钥只在 APK/Keystore；宿主只存凭据哈希；配对票据一次性、120s、只进二维码。
- E2EE 字节口径以 `test/vectors/e2ee-vectors.json` 为准，fork 里路径不变；
  Kotlin `E2eeVectorTest` 继续读同一份文件。
- ingress 只暴露 v2 前缀与 `/rtc/ws`，DeepSeek Harness 全量 Web UI 不经隧道。
- Cloudflare token 与未来的 Access Service Token 只存宿主/手机 Keystore 两端，
  不经过二维码、status、日志；日志对密封体只记长度与类型。
- 面板路由 `localOnly`（仅本机、带 Host/来源校验），不挂到 ingress。
- 发布前 `npm run release:check` + 依赖审计；fork 不新增原生二进制依赖
  （cloudflared 由用户安装，不作为 npm 依赖携带）。

---

## 12. 里程碑与验收

### M1 骨架与配对（1–2 天）

- fork 落地，`lib/mobile-v1/` 平移，`impl.js` 装配，`mobile-v1.json` 配置与校验。
- v2 health/capabilities/pair/claim/devices 通过；LAN proxy 旁路生效。
- 验收：v1 `npm test` 全绿；v2 单测平移后全绿；手机经 LAN 直连完成配对、
  列会话、收发一条消息；宿主重启后设备免配对。

### M2 会话与交互（1–2 天）

- sessions/history/SSE/prompt/cancel、approvals/questions 接入。
- 验收：SSE 断点重放；审批在 v1 与 v2 之间不会"回答两次"；工具卡渲染不变。

### M3 传输托管（1–2 天）

- ingress/CF/mDNS/RTC 改成 adopt door；`capabilities.lines` 发布 LAN/CF/tailnet 线路。
- 验收：`kill -HUP`/热更后 ingress 端口不变、CF quick URL 不变（同指纹）、
  已建 DataChannel 不断；手机线路列表出现宿主只读线路并可切换。

### M4 更新不断与发布（1 天）

- 换代演练：改 v2 代码触发热更，观察路由无 404、SSE 续传、RTC 重连；
  自检失败回滚演练。
- 面板配对页；发布脚本（上游测试 + v2 测试 + release:check）；安装/迁移文档。

### M5 真机验收（用户点名）

1. 局域网直连（ingress，不开 CF）；
2. Cloudflare quick（显式开启，确认公网暴露范围）；
3. Cloudflare named（token）；
4. APK tsnet → 宿主 tailnet 地址；
5. 宿主热更时手机保持会话，SSE 不丢消息；
6. 解配/重配、换机、凭据吊销。

每项记录：线路来源、首包延迟、断线重连耗时、是否触发回退。

### 测试分层

```sh
# 上游回归（v1 不能坏）
cd dsh-mobile-plugin && npm test

# v2 契约与网关（平移后仍在）
node --test test/mobile-v1/*.test.js
node tools/pair-v1.mjs new --instance dev4001 --url http://127.0.0.1:51887

# 跨端向量
cd android && ./gradlew :core:net:testDebugUnitTest -PskipDependencyChecks=true

# 客户端回归（现有）
cd android && ./gradlew :app:testDebugUnitTest -PskipDependencyChecks=true
cd flutter_ui && flutter test
```

---

## 13. 风险与待定

| 风险 | 影响 | 处置 |
|---|---|---|
| 上游版本迭代快，rebase 冲突 | 发布延迟 | 只改 3 个文件；CI 每天跑上游最新 tag 的构建；冲突超 30 分钟就退回选项 A 发独立包 |
| 两套审批钩子重复应答 | 手机端卡片状态错乱 | M2 专项测试；controller 待办为唯一真值，幂等 409 |
| 换代期间设备库并发写 | 丢一次管理操作 | 原子写 + 换代窗口内管理路由返回 503/重试；不做整表重写 |
| quick 隧道 URL 轮换 | 手机首选线路失效 | `rotates:true`；手机不设长期首选；named 用于稳定场景 |
| ingress 绑定 0.0.0.0 被误开 | 宿主暴露到 LAN/tailnet | 默认回环；发布 LAN 线路必须显式改 host，面板显示"对外监听" |
| 包名/与上游共装冲突 | 用户装两份，端口/服务打架 | 安装文档写死互斥；启动时检测 `dshMobilePluginRuntime` 已有提供者则拒绝启用并提示卸载 |
| Node 版本/DeepSeek Harness 版本不匹配 | 装不上或运行时报错 | `engines` 与上游对齐；启动时读 `shellApiVersion`，旧外壳降级 |

待定（需要你拍板）：

1. fork 的发布名与分发方式（npm 公开包 / 私有 registry / 本地 file 依赖）。
2. 是否长期维护"独立共装"回退包，还是 fork 稳定后归档 `host-plugin`。
3. v2 面板：只做 localOnly 网页 + CLI，还是进 DeepSeek Harness 桌面面板（后者要改客户端 bundle，
   收益是少开一个浏览器页，成本明显更高）。
4. Cloudflare 默认模式与是否提供 `--protocol http2` 等参数透传。

---

## 14. 旧文档中被取代的结论

`DeepSeek-Harness-插件开发文档.md` 仍可作为"v2 契约与端点"的参考，但以下结论以本文为准：

| 旧文档 | 旧结论 | v4 结论 |
|---|---|---|
| §2.1 | v2 作为 `lib/mobile-v1/` 子模块 | 保留，目录与装配点按本文 §3/§4 |
| §4.5 | P2P 保留在 Go 网关，不并入插件 | **作废**：werift 进插件，`/rtc/ws` + RTC door |
| §4.4 | 两套 mDNS | 保留；v2 广播也进 adopt，换代不断 |
| §4.2 | LAN proxy 旁路 `{snapshot:false}` | 保留；明确位置在 `authOutcome` 之前，HTTP 与 upgrade 都要 |
| §2.5 | 不碰 v1 边界 | 保留；补充"不 require v1 业务模块" |
| §8.1 | 测试命令 | 按本文 §12；v2 测试移到 `test/mobile-v1/` |
| 全文 | 常驻资源在 `apply` 里建 | **作废**：一律走 `dshMobileTransportExtraLines.adopt` |

---

## 15. 一页纸

- **装在哪**：fork 上游 0.5.177，v2 住 `lib/mobile-v1/`，`impl.js` 一行装配。
- **怎么活**：路由走蓝绿分发表；ingress/CF/mDNS/RTC 走 adopt；SSE 断点重放。
- **怎么连**：APK 直连 ingress / CF / tailnet / P2P；LAN proxy 在 v1 鉴权前旁路 v2。
- **怎么配**：`~/.dsh/mobile-v1.json`，默认关闭；CF 默认关闭，token 不出宿主。
- **怎么稳**：v1 零改动、两套存储/二维码/mDNS、换代不断监听、回滚旧代立即可用。
- **怎么验**：上游 `npm test` + v2 单测 + 跨端向量 + 真机六条链路 + 换代演练。
