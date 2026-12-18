# M0-01 上游基线锁定记录

> **状态**：部分完成（代码基线已锁定；上游完整规格底稿缺失，M0-04 阻塞）
> **日期**：2026-12-16
> **阶段**：P-04 M0
> **关联**：[落地计划书](../../plan/DeepSeek-Harness-上游架构迁移落地计划书.md) M0-01、[规格增补条文](../../spec/DeepSeek-Harness-规格增补条文.md)、[总体规格对齐](../../archive/DeepSeek-Harness-总体规格书对齐整理.md)

---

## 1. 代码基线（已锁定）

核对对象为仓库外本地只读参考（`$HOME/dsh-mobile-plugin`，不纳入本仓库、不修改其工作区）。

| 项 | 上游主线基线 | 本地 `feat/mobile-v1` 参考 |
|---|---|---|
| 上游公开仓库 | `https://github.com/WNLUO/dsh-mobile-plugin`（MIT） | 同仓库旧分支（参考） |
| 引用 | `upstream/main` | `feat/mobile-v1` |
| Commit | `403f17170644f832137e9b0fa165e7f48d24a8db` | `56826843a778d75c380373bbe975e156dac6e9d4` |
| Tag | `v0.5.183`（与 `upstream/main` 同 commit） | 无独立 tag |
| `package.json` 名称/版本 | `dsh-mobile-plugin` / `0.5.183` | `dsh-outer-link` / `0.5.177` |
| 许可证 | MIT（`LICENSE` 已核对） | MIT |
| `engines.dsh` | `>=0.2.0-0` 或 `^0.3.0-alpha.1` | `>=0.2.0-0` |
| 与上游主线关系 | 锁定时的上游主线引用（本地 ref 日期 2026-12-13） | 基于 `2ed433ad5be2ed61d8bdf43f97b6e73c60cfd3c2`；相对锁定基线 **17 ahead / 84 behind** |
| 定位 | **目标上游基线**（代码侧；是否最终固定为 fork 基线由 M0-06 决定） | 旧 0.5.177 上的 v1 集成参考；**不作为目标基线**，只用于迁移能力对照 |

**上游仓库标识与远端观察（2026-12-16，只读查询）**：上游公开仓库为 `https://github.com/WNLUO/dsh-mobile-plugin`（`package.json` 的 `repository.url` 与 MIT 归属一致）。远端 `refs/heads/main` 已到 `d0221b5c799d2dd44a0de9a479fc67c63eb6ffcd`（`package.json` 版本 `0.5.194`，相对锁定 commit `403f1717` 领先 181 个提交、0 behind），最新版本 tag 为 `v0.5.194`（tag 引用 `66b1b1e1…`）。**本仓库代码基线仍锁定 `v0.5.183` / `403f1717`**；是否升级到更新上游按 ADR-1 需重走 M0-01 锁定并记录差异与重跑测试，不在推进中静默替换。上游完整规格底稿仍缺失。

**官方宿主本地参考（辅助核对，不替代上游完整规格底稿）**

| 项 | 记录 |
|---|---|
| 参考仓库 | `$HOME/deepseek-harness`（只读，不纳入本仓库、不改其工作区） |
| 本地检出与标签 | `dsh-v0.2.3-alpha.4` = `da0d9842537f4ce472691d53ad9467eaa5a0b0a8`（2026-12-05，`master` 当前检出）；本地另有 `dsh-v0.3.0-rc.1` = `bb6cdc38265d7e445b9ae6e18ff025cc918a9b87`（2026-12-12，与插件 `engines.dsh` 的 `^0.3.0-alpha.1` 范围相符） |
| 用途 | 仅作官方接口/认证实现线索与术语差异核对；**不作为规格底稿**，不据此改写增补条文 |

已核对的官方代码线索（`dsh-v0.3.0-rc.1`）：

