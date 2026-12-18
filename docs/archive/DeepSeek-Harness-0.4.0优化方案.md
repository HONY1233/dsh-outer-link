# DeepSeek Harness 手机端 0.4.0 优化方案

> **状态**：已实施（0.4.0，2026-12-15 提交 `708c7a2e`）；本文冻结为 0.4.0 阶段记录，总纲见 [`DeepSeek-Harness-插件与APK总体规格书.md`](../spec/DeepSeek-Harness-插件与APK总体规格书.md)
> **基线**：`0.3.0 (4)`，Flutter 167 测试 / 12 golden、宿主插件 126、v2 插件 142
> **建议版本**：`0.4.0 (5)`（协议新增可选端点与字段，功能项较多）
> **范围**：会话模式选择、插件分类折叠与开关、设置页收敛、左抽屉信号强度与当前连接模式
> **原则**：不新增权限、不新增原生依赖、不改 E2EE/Keystore/签名边界；协议只做向后兼容的增量字段与端点

---

## 1. 一页结论

本轮做四件事，全部围绕“少而清楚”：

1. **会话模式**：接入宿主的 Agent 预设（标准模式 / PTC 模式 / 极简模式 / 创造模式），在空白对话页和尚未发送第一条消息的空白会话上可选择；会话开始后只显示当前模式、不可切换（宿主本身拒绝中途更换，避免伪造能力）。
2. **插件页**：宿主 `/plugins` 从扁平条目升级为“分类 + 条目”，官方插件按宿主 bundle/分类折叠展示，每个插件/插件包有开关；新增“自己安装的插件”分组；网关自身仍置顶且受保护；保留旧 `items` 字段兼容旧客户端。
3. **设置页**：主页面收敛为“主机卡 + 入口列表”，把现有庞大的线路列表、P2P、Tailnet、自动选路统一收进 **连接与线路** 子页；外观、已配对设备、关于各自成页，删除配对保留在底部。
4. **左抽屉主机卡**：增加 4 格信号强度与当前连接模式（P2P 直连 / 局域网 / Tailnet / Cloudflare / 公网 HTTPS / 本机转发），并显示延迟；连接摘要由 Kotlin 统一计算，Flutter 只渲染。

预计 **6.5–8.5 人日**，按 M0–M5 顺序实施。

---

## 2. 现状与问题定位

| 需求 | 当前实现 | 问题 |
|---|---|---|
| 当前会话模式 | 宿主已有 `agentPresets` 服务与 `agentPresets/list`、`agentPresets/select`；协议 `SessionRow.agentPreset`、`CreateSessionRequest.agentPreset` 已存在 | Kotlin `DshApi.createSession` 没透传 `agentPreset`，仓储/桥/Flutter 状态没有模式字段；Flutter `DshSession` 未解析 `agentPreset`；界面无模式选择器 |
| 插件分类与开关 | 宿主只调用 `pluginManager.listPlugins()` 返回扁平 `items`；Flutter `PluginsScreen` 单列表平铺 | 官方插件和自装插件混在一起，无法折叠；宿主 `listBundles()` 已有 `official`/`installed`/`rows`/bundle 元数据与 `setBundleEnabled`，但未使用；Kotlin `PluginInfo` 与 `BridgeState` 漏了 `protected`，受保护标记实际依赖 Flutter 默认值 |
| 设置页杂乱 | 单个 `ListView` 依次放主机卡、外观、完整线路列表、P2P、Tailnet、自动选路、已配对设备、关于、解除配对 | 首屏被线路和连接诊断淹没；线路相关操作分散在“线路”和“连接”两段 |
| 左抽屉连接信息 | `DshDrawerHostCard` 只显示主机名、原始地址、在线状态胶囊和权限胶囊 | 没有信号强度与连接模式；Kotlin 有 `transports`/`p2p`/`p2pLine`/`tailnet` 状态，但没有聚合后的“当前连接摘要” |

---

## 3. 方案 A：当前会话模式（Agent 预设）

### 3.1 宿主语义（必须先对齐）

