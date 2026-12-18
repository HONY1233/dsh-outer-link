# M4-01 本地引擎可行性门禁记录

> **状态**：**可行性结论通过（本地构建 + Android 15 x86_64 模拟器范围）；真机/渠道/完整上游 Host 闭包项登记豁免，待 M6 真机渠道门禁与后续上游整合复验** · 更新：2026-12-18
> **依据**：ADR-003 方案 A、增补条文 §6.3–§6.4、计划书 M4-01
> **结论**：已在本仓库落地可复现的 Node 24 移动引擎 AAR / rootfs.bundle / 构建期自签名伴生件 / ABI 声明与 Android JNI 启动器，并在 Android 15 x86_64 模拟器上通过真实 `:bg` 服务启动、启动令牌单跳兑换、能力端点校验、Android Provider 真实 Cordis 挂载与强杀后前台返回重启验证。
>
> **最新可获取 Node 决策（2026-12-18）**：最新移动预编译运行时 `fogtape/nodejs-mobile` `v26.12.1-0` 对应 Node **26.12.1**，仍低于上游根 `engines` 下界 `>=26.13.1`；最新 Node 24 移动版 `v24.22.1-0` 仍低于 `^24.22.3`；nodejs.org 最新官方 Node **26.15.1** 满足 `>=26.13.1`，但尚无 Android 移动预编译产物，移动配方自建需要上游 rebase/NDK/OpenSSL/Rust 工具链且本轮未完成。**决定**：当前本地精简 Host edition 采用固定 SHA-256 的 Node 24.22.1 移动 lite 作为实验基线，`rootfs.bundle` 只绑定本地 Host v1 精简闭包（36 文件，含 `android-provider.js` 与 `trust-fence.js`）；不宣称与完整上游 Host 插件闭包/peer 兼容。后续若引入完整上游 Host 插件闭包，必须先取得或构建满足上游 `engines` 的移动运行时并重新验收；该前提已作为显式约束登记，不在本轮伪造对齐结论。
>
> **分发决策**：本地 edition 按 **侧载/企业分发优先** 评估，不声明 Play/零售渠道可用；Android 14+ 只读加载/W^X/jitless/真实 arm64 渠道、发布签名信任锚登记为明确豁免（见 §2），由 M6 真机与渠道门禁承接复验。

## 1. 已落地事实

| 项 | 当前事实 |
|---|---|
| Node 运行时来源 | `fogtape/nodejs-mobile` 移动版 `v24.22.1-0`（Node.js 24.22.1，MIT；Android **lite** 预编译归档），归档 SHA-256 固定为 `87ac319660b9dbff1c3a878d5dec2e15560a42f04d7660c8ddaf87c24627ac82`，构建脚本校验后才解包 |
| ABI 与原生库 | `x86_64`：`libnode.so` 68,334,888 字节；`arm64-v8a`：`libnode.so` 66,270,352 字节；加 `libc++_shared.so` 与 JNI 包装 `libdsh_node_engine.so` |
| 引擎 AAR | `android/engine` library 模块产出 `engine-release.aar`，同时含 `arm64-v8a` 与 `x86_64`；实测约 49.6 MB；应用 release 只打包 `arm64-v8a` |
| 构建管线 | `scripts/build-local-engine.mjs` + `tools/build-local-engine.sh`：校验/下载固定归档、解包声明 ABI、组装 rootfs、计算闭包哈希、生成自签名伴生件与 `closure.json`，再构建 `:engine:assembleRelease` |
| rootfs.bundle | 由本仓库 `lib/mobile-v1/` 的本地 Host 入口、Android Provider 与 `ws` 依赖组装为确定性 zip（`assets/local-engine/rootfs.bundle`，当前基线 **36 个文件**，含 `trust-fence.js` 与 `android-provider.js`；`releaseId=local-0.5.6-3ca34e5b5427`，`runtimeClosureHash=3ca34e5b5427c5ab535328c1f410288b03cf84fb4bbdc152599607734f1bce40`，`rootfsBundleSha256=e7f89b59a051bf97865737a3f1f1a4d95546bce9fdd224516eaef301ca31ea00`）；Android 提取后按 `sha256-path-nul-sha256-hex-lf-v1` 重算哈希，匹配才启动，文件设为属主只读（0400） |
| 伴生件 | `companion.json`：构建期生成 RSA 2048/SHA-256 自签名，覆盖 `releaseId`、`runtimeClosureHash`、`rootfsBundleSha256`、ABI 等；Android 在启动前验签并与 `closure.json` 比对，内置闭包产物完整性由 `local-engine-closure.test.js` 校验。**这是构建期自签名伴生件，不是发布信任锚** |
| 启动器/JNI | `NativeNodeEngine` + `dsh_node_engine.cpp`：native 线程内嵌 `node::Start`，stdout/stderr 经管道回调到 Kotlin，不落 logcat、不写文件；每进程只允许一个实例 |
| APK 体积 | 本轮重建 release APK 实测 133,435,457 字节（约 127 MiB，SHA-256 `3d6c5917fd2f9f546086d20d3c3809b611455b33156c4e08eefbbda67ec3bed5`，含 36 文件 rootfs 与 `android-provider.js`；较无引擎基线约 62 MiB 增加约 65 MiB）；debug APK 约 235 MiB（x86_64） |
| 16 KB 对齐/ABI | release APK `zipalign -c -P 16 4` 通过；`aapt2` 报告 `native-code: 'arm64-v8a'`；release 包含 `lib/arm64-v8a/{libnode,libdsh_node_engine,libc++_shared}.so` 与 `assets/local-engine/*` |
| 许可证 | Node.js 完整许可证文本随包（`android/engine/LICENSE.node.txt` → APK `assets/legal/LICENSE.node.txt`）；`THIRD_PARTY_NOTICES.md` 登记 Node.js 24.22.1 与移动构建配方 |
| 验证结果 | 2026-12-18：`LocalHostServiceTest`（Android 15 x86_64 模拟器）2 例通过：缺显式配置失败关闭；显式 `DSH_HOME`/`DSH_CORDIS_CONFIG`/`DSH_SESSION_ROOT`/`DSH_CWD` 下真实启动 `:bg` 前台服务内嵌 Node 24.22.1，捕获 stdout 启动令牌，`GET /?token=` 单跳 303 + 签名 Cookie，`POST /api/` `host.describe` 与 `/api/mobile/v1/capabilities` 本地 edition 能力校验通过，状态文件 `running=true` 且无 token/cookie 字段；强杀 `:bg` 进程后前台返回重启获得新 pid、同 instanceId/port，只重建持久事件且 jobs 不复活。本轮 rootfs 36 文件重建后已重新构建并安装 debug/androidTest APK 复跑 `LocalHostServiceTest` `OK (2 tests)`；设备 `files/local-engine/` 出现 `local-0.5.6-3ca34e5b5427` 提取目录。Node Provider/Cordis 测试（10 例）及 `local-engine-closure.test.js` 内置闭包/伴生件签名完整性测试通过。 |

