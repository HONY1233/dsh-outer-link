@file:OptIn(kotlinx.serialization.ExperimentalSerializationApi::class)

package dev.dsh.mobile.core.model

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonClassDiscriminator

/** Logical frames after opening the SSE envelope (`contract/events.schema.json`). */
@Serializable
@JsonClassDiscriminator("type")
sealed interface SseEvent {
    val seq: Long?
    val time: Long
}

/** One decrypted frame from the multiplexed SSE stream (`GET /api/mobile/v1/stream`). */
data class MultiplexSseFrame(
    /** Connection-wide `seq`; increments on durable session frames only. */
    val connectionSeq: Long?,
    /** Session that owns a live frame; null for connection-level baseline/heartbeat/error. */
    val sessionId: String?,
    /** Owning session's own watermark/cursor. */
    val sessionSeq: Long?,
    val event: SseEvent,
)

@Serializable
@SerialName("baseline")
data class BaselineEvent(
    override val seq: Long? = null,
    override val time: Long = 0,
    val data: BaselineData,
) : SseEvent

@Serializable
data class MultiplexSessionBaseline(
    val sessionId: String = "",
    val lastSeq: Long = 0,
    val running: Boolean = false,
    val pendingInteractions: List<PendingInteraction> = emptyList(),
)

@Serializable
data class BaselineData(
    val lastSeq: Long = 0,
    val running: Boolean = false,
    val status: String = "idle",
    val pendingInteractions: List<PendingInteraction> = emptyList(),
    /** Echo of the client's `?after=` / `Last-Event-ID`, when it resumed. */
    val resumeFrom: Long? = null,
    /** ok|stale cursor health for a resumed stream. */
    val cursorState: String? = null,
    /** Cross-session pending approval count (questions excluded). */
    val pendingApprovals: Int = 0,
    /** Optional stream generation; absent on older hosts. */
    val generation: String? = null,
    /** Per-session watermarks on a multiplex stream baseline; empty for single-session streams. */
    val sessions: List<MultiplexSessionBaseline> = emptyList(),
)

@Serializable
@SerialName("user/message")
data class UserMessageEvent(
    override val seq: Long? = null,
    override val time: Long = 0,
    val data: ChatMessage,
) : SseEvent

/** Injected context; folded like a message but rendered collapsed. */
@Serializable
@SerialName("context")
data class ContextEvent(
    override val seq: Long? = null,
    override val time: Long = 0,
    val data: ContextNode,
) : SseEvent

@Serializable
@SerialName("assistant/message")
data class AssistantMessageEvent(
    override val seq: Long? = null,
    override val time: Long = 0,
    val data: ChatMessage,
) : SseEvent

/** In-progress draft delta; `seq` repeats the current watermark and is not deduplicated. */
@Serializable
@SerialName("assistant/chunk")
data class AssistantChunkEvent(
    override val seq: Long? = null,
    override val time: Long = 0,
    val data: ChunkData,
) : SseEvent

@Serializable
data class ChunkData(
    val text: String = "",
    val reasoning: String? = null,
    val turn: Int? = null,
    val step: Int? = null,
)

@Serializable
@SerialName("turn/start")
data class TurnStartEvent(
    override val seq: Long? = null,
    override val time: Long = 0,
    val data: TurnData,
) : SseEvent

@Serializable
data class TurnData(val turn: Int? = null)

@Serializable
@SerialName("turn/end")
data class TurnEndEvent(
    override val seq: Long? = null,
    override val time: Long = 0,
    val data: TurnEndData,
) : SseEvent

@Serializable
data class TurnEndData(
    val turn: Int? = null,
    val reason: String = "completed",
    val error: String? = null,
)

@Serializable
@SerialName("tool/call")
data class ToolCallEvent(
    override val seq: Long? = null,
    override val time: Long = 0,
    val data: ToolCallData,
) : SseEvent

