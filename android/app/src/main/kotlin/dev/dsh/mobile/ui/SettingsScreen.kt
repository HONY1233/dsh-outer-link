package dev.dsh.mobile.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Switch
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
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import dev.dsh.mobile.AppViewModel
import dev.dsh.mobile.core.design.DshSpace
import dev.dsh.mobile.core.design.ErrorBanner
import dev.dsh.mobile.core.design.MetaChip
import dev.dsh.mobile.core.model.DeviceRow
import dev.dsh.mobile.data.AppState

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun SettingsScreen(state: AppState, viewModel: AppViewModel, onBack: () -> Unit) {    var confirmRevoke by remember { mutableStateOf<DeviceRow?>(null) }
    var confirmUnpair by remember { mutableStateOf(false) }
    var scopeTarget by remember { mutableStateOf<DeviceRow?>(null) }
    val credentials = state.credentials ?: return
    // Only an admin device may change another device's scope (host-enforced too).
    val canEditScopes = state.devices.firstOrNull { it.current }?.scope == "admin"

    LaunchedEffect(Unit) { viewModel.loadDevices() }

    Scaffold(
        topBar = {
            TopAppBar(
                navigationIcon = {
                    IconButton(onClick = onBack) {
                        Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "返回")
                    }
                },
                title = { Text("设置") },
            )
        },
    ) { padding ->
        LazyColumn(
            Modifier
                .fillMaxSize()
                .padding(padding),
            contentPadding = androidx.compose.foundation.layout.PaddingValues(DshSpace.lg),
            verticalArrangement = Arrangement.spacedBy(DshSpace.md),
        ) {
            item(key = "host") {
                Column(verticalArrangement = Arrangement.spacedBy(DshSpace.xs)) {
                    Text("宿主", style = MaterialTheme.typography.labelLarge)
                    Text(
                        credentials.alias?.takeIf { it.isNotBlank() }
                            ?: credentials.instanceName?.takeIf { it.isNotBlank() }
                            ?: credentials.instanceId,
                        style = MaterialTheme.typography.titleMedium,
                    )
                    Text(
                        credentials.baseUrl,
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
            }

            item(key = "tailnet") {
                Column(verticalArrangement = Arrangement.spacedBy(DshSpace.xs)) {
                    Row(
                        Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Column(Modifier.weight(1f)) {
                            Text("内嵌 Tailnet", style = MaterialTheme.typography.labelLarge)
                            Text(
                                "APK 内置 userspace Tailscale，仅 tailnet 地址走它；不接管整机 VPN。",
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                        }
                        Switch(
                            checked = credentials.tailnetEnabled,
                            onCheckedChange = viewModel::setTailnetEnabled,
                        )
                    }
                    Text(
                        tailnetLabel(state),
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                    if (state.tailnet.waitingForLogin) {
                        TextButton(onClick = viewModel::openTailnetLogin) {
                            Text("打开 Tailscale 登录页")
                        }
                    }
                    if (state.tailnet.error.isNotBlank()) {
                        ErrorBanner(state.tailnet.error)
                    }
                }
            }

            item(key = "devices-title") {
                Text("已配对设备", style = MaterialTheme.typography.labelLarge)
            }

            if (state.devicesError != null) {
                item(key = "devices-error") {
                    ErrorBanner(state.devicesError) { viewModel.loadDevices() }
                }
            }

            items(state.devices, key = { it.deviceId }) { device ->
                DeviceRowItem(
                    device = device,
                    onRevoke = { confirmRevoke = device },
                    onScope = if (canEditScopes && !device.current) {
                        { scopeTarget = device }
                    } else {
                        null
                    },
                )
                HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
            }

            item(key = "unpair") {
                OutlinedButton(
                    onClick = { confirmUnpair = true },
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(top = DshSpace.sm),
                ) {
                    Text("删除这台电脑的配对")
                }
            }
        }
    }

    confirmRevoke?.let { device ->
        AlertDialog(
            onDismissRequest = { confirmRevoke = null },
            title = { Text("撤销设备") },
            text = { Text("「${device.name}」将立即失去访问权限，需要重新配对。") },
            confirmButton = {
                TextButton(onClick = {
                    viewModel.revoke(device.deviceId)
                    confirmRevoke = null
                }) { Text("撤销") }
            },
            dismissButton = {
                TextButton(onClick = { confirmRevoke = null }) { Text("取消") }
            },
        )
    }

    if (confirmUnpair) {
        AlertDialog(
            onDismissRequest = { confirmUnpair = false },
            title = { Text("删除这台电脑？") },
            text = { Text("本机保存的当前电脑凭据会被删除；还有其它电脑时会自动切换过去。之后可重新扫码或粘贴配对串。") },
            confirmButton = {
                TextButton(onClick = {
                    confirmUnpair = false
                    viewModel.unpair()
                }) { Text("断开") }
            },
            dismissButton = {
                TextButton(onClick = { confirmUnpair = false }) { Text("取消") }
            },
        )
    }

    scopeTarget?.let { device ->
        AlertDialog(
            onDismissRequest = { scopeTarget = null },
            title = { Text("「${device.name.ifBlank { "未命名设备" }}」的权限") },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(DshSpace.xs)) {
                    ScopeOption("viewer", "只读", "查看会话与消息，不能发送、中断或作答", device.scope) {
                        viewModel.setScope(device.deviceId, "viewer")
                        scopeTarget = null
                    }
                    ScopeOption("operator", "操作员", "可发送消息、中断回合、审批与作答", device.scope) {
                        viewModel.setScope(device.deviceId, "operator")
                        scopeTarget = null
                    }
                    ScopeOption("admin", "管理员", "额外可管理设备；宿主保留新建会话与终端类能力", device.scope) {
                        viewModel.setScope(device.deviceId, "admin")
                        scopeTarget = null
                    }
                }
            },
            confirmButton = {
                TextButton(onClick = { scopeTarget = null }) { Text("关闭") }
            },
        )
    }
}

@Composable
private fun ScopeOption(
    scope: String,
    label: String,
    description: String,
    current: String,
    onPick: () -> Unit,
) {
    val selected = scope == current
    TextButton(
        onClick = onPick,
        enabled = !selected,
        modifier = Modifier.fillMaxWidth(),
    ) {
        Column(
            Modifier.fillMaxWidth(),
            horizontalAlignment = Alignment.Start,
            verticalArrangement = Arrangement.spacedBy(2.dp),
        ) {
            Text(
                if (selected) "$label（当前）" else label,
                style = MaterialTheme.typography.titleSmall,
            )
            Text(
                description,
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
    }
}

@Composable
private fun DeviceRowItem(device: DeviceRow, onRevoke: () -> Unit, onScope: (() -> Unit)?) {
    Column(
        Modifier
            .fillMaxWidth()
            .padding(vertical = DshSpace.sm),
        verticalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(DshSpace.sm)) {
            Text(
                device.name.ifBlank { "未命名设备" },
                style = MaterialTheme.typography.titleMedium,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.weight(1f),
            )
            if (device.current) MetaChip("本机")
            MetaChip(device.scope)
        }
        Text(
            listOfNotNull(device.platform, device.model).joinToString(" · ").ifBlank { "—" },
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.SpaceBetween) {
            Text(
                "最近活跃：" + relativeTime(device.lastSeenAt),
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.weight(1f),
            )
            if (onScope != null) {
                TextButton(
                    onClick = onScope,
                    contentPadding = androidx.compose.foundation.layout.PaddingValues(horizontal = DshSpace.sm),
                ) { Text("权限") }
            }
            TextButton(
                onClick = onRevoke,
                contentPadding = androidx.compose.foundation.layout.PaddingValues(horizontal = DshSpace.sm),
            ) {
                Text(if (device.current) "断开" else "撤销")
            }
        }
    }
}

private fun tailnetLabel(state: AppState): String = when (state.tailnet.state) {
    "running" -> "Tailnet 已连接" + state.tailnet.ip.takeIf { it.isNotBlank() }?.let { " · $it" }.orEmpty()
    "login" -> "等待浏览器登录授权…"
    "starting" -> "正在启动 Tailnet…"
    "error" -> "Tailnet 启动失败"
    else -> "未启用；线路里填宿主 100.x 地址后自动走它"
}
