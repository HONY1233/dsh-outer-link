# DeepSeek Harness Flutter UI

DeepSeek Harness Android 客户端的 Flutter 前端。它是 `android/` 的 add-to-app 模块，由 `FlutterMainActivity` 承载；Flutter 是唯一用户界面，不与原生 Compose 页面并存。

## 目录

| 文件/目录 | 内容 |
|---|---|
| `lib/main.dart` | 应用入口、根状态路由、全局快照订阅 |
| `lib/bridge.dart` | `dev.dsh.mobile/bridge` / `dev.dsh.mobile/state` 的类型化封装 |
| `lib/models.dart` | `DshAppState`、会话、对话、模型、线路、工作区等视图模型 |
| `lib/screens/sessions_screen.dart` | 旧会话列表实现（保留供兼容测试，不再作为根路由） |
| `lib/screens/conversation_screen.dart` | 主场对话/空白首页、固定 `ConnectionDock`、左右 overlay 面板与 DockSheet 挂载、中段横滑、配置条与浮窗 |
| `lib/connection_dock.dart` | `ConnectionDock` 底行（唯一连接真相面）、`DockSheet`（四层健康/四动作/脱敏诊断/设备区）、`DshFoldableHeader` |
| `lib/layout_shell.dart` | `DshGlassPanel`、左纯导航壳 `NavShell`、右内容抽屉壳 `RightDrawerShell`、只读 `SessionConfigBar` |
| `lib/panel_gesture.dart` | 代码块/宽表格局部横滚优先与边界交给面板的 `PanelAwareHorizontalScroll` |
| `lib/plugins_status.dart` | 插件按状态分组（需要关注/运行中/已关闭）、来源行内标签、bundle 行内开关 |
| `lib/screens/host_page.dart` | 全屏「这台电脑」：主机信息、工作区、按状态分组的插件（管理员二次确认） |
| `lib/screens/settings_page.dart` | 全屏单页「设置」：外观、版本基线、关于/许可证、删除配对 |
| `lib/session_list_panel.dart` | 会话列表（工作区/已归档 Tab、搜索、筛选、置顶/归档/重命名）；`ChatDrawer` 为旧实现保留兼容测试 |
| `lib/session_tools_sheet.dart` | 右侧抽屉内容（原 `⋮ → 会话工具` Sheet）：环境、插件内容六区、工具与 Web 面板；支持嵌入右抽屉 |
| `lib/plugin_float.dart` | 应用内插件内容浮窗（拖动/缩放/最小化/关闭/轮询清理） |
| `lib/vector_motion.dart` | Tier 0 矢量基元与 `morphnext` 图标形变（reduced-motion 回退） |
| `lib/screens/plugins_screen.dart` | 旧插件页实现（保留供兼容测试；App 使用 `HostPage` + `PluginStatusGroups`） |
| `lib/model_picker.dart` | 输入区模型 seat 的两级模型/推理档位 Sheet |
| `lib/pixel_whale.dart` | 桌面端像素鲸鱼图集、点阵绘制；用于启动动画（v4 空白首页不再显示） |
| `lib/splash.dart` | 启动页：系统 splash 退出后完整播放一遍像素鲸鱼 + wordmark + 连接状态/桥接错误 |
| `lib/new_session.dart` / `lib/workspace_filter.dart` | 全局新建会话请求与工作区过滤 |
| `lib/composer_usage.dart` | 输入框下方的单行上下文/token/回合用量摘要（点击展开明细） |
| `lib/screens/settings_screen.dart` | 旧设置入口与子页（保留供兼容测试；App 使用单页 `SettingsPage`） |
| `lib/screens/workspace_screen.dart` | 工作区浏览、文件、Git、diff |
| `lib/plugin_content.dart` | 插件内容面板：六区行（含计划与待办）、来源分组、折叠、JSON 查看器、交付物预览 |
| `lib/screens/pair_screen.dart` | 扫码/粘贴配对、添加电脑 |
| `lib/drawers.dart` | 玻璃抽屉基础组件、旧左抽屉、抽屉条目/主机卡片 |
| `lib/host_switcher.dart` | 电脑切换/改名/删除/添加的共享 Sheet |
| `lib/glass.dart` | G1/G2/G3 玻璃、顶栏、Sheet、Dialog |
| `lib/widgets.dart` | 状态点、分区头、重命名对话框、入场动效等 |
| `lib/markdown.dart` / `lib/streaming_markdown.dart` | Markdown 与流式渲染 |
| `lib/theme.dart` | 颜色、间距、圆角、动效令牌与 `ThemeData` |

