import 'package:flutter/foundation.dart';

/// Workspace filter shared by the session list and the left drawer.
///
/// `null` means "all workspaces". The selection lives for the current process
/// only and resets when the paired computer changes.
final ValueNotifier<String?> dshWorkspaceFilter = ValueNotifier<String?>(null);
