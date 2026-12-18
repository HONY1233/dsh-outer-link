import 'dart:async';
import 'dart:convert';
import 'dart:typed_data';

import 'package:material_ui/material_ui.dart';

import '../bridge.dart';
import '../glass.dart';
import '../models.dart';
import '../theme.dart';
import '../widgets.dart';

/// Read-only workspace browser over the host's registered workspaces.
///
/// The route stays live by listening to the bridge state stream, so directory
/// loads and file pages replace themselves without re-navigation.
class WorkspaceScreen extends StatefulWidget {
  const WorkspaceScreen({
    super.key,
    required this.bridge,
    required this.state,
    this.pickFile = false,
  });

  final DshBridge bridge;
  final DshAppState state;

  /// When true, tapping a file stages it as an attachment and closes the
  /// picker instead of opening the read-only file page.
  final bool pickFile;

  @override
  State<WorkspaceScreen> createState() => _WorkspaceScreenState();
}

class _WorkspaceScreenState extends State<WorkspaceScreen> {
  @override
  void initState() {
    super.initState();
    if (widget.state.workspaces.isEmpty) {
      widget.bridge.refreshWorkspaces();
    }
  }

  Future<void> _run(Future<void> Function() action) async {
    try {
      await action();
    } catch (error) {
      if (mounted) showBridgeError(context, error);
    }
  }

  Future<void> _attachWorkspaceFile(String workspaceId, String path) async {
    try {
      await widget.bridge.attachWorkspaceFile(workspaceId, path);
      widget.bridge.closeWorkspaceBrowser();
      if (mounted) Navigator.of(context).pop();
    } catch (error) {
      if (mounted) showBridgeError(context, error);
    }
  }

  Future<void> _openGit(String workspaceId) async {
    widget.bridge.loadGit(workspaceId);
    await showDshSheet<void>(
      context: context,
      showDragHandle: true,
      isScrollControlled: true,
      builder: (_) => GitSheet(bridge: widget.bridge),
    );
    widget.bridge.clearGit();
  }

  Future<void> _openDiff(String workspaceId, String path) async {
    widget.bridge.loadGitDiff(workspaceId, path);
    await Navigator.of(context).push(
      MaterialPageRoute<void>(
        fullscreenDialog: true,
        builder: (_) => GitDiffScreen(
          bridge: widget.bridge,
          workspaceId: workspaceId,
          path: path,
        ),
      ),
    );
    widget.bridge.clearGit();
  }

  @override
  Widget build(BuildContext context) {
    return StreamBuilder<Map<String, dynamic>>(
      stream: widget.bridge.states,
      builder: (context, snapshot) {
        final state = snapshot.hasData
            ? DshAppState.fromMap(snapshot.data!)
            : widget.state;
        final browser = state.browser;
        return DshBackdrop(
          child: Scaffold(
            backgroundColor: Colors.transparent,
            appBar: DshGlassAppBar(
              title: Text(
                widget.pickFile
                    ? browser.open
                          ? '选择文件 · ${browser.title}'
                          : '选择工作区文件'
                    : browser.open
                    ? browser.title
                    : '工作区',
              ),
              leading: IconButton(
                tooltip: browser.open ? '返回上一级' : '关闭',
                icon: Icon(
                  browser.open ? Icons.arrow_back : Icons.close,
                  size: 22,
                ),
                onPressed: () {
                  if (browser.open) {
                    _run(widget.bridge.closeWorkspaceBrowser);
                  } else {
                    Navigator.of(context).pop();
                  }
                },
              ),
              actions: [
                if (!browser.open)
                  IconButton(
                    icon: const Icon(Icons.refresh, size: 22),
                    onPressed: () => _run(widget.bridge.refreshWorkspaces),
                  )
                else if (!widget.pickFile)
                  IconButton(
                    icon: const Icon(Icons.account_tree_outlined, size: 22),
                    tooltip: 'Git',
                    onPressed: () => _openGit(browser.workspaceId!),
                  ),
              ],
            ),
            body: browser.open
                ? browser.file != null
                      ? _fileView(browser, browser.file!)
                      : _listing(state, browser)
                : _workspaceList(state),
          ),
        );
      },
    );
  }

