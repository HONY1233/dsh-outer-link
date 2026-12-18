# DeepSeek Harness 移动端（原生 Android）开发方案 v1

> **⚠️ 历史归档**：原生 Android-only 旧方案，已被 Flutter 前端与 v2 协议取代；现行总纲见 [`DeepSeek-Harness-插件与APK总体规格书.md`](../spec/DeepSeek-Harness-插件与APK总体规格书.md)。
>
> 依据：`/path/to/deepseek-harness`（DeepSeek Harness 0.2.3-alpha.4，master `da0d984253`）的开发文档与源码，以及 `/path/to/dsh-outer-link`（`dsh-outer-link` 0.5.177）现有 Android 工程。
> 结论先行：在现有原生工程上继续做，但按 DeepSeek Harness 的扩展点规范重构为 **App + Host 内移动网关（BFF）** 两层，冻结一份小而稳定的移动契约；UI 按 DeepSeek Harness 移动端设计规范逐条对齐，并用可度量的验收标准定义"完美适配"。

---

## 0. 一页结论

| 项 | 决定 |
|---|---|
| 形态 | 原生 Android（Kotlin + Jetpack Compose），不做 WebView 壳 |
| 协议 | 不直连 Typert Gateway；Host 内保留并收窄 **Mobile BFF**，对外只有 `/api/mobile/v1` 一组版本化 REST + SSE |
| 鉴权 | 保留现有单次配对票据 + 设备主密钥 + AES-256-GCM 信封；补 **设备身份、作用域、撤销、审计** |
| UI 基线 | 390dp 为首要验收宽度；48dp 触控目标；16sp 输入下限；不自动弹键盘；深浅色 + 200% 字体缩放 |
| 交付节奏 | P0 稳定可用（2 周）→ P1 对话完整性（3 周）→ P2 完整伴侣（3 周）→ 硬化发布（1 周） |
| 最大风险 | DeepSeek Harness 处于 pre-stable，宿主内部 API 会变；必须靠 BFF 隔离 + 契约测试 + 版本协商兜住 |

---

## 1. 目标与非目标

### 1.1 目标

1. 手机上能**完整地看和控** DeepSeek Harness 的一个 Session：流式输出、工具过程、审批、提问、中断、排队、附件。
2. 断网、切后台、换网络后**不丢消息、不重不跳**，恢复成本可预期。
3. 视觉与交互**与 DeepSeek Harness 同源**：同一套颜色语义、圆角档位、字号层级、动效曲线、文案术语。
4. 安全上与桌面端**同一信任模型**：配对需宿主确认，凭据可撤销，传输可穿透用户自建隧道而不泄露内容。
5. 所有"适配"结论都能被测试或检查表验证，不靠主观判断。

### 1.2 非目标（明确不做）

- 不做 WebView 套壳，不把 Web 客户端当作 App 内容层。
- 不支持离线执行任务：DeepSeek Harness 的模型、工具、文件都在 Host，App 离线时只读缓存。
- 不直连 DeepSeek Harness 的 Typert `/api`（理由见 3.2）。
- 不做多宿主聚合（一个 App 同时管理多台电脑的多个 Host）；P2 只做"多设备配对记录 + 切换"。
- 不与上游 AI-HUB App 保持协议兼容（保留迁移说明即可，见第 11 节末尾）。

---

## 2. 现状盘点

### 2.1 DeepSeek Harness 官方已具备、可直接复用的能力

| 能力 | 位置 | 对移动端的价值 |
|---|---|---|
| Web Host HTTP 载体：命名路由、最长前缀、认证级别、TLS、Host/Origin 校验 | `packages/host/webserver`，`docs/subsystems/web-server.md` | 移动 BFF 直接挂路由，不必自建 HTTP 服务 |
| QR 登录 / 私有链接 / 设备配对请求（一次性票据、宿主审批、cookie 30 天） | `packages/client/remote-connection` | 配对 UX、审批流、失败语义都有现成范本 |
| 非 owner Peer 的按方法权限（角色 + 资源 + 条件） | `packages/api/remote-access` | "手机只能看/只能聊/可审批"的设备作用域可照此建模 |
| 会话事件、投影、分页、重连基线 | `docs/subsystems/conversation.md`、`api/session-controller` | App 的同步语义必须与之一致 |
| 平台信任围栏与公网部署要求 | `docs/user/guide/public-deployments.md` | 隧道/反代接入的安全边界 |
| 移动端设计规范 | `.agents/skills/dsh-responsive-ui/SKILL.md`、`docs/ui-radius.md`、`docs/web-styling.md` | App 的设计令牌与交互规则来源 |
| 移动端测试范式 | `apps/web/tests/composer-focus.e2e.ts`（390×844、iPhone UA）、`schedule-phone.e2e.ts` | 验收用例可平移 |
| PWA 可安装资产 | `apps/web/public/manifest.webmanifest` | 可作为"不装 App 时的降级入口" |

关键限制（必须写进产品预期）：

- DeepSeek Harness 官方**没有**移动 App，也**没有**隧道 / 远程唤醒：`remote-connection` README 明确 "supplies neither tunnelling nor remote wake-up"。
- 官方 `--host` 拒绝通配地址，绑定所有网卡不被支持；手机直连必须选一个具体网卡地址，或走反向代理。
- 官方浏览器配对发放的是 **owner 级 cookie**，没有按设备撤销列表，过期也不会踢掉已建立的 WebSocket。原生 App 若照抄会得到一个"全权且不可精细回收"的凭据。

### 2.2 现有 Android 工程状态

| 项 | 现状 |
|---|---|
| 工程 | `/path/to/dsh-outer-link/android`，3 个模块：`app`、`core-model`、`core-net`，40 个 `.kt` 文件 / 5,936 行 |
| 技术栈 | Kotlin 2.0.21 / AGP 8.7.3 / compileSdk 35 / minSdk 26 / Compose BOM 2024.12.01 / Material3 / OkHttp 4.12 / kotlinx.serialization / CameraX / ML Kit 条码 |
| 已实现 | 扫码配对、LAN 发现、网络与前后台监听、前台服务、通知、会话列表、会话详情（纯文本消息）、发送、审批/提问作答、断线续传 |
| 协议 | `/api/mobile/v1`，`X-Dsh-Proto: 2`，设备凭据 + 每请求签名；AES-256-GCM / HKDF / HMAC，与宿主 `lib/shared/e2ee.js` 有逐字节等价测试向量 |
| 宿主侧 | `lib/mobile/*` 下 `/api/mobile/v1` 约 220+ 条路由（`mobile-api.js` 223 个唯一端点 + 4 条配对），另有自更新、OTA、cloudflared/frp/tailscale/MQTT 隧道 |
| 运行态 | 当前 profile 跑的是**上游 `dsh-mobile-plugin@0.5.180`**；二改 `dsh-outer-link@0.5.177` 已提交但**未部署**，且上游自动更新在 WSL 里因 pnpm store 不匹配反复失败 |
| 分发 | 未发布 npm，按本地路径安装；已有 GitHub Actions 产出 debug/release APK，产物在 `/mnt/d/Trae data/dsh-android/app/build/outputs/apk/` |
| 明确未做 | 工具过程、工作流、排队、推理过程、附件、新建会话、工作区、模型选择、搜索、终端、Git、设置、多语言、平板/折叠屏 |

