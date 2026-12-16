# DeepSeek Harness 总纲落地计划书

> **状态**：持续迭代（2026-12-16）：M0–M3 已完成；原 0.6 轨道并入 `0.5.x`，P-01/P-02/P-03 已立项
> **依据**：[`DeepSeek-Harness-插件与APK总体规格书.md`](DeepSeek-Harness-插件与APK总体规格书.md)（v1.02，唯一总纲）
> **对齐记录**：[`DeepSeek-Harness-总体规格书对齐整理.md`](DeepSeek-Harness-总体规格书对齐整理.md)（D1/D2/D3 拍板与差距矩阵）
> **立项文档**：[`DeepSeek-Harness-后续迭代立项书.md`](DeepSeek-Harness-后续迭代立项书.md)（W1–W11 与 P-01–P-03）
> **当前基线**：应用 `0.5.4 (10)`（源码已升版并本地构建核验；0.5.0 为已发布 tag `v0.5.0`）；提交 `34596101`（0.5.0 代码/契约）、`b11a1f32`、`bad26586`、`cba8e1f7`、`25498a4c`、`c862091a`（0.5.1 稳定性探针与矩阵）、`14844db4`（0.5.2 身份持久化与 CI 门禁）、`5dbd9072`（0.5.3 矩阵口径与夹具）；0.5.3 变更见 §7.3，0.5.4 见 §7.4
> **计划周期**：0.5.0 发布收尾（已完成）→ 0.5.x 迭代序列（0.5.1 工具闭环、0.5.2 身份持久化与 CI 门禁、0.5.3 矩阵口径与夹具、0.5.4 发布核验与本地 CLI 面板）→ 后续 W1–W11 与 P-01–P-03 按 `0.5.x` 排期；版本号默认只在 `0.5.x` 内递增，除非用户明确指定版本序列

---

## 0. 一页结论

1. **总纲的架构性决策已落地**：独立 `host-plugin/`、v2-only、保留桌面配对/设备面板、Cordis `ctx.effect` 生命周期；薄 fork / `lib/mobile-v2/` / v1 共存 / `adopt()` 四门均明确不采用。
2. **总纲的功能与契约项已实现并通过门禁**：宿主 145 测试、契约夹具、Flutter 206 测试 / 12 golden、Kotlin 单测 + lint 全通过；`stable` 线路字段与 quick URL 排除已同步到代码、契约与文档。
3. **0.5.0 发布收尾已完成**：M2 完成 `0.5.0` release APK 构建/核验/发布（`dsh-mobile-0.5.0-arm64-v8a.apk`，SHA-256 `e708f8db…`，tag `v0.5.0`）；M3 已回填发布记录、CI `cba8e1f7` 通过、归档 12 份历史文档并刷新现行基线。
4. **后续路线已调整（2026-12-16）**：原 0.6.0 轨道全部并入 `0.5.x` 迭代序列；原未立项 BL1–BL3 正式立项为 P-01 发布列车、P-02 本地 Web/CLI 面板、P-03 契约兼容矩阵，见立项书。

---

## 1. 计划边界

### 1.1 依据与已定决策

| 依据 | 内容 |
|---|---|
| 总纲 v1.02 | 唯一权威：宿主插件、APK、协议、面板、线路、连接状态机、发布门禁 |
| D1 | 保留独立 `host-plugin`（`dsh-mobile-gateway`），不迁移薄 fork |
| D2 | 保留桌面配对/设备管理面板（`/api/mobile-gateway/panel/*`） |
| D3 | 以总纲为项目新总纲，历史方案降为阶段记录/参考 |
| 2026-12-16 用户指示 | 原 0.6 轨道并入 `0.5.x` 做；未立项的 P-01/P-02/P-03 开始立项；版本默认只在 0.5.x 递增 |
| 发布列车 | 已立项 P-01，纳入 0.5.x 分阶段交付（总纲 §6、立项书） |

### 1.2 明确不做