## 状态与导航

根路由是**状态驱动**，不是命名路由：

```text
state == null          -> SplashScreen
credentials == null    -> PairScreen
addingHost             -> PairScreen(adding: true)
任意（已配对）         -> ConversationScreen（conversation 为空即空白对话页）
```

因此：

- 对话是根状态，不是 Navigator route；关闭会话 = `bridge.closeSession()` 回到空白对话页。
- 只有 `ConversationScreen` 一个根 Scaffold；主场在 `Column(Expanded(Stack(主内容 + 左右面板 + DockSheet + 浮窗)), ConnectionDock)` 中，任何 overlay 都不遮挡底部 Dock。
- 「这台电脑」「设置」是两个全屏 pushed 页面（`HostPage` / `SettingsPage`），没有子页路由；工作区、Git Diff、终端仍是既有 pushed 页面。
- 从面板进入全屏页前先关闭面板；返回后回到主场并保持滚动位置。

### 布局 v1.1（0.5.0）

- **ConnectionDock**：固定底行（44–56dp），只渲染 Kotlin 派生的 `ConnectionLine`；显示一句话、信号条（`ExcludeSemantics`）、动作按钮与诊断入口。三态互斥：`可操作/等待/需你处理`，非可操作不出现信号强度词。
- **DockSheet**：Dock 上拉 overlay（≤70% 屏高，内部滚动，不覆盖 Dock）：四层健康摘要、`探测线路 / 重新握手 / 重新配对 / 查看诊断`、可折叠脱敏诊断与「复制诊断」、设备列表与「添加电脑」、硬约束说明；展开态不被实时状态快照重置。
- **左导航壳 NavShell**：品牌头 + 主机切换行（语义 `主机名，双击切换电脑，切换主机`）+ 新建会话 + 会话列表 + 「这台电脑 / 设置」入口；不读取任何 `ConnectionSummary`/信号/延迟字段，高度止于 Dock 上沿。
- **右抽屉壳 RightDrawerShell**：原样承载 `SessionToolsSheet(embedded: true)` 的环境、插件内容六区、工具与 Web 面板；不复制连接摘要，宽度 ≤85% 屏宽且 ≥280dp。
- **会话配置条 SessionConfigBar**：输入区上方只读摘要（工作区 · 模式 · 模型）；点击打开右侧上下文；首条消息后锁定置灰并显示锁图标；宿主无预设能力位时隐藏对应段。
- **中间横滑**：仅消息流中段；方向跟随 `Directionality` 镜像，左右缘 24dp 让给系统手势；代码块/宽表格先消费局部横滚，到达边界后继续拖动才交给面板（`PanelAwareHorizontalScroll`）；同一时刻只一侧展开；DockSheet 打开时禁用横滑；AppBar 导航/上下文按钮等价可点并带展开态语义。
- **全屏页**：`HostPage`（主机信息 + 工作区 + `PluginStatusGroups` 需要关注/运行中/已关闭，来源行内标签，admin 二次确认开关）；`SettingsPage`（外观玻璃强度 / 版本基线 / 关于与许可证 / 删除配对，无子页）。
- **插件浮窗与会话工具**：`⋮ → 插件浮窗` 或右抽屉内按钮打开；插件浮窗支持拖动、缩放、最小化/恢复、关闭，切会话或关闭会话时自动清理。
- **空白首页**：首条消息触发 `createSession` 并在会话出现后只发送一次；失败/超时恢复草稿；`+` 附件在创建会话前禁用并给出原因；可选工作目录与模式（宿主预设清单，默认选 `isDefault`；切换后按所选模式创建）。
- **会话模式**：空白会话输入区上方显示模式 chip 可切换；会话开始后 chip 锁定只读并提示“会话已开始，模式不可更改”；非管理员只读提示；宿主无预设服务时隐藏。
- 会话操作在列表长按菜单（重命名/置顶/归档/恢复）与 `⋮`（重命名、会话工具、插件浮窗、停止、结束会话）。
- 返回键：面板/DockSheet 先关；根会话/空白页再按返回回到空白页/桌面，子会话回父会话。
- 深链：`dshpair://` 配对/添加电脑；通知会话链接；`target=dock/connection/stability` 映射为打开会话并展开 DockSheet，面板展开态不进入深链。

