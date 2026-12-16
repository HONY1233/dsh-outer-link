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
import java.io.IOException
import java.net.InetSocketAddress
import java.net.Proxy
import java.net.SocketTimeoutException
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
import kotlin.random.Random

/** Logical HTTP origin used only behind the P2P proxy; the tunnel forwards paths. */
private const val TUNNEL_ORIGIN = "http://dsh-tunnel.local"

/** Monotonic milliseconds for freshness checks; immune to wall-clock jumps. */
private fun monotonicMs(): Long = System.nanoTime() / 1_000_000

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
    /** True while an authenticated connection probe is in flight. */
    val connectionProbing: Boolean = false,
    /** Capabilities advertised by /capabilities for this host. */
    val features: List<String> = emptyList(),
    /** Host advertises the p2p capability (RTC gateway available). */
    val p2pSupported: Boolean = false,
    /** L2 peer state: valid|expiring|revoked|none. */
    val peerState: String = "valid",
    /** Closed reason code for the latest connection degradation. */
    val connectionReason: String? = null,
    /** Gateway contract date from /capabilities. */
    val contract: String = "",
    /** Monotonic timestamp of the latest route probe. */
    val lastProbeAtMs: Long? = null,
    /** Current reconnect tier in milliseconds; null while healthy. */
    val retryTierMs: Long? = null,
    /** Rehandshake attempts in the current recovery cycle. */
    val rehandshakeCount: Int = 0,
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
    /** Opaque plugin inventory revision for optimistic toggle checks. */
    val pluginRevision: String = "",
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

    /** Single-sentence UI projection (v1.1 layout refactor R0). */
    val connectionLine: ConnectionLine get() = connectionLine(connection, credentials != null)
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

/** Derived connection mode, state machine and signal for app chrome. */
data class ConnectionSummary(
    val mode: String = "offline",
    val label: String = "未连接",
    val signal: Int = 0,
    val latencyMs: Long? = null,
    val connected: Boolean = false,
    val phase: String = "offline",
    val generation: String? = null,
    val peerState: String = "none",
    val cursorState: String = "fresh",
    val channel: String? = null,
    val lastProbeAtMs: Long? = null,
    val reason: String? = null,
    val linkState: String = "unknown",
    val streamState: String = "down",
    val pendingApprovals: Int = 0,
    val pendingReplayed: Boolean = false,
    val rehandshakeCount: Int = 0,
    val retryTierMs: Long? = null,
    val contract: String = "",
)

/**
 * The one-line connection truth rendered by ConnectionDock.
 *
 * [word] is one of 可操作 / 等待 / 需你处理; [action] is one of the four
 * user-visible actions or null. Never derive online from `connected` alone.
 */
data class ConnectionLine(
    val sentence: String = "未连接",
    val word: String = "需你处理",
    val action: String? = "查看诊断",
    val signal: Int = 0,
    val stale: Boolean = true,
)

internal fun connectionLine(
    summary: ConnectionSummary,
    hasCredentials: Boolean = true,
): ConnectionLine {
    if (!hasCredentials) {
        return ConnectionLine(
            sentence = "未连接",
            word = "需你处理",
            action = "重新配对",
            signal = 0,
            stale = true,
        )
    }
    return when {
        summary.peerState == "revoked" -> ConnectionLine(
            sentence = "需重新配对",
            word = "需你处理",
            action = "重新配对",
            signal = 0,
            stale = true,
        )
        summary.reason == "state-incomplete" -> ConnectionLine(
            sentence = "未连接",
            word = "需你处理",
            action = "查看诊断",
            signal = 0,
            stale = true,
        )
        summary.phase == "offline" || summary.reason == "no-reachable-line" -> ConnectionLine(
            sentence = "未连接",
            word = "需你处理",
            action = "重新配对",
            signal = 0,
            stale = true,
        )
        summary.reason == "baseline-timeout" -> ConnectionLine(
            sentence = "仍未连上",
            word = "需你处理",
            action = "查看诊断",
            signal = 0,
            stale = true,
        )
        summary.phase == "connecting" -> ConnectionLine(
            sentence = "正在建立连接",
            word = "等待",
            action = null,
            signal = 0,
            stale = false,
        )
        summary.phase == "recovering" && summary.channel == "switching" -> ConnectionLine(
            sentence = "正在切换线路",
            word = "等待",
            action = null,
            signal = 0,
            stale = false,
        )
        summary.phase == "recovering" -> ConnectionLine(
            sentence = "重连中…",
            word = "等待",
            action = null,
            signal = 0,
            stale = false,
        )
        summary.phase == "connected" && summary.cursorState == "stale" -> ConnectionLine(
            sentence = "部分历史正在同步",
            word = "等待",
            action = null,
            signal = summary.signal.coerceIn(0, 4),
            stale = true,
        )
        summary.phase == "connected" && summary.peerState == "valid" -> ConnectionLine(
            sentence = if (summary.latencyMs != null) {
                "${summary.label} · ${summary.latencyMs}ms"
            } else {
                "${summary.label} · —"
            },
            word = "可操作",
            action = "探测线路",
            signal = if (summary.latencyMs == null) 3 else summary.signal.coerceIn(0, 4),
            stale = false,
        )
        else -> ConnectionLine(
            sentence = "未连接",
            word = "需你处理",
            action = "查看诊断",
            signal = 0,
            stale = true,
        )
    }
}

private fun routeKind(
    credentials: Credentials,
    state: AppState,
    current: TransportRow?,
    p2pActive: Boolean,
): String = when {
    p2pActive -> "p2p"
    state.tailnet.running && isTailnetUrl(credentials.baseUrl) -> "tailnet"
    isLoopbackUrl(credentials.baseUrl) -> "loopback"
    isCloudflareLine(credentials.baseUrl, current) -> "cloudflare"
    isLanUrl(credentials.baseUrl) -> "lan"
    else -> "https"
}

private fun routeLabel(mode: String): String = when (mode) {
    "p2p" -> "P2P 直连"
    "tailnet" -> "Tailnet"
    "loopback" -> "本机转发"
    "lan" -> "局域网"
    "cloudflare" -> "Cloudflare"
    else -> "公网 HTTPS"
}

