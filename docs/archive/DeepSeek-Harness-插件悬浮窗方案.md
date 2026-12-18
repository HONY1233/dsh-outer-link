# DeepSeek Harness 手机端插件悬浮窗（应用内画中画）可行性方案

> **状态（2026-12-15）**：**MVP 已实现（0.3.0）**。`PluginFloatWindow` 为纯 Flutter 应用内浮层：入口为 `⋮ → 插件浮窗` 与 `⋮ → 会话工具 → 在浮窗中查看插件内容`；支持拖动、缩放、最小化/恢复、关闭与轮询归属清理；不加权限、不改协议、不引入 WebView。多窗口/系统 PiP 仍为后续可选。
> **需求**：在会话界面，从右侧抽屉选中的插件内容以悬浮窗呈现在会话之上，可拖动、缩放、最小化，同时会话仍可滚动和输入。
> **代码**：`/path/to/dsh-mobile/flutter_ui`（Flutter 前端）、`/path/to/dsh-mobile/android`（Kotlin 壳/桥）
> **关联**：[`DeepSeek-Harness-手机端美化开发文档.md`](../dev/DeepSeek-Harness-手机端美化开发文档.md)（玻璃与组件规范）、[`DeepSeek-Harness-界面设计方案.md`](DeepSeek-Harness-界面设计方案.md)（v3 信息架构）、[`DeepSeek-Harness-插件开发文档.md`](DeepSeek-Harness-插件开发文档.md)（插件内容来源）
> **许可证**：客户端 AGPL-3.0-only；本方案不新增第三方依赖。

---

## 0. 一页结论

- **可行，推荐“应用内 Flutter 浮层”**（方案 A）。它不是系统画中画：浮层挂在会话页内部，非模态，会话照常可操作。
- **右抽屉当前不是“插件清单”**，而是“插件内容聚合面板”：计划与待办、交付物、子代理、任务、后台任务、其他插件条目。宿主已增量返回 `sources`（`builtin:*` / `plugin:*`）与 `others[].pluginTitle`，客户端已按插件来源分组；MVP 以**来源分组/内置分区**为浮窗目标，绑定稳定 `source.id`。
- **复用现有行渲染**：把 `PluginContentPanel` 的分区构建抽成 `PluginSectionsView`，抽屉和浮窗共用，不复制第二套 UI。
- **纯 Dart MVP**：新增 `plugin_float.dart`，会话页 body 加一层 `Stack`，把轮询归属从“抽屉打开时”改成“抽屉或浮窗存在时”。不改 `AndroidManifest.xml`，不加权限。
- **系统画中画（Android PiP）是另一件事**：只在离开 App 后出现，不能浮在会话上；技术上可行，作为 P2 可选能力，见 §5。
- **工作量**：MVP 3.5–4.5 人日；多窗口/条目级 +2 人日；系统 PiP +2–3 人日（含设备矩阵风险）。
- **硬门槛**：浮窗打开时会话仍可输入/滚动；返回键先关浮窗再关抽屉；现有 152 个测试 + 新增测试 + 3 张 golden 通过。

---

## 1. 需求与术语

| 说法 | 本方案的定义 | 明确不是 |
|---|---|---|
| 插件 | 右侧抽屉里由宿主插件贡献的**会话内容**：计划、交付物、子代理、任务、后台任务、其他插件条目 | 不是“已安装插件清单”（那在左抽屉 → 插件页） |
| 悬浮窗 | **应用内非模态浮层**，浮在会话内容上，可拖动、缩放、最小化 | 不是系统 PiP，不是 `SYSTEM_ALERT_WINDOW` 全局悬浮窗 |
| 画中画 | 若指 Android 系统 PiP，见 §5；本方案 MVP 不做 | 不是视频小窗 |
| 选中插件 | 在右抽屉/会话工具 Sheet 点某个内置分区或插件来源分组的“浮窗”，或长按某条目“在浮窗中打开” | 不是勾选插件开关 |

**非目标（MVP 不做）**：

- 不同时开多个浮窗（先做单窗口，多窗口见 §6 P4）。
- 不在浮窗里跑第二个实时会话；子代理浮窗只显示状态和元信息，点“打开完整会话”切走。
- 不在浮窗里嵌 WebView，也不把 `WebPanelActivity` 塞进浮窗（它是独立 Activity，无法浮在 Flutter 页面上）。
- 不改 E2EE、SSE、凭据、桥接协议、宿主插件 API。
- 不加新权限，不加 `SYSTEM_ALERT_WINDOW`，不加前台服务。

