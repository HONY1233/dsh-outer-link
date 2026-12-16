import 'dart:async';
import 'dart:convert';

import 'package:flutter/services.dart';

import 'package:material_ui/material_ui.dart';

import '../bridge.dart';
import '../glass.dart';
import '../models.dart';
import '../theme.dart';
import '../widgets.dart';

/// Public Corresponding Source URL for AGPL §6. Release builds must supply it
/// via `--dart-define=DSH_SOURCE_URL=https://...`; without it the About page
/// shows a hint instead of a link.
const _sourceUrl = String.fromEnvironment('DSH_SOURCE_URL');

class SettingsScreen extends StatefulWidget {
  const SettingsScreen({super.key, required this.bridge, required this.state});

  final DshBridge bridge;
  final DshAppState state;

  @override
  State<SettingsScreen> createState() => _SettingsScreenState();
}

class _SettingsScreenState extends State<SettingsScreen> {
  late DshAppState _state = widget.state;
  StreamSubscription<Map<String, dynamic>>? _subscription;

  @override
  void initState() {
    super.initState();
    _subscription = widget.bridge.states.listen((map) {
      if (!mounted) return;
      final next = DshAppState.fromMap(map);
      if (next.revision <= _state.revision) return;
      setState(() => _state = next);
    });
    WidgetsBinding.instance.addPostFrameCallback((_) {
      widget.bridge.loadDevices();
    });
  }

  @override
  void dispose() {
    _subscription?.cancel();
    super.dispose();
  }

  Future<void> _unpair() async {
    try {
      await widget.bridge.unpair();
      if (mounted) Navigator.of(context).popUntil((route) => route.isFirst);
    } catch (error) {
      if (mounted) showBridgeError(context, error);
    }
  }

  void _push(Widget page) {
    Navigator.of(
      context,
    ).push(MaterialPageRoute<void>(builder: (_) => page));
  }

  String _connectionSubtitle() {
    final connection = _state.connection;
    if (!connection.connected) return '未连接 · 管理线路与连接方式';
    final latency = connection.latencyMs == null
        ? ''
        : ' · ${connection.latencyMs}ms';
    return '${connection.label}$latency';
  }

  @override
  Widget build(BuildContext context) {
    final state = _state;
    final credentials = state.credentials;
    final deviceCount = state.devices.length;
    return DshBackdrop(
      child: Scaffold(
        backgroundColor: Colors.transparent,
        appBar: DshGlassAppBar(title: const Text('设置')),
        body: ListView(
          padding: const EdgeInsets.fromLTRB(16, 8, 16, 32),
          children: [
            _HostCard(
              hostLabel: credentials?.hostLabel ?? '—',
              baseUrl: credentials?.baseUrl ?? '',
              scope: state.myScope,
            ),
            const SizedBox(height: 18),
            const SectionLabel('连接'),
            const SizedBox(height: 8),
            _SettingsEntry(
              icon: Icons.wifi_tethering_outlined,
              title: '连接与线路',
              subtitle: _connectionSubtitle(),
              onTap: () => _push(
                ConnectionSettingsScreen(
                  bridge: widget.bridge,
                  state: state,
                ),
              ),
            ),
            const SizedBox(height: 18),
            const SectionLabel('应用'),
            const SizedBox(height: 8),
            ValueListenableBuilder<DshGlassStrength>(
              valueListenable: dshGlassStrength,
              builder: (context, strength, _) => _SettingsEntry(
                icon: Icons.blur_on_outlined,
                title: '外观',
                subtitle: '玻璃强度 · ${strength.label}',
                onTap: () => _push(
                  AppearanceSettingsScreen(
                    bridge: widget.bridge,
                    state: state,
                  ),
                ),
              ),
            ),
            const SizedBox(height: 8),
            _SettingsEntry(
              icon: Icons.devices_outlined,
              title: '已配对设备',
              subtitle: deviceCount > 0
                  ? '$deviceCount 台设备 · ${scopeLabel(state.myScope)}'
                  : scopeLabel(state.myScope),
              onTap: () => _push(
                DevicesSettingsScreen(
                  bridge: widget.bridge,
                  state: state,
                ),
              ),
            ),
            const SizedBox(height: 8),
            ValueListenableBuilder<String>(
              valueListenable: dshAppVersion,
              builder: (context, version, _) => _SettingsEntry(
                icon: Icons.info_outline,
                title: '关于',
                subtitle: version.isEmpty ? '版本与开源信息' : '版本 $version',
                onTap: () => _push(
                  AboutSettingsScreen(bridge: widget.bridge),
                ),
              ),
            ),
            const SizedBox(height: 28),
            OutlinedButton(
              onPressed: _unpair,
              style: OutlinedButton.styleFrom(
                foregroundColor: DshColors.danger,
                side: BorderSide(
                  color: DshColors.danger.withValues(alpha: 0.5),
                ),
              ),
              child: const Text('删除这台电脑的配对'),
            ),
          ],
        ),
      ),
    );
  }
}

/// Keeps a pushed settings subpage bound to live bridge state.
class _BridgeStateBuilder extends StatefulWidget {
  const _BridgeStateBuilder({
    required this.bridge,
    required this.initial,
    required this.builder,
  });

  final DshBridge bridge;
  final DshAppState initial;
  final Widget Function(BuildContext context, DshAppState state) builder;

  @override
  State<_BridgeStateBuilder> createState() => _BridgeStateBuilderState();
}

class _BridgeStateBuilderState extends State<_BridgeStateBuilder> {
  late DshAppState _state = widget.initial;
  StreamSubscription<Map<String, dynamic>>? _sub;

