package dev.dsh.mobile.data

import android.os.Build
import dev.dsh.mobile.core.model.AgentPresetInfo
import dev.dsh.mobile.core.model.ApprovalResolvedEvent
import dev.dsh.mobile.core.model.ApprovalRequestedEvent
import dev.dsh.mobile.core.model.AssistantChunkEvent
import dev.dsh.mobile.core.model.AssistantMessageEvent
import dev.dsh.mobile.core.model.BaselineEvent
import dev.dsh.mobile.core.model.ChatItem
import dev.dsh.mobile.core.model.ChatMessage
import dev.dsh.mobile.core.model.ContextEvent
import dev.dsh.mobile.core.model.ContextNode
import dev.dsh.mobile.core.model.Credentials
import dev.dsh.mobile.core.model.DeviceRow
import dev.dsh.mobile.core.model.GitDiff
import dev.dsh.mobile.core.model.GitLog
import dev.dsh.mobile.core.model.GitSummary
import dev.dsh.mobile.core.model.HeartbeatEvent
import dev.dsh.mobile.core.model.ImageAttachmentRef
import dev.dsh.mobile.core.model.Line
import dev.dsh.mobile.core.model.Lines
import dev.dsh.mobile.core.model.ModelGroup
import dev.dsh.mobile.core.model.ModelSelection
import dev.dsh.mobile.core.model.PendingInteraction
import dev.dsh.mobile.core.model.PluginContentResponse
import dev.dsh.mobile.core.model.PluginDeliverableFile
import dev.dsh.mobile.core.model.PluginGroupInfo
import dev.dsh.mobile.core.model.PluginInfo
import dev.dsh.mobile.core.model.PromptContent
import dev.dsh.mobile.core.model.QuestionAnswerItem
import dev.dsh.mobile.core.model.QuestionRequestedEvent
import dev.dsh.mobile.core.model.QuestionResolvedEvent
import dev.dsh.mobile.core.model.ResyncRequiredEvent
import dev.dsh.mobile.core.model.SessionRow
import dev.dsh.mobile.core.model.SessionSearchItem
import dev.dsh.mobile.core.model.SessionStatsResponse
import dev.dsh.mobile.core.model.SseEvent
import dev.dsh.mobile.core.model.StreamErrorEvent
import dev.dsh.mobile.core.model.Terminal
import dev.dsh.mobile.core.model.ToolCallEvent
import dev.dsh.mobile.core.model.ToolNode
import dev.dsh.mobile.core.model.ToolResultEvent
import dev.dsh.mobile.core.model.ToolUpdateEvent
import dev.dsh.mobile.core.model.TurnEndEvent
import dev.dsh.mobile.core.model.TurnStartEvent
import dev.dsh.mobile.core.model.UserMessageEvent
import dev.dsh.mobile.core.model.Workspace
import dev.dsh.mobile.core.model.WorkspaceEntry
import dev.dsh.mobile.core.model.WorkspaceFilePage
import dev.dsh.mobile.core.model.WorkspaceListing
import dev.dsh.mobile.core.net.ApiException
import dev.dsh.mobile.core.net.DshApi
import dev.dsh.mobile.core.net.P2pClient
import dev.dsh.mobile.core.tailnet.TailnetClient
import okhttp3.OkHttpClient
import java.net.InetSocketAddress
import java.net.Proxy
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicLong
import dev.dsh.mobile.core.net.E2ee
import dev.dsh.mobile.core.net.PairingUri
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeout
import kotlinx.coroutines.withTimeoutOrNull
import java.util.UUID

/** Logical HTTP origin used only behind the P2P proxy; the tunnel forwards paths. */
private const val TUNNEL_ORIGIN = "http://dsh-tunnel.local"

/** Everything the UI renders. */
data class AppState(
    val credentials: Credentials? = null,
    val pairing: Boolean = false,
    val pairError: String? = null,
    val sessions: List<SessionRow> = emptyList(),
    /** Archived sessions, fetched separately so the main list stays short. */
    val archivedSessions: List<SessionRow> = emptyList(),
    val sessionsLoading: Boolean = false,
    val sessionsError: String? = null,
    val session: ConversationState? = null,
    val devices: List<DeviceRow> = emptyList(),
    val devicesLoading: Boolean = false,
    val devicesError: String? = null,
    /** Scope of this device as last reported by the host; gates admin-only actions. */
    val myScope: String = "operator",
    val creatingSession: Boolean = false,
    val createSessionError: String? = null,
    /** Host Agent preset roster ("modes") for blank sessions. */
    val agentPresets: List<AgentPresetInfo> = emptyList(),
    val agentPresetsLoading: Boolean = false,
    val agentPresetsError: String? = null,
    val agentPresetsUnavailable: Boolean = false,
    val selectingAgentPreset: Boolean = false,
    /** Reachable origins for this host; `current` marks the active one. */
    val transports: List<TransportRow> = emptyList(),
    /** Lines the host publishes at runtime (Cloudflare); never persisted. */
    val hostLines: List<Line> = emptyList(),
    /** Opt-in desktop Web UI origin for the experimental plugin-panel viewer. */
    val webUiUrl: String = "",
    val transportProbing: Boolean = false,
    val transportError: String? = null,
    /** Latest WebRTC data-channel probe against the current origin. */
    val p2p: P2pStatus = P2pStatus(),
    /** Result of tunnelling real v2 HTTP/SSE through the data channel. */
    val p2pTunnel: P2pTunnelStatus = P2pTunnelStatus(),
    /** Persistent P2P route state; enabled flag lives on credentials. */
    val p2pLine: P2pLineStatus = P2pLineStatus(),
    /** Embedded tsnet node state; the enabled flag lives on credentials. */
    val tailnet: TailnetStatus = TailnetStatus(),
    /** Host content search over this device's visible sessions. */
    val search: SessionSearchState = SessionSearchState(),
    /** Session id being renamed, for the inline dialog spinner. */
    val renamingSession: String? = null,
    val renameError: String? = null,
    /** Workspaces registered on this host; loaded with the session list. */
    val workspaces: List<Workspace> = emptyList(),
    val workspacesLoading: Boolean = false,
    val workspacesError: String? = null,
    /** Installed plugins reported by the host; loaded on demand. */
    val plugins: List<PluginInfo> = emptyList(),
    /** Grouped plugin inventory (gateway / official / self-installed). */
    val pluginGroups: List<PluginGroupInfo> = emptyList(),
    val pluginsLoading: Boolean = false,
    val pluginsError: String? = null,
    /** Host lacks the plugin manager service; show a compatibility state. */
    val pluginsUnavailable: Boolean = false,
    val pluginTogglingId: String? = null,
    /** Read-only workspace browser; `browser.workspaceId == null` means closed. */
    val browser: WorkspaceBrowserState = WorkspaceBrowserState(),
    /** Read-only Git view for the workspace the browser has open. */
    val git: GitState = GitState(),
    /** Decoded history images keyed by attachment id. */
    val attachmentImages: Map<String, String> = emptyMap(),
    val attachmentErrors: Map<String, String> = emptyMap(),
    /** Every paired host, most recently used first. */
    val hosts: List<HostRow> = emptyList(),
    /** True while the pair screen is adding a host beside the current one. */
    val addingHost: Boolean = false,
) {
    /** Derived signal/mode summary for the left drawer host card. */
    val connection: ConnectionSummary get() = connectionSummary(this)
}

/** One paired host row for the switcher. */
data class HostRow(
    val deviceId: String,
    val label: String,
    val baseUrl: String,
    val instanceId: String,
    val current: Boolean,
    val lastUsedAt: Long = 0,
)

/** One workspace directory listing, optionally with one open text file. */
data class WorkspaceBrowserState(
    val workspaceId: String? = null,
    val title: String = "",
    val path: String = "",
    val entries: List<WorkspaceEntry> = emptyList(),
    val loading: Boolean = false,
    val error: String? = null,
    val truncated: Boolean = false,
    val file: WorkspaceFileState? = null,
)

/** One workspace's Git summary plus recent history; loaded on demand. */
data class GitState(
    val workspaceId: String? = null,
    val summary: GitSummary? = null,
    val log: GitLog? = null,
    val loading: Boolean = false,
    val error: String? = null,
    /** Latest bounded diff for one path, if the user asked for it. */
    val diff: GitDiff? = null,
    val diffPath: String = "",
    val diffStaged: Boolean = false,
    val diffLoading: Boolean = false,
    val diffError: String? = null,
)

/** One readonly text file page shown over the browser. */
data class WorkspaceFileState(
    val path: String,
    val text: String = "",
    val loading: Boolean = false,
    val error: String? = null,
    val eof: Boolean = true,
    val offset: Int = 0,
    val bytes: Long = 0,
)

/** Sidebar content search; `items` are message hits, not local metadata. */
data class SessionSearchState(
    val query: String = "",
    val items: List<SessionSearchItem> = emptyList(),
    val loading: Boolean = false,
    val error: String? = null,
    val hasMore: Boolean = false,
)

/** What the settings screen shows for the embedded tailnet. */
data class TailnetStatus(
    val state: String = "stopped",
    val loginUrl: String = "",
    val ip: String = "",
    val hostname: String = "",
    val error: String = "",
) {
    val running: Boolean get() = state == "running"
    val waitingForLogin: Boolean get() = state == "login"
}

data class P2pLineStatus(
    val starting: Boolean = false,
    val active: Boolean = false,
    val localUrl: String? = null,
    val error: String? = null,
)

data class P2pTunnelStatus(
    val probing: Boolean = false,
    val target: String? = null,
    val healthMs: Long? = null,
    val sessions: Int? = null,
    val sseFrames: Int? = null,
    val error: String? = null,
) {
    val ok: Boolean get() = error == null && healthMs != null
}

data class P2pStatus(
    val probing: Boolean = false,
    val connected: Boolean = false,
    val latencyMs: Long? = null,
    val channel: String? = null,
    val url: String? = null,
    val error: String? = null,
)

/** One candidate origin plus the latest probe result, if any. */
data class TransportRow(
    val url: String,
    val current: Boolean,
    val reachable: Boolean? = null,
    val latencyMs: Long? = null,
    val error: String? = null,
    val name: String = "",
    val transport: String = "http",
    val source: String = "user",
) {
    /** Host-published lines cannot be edited or reordered on the phone. */
    val readOnly: Boolean get() = source == "host"
}

/** Derived connection mode and signal for the drawer host card. */
data class ConnectionSummary(
    val mode: String = "offline",
    val label: String = "未连接",
    val signal: Int = 0,
    val latencyMs: Long? = null,
    val connected: Boolean = false,
)

/** Classify the active path and derive a 0..4 signal bar count. */
internal fun connectionSummary(state: AppState): ConnectionSummary {
    val credentials = state.credentials ?: return ConnectionSummary()
    val current = state.transports.firstOrNull { it.current }
    val session = state.session
    val p2pActive = credentials.tunnelEnabled && state.p2pLine.active
    val connected = when {
        session != null -> session.connected
        current != null && current.reachable == false -> false
        else -> true
    }
    if (!connected) return ConnectionSummary()
    val latency = when {
        p2pActive -> state.p2p.latencyMs ?: state.p2pTunnel.healthMs ?: current?.latencyMs
        else -> current?.latencyMs
    }
    val mode = when {
        p2pActive -> "p2p"
        credentials.tailnetEnabled && state.tailnet.running && isTailnetUrl(credentials.baseUrl) -> "tailnet"
        isLoopbackUrl(credentials.baseUrl) -> "loopback"
        isCloudflareLine(credentials.baseUrl, current) -> "cloudflare"
        isLanUrl(credentials.baseUrl) -> "lan"
        else -> "https"
    }
    val signal = when {
        latency == null -> 3
        latency <= 80 -> 4
        latency <= 200 -> 3
        latency <= 500 -> 2
        else -> 1
    }
    val label = when (mode) {
        "p2p" -> "P2P 直连"
        "tailnet" -> "Tailnet"
        "loopback" -> "本机转发"
        "lan" -> "局域网"
        "cloudflare" -> "Cloudflare"
        else -> "公网 HTTPS"
    }
    return ConnectionSummary(
        mode = mode,
        label = label,
        signal = signal,
        latencyMs = latency,
        connected = true,
    )
}

internal fun isLoopbackUrl(url: String): Boolean {
    val host = runCatching { java.net.URI(url).host }.getOrNull()?.lowercase() ?: return false
    return host == "127.0.0.1" || host == "localhost" || host == "::1" || host == "[::1]"
}

internal fun isTailnetUrl(url: String): Boolean {
    val host = runCatching { java.net.URI(url).host }.getOrNull() ?: return false
    val bare = host.trim('[', ']')
    if (bare.startsWith("fd7a:115c:a1e0:", ignoreCase = true)) return true
    val parts = bare.split('.')
    if (parts.size != 4) return false
    val first = parts[0].toIntOrNull() ?: return false
    val second = parts[1].toIntOrNull() ?: return false
    return first == 100 && second in 64..127
}

private fun isCloudflareLine(url: String, current: TransportRow?): Boolean {
    val host = runCatching { java.net.URI(url).host }.getOrNull()?.lowercase().orEmpty()
    if (host.endsWith(".trycloudflare.com")) return true
    val name = current?.name?.lowercase().orEmpty()
    return current?.source == "host" && (name.contains("cloudflare") || name.contains("tunnel"))
}

