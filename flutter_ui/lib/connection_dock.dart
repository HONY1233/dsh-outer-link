import 'dart:async';
import 'dart:convert';

import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';

import 'bridge.dart';
import 'drawers.dart';
import 'glass.dart';
import 'models.dart';
import 'theme.dart';
import 'widgets.dart';

/// One-line connection truth rendered by the fixed bottom [ConnectionDock].
///
/// Raw 20-field diagnostics remain in the model and are only shown when the
/// user opens [DockSheet] and expands diagnostics.
class ConnectionDock extends StatelessWidget {
  const ConnectionDock({
    super.key,
    required this.line,
    required this.scopeText,
    this.highContrast = false,
    this.waiting = false,
    this.onProbe,
    this.onRehandshake,
    this.onRepair,
    this.onOpenDockSheet,
  });

  final DshConnectionLine line;
  final String scopeText;
  final bool highContrast;
  final bool waiting;
  final VoidCallback? onProbe;
  final VoidCallback? onRehandshake;
  final VoidCallback? onRepair;
  final VoidCallback? onOpenDockSheet;

  String _signalWord(bool actionable) {
    if (!actionable) return '无信号';
    return switch (line.signal.clamp(0, 4)) {
      0 => '无信号',
      1 => '弱',
      2 => '中',
      _ => '强',
    };
  }

  VoidCallback? _actionCallback() => switch (line.action) {
    '探测线路' => onProbe,
    '重新握手' => onRehandshake,
    '重新配对' => onRepair,
    '查看诊断' => onOpenDockSheet,
    _ => null,
  };

  /// Short labels keep the Dock within its 40–56dp height at 200% text.
  String _displaySentence(double textScale) {
    if (textScale < 1.5) return line.sentence;
    return switch (line.sentence) {
      '正在建立连接' => '连接中',
      '重连中…' => '重连中',
      '重连中… · 主机响应较慢' => '重连中',
      '仍未连上' => '未连上',
      '正在切换线路' => '切换中',
      '需重新配对' => '需配对',
      '部分历史正在同步' => '部分同步',
      '正在同步历史' => '同步中',
      _ => line.sentence,
    };
  }

  @override
  Widget build(BuildContext context) {
    final actionable = line.word == '可操作';
    final signal = actionable ? line.signal.clamp(0, 4) : 0;
    final semantic =
        '连接状态：${line.sentence}，${_signalWord(actionable)}，$scopeText'
        '${line.stale ? '，离线数据' : ''}';
    final action = line.action;
    final actionCallback = _actionCallback();
    return _DockDragSurface(
      onPullUp: onOpenDockSheet,
      child: Material(
        color: Colors.transparent,
        child: Container(
        constraints: BoxConstraints(minHeight: 44, maxHeight: 56),
        decoration: BoxDecoration(
          color: DshColors.surfaceHigh.withValues(alpha: 0.88),
          border: Border(
            top: BorderSide(
              color: highContrast
                  ? DshColors.outline
                  : DshColors.outline.withValues(alpha: 0.35),
            ),
          ),
        ),
        padding: const EdgeInsets.symmetric(horizontal: 12),
        child: Row(
          children: [
            Expanded(
              child: Semantics(
                container: true,
                label: semantic,
                child: ExcludeSemantics(
                  child: Row(
                    children: [
                      if (waiting)
                        const Padding(
                          padding: EdgeInsets.only(right: 8),
                          child: SizedBox(
                            width: 14,
                            height: 14,
                            child: CircularProgressIndicator(strokeWidth: 1.8),
                          ),
                        )
                      else if (line.stale)
                        const Padding(
                          padding: EdgeInsets.only(right: 8),
                          child: Icon(
                            Icons.cloud_off_outlined,
                            size: 16,
                            color: DshColors.textMuted,
                          ),
                        )
                      else
                        const Padding(
                          padding: EdgeInsets.only(right: 8),
                          child: Icon(
                            Icons.link,
                            size: 16,
                            color: DshColors.primary,
                          ),
                        ),
                      Expanded(
                        child: Text(
                          _displaySentence(
                            MediaQuery.textScalerOf(context).scale(13) / 13,
                          ),
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: const TextStyle(
                            fontSize: 13,
                            fontWeight: FontWeight.w500,
                          ),
                        ),
                      ),
                      const SizedBox(width: 8),
                      DshSignalBars(
                        signal: signal,
                        size: 18,
                        highContrast: highContrast,
                      ),
                    ],
                  ),
                ),
              ),
            ),
            if (action != null && actionCallback != null) ...[
              const SizedBox(width: 4),
              TextButton(
                onPressed: actionCallback,
                style: TextButton.styleFrom(
                  visualDensity: VisualDensity.compact,
                  padding: const EdgeInsets.symmetric(horizontal: 8),
                  minimumSize: const Size(48, 48),
                ),
                child: Text(action),
              ),
            ],
            IconButton(
              onPressed: onOpenDockSheet,
              tooltip: '连接诊断',
              icon: const Icon(Icons.expand_less, size: 20),
              visualDensity: VisualDensity.compact,
              constraints: const BoxConstraints(minWidth: 48, minHeight: 48),
            ),
          ],
        ),
      ),
      ),
    );
  }
}

