import 'dart:async';

import 'package:material_ui/material_ui.dart';

import '../bridge.dart';
import '../drawers.dart';
import '../glass.dart';
import '../host_switcher.dart';
import '../models.dart';
import '../new_session.dart';
import '../theme.dart';
import '../widgets.dart';
import '../workspace_filter.dart';
import 'settings_screen.dart';
import 'plugins_screen.dart';
import 'workspace_screen.dart';

class SessionsScreen extends StatefulWidget {
  const SessionsScreen({super.key, required this.bridge, required this.state});

  final DshBridge bridge;
  final DshAppState state;

  @override
  State<SessionsScreen> createState() => _SessionsScreenState();
}

class _SessionsScreenState extends State<SessionsScreen> {
  final GlobalKey<ScaffoldState> _scaffoldKey = GlobalKey<ScaffoldState>();
  final TextEditingController _searchController = TextEditingController();
  Timer? _searchDebounce;
  bool _searching = false;
  bool _leftDrawerOpen = false;

  void _openWorkspace() {
    Navigator.of(context).push(
      MaterialPageRoute<void>(
        builder: (_) =>
            WorkspaceScreen(bridge: widget.bridge, state: widget.state),
      ),
    );
  }

  void _openPlugins() {
    Navigator.of(context).push(
      MaterialPageRoute<void>(
        builder: (_) =>
            PluginsScreen(bridge: widget.bridge, state: widget.state),
      ),
    );
  }

  void _openSettings() {
    Navigator.of(context).push(
      MaterialPageRoute<void>(
        builder: (_) =>
            SettingsScreen(bridge: widget.bridge, state: widget.state),
      ),
    );
  }

  Future<void> _showHosts() {
    return showHostSwitcherSheet(
      context,
      bridge: widget.bridge,
      state: widget.state,
    );
  }

  void _selectWorkspace(String? workspaceId) {
    dshWorkspaceFilter.value = workspaceId;
  }

  void _handleNewSessionRequest() {
    if (!consumeNewSessionRequest()) return;
    if (!mounted) return;
    startNewSession(context, widget.bridge, widget.state);
  }

  void _handleFilterChange() {
    if (mounted) setState(() {});
  }

  @override
  void initState() {
    super.initState();
    dshNewSessionRequests.addListener(_handleNewSessionRequest);
    dshWorkspaceFilter.addListener(_handleFilterChange);
    WidgetsBinding.instance.addPostFrameCallback((_) {
      final state = widget.state;
      if (state.sessions.isEmpty && !state.sessionsLoading) {
        widget.bridge.refreshSessions();
      }
      if (consumeNewSessionRequest() && mounted) {
        startNewSession(context, widget.bridge, widget.state);
      }
    });
  }

  @override
  void dispose() {
    dshNewSessionRequests.removeListener(_handleNewSessionRequest);
    dshWorkspaceFilter.removeListener(_handleFilterChange);
    _searchDebounce?.cancel();
    _searchController.dispose();
    super.dispose();
  }

