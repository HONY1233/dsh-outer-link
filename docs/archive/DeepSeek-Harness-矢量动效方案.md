# DeepSeek Harness 手机端矢量动效方案（GitHub 开源项目调研 + 落地）

> **状态（2026-12-15）**：**Tier 0 + Tier 1 已实现（0.3.0）**。`flutter_ui/lib/vector_motion.dart` 提供零依赖矢量基元（勾选绘制、进度弧、重连/修复 trim-path 扫线）；引入纯 Dart 依赖 `morphnext 0.8.0`（MIT，contour 引擎）用于图标形变，并在 reduced-motion 下回退普通 `Icon`。未引入 Lottie/Rive/原生 `.so`；Tier 2 评估保留。
> **目标**：在现有“安静深色仪表盘 + 克制玻璃”的视觉上，补一套**矢量动效**：状态反馈、图标变形、加载/绘制、连接与运行态、少量品牌点缀。
> **代码**：`/path/to/dsh-mobile/flutter_ui`、`/path/to/dsh-mobile/android`
> **关联**：[`DeepSeek-Harness-手机端美化开发文档.md`](../dev/DeepSeek-Harness-手机端美化开发文档.md)（令牌/玻璃/组件）、[`DeepSeek-Harness-手机端美化参考项目与落地方案.md`](DeepSeek-Harness-手机端美化参考项目与落地方案.md)（项目数据）、[`DeepSeek-Harness-插件悬浮窗方案.md`](DeepSeek-Harness-插件悬浮窗方案.md)（浮窗动效落点）
> **许可证**：客户端 AGPL-3.0-only；本文列出的候选均按许可证单独评估，不默认引入。

---

## 0. 一页结论

- **现状**：`flutter_ui` 的动效只有 `DshMotion` 五个时长、`DshEnterMotion`（opacity/transform）和像素鲸鱼 137 帧 webp 图集；没有矢量动效运行时，也没有矢量资产。
- **推荐路线（分层，不押注单一运行时）**：
  1. **Tier 0（零依赖，MVP 主力）**：用 `CustomPainter` + `PathMetric` + `AnimationController` 写一小组矢量基元（状态点、环形进度、勾选绘制、涟漪、声波/喷水点）。体积为零、许可证零风险、Skia/Impeller 都能跑、golden 稳定。
  2. **Tier 1（推荐唯一新依赖）**：`KickNext/morphnext`（MIT，纯 Flutter）做 **Material 图标矢量形变**：`≡ ↔ ×`、`⋯ ↔ ←`、`▶ ↔ ⏸`、`＋ ↔ ×`、`⌄ ↔ ⌃`。只依赖 Flutter，无资产文件，和现有 145 处 `Icons.*` 保持同一图标家族。
  3. **Tier 2（可选，复杂序列才上）**：`xvrh/lottie-flutter`（MIT，纯 Dart，160/160 分）做 1–2 个复杂矢量序列；**只用自制或有明确许可的 Lottie JSON**，不把 LottieFiles 社区动画默认当 MIT 用。
  4. **Tier 3（暂不采用）**：`rive`（运行时 MIT，但 `rive_native` 要 NDK/预编译 `.so`、Gradle 构建期下载；README 写明免费导出会带 Rive 启动画面，付费才去掉）、`vector_animations`（BSD-3，纯 Dart 多格式，但 v0.1.0 发布仅 3 天、0 star/0 下载）、`animated_vector`（MIT，代码定义矢量动画，社区小，先做 spike）。
- **明确不采用**：`svg_animate`（许可证未声明）、`drawing_animation`（Dart 2 时代，SDK `<3.0.0`）、`lordicon`（专有资产）、`full_svg_flutter`（内嵌 QuickJS）、Android 原生 Lottie/AVD 进 Flutter（要 PlatformView）、`flutter_spinkit`（通用加载器与现有视觉不搭）。
- **品牌层不改**：像素鲸鱼图集仅 185KB，是桌面端同源标识，保留；矢量动效做“信号层/状态层”，不替换鲸鱼。
- **工作量**：Tier 0 + Tier 1 约 3–5 人日（含测试/golden）；Tier 2 另 1–2 人日；调研性 spike 1–2 人日。
- **硬门槛**：现有 152 个测试 + 新增动效测试/golden 通过；390×844、200% 字体、320dp、减少动效、Skia（当前 APK 关闭 Impeller）全部验收。

---

## 1. 现状与约束

