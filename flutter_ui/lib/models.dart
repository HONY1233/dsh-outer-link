class DshCredentials {
  const DshCredentials({
    required this.baseUrl,
    required this.instanceId,
    required this.instanceName,
    this.alias,
    required this.deviceId,
    required this.clockOffsetMs,
    required this.autoTransport,
    required this.tunnelEnabled,
    required this.tailnetEnabled,
  });

  final String baseUrl;
  final String instanceId;
  final String? instanceName;
  final String? alias;
  final String deviceId;
  final int clockOffsetMs;
  final bool autoTransport;
  final bool tunnelEnabled;
  final bool tailnetEnabled;

  String get hostLabel {
    for (final candidate in [alias, instanceName]) {
      if (candidate != null && candidate.trim().isNotEmpty) return candidate;
    }
    return instanceId;
  }

  factory DshCredentials.fromMap(Map<dynamic, dynamic> map) => DshCredentials(
    baseUrl: _str(map['baseUrl']),
    instanceId: _str(map['instanceId']),
    instanceName: _optStr(map['instanceName']),
    alias: _optStr(map['alias']),
    deviceId: _str(map['deviceId']),
    clockOffsetMs: _int(map['clockOffsetMs']),
    autoTransport: map['autoTransport'] is bool
        ? map['autoTransport'] as bool
        : true,
    tunnelEnabled: _bool(map['tunnelEnabled']),
    tailnetEnabled: _bool(map['tailnetEnabled']),
  );
}

class DshSession {
  const DshSession({
    required this.sessionId,
    required this.title,
    required this.running,
    required this.blank,
    required this.updatedAt,
    required this.cwd,
    required this.origin,
    required this.lastSeq,
    this.pinned = false,
    this.archived = false,
    this.agentPreset,
  });

  final String sessionId;
  final String title;
  final bool running;
  final bool blank;
  final int updatedAt;
  final String? cwd;
  final String? origin;
  final int lastSeq;
  final bool pinned;
  final bool archived;
  final String? agentPreset;

  String get displayTitle => title.trim().isEmpty ? '未命名会话' : title;

  factory DshSession.fromMap(Map<dynamic, dynamic> map) => DshSession(
    sessionId: map['sessionId'] as String? ?? '',
    title: map['title'] as String? ?? '',
    running: map['running'] as bool? ?? false,
    blank: map['blank'] as bool? ?? false,
    updatedAt: _int(map['updatedAt']),
    cwd: map['cwd'] as String?,
    origin: map['origin'] as String?,
    lastSeq: _int(map['lastSeq']),
    pinned: map['pinned'] as bool? ?? false,
    archived: map['archived'] as bool? ?? false,
    agentPreset: map['agentPreset'] as String?,
  );
}

/// One host Agent preset ("mode") selectable on a blank session.
class DshAgentPreset {
  const DshAgentPreset({
    required this.id,
    this.name = '',
    this.description = '',
    this.isDefault = false,
    this.available = true,
  });

  final String id;
  final String name;
  final String description;
  final bool isDefault;
  final bool available;

  String get displayName => name.trim().isEmpty ? id : name;

  factory DshAgentPreset.fromMap(Map<dynamic, dynamic> map) => DshAgentPreset(
    id: map['id'] as String? ?? '',
    name: map['name'] as String? ?? '',
    description: map['description'] as String? ?? '',
    isDefault: map['isDefault'] as bool? ?? false,
    available: map['available'] as bool? ?? true,
  );
}

class DshDevice {
  const DshDevice({
    required this.deviceId,
    required this.name,
    required this.platform,
    required this.model,
    required this.scope,
    required this.lastSeenAt,
    required this.current,
  });

  final String deviceId;
  final String name;
  final String? platform;
  final String? model;
  final String scope;
  final int lastSeenAt;
  final bool current;

  factory DshDevice.fromMap(Map<dynamic, dynamic> map) => DshDevice(
    deviceId: map['deviceId'] as String? ?? '',
    name: map['name'] as String? ?? '',
    platform: map['platform'] as String?,
    model: map['model'] as String?,
    scope: map['scope'] as String? ?? 'operator',
    lastSeenAt: _int(map['lastSeenAt']),
    current: map['current'] as bool? ?? false,
  );
}

class DshHost {
  const DshHost({
    required this.deviceId,
    required this.label,
    required this.baseUrl,
    required this.instanceId,
    required this.current,
    required this.lastUsedAt,
  });

  final String deviceId;
  final String label;
  final String baseUrl;
  final String instanceId;
  final bool current;
  final int lastUsedAt;

  /// Host portion of the origin, for the second line in the switcher.
  String get origin {
    final uri = Uri.tryParse(baseUrl);
    if (uri == null || uri.host.isEmpty) return baseUrl;
    return uri.hasPort ? '${uri.host}:${uri.port}' : uri.host;
  }

  factory DshHost.fromMap(Map<dynamic, dynamic> map) => DshHost(
    deviceId: map['deviceId'] as String? ?? '',
    label: map['label'] as String? ?? '',
    baseUrl: map['baseUrl'] as String? ?? '',
    instanceId: map['instanceId'] as String? ?? '',
    current: map['current'] as bool? ?? false,
    lastUsedAt: _int(map['lastUsedAt']),
  );
}

/// One DeepSeek Harness v2 host advertised over DNS-SD (`_dsh-v2._tcp`).
class DshLanHost {
  const DshLanHost({
    required this.serviceName,
    required this.name,
    required this.host,
    required this.port,
    this.instanceId,
    this.path,
    required this.baseUrl,
  });

  final String serviceName;
  final String name;
  final String host;
  final int port;
  final String? instanceId;
  final String? path;
  final String baseUrl;

  factory DshLanHost.fromMap(Map<dynamic, dynamic> map) {
    final host = map['host'] as String? ?? '';
    final port = _int(map['port']);
    final base = map['baseUrl'] as String? ?? '';
    return DshLanHost(
      serviceName: map['serviceName'] as String? ?? '',
      name: map['name'] as String? ?? '',
      host: host,
      port: port,
      instanceId: map['instanceId'] as String?,
      path: map['path'] as String?,
      baseUrl: base.isNotEmpty
          ? base
          : host.contains(':')
          ? 'http://[$host]:$port'
          : 'http://$host:$port',
    );
  }
}

class DshConversation {
  const DshConversation({
    required this.sessionId,
    required this.title,
    required this.items,
    required this.outgoing,
    required this.draftText,
    required this.draftReasoning,
    required this.running,
    required this.connected,
    this.repairing = false,
    this.repairFromSeq = 0,
    this.repairTargetSeq = 0,
    required this.pending,
    required this.lastSeq,
    required this.oldestSeq,
    required this.hasMore,
    required this.loading,
    required this.loadingOlder,
    required this.error,
    this.models = const [],
    this.modelCurrent,
    this.modelsLoading = false,
    this.modelsError,
    this.selectingModel = false,
    this.draftImages = const [],
    this.draftFiles = const [],
    this.uploading = false,
    this.uploadError,
    this.uploadProgress = 0,
    this.uploadReceivedBytes = 0,
    this.uploadTotalBytes = 0,
    this.uploadPaused = false,
    this.uploadFileName = '',
    this.agentPreset,
    this.blank = false,
    this.selectingMode = false,
    this.modeError,
    this.stats,
    this.statsLoading = false,
    this.statsError,
    this.pluginContent,
    this.pluginContentLoading = false,
    this.pluginContentError,
    this.jobOutputs = const {},
    this.deliverablePreview,
    this.deliverableLoading = false,
    this.deliverableError,
    this.parentSessionId,
    this.subagentMode,
    this.terminal = const DshTerminalInfo(),
  });

  final String sessionId;
  final String title;
  final List<Map<String, dynamic>> items;
  final List<Map<String, dynamic>> outgoing;
  final String draftText;
  final String draftReasoning;
  final bool running;
  final bool connected;

  /// A reconnect gap is being backfilled from the host.
  final bool repairing;
  final int repairFromSeq;
  final int repairTargetSeq;
  final List<Map<String, dynamic>> pending;
  final int lastSeq;
  final int? oldestSeq;
  final bool hasMore;
  final bool loading;
  final bool loadingOlder;
  final String? error;
  final List<DshModelGroup> models;
  final DshModelSelection? modelCurrent;
  final bool modelsLoading;
  final String? modelsError;
  final bool selectingModel;

  /// Images staged for the next prompt: `{mediaType, data, name}`.
  final List<Map<String, dynamic>> draftImages;

  /// File receipts staged on the host: `{receiptId, name, bytes}`.
  final List<Map<String, dynamic>> draftFiles;
  final bool uploading;
  final String? uploadError;
  final double uploadProgress;
  final int uploadReceivedBytes;
  final int uploadTotalBytes;
  final bool uploadPaused;
  final String uploadFileName;
  final String? agentPreset;
  final bool blank;
  final bool selectingMode;
  final String? modeError;

  /// Whole-log statistics and token usage; loaded when the sheet opens.
  final DshStatsResponse? stats;
  final bool statsLoading;
  final String? statsError;

  /// Right-drawer plugin sections for this session.
  final DshPluginContent? pluginContent;
  final bool pluginContentLoading;
  final String? pluginContentError;

  /// Incremental retained output for expanded background jobs.
  final Map<String, DshJobOutput> jobOutputs;
  final DshDeliverableFile? deliverablePreview;
  final bool deliverableLoading;
  final String? deliverableError;

  /// Parent session when this is a subagent child.
  final String? parentSessionId;
  final String? subagentMode;

  bool get isSubagent => parentSessionId != null;
  bool get readOnlySubagent =>
      isSubagent && (subagentMode == 'one-shot' || subagentMode == 'external');

  /// The one session terminal this device keeps; its transcript arrives on
  /// `DshBridge.terminalOutput` instead of riding every state event.
  final DshTerminalInfo terminal;

  String get displayTitle => title.trim().isEmpty ? '未命名会话' : title;

  factory DshConversation.fromMap(Map<dynamic, dynamic> map) => DshConversation(
    sessionId: map['sessionId'] as String? ?? '',
    title: map['title'] as String? ?? '',
    items: _maps(map['items']),
    outgoing: _maps(map['outgoing']),
    draftText: map['draftText'] as String? ?? '',
    draftReasoning: map['draftReasoning'] as String? ?? '',
    running: map['running'] as bool? ?? false,
    connected: map['connected'] as bool? ?? false,
    repairing: map['repairing'] as bool? ?? false,
    repairFromSeq: _int(map['repairFromSeq']),
    repairTargetSeq: _int(map['repairTargetSeq']),
    pending: _maps(map['pending']),
    lastSeq: _int(map['lastSeq']),
    oldestSeq: map['oldestSeq'] == null ? null : _int(map['oldestSeq']),
    hasMore: map['hasMore'] as bool? ?? false,
    loading: map['loading'] as bool? ?? false,
    loadingOlder: map['loadingOlder'] as bool? ?? false,
    error: map['error'] as String?,
    models: _list(map['models']).map(DshModelGroup.fromMap).toList(),
    modelCurrent: map['modelCurrent'] == null
        ? null
        : DshModelSelection.fromMap(map['modelCurrent'] as Map),
    modelsLoading: map['modelsLoading'] as bool? ?? false,
    modelsError: map['modelsError'] as String?,
    selectingModel: map['selectingModel'] as bool? ?? false,
    draftImages: _maps(map['draftImages']),
    draftFiles: _maps(map['draftFiles']),
    uploading: map['uploading'] as bool? ?? false,
    uploadError: map['uploadError'] as String?,
    uploadProgress: (map['uploadProgress'] as num?)?.toDouble() ?? 0,
    uploadReceivedBytes: (map['uploadReceivedBytes'] as num?)?.toInt() ?? 0,
    uploadTotalBytes: (map['uploadTotalBytes'] as num?)?.toInt() ?? 0,
    uploadPaused: map['uploadPaused'] as bool? ?? false,
    uploadFileName: map['uploadFileName'] as String? ?? '',
    agentPreset: map['agentPreset'] as String?,
    blank: map['blank'] as bool? ?? false,
    selectingMode: map['selectingMode'] as bool? ?? false,
    modeError: map['modeError'] as String?,
    stats: map['stats'] == null
        ? null
        : DshStatsResponse.fromMap(map['stats'] as Map),
    statsLoading: map['statsLoading'] as bool? ?? false,
    statsError: map['statsError'] as String?,
    pluginContent: map['pluginContent'] == null
        ? null
        : DshPluginContent.fromMap(map['pluginContent'] as Map),
    pluginContentLoading: map['pluginContentLoading'] as bool? ?? false,
    pluginContentError: map['pluginContentError'] as String?,
    jobOutputs: {
      for (final entry in (map['jobOutputs'] as Map? ?? const {}).entries)
        entry.key as String: DshJobOutput.fromMap(entry.value as Map),
    },
    deliverablePreview: map['deliverablePreview'] == null
        ? null
        : DshDeliverableFile.fromMap(map['deliverablePreview'] as Map),
    deliverableLoading: map['deliverableLoading'] as bool? ?? false,
    deliverableError: map['deliverableError'] as String?,
    parentSessionId: map['parentSessionId'] as String?,
    subagentMode: map['subagentMode'] as String?,
    terminal: DshTerminalInfo.fromMap(
      map['terminal'] as Map? ?? const <String, dynamic>{},
    ),
  );
}