/// Vertical pull-up on the Dock row opens [DockSheet] without stealing taps
/// from the row's action buttons.
class _DockDragSurface extends StatefulWidget {
  const _DockDragSurface({required this.child, this.onPullUp});

  final Widget child;
  final VoidCallback? onPullUp;

  @override
  State<_DockDragSurface> createState() => _DockDragSurfaceState();
}

class _DockDragSurfaceState extends State<_DockDragSurface> {
  double _dy = 0;

  @override
  Widget build(BuildContext context) {
    return GestureDetector(
      behavior: HitTestBehavior.translucent,
      onVerticalDragStart: (_) => _dy = 0,
      onVerticalDragUpdate: (details) => _dy += details.delta.dy,
      onVerticalDragEnd: (_) {
        if (_dy <= -24) widget.onPullUp?.call();
        _dy = 0;
      },
      child: widget.child,
    );
  }
}

/// Upward sheet opened from the Dock: four-layer health, actions, diagnostics,
/// device management and the hard-constraint footnote.
class DockSheet extends StatefulWidget {
  const DockSheet({
    super.key,
    required this.bridge,
    required this.initialState,
    this.onClose,
  });

  final DshBridge bridge;
  final DshAppState initialState;
  final VoidCallback? onClose;

  @override
  State<DockSheet> createState() => _DockSheetState();
}