一句话评估：**传输与安全底子不错，产品层是 MVP**——消息模型只有 `role/text/seq`，工具与过程事件在 `SessionEvents.parse` 里被显式归入 `Other` 丢弃。

### 2.3 运行态与基线问题（先解决，否则后面都白做）

1. **基线二选一**：上游 0.5.180 正在跑、功能完整、但有自动更新；二改版 0.5.177 有 CLI 与 tailnet、关掉了自动更新，但**一个 profile 都没装**。方案假设以二改版为代码基线（它更可控），并把"部署到 web profile"作为 M0 的第一件事。
2. **自动更新必须停**：WSL 里 `ERR_PNPM_UNEXPECTED_STORE` 已经让更新循环空转；App/插件都应走显式发版，不做进程内自我替换。
3. **配对即全权**：现有产品设计里配对成功 = 完整访问（可改网络、装插件、读写工作区）。这与"手机丢了怎么办"直接冲突，是本方案要补的第一块安全能力。
4. **App 只走 HTTP(S)**：`PairingPayload.dialUrls()` 明确跳过 `tcp`/`mqtt` 线路，`MobileApi` 只发 REST。也就是说 MQTT relay / TCP 线路目前对 App 不可用，网络路径必须收敛到 HTTP(S)。

### 2.4 差距清单

| 维度 | DeepSeek Harness 客户端有 | 现有 App | 影响 |
|---|---|---|---|
| 对话节点 | 用户/助手多段、推理、工具调用、终端、diff、搜索、子代理、计划、待办、目标、交付物、审批、提问、通知、错误 | 纯文本 + 审批 + 提问 | 手机上看到的不是"一次真实的 DeepSeek Harness 回合" |
| 会话控制 | 新建、中断、排队、steer、模型/预设切换 | 仅发送 | 无法作为日常入口 |
| 同步 | baseline + follow + page + gap 修复 + 控制流快照 | 有心跳与 resync，但只有消息一种节点 | 事件一多就会丢结构 |
| 权限 | 按资源的角色/动作 | 单一 owner 级设备凭据 | 丢失设备的爆炸半径是整个 Host |
| 设计 | 令牌、圆角/字号/动效规范、深浅色、8 语言 | Material3 默认 + 硬编码文本 | 与桌面端观感割裂 |
| 工程 | 契约生成、测试门禁、版本状态 | 手写 DTO、仅少量单测 | pre-stable 下必然漂移 |

---

## 3. 总体架构

### 3.1 分层

```
┌───────────────────────────────────────────────┐
│ Android App（Kotlin / Compose）                │
│  feature:*  UI   ←  core:data 仓库 / 缓存      │
│                  ←  core:net 传输 + 契约 DTO   │
└───────────────────────┬───────────────────────┘
                        │ HTTPS（可选 TLS）+ 应用层 E2EE v2
                        │ REST + SSE，`/api/mobile/v1`
┌───────────────────────▼───────────────────────┐
│ DeepSeek Harness Host 内的移动网关插件                       │
│  配对 / 设备凭据 / 作用域 / 审计 / 限流          │
│  Mobile BFF：会话投影、事件折叠、分页、幂等       │
└───────────────────────┬───────────────────────┘
                        │ 进程内调用官方扩展点
┌───────────────────────▼───────────────────────┐
│ DeepSeek Harness Host 服务                                   │
│  Session / Agent / Approval / Workspace / ...  │
└───────────────────────────────────────────────┘
```

### 3.2 为什么不让 App 直连 Typert `/api`

1. Typert 是**按 Host 构建期生成**的 descriptor + codec + 声明合并（`docs/api-gateway.md`），没有面向外部语言的稳定描述产物；Kotlin 端只能照抄内部形状，等于把 pre-stable 内部类型编译进 APK。
2. DeepSeek Harness 明确 Public APIs are pre-stable（根 `AGENTS.md`），每次升级都可能改方法名、参数、事件。App 无法随 Host 一起升级，直连必然碎。
3. BFF 是**唯一可以按 App 节奏发版**的地方：宿主升级时先发新版插件，App 不必立刻跟进；旧 App 靠版本协商得到明确降级或提示。
4. BFF 能做移动端需要的整形：事件折叠、分页尺寸、摘要、压缩、幂等键、按设备裁剪字段。

代价：多一层维护。控制方式：契约面收窄到 ~30 个端点（见 4.2），其余 238 条路由标记 experimental 或删除。

### 3.3 设备身份与作用域

沿用官方 `remote-access` 的思路，在移动网关内建立 `mobile-device` 主体：

| 概念 | 设计 |
|---|---|
| 设备 | 配对时生成 `deviceId`（随机 128bit）+ 可读名称（型号 / 用户备注）+ 首次配对时间 + 最后在线 |
| 凭据 | 每设备独立 256bit 主密钥；Host 只存摘要；`X-Dsh-Device-Credential` 携带；可单独撤销 |
| 配对票据 | 单次、默认 120s 过期；二维码只含一次性 ticket + instanceId；宿主侧必须人工确认（可配 4 位码比对） |
| 作用域 | `viewer`（只读）/ `operator`（+prompt/cancel/审批/提问）/ `admin`（+新建会话/文件/终端/git）；默认 operator，可逐设备调整 |
| 审计 | 配对、升级、撤销、越权拒绝各记一条；保留最近 N 条供设置页查看 |
| 失败 | 未配对 → 401 `unpaired`；作用域不足 → 403 `scope-denied`；时钟偏移 → 401 `clock-skew`；一律带可执行提示 |

实现约束：
- 作用域检查在 **BFF 每个端点入口**执行，Host 仍做自己的授权（与 Web 客户端"UI 答案不替代 Host 授权"一致）。
- 不允许把设备凭据写进 URL / 日志 / 崩溃报告；日志只留 `deviceId` 前 8 位。
- 默认关闭"免确认配对"；如提供，必须要求局域网 + 限时 + 显式开关。

### 3.4 形态取舍（为什么原生）

