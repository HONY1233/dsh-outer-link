package com.hony.dsh.mobile.core.net.session

import com.hony.dsh.mobile.core.model.session.ChatMessage
import com.hony.dsh.mobile.core.model.interaction.PendingApproval
import com.hony.dsh.mobile.core.model.interaction.PendingQuestion
import com.hony.dsh.mobile.core.model.interaction.QuestionOption
import com.hony.dsh.mobile.core.model.interaction.QuestionPrompt
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.longOrNull

/**
 * 会话流里一条帧折叠后的语义。
 *
 * 宿主实时流写的是**原始会话事件**（`{type, seq, time, data}`），不是折叠后的消息；
 * 这里把与聊天界面有关的几类挑出来，其余（工具过程、工作流、排队…）留给后续版本。
 */
sealed interface SessionEvent {
    /** 一条落定消息（user/assistant）：`lastSeq` 是事件序号，用于断线续传水位。 */
    data class Message(val message: ChatMessage, val lastSeq: Long?) : SessionEvent

    /** 流式草稿的一个文本增量；`turn`/`step` 用来判断属于哪一步。 */
    data class Draft(val turn: Int?, val step: Int?, val text: String) : SessionEvent

    /** 一步的 assistant 消息已落定，草稿可以作废。 */
    data class DraftDone(val turn: Int?, val step: Int?) : SessionEvent

    data class Running(val running: Boolean) : SessionEvent

    /** 服务端回放缺口：客户端要按权威历史整份重拉。 */
    data object Resync : SessionEvent

    /** 一张等待作答的审批卡。 */
    data class ApprovalRequested(val approval: PendingApproval) : SessionEvent

    /** 审批已被作答或撤销；按 `approvalId` 收卡。 */
    data class ApprovalResolved(val approvalId: String, val outcome: String) : SessionEvent

    /** 一张等待作答的提问卡。 */
    data class QuestionRequested(val question: PendingQuestion) : SessionEvent

    /** 提问已作答或被撤销；按帧级 `rpcId` 收卡。 */
    data class QuestionResolved(val rpcId: String) : SessionEvent

    /** 活口心跳：不推进 seq，只表示连接还活着。 */
    data object Heartbeat : SessionEvent

    data object Other : SessionEvent
}

object SessionEvents {
    private const val MOBILE_RPC_PREFIX = "mobile:"

    private val json = Json {
        ignoreUnknownKeys = true
        isLenient = true
    }

    fun parse(text: String): SessionEvent {
        val root = runCatching { json.parseToJsonElement(text).jsonObject }.getOrNull()
            ?: return SessionEvent.Other
        val type = root["type"]?.jsonPrimitive?.contentOrNull ?: return SessionEvent.Other
        val seq = root["seq"]?.jsonPrimitive?.longOrNull
        val time = root["time"]?.jsonPrimitive?.longOrNull ?: 0L
        val data = root["data"] as? JsonObject

        return when (type) {
            "user/message" -> messageOf(data, "user", seq, time)
            "assistant/message" -> {
                val message = messageOf(data, "assistant", seq, time)
                if (message is SessionEvent.Message) message
                else SessionEvent.Other
            }
            "assistant/chunk" -> draftOf(data)
            "turn/start" -> SessionEvent.Running(true)
            "turn/end" -> SessionEvent.Running(false)
            "session/resync-required" -> SessionEvent.Resync
            "session/heartbeat" -> SessionEvent.Heartbeat
            // 交互卡是帧级字段（不在 data 里），形状见宿主 approvals.js / questions.js。
            "approval/requested" -> approvalRequestedOf(root)
            "approval/resolved" -> approvalResolvedOf(root)
            "question/requested" -> questionRequestedOf(root)
            "question/resolved" -> questionResolvedOf(root)
            else -> SessionEvent.Other
        }
    }

    private fun approvalRequestedOf(root: JsonObject): SessionEvent {
        val rpcId = root["rpcId"]?.jsonPrimitive?.contentOrNull?.takeIf { it.isNotBlank() }
            ?: return SessionEvent.Other
        val approvalId = root["approvalId"]?.jsonPrimitive?.contentOrNull?.takeIf { it.isNotBlank() }
            ?: return SessionEvent.Other
        return SessionEvent.ApprovalRequested(
            PendingApproval(
                rpcId = rpcId,
                sessionId = root["sessionId"]?.jsonPrimitive?.contentOrNull.orEmpty(),
                approvalId = approvalId,
                toolName = root["toolName"]?.jsonPrimitive?.contentOrNull.orEmpty(),
                reason = root["reason"]?.jsonPrimitive?.contentOrNull.orEmpty(),
                fact = root["fact"]?.jsonPrimitive?.contentOrNull.orEmpty(),
                factHighlight = root["factHighlight"]?.jsonPrimitive?.booleanOrNull ?: false,
                command = root["command"]?.jsonPrimitive?.contentOrNull.orEmpty(),
            ),
        )
    }

    private fun approvalResolvedOf(root: JsonObject): SessionEvent {
        val approvalId = root["approvalId"]?.jsonPrimitive?.contentOrNull?.takeIf { it.isNotBlank() }
            ?: return SessionEvent.Other
        return SessionEvent.ApprovalResolved(
            approvalId = approvalId,
            outcome = root["outcome"]?.jsonPrimitive?.contentOrNull.orEmpty(),
        )
    }

