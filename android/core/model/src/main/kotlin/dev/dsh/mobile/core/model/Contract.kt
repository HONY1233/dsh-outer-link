@file:OptIn(kotlinx.serialization.ExperimentalSerializationApi::class)

package dev.dsh.mobile.core.model

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject

/**
 * Wire types of the mobile contract (`contract/openapi.yaml`). These mirror the
 * JSON exactly; presentation and domain state live in the app.
 *
 * Two sealed hierarchies use different discriminators: history items carry
 * `kind`, SSE frames carry `type`. Kotlinx honours the per-hierarchy
 * `@JsonClassDiscriminator` over the serializer's global default.
 */

@Serializable
data class Health(
    val ok: Boolean = false,
    val service: String? = null,
    val version: String? = null,
    val time: Long = 0,
)

/** Authenticated liveness probe: confirms the device credential and E2EE envelope still work. */
@Serializable
data class ConnectionInfoResponse(
    val ok: Boolean = true,
    val serverTime: Long = 0,
    val scope: String = "",
    val contract: String? = null,
)

@Serializable
data class Capabilities(
    val proto: Int = 2,
    val contract: String? = null,
    val minApp: Int? = null,
    val features: List<String> = emptyList(),
    val limits: Limits = Limits(),
    val host: HostInfo? = null,
    val bff: BffInfo? = null,
    /** Runtime lines the host publishes (currently Cloudflare); read-only. */
    val lines: List<Line> = emptyList(),
    /** Present only when the owner configured a phone-reachable desktop Web UI. */
    val webUi: WebUiInfo? = null,
)

@Serializable
data class WebUiInfo(
    /** Explicit owner-configured origin; never derived from 127.0.0.1. */
    val url: String = "",
)

/**
 * One way to reach the host.
 *
 * A line only answers "how do I get to the host"; handshake, auth and
 * encryption are the same v2 envelope on every line. `source=host` lines are
 * runtime facts and cannot be edited or renamed on the phone.
 */
@Serializable
data class Line(
    val url: String,
    val name: String = "",
    /** `http` or `tcp`; unknown values behave like http. */
    val transport: String = "http",
    /** `pair`, `host` or `user`. */
    val source: String = "user",
)

@Serializable
data class Limits(
    val messagePage: Int = 50,
    val attachmentBytes: Long = 0,
    val eventBatch: Int = 100,
)

@Serializable
data class HostInfo(val instanceId: String = "", val name: String? = null)

@Serializable
data class BffInfo(val version: String? = null)

@Serializable
data class ApiError(
    val code: String = "host-error",
    val message: String = "",
    val retryable: Boolean = false,
    val details: JsonObject? = null,
)

@Serializable
data class ApiErrorEnvelope(val ok: Boolean = false, val error: ApiError? = null)

// ── pairing ───────────────────────────────────────────────────────────────

/** Payload of `dshpair://v1?data=…`. */
@Serializable
data class PairPayload(
    val v: Int = 1,
    val proto: Int = 2,
    val instanceId: String,
    val ticket: String,
    val urls: List<String>? = null,
    val name: String? = null,
)

@Serializable
data class PairClaimRequest(val instanceId: String, val sealed: String)

/** Plaintext sealed inside the pairing response. */
@Serializable
data class PairClaimPayload(
    val ok: Boolean = false,
    val proto: Int = 2,
    val instanceId: String = "",
    val token: String = "",
    val cookie: String? = null,
    val deviceId: String = "",
    val deviceCredential: String? = null,
    val credentialExpiresAt: Long = 0,
    val serverTime: Long = 0,
)

