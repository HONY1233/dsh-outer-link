<!-- dsh-outer-link：dsh-mobile-plugin 的个人二改分支。2026-12-10 重写：改为本仓库视角，补 CLI、tailnet 两档与「不再自动更新」。 -->
<h3 align="center">dsh-outer-link</h3>

<p align="center">DSH 外连插件（<code>dsh-mobile-plugin</code> 二改）：手机接入 + 可脚本化的隧道管理</p>

<p align="center">
  <img alt="license" src="https://img.shields.io/badge/license-MIT-blue?style=flat-square">
  <img alt="platform" src="https://img.shields.io/badge/platform-iOS%20%7C%20Android-999999?style=flat-square">
</p>

这是 [WNLUO/dsh-mobile-plugin](https://github.com/WNLUO/dsh-mobile-plugin)（MIT）的个人二改分支。上游让手机 App 远程连到你电脑上的 DeepSeek Harness；这个分支保留同一套移动 API 与配对协议，在此之上做了三件事：

1. **换身份**：包名与插件名改为 `dsh-outer-link`，与上游同装不会互相覆盖。
2. **切断自动更新**：不再自动升级，也不接受上游 OTA 分发源，避免一次更新把二改覆盖掉。
3. **新增命令行**：把面板里「手填一大段再点保存」的线路配置收成 `dsh-outer-link-ctl`，可在 WSL / 服务器上直接操作。

> 手机 App 仍然用上游的 AI-HUB。协议身份（`service: dsh-mobile-plugin`、客户端 id、凭据槽）刻意保持不变，所以已配对的 App 不用换。

## 相对上游的改动

| 项目 | 上游 | 本分支 |
| --- | --- | --- |
| 包名 / 插件名 | `dsh-mobile-plugin` | `dsh-outer-link` |
| 自动更新 | 默认开启 | **默认关闭** |
| OTA 完整包 | 官方中转 | 默认不接；需要时用 `DSH_OUTER_LINK_OTA_RELAY` 显式指定 |
| 命令行 | 只有配对打码 | `dsh-outer-link-ctl`（status / config / pair / tailnet / cf / doctor） |
| tailnet | 无 | 直连 IP + `tailscale serve` 固定域名两档 |
| Cloudflare 命名隧道 | 需手填 Account / Zone ID | `cf setup` 自动解析账号与域名 |

## 安装

本仓库**尚未发布到 npm**，按本地依赖装进 profile：

```bash
# 在 profile 里用本地路径安装（示例，按你的 DSH 目录调整）
pnpm add file:/path/to/dsh-outer-link
```

或者把它 `npm link` 到全局后直接使用命令行：

```bash
npm link
dsh-outer-link-ctl doctor
```

装好后打开 **DSH 设置 → 移动端 → 打开配置页面** 完成配对；配对码也可在终端打印：

```bash
dsh-outer-link-ctl pair            # 终端里画二维码
dsh-outer-link-ctl pair --svg qr.svg
dsh-outer-link-ctl pair --tailnet --compact   # 只带 tailnet 一条，码更小更好扫
dsh-outer-link-ctl pair --check               # 先看这张码里有哪些线路
```

## 命令行：`dsh-outer-link-ctl`

全局选项：`--json`（机器可读输出）、`--host-port <端口>`（宿主端口，默认 3080 或 `DSH_WEB_PORT`）。

| 命令 | 作用 |
| --- | --- |
| `status` | 当前启用状态、局域网代理、上报线路、tailnet / Cloudflare 概况 |
| `config get` | 打印生效配置（密钥打码） |
| `config set k=v ...` | 改配置；需要宿主在跑 |
| `pair [--svg <路径>] [--tailnet] [--save] [--compact] [--check]` | 打印配对二维码；`--tailnet` 自动带 tailnet 地址，`--compact` 瘦身码 |
| `tailnet setup [--serve]` | 写 tailnet 线路：默认直连 IP，`--serve` 走固定域名 |
| `tailnet status` | 探测 Tailscale 与当前生效的 tailnet 线路 |
| `tailnet remove` | 清掉 tailnet 线路（有固定域名时顺带 `serve reset`） |
| `cf setup --token T --hostname H` | 建 Cloudflare 命名隧道，缺省自动解析账号 / 域名 |
| `cf status` / `cf remove --confirm` | 查看标识 / 删隧道与 DNS（不可逆） |
| `doctor` | 体检：node、状态文件、宿主、LAN 代理、Tailscale |

写配置时优先走宿主回环控制面即时生效；宿主没跑就落盘，并提示重启 DSH。宿主若是旧版、静默忽略新字段，命令会回读确认后显式告知，不会假装成功。

WSL 里运行时，命令会自动去找 Windows 侧的 `C:\Users\<用户>\.dsh`（mirrored 网络下两边共享回环），不必手动设 `DSH_HOME`。

## 连接线路

- **中转 / 局域网 / 手填直连**：与上游一致。局域网默认端口 `51887`，被占时自动换端口并保存；公网入口走插件专属回环入口。
- **插件自带穿透**：Cloudflare 快速隧道、frp、ZeroNews 会随端口变更自动更新落点。
- **tailnet（本分支新增）**：见下一节。
- **Cloudflare 命名隧道**：`cf setup` 自动建隧道、写 ingress 与 CNAME。

### tailnet 两档（对应 Cloudflare 的两种隧道）

| | 默认档（类似快速隧道） | 固定域名档（类似命名隧道） |
| --- | --- | --- |
| 命令 | `tailnet setup` | `tailnet setup --serve` |
| 地址 | `http://100.x.y.z:51887` | `https://<节点名>.<tailnet>.ts.net` |
| HTTPS | 无（App 内部另有加密） | Tailscale 自动签发证书 |
| 可达范围 | 仅同一 tailnet 成员 | 仅同一 tailnet 成员 |
| 依赖 | 已登录 Tailscale | 额外需要 tailnet 后台开启 HTTPS 证书 |

两档同时存在时**固定域名优先上报**，与 Cloudflare 命名隧道压过快速隧道是同一口径。默认档零配置，推荐先用它把链路跑通。

### Cloudflare 命名隧道

```bash
dsh-outer-link-ctl cf setup --token <API_TOKEN> --hostname tunnel.example.com
dsh-outer-link-ctl cf status
dsh-outer-link-ctl cf remove --confirm
```

Token 需要 `Account: Cloudflare Tunnel:Edit` 与 `Zone: DNS:Edit` 权限。`cf setup` 会用 token 列出账号与域名并自动匹配，不必再去后台抄 Account / Zone ID。token 只落在本机 `0600` 凭据文件里，不会出现在状态、二维码与日志中。

## Mobile v2 网关（内置）

本分支在 `lib/mobile-v2/` 内置了独立的 v2 移动网关，与 v1 的配置、存储、配对码和设备库完全隔离，默认关闭：

- 配置文件：`$DSH_HOME/mobile-v2.json`（`0600`，原子写，缺失即关闭；损坏只停 v2，不影响 v1）。
- 配对页：本机访问 `/__mobile_v2/pair`；命令行：`node tools/pair-v2.mjs new --url http://<宿主地址>:51887`。
- 入口 `ingress` 默认关闭，开启后默认只听 `127.0.0.1:51887`，只转发 `/api/mobile/v2` 与 `/rtc/ws`，不把 DSH Web UI 暴露到隧道。
- 在有 `dshMobileTransportExtraLines` 的新外壳上，ingress / Cloudflare / mDNS / RTC 通过 adopt 按指纹跨代沿用，换代不断线；旧外壳自动降级直建并在 capabilities 标记 `restartRequiredForContinuity`。

完整配置、配对、迁移与换代说明见 [docs/mobile-v2.md](docs/mobile-v2.md)。

## 安全与隐私

- 移动 API 只开放手机需要的 `/api/mobile/v1/*`，不暴露 shell、系统设置与任意文件写入。
- v2 会话用设备主密钥派生的会话密钥逐请求加密，中转只转发密文。
- 配对按完整档授权：能改网络配置、安装插件、读写工作区。收回权限只能在设备列表里解绑。
- 别把配对码发给不信任的人，也别在公共场合展示二维码。

## 目录分工

- `host.js`、`lib/index.js` —— 插件入口与 Cordis 装配。
- `lib/impl.js` —— 运行时总装：状态、本机服务、各线路模块。
- `lib/routes/` —— HTTP 接口：`mobile-api.js`（手机端）、`control-plane.js`（电脑面板 / 本机 CLI）。
- `lib/mobile/` —— 会话投影、流式事件、审批、推送、配对。
- `lib/relay/` —— 中转注册、线路清单、配置与状态落盘。
- `lib/tailnet/` —— **本分支新增**：Tailscale 探测（`detect.cjs`）与两档地址计算（`provision.cjs`）。
- `lib/mobile-v2/` —— **本分支新增**：v2 移动网关子树（配置/存储、会话与交互、ingress/CF/mDNS/RTC adopt door、本机配对页）。
- `tools/pair-v2.mjs` —— v2 离线配对二维码 CLI。
- `bin/outer-link-ctl.mjs` —— **本分支新增**：`dsh-outer-link-ctl` 的子命令入口。
- `lib/zeronews/`、`lib/jdxb/`、`lib/frpc/`、`lib/cloudflared/`、`lib/cloudflared-named/`、`lib/p2p/`、`lib/tailcat/` —— 已接好的线路。
- `lib/panel/` —— 桌面面板构建产物；源码在 `React/`，只改源码，产物与源码一起提交。
- `test/` —— `node --test` 测试；新增用例见 `test/tailnet-cli.test.cjs`，v2 用例在 `test/mobile-v2/`。
- `docs/` —— 契约与接入文档。

## 从源码开发

```bash
git clone https://github.com/HONY1233/dsh-outer-link.git
cd dsh-outer-link
pnpm install --frozen-lockfile
node --test --test-concurrency=1 test/tailnet-cli.test.cjs
npm test            # 上游 v1 回归
npm run test:v2     # v2 网关测试
npm run test:all    # 两者都跑
```

## 与上游同步

```bash
git fetch upstream
git merge upstream/main
```

仓库已配置：`origin` = 本仓库，`upstream` = `WNLUO/dsh-mobile-plugin`。

## 许可证与致谢

MIT。核心功能来自 [WNLUO/dsh-mobile-plugin](https://github.com/WNLUO/dsh-mobile-plugin) 及其贡献者；本分支只做身份隔离、更新切断与 CLI / tailnet 增补。
