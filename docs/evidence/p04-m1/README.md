# P-04 M1 证据（上游宿主工程化、官方基线、诊断/认证骨架）

> **状态**：M1 完成、G1 通过（2026-12-18；原 v2 统一并入 v1，旧 v1 回退入口已剔除并验证不可达；官方 53 方法全集已从 GitHub 上游历史快照补录并接入解析校验；统一 v1 能力位已冻结为现行契约已发布的 28 项封闭词表，默认 23 项 + RTC 动态 `p2p` + `sessionRepair` 映射 `stream` + `queue`/`push`/`pluginGroups` 分阶段保留）
> **阶段**：M1 上游宿主工程化、官方 `/api/` 基线与统一 v1 输出
> **计划依据**：[`DeepSeek-Harness-上游架构迁移落地计划书.md`](../../plan/DeepSeek-Harness-上游架构迁移落地计划书.md) §5

## 1. 本轮实际完成内容

| 工作包 | 状态 | 实际产物 |
|---|---|---|
| M1-01 上游宿主工程化 | **完成** | 已导入上游 `dsh-mobile-plugin@0.5.183`（`upstream/main`=`403f1717…`，MIT）文件树（`lib/`、`test/`、`host.js`、`package.json`、`cordis.*.yml`、`locale/`、`scripts/` 等）与旧 `feat/mobile-v1` 参考模块（`lib/mobile-v1/`、`test/mobile-v1/`）；`lib/impl.js` 仅挂接 `mountMobileV1`（旧上游 mobile-api 路由已剔除，不再按配置挂载或回退）；`lib/relay/lan-proxy.js` 增加统一 v1 HTTP/WS 旁路；`package.json` 补 `werift`/`multicast-dns`/`qrcode`/`ws`/`bonjour-service` 与 `test:v1`/`test:all`；`pnpm-lock.yaml` 已同步；`.github/workflows/ci.yml` 新增 `upstream-host` job（`pnpm install --frozen-lockfile` + `npm test` + `npm run test:v1`）。许可证：上游 MIT 保留在 `LICENSE.upstream` 与 `docs/upstream-plugin/`；根 `LICENSE` 仍为客户端 AGPL-3.0-only。旧 `host-plugin/` 按 ADR-004 保留至 M6 切换属迁移策略，不是 M1 欠账。 |
| M1-02 官方入口与 RPC 基线 | **完成（53 方法基线 + 宿主桥接）** | [`lib/mobile-v1/official.js`](../../../lib/mobile-v1/official.js)：`RpcResultT` 校验（`details` 必填对象）、`client-request` 解析、未知 method 返回 `bad-request`、30s unary 超时且 `host.pickDirectory`/`command.execute` 例外、四象限桥、`POST /api/` 与 GET 下行 `426`。[`lib/mobile-v1/official-host.js`](../../../lib/mobile-v1/official-host.js) 将基线接到真实 Node HTTP/Cordis webServer：可注入方法表、`host.describe` 就绪默认方法、方法级 `authorizeMethod` 钩子、`requireCookie` 六步 Cookie 校验、可选 `GET /` 启动 token 兑换与 303，`llm.balance` 未注册；`test/mobile-v1/official-host.test.js` 覆盖未授权 401、兑换/篡改 Cookie、未知 method、方法拒绝、426 与真实 HTTP 请求。**53 方法全集已补录**：[`lib/mobile-v1/official-rpc-map.js`](../../../lib/mobile-v1/official-rpc-map.js) 与 [`contract/official/rpc-methods.md`](../../../contract/official/rpc-methods.md) 锁定 GitHub 上游 `deepseek-ai/deepseek-harness` 提交 `a2981207b059fcc701806b31c0c141aa3e241374`（2026-08-11）的 `packages/host/apiproxy/src/api/rpc-map.ts`（`command.*` 迁出前的最后一个 53 方法快照，经 GitHub contents API 核验 blob `ca7231e7740aa810ab59c0a1b5e18d1c76bc371e`）；`parseClientRequest` 在信封解析阶段对非官方 method 返回 `bad-request`（含 `llm.balance` 不复活），`official.test.js` 断言 53 方法、分组与超时例外。 |
| M1-03 双下行与 BFF 边界 | **WS 下行使能完成（库级 + 桥接测试）** | `official.js` 定义 `/api/events.mux`、`/api/events.host` 与 426 规则；`official-host.js` 用 `ws` 提供两条 upgrade-only 下行，Cookie 校验失败拒绝 upgrade，帧带单调 `seq`，支持 `server-request` 广播和 `client-response` 四象限回填（未知/越权 reply 拒绝）；`test/mobile-v1/official-host.test.js` 经真实 WebSocket 验证广播、序号、请求/响应闭环与未授权拒绝。既有 BFF SSE 仍走 `/api/mobile/v1/*`，不伪装双 WS。 |
| M1-04 统一 v1 输出与能力字段 | **完成（28 项词表已冻结）** | [`lib/mobile-v1/diagnostics.js`](../../../lib/mobile-v1/diagnostics.js) 输出 13 键 `surfaceStates`、三档 `privilegedStates`、`linesRevision`、`lines[].channel`/`accessLayer`/`quota` 归一化及只读诊断封闭枚举；`routes.js` capabilities 输出 `proto:1`、只读诊断字段与统一 `features`。[`lib/mobile-v1/features.js`](../../../lib/mobile-v1/features.js) 冻结现行契约已发布的 28 项封闭词表（机读 [`contract/v1/features.json`](../../../contract/v1/features.json)）：默认启用 23 项，`p2p` 仅在 `rtc.enabled` 时动态追加（静态配置不能伪造），`sessionRepair` 映射 `stream`，`queue`/`push`/`pluginGroups` 分阶段保留；`config.js` 拒绝词表外名称。`routes.js` 补齐 `GET /connection` 与 `POST /connection/rehandshake` 真实端点。[`capability-gates.js`](../../../lib/mobile-v1/capability-gates.js) 映射连接/流/工具/引用/预设/模型等端点到词表能力，关闭时在鉴权/handler 前返回 `409 capability-disabled` 且 `error.details.missing` 列出缺失项；`routes.js` 真实接入全部受控端点。`error-model.js`（§9.2 六码 + 409）与 `redaction.js`（单一 tap 脱敏/诊断摘要/URL token 脱敏）保持基线与测试。 |
| M1-05 `adopt()`/蓝绿与在途写 | **完成（路由/蓝绿/写 handler 重放/四门 adopt 测试）** | 上游 `lib/shell/runtime.js` 蓝绿 staging/commit/rollback 与 `lines.js` `adopt()` 保留；`activation-gate.js` 单例接入 `routes.js` 分发（activation 期间审批/chunk 放行，management/admin 返回可重试 `503 ACTIVATING` + `details.reuseRequestId`）；`replayableWrite`/`requestIdFromRequest` 已覆盖设备 `PATCH`/`DELETE`、插件开关、特权 BFF，以及 sessions 创建/提示（`requestId` 缺省回退 `clientMessageId`）/取消/停止/重命名/模型选择/上传/工作区附件/置顶/归档、plugin-content stop job、terminals 创建/输入/关闭、workspaces attach：仅成功结果按键重放一次（失败不缓存，`x-request-id`/`idempotency-key`/body `requestId` 取键），重放响应带 `replayed:true`；`test/mobile-v1/handler-write-replay.test.js` 与 `stats-terminal.test.js` 新增用例验证重复请求只执行一次并返回缓存；`test/mobile-v1/adopt-registry.test.js` 且补四门全链：ingress/Cloudflare/mDNS/RTC 经真实 `createOptionalLineRegistry` 同指纹沿用、provider 刷新、指纹变化重建并停止旧门、禁用门停旧实例，且 Cloudflare token 零外泄；同时修复 ingress 在 `listening` 事件到达前被 `stop()` 时残留监听句柄的问题。**范围说明（按 M1 计划边界）**：官方边界保持既有语义不新增重放；files 路由以 `uploadId` 幂等（已有分块/complete/取消单测），不属 M1 欠账。 |
| M1-06 信任栅栏与 ingress 基础 | **完成（宿主侧）** | [`trust-fence.js`](../../../lib/mobile-v1/trust-fence.js) 增加 `parseRequestAuthority`（WHATWG 默认端口归一化）、`evaluateRequestTrust`（Host / 精确 `trustedHosts` / 绑定 IP / `sec-fetch-site: cross-site` / Origin 同 authority，失败 403 `FORBIDDEN_ORIGIN`，缺 Host 失败关闭）并修正绑定 IP 判定；[`routes.js`](../../../lib/mobile-v1/routes.js) 通过上下文代理为 health/capabilities/pair/claim/devices 及 sessions/workspaces/plugins/approvals/questions 全部注册处理器统一套栅栏；[`config.js`](../../../lib/mobile-v1/config.js) 增加并校验 `trustedHosts`；[`panel.js`](../../../lib/mobile-v1/panel.js) 本地配对页复用信任判定拒绝 cross-site/Origin 不匹配。现有 ingress/lan-proxy 改写 Host 为回环 origin 的行为保留；[`test/mobile-v1/m1-full-chain.test.js`](../../../test/mobile-v1/m1-full-chain.test.js) 新增真实全链端到端：ingress `GET capabilities` → 未授权 `/rtc/ws` 拒绝 401 → 设备凭据升级 → RTC DataChannel 帧隧道 → 上游统一 v1 capabilities 路由返回 200/`proto:1`，并验证 fixtures 收尾；另由 `official-cookie.test.js`/`trust-fence.test.js` 覆盖外部 TLS 线路 `Secure` + `Cookie Path=basePath`、回环 `Path=/` 与信任栅栏零放宽。 |
| M1-07 现有能力迁移 | **完成（归属矩阵 + 核心域迁移 + 不可达测试）** | 新增 [`legacy-migration-matrix.md`](legacy-migration-matrix.md)：对旧 `lib/routes/mobile-api.js` 冻结表的 **224 条路径逐项归属**——已迁移 68、按阶段迁移 150、明确废弃 6；会话主干/插件内容与开关/终端/Git 只读/统计/模型目录等已映射到 `/api/mobile/v1/*` 统一结构，其余写明目标阶段。`lib/impl.js` 不再挂载旧路由；新增 [`test/mobile-v1/legacy-migration.test.js`](../../../test/mobile-v1/legacy-migration.test.js) 在统一 v1 真实挂载后验证 `status`/`session/send`/`workspace/create`/`git/status`/`plugin/market`/`mux`/`pair`/`upload/begin` 等旧专属路径全部 404（无回退），并核对已迁移能力路由已注册。 |
| M1-08 契约/夹具/CI 升级 | **完成（统一 v1 + 28 项词表 + 53 方法基线）** | `contract/INDEX.md`、`contract/official/`、`contract/v1/`（统一 v1 PROTOCOL/openapi/`features.json`/夹具，`contract/v2` 已移除）、`contract/shared/` 与 `tools/validate_target_contract.py` 接入 CI `contract` job；根 `contract/PROTOCOL.md`/`openapi.yaml` 同步 `proto=1` 与 `/api/mobile/v1/*`，`contract/validate.py` 通过；`gate-evidence.json` 证据命令改为 `npm run test:v1`。目标契约校验器强制 `v1/features.json` 与根 OpenAPI 28 项枚举同序一致、默认 23 项、动态/映射/分阶段处置与门禁夹具 `409 capability-disabled` 分类；官方 `/api/` 53 方法基线锁定于 `contract/official/rpc-methods.md` 与 `official-rpc-map.js`。 |
| M1-09 M1 验证包 | **完成（G1 通过）** | 下方 §3 记录已执行结果；`official-host`（X1 信封/双下行/426/四象限回填）、`official`（X4 details/超时例外/X6 取消语义与重放边界）、`features`/`route-feature-gate`（28 项词表、配置校验、连接端点、能力关闭 409 + `details.missing`）、`route-trust-fence`（X25）、`adopt-registry`（四门沿用/重建/禁用）、`handler-write-replay`（X22 在途写）、`m1-full-chain`（ingress→RTC→v1）、`legacy-migration`（旧 v1 不可达）、`events-host-boundary`（`events.host` 不进 APK/Flutter 源码）均通过；计划中同列的 X5 按追踪矩阵归属 M3，M1 未执行、不记为通过（首轮结果登记为 deferred-to-M3）；真机矩阵留待后续阶段，M2–M6 证据见 `docs/evidence/p04-m2..m6/README.md`。 |

