# DeepSeek Harness 插件命名与对齐方案

> **状态（2026-12-15）**：**P0/P1 宿主与 Flutter 侧均已实施，桌面配对/设备管理面板已补**——`host-plugin/` 现可作为 DSH 桌面插件 bundle 安装（`dsh.bundle.patch`、`cordis.patch.yml`、`locale` meta、`icon.png`）；品牌显示名对齐、网关自身保护/展示、`plugin-content` 的 `sources`/`pluginTitle` 增量已落地；Flutter 侧解析 `protected` 并展示“连接依赖 · 不可关闭”，`others` 按插件来源分组与独立折叠已落地；桌面设置页新增“移动网关”面板（`dsh.client`、`client/client.js`、`settings.section`）并配套本地控制面路由 `/api/mobile-gateway/panel/*`（生成二维码、复制配对串、设备改名/作用域/撤销）。`host-plugin` 130/130、Flutter 152/152 测试通过，`plugins.png` golden 已更新。**待实施**：P2 fork 发布名（随 v4 fork 与发布决定）。
> **关联**：[`DeepSeek-Harness-插件开发文档.md`](DeepSeek-Harness-插件开发文档.md)、[`DeepSeek-Harness-插件集成方案-v4.md`](DeepSeek-Harness-插件集成方案-v4.md)、[`DeepSeek-Harness-插件悬浮窗方案.md`](DeepSeek-Harness-插件悬浮窗方案.md)、[`DeepSeek-Harness-界面设计方案-v4.md`](DeepSeek-Harness-界面设计方案-v4.md)、[`DeepSeek-Harness-手机端美化开发文档.md`](../dev/DeepSeek-Harness-手机端美化开发文档.md)
> **命名约定来源**：[`README.md`](README.md) 的“命名约定”——**显示名统一 DeepSeek Harness；协议/构建/存储等内部标识保持 `dsh` / `DSH` 不变**。

---

## 0. 一页结论

1. **只改显示层，不动协议与身份。** 插件 README、包描述、注释、用户可见错误、mDNS 默认友好名、插件展示元数据统一为 DeepSeek Harness；包名/Cordis 模块名/存储目录/环境变量/mDNS 服务类型/DataChannel/配对 AAD 全部保持原样，已配对设备升级插件不重配。
2. **先修自我保护与展示漏洞。** 网关当前没有展示元数据，所以不会出现在插件页；如果补了元数据却不同时修保护态，手机端会显示可开关，点击后才收到 409。P0 同时补 `readOnly/protected` 标记、精确模块名匹配和测试。
3. **补“插件内容来源”这一层。** 当前右抽屉是官方六区聚合，“其他插件数据”只带原始 `plugin` 前缀，没有插件标题或分组；而悬浮窗方案要求“从右抽屉选中插件”。由宿主在 `/plugin-content` 做可选的增量分组（保留原字段），手机端按来源展示，再给悬浮窗提供稳定入口。
4. **fork 发布名先定规则、不急着改包名。** 当前独立包 `dsh-mobile-gateway` 保持不变；v4 fork 的 npm 发布名须避开 `dsh-mobile-plugin` / `dsh-outer-link`，只有确定公开发布时才考虑新包名 + 旧名别名/迁移，协议身份继续沿用上游契约。
5. **工作量**：P0 约 0.5–1 天；P1 约 1–1.5 天；P2 等 v4 fork 与发布决定后再做，约 1–2 天（含迁移测试）。

---

## 1. 问题从哪来

改完 App 显示名与文档名后，插件侧还剩三类不一致：