- `packages/client/connection/src/rpc.ts` / `rpc-schema.ts` 定义 `client-request`、`server-response`、`ConnectionRpcResult<T>`（`ok:true,value` | `ok:false,error{code,message,details}`）；`rpcErrorSchema` 的 `details` 为必填对象。
- `packages/host/authentication-token/src/browser-auth.ts` / `index.ts` 存在 launch token、`authorizeIndex`（只接受 `GET /` 带 `token` 查询参数）、authority 绑定签名 Cookie、`cookieMaxAgeDays` 默认 30；`packages/client/connection/src/api-request-trust.ts` 实现 Host/Origin/`trustedHosts`/本机绑定 IP 栅栏。
- **术语/版本差异（待 M0-04 用完整规格底稿裁决）**：参考源码的 WebSocket mux 路径为 `/api/remote.mux`（`packages/api/gateway/src/stream-protocol.ts`），未在源码中检出增补条文所写 `/api/events.mux` + `/api/events.host`、`RpcReceipt`（`accepted/reason`）、`rpc-map.ts` 或完整方法表；归档笔记中可见旧版 `/api/events.mux`/`events.host` 讨论。说明增补条文所钉的官方基线版本/层次与本地宿主源码可能存在差异，**在取得上游完整规格底稿前不得用本地源码替换条文口径**。

`feat/mobile-v1` 已含的参考内容（仅记录，不直接复制）：

- `lib/mobile-v1/`：30 个文件（gateway/auth/pairing/store/sessions/plugin-content/plugins/workspaces/terminals/rtc/cloudflare/discovery/ingress/panel/vendor e2ee 等），见该分支原 `docs/mobile-v1.md`（已归档为 [`DeepSeek-Harness-mobile-v1参考.md`](../../archive/DeepSeek-Harness-mobile-v1参考.md)）。
- `test/mobile-v1/`：20 个 `.test.js` 文件；`package.json` 提供 `npm run test:v1`（旧基线脚本）。
- 旧版 Android 工程与 `.github/workflows/android.yml` 也在该参考分支出现，但属旧 0.5.177 基线，需在 M0-06 决定是否参考或丢弃。

**核对命令（只读）**

```sh
git -C "$HOME/dsh-mobile-plugin" rev-parse upstream/main
git -C "$HOME/dsh-mobile-plugin" rev-parse v0.5.183^{}
git -C "$HOME/dsh-mobile-plugin" merge-base feat/mobile-v1 upstream/main
git -C "$HOME/dsh-mobile-plugin" rev-list --left-right --count feat/mobile-v1...upstream/main
git -C "$HOME/dsh-mobile-plugin" show upstream/main:package.json
git -C "$HOME/dsh-mobile-plugin" show feat/mobile-v1:package.json
```

> 未执行 `git fetch` / 未联网更新远端；若用户后续要求更新上游到更新版本，需重新执行 M0-01 并更新本记录。

---

## 2. 规格基线

| 文档 | 状态 | SHA-256 | 说明 |
|---|---|---|---|
| [`DeepSeek-Harness-规格增补条文.md`](../../spec/DeepSeek-Harness-规格增补条文.md) | 已引入（修订版） | `354f30c46a9295dec83fd823e25212ea5c6ed4b75f2326da295d90cda32c9600` | 目标规格增补；含 §5.4 官方基线挂接补注 |
| [`DeepSeek-Harness-插件与APK总体规格书.md`](../../spec/DeepSeek-Harness-插件与APK总体规格书.md) | v2.0 迁移目标基线 | `e0a7c6cdf39898cf3626ccea99a57fe19d90e5a7d8a38f8538b7abfd5aadc96e` | M0 合并版：现行 0.5.6 说明 + 目标口径；上游底稿缺失已登记 |
| [`DeepSeek-Harness-上游架构迁移立项书.md`](../../plan/DeepSeek-Harness-上游架构迁移立项书.md) | 生效 | `111e37350d312a4a7ddcf99f28b24d92a31aacbb19f299808ce6094d51297c67` | P-04 治理依据（2026-12-16 文档重整后哈希） |
| [`DeepSeek-Harness-上游架构迁移落地计划书.md`](../../plan/DeepSeek-Harness-上游架构迁移落地计划书.md) | 生效（v1.6） | `590233feb787af160b3d38a0df828c1df91e32f7cf18c942f98aa62acf7eb418` | P-04 执行计划（统一 v1 + 旧 v1 剔除后哈希） |

**缺失项（阻塞 M0-04）**：增补条文引用的《DeepSeek Harness 插件与 APK 总体规格书》**上游完整底稿**未在本仓库、`$HOME/dsh-mobile-plugin/docs`、`$HOME/deepseek-harness/docs` 中找到（本地仅存在本仓库的精简/迁移目标版总纲与增补条文）。在获得上游完整底稿前，不能按增补条文 §12 执行“描述对应章节的正文并入”，因此 M0-04 保持阻塞，不编造缺失章节。

