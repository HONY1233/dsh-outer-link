import 'dart:async';
import 'dart:convert';

import 'package:material_ui/material_ui.dart';
import 'package:flutter/services.dart';

import 'bridge.dart';
import 'drawers.dart';
import 'glass.dart';
import 'models.dart';
import 'theme.dart';
import 'widgets.dart';

/// Desktop session-panel sections that have host-side data: deliverables,
/// subagents, shared tasks, background jobs and any other plugin data.
///
/// The desktop renders these through browser React slots; the host exposes the
/// data behind the official ones, so this panel re-renders the same rows.
class PluginContentPanel extends StatefulWidget {
  const PluginContentPanel({
    super.key,
    required this.bridge,
    required this.conversation,
    required this.expandedJobId,
    required this.onToggleJob,
    required this.onOpenSubagent,
    this.state,
  });

  final DshBridge bridge;
  final DshConversation conversation;

  /// Current app state when hosted in the interactive drawer; null keeps the
  /// panel read-only (plugin float and tests).
  final DshAppState? state;

  /// Job whose output is open; the drawer polls it at 1s while set.
  final String? expandedJobId;
  final ValueChanged<String?> onToggleJob;
  final ValueChanged<DshSubagent> onOpenSubagent;

  @override
  State<PluginContentPanel> createState() => _PluginContentPanelState();
}

class _PluginContentPanelState extends State<PluginContentPanel> {
  /// Sections the reader unfolded past the five-row cap.
  final Set<String> _showAll = {};

  /// Armed stop buttons; a second tap within the window really stops.
  final Map<String, Timer> _armed = {};

