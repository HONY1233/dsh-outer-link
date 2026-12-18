# DeepSeek Harness 规格增补条文

> **状态**：已引入（2026-12-16，修订版；同日按用户决定将原 v2 统一并入 v1）。随用户决定“转向上游，引入，立项”纳入仓库，作为 **P-04 上游架构迁移**的目标规格基线；本版新增 §5.4 官方基线挂接补注及对应判定线/X 断言/排障/附录条目。
> **统一决定（2026-12-16）**：用户决定将原 v2 移动协议/网关/契约/客户端命名统一并入 v1；`/api/mobile/v1/*` 为唯一移动端点族与唯一能力输出面。原「`features[7]` 与 6 能力位两套并列输出」口径废止；统一后的能力位于 2026-12-18 冻结为现行契约已发布的 28 项封闭词表（`contract/v1/features.json`）：默认 23 项、RTC 开启时动态追加 `p2p`、`sessionRepair` 映射 `stream`、`queue`/`push`/`pluginGroups` 分阶段保留，不编造新名称。
> **定位**：《DeepSeek Harness 插件与 APK 总体规格书》的增补条文。本文与总纲旧版（v1.04，独立插件旧基线）冲突时，以本文和 P-04 迁移立项书为迁移目标；现行 0.5.6 实现仍是迁移起点。总纲重新基线化（v2.0）由 P-04 阶段 M0 完成。
> **用法**：已评审通过；原“并入前本文不作为实现依据”的暂停状态随本次引入解除。按第 12 章的并入动作清单在 P-04 阶段 M0 一次性并入规格书，并同步第 10 章门禁、判定线、断言与附录 B 检查清单；并入动作本身需在 M0 逐项留痕。
> **约定**：本文正文内部引用写 §x.y；指向规格书章号写「规格书 §x.y」（§1 索引与 §12.2 落点列的 §x.y 均为规格书章号）。条文号（U / OA / ED / N / D）仅用于索引与定位，不代表提出顺序或批次。断言号 F（宿主）、A（客户端）、J（联合）、X（专项）与规格书 §10.3 体系一致。外部通道名称以服务方正式名为准；客户端侧不内嵌其 SDK、插件侧不内嵌其登录 SDK，登录与绑定只在宿主侧面板引导；插件自携 CLI 资产由安装后自举部署（§4.8）。

---

## 1. 条文索引与规格书落点

| 条文号 | 主题 | 规格书落点 |
|---|---|---|
| U1–U3 | 文件与工作区传输、多设备审批、证书固定 | 规格书新增第 8 章（对应本文第 2 章）；§3、§7.4 |
| U4–U7 | 审批超期、capabilities 不可达、推送渠道健康、自动回滚 | §6、§7、§9.5 |
| U8–U12 | 运行时预算、日志运维、locale、组合矩阵、输出 schema | §13.4、§10 |
| U13–U20 | 凭据续期、通知权限、多宿主、多会话 SSE、换代在途写、首屏协商、审计、宿主重启时钟 | §2.8、§6、§8 |
| U21–U27 | 会话执行在途、回滚后缓存收敛、CI 三方比对、配对载荷、弱网预算、日志边界、无障碍语义 | §6、§9、§10 |
| OA-01…OA-14 | 官方接口基线 | §3、§2.5、§8.1 |
| ED-01…ED-08 | 本地 Host edition | §2.5、§3、§8.1、§9.2 |
| N-01…N-10 | edition 启动授信、配置、持久化、双 edition 仲裁、闭包绑定 | §2.5、§3、§6.2、§9.2 |
| N-11…N-22 | 桌面与 APK 功能入口 12 项 | §4、§5、§8.1 |
| N-23…N-30 | 特权方法集三档白名单 | §2.5、§3、§8.1、§13 |
| D-01…D-80 | 并入动作清单 | 规格书各章（见 §12.2） |
| §4.5–§4.10 | 外部通道、登录接口面板、安装后自举与配对运维 | §2.5、§4.1、§8.1、§9.2、§10 |
| §4.7 | 插件侧登录接口面板 | §4.1、§8.1、§9.3、§10 |
| §4.8 | 安装后自举 CLI 与扫码即用 | §2.5、§3.2、§4.1、§8.1、§9.1、§10 |
| §4.9 | 自举重入、资产钉扎与配对生命周期 | §2.5、§3.2、§4.1、§8.1、§9.1、§10 |
| §4.10 | 首次运行引导、CLI 命令面与资产回滚收敛 | §2.5、§3.5、§4.1、§8.1、§9.3、§10 |

§4.7–§4.10 四行为 §4.5–§4.10 区间的**重点分节索引**，单列用于给出各自规格书落点，不额外增加条文；落点列均为规格书章号。

---

## 2. 文件与工作区传输

### 2.1 能力边界与权限

| 能力 | scope | 约束 |
|---|---|---|
| 工作区目录浏览 | viewer | 以 `targetKey`（不透明 id）为坐标返回相对路径与展示元数据；消费方禁止解析 `targetKey`、不得假设本地绝对路径；`processPath(target)` / `fileUrl(target)` / `contains` 由 Provider 提供；接 SAF / ContentProvider；不下发宿主家目录结构 |
| 预览 | viewer | 白名单：文本、代码、Markdown、图片（PNG/JPEG/WebP/GIF，含按文件签名识别的无扩展名路径）、PDF；`displayPath` 仅供展示 |
| 分块下载 / 上传 | 下载 `viewer`、上传 `admin` | 分块 256 KiB，整文件 SHA-256 校验；每块带 `requestId` 幂等续传；进度确认、取消、断线临时块清空 |
| multipart 字节附件 | — | `metadata` 部分带 null 占位信封 + 附件表，恢复为 `ArrayBuffer` 视图；不造第二套 DTO |

`host.pickDirectory` 无倒计时且可取消（官方 unary 默认 30s 超时，此方法不设时限）；接 SAF / Intent。分块走一元 RPC，**不占 SSE 事件 seq**。

### 2.2 端点契约

```
GET    /api/mobile/v1/workspaces
POST   /api/mobile/v1/workspaces/{id}/attach
GET    /api/mobile/v1/workspaces/{id}/tree?targetKey=…
GET    /api/mobile/v1/workspaces/{id}/preview?targetKey=…
POST   /api/mobile/v1/files/chunks          （上传分块，带 requestId / sha256）
GET    /api/mobile/v1/files/chunks/{id}     （下载分块）
POST   /api/mobile/v1/files/complete        （整文件校验 + 落盘）
```

请求参数与响应坐标一律用 `targetKey`。错误按 §9.2 分类；`requestId` 与官方 prompt `requestId` 在 BFF 桥接处显式映射、不互相覆盖（OA-07）。

### 2.3 手机端呈现

文件行内进度不改高度；断线时行内「暂停，等待重连」且无全局错误；文本溢出优先级为「先省略 `displayPath` → 再缩短大小 → 最后行数增长」，语义标签禁止截断。分块自适应下限 32 KiB，后台流量上限 50 MiB/h，低电量不改 `phase`、不改 `ConnectionSummary` 20 字段口径。

---

## 3. 连接、凭据与状态

### 3.1 四层连接对象

L1 链路 / L2 凭据 / L3 事件流 / L4 审批通道各自独立失败与恢复。L1/L2 恢复**不清空** L4 pending 表；只有 L3 generation 切换才回放 pending，且按原稳定 `rpcId`，`resolved` 帧收敛。Cookie 是 authority 专属，换线路 ≠ 换 socket，必须重新 `/connect` 取新 Cookie。

`ConnectionSummary` 扩到 20 字段，含 `phase / generation / peerState / cursorState / channel / reason / activeEdition / instanceId`。缺字段按 `offline` + `unknown` 保守渲染、0 格、`reason=state-incomplete`；`connected` 是唯一允许显示在线的 `phase`。

### 3.2 握手与凭据续期

- 每进程随机 launch token，`authorizeIndex` **只在 `GET /`** 兑换为 authority 绑定的签名 Cookie，再 303 到干净 `./`、移除令牌并保留请求目录。HTTP 载体不在根路径交换之外接受 query token，也不接受 `Authorization` header token。
- Cookie：确定性名称、host-only、`Path=/`、HttpOnly、`SameSite=Strict`、`cookieMaxAgeDays` 30 天；loopback HTTP 刻意不设 Secure，外出线路 TLS 补 Secure 且 `Path` 与 `basePath` 绑定。`Path` 三处不混用：回环 `/`、外出绑定 `basePath`、自举 ingress 与本地 edition 分 `Path`（§4.9.6），不复用签名 Cookie。
- 缺/过期/畸形/authority 不匹配的 Cookie 在 RPC 分发前 401。
- `peerState` 四态：`valid / expiring / revoked / unknown`。临期续期走同一 6 步验签、不清 pending、不改 `instanceId`；失败按 `expiring` → 一次重握手 → `revoked` 仅重新配对。提权由宿主侧发起并落审计，手机端不自助提权，在途写按旧 scope 跑完。
- `interactions` 按设备角色分流：审批设备 `answer`、纯查看 `none`。`$events` / `$events/result` 拒绝 `none`，answering owner 且只能经同一 Peer 回复 waterfall，非 owner 只收 RBAC 广播。此为**框架层角色分流**；`answererState=stub` 时执行链按 §4.2「框架就绪、执行未落地」降级，不因角色为 `answer` 就宣称应答可执行。

### 3.3 分区

- `instanceId` 分区：线路、凭据、pending、快照、推送来源全按此隔离；切换电脑不合并、Cookie 重走握手。
- `activeEdition`（`local | remote`）与 `instanceId` 组成双键 `(activeEdition, instanceId)`，同一时刻一个 active；`ConnectionLine` / `ConnectionSummary` / `pendingApprovals` / `capabilities` 上次成功快照 / `linesRevision` / 离线缓存一律按 active 键取。切换为显式动作，走 L2 重新握手、**不合并**线路 / pending / 快照，Dock 高度恒定。
- 本地 Host 引擎可后台热着但不参与投影。禁止把两个 edition 的 `capabilities.lines` 合并成一张线路表。
- 推送深链的 `instanceId` 短标识补 `edition` 维度，不匹配则回落会话列表。

### 3.4 会话执行与在途写

- 排队项属**会话级队列、不进 L4 pending 表**，generation 切换不清空、按 `sessionId` 保留；停止生成作用于当前 generation；在途一元按 `requestId` 重放一次；审批与排队互不阻塞。
- 单 SSE 连接多路复用，`lastSeq` 是全连接序号，`pendingApprovals` 是跨会话总数，归档会话由 `approval/expired` 收敛。
- 换代窗口在途写分类：审批不受 `activationState`、分块幂等续传、管理类 503 重试且**复用同一 `requestId`**（否则双删/双改作用域）。模式切换竞态返回 409。
- 官方无 idle sweep，续期由 BFF 显式驱动；已 admitted unary 不因 socket 关闭而取消/重放。

### 3.5 宿主重启与回滚收敛

- `requestId` 去重窗口是进程内单调钟语义，宿主重启即清空；只从持久化事件重建，**jobs 无法重建**，不承诺「已恢复全部任务」。
- 整列回滚后 6 步收敛：快照按 releaseId 失效、前台重拉一次、`features` 按新 manifest 重算、紧急止血项需显式 reopen 并落审计、skew 计数切口径、不产生新列车号。

---

## 4. 稳定性与推送

### 4.1 四层防线

多通道容灾（`capabilities.lines` 现算的 LAN ingress / Cloudflare 命名隧道 / 宿主 tailnet / ZeroNews 云端隧道 / 节点小宝穿透与组网，主备由健康探测决定、不写死）、官方抖动重连（500ms / 1s / 2s / 4s / 8s / 10s 上限，50%–100% 抖动）、无 cursor 的状态重建（重开流 + 重拉 `session.history` + `subscribed.lastSeq` 比对补缝）、推送深链兜底。

去重键优先级：官方事件 seq → rpcId → gatewaySeq。历史与 live 增量走**同一条 fold**。容灾切换期间网关继续写 seq 缓冲、暂不下发，新 generation 后一次补发。generation 重建固定顺序：`ready` → `subscribed` → pending 按原 rpcId 回放 → 拉 history → 同一条 fold → `resolved` 收敛。

### 4.2 审批与提问

- pending 表**宿主侧唯一**，按 `rpcId` 广播到所有已认证 Peer；任一 `interactions=answer` 的 active owner Peer 应答即 `resolved` 全设备收敛。官方 `/api/respond` 目前是 stub、host 侧 pending 表与 wire answerer 未实现，因此 `not-pending` 呈「未受理」而非幂等成功；审批链按「框架就绪、执行未落地」降级，卡只读。
- `approval/expired` 帧：到期卡片原位收敛为弱化「已过期」，不留在 `pendingApprovals` 计数里。
- `question/requested` 是**独立通道与独立卡片**，不与审批合并计数；应答走 `client-response` 回填，稳定 `rpcId` 纪律与 L4 回放复用。

### 4.3 降级与推送

| 情形 | 行为 |
|---|---|
| `since` 命中网关环形缓冲 | 补发；`ready.cursorState=stale` + `stale-cursor` 帧为 SSE 帧内类型，HTTP 仍 200 |
| 缓冲溢出 | `STALE_CURSOR` → 重开流 + 重拉 history + `lastSeq` 补缝 |
| `capabilities` 端点 500 / 不可达 | 上次成功快照（带 `releaseId` + 时效标签），超时后 `features=[]` 保守降级，不缓存成永久能力，不触发 `CONTRACT` 不兼容分支 |
| 证书固定失败 / 私有 CA 过期 | 直接 `offline` + 「需重新配对」；禁止信任降级、`-k`、静默更新信任锚 |
| 通知权限被拒 | 不改 `phase`、不反复申请、不进可重试层；走「兜底的兜底」 |
| 推送渠道全挂 | 前台返回全量重拉一次；渠道健康低频探测，记录最后一次成功渠道 |
| 自动回滚触发 | 运行期触发器（见 §10.2 自动回滚行）成立即整列回滚并写诊断日志；发布期门禁拦截按 §8.4 单独判定 |

推送载荷脱敏复用单一 tap；`caseId` 带 `releaseId`，维度取值见 §10.4。

### 4.4 运行时预算

SSE 心跳 15s、`/health` 探测 3s、单轮重连 12 次上限、日志 1 MiB × 3 轮转 / 7 天采样、诊断包一键导出（审计侧只带条数，结构化诊断内容按 §4.10.5 限额）。locale 回退链与诊断日志 UTC+8 时间戳格式固定。审计不采样、留存 ≥ 诊断日志、轮转保最近 N 条。

**自举专项灰度指标**（只进灰度门禁，不进 `capabilities`、不新增能力位）：`bootstrapSuccessRate` / `pairSuccessRate` / `qrExpiryRate` / `cliChecksumFailRate`。`cliChecksumFailRate` 超阈值即自动整列回滚，与「换代 404 连续 ≥3」「401 率超基线 2 倍」同级触发器；四项与 §4.10.5 诊断日志 / 审计条数同源，不另开采集通道、不新增后台常驻轮询。

---

### 4.5 外部通道：宿主侧发布

ZeroNews（zeronew，零讯）与节点小宝（iepose），连同 §4.7 的 Tailscale / Cloudflare 命名隧道，四家 provider 均为**外部通道服务**，不是 DSH 插件包：其账号型客户端与凭据不进 `lib/mobile-v1/`、不进 `runtimeClosureHash`、不进 APK 交付物、不随 `releaseId` 发版（插件自携 CLI 资产属 §4.8.1 第一类，不在此列）。插件侧只承担**线路发现、采用与发布**；它们的客户端 / AuthToken / 隧道控制台由用户在宿主自行安装与绑定，统一引导入口见 §4.7 登录接口面板。

`capabilities.lines` 增补三条 `channel`（对应两类服务：ZeroNews 固定域名隧道 1 条、节点小宝穿透与组网 2 条），与既有 `lan` / `cloudflared` / `tailnet` 并列，**仍是 `source=host` 只读线路、上限 16**、每次现算；新增或轮换触发 `linesRevision` 单调计数（非能力位），只刷新线路区，不改能力位、不进 `ConnectionLine` 派生。

| channel | 服务形态 | 宿主侧发布内容 | 通道层门禁 |
|---|---|---|---|
| `zeronews` | 云端持续在线的 HTTPS 公网隧道，把 `dsh web` 的 `127.0.0.1:3080` 代理为稳定固定域名，支持绑定自有域名与 SSL；路由级流量编排与健康检查 | 固定 HTTPS 域名、`accessLayer`、`rotates:false`（固定域名不轮换） | BasicAuth、IP 白名单 / 黑白名单、地址围栏 |
| `iepose-map` | 内网穿透：一键把本地端口映射为公网访问地址，无需公网 IP / 路由配置 / 自建服务端 | 公网映射地址、`accessLayer`、`rotates:true`、`quota` 快照 | 访问区域、访问密码、来源限定三重防护 |
| `iepose-mesh` | 异地组网：同账号设备自动划入私密局域网，分配虚拟组网 IP（如 `100.66.x.x:port`），自研加密隧道 + 智能 P2P 打洞 | 虚拟组网 IP、`quota` 快照、`p2p` 标记 | 账号密码 / 绑定设备 / 加密链路、一次一密与动态密钥 |

**链路纪律**：三条通道的外部请求一律经 ingress door → lan-proxy 旁路 → 蓝绿分发表 → 代内 handler → sessionController，**不直达 Host 特权面**；Host 改写仍只放行 `${basePath}/*` 与 `/rtc/ws`，`--host 0.0.0.0` 仍不支持，`trustedHosts:host:port` 精确匹配、不采信转发头或 Origin、cookie `Path` 与 `basePath` 绑定全部不变。TLS 在通道侧终止不自动放行 `trustedHosts`；公告类地址不参与线路放行判定。

**通道层门禁不替代 6 步验签**：BasicAuth / IP 白名单 / 地址围栏 / 访问密码 / 来源限定只做"能不能到门口"，签名 Cookie、已认证 Peer、逐方法 scope 仍由 §3.2 与 §8.1 承担。通道层拒绝返回其自身 401 / 403，与 BFF 的 `FORBIDDEN_ORIGIN` / `UNAUTHORIZED` 分层归因，不互相映射、不合并成一条错误。

**ZeroNews 的回环来源约束**：官方配置类 API 只信任回环来源，把端口直接挂到局域网或公网域名会 403，明文 `http://IP` 还会破坏浏览器安全上下文（`crypto.randomUUID` 不可用）。因此 `zeronews` 线路必须经 HTTPS 公网域名 + ingress 改写为回环 origin 的链路，禁止把 `zeronews` 配成"直接绑 `0.0.0.0` 再挂域名"的旁路；`nginx + Harness` 式反代只在 ingress door 内生效。

**节点小宝配额**：套餐限制穿透条数（体验版 2 条 / 尊享版 4 条 / 专业版 6 条）、体验版穿透 1G 流量、中转带宽（2–4 / 12 / 15 Mbps）、绑定设备与访问授权数；P2P 通道不限速不限流量，中转才限速。`quota` 是**只读诊断快照**，耗尽时该线路标 `locked` 并给 `CapabilityHintRow` 一句原因，降级到其他通道，**不改 `phase`、不触发重新配对**；不把套餐档位下发给 APK 做业务判断。

**AuthToken 与凭据**：ZeroNews 控制台 AuthToken、节点小宝账号凭据、隧道密钥一律留在宿主，纳入 §9.3 脱敏白名单（由单一 tap 统一），不进二维码、静态资源、日志、诊断包、审计原文，也不下发到 APK。共装身份比对与 `dsh.profile.bundles` 解析顺序不因外部通道改变；四家 provider 登录是**可选增强、不是扫码前置**，默认路径见 §4.8。