---

## 2. 现状核对（代码事实）

| 事实 | 位置 | 对方案的影响 |
|---|---|---|
| 右抽屉由 `_contextDrawer` 构建，插件内容在 `PluginContentPanel` | `conversation_screen.dart` `_contextDrawer`、`PluginContentPanel` 调用处 | 浮窗需要一个新的宿主层，但数据源相同 |
| 插件内容全部是 Flutter 原生渲染：计划、交付物、子代理、任务、后台任务、其他 | `flutter_ui/lib/plugin_content.dart` | 不需要 WebView；抽出视图即可复用 |
| 只有 `DshPluginOther` 带 `plugin` 字段 | `flutter_ui/lib/models.dart` | “按插件过滤”只对 `others` 成立；官方分区是宿主级，不按插件标记 |
| 交付物点开是模态底部预览；子代理点开调用原生 `openSubagent` 切换会话；后台任务点开在行内展开输出；其他条目点开 JSON 预览 | `plugin_content.dart`、`conversation_screen.dart` | 浮窗内要区分“可原地展开”和“必须切走”的动作 |
| 插件内容轮询只在右抽屉打开时启动，关闭即停；`_expandedJobId` 随之清空 | `conversation_screen.dart` `_openEndDrawer` / `onEndDrawerChanged` | 浮窗打开时抽屉可能已关，轮询归属必须改 |
| `WebPanelActivity` 是独立 Activity，加载电脑端 Web UI | `android/.../ui/WebPanelActivity.kt` | 不能作为浮窗内容；MVP 不碰 |
| 会话页 body 目前是 `Column`，没有 `Stack` | `conversation_screen.dart` | 加一层 `Stack` 即可承载浮窗，改动面小 |
| 玻璃已有 G1/G2/G3 三档与“全玻璃/仅悬浮层/关闭”设置 | `flutter_ui/lib/glass.dart` | 浮窗用 G1，拖动时降级为实心，避免每帧重新采样背景 |
| Manifest 没有 `supportsPictureInPicture`，`FlutterMainActivity` 是 `singleTop`，minSdk 26 / targetSdk 36 | `AndroidManifest.xml`、`app/build.gradle.kts` | 系统 PiP 需要单独改壳；MVP 纯 Dart 不涉及 |

**四条直接结论**：

1. 浮窗必须自己持有数据刷新，不能依赖抽屉生命周期。
2. 仓库同一时刻只有一个“打开的会话”，所以子代理不能作为第二个实时会话放进浮窗。
3. 右抽屉没有任意 Web 内容，MVP 不需要 WebView/PlatformView。
4. MVP 可以做到不改 Kotlin、不改 Manifest、不加依赖。

---

## 3. 方案对比

| 方案 | 能浮在会话上 | 交互能力 | 壳/权限改动 | 成本 | 结论 |
|---|---|---|---|---|---|
| **A. 应用内 Flutter 浮层** | 是 | 拖动、缩放、最小化、非模态 | 无 | 3.5–4.5 人日 | **推荐** |
| B. Android 系统 PiP | 否（离开 App 后才出现） | 系统小窗，单窗口，无键盘 | Manifest + Kotlin + 事件通道 | 2–3 人日 + 设备风险 | 可选 P2 |
| C. `SYSTEM_ALERT_WINDOW` 全局悬浮窗 | 是（可盖其他 App） | 最自由 | 特殊权限、商店政策、安全审查 | 高 | 拒绝 |
| D. 独立 Activity / 自由窗口 | 否（独立任务） | 受系统窗口管理 | 原生开发 | 中 | 拒绝 |
| E. 模态 Dialog / BottomSheet | 视觉上浮着 | 阻塞会话 | 无 | 低 | 不符合“悬浮且可继续对话” |

**为什么不用系统 PiP 满足本需求**：PiP 的触发条件是用户按 Home/上滑离开 App，窗口由系统管理，位置和大小受限，且同一时间只有一个 Activity 表面。它解决的是“离开 App 还能看”，不是“在会话界面上浮着”。两者可以并存，但不能互相替代。