/// Aggregate turns/steps/timing for one session log.
class DshSessionStats {
  const DshSessionStats({
    this.turns = 0,
    this.steps = 0,
    this.llmMs = 0,
    this.toolMs = 0,
    this.ttftMs = 0,
    this.ttftSteps = 0,
    this.decodeMs = 0,
    this.decodeTokens = 0,
  });

  final int turns;
  final int steps;
  final int llmMs;
  final int toolMs;
  final int ttftMs;
  final int ttftSteps;
  final int decodeMs;
  final int decodeTokens;

  factory DshSessionStats.fromMap(Map<dynamic, dynamic> map) => DshSessionStats(
    turns: _int(map['turns']),
    steps: _int(map['steps']),
    llmMs: _int(map['llmMs']),
    toolMs: _int(map['toolMs']),
    ttftMs: _int(map['ttftMs']),
    ttftSteps: _int(map['ttftSteps']),
    decodeMs: _int(map['decodeMs']),
    decodeTokens: _int(map['decodeTokens']),
  );
}

/// Token buckets as reported by the host's usage projection.
class DshTokenUsage {
  const DshTokenUsage({
    this.uncachedInputTokens = 0,
    this.outputTokens = 0,
    this.cacheReadTokens = 0,
    this.cacheWriteTokens = 0,
    this.totalTokens = 0,
  });

  final int uncachedInputTokens;
  final int outputTokens;
  final int cacheReadTokens;
  final int cacheWriteTokens;
  final int totalTokens;

  factory DshTokenUsage.fromMap(Map<dynamic, dynamic> map) => DshTokenUsage(
    uncachedInputTokens: _int(map['uncachedInputTokens']),
    outputTokens: _int(map['outputTokens']),
    cacheReadTokens: _int(map['cacheReadTokens']),
    cacheWriteTokens: _int(map['cacheWriteTokens']),
    totalTokens: _int(map['totalTokens']),
  );
}

/// Context-window pressure; every field is optional because the host may not
/// have projected yet.
class DshContextPressure {
  const DshContextPressure({
    this.pressureTokens,
    this.projectedTokens,
    this.contextWindow,
  });

  final int? pressureTokens;
  final int? projectedTokens;
  final int? contextWindow;

  factory DshContextPressure.fromMap(Map<dynamic, dynamic> map) =>
      DshContextPressure(
        pressureTokens: _optInt(map['pressureTokens']),
        projectedTokens: _optInt(map['projectedTokens']),
        contextWindow: _optInt(map['contextWindow']),
      );
}

class DshStatsResponse {
  const DshStatsResponse({
    this.sessionId = '',
    this.stats,
    this.tokens,
    this.pressure,
  });

  final String sessionId;
  final DshSessionStats? stats;
  final DshTokenUsage? tokens;
  final DshContextPressure? pressure;

  factory DshStatsResponse.fromMap(Map<dynamic, dynamic> map) =>
      DshStatsResponse(
        sessionId: map['sessionId'] as String? ?? '',
        stats: map['stats'] == null
            ? null
            : DshSessionStats.fromMap(map['stats'] as Map),
        tokens: map['tokens'] == null
            ? null
            : DshTokenUsage.fromMap(map['tokens'] as Map),
        pressure: map['pressure'] == null
            ? null
            : DshContextPressure.fromMap(map['pressure'] as Map),
      );
}

/// Terminal metadata; the transcript is pushed separately.
class DshTerminalInfo {
  const DshTerminalInfo({
    this.terminalId = '',
    this.shell = '',
    this.cwd = '',
    this.open = false,
    this.starting = false,
    this.running = false,
    this.exitCode,
    this.truncated = false,
    this.hasMore = false,
    this.error,
  });

  final String terminalId;
  final String shell;
  final String cwd;
  final bool open;
  final bool starting;
  final bool running;
  final int? exitCode;
  final bool truncated;
  final bool hasMore;
  final String? error;

  factory DshTerminalInfo.fromMap(Map<dynamic, dynamic> map) => DshTerminalInfo(
    terminalId: map['terminalId'] as String? ?? '',
    shell: map['shell'] as String? ?? '',
    cwd: map['cwd'] as String? ?? '',
    open: map['open'] as bool? ?? false,
    starting: map['starting'] as bool? ?? false,
    running: map['running'] as bool? ?? false,
    exitCode: _optInt(map['exitCode']),
    truncated: map['truncated'] as bool? ?? false,
    hasMore: map['hasMore'] as bool? ?? false,
    error: map['error'] as String?,
  );
}

/// One model selection echoed back by the host.
class DshModelSelection {
  const DshModelSelection({
    required this.provider,
    required this.model,
    this.reasoningEffort,
  });

  final String provider;
  final String model;
  final String? reasoningEffort;

  String get label => reasoningEffort == null || reasoningEffort!.isEmpty
      ? model
      : '$model · $reasoningEffort';

  factory DshModelSelection.fromMap(Map<dynamic, dynamic> map) =>
      DshModelSelection(
        provider: map['provider'] as String? ?? '',
        model: map['model'] as String? ?? '',
        reasoningEffort: map['reasoningEffort'] as String?,
      );
}

class DshModelEffort {
  const DshModelEffort({
    required this.id,
    required this.name,
    this.description,
  });

  final String id;
  final String name;
  final String? description;

  factory DshModelEffort.fromMap(Map<dynamic, dynamic> map) => DshModelEffort(
    id: map['id'] as String? ?? '',
    name: map['name'] as String? ?? '',
    description: map['description'] as String?,
  );
}

class DshModelReasoning {
  const DshModelReasoning({required this.efforts, this.defaultEffort});

  final List<DshModelEffort> efforts;
  final String? defaultEffort;

  factory DshModelReasoning.fromMap(Map<dynamic, dynamic> map) =>
      DshModelReasoning(
        efforts: _list(map['efforts']).map(DshModelEffort.fromMap).toList(),
        defaultEffort: map['defaultEffort'] as String?,
      );
}

class DshModel {
  const DshModel({
    required this.id,
    required this.name,
    this.description,
    this.reasoning,
  });

  final String id;
  final String name;
  final String? description;
  final DshModelReasoning? reasoning;

  factory DshModel.fromMap(Map<dynamic, dynamic> map) => DshModel(
    id: map['id'] as String? ?? '',
    name: map['name'] as String? ?? '',
    description: map['description'] as String?,
    reasoning: map['reasoning'] == null
        ? null
        : DshModelReasoning.fromMap(map['reasoning'] as Map),
  );
}

class DshModelGroup {
  const DshModelGroup({
    required this.id,
    required this.name,
    required this.models,
  });

  final String id;
  final String name;
  final List<DshModel> models;

  factory DshModelGroup.fromMap(Map<dynamic, dynamic> map) => DshModelGroup(
    id: map['id'] as String? ?? '',
    name: map['name'] as String? ?? '',
    models: _list(map['models']).map(DshModel.fromMap).toList(),
  );
}

/// One message-content hit; the title comes from the local session list.
class DshSearchHit {
  const DshSearchHit({required this.sessionId, required this.snippet});

  final String sessionId;
  final String snippet;

  factory DshSearchHit.fromMap(Map<dynamic, dynamic> map) => DshSearchHit(
    sessionId: map['sessionId'] as String? ?? '',
    snippet: map['snippet'] as String? ?? '',
  );
}

class DshSearchState {
  const DshSearchState({
    this.query = '',
    this.items = const [],
    this.loading = false,
    this.error,
    this.hasMore = false,
  });

  final String query;
  final List<DshSearchHit> items;
  final bool loading;
  final String? error;
  final bool hasMore;

  factory DshSearchState.fromMap(Map<dynamic, dynamic> map) => DshSearchState(
    query: map['query'] as String? ?? '',
    items: _list(map['items']).map(DshSearchHit.fromMap).toList(),
    loading: map['loading'] as bool? ?? false,
    error: map['error'] as String?,
    hasMore: map['hasMore'] as bool? ?? false,
  );
}

class DshTransport {
  const DshTransport({
    required this.url,
    required this.current,
    required this.reachable,
    required this.latencyMs,
    required this.error,
    required this.name,
    required this.transport,
    required this.source,
    required this.readOnly,
    this.channel = '',
    this.rotates = false,
    this.locked = false,
    this.reason,
    this.p2p = false,
  });

  final String url;
  final bool current;
  final bool? reachable;
  final int? latencyMs;
  final String? error;
  final String name;
  final String transport;
  final String source;
  final bool readOnly;
  final String channel;
  final bool rotates;
  final bool locked;
  final String? reason;
  final bool p2p;

  String get channelLabel => switch (channel) {
    'cloudflared' => 'Cloudflare',
    'tailnet' => 'Tailscale',
    'zeronews' => 'ZeroNews',
    'iepose-map' => '节点小宝穿透',
    'iepose-mesh' => '节点小宝组网',
    'lan' => '局域网',
    _ => '',
  };

  factory DshTransport.fromMap(Map<dynamic, dynamic> map) => DshTransport(
    url: map['url'] as String? ?? '',
    current: map['current'] as bool? ?? false,
    reachable: map['reachable'] as bool?,
    latencyMs: map['latencyMs'] == null ? null : _int(map['latencyMs']),
    error: map['error'] as String?,
    name: map['name'] as String? ?? '',
    transport: map['transport'] as String? ?? 'http',
    source: map['source'] as String? ?? 'user',
    readOnly: map['readOnly'] as bool? ?? false,
    channel: map['channel'] as String? ?? '',
    rotates: map['rotates'] is bool && map['rotates'] == true,
    locked: map['locked'] is bool && map['locked'] == true,
    reason: map['reason'] is String && (map['reason'] as String).isNotEmpty
        ? map['reason'] as String
        : null,
    p2p: map['p2p'] is bool && map['p2p'] == true,
  );
}

