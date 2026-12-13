import 'dart:async';

import 'package:material_ui/material_ui.dart';

import '../bridge.dart';
import '../glass.dart';
import '../models.dart';
import '../theme.dart';
import '../widgets.dart';
import 'settings_screen.dart';
import 'workspace_screen.dart';

class SessionsScreen extends StatefulWidget {
  const SessionsScreen({super.key, required this.bridge, required this.state});

  final DshBridge bridge;
  final DshAppState state;

  @override
  State<SessionsScreen> createState() => _SessionsScreenState();
}

class _SessionsScreenState extends State<SessionsScreen> {
  final TextEditingController _searchController = TextEditingController();
  Timer? _searchDebounce;
  bool _searching = false;
  bool _pickingWorkspace = false;

  /// Refresh workspaces, then let the user pick a placement. With none
  /// registered the Host default is used directly.
  Future<void> _newSession() async {
    if (_pickingWorkspace) return;
    _pickingWorkspace = true;
    try {
      await widget.bridge.refreshWorkspaces();
      if (!mounted) return;
      final choice = await showDshSheet<String>(
        context: context,
        showDragHandle: true,
        builder: (sheetContext) => StreamBuilder<Map<String, dynamic>>(
          stream: widget.bridge.states,
          builder: (context, snapshot) {
            final live = snapshot.hasData
                ? DshAppState.fromMap(snapshot.data!)
                : widget.state;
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
                        '在哪个工作区新建？',
                        style: TextStyle(
                          fontSize: 15,
                          fontWeight: FontWeight.w600,
                        ),
                      ),
                    ),
                  ),
                  ListTile(
                    leading: const Icon(
                      Icons.folder_special_outlined,
                      size: 20,
                    ),
                    title: const Text('使用默认目录'),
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
                      onTap: () =>
                          Navigator.pop(sheetContext, workspace.workspaceId),
                    ),
                  if (live.workspacesLoading)
                    const Padding(
                      padding: EdgeInsets.all(16),
                      child: LinearProgressIndicator(minHeight: 2),
                    ),
                  if (live.workspacesError != null)
                    Padding(
                      padding: const EdgeInsets.all(16),
                      child: Text(
                        live.workspacesError!,
                        style: const TextStyle(
                          color: DshColors.danger,
                          fontSize: 12,
                        ),
                      ),
                    ),
                  const SizedBox(height: 12),
                ],
              ),
            );
          },
        ),
      );
      if (choice == null || !mounted) return;
      await widget.bridge.createSession(
        workspaceId: choice.isEmpty ? null : choice,
      );
    } catch (error) {
      if (mounted) showBridgeError(context, error);
    } finally {
      _pickingWorkspace = false;
    }
  }

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) {
      final state = widget.state;
      if (state.sessions.isEmpty && !state.sessionsLoading) {
        widget.bridge.refreshSessions();
      }
    });
  }

  @override
  void dispose() {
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

  /// Paired computers, with switch / rename / forget and one "add" entry.
  Future<void> _showHosts() async {
    await showDshSheet<void>(
      context: context,
      showDragHandle: true,
      builder: (sheetContext) => StreamBuilder<Map<String, dynamic>>(
        stream: widget.bridge.states,
        builder: (context, snapshot) {
          final live = snapshot.hasData
              ? DshAppState.fromMap(snapshot.data!)
              : widget.state;
          return SafeArea(
            top: false,
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                const Padding(
                  padding: EdgeInsets.fromLTRB(20, 4, 20, 8),
                  child: Align(
                    alignment: Alignment.centerLeft,
                    child: Text(
                      '已配对的电脑',
                      style: TextStyle(
                        fontSize: 15,
                        fontWeight: FontWeight.w600,
                      ),
                    ),
                  ),
                ),
                for (final host in live.hosts)
                  ListTile(
                    leading: Icon(
                      host.current ? Icons.computer : Icons.computer_outlined,
                      size: 22,
                      color: host.current ? DshColors.primary : null,
                    ),
                    title: Row(
                      children: [
                        Flexible(
                          child: Text(
                            host.label,
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                          ),
                        ),
                        if (host.current) ...[
                          const SizedBox(width: 8),
                          const DshStatusPill(
                            label: '当前',
                            color: DshColors.primary,
                          ),
                        ],
                      ],
                    ),
                    subtitle: Text(
                      host.origin,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                    ),
                    onTap: host.current
                        ? null
                        : () {
                            Navigator.pop(sheetContext);
                            widget.bridge.switchHost(host.deviceId);
                          },
                    trailing: Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        IconButton(
                          tooltip: '改名',
                          visualDensity: VisualDensity.compact,
                          icon: const Icon(Icons.edit_outlined, size: 18),
                          onPressed: () async {
                            final alias = await _askHostAlias(host);
                            if (alias != null && alias.isNotEmpty) {
                              widget.bridge.renameHost(host.deviceId, alias);
                            }
                          },
                        ),
                        IconButton(
                          tooltip: '删除',
                          visualDensity: VisualDensity.compact,
                          icon: const Icon(Icons.delete_outline, size: 18),
                          onPressed: () async {
                            final ok = await _confirmForgetHost(host);
                            if (ok) widget.bridge.forgetHost(host.deviceId);
                          },
                        ),
                      ],
                    ),
                  ),
                const Divider(height: 1),
                ListTile(
                  leading: const Icon(Icons.add_link, size: 22),
                  title: const Text('添加电脑'),
                  subtitle: const Text('扫码或粘贴配对串，添加后仍可切回'),
                  onTap: () {
                    Navigator.pop(sheetContext);
                    widget.bridge.beginAddHost();
                  },
                ),
                const SizedBox(height: 8),
              ],
            ),
          );
        },
      ),
    );
  }

  Future<String?> _askHostAlias(DshHost host) {
    final controller = TextEditingController(text: host.label);
    return showDshDialog<String>(
      context: context,
      builder: (dialogContext) => AlertDialog(
        title: const Text('电脑名称'),
        content: TextField(
          controller: controller,
          autofocus: true,
          maxLength: 40,
          decoration: const InputDecoration(labelText: '只保存在这台手机'),
          onSubmitted: (value) => Navigator.pop(dialogContext, value.trim()),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(dialogContext),
            child: const Text('取消'),
          ),
          FilledButton(
            onPressed: () =>
                Navigator.pop(dialogContext, controller.text.trim()),
            child: const Text('保存'),
          ),
        ],
      ),
    );
  }

  Future<bool> _confirmForgetHost(DshHost host) async {
    final removingCurrent = host.current;
    final confirmed = await showDshDialog<bool>(
      context: context,
      builder: (dialogContext) => AlertDialog(
        title: Text('删除「${host.label}」？'),
        content: Text(
          removingCurrent
              ? '这台手机将不再连接该电脑，设备凭据从本机删除。'
                    '电脑端仍可在设备列表里撤销它。'
              : '仅从这台手机删除该电脑的配对。',
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(dialogContext, false),
            child: const Text('取消'),
          ),
          FilledButton(
            style: FilledButton.styleFrom(backgroundColor: DshColors.danger),
            onPressed: () => Navigator.pop(dialogContext, true),
            child: const Text('删除'),
          ),
        ],
      ),
    );
    return confirmed ?? false;
  }

  @override
  Widget build(BuildContext context) {
    final state = widget.state;
    final credentials = state.credentials;
    final now = DateTime.now().millisecondsSinceEpoch;
    final query = _query;
    final queryActive = _searching && query.isNotEmpty;
    final visibleSessions = queryActive
        ? state.sessions.where(_matchesQuery).toList()
        : state.sessions;

    final running = visibleSessions.where((s) => s.running).toList();
    final idle = visibleSessions.where((s) => !s.running).toList();
    final recent = idle
        .where((s) => s.updatedAt > 0 && now - s.updatedAt < 86400000)
        .toList();
    final earlier = idle.where((s) => !recent.contains(s)).toList();
    final showGeneric = running.isEmpty && recent.isEmpty;

    final slivers = <Widget>[
      SliverToBoxAdapter(
        child: Padding(
          padding: const EdgeInsets.fromLTRB(20, 18, 12, 0),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Expanded(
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
                  IconButton(
                    onPressed: () => Navigator.of(context).push(
                      MaterialPageRoute<void>(
                        builder: (_) => WorkspaceScreen(
                          bridge: widget.bridge,
                          state: widget.state,
                        ),
                      ),
                    ),
                    tooltip: '工作区文件',
                    style: IconButton.styleFrom(
                      visualDensity: VisualDensity.compact,
                    ),
                    icon: const Icon(Icons.folder_outlined, size: 20),
                  ),
                  IconButton(
                    onPressed: () => Navigator.of(context).push(
                      MaterialPageRoute<void>(
                        builder: (_) =>
                            SettingsScreen(bridge: widget.bridge, state: state),
                      ),
                    ),
                    tooltip: '设置',
                    icon: const Icon(Icons.settings_outlined, size: 22),
                  ),
                ],
              ),
              const SizedBox(height: 4),
              InkWell(
                borderRadius: BorderRadius.circular(DshRadius.card),
                onTap: _showHosts,
                child: Padding(
                  padding: const EdgeInsets.symmetric(vertical: 2),
                  child: Row(
                    children: [
                      Flexible(
                        child: Text(
                          credentials?.hostLabel ?? 'DSH',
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
                onRetry: widget.bridge.createSession,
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
    } else if (state.sessions.isEmpty) {
      slivers.add(
        SliverFillRemaining(
          hasScrollBody: false,
          child: _EmptySessions(isAdmin: state.isAdmin),
        ),
      );
    } else {
      if (running.isNotEmpty) {
        slivers.addAll(_group('运行中', running));
      }
      if (recent.isNotEmpty) {
        slivers.addAll(_group('最近', recent));
      }
      if (earlier.isNotEmpty) {
        slivers.addAll(_group(showGeneric ? '全部会话' : '更早', earlier));
      }
    }

    slivers.add(const SliverToBoxAdapter(child: SizedBox(height: 104)));

    return DshBackdrop(
      child: Scaffold(
        backgroundColor: Colors.transparent,
        floatingActionButton: state.isAdmin
            ? FloatingActionButton.extended(
                onPressed: state.creatingSession ? null : () => _newSession(),
                icon: state.creatingSession
                    ? const SizedBox(
                        width: 16,
                        height: 16,
                        child: CircularProgressIndicator(
                          strokeWidth: 2,
                          color: DshColors.onPrimary,
                        ),
                      )
                    : const Icon(Icons.add, size: 22),
                label: const Text('新建'),
              )
            : null,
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
                onRename: () => _rename(session),
              ),
            );
          }, childCount: sessions.length),
        ),
      ),
    ];
  }

  Widget _sectionHeader(String title, int count, {Widget? trailing}) {
    return SliverPersistentHeader(
      pinned: true,
      delegate: _SectionHeaderDelegate(
        title: title,
        count: count,
        trailing: trailing,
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
    this.trailing,
  });

  final String title;
  final int count;
  final Widget? trailing;

  @override
  double get minExtent => 46;

  @override
  double get maxExtent => 46;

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
      oldDelegate.trailing != trailing;
}

class _SessionTile extends StatelessWidget {
  const _SessionTile({
    required this.session,
    required this.onTap,
    required this.onRename,
  });

  final DshSession session;
  final VoidCallback onTap;
  final VoidCallback onRename;

  @override
  Widget build(BuildContext context) {
    final running = session.running;
    final cwd = session.cwd?.trim() ?? '';
    return Material(
      color: Colors.transparent,
      child: InkWell(
        onTap: onTap,
        onLongPress: onRename,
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
    );
  }
}