| 现状 | 位置/数据 | 对矢量动效的影响 |
|---|---|---|
| 动效令牌只有 5 个时长：`turn 80ms`、`fast 120ms`、`base 180ms`、`scroll 160ms`、`caret 900ms` | `flutter_ui/lib/theme.dart` `DshMotion` | 需要补 `draw/morph/loop` 和统一缓动，避免组件里写裸值 |
| 入场动效用 `TweenAnimationBuilder`，只动 opacity/transform，`disableAnimations` 直接跳过 | `flutter_ui/lib/widgets.dart` `DshEnterMotion` | 新的矢量动效也要遵守同样规则 |
| 像素鲸鱼是 137 帧 `pixel_whale_atlas.webp`（185KB），由 `CustomPainter` 画点阵 | `flutter_ui/lib/pixel_whale.dart`、`assets/branding/` | 体积小、与桌面同源；不要为了“矢量”强行重做 |
| 图标全部是 `Icons.*`（145 处），加载指示器有 27 处 `CircularProgressIndicator` | `flutter_ui/lib` | 图标形变优先保持 Material 家族；加载器可逐步替换为品牌化矢量指示器 |
| 当前 APK 在 Manifest 里关闭了 Impeller（`EnableImpeller=false`） | `AndroidManifest.xml` | 所有动效必须在 **Skia** 下验证；依赖 Impeller 的着色器方案要降级 |
| 现有测试 148 个、11 张 golden，390dp/200%/320dp 是硬门槛 | `flutter_ui/test` | 动效必须可确定性截图、无布局位移、可关闭 |
| 依赖极少：`material_ui`、`cupertino_icons`、`markdown` | `flutter_ui/pubspec.yaml` | 新依赖要严格论证；纯 Dart、零原生库优先 |
| 客户端 AGPL-3.0-only；交付物不得带个人信息 | `LICENSING.md` | 只选 MIT/BSD/Apache/ISC 等兼容许可；资产单独审许可 |

**设计约束**：

- 动效服务状态，不做装饰性循环；只在“连接中/运行中/执行中”循环，结束即停。
- 一屏同时运行的矢量动效 ≤ 2–3 个；不在列表行里挂独立 `AnimationController`。
- 任何动效不改变布局尺寸；不把动效作为唯一状态提示（颜色/文字/语义标签仍保留）。
- 玻璃 G1 做 `BackdropFilter` 时，不在其上叠持续动画；动效层用普通 `Container`/`RepaintBoundary`。
- 像素鲸鱼保持不变；矢量动效是“信号/状态层”，不是第二套插画风格。

---

## 2. 动效设计语言

### 2.1 一句话

**信号，不是烟花。** 冰蓝细线、低透明度填充、短促收束；看起来像仪表盘上的指示灯和走线，不像活动页的贴纸。

### 2.2 令牌扩展（建议）

```dart
abstract final class DshEasing {
  static const standard = Cubic(0.2, 0.0, 0.0, 1.0); // 进入/状态
  static const exit = Cubic(0.4, 0.0, 1.0, 1.0);     // 退出
  static const draw = Cubic(0.65, 0.0, 0.35, 1.0);   // 路径绘制
}

abstract final class DshMotion {
  // 现有
  static const turn = Duration(milliseconds: 80);
  static const fast = Duration(milliseconds: 120);
  static const base = Duration(milliseconds: 180);
  static const scroll = Duration(milliseconds: 160);
  static const caret = Duration(milliseconds: 900);
  // 新增（建议）
  static const draw = Duration(milliseconds: 280);   // 勾/叉/路径描边
  static const morph = Duration(milliseconds: 220);  // 图标形变
  static const ripple = Duration(milliseconds: 360); // 一次性扩散
  static const loop = Duration(milliseconds: 1200);  // 运行/连接循环
}
```

### 2.3 运动语法

| 动效 | 用途 | 时长 | 循环 | 说明 |
|---|---|---|---|---|
| 路径描边（trim path） | 勾选、叉、连接线、进度弧 | 280ms | 否 | `PathMetric` 从 0 到长度；结束后保持终态 |
| 图标形变（morph） | 菜单↔关闭、展开↔收起、发送、播放↔暂停 | 220ms | 否 | 可被新目标打断；弹簧或标准曲线 |
| 呼吸/轨道 | 运行中、连接中状态点 | 1200ms | 是 | 只在运行/连接时；停止后回到静态点 |
| 涟漪 | 配对成功、审批通过、任务完成 | 360ms | 否 | 1–2 圈，透明度衰减，不扩散到全屏 |
| 进度弧 | 加载、重连、任务进度 | 900–1200ms | 是 | 细弧线旋转，替代部分 `CircularProgressIndicator` |
| 位移/缩放 | 抽屉、浮窗、列表入场 | 120–180ms | 否 | 沿用 `DshEnterMotion`，只动 opacity/transform |

### 2.4 减少动效与无障碍

- 系统 `MediaQuery.disableAnimations` 为真时：所有循环停、一次性动效直接到终态、只保留颜色/文本变化。
- 每个状态矢量都有 `Semantics` 标签（如“正在连接”“已完成”）；不靠动画传达状态。
- 闪烁频率 < 3Hz；不使用连续缩放/抖动；高对比度模式下线条自动加粗到 2px、去掉低透明度光晕。
- 未来如需 App 内“动效强度”设置（标准/减弱/关闭），复用 `UiPrefs` 持久化方式，放设置→外观；MVP 先跟随系统。

---

## 3. GitHub 开源项目调研（快照 2026-12-15）

