package dev.dsh.mobile.ui

import android.content.Context
import android.graphics.BitmapFactory
import android.net.Uri
import android.provider.OpenableColumns
import android.util.Base64
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Image
import androidx.compose.foundation.clickable
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.automirrored.filled.Send
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.MoreVert
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilledIconButton
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import dev.dsh.mobile.AppViewModel
import dev.dsh.mobile.core.design.DshSpace
import dev.dsh.mobile.core.design.EmptyState
import dev.dsh.mobile.core.design.ErrorBanner
import dev.dsh.mobile.core.design.StatusDot
import dev.dsh.mobile.core.model.ChatItem
import dev.dsh.mobile.core.model.ChatMessage
import dev.dsh.mobile.core.model.ContextNode
import dev.dsh.mobile.core.model.ImageAttachmentRef
import dev.dsh.mobile.core.model.ModelSelection
import dev.dsh.mobile.core.model.PendingApproval
import dev.dsh.mobile.core.model.PendingQuestion
import dev.dsh.mobile.core.model.ToolNode
import dev.dsh.mobile.data.ConversationState
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ConversationScreen(session: ConversationState, viewModel: AppViewModel) {
    var draft by rememberSaveable(session.sessionId) { mutableStateOf("") }
    var showModels by remember { mutableStateOf(false) }
    var showStats by remember { mutableStateOf(false) }
    var showTerminal by remember { mutableStateOf(false) }
    var moreMenu by remember { mutableStateOf(false) }
    var queuedSend by remember { mutableStateOf<String?>(null) }
    var preview by remember { mutableStateOf<String?>(null) }
    val modelSheet = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    val listState = rememberLazyListState()
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val appState by viewModel.state.collectAsState()
    val picker = rememberLauncherForActivityResult(ActivityResultContracts.GetContent()) { uri ->
        if (uri == null) return@rememberLauncherForActivityResult
        val mime = context.contentResolver.getType(uri)
        val name = displayName(context, uri)
        scope.launch {
            val bytes = withContext(Dispatchers.IO) {
                runCatching { context.contentResolver.openInputStream(uri)?.use { it.readBytes() } }.getOrNull()
            }
            if (bytes != null) viewModel.addAttachment(name, mime, bytes)
        }
    }

    // Follow the tail while the user stays near it.
    LaunchedEffect(session.items.size, session.outgoing.size, session.draftText.length, session.draftReasoning.length) {
        val total = listState.layoutInfo.totalItemsCount
        if (total == 0) return@LaunchedEffect
        val lastVisible = listState.layoutInfo.visibleItemsInfo.lastOrNull()?.index ?: 0
        if (lastVisible >= total - 3) listState.animateScrollToItem(total - 1)
    }

    Scaffold(
        topBar = {
            TopAppBar(
                navigationIcon = {
                    IconButton(onClick = { viewModel.closeSession() }) {
                        Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "返回")
                    }
                },
                title = {
                    Column {
                        Text(
                            session.title,
                            style = MaterialTheme.typography.titleMedium,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(6.dp),
                        ) {
                            StatusDot(session.connected)
                            Text(
                                when {
                                    session.running -> "回合运行中"
                                    session.connected -> "已连接"
                                    else -> "重连中…"
                                },
                                style = MaterialTheme.typography.labelSmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                        }
                    }
                },
                actions = {
                    TextButton(
                        onClick = {
                            viewModel.loadModels()
                            showModels = true
                        },
                    ) {
                        Text(
                            session.modelCurrent?.model ?: "模型",
                            style = MaterialTheme.typography.labelMedium,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                    }
                    Box {
                        IconButton(onClick = { moreMenu = true }) {
                            Icon(Icons.Default.MoreVert, contentDescription = "更多")
                        }
                        DropdownMenu(
                            expanded = moreMenu,
                            onDismissRequest = { moreMenu = false },
                        ) {
                            DropdownMenuItem(
                                text = { Text("会话统计") },
                                onClick = {
                                    moreMenu = false
                                    viewModel.loadStats()
                                    showStats = true
                                },
                            )
                            DropdownMenuItem(
                                text = { Text("终端") },
                                onClick = {
                                    moreMenu = false
                                    viewModel.openTerminal()
                                    showTerminal = true
                                },
                            )
                        }
                    }
                },
            )
        },
        bottomBar = {
            Surface(tonalElevation = 3.dp) {
                Column(Modifier.imePadding()) {
                    if (session.pending.isNotEmpty()) {
                        Column(
                            Modifier
                                .fillMaxWidth()
                                .heightIn(max = 320.dp)
                                .verticalScroll(rememberScrollState())
                                .padding(horizontal = DshSpace.md, vertical = DshSpace.sm),
                            verticalArrangement = Arrangement.spacedBy(DshSpace.sm),
                        ) {
                            session.pending.forEach { interaction ->
                                when (interaction) {
                                    is PendingApproval -> ApprovalCard(interaction) { outcome ->
                                        viewModel.answerApproval(interaction.rpcId, outcome)
                                    }

                                    is PendingQuestion -> QuestionCard(interaction) { answers ->
                                        viewModel.answerQuestion(interaction.rpcId, answers)
                                    }
                                }
                            }
                        }
                    }

                    if (session.running) {
                        Row(
                            Modifier
                                .fillMaxWidth()
                                .padding(horizontal = DshSpace.md),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.SpaceBetween,
                        ) {
                            Text(
                                "助手正在运行",
                                style = MaterialTheme.typography.labelSmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                            TextButton(onClick = { viewModel.cancel() }) { Text("停止") }
                        }
                    }

                    if (session.draftImages.isNotEmpty() || session.draftFiles.isNotEmpty()
                        || session.uploading || session.uploadError != null
                    ) {
                        Column(
                            Modifier
                                .fillMaxWidth()
                                .padding(horizontal = DshSpace.md),
                            verticalArrangement = Arrangement.spacedBy(2.dp),
                        ) {
                            session.draftImages.forEachIndexed { index, image ->
                                DraftRow(
                                    label = image.name ?: "图片",
                                    onRemove = { viewModel.removeDraftImage(index) },
                                )
                            }
                            session.draftFiles.forEachIndexed { index, file ->
                                DraftRow(
                                    label = "${file.name} · ${file.bytes / 1024} KB",
                                    onRemove = { viewModel.removeDraftFile(index) },
                                )
                            }
                            if (session.uploading) {
                                Text(
                                    "正在上传附件…",
                                    style = MaterialTheme.typography.labelSmall,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                                )
                            }
                            if (session.uploadError != null) {
                                Row(verticalAlignment = Alignment.CenterVertically) {
                                    Text(
                                        session.uploadError,
                                        style = MaterialTheme.typography.labelSmall,
                                        color = MaterialTheme.colorScheme.error,
                                        modifier = Modifier.weight(1f),
                                    )
                                    TextButton(onClick = { viewModel.clearUploadError() }) { Text("知道了") }
                                }
                            }
                        }
                    }

                    Row(
                        Modifier
                            .fillMaxWidth()
                            .padding(horizontal = DshSpace.md, vertical = DshSpace.sm),
                        verticalAlignment = Alignment.Bottom,
                        horizontalArrangement = Arrangement.spacedBy(DshSpace.xs),
                    ) {
                        TextButton(
                            onClick = { picker.launch("*/*") },
                            enabled = !session.uploading,
                        ) {
                            Text("附件")
                        }
                        OutlinedTextField(
                            value = draft,
                            onValueChange = { draft = it },
                            placeholder = { Text("发消息…") },
                            maxLines = 6,
                            modifier = Modifier.weight(1f),
                        )
                        FilledIconButton(
                            onClick = {
                                if (session.running) {
                                    queuedSend = draft
                                } else {
                                    viewModel.send(draft)
                                    draft = ""
                                }
                            },
                            enabled = !session.uploading &&
                                (draft.isNotBlank() || session.draftImages.isNotEmpty() || session.draftFiles.isNotEmpty()),
                        ) {
                            Icon(Icons.AutoMirrored.Filled.Send, contentDescription = "发送")
                        }
                    }
                }
            }
        },
    ) { padding ->
        Column(
            Modifier
                .fillMaxSize()
                .padding(padding),
        ) {
            if (session.error != null) {
                Box(Modifier.padding(horizontal = DshSpace.md, vertical = DshSpace.xs)) {
                    ErrorBanner(session.error)
                }
            }

            LazyColumn(
                state = listState,
                modifier = Modifier.fillMaxSize(),
                contentPadding = PaddingValues(horizontal = DshSpace.md, vertical = DshSpace.sm),
                verticalArrangement = Arrangement.spacedBy(DshSpace.md),
            ) {
                if (session.hasMore) {
                    item(key = "older") {
                        TextButton(
                            onClick = { viewModel.loadOlder() },
                            enabled = !session.loadingOlder,
                        ) {
                            Text(if (session.loadingOlder) "加载中…" else "加载更早的消息")
                        }
                    }
                }

                if (session.items.isEmpty() && !session.loading && session.draftText.isBlank()) {
                    item(key = "empty") {
                        EmptyState("开始对话", "在下面输入第一句话，手机和桌面共享同一个会话。")
                    }
                }

                items(session.items, key = { it.key() }) { item ->
                    when (item) {
                        is ChatMessage -> MessageBubble(
                            item,
                            images = appState.attachmentImages,
                            onLoadImage = { viewModel.loadAttachment(it) },
                            onOpenImage = { preview = it },
                        )

                        is ToolNode -> ToolCard(item)
                        is ContextNode -> ContextCard(item)
                    }
                }

                items(session.outgoing, key = { "out:${it.id}" }) { message ->
                    MessageBubble(
                        message,
                        pending = true,
                        images = appState.attachmentImages,
                        onLoadImage = { viewModel.loadAttachment(it) },
                        onOpenImage = { preview = it },
                    )
                }

                if (session.draftText.isNotBlank() || session.draftReasoning.isNotBlank()) {
                    item(key = "draft") { DraftBubble(session.draftText, session.draftReasoning) }
                }

                if (session.loading) {
                    item(key = "loading") {
                        Box(Modifier.fillMaxWidth().padding(DshSpace.lg), contentAlignment = Alignment.Center) {
                            CircularProgressIndicator()
                        }
                    }
                }
            }
        }
    }

    if (showModels) {
        ModalBottomSheet(
            onDismissRequest = { showModels = false },
            sheetState = modelSheet,
        ) {
            Column(
                Modifier
                    .fillMaxWidth()
                    .padding(horizontal = DshSpace.lg)
                    .padding(bottom = DshSpace.xl),
            ) {
                Text("选择模型", style = MaterialTheme.typography.titleMedium)
                when {
                    session.modelsLoading && session.models.isEmpty() -> Box(
                        Modifier.fillMaxWidth().padding(DshSpace.lg),
                        contentAlignment = Alignment.Center,
                    ) { CircularProgressIndicator() }

                    session.modelsError != null -> Text(
                        session.modelsError,
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.error,
                        modifier = Modifier.padding(vertical = DshSpace.sm),
                    )

                    session.models.isEmpty() -> Text(
                        "没有可用的模型目录",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        modifier = Modifier.padding(vertical = DshSpace.sm),
                    )

                    else -> LazyColumn(Modifier.heightIn(max = 480.dp)) {
                        session.models.forEach { group ->
                            item(key = "g:${group.id}") {
                                Text(
                                    group.name,
                                    style = MaterialTheme.typography.labelMedium,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                                    modifier = Modifier.padding(top = DshSpace.sm, bottom = 2.dp),
                                )
                            }
                            items(group.models, key = { "${group.id}:${it.id}" }) { model ->
                                val selected = session.modelCurrent?.provider == group.id &&
                                    session.modelCurrent?.model == model.id
                                Row(
                                    Modifier
                                        .fillMaxWidth()
                                        .clickable {
                                            viewModel.selectModel(
                                                ModelSelection(
                                                    provider = group.id,
                                                    model = model.id,
                                                    reasoningEffort = model.reasoning?.defaultEffort,
                                                ),
                                            )
                                            showModels = false
                                        }
                                        .padding(vertical = DshSpace.sm),
                                    verticalAlignment = Alignment.CenterVertically,
                                ) {
                                    Column(Modifier.weight(1f)) {
                                        Text(model.name, style = MaterialTheme.typography.bodyLarge)
                                        model.description?.takeIf { it.isNotBlank() }?.let {
                                            Text(
                                                it,
                                                style = MaterialTheme.typography.bodySmall,
                                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                                                maxLines = 2,
                                                overflow = TextOverflow.Ellipsis,
                                            )
                                        }
                                    }
                                    if (selected) {
                                        Icon(
                                            Icons.Default.Check,
                                            contentDescription = "当前模型",
                                            tint = MaterialTheme.colorScheme.primary,
                                        )
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    if (preview != null) {
        ImagePreview(attachmentId = preview!!, base64 = appState.attachmentImages[preview]) { preview = null }
    }

    if (showStats) {
        StatsDialog(session) { showStats = false }
    }

    if (showTerminal) {
        TerminalDialog(session, viewModel) { showTerminal = false }
    }

    queuedSend?.let { text ->
        AlertDialog(
            onDismissRequest = { queuedSend = null },
            title = { Text("会话正在运行") },
            text = { Text("这条消息要排到当前回合之后，还是打断当前回合并把这条作为引导？") },
            confirmButton = {
                TextButton(onClick = {
                    viewModel.send(text, "steer")
                    draft = ""
                    queuedSend = null
                }) { Text("打断并引导") }
            },
            dismissButton = {
                Row {
                    TextButton(onClick = { queuedSend = null }) { Text("取消") }
                    TextButton(onClick = {
                        viewModel.send(text, "queue")
                        draft = ""
                        queuedSend = null
                    }) { Text("排队发送") }
                }
            },
        )
    }
}

/** Whole-log statistics and token usage for one conversation. */
@Composable
private fun StatsDialog(session: ConversationState, onClose: () -> Unit) {
    AlertDialog(
        onDismissRequest = onClose,
        title = { Text("会话统计") },
        text = {
            Column(
                Modifier
                    .heightIn(max = 460.dp)
                    .verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                when {
                    session.statsLoading && session.stats == null -> Box(
                        Modifier.fillMaxWidth().padding(DshSpace.md),
                        contentAlignment = Alignment.Center,
                    ) { CircularProgressIndicator(Modifier.size(22.dp), strokeWidth = 2.dp) }

                    session.statsError != null -> Text(
                        session.statsError,
                        color = MaterialTheme.colorScheme.error,
                        style = MaterialTheme.typography.bodySmall,
                    )

                    session.stats == null -> Text(
                        "宿主没有提供统计投影。",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )

                    else -> {
                        val stats = session.stats.stats
                        val tokens = session.stats.tokens
                        val pressure = session.stats.pressure
                        if (stats != null) {
                            StatRow("回合", "${stats.turns}")
                            StatRow("步骤", "${stats.steps}")
                            StatRow("模型耗时", duration(stats.llmMs))
                            StatRow("工具耗时", duration(stats.toolMs))
                            if (stats.ttftSteps > 0) {
                                StatRow("首字延迟均值", duration(stats.ttftMs / stats.ttftSteps))
                            }
                            if (stats.decodeMs > 0 && stats.decodeTokens > 0) {
                                val rate = stats.decodeTokens * 1000.0 / stats.decodeMs
                                StatRow("解码", "${stats.decodeTokens} tokens · ${"%.1f".format(rate)} tok/s")
                            }
                        } else {
                            Text(
                                "本次会话还没有统计数字。",
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                        }
                        if (tokens != null) {
                            Text("Token", style = MaterialTheme.typography.labelMedium, modifier = Modifier.padding(top = 8.dp))
                            StatRow("合计", "${tokens.totalTokens}")
                            StatRow("未缓存输入", "${tokens.uncachedInputTokens}")
                            StatRow("输出（含推理）", "${tokens.outputTokens}")
                            StatRow("缓存读 / 写", "${tokens.cacheReadTokens} / ${tokens.cacheWriteTokens}")
                        }
                        if (pressure != null) {
                            Text("上下文", style = MaterialTheme.typography.labelMedium, modifier = Modifier.padding(top = 8.dp))
                            val used = pressure.projectedTokens ?: pressure.pressureTokens
                            val window = pressure.contextWindow
                            if (used != null && window != null && window > 0) {
                                val percent = used * 100.0 / window
                                StatRow("预计占用", "$used / $window · ${"%.1f".format(percent)}%")
                            } else if (used != null) {
                                StatRow("预计占用", "$used tokens")
                            } else {
                                StatRow("上下文窗口", "${window ?: "未知"}")
                            }
                        }
                    }
                }
            }
        },
        confirmButton = { TextButton(onClick = onClose) { Text("关闭") } },
    )
}

@Composable
private fun StatRow(label: String, value: String) {
    Row(Modifier.fillMaxWidth()) {
        Text(
            label,
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            modifier = Modifier.weight(1f),
        )
        Text(value, style = MaterialTheme.typography.bodySmall)
    }
}

private fun duration(ms: Long): String =
    if (ms < 1000) "$ms ms" else "${"%.1f".format(ms / 1000.0)} s"

/**
 * One persistent shell plus its transcript. Input is line-oriented; the Host
 * strips terminal control sequences, so this renders as plain text.
 */
@Composable
private fun TerminalDialog(session: ConversationState, viewModel: AppViewModel, onClose: () -> Unit) {
    val terminal = session.terminal
    var input by remember(session.sessionId) { mutableStateOf("") }
    val scroll = rememberScrollState()
    // Dialog windows on this emulator sit under the gesture bar and their own
    // insets are zero, so read the navigation inset from the activity window.
    val context = LocalContext.current
    val density = androidx.compose.ui.platform.LocalDensity.current
    val navBottom = remember(context) {
        val activity = context as? android.app.Activity
        val insets = activity?.window?.decorView?.let {
            androidx.core.view.ViewCompat.getRootWindowInsets(it)
        }
        with(density) {
            (insets
                ?.getInsets(androidx.core.view.WindowInsetsCompat.Type.navigationBars())
                ?.bottom
                ?: 0).toDp()
        }
    }
    LaunchedEffect(terminal.output.length) {
        if (scroll.maxValue > 0) scroll.animateScrollTo(scroll.maxValue)
    }
    Dialog(
        onDismissRequest = onClose,
        properties = androidx.compose.ui.window.DialogProperties(
            usePlatformDefaultWidth = false,
        ),
    ) {
        Surface(Modifier.fillMaxSize()) {
            Column(
                Modifier
                    .fillMaxSize()
                    .imePadding()
                    .padding(bottom = navBottom)
                    .padding(DshSpace.md),
            ) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    IconButton(onClick = {
                        viewModel.closeTerminal()
                        onClose()
                    }) { Icon(Icons.Default.Close, contentDescription = "关闭终端") }
                    Column(Modifier.weight(1f)) {
                        Text("终端", style = MaterialTheme.typography.titleMedium)
                        val status = when {
                            terminal.starting -> "正在打开…"
                            terminal.running -> "运行中"
                            terminal.terminalId.isNotEmpty() -> "进程已退出"
                            else -> "未打开"
                        }
                        Text(
                            listOfNotNull(
                                status,
                                terminal.shell.takeIf { it.isNotBlank() },
                                terminal.cwd.takeIf { it.isNotBlank() },
                            ).joinToString(" · "),
                            style = MaterialTheme.typography.labelSmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                    }
                }
                if (terminal.error != null) {
                    ErrorBanner(terminal.error) {
                        viewModel.clearTerminalError()
                        viewModel.openTerminal()
                    }
                    Box(Modifier.padding(vertical = DshSpace.xs))
                }
                when {
                    terminal.starting -> Box(Modifier.fillMaxWidth().weight(1f), contentAlignment = Alignment.Center) {
                        CircularProgressIndicator()
                    }

                    terminal.terminalId.isEmpty() -> Box(Modifier.fillMaxWidth().weight(1f), contentAlignment = Alignment.Center) {
                        Button(onClick = { viewModel.openTerminal() }) { Text("打开终端") }
                    }

                    else -> {
                        Surface(
                            Modifier
                                .fillMaxWidth()
                                .weight(1f),
                            color = MaterialTheme.colorScheme.surfaceVariant,
                            shape = androidx.compose.foundation.shape.RoundedCornerShape(8.dp),
                        ) {
                            Text(
                                terminal.output.ifEmpty { "等待输出…" },
                                style = MaterialTheme.typography.bodySmall.copy(
                                    fontFamily = androidx.compose.ui.text.font.FontFamily.Monospace,
                                ),
                                modifier = Modifier
                                    .fillMaxSize()
                                    .verticalScroll(scroll)
                                    .padding(DshSpace.sm),
                            )
                        }
                        if (terminal.truncated) {
                            Text(
                                "较早的输出已截断，只保留最近部分。",
                                style = MaterialTheme.typography.labelSmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                        }
                        Row(
                            Modifier.fillMaxWidth().padding(top = DshSpace.sm),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(DshSpace.sm),
                        ) {
                            OutlinedTextField(
                                value = input,
                                onValueChange = { input = it },
                                modifier = Modifier.weight(1f),
                                singleLine = true,
                                placeholder = { Text("输入命令") },
                                enabled = terminal.running,
                                keyboardOptions = KeyboardOptions(imeAction = ImeAction.Send),
                                keyboardActions = KeyboardActions(
                                    onSend = {
                                        if (terminal.running && input.isNotEmpty()) {
                                            viewModel.sendTerminal(input)
                                            input = ""
                                        }
                                    },
                                ),
                            )
                            Button(
                                onClick = {
                                    if (input.isNotEmpty()) {
                                        viewModel.sendTerminal(input)
                                        input = ""
                                    }
                                },
                                enabled = terminal.running && input.isNotEmpty(),
                            ) { Text("发送") }
                        }
                        // Dialog windows extend under the gesture bar on some
                        // devices even after the navigation inset padding.
                        Spacer(Modifier.height(24.dp))
                    }
                }
            }
        }
    }
}

/** Full-screen view of one loaded attachment image. */
@Composable
private fun ImagePreview(attachmentId: String, base64: String?, onClose: () -> Unit) {
    Dialog(onDismissRequest = onClose) {
        Surface(
            shape = androidx.compose.foundation.shape.RoundedCornerShape(16.dp),
        ) {
            Column(
                Modifier.padding(DshSpace.md),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(DshSpace.sm),
            ) {
                val bitmap = remember(attachmentId, base64) {
                    base64?.let {
                        runCatching {
                            val bytes = Base64.decode(it, Base64.DEFAULT)
                            BitmapFactory.decodeByteArray(bytes, 0, bytes.size)?.asImageBitmap()
                        }.getOrNull()
                    }
                }
                if (bitmap != null) {
                    Image(
                        bitmap = bitmap,
                        contentDescription = "图片",
                        contentScale = ContentScale.Fit,
                        modifier = Modifier.heightIn(max = 560.dp),
                    )
                } else {
                    CircularProgressIndicator()
                }
                TextButton(onClick = onClose) { Text("关闭") }
            }
        }
    }
}

/** One staged attachment row above the composer. */
@Composable
private fun DraftRow(label: String, onRemove: () -> Unit) {
    Row(
        Modifier.fillMaxWidth(),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(DshSpace.xs),
    ) {
        Text(
            label,
            style = MaterialTheme.typography.labelSmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.weight(1f),
        )
        IconButton(onClick = onRemove, modifier = Modifier.size(28.dp)) {
            Icon(Icons.Default.Close, contentDescription = "移除附件", modifier = Modifier.size(16.dp))
        }
    }
}

/** Read the display name the document provider exposes for `uri`. */
private fun displayName(context: Context, uri: Uri): String? = runCatching {
    context.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { cursor ->
        if (cursor.moveToFirst()) cursor.getString(0) else null
    }
}.getOrNull()

private fun ChatItem.key(): String = when (this) {
    is ChatMessage -> "m:$id"
    is ToolNode -> "t:$callId"
    is ContextNode -> "c:$id"
}