  Widget _workspaceList(DshAppState state) {
    if (state.workspacesLoading && state.workspaces.isEmpty) {
      return const Center(child: CircularProgressIndicator());
    }
    if (state.workspacesError != null) {
      return Padding(
        padding: const EdgeInsets.all(20),
        child: ErrorBanner(
          state.workspacesError,
          onRetry: () => _run(widget.bridge.refreshWorkspaces),
        ),
      );
    }
    if (state.workspaces.isEmpty) {
      return const Center(
        child: Text('宿主没有注册工作区', style: TextStyle(color: DshColors.textMuted)),
      );
    }
    return ListView.separated(
      itemCount: state.workspaces.length,
      separatorBuilder: (_, _) =>
          const Divider(height: 1, color: DshColors.outline),
      itemBuilder: (context, index) {
        final workspace = state.workspaces[index];
        return ListTile(
          leading: const Icon(Icons.folder_outlined, size: 20),
          title: Text(
            workspace.title.isEmpty ? workspace.path : workspace.title,
          ),
          subtitle: Text(
            workspace.path,
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
          ),
          trailing: Text(
            '${workspace.sessionIds.length}',
            style: const TextStyle(color: DshColors.textMuted, fontSize: 12),
          ),
          onTap: () =>
              _run(() => widget.bridge.openWorkspace(workspace.workspaceId)),
        );
      },
    );
  }