| 维度 | 原生 App | PWA | WebView 壳 |
|---|---|---|---|
| 后台常驻 / 通知 | 前台服务 + 系统通知，可控 | 受浏览器限制，无可靠后台 | 同原生，但 Web 层拿不到全部能力 |
| 相机扫码 / 文件 / 分享 | 系统 API 完整 | 受限 | 需原生桥接 |
| 长会话性能 | 虚拟列表 + 原生渲染 | 受 DOM/内存限制 | 同 Web |
| UI 与桌面一致性成本 | 高（需重建组件） | 低（同一套代码） | 低 |
| 协议维护 | 需契约层 | 复用官方客户端 | 复用官方客户端 |
| 结论 | **选定**：体验与可靠性优先 | 作为不装 App 的降级入口保留 | 不作为主形态 |

原生的主要代价是 UI 重建；用 5.1 的令牌同源、5.8 的检查表与截图基线把漂移压到可接受范围。

### 3.5 传输与安全

保留现有 v2 信封（已有跨端测试向量，不要重写）：

- 请求：`X-Dsh-Device-Credential` + 签名头（方法、路径、query、体字节、时间戳、nonce），AES-256-GCM 加密体。
- 响应：同密钥解密；401/403/503 明文保留，便于配对阶段排错。
- 时间戳窗口 ±120s，nonce 去重窗口 ≥ 5 分钟；拒绝重放。
- TLS 建议开启但不强依赖：用户可能经 frp / cloudflared / tailscale 进入，应用层加密保证隧道服务商看不到明文。
- 明文 HTTP 下 UI 必须常驻提示"连接未加密"，与官方设置页的 HTTP 警示一致。

---

### 3.6 可达性（手机怎么找到 Host）

DeepSeek Harness 官方拒绝通配绑定（`0.0.0.0` 启动即失败），所以"手机连电脑"必须有一条额外的网络路径。现有插件已经覆盖，方案只需要明确支持矩阵，不重复造：

| 路径 | 现状 | 方案定位 |
|---|---|---|
| 局域网直连 | 插件 sidecar 监听 `0.0.0.0:<lanPort>`（实测 44707），App 走 HTTP | **P0 默认**；扫码优先下发 LAN 地址 |
| 局域网发现 | v2 网关发布 `_dsh-v2._tcp`（mDNS），App 用 NSD 列表预填地址 | **P0 已实现**；只发现不配对，票据仍走扫码/粘贴 |
| tailscale / tailnet | 二改新增，直连 IP 或 `tailscale serve` 固定域名 | **P1**；跨网首选，不依赖第三方中转 |
| cloudflared / frp | 插件内置 | **P1**；域名固定场景，UI 需提示明文/加密状态 |
| 自建 relay（MQTT/WS） | 插件有 MQTT 线路；App 未实现 | **P2**；若做，优先 WebSocket，不引 MQTT 到 App |

约束：
- App 只实现 HTTP(S) 一条传输；任何新线路必须在 Host 侧终结为 HTTP(S)，App 不感知隧道类型。
- 所有路径都要能回答"我现在走的是哪条、是否加密、出口在哪"；连接页显示线路名与延迟，不用术语堆砌。
- `/health` 作为探活；连续失败时给"换线路"入口，而不是只报超时。

## 4. 协议设计

### 4.1 版本与能力协商

```
GET /api/mobile/v1/capabilities
→ {
  "proto": 2,
  "host": { "version": "0.2.3-alpha.4", "instanceId": "...", "name": "书房主机" },
  "bff":  { "version": "2.0.0", "contract": "2026-12-12" },
  "features": ["sessions","prompt","approvals","questions","tools","attachments",
               "queue","search","workspaces","terminal","files"],
  "limits": { "messagePage": 50, "attachmentBytes": 26214400, "eventBatch": 200 }
}
```

规则：
- App 启动、每次重连、每次切前后台都读一次；`features` 取交集决定 UI 显隐，**不按版本号猜能力**。
- `contract` 是契约日期，App 声明 `minContract`；低于下限时进入"只读 + 升级提示"页，而不是白屏或半残。
- 未知字段一律忽略；未知事件类型折叠为 `unknown` 节点并保留原始 `type` 供诊断（不丢事件）。

### 4.2 端点面（v2 正式面，目标 ≤ 30）

| 分组 | 端点 | 说明 |
|---|---|---|
| 元信息 | `GET /capabilities`、`GET /health` | 健康检查用于隧道探活 |
| 配对 | `POST /pair/claim`、`GET /pair/status`、`POST /pair/cancel` | 与官方配对语义对齐：单次票据、宿主确认、可取消 |
| 设备 | `GET /devices`、`PATCH /devices/{id}`、`DELETE /devices/{id}` | 列名/改作用域/撤销；仅 owner 在 Host 设置页或已配对 admin 可操作 |
| 会话 | `GET /sessions`、`POST /sessions`、`GET /sessions/{id}`、`PATCH /sessions/{id}` | 列表分页、归档筛选；重命名/归档 |
| 消息 | `GET /sessions/{id}/messages?before=&limit=` | 历史分页，返回 `hasMore`、`oldestSeq`、`lastSeq` |
| 流 | `GET /sessions/{id}/stream?after=` | SSE；首个事件是 `baseline`，其后增量；支持 `Last-Event-ID` |
| 输入 | `POST /sessions/{id}/prompt`、`POST /sessions/{id}/cancel`、`POST /sessions/{id}/queue` | `clientMessageId` 幂等；返回值区分 accepted/queued/rejected |
| 交互 | `POST /approvals/{id}`、`POST /questions/{id}` | 显式结果：`accepted` / `expired` / `denied` |
| 附件 | `POST /attachments`、`GET /attachments/{id}` | 分片上传 + 摘要；P1 |
| 工作区 | `GET /workspaces`、`GET /workspaces/{id}/sessions` | P1 |
| 模型 | `GET /models`、`PATCH /sessions/{id}/model` | P1 |

约束：
- 所有写操作带 `Idempotency-Key`；重复请求返回首次结果，不重复执行。
- 列表统一游标（`before`/`after` + `limit`），不提供 page number。
- 错误体统一 `{ code, message, retryable, details? }`，`code` 稳定可枚举，`message` 可本地化。

### 4.3 会话同步语义

与 DeepSeek Harness 的 journal 语义保持一致，App 不发明轮询：

1. `stream` 打开 → 服务端发 `baseline { lastSeq, running, pendingInteractions, status }`。
2. 之后按 `seq` 单调递增推送增量；同一 `seq` 只应用一次，`seq <= watermark` 直接丢弃。
3. App 发现 `seq` 不连续 → 发 `GET /messages?after=watermark` 补齐；若服务端返回 `resyncRequired` → 重拉 `baseline` + 尾部一页，整表替换（不做局部修补）。
4. 前后台：进入后台 30s 后关闭 SSE；回前台用 `after=watermark` 增量补齐，不重拉全量。
5. 网络切换：立即重连（不做退避），其余失败按 0.5s→1s→2s→…→30s 指数退避 + ±20% 抖动。
6. 心跳 15s；连续 2 次心跳丢失视为断线。
7. 流式合并：`assistant/chunk` 在客户端 16–33ms 合帧，避免每 token 一次重组；合帧不改变最终文本。