  @override
  void initState() {
    super.initState();
    _sub = widget.bridge.states.listen((map) {
      if (!mounted) return;
      final next = DshAppState.fromMap(map);
      if (next.revision <= _state.revision) return;
      setState(() => _state = next);
    });
  }

  @override
  void dispose() {
    _sub?.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => widget.builder(context, _state);
}

class _SettingsEntry extends StatelessWidget {
  const _SettingsEntry({
    required this.icon,
    required this.title,
    required this.subtitle,
    required this.onTap,
  });

  final IconData icon;
  final String title;
  final String subtitle;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    return Material(
      color: Colors.transparent,
      child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(14),
        child: DshGlass(
          radius: 14,
          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 12),
          child: Row(
            children: [
              Container(
                width: 36,
                height: 36,
                decoration: BoxDecoration(
                  color: DshColors.primary.withValues(alpha: 0.10),
                  borderRadius: BorderRadius.circular(11),
                ),
                child: Icon(icon, size: 18, color: DshColors.primary),
              ),
              const SizedBox(width: 12),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      title,
                      style: const TextStyle(
                        fontSize: 14,
                        fontWeight: FontWeight.w500,
                      ),
                    ),
                    const SizedBox(height: 2),
                    Text(
                      subtitle,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: const TextStyle(
                        color: DshColors.textMuted,
                        fontSize: 11.5,
                      ),
                    ),
                  ],
                ),
              ),
              const SizedBox(width: 8),
              const Icon(
                Icons.chevron_right,
                size: 20,
                color: DshColors.textMuted,
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _SettingsSubpageScaffold extends StatelessWidget {
  const _SettingsSubpageScaffold({
    required this.title,
    required this.bridge,
    required this.initial,
    required this.body,
  });

  final String title;
  final DshBridge bridge;
  final DshAppState initial;
  final Widget Function(BuildContext context, DshAppState state) body;

  @override
  Widget build(BuildContext context) {
    return DshBackdrop(
      child: Scaffold(
        backgroundColor: Colors.transparent,
        appBar: DshGlassAppBar(
          leading: IconButton(
            onPressed: () => Navigator.of(context).pop(),
            tooltip: '返回',
            icon: const Icon(Icons.arrow_back),
          ),
          title: Text(title),
        ),
        body: _BridgeStateBuilder(
          bridge: bridge,
          initial: initial,
          builder: body,
        ),
      ),
    );
  }
}

/// All connection controls live on one page so the settings root stays short.
class ConnectionSettingsScreen extends StatelessWidget {
  const ConnectionSettingsScreen({
    super.key,
    required this.bridge,
    required this.state,
  });

  final DshBridge bridge;
  final DshAppState state;

  Future<void> _selectTransport(BuildContext context, String url) async {
    try {
      await bridge.selectTransport(url);
    } catch (error) {
      if (context.mounted) showBridgeError(context, error);
    }
  }

  Future<void> _addTransport(BuildContext context) async {
    final line = await showDshDialog<_NewLine>(
      context: context,
      builder: (_) => const _AddTransportDialog(),
    );
    if (line == null || line.url.isEmpty || !context.mounted) return;
    try {
      await bridge.addLine(line.url, name: line.name);
    } catch (error) {
      if (context.mounted) showBridgeError(context, error);
    }
  }

  @override
  Widget build(BuildContext context) {
    return _SettingsSubpageScaffold(
      title: '连接与线路',
      bridge: bridge,
      initial: state,
      body: (context, state) {
        final credentials = state.credentials;
        DshTransport? currentTransport;
        for (final transport in state.transports) {
          if (transport.current) {
            currentTransport = transport;
            break;
          }
        }
        final offlineDetail = currentTransport?.error ?? state.transportError;
        final connectionText = state.connection.connected
            ? '${state.connection.label}${state.connection.latencyMs == null ? '' : ' · ${state.connection.latencyMs}ms'}'
            : (offlineDetail == null || offlineDetail.isEmpty
                  ? '未连接'
                  : '未连接 · $offlineDetail');
        final smartOn =
            credentials != null &&
            (credentials.autoTransport || credentials.tunnelEnabled);
        final summary = state.connection;
        final reasonText = _connectionReason(summary.reason);
        final phaseText = switch (summary.phase) {
          'connected' => '已连接',
          'connecting' => '连接中',
          'recovering' => '恢复中',
          _ => '离线',
        };
        return ListView(
          padding: const EdgeInsets.fromLTRB(16, 8, 16, 32),
          children: [
            DshGlass(
              radius: 14,
              padding: const EdgeInsets.all(12),
              child: Row(
                children: [
                  const Icon(
                    Icons.wifi_tethering_outlined,
                    size: 20,
                    color: DshColors.primary,
                  ),
                  const SizedBox(width: 10),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        const Text(
                          '当前连接',
                          style: TextStyle(fontSize: 11),
                        ),
                        const SizedBox(height: 2),
                        Text(
                          connectionText,
                          style: const TextStyle(
                            fontSize: 14,
                            fontWeight: FontWeight.w600,
                          ),
                        ),
                        if (reasonText != null) ...[
                          const SizedBox(height: 2),
                          Text(
                            reasonText,
                            style: const TextStyle(
                              color: DshColors.textMuted,
                              fontSize: 11,
                            ),
                          ),
                        ],
                      ],
                    ),
                  ),
                  Text(
                    scopeLabel(state.myScope),
                    style: const TextStyle(
                      color: DshColors.textMuted,
                      fontSize: 12,
                    ),
                  ),
                ],
              ),
            ),
            const SizedBox(height: 16),
            const SectionLabel('连接模式'),
            const SizedBox(height: 6),
            _SwitchRow(
              title: '智能连接',
              subtitle: '自动探测全部线路并按优先级切换；可用时自动建立 P2P，并管理 Tailnet。',
              value: smartOn,
              onChanged: credentials == null
                  ? null
                  : (enabled) => bridge.setSmartConnection(enabled),
            ),
            Padding(
              padding: const EdgeInsets.only(bottom: 4),
              child: Text(
                smartOn
                    ? (state.p2pSupported
                          ? '自动选路 · P2P 可用'
                          : '自动选路 · 宿主未启用 P2P')
                    : '手动模式 · 使用下方选中的线路',
                style: const TextStyle(
                  color: DshColors.textMuted,
                  fontSize: 11,
                ),
              ),
            ),
            if (state.hasFeature('connectionSummary')) ...[
              const SizedBox(height: 12),
              const SectionLabel('稳定性诊断'),
              const SizedBox(height: 6),
              DshGlass(
              radius: 14,
              padding: const EdgeInsets.all(12),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  _StabilityRow('阶段', phaseText),
                  _StabilityRow('链路', _linkLabel(summary.linkState)),
                  _StabilityRow('会话流', _streamLabel(summary.streamState)),
                  _StabilityRow('凭据', _peerLabel(summary.peerState)),
                  _StabilityRow('游标', _cursorLabel(summary.cursorState)),
                  _StabilityRow(
                    '通道',
                    summary.channel == null
                        ? '无'
                        : (summary.channel == 'switching'
                              ? '切换中'
                              : summary.label),
                  ),
                  _StabilityRow(
                    '待审批',
                    '${summary.pendingApprovals}'
                        '${summary.pendingReplayed ? ' · 已回放' : ''}',
                  ),
                  _StabilityRow('重握手', '${summary.rehandshakeCount} 次'),
                  if (summary.retryTierMs != null)
                    _StabilityRow('重试间隔', '${summary.retryTierMs}ms'),
                  if (summary.reason != null)
                    _StabilityRow('原因', reasonText ?? summary.reason!),
                  if (summary.contract.isNotEmpty)
                    _StabilityRow('契约', summary.contract),
                  if (summary.generation != null)
                    _StabilityRow('基线代次', summary.generation!),
                  const _StabilityRow('推送兜底', '未配置（后台通知依赖前台服务）'),
                  Wrap(
                    alignment: WrapAlignment.end,
                    spacing: 4,
                    children: [
                      TextButton.icon(
                        onPressed: () => _copyDiagnostics(context, state),
                        icon: const Icon(Icons.copy, size: 16),
                        label: const Text('复制诊断'),
                      ),
                      if (state.hasFeature('rehandshake'))
                        TextButton.icon(
                          onPressed: state.connectionProbing
                              ? null
                              : bridge.rehandshake,
                          icon: const Icon(Icons.sync, size: 16),
                          label: const Text('重新握手'),
                        ),
                    ],
                  ),
                ],
              ),
            ),
            ],
            const SizedBox(height: 16),
            Row(
              children: [
                const Expanded(child: SectionLabel('线路')),
                TextButton.icon(
                  onPressed: () => _addTransport(context),
                  icon: const Icon(Icons.add, size: 16),
                  label: const Text('添加线路'),
                ),
                TextButton(
                  onPressed: state.transportProbing
                      ? null
                      : bridge.probeTransports,
                  child: state.transportProbing
                      ? const SizedBox(
                          width: 14,
                          height: 14,
                          child: CircularProgressIndicator(strokeWidth: 2),
                        )
                      : const Text('探测'),
                ),
              ],
            ),
            if (smartOn)
              const Padding(
                padding: EdgeInsets.only(bottom: 6),
                child: Text(
                  '智能连接会按 本机 > 局域网 > 公网/P2P/Tailnet 优先级自动选择；点击线路将切换为手动模式。',
                  style: TextStyle(color: DshColors.textMuted, fontSize: 11),
                ),
              ),
            if (state.transportError != null)
              ErrorBanner(state.transportError),
            for (final (index, transport) in state.transports.indexed)
              _TransportTile(
                transport: transport,
                onSelect: transport.current
                    ? null
                    : () => _selectTransport(context, transport.url),
                onMoveUp: transport.current || transport.readOnly || index <= 1
                    ? null
                    : () => bridge.moveTransport(transport.url, -1),
                onMoveDown:
                    transport.current ||
                        transport.readOnly ||
                        index >= state.transports.length - 1
                    ? null
                    : () => bridge.moveTransport(transport.url, 1),
                onRemove: transport.current || transport.readOnly
                    ? null
                    : () => bridge.removeTransport(transport.url),
              ),
            const SizedBox(height: 12),
            Theme(
              data: Theme.of(context).copyWith(dividerColor: Colors.transparent),
              child: ExpansionTile(
                tilePadding: EdgeInsets.zero,
                childrenPadding: const EdgeInsets.only(top: 4),
                title: const Text(
                  '高级诊断',
                  style: TextStyle(fontSize: 13, fontWeight: FontWeight.w600),
                ),
                subtitle: const Text(
                  '手动测试 P2P 通道、隧道与 Tailnet 登录',
                  style: TextStyle(color: DshColors.textMuted, fontSize: 11),
                ),
                children: [
                  Padding(
                    padding: const EdgeInsets.only(bottom: 4),
                    child: Text(
                      _lineLabel(
                        state.p2pLine,
                        credentials?.tunnelEnabled ?? false,
                      ),
                      style: const TextStyle(
                        color: DshColors.textMuted,
                        fontSize: 11,
                      ),
                    ),
                  ),
                  if (state.p2pLine.error != null)
                    ErrorBanner(state.p2pLine.error),
                  Row(
                    children: [
                      Expanded(
                        child: Text(
                          _p2pLabel(state.p2p),
                          style: const TextStyle(fontSize: 13),
                        ),
                      ),
                      TextButton(
                        onPressed: state.p2p.probing
                            ? null
                            : bridge.probeP2p,
                        child: state.p2p.probing
                            ? const SizedBox(
                                width: 14,
                                height: 14,
                                child: CircularProgressIndicator(
                                  strokeWidth: 2,
                                ),
                              )
                            : Text(state.p2p.connected ? '重测通道' : '测试通道'),
                      ),
                    ],
                  ),
                  if (state.p2p.error != null)
                    ErrorBanner(state.p2p.error),
                  Row(
                    children: [
                      Expanded(
                        child: Text(
                          _tunnelLabel(state.p2pTunnel),
                          style: const TextStyle(fontSize: 12),
                        ),
                      ),
                      TextButton(
                        onPressed: state.p2pTunnel.probing
                            ? null
                            : bridge.testP2pTunnel,
                        child: state.p2pTunnel.probing
                            ? const SizedBox(
                                width: 14,
                                height: 14,
                                child: CircularProgressIndicator(
                                  strokeWidth: 2,
                                ),
                              )
                            : const Text('测试隧道'),
                      ),
                    ],
                  ),
                  if (state.p2pTunnel.error != null)
                    ErrorBanner(state.p2pTunnel.error),
                  Padding(
                    padding: const EdgeInsets.only(top: 4, bottom: 4),
                    child: Text(
                      _tailnetLabel(state.tailnet),
                      style: const TextStyle(
                        color: DshColors.textMuted,
                        fontSize: 11,
                      ),
                    ),
                  ),
                  if (state.tailnet.waitingForLogin)
                    Align(
                      alignment: Alignment.centerLeft,
                      child: TextButton.icon(
                        onPressed: bridge.openTailnetLogin,
                        icon: const Icon(Icons.open_in_new, size: 16),
                        label: const Text('打开 Tailscale 登录页'),
                      ),
                    ),
                  if (state.tailnet.error.isNotEmpty)
                    ErrorBanner(state.tailnet.error),
                ],
              ),
            ),
            const SizedBox(height: 16),
            const Text(
              '电脑休眠、合盖或 DSH 退出时无法连接；免费隧道无可用性保证，Quick Tunnel 重启后地址变化需重新配对/扫码。',
              style: TextStyle(color: DshColors.textMuted, fontSize: 11),
            ),
          ],
        );
      },
    );
  }
}