    private fun questionRequestedOf(root: JsonObject): SessionEvent {
        val rpcId = root["rpcId"]?.jsonPrimitive?.contentOrNull?.takeIf { it.isNotBlank() }
            ?: return SessionEvent.Other
        val rawQuestions = root["questions"] as? JsonArray ?: return SessionEvent.Other
        val prompts = rawQuestions.mapNotNull { node ->
            val question = node as? JsonObject ?: return@mapNotNull null
            val id = question["id"]?.jsonPrimitive?.contentOrNull?.takeIf { it.isNotBlank() }
                ?: return@mapNotNull null
            val intent = question["intent"] as? JsonObject
            QuestionPrompt(
                id = id,
                question = question["question"]?.jsonPrimitive?.contentOrNull.orEmpty(),
                header = question["header"]?.jsonPrimitive?.contentOrNull.orEmpty(),
                detail = question["detail"]?.jsonPrimitive?.contentOrNull.orEmpty(),
                options = optionsOf(question["options"]),
                multiSelect = question["multiSelect"]?.jsonPrimitive?.booleanOrNull ?: false,
                intentKind = intent?.get("kind")?.jsonPrimitive?.contentOrNull.orEmpty(),
                approveLabel = intent?.get("approve")?.jsonPrimitive?.contentOrNull.orEmpty(),
            )
        }
        if (prompts.isEmpty()) return SessionEvent.Other
        return SessionEvent.QuestionRequested(
            PendingQuestion(
                rpcId = rpcId,
                sessionId = root["sessionId"]?.jsonPrimitive?.contentOrNull.orEmpty(),
                questions = prompts,
            ),
        )
    }

    private fun questionResolvedOf(root: JsonObject): SessionEvent {
        val rpcId = root["questionRpcId"]?.jsonPrimitive?.contentOrNull?.takeIf { it.isNotBlank() }
            ?: return SessionEvent.Other
        return SessionEvent.QuestionResolved(rpcId)
    }

    /** options 既可能是 `{label, description}` 对象，也可能是纯字符串，都收。 */
    private fun optionsOf(node: kotlinx.serialization.json.JsonElement?): List<QuestionOption> {
        val array = node as? JsonArray ?: return emptyList()
        return array.mapNotNull { option ->
            when (option) {
                is JsonObject -> {
                    val label = option["label"]?.jsonPrimitive?.contentOrNull
                        ?: option["value"]?.jsonPrimitive?.contentOrNull
                        ?: return@mapNotNull null
                    QuestionOption(label, option["description"]?.jsonPrimitive?.contentOrNull.orEmpty())
                }
                else -> option.jsonPrimitive.contentOrNull?.takeIf { it.isNotBlank() }?.let { QuestionOption(it) }
            }
        }
    }

    private fun messageOf(data: JsonObject?, role: String, seq: Long?, time: Long): SessionEvent {
        // user/message 的正文直接挂在 data 上；assistant/message 多一层 message。
        val node = data?.get("message") as? JsonObject ?: data ?: return SessionEvent.Other
        val id = node["id"]?.jsonPrimitive?.contentOrNull
            ?: data?.get("id")?.jsonPrimitive?.contentOrNull
            ?: seq?.let { "evt-$it" }
            ?: return SessionEvent.Other
        val text = contentText(node["content"] ?: data?.get("content"))
        if (text.isBlank()) return SessionEvent.Other
        val clientMessageId = node["clientMessageId"]?.jsonPrimitive?.contentOrNull
            ?: data?.get("clientMessageId")?.jsonPrimitive?.contentOrNull
            ?: mobileClientIdOf(node["source"] ?: data?.get("source"))
        return SessionEvent.Message(
            message = ChatMessage(
                id = id,
                role = node["role"]?.jsonPrimitive?.contentOrNull ?: role,
                text = text,
                seq = seq ?: 0L,
                time = time,
                clientMessageId = clientMessageId,
                turn = data?.get("turn")?.jsonPrimitive?.intOrNull,
            ),
            lastSeq = seq,
        )
    }

    private fun draftOf(data: JsonObject?): SessionEvent {
        val chunk = data?.get("chunk") as? JsonObject ?: return SessionEvent.Other
        if (chunk["type"]?.jsonPrimitive?.contentOrNull != "text-delta") return SessionEvent.Other
        val text = chunk["text"]?.jsonPrimitive?.contentOrNull?.takeIf { it.isNotEmpty() }
            ?: return SessionEvent.Other
        return SessionEvent.Draft(
            turn = data["turn"]?.jsonPrimitive?.intOrNull,
            step = data["step"]?.jsonPrimitive?.intOrNull,
            text = text,
        )
    }

    /** `content` 是块数组，只取 text 块；纯图片 / 工具调用的消息不参与气泡。 */
    private fun contentText(content: kotlinx.serialization.json.JsonElement?): String {
        if (content == null) return ""
        if (content is JsonArray) {
            return content.mapNotNull { block ->
                val obj = block as? JsonObject ?: return@mapNotNull null
                if (obj["type"]?.jsonPrimitive?.contentOrNull != "text") return@mapNotNull null
                obj["text"]?.jsonPrimitive?.contentOrNull
            }.filter { it.isNotBlank() }.joinToString("\n")
        }
        return content.jsonPrimitive.contentOrNull.orEmpty()
    }

    private fun mobileClientIdOf(source: kotlinx.serialization.json.JsonElement?): String? {
        val rpcId = (source as? JsonObject)?.get("rpcId")?.jsonPrimitive?.contentOrNull ?: return null
        return rpcId.takeIf { it.startsWith(MOBILE_RPC_PREFIX) }
            ?.removePrefix(MOBILE_RPC_PREFIX)
            ?.takeIf { it.isNotBlank() }
    }
}