  Widget _listing(DshAppState state, DshWorkspaceBrowser browser) {
    return Column(
      children: [
        if (widget.pickFile)
          const Padding(
            padding: EdgeInsets.fromLTRB(16, 8, 16, 0),
            child: Align(
              alignment: Alignment.centerLeft,
              child: Text(
                '选择文件后作为附件加入当前对话',
                style: TextStyle(color: DshColors.textMuted, fontSize: 11),
              ),
            ),
          ),
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 8, 16, 8),
          child: Row(
            children: [
              Expanded(
                child: Text(
                  '/${browser.path}',
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: const TextStyle(
                    color: DshColors.textMuted,
                    fontSize: 12,
                  ),
                ),
              ),
              if (browser.path.isNotEmpty)
                TextButton(
                  onPressed: () => _run(
                    () => widget.bridge.browseWorkspace(
                      _parent(browser.path),
                      targetKey: browser.parentTargetKey,
                    ),
                  ),
                  child: const Text('上一级'),
                ),
            ],
          ),
        ),
        const Divider(height: 1, color: DshColors.outline),
        Expanded(
          child: browser.loading
              ? const Center(child: CircularProgressIndicator())
              : browser.error != null
              ? Padding(
                  padding: const EdgeInsets.all(20),
                  child: ErrorBanner(
                    browser.error,
                    onRetry: () => _run(
                      () => widget.bridge.browseWorkspace(
                        browser.path,
                        targetKey: browser.targetKey,
                      ),
                    ),
                  ),
                )
              : browser.entries.isEmpty
              ? const Center(
                  child: Text(
                    '空目录',
                    style: TextStyle(color: DshColors.textMuted),
                  ),
                )
              : ListView.separated(
                  itemCount: browser.entries.length,
                  separatorBuilder: (_, _) =>
                      const Divider(height: 1, color: DshColors.outline),
                  itemBuilder: (context, index) {
                    final entry = browser.entries[index];
                    final child = entry.displayPath.isNotEmpty
                        ? entry.displayPath
                        : _join(browser.path, entry.name);
                    return ListTile(
                      leading: Icon(
                        entry.isDirectory
                            ? Icons.folder_outlined
                            : Icons.description_outlined,
                        size: 20,
                      ),
                      title: Text(
                        entry.name,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                      ),
                      trailing: entry.size == null
                          ? null
                          : Text(
                              '${(entry.size! / 1024).round()} KB',
                              style: const TextStyle(
                                color: DshColors.textMuted,
                                fontSize: 11,
                              ),
                            ),
                      onTap: () => _run(
                        () => entry.isDirectory
                            ? widget.bridge.browseWorkspace(
                                child,
                                targetKey: entry.targetKey,
                              )
                            : widget.pickFile
                            ? _attachWorkspaceFile(browser.workspaceId!, child)
                            : widget.bridge.openWorkspaceFile(
                                child,
                                targetKey: entry.targetKey,
                              ),
                      ),
                    );
                  },
                ),
        ),
      ],
    );
  }

  Widget _fileView(DshWorkspaceBrowser browser, DshWorkspaceFile file) {
    return Column(
      children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 8, 8, 8),
          child: Row(
            children: [
              Expanded(
                child: Text(
                  file.path,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: const TextStyle(fontSize: 13),
                ),
              ),
              TextButton(
                onPressed: () => _openDiff(browser.workspaceId!, file.path),
                child: const Text('差异'),
              ),
              TextButton(
                onPressed: () => _run(widget.bridge.closeWorkspaceFile),
                child: const Text('关闭'),
              ),
            ],
          ),
        ),
        const Divider(height: 1, color: DshColors.outline),
        Expanded(
          child: file.loading
              ? const Center(child: CircularProgressIndicator())
              : file.error != null
              ? Padding(
                  padding: const EdgeInsets.all(20),
                  child: Text(
                    file.error!,
                    style: const TextStyle(
                      color: DshColors.danger,
                      fontSize: 12,
                    ),
                  ),
                )
              : file.isImage && file.base64.isNotEmpty
              ? _imagePreview(file)
              : file.isPdf
              ? _pdfPreview(file)
              : SingleChildScrollView(
                  padding: const EdgeInsets.all(16),
                  child: SelectableText(
                    file.text.isEmpty ? '（空文件）' : file.text,
                    style: const TextStyle(
                      fontFamily: 'monospace',
                      fontSize: 12,
                      height: 1.5,
                    ),
                  ),
                ),
        ),
        if (!file.loading && file.error == null && !file.eof)
          const Padding(
            padding: EdgeInsets.all(8),
            child: Text(
              '只显示前 1000 行',
              style: TextStyle(color: DshColors.textMuted, fontSize: 11),
            ),
          ),
      ],
    );
  }

  Widget _imagePreview(DshWorkspaceFile file) {
    try {
      final bytes = base64Decode(file.base64);
      return SingleChildScrollView(
        padding: const EdgeInsets.all(16),
        child: Center(
          child: Image.memory(
            Uint8List.fromList(bytes),
            fit: BoxFit.contain,
            errorBuilder: (_, _, _) => const Text(
              '图片预览解码失败',
              style: TextStyle(color: DshColors.danger, fontSize: 12),
            ),
          ),
        ),
      );
    } catch (_) {
      return const Center(
        child: Text(
          '图片预览解码失败',
          style: TextStyle(color: DshColors.danger, fontSize: 12),
        ),
      );
    }
  }

  Widget _pdfPreview(DshWorkspaceFile file) {
    return Center(
      child: Padding(
        padding: const EdgeInsets.all(24),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            const Icon(Icons.picture_as_pdf_outlined, size: 40),
            const SizedBox(height: 12),
            Text(
              file.path,
              textAlign: TextAlign.center,
              style: const TextStyle(fontSize: 13),
            ),
            const SizedBox(height: 6),
            Text(
              'PDF 预览（${file.mediaType.isEmpty ? 'application/pdf' : file.mediaType}，${(file.size / 1024).ceil()} KB）',
              style: const TextStyle(color: DshColors.textMuted, fontSize: 12),
            ),
          ],
        ),
      ),
    );
  }

  String _join(String base, String name) => base.isEmpty ? name : '$base/$name';

  String _parent(String path) {
    final at = path.lastIndexOf('/');
    return at < 0 ? '' : path.substring(0, at);
  }
}

/// Read-only Git summary sheet: branch, working-tree counts, recent commits.
class GitSheet extends StatefulWidget {
  const GitSheet({super.key, required this.bridge});

  final DshBridge bridge;

  @override
  State<GitSheet> createState() => _GitSheetState();
}

class _GitSheetState extends State<GitSheet> {
  StreamSubscription<Map<String, dynamic>>? _sub;
  DshGitState _git = const DshGitState();

  @override
  void initState() {
    super.initState();
    _sub = widget.bridge.states.listen((raw) {
      if (!mounted) return;
      setState(() => _git = DshAppState.fromMap(raw).git);
    });
    widget.bridge
        .snapshot()
        .then((state) {
          if (!mounted) return;
          setState(() => _git = state.git);
        })
        .catchError((Object _) {});
  }