/** Locally persisted pairing result. */
@Serializable
data class Credentials(
    val baseUrl: String,
    val instanceId: String,
    val instanceName: String? = null,
    /** User-chosen label for this host; falls back to `instanceName`. */
    val alias: String? = null,
    val deviceId: String,
    val credential: String,
    val deviceKey: String,
    val keyId: String,
    val serverTime: Long = 0,
    val clockOffsetMs: Long = 0,
    /** Last time this host was active; survives switching between hosts. */
    val lastUsedAt: Long = 0,
    /** Other reachable origins for the same host (LAN / Tailscale / tunnel). */
    val altUrls: List<String> = emptyList(),
    /** Ordered lines; the pair origin and every fallback live here. */
    val lines: List<Line> = emptyList(),
    /** When true, startup/resume/network changes pick a reachable origin. */
    val autoTransport: Boolean = true,
    /** Route v2 HTTP/SSE through the gateway's WebRTC tunnel when available. */
    val tunnelEnabled: Boolean = false,
    /**
     * Keep the embedded tsnet node running. Origins in the tailnet CGNAT range
     * are then reached through its loopback SOCKS5 listener.
     */
    val tailnetEnabled: Boolean = false,
)

// ── sessions ──────────────────────────────────────────────────────────────

/** Host `POST /sessions` body; both placement fields are optional. */
@Serializable
data class CreateSessionRequest(
    val cwd: String? = null,
    val workspaceId: String? = null,
    val agentPreset: String? = null,
)

/** One host Agent preset ("mode") the phone may select on a blank session. */
@Serializable
data class AgentPresetInfo(
    val id: String,
    val name: String = "",
    val description: String = "",
    val isDefault: Boolean = false,
    val available: Boolean = true,
)

@Serializable
data class AgentPresetsResponse(
    val ok: Boolean = true,
    val items: List<AgentPresetInfo> = emptyList(),
    val unavailable: Boolean = false,
)

@Serializable
data class SessionModeRequest(val agentPreset: String)

@Serializable
data class SessionModeResponse(
    val ok: Boolean = true,
    val agentPreset: String = "",
)

@Serializable
data class CreateSessionResponse(
    val ok: Boolean = true,
    val sessionId: String,
    val agentPreset: String? = null,
)

@Serializable
data class SessionsResponse(
    val ok: Boolean = true,
    val items: List<SessionRow> = emptyList(),
    val hasMore: Boolean = false,
)

@Serializable
data class SessionRow(
    val sessionId: String,
    val title: String = "",
    val running: Boolean = false,
    val blank: Boolean = false,
    val updatedAt: Long = 0,
    val pinned: Boolean = false,
    val archived: Boolean = false,
    val cwd: String? = null,
    val origin: String? = null,
    val agentPreset: String? = null,
    val lastSeq: Long = 0,
)

@Serializable
data class SessionPinRequest(val pinned: Boolean)

@Serializable
data class SessionArchiveRequest(val archived: Boolean)

@Serializable
data class SessionLifecycleResponse(
    val ok: Boolean = true,
    val sessionId: String = "",
    val pinned: Boolean? = null,
    val archived: Boolean? = null,
)

@Serializable
data class MessagesPage(
    val ok: Boolean = true,
    val items: List<ChatItem> = emptyList(),
    val hasMore: Boolean = false,
    val lastSeq: Long = 0,
    val oldestSeq: Long? = null,
    val resyncRequired: Boolean = false,
)

/** Host `POST /sessions/{id}/rename` body and receipt. */
@Serializable
data class RenameSessionRequest(val title: String)

@Serializable
data class RenameSessionResponse(
    val ok: Boolean = true,
    val title: String = "",
    val seq: Long = 0,
)

/** One content-search hit; titles stay local to the phone. */
@Serializable
data class SessionSearchItem(
    val sessionId: String,
    val snippet: String = "",
)

@Serializable
data class SessionSearchResponse(
    val ok: Boolean = true,
    val items: List<SessionSearchItem> = emptyList(),
    val hasMore: Boolean = false,
)

/** One model selection; `reasoningEffort` is absent when the route has none. */
@Serializable
data class ModelSelection(
    val provider: String,
    val model: String,
    val reasoningEffort: String? = null,
)

@Serializable
data class ModelReasoningEffort(
    val id: String,
    val name: String,
    val description: String? = null,
)

@Serializable
data class ModelReasoning(
    val efforts: List<ModelReasoningEffort> = emptyList(),
    val defaultEffort: String? = null,
)

@Serializable
data class ModelInfo(
    val id: String,
    val name: String,
    val description: String? = null,
    val reasoning: ModelReasoning? = null,
)