> 布局与验收以 [`../DeepSeek-Harness-界面布局重构方案-v1.1.md`](../docs/archive/DeepSeek-Harness-界面布局重构方案-v1.1.md) 为准；0.4.0 v4 方案仅作历史对照。

### 输入区

- 输入框右侧是模型 seat：模型显示名 + 可选 `· 档位`；点击打开两级 Sheet（模型 / 推理等级）。模型总数 > 4 时模型页出现搜索；选择带档位的模型会先进入档位页。Sheet 跟随 `bridge.states` 更新，键盘弹出时按 `viewInsets` 上移；12 秒未拿到目录显示超时与“重试”（强制刷新）。
- 两行输入卡：上行输入框，下行附件/模型 seat/停止与发送；玻璃输入卡下方是单行 `DshComposerUsage` 摘要（上下文、输出、回合），点击展开明细。
- 只在会话打开和 `running true → false` 后 800ms 刷新，不轮询；失败显示“用量暂不可用 / 刷新失败 · 重试”，不阻塞输入。
- 运行中且输入非空时显示“排队 / 插话”分段；发送按当前模式提交，不再弹框。
- v4 空白首页不再播放像素鲸鱼；像素鲸鱼仅保留在启动页（`assets/branding/pixel_whale_atlas.webp`，137 帧、5.7s、24fps），启动时完整播放一遍（2× 约 2.85s）后再进入。
- `+`（tooltip `添加内容`）打开玻璃 Sheet：图片（`pickAttachment(image)`）、文件（`pickAttachment(any)`）、电脑工作区文件（`WorkspaceScreen(pickFile: true)`）。
- 工作区选文件后调用 `attachWorkspaceFile(workspaceId, path)`：宿主直接读取电脑上的文件并生成一次性 receipt，字节不经过手机；工作区图片按普通文件附件处理。

### 启动图

`SplashScreen`（`lib/splash.dart`）用像素鲸鱼作启动动画：上方将 5.7s 图集完整播放一遍（2× 速度、3.2× 墨量、主题蓝，约 2.85s），下方是 `DeepSeek Harness / 移动控制台` wordmark、连接 spinner 与“正在连接电脑…”，桥接失败时同一处显示错误与重试。`PixelWhale` 通过 `onCompleted` 在完整播完后回传（图集加载失败或 `disableAnimations` 时立即回传）；`SplashScreen` 的 `animationActive` 只在平台 splash 退出后置真，播放期间不进入根页面。原静态卡片 `assets/branding/splash_card.webp` 保留在资源中，当前不再显示。

Android 12+ 的系统 splash 会盖住首帧，`FlutterMainActivity` 在系统 splash 真正退出时通过 bridge 发 `systemSplashGone`；Dart 收到后才开始播放鲸鱼（平台事件缺失 5 秒兜底）。`DshFlutterApp` 仅在 `systemSplashGone && splashAnimationDone` 且已有根状态后进入主页面，动画另有 8 秒兜底；API ≤ 30 由 `onWindowFocusChanged` 发同一事件。`disableAnimations` 或图集加载失败时鲸鱼不播放，启动门控立即完成，页面其余部分正常。

### Bridge 边界

- Kotlin 只通过 bridge 暴露展示字段：`baseUrl`、`instanceId`、标题、状态、模型等。
- Flutter 不接触 `credential` / `deviceKey`；配对、终端、审批等命令由 Kotlin 校验/转发。
- 状态事件带 revision，整体替换；不要从旧 state 增量猜测。
- 附件图片通过单独的一次性流推送，不塞进每个 state 事件。

