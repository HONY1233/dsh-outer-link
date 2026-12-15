package dev.dsh.mobile.ui

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.Search
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import dev.dsh.mobile.AppViewModel
import dev.dsh.mobile.core.design.DshSpace
import dev.dsh.mobile.core.design.EmptyState
import dev.dsh.mobile.core.design.ErrorBanner
import dev.dsh.mobile.core.design.MetaChip
import dev.dsh.mobile.core.model.SessionRow
import dev.dsh.mobile.core.model.Workspace
import dev.dsh.mobile.data.AppState
import dev.dsh.mobile.data.GitState
import dev.dsh.mobile.data.HostRow
import dev.dsh.mobile.data.WorkspaceBrowserState
import kotlinx.coroutines.delay

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun SessionsScreen(state: AppState, viewModel: AppViewModel, onSettings: () -> Unit) {
    LaunchedEffect(Unit) {
        if (state.sessions.isEmpty()) viewModel.refreshSessions()
    }
    var searching by remember { mutableStateOf(false) }
    var query by remember { mutableStateOf("") }
    var renaming by remember { mutableStateOf<SessionRow?>(null) }
    var choosingWorkspace by remember { mutableStateOf(false) }
    var showWorkspaceList by remember { mutableStateOf(false) }
    var showHosts by remember { mutableStateOf(false) }
    var renamingHost by remember { mutableStateOf<HostRow?>(null) }
    var deletingHost by remember { mutableStateOf<HostRow?>(null) }
    LaunchedEffect(query) {
        if (query.isBlank()) {
            viewModel.clearSearch()
        } else {
            delay(350)
            viewModel.searchSessions(query)
        }
    }

    Scaffold(
        topBar = {
            TopAppBar(
                title = {
                    Column(Modifier.clickable { showHosts = true }) {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Text(
                                state.credentials?.let {
                                    it.alias?.takeIf { alias -> alias.isNotBlank() }
                                        ?: it.instanceName?.takeIf { name -> name.isNotBlank() }
                                        ?: "DeepSeek Harness"
                                } ?: "DeepSeek Harness",
                                style = MaterialTheme.typography.titleLarge,
                            )
                            if (state.hosts.size > 1) {
                                Text(
                                    " · ${state.hosts.size} 台",
                                    style = MaterialTheme.typography.labelMedium,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                                )
                            }
                        }
                        state.credentials?.baseUrl?.let { url ->
                            Text(
                                url,
                                style = MaterialTheme.typography.labelSmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                            )
                        }
                    }
                },
                actions = {
                    IconButton(onClick = {
                        searching = !searching
                        if (!searching) {
                            query = ""
                            viewModel.clearSearch()
                        }
                    }) {
                        Icon(
                            if (searching) Icons.Default.Close else Icons.Default.Search,
                            contentDescription = if (searching) "关闭搜索" else "搜索",
                        )
                    }
                    if (state.myScope == "admin") {
                        IconButton(
                            onClick = {
                                viewModel.refreshWorkspaces()
                                choosingWorkspace = true
                            },
                            enabled = !state.creatingSession,
                        ) {
                            if (state.creatingSession) {
                                CircularProgressIndicator(Modifier.size(18.dp), strokeWidth = 2.dp)
                            } else {
                                Icon(Icons.Default.Add, contentDescription = "新建会话")
                            }
                        }
                    }
                    IconButton(onClick = {
                        viewModel.refreshWorkspaces()
                        showWorkspaceList = true
                    }) {
                        Text("文件", style = MaterialTheme.typography.labelMedium)
                    }
                    IconButton(onClick = { viewModel.refreshSessions() }) {
                        Icon(Icons.Default.Refresh, contentDescription = "刷新")
                    }
                    IconButton(onClick = onSettings) {
                        Icon(Icons.Default.Settings, contentDescription = "设置")
                    }
                },
            )
        },
    ) { padding ->
        Column(
            Modifier
                .fillMaxSize()
                .padding(padding),
        ) {
            if (state.createSessionError != null) {
                Box(Modifier.padding(horizontal = DshSpace.lg, vertical = DshSpace.xs)) {
                    ErrorBanner(state.createSessionError) { viewModel.createSession() }
                }
            }

            if (state.sessionsError != null) {
                Box(Modifier.padding(horizontal = DshSpace.lg, vertical = DshSpace.xs)) {
                    ErrorBanner(state.sessionsError) { viewModel.refreshSessions() }
                }
            }

            if (searching) {
                OutlinedTextField(
                    value = query,
                    onValueChange = { query = it },
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(horizontal = DshSpace.lg, vertical = DshSpace.sm),
                    singleLine = true,
                    placeholder = { Text("搜索消息内容") },
                )
            }

            if (searching && query.isNotBlank()) {
                val search = state.search
                when {
                    search.error != null -> Box(
                        Modifier.padding(horizontal = DshSpace.lg, vertical = DshSpace.xs),
                    ) { ErrorBanner(search.error) { viewModel.searchSessions(query) } }

                    search.loading && search.items.isEmpty() -> Box(
                        Modifier.fillMaxSize(),
                        contentAlignment = Alignment.Center,
                    ) { CircularProgressIndicator() }

                    search.items.isEmpty() -> Box(
                        Modifier.fillMaxSize(),
                        contentAlignment = Alignment.Center,
                    ) { EmptyState("没有匹配的消息", "换个关键词再试一次。") }

                    else -> LazyColumn(Modifier.fillMaxSize()) {
                        val byId = state.sessions.associateBy { it.sessionId }
                        items(search.items, key = { it.sessionId }) { hit ->
                            val title = byId[hit.sessionId]?.title?.ifBlank { "未命名会话" }
                                ?: "会话 ${hit.sessionId}"
                            SearchHitItem(title, hit.snippet) {
                                byId[hit.sessionId]?.let { viewModel.openSession(it) }
                                    ?: viewModel.openSessionById(hit.sessionId)
                            }
                            HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
                        }
                    }
                }
            } else when {
                state.sessionsLoading && state.sessions.isEmpty() -> Box(
                    Modifier.fillMaxSize(),
                    contentAlignment = Alignment.Center,
                ) { CircularProgressIndicator() }

                state.sessions.isEmpty() -> Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                    EmptyState("还没有会话", "在 DeepSeek Harness 里新建一个会话，或在桌面端先聊一句。")
                }

                else -> LazyColumn(Modifier.fillMaxSize()) {
                    items(state.sessions, key = { it.sessionId }) { row ->
                        SessionRowItem(
                            row = row,
                            onClick = { viewModel.openSession(row) },
                            onLongClick = { renaming = row },
                        )
                        HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
                    }
                }
            }
        }
    }

    renaming?.let { row ->
        RenameSessionDialog(
            initial = row.title,
            onDismiss = { renaming = null },
            onConfirm = { title ->
                viewModel.renameSession(row.sessionId, title)
                renaming = null
            },
        )
    }

    if (choosingWorkspace) {
        AlertDialog(
            onDismissRequest = { choosingWorkspace = false },
            title = { Text("新建会话") },
            text = {
                WorkspaceChoiceList(
                    state = state,
                    onPick = { workspace ->
                        viewModel.createSessionIn(workspace?.workspaceId)
                        choosingWorkspace = false
                    },
                )
            },
            confirmButton = {
                TextButton(onClick = {
                    viewModel.createSessionIn(null)
                    choosingWorkspace = false
                }) { Text("默认目录") }
            },
            dismissButton = { TextButton(onClick = { choosingWorkspace = false }) { Text("取消") } },
        )
    }

    if (showWorkspaceList) {
        AlertDialog(
            onDismissRequest = { showWorkspaceList = false },
            title = { Text("工作区") },
            text = {
                WorkspaceChoiceList(
                    state = state,
                    onPick = { workspace ->
                        if (workspace != null) viewModel.openWorkspace(workspace)
                        showWorkspaceList = false
                    },
                )
            },
            confirmButton = { TextButton(onClick = { showWorkspaceList = false }) { Text("关闭") } },
        )
    }

    if (state.browser.workspaceId != null) {
        WorkspaceBrowserDialog(
            browser = state.browser,
            git = state.git,
            onClose = {
                viewModel.closeWorkspaceBrowser()
                viewModel.clearGit()
            },
            onOpen = { path -> viewModel.browseWorkspace(path) },
            onUp = { parentPath(state.browser.path)?.let { viewModel.browseWorkspace(it) } },
            onOpenFile = { path -> viewModel.openWorkspaceFile(path) },
            onCloseFile = { viewModel.closeWorkspaceFile() },
            onLoadGit = {
                state.browser.workspaceId?.let { viewModel.loadGit(it) }
            },
            onLoadDiff = { path, staged ->
                state.browser.workspaceId?.let { viewModel.loadGitDiff(it, path, staged) }
            },
            onClearGit = { viewModel.clearGit() },
        )
    }

    if (showHosts) {
        AlertDialog(
            onDismissRequest = { showHosts = false },
            title = { Text("已配对的电脑") },
            text = {
                Column(
                    Modifier
                        .heightIn(max = 420.dp)
                        .verticalScroll(rememberScrollState()),
                ) {
                    state.hosts.forEach { host ->
                        Row(
                            Modifier.fillMaxWidth(),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Column(
                                Modifier
                                    .weight(1f)
                                    .clickable(enabled = !host.current) {
                                        viewModel.switchHost(host.deviceId)
                                        showHosts = false
                                    }
                                    .padding(vertical = DshSpace.sm),
                            ) {
                                Text(
                                    if (host.current) "${host.label} · 当前" else host.label,
                                    style = MaterialTheme.typography.bodyLarge,
                                )
                                Text(
                                    host.baseUrl,
                                    style = MaterialTheme.typography.labelSmall,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis,
                                )
                            }
                            TextButton(onClick = { renamingHost = host }) { Text("改名") }
                            TextButton(onClick = { deletingHost = host }) { Text("删除") }
                        }
                    }
                    HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
                    OutlinedButton(
                        onClick = {
                            viewModel.beginAddHost()
                            showHosts = false
                        },
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(top = DshSpace.sm),
                    ) { Text("添加电脑") }
                }
            },
            confirmButton = { TextButton(onClick = { showHosts = false }) { Text("关闭") } },
        )
    }

    renamingHost?.let { host ->
        var alias by remember(host.deviceId) { mutableStateOf(host.label) }
        AlertDialog(
            onDismissRequest = { renamingHost = null },
            title = { Text("电脑名称") },
            text = {
                OutlinedTextField(
                    value = alias,
                    onValueChange = { alias = it },
                    label = { Text("只保存在这台手机") },
                    singleLine = true,
                )
            },
            confirmButton = {
                TextButton(onClick = {
                    viewModel.renameHost(host.deviceId, alias)
                    renamingHost = null
                }) { Text("保存") }
            },
            dismissButton = { TextButton(onClick = { renamingHost = null }) { Text("取消") } },
        )
    }

    deletingHost?.let { host ->
        AlertDialog(
            onDismissRequest = { deletingHost = null },
            title = { Text("删除「${host.label}」？") },
            text = {
                Text(
                    if (host.current) {
                        "这台手机将不再连接该电脑，设备凭据从本机删除。电脑端仍可在设备列表里撤销它。"
                    } else {
                        "仅从这台手机删除该电脑的配对。"
                    },
                )
            },
            confirmButton = {
                TextButton(onClick = {
                    viewModel.forgetHost(host.deviceId)
                    deletingHost = null
                }) { Text("删除") }
            },
            dismissButton = { TextButton(onClick = { deletingHost = null }) { Text("取消") } },
        )
    }
}