private fun isLanUrl(url: String): Boolean {
    val host = runCatching { java.net.URI(url).host }.getOrNull()?.lowercase() ?: return false
    if (host.endsWith(".local")) return true
    val bare = host.trim('[', ']')
    if (bare.startsWith("fe80:") || bare.startsWith("fc") || bare.startsWith("fd")) return true
    val parts = bare.split('.')
    if (parts.size != 4) return false
    val nums = parts.map { it.toIntOrNull() ?: return false }
    return nums[0] == 10 ||
        (nums[0] == 172 && nums[1] in 16..31) ||
        (nums[0] == 192 && nums[1] == 168) ||
        (nums[0] == 169 && nums[1] == 254)
}

data class ConversationState(
    val sessionId: String,
    val title: String,
    val items: List<ChatItem> = emptyList(),
    val outgoing: List<ChatMessage> = emptyList(),
    val draftText: String = "",
    val draftReasoning: String = "",
    val running: Boolean = false,
    val connected: Boolean = false,
    /** A reconnect gap is being backfilled through `/messages?after=`. */
    val repairing: Boolean = false,
    val repairFromSeq: Long = 0,
    val repairTargetSeq: Long = 0,
    val pending: List<PendingInteraction> = emptyList(),
    val lastSeq: Long = 0,
    val oldestSeq: Long? = null,
    val hasMore: Boolean = false,
    val loading: Boolean = true,
    val loadingOlder: Boolean = false,
    val error: String? = null,
    /** Session-local model catalog; loaded when the picker opens. */
    val models: List<ModelGroup> = emptyList(),
    val modelCurrent: ModelSelection? = null,
    val modelsLoading: Boolean = false,
    val modelsError: String? = null,
    val selectingModel: Boolean = false,
    /** Inline images staged for the next prompt, already base64. */
    val draftImages: List<DraftImage> = emptyList(),
    /** Verbatim file receipts staged by the host for the next prompt. */
    val draftFiles: List<DraftFile> = emptyList(),
    val uploading: Boolean = false,
    val uploadError: String? = null,
    /** Host Agent preset ("mode") recorded for this session, when known. */
    val agentPreset: String? = null,
    /** True until the first turn starts; the host only allows mode changes then. */
    val blank: Boolean = false,
    val selectingMode: Boolean = false,
    val modeError: String? = null,
    /** Whole-log statistics and token usage; loaded when the sheet opens. */
    val stats: SessionStatsResponse? = null,
    val statsLoading: Boolean = false,
    val statsError: String? = null,
    /** Session-scoped plugin content for the right drawer. */
    val pluginContent: PluginContentResponse? = null,
    val pluginContentLoading: Boolean = false,
    val pluginContentError: String? = null,
    /** Incremental retained output for expanded background jobs. */
    val jobOutputs: Map<String, JobOutputState> = emptyMap(),
    /** Presented file preview, loaded on demand. */
    val deliverablePreview: PluginDeliverableFile? = null,
    val deliverableLoading: Boolean = false,
    val deliverableError: String? = null,
    /** Parent session when this is a subagent child; null for a root session. */
    val parentSessionId: String? = null,
    /** Subagent mode (`one-shot`, `continuable`, `external`) when opened from the drawer. */
    val subagentMode: String? = null,
    /** The one session terminal this device keeps open; output stays native-side. */
    val terminal: TerminalSession = TerminalSession(),
)

/** One job's retained output page, appended as the user keeps the row open. */
data class JobOutputState(
    val text: String = "",
    val next: Long = 0,
    val lossy: Boolean = false,
    val status: String = "running",
    val loading: Boolean = false,
    val error: String? = null,
)

/**
 * One session terminal as the UI sees it. Output is the accumulated, already
 * ANSI-stripped transcript; the bridge pushes increments separately so a large
 * transcript never inflates every streamed state event.
 */
data class TerminalSession(
    val terminalId: String = "",
    val shell: String = "",
    val cwd: String = "",
    val open: Boolean = false,
    val starting: Boolean = false,
    val running: Boolean = false,
    val exitCode: Int? = null,
    val output: String = "",
    val next: Long = 0,
    val truncated: Boolean = false,
    val hasMore: Boolean = false,
    val error: String? = null,
)

/** Formats the Host accepts as inline images. */
private val IMAGE_MIME_TYPES = setOf("image/png", "image/jpeg", "image/webp", "image/gif")
/** Keep one inline image under the prompt body bound advertised to the Host. */
private const val MAX_INLINE_IMAGE_BYTES = 8 * 1024 * 1024
/** Native terminal transcript cap; the Host already keeps 256 KiB per terminal. */
private const val MAX_TERMINAL_CHARS = 200_000
/** Silence that means the stream is dead (two missed 15 s heartbeats). */
private const val STREAM_SILENCE_MS = 35_000L
/** How often the stream watchdog checks the last-frame clock. */
private const val HEARTBEAT_POLL_MS = 5_000L

/** One image waiting to be sent inline with the next prompt. */
data class DraftImage(
    val mediaType: String,
    val data: String,
    val name: String? = null,
) {
    val bytes: Int get() = data.length / 4 * 3
}

/** A file already staged on the host; only its receipt travels with the prompt. */
data class DraftFile(
    val receiptId: String,
    val name: String,
    val bytes: Long = 0,
)

/** How long unpair waits for the Host to drop the current device credential. */
internal const val HOST_REVOKE_TIMEOUT_MS = 2_500L

/**
 * Run a Host revocation without letting network failure block local unpair.
 * Returns true when the call completed successfully before [timeoutMs].
 */
internal suspend fun bestEffortRevoke(
    timeoutMs: Long,
    block: suspend () -> Unit,
): Boolean = withTimeoutOrNull(timeoutMs) {
    try {
        block()
        true
    } catch (cancelled: CancellationException) {
        throw cancelled
    } catch (_: Exception) {
        false
    }
} ?: false

/**
 * Session truth for the app: history pages plus one reconnecting stream.
 *
 * The stream is the only writer of live state; history pages fill the window
 * and repair gaps after a reconnect. Optimistic user messages carry the same
 * `clientMessageId` the host echoes, so the durable message replaces them.
 */