**为什么不用全局悬浮窗权限**：需要用户跳系统设置授权，部分厂商默认拦截；应用商店对非必要悬浮窗审核严格；浮在其他 App 上也会带来截屏/遮挡/钓鱼面。会话内浮层没有这些代价。

---

## 4. 方案 A 详细设计

### 4.1 交互与入口

**入口一（主）**：右抽屉/会话工具 Sheet 每个内置分区标题与每个插件来源分组头右侧加一个“浮窗”图标按钮（`Icons.picture_in_picture_alt`，40–48dp 触控目标），浮窗绑定对应 `source.id`（`builtin:*` 或 `plugin:<prefix>`）。点击后：

1. 关闭右抽屉；
2. 在会话页打开对应分区的浮窗；
3. 浮窗立即请求一次 `loadPluginContent()`，不等待下一次轮询。

**入口二（条目级，P4 可选）**：条目长按弹出菜单“在浮窗中打开”，用于后台任务、其他插件条目、交付物。MVP 可先只做分区级，避免每个行都塞图标。

**入口三（插件页，可选）**：插件卡片只有在 `others` 中存在该 `plugin` 的条目时才显示“浮窗”按钮；没有会话内内容的插件不显示，避免死路。

**窗口头部**（从左到右）：

- 拖动手柄区（整条 header 可拖）；
- 标题（13sp/600）：`计划与待办`、`交付物 · 3`、`后台任务 · 2`、`<插件名>`；
- 状态点/运行中胶囊（复用 `StatusDot` / `DshStatusPill`）；
- `⋯` 菜单：切换分区、停靠位置（左上/右上/左下/右下）、在抽屉中查看；
- 最小化（`Icons.remove`）；
- 关闭（`Icons.close`）。

**最小化形态**：输入栏上方一个玻璃胶囊，显示标题 + 运行状态；点击恢复，长按关闭。最小化不停止轮询（有运行中任务时仍需刷新），但降到 3 秒一次。

**非模态**：不加 barrier，不拦截会话点击；浮窗只拦截自身区域内的手势。会话列表、输入栏、发送按钮保持可用。

**与抽屉的层级**：浮窗放在 `Scaffold.body` 的 `Stack` 里，位于 AppBar 和 Drawer 之下。打开右抽屉时，抽屉 scrim 会盖住浮窗；关闭抽屉后浮窗恢复。这是符合直觉的层级，也避免浮窗盖住抽屉导航。若后续要求“浮窗永远最上层”，再改用根 `Overlay`，但会带来路由切换后的清理问题，MVP 不做。

### 4.2 窗口模型与状态

```dart
// 放在 plugin_content.dart：抽屉与浮窗都依赖它，避免两个文件循环 import
enum PluginSectionKind {
  plan,
  deliverables,
  subagents,
  tasks,
  jobs,
  others,
}

class PluginSectionFilter {
  const PluginSectionFilter.section(this.only) : plugin = null;
  const PluginSectionFilter.plugin(this.plugin)
      : only = PluginSectionKind.others;

  final PluginSectionKind? only; // null = 全部（仅抽屉使用）
  final String? plugin;          // 仅 others 按插件名过滤
}

class PluginFloatSpec {
  const PluginFloatSpec({
    required this.filter,
    this.itemId,   // P4：单条 job/other/deliverable
    required this.title,
  });

  final PluginSectionFilter filter;
  final String? itemId;
  final String title;
}

class PluginFloatWindowState {
  PluginFloatSpec spec;
  Rect rect;              // 逻辑像素，已 clamp
  bool minimized;
  bool pinned;            // 预留：切会话保留
  double scrollOffset;
}
```

`PluginFloatController extends ChangeNotifier` 的 API：

| 方法 | 行为 |
|---|---|
| `open(PluginFloatSpec)` | MVP 单窗口：替换当前窗口并重置滚动；已有同 spec 则只恢复/置顶 |
| `close([id])` | 关闭指定窗口；缺省关闭当前 |
| `closeTop()` | 返回键用；返回是否真的关了窗口 |
| `minimize()` / `restore()` | 最小化/恢复 |
| `updateRect(Rect)` | 拖动/缩放后写入，内部 clamp |
| `hasWindows` | 轮询归属判断 |
| `activeJobIds` | 当前展开输出的 job 集合，供 1 秒轮询 |
| `closeAll()` | 切会话/离开页面/`dispose` 时调用 |