  void _onQueryChanged(String value) {
    _searchDebounce?.cancel();
    final query = value.trim();
    // Session titles/cwd are filtered locally on every keystroke; message
    // contents still go to the host with the existing debounce.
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

  Future<void> _actions(DshSession session) async {
    final action = await showDshSheet<String>(
      context: context,
      showDragHandle: true,
      builder: (sheetContext) => SafeArea(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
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

  /// Lifecycle calls only succeed for sessions the host has registered in a
  /// workspace, so surface both the confirmation and the host's reason instead
  /// of dropping the future.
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
    final credentials = state.credentials;
    final now = DateTime.now().millisecondsSinceEpoch;
    final query = _query;
    final queryActive = _searching && query.isNotEmpty;
    final visibleSessions = _applyWorkspaceFilter(
      state,
      queryActive
          ? state.sessions.where(_matchesQuery).toList()
          : state.sessions,
    );

    final pinned = visibleSessions.where((s) => s.pinned).toList();
    final unpinned = visibleSessions.where((s) => !s.pinned).toList();
    final running = unpinned.where((s) => s.running).toList();
    final idle = unpinned.where((s) => !s.running).toList();
    final recent = idle
        .where((s) => s.updatedAt > 0 && now - s.updatedAt < 86400000)
        .toList();
    final earlier = idle.where((s) => !recent.contains(s)).toList();
    final showGeneric = running.isEmpty && recent.isEmpty;

    final slivers = <Widget>[
      SliverToBoxAdapter(
        child: Padding(
          padding: const EdgeInsets.fromLTRB(8, 10, 8, 0),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  IconButton(
                    onPressed: () => _scaffoldKey.currentState?.openDrawer(),
                    tooltip: '导航',
                    icon: const Icon(Icons.menu, size: 22),
                  ),
                  Expanded(
                    child: Padding(
                      padding: const EdgeInsets.only(top: 6),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            '会话',
                            style: Theme.of(context).textTheme.headlineMedium,
                          ),
                          const SizedBox(height: 6),
                          Wrap(
                            spacing: 8,
                            runSpacing: 4,
                            crossAxisAlignment: WrapCrossAlignment.center,
                            children: [
                              StatusDot(
                                online: !state.sessionsLoading,
                                label: state.sessionsLoading ? '同步中' : '已连接',
                              ),
                              DshStatusPill(
                                label: scopeLabel(state.myScope),
                                color: DshColors.primary,
                              ),
                            ],
                          ),
                        ],
                      ),
                    ),
                  ),
                  IconButton(
                    onPressed: _toggleSearch,
                    tooltip: _searching ? '关闭搜索' : '搜索',
                    icon: Icon(
                      _searching ? Icons.close : Icons.search,
                      size: 22,
                    ),
                  ),
                  IconButton(
                    onPressed: state.sessionsLoading
                        ? null
                        : () => widget.bridge.refreshSessions(),
                    tooltip: '刷新',
                    icon: const Icon(Icons.refresh, size: 22),
                  ),
                ],
              ),
              Padding(
                padding: const EdgeInsets.only(left: 48, right: 4),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    InkWell(
                      borderRadius: BorderRadius.circular(DshRadius.card),
                      onTap: _showHosts,
                      child: Padding(
                        padding: const EdgeInsets.symmetric(vertical: 2),
                        child: Row(
                          children: [
                            Flexible(
                              child: Text(
                                credentials?.hostLabel ?? 'DeepSeek Harness',
                                maxLines: 1,
                                overflow: TextOverflow.ellipsis,
                                style: const TextStyle(
                                  color: DshColors.textMuted,
                                  fontSize: 13,
                                ),
                              ),
                            ),
                            if (state.hosts.length > 1) ...[
                              const SizedBox(width: 4),
                              const Icon(
                                Icons.expand_more,
                                size: 16,
                                color: DshColors.textMuted,
                              ),
                              const SizedBox(width: 4),
                              Text(
                                '${state.hosts.length} 台',
                                style: const TextStyle(
                                  color: DshColors.textMuted,
                                  fontSize: 11,
                                ),
                              ),
                            ],
                          ],
                        ),
                      ),
                    ),
                    if ((credentials?.baseUrl ?? '').isNotEmpty)
                      Padding(
                        padding: const EdgeInsets.only(top: 2, right: 8),
                        child: Text(
                          credentials!.baseUrl,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: const TextStyle(
                            color: DshColors.textMuted,
                            fontSize: 11,
                          ),
                        ),
                      ),
                    if (_selectedWorkspace != null)
                      Padding(
                        padding: const EdgeInsets.only(top: 6),
                        child: InputChip(
                          visualDensity: VisualDensity.compact,
                          avatar: const Icon(Icons.folder_outlined, size: 15),
                          label: Text(
                            '工作区：${_selectedWorkspace!.title.isEmpty ? _selectedWorkspace!.path : _selectedWorkspace!.title}',
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: const TextStyle(fontSize: 11),
                          ),
                          onDeleted: () => _selectWorkspace(null),
                          deleteIcon: const Icon(Icons.close, size: 14),
                        ),
                      ),
                  ],
                ),
              ),
            ],
          ),
        ),
      ),
      if (_searching)
        SliverToBoxAdapter(
          child: Padding(
            padding: const EdgeInsets.fromLTRB(20, 12, 20, 0),
            child: TextField(
              controller: _searchController,
              autofocus: true,
              textInputAction: TextInputAction.search,
              onChanged: _onQueryChanged,
              decoration: InputDecoration(
                hintText: '搜索会话或消息',
                prefixIcon: const Icon(Icons.search, size: 20),
                isDense: true,
                border: OutlineInputBorder(
                  borderRadius: BorderRadius.circular(DshRadius.card),
                ),
              ),
            ),
          ),
        ),
      SliverToBoxAdapter(
        child: Padding(
          padding: const EdgeInsets.fromLTRB(20, 14, 20, 0),
          child: Column(
            children: [
              ErrorBanner(
                state.sessionsError,
                onRetry: widget.bridge.refreshSessions,
              ),
              if (state.sessionsError != null) const SizedBox(height: 8),
              ErrorBanner(
                state.createSessionError,
                onRetry: () =>
                    startNewSession(context, widget.bridge, widget.state),
              ),
              if (state.renameError != null) const SizedBox(height: 8),
              ErrorBanner(
                state.renameError,
                onRetry: widget.bridge.clearRenameError,
              ),
            ],
          ),
        ),
      ),
    ];

    final search = state.search;
    final freshSearch =
        search.query.trim().toLowerCase() == query && query.isNotEmpty;

    if (queryActive) {
      // Local title/cwd matches are instant; host message hits follow below.
      if (running.isNotEmpty) {
        slivers.addAll(_group('运行中', running));
      }
      if (recent.isNotEmpty) {
        slivers.addAll(_group('最近', recent));
      }
      if (earlier.isNotEmpty) {
        slivers.addAll(_group(showGeneric ? '全部会话' : '更早', earlier));
      }

      if (freshSearch && search.loading && search.items.isEmpty) {
        slivers.add(
          const SliverToBoxAdapter(
            child: Padding(
              padding: EdgeInsets.fromLTRB(20, 24, 20, 0),
              child: LinearProgressIndicator(minHeight: 2),
            ),
          ),
        );
      } else if (freshSearch &&
          search.error != null &&
          visibleSessions.isEmpty) {
        slivers.add(
          SliverToBoxAdapter(
            child: Padding(
              padding: const EdgeInsets.fromLTRB(20, 16, 20, 0),
              child: Text(
                search.error!,
                style: const TextStyle(color: DshColors.danger, fontSize: 13),
              ),
            ),
          ),
        );
      } else if (freshSearch && search.items.isNotEmpty) {
        slivers.addAll(_searchResults(search.items, state.sessions));
      } else if (visibleSessions.isEmpty && !search.loading) {
        slivers.add(
          const SliverToBoxAdapter(
            child: Padding(
              padding: EdgeInsets.fromLTRB(20, 24, 20, 0),
              child: Text(
                '没有匹配的会话',
                style: TextStyle(color: DshColors.textMuted, fontSize: 13),
              ),
            ),
          ),
        );
      }
    } else if (state.sessions.isEmpty && state.sessionsLoading) {
      slivers.add(
        SliverPadding(
          padding: const EdgeInsets.fromLTRB(20, 24, 20, 0),
          sliver: SliverList(
            delegate: SliverChildBuilderDelegate(
              (_, _) => const DshSkeletonRow(),
              childCount: 3,
            ),
          ),
        ),
      );
    } else if (state.sessions.isEmpty && state.archivedSessions.isEmpty) {
      slivers.add(
        SliverFillRemaining(
          hasScrollBody: false,
          child: _EmptySessions(isAdmin: state.isAdmin),
        ),
      );
    } else {
      if (pinned.isNotEmpty) {
        slivers.addAll(_group('置顶', pinned));
      }
      if (running.isNotEmpty) {
        slivers.addAll(_group('运行中', running));
      }
      if (recent.isNotEmpty) {
        slivers.addAll(_group('最近', recent));
      }
      if (earlier.isNotEmpty) {
        slivers.addAll(_group(showGeneric ? '全部会话' : '更早', earlier));
      }
      if (state.archivedSessions.isNotEmpty) {
        slivers.addAll(_group('已归档', state.archivedSessions));
      }
    }

    slivers.add(const SliverToBoxAdapter(child: SizedBox(height: 24)));

    return PopScope(
      // At the app root a back press normally finishes the task. While the
      // drawer is open the same gesture must only close the drawer, including
      // on devices where the drawer animation never registers history.
      canPop: !_leftDrawerOpen,
      onPopInvokedWithResult: (didPop, _) {
        if (didPop) return;
        _scaffoldKey.currentState?.closeDrawer();
      },
      child: DshBackdrop(
        child: Scaffold(
          key: _scaffoldKey,
          backgroundColor: Colors.transparent,
          drawerEnableOpenDragGesture: false,
          drawerScrimColor: Colors.black.withValues(alpha: 0.38),
          onDrawerChanged: (open) {
            if (open) widget.bridge.refreshConnection();
            if (open != _leftDrawerOpen) {
              setState(() => _leftDrawerOpen = open);
            }
          },
          drawer: DshLeftDrawer(
            bridge: widget.bridge,
            state: state,
            onNewSession: () => startNewSession(context, widget.bridge, state),
            onOpenPlugins: _openPlugins,
            onOpenWorkspace: _openWorkspace,
            onOpenSettings: _openSettings,
            onManageHosts: _showHosts,
            onSelectWorkspace: _selectWorkspace,
          ),
          body: SafeArea(
            bottom: false,
            child: RefreshIndicator(
              onRefresh: widget.bridge.refreshSessions,
              child: CustomScrollView(
                physics: const AlwaysScrollableScrollPhysics(),
                slivers: slivers,
              ),
            ),
          ),
        ),
      ),
    );
  }

  List<Widget> _group(String title, List<DshSession> sessions) {
    return [
      _sectionHeader(title, sessions.length),
      SliverPadding(
        padding: const EdgeInsets.symmetric(horizontal: 16),
        sliver: SliverList(
          delegate: SliverChildBuilderDelegate((_, index) {
            final session = sessions[index];
            return Padding(
              padding: const EdgeInsets.only(bottom: DshSpace.listGap),
              child: _SessionTile(
                session: session,
                onTap: () => widget.bridge.openSession(session.sessionId),
                onActions: () => _actions(session),
              ),
            );
          }, childCount: sessions.length),
        ),
      ),
    ];
  }

  Widget _sectionHeader(String title, int count, {Widget? trailing}) {
    // Pinned slivers need a bounded extent; grow it with the user's font scale
    // so a 200% header cannot clip its title or trailing label.
    final scale = MediaQuery.textScalerOf(context).scale(12) / 12;
    final extent = 46.0 + (scale.clamp(1.0, 2.0) - 1) * 20;
    return SliverPersistentHeader(
      pinned: true,
      delegate: _SectionHeaderDelegate(
        title: title,
        count: count,
        trailing: trailing,
        extent: extent,
      ),
    );
  }

  List<Widget> _searchResults(
    List<DshSearchHit> hits,
    List<DshSession> sessions,
  ) {
    final byId = {for (final session in sessions) session.sessionId: session};
    return [
      _sectionHeader('消息命中', hits.length),
      SliverPadding(
        padding: const EdgeInsets.symmetric(horizontal: 16),
        sliver: SliverList(
          delegate: SliverChildBuilderDelegate((_, index) {
            final hit = hits[index];
            final session = byId[hit.sessionId];
            final title = session?.displayTitle ?? '会话 ${hit.sessionId}';
            return Padding(
              padding: const EdgeInsets.only(bottom: DshSpace.listGap),
              child: Material(
                color: Colors.transparent,
                child: InkWell(
                  borderRadius: BorderRadius.circular(DshRadius.card),
                  onTap: () => widget.bridge.openSession(hit.sessionId),
                  child: DshGlass(
                    padding: const EdgeInsets.all(DshSpace.cardInset),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          title,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: const TextStyle(
                            fontSize: 14,
                            fontWeight: FontWeight.w600,
                          ),
                        ),
                        if (hit.snippet.trim().isNotEmpty) ...[
                          const SizedBox(height: 6),
                          Text(
                            hit.snippet.trim(),
                            maxLines: 3,
                            overflow: TextOverflow.ellipsis,
                            style: const TextStyle(
                              color: DshColors.textMuted,
                              fontSize: 12,
                              height: 1.45,
                            ),
                          ),
                        ],
                      ],
                    ),
                  ),
                ),
              ),
            );
          }, childCount: hits.length),
        ),
      ),
    ];
  }
}