/// Local, user-triggered diagnostic snapshot: closed enums and counts only.
String _diagnosticSnapshot(DshAppState state) {
  final c = state.connection;
  return jsonEncode(<String, Object?>{
    'contract': c.contract,
    'phase': c.phase,
    'mode': c.mode,
    'label': c.label,
    'signal': c.signal,
    'latencyMs': c.latencyMs,
    'connected': c.connected,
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
    'lastSeq': state.conversation?.lastSeq,
    'features': state.features,
    'p2pSupported': state.p2pSupported,
  });
}

void _copyDiagnostics(BuildContext context, DshAppState state) {
  final text = _diagnosticSnapshot(state);
  Clipboard.setData(ClipboardData(text: text));
  ScaffoldMessenger.maybeOf(context)?.showSnackBar(
    const SnackBar(content: Text('已复制脱敏诊断信息')),
  );
}

String? _connectionReason(String? reason) => switch (reason) {
  null || '' => null,
  'auth-failed' => '凭据失效',
  'peer-revoked' => '设备凭据已撤销，需重新配对',
  'clock-skew' => '设备时钟偏差，已尝试校准',
  'transport-error' => '传输中断',
  'unreachable' || 'no-reachable-line' => '没有可用线路',
  'handshake-failed' => '重握手失败',
  'baseline-timeout' => '会话基线同步超时',
  'cursor-stale' => '事件游标出现缺口，正在修复',
  'stream-silence' => '会话流静默',
  'route-change' => '正在切换线路',
  'state-incomplete' => '连接状态不完整',
  'host-unavailable' => '电脑端暂不可用',
  'probe-timeout' => '线路探测超时',
  _ => reason,
};