**单窗口理由**：手机宽度下两个浮窗会互相遮挡，且 MVP 的入口是“看一个插件”，不是“多任务台”。多窗口放到 P4，届时加 z-order 和窗口托盘。

### 4.3 数据与选择模型

| 浮窗 kind | 数据源 | 窗口内行点击 | 备注 |
|---|---|---|---|
| `plan` | `conversation.pluginContent.plan` | 无 | 标题用“计划与待办”，不要写成“某插件的计划” |
| `deliverables` | `pluginContent.deliverables` | 打开现有交付物预览 sheet | 预览是模态，盖在浮窗上，关闭后回到浮窗 |
| `subagents` | `pluginContent.subagents` | **先关浮窗**，再 `openSubagent` | 仓库会切换当前会话，浮窗数据随即失效 |
| `tasks` | `pluginContent.tasks` | 无 | 共享任务，宿主级 |
| `jobs` | `pluginContent.jobs` | 行内展开输出；停止按钮两次确认 | 1 秒刷新；停止逻辑复用现有 armed 机制 |
| `others` | `pluginContent.others` | JSON 预览 sheet | 每条带 `plugin`/`kind`/`title`/`summary` |
| `plugin`（`PluginSectionFilter.plugin`） | `others.items.where((e) => e.plugin == spec.filter.plugin)` | 同上 | 空态文案：“该插件当前没有会话内内容” |

**重要语义**：官方分区（计划、交付物、子代理、任务、后台任务）是宿主聚合的，不带插件归属；只有 `others` 能按插件过滤。因此 UI 文案不能暗示“这是某插件的计划”，只能写分区名。若未来宿主在官方条目上补 `plugin` 字段，再扩展过滤，不改客户端结构。

### 4.4 渲染复用

当前 `_PluginContentPanelState` 把“取数据、空态、错误、折叠、分区构建”混在一起。拆成两层：

```dart
// 抽屉与浮窗共用：只负责把 DshPluginContent 渲染成分区
class PluginSectionsView extends StatefulWidget {
  const PluginSectionsView({
    required this.bridge,
    required this.conversation,
    required this.content,
    required this.filter,          // null = 全部；否则只渲染指定分区
    this.compact = false,          // 浮窗内更紧的间距
    this.expandedJobId,
    this.onToggleJob,
    this.onOpenSubagent,
    this.onRetry,
  });
}

// 抽屉壳：标题、加载/错误、全部区
class PluginContentPanel extends StatelessWidget { ... }
```

- `_addPlan/_addDeliverables/_addSubagents/_addTasks/_addJobs/_addOthers` 原样迁入 `PluginSectionsView`，只把 `setState` 的折叠集合留在 view 内部。
- `compact` 只影响内边距和分区标题间距，不改行组件。
- 浮窗内 `filter` 为 `PluginSectionFilter.section(...)` 或 `.plugin(...)`；抽屉内为 `null`。
- 不改 `bridge.dart`、`models.dart`、Kotlin 桥接。

### 4.5 轮询与生命周期（关键改动）

**单一归属规则**：

```dart
bool get _pluginPollingWanted =>
    _drawerOpen || _float.hasWindows;
```

| 事件 | 动作 |
|---|---|
| 打开右抽屉 | `_startPluginPolling()` |
| 关闭右抽屉 | 若 `!_float.hasWindows` 才 `_stopPluginPolling()` |
| 打开浮窗 | `loadPluginContent()`；确保轮询已启动 |
| 关闭最后一个浮窗 | 若 `!_drawerOpen` 才停止轮询 |
| 切会话 / 离开会话 / `dispose` | `_float.closeAll()`；停止轮询；清 `_expandedJobId` |

**`_pollTick` 改成并集**：

1. 收集 `{_expandedJobId} ∪ _float.activeJobIds`；
2. 对每个 job 调 `loadJobOutput(id)`（已有 `jobOutputs` 按 id 缓存，不会重复拉同一份）；
3. 没有展开的 job 时，每 3 个 tick 检查 `conversation.running || pluginContent.hasRunningWork`，忙才 `loadPluginContent()`。

**频率**：

