# DeepSeek Harness 总纲落地计划书

> **状态**：计划稿（2026-12-16），待执行发布收尾与后续候选决策
> **依据**：[`DeepSeek-Harness-插件与APK总体规格书.md`](DeepSeek-Harness-插件与APK总体规格书.md)（v1.01，唯一总纲）
> **对齐记录**：[`DeepSeek-Harness-总体规格书对齐整理.md`](DeepSeek-Harness-总体规格书对齐整理.md)（D1/D2/D3 拍板与差距矩阵）
> **当前基线**：应用 `0.5.0 (7)`；提交 `34596101`（0.5.0 代码/契约）、`b11a1f32`（总纲与文档整理）、`bad26586`（落地计划书与文档清理）
> **计划周期**：0.5.0 发布收尾（本轮）→ 0.5.x 总纲固化 → 0.6.0 候选评估（触发制）

---

## 0. 一页结论

1. **总纲的架构性决策已落地**：独立 `host-plugin/`、v2-only、保留桌面配对/设备面板、Cordis `ctx.effect` 生命周期；薄 fork / `lib/mobile-v2/` / v1 共存 / `adopt()` 四门均明确不采用。
2. **总纲的功能与契约项已实现并通过门禁**：宿主 144 测试、契约夹具、Flutter 206 测试 / 12 golden、Kotlin 单测 + lint 全通过；`stable` 线路字段与 quick URL 排除已同步到代码、契约与文档。
3. **本轮计划只剩两件必做**：M2 完成 `0.5.0` release APK 构建/核验/发布；M3 发布后回填文档与发布记录、保持 CI 绿。
4. **发布列车按评估结论不纳入本期**，作为 0.6.0 候选池（P2）；只有出现多端/多宿主同批发布或强耦合整批迁移需求时才立项。

---

## 1. 计划边界

### 1.1 依据与已定决策

| 依据 | 内容 |
|---|---|
| 总纲 v1.01 | 唯一权威：宿主插件、APK、协议、面板、线路、连接状态机、发布门禁 |
| D1 | 保留独立 `host-plugin`（`dsh-mobile-gateway`），不迁移薄 fork |
| D2 | 保留桌面配对/设备管理面板（`/api/mobile-gateway/panel/*`） |
| D3 | 以总纲为项目新总纲，历史方案降为阶段记录/参考 |
| 发布列车评估 | 不纳入 0.5.0 本期，保留 P2 候选（总纲 §6） |

### 1.2 明确不做

- 不 fork 上游 `dsh-outer-link`，不引入 `lib/mobile-v2/`、不恢复 v1 路由、不做 `adopt()`/蓝绿分派。
- 不撤销桌面配对/设备管理面板，不切换到“仅 localOnly Web + CLI”。
- 不改 E2EE / Keystore / 签名 / `applicationId`；不新增 Android 权限或原生第三方依赖。
- 不新增终端流式输出、系统 PiP、iOS 客户端等总纲非目标项。
- 本期不实现发布列车。

---

## 2. 工作分解（WBS）

### 2.1 已完成工作包（验收记录）

| ID | 工作包 | 总纲依据 | 交付与验证 | 状态 |
|---|---|---|---|---|
| WP1 | 文档基线与总纲固化 | §0/§8 | 总纲 v1.01、对齐整理、README 索引、历史文档状态标注、个人信息清理 | ✅ 完成 |
| WP2 | 宿主插件合规 | §3 | 独立 bundle 元数据、配置校验、`/api/mobile/v2`、能力协商、安全边界、会话/插件内容、桌面面板、幂等/审计/乐观锁 | ✅ 完成；`host-plugin` 144 测试 |
| WP3 | 契约与夹具同步 | §3.3/§5 | `PROTOCOL.md`、`openapi.yaml`（含 `Capabilities.lines.stable`）、事件 schema、夹具、`validate.py` | ✅ 完成 |
| WP4 | 线路与 P2P 加固 | §3.5 | Cloudflare quick/named、ingress、mDNS、RTC；`stable` 标记与 `pairingUrls()` 排除 quick/trycloudflare；P2P HTTPS 逻辑 origin + 健康探测回退直连 | ✅ 完成 |
| WP5 | APK 连接与界面 | §4.2/§4.2.1/§4.3 | 四层连接、状态机、退避/看门狗、重握手、`ConnectionSummary`/`ConnectionLine`、`ConnectionDock`/`DockSheet`、布局 v1.1 | ✅ 完成；Flutter 206 测试 / 12 golden |
| WP6 | 全量门禁 | §4.4 | contract / host / Flutter analyze+test / Android 单测 + lint 全部通过 | ✅ 完成（2026-12-16） |

