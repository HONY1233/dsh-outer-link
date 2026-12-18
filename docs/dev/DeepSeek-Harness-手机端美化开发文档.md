# DeepSeek Harness 手机端界面美化总文档

> **文档层级**：现行 `0.5.6` Flutter UI 视觉基线（迁移起点/回退参考）；P-04 目标以总纲 v2.0 为准，文档地图见 [`docs/README.md`](../README.md)。

> **状态（2026-12-16）**：产品显示名统一为 **DeepSeek Harness**（旧称/内部缩写 `DSH`）。Flutter 是唯一前端（launcher、配对深链、通知全部直达 `FlutterMainActivity`）；第一轮重设计、P2.5 液态玻璃、回合化/工具卡分型、流式 Markdown、本地搜索/吸顶、入场动效/reduced-motion 均已实现。0.3.0 的 v4 主界面极简化、矢量动效、插件悬窗，以及 0.5.0 的两级三极布局（固定 `ConnectionDock`/`DockSheet`、纯导航左壳、右侧 overlay 抽屉、单页设置与「这台电脑」）均已落地；现行布局以 [`DeepSeek-Harness-界面布局重构方案-v1.1.md`](../archive/DeepSeek-Harness-界面布局重构方案-v1.1.md) 为准。插件命名与对齐 P0/P1（桌面插件 bundle、网关保护/展示、来源分组、桌面配对/设备面板）已落地，fork 发布名不再采用。
> **代码**：`/path/to/dsh-mobile/flutter_ui`（Flutter 前端）、`/path/to/dsh-mobile/android`（Kotlin 壳/桥，Compose 回退）
> **参考项目详表**：`docs/archive/DeepSeek-Harness-手机端美化参考项目与落地方案.md`
> **信息架构**：[`DeepSeek-Harness-界面布局重构方案-v1.1.md`](../archive/DeepSeek-Harness-界面布局重构方案-v1.1.md)（0.5.0 现行）、[`DeepSeek-Harness-界面设计方案.md`](../archive/DeepSeek-Harness-界面设计方案.md)（v3，历史）、[`DeepSeek-Harness-界面设计方案-v4.md`](../archive/DeepSeek-Harness-界面设计方案-v4.md)（v4，历史）
> **相关方案**：[`DeepSeek-Harness-矢量动效方案.md`](../archive/DeepSeek-Harness-矢量动效方案.md)、[`DeepSeek-Harness-插件悬浮窗方案.md`](../archive/DeepSeek-Harness-插件悬浮窗方案.md)、[`DeepSeek-Harness-插件命名与对齐方案.md`](../archive/DeepSeek-Harness-插件命名与对齐方案.md)
> **许可证**：`LICENSING.md`、`THIRD_PARTY_NOTICES.md`（客户端 AGPL-3.0-only）
> **验收基线**：`flutter test` 209/209；12 张 390×844 golden（pair/chat_blank/chat_left_drawer_sessions/plugins/conversation/conversation_left_drawer/chat_session_tools/conversation_plugin_content/chat_plugin_float/pixel_whale/splash/settings）；390dp @ 200% 与 320dp 布局测试；玻璃三档、流式 Markdown、本地搜索/吸顶、入场动效与 reduced-motion、模型两级选择器、插件页/状态分组、排队/插话、空白对话页、插件浮窗、矢量动效与图标形变、启动页、布局 v1.1 `ConnectionDock`/`DockSheet`/横滑交接/`HostPage`/`SettingsPage` 测试
> **原则**：只动表现层，不碰 E2EE、SSE、凭据、桥接协议；每一步可用 golden/布局测试回归。

---

## 0. 一页结论

- **一个真源**：`flutter_ui/lib/theme.dart`。颜色、字号、间距、圆角、动效、玻璃材质都从这里取，组件不写裸值。
- **一个强调色**：冰蓝 `#9CC4FF` 只给可操作项与选中态；状态必须“颜色 + 文字”同时出现。
- **一个密度**：列表卡片 14 内边距、10 间距；正文 15/1.55；触控目标 ≥48dp。
- **一套玻璃**：G1 真玻璃（悬浮层）、G2 磨砂玻璃（卡片/行）、G3 实心玻璃（密集文本）。全表面做，但只有 G1 做 backdrop 采样。
- **一条门槛**：390×844 golden + 200% 字体布局是硬门槛；玻璃在 golden 里走实心，真机截图单独验收。
- **一个路线**：先玻璃（P2.5），再对话回合化（P2），再流式 Markdown（P1），最后图标/长尾（P4）。