class _EmptySessions extends StatelessWidget {
  const _EmptySessions({required this.isAdmin});

  final bool isAdmin;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.fromLTRB(32, 48, 32, 32),
      child: Column(
        mainAxisAlignment: MainAxisAlignment.center,
        children: [
          SizedBox(
            width: 72,
            height: 72,
            child: DshGlass(
              radius: DshRadius.pill,
              color: DshColors.primary.withValues(alpha: 0.08),
              borderColor: DshColors.primary.withValues(alpha: 0.25),
              child: const Icon(
                Icons.forum_outlined,
                size: 30,
                color: DshColors.primary,
              ),
            ),
          ),
          const SizedBox(height: 18),
          const Text(
            '还没有会话',
            style: TextStyle(fontSize: 17, fontWeight: FontWeight.w600),
          ),
          const SizedBox(height: 6),
          Text(
            isAdmin ? '点右下角新建，或下拉刷新看看。' : '在电脑上新建会话后会出现在这里。',
            textAlign: TextAlign.center,
            style: const TextStyle(
              color: DshColors.textMuted,
              fontSize: 13,
              height: 1.5,
            ),
          ),
        ],
      ),
    );
  }
}

class _SectionHeaderDelegate extends SliverPersistentHeaderDelegate {
  const _SectionHeaderDelegate({
    required this.title,
    required this.count,
    required this.extent,
    this.trailing,
  });