DeepSeek Harness 的“模式”即 **Agent 预设**（`agentPresets`）：

- 内置预设：`标准模式`、`PTC 模式`、`极简模式`、`创造模式`（具体以宿主 `agentPresets/list` 返回为准）。
- 预设决定该会话可用的工具、提示词与技能；**只能在会话开始第一回合之前选择**。第一回合开始后宿主返回 `agent-preset/locked`，不允许中途切换。
- 因此手机端不做“假切换”：
  - 空白对话页：可选，首条消息创建会话时随 `createSession` 传入 `agentPreset`。
  - 已存在的空白会话（`blank == true` 且尚未开始回合）：可选，调用新端点切换。
  - 已开始会话：只显示当前模式（锁定图标/提示“会话开始后模式不可更改”），不提供可点击切换。
  - 子智能体只读会话：不显示模式选择。

### 3.2 UI 设计

**空白对话页**

- 工作区选择器右侧增加 `模式` 轻量选择器（例如 `[标准模式 ▾]`），与现有工作区选择器同一行、同样弱化样式。
- 首次打开读取预设清单；默认选中 `isDefault: true` 的预设；无清单或宿主版本过旧时隐藏选择器，保持现状。
- 选择后仅保存在页面状态，不创建会话；首条消息时作为 `agentPreset` 传给 `createSession`。
- 非管理员设备：选择器显示当前模式但不可改变，提示“需要管理员设备才能切换模式”。

**对话页**

- 在输入区底行（模型 seat 左侧或上方）增加紧凑模式 chip：
  - 空白会话且管理员：可点击打开 `模式` Sheet，选择后调用 `selectAgentPreset`；成功后更新当前状态。
  - 已开始会话：只读显示，带锁图标；不可点击（或点击提示不可更改）。
  - 运行中同样视为已开始，锁定。
- 会话工具 Sheet 的环境区追加一行“会话模式：标准模式”。

**模式选择 Sheet**

- 标题“选择会话模式”，副标题说明“模式决定该会话可用的工具与能力，开始对话后不可更改”。
- 列表项：模式名、说明、默认标记；`broken`/不可用的预设置灰并标“暂不可用”；当前选中项打勾。
- 加载中/失败/宿主不支持：轻提示 + 重试，不阻塞输入。

### 3.3 协议增量

1. `features` 增加 `agentPresets`（旧宿主不声明时客户端按不支持处理）。
2. `GET /agent-presets`（需 **viewer** 及以上）
   - 返回：`{ ok: true, unavailable?: boolean, items: [{ id, name, description, isDefault, available }] }`
   - 只返回展示字段；宿主预设激活失败只标 `available: false`，不把内部路径/诊断原文下发。
   - 宿主没有 `agentPresets` 服务时返回 `unavailable: true` 或 404，客户端隐藏/置灰选择器。
3. `POST /sessions/{id}/mode`（需 **admin**）
   - 请求：`{ "agentPreset": "<id>" }`（字段名沿用既有 `agentPreset`，界面文案叫“模式”）。
   - 成功：`{ "ok": true, "agentPreset": "<committed id>" }`。
   - 错误：`409 mode-locked`（会话已开始）、`404 mode-not-found`、`400 invalid-argument`、`403 scope-denied`、`503 modes-unavailable`；错误文案友好化，`409` 明确提示“会话已开始，模式不可更改”。
4. `POST /sessions` 已支持 `agentPreset`，无需新增字段；补齐客户端透传与契约夹具。
5. `GET /sessions`、`GET /sessions/{id}` 保证返回 `blank` 与 `agentPreset`（列表行已有 `agentPreset`，详情/打开会话路径补齐）。

### 3.4 实现链路

**宿主插件**