---

## 1. 设计目标与原则

**一句话：安静的深色仪表盘，带一层克制的玻璃。**

手机是遥控器，不是内容消费 App。视觉要可靠、密度高、状态清楚；玻璃只增加质感，不牺牲可读性。

三条原则：

1. **克制**：一屏最多一个强调色区域；不做彩虹色散、夸张折射、装饰插画。
2. **密度**：一屏尽量多看到会话与消息；装饰让位于信息。
3. **可读**：正文 15sp/1.55；任何文字在 200% 字体下能换行不溢出；玻璃上的文字对比度 ≥4.5:1。

明确不做：

- 动态取色（Material You）——golden 会漂，且与桌面 DeepSeek Harness 不同源；
- 自定义字体——CJK 字库会让 APK 再涨几十 MB；
- 大面积毛玻璃/动画背景——中低端机掉帧；
- 图标单独承载关键动作；
- 英文开发状态直接上屏（`running`、`done`、`seq`）。

---

## 2. 设计令牌

### 2.1 颜色

| Token | 值 | 用途 | 约束 |
|---|---|---|---|
| `background` | `#0F1217` | 页面底、输入栏、代码块外层 | — |
| `surface` | `#171C24` | 卡片、输入框基色 | — |
| `surfaceHigh` | `#202733` | 弹窗、Snackbar、强调卡 | — |
| `sunken` | `#0B0E13` | 代码块/引用块内底 | 装饰，不承载正文对比 |
| `outline` | `#334052` | 1px 描边、分隔线 | 1.78:1，禁止当文字 |
| `primary` | `#9CC4FF` | 主按钮、选中、链接、用户气泡 | 一屏一个主强调 |
| `onPrimary` | `#06284A` | primary 上的文字/图标 | — |
| `text` | `#E8EDF5` | 正文、标题 | — |
| `textMuted` | `#9AA7B8` | 次要信息、时间、路径 | 11sp 以下慎用 |
| `danger` | `#FFB4AB` | 错误、拒绝、撤销 | — |
| `success` | `#8FD5A6` | 连接、运行中、完成 | 只作点缀 |
| `warning` | `#F0C674` | 重连、待处理、截断提示 | — |

对比度实测（WCAG）：

| 组合 | 比值 | 结论 |
|---|---|---|
| `text` on `background` | 15.96 | 通过 |
| `textMuted` on `background` | 7.68 | 通过 |
| `primary` on `background` | 10.50 | 通过 |
| `onPrimary` on `primary` | 8.34 | 通过 |
| `danger` on `surface` | 10.07 | 通过 |
| `success` on `background` | 10.93 | 通过 |
| `outline` on `background` | 1.78 | **仅描边** |

透明度规范（统一 `withValues(alpha:)`）：

| 场景 | 值 |
|---|---|
| 用户气泡底 / 边 | `primary @ 0.14` / `@ 0.28` |
| 错误横幅底 / 边 | `danger @ 0.08` / `@ 0.35` |
| 选中选项底 | `primary @ 0.10` |
| 运行中卡底 / 边 | `success @ 0.05` / `@ 0.28` |
| 禁用态 | 内容 `@ 0.38` |
| 骨架 | `surfaceHigh @ 0.55` |

### 2.2 字体

不引入字体文件，使用系统无衬线（Android 上 Roboto / Noto Sans CJK）。

| 角色 | 字号/行高 | 字重 | 用途 |
|---|---|---|---|
| Hero | 26–28 / 1.25 | w700 | 配对页、页面大标题 |
| ScreenTitle | 20–28 / 1.2 | w700 | 会话页大标题 |
| AppBarTitle | 16–17 / 1.25 | w600 | 对话页标题 |
| CardTitle | 14–15 / 1.35 | w500 | 会话标题、审批工具名 |
| Body | 15 / 1.55–1.6 | w400 | 消息、Markdown |
| Secondary | 13 / 1.45 | w400 | 设置说明、问题描述 |
| Caption | 12 / 1.4 | w400 | 路径、时间、辅助说明 |
| Micro | 11 / 1.3 | w400/500 | 胶囊、角标 |
| Code | 11 / 1.45 | w400 | 代码块、JSON（monospace） |

规则：

- 数字（延迟、序号、时间）用 `FontFeature.tabularFigures()`；
- 一个卡片内最多两种字重；
- 11sp 只承载可跳过信息，不承载操作文案；
- 正文行高不低于 1.4。

### 2.3 间距、圆角、描边

