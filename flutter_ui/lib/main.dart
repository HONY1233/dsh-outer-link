import 'dart:async';

import 'package:material_ui/material_ui.dart';
import 'package:flutter/services.dart';

import 'bridge.dart';
import 'glass.dart';
import 'models.dart';
import 'screens/conversation_screen.dart';
import 'screens/pair_screen.dart';
import 'screens/sessions_screen.dart';
import 'theme.dart';
import 'widgets.dart';

void main() {
  WidgetsFlutterBinding.ensureInitialized();
  SystemChrome.setEnabledSystemUIMode(SystemUiMode.edgeToEdge);
  runApp(DshFlutterApp(bridge: DshBridge()));
}

class DshFlutterApp extends StatefulWidget {
  const DshFlutterApp({super.key, required this.bridge});

  final DshBridge bridge;

  @override
  State<DshFlutterApp> createState() => _DshFlutterAppState();
}

class _DshFlutterAppState extends State<DshFlutterApp>
    with WidgetsBindingObserver {
  DshAppState? _state;
  Object? _fatal;
  StreamSubscription<Map<String, dynamic>>? _subscription;

  /// Pairing link from a host deep link, shown on the pair screen.
  String? _pairUri;

  /// Session link that arrived before a credential was available.
  String? _pendingSession;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    widget.bridge.setDeepLinkHandler(_onDeepLink);
    _connect();
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _subscription?.cancel();
    super.dispose();
  }

  Future<void> _connect() async {
    // Subscribe before the snapshot so a state change between the two is not
    // lost; revision ordering discards a stale snapshot.
    _subscription ??= widget.bridge.states.listen(
      _onState,
      onError: (Object error) {
        if (!mounted) return;
        setState(() => _fatal = error);
      },
    );
    // Replays a link that arrived before main() installed the handler.
    final buffered = await widget.bridge.ready();
    if (buffered != null) _onDeepLink(buffered);
    await _refreshSnapshot();
  }

  void _onDeepLink(Map<String, dynamic> link) {
    if (!mounted) return;
    switch (link['type']) {
      case 'pair':
        final uri = link['uri'];
        if (uri is String && uri.isNotEmpty) {
          // A link scanned while already paired adds a second computer
          // instead of replacing the current one.
          if (_state?.credentials != null) {
            widget.bridge.beginAddHost().catchError((Object _) {});
          }
          setState(() => _pairUri = uri);
        }
      case 'session':
        final id = link['sessionId'];
        if (id is String && id.isNotEmpty) {
          _pendingSession = id;
          _applyPendingSession();
        }
    }
  }

  void _applyPendingSession() {
    final id = _pendingSession;
    final state = _state;
    if (id == null || state == null || state.credentials == null) return;
    _pendingSession = null;
    widget.bridge.openSession(id).catchError((Object error) {
      if (mounted) showBridgeError(context, error);
    });
  }

  Future<void> _refreshSnapshot() async {
    try {
      final next = await widget.bridge.snapshot();
      if (!mounted) return;
      setState(() {
        _fatal = null;
        if (_state == null || next.revision >= _state!.revision) {
          _state = next;
        }
      });
      _applyPendingSession();
    } catch (error) {
      if (!mounted) return;
      if (_state == null) setState(() => _fatal = error);
    }
  }

  void _onState(Map<String, dynamic> map) {
    if (!mounted) return;
    final next = DshAppState.fromMap(map);
    if (_state != null && next.revision < _state!.revision) return;
    setState(() {
      _state = next;
      _fatal = null;
    });
    _applyPendingSession();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) {
      // Let the core re-check the preferred transport, then refresh the view.
      widget.bridge.appResumed().catchError((Object _) {});
      _refreshSnapshot();
    }
  }

  @override
  Widget build(BuildContext context) {
    final state = _state;
    return MaterialApp(
      title: 'DSH',
      debugShowCheckedModeBanner: false,
      theme: buildDshTheme(),
      home: state == null
          ? _Splash(error: _fatal, onRetry: _connect)
          : state.credentials == null
          ? PairScreen(
              bridge: widget.bridge,
              state: state,
              initialUri: _pairUri,
            )
          : state.addingHost
          ? PopScope(
              canPop: false,
              onPopInvokedWithResult: (didPop, _) {
                if (!didPop) widget.bridge.cancelAddHost();
              },
              child: PairScreen(
                bridge: widget.bridge,
                state: state,
                initialUri: _pairUri,
                adding: true,
                onCancel: () => widget.bridge.cancelAddHost(),
              ),
            )
          : state.conversation != null
          ? ConversationScreen(bridge: widget.bridge, state: state)
          : SessionsScreen(bridge: widget.bridge, state: state),
    );
  }
}

class _Splash extends StatelessWidget {
  const _Splash({this.error, required this.onRetry});

  final Object? error;
  final Future<void> Function() onRetry;

  @override
  Widget build(BuildContext context) {
    return DshBackdrop(
      child: Scaffold(
        backgroundColor: Colors.transparent,
        body: Center(
          child: Padding(
            padding: const EdgeInsets.all(32),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                const Icon(
                  Icons.phone_iphone,
                  size: 48,
                  color: DshColors.primary,
                ),
                const SizedBox(height: 18),
                if (error == null)
                  const CircularProgressIndicator()
                else ...[
                  Text(
                    'Flutter 桥接失败',
                    style: Theme.of(context).textTheme.titleMedium,
                  ),
                  const SizedBox(height: 8),
                  SelectableText(
                    '$error',
                    textAlign: TextAlign.center,
                    style: const TextStyle(
                      color: DshColors.textMuted,
                      fontSize: 12,
                    ),
                  ),
                  const SizedBox(height: 16),
                  FilledButton(onPressed: onRetry, child: const Text('重试')),
                  TextButton(
                    onPressed: () => SystemNavigator.pop(),
                    child: const Text('返回原生界面'),
                  ),
                ],
              ],
            ),
          ),
        ),
      ),
    );
  }
}