- 不 fork 上游 `dsh-outer-link`，不引入 `lib/mobile-v2/`、不恢复 v1 路由、不做 `adopt()`/蓝绿分派。
- 不撤销桌面配对/设备管理面板，不切换到“仅 localOnly Web + CLI”。
- 不改 E2EE / Keystore / 签名 / `applicationId`；不新增 Android 权限或原生第三方依赖。
- 不新增系统 PiP、iOS 客户端等总纲非目标项；终端流式输出已从“非目标”调整为 W9 待排期能力。
- 发布列车作为 P-01 立项推进，但不得以发布列车名义阻塞现有 `0.5.x` 独立发布。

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

### 2.2 本轮工作包与执行结果

| ID | 工作包 | 总纲依据 | 交付物 | 验收结果 | 状态 |
|---|---|---|---|---|---|
| WP7 | 0.5.0 Release 构建与核验 | §4.4 | `app-release.apk` 与核验记录 | 版本 `0.5.0 (7)`；仅 `arm64-v8a`；v2+v3 签名；`zipalign -c -P 16 4` 通过；`libapp.so` 含注入源地址；大小 64,845,038 B；SHA-256 `e708f8dbf417894c142e5a6c626c49a2d3cc0dfc24af4d86fac4e2d68403ceb8` | ✅ 完成 |
| WP8 | 0.5.0 发布与记录 | §4.4/§6 | GitHub Release 资产 + 文档记录 | `dsh-mobile-0.5.0-arm64-v8a.apk` 已上传 tag `v0.5.0`；远端下载 SHA-256 与本地一致；APK 开发文档已回填发布记录 | ✅ 完成 |
| WP9 | 发布后回归与 CI 观察 | §4.4 | CI 运行结果 + 清洁工作区 | 最新提交 `cba8e1f7` 的 CI（contract/host/Flutter/Android）通过；历史文档归档至 `docs/archive/`；无密钥/个人信息误入 | ✅ 完成 |

### 2.3 已立项项目（原未立项候选，全部纳入 0.5.x）

| ID | 项目 | 原候选 | 目标/范围 | 状态 |
|---|---|---|---|---|
| P-01 | 发布列车（`releaseId`/manifest/`skewBudget`/整列回滚/F/A/J 门禁） | BL1 | 可选发布编排与离线 manifest/兼容矩阵校验；不替代现有独立发布 | 已立项，待排期（0.5.x） |
| P-02 | 本地 Web / CLI 面板 | BL2 | 复用 `/api/mobile-gateway/panel/*` 与本地来源守卫；不替代桌面面板；阶段 1 `tools/panel.mjs` | 已立项，0.5.4 启动 |
| P-03 | 契约废弃字段清理与自动化兼容矩阵 | BL3 | 固化删除前 ≥1 发布周期规则；扩展夹具双向校验与 CI | 已立项，待排期（0.5.x） |

原 0.6.0 轨道的 W1–W11 也全部并入 `0.5.x`，映射与说明见 [`DeepSeek-Harness-后续迭代立项书.md`](DeepSeek-Harness-后续迭代立项书.md)。

---

## 3. 里程碑与执行顺序

### M0 基线确认（✅ 2026-12-16）
- 提交 `34596101`、`b11a1f32`、`bad26586` 已落库；工作区干净。
- 全量门禁通过（见 §4）。

### M1 总纲合规验收（✅ 2026-12-16）
- 按总纲 §3–§5 核对实现：独立插件、桌面面板、v2-only、`ctx.effect` 生命周期、`stable` 线路、连接状态机与布局 v1.1。
- 总纲 §7 差距表：G6 已修、G7 已澄清、G8 文档基线已刷新、G9 延后。

### M2 0.5.0 Release 构建与发布（✅ 2026-12-16）

1. 构建：`source tools/env.sh` 后以 base64 `-Pdart-defines` 注入 `DSH_SOURCE_URL`，执行 `./tools/build-android.sh :app:assembleRelease` 成功（`BUILD SUCCESSFUL`）；使用仓库外生产签名配置。
2. 核验结果：
   - `aapt2 dump badging`：`versionName=0.5.0`、`versionCode=7`、`minSdk 26/targetSdk 36`、`arm64-v8a`；
   - `apksigner verify --print-certs`：APK Signature Scheme **v2 + v3** 通过；证书 SHA-256 `9fe8eb77cc85434b61831e329770e92cbd7f73967068bd9d9e192daf63580498`；
   - `zipalign -c -P 16 4` 通过；APK 大小 **64,845,038 B**，SHA-256 **`e708f8dbf417894c142e5a6c626c49a2d3cc0dfc24af4d86fac4e2d68403ceb8`**；
   - `libapp.so` 含注入源地址字符串。