基础刻度：`2 / 4 / 6 / 8 / 12 / 16 / 20 / 24 / 32`。

| 名称 | 值 | 用途 |
|---|---|---|
| `screenGutter` | 16 | 页面左右留白 |
| `cardInset` | 14 | 卡片内边距（+1px 描边视觉约 15） |
| `listGap` | 10 | 卡片间距（上下描边合计视觉 12） |
| `iconGap` | 8 | 图标与文字 |
| `inlineGap` | 6 | 标题与说明 |

| 元素 | 圆角 |
|---|---|
| 卡片、气泡、会话项 | 16 |
| 输入框、横幅 | 12 |
| 代码块、内嵌块 | 8 |
| 胶囊 | 99 |

- 所有容器 `elevation: 0`，靠 1px 描边与明度分级；
- 弹窗用 `surfaceHigh` + 描边，不用阴影；
- 组件不覆盖主题里的 `CardTheme` / `InputDecorationTheme`，除非有明确理由。

### 2.4 动效

| 名称 | 值 | 用途 |
|---|---|---|
| `fast` | 120ms | 淡入、按压反馈 |
| `base` | 180ms | 展开/收起 |
| `scroll` | 160ms | 滚动到底 |
| `caret` | 900ms | 流式光标呼吸 |

曲线：滚动 `easeOutCubic`，展开 `easeInOutCubic`，透明度 `easeOut`。`MediaQuery.disableAnimations` 时全部 0ms。

### 2.5 玻璃材质（三级，已定案）

**全表面做玻璃，但分三级实现**，避免每张卡一次 backdrop 采样。

| 级别 | 用在哪 | 实现 | 成本 |
|---|---|---|---|
| **G1 真玻璃** | 顶栏、输入栏、Dialog/Sheet、FAB、回到底部、分段控件 | `BackdropFilter` blur 12–20 + tint 0.72–0.82 + 渐变描边 + 顶部高光 | 每屏 ≤3 次采样 |
| **G2 磨砂玻璃** | 会话卡、宿主卡、线路/设备行、工具卡、审批/提问卡、用户气泡、空态面板 | 半透明 tint 0.78–0.84 + 1px 渐变描边 + 顶部高光；不做逐卡 backdrop | 纯绘制 |
| **G3 实心玻璃** | 代码块、diff、终端输出、输入框、密集文本 | tint 0.92–0.96 + 同样描边/高光 | 纯绘制 |

公共参数：

| 参数 | 值 |
|---|---|
| 描边 | 左上 `primary @ 0.35` → 右下 `outline`，1px |
| 顶部高光 | `white @ 0.06`，1px |
| 底部内阴影 | `black @ 0.20` |
| 环境光 | 顶部 `primary @ 0.05`、底部 `success @ 0.03` 径向渐变 + 两块静态模糊色斑 |

约束：

- 只有 G1 用 `BackdropFilter`；G2 靠透出环境光呈现玻璃感；
- 玻璃不嵌套：G2 卡内不放 G1 按钮；弹层内部列表用 G3；
- 助手消息不加容器，直接铺在背景上；
- 强度三档：**全玻璃（默认）/ 仅悬浮层 / 关闭**；高对比模式自动关闭；
- golden 时 `DshGlass.debugDisable = true` 走实心，保证稳定；玻璃效果用真机截图验收。

> 已实现：`lib/glass.dart`（`DshGlass` / `DshBackdrop` / `DshGlassAppBar` / sheet/dialog 助手）；测试与 golden 通过 `DshGlassPolicy.debugDisable = true` 走实心，真机/模拟器验收玻璃效果。

---

## 3. 布局与自适应

- **基准画布**：390×844；页面留白 16；底部输入栏走 `SafeArea(bottom)`。
- **最大宽度**：设置页内容 `maxWidth: 560`、配对页 `maxWidth: 460`；对话气泡 82% 屏宽（平板建议再加 560 上限）；平板不铺满。
- **边到边**：`SystemUiMode.edgeToEdge`；状态栏透明、浅色图标；玻璃顶栏下内容可滚动穿过。
- **键盘**：输入栏跟随 `viewInsets` 上移；列表底部留 12；键盘弹出保持光标可见。
- **横屏**：不锁方向；高度不足时列表压缩，输入栏不隐藏。
- **200% 字体**：所有行禁止固定高度；胶囊/按钮/选项允许换行；`Row` 内文字必须 `Expanded` 或可省略。
- **窄屏**：320dp 不横向溢出；标题超 2 行省略，不缩小字号。