/// Derived connection phase, signal and four-layer diagnostics.
class DshConnectionSummary {
  const DshConnectionSummary({
    this.mode = 'offline',
    this.label = '未连接',
    this.signal = 0,
    this.latencyMs,
    this.connected = false,
    this.phase = 'offline',
    this.generation,
    this.peerState = 'none',
    this.cursorState = 'fresh',
    this.channel,
    this.lastProbeAtMs,
    this.reason,
    this.linkState = 'unknown',
    this.streamState = 'down',
    this.pendingApprovals = 0,
    this.pendingReplayed = false,
    this.rehandshakeCount = 0,
    this.retryTierMs,
    this.contract = '',
    this.activeEdition = 'unknown',
    this.instanceId = '',
  });

  final String mode;
  final String label;
  final int signal;
  final int? latencyMs;
  final bool connected;
  final String phase;
  final String? generation;
  final String peerState;
  final String cursorState;
  final String? channel;
  final int? lastProbeAtMs;
  final String? reason;
  final String linkState;
  final String streamState;
  final int pendingApprovals;
  final bool pendingReplayed;
  final int rehandshakeCount;
  final int? retryTierMs;
  final String contract;
  final String activeEdition;
  final String instanceId;

  factory DshConnectionSummary.fromMap(Map<dynamic, dynamic> map) {
    String pick(Object? value, Set<String> allowed, String fallback) =>
        value is String && allowed.contains(value) ? value : fallback;
    String? text(Object? value) =>
        value is String && value.isNotEmpty ? value : null;
    const phases = {'offline', 'connecting', 'connected', 'recovering'};
    final rawPhase = map['phase'];
    // Older hosts omit phase entirely: never infer online state without it.
    final phaseKnown = rawPhase is String && phases.contains(rawPhase);
    final phase = phaseKnown ? rawPhase : 'offline';
    final connected =
        phaseKnown &&
        phase == 'connected' &&
        map['connected'] is bool &&
        map['connected'] == true;
    final rawSignal = _optInt(map['signal']) ?? 0;
    final latency = _optInt(map['latencyMs']);
    final rawRetry = _optInt(map['retryTierMs']);
    final retryTierMs =
        const {500, 1000, 2000, 4000, 8000, 10000}.contains(rawRetry)
        ? rawRetry
        : null;
    final mode = connected
        ? pick(map['mode'], const {
            'loopback',
            'lan',
            'cloudflare',
            'https',
            'p2p',
            'tailnet',
          }, 'offline')
        : 'offline';
    return DshConnectionSummary(
      mode: mode,
      label: connected
          ? (map['label'] is String && (map['label'] as String).isNotEmpty
                ? map['label'] as String
                : '已连接')
          : '未连接',
      signal: connected ? rawSignal.clamp(0, 4) : 0,
      latencyMs: connected && latency != null && latency >= 0 ? latency : null,
      connected: connected,
      phase: phase,
      generation: text(map['generation']),
      peerState: pick(map['peerState'], const {
        'valid',
        'expiring',
        'revoked',
        'none',
      }, 'none'),
      cursorState: pick(map['cursorState'], const {
        'fresh',
        'buffered',
        'stale',
      }, 'fresh'),
      channel: text(map['channel']),
      lastProbeAtMs: _optInt(map['lastProbeAtMs']),
      reason: text(map['reason']) ?? (phaseKnown ? null : 'state-incomplete'),
      linkState: pick(map['linkState'], const {
        'up',
        'degraded',
        'down',
        'unknown',
      }, 'unknown'),
      streamState: pick(map['streamState'], const {
        'live',
        'reopening',
        'rebuilding',
        'down',
      }, 'down'),
      pendingApprovals: (_optInt(map['pendingApprovals']) ?? 0).clamp(
        0,
        1 << 30,
      ),
      pendingReplayed:
          map['pendingReplayed'] is bool && map['pendingReplayed'] == true,
      rehandshakeCount: (_optInt(map['rehandshakeCount']) ?? 0).clamp(
        0,
        1 << 30,
      ),
      retryTierMs: retryTierMs,
      contract: map['contract'] is String ? map['contract'] as String : '',
      activeEdition: pick(map['activeEdition'], const {
        'remote',
        'local',
      }, 'unknown'),
      instanceId: map['instanceId'] is String
          ? (map['instanceId'] as String).trim()
          : '',
    );
  }
}

/// Kotlin-derived one-line connection truth for ConnectionDock.
class DshConnectionLine {
  const DshConnectionLine({
    this.sentence = '未连接',
    this.word = '需你处理',
    this.action = '查看诊断',
    this.signal = 0,
    this.stale = true,
  });

  final String sentence;
  final String word;
  final String? action;
  final int signal;
  final bool stale;

  factory DshConnectionLine.fromMap(Map<dynamic, dynamic> map) {
    const words = {'可操作', '等待', '需你处理'};
    const actions = {'探测线路', '重新握手', '重新配对', '查看诊断'};
    final rawWord = map['word'];
    final rawAction = map['action'];
    final rawSentence = map['sentence'];
    // A malformed line falls back as a whole; never render a sentence with a
    // word/action pair that did not come from the same Kotlin derivation.
    if (rawWord is! String || !words.contains(rawWord)) {
      return const DshConnectionLine();
    }
    if (rawSentence is! String || rawSentence.isEmpty) {
      return const DshConnectionLine();
    }
    final rawSignal = _optInt(map['signal']) ?? 0;
    return DshConnectionLine(
      sentence: rawSentence,
      word: rawWord,
      action: rawAction is String && actions.contains(rawAction)
          ? rawAction
          : null,
      signal: rawSignal.clamp(0, 4),
      stale: map['stale'] is bool ? map['stale'] as bool : true,
    );
  }
}

class DshP2p {
  const DshP2p({
    required this.probing,
    required this.connected,
    required this.latencyMs,
    required this.channel,
    required this.url,
    required this.error,
  });

  final bool probing;
  final bool connected;
  final int? latencyMs;
  final String? channel;
  final String? url;
  final String? error;

  factory DshP2p.fromMap(Map<dynamic, dynamic> map) => DshP2p(
    probing: map['probing'] as bool? ?? false,
    connected: map['connected'] as bool? ?? false,
    latencyMs: map['latencyMs'] == null ? null : _int(map['latencyMs']),
    channel: map['channel'] as String?,
    url: map['url'] as String?,
    error: map['error'] as String?,
  );
}

class DshP2pTunnel {
  const DshP2pTunnel({
    required this.probing,
    required this.healthMs,
    required this.sessions,
    required this.sseFrames,
    required this.target,
    required this.error,
  });

  final bool probing;
  final int? healthMs;
  final int? sessions;
  final int? sseFrames;
  final String? target;
  final String? error;

  bool get ok => error == null && healthMs != null;

  factory DshP2pTunnel.fromMap(Map<dynamic, dynamic> map) => DshP2pTunnel(
    probing: map['probing'] as bool? ?? false,
    healthMs: map['healthMs'] == null ? null : _int(map['healthMs']),
    sessions: map['sessions'] == null ? null : _int(map['sessions']),
    sseFrames: map['sseFrames'] == null ? null : _int(map['sseFrames']),
    target: map['target'] as String?,
    error: map['error'] as String?,
  );
}

class DshP2pLine {
  const DshP2pLine({
    required this.starting,
    required this.active,
    required this.localUrl,
    required this.error,
  });

  final bool starting;
  final bool active;
  final String? localUrl;
  final String? error;

  factory DshP2pLine.fromMap(Map<dynamic, dynamic> map) => DshP2pLine(
    starting: map['starting'] as bool? ?? false,
    active: map['active'] as bool? ?? false,
    localUrl: map['localUrl'] as String?,
    error: map['error'] as String?,
  );
}

class DshWorkspace {
  const DshWorkspace({
    required this.workspaceId,
    required this.title,
    required this.path,
    required this.sessionIds,
    this.targetKey = '',
  });

  final String workspaceId;
  final String title;
  final String path;
  final List<String> sessionIds;

  /// Opaque host coordinate; empty for hosts that only speak path coordinates.
  final String targetKey;

  factory DshWorkspace.fromMap(Map<dynamic, dynamic> map) => DshWorkspace(
    workspaceId: map['workspaceId'] as String? ?? '',
    title: map['title'] as String? ?? '',
    path: map['path'] as String? ?? '',
    sessionIds:
        (map['sessionIds'] as List?)?.map((item) => '$item').toList() ??
        const [],
    targetKey: map['targetKey'] as String? ?? '',
  );
}

/// One installed plugin as the host exposes it: display fields only.
class DshPlugin {
  const DshPlugin({
    required this.id,
    required this.title,
    this.description = '',
    this.icon,
    this.enabled = false,
    this.phase,
    this.readOnly = false,
    this.protected = false,
  });

  final String id;
  final String title;
  final String description;

  /// `data:image/...;base64,...` from the host, when supplied.
  final String? icon;
  final bool enabled;

  /// pending / loading / active / failed / unloading, or null.
  final String? phase;

  /// Only the desktop can change this plugin.
  final bool readOnly;

  /// The phone connection depends on this plugin; it cannot be toggled here.
  final bool protected;

  bool get locked => readOnly || protected;

  String get statusLabel => switch (phase) {
    'active' => '运行中',
    'loading' => '加载中',
    'pending' => '等待加载',
    'failed' => '异常',
    'unloading' => '卸载中',
    _ => enabled ? '未加载' : '已停用',
  };

  factory DshPlugin.fromMap(Map<dynamic, dynamic> map) => DshPlugin(
    id: map['id'] as String? ?? '',
    title: map['title'] as String? ?? '',
    description: map['description'] as String? ?? '',
    icon: map['icon'] as String?,
    enabled: map['enabled'] as bool? ?? false,
    phase: map['phase'] as String?,
    readOnly: map['readOnly'] as bool? ?? false,
    protected: map['protected'] as bool? ?? false,
  );
}

class DshPluginBundleState {
  const DshPluginBundleState({
    this.enabled = false,
    this.toggleable = false,
    this.protected = false,
  });

  final bool enabled;
  final bool toggleable;
  final bool protected;

  bool get locked => !toggleable || protected;

  factory DshPluginBundleState.fromMap(Map<dynamic, dynamic> map) =>
      DshPluginBundleState(
        enabled: map['enabled'] as bool? ?? false,
        toggleable: map['toggleable'] as bool? ?? false,
        protected: map['protected'] as bool? ?? false,
      );
}

/// One grouped plugin category/bundle from the host inventory.
class DshPluginGroup {
  const DshPluginGroup({
    required this.id,
    this.title = '',
    this.description = '',
    this.kind = 'official',
    this.defaultExpanded = false,
    this.bundle,
    this.items = const [],
  });

  final String id;
  final String title;
  final String description;
  final String kind;
  final bool defaultExpanded;
  final DshPluginBundleState? bundle;
  final List<DshPlugin> items;

  int get activeCount => items.where((item) => item.enabled).length;
  int get failedCount => items.where((item) => item.phase == 'failed').length;

  factory DshPluginGroup.fromMap(Map<dynamic, dynamic> map) => DshPluginGroup(
    id: map['id'] as String? ?? '',
    title: map['title'] as String? ?? '',
    description: map['description'] as String? ?? '',
    kind: map['kind'] as String? ?? 'official',
    defaultExpanded: map['defaultExpanded'] as bool? ?? false,
    bundle: map['bundle'] == null
        ? null
        : DshPluginBundleState.fromMap(map['bundle'] as Map),
    items: _list(map['items']).map(DshPlugin.fromMap).toList(),
  );
}

/// One section of the right-drawer plugin content; `error` replaces the rows.
class DshPluginSection<T> {
  const DshPluginSection({
    this.count = 0,
    this.items = const [],
    this.error,
    this.retryable = false,
  });

  final int count;
  final List<T> items;
  final String? error;
  final bool retryable;

  bool get isEmpty => items.isEmpty && error == null;
}

class DshPlanItem {
  const DshPlanItem({this.id = '', this.subject = '', this.status = 'pending'});

  final String id;
  final String subject;
  final String status;