- 新增 `host-plugin/src/modes.js`：
  - 读取：优先 `ctx.get('agentPresets')` 的 `list()`/`remoteExportList()`，或走 `typertGateway.invoke({ namespace: 'agentPresets', method: 'list', args: {}, peer })` 兜底（与 `models.js` 同模式）。
  - 选择：`sessionController.resolveAgent(sessionId)` 取得 live Agent 后调用 `agentPresets.select(agent, id)`；或通过 `typertGateway` 调 `agentPresets/select`（`agentId` + `agentPreset`）。两者都做超时（15s）与错误码映射。
  - 不返回模块路径、预设配置 YAML、内部激活诊断。
- `sessions.js`：`createSession` 已处理 `agentPreset`；补 `GET /sessions/{id}` 行的 `blank`/`agentPreset`；注册 `/agent-presets` 与 `/sessions/{id}/mode` 路由。
- 契约：`contract/PROTOCOL.md`、`contract/openapi.yaml`、`contract/fixtures/` 更新并校验。

**Kotlin**

- 模型：`AgentPresetInfo`、`AgentPresetsResponse`、`SessionModeRequest/Response`（沿用 `agentPreset` 字段）。
- `DshApi`：`agentPresets(credentials)`、`selectSessionMode(credentials, sessionId, agentPreset)`、`createSession(..., agentPreset)`。
- `SessionRepository` / `AppState`：
  - `agentPresets`, `agentPresetsLoading/Error/Unavailable`, `selectingAgentPreset`。
  - `ConversationState` 增加 `agentPreset`、`blank`、`selectingMode`、`modeError`；`openSession(row)` 复制 `row.agentPreset`/`row.blank`；发送第一条消息后把本地 `blank` 置为 `false`（以宿主事件/响应为准，同时防止界面误以为还能切换）。
  - `createSession(workspaceId, agentPreset)` 透传；新增 `loadAgentPresets()`、`selectSessionMode(agentPreset)`。
  - `DshSession` 解析 `agentPreset`（Kotlin 已有字段，补进桥状态与 Flutter 模型）。
- `DshBridge` / `BridgeState`：新增 `loadAgentPresets`、`selectSessionMode` 方法，状态推送模式列表与当前会话模式。

**Flutter**

- 模型：`DshAgentPreset`；`DshAppState` 增加 `agentPresets` 及加载/错误/不可用字段；`DshConversation` 增加 `agentPreset`、`blank`、`selectingMode`、`modeError`；`DshSession` 增加 `agentPreset`/`blank`。
- `bridge.dart`：`loadAgentPresets()`、`selectSessionMode(String agentPreset)`、`createSession({workspaceId, agentPreset})`。
- `conversation_screen.dart`：
  - 空白页状态 `_blankPresetId`（初始取默认预设）；选择器与工作区选择器并排。
  - `_sendFirst` 传 `agentPreset`；失败恢复草稿时保留所选模式。
  - 对话页输入区加模式 chip；打开统一模式 Sheet（空白页与对话页复用）。
  - 锁定态文案、语义标签、非管理员提示。
- 测试：新增 `session_mode_test.dart`，更新 `v4_test.dart`、`layout_test.dart`、`semantics_test.dart` 与相关 golden。

---

## 4. 方案 B：插件分类折叠与开关

### 4.1 目标与分类

插件页从上到下：

```text
插件                              刷新
[搜索插件（可选 P1）]

┌ DeepSeek Harness 移动网关 ─────┐
│ 连接依赖 · 不可关闭        [锁/关] │   ← 固定置顶、受保护
└────────────────────────────────┘

官方插件
  ▸ 内置插件                12 · 8 运行中
  ▸ 语音输入                 1 · 已关闭
  ▸ 自动审查                 1 · 运行中
  ▸ 终端                     1 · 已关闭
  …（官方按宿主 bundle/分类，默认折叠）

自己安装的插件
  ▾ 我的插件名称             1 · 运行中
      └ 组件行 …               [开关]
  ▾ 另一个自装插件 …
```

- **官方插件**：由宿主插件清单归类，优先按 `pluginManager.listBundles()` 的 bundle（`official`、`optional`、bundle `meta.title`/`rows`）分组：
  - 宿主自带基础 bundle（如 base/web-app）中的可展示条目归入 **内置插件** 分类；
  - 官方可选/实验性 bundle 各自成为可折叠分类（标题取 bundle 元数据，如“语音输入”“自动审查”）；
  - 官方连接器类 bundle 若已安装，归入官方分类（“连接器”或各自 bundle 标题）。