### 4.4 事件 → 移动端节点折叠表

| DeepSeek Harness 事件族 | 移动端节点 | 默认呈现 |
|---|---|---|
| `user/message` | `UserText` | 全文；长文折叠 6 行 + "展开" |
| `assistant/message` | `AssistantText` | Markdown；代码块横向滚动 |
| `assistant/message` 的推理段 / 实时增量 | `Reasoning` | 运行中显示一行摘要 + 计时，结束后默认折叠 |
| `tool/call` + `tool/result` | `ToolCard` | 一行业务摘要（命令/路径/查询/子代理标题），点开看参数与输出 |
| 终端输出 | `TerminalCard` | 等宽、限高、保留 ANSI 语义色、可复制 |
| 文件编辑 | `DiffCard` | 折叠统计 `+n −m`，点开逐 hunk |
| 搜索/网页/抓取 | `SourceCard` | 标题 + 域名/路径，点开摘要 |
| 子代理 | `SubagentCard` | 名称 + 状态 + 可进入子会话 |
| `plan` / `todo` / `goal` | `PlanCard` / `TodoCard` / `GoalCard` | 顶部吸底或会话内卡片，状态可回写 |
| 交付物 | `DeliverableCard` | 文件名 + 类型 + 打开/下载 |
| `approval/requested` | `ApprovalCard` | 置顶、不可滚动丢失；展示完整命令/路径 |
| `question/requested` | `QuestionCard` | 选项 + 自由输入；未答前常驻 |
| `turn/start` / `turn/end` | `TurnStatus` | 运行中/完成/失败/中断 |
| 未知 | `UnknownCard` | 保留 `type`，默认折叠 |

原则：**信息不丢，只是分层**。折叠是为了首屏可读，不是为了省事；任何被折叠的内容都必须在一次点击内可见（对应 DeepSeek Harness 规范第 3 节"截断内容必须可完整获取"）。

---

## 5. UI/UX 规范（把 DeepSeek Harness 规则落到 Compose）

### 5.1 设计令牌映射

DeepSeek Harness 用 CSS 变量；App 用 `core:design` 中的 `DshTheme`，两者同名同值，禁止在组件里写死颜色/圆角。

| DeepSeek Harness | 值 | Compose |
|---|---|---|
| `--dsw-radius-xs` | 4px | `4.dp`（keycap、行内代码） |
| `--dsw-radius-sm` | 8px | `8.dp`（小按钮、紧凑菜单项） |
| `--dsw-radius-md` | 12px | `12.dp`（标准按钮/输入框/导航行） |
| `--dsw-radius-lg` | 16px | `16.dp`（大按钮、多行单元格、代码卡） |
| `--dsw-radius-xl` | 20px | `20.dp`（设置卡、消息气泡） |
| `--dsw-radius-panel` | 28px | `28.dp`（输入区、主面板、对话框） |
| `--dsw-alias-*` | 语义色 | `DshColors`：`labelPrimary/Secondary/Tertiary`、`bgBase/Elevated`、`borderSubtle/Strong`、`accent`、`danger`、`success`、`warning` |
| 字号档位 | 13px 行详情 / 15–16 正文 / 20 标题 | `13.sp / 15.sp / 20.sp`，字重 ≤ 500 |
| 动效 | 160ms `cubic-bezier(0.4,0,0.2,1)` | `DshMotion.standard`；`reduceMotion` 时改为 0ms |

约束：
- 不用 Material You 动态取色：会破坏与桌面端的一致性。M3 只作为组件骨架，颜色全部走 `DshColors`。
- 圆角按"角色 → 档位"选，不按宽度或文案长度选（`docs/ui-radius.md`）。
- 深色不是简单反色：对照 `ui-theme` 的 alias 语义逐项实现，不得用 `Color.White.copy(alpha=…)` 拼。

### 5.2 布局与断点

| 宽度档 | 场景 | 布局 |
|---|---|---|
| < 600dp | 手机（验收基准 390dp） | 单列；会话列表与会话为两个页面；底部输入区固定；工具卡单列 |
| 600–839dp | 大屏手机 / 折叠展开 / 小平板 | 列表可做侧栏（列表 320dp + 内容），或保持单列但放宽内容宽度 |
| ≥ 840dp | 平板 | 双栏常驻：会话列表 + 对话 + 可选的 Session 面板 |

规则：
- **390dp 是首要验收宽度**：无意外重叠、无裁切、无页面级横向滚动、主操作可达。
- 正文最大宽度 720dp，居中；表格、代码块、diff 允许横向滚动，但外层不横滚。
- 所有主操作在单手拇指区（屏幕下半部）；顶部只放导航与标题。
- 列表项高度不固定，`fontScale` 放大后必须自然换行，不裁切。

### 5.3 触控与反馈

- 最小触控目标 48×48dp，视觉可小（图标 20dp）但热区必须够。
- **不存在 hover**：所有"悬停才出现"的操作在手机上必须常驻或通过长按/更多菜单可达。
- 按压态用 `indication = ripple` + 100ms 高亮；选中/展开/禁用态与按压态分开定义。
- 长按 = 上下文菜单（复制、引用、重试、删除），带触觉反馈；长按不替代主操作。
- 不做 iOS 式 tooltip；补充说明用可点击的 `(i)` 或说明行，不靠悬浮。
- 列表刷新用下拉 + 顶部新消息提示，不用反复 toast。

### 5.4 键盘与输入

- **不自动聚焦输入框**；只有用户点击才拉起键盘（DeepSeek Harness 规范第 8 条）。
- 输入框字号 ≥ 16sp，避免系统聚焦缩放；`imeOptions` 按场景设置，回车 = 发送（可在设置改为换行）。
- 使用 `WindowInsets.ime` 与 `imePadding()`；输入区随键盘上移，消息列表保持底部锚定；键盘收起后回到原位置。
- 发送后：若草稿被清空且焦点在输入框 → 焦点移到输入区容器，收起键盘但保留位置（对齐 DeepSeek Harness Web 的移动端行为）。
- 草稿按会话持久化到本地；切会话/杀进程后恢复。
- 附件选择、拍照、粘贴图片走系统 Photo Picker / `ACTION_OPEN_DOCUMENT`，不申请全盘存储权限。

### 5.5 安全区与系统栏

- `enableEdgeToEdge()` + `WindowInsets.systemBars` / `displayCutout`；列表与输入区分别处理，不用统一 padding 糊过去。
- 输入区底部 = `max(navigationBars, ime)`；手势导航条下留 8dp 呼吸。
- 横屏、折叠态重新计算 insets，不缓存首次值。

