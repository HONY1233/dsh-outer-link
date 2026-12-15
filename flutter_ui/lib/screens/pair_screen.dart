import 'dart:async';

import 'package:material_ui/material_ui.dart';
import 'package:flutter/services.dart';

import '../bridge.dart';
import '../glass.dart';
import '../models.dart';
import '../theme.dart';
import '../widgets.dart';

class PairScreen extends StatefulWidget {
  const PairScreen({
    super.key,
    required this.bridge,
    required this.state,
    this.initialUri,
    this.adding = false,
    this.onCancel,
  });

  final DshBridge bridge;
  final DshAppState state;

  /// A pairing link delivered through the host (deep link / notification).
  final String? initialUri;

  /// Pairing a second computer while the current one keeps its credential.
  final bool adding;

  /// Leave the add-computer flow and return to the current host.
  final VoidCallback? onCancel;

  @override
  State<PairScreen> createState() => _PairScreenState();
}

class _PairScreenState extends State<PairScreen> {
  late final _uri = TextEditingController(text: widget.initialUri ?? '');
  final _baseUrl = TextEditingController();
  String? _localError;
  bool _scanning = false;
  bool _discovering = false;
  List<DshLanHost> _lanHosts = const [];
  String? _lanError;
  String? _lanNotice;
  StreamSubscription<List<DshLanHost>>? _lanHostSubscription;
  StreamSubscription<String>? _lanErrorSubscription;

  @override
  void initState() {
    super.initState();
    _lanHostSubscription = widget.bridge.lanHosts.listen((hosts) {
      if (!mounted) return;
      setState(() {
        _lanHosts = hosts;
        if (hosts.isNotEmpty) _lanError = null;
      });
    });
    _lanErrorSubscription = widget.bridge.lanErrors.listen((message) {
      if (!mounted) return;
      setState(() {
        _discovering = false;
        _lanError = message;
      });
    });
  }

  Future<void> _toggleDiscovery() async {
    if (_discovering) {
      await widget.bridge.stopLanDiscovery().catchError((Object _) {});
      if (mounted) {
        setState(() {
          _discovering = false;
          _lanNotice = null;
        });
      }
      return;
    }
    setState(() {
      _discovering = true;
      _lanError = null;
      _lanNotice = null;
      _lanHosts = const [];
    });
    try {
      await widget.bridge.startLanDiscovery();
    } catch (error) {
      if (!mounted) return;
      setState(() {
        _discovering = false;
        _lanError = error is PlatformException
            ? error.message ?? '局域网发现失败'
            : '局域网发现失败';
      });
    }
  }

  void _chooseLanHost(DshLanHost host) {
    _baseUrl.text = host.baseUrl;
    setState(() {
      _lanNotice = '已填入「${host.name}」的地址，继续扫码或粘贴配对串';
    });
  }

  @override
  void didUpdateWidget(covariant PairScreen oldWidget) {
    super.didUpdateWidget(oldWidget);
    final uri = widget.initialUri;
    if (uri != null && uri.isNotEmpty && uri != oldWidget.initialUri) {
      _uri.text = uri;
    }
  }

  @override
  void dispose() {
    _lanHostSubscription?.cancel();
    _lanErrorSubscription?.cancel();
    if (_discovering) {
      unawaited(widget.bridge.stopLanDiscovery().catchError((Object _) {}));
    }
    _uri.dispose();
    _baseUrl.dispose();
    super.dispose();
  }

  Future<void> _scan() async {
    setState(() {
      _scanning = true;
      _localError = null;
    });
    try {
      final uri = await widget.bridge.scanPairQr();
      if (!mounted) return;
      setState(() => _uri.text = uri);
    } on PlatformException catch (error) {
      if (!mounted) return;
      // Closing the scanner is a normal outcome, not an error worth a banner.
      if (error.message?.contains('取消') != true) {
        setState(() => _localError = error.message ?? '扫码失败');
      }
    } catch (error) {
      if (mounted) showBridgeError(context, error);
    } finally {
      if (mounted) setState(() => _scanning = false);
    }
  }

  Future<void> _pair() async {
    final uri = _uri.text.trim();
    if (uri.isEmpty) {
      setState(() => _localError = '先粘贴 dshpair:// 配对串');
      return;
    }
    setState(() => _localError = null);
    try {
      await widget.bridge.pair(uri, baseUrl: _baseUrl.text.trim());
    } catch (error) {
      if (mounted) showBridgeError(context, error);
    }
  }

