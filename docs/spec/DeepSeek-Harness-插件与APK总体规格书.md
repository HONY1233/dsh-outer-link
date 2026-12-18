# DeepSeek Harness 插件与 APK 总体规格书

> **状态**：**v2.0 迁移目标基线 · M0 合并版；M1 完成并 G1 通过，M2–M6 推进中（2026-12-18：原 v2 已统一并入 v1，旧 v1 回退入口已剔除；统一 v1 能力位冻结为 28 项已发布名称词表；能力/激活门禁与信任栅栏已接入统一 v1 HTTP 路由）**。按用户决定“转向上游，引入，立项”，废止原独立插件目标路线，引入《[`DeepSeek-Harness-规格增补条文.md`](DeepSeek-Harness-规格增补条文.md)》（修订版）并立项 **[P-04 上游架构迁移](../plan/DeepSeek-Harness-上游架构迁移立项书.md)**。本版把现行 0.5.6 实现说明、增补条文与已锁定的上游代码基线/官方参考源码合并为唯一迁移目标；**上游完整规格底稿未取得**，条文未覆盖处不得自行编造，按本版“待 M0-04 项”与 M1–M6 门禁追踪。
> **定位**：项目唯一总纲。专项方案与本文冲突时以本文为准，并回写专项文档或降为历史对照。
> **当前实现基线**：`0.5.6 (12)`（迁移起点/回退实现），协议 v1（`/api/mobile/v1`），宿主插件 `host-plugin/`（`dsh-mobile-gateway`）。
> **目标基线**：上游插件 fork（`https://github.com/WNLUO/dsh-mobile-plugin`，`dsh-mobile-plugin@0.5.183` / `403f1717`，MIT）+ `lib/mobile-v1/` + 统一 v1 端点族（原 v1/v2 已统一，旧 v1 回退已剔除）+ 官方 `/api/` + 本地 Host edition + 发布列车；详见本版 §4–§15 与落地计划书。
> **拍板记录**：① ~~保留独立 `host-plugin`，不迁移薄 fork~~ **已废止（2026-12-16）**；② 桌面配对/设备管理面板保留至迁移切换（去留按 ADR-004）；③ 本文为唯一总纲；④ 原 0.6 轨道并入 `0.5.x`；⑤ **转向上游架构，引入增补条文，P-04 立项**；⑥ **M0 合并版按增补条文 + 可用上游基线冻结目标；缺失上游底稿项登记为 M0-04 待核，不以旧实现替代**。
> **关联**：[`README.md`](../../README.md)、[`DeepSeek-Harness-规格增补条文.md`](DeepSeek-Harness-规格增补条文.md)、[`DeepSeek-Harness-上游架构迁移立项书.md`](../plan/DeepSeek-Harness-上游架构迁移立项书.md)、[`DeepSeek-Harness-上游架构迁移落地计划书.md`](../plan/DeepSeek-Harness-上游架构迁移落地计划书.md)、[`docs/migration/m0-05-contract-baseline-design.md`](../migration/m0-05-contract-baseline-design.md)、[`docs/migration/p04-traceability-matrix.md`](../migration/p04-traceability-matrix.md)、[`contract/PROTOCOL.md`](../../contract/PROTOCOL.md)

---

## 1. 产品形态与边界

1. **客户端**：Android APK `dev.dsh.mobile`；**Flutter 是唯一用户前端**（launcher、`dshpair://` 深链、通知均直达 `FlutterMainActivity`）；Kotlin 负责认证/凭据、传输、本地引擎宿主、前台服务、扫码、通知与平台能力。原生 Compose 前端冻结，仅保留旧通知转发壳。
2. **宿主**：目标形态为**上游插件 fork + `lib/mobile-v1/` + 官方 `/api/` 共存**。现行独立插件 `host-plugin/`（`dsh-mobile-gateway`）保留为 0.5.6 回退实现至 M6 切换完成。
3. **协议**：统一 v1 为唯一协议命名（`/api/mobile/v1`）；目标为唯一 `/api/mobile/v1/*` 端点族与单一 v1 能力输出（`features` 冻结为现行契约已发布的 28 项封闭词表，机读 `contract/v1/features.json`：默认 23 项 + RTC 动态 `p2p` + `sessionRepair→stream` + `queue`/`push`/`pluginGroups` 分阶段），并接入官方 `/api/` 统一 RPC、`/api/events.mux` + `/api/events.host` 双下行（增补 §5/§9）。旧 v1 并行入口、回退路由与“不提供 v1、上游不在范围”口径均已废止。
4. **非目标**：iOS 客户端、WebView 套壳、系统 PiP、绕过官方权限栅栏、替用户登录第三方 provider、把 provider 客户端/凭据打进 APK 或闭包、未经用户确认的对外发布；不复制 lobehub/open-webui，不引入专有运行时依赖。
5. **许可证**：客户端（`android/`、`flutter_ui/`）AGPL-3.0-only；上游插件 fork 保留 MIT 与版权声明；新增网关/契约目录按 `LICENSING.md` 维护；第三方声明随交付物更新。

---

## 2. 目标总体架构

```text
Flutter UI (flutter_ui/) ── MethodChannel/EventChannel（仅展示字段） ──┐
                                                                     ▼
Kotlin (android/)                                              SessionRepository / Bridge
  ├─ core:model    v1/官方 DTO、ConnectionSummary 20 字段
  ├─ core:net      官方认证/Cookie/证书固定、E2EE 可选载荷层、v1 传输
  ├─ core:tailnet  内嵌 tsnet（可选外出线路）
  └─ app           Flutter 宿主、Keystore、扫码、通知、前台服务、本地 Host 引擎（:bg）
                         │ HTTPS/WS/SSE（LAN / P2P / tsnet / Cloudflare / ZeroNews / 节点小宝）
                         ▼
上游插件 fork（根结构；lib/mobile-v1/）
  ├─ v1 移动 API（统一 v1 能力清单，名称待补录）+ 官方 /api/ 代理与 BFF 受控投影
  ├─ v1 网关（lib/mobile-v1/，统一 v1 能力清单与环境门禁、adopt/蓝绿、双下行）
  ├─ 官方 ctx.* 能力 seam / ingress / 自举 / 发布闭包
  └─ 本地 Host edition 接缝 + Android Provider（M4）
```