| 类别 | 现状（代码事实） | 影响 |
|---|---|---|
| A. 残留 DSH 显示文案 | `host-plugin/package.json` 描述 `"DSH mobile gateway: ..."`；`host-plugin/README.md` 标题 `# dsh-mobile-gateway` 与正文 DSH；`src/index.js`、`cloudflare.js`、`ingress.js`、`rtc/register.js`、`rtc/server.js` 等注释；`src/rtc/tunnel.js` 对外错误 `'DSH host is unreachable'`；`src/discovery.js` 默认 mDNS 友好标签 `DSH-${instanceId}`；源码头注释 `DSH mobile gateway plugin.` | 用户在插件页、README、日志、局域网发现里仍看到旧名，与 App 品牌不一致 |
| B. 插件身份/保护/展示缺口 | 网关插件没有 `row.meta.title`，被 `src/plugins.js` 当作内部模块过滤；`setPluginEnabled` 用 `moduleName.includes('dsh-mobile-gateway')` 保护自己，而清单独有的 `readOnly` 只看 `row.readOnlyReason`；v4 fork 发布名仍是“发布名待定” | 插件页看不到“谁在提供手机连接”；展示元数据一加就会出现“开关可见但点了报错”；包含该子串的其他模块也会被误保护；fork 后包名/共装冲突没有定论 |
| C. 插件内容与 UI 方案没对齐 | 右抽屉/`plugin_content.dart` 只重渲染官方六区 + “其他插件数据”，其中第三方条目只有 `plugin / kind / summary` 三段（`plugin_content.dart:340-372`）；`models.dart` 里没有插件来源/标题模型；v4 要把插件内容搬进 `⋮ → 会话工具` Sheet；悬浮窗方案写的是“从右抽屉选中的插件”，但右抽屉当前没有插件级列表 | 第三方插件内容无法按插件归类、显示名字和折叠；悬浮窗没有稳定的“选中对象”；v4 搬迁后入口和语义容易丢 |

---

## 2. 命名改动的分层矩阵

原则：**展示名全改，协议/持久化身份不改**。判断标准：会进入已配对设备、宿主配置、磁盘或网络的标识一律保持；只进入人类阅读面的文案才改。

| 位置 | 当前值 | 处理 | 理由 / 兼容性 |
|---|---|---|---|
| `host-plugin/package.json` `description` | `DSH mobile gateway: ...` | **改**为 `DeepSeek Harness mobile gateway: versioned REST + SSE contract for the native Android client.` | 展示文案，无协议影响 |
| `host-plugin/package.json` `name` | `dsh-mobile-gateway` | **保留**（公开发布改名见 P2） | 影响安装路径、`cordis.yml`、保护匹配；现阶段无收益 |
| `src/index.js` `export const name` | `'dsh-mobile-gateway'` | **保留** | Cordis 插件身份；与包名、保护逻辑一致 |
| `host-plugin/README.md` 标题与正文 | `# dsh-mobile-gateway` / DSH | **改**：标题 `# DeepSeek Harness 移动网关（dsh-mobile-gateway）`，正文显示名改 DeepSeek Harness；标识、路径、命令、环境变量保持原样 | 文档展示层；保留括号内包名便于检索 |
| `src/**` 注释/JSDoc 里的 “DSH” | `DSH mobile gateway plugin.`、`DSH web origin` 等 | **改**为 DeepSeek Harness；“DSH_HOME”“DSH 0.2.3”等宿主名/环境变量保留 | 纯注释；避免下次全局替换误伤变量 |
| `src/rtc/tunnel.js:231` 错误文本 | `'DSH host is unreachable'` | **改**为 `'DeepSeek Harness host is unreachable'`（或中文 `DeepSeek Harness 宿主不可达`，与现有错误语言一致即可） | P2P 数据面错误会透传到手机端 |
| `src/discovery.js:81` mDNS 友好标签 | `DSH-${instanceId}` | **改**为 `DeepSeek Harness-${instanceId}` | 仅显示；`LanDiscovery.kt` 只依赖 TXT `proto=1`、`instance`、`path`、`name`，服务名只当 map key；`label()` 会截断到 DNS 标签上限 |
| `src/discovery.js` `hostFqdn` | `dsh-host-<instanceId>.local` | **保留** | 内部 DNS 主机名，用户几乎看不到；改名没有收益 |
| `src/discovery.js` `serviceType` | `_dsh-v2._tcp` | **保留** | 服务发现协议身份；Android `LanDiscovery.SERVICE_TYPE` 硬编码同值，改名会同时断旧 APK 发现 |
| 存储目录 / 环境变量 | `$DSH_HOME/storages/dsh-mobile-gateway/`、`DSH_HOME`、`DSH_SOURCE_URL`、`DSH_DEV_HOST` | **保留** | 影响已有票据、设备库、构建脚本；属于 README 明示保留的内部标识 |
| 路由 / 配对 / 传输 | `/api/mobile/v1`、`dshpair://`、AAD `pair\|v2\|<instanceId>`、DataChannel `dsh`、`isDSHRemoteError` | **保留** | 跨端协议与旧 APK 兼容红线 |
| 测试夹具里的 `DSH` 工作区名 | `host-plugin/test/*.test.js` | **可选改** | 仅测试展示数据，不影响协议；建议顺手统一为 DeepSeek Harness 以减少 grep 噪音 |
| mDNS TXT 字段键 | `proto` / `instance` / `path` / `name` | **保留** | Android 发现与配对依赖这些键 |