| 场景 | 尺寸 | 期望 |
|---|---|---|
| 标准手机 | 390×844，1.0x | golden 无 diff |
| 大字体 | 390×844，2.0x | 布局测试无异常 |
| 小屏 | 320×640，1.0x | 无溢出 |
| 平板/横屏 | 844×390 | 内容居中，不拉伸 |

---

## 4. 组件规范

> “材质”列已按 P2.5 实现；玻璃在测试/golden 中走 `debugDisable` 实心。

### 4.1 顶栏

- 会话页：大标题 `会话` 28/w700 + 连接状态 + 权限胶囊 + 刷新/设置；材质 G1（吸顶后）。
- 对话页：标题 16/w600 + 状态点（运行中/已连接/重连中）；返回语义是“回列表”。
- 图标 22–24，点击区 ≥44；标题最多 1 行省略。

### 4.2 会话列表

- 分组：`运行中 / 最近（24h）/ 更早`；无运行时合并为 `全部会话`；组头带数量。
- 会话卡：左侧 8dp 状态点（运行中绿）、标题 2 行、路径行（文件夹图标）、底行时间 + 运行中胶囊 + 箭头。
- 运行中卡：`success @ 0.05` 底、`@ 0.28` 边；材质 G2。
- 首屏加载：3 张骨架卡（`surfaceHigh @ 0.55`），不用 shimmer。
- 空态：圆形图标 + 文案；普通设备提示“在电脑上新建会话后会出现在这里”。
- 删除开发页脚与 `seq` 展示。
- 计划：本地搜索 + 分区头吸顶；不做无数据支撑的置顶/未读。

### 4.3 消息

| 角色 | 样式 | 材质 |
|---|---|---|
| 助手 | 26dp 圆形图标 + 全宽 Markdown，正文 15/1.6 | 无容器 |
| 用户 | 右对齐气泡，右下角 4dp 圆角，`primary @ 0.14` 底 / `@ 0.28` 边，最大宽 82% | G2 |
| 发送中 | 气泡下方 11sp“发送中…” | — |
| 流式 | 句尾 900ms 呼吸光标 `▍` | — |

- 连续同角色消息不合并，保留回合感；
- 消息里不放头像、时间戳（时间在列表层/长按菜单，后续做）；
- 长按复制、日期分隔线（今天/昨天/日期）已具备日期分隔基础。

### 4.4 推理块

- 默认折叠为一行：`psychology 14` + “推理 · N 字” + 展开箭头；
- 展开为 `surface` 底、8 圆角、12/1.5、`textMuted` 的内嵌块；
- 与正文间距 8dp。

### 4.5 工具卡与上下文卡

- 工具卡：30dp 图标容器 + 标题 13/w500 + 状态胶囊（运行中/完成/失败/已取消，中文）+ 摘要；材质 G2。
- 展开输出：`sunken` 底代码块，11/1.45 monospace；`meta.truncated` 时加“输出已截断”11/warning；材质 G3。
- 图标按 `meta.kind`：terminal / diff / read / search / web / image，缺省 build。
- 上下文卡：缩进 36dp、低对比、默认折叠；材质无容器（可选 G2 弱化版）。

### 4.6 审批与提问

- 审批：`surfaceHigh` 底 + 顶部 2dp warning 条 + 工具名 15 + 原因 13 + 拒绝/允许一次；材质 G2。
- 提问：顶部 2dp primary 条；“需要你的选择” + 问题 15 + 选项行最小 48，选中 `primary @ 0.10` + 描边；自定义回答输入框；提交按钮右下。
- 多选提示“可多选”；提交中禁用并显示 16dp 转圈（待补）。
- 触觉：作答各一次 `selectionClick`。

### 4.7 输入栏（Composer）

- 悬浮圆角容器（20 圆角），`surface` 底 + 描边；内嵌无边框输入框；材质 G1（blur 12、tint 0.78）。
- 发送 44dp 圆形实心按钮；运行中换成停止（tonal）；
- 未连接时发送禁用并给 tooltip“未连接”；
- 发送失败恢复草稿并提示（待补）。

### 4.8 设置

- 宿主卡：40dp 图标 + 宿主名 17 + 地址 11 + 权限胶囊；材质 G2。
- 线路组头：`添加线路` 与 `探测` 收进组头；线路行：30dp 图标 + 等宽 URL 12 + 状态点/延迟 11 + 操作；当前线路 `primary @ 0.06` 底、`@ 0.45` 边；材质 G2。
- 连接区：P2P 线路开关、P2P 通道状态/重测、隧道测试、Tailnet 开关、自动选路，紧凑排列。
- 设备行：30dp 图标 + 名称 14 + 权限/时间 11 + 重命名/权限/撤销；材质 G2。
- 危险动作：danger 文案 + 二次确认；断开配对用 danger 描边按钮。
- 修正过时文案（Go 网关等）。

