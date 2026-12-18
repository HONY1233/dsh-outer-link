import 'dart:async';

import 'package:material_ui/material_ui.dart';
import 'package:flutter/services.dart';

import 'bridge.dart';
import 'models.dart';
import 'screens/conversation_screen.dart';
import 'screens/pair_screen.dart';
import 'screens/sessions_screen.dart';
import 'splash.dart';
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
  String? _pendingSessionEdition;
  String? _pendingSessionInstanceId;

  /// Push deep link `target=dock` should open the DockSheet on arrival.
  bool _pendingDock = false;

  /// Notification permission is requested once after `ready`, before the
  /// first task completes; denial never clears credentials or changes phase.
  bool _notificationPermissionRequested = false;

  /// Startup splash state. The pixel whale plays one full pass in full view
  /// once the platform splash is gone, and the app waits for it as well as
  /// the first bridge state before entering.
  Timer? _splashFallback;
  Timer? _splashAnimationFallback;
  StreamSubscription<void>? _splashSub;
  bool _systemSplashGone = false;
  bool _splashAnimationDone = false;

  bool get _splashReady => _systemSplashGone && _splashAnimationDone;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _splashSub = widget.bridge.splashExits.listen((_) => _onSystemSplashGone());
    widget.bridge.setDeepLinkHandler(_onDeepLink);
    // Safety net only: if the platform never reports its splash exit (for
    // example an unusual activity recreation), never keep the app behind the
    // brand card forever.
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted) return;
      _splashFallback = Timer(const Duration(seconds: 5), _onSystemSplashGone);
    });
    _connect();
  }

  /// Unlocks the splash animation only once the card is really on screen:
  /// Android 12+ keeps its own splash window over this isolate for up to a
  /// couple of seconds after the first frame.
  void _onSystemSplashGone() {
    if (!mounted || _systemSplashGone) return;
    _splashFallback?.cancel();
    setState(() => _systemSplashGone = true);
    // If the atlas fails or cannot be decoded the whale reports completion
    // right away; this timer only releases a genuinely stuck animation.
    _splashAnimationFallback = Timer(const Duration(seconds: 8), () {
      if (mounted) setState(() => _splashAnimationDone = true);
    });
  }

  void _onSplashAnimationCompleted() {
    if (!mounted) return;
    _splashAnimationFallback?.cancel();
    if (_splashAnimationDone) return;
    setState(() => _splashAnimationDone = true);
  }

  @override
  void dispose() {
    _splashFallback?.cancel();
    _splashAnimationFallback?.cancel();
    _splashSub?.cancel();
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
        final target = link['target'];
        if (target == 'dock') _pendingDock = true;
        if (id is String && id.isNotEmpty) {
          _pendingSession = id;
          _pendingSessionEdition = link['edition']?.toString();
          _pendingSessionInstanceId = link['instanceId']?.toString();
          _applyPendingSession();
        }
    }
  }

  void _applyPendingSession() {
    final id = _pendingSession;
    final state = _state;
    if (id == null || state == null || state.credentials == null) return;
    _pendingSession = null;
    final edition = _pendingSessionEdition;
    final instanceId = _pendingSessionInstanceId;
    _pendingSessionEdition = null;
    _pendingSessionInstanceId = null;
    widget.bridge
        .openSession(id, edition: edition, instanceId: instanceId)
        .catchError((Object error) {
          if (mounted) showBridgeError(context, error);
        });
  }

  Future<void> _refreshSnapshot() async {
    try {
      final next = await widget.bridge.snapshot();
      if (!mounted) return;
      setState(() {
        _fatal = null;
        if (_state == null || next.revision > _state!.revision) {
          _state = next;
        }
      });
      _applyPendingSession();
      _maybeRequestNotificationPermission();
    } catch (error) {
      if (!mounted) return;
      if (_state == null) setState(() => _fatal = error);
    }
  }

  void _maybeRequestNotificationPermission() {
    if (_notificationPermissionRequested) return;
    final state = _state;
    if (state == null || state.credentials == null) return;
    _notificationPermissionRequested = true;
    widget.bridge.requestNotificationPermission().catchError((Object _) {
      return 'unknown';
    });
  }

  void _onState(Map<String, dynamic> map) {
    if (!mounted) return;
    final next = DshAppState.fromMap(map);
    // Equal revisions are duplicate snapshots; drop them too.
    if (_state != null && next.revision <= _state!.revision) return;
    setState(() {
      _state = next;
      _fatal = null;
    });
    _applyPendingSession();
    _maybeRequestNotificationPermission();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) {
      // Let the core re-check the preferred transport, then refresh the view.
      widget.bridge.appResumed().catchError((Object _) {});
      _refreshSnapshot();
    }
  }

  Widget _conversation({
    required DshBridge bridge,
    required DshAppState state,
  }) {
    final openDock = _pendingDock;
    if (openDock) {
      WidgetsBinding.instance.addPostFrameCallback((_) => _pendingDock = false);
    }
    return ConversationScreen(
      bridge: bridge,
      state: state,
      openDockSheetInitially: openDock,
    );
  }

  @override
  Widget build(BuildContext context) {
    final state = _state;
    return MaterialApp(
      title: 'DeepSeek Harness',
      debugShowCheckedModeBanner: false,
      theme: buildDshTheme(),
      home: state == null || !_splashReady
          ? SplashScreen(
              error: _fatal,
              onRetry: _connect,
              animationActive: _systemSplashGone,
              onAnimationCompleted: _onSplashAnimationCompleted,
            )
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
          : state.sessionListFallback
          ? SessionsScreen(bridge: widget.bridge, state: state)
          : _conversation(bridge: widget.bridge, state: state),
    );
  }
}