> 验收时用 grep 过滤白名单：允许剩 `DSH_HOME`、`DSH_SOURCE_URL`、`DSH_DEV_HOST`、`dsh-mobile-gateway`、`dshpair://`、`/api/mobile/v1`、`_dsh-v2._tcp`、DataChannel `dsh`、`isDSHRemoteError` 等内部标识；其余用户可见英文/注释不再出现裸 `DSH`。

---

## 3. P0：插件自我保护与展示修复

### 3.1 现状问题

- `readPlugins()`（`host-plugin/src/plugins.js:75-94`）只输出带本地化 `meta.title` 的行；网关自身没有 meta，因而被过滤为“内部模块”。
- `setPluginEnabled()`（`plugins.js:114-120`）在服务端拒绝关闭网关，但判断是：
  ```js
  if (typeof row.moduleName === 'string' && row.moduleName.includes(GATEWAY_MODULE))
  ```
  这既会误保护名字里碰巧包含 `dsh-mobile-gateway` 的第三方模块，也无法在 P2 改名/别名后继续命中。
- `readOnly` 仅由 `row.readOnlyReason !== undefined` 决定，插件清单不告诉手机“这是连接依赖”。一旦网关出现在列表里，管理员点开关 → 手机先弹确认框 → 请求才被 409 拒绝，体验错误。
- 若做 P2 别名，所有保护判断散落在单个常量上，容易漏。

### 3.2 方案

1. **精确识别自身模块**：把 `GATEWAY_MODULE` 改为 `SELF_MODULES = new Set(['dsh-mobile-gateway'])`（P2 时加入别名），提供 `isSelfModule(moduleName)`：
   - 精确匹配集合中的名字；
   - 兼容包路径形式（如 `node_modules/dsh-mobile-gateway`，或 scoped 包的尾部 `/<name>`）；
   - **不用**宽泛 `includes`，防止误伤其他插件。
2. **清单直接标记保护态**：
   - `readPlugins` 对自身行输出 `readOnly: true`，并新增可选字段 `protected: true`（`protected` 表示“连接依赖，不可从手机关闭”；`readOnly` 表示“只能电脑端管理”）。
   - 同时返回 `protected: true` 是为了给新 App 正确文案；`readOnly: true` 是让**旧版 APK**（只认 `readOnly`）也不会显示可点的开关。两字段同时给，向后兼容。
   - `setPluginEnabled` 仍保留服务端 409 拒绝（`plugin-protected`，文案“不能关闭手机连接所在的插件”），不依赖客户端禁点。
3. **让网关在插件页可见**：
   - 展示标题：`DeepSeek Harness 移动网关`；描述：`为手机客户端提供 v2 连接、会话与插件内容`；图标：仓库内自有 PNG/SVG 转 `data:image/...`（与现有 icon 白名单一致）。
   - 元数据来源优先级：
     1. 宿主插件管理器能提供 `row.meta`（按宿主 0.2.x 的插件清单/导出约定确认字段位置，当前 `plugins.js` 读的是 `row.meta.title/description/icon`）；
     2. 若宿主不支持网关包的展示元数据，则由 `readPlugins` 在发现自身行但缺 `meta` 时**合成一条只读展示行**（使用真实 `row.entryId`，固定标题/描述/图标，`enabled`/`phase` 取宿主值，`readOnly`/`protected` 为真）。
   - 排序：自身网关固定置顶，其余按标题或宿主返回顺序；仍受 30s 缓存与 `refresh=1` 控制。