  bool get done => status == 'completed';
  bool get inProgress => status == 'in_progress';

  factory DshPlanItem.fromMap(Map<dynamic, dynamic> map) => DshPlanItem(
    id: map['id'] as String? ?? '',
    subject: map['subject'] as String? ?? '',
    status: map['status'] as String? ?? 'pending',
  );
}

class DshPluginPlan {
  const DshPluginPlan({
    this.count = 0,
    this.items = const [],
    this.active = false,
    this.pending = false,
    this.error,
    this.retryable = false,
  });

  final int count;
  final List<DshPlanItem> items;
  final bool active;
  final bool pending;
  final String? error;
  final bool retryable;

  bool get isEmpty => items.isEmpty && error == null;

  factory DshPluginPlan.fromMap(Map<dynamic, dynamic> map) => DshPluginPlan(
    count: _int(map['count']),
    items: _list(map['items']).map(DshPlanItem.fromMap).toList(),
    active: map['active'] as bool? ?? false,
    pending: map['pending'] as bool? ?? false,
    error: map['error'] as String?,
    retryable: map['retryable'] as bool? ?? false,
  );
}

class DshPluginGoal {
  const DshPluginGoal({
    required this.id,
    required this.revision,
    required this.objective,
    required this.phase,
    this.maxGoalRounds = 0,
    this.blockedCode = '',
    this.blockedMessage = '',
    this.roundsStarted = 0,
    this.createdAt = 0,
    this.updatedAt = 0,
  });

  final String id;
  final int revision;
  final String objective;
  final String phase;
  final int maxGoalRounds;
  final String blockedCode;
  final String blockedMessage;
  final int roundsStarted;
  final int createdAt;
  final int updatedAt;

  factory DshPluginGoal.fromMap(Map<dynamic, dynamic> map) {
    final blocked = map['blockedReason'];
    return DshPluginGoal(
      id: map['id'] as String? ?? '',
      revision: _int(map['revision']),
      objective: map['objective'] as String? ?? '',
      phase: map['phase'] as String? ?? '',
      maxGoalRounds: _int(map['maxGoalRounds']),
      blockedCode: blocked is Map ? blocked['code'] as String? ?? '' : '',
      blockedMessage: blocked is Map ? blocked['message'] as String? ?? '' : '',
      roundsStarted: _int(map['roundsStarted']),
      createdAt: _int(map['createdAt']),
      updatedAt: _int(map['updatedAt']),
    );
  }
}

class DshPluginWorkflowMember {
  const DshPluginWorkflowMember({
    this.seq = 0,
    this.label = '',
    this.status = 'running',
    this.childId = '',
  });

  final int seq;
  final String label;
  final String status;
  final String childId;

  bool get running => status == 'running';

  factory DshPluginWorkflowMember.fromMap(Map<dynamic, dynamic> map) =>
      DshPluginWorkflowMember(
        seq: _int(map['seq']),
        label: map['label'] as String? ?? '',
        status: map['status'] as String? ?? 'running',
        childId: map['childId'] as String? ?? '',
      );
}

class DshPluginWorkflowPhase {
  const DshPluginWorkflowPhase({this.phase, this.members = const []});

  /// null means the run declared no phase; an empty string is a real phase.
  final String? phase;
  final List<DshPluginWorkflowMember> members;

  factory DshPluginWorkflowPhase.fromMap(Map<dynamic, dynamic> map) =>
      DshPluginWorkflowPhase(
        phase: map['phase'] as String?,
        members: _list(map['members'])
            .map(DshPluginWorkflowMember.fromMap)
            .toList(),
      );
}

class DshPluginWorkflow {
  const DshPluginWorkflow({
    required this.id,
    this.name = '',
    this.status = 'running',
    this.seq,
    this.phases = const [],
  });

  final String id;
  final String name;
  final String status;
  final int? seq;
  final List<DshPluginWorkflowPhase> phases;

  int get memberCount =>
      phases.fold(0, (total, phase) => total + phase.members.length);

  factory DshPluginWorkflow.fromMap(Map<dynamic, dynamic> map) =>
      DshPluginWorkflow(
        id: map['id'] as String? ?? '',
        name: map['name'] as String? ?? '',
        status: map['status'] as String? ?? 'running',
        seq: map['seq'] == null ? null : _int(map['seq']),
        phases: _list(map['phases'])
            .map(DshPluginWorkflowPhase.fromMap)
            .toList(),
      );
}

class DshLspPosition {
  const DshLspPosition({this.line = 0, this.character = 0});

  final int line;
  final int character;

  factory DshLspPosition.fromMap(Map<dynamic, dynamic> map) => DshLspPosition(
    line: _int(map['line']),
    character: _int(map['character']),
  );
}

class DshLspRange {
  const DshLspRange({
    this.start = const DshLspPosition(),
    this.end = const DshLspPosition(),
  });

  final DshLspPosition start;
  final DshLspPosition end;

  factory DshLspRange.fromMap(Map<dynamic, dynamic> map) => DshLspRange(
    start: map['start'] is Map
        ? DshLspPosition.fromMap(map['start'] as Map)
        : const DshLspPosition(),
    end: map['end'] is Map
        ? DshLspPosition.fromMap(map['end'] as Map)
        : const DshLspPosition(),
  );
}

class DshLspLocation {
  const DshLspLocation({
    this.uri = '',
    this.displayPath = '',
    this.range = const DshLspRange(),
  });

  final String uri;
  final String displayPath;
  final DshLspRange range;

  factory DshLspLocation.fromMap(Map<dynamic, dynamic> map) => DshLspLocation(
    uri: map['uri'] as String? ?? '',
    displayPath: map['displayPath'] as String? ?? '',
    range: map['range'] is Map
        ? DshLspRange.fromMap(map['range'] as Map)
        : const DshLspRange(),
  );
}

class DshLspHover {
  const DshLspHover({this.contents = '', this.range});

  final String contents;
  final DshLspRange? range;

  factory DshLspHover.fromMap(Map<dynamic, dynamic> map) => DshLspHover(
    contents: map['contents'] as String? ?? '',
    range: map['range'] is Map
        ? DshLspRange.fromMap(map['range'] as Map)
        : null,
  );
}

class DshLspResult {
  const DshLspResult({
    this.operation = '',
    this.kind = '',
    this.locations = const [],
    this.resolvedWorkspaceUri = '',
    this.hover,
  });

  final String operation;
  final String kind;
  final List<DshLspLocation> locations;
  final String resolvedWorkspaceUri;
  final DshLspHover? hover;

  bool get isEmpty => kind == 'locations' && locations.isEmpty;

  factory DshLspResult.fromMap(Map<dynamic, dynamic> map) => DshLspResult(
    operation: map['operation'] as String? ?? '',
    kind: map['kind'] as String? ?? '',
    locations: _list(map['locations']).map(DshLspLocation.fromMap).toList(),
    resolvedWorkspaceUri: map['resolvedWorkspaceUri'] as String? ?? '',
    hover: map['hover'] is Map
        ? DshLspHover.fromMap(map['hover'] as Map)
        : null,
  );
}

class DshCordisInspectMethod {
  const DshCordisInspectMethod({
    this.name = '',
    this.description = '',
    this.inputSchema,
    this.outputSchema,
  });

  final String name;
  final String description;
  final Object? inputSchema;
  final Object? outputSchema;

  factory DshCordisInspectMethod.fromMap(Map<dynamic, dynamic> map) =>
      DshCordisInspectMethod(
        name: map['name'] as String? ?? '',
        description: map['description'] as String? ?? '',
        inputSchema: map['inputSchema'],
        outputSchema: map['outputSchema'],
      );
}

class DshCordisInspectProvider {
  const DshCordisInspectProvider({
    this.platform = '',
    this.id = '',
    this.description = '',
    this.methods = const [],
  });

  final String platform;
  final String id;
  final String description;
  final List<DshCordisInspectMethod> methods;

  factory DshCordisInspectProvider.fromMap(Map<dynamic, dynamic> map) =>
      DshCordisInspectProvider(
        platform: map['platform'] as String? ?? '',
        id: map['id'] as String? ?? '',
        description: map['description'] as String? ?? '',
        methods: _list(map['methods'])
            .map(DshCordisInspectMethod.fromMap)
            .toList(),
      );
}

class DshCordisInspectResult {
  const DshCordisInspectResult({
    this.platform = '',
    this.provider = '',
    this.method = '',
    this.data,
  });

  final String platform;
  final String provider;
  final String method;
  final Object? data;

  factory DshCordisInspectResult.fromMap(Map<dynamic, dynamic> map) =>
      DshCordisInspectResult(
        platform: map['platform'] as String? ?? '',
        provider: map['provider'] as String? ?? '',
        method: map['method'] as String? ?? '',
        data: map['data'],
      );
}

class DshPluginContent {
  const DshPluginContent({
    this.sessionId = '',
    this.asOfSeq,
    this.truncated = false,
    this.deliverables = const DshPluginSection(),
    this.subagents = const DshPluginSection(),
    this.tasks = const DshPluginSection(),
    this.jobs = const DshPluginSection(),
    this.plan = const DshPluginPlan(),
    this.goal,
    this.skills = const DshPluginSection(),
    this.workflows = const DshPluginSection(),
    this.others = const DshPluginSection(),
    this.sources = const [],
  });

  final String sessionId;
  final int? asOfSeq;
  final bool truncated;
  final DshPluginSection<DshDeliverable> deliverables;
  final DshPluginSection<DshSubagent> subagents;
  final DshPluginSection<DshTask> tasks;
  final DshPluginSection<DshJob> jobs;
  final DshPluginPlan plan;
  final DshPluginGoal? goal;
  final DshPluginSection<DshSkill> skills;
  final DshPluginSection<DshPluginWorkflow> workflows;
  final DshPluginSection<DshPluginOther> others;

  /// Optional source index added by newer hosts; empty for old responses.
  final List<DshPluginSource> sources;

  /// True while a subagent or background job can still change state, which is
  /// what makes the open drawer worth refreshing.
  bool get hasRunningWork =>
      subagents.items.any((item) => item.running) ||
      jobs.items.any((item) => item.running);

  factory DshPluginContent.fromMap(Map<dynamic, dynamic> map) {
    final sections = map['sections'] as Map? ?? const {};
    return DshPluginContent(
      sessionId: map['sessionId'] as String? ?? '',
      asOfSeq: map['asOfSeq'] == null ? null : _int(map['asOfSeq']),
      truncated: map['truncated'] as bool? ?? false,
      deliverables: _pluginSection(
        sections['deliverables'],
        DshDeliverable.fromMap,
      ),
      subagents: _pluginSection(sections['subagents'], DshSubagent.fromMap),
      tasks: _pluginSection(sections['tasks'], DshTask.fromMap),
      jobs: _pluginSection(sections['jobs'], DshJob.fromMap),
      plan: DshPluginPlan.fromMap(sections['plan'] as Map? ?? const {}),
      goal: sections['goal'] is Map
          ? DshPluginGoal.fromMap(sections['goal'] as Map)
          : null,
      skills: _pluginSection(sections['skills'], DshSkill.fromMap),
      workflows: _pluginSection(
        sections['workflows'],
        DshPluginWorkflow.fromMap,
      ),
      others: _pluginSection(sections['others'], DshPluginOther.fromMap),
      sources: _list(map['sources']).map(DshPluginSource.fromMap).toList(),
    );
  }
}

/// One content source advertised by newer hosts: built-in or plugin-grouped.
class DshPluginSource {
  const DshPluginSource({
    required this.id,
    required this.title,
    this.kind = 'plugin',
    this.count = 0,
  });

  final String id;
  final String title;

  /// builtin / plugin.
  final String kind;
  final int count;