### 4.6 外部通道：APK 侧消费

APK **不内嵌 ZeroNews / 节点小宝 SDK、不要求手机安装其客户端**（`iepose-mesh` 除外，见下），只消费 `capabilities.lines` 与配对二维码，延续"手机无需装第三方穿透 App"的优势；不新增后台常驻轮询，健康探测走既有五层分层。

| 场景 | APK 行为 |
|---|---|
| `zeronews` / `iepose-map` | 与 `cloudflared` / `tailnet` 同构：线路区列出、二维码只带稳定线路、按 `linesRevision` 刷新；`rotates:true` 的地址不进二维码，改由线路区现取 |
| `iepose-mesh` | 手机需装节点小宝并同账号登录取得虚拟 IP 才可用；未装时入口 `absent` 且提供等价可点入口说明，**不静默降级、不伪造可达**。APK 只识别 `100.x` 虚拟 IP 线路并做健康探测，不解析其组网协议 |
| 配额耗尽 / 访问区域拒绝 | 线路行 `locked` + 一句解释行，切到其他通道；`SCOPE_DENIED` 与通道层 403 分开呈现，不提示"重新配对" |
| P2P ↔ 中转切换 | 只改线路区 `p2p` 标记与延迟显示，不改 `phase`、不改 `ConnectionSummary` 20 字段口径、不进 `ConnectionLine` 派生 |
| 通道切换期间 | 网关继续写 seq 缓冲、暂不下发，新 generation 后一次补发；去重键优先级（官方事件 seq → rpcId → gatewaySeq）不变 |

**安全**：`zeronews` / `iepose-map` 只接受 HTTPS 入口，明文 `http://` 一律拒绝（APK Manifest 禁止明文流量）；固定 CA / 证书固定失败按 §4.3 直接 `offline` + 「需重新配对」，禁止 `-k` 与信任降级；虚拟组网 IP **不视为回环或可信来源**，不据此放宽 `trustedHosts` 或跳过 6 步验签。

**本地 edition**：回环 Host 的 `capabilities.lines` 仍可按 §6.1 挂这三条外出线路，但配对 / E2EE / 隧道降为可选；`activeEdition` 双键分区与 `linesRevision` 按 active 键取的规则不变。

---

### 4.7 登录接口面板（插件侧）

**形态与定位**：`localOnly` 网页 + CLI，**不进桌面面板、不进 APK**。面板是四家 provider 的**登录/绑定引导、状态查看与线路发布开关**，不替代各服务自己的控制台，不把凭据原文转发到 BFF 或 APK，不内嵌其登录 SDK。面板与 `capabilities.lines` 是**写侧 / 读侧**关系：面板写配置，lines 只读发布。

| provider | 面板登录 / 绑定动作 | 留在宿主的凭据 | 发布到 `capabilities.lines` | 面板可配门禁 |
|---|---|---|---|---|
| Tailscale | 设备授权 / auth key 引导，展示 tailnet 与设备在线态 | tailnet 身份、auth key | `tailnet`（`source=host`，宿主 tailnet 线路） | 不放行 `0.0.0.0`；Funnel 与同 tailnet 内配对边界给状态提示，不下发身份或密钥 |
| Cloudflare | 命名隧道凭据绑定；可选 Quick Tunnel 启用/停用 | 命名隧道凭据 / tunnel token | `cloudflared`（仅 Quick 带 `rotates:true`） | Quick URL 不进二维码；快速隧道不支持事件流时标 `degraded` 并给可操作错误 |
| ZeroNews | 控制台 AuthToken 绑定 → 关联客户端在线 → 域名 + HTTPS 隧道 | AuthToken、域名与 SSL 绑定 | `zeronews`（固定域名 `rotates:false`） | BasicAuth、IP 白名单 / 黑白名单、地址围栏 |
| 节点小宝 | 账号登录 + 绑定设备 → 穿透映射 / 组网开关 | 账号凭据、隧道密钥 | `iepose-map`（`rotates:true`）/ `iepose-mesh` | 访问区域、访问密码、来源限定；`quota` 只读 |

**状态机**：`absent`（未配置）→ `authorizing`（登录中）→ `online`（在线并发布）→ `degraded`（配额 / 区域 / 隧道不健康）→ `revoked`（解绑）。面板状态**不进 `capabilities`、不进 `ConnectionLine` 派生、不新增能力位**；配置变更只触发 `linesRevision` 单调计数（线路区刷新），配置变更本身不需要新 `releaseId`（契约变才需要）。五态中的 `revoked`（provider 解绑）与 §3.2 `peerState=revoked`（凭据被撤销）同名不同作用域，互不推导、不互相触发。

**认证与幂等**：面板写操作需 `admin` scope + 6 步验签 + 二次确认 + `requestId` 幂等 + 审计（只记 provider 与操作类型、不记值）；只读状态 `viewer` 可看。`localOnly` 网页经 `authorizeIndex` 兑换 authority 绑定 Cookie 后访问，**不接受匿名写**。换代窗口 `ACTIVATING 503` 时面板写按 §3.4 分类复用同一 `requestId` 重试；`enabled` true→false 的卸载走既有卸载行为，不改 `runtimeClosureHash`、不热更插件闭包。

**凭据落点**：四家 AuthToken / auth key / 隧道凭据 / 账号凭据一律留在宿主 OS 凭据存储或 `0600` 配置，纳入 §9.3 脱敏白名单（单一 tap 统一）；不进二维码、静态资源、日志、诊断包、审计原文、APK、`capabilities`、诊断明细展开区。面板的错误提示只显示状态与可操作出口，不回显凭据片段。

**错误分层**（面板侧，**不映射到手机端错误码表**）：`AUTH_REQUIRED`（未登录/未绑定）、`PROVIDER_OFFLINE`（关联客户端或隧道离线）、`QUOTA_EXHAUSTED`（套餐条数/流量/中转带宽耗尽）、`TUNNEL_CONFLICT`（域名/端口/映射冲突）、`ACCESS_LAYER_REJECTED`（通道层门禁拒绝）。手机端只看到对应线路 `locked` / `absent` + `CapabilityHintRow` 一句原因；通道层 401 / 403 与 BFF 的 `FORBIDDEN_ORIGIN` / `UNAUTHORIZED`、`SCOPE_DENIED` 仍按 §4.5 分层归因。

**与扫码路径的关系**：四家 provider 的登录/绑定是可选增强，§4.8 的「安装插件 → 自举 → 扫码即用」默认路径**不依赖任何外部账号**；面板未登录时只影响外出线路，不阻断回环/LAN 扫码。

**不变的边界**：`source=host` 只读、上限 16、每次现算；ingress door → lan-proxy 旁路 → 蓝绿分发表 → 代内 handler → sessionController 链路；Host 改写仍只放行 `${basePath}/*` 与 `/rtc/ws`；`--host 0.0.0.0` 仍不支持；`trustedHosts:host:port` 精确匹配、不采信转发头或 Origin、cookie `Path` 与 `basePath` 绑定；TLS 终止不自动放行 `trustedHosts`；`runtimeClosureHash` 与共同发布列车不含外部服务客户端。本地 edition 按 §6.1 挂外出线路时面板仍可用。

---

### 4.8 安装后自举与扫码即用

**目标**：安装插件后，插件自行部署所需 CLI 与最小运行件，用户**只需扫一次插件二维码**即可连接使用；四家 provider 登录（§4.7）是可选增强，不是前置步骤。

#### 4.8.1 资产归属（关键分界）

| 类别 | 内容 | 是否随 `releaseId` 发版 | 落点 |
|---|---|---|---|
| 插件自携 bootstrap 资产 | 网关 CLI、二维码/配对服务、mDNS 公告、werift 信令、回环 ingress door、可再分发的 Quick Tunnel 可执行文件 | **是**，进 `runtimeClosureHash` 与三方比对 | `lib/mobile-v1/bin/` + 资产清单 |
| 第三方账号型客户端 / 凭据 | Tailscale、ZeroNews、节点小宝、Cloudflare 命名隧道 token 及其 auth key / AuthToken / 账号凭据 | **否**，不进闭包、不进 APK、不随列车发布 | 用户宿主，经 §4.7 面板引导 |

**Cloudflare 的单列分界**：`cloudflared` 可执行文件属可再分发资产，进第一类；命名隧道的 tunnel token / 凭据属第二类，由用户经 §4.7 绑定。Quick Tunnel 用的是同一可执行文件、不需要账号，因此「无账号」不等于「无资产」；但它地址 `rotates:true` 且快速隧道不支持事件流，按 §4.8.2 只作可选增强、不作默认扫码线路。

「自行部署 CLI」= 部署**第一类**；插件不内嵌四家登录 SDK、不代替用户完成账号授权。这与 §4.5「外部通道服务不进 `runtimeClosureHash`、不随 `releaseId` 发版」不冲突——那条约束的对象是第三方服务与凭据，不是插件自身的可执行资产。

#### 4.8.2 自举链路

```
安装插件 → ctx.effect 一次性装配（先做共装身份比对）
  → 解出自携 CLI 资产，逐项 SHA-256 校验（目录 0700、文件 0600、只读落地）
  → 生成 instanceId（只一次，写 identity.json）与 (instanceId, ticket) 双键票据
  → 起回环 ingress + 二维码/配对服务 + mDNS；监督与自愈沿用既有机制
  → 面板/CLI 输出二维码（dshpair:// proto:1，120s 一次性配对码）
  → 手机扫码 → /connect 建 API Peer + 签名 Cookie → ready → 可用
```

- 自举**不新增后台常驻轮询**；监督/崩溃自愈沿用既有 `ctx.effect` 与退避机制。`enabled` true→false 卸载走既有卸载行为并撤销 CLI 资产，不清用户会话归档、不重生成 `instanceId`。
- 默认给出**至少一条稳定可扫线路**（回环/LAN ingress）；外出网络若需公网线路，仍要经 §4.7 登录命名隧道 / ZeroNews / 节点小宝。Quick Tunnel 可无账号但地址 `rotates:true` 且快速隧道不支持事件流，**只能作可选增强、不能作默认扫码线路**，不承诺「任何网络扫一次码都能用」。
- 换代窗口 `ACTIVATING 503` 期间自举写按 §3.4 复用同一 `requestId`，**不产生第二个 `instanceId`、不发新 `releaseId`**；CLI 资产变更属于闭包变更，必须新 `releaseId`（契约变才需要的口径不变）。

#### 4.8.3 二维码与扫码连接契约

- 内容：`dshpair://` proto:1 + `instanceId` 短标识（带 `edition` 维度）+ 一次性配对码（120s）+ 稳定线路（LAN / tailnet / named）；`(instanceId, ticket)` 双键，**首次成功即作废**。
- **不含** AuthToken、auth key、tunnel token、设备 token、Cookie 值、凭据、私有路径、包名、配置原文；`rotates:true` 地址不进二维码，改由线路区现取；纳入 §9.3 脱敏白名单（单一 tap 统一）。
- 扫码后走既有 `/connect` → 6 步验签 → 已认证 Peer → 签名 Cookie；**不绕过验签、不放宽 `trustedHosts`**；`authorizeIndex` 兑换 authority 绑定 Cookie 的语义不变。二维码只是配对入口，不是凭据。
- 过期 / 已用 / 来源不受信任 → 重新生成二维码并给可操作提示，**不改 `phase`、不要求重装插件；除重新取码外不触发其他动作**；`source_network_untrusted` 与配对码过期分开提示。

#### 4.8.4 状态与失败处置

`bootstrapState` 四态：`absent | deploying | ready | failed`，是 `capabilities` 的**只读诊断位**（与 `sandboxProviderState` / `answererState` / `edition` 同层），**不新增能力位**、不进 `ConnectionLine` 派生、不与 §4.7 面板五态互相推导。

| 失败 | 行为 |
|---|---|
| CLI 资产 SHA-256 不符 / 伴生件缺失 | **硬失败 + 可操作错误**，不静默降级到无认证回环、不伪造二维码 |
| 共装身份比对命中非本包提供者 | 只禁用自举、不阻断 v1；给明确提示 |
| 四家 provider 未登录 / 登录失败 | 不影响默认扫码路径；仅外出线路 `absent`/`locked` |
| 换代窗口 / 503 | 复用同一 `requestId`，`instanceId` 不变 |
| 二维码过期或已用 | 重新生成，不改 `phase`、不重装插件 |

**不变的边界**：`source=host` 只读、上限 16、每次现算、`linesRevision` 触发线路区刷新；ingress door → lan-proxy 旁路 → 蓝绿分发表 → 代内 handler → sessionController；`--host 0.0.0.0` 仍不支持；`trustedHosts:host:port` 精确匹配、不采信转发头或 Origin、cookie `Path` 与 `basePath` 绑定；TLS 终止不自动放行 `trustedHosts`；本地 edition 的 `(activeEdition, instanceId)` 双键与按 active 键取 `linesRevision` 不变。重入、资产钉扎与配对生命周期细则见 §4.9。

---

### 4.9 自举重入、资产钉扎与配对生命周期

#### 4.9.1 重入矩阵

自举是**幂等**的：重入只做只读校验与状态对齐，不重复解包、不重复建服务、不重生成 `instanceId`。

| 触发 | 自举动作 | `instanceId` | 二维码 | `linesRevision` |
|---|---|---|---|---|
| 首次安装 | 全量装配 | 生成一次，写 `identity.json` | 生成 | +1 |
| 同版本宿主重启 / `ctx.effect` 重放 | 只读校验 + 监督态对齐 | 复用 | 旧未用码继续有效 | 不变 |
| 覆盖升级（资产清单哈希不变） | 只读校验 | 复用 | 不重发 | 不变 |
| 覆盖升级（资产清单哈希变，随新 `releaseId`） | 重解包 + 校验 | 复用 | **重发**，旧未用码作废 | +1 |
| 换代窗口 `ACTIVATING 503` | 挂起至提交，复用同一 `requestId` | 不变 | 不生成第二套 | 提交后按上两行判定 |
| 校验失败后用户显式重试 | 从失败点重做，不跳过 SHA-256 | 复用 | 成功前不出码 | 不变 |
| `enabled` true→false 卸载 | 撤销 CLI 资产与服务 | **保留** `identity.json` | 全部作废 | +1 |
| 卸载后重装 | 全量装配 | 复用（不重新配对历史设备） | 生成 | +1 |

禁止出现「`bootstrapState=ready` 但资产清单哈希与 `runtimeClosureHash` 不一致」的中间态；不一致即回 `failed` 并给可操作错误。

#### 4.9.2 资产清单与平台钉扎

`lib/mobile-v1/bin/cli-assets.json` 每行含 `name / version / os / arch / sha256 / executable / readonly`，**清单本身进 `runtimeClosureHash` 与三方比对**；`cliAssetsHash` 是清单摘要的短标识，只读诊断位，不显路径、不显二进制内容。

- 三平台矩阵：Windows（x64/arm64）、macOS（x64/arm64，含公证 / Gatekeeper 提示）、Linux（x64/arm64，可执行位）；`os/arch` 不匹配即 `PLATFORM_MISMATCH` 硬失败，不尝试运行异平台二进制。
- `version` 与 manifest 的 `dsh --version` peer 范围、精确版本豁免对齐；资产版本变更属闭包变更，必须新 `releaseId`。
- 落盘只读、目录 0700 / 文件 0600；**不联网下载未验签二进制**、不改系统 PATH、不写全局配置、不注册开机自启项（沿用既有宿主监督机制）。
- 失败分类封闭枚举：`ASSET_MISSING` / `CHECKSUM_MISMATCH` / `PLATFORM_MISMATCH` / `SUPERVISOR_FAILED` / `PORT_CONFLICT`（字段见 §9.1 `bootstrapFailure`；回滚处置见 §4.10.3；`PORT_CONFLICT` 另见 §4.9.6）。分类只进诊断与审计，不映射到手机端错误码表。
- **完整性与来源认证分开**：`sha256` 只证完整性，不证来源；来源由「资产随同一 `releaseId` 发布链 + 清单进 `runtimeClosureHash` + ①′ 三方比对」承担。不执行工作区内同名二进制、不加载用户可写路径的资产、不接受运行期替换的单文件；资产变更只能经新 `releaseId` 的整目录恢复（§4.10.3）。

#### 4.9.3 二维码呈现与可达性预判

- 同源两处输出：`localOnly` 网页（经 `authorizeIndex` Cookie）与 CLI stdout；两者生成**同一个** `(instanceId, ticket)` 票据，不各发一套码。
- 取码方式：同屏扫描 / 截图 / 复制 `dshpair://` 链接；复制文本同样按零凭据纪律处理，不附带 Cookie、token 或路径。
- **可达性预判**：二维码内稳定线路按手机当前网络给出弱化提示——LAN 线路在蜂窝网络下提示「需同一 Wi-Fi」，tailnet / named 线路按健康探测结果标可达态；**不伪造可达、不自动改写二维码内容**，提示不进 `ConnectionLine` 派生、不改 `phase`。
- `rotates:true` 地址与 Quick Tunnel 仍不进码；外出网络需 §4.7 登录公网线路，预判只做提示不做通道切换。
- **截图 / 复制文本视为短期敏感材料**：不写日志、不进诊断包、不自动上传到任何服务；120s 单调钟 + 首扫即作废 + 零凭据共同约束肩窥与留存风险。回环服务不响应未带签名 Cookie 的探测，探测结果不回显资产版本、清单路径或 `identity.json` 内容。

#### 4.9.4 配对后首屏与撤销联动

- `ready` 后**不自动新建会话**；首会话走 §7.2 的 `workspaceId` 必传契约，无已注册工作区时给可操作引导，不静默回退 `cwd`。
- 撤销设备：该设备签名 Cookie 失效、`(instanceId, ticket)` 票据作废、已生成未用二维码作废；**重新生成二维码不影响其他已配对设备**；在线撤销与离线「配对已过期」分开提示，不向未知令牌暴露设备是否曾被移除。
- 多宿主扫码：按 `(instanceId, ticket)` 双键 + `activeEdition` 分区；切换电脑沿用既有配对、**不重扫**；撤销只作用于目标 `instanceId`，不跨分区。
- 清除数据 / 卸载的权限边界沿用既有规则；撤销不是回滚，不产生新 `releaseId`、不清会话归档。

**设备库契约**：`devices.json` 按 `(activeEdition, instanceId)` 双键分区，每行含 `deviceId` / 名称 / `scope` / 凭据引用 / 最近连接 / 固定 CA 引用；凭据引用与固定 CA 用宿主 OS 凭据存储或等价 Keystore 加密，文件 0600、目录 0700。**不进 `capabilities`、不进 APK、不进二维码**。单 `instanceId` 设备行有独立上限 16（与 `capabilities.lines` 上限 16 是两套独立上限，不互相占用）；达上限时拒绝新配对并给可操作错误，**不静默挤掉最旧设备**。暂时无法解密时报告错误，不当成空列表、不用新凭据覆盖；库损坏同理。重命名 / 排序只改显示，不改 `deviceId` 与凭据引用。撤销 = 删目标行 + 票据作废 + 签名 Cookie 失效 + 未用二维码作废（与 §4.10.4 撤销优先一致）；在线撤销与离线「配对已过期」分开提示，不向未知令牌暴露设备是否曾被移除。

#### 4.9.5 时钟与诊断

