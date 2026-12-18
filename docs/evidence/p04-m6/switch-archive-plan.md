# P-04 M6-08 切换、归档与发布就绪清单（未执行）

> **状态**：切换方案与回退/发布清单已整理（2026-12-18）；用户决定：**M6 按纯模拟器范围收口、暂不构建发布候选、模拟器验证通过后归档（现已通过条件）、GitHub Release 仅在候选通过后授权（当前无候选）**。**当前未构建合规发布候选、未切换旧实现、未物理归档、未对外发布**；本文件不包含任何个人路径、账号或真实凭据。

## 用户决定记录（2026-12-18）

| 决策点 | 用户选择 | 当前执行状态 |
|---|---|---|
| M6 真机/外部账号矩阵范围 | 纯模拟器 | AVD `zcode_test` Android 15 x86_64 仪器测试 11 例 + 首页冷启动通过；真实设备/真实账号/外部通道/灰度明确豁免（见 [`gray-matrix.md`](gray-matrix.md) §5） |
| 合规发布候选 | 先不构建发布候选 | 未注入真实 `DSH_SOURCE_URL`，现有 APK 不是合规候选；`verify-release.sh --manifest` 工具已就绪 |
| 旧实现与文档归档时点 | 模拟器验证通过后 | 条件已满足；物理归档未执行（`host-plugin/` 仍被 CI/脚本/测试引用、回退路径未切换，待实际切换动作同步改引用后移动） |
| GitHub Release/对外发布 | 候选通过后授权发布 | 当前无候选，未创建 tag/Release/未推送；未来候选校验通过后按授权执行，仍遵守无个人信息/无凭据/TLS 不降级底线 |

## 1. 当前阻断项（必须先满足）

1. G6 退出：按用户决定以纯模拟器范围收口；真实上游 Host/账号/外部通道/真机矩阵与整列回滚演练按明确豁免登记，`gate-evidence-ledger.json` 为 pass=72 / waived=26 / skipped=0（F25/A29 明确豁免，不记为通过）。
2. 迁移演练：`migration-runbook.md` 已完成本地隔离演练与模拟器仪器测试；0.5.6 → 新形态覆盖安装、旧 `host-plugin/` 实际回退启动、重配对与数据不丢的真实设备演练按纯模拟器范围豁免（未执行）。
3. 发布候选：用户决定**先不构建发布候选**（仍需要真实源码地址注入与仓库外签名配置）；后续若改变决定，再用 `tools/verify-release.sh --manifest <release-manifest.json>` 全量校验。现有 `app-release.apk` 为缺省 Gradle 构建，未注入源码地址，不是合规发布候选。
4. 代码卫生：`python3 tools/scan_release_hygiene.py` 0 findings；发布前仍需复跑并复核许可证与第三方声明。
5. 用户确认：真实源码地址、发布候选构建、对外 GitHub Release 与物理归档/切换动作仍需按用户决定记录执行或另行明确指示；版本号继续保持 0.5.x 序列，除非用户明确指定新序列。

## 2. 源码与文档归档策略（切换前不删除）

| 对象 | 当前处理 | 切换后计划 |
|---|---|---|
| `host-plugin/`（0.5.6 旧独立宿主插件） | 保留为回退实现（CI/scripts/tests 直接引用，物理归档条件已满足但尚未移动）；不修改功能（仅阻断性修复） | 用户已定“模拟器验证通过后归档”；在实际生产切换时同步清理 `package.json`/CI/`tools/pair.mjs`/`tools/dev.sh` 等引用并移入归档或独立分支，保留 tag 与回退包；不静默删除 |
| `android/`、`flutter_ui/` | 继续作为 0.5.6 客户端基线与最新修复，不冻结构建 | 完成 M6 部署形态切换后按目标架构收敛；旧版本保留 tag/发布包以便回退 |
| `docs/spec/DeepSeek-Harness-规格增补条文.md` | 当前仍作条文索引被文档引用（物理归档条件已满足） | 实际切换时标注「已并入总纲 v2.0」并迁移所有引用后移入 `docs/archive/`，保留归档索引 |
| 旧桌面配对面板 | 保留至切换前，与 §4.7 localOnly 登录面板并行 | 新面板验收通过且实际切换后停用，归档文档并保留回退说明 |
| 证据与追踪矩阵 | M6/G6 已按纯模拟器范围条件收口并同步 | 保持只读快照并记录最终提交，不删除历史未执行/豁免项 |

## 3. 发布候选与回退包清单

- 发布包：目标 ABI（当前 `arm64-v8a`）release APK；包名 `dev.dsh.mobile`；版本号按 0.5.x 序列，版本序列变更需用户明确指定。
- 校验材料：APK SHA-256、签名证书 SHA-256、v2+v3/zipalign 结果、注入源码地址存在性、`tools/verify-release.sh --json` 输出、`scripts/release-manifest.mjs verify-manifest --require-computed-id` 结果（manifest 需带确定性 `releaseId`、闭包/`cliAssetsHash`、许可与版本字段）。
- 清单/资产：`assets/local-engine/{closure.json,companion.json,rootfs.bundle,cordis.yml}` 与 `assets/legal/` 在 APK 内完整性；manifest 与闭包一致。
- 回退包：上一版本已签名 APK（含同版本 manifest/校验值）、上一版 `releaseId` 与闭包摘要、`migration-runbook.md` 的 `plan/backups/rollback` 命令、旧 `host-plugin/` 回退步骤、迁移前快照（按 `backupId`，权限 0700/0600 且在用户设备本地，不写入仓库）。
- 发布说明草稿要素：版本/版本码、架构与契约变更、已知限制（本地 edition 36 文件闭包范围、arm64 真机/渠道/外部账号未验项、未冻结上游 wire 的豁免）、升级/迁移指引（先备份、迁移、回退步骤）、许可证与源码地址链接（由发布时注入/配置，不写个人账号或占位地址当成真实地址）。

## 4. 切换与回退步骤（待确认后执行）

1. 部署前检查：G6 条件、真实设备矩阵证据、迁移备份可用、目标签名密钥在仓库外可用。
2. 构建带注入源码地址的 release APK；运行 `tools/verify-release.sh --source-url <release-url> --version <ver> --version-code <code> --manifest <manifest>`；运行卫生扫描。
3. 备份旧状态（legacy 目录/配置/设备库快照，按迁移手册）；在试点设备/灰度设备安装候选，记录灰度四指标与渠道比例。
4. 观察窗口内异常按自动回滚触发器（换代 404 连续 ≥3、401 率 > 基线 2 倍、`cliChecksumFailRate` 超过阈值）整列回滚；回滚先比对 `cliAssetsHash`/`runtimeClosureHash`/manifest，不得产生新 `releaseId`/`CONTRACT`/第二 `instanceId`，不清凭据/会话归档。
5. 切换完成后按 §2 归档旧实现与文档；对外 GitHub Release 仅在用户明确确认后创建并上传产物。

## 5. 关联证据

- 迁移手册与演练：[`migration-runbook.md`](migration-runbook.md)
- 真机/灰度矩阵：[`gray-matrix.md`](gray-matrix.md)
- 附录 B 核对：[`checklists.md`](checklists.md)
- 发布卫生扫描：`python3 tools/scan_release_hygiene.py`
- 发布核验：`tools/verify-release.sh`、`scripts/release-manifest.mjs`