> 规格正文其他章节的引用（如 §1/§2/§3/§7.4 等）均指上游完整规格书章号；M0-04 需要该底稿与章号映射。

---

## 3. 增补条文关键能力在代码基线中的存在性扫描

只读检索 `upstream/main` 与 `feat/mobile-v1` 的 Git 树（排除 `node_modules`），用于判断迁移起点，不替代 M0-04 的规格语义核对。

| 关键词/能力 | `upstream/main` | `feat/mobile-v1` | 说明 |
|---|---|---|---|
| `lib/mobile-v1/` | 无 | 有（30 文件） | 补丁模块需要从旧参考/AI 重建并迁移到 v0.5.183 |
| `bootstrapState` / `bootstrapFailure` / `cli-assets.json` | 无 | 无 | 增补 §4.8–§4.10 目标，无现成实现 |
| `runtimeClosureHash` / `releaseId` 闭包字段 | 无 | 无 | 发布列车目标，无现成实现 |
| `surfaceStates` / `privilegedStates` | 无 | 无 | 只读诊断位目标，无现成实现 |
| `authorizeIndex` / `cookieMaxAgeDays` | 无 | 无 | 官方启动授信目标，无现成实现 |
| `rpc-map` / `client-request` / `RpcReceipt` / `host.describe` | 无 | 无 | 官方 `/api/` 统一入口与 RPC 语义目标；需 M1 按规格实现 |
| `events.mux` / `events.host` | 出现（`lib/mobile/events.js`、`host-bridge/event-synthesis.js` 等） | 出现（同路径） | 已有内部代理/事件合成痕迹，不是完整官方基线实现，M1 需核对 |
| `localOnly` | 仅 React 语音/远程电脑相关，不是 §4.7 登录接口面板 | 同左 | 登录接口面板需 M2 新实现 |
| 六值 `lines[].channel` / `accessLayer` / `quota` | 未见完整增补字段 | 未见完整增补字段 | M1 字段契约 + M2 通道发布实现 |
| 旧 `host-plugin/` 能力（v1 网关） | 无（属本仓库独立实现） | 参考分支有近似 v1 网关 | 本仓库 `host-plugin/` 151 测试是现行可回退实现 |

**结论**：

1. 目标代码基线锁定为 **上游 `v0.5.183` / `403f17170644f832137e9b0fa165e7f48d24a8db`**（M0-06 可据孤儿/切换方式细化，但版本基线不变除非用户要求更新）。
2. 增补条文描述的大量能力（官方 `/api/` 统一入口、启动授信、`bootstrapState`、`surfaceStates`、`privilegedStates`、发布闭包等）**不现成存在于任何本地代码基线**，属于 M1–M6 的实现目标；不能用旧 `feat/mobile-v1` 冒充目标基线。
3. 上游完整规格底稿缺失仍是 M0-04 唯一硬阻塞；其余 M0 文档/骨架工作可继续并行。
4. 官方宿主参考源码（`$HOME/deepseek-harness` `dsh-v0.3.0-rc.1`）可佐证部分官方字段/认证机制，但与增补条文存在 `/api/remote.mux` 与 `/api/events.mux` 等术语/版本差异，不能代替缺失的规格底稿。

---

## 4. 待用户确认/后续输入

| 项 | 时点 | 说明 |
|---|---|---|
| 上游完整规格底稿（章号 §1–§13 与附录的完整版本） | 进入 M0-04 前 | 需用户提供或指定可获取来源；缺失则总纲 v2.0 不能完成真实并入 |
| 是否将上游基线更新到比 `v0.5.183` 更新的版本 | M0-06 前 | 当前仅锁定本地已有 ref；未联网 fetch |
| 上游插件 fork/发布命名与原包共存策略 | M0-06 ADR-1 | 待评审 |
| 旧 `feat/mobile-v1` 参考分支的使用许可/保留策略 | M0-06 | 可作为功能对照参考，不能直接视为最终架构 |
| 增补条文官方基线与本地宿主源码术语差异（`/api/events.mux`+`events.host` vs `/api/remote.mux` 等） | M0-04 前 | 需上游完整规格底稿确认所钉版本/层次；不以本地源码改写条文 |