**架构纪律**：

- 目标代码基线锁定 `dsh-mobile-plugin@0.5.183` / `403f17170644f832137e9b0fa165e7f48d24a8db`（MIT）；旧 `feat/mobile-v1` 与本地官方宿主参考只作线索，不冒充规格或目标代码。
- 迁移期间默认发布路径保持单一可用口径（0.5.6 回退或已验收阶段产物）；混合双认证/双写不得暴露为默认路径。
- G1–G10 原子组同一次并入操作；统一 v1 为唯一移动端点族，旧 v1 回退入口已剔除，不挂载、不并行暴露。
- 不新增能力位、不新增 `capabilities` 字段、不新开订阅/下行 socket、不新注册同义官方 method（增补 §5.4/§7/§8）。

---

## 3. 宿主插件（v1/上游基线与迁移来源）

### 3.1 上游 fork 与包结构（目标）

- 根结构按 ADR-001：`host.js`、`lib/`、`config/`、`locale/`、`scripts/`、`test/`、`docs/`、`packages/`、`React/`、`cordis.patch.yml`、`cordis.mobile-host.yml`、`package.json` 等；新增 `lib/mobile-v1/**` 与其测试。
- 目标包身份与发布名按 ADR-001 记录为上游 fork 身份；旧 `host-plugin/` 的 `dsh-mobile-gateway` 标识仅保留至迁移切换前；两者不得同时安装造成冲突。
- 上游 MIT 许可证与版权声明保留；新增客户端/网关代码按目录许可证执行；第三方清单更新。
- 旧 `feat/mobile-v1` 模块（auth/pairing/store/sessions/workspaces/terminals/rtc/cloudflare/discovery/ingress/panel/vendor e2ee 等）逐模块差异评估后移植；不得整树照搬。

### 3.2 现行 0.5.6 宿主说明（迁移起点/回退）

- 独立 Node ESM Cordis 插件 `host-plugin/`（包/Cordis 模块名 `dsh-mobile-gateway`，显示名“DeepSeek Harness 移动网关”）；配置含 `basePath`、`instanceId`、`features`、`limits`、`discovery`、`rtc`、`ingress`、`cloudflare`、`pluginContent`、`webUi`。
- 业务协议现行全部在 `/api/mobile/v1`；路由经 `ctx.effect()` 注册；能力按 `features` 协商（统一 v1 冻结 28 项封闭词表，机读 `contract/v1/features.json`；默认 23 项、RTC 开启时动态追加 `p2p`，配置拒绝词表外名称）。
- 存储 `$DSH_HOME/storages/dsh-mobile-gateway/`；管理操作写脱敏审计 `audit.jsonl`（0600、5 MiB 轮转），仅记 `deviceId/action/targetId/result` 等脱敏字段。
- 桌面配对/设备管理面板前缀 `/api/mobile-gateway/panel`，仅本机/私人网络同源、拒绝转发头与跨站、不返回 token；按 ADR-004 保留至 M6 切换。
- 现行会话、SSE、插件内容六区、插件分组、线路、P2P、Cloudflare 分层、quick tunnel 不进二维码等规则继续作为迁移对照与回归行为（见 `contract/PROTOCOL.md` 与旧版总纲记录）。

### 3.3 上游宿主工程化（M1-01）

- 以 `403f1717` 建干净 fork；依赖/引擎范围对齐 `engines.dsh: >=0.2.0-0 || ^0.3.0-alpha.1`（或经评审确认的新版本范围，须重新执行 M0-01 锁定）。
- 可构建可测试；保留现有 CI 门禁并新增 fork/组合包测试；不把旧参考分支的 `android/` 工程搬入目标工程（本仓库 `android/`/`flutter_ui/` 为客户端主工程，M4 引擎另按 ADR-003 接入）。

---

## 4. 认证、配对、凭据与传输安全

- **官方认证主链**：每进程随机 launch token；`authorizeIndex` 只在 `GET /` 将 query token 兑换为 authority 绑定的签名 Cookie，随后 303 到干净 `./`（移除令牌、保留请求目录）；不在根路径交换之外接受 query token，也不接受 `Authorization` header token。
- **Cookie**：确定性名称、host-only、`Path=/`（外出线路绑定 `basePath`）、`HttpOnly`、`SameSite=Strict`、`Secure` 随 HTTPS 使用；`cookieMaxAgeDays=30` 进 manifest，不进 `capabilities`；与 `peerState=expiring` 是两件事，统一口径。
- **6 步验签**：`/connect` 建立 API Peer + 签名 Cookie 前执行 6 步验签；不绕过验签、不放宽 `trustedHosts`；`peerState ∈ {valid, expiring, revoked, unknown}`；临期续期走同一 6 步验签，不清 pending、不改 `instanceId`。
- **旧端兼容（ADR-002）**：旧 v1 入口/回退路由已按 2026-12-16 决定剔除，不再并行暴露或双写；旧设备需显式迁移或重新配对后进入统一 v1 安全域，不静默进入。E2EE/Keystore 作为官方认证链之上的可选载荷加密层保留，前提是不绕过官方栅栏、不降低安全强度。
- **二维码/配对**：`dshpair://` proto:1；票据 120s 使用宿主**单调钟**；`(instanceId, ticket)` 双键；首次扫码原子消费、并发单一 winner；撤销优先；过期/来源不受信任分别收敛；二维码仅入口不含凭据，`rotates:true` 不进码；两处输出（面板与 CLI stdout）同源同票据。
- **证书固定**：私有 CA/固定失败直接 `offline`，需重新配对；禁止信任降级、`-k`、静默更新信任锚；外部通道只接受 HTTPS，明文 `http://` 拒绝；虚拟组网 IP（如 `100.x`）不视为回环/可信来源。
- **设备库**：`devices.json` 按 `(activeEdition, instanceId)` 双键分区；凭据引用/固定 CA 引用加密，0600/0700，单实例上限 16；解密失败报错误不覆盖；重命名/排序只改显示；撤销删行并失效 Cookie/票据/未用码与相关流。
- **审计与脱敏**：统一单一 tap 脱敏；审计只记类型/操作/provider/资产名，不记凭据、值、路径、包名、票据；诊断包审计侧只带条数，不含审计原文。
- **传输**：LAN 直连、Cloudflare、tsnet、WebRTC P2P、ZeroNews、节点小宝等外部通道；HTTPS 经 P2P 隧道时以逻辑 origin 发请求，启用前健康探测，失败关闭隧道回退；通道切换期间网关继续写 seq 缓冲，新 generation 一次补发。TLS 终止不自动放行 `trustedHosts`。