class SessionRepository(
    initialApi: DshApi,
    private val store: CredentialStore,
    private val p2p: P2pClient? = null,
    private val tailnet: TailnetClient? = null,
    private val openSessions: OpenSessionStore? = null,
) {
    /** Swapped for a proxied client while the P2P route is active. */
    private var api: DshApi = initialApi
    private val directApi: DshApi = initialApi
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val _state = MutableStateFlow(
        store.load()?.let { raw ->
            val credentials = normalizeLines(raw)
            AppState(
                credentials = credentials,
                transports = transportsFor(credentials),
                hosts = hostRows(credentials),
            )
        } ?: AppState(),
    )
    val state: StateFlow<AppState> = _state.asStateFlow()

    private var streamJob: Job? = null
    private var terminalPollJob: Job? = null
    /** Root sessions to return to after opening a subagent child. */
    private val parentStack = ArrayDeque<SessionRow>()
    private val suppressTunnelClose = AtomicBoolean(false)
    private var lastConnectionProbeAt = 0L

    init {
        p2p?.onTunnelClosed = {
            if (!suppressTunnelClose.get() &&
                _state.value.credentials?.tunnelEnabled == true
            ) {
                installApiForActive()
                _state.update {
                    it.copy(p2pLine = P2pLineStatus(error = "P2P 线路已断开，已回退直连"))
                }
                refreshSessions()
                retryTunnelSoon()
            }
        }
        tailnet?.let { client ->
            scope.launch {
                var wasRunning = false
                client.status.collect { status ->
                    _state.update {
                        it.copy(
                            tailnet = TailnetStatus(
                                state = status.state,
                                loginUrl = status.loginUrl,
                                ip = status.ip,
                                hostname = status.hostname,
                                error = status.error,
                            ),
                        )
                    }
                    val enabled = _state.value.credentials?.tailnetEnabled == true
                    if (enabled && status.running && !wasRunning) {
                        installApiForActive()
                        if (_state.value.credentials?.tunnelEnabled != true) autoSelectTransport()
                    } else if (status.running != wasRunning && !status.running) {
                        installApiForActive()
                    }
                    wasRunning = status.running
                }
            }
            _state.value.credentials?.takeIf { it.tailnetEnabled }?.let {
                client.start(hostname = tailnetHostname(it))
            }
        }
    }

    /** One delayed retry after a drop; failures also schedule the next one. */
    private fun retryTunnelSoon() {
        scope.launch {
            delay(10_000)
            val credentials = _state.value.credentials ?: return@launch
            if (!credentials.tunnelEnabled || _state.value.p2pLine.starting) return@launch
            if (p2p?.tunnel != null) return@launch
            ensureTunnel()
        }
    }

    fun start() {
        val credentials = _state.value.credentials ?: return
        if (credentials.tailnetEnabled) tailnet?.start(hostname = tailnetHostname(credentials))
        refreshHostLines()
        if (credentials.tunnelEnabled) ensureTunnel() else autoSelectTransport()
        // A process restart (foreground service relaunch) reopens the session
        // that was open when it died.
        val opened = openSessions?.load()
        if (opened != null && opened.deviceId == credentials.deviceId && _state.value.session == null) {
            openSessionById(opened.sessionId)
        }
    }

    /** Foreground resume and network changes re-check the preferred origin. */
    fun onAppResumed() {
        val credentials = _state.value.credentials
        if (credentials?.tailnetEnabled == true &&
            _state.value.tailnet.state in setOf("error", "stopped")
        ) {
            // A failed node is not retried by itself; restart it on resume.
            tailnet?.stop()
            tailnet?.start(hostname = tailnetHostname(credentials))
        }
        refreshHostLines()
        autoSelectTransport()
    }

    /**
     * A new default network invalidates the ICE path. The local proxy keeps its
     * port but the peer connection is rebuilt (ICE restart lands later).
     */
    fun onNetworkAvailable() {
        val credentials = _state.value.credentials ?: return
        if (credentials.tunnelEnabled) {
            if (_state.value.p2pLine.active) restartTunnel() else ensureTunnel()
            return
        }
        autoSelectTransport()
    }

    private fun restartTunnel() {
        if (_state.value.p2pLine.starting) return
        suppressTunnelClose.set(true)
        p2p?.closeTunnel()
        suppressTunnelClose.set(false)
        api = directApi
        _state.update { it.copy(p2pLine = P2pLineStatus()) }
        ensureTunnel()
    }

    /** Enable/disable the persistent P2P route; persisted on the credential. */
    fun setP2pTunnel(enabled: Boolean) {
        val credentials = _state.value.credentials ?: return
        val next = credentials.copy(
            tunnelEnabled = enabled,
            autoTransport = if (enabled) false else credentials.autoTransport,
        )
        store.save(next)
        if (!enabled) {
            suppressTunnelClose.set(true)
            p2p?.closeTunnel()
            suppressTunnelClose.set(false)
            installApiForActive()
        }
        _state.update {
            it.copy(
                credentials = next,
                p2pLine = P2pLineStatus(),
                p2pTunnel = P2pTunnelStatus(),
            )
        }
        if (enabled) ensureTunnel() else refreshSessions()
    }

    /**
     * Establish the data-channel route and point OkHttp at the loopback proxy.
     * The persisted origin stays the gateway, so a restart can renegotiate.
     */
    private fun ensureTunnel() {
        val credentials = _state.value.credentials ?: return
        if (!credentials.tunnelEnabled) return
        if (_state.value.p2pLine.starting) return
        val client = p2p ?: run {
            _state.update {
                it.copy(p2pLine = P2pLineStatus(error = "P2P 组件不可用"))
            }
            return
        }
        val existing = client.tunnel
        if (existing != null) {
            installTunnelApi(existing.port)
            _state.update {
                it.copy(p2pLine = P2pLineStatus(active = true, localUrl = existing.localUrl))
            }
            refreshSessions()
            return
        }
        scope.launch {
            _state.update { it.copy(p2pLine = P2pLineStatus(starting = true)) }
            val result = runCatching { client.startTunnel(credentials.baseUrl, credentials.credential) }
            result.onSuccess { tunnel ->
                installTunnelApi(tunnel.port)
                // The channel can be open while the HTTP tunnel is unusable
                // (bad proxy request, dead peer). Probe before telling the UI
                // the route is up; otherwise every action fails instead of
                // falling back to the direct line.
                val healthy = runCatching { api.health(credentials.baseUrl) }.isSuccess
                if (!healthy) {
                    suppressTunnelClose.set(true)
                    p2p?.closeTunnel()
                    suppressTunnelClose.set(false)
                    installApiForActive()
                    _state.update {
                        it.copy(
                            p2pLine = P2pLineStatus(
                                error = "P2P 隧道不可用，已回退直连",
                            ),
                        )
                    }
                    refreshSessions()
                    retryTunnelSoon()
                    return@onSuccess
                }
                _state.update {
                    it.copy(
                        p2pLine = P2pLineStatus(active = true, localUrl = tunnel.localUrl),
                    )
                }
                refreshSessions()
            }.onFailure { error ->
                installApiForActive()
                _state.update {
                    it.copy(
                        p2pLine = P2pLineStatus(
                            error = error.message ?: "P2P 线路建立失败",
                        ),
                    )
                }
                refreshSessions()
                retryTunnelSoon()
            }
        }
    }

    private fun installTunnelApi(port: Int) {
        // Bind to the same IPv4 loopback the tunnel listens on; getLoopbackAddress()
        // can resolve to ::1 and the proxy would refuse connections.
        val proxy = Proxy(
            Proxy.Type.HTTP,
            InetSocketAddress("127.0.0.1", port),
        )
        // The data channel carries HTTP requests, not CONNECT tunnels. Give
        // OkHttp a plain-HTTP logical origin so it uses absolute-form proxy
        // requests even when the active line is https:// (Cloudflare); the
        // tunnel only consumes the path and host-side origin.
        api = DshApi(
            OkHttpClient.Builder().proxy(proxy).build(),
            originOverride = TUNNEL_ORIGIN,
        )
    }

    /**
     * Point the API client at whatever the active origin needs: the WebRTC
     * tunnel, the embedded tailnet SOCKS5 listener, or the direct network.
     */
    private fun installApiForActive() {
        val credentials = _state.value.credentials
        if (credentials == null) {
            api = directApi
            return
        }
        if (credentials.tunnelEnabled && p2p?.tunnel != null) return
        api = if (
            credentials.tailnetEnabled &&
            isTailnetOrigin(credentials.baseUrl) &&
            tailnet?.socksPort != null
        ) {
            socksApi(tailnet.socksPort!!)
        } else {
            directApi
        }
    }

    private fun socksApi(port: Int): DshApi = DshApi(
        OkHttpClient.Builder()
            .proxy(Proxy(Proxy.Type.SOCKS, InetSocketAddress("127.0.0.1", port)))
            .build(),
    )

    /** Enable/disable the embedded tailnet node; persisted on the credential. */
    fun setTailnetEnabled(enabled: Boolean) {
        val credentials = _state.value.credentials ?: return
        val next = credentials.copy(tailnetEnabled = enabled)
        store.save(next)
        _state.update {
            it.copy(
                credentials = next,
                tailnet = it.tailnet.copy(error = ""),
            )
        }
        if (enabled) {
            tailnet?.start(hostname = tailnetHostname(next))
        } else {
            tailnet?.stop()
            installApiForActive()
            // The active origin may be a tailnet address that just went away.
            if (isTailnetOrigin(next.baseUrl) && candidateUrls(next).size > 1) {
                autoSelectTransport()
            } else {
                refreshSessions()
            }
        }
    }

    /** Stable node name; the tailnet console shows it in the machine list. */
    private fun tailnetHostname(credentials: Credentials): String {
        val suffix = credentials.deviceId.takeLast(8).filter { it.isLetterOrDigit() }
        return if (suffix.isEmpty()) "dsh-android" else "dsh-phone-$suffix"
    }

    /** Open the interactive tsnet approval page in the browser. */
    fun openTailnetLogin() {
        tailnet?.openLoginUrl()
    }

    /**
     * End-to-end tunnel check: health + signed session list + one SSE frame,
     * all through the local proxy backed by the data channel.
     */
    fun testP2pTunnel() {
        val credentials = _state.value.credentials ?: return
        if (_state.value.p2pTunnel.probing) return
        val target = credentials.baseUrl
        val client = p2p ?: run {
            _state.update {
                it.copy(p2pTunnel = P2pTunnelStatus(target = target, error = "P2P 组件不可用"))
            }
            return
        }
        scope.launch {
            _state.update { it.copy(p2pTunnel = P2pTunnelStatus(probing = true, target = target)) }
            val existing = client.tunnel
            val result = runCatching {
                val tunnel = existing ?: client.startTunnel(target, credentials.credential)
                try {
                    // Exercise the same proxy + HTTP-origin path production
                    // uses, not the loopback origin directly.
                    val proxy = Proxy(
                        Proxy.Type.HTTP,
                        InetSocketAddress("127.0.0.1", tunnel.port),
                    )
                    val direct = DshApi(
                        OkHttpClient.Builder().proxy(proxy).build(),
                        originOverride = TUNNEL_ORIGIN,
                    )
                    val started = System.nanoTime()
                    direct.health(credentials.baseUrl)
                    val healthMs = ((System.nanoTime() - started) / 1_000_000).coerceAtLeast(1)
                    val sessions = direct.sessions(credentials).items
                    var frames = 0
                    sessions.firstOrNull()?.let { row ->
                        withTimeout(8_000) {
                            direct.stream(credentials, row.sessionId).first()
                            frames = 1
                        }
                    }
                    Triple(healthMs, sessions.size, frames)
                } finally {
                    if (existing == null) client.closeTunnel()
                }
            }
            _state.update { current ->
                current.copy(
                    p2pTunnel = result.fold(
                        onSuccess = { (healthMs, sessions, frames) ->
                            P2pTunnelStatus(
                                target = target,
                                healthMs = healthMs,
                                sessions = sessions,
                                sseFrames = frames,
                            )
                        },
                        onFailure = { error ->
                            P2pTunnelStatus(
                                target = target,
                                error = error.message ?: "P2P 隧道失败",
                            )
                        },
                    ),
                )
            }
        }
    }

    /** Open a WebRTC data channel to the gateway at the active origin. */
    fun probeP2p() {
        val credentials = _state.value.credentials ?: return
        val target = credentials.baseUrl
        if (_state.value.p2p.probing) return
        val client = p2p ?: run {
            _state.update { it.copy(p2p = P2pStatus(url = target, error = "P2P 组件不可用")) }
            return
        }
        scope.launch {
            _state.update { it.copy(p2p = P2pStatus(probing = true, url = target)) }
            val result = runCatching { client.probe(target, credentials.credential) }
            _state.update { current ->
                current.copy(
                    p2p = result.fold(
                        onSuccess = { probe ->
                            P2pStatus(
                                connected = true,
                                latencyMs = probe.latencyMs,
                                channel = probe.channel,
                                url = target,
                            )
                        },
                        onFailure = { error ->
                            P2pStatus(url = target, error = error.message ?: "P2P 通道失败")
                        },
                    ),
                )
            }
        }
    }

    fun setAutoTransport(enabled: Boolean) {
        val credentials = _state.value.credentials ?: return
        if (credentials.tunnelEnabled) return
        val next = credentials.copy(autoTransport = enabled)
        store.save(next)
        _state.update { it.copy(credentials = next, transportError = null) }
        if (enabled) autoSelectTransport() else refreshSessions()
    }

    // ── pairing ─────────────────────────────────────────────────────────

    fun pair(uri: String, baseUrlOverride: String) {
        if (_state.value.pairing) return
        p2p?.closeTunnel()
        api = directApi
        scope.launch {
            _state.update { it.copy(pairing = true, pairError = null) }
            try {
                val payload = PairingUri.parse(uri)
                val candidates = payload.urls.orEmpty().mapNotNull(::normalizeUrl)
                val override = baseUrlOverride.trim()
                val baseUrl = if (override.isNotEmpty()) {
                    normalizeUrl(override)
                        ?: error("宿主地址必须以 http:// 或 https:// 开头")
                } else {
                    candidates.firstOrNull() ?: error("配对串里没有宿主地址，请手动填写")
                }
                val lines = (listOf(baseUrl) + candidates).distinct()
                    .map { Line(url = it, source = "pair") }
                // Pairing may target the tailnet while the node is already up.
                val pairApi = tailnet?.socksPort?.let { port ->
                    if (isTailnetOrigin(baseUrl)) socksApi(port) else api
                } ?: api
                val capabilities = pairApi.capabilities(baseUrl)
                require(capabilities.proto == 2) { "宿主协议版本为 ${capabilities.proto}，App 只支持 v2" }

                val deviceKey = E2ee.randomBytes(32)
                val keyId = E2ee.randomBytes(8).joinToString("") { "%02x".format(it) }
                val model = "${Build.MANUFACTURER} ${Build.MODEL}".trim()
                val claim = pairApi.claimPairing(
                    baseUrl = baseUrl,
                    payload = payload,
                    deviceKey = deviceKey,
                    keyId = keyId,
                    name = deviceName(),
                    platform = "android",
                    model = model,
                )
                require(claim.ok) { "宿主拒绝了配对请求" }
                val credentials = Credentials(
                    baseUrl = baseUrl,
                    instanceId = payload.instanceId,
                    instanceName = payload.name,
                    deviceId = claim.deviceId,
                    credential = claim.deviceCredential ?: claim.token,
                    deviceKey = E2ee.b64url(deviceKey),
                    keyId = keyId,
                    serverTime = claim.serverTime,
                    clockOffsetMs = claim.serverTime - System.currentTimeMillis(),
                    lines = lines,
                )
                val hostLines = capabilities.lines
                    .filter { it.source == "host" && it.transport == "http" }
                    .take((Lines.MAX - lines.size).coerceAtLeast(0))
                // Re-pairing the same computer replaces its old credential
                // instead of leaving two rows for one Host.
                store.loadAll()
                    .filter { it.instanceId == credentials.instanceId && it.deviceId != credentials.deviceId }
                    .forEach { store.remove(it.deviceId) }
                val stored = store.save(credentials)
                switchToHost(stored, hostLines, capabilities.webUi?.url.orEmpty())
                refreshSessions()
            } catch (error: Exception) {
                _state.update { it.copy(pairing = false, pairError = error.friendly()) }
            }
        }
    }

    /**
     * Forget the current host only. Other paired hosts stay in the vault, and
     * the most recently used one takes over.
     *
     * The device credential is revoked on the Host first on a best-effort
     * basis, so a forgotten host cannot keep trusting a phone that no longer
     * stores the credential. Offline unpair still succeeds locally; a routed
     * request waits at most [HOST_REVOKE_TIMEOUT_MS] before the transport it
     * rides on is torn down.
     */
    fun unpair() {
        val current = _state.value.credentials
        if (current == null) {
            _state.value = AppState()
            return
        }
        val revokingApi = api
        val routed = current.tunnelEnabled ||
            (current.tailnetEnabled && isTailnetOrigin(current.baseUrl) && tailnet?.socksPort != null)
        if (!routed) {
            scope.launch {
                bestEffortRevoke(HOST_REVOKE_TIMEOUT_MS) {
                    revokingApi.revoke(current, current.deviceId, HOST_REVOKE_TIMEOUT_MS)
                }
            }
            forgetCurrent(current)
            return
        }
        scope.launch {
            bestEffortRevoke(HOST_REVOKE_TIMEOUT_MS) {
                revokingApi.revoke(current, current.deviceId, HOST_REVOKE_TIMEOUT_MS)
            }
            forgetCurrent(current)
        }
    }

    private fun forgetCurrent(current: Credentials) {
        if (_state.value.credentials?.deviceId != current.deviceId) return
        streamJob?.cancel()
        streamJob = null
        stopTerminal(_state.value.session)
        p2p?.closeTunnel()
        tailnet?.stop()
        api = directApi
        openSessions?.clear()
        val next = store.remove(current.deviceId)
        if (next == null) {
            _state.value = AppState()
        } else {
            switchToHost(next)
            refreshSessions()
        }
    }

    // ── multiple hosts ──────────────────────────────────────────────────

    /** Show the pair screen with a Back action, keeping the current host. */
    fun beginAddHost() {
        _state.update { it.copy(addingHost = true, pairError = null) }
    }

    fun cancelAddHost() {
        _state.update { it.copy(addingHost = false, pairError = null) }
    }

    /** Switch every request to another paired host. */
    fun switchHost(deviceId: String) {
        val current = _state.value.credentials
        if (current?.deviceId == deviceId) return
        val stored = store.activate(deviceId) ?: return
        switchToHost(stored)
        refreshSessions()
    }

    /** Drop one host locally; removing the active one moves to the next. */
    fun forgetHost(deviceId: String) {
        val current = _state.value.credentials
        val next = store.remove(deviceId)
        if (current?.deviceId == deviceId) {
            streamJob?.cancel()
            streamJob = null
            stopTerminal(_state.value.session)
            p2p?.closeTunnel()
            tailnet?.stop()
            api = directApi
            openSessions?.clear()
            if (next == null) {
                _state.value = AppState()
            } else {
                switchToHost(next)
                refreshSessions()
            }
        } else {
            _state.update { it.copy(hosts = hostRows(current)) }
        }
    }

    /** Rename a host on this phone; the alias never travels to the Host. */
    fun renameHost(deviceId: String, alias: String) {
        val trimmed = alias.trim()
        if (trimmed.isEmpty()) return
        val stored = store.rename(deviceId, trimmed) ?: return
        val current = _state.value.credentials
        val updated = if (current?.deviceId == deviceId) current.copy(alias = stored.alias) else current
        _state.update {
            it.copy(credentials = updated, hosts = hostRows(updated))
        }
    }

    /**
     * Reset every host-scoped cache and start reaching [stored]. Streaming,
     * tunnelling and the tailnet node are all rebound to the new credentials.
     */
    private fun switchToHost(
        stored: Credentials,
        hostLines: List<Line>? = null,
        webUiUrl: String = "",
    ) {
        streamJob?.cancel()
        streamJob = null
        stopTerminal(_state.value.session)
        p2p?.closeTunnel()
        api = directApi
        val credentials = normalizeLines(stored)
        openSessions?.clear()
        _state.value = AppState(
            credentials = credentials,
            transports = transportsFor(credentials),
            hosts = hostRows(credentials),
            hostLines = hostLines.orEmpty(),
            webUiUrl = webUiUrl,
            addingHost = false,
        )
        if (credentials.tailnetEnabled) {
            tailnet?.start(hostname = tailnetHostname(credentials))
        } else {
            tailnet?.stop()
        }
        installApiForActive()
        if (hostLines == null) refreshHostLines()
        if (credentials.tunnelEnabled) ensureTunnel() else autoSelectTransport()
    }

    /** Host rows for the switcher; [active] marks the current one. */
    private fun hostRows(active: Credentials?): List<HostRow> = store.loadAll().map { host ->
        HostRow(
            deviceId = host.deviceId,
            label = host.alias?.takeIf { it.isNotBlank() }
                ?: host.instanceName?.takeIf { it.isNotBlank() }
                ?: host.instanceId.ifBlank { host.baseUrl },
            baseUrl = host.baseUrl,
            instanceId = host.instanceId,
            current = host.deviceId == active?.deviceId,
            lastUsedAt = host.lastUsedAt,
        )
    }

    // ── transports ──────────────────────────────────────────────────────

    /** Probe every known origin in parallel; results land in `state.transports`. */
    fun probeTransports() {
        val credentials = _state.value.credentials ?: return
        if (credentials.tunnelEnabled) return
        if (_state.value.transportProbing) return
        refreshHostLines()
        val urls = candidateUrls(credentials)
        scope.launch {
            _state.update { it.copy(transportProbing = true, transportError = null) }
            val results = coroutineScope {
                urls.map { url -> async { probe(url) } }.awaitAll()
            }
            _state.update { current ->
                current.copy(
                    transportProbing = false,
                    transports = applyProbes(
                        transportsFor(current.credentials ?: credentials, current.hostLines),
                        results,
                    ),
                )
            }
        }
    }

    /**
     * Probe every known origin and move to the first reachable one.
     *
     * The current origin is preferred when it answers, so a stable LAN path is
     * not replaced by a faster tunnel on every resume. With a single origin this
     * only refreshes the session list.
     */
    fun autoSelectTransport() {
        val credentials = _state.value.credentials ?: return
        if (credentials.tunnelEnabled) {
            // Rebuild the tunnel after a network change or process restart.
            if (_state.value.p2pLine.active && p2p?.tunnel != null) refreshSessions()
            else ensureTunnel()
            return
        }
        if (!credentials.autoTransport) {
            refreshSessions()
            return
        }
        if (_state.value.transportProbing) return
        val candidates = candidateUrls(credentials)
        if (candidates.size <= 1) {
            refreshSessions()
            return
        }
        scope.launch {
            _state.update { it.copy(transportProbing = true, transportError = null) }
            val results = coroutineScope {
                candidates.map { url -> async { probe(url) } }.awaitAll()
            }
            _state.update { current ->
                current.copy(
                    transportProbing = false,
                    transports = applyProbes(
                        transportsFor(current.credentials ?: credentials, current.hostLines),
                        results,
                    ),
                )
            }
            val best = results.firstOrNull { it.url == credentials.baseUrl && it.reachable }?.url
                ?: results.firstOrNull { it.reachable }?.url
            if (best == null) {
                _state.update { it.copy(transportError = "所有线路都不可达，正在重试当前线路") }
            } else if (best != credentials.baseUrl) {
                persistActiveUrl(best, manual = false)
            }
            refreshSessions()
        }
    }

    /** Switch the active origin and restart the session list against it. */
    fun selectTransport(url: String) {
        val credentials = _state.value.credentials ?: return
        if (credentials.tunnelEnabled) {
            _state.update { it.copy(transportError = "P2P 线路开启时不能切换到其他线路") }
            return
        }
        val normalized = normalizeUrl(url) ?: run {
            _state.update { it.copy(transportError = "地址必须以 http:// 或 https:// 开头") }
            return
        }
        val selected = candidateUrls(credentials).firstOrNull { sameUrl(it, normalized) }
            ?: run {
                _state.update { it.copy(transportError = "未知线路：$normalized") }
                return
            }
        if (sameUrl(selected, credentials.baseUrl)) return
        val openSessionId = _state.value.session?.sessionId
        closeSession()
        persistActiveUrl(selected, manual = true) ?: return
        refreshSessions()
        loadDevices()
        if (openSessionId != null) openSessionById(openSessionId)
    }

    /** Add a user line. `transport` is currently limited to http. */
    fun addTransport(url: String, name: String = "", transport: String = "http") {
        val credentials = _state.value.credentials ?: return
        if (transport != "http") {
            _state.update { it.copy(transportError = "当前只支持 http 线路") }
            return
        }
        val normalized = normalizeUrl(url) ?: run {
            _state.update { it.copy(transportError = "地址必须以 http:// 或 https:// 开头") }
            return
        }
        if (normalized.length > 300) {
            _state.update { it.copy(transportError = "线路地址最多 300 字") }
            return
        }
        if (candidateUrls(credentials).any { sameUrl(it, normalized) }) {
            _state.update { it.copy(transportError = "这条线路已存在") }
            return
        }
        if (credentials.lines.count { it.source != "host" } >= 16) {
            _state.update { it.copy(transportError = "最多 16 条线路") }
            return
        }
        val line = Line(
            url = normalized,
            name = name.trim().take(80),
            transport = "http",
            source = "user",
        )
        val next = credentials.copy(lines = credentials.lines + line)
        store.save(next)
        _state.update {
            it.copy(
                credentials = next,
                transports = transportsFor(next, it.hostLines),
                transportError = null,
            )
        }
    }

    fun removeTransport(url: String) {
        val credentials = _state.value.credentials ?: return
        val line = credentials.lines.firstOrNull { sameUrl(it.url, url) } ?: return
        if (line.source == "host") return
        if (sameUrl(url, credentials.baseUrl)) return
        val next = credentials.copy(lines = credentials.lines.filterNot { sameUrl(it.url, url) })
        store.save(next)
        _state.update {
            it.copy(
                credentials = next,
                transports = transportsFor(next, it.hostLines),
                transportError = null,
            )
        }
    }

    /** Reorder a fallback origin; the list order is the automatic priority. */
    fun moveTransport(url: String, offset: Int) {
        val credentials = _state.value.credentials ?: return
        if (url == credentials.baseUrl) return
        val order = credentials.lines.toMutableList()
        val index = order.indexOfFirst { sameUrl(it.url, url) }
        if (index < 0 || order[index].source == "host") return
        var target = index
        do {
            target += offset
        } while (target in order.indices && order[target].source == "host")
        if (target !in order.indices) return
        val moved = order.removeAt(index)
        order.add(target, moved)
        val next = credentials.copy(lines = order)
        store.save(next)
        _state.update { current ->
            current.copy(
                credentials = next,
                transports = transportsFor(next, current.hostLines),
                transportError = null,
            )
        }
    }

    /** Merge persisted lines with runtime host lines, keeping order and dedupe. */
    private fun allLines(credentials: Credentials, hostLines: List<Line>): List<Line> =
        Lines.merge(credentials.lines, credentials.baseUrl, hostLines)

    private fun transportsFor(
        credentials: Credentials,
        hostLines: List<Line> = emptyList(),
    ): List<TransportRow> = allLines(credentials, hostLines).map { line ->
        TransportRow(
            url = line.url,
            current = sameUrl(line.url, credentials.baseUrl),
            name = line.name,
            transport = line.transport,
            source = line.source,
        )
    }

    private fun candidateUrls(credentials: Credentials): List<String> =
        transportsFor(credentials, _state.value.hostLines).map { it.url }

    private fun applyProbes(rows: List<TransportRow>, results: List<ProbeResult>): List<TransportRow> =
        rows.map { row ->
            val result = results.firstOrNull { it.url == row.url } ?: return@map row
            row.copy(
                reachable = result.reachable,
                latencyMs = result.latencyMs,
                error = result.error,
            )
        }

    private fun sameUrl(a: String, b: String): Boolean = Lines.sameUrl(a, b)

    /** Turn old `altUrls` credentials into the line model. */
    private fun normalizeLines(credentials: Credentials): Credentials {
        if (credentials.lines.isNotEmpty()) {
            return credentials.copy(altUrls = emptyList())
        }
        return credentials.copy(
            lines = Lines.migrate(credentials.baseUrl, credentials.altUrls),
            altUrls = emptyList(),
        )
    }

    /** Pull runtime host lines (Cloudflare) without disturbing the active origin. */
    private fun refreshHostLines() {
        val credentials = _state.value.credentials ?: return
        scope.launch {
            val caps = runCatching { api.capabilities(credentials.baseUrl) }.getOrNull() ?: return@launch
            val saved = _state.value.credentials?.lines?.size ?: 0
            val hostLines = caps.lines
                .filter { it.source == "host" && it.transport == "http" }
                .take((Lines.MAX - saved).coerceAtLeast(0))
            _state.update { current ->
                val active = current.credentials ?: credentials
                current.copy(
                    hostLines = hostLines,
                    webUiUrl = caps.webUi?.url.orEmpty(),
                    transports = transportsFor(active, hostLines),
                )
            }
        }
    }

    private suspend fun probe(url: String): ProbeResult {
        val credentials = _state.value.credentials
        if (credentials?.tailnetEnabled == true && isTailnetOrigin(url)) {
            val port = tailnet?.socksPort
                ?: return ProbeResult(url = url, reachable = false, error = "Tailnet 未就绪")
            return probeWith(socksApi(port), url)
        }
        return probeWith(api, url)
    }

    private suspend fun probeWith(client: DshApi, url: String): ProbeResult {
        val start = System.nanoTime()
        return try {
            client.health(url)
            ProbeResult(
                url = url,
                reachable = true,
                latencyMs = (System.nanoTime() - start) / 1_000_000,
            )
        } catch (error: Exception) {
            ProbeResult(url = url, reachable = false, error = error.friendly())
        }
    }

    /** Tailscale hands out 100.64.0.0/10 and fd7a:115c:a1e0::/48 addresses. */
    private fun isTailnetOrigin(url: String): Boolean = isTailnetUrl(url)

    private data class ProbeResult(
        val url: String,
        val reachable: Boolean,
        val latencyMs: Long? = null,
        val error: String? = null,
    )

    /**
     * Move the persisted origin without tearing down the caller's session.
     * Manual picks disable auto mode; automatic picks keep it on.
     */
    private fun persistActiveUrl(url: String, manual: Boolean): Credentials? {
        val credentials = _state.value.credentials ?: return null
        if (candidateUrls(credentials).none { sameUrl(it, url) }) return null
        if (sameUrl(url, credentials.baseUrl) && !manual) return credentials
        val next = credentials.copy(
            baseUrl = url,
            autoTransport = if (manual) false else credentials.autoTransport,
        )
        store.save(next)
        _state.update { current ->
            current.copy(
                credentials = next,
                transports = transportsFor(next, current.hostLines),
                transportError = null,
                p2p = P2pStatus(),
                p2pTunnel = P2pTunnelStatus(),
                sessions = if (manual) emptyList() else current.sessions,
                sessionsError = if (manual) null else current.sessionsError,
                devices = emptyList(),
            )
        }
        installApiForActive()
        return next
    }

    /** Probe the non-active origins and switch when one answers. */
    private suspend fun failoverFrom(current: Credentials): Credentials? {
        if (current.tunnelEnabled) return null
        val candidates = candidateUrls(current).filterNot { it == current.baseUrl }
        if (candidates.isEmpty()) return null
        val results = coroutineScope {
            candidates.map { url -> async { probe(url) } }.awaitAll()
        }
        val best = results.firstOrNull { it.reachable } ?: return null
        return persistActiveUrl(best.url, manual = false)
    }

    // ── sessions ────────────────────────────────────────────────────────

    fun refreshSessions() {
        val credentials = _state.value.credentials ?: return
        val hostId = credentials.deviceId
        scope.launch {
            _state.update { it.copy(sessionsLoading = true, sessionsError = null) }
            try {
                val page = api.sessions(credentials)
                val archived = runCatching { api.sessions(credentials, archived = true) }
                    .getOrNull()?.items ?: emptyList()
                val myScope = runCatching { api.devices(credentials) }.getOrNull()
                    ?.items?.firstOrNull { it.current }?.scope
                _state.update {
                    // A switch to another computer while this request was in
                    // flight must not leak the old host's sessions into it.
                    if (it.credentials?.deviceId != hostId) it
                    else it.copy(
                        sessions = page.items,
                        archivedSessions = archived,
                        sessionsLoading = false,
                        myScope = myScope ?: it.myScope,
                    )
                }
            } catch (error: Exception) {
                _state.update {
                    if (it.credentials?.deviceId != hostId) it
                    else it.copy(sessionsLoading = false, sessionsError = error.friendly())
                }
            }
        }
    }

    /** Admin-only on the host; creates in the chosen workspace/mode and opens it. */
    fun createSession(workspaceId: String? = null, agentPreset: String? = null) {
        if (_state.value.creatingSession) return
        val credentials = _state.value.credentials ?: return
        val wantedPreset = agentPreset?.trim()?.takeIf { it.isNotEmpty() }
        scope.launch {
            _state.update { it.copy(creatingSession = true, createSessionError = null) }
            try {
                val created = api.createSession(
                    credentials,
                    workspaceId = workspaceId,
                    agentPreset = wantedPreset,
                )
                val preset = created.agentPreset ?: wantedPreset
                    ?: _state.value.agentPresets.firstOrNull { it.isDefault }?.id
                val row = SessionRow(
                    sessionId = created.sessionId,
                    title = "未命名会话",
                    blank = true,
                    agentPreset = preset,
                )
                _state.update {
                    it.copy(
                        creatingSession = false,
                        sessions = listOf(row) + it.sessions.filterNot { item -> item.sessionId == row.sessionId },
                    )
                }
                openSession(row)
            } catch (error: Exception) {
                _state.update { it.copy(creatingSession = false, createSessionError = error.friendly()) }
            }
        }
    }

    /** Read the host Agent preset roster; called when the mode sheet or blank home opens. */
    fun loadAgentPresets(refresh: Boolean = false) {
        val credentials = _state.value.credentials ?: return
        val current = _state.value
        if (current.agentPresetsLoading) return
        if (!refresh && current.agentPresets.isNotEmpty()) return
        scope.launch {
            _state.update { it.copy(agentPresetsLoading = true, agentPresetsError = null) }
            try {
                val response = api.agentPresets(credentials)
                _state.update {
                    it.copy(
                        agentPresets = response.items,
                        agentPresetsUnavailable = response.unavailable,
                        agentPresetsLoading = false,
                        agentPresetsError = null,
                    )
                }
            } catch (error: Exception) {
                val unavailable = error is ApiException && (error.status == 404 || error.code == "not-found")
                _state.update {
                    it.copy(
                        agentPresetsLoading = false,
                        agentPresetsUnavailable = unavailable,
                        agentPresetsError = if (unavailable) null else error.friendly(),
                    )
                }
            }
        }
    }

    /** Switch the open blank session's mode; the host locks this after the first turn. */
    fun selectSessionMode(agentPreset: String) {
        val credentials = _state.value.credentials ?: return
        val session = _state.value.session ?: return
        val wanted = agentPreset.trim()
        if (wanted.isEmpty() || session.selectingMode) return
        if (!session.blank) {
            updateSession(session.sessionId) { it.copy(modeError = "会话已开始，模式不可更改") }
            return
        }
        scope.launch {
            updateSession(session.sessionId) { it.copy(selectingMode = true, modeError = null) }
            try {
                val receipt = api.selectSessionMode(credentials, session.sessionId, wanted)
                val committed = receipt.agentPreset.ifBlank { wanted }
                _state.update { root ->
                    root.copy(
                        sessions = root.sessions.map { row ->
                            if (row.sessionId == session.sessionId) row.copy(agentPreset = committed) else row
                        },
                        session = root.session?.let { open ->
                            if (open.sessionId == session.sessionId) {
                                open.copy(selectingMode = false, agentPreset = committed, modeError = null)
                            } else {
                                open
                            }
                        },
                    )
                }
            } catch (error: Exception) {
                val code = (error as? ApiException)?.code
                val message = when (code) {
                    "mode-locked" -> "会话已开始，模式不可更改"
                    "mode-not-found" -> "所选模式不可用或不存在"
                    "modes-unavailable" -> "当前宿主不支持会话模式"
                    else -> error.friendly()
                }
                updateSession(session.sessionId) {
                    it.copy(
                        selectingMode = false,
                        modeError = message,
                        blank = if (code == "mode-locked") false else it.blank,
                    )
                }
            }
        }
    }

    fun clearModeError() {
        val session = _state.value.session ?: return
        updateSession(session.sessionId) { it.copy(modeError = null) }
    }

    fun openSession(row: SessionRow) {
        val credentials = _state.value.credentials ?: return
        parentStack.clear()
        streamJob?.cancel()
        stopTerminal(_state.value.session)
        val title = row.title.ifBlank { "未命名会话" }
        _state.update {
            it.copy(
                session = ConversationState(
                    sessionId = row.sessionId,
                    title = title,
                    agentPreset = row.agentPreset,
                    blank = row.blank,
                ),
            )
        }
        openSessions?.save(credentials.deviceId, row.sessionId, title)
        streamJob = scope.launch {
            var active = credentials
            loadHistory(active, row.sessionId, reset = true)
            var attempt = 0
            while (isActive) {
                val watermark = _state.value.session
                    ?.takeIf { it.sessionId == row.sessionId }
                    ?.lastSeq
                    ?.takeIf { it > 0 }
                val lastFrame = AtomicLong(System.currentTimeMillis())
                val stream = launch {
                    try {
                        api.stream(active, row.sessionId, after = watermark).collect { event ->
                            lastFrame.set(System.currentTimeMillis())
                            attempt = 0
                            applyEvent(active, row.sessionId, event)
                        }
                    } catch (cancelled: CancellationException) {
                        throw cancelled
                    } catch (error: Exception) {
                        updateSession(row.sessionId) { it.copy(connected = false, error = error.friendly()) }
                    }
                }
                // A half-open socket never fails the read; treat silence as death.
                val watchdog = launch {
                    while (isActive && stream.isActive) {
                        delay(HEARTBEAT_POLL_MS)
                        if (System.currentTimeMillis() - lastFrame.get() > STREAM_SILENCE_MS) {
                            stream.cancel()
                            break
                        }
                    }
                }
                try {
                    stream.join()
                } finally {
                    watchdog.cancel()
                }
                if (!isActive) break
                updateSession(row.sessionId) { it.copy(connected = false) }
                // Two failed reconnects (~3.5s) is long enough to blame the origin.
                if (attempt >= 2 && active.autoTransport) {
                    val switched = failoverFrom(active)
                    if (switched != null) {
                        active = switched
                        attempt = 0
                        updateSession(row.sessionId) { it.copy(error = null) }
                        loadHistory(active, row.sessionId, reset = true)
                        continue
                    }
                }
                delay(backoff(attempt))
                attempt += 1
            }
        }
    }

    fun closeSession() {
        stopTerminal(_state.value.session)
        streamJob?.cancel()
        streamJob = null
        parentStack.clear()
        openSessions?.clear()
        _state.update { it.copy(session = null) }
    }

    /** Open a session by id, e.g. from a notification tap. */
    fun openSessionById(sessionId: String) {
        if (sessionId.isBlank()) return
        val credentials = _state.value.credentials ?: return
        val known = _state.value.sessions.firstOrNull { it.sessionId == sessionId }
        if (known != null) {
            openSession(known)
            return
        }
        scope.launch {
            try {
                val page = api.sessions(credentials)
                _state.update { it.copy(sessions = page.items) }
                val row = page.items.firstOrNull { it.sessionId == sessionId }
                if (row != null) openSession(row)
                else {
                    openSessions?.clear()
                    _state.update { it.copy(sessionsError = "会话不存在或已被删除") }
                }
            } catch (error: Exception) {
                _state.update { it.copy(sessionsError = error.friendly()) }
            }
        }
    }

    fun loadOlder() {
        val credentials = _state.value.credentials ?: return
        val session = _state.value.session ?: return
        if (session.loadingOlder || !session.hasMore) return
        val before = session.oldestSeq ?: return
        scope.launch {
            updateSession(session.sessionId) { it.copy(loadingOlder = true) }
            try {
                val page = api.messages(credentials, session.sessionId, limit = 50, before = before)
                updateSession(session.sessionId) {
                    it.copy(
                        items = mergeItems(page.items, it.items),
                        oldestSeq = page.oldestSeq ?: it.oldestSeq,
                        hasMore = page.hasMore,
                        loadingOlder = false,
                    )
                }
            } catch (error: Exception) {
                updateSession(session.sessionId) { it.copy(loadingOlder = false, error = error.friendly()) }
            }
        }
    }

    // ── session admin ───────────────────────────────────────────────────

    /**
     * Search message content on the host. Titles and workspace names are local
     * to the phone, so the caller merges them; this only bubbles message hits.
     */
    fun searchSessions(query: String) {
        val trimmed = query.trim()
        if (trimmed.isEmpty()) {
            clearSearch()
            return
        }
        val credentials = _state.value.credentials ?: return
        scope.launch {
            _state.update {
                it.copy(search = it.search.copy(query = trimmed, loading = true, error = null))
            }
            try {
                val page = api.searchSessions(credentials, trimmed)
                _state.update {
                    // Drop a response that belongs to an older query.
                    if (it.search.query != trimmed) it
                    else it.copy(
                        search = it.search.copy(
                            items = page.items,
                            hasMore = page.hasMore,
                            loading = false,
                            error = null,
                        ),
                    )
                }
            } catch (error: Exception) {
                _state.update {
                    if (it.search.query != trimmed) it
                    else it.copy(search = it.search.copy(loading = false, error = error.friendly()))
                }
            }
        }
    }

    fun clearSearch() {
        _state.update { it.copy(search = SessionSearchState()) }
    }

    /** Rename one session; the host normalizes the title and echoes the accepted one. */
    fun renameSession(sessionId: String, title: String) {
        val trimmed = title.trim()
        if (sessionId.isBlank() || trimmed.isEmpty()) return
        if (_state.value.renamingSession != null) return
        val credentials = _state.value.credentials ?: return
        scope.launch {
            _state.update { it.copy(renamingSession = sessionId, renameError = null) }
            try {
                val receipt = api.renameSession(credentials, sessionId, trimmed)
                val open = _state.value.session
                if (open != null && open.sessionId == sessionId) {
                    openSessions?.save(credentials.deviceId, sessionId, receipt.title)
                }
                _state.update {
                    it.copy(
                        renamingSession = null,
                        sessions = it.sessions.map { row ->
                            if (row.sessionId == sessionId) row.copy(title = receipt.title) else row
                        },
                        session = it.session?.let { open ->
                            if (open.sessionId == sessionId) open.copy(title = receipt.title) else open
                        },
                    )
                }
            } catch (error: Exception) {
                _state.update {
                    it.copy(renamingSession = null, renameError = error.friendly())
                }
            }
        }
    }

    fun clearRenameError() {
        _state.update { it.copy(renameError = null) }
    }

    fun setSessionPinned(sessionId: String, pinned: Boolean) {
        if (sessionId.isBlank()) return
        val credentials = _state.value.credentials ?: return
        scope.launch {
            try {
                api.setSessionPinned(credentials, sessionId, pinned)
                refreshSessions()
            } catch (error: Exception) {
                _state.update { it.copy(sessionsError = error.friendly()) }
            }
        }
    }

    fun setSessionArchived(sessionId: String, archived: Boolean) {
        if (sessionId.isBlank()) return
        val credentials = _state.value.credentials ?: return
        scope.launch {
            try {
                api.setSessionArchived(credentials, sessionId, archived)
                if (archived && _state.value.session?.sessionId == sessionId) closeSession()
                refreshSessions()
            } catch (error: Exception) {
                _state.update { it.copy(sessionsError = error.friendly()) }
            }
        }
    }

    /**
     * Load the current session's model catalog; called when the picker opens.
     * [force] starts a fresh request even when an earlier one looks stuck.
     */
    fun loadModels(force: Boolean = false) {
        val credentials = _state.value.credentials ?: return
        val session = _state.value.session ?: return
        if (session.modelsLoading && !force) return
        scope.launch {
            updateSession(session.sessionId) { it.copy(modelsLoading = true, modelsError = null) }
            try {
                val catalog = api.sessionModels(credentials, session.sessionId)
                updateSession(session.sessionId) {
                    it.copy(
                        models = catalog.groups,
                        modelCurrent = catalog.current ?: catalog.defaultModel,
                        modelsLoading = false,
                        modelsError = null,
                    )
                }
            } catch (error: Exception) {
                updateSession(session.sessionId) {
                    it.copy(modelsLoading = false, modelsError = error.friendly())
                }
            }
        }
    }

    /** Select the model for this session only; the host keeps its own default. */
    fun selectModel(selection: ModelSelection) {
        val credentials = _state.value.credentials ?: return
        val session = _state.value.session ?: return
        if (session.selectingModel) return
        scope.launch {
            updateSession(session.sessionId) { it.copy(selectingModel = true, modelsError = null) }
            try {
                val receipt = api.selectModel(
                    credentials = credentials,
                    sessionId = session.sessionId,
                    provider = selection.provider,
                    model = selection.model,
                    reasoningEffort = selection.reasoningEffort,
                )
                updateSession(session.sessionId) {
                    it.copy(selectingModel = false, modelCurrent = receipt.selected)
                }
            } catch (error: Exception) {
                updateSession(session.sessionId) {
                    it.copy(selectingModel = false, modelsError = error.friendly())
                }
            }
        }
    }

    // ── workspaces ──────────────────────────────────────────────────────

    /** Refresh the Host's registered workspaces; refused without credentials. */
    fun refreshWorkspaces() {
        val credentials = _state.value.credentials ?: return
        if (_state.value.workspacesLoading) return
        scope.launch {
            _state.update { it.copy(workspacesLoading = true, workspacesError = null) }
            try {
                val page = api.workspaces(credentials)
                _state.update { it.copy(workspacesLoading = false, workspaces = page.items) }
            } catch (error: Exception) {
                _state.update { it.copy(workspacesLoading = false, workspacesError = error.friendly()) }
            }
        }
    }

    /** Read the host's installed plugin inventory (display fields only). */
    fun loadPlugins(refresh: Boolean = false) {
        val credentials = _state.value.credentials ?: return
        if (_state.value.pluginsLoading) return
        scope.launch {
            _state.update { it.copy(pluginsLoading = true, pluginsError = null) }
            try {
                val response = api.plugins(credentials, refresh)
                _state.update {
                    it.copy(
                        plugins = response.items,
                        pluginGroups = response.groups,
                        pluginsUnavailable = response.unavailable,
                        pluginsLoading = false,
                    )
                }
            } catch (error: Exception) {
                val message = if (error is ApiException && error.status == 404) {
                    "电脑端版本过旧，请更新宿主插件后再查看插件"
                } else {
                    error.friendly()
                }
                _state.update { it.copy(pluginsLoading = false, pluginsError = message) }
            }
        }
    }

    /** Enable or disable one host plugin; the host reloads it immediately. */
    fun setPluginEnabled(id: String, enabled: Boolean) {
        val credentials = _state.value.credentials ?: return
        if (id.isBlank() || _state.value.pluginTogglingId != null) return
        scope.launch {
            _state.update { it.copy(pluginTogglingId = id, pluginsError = null) }
            try {
                api.setPluginEnabled(credentials, id, enabled)
                val response = api.plugins(credentials, refresh = true)
                _state.update {
                    it.copy(
                        plugins = response.items,
                        pluginGroups = response.groups,
                        pluginsUnavailable = response.unavailable,
                        pluginTogglingId = null,
                    )
                }
            } catch (error: Exception) {
                _state.update { it.copy(pluginTogglingId = null, pluginsError = error.friendly()) }
            }
        }
    }

    /** Enable or disable one host plugin bundle (official optional or self-installed). */
    fun setPluginBundleEnabled(groupId: String, enabled: Boolean) {
        val credentials = _state.value.credentials ?: return
        val trimmed = groupId.trim()
        if (trimmed.isEmpty() || _state.value.pluginTogglingId != null) return
        val lock = "bundle:$trimmed"
        scope.launch {
            _state.update { it.copy(pluginTogglingId = lock, pluginsError = null) }
            try {
                api.setPluginBundleEnabled(credentials, trimmed, enabled)
                val response = api.plugins(credentials, refresh = true)
                _state.update {
                    it.copy(
                        plugins = response.items,
                        pluginGroups = response.groups,
                        pluginsUnavailable = response.unavailable,
                        pluginTogglingId = null,
                    )
                }
            } catch (error: Exception) {
                _state.update { it.copy(pluginTogglingId = null, pluginsError = error.friendly()) }
            }
        }
    }

    /** Refresh the current-origin latency used by the drawer signal, throttled to 30s. */
    fun refreshConnection() {
        val credentials = _state.value.credentials ?: return
        if (credentials.tunnelEnabled && _state.value.p2pLine.active) return
        val now = System.currentTimeMillis()
        if (now - lastConnectionProbeAt < 30_000L) return
        lastConnectionProbeAt = now
        val url = credentials.baseUrl
        scope.launch {
            val result = probe(url)
            _state.update { current ->
                if (current.credentials?.baseUrl != url) current
                else current.copy(
                    transports = applyProbes(current.transports, listOf(result)),
                )
            }
        }
    }

    /** Read the right-drawer plugin sections for the open session. */
    fun loadPluginContent(force: Boolean = false) {
        val credentials = _state.value.credentials ?: return
        val session = _state.value.session ?: return
        if (session.pluginContentLoading && !force) return
        updateSession(session.sessionId) {
            it.copy(pluginContentLoading = true, pluginContentError = null)
        }
        scope.launch {
            try {
                val content = api.pluginContent(credentials, session.sessionId)
                updateSession(session.sessionId) {
                    it.copy(pluginContent = content, pluginContentLoading = false, pluginContentError = null)
                }
            } catch (error: Exception) {
                updateSession(session.sessionId) {
                    it.copy(pluginContentLoading = false, pluginContentError = error.friendly())
                }
            }
        }
    }

    /** Append the next retained output page of one background job. */
    fun loadJobOutput(jobId: String) {
        val credentials = _state.value.credentials ?: return
        val session = _state.value.session ?: return
        val current = session.jobOutputs[jobId] ?: JobOutputState()
        if (current.loading) return
        updateSession(session.sessionId) {
            it.copy(jobOutputs = it.jobOutputs + (jobId to current.copy(loading = true, error = null)))
        }
        scope.launch {
            try {
                val page = api.jobOutput(credentials, session.sessionId, jobId, current.next)
                val text = buildString {
                    append(current.text)
                    for (chunk in page.chunks) append(chunk.text)
                }
                updateSession(session.sessionId) {
                    it.copy(
                        jobOutputs = it.jobOutputs + (jobId to JobOutputState(
                            text = text,
                            next = page.next,
                            lossy = current.lossy || page.lossy,
                            status = page.status,
                            loading = false,
                            error = null,
                        )),
                    )
                }
            } catch (error: Exception) {
                updateSession(session.sessionId) {
                    it.copy(jobOutputs = it.jobOutputs + (jobId to current.copy(loading = false, error = error.friendly())))
                }
            }
        }
    }

    /** Ask the host to stop one job; the drawer refreshes after the receipt. */
    fun stopJob(jobId: String) {
        val credentials = _state.value.credentials ?: return
        val session = _state.value.session ?: return
        scope.launch {
            try {
                api.stopJob(credentials, session.sessionId, jobId)
                loadPluginContent(force = true)
            } catch (error: Exception) {
                updateSession(session.sessionId) { it.copy(pluginContentError = error.friendly()) }
            }
        }
    }

    /** Load one presented file for the in-app preview sheet. */
    fun loadDeliverable(path: String) {
        val credentials = _state.value.credentials ?: return
        val session = _state.value.session ?: return
        if (path.isBlank() || session.deliverableLoading) return
        updateSession(session.sessionId) {
            it.copy(deliverableLoading = true, deliverableError = null, deliverablePreview = null)
        }
        scope.launch {
            try {
                val file = api.deliverableFile(credentials, session.sessionId, path)
                updateSession(session.sessionId) {
                    it.copy(deliverablePreview = file, deliverableLoading = false, deliverableError = null)
                }
            } catch (error: Exception) {
                updateSession(session.sessionId) {
                    it.copy(deliverableLoading = false, deliverableError = error.friendly())
                }
            }
        }
    }

    fun clearDeliverable() {
        val session = _state.value.session ?: return
        updateSession(session.sessionId) {
            it.copy(deliverablePreview = null, deliverableError = null, deliverableLoading = false)
        }
    }

    /** Fetch one presented file for an external viewer; caller writes it out. */
    suspend fun readDeliverableForExport(path: String): PluginDeliverableFile {
        val credentials = _state.value.credentials ?: error("尚未配对")
        val session = _state.value.session ?: error("没有打开的会话")
        return api.deliverableFile(credentials, session.sessionId, path)
    }

    /** Open a direct subagent child, remembering the root session to return to. */
    fun openSubagent(sessionId: String, title: String, mode: String) {
        if (sessionId.isBlank()) return
        val parent = _state.value.session?.let { SessionRow(sessionId = it.sessionId, title = it.title) }
        val stackBefore = parentStack.toList()
        openSession(SessionRow(sessionId = sessionId, title = title.ifBlank { "子智能体" }))
        parentStack.clear()
        parentStack.addAll(stackBefore)
        if (parent != null && parent.sessionId != sessionId) {
            parentStack.addLast(parent)
            updateSession(sessionId) {
                it.copy(parentSessionId = parent.sessionId, subagentMode = mode)
            }
        }
    }

    /** Back from a child conversation to its parent; otherwise close to the list. */
    fun backFromConversation() {
        val parent = parentStack.removeLastOrNull()
        if (parent == null) {
            closeSession()
            return
        }
        val remaining = parentStack.toList()
        openSession(parent)
        parentStack.clear()
        parentStack.addAll(remaining)
    }

    /** Open the read-only file browser at one workspace root. */
    fun openWorkspace(workspace: Workspace) {
        _state.update {
            it.copy(
                browser = WorkspaceBrowserState(
                    workspaceId = workspace.workspaceId,
                    title = workspace.title.ifBlank { workspace.path },
                ),
            )
        }
        loadWorkspaceDir(workspace.workspaceId, "")
    }

    fun closeWorkspaceBrowser() {
        _state.update { it.copy(browser = WorkspaceBrowserState(), git = GitState()) }
    }

    /** Load one directory; `path` is workspace-relative (empty is the root). */
    fun browseWorkspace(path: String) {
        val workspaceId = _state.value.browser.workspaceId ?: return
        loadWorkspaceDir(workspaceId, path)
    }

    /** Read the first page of one text file over the current listing. */
    fun openWorkspaceFile(path: String) {
        val workspaceId = _state.value.browser.workspaceId ?: return
        loadWorkspaceFile(workspaceId, path, 0)
    }

    fun closeWorkspaceFile() {
        _state.update { it.copy(browser = it.browser.copy(file = null)) }
    }

    private fun loadWorkspaceDir(workspaceId: String, path: String) {
        val credentials = _state.value.credentials ?: return
        _state.update { it.copy(browser = it.browser.copy(path = path, loading = true, error = null)) }
        scope.launch {
            try {
                val listing: WorkspaceListing = api.workspaceFiles(credentials, workspaceId, path)
                _state.update {
                    it.copy(
                        browser = it.browser.copy(
                            path = listing.path,
                            entries = listing.entries,
                            truncated = listing.truncated,
                            loading = false,
                            error = null,
                        ),
                    )
                }
            } catch (error: Exception) {
                _state.update { it.copy(browser = it.browser.copy(loading = false, error = error.friendly())) }
            }
        }
    }

    private fun loadWorkspaceFile(workspaceId: String, path: String, offset: Int) {
        val credentials = _state.value.credentials ?: return
        _state.update {
            it.copy(browser = it.browser.copy(file = WorkspaceFileState(path = path, loading = true, offset = offset)))
        }
        scope.launch {
            try {
                val page: WorkspaceFilePage = api.workspaceFile(credentials, workspaceId, path, offset, 1000)
                _state.update {
                    it.copy(
                        browser = it.browser.copy(
                            file = WorkspaceFileState(
                                path = page.path,
                                text = page.text,
                                loading = false,
                                eof = page.eof,
                                offset = page.offset,
                                bytes = page.bytes,
                            ),
                        ),
                    )
                }
            } catch (error: Exception) {
                _state.update {
                    it.copy(browser = it.browser.copy(file = WorkspaceFileState(path = path, loading = false, error = error.friendly())))
                }
            }
        }
    }

    // ── attachments ─────────────────────────────────────────────────────

    /**
     * Stage one picked file on the next prompt. Images travel inline as base64;
     * every other type is uploaded first and referenced by its Host receipt.
     */
    fun addAttachment(name: String?, mime: String?, bytes: ByteArray) {
        val credentials = _state.value.credentials ?: return
        val session = _state.value.session ?: return
        val mediaType = (mime ?: "").lowercase()
        val displayName = name?.takeIf { it.isNotBlank() }?.take(255)
        if (mediaType in IMAGE_MIME_TYPES) {
            if (bytes.size > MAX_INLINE_IMAGE_BYTES) {
                updateSession(session.sessionId) {
                    it.copy(uploadError = "图片超过 ${MAX_INLINE_IMAGE_BYTES / 1024 / 1024} MB 上限")
                }
                return
            }
            val data = android.util.Base64.encodeToString(bytes, android.util.Base64.NO_WRAP)
            updateSession(session.sessionId) {
                it.copy(draftImages = it.draftImages + DraftImage(mediaType, data, displayName), uploadError = null)
            }
            return
        }
        if (session.uploading) return
        updateSession(session.sessionId) { it.copy(uploading = true, uploadError = null) }
        scope.launch {
            try {
                val receipt = api.uploadFile(credentials, session.sessionId, bytes, displayName)
                updateSession(session.sessionId) {
                    it.copy(
                        uploading = false,
                        draftFiles = it.draftFiles + DraftFile(
                            receiptId = receipt.receiptId,
                            name = receipt.file?.name ?: displayName ?: "附件",
                            bytes = receipt.file?.bytes ?: bytes.size.toLong(),
                        ),
                    )
                }
            } catch (error: Exception) {
                updateSession(session.sessionId) { it.copy(uploading = false, uploadError = error.friendly()) }
            }
        }
    }

    /**
     * Stage one file from a registered host workspace. The host reads the file
     * in place, so its bytes never travel to the phone and back.
     */
    fun attachWorkspaceFile(workspaceId: String, path: String) {
        val credentials = _state.value.credentials ?: return
        val session = _state.value.session ?: return
        if (workspaceId.isBlank() || path.isBlank()) return
        if (session.uploading) return
        updateSession(session.sessionId) { it.copy(uploading = true, uploadError = null) }
        scope.launch {
            try {
                val receipt = api.attachWorkspaceFile(credentials, session.sessionId, workspaceId, path)
                updateSession(session.sessionId) {
                    it.copy(
                        uploading = false,
                        draftFiles = it.draftFiles + DraftFile(
                            receiptId = receipt.receiptId,
                            name = receipt.file?.name
                                ?: path.substringAfterLast('/').ifBlank { "附件" },
                            bytes = receipt.file?.bytes ?: 0L,
                        ),
                    )
                }
            } catch (error: Exception) {
                val message = if (error is ApiException && error.status == 404) {
                    "电脑端版本过旧，请更新宿主插件后再添加工作区文件"
                } else {
                    error.friendly()
                }
                updateSession(session.sessionId) {
                    it.copy(uploading = false, uploadError = message)
                }
            }
        }
    }

    fun removeDraftImage(index: Int) {
        val session = _state.value.session ?: return
        updateSession(session.sessionId) {
            it.copy(draftImages = it.draftImages.filterIndexed { at, _ -> at != index })
        }
    }

    fun removeDraftFile(index: Int) {
        val session = _state.value.session ?: return
        updateSession(session.sessionId) {
            it.copy(draftFiles = it.draftFiles.filterIndexed { at, _ -> at != index })
        }
    }

    fun clearUploadError() {
        val session = _state.value.session ?: return
        updateSession(session.sessionId) { it.copy(uploadError = null) }
    }

    /** Fetch one history image once; the decoded base64 stays in `attachmentImages`. */
    fun loadAttachment(reference: ImageAttachmentRef) {
        val credentials = _state.value.credentials ?: return
        val session = _state.value.session ?: return
        if (_state.value.attachmentImages.containsKey(reference.attachmentId)) return
        if (_state.value.attachmentErrors.containsKey(reference.attachmentId)) return
        scope.launch {
            try {
                val response = api.readAttachment(credentials, session.sessionId, reference)
                if (response.data.isEmpty()) throw IllegalStateException("图片为空")
                _state.update { it.copy(attachmentImages = it.attachmentImages + (reference.attachmentId to response.data)) }
            } catch (error: Exception) {
                _state.update { it.copy(attachmentErrors = it.attachmentErrors + (reference.attachmentId to error.friendly())) }
            }
        }
    }

    // ── git ─────────────────────────────────────────────────────────────

    /** Load branch/counts plus recent commits for one workspace (read-only). */
    fun loadGit(workspaceId: String) {
        val credentials = _state.value.credentials ?: return
        if (_state.value.git.loading) return
        scope.launch {
            _state.update { it.copy(git = GitState(workspaceId = workspaceId, loading = true)) }
            try {
                val summary = api.gitSummary(credentials, workspaceId)
                val log = if (summary.isRepo) api.gitLog(credentials, workspaceId) else null
                _state.update { state ->
                    if (state.git.workspaceId != workspaceId) return@update state
                    state.copy(git = GitState(workspaceId = workspaceId, summary = summary, log = log))
                }
            } catch (error: Exception) {
                _state.update { state ->
                    if (state.git.workspaceId != workspaceId) return@update state
                    state.copy(git = GitState(workspaceId = workspaceId, error = error.friendly()))
                }
            }
        }
    }

    /** Load the bounded diff for one workspace-relative path. */
    fun loadGitDiff(workspaceId: String, path: String, staged: Boolean) {
        val credentials = _state.value.credentials ?: return
        scope.launch {
            _state.update { state ->
                state.copy(
                    git = state.git.copy(
                        workspaceId = workspaceId,
                        diffPath = path,
                        diffStaged = staged,
                        diffLoading = true,
                        diffError = null,
                        diff = null,
                    ),
                )
            }
            try {
                val diff = api.gitDiff(credentials, workspaceId, path, staged)
                _state.update { state ->
                    if (state.git.workspaceId != workspaceId || state.git.diffPath != path) {
                        return@update state
                    }
                    state.copy(git = state.git.copy(diff = diff, diffLoading = false))
                }
            } catch (error: Exception) {
                _state.update { state ->
                    if (state.git.workspaceId != workspaceId || state.git.diffPath != path) {
                        return@update state
                    }
                    state.copy(git = state.git.copy(diffLoading = false, diffError = error.friendly()))
                }
            }
        }
    }

    fun clearGit() {
        _state.update { it.copy(git = GitState()) }
    }

    // ── stats & terminal ────────────────────────────────────────────────

    /** Load whole-log statistics and token usage for the open conversation. */
    fun loadStats() {
        val credentials = _state.value.credentials ?: return
        val session = _state.value.session ?: return
        if (session.statsLoading) return
        scope.launch {
            updateSession(session.sessionId) { it.copy(statsLoading = true, statsError = null) }
            try {
                val response = api.sessionStats(credentials, session.sessionId)
                updateSession(session.sessionId) { it.copy(stats = response, statsLoading = false) }
            } catch (error: Exception) {
                updateSession(session.sessionId) {
                    it.copy(statsLoading = false, statsError = error.friendly())
                }
            }
        }
    }

    /**
     * Open (or reattach to) the one terminal this device keeps for the
     * conversation, then poll its output. The Host picks the shell and cwd.
     */
    fun openTerminal() {
        val credentials = _state.value.credentials ?: return
        val session = _state.value.session ?: return
        if (session.terminal.starting) return
        terminalPollJob?.cancel()
        terminalPollJob = null
        scope.launch {
            updateSession(session.sessionId) { it.copy(terminal = TerminalSession(starting = true)) }
            try {
                val existing = api.terminals(credentials, session.sessionId).items.firstOrNull()
                val target: Terminal = existing
                    ?: api.createTerminal(credentials, session.sessionId).terminal
                    ?: error("宿主没有返回终端")
                updateSession(session.sessionId) {
                    it.copy(
                        terminal = TerminalSession(
                            terminalId = target.terminalId,
                            shell = target.shell,
                            cwd = target.cwd,
                            open = true,
                            running = target.running,
                            exitCode = target.exitCode,
                        ),
                    )
                }
                startTerminalPolling(credentials, session.sessionId, target.terminalId)
            } catch (error: Exception) {
                updateSession(session.sessionId) {
                    it.copy(terminal = TerminalSession(error = error.friendly()))
                }
            }
        }
    }

    private fun startTerminalPolling(credentials: Credentials, sessionId: String, terminalId: String) {
        terminalPollJob?.cancel()
        terminalPollJob = scope.launch {
            while (isActive) {
                val current = _state.value.session
                if (current == null || current.sessionId != sessionId ||
                    current.terminal.terminalId != terminalId || !current.terminal.open
                ) {
                    break
                }
                val page = try {
                    api.terminalOutput(credentials, sessionId, terminalId, current.terminal.next)
                } catch (error: Exception) {
                    updateSession(sessionId) { it.copy(terminal = it.terminal.copy(error = error.friendly())) }
                    break
                }
                updateSession(sessionId) { state ->
                    if (state.terminal.terminalId != terminalId) return@updateSession state
                    val merged = state.terminal.output + page.chunks.joinToString("") { it.text }
                    state.copy(
                        terminal = state.terminal.copy(
                            output = if (merged.length > MAX_TERMINAL_CHARS) {
                                merged.takeLast(MAX_TERMINAL_CHARS)
                            } else {
                                merged
                            },
                            next = page.next,
                            running = page.running,
                            exitCode = page.exitCode,
                            truncated = state.terminal.truncated || page.truncated,
                            hasMore = page.hasMore,
                            error = null,
                        ),
                    )
                }
                if (!page.running && page.chunks.isEmpty()) break
                delay(if (page.hasMore) 50 else 1000)
            }
        }
    }

    /** Write one line of input; polling picks the output up. */
    fun sendTerminal(text: String, submit: Boolean = true) {
        val credentials = _state.value.credentials ?: return
        val session = _state.value.session ?: return
        val terminal = session.terminal
        if (terminal.terminalId.isEmpty() || !terminal.open || text.isEmpty()) return
        scope.launch {
            try {
                api.terminalInput(credentials, session.sessionId, terminal.terminalId, text, submit)
                updateSession(session.sessionId) { it.copy(terminal = it.terminal.copy(error = null)) }
            } catch (error: Exception) {
                updateSession(session.sessionId) {
                    it.copy(terminal = it.terminal.copy(error = error.friendly()))
                }
            }
        }
    }

    fun clearTerminalError() {
        val session = _state.value.session ?: return
        updateSession(session.sessionId) { it.copy(terminal = it.terminal.copy(error = null)) }
    }

    /** Close the Host process and clear the local screen. */
    fun closeTerminal() {
        val credentials = _state.value.credentials
        val session = _state.value.session ?: return
        val terminal = session.terminal
        terminalPollJob?.cancel()
        terminalPollJob = null
        if (credentials != null && terminal.terminalId.isNotEmpty()) {
            scope.launch {
                runCatching { api.closeTerminal(credentials, session.sessionId, terminal.terminalId) }
            }
        }
        updateSession(session.sessionId) { it.copy(terminal = TerminalSession()) }
    }

    /** Stop polling and close the Host terminal when leaving the conversation. */
    private fun stopTerminal(session: ConversationState?) {
        terminalPollJob?.cancel()
        terminalPollJob = null
        if (session == null) return
        val terminal = session.terminal
        val credentials = _state.value.credentials ?: return
        if (terminal.terminalId.isEmpty()) return
        scope.launch {
            runCatching { api.closeTerminal(credentials, session.sessionId, terminal.terminalId) }
        }
    }

    // ── input ───────────────────────────────────────────────────────────

    /**
     * Send the draft. `mode` is `auto` (host decides), `queue` (wait for the
     * running turn) or `steer` (interrupt and guide); the host rejects invalid
     * combinations with a readable error.
     */
    fun send(text: String, mode: String = "auto") {
        val credentials = _state.value.credentials ?: return
        val session = _state.value.session ?: return
        val normalizedMode = when (mode) {
            "queue", "steer" -> mode
            else -> "auto"
        }
        val trimmed = text.trim()
        val images = session.draftImages
        val files = session.draftFiles
        if (trimmed.isEmpty() && images.isEmpty() && files.isEmpty()) return
        if (session.uploading) return
        val clientMessageId = "cm_${UUID.randomUUID().toString().replace("-", "").take(24)}"
        val localRefs = images.mapIndexed { index, image ->
            ImageAttachmentRef(
                attachmentId = "draft-$clientMessageId-$index",
                mediaType = image.mediaType,
                bytes = image.bytes.toLong(),
                width = 1,
                height = 1,
                name = image.name,
            )
        }
        val preview = buildString {
            append(trimmed)
            if (images.isNotEmpty()) {
                if (isNotEmpty()) append('\n')
                append("[图片 ×").append(images.size).append(']')
            }
            files.forEach {
                if (isNotEmpty()) append('\n')
                append("[文件] ").append(it.name)
            }
        }
        val wasBlank = session.blank
        val optimistic = ChatMessage(
            id = "local-$clientMessageId",
            role = "user",
            text = preview,
            seq = session.lastSeq + 1,
            time = System.currentTimeMillis(),
            clientMessageId = clientMessageId,
            attachments = localRefs,
        )
        _state.update { state ->
            val current = state.session ?: return@update state
            state.copy(
                session = current.copy(
                    outgoing = current.outgoing + optimistic,
                    draftImages = emptyList(),
                    draftFiles = emptyList(),
                    uploadError = null,
                    error = null,
                    blank = false,
                    modeError = null,
                ),
                attachmentImages = state.attachmentImages +
                    localRefs.mapIndexed { index, ref -> ref.attachmentId to images[index].data },
            )
        }
        val content = buildList {
            if (trimmed.isNotEmpty()) add(PromptContent.Text(trimmed))
            images.forEach { add(PromptContent.Image(it.mediaType, it.data, it.name)) }
            files.forEach { add(PromptContent.File(it.receiptId)) }
        }
        scope.launch {
            try {
                api.promptParts(credentials, session.sessionId, content, clientMessageId, mode = normalizedMode)
            } catch (error: Exception) {
                _state.update { state ->
                    val current = state.session ?: return@update state
                    state.copy(
                        session = current.copy(
                            outgoing = current.outgoing.filterNot { message -> message.clientMessageId == clientMessageId },
                            draftImages = if (current.draftImages.isEmpty()) images else current.draftImages,
                            draftFiles = if (current.draftFiles.isEmpty()) files else current.draftFiles,
                            error = error.friendly(),
                            blank = wasBlank,
                        ),
                        attachmentImages = state.attachmentImages - localRefs.map { it.attachmentId }.toSet(),
                    )
                }
            }
        }
    }

    fun cancel() {
        val credentials = _state.value.credentials ?: return
        val session = _state.value.session ?: return
        scope.launch {
            try {
                api.cancel(credentials, session.sessionId)
            } catch (error: Exception) {
                updateSession(session.sessionId) { it.copy(error = error.friendly()) }
            }
        }
    }

    fun answerApproval(rpcId: String, outcome: String, sessionId: String? = null) {
        scope.launch {
            val target = sessionId?.takeIf { it.isNotBlank() }
            // A notification action names its session; after a process restart
            // that conversation may not be the one currently open.
            if (target != null && _state.value.session?.sessionId != target) {
                openSessionById(target)
            }
            val session = if (target == null) {
                _state.value.session
                    ?: withTimeoutOrNull(20_000) { _state.first { it.session != null }.session }
            } else {
                _state.value.session?.takeIf { it.sessionId == target }
                    ?: withTimeoutOrNull(20_000) {
                        _state.first { it.session?.sessionId == target }.session
                    }
            } ?: return@launch
            val credentials = _state.value.credentials ?: return@launch
            try {
                api.answerApproval(credentials, rpcId, session.sessionId, outcome)
                updateSession(session.sessionId) { state ->
                    state.copy(pending = state.pending.filterNot { it.rpcId == rpcId })
                }
            } catch (error: Exception) {
                updateSession(session.sessionId) { it.copy(error = error.friendly()) }
            }
        }
    }

    fun answerQuestion(rpcId: String, answers: List<QuestionAnswerItem>) {
        val credentials = _state.value.credentials ?: return
        val session = _state.value.session ?: return
        scope.launch {
            try {
                api.answerQuestion(credentials, rpcId, session.sessionId, answers)
                updateSession(session.sessionId) { state ->
                    state.copy(pending = state.pending.filterNot { it.rpcId == rpcId })
                }
            } catch (error: Exception) {
                updateSession(session.sessionId) { it.copy(error = error.friendly()) }
            }
        }
    }

    // ── devices ─────────────────────────────────────────────────────────

    fun loadDevices() {
        val credentials = _state.value.credentials ?: return
        scope.launch {
            _state.update { it.copy(devicesLoading = true, devicesError = null) }
            try {
                val page = api.devices(credentials)
                _state.update {
                    it.copy(
                        devices = page.items,
                        devicesLoading = false,
                        myScope = page.items.firstOrNull { item -> item.current }?.scope ?: it.myScope,
                    )
                }
            } catch (error: Exception) {
                _state.update { it.copy(devicesLoading = false, devicesError = error.friendly()) }
            }
        }
    }

    fun revoke(deviceId: String) {
        val credentials = _state.value.credentials ?: return
        scope.launch {
            try {
                api.revoke(credentials, deviceId)
                if (deviceId == credentials.deviceId) forgetCurrent(credentials) else loadDevices()
            } catch (error: Exception) {
                _state.update { it.copy(devicesError = error.friendly()) }
            }
        }
    }

    /** Admin-only on the host; a 403 surfaces as a friendly devices error. */
    fun setScope(deviceId: String, nextScope: String) {
        val credentials = _state.value.credentials ?: return
        _state.update { it.copy(devicesError = null) }
        scope.launch {
            try {
                api.updateDevice(credentials, deviceId, nextScope)
                loadDevices()
            } catch (error: Exception) {
                _state.update { it.copy(devicesError = error.friendly()) }
            }
        }
    }

    /** Renaming yourself is allowed; renaming others needs an admin device. */
    fun renameDevice(deviceId: String, name: String) {
        val trimmed = name.trim()
        if (trimmed.isEmpty() || trimmed.length > 64) {
            _state.update { it.copy(devicesError = "设备名需为 1–64 个字符") }
            return
        }
        val credentials = _state.value.credentials ?: return
        _state.update { it.copy(devicesError = null) }
        scope.launch {
            try {
                val updated = api.updateDevice(credentials, deviceId, name = trimmed)
                val row = updated.device
                if (row != null) {
                    _state.update { current ->
                        current.copy(
                            devices = current.devices.map { device ->
                                if (device.deviceId == deviceId) row else device
                            },
                        )
                    }
                } else {
                    loadDevices()
                }
            } catch (error: Exception) {
                _state.update { it.copy(devicesError = error.friendly()) }
            }
        }
    }

    // ── stream application ──────────────────────────────────────────────

    private suspend fun applyEvent(credentials: Credentials, sessionId: String, event: SseEvent) {
        if (advancesWatermark(event)) {
            val seq = event.seq
            if (seq != null) {
                val watermark = _state.value.session?.takeIf { it.sessionId == sessionId }?.lastSeq ?: 0
                // Durable frames are replayed after a reconnect; drop what the
                // local window already has. Chunks/approvals reuse the watermark
                // and never reach this branch.
                if (seq <= watermark) return
                updateSession(sessionId) { it.copy(lastSeq = seq) }
            }
        }
        when (event) {
            is BaselineEvent -> onBaseline(credentials, sessionId, event)
            is UserMessageEvent -> {
                val message = event.data
                updateSession(sessionId) { state ->
                    state.copy(
                        items = mergeItems(listOf(message), state.items),
                        outgoing = state.outgoing.filterNot { it.clientMessageId != null && it.clientMessageId == message.clientMessageId },
                        draftText = "",
                        draftReasoning = "",
                        connected = true,
                        error = null,
                        blank = false,
                    )
                }
            }

            is ContextEvent -> {
                updateSession(sessionId) { state ->
                    state.copy(items = mergeItems(listOf(event.data), state.items), connected = true)
                }
            }

            is AssistantMessageEvent -> {
                val message = event.data
                updateSession(sessionId) { state ->
                    state.copy(
                        items = if (message.text.isNotBlank() || !message.reasoning.isNullOrBlank()) {
                            mergeItems(listOf(message), state.items)
                        } else {
                            state.items
                        },
                        draftText = "",
                        draftReasoning = "",
                        connected = true,
                    )
                }
            }

            is AssistantChunkEvent -> updateSession(sessionId) { state ->
                state.copy(
                    draftText = state.draftText + event.data.text,
                    draftReasoning = state.draftReasoning + (event.data.reasoning ?: ""),
                    connected = true,
                )
            }

            is TurnStartEvent -> updateSession(sessionId) {
                it.copy(
                    running = true,
                    draftText = "",
                    draftReasoning = "",
                    connected = true,
                    error = null,
                )
            }

            is TurnEndEvent -> updateSession(sessionId) {
                it.copy(
                    running = false,
                    connected = true,
                    draftText = "",
                    draftReasoning = "",
                    error = if (event.data.reason == "failed") {
                        "回合失败：${event.data.error ?: "宿主没有返回原因"}"
                    } else {
                        it.error
                    },
                )
            }

            is ToolCallEvent -> updateSession(sessionId) { state ->
                val node = ToolNode(
                    callId = event.data.callId,
                    name = event.data.name,
                    title = event.data.title,
                    status = "running",
                    arguments = event.data.arguments,
                    turn = event.data.turn,
                    step = event.data.step,
                    seq = event.seq ?: state.lastSeq,
                    time = event.time,
                )
                state.copy(items = mergeItems(listOf(node), state.items), connected = true)
            }

            is ToolResultEvent -> updateSession(sessionId) { state ->
                val existing = state.items.filterIsInstance<ToolNode>().firstOrNull { it.callId == event.data.callId }
                val node = (existing ?: ToolNode(
                    callId = event.data.callId,
                    name = "tool",
                    seq = event.seq ?: state.lastSeq,
                    time = event.time,
                )).copy(
                    status = if (event.data.isError) "error" else "ok",
                    summary = event.data.summary ?: existing?.summary,
                    output = event.data.output ?: existing?.output,
                    meta = event.data.meta ?: existing?.meta,
                    endedSeq = event.seq ?: existing?.endedSeq,
                    endedTime = event.time,
                )
                state.copy(items = mergeItems(listOf(node), state.items), connected = true)
            }

            is ApprovalRequestedEvent -> updateSession(sessionId) { state ->
                state.copy(pending = state.pending.filterNot { it.rpcId == event.data.rpcId } + event.data, connected = true)
            }

            is ApprovalResolvedEvent -> updateSession(sessionId) { state ->
                state.copy(pending = state.pending.filterNot { it.rpcId == event.data.approvalId })
            }

            is QuestionRequestedEvent -> updateSession(sessionId) { state ->
                state.copy(pending = state.pending.filterNot { it.rpcId == event.data.rpcId } + event.data, connected = true)
            }

            is QuestionResolvedEvent -> updateSession(sessionId) { state ->
                state.copy(pending = state.pending.filterNot { it.rpcId == event.data.rpcId })
            }

            is HeartbeatEvent -> updateSession(sessionId) {
                if (it.connected) it else it.copy(connected = true)
            }

            is ResyncRequiredEvent -> loadHistory(credentials, sessionId, reset = true)

            is ToolUpdateEvent -> updateSession(sessionId) { state ->
                val existing = state.items.filterIsInstance<ToolNode>().firstOrNull { it.callId == event.data.callId }
                if (existing == null) {
                    state
                } else {
                    state.copy(
                        items = mergeItems(
                            listOf(
                                existing.copy(
                                    status = "running",
                                    output = ((existing.output ?: "") + event.data.chunk).takeLast(64_000),
                                ),
                            ),
                            state.items,
                        ),
                        connected = true,
                    )
                }
            }

            is StreamErrorEvent -> updateSession(sessionId) {
                it.copy(error = event.data.message, connected = false)
            }
        }
    }

    private suspend fun onBaseline(credentials: Credentials, sessionId: String, event: BaselineEvent) {
        val data = event.data
        updateSession(sessionId) {
            it.copy(
                running = data.running,
                connected = true,
                pending = data.pendingInteractions,
                error = null,
            )
        }
        val state = _state.value.session ?: return
        if (state.sessionId != sessionId) return

        if (data.lastSeq < state.lastSeq) {
            loadHistory(credentials, sessionId, reset = true)
            return
        }
        if (data.lastSeq == state.lastSeq || state.lastSeq == 0L) return
        repairGap(credentials, sessionId, from = state.lastSeq, target = data.lastSeq)
    }

    /**
     * Fill a reconnect gap. The gateway walks history backwards until it can
     * prove continuity with the raw event seq, so one call covers the whole
     * retained gap; an unprovable gap asks for a full window rebuild.
     */
    private suspend fun repairGap(credentials: Credentials, sessionId: String, from: Long, target: Long) {
        updateSession(sessionId) {
            it.copy(repairing = true, repairFromSeq = from, repairTargetSeq = target)
        }
        try {
            val page = api.messages(credentials, sessionId, limit = 100, after = from)
            if (page.resyncRequired) {
                loadHistory(credentials, sessionId, reset = true)
            } else {
                updateSession(sessionId) {
                    it.copy(
                        items = if (page.items.isEmpty()) it.items else mergeItems(page.items, it.items),
                        lastSeq = maxOf(it.lastSeq, page.lastSeq, page.items.maxOfOrNull { item -> item.seq } ?: 0),
                        error = null,
                    )
                }
            }
        } catch (error: Exception) {
            updateSession(sessionId) { it.copy(error = error.friendly()) }
        } finally {
            updateSession(sessionId) { it.copy(repairing = false) }
        }
    }

    private suspend fun loadHistory(credentials: Credentials, sessionId: String, reset: Boolean) {
        try {
            val page = api.messages(credentials, sessionId, limit = 50)
            updateSession(sessionId) {
                it.copy(
                    items = if (reset) page.items else mergeItems(page.items, it.items),
                    lastSeq = maxOf(if (reset) 0 else it.lastSeq, page.lastSeq),
                    oldestSeq = page.oldestSeq ?: it.oldestSeq,
                    hasMore = page.hasMore,
                    loading = false,
                    error = null,
                )
            }
        } catch (error: Exception) {
            updateSession(sessionId) { it.copy(loading = false, error = error.friendly()) }
        }
    }

    private fun updateSession(sessionId: String, transform: (ConversationState) -> ConversationState) {
        _state.update { root ->
            val session = root.session
            if (session == null || session.sessionId != sessionId) root else root.copy(session = transform(session))
        }
    }

    private fun mergeItems(incoming: List<ChatItem>, current: List<ChatItem>): List<ChatItem> {
        val byKey = LinkedHashMap<String, ChatItem>()
        fun key(item: ChatItem): String = when (item) {
            is ChatMessage -> "m:${item.id}"
            is ToolNode -> "t:${item.callId}"
            is ContextNode -> "c:${item.id}"
        }
        current.forEach { byKey[key(it)] = it }
        for (item in incoming) {
            val existing = byKey[key(item)]
            byKey[key(item)] = if (existing is ToolNode && item is ToolNode) mergeTool(existing, item) else item
        }
        return byKey.values.sortedBy { it.seq }
    }

    /**
     * Durable frames carry a real seq and advance the watermark. Chunks,
     * heartbeats, approvals and questions reuse the watermark and must never
     * be deduplicated.
     */
    private fun advancesWatermark(event: SseEvent): Boolean = event is UserMessageEvent ||
        event is ContextEvent ||
        event is AssistantMessageEvent ||
        event is TurnStartEvent ||
        event is TurnEndEvent ||
        event is ToolCallEvent ||
        event is ToolResultEvent

    /** Keep the call identity from the call frame while taking the result fields. */
    private fun mergeTool(call: ToolNode, result: ToolNode): ToolNode = call.copy(        status = result.status,
        summary = result.summary ?: call.summary,
        output = result.output ?: call.output,
        meta = result.meta ?: call.meta,
        endedSeq = result.endedSeq ?: call.endedSeq,
        endedTime = result.endedTime ?: call.endedTime,
        title = call.title ?: result.title,
        arguments = call.arguments ?: result.arguments,
        turn = call.turn ?: result.turn,
        step = call.step ?: result.step,
    )

    private fun backoff(attempt: Int): Long = when (attempt) {
        0 -> 500
        1 -> 1_000
        2 -> 2_000
        3 -> 4_000
        else -> 8_000
    }

    private fun deviceName(): String = Build.MODEL?.takeIf { it.isNotBlank() } ?: "Android 设备"

    /** Trim a user-supplied origin and reject anything that is not http(s). */
    private fun normalizeUrl(raw: String): String? {
        val trimmed = raw.trim().trimEnd('/')
        if (!trimmed.startsWith("http://") && !trimmed.startsWith("https://")) return null
        return trimmed.takeIf { it.length > "https://".length }
    }

}