String _linkLabel(String value) => switch (value) {
  'up' => '正常',
  'degraded' => '降级',
  'down' => '中断',
  _ => '未知',
};

String _streamLabel(String value) => switch (value) {
  'live' => '实时',
  'reopening' => '重连中',
  'rebuilding' => '重建中',
  _ => '未连接',
};

String _peerLabel(String value) => switch (value) {
  'valid' => '有效',
  'expiring' => '即将过期',
  'revoked' => '已撤销',
  _ => '未认证',
};

String _cursorLabel(String value) => switch (value) {
  'buffered' => '缓冲',
  'stale' => '缺口修复中',
  _ => '最新',
};

class _StabilityRow extends StatelessWidget {
  const _StabilityRow(this.label, this.value);

  final String label;
  final String value;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 2),
      child: Row(
        children: [
          SizedBox(
            width: 72,
            child: Text(
              label,
              style: const TextStyle(
                color: DshColors.textMuted,
                fontSize: 11.5,
              ),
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
}

class AppearanceSettingsScreen extends StatelessWidget {
  const AppearanceSettingsScreen({
    super.key,
    required this.bridge,
    required this.state,
  });

  final DshBridge bridge;
  final DshAppState state;

  @override
  Widget build(BuildContext context) {
    return _SettingsSubpageScaffold(
      title: '外观',
      bridge: bridge,
      initial: state,
      body: (context, _) => ListView(
        padding: const EdgeInsets.fromLTRB(16, 12, 16, 32),
        children: [
          const SectionLabel('玻璃强度'),
          const SizedBox(height: 8),
          _GlassStrengthRow(bridge: bridge),
        ],
      ),
    );
  }
}

class DevicesSettingsScreen extends StatelessWidget {
  const DevicesSettingsScreen({
    super.key,
    required this.bridge,
    required this.state,
  });

  final DshBridge bridge;
  final DshAppState state;

  Future<void> _revoke(BuildContext context, DshDevice device) async {
    final confirmed = await showDshDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('撤销设备'),
        content: Text(
          '「${device.name.trim().isEmpty ? '未命名设备' : device.name}」将立即失去访问权限，需要重新配对。',
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx, false),
            child: const Text('取消'),
          ),
          TextButton(
            onPressed: () => Navigator.pop(ctx, true),
            style: TextButton.styleFrom(foregroundColor: DshColors.danger),
            child: const Text('撤销'),
          ),
        ],
      ),
    );
    if (confirmed != true || !context.mounted) return;
    try {
      await bridge.revokeDevice(device.deviceId);
    } catch (error) {
      if (context.mounted) showBridgeError(context, error);
    }
  }

  Future<void> _pickScope(BuildContext context, DshDevice device) async {
    const options = [
      ('viewer', '只读', '查看会话与消息，不能发送、中断或作答'),
      ('operator', '操作员', '可发送消息、中断回合、审批与作答'),
      ('admin', '管理员', '额外可管理设备；新建会话等能力仍由宿主判定'),
    ];
    final picked = await showDshDialog<String>(
      context: context,
      builder: (ctx) => SimpleDialog(
        title: Text(
          '「${device.name.trim().isEmpty ? '未命名设备' : device.name}」的权限',
        ),
        children: [
          for (final option in options)
            SimpleDialogOption(
              onPressed: () => Navigator.pop(ctx, option.$1),
              child: ListTile(
                contentPadding: EdgeInsets.zero,
                title: Text(option.$2),
                subtitle: Text(option.$3),
                trailing: device.scope == option.$1
                    ? const Icon(Icons.check, size: 18)
                    : null,
              ),
            ),
        ],
      ),
    );
    if (picked == null || picked == device.scope || !context.mounted) return;
    try {
      await bridge.setScope(device.deviceId, picked);
    } catch (error) {
      if (context.mounted) showBridgeError(context, error);
    }
  }

  Future<void> _rename(BuildContext context, DshDevice device) async {
    final name = await showDshDialog<String>(
      context: context,
      builder: (_) => _RenameDeviceDialog(
        initialName: device.name.trim().isEmpty ? '未命名设备' : device.name,
      ),
    );
    if (name == null || name.trim().isEmpty || !context.mounted) return;
    try {
      await bridge.renameDevice(device.deviceId, name.trim());
    } catch (error) {
      if (context.mounted) showBridgeError(context, error);
    }
  }

  @override
  Widget build(BuildContext context) {
    return _SettingsSubpageScaffold(
      title: '已配对设备',
      bridge: bridge,
      initial: state,
      body: (context, state) {
        WidgetsBinding.instance.addPostFrameCallback((_) {
          if (state.devices.isEmpty && !state.devicesLoading) {
            bridge.loadDevices();
          }
        });
        return ListView(
          padding: const EdgeInsets.fromLTRB(16, 12, 16, 32),
          children: [
            Row(
              children: [
                const Expanded(child: SectionLabel('设备')),
                Text(
                  scopeLabel(state.myScope),
                  style: const TextStyle(
                    color: DshColors.textMuted,
                    fontSize: 12,
                  ),
                ),
              ],
            ),
            const SizedBox(height: 8),
            ErrorBanner(state.devicesError, onRetry: bridge.loadDevices),
            if (state.devicesLoading && state.devices.isEmpty)
              const Padding(
                padding: EdgeInsets.symmetric(vertical: 24),
                child: Center(child: CircularProgressIndicator()),
              )
            else
              ...state.devices.map(
                (device) => _DeviceTile(
                  device: device,
                  onRename: () => _rename(context, device),
                  onScope: state.myScope == 'admin' && !device.current
                      ? () => _pickScope(context, device)
                      : null,
                  onRevoke: device.current
                      ? null
                      : () => _revoke(context, device),
                ),
              ),
          ],
        );
      },
    );
  }
}