### 3.1 矢量动画运行时 / 格式

| 项目 | 数据 | 许可证 | Flutter 集成 | 关键事实 | 结论 |
|---|---|---|---|---|---|
| [`xvrh/lottie-flutter`](https://github.com/xvrh/lottie-flutter)（pub `lottie`） | 1,302 star；pub 3.8.2（2026-11-02）；160/160 分；4,589 like；30 天 2,360,792 下载 | MIT | **纯 Dart**，无原生库；依赖 `archive/flutter/http/path/vector_math`；Flutter ≥3.47 | 从 `lottie-android` 移植；支持 asset/network/zip、自定义 `AnimationController`；Canvas 渲染 | **Tier 2 可选**：复杂序列；注意非 Flutter 传递依赖和资产许可 |
| [`rive-app/rive-flutter`](https://github.com/rive-app/rive-flutter)（pub `rive`） | 1,544 star；pub 0.14.11（2026-08-03）；140/160 分；1,953 like；30 天 526,554 下载 | MIT（运行时） | 依赖 `rive_native` 0.1.11；Android Gradle 执行 `dart run rive_native:setup -p android` 准备 `.so`；NDK/CMake | 运行时开源，**编辑器/导出条款另算**；README 明确：免费导出会播放 Rive 启动画面，付费计划才去掉；`rive_native` 包源 13.6MB | **暂缓**：交互状态机强，但原生构建/体积/导出条款不适合 MVP |
| [`rive-app/rive-runtime`](https://github.com/rive-app/rive-runtime) | 1,280 star；MIT | MIT | 被 `rive_native` 使用 | C++ 运行时/渲染器 | 不直接引入 |
| [`LottieFiles/dotlottie-flutter`](https://github.com/LottieFiles/dotlottie-flutter)（pub `dotlottie_flutter`） | 35 star；pub 0.3.0（2026-11-17）；MIT | MIT | 原生插件：Android 用 `dotlottie-android`，FFI/平台通道 | 官方 LottieFiles；支持 `.lottie`/状态机/主题；带原生实现 | 观察：官方但新、原生；当前纯 Dart `lottie` 更简单 |
| [`zanderso/vector_animations`](https://github.com/zanderso/vector_animations) | 0 star；pub 0.1.0（2026-12-12）；160/160 分；0 like；30 天 0 下载 | BSD-3 | **纯 Dart**，Canvas/Impeller；AOT 编译器作为 dev_dependency 资产转换；无原生库 | 一个运行时覆盖 Animated SVG/Lottie/dotLottie/SVGA/Rive；声称可替换多套解析器；限制：Rive Luau/音频、Lottie 表达式/3D、SVG 滤镜等不全支持 | **关注 + spike**：架构最理想，但 v0.1.0 仅 3 天、无社区验证，不能直接押生产 |
| [`HrX03/animated_vector`](https://github.com/HrX03/animated_vector)（pub `animated_vector`） | 28 star；pub 0.2.3（2026-09-24）；140/160 分；26 like；30 天 24,391 下载 | MIT | 纯 Dart；`collection/image/path_parsing`；配 `animated_vector_gen` 0.3.1 | 用 Dart 声明式定义矢量动画，灵感来自 Android AVD；支持从 Shape Shifter `.shapeshifter` 代码生成 | **Tier 2 候选**：自制品牌/图标动效可评估；社区小，先 spike |
| [`alexjlockwood/ShapeShifter`](https://github.com/alexjlockwood/ShapeShifter) | 4,079 star；Apache-2.0 | Apache-2.0 | Web 编辑器（shapeshifter.design），导出 AVD/SVG/`.shapeshifter` | 不是运行时；可与 `animated_vector_gen` 组成**全开源制作链** | 制作工具：自制图标/路径形变时可用 |
| [`openvectro/vectro`](https://github.com/openvectro/vectro) | 1 star；MIT | MIT | 早期 Rust/TS 编辑器，导出 `.riv` | 非 Rive 官方；声称兼容 Rive 运行时；项目极早期 | 仅观察，不用于生产 |
| [`Treamz/svg_animate`](https://github.com/Treamz/svg_animate)（pub `svg_animate`） | 40 star；pub 0.8.1（2026-12-13） | **NOASSERTION（未声明）** | 依赖 `flutter_svg/vector_graphics` | 播放 SVG 里的 SMIL/CSS keyframes；功能对题 | **拒绝**：许可证不明，不能进 AGPL 分发 |
| [`flutter/packages`](https://github.com/flutter/packages)（`flutter_svg` / `vector_graphics`） | 5,356 star；BSD-3 | BSD-3 | 官方 Flutter 团队；纯 Dart | 只画静态 SVG；本身不做时间轴动画 | 可选：静态矢量资产；本方案优先代码绘制 |
| [`haucky/drawing_animation`](https://github.com/haucky/drawing_animation) | 515 star；BSD-2 | BSD-2 | pub 1.0.1（2022）；`sdk >=2.12.0 <3.0.0` | SVG 路径逐渐绘制；已不兼容 Dart 3 | **拒绝**（可借鉴 `PathMetric` 思路） |
| [`airbnb/lottie-android`](https://github.com/airbnb/lottie-android) | 35,803 star；Apache-2.0 | Apache-2.0 | Android 原生 View/Drawable | Flutter 中需 PlatformView，混合栈成本高 | 只作规范/性能参考 |
| [`svga/SVGAPlayer-Android`](https://github.com/svga/SVGAPlayer-Android) | 3,259 star；Apache-2.0；2023 后停更 | Apache-2.0 | Flutter 移植 `SVGAPlayer-Flutter` 无许可证声明、2023 停更 | 动画格式偏直播礼物场景 | **拒绝** |

### 3.2 图标 / 微交互动效

| 项目 | 数据 | 许可证 | 关键事实 | 结论 |
|---|---|---|---|---|
| [`KickNext/morphnext`](https://github.com/KickNext/morphnext)（pub `morphnext`） | 187 star；pub 0.8.0（2026-12-04）；160/160 分；76 like；30 天 6,238 下载 | MIT | 纯 Flutter、仅依赖 `flutter`；把 Material `IconData` 字形转成轮廓做弹簧形变；`contour` 精确、`fluid` 实验性片段着色器；可打断、无逐对资产；限制：单色、只支持字体图标、任意图标对可能变形怪异；缺字体会回退普通 `Icon` | **Tier 1 推荐**：和现有 `Icons.*` 完全对齐；需验证 Skia 下 `fluid` 着色器（可先用 `contour`）和 release 图标树摇 |
| [`khlebobul/not_static_icons`](https://github.com/khlebobul/not_static_icons)（pub `not_static_icons`） | 24 star；pub 0.55.0（2026-12-14）；160/160 分；54 like；30 天 1,202 下载 | MIT（包）；Lucide 图标 ISC | 900+ 预制动效 Lucide 图标，纯 Flutter，无 Rive/Lottie；包源约 1MB、1000+ 文件；基于 Lucide | **参考/可少量 vendor**：若改用 Lucide 线性图标家族可考虑；当前 Material 风格下不整包引入（图标家族会混、编译面大）；复制需保留 MIT + ISC 声明 |
| [`nikkieke/rive_animated_icons`](https://github.com/nikkieke/rive_animated_icons) | 70 star；MIT；依赖 `rive` | MIT（包） | Rive 图标包；仍需 `rive` 原生运行时 | 不采用（继承 Rive 的原生/资产问题） |
| [`armanicdev/iconic_morph`](https://github.com/armanicdev/iconic_morph) | 3 star；pub 1.10.0；MIT | MIT | 零依赖 SVG 路径形变/3D 常量；很新 | 观察 |
| [`gskinner/flutter_animate`](https://github.com/gskinner/flutter_animate) | 1,123 star；BSD-3；pub 4.5.2 | BSD-3 | 动画编排 DSL，不是矢量运行时；会再带 `flutter_shaders` | 跳过：现有 `DshEnterMotion` + 新基元够用 |
| [`jogboms/flutter_spinkit`](https://github.com/jogboms/flutter_spinkit) | 3,145 star；MIT；pub 5.2.2 | MIT | 通用加载动画集合 | 跳过：视觉风格不匹配；自写矢量弧更统一 |
| [`lordicondev/lordicon-flutter`](https://github.com/lordicondev/lordicon-flutter) | 6 star；NOASSERTION；2024 后停更 | 专有资产 | 依赖 Lottie，图标资产非开源 | **拒绝** |

### 3.3 关键结论

1. **Lottie 是唯一“成熟 + 纯 Dart + 许可证清晰”的通用格式运行时**；代价是 4 个非 Flutter 传递依赖（以及它们的传递依赖），且资产许可与运行时分离。
2. **Rive 的运行时开源不等于制作链开源**：免费导出带启动画面（README 原文），加上原生 `.so`/NDK/构建期下载，不适合作为当前 MVP 的默认选项。
3. **图标层最划算的是 `morphnext`**：一个只依赖 Flutter 的 MIT 包，直接复用现有 Material 图标轮廓，没有逐图标资产；风险是项目较新（0.8.0）和可选着色器，需 spike 验证。
4. **`vector_animations` 值得盯着**：纯 Dart、AOT 编译、一个运行时吃五种格式，方向和我们的“少依赖、无原生库、Skia 可用”高度一致；但发布仅 3 天、0 下载，先做 spike，不进主分支。
5. **`animated_vector` + Shape Shifter 是唯一全开源制作链**（MIT + Apache-2.0）：适合自制品牌/功能动效，不需要 After Effects；但社区小，API 可能变，先做小试点。
6. **许可证雷区**：`svg_animate` 未声明许可证；`lordicon` 是专有资产；LottieFiles 社区动画有各自许可，不能默认当公开素材。

---

## 4. 推荐方案：三层矢量动效

### 4.1 Tier 0：零依赖矢量基元（MVP 主力）

新增 `flutter_ui/lib/motion/`：

| 文件 | 内容 |
|---|---|
| `motion_tokens.dart` | `DshEasing`、`DshMotion` 新增常量 |
| `vector_primitives.dart` | `DshCheckDraw`、`DshCrossDraw`、`DshTrimArc`、`DshOrbitDot`、`DshRipple`、`DshBreathRing` |
| `status_motion.dart` | 状态点/运行点/连接中/重连条的组合组件 |
| `morph_icon.dart` | `morphnext` 包装、语义标签、降级策略 |

**实现要点**：

- 用 `CustomPainter` + `PathMetric` 做描边：`extractPath(0, length * progress)`；`shouldRepaint` 只比较 `progress`/颜色/尺寸。
- 用 `AnimationController` + `AnimatedBuilder`，`child` 复用；外层 `RepaintBoundary`；`TickerMode` 自动停；`dispose` 释放。
- 循环只在 active 状态启动；状态变为 settled 后 `controller.stop()` 并跳到终态；`didUpdateWidget` 里重置。
- 所有尺寸用 `IconTheme`/显式 size，路径按 `size` 归一化，任意 DPR 清晰。
- 颜色只用 `DshColors.primary/textMuted/success/warning/danger`；光晕用低透明径向渐变，避免 `MaskFilter.blur` 大范围糊。
- 高对比度/减少动效：直接 `progress = 1`，不建 ticker。

**代码骨架**：

```dart
class DshTrimArc extends StatefulWidget {
  const DshTrimArc({
    super.key,
    this.size = 16,
    this.strokeWidth = 1.8,
    this.color = DshColors.primary,
    this.active = true,
    this.semanticsLabel,
  });

  final double size;
  final double strokeWidth;
  final Color color;
  final bool active;
  final String? semanticsLabel;
}

/// Painter: 画 270° 弧，用 sweep 随 progress 旋转；active 才 tick。
class _TrimArcPainter extends CustomPainter {
  _TrimArcPainter({required this.progress, required this.color, required this.strokeWidth});

  final double progress;
  final Color color;
  final double strokeWidth;

  @override
  void paint(Canvas canvas, Size size) {
    final rect = Offset.zero & size;
    final paint = Paint()
      ..style = PaintingStyle.stroke
      ..strokeWidth = strokeWidth
      ..strokeCap = StrokeCap.round
      ..color = color;
    final start = -math.pi / 2 + progress * math.pi * 2;
    canvas.drawArc(rect.deflate(strokeWidth / 2), start, math.pi * 1.45, false, paint);
  }

  @override
  bool shouldRepaint(_TrimArcPainter old) =>
      old.progress != progress || old.color != color || old.strokeWidth != strokeWidth;
}
```

### 4.2 Tier 1：`morphnext` 图标形变（唯一推荐新依赖）

- `pubspec.yaml` 增加 `morphnext: ^0.8.0`（MIT，纯 Flutter，无传递依赖）。
- 包装一个 `DshMorphIcon`：

```dart
class DshMorphIcon extends StatelessWidget {
  const DshMorphIcon({
    super.key,
    required this.icon,
    this.size = 20,
    this.color,
    required this.semanticLabel,
    this.engine = MorphEngine.contour,
  });

  final IconData icon;
  final double size;
  final Color? color;
  final String semanticLabel;
  final MorphEngine engine;

  @override
  Widget build(BuildContext context) {
    return Semantics(
      label: semanticLabel,
      child: AnimatedMorphIcon(
        icon: icon,
        size: size,
        color: color,
        engine: engine,
        semanticLabel: semanticLabel,
      ),
    );
  }
}
```

**使用点（首批 6–8 个）**：

| 位置 | 形变 | 触发 |
|---|---|---|
| 会话页 AppBar 左抽屉按钮 | `Icons.menu` ↔ `Icons.close` | 抽屉开合（若按钮状态跟随） |
| 右抽屉/设置展开项 | `Icons.expand_more` ↔ `Icons.expand_less` | 展开/收起 |
| 输入区播放/停止 | `Icons.stop` ↔ `Icons.play_arrow` | 运行/空闲 |
| 发送按钮 | `Icons.arrow_upward` ↔ `Icons.check` / 进度 | 发送成功短暂反馈（可选） |
| 附件 `+` | `Icons.add` ↔ `Icons.close` | 菜单开合 |
| 浮窗头部 | `Icons.minimize` ↔ `Icons.open_in_full` | 最小化/恢复 |
| 任务卡状态 | `Icons.sync` ↔ `Icons.check_circle_outline` | 运行→完成 |
| 连接状态 | `Icons.wifi` ↔ `Icons.wifi_off` | 在线/断线（可选） |

**必须验证**：

1. 在 `EnableImpeller=false`（Skia）下，`MorphEngine.contour` 与 `FluidMorphEngine.soft` 的实际效果/帧率；不行就只用 `contour`。
2. release 构建开启 Material 图标树摇后，两端图标字形是否都保留（`morphnext` 读字体轮廓）；若缺字形，用 `onFallback` 检测并回退普通 `Icon`。
3. `material_ui` 的 `Icons.*` 与 `morphnext` 的 `IconData` 兼容（`IconTheme`/`Directionality`/`MediaQuery.disableAnimations` 行为）。
4. 中断测试：快速连点/状态跳变时动画从当前帧接管，不回弹到起点。

### 4.3 Tier 2：`lottie`（可选）或 `animated_vector`（spike 二选一）

只在出现“CustomPainter 写起来不划算”的复杂序列时引入，且**只选一个**：

| 方案 | 适合 | 制作链 | 成本 | 风险 |
|---|---|---|---|---|
| `lottie`（MIT，纯 Dart） | 多图层、遮罩、缓动复杂的 2–4 秒序列 | After Effects + Bodymovin（专有编辑器）；LottieFiles Creator；或手写/脚本生成 JSON | 1 个直接依赖 + 4 个非 Flutter 传递依赖（及其传递依赖）；JSON 资产 | 资产许可必须逐文件记录；复杂 JSON 解析/渲染开销；无交互状态机 |
| `animated_vector`（MIT，纯 Dart） | 图标/线条/路径形变、trim path、纯代码定义 | Shape Shifter（Apache-2.0，浏览器）导出 `.shapeshifter` → `animated_vector_gen` 生成 Dart | 1 个直接依赖；生成代码进仓库 | 社区小（28 star）；API/生成器稳定性；文档少 |

**规则**（若采用 Lottie）：

- JSON 单文件 ≤ 80KB，总资产 ≤ 200KB；`Lottie.asset` 懒加载，只在目标页面可见时播放。
- 只在 `splash`/空态/配对成功最多 1–2 处使用；不在列表行、工具卡每行、气泡里使用。
- 资产来源二选一：自制（记录作者/日期）或明确许可允许再分发/修改的素材；写进 `THIRD_PARTY_NOTICES.md`。
- 禁止 `Lottie.network`（运行时下载）；只用本地 asset。
- 动效结束停在关键帧；`repeat` 仅用于运行中状态且遵守减少动效。

**建议的 P2 spike**：用同一个 2 秒“连接成功/鲸鱼声波”动效，各做一个 1 天原型：
- A：`lottie` + 手写/脚本 JSON；
- B：`animated_vector` + Shape Shifter 导出；
比较 APK 增量、帧率（Skia）、黄金图稳定性、编辑成本，再决定是否引入；也可以两者都不引，继续 Tier 0。

### 4.4 Tier 3：暂不采用

- **`rive`**：运行时 MIT 没问题，但 `rive_native` 在 Android Gradle 构建期执行 `dart run rive_native:setup -p android` 准备原生 `.so`，引入 NDK/CMake 与构建期下载；包源 13.6MB；免费导出带 Rive 启动画面（README 明确），付费才去掉；交互状态机对当前需求过重。**等出现真正的交互角色/复杂状态机需求再评估**。
- **`vector_animations`**：架构上最符合“纯 Dart + 多格式 + 无原生库”，但 v0.1.0 发布仅 3 天、0 star/0 下载/0 like，测试语料和边界未经过社区验证。**只做独立 spike，不进主分支**；3–6 个月后再看版本与采用情况。
- **`dotlottie_flutter`**：官方但带原生；等需要 `.lottie` 压缩包/主题/状态机时再比较。
- **`not_static_icons`**：Lucide 风格与当前 Material 不统一；若未来整体换 Lucide 线性图标，可少量 vendor（MIT + ISC 声明），不整包引入。
- **`svg_animate` / `lordicon` / `full_svg_flutter`**：许可证或依赖形态不合适。

---

## 5. 应用场景清单（按优先级）

| 优先级 | 场景 | 矢量动作 | 运行时 | 循环 | 验收 |
|---|---|---|---|---|---|
| P0 | 连接状态点（AppBar/列表） | 连接中：小轨道点；运行中：呼吸环；在线：静态点 + 勾 | Tier 0 | 仅连接/运行 | 状态切换 120ms 内可见；静止后停 ticker |
| P0 | 重连条/补缺口 | 细线 trim path 扫过 | Tier 0 | 重连中 | 连接恢复后 180ms 收束；不改变条高 |
| P0 | 工具卡状态 | 运行：进度弧；完成：勾描边；失败：叉描边 | Tier 0 | 仅运行 | 完成/失败终态与静态图标一致 |
| P0 | 审批/提问提交 | 边框高亮扫过 + 勾描边 | Tier 0 | 否 | 一次 280ms；不阻塞提交 |
| P0 | 配对扫码成功 | 勾描边 + 1 圈涟漪 | Tier 0 | 否 | 成功后 360ms 内完成；减少动效直接终态 |
| P1 | 图标形变（6–8 处） | Material 轮廓 morph | Tier 1 `morphnext` | 否 | 可打断；Skia 验证；缺字体回退普通 Icon |
| P1 | 启动/空态 | 保留像素鲸鱼；外圈加矢量声波/涟漪 + 连接状态弧 | Tier 0 | 连接中 | 不遮鲸鱼；5.7s 鲸鱼节奏不变 |
| P1 | 输入区发送/附件 | `+`↔`×`、发送箭头反馈 | Tier 1 | 否 | 与现有点击区/语义不冲突 |
| P1 | 插件浮窗 | 最小化/恢复图标 morph + 运行状态弧 | Tier 1 | 仅运行 | 拖动中不触发新动画；关窗停 ticker |
| P2 | 复杂空态/引导序列 | 1 个 Lottie 或 animated_vector 序列 | Tier 2 | 否 | 资产 ≤80KB；Skia 60fps；golden 稳定 |
| P2 | 自定义加载器替换 | 细弧/鲸鱼喷水 loader 替换部分 `CircularProgressIndicator` | Tier 0 | 是 | 关闭动效时静态；测试选择器不破 |

**不做**：整屏背景粒子、持续流光/扫光、每行独立动画、3D 翻转、彩色渐变光晕、悬停特效（移动端无 hover）。

---

## 6. 与现有玻璃/像素鲸鱼的关系

- **玻璃**：矢量动效不改变 G1/G2/G3 规则。浮在玻璃上的动效只用普通绘制，不新增 `BackdropFilter`；G1 区域内的循环动效限制在 16–24dp 图标大小。
- **像素鲸鱼**：图集仅 185KB，继续作为启动页/空会话主视觉；矢量只做“外围信号层”（声波环、连接弧、成功涟漪），不重画鲸鱼、不做第二套鲸鱼。若未来要做“纯矢量鲸鱼”，单独立项评估，不在本次范围。
- **空会话**：鲸鱼播放时最多叠 1 个低透明度声波环；鲸鱼结束/减少动效时不循环。
- **golden**：动效测试使用固定 progress 或 `debugDisable`/减少动效入口；现有 11 张 golden 不因默认动效开启而漂移。

---

## 7. 许可证与合规

| 候选 | 许可证 | 建议 | 需要做的事 |
|---|---|---|---|
| `morphnext` | MIT | 引入 | `THIRD_PARTY_NOTICES.md` 加 MIT 声明；无资产 |
| `lottie` | MIT（传递依赖：BSD/Apache/MIT 等） | 可选 | 逐个补传递依赖声明；Lottie JSON 资产单独记录来源/许可 |
| `animated_vector` / `animated_vector_gen` | MIT | spike | 若采用，补声明；生成代码注明来源 |
| `ShapeShifter` | Apache-2.0 | 制作工具 | 若导出代码进仓库，保留 NOTICE/版权；不随 APK 分发工具本身 |
| `vector_animations` | BSD-3 | 仅 spike | 若未来采用，补 BSD-3 声明；不把它测试语料里的资产带进 APK |
| `rive` / `rive_native` | MIT（运行时） | 暂缓 | 运行时声明容易补；难点是免费导出带启动画面、编辑器/资产条款与原生构建 |
| `not_static_icons` | MIT + Lucide ISC | 少量 vendor 时 | 保留两份声明和版权行 |
| `svg_animate` | 未声明 | 拒绝 | 不引入 |
| `lordicon` | 专有资产 | 拒绝 | 不引入 |
| LottieFiles 社区动画 | 各自许可（常见 Lottie Simple License） | 谨慎 | 只用明确允许再分发/修改的；记录来源与许可；不自称 MIT/CC0 |

**AGPL 兼容性**：MIT/BSD/Apache-2.0/ISC 均与 AGPL-3.0-only 兼容；客户端继续整体 AGPL-3.0-only。本文不改变 `LICENSING.md` 与源码提供义务；若引入新依赖，构建产物仍需附带 `THIRD_PARTY_NOTICES.md`。

---

## 8. 实施计划

| 阶段 | 内容 | 产出 | 人日 |
|---|---|---|---|
| P0 | 令牌扩展 + `vector_primitives.dart` + 状态点/工具卡/重连条/勾叉/涟漪 + golden/测试 | 零依赖矢量基元 | 1.0–1.5 |
| P1 | 引入 `morphnext`（先 spike 半天）+ 6–8 处图标形变 + Skia/树摇/回退验证 | 图标动效 | 1.0–1.5 |
| P2 | 启动/空态声波 + 配对成功 + 浮窗状态 + 选择性替换加载器 | 品牌/状态层 | 1.0–1.5 |
| P3（可选） | Lottie vs `animated_vector` 同一动效 1 天 spike；或 `vector_animations` 独立 spike | 决策记录 | 1–2 |
| P4（暂缓） | Rive 评估 / 多格式统一运行时 / App 内动效强度设置 | 后续 | — |

**代码落点**：

| 文件 | 改动 |
|---|---|
| `flutter_ui/lib/theme.dart` | `DshEasing`、`DshMotion.draw/morph/ripple/loop` |
| `flutter_ui/lib/motion/`（新增） | 矢量基元、状态动效、`DshMorphIcon` |
| `flutter_ui/lib/widgets.dart` | 状态点/胶囊可接矢量动画；保持现有 API 兼容 |
| `flutter_ui/lib/screens/conversation_screen.dart` | 工具卡状态、重连条、审批提交、输入区图标 |
| `flutter_ui/lib/screens/pair_screen.dart` | 配对成功勾/涟漪 |
| `flutter_ui/lib/splash.dart` | 声波环/连接弧（保留像素鲸鱼） |
| `flutter_ui/pubspec.yaml` | 仅 P1 加入 `morphnext`；P2 视决策加 `lottie` 或 `animated_vector` |
| `THIRD_PARTY_NOTICES.md` | 新增依赖/资产声明 |
| `flutter_ui/test/` | 新 `motion_test.dart`、动效 golden、layout/减少动效测试 |

---

## 9. 测试与验收

### 9.1 自动化

- 现有 152 个测试全部通过；现有 11 张 golden 不漂移（默认减少动效/固定进度）。
- 新增：
  1. 每个矢量基元在 `progress=0/1` 的 golden（固定尺寸 48dp 或页面内）。
  2. `disableAnimations` 为真时直接渲染终态，不创建 ticker（用 `TickerMode`/测试计数）。
  3. 状态从运行→完成：控制器停止、无残留定时器；`pumpAndSettle` 可收敛。
  4. `DshMorphIcon` 在缺失字形时回退普通 `Icon`（`onFallback` 可观测）。
  5. 语义标签存在；关闭/完成状态不依赖动画。
  6. 390×844、390dp@200%、320dp 无溢出；动效不改变布局尺寸。
  7. 玻璃三档下动效颜色对比度 ≥4.5:1（线条 ≥3:1）。
- `flutter analyze` 无新增 warning。

### 9.2 手工/性能

- 在当前 Skia 配置（`EnableImpeller=false`）的模拟器与一台真机跑 P0/P1 页面：60fps，无 jank；仅活跃状态有 ticker。
- 检查 APK 大小变化：Tier 0 + Tier 1 目标增量 < 1MB；若加 Lottie，记录实际增量。
- 减少动效/高对比度/TalkBack 各走一遍：无闪烁、无状态丢失。
- 真机验证 `morphnext` 的 `contour` 与（如启用）`fluid` 着色器。

---

## 10. 风险与决策

| 风险 | 概率 | 影响 | 对策 |
|---|---|---|---|
| `morphnext` 较新（0.8.0），Material 图标树摇导致缺字形 | 中 | 图标回退/形变失效 | release 构建验证；`onFallback` 监控；失败则 `contour` 或退回普通 `Icon` |
| Skia 下 `fluid` 着色器异常 | 中 | 视觉错误 | 只用 `contour`；或按 `MediaQuery`/平台降级 |
| 动效过多导致“花” | 中 | 偏离克制风格 | 一屏 ≤2–3 个；只做状态/微交互；评审按场景清单 |
| 循环动画耗电/掉帧 | 中 | 中低端机卡顿 | 只在 active 循环；`TickerMode`/dispose 停；无每行控制器；`RepaintBoundary` |
| Lottie 资产许可不清 | 中 | 合规风险 | 只用自制/明确许可；逐文件登记；禁 `Lottie.network` |
| `rive` 免费导出带启动画面 / 原生构建 | 高 | 体验/包体/CI | MVP 不引入；需求出现再评估付费/替代制作 |
| `vector_animations` 太新 | 高 | 生产事故 | 只做 spike/观察，不进主分支 |
| 动效影响 golden/测试稳定性 | 中 | CI 抖动 | 固定进度/减少动效入口；`pumpAndSettle` 可收敛 |
| 误改 `CircularProgressIndicator` 测试选择器 | 低 | 测试失败 | 分批替换；保留语义与 Key；先跑全量测试 |

**决策记录（2026-12-15）**：

1. MVP 选 Tier 0 零依赖基元 + Tier 1 `morphnext`，不引入 Rive/Lottie 作为默认。
2. 保留像素鲸鱼图集，矢量做信号/状态层，不做第二套鲸鱼。
3. 所有动效必须适配 Skia（当前 APK 关闭 Impeller）与 `disableAnimations`。
4. 任何新运行时/资产先过许可证审查；`svg_animate`、`lordicon`、`full_svg_flutter` 直接排除。
5. `vector_animations` / `animated_vector` 进观察/spike 列表，不直接押注。

---

## 11. 附录：调研快照说明

- 数据采集时间：2026-12-15；来源：GitHub REST API（star/许可证/pushed_at）、pub.dev API（版本/分数/点赞/30 天下载量/依赖）。
- star 与下载量会变化；实施前以当日数据复核。
- pub 分数满分 160；仅作健康度参考，不代表长期维护承诺。
- 未列出的小型/停更/许可证不明项目已过滤；搜索中出现的无关仓库未纳入。