  @override
  void dispose() {
    for (final timer in _armed.values) {
      timer.cancel();
    }
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final conversation = widget.conversation;
    final content = conversation.pluginContent;
    final error = conversation.pluginContentError;

    if (content == null) {
      if (error != null) {
        return _SectionProblem(message: error, onRetry: () => _reload());
      }
      if (conversation.pluginContentLoading) {
        return const Padding(
          padding: EdgeInsets.fromLTRB(12, 14, 12, 2),
          child: Row(
            children: [
              SizedBox(
                width: 12,
                height: 12,
                child: CircularProgressIndicator(strokeWidth: 1.6),
              ),
              SizedBox(width: 8),
              Text(
                '读取插件内容…',
                style: TextStyle(color: DshColors.textMuted, fontSize: 11),
              ),
            ],
          ),
        );
      }
      return const SizedBox.shrink();
    }

    final children = <Widget>[];
    if (content.truncated) {
      children.add(
        const Padding(
          padding: EdgeInsets.fromLTRB(12, 8, 12, 0),
          child: Text(
            '仅显示最近的记录',
            style: TextStyle(color: DshColors.textMuted, fontSize: 10),
          ),
        ),
      );
    }

    _addGoal(children, content.goal);
    _addPlan(children, content.plan);
    _addDeliverables(children, content.deliverables);
    _addSubagents(children, content.subagents);
    _addTasks(children, content.tasks);
    _addJobs(children, content.jobs);
    _addWorkflows(children, content.workflows);
    _addSkills(children, content.skills);
    _addOthers(children, content);

    if (children.isEmpty) {
      if (error != null) {
        return _SectionProblem(message: error, onRetry: () => _reload());
      }
      return const SizedBox.shrink();
    }
    if (error != null) {
      children.add(_SectionProblem(message: error, onRetry: () => _reload()));
    }
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: children);
  }

  void _reload() => widget.bridge.loadPluginContent(force: true);

  bool _folded(String key, int count) => count > 5 && !_showAll.contains(key);

  Widget _foldButton(String key, int count) => Align(
    alignment: Alignment.centerLeft,
    child: TextButton(
      onPressed: () => setState(() {
        if (_showAll.contains(key)) {
          _showAll.remove(key);
        } else {
          _showAll.add(key);
        }
      }),
      style: TextButton.styleFrom(
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 4),
        minimumSize: const Size(0, 32),
        tapTargetSize: MaterialTapTargetSize.shrinkWrap,
      ),
      child: Text(
        _showAll.contains(key) ? '收起' : '展开其余 ${count - 5} 项',
        style: const TextStyle(fontSize: 11),
      ),
    ),
  );

  Widget _sectionHeader(String title, int count, DshPluginSection<Object?> section) =>
      DshDrawerSectionLabel(
        count > 0 ? '$title · $count' : title,
        trailing: section.error == null
            ? null
            : IconButton(
                onPressed: _reload,
                tooltip: '重试',
                visualDensity: VisualDensity.compact,
                icon: const Icon(
                  Icons.refresh,
                  size: 15,
                  color: DshColors.warning,
                ),
              ),
      );

  Widget _sectionError(DshPluginSection<Object?> section) => Padding(
    padding: const EdgeInsets.fromLTRB(12, 2, 12, 4),
    child: Text(
      section.error!,
      style: const TextStyle(color: DshColors.warning, fontSize: 11),
    ),
  );

  void _addGoal(List<Widget> children, DshPluginGoal? goal) {
    if (goal == null) return;
    final state = widget.state;
    final busy = state?.goalActionKey != null;
    final admin = state?.isAdmin == true && !widget.conversation.readOnlySubagent;
    children.add(
      DshDrawerSectionLabel(
        '目标',
        trailing: Text(
          _goalPhaseLabel(goal.phase),
          style: const TextStyle(color: DshColors.primary, fontSize: 10),
        ),
      ),
    );
    if (state?.goalNotice != null || state?.goalActionError != null) {
      final failed = state?.goalActionError != null;
      children.add(
        Padding(
          padding: const EdgeInsets.fromLTRB(12, 2, 4, 4),
          child: Row(
            children: [
              Expanded(
                child: Text(
                  _oneLine((failed ? state!.goalActionError : state!.goalNotice)!),
                  style: TextStyle(
                    color: failed ? DshColors.warning : DshColors.textMuted,
                    fontSize: 11,
                  ),
                ),
              ),
              IconButton(
                onPressed: () => widget.bridge.clearGoalNotice(),
                tooltip: '关闭',
                visualDensity: VisualDensity.compact,
                icon: const Icon(Icons.close, size: 14),
              ),
            ],
          ),
        ),
      );
    }
    children.add(
      Padding(
        padding: const EdgeInsets.fromLTRB(12, 2, 12, 6),
        child: DshGlass(
          level: DshGlassLevel.g2,
          radius: 12,
          padding: const EdgeInsets.all(10),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              SelectableText(
                goal.objective.isEmpty ? '（无目标说明）' : goal.objective,
                style: const TextStyle(fontSize: 12, height: 1.4),
              ),
              const SizedBox(height: 4),
              Text(
                [
                  '第 ${goal.roundsStarted}/${goal.maxGoalRounds} 轮',
                  if (goal.blockedMessage.isNotEmpty)
                    '受阻：${goal.blockedMessage}'
                  else if (goal.blockedCode.isNotEmpty)
                    '受阻：${goal.blockedCode}',
                ].join(' · '),
                style: const TextStyle(color: DshColors.textMuted, fontSize: 10),
              ),
              if (admin) ...[
                const SizedBox(height: 6),
                Wrap(
                  spacing: 6,
                  runSpacing: 4,
                  children: [
                    if (goal.phase == 'active')
                      _goalActionButton('暂停', 'pause', goal, busy),
                    if (goal.phase != 'active')
                      _goalActionButton('恢复', 'resume', goal, busy),
                    if (goal.phase != 'complete')
                      _goalActionButton('完成', 'complete', goal, busy),
                    _goalActionButton('编辑', 'edit', goal, busy),
                    _goalActionButton('清除', 'clear', goal, busy),
                  ],
                ),
              ],
            ],
          ),
        ),
      ),
    );
  }

  Widget _goalActionButton(
    String label,
    String action,
    DshPluginGoal goal,
    bool busy,
  ) => TextButton(
    onPressed: busy
        ? null
        : () {
            if (action == 'edit') {
              _editGoal(goal);
            } else {
              widget.bridge.goalAction(
                sessionId: widget.conversation.sessionId,
                action: action,
                refId: goal.id,
                refRevision: goal.revision,
              );
            }
          },
    style: TextButton.styleFrom(
      minimumSize: const Size(0, 28),
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 2),
      tapTargetSize: MaterialTapTargetSize.shrinkWrap,
    ),
    child: Text(label, style: const TextStyle(fontSize: 11)),
  );

  Future<void> _editGoal(DshPluginGoal goal) async {
    final objective = TextEditingController(text: goal.objective);
    final rounds = TextEditingController(
      text: goal.maxGoalRounds > 0 ? '${goal.maxGoalRounds}' : '',
    );
    final result = await showDshDialog<Map<String, dynamic>>(
      context: context,
      builder: (dialogContext) => Padding(
        padding: const EdgeInsets.fromLTRB(16, 14, 16, 8),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            const Text(
              '编辑目标',
              style: TextStyle(fontSize: 15, fontWeight: FontWeight.w600),
            ),
            const SizedBox(height: 10),
            TextField(
              controller: objective,
              minLines: 2,
              maxLines: 4,
              decoration: const InputDecoration(labelText: '目标说明'),
            ),
            const SizedBox(height: 8),
            TextField(
              controller: rounds,
              keyboardType: TextInputType.number,
              decoration: const InputDecoration(labelText: '轮次上限（可选）'),
            ),
            Row(
              mainAxisAlignment: MainAxisAlignment.end,
              children: [
                TextButton(
                  onPressed: () => Navigator.of(dialogContext).pop(),
                  child: const Text('取消'),
                ),
                TextButton(
                  onPressed: () {
                    final text = objective.text.trim();
                    final parsedRounds = int.tryParse(rounds.text.trim());
                    if (text.isEmpty && parsedRounds == null) return;
                    Navigator.of(dialogContext).pop({
                      if (text.isNotEmpty) 'objective': text,
                      if (parsedRounds != null && parsedRounds > 0)
                        'maxGoalRounds': parsedRounds,
                    });
                  },
                  child: const Text('保存'),
                ),
              ],
            ),
          ],
        ),
      ),
    );
    objective.dispose();
    rounds.dispose();
    if (result == null) return;
    widget.bridge.goalAction(
      sessionId: widget.conversation.sessionId,
      action: 'edit',
      refId: goal.id,
      refRevision: goal.revision,
      objective: result['objective'] as String?,
      maxGoalRounds: result['maxGoalRounds'] as int?,
    );
  }

  void _addWorkflows(
    List<Widget> children,
    DshPluginSection<DshPluginWorkflow> section,
  ) {
    if (section.isEmpty) return;
    children.add(_sectionHeader('工作流', section.count, section));
    if (section.error != null) {
      children.add(_sectionError(section));
      return;
    }
    final count = section.items.length;
    final items = _folded('workflows', count)
        ? section.items.take(5)
        : section.items;
    for (final item in items) {
      final title = item.name.isNotEmpty ? item.name : item.id;
      final detail = [
        _workflowStatusLabel(item.status),
        '${item.phases.length} 阶段',
        '${item.memberCount} 成员',
      ].join(' · ');
      children.add(
        DshDrawerItem(
          icon: Icons.account_tree_outlined,
          label: _oneLine(title),
          subtitle: _oneLine(detail),
          trailing: _statusDot(
            item.status == 'running'
                ? 'running'
                : item.status == 'completed'
                ? 'completed'
                : item.status == 'failed'
                ? 'failed'
                : 'idle',
          ),
          onTap: () => _showWorkflow(item),
        ),
      );
    }
    if (count > 5) children.add(_foldButton('workflows', count));
  }

  Future<void> _showWorkflow(DshPluginWorkflow workflow) {
    return showDshDialog<void>(
      context: context,
      builder: (dialogContext) => Padding(
        padding: const EdgeInsets.fromLTRB(16, 14, 16, 8),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Text(
              _oneLine(workflow.name.isNotEmpty ? workflow.name : workflow.id),
              maxLines: 2,
              overflow: TextOverflow.ellipsis,
              style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w600),
            ),
            const SizedBox(height: 4),
            Text(
              _workflowStatusLabel(workflow.status),
              style: const TextStyle(color: DshColors.textMuted, fontSize: 11),
            ),
            const SizedBox(height: 8),
            Flexible(
              child: SingleChildScrollView(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    for (final phase in workflow.phases) ...[
                      Padding(
                        padding: const EdgeInsets.only(top: 6, bottom: 2),
                        child: Text(
                          phase.phase == null
                              ? '未分阶段'
                              : phase.phase!.isEmpty
                              ? '（空阶段）'
                              : phase.phase!,
                          style: const TextStyle(
                            color: DshColors.textMuted,
                            fontSize: 11,
                            fontWeight: FontWeight.w600,
                          ),
                        ),
                      ),
                      for (final member in phase.members)
                        Padding(
                          padding: const EdgeInsets.symmetric(vertical: 3),
                          child: Row(
                            children: [
                              Icon(
                                member.running
                                    ? Icons.motion_photos_on_outlined
                                    : Icons.check_circle_outline,
                                size: 14,
                                color: member.running
                                    ? DshColors.success
                                    : DshColors.textMuted,
                              ),
                              const SizedBox(width: 6),
                              Expanded(
                                child: Text(
                                  member.label.isNotEmpty
                                      ? member.label
                                      : '#${member.seq}',
                                  style: const TextStyle(fontSize: 12),
                                ),
                              ),
                              Text(
                                _workflowStatusLabel(member.status),
                                style: const TextStyle(
                                  color: DshColors.textMuted,
                                  fontSize: 10,
                                ),
                              ),
                            ],
                          ),
                        ),
                    ],
                  ],
                ),
              ),
            ),
            Align(
              alignment: Alignment.centerRight,
              child: TextButton(
                onPressed: () => Navigator.of(dialogContext).pop(),
                child: const Text('关闭'),
              ),
            ),
          ],
        ),
      ),
    );
  }

  void _addSkills(
    List<Widget> children,
    DshPluginSection<DshSkill> section,
  ) {
    if (section.isEmpty) return;
    children.add(_sectionHeader('技能', section.count, section));
    if (section.error != null) {
      children.add(_sectionError(section));
      return;
    }
    final count = section.items.length;
    final items = _folded('skills', count)
        ? section.items.take(5)
        : section.items;
    for (final skill in items) {
      children.add(
        DshDrawerItem(
          icon: Icons.auto_awesome_outlined,
          label: _oneLine('/${skill.name}'),
          subtitle: _oneLine(
            [
              if (skill.description.isNotEmpty) skill.description,
              if (!skill.modelInvocable) '仅用户',
            ].join(' · '),
          ),
        ),
      );
    }
    if (count > 5) children.add(_foldButton('skills', count));
  }

  void _addPlan(List<Widget> children, DshPluginPlan plan) {
    if (plan.isEmpty) return;
    children.add(
      DshDrawerSectionLabel(
        plan.count > 0 ? '计划与待办 · ${plan.count}' : '计划与待办',
        trailing: plan.active
            ? const Text(
                '计划模式',
                style: TextStyle(color: DshColors.primary, fontSize: 10),
              )
            : null,
      ),
    );
    if (plan.error != null) {
      children.add(
        Padding(
          padding: const EdgeInsets.fromLTRB(12, 2, 12, 4),
          child: Text(
            plan.error!,
            style: const TextStyle(color: DshColors.warning, fontSize: 11),
          ),
        ),
      );
      return;
    }
    final count = plan.items.length;
    final items = _folded('plan', count) ? plan.items.take(5) : plan.items;
    for (final item in items) {
      final (icon, label) = switch (item.status) {
        'completed' => (Icons.check_circle_outline, '已完成'),
        'in_progress' => (Icons.autorenew, '进行中'),
        _ => (Icons.radio_button_unchecked, '待办'),
      };
      children.add(
        DshDrawerItem(
          icon: icon,
          label: item.subject,
          subtitle: label,
          enabled: !item.done,
        ),
      );
    }
    if (count > 5) children.add(_foldButton('plan', count));
  }

  void _addDeliverables(List<Widget> children, DshPluginSection<DshDeliverable> section) {
    if (section.isEmpty) return;
    children.add(_sectionHeader('交付物', section.count, section));
    if (section.error != null) {
      children.add(_sectionError(section));
      return;
    }
    final count = section.items.length;
    final items = _folded('deliverables', count)
        ? section.items.take(5)
        : section.items;
    for (final item in items) {
      children.add(
        DshDrawerItem(
          icon: _fileIcon(item.path),
          label: item.name,
          subtitle: (item.description?.isNotEmpty ?? false)
              ? item.description!
              : item.path,
          onTap: () => showDeliverablePreview(
            context: context,
            bridge: widget.bridge,
            conversation: widget.conversation,
            item: item,
          ),
        ),
      );
    }
    if (count > 5) children.add(_foldButton('deliverables', count));
  }

  void _addSubagents(List<Widget> children, DshPluginSection<DshSubagent> section) {
    if (section.isEmpty) return;
    children.add(_sectionHeader('子智能体', section.count, section));
    if (section.error != null) {
      children.add(_sectionError(section));
      return;
    }
    final count = section.items.length;
    final items = _folded('subagents', count)
        ? section.items.take(5)
        : section.items;
    for (final item in items) {
      final detail = <String>[
        _subagentMode(item.mode),
        if (item.tokens != null) '${_tokens(item.tokens!)} tokens',
        if (item.durationMs > 0) _duration(item.durationMs),
      ].join(' · ');
      children.add(
        DshDrawerItem(
          icon: item.running ? Icons.motion_photos_on_outlined : Icons.hub_outlined,
          label: _oneLine(item.displayName),
          subtitle: _oneLine(
            (item.title?.isNotEmpty ?? false) ? '${item.title} · $detail' : detail,
          ),
          trailing: _statusDot(item.status),
          onTap: () => widget.onOpenSubagent(item),
        ),
      );
    }
    if (count > 5) children.add(_foldButton('subagents', count));
  }

  void _addTasks(List<Widget> children, DshPluginSection<DshTask> section) {
    if (section.isEmpty) return;
    children.add(_sectionHeader('共享任务', section.count, section));
    if (section.error != null) {
      children.add(_sectionError(section));
      return;
    }
    final count = section.items.length;
    final items = _folded('tasks', count)
        ? section.items.take(5)
        : section.items;
    for (final item in items) {
      children.add(_TaskTile(task: item));
    }
    if (count > 5) children.add(_foldButton('tasks', count));
  }

  void _addJobs(List<Widget> children, DshPluginSection<DshJob> section) {
    if (section.isEmpty) return;
    children.add(_sectionHeader('后台任务', section.count, section));
    if (section.error != null) {
      children.add(_sectionError(section));
      return;
    }
    final count = section.items.length;
    final items = _folded('jobs', count)
        ? section.items.take(5)
        : section.items;
    for (final item in items) {
      final expanded = widget.expandedJobId == item.id;
      children.add(
        _JobTile(
          job: item,
          expanded: expanded,
          output: widget.conversation.jobOutputs[item.id],
          armed: _armed.containsKey(item.id),
          onTap: () => widget.onToggleJob(expanded ? null : item.id),
          onStop: () => _stop(item),
        ),
      );
    }
    if (count > 5) children.add(_foldButton('jobs', count));
  }

  void _stop(DshJob job) {
    final timer = _armed.remove(job.id);
    if (timer != null) {
      timer.cancel();
      widget.bridge.stopJob(job.id);
      return;
    }
    setState(() {
      _armed[job.id] = Timer(const Duration(seconds: 3), () {
        if (!mounted) return;
        setState(() => _armed.remove(job.id));
      });
    });
  }

  void _addOthers(List<Widget> children, DshPluginContent content) {
    final section = content.others;
    if (section.isEmpty) return;
    children.add(_sectionHeader('其他插件数据', section.count, section));
    if (section.error != null) {
      children.add(_sectionError(section));
      return;
    }
    children.add(
      const Padding(
        padding: EdgeInsets.fromLTRB(12, 0, 12, 2),
        child: Text(
          '原始数据，仅供排查',
          style: TextStyle(color: DshColors.textMuted, fontSize: 10),
        ),
      ),
    );
    // New hosts index sources by plugin. Old hosts omit it, so keep the flat
    // legacy list when there is no index to group by.
    if (content.sources.isEmpty) {
      final count = section.items.length;
      final items = _folded('others', count)
          ? section.items.take(5)
          : section.items;
      for (final item in items) {
        children.add(_otherRow(item, includePlugin: true));
      }
      if (count > 5) children.add(_foldButton('others', count));
      return;
    }
    for (final group in _otherGroups(content)) {
      children.add(_otherGroupHeader(group.title, group.items.length));
      final key = 'others:${group.key}';
      final count = group.items.length;
      final items = _folded(key, count)
          ? group.items.take(5)
          : group.items;
      for (final item in items) {
        children.add(_otherRow(item));
      }
      if (count > 5) children.add(_foldButton(key, count));
    }
  }

  List<_OtherGroup> _otherGroups(DshPluginContent content) {
    final titles = <String, String>{};
    final sourceOrder = <String>[];
    for (final source in content.sources) {
      if (source.kind != 'plugin' || !source.id.startsWith('plugin:')) continue;
      final key = source.id.substring('plugin:'.length);
      if (key.isEmpty) continue;
      sourceOrder.add(key);
      titles[key] = source.title.isNotEmpty ? source.title : key;
    }
    final byPlugin = <String, List<DshPluginOther>>{};
    final order = <String>[];
    for (final item in content.others.items) {
      final key = item.plugin.isEmpty ? 'plugin' : item.plugin;
      if (!byPlugin.containsKey(key)) {
        order.add(key);
        byPlugin[key] = [];
      }
      byPlugin[key]!.add(item);
    }
    final keys = <String>[
      ...sourceOrder.where(byPlugin.containsKey),
      ...order.where((key) => !sourceOrder.contains(key)),
    ];
    return [
      for (final key in keys)
        _OtherGroup(
          key: key,
          title: _groupTitle(key, byPlugin[key]!, titles[key]),
          items: byPlugin[key]!,
        ),
    ];
  }

  String _groupTitle(
    String key,
    List<DshPluginOther> items,
    String? sourceTitle,
  ) {
    for (final item in items) {
      final title = item.pluginTitle;
      if (title != null && title.isNotEmpty) return title;
    }
    if (sourceTitle != null && sourceTitle.isNotEmpty) return sourceTitle;
    return key;
  }

  Widget _otherRow(DshPluginOther item, {bool includePlugin = false}) =>
      DshDrawerItem(
        icon: Icons.extension_outlined,
        label: _oneLine(item.title.isNotEmpty ? item.title : item.id),
        subtitle: _oneLine(
          [
            if (includePlugin) item.plugin,
            item.kind,
            item.summary,
          ].where((part) => part.isNotEmpty).join(' · '),
        ),
        onTap: () => _showOther(item),
      );

  Widget _otherGroupHeader(String title, int count) => Padding(
    padding: const EdgeInsets.fromLTRB(12, 10, 12, 2),
    child: Row(
      children: [
        const Icon(
          Icons.extension_outlined,
          size: 13,
          color: DshColors.textMuted,
        ),
        const SizedBox(width: 5),
        Expanded(
          child: Text(
            _oneLine('$title · $count'),
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            style: const TextStyle(
              color: DshColors.textMuted,
              fontSize: 11,
              fontWeight: FontWeight.w600,
              letterSpacing: 0.4,
            ),
          ),
        ),
      ],
    ),
  );

  Future<void> _showOther(DshPluginOther item) {
    final raw = item.json ?? item.summary;
    return showDshDialog<void>(
      context: context,
      builder: (dialogContext) => Padding(
        padding: const EdgeInsets.fromLTRB(16, 14, 16, 8),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Text(
              _oneLine(item.title.isNotEmpty ? item.title : item.id),
              maxLines: 2,
              overflow: TextOverflow.ellipsis,
              style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w600),
            ),
            const SizedBox(height: 8),
            Flexible(
              child: SingleChildScrollView(
                child: SelectableText(
                  _prettyJson(raw),
                  style: const TextStyle(
                    fontFamily: 'monospace',
                    fontSize: 11,
                    height: 1.45,
                  ),
                ),
              ),
            ),
            Row(
              mainAxisAlignment: MainAxisAlignment.end,
              children: [
                TextButton(
                  onPressed: () {
                    Clipboard.setData(ClipboardData(text: raw));
                    Navigator.of(dialogContext).pop();
                  },
                  child: const Text('复制'),
                ),
                TextButton(
                  onPressed: () => Navigator.of(dialogContext).pop(),
                  child: const Text('关闭'),
                ),
              ],
            ),
          ],
        ),
      ),
    );
  }

  Widget _statusDot(String status) => Container(
    width: 7,
    height: 7,
    decoration: BoxDecoration(
      color: switch (status) {
        'running' => DshColors.success,
        'completed' => DshColors.primary,
        'failed' => DshColors.danger,
        _ => DshColors.textMuted,
      },
      shape: BoxShape.circle,
    ),
  );
}