class AboutSettingsScreen extends StatelessWidget {
  const AboutSettingsScreen({super.key, required this.bridge});

  final DshBridge bridge;

  Future<void> _showLegal(
    BuildContext context,
    DshBridge bridge,
    String title,
    String asset,
  ) async {
    try {
      final text = await bridge.legalDoc(asset);
      if (!context.mounted) return;
      await showDshSheet<void>(
        context: context,
        isScrollControlled: true,
        showDragHandle: true,
        builder: (sheetContext) => SafeArea(
          top: false,
          child: SizedBox(
            height: MediaQuery.sizeOf(sheetContext).height * 0.72,
            child: Padding(
              padding: const EdgeInsets.fromLTRB(20, 4, 20, 16),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    title,
                    style: const TextStyle(
                      fontSize: 15,
                      fontWeight: FontWeight.w600,
                    ),
                  ),
                  const SizedBox(height: 8),
                  Expanded(
                    child: DshGlass(
                      level: DshGlassLevel.g3,
                      padding: const EdgeInsets.all(12),
                      color: DshColors.sunken,
                      child: Scrollbar(
                        child: SingleChildScrollView(
                          child: SelectableText(
                            text.isEmpty ? '声明文件为空' : text,
                            style: const TextStyle(
                              fontFamily: 'monospace',
                              fontSize: 11,
                              height: 1.45,
                              color: DshColors.textMuted,
                            ),
                          ),
                        ),
                      ),
                    ),
                  ),
                ],
              ),
            ),
          ),
        ),
      );
    } catch (error) {
      if (context.mounted) showBridgeError(context, error);
    }
  }

  @override
  Widget build(BuildContext context) {
    return DshBackdrop(
      child: Scaffold(
        backgroundColor: Colors.transparent,
        appBar: DshGlassAppBar(
          leading: IconButton(
            onPressed: () => Navigator.of(context).pop(),
            tooltip: '返回',
            icon: const Icon(Icons.arrow_back),
          ),
          title: const Text('关于'),
        ),
        body: Builder(
          builder: (context) => ListView(
            padding: const EdgeInsets.fromLTRB(16, 12, 16, 32),
            children: [
              ValueListenableBuilder<String>(
                valueListenable: dshAppVersion,
                builder: (context, version, _) => _AboutRow(
                  title: '版本',
                  value: version.isEmpty ? '—' : version,
                ),
              ),
              const SizedBox(height: 8),
              _AboutRow(
                title: '源码地址',
                value: _sourceUrl.isEmpty
                    ? '发布构建时通过 DSH_SOURCE_URL 配置'
                    : _sourceUrl,
                onTap: _sourceUrl.isEmpty
                    ? null
                    : () => bridge.openUrl(_sourceUrl),
              ),
              const SizedBox(height: 8),
              _AboutRow(
                title: '开源许可证',
                value: 'AGPL-3.0-only',
                onTap: () => _showLegal(context, bridge, '开源许可证', 'LICENSE'),
              ),
              const SizedBox(height: 8),
              _AboutRow(
                title: '第三方声明',
                value: '依赖、参考项目与许可证',
                onTap: () =>
                    _showLegal(context, bridge, '第三方声明', 'THIRD_PARTY_NOTICES.md'),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _HostCard extends StatelessWidget {
  const _HostCard({
    required this.hostLabel,
    required this.baseUrl,
    required this.scope,
  });

  final String hostLabel;
  final String baseUrl;
  final String scope;

  @override
  Widget build(BuildContext context) {
    return DshGlass(
      padding: const EdgeInsets.all(14),
      child: Row(
        children: [
          SizedBox(
            width: 40,
            height: 40,
            child: DshGlass(
              radius: 12,
              color: DshColors.primary.withValues(alpha: 0.10),
              borderColor: DshColors.primary.withValues(alpha: 0.22),
              child: const Icon(
                Icons.computer,
                size: 20,
                color: DshColors.primary,
              ),
            ),
          ),
          const SizedBox(width: 12),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  hostLabel,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: const TextStyle(
                    fontSize: 17,
                    fontWeight: FontWeight.w600,
                  ),
                ),
                const SizedBox(height: 3),
                Text(
                  baseUrl,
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
          const SizedBox(width: 8),
          DshStatusPill(label: scopeLabel(scope), color: DshColors.primary),
        ],
      ),
    );
  }
}

class _AboutRow extends StatelessWidget {
  const _AboutRow({required this.title, required this.value, this.onTap});

  final String title;
  final String value;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final row = DshGlass(
      radius: 14,
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 11),
      child: Row(
        children: [
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(title, style: const TextStyle(fontSize: 14)),
                const SizedBox(height: 2),
                Text(
                  value,
                  maxLines: 2,
                  overflow: TextOverflow.ellipsis,
                  style: const TextStyle(
                    color: DshColors.textMuted,
                    fontSize: 11,
                    height: 1.4,
                  ),
                ),
              ],
            ),
          ),
          if (onTap != null) ...[
            const SizedBox(width: 8),
            const Icon(
              Icons.chevron_right,
              size: 18,
              color: DshColors.textMuted,
            ),
          ],
        ],
      ),
    );
    if (onTap == null) return row;
    return Material(
      color: Colors.transparent,
      child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(14),
        child: row,
      ),
    );
  }
}

class _SwitchRow extends StatelessWidget {
  const _SwitchRow({
    required this.title,
    required this.subtitle,
    required this.value,
    this.onChanged,
  });

  final String title;
  final String subtitle;
  final bool value;
  final ValueChanged<bool>? onChanged;

  @override
  Widget build(BuildContext context) {
    return MergeSemantics(
      child: Semantics(
        toggled: value,
        child: Padding(
          padding: const EdgeInsets.symmetric(vertical: 4),
          child: Row(
            children: [
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(title, style: const TextStyle(fontSize: 14)),
                    const SizedBox(height: 2),
                    Text(
                      subtitle,
                      style: const TextStyle(
                        color: DshColors.textMuted,
                        fontSize: 11,
                        height: 1.4,
                      ),
                    ),
                  ],
                ),
              ),
              const SizedBox(width: 8),
              Switch(value: value, onChanged: onChanged),
            ],
          ),
        ),
      ),
    );
  }
}