- **自己安装的插件**：`official == false` 且为 profile 安装依赖的 bundle（含用户自行安装的第三方插件），每个 bundle 一个可折叠分组；没有任何自装插件时显示空态“还没有自己安装的插件，可在电脑端插件管理中安装”。
- **移动网关**：仍固定在顶部，带 `protected: true`、`readOnly: true`，不可关闭。
- 每个分类默认折叠（保留展开状态于页面内；可选后续持久化到 `UiPrefs`）。展开后显示条目行：图标、标题、说明、运行状态、开关。
- 分类头显示：折叠箭头、标题、数量、“x 个运行中/异常”摘要；bundle 类型分类头右侧提供 **bundle 级开关**（受保护/只读锁定）。
- 兼容旧宿主：如果 `/plugins` 没有 `groups` 字段，客户端把 `items` 作为一个“插件”分组展示，行为不退化。

### 4.2 协议增量

保留现有字段与端点：

- `GET /plugins?refresh=1` 响应新增可选 `groups`（旧客户端忽略）：
  ```json
  {
    "ok": true,
    "unavailable": false,
    "items": [ /* 原 PluginInfo 平铺，保持兼容 */ ],
    "groups": [
      {
        "id": "g_core",
        "title": "内置插件",
        "description": "",
        "kind": "official",
        "defaultExpanded": false,
        "bundle": null,
        "items": [ /* PluginInfo + 可选 bundleId/component */ ]
      },
      {
        "id": "g_bundle_ab12",
        "title": "语音输入",
        "kind": "official",
        "defaultExpanded": false,
        "bundle": { "already-enabled": true, "enabled": false, "toggleable": true, "protected": false },
        "items": [ /* 声明行，可能无 entryId（bundle 未启用时） */ ]
      },
      {
        "id": "g_installed_xy34",
        "title": "我的插件",
        "kind": "installed",
        "defaultExpanded": true,
        "bundle": { "enabled": true, "toggleable": true, "protected": false },
        "items": [ /* 组件行 */ ]
      }
    ]
  }
  ```
  - 对外 `id` 用稳定不透明 id（例如按 bundle 名哈希），不下发模块路径、bundle 包名、配置或凭据；宿主内部用 id 映射回 bundle 名/entryId。
  - `items` 中保留现有 `PluginInfo` 字段，补齐 `protected`；可加可选 `bundleId`/`component`，旧客户端忽略。
- `POST /plugins/{id}/enabled`（现有 entry 开关）保持。
- 新增 `POST /plugins/bundles/{groupId}/enabled`（需 **admin**）：
  - 请求 `{ "enabled": true|false }`，响应 `{ "ok": true, "enabled": ... }`。
  - 宿主调用 `pluginManager.setBundleEnabled(bundleName, enabled)`；受保护、只读（`readOnlyReason`）、宿主自身/网关依赖返回 `409`；未知 id 返回 `404`；宿主无插件管理服务返回 `503`。
  - 用于启用/停用官方可选 bundle 及自装插件包；bundle 关闭时其组件行不可单独开关（`items[].enabled=false`、`toggleable=false` 或客户端按分组状态锁定）。
- 响应缓存仍为 30 秒，`?refresh=1` 绕过；开关后服务端主动清缓存并返回刷新后的清单或由客户端再拉取。

### 4.3 宿主插件实现

`host-plugin/src/plugins.js`：

