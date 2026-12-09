# dsh-outer-link

DSH 外连插件：在 `127.0.0.1:3082` 开一个**固定 HTTP 反向代理**，把本机 DSH 暴露给
局域网 / Tailcat / Cloudflare Tunnel。手机端用自研 APK 连。

设计定稿见 `DSH-外连插件方案.md` v7.6，落地步骤见 `DSH-外连插件-落地计划书.md` v1.4。

**面向维护者的开发文档：[DEVELOPMENT.md](./DEVELOPMENT.md)**
（官方组合包机制、manifest 逐字段、生命周期与 `ctx.effect`、安装/发布、偏差清单、故障对照）。
本 README 只讲怎么用。

## 为什么是固定 HTTP 代理，不是 TCP 转发

隧道只认一个固定端口，端口漂移就变成「连上就断」；而落点（dsh 本体端口）每次请求现读。
并且只有在 HTTP 层才能做鉴权、剥 hop-by-hop、注入 SSE 保活帧，以及**给 WS 升级走同一道门禁**。

## 门禁模型（P1）

**经 3082 的请求只有一个身份来源：bearer token。** 不看 `remoteAddress` ——
Tailcat 和 Cloudflare 经隧道进来也显示 `127.0.0.1`，按回环放行等于把公网放进来。

```
APK ──(票据)──> POST /dsh-outer-link/v1/pair ──> token(43 chars)
                                                    │
                            之后每个请求 Authorization: Bearer <token>
                                                    ↓
                                          3082 代理 → 127.0.0.1:3080 (dsh)
```

- **配对端点在门禁之外**：它的凭据就是一次性票据（默认 120 s，用过即废）；
- **管理开关**：`touch ~/.dsh/dsh-outer-link/reset-auth` → 吊销全部凭据并删除开关文件；
- **WS 升级用 `?token=`**（浏览器无法设 Authorization 头），**转发前会把这个参数抹掉**，
  避免 token 落进 dsh 访问日志。

## 开票与配对：`dsh-outer-link-pair`

票据**必须能在 dsh 进程之外签出来**，否则扫码配对根本无从开始。做法是无状态 HMAC：
票据自己带 `exp + nonce`，密钥落盘 `~/.dsh/dsh-outer-link/secret`（0600），
CLI 与常驻进程读同一份，不需要 IPC。

```bash
dsh-outer-link-pair                     # 只开票，默认 120s
dsh-outer-link-pair --ttl 300 --json    # 5 分钟，机器可读
dsh-outer-link-pair --redeem            # 开票 + 当场兑换成 token
dsh-outer-link-pair --bundle            # ★ 连接串 + token 合成一条，手机粘贴一次
```

### `--bundle`：为什么要有

手机端本来该填两项：154 字符的 P2P 连接串 + 43 字符的 token。**手抄 197 个字符**
这件事本身就会让一半人放弃，而且抄错了根本分不清是哪一项的问题。所以合成一条：

```
dshflab1.<base64url({"v":1,"a":"tcpGFw…","t":"iMyOG…","p":"http://127.0.0.1:3082"})>
```

336–337 字符，正好落在二维码容量内。

### 扫码配对

```bash
dsh-outer-link-pair --bundle --proxy https://你的公网域名
```

会额外生成 `~/.dsh/dsh-outer-link/pair-qr.png`（720×720，`0600`），手机对着屏幕扫即可。

三个必须知道的点：

- **`--proxy` 决定这张码有没有用**：默认 `http://127.0.0.1:3082` 是本机地址，手机扫了连不上；
  出可用的码必须传公网入口。脚本遇到本机地址会当场警告，不让你白扫一场。
- **为什么落 PNG 而不是终端字符块**：336 字符对应 177×177 模块，终端要一行 179 字符宽，
  绝大多数终端放不下，硬挤出来也扫不动。
- **图里就是完整凭据**（含 token），与 `secret` / `tokens.json` 同权（`0600`，所在目录 `0700`）；
  分享截图等于分享登录权限，用完可以删。

