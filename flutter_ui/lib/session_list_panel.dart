import 'dart:async';

import 'package:material_ui/material_ui.dart';

import 'bridge.dart';
import 'drawers.dart';
import 'glass.dart';
import 'models.dart';
import 'new_session.dart';
import 'theme.dart';
import 'vector_motion.dart';
import 'widgets.dart';
import 'workspace_filter.dart';

/// Reusable session list used by the left drawer (and later tablet layouts).
/// It owns search, workspace/archived tabs and session lifecycle actions so
/// the host screen only supplies navigation callbacks.
class SessionListPanel extends StatefulWidget {
  const SessionListPanel({
    super.key,
    required this.bridge,
    required this.state,
    required this.onOpenSession,
    this.onOpenPlugins,
    this.onOpenSettings,
    this.onOpenWorkspace,
    this.onManageHosts,
    this.shrinkWrap = false,
  });

  final DshBridge bridge;
  final DshAppState state;
  final ValueChanged<String> onOpenSession;
  final VoidCallback? onOpenPlugins;
  final VoidCallback? onOpenSettings;
  final VoidCallback? onOpenWorkspace;
  final VoidCallback? onManageHosts;

  /// When embedded in a drawer's own scroll view, grow with the content
  /// instead of taking a bounded Expanded viewport.
  final bool shrinkWrap;

  @override
  State<SessionListPanel> createState() => _SessionListPanelState();
}

class _SessionListPanelState extends State<SessionListPanel> {
  final TextEditingController _searchController = TextEditingController();
  Timer? _searchDebounce;
  bool _searching = false;
  bool _archivedTab = false;

  @override
  void initState() {
    super.initState();
    dshWorkspaceFilter.addListener(_handleFilterChange);
    WidgetsBinding.instance.addPostFrameCallback((_) {
      final state = widget.state;
      if (state.sessions.isEmpty && !state.sessionsLoading) {
        widget.bridge.refreshSessions();
      }
    });
  }

  @override
  void dispose() {
    dshWorkspaceFilter.removeListener(_handleFilterChange);
    _searchDebounce?.cancel();
    _searchController.dispose();
    super.dispose();
  }

  void _handleFilterChange() {
    if (mounted) setState(() {});
  }

  void _onQueryChanged(String value) {
    _searchDebounce?.cancel();
    final query = value.trim();
    setState(() {});
    if (query.isEmpty) {
      widget.bridge.clearSearch();
      return;
    }
    _searchDebounce = Timer(const Duration(milliseconds: 350), () {
      widget.bridge.searchSessions(query);
    });
  }

  String get _query => _searchController.text.trim().toLowerCase();

  bool _matchesQuery(DshSession session) {
    final query = _query;
    if (query.isEmpty) return true;
    return session.displayTitle.toLowerCase().contains(query) ||
        (session.cwd ?? '').toLowerCase().contains(query);
  }

  List<DshSession> _applyWorkspaceFilter(
    DshAppState state,
    List<DshSession> sessions,
  ) {
    final id = dshWorkspaceFilter.value;
    if (id == null) return sessions;
    for (final workspace in state.workspaces) {
      if (workspace.workspaceId != id) continue;
      return sessions
          .where((session) => workspace.sessionIds.contains(session.sessionId))
          .toList();
    }
    return sessions;
  }

  DshWorkspace? get _selectedWorkspace {
    final id = dshWorkspaceFilter.value;
    if (id == null) return null;
    for (final workspace in widget.state.workspaces) {
      if (workspace.workspaceId == id) return workspace;
    }
    return null;
  }

  void _toggleSearch() {
    setState(() {
      _searching = !_searching;
      if (!_searching) {
        _searchDebounce?.cancel();
        _searchController.clear();
        widget.bridge.clearSearch();
      }
    });
  }

  Future<void> _rename(DshSession session) async {
    final title = await showDshDialog<String>(
      context: context,
      builder: (_) => SessionRenameDialog(initial: session.displayTitle),
    );
    final trimmed = title?.trim() ?? '';
    if (trimmed.isNotEmpty) {
      widget.bridge.renameSession(session.sessionId, trimmed);
    }
  }

  bool _surfaceAvailable(String key) {
    final surfaces = widget.state.surfaceStates;
    return surfaces.isEmpty || surfaces[key] != 'absent';
  }