- 读取 `manager.listPlugins()` 后，若存在 `manager.listBundles()` 则调用它：
  - 建立 `entryId -> bundle` 与 `moduleName -> bundle` 映射；
  - bundle 分类：
    - `official`: `bundle.official === true` 或 bundle/模块属于官方安装（`@deepseek-ai/` 包名、`availability === 'installation'` 或 `optional`）；
    - `installed`: 非官方且 `bundle.installed === true`（profile 依赖），或非官方且非 `@deepseek-ai/` 模块；
    - 无法归类的条目放“其他”或按原有 `items` 顺序，不丢弃。
  - bundle 行（含未启用 bundle 的声明行）带展示元数据；没有 `meta.title` 的内部模块继续过滤，不额外暴露。
  - 网关自身固定置顶到 `items`/固定单独处理，并带 `protected: true`。
- 无 `listBundles()`（旧宿主或测试替身）：退化为按 `@deepseek-ai/` 前缀判断官方/其他，生成两个分组，不返回 bundle 级开关。
- 列表排序：网关置顶 → 官方分类（内置在前，其余按标题/宿主顺序）→ 自己安装的插件；分类内保持宿主条目顺序。
- 错误：单条插件元数据异常不影响其他项；`listBundles` 抛错时回退扁平 `items`，不整体失败。

**Kotlin / Flutter**

- Kotlin 模型补 `PluginInfo.protected`，新增 `PluginGroupInfo`/`PluginBundleState`；`PluginsResponse` 解析 `groups`；`BridgeState` 推送 `groups` 与 `protected`。
- 新增 bridge `setPluginBundleEnabled(groupId, enabled)`；仓储 `editingPluginGroupId` 或复用 `pluginTogglingId`（用 `bundle:<id>` 区分）并刷新清单。
- Flutter `models.dart`：`DshPluginGroup`、`DshPluginBundle`，`DshAppState.pluginGroups`。
- `plugins_screen.dart` 重写为分组列表：
  - 顶部网关卡固定；
  - `_expandedGroups` 集合控制折叠；分类头点击展开/收起并带 `Semantics(button, expanded)`；
  - 分类头右侧 bundle switch（toggling 时 spinner）；组件行沿用现有卡片和开关；
  - 确认弹窗文案区分“关闭插件/插件包”，保持 admin 校验、二次确认、protected/readOnly 锁定逻辑；
  - 搜索（可选 P1）仅在客户端按标题/说明过滤，命中时自动展开所在分组。
- 修复 `protected` 从宿主 → Kotlin → BridgeState → Flutter 的完整透传（当前 Kotlin 两处缺失）。

---

## 5. 方案 C：设置页收敛

### 5.1 信息架构

设置主页面从长列表收敛为：

```text
设置
┌ 主机卡：主机名 · 地址 · 当前权限 ┐

连接
  📶 连接与线路
     P2P 直连 · 32ms          [信号条] ›

应用
  外观（玻璃强度）                ›
  已配对设备（3 台）              ›
  关于（版本、源码、许可证）        ›

[删除这台电脑的配对]
```

- **连接与线路** 子页承载原来的“线路”和“连接”两段全部内容：
  1. 当前连接摘要卡：模式、信号条、延迟、当前地址；按钮“探测线路”。
  2. 线路列表：现有 `_TransportTile`（当前/可达/延迟/只读/上移/下移/删除/点击切换），顶部“添加线路”。
  3. 高级连接：
     - P2P 线路（WebRTC）开关 + 状态 + 错误；P2P 通道测试/重测；P2P 隧道测试。
     - 内嵌 Tailnet 开关 + 状态 + 错误 + 打开登录页。
     - 自动选路开关。
- **外观** 子页：现有玻璃强度三档选择与说明。
- **已配对设备** 子页：现有设备列表、改名、权限切换（仅管理员且非当前设备）、撤销、当前权限文案；错误与加载态保留。
- **关于** 子页：版本、源码地址、开源许可证、第三方声明。
- 所有子页复用现有 `DshBackdrop` + 玻璃 AppBar；共享路由框架（可抽 `SettingsSubpage`），主页面不再直接渲染长表单。
- 现有功能零丢失：每一个旧控件都有明确落点，测试逐个验证；设置主页面只保留入口与摘要。

### 5.2 影响文件与测试