- 120s 配对码过期用**宿主单调钟**判定，不受墙钟调整 / NTP 回拨影响；与 §3.5 的 `requestId` 去重窗口同属一条时间轴。日志里的时间戳仍用 UTC+8 格式化，二者不混用。
- `bootstrapState` / `cliAssetsHash` / 失败分类在稳定性面板**只读**呈现；诊断包按 §4.10.5 统一限额（只读诊断位 / 失败分类 / 短标识 / 线路摘要 / 审计条数），**不带资产二进制、清单原文、票据值、`identity.json` 内容**；审计只记操作类型与 provider / 资产名，不记值。

#### 4.9.6 回环端口与本地 edition 共存

- 自举回环 ingress 与本地 edition 回环 Host **分端口、分 authority、分 cookie `Path`**，不复用同一签名 Cookie；两者都按 `activeEdition` 双键隔离。
- 端口冲突 → `PORT_CONFLICT` 硬失败 + 可操作错误；**不静默换端口**后让旧二维码继续有效。确需换端口时，必须重发二维码 + `linesRevision` +1，并作废旧未用码。

**不变的边界**：§4.8.4 全部边界；`source=host` 只读、上限 16、每次现算；6 步验签、`trustedHosts:host:port` 精确匹配、不采信转发头或 Origin、`--host 0.0.0.0` 仍不支持；`bootstrapState` 只读、不新增能力位、不进 `ConnectionLine` 派生；不新增后台常驻轮询。首次运行引导、CLI 命令面与资产回滚收敛见 §4.10。

---

### 4.10 首次运行引导、CLI 命令面与资产回滚收敛

#### 4.10.1 首次运行引导与权限时序

`bootstrapState=ready` 只代表宿主侧就绪；用户第一次使用还有一条独立的呈现链，不把引导状态写进 `capabilities`、不新增能力位。

```
宿主侧：二维码/配对面板首次打开 → 一次性展示线路说明与复制入口
手机侧：启动 → 扫码（相机权限按需申请）→ /connect → ready
       → 通知权限 / 后台提醒按显式时机申请 → 首会话引导
```

| 权限 / 动作 | 申请时机 | 拒绝后 |
|---|---|---|
| 相机（扫码） | 用户点「扫码」时 | 不阻断；可改用复制 `dshpair://` 链接 / 截图识别，不反复弹窗 |
| 通知 / 后台提醒 | `ready` 后、首次任务完成前显式申请 | 沿用 §4.3：不改 `phase`、不反复申请、走「兜底的兜底」（前台返回全量重拉一次） |
| 电池优化白名单 | 仅当用户开启后台提醒时给一次可操作引导 | 不强制、不改 `phase`、不伪装成连接失败 |
| 首会话引导 | `ready` 不自动建会话；无已注册工作区时给可操作提示 | 不静默回退 `cwd`，按 §7.2 `workspaceId` 必传契约 |

引导是**一次性呈现态**，不后台常驻、不轮询；宿主侧面板与 CLI stdout 的引导文案同源，不各写一套。引导完成后不产生新 `releaseId`、不改 `linesRevision`、不改 `bootstrapState`。

#### 4.10.2 CLI 命令面

§4.7 的 `localOnly` 网页 + CLI 中的 CLI 侧命令契约（网关自造，不新增官方 method）：

| 命令 | 类别 | scope | 输出 |
|---|---|---|---|
| `status` | 只读 | `viewer` | `bootstrapState` / `cliAssetsHash` / `bootstrapFailure` / 线路摘要 / `instanceId` 短标识 |
| `pair` | 写 | `admin` | 输出同一个 `dshpair://` 二维码或链接（与面板同源同票据），首次成功即作废 |
| `bootstrap verify` | 只读 | `viewer` | 逐项 SHA-256 结论与 `os/arch` 匹配结果，不显资产二进制与清单原文 |
| `bootstrap retry` | 写 | `admin` | 从失败点重做，不跳过校验；复用同一 `requestId` 与 `instanceId` |
| `revoke --device` | 写 | `admin` | 按目标 `instanceId` + 设备撤销，重发码不影响其他已配对设备 |
| `doctor` | 只读 | `viewer` | 诊断包（只带状态 / 分类 / 短标识 / 审计条数） |

- 写命令一律 `admin` scope + 6 步验签 + 二次确认 + `requestId` 幂等 + 审计（只记命令名与操作类型）；`localOnly` 网页与 CLI 共用同一套鉴权链，CLI 不因「在本机运行」而跳过验签。
- 输出经 §9.3 脱敏白名单由**单一 tap 统一**处理：不显 AuthToken / auth key / tunnel token / Cookie 值 / 票据值 / `identity.json` / `cli-assets.json` 原文 / 资产二进制 / 私有路径与包名；错误提示只给分类与可操作出口，不回显 `details` 自由文本。
- 换代窗口 `ACTIVATING 503` 时写命令按 §3.4 复用同一 `requestId` 重试；`doctor` 在 503 期间只读可跑，不触发写。
- 命令退出码与 `bootstrapFailure` 五分类、面板五类错误**分层归因**，不映射到手机端错误码表；手机端仍只见线路 `locked` / `absent` + 一句解释行。

#### 4.10.3 资产升级失败与整列回滚收敛

把既有整列回滚 6 步收敛（U22）落到 CLI 资产目录，避免「manifest 回滚了、资产目录还是新版本」：

1. 回滚后先比对 `cliAssetsHash` ↔ `runtimeClosureHash` ↔ manifest 闭包，不一致即 `bootstrapState=failed` + `CHECKSUM_MISMATCH`，不继续对外出码。
2. 资产目录按上一 `releaseId` 的清单整目录恢复（只读、0700/0600），期间 `pair` / `bootstrap retry` 挂起，不产生第二个 `instanceId`、不发新 `releaseId`。
3. 恢复完成 → `bootstrapState=ready` → 前台返回重拉一次 `capabilities` → `linesRevision` +1 → 未用旧码作废并按需重发。
4. `features` 按新 manifest 重算、`privilegedStates` / `surfaceStates` 同步重算；紧急止血项需显式 reopen 并落审计。
5. 回滚不产生新列车号、不改 `CONTRACT`、不清凭据与会话归档；skew 计数切回滚口径。
6. 自动回滚触发器（换代 404 连续 ≥3 / 401 率超基线 2 倍等）触发时，资产目录与鉴权链**同进退**，不得出现「资产是新版、鉴权回退」的中间态。

升级过程中资产校验失败不静默降级、不伪造二维码、不回退到无认证回环；给了可操作错误后由用户显式 `bootstrap retry` 或整列回滚收敛。

**发布倾斜窗口（skew window）内的资产纪律**：宿主插件热更即时、APK 渠道灰度/审核/手动更新有延迟，必然出现版本倾斜。窗口内资产目录按宿主侧新 `releaseId` 清单，但**契约只增不删、废弃字段保留 ≥2 个 `releaseId`、只允许不改契约的修复性热更**；资产目录**不因 APK 倾斜回退**，也不允许在窗口内热更资产（资产变更必须新 `releaseId`）。倾斜期间自举重入仍按 §4.9.1 判定，不重复解包、`instanceId` 不变；`cliAssetsHash` ↔ `runtimeClosureHash` ↔ manifest 一致性校验在倾斜期间照常执行。超窗只告警，不断连、不清凭据、不强制用户升级。

#### 4.10.4 并发扫码与票据竞争

| 竞态 | 裁决 |
|---|---|
| 两设备几乎同时扫同一 `(instanceId, ticket)` | 宿主侧对票据做一次性原子消费，**只有一个 winner**；loser 返回「配对码已使用」可操作错误，不弹「已由其他设备处理」、不改 `phase`、不自动重发码 |
| 面板与 CLI 同时 `pair` | 同源同票据，后一次调用返回当前有效票据，不生成第二套码、不作废 winner 流程 |
| 扫码中票据过期（120s 单调钟） | 在途 `/connect` 按 `UNAUTHORIZED` 收敛，不建立半成品 Peer；用户重新取码 |
| 撤销与在途扫码并发 | 撤销优先：票据作废、已建 Cookie 失效；在途请求按 401 收敛，不留幽灵设备 |
| 换代 503 与扫码并发 | 挂起至提交，复用同一 `requestId`，不生成第二套票据 |

去重键仍是官方事件 seq → `rpcId` → `gatewaySeq`；票据竞争结果不进 `ConnectionLine` 派生、不进 `pendingApprovals` 计数。

#### 4.10.5 自举可观测与限额

- `bootstrapState` 迁移与 `bootstrapFailure` 分类写**诊断日志**（UTC+8 格式化时间戳），120s 时效与重入节流仍用单调钟，两者不混用；日志体积 / 轮转 / 采样沿用 §4.4（1 MiB × 3 / 7 天）。
- **诊断包统一限额**（`doctor` 与 §4.9.5、§9.3、§10.2 同源，本文唯一口径）：只带 `bootstrapState` / `bootstrapFailure` / `cliAssetsHash` 短标识 / 线路摘要 / 审计条数等**结构化只读诊断内容**；**不带**资产二进制、清单原文、票据值、`identity.json`、Cookie 与凭据、审计原文及 §9.3 白名单中任何值或原文。「审计侧只带条数」指审计管道，不限定诊断包只能含条数。沿用 U26 两条管道独立。
- 审计只记 `pair` / `revoke` / `bootstrap retry` / 面板写 / 资产回滚的命令名与操作类型，不记值；审计不采样、留存 ≥ 诊断日志。**审计允许项统一**：命令名 / 操作类型 / provider / 资产名属分类标识，可入审计；值、配置原文、凭据、路径与包名属 §9.3 白名单，一律不记。§4.9.5、X38、X53、X59、B.7、B.8 的「只记类型与资产名」「只记命令名与操作类型」「只记 provider 与操作类型」均为本条的不同侧面表述，不互相冲突。
- 不新增后台常驻轮询：渠道健康、线路现算、监督自愈、引导呈现全部沿用既有分层与触发点。

**不变的边界**：§4.8.4 / §4.9.6 全部边界；`source=host` 只读、上限 16、每次现算；`bootstrapState` / `cliAssetsHash` / `bootstrapFailure` 只读、不新增能力位、不进 `ConnectionLine` 派生；6 步验签、`trustedHosts:host:port` 精确匹配、`--host 0.0.0.0` 仍不支持；`localOnly` 网页 + CLI 形态不变；四家 provider 登录仍是可选增强、不作扫码前置。

---

## 5. 官方接口基线

### 5.1 入口与下行

- 入口是 `POST /api/` 统一分发，约 50 方法在 `rpc-map.ts`；信封 `{"type":"client-request","rpcId","method","payload"}`。四象限判别 tag：`client-request` / `server-response` / `server-request` / `client-response`；应答体是 `RpcReceipt`。
- 下行是 `/api/events.mux` + `/api/events.host` 两条 WS；GET 返回 426、无 SSE 回退；就绪还需 `host.describe` 成功。BFF SSE 属网关自造，**不得伪装成 `events.mux`、不得复用 `toFetchHandler` 的 SSE 给网络端**。
- `RpcResultT = {ok:true;value} | {ok:false;error}`，业务错误不 throw；transport 故障另分一层。unary 默认 30s `AbortSignal.timeout`，`host.pickDirectory`、`command.execute` 不设时限。未知 method 在信封 parse 即 `bad-request`。
- 无 `protocolVersion`（`host.describe` 无此字段），client 与 host 绑定发布；独立客户端的版本耦合由 manifest 承担。**不做续传 cursor**（`since` 签名留座、传了忽略）。
- 事件与内容块是 core 类型透传；`session.event` 经 `session/event` 发，历史与 live 增量同一条 fold。

### 5.2 信任栅栏

- 特权方法集以空信任表过栅栏、钉回环：`host.pickDirectory`、`host.openPath`、`settings.*`、`credentials.*`、`agentPreset.read/copy/openDocument/remove`、`llm.balance`、`llm.discoverModels`。`agentPreset.list` 与 `agentPreset.select` 不在特权集。其中 `llm.balance` 是**栅栏历史登记项**：该 Remote 已在 0.1.7-rc.2 移除（§5.3），当前不作为可代理方法，手机端消费 BFF 侧余额快照端点（§8.2），**不复活 RPC**；其余特权方法逐方法归入 §8.2 三档。
- Host 必须为回环 / 等于监听器绑定 IP 字面量 / 匹配 `trustedHosts:host:port`；WHATWG 默认端口归一化；**不采信转发头或 Origin**；拒绝 `sec-fetch-site: cross-site`；附带 Origin 必须指向同一 authority。来源拒绝 403、可信但未认证 401。不支持 `dsh web --host 0.0.0.0`。
- TLS 不自动放行 `trustedHosts`；公告地址（`--public-url`）不参与 `capabilities.lines` 放行；**外出线路口径** cookie `Path` 与 `basePath` 绑定，改 `basePath` 必须换代，回环与自举 ingress 口径见 §3.2。
- **栅栏是可达性策略不是认证**；ingress 把 Host 改写为回环 origin 仅用于放行 `${basePath}/*` 与 `/rtc/ws`。`scope` 是可见性隔离、不是安全边界。

### 5.3 官方语义要点

- `agentPreset.list` 只给 id + 信任级别，展示元数据由 BFF 派生；`session/create` 接受 `cwd` 或 `workspaceId`，**只传 cwd 不挂 workspace**，只有带 `workspaceId` 才调 `attachSession`。
- `SessionHistoryRecord` 是 packed row，按 seq 区间去重；`loadOlder()` 50 message / `loadThrough(seq)` 200 message 分页。
- 只有物理载体断开才自动恢复；业务/连续性错误终止 stream 且可见、不自动重试。
- 运行时二进制始终要求显式配置（`DSH_CORDIS_CONFIG` 或 argv 位置参数），缺了报错退出；每次启动必须显式指定 Harness home，绝不偷读 `~/.dsh`；DeepSeek 适配器读 `DEEPSEEK_API_KEY` / `DEEPSEEK_BASE_URL`，持久化 / bash / fs 用 `DSH_SESSION_ROOT` / `DSH_CWD`。
- `dsh.profile.bundles` 先从安装目录解析组合包、再从 profile 自身 `node_modules` 解析；往分发物加插件就是根 `package.json` 加一行依赖再重新构建。SDK / ACP 是 profile 不是独立公开命令。精确版本豁免进 manifest。
- `dsh-llm` 在 0.1.7-rc.2 已移除 `llm.balance` Remote，只暴露 `listProviders` / `listConfigurableProviders` / `discoverModels`。
- 桌面余额胶囊 0.4.0 起改为插件自带 host 半提供数据，客户端只收投影后快照，Key 始终留在宿主进程内；未配置 Key 时 `supported:false`、弱化占位而非报错。

### 5.4 官方基线挂接补注

本节把 §5.1–§5.3 的官方语义逐项投影为手机端契约。**不扩编号空间、不新增能力位、不新增 `capabilities` 字段、不新开订阅与下行 socket**；10 项均挂既有 X 断言（括号内），并入动作见 §12.2 官方基线挂接提示。本节与 §5.1–§5.3 冲突时以本节为执行口径，§5.1–§5.3 保留为官方基线陈述。

**server-request 四象限桥接**（X1 / X6）：需客户端回填的 `server-request` 由 BFF 统一投影为「请求帧 + 稳定 `rpcId` + 同一 Peer 回填」，超时口径沿用 30s unary 默认，官方未设时限者由 BFF 侧计时、**不改官方方法**。`client-response` 只作回填载体，不新注册 method、不造第二套 DTO。审批与人工提问仍按 §4.2 为**两条独立通道**，不并入通用回填，也不进 L4 pending 表。

**`command.execute` 在途与取消**（X6 / X56）：与 `host.pickDirectory` 并列为官方「不设时限」方法，但**不在 §5.2 特权集登记项中、不进 §8.2 三档白名单**。手机端呈现为会话级在途一元 + 用户显式取消；取消不产生 L4 pending、不弹二次确认审批，在途一元按 `requestId` 重放一次（§3.4）。`ArrayBuffer` 附件恢复走 §2.1 multipart null 占位信封，不另造 DTO。

**`/api/events.host` 归属**（X1 / X21）：host 侧下行 WS 由**宿主侧 BFF 消费**，不进 APK、不进 Dock、不进 `capabilities.lines`、不进 `ConnectionLine` 派生。其只读投影类内容经 §7.3 单一事件流 + `SessionControlStream` baseline 进右抽屉，不新开订阅、不新开下行 socket；与 BFF SSE 是两条不同通道，不互相伪装、不合并。

**`details` 必填与脱敏边界**（X4 / X56）：官方 `RpcResultT` 的 `details` 在服务端**必填**；BFF 边界按 §9.3 单一 tap 脱敏，UI / 日志 / 诊断包 / CLI 输出**不回显自由文本**，但**不得因脱敏而省略该字段**——省略会违反官方错误模型。§9.2「错误码到文案 / 分类 / 按钮 / 落点唯一映射」消费的是分类，不是 `details` 原文。

**`authenticatedUrl` 落点**（X13）：只在宿主侧启动授信链使用（引擎 stdout launch token → 门卫一跳 → `authorizeIndex` → 签名 Cookie），与 §6.2 同源；不进二维码、`capabilities.lines`、推送载荷、静态资源、诊断包、审计原文，APK 不构造该 URL。它换的是页面会话，API Peer 仍由 `/connect` 独立建立。

**`cookieMaxAgeDays` 基线**（X4 / X14）：30 天进 manifest，与 `dsh --version` peer 范围、精确版本豁免、`runtimeClosureHash` 同层；不进 `capabilities`、不进 §9.1 字段字典。改值随 manifest 生效，不单独开列车、不热更闭包。与 `peerState=expiring` 临期续期是**两件事**（Cookie 寿命 vs 凭据临期），互不推导、不互相触发。

**历史分页落地**（X21）：`SessionHistoryRecord` packed row、`loadOlder()` 50 message / `loadThrough(seq)` 200 message 作为手机端只读面板的**分页规则**；seq 区间去重走 §4.1 同一条 fold 与去重键优先级（官方事件 seq → `rpcId` → `gatewaySeq`），**不与网关自造 `since` / 环形缓冲、§7.3 游标世代混用**。不新开订阅、不造第二套 DTO；分页结果不进 `ConnectionLine` 派生。

**`fs-observation-policy` 消费边界**（X7 / X9）：换 Android Provider 后观察事件门仍默认 `disabled:true`；启用时其事件只进**诊断日志**（UTC+8、1 MiB×3 / 7 天）与稳定性面板只读区，不进 `capabilities`、不进 `ConnectionLine` 派生、不进诊断包白名单外任何值或原文。不改变 §6.3 七条契约、不改变 fail-closed；`os/arch` 与 `targetKey` 不透明纪律照常适用。

**Tailscale Funnel 写死**（X31 / X37）：Funnel **不发布为 `capabilities.lines` 线路、不进二维码、不进 §4.6 APK 消费表**；§4.7 面板只给状态提示，同 tailnet 内配对边界同理。`source=host` 只读、上限 16、每次现算、`linesRevision` 触发规则全部不变；不据此放宽 `trustedHosts` 或 6 步验签。

**其余官方 `ui-*` 客户端插件登记**（X20 / X24）：`surfaceStates` 13 键覆盖的 12 项按 §7.2–§7.4 呈现；官方 27 个客户端插件中其余 `ui-*` 在手机端统一登记为 **`absent` 且不新增等价入口、不新增能力位、不新增编号**。已落入 §7.4 P2 的 `ui-theme` / `ui-workspace` / `ui-permission` / `ui-model-selection` 按其条文执行；桌面壳专属按 §7.4 维持不对齐。**不实现不等于缺功能**，不得据此回填新 `surfaceStates` 键。

---

## 6. 本地 Host edition

### 6.1 形态