  factory DshPluginSource.fromMap(Map<dynamic, dynamic> map) => DshPluginSource(
    id: map['id'] as String? ?? '',
    title: map['title'] as String? ?? '',
    kind: map['kind'] as String? ?? 'plugin',
    count: _int(map['count']),
  );
}

DshPluginSection<T> _pluginSection<T>(
  Object? raw,
  T Function(Map<dynamic, dynamic>) parse,
) {
  final map = raw is Map ? raw : const {};
  return DshPluginSection<T>(
    count: _int(map['count']),
    items: _list(map['items']).map(parse).toList(),
    error: map['error'] as String?,
    retryable: map['retryable'] as bool? ?? false,
  );
}

class DshDeliverable {
  const DshDeliverable({
    required this.path,
    this.description,
    this.turn = 0,
    this.seq = 0,
    this.index = 0,
  });

  final String path;
  final String? description;
  final int turn;
  final int seq;
  final int index;

  String get name {
    final parts = path.split('/');
    return parts.isEmpty ? path : parts.last;
  }

  factory DshDeliverable.fromMap(Map<dynamic, dynamic> map) => DshDeliverable(
    path: map['path'] as String? ?? '',
    description: map['description'] as String?,
    turn: _int(map['turn']),
    seq: _int(map['seq']),
    index: _int(map['index']),
  );
}

class DshSubagent {
  const DshSubagent({
    required this.id,
    this.name,
    this.label,
    this.mode = 'one-shot',
    this.status = 'idle',
    this.title,
    this.tokens,
    this.durationMs = 0,
  });

  final String id;
  final String? name;
  final String? label;
  final String mode;
  final String status;
  final String? title;
  final int? tokens;
  final int durationMs;

  String get displayName => (name != null && name!.isNotEmpty)
      ? name!
      : (label != null && label!.isNotEmpty)
      ? label!
      : displayTitle;

  String get displayTitle => (title != null && title!.isNotEmpty) ? title! : id;

  bool get running => status == 'running';

  factory DshSubagent.fromMap(Map<dynamic, dynamic> map) => DshSubagent(
    id: map['id'] as String? ?? '',
    name: map['name'] as String?,
    label: map['label'] as String?,
    mode: map['mode'] as String? ?? 'one-shot',
    status: map['status'] as String? ?? 'idle',
    title: map['title'] as String?,
    tokens: map['tokens'] == null ? null : _int(map['tokens']),
    durationMs: _int(map['durationMs']),
  );
}

class DshTask {
  const DshTask({
    required this.id,
    this.subject = '',
    this.description = '',
    this.status = 'pending',
    this.ownerName,
    this.ownerId,
    this.blockedBy = const [],
  });

  final String id;
  final String subject;
  final String description;
  final String status;
  final String? ownerName;
  final String? ownerId;
  final List<String> blockedBy;

  String get owner => (ownerName != null && ownerName!.isNotEmpty)
      ? ownerName!
      : (ownerId ?? '');

  factory DshTask.fromMap(Map<dynamic, dynamic> map) => DshTask(
    id: map['id'] as String? ?? '',
    subject: map['subject'] as String? ?? '',
    description: map['description'] as String? ?? '',
    status: map['status'] as String? ?? 'pending',
    ownerName: map['ownerName'] as String?,
    ownerId: map['ownerId'] as String?,
    blockedBy:
        (map['blockedBy'] as List?)?.map((item) => '$item').toList() ??
        const [],
  );
}

class DshJobOutputInfo {
  const DshJobOutputInfo({this.total = 0, this.earliest = 0});

  final int total;
  final int earliest;

  factory DshJobOutputInfo.fromMap(Map<dynamic, dynamic> map) =>
      DshJobOutputInfo(
        total: _int(map['total']),
        earliest: _int(map['earliest']),
      );
}

class DshJob {
  const DshJob({
    required this.id,
    this.kind = 'job',
    this.label = '',
    this.status = 'running',
    this.progress,
    this.detail,
    this.exitCode,
    this.startedAt = 0,
    this.finishedAt,
    this.output = const DshJobOutputInfo(),
  });

  final String id;
  final String kind;
  final String label;
  final String status;
  final String? progress;
  final String? detail;
  final int? exitCode;
  final int startedAt;
  final int? finishedAt;
  final DshJobOutputInfo output;

  bool get running => status == 'running' || status == 'stopping';
  bool get failed => status == 'failed';

  factory DshJob.fromMap(Map<dynamic, dynamic> map) => DshJob(
    id: map['id'] as String? ?? '',
    kind: map['kind'] as String? ?? 'job',
    label: map['label'] as String? ?? '',
    status: map['status'] as String? ?? 'running',
    progress: map['progress'] as String?,
    detail: map['detail'] as String?,
    exitCode: map['exitCode'] == null ? null : _int(map['exitCode']),
    startedAt: _int(map['startedAt']),
    finishedAt: map['finishedAt'] == null ? null : _int(map['finishedAt']),
    output: DshJobOutputInfo.fromMap(
      map['output'] as Map? ?? const <String, dynamic>{},
    ),
  );
}

class DshJobOutput {
  const DshJobOutput({
    this.text = '',
    this.next = 0,
    this.lossy = false,
    this.status = 'running',
    this.loading = false,
    this.error,
  });

  final String text;
  final int next;
  final bool lossy;
  final String status;
  final bool loading;
  final String? error;

  bool get running => status == 'running' || status == 'stopping';

  factory DshJobOutput.fromMap(Map<dynamic, dynamic> map) => DshJobOutput(
    text: map['text'] as String? ?? '',
    next: _int(map['next']),
    lossy: map['lossy'] as bool? ?? false,
    status: map['status'] as String? ?? 'running',
    loading: map['loading'] as bool? ?? false,
    error: map['error'] as String?,
  );
}

class DshPluginOther {
  const DshPluginOther({
    required this.id,
    this.plugin = '',
    this.pluginTitle,
    this.kind = '',
    this.title = '',
    this.summary = '',
    this.json,
    this.seq,
  });

  final String id;
  final String plugin;

  /// Resolved plugin display name when the host matched it; null otherwise.
  final String? pluginTitle;
  final String kind;
  final String title;
  final String summary;

  /// Already redacted and bounded JSON text from the host.
  final String? json;
  final int? seq;

  factory DshPluginOther.fromMap(Map<dynamic, dynamic> map) => DshPluginOther(
    id: map['id'] as String? ?? '',
    plugin: map['plugin'] as String? ?? '',
    pluginTitle: map['pluginTitle'] as String?,
    kind: map['kind'] as String? ?? '',
    title: map['title'] as String? ?? '',
    summary: map['summary'] as String? ?? '',
    json: map['json'] as String?,
    seq: map['seq'] == null ? null : _int(map['seq']),
  );
}

class DshDeliverableFile {
  const DshDeliverableFile({
    this.kind = 'file',
    this.path = '',
    this.name = '',
    this.mediaType = 'application/octet-stream',
    this.bytes = 0,
    this.text,
    this.base64,
    this.tooLarge = false,
  });

  final String kind;
  final String path;
  final String name;
  final String mediaType;
  final int bytes;
  final String? text;
  final String? base64;
  final bool tooLarge;

  factory DshDeliverableFile.fromMap(Map<dynamic, dynamic> map) =>
      DshDeliverableFile(
        kind: map['kind'] as String? ?? 'file',
        path: map['path'] as String? ?? '',
        name: map['name'] as String? ?? '',
        mediaType: map['mediaType'] as String? ?? 'application/octet-stream',
        bytes: _int(map['bytes']),
        text: map['text'] as String?,
        base64: map['base64'] as String?,
        tooLarge: map['tooLarge'] as bool? ?? false,
      );
}

class DshWorkspaceEntry {
  const DshWorkspaceEntry({
    required this.name,
    required this.type,
    this.size,
    this.modifiedAt,
    this.targetKey = '',
    this.displayPath = '',
  });

  final String name;
  final String type;
  final int? size;
  final String? modifiedAt;
  final String targetKey;
  final String displayPath;

  bool get isDirectory => type == 'directory';

  factory DshWorkspaceEntry.fromMap(Map<dynamic, dynamic> map) =>
      DshWorkspaceEntry(
        name: map['name'] as String? ?? '',
        type: map['type'] as String? ?? 'file',
        size: map['size'] == null ? null : _int(map['size']),
        modifiedAt: map['modifiedAt'] as String?,
        targetKey: map['targetKey'] as String? ?? '',
        displayPath: map['displayPath'] as String? ?? '',
      );
}

class DshWorkspaceFile {
  const DshWorkspaceFile({
    required this.path,
    required this.text,
    required this.loading,
    required this.error,
    required this.eof,
    required this.offset,
    this.kind = 'text',
    this.mediaType = '',
    this.encoding = '',
    this.base64 = '',
    this.size = 0,
  });

  final String path;
  final String text;
  final bool loading;
  final String? error;
  final bool eof;
  final int offset;
  final String kind;
  final String mediaType;
  final String encoding;
  final String base64;
  final int size;

  bool get isImage => kind == 'image';
  bool get isPdf => kind == 'pdf';

  factory DshWorkspaceFile.fromMap(Map<dynamic, dynamic> map) =>
      DshWorkspaceFile(
        path: map['path'] as String? ?? '',
        text: map['text'] as String? ?? '',
        loading: map['loading'] as bool? ?? false,
        error: map['error'] as String?,
        eof: map['eof'] as bool? ?? true,
        offset: _int(map['offset']),
        kind: map['kind'] as String? ?? 'text',
        mediaType: map['mediaType'] as String? ?? '',
        encoding: map['encoding'] as String? ?? '',
        base64: map['base64'] as String? ?? '',
        size: _int(map['size']),
      );
}

class DshWorkspaceBrowser {
  const DshWorkspaceBrowser({
    this.workspaceId,
    this.title = '',
    this.path = '',
    this.targetKey = '',
    this.parentTargetKey = '',
    this.entries = const [],
    this.loading = false,
    this.error,
    this.truncated = false,
    this.file,
  });

  final String? workspaceId;
  final String title;
  final String path;
  final String targetKey;
  final String parentTargetKey;
  final List<DshWorkspaceEntry> entries;
  final bool loading;
  final String? error;
  final bool truncated;
  final DshWorkspaceFile? file;

  bool get open => workspaceId != null;

  factory DshWorkspaceBrowser.fromMap(Map<dynamic, dynamic> map) =>
      DshWorkspaceBrowser(
        workspaceId: map['workspaceId'] as String?,
        title: map['title'] as String? ?? '',
        path: map['path'] as String? ?? '',
        targetKey: map['targetKey'] as String? ?? '',
        parentTargetKey: map['parentTargetKey'] as String? ?? '',
        entries: _list(map['entries']).map(DshWorkspaceEntry.fromMap).toList(),
        loading: map['loading'] as bool? ?? false,
        error: map['error'] as String?,
        truncated: map['truncated'] as bool? ?? false,
        file: map['file'] == null
            ? null
            : DshWorkspaceFile.fromMap(map['file'] as Map),
      );
}

class DshGitCounts {
  const DshGitCounts({
    this.staged = 0,
    this.unstaged = 0,
    this.untracked = 0,
    this.conflicted = 0,
    this.total = 0,
  });

  final int staged;
  final int unstaged;
  final int untracked;
  final int conflicted;
  final int total;

  bool get clean => total == 0;

  factory DshGitCounts.fromMap(Map<dynamic, dynamic> map) => DshGitCounts(
    staged: _int(map['staged']),
    unstaged: _int(map['unstaged']),
    untracked: _int(map['untracked']),
    conflicted: _int(map['conflicted']),
    total: _int(map['total']),
  );
}

class DshGitSummary {
  const DshGitSummary({
    this.isRepo = false,
    this.root,
    this.name,
    this.branch,
    this.detached = false,
    this.head,
    this.upstream,
    this.ahead,
    this.behind,
    this.counts = const DshGitCounts(),
    this.truncated = false,
  });