### 2.2 本轮待执行工作包

| ID | 工作包 | 总纲依据 | 工作内容 | 交付物 | 验收 | 估算 |
|---|---|---|---|---|---|---|
| WP7 | 0.5.0 Release 构建与核验 | §4.4 | 注入 `DSH_SOURCE_URL` 构建 arm64 release APK；核验版本/ABI/签名/zipalign/体积/SHA-256 | `app-release.apk` 与核验记录 | 版本 `0.5.0 (7)`；v2+v3 签名；`zipalign -c -P 16 4` 通过；源地址存在于产物；SHA 记录 | 0.5 人日 |
| WP8 | 0.5.0 发布与记录 | §4.4/§6 | 创建 GitHub Release 资产（对外发布需确认）；更新开发文档发布记录、README 版本信息 | Release 资产 + 文档记录 | 资产 SHA 与本地一致；README/APK 文档版本与日期同步 | 0.5 人日 |
| WP9 | 发布后回归与 CI 观察 | §4.4 | 推送后确认 CI（contract/host/Flutter/Android）为绿；检查工作区干净、无密钥/个人信息误入 | CI 运行结果 | 最新提交 CI 通过；`git status` 干净 | 0.25 人日 |

### 2.3 后续候选池（触发制，不在本轮排期）

| ID | 候选 | 触发条件 | 评估要点 | 优先级 |
|---|---|---|---|---|
| BL1 | 发布列车（`releaseId`/manifest/`skewBudget`/整列回滚/F/A/J 门禁） | 多端或多宿主同批发布、或出现必须整批回滚的强耦合迁移 | 需要发布编排、批次状态存储、兼容矩阵与新门禁；当前独立版本 + 契约协商已覆盖主要风险 | P2 |
| BL2 | 本地 Web 面板 / CLI 配对入口 | 主人需要在无桌面壳环境管理设备，且桌面面板不可用 | 复用 `/api/mobile-gateway/panel/*` 与本地来源守卫；不替代现有桌面面板 | P3 |
| BL3 | 契约废弃字段清理与自动化兼容矩阵 | 累计 ≥2 个契约版本需要移除旧字段 | 按 `PROTOCOL.md` “删除前保留 ≥1 个发布周期”执行；扩展夹具双向校验 | P3 |

---

## 3. 里程碑与执行顺序

### M0 基线确认（✅ 2026-12-16）
- 提交 `34596101`、`b11a1f32`、`bad26586` 已落库；工作区干净。
- 全量门禁通过（见 §4）。

### M1 总纲合规验收（✅ 2026-12-16）
- 按总纲 §3–§5 核对实现：独立插件、桌面面板、v2-only、`ctx.effect` 生命周期、`stable` 线路、连接状态机与布局 v1.1。
- 总纲 §7 差距表：G6 已修、G7 已澄清、G8 文档基线已刷新、G9 延后。

### M2 0.5.0 Release 构建与发布（⏳ 待执行）
1. 构建：
   ```sh
   source tools/env.sh
   DEF=$(printf %s 'DSH_SOURCE_URL=<public-source-url>' | base64 -w0)
   ./tools/build-android.sh :app:assembleRelease -Pdart-defines="$DEF"
   ```
   - 使用仓库外生产签名配置；不在文档/仓库写真实账号或密钥。