4. **App 侧**：
   - `DshPlugin` 增加可选字段 `protected`（默认 false），解析 `map['protected'] == true`。
   - 行内状态标签：`protected` 显示“连接依赖 · 不可关闭”，普通只读显示现有“电脑端管理”；开关禁用条件改为 `admin && !readOnly && !protected`。
   - `Semantics` 明确 disabled 状态与原因，避免读屏只读到一个不可操作开关却不知道原因。
   - 插件页说明补一句：“移动连接插件受保护，需要在电脑端管理。”

### 3.3 测试

- `host-plugin/test/plugins.test.js`：
  - 自身模块行即使无 `meta` 也出现在清单，`readOnly=true`、`protected=true`、标题固定；
  - `setPluginEnabled(gatewayEntry, false)` 仍返回 409 `plugin-protected`；
  - 名字包含 `dsh-mobile-gateway` 子串但非自身的模块（如 `my-dsh-mobile-gateway-tools`）**不被**误判为自身；
  - 普通插件返回 `readOnly` 语义不变，不带 `protected`（省略而非 `false`）。
- Flutter：`models.dart` 解析 `protected` 缺省/false/true；`plugins_screen` widget 测试开关禁用与文案；重生成 `plugins.png` golden。

---

## 4. P1：插件内容来源与 v4/悬浮窗对齐

### 4.1 现状与缺口

- 宿主 `src/plugin-content.js` 返回官方六区（交付物、子智能体、共享任务、后台任务、计划与待办）与第三方 fallback（`others`，`plugin` 字段是 `plugin:<name>` 事件去掉前缀后的名字）。
- Flutter `PluginContentPanel` 的“其他插件数据”只展示 `[plugin, kind, summary]`（`plugin_content.dart:340-372`），没有按插件分组、没有插件显示名、不能按插件折叠。
- 悬浮窗方案假设“从右侧抽屉里选中的插件”，但现有右抽屉没有插件选择器；v4 又要把右抽屉搬进 `⋮ → 会话工具` Sheet。若不做来源层，插件内容在 v4 里只是一组无主的数据区，浮窗无从绑定。

### 4.2 协议增量（保持旧字段不动）

在 `GET /api/mobile/v1/sessions/:id/plugin-content` 响应中**新增可选字段**：

```json
{
  "plans": {},
  "deliverables": [],
  "subagents": [],
  "tasks": [],
  "jobs": [],
  "others": [
    { "plugin": "forge", "kind": "pull-request", "summary": "...", "pluginTitle": "Forge 变更请求" }
  ],
  "sources": [
    { "id": "builtin:deliverables", "title": "交付物", "kind": "builtin" },
    { "id": "builtin:subagents", "title": "子智能体", "kind": "builtin" },
    { "id": "plugin:forge", "title": "Forge 变更请求", "kind": "plugin", "count": 3 }
  ]
}
```

规则：

- `sources` 只做索引，不复制内容；`count` 只统计已投影到 `others` 的条目，不泄露被 `pluginRecords` 开关挡住的原始记录。
- `pluginTitle` / `sources[].title` 由宿主把 `plugin` 前缀与宿主插件清单的 `meta.title` / 模块名匹配得到；匹配不到时回退原始 `plugin` id，不暴露模块路径、配置、凭据。
- 内置六区归为 `builtin:*` 来源；第三方只来自 `others`。`pluginRecords: false` 默认不变，脱敏/限长逻辑不变。
- 字段可省略：旧宿主/旧 App 各自按原有字段运行；同一版本内不做 `features` 门控（APK 目前不读 `features`，跨端能力需同版发布，见插件开发文档 §7）。
- 在 `contract/` schema 与夹具中补充 `sources` 与 `pluginTitle`，新增契约测试。

### 4.3 App 侧渲染