## 视觉

- 颜色/间距/圆角/动效统一来自 `lib/theme.dart`，不要在页面里新造令牌。
- 玻璃等级：G1 采样背景（顶栏、输入栏、Sheet、抽屉），G2 磨砂卡（会话卡、工具卡），G3 实心（代码、终端）。
- `DshBackdrop` 只铺一次静态环境光；不要在子页面重复铺。
- 所有弹层走 `showDshSheet` / `showDshDialog`，保证玻璃和测试可预测。
- `DshGlassPolicy.debugDisable` 在测试/golden 下把玻璃降为实心，避免模糊差异。

## 测试

```sh
cd flutter_ui
flutter analyze
flutter test
```

当前基线：**209 个测试**，12 张 golden：

- `pair.png`、`chat_blank.png`、`chat_left_drawer_sessions.png`、`plugins.png`
- `conversation.png`、`conversation_left_drawer.png`、`chat_session_tools.png`、`conversation_plugin_content.png`、`chat_plugin_float.png`
- `pixel_whale.png`、`splash.png`、`settings.png`

布局测试覆盖 390×844 @2x 与 320×640，包括空白对话页、左抽屉会话列表、会话工具 Sheet、插件浮窗、矢量动效、模型选择、审批/提问、统计与终端；`test/layout_refactor_test.dart` 覆盖 Dock/DockSheet/几何与语义、NavShell 零连接字段、SessionConfigBar、横滑 G1–G12（含 RTL、代码块边界交接）、PluginStatusGroups、HostPage 与 SettingsPage；抽屉行为测试在 `test/drawers_test.dart`，模型选择在 `test/model_picker_test.dart`，插件页与分组开关在 `test/plugins_test.dart`，会话模式在 `test/session_mode_test.dart`，排队/插话在 `test/session_extras_test.dart`，像素鲸鱼在 `test/pixel_whale_test.dart`，启动页与启动门控在 `test/splash_test.dart`、`test/startup_test.dart`，插件内容在 `test/plugin_content_test.dart`，Web 面板入口在 `test/drawers_test.dart`，无障碍语义在 `test/semantics_test.dart`。

视觉改动后：

```sh
flutter test --update-goldens test/golden_test.dart
# 人工检查 test/goldens 下的图片
```

`test/flutter_test_config.dart` 会关闭玻璃模糊；新增 golden 时不要绕过这个配置，否则本地和 CI 结果会漂移。

## 构建集成

Flutter 代码通过 `android/` 的 `:flutter` 模块编入 APK。宿主 `app/build.gradle.kts` 使用 `syncFlutterAssets*` 显式拷贝 `assets/flutter_assets/`（Flutter 3.50 + AGP 8.7 的兼容处理）；缺少它表现为黑屏或 Dart isolate 为空。

宿主的版本门禁：Flutter 3.50 要求 Gradle 9.3/AGP 9.1，而当前宿主是 8.13/8.7.3，因此构建命令必须带 `-PskipDependencyChecks=true`；`tools/build-android.sh` 会自动追加。

## 相关文档

- [`../DeepSeek-Harness-APK开发文档.md`](../docs/dev/DeepSeek-Harness-APK开发文档.md)：APK 构建、签名、发布、验收、排障
- [`../DeepSeek-Harness-界面布局重构方案-v1.1.md`](../docs/archive/DeepSeek-Harness-界面布局重构方案-v1.1.md)：0.5.0 布局重构唯一入口与验收清单
- [`../DeepSeek-Harness-界面设计方案.md`](../docs/archive/DeepSeek-Harness-界面设计方案.md)：v3 信息架构与抽屉/输入区设计（历史）
- [`../android/README.md`](../android/README.md)：Kotlin 模块、Bridge、配对、运行
- [`../DeepSeek-Harness-移动端开发方案.md`](../docs/archive/DeepSeek-Harness-移动端开发方案.md)：总体架构与路线图