class _OtherGroup {
  const _OtherGroup({
    required this.key,
    required this.title,
    required this.items,
  });

  final String key;
  final String title;
  final List<DshPluginOther> items;
}

class _SectionProblem extends StatelessWidget {
  const _SectionProblem({required this.message, required this.onRetry});

  final String message;
  final VoidCallback onRetry;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.fromLTRB(12, 10, 12, 2),
      child: Row(
        children: [
          Expanded(
            child: Text(
              message,
              maxLines: 2,
              overflow: TextOverflow.ellipsis,
              style: const TextStyle(color: DshColors.warning, fontSize: 11),
            ),
          ),
          TextButton(
            onPressed: onRetry,
            style: TextButton.styleFrom(
              minimumSize: const Size(0, 32),
              tapTargetSize: MaterialTapTargetSize.shrinkWrap,
            ),
            child: const Text('重试', style: TextStyle(fontSize: 11)),
          ),
        ],
      ),
    );
  }
}

class _TaskTile extends StatefulWidget {
  const _TaskTile({required this.task});

  final DshTask task;

  @override
  State<_TaskTile> createState() => _TaskTileState();
}

class _TaskTileState extends State<_TaskTile> {
  bool _open = false;

  @override
  Widget build(BuildContext context) {
    final task = widget.task;
    final meta = <String>[
      _taskStatus(task.status),
      if (task.owner.isNotEmpty) task.owner,
      if (task.blockedBy.isNotEmpty) '依赖 ${task.blockedBy.length} 项',
    ].join(' · ');
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        DshDrawerItem(
          icon: task.status == 'completed'
              ? Icons.check_circle_outline
              : Icons.radio_button_unchecked,
          label: _oneLine(task.subject.isNotEmpty ? task.subject : task.id),
          subtitle: meta,
          trailing: Icon(
            _open ? Icons.expand_less : Icons.expand_more,
            size: 16,
            color: DshColors.textMuted,
          ),
          onTap: () => setState(() => _open = !_open),
        ),
        if (_open && task.description.isNotEmpty)
          Container(
            margin: const EdgeInsets.fromLTRB(12, 0, 12, 6),
            padding: const EdgeInsets.all(10),
            decoration: BoxDecoration(
              color: Colors.black.withValues(alpha: 0.18),
              borderRadius: BorderRadius.circular(10),
            ),
            child: SelectableText(
              task.description,
              style: const TextStyle(fontSize: 11, height: 1.45),
            ),
          ),
      ],
    );
  }
}