远程 edition 连电脑上的 DSH（默认）；本地 edition 在手机 127.0.0.1 起内置精简 Host，原生页面即本地 Host 客户端。两者同一 `releaseId` / manifest / 联合门禁；`/api` 与双下行 WS 契约不变，BFF SSE 仍属网关自造，信任栅栏默认回环天然成立。

本地 edition 内部同包版本一致，skew window 退化为 edition 间切换的兼容口径；共同发布列车的 APK 渠道倾斜仍按 §4.10.3 处理，二者不互相推导；`capabilities.lines` 只剩回环 + 可选外出线路，配对 / E2EE / 隧道降为「连电脑时可选」；组合包从插件内代变成内置 Host 组合，adopt 四门面只剩回环，werift 仍用于外出。

### 6.2 启动授信与显式配置

```
引擎 stdout 捕获 launch token
  → 门卫/壳内一跳消费 GET /?token=…（只此一跳）
  → 303 干净 ./ + Set-Cookie（authority 绑定）
  → 之后 /api 与双下行 WS 只带 Cookie，不再出现 token
```

令牌不进 APK 静态资源、二维码、推送载荷、诊断日志、诊断包、审计原文；纳入脱敏白名单。启动令牌换的是页面会话，API Peer 仍由 `/connect` 独立建立。

APK 启动时显式注入 `DSH_HOME`（应用沙箱内绝对路径）+ `DSH_CORDIS_CONFIG`（随包 `cordis.yml`）+ `DSH_SESSION_ROOT` / `DSH_CWD`；模型凭据经 Android Keystore 取出后注入环境变量，不落 `cordis.yml` 明文、不进诊断包。缺任一即启动失败且给可操作错误，不静默回退、不偷读外部路径。手机内 loopback HTTP 不设 Secure，外出线路按 TLS 补 Secure 与 cookie Path，两条路径不混用。

### 6.3 沙箱接缝：A 收编 B

`ctx.fs` + `ctx.subprocess` 整组换成 Android Provider，`ctx.sandbox` **不挂载或仅作策略声明**。PRoot / `libnode.so` / `android:process=":bg"` 降级为 `ctx.subprocess` Provider 的启动载体，负责「进程在哪冒出来」，不再承担 `confine()`；`runnerCommand` 覆盖的启动参数拼装留在 subprocess 实现内。

依据：能力 seam 三角色为 Definition / Provider / Consumer，Provider 与 Consumer 都只依赖 Definition；`ctx.fs` 与 `ctx.subprocess` 一起定义**一个执行世界**，同组 Provider 必须描述同一套路径命名空间、可执行文件、进程、终端会话。容器、microVM、远程执行是完整能力 seam 的同级实现，**不是 `ctx.sandbox` 的提供方**。

`ctx.sandbox` 不挂载时，`sandbox-policy`、`permission-presets`、审批 waterfall、`SandboxMode` 词汇与工具 schema 全部不动。Android UID DAC + 每应用 SELinux 沙盒 + seccomp-bpf + 分区存储是**唯一真实执行边界**；Node 内不叠加第二层沙箱。

`ctx.fs` 接入点：`targetKey` 是品牌化不透明 id，消费方可显示 `displayPath` 但禁止解析；`processPath(target)` → 子进程可打开的规范化绝对路径，`processPathFromHostPath(hostPath)` → 仅当执行世界共享宿主文件时映射，`fileUrl(target)` → 平台语法 `file:` URI，`contains` → 判断目标是否落在目录内。`fs-observation-policy` 的可选事件门（`disabled:true` 默认）不变。

必复刻契约七条：
1. 只有 `read-only` / `workspace-write` 送 Provider；`danger-full-access` 消费方直接 spawn 原始 argv、不调用 `ctx.sandbox`。
2. `SandboxMode` 只管控文件效果；网络与进程可见性不在词汇内。
3. 无可用后端抛 `SANDBOX_UNAVAILABLE`；静默无隔离透传永远不合法（fail-closed）。
4. `denialSignatures` 是后端自身方言（bwrap→EROFS、Landlock→EACCES、Seatbelt→EPERM），**先判 `runnerFailureRules` 再判 denial**，不取跨后端并集。
5. 链序功能探测、`probeTimeoutMs` 5000、首个可用结论在 Provider 生命周期内缓存；全失败则平台不可用。
6. 策略随调用走（`SandboxPolicy`），不随 Provider 身份；部署默认模式与 workspace root 不变。
7. 工具参数 / 结果 / 失败信息、`tool/result.data.meta` 原样透传，不造第二套 DTO。

短期 POC 允许临时挂 Android `SandboxProvider`，但不得成为最终形态，且必须：诚实报 `enforcement=partial`（是报告的事实不是承诺）、`capabilities` 不宣称已沙箱并标 `provider=poc`、落审计、UI 显示权限档位、有明确到期迁移项。PRoot 是 ptrace 逐 syscall 改写、共享宿主内核只改视图，产不出 `denialSignatures` 方言，syscall 密集负载有 2–10× 开销。

### 6.4 生命周期与发布

- 引擎属 `android:process=":bg"` 前台服务；被 LMK / 用户强停后由显式用户动作或前台返回重启，不新增后台常驻轮询。会话持久化（JSONL）在应用沙箱 `DSH_SESSION_ROOT` 下，重启后只从持久化事件重建，jobs 不重建。
- 覆盖安装缓存格式带版本号 + `(activeEdition, instanceId)` 双键，不符即丢弃回源，session root 不迁移不清空。清除数据 / 卸载即丢，设置 / 关于提供显式导出会话归档与诊断包入口，不自动上传。低电量只影响分块与探测节奏，不触发引擎停机。
- 列车新增交付物：**Node 引擎 AAR / rootfs.bundle / 构建期自签名伴生件 / ABI 声明**，与 APK 同一 `releaseId`；`dsh --version` peer 范围与精确版本豁免进 manifest。
- 内置插件闭包成为 release manifest 字段 `runtimeClosureHash`；**变更必须新 `releaseId`、不走热更**，三方比对新增「manifest 闭包 ↔ 引擎内插件集」一致性项。伴生件缺失硬失败。
- 发布渠道风险显式登记：Android 14+ 动态加载文件必须只读；远程来源 DCL 有 Play 政策风险；targetSdk 高等级 W^X 会阻断 fork+exec 内置运行时，Node 类应用可能只能走侧载 / 企业分发；jitless 平台无 WebAssembly；execve 受签名域管辖。这些是发布渠道决策，不改运行时契约。

---

## 7. 桌面与 APK 功能入口

### 7.1 呈现纪律

主干（会话 / 流式 / 审批框架 / 模型 / 预设 / 插件分组 / 工作区树 / 文件分块 / 连接状态机 / 稳定性 / 推送 / 共同发布）已对齐。以下 12 项补齐「连上之后用户能点什么」，统一挂 `capabilities.surfaceStates` 只读诊断映射（封闭键 → `available | locked | absent`），由宿主能力探测 + scope 派生；不进 `ConnectionLine` 派生、不触发 `CONTRACT` 变更、不参与灰度开关。

`surfaceStates` 键：`commands / fileReferences / askUser / permissionPresets / workspaceAttach / sessionTitle / feedback / goalsJobsTodosSkills / runtimePanels / settingsSubsurfaces / nativeNotifications / clipboardTheme / privilegedSurfaces`。`capabilities` 不可达时按上次成功快照 + 时效标签，超时后全部 `absent` 且入口隐藏。**13 键 ≠ 12 项**：前 12 键一一对应 §7.2–§7.4 的 12 项功能入口，第 13 键 `privilegedSurfaces` 是 §8.4 `privilegedStates` 的汇总键，不对应新增功能项、不新增能力位。

全部只读面板复用同一事件流 + `SessionControlStream` baseline，**不新开订阅、不造第二套 DTO**。任何一项若需要新增能力位、新增后台常驻轮询或新开下行 socket，即判越界。

### 7.2 P0：输入与审批闭环

| 项 | 桌面入口 | APK 落点 |
|---|---|---|
| 斜杠命令 | `ctx.commands` 注册直接面向人的命令；`ui-commands` / `ui-input-trigger` 提供会话感知发现与行内建议；`/plan` 由 plan-mode 注册、`/feedback` 由 session-feedback 共用生产方 | 输入区 `/` 触发建议行；清单由 `capabilities` 投影 + 宿主探测下发，不硬编码；结果落会话日志、走原有 `session.prompt` 通道。命令是呈现层发现，不新注册 RPC method |
| `@` 引用与图片 | `ctx.fileReferences` 返回 Agent cwd 内仅路径补全候选；`read_image` 在 `ctx.attachments` 挂载时注册，接受 PNG/JPEG/WebP/GIF，返回原生图片块并记入会话日志持久引用 | 输入区 `@` 触发补全；图片经分块上传 + `targetKey`，不假设绝对路径；`read_image` 拒绝未声明图片输入的模型路由；剪贴板只取用户主动粘贴，不后台监听 |
| 人工提问 | `ctx.userQuestions` ★seam，UI 前端提供当前生效的人工回答提供方；`tool-ask-user` 经 `ctx.tools` 注册 | 与审批**两条通道**：独立帧型与独立卡片，不复用 `approval/requested`；应答走 `client-response` 回填，`pendingApprovals` 只计审批。官方 answerer 未落地前不宣称应答可执行 |
| 权限预设 | `ctx.permissionPresets` 预设表（`workspace-write` / `danger-full-access`），`ui-permission` 切换会话访问策略；`approveEscalation` 经用户批准产生更宽 policy 的新调用 | 会话配置条提供只读预设摘要 + 切换入口；切换为会话级、按 `sessionId` 生效，落 `SandboxMode` 词汇；escalation 卡复用审批组件但标「权限升级」语义。不写 `settings.*`；`danger-full-access` 显式标权限档位 + 落审计 |
| 工作区 attach | `ctx.workspaceRegistry` 拥有带 `WorkspaceId` 品牌类型的记录，稳定 sessionIds 驱动 Host RPC 与 GUI 投影；`ui-workspace` 提供选择与创建 | 新建会话必须解析到已注册 `workspaceId` 并传给 `session/create`，走 `attachSession`；只传 `cwd` 回退时必须给弱化提示，不静默吞掉；`(activeEdition, instanceId)` 双键仍适用 |

### 7.3 P1：运行态只读面板

| 项 | 落点与约束 |
|---|---|
| 标题 / 搜索 / 轨迹 / 事件读取 | 进右抽屉既有工具 Sheet 环境区；`ctx.sessionTitle` 确定性回退 + 最新标题折叠区；`ctx.sessionQuery` ★seam 的精确读取/过滤/追踪，`session-query-sqlite` 另有全文协调、排序、摘要片段与游标世代，`tool-session-query` 是 opt-in 默认不挂载。未挂载时入口 `absent`，不自己实现全文检索；游标世代不与网关自造 `since` 混用 |
| 消息与会话反馈 | `ctx.messageFeedback` 逐 assistant 消息反馈、目标校验、compare-and-set，反馈**不进模型历史**；`ctx.sessionFeedback` 在 live Session 记仅写日志的 `feedback/record` 事件，`/feedback` 命令共用同一生产方。消息长按/菜单 + 会话信息区，不产生第二条写入路径 |
| Goals / Jobs / Todo / Skills | `get_goal`/`create_goal`/`update_goal`（用户暂停的 goal 只能由用户恢复）、`job_output`/`job_list`/`job_kill`（`ctx.jobs`）、`todo_write`（写入事件溯源日志）、`tool-skill` 渐进式披露。作为只读投影进右抽屉；写操作按各状态允许操作矩阵放行；jobs 属进程本地 baseline、宿主重启无法重建，面板只显示当前 baseline |
| LSP / subagent / workflow / schedule / tool-cordis | `ctx.lsp` 恰好四种标准化查询；`subagent_control` 的 `send_message`/`interrupt_agent`/`list_agents`；`ctx.workflows` / `workflow-worker-thread`；`schedule` 定时任务；`tool-cordis` 查询 Host/Client 契约并管理版本化动态插件。进右抽屉运行态只读区 + 定时任务管理入口；LSP 结果用 `fileUrl(target)`。`tool-cordis` 受 `runtimeClosureHash` 绑定 + 精确版本豁免 + 共装身份比对，手机端不得热更内置插件闭包 |

### 7.4 P2：系统能力映射

- **设置型子页**：官方 Web UI 随附 27 个客户端插件，`ui-theme` / `ui-workspace` / `ui-permission` / `ui-model-selection` 等；外观 / 工作区 / 权限 / 模型四类子页挂到设置主页入口化结构，不新增导航层级。`ui-theme` 明暗主题只改客户端本地呈现；模型选择走 `agentPreset.list` 映射，展示元数据由 BFF 派生。
- **原生通知**：前台时用 Android 原生通知（任务完成 / 待审批深链），后台 / 长连断开时走渠道健康 + 权限门；同一事件只走一条，按「前台原生优先、后台渠道兜底」分流，去重键复用 `rpcId` / 事件 seq。
- **剪贴板、主题、选择器**：仅保留用户主动粘贴、外观主题本地设置、SAF 文件选择器三类等价呈现；不后台监听剪贴板、不移植 Electron 原生菜单与 preload bridge。

桌面壳专属（托盘、原生菜单、窗口记忆、全局热键、单实例锁、preload bridge、剪贴板监听历史、Electron 原生通知、CLI 注册）维持不对齐；插件面对外壳只公开 `desktopProfiles.current` 与 `desktopPnpm`。

---

## 8. 特权方法集

### 8.1 受控代理，不拆官方栅栏

APK 侧「进来」= **BFF 层受控投影**，不是把回环特权面开到外部：

```
手机 → BFF 端点（逐方法白名单）→ 6 步验签 + 已认证 Peer
     → POST /api/ 的 method 字段（官方统一入口）
     → Host 特权方法在进程内以已认证身份调用
```

外部请求不直达 Host 特权集；`--host 0.0.0.0` 仍不支持，Host 改写仍只放行 `${basePath}/*` 与 `/rtc/ws`，不因特权集放开而扩大。§5.2 信任栅栏全量保留。BFF 不得据「已改写为回环」推断整个特权集可用；作用域变更不得绕过逐方法 scope。

### 8.2 三档白名单

| 档 | scope | 方法 | 附加条件 |
|---|---|---|---|
| 只读档 | `viewer`+ | `llm.listProviders`、`llm.listConfigurableProviders`、`llm.discoverModels`、`agentPreset.read`、`settings` 读取投影；BFF 侧余额快照端点 | 只回投影快照，不下发凭据值、配置原文、路径；不可写 |
| 交互档 | `admin` | `host.pickDirectory`、`host.openPath`、`agentPreset.copy/openDocument/remove` | 6 步验签 + UI 二次确认 + `requestId` 幂等 + 审计；`host.openPath` 接 SAF / Intent |
| 最高档（安全封装） | `admin` | `credentials.*`、`settings.*` 写入 | 不透传任意字段，走 §8.3 封装；二次确认 + 审计 + `locked` 解释行 |

每个方法一个 BFF 端点，端点名属网关自造、随 `${basePath}` 前缀，下行映射到官方 `method` 字段，**不自建同义 method**。本文与 §12.2 以**官方 `method` 名**作唯一定位锚点，不另造端点路径表；端点路径不进二维码、静态资源与诊断包。`rpcId` 回显校验、`RpcResultT` 错误模型、30s unary 超时（`host.pickDirectory` 不设时限）沿用既有契约。`agentPreset.list` / `agentPreset.select` 仍在特权集外，按 §5.3 映射。越档请求返回 `SCOPE_DENIED`（locked 原因片段，不是凭据失效），不回显 `details` 自由文本。

`llm.balance` **不复活**：手机端消费 BFF 侧宿主半提供快照端点，`supported:false` 时弱化占位；不得让 Key 跨边界。`llm.discoverModels` 归只读档，与 `listProviders` 一起喂模型选择子页。

### 8.3 凭据与配置写的安全封装

- 凭据值经 Android Keystore 取出后**只在 BFF 侧**注入环境变量 / 凭据引用（沿用 `DEEPSEEK_API_KEY` 引用语义），由 BFF 调 `credentials.*`；值不进二维码、静态资源、日志、诊断包、审计原文，也不下发到 APK 展示；纳入脱敏白名单、由单一 tap 统一。
- 配置写经 `configEditor` 的 profile patch 走 BFF **字段白名单表单**，保留宿主的应用文件锁与 HMR 队列语义；`settings` 把 active profile 条目组成易失 Config 字段。不开放任意 Config 字段写、不下发 profile 原文。
- 两者都走 `requestId` 幂等、审计管道（只记条数与操作类型、不记值）、UI `locked` 解释行与权限档位显示。这管的是配置与凭据的可见性，不宣称 sandbox 级隔离。

### 8.4 呈现、诊断与失败处置

- 只读档可进 `capabilities` 投影；交互档与最高档只在宿主能力探测通过 + `privilegedStates` 为 `available` 时呈现入口。`phase != connected` 时禁止触发写操作。
- `capabilities` 增 **`privilegedStates`**（三档 × 方法键 → `available | locked | absent`），由宿主能力探测 + 逐方法 scope 派生；`surfaceStates.privilegedSurfaces` 作汇总键。**只读诊断、非能力位**：v1 能力清单（`features`）不变，不进 `ConnectionLine` 派生，不触发 `CONTRACT` 变更，不参与灰度开关。
- 错误分类：403 官方栅栏 / 401 未认证 / `SCOPE_DENIED` locked 原因 / 409 模式或作用域冲突 / 503 `ACTIVATING` 换代窗口（503 重试复用同一 `requestId`）。
- 任一档**鉴权缺失**（6 步验签 / scope 绑定 / 二次确认 / 审计缺一）即整列拦截，不发新 `releaseId`。回滚按整列回滚：快照按 releaseId 失效、前台重拉一次、`privilegedStates` 按新 manifest 重算；不得出现「特权端点留着但鉴权回退」的中间态。紧急止血用 `privilegedStates` 单项关闭 + 客户端 kill switch，需显式 reopen 并落审计。
- 三方比对新增 `privilegedStates` 一致性项。

### 8.5 不变的边界

`scope` 非安全边界；`tool-cordis` 受闭包绑定；`ctx.fs` 的 `targetKey` 不透明；U1 分块 / SHA-256 / 断线清理、双键分区、三方比对；官方 answerer 未落地、`not-pending` = 未受理；桌面壳专属不对齐；单一事件流投影、不造第二套 DTO。

---

## 9. 字段字典与错误契约

### 9.1 `capabilities` 增补字段

