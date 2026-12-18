# ADR-003：本地 Host edition 可行性与分发边界

> **状态**：**已采纳（目标方向，M0-08，2026-12-16）**；实施受 M4-01 可行性门禁约束
> **日期**：2026-12-16
> **依据**：增补条文 §6（ED-01…ED-08、N-01…N-10）、§4.10/§4.6、[`docs/evidence/p04-m0/baseline.md`](../evidence/p04-m0/baseline.md)
> **决策状态**：方案 A 生效；具体渠道/构建产物以 M4-01 spike 结果定稿。

## 背景

- 目标要求：远程 edition 连电脑 DSH（默认）；本地 edition 在手机 `127.0.0.1` 起内置精简 Host，原生页面即本地 Host 客户端；两者同一 `releaseId`/manifest/联合门禁；`/api` 与双下行 WS 契约不变；`capabilities.lines` 本地仅回环 + 可选外出线路，配对/E2EE/隧道降为“连电脑时可选”。
- 上游 v0.5.183 仓库已含 `host.js`、`cordis.mobile-host.yml` 等无头移动宿主资产，但**不包含**：本地 Node 引擎 AAR/rootfs/伴生件构建、Android Provider 接缝、双 edition 仲裁、`runtimeClosureHash` 等。
- 当前本仓库 APK：`0.5.6` 为远程客户端 + tsnet AAR + werift P2P，无内置 Node 引擎。Release 约 61.8 MB；M4 将新增引擎/闭包体积与加载方式。
- 增补条文明确要求提前登记渠道风险：Android 14+ 动态加载文件必须只读；远程来源 DCL 有 Play 政策风险；targetSdk 高等级 W^X 可能阻断 fork+exec 内置运行时（Node 类应用可能只能侧载/企业分发）；jitless 无 WebAssembly；execve 受签名域管辖。

## 考虑的方案

| 方案 | 描述 | 评估 |
|---|---|---|
| A. 单 APK 内嵌 Node 引擎 AAR/rootfs/伴生件 | 按 §6 形态：`android:process=":bg"` 前台服务启动精简 Host，Provider 替换 `ctx.fs`/`ctx.subprocess` | **目标方向**；需先验证构建/体积/分发/安全约束 |
| B. 本地 edition 走独立 APK/插件包 | 宿主运行时与远程客户端分包，桌面/手机分别分发 | 可能降低主 APK 体积与 DCL 风险，但与“同一 APK/同一 releaseId/本地页面”目标不完全一致；需评估是否允许 |
| C. 仅保留远程 edition | 不实现本地 Host | 与增补 §6/用户决定冲突，不采用 |
| D. 仅做临时 POC Provider | `SandboxProvider` 临时挂 Android，`enforcement=partial` | 允许作为 M4 过渡/证明，但不得成为最终形态；必须有到期迁移项 |

## 决策（已采纳）

1. **目标形态**：按方案 A 推进（单 APK 内嵌 Node 引擎 AAR/rootfs/伴生件 + `:bg` 前台服务 + Android Provider），M4-01 先做可复现可行性 spike；未通过不得承诺渠道/发布日期。方案 B/C/D 不采用（D 仅可作为 POC 过渡且必须有到期迁移项）。
2. **执行世界**：按增补 §6.3“A 收编 B”：`ctx.fs` + `ctx.subprocess` 整组换 Android Provider；`ctx.sandbox` 不挂载或仅策略声明；不叠加 Node 内第二层沙箱；Android UID DAC/SELinux/seccomp/分区存储为唯一真实边界；POC `SandboxProvider` 仅临时且 `enforcement=partial`、`provider=poc`、审计、UI 权限档、到期迁移项。
3. **配置与授信**：
   - 显式注入 `DSH_HOME`、`DSH_CORDIS_CONFIG`、`DSH_SESSION_ROOT`（/`DSH_CWD`）；缺任一失败并给可操作错误，不偷读 `~/.dsh`、不静默回退。
   - 引擎 stdout launch token 仅门卫单跳换 `authorizeIndex` → 签名 Cookie；不写 APK 静态资源/二维码/日志/诊断包/审计。
   - 本地回环 HTTP 刻意不设 Secure；外出补 Secure 且 Cookie `Path` 绑定 `basePath`；本地回环与自举 ingress 分端口/分 authority/分 Cookie Path。
4. **双 edition 与生命周期**：
   - `activeEdition ∈ {remote, local}` + `instanceId` 双键；同时只有一个 active；线路/pending/快照/缓存按 active 键取，切换显式并走 L2 握手，不合并；深链带 `edition` 不匹配回落列表。
   - 引擎在 `:bg` 前台服务；LMK/强停由显式用户动作或前台返回重启，不新增后台常驻轮询；会话 JSONL 在 `DSH_SESSION_ROOT`，重启只重建 durable event，jobs 不重建；覆盖安装缓存版本化 + 双键，session root 不清空不迁移错位；清数据/卸载即丢并提供导出。
5. **发布与闭包**：
   - 新增交付物 Node 引擎 AAR/rootfs.bundle/构建期自签名伴生件/ABI 声明与 APK 同一 `releaseId`；`runtimeClosureHash` 成为 manifest 字段；闭包变更必须新 `releaseId`、不走热更；伴生件缺失硬失败。
   - 本地 edition 内部同包版本一致，skew 退化为 edition 切换兼容；共同发布列车的 APK 渠道倾斜仍按 §4.10.3 处理，二者不互推。
6. **渠道决策**：M4-01 可行性报告后确定分发渠道；默认优先侧载/企业分发以满足只读加载与 W^X 约束，应用商店仅在同等等级验证通过后考虑；渠道未定前不声明可用渠道，不降级为无认证回环。

## 影响与验收

- **前置**：M4-01 构建/体积/加载/设备兼容性 spike；安全审计（只读加载/文件权限/临时目录/日志脱敏）；许可证清单（Node 与伴生件）。
- **验收/证据**：X7–X18、X24、X36、J17–J20；§10 门禁 ⑦ 本地 edition 真机矩阵（引擎冷启动、伴生件缺失、SAF 目录、Provider coherence、LMK、双 edition 切换/覆盖安装/清数据/卸载重装）。
- **风险与待决**：APK 体积/构建时间、NDK/AGP/Flutter 兼容、W^X/动态加载/商店政策、Node 引擎版本升级、内存与后台存活、ABI 支持范围、本地 Host 与远程 client 同包构建复杂度；M4-01 结果决定是否需调整范围。

## 变更记录

| 日期 | 变更 |
|---|---|
| 2026-12-16 | 草案：确认目标方向 A，列出 B/C/D 评估与前置可行性门禁；渠道与构建方案待验证后确认 |
| 2026-12-16 | 已采纳：方案 A 为目标；渠道默认优先侧载/企业分发，M4-01 可行性门禁约束实施与声明 |
