package com.hony.dsh.mobile.core.model.session

import kotlinx.serialization.Serializable

/** 会话列表里的一行（宿主 `sessions` 下发的摘要投影）。 */
@Serializable
data class SessionRow(
    val sessionId: String = "",
    val title: String = "",
    val running: Boolean = false,
    val completed: Boolean = false,
    val updatedAt: Long = 0,
    val lastMessage: SessionPreview? = null,
    val cwd: String? = null,
    val pinned: Boolean = false,
    val archived: Boolean = false,
    val origin: String? = null,
    val agentPreset: String? = null,
)

/** 列表 / 详情里的最后一条消息预览。 */
@Serializable
data class SessionPreview(
    val role: String = "",
    val text: String = "",
    val at: Long = 0,
)

/** 会话详情（`GET /session`）。 */
@Serializable
data class SessionSummary(
    val sessionId: String = "",
    val cwd: String? = null,
    val title: String = "",
    val blank: Boolean = false,
    val agentPreset: String? = null,
    val lastSeq: Long = 0,
    val lastMessage: SessionPreview? = null,
)

/** 一条已落定的消息（历史与实时事件折叠成同一形状）。 */
@Serializable
data class ChatMessage(
    val id: String = "",
    val role: String = "assistant",
    val text: String = "",
    val seq: Long = 0,
    val time: Long = 0,
    val clientMessageId: String? = null,
    val turn: Int? = null,
) {
    val isUser: Boolean get() = role == "user"
}

/** `/session/messages` 的一页。 */
@Serializable
data class MessagesPage(
    val items: List<ChatMessage> = emptyList(),
    val hasMore: Boolean = false,
    val lastSeq: Long = 0,
    val oldestSeq: Long? = null,
    val resyncRequired: Boolean = false,
)