  Future<void> _actions(DshSession session) async {
    final canRename = _surfaceAvailable('sessionTitle');
    final action = await showDshSheet<String>(
      context: context,
      showDragHandle: true,
      builder: (sheetContext) => SafeArea(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            if (canRename)
              _ActionRow(
                label: '重命名',
                onTap: () => Navigator.of(sheetContext).pop('rename'),
              ),
            _ActionRow(
              label: session.pinned ? '取消置顶' : '置顶',
              onTap: () => Navigator.of(sheetContext).pop('pin'),
            ),
            _ActionRow(
              label: session.archived ? '恢复会话' : '归档',
              onTap: () => Navigator.of(sheetContext).pop('archive'),
            ),
            const SizedBox(height: 8),
          ],
        ),
      ),
    );
    if (!mounted || action == null) return;
    switch (action) {
      case 'rename':
        await _rename(session);
      case 'pin':
        await _lifecycle(
          () => widget.bridge.pinSession(session.sessionId, !session.pinned),
          session.pinned ? '已取消置顶' : '已置顶',
        );
      case 'archive':
        await _lifecycle(
          () => widget.bridge.archiveSession(
            session.sessionId,
            !session.archived,
          ),
          session.archived ? '已恢复会话' : '已归档',
        );
    }
  }

  Future<void> _lifecycle(Future<void> Function() run, String done) async {
    try {
      await run();
      if (!mounted) return;
      ScaffoldMessenger.of(context)
        ..hideCurrentSnackBar()
        ..showSnackBar(SnackBar(content: Text(done)));
    } catch (error) {
      if (!mounted) return;
      showBridgeError(context, error);
    }
  }

  @override
  Widget build(BuildContext context) {
    final state = widget.state;
    final now = DateTime.now().millisecondsSinceEpoch;
    final query = _query;
    final queryActive = _searching && query.isNotEmpty;
    final activeSessions = state.sessions;
    final visibleSessions = _applyWorkspaceFilter(
      state,
      queryActive
          ? activeSessions.where(_matchesQuery).toList()
          : activeSessions,
    );
    final archived = state.archivedSessions;

    final header = <Widget>[];
    final children = <Widget>[];
    final searchAvailable = _surfaceAvailable('sessionTitle');

    // Search + tab controls stay at the top of the session panel.
    Padding(
      padding: const EdgeInsets.fromLTRB(8, 8, 8, 0),
      child: Row(
        children: [
          if (searchAvailable)
            Expanded(
              child: _SearchToggleField(
                searching: _searching,
                controller: _searchController,
                onToggle: _toggleSearch,
                onChanged: _onQueryChanged,
              ),
            )
          else
            const Spacer(),
          IconButton(
            onPressed: state.sessionsLoading
                ? null
                : () => widget.bridge.refreshSessions(),
            tooltip: '刷新会话',
            icon: const Icon(Icons.refresh, size: 20),
          ),
        ],
      ),
    ).let(header.add);

    Padding(
      padding: const EdgeInsets.fromLTRB(12, 8, 12, 4),
      child: Row(
        children: [
          Expanded(
            child: _TabButton(
              label: '工作区',
              selected: !_archivedTab,
              onTap: () => setState(() => _archivedTab = false),
            ),
          ),
          const SizedBox(width: 8),
          Expanded(
            child: _TabButton(
              label: '已归档',
              selected: _archivedTab,
              count: archived.length,
              onTap: () => setState(() => _archivedTab = true),
            ),
          ),
        ],
      ),
    ).let(header.add);

    if (!_archivedTab) {
      Padding(
        padding: const EdgeInsets.fromLTRB(12, 6, 12, 2),
        child: Row(
          children: [
            Expanded(
              child: _WorkspaceFilterButton(
                state: state,
                selected: _selectedWorkspace,
                onClear: () => dshWorkspaceFilter.value = null,
                onTap: () => _showWorkspacePicker(context, state),
              ),
            ),
          ],
        ),
      ).let(header.add);
    }

    if (state.sessionsError != null) {
      Padding(
        padding: const EdgeInsets.fromLTRB(12, 6, 12, 0),
        child: ErrorBanner(
          state.sessionsError,
          onRetry: widget.bridge.refreshSessions,
        ),
      ).let(header.add);
    }
    if (state.createSessionError != null) {
      Padding(
        padding: const EdgeInsets.fromLTRB(12, 6, 12, 0),
        child: ErrorBanner(
          state.createSessionError,
          onRetry: () => startNewSession(context, widget.bridge, widget.state),
        ),
      ).let(header.add);
    }
    if (state.renameError != null) {
      Padding(
        padding: const EdgeInsets.fromLTRB(12, 6, 12, 0),
        child: ErrorBanner(
          state.renameError,
          onRetry: widget.bridge.clearRenameError,
        ),
      ).let(header.add);
    }

    final search = state.search;
    final freshSearch =
        search.query.trim().toLowerCase() == query && query.isNotEmpty;

    if (queryActive) {
      final pinned = visibleSessions.where((s) => s.pinned).toList();
      final unpinned = visibleSessions.where((s) => !s.pinned).toList();
      final running = unpinned.where((s) => s.running).toList();
      final idle = unpinned.where((s) => !s.running).toList();
      final recent = idle
          .where((s) => s.updatedAt > 0 && now - s.updatedAt < 86400000)
          .toList();
      final earlier = idle.where((s) => !recent.contains(s)).toList();
      final showGeneric = running.isEmpty && recent.isEmpty;
      if (pinned.isNotEmpty) children.addAll(_group('置顶', pinned));
      if (running.isNotEmpty) children.addAll(_group('运行中', running));
      if (recent.isNotEmpty) children.addAll(_group('最近', recent));
      if (earlier.isNotEmpty) {
        children.addAll(_group(showGeneric ? '全部会话' : '更早', earlier));
      }
      if (freshSearch && search.loading && search.items.isEmpty) {
        children.add(
          const Padding(
            padding: EdgeInsets.fromLTRB(12, 16, 12, 0),
            child: LinearProgressIndicator(minHeight: 2),
          ),
        );
      } else if (freshSearch &&
          search.error != null &&
          visibleSessions.isEmpty) {
        children.add(
          Padding(
            padding: const EdgeInsets.fromLTRB(12, 12, 12, 0),
            child: Text(
              search.error!,
              style: const TextStyle(color: DshColors.danger, fontSize: 12),
            ),
          ),
        );
      } else if (freshSearch && search.items.isNotEmpty) {
        children.addAll(_searchResults(search.items, state.sessions));
      } else if (visibleSessions.isEmpty && !search.loading) {
        children.add(
          const Padding(
            padding: EdgeInsets.fromLTRB(12, 18, 12, 0),
            child: Text(
              '没有匹配的会话',
              style: TextStyle(color: DshColors.textMuted, fontSize: 12),
            ),
          ),
        );
      }
    } else if (_archivedTab) {
      if (archived.isEmpty) {
        children.add(
          const Padding(
            padding: EdgeInsets.fromLTRB(12, 24, 12, 0),
            child: Text(
              '没有已归档会话',
              style: TextStyle(color: DshColors.textMuted, fontSize: 12),
            ),
          ),
        );
      } else {
        children.addAll(_group('已归档', archived, archived: true));
      }
    } else if (activeSessions.isEmpty && state.sessionsLoading) {
      children.add(
        const Padding(
          padding: EdgeInsets.fromLTRB(12, 16, 12, 0),
          child: Column(
            children: [
              DshSkeletonRow(),
              SizedBox(height: 10),
              DshSkeletonRow(),
            ],
          ),
        ),
      );
    } else if (activeSessions.isEmpty) {
      children.add(
        Padding(
          padding: const EdgeInsets.fromLTRB(12, 20, 12, 0),
          child: _EmptySessions(isAdmin: state.isAdmin),
        ),
      );
    } else {
      final pinned = visibleSessions.where((s) => s.pinned).toList();
      final unpinned = visibleSessions.where((s) => !s.pinned).toList();
      final running = unpinned.where((s) => s.running).toList();
      final idle = unpinned.where((s) => !s.running).toList();
      final recent = idle
          .where((s) => s.updatedAt > 0 && now - s.updatedAt < 86400000)
          .toList();
      final earlier = idle.where((s) => !recent.contains(s)).toList();
      final showGeneric = running.isEmpty && recent.isEmpty;
      if (pinned.isNotEmpty) children.addAll(_group('置顶', pinned));
      if (running.isNotEmpty) children.addAll(_group('运行中', running));
      if (recent.isNotEmpty) children.addAll(_group('最近', recent));
      if (earlier.isNotEmpty) {
        children.addAll(_group(showGeneric ? '全部会话' : '更早', earlier));
      }
    }

    children.add(const SizedBox(height: 12));

    if (widget.shrinkWrap) {
      return Column(
        children: [
          ...header,
          ListView(
            shrinkWrap: true,
            padding: const EdgeInsets.only(bottom: 4),
            physics: const NeverScrollableScrollPhysics(),
            children: children,
          ),
        ],
      );
    }
    return Column(
      children: [
        ...header,
        Expanded(
          child: RefreshIndicator(
            onRefresh: widget.bridge.refreshSessions,
            child: ListView(
              padding: const EdgeInsets.only(bottom: 4),
              physics: const AlwaysScrollableScrollPhysics(),
              children: children,
            ),
          ),
        ),
      ],
    );
  }

  Future<void> _showWorkspacePicker(
    BuildContext context,
    DshAppState state,
  ) async {
    if (state.workspaces.isEmpty) {
      widget.bridge.refreshWorkspaces();
    }
    final choice = await showDshSheet<String>(
      context: context,
      showDragHandle: true,
      builder: (sheetContext) => StreamBuilder<Map<String, dynamic>>(
        stream: widget.bridge.states,
        builder: (context, snapshot) {
          final live = snapshot.hasData
              ? DshAppState.fromMap(snapshot.data!)
              : state;
          return SafeArea(
            top: false,
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                const Padding(
                  padding: EdgeInsets.fromLTRB(20, 4, 20, 8),
                  child: Align(
                    alignment: Alignment.centerLeft,
                    child: Text(
                      '筛选工作区',
                      style: TextStyle(
                        fontSize: 15,
                        fontWeight: FontWeight.w600,
                      ),
                    ),
                  ),
                ),
                ListTile(
                  leading: const Icon(Icons.apps, size: 20),
                  title: const Text('全部工作区'),
                  trailing: dshWorkspaceFilter.value == null
                      ? const Icon(Icons.check, size: 18)
                      : null,
                  onTap: () => Navigator.pop(sheetContext, ''),
                ),
                for (final workspace in live.workspaces)
                  ListTile(
                    leading: const Icon(Icons.folder_outlined, size: 20),
                    title: Text(
                      workspace.title.isEmpty
                          ? workspace.path
                          : workspace.title,
                    ),
                    subtitle: Text(
                      workspace.path,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                    ),
                    trailing: dshWorkspaceFilter.value == workspace.workspaceId
                        ? const Icon(Icons.check, size: 18)
                        : null,
                    onTap: () =>
                        Navigator.pop(sheetContext, workspace.workspaceId),
                  ),
                const SizedBox(height: 12),
              ],
            ),
          );
        },
      ),
    );
    if (!mounted || choice == null) return;
    dshWorkspaceFilter.value = choice.isEmpty ? null : choice;
  }

  List<Widget> _group(
    String title,
    List<DshSession> sessions, {
    bool archived = false,
  }) {
    return [
      DshDrawerSectionLabel('$title · ${sessions.length}'),
      for (final session in sessions)
        Padding(
          padding: const EdgeInsets.fromLTRB(8, 0, 8, 6),
          child: SessionTile(
            session: session,
            selected: widget.state.conversation?.sessionId == session.sessionId,
            onTap: () => widget.onOpenSession(session.sessionId),
            onActions: () => _actions(session),
          ),
        ),
    ];
  }

  List<Widget> _searchResults(
    List<DshSearchHit> hits,
    List<DshSession> sessions,
  ) {
    final byId = {for (final session in sessions) session.sessionId: session};
    return [
      DshDrawerSectionLabel('消息命中 · ${hits.length}'),
      for (final hit in hits)
        Padding(
          padding: const EdgeInsets.fromLTRB(8, 0, 8, 6),
          child: Material(
            color: Colors.transparent,
            child: InkWell(
              borderRadius: BorderRadius.circular(DshRadius.card),
              onTap: () => widget.onOpenSession(hit.sessionId),
              child: DshGlass(
                padding: const EdgeInsets.all(12),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      byId[hit.sessionId]?.displayTitle ??
                          '会话 ${hit.sessionId}',
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: const TextStyle(
                        fontSize: 13,
                        fontWeight: FontWeight.w600,
                      ),
                    ),
                    if (hit.snippet.trim().isNotEmpty) ...[
                      const SizedBox(height: 4),
                      Text(
                        hit.snippet.trim(),
                        maxLines: 3,
                        overflow: TextOverflow.ellipsis,
                        style: const TextStyle(
                          color: DshColors.textMuted,
                          fontSize: 11,
                          height: 1.4,
                        ),
                      ),
                    ],
                  ],
                ),
              ),
            ),
          ),
        ),
    ];
  }
}