### 4.9 配对

- 96dp 圆角方底（`primary @ 0.10`，圆角 28）+ 42dp 图标；材质 G2。
- 标题 26/w700；说明两行 14/1.55；主动作 52dp `扫描二维码`；分隔线后手动连接。
- 配对串/宿主地址字段顺序不变；主 CTA `配对` 52dp；错误横幅在 CTA 上方。
- 已移除“返回原生界面”出口；Compose 前端不再可达。

### 4.10 空态、加载、错误

| 状态 | 规格 |
|---|---|
| 列表首屏 | 3 张骨架卡，静态，不闪 |
| 空列表 | 圆形图标 72 + 标题 17 + 说明 13，居中 |
| 空对话 | “还没有消息，发一句试试” 13/muted |
| 加载更多 | 顶部 TextButton，13 |
| 错误横幅 | danger 8%/35%、12 圆角、18 图标、13/1.4、右侧“重试” |
| 重连 | 对话页顶部 warning 横幅“正在重连…”，不清空内容 |

### 4.11 状态点、胶囊、徽标

- `StatusDot`：7dp + 可选 11 文字；连接 success、重连 warning、断开 danger。
- 胶囊：高 22、横向 8、圆角 99、11；运行中 success、当前 primary、警告 warning。
- 同屏胶囊 ≤3；胶囊不放大图标。

---

## 5. 交互与反馈

- **乐观发送**：立即上屏 pending 气泡；失败保留文本并标记 danger，可重试（待补）。
- **滚动跟随**：距底 <80dp 才自动跟随；用户上滑后显示“回到底部”。
- **流式**：呼吸光标 + 真实增量，不做逐字打字机。
- **下拉刷新**：列表保留；对话页用“加载更早”。
- **SnackBar**：悬浮于输入栏之上，3s，最多一个；错误带“重试”。
- **触觉**：审批作答、撤销设备、切换线路各一次；发送不震动。
- **防重复**：同一 `rpcId` 只允许提交一次；按钮本地锁（待补）。
- **禁用态**：保持尺寸，不换文案导致跳动。

---

## 6. 动效

| 场景 | 规格 |
|---|---|
| 列表滚到底 | 160ms `easeOutCubic` |
| 展开/收起 | 180ms `easeInOutCubic` |
| 错误横幅 | 120ms 淡入 + 4dp 上移 |
| 流式光标 | 900ms 透明度 0.25↔1 |
| 页面切换 | Material 默认，不自定义 |
| 骨架 | 静态 |

- 只改透明度/位移，不改布局尺寸；
- `disableAnimations` 时全部 0ms；
- 不在滚动中启动无限动画。

---

## 7. 无障碍

- 对比度：正文 ≥7:1，次要 ≥4.5:1；`outline` 不当文字；
- 触控 ≥48×48（选项行、线路行、胶囊按钮）；
- 纯图标按钮必须有 tooltip / `Semantics(label:)`；
- 状态不只靠颜色：绿点 + “运行中”，红字 + “失败”；
- 200% 字体、320dp 宽为验收线；
- TalkBack 顺序 = 视觉顺序；工具卡读“工具 + 名称 + 状态”；
- 玻璃：高对比自动关闭；tint 不低于 0.72；玻璃上文字按最坏背景复算。

---

## 8. 文案

- 动词开头、说结果：“撤销设备”“允许一次”“回到底部”；
- 错误三段式：发生了什么 + 影响 + 下一步；
- 不出现开发词：`seq`、`running`、`proto`、`Go 网关`、`M2a`；
- 状态映射：running→运行中、done/ok→完成、error/failed→失败、cancelled→已取消；
- 时间：刚刚 / N 分钟前 / N 小时前 / N 天前 / YYYY-MM-DD；
- 中文全角标点，省略号用“…”；数字与单位不加空格（18ms）。

---

## 9. 单前端策略

方案 v1 的结论已执行：**Flutter 是唯一用户前端，Compose 冻结且不再可达**（`docs/archive/DeepSeek-Harness-移动端开发方案.md`）。

当前状态：