### 5.6 内容渲染

- Markdown：标题降一级（H1→20sp），列表缩进 20dp，引用左侧 2dp 竖线；禁止渲染原始 HTML。
- 代码块：等宽 13sp、圆角 12dp、横向滚动、右上角复制；超过 200 行默认折叠。
- 表格：外层横向滚动，首列可吸顶（P2）。
- 图片：最大宽度 = 内容宽，长图默认折叠为 240dp 高 + "查看原图"。
- 错误/失败：**永不折叠**，红色语义色 + 可展开详情 + 重试。
- 审批卡：完整显示命令/路径/影响范围；危险操作（删除、写入、执行）用危险色描边，二次确认。

### 5.7 文案、语言、无障碍

- 术语与 DeepSeek Harness 字典一致（Session=会话、Workspace=工作区、Approval=审批、Turn=回合），不另造词。
- 首期 zh/en；文案进 `strings.xml` + 复数/占位符规范，禁止拼接句子。P2 补齐 DeepSeek Harness 的 8 语言（de/en/es/fr/ja/pt/ru/zh）。
- 所有图标有 `contentDescription`；纯装饰图标显式 `null`。
- 支持 `fontScale` 200%：用 `sp`、禁固定高度、关键行可换行。
- 支持 TalkBack 顺序：标题 → 内容 → 操作；审批/提问卡的选项可聚焦。
- 支持 RTL（`supportsRtl` 已开，需逐屏检查镜像）。

### 5.8 与 DeepSeek Harness 规范逐条对照（验收检查表）

| DeepSeek Harness 规则 | 出处 | App 落地 | 验证 |
|---|---|---|---|
| 390 CSS px 为首要验收最小宽度 | responsive-ui §1 | 390dp 基准；同时测 320/360/412 | Compose 预览 + 截图基线 |
| 先调空间/换行，再截断/图标化/更多菜单 | §2 | 工具卡摘要行优先换行，不缩字号 | 设计评审 |
| 不得用全局裁切、整体缩字号、缩热区掩盖冲突 | §2 | Lint 规则禁 `fontSize` 全局覆盖；热区检查 | 自定义 Lint |
| 截断内容必须可在二级页/菜单完整获取 | §3 | 所有折叠卡可展开；长文本可全屏查看 | UI 测试断言可展开 |
| 重要且无处可看的信息不得截断 | §3 | 错误、审批命令、路径完整显示 | 用例 |
| 页面标题优先完整，操作区可换行 | §4 | 会话标题两行 + 操作进更多菜单 | 截图 |
| 图标化需"含义清楚 + 有提示" | §5 | 仅高频图标（发送、停止、更多）；其余带文字 | 评审 |
| 无 hover 时操作仍可见/可达 | §6 | 所有 hover-only 交互改为常驻或长按 | 交互走查 |
| 手机不自动弹键盘 | §8 | 输入框不 `requestFocus` | UI 测试 |
| 输入框 16sp 下限 | §9 | 全部 `OutlinedTextField` ≥16sp | Lint |
| 焦点在宽度变化时保留 | §6.4 | 折叠/旋转不重建输入区，焦点转移规则明确 | 仪器测试 |
| 颜色只用语义令牌 | web-styling | `DshColors` 唯一来源 | 主题单测 + 截图 |
| 圆角按角色取档 | ui-radius | 6 档常量，组件禁止字面量 | Lint 禁 `RoundedCornerShape(\d+.dp)` |
| 字重 ≤500 | client-ui-ux | 标题用字号/色阶强调 | 主题单测 |
| 交互失败保留数据、就地重试 | client-ui-ux | 发送失败草稿不丢；列表失败保留旧数据 | 用例 |

---

## 6. 功能分期与验收

### 6.1 P0 稳定可用（约 2 周）

范围：
1. 契约冻结：`capabilities`、版本协商、错误码、幂等键、SSE 语义。
2. 连接可靠性：重连状态机、退避、心跳、网络切换、后台/前台、时钟偏移处理。
3. 配对体验：扫码 → 宿主确认 → 命名设备 → 首连；失败分类（过期/被拒/网络/版本）。
4. 会话列表：分页、归档、搜索（本地）、下拉刷新、空态/骨架/错误态。
5. 对话：文本、推理折叠、工具/终端/diff 只读卡、运行状态、停止、发送失败重试。
6. 审批/提问：置顶、完整内容、作答、过期处理、通知跳转。
7. 设计系统：`DshTheme`（令牌/深色/字号/动效）、基础组件（卡片、列表行、输入区、Toast、空态）。
8. 设备管理：设置页列出已配对设备、改作用域、撤销。

验收：
- 390dp 下无横向溢出；200% 字体无裁切。
- 飞行模式 30s 后恢复，消息不丢不重（对比 seq 水位）。
- 连续 1 小时流式输出，P95 帧耗时 < 16ms，无 OOM。
- 配对失败 6 类错误均有可执行提示。
- 撤销设备后，下一次请求 401，App 回到配对页。

### 6.2 P1 对话完整性（约 3 周）

范围：新建会话/选工作区、模型选择、排队与 steer、附件（图片/文件）、工具卡完整（子代理进入、交付物打开）、计划/待办/目标、会话搜索（宿主 FTS）、消息操作（复制/引用/重试）、列表分组（今天/昨天/更早）。

验收：
- 一次包含 5 个工具调用 + 1 次审批 + 1 次提问的回合，手机上节点顺序与桌面端一致。
- 子代理可进入并返回，返回位置不丢。
- 20MB 图片上传成功且可预览；失败可重试。
- 排队消息在会话头部可见，可删除。

### 6.3 P2 完整伴侣（约 3 周）

范围：终端（只读 + 确认后输入）、文件浏览器（只读 + 下载）、Git/Forge 只读视图、扩展市场浏览、多设备切换、推送通知（自建 relay，可自托管）、平板/折叠双栏、8 语言、无障碍、离线缓存（最近 N 条 + 草稿）。

验收：
- 平板双栏在 840dp 以上稳定；折叠态切换不丢状态。
- 推送 5s 内到达（前台服务路径）；关闭推送无后台耗电回归（待机 1%/h 内）。
- TalkBack 可完成"打开会话→读消息→审批→发送"全流程。

---

## 7. 工程结构