String _lineLabel(DshP2pLine line, bool enabled) {
  if (line.starting) return '正在建立 P2P 线路…';
  if (line.active) {
    final local = line.localUrl == null ? '' : ' · ${line.localUrl}';
    return 'P2P 线路已启用$local';
  }
  if (line.error != null) return 'P2P 线路未连接，已回退到直连';
  return enabled ? '已启用，等待重连' : '未启用';
}

String _tailnetLabel(DshTailnet tailnet) {
  switch (tailnet.state) {
    case 'running':
      final ip = tailnet.ip.isEmpty ? '' : ' · ${tailnet.ip}';
      return 'Tailnet 已连接$ip';
    case 'login':
      return '等待浏览器登录授权…';
    case 'starting':
      return '正在启动 Tailnet…';
    case 'error':
      return 'Tailnet 启动失败';
    default:
      return '未启用；已加入的线路请填宿主 100.x 地址';
  }
}

String _tunnelLabel(DshP2pTunnel tunnel) {
  if (tunnel.probing) return '正在经 DataChannel 请求 v2 接口…';
  if (tunnel.ok) {
    return '隧道正常 · HTTP ${tunnel.healthMs}ms · 会话 ${tunnel.sessions ?? 0} · SSE ${tunnel.sseFrames ?? 0} 帧';
  }
  if (tunnel.error != null) return '隧道未通过';
  return '未测试隧道';
}

