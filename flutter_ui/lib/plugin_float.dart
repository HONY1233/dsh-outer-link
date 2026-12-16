import 'dart:async';
import 'dart:math' as math;

import 'package:material_ui/material_ui.dart';

import 'bridge.dart';
import 'glass.dart';
import 'models.dart';
import 'plugin_content.dart';
import 'theme.dart';
import 'vector_motion.dart';

/// Non-modal in-app "picture in picture" window for plugin content. It is a
/// pure Flutter overlay: no manifest, permission or native window changes.
class PluginFloatWindow extends StatefulWidget {
  const PluginFloatWindow({
    super.key,
    required this.bridge,
    required this.initialState,
    required this.onClose,
  });

  final DshBridge bridge;
  final DshAppState initialState;
  final VoidCallback onClose;

  @override
  State<PluginFloatWindow> createState() => _PluginFloatWindowState();
}

class _PluginFloatWindowState extends State<PluginFloatWindow> {
  StreamSubscription<Map<String, dynamic>>? _sub;
  late DshAppState _state;
  Timer? _poll;
  int _ticks = 0;
  String? _expandedJobId;

  Rect? _rect;
  bool _minimized = false;
  Rect? _gestureStartRect;
  Offset? _gestureStart;

  @override
  void initState() {
    super.initState();
    _state = widget.initialState;
    _sub = widget.bridge.states.listen((raw) {
      if (!mounted) return;
      final next = DshAppState.fromMap(raw);
      if (next.revision <= _state.revision) return;
      setState(() => _state = next);
    });
    widget.bridge.loadPluginContent();
    _poll = Timer.periodic(const Duration(seconds: 1), (_) => _tick());
  }

  @override
  void dispose() {
    _poll?.cancel();
    _sub?.cancel();
    super.dispose();
  }

  void _tick() {
    final conversation = _state.conversation;
    if (conversation == null) return;
    if (_expandedJobId != null) {
      final output = conversation.jobOutputs[_expandedJobId];
      if (output == null || output.running) {
        widget.bridge.loadJobOutput(_expandedJobId!);
      }
      return;
    }
    _ticks += 1;
    if (_ticks % 3 != 0) return;
    widget.bridge.loadPluginContent();
  }

  void _toggleJob(String? id) {
    setState(() => _expandedJobId = id);
    if (id != null) widget.bridge.loadJobOutput(id);
  }

  void _openSubagent(DshSubagent subagent) {
    widget.onClose();
    widget.bridge.openSubagent(
      subagent.id,
      title: (subagent.title?.isNotEmpty ?? false)
          ? subagent.title
          : subagent.displayName,
      mode: subagent.mode,
    );
  }

  Rect _defaultRect(BoxConstraints constraints) {
    final width = math.min(340.0, constraints.maxWidth - 24);
    final height = math.min(390.0, constraints.maxHeight - 140);
    return Rect.fromLTWH(
      math.max(12, constraints.maxWidth - width - 12),
      92,
      width,
      height,
    );
  }

  void _clampRect(BoxConstraints constraints) {
    final rect = _rect;
    if (rect == null) return;
    final width = rect.width
        .clamp(240.0, math.max(240.0, constraints.maxWidth - 16))
        .toDouble();
    final height = rect.height
        .clamp(180.0, math.max(180.0, constraints.maxHeight - 120))
        .toDouble();
    final left = rect.left
        .clamp(8.0, math.max(8.0, constraints.maxWidth - width - 8))
        .toDouble();
    final top = rect.top
        .clamp(8.0, math.max(8.0, constraints.maxHeight - height - 88))
        .toDouble();
    _rect = Rect.fromLTWH(left, top, width, height);
  }

  void _onDragStart(DragStartDetails details) {
    _gestureStart = details.globalPosition;
    _gestureStartRect = _rect;
  }

  void _onDragUpdate(DragUpdateDetails details, BoxConstraints constraints) {
    final start = _gestureStart;
    final base = _gestureStartRect ?? _rect;
    if (start == null || base == null) return;
    final delta = details.globalPosition - start;
    final next = base.shift(delta);
    setState(() {
      _rect = Rect.fromLTWH(
        next.left.clamp(8.0, math.max(8.0, constraints.maxWidth - base.width - 8)),
        next.top.clamp(8.0, math.max(8.0, constraints.maxHeight - base.height - 88)),
        base.width,
        base.height,
      );
    });
  }

  void _onResizeUpdate(DragUpdateDetails details, BoxConstraints constraints) {
    final rect = _rect;
    if (rect == null) return;
    setState(() {
      _rect = Rect.fromLTWH(
        rect.left,
        rect.top,
        (rect.width + details.delta.dx).clamp(
          240.0,
          math.max(240.0, constraints.maxWidth - rect.left - 8),
        ),
        (rect.height + details.delta.dy).clamp(
          180.0,
          math.max(180.0, constraints.maxHeight - rect.top - 88),
        ),
      );
    });
  }