二维码用 `qrcode`（纯 JS，无原生依赖）生成，是本插件唯一的运行时依赖。为「零依赖」破例的理由：
系统 `qrencode` 在多数机器上根本没装，缺它就会让扫码退化成复制 336 个字符。

三条硬规则：

- **一次性**：兑换时用 `flag:"wx"` 建占位文件（`~/.dsh/dsh-outer-link/used/<nonce>`），
  `EEXIST` 即「已用」——文件系统的原子创建保证并发兑换只有一个成功，不需要锁；
- **不白烧票**：顺序是「验票 → 校验公钥 → 才消费」，公钥写错这种可纠正错误不会把票用掉；
- **有窗口**：`exp` 被签名覆盖，改不了；过期即废，不宽限。

## 自检：`dsh-outer-link-doctor`

这套东西的故障表现高度雷同（连不上），但根因分散在五六个完全不同的层。
doctor 把每层各写一条断言，每条对应一个**已知**的故障模式：

```bash
dsh-outer-link-doctor
dsh-outer-link-doctor --public https://dsh.example.com   # 顺带验公网入口
dsh-outer-link-doctor --json
```

| 检查项 | 失败意味着 |
|---|---|
| bundles 条目 | 插件不会加载（`dependencies` 写了也不算，看 `dsh.profile.bundles`） |
| 3082 可达 | dsh 没跑，或插件没加载 |
| health 免鉴权 | 3082 被别的进程占了，或插件版本太旧 |
| 门禁在拦 | `authEnabled` 被关了——任何能连到 3082 的人都能进你的 dsh |
| P2P 驱动 | 缺 tailcat 二进制，或现网跑的是旧代码（**改 `lib/` 必须重启**） |
| 线路有 P2P 地址 | P2P 未就绪，手机只能走公网入口 |
| 公网入口 | 502/530/1033 都是「隧道没连上」这一件事 |

深度检查需要 token，但**它是本地自签的**：doctor 用状态目录里的密钥现开一张票据、
当场兑换，用完立刻吊销。所以不需要你手输任何凭据，也不会留下可用令牌。
退出码：全绿 0，有失败 1。

## 自有 API

| 方法 | 路径 | 门禁 | 说明 |
|---|---|---|---|
| POST | `/dsh-outer-link/v1/pair` | 凭票据 | 兑换票据 → 签发 token |
| GET | `/dsh-outer-link/v1/health` | 无 | 存活探针，不泄漏线路/凭据/端口 |
| GET | `/dsh-outer-link/v1/lines` | 需 token | 统一线路清单 |
| GET | `/dsh-outer-link/v1/status` | 需 token | `{checked, lines, offline, reason}` |
| POST | `/dsh-outer-link/v1/revoke` | 需 token | 吊销当前 token |

前缀命中但路由不存在 → 404，**不转发上游**。这些路径的 WS 升级一律 400，也不转发。

状态语义：`lines === null` 是「没检查过」，`lines === []` 是「检查过没问题」——
混用会让 UI 把「不知道」画成「没有」。

## 目录

