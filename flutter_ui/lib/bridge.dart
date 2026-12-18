import 'dart:async';
import 'dart:convert';

import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';

import 'glass.dart';
import 'models.dart';

/// Version label reported by the Kotlin host, e.g. `0.1.0 (1)`.
final ValueNotifier<String> dshAppVersion = ValueNotifier<String>('');

/// Typed facade over the Kotlin bridge.
///
/// Commands are fire-and-observe: most methods return once the command is
/// accepted, and the resulting state arrives on [states]. Credentials never
/// cross this channel; only display fields do.
class DshBridge {
  DshBridge({MethodChannel? methods, EventChannel? events})
    : _methods = methods ?? const MethodChannel('dev.dsh.mobile/bridge'),
      _events = events ?? const EventChannel('dev.dsh.mobile/state');

  final MethodChannel _methods;
  final EventChannel _events;
  Stream<Map<String, dynamic>>? _states;

  /// Loaded attachment bytes, pushed once each as `attachmentImage` calls so
  /// they never inflate the full-state payload.
  final Map<String, String> _imageCache = {};
  final StreamController<Map<String, String>> _images =
      StreamController<Map<String, String>>.broadcast();

  Stream<Map<String, String>> get attachmentImages => _images.stream;

  Map<String, String> get imageCache => Map.unmodifiable(_imageCache);

  /// Terminal transcript increments: `{terminalId, text, reset}`. `reset` means
  /// replace the buffer (first chunk, or the host trimmed the head).
  final StreamController<Map<String, dynamic>> _terminalOutput =
      StreamController<Map<String, dynamic>>.broadcast();

  Stream<Map<String, dynamic>> get terminalOutput => _terminalOutput.stream;

  /// Hosts found by `_dsh-v2._tcp` DNS-SD browsing while the pair screen is open.
  final StreamController<List<DshLanHost>> _lanHosts =
      StreamController<List<DshLanHost>>.broadcast();

  Stream<List<DshLanHost>> get lanHosts => _lanHosts.stream;

  final StreamController<String> _lanErrors =
      StreamController<String>.broadcast();

  Stream<String> get lanErrors => _lanErrors.stream;

  /// Emitted once the platform's own splash window is gone. On Android 12+ the
  /// system splash covers the Flutter view for a while after the first frame,
  /// so the branded card may only start its minimum display after this.
  final StreamController<void> _splashExits =
      StreamController<void>.broadcast();

  Stream<void> get splashExits => _splashExits.stream;

  Stream<Map<String, dynamic>> get states =>
      _states ??= _events.receiveBroadcastStream().map((event) {
        final map = Map<String, dynamic>.from(event as Map);
        if (map['type'] != 'state') {
          throw StateError('unknown bridge event: ${map['type']}');
        }
        return Map<String, dynamic>.from(map['state'] as Map);
      });

  Future<DshAppState> snapshot() async {
    final raw = await _methods.invokeMethod<Map>('snapshot');
    if (raw == null) throw StateError('empty bridge snapshot');
    final map = Map<String, dynamic>.from(raw);
    if (map['ok'] != true) {
      throw StateError('snapshot failed: ${map['error']}');
    }
    return DshAppState.fromMap(map['state'] as Map);
  }

  Future<void> pair(String uri, {String baseUrl = ''}) =>
      _invoke('pair', {'uri': uri, 'baseUrl': baseUrl});

  /// Opens the native QR scanner and returns the first `dshpair://` payload.
  ///
  /// Cancelling surfaces as a [PlatformException] with `code == 'scanPairQr'`;
  /// callers usually just ignore it.
  Future<String> scanPairQr() async {
    final raw = await _methods.invokeMethod<Map>('scanPairQr');
    final map = raw == null
        ? const <String, dynamic>{}
        : Map<String, dynamic>.from(raw);
    final uri = map['uri'];
    if (map['ok'] != true || uri is! String || uri.isEmpty) {
      throw PlatformException(
        code: 'scanPairQr',
        message: map['error']?.toString() ?? '扫码没有返回配对串',
      );
    }
    return uri;
  }