- `FlutterMainActivity` 是 manifest 里唯一的 launcher，并接管 `dshpair://` 深链；
- `MainActivity` 只剩无 UI 的转发壳，用于旧版本已发出的通知 PendingIntent；
- `UiPrefs.target()` 恒为 `FlutterMainActivity`，通知/深链不再有原生分支；
- Compose 设置里的“打开 Flutter 界面（预览）”和前端开关已删除；
- Flutter 内的设置页承担外观、线路、设备、权限等全部设置。

保留的非 Compose 原生界面只有 `QrScanActivity`（相机扫码工具），由 Flutter 配对页调用；它不承载应用导航或设置。

---

## 10. 实施状态与路线

| 项 | 状态 | 说明 |
|---|---|---|
| 令牌统一（颜色/字体/间距/圆角/动效） | ✅ 已落地 | `theme.dart` |
| 会话列表重设计（分组/骨架/空态） | ✅ 已落地 | 含左抽屉与工作区过滤，152/152 测试 |
| 对话重设计（助手无气泡/工具卡/审批/输入栏/贴底） | ✅ 已落地 | 含重连条、日期分隔 |
| 设置/配对重设计 | ✅ 已落地 | 文案修正 |
| 组件抽到 `lib/components/` | ⬜ 未做 | 当前仍在 `screens/` 内 |
| 液态玻璃三级 + 环境光 + 强度设置 | ✅ 已落地（P2.5） | 全表面；设置→外观三档；选择存 `UiPrefs` |
| 对话回合化（turn + 左侧轨） | ✅ 已落地（P2） | 连续助手文本/工具/上下文同轨；运行中轨变 primary |
| 工具卡分型（terminal/diff/read/search/web/image） | ✅ 已落地（P2） | 按 `meta.kind` 分型；web/image 防御性兜底；6 个组件测试 |
| 流式 Markdown | ✅ 已落地（P1，节流回退） | 90ms 节流；未闭合围栏只把已完成前缀交给 Markdown、半截代码用等宽块；围栏闭合/流结束整段解析一次；零新依赖 |
| 会话本地搜索 + 分区吸顶 | ✅ 已落地（P3） | 标题/cwd 本地即时过滤（不等宿主），消息内容仍走宿主防抖搜索；运行中/最近/更早分区头 `SliverPersistentHeader` 吸顶，G1 材质；空结果“没有匹配的会话” |
| 入场动效 + 交互四态 | ✅ 已落地（P4） | `DshEnterMotion`：活跃 turn 80ms 淡入+4dp、审批/提问 120ms 0.98→1、自己发送 120ms 淡入；只动 opacity/transform，不改变滚动尺寸；`disableAnimations` 直接跳过。令牌补 focus/hover/highlight/splash、输入错误/禁用描边、按钮禁用态、文本选择色 |
| 默认前端翻转 | ✅ 已落地（P4） | `FlutterMainActivity` 为唯一 launcher + `dshpair` 入口；`UiPrefs.target()` 恒指向 Flutter；`MainActivity` 退化为无 UI 旧通知转发壳；预览开关/入口已删除 |
| 双抽屉 / 信息架构 v3 | ✅ 已落地（v5.9/v5.10） | 左抽屉：品牌/电脑卡、新建会话、全局面板（插件页/自动化占位）、工作区过滤、底部设置；右抽屉（仅对话页）：环境 + 工具；会话操作进 AppBar `⋮`；模型 seat 与排队/插话在输入区；返回键先关抽屉；11 张 golden，152/152 测试；历史阶段空会话背景与启动页均为桌面端像素鲸鱼点阵（0.3.0 v4 起空白首页不再显示鲸鱼，0.5.6 启动页改为完整播放一遍后进入） |
| 主界面极简化 v4 | ✅ 已落地（0.3.0） | 主界面固定为对话页：空白对话页首条消息创建会话，顶栏仅 `☰/标题/⋮`，左抽屉承载会话列表（工作区/已归档、搜索、置顶/归档/重命名），右抽屉内容进 `⋮ → 会话工具`，输入区两行卡片、用量单行页脚，消息流去头像/竖轨/日期分隔；详见 [`DeepSeek-Harness-界面设计方案-v4.md`](../archive/DeepSeek-Harness-界面设计方案-v4.md) |
| 插件内容悬浮窗 | ✅ 已落地（0.3.0） | `PluginFloatWindow` 应用内非模态浮层：`⋮ → 插件浮窗` 或会话工具进入，支持拖动/缩放/最小化/关闭与轮询清理；纯 Flutter、不加权限；详见 [`DeepSeek-Harness-插件悬浮窗方案.md`](../archive/DeepSeek-Harness-插件悬浮窗方案.md) |
| 插件命名与对齐 | ✅ P0/P1 已落地（P2 待定） | `host-plugin` 可作为 DSH 桌面插件 bundle 安装；显示名改 DeepSeek Harness、协议/身份保持；网关置顶且 `readOnly/protected` 禁开，插件页标注“连接依赖 · 不可关闭”；`/plugin-content` 增量 `sources`/`pluginTitle`，客户端按来源分组折叠；宿主 130、Flutter 152 测试，`plugins.png` golden 已更新；详见 [`DeepSeek-Harness-插件命名与对齐方案.md`](../archive/DeepSeek-Harness-插件命名与对齐方案.md) |
| 矢量动效 | ✅ 已落地（0.3.0） | `vector_motion.dart`：Tier 0 零依赖 CustomPainter 基元（勾选/进度弧/重连扫线）+ Tier 1 `morphnext 0.8.0` 图标形变（contour + reduced-motion 回退）；启动页保留像素鲸鱼并在系统 splash 退出后完整播放一遍（0.5.6）；Lottie/Rive 仅评估；详见 [`DeepSeek-Harness-矢量动效方案.md`](../archive/DeepSeek-Harness-矢量动效方案.md) |
| 发布材料 | ✅ 已签名 | 源码地址通过构建期 `DSH_SOURCE_URL` 传入（源码不内置默认值）；生产 keystore 在仓库外（`~/.dsh-signing/dsh-release.p12`），`keystore.properties` 已忽略；`LICENSE` 与第三方声明自动进 `assets/legal/`；设置→关于显示版本、源码地址、许可证全文；release 60MB，apksigner v1+v3 通过 |