  final bool isRepo;
  final String? root;
  final String? name;
  final String? branch;
  final bool detached;
  final String? head;
  final String? upstream;
  final int? ahead;
  final int? behind;
  final DshGitCounts counts;
  final bool truncated;

  String get displayBranch {
    if (detached) {
      final hash = head ?? '';
      return 'detached@${hash.length > 8 ? hash.substring(0, 8) : hash}';
    }
    final value = branch?.trim() ?? '';
    return value.isEmpty ? '（未知分支）' : value;
  }

  factory DshGitSummary.fromMap(Map<dynamic, dynamic> map) => DshGitSummary(
    isRepo: map['isRepo'] as bool? ?? false,
    root: map['root'] as String?,
    name: map['name'] as String?,
    branch: map['branch'] as String?,
    detached: map['detached'] as bool? ?? false,
    head: map['head'] as String?,
    upstream: map['upstream'] as String?,
    ahead: _optInt(map['ahead']),
    behind: _optInt(map['behind']),
    counts: DshGitCounts.fromMap(
      map['counts'] as Map? ?? const <String, dynamic>{},
    ),
    truncated: map['truncated'] as bool? ?? false,
  );
}

class DshGitCommit {
  const DshGitCommit({
    required this.hash,
    required this.shortHash,
    required this.author,
    required this.time,
    required this.subject,
  });

  final String hash;
  final String shortHash;
  final String author;
  final int time;
  final String subject;

  factory DshGitCommit.fromMap(Map<dynamic, dynamic> map) => DshGitCommit(
    hash: map['hash'] as String? ?? '',
    shortHash: map['shortHash'] as String? ?? '',
    author: map['author'] as String? ?? '',
    time: _int(map['time']),
    subject: map['subject'] as String? ?? '',
  );
}

class DshGitLog {
  const DshGitLog({
    this.isRepo = false,
    this.items = const [],
    this.truncated = false,
  });

  final bool isRepo;
  final List<DshGitCommit> items;
  final bool truncated;

  factory DshGitLog.fromMap(Map<dynamic, dynamic> map) => DshGitLog(
    isRepo: map['isRepo'] as bool? ?? false,
    items: _list(map['items']).map(DshGitCommit.fromMap).toList(),
    truncated: map['truncated'] as bool? ?? false,
  );
}

class DshGitDiff {
  const DshGitDiff({
    this.isRepo = false,
    this.path = '',
    this.staged = false,
    this.text = '',
    this.bytes = 0,
    this.truncated = false,
  });

  final bool isRepo;
  final String path;
  final bool staged;
  final String text;
  final int bytes;
  final bool truncated;

  factory DshGitDiff.fromMap(Map<dynamic, dynamic> map) => DshGitDiff(
    isRepo: map['isRepo'] as bool? ?? false,
    path: map['path'] as String? ?? '',
    staged: map['staged'] as bool? ?? false,
    text: map['text'] as String? ?? '',
    bytes: _int(map['bytes']),
    truncated: map['truncated'] as bool? ?? false,
  );
}

/// Read-only Git view for the workspace the browser has open.
class DshGitState {
  const DshGitState({
    this.workspaceId,
    this.summary,
    this.log,
    this.loading = false,
    this.error,
    this.diff,
    this.diffPath = '',
    this.diffStaged = false,
    this.diffLoading = false,
    this.diffError,
  });

  final String? workspaceId;
  final DshGitSummary? summary;
  final DshGitLog? log;
  final bool loading;
  final String? error;
  final DshGitDiff? diff;
  final String diffPath;
  final bool diffStaged;
  final bool diffLoading;
  final String? diffError;

  factory DshGitState.fromMap(Map<dynamic, dynamic> map) => DshGitState(
    workspaceId: map['workspaceId'] as String?,
    summary: map['summary'] == null
        ? null
        : DshGitSummary.fromMap(map['summary'] as Map),
    log: map['log'] == null ? null : DshGitLog.fromMap(map['log'] as Map),
    loading: map['loading'] as bool? ?? false,
    error: map['error'] as String?,
    diff: map['diff'] == null ? null : DshGitDiff.fromMap(map['diff'] as Map),
    diffPath: map['diffPath'] as String? ?? '',
    diffStaged: map['diffStaged'] as bool? ?? false,
    diffLoading: map['diffLoading'] as bool? ?? false,
    diffError: map['diffError'] as String?,
  );
}

class DshCommand {
  const DshCommand({
    required this.name,
    required this.description,
    this.hint = '',
  });

  final String name;
  final String description;
  final String hint;

  factory DshCommand.fromMap(Map<dynamic, dynamic> map) {
    final input = map['input'];
    return DshCommand(
      name: map['name'] as String? ?? '',
      description: map['description'] as String? ?? '',
      hint: input is Map ? input['hint'] as String? ?? '' : '',
    );
  }
}

class DshSkill {
  const DshSkill({
    required this.name,
    this.description = '',
    this.modelInvocable = false,
  });

  final String name;
  final String description;
  final bool modelInvocable;

  factory DshSkill.fromMap(Map<dynamic, dynamic> map) => DshSkill(
    name: map['name'] as String? ?? '',
    description: map['description'] as String? ?? '',
    modelInvocable: map['modelInvocable'] == true,
  );
}

class DshFileReference {
  const DshFileReference({required this.path, this.kind = 'file'});

  final String path;
  final String kind;

  bool get isDirectory => kind == 'directory';

  factory DshFileReference.fromMap(Map<dynamic, dynamic> map) =>
      DshFileReference(
        path: map['path'] as String? ?? '',
        kind: map['kind'] == 'directory' ? 'directory' : 'file',
      );
}

/// Chunked download progress for a completed Host transfer file.
class DshTransferDownload {
  const DshTransferDownload({
    this.fileId = '',
    this.name = '',
    this.downloading = false,
    this.progress = 0,
    this.receivedBytes = 0,
    this.totalBytes = 0,
    this.savedName = '',
    this.error,
  });

  final String fileId;
  final String name;
  final bool downloading;
  final double progress;
  final int receivedBytes;
  final int totalBytes;
  final String savedName;
  final String? error;

  factory DshTransferDownload.fromMap(Map<dynamic, dynamic> map) =>
      DshTransferDownload(
        fileId: map['fileId'] as String? ?? '',
        name: map['name'] as String? ?? '',
        downloading: map['downloading'] as bool? ?? false,
        progress: (map['progress'] as num?)?.toDouble() ?? 0,
        receivedBytes: (map['receivedBytes'] as num?)?.toInt() ?? 0,
        totalBytes: (map['totalBytes'] as num?)?.toInt() ?? 0,
        savedName: map['savedName'] as String? ?? '',
        error: map['error'] as String?,
      );
}

/// Display-only Host provider row fetched through the readonly BFF.
class DshHostProvider {
  const DshHostProvider({required this.id, required this.name});

  final String id;
  final String name;

  factory DshHostProvider.fromMap(Map<dynamic, dynamic> map) => DshHostProvider(
    id: map['id'] as String? ?? '',
    name: map['name'] as String? ?? '',
  );
}

/// One Host schedule row rendered read-only in the automation sheet.
class DshScheduleEntry {
  const DshScheduleEntry({
    required this.id,
    this.sessionId = '',
    this.kind = '',
    this.title = '',
    this.prompt = '',
    this.state = '',
    this.status = '',
    this.involvedSessionIds = const [],
    this.targetSessionId,
    this.scheduledAt,
    this.time,
    this.timeZone,
    this.weekdays = const [],
    this.expression,
    this.rrule,
    this.updatedAt,
    this.afterSeconds,
    this.everySeconds,
    this.executionActive = false,
    this.lastDeliveryScheduledAt,
    this.lastDeliveryDeliveredAt,
  });

  final String id;
  final String sessionId;
  final String kind;
  final String title;
  final String prompt;
  final String state;
  final String status;
  final List<String> involvedSessionIds;
  final String? targetSessionId;
  final String? scheduledAt;
  final String? time;
  final String? timeZone;
  final List<int> weekdays;
  final String? expression;
  final String? rrule;
  final String? updatedAt;
  final double? afterSeconds;
  final double? everySeconds;
  final bool executionActive;
  final String? lastDeliveryScheduledAt;
  final String? lastDeliveryDeliveredAt;

  bool get isActive => state == 'active';

  factory DshScheduleEntry.fromMap(Map<dynamic, dynamic> map) {
    final target = map['target'] is Map ? map['target'] as Map : const {};
    final delivery = map['lastDelivery'] is Map
        ? map['lastDelivery'] as Map
        : const {};
    final involved = map['involvedSessionIds'] is List
        ? (map['involvedSessionIds'] as List).whereType<String>().toList()
        : const <String>[];
    final weekdays = map['weekdays'] is List
        ? (map['weekdays'] as List)
              .whereType<num>()
              .map((value) => value.toInt())
              .where((value) => value >= 1 && value <= 7)
              .toList()
        : const <int>[];
    String? text(dynamic value) =>
        value is String && value.trim().isNotEmpty ? value.trim() : null;
    double? seconds(dynamic value) =>
        value is num && value > 0 ? value.toDouble() : null;
    return DshScheduleEntry(
      id: map['id'] as String? ?? '',
      sessionId: map['sessionId'] as String? ?? '',
      kind: map['kind'] as String? ?? '',
      title: map['title'] as String? ?? '',
      prompt: map['prompt'] as String? ?? '',
      state: map['state'] as String? ?? '',
      status: map['status'] as String? ?? '',
      involvedSessionIds: involved,
      targetSessionId:
          text(map['targetSessionId']) ?? text(target['sessionId']),
      scheduledAt: text(map['scheduledAt']),
      time: text(map['time']),
      timeZone: text(map['timeZone']),
      weekdays: weekdays,
      expression: text(map['expression']),
      rrule: text(map['rrule']),
      updatedAt: text(map['updatedAt']),
      afterSeconds: seconds(map['afterSeconds']),
      everySeconds: seconds(map['everySeconds']),
      executionActive: map['executionActive'] == true,
      lastDeliveryScheduledAt: text(delivery['scheduledAt']),
      lastDeliveryDeliveredAt: text(delivery['deliveredAt']),
    );
  }
}

/// One delivery record from the Host schedule history endpoint.
class DshScheduleHistoryRecord {
  const DshScheduleHistoryRecord({
    required this.messageId,
    this.scheduledAt,
    this.deliveredAt,
    this.prompt,
    this.targetSessionId,
  });

  final String messageId;
  final String? scheduledAt;
  final String? deliveredAt;
  final String? prompt;
  final String? targetSessionId;

  factory DshScheduleHistoryRecord.fromMap(Map<dynamic, dynamic> map) {
    String? text(dynamic value) =>
        value is String && value.trim().isNotEmpty ? value.trim() : null;
    return DshScheduleHistoryRecord(
      messageId: map['messageId'] as String? ?? '',
      scheduledAt: text(map['scheduledAt']),
      deliveredAt: text(map['deliveredAt']),
      prompt: text(map['prompt']),
      targetSessionId: text(map['targetSessionId']),
    );
  }
}

/// One Host message-feedback sidecar row (`messageFeedback.list`).
class DshMessageFeedbackItem {
  const DshMessageFeedbackItem({
    required this.messageId,
    required this.rating,
    required this.version,
    this.note,
    this.createdAt = 0,
    this.updatedAt = 0,
  });

  final String messageId;
  final String rating;
  final String version;
  final String? note;
  final int createdAt;
  final int updatedAt;

  bool get positive => rating == 'positive';

