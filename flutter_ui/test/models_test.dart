import 'package:dsh_flutter_ui/models.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('app state parses credentials without secrets', () {
    final state = DshAppState.fromMap({
      'revision': 7,
      'credentials': {
        'baseUrl': 'http://127.0.0.1:3090',
        'instanceId': 'host_1',
        'instanceName': 'WSL',
        'deviceId': 'dev_1',
        'clockOffsetMs': 12,
      },
      'sessions': [
        {'sessionId': 's1', 'title': 'hello', 'running': true, 'lastSeq': 4},
      ],
      'myScope': 'admin',
      'conversation': {
        'sessionId': 's1',
        'title': 'hello',
        'items': [
          {'kind': 'message', 'role': 'assistant', 'text': 'hi', 'seq': 1},
        ],
        'outgoing': <Object>[],
        'pending': <Object>[],
      },
    });

    expect(state.revision, 7);
    expect(state.isAdmin, isTrue);
    expect(state.credentials?.hostLabel, 'WSL');
    expect(state.sessions.single.displayTitle, 'hello');
    expect(state.conversation?.items.single['text'], 'hi');
  });

  test('plugin protection and content sources parse incrementally', () {
    final plugin = DshPlugin.fromMap({
      'id': 'entry-gw',
      'title': 'DeepSeek Harness 移动网关',
      'enabled': true,
      'phase': 'active',
      'readOnly': true,
      'protected': true,
    });
    expect(plugin.locked, isTrue);
    expect(DshPlugin.fromMap({'id': 'plain', 'title': 'Plain'}).locked, isFalse);

    final content = DshPluginContent.fromMap({
      'sessionId': 's1',
      'sources': [
        {'id': 'builtin:plan', 'title': '计划与待办', 'kind': 'builtin'},
        {
          'id': 'plugin:demo',
          'title': '演示插件',
          'kind': 'plugin',
          'count': 2,
        },
      ],
      'sections': {
        'others': {
          'count': 1,
          'items': [
            {
              'id': 'r1',
              'plugin': 'demo',
              'pluginTitle': '演示插件',
              'kind': 'record',
              'title': 'state',
            },
          ],
        },
      },
    });
    expect(content.sources.length, 2);
    expect(content.sources.last.title, '演示插件');
    expect(content.sources.last.count, 2);
    expect(content.others.items.single.pluginTitle, '演示插件');
  });

  test('empty conversation defaults are safe', () {
    final conversation = DshConversation.fromMap({'sessionId': 's1'});
    expect(conversation.items, isEmpty);
    expect(conversation.loading, isFalse);
    expect(conversation.displayTitle, '未命名会话');
  });

  test('stats, tokens and context pressure parse from the conversation', () {
    final conversation = DshConversation.fromMap({
      'sessionId': 's1',
      'stats': {
        'sessionId': 's1',
        'stats': {
          'turns': 2,
          'steps': 5,
          'llmMs': 1200,
          'toolMs': 300,
          'ttftMs': 400,
          'ttftSteps': 2,
          'decodeMs': 800,
          'decodeTokens': 90,
        },
        'tokens': {
          'uncachedInputTokens': 10,
          'outputTokens': 20,
          'cacheReadTokens': 3,
          'cacheWriteTokens': 4,
          'totalTokens': 37,
        },
        'pressure': {
          'pressureTokens': 1000,
          'projectedTokens': 1500,
          'contextWindow': 128000,
        },
      },
      'terminal': {
        'terminalId': 't1',
        'shell': 'bash',
        'cwd': '/work',
        'open': true,
        'running': true,
      },
    });

    expect(conversation.stats?.stats?.turns, 2);
    expect(conversation.stats?.tokens?.totalTokens, 37);
    expect(conversation.stats?.pressure?.contextWindow, 128000);
    expect(conversation.terminal.terminalId, 't1');
    expect(conversation.terminal.running, isTrue);
  });

  test('context pressure keeps absent projections null', () {
    final pressure = DshContextPressure.fromMap({'contextWindow': 64000});
    expect(pressure.pressureTokens, isNull);
    expect(pressure.projectedTokens, isNull);
    expect(pressure.contextWindow, 64000);
  });

  test('git state parses summary, counts and log', () {
    final state = DshAppState.fromMap({
      'revision': 1,
      'git': {
        'workspaceId': 'w1',
        'summary': {
          'isRepo': true,
          'branch': 'main',
          'upstream': 'origin/main',
          'ahead': 1,
          'behind': 2,
          'counts': {
            'staged': 1,
            'unstaged': 2,
            'untracked': 3,
            'conflicted': 1,
            'total': 7,
          },
        },
        'log': {
          'isRepo': true,
          'items': [
            {
              'hash': 'abc123',
              'shortHash': 'abc123',
              'author': 'dev',
              'time': 10,
              'subject': 'first',
            },
          ],
        },
      },
    });

    expect(state.git.workspaceId, 'w1');
    expect(state.git.summary?.displayBranch, 'main');
    expect(state.git.summary?.counts.total, 7);
    expect(state.git.summary?.counts.clean, isFalse);
    expect(state.git.log?.items.single.subject, 'first');
  });

  test('git defaults are safe when the host is not a repository', () {
    final state = DshGitState.fromMap({});
    expect(state.workspaceId, isNull);
    expect(state.summary, isNull);
    expect(state.log, isNull);
    expect(state.diff, isNull);
  });

  test('one-shot and external children are read-only', () {
    DshConversation child({String? mode}) => DshConversation.fromMap({
      'sessionId': 'c1',
      'parentSessionId': 'p1',
      'subagentMode': mode,
    });

    expect(child(mode: 'one-shot').isSubagent, isTrue);
    expect(child(mode: 'one-shot').readOnlySubagent, isTrue);
    expect(child(mode: 'external').readOnlySubagent, isTrue);
    expect(child(mode: 'continuable').readOnlySubagent, isFalse);
    expect(child().readOnlySubagent, isFalse);
  });

  test('surfaceStates and privilegedStates parse read-only closed maps', () {
    final state = DshAppState.fromMap({
      'revision': 2,
      'surfaceStates': {
        'commands': 'available',
        'askUser': 'locked',
        'unknownKey': 'available',
      },
      'privilegedStates': {
        'readonly': {'llm.listProviders': 'available', 'settings.read': 'locked'},
        'protected': {'settings.*': 'absent'},
      },
      'linesRevision': 4,
      'surfaceStatesBad': 1,
    });
    expect(state.surfaceStates['commands'], 'available');
    expect(state.surfaceStates['askUser'], 'locked');
    expect(state.privilegedStates['readonly']?['llm.listProviders'], 'available');
    expect(state.privilegedStates['protected']?['settings.*'], 'absent');
    expect(state.linesRevision, 4);

    final malformed = DshAppState.fromMap({
      'revision': 2,
      'surfaceStates': {'commands': 3},
      'privilegedStates': {'readonly': ['not-a-map']},
    });
    expect(malformed.surfaceStates, isEmpty);
    expect(malformed.privilegedStates, isEmpty);
  });

  _connectionSummaryTests();
}