class _JobTile extends StatelessWidget {
  const _JobTile({
    required this.job,
    required this.expanded,
    required this.output,
    required this.armed,
    required this.onTap,
    required this.onStop,
  });

  final DshJob job;
  final bool expanded;
  final DshJobOutput? output;
  final bool armed;
  final VoidCallback onTap;
  final VoidCallback onStop;

  @override
  Widget build(BuildContext context) {
    final detail = <String>[
      _jobStatus(job.status),
      if (job.progress?.isNotEmpty ?? false) job.progress!,
      if (job.exitCode != null) '退出 ${job.exitCode}',
      if (job.output.total > 0) '${_bytes(job.output.total)} 输出',
    ].join(' · ');
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        DshDrawerItem(
          icon: job.running ? Icons.autorenew : Icons.terminal_outlined,
          label: _oneLine(job.label.isNotEmpty ? job.label : job.kind),
          subtitle: _oneLine(detail),
          trailing: job.running
              ? IconButton(
                  onPressed: onStop,
                  tooltip: armed ? '再次点击确认停止' : '停止任务',
                  visualDensity: VisualDensity.compact,
                  icon: Icon(
                    armed ? Icons.warning_amber : Icons.stop_circle_outlined,
                    size: 17,
                    color: armed ? DshColors.danger : DshColors.textMuted,
                  ),
                )
              : Icon(
                  expanded ? Icons.expand_less : Icons.expand_more,
                  size: 16,
                  color: DshColors.textMuted,
                ),
          onTap: onTap,
        ),
        if (expanded) _JobOutputBox(output: output, running: job.running),
      ],
    );
  }
}