- 新增：`connection_settings_screen.dart`（或 `settings_subpages.dart` 内的分页组件）、`devices_settings_screen.dart`、`about_settings_screen.dart`。
- 修改：`settings_screen.dart`（主页面 + 入口路由）、`settings_screen_test.dart`、`layout_test.dart`、`glass_test.dart`、`semantics_test.dart`、`golden_test.dart`；更新 `settings.png`，新增 `connection_settings.png`（如需要）。
- 现有测试中的“添加线路/P2P 开关/Tailnet/自动选路/设备权限/外观玻璃”迁移为先点击入口再断言。

---

## 6. 方案 D：左抽屉信号强度与当前连接模式

### 6.1 连接摘要模型

Kotlin 仓储统一派生 `connection` 摘要（避免 Flutter 猜测线路类型）：

```kotlin
data class ConnectionSummary(
    val mode: String,        // p2p | tailnet | lan | loopback | cloudflare | https | offline
    val label: String,       // P2P 直连 / Tailnet / 局域网 / 本机转发 / Cloudflare / 公网 HTTPS / 未连接
    val signal: Int,         // 0..4 格
    val latencyMs: Long?,
    val connected: Boolean,
)
```

派生规则：

| 条件 | mode | 默认文案 |
|---|---|---|
| `credentials.tunnelEnabled && p2pLine.active` | `p2p` | P2P 直连 |
| 当前线路为 tailnet CGNAT（`100.64.0.0/10`）且 `tailnet.running` | `tailnet` | Tailnet |
| 当前线路为回环地址（`127.0.0.1` / `localhost`，含 adb reverse） | `loopback` | 本机转发 |
| 当前线路为私有地址 / mDNS `.local` | `lan` | 局域网 |
| 当前线路来自宿主发布线路且为 Cloudflare（URL 域名或线路名匹配，如 `trycloudflare`） | `cloudflare` | Cloudflare |
| 其他公网地址 | `https` | 公网 HTTPS |
| 未连接/未探测不可达 | `offline` | 未连接 |

信号强度（0–4 格）：

- 未连接 / 当前线路 `reachable == false`：0 格；
- 有延迟时：`<= 80ms` 4 格，`<= 200ms` 3 格，`<= 500ms` 2 格，`> 500ms` 1 格；
- 在线但暂无延迟数据：3 格（中性，文字显示“— ms”）。

延迟来源优先级：`p2p.latencyMs` → `p2pTunnel.healthMs` → 当前 transport 的 `latencyMs`。

刷新策略：

- 复用现有启动/回前台/换网探测与应用级状态更新；不新增后台常驻轮询。
- 抽屉打开时若最近一次当前线路探测超过 30 秒且应用在前台，触发一次轻量当前线路 `HEAD /health` 计时（只测当前 origin，不扫全部线路），结果写入 `connection.latencyMs`；失败不弹全局错误，只把信号降级/置灰。

### 6.2 左抽屉 UI

`DshDrawerHostCard` 调整：

- 第一行：主机图标 + 主机名 + 右侧 4 格信号条（替代原状态点；信号条按等级着色）。
- 第二行：`连接模式 · 延迟 · 权限`（例如 `P2P 直连 · 32ms · 操作员`）；重连中显示 `重连中` 而不是伪造在线；无延迟显示 `P2P 直连 · — · 操作员`。
- 保留原始地址一行（可选缩略），或放入点击后的主机切换页；避免卡片过高：优先保留模式行，地址改为次要弱化单行，仍支持点击打开主机切换/管理。
- 语义合并：`主机名，信号强/中/弱/无信号，P2P 直连，延迟 32 毫秒，操作员，双击切换电脑`；信号条 `ExcludeSemantics` 防止重复朗读。
- 信号条组件 `DshSignalBars`：零依赖 `CustomPainter`（Tier 0），4 根柱形，无动画（reduced-motion 天然静态），高对比度用实心/描边加粗。

### 6.3 链路改动