| 字段 | 类型 | 默认降级 | 消费方 | 是否进 Dock | 是否需新列车 |
|---|---|---|---|---|---|
| `features`（v1 能力清单） | 单一 v1 能力输出（28 项冻结词表见 `contract/v1/features.json`：默认 23 项 + 动态 `p2p`） | `[]` 保守渲染 | 客户端入口 / 灰度 | 否 | 契约变更才需 |
| `linesRevision` | 单调计数（非能力位） | 沿用上次 | 线路区刷新 | 否 | 否 |
| `lines[].channel` | `lan \| cloudflared \| tailnet \| zeronews \| iepose-map \| iepose-mesh` | 缺省按 `lan` | 线路区呈现 / 二维码筛选 | 否 | 否 |
| `lines[].accessLayer` | 只读枚举组合（`basic-auth` / `ip-allowlist` / `geo-fence` / `access-password` / `source-limit`） | `[]` | 通道层门禁归因 / 稳定性面板 | 否 | 否 |
| `lines[].quota` | 只读诊断快照（条数 / 流量 / 中转带宽 / `p2p` 标记） | 缺省不显示 | 线路区 `locked` 解释行 / 门禁机读线 | 否 | 否 |
| `surfaceStates` | 13 键只读映射 | 全部 `absent` | 入口呈现 / 门禁机读线 | 否 | 否 |
| `privilegedStates` | 三档 × 方法键只读映射 | 全部 `absent` | 入口呈现 / 门禁机读线 | 否 | 否 |
| `sandboxProviderState` | `absent \| policy-only \| poc` | `absent` | 稳定性面板 / 门禁 | 否 | 否 |
| `answererState` | `stub \| available` | `stub` | 稳定性面板 / 门禁 | 否 | 否 |
| `edition` | `remote \| local` | `remote` | 双键分区 / 门禁 | 否 | 否 |
| `runtimeClosureHash` | 闭包哈希（本地 edition 必填） | 缺失即硬拦截 | 三方比对 / manifest | 否 | 是 |
| `bootstrapState` | `absent \| deploying \| ready \| failed` 只读诊断位 | `absent` | 稳定性面板 / 门禁机读线 | 否 | 否 |
| `cliAssetsHash` | 资产清单摘要短标识（只读） | 缺省不显示 | 稳定性面板 / 三方比对 / 门禁机读线 | 否 | 清单变更才需（随闭包） |
| `bootstrapFailure` | `ASSET_MISSING \| CHECKSUM_MISMATCH \| PLATFORM_MISMATCH \| SUPERVISOR_FAILED \| PORT_CONFLICT` 只读分类 | 缺省不显示 | 稳定性面板 / 诊断包 / 门禁机读线 | 否 | 否 |

表内分四组：`features`（v1 能力清单）为能力位；`linesRevision` 与 `lines[].*` 为线路元数据；`surfaceStates` / `privilegedStates` / `sandboxProviderState` / `answererState` / `edition` / `bootstrapState` / `cliAssetsHash` / `bootstrapFailure` 为只读诊断位；`runtimeClosureHash` 为 manifest 闭包字段（缺失即硬拦截、变更需新列车），不属诊断位；与所有诊断位一样**不进 `ConnectionLine` 派生、不参与 v1 能力清单推导**，只供三方比对与门禁。

`bootstrapFailure` 与 §4.9.2 的失败五分类同源，是**宿主侧诊断分类**：若随 `capabilities` 下发，只作只读诊断位呈现，不映射手机端错误码表、不触发 UI 动作、不进 `ConnectionLine` 派生；宿主 `status` / `doctor` 输出与审计按 §4.10.2 / §4.10.5 脱敏。

「是否需新列车」列口径：`否` = 运行期状态 / 配置 / 线路变化均不要求新列车；`契约变更才需` = 能力位或 `CONTRACT` 变更才触发；`清单变更才需（随闭包）` = `cli-assets.json` 或资产 `version` 变更属闭包变更，随同一次新 `releaseId` 列车发布（§4.9.2、X46、X60），**不是**「哈希单独变化即可另开列车」；`是` = 闭包字段本身缺失即硬拦截、变更必须新列车。哈希值是诊断标识，不是列车触发器。

状态诊断位一律**只读封闭枚举**，不参与 v1 能力清单推导，不进 `ConnectionLine` 的 `word` / `action` / `signal` / `stale` 派生，不触发 `CONTRACT` 变更。正式 edition 不报 `enforcement=partial`。§4.7 面板状态机**不新增 `capabilities` 字段**，只经 `linesRevision` 影响线路区刷新；`bootstrapState` 是安装级只读诊断位，与面板 provider 五态互不推导。

`/api/mobile/v1/*` 是唯一移动端点族，能力清单（`features`）是唯一能力输出面；能力位关闭时服务端同步拒端点，深链不能绕过。能力位词表冻结为现行契约已发布的 28 项封闭名称（机读见 `contract/v1/features.json`），不编造第二套能力位。

### 9.2 错误码分类

| 码 | 分类 | 文案 / 按钮 | 落点 |
|---|---|---|---|
| `FORBIDDEN_ORIGIN` | 官方栅栏 | 来源不可信 | 403，稳定性面板 |
| `UNAUTHORIZED` | 未认证 | 需重新握手 | 401，细状态条 |
| `SCOPE_DENIED` | locked 原因片段 | 权限不足 + 解释行 | 入口行副标题槽位 |
| `ACTIVATING` | 换代窗口 | `word=等待`，复用 `requestId` | 503，细状态条 |
| `STALE_CURSOR` | SSE 帧内类型 | 顶部细「正在同步历史」 | `ready.cursorState=stale` + `stale-cursor` 帧 |
| `SANDBOX_UNAVAILABLE` | 平台不可用 | 可操作错误出口 | 本地 edition 诊断 |
| 409（模式 / 作用域冲突） | 冲突 | 状态已变化 + 重试 | 细状态条 / 入口行 |

409 是 HTTP 状态，不新增语义码名；对应 §3.4 模式切换竞态与 §8.4 特权档冲突。§4.7 面板五类错误、§4.9.2 自举失败五分类属**宿主侧分层**，不进本表、不映射到手机端。

错误码与 `RpcResultT` / `details` 必填 / transport 分层对齐；错误码到文案、分类、按钮、落点有唯一映射。发布门禁层错误（三方比对不一致）**不映射到手机端错误码表**。

### 9.3 脱敏白名单

`launch token`、`DEEPSEEK_API_KEY`、Keystore 取出的凭据值、设备 token、Cookie 值、Tailscale auth key、Cloudflare 隧道凭据 / tunnel token、ZeroNews AuthToken、节点小宝账号凭据与隧道密钥、`groupId` 内部映射、路径与包名、一次性配对码与 `(instanceId, ticket)` 票据值、`identity.json` 内容、`devices.json` 内容与凭据引用、`cli-assets.json` 原文与资产二进制、CLI 命令输出中的敏感字段、`doctor` 诊断报告正文中的敏感字段、`details` 自由文本、CLI 资产清单外任何内嵌密钥。由单一 tap 统一处理；审计与诊断两条管道独立，**诊断包审计侧只带条数、不含审计原文**，结构化诊断内容按 §4.10.5 限额（只读诊断位 / 失败分类 / 短标识 / 线路摘要），不带本节白名单任何值或原文。

---

## 10. 门禁、判定线与断言

### 10.1 门禁顺序（规格书 §10.1）

```
①′ CONTRACT / BFF_VERSION / 向量 / manifest / 闭包一致性 三方比对（冻结前置）
   … 既有 ②–④ …
⑤ 客户端 A1–A30（fake clock，三项检查）+ golden（不做全笛卡尔积）
⑥ 联合 J1–J20 + J5 四种倾斜组合 + F8/F11/F12/F13 客户端回归
   + F15–F28 文件/多设备/凭据/回滚专项
   + X1–X60 专项（官方接口 / edition / 功能入口 / 特权集 / 外部通道 / 登录接口面板 / 自举扫码 / 自举运维 / 首次运行 CLI）
⑦ 真机六链路 + 稳定性四件套 + 宿主换代与 APK 覆盖安装同窗口
   + 本地 edition 真机矩阵（引擎冷启动 / 伴生件缺失 / SAF 目录选择 /
     Provider 组 coherence / LMK 恢复 / 双 edition 切换）
   + 功能对齐矩阵（斜杠命令 / @ 引用与图片粘贴 / 人工提问 / 权限预设 /
     workspace attach / 只读面板投影 / 原生通知与推送分流）
   + 特权方法集矩阵（三档白名单逐方法 / 6 步验签 / scope 绑定 /
     二次确认与审计 / Keystore 封装 / balance 快照 / 栅栏零放宽）
   + 外部通道矩阵（ZeroNews HTTPS 隧道 / 节点小宝穿透 / 节点小宝组网 /
     配额耗尽 / 通道层门禁与 6 步验签叠加 / 明文入口拒绝 / P2P↔中转切换）
   + 登录接口面板矩阵（四家 provider 登录/绑定/解绑 / admin scope 与二次确认 /
     凭据零外泄 / 换代窗口 requestId 幂等 / 面板状态→lines 单向 / 错误分层）
   + 自举与扫码矩阵（无外部账号安装→自举→扫码→ready / CLI 资产校验与权限 /
     二维码零凭据 / instanceId 稳定 / 校验失败硬失败 / 卸载撤销资产）
   + 自举运维矩阵（八类重入 / 资产平台钉扎 / 二维码可达性预判 / 撤销联动 /
     单调钟 / 端口冲突与本地 edition 共存）
   + 首次运行与 CLI 运维矩阵（权限时序与拒绝降级 / CLI 只读写分流与脱敏输出 /
     资产升级失败与整列回滚收敛 / 并发扫码 / 自举日志诊断限额）
⑧ 灰度四指标 + APK 渠道比例 + 换代率
   + 自动回滚触发器（含 cliChecksumFailRate 超阈值）+ 自举四项指标
   + 倾斜窗口资产一致性
   + 通知权限/审计一致性 + 三方比对一致性 → 同列发布
```

门禁顺序中 `… 既有 ②–④ …` 为规格书 §10.1 既有步骤，本文不重列、不改顺序；①′ 是插在既有 ① 之后的**冻结前置**，⑤–⑧ 的 `+` 项为本文增量节点，未列出的既有节点一律沿用规格书。

①′ 失败即停整列、不发新 `releaseId`，只报不一致字段与来源侧、不回显 `details` 原文。门禁结果与 `caseId` 带 `releaseId`；门禁失败重跑**复用同一 `releaseId`**（`caseId` 加 `-r2`），已发布不得改 manifest。

组合矩阵不做全笛卡尔积：状态维度只与 390dp@100% 明 / reduced-motion 组合，320dp@200% 只跑 6 个代表态，明 / 暗 / 高对比度 / RTL 各 2 个。

### 10.2 判定线（规格书 §10.2 增补）

> **适用于 §10.2 与 §10.3**：官方审批执行链按 §4.2 为「框架就绪、执行未落地」。涉及审批应答 / `resolved` 收敛 / `interactions` 回复的判定线与断言，只在 `answererState=available` 的宿主上验证；`stub` 态只验证框架、只读降级与 `not-pending`=未受理，不因未落地判失败。

| 指标 | 判定线 |
|---|---|
| 文件传输 | 整文件 SHA-256 一致、续传不重传已完成块、取消后临时块清空 |
| 多设备审批 | 宿主侧 pending 唯一；一设备应答 → 全设备 `resolved` 收敛，无重复卡（`answererState=available` 时验证；`stub` 态按上方限定） |
| 证书固定 | 固定失败不降级信任、不静默放行 |
| 推送全挂 / 权限被拒 | 前台返回全量重拉一次；权限被拒不改 `phase`、不反复申请 |
| 自动回滚 | 运行期触发器任一成立即整列回滚并写诊断日志：换代 404 连续 ≥3 / 401 率超基线 2 倍 / `cliChecksumFailRate` 超阈值。发布期「鉴权缺失即整列拦截」属 §8.4 门禁判定，不列为运行期触发器，也不产生新 `releaseId` |
| 凭据续期 / 通知权限 | 临期续期不改 phase / 不清 pending；失败按 expiring→revoked 收敛 |
| 多宿主 / 多会话 SSE | 按 `instanceId` 分区；单连接多路复用、`lastSeq` 全连接序号 |
| 换代在途写 / 首屏灰度 | 审批不受 activationState、分块幂等续传、管理类 503 重试；无快照 `features=[]` 保守渲染，运行时只能关不能增 |
| 会话执行在途 / 回滚收敛 | 排队项按 sessionId 保留、generation 不清空、在途一元重放一次；快照按 releaseId 失效 + 前台重拉一次 |
| 三方比对 / 配对 / 弱网 | 不一致即发布硬拦截；二维码/票据按 `(instanceId, ticket)` 双键；分块下限 32 KiB、后台 50 MiB/h |
| 日志与审计边界 | 审计原文不进诊断包、审计侧只带条数；诊断包结构化内容按 §4.10.5 限额；两条管道独立 |
| 启动授信 / 显式配置 | 令牌只在 stdout→门卫一跳；`DSH_HOME` / `DSH_CORDIS_CONFIG` / `DSH_SESSION_ROOT` 缺任一即失败 |
| 双 edition / 引擎 / 闭包 | 双键分区同一时刻一个 active；LMK 只重建 durable event、不承诺 jobs；闭包变更必须新 `releaseId` |
| 状态诊断位 | 只读，不进能力位与 `ConnectionLine` 派生 |
| 功能对齐 P0 / P1 / P2 | P0 五项可用且 `surfaceStates` 与宿主探测一致；P1 复用同一事件流、无新订阅无第二套 DTO；P2 主题与剪贴板只改客户端呈现、通知不重复 |
| 特权方法集 | X25–X30 全通过；三档 scope 绑定、6 步验签、二次确认与审计；`privilegedStates` 只读；`llm.balance` 未复活；trustedHosts / 回环绑定 / cookie Path / 不采信转发头 全部不变 |
| 外部通道发布 | X31–X36 全通过；三条 channel 均为 `source=host` 只读、上限 16 不破、`linesRevision` +1；AuthToken / 账号凭据 / 隧道密钥 0 外泄；通道层门禁与 6 步验签分层归因 |
| 外部通道降级 | 配额耗尽 / 访问区域拒绝 → 线路 `locked` + 解释行并切其他通道，不改 `phase`；`iepose-mesh` 未装客户端时入口 `absent`；明文 `http://` 被拒；P2P↔中转切换不改 `ConnectionLine` 派生 |
| 登录接口面板 | X37–X42 全通过；四家 provider 均可完成登录/绑定/解绑；`admin` scope + 6 步验签 + 二次确认 + `requestId` 幂等；五态状态机不进 `capabilities`、不新增能力位；配置变更只触发 `linesRevision`；凭据在二维码/静态资源/日志/诊断包/审计原文/APK 中 0 命中；面板错误不映射到手机端错误码表 |
| 自举与扫码即用 | X43–X48 全通过；**无外部账号**完成安装→自举→扫码→`ready`；至少一条稳定线路；CLI 资产 SHA-256 / 0700 / 0600 通过；二维码零凭据、`dshpair://` proto:1 / 120s / 首扫即作废；`instanceId` 只生成一次 |
| 自举失败与边界 | 校验失败/伴生件缺失硬失败且不静默降级；provider 登录失败不阻断扫码；503 复用同一 `requestId`、不产生第二实例；卸载撤销资产不清归档；`bootstrapState` 只读、不新增能力位、不进 `ConnectionLine` 派生；`sha256` 不冒充来源认证、不执行工作区同名二进制 |
| 自举重入与资产钉扎 | X49–X54 全通过；八类重入幂等、`instanceId` 跨重入稳定；资产清单进 `runtimeClosureHash` 与三方比对、三平台 `os/arch` 匹配、版本与 `dsh --version` peer 范围对齐；失败五分类封闭；不联网下载未验签二进制、不改系统 PATH；倾斜窗口内资产目录不回退不热更、三方一致性照常校验 |
| 配对生命周期与运维 | 二维码两处同源同票据、可达性预判只提示不改码、不改 `phase`；`ready` 不自动建会话且首会话 `workspaceId` 必传；撤销只作用目标 `instanceId`、重发码不影响其他设备；`devices.json` 双键分区 / 0600 / 独立上限 16 / 解密失败报错误；120s 单调钟；诊断包不带资产二进制/清单原文/票据值；截图与复制文本不写日志不上传；端口冲突硬失败、换端口必重发码 + `linesRevision` +1 |
| 首次运行与 CLI | X55–X56 全通过；权限按需申请且拒绝不反复弹窗、不改 `phase`；引导一次性不常驻不轮询；CLI 只读写分流、写命令 `admin` + 6 步验签 + 二次确认 + `requestId`；`status`/`verify`/`doctor` 输出经单一 tap 脱敏、不显资产原文与票据值；CLI 错误分层不映射到手机端错误码表 |
| 官方基线挂接 | §5.4 十项逐项成立：四象限桥接不新注册 method、`command.execute` 不进三档、`events.host` 不进 APK / Dock、Funnel 不发布为线路、其余 `ui-*` 登记为 `absent`；不新增能力位、不新增 `capabilities` 字段、不新开订阅与下行 socket |
| `details` 必填与脱敏边界 | 服务端按官方必填、BFF 边界脱敏不省略；UI / 日志 / 诊断包 / CLI 输出 0 回显自由文本；§9.2 映射只消费分类 |
| 资产回滚与并发扫码 | X57–X60 全通过；回滚后 `cliAssetsHash` ↔ `runtimeClosureHash` ↔ manifest 三者一致、资产目录与鉴权链同进退、不产生第二实例与新列车号；并发扫码单一 winner、loser 可操作收敛、不自动重发码；自举四项指标且 `cliChecksumFailRate` 触发器生效、不另开采集通道；自举日志/诊断包限额与脱敏达标，不新增后台常驻轮询 |

### 10.3 断言体系

F1–F14 / A1–A18 / J1–J8 沿用**规格书 §10.3 既有定义**，本文不重列、不重排、不覆盖；下列各行只写增量条目，编号续接既有序列。F / A / J 合计编号与 §10.1 门禁、§10.2 判定线、§12.2 落点表四处一致。审批应答类断言同受 §10.2 表前限定约束。

- **宿主 F1–F28**：F15 分块 SHA-256 与整文件校验、F16 取消/断线清理与 `requestId` 幂等续传、F17 多设备 pending 广播与 `approval/expired`、F18 证书固定失败不降级、F19 凭据续期、F20 通知权限门、F21 多宿主隔离、F22 换代在途写分类、F23 排队项不进 pending、F24 回滚后缓存收敛、F25 三方比对失败硬拦截、F26 配对双键、F27 闭包绑定、F28 特权鉴权缺失拦截。
- **客户端 A1–A30**：A19 文件行内进度不改高度、A20 断线行内提示且无全局错误、A21 `host.pickDirectory` 无倒计时且可取消、A22 证书固定失败直接「需重新配对」、A23 通知权限被拒不弹窗不改 phase、A24 首屏 0–500ms 无可见变化且不阻塞握手、A25 切换电脑不合并线路与 pending、A26 归档会话深链回落列表、A27 弱网预算不阻塞 UI、A28 文件/多宿主语义串不重复朗读、A29 回滚后不复用旧 releaseId 快照、A30 诊断包不含审计原文。
- **联合 J1–J20**：J9–J12 多设备、分块断线、证书、推送全挂；J13–J16 会话执行、回滚收敛、三方比对、配对载荷；J17–J20 双 edition、闭包、诊断位、特权档。
- **专项 X1–X60**（挂门禁 ⑥，X31–X36 外部通道、X37–X42 登录接口面板、X43–X48 自举扫码、X49–X54 自举运维、X55–X60 首次运行 CLI）：

