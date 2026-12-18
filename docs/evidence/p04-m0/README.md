# M0 证据与门禁状态（P-04）

> **状态**：M0 完成（总纲 v2.0 合并版；2026-12-16；上游完整规格底稿缺失已显式登记）
> **阶段**：M0 基线重写与迁移设计
> **计划依据**：[`DeepSeek-Harness-上游架构迁移落地计划书.md`](../../plan/DeepSeek-Harness-上游架构迁移落地计划书.md) §4、§11

## 1. M0 工作包状态

| ID | 工作包 | 状态 | 产物/说明 |
|---|---|---|---|
| M0-01 | 上游基线锁定 | 完成（底稿缺失登记） | [`baseline.md`](baseline.md)：代码基线 `v0.5.183` / `403f1717…`（MIT）；上游完整规格底稿未找到，缺口记录在总纲头部 |
| M0-02 | 现状资产盘点 | 初版完成 | [`asset-inventory.md`](asset-inventory.md)：当前 0.5.6 资产与迁移映射 |
| M0-03 | 条文追踪矩阵 | 完成 | [`../migration/p04-traceability-matrix.md`](../../migration/p04-traceability-matrix.md)（80 D / 60 X / F/A/J / G / B；总纲章节与合并状态已回填） |
| M0-04 | 总纲 v2.0 重写并入 | 完成（合并版） | [`DeepSeek-Harness-插件与APK总体规格书.md`](../../spec/DeepSeek-Harness-插件与APK总体规格书.md) v2.0 合并版：增补条文 + 本地代码基线；上游完整底稿缺失未编造，缺口显式登记；D-01…D-80/G1–G10/B.1–B.9 已回填 |
| M0-05 | 契约基线设计 | 完成（合并版基线） | [`m0-05-contract-baseline-design.md`](../../migration/m0-05-contract-baseline-design.md)；上游完整枚举缺失项保留在差异表，不伪称完整 |
| M0-06 | ADR-1 fork 与迁移映射 | 已采纳 | [`adr-001`](../../migration/adr-001-upstream-fork-and-migration.md) |
| M0-07 | ADR-2 认证与凭据迁移 | 已采纳 | [`adr-002`](../../migration/adr-002-auth-credential-migration.md) |
| M0-08 | ADR-3 本地 Host edition | 已采纳 | [`adr-003`](../../migration/adr-003-local-host-edition.md) |
| M0-09 | ADR-4 项目归口与发布 | 已采纳 | [`adr-004`](../../migration/adr-004-project-consolidation-and-fallback.md) |
| M0-10 | 门禁骨架 | 完成（已接 CI） | `tools/validate_traceability.py` 校验矩阵编号/链接/M0 产物；CI `contract` job 已加入执行步骤 |
| M0-11 | M1–M6 细化与退出评审 | 完成（G0 条件通过） | 用户 2026-12-16 授权“全做完，最后审核，拿不准的再找我”后按 ADR 默认路线进入 M1；G0 记录见计划书 §4 |

## 2. M0 代码基线核对结果（冻结摘要）

- 上游代码基线：`dsh-mobile-plugin@0.5.183`，`upstream/main` = `403f17170644f832137e9b0fa165e7f48d24a8db`，tag `v0.5.183`，MIT，`engines.dsh: >=0.2.0-0 || ^0.3.0-alpha.1`。
- 旧参考分支：`feat/mobile-v1` = `56826843a778d75c380373bbe975e156dac6e9d4`，基于 `2ed433ad5be2ed61d8bdf43f97b6e73c60cfd3c2`（旧 0.5.177），17 ahead / 84 behind；含 `lib/mobile-v1/` 30 文件、20 个 v1 测试；仅作参考。
- 官方宿主本地参考：`$HOME/deepseek-harness` 本地标签 `dsh-v0.3.0-rc.1` = `bb6cdc38265d7e445b9ae6e18ff025cc918a9b87`（另检出 `dsh-v0.2.3-alpha.4` = `da0d9842537f4ce472691d53ad9467eaa5a0b0a8`）；可作为认证/RPC 实现线索，但与增补条文存在 `/api/remote.mux` vs `/api/events.mux` 等术语差异，不能替代完整规格底稿。
- 增补关键能力（`bootstrapState`/`runtimeClosureHash`/`surfaceStates`/`privilegedStates`/`cli-assets.json`/`authorizeIndex`/`cookieMaxAgeDays`/官方 RPC 术语）在两个本地代码基线均未发现，属 M1–M6 新实现目标。
- 本仓库当前 0.5.6 资产与测试：宿主 151、Flutter 209/12 golden、Android 17 测试文件、契约 v1 + P-03 兼容矩阵；均保留为迁移来源/回退。

## 3. 门禁骨架与命令

新增脚本：`tools/validate_traceability.py`

校验内容：

1. M0 必需产物存在（基线记录、资产清单、追踪矩阵、ADR-1…4、本 README、迁移索引）。
2. 追踪矩阵包含且唯一包含：`D-01…D-80`、`X1…X60`、`F15…F28`、`A19…A30`、`J9…J20`；包含 `G1…G10` 与 `B.1…B.9` 行及 U/OA/ED/N/§4.5–§4.10 分组。
3. 迁移文档相对链接存在。
4. 输出汇总计数；失败返回非零。

执行记录（2026-12-16，M0 收尾 + M1 首轮）：