class _DockSheetState extends State<DockSheet> {
  StreamSubscription<Map<String, dynamic>>? _sub;
  late DshAppState _state;
  bool _diagnosticsOpen = false;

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
    widget.bridge.refreshConnection();
    widget.bridge.loadDevices();
  }

  @override
  void didUpdateWidget(covariant DockSheet oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (widget.initialState.revision > _state.revision) {
      _state = widget.initialState;
    }
  }

  @override
  void dispose() {
    _sub?.cancel();
    super.dispose();
  }

  void _closeThen(VoidCallback action) {
    final close = widget.onClose ?? () => Navigator.of(context).maybePop();
    close();
    action();
  }

  Future<void> _repair() async {
    final ok = await showDshDialog<bool>(
      context: context,
      builder: (dialogContext) => AlertDialog(
        title: const Text('重新配对？'),
        content: const Text('当前设备凭据已失效或被撤销，需要删除本机配对后重新扫码。'),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(dialogContext, false),
            child: const Text('取消'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(dialogContext, true),
            child: const Text('重新配对'),
          ),
        ],
      ),
    );
    if (ok == true) {
      _closeThen(widget.bridge.unpair);
    }
  }

  void _copyDiagnostics() {
    final c = _state.connection;
    final text = jsonEncode(<String, Object?>{
      'contract': c.contract,
      'gatewayVersion': '',
      'phase': c.phase,
      'peerState': c.peerState,
      'cursorState': c.cursorState,
      'channel': c.channel,
      'reason': c.reason,
      'retryTierMs': c.retryTierMs,
      'linkState': c.linkState,
      'streamState': c.streamState,
      'pendingApprovals': c.pendingApprovals,
      'pendingReplayed': c.pendingReplayed,
      'rehandshakeCount': c.rehandshakeCount,
      'generation': c.generation,
      'lastSeq': _state.conversation?.lastSeq,
      'features': _state.features,
      'p2pSupported': _state.p2pSupported,
    });
    Clipboard.setData(ClipboardData(text: text));
    ScaffoldMessenger.maybeOf(context)?.showSnackBar(
      const SnackBar(content: Text('已复制脱敏诊断信息')),
    );
  }

  String _linkLabel(String value) => switch (value) {
    'up' => '正常',
    'degraded' => '降级',
    'down' => '中断',
    _ => '未知',
  };

  String _peerLabel(String value) => switch (value) {
    'valid' => '有效',
    'expiring' => '即将过期',
    'revoked' => '已撤销',
    _ => '未认证',
  };

  String _streamLabel(String value) => switch (value) {
    'live' => '实时',
    'reopening' => '重连中',
    'rebuilding' => '重建中',
    _ => '未连接',
  };

  String _cursorLabel(String value) => switch (value) {
    'buffered' => '缓冲补发',
    'stale' => '历史重建',
    _ => '新鲜',
  };

  String? _reasonLabel(String? reason) => switch (reason) {
    null || '' => null,
    'auth-failed' => '凭据失效',
    'peer-revoked' => '设备凭据已撤销，需重新配对',
    'clock-skew' => '设备时钟偏差，已尝试校准',
    'transport-error' => '传输中断',
    'unreachable' || 'no-reachable-line' => '没有可用线路',
    'baseline-timeout' => '会话基线同步超时',
    'cursor-stale' => '事件游标出现缺口，正在修复',
    'route-change' => '正在切换线路',
    'state-incomplete' => '连接状态不完整',
    'host-unavailable' => '电脑端暂不可用',
    'probe-timeout' => '线路探测超时',
    _ => reason,
  };

  @override
  Widget build(BuildContext context) {
    final c = _state.connection;
    final line = _state.connectionLine;
    final reason = _reasonLabel(c.reason);
    final layerSemantic =
        '连接状态：${line.sentence}；链路${_linkLabel(c.linkState)}；'
        '凭据${_peerLabel(c.peerState)}；事件流${_streamLabel(c.streamState)}；'
        '待审批 ${c.pendingApprovals} 项；游标 ${_cursorLabel(c.cursorState)}；'
        '推送兜底 未配置';
    final header = Row(
      children: [
        const Expanded(
          child: Text(
            '连接状态',
            style: TextStyle(fontSize: 17, fontWeight: FontWeight.w600),
          ),
        ),
        IconButton(
          onPressed: () => _closeThen(() {}),
          tooltip: '收起',
          icon: const Icon(Icons.expand_more),
        ),
      ],
    );
    final fourLayer = Semantics(
      container: true,
      label: layerSemantic,
      child: ExcludeSemantics(
        child: DshGlass(
          radius: 14,
          padding: const EdgeInsets.all(12),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                line.sentence,
                style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w600),
              ),
              const SizedBox(height: 8),
              _kv('链路', _linkLabel(c.linkState)),
              _kv('凭据', _peerLabel(c.peerState)),
              _kv('事件流', _streamLabel(c.streamState)),
              _kv(
                '审批',
                '${c.pendingApprovals} 项${c.pendingReplayed ? ' · 已回放' : ''}',
              ),
              _kv('游标', _cursorLabel(c.cursorState)),
              _kv('生成代次', c.generation ?? '—'),
              _kv('当前通道', c.channel == 'switching' ? '正在切换线路' : (c.channel ?? '—')),
              if (c.retryTierMs != null) _kv('重连间隔', '${c.retryTierMs}ms'),
              if (reason != null) _kv('原因', reason),
              _kv('推送兜底', '未配置（后台通知依赖前台服务）'),
            ],
          ),
        ),
      ),
    );
    return SafeArea(
      top: false,
      child: ConstrainedBox(
        constraints: BoxConstraints(
          maxHeight: MediaQuery.sizeOf(context).height * 0.7,
        ),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(16, 0, 8, 4),
              child: header,
            ),
            Flexible(
              child: ListView(
                padding: const EdgeInsets.fromLTRB(12, 0, 12, 16),
                children: [
                  fourLayer,
                  const SizedBox(height: 8),
                  Wrap(
                    spacing: 4,
                    runSpacing: 4,
                    children: [
                      OutlinedButton.icon(
                        onPressed: widget.bridge.refreshConnection,
                        icon: const Icon(Icons.network_check, size: 16),
                        label: const Text('探测线路'),
                      ),
                      OutlinedButton.icon(
                        onPressed: widget.bridge.rehandshake,
                        icon: const Icon(Icons.sync, size: 16),
                        label: const Text('重新握手'),
                      ),
                      OutlinedButton.icon(
                        onPressed: _repair,
                        icon: const Icon(Icons.link_off, size: 16),
                        label: const Text('重新配对'),
                      ),
                    ],
                  ),
                  const SizedBox(height: 4),
                  DshFoldableHeader(
                    title: '查看诊断',
                    expanded: _diagnosticsOpen,
                    onToggle: () =>
                        setState(() => _diagnosticsOpen = !_diagnosticsOpen),
                  ),
                  if (_diagnosticsOpen) ...[
                    const SizedBox(height: 8),
                    DshGlass(
                      radius: 14,
                      padding: const EdgeInsets.all(12),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          _kv('phase', c.phase),
                          _kv('peerState', c.peerState),
                          _kv('linkState', c.linkState),
                          _kv('streamState', c.streamState),
                          _kv('cursorState', c.cursorState),
                          _kv('channel', c.channel ?? '—'),
                          _kv('reason', c.reason ?? '—'),
                          _kv('retryTierMs', '${c.retryTierMs ?? '—'}'),
                          _kv('rehandshakeCount', '${c.rehandshakeCount}'),
                          _kv('generation', c.generation ?? '—'),
                          _kv('contract', c.contract.isEmpty ? '—' : c.contract),
                          _kv('lastProbeAtMs', '${c.lastProbeAtMs ?? '—'}'),
                          _kv('pendingReplayed', '${c.pendingReplayed}'),
                          Align(
                            alignment: Alignment.centerRight,
                            child: TextButton.icon(
                              onPressed: _copyDiagnostics,
                              icon: const Icon(Icons.copy, size: 16),
                              label: const Text('复制诊断'),
                            ),
                          ),
                        ],
                      ),
                    ),
                  ],
                  const DshDrawerSectionLabel('设备'),
                  if (_state.devices.isEmpty)
                    const Padding(
                      padding: EdgeInsets.symmetric(horizontal: 8, vertical: 4),
                      child: Text(
                        '暂无设备信息',
                        style: TextStyle(color: DshColors.textMuted, fontSize: 12),
                      ),
                    )
                  else
                    for (final device in _state.devices)
                      ListTile(
                        dense: true,
                        contentPadding: const EdgeInsets.symmetric(horizontal: 8),
                        leading: Icon(
                          device.current ? Icons.smartphone : Icons.devices_other,
                          size: 20,
                          color: device.current ? DshColors.primary : null,
                        ),
                        title: Text(device.name.isEmpty ? device.deviceId : device.name),
                        subtitle: Text(
                          '${device.current ? '本机 · ' : ''}${scopeLabel(device.scope)}',
                        ),
                      ),
                  Align(
                    alignment: Alignment.centerLeft,
                    child: TextButton.icon(
                      onPressed: () => _closeThen(widget.bridge.beginAddHost),
                      icon: const Icon(Icons.add_link, size: 16),
                      label: const Text('添加电脑'),
                    ),
                  ),
                  const Padding(
                    padding: EdgeInsets.fromLTRB(8, 8, 8, 0),
                    child: Text(
                      '电脑休眠、合盖或 DSH 退出时无法连接；免费隧道无可用性保证；'
                      'Quick Tunnel 重启后地址变化需重扫。',
                      style: TextStyle(color: DshColors.textMuted, fontSize: 11),
                    ),
                  ),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _kv(String key, String value) => Padding(
    padding: const EdgeInsets.symmetric(vertical: 2),
    child: Row(
      children: [
        SizedBox(
          width: 86,
          child: Text(
            key,
            style: const TextStyle(color: DshColors.textMuted, fontSize: 11.5),
          ),
        ),
        Expanded(
          child: Text(
            value,
            style: const TextStyle(fontSize: 12.5),
            overflow: TextOverflow.ellipsis,
          ),
        ),
      ],
    ),
  );
}

/// Generic foldable section header shared by DockSheet and panels.
class DshFoldableHeader extends StatelessWidget {
  const DshFoldableHeader({
    super.key,
    required this.title,
    required this.expanded,
    required this.onToggle,
    this.summary,
    this.rightSlot,
    this.highContrast = false,
  });

  final String title;
  final String? summary;
  final bool expanded;
  final VoidCallback onToggle;
  final Widget? rightSlot;
  final bool highContrast;

  @override
  Widget build(BuildContext context) {
    return ConstrainedBox(
      constraints: const BoxConstraints(minHeight: 48),
      child: Row(
        children: [
          Expanded(
            child: Semantics(
              button: true,
              excludeSemantics: true,
              expanded: expanded,
              label: summary == null ? title : '$title，$summary',
              child: InkWell(
                onTap: onToggle,
                borderRadius: BorderRadius.circular(10),
                child: ConstrainedBox(
                  constraints: const BoxConstraints(minHeight: 48),
                  child: Column(
                    mainAxisAlignment: MainAxisAlignment.center,
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        title,
                        style: const TextStyle(
                          fontSize: 13,
                          fontWeight: FontWeight.w600,
                        ),
                      ),
                      if (summary != null && summary!.isNotEmpty)
                        Text(
                          summary!,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: const TextStyle(
                            color: DshColors.textMuted,
                            fontSize: 11,
                          ),
                        ),
                    ],
                  ),
                ),
              ),
            ),
          ),
          if (rightSlot != null)
            rightSlot!
          else
            IgnorePointer(
              child: Padding(
                padding: const EdgeInsets.symmetric(horizontal: 4),
                child: Icon(
                  expanded ? Icons.expand_less : Icons.expand_more,
                  size: 20,
                  color: highContrast ? DshColors.text : DshColors.textMuted,
                ),
              ),
            ),
        ],
      ),
    );
  }
}

/// Show the DockSheet as a 70%-max-height modal overlay above the Dock.
Future<void> showDockSheet(
  BuildContext context, {
  required DshBridge bridge,
  required DshAppState state,
}) {
  return showDshSheet<void>(
    context: context,
    showDragHandle: true,
    isScrollControlled: true,
    builder: (sheetContext) => DockSheet(
      bridge: bridge,
      initialState: state,
      onClose: () => Navigator.of(sheetContext).pop(),
    ),
  );
}
