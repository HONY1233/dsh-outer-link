import 'dart:async';

import 'package:material_ui/material_ui.dart';

import 'bridge.dart';
import 'glass.dart';
import 'models.dart';
import 'theme.dart';

/// Resolved display name of the conversation's current model.
///
/// The selection only carries provider/model ids, so prefer the catalog's
/// human-readable name and fall back to the id when the catalog is not loaded.
String modelDisplayName(DshConversation conversation) {
  final current = conversation.modelCurrent;
  if (current == null) return '默认模型';
  for (final group in conversation.models) {
    if (group.id != current.provider) continue;
    for (final model in group.models) {
      if (model.id == current.model) return model.name;
    }
  }
  return current.model;
}

/// Localized effort name for the current model, or null when none is set.
String? currentEffortLabel(DshConversation conversation) {
  final current = conversation.modelCurrent;
  final effort = current?.reasoningEffort;
  if (current == null || effort == null || effort.isEmpty) return null;
  for (final group in conversation.models) {
    if (group.id != current.provider) continue;
    for (final model in group.models) {
      if (model.id != current.model) continue;
      for (final option in model.reasoning?.efforts ?? const <DshModelEffort>[]) {
        if (option.id == effort) return option.name;
      }
    }
  }
  return effort;
}

/// Desktop-style model seat: a two-level sheet with model and effort panes.
///
/// Loads the catalog, then returns the chosen provider/model/effort. A null
/// result means the user dismissed the sheet or there is no open conversation.
Future<({String provider, String model, String? effort})?> showModelPicker(
  BuildContext context, {
  required DshBridge bridge,
}) async {
  await bridge.loadModels();
  final snapshot = await bridge.snapshot();
  final conversation = snapshot.conversation;
  if (conversation == null || !context.mounted) return null;
  return showDshSheet<({String provider, String model, String? effort})>(
    context: context,
    showDragHandle: true,
    isScrollControlled: true,
    builder: (_) => _ModelPickerSheet(
      conversation: conversation,
      bridge: bridge,
    ),
  );
}

enum _Pane { root, models, efforts }

class _ModelPickerSheet extends StatefulWidget {
  const _ModelPickerSheet({required this.conversation, required this.bridge});

  final DshConversation conversation;
  final DshBridge bridge;

  @override
  State<_ModelPickerSheet> createState() => _ModelPickerSheetState();
}

class _ModelPickerSheetState extends State<_ModelPickerSheet> {
  _Pane _pane = _Pane.root;
  final _search = TextEditingController();
  StreamSubscription<Map<String, dynamic>>? _sub;
  Timer? _timeout;
  bool _slow = false;
  late DshConversation _conversation;
  String _query = '';
  String? _pendingProvider;
  DshModel? _pendingModel;

  @override
  void initState() {
    super.initState();
    _conversation = widget.conversation;
    _startTimeout();
    // `loadModels` is asynchronous on the host, so the catalog arrives after
    // the sheet opens; follow live state instead of freezing the snapshot.
    _sub = widget.bridge.states.listen((raw) {
      if (!mounted) return;
      final next = DshAppState.fromMap(raw).conversation;
      if (next == null || next.sessionId != _conversation.sessionId) return;
      if (!next.modelsLoading) {
        _timeout?.cancel();
        _slow = false;
      }
      setState(() => _conversation = next);
    }, onError: (_) {});
  }

  /// A stalled request must not leave the sheet spinning forever.
  void _startTimeout() {
    _timeout?.cancel();
    _timeout = Timer(const Duration(seconds: 12), () {
      if (!mounted || !_conversation.modelsLoading) return;
      setState(() => _slow = true);
    });
  }

  void _retry() {
    setState(() => _slow = false);
    _startTimeout();
    widget.bridge.loadModels(refresh: true);
  }

  @override
  void dispose() {
    _timeout?.cancel();
    _sub?.cancel();
    _search.dispose();
    super.dispose();
  }

  int get _modelCount =>
      _conversation.models.fold(0, (sum, group) => sum + group.models.length);

  void _openModels() {
    setState(() => _pane = _Pane.models);
  }

  void _openEfforts({String? provider, DshModel? model}) {
    final current = _conversation.modelCurrent;
    setState(() {
      _pendingProvider = provider ?? current?.provider;
      _pendingModel = model ?? _currentModel();
      _pane = _Pane.efforts;
    });
  }

