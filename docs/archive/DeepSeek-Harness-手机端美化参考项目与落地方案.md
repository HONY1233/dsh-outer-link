# DeepSeek Harness 手机端美化：参考项目选型与落地方案

> **基线**：`/path/to/dsh-mobile/flutter_ui`（第一轮重设计 + P2.5 液态玻璃 + P2 回合化/工具分型 + P1 流式 Markdown 回退 + P3 本地搜索/吸顶分区 + P4 入场动效/令牌四态已落地，81/81 测试通过）
> **目的**：从 GitHub 挑可参考/可复用的项目，做第二轮提升；不推翻现有结构
> **数据抓取**：2026-12-13，GitHub API（star 数与推送时间会变，决策前复核）
> **原则**：参考设计不抄资产；只用 MIT / BSD / Apache / ISC；AGPL 与自定义许可证只看不抄

---

## 0. 结论

分三类用法，别混：

| 用法 | 项目 | 结论 |
|---|---|---|
| **可直接依赖**（代码进包） | 无；P1 最终用零依赖节流回退（三个流式候选只做参考）；可选 `flutter_animate` 仍待 P4 | 当前新增 **0 个依赖** |
| **借鉴结构/交互**（自己写） | `assistant-ui`、`big-AGI`、`flyerhq/flutter_chat_ui`、`LibreChat`、`huggingface/chat-ui` | 不引依赖，改我们的组件 |
| **只看视觉语言**（不抄代码） | `kelivo`（AGPL）、`lobehub`（自定义）、`open-webui`（自定义）、`shadcn/ui`、`radix-ui/colors`、`catppuccin` | 只提取原则与色阶 |

**不建议**把 `flutter_chat_ui` 当 SDK 接进来：它自带消息模型、滚动与输入栏，会和我们的 Kotlin 桥 + `Map` 视图模型打架，接入成本高于自己写。

---

## 1. 选型标准

1. **许可证干净**：MIT / BSD-3 / Apache-2.0 / ISC；AGPL、NOASSERTION、自定义许可证只做视觉参考。
2. **还在维护**：2025 年后有提交；Flutter 包要兼容 Dart 3.14 / Flutter 3.50。
3. **依赖轻**：不引入第二个状态管理、路由或网络栈；单包源码体积可控。
4. **贴合场景**：移动端、深色、AI 对话、工具调用/审批；Web 项目只借信息架构。
5. **可回退**：新依赖只包在一层接口后面，移除时不动页面。

排除：完整聊天 SDK、WebView 方案、需要账号/云服务的 UI 套件、带品牌资产的模板。

---

## 2. 候选清单

### 2.1 Flutter：可借鉴或可依赖

