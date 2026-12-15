# DeepSeek Harness Flutter UI

DeepSeek Harness Android 客户端的 Flutter 前端。它是 `android/` 的 add-to-app 模块，由 `FlutterMainActivity` 承载；Flutter 是唯一用户界面，不与原生 Compose 页面并存。

## 目录

| 文件/目录 | 内容 |
|---|---|
| `lib/main.dart` | 应用入口、根状态路由、全局快照订阅 |
| `lib/bridge.dart` | `dev.dsh.mobile/bridge` / `dev.dsh.mobile/state` 的类型化封装 |
| `lib/models.dart` | `DshAppState`、会话、对话、模型、线路、工作区等视图模型 |
| `lib/screens/sessions_screen.dart` | 旧会话列表实现（保留供兼容测试，不再作为根路由） |
| `lib/screens/conversation_screen.dart` | 对话/空白首页、两行输入区、审批/提问、统计、终端与浮窗挂载 |
| `lib/session_list_panel.dart` | 左抽屉会话列表（工作区/已归档 Tab、搜索、筛选、置顶/归档/重命名）与 `ChatDrawer` |
| `lib/session_tools_sheet.dart` | `⋮ → 会话工具` 全高 Sheet：环境、插件内容六区、工具与 Web 面板 |
| `lib/plugin_float.dart` | 应用内插件内容浮窗（拖动/缩放/最小化/关闭/轮询清理） |
| `lib/vector_motion.dart` | Tier 0 矢量基元与 `morphnext` 图标形变（reduced-motion 回退） |
| `lib/screens/plugins_screen.dart` | 电脑端插件分组（官方/自装，折叠、包开关、受保护锁定）与旧宿主平铺回退 |
| `lib/model_picker.dart` | 输入区模型 seat 的两级模型/推理档位 Sheet |
| `lib/pixel_whale.dart` | 桌面端像素鲸鱼图集、点阵绘制；用于启动动画（v4 空白首页不再显示） |
| `lib/splash.dart` | 启动页：循环播放像素鲸鱼 + wordmark + 连接状态/桥接错误 |
| `lib/new_session.dart` / `lib/workspace_filter.dart` | 全局新建会话请求与工作区过滤 |
| `lib/composer_usage.dart` | 输入框下方的单行上下文/token/回合用量摘要（点击展开明细） |
| `lib/screens/settings_screen.dart` | 设置主入口（连接与线路/外观/已配对设备/关于）与四个子页 |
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
- 只有 `ConversationScreen` 一个根 Scaffold；左抽屉挂在它上面，会话列表迁入左抽屉。
- 设置、工作区、Git Diff、终端是 pushed routes，保留返回箭头，不加抽屉。
- 设置/工作区从抽屉打开时，先关闭当前抽屉再 push，避免遮罩层叠加。

### 单抽屉、会话工具 Sheet 与浮窗（v4）

- **顶栏**：根会话为 `☰ / 标题 / ⋮`；子会话保留返回箭头；空白页只有悬浮 `☰`、品牌与输入卡。
- **左抽屉**：品牌头 + 当前电脑卡（信号格、连接模式、延迟、来源）+ 新建会话 + 会话列表（工作区/已归档 Tab、搜索、工作区筛选、置顶/归档/重命名）+ 底部插件/工作区/设置/版本；整抽屉可滚动以适配 2x 字体。打开抽屉时触发节流的连接刷新。
- **会话工具 Sheet**：`⋮ → 会话工具…` 打开，包含环境（目录/分支/变更）、插件内容六区、文件/终端/变更/统计/电脑 Web 面板；打开期间负责插件轮询，关闭即停。
- **插件浮窗**：`⋮ → 插件浮窗` 或会话工具内按钮打开；应用内非模态浮层，支持拖动、缩放、最小化/恢复、关闭；切会话或关闭会话时自动清理。
- **空白首页**：首条消息触发 `createSession` 并在会话出现后只发送一次；失败/超时恢复草稿；`+` 附件在创建会话前禁用并给出原因；可选工作目录与模式（宿主预设清单，默认选 `isDefault`；切换后按所选模式创建）。
- **会话模式**：空白会话输入区上方显示模式 chip 可切换；会话开始后 chip 锁定只读并提示“会话已开始，模式不可更改”；非管理员只读提示；宿主无预设服务时隐藏。
- 会话操作在列表长按菜单（重命名/置顶/归档/恢复）与 `⋮`（重命名、会话工具、插件浮窗、停止、结束会话）。
- 返回键：抽屉先关；根会话/空白页再按返回回到空白页/桌面，子会话回父会话。