- 有展开的 job 输出：1 秒；
- 有运行中的子代理/后台任务：3 秒；
- 只是静态分区：不轮询，仅在打开时拉一次，用户下拉刷新/重试时拉一次。

这样浮窗关闭后不会留下后台定时器；抽屉和浮窗同时开着也不会双份请求。

### 4.6 布局、手势、键盘、旋转

**默认几何**：

- 宽度：`min(340, screenWidth - 24)`；
- 高度：`min(360, screenHeight * 0.42)`；
- 位置：右上，距 AppBar 下沿 12，距右边 12；
- 最小：`260 × 200`；最大：`screenWidth - 24 × screenHeight * 0.62`。

**拖动**：

- 整个 header 是拖动区；`onPanStart` 记录起点，`onPanUpdate` 更新 `rect`；
- clamp 到 `MediaQuery.padding` + `viewPadding` 内，底部避开输入栏；
- 距左/右/上/下边 24px 内自动吸附，动画 120ms；
- 拖动期间 `_interacting = true`，窗口降级为实心 G3；松手 160ms 后恢复 G1。

**缩放**：

- 右下角 24×24 手柄（`Icons.open_in_full` 旋转 90°），命中区 48dp；
- 只改宽高，不改左上角；到最小尺寸停止；超出屏幕时反向 clamp。

**键盘**：

- `Scaffold` 默认 `resizeToAvoidBottomInset: true`，键盘弹出时 body 已经变矮；浮层坐标以**变矮后的 body** 为准，不要重复叠加 `viewInsets`；
- 若窗口底部仍被裁切，按差值上移；剩余空间不足时自动最小化为胶囊；
- 键盘收起后恢复原 rect（controller 保存 `_rectBeforeKeyboard`）。

**旋转/分屏**：

- `MediaQuery` 变化时按中心点重算并 clamp；
- 不重建会话列表；浮窗内部滚动位置保留。

**无障碍**：

- header 的语义标签：`插件浮窗：<标题>`；关闭/最小化按钮 48dp；
- 拖动不是唯一手段：`⋯` 菜单提供“停靠到左上/右上/左下/右下”，TalkBack 用户可不用拖拽；
- 打开时通过 `SemanticsService.announce` 播报“已打开<标题>浮窗”；
- 浮窗内焦点顺序：header 按钮 → 内容行；关闭后焦点回到触发按钮（记录 `FocusNode`）。

### 4.7 玻璃与视觉

- 窗口外壳：`DshGlass(level: g1, radius: 18)`，1px 渐变描边，阴影 `0 12 32 rgba(0,0,0,0.45)`；
- 内容区：G2 内衬，密集 JSON/日志用 G3 实心底；
- 拖动/缩放中：G3 实心，避免 `BackdropFilter` 每帧重采样导致掉帧；
- “仅悬浮层”模式：浮窗仍为 G1（符合“悬浮层”定义），内容 G3；
- “关闭”模式/高对比度：全部实心 `surfaceHigh` + `outline` 描边，golden 走这一档；
- 不新增颜色；圆角、间距、动效全部取 `theme.dart` 令牌；
- 入场：160ms 淡入 + `0.96 → 1.0` 缩放；最小化 140ms；`reduceMotion` 时只淡入不缩放。

### 4.8 加载、错误、空态

| 状态 | 浮窗表现 |
|---|---|
| `pluginContent == null` + loading | 三行骨架 + “读取插件内容…” |
| `pluginContentError != null` 且无缓存 | `ErrorBanner` + 重试（`loadPluginContent(force: true)`） |
| 有缓存但有增量错误 | 正常内容 + 底部一条警告行 + 重试 |
| 分区为空 | “这个分区暂时没有内容” + “打开右侧抽屉查看全部” |
| `plugin` 过滤为空 | “该插件当前没有会话内内容” |
| 断线 | 顶部“连接断开，恢复后自动刷新”，保留最后数据；不自动关闭浮窗 |
| job 输出失败 | 行内错误 + 重试；停止按钮保持可用 |

### 4.9 与现有交互的冲突处理