## 2. 范围限定与登记豁免（G4 退出时明确登记）

1. **Node 版本与完整上游闭包（已决策，后续前置）**：上游根 `engines` 要求 `^24.22.3 || >=26.13.1`；当前固定 Node 24.22.1 移动 lite 与精简本地 Host 闭包不满足完整上游 Host peer/插件生态。本轮 G4 验收范围明确限定为本地 Host edition 精简闭包；完整上游 Host/Cordis 插件闭包、原生扩展及满足 `engines` 的移动运行时，登记为后续上游整合前置条件，未完成前不宣称完整上游兼容。
2. **真机与渠道约束（明确豁免）**：arm64 实体设备冷启动、Android 14+ 只读加载/W^X/jitless、Play DCL 政策、侧载/企业分发实测未执行；当前仅以 Android 15 x86_64 模拟器（用户已授权替代验证）确认 APK 内 `libnode.so` 与提取后的 rootfs 只读。分发决策按侧载/企业优先记录，**不声明任何渠道可用**；真机与渠道矩阵由 M6 门禁承接。
3. **生命周期与设备注入矩阵（明确豁免）**：`SIGKILL` 强杀 `:bg` 后的前台返回重启已在 x86_64 模拟器验证（新 pid、同 instanceId/port、仅重建 durable events、jobs 不复活），并以该强杀语义替代/近似真实 LMK 设备级注入；真实 LMK、arm64 真机、伴生件缺失设备级注入、真实 Android SAF/ContentProvider 根与系统保存选择器端到端、双 edition 双活 UI 线路/L2 重握手仍未执行，登记为设备/M6 后续项。
4. **签名链（阶段边界）**：伴生件为构建期自签名；正式发布需接入发布签名/信任锚与 `releaseId` 不可变约束，属于 M6 发布候选门禁，不作为当前本地 edition G4 的生产信任声明。

## 3. 渠道与分发风险登记

- Android 14+ 动态加载文件必须只读；W^X 可能阻断 fork+exec 内置运行时，Node 类应用可能只能走侧载/企业分发；
- jitless 平台无 WebAssembly（当前移动版 Android JIT 未做 jitless 真机实测）；
- execve 受签名域管辖；
- 远程来源 DCL 存在 Play 政策风险。

渠道结论保持“侧载/企业优先评估，未按真机验收，不声明可用”；不声明任何渠道可用，不以无认证回环替代认证。