class _JobOutputBox extends StatelessWidget {
  const _JobOutputBox({required this.output, required this.running});

  final DshJobOutput? output;
  final bool running;

  @override
  Widget build(BuildContext context) {
    final state = output;
    final text = state?.text ?? '';
    Widget body;
    if (text.isEmpty) {
      if (state?.error != null) {
        body = Text(
          state!.error!,
          style: const TextStyle(color: DshColors.warning, fontSize: 10.5),
        );
      } else if (state?.loading ?? false) {
        body = const SizedBox(
          width: 14,
          height: 14,
          child: CircularProgressIndicator(strokeWidth: 1.6),
        );
      } else {
        body = Text(
          running ? '等待输出…' : '没有输出',
          style: const TextStyle(color: DshColors.textMuted, fontSize: 10.5),
        );
      }
    } else {
      // A long-lived job keeps appending; show the tail without unbounded cost.
      final tail = text.length > 40000 ? text.substring(text.length - 40000) : text;
      body = SingleChildScrollView(
        reverse: true,
        child: SelectableText(
          tail,
          style: const TextStyle(
            fontFamily: 'monospace',
            fontSize: 10,
            height: 1.4,
          ),
        ),
      );
    }
    return Container(
      height: 150,
      margin: const EdgeInsets.fromLTRB(12, 0, 12, 6),
      padding: const EdgeInsets.all(10),
      decoration: BoxDecoration(
        color: Colors.black.withValues(alpha: 0.22),
        borderRadius: BorderRadius.circular(10),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          if (state?.lossy ?? false)
            const Padding(
              padding: EdgeInsets.only(bottom: 4),
              child: Text(
                '较早输出已丢弃',
                style: TextStyle(color: DshColors.warning, fontSize: 9.5),
              ),
            ),
          Expanded(
            child: Align(alignment: Alignment.topLeft, child: body),
          ),
        ],
      ),
    );
  }
}