1. **来源分组**：`PluginContentPanel` 优先按 `sources` 渲染；“其他插件数据”内部按 `plugin` 分组，组头显示 `pluginTitle`（回退 `plugin`），计数、5 行折叠、单区重试沿用现有规则。无 `sources` 时保持现状（单区平铺）以兼容旧宿主。
2. **插件页关联（可选但推荐）**：插件页顶部仍是网关依赖卡；不新增“插件内容”全局入口（内容始终是会话级）。若后续做插件详情，只放展示字段与“查看本会话内容”跳转，不暴露配置。
3. **v4 入口**：v4 实施时，插件清单保留左抽屉底部“插件”；插件内容整体进入 `⋮ → 会话工具` Sheet，打开/关闭沿用轮询生命周期（v4 文档已列）。分组头是后续悬浮窗的入口锚点。
4. **悬浮窗对齐**：更新 `DeepSeek-Harness-插件悬浮窗方案.md` 的入口描述——从“右抽屉选中的插件”改为“插件内容分组头/来源卡片上的浮窗操作”，浮窗绑定 `source.id`（`builtin:*` 或 `plugin:*`），内容由同一 `PluginContentPanel` 按来源过滤渲染。本方案不实现浮窗，只提供稳定 `source.id` 与标题。

### 4.4 测试

- 宿主：`plugin-content.test.js`：官方区仍只出现在对应字段；`others` 分组正确；`pluginTitle` 匹配与回退；`pluginRecords:false` 下不出现持久记录；`sources[].count` 与投影一致。
- Flutter：`plugin_content` 测试覆盖有/无 `sources` 两种响应、未知插件回退原始 id、分组折叠、原有单区失败重试；不改动审批/任务/后台任务轮询逻辑。
- 兼容：旧 `contract/fixtures` 无 `sources` 时渲染不报错；新响应在旧模型里被忽略。

### 4.5 桌面配对/设备管理面板（设置页 client 半）

手机端已有配对与设备管理，但宿主桌面端此前只能靠 `tools/pair.mjs` 签发配对串；补一个原生桌面面板，让主人无需命令行即可完成配对与设备维护：

- **挂载位置**：`package.json` 声明 `exports["./client"]: "./client/client.js"` 与 `dsh.client`（`platform:"web"`、`immediately:true`、注入 `@deepseek-ai/dsh-client-locale` + `@deepseek-ai/dsh-client-ui-renderer`）。`client.js` 为无构建普通 JS，经 `window.__ModuleLoader__.load` 注册，`apply(ctx)` 用 `ctx.slots.inject('settings.section', ...)` 注册 `id:'mobile-gateway'`、`label:'移动网关'`，排在设置页常规项之后（order 25）。
- **界面**：状态卡（宿主/版本/聚合配对地址/通道开关/宿主线路）、配对卡（生成/重新生成、120s 倒计时、SVG 二维码 img、可复制 `dshpair://` 串）、设备卡（列表、改名、作用域下拉、撤销二次确认）；加载/空态/错误/成功提示齐全，样式沿用宿主 `--dsw-*` token 与明暗主题，前缀 `dshmg_` 避免撞名。
- **控制面 API**（固定前缀 `/api/mobile-gateway/panel`，**不放在 `/api/mobile/v1`**）：
  - `GET /status`：状态、`lines`、`pairingUrls` 聚合、`ticketTtlMs`、通道开关与 `scopes`；绝不返回 `cloudflare.token` 或任何设备密钥。
  - `POST /pairing`：调用 `issuePairing`，用 `qrcode` 在宿主本地生成 SVG，返回 `uri/qrSvg/expiresAt/ttlMs/urls`；票据只出现在 URI 负载中，不单独返回。
  - `GET /devices`、`PATCH /devices/{id}`（`name` 1–64 / `scope` 枚举）、`DELETE /devices/{id}`（`dropDeviceStreams` 立即断开 SSE）。
  - 配对地址顺序：`hostLines()` → 启用时的 `ingress.host:port`（通配绑定枚举非回环 IPv4）→ 无地址时回退 `webServer.host:port`（开发默认 `127.0.0.1:3090`，配合 `adb reverse`）。