- Kotlin：`AppState` 增加 `connection: ConnectionSummary`；`SessionRepository` 在状态更新/探测/P2P 状态变化/打开抽屉请求时重算；`BridgeState` 序列化 `connection`；`DshBridge` 新增 `refreshConnection()`（节流由 Kotlin 判断，或 Flutter 打开抽屉时调用；Kotlin 内部 30s 节流）。
- Flutter：`DshConnectionSummary` 模型、`DshAppState.connection`、`DshDrawerHostCard` 更新、`DshSignalBars` 组件；`SessionListPanel`/`ChatDrawer` 无需感知具体线路逻辑。
- 测试：Kotlin 单测覆盖模式识别/信号阈值/离线与未知延迟；Flutter 测试覆盖 P2P/局域网/Tailnet/Cloudflare/离线文案与语义；更新左抽屉 golden。

---

## 7. 协议、版本与兼容性

| 项 | 增量 | 兼容策略 |
|---|---|---|
| `features` | 增加 `agentPresets` | 旧客户端忽略；新客户端按能力协商 |
| `GET /agent-presets` | 新端点 | 旧宿主 404/不可用→客户端隐藏模式选择 |
| `POST /sessions/{id}/mode` | 新端点 | 旧宿主不支持；客户端只在能力存在时调用 |
| `POST /sessions` | 已有可选 `agentPreset`，补客户端透传 | 旧宿主已支持；旧客户端不传仍用默认预设 |
| `GET /plugins` | 增加可选 `groups`、`items[].protected` 已有 | 旧客户端忽略 `groups`；新客户端无 `groups` 时回退平铺 |
| `POST /plugins/bundles/{id}/enabled` | 新端点 | 旧宿主无此能力→新客户端按 `groups[].bundle` 缺失时隐藏 bundle 开关 |
| 状态桥 `connection` / `plugins[].protected` / `plugins[].groups` | 桥接字段增量 | 均为 Map 字段，旧字段不改名、不删字段 |

版本与文档：

- `android/app/build.gradle.kts`：`versionCode = 5`，`versionName = "0.4.0"`（如确认沿用 0.3.x 可改 0.3.1，但协议新增端点建议 0.4.0）。
- `contract/PROTOCOL.md`、`contract/openapi.yaml`、`contract/fixtures/`、`host-plugin/README.md`、`flutter_ui/README.md`、`android/README.md`、`DeepSeek-Harness-APK开发文档.md`、`DeepSeek-Harness-移动端开发方案.md` 同步更新。
- 不改 `applicationId`、签名、E2EE、Keystore、权限清单、隐私边界；不引入新的第三方依赖（信号条与折叠图标用现有 Material/CustomPainter）。

---

## 8. 实施顺序与工作量

| 里程碑 | 内容 | 估算 |
|---|---|---|
| M0 协议与宿主基础 | `/agent-presets`、`/sessions/{id}/mode`、插件 `groups`/bundle 开关；契约、夹具、宿主单测 | 1–1.5 人日 |
| M1 会话模式端到端 | Kotlin 模型/API/仓储/桥 + Flutter 模型/空白页选择器/会话模式 Sheet/锁定态 + 测试 | 1.5–2 人日 |
| M2 插件分组 UI | 宿主分类映射、bundle 开关、Kotlin `protected`/groups 透传、Flutter 折叠分组与自装分组、确认/锁定/空态 | 1.5–2 人日 |
| M3 设置页收敛 | 主页面入口化、连接与线路子页、外观/设备/关于子页、测试迁移与 golden | 1.5 人日 |
| M4 抽屉信号与连接模式 | Kotlin `ConnectionSummary` 派生、轻量探测节流、Flutter 信号条/主机卡、测试 | 1 人日 |
| M5 回归发布 | 全量测试、golden、320dp/2x/TalkBack、模拟器手动验收、release 构建与文档 | 1–1.5 人日 |
| **合计** | | **6.5–8.5 人日** |

---

## 9. 验收口径

### 9.1 自动化