| # | 注入 | 判定线 |
|---|---|---|
| X1 | POST 统一入口 / 双下行 WS / GET 下行路径 / 四象限桥接 | `POST /api/` 唯一、GET 426、BFF SSE 不伪装 `events.mux`、`host.describe` 就绪；`server-request` 投影为请求帧 + 稳定 `rpcId` + 同一 Peer 回填、`client-response` 不新注册 method；`events.host` 由宿主 BFF 消费、不进 APK / Dock / lines / 派生，不与 BFF SSE 互相伪装 |
| X2 | 官方 answerer 未启用时发起审批应答 | `not-pending` 呈「未受理」；状态诊断位正确；卡只读降级 |
| X3 | `interactions=none` 设备收审批 waterfall | `$events`/`$events/result` 被拒、不显示可答动作；`answer` owner 可同 Peer 回复 |
| X4 | 信封观测 / 版本基线 / bundle 解析 | 脱敏由单一 tap 完成；`dsh --version` peer 范围与 `cookieMaxAgeDays` 30 天入 manifest（不进 capabilities）；组合包解析顺序正确；`details` 按官方必填、BFF 边界脱敏不省略，UI / 日志 / 诊断包 / CLI 0 回显自由文本 |
| X5 | 业务连续性错误 vs 物理断线 | 前者终止 stream 且可见、不自动重试；后者抖动重连；`lostEvents==0` 只在后者判定 |
| X6 | 已 admitted unary / 续期驱动 / 不设时限方法 | 无 idle sweep 前提下续期由 BFF 显式驱动；socket 关闭不取消/重放；`command.execute` 与 `host.pickDirectory` 并列不设时限、前者不进 §8.2 三档、取消不产生 L4 pending、在途一元按 `requestId` 重放一次 |
| X7 | 换 Provider 组后跑 Bash / PTY / LSP / tool-fs | 四消费者零代码改动、schema 不变；fs 与 subprocess 同一执行世界；`fs-observation-policy` 仍默认 `disabled:true`，启用时只进诊断日志与稳定性面板只读区 |
| X8 | 移除 Android Provider 后请求受限模式 | 抛 `SANDBOX_UNAVAILABLE`，无静默透传；`runnerFailureRules` 先于 `denialSignatures`，不取并集 |
| X9 | 消费方尝试解析 `targetKey` | 被拒或结构化失败；`processPath` / `fileUrl` / `contains` 走 Provider；SAF 坐标正确；观察事件门启用时不带出白名单外值或原文 |
| X10 | 冷启动内置引擎 + 伴生件缺失 | 引擎起在回环、`/api` 与双下行 WS 不变；缺伴生件硬失败且提示明确 |
| X11 | 临时 POC Provider 启用 | `enforcement=partial`、不宣称已沙箱、落审计、UI 权限档、到期迁移项存在 |
| X12 | 远程/内置 edition 切换 | 远程仍默认；`capabilities.lines` 只剩回环+可选外出；配对/E2EE 降为可选 |
| X13 | 引擎冷启动抓包 + 日志扫描 | 令牌只在 stdout→门卫单跳；二维码/静态资源/日志/诊断包/审计原文 0 命中；Cookie 绑定 authority；`authenticatedUrl` 只在宿主启动授信链、不进 lines / 二维码 / 推送 / APK |
| X14 | 分别去掉配置三元组 | 三次均启动失败且给可操作错误；无 `~/.dsh` 偷读、无默认值静默回退；`cookieMaxAgeDays` 随 manifest 生效、不与 `peerState=expiring` 互相推导 |
| X15 | 两 edition 同时活着 + 切换 active | 双键隔离；线路/pending/快照不合并；Dock 高度恒定；深链 edition 不匹配回落列表 |
| X16 | LMK 杀引擎 → 恢复；覆盖安装；清数据 | 只重建 durable event、jobs 不重建且不谎称恢复；session root 不迁移不清空；导出入口存在 |
| X17 | 改动内置插件闭包后尝试热更 | 必须新 `releaseId`；①′ 比对闭包不一致即硬拦截；伴生件缺失硬失败 |
| X18 | 全部只读诊断位取遍 + 能力位检查 | 只读封闭枚举；`features`/`ConnectionLine` 派生不变；不触发 `CONTRACT` |
| X19 | P0 五项逐项触发 + 特权集探测 | 入口按 `surfaceStates` 呈现；`session/create` 必带 `workspaceId`、回退 `cwd` 有弱化提示；特权集按三档白名单判定 |
| X20 | `surfaceStates` 取遍 + 派生检查 | 13 键只读；v1 能力清单不变；`ConnectionLine` 派生不变；不可达时全部 `absent`；其余官方 `ui-*` 登记为 `absent`、不回填新键、不新增等价入口与编号 |
| X21 | 打开全部只读面板抓订阅 | 复用同一事件流 + baseline；无新订阅、无第二套 DTO；`session-query` 未挂载时入口 `absent`；`loadOlder` 50 / `loadThrough` 200 分页按 seq 区间去重走同一条 fold、不与自造 `since` / 游标世代混用；`events.host` 只读投影不新开下行 socket |
| X22 | 设置型子页写操作 + 版本探测 | 主题/工作区/权限/模型只改会话级或客户端本地；模型走 `agentPreset.list`；`discoverModels` 归只读档 |
| X23 | 同一任务完成事件 + 通知权限拒绝 | 原生通知与推送渠道不重复、去重键生效；权限被拒不改 `phase`、不反复申请 |
| X24 | 手机端尝试热更插件集 | 受闭包绑定 + 精确版本豁免；必须新 `releaseId`，①′ 比对不一致即硬拦截 |
| X25 | 逐方法抓包 + 栅栏探测 | 全部经 BFF 端点 → `POST /api/` 的 `method`；无自建同义 method；`--host 0.0.0.0` 仍拒绝、trustedHosts 精确匹配、不采信转发头/Origin、cookie Path 绑定 |
| X26 | 三档越档请求 + 写操作 | `viewer` 不能写、`admin` 缺二次确认/审计即拒；`SCOPE_DENIED` 为 locked 原因；`requestId` 幂等、503 重试复用同一 id；`phase != connected` 不触发 |
| X27 | 凭据写入 + 全链路日志扫描 | 值经 Keystore 封装、只在 BFF 侧注入；二维码/静态资源/日志/诊断包/审计原文/APK 展示 0 命中；配置写走字段白名单表单 |
| X28 | 余额与模型探测抓包 | 未调用 `llm.balance`；消费 BFF 快照端点、`supported:false` 弱化占位；Key 未跨边界 |
| X29 | `privilegedStates` 取遍 + 派生检查 | 三档 × 方法键只读；能力位与 `ConnectionLine` 派生不变；不触发 `CONTRACT`；不可达时全部 `absent` |
| X30 | 鉴权缺失注入 + 整列回滚 | 缺 6 步验签/scope/二次确认/审计任一即整列拦截；回滚后端点与鉴权同进退 |
| X31 | 三条通道发布 + 指纹/计数检查 | `channel` 六值封闭；`source=host` 只读、上限 16 不破、`linesRevision` +1；`quota` / `accessLayer` 只读；token / AuthToken / 隧道密钥 0 外泄；不进 `runtimeClosureHash`、不进 APK 交付物；Funnel 不发布为线路、不进二维码与 APK 消费表 |
| X32 | ZeroNews HTTPS 隧道全链路 + 回环来源探针 | 经 ingress door → 旁路 → 蓝绿分发表；BasicAuth / IP 白名单 / 地址围栏不替代 6 步验签；Host 改写仍只放行 `${basePath}/*` 与 `/rtc/ws`；TLS 终止不自动放行 trustedHosts；cookie Path 绑定；无"直接绑 `0.0.0.0`"旁路；明文 `http://` 被拒 |
| X33 | 节点小宝穿透配额耗尽 / 访问区域拒绝 | 线路 `locked` + 一句解释行、切其他通道；不改 `phase`、不触发重新配对；`SCOPE_DENIED` 与通道层 403 分开呈现；`rotates:true` 地址不进二维码 |
| X34 | 节点小宝组网（装 / 未装客户端两种） | APK 不内嵌 SDK；未装时入口 `absent` 且有等价可点入口；`100.x` 虚拟 IP 不视为回环/可信来源、不据此放宽 trustedHosts 或跳过验签 |
| X35 | 通道切换 + P2P↔中转 + 容灾注入 | 切换期间网关继续写 seq 缓冲、暂不下发，新 generation 一次补发；去重键优先级不变；`ConnectionSummary` 20 字段与 `ConnectionLine` 派生不变；不新增后台常驻轮询 |
| X36 | 共同发布列车与本地 edition 交叉验证 | 两家客户端/隧道不进 `runtimeClosureHash`、不随 `releaseId` 发版；配置变更不要求新列车（契约变才需要）；本地 edition 挂外出线路后 `(activeEdition, instanceId)` 双键与按 active 键取 `linesRevision` 仍成立 |
| X37 | 四家 provider 逐一登录 / 绑定 / 解绑 | `tailnet` / `cloudflared` / `zeronews` / `iepose-map` / `iepose-mesh` 均按表发布；五态状态机迁移正确；解绑后线路撤下且 `linesRevision` +1；Funnel 只给状态提示、不发布为线路 |
| X38 | 匿名写 / `viewer` 写 / 缺二次确认注入 | 面板写需 `admin` scope + 6 步验签 + 二次确认；`localOnly` 网页经 `authorizeIndex` Cookie，匿名写被拒；审计只记 provider 与操作类型 |
| X39 | 换代窗口 `ACTIVATING 503` 下改面板配置 | 按 §3.4 复用同一 `requestId` 重试；`enabled` true→false 走既有卸载行为；`runtimeClosureHash` 不变、不热更闭包 |
| X40 | 面板状态取遍 + `capabilities` / 派生检查 | 五态不进 `capabilities`、不新增能力位、不进 `ConnectionLine` 派生、不触发 `CONTRACT`；配置变更只刷新线路区，不要求新 `releaseId` |
| X41 | 四家凭据全链路扫描 + 错误注入 | auth key / tunnel token / AuthToken / 账号凭据与隧道密钥在二维码/静态资源/日志/诊断包/审计原文/APK/诊断明细展开区 0 命中；面板错误提示不回显凭据片段 |
| X42 | 面板五类错误 + 手机端联动 | `AUTH_REQUIRED` / `PROVIDER_OFFLINE` / `QUOTA_EXHAUSTED` / `TUNNEL_CONFLICT` / `ACCESS_LAYER_REJECTED` 分层；手机端只见线路 `locked`/`absent` + 一句解释行；未与通道层 403 / `SCOPE_DENIED` / BFF 错误码互相映射 |
| X43 | 全新宿主安装插件（四家 provider 均未登录） | 自举完成 `bootstrapState=ready`；至少一条稳定可扫线路；扫码经 `/connect` 到 `ready`；全程无外部账号、无第三方客户端安装、无 APK 内嵌 SDK |
| X44 | CLI 资产校验 / 权限 / 共装检测 / 落点 | 随 `releaseId` 发版、进 `runtimeClosureHash` 与三方比对；SHA-256 逐项通过、目录 0700 文件 0600 只读；不联网下载未验签二进制；共装身份比对先于自举；第三方客户端与凭据不进闭包；`sha256` 不冒充来源认证、不执行工作区同名二进制或用户可写路径资产 |
| X45 | 二维码全字段扫描 + 首次/过期/不受信任来源 | `dshpair://` proto:1、120s、`(instanceId, ticket)` 双键、短标识带 `edition`；按 §4.8.3 不含清单 + §9.3 脱敏白名单逐项 0 命中（含配置原文、设备 token、`rotates:true`、`details`），不因列举不全漏检；`rotates:true` 不进码；首扫即作废、过期重新生成不改 `phase`；`source_network_untrusted` 分开提示；截图/复制文本不写日志不进诊断包不自动上传；回环探测不回显资产版本与路径 |
| X46 | 换代窗口 503 + 覆盖安装 + 卸载 | `instanceId` 只生成一次写 `identity.json`；503 复用同一 `requestId`、不产生第二实例、不发新 `releaseId`；卸载撤销 CLI 资产但不清会话归档；资产变更必须新 `releaseId` |
| X47 | CLI 校验失败 / 伴生件缺失 / provider 登录失败 | 前两者硬失败 + 可操作错误、不静默降级到无认证回环、不伪造二维码；provider 登录失败不影响扫码路径；无后台常驻轮询 |
| X48 | `bootstrapState` 取遍 + 派生/列车检查 | 四态只读；不新增能力位、不进 `ConnectionLine` 派生、不与面板五态互相推导；配置变更不需新列车；本地 edition 双键与按 active 键取 `linesRevision` 仍成立 |
| X49 | 八类重入逐项触发 | 幂等只读校验、不重复解包建服务；`instanceId` 跨重入稳定；仅资产哈希变随新 `releaseId` 才重解包 + 重发码 + `linesRevision` +1；卸载保留 `identity.json`；无「ready 但哈希不一致」中间态 |
| X50 | 资产清单 / 三平台 / 版本基线 | `cli-assets.json` 七字段齐全且进 `runtimeClosureHash` 与三方比对；`os/arch` 不匹配即 `PLATFORM_MISMATCH` 硬失败、不运行异平台二进制；`version` 与 `dsh --version` peer 范围及精确豁免对齐；不联网下载、不改 PATH、不写全局配置、不注册自启项；倾斜窗口契约只增不删、废弃字段 ≥2 个 `releaseId`、资产不回退不热更 |
| X51 | 二维码两处输出 + 网络可达性注入 | 面板与 CLI stdout 同源同 `(instanceId, ticket)`；LAN 码在蜂窝网络给「需同一 Wi-Fi」弱化提示、不改写码内容、不改 `phase` 与 `ConnectionLine` 派生；复制文本零凭据；`rotates:true` 不进码 |
| X52 | `ready` 后首屏 + 撤销设备 + 多宿主切换 | 不自动建会话；首会话 `workspaceId` 必传、无工作区给引导不静默回退 `cwd`；撤销使 Cookie/票据/未用码失效但重发码不影响其他设备；`devices.json` 按双键分区、凭据引用加密、0600/0700、独立上限 16、解密失败报错误不覆盖、重命名排序只改显示；切换电脑沿用配对不重扫、撤销不跨 `instanceId` 分区 |
| X53 | 单调钟 / 诊断包 / 脱敏 | 120s 用单调钟、NTP 回拨不影响；日志时间戳 UTC+8 与单调钟不混用；诊断包按 §4.10.5 统一限额，不带资产二进制/清单原文/票据值/`identity.json`；审计只记类型与资产名 |
| X54 | 回环端口冲突 + 本地 edition 共存 | 分端口/分 authority/分 cookie Path、不复用签名 Cookie；`PORT_CONFLICT` 硬失败且不静默换端口；确需换端口必重发二维码 + `linesRevision` +1 并作废旧码；`activeEdition` 双键隔离成立 |
| X55 | 首次运行全流程 + 三类权限拒绝 | 宿主/手机引导同源、一次性不常驻不轮询；相机拒绝可复制链接/截图、通知被拒不改 `phase` 不反复申请、电池白名单给一次引导；引导完成不改 `bootstrapState` / `linesRevision` / `releaseId` |
| X56 | CLI 六命令逐项 + 越权写 + 输出扫描 | `status`/`verify`/`doctor` 只读 `viewer`，`pair`/`retry`/`revoke` 写需 `admin` + 6 步验签 + 二次确认 + `requestId`；CLI 不因本机运行跳过验签；输出不显 AuthToken/票据值/`identity.json`/清单原文/资产二进制/`details` 自由文本（但服务端 `details` 仍按官方必填，不省略字段）；`command.execute` 取消不弹审批；503 只读可跑写挂起；错误分层不映射手机端码表 |
| X57 | 资产升级校验失败 + 整列回滚（含自动触发器） | `cliAssetsHash` ↔ `runtimeClosureHash` ↔ manifest 一致；资产目录按上一 `releaseId` 整目录恢复且权限 0700/0600；恢复后 `bootstrapState=ready` + 前台重拉一次 + `linesRevision` +1；不产生第二实例/新列车号/新 `CONTRACT`；资产与鉴权同进退；`cliChecksumFailRate` 超阈值即自动整列回滚；超窗只告警不断连不清凭据 |
| X58 | 同一票据并发扫码 + `pair` 并发 + 过期/撤销/503 并发 | 原子消费单一 winner；loser 可操作收敛、不改 `phase`、不自动重发码、不弹「已由其他设备处理」；面板与 CLI 同票据不生成第二套；过期不建半成品 Peer；撤销优先；503 挂起复用同一 `requestId` |
| X59 | 自举日志 / `doctor` 诊断包 / 审计 | 诊断日志 UTC+8 与单调钟不混用、沿用 1 MiB×3 / 7 天；诊断包只带状态/分类/短标识/线路摘要/审计条数；审计只记命令名与操作类型（含设备库写）、不采样、留存 ≥ 诊断日志；自举四项指标同源不另开采集通道；无后台常驻轮询 |
| X60 | 首次运行 CLI 与列车/edition 交叉 | 配置变更不需新列车、资产变更必须新 `releaseId`；四家 provider 未登录不阻断扫码；`bootstrapState` 等只读、不新增能力位、不进 `ConnectionLine` 派生；本地 edition 双键与按 active 键取 `linesRevision` 仍成立 |

### 10.4 机读线与输出 schema

下列机读线字段与宿主 JSON 可选字段是**门禁输出 schema**，不另立断言、不新增编号：每个字段由 §10.2 同名判定线或 §10.3 对应断言（F / A / J / X）的结果生成，字段名按主题与 §10.2 判定线行一一对应；`caseId` 与 `releaseId` 为定位字段，不是判定结果。字段缺失按该判定线未通过处理，不静默置 `true`。`trustDowngrade==false` 是全表唯一的否定式字段。

```
机读判定线
  && chunkSha256Ok==true && pendingUnique==true && trustDowngrade==false
  && instanceIsolated==true && sseMultiplexed==true && scopeIntact==true
  && executionIntact==true && cacheConverged==true && vectorMatch==true
  && officialEntry==true && interactionsGated==true
  && providerCoherent==true && failClosed==true && noNestedSandbox==true
  && launchTokenBounded==true && explicitHome==true
  && closureBound==true && diagnosticReadOnly==true
  && surfaceStatesReadOnly==true && privilegedSetIntact==true
  && workspaceAttached==true && singleStreamProjection==true
  && privilegedGateKept==true && scopeBoundPerMethod==true
  && credentialEncapsulated==true && balanceRpcNotRevived==true
  && channelScoped==true && zeroNewsGateKept==true
  && ieposeNotBundled==true && lineQuotaHonored==true
  && panelAdminGated==true && panelStateNotInCapabilities==true
  && providerCredentialBound==true && panelErrorLayered==true
  && bootstrapReady==true && cliChecksumOk==true
  && qrCredentialFree==true && instanceStable==true
  && bootstrapIdempotent==true && cliPinned==true
  && qrReachabilityHonest==true && revokeScoped==true
  && clockMonotonic==true && portConflictHardFail==true
  && onboardingComplete==true && cliSurfaceGated==true
  && cliOutputRedacted==true && assetRollbackConverged==true
  && qrRaceSafe==true && bootstrapObservable==true
  && deviceStoreIntact==true && skewAssetConverged==true

宿主 JSON（可选字段）
  "chunkSha256Ok"?, "pendingOwner"?, "expiredApprovals"?,
  "instanceId"?, "credentialRenewed"?, "auditRetained"?,
  "executionIntact"?, "cacheConverged"?, "vectorMatch"?,
  "answererState"?, "interactions"?, "officialMethod"?,
  "edition"?, "sandboxProviderState"?, "runtimeClosureHash"?,
  "surfaceStates"?, "privilegedStates"?, "lineChannel"?, "lineQuota"?, "accessLayer"?, "panelProvider"?, "panelState"?, "bootstrapState"?, "cliAssetsHash"?, "bootstrapFailure"?, "onboardingState"?, "cliCommand"?, "deviceStore"?, "bootMetrics"?
```

`caseId` 命名带 `releaseId`；本地 edition 用例带 `edition`、功能入口用例带 `surface`、特权集用例带 `privilege`、外部通道用例带 `channel`、登录接口面板用例带 `panel`、自举扫码用例带 `bootstrap` 维度。六项维度均在 §12.2 对应用例维度登记中有落点；`releaseId` 是定位字段不是维度，未列维度不新增编号。

---