@Serializable
data class ModelGroup(
    val id: String,
    val name: String,
    val models: List<ModelInfo> = emptyList(),
)

@Serializable
data class ModelFailure(
    val id: String? = null,
    val name: String? = null,
    val message: String? = null,
)

@Serializable
data class ModelsResponse(
    val ok: Boolean = true,
    val current: ModelSelection? = null,
    val defaultModel: ModelSelection? = null,
    val routable: Boolean? = null,
    val groups: List<ModelGroup> = emptyList(),
    val failures: List<ModelFailure> = emptyList(),
)

@Serializable
data class SelectModelRequest(
    val provider: String,
    val model: String,
    val reasoningEffort: String? = null,
)

@Serializable
data class SelectModelResponse(
    val ok: Boolean = true,
    val selected: ModelSelection,
)

/** One history item: a chat message or a merged tool card. */
@Serializable
@kotlinx.serialization.json.JsonClassDiscriminator("kind")
sealed interface ChatItem {
    val seq: Long
    val time: Long
}

@Serializable
@SerialName("message")
data class ChatMessage(
    val id: String,
    val role: String,
    val text: String = "",
    val reasoning: String? = null,
    override val seq: Long,
    override val time: Long,
    val turn: Int? = null,
    val step: Int? = null,
    val clientMessageId: String? = null,
    val attachments: List<MessageAttachment> = emptyList(),
) : ChatItem

/** One durable image or file reference carried by a user message. */
@Serializable
sealed interface MessageAttachment

@Serializable
@SerialName("image")
data class ImageAttachmentRef(
    val attachmentId: String,
    val mediaType: String = "image/png",
    val bytes: Long = 0,
    val width: Int = 0,
    val height: Int = 0,
    val name: String? = null,
    val originalDimensions: Dimensions? = null,
) : MessageAttachment

@Serializable
@SerialName("file")
data class FileAttachmentRef(
    val attachmentId: String,
    val name: String = "",
    val bytes: Long = 0,
) : MessageAttachment

@Serializable
data class Dimensions(val width: Int = 0, val height: Int = 0)

@Serializable
@SerialName("tool")
data class ToolNode(
    val callId: String,
    val name: String,
    val title: String? = null,
    val status: String = "running",
    val arguments: JsonObject? = null,
    val summary: String? = null,
    val output: String? = null,
    val meta: ToolMeta? = null,
    val turn: Int? = null,
    val step: Int? = null,
    override val seq: Long,
    override val time: Long,
    val endedSeq: Long? = null,
    val endedTime: Long? = null,
) : ChatItem

/** Host-injected context (environment, time, skills); not something the user said. */
@Serializable
@SerialName("context")
data class ContextNode(
    val id: String,
    val sourceKind: String = "context",
    val form: String? = null,
    val text: String = "",
    val truncated: Boolean = false,
    override val seq: Long,
    override val time: Long,
) : ChatItem

@Serializable
data class ToolMeta(
    val kind: String? = null,
    val truncated: Boolean? = null,
    val exitCode: Int? = null,
    val path: String? = null,
    val additions: Int? = null,
    val deletions: Int? = null,
)

// ── interactions ─────────────────────────────────────────────────────────

@Serializable
@kotlinx.serialization.json.JsonClassDiscriminator("kind")
sealed interface PendingInteraction {
    val rpcId: String
    val sessionId: String
}

@Serializable
@SerialName("approval")
data class PendingApproval(
    override val rpcId: String,
    override val sessionId: String,
    val approvalId: String = rpcId,
    val toolName: String? = null,
    val reason: String? = null,
    val callId: String? = null,
) : PendingInteraction

@Serializable
@SerialName("question")
data class PendingQuestion(
    override val rpcId: String,
    override val sessionId: String,
    val questions: List<QuestionPrompt> = emptyList(),
) : PendingInteraction

@Serializable
data class QuestionPrompt(
    val id: String,
    val question: String,
    val header: String? = null,
    val detail: String? = null,
    val options: List<QuestionOption>? = null,
    val multiSelect: Boolean = false,
    val intentKind: String? = null,
    val approveLabel: String? = null,
)