  /// Installs the handler for links and image pushes while the app runs.
  void setDeepLinkHandler(void Function(Map<String, dynamic> link) handler) {
    _methods.setMethodCallHandler((call) async {
      if (call.method == 'attachmentImage') {
        final raw = call.arguments;
        if (raw is Map) {
          final id = raw['attachmentId'];
          final data = raw['data'];
          if (id is String && data is String) {
            _imageCache[id] = data;
            _images.add({id: data});
          }
        }
        return null;
      }
      if (call.method == 'terminalOutput') {
        final raw = call.arguments;
        if (raw is Map) {
          _terminalOutput.add(Map<String, dynamic>.from(raw));
        }
        return null;
      }
      if (call.method == 'systemSplashGone') {
        _splashExits.add(null);
        return null;
      }
      if (call.method == 'lanHosts') {
        final raw = call.arguments;
        if (raw is Map) {
          final list = raw['hosts'];
          if (list is List) {
            _lanHosts.add(
              list
                  .whereType<Map>()
                  .map(DshLanHost.fromMap)
                  .toList(growable: false),
            );
          }
        }
        return null;
      }
      if (call.method == 'lanError') {
        _lanErrors.add(call.arguments?.toString() ?? '局域网发现失败');
        return null;
      }
      if (call.method != 'deepLink') return null;
      final raw = call.arguments;
      if (raw is Map) handler(Map<String, dynamic>.from(raw));
      return null;
    });
  }

  /// Marks Dart as listening and returns a link buffered by the host, if any.
  Future<Map<String, dynamic>?> ready() async {
    final raw = await _methods.invokeMethod<Map>('ready');
    if (raw == null) return null;
    dshGlassStrength.value = DshGlassStrength.parse(raw['glassStrength']);
    final versionName = raw['versionName']?.toString().trim() ?? '';
    final versionCode = raw['versionCode']?.toString().trim() ?? '';
    dshAppVersion.value = versionName.isEmpty
        ? ''
        : versionCode.isEmpty
        ? versionName
        : '$versionName ($versionCode)';
    final link = raw['deepLink'];
    return link is Map ? Map<String, dynamic>.from(link) : null;
  }

  /// Persists the glass intensity in the Kotlin `UiPrefs` store; the notifier
  /// updates immediately so the switch never waits for a round trip.
  Future<void> setGlassStrength(DshGlassStrength strength) async {
    dshGlassStrength.value = strength;
    await _invoke('setGlassStrength', {'value': strength.value});
  }

  Future<void> unpair() => _invoke('unpair');

  /// Ask the platform for notification permission at most once after `ready`.
  /// Returns granted|denied|previously-denied|unsupported|cancelled.
  Future<String> requestNotificationPermission() async {
    final raw = await _methods.invokeMethod<Map>(
      'requestNotificationPermission',
    );
    return raw?['status']?.toString() ?? 'unknown';
  }

  /// Start/stop native DNS-SD browsing for `_dsh-v2._tcp`.
  Future<void> startLanDiscovery() => _invoke('startLanDiscovery');

  Future<void> stopLanDiscovery() => _invoke('stopLanDiscovery');

  Future<void> beginAddHost() => _invoke('beginAddHost');

  Future<void> cancelAddHost() => _invoke('cancelAddHost');

  Future<void> switchHost(String deviceId) =>
      _invoke('switchHost', {'deviceId': deviceId});

  Future<void> forgetHost(String deviceId) =>
      _invoke('forgetHost', {'deviceId': deviceId});

  Future<void> renameHost(String deviceId, String alias) =>
      _invoke('renameHost', {'deviceId': deviceId, 'alias': alias});

  Future<void> refreshSessions() => _invoke('refreshSessions');

  Future<void> createSession({String? workspaceId, String? agentPreset}) =>
      _invoke('createSession', {
        'workspaceId': ?workspaceId,
        'agentPreset': ?agentPreset,
      });

  /// Load the host Agent preset roster for blank-session mode selection.
  Future<void> loadAgentPresets({bool refresh = false}) =>
      _invoke('loadAgentPresets', {'refresh': refresh});

  /// Switch the open blank session's mode (host rejects after the first turn).
  Future<void> selectSessionMode(String agentPreset) =>
      _invoke('selectSessionMode', {'agentPreset': agentPreset});

  Future<void> clearModeError() => _invoke('clearModeError');

  Future<void> refreshWorkspaces() => _invoke('refreshWorkspaces');

  Future<void> openWorkspace(String workspaceId) =>
      _invoke('openWorkspace', {'workspaceId': workspaceId});

  Future<void> browseWorkspace(String path, {String? targetKey}) =>
      _invoke('browseWorkspace', {
        'path': path,
        if (targetKey != null && targetKey.isNotEmpty) 'targetKey': targetKey,
      });