```sh
python3 tools/validate_traceability.py
python3 contract/validate.py
git diff --check
npm run test:v1
node --test test/lockfile-sync.test.cjs
node --test --test-concurrency=1 test/generation-shell.test.cjs
node --test test/relay-probe.test.cjs
node --test test/author-docs.test.cjs
npm test   # 上游主套件（结果见 M1 证据执行备注）
```

结果：

- `tools/validate_traceability.py`：通过（`traceability matrix OK: D-01..D-80, X1..X60, F15..F28, A19..A30, J9..J20, G1..G10, B.1..B.9; links checked=176`，退出码 0）。
- `contract/validate.py`：通过（`contract fixtures OK`；`compat matrix OK`，退出码 0）。
- `git diff --check`：通过（无输出，退出码 0）。
- `npm run test:v1`：**270 pass / 0 fail**（2026-12-16 续四最新复跑；含 M1–M6 库级基线、能力/激活门禁与本轮宿主桥接/路由/CLI/迁移用例）。
- `python3 tools/validate_target_contract.py`：通过（target contract schema/fixture/枚举一致性）。
- 定向修复后：`test/lockfile-sync.test.cjs` 3/3、`test/generation-shell.test.cjs` 25/25、`test/relay-probe.test.cjs` 29/29、`test/author-docs.test.cjs` 4/4 通过。
- 上游主套件 `npm test`：**4503 tests / 4459 pass / 0 fail / 44 skipped，exit 0**（含 `lan-direct-e2e` 与 `sidecar-facade` 通过；较此前 4509/4465 减少 6 个随旧 v1 路由装配移除的过时用例）。
- 旧项目回退基线：`host-plugin` 本轮重跑 **151 pass / 0 fail**；工具链经 `tools/env.sh` 补齐后，Go（`gateway`、`android/tailnet-go`、`tailcat-host` 全包）、Flutter（`analyze` 0 issue、`test` 209/209）与 Android（`:core:net`/`:app` 单测 + `:app:lintDebug`、`:app:assembleDebug`）回归均通过（2026-12-16 续五，详见 `docs/evidence/p04-m1/README.md`）；这些是现有 0.5.6/Go 基线回归，不代表 P-04 客户端目标已实现。
- CI 挂接：`.github/workflows/ci.yml` 的 `contract` job 保留追踪矩阵校验；新增 `upstream-host` job（`pnpm install --frozen-lockfile` + `npm test` + `npm run test:v1`）。CI 远端执行结果尚未产生。

## 4. 阻塞处理与残余

| 项 | 处理结果 | 残余/触发条件 |
|---|---|---|
| 上游完整规格底稿缺失 | 不编造章节；总纲 v2.0 以增补条文 + 本地代码基线合并重写，并在总纲头部、基线证据和追踪矩阵显式登记缺口 | 若后续拿到完整底稿，按追踪矩阵 §7 复核 D 项章节与 F1–F14/A1–A18/J1–J8 逐条定义 |
| ADR-2 认证/加密路线与旧端窗口 | 已采纳方案 C，并按 2026-12-16 决定剔除旧 v1 入口/回退：官方 6 步验签/Cookie 为主，E2EE/Keystore 作为上层可选载荷加密；旧设备显式迁移/重配对；设备库重建 | 实现按 M2 推进；旧 v1 路由不保留 |
| ADR-3 本地 Host edition | 已采纳方案 A：Node 引擎 AAR/rootfs/伴生件内置单 APK、`:bg` 前台服务、Android Provider 替换 `ctx.fs`+`ctx.subprocess`；默认侧载/企业分发，Play 风险登记；M4-01 可行性门先验；POC 仅临时且须 `enforcement=partial` | AAR/rootfs/伴生件构建、渠道与真机冷启动于 M4 验证 |
| ADR-1 包名/fork 方式、ADR-4 面板去留 | 已采纳：根包名 `dsh-mobile-plugin` 基线 0.5.183，旧 `host-plugin/` 冻结保留至 M6；旧桌面配对面板保留至 M6 切换；版本继续 0.5.x 递增补丁号 | M6 切换前不删除旧实现/旧面板 |
| 官方术语差异（`/api/remote.mux` vs `/api/events.mux` 等） | 已按增补条文目标命名记录差异；不把本地参考源码当完整规格 | 完整底稿或钉版本确认后复核 |

## 5. 后续证据索引（约定）

- `docs/evidence/p04-m0/`（本目录）
- `docs/evidence/p04-m1/`、`p04-m2/` … `p04-m6/` 按阶段创建；每次门禁运行记录命令、版本/commit、结果、失败/跳过项。

## 6. 变更记录

| 日期 | 变更 |
|---|---|
| 2026-12-16 | M0 启动：完成代码基线锁定记录、资产清单初版、追踪矩阵骨架（80 D / 60 X / F/A/J/G/B）、ADR-1…4 草案、矩阵校验脚本与证据索引 |
| 2026-12-16 | 门禁接入 CI `contract` job；回填本机校验结果（traceability/contract/diff check 均通过）；同步落地计划书 M0 状态与阻塞项 |
| 2026-12-16 | 补充官方宿主本地参考基线与术语差异记录；产出 M0-05 契约基线设计草案 v0.1（契约布局/端点族/字段/错误/脱敏/迁移对照） |
| 2026-12-16 | 按用户“全做完，最后审核，拿不准的再找我”：ADR-1…4 定稿采纳，总纲 v2.0 合并版重写并回填追踪矩阵，M0-11/G0 条件通过，进入 M1；上游完整底稿缺失继续显式登记 |