@Serializable
data class QuestionOption(val label: String, val description: String? = null)

@Serializable
data class ApprovalAnswerRequest(
    val sessionId: String,
    val outcome: String,
    val reason: String? = null,
)

@Serializable
data class QuestionAnswerRequest(val sessionId: String, val answer: QuestionAnswer)

@Serializable
data class QuestionAnswer(val answers: List<QuestionAnswerItem>)

@Serializable
data class QuestionAnswerItem(
    val id: String,
    val selected: List<String> = emptyList(),
    val custom: String? = null,
)

// ── input ────────────────────────────────────────────────────────────────

/** One input block: text, an inline image, or a staged file receipt. */
@Serializable
sealed interface PromptContent {
    @Serializable
    @SerialName("text")
    data class Text(val text: String) : PromptContent

    @Serializable
    @SerialName("image")
    data class Image(
        val mediaType: String,
        val data: String,
        val name: String? = null,
    ) : PromptContent

    @Serializable
    @SerialName("file")
    data class File(val receiptId: String) : PromptContent
}

@Serializable
data class PromptRequest(
    val content: List<PromptContent>,
    val clientMessageId: String,
    val mode: String = "auto",
)

// ── workspaces & attachments ─────────────────────────────────────────────

@Serializable
data class Workspace(
    val workspaceId: String,
    val title: String = "",
    val path: String = "",
    val sessionIds: List<String> = emptyList(),
    val createdAt: String? = null,
    val updatedAt: String? = null,
)

@Serializable
data class WorkspacesResponse(val ok: Boolean = true, val items: List<Workspace> = emptyList())

@Serializable
data class WorkspaceEntry(
    val name: String,
    val type: String = "file",
    val size: Long? = null,
    val modifiedAt: String? = null,
)

@Serializable
data class WorkspaceListing(
    val ok: Boolean = true,
    val path: String = "",
    val entries: List<WorkspaceEntry> = emptyList(),
    val truncated: Boolean = false,
)

@Serializable
data class WorkspaceFilePage(
    val ok: Boolean = true,
    val path: String = "",
    val offset: Int = 0,
    val text: String = "",
    val lines: Int = 0,
    val eof: Boolean = true,
    val bytes: Long = 0,
)

@Serializable
data class FileUploadRequest(val data: String, val name: String? = null)

@Serializable
data class WorkspaceAttachmentRequest(
    val workspaceId: String,
    val path: String,
)

@Serializable
data class FileUploadResponse(
    val ok: Boolean = true,
    val receiptId: String = "",
    val file: FileAttachmentRef? = null,
)

@Serializable
data class AttachmentRequest(val attachment: ImageAttachmentRef)

@Serializable
data class AttachmentResponse(
    val ok: Boolean = true,
    val attachment: ImageAttachmentRef? = null,
    val data: String = "",
)

@Serializable
data class PromptResponse(
    val ok: Boolean = true,
    val handledAs: String? = null,
    val mode: String? = null,
    val seq: Long? = null,
)

// ── git / stats / terminals ──────────────────────────────────────────────

@Serializable
data class GitCounts(
    val staged: Int = 0,
    val unstaged: Int = 0,
    val untracked: Int = 0,
    val conflicted: Int = 0,
) {
    val total: Int get() = staged + unstaged + untracked + conflicted
}

@Serializable
data class GitSummary(
    val ok: Boolean = true,
    val isRepo: Boolean = false,
    val root: String? = null,
    val name: String? = null,
    val branch: String? = null,
    val detached: Boolean = false,
    val head: String? = null,
    val upstream: String? = null,
    val ahead: Int? = null,
    val behind: Int? = null,
    val counts: GitCounts = GitCounts(),
    val truncated: Boolean = false,
)

@Serializable
data class GitDiff(
    val ok: Boolean = true,
    val isRepo: Boolean = false,
    val path: String = "",
    val staged: Boolean = false,
    val text: String = "",
    val bytes: Long = 0,
    val truncated: Boolean = false,
)

@Serializable
data class GitCommit(
    val hash: String,
    val shortHash: String = "",
    val author: String = "",
    val time: Long = 0,
    val subject: String = "",
)