  Future<void> closeWorkspaceBrowser() => _invoke('closeWorkspaceBrowser');

  Future<void> openWorkspaceFile(String path, {String? targetKey}) =>
      _invoke('openWorkspaceFile', {
        'path': path,
        if (targetKey != null && targetKey.isNotEmpty) 'targetKey': targetKey,
      });

  Future<void> closeWorkspaceFile() => _invoke('closeWorkspaceFile');

  /// Stage one file from the host's registered workspace as an attachment.
  Future<void> attachWorkspaceFile(String workspaceId, String path) => _invoke(
    'attachWorkspaceFile',
    {'workspaceId': workspaceId, 'path': path},
  );

  Future<void> loadGit(String workspaceId) =>
      _invoke('loadGit', {'workspaceId': workspaceId});

  Future<void> loadGitDiff(
    String workspaceId,
    String path, {
    bool staged = false,
  }) => _invoke('loadGitDiff', {
    'workspaceId': workspaceId,
    'path': path,
    'staged': staged,
  });

  Future<void> clearGit() => _invoke('clearGit');

  Future<void> loadStats() => _invoke('loadStats');

  Future<void> openTerminal() => _invoke('openTerminal');

  Future<void> closeTerminal() => _invoke('closeTerminal');

  Future<void> sendTerminal(String text, {bool submit = true}) =>
      _invoke('terminalInput', {'text': text, 'submit': submit});

  Future<void> clearTerminalError() => _invoke('clearTerminalError');

  /// Open the system picker; returns the chosen file name or null on cancel.
  Future<String?> pickAttachment({String accept = 'any'}) async {
    final raw = await _methods.invokeMethod<Map>('pickAttachment', {
      'accept': accept,
    });
    if (raw == null || raw['ok'] != true) return null;
    return raw['name'] as String? ?? '';
  }

  Future<void> removeDraftImage(int index) =>
      _invoke('removeDraftImage', {'index': index});

  Future<void> removeDraftFile(int index) =>
      _invoke('removeDraftFile', {'index': index});

  Future<void> clearUploadError() => _invoke('clearUploadError');

  Future<void> loadCommands() => _invoke('loadCommands');

  Future<void> loadSkills() => _invoke('loadSkills');

  Future<void> goalAction({
    required String sessionId,
    required String action,
    required String refId,
    required int refRevision,
    String? objective,
    int? maxGoalRounds,
  }) => _invoke('goalAction', {
    'sessionId': sessionId,
    'action': action,
    'refId': refId,
    'refRevision': refRevision,
    'objective': ?objective,
    'maxGoalRounds': ?maxGoalRounds,
  });

  Future<void> clearGoalNotice() => _invoke('clearGoalNotice');

  Future<void> lspQuery({
    required String operation,
    required String filePath,
    required String workspaceRoot,
    required int line,
    required int character,
  }) => _invoke('lspQuery', {
    'operation': operation,
    'filePath': filePath,
    'workspaceRoot': workspaceRoot,
    'line': line,
    'character': character,
  });

  Future<void> clearLspResult() => _invoke('clearLspResult');

  Future<void> loadCordisDirectory() => _invoke('loadCordisDirectory');

  Future<void> cordisQuery({
    required String sessionId,
    required String platform,
    required String provider,
    required String method,
    String? inputJson,
  }) => _invoke('cordisQuery', {
    'sessionId': sessionId,
    'platform': platform,
    'provider': provider,
    'method': method,
    'inputJson': ?inputJson,
  });

  Future<void> clearCordisResult() => _invoke('clearCordisResult');

  Future<void> loadFileReferences(String query) =>
      _invoke('loadFileReferences', {'query': query});

  Future<void> loadPermissionPresets() => _invoke('loadPermissionPresets');

  Future<void> setPermissionPreset(String value) =>
      _invoke('setPermissionPreset', {'value': value});

  Future<void> clearPermissionPresetError() =>
      _invoke('clearPermissionPresetError');

  Future<void> loadPrivilegedProviders() => _invoke('loadPrivilegedProviders');

  Future<void> loadPrivilegedSettingsRead() =>
      _invoke('loadPrivilegedSettingsRead');

  Future<void> loadPrivilegedAgentPresetRead(String agentPreset) =>
      _invoke('loadPrivilegedAgentPresetRead', {'agentPreset': agentPreset});