```
plugin/
├── cordis.patch.yml      # bundle patch（真实格式：- insert: [{id, name, config}]）
├── package.json
├── install.sh            # 仅开发/离线自测用；npm 安装不需要它
├── uninstall.sh          # 同上；npm 安装用 `dsh plugin remove`
├── config/defaults.yml   # 默认值的人类可读副本（插件不解析它）
├── lib/
│   ├── index.js          # apply(ctx, config)：逐块兜底，不阻塞启动
│   ├── proxy.js          # 3082 反向代理 + WS upgrade + SSE 保活 + 上游超时 + 本地 API 钩子
│   ├── auth.js           # token 签发/校验/持久化 + reset-auth + guard（不认 loopback）
│   ├── pair.js           # 一次性配对票据 + 公钥指纹登记
│   ├── ticket.js         # 无状态 HMAC 票据（跨进程：CLI 签、dsh 进程验）
│   ├── api.js            # /dsh-outer-link/v1/* 路由 + 配对限流
│   ├── lines.js          # 线路归一（tc 两条形状例外，Cloudflare 不进清单）
│   ├── tailcat-serve.js  # P2P 主用：上游 `tailcat serve` 驱动 + 固定身份（地址跨重启不变）
│   ├── tailcat.js        # P2P 备用：dsh-tailcat-host 助手 + 配对开关 + 配对载荷落盘
│   ├── status.js         # 状态机（null/[] 语义、10s 轮询、不重叠）
│   ├── probe.js          # 上游存活探针（唯一做 IO 的地方）
│   ├── routes.js         # pathnameForRouting（同时剥 ? 和 #）、线性去尾斜杠
│   ├── state.js          # 状态目录：DSH_HOME → ~/.dsh，并迁移旧目录
│   └── defaults.js       # 唯一生效的默认值
├── scripts/
│   ├── dev-proxy.mjs     # 只跑代理（P0 冒烟）
│   ├── dev-smoke.mjs     # P1 全链路冒烟（20 项断言，用临时凭据目录）
│   ├── pair.mjs          # 开票 / 换 token / 出配对串（bin: dsh-outer-link-pair）
│   ├── doctor.mjs        # 七层体检（bin: dsh-outer-link-doctor）
│   └── verify-live.mjs   # 现网验收：health → 配对 → 代理 → 吊销，逐项红绿灯
└── test/
    ├── *.test.mjs        # node:test，零第三方断言库（167 项）
    └── install.test.sh   # 安装链路自测（27 项，临时 HOME，不碰 ~/.dsh）
```

## 跑测试

```bash
cd plugin
node --test test/*.test.mjs
# 注意：不要写 `node --test test/` —— Node 22.14 不接受目录参数（v26 才可以）
```

用 dsh 实际运行的 node 更贴近真实（插件跑在 v26.13.1 里）：

```bash
~/.agent/tools/nvm/versions/node/v26.13.1/bin/node --test test/*.test.mjs
```

### 安装

跟 `dshmarket`、`dsh-context` 等社区插件完全一样，走 DSH 官方插件机制，**不需要安装脚本、不需要完整包**：

```bash
dsh plugin add dsh-outer-link                 # CLI（指定 profile 加 --profile web）
# 或：DSH 设置 → Plugin Manager → 安装 → 输入 dsh-outer-link
```

装完 **重启一次 DSH**（插件不能热重载自己），然后出配对串：

```bash
dsh-outer-link-pair --bundle --proxy https://你的公网入口
```

### 为什么一条命令就够

- 包声明了 `dsh.bundle.patch`，`dsh plugin add` 会把它写进 `dsh.profile.bundles`，装完即启用；
- 没有安装脚本、不要求 pnpm：`qrcode` 是普通 npm 依赖，装包时由 DSH 的包管理器自动带上；
- 代理目标**不写死**：`targetHost`/`targetPort` 留空，每次请求跟随 `ctx.webServer`。桌面端换到 `127.0.0.2:45453`、CLI 用 `3080`，都自动适配；
- 状态目录跟随 `DSH_HOME`（桌面端 `~/.dsh-desktop/home`、CLI `~/.dsh`）；升级时自动迁移旧的 `~/.dsh/dsh-outer-link`，token 不丢；
- P2P 只是可选层：没有 tailcat、没有网络时 HTTP 代理与门禁照常工作，`/v1/status` 里标注未就绪。

### 离线安装 / 开发模式

```bash
npm pack                                        # 产出 dsh-outer-link-0.2.0.tgz
dsh plugin add file:/abs/path/dsh-outer-link-0.2.0.tgz

# 开发：直接指向源码目录
dsh plugin add link:~/projects/DSH-Flab/plugin
```

`install.sh` 仍保留在仓库里，只用于「没有 dsh CLI 但有桌面端」或安装链路的自测，不作为分发主路径。

### 卸载

```bash
dsh plugin remove dsh-outer-link
```

凭据留在 `<DSH_HOME>/dsh-outer-link`（默认 `~/.dsh/dsh-outer-link`）；要连凭据一起清，手动删该目录。

### 发布（维护者）

```bash
npm adduser                    # 只需一次
npm publish --access public
npm view dsh-outer-link version
```

包名 `dsh-outer-link` 已在 npm 上（GitHub Release 也会附同一份 tgz 与 SHA256）。

## P2P 通道（Tailcat）