> 信息架构与验收见 [`../DeepSeek-Harness-界面设计方案-v4.md`](../DeepSeek-Harness-界面设计方案-v4.md)。

### 输入区

- 输入框右侧是模型 seat：模型显示名 + 可选 `· 档位`；点击打开两级 Sheet（模型 / 推理等级）。模型总数 > 4 时模型页出现搜索；选择带档位的模型会先进入档位页。Sheet 跟随 `bridge.states` 更新，键盘弹出时按 `viewInsets` 上移；12 秒未拿到目录显示超时与“重试”（强制刷新）。
- 两行输入卡：上行输入框，下行附件/模型 seat/停止与发送；玻璃输入卡下方是单行 `DshComposerUsage` 摘要（上下文、输出、回合），点击展开明细。
- 只在会话打开和 `running true → false` 后 800ms 刷新，不轮询；失败显示“用量暂不可用 / 刷新失败 · 重试”，不阻塞输入。
- 运行中且输入非空时显示“排队 / 插话”分段；发送按当前模式提交，不再弹框。
- v4 空白首页不再播放像素鲸鱼；像素鲸鱼仅保留在启动页（`assets/branding/pixel_whale_atlas.webp`，137 帧、5.7s、24fps）。
- `+`（tooltip `添加内容`）打开玻璃 Sheet：图片（`pickAttachment(image)`）、文件（`pickAttachment(any)`）、电脑工作区文件（`WorkspaceScreen(pickFile: true)`）。
- 工作区选文件后调用 `attachWorkspaceFile(workspaceId, path)`：宿主直接读取电脑上的文件并生成一次性 receipt，字节不经过手机；工作区图片按普通文件附件处理。

### 启动图

`SplashScreen`（`lib/splash.dart`）用像素鲸鱼作启动动画：上方循环播放 5.7s 图集（2× 速度、3.2× 墨量、主题蓝），下方是 `DeepSeek Harness / 移动控制台` wordmark、连接 spinner 与“正在连接电脑…”，桥接失败时同一处显示错误与重试。原静态卡片 `assets/branding/splash_card.webp` 保留在资源中，当前不再显示。

Android 12+ 的系统 splash 会盖住首帧，`FlutterMainActivity` 在系统 splash 真正退出时通过 bridge 发 `systemSplashGone`；Dart 收到后才开始 900ms 最短展示（5 秒兜底）。API ≤ 30 由 `onWindowFocusChanged` 发同一事件。`disableAnimations` 下鲸鱼不播放，页面其余部分正常。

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

当前基线：**181 个测试**，12 张 golden：

- `pair.png`、`chat_blank.png`、`chat_left_drawer_sessions.png`、`plugins.png`
- `conversation.png`、`conversation_left_drawer.png`、`chat_session_tools.png`、`conversation_plugin_content.png`、`chat_plugin_float.png`
- `pixel_whale.png`、`splash.png`、`settings.png`

布局测试覆盖 390×844 @2x 与 320×640，包括空白对话页、左抽屉会话列表、会话工具 Sheet、插件浮窗、矢量动效、模型选择、审批/提问、统计与终端；抽屉行为测试在 `test/drawers_test.dart`，模型选择在 `test/model_picker_test.dart`，插件页与分组开关在 `test/plugins_test.dart`，会话模式在 `test/session_mode_test.dart`，排队/插话在 `test/session_extras_test.dart`，像素鲸鱼在 `test/pixel_whale_test.dart`，启动页在 `test/splash_test.dart`，插件内容在 `test/plugin_content_test.dart`，Web 面板入口在 `test/drawers_test.dart`，无障碍语义在 `test/semantics_test.dart`。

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

- [`../DeepSeek-Harness-APK开发文档.md`](../DeepSeek-Harness-APK开发文档.md)：APK 构建、签名、发布、验收、排障
- [`../DeepSeek-Harness-界面设计方案.md`](../DeepSeek-Harness-界面设计方案.md)：v3 信息架构与抽屉/输入区设计（已实现）
- [`../android/README.md`](../android/README.md)：Kotlin 模块、Bridge、配对、运行
- [`../DeepSeek-Harness-移动端开发方案.md`](../DeepSeek-Harness-移动端开发方案.md)：总体架构与路线图