  factory DshMessageFeedbackItem.fromMap(Map<dynamic, dynamic> map) {
    final messageId = map['messageId'];
    final rating = map['rating'];
    final version = map['version'];
    final note = map['note'];
    return DshMessageFeedbackItem(
      messageId: messageId is String ? messageId.trim() : '',
      rating: rating is String ? rating : '',
      version: version is String ? version.trim() : '',
      note: note is String && note.isNotEmpty ? note : null,
      createdAt: _int(map['createdAt']),
      updatedAt: _int(map['updatedAt']),
    );
  }
}

class DshPermissionPreset {
  const DshPermissionPreset({
    required this.value,
    required this.name,
    this.description = '',
  });

  final String value;
  final String name;
  final String description;

  factory DshPermissionPreset.fromMap(Map<dynamic, dynamic> map) =>
      DshPermissionPreset(
        value: map['value'] as String? ?? '',
        name: map['name'] as String? ?? '',
        description: map['description'] as String? ?? '',
      );
}

class DshAppState {
  const DshAppState({
    required this.revision,
    required this.credentials,
    required this.pairing,
    required this.pairError,
    required this.sessions,
    this.archivedSessions = const [],
    required this.sessionsLoading,
    required this.sessionsError,
    this.sessionListFallback = false,
    required this.myScope,
    required this.creatingSession,
    required this.createSessionError,
    required this.devices,
    required this.devicesLoading,
    required this.devicesError,
    required this.transports,
    required this.transportProbing,
    required this.transportError,
    required this.p2p,
    required this.p2pTunnel,
    required this.p2pLine,
    required this.tailnet,
    required this.conversation,
    this.search = const DshSearchState(),
    this.renamingSession,
    this.renameError,
    this.workspaces = const [],
    this.workspacesLoading = false,
    this.workspacesError,
    this.agentPresets = const [],
    this.agentPresetsLoading = false,
    this.agentPresetsError,
    this.agentPresetsUnavailable = false,
    this.selectingAgentPreset = false,
    this.connection = const DshConnectionSummary(),
    this.connectionLine = const DshConnectionLine(),
    this.features = const [],
    this.p2pSupported = false,
    this.connectionProbing = false,
    this.pluginRevision = '',
    this.plugins = const [],
    this.pluginGroups = const [],
    this.pluginsLoading = false,
    this.pluginsError,
    this.pluginsUnavailable = false,
    this.pluginTogglingId,
    this.browser = const DshWorkspaceBrowser(),
    this.git = const DshGitState(),
    this.attachmentImages = const {},
    this.hosts = const [],
    this.addingHost = false,
    this.webUiUrl = '',
    this.answererState = 'stub',
    this.commands = const [],
    this.commandsLoading = false,
    this.commandsError,
    this.skills = const [],
    this.skillsLoading = false,
    this.skillsError,
    this.fileReferences = const [],
    this.fileReferencesLoading = false,
    this.fileReferencesError,
    this.permissionPresets = const [],
    this.permissionPresetsAvailable = false,
    this.permissionPresetsLoading = false,
    this.permissionPresetsError,
    this.permissionPresetDefault,
    this.permissionPresetCurrent,
    this.permissionPresetSetting = false,
    this.permissionPresetError,
    this.privilegedProviders = const [],
    this.privilegedProvidersLoading = false,
    this.privilegedProvidersError,
    this.transferDownload = const DshTransferDownload(),
    this.privilegedSettingsKeys = const [],
    this.privilegedSettingsLoading = false,
    this.privilegedSettingsError,
    this.privilegedPresetKeys = const [],
    this.privilegedPresetLoading = false,
    this.privilegedPresetError,
    this.privilegedBalanceLoaded = false,
    this.privilegedBalanceSupported = false,
    this.privilegedBalanceKeys = const [],
    this.privilegedBalanceLoading = false,
    this.privilegedBalanceError,
    this.automationTasks = const [],
    this.automationLoading = false,
    this.automationError,
    this.automationUnavailable = false,
    this.automationHistoryTaskId,
    this.automationHistory = const [],
    this.automationHistoryLoading = false,
    this.automationHistoryError,
    this.automationHistoryEarlierUnavailable = false,
    this.automationHistoryEarlierPruned = false,
    this.automationHistoryNextBefore,
    this.automationHistoryRetentionDays = 0,
    this.automationHistoryRetentionRecords = 0,
    this.automationActionId,
    this.automationActionError,
    this.automationNotice,
    this.feedbackSessionId,
    this.feedbackItems = const [],
    this.feedbackLoading = false,
    this.feedbackError,
    this.feedbackUnavailable = false,
    this.goalActionKey,
    this.goalActionError,
    this.goalNotice,
    this.lspLoading = false,
    this.lspError,
    this.lspResult,
    this.cordisProviders = const [],
    this.cordisDirectoryLoading = false,
    this.cordisDirectoryError,
    this.cordisQueryLoading = false,
    this.cordisQueryError,
    this.cordisResult,
    this.feedbackActionKey,
    this.feedbackActionError,
    this.feedbackNotice,
    this.surfaceStates = const {},
    this.privilegedStates = const {},
    this.linesRevision = 0,
  });

  final int revision;
  final DshCredentials? credentials;
  final bool pairing;
  final String? pairError;
  final List<DshSession> sessions;
  final List<DshSession> archivedSessions;
  final bool sessionsLoading;
  final String? sessionsError;
  final bool sessionListFallback;
  final String myScope;
  final bool creatingSession;
  final String? createSessionError;
  final List<DshDevice> devices;
  final bool devicesLoading;
  final String? devicesError;
  final List<DshTransport> transports;
  final bool transportProbing;
  final String? transportError;
  final DshP2p p2p;
  final DshP2pTunnel p2pTunnel;
  final DshP2pLine p2pLine;
  final DshTailnet tailnet;
  final DshConversation? conversation;
  final DshSearchState search;
  final String? renamingSession;
  final String? renameError;
  final List<DshWorkspace> workspaces;
  final bool workspacesLoading;
  final String? workspacesError;

  /// Agent preset roster for blank-session mode selection.
  final List<DshAgentPreset> agentPresets;
  final bool agentPresetsLoading;
  final String? agentPresetsError;
  final bool agentPresetsUnavailable;
  final bool selectingAgentPreset;

  /// Derived connection phase/mode/signal and diagnostics.
  final DshConnectionSummary connection;

  /// Single-sentence projection for the dock; raw fields stay in diagnostics.
  final DshConnectionLine connectionLine;

  /// Capabilities advertised by the host; empty means legacy host.
  final List<String> features;

  bool hasFeature(String name) => features.contains(name);

  /// Host advertises the p2p capability.
  final bool p2pSupported;

  /// Slash command registry from the host.
  final List<DshCommand> commands;
  final bool commandsLoading;
  final String? commandsError;

  /// Skill catalog from the host for the current session.
  final List<DshSkill> skills;
  final bool skillsLoading;
  final String? skillsError;

  /// File-reference completion candidates for `@`.
  final List<DshFileReference> fileReferences;
  final bool fileReferencesLoading;
  final String? fileReferencesError;

  /// Permission presets discovered from the Host; switching stays session-level.
  final List<DshPermissionPreset> permissionPresets;
  final bool permissionPresetsAvailable;
  final bool permissionPresetsLoading;
  final String? permissionPresetsError;
  final String? permissionPresetDefault;
  final String? permissionPresetCurrent;
  final bool permissionPresetSetting;
  final String? permissionPresetError;

  /// Read-only Host provider catalog fetched on explicit user action.
  final List<DshHostProvider> privilegedProviders;
  final bool privilegedProvidersLoading;
  final String? privilegedProvidersError;

  /// Chunked download state for a completed Host transfer file.
  final DshTransferDownload transferDownload;

  /// Read-only settings/agent-preset projections (top-level keys only).
  final List<String> privilegedSettingsKeys;
  final bool privilegedSettingsLoading;
  final String? privilegedSettingsError;
  final List<String> privilegedPresetKeys;
  final bool privilegedPresetLoading;
  final String? privilegedPresetError;

  /// BFF-side balance snapshot projection; `supported:false` is a weak placeholder.
  final bool privilegedBalanceLoaded;
  final bool privilegedBalanceSupported;
  final List<String> privilegedBalanceKeys;
  final bool privilegedBalanceLoading;
  final String? privilegedBalanceError;

  /// Read-only automation/schedule catalog and bounded history.
  final List<DshScheduleEntry> automationTasks;
  final bool automationLoading;
  final String? automationError;
  final bool automationUnavailable;
  final String? automationHistoryTaskId;
  final List<DshScheduleHistoryRecord> automationHistory;
  final bool automationHistoryLoading;
  final String? automationHistoryError;
  final bool automationHistoryEarlierUnavailable;
  final bool automationHistoryEarlierPruned;
  final String? automationHistoryNextBefore;
  final int automationHistoryRetentionDays;
  final int automationHistoryRetentionRecords;
  final String? automationActionId;
  final String? automationActionError;
  final String? automationNotice;

  /// Message feedback read from the Host sidecar for one session.
  final String? feedbackSessionId;
  final List<DshMessageFeedbackItem> feedbackItems;
  final bool feedbackLoading;
  final String? feedbackError;
  final bool feedbackUnavailable;
  final String? feedbackActionKey;
  final String? feedbackActionError;
  final String? feedbackNotice;

  /// In-flight goal action key and its last error/notice.
  final String? goalActionKey;
  final String? goalActionError;
  final String? goalNotice;

  /// Read-only LSP query state for the runtime panel.
  final bool lspLoading;
  final String? lspError;
  final DshLspResult? lspResult;

  /// Read-only Cordis inspect provider directory and query state.
  final List<DshCordisInspectProvider> cordisProviders;
  final bool cordisDirectoryLoading;
  final String? cordisDirectoryError;
  final bool cordisQueryLoading;
  final String? cordisQueryError;
  final DshCordisInspectResult? cordisResult;

  /// Read-only surfaceStates diagnostic map (13 closed keys).
  final Map<String, String> surfaceStates;

  /// Read-only privilegedStates tier maps.
  final Map<String, Map<String, String>> privilegedStates;

  /// Monotonic host lines revision.
  final int linesRevision;

  /// An authenticated route probe is in flight.
  final bool connectionProbing;

  /// Opaque plugin inventory revision for optimistic toggles.
  final String pluginRevision;

  /// Installed plugins on the paired computer, display fields only.
  final List<DshPlugin> plugins;
  final List<DshPluginGroup> pluginGroups;
  final bool pluginsLoading;
  final String? pluginsError;
  final bool pluginsUnavailable;
  final String? pluginTogglingId;
  final DshWorkspaceBrowser browser;

  /// Git summary/log/diff for the open workspace.
  final DshGitState git;

  /// Loaded history images keyed by attachment id.
  final Map<String, String> attachmentImages;

  /// Every paired computer, most recently used first.
  final List<DshHost> hosts;

  /// True while the pair screen is adding a computer beside the current one.
  final bool addingHost;

  /// Owner-configured desktop Web UI origin; empty hides the WebView entry.
  final String webUiUrl;

  /// Host answerer gate: `available` or `stub` (read-only approval cards).
  final String answererState;
  bool get answererAvailable => answererState == 'available';

  DshHost? get currentHost {
    for (final host in hosts) {
      if (host.current) return host;
    }
    return hosts.isEmpty ? null : hosts.first;
  }

  bool get isAdmin => myScope == 'admin';

