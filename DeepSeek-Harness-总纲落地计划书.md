# DeepSeek Harness 总纲落地计划书

> **状态**：执行中（2026-12-16）
> **依据**：[`DeepSeek-Harness-插件与APK总体规格书.md`](DeepSeek-Harness-插件与APK总体规格书.md)（v1.01，唯一总纲）
> **基线提交**：`34596101`（0.5.0 代码与契约）、`b11a1f32`（总纲与文档整理）；应用 `0.5.0 (7)`
> **目标**：把总纲的每一条约束落到代码、契约、测试与发布门禁，并用可复现命令验收；未实现项明确标注，不伪装完成。

---

## 0. 落地范围与原则

1. **总纲为准**：任何实现与本文/总纲冲突时，以总纲为准；专项历史文档仅作参考。
2. **已拍板不重开**：独立 `host-plugin`（不做薄 fork / `lib/mobile-v2` / v1 共存）、保留桌面配对/设备面板、v2-only。
3. **不新增权限与原生依赖**：不改 E2EE / Keystore / 签名 / `applicationId` 边界。
4. **小步可验证**：每项工作有对应代码位置与验证命令；无法完成的进入“待办/延后”，不写成已通过。

---

## 1. 工作流与现状

| 工作流 | 总纲章节 | 验收内容 | 当前状态 |
|---|---|---|---|
| W1 文档治理与总纲 | §0/§8 | 总纲、对齐整理、文档索引、历史文档状态、无个人信息 | ✅ 已完成（本轮补个人账号链接清理与 README 索引） |
| W2 宿主插件合规 | §3 | bundle 元数据、配置校验、`/api/mobile/v2`、能力位、安全边界、线路与配对、插件内容、桌面面板 | ✅ 已落地（`host-plugin/`，144 测试） |
| W3 契约同步 | §3.3/§5 | `PROTOCOL.md`、`openapi.yaml`、事件 schema、夹具、`validate.py` | ✅ 已同步（含 `lines.stable`） |
| W4 APK 与连接稳定性 | §4 | v2 E2EE、四层连接、状态机、`ConnectionDock`/`DockSheet`、布局 v1.1、功能集 | ✅ 已落地（Flutter 206 测试 / 12 golden；Kotlin 单测 + lint） |
| W5 门禁与发布 | §4.4/§6 | contract / host / Flutter / Android 全量门禁；release 签名与 `DSH_SOURCE_URL` 核验 | ✅ 门禁通过；0.5.0 release 构建与发布待执行 |
| W6 发布列车 | §6 | `releaseId`、manifest、`skewBudget`、整列回滚、F/A/J 门禁 | ⏸ P2 候选（评估结论不纳入本期） |

---

## 2. 里程碑与执行结果

### M1 文档基线固化（已完成）
- 总纲入库并生效：`DeepSeek-Harness-插件与APK总体规格书.md`；对齐记录：`DeepSeek-Harness-总体规格书对齐整理.md`。
- README 文档索引置顶总纲与对齐整理；历史文档（0.4.0/0.5.0/移动端方案 v1/v2/界面 v3/插件集成 v4）已标注状态。
- 个人信息清理：移除历史方案中的个人 GitHub 账号链接，改用占位说明。
- 验证：全仓已跟踪文件扫描个人账号、家目录路径、token/私钥特征串无命中。

### M2 宿主插件合规（已完成）
- 元数据与保护：DSH bundle（`dsh.bundle.patch`、`dsh.client`、`exports["./client"]`、`locale`、`icon`）、网关自身 `protected`/`readOnly`、关闭请求 409。
- 配置校验：`basePath`、`instanceId`、`features`、`limits`、`discovery`、`rtc`、`ingress`、`cloudflare`（`tokenFile`/`edgeIpVersion`/`protocol`）、`pluginContent`、`webUi`。
- 能力协商：`/capabilities` 输出 `proto/contract/features/limits/host/bff/lines/webUi`；`connectionSummary`、`rehandshake`、`pluginGroups` 未启用时返回 `409 capability-disabled`。
- 线路与配对：Cloudflare named/quick、ingress、mDNS、RTC；线路带 `stable`（quick 为 `false`），`pairingUrls()` 排除 `stable === false` 与 `*.trycloudflare.com`。
- 幂等与并发：`Idempotency-Key` 5 分钟内存去重；插件 `expectedRevision` → `409 stale-revision`；`audit.jsonl`（0600）脱敏审计。
- 面板：`/api/mobile-gateway/panel/*` 本地来源守卫；`status`/`pairing`/`devices`/`devices/{id}` 端点；不返回 token/设备密钥。
- 验证：`cd host-plugin && npm test` → 144/144 通过。

### M3 契约与 APK 合规（已完成）
- 契约：`contract/PROTOCOL.md` 补 `lines` 与 `stable` 规则；`openapi.yaml` 补 `Capabilities.lines` schema；`validate.py` 通过。
- 连接与安全：v2 信封 + 每请求签名 + AES-256-GCM；`ConnectionSummary`/`ConnectionLine` Kotlin 派生；重连退避、baseline 15s、心跳/看门狗、单调时钟、重握手 30s 节流。
- P2P 隧道：HTTPS 线路通过逻辑 origin 走 HTTP 隧道（不发 `CONNECT`），启用前健康探测，失败回退直连。
- UI 布局 v1.1：两级三极、`ConnectionDock`/`DockSheet`、左右 overlay 面板、全屏“这台电脑”/“设置”、会话配置条、插件状态分组。
- 验证：Flutter `analyze` 0 issue，`flutter test` 206/206；12 golden 通过。

### M4 全量门禁（已完成）
运行命令与结果（2026-12-16）：

```sh
cd contract && python3 validate.py                 # contract fixtures OK
cd host-plugin && npm test                         # 144/144 pass
cd flutter_ui && flutter analyze && flutter test   # 0 issue；206/206 pass
source tools/env.sh
cd android && ./gradlew :core:model:testDebugUnitTest \
  :core:net:testDebugUnitTest :app:testDebugUnitTest \
  :app:lintDebug -PskipDependencyChecks=true       # BUILD SUCCESSFUL
```

### M5 交付与发布（待执行）
- [ ] 构建 0.5.0 release APK（生产签名、`DSH_SOURCE_URL` 注入、`apksigner`/`zipalign`/ABI/体积核验）——需签名密钥与明确发布指令。
- [ ] 生成 0.5.0 发布记录/资产（如需要同步 GitHub Release）。
- [ ] 在 WSL/真机验收 0.5.0（如需要）。

### M6 发布列车（延后）
- 结论见总纲 §6：不纳入本期，保留 P2 候选；触发条件为未来多端/多宿主同批发布或强耦合整批迁移。

---

## 3. 变更记录

| 日期 | 变更 |
|---|---|
| 2026-12-16 | 初稿：总纲落地工作流、已完成项、门禁结果与待执行发布项 |