/** Expandable workspace list used by both the create and browse dialogs. */
@Composable
private fun WorkspaceChoiceList(state: AppState, onPick: (Workspace?) -> Unit) {
    when {
        state.workspacesLoading && state.workspaces.isEmpty() -> Box(
            Modifier.fillMaxWidth().padding(DshSpace.md),
            contentAlignment = Alignment.Center,
        ) { CircularProgressIndicator(Modifier.size(20.dp), strokeWidth = 2.dp) }

        state.workspacesError != null -> Text(
            state.workspacesError,
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.error,
        )

        state.workspaces.isEmpty() -> Text(
            "宿主没有注册工作区，只能使用默认目录。",
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )

        else -> Column(
            Modifier
                .heightIn(max = 420.dp)
                .verticalScroll(rememberScrollState()),
        ) {
            state.workspaces.forEach { workspace ->
                Column(
                    Modifier
                        .fillMaxWidth()
                        .clickable { onPick(workspace) }
                        .padding(vertical = DshSpace.sm),
                ) {
                    Text(workspace.title.ifBlank { workspace.path }, style = MaterialTheme.typography.bodyLarge)
                    Text(
                        workspace.path,
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
            }
        }
    }
}

/** Read-only file browser over one workspace, plus a text-file viewer. */
@Composable
private fun WorkspaceBrowserDialog(
    browser: WorkspaceBrowserState,
    git: GitState,
    onClose: () -> Unit,
    onOpen: (String) -> Unit,
    onUp: () -> Unit,
    onOpenFile: (String) -> Unit,
    onCloseFile: () -> Unit,
    onLoadGit: () -> Unit,
    onLoadDiff: (String, Boolean) -> Unit,
    onClearGit: () -> Unit,
) {
    var showGit by remember { mutableStateOf(false) }
    var showDiff by remember { mutableStateOf(false) }
    Dialog(onDismissRequest = onClose, properties = DialogProperties(usePlatformDefaultWidth = false)) {
        Surface(Modifier.fillMaxSize()) {
            Column(Modifier.fillMaxSize().padding(DshSpace.md)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    IconButton(onClick = onClose) { Icon(Icons.Default.Close, contentDescription = "关闭") }
                    Column(Modifier.weight(1f)) {
                        Text(browser.title.ifBlank { "工作区" }, style = MaterialTheme.typography.titleMedium)
                        Text(
                            "/" + browser.path,
                            style = MaterialTheme.typography.labelSmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                    }
                    if (browser.path.isNotEmpty()) {
                        TextButton(onClick = onUp) { Text("上一级") }
                    }
                    TextButton(onClick = {
                        showGit = true
                        onLoadGit()
                    }) { Text("Git") }
                }
                HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
                when {
                    browser.loading -> Box(
                        Modifier.fillMaxSize(),
                        contentAlignment = Alignment.Center,
                    ) { CircularProgressIndicator() }

                    browser.error != null -> Box(Modifier.padding(DshSpace.md)) {
                        ErrorBanner(browser.error) { onOpen(browser.path) }
                    }

                    browser.entries.isEmpty() -> Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                        Text("空目录", color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }

                    else -> LazyColumn(Modifier.fillMaxSize()) {
                        items(browser.entries, key = { it.name }) { entry ->
                            val child = joinPath(browser.path, entry.name)
                            Row(
                                Modifier
                                    .fillMaxWidth()
                                    .clickable {
                                        if (entry.type == "directory") onOpen(child) else onOpenFile(child)
                                    }
                                    .padding(horizontal = DshSpace.sm, vertical = DshSpace.sm),
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                Text(
                                    if (entry.type == "directory") "📁" else "📄",
                                    modifier = Modifier.padding(end = DshSpace.sm),
                                )
                                Text(
                                    entry.name,
                                    style = MaterialTheme.typography.bodyMedium,
                                    modifier = Modifier.weight(1f),
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis,
                                )
                                entry.size?.let {
                                    Text(
                                        "${it / 1024} KB",
                                        style = MaterialTheme.typography.labelSmall,
                                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                                    )
                                }
                            }
                            HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
                        }
                        if (browser.truncated) {
                            item(key = "truncated") {
                                Text(
                                    "只显示前 300 个条目",
                                    style = MaterialTheme.typography.labelSmall,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                                    modifier = Modifier.padding(DshSpace.sm),
                                )
                            }
                        }
                    }
                }
            }
        }
    }

    val file = browser.file
    if (file != null) {
        Dialog(onDismissRequest = onCloseFile) {
            Surface {
                Column(Modifier.padding(DshSpace.md), verticalArrangement = Arrangement.spacedBy(DshSpace.xs)) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Text(
                            file.path,
                            style = MaterialTheme.typography.titleSmall,
                            modifier = Modifier.weight(1f),
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                        TextButton(onClick = {
                            showDiff = true
                            onLoadDiff(file.path, false)
                        }) { Text("差异") }
                        TextButton(onClick = { onCloseFile() }) { Text("关闭") }
                    }
                    when {
                        file.loading -> CircularProgressIndicator()
                        file.error != null -> Text(
                            file.error,
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.error,
                        )

                        else -> Text(
                            file.text.ifEmpty { "（空文件）" },
                            style = MaterialTheme.typography.bodySmall.copy(fontFamily = FontFamily.Monospace),
                            modifier = Modifier
                                .heightIn(max = 480.dp)
                                .verticalScroll(rememberScrollState()),
                        )
                    }
                    if (!file.loading && file.error == null && !file.eof) {
                        Text(
                            "只显示前 1000 行",
                            style = MaterialTheme.typography.labelSmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                }
            }
        }
    }

    if (showGit) {
        GitDialog(
            git = git,
            onClose = {
                showGit = false
                onClearGit()
            },
        )
    }

    if (showDiff) {
        GitDiffDialog(
            git = git,
            onClose = {
                showDiff = false
                onClearGit()
            },
            onRetry = {
                val path = git.diffPath.ifBlank { browser.file?.path.orEmpty() }
                if (path.isNotEmpty()) onLoadDiff(path, git.diffStaged)
            },
            onLoadDiff = onLoadDiff,
        )
    }
}

/** Read-only Git summary: branch, working-tree counts, and recent commits. */
@Composable
private fun GitDialog(git: GitState, onClose: () -> Unit) {
    val summary = git.summary
    AlertDialog(
        onDismissRequest = onClose,
        title = { Text("Git") },
        text = {
            Column(
                Modifier
                    .heightIn(max = 480.dp)
                    .verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(DshSpace.xs),
            ) {
                when {
                    git.loading -> CircularProgressIndicator(Modifier.size(20.dp), strokeWidth = 2.dp)

                    git.error != null -> Text(
                        git.error,
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.error,
                    )

                    summary == null -> Text(
                        "尚未加载",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )

                    !summary.isRepo -> Text(
                        "这个工作区不是 Git 仓库。",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )

                    else -> {
                        Text(
                            if (summary.detached) {
                                "HEAD 分离于 ${summary.head.orEmpty().take(8)}"
                            } else {
                                "分支 ${summary.branch ?: "（未知）"}"
                            },
                            style = MaterialTheme.typography.bodyLarge,
                        )
                        if (summary.upstream != null) {
                            val ahead = summary.ahead ?: 0
                            val behind = summary.behind ?: 0
                            Text(
                                "上游 ${summary.upstream} · 领先 $ahead / 落后 $behind",
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                        }
                        val counts = summary.counts
                        Text(
                            "已暂存 ${counts.staged} · 未暂存 ${counts.unstaged} · " +
                                "未跟踪 ${counts.untracked} · 冲突 ${counts.conflicted}",
                            style = MaterialTheme.typography.bodySmall,
                        )
                        if (counts.conflicted > 0) {
                            Text(
                                "存在未解决的冲突，提交前需要先处理。",
                                style = MaterialTheme.typography.labelSmall,
                                color = MaterialTheme.colorScheme.error,
                            )
                        }
                        if (git.log?.items?.isNotEmpty() == true) {
                            HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
                            Text("最近提交", style = MaterialTheme.typography.titleSmall)
                            git.log.items.forEach { commit ->
                                Column(Modifier.padding(vertical = 2.dp)) {
                                    Text(
                                        commit.subject.ifBlank { "（无提交信息）" },
                                        style = MaterialTheme.typography.bodySmall,
                                        maxLines = 2,
                                        overflow = TextOverflow.Ellipsis,
                                    )
                                    Text(
                                        "${commit.shortHash} · ${commit.author}",
                                        style = MaterialTheme.typography.labelSmall,
                                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                                    )
                                }
                            }
                        }
                        if (summary.truncated) {
                            Text(
                                "状态输出已截断，只显示前一部分。",
                                style = MaterialTheme.typography.labelSmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                        }
                    }
                }
            }
        },
        confirmButton = { TextButton(onClick = onClose) { Text("关闭") } },
    )
}

/** Bounded staged or unstaged diff for one file; opened from the file viewer. */
@Composable
private fun GitDiffDialog(
    git: GitState,
    onClose: () -> Unit,
    onRetry: () -> Unit,
    onLoadDiff: (String, Boolean) -> Unit,
) {
    val diff = git.diff
    Dialog(onDismissRequest = onClose, properties = DialogProperties(usePlatformDefaultWidth = false)) {
        Surface(Modifier.fillMaxSize()) {
            Column(Modifier.fillMaxSize().padding(DshSpace.md)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    IconButton(onClick = onClose) { Icon(Icons.Default.Close, contentDescription = "关闭") }
                    Text(
                        "差异 · ${git.diffPath}",
                        style = MaterialTheme.typography.titleSmall,
                        modifier = Modifier.weight(1f),
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
                Row(
                    Modifier.padding(horizontal = DshSpace.sm, vertical = DshSpace.xs),
                    horizontalArrangement = Arrangement.spacedBy(DshSpace.sm),
                ) {
                    val selectable = git.diffPath.isNotEmpty() && !git.diffLoading
                    FilterChip(
                        selected = !git.diffStaged,
                        onClick = { if (git.diffStaged) onLoadDiff(git.diffPath, false) },
                        label = { Text("未暂存") },
                        enabled = selectable,
                    )
                    FilterChip(
                        selected = git.diffStaged,
                        onClick = { if (!git.diffStaged) onLoadDiff(git.diffPath, true) },
                        label = { Text("已暂存") },
                        enabled = selectable,
                    )
                }
                HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
                when {
                    git.diffLoading -> Box(
                        Modifier.fillMaxSize(),
                        contentAlignment = Alignment.Center,
                    ) { CircularProgressIndicator() }

                    git.diffError != null -> Box(Modifier.padding(DshSpace.md)) {
                        ErrorBanner(git.diffError) { onRetry() }
                    }

                    diff == null -> Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                        Text("尚未加载", color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }

                    !diff.isRepo -> Box(Modifier.padding(DshSpace.md)) {
                        Text("这个工作区不是 Git 仓库。")
                    }

                    diff.text.isEmpty() -> Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                        Text(
                            if (git.diffStaged) "没有已暂存的改动" else "没有未暂存的改动",
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }

                    else -> Text(
                        diff.text,
                        style = MaterialTheme.typography.bodySmall.copy(fontFamily = FontFamily.Monospace),
                        modifier = Modifier
                            .fillMaxSize()
                            .verticalScroll(rememberScrollState()),
                    )
                }
                if (diff?.truncated == true) {
                    Text(
                        "差异已截断。",
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
            }
        }
    }
}

private fun joinPath(base: String, name: String): String = if (base.isEmpty()) name else "$base/$name"

private fun parentPath(path: String): String? = when {
    path.isEmpty() -> null
    '/' !in path -> ""
    else -> path.substringBeforeLast('/')
}

@Composable
private fun SearchHitItem(title: String, snippet: String, onClick: () -> Unit) {
    Column(
        Modifier
            .fillMaxWidth()
            .clickable(onClick = onClick)
            .padding(horizontal = DshSpace.lg, vertical = DshSpace.md),
        verticalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        Text(
            title,
            style = MaterialTheme.typography.titleSmall,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
        if (snippet.isNotBlank()) {
            Text(
                snippet,
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                maxLines = 3,
                overflow = TextOverflow.Ellipsis,
            )
        }
    }
}

@Composable
private fun RenameSessionDialog(
    initial: String,
    onDismiss: () -> Unit,
    onConfirm: (String) -> Unit,
) {
    var title by remember { mutableStateOf(initial) }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("重命名会话") },
        text = {
            OutlinedTextField(
                value = title,
                onValueChange = { title = it },
                singleLine = true,
                label = { Text("标题") },
            )
        },
        confirmButton = {
            TextButton(
                onClick = { if (title.isNotBlank()) onConfirm(title.trim()) },
                enabled = title.isNotBlank(),
            ) { Text("保存") }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("取消") } },
    )
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun SessionRowItem(row: SessionRow, onClick: () -> Unit, onLongClick: () -> Unit) {
    Column(
        Modifier
            .fillMaxWidth()
            .combinedClickable(onClick = onClick, onLongClick = onLongClick)
            .padding(horizontal = DshSpace.lg, vertical = DshSpace.md),
        verticalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        Text(
            text = row.title.ifBlank { if (row.blank) "空白会话" else "未命名会话" },
            style = MaterialTheme.typography.titleMedium,
            maxLines = 2,
            overflow = TextOverflow.Ellipsis,
        )
        row.cwd?.takeIf { it.isNotBlank() }?.let {
            Text(
                it,
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
        Row(
            horizontalArrangement = Arrangement.spacedBy(DshSpace.sm),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(
                relativeTime(row.updatedAt),
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            row.agentPreset?.let { MetaChip(it) }
            if (row.running) MetaChip("运行中")
        }
    }
}