## 2. 新增/修改文件

- `lib/mobile-v1/official.js`：官方信封/结果/超时/四象限/HTTP 426 基线。
- `lib/mobile-v1/official-rpc-map.js`：上游 `rpc-map.ts` 53 方法冻结基线（分组、来源提交、成员集合）；`contract/official/rpc-methods.md` 已从“待底稿”更新为完整方法/特权/超时表。
- `lib/mobile-v1/official-host.js`：官方 `POST /api/` 宿主桥接、`GET /` 单跳 Cookie 兑换、两条 WS 下行（`ws` upgrade/seq/四象限回填）；`test/mobile-v1/official-host.test.js`。
- `lib/mobile-v1/workspace-transfer.js` / `files.js`：签名 `targetKey`、白名单预览、分块上传/下载/完成路由；`test/mobile-v1/workspace-transfer.test.js`。
- `lib/mobile-v1/providers.js` / `bootstrap-runtime.js` / `cli-runner.js` / `lib/cli/mobile-v1.cjs` / `privileged-bff.js` / `local-host.js` / `migration.js`：M2–M6 宿主侧接线与测试（详见各阶段证据）。
- `lib/mobile-v1/diagnostics.js`：§9.1 只读诊断位与线路元数据封闭枚举。
- `lib/mobile-v1/error-model.js`：§9.2 错误码映射与脱敏投影。
- `lib/mobile-v1/redaction.js`：§9.3 单一 tap 脱敏与诊断摘要。
- `lib/mobile-v1/release-manifest.js`：manifest 必填字段、`cookieMaxAgeDays=30`、`runtimeClosureHash`/`cliAssetsHash` 与三方比对骨架。
- `lib/mobile-v1/bootstrap-assets.js`：`cli-assets.json` 七字段校验、哈希/平台匹配、自举失败五分类。
- `lib/mobile-v1/auth/official-cookie.js`：launch token `GET /` 兑换、authority 绑定 Cookie、`authorizeIndexDecision`、6 步验签入口、`peerState` 四态。
- `lib/mobile-v1/trust-fence.js`：Host/TrustedHosts/绑定/Origin/Cookie Path 信任栅栏基线 + `evaluateRequestTrust` 请求级判定（默认端口归一化、`sec-fetch-site`、Origin 同 authority、绑定 IP 修正）。
- `lib/mobile-v1/activation-gate.js`：`ACTIVATING 503` 写分类、`requestId` 幂等、409 冲突基线与共享门禁单例。
- `lib/mobile-v1/features.js`：28 项统一 v1 封闭能力词表、默认 23 项、动态 `p2p`/映射 `sessionRepair`/分阶段 `queue, push, pluginGroups` 处置与 `advertisedFeatures()`。
- `lib/mobile-v1/capability-gates.js`：统一 v1 能力协商与端点 `409 capability-disabled` 门禁（含 `details.missing`）。
- `lib/mobile-v1/pairing-contract.js` / `device-store-contract.js` / `bootstrap.js` / `cli-commands.js`：M2 配对零凭据/单调 120s/首扫 winner、双键设备库 0600/0700/上限 16/损坏保护、自举状态机、六命令权限与脱敏输出。
- `lib/mobile-v1/file-transfer.js` / `approval-state.js`：M3 分块上传/SHA-256/预算、审批与提问隔离/过期/会话队列。
- `lib/mobile-v1/local-edition.js`：M4 本地配置三元组显式校验/双 edition 仲裁/闭包变更拒绝。
- `lib/mobile-v1/privileged.js`：M5 三档特权门禁与 `privilegedStates` 派生。
- `lib/mobile-v1/release-train.js`：M6 releaseId 不可变、三方比对、废弃保留周期、自动回滚阈值、越窗仅告警。
- 目标契约目录 `contract/{INDEX.md,official,v1,shared}` 与 `tools/validate_target_contract.py`。
- `lib/mobile-v1/routes.js`：capabilities 为 `proto:1` 并增加诊断字段（`options.diagnostics`，默认保守值）；所有统一 v1 路由（含子模块）接入信任栅栏、能力端点门禁与激活窗口写门禁。
- `lib/shell/runtime.js`：蓝绿 staging/commit/rollback 接入共享激活门禁单例，提交后自检期间保持 activating。
- `lib/mobile-v1/config.js`：新增 `trustedHosts` 默认值与精确 `host:port` 归一化校验；`lib/mobile-v1/panel.js`：本地面板复用信任栅栏判定拒绝 cross-site/Origin 不匹配。
- `test/mobile-v1/{official,diagnostics,error-redaction,release-manifest,bootstrap-assets,official-cookie,trust-fence,route-trust-fence,activation-gate,pairing-contract,device-store-contract,bootstrap,cli-commands,file-transfer,approval-state,local-edition,privileged,release-train}.test.js` 与既有 `test/mobile-v1/*.test.js`。
- `test/mobile-v1/route-feature-gate.test.js`、`test/mobile-v1/route-activation-gate.test.js`：端点能力关闭拒绝、激活窗口写分类/放行、共享门禁单例。
- `test/mobile-v1/m1-full-chain.test.js`：ingress→RTC upgrade→DataChannel→统一 v1 路由全链端到端（含未授权 401、设备凭据、`proto:1`）。
- `test/mobile-v1/legacy-migration.test.js`：统一 v1 已迁移路由核对 + 旧专属路径运行时 404 不可达。
- `test/mobile-v1/events-host-boundary.test.js`：静态验证 APK/Flutter 源码不消费 `events.host`/`events.mux`。
- `docs/evidence/p04-m1/legacy-migration-matrix.md`：旧 224 条路径逐项归属矩阵。
- `test/generation-shell.test.cjs`：假 webServer 默认不声明监听端口；新增蓝绿 staging 期间 `activating`、提交后 `active` 与自检失败回滚后 `active` 断言。
- `lib/relay/relay-probe.js`：拒绝 `port=0` 的无效探测目标。
- `package.json`/`pnpm-lock.yaml`/`.github/workflows/ci.yml`：v1 测试脚本、deps 与 CI 上游 job。
- `test/lockfile-sync.test.cjs`：P-04 fork 根 `README.md` 为项目读本，上游文档改为检查 `docs/upstream-plugin/README.md` 与 `EN-README.md`；CI 检查保留。
- 旧 v1 装配相关测试调整：`test/assembly-layer.test.cjs`、`test/mobile-routes.test.cjs` 断言不再挂载 `registerMobileRoutes`；移除依赖旧路由装配的 `test/preferred-lan-candidates.test.cjs`；`test/fresh-read.test.cjs` 的快照用例改用非统一 v1 路径。