extension _Let<T> on T {
  void let(void Function(T value) action) => action(this);
}

class _SearchToggleField extends StatelessWidget {
  const _SearchToggleField({
    required this.searching,
    required this.controller,
    required this.onToggle,
    required this.onChanged,
  });

  final bool searching;
  final TextEditingController controller;
  final VoidCallback onToggle;
  final ValueChanged<String> onChanged;

  @override
  Widget build(BuildContext context) {
    if (!searching) {
      return Align(
        alignment: Alignment.centerLeft,
        child: TextButton.icon(
          onPressed: onToggle,
          style: TextButton.styleFrom(
            minimumSize: const Size(0, 40),
            padding: const EdgeInsets.symmetric(horizontal: 8),
          ),
          icon: const DshMorphIcon(icon: Icons.search, size: 18),
          label: const Text('搜索会话'),
        ),
      );
    }
    return Row(
      children: [
        Expanded(
          child: TextField(
            controller: controller,
            autofocus: true,
            textInputAction: TextInputAction.search,
            onChanged: onChanged,
            decoration: InputDecoration(
              hintText: '搜索会话或消息',
              prefixIcon: const Icon(Icons.search, size: 18),
              suffixIcon: IconButton(
                onPressed: onToggle,
                tooltip: '关闭搜索',
                icon: const DshMorphIcon(icon: Icons.close, size: 18),
              ),
              isDense: true,
              border: OutlineInputBorder(
                borderRadius: BorderRadius.circular(DshRadius.card),
              ),
            ),
          ),
        ),
      ],
    );
  }
}