  DshModel? _currentModel() {
    final current = _conversation.modelCurrent;
    if (current == null) return null;
    for (final group in _conversation.models) {
      if (group.id != current.provider) continue;
      for (final model in group.models) {
        if (model.id == current.model) return model;
      }
    }
    return null;
  }

  void _pickModel(String provider, DshModel model) {
    final efforts = model.reasoning?.efforts ?? const <DshModelEffort>[];
    if (efforts.isEmpty) {
      Navigator.of(context).pop((
        provider: provider,
        model: model.id,
        effort: model.reasoning?.defaultEffort,
      ));
      return;
    }
    setState(() {
      _pendingProvider = provider;
      _pendingModel = model;
      _pane = _Pane.efforts;
    });
  }

  void _pickEffort(String? effort) {
    final provider = _pendingProvider;
    final model = _pendingModel;
    if (provider == null || model == null) return;
    Navigator.of(context).pop((
      provider: provider,
      model: model.id,
      effort: effort,
    ));
  }

  @override
  Widget build(BuildContext context) {
    final keyboard = MediaQuery.viewInsetsOf(context).bottom;
    final available = MediaQuery.sizeOf(context).height - keyboard;
    return Padding(
      // The model search field opens the IME; lift the sheet above it instead
      // of letting the keyboard cover the whole picker.
      padding: EdgeInsets.only(bottom: keyboard),
      child: SafeArea(
        child: ConstrainedBox(
          constraints: BoxConstraints(maxHeight: available * 0.7),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              _header(),
              Flexible(child: _body()),
              const SizedBox(height: 12),
            ],
          ),
        ),
      ),
    );
  }

  Widget _header() {
    final (title, showBack) = switch (_pane) {
      _Pane.root => ('模型与推理', false),
      _Pane.models => ('选择模型', true),
      _Pane.efforts => ('推理等级', true),
    };
    return Padding(
      padding: const EdgeInsets.fromLTRB(8, 0, 20, 4),
      child: Row(
        children: [
          if (showBack)
            IconButton(
              tooltip: '返回',
              onPressed: () => setState(() => _pane = _Pane.root),
              icon: const Icon(Icons.arrow_back, size: 20),
            )
          else
            const SizedBox(width: 12),
          Expanded(
            child: Text(
              title,
              style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w600),
            ),
          ),
        ],
      ),
    );
  }

  Widget _body() {
    if (_conversation.modelsLoading && _conversation.models.isEmpty) {
      if (_slow) {
        return Padding(
          padding: const EdgeInsets.fromLTRB(20, 16, 20, 24),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              const Text(
                '模型目录加载超时',
                style: TextStyle(
                  color: DshColors.textMuted,
                  fontSize: 13,
                ),
              ),
              const SizedBox(height: 10),
              OutlinedButton(onPressed: _retry, child: const Text('重试')),
            ],
          ),
        );
      }
      return const SizedBox(
        height: 160,
        child: Center(child: CircularProgressIndicator()),
      );
    }
    return switch (_pane) {
      _Pane.root => _rootPane(),
      _Pane.models => _modelsPane(),
      _Pane.efforts => _effortsPane(),
    };
  }

  Widget _rootPane() {
    final effort = currentEffortLabel(_conversation);
    return ListView(
      shrinkWrap: true,
      padding: const EdgeInsets.only(bottom: 8),
      children: [
        ListTile(
          leading: const Icon(Icons.memory, size: 20),
          title: const Text('模型'),
          subtitle: Text(modelDisplayName(_conversation)),
          trailing: const Icon(Icons.chevron_right, size: 20),
          onTap: _openModels,
        ),
        ListTile(
          leading: const Icon(Icons.tune, size: 20),
          title: const Text('推理等级'),
          subtitle: Text(effort ?? '默认'),
          trailing: const Icon(Icons.chevron_right, size: 20),
          enabled: _conversation.models.isNotEmpty,
          onTap: _conversation.models.isEmpty ? null : () => _openEfforts(),
        ),
        if (_conversation.modelsError != null)
          Padding(
            padding: const EdgeInsets.fromLTRB(20, 8, 20, 8),
            child: Text(
              _conversation.modelsError!,
              style: const TextStyle(color: DshColors.danger, fontSize: 12),
            ),
          ),
      ],
    );
  }

  Widget _modelsPane() {
    if (_conversation.models.isEmpty) {
      return Padding(
        padding: const EdgeInsets.all(20),
        child: Text(
          _conversation.modelsError ?? '没有可用的模型目录',
          style: const TextStyle(color: DshColors.textMuted, fontSize: 13),
        ),
      );
    }
    final query = _query.trim().toLowerCase();
    final current = _conversation.modelCurrent;
    final groups = <DshModelGroup>[];
    for (final group in _conversation.models) {
      final models = query.isEmpty
          ? group.models
          : group.models
                .where(
                  (model) =>
                      model.name.toLowerCase().contains(query) ||
                      model.id.toLowerCase().contains(query) ||
                      (model.description ?? '').toLowerCase().contains(query),
                )
                .toList();
      if (models.isNotEmpty) {
        groups.add(
          DshModelGroup(id: group.id, name: group.name, models: models),
        );
      }
    }
    return Column(
      mainAxisSize: MainAxisSize.min,
      children: [
        if (_modelCount > 4)
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 2, 16, 6),
            child: TextField(
              controller: _search,
              onChanged: (value) => setState(() => _query = value),
              style: const TextStyle(fontSize: 13),
              decoration: InputDecoration(
                hintText: '搜索模型…',
                prefixIcon: const Icon(Icons.search, size: 18),
                isDense: true,
                contentPadding: const EdgeInsets.symmetric(vertical: 10),
                border: OutlineInputBorder(
                  borderRadius: BorderRadius.circular(12),
                ),
              ),
            ),
          ),
        Flexible(
          child: groups.isEmpty
              ? const Padding(
                  padding: EdgeInsets.all(20),
                  child: Text(
                    '没有匹配的模型',
                    style: TextStyle(color: DshColors.textMuted, fontSize: 13),
                  ),
                )
              : ListView(
                  shrinkWrap: true,
                  padding: const EdgeInsets.only(bottom: 8),
                  children: [
                    for (final group in groups) ...[
                      Padding(
                        padding: const EdgeInsets.fromLTRB(20, 12, 20, 4),
                        child: Text(
                          group.name,
                          style: const TextStyle(
                            color: DshColors.textMuted,
                            fontSize: 12,
                            fontWeight: FontWeight.w600,
                          ),
                        ),
                      ),
                      for (final model in group.models)
                        ListTile(
                          title: Text(model.name),
                          subtitle: model.description == null
                              ? null
                              : Text(
                                  model.description!,
                                  maxLines: 2,
                                  overflow: TextOverflow.ellipsis,
                                ),
                          trailing:
                              current?.provider == group.id &&
                                  current?.model == model.id
                              ? const Icon(
                                  Icons.check,
                                  color: DshColors.primary,
                                )
                              : null,
                          onTap: () => _pickModel(group.id, model),
                        ),
                    ],
                  ],
                ),
        ),
      ],
    );
  }

  Widget _effortsPane() {
    final model = _pendingModel;
    final efforts = model?.reasoning?.efforts ?? const <DshModelEffort>[];
    final current = _conversation.modelCurrent;
    final selected = current?.provider == _pendingProvider &&
            current?.model == model?.id
        ? current?.reasoningEffort
        : model?.reasoning?.defaultEffort;
    if (efforts.isEmpty) {
      return const Padding(
        padding: EdgeInsets.all(20),
        child: Text(
          '当前模型未提供推理等级。',
          style: TextStyle(color: DshColors.textMuted, fontSize: 13),
        ),
      );
    }
    return ListView(
      shrinkWrap: true,
      padding: const EdgeInsets.only(bottom: 8),
      children: [
        ListTile(
          title: const Text('Default'),
          subtitle: const Text('使用模型的默认档位'),
          trailing: selected == null || selected.isEmpty
              ? const Icon(Icons.check, color: DshColors.primary)
              : null,
          onTap: () => _pickEffort(null),
        ),
        for (final option in efforts)
          ListTile(
            title: Text(option.name),
            subtitle: option.description == null
                ? null
                : Text(option.description!),
            trailing: option.id == selected
                ? const Icon(Icons.check, color: DshColors.primary)
                : null,
            onTap: () => _pickEffort(option.id),
          ),
      ],
    );
  }
}