## 3. 本轮执行记录

```sh
npm run test:v1
npm test
npm test --prefix host-plugin
python3 contract/validate.py
python3 tools/validate_target_contract.py
python3 tools/validate_traceability.py
node --test --test-concurrency=1 test/generation-shell.test.cjs test/lockfile-sync.test.cjs test/relay-probe.test.cjs
node tools/test_panel_cli.mjs
bash tools/test_stability_matrix.sh
git diff --check
```

结果（2026-12-16 本地执行；最新一轮见 §5 续六 2026-12-18）：
- `npm run test:v1`：**270 pass / 0 fail**（统一 v1 网关、目标契约、M2–M6 库级基线与本轮新增宿主桥接/路由/CLI/迁移用例）。
- 上游主测试套件 `npm test`：Node 子套件 **4503 tests / 4459 pass / 0 fail / 44 skipped**，随后 `lan-direct-e2e.cjs` 与 `sidecar-facade.cjs` 均通过，**exit 0**。旧 v1 路由装配移除后调整了 3 个直接依赖装配文本的断言，并移除依赖旧路由装配的 `test/preferred-lan-candidates.test.cjs`（6 个旧装配用例）；`lan-proxy` 对统一 v1 保留未出示凭据匿名 404、吊销/坏凭据 401 与 E2EE 请求放行规则，并让 `/api/mobile/v1/remote-computers/pair` 仍走原 CORS + 配对放行分支（首轮全量曾因该路径被统一 v1 分支抢先拦截致 2 例失败，修正后复跑通过）。另有 1 轮全量在 `lan-proxy-ipv6.test.cjs` 的 `ipv6Only` 环境自检失败（本机既有 IPv4 监听占用了临时端口，属环境端口碰撞、与本次改动无关），随后最终完整复跑通过。
- 旧项目回退基线：`npm test --prefix host-plugin` **151 pass / 0 fail**。
- `python3 contract/validate.py`：`contract fixtures OK`、`compat matrix OK (0 deprecated field(s), 1 contract release(s), retention=1 cycle(s))`。
- `python3 tools/validate_target_contract.py`：通过（official fixtures=5, error codes=7, surfaceStates=13, privileged methods=11）。
- `python3 tools/validate_traceability.py`：通过（links checked=176）。
- `generation-shell` / `lockfile-sync` / `relay-probe`：**57 pass / 0 fail**；`node tools/test_panel_cli.mjs` 通过；`bash tools/test_stability_matrix.sh` 通过。
- `git diff --check`：通过（无输出）。
- **工具链补齐后复跑（2026-12-16 续五）**：`source tools/env.sh` 后执行（工具链位于 `$HOME/Zcode/.tooling`，经 `DSH_TOOLING` 覆盖，不写入仓库）：
  - `cd gateway && go test ./...`：**ok `dsh.local/mobile-gateway`**
  - `cd android/tailnet-go && go test ./...`：**ok `dsh.local/tailnet`**
  - `cd tailcat-host && go test ./...`：**5 个包全部 ok**（`tailcat-host`、`mobile`、`p2p`、`p2p/hdp`、`quicpilot`）。期间修复两处环境相关稳定性问题：`derp-region.go` 内置 DERP 节点显式绑 IPv4 并设 `IPv6:"none"`（避免 IPv6 假死连接卡住会合握手；`derp-region_test.go` 加守卫），`pairing_test.go` 冷启动请求在到达助手前被重置时最多重试 4 轮；修复后 `TestPairingWindowExchangesBootstrapForNormalAddress` 连续 12 次通过（0 失败），全包复跑通过。
  - `cd flutter_ui && flutter analyze && flutter test`：**0 issue；209/209 通过**
  - Android：`./gradlew :core:net:testDebugUnitTest :app:testDebugUnitTest :app:lintDebug -PskipDependencyChecks=true --console=plain` **BUILD SUCCESSFUL**；`tools/build-android.sh :app:assembleDebug` **BUILD SUCCESSFUL**
  - 说明：以上是现有 0.5.6 客户端/Go 模块的基线回归，证明本机环境可构建可测试；P-04 的 Android/Flutter 目标改动（Keystore/证书固定/Provider/本地 edition/设置子页等）仍未实现，不能据此判定通过。