/// In-app preview for one presented file; text and images render inline.
Future<void> showDeliverablePreview({
  required BuildContext context,
  required DshBridge bridge,
  required DshConversation conversation,
  required DshDeliverable item,
}) async {
  bridge.clearDeliverable();
  await showDshSheet<void>(
    context: context,
    showDragHandle: true,
    isScrollControlled: true,
    builder: (_) => _DeliverablePreviewSheet(
      bridge: bridge,
      sessionId: conversation.sessionId,
      path: item.path,
      title: item.name,
    ),
  );
  bridge.clearDeliverable();
}

class _DeliverablePreviewSheet extends StatefulWidget {
  const _DeliverablePreviewSheet({
    required this.bridge,
    required this.sessionId,
    required this.path,
    required this.title,
  });

  final DshBridge bridge;
  final String sessionId;
  final String path;
  final String title;

  @override
  State<_DeliverablePreviewSheet> createState() =>
      _DeliverablePreviewSheetState();
}

class _DeliverablePreviewSheetState extends State<_DeliverablePreviewSheet> {
  StreamSubscription<Map<String, dynamic>>? _sub;
  DshConversation? _conversation;

  @override
  void initState() {
    super.initState();
    // Subscribe before asking: the host may answer within one frame and a
    // broadcast event with no listener would be lost.
    _sub = widget.bridge.states.listen((raw) {
      if (!mounted) return;
      final next = DshAppState.fromMap(raw).conversation;
      if (next == null || next.sessionId != widget.sessionId) return;
      setState(() => _conversation = next);
    }, onError: (_) {});
    widget.bridge.loadDeliverable(widget.path);
    // Reconcile once in case the reply landed between subscribing and asking.
    widget.bridge.snapshot().then((state) {
      if (!mounted) return;
      final next = state.conversation;
      if (next == null || next.sessionId != widget.sessionId) return;
      if (next.deliverablePreview == null && !next.deliverableLoading) return;
      setState(() => _conversation = next);
    }).catchError((_) {});
  }