---

## 5. 官方接口基线与信任栅栏

### 5.1 统一入口与下行

- **入口**：`POST /api/` 统一分发，约 50 方法登记于 `rpc-map.ts`；请求信封 `{"type":"client-request","rpcId","method","payload"}`；四象限 tag：`client-request` / `server-response` / `server-request` / `client-response`；应答体为 `RpcReceipt`。
- **错误模型**：`RpcResultT = {ok:true;value} | {ok:false;error}`；业务错误不 throw，transport 故障另分一层；服务端 `error.details` 必填，BFF 边界按单一 tap 脱敏但不得省略字段；UI/日志/诊断包/CLI 0 回显自由文本。
- **下行**：`/api/events.mux` + `/api/events.host` 两条 WS；对下行路径 `GET` 返回 `426`，无 SSE 回退；BFF SSE 属网关自造，不得伪装 `events.mux`，也不得复用 `toFetchHandler` 的 SSE 给网络端。
- **归属**：`events.host` 仅宿主侧 BFF 消费，不进 APK、Dock、`capabilities.lines`、`ConnectionLine` 派生；只读投影经单一事件流 + baseline 进右抽屉，不新开订阅/下行 socket。
- **就绪与超时**：`host.describe` 成功才就绪；无 `protocolVersion`；unary 默认 30s，`host.pickDirectory`、`command.execute` 不设时限（官方未设时限者由 BFF 自行计时）；未知 method 在信封 parse 即 `bad-request`；不做续传 cursor（`since` 签名留座，传了忽略）。
- **四象限桥接**：`server-request` 由 BFF 投影为请求帧 + 稳定 `rpcId` + 同一 Peer 回填；`client-response` 仅作回填载体，不新注册 method、不造第二套 DTO；审批与人工提问保持两条独立通道，不并入通用回填、不进 L4 pending。

### 5.2 信任栅栏与特权边界

- Host 必须为回环、等于监听器绑定 IP 字面量或匹配 `trustedHosts:host:port`；WHATWG 默认端口归一化；**不采信转发头或 Origin**；拒绝 `sec-fetch-site: cross-site`；附带 Origin 必须同 authority。来源拒绝 403，可信但未认证 401。
- 不支持 `dsh web --host 0.0.0.0`；TLS 不自动放行 `trustedHosts`；公告地址（`--public-url`）不参与 `capabilities.lines` 放行；外出线路 Cookie `Path` 与 `basePath` 绑定，改 `basePath` 必须换代。
- 栅栏是可达性策略不是认证；ingress 把 Host 改写为回环 origin 仅用于放行 `${basePath}/*` 与 `/rtc/ws`；`scope` 是可见性隔离不是安全边界。
- 官方 method 锚点：`agentPreset.list/select` 在特权集外；`agentPreset.list` 只给 id + 信任级别；`session/create` 接受 `cwd` 或 `workspaceId`，只传 cwd 不挂 workspace，带 `workspaceId` 才 `attachSession`；`SessionHistoryRecord` 为 packed row，`loadOlder()` 50 / `loadThrough(seq)` 200 按 seq 区间去重走同一条 fold；`llm.balance` 不复活。
- 官方 source 参考（`$HOME/deepseek-harness` `dsh-v0.3.0-rc.1`）与条文的术语/版本差异（如 `/api/remote.mux` 与 `/api/events.mux`+`events.host`、`RpcReceipt` 与 `server-response`）登记为 M0-04 待核；不在实现中悄悄改用源码口径。

### 5.3 官方基线挂接十项（§5.4）

1. `server-request` 四象限桥接不新注册 method、不造第二套 DTO；
2. `command.execute` 与 `host.pickDirectory` 并列不设时限，但不在特权集/三档白名单；取消不产生 L4 pending、不弹审批，在途一元按 `requestId` 重放一次；
3. `/api/events.host` 仅宿主 BFF 消费，不进 APK/Dock/lines/派生；
4. `error.details` 必填；BFF 只脱敏不省略，UI/日志/诊断包/CLI 0 回显自由文本；
5. `authenticatedUrl` 只在宿主启动授信链使用，不进二维码/lines/推送/静态资源/诊断包/审计/APK；
6. `cookieMaxAgeDays=30` 进 manifest，不进 `capabilities`；
7. 历史分页 50/200 规则落手机只读面板，同一条 fold/去重键，不与自造 `since`/游标混用；
8. `fs-observation-policy` 默认 `disabled:true`，启用仅进诊断日志与稳定性面板只读区；
9. Tailscale Funnel 不发布为线路、不进二维码/APK 消费表，面板只给状态提示；
10. 其余官方 `ui-*` 统一登记 `absent`，不新增等价入口/能力位/编号，不回填 `surfaceStates` 键。

---

## 6. 连接、流与稳定性