String _p2pLabel(DshP2p p2p) {
  if (p2p.probing) return '正在建立通道…';
  if (p2p.connected) {
    final channel = p2p.channel ?? 'dsh';
    final latency = p2p.latencyMs == null ? '' : ' · ${p2p.latencyMs}ms';
    return '已连接 · $channel$latency';
  }
  if (p2p.error != null) return '未连接';
  return '尚未测试';
}

class _NewLine {
  const _NewLine(this.url, this.name);

  final String url;
  final String name;
}

class _AddTransportDialog extends StatefulWidget {
  const _AddTransportDialog();

  @override
  State<_AddTransportDialog> createState() => _AddTransportDialogState();
}

class _AddTransportDialogState extends State<_AddTransportDialog> {
  final _url = TextEditingController();
  final _name = TextEditingController();

  @override
  void dispose() {
    // Owned here so they outlive the dialog's exit transition.
    _url.dispose();
    _name.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return AlertDialog(
      title: const Text('添加线路'),
      content: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          TextField(
            controller: _url,
            autofocus: true,
            keyboardType: TextInputType.url,
            autocorrect: false,
            decoration: const InputDecoration(
              labelText: '宿主地址',
              hintText: 'http://100.64.0.5:3090',
            ),
          ),
          const SizedBox(height: 8),
          TextField(
            controller: _name,
            maxLength: 80,
            decoration: const InputDecoration(
              labelText: '名称（可选）',
              hintText: '家里 / Tailnet / Cloudflare',
            ),
          ),
        ],
      ),
      actions: [
        TextButton(
          onPressed: () => Navigator.pop(context),
          child: const Text('取消'),
        ),
        TextButton(
          onPressed: () => Navigator.pop(
            context,
            _NewLine(_url.text.trim(), _name.text.trim()),
          ),
          child: const Text('添加'),
        ),
      ],
    );
  }
}

class _TransportTile extends StatelessWidget {
  const _TransportTile({
    required this.transport,
    this.onSelect,
    this.onMoveUp,
    this.onMoveDown,
    this.onRemove,
  });

  final DshTransport transport;
  final VoidCallback? onSelect;
  final VoidCallback? onMoveUp;
  final VoidCallback? onMoveDown;
  final VoidCallback? onRemove;