  @override
  void dispose() {
    _sub?.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final summary = _git.summary;
    return SafeArea(
      child: ConstrainedBox(
        constraints: BoxConstraints(
          maxHeight: MediaQuery.of(context).size.height * 0.75,
        ),
        child: SingleChildScrollView(
          padding: const EdgeInsets.fromLTRB(20, 4, 20, 24),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            mainAxisSize: MainAxisSize.min,
            children: [
              const Text(
                'Git',
                style: TextStyle(fontSize: 16, fontWeight: FontWeight.w600),
              ),
              const SizedBox(height: 12),
              if (_git.loading)
                const Center(
                  child: Padding(
                    padding: EdgeInsets.all(24),
                    child: CircularProgressIndicator(),
                  ),
                )
              else if (_git.error != null)
                ErrorBanner(_git.error!)
              else if (summary == null)
                const Text('尚未加载', style: TextStyle(color: DshColors.textMuted))
              else if (!summary.isRepo)
                const Text(
                  '这个工作区不是 Git 仓库。',
                  style: TextStyle(color: DshColors.textMuted),
                )
              else ...[
                Row(
                  children: [
                    const Icon(Icons.account_tree_outlined, size: 18),
                    const SizedBox(width: 6),
                    Expanded(
                      child: Text(
                        summary.displayBranch,
                        style: const TextStyle(
                          fontSize: 15,
                          fontWeight: FontWeight.w600,
                        ),
                      ),
                    ),
                    if (summary.upstream != null)
                      Text(
                        '↑${summary.ahead ?? 0} ↓${summary.behind ?? 0}',
                        style: const TextStyle(
                          fontSize: 12,
                          color: DshColors.textMuted,
                        ),
                      ),
                  ],
                ),
                if (summary.upstream != null)
                  Padding(
                    padding: const EdgeInsets.only(top: 2),
                    child: Text(
                      '上游 ${summary.upstream}',
                      style: const TextStyle(
                        fontSize: 11,
                        color: DshColors.textMuted,
                      ),
                    ),
                  ),
                const SizedBox(height: 10),
                Wrap(
                  spacing: 8,
                  runSpacing: 6,
                  children: [
                    _CountChip('已暂存', summary.counts.staged),
                    _CountChip('未暂存', summary.counts.unstaged),
                    _CountChip('未跟踪', summary.counts.untracked),
                    _CountChip(
                      '冲突',
                      summary.counts.conflicted,
                      danger: summary.counts.conflicted > 0,
                    ),
                  ],
                ),
                if (summary.counts.clean)
                  const Padding(
                    padding: EdgeInsets.only(top: 8),
                    child: Text(
                      '工作区干净',
                      style: TextStyle(fontSize: 12, color: DshColors.success),
                    ),
                  ),
                if (summary.truncated)
                  const Padding(
                    padding: EdgeInsets.only(top: 8),
                    child: Text(
                      '状态输出已截断。',
                      style: TextStyle(
                        fontSize: 11,
                        color: DshColors.textMuted,
                      ),
                    ),
                  ),
                if (_git.log?.items.isNotEmpty == true) ...[
                  const Divider(height: 24),
                  const Text(
                    '最近提交',
                    style: TextStyle(fontWeight: FontWeight.w600),
                  ),
                  const SizedBox(height: 6),
                  ..._git.log!.items.map(
                    (commit) => Padding(
                      padding: const EdgeInsets.symmetric(vertical: 4),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            commit.subject.isEmpty ? '（无提交信息）' : commit.subject,
                            maxLines: 2,
                            overflow: TextOverflow.ellipsis,
                            style: const TextStyle(fontSize: 13),
                          ),
                          Text(
                            '${commit.shortHash} · ${commit.author}',
                            style: const TextStyle(
                              fontSize: 11,
                              color: DshColors.textMuted,
                            ),
                          ),
                        ],
                      ),
                    ),
                  ),
                  if (_git.log!.truncated)
                    const Text(
                      '只显示最近的提交。',
                      style: TextStyle(
                        fontSize: 11,
                        color: DshColors.textMuted,
                      ),
                    ),
                ],
              ],
            ],
          ),
        ),
      ),
    );
  }
}