- **四层连接**：L1 链路、L2 凭据、L3 事件流、L4 审批通道各自独立失败与恢复；L1/L2 恢复不清空 L4 pending；只有 L3 generation 切换才按原稳定 `rpcId` 回放 pending，由 `resolved` 帧收敛。
- **ConnectionSummary 20 字段**：含 `phase`、`generation`、`peerState`、`cursorState`、`channel`、`reason`、`activeEdition`、`instanceId`；缺字段按 `offline` + `unknown` 保守渲染、0 格、`reason=state-incomplete`；只有 `connected` 允许显示在线。
- **单 SSE 多路复用**：`lastSeq` 续传、抖动重连 500ms–10s、无 cursor 重建与同一条 fold；去重键优先级官方事件 seq → `rpcId` → `gatewaySeq`；`STALE_CURSOR` 为帧内类型，`ready.cursorState=stale` + `stale-cursor` 帧；只有物理载体断开自动恢复，业务/连续性错误终止 stream 且可见、不自动重试。
- **审批与人工提问**：两条独立通道/卡片；`pendingApprovals` 只计审批；`approval/expired`；`not-pending` 表示未受理；`interactions=none` 设备拒收审批 waterfall，`$events`/`$events/result` 受控，仅 owner 同 Peer 可回填；`answererState=stub` 时只读框架降级，不宣称应答可执行。
- **在途写与回滚**：`requestId` 幂等；`ACTIVATING 503` 复用同一 `requestId`；排队项不进 pending；换代四门采用 `adopt()`/蓝绿 staging-live，`activationState` 与在途写分类按 §3.3–§3.5；回滚后快照按 `releaseId` 失效、前台重拉一次；不产生新列车号/新 `CONTRACT`。
- **通知/推送**：原生通知与推送分流去重；通知权限在 `ready` 后/首次任务完成前显式申请；拒绝不改 `phase`、不反复申请；推送渠道健康检查与全挂时前台全量重拉；不新增后台常驻轮询，低电量不改 `phase`/不改 20 字段口径。
- **运行时预算**：SSE 心跳 15s、探测 3s、重连 12 次上限；日志 1 MiB×3/7 天，时间戳 UTC+8 与单调钟分离；locale 回退链；诊断包限额与脱敏；无障碍语义（TalkBack 不重复朗读、焦点顺序、Text/RTL/200% 字体）。

---

## 7. 文件、工作区与传输

- **能力边界**：工作区坐标用不透明 `targetKey`，禁止解析或假设本地绝对路径；`processPath(target)` / `fileUrl(target)` / `contains` 由 Provider 提供；接 SAF/ContentProvider；不下发宿主家目录结构；`displayPath` 仅供展示。
- **预览白名单**：文本、代码、Markdown、图片（PNG/JPEG/WebP/GIF，含按文件签名识别的无扩展名路径）、PDF。
- **分块**：下载 `viewer`、上传 `admin`；分块 256 KiB，整文件 SHA-256 校验；每块带 `requestId` 幂等续传；进度确认、取消、断线清空临时块；自适应下限 32 KiB；后台流量上限 50 MiB/h。
- **multipart 字节附件**：`metadata` 部分带 null 占位信封 + 附件表，恢复为 `ArrayBuffer` 视图，不造第二套 DTO。
- **v1 端点**（增补 §2.2）：`GET /api/mobile/v1/workspaces`、`POST /workspaces/{id}/attach`、`GET /workspaces/{id}/tree`、`GET /workspaces/{id}/preview`、`POST /files/chunks`、`GET /files/chunks/{id}`、`POST /files/complete`；`requestId` 与官方 prompt `requestId` 在 BFF 桥接处显式映射、不互相覆盖。
- **UI 表现**：行内进度不改高度；断线行内“暂停，等待重连”且无全局错误；文本溢出优先级先省略 `displayPath` → 再缩短大小 → 最后行数增长；语义标签禁止截断。

---

## 8. 本地 Host edition（M4）

- **形态**：远程 edition 为默认；本地 edition 在手机 `127.0.0.1` 起内置精简 Host（Node 引擎在 `:bg` 前台服务），原生页面即本地 Host 客户端；两种 edition 同一 `releaseId`/manifest/联合门禁；`/api` 与双下行 WS 契约不变；本地 `capabilities.lines` 仅回环 + 可选外出线路，配对/E2EE/隧道降为连电脑时可选。
- **构建/分发前置（ADR-003）**：Node 引擎 AAR/rootfs/伴生件/ABI 声明、APK 体积/签名、Android 14+ 只读与 W^X/动态加载、DCL/Play 政策、侧载/企业分发渠道先经 M4-01 可行性 spike；未通过不得承诺渠道。
- **启动与配置**：必须显式注入 `DSH_HOME`、`DSH_CORDIS_CONFIG`、`DSH_SESSION_ROOT`（/`DSH_CWD`），缺任一失败并给可操作错误；绝不偷读 `~/.dsh`、无默认值静默回退；引擎 stdout launch token 仅门卫单跳 → `authorizeIndex` → 签名 Cookie；令牌不进 APK 静态资源/二维码/推送/日志/诊断包/审计。
- **Android Provider（A 收编 B）**：`ctx.fs` + `ctx.subprocess` 整组换 Android Provider；`ctx.sandbox` 不挂载或仅策略声明；不叠加 Node 内第二层沙箱；Android UID DAC/SELinux/seccomp/分区存储为真实边界；POC Provider 仅临时且 `enforcement=partial`、`provider=poc`、审计、权限档、到期迁移项；`fs-observation-policy` 默认 disabled。
- **双 edition 仲裁**：`activeEdition ∈ {remote, local}` + `instanceId` 双键；同一时刻一个 active；线路/pending/快照/缓存按 active 键取；切换为显式动作走 L2 重握手、不合并；双活时本地引擎不参与投影；本地回环与自举 ingress 分端口/authority/Cookie Path；`PORT_CONFLICT` 硬失败不静默换端口。
- **持久化/生命周期**：会话 JSONL 位于 `DSH_SESSION_ROOT`；LMK/强停只重建 durable event，jobs 不重建且不谎称恢复；覆盖安装缓存版本化 + 双键，session root 不清空不迁移错位；清数据/卸载即丢并提供显式导出入口。
- **闭包**：`runtimeClosureHash` 进 manifest；新增 Node 引擎 AAR/rootfs/伴生件/ABI；闭包变更必须新 `releaseId`、拒绝热更；伴生件缺失硬失败。

---

## 9. 功能入口与特权方法集

### 9.1 功能入口（M5）