  @override
  Widget build(BuildContext context) {
    final color = switch (transport.reachable) {
      true => DshColors.success,
      false => DshColors.danger,
      null => DshColors.textMuted,
    };
    final detail = switch (transport.reachable) {
      true =>
        transport.latencyMs == null ? '可达' : '可达 · ${transport.latencyMs}ms',
      false => '不可达${transport.error == null ? '' : ' · ${transport.error}'}',
      null => '未探测',
    };
    return Padding(
      padding: const EdgeInsets.only(bottom: 8),
      child: Material(
        color: Colors.transparent,
        child: InkWell(
          onTap: onSelect,
          borderRadius: BorderRadius.circular(14),
          child: DshGlass(
            radius: 14,
            padding: const EdgeInsets.fromLTRB(12, 10, 2, 10),
            color: transport.current
                ? DshColors.primary.withValues(alpha: 0.06)
                : null,
            borderColor: transport.current
                ? DshColors.primary.withValues(alpha: 0.45)
                : null,
            child: Row(
              children: [
                Container(
                  width: 30,
                  height: 30,
                  decoration: BoxDecoration(
                    color: DshColors.surfaceHigh,
                    borderRadius: BorderRadius.circular(DshRadius.inner),
                  ),
                  child: Icon(
                    transport.current ? Icons.wifi : Icons.wifi_outlined,
                    size: 16,
                    color: transport.current
                        ? DshColors.primary
                        : DshColors.textMuted,
                  ),
                ),
                const SizedBox(width: 10),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        transport.name.isEmpty ? transport.url : transport.name,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: TextStyle(
                          fontSize: 12,
                          fontFamily: transport.name.isEmpty
                              ? 'monospace'
                              : null,
                        ),
                      ),
                      if (transport.name.isNotEmpty)
                        Text(
                          transport.url,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: const TextStyle(
                            fontSize: 10,
                            color: DshColors.textMuted,
                            fontFamily: 'monospace',
                          ),
                        ),
                      const SizedBox(height: 3),
                      Row(
                        children: [
                          Container(
                            width: 6,
                            height: 6,
                            decoration: BoxDecoration(
                              color: color,
                              shape: BoxShape.circle,
                            ),
                          ),
                          const SizedBox(width: 5),
                          Expanded(
                            child: Text(
                              transport.current ? '当前 · $detail' : detail,
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: TextStyle(
                                color: transport.current
                                    ? DshColors.primary
                                    : DshColors.textMuted,
                                fontSize: 11,
                              ),
                            ),
                          ),
                        ],
                      ),
                    ],
                  ),
                ),
                if (transport.readOnly)
                  const Padding(
                    padding: EdgeInsets.symmetric(horizontal: 8),
                    child: Icon(
                      Icons.lock_outline,
                      size: 14,
                      color: DshColors.textMuted,
                    ),
                  ),
                if (!transport.current && !transport.readOnly)
                  Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      _TransportAction(
                        icon: Icons.arrow_upward,
                        tooltip: '上移优先级',
                        onPressed: onMoveUp,
                      ),
                      _TransportAction(
                        icon: Icons.arrow_downward,
                        tooltip: '下移优先级',
                        onPressed: onMoveDown,
                      ),
                      _TransportAction(
                        icon: Icons.close,
                        tooltip: '移除线路',
                        onPressed: onRemove,
                      ),
                    ],
                  ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

class _TransportAction extends StatelessWidget {
  const _TransportAction({
    required this.icon,
    required this.tooltip,
    this.onPressed,
  });

  final IconData icon;
  final String tooltip;
  final VoidCallback? onPressed;

  @override
  Widget build(BuildContext context) {
    return IconButton(
      onPressed: onPressed,
      tooltip: tooltip,
      iconSize: 16,
      visualDensity: VisualDensity.compact,
      constraints: const BoxConstraints(minWidth: 30, minHeight: 30),
      padding: EdgeInsets.zero,
      icon: Icon(icon),
    );
  }
}

class _RenameDeviceDialog extends StatefulWidget {
  const _RenameDeviceDialog({required this.initialName});

  final String initialName;

  @override
  State<_RenameDeviceDialog> createState() => _RenameDeviceDialogState();
}

class _RenameDeviceDialogState extends State<_RenameDeviceDialog> {
  late final _controller = TextEditingController(text: widget.initialName);

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return AlertDialog(
      title: const Text('重命名设备'),
      content: TextField(
        controller: _controller,
        autofocus: true,
        maxLength: 64,
        decoration: const InputDecoration(labelText: '设备名'),
        onSubmitted: (value) => Navigator.pop(context, value),
      ),
      actions: [
        TextButton(
          onPressed: () => Navigator.pop(context),
          child: const Text('取消'),
        ),
        TextButton(
          onPressed: () => Navigator.pop(context, _controller.text),
          child: const Text('保存'),
        ),
      ],
    );
  }
}

class _DeviceTile extends StatelessWidget {
  const _DeviceTile({
    required this.device,
    this.onRename,
    this.onRevoke,
    this.onScope,
  });

  final DshDevice device;
  final VoidCallback? onRename;
  final VoidCallback? onRevoke;
  final VoidCallback? onScope;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.only(bottom: 8),
      child: DshGlass(
        radius: 14,
        padding: const EdgeInsets.fromLTRB(12, 10, 6, 10),
        child: Row(
          children: [
            Container(
              width: 30,
              height: 30,
              decoration: BoxDecoration(
                color: DshColors.surfaceHigh,
                borderRadius: BorderRadius.circular(DshRadius.inner),
              ),
              child: const Icon(
                Icons.smartphone,
                size: 16,
                color: DshColors.textMuted,
              ),
            ),
            const SizedBox(width: 10),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    children: [
                      Flexible(
                        child: Text(
                          device.name.trim().isEmpty ? '未命名设备' : device.name,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: const TextStyle(
                            fontSize: 14,
                            fontWeight: FontWeight.w500,
                          ),
                        ),
                      ),
                      if (device.current) ...[
                        const SizedBox(width: 6),
                        const DshStatusPill(
                          label: '本机',
                          color: DshColors.primary,
                        ),
                      ],
                    ],
                  ),
                  const SizedBox(height: 3),
                  Text(
                    '${scopeLabel(device.scope)} · ${relativeTime(device.lastSeenAt)}',
                    style: const TextStyle(
                      color: DshColors.textMuted,
                      fontSize: 11,
                    ),
                  ),
                ],
              ),
            ),
            if (onRename != null)
              IconButton(
                onPressed: onRename,
                tooltip: '重命名',
                iconSize: 18,
                visualDensity: VisualDensity.compact,
                constraints: const BoxConstraints(minWidth: 36, minHeight: 36),
                icon: const Icon(Icons.edit_outlined),
              ),
            if (onScope != null)
              TextButton(onPressed: onScope, child: const Text('权限')),
            if (onRevoke != null)
              TextButton(
                onPressed: onRevoke,
                style: TextButton.styleFrom(foregroundColor: DshColors.danger),
                child: const Text('撤销'),
              ),
          ],
        ),
      ),
    );
  }
}

class _GlassStrengthRow extends StatelessWidget {
  const _GlassStrengthRow({required this.bridge});

  final DshBridge bridge;

  @override
  Widget build(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        ValueListenableBuilder<DshGlassStrength>(
          valueListenable: dshGlassStrength,
          builder: (context, current, _) => Wrap(
            spacing: 8,
            runSpacing: 8,
            children: [
              for (final strength in DshGlassStrength.values)
                ChoiceChip(
                  label: Text(strength.label),
                  selected: current == strength,
                  onSelected: (_) => bridge
                      .setGlassStrength(strength)
                      .catchError((Object error) {
                        if (context.mounted) showBridgeError(context, error);
                      }),
                ),
            ],
          ),
        ),
        const SizedBox(height: 6),
        const Text(
          '全玻璃：悬浮层模糊，卡片与列表透出环境光。\n仅悬浮层：只有顶栏、输入栏和弹层有玻璃。\n关闭：全部实心，最省电。',
          style: TextStyle(
            color: DshColors.textMuted,
            fontSize: 11,
            height: 1.45,
          ),
        ),
      ],
    );
  }
}