| 场景 | 处理 |
|---|---|
| 返回键 | 顺序：浮窗（最小化或关闭）→ 右/左抽屉 → 离开会话。`PopScope` 里先问 `_float.closeTop()` |
| 打开右抽屉 | 浮窗被 scrim 盖住；关闭抽屉恢复；不重复启动轮询 |
| 输入框聚焦 | 键盘避让；空间不足自动最小化 |
| 打开子代理 | 先 `_float.closeAll()`，再 `openSubagent`，避免浮窗展示上一个会话的数据 |
| 打开电脑 Web 面板 | 独立 Activity；Flutter 状态保留；返回后浮窗还在，数据不自动刷新（用户可重试） |
| 重命名/停止生成/结束会话 | 不受影响；结束会话时 `closeAll()` |
| 进程重建 | 浮窗不持久化；回到会话页是干净状态（MVP 可接受） |

---

## 5. 系统画中画（方案 B）可行性与边界

### 5.1 结论

**技术上可行，但不满足“浮在会话界面上”**。它适合“离开 App 后继续看运行中的任务”，作为 P2 可选能力，不阻塞 MVP。

### 5.2 需要改什么

Manifest（仅示意，实施前再核对）：

```xml
<activity
    android:name=".FlutterMainActivity"
    android:supportsPictureInPicture="true"
    android:configChanges="orientation|screenSize|smallestScreenSize|screenLayout|keyboardHidden|uiMode"
    ... />
```

Kotlin：

```kotlin
override fun onUserLeaveHint() {
    if (Build.VERSION.SDK_INT >= 26 && pipRequested) {
        enterPictureInPictureMode(
            PictureInPictureParams.Builder()
                .setAspectRatio(Rational(16, 9))
                .build()
        )
    }
    super.onUserLeaveHint()
}

override fun onPictureInPictureModeChanged(
    isInPip: Boolean,
    newConfig: Configuration,
) {
    super.onPictureInPictureModeChanged(isInPip, newConfig)
    bridge.emit("pip", mapOf("active" to isInPip))
}
```

Flutter 侧收到 `pip.active` 后切到“PiP 布局”：只渲染当前浮窗的分区内容，隐藏 AppBar/输入栏/抽屉；退出后恢复。Android 12+ 可加 `setAutoEnterEnabled(true)` 和 `setSeamlessResizeEnabled(true)`，但仍受系统手势与厂商策略影响。

### 5.3 限制

| 限制 | 影响 |
|---|---|
| 只在离开 App 后出现 | 不能替代会话内浮窗 |
| 单窗口、系统管理位置 | 不能拖动到任意位置 |
| 宽高比受限（常见 16:9、1:1、3:4） | 长列表/宽表格显示差 |
| 无软键盘 | 不能在 PiP 里输入/搜索 |
| Flutter 在 PiP 下可能进入 paused，部分设备停止渲染 | 需要真机验证，可能要覆盖生命周期或改用原生 View |
| 厂商/系统版本差异 | 需要设备矩阵；Android 8–16 行为不一致 |
| 同一时间只有一个 Activity 表面 | 不能和会话页并排 |

### 5.4 建议

- 先做方案 A，验证“浮窗看插件”是否真的有用；
- 若需要“锁屏/离开 App 继续盯任务”，再做 PiP，并且只支持 `jobs`/`subagents` 这类有运行状态的分区；
- PiP 复用 `PluginSectionsView`，但用全屏 PiP 布局，不复用可拖拽窗口；
- 未完成前不要打开 `supportsPictureInPicture`，避免改变 Activity 的配置处理行为。

---

## 6. 实施计划

| 阶段 | 内容 | 产出 | 人日 |
|---|---|---|---|
| P0 | 抽 `PluginSectionsView`；静态浮窗；golden 基线 | 抽屉行为不变，浮窗能显示 plan | 0.5 |
| P1 | 窗口壳：拖动、缩放、吸附、最小化、关闭、返回键顺序 | 可用的单窗口 | 1.5 |
| P2 | 入口（分区标题/长按）、轮询归属、会话切换/离开清理、键盘避让 | 数据新鲜、无残留定时器 | 1.0 |
| P3 | 测试与打磨：10 个 widget 测试、3 张 golden、200%/320dp、TalkBack 语义、玻璃三档 | 可合并 | 0.5–1.0 |
| P4（可选） | 多窗口 + z-order + 窗口托盘；条目级 `itemId`；几何持久化 | 多任务 | +2.0 |
| P5（可选） | 系统 PiP + 设备矩阵 | 后台小窗 | +2–3 |

**代码落点**：