  Future<void> loadPrivilegedBalance() => _invoke('loadPrivilegedBalance');

  Future<void> downloadTransferFile(String fileId) =>
      _invoke('downloadTransferFile', {'fileId': fileId});

  Future<void> cancelTransferDownload() => _invoke('cancelTransferDownload');

  Future<void> loadAutomationTasks() => _invoke('loadAutomationTasks');

  Future<void> loadAutomationHistory(String id, {String? before}) => _invoke(
    'loadAutomationHistory',
    {'id': id, if (before != null && before.isNotEmpty) 'before': before},
  );

  Future<void> clearAutomationHistory() => _invoke('clearAutomationHistory');

  Future<void> createAutomationTask({
    required String title,
    required String prompt,
    required Map<String, dynamic> timing,
    String? sessionId,
    Map<String, dynamic>? target,
  }) => _invoke('createAutomationTask', {
    'title': title,
    'prompt': prompt,
    'timingJson': jsonEncode(timing),
    if (sessionId != null && sessionId.isNotEmpty) 'sessionId': sessionId,
    if (target != null) 'targetJson': jsonEncode(target),
  });

  Future<void> updateAutomationTask(
    String id, {
    required Map<String, dynamic> patch,
    String? expectedUpdatedAt,
  }) => _invoke('updateAutomationTask', {
    'id': id,
    'patchJson': jsonEncode(patch),
    'expectedUpdatedAt': ?expectedUpdatedAt,
  });

  Future<void> pauseAutomationTask(String id, {String? expectedUpdatedAt}) =>
      _invoke('pauseAutomationTask', {
        'id': id,
        'expectedUpdatedAt': ?expectedUpdatedAt,
      });

  Future<void> resumeAutomationTask(String id, {String? expectedUpdatedAt}) =>
      _invoke('resumeAutomationTask', {
        'id': id,
        'expectedUpdatedAt': ?expectedUpdatedAt,
      });

  Future<void> runAutomationTask(String id) =>
      _invoke('runAutomationTask', {'id': id});

  Future<void> deleteAutomationTask(
    String id, {
    String? sessionId,
    String? expectedUpdatedAt,
  }) => _invoke('deleteAutomationTask', {
    'id': id,
    if (sessionId != null && sessionId.isNotEmpty) 'sessionId': sessionId,
    'expectedUpdatedAt': ?expectedUpdatedAt,
  });

  Future<void> clearAutomationNotice() => _invoke('clearAutomationNotice');

  Future<void> loadMessageFeedback(String sessionId) =>
      _invoke('loadMessageFeedback', {'sessionId': sessionId});

  Future<void> clearMessageFeedback() => _invoke('clearMessageFeedback');

  Future<void> putMessageFeedback({
    required String sessionId,
    required String messageId,
    required String rating,
    String? note,
    String? ifVersion,
  }) => _invoke('putMessageFeedback', {
    'sessionId': sessionId,
    'messageId': messageId,
    'rating': rating,
    'note': ?note,
    'ifVersion': ?ifVersion,
  });

  Future<void> deleteMessageFeedback({
    required String sessionId,
    required String messageId,
    required String ifVersion,
  }) => _invoke('deleteMessageFeedback', {
    'sessionId': sessionId,
    'messageId': messageId,
    'ifVersion': ifVersion,
  });

  Future<void> recordSessionFeedback({
    required String sessionId,
    String? text,
    String? category,
  }) => _invoke('recordSessionFeedback', {
    'sessionId': sessionId,
    'text': ?text,
    'category': ?category,
  });

  Future<void> clearFeedbackNotice() => _invoke('clearFeedbackNotice');

  Future<void> resumeUpload() => _invoke('resumeUpload');

  Future<void> cancelUpload() => _invoke('cancelUpload');

  Future<void> loadAttachment(Map<String, dynamic> attachment) =>
      _invoke('loadAttachment', {
        'attachmentId': attachment['attachmentId'],
        'mediaType': attachment['mediaType'],
        'bytes': attachment['bytes'],
        'width': attachment['width'],
        'height': attachment['height'],
        'name': attachment['name'],
      });

  Future<void> openSession(
    String sessionId, {
    String? edition,
    String? instanceId,
  }) => _invoke('openSession', {
    'sessionId': sessionId,
    'edition': ?edition,
    'instanceId': ?instanceId,
  });