3. 发布：已创建 GitHub Release **`v0.5.0`**，上传资产 `dsh-mobile-0.5.0-arm64-v8a.apk`；tag `v0.5.0` 指向发布提交；远端下载复核 SHA-256 与本地一致。

### M3 发布后固化（✅ 2026-12-16）
- 已回填 `DeepSeek-Harness-APK开发文档.md` 的 0.5.0 验收/发布记录；现行文档版本/测试基线刷新为 `0.5.0 (7)`、Flutter 206、宿主 144。
- 历史文档归档从 11 份扩展至 12 份（含旧插件开发文档），全部相对链接检查 0 断链。
- 推送后 CI（`cba8e1f7`）四个 job 通过；总纲/计划书状态已更新。

### M4 后续迭代（0.5.x，持续）
- 按用户 2026-12-16 指示：原 0.6 轨道拆为 W1–W11 并入 0.5.x；BL1–BL3 立项为 P-01/P-02/P-03。
- 0.5.4 首先启动 W10 发布自动核验（`tools/verify-release.sh`）与 P-02 阶段 1（`tools/panel.mjs`）。
- 任何新条目必须先更新总纲相关章节与差距表，再进入计划书与立项书；后续版本继续使用 `0.5.x`，除非用户明确指定版本号。

---

## 4. 验收门禁

每次改动提交前执行（2026-12-16 已全部通过）：