- **只读呈现纪律**：`surfaceStates` 13 键只读映射（`commands`、`fileReferences`、`askUser`、`permissionPresets`、`workspaceAttach`、`sessionTitle`、`feedback`、`goalsJobsTodosSkills`、`runtimePanels`、`settingsSubsurfaces`、`nativeNotifications`、`clipboardTheme`、`privilegedSurfaces`），值封闭 `available | locked | absent`；不可达时按上次成功快照 + 时效标签，超时后全部 `absent` 且入口隐藏；`privilegedSurfaces` 仅汇总。
- **P0 输入与审批闭环**：斜杠命令（`ctx.commands` 发现投影，不新注册 method）、`@` 引用+图片（`ctx.fileReferences`/`read_image` 分块上传）、人工提问（独立通道/卡片、稳定 `rpcId`、`client-response`）、权限预设（会话级、升级卡、不写 `settings.*`）、工作区 attach（`session/create` 必带 `workspaceId`，`cwd` 回退弱化提示）。
- **P1 运行态只读面板**：单一事件流 + `SessionControlStream` baseline；标题/搜索/轨迹、`session-query` 缺失则 `absent`；消息/会话反馈不写模型历史；Goals/Jobs/Todo/Skills 只读投影（jobs 不谎称恢复）；LSP/subagent/workflow/schedule/tool-cordis；历史分页 50/200。
- **P2 系统能力映射**：设置型子页（外观/工作区/权限/模型）入口化；原生通知与推送不重复；主题/剪贴板仅本地呈现、用户主动粘贴；桌面壳专属不对齐；其余官方 `ui-*` 统一 `absent`。
- 设置子页实际导航；连接/文件/渠道/工作区入口与能力降级；保留 `PixelWhale` 启动动画完整播放；Text/RTL/200%/TalkBack 验收；遥测不新增常驻轮询。

### 9.2 特权方法集三档（增补 §8）

| 档位 | scope | 方法 | 附加条件 |
|---|---|---|---|
| 只读档 | `viewer`+ | `llm.listProviders`、`llm.listConfigurableProviders`、`llm.discoverModels`、`agentPreset.read`、`settings` 读取投影；BFF 余额快照端点 | 只回投影快照，不下发凭据值/配置原文/路径；不可写 |
| 交互档 | `admin` | `host.pickDirectory`、`host.openPath`、`agentPreset.copy`/`openDocument`/`remove` | 6 步验签 + UI 二次确认 + `requestId` 幂等 + 审计 |
| 最高档（安全封装） | `admin` | `credentials.*`、`settings.*` 写入 | 不透传任意字段，走 §8.3 封装；二次确认 + 审计 + `locked` 解释行 |

- 每个方法一个 BFF 端点，随 `${basePath}` 前缀；下行映射到官方 `method` 字段，不自建同义 method；`command.execute` 不进三档；`agentPreset.list/select` 在特权集外；`llm.balance` 不复活；越档返回 `SCOPE_DENIED`，不回显 `details` 自由文本。
- 凭据值经 Keystore 取出后只在 BFF 侧注入环境变量/凭据引用；配置写走 `configEditor` 字段白名单表单；不开放任意 Config 字段写、不下发 profile 原文。
- `capabilities.privilegedStates`（三档 × 方法键 → `available | locked | absent`）只读诊断、非能力位，不进能力位/`ConnectionLine`/`CONTRACT`；任一档鉴权缺失即整列拦截，回滚按整列回滚并重算 `privilegedStates`，紧急止血用单项关闭 + 客户端 kill switch（显式 reopen + 审计）。

---

## 10. 外部通道、登录面板、自举与 CLI

### 10.1 外部通道（增补 §4.5–§4.6）

- 与 Cloudflare/Tailscale 并列：`lines[].channel` 六值封闭 `lan | cloudflared | tailnet | zeronews | iepose-map | iepose-mesh`；`source=host` 只读、上限 16、每次现算；新增/轮换触发 `linesRevision`（非能力位），只刷新线路区，不进 `ConnectionLine` 派生。
- `lines[].accessLayer` 只读枚举组合：`basic-auth`、`ip-allowlist`、`geo-fence`、`access-password`、`source-limit`；`lines[].quota` 只读诊断快照（条数/流量/中转带宽/`p2p` 标记）；配额耗尽线路 `locked` + 一句解释行，不改 `phase`、不触发重新配对。
- APK 侧：`zeronews`/`iepose-map` 与 `cloudflared`/`tailnet` 同构；`rotates:true` 地址不进二维码，改由线路区现取；`iepose-mesh` 手机需装节点小宝并登录取得虚拟 IP，未装时入口 `absent` 且给等价可点入口，不内嵌 SDK、不伪造可达；APK Manifest 禁止明文流量。
- 链路纪律：外部请求经 ingress door → lan-proxy 旁路 → 蓝绿分发表 → 代内 handler → sessionController，不直达 Host 特权面；Host 改写仍只放行 `${basePath}/*` 与 `/rtc/ws`；通道层门禁不替代 6 步验签；ZeroNews 必须 HTTPS 公网域名经 ingress 回环改写，禁止直绑 `0.0.0.0` 旁路；外部账号客户端/凭据不进 `lib/mobile-v1/`、不进 `runtimeClosureHash`、不进 APK、不随 `releaseId` 发版。
- Tailscale Funnel 不发布为线路、不进二维码/APK 消费表。

### 10.2 登录接口面板（增补 §4.7）

- `localOnly` 网页 + CLI，不进桌面面板/APK；覆盖 Tailscale、Cloudflare、ZeroNews、节点小宝四家 provider 的登录/绑定/解绑、状态与发布开关；面板写配置，`capabilities.lines` 只读发布（写侧/读侧）。
- 五态：`absent → authorizing → online → degraded → revoked`；面板状态不进 `capabilities`、不新增能力位、不进 `ConnectionLine` 派生、只触发 `linesRevision`；五态与 `peerState=revoked`、`bootstrapState` 统一口径。
- 写操作需 `admin` + 6 步验签 + 二次确认 + `requestId` 幂等 + 审计（只记 provider/操作类型）；`localOnly` 网页经 `authorizeIndex` Cookie，不接受匿名写；`ACTIVATING 503` 复用 `requestId` 重试；卸载走既有卸载、不热更闭包。
- 面板错误五类 `AUTH_REQUIRED`、`PROVIDER_OFFLINE`、`QUOTA_EXHAUSTED`、`TUNNEL_CONFLICT`、`ACCESS_LAYER_REJECTED` 分层，不回显凭据片段，不映射手机端错误码；手机只见线路 `locked`/`absent` + 解释行。