class _TabButton extends StatelessWidget {
  const _TabButton({
    required this.label,
    required this.selected,
    required this.onTap,
    this.count,
  });

  final String label;
  final bool selected;
  final VoidCallback onTap;
  final int? count;

  @override
  Widget build(BuildContext context) {
    return MergeSemantics(
      child: Semantics(
        button: true,
        selected: selected,
        child: InkWell(
          onTap: onTap,
          borderRadius: BorderRadius.circular(12),
          child: Container(
            constraints: const BoxConstraints(minHeight: 40),
            alignment: Alignment.center,
            decoration: BoxDecoration(
              color: selected
                  ? DshColors.primary.withValues(alpha: 0.12)
                  : DshColors.surface.withValues(alpha: 0.45),
              borderRadius: BorderRadius.circular(12),
              border: Border.all(
                color: selected
                    ? DshColors.primary.withValues(alpha: 0.26)
                    : DshColors.outline.withValues(alpha: 0.5),
              ),
            ),
            child: Text(
              count != null && count! > 0 ? '$label · $count' : label,
              style: TextStyle(
                fontSize: 12,
                fontWeight: selected ? FontWeight.w600 : FontWeight.w500,
                color: selected ? DshColors.primary : DshColors.textMuted,
              ),
            ),
          ),
        ),
      ),
    );
  }
}