| 项目 | Stars | 许可证 | 最近推送 | 价值 | 用法 |
|---|---:|---|---|---|---|
| [flyerhq/flutter_chat_ui](https://github.com/flyerhq/flutter_chat_ui) | 2.4k | Apache-2.0 | 2026-11-29 | 消息列表、气泡分组、输入栏、滚动/键盘处理 | 借结构，不接依赖 |
| [Chevey339/kelivo](https://github.com/Chevey339/kelivo) | 5.0k | **AGPL-3.0** | 2026-12-13 | Flutter LLM 客户端，移动端完成度高：会话列表、模型选择、流式、Markdown | **仅视觉参考** |
| [JackCaow/flutter-smooth-markdown](https://github.com/JackCaow/flutter-smooth-markdown) | 40 | MIT | 2026-12-10 | 流式 Markdown，专门解决半截语法闪烁 | 依赖候选 A |
| [hooshyar/flutter_streaming_text_markdown](https://github.com/hooshyar/flutter_streaming_text_markdown) | 38 | MIT | 2026-12-07 | 流式文本 → 实时 Markdown | 依赖候选 B |
| [Chevey339/markstream](https://github.com/Chevey339/markstream) | 5 | MIT | 2026-10-27 | 流式 Markdown（kelivo 同作者，包本身 MIT） | 依赖候选 C |
| [K9i-0/markdown_kit](https://github.com/K9i-0/markdown_kit) | 10 | MIT | 2026-12-12 | 保留未闭合语法，AI 聊天专用 | 备选 |
| [jayu1023/streamdown](https://github.com/jayu1023/streamdown) | 8 | BSD-3 | 2026-05-28 | 无闪烁流式渲染 | 备选 |
| [Milad-Akarie/skeletonizer](https://github.com/Milad-Akarie/skeletonizer) | 569 | MIT | 2026-09-11 | 骨架屏自动生成/微光 | 暂不用（我们定的是静态骨架） |
| [gskinner/flutter_animate](https://github.com/gskinner/flutter_animate) | 1.1k | BSD-3 | 2024-11-25 | 声明式动效（入场、交错） | 可选依赖 |
| [lucide-icons/lucide](https://github.com/lucide-icons/lucide) | 26.5k | ISC | 2026-12-12 | 统一线性图标语言 | 图标候选（Flutter 包偏小众） |

### 2.2 AI 对话交互：Web 参考（不引代码）

| 项目 | Stars | 许可证 | 最近推送 | 可借鉴 |
|---|---:|---|---|---|
| [assistant-ui/assistant-ui](https://github.com/assistant-ui/assistant-ui) | 13.6k | MIT | 2026-12-13 | **message parts 模型**：文本/推理/工具/附件是同一条消息的 part；工具卡有 fallback UI |
| [enricoros/big-AGI](https://github.com/enricoros/big-AGI) | 7.2k | MIT | 2026-12-11 | 工具调用卡、插件卡、命令面板、多模型切换 |
| [LibreChat-AI/LibreChat](https://github.com/LibreChat-AI/LibreChat) | 48.1k | MIT | 2026-12-13 | 会话侧栏、设置分组、端点/模型管理的信息架构 |
| [huggingface/chat-ui](https://github.com/huggingface/chat-ui) | 11.1k | Apache-2.0 | 2026-12-12 | 极简对话布局、移动端留白、输入区 |
| [mckaywrigley/chatbot-ui](https://github.com/mckaywrigley/chatbot-ui) | 33.3k | MIT | 2024-08-03 | 基础三栏布局（已停更，只看结构） |
| [lobehub/lobehub](https://github.com/lobehub/lobehub) | 86.6k | **NOASSERTION** | 2026-12-13 | AI 产品视觉、插件卡、设置页密度 | 
| [open-webui/open-webui](https://github.com/open-webui/open-webui) | 160.9k | **NOASSERTION** | 2026-12-12 | 侧栏/模型/工具的可读性 |

> `lobehub` 与 `open-webui` 的许可证 GitHub 未识别为标准 SPDX，**只可看，不可复制代码或资产**。

### 2.3 设计语言与令牌：参考（不引代码）

| 项目 | Stars | 许可证 | 可借鉴 |
|---|---:|---|---|
| [shadcn-ui/ui](https://github.com/shadcn-ui/ui) | 130.5k | MIT | 组件 API 与 token 命名（CSS 变量 → 我们的 `DshColors`）；表面层级、focus ring |
| [radix-ui/colors](https://github.com/radix-ui/colors) | 1.8k | MIT | 12 级色阶方法：背景/表面/描边/文字的对比关系 |
| [catppuccin/catppuccin](https://github.com/catppuccin/catppuccin) | 20.0k | MIT | 柔和深色调色板与命名（Mocha/Macchiato） |
| [nordtheme/nord](https://github.com/nordtheme/nord) | 6.9k | MIT | 低饱和蓝灰配色参考 |
| [tremorlabs/tremor](https://github.com/tremorlabs/tremor) | 3.8k | Apache-2.0 | 状态卡/指标卡的信息密度 |

---

## 3. 我们缺什么，参考项目补什么

| 我们的现状 | 缺口 | 对应参考 | 预计改动 |
|---|---|---|---|
| 对话页已重做：助手无气泡、工具卡、审批/提问卡 | 一轮回复里的“文本/推理/工具”仍是并列条目，没有“回合”结构 | assistant-ui 的 message parts；big-AGI 的工具卡 | 回合分组 + 左侧细轨；工具按 `meta.kind` 分型渲染 |
| 工具卡只有通用输出/参数 | terminal/diff/read/search/web/image 无差异化展示 | big-AGI、assistant-ui tool fallback | 新增 6 种轻量渲染（diff 着色、路径头、搜索命中） |
| 流式时整段 Markdown 每帧重解析 | 长回复/表格/代码有闪烁与掉帧风险 | smooth-markdown / streaming_text_markdown / markstream | spike 选 1，或本地节流 + 块级解析 |
| 会话列表已分组 | 无搜索、无置顶、无最后消息预览 | LibreChat 侧栏、chat-ui | 仅做本地搜索（数据不支持的不做假） |
| 设置页已紧凑 | 线路/设备的层级可再清晰 | LibreChat/chat-ui 设置分组 | 小改，不加功能 |
| 动效只有滚动/展开/光标 | 卡片入场、审批出现略生硬 | flutter_animate（可选） | 只做 2–3 处，尊重 reduce motion |
| 图标仍为 Material | 风格偏“系统默认” | lucide（ISC） | 先做工具/状态图标试点，不全局替换 |

---

## 4. 落地方案（第二轮）

### 4.1 对话：从“条目列表”升级为“回合 + 部件”

参考 assistant-ui 的 parts 思路，但不改桥数据：

- 连续的同角色 `message / tool / context` 归入一个 turn 容器；
- turn 左侧 2px 竖轨（`outline`，运行中 `primary @ 0.4`），部件之间 8dp；
- 助手文本仍是主内容；推理折叠；工具卡在文本下方按时间排列；
- 审批/提问不并入 turn，保持独立强调卡（需要立刻被看到）；
- 滚动锚点、日期分隔、贴底跟随逻辑不变。

收益：长回复里“说了什么 / 做了什么”一眼分开；为后续 plan/todo/subagent 卡留位置。
风险：turn 分组会改变 golden 与滚动高度，需要重新校准贴底阈值。

### 4.2 工具卡分型

按 `item['meta']['kind']`（缺失时按 `name` 猜）：

| kind | 展示 |
|---|---|
| `terminal` | 等宽输出，首行命令加 `$`，失败行 danger |
| `diff` | `+` 行 success @ 0.10 底、`-` 行 danger @ 0.10 底，行号可选 |
| `read` | 顶部路径 12 等宽，正文截断 + “已截断” |
| `search` | 命中行高亮路径:行号，最多 20 条 |
| `web` | 标题 + 域名 + 摘要 2 行 |
| `image` | 占位缩略图（无网络加载时显示尺寸/路径） |

参考 big-AGI 的“状态 + 摘要 + 可展开详情”，不复制其视觉资产。

### 4.3 流式 Markdown

先做 **1 天 spike**，同一份夹具（长表格 + 代码块 + 列表 + 行内代码 + 中文）分别跑：

1. `flutter-smooth-markdown`（MIT）
2. `flutter_streaming_text_markdown`（MIT）
3. `markstream`（MIT）

评分：

| 维度 | 权重 |
|---|---|
| 半截语法不闪烁（表格/代码围栏） | 30% |
| 解析耗时（每 1000 字） | 20% |
| 与现有 `DshMarkdown` 样式/选择/链接回调的兼容 | 20% |
| 包体积与依赖 | 15% |
| 维护活跃度/issue 响应 | 15% |

选不中就走**回退方案**：保留现有渲染器，按 80–100ms 节流 + 只在块边界（空行/围栏闭合）重解析。回退不新增依赖，风险最低。

### 4.4 会话列表

- 本地搜索：标题 + cwd 过滤，空结果给“没有匹配的会话”；
- 分区头吸顶（`SliverPersistentHeader`），运行中分区永远在最上；
- 不做置顶/未读/最后消息预览——桥目前不提供这些字段，不造假数据；
- 长按会话出菜单（复制标题/复制 cwd）——纯客户端能力，不改协议。

### 4.5 动效与反馈

- 只在三处引入动效：turn 入场（80ms 淡入 + 4dp 上移）、审批卡出现（120ms 缩放 0.98→1）、发送成功气泡（120ms 淡入）；
- 用 `flutter_animate` 或 20 行 `TweenAnimationBuilder` 自写；如果只做这三处，**建议自写，不加依赖**；
- `disableAnimations` / 低端机（`MediaQuery` 无法判断，用 `View.of` 的 refreshRate 也不可靠）统一按系统开关处理。

### 4.6 图标

- 保留 Material 作为默认；先只把工具 kind、状态点、线路图标换成 lucide 风格做试点；
- Flutter 端 lucide 官方包不成熟（社区包 44/26 stars），**不建议全局替换**；
- 若试点通过，再评估引入一个 MIT 社区包或直接内嵌 20 个 SVG 路径（无依赖）。

### 4.7 设计令牌

- 借 radix 的 12 级色阶思路，把现有 5 个表面色补成“背景/表面/高表面/凹陷/描边/弱描边”六级，并补 `focus` 环；
- 借 shadcn 的交互态命名：hover/pressed/selected/disabled 四态写进主题；
- 借 catppuccin 的柔和深色做一次对比度审计，但**不换主色**（golden 与品牌一致性优先）。

### 4.8 液态玻璃（Liquid Glass，全表面）

**决策：玻璃范围全做**——顶栏、输入栏、弹层、会话卡、设置行、工具卡、审批/提问卡、用户气泡都上玻璃。但“全做”不等于“每张卡都做一次 backdrop 采样”：按三级材质实现，视觉统一、成本可控。

#### 4.8.1 全做的三个约束

- 近黑背景（`#0F1217`）没有亮度变化可折射，blur 会退化成灰块；必须先铺一层**静态环境光**，玻璃才有内容可显示；
- 每个玻璃层都是一次 backdrop 采样 + 模糊；几十张卡各做一次 = 掉帧。卡片走“磨砂”而不是逐个模糊；
- 正文要求 4.5:1 对比度，半透明底下的文字不可控；密集文本必须走实心档；
- 完整 shader 折射依赖 Impeller / Flutter GPU；当前 Android 16 模拟器因黑屏在 Manifest 里关了 Impeller。`liquid_glass_widgets` 的 `standard` 档在 Skia 上有轻量 shader 回退，glass-lite 完全不依赖 shader。

#### 4.8.2 三级材质

| 级别 | 用在哪 | 实现 | 成本 |
|---|---|---|---|
| **G1 真玻璃** | 顶栏、输入栏、Dialog/BottomSheet、FAB、回到底部、分段控件 | `BackdropFilter` blur 12–20 + tint 0.72–0.82 + 渐变描边 + 顶部高光；内容从下面滚过 | 每屏 ≤3 次采样 |
| **G2 磨砂玻璃** | 会话卡、宿主卡、线路/设备行、工具卡、审批/提问卡、用户气泡、空态面板 | 半透明 tint 0.78–0.84 + 1px 渐变描边 + 顶部高光，**不做逐卡 backdrop**；透出页面环境光 | 纯绘制，无采样 |
| **G3 实心玻璃** | 代码块、diff、终端输出、输入框、密集文本 | tint 0.92–0.96（接近不透明）+ 同样的描边/高光，保证对比度 | 纯绘制 |

页面统一加 `DshBackdrop`：近黑底 + 顶部 `primary @ 0.05`、底部 `success @ 0.03` 的径向渐变 + 两块静态模糊色斑（只渲染一次）。这是 G1/G2 能“看起来像玻璃”的前提。

#### 4.8.3 应用清单（全表面）

| 位置 | 级别 | 说明 |
|---|---|---|
| 会话页页头 | G1 | 吸顶，列表从下面滚过；透明状态栏 |
| 对话页顶栏 | G1 | `extendBodyBehindAppBar: true` |
| 输入栏（Composer） | G1 | 发送/停止按钮保持实心，避免按钮也半透明 |
| “回到底部”胶囊 | G1 | 小面积，blur 8 |
| Dialog / BottomSheet | G1 | tint 0.82，正文放内层 G3 面板 |
| 会话卡 | G2 | 运行中仍用 success 描边；标题/路径文字保持实色 |
| 宿主卡、线路行、设备行 | G2 | 行与行之间不再套实心 Card |
| 工具卡、上下文卡 | G2 | 展开后的输出换 G3 |
| 审批/提问卡 | G2 | 顶部 2dp 状态条保留；选项行选中态用 primary 染色 |
| 用户气泡 | G2 | `primary @ 0.16` tint，描边保持 0.3 |
| 助手消息 | 无容器 | 直接铺在背景上，不加玻璃（加卡片会打断阅读） |
| 代码块 / diff / 终端 | G3 | 必须实心，对比度优先 |
| 配对页主视觉、字段、按钮 | G2 / G3 | 主视觉 G2，输入框 G3 |
| 设置页分组 | G2 | 每个分组一个容器，内部行共享一次材质 |

#### 4.8.4 深色适配

- 环境光只做静态，不做动画；色斑用 `ImageFilter.blur` 预渲染一次，不参与滚动重绘；
- 文字一律放在 tint 之上；G2 tint 不低于 0.78，G3 不低于 0.92；
- 只做顶部 1px 高光，不做彩虹色散/强折射（低端机成本高，且容易显得廉价）；
- 禁止玻璃嵌套：G2 卡里不再放 G1 按钮；弹层内部的列表用 G3；
- 玻璃不改变圆角体系：仍用 16 / 12 / 8 / 99。

#### 4.8.5 实现路线

**A. 零依赖 glass-lite（先做，默认）**

- 自写 `DshGlass` 组件：`level`（G1/G2/G3）+ `radius` + `debugDisable`；
- G1 用 `BackdropFilter`；G2/G3 用 `DecoratedBox` + `CustomPainter` 画渐变描边和高光；
- `DshBackdrop` 负责环境光，每屏一个；
- Skia / Impeller 都能跑，不需要新依赖；golden 时 `debugDisable = true` 走实心，保证稳定。

**B. 包 spike（1 天，只验证不合并）**

| 包 | 许可证 | 能力 | 结论 |
|---|---|---|---|
| [`liquid_glass_widgets`](https://pub.dev/packages/liquid_glass_widgets) | MIT | 946★，v1.28，Flutter ≥3.41；60+ 组件，真实 fragment shader；`premium`（Impeller）/`standard`（Skia 轻量 shader）/`minimal`（shader-free）/`solid` 四档；自带 Reduce Motion、Increase Contrast、TalkBack 语义 | **可试点**：验证 G1 组件与 `GlassBackdropGroup.hoisted` 的分组采样，不整体换 Cupertino 风格 |
| [`liquid_glass_easy`](https://pub.dev/packages/liquid_glass_easy) | MIT | 161★，v5.2；`LiquidGlassLens` + 触摸形变 + `LiquidGlassBlender`（2–8 个透镜合并为一次采样），有性能指南 | **备选**：需要按压膨胀/拖拽形变时才考虑 |
| [`liquid_glass_renderer`](https://pub.dev/packages/liquid_glass_renderer) | Apache-2.0 | 466★，`1.0.0-dev.3`；折射/bevel/rim glint 最接近原生，依赖 Flutter GPU preview + Impeller | **暂不采用**：实验 API，升级风险高 |

评估维度：视觉贴合度、raster 耗时（中端机目标 < 4ms）、包体、与现有 Material 组件混用的成本、golden 稳定性。

#### 4.8.6 性能与测试

- 每屏 G1 ≤3 层；G2 不做 backdrop；G3 不参与模糊；
- 目标：中端机滚动 60fps，raster < 4ms；连续两秒低于 50fps 时提示或自动降级为“仅悬浮层”；
- golden：`DshGlass.debugDisable = true` 时 G1/G2 变实心，只测布局与颜色；玻璃效果用真机截图单独验收；
- 深色 + 200% 字体 + 玻璃：正文对比度按最坏背景复算，不低于 4.5:1；长列表滚动时抽查帧时间。

#### 4.8.7 设置与无障碍

- 设置 → 外观 → “液态玻璃强度”：**全玻璃（默认）/ 仅悬浮层 / 关闭**；
- 关闭后全部走 G3 实心，布局不跳动；
- 高对比模式（`MediaQuery.highContrastOf`）自动降级为“关闭”；
- 减弱动态效果只影响形变动画，不自动关闭透明度。

> 命名注意：“Liquid Glass” 是 Apple 的设计语言名称。实现玻璃材质没问题，但不要使用 Apple 的图标/素材，也不要把产品命名为 “Liquid Glass”。

---

## 5. 依赖与许可证预算

| 依赖 | 版本策略 | 许可证 | 体积/风险 | 结论 |
|---|---|---|---|---|
| 流式 Markdown（三选一） | — | MIT | 预计 < 300KB 源码 | 已决定不引：`lib/streaming_markdown.dart` 零依赖回退 |
| `flutter_animate` | 可选 | BSD-3 | 小，但 2024 后无提交 | 只在自写成本高时引入 |
| `liquid_glass_widgets` | 仅 spike | MIT | 60+ 组件，shader + `solid` 回退 | 只取容器/顶栏/弹层，不整体换风格 |
| `liquid_glass_renderer` | 不引 | Apache-2.0 | `1.0.0-dev.3`，依赖 Flutter GPU/Impeller | 观察，不进主线 |
| lucide 图标包 | 暂不 | ISC/MIT | 社区包维护弱 | 先内嵌 SVG |
| `skeletonizer` | 不引 | MIT | 与静态骨架决策冲突 | 不用 |

许可证红线（已核对原文）：

- **AGPL-3.0（kelivo）**：复制代码 → 整个客户端必须按 AGPL-3.0 分发，并向接收者提供完整源码；不能继续以 MIT 发布。
- **LobeHub Community License（lobehub）**：Apache 2.0 + 附加条件；开发并分发**衍生作品需要商业许可**，不能直接抄。
- **Open WebUI License（open-webui）**：BSD 式条款 + 品牌条款；不得移除/替换 “Open WebUI” 品牌（50 用户以上部署），对我们不适用。
- 以上三者只做视觉与交互参考，代码重写、素材不用。
- MIT / BSD-3 / Apache-2.0 / ISC 可直接依赖或改写；Apache-2.0 需保留 NOTICE 与专利条款，MIT/BSD/ISC 需保留版权声明。

**已决定（2026-12-13）**：客户端 `android/` 与 `flutter_ui/` 转为 **AGPL-3.0-only**（各目录已放 `LICENSE`，根目录有 `LICENSING.md` 与 `THIRD_PARTY_NOTICES.md`）。因此 `kelivo` 的代码可以在客户端内复用，但客户端整体必须保持 AGPL 并履行源码义务；`host-plugin/`、`gateway/` 不在此范围。

~~发布前阻断项：移除专有 `com.google.mlkit:barcode-scanning`~~ 已完成：扫码改为 CameraX + ZXing core（Apache-2.0），ML Kit 依赖与模型已从 APK 移除。剩余发布项是在“关于”页提供源码地址并随 APK 附 `LICENSE`/第三方声明。

引入任何包都在 `NOTICE`/README 记录来源与许可证；升级时复核。

---

## 6. 分阶段计划

| 阶段 | 内容 | 产出 | 估时 |
|---|---|---|---|
| P0 决策 | 确认依赖预算、turn 分组、图标与玻璃范围 | 一页决策记录 | 0.5 天 |
| P1 流式 spike | ✅ 走零依赖节流回退：90ms 合并更新；未闭合围栏保留 Markdown 前缀 + 等宽半截代码；围栏闭合/流结束整段解析；未新增三个候选包 | `lib/streaming_markdown.dart` + 4 个流式测试 | 0.5 天 |
| P2 对话结构 | ✅ turn 分组 + 左侧轨；工具分型 6 种已落地；审批卡动效留 P4 | 回合 golden / 6 个工具测试 | 2–3 天 |
| P2.5 液态玻璃 | ✅ 已落地：`DshGlass` 三级材质 + `DshBackdrop` 环境光 + 设置三档；全表面替换；未引 `liquid_glass_widgets`（零新依赖） | `lib/glass.dart` + 玻璃测试 + 模拟器截图 | 2–3 天 |
| P3 列表/设置 | ✅ 本地搜索（标题 + cwd 即时过滤，宿主消息搜索保留）；`SliverPersistentHeader` 分区吸顶；设置层级未动 | sessions golden 重生成 + 2 个新增搜索/吸顶测试 | 1 天 |
| P4 收尾 | ✅ 入场动效（turn/审批/提问/发送，reduced-motion 跳过）、令牌四态、Flutter 唯一 launcher/深链/通知；⬜ lucide 图标试点待定；真机玻璃性能验收随发布 | `widgets.dart` + `test/motion_test.dart` + manifest | 1 天 |

总计约 **1–1.5 周**（1 人），不改桥、不改协议。

---

## 7. 验收标准

- `flutter analyze` 0 issue；`flutter test` 全绿（现有 33 + 新增）；
- 390×844 golden 全部有意更新并人工过目；390dp @ 200% 无溢出；
- 长回复（>5000 字、含表格/代码）滚动无明显掉帧，流式无整段闪烁；
- 新增依赖 ≤2，APK 增量 < 1MB；
- 液态玻璃：同屏 ≤3 层、列表项无玻璃；中端机滚动 60fps、raster < 4ms；关闭开关后完全走 `solid` 且无布局跳动；文字对比度 ≥4.5:1；
- golden 在 `DshGlass.debugDisable = true` 下稳定；玻璃效果以真机截图验收；
- 许可证审计表齐全，无 AGPL/NOASSERTION 代码进入仓库；
- 真机（模拟器 + 一台低端机）走完：列表 → 对话 → 工具展开 → 审批 → 重连 → 开关玻璃。

---

## 8. 需要拍板的三件事

1. ~~**依赖预算**：允许新增 1 个流式 Markdown 包，还是坚持零依赖、用节流回退？~~ **已拍板（2026-12-13）：零依赖节流回退，未引入候选包。**
2. **turn 分组**：这是本轮最大的视觉变化，做还是保持现在的“条目列表”？（建议：做，长回复可读性提升明显）
3. **图标与默认前端**：lucide 是否试点？（建议先试点少量工具/状态图标）默认前端已拍板：Flutter 唯一前端，原生 Compose 不再可达。
4. **液态玻璃范围**：已定 **全做**——G1 悬浮层（真玻璃）+ G2 卡片/行（磨砂）+ G3 密集文本（实心）；默认强度“全玻璃”，保留“仅悬浮层/关闭”两档回退。

---

## 9. 参考链接

- Flutter 聊天 UI：<https://github.com/flyerhq/flutter_chat_ui>
- Flutter LLM 客户端（AGPL，仅参考）：<https://github.com/Chevey339/kelivo>
- AI 聊天 primitives（parts 模型）：<https://github.com/assistant-ui/assistant-ui>
- 工具/插件卡参考：<https://github.com/enricoros/big-AGI>
- 会话与设置信息架构：<https://github.com/LibreChat-AI/LibreChat>、<https://github.com/huggingface/chat-ui>
- 流式 Markdown：<https://github.com/JackCaow/flutter-smooth-markdown>、<https://github.com/hooshyar/flutter_streaming_text_markdown>、<https://github.com/Chevey339/markstream>
- 设计与色阶：<https://github.com/shadcn-ui/ui>、<https://github.com/radix-ui/colors>、<https://github.com/catppuccin/catppuccin>
- 液态玻璃：<https://pub.dev/packages/liquid_glass_widgets>、<https://github.com/sdegenaar/liquid_glass_widgets>、<https://pub.dev/packages/liquid_glass_renderer>、<https://github.com/whynotmake-it/flutter_liquid_glass>
- 图标：<https://github.com/lucide-icons/lucide>
- 动效：<https://github.com/gskinner/flutter_animate>
