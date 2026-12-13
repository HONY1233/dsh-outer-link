package dev.dsh.mobile.core.tailnet

import android.content.Context
import android.content.Intent
import android.net.Uri
import dev.dsh.mobile.tailnet.tailnet.Node
import dev.dsh.mobile.tailnet.tailnet.Tailnet
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import org.json.JSONObject
import java.io.File

/**
 * Owns the embedded tsnet node.
 *
 * The node is a userspace Tailscale client (no VpnService, no root) exposing a
 * loopback SOCKS5 listener. Only requests whose origin is a tailnet address are
 * sent through it; the rest of the phone keeps its normal network.
 *
 * State lives in `filesDir/tailnet` and must not be cleared, or the node joins
 * again as a new machine.
 */
class TailnetClient(private val context: Context) {
    data class Status(
        val state: String = "stopped",
        val loginUrl: String = "",
        val ip: String = "",
        val hostname: String = "",
        val proxy: String = "",
        val error: String = "",
    ) {
        val running: Boolean get() = state == "running"
        val waitingForLogin: Boolean get() = state == "login"
    }

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val _status = MutableStateFlow(Status())
    val status: StateFlow<Status> = _status.asStateFlow()

    @Volatile
    private var node: Node? = null
    private var pollJob: Job? = null

    /** SOCKS5 port on 127.0.0.1, or null while stopped. */
    val socksPort: Int?
        get() {
            val proxy = _status.value.proxy
            val index = proxy.lastIndexOf(':')
            if (index <= 0) return null
            return proxy.substring(index + 1).toIntOrNull()
        }

    /** Start the node. A running node is left untouched. */
    @Synchronized
    fun start(authKey: String = "", hostname: String = HOSTNAME) {
        if (node != null) return
        val dir = File(context.filesDir, "tailnet").apply { mkdirs() }
        val name = hostname.trim().ifEmpty { HOSTNAME }
        val created = runCatching {
            Tailnet.start(dir.absolutePath, name, authKey.trim())
        }.getOrElse { error ->
            _status.value = Status(state = "error", error = error.message ?: "Tailnet 启动失败")
            return
        }
        node = created
        _status.value = Status(
            state = "starting",
            proxy = created.proxyAddr(),
        )
        poll(created)
    }

    private fun poll(created: Node) {
        pollJob?.cancel()
        pollJob = scope.launch {
            while (isActive) {
                val parsed = runCatching { parse(created.statusJSON()) }
                    .getOrElse { Status(state = "error", error = "状态读取失败") }
                _status.value = parsed
                if (parsed.state == "running" || parsed.state == "error" || parsed.state == "closed") {
                    break
                }
                delay(1_000)
            }
        }
    }

    /** Stop the node; the next start reuses the saved identity. */
    @Synchronized
    fun stop() {
        pollJob?.cancel()
        pollJob = null
        node?.let { current ->
            node = null
            runCatching { current.close() }
        }
        _status.value = Status(state = "stopped")
    }

    /** Open the interactive approval page in the browser. */
    fun openLoginUrl() {
        val url = _status.value.loginUrl
        if (url.isBlank()) return
        val intent = Intent(Intent.ACTION_VIEW, Uri.parse(url))
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        runCatching { context.startActivity(intent) }
    }

    private fun parse(raw: String): Status {
        val json = JSONObject(raw)
        return Status(
            state = json.optString("state", "starting"),
            loginUrl = json.optString("loginUrl"),
            ip = json.optString("ip"),
            hostname = json.optString("hostname"),
            proxy = json.optString("proxy"),
            error = json.optString("error"),
        )
    }

    private companion object {
        /** Shown in the tailnet admin console; matches the host-side docs. */
        const val HOSTNAME = "dsh-android"
    }
}