| 文件 | 改动 |
|---|---|
| `flutter_ui/lib/plugin_content.dart` | 抽出 `PluginSectionsView`；加 `filter`/`compact`/浮窗回调；`PluginContentPanel` 变薄 |
| `flutter_ui/lib/plugin_float.dart`（新增） | `PluginFloatController`、`PluginFloatLayer`、`DshFloatWindow`、最小化胶囊、几何 clamp |
| `flutter_ui/lib/screens/conversation_screen.dart` | body 外套 `Stack`；挂 `PluginFloatLayer`；返回键顺序；轮询并集；切会话/离开清理 |
| `flutter_ui/lib/drawers.dart` | 分区标题的 `trailing` 已支持，只需传入浮窗按钮；不改组件结构 |
| `flutter_ui/lib/theme.dart` | 仅在需要时补窗口阴影/圆角令牌；优先复用现有值 |
| `android/.../FlutterMainActivity.kt` + `AndroidManifest.xml` | **仅 P5**；MVP 不动 |
| `flutter_ui/test/plugin_float_test.dart`（新增） | 窗口行为、轮询、返回键、生命周期 |
| `flutter_ui/test/goldens/` | `conversation_float_plan.png`、`conversation_float_job.png`、`conversation_float_minimized.png` |

---

## 7. 验收标准与测试

### 7.1 功能验收

- 右抽屉分区标题的“浮窗”可点，点击后抽屉关闭、浮窗出现、内容与抽屉一致。
- 浮窗可拖动到四角并吸附；可缩放，且不低于最小尺寸；不越出安全区。
- 最小化后输入栏上方出现胶囊；点击恢复；关闭后胶囊消失。
- 浮窗打开时，会话可滚动、可输入、可发送；不出现模态遮罩。
- 后台任务浮窗的输出在 1 秒内更新；运行中的子代理/任务在 3 秒内更新状态。
- 关闭浮窗和抽屉后，不再有 `loadPluginContent` / `loadJobOutput` 轮询。
- 返回键：有浮窗时先关浮窗；再按关抽屉；再按离开会话。
- 切会话、结束会话、离开页面时浮窗全部关闭，无残留状态。
- 子代理浮窗点“打开完整会话”先关浮窗，再切会话，不展示旧数据。

### 7.2 新增测试（≥10）

1. 分区浮窗按钮打开窗口，抽屉关闭，窗口显示对应行。
2. 窗口内容独立滚动，不影响会话列表滚动位置。
3. 拖动后 `rect` 变化且在安全区内；越界被 clamp。
4. 缩放到最小尺寸后不再变小。
5. 最小化 → 胶囊 → 恢复，几何保持。
6. 返回键先关浮窗，第二次才关抽屉/离开。
7. 打开浮窗触发一次 `loadPluginContent`；关闭后停止轮询（fake async 计数）。
8. 后台任务浮窗展开输出后按 1 秒刷新；停止按钮两次确认。
9. 切会话时 `closeAll()` 被调用，窗口不残留。
10. 390dp @ 200% 字体无溢出；320dp 宽度可用。
11. 语义标签存在，关闭/最小化触控目标 ≥48dp。
12. 玻璃三档下窗口可读（golden 走实心）。

### 7.3 回归门槛

- `flutter analyze` 无新增 warning；
- 现有 152 个测试全部通过；
- 现有 11 张 golden 不因抽屉/会话布局变化而漂移（浮窗默认不打开）；
- 新增 3 张 golden 固定 390×844、玻璃关闭档；
- 真机/模拟器手动验收：Android 8、12、16 各一台（至少模拟器 + 一台真机）。

---

## 8. 风险与对策