### 10.3 安装后自举、资产钉扎与扫码（增补 §4.8–§4.10）

- 默认路径不依赖外部账号：安装插件 → 自举（`bootstrapState ∈ {absent, deploying, ready, failed}`）→ 扫码（`dshpair://` proto:1）→ `/connect` → `ready`；Quick Tunnel 不作为默认；四家 provider 未登录不阻断回环/LAN 扫码。
- 资产：`lib/mobile-v1/bin/` + `cli-assets.json` 七字段；随 `releaseId` 发版并进 `runtimeClosureHash`；SHA-256、目录 0700/文件 0600 只读；三平台 `os/arch` 钉扎，不匹配 `PLATFORM_MISMATCH` 硬失败、不运行异平台二进制；`version` 与 `dsh --version` peer 范围/精确豁免对齐；不联网下载未验签二进制、不改 PATH、不写全局配置、不注册自启项；共装身份比对先于自举；`sha256` 完整性不冒充来源认证；不执行工作区同名二进制或用户可写路径资产；卸载撤销资产不清会话归档。
- 失败五分类：`ASSET_MISSING`、`CHECKSUM_MISMATCH`、`PLATFORM_MISMATCH`、`SUPERVISOR_FAILED`、`PORT_CONFLICT`（`bootstrapFailure` 只读诊断位，宿主侧分层不映射手机端码表）；`bootstrapState`/`bootstrapFailure` 与面板五态统一口径。
- 重入：幂等只读校验不重复解包建服务；`instanceId` 只生成一次写 `identity.json`、跨重入稳定；仅资产哈希变且随新 `releaseId` 才重解包/重发码/`linesRevision+1`；无“ready 但哈希不一致”中间态；卸载保留 `identity.json`。
- 二维码两处输出同源同 `(instanceId, ticket)`；复制文本零凭据；可达性预判只提示不改码、不改 `phase`；票据 120s 单调钟；并发扫码原子 winner、loser 可操作收敛、不改 `phase`、不自动重发码；撤销优先；503 挂起复用 `requestId`。
- 首次运行引导一次性同源不轮询；相机拒绝可复制链接/截图，通知被拒不改 `phase` 不反复申请，电池白名单一次引导；引导完成不改 `bootstrapState`/`linesRevision`/`releaseId`；`ready` 不自动建会话，首会话 `workspaceId` 必传，无工作区给引导不静默回退 `cwd`。
- CLI 六命令：`status`、`pair`、`bootstrap verify`、`bootstrap retry`、`revoke --device`、`doctor`；`status`/`verify`/`doctor` 只读 `viewer`，`pair`/`retry`/`revoke` 写需 `admin` + 6 步验签 + 二次确认 + `requestId`；CLI 不因本机运行跳过验签；输出脱敏（不显 AuthToken/票据值/`identity.json`/清单原文/资产二进制/`details` 自由文本，但服务端 `details` 仍必填）；`command.execute` 取消不弹审批；错误分层不映射手机端码表。
- 可观测与限额：诊断日志 UTC+8 与单调钟分离、1 MiB×3/7 天；诊断包只带状态/分类/短标识/线路摘要/审计条数；审计只记命令名与操作类型（含设备库写）、不采样、留存 ≥ 诊断日志；自举四项指标同源不另开采集通道；无后台常驻轮询。

---

## 11. 发布列车、冻结与回滚（M6）

- **manifest**：组件版本、`dsh --version` peer 范围/精确版本豁免、`cookieMaxAgeDays=30`、`runtimeClosureHash`、`cliAssetsHash`、Node 引擎 AAR/rootfs/伴生件/ABI、`appVersion`/`contract`/`minApp`/`features` 交集；不可变规则与 `caseId` 约定。
- **批次状态与三方比对**：①′ CONTRACT/BFF_VERSION/向量/manifest/闭包一致性冻结前置；发布期鉴权缺失整列拦截；整列回滚与 6 步失败收敛；自动回滚触发器（换代 404≥3、401 超基线 2 倍、`cliChecksumFailRate` 超阈值）；不产生新列车号/新 `CONTRACT`。
- **版本倾斜与资产纪律**：skew window 内契约只增不删、废弃字段 ≥2 个 `releaseId`、资产不因 APK 倾斜回退不热更；三方一致性照常执行，超窗只告警不断连不清凭据；资产目录整目录恢复权限 0700/0600。
- **资产升级失败与整列回滚**：`cliAssetsHash` ↔ `runtimeClosureHash` ↔ manifest 一致；失败按上一 `releaseId` 整目录恢复与权限 0700/0600；恢复后 `bootstrapState=ready` + 前台重拉一次 + `linesRevision+1`；资产与鉴权同进退。
- **升级/回退与数据迁移**：0.5.6 → 新形态设备/身份/凭据/配置/会话/归档相容或重配对流程；备份/恢复脚本与操作手册；回退旧实现步骤；不静默清数据；演练记录。
- **全量门禁**：F15–F28、A19–A30、J9–J20、X1–X60 逐项登记状态/证据/豁免；门禁 ①′–⑧；机读 schema 与宿主 JSON 字段校验；CI 与本地脚本。

---

## 12. `capabilities`、错误码与脱敏契约

### 12.1 `capabilities` 增补字段（增补 §9.1）