  @override
  Widget build(BuildContext context) {
    return Positioned.fill(
      child: LayoutBuilder(
        builder: (context, constraints) {
          _rect ??= _defaultRect(constraints);
          _clampRect(constraints);
          final rect = _rect!;
          if (_minimized) {
            return Stack(
              children: [
                Positioned(
                  right: 12,
                  bottom: 96,
                  child: DshGlass(
                    level: DshGlassLevel.g1,
                    radius: DshRadius.pill,
                    blurSigma: 10,
                    child: Material(
                      color: Colors.transparent,
                      child: InkWell(
                        onTap: () => setState(() => _minimized = false),
                        customBorder: const StadiumBorder(),
                        child: Padding(
                          padding: const EdgeInsets.fromLTRB(12, 8, 8, 8),
                          child: Row(
                            mainAxisSize: MainAxisSize.min,
                            children: [
                              const Icon(
                                Icons.extension_outlined,
                                size: 16,
                                color: DshColors.primary,
                              ),
                              const SizedBox(width: 6),
                              const Text(
                                '插件内容',
                                style: TextStyle(fontSize: 12),
                              ),
                              const SizedBox(width: 2),
                              IconButton(
                                onPressed: widget.onClose,
                                tooltip: '关闭浮窗',
                                visualDensity: VisualDensity.compact,
                                constraints: const BoxConstraints(
                                  minWidth: 28,
                                  minHeight: 28,
                                ),
                                padding: EdgeInsets.zero,
                                icon: const Icon(Icons.close, size: 15),
                              ),
                            ],
                          ),
                        ),
                      ),
                    ),
                  ),
                ),
              ],
            );
          }
          return Stack(
            children: [
              Positioned(
                left: rect.left,
                top: rect.top,
                width: rect.width,
                height: rect.height,
                child: DshGlass(
                  key: const ValueKey('plugin-float-window'),
                  level: DshGlassLevel.g1,
                  radius: 18,
                  blurSigma: 14,
                  child: ClipRRect(
                    borderRadius: BorderRadius.circular(18),
                    child: Stack(
                      children: [
                        Column(
                          children: [
                            GestureDetector(
                              key: const ValueKey('plugin-float-drag'),
                              behavior: HitTestBehavior.opaque,
                              onPanStart: _onDragStart,
                              onPanUpdate: (details) =>
                                  _onDragUpdate(details, constraints),
                              child: Padding(
                                padding: const EdgeInsets.fromLTRB(
                                  12,
                                  8,
                                  4,
                                  6,
                                ),
                                child: Row(
                                  children: [
                                    const Icon(
                                      Icons.drag_indicator,
                                      size: 17,
                                      color: DshColors.textMuted,
                                    ),
                                    const SizedBox(width: 4),
                                    const Expanded(
                                      child: Text(
                                        '插件内容',
                                        maxLines: 1,
                                        overflow: TextOverflow.ellipsis,
                                        style: TextStyle(
                                          fontSize: 13,
                                          fontWeight: FontWeight.w600,
                                        ),
                                      ),
                                    ),
                                    IconButton(
                                      onPressed: () =>
                                          setState(() => _minimized = true),
                                      tooltip: '最小化浮窗',
                                      visualDensity: VisualDensity.compact,
                                      constraints: const BoxConstraints(
                                        minWidth: 32,
                                        minHeight: 32,
                                      ),
                                      padding: EdgeInsets.zero,
                                      icon: const DshMorphIcon(
                                        icon: Icons.remove,
                                        size: 17,
                                      ),
                                    ),
                                    IconButton(
                                      onPressed: widget.onClose,
                                      tooltip: '关闭浮窗',
                                      visualDensity: VisualDensity.compact,
                                      constraints: const BoxConstraints(
                                        minWidth: 32,
                                        minHeight: 32,
                                      ),
                                      padding: EdgeInsets.zero,
                                      icon: const Icon(Icons.close, size: 17),
                                    ),
                                  ],
                                ),
                              ),
                            ),
                            const Divider(height: 1),
                            Expanded(
                              child: SingleChildScrollView(
                                padding: const EdgeInsets.fromLTRB(
                                  6,
                                  2,
                                  6,
                                  14,
                                ),
                                child: PluginContentPanel(
                                  bridge: widget.bridge,
                                  conversation: _state.conversation!,
                                  expandedJobId: _expandedJobId,
                                  onToggleJob: _toggleJob,
                                  onOpenSubagent: _openSubagent,
                                ),
                              ),
                            ),
                          ],
                        ),
                        Positioned(
                          right: 4,
                          bottom: 4,
                          child: GestureDetector(
                            key: const ValueKey('plugin-float-resize'),
                            onPanUpdate: (details) =>
                                _onResizeUpdate(details, constraints),
                            child: const Padding(
                              padding: EdgeInsets.all(6),
                              child: Icon(
                                Icons.open_in_full,
                                size: 14,
                                color: DshColors.textMuted,
                              ),
                            ),
                          ),
                        ),
                      ],
                    ),
                  ),
                ),
              ),
            ],
          );
        },
      ),
    );
  }
}