```
/path/to/dsh-mobile
├── contract/                 # 契约单一来源
│   ├── openapi.yaml          # /api/mobile/v1
│   ├── events.schema.json    # SSE 事件联合类型
│   └── fixtures/             # 黄金样例（请求/响应/事件序列）
├── host-plugin/              # DeepSeek Harness 插件（移动网关）
│   ├── src/
│   │   ├── index.ts          # apply：注册路由、设置页、生命周期
│   │   ├── routes/           # 按端点分组，薄
│   │   ├── auth/             # 配对、设备凭据、作用域、审计
│   │   ├── project/          # 会话事件 → 移动节点投影
│   │   ├── compat/           # 唯一允许触碰 DeepSeek Harness 内部的地方 + 版本矩阵
│   │   └── config.ts         # 全部可调项（cordis.yml 可改）
│   └── test/                 # 契约测试 + 投影快照
├── android/
│   ├── app/                  # 组装、导航、DI
│   ├── core/model/           # 契约 DTO（生成）+ 领域模型
│   ├── core/net/             # OkHttp、E2EE、SSE、重试、时钟
│   ├── core/data/            # 仓库、Room 缓存、发件箱、草稿
│   ├── core/design/          # 令牌、主题、基础组件
│   ├── feature/sessions/
│   ├── feature/conversation/
│   ├── feature/interactions/
│   └── feature/settings/
├── tools/                    # 配对 CLI、设备管理、隧道探活
└── docs/                     # 本方案、契约说明、发布说明
```

依赖方向：`feature → core:*`，`core:data → core:net → core:model`，`core:design` 不依赖网络。禁止 `feature` 之间互相依赖，跨 feature 走导航与共享模型。

工程改造清单：
- 引入 Navigation Compose、Room、DataStore、Paging 3、Hilt（或 Koin）、Coil；加入 ktlint/detekt、Baseline Profile。
- 现有 `core-model` 的 DTO 改为契约生成（Kotlin 用 `kotlinx.serialization`，宿主侧用 TS 生成），手写 DTO 只保留领域模型。
- 删除自更新 / OTA 机制：插件与 App 各自按版本发布，宿主升级由用户显式完成（pre-stable 下自我替换代码不可控）。
- 宿主侧 `host-patches` / `host-compat` 收拢到 `compat/`，启动时做版本检查，不匹配 fail loud（对应 DeepSeek Harness "Misconfiguration fails loud"）。

---

## 8. 测试与质量门禁

| 层级 | 手段 | 门禁 |
|---|---|---|
| 契约 | OpenAPI schema 校验 + 双方黄金样例回放 | CI 必过；契约变更必须同时改 `contract/` 与两端 |
| 传输 | MockWebServer：超时、重试、弱网、乱序、重放、时钟偏移 | `core/net` 行覆盖 ≥ 80% |
| 投影 | 事件序列 → 节点快照（含未知事件、缺口、重复 seq） | 快照 diff 必审 |
| 领域 | 仓库/状态机单测（Turbine） | `core/data` ≥ 70% |
| UI | Compose UI 测试（语义树，非 class 名）+ 截图基线（Roborazzi/Paparazzi） | 关键屏 12 张基线；深浅色 × 390/412/840 |
| 仪器 | 真机/模拟器：扫码、配对、断网、切后台、旋转、字体放大 | 发布前 smoke |
| 性能 | Macrobenchmark：冷启动 < 1.5s；列表滑动 jank < 1%；内存峰值 < 200MB | 发布门槛 |
| 兼容 | Android 8/11/14/15；Pixel + 三星 + 小屏 360dp + 折叠 + 平板 | 矩阵抽测 |

补充：
- 与 DeepSeek Harness 侧 `test:gui` 的对应关系：App 的 UI 测试等价覆盖"组件行为"，但**不能**替代 DeepSeek Harness 仓库的门禁；宿主插件仍需 `pnpm run test` + 相关 e2e。
- 每次 Host 升级（DeepSeek Harness 版本变化）跑一次"兼容矩阵"：最低支持版本 + 最新 master，只跑契约与投影两层，30 分钟内出结果。
- 所有截图基线入库，评审时看 diff，不看描述。

---

## 9. 安全与隐私

| 面 | 措施 |
|---|---|
| 配对 | 单次票据 + 120s 过期 + 宿主确认 + 设备命名；二维码截图泄露也需宿主点确认 |
| 凭据 | 每设备独立密钥；Host 存摘要；Android Keystore 保护；撤销即失效 |
| 传输 | 应用层 E2EE v2（重放防护 + 签名）；TLS 建议；明文时 UI 警示 |
| 数据落盘 | 消息缓存加密（SQLCipher 或 Keystore 包裹的密钥）；日志脱敏；崩溃报告默认关闭 |
| 截图 | 审批/设置页可开 `FLAG_SECURE`；聊天默认允许截图 |
| 权限 | 最小作用域；危险操作（终端、写入、git push）默认关闭，需显式开启 |
| 供应链 | 依赖锁定 + 许可证审计；上游 MIT 保留声明；不使用来路不明的 OTA 分发 |

威胁模型要点：
- 假设用户隧道服务商不可信 → E2EE 必须默认开启。
- 假设设备可能丢失 → 撤销路径必须在 30 秒内完成，且撤销后不再接受任何请求。
- 不假设局域网可信 → 配对仍需宿主确认，不因"同网"自动信任。

---

## 10. 里程碑与工作量

| 阶段 | 周期 | 主要产出 | 依赖 |
|---|---|---|---|
| M0 契约与骨架 | 1 周 | `contract/` 冻结、生成链路、设计令牌、CI 骨架 | — |
| M1 P0 | 2 周 | 稳定可用的只读+对话 App | M0 |
| M2 P1 | 3 周 | 对话完整性与会话控制 | M1 真机反馈 |
| M3 P2 | 3 周 | 终端/文件/Git/多设备/平板/多语言 | M2 |
| M4 硬化 | 1 周 | 性能、稳定性、发布 | M3 |

人力假设：1 名 Android + 1 名 Host/TS（可同一人兼职）。若只有 1 人，按 M0→M1→M2 线性推进，M3 视情况砍到"只读 Git + 文件下载"。

---

## 11. 风险与对策