| 字段 | 类型/枚举 | 默认降级 | 消费/约束 |
|---|---|---|---|
| `features`（v1 能力清单） | 单一 v1 能力输出（28 项冻结词表 `contract/v1/features.json`：默认 23 项 + 动态 `p2p`） | `[]` 保守渲染 | v1 端点族门禁；不再存在第二套并列能力输出 |
| `linesRevision` | 单调计数（非能力位） | 沿用上次 | 只刷新线路区；不改能力位/不进 `ConnectionLine` |
| `lines[].channel` | `lan`、`cloudflared`、`tailnet`、`zeronews`、`iepose-map`、`iepose-mesh` | 缺省按 `lan` | 六值封闭；`source=host` 只读、上限 16 |
| `lines[].accessLayer` | `basic-auth`、`ip-allowlist`、`geo-fence`、`access-password`、`source-limit` 组合 | `[]` | 通道层门禁归因 |
| `lines[].quota` | 只读诊断快照（条数/流量/中转带宽/`p2p`） | 缺省不显示 | 解释行/门禁；字段明细待 M0-04 |
| `surfaceStates` | 13 键只读映射（§9.1） | 全部 `absent` | 非能力位、不进派生、不触发 `CONTRACT` |
| `privilegedStates` | 三档 × 方法键 → `available` / `locked` / `absent` | 全部 `absent` | 只读诊断；能力探测 + 逐方法 scope |
| `sandboxProviderState` | `absent` / `policy-only` / `poc` | `absent` | 正式 edition 不报 `enforcement=partial` |
| `answererState` | `stub` / `available` | `stub` | 不宣称未落地能力可执行 |
| `edition` | `remote` / `local` | `remote` | 双键分区/门禁 |
| `runtimeClosureHash` | 闭包哈希 | 本地 edition 缺失即硬拦截 | **manifest 字段**（非诊断位）；变更必须新 `releaseId` |
| `bootstrapState` | `absent` / `deploying` / `ready` / `failed` | `absent` | 安装级只读诊断；与面板五态统一口径 |
| `cliAssetsHash` | 资产清单摘要短标识 | 缺省不显示 | 只读；清单/版本变更随闭包新 `releaseId` |
| `bootstrapFailure` | `ASSET_MISSING` / `CHECKSUM_MISMATCH` / `PLATFORM_MISMATCH` / `SUPERVISOR_FAILED` / `PORT_CONFLICT` | 缺省不显示 | 宿主侧分层，不映射手机端码表 |

- 诊断位不参与 v1 能力清单推导，不进 `ConnectionLine` 的 `word`/`action`/`signal`/`stale` 派生，不触发 `CONTRACT`；能力位关闭时服务端同步拒端点，深链不能绕过。
- `features` 是唯一 v1 能力清单，不再存在第二套并列能力输出；统一 v1 已冻结现行契约已发布的 28 项名称（`contract/v1/features.json`）：默认 23 项、`p2p` 动态派生、`sessionRepair` 映射 `stream`、`queue`/`push`/`pluginGroups` 分阶段保留；不新增名称或静默截断。

### 12.2 错误码（增补 §9.2）

| 码 | 分类 | 文案/按钮 | 落点 |
|---|---|---|---|
| `FORBIDDEN_ORIGIN` | 官方栅栏 | 来源不可信 | 403，稳定性面板 |
| `UNAUTHORIZED` | 未认证 | 需重新握手 | 401，细状态条 |
| `SCOPE_DENIED` | locked 原因片段 | 权限不足 + 解释行 | 入口行副标题槽位 |
| `ACTIVATING` | 换代窗口 | `word=等待`，复用 `requestId` | 503，细状态条 |
| `STALE_CURSOR` | SSE 帧内类型 | 顶部细「正在同步历史」 | `ready.cursorState=stale` + `stale-cursor` 帧 |
| `SANDBOX_UNAVAILABLE` | 平台不可用 | 可操作错误出口 | 本地 edition 诊断 |
| 409（模式/作用域冲突） | 冲突 | 状态已变化 + 重试 | 细状态条/入口行 |

- 错误码与 `RpcResultT`/`details` 必填/transport 分层对齐；错误码到文案/分类/按钮/落点唯一映射。统一 v1 当前小写错误码与目标表的映射在 M1-02/M1-08 显式兼容，不静默破坏当前客户端。
- 面板五类错误、自举失败五分类、发布门禁三方比对错误均为宿主侧分层，不进本表、不映射手机端错误码；通道层 401/403 与本表分层归因。

### 12.3 脱敏白名单（增补 §9.3）

`launch token`、`authenticatedUrl`、`DEEPSEEK_API_KEY`、Keystore 取出的凭据值、设备 token、Cookie 值、Tailscale auth key、Cloudflare 隧道凭据/tunnel token、ZeroNews AuthToken、节点小宝账号凭据与隧道密钥、`groupId` 内部映射、路径与包名、一次性配对码与 `(instanceId, ticket)` 票据值、`identity.json` 内容、`devices.json` 内容与凭据引用、`cli-assets.json` 原文与资产二进制、CLI 敏感输出字段、`doctor` 诊断报告敏感正文、`details` 自由文本、清单外任何内嵌密钥。

- 由单一 tap 统一处理；审计与诊断两条管道独立（诊断包审计侧只带条数、不含审计原文）；结构化诊断只带只读诊断位/失败分类/短标识/线路摘要。
- 仓库/文档/UI/夹具不得含个人信息、家目录用户名、GitHub 账号或真实凭据；路径用占位符或 `$HOME`；源码 URL 只通过构建参数 `DSH_SOURCE_URL` 注入，不内置默认值。

---

## 13. 门禁、判定线与断言（增补 §10）