  factory DshAppState.fromMap(Map<dynamic, dynamic> map) => DshAppState(
    revision: _int(map['revision']),
    credentials: map['credentials'] is Map
        ? DshCredentials.fromMap(map['credentials'] as Map)
        : null,
    pairing: _bool(map['pairing']),
    pairError: _optStr(map['pairError']),
    sessions: _list(map['sessions']).map(DshSession.fromMap).toList(),
    archivedSessions: _list(map['archivedSessions'])
        .map(DshSession.fromMap)
        .toList(),
    sessionsLoading: _bool(map['sessionsLoading']),
    sessionsError: _optStr(map['sessionsError']),
    sessionListFallback: _bool(map['sessionListFallback']),
    myScope: map['myScope'] is String ? map['myScope'] as String : 'operator',
    creatingSession: _bool(map['creatingSession']),
    createSessionError: _optStr(map['createSessionError']),
    agentPresets: _list(map['agentPresets'])
        .map(DshAgentPreset.fromMap)
        .toList(),
    agentPresetsLoading: _bool(map['agentPresetsLoading']),
    agentPresetsError: _optStr(map['agentPresetsError']),
    agentPresetsUnavailable: _bool(map['agentPresetsUnavailable']),
    selectingAgentPreset: _bool(map['selectingAgentPreset']),
    connection: DshConnectionSummary.fromMap(
      map['connection'] is Map
          ? map['connection'] as Map
          : const <String, dynamic>{},
    ),
    connectionLine: map['connectionLine'] is Map
        ? DshConnectionLine.fromMap(map['connectionLine'] as Map)
        : const DshConnectionLine(),
    features: map['features'] is List
        ? (map['features'] as List).whereType<String>().toList()
        : const [],
    commands: _list(map['commands']).map(DshCommand.fromMap).toList(),
    commandsLoading: _bool(map['commandsLoading']),
    commandsError: _optStr(map['commandsError']),
    skills: _list(map['skills']).map(DshSkill.fromMap).toList(),
    skillsLoading: _bool(map['skillsLoading']),
    skillsError: _optStr(map['skillsError']),
    fileReferences: _list(map['fileReferences'])
        .map(DshFileReference.fromMap)
        .toList(),
    fileReferencesLoading: _bool(map['fileReferencesLoading']),
    fileReferencesError: _optStr(map['fileReferencesError']),
    permissionPresets: _list(map['permissionPresets'])
        .map(DshPermissionPreset.fromMap)
        .toList(),
    permissionPresetsAvailable: _bool(map['permissionPresetsAvailable']),
    permissionPresetsLoading: _bool(map['permissionPresetsLoading']),
    permissionPresetsError: _optStr(map['permissionPresetsError']),
    permissionPresetDefault: _optStr(map['permissionPresetDefault']),
    permissionPresetCurrent: _optStr(map['permissionPresetCurrent']),
    permissionPresetSetting: _bool(map['permissionPresetSetting']),
    permissionPresetError: _optStr(map['permissionPresetError']),
    privilegedProviders: _list(map['privilegedProviders'])
        .map(DshHostProvider.fromMap)
        .toList(),
    privilegedProvidersLoading: _bool(map['privilegedProvidersLoading']),
    privilegedProvidersError: _optStr(map['privilegedProvidersError']),
    transferDownload: map['transferDownload'] is Map
        ? DshTransferDownload.fromMap(map['transferDownload'] as Map)
        : const DshTransferDownload(),
    privilegedSettingsKeys:
        (map['privilegedSettingsKeys'] as List?)
            ?.whereType<String>()
            .toList() ??
        const [],
    privilegedSettingsLoading: _bool(map['privilegedSettingsLoading']),
    privilegedSettingsError: _optStr(map['privilegedSettingsError']),
    privilegedPresetKeys:
        (map['privilegedPresetKeys'] as List?)?.whereType<String>().toList() ??
        const [],
    privilegedPresetLoading: _bool(map['privilegedPresetLoading']),
    privilegedPresetError: _optStr(map['privilegedPresetError']),
    privilegedBalanceLoaded: _bool(map['privilegedBalanceLoaded']),
    privilegedBalanceSupported: _bool(map['privilegedBalanceSupported']),
    privilegedBalanceKeys:
        (map['privilegedBalanceKeys'] as List?)
            ?.whereType<String>()
            .toList() ??
        const [],
    privilegedBalanceLoading: _bool(map['privilegedBalanceLoading']),
    privilegedBalanceError: _optStr(map['privilegedBalanceError']),
    automationTasks: _list(map['automationTasks'])
        .map(DshScheduleEntry.fromMap)
        .toList(),
    automationLoading: _bool(map['automationLoading']),
    automationError: _optStr(map['automationError']),
    automationUnavailable: _bool(map['automationUnavailable']),
    automationHistoryTaskId: _optStr(map['automationHistoryTaskId']),
    automationHistory: _list(map['automationHistory'])
        .map(DshScheduleHistoryRecord.fromMap)
        .toList(),
    automationHistoryLoading: _bool(map['automationHistoryLoading']),
    automationHistoryError: _optStr(map['automationHistoryError']),
    automationHistoryEarlierUnavailable: _bool(
      map['automationHistoryEarlierUnavailable'],
    ),
    automationHistoryEarlierPruned: _bool(
      map['automationHistoryEarlierPruned'],
    ),
    automationHistoryNextBefore: _optStr(map['automationHistoryNextBefore']),
    automationHistoryRetentionDays: _int(map['automationHistoryRetentionDays']),
    automationHistoryRetentionRecords: _int(
      map['automationHistoryRetentionRecords'],
    ),
    automationActionId: _optStr(map['automationActionId']),
    automationActionError: _optStr(map['automationActionError']),
    automationNotice: _optStr(map['automationNotice']),
    feedbackSessionId: _optStr(map['feedbackSessionId']),
    feedbackItems: _list(map['feedbackItems'])
        .map(DshMessageFeedbackItem.fromMap)
        .toList(),
    feedbackLoading: _bool(map['feedbackLoading']),
    feedbackError: _optStr(map['feedbackError']),
    feedbackUnavailable: _bool(map['feedbackUnavailable']),
    goalActionKey: _optStr(map['goalActionKey']),
    goalActionError: _optStr(map['goalActionError']),
    goalNotice: _optStr(map['goalNotice']),
    lspLoading: _bool(map['lspLoading']),
    lspError: _optStr(map['lspError']),
    lspResult: map['lspResult'] is Map
        ? DshLspResult.fromMap(map['lspResult'] as Map)
        : null,
    cordisProviders: _list(map['cordisProviders'])
        .map(DshCordisInspectProvider.fromMap)
        .toList(),
    cordisDirectoryLoading: _bool(map['cordisDirectoryLoading']),
    cordisDirectoryError: _optStr(map['cordisDirectoryError']),
    cordisQueryLoading: _bool(map['cordisQueryLoading']),
    cordisQueryError: _optStr(map['cordisQueryError']),
    cordisResult: map['cordisResult'] is Map
        ? DshCordisInspectResult.fromMap(map['cordisResult'] as Map)
        : null,
    feedbackActionKey: _optStr(map['feedbackActionKey']),
    feedbackActionError: _optStr(map['feedbackActionError']),
    feedbackNotice: _optStr(map['feedbackNotice']),
    surfaceStates: _stringMap(map['surfaceStates']),
    privilegedStates: _nestedStringMap(map['privilegedStates']),
    linesRevision: _int(map['linesRevision']),
    p2pSupported: map['p2pSupported'] is bool && map['p2pSupported'] == true,
    connectionProbing:
        map['connectionProbing'] is bool && map['connectionProbing'] == true,
    pluginRevision: map['pluginRevision'] is String
        ? map['pluginRevision'] as String
        : '',
    devices: _list(map['devices']).map(DshDevice.fromMap).toList(),
    devicesLoading: _bool(map['devicesLoading']),
    devicesError: _optStr(map['devicesError']),
    transports: _list(map['transports']).map(DshTransport.fromMap).toList(),
    transportProbing: _bool(map['transportProbing']),
    transportError: _optStr(map['transportError']),
    p2p: DshP2p.fromMap(_asMap(map['p2p'])),
    p2pTunnel: DshP2pTunnel.fromMap(_asMap(map['p2pTunnel'])),
    p2pLine: DshP2pLine.fromMap(_asMap(map['p2pLine'])),
    tailnet: DshTailnet.fromMap(_asMap(map['tailnet'])),
    conversation: map['conversation'] is Map
        ? DshConversation.fromMap(map['conversation'] as Map)
        : null,
    search: DshSearchState.fromMap(_asMap(map['search'])),
    renamingSession: _optStr(map['renamingSession']),
    renameError: _optStr(map['renameError']),
    workspaces: _list(map['workspaces']).map(DshWorkspace.fromMap).toList(),
    workspacesLoading: _bool(map['workspacesLoading']),
    workspacesError: _optStr(map['workspacesError']),
    plugins: _list(map['plugins']).map(DshPlugin.fromMap).toList(),
    pluginGroups: _list(map['pluginGroups'])
        .map(DshPluginGroup.fromMap)
        .toList(),
    pluginsLoading: _bool(map['pluginsLoading']),
    pluginsError: _optStr(map['pluginsError']),
    pluginsUnavailable: _bool(map['pluginsUnavailable']),
    pluginTogglingId: _optStr(map['pluginTogglingId']),
    browser: DshWorkspaceBrowser.fromMap(_asMap(map['browser'])),
    git: DshGitState.fromMap(_asMap(map['git'])),
    attachmentImages:
        (map['attachmentImages'] as Map?)?.map(
          (key, value) => MapEntry('$key', '$value'),
        ) ??
        const {},
    hosts: _list(map['hosts']).map(DshHost.fromMap).toList(),
    addingHost: _bool(map['addingHost']),
    webUiUrl: _optStr(_asMap(map['webUi'])['url']) ?? '',
    answererState: map['answererState'] == 'available' ? 'available' : 'stub',
  );
}

/// Embedded tsnet node: state is stopped|starting|login|running|error.
class DshTailnet {
  const DshTailnet({
    required this.state,
    required this.loginUrl,
    required this.ip,
    required this.hostname,
    required this.error,
    required this.running,
    required this.waitingForLogin,
  });

  final String state;
  final String loginUrl;
  final String ip;
  final String hostname;
  final String error;
  final bool running;
  final bool waitingForLogin;

  factory DshTailnet.fromMap(Map<dynamic, dynamic> map) => DshTailnet(
    state: map['state'] as String? ?? 'stopped',
    loginUrl: map['loginUrl'] as String? ?? '',
    ip: map['ip'] as String? ?? '',
    hostname: map['hostname'] as String? ?? '',
    error: map['error'] as String? ?? '',
    running: map['running'] as bool? ?? false,
    waitingForLogin: map['waitingForLogin'] as bool? ?? false,
  );
}

Map<dynamic, dynamic> _asMap(Object? value) =>
    value is Map ? value : const <String, dynamic>{};

String _str(Object? value) => value is String ? value : '';

String? _optStr(Object? value) => value is String ? value : null;

bool _bool(Object? value) => value is bool && value;

int _int(Object? value) {
  if (value is int) return value;
  if (value is num) return value.toInt();
  return 0;
}

int? _optInt(Object? value) => value is num ? value.toInt() : null;

List<Map<String, dynamic>> _maps(Object? value) =>
    _list(value).map((item) => Map<String, dynamic>.from(item)).toList();

List<Map<dynamic, dynamic>> _list(Object? value) =>
    (value as List?)?.whereType<Map>().toList() ?? const [];

Map<String, String> _stringMap(Object? raw) {
  if (raw is! Map) return const {};
  final out = <String, String>{};
  for (final entry in raw.entries) {
    final key = entry.key;
    final value = entry.value;
    if (key is String && value is String) out[key] = value;
  }
  return out;
}

Map<String, Map<String, String>> _nestedStringMap(Object? raw) {
  if (raw is! Map) return const {};
  final out = <String, Map<String, String>>{};
  for (final entry in raw.entries) {
    final key = entry.key;
    final value = entry.value;
    if (key is String && value is Map) {
      out[key] = _stringMap(value);
    }
  }
  return out;
}