| 风险 | 概率 | 影响 | 对策 |
|---|---|---|---|
| “插件”语义被理解成插件清单，入口放错位置 | 中 | 用户找不到 | 文档和 UI 统一叫“插件内容”；插件页只在有 `others` 内容时给入口 |
| 子代理需要第二个实时会话 | 高 | 无法在浮窗内看子代理对话 | MVP 只显示状态/元信息 + “打开完整会话”；多会话状态是独立大改 |
| 抽屉与浮窗双份轮询 | 中 | 耗电、请求翻倍 | 单一 `_pluginPollingWanted`；job 按 id 去重；关闭后停表 |
| G1 玻璃在拖动时掉帧 | 中 | 手势卡顿 | 拖动/缩放降级 G3；`RepaintBoundary`；只在静止时采样背景 |
| 键盘遮住浮窗 | 高 | 无法边输入边看 | 上移 + 空间不足自动最小化；恢复原 rect |
| 抽屉 scrim 盖住浮窗 | 低 | 视觉层级困惑 | 这是预期层级；文档说明；必要时 P4 改根 Overlay |
| 返回键顺序回归 | 中 | 误退出会话 | 单独测试；`PopScope` 先问 controller |
| 会话页文件已 3543 行，继续膨胀 | 高 | 维护困难 | 浮窗全部放新文件；会话页只加挂载点和轮询并集 |
| golden 因动画/计时器抖动 | 中 | CI 不稳 | golden 关闭动画、固定尺寸、`debugDisable` 玻璃；fake async |
| 系统 PiP 在部分设备不渲染 | 中 | P5 返工 | 先做 3 设备 spike；不达标就只保留应用内浮窗 |

---

## 9. 决策记录

| 日期 | 决策 | 理由 |
|---|---|---|
| 2026-12-15 | 选应用内 Flutter 浮层，不用系统 PiP 实现“会话上悬浮” | PiP 只在离开 App 后出现，位置/比例受限，不能替代非模态浮层 |
| 2026-12-15 | MVP 单窗口 | 手机宽度下多窗口互相遮挡；入口是“看一个分区”，不是多任务台 |
| 2026-12-15 | 先做分区级，条目级放 P4 | 分区入口统一、改动小；条目级要处理每行的点击冲突 |
| 2026-12-15 | 子代理浮窗只读元信息 | 仓库单会话状态，无法同时跑第二个实时会话 |
| 2026-12-15 | 不引入 WebView | 右抽屉内容全是 Flutter 原生数据；WebPanelActivity 是独立 Activity，不能浮 |
| 2026-12-15 | 不加 `SYSTEM_ALERT_WINDOW` | 权限摩擦、商店政策、安全面，收益不匹配 |
| 2026-12-15 | 浮窗放 body `Stack`，不放根 Overlay | 生命周期跟会话页绑定，切路由自动清理；代价是被抽屉 scrim 盖住 |

---

## 10. 附录：关键骨架

### 10.1 会话页挂载

```dart
body: Stack(
  children: [
    Column(
      children: [
        if (!conversation.connected) const _ReconnectBar(),
        // ... 现有列表与输入栏
      ],
    ),
    PluginFloatLayer(
      controller: _float,
      bridge: widget.bridge,
      conversation: conversation,
      onOpenSubagent: _openSubagent,
      expandedJobId: _expandedJobId,
      onToggleJob: _toggleJob,
    ),
  ],
),
```

### 10.2 浮窗壳

```dart
class DshFloatWindow extends StatelessWidget {
  const DshFloatWindow({
    required this.window,
    required this.onDrag,
    required this.onResize,
    required this.onMinimize,
    required this.onClose,
    required this.onDock,
    required this.child,
  });

  // Positioned.fromRect + DshGlass(level: g1, radius: 18)
  // header: 拖动区 + 标题 + 状态 + ⋯ + 最小化 + 关闭
  // body: PluginSectionsView(filter: window.spec.filter, compact: true)
  // 右下角: 24dp 缩放手柄（48dp 命中区）
}
```

### 10.3 分区视图签名

```dart
class PluginSectionsView extends StatefulWidget {
  const PluginSectionsView({
    required this.bridge,
    required this.conversation,
    required this.content,
    this.filter,
    this.compact = false,
    this.expandedJobId,
    this.onToggleJob,
    this.onOpenSubagent,
    this.onRetry,
  });

  final DshBridge bridge;
  final DshConversation conversation;
  final DshPluginContent content;
  final PluginSectionFilter? filter;
  final bool compact;
  final String? expandedJobId;
  final ValueChanged<String?>? onToggleJob;
  final ValueChanged<DshSubagent>? onOpenSubagent;
  final VoidCallback? onRetry;
}
```

### 10.4 一句话给评审

> 这是一个纯 Flutter 的应用内非模态浮层：复用右抽屉的插件内容渲染，把轮询归属改成“抽屉或浮窗存在时”，不改协议、不加权限、不引 WebView；系统 PiP 是另一个能力，另行评估。