  final String title;
  final int count;
  final double extent;
  final Widget? trailing;

  @override
  double get minExtent => extent;

  @override
  double get maxExtent => extent;

  @override
  Widget build(
    BuildContext context,
    double shrinkOffset,
    bool overlapsContent,
  ) {
    return SizedBox(
      height: maxExtent,
      child: DshGlass(
        level: DshGlassLevel.g1,
        borderRadius: BorderRadius.zero,
        color: DshColors.surface.withValues(alpha: 0.88),
        padding: const EdgeInsets.symmetric(horizontal: 20),
        child: DshSectionHeader(
          title: title,
          count: count,
          trailing: trailing,
          padding: EdgeInsets.zero,
        ),
      ),
    );
  }

  @override
  bool shouldRebuild(covariant _SectionHeaderDelegate oldDelegate) =>
      oldDelegate.title != title ||
      oldDelegate.count != count ||
      oldDelegate.extent != extent ||
      oldDelegate.trailing != trailing;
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

class _SessionTile extends StatelessWidget {
  const _SessionTile({
    required this.session,
    required this.onTap,
    required this.onActions,
  });

  final DshSession session;
  final VoidCallback onTap;
  final VoidCallback onActions;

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
            padding: const EdgeInsets.all(DshSpace.cardInset),
            color: running ? DshColors.success.withValues(alpha: 0.05) : null,
            borderColor: running
                ? DshColors.success.withValues(alpha: 0.28)
                : null,
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Padding(
                  padding: const EdgeInsets.only(top: 6),
                  child: Container(
                    width: 8,
                    height: 8,
                    decoration: BoxDecoration(
                      color: running
                          ? DshColors.success
                          : DshColors.textMuted.withValues(alpha: 0.5),
                      shape: BoxShape.circle,
                    ),
                  ),
                ),
                const SizedBox(width: 12),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        session.displayTitle,
                        maxLines: 2,
                        overflow: TextOverflow.ellipsis,
                        style: const TextStyle(
                          fontSize: 15,
                          fontWeight: FontWeight.w500,
                          height: 1.35,
                        ),
                      ),
                      if (cwd.isNotEmpty) ...[
                        const SizedBox(height: 6),
                        Row(
                          children: [
                            const Icon(
                              Icons.folder_outlined,
                              size: 13,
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
                                  fontSize: 11,
                                ),
                              ),
                            ),
                          ],
                        ),
                      ],
                      const SizedBox(height: 8),
                      Row(
                        children: [
                          Text(
                            relativeTime(session.updatedAt),
                            style: const TextStyle(
                              color: DshColors.textMuted,
                              fontSize: 11,
                            ),
                          ),
                          const Spacer(),
                          if (running) ...[
                            const DshStatusPill(
                              label: '运行中',
                              color: DshColors.success,
                            ),
                            const SizedBox(width: 6),
                          ],
                          const Icon(
                            Icons.chevron_right,
                            size: 18,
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