2. 核验：
   - `aapt2 dump badging`：`versionName=0.5.0`、`versionCode=7`、`arm64-v8a`；
   - `apksigner verify --print-certs`：v2+v3；
   - `zipalign -c -P 16 4` 通过；记录体积与 APK SHA-256；
   - 确认 `libapp.so` 含注入源地址、不含测试凭据。
3. 发布（需用户明确确认对外动作）：
   - 创建/更新 GitHub Release，上传规范命名资产 `dsh-mobile-0.5.0-arm64-v8a.apk`；
   - 校验远端资产 SHA 与本地一致；tag 指向发布提交。
4. 验收：资产可下载、SHA 一致、版本号与 ABI 正确、签名方案 v2+v3。

### M3 发布后固化（⏳ 依赖 M2）
- 回填 `DeepSeek-Harness-APK开发文档.md` 与 README 的发布记录（版本、体积、SHA、日期），不写个人账号；
- 推送后确认 CI 四个 job 通过；
- 将总纲/计划书状态更新为已发布；保持工作区干净。

### M4 下一版本立项（触发制）
- 默认不启动新功能开发；仅当出现 BL1–BL3 触发条件时，按总纲 §6 评估后再写下一版方案。
- 任何新条目必须先更新总纲相关章节与差距表，再进入计划书。

---

## 4. 验收门禁

每次改动提交前执行（2026-12-16 已全部通过）：

```sh
cd contract && python3 validate.py                 # contract fixtures OK
cd host-plugin && npm test                         # 144/144 pass
cd flutter_ui && flutter analyze && flutter test   # 0 issue；206/206 pass
source tools/env.sh
cd android && ./gradlew :core:model:testDebugUnitTest \
  :core:net:testDebugUnitTest :app:testDebugUnitTest \
  :app:lintDebug -PskipDependencyChecks=true       # BUILD SUCCESSFUL
```

安全与卫生门禁：
- 已跟踪文件与新增文档不含个人账号、家目录路径、token、设备凭据、私钥；
- 配对二维码只含稳定线路（`stable !== false` 且非 `*.trycloudflare.com`）；
- 面板路由不返回 token/设备密钥；release 构建不改变 E2EE/Keystore 边界。

---

## 5. 风险与应对

| 风险 | 影响 | 应对 |
|---|---|---|
| Release 源地址注入错误或缺失 | 违反 AGPL 对应源码要求 | 构建前显式设置 `DSH_SOURCE_URL` 并检查产物；不在源码中写默认值 |
| 签名密钥/环境变量缺失 | 无法产出可覆盖安装的 release | 先确认 `android/keystore.properties` 或 `DSH_RELEASE_*` 在仓库外可用；缺则阻塞并说明 |
| 发布资产 SHA 不一致 | 用户下载到错误产物 | 上传前后分别计算 SHA-256 并比对；文档记录 |
| 文档基线再次漂移 | 规格与实现不一致 | 每次发布回填版本/测试数字；以总纲为唯一权威 |
| 发布列车范围膨胀 | 拖慢当前发布 | 本期按 §6 评估结论延后，仅触发时立项 |

---

## 6. 前置条件与待确认

1. **M2 构建**：确认生产签名配置可用；注入的 `DSH_SOURCE_URL` 使用公开发布仓库地址（构建参数注入，不写入源码/文档中的个人账号）。
2. **M2 发布**：创建 GitHub Release 与推送属于对外动作，执行前需再次确认。
3. **BL1 发布列车**：保持延后，除非出现触发条件。

---

## 7. 变更记录

| 日期 | 变更 |
|---|---|
| 2026-12-16 | 初稿：按总纲 v1.01 重写为 WBS/M1–M4/门禁/风险/候选池的落地计划书；M0–M1 标记完成，M2–M3 待执行 |