推荐顺序：**P2.5 玻璃（最可见）→ P2 回合化/工具分型 → P1 流式（已落地）→ P3 列表 → P4 长尾。**

---

## 11. 参考项目与许可证（摘要）

| 项目 | 许可证 | 用法 |
|---|---|---|
| `assistant-ui`、`big-AGI`、`LibreChat`、`chatbot-ui` | MIT | 借结构/交互，可改代码 |
| `huggingface/chat-ui`、`flutter_chat_ui` | Apache-2.0 | 借结构，保留 NOTICE |
| 流式 Markdown 三候选 | MIT | 仅参考，未引依赖（P1 用本地回退） |
| `shadcn/ui`、`radix-ui/colors`、`catppuccin` | MIT | 令牌/色阶参考 |
| `lucide` | ISC | 图标试点 |
| `kelivo` | AGPL-3.0 | 可复用（客户端已转 AGPL） |
| `lobehub`、`open-webui` | 自定义 | 只看，不抄 |

- 客户端（`android/`、`flutter_ui/`）为 **AGPL-3.0-only**，见 `LICENSING.md`；
- 扫码已是 CameraX + ZXing core（Apache-2.0），无专有运行时依赖；发布前仍需补“关于”页源码地址与随包 LICENSE/第三方声明；
- 详细项目数据见 `docs/archive/DeepSeek-Harness-手机端美化参考项目与落地方案.md`。

---

## 12. 测试与验收

```sh
source /path/to/dsh-mobile/tools/env.sh
cd /path/to/dsh-mobile/flutter_ui
flutter analyze
flutter test
flutter test --update-goldens test/golden_test.dart   # 有意改视觉后
```

现有证据：

- `flutter analyze`：0 issue；
- `flutter test`：209/209（含 390dp @ 200% 与 320dp 布局、配对/设置/待处理卡、玻璃策略三档与关闭不跳布局、回合轨与 6 种工具分型、流式 Markdown 节流/未闭合围栏/收尾、本地搜索与吸顶分区、入场动效与 reduced-motion、双抽屉与返回键、模型两级选择器、插件页/状态分组、排队/插话、空白对话页、启动页像素鲸鱼完整播放门控、插件浮窗、矢量动效、`ConnectionDock`/`DockSheet`/布局 v1.1 与横滑交接）；12 张 golden 已随布局 v1.1 重生成（0.5.6 未改变基准图）；
- golden：12 张 390×844（pair/chat_blank/chat_left_drawer_sessions/plugins/conversation/conversation_left_drawer/chat_session_tools/conversation_plugin_content/chat_plugin_float/pixel_whale/splash/settings）；测试环境 `debugDisable`（玻璃走实心）；
- 玻璃：单元/组件测试断言只有 G1 使用 `BackdropFilter`、关闭后无采样且尺寸不变；G1/G2/G3 覆盖由实现与模拟器截图验收。