## 11. 排障

```
用户报障（按症状分流；含「连不上」与功能 / 发布期异常）
 ├─ 403 / 401                     → 信任栅栏、Cookie authority、是否重新 /connect
 ├─ ready 不来 / 一直转圈         → generation、抖动档位、peerState、15s 可操作出口
 ├─ 只有推送收不到                → 最后一次成功渠道、载荷脱敏、全挂时前台全量重拉
 ├─ 证书报错 / 私有 CA 过期       → 固定失败不降级，走重新配对；禁止 -k
 ├─ capabilities 整体拉不到       → 上次成功快照 + 时效标签，超时按 features=[] 降级
 ├─ 推送权限被拒 / 通知不显示     → 权限门，不改 phase、不反复申请
 ├─ 两台电脑线路/审批串了         → instanceId 分区、Cookie authority 专属、切换是否重走握手
 ├─ 多会话审批计数不对            → 单 SSE 多路复用、lastSeq 全连接序号、approval/expired 是否漏发
 ├─ 换代时文件/模式写失败         → 在途写分类；审批不走 503
 ├─ 权限不足被提示重新配对        → SCOPE_DENIED 是 locked 原因片段，不是凭据失效
 ├─ 排队消息/停止生成异常         → 会话队列按 sessionId 保留、generation 不清空、在途一元是否重放两次
 ├─ 回滚后能力不对                → 快照 releaseId 是否失效、features 按新 manifest 重算、紧急止血项是否需显式 reopen
 ├─ 门禁冻结前就停                → CONTRACT/向量/manifest/闭包 比对不一致
 ├─ 扫错电脑 / 票据串分区         → instanceId 短标识、双键票据、解配不跨分区
 ├─ 弱网卡住 / 后台流量异常       → 分块自适应、50 MiB/h、低电量不改 phase
 ├─ 页面能开但 API 全 401        → 启动令牌是否换成 Cookie、authority 是否匹配、token 是否误入日志/二维码
 ├─ 本地 Host 启动即报错退出      → 配置三元组是否显式注入（无隐藏回退）
 ├─ 两个 edition 状态串台        → activeEdition 是否唯一、双键缓存是否按 active 取
 ├─ 引擎被杀后会话「丢了一半」   → 只从持久化重建 durable event；jobs 不重建是官方限制
 ├─ 斜杠命令 / @ 引用点了没反应  → surfaceStates 对应键、宿主能力探测是否失败
 ├─ 人工提问与审批卡混在一起     → userQuestions 与 approval 是否两条通道、answer Peer 是否唯一
 ├─ 新建会话在侧栏看不到         → 是否只传 cwd 未传 workspaceId、attachSession 是否执行
 ├─ 只读面板空/重复订阅          → 是否复用同一事件流与 SessionControlStream baseline
 ├─ 任务完成收到两条通知         → 原生通知与推送渠道是否分流、权限门是否生效
 ├─ 特权端点 403 / 409           → 6 步验签、逐方法 scope、privilegedStates 键是否 locked/absent
 ├─ 凭据/设置写没生效或被回显    → 是否走安全封装（Keystore / configEditor 表单）、值是否误入日志、二次确认与审计是否落
 ├─ ZeroNews 域名能开但配置页 403 → 是否绕过 ingress 直接绑 0.0.0.0、回环来源约束是否被破坏、
 │                               TLS 终止是否误放行 trustedHosts、cookie Path 是否随 basePath
 ├─ BasicAuth 过了仍 401          → 通道层门禁与 6 步验签/签名 Cookie 分层归因，别互相映射
 ├─ 节点小宝穿透地址突然不可用    → quota 是否耗尽（条数/1G 流量/中转带宽）、访问区域/密码/来源限定、
 │                               rotates 地址是否被写进二维码、是否切到其他通道
 ├─ 节点小宝组网连不上或串台      → 手机是否同账号登录取得虚拟 IP、APK 是否误内嵌 SDK、
 │                               100.x 是否被当成回环放宽栅栏、activeEdition 双键是否串台
 ├─ 面板登录/绑定失败            → AUTH_REQUIRED / PROVIDER_OFFLINE、关联客户端是否在线、
 │                               auth key / AuthToken / 账号凭据是否过期、是否匿名写被拒
 ├─ 面板改了但线路区没刷新        → linesRevision 是否 +1、面板状态是否被误写进 capabilities、
 │                               是否卡在 ACTIVATING 503 未复用 requestId
 ├─ 面板出现凭据片段或手机端收到  → 是否违反单一 tap 脱敏、错误提示是否回显详情、
 │                               面板错误是否被映射到手机端错误码表
 ├─ 装完插件没有二维码            → bootstrapState 是否 failed、CLI 资产 SHA-256/权限、
 │                               共装身份比对是否误命中、是否卡在 ACTIVATING 503
 ├─ 扫码后连不上 / 提示配对过期   → (instanceId, ticket) 双键、120s 时效、首扫即作废、
 │                               authority 绑定 Cookie、是否绕过 6 步验签、来源是否不受信任
 ├─ 无外部账号却想在外面用        → 默认扫码线路只覆盖回环/LAN；外出需 §4.7 登录公网线路；
 │                               Quick Tunnel 轮换且不支持事件流，不能当默认
 ├─ 重启/升级后二维码失效或串台 → 资产清单哈希是否变、是否随新 releaseId 重解包重发码、
 │                               identity.json 是否被误重建、ready 与哈希是否一致
 ├─ 装完报平台/校验错            → cli-assets.json 的 os/arch/sha256/version、是否误跑异平台二进制、
 │                               PLATFORM_MISMATCH 与 CHECKSUM_MISMATCH 分类、是否联网拉过未验签件
 ├─ 扫码提示「需同一 Wi-Fi」     → LAN 线路在蜂窝网络的可达性预判；提示不改写码、不改 phase；
 │                               外出需 §4.7 登录公网线路
 ├─ 撤销后其他设备也掉了         → 撤销是否跨 instanceId 分区、重发码是否误作废其他票据、
 │                               在线撤销与离线过期提示是否分开
 ├─ 本地 edition 起了就连不上     → 回环端口/authority/cookie Path 是否分离、PORT_CONFLICT 是否静默换端口、
 │                               换端口后是否重发码并 +1
 ├─ 装完能扫码但首会话起不来     → ready 不自动建会话、首会话 workspaceId 必传、
 │                               无已注册工作区是否给了引导而非静默回退 cwd
 ├─ 权限弹窗反复出现 / 通知不达  → 申请时机与拒绝降级、是否被误记成连接失败、后台提醒是否显式开启
 ├─ CLI 报看不懂的错或泄露片段   → status/verify/doctor 是否经单一 tap 脱敏、是否回显 details、
 │                               写命令是否缺 admin/二次确认/requestId
 ├─ 回滚后二维码失效或资产错版   → cliAssetsHash ↔ runtimeClosureHash ↔ manifest 是否一致、
 │                               资产目录与鉴权链是否同进退、是否误发新 releaseId
 ├─ 两台手机同时扫显示异常       → 票据原子消费与单一 winner、loser 是否可操作收敛、是否自动重发码
 ├─ 新手机配不上/设备列表异常   → devices.json 双键分区、独立上限 16、解密失败是否报错误、
 │                               是否被新凭据覆盖、重命名排序是否误改 deviceId、撤销是否删目标行
 ├─ 灰度期资产版本对不上        → skew window 内资产目录是否按宿主新清单、是否误因 APK 倾斜回退、
 │                               是否热更资产、三方一致性是否照常跑、废弃字段是否保留 ≥2 releaseId
 ├─ 二维码截图/日志出现敏感内容 → 截图与复制文本是否写日志/进诊断包/自动上传、
 │                               回环探测是否回显资产版本与路径、sha256 是否被误当来源认证
 ├─ 服务端报错缺 details / 前端回显原文 → 官方 RpcResultT details 是否必填、BFF 边界是否只脱敏不省略、
 │                               §9.2 映射是否只消费分类
 ├─ 命令长跑被 30s 掐断 / 取消弹了审批 → command.execute 与 host.pickDirectory 不设时限、
 │                               前者不进三档白名单、取消不产生 L4 pending
 ├─ host 侧下行内容出现在手机 / Dock  → events.host 是否由宿主 BFF 消费、是否误开第二条下行 socket
 ├─ 历史列表重复 / 新旧页串序        → loadOlder 50 / loadThrough 200 与 seq 区间去重、
 │                               是否混用自造 since 环形缓冲或 session-query 游标世代
 └─ 以上均不适用              → 按 §10 判定线与 §12.2 落点逐项复核，不猜
```

**其他症状（不属于「连不上」）**：`balance` 胶囊空白 → 是否误调已移除的 `llm.balance`；改读 BFF 快照端点，`supported:false` 时弱化占位。

---

## 12. 并入执行

### 12.1 定位规则

- 本章是**并入动作清单**：§12.2 每行给出 D 项或 D 项区间、规格书落点小节与要写入/改写的动作描述，**不另附 `old` / `new` 文本块**；动作描述中的条文号与字段名为定位锚点，最终文本以本文对应章节为准。
- 定位对象是**规格书正文**；本文正文、代码块与附录均不是替换目标，唯一性计数只在规格书正文进行。
- 定位优先级：落点小节唯一 → 按动作描述写入；同义句在规格书正文重复 → 扩大上下文到所在小节标题，**禁止 `replace-all`**；仍不唯一 → 该 D 项挂起，不猜。
- 并入后全文 `§x.y` 引用悬空数 = 0（按规格书章号重排映射表逐条核对）；不引入新编号。
- §12.2 动作列中的「判定线 N 行 / 机读线 N 字段 / 宿主 JSON N 字段 / 排障 N 分支」均为**该 D 项的增量**，不是全量计数；X 编号、判定线指标名与机读字段名按 §10 全量口径核对。
- 门禁 / 判定线 / 断言 / 附录类同步项不属 §12.3 原子组，但随同一次并入操作一并落盘。
- §12.2 执行提示中的 D-06 / D-21 属相应区间行内的单项编号，不在表中另立行。
- 验收仍只有规格书两份入口，本文不产生第三份清单。

### 12.2 并入动作清单

落点列中「规格书 §x.y」与后续缩写 `§x.y` 均指规格书章号；「附录 A / 附录 B」指本文附录自身同步项。

| D | 落点 | 动作 |
|---|---|---|
| D-01…D-16 | 规格书 §2.5 / §3 / §4 / §5 / §8.1 / §9 / §10 | 官方入口与 stub、`RpcReceipt` 口径、`interactions` 分流、`ready` 首项、`agentPreset.list` 映射、特权集边界句、重连无 cursor、去重键、U2/U13 小节定位、门禁与判定线、错误码全表 |
| D-17…D-25 | 规格书 §2.5 / §2.8 / §3 / §5.7 / §8.1 / §9.2 / §10.3 | edition 形态段、能力 seam 三角色与沙箱接缝归属两行、真实边界段、内置分组 `hash(namespace + ':core')` 与多值映射表、`readOnlyReason` 三值枚举、「12 · 8 运行中」走事件流投影、异常项强制展开、0.5.0 `PluginStatusGroups` 重排 |
| D-26…D-33 | 规格书 §2.5 / §3 / §4.4 / §6.2 / §8.1 / §8.5 / §9.2 / §9.5 | 启动令牌与显式配置两行、令牌单跳段、配置三元组、脱敏白名单、`activeEdition` 双键与只读诊断位、LMK/持久化/覆盖安装/导出入口、`runtimeClosureHash` manifest 行、`edition` 用例维度、术语与门禁同步 |
| D-34…D-42 | 规格书 §4.1 / §5 / §6 / §8.1 / §11 / §13 / 附录 | `surfaceStates` 字段、P0 五项落点、`workspaceId` 必传、P1 只读投影清单、P2 设置/通知/剪贴板映射、排障与风险增补、门禁 ⑦ 功能对齐矩阵、`surface` 用例维度 |
| D-43…D-50 | 规格书 §2.5 / §2.6 / §3 / §4 / §5 / §8.1 / §13 / 附录 | 三档白名单表与逐方法 scope、`privilegedStates` 字段、特权档错误分类、凭据与配置写封装、balance 快照端点、**规格书 §13 作废结论登记同步**、门禁 ⑦ 特权方法集矩阵、`privilege` 用例维度、门禁与检查清单同步 |
| D-51 | 规格书 §2.5 / §4.1 | 外部通道定位声明、三条 `channel` 发布表、`source=host` 只读与上限 16、`linesRevision` 触发规则、ingress door 链路纪律、通道层门禁不替代 6 步验签 |
| D-52 | 规格书 §2.5 / §4.1 / §8.1 | ZeroNews 回环来源约束与 `nginx + Harness` 反代边界、节点小宝配额只读诊断、AuthToken / 账号凭据 / 隧道密钥脱敏 |
| D-53 | 规格书 §4.1 / §5 / §8.1 / §9.2 | APK 侧消费表、明文流量禁止、`100.x` 不视为可信来源、P2P↔中转不改派生、本地 edition 外出线路规则 |
| D-54 | 规格书 §8.1 `capabilities` 字段字典 | `lines[].channel` / `lines[].accessLayer` / `lines[].quota` 三行；脱敏白名单补 ZeroNews AuthToken 与节点小宝凭据 |
| D-55 | 规格书 §10.1 / §10.2 / §10.3 / §10.4 / §11 | 门禁 ⑦ 外部通道矩阵、判定线 2 行、X31–X36、机读线 4 字段与宿主 JSON 3 字段、`channel` 用例维度、排障 4 分支 |
| D-56 | 附录 A / 附录 B / §13 术语与检查清单 | 外部通道术语、B.4 检查组、单一定义位置登记 |
| D-57 | 规格书 §4.1 / §8.1 | §4.7 登录接口面板定位与形态、四家 provider 表、写侧/读侧关系、五态状态机 |
| D-58 | 规格书 §4.1 / §3.4 / §8.1 | 面板写认证与幂等、`localOnly` 网页经 authorizeIndex Cookie、换代窗口重试、卸载不热更闭包 |
| D-59 | 规格书 §9.3 / §4.5 | 四家凭据落点与脱敏白名单、面板错误不回显凭据片段 |
| D-60 | 规格书 §9.2 / §10 | 面板五类错误分层、手机端只见线路 locked/absent + 解释行、不与通道层/BFF 错误互相映射 |
| D-61 | 规格书 §10.1 / §10.2 / §10.3 / §10.4 / §11 | 门禁 ⑦ 面板矩阵、判定线 1 行、X37–X42、机读线 4 字段与宿主 JSON 2 字段、`panel` 用例维度、排障 3 分支 |
| D-62 | 附录 A / 附录 B | 登录接口面板术语、B.5 面板检查组、B.9 执行纪律编号同步 |
| D-63 | 规格书 §2.5 / §4.1 | §4.8 资产归属表、自举链路、默认路径无外部账号前置、四态状态机、Quick Tunnel 不作默认 |
| D-64 | 规格书 §2.5 / §6.4 / §9.3 | CLI 资产随 `releaseId` 发版与 `runtimeClosureHash`、SHA-256 / 0700 / 0600 / 只读、共装身份比对先于自举、不联网下载未验签二进制、卸载撤销资产 |
| D-65 | 规格书 §3.2 / §4.5 / §4.6 | 二维码契约（`dshpair://` proto:1 / 120s / 双键 / 零凭据）、`/connect` 不绕过验签、过期与不受信任来源收敛 |
| D-66 | 规格书 §8.1 / §9.1 / §9.3 | `bootstrapState` 只读诊断位、脱敏白名单补配对码与票据值、与面板五态统一口径 |
| D-67 | 规格书 §10.1 / §10.2 / §10.3 / §10.4 / §11 | 门禁 ⑦ 自举扫码矩阵、判定线 2 行、X43–X48、机读线 4 字段与宿主 JSON 2 字段、`bootstrap` 用例维度、排障 3 分支 |
| D-68 | 附录 A / 附录 B / §13 | 自举扫码术语、B.6 自举检查组、B.9 执行纪律编号同步、单一定义位置登记 |
| D-69 | 规格书 §2.5 / §4.1 | §4.9.1 重入矩阵、幂等纪律、`instanceId` 跨重入稳定、无「ready 但哈希不一致」中间态 |
| D-70 | 规格书 §2.5 / §6.4 / §9.3 | `cli-assets.json` 七字段与 `cliAssetsHash`、三平台钉扎与公证/可执行位、版本与 `dsh --version` peer 范围对齐、不联网下载/不改 PATH/不注册自启、失败五分类、`sha256` 完整性不冒充来源认证、不执行工作区同名二进制 |
| D-71 | 规格书 §3.2 / §4.5 / §4.6 | 二维码两处同源同票据、复制文本零凭据、可达性预判只提示不改码、Quick Tunnel 仍不作默认 |
| D-72 | 规格书 §3.2 / §4.8 / §7.2 | `ready` 不自动建会话与 `workspaceId` 必传衔接、撤销联动与多宿主切换不重扫、`devices.json` 双键分区 / 0600 / 独立上限 16 / 解密失败报错误、截图与复制文本不外泄、120s 单调钟、诊断包脱敏边界 |
| D-73 | 规格书 §6.1 / §8.1 / §9.1 | 回环端口/authority/cookie Path 分离、`PORT_CONFLICT` 硬失败、换端口重发码 + `linesRevision` +1、`bootstrapFailure` 只读诊断位 |
| D-74 | 规格书 §10.1 / §10.2 / §10.3 / §10.4 / §11 / 附录 A / 附录 B | 门禁 ⑦ 自举运维矩阵、判定线 2 行、X49–X54、机读线 6 字段与宿主 JSON 1 字段、排障 5 分支、B.7 自举运维检查组、B.9 执行纪律编号同步 |
| D-75 | 规格书 §4.1 / §4.8 / §7.2 | §4.10.1 首次运行引导与权限时序表、引导一次性不常驻、`ready` 不自动建会话与 `workspaceId` 衔接 |
| D-76 | 规格书 §4.7 / §9.3 / §10 | CLI 六命令面、只读写分流与 scope、单一 tap 脱敏输出、503 期间只读可跑、错误分层 |
| D-77 | 规格书 §3.5 / §6.4 / §9.1 | 资产升级失败与整列回滚 6 步收敛、`cliAssetsHash` ↔ `runtimeClosureHash` ↔ manifest 一致性、资产与鉴权同进退、skew window 资产纪律（契约只增不删 / 废弃字段 ≥2 releaseId / 不回退不热更） |
| D-78 | 规格书 §3.2 / §4.8 / §8.1 | 并发扫码竞态表、票据原子消费单一 winner、撤销优先、503 挂起复用 `requestId` |
| D-79 | 规格书 §4.4 / §9.3 / §10 | 自举日志与 `doctor` 诊断包限额、自举四项指标与 `cliChecksumFailRate` 自动回滚触发器、审计只记命令名与操作类型（含设备库写）、不新增后台常驻轮询、不另开采集通道 |
| D-80 | 规格书 §10.1 / §10.2 / §10.3 / §10.4 / §11 / 附录 A / 附录 B | 门禁 ⑦ 首次运行 CLI 矩阵、判定线 2 行、X55–X60、机读线 8 字段与宿主 JSON 4 字段、排障 8 分支、B.8 首次运行检查组、B.9 执行纪律编号同步 |

**执行提示**：D-06 与 D-21 对应的规格书正文含旧特权集边界句。并入时保留 `${basePath}/*` 与 `/rtc/ws` 放行范围、6 步验签、`admin` scope、公告地址 / TLS / cookie Path 规则，仅把边界句改写为 §8 三档白名单 + BFF 受控代理（以 D-43 为准）。不得把旧口径随这两项写回规格书。