void _connectionSummaryTests() {
  test('missing phase degrades conservatively to offline', () {
    final summary = DshConnectionSummary.fromMap({
      'mode': 'p2p',
      'label': 'P2P 直连',
      'signal': 4,
      'latencyMs': 22,
      'connected': true,
    });
    expect(summary.phase, 'offline');
    expect(summary.connected, isFalse);
    expect(summary.mode, 'offline');
    expect(summary.label, '未连接');
    expect(summary.signal, 0);
    expect(summary.latencyMs, isNull);
    expect(summary.reason, 'state-incomplete');
    expect(summary.activeEdition, 'unknown');
    expect(summary.instanceId, '');
  });

  test('connection summary clamps values and validates enums', () {
    final summary = DshConnectionSummary.fromMap({
      'mode': 'p2p',
      'label': 'P2P 直连',
      'signal': 99,
      'latencyMs': -5,
      'connected': true,
      'phase': 'connected',
      'peerState': 'bogus',
      'cursorState': 'stale',
      'linkState': 'degraded',
      'streamState': 'reopening',
      'pendingApprovals': -3,
      'rehandshakeCount': -1,
      'retryTierMs': 1234,
      'generation': 'abc123',
      'contract': 42,
      'activeEdition': 'local',
      'instanceId': ' inst_1 ',
    });
    expect(summary.connected, isTrue);
    expect(summary.signal, 4);
    expect(summary.latencyMs, isNull);
    expect(summary.peerState, 'none');
    expect(summary.cursorState, 'stale');
    expect(summary.linkState, 'degraded');
    expect(summary.streamState, 'reopening');
    expect(summary.pendingApprovals, 0);
    expect(summary.rehandshakeCount, 0);
    expect(summary.retryTierMs, isNull);
    expect(summary.generation, 'abc123');
    expect(summary.contract, '');
    expect(summary.activeEdition, 'local');
    expect(summary.instanceId, 'inst_1');
  });

  test('non-connected phase forces zero signal and offline mode', () {
    final summary = DshConnectionSummary.fromMap({
      'mode': 'p2p',
      'label': 'P2P 直连',
      'signal': 4,
      'latencyMs': 22,
      'connected': true,
      'phase': 'recovering',
      'peerState': 'valid',
      'retryTierMs': 4000,
    });
    expect(summary.connected, isFalse);
    expect(summary.phase, 'recovering');
    expect(summary.mode, 'offline');
    expect(summary.signal, 0);
    expect(summary.latencyMs, isNull);
    expect(summary.retryTierMs, 4000);
  });

  test('transport parses external channel metadata and locked state', () {
    final row = DshTransport.fromMap({
      'url': 'https://mesh.example:8443',
      'current': false,
      'reachable': false,
      'name': '节点小宝组网',
      'transport': 'http',
      'source': 'host',
      'readOnly': true,
      'channel': 'iepose-map',
      'rotates': true,
      'locked': true,
      'reason': 'quota-exhausted',
      'p2p': true,
    });
    expect(row.channel, 'iepose-map');
    expect(row.channelLabel, '节点小宝穿透');
    expect(row.rotates, isTrue);
    expect(row.locked, isTrue);
    expect(row.reason, 'quota-exhausted');
    expect(row.p2p, isTrue);
    expect(row.readOnly, isTrue);
  });

  test('connection line parses conservatively', () {
    final line = DshConnectionLine.fromMap({
      'sentence': 'P2P 直连 · 32ms',
      'word': '可操作',
      'action': '探测线路',
      'signal': 9,
      'stale': false,
    });
    expect(line.sentence, 'P2P 直连 · 32ms');
    expect(line.word, '可操作');
    expect(line.action, '探测线路');
    expect(line.signal, 4);
    expect(line.stale, isFalse);

    final bad = DshConnectionLine.fromMap({
      'sentence': 3,
      'word': 'x',
      'action': 'hack',
      'signal': 'strong',
      'stale': 'no',
    });
    expect(bad.sentence, '未连接');
    expect(bad.word, '需你处理');
    expect(bad.action, '查看诊断');
    expect(bad.signal, 0);
    expect(bad.stale, isTrue);
  });

  test('malformed app state maps do not throw', () {
    final state = DshAppState.fromMap({
      'revision': 'bad',
      'credentials': 'not-a-map',
      'connection': 7,
      'features': 'nope',
      'p2p': [],
      'tailnet': 'x',
      'conversation': 3,
    });
    expect(state.revision, 0);
    expect(state.credentials, isNull);
    expect(state.connection.phase, 'offline');
    expect(state.features, isEmpty);
    expect(state.p2p.connected, isFalse);
    expect(state.conversation, isNull);
  });
}