@Serializable
data class GitLog(
    val ok: Boolean = true,
    val isRepo: Boolean = false,
    val items: List<GitCommit> = emptyList(),
    val truncated: Boolean = false,
)

@Serializable
data class SessionStats(
    val turns: Int = 0,
    val steps: Int = 0,
    val llmMs: Long = 0,
    val toolMs: Long = 0,
    val ttftMs: Long = 0,
    val ttftSteps: Int = 0,
    val decodeMs: Long = 0,
    val decodeTokens: Long = 0,
)

@Serializable
data class TokenUsage(
    val uncachedInputTokens: Long = 0,
    val outputTokens: Long = 0,
    val cacheReadTokens: Long = 0,
    val cacheWriteTokens: Long = 0,
    val totalTokens: Long = 0,
)

@Serializable
data class ContextPressure(
    val pressureTokens: Long? = null,
    val projectedTokens: Long? = null,
    val contextWindow: Long? = null,
)

@Serializable
data class SessionStatsResponse(
    val ok: Boolean = true,
    val sessionId: String = "",
    val stats: SessionStats? = null,
    val tokens: TokenUsage? = null,
    val pressure: ContextPressure? = null,
)

@Serializable
data class Terminal(
    val terminalId: String,
    val shell: String = "",
    val cwd: String = "",
    val running: Boolean = false,
    val exitCode: Int? = null,
    val signal: String? = null,
    val cols: Int = 0,
    val rows: Int = 0,
    val createdAt: Long = 0,
)

@Serializable
data class TerminalList(val ok: Boolean = true, val items: List<Terminal> = emptyList())

@Serializable
data class TerminalCreateResponse(val ok: Boolean = true, val terminal: Terminal? = null)

@Serializable
data class TerminalInputRequest(val text: String, val submit: Boolean = true)

@Serializable
data class TerminalOutputChunk(val seq: Long, val text: String = "")

@Serializable
data class TerminalOutput(
    val ok: Boolean = true,
    val chunks: List<TerminalOutputChunk> = emptyList(),
    val next: Long = 0,
    val running: Boolean = false,
    val exitCode: Int? = null,
    val signal: String? = null,
    val truncated: Boolean = false,
    val hasMore: Boolean = false,
)

@Serializable
data class CancelResponse(val ok: Boolean = true, val cancelled: Boolean = false)

// ── devices ──────────────────────────────────────────────────────────────

@Serializable
data class DevicesResponse(val ok: Boolean = true, val items: List<DeviceRow> = emptyList())

@Serializable
data class DeviceRow(
    val deviceId: String,
    val name: String = "",
    val platform: String? = null,
    val model: String? = null,
    val scope: String = "operator",
    val pairedAt: Long = 0,
    val lastSeenAt: Long = 0,
    val current: Boolean = false,
)

@Serializable
data class DeviceResponse(val ok: Boolean = true, val device: DeviceRow? = null)

@Serializable
data class UpdateDeviceRequest(val scope: String? = null, val name: String? = null)

@Serializable
data class OkResponse(val ok: Boolean = true)

// ── plugins ──────────────────────────────────────────────────────────────

/** One installed plugin, reduced to display fields by the host. */
@Serializable
data class PluginInfo(
    val id: String,
    val title: String = "",
    val description: String = "",
    val icon: String? = null,
    val enabled: Boolean = false,
    val phase: String? = null,
    val readOnly: Boolean = false,
    val protected: Boolean = false,
)

@Serializable
data class PluginBundleState(
    val enabled: Boolean = false,
    val toggleable: Boolean = false,
    val protected: Boolean = false,
)

@Serializable
data class PluginGroupInfo(
    val id: String,
    val title: String = "",
    val description: String = "",
    val kind: String = "official",
    val defaultExpanded: Boolean = false,
    val bundle: PluginBundleState? = null,
    val items: List<PluginInfo> = emptyList(),
)

@Serializable
data class PluginsResponse(
    val ok: Boolean = true,
    val items: List<PluginInfo> = emptyList(),
    val groups: List<PluginGroupInfo> = emptyList(),
    val unavailable: Boolean = false,
    /** Opaque inventory revision for optimistic toggle requests. */
    val revision: String = "",
)

