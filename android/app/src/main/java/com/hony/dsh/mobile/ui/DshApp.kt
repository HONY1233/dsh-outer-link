package com.hony.dsh.mobile.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.hony.dsh.mobile.ConnectionService
import com.hony.dsh.mobile.core.model.pairing.ComputerBook
import com.hony.dsh.mobile.core.model.pairing.PairedComputer
import com.hony.dsh.mobile.core.model.pairing.PairingInvite
import com.hony.dsh.mobile.core.net.e2ee.E2ee
import com.hony.dsh.mobile.core.net.pairing.StatusResult
import com.hony.dsh.mobile.data.ConversationController
import com.hony.dsh.mobile.data.LanDiscovery
import com.hony.dsh.mobile.data.NetworkWatcher
import com.hony.dsh.mobile.data.PairingRepository
import com.hony.dsh.mobile.data.SessionsController
import kotlinx.coroutines.launch

private sealed interface Screen {
    data object Home : Screen
    data object Pair : Screen
    data object Scan : Screen
    data class Sessions(val computerId: String) : Screen
    data class Conversation(val computerId: String, val sessionId: String, val title: String) : Screen
}

/**
 * 应用根：电脑列表 ⇄ 添加电脑 ⇄ 扫码。
 *
 * 状态都放在这一层，下面的屏幕只做展示与回调；配对/探测这类耗时动作统一走
 * [rememberCoroutineScope]，避免旋转屏幕时丢结果。
 */
@Composable
fun DshApp(
    repo: PairingRepository,
    deviceName: String,
    openTarget: Pair<String, String>? = null,
    onOpenTargetConsumed: () -> Unit = {},
) {
    val appContext = LocalContext.current.applicationContext
    var book by remember { mutableStateOf(repo.book()) }
    var screen by remember { mutableStateOf<Screen>(Screen.Home) }
    var pairText by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf<String?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var status by remember { mutableStateOf<StatusResult?>(null) }
    var refreshTick by remember { mutableStateOf(0) }
    val scope = rememberCoroutineScope()

    LaunchedEffect(book.activeId, refreshTick) {
        val active = repo.book().active
        if (active == null) {
            status = null
            return@LaunchedEffect
        }
        status = null
        status = repo.checkStatus(active)
        book = repo.book()
    }

    // 从通知点进来：直接落到对应的会话。
    LaunchedEffect(openTarget) {
        val target = openTarget ?: return@LaunchedEffect
        if (repo.book().computers.any { it.id == target.first }) {
            repo.setActive(target.first)
            book = repo.book()
            status = null
            screen = Screen.Conversation(target.first, target.second, "")
        }
        onOpenTargetConsumed()
    }

    fun pairWith(block: suspend () -> PairingRepository.PairAttempt, label: String) {
        if (busy != null) return
        error = null
        busy = label
        scope.launch {
            when (val result = block()) {
                is PairingRepository.PairAttempt.Success -> {
                    busy = null
                    ConnectionService.start(appContext)
                    book = repo.book()
                    pairText = ""
                    refreshTick++
                    screen = Screen.Home
                }
                is PairingRepository.PairAttempt.Failed -> {
                    busy = null
                    error = result.message
                }
            }
        }
    }

    BackHandler(enabled = screen !is Screen.Home) {
        screen = when (val current = screen) {
            is Screen.Conversation -> Screen.Sessions(current.computerId)
            else -> Screen.Home
        }
    }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .safeDrawingPadding(),
    ) {
        when (val current = screen) {
        Screen.Home -> HomeScreen(
            book = book,
            status = status,
            busy = busy,
            onAdd = { screen = Screen.Pair },
            onOpenSessions = { computer ->
                if (computer.id != book.activeId) {
                    repo.setActive(computer.id)
                    book = repo.book()
                }
                screen = Screen.Sessions(computer.id)
            },
            onSelect = { computer ->
                if (computer.id != book.activeId) {
                    repo.setActive(computer.id)
                    book = repo.book()
                }
                refreshTick++
            },
            onRename = { computer, name ->
                repo.rename(computer.id, name.trim().ifBlank { computer.name })
                book = repo.book()
            },
            onDelete = { computer ->
                repo.delete(computer.id)
                book = repo.book()
                refreshTick++
            },
        )

        Screen.Pair -> PairScreen(
            initialText = pairText,
            onTextChange = { pairText = it },
            busy = busy,
            error = error,
            onDismissError = { error = null },
            onBack = { screen = Screen.Home },
            onScan = { screen = Screen.Scan },
            onPairCode = { pairWith({ repo.pair(it, deviceName) }, "正在配对…（会依次尝试二维码里的线路）") },
            onPairWithoutScan = { address ->
                pairWith({ repo.pairWithoutScan(address, deviceName) }, "正在寻找电脑并配对…")
            },
        )

        Screen.Scan -> QrScanScreen(
            onBack = { screen = Screen.Pair },
            onScanned = { value ->
                pairText = value
                screen = Screen.Pair
            },
        )

        is Screen.Sessions -> {
            val computer = book.computers.firstOrNull { it.id == current.computerId }
            val deviceKey = remember(current.computerId) {
                computer?.let { runCatching { E2ee.decodeB64Url(it.deviceKey) }.getOrNull() }
            }
            if (computer == null || deviceKey == null) {
                BrokenCredential(onBack = { screen = Screen.Home })
            } else {
                val controller = remember(current.computerId) { SessionsController(computer, deviceKey) }
                val sessionState by controller.state.collectAsStateWithLifecycle()
                val sessionScope = rememberCoroutineScope()
                val sessionNetwork = remember { NetworkWatcher(appContext) }
                DisposableEffect(controller) {
                    controller.start(sessionScope)
                    sessionNetwork.start { controller.reconnect() }
                    onDispose {
                        sessionNetwork.stop()
                        controller.stop()
                    }
                }
                SessionsScreen(
                    computerName = computer.name,
                    state = sessionState,
                    onBack = { screen = Screen.Home },
                    onRefresh = controller::refresh,
                    onRetry = controller::retry,
                    onOpen = { row ->
                        screen = Screen.Conversation(computer.id, row.sessionId, row.title)
                    },
                )
            }
        }

        is Screen.Conversation -> {
            val computer = book.computers.firstOrNull { it.id == current.computerId }
            val deviceKey = remember(current.computerId) {
                computer?.let { runCatching { E2ee.decodeB64Url(it.deviceKey) }.getOrNull() }
            }
            if (computer == null || deviceKey == null) {
                BrokenCredential(onBack = { screen = Screen.Home })
            } else {
                val controller = remember(current.computerId, current.sessionId) {
                    ConversationController(computer, current.sessionId, deviceKey)
                }
                val conversationState by controller.state.collectAsStateWithLifecycle()
                val conversationScope = rememberCoroutineScope()
                val conversationNetwork = remember { NetworkWatcher(appContext) }
                DisposableEffect(controller) {
                    controller.start(conversationScope)
                    conversationNetwork.start { controller.reconnect() }
                    onDispose {
                        conversationNetwork.stop()
                        controller.stop()
                    }
                }
                ConversationScreen(
                    computerName = computer.name,
                    fallbackTitle = current.title,
                    state = conversationState,
                    onBack = { screen = Screen.Sessions(computer.id) },
                    onSend = controller::send,
                    onLoadMore = controller::loadMore,
                    onDismissError = controller::dismissError,
                    onAllow = { controller.respondApproval("allowed-once") },
                    onReject = { controller.respondApproval("rejected") },
                    onAnswer = controller::respondQuestion,
                    onDismissInteractionError = controller::dismissInteractionError,
                )
            }
        }
        }
    }
}