验收清单：

- [ ] 390×844 golden 有意更新并人工过目；
- [ ] 390dp @ 200% 无溢出；320dp 不横向溢出；
- [ ] 玻璃：每屏 G1 ≤3 层、列表无逐卡模糊；中端机滚动 60fps、raster <4ms；
- [ ] 关闭玻璃后布局不跳动；
- [ ] 深色/玻璃下正文对比度 ≥4.5:1；
- [ ] 真机走完：列表 → 对话 → 工具展开 → 审批 → 重连 → 玻璃开关；
- [ ] 新增依赖 ≤2，APK 增量 <1MB；许可证审计更新。

---

## 13. 代码落点

| 关注点 | 文件 |
|---|---|
| 令牌/主题 | `flutter_ui/lib/theme.dart` |
| 玻璃材质/环境光/弹层助手 | `flutter_ui/lib/glass.dart` |
| 通用组件 | `flutter_ui/lib/widgets.dart`（计划迁入 `lib/components/`） |
| 会话列表 | `flutter_ui/lib/screens/sessions_screen.dart` |
| 对话 | `flutter_ui/lib/screens/conversation_screen.dart` |
| 配对 | `flutter_ui/lib/screens/pair_screen.dart` |
| 设置 | `flutter_ui/lib/screens/settings_screen.dart` |
| Markdown | `flutter_ui/lib/markdown.dart` |
| 流式 Markdown | `flutter_ui/lib/streaming_markdown.dart` |
| 启动/路由 | `flutter_ui/lib/main.dart` |
| golden | `flutter_ui/test/golden_test.dart` |
| 大字体布局 | `flutter_ui/test/layout_test.dart` |
| Compose 令牌 | `android/core/design/.../Theme.kt` |
| 前端开关 | `android/app/.../UiPrefs.kt` |

玻璃阶段计划新增：

```
flutter_ui/lib/glass.dart        # 已落地：DshGlass（G1/G2/G3）、DshBackdrop、强度枚举
flutter_ui/lib/components/       # 剩余：逐步从 screens 抽出
```

---

## 14. 附录

### 14.1 决策记录

| 日期 | 决策 |
|---|---|
| 2026-12-13 | Flutter 为唯一视觉真源，Compose 冻结为 parity 参考 |
| 2026-12-13 | 第一轮重设计落地（令牌、四屏、golden 更新，33/33） |
| 2026-12-13 | 客户端 `android/` + `flutter_ui/` 转 AGPL-3.0-only |
| 2026-12-13 | 液态玻璃范围：全做；G1/G2/G3 三级；默认全玻璃，保留两档回退 |
| 2026-12-13 | P2.5 落地：`DshBackdrop` 静态环境光；G1 仅顶栏/输入栏/弹层/回到底部；G2 卡片与行；G3 代码/终端；设置→外观三档持久化到 `UiPrefs.glass_strength` |
| 2026-12-13 | P2 落地：同角色 `message/tool/context` 归入 `DshTurn` 左侧 2px 轨；工具按 `meta.kind` 分型（terminal `$`/失败行、diff 增删底色、search `path:line`、read 路径头、web 域名摘要、image 占位） |
| 2026-12-13 | P1 落地：零依赖 `DshStreamingMarkdown`；90ms 节流，未闭合围栏用 Markdown 前缀 + 等宽半截代码，闭合/收流整段解析 |
| 待定 | lucide 图标试点 |

### 14.2 术语

| 词 | 含义 |
|---|---|
| 令牌 | 颜色/字号/间距等基础变量，组件只引用 |
| G1/G2/G3 | 真玻璃/磨砂玻璃/实心玻璃 |
| golden | 截图测试，Ahem 字体只守布局与颜色 |
| 骨架 | 首屏占位卡，形状接近内容，不闪 |
| parity | 双端视觉/功能对齐 |

### 14.3 一页纸

1. 真源 `theme.dart`；一个强调色；状态必配文字。
2. 密度：卡 14/10、气泡 82%、触控 48。
3. 玻璃：全表面，G1 悬浮 / G2 卡片 / G3 文本；只有 G1 采样。
4. 门槛：390×844 golden + 200% 字体；玻璃 golden 走实心。
5. 顺序：玻璃 → 回合化 → 流式 → 列表 → 长尾。
6. 不做：动态取色、自定义字体、彩虹玻璃、英文状态、死按钮。