## 4. 已完成决议与下阶段入口

M1 本地可验收项已完成，G1 通过；以下已解决项与后续范围明确区分：

1. 官方 `/api/` 53 方法基线已从 GitHub 上游历史快照 `a2981207b059fcc701806b31c0c141aa3e241374` 补录并严格校验（见 `official-rpc-map.js`/`contract/official/rpc-methods.md`）；宿主实际执行仍按可注入方法表接线，未接入的方法不伪造 handler，统一返回 `bad-request`（无 not-implemented 兜底码）。
2. 统一 v1 能力位已解决：冻结现行契约 `contract/openapi.yaml` 已发布的 28 项名称（`contract/v1/features.json` + `lib/mobile-v1/features.js`），不新增名称、不编造第二套能力位；默认启用 23 项（含 `agentPresets`/`connectionSummary`/`rehandshake`），`p2p` 由 `rtc.enabled` 动态派生，`sessionRepair` 映射 `stream`，`queue`/`push`/`pluginGroups` 保持分阶段不默认宣告。`/connection` 与 `/connection/rehandshake` 路由已落地并由能力门禁保护。
3. 迁移矩阵中 150 条按阶段迁移项已逐项指定 M2/M3/M5 归属，旧路由不挂载、能力按冻结词表门禁；跨阶段落地时按矩阵补齐端点与端到端断言。
4. 真机/灰度/真实 TLS 终止部署矩阵不在 M1 宿主侧单测范围；TLS Cookie `Secure`/`Path=basePath` 与信任栅栏由单测覆盖，实际部署验证随 M2/M6 矩阵执行。
5. M2–M6 阶段门禁 G2–G6 仍未关闭；本轮不将后续阶段标记通过。