@Serializable
data class ToolCallData(
    val callId: String,
    val name: String,
    val title: String? = null,
    val arguments: kotlinx.serialization.json.JsonObject? = null,
    val turn: Int? = null,
    val step: Int? = null,
)

@Serializable
@SerialName("tool/result")
data class ToolResultEvent(
    override val seq: Long? = null,
    override val time: Long = 0,
    val data: ToolResultData,
) : SseEvent

@Serializable
data class ToolResultData(
    val callId: String,
    val isError: Boolean = false,
    val summary: String? = null,
    val output: String? = null,
    val meta: ToolMeta? = null,
    val attachments: List<MessageAttachment> = emptyList(),
)

@Serializable
@SerialName("approval/requested")
data class ApprovalRequestedEvent(
    override val seq: Long? = null,
    override val time: Long = 0,
    val data: PendingApproval,
) : SseEvent

@Serializable
@SerialName("approval/resolved")
data class ApprovalResolvedEvent(
    override val seq: Long? = null,
    override val time: Long = 0,
    val data: ApprovalResolvedData,
) : SseEvent

@Serializable
data class ApprovalResolvedData(val approvalId: String, val outcome: String)

/** Approval expired or its session was archived; the card is no longer pending. */
@Serializable
@SerialName("approval/expired")
data class ApprovalExpiredEvent(
    override val seq: Long? = null,
    override val time: Long = 0,
    val data: ApprovalExpiredData,
) : SseEvent

@Serializable
data class ApprovalExpiredData(
    val approvalId: String? = null,
    val rpcId: String? = null,
    val sessionId: String? = null,
)

/** The resume cursor was stale while HTTP stayed 200; repair before trusting the gap. */
@Serializable
@SerialName("stale-cursor")
data class StaleCursorEvent(
    override val seq: Long? = null,
    override val time: Long = 0,
    val data: StaleCursorData = StaleCursorData(),
) : SseEvent

@Serializable
data class StaleCursorData(
    val code: String = "STALE_CURSOR",
    val resumeFrom: Long? = null,
    val lastSeq: Long? = null,
)

@Serializable
@SerialName("question/requested")
data class QuestionRequestedEvent(
    override val seq: Long? = null,
    override val time: Long = 0,
    val data: PendingQuestion,
) : SseEvent

@Serializable
@SerialName("question/resolved")
data class QuestionResolvedEvent(
    override val seq: Long? = null,
    override val time: Long = 0,
    val data: QuestionResolvedData,
) : SseEvent

@Serializable
data class QuestionResolvedData(val rpcId: String)

@Serializable
@SerialName("session/heartbeat")
data class HeartbeatEvent(
    override val seq: Long? = null,
    override val time: Long = 0,
    val data: kotlinx.serialization.json.JsonObject? = null,
) : SseEvent

/** The gateway cannot prove continuity; the client must rebuild the window. */
@Serializable
@SerialName("session/resync-required")
data class ResyncRequiredEvent(
    override val seq: Long? = null,
    override val time: Long = 0,
    val data: ResyncRequiredData = ResyncRequiredData(),
) : SseEvent

@Serializable
data class ResyncRequiredData(val reason: String? = null)

/** Live tool output; carries the current watermark and is not deduplicated. */
@Serializable
@SerialName("tool/update")
data class ToolUpdateEvent(
    override val seq: Long? = null,
    override val time: Long = 0,
    val data: ToolUpdateData,
) : SseEvent

@Serializable
data class ToolUpdateData(
    val callId: String,
    val chunk: String = "",
    val stream: String? = null,
)

@Serializable
@SerialName("error")
data class StreamErrorEvent(
    override val seq: Long? = null,
    override val time: Long = 0,
    val data: StreamErrorData,
) : SseEvent

@Serializable
data class StreamErrorData(
    val code: String = "host-error",
    val message: String = "",
    val retryable: Boolean = true,
)
