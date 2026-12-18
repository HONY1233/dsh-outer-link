import 'package:material_ui/material_ui.dart';

import 'bridge.dart';
import 'glass.dart';
import 'models.dart';
import 'theme.dart';
import 'widgets.dart';

/// Requests a new session from anywhere (the left drawer is shared by the
/// list and the conversation page). The list page consumes it once mounted.
final ValueNotifier<int> dshNewSessionRequests = ValueNotifier<int>(0);

bool _pending = false;
bool _busy = false;

void requestNewSession() {
  _pending = true;
  dshNewSessionRequests.value++;
}

bool consumeNewSessionRequest() {
  final pending = _pending;
  _pending = false;
  return pending;
}

/// Refresh workspaces, let the user pick a placement, then create the session.
/// With none registered the host default is used directly.
Future<void> startNewSession(
  BuildContext context,
  DshBridge bridge,
  DshAppState state,
) async {
  if (_busy) return;
  _busy = true;
  try {
    await bridge.refreshWorkspaces();
    if (!context.mounted) return;
    final choice = await showDshSheet<String>(
      context: context,
      showDragHandle: true,
      builder: (sheetContext) => StreamBuilder<Map<String, dynamic>>(
        stream: bridge.states,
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
                      '在哪个工作区新建？',
                      style: TextStyle(
                        fontSize: 15,
                        fontWeight: FontWeight.w600,
                      ),
                    ),
                  ),
                ),
                if (live.workspaces.isEmpty && !live.workspacesLoading)
                  const Padding(
                    padding: EdgeInsets.fromLTRB(20, 8, 20, 12),
                    child: Align(
                      alignment: Alignment.centerLeft,
                      child: Text(
                        '还没有已登记工作区。请先在电脑端 DSH 或“工作区与文件”页添加工作区，再新建会话。',
                        style: TextStyle(
                          color: DshColors.textMuted,
                          fontSize: 12,
                          height: 1.45,
                        ),
                      ),
                    ),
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
    if (choice == null || choice.isEmpty || !context.mounted) return;
    await bridge.createSession(workspaceId: choice);
  } catch (error) {
    if (context.mounted) showBridgeError(context, error);
  } finally {
    _busy = false;
  }
}