- **本地访问守卫**：路由 `auth:'anonymous'`（桌面浏览器/桌面壳不共享手机设备凭据），handler 内强制检查：peer 仅回环/私有/链路本地/CGNAT/ULA；`Host` 必须是 `localhost` 或本地地址字面量（防 DNS rebinding）；拒绝 `Forwarded`/`Via`/`X-Forwarded-*`/`X-DSH-Via`/`X-DSH-Instance`、`dsh_pair`/`dsh_lan` cookie、`Sec-Fetch-Site: cross-site`；`Origin` 存在时必须与 `Host` 同源；POST/PATCH 必须 `application/json`（阻止简单跨站请求）。移动 ingress/隧道只放行 `{basePath}/*` 与 `/rtc/ws`，面板路径天然不可达。
- **测试**：`host-plugin/test/panel.test.js` 覆盖本地/代理/公网/跨站/代理 cookie 拒绝、状态不泄露 token、配对 URI/QR 与无票据字段、设备列表改名调权撤销且不暴露密钥、方法/路径/Content-Type 校验，以及 client bundle 的 `settings.section` 注册；宿主全量 130/130。真实 dev 宿主已验证 `/api/mobile-gateway/panel/status`、配对签发与转发头/跨站 403，且宿主 boot graph 已包含 `dsh-mobile-gateway/client.js`。
- **边界**：面板尚未接入宿主 `remote-access` 主体/密码模型，依赖本地来源 + 同源检查；管理端不做“至少保留一台 admin”强制（缺失时可重新扫码配对）；LAN 零接触配对仍待后续。

---

## 5. P2：分发与 fork 发布名

### 5.1 两个形态

| 形态 | 包/模块 | 适用 | 结论 |
|---|---|---|---|
| A 独立 v2 网关 | `dsh-mobile-gateway`（现状，MIT，private） | 本地开发、隔离 profile、作为 v4 回退通道 | **现在保持不变**，不建议在发布前改包名 |
| B v4 fork 上游 | 源码基线 `WNLUO/dsh-mobile-plugin`（npm `dsh-outer-link` 0.5.177）内嵌 v2 | 想要 v1/v2 单一插件、热更不断、面板入口 | 等 v4 M1–M4 实施时再定发布名 |

### 5.2 发布名规则

1. **不占用上游名**：fork 的 npm 包不得叫 `dsh-mobile-plugin` 或 `dsh-outer-link`，避免与上游及已有二改包混淆/覆盖；源码目录 fork 时继续保留 upstream remote，只改发布名。
2. **展示名**：插件清单标题用 `DeepSeek Harness 移动插件`，描述写清“移动端 v1/v2 连接与扩展”；模块内部 `name` 与 v1 身份保持上游预期值，避免上游 `impl.js`、配置键、`dshMobilePluginRuntime` 失效。
3. **候选包名**：优先无 scope、可读的 `deepseek-harness-mobile-plugin`（发布前必须查 npm 占用与许可证/商标风险）；若不可用，退回带 scope 的私有包名或内部 registry，不自行加 `@deepseek` 官方 scope。
4. **共装互斥**：v4 装配时检测 `dshMobilePluginRuntime` 是否已有提供者；若同时装了 `dsh-mobile-gateway`、`dsh-mobile-plugin` 或 `dsh-outer-link`，启用时直接拒绝并提示先卸载另一个；文档写清三选一，不靠端口/服务类型“碰巧错开”。
5. **真到改包名时**（例如用户决定公开新包并废弃 `dsh-mobile-gateway`）：
   - 新包名 + `aliases`/保护集合同时含新旧名；`cordis.yml` 提供迁移脚本；
   - 存储从 `$DSH_HOME/storages/dsh-mobile-gateway/` 双读旧路径、首次启动原子迁移到新目录（保持 `0600`），或直接继续复用旧目录并在文档标明为兼容路径；
   - mDNS 服务类型、TXT 字段、`/api/mobile/v1`、配对 AAD、DataChannel、`dshpair://` 全不改，手机端零改动；
   - 旧包发最后版本说明并标 deprecated；测试覆盖旧配置加载、旧存储读取/迁移、保护匹配。

---

## 6. 执行清单与验收

### 6.1 文件清单