- **门禁顺序**：①′ 冻结前置 → ① 契约/夹具/向量 → ② 宿主单测 → ③ Flutter → ④ Android 单测/lint → ⑤⑥⑦ 功能/真机/稳定性矩阵 → ⑧ 发布/安全卫生；旧门禁在迁移期保持可跑或给出替代映射。
- **判定线机读字段**（§10.4）：字段缺失按对应判定线未通过，不静默置 `true`；`trustDowngrade==false` 是唯一否定式；`caseId` 命名带 `releaseId`，维度六项 `edition`/`surface`/`privilege`/`channel`/`panel`/`bootstrap`；`releaseId` 是定位字段不是维度。
- **宿主 JSON 可选字段**：`chunkSha256Ok`、`pendingOwner`、`expiredApprovals`、`instanceId`、`credentialRenewed`、`auditRetained`、`executionIntact`、`cacheConverged`、`vectorMatch`、`answererState`、`interactions`、`officialMethod`、`edition`、`sandboxProviderState`、`runtimeClosureHash`、`surfaceStates`、`privilegedStates`、`lineChannel`、`lineQuota`、`accessLayer`、`panelProvider`、`panelState`、`bootstrapState`、`cliAssetsHash`、`bootstrapFailure`、`onboardingState`、`cliCommand`、`deviceStore`、`bootMetrics`。
- **断言**：F15–F28、A19–A30、J9–J20、X1–X60 逐项登记（见追踪矩阵与计划书 §10/§11）；未执行写 `skipped`，不得写通过；豁免需理由与用户确认。
- **M0 门禁**：G0 要求总纲 v2.0、追踪矩阵、ADR-1…4、契约基线布局、证据与 CI 挂点；本版按用户授权完成合并，缺失上游底稿项登记为“M0-04 待核”，由 M1 起逐项验证，不阻塞实现推进但不得伪造通过。

---

## 14. 文档体系与证据

- **总纲与规格**：本文、[`DeepSeek-Harness-规格增补条文.md`](DeepSeek-Harness-规格增补条文.md)、[`DeepSeek-Harness-上游架构迁移立项书.md`](../plan/DeepSeek-Harness-上游架构迁移立项书.md)、[`DeepSeek-Harness-上游架构迁移落地计划书.md`](../plan/DeepSeek-Harness-上游架构迁移落地计划书.md)。
- **迁移产物**：[`docs/migration/README.md`](../migration/README.md)（矩阵、契约设计、ADR-001…004）；证据 [`docs/evidence/p04-m0/README.md`](../evidence/p04-m0/README.md) 及后续 `p04-m1`…`p04-m6`。
- **协议/契约**：`contract/PROTOCOL.md`、`contract/openapi.yaml`、`contract/events.schema.json`、夹具、`contract/CHANGELOG.md`、`contract/deprecations.json`、`contract/compat_matrix.json`、`contract/fixtures/compat/`；目标布局见 M0-05 草案。
- **现行专项**：0.5.0 连接方案、界面布局重构 v1.1、完整开发文档、APK 开发文档、`host-plugin/README.md`、后续迭代立项书。
- **阶段记录/历史对照**：`docs/archive/`；总纲合并后旧独立插件口径明确标注为迁移历史，不再作为目标依据。

---

## 15. 变更记录

| 日期 | 变更 |
|---|---|
| 2026-12-16 | v1.0：以外部总纲为底稿整理为项目唯一总纲；按拍板保留独立 `host-plugin` 与桌面面板；明确 v1-only、`cloudflare.protocol` 分层、quick URL 不进二维码、发布列车列为未实施目标 |
| 2026-12-16 | v1.01：补 §4.2.1 连接四层/状态机/退避/重握手/幂等/能力位摘要；G6 标记已修复 |
| 2026-12-16 | v1.02：按用户指示原 0.6 轨道并入 0.5.x；§6 发布列车改为已立项 P-01；§3.7 本地 CLI 面板按 P-02 启动；新增后续迭代立项书引用 |
| 2026-12-16 | v1.03：0.5.5 落地 W1 状态推送 ≤10Hz 合并、W5 统一脱敏审计与作用域口径复核、P-03 废弃字段/双向兼容矩阵机制；基线更新为 `0.5.5 (11)` |
| 2026-12-16 | v1.04：0.5.6 启动页在系统 splash 退出后完整播放像素鲸鱼一遍（2×，约 2.85s）再进入主页面，reduced-motion/图集失败直接放行；基线更新为 `0.5.6 (12)` |
| 2026-12-16 | v2.0 迁移目标基线：按“转向上游，引入，立项”废止原拍板①，引入《规格增补条文》，立项 P-04；§1–§2、§5、§6、§7、§8 更新目标口径；0.5.6 保留为迁移起点 |
| 2026-12-16 | 《规格增补条文》更新为修订版（新增 §5.4 官方基线挂接补注及联动判定线/X 断言/排障/附录 B 条目） |
| 2026-12-16 | 续：M1–M6 库级基线（官方信封/诊断/错误脱敏/信任栅栏/激活门禁/配对/设备库/自举/CLI/分块/审批队列/本地 edition/特权集/发布列车）与目标契约目录/校验器落地；`npm run test:v1` 225 pass；阶段退出门禁仍未关闭 |
| 2026-12-16 | v2.0 M0 合并版：按 P-04 M0-04 将增补条文目标架构并入 §3–§14（认证/官方 API/v1/本地 Host edition/功能入口/特权集/外部通道/面板/自举与 CLI/发布列车/字段错误脱敏/门禁断言）；缺失上游底稿项登记为 M0-04 待核；M0-05 契约设计草案、ADR-001…004、追踪矩阵同步 |
| 2026-12-16 | 续二：记录上游公开仓库 `WNLUO/dsh-mobile-plugin` 与远端观察（main `0.5.194`/`d0221b5c`，领先锁定 0.5.183 181 提交；代码基线仍锁 `403f1717`）；信任栅栏真实接入全部 v1 HTTP 路由与本地面板，补 `trustedHosts` 精确校验、WHATWG 默认端口归一化、`sec-fetch-site: cross-site`/Origin 同 authority 拒绝与 `route-trust-fence.test.js`；`npm run test:v1` 229 pass / 0 fail；阶段门禁仍未关闭 |
| 2026-12-16 | 续三：按用户决定将原 v2 统一并入 v1 并剔除旧 v1 回退入口（`/api/mobile/v1` 仅由统一 v1 挂载；旧 mobile-api 路由不再按配置回退）；能力端点门禁与激活窗口写门禁接入真实路由及蓝绿生命周期；M1–M6 阶段门禁仍未关闭 |