class _WorkspaceFilterButton extends StatelessWidget {
  const _WorkspaceFilterButton({
    required this.state,
    required this.selected,
    required this.onClear,
    required this.onTap,
  });

  final DshAppState state;
  final DshWorkspace? selected;
  final VoidCallback onClear;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final workspace = selected;
    return InkWell(
      onTap: onTap,
      borderRadius: BorderRadius.circular(12),
      child: Container(
        constraints: const BoxConstraints(minHeight: 36),
        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
        decoration: BoxDecoration(
          color: DshColors.surface.withValues(alpha: 0.45),
          borderRadius: BorderRadius.circular(12),
          border: Border.all(color: DshColors.outline.withValues(alpha: 0.5)),
        ),
        child: Row(
          children: [
            const Icon(Icons.folder_outlined, size: 15),
            const SizedBox(width: 6),
            Expanded(
              child: Text(
                workspace == null
                    ? '全部工作区 · ${state.workspaces.length}'
                    : (workspace.title.isEmpty
                          ? workspace.path
                          : workspace.title),
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: const TextStyle(fontSize: 12),
              ),
            ),
            if (workspace != null)
              IconButton(
                onPressed: onClear,
                tooltip: '清除工作区筛选',
                visualDensity: VisualDensity.compact,
                constraints: const BoxConstraints(minWidth: 28, minHeight: 28),
                padding: EdgeInsets.zero,
                icon: const Icon(Icons.close, size: 15),
              )
            else
              const Icon(Icons.expand_more, size: 17),
          ],
        ),
      ),
    );
  }
}