@Composable
private fun BrokenCredential(onBack: () -> Unit) {
    Column(
        modifier = Modifier
            .fillMaxSize()
            .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Text(text = "这台电脑的凭据已损坏，请回到首页删除后重新扫码配对")
        TextButton(onClick = onBack) { Text("返回首页") }
    }
}

@Composable
private fun HomeScreen(
    book: ComputerBook,
    status: StatusResult?,
    busy: String?,
    onAdd: () -> Unit,
    onOpenSessions: (PairedComputer) -> Unit,
    onSelect: (PairedComputer) -> Unit,
    onRename: (PairedComputer, String) -> Unit,
    onDelete: (PairedComputer) -> Unit,
) {
    var renaming by remember { mutableStateOf<PairedComputer?>(null) }
    var renameText by remember { mutableStateOf("") }
    var deleting by remember { mutableStateOf<PairedComputer?>(null) }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Text(text = "DSH", fontSize = 28.sp, fontWeight = FontWeight.Bold)
        Text(
            text = "已配对的电脑（${book.computers.size}）",
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )

        if (book.computers.isEmpty()) {
            Card(modifier = Modifier.fillMaxWidth()) {
                Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text("还没有连接任何电脑")
                    Text(
                        text = "在电脑上打开 DSH 面板，用手机扫那张配对二维码；同一 Wi-Fi 下也可以免扫码添加。",
                        fontSize = 13.sp,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
            }
        } else {
            Column(
                modifier = Modifier
                    .weight(1f)
                    .verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                book.computers.forEach { computer ->
                    val isActive = computer.id == book.activeId
                    Card(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clickable { onSelect(computer) },
                    ) {
                        Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                Column {
                                    Text(text = computer.name, fontWeight = FontWeight.SemiBold)
                                    Text(
                                        text = buildString {
                                            append(computer.instanceId)
                                            if (computer.hostPlatform.isNotBlank()) append(" · ${computer.hostPlatform}")
                                            append(" · ${computer.urls.size} 条线路")
                                        },
                                        fontSize = 12.sp,
                                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                                    )
                                }
                                if (isActive) {
                                    StatusChip(status = status, checking = status == null && busy == null)
                                }
                            }
                            if (isActive && status is StatusResult.Unreachable) {
                                Text(
                                    text = statusLabel(status),
                                    fontSize = 12.sp,
                                    color = MaterialTheme.colorScheme.error,
                                )
                            }
                            Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                                TextButton(onClick = {
                                    renameText = computer.name
                                    renaming = computer
                                }) { Text("改名") }
                                TextButton(onClick = { deleting = computer }) {
                                    Text("删除", color = MaterialTheme.colorScheme.error)
                                }
                            }
                        }
                    }
                }
            }
        }

        book.active?.let { active ->
            Button(onClick = { onOpenSessions(active) }, modifier = Modifier.fillMaxWidth()) {
                Text("打开「${active.name}」的会话")
            }
        }
        Button(onClick = onAdd, modifier = Modifier.fillMaxWidth()) {
            Text("添加电脑")
        }
        Card(modifier = Modifier.fillMaxWidth()) {
            Column(
                modifier = Modifier.padding(12.dp),
                verticalArrangement = Arrangement.spacedBy(4.dp),
            ) {
                Text(text = "锁屏也能收到审批", fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
                Text(
                    text = "若系统限制了后台运行：请在系统设置里允许 DSH 后台活动、关闭电池优化；部分厂商还需在「自启动」里放行。",
                    fontSize = 12.sp,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
        }
        if (busy != null) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                CircularProgressIndicator(modifier = Modifier.size(16.dp), strokeWidth = 2.dp)
                Text(text = busy, fontSize = 13.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
    }

    renaming?.let { computer ->
        AlertDialog(
            onDismissRequest = { renaming = null },
            title = { Text("给这台电脑改名") },
            text = {
                OutlinedTextField(
                    value = renameText,
                    onValueChange = { renameText = it },
                    label = { Text("名称") },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth(),
                )
            },
            confirmButton = {
                TextButton(onClick = {
                    onRename(computer, renameText)
                    renaming = null
                }) { Text("保存") }
            },
            dismissButton = { TextButton(onClick = { renaming = null }) { Text("取消") } },
        )
    }

    deleting?.let { computer ->
        AlertDialog(
            onDismissRequest = { deleting = null },
            title = { Text("删除这台电脑？") },
            text = { Text("会删除本机保存的凭据「${computer.name}」；电脑端要重新扫码才能再连。") },
            confirmButton = {
                TextButton(onClick = {
                    onDelete(computer)
                    deleting = null
                }) { Text("删除", color = MaterialTheme.colorScheme.error) }
            },
            dismissButton = { TextButton(onClick = { deleting = null }) { Text("取消") } },
        )
    }
}

@Composable
private fun PairScreen(
    initialText: String,
    onTextChange: (String) -> Unit,
    busy: String?,
    error: String?,
    onDismissError: () -> Unit,
    onBack: () -> Unit,
    onScan: () -> Unit,
    onPairCode: (String) -> Unit,
    onPairWithoutScan: (String) -> Unit,
) {
    val context = LocalContext.current
    val clipboard = LocalClipboardManager.current
    val discovery = remember { LanDiscovery(context) }
    val found = remember { mutableStateMapOf<String, LanDiscovery.Found>() }
    var discoveryError by remember { mutableStateOf<String?>(null) }
    var manualAddress by remember { mutableStateOf("") }

    fun startDiscovery() {
        found.clear()
        discoveryError = null
        discovery.start(
            onFound = { item -> found[item.baseUrl] = item },
            onError = { message -> discoveryError = message },
        )
    }

    DisposableEffect(Unit) {
        startDiscovery()
        onDispose { discovery.stop() }
    }

    val parsed = remember(initialText) {
        initialText.takeIf { it.isNotBlank() }?.let { runCatching { PairingInvite.parse(it) } }
    }
    val disabled = busy != null

    Column(
        modifier = Modifier
            .fillMaxSize()
            .padding(16.dp)
            .verticalScroll(rememberScrollState()),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            TextButton(onClick = onBack) { Text("返回") }
            Text(text = "添加电脑", fontSize = 22.sp, fontWeight = FontWeight.Bold)
        }

        if (busy != null) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                CircularProgressIndicator(modifier = Modifier.size(18.dp), strokeWidth = 2.dp)
                Text(text = busy, fontSize = 13.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }

        OutlinedButton(onClick = onScan, enabled = !disabled, modifier = Modifier.fillMaxWidth()) {
            Text("扫码配对")
        }

        OutlinedTextField(
            value = initialText,
            onValueChange = onTextChange,
            label = { Text("二维码内容（dshpair://…）") },
            minLines = 2,
            maxLines = 4,
            modifier = Modifier.fillMaxWidth(),
        )
        when {
            parsed == null && initialText.isNotBlank() -> Text(
                text = "还没认出有效的配对码",
                fontSize = 12.sp,
                color = MaterialTheme.colorScheme.error,
            )
            parsed != null && parsed.isSuccess -> {
                val payload = parsed.getOrThrow()
                Text(
                    text = "已识别：${payload.name.ifBlank { payload.instanceId }} · ${payload.instanceId} · ${payload.dialUrls().size} 条线路",
                    fontSize = 12.sp,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
            parsed != null && parsed.isFailure -> Text(
                text = parsed.exceptionOrNull()?.message.orEmpty(),
                fontSize = 12.sp,
                color = MaterialTheme.colorScheme.error,
            )
        }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            OutlinedButton(
                onClick = {
                    clipboard.getText()?.text?.let(onTextChange)
                },
                enabled = !disabled,
            ) { Text("粘贴") }
            Button(
                onClick = { onPairCode(initialText) },
                enabled = !disabled && initialText.isNotBlank(),
            ) { Text("配对") }
        }

        HorizontalDivider()

        Text(text = "同一 Wi-Fi 免扫码", fontWeight = FontWeight.SemiBold)
        Text(
            text = "电脑面板需要开着「允许局域网配对」。搜索不到时，直接扫码或用下面的手动地址。",
            fontSize = 12.sp,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        if (found.isEmpty()) {
            Text(
                text = discoveryError ?: "正在搜索同一 Wi-Fi 下的电脑…",
                fontSize = 12.sp,
                color = if (discoveryError != null) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurfaceVariant,
            )
        } else {
            found.values.forEach { item ->
                Card(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clickable(enabled = !disabled && item.supportsZeroTouch) {
                            onPairWithoutScan(item.baseUrl)
                        },
                ) {
                    Column(modifier = Modifier.padding(12.dp)) {
                        Text(text = item.name, fontWeight = FontWeight.Medium)
                        Text(
                            text = if (item.supportsZeroTouch) item.baseUrl else "${item.baseUrl} · 未开启免扫码，请用扫码",
                            fontSize = 12.sp,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                }
            }
        }
        TextButton(onClick = { startDiscovery() }, enabled = !disabled) { Text("重新搜索") }

        HorizontalDivider()

        Text(text = "手动输入电脑地址", fontWeight = FontWeight.SemiBold)
        Text(
            text = "填电脑的局域网 IP 与端口（默认 51887，端口被占用时电脑会自动换，以面板显示为准）。",
            fontSize = 12.sp,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        OutlinedTextField(
            value = manualAddress,
            onValueChange = { manualAddress = it },
            label = { Text("IP:端口 或 http://地址") },
            singleLine = true,
            modifier = Modifier.fillMaxWidth(),
        )
        Button(
            onClick = { onPairWithoutScan(manualAddress) },
            enabled = !disabled && manualAddress.isNotBlank(),
        ) { Text("连接这台电脑") }

        Spacer(modifier = Modifier.height(8.dp))
    }

    error?.let { message ->
        AlertDialog(
            onDismissRequest = onDismissError,
            title = { Text("配对没有完成") },
            text = { Text(message) },
            confirmButton = { TextButton(onClick = onDismissError) { Text("知道了") } },
        )
    }
}

@Composable
private fun StatusChip(status: StatusResult?, checking: Boolean) {
    val (text, color) = when {
        checking -> "检查中" to MaterialTheme.colorScheme.secondary
        status is StatusResult.Ok -> "已连接" to Color(0xFF2E7D32)
        status is StatusResult.Unauthorized -> "需重新配对" to MaterialTheme.colorScheme.error
        status is StatusResult.Unreachable -> "离线" to Color(0xFF8D6E63)
        else -> "未检查" to MaterialTheme.colorScheme.outline
    }
    Surface(color = color.copy(alpha = 0.12f), shape = RoundedCornerShape(50)) {
        Text(
            text = text,
            color = color,
            fontSize = 12.sp,
            modifier = Modifier.padding(horizontal = 10.dp, vertical = 4.dp),
        )
    }
}

private fun statusLabel(status: StatusResult): String = when (status) {
    is StatusResult.Ok -> "已连接：${status.url}"
    is StatusResult.Unauthorized -> when (status.code) {
        "device-revoked" -> "这台电脑已解绑本机，请重新扫码"
        "device-expired" -> "授权已过期，请重新扫码"
        else -> "凭据无效（${status.code}），请重新配对"
    }
    is StatusResult.Unreachable -> "离线：${status.reason}"
}