class _CountChip extends StatelessWidget {
  const _CountChip(this.label, this.count, {this.danger = false});

  final String label;
  final int count;
  final bool danger;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
      decoration: BoxDecoration(
        color: danger
            ? DshColors.danger.withValues(alpha: 0.12)
            : DshColors.surfaceHigh,
        borderRadius: BorderRadius.circular(6),
      ),
      child: Text(
        '$label $count',
        style: TextStyle(
          fontSize: 11,
          color: danger ? DshColors.danger : DshColors.text,
        ),
      ),
    );
  }
}

/// Full-screen bounded staged or unstaged diff for one workspace file.
class GitDiffScreen extends StatefulWidget {
  const GitDiffScreen({
    super.key,
    required this.bridge,
    required this.workspaceId,
    required this.path,
  });

  final DshBridge bridge;
  final String workspaceId;
  final String path;

  @override
  State<GitDiffScreen> createState() => _GitDiffScreenState();
}

class _GitDiffScreenState extends State<GitDiffScreen> {
  StreamSubscription<Map<String, dynamic>>? _sub;
  DshGitState _git = const DshGitState();

  @override
  void initState() {
    super.initState();
    _sub = widget.bridge.states.listen((raw) {
      if (!mounted) return;
      setState(() => _git = DshAppState.fromMap(raw).git);
    });
    widget.bridge
        .snapshot()
        .then((state) {
          if (!mounted) return;
          setState(() => _git = state.git);
        })
        .catchError((Object _) {});
  }

  @override
  void dispose() {
    _sub?.cancel();
    super.dispose();
  }

  void _select({required bool staged}) {
    if (_git.diffLoading || _git.diffStaged == staged) return;
    widget.bridge.loadGitDiff(widget.workspaceId, widget.path, staged: staged);
  }

  @override
  Widget build(BuildContext context) {
    final diff = _git.diff;
    return DshBackdrop(
      child: Scaffold(
        backgroundColor: Colors.transparent,
        appBar: DshGlassAppBar(
          title: Text(
            '差异 · ${widget.path}',
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            style: const TextStyle(fontSize: 14),
          ),
          leading: IconButton(
            icon: const Icon(Icons.close),
            onPressed: () => Navigator.of(context).pop(),
          ),
        ),
        body: Column(
          children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(12, 4, 12, 4),
              child: Row(
                children: [
                  ChoiceChip(
                    label: const Text('未暂存'),
                    selected: !_git.diffStaged,
                    onSelected: (_) => _select(staged: false),
                  ),
                  const SizedBox(width: 8),
                  ChoiceChip(
                    label: const Text('已暂存'),
                    selected: _git.diffStaged,
                    onSelected: (_) => _select(staged: true),
                  ),
                ],
              ),
            ),
            const Divider(height: 1, color: DshColors.outline),
            Expanded(child: _diffBody(diff)),
          ],
        ),
      ),
    );
  }

  Widget _diffBody(DshGitDiff? diff) {
    if (_git.diffLoading) {
      return const Center(child: CircularProgressIndicator());
    }
    if (_git.diffError != null) {
      return Padding(
        padding: const EdgeInsets.all(20),
        child: ErrorBanner(_git.diffError!),
      );
    }
    if (diff == null) {
      return const Center(
        child: Text('尚未加载', style: TextStyle(color: DshColors.textMuted)),
      );
    }
    if (!diff.isRepo) {
      return const Center(child: Text('这个工作区不是 Git 仓库。'));
    }
    if (diff.text.isEmpty) {
      return Center(
        child: Text(
          _git.diffStaged ? '没有已暂存的改动' : '没有未暂存的改动',
          style: const TextStyle(color: DshColors.textMuted),
        ),
      );
    }
    return Column(
      children: [
        Expanded(
          child: SingleChildScrollView(
            padding: const EdgeInsets.all(12),
            child: SelectableText(
              diff.text,
              style: const TextStyle(
                fontFamily: 'monospace',
                fontSize: 11,
                height: 1.45,
              ),
            ),
          ),
        ),
        if (diff.truncated)
          const Padding(
            padding: EdgeInsets.all(8),
            child: Text(
              '差异已截断。',
              style: TextStyle(fontSize: 11, color: DshColors.textMuted),
            ),
          ),
      ],
    );
  }
}