class _EmptySessions extends StatelessWidget {
  const _EmptySessions({required this.isAdmin});

  final bool isAdmin;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 20),
      child: Column(
        children: [
          const Icon(
            Icons.forum_outlined,
            size: 28,
            color: DshColors.textMuted,
          ),
          const SizedBox(height: 10),
          const Text(
            '还没有会话',
            style: TextStyle(fontSize: 14, fontWeight: FontWeight.w600),
          ),
          const SizedBox(height: 4),
          Text(
            isAdmin ? '直接输入第一条消息开始新会话。' : '在电脑上新建会话后会出现在这里。',
            textAlign: TextAlign.center,
            style: const TextStyle(
              color: DshColors.textMuted,
              fontSize: 12,
              height: 1.4,
            ),
          ),
        ],
      ),
    );
  }
}

class _ActionRow extends StatelessWidget {
  const _ActionRow({required this.label, required this.onTap});

  final String label;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    return MergeSemantics(
      child: Semantics(
        button: true,
        child: InkWell(
          onTap: onTap,
          child: SizedBox(
            width: double.infinity,
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: 24, vertical: 14),
              child: Text(
                label,
                style: const TextStyle(color: DshColors.text, fontSize: 15),
              ),
            ),
          ),
        ),
      ),
    );
  }
}

/// Compact session row shared by the drawer list. Keeps the v3 visual
/// language but trims to the two lines the drawer has room for.
class SessionTile extends StatelessWidget {
  const SessionTile({
    super.key,
    required this.session,
    required this.onTap,
    required this.onActions,
    this.selected = false,
  });

  final DshSession session;
  final VoidCallback onTap;
  final VoidCallback onActions;
  final bool selected;