| 层 | 文件 |
|---|---|
| 宿主插件 P0 | `host-plugin/package.json`、`README.md`、`src/index.js`、`src/discovery.js`、`src/rtc/tunnel.js`、`src/plugins.js`、相关注释文件；`host-plugin/test/plugins.test.js`、discovery 相关测试 |
| 桌面面板 | `host-plugin/src/panel.js`、`src/routes.js`、`client/client.js`、`test/panel.test.js`、`package.json`（`./client`、`dsh.client`、`qrcode` 依赖）、`README.md` |
| 契约 P0/P1 | `contract/PROTOCOL.md`、`contract/openapi.yaml`、schema/夹具（`sources`、`pluginTitle`、`protected` 可选字段） |
| App P0/P1 | `flutter_ui/lib/models.dart`、`screens/plugins_screen.dart`、`plugin_content.dart`、对应测试与 `test/goldens/plugins.png` |
| 文档 P0/P1 | 本文、`README.md` 文档索引/命名约定、`DeepSeek-Harness-插件开发文档.md`、`DeepSeek-Harness-插件集成方案-v4.md`、`DeepSeek-Harness-插件悬浮窗方案.md`、`DeepSeek-Harness-手机端美化开发文档.md` |

### 6.2 验收

- [x] 用户可见处不再出现裸 `DSH`（grep 白名单之外为 0）；插件 README 标题为 `DeepSeek Harness 移动网关（dsh-mobile-gateway）`。
- [x] 已配对设备仅升级插件（不动配置/存储/路由/mDNS 服务类型）仍可连接、拉取会话与插件内容。
- [x] 插件页置顶显示“DeepSeek Harness 移动网关”，开关禁用且标注“连接依赖 · 不可关闭”；旧版 APK 因 `readOnly:true` 同样禁点；绕过客户端仍被服务端 409 拒绝。
- [x] 名字包含 `dsh-mobile-gateway` 子串的第三方模块可正常开关，不被误保护。
- [x] `/plugin-content` 新响应含 `sources`/`pluginTitle`，旧响应仍能渲染；`pluginRecords:false` 不泄露持久记录；未知插件回退原始 id。
- [x] `host-plugin` 全量测试（130/130）通过；`flutter analyze` 无问题；`flutter test`（152/152）与更新后的 golden 通过。
- [x] 桌面设置页“移动网关”面板可生成一次性二维码/复制配对串、查看设备并改名/调作用域/撤销；面板路由不暴露于手机入口/隧道，本地来源与同源/转发头检查有单测与真实 dev 宿主验证。
- [x] 文档索引、命名约定、v4/悬浮窗/开发文档互相链接，无旧 `DSH-*.md` 链接。

### 6.3 风险与待定

| 风险/待定 | 说明 | 缓解 |
|---|---|---|
| 宿主插件的展示元数据字段未核实 | 已核实：宿主读取 `package.json` 的 `icon`/`description` 与 `locale/*.json` 的 `meta`；本插件已补齐并经宿主 `readPluginMeta` 验证，`readPlugins` 仍保留合成自身展示行的兜底 | 已解决 |
| mDNS 标签变长 | `DeepSeek Harness-` + 32 位 instanceId 接近 DNS-SD 单标签长度上限 | 复用 `label()` 截断/清洗并加单测；旧记录按 TTL 120s 自然过期；App 不解析该标签 |
| 第三方 `plugin` 前缀与插件清单 id 对不上 | `plugin` 来自事件记录前缀，清单 id 是 `entryId` | 宿主按模块名/标题匹配，匹配不到回退原始 id，不做模糊猜测 |
| fork 发布名/商标与 npm 占用 | `deepseek-harness-*` 可能已存在或涉及命名指向 | 只作为候选；发布前查重；否则用私有/带 scope 名称，不冒充官方包 |
| 同时存在多份移动插件 | v1 上游、fork、v2 网关都会占端口/mDNS/常驻资源 | v4 启动时检测运行时提供者并互斥提示；本文只写规则，实施随 v4 |
| 增量字段跨版本 | 旧 APK 不读 `protected`/`sources`，也不支持 `features` 门控 | `readOnly` 兜底旧 APK 禁点；新字段全部可选；同版发布并写兼容说明 |
| 桌面面板本地访问模型 | 面板路由为 `anonymous` + 本地同源守卫，尚未接宿主 `remote-access` 主体/密码；同机恶意进程或受信局域网浏览器仍可操作 | 依赖路径隔离（不在手机入口/隧道暴露）+ 转发头/cookie/Origin/Host 守卫；文档明示只在受信本机/局域网使用，后续接宿主主体模型 |