| 风险 | 概率/影响 | 对策 |
|---|---|---|
| 基线与部署不明确（二改未装、上游在跑且自动更新失败） | 高/高 | M0 第一步：卸载/停用上游自动更新，把二改装进 web profile 并冒烟 |
| DeepSeek Harness pre-stable，内部 API 漂移 | 高/高 | BFF 隔离；`compat/` 单点适配；版本矩阵 + 启动 fail loud；契约测试 |
| 220+ 条路由维护失控 | 高/中 | 收窄到 30 条正式面；其余标记 experimental 并停止扩展；半年内删除无 App 调用的路由 |
| 分发链路未定（未发 npm、APK 手工拷） | 中/高 | 建 CI 产物仓库 + 版本号规则；插件用本地依赖或私有 registry；禁止 OTA 自更新 |
| App 只支持 HTTP(S)，MQTT/TCP 线路不可用 | 中/中 | 所有线路在 Host 侧终结为 HTTP(S)；P2 再做 WS relay |
| 原生 UI 与桌面端视觉漂移 | 中/中 | 令牌单一来源；截图基线；设计评审清单（5.8） |
| 后台保活被厂商杀 | 高/中 | 前台服务 + WorkManager + 明确"需保持前台服务"的产品说明；不承诺静默推送 |
| 隧道方案碎片化 | 中/中 | 明确支持矩阵（LAN / tailscale / cloudflared / frp）；`/health` 探活；失败给出具体诊断 |
| 配对被钓鱼 | 低/高 | 宿主确认 + 设备名 + 4 位码比对 + 来源 IP 展示；不提供"一键免确认"默认项 |
| 上游许可证/署名遗漏 | 低/中 | 保留 MIT 声明与 NOTICE；二改说明入 README 与关于页 |
| 测试设备不足 | 中/中 | 先覆盖 Pixel 模拟器矩阵 + 1 台真机；折叠/平板用模拟器 |

### 与上游协议的关系

- 现有 App 使用 `dsh-mobile-plugin` 的 v1/v2 协议，上游 AI-HUB 也用它。v2 正式面若改动路径，需提供 `v1 → v2` 迁移期：BFF 同时挂两组路由，v1 只修安全缺陷，不再加功能；一个发布周期后下线。
- 不承诺与 AI-HUB 客户端互通；但保留其配对格式的读取能力（避免已配对用户被强制重配）。

---

## 12. 已确认决策（2026-12-12）

| # | 决策 | 结论 |
|---|---|---|
| 1 | 端点收窄 | **确认**：220+ 条路由收敛为约 30 条 v2 正式面，其余冻结、停止扩展 |
| 2 | 新设备默认作用域 | **operator**：可读、可聊、可审批；终端/写入/推送默认关闭，需逐设备开启 |
| 3 | 推送 | **P2 做自建 relay**：不以第三方推送为前提，relay 可自托管 |
| 4 | iOS / KMP | **不做**：不抽 KMP，不为 iOS 预留共享层；有需要时另立项目 |
| 5 | 宿主插件归属 | **前者**：在本目录新建 `host-plugin/`，复用现有 `lib/shared`（E2EE、设备头）与 `lib/relay`（配对、LAN、隧道），旧分支保留作参考 |

---

## 附录 A：本方案引用的 DeepSeek Harness 文档

| 主题 | 路径（相对 `/path/to/deepseek-harness`） |
|---|---|
| 仓库规则与命令 | `AGENTS.md`、`docs/development.md` |
| 架构与扩展点 | `docs/architecture.md`、`docs/subsystems/web-client.md` |
| 会话/对话语义 | `docs/subsystems/conversation.md`、`docs/session-format-status.md` |
| HTTP 载体与信任围栏 | `docs/subsystems/web-server.md`、`docs/user/guide/public-deployments.md` |
| 远程调用与权限 | `docs/api-gateway.md`、`packages/api/remote-access/README.md` |
| 配对/QR 登录 | `packages/client/remote-connection/README.md` |
| 移动端设计规则 | `.agents/skills/dsh-responsive-ui/SKILL.md` |
| UI 评审与令牌 | `.agents/skills/dsh-client-ui-ux/SKILL.md`、`docs/ui-radius.md`、`docs/web-styling.md` |
| 客户端分层红线 | `packages/client/AGENTS.md` |
| API 防御性规则 | `docs/defensive-patterns/remote-and-api.md` |
| 移动测试范式 | `apps/web/tests/composer-focus.e2e.ts`、`apps/web/tests/schedule-phone.e2e.ts` |
| 现有移动契约（插件侧） | `/path/to/dsh-outer-link/docs/mobile-api-contract.md` |

## 附录 B：现有工程关键事实

| 项 | 值 |
|---|---|
| 上游 | `WNLUO/dsh-mobile-plugin`（MIT），二改分支 `dsh-outer-link` 0.5.177 |
| 协议 | `/api/mobile/v1`，`X-Dsh-Proto: 2`，设备凭据 + 请求签名 |
| 加密 | AES-256-GCM、HKDF-SHA256、HMAC-SHA256；与宿主有逐字节等价向量测试 |
| 宿主路由 | 220+ 条（`mobile-api.js` 223 + 配对 4）；App 实际使用 6 条业务 + 4 条配对 |
| App 规模 | 40 个 `.kt` 文件 / 5,936 行；模块 `app`、`core-model`、`core-net` |
| 凭据存储 | `EncryptedSharedPreferences` + Android Keystore，多电脑簿 |
| 配对权限 | 全权（可改网络、装插件、读写工作区），仅支持整设备撤销 |
| CI | `.github/workflows/android.yml`：单测 + debug APK + tag 触发签名 release |
| 构建 | Gradle 8.11.1 + AGP 8.7.3；release 签名走 `keystore.properties` |
| 已有产物 | `app-debug.apk` 37MB / `app-release.apk` 31MB（`/mnt/d/Trae data/dsh-android/...`，release 早于最后一次源码提交） |
| 可复用代码 | `lib/shared/`（E2EE、设备头）、`lib/relay/`（配对、LAN、隧道）、`packages/remote-engine/`（3.4k 行协议封装） |

## 附录 C：P0 可执行 backlog