  @override
  Widget build(BuildContext context) {
    final running = session.running;
    final cwd = session.cwd?.trim() ?? '';
    return MergeSemantics(
      child: Material(
        color: Colors.transparent,
        child: InkWell(
          onTap: onTap,
          onLongPress: onActions,
          borderRadius: BorderRadius.circular(DshRadius.card),
          child: DshGlass(
            padding: const EdgeInsets.fromLTRB(12, 10, 10, 10),
            color: selected
                ? DshColors.primary.withValues(alpha: 0.10)
                : (running
                      ? DshColors.success.withValues(alpha: 0.05)
                      : null),
            borderColor: selected
                ? DshColors.primary.withValues(alpha: 0.28)
                : (running
                      ? DshColors.success.withValues(alpha: 0.24)
                      : null),
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Padding(
                  padding: const EdgeInsets.only(top: 5),
                  child: Container(
                    width: 7,
                    height: 7,
                    decoration: BoxDecoration(
                      color: running
                          ? DshColors.success
                          : DshColors.textMuted.withValues(alpha: 0.5),
                      shape: BoxShape.circle,
                    ),
                  ),
                ),
                const SizedBox(width: 10),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        session.displayTitle,
                        maxLines: 2,
                        overflow: TextOverflow.ellipsis,
                        style: const TextStyle(
                          fontSize: 14,
                          fontWeight: FontWeight.w500,
                          height: 1.3,
                        ),
                      ),
                      if (cwd.isNotEmpty) ...[
                        const SizedBox(height: 4),
                        Row(
                          children: [
                            const Icon(
                              Icons.folder_outlined,
                              size: 12,
                              color: DshColors.textMuted,
                            ),
                            const SizedBox(width: 4),
                            Expanded(
                              child: Text(
                                cwd,
                                maxLines: 1,
                                overflow: TextOverflow.ellipsis,
                                style: const TextStyle(
                                  color: DshColors.textMuted,
                                  fontSize: 10.5,
                                ),
                              ),
                            ),
                          ],
                        ),
                      ],
                      const SizedBox(height: 5),
                      Row(
                        children: [
                          Text(
                            relativeTime(session.updatedAt),
                            style: const TextStyle(
                              color: DshColors.textMuted,
                              fontSize: 10.5,
                            ),
                          ),
                          const Spacer(),
                          if (running) ...[
                            const Text(
                              '运行中',
                              style: TextStyle(
                                color: DshColors.success,
                                fontSize: 10.5,
                                fontWeight: FontWeight.w500,
                              ),
                            ),
                            const SizedBox(width: 5),
                          ],
                          if (session.pinned)
                            const Padding(
                              padding: EdgeInsets.only(right: 4),
                              child: Icon(
                                Icons.push_pin_outlined,
                                size: 12,
                                color: DshColors.textMuted,
                              ),
                            ),
                          const Icon(
                            Icons.chevron_right,
                            size: 16,
                            color: DshColors.textMuted,
                          ),
                        ],
                      ),
                    ],
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

/// v4 left drawer: host header + new session + session list + global entries.
class ChatDrawer extends StatelessWidget {
  const ChatDrawer({
    super.key,
    required this.bridge,
    required this.state,
    required this.onOpenSession,
    required this.onNewSession,
    required this.onOpenPlugins,
    required this.onOpenWorkspace,
    required this.onOpenSettings,
    required this.onManageHosts,
  });

  final DshBridge bridge;
  final DshAppState state;
  final ValueChanged<String> onOpenSession;
  final VoidCallback onNewSession;
  final VoidCallback onOpenPlugins;
  final VoidCallback onOpenWorkspace;
  final VoidCallback onOpenSettings;
  final VoidCallback onManageHosts;

  void _closeThen(BuildContext context, VoidCallback action) {
    Scaffold.of(context).closeDrawer();
    action();
  }

  @override
  Widget build(BuildContext context) {
    return DshGlassDrawer(
      child: SingleChildScrollView(
        child: Column(
          children: [
            const DshDrawerHeader(
              icon: Icons.hub_outlined,
              title: 'DeepSeek Harness',
              subtitle: '移动控制台',
            ),
            Padding(
              padding: const EdgeInsets.fromLTRB(12, 0, 12, 6),
              child: DshDrawerHostCard(
                state: state,
                onTap: () => _closeThen(context, onManageHosts),
              ),
            ),
            Padding(
              padding: const EdgeInsets.symmetric(horizontal: 8),
              child: DshDrawerItem(
                icon: Icons.add,
                label: '新建会话',
                subtitle: '在当前对话页输入第一条消息',
                enabled: !state.creatingSession,
                onTap: () => _closeThen(context, onNewSession),
              ),
            ),
            SessionListPanel(
              bridge: bridge,
              state: state,
              shrinkWrap: true,
              onOpenSession: (sessionId) {
                Scaffold.of(context).closeDrawer();
                onOpenSession(sessionId);
              },
            ),
            const Divider(height: 1),
            Padding(
              padding: const EdgeInsets.fromLTRB(8, 4, 8, 0),
              child: Row(
                children: [
                  Expanded(
                    child: DshDrawerItem(
                      icon: Icons.extension_outlined,
                      label: '插件',
                      onTap: () => _closeThen(context, onOpenPlugins),
                    ),
                  ),
                  Expanded(
                    child: DshDrawerItem(
                      icon: Icons.folder_open_outlined,
                      label: '工作区',
                      onTap: () => _closeThen(context, onOpenWorkspace),
                    ),
                  ),
                ],
              ),
            ),
            Padding(
              padding: const EdgeInsets.fromLTRB(8, 0, 8, 0),
              child: DshDrawerItem(
                icon: Icons.settings_outlined,
                label: '设置',
                onTap: () => _closeThen(context, onOpenSettings),
              ),
            ),
            Padding(
              padding: const EdgeInsets.fromLTRB(20, 4, 16, 12),
              child: Row(
                children: [
                  ValueListenableBuilder<String>(
                    valueListenable: dshAppVersion,
                    builder: (context, version, _) => Expanded(
                      child: Text(
                        version.isEmpty
                            ? 'DeepSeek Harness'
                            : 'DeepSeek Harness $version',
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: const TextStyle(
                          color: DshColors.textMuted,
                          fontSize: 10,
                        ),
                      ),
                    ),
                  ),
                  const SizedBox(width: 8),
                  StatusDot(
                    online:
                        state.conversation?.connected ?? !state.sessionsLoading,
                    label: state.sessionsLoading
                        ? '同步中'
                        : ((state.conversation?.connected ?? true)
                              ? '在线'
                              : '离线'),
                  ),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }
}
