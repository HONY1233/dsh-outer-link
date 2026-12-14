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
                      widget.adding ? '连接另一台电脑' : '连接 DSH 宿主',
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