**官方基线挂接并入提示**（§5.4 十项）：不新增 D 项、不扩编号空间，全部挂既有动作行——四象限桥接 / `events.host` / `details` 边界 / `authenticatedUrl` / `cookieMaxAgeDays` 挂 D-01…D-16 与 D-26…D-33（官方入口、启动授信、错误码全表、manifest 行）；`command.execute` 挂 D-43…D-50（三档白名单边界，明确其不在特权集）；历史分页 / `fs-observation-policy` / 其余 `ui-*` 挂 D-34…D-42（只读面板投影、`surfaceStates` 字段、门禁同步）；Funnel 挂 D-51…D-62（外部通道与面板发布边界）。§10.2 两行判定线与 13 条 X 断言判定线列扩写随同一次并入落盘，不新增 X 行。

**规格书 §13 作废结论登记**（由 D-47 同步）：把下列旧口径登记为「旧结论 → 现行」，确保归档材料里的旧句不复活：

| 旧结论 | 现行 |
|---|---|
| 只代理 `host.pickDirectory` 一个特权方法（含所有同义表述） | §8 三档白名单 + BFF 受控代理 |
| 特权方法组一律不代理到手机（含所有同义表述） | 按 §8.2 三档逐方法受控放行；`llm.balance` 不复活 RPC、改 BFF 快照 |
| 特权集零越界 / 不越界 / 其余特权方法 403 | 按 §8 三档白名单判定，栅栏零放宽 |
| 新增特权方法代理即判越界 | 由 §8 承接 |
| 不调用 `llm.discoverModels` / `llm.balance` | `discoverModels` 入只读档；`llm.balance` 改读 BFF 快照 |
| 设置型子页不写宿主 `settings` / `credentials` | 写走 §8.3 安全封装 |

### 12.3 原子提交组

同一组必须同一次提交，拆开会产生口径中间态：

| 组 | 成员 | 口径 |
|---|---|---|
| G1 | D-02, D-03, D-11, D-12, D-13, D-14 | 审批链执行状态 |
| G2 | D-17, D-18, D-19, D-20, D-21 | 执行世界归属与坐标 |
| G3 | D-26, D-27, D-28, D-29 | 启动授信 + 显式配置 + active 分区 + 持久化 |
| G4 | D-34, D-35, D-36, D-38 | 诊断位 + 输入闭环 + 工作区 + 系统能力映射 |
| G5 | D-43, D-44, D-45, D-46, D-47 | 受控代理 + 诊断位 + 错误契约 + 封装 + 作废登记 |
| G6 | D-51, D-52, D-53, D-54 | 通道发布 + 宿主边界 + APK 消费 + 字段字典 |
| G7 | D-57, D-58, D-59, D-60 | 面板形态与 provider 表 + 认证幂等 + 凭据落点 + 错误分层 |
| G8 | D-63, D-64, D-65, D-66 | 自举链路 + CLI 资产归属 + 二维码契约 + 诊断位 |
| G9 | D-69, D-70, D-71, D-72, D-73 | 重入矩阵 + 资产钉扎 + 二维码呈现 + 配对生命周期 + 端口共存 |
| G10 | D-75, D-76, D-77, D-78, D-79 | 首次运行引导 + CLI 命令面 + 资产回滚收敛 + 并发扫码 + 可观测限额 |

十组互不重叠但必须同一次并入操作（共用 `capabilities` 状态诊断位、BFF 验签链与 `capabilities.lines` 发布口径）；不许跳组、不留「部分前置项已并入、依赖项还是旧口径」的中间态。原子组只收会产生口径中间态的正文改写项；门禁、判定线、断言、排障、附录与术语同步项按 §12.1 随同一次并入落盘，不计入组。

---

## 附录 A：术语速查

**官方**：capability seam、execution world、`ctx.fs`、`ctx.subprocess`、`ctx.sandbox`、`ctx.shell`、`ctx.sandboxPolicy`、`ctx.credentials`、`ctx.settings`、`configEditor`、`ConfinedArgv`、`denialSignatures`、`runnerFailureRules`、`SANDBOX_UNAVAILABLE`、`targetKey`、`processPath`、`fileUrl`、`dsh-fs-e2b`、`dsh-subprocess-e2b`、`ctx.commands`、`ctx.fileReferences`、`ctx.userQuestions`、`ctx.permissionPresets`、`ctx.workspaceRegistry`、`ctx.sessionTitle`、`ctx.sessionQuery`、`ctx.messageFeedback`、`ctx.sessionFeedback`、`ctx.jobs`、`ctx.lsp`、`ctx.agents`、`ctx.subagents`、`ctx.goals`、`launch token`、`authorizeIndex`、`authenticatedUrl`、`command.execute`、`cookieMaxAgeDays`、`fs-observation-policy`、`details`（必填字段）、`loadOlder` / `loadThrough`、`events.host`、`DSH_HOME`、`DSH_SESSION_ROOT`、`DSH_CWD`、`DSH_CORDIS_CONFIG`、runtime closure、`session.event`、`SessionHistoryRecord`、`RpcReceipt`、`interactions`。

**网关自造**：BFF SSE、`streamRegistry`、三档白名单端点、`privilegedStates`、`surfaceStates`、`linesRevision`、`lines[].channel`、`lines[].accessLayer`、`lines[].quota`、`sandboxProviderState`、`answererState`、`runtimeClosureHash`、`STALE_CURSOR`、`since` 环形缓冲、`stale-cursor` 帧。

**外部通道**：Tailscale（tailnet、auth key、Funnel）、Cloudflare（命名隧道、Quick Tunnel、tunnel token）、ZeroNews（zeronew，零讯）、云端隧道、固定 HTTPS 域名、BasicAuth、IP 白名单、地址围栏、AuthToken；节点小宝（iepose）、内网穿透映射、异地组网、虚拟组网 IP（`100.x`）、P2P 打洞、自研加密隧道、中转带宽、访问区域、访问密码、来源限定、一次一密、配额快照。

**登录接口面板**：localOnly 网页 + CLI、provider、登录/绑定引导、五态状态机（`absent` / `authorizing` / `online` / `degraded` / `revoked`）、写侧/读侧、`AUTH_REQUIRED`、`PROVIDER_OFFLINE`、`QUOTA_EXHAUSTED`、`TUNNEL_CONFLICT`、`ACCESS_LAYER_REJECTED`。

**首次运行与 CLI 运维**：首次运行引导（一次性呈现态）、权限时序（相机 / 通知 / 电池优化白名单）、`status` / `pair` / `bootstrap verify` / `bootstrap retry` / `revoke --device` / `doctor`、CLI 只读写分流、票据原子消费单一 winner、整列回滚资产目录收敛、诊断包限额、`onboardingState`。

**设备库与发布倾斜**：`devices.json`、`deviceId`、凭据引用 / 固定 CA 引用、设备行独立上限 16、解密失败报错误、重命名排序只改显示、skew window、契约只增不删、废弃字段 ≥2 个 `releaseId`、自举四项指标、`cliChecksumFailRate`、来源认证与完整性分离。

**自举运维**：重入幂等、`identity.json`、`cli-assets.json`、`cliAssetsHash`、`bootstrapFailure`（`ASSET_MISSING` / `CHECKSUM_MISMATCH` / `PLATFORM_MISMATCH` / `SUPERVISOR_FAILED` / `PORT_CONFLICT`）、资产平台钉扎、二维码可达性预判、撤销联动、单调钟、`PORT_CONFLICT`、分端口/分 authority/分 cookie Path。

**自举扫码**：bootstrap、自携 CLI 资产、`lib/mobile-v1/bin/`、`bootstrapState`（`absent` / `deploying` / `ready` / `failed`）、`identity.json`、`dshpair://` proto:1、一次性配对码 120s、`(instanceId, ticket)` 双键、扫码即用、`cliAssetsHash`、`source_network_untrusted`、Quick Tunnel 轮换。

**客户端自造**：`ConnectionLine`、`activeEdition`、`(activeEdition, instanceId)` 双键、Dock、`surfaceStates` 呈现、三态（可操作 / 等待 / 需你处理）。

---

## 附录 B：并入检查清单

> 并入检查表，不是验收清单（验收仍只有规格书两份入口）。

### B.1 条文完整性

- [ ] U1 插入后全部 `§x.y` 交叉引用无悬空；章号重排映射表已逐条应用，悬空引用 = 0
- [ ] U2/U4 事件-动作表新增行与状态机不变量一致；U3 固定失败是安全红线，不走有界降级
- [ ] U13/U14 作为 U2/U6 前置项同批并入；U15 `instanceId` 分区未与「`releaseId` 全局列车号」冲突
- [ ] U18 运行时 `features` 只能关不能增；U20 宿主重启未造第二层状态重建
- [ ] U21 排队项未并入 L4 pending 表；U22 回滚不产生新列车号、不改 CONTRACT、不清凭据
- [ ] U23 比对失败属发布门禁层，未映射到手机端错误码表；U26 审计不进诊断包
- [ ] F1–F28 / A1–A30 / J1–J20 / X1–X60 在门禁、判定线、落点表四处一致
- [ ] §4 类七处配套修订（门禁、判定线、断言、落点、排障、风险、单一定义位置）全部落盘

### B.2 官方基线与 edition

- [ ] OA-02 宿主侧 answerer 能力状态已实测，审批链按「框架就绪/执行未落地」降级
- [ ] OA-03 `interactions` 按设备角色分流；OA-07 官方 prompt `requestId` 与 BFF 幂等键显式映射
- [ ] 官方信任栅栏零放宽：`--host 0.0.0.0` 仍不支持、trustedHosts 精确匹配、不采信转发头/Origin、cookie Path 绑定
- [ ] ED-02「A 收编 B」为唯一架构裁决，Node 内未叠加正式 `ctx.sandbox` Provider
- [ ] ED-05 七条契约清单复刻、fail-closed 未被静默吞掉；ED-06 `targetKey` 不透明
- [ ] N-01 启动令牌只经 stdout→门卫单跳，二维码/日志/诊断包/审计原文 0 命中
- [ ] N-02 配置三元组显式注入，缺项即失败且无 `~/.dsh` 偷读
- [ ] N-03 双键分区同一时刻一个 active；N-04 引擎重启只重建 durable event、jobs 不重建
- [ ] N-05 内置插件闭包绑定 releaseId，热更被拒、①′ 比对扩展生效
- [ ] §5.4 十项逐项落盘：四象限桥接不新注册 method、`command.execute` 不进三档、`events.host` 不进 APK / Dock、Funnel 不发布为线路、其余 `ui-*` 登记为 `absent`
- [ ] `details` 服务端按官方必填、BFF 边界脱敏不省略；§9.2 映射只消费分类
- [ ] `cookieMaxAgeDays` 30 天进 manifest、不与 `peerState=expiring` 互相推导；`authenticatedUrl` 只在宿主启动授信链
- [ ] 历史分页 `loadOlder` 50 / `loadThrough` 200 走同一条 fold，不与自造 `since` / 游标世代混用
- [ ] `fs-observation-policy` 默认 `disabled:true`，启用时不带出白名单外值、不改变 fail-closed
- [ ] 状态诊断位只读，未新增能力位、未进 `ConnectionLine` 派生

### B.3 功能入口与特权集

- [ ] `surfaceStates` 13 键只读；P0 五项落点齐备，`session/create` 必带 workspaceId、回退 cwd 有弱化提示
- [ ] P1 只读面板复用单一事件流，session-query 未挂载时入口 absent、jobs 不谎称恢复
- [ ] `discoverModels` 走只读档、`llm.balance` 未复活（改 BFF 快照），`tool-cordis` 仍受闭包绑定
- [ ] 原生通知与六渠道推送不重复，U14 权限门生效
- [ ] 三档白名单逐方法绑定 scope，6 步验签、二次确认、`requestId` 幂等、U19 审计齐全
- [ ] 凭据经 Keystore 封装，值未进二维码/静态资源/日志/诊断包/审计原文
- [ ] `privilegedStates` 只读、未进能力位与 `ConnectionLine` 派生
- [ ] 规格书 §13 的 6 类旧口径已由 D-47 同步为「旧结论 → 现行」

### B.4 外部通道

- [ ] 两家服务未进 `lib/mobile-v1/` / `runtimeClosureHash` / APK 交付物 / `releaseId` 发版
- [ ] 三条 `channel` 均为 `source=host` 只读、上限 16 不破，`linesRevision` 触发一次线路区刷新
- [ ] ZeroNews 经 ingress door 链路；回环来源约束、TLS 终止不放行 trustedHosts、cookie Path 绑定均保持
- [ ] BasicAuth / IP 白名单 / 地址围栏 / 访问密码 / 来源限定不替代 6 步验签，通道层 403 与 `SCOPE_DENIED` 分层归因
- [ ] 节点小宝配额耗尽 → `locked` + 解释行 + 切通道，不改 `phase`；`rotates:true` 地址不进二维码
- [ ] `iepose-mesh` 未装客户端时入口 `absent` 且有等价可点入口；`100.x` 未放宽 trustedHosts
- [ ] 明文 `http://` 被拒、P2P↔中转不改 `ConnectionLine` 派生、不新增后台常驻轮询
- [ ] AuthToken / 账号凭据 / 隧道密钥在脱敏白名单，二维码/静态资源/日志/诊断包/审计原文 0 命中
- [ ] X31–X36 挂门禁 ⑥，门禁 ⑦ 外部通道矩阵节点就位，`channel` 用例维度生效

### B.5 登录接口面板

- [ ] 面板为 `localOnly` 网页 + CLI，未进桌面面板 / APK，未内嵌四家登录 SDK
- [ ] 四家 provider 均可完成登录 / 绑定 / 解绑并发布对应 `channel`；写侧/读侧关系成立
- [ ] 面板写需 `admin` scope + 6 步验签 + 二次确认 + `requestId` 幂等；匿名写被拒
- [ ] 五态状态机不进 `capabilities`、不新增能力位、不进 `ConnectionLine` 派生；配置变更只触发 `linesRevision`
- [ ] 换代窗口 `ACTIVATING 503` 复用同一 `requestId`；`enabled` true→false 不热更闭包
- [ ] auth key / tunnel token / AuthToken / 账号凭据在二维码/静态资源/日志/诊断包/审计原文/APK 中 0 命中
- [ ] 五类面板错误分层、不映射到手机端错误码表；手机端只见线路 `locked`/`absent` + 解释行
- [ ] X37–X42 挂门禁 ⑥，门禁 ⑦ 面板矩阵节点就位，`panel` 用例维度生效

### B.6 安装后自举与扫码即用

- [ ] 无外部账号完成 安装→自举→扫码→`ready`；至少一条稳定可扫线路；Quick Tunnel 未作默认
- [ ] CLI 资产随 `releaseId` 发版并进 `runtimeClosureHash` / 三方比对；第三方客户端与凭据未进闭包
- [ ] SHA-256 逐项通过、目录 0700 文件 0600 只读、不联网下载未验签二进制；共装身份比对先于自举
- [ ] 二维码 `dshpair://` proto:1 / 120s / 双键 / 零凭据 / 首扫即作废；`rotates:true` 不进码
- [ ] 扫码经 `/connect` 且未绕过 6 步验签；过期/已用/来源不受信任收敛正确
- [ ] `instanceId` 只生成一次；503 复用同一 `requestId`；卸载撤销资产不清归档
- [ ] 校验失败 / 伴生件缺失硬失败且不静默降级；provider 登录失败不阻断扫码；无后台常驻轮询
- [ ] `bootstrapState` 只读、不新增能力位、不与面板五态互相推导；X43–X48 挂门禁 ⑥，`bootstrap` 用例维度生效
- [ ] `sha256` 完整性不冒充来源认证；不执行工作区同名二进制 / 用户可写路径资产
- [ ] 截图 / 复制文本不写日志、不进诊断包、不自动上传；回环探测不回显资产版本与路径

### B.7 自举重入与配对生命周期

- [ ] 八类重入幂等、`instanceId` 跨重入稳定；仅资产哈希变随新 `releaseId` 才重解包 + 重发码 + `linesRevision` +1
- [ ] `cli-assets.json` 七字段进 `runtimeClosureHash` 与三方比对；三平台 `os/arch` 与 `dsh --version` peer 范围对齐
- [ ] 失败五分类封闭；不联网下载未验签二进制、不改 PATH、不写全局配置、不注册开机自启
- [ ] 面板与 CLI stdout 同源同票据；可达性预判只提示不改码、不改 `phase`；复制文本零凭据
- [ ] `ready` 不自动建会话、首会话 `workspaceId` 必传；撤销只作用目标 `instanceId`、切换电脑不重扫
- [ ] 120s 单调钟；诊断包不带资产二进制/清单原文/票据值/`identity.json`；审计只记类型与资产名
- [ ] 回环端口/authority/cookie Path 分离；`PORT_CONFLICT` 硬失败，换端口必重发码 + `linesRevision` +1
- [ ] `bootstrapState` / `cliAssetsHash` / `bootstrapFailure` 只读；X49–X54 挂门禁 ⑥，门禁 ⑦ 自举运维矩阵节点就位
- [ ] `devices.json` 双键分区 / 凭据引用加密 / 0600 / 独立上限 16 / 解密失败报错误不覆盖；撤销删目标行
- [ ] 倾斜窗口内资产目录按宿主新清单、不因 APK 倾斜回退、不热更资产、废弃字段 ≥2 个 `releaseId`

### B.8 首次运行与 CLI 运维

- [ ] 引导一次性不常驻不轮询；权限按需申请，拒绝不反复弹窗、不改 `phase`、不伪装成连接失败
- [ ] `ready` 不自动建会话；首会话 `workspaceId` 必传，无工作区给引导不静默回退 `cwd`
- [ ] CLI 六命令只读写分流；写命令 `admin` + 6 步验签 + 二次确认 + `requestId`；CLI 不因本机运行跳过验签
- [ ] `status` / `verify` / `doctor` 输出经单一 tap 脱敏，不显资产原文 / 票据值 / `identity.json` / `details`
- [ ] 回滚后 `cliAssetsHash` ↔ `runtimeClosureHash` ↔ manifest 一致；资产目录与鉴权链同进退、不发新 `releaseId`
- [ ] 并发扫码原子消费单一 winner；loser 可操作收敛、不自动重发码；撤销优先、503 挂起复用同一 `requestId`
- [ ] 自举日志 UTC+8 与单调钟不混用；`doctor` 诊断包限额达标；审计只记命令名与操作类型；无后台常驻轮询
- [ ] X55–X60 挂门禁 ⑥，门禁 ⑦ 首次运行 CLI 矩阵节点就位
- [ ] 自举四项指标只进灰度门禁、`cliChecksumFailRate` 超阈值自动整列回滚、不另开采集通道
- [ ] `deviceStoreIntact` / `skewAssetConverged` 机读线生效；排障补设备库 / 倾斜 / 敏感材料三分支

### B.9 执行纪律

- [ ] 所有 D 项按 §12.1 定位规则在规格书正文唯一定位，或已用小节级定位；未使用 replace-all
- [ ] 唯一性计数只在规格书正文进行；本文正文、代码块与附录未被当作替换目标
- [ ] G1–G10 十组各自同一次提交、十组同一次并入操作，无交集无遗漏；门禁/附录类同步项随同一次并入落盘
- [ ] 并入后悬空引用 = 0，规格书新正文成为唯一依据
- [ ] 门禁 ⑥ 挂 F15–F28 / X1–X60，门禁 ⑦ 八个真机矩阵节点就位
- [ ] 验收仍只有两份入口；本文标注「已并入」后归档