  @override
  Widget build(BuildContext context) {
    final state = widget.state;
    final busy = state.pairing || _scanning;
    return DshBackdrop(
      child: Scaffold(
        backgroundColor: Colors.transparent,
        appBar: widget.adding
            ? DshGlassAppBar(
                leading: IconButton(
                  icon: const Icon(Icons.arrow_back),
                  tooltip: '返回',
                  onPressed: widget.onCancel,
                ),
                title: const Text('添加电脑'),
                centerTitle: false,
              )
            : null,
        body: SafeArea(
          child: Center(
            child: SingleChildScrollView(
              padding: const EdgeInsets.fromLTRB(24, 32, 24, 24),
              child: ConstrainedBox(
                constraints: const BoxConstraints(maxWidth: 460),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Center(
                      child: SizedBox(
                        width: 96,
                        height: 96,
                        child: DshGlass(
                          radius: 28,
                          color: DshColors.primary.withValues(alpha: 0.10),
                          borderColor: DshColors.primary.withValues(
                            alpha: 0.25,
                          ),
                          child: const Icon(
                            Icons.phone_iphone,
                            size: 42,
                            color: DshColors.primary,
                          ),
                        ),
                      ),
                    ),
                    const SizedBox(height: 24),
                    Text(
                      widget.adding ? '连接另一台电脑' : '连接 DeepSeek Harness',
                      textAlign: TextAlign.center,
                      style: TextStyle(
                        fontSize: 26,
                        height: 1.25,
                        fontWeight: FontWeight.w700,
                        letterSpacing: -0.3,
                      ),
                    ),
                    const SizedBox(height: 8),
                    const Text(
                      '扫描电脑上生成的配对二维码。\n也可以粘贴配对串，手动连接。',
                      textAlign: TextAlign.center,
                      style: TextStyle(
                        color: DshColors.textMuted,
                        fontSize: 14,
                        height: 1.55,
                      ),
                    ),
                    const SizedBox(height: 28),
                    ConstrainedBox(
                      constraints: const BoxConstraints(minHeight: 52),
                      child: FilledButton.icon(
                        onPressed: busy ? null : _scan,
                        icon: _scanning
                            ? const SizedBox(
                                width: 18,
                                height: 18,
                                child: CircularProgressIndicator(
                                  strokeWidth: 2,
                                  color: DshColors.onPrimary,
                                ),
                              )
                            : const Icon(Icons.qr_code_scanner, size: 20),
                        label: Text(_scanning ? '正在打开相机…' : '扫描二维码'),
                      ),
                    ),
                    const SizedBox(height: 12),
                    OutlinedButton.icon(
                      onPressed: busy ? null : _toggleDiscovery,
                      icon: _discovering
                          ? const SizedBox(
                              width: 16,
                              height: 16,
                              child: CircularProgressIndicator(strokeWidth: 2),
                            )
                          : const Icon(Icons.wifi_find, size: 20),
                      label: Text(_discovering ? '正在查找局域网宿主…' : '发现局域网宿主'),
                    ),
                    if (_discovering && _lanHosts.isEmpty) ...[
                      const SizedBox(height: 8),
                      const Text(
                        '需要与电脑处于同一局域网，且宿主已开启 v2 局域网入口与 mDNS。',
                        textAlign: TextAlign.center,
                        style: TextStyle(
                          color: DshColors.textMuted,
                          fontSize: 12,
                        ),
                      ),
                    ],
                    if (_lanError != null) ...[
                      const SizedBox(height: 10),
                      ErrorBanner(_lanError!),
                    ],
                    if (_lanNotice != null) ...[
                      const SizedBox(height: 10),
                      Text(
                        _lanNotice!,
                        textAlign: TextAlign.center,
                        style: const TextStyle(
                          color: DshColors.primary,
                          fontSize: 12,
                        ),
                      ),
                    ],
                    if (_lanHosts.isNotEmpty) ...[
                      const SizedBox(height: 10),
                      for (final host in _lanHosts)
                        Card(
                          margin: const EdgeInsets.only(bottom: 8),
                          child: ListTile(
                            leading: const Icon(Icons.computer, size: 22),
                            title: Text(
                              host.name.trim().isEmpty
                                  ? host.baseUrl
                                  : host.name,
                            ),
                            subtitle: Text(
                              host.baseUrl,
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                            ),
                            onTap: () => _chooseLanHost(host),
                          ),
                        ),
                    ],
                    const SizedBox(height: 24),
                    Row(
                      children: [
                        const Expanded(child: Divider()),
                        Padding(
                          padding: const EdgeInsets.symmetric(horizontal: 10),
                          child: Text(
                            '或手动连接',
                            style: TextStyle(
                              color: DshColors.textMuted.withValues(alpha: 0.9),
                              fontSize: 11,
                            ),
                          ),
                        ),
                        const Expanded(child: Divider()),
                      ],
                    ),
                    const SizedBox(height: 16),
                    TextField(
                      controller: _uri,
                      minLines: 2,
                      maxLines: 4,
                      autocorrect: false,
                      style: const TextStyle(fontSize: 13, height: 1.45),
                      decoration: const InputDecoration(
                        labelText: '配对串',
                        hintText: 'dshpair://v1?data=…',
                      ),
                    ),
                    const SizedBox(height: 12),
                    TextField(
                      controller: _baseUrl,
                      keyboardType: TextInputType.url,
                      autocorrect: false,
                      style: const TextStyle(fontSize: 13),
                      decoration: const InputDecoration(
                        labelText: '宿主地址（可选）',
                        hintText: 'http://192.168.1.20:3090',
                      ),
                    ),
                    if (state.pairError != null) ...[
                      const SizedBox(height: 12),
                      ErrorBanner(state.pairError),
                    ],
                    if (_localError != null) ...[
                      const SizedBox(height: 12),
                      ErrorBanner(_localError),
                    ],
                    const SizedBox(height: 20),
                    ConstrainedBox(
                      constraints: const BoxConstraints(minHeight: 52),
                      child: FilledButton(
                        onPressed: state.pairing ? null : _pair,
                        child: state.pairing
                            ? const SizedBox(
                                width: 20,
                                height: 20,
                                child: CircularProgressIndicator(
                                  strokeWidth: 2,
                                  color: DshColors.onPrimary,
                                ),
                              )
                            : const Text('配对'),
                      ),
                    ),
                    const SizedBox(height: 10),
                    TextButton(
                      onPressed: () => SystemNavigator.pop(),
                      child: const Text('返回原生界面'),
                    ),
                  ],
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}
