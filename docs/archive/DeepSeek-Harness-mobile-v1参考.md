# Mobile v1 网关（`lib/mobile-v1/`；原 v2 命名已统一）

> **归档说明（2026-12-16）**：本文为旧 `feat/mobile-v1` 参考分支的网关说明（非目标 fork 实现文档）；目标实现见根目录 `lib/mobile-v1/` 与 [`docs/README.md`](../README.md)。

`dsh-outer-link` 在保留 v1 移动 API 的前提下，内置了一份独立的 v2 移动网关。v2 与 v1 **配置、存储、配对码、设备库完全分开**：安装或启用 v2 不会改动 v1 的 `relay.json`、v1 设备库与 v1 二维码。

## 启用与配置

配置文件默认位于 `$DSH_HOME/mobile-v1.json`（通常是 `~/.dsh/mobile-v1.json`），权限 `0600`，原子写入。文件不存在时默认 **关闭**；JSON 损坏或校验失败时只记录一条 `error` 日志并整体跳过 v2，v1 继续正常服务。

最小启用示例（先只在回环入口监听，不向局域网或公网暴露）：

```json
{
  "enabled": true,
  "instanceId": "dev4001",
  "instanceName": "我的电脑",
  "ingress": { "enabled": true, "host": "127.0.0.1", "port": 51887 }
}
```

- `enabled`：总开关，默认 `false`。关闭时 v2 不注册路由、不启动任何长活资源。
- `instanceId`：设备看到的实例号，字符集 `[A-Za-z0-9_-]{1,32}`。留空时按以下顺序解析：
  1. 宿主 `core.state.instanceId`（v1 状态里的稳定实例号，只读使用，不写回 v1）；
  2. `<DSH_HOME>/storages/dsh-mobile-v1/identity.json` 里持久化的 v2 实例号；
  3. 随机 8 位，并写入 `identity.json`。

  宿主挂载时会把解析结果写入 `identity.json`，因此离线运行配对 CLI 时也能拿到与宿主一致的实例号。
- `basePath`：默认 `/api/mobile/v1`，必须以 `/` 开头且无尾斜杠。
- `features` / `limits`：能力列表与分页/附件/事件批量限制。
- `ingress`：移动专用入口。默认关闭，开启后默认仅监听 `127.0.0.1:51887`。它**只转发 v2 API 前缀与 `/rtc/ws`**，其他 DSH 路由一律 404；转发到上游时改写 `Host` 为回环地址。设为 `host: "0.0.0.0"`（局域网/所有网卡）或某个 tailnet IP（如 `100.x.y.z`）时，非回环地址会作为宿主只读线路发布到 `capabilities.lines`。
- `cloudflare`：默认关闭。`mode: "quick"` 使用 `cloudflared tunnel --url` 生成临时地址；`mode: "named"` 需要同时配置 `token` 与 `hostname`。`token` 只保存在这份 `0600` 文件中，不出现在状态、二维码、日志或 capabilities 里。
- `discovery`：mDNS/DNS-SD 广播，默认开启，服务类型 `_dsh-v2._tcp`；`ttl` 默认 120。启用 `ingress` 时广播 ingress 的地址与端口（`0.0.0.0`/`::` 时优先选局域网 IPv4，其次 Tailscale），回环 ingress 或没有可用非回环地址时自动跳过；未启用 ingress 的旧直连挂载退回广播 Web 服务地址。
- `rtc`：WebRTC 信令与 DataChannel 隧道，默认开启；`iceServers`、`relayOnly`、`upstream` 可按需配置。
- `pluginContent.pluginRecords`：是否允许读取第三方插件 `plugin:*` 原始记录，默认 `false`（只暴露安全投影）。
- `webUi.url`：可选的外部可达桌面 Web UI 地址，默认为空，不在宿主侧从回环地址推导。

环境变量 `DSH_MOBILE_V1_CONFIG` 可指向另一份配置文件，仅用于调试/测试。

### 安全提醒

- 默认配置不会监听任何外部地址。把 `ingress.host` 改为非回环地址会开放网络访问；开启 `cloudflare` 会把入口发布到公网。请只在自己明确需要时开启，并确认范围。
- 局域网入口只暴露 v2 前缀与 `/rtc/ws`；v1 token/cookie 不会注入 v2 请求，v2 凭据也不被 v1 接受。
- 设备私钥只存在手机 Keystore；宿主只保存凭据哈希与设备公钥。

## 状态与存储

所有 v2 状态放在 `$DSH_HOME/storages/dsh-mobile-v1/`，与 v1 存储隔离，均原子写、`0600`：

- `devices.json`：已配对设备（凭据哈希、公钥、作用域、过期时间）。
- `pairing.json`：一次性配对票据（120 秒有效，只出现在二维码载荷中）。
- `identity.json`：配置未固定 `instanceId` 时解析并持久化的实例号。

## 配对面板与 CLI

### 本机配对页