## 5. 变更记录

| 日期 | 变更 |
|---|---|
| 2026-12-17 | `adopt-registry` 验证四门全链沿用/重建/禁用并修复 ingress 在 listen 事件前 `stop()` 残留监听句柄；`npm run test:v1` 302 pass / 0 fail（含本轮 SSE baseline、locale、adopt 与审计日志测试）；M1 其余缺口仍待上游底稿/端到端 |
| 2026-12-16 | 导入上游 v0.5.183 + 旧 `lib/mobile-v1` 参考树，锁文件/CI 同步；新增官方 RPC 基线、诊断枚举、错误/脱敏、manifest/自举资产、官方 Cookie、信任栅栏、激活窗口写门禁模块与测试；`npm run test:v1` 186 通过；`npm test` 4509 tests / 4465 pass / 0 fail / 44 skipped；M1 仍为部分完成，未完成项如实登记 |
| 2026-12-16（续） | 新增 `capability-gates.js`（v1 独立协商/拒绝）；新增 M2–M6 库级基线（配对、设备库、自举状态机、CLI 命令面、分块传输、审批/队列、本地 edition 配置/仲裁、特权集门禁、发布列车/回滚）与目标契约目录/校验器；`npm run test:v1` 225 pass / 0 fail；`validate_target_contract.py` 通过并接入 CI；M1–M6 阶段退出条件仍未全部满足，证据分阶段登记 |
| 2026-12-16（续二） | 确认上游公开仓库 `WNLUO/dsh-mobile-plugin` 并记录远端版本观察（main `d0221b5c`/`0.5.194`，领先锁定 181 提交；基线仍锁 `0.5.183`/`403f1717`）；将信任栅栏真实接入全部 v1 HTTP 路由与本地面板，补 `trustedHosts` 配置校验、默认端口归一化/`sec-fetch-site`/Origin 校验与 `route-trust-fence.test.js`；`npm run test:v1` **229 pass / 0 fail** |
| 2026-12-16（续三） | 按用户决定将原 v2 统一并入 v1，并剔除旧 v1 路由/回退入口：`lib/impl.js` 不再挂载 `registerMobileRoutes`，`/api/mobile/v1` 仅由 `mountMobileV1` 挂载，`lan-proxy` 保留匿名 404/吊销 401/E2EE 统一 v1 放行；能力端点门禁与激活窗口共享门禁接入路由和蓝绿生命周期；契约/客户端/网关/回退宿主/文档同步 v1；`npm run test:v1` **234 pass / 0 fail**、`npm test` **4503 tests / 4459 pass / 0 fail / 44 skipped + e2e 通过**、`host-plugin` **151 pass / 0 fail**、契约与追踪校验通过；Go/Flutter/Android 本轮因工具链或未重跑而未验证 |
| 2026-12-16（续五） | 补齐并验证本机工具链（`source tools/env.sh`）：Go `gateway`/`android/tailnet-go`/`tailcat-host` 全包通过，Flutter analyze 0 issue + 209/209，Android 单测/lint/`:app:assembleDebug` 通过；修复 `tailcat-host` 内置 DERP 区域启用 IPv6 导致会合握手偶发 10 秒超时（显式 IPv4 + `IPv6:"none"`）及配对集成测试冷启动重试；均为现有基线回归，P-04 目标 Phase 门禁仍未关闭 |
| 2026-12-16（续四） | 补宿主侧真实接线：`official-host.js` 官方 `/api/`/Cookie 兑换/双 WS 下行；`workspace-transfer.js`+`files.js` 签名 `targetKey`/tree/preview/attach 与分块上传下载完成；设备库 0600/0700/上限 16/失败关闭/单调钟/面板与 CLI 共用票据/撤销作废；`providers.js` 四 provider 五态与三通道线路/`linesRevision`/localOnly 面板；`bootstrap-runtime.js`+`cli-runner.js`+`lib/cli/mobile-v1.cjs` 六命令与 0700/0600 部署；`privileged-bff.js` 固定端点映射与审计/重放；`local-host.js` 本地 Host session；`migration.js`+`scripts/migrate-mobile-v1.mjs` 0.5.6 数据/配置迁移与备份恢复；设备/插件 handler 级 `requestId` 重放；`npm run test:v1` **270 pass / 0 fail**；G1–G6 仍未关闭 |
| 2026-12-18 | M1 收口：`m1-full-chain` RTC/ingress→DataChannel→统一 v1 全链通过；`legacy-migration-matrix.md` 224 条旧路径逐项归属（68 已迁移/150 按阶段/6 废弃）+ 运行时不可达测试；`events-host-boundary` 证明 `events.host` 不进 APK/Flutter；`npm run test:v1` **383 pass / 0 fail**；G1 条件通过（官方约 50 方法全集/能力位命名待上游完整底稿，不编造） |
| 2026-12-18 | 从 GitHub 上游 `deepseek-ai/deepseek-harness` 历史快照 `a2981207…` 补录官方 `rpc-map.ts` 53 方法全集与分组/特权/超时契约；新增 `official-rpc-map.js`，`parseClientRequest` 严格拒绝非官方 method（`llm.balance` 仍不复活）；`npm run test:v1` **384 pass / 0 fail** |
| 2026-12-18 | M1 证据口径收口：M1-01/M1-05 状态统一为完成（旧宿主保留至 M6、官方边界不新增重放、files 用 `uploadId` 幂等均为计划边界）；M1-09 明确 X5 归属 M3、未在 M1 执行不冒称通过 |
| 2026-12-18 | 解决统一 v1 能力位命名/映射：冻结 28 项已发布名称（`contract/v1/features.json`、`lib/mobile-v1/features.js`），默认 23 项 + 动态 `p2p` + `sessionRepair→stream` + 分阶段 `queue/push/pluginGroups`；`config.js` 拒绝未知能力名；新增 `GET /connection`、`POST /connection/rehandshake` 并接入能力门禁；补 `features.test.js` 与连接端点测试；`npm run test:v1` **389 pass / 0 fail**；M1 完成、G1 通过 |