> 估算按 1 名 Android + 1 名 Host/TS；单人则翻倍。每项完成的定义：代码 + 测试 + 文档（契约或 README）三者齐。
>
> 进展（2026-12-12）：`contract/` 与 `host-plugin/` 已完成配对、设备凭据、作用域与撤销、会话列表、消息分页、SSE（baseline + 文本增量 + 落定消息 + 回合边界 + 心跳）、prompt（auto/queue/steer）、cancel、审批/提问卡片，以及消息页的工具节点并集（历史上按 callId 合并，实时发 `tool/call`/`tool/result`），28 个单测全过；WSL 开发实例跑通（独立 profile `mobile-dev`，端口 3090，`tools/dev.sh` 管理，`link:` 挂载支持改码即重启生效）；`tools/pair.mjs` 可签发、配对、列会话、读消息、发输入、中断、解 SSE 帧。上游插件自动更新已关闭。prompt 的接受路径已由单测覆盖；真实会话的接受路径留待 App 首次联调（不在用户现有会话里写入测试消息）。
>
> App 进展（2026-12-12）：`android/` 四模块（`app`、`core:model`、`core:net`、`core:design`）可构建 debug APK；E2EE 与宿主向量逐字节一致，真实宿主集成测试通过（配对→会话→消息→SSE→设备→撤销）；已实现配对页（粘贴/深链）、会话列表、对话页（Markdown、推理、上下文、工具卡、审批卡、提问卡、发送/停止）、设备设置（列表/撤销/作用域调整，作用域调整需 admin 设备）、Keystore 加密凭据，前台服务/常驻通知（点通知回到会话），以及审批/提问后台高优先级通知（点开直达待办、回前台清除）；`assembleDebug` 与 `lintDebug` 通过（0 error），宿主 40 个单测、Design 5 个 Markdown 单测全过，App 设备端 3 个 instrumented test（QR 解码 + NSD 发现/URL）全过。已在 Android 16 模拟器上跑通真实 UI：配对→会话列表→历史/上下文折叠→工具卡→设置→前台服务通知点回→停宿主再启动后自动重连且提示为“网络中断，请确认宿主仍在运行”；把 `mobile-dev` 默认模型指到本地 magpie（`opencode-go/deepseek-v4.1-flash`）后，完成完整提问闭环：新建会话→手机发送→实时提问卡→退后台收到高优先级通知→点通知回会话→选 Blue→提交→agent 继续并落定回复。Markdown 覆盖标题、粗斜体、行内/围栏代码、列表与任务列表、引用、分隔线、管道表格、可点击链接与 HTML 实体；模拟器实测长文、表格、bash 代码块、任务列表与链接跳转 Chrome。扫码配对已接：CameraX 1.4.1 取景 + ML Kit 17.3.0（随 APK 打包）解码，只接受 `dshpair://`，相机权限被拒可回退粘贴；设备端 instrumented test 用 ZXing 生成二维码并断言 ML Kit 解出的 `rawValue`，模拟器实测扫码页取景/权限/关闭返回，因模拟器 `hw.camera.back=emulated` 无法呈现可拍场景（黑屏），未做摄像头对准二维码的实拍验证。前台收到 `dshpair://` 深链也会走配对（修了原先只在 `onCreate` 读一次的问题）。局域网发现也已接：宿主在绑定的非回环地址上发布 `_dsh-v2._tcp`（PTR/SRV/TXT/A，TXT 带 `proto=2`，不广播任何凭据），App 用 `NsdManager` 浏览、过滤 `proto=2` 后填入 base URL，仍需扫码/粘贴票据才能配对；宿主侧 mDNS 真实查询返回 PTR/SRV/TXT/A 已验证，App 侧设备端 NSD 自注册/发现测试通过（模拟器需先连上 `AndroidWifi`）。WSL 宿主与 Windows 模拟器之间多播不互通，跨机 mDNS 未在模拟器上端到端实测；`tools/dev.sh` 新增 `DSH_DEV_HOST=<LAN IP>` 用于绑定局域网地址。发现并修复：注入上下文被误当用户消息（新增 `kind:"context"` 节点与实时 `context` 帧）、技能/提问卡标题取到 JSON/XML 包装（改取技能名/首个问题）、断流提示暴露 OkHttp 原文、`turn/end` 的 reason 是对象导致契约枚举失配（宿主规范化并补 `error`，App 显示“回合失败”），并补上 `POST /sessions`（admin）与 `tools/pair.mjs new-session`，App 侧在 admin 设备上显示「+」并已实测新建→直接打开空白会话，operator 刷新后入口隐藏。默认 loopback 开发实例仍需 `adb reverse tcp:3090` 并用 `127.0.0.1` 配对（DeepSeek Harness Web 拒绝 `10.0.2.2` Host）；宿主用 `DSH_DEV_HOST=<LAN IP>` 绑定局域网地址后，模拟器可直连该地址配对（已实测 192.168.0.101:3090）；附件/图片消息未接；局域网零接触配对（宿主确认）未做。

### M0 契约与骨架（约 1 周）

| ID | 任务 | 估算 | 验收 |
|---|---|---|---|
| M0-1 | 停用上游自动更新；把新 `host-plugin/` 以本地依赖挂进 web profile，`/health` 可访问 | 1d | 冷启动后 App 能拉到 capabilities |
| M0-2 | `contract/openapi.yaml` + `events.schema.json` + 黄金样例 | 2d | 两端 CI 校验通过；样例覆盖 8 类事件 |
| M0-3 | Kotlin/TS 代码生成链路 | 1d | 生成 DTO 可编译；手写 DTO 删除 |
| M0-4 | `core:design` 令牌 + 主题 + 6 个基础组件 | 1d | 深浅色截图基线通过 |
| M0-5 | CI：单测、lint、APK、契约校验 | 1d | 主分支绿灯；产物可下载 |

### P0 宿主侧（约 5 天）

| ID | 任务 | 估算 | 验收 |
|---|---|---|---|
| B-1 | `capabilities` + 版本协商 + 统一错误码 | 1d | 旧 App 得到只读降级页而非崩溃 |
| B-2 | 设备作用域（viewer/operator/admin）+ 撤销 + 审计 | 1.5d | 作用域与撤销已完成（下一请求即拒绝）；审计日志待补 |
| B-3 | 会话列表/详情/消息分页 | 1d | 已实现；大列表性能待压测 |
| B-4 | `stream`：baseline + 增量 + 缺口 + resync | 1d | baseline/增量/心跳已实现；缺口与 resync 待真机断网验证 |
| B-5 | prompt/cancel 幂等 + 审批/提问作答 | 0.5d | 重发同一 `clientMessageId` 只执行一次 |

### P0 App 侧（约 7 天）

| ID | 任务 | 估算 | 验收 |
|---|---|---|---|
| A-1 | 连接状态机（重试/退避/网络切换/后台） | 1d | 飞行模式往返 10 次状态正确 |
| A-2 | 配对流程（扫码 / LAN / 手输地址） | 1d | 6 类失败均有可执行提示 |
| A-3 | 会话列表（分页/归档/骨架/空态/错误） | 1d | 390dp 无溢出；失败保留旧数据 |
| A-4 | 对话页（虚拟列表/合帧/吸底/新消息提示） | 1.5d | 1 万条消息滚动 60fps |
| A-5 | 卡片：文本/推理/工具/终端/diff/状态 | 1.5d | 节点顺序与桌面端一致 |
| A-6 | 审批/提问 + 通知跳转 + 前台服务 | 1d | 冷启动从通知直达会话 |
| A-7 | 设置：设备管理、作用域、撤销、关于 | 0.5d | 撤销后 App 回配对页 |
| A-8 | 测试：契约回放、截图、弱网 | 0.5d | 门禁全绿 |

### 完成定义（整份方案）

- 390dp 与 200% 字体下，P0 全部页面无裁切、无横滚、主操作可达。
- 断网/切后台/换网络 3 类场景各连续 20 次，消息不丢不重。
- 设备撤销、作用域拒绝、时钟偏移、版本过旧 4 类异常均有一句人话提示 + 下一步动作。
- 接口契约与 DeepSeek Harness 版本的兼容矩阵有记录，最近两个 DeepSeek Harness 版本可连。