  Future<void> closeSession() => _invoke('closeSession');

  Future<void> loadOlder() => _invoke('loadOlder');

  /// Load the bounded 200-message range after [seq] (same fold/dedupe as
  /// [loadOlder], never a client-invented cursor generation).
  Future<void> loadThrough(int seq) =>
      _invoke('loadThrough', {'seq': seq});

  /// Search message content on the host.
  Future<void> searchSessions(String query) =>
      _invoke('searchSessions', {'query': query});

  Future<void> clearSearch() => _invoke('clearSearch');

  Future<void> renameSession(String sessionId, String title) =>
      _invoke('renameSession', {'sessionId': sessionId, 'title': title});

  Future<void> clearRenameError() => _invoke('clearRenameError');

  Future<void> pinSession(String sessionId, bool pinned) =>
      _invoke('pinSession', {'sessionId': sessionId, 'pinned': pinned});

  Future<void> archiveSession(String sessionId, bool archived) =>
      _invoke('archiveSession', {'sessionId': sessionId, 'archived': archived});

  /// Load the session-local model catalog (called when the picker opens).
  ///
  /// [refresh] forces a new host request even if the previous one is stuck.
  Future<void> loadModels({bool refresh = false}) =>
      _invoke('loadModels', {'refresh': refresh});

  Future<void> selectModel(
    String provider,
    String model, {
    String? reasoningEffort,
  }) => _invoke('selectModel', {
    'provider': provider,
    'model': model,
    'reasoningEffort': ?reasoningEffort,
  });

  /// `mode` is auto/queue/steer; queue and steer require a running session.
  Future<void> send(String text, {String mode = 'auto'}) =>
      _invoke('send', {'text': text, 'mode': mode});

  /// Load the paired computer's plugin inventory.
  Future<void> loadPlugins({bool refresh = false}) =>
      _invoke('loadPlugins', {'refresh': refresh});

  /// Toggle one plugin on the paired computer (admin only on the host).
  Future<void> setPluginEnabled(String id, bool enabled) =>
      _invoke('setPluginEnabled', {'id': id, 'enabled': enabled});

  /// Toggle one plugin bundle/group on the paired computer (admin only).
  Future<void> setPluginBundleEnabled(String id, bool enabled) =>
      _invoke('setPluginBundleEnabled', {'id': id, 'enabled': enabled});

  /// Refresh current-origin latency used by the drawer signal (throttled).
  Future<void> refreshConnection() => _invoke('refreshConnection');

  /// Right-drawer plugin content for the open session.
  Future<void> loadPluginContent({bool force = false}) =>
      _invoke('loadPluginContent', {'force': force});

  /// Append any new job output; the host cursor lives in the bridge state.
  Future<void> loadJobOutput(String jobId) =>
      _invoke('loadJobOutput', {'jobId': jobId});

  Future<void> stopJob(String jobId) => _invoke('stopJob', {'jobId': jobId});

  Future<void> loadDeliverable(String path) =>
      _invoke('loadDeliverable', {'path': path});

  Future<void> clearDeliverable() => _invoke('clearDeliverable');

  /// Open the owner-configured desktop Web UI in the native hardened viewer.
  Future<void> openWebPanel() => _invoke('openWebPanel');

  /// Write one presented file to the app cache and open it with the system.
  Future<void> openDeliverable(String path) =>
      _invoke('openDeliverable', {'path': path});

  /// Open a subagent's child session, remembering the current one as parent.
  Future<void> openSubagent(String sessionId, {String? title, String? mode}) =>
      _invoke('openSubagent', {
        'sessionId': sessionId,
        'title': ?title,
        'mode': ?mode,
      });

  /// Return from a child session to the parent it was opened from.
  Future<void> backFromConversation() => _invoke('backFromConversation');

  Future<void> cancel() => _invoke('cancel');

  Future<void> answerApproval(String rpcId, String outcome) =>
      _invoke('answerApproval', {'rpcId': rpcId, 'outcome': outcome});

  Future<void> answerQuestion(
    String rpcId,
    List<Map<String, dynamic>> answers,
  ) => _invoke('answerQuestion', {'rpcId': rpcId, 'answers': answers});

  Future<void> loadDevices() => _invoke('loadDevices');

  Future<void> probeTransports() => _invoke('probeTransports');

  /// Open a WebRTC data channel to the Go gateway at the active origin.
  Future<void> probeP2p() => _invoke('probeP2p');