- Flutter：`flutter analyze` 0 issue；全量测试（预计 167 → ~195+）与 golden 通过；新增/更新 golden 人工检查。
- 宿主插件：现有 126 测试 + 新增模式/插件分组/开关测试全过。
- v2 插件：142 测试保持通过（如触及协议适配同步更新）。
- 契约：`python3 contract/validate.py` 通过。
- Android：`:app:testDebugUnitTest`、`:core:net:testDebugUnitTest`、`:app:lintDebug` 通过；debug 构建成功。
- 新增布局/无障碍：390dp@200% 字体、320dp、reduced-motion、TalkBack 语义合并测试通过。

### 9.2 手动验收清单

- [ ] 空白页显示模式选择器，默认选中宿主默认模式；切换后发送首条消息，会话以所选模式创建并只发送一次。
- [ ] 模式创建失败/发送失败时草稿与所选模式保留；旧宿主不显示模式选择器。
- [ ] 打开一个空白会话可切换模式；发送首条消息后模式 chip 变为只读锁定，切换被宿主拒绝时提示清晰。
- [ ] 非管理员设备只能看模式，不能切换。
- [ ] 插件页：网关置顶锁定；官方分类默认折叠、可展开/收起；分类内插件开关可切换并二次确认；受保护/只读仍锁定；管理员确认后电脑端立即生效。
- [ ] 自己安装的插件有独立分组（或空态）；自装插件包可开关；旧宿主无 `groups` 时仍显示平铺条目。
- [ ] 设置主页面不再直接铺线路列表；点击“连接与线路”进入子页，线路切换/排序/新增/删除/探测、P2P、Tailnet、自动选路全部可用；外观/设备/关于均可进入且功能不丢。
- [ ] 左抽屉主机卡显示信号格与当前连接模式：LAN、P2P、Tailnet、Cloudflare、离线切换时文案与信号变化正确；延迟更新，离线为 0 格；点击仍打开主机切换。
- [ ] 320dp 与 200% 字体无溢出；TalkBack 朗读信号等级/模式/开关状态。

---

## 10. 风险与决策点

| 风险/决策 | 说明 | 应对 |
|---|---|---|
| 会话模式不可中途切换 | 宿主 `agentPresets/select` 仅允许第一回合前，`agent-preset/locked` 明确拒绝 | 只对空白/未开始会话提供选择；已开始只读显示；不伪造可切换 UI |
| 官方插件关闭后再打开 | `listPlugins()` 不返回已停用 bundle 的组件入口 | 通过 `listBundles().rows` 补声明行；提供 bundle 级开关 `setBundleEnabled`；分组头控制 bundle |
| 插件分类依赖宿主版本 | 旧宿主没有 `listBundles()` 或元数据格式变化 | 双路径 fallback；所有新字段可选；契约测试覆盖旧字段/缺失 `groups` |
| `protected` 字段丢失 | Kotlin 与 BridgeState 当前未透传 | 本轮补齐并加序列化/宿主→UI 测试，服务端 409 继续兜底 |
| 探测耗电/频繁请求 | 信号刷新若每次开抽屉探测所有线路会浪费 | 只对当前 origin HEAD 计时，30 秒节流，后台不轮询 |
| 设置拆分后测试大量改写 | 现有测试依赖长页面滚动定位 | 先抽子页测试辅助函数；逐项迁移，保留所有功能断言；更新 golden |
| 版本号 | 0.4.0 vs 0.3.1 | 建议 0.4.0 (5)；如希望延续 0.3.x 系列可降为 0.3.1 (5)，不影响功能范围 |

**待确认的默认选择（如无异议按此实施）**：

1. 模式 = 宿主 Agent 预设，仅未开始会话可选，已开始会话只读。
2. 插件页采用“官方 bundle/分类折叠 + 自己安装的插件分组”，分类默认折叠，开关按 bundle/插件分别控制；不做“一键关闭整个官方分类”的总开关（避免误操作）。
3. 设置主页面全部入口化，线路/P2P/Tailnet/自动选路统一进入“连接与线路”子页。
4. 信号格按延迟阈值 80/200/500ms 划分，在线未知延迟显示 3 格 + “— ms”。
5. 版本号建议 `0.4.0 (5)`。
