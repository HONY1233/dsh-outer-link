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
}