  @override
  void dispose() {
    _sub?.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final file = _conversation?.deliverablePreview;
    final error = _conversation?.deliverableError;
    final loading = _conversation?.deliverableLoading ?? true;
    final maxHeight = MediaQuery.sizeOf(context).height * 0.8;

    Widget body;
    if (error != null) {
      body = Text(
        error,
        style: const TextStyle(color: DshColors.warning, fontSize: 12),
      );
    } else if (loading || file == null) {
      body = const Center(
        child: Padding(
          padding: EdgeInsets.all(24),
          child: CircularProgressIndicator(strokeWidth: 2),
        ),
      );
    } else if (file.tooLarge) {
      body = Text(
        '文件较大（${_bytes(file.bytes)}），请到电脑端打开',
        style: const TextStyle(color: DshColors.textMuted, fontSize: 12),
      );
    } else if (file.kind == 'image' && file.base64 != null) {
      body = Image.memory(
        base64Decode(file.base64!),
        fit: BoxFit.contain,
        errorBuilder: (_, _, _) => const Text(
          '图片无法预览',
          style: TextStyle(color: DshColors.warning, fontSize: 12),
        ),
      );
    } else if (file.kind == 'text' && file.text != null) {
      body = SingleChildScrollView(
        child: SelectableText(
          file.text!,
          style: const TextStyle(
            fontFamily: 'monospace',
            fontSize: 11,
            height: 1.45,
          ),
        ),
      );
    } else {
      body = Text(
        '${file.mediaType} · ${_bytes(file.bytes)}\n该格式暂不支持内嵌预览。',
        style: const TextStyle(color: DshColors.textMuted, fontSize: 12),
      );
    }

    return ConstrainedBox(
      constraints: BoxConstraints(maxHeight: maxHeight),
      child: Padding(
        padding: const EdgeInsets.fromLTRB(16, 0, 16, 20),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Row(
              children: [
                Expanded(
                  child: Text(
                    widget.title,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: const TextStyle(
                      fontSize: 14,
                      fontWeight: FontWeight.w600,
                    ),
                  ),
                ),
                if (file != null)
                  Text(
                    '${file.mediaType} · ${_bytes(file.bytes)}',
                    style: const TextStyle(
                      color: DshColors.textMuted,
                      fontSize: 10,
                    ),
                  ),
              ],
            ),
            const SizedBox(height: 10),
            Flexible(child: body),
            const SizedBox(height: 12),
            Align(
              alignment: Alignment.centerRight,
              child: TextButton.icon(
                onPressed: () async {
                  try {
                    await widget.bridge.openDeliverable(widget.path);
                  } catch (error) {
                    if (context.mounted) showBridgeError(context, error);
                  }
                },
                icon: const Icon(Icons.open_in_new, size: 16),
                label: const Text('用其他应用打开'),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

IconData _fileIcon(String path) {
  final name = path.toLowerCase();
  if (name.endsWith('.png') ||
      name.endsWith('.jpg') ||
      name.endsWith('.jpeg') ||
      name.endsWith('.gif') ||
      name.endsWith('.webp')) {
    return Icons.image_outlined;
  }
  if (name.endsWith('.md') || name.endsWith('.txt')) {
    return Icons.description_outlined;
  }
  if (name.endsWith('.pdf')) return Icons.picture_as_pdf_outlined;
  if (name.endsWith('.csv') || name.endsWith('.xlsx')) {
    return Icons.table_chart_outlined;
  }
  if (name.endsWith('.json')) return Icons.data_object;
  return Icons.insert_drive_file_outlined;
}

String _subagentMode(String mode) => switch (mode) {
  'continuable' => '可续',
  'external' => '外部',
  _ => '一次性',
};

String _taskStatus(String status) => switch (status) {
  'completed' => '已完成',
  'in_progress' => '进行中',
  'blocked' => '阻塞',
  _ => '待处理',
};

String _jobStatus(String status) => switch (status) {
  'running' => '运行中',
  'stopping' => '停止中',
  'completed' => '已完成',
  'failed' => '失败',
  'killed' => '已停止',
  _ => status,
};

String _goalPhaseLabel(String phase) => switch (phase) {
  'active' => '进行中',
  'paused' => '已暂停',
  'blocked' => '受阻',
  'complete' => '已完成',
  _ => phase,
};

String _workflowStatusLabel(String status) => switch (status) {
  'running' => '运行中',
  'completed' => '已完成',
  'failed' => '失败',
  'cancelled' => '已取消',
  'interrupted' => '已中断',
  _ => status,
};

String _duration(int ms) {
  final seconds = ms ~/ 1000;
  if (seconds < 60) return '${seconds}s';
  final minutes = seconds ~/ 60;
  if (minutes < 60) return '${minutes}m${seconds % 60}s';
  return '${minutes ~/ 60}h${minutes % 60}m';
}

String _tokens(int value) {
  if (value < 1000) return '$value';
  if (value < 1000000) return '${(value / 1000).toStringAsFixed(1)}k';
  return '${(value / 1000000).toStringAsFixed(2)}m';
}

String _bytes(int value) {
  if (value < 1024) return '${value}B';
  if (value < 1024 * 1024) return '${(value / 1024).toStringAsFixed(1)}KB';
  return '${(value / (1024 * 1024)).toStringAsFixed(1)}MB';
}

String _oneLine(String text) {
  final flat = text.replaceAll(RegExp(r'\s+'), ' ').trim();
  return flat.length > 120 ? '${flat.substring(0, 120)}…' : flat;
}

String _prettyJson(String raw) {
  try {
    final value = jsonDecode(raw);
    return const JsonEncoder.withIndent('  ').convert(value);
  } catch (_) {
    return raw;
  }
}