/** Classify the active path and derive the four-layer connection summary. */
internal fun connectionSummary(state: AppState): ConnectionSummary {
    val credentials = state.credentials ?: return ConnectionSummary()
    val current = state.transports.firstOrNull { it.current }
    val session = state.session
    val p2pActive = state.p2pLine.active
    val peer = when (state.peerState) {
        "valid", "expiring", "revoked", "none" -> state.peerState
        else -> "none"
    }
    // A route only counts as online after an authenticated probe (or a live
    // stream) proved it works. Unknown/unprobed lines stay offline.
    val verified = when {
        session != null -> session.connected &&
            if (p2pActive) current?.reachable == true else current?.reachable != false
        else -> current?.reachable == true
    }
    val probing = state.p2pLine.starting || state.transportProbing || state.connectionProbing
    val phase = when {
        peer == "none" || peer == "revoked" -> "offline"
        verified -> "connected"
        probing -> "connecting"
        session != null -> "recovering"
        else -> "offline"
    }
    val connected = phase == "connected"
    val mode = if (connected) routeKind(credentials, state, current, p2pActive) else "offline"
    val label = if (connected) routeLabel(mode) else "未连接"
    val latency = if (connected) {
        when {
            p2pActive -> state.p2p.latencyMs ?: state.p2pTunnel.healthMs ?: current?.latencyMs
            else -> current?.latencyMs
        }
    } else {
        null
    }
    val rawSignal = when {
        !connected -> 0
        latency == null -> 3
        latency <= 80 -> 4
        latency <= 200 -> 3
        latency <= 500 -> 2
        else -> 1
    }
    val channel = when {
        connected -> mode
        probing -> "switching"
        else -> null
    }
    val linkState = when {
        peer == "revoked" -> "down"
        current?.reachable == true || p2pActive -> "up"
        current?.reachable == false -> "down"
        session?.connected == true -> "up"
        else -> "unknown"
    }
    val streamState = when {
        session == null -> "down"
        session.connected -> "live"
        session.repairing -> "rebuilding"
        else -> "reopening"
    }
    val cursorState = session?.cursorState?.takeIf { it in setOf("fresh", "buffered", "stale") } ?: "fresh"
    return ConnectionSummary(
        mode = mode,
        label = label,
        signal = rawSignal.coerceIn(0, 4),
        latencyMs = latency,
        connected = connected,
        phase = phase,
        generation = session?.generation,
        peerState = peer,
        cursorState = cursorState,
        channel = channel,
        lastProbeAtMs = state.lastProbeAtMs,
        reason = if (peer == "revoked") "peer-revoked" else state.connectionReason,
        linkState = linkState,
        streamState = streamState,
        pendingApprovals = (session?.pending?.size ?: 0).coerceAtLeast(0),
        pendingReplayed = session?.pendingReplayed ?: false,
        rehandshakeCount = state.rehandshakeCount.coerceAtLeast(0),
        retryTierMs = state.retryTierMs,
        contract = state.contract,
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
    /** Baseline generation for the current stream, when the host sends one. */
    val generation: String? = null,
    /** Monotonic timestamp of the latest applied baseline, for timeout detection. */
    val baselineAtMs: Long? = null,
    /** Cursor health: fresh|buffered|stale. */
    val cursorState: String = "fresh",
    /** Pending interactions from the first baseline were accounted for. */
    val pendingReplayed: Boolean = false,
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
                peerState = "none",
            )
        } ?: AppState(),
    )
    val state: StateFlow<AppState> = _state.asStateFlow()

    private var streamJob: Job? = null
    private var terminalPollJob: Job? = null
    /** Root sessions to return to after opening a subagent child. */
    private val parentStack = ArrayDeque<SessionRow>()
    private val suppressTunnelClose = AtomicBoolean(false)
    private val connectionProbeRunning = AtomicBoolean(false)
    private val tunnelFallback = AtomicBoolean(false)
    private var lastConnectionProbeAt: Long? = null
    private var tunnelRetryJob: Job? = null
    private var p2pTunnelFailures = 0
    private var lastRehandshakeAt: Long? = null
    private val idempotencyKeys = mutableMapOf<String, Pair<String, String>>()

    /** The single "smart connection" switch is stored in the legacy autoTransport flag. */
    private fun smartEnabled(credentials: Credentials): Boolean =
        credentials.autoTransport || credentials.tunnelEnabled

    private fun hasTailnetCandidate(credentials: Credentials): Boolean =
        isTailnetUrl(credentials.baseUrl) ||
            allLines(credentials, _state.value.hostLines).any { isTailnetUrl(it.url) }

    private fun shouldRunTailnet(credentials: Credentials): Boolean =
        credentials.tailnetEnabled ||
            (smartEnabled(credentials) && hasTailnetCandidate(credentials)) ||
            isTailnetUrl(credentials.baseUrl)

    private fun idempotencyKey(slot: String, signature: String): String {
        val existing = idempotencyKeys[slot]
        if (existing != null && existing.first == signature) return existing.second
        val key = "idem_${UUID.randomUUID().toString().replace("-", "").take(24)}"
        idempotencyKeys[slot] = signature to key
        return key
    }

    private fun clearIdempotencyKey(slot: String) {
        idempotencyKeys.remove(slot)
    }

    init {
        p2p?.onTunnelClosed = {
            val credentials = _state.value.credentials
            if (!suppressTunnelClose.get() && credentials != null && smartEnabled(credentials)) {
                installApiForActive()
                _state.update { current ->
                    current.copy(
                        p2pLine = P2pLineStatus(error = "P2P 线路已断开，已回退直连"),
                        p2p = current.p2p.copy(connected = false, error = "P2P 线路已断开"),
                        transports = current.transports.map { row ->
                            if (row.current) row.copy(reachable = false, error = "P2P 线路已断开，正在检测直连") else row
                        },
                        transportError = "P2P 线路已断开，正在切换直连",
                        connectionReason = "transport-error",
                    )
                }
                scope.launch {
                    probeCurrentAndApply()
                    refreshSessions()
                }
                scheduleTunnelRetry()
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
                    val activeCredentials = _state.value.credentials
                    val enabled = activeCredentials != null && shouldRunTailnet(activeCredentials)
                    val smart = activeCredentials != null && smartEnabled(activeCredentials)
                    if (enabled && status.running && !wasRunning) {
                        installApiForActive()
                        if (smart) autoSelectTransport()
                        else scope.launch {
                            probeCurrentAndApply()
                            refreshSessions()
                        }
                    } else if (status.running != wasRunning && !status.running) {
                        installApiForActive()
                        if (enabled) {
                            _state.update { current ->
                                current.copy(
                                    transports = current.transports.map { row ->
                                        if (row.current) row.copy(reachable = null, latencyMs = null, error = null) else row
                                    },
                                )
                            }
                            if (smart) autoSelectTransport() else scope.launch {
                                probeCurrentAndApply()
                                refreshSessions()
                            }
                        }
                    }
                    wasRunning = status.running
                }
            }
            _state.value.credentials?.takeIf { shouldRunTailnet(it) }?.let {
                client.start(hostname = tailnetHostname(it))
            }
        }
    }

    /** Exponential P2P retry: 10s → 20s → 40s → 60s → 120s. */
    private fun scheduleTunnelRetry() {
        val credentials = _state.value.credentials ?: return
        if (!smartEnabled(credentials) || !_state.value.p2pSupported) return
        val delayMs = when (p2pTunnelFailures) {
            0 -> 10_000L
            1 -> 20_000L
            2 -> 40_000L
            3 -> 60_000L
            else -> 120_000L
        }
        p2pTunnelFailures = (p2pTunnelFailures + 1).coerceAtMost(4)
        tunnelRetryJob?.cancel()
        tunnelRetryJob = scope.launch {
            delay(delayMs)
            val active = _state.value.credentials ?: return@launch
            if (!smartEnabled(active) || !_state.value.p2pSupported) return@launch
            if (_state.value.p2pLine.starting || p2p?.tunnel != null) return@launch
            maybeAutoTunnel()
        }
    }

    private fun resetTunnelRetry() {
        tunnelRetryJob?.cancel()
        tunnelRetryJob = null
        p2pTunnelFailures = 0
    }

    private fun closeTunnelNow() {
        tunnelRetryJob?.cancel()
        tunnelRetryJob = null
        suppressTunnelClose.set(true)
        p2p?.closeTunnel()
        suppressTunnelClose.set(false)
        _state.update { current ->
            current.copy(
                p2pLine = P2pLineStatus(),
                p2p = current.p2p.copy(connected = false, error = null),
                p2pTunnel = P2pTunnelStatus(),
            )
        }
        installApiForActive()
    }

    fun start() {
        val credentials = _state.value.credentials ?: return
        if (shouldRunTailnet(credentials)) tailnet?.start(hostname = tailnetHostname(credentials))
        scope.launch {
            refreshHostLinesNow()
            autoSelectTransport()
        }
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
        if (credentials != null && shouldRunTailnet(credentials) &&
            _state.value.tailnet.state in setOf("error", "stopped")
        ) {
            // A failed node is not retried by itself; restart it on resume.
            tailnet?.stop()
            tailnet?.start(hostname = tailnetHostname(credentials))
        }
        resetTunnelRetry()
        lastConnectionProbeAt = null
        scope.launch {
            refreshHostLinesNow()
            autoSelectTransport()
        }
    }

    /**
     * A new default network invalidates the ICE path. The local proxy keeps its
     * port but the peer connection is rebuilt (ICE restart lands later).
     */
    fun onNetworkAvailable() {
        val credentials = _state.value.credentials ?: return
        resetTunnelRetry()
        lastConnectionProbeAt = null
        if (smartEnabled(credentials) && _state.value.p2pLine.active) {
            restartTunnel()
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
        resetTunnelRetry()
        _state.update { current ->
            current.copy(
                p2pLine = P2pLineStatus(),
                p2p = current.p2p.copy(connected = false),
                transports = current.transports.map { row ->
                    if (row.current) row.copy(reachable = null, latencyMs = null, error = null) else row
                },
                session = current.session?.let { session ->
                    if (session.connected) session.copy(connected = false) else session
                },
            )
        }
        ensureTunnel()
    }

    /**
     * One switch for line probing, automatic failover, P2P and Tailnet.
     * Enabling starts with an authenticated probe of every line, then P2P if
     * eligible; disabling pins the chosen line and tears down P2P.
     */
    fun setSmartConnection(enabled: Boolean) {
        val credentials = _state.value.credentials ?: return
        val tailnetWanted = hasTailnetCandidate(credentials)
        val tailnetNeeded = if (enabled) tailnetWanted else isTailnetUrl(credentials.baseUrl)
        val next = credentials.copy(
            autoTransport = enabled,
            tunnelEnabled = enabled,
            tailnetEnabled = tailnetNeeded,
        )
        store.save(next)
        lastConnectionProbeAt = null
        resetTunnelRetry()
        if (!enabled) {
            closeTunnelNow()
        }
        _state.update { current ->
            current.copy(
                credentials = next,
                p2pLine = if (!enabled) P2pLineStatus() else current.p2pLine,
                p2pTunnel = if (!enabled) P2pTunnelStatus() else current.p2pTunnel,
                p2p = if (!enabled) current.p2p.copy(connected = false, error = null) else current.p2p,
                transports = if (!enabled) {
                    current.transports.map { row ->
                        if (row.current) row.copy(reachable = null, latencyMs = null, error = null) else row
                    }
                } else {
                    current.transports
                },
                transportError = null,
                connectionReason = null,
                retryTierMs = null,
            )
        }
        if (enabled) {
            if (tailnetWanted && tailnet?.socksPort == null) {
                tailnet?.start(hostname = tailnetHostname(next))
            }
            scope.launch {
                refreshHostLinesNow()
                autoSelectTransport()
            }
        } else {
            if (!tailnetNeeded) tailnet?.stop()
            scope.launch {
                _state.update { it.copy(connectionProbing = true) }
                try {
                    probeCurrentAndApply()
                } finally {
                    _state.update { it.copy(connectionProbing = false) }
                }
                refreshSessions()
            }
        }
    }

    /** Legacy bridge method: P2P is now governed by the smart-connection switch. */
    fun setP2pTunnel(enabled: Boolean) = setSmartConnection(enabled)

    /**
     * Establish the data-channel route and point OkHttp at the loopback proxy.
     * The persisted origin stays the gateway, so a restart can renegotiate.
     */
    private fun ensureTunnel() {
        val credentials = _state.value.credentials ?: return
        if (!smartEnabled(credentials) || !_state.value.p2pSupported) return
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
            if (!_state.value.p2pLine.active) {
                _state.update {
                    it.copy(p2pLine = P2pLineStatus(starting = true, localUrl = existing.localUrl))
                }
            }
            scope.launch { verifyTunnel(credentials, existing.localUrl) }
            return
        }
        scope.launch {
            _state.update { it.copy(p2pLine = P2pLineStatus(starting = true)) }
            val result = runCatching { client.startTunnel(credentials.baseUrl, credentials.credential) }
            result.onSuccess { tunnel ->
                installTunnelApi(tunnel.port)
                // The channel can be open while the HTTP tunnel is unusable
                // (bad proxy request, dead peer, rejected credential). Verify
                // an authenticated round trip before telling the UI it is up.
                verifyTunnel(credentials, tunnel.localUrl)
            }.onFailure { error ->
                installApiForActive()
                val authFailure = isAuthFailure(error)
                val message = if (authFailure) "P2P 鉴权失败，已回退直连" else (error.message ?: "P2P 线路建立失败")
                _state.update {
                    it.copy(
                        p2pLine = P2pLineStatus(error = message),
                        p2p = it.p2p.copy(connected = false, error = error.friendly()),
                        transportError = error.friendly(),
                        connectionReason = if (authFailure) "auth-failed" else "transport-error",
                    )
                }
                scope.launch {
                    probeCurrentAndApply()
                    refreshSessions()
                }
                if (!authFailure) scheduleTunnelRetry()
            }
        }
    }

    /**
     * Prove the tunnel carries an authenticated v2 request, not just TCP. On
     * failure fall back to the direct/socks route and re-probe that route so
     * the UI never keeps a green P2P badge over a dead proxy.
     */
    private suspend fun verifyTunnel(credentials: Credentials, localUrl: String?) {
        try {
            val latency = authenticatedRoundTrip(api, credentials, credentials.baseUrl)
            _state.update { current ->
                if (current.credentials?.deviceId != credentials.deviceId) current
                else current.copy(
                    p2pLine = P2pLineStatus(
                        active = true,
                        localUrl = localUrl ?: current.p2pLine.localUrl,
                    ),
                    p2p = current.p2p.copy(
                        connected = true,
                        latencyMs = latency,
                        error = null,
                    ),
                    transports = current.transports.map { row ->
                        if (!row.current) row else row.copy(
                            reachable = true,
                            latencyMs = latency,
                            error = null,
                        )
                    },
                    transportError = null,
                    peerState = "valid",
                    connectionReason = null,
                    lastProbeAtMs = monotonicMs(),
                )
            }
            resetTunnelRetry()
            refreshSessions()
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: Exception) {
            val authFailure = isAuthFailure(error)
            fallbackFromTunnel(
                message = if (authFailure) "P2P 鉴权失败，已回退直连" else "P2P 隧道不可用，已回退直连",
                detail = error.friendly(),
                scheduleRetry = !authFailure,
            )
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
        if (smartEnabled(credentials) && p2p?.tunnel != null) return
        api = if (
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
        _state.update { current ->
            current.copy(
                credentials = next,
                tailnet = current.tailnet.copy(error = ""),
                transports = if (!enabled) {
                    current.transports.map { row ->
                        if (row.current) row.copy(reachable = null, latencyMs = null, error = null) else row
                    }
                } else {
                    current.transports
                },
                transportError = null,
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
                scope.launch {
                    probeCurrentAndApply()
                    refreshSessions()
                }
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

    /** Legacy bridge entry point; all automatic behaviour is one switch now. */
    fun setAutoTransport(enabled: Boolean) = setSmartConnection(enabled)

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
        lastConnectionProbeAt = null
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
        if (shouldRunTailnet(credentials)) {
            tailnet?.start(hostname = tailnetHostname(credentials))
        } else {
            tailnet?.stop()
        }
        installApiForActive()
        scope.launch {
            if (hostLines == null) refreshHostLinesNow()
            autoSelectTransport()
        }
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
        if (_state.value.transportProbing) return
        refreshHostLines()
        val urls = candidateUrls(credentials)
        scope.launch {
            _state.update { it.copy(transportProbing = true, transportError = null) }
            lastConnectionProbeAt = monotonicMs()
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
        if (!smartEnabled(credentials)) {
            scope.launch {
                probeCurrentAndApply()
                refreshSessions()
            }
            return
        }
        if (_state.value.transportProbing) return
        scope.launch { probeAndSelect(credentials) }
    }

    private fun routePriority(url: String, current: TransportRow?): Int = when {
        isLoopbackUrl(url) -> 0
        isLanUrl(url) -> 1
        isTailnetUrl(url) -> 2
        isCloudflareLine(url, current) -> 3
        else -> 4
    }

    /** Probe all lines, obey hysteresis, then optionally establish P2P. */
    private suspend fun probeAndSelect(credentials: Credentials) {
        // If P2P is already active, verify it rather than probing direct lines.
        if (_state.value.p2pLine.active && p2p?.tunnel != null) {
            probeCurrentAndApply()
            refreshSessions()
            return
        }
        _state.update { it.copy(transportProbing = true, connectionProbing = true, transportError = null) }
        lastConnectionProbeAt = monotonicMs()
        try {
            val candidates = candidateUrls(credentials)
            val results = coroutineScope {
                candidates.map { url -> async { probe(url) } }.awaitAll()
            }
            _state.update { current ->
                current.copy(
                    transportProbing = false,
                    connectionProbing = false,
                    transports = applyProbes(
                        transportsFor(current.credentials ?: credentials, current.hostLines),
                        results,
                    ),
                    peerState = when {
                        results.any { it.authFailure } && results.none { it.reachable } -> "revoked"
                        results.any { it.reachable } -> "valid"
                        else -> current.peerState
                    },
                    connectionReason = if (results.none { it.reachable }) "no-reachable-line" else null,
                    lastProbeAtMs = monotonicMs(),
                )
            }
            val reachable = results.filter { it.reachable }
            if (reachable.isEmpty()) {
                _state.update { it.copy(transportError = "所有线路都不可达，正在重试") }
                return
            }
            val currentResult = reachable.firstOrNull { it.url == credentials.baseUrl }
            val best = reachable.sortedWith(
                compareBy<ProbeResult> { routePriority(it.url, null) }
                    .thenBy { it.latencyMs ?: Long.MAX_VALUE },
            ).first()
            // Hysteresis: stay on a working current line unless a strictly
            // higher-priority class is available.
            val chosen = if (
                currentResult != null &&
                routePriority(currentResult.url, null) <= routePriority(best.url, null)
            ) currentResult else best
            if (!sameUrl(chosen.url, credentials.baseUrl)) {
                persistActiveUrl(chosen.url, manual = false)
            }
            maybeAutoTunnel()
            refreshSessions()
        } finally {
            _state.update { it.copy(transportProbing = false, connectionProbing = false) }
        }
    }

    private fun maybeAutoTunnel() {
        val credentials = _state.value.credentials ?: return
        if (!smartEnabled(credentials) || !_state.value.p2pSupported) return
        // Loopback/adb reverse is already local and faster than ICE.
        if (isLoopbackUrl(credentials.baseUrl)) return
        if (_state.value.p2pLine.starting || p2p?.tunnel != null) return
        ensureTunnel()
    }

    /** Switch the active origin and restart the session list against it. */
    fun selectTransport(url: String) {
        val credentials = _state.value.credentials ?: return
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
        // Manual selection pins the line and disables smart auto-switching.
        resetTunnelRetry()
        closeTunnelNow()
        val base = _state.value.credentials!!
        val pinned = base.copy(
            autoTransport = false,
            tunnelEnabled = false,
            tailnetEnabled = isTailnetUrl(selected),
        )
        store.save(pinned)
        _state.update { it.copy(credentials = pinned) }
        persistActiveUrl(selected, manual = true) ?: return
        if (isTailnetUrl(selected)) {
            tailnet?.start(hostname = tailnetHostname(_state.value.credentials ?: base))
        }
        scope.launch { probeCurrentAndApply() }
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
                transports = mergeTransportRows(
                    transportsFor(next, it.hostLines),
                    it.transports,
                ),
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
                transports = mergeTransportRows(
                    transportsFor(next, it.hostLines),
                    it.transports,
                ),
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
                transports = mergeTransportRows(
                    transportsFor(next, current.hostLines),
                    current.transports,
                ),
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

    /** Rebuild the line list without discarding verified reachability/latency. */
    private fun mergeTransportRows(
        fresh: List<TransportRow>,
        existing: List<TransportRow>,
    ): List<TransportRow> = fresh.map { row ->
        val previous = existing.firstOrNull { sameUrl(it.url, row.url) }
        if (previous == null) row
        else row.copy(
            reachable = previous.reachable,
            latencyMs = previous.latencyMs,
            error = previous.error,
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
        scope.launch { refreshHostLinesNow() }
    }

    /** Fetch host lines and capability discovery before transport selection. */
    private suspend fun refreshHostLinesNow() {
        val credentials = _state.value.credentials ?: return
        val caps = runCatching { api.capabilities(credentials.baseUrl) }.getOrNull() ?: return
        val saved = _state.value.credentials?.lines?.size ?: 0
        val hostLines = caps.lines
            .filter { it.source == "host" && it.transport == "http" }
            .take((Lines.MAX - saved).coerceAtLeast(0))
        val supportsP2p = caps.features.contains("p2p")
        _state.update { current ->
            val active = current.credentials ?: credentials
            current.copy(
                hostLines = hostLines,
                webUiUrl = caps.webUi?.url.orEmpty(),
                features = caps.features,
                p2pSupported = supportsP2p,
                contract = caps.contract.orEmpty(),
                transports = mergeTransportRows(
                    transportsFor(active, hostLines),
                    current.transports,
                ),
            )
        }
    }

    private suspend fun probe(url: String, forceDirect: Boolean = false): ProbeResult {
        val credentials = _state.value.credentials
            ?: return ProbeResult(url = url, reachable = false, error = "未配对")
        if (!forceDirect && isTailnetOrigin(url)) {
            val port = tailnet?.socksPort
                ?: return ProbeResult(url = url, reachable = false, error = "Tailnet 未就绪")
            return probeWith(socksApi(port), credentials, url)
        }
        return probeWith(directApi, credentials, url)
    }

    /**
     * A line is usable only when the public health check AND an authenticated,
     * E2EE round trip succeed. Older hosts without `/connection` fall back to
     * an authenticated session list so rolled-back gateways stay compatible.
     */
    private suspend fun probeWith(client: DshApi, credentials: Credentials, url: String): ProbeResult {
        return try {
            val latency = authenticatedRoundTrip(client, credentials, url)
            ProbeResult(url = url, reachable = true, latencyMs = latency)
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: Exception) {
            ProbeResult(
                url = url,
                reachable = false,
                error = error.friendly(),
                authFailure = isAuthFailure(error),
            )
        }
    }

    private suspend fun authenticatedRoundTrip(
        client: DshApi,
        credentials: Credentials,
        url: String,
    ): Long {
        val start = System.nanoTime()
        val health = client.health(url)
        try {
            authenticatedCall(client, credentials, url)
        } catch (error: ApiException) {
            // A phone clock change (NTP/DST/user edit) makes every signed
            // request fail until the stored offset is refreshed. /health is
            // public and carries server time, so repair clock-skew once here.
            if (error.status == 401 && error.code == "clock-skew" && health.time > 0) {
                val calibrated = credentials.copy(
                    serverTime = health.time,
                    clockOffsetMs = health.time - System.currentTimeMillis(),
                )
                adoptClockOffset(credentials, calibrated)
                authenticatedCall(client, calibrated, url)
            } else {
                throw error
            }
        }
        return ((System.nanoTime() - start) / 1_000_000).coerceAtLeast(1)
    }

    private suspend fun authenticatedCall(
        client: DshApi,
        credentials: Credentials,
        url: String,
    ) {
        try {
            client.connection(credentials, baseUrl = url)
        } catch (error: ApiException) {
            if (error.status != 404) throw error
            // Gateway before /connection support: any authenticated endpoint
            // still proves credential, clock skew and envelope handling.
            client.sessions(credentials, baseUrl = url)
        }
    }

    private fun adoptClockOffset(original: Credentials, calibrated: Credentials) {
        val active = _state.value.credentials ?: return
        if (active.deviceId != original.deviceId) return
        val stored = store.save(calibrated)
        if (sameUrl(active.baseUrl, original.baseUrl)) {
            _state.update { current ->
                if (current.credentials?.deviceId != calibrated.deviceId) current
                else current.copy(credentials = stored)
            }
        }
    }

    private fun isAuthFailure(error: Throwable): Boolean =
        error is ApiException && error.status == 401

    private fun isConnectivityFailure(error: Throwable): Boolean = when (error) {
        // 401 means revoked/expired credential or bad clock: the app cannot use
        // the host even though packets arrive. Other 4xx/5xx are endpoint
        // errors surfaced by the calling screen, not proof the link is dead.
        is ApiException -> error.status == 401
        is IOException -> true
        else -> false
    }

    /**
     * Mark the current route healthy after a proven authenticated exchange.
     * Only updates the active host/line so an in-flight request from a host the
     * user already switched away from cannot resurrect stale UI state.
     */
    private fun markConnectionOk(baseUrl: String, latencyMs: Long? = null) {
        val credentials = _state.value.credentials ?: return
        if (!sameUrl(credentials.baseUrl, baseUrl)) return
        _state.update { current ->
            val active = current.credentials ?: return@update current
            if (active.deviceId != credentials.deviceId || !sameUrl(active.baseUrl, baseUrl)) {
                return@update current
            }
            val rows = if (current.transports.any { it.current }) {
                current.transports.map { row ->
                    if (!row.current) row else row.copy(
                        reachable = true,
                        latencyMs = latencyMs ?: row.latencyMs,
                        error = null,
                    )
                }
            } else {
                transportsFor(active, current.hostLines).map { row ->
                    if (!row.current) row else row.copy(reachable = true, latencyMs = latencyMs)
                }
            }
            current.copy(
                transports = rows,
                transportError = null,
                peerState = "valid",
                connectionReason = null,
                retryTierMs = null,
                lastProbeAtMs = monotonicMs(),
                p2p = if (smartEnabled(active) && current.p2pLine.active) {
                    current.p2p.copy(connected = true, error = null)
                } else {
                    current.p2p
                },
            )
        }
    }

    /**
     * A request through the active route failed at the link/auth layer. Clear
     * the optimistic online flag immediately instead of waiting for the SSE
     * watchdog, and leave a P2P tunnel if that is the broken hop.
     */
    private fun markConnectionFailure(baseUrl: String, error: Throwable) {
        val credentials = _state.value.credentials ?: return
        if (!sameUrl(credentials.baseUrl, baseUrl)) return
        _state.update { current ->
            val active = current.credentials ?: return@update current
            if (active.deviceId != credentials.deviceId || !sameUrl(active.baseUrl, baseUrl)) {
                return@update current
            }
            val authFailure = isAuthFailure(error)
            current.copy(
                transports = current.transports.map { row ->
                    if (!row.current) row else row.copy(
                        reachable = false,
                        error = error.friendly(),
                    )
                },
                transportError = error.friendly(),
                peerState = if (authFailure) "revoked" else "expiring",
                connectionReason = if (authFailure) "auth-failed" else "transport-error",
                lastProbeAtMs = monotonicMs(),
                session = current.session?.let { session ->
                    if (session.connected) {
                        session.copy(connected = false, error = error.friendly())
                    } else {
                        session
                    }
                },
            )
        }
        val p2pActive = _state.value.credentials?.let { smartEnabled(it) } == true && _state.value.p2pLine.active
        if (p2pActive) {
            val authFailure = isAuthFailure(error)
            fallbackFromTunnel(
                message = if (authFailure) "P2P 鉴权失败，已回退直连" else "P2P 线路不可用，已回退直连",
                detail = error.friendly(),
                scheduleRetry = !authFailure,
            )
        }
    }

    /**
     * Run one authenticated API call and feed its link-level outcome back into
     * connection health. Business errors (403/404/409/...) still go to callers.
     */
    private suspend fun <T> track(credentials: Credentials, block: suspend () -> T): T {
        return try {
            val value = block()
            markConnectionOk(credentials.baseUrl)
            value
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: Exception) {
            if (isConnectivityFailure(error)) markConnectionFailure(credentials.baseUrl, error)
            throw error
        }
    }

    /**
     * Tear down a dead P2P tunnel, install the direct/socks client, and probe
     * that fallback route before allowing the UI to show green again.
     */
    private fun fallbackFromTunnel(message: String, detail: String?, scheduleRetry: Boolean) {
        if (!tunnelFallback.compareAndSet(false, true)) return
        try {
            if (p2p?.tunnel != null) {
                suppressTunnelClose.set(true)
                p2p?.closeTunnel()
                suppressTunnelClose.set(false)
            }
            installApiForActive()
            val credentials = _state.value.credentials
            if (credentials != null) {
                _state.update { current ->
                    if (current.credentials?.deviceId != credentials.deviceId) current
                    else current.copy(
                        p2pLine = P2pLineStatus(error = message),
                        p2p = current.p2p.copy(connected = false, error = detail ?: message),
                        transports = current.transports.map { row ->
                            if (!row.current) row else row.copy(
                                reachable = false,
                                error = detail ?: message,
                            )
                        },
                        transportError = detail ?: current.transportError,
                    )
                }
                scope.launch {
                    probeCurrentAndApply()
                    refreshSessions()
                }
            }
            if (scheduleRetry) scheduleTunnelRetry()
        } finally {
            tunnelFallback.set(false)
        }
    }

    /**
     * Probe the active origin (including through the P2P tunnel) and apply the
     * result. When P2P fails this triggers the direct fallback path.
     */
    private suspend fun probeCurrentAndApply() {
        val credentials = _state.value.credentials ?: return
        val url = credentials.baseUrl
        val result = probe(url)
        val p2pActive = smartEnabled(credentials) && _state.value.p2pLine.active
        _state.update { current ->
            val active = current.credentials ?: return@update current
            if (active.deviceId != credentials.deviceId || !sameUrl(active.baseUrl, url)) {
                return@update current
            }
            var next = current.copy(
                transports = applyProbes(current.transports, listOf(result)),
            )
            val tunnelActive = smartEnabled(active) && current.p2pLine.active
            if (tunnelActive) {
                next = if (result.reachable) {
                    next.copy(
                        p2p = next.p2p.copy(
                            connected = true,
                            latencyMs = result.latencyMs ?: next.p2p.latencyMs,
                            error = null,
                        ),
                        transportError = null,
                    )
                } else {
                    next.copy(
                        p2p = next.p2p.copy(connected = false, error = result.error),
                    )
                }
            } else if (result.reachable) {
                next = next.copy(transportError = null)
            }
            next.copy(
                peerState = when {
                    result.reachable -> "valid"
                    result.authFailure -> "revoked"
                    else -> if (next.peerState == "revoked") "revoked" else "expiring"
                },
                connectionReason = when {
                    result.reachable -> null
                    result.authFailure -> "auth-failed"
                    else -> "no-reachable-line"
                },
                lastProbeAtMs = monotonicMs(),
            )
        }
        if (p2pActive && !result.reachable) {
            fallbackFromTunnel(
                message = if (result.authFailure) "P2P 鉴权失败，已回退直连" else "P2P 线路不可用，已回退直连",
                detail = result.error,
                scheduleRetry = !result.authFailure,
            )
        }
    }

    /** Tailscale hands out 100.64.0.0/10 and fd7a:115c:a1e0::/48 addresses. */
    private fun isTailnetOrigin(url: String): Boolean = isTailnetUrl(url)

    private data class ProbeResult(
        val url: String,
        val reachable: Boolean,
        val latencyMs: Long? = null,
        val error: String? = null,
        val authFailure: Boolean = false,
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
            val rows = if (current.transports.isNotEmpty()) {
                current.transports.map { row ->
                    val selected = sameUrl(row.url, next.baseUrl)
                    row.copy(
                        current = selected,
                        reachable = if (manual && selected) null else row.reachable,
                        latencyMs = if (manual && selected) null else row.latencyMs,
                        error = if (manual && selected) null else row.error,
                    )
                }
            } else {
                transportsFor(next, current.hostLines)
            }
            current.copy(
                credentials = next,
                transports = rows,
                transportError = null,
                connectionReason = if (!manual && next.baseUrl != credentials.baseUrl) "route-change" else current.connectionReason,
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
        _state.update { current ->
            current.copy(transports = applyProbes(current.transports, results))
        }
        return persistActiveUrl(best.url, manual = false)
    }

    // ── sessions ────────────────────────────────────────────────────────

    fun refreshSessions() {
        val credentials = _state.value.credentials ?: return
        val hostId = credentials.deviceId
        scope.launch {
            _state.update { it.copy(sessionsLoading = true, sessionsError = null) }
            try {
                val page = track(credentials) { api.sessions(credentials) }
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
                val slot = "session:create"
                val signature = "$workspaceId|$wantedPreset"
                val key = idempotencyKey(slot, signature)
                val created = track(credentials) {
                    api.createSession(
                        credentials,
                        workspaceId = workspaceId,
                        agentPreset = wantedPreset,
                        idempotencyKey = key,
                    )
                }
                clearIdempotencyKey(slot)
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
                val response = track(credentials) { api.agentPresets(credentials) }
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
                val slot = "mode:${session.sessionId}"
                val key = idempotencyKey(slot, wanted)
                val receipt = track(credentials) {
                    api.selectSessionMode(credentials, session.sessionId, wanted, idempotencyKey = key)
                }
                clearIdempotencyKey(slot)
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
                updateSession(row.sessionId) { it.copy(baselineAtMs = null) }
                val lastFrame = AtomicLong(monotonicMs())
                val attemptStartedAt = monotonicMs()
                val stream = launch {
                    try {
                        api.stream(active, row.sessionId, after = watermark).collect { event ->
                            lastFrame.set(monotonicMs())
                            attempt = 0
                            applyEvent(active, row.sessionId, event)
                        }
                    } catch (cancelled: CancellationException) {
                        throw cancelled
                    } catch (error: Exception) {
                        updateSession(row.sessionId) { it.copy(connected = false, error = error.friendly()) }
                        if (isConnectivityFailure(error)) {
                            markConnectionFailure(active.baseUrl, error)
                        }
                    }
                }
                // A half-open socket never fails the read; treat silence as death.
                val watchdog = launch {
                    while (isActive && stream.isActive) {
                        delay(HEARTBEAT_POLL_MS)
                        val now = monotonicMs()
                        if (now - lastFrame.get() > STREAM_SILENCE_MS) {
                            _state.update { it.copy(connectionReason = "transport-error") }
                            stream.cancel()
                            break
                        }
                        // No baseline after 15s means the resume handshake stalled.
                        val baseline = _state.value.session
                            ?.takeIf { it.sessionId == row.sessionId }
                            ?.baselineAtMs
                        if (baseline == null && now - attemptStartedAt > 15_000L) {
                            _state.update { it.copy(connectionReason = "baseline-timeout") }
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
                // A revoked credential cannot recover by retrying; stop the loop.
                if (_state.value.peerState == "revoked") {
                    updateSession(row.sessionId) {
                        it.copy(error = "设备凭据已撤销或失效，请重新配对", cursorState = "stale")
                    }
                    break
                }
                // A tunnel can die without failing the WebSocket; verify the
                // route while backoff runs so a dead P2P path falls back.
                val currentCreds = _state.value.credentials ?: active
                if (smartEnabled(currentCreds)) scope.launch { probeCurrentAndApply() }
                // After a failed resume, re-handshake before blaming the origin.
                if (attempt >= 1 && _state.value.peerState != "revoked") {
                    runCatching { rehandshakeNow(active, silent = true) }
                }
                // Two failed reconnects (~3.5s) is long enough to blame the origin.
                if (attempt >= 2 && smartEnabled(currentCreds)) {
                    val switched = failoverFrom(active)
                    if (switched != null) {
                        active = switched
                        attempt = 0
                        updateSession(row.sessionId) { it.copy(error = null) }
                        loadHistory(active, row.sessionId, reset = true)
                        continue
                    }
                }
                val tier = retryTierBase(attempt)
                _state.update { it.copy(retryTierMs = tier) }
                delay(jitteredBackoff(tier))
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
        _state.update {
            it.copy(
                session = null,
                retryTierMs = null,
                rehandshakeCount = 0,
                connectionProbing = false,
            )
        }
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
                val page = track(credentials) { api.sessions(credentials) }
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
                val page = track(credentials) {
                    api.messages(credentials, session.sessionId, limit = 50, before = before)
                }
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
                val page = track(credentials) { api.searchSessions(credentials, trimmed) }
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
                val receipt = track(credentials) { api.renameSession(credentials, sessionId, trimmed) }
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
                track(credentials) { api.setSessionPinned(credentials, sessionId, pinned) }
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
                track(credentials) { api.setSessionArchived(credentials, sessionId, archived) }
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
                val catalog = track(credentials) { api.sessionModels(credentials, session.sessionId) }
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
                val receipt = track(credentials) {
                    api.selectModel(
                        credentials = credentials,
                        sessionId = session.sessionId,
                        provider = selection.provider,
                        model = selection.model,
                        reasoningEffort = selection.reasoningEffort,
                    )
                }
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
                val page = track(credentials) { api.workspaces(credentials) }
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
                val response = track(credentials) { api.plugins(credentials, refresh) }
                _state.update {
                    it.copy(
                        plugins = response.items,
                        pluginGroups = response.groups,
                        pluginsUnavailable = response.unavailable,
                        pluginRevision = response.revision,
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
                val slot = "plugin:$id"
                val key = idempotencyKey(slot, "$enabled")
                track(credentials) {
                    api.setPluginEnabled(
                        credentials,
                        id,
                        enabled,
                        expectedRevision = _state.value.pluginRevision.ifBlank { null },
                        idempotencyKey = key,
                    )
                }
                clearIdempotencyKey(slot)
                val response = track(credentials) { api.plugins(credentials, refresh = true) }
                _state.update {
                    it.copy(
                        plugins = response.items,
                        pluginGroups = response.groups,
                        pluginsUnavailable = response.unavailable,
                        pluginRevision = response.revision,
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
                val slot = "bundle:$trimmed"
                val key = idempotencyKey(slot, "$enabled")
                track(credentials) {
                    api.setPluginBundleEnabled(
                        credentials,
                        trimmed,
                        enabled,
                        expectedRevision = _state.value.pluginRevision.ifBlank { null },
                        idempotencyKey = key,
                    )
                }
                clearIdempotencyKey(slot)
                val response = track(credentials) { api.plugins(credentials, refresh = true) }
                _state.update {
                    it.copy(
                        plugins = response.items,
                        pluginGroups = response.groups,
                        pluginsUnavailable = response.unavailable,
                        pluginRevision = response.revision,
                        pluginTogglingId = null,
                    )
                }
            } catch (error: Exception) {
                _state.update { it.copy(pluginTogglingId = null, pluginsError = error.friendly()) }
            }
        }
    }

    /**
     * Refresh the active route with an authenticated probe. Healthy routes are
     * throttled to 30s; an unhealthy one may retry after 5s (drawer reopen /
     * resume) so recovery does not wait for the next SSE reconnect.
     */
    fun refreshConnection() {
        _state.value.credentials ?: return
        val now = monotonicMs()
        val window = if (_state.value.connection.connected) 30_000L else 5_000L
        val last = lastConnectionProbeAt
        if (last != null && now - last < window) return
        if (!connectionProbeRunning.compareAndSet(false, true)) return
        lastConnectionProbeAt = now
        scope.launch {
            try {
                if (_state.value.peerState in setOf("expiring", "revoked")) {
                    rehandshakeNow(_state.value.credentials!!, silent = false)
                } else {
                    probeCurrentAndApply()
                }
            } finally {
                connectionProbeRunning.set(false)
            }
        }
    }

    /** Explicit re-handshake (also used by the stability diagnostic panel). */
    fun rehandshake() {
        val credentials = _state.value.credentials ?: return
        scope.launch { rehandshakeNow(credentials, silent = false) }
    }

    /**
     * Refresh server time/session keys and prove the credential. Throttled to
     * 30s unless [silent] retries are the stream's own recovery loop.
     */
    private suspend fun rehandshakeNow(credentials: Credentials, silent: Boolean) {
        val now = monotonicMs()
        val last = lastRehandshakeAt
        if (last != null && now - last < 30_000L) return
        lastRehandshakeAt = now
        _state.update { it.copy(rehandshakeCount = it.rehandshakeCount + 1) }
        try {
            val response = track(credentials) { api.rehandshake(credentials) }
            if (response.serverTime > 0) {
                val calibrated = credentials.copy(
                    serverTime = response.serverTime,
                    clockOffsetMs = response.serverTime - System.currentTimeMillis(),
                )
                adoptClockOffset(credentials, calibrated)
            }
            _state.update {
                it.copy(
                    peerState = "valid",
                    connectionReason = null,
                    rehandshakeCount = 0,
                )
            }
            probeCurrentAndApply()
        } catch (error: Exception) {
            if (!silent) {
                _state.update {
                    val code = (error as? ApiException)?.code
                    it.copy(
                        peerState = if (isAuthFailure(error)) "revoked" else "expiring",
                        connectionReason = when {
                            code == "clock-skew" -> "clock-skew"
                            isAuthFailure(error) -> "auth-failed"
                            else -> "transport-error"
                        },
                        lastProbeAtMs = monotonicMs(),
                    )
                }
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
                val content = track(credentials) { api.pluginContent(credentials, session.sessionId) }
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
                val page = track(credentials) { api.jobOutput(credentials, session.sessionId, jobId, current.next) }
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
                track(credentials) { api.stopJob(credentials, session.sessionId, jobId) }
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
                track(credentials) {
                    api.promptParts(credentials, session.sessionId, content, clientMessageId, mode = normalizedMode)
                }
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
                track(credentials) { api.cancel(credentials, session.sessionId) }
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
                track(credentials) { api.answerApproval(credentials, rpcId, session.sessionId, outcome) }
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
                track(credentials) { api.answerQuestion(credentials, rpcId, session.sessionId, answers) }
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
                val page = track(credentials) { api.devices(credentials) }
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

            is HeartbeatEvent -> {
                val wasOnline = _state.value.connection.connected
                updateSession(sessionId) {
                    if (it.connected) it else it.copy(connected = true)
                }
                if (!wasOnline) markConnectionOk(credentials.baseUrl)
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
        markConnectionOk(credentials.baseUrl)
        val firstBaseline = _state.value.session?.sessionId == sessionId &&
            _state.value.session?.baselineAtMs == null
        updateSession(sessionId) {
            it.copy(
                running = data.running,
                connected = true,
                pending = data.pendingInteractions,
                error = null,
                generation = data.generation ?: it.generation,
                baselineAtMs = monotonicMs(),
                pendingReplayed = firstBaseline,
                cursorState = when {
                    data.lastSeq < it.lastSeq -> "stale"
                    it.lastSeq == 0L || data.lastSeq > it.lastSeq -> "buffered"
                    else -> "fresh"
                },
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
        _state.update { it.copy(connectionReason = "cursor-stale") }
        updateSession(sessionId) {
            it.copy(repairing = true, repairFromSeq = from, repairTargetSeq = target, cursorState = "stale")
        }
        try {
            val page = track(credentials) {
                api.messages(credentials, sessionId, limit = 100, after = from)
            }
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
            _state.update {
                if (it.connectionReason == "cursor-stale") it.copy(connectionReason = null) else it
            }
            updateSession(sessionId) {
                it.copy(repairing = false, cursorState = if (it.error == null) "fresh" else it.cursorState)
            }
        }
    }

    private suspend fun loadHistory(credentials: Credentials, sessionId: String, reset: Boolean) {
        try {
            val page = track(credentials) {
                api.messages(credentials, sessionId, limit = 50)
            }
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

    private fun retryTierBase(attempt: Int): Long = when (attempt) {
        0 -> 500L
        1 -> 1_000L
        2 -> 2_000L
        3 -> 4_000L
        4 -> 8_000L
        else -> 10_000L
    }

    /** 50%–100% jitter on the current tier so clients do not reconnect in lockstep. */
    private fun jitteredBackoff(tier: Long): Long {
        val factor = 0.5 + Random.nextDouble() * 0.5
        return (tier * factor).toLong().coerceAtLeast(250L)
    }

    private fun deviceName(): String = Build.MODEL?.takeIf { it.isNotBlank() } ?: "Android 设备"

    /** Trim a user-supplied origin and reject anything that is not http(s). */
    private fun normalizeUrl(raw: String): String? {
        val trimmed = raw.trim().trimEnd('/')
        if (!trimmed.startsWith("http://") && !trimmed.startsWith("https://")) return null
        return trimmed.takeIf { it.length > "https://".length }
    }

}