两种驱动，配置项 `tailcatMode`：

| 模式 | 做的事 | 地址何时可用 | 适用 |
|---|---|---|---|
| `serve`（默认） | 跑上游 `tailcat serve <proxyPort>` | **起服即给** | APK 走官方 CLI，最省事 |
| `host` | 跑 `dsh-tailcat-host`（dsh-mobile-plugin 的封装）+ 配对窗口 | 手机配对后 | 需要逐台设备配对/白名单时 |

`serve` 模式的地址会直接进 `/v1/lines`（`transport: tcp`，名字 `P2P`），手机拿这个串
执行 `tailcat forward <串> <port>` 就能把本地端口接回 PC 的 3082。

**地址默认是固定的**（配置 `tailcatKey`，默认 `dsh-flab`）：首次启动自动跑
`tailcat genkey --key=dsh-flab`，之后 `serve --key=dsh-flab` 每次打印同一个地址
（实测两次重启逐字节相同）。把 `tailcatKey` 设为空串就退回「每次现生成、地址随重启变化」，
手机端每次都得重配——除非你明确要一次性会话，否则别关。

固定身份意味着**连接串是长期凭据**：拿到它的人能连到 3082（还要过 bearer token）。
想再加一层，可以给 `tailcat serve` 传 `--allow=nodekey:…` 只放行指定设备；
上游还支持 `--qr` 在终端直接打二维码。

**只 serve 3082**：绝不暴露 3080 或其它端口，否则隧道会绕过 bearer token 门禁——
那是整个外连方案唯一的身份边界。

二进制查找顺序：`tailcatCli` 配置 → `DSH_FLAB_TAILCAT_CLI` → `~/.local/opt/tailcat/tailcat`
→ `~/.cache/dsh-flab/tailcat/tailcat` → `PATH`。装法（v0.8.0，上游 BSD-3）：

```bash
mkdir -p ~/.local/opt/tailcat && cd ~/.local/opt/tailcat
curl -sSL -o tc.tgz https://github.com/tailscale/tailcat/releases/download/v0.8.0/tailcat_0.8.0_linux_amd64.tar.gz
tar xzf tc.tgz && rm tc.tgz && ./tailcat --version
```

### 实测（v0.8.0，本机）

- `tailcat serve 3199` → 立刻打印 `tcp…` 连接串（154 字符），同一份地址进 `/v1/lines`；
- 客户端 `tailcat <串> 3199` 管道模式：无 token → `401 unauthorized`（12 字节，我们拦的）；
  带 token → 透传到 dsh 本体，拿到 `401` + 12595 字节真实页面（dsh 自己的门禁）；
- **管道模式的坑**：stdin 一关，tailcat 就断流，回源响应来不及回来（表现是 0 字节）。
  APK 用 `forward`（本地监听）没有这个时序问题；只有脚本探针要注意保持 stdin。

## 已知边界

- `authEnabled` **默认 true**：装完必须先配对才能访问，否则 3082 全 401（这是设计意图）；
- `3082` 只绑 `127.0.0.1`：Cloudflare 与 Tailcat 都从本机进；同 Wi-Fi 手机直连需另开监听地址；
- 上游 `127.0.0.1:1` 这类死端口在 WSL 里是 DROP 不是 RST，靠 `upstreamTimeoutMs` 兜底；
- **`offline` ≠ 连得上**：`offline` 只在「探针调用本身失败/未知」时为 true，
  上游不可达会体现为 `lines[{line:'dsh', reason:'timeout'}]` 且 `offline:false`。
  APK 判可用性要用 `!offline && Array.isArray(lines) && lines.length === 0`，
  只看 `offline` 会把「上游全挂」误判成正常。
- `/v1/status` 里的 `tailcat.pairing` 只是**免密摘要**（`open/written/expiresAt/output`）：
  `key`/`proof`/`address` 是配对凭据，任何情况下都不进 HTTP 响应。
- 运行中改 `lib/` 后必须重启：HMR 不追插件代码，热重载还可能让新旧实例抢 3082
  （已在 `proxy.start()` 里做 3 × 120ms 的有界重试兜底）。
