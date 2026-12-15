package dev.dsh.mobile.ui

import android.content.Intent
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import dev.dsh.mobile.AppViewModel
import dev.dsh.mobile.FlutterMainActivity
import dev.dsh.mobile.core.design.DshSpace
import dev.dsh.mobile.core.design.ErrorBanner
import dev.dsh.mobile.core.design.MetaChip
import dev.dsh.mobile.data.AppState
import dev.dsh.mobile.data.LanDiscovery

@Composable
fun PairScreen(
    state: AppState,
    viewModel: AppViewModel,
    initialPairUri: String?,
    adding: Boolean = false,
) {
    var uri by rememberSaveable { mutableStateOf(initialPairUri.orEmpty()) }
    var baseUrl by rememberSaveable { mutableStateOf("") }
    var scanning by rememberSaveable { mutableStateOf(false) }
    val context = LocalContext.current
    val lanDiscovery = remember { LanDiscovery(context) }
    var discovering by remember { mutableStateOf(false) }
    var lanHosts by remember { mutableStateOf<List<LanDiscovery.Host>>(emptyList()) }
    var lanError by remember { mutableStateOf<String?>(null) }
    var lanNotice by remember { mutableStateOf<String?>(null) }

    DisposableEffect(Unit) {
        onDispose { lanDiscovery.stop() }
    }

    LaunchedEffect(initialPairUri) {
        if (!initialPairUri.isNullOrBlank() && state.credentials == null && !state.pairing) {
            viewModel.pair(initialPairUri, baseUrl)
        }
    }

    if (scanning) {
        QrScannerScreen(
            onScanned = { raw ->
                scanning = false
                uri = raw
                viewModel.pair(raw, baseUrl)
            },
            onClose = { scanning = false },
        )
        return
    }

    Column(
        Modifier
            .fillMaxSize()
            .systemBarsPadding()
            .imePadding()
            .verticalScroll(rememberScrollState())
            .padding(DshSpace.xl),
        verticalArrangement = Arrangement.spacedBy(DshSpace.md),
    ) {
        if (adding) {
            OutlinedButton(
                onClick = { viewModel.cancelAddHost() },
                enabled = !state.pairing,
                modifier = Modifier
                    .fillMaxWidth()
                    .height(44.dp),
            ) { Text("返回，不添加") }
        }
        Text(if (adding) "连接另一台电脑" else "连接 DeepSeek Harness", style = MaterialTheme.typography.titleLarge)
        Text(
            "在宿主上生成一次性配对串，粘贴到这里。串里的票据 120 秒内有效，用掉即作废。",
            style = MaterialTheme.typography.bodyMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )

        OutlinedButton(
            onClick = {
                if (discovering) {
                    lanDiscovery.stop()
                    discovering = false
                }
                scanning = true
            },
            enabled = !state.pairing,
            modifier = Modifier
                .fillMaxWidth()
                .height(48.dp),
        ) { Text("扫码配对") }

        OutlinedTextField(
            value = uri,
            onValueChange = { uri = it },
            label = { Text("配对串 dshpair://…") },
            placeholder = { Text("dshpair://v1?data=…") },
            minLines = 3,
            maxLines = 6,
            modifier = Modifier.fillMaxWidth(),
        )

        OutlinedTextField(
            value = baseUrl,
            onValueChange = { baseUrl = it },
            label = { Text("宿主地址（可选）") },
            placeholder = { Text("http://192.168.1.20:3090") },
            singleLine = true,
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri),
            supportingText = { Text("配对串没带地址，或手机访问不到那个地址时填写。") },
            modifier = Modifier.fillMaxWidth(),
        )

        OutlinedButton(
            onClick = {
                if (discovering) {
                    lanDiscovery.stop()
                    discovering = false
                } else {
                    lanError = null
                    lanNotice = null
                    lanHosts = emptyList()
                    discovering = true
                    lanDiscovery.start(
                        onUpdate = { lanHosts = it },
                        onError = {
                            lanError = it
                            discovering = false
                        },
                    )
                }
            },
            enabled = !state.pairing,
            modifier = Modifier
                .fillMaxWidth()
                .height(48.dp),
        ) {
            if (discovering) {
                CircularProgressIndicator(Modifier.size(18.dp), strokeWidth = 2.dp)
                Text("  正在搜索，点此停止")
            } else {
                Text("发现局域网宿主")
            }
        }

        lanError?.let { ErrorBanner(it) }
        if (lanNotice != null) {
            Text(
                lanNotice.orEmpty(),
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.primary,
            )
        }
        if (discovering) {
            Text(
                "手机和电脑需在同一局域网，宿主需绑定局域网地址（监听 127.0.0.1 时不会广播）。",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
        lanHosts.forEach { host ->
            LanHostCard(host) {
                baseUrl = host.baseUrl
                lanNotice = "已填入 ${host.baseUrl}，仍需扫描或粘贴配对串。"
                lanDiscovery.stop()
                discovering = false
            }
        }

        if (state.pairError != null) {
            ErrorBanner(state.pairError)
        }

        Button(
            onClick = { viewModel.pair(uri, baseUrl) },
            enabled = !state.pairing && uri.isNotBlank(),
            modifier = Modifier
                .fillMaxWidth()
                .height(48.dp),
        ) {
            if (state.pairing) {
                CircularProgressIndicator(
                    modifier = Modifier.size(18.dp),
                    strokeWidth = 2.dp,
                    color = MaterialTheme.colorScheme.onPrimary,
                )
                Text("  配对中…")
            } else {
                Text("配对")
            }
        }

        OutlinedButton(
            onClick = {
                context.startActivity(Intent(context, FlutterMainActivity::class.java))
            },
            modifier = Modifier.fillMaxWidth(),
        ) { Text("Flutter 预览（M2a）") }

        Column(
            Modifier
                .fillMaxWidth()
                .padding(top = DshSpace.lg),
            verticalArrangement = Arrangement.spacedBy(DshSpace.xs),
        ) {
            Text("在宿主上签发配对串", style = MaterialTheme.typography.labelLarge)
            Text(
                "cd /path/to/dsh-mobile\nnode tools/pair.mjs new --instance dev4001 --url http://<宿主地址>:3090",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            Text(
                "把输出的 dshpair:// 串粘贴到上面，或直接在手机上点开二维码内容。",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
    }
}

@Composable
private fun LanHostCard(host: LanDiscovery.Host, onClick: () -> Unit) {
    Card(Modifier.fillMaxWidth()) {
        Column(
            Modifier
                .fillMaxWidth()
                .clickable(onClick = onClick)
                .padding(DshSpace.md),
            verticalArrangement = Arrangement.spacedBy(DshSpace.xs),
        ) {
            Text(host.name, style = MaterialTheme.typography.titleMedium)
            Text(
                host.baseUrl,
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            if (host.instanceId != null) {
                MetaChip(host.instanceId)
            }
        }
    }
}