```sh
cd contract && python3 validate.py                 # contract fixtures OK
cd host-plugin && npm test                         # 145/145 pass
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
| 发布列车范围膨胀 | 拖慢当前发布 | P-01 以可选、离线 manifest 校验优先小步交付，不阻塞现有 `0.5.x` 独立发布 |

---

## 6. 前置条件与确认记录

1. **M2 构建**：生产签名配置可用；`DSH_SOURCE_URL` 通过构建参数注入，不写入源码/文档中的个人账号。
2. **M2 发布**：对外发布已获用户明确确认后执行（GitHub Release `v0.5.0`）。
3. **P-01 发布列车**：按用户 2026-12-16 指示已立项，纳入 `0.5.x` 分阶段推进；后续对 GitHub Release 资产上传仍需逐次明确确认。

---

## 7. 文档驱动迭代决策（2026-12-16）

**原则**：总纲是唯一权威；专项文档只约束其覆盖范围；归档文档不再产生迭代项。每轮迭代先由文档中的“未验证/未实现/已知限制/后续路线”抽取候选，再定版本与范围。

| 来源文档 | 抽取到的后续项 | 迭代轨道 |
|---|---|---|
| 总纲 §6、对齐整理 | 发布列车、本地 Web/CLI 面板、契约废弃字段自动化兼容矩阵 | 已立项 P-01/P-02/P-03，纳入 `0.5.x`（立项书） |
| `0.5.0连接稳定性与工程硬化方案`、`完整开发文档` | 验收清单未落盘执行；`tools/stability_probe.mjs` / `stability_matrix.sh` 缺失；审批 `always` 规则、状态推送节流未做 | 0.5.1 工具闭环已完成；其余并入 `0.5.x` W1 连接生产化 |
| `完整开发文档`、`APK开发文档` | 真机/模拟器手动验收未做；P2P ICE restart/弱网/DTLS/背压；终端流式；应用内更新；`.debug` 包名；平板/多语言；发布自动化 | 0.5.1 补验收项持续；P2P→W2、客户端工程→W9、发布自动化→0.5.4 W10 |
| `host-plugin/README` | 队列 `updateQueue`/steer、作用域细化+审计、LAN 零接触配对、弱网缺口修复验证、`deviceKey` 静态加密、`remote-access`、事件日志、计划时间线 | 并入 `0.5.x`：W4/W5/W6/W3/W7/W8 |
| 0.5.1 证据与 CI 缺口 | 稳定性工具检查未进 CI；宿主自动 `instanceId` 重启变化 | **0.5.2 补丁：CI 门禁 + 宿主身份持久化（已完成）** |
| `contract/PROTOCOL` | `queue` / `push` 保留路径、`always` 审批规则未定义 | 并入 `0.5.x` W4/W1，依赖宿主插件能力 |
| `界面布局重构方案-v1.1`、`手机端美化开发文档` | 布局已稳定；明确不做大屏两栏；lucide 试点未定 | 暂不启动 UI 迭代 |
| `docs/archive/` | 历史归档，仅追溯 | 不迭代 |

### 7.1 0.5.1 验证与工具闭环（已完成）

- [x] 新增 `tools/stability_probe.mjs`：复用宿主 E2EE 实现，提供 `check` / `watch` / `stream`，输出脱敏 JSON；TLS 使用系统信任，凭据不打印。
- [x] 新增 `tools/stability_matrix.sh`：编排 wifi / gap / restart / sleep 四场景，落盘每场景 JSON 与 `summary.json`；无设备、无凭证或未执行场景写 `skipped: true, pass: false`。
- [x] 脚本语法检查（`node --check`、`bash -n`）与无凭证跳过路径验证通过。
- [x] 在本地 WSL `mobile-dev` 宿主运行四场景并落盘证据：`docs/evidence/0.5.1/`（`gap`、`restart` pass；`wifi` 无 adb 设备 skipped；`sleep` 手工项 skipped；`duplicateEvents=0`，`summary.json` 记录 `passed=2 failed=0 skipped=2`）。
- [ ] 按 0.5.0 验收清单执行真机/模拟器相关项（wifi 切换、合盖休眠、覆盖安装 0.4.0→0.5.0、arm64 真机冒烟）；当前自动化门禁已通过，设备项待补。
- [x] 更新 0.5.0 方案、README 的工具用法与证据记录。

**完成标准**：四场景均有可追溯 JSON（通过或明确 `skipped`），不存在“未执行写成通过”；文档不再引用缺失工具；如产生代码修复则随 0.5.1 发布。本轮未产生应用/宿主代码修复，暂不单独发布 0.5.1 APK。

### 7.2 当前启动：0.5.2 补丁（0.6 延后）

- [x] 宿主 `instanceId` 持久化：未显式配置时首次生成 8 位实例号并原子写入 `$DSH_HOME/storages/dsh-mobile-gateway/instance.json`（0600），重启复用；显式配置优先且不读写该文件；新增宿主测试（145/145）。
- [x] `tools/pair.mjs new` 省略 `--instance` 时读取当前 `DSH_HOME` 的持久化实例号，显式参数仍优先。
- [x] CI `host` job 增加稳定性工具语法检查（`node --check`、`bash -n`）与无凭据矩阵跳过路径断言（四场景均 `skipped: true`/`pass: false`）。
- [x] 版本升至 `0.5.2 (8)`，同步 README/总纲/完整开发文档/APK 文档/计划书；0.6.0 轨道（连接生产化、宿主增强、客户端与发布工程）继续延后。
- [x] 本地 `0.5.2 (8)` release 构建核验并回填 APK 文档：版本/ABI v2+v3 签名、zipalign、源码地址注入与 SHA-256（`f83f5bde…`）全部通过；成果 64,845,038 B。
- [ ] tag `v0.5.2` 与 GitHub Release 资产上传（对外发布需用户明确确认后执行）。

### 7.3 当前启动：0.5.3 稳定性矩阵口径与夹具

- [x] 修正 `wifi` 场景口径：移除会把手机 adb 飞行模式误用于宿主侧探针的自动分支；改为显式 `--wifi-cmd`（在探针客户端侧制造网络切换），未提供时写 `skipped` 并说明原因。
- [x] 收紧四场景通过条件：`gap` 要求 `connections>=2`、`duplicateEvents/duplicateApprovals==0`、重连后游标最后状态为 `fresh`、观测到 `baselineMs`；watch 类场景要求 `recoveryMs` 与 `baselineMs` 均非空；命令失败保留明确原因。
- [x] `tools/stability_probe.mjs watch` 原始输出 `firstRetryMs` 置为 `null`，仅用 `recoveryMs`，与归一化证据语义一致。
- [x] 新增 `tools/test_stability_matrix.sh` 离线伪探针夹具（无凭据跳过、全通过、过期游标失败、无中断失败、wifi/sleep 缺命令跳过），并接入 CI `host` job。
- [x] 版本升至 `0.5.3 (9)`；0.6.0 轨道继续延后；本地 release 构建核验通过（64,845,038 B，SHA-256 `0054b38a…`，v2+v3、zipalign、源码地址注入），已回填 APK 文档。
- [ ] tag `v0.5.3` 与 GitHub Release 资产上传（提交 `5dbd9072` 已推送；Release 资产仍需用户明确确认）。

### 7.4 当前启动：0.5.4（W10 + P-02 阶段 1，已完成本地交付）

- [x] 总纲 v1.02、计划书、立项书：原 0.6 轨道并入 `0.5.x`（W1–W11）；P-01/P-02/P-03 正式立项。
- [x] W10：新增 `tools/verify-release.sh` 发布产物自动核验（版本/包名/ABI/签名 v2+v3/zipalign/源码地址/SHA-256），并接入 README 发布文档与实际构建核验。
- [x] P-02 阶段 1：新增 `tools/panel.mjs` 本地 CLI 面板（`status`/`pair`/`devices`/`rename`/`scope`/`revoke`），只调用 `/api/mobile-gateway/panel/*` 并保留本地来源守卫；新增离线测试 `tools/test_panel_cli.mjs` 并接入 CI。
- [x] 版本升至 `0.5.4 (10)`（仍为 `0.5.x`），同步 README/总纲/完整开发文档/APK 文档/立项书与计划书。
- [x] 本地 `0.5.4 (10)` release 构建并用 `tools/verify-release.sh` 核验通过：64,845,038 B，SHA-256 `afa65896…`，v2+v3、zipalign、源码地址注入全部通过，APK 文档已回填。
- [ ] tag `v0.5.4` / GitHub Release 资产上传（对外发布需用户明确确认后执行）。

## 8. 变更记录

| 日期 | 变更 |
|---|---|
| 2026-12-16 | 初稿：按总纲 v1.01 重写为 WBS/M1–M4/门禁/风险/候选池的落地计划书；M0–M1 标记完成，M2–M3 待执行 |
| 2026-12-16 | 执行完成：M2 构建/核验/发布 0.5.0（tag `v0.5.0`、APK SHA-256 `e708f8db…`）；M3 回填发布记录、CI 通过、归档 12 份历史文档 |
| 2026-12-16 | 补 §7 文档驱动迭代决策：按文档抽取候选并启动 0.5.1 验证与工具闭环；新增稳定性探针与矩阵脚本 |
| 2026-12-16 | 0.5.1 提交 `c862091a` 并推送；按用户要求延后 0.6，启动 0.5.2 补丁：宿主 `instanceId` 持久化、pair CLI 回退、CI 稳定性工具门禁、版本升至 `0.5.2 (8)` |
| 2026-12-16 | 0.5.2 全量门禁通过（宿主 145、Flutter 206/12 golden、Android 单测 + lint、契约）；本地 release `0.5.2 (8)` 构建核验通过，SHA-256 `f83f5bde…`，APK 文档回填；GitHub Release 待确认 |
| 2026-12-16 | 0.5.2 提交 `14844db4` 并推送；版本序列规则确认（默认仅 0.5.x 递增，用户指定才切序列）；启动 0.5.3：矩阵严格口径、wifi 显式命令、离线夹具与 CI |
| 2026-12-16 | 0.5.3 门禁与离线夹具通过（宿主 145、Flutter 206/12 golden、Android 单测 + lint、契约）；本地 release `0.5.3 (9)` 核验通过，SHA-256 `0054b38a…`，APK 文档回填；GitHub Release 待确认 |
| 2026-12-16 | 0.5.3 提交 `5dbd9072` 并推送；按用户指示原 0.6 轨道并入 `0.5.x`（W1–W11），P-01/P-02/P-03 立项；启动 0.5.4（W10 发布核验 + P-02 本地 CLI 面板） |
| 2026-12-16 | 0.5.4 本地交付：门禁与工具夹具通过（宿主 145、Flutter 206/12 golden、Android 单测 + lint、契约）；`tools/verify-release.sh` 核验 `0.5.4 (10)` 通过（SHA-256 `afa65896…`）；`tools/panel.mjs` 阶段 1 与离线测试通过；APK 文档回填；GitHub Release 待确认 |