  /// Tunnel health + session list + one SSE frame through the data channel.
  Future<void> testP2pTunnel() => _invoke('testP2pTunnel');

  /// Route all v1 HTTP/SSE through the data channel until disabled.
  Future<void> setP2pTunnel(bool enabled) =>
      _invoke('setP2pTunnel', {'enabled': enabled});

  Future<void> setSmartConnection(bool enabled) =>
      _invoke('setSmartConnection', {'enabled': enabled});

  Future<void> rehandshake() => _invoke('rehandshake');

  /// Keep the embedded tsnet node running; tailnet origins then use its SOCKS5.
  Future<void> setTailnetEnabled(bool enabled) =>
      _invoke('setTailnetEnabled', {'enabled': enabled});

  /// Open the tsnet interactive approval page in the browser.
  Future<void> openTailnetLogin() => _invoke('openTailnetLogin');

  Future<void> setAutoTransport(bool enabled) =>
      _invoke('setAutoTransport', {'enabled': enabled});

  /// Re-check the preferred origin after returning to the foreground.
  Future<void> appResumed() => _invoke('appResumed');

  Future<void> selectTransport(String url) =>
      _invoke('selectTransport', {'url': url});

  Future<void> addTransport(String url) =>
      _invoke('addTransport', {'url': url});

  /// Add a named user line; host-published lines cannot be added this way.
  Future<void> addLine(String url, {String name = ''}) =>
      _invoke('addLine', {'url': url, 'name': name, 'transport': 'http'});

  Future<void> removeTransport(String url) =>
      _invoke('removeTransport', {'url': url});

  /// Move a fallback origin up (-1) or down (+1) in the auto-select priority.
  Future<void> moveTransport(String url, int offset) =>
      _invoke('moveTransport', {'url': url, 'offset': offset});

  Future<void> revokeDevice(String deviceId) =>
      _invoke('revokeDevice', {'deviceId': deviceId});

  Future<void> renameDevice(String deviceId, String name) =>
      _invoke('renameDevice', {'deviceId': deviceId, 'name': name});

  Future<void> setScope(String deviceId, String scope) =>
      _invoke('setScope', {'deviceId': deviceId, 'scope': scope});

  Future<void> openUrl(String url) => _invoke('openUrl', {'url': url});

  /// Returns a license/notice bundled by the Kotlin host (`LICENSE` or
  /// `THIRD_PARTY_NOTICES.md`).
  Future<String> legalDoc(String name) async {
    final raw = await _methods.invokeMethod<String>('legalDoc', {'name': name});
    return raw ?? '';
  }

  /// Opens the system save picker for a redacted local-session export built
  /// from an explicit absolute `DSH_SESSION_ROOT`; returns the saved name or
  /// null when the picker was cancelled.
  Future<String?> exportLocalSessions(String sessionRoot) async {
    final raw = await _methods.invokeMethod<Map>('exportLocalSessions', {
      'sessionRoot': sessionRoot,
    });
    final map = raw == null
        ? const <String, dynamic>{}
        : Map<String, dynamic>.from(raw);
    if (map['ok'] != true) {
      throw PlatformException(
        code: 'bridge',
        message: map['error']?.toString() ?? 'exportLocalSessions failed',
      );
    }
    return map['saved'] as String?;
  }

  /// Saves the user-triggered closed-enum diagnostic snapshot via the system
  /// save picker; returns the saved name or null when cancelled.
  Future<String?> saveDiagnosticPackage(String content) async {
    final raw = await _methods.invokeMethod<Map>('saveDiagnosticPackage', {
      'content': content,
    });
    final map = raw == null
        ? const <String, dynamic>{}
        : Map<String, dynamic>.from(raw);
    if (map['ok'] != true) {
      throw PlatformException(
        code: 'bridge',
        message: map['error']?.toString() ?? 'saveDiagnosticPackage failed',
      );
    }
    return map['saved'] as String?;
  }

  Future<void> _invoke(String method, [Map<String, dynamic>? args]) async {
    final raw = await _methods.invokeMethod<Map>(method, args);
    final map = raw == null
        ? const <String, dynamic>{}
        : Map<String, dynamic>.from(raw);
    if (map['ok'] != true) {
      throw PlatformException(
        code: 'bridge',
        message: map['error']?.toString() ?? '$method failed',
      );
    }
  }
}