@Serializable
data class PluginToggleRequest(
    val enabled: Boolean,
    val expectedRevision: String? = null,
)

@Serializable
data class PluginToggleResponse(val ok: Boolean = true, val enabled: Boolean = false)

// ── session plugin content ────────────────────────────────────────────────

/** One section of the session plugin drawer; `error` is set instead of rows. */
@Serializable
data class PluginSection<T>(
    val count: Int = 0,
    val items: List<T> = emptyList(),
    val error: String? = null,
    val retryable: Boolean = false,
)

@Serializable
data class PluginDeliverable(
    val path: String,
    val description: String? = null,
    val turn: Int = 0,
    val seq: Long = 0,
    val index: Int = 0,
)

@Serializable
data class PluginSubagent(
    val id: String,
    val name: String? = null,
    val label: String? = null,
    val mode: String = "one-shot",
    val status: String = "idle",
    val title: String? = null,
    val tokens: Long? = null,
    val durationMs: Long = 0,
)

@Serializable
data class PluginTask(
    val id: String,
    val subject: String = "",
    val description: String = "",
    val status: String = "pending",
    val ownerName: String? = null,
    val ownerId: String? = null,
    val blockedBy: List<String> = emptyList(),
)

@Serializable
data class PluginJobOutputInfo(
    val total: Long = 0,
    val earliest: Long = 0,
)

@Serializable
data class PluginJob(
    val id: String,
    val kind: String = "job",
    val label: String = "",
    val status: String = "running",
    val progress: String? = null,
    val detail: String? = null,
    val exitCode: Int? = null,
    val startedAt: Long = 0,
    val finishedAt: Long? = null,
    val output: PluginJobOutputInfo = PluginJobOutputInfo(),
)

/** One third-party fallback row; JSON is already redacted and bounded. */
@Serializable
data class PluginOther(
    val id: String,
    val plugin: String = "",
    val kind: String = "",
    val title: String = "",
    val summary: String = "",
    val json: JsonElement? = null,
    val seq: Long? = null,
)

@Serializable
data class PluginPlanItem(
    val id: String = "",
    val subject: String = "",
    val status: String = "pending",
)

@Serializable
data class PluginPlan(
    val count: Int = 0,
    val items: List<PluginPlanItem> = emptyList(),
    val active: Boolean = false,
    val pending: Boolean = false,
    val error: String? = null,
    val retryable: Boolean = false,
)

@Serializable
data class PluginContentSections(
    val deliverables: PluginSection<PluginDeliverable> = PluginSection(),
    val subagents: PluginSection<PluginSubagent> = PluginSection(),
    val tasks: PluginSection<PluginTask> = PluginSection(),
    val jobs: PluginSection<PluginJob> = PluginSection(),
    val plan: PluginPlan = PluginPlan(),
    val others: PluginSection<PluginOther> = PluginSection(),
)

@Serializable
data class PluginContentResponse(
    val ok: Boolean = true,
    val sessionId: String = "",
    val asOfSeq: Long? = null,
    val truncated: Boolean = false,
    val sections: PluginContentSections = PluginContentSections(),
)

@Serializable
data class PluginJobChunk(
    val at: Long = 0,
    val text: String = "",
    val channel: String? = null,
)

@Serializable
data class PluginJobOutputResponse(
    val ok: Boolean = true,
    val jobId: String = "",
    val status: String = "running",
    val chunks: List<PluginJobChunk> = emptyList(),
    val next: Long = 0,
    val lossy: Boolean = false,
    val total: Long = 0,
)

@Serializable
data class PluginJobStopResponse(
    val ok: Boolean = true,
    val requested: Boolean = false,
    val status: String = "running",
)

@Serializable
data class PluginDeliverableFile(
    val ok: Boolean = true,
    val kind: String = "file",
    val path: String = "",
    val name: String = "",
    val mediaType: String = "application/octet-stream",
    val bytes: Long = 0,
    val text: String? = null,
    val base64: String? = null,
    val tooLarge: Boolean = false,
)