启用 v2 后，宿主注册 `/__mobile_v1/pair` 页面。它只接受**本机回环直连**请求：来源地址必须是 loopback，带 `x-dsh-via` / `x-dsh-instance` / 转发头 / v1 cookie 或非 localhost `Host` 的请求返回 403；方法只允许 `GET` / `HEAD`。页面展示实例号、已配对设备数、宿主只读线路、线路托管状态（adopt 或旧外壳直建）以及一张新鲜的一次性配对二维码，不显示 token 或设备凭据。刷新页面会生成新票据并使上一张失效。

### 命令行

```bash
# 从 mobile-v1.json / identity.json 读取实例身份，输出终端二维码
node tools/pair-v1.mjs new

# 指定线路并导出 SVG / JSON
node tools/pair-v1.mjs new \
  --url http://192.168.1.20:51887 \
  --url https://tunnel.example.com \
  --svg pair.svg
node tools/pair-v1.mjs new --json

# 只校验配置，不创建票据
node tools/pair-v1.mjs new --check

# 离线指定实例号（不会写入 identity.json）
node tools/pair-v1.mjs new --instance dev4001 --url http://127.0.0.1:51887
```

选项：`--instance <id>`、可重复的 `--url <http(s)://...>`、`--name <展示名>`、`--config <mobile-v1.json>`、`--svg <路径>`、`--json`、`--check`、`--help`。

CLI 与面板共用 `lib/mobile-v1/pairing.js` 的票据与 `dshpair://` 载荷拼装。CLI 不读取、也不修改 v1 状态：配置与 `identity.json` 都拿不到实例号时会直接报错，而不是悄悄生成一个宿主不认识的实例号。票据一次性、120 秒内有效，请不要把二维码或 URI 发给不可信的人。

## 从 v1 迁移与兼容

- **v1 不受影响**：原有 `/api/mobile/v1/*`、旧配对码、旧设备库、旧审批/问题钩子与旧 token 全部保留。局域网代理在鉴权前识别 `/api/mobile/v1` 与 `/rtc/ws` 并直接转给上游，不注入 v1 token；其他路径继续走 v1 鉴权。
- **设备需要重新配对**：v1 与 v2 是两套设备库和二维码格式，旧设备不会自动变成 v2 设备；用上面的面板或 CLI 生成 v2 二维码重新配对即可。反之，关闭或删除 `mobile-v1.json` 也不会清掉 v1 设备。
- **回退**：把 `enabled` 设为 `false`（或删除配置）并重载插件即可停用 v2；已配对的 v2 设备库仍留在独立目录中，重新启用后继续可用。
- **首次安装/启用**：把本包作为本地依赖装进 DSH profile 后，首次需要重启一次 DSH 让外壳加载 v2 挂载点；之后 v2 代码的更新跟随插件热更/OTA 换代。

## 换代不断线（adopt）

当运行在带 `dshMobileTransportExtraLines` 登记表的外壳上时，v2 的四条长活资源都通过该登记表持有，换代时按指纹沿用或重建：

| 线路名 | 指纹包含 | 同指纹换代行为 |
| --- | --- | --- |
| `mobile-v1-ingress` | 启用开关、监听 host/port、basePath | 沿用监听 socket，只刷新上游端口/日志 provider |
| `mobile-v1-cloudflare` | 启用开关、mode、binary、token、hostname、name、ingress 目标 | 沿用 cloudflared 进程与 quick/named URL |
| `mobile-v1-mdns` | 启用开关、serviceType、address、ttl、实例号/名称、basePath | 沿用广播实例 |
| `mobile-v1-rtc` | 启用开关、iceServers、relayOnly、upstream | 沿用 RTC 实例与已建立的 Peer/DataChannel |

- 指纹变化时只重建那一条线路，其余线路不动；关闭某条线路会停止并释放旧实例。
- `capabilities.lines` 只读发布宿主线路（非回环 ingress 的局域网/Tailscale 地址，以及 Cloudflare 地址），`source: "host"`，手机只展示并可切换，不会回写。
- 在没有该登记表的旧外壳或独立挂载下，v2 退化为直建资源并随代清理，`capabilities` 会带 `restartRequiredForContinuity: true`，提示重启后恢复不断线。

换代演练要点：保持配置不变触发热更/OTA 换代，确认 `/api/mobile/v1/health` 无 404、ingress 端口与 Cloudflare URL 不变、SSE 连接凭 `since` 续传、RTC Peer 不断；改动 ingress 端口或 Cloudflare 配置时只观察到对应线路短暂重连。

`test/mobile-v1/adopt-registry.test.js` 自动覆盖同指纹换代时：ingress 上在途 SSE 响应跨代继续输出、RTC door 上既有 Peer/DataChannel 保留并继续向新代上游转发 HTTP 帧。

## 开发与验证

```bash
# 上游 v1 回归
npm test

# v2 契约 / 网关 / 配置 / 面板 / CLI / adopt 测试
npm run test:v1

# 发版预检前跑全部
npm run test:all
npm run release:check
```

v2 的端到端加密字节口径与 Android 共用 `test/mobile-v1/vectors/e2ee-vectors.json`。
