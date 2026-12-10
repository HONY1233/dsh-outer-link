package com.hony.dsh.mobile.core.net.session

import com.hony.dsh.mobile.core.model.interaction.QuestionAnswer
import com.hony.dsh.mobile.core.model.session.MessagesPage
import com.hony.dsh.mobile.core.model.session.SessionRow
import com.hony.dsh.mobile.core.model.session.SessionSummary
import com.hony.dsh.mobile.core.net.DshClient
import com.hony.dsh.mobile.core.net.DshResponse
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.add
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import java.io.IOException
import java.net.URLEncoder

/** 业务接口返回的错误；`code` 与宿主 `error.code` 同口径。 */
class MobileApiException(
    val code: String,
    override val message: String,
    val status: Int,
) : IOException(message)

/** 作答结果：成功 / 这条卡已经不在等待（409 not-pending）/ 其它失败。 */
sealed interface RespondResult {
    data object Accepted : RespondResult
    data object Expired : RespondResult
    data class Failed(val message: String) : RespondResult
}

/**
 * 会话相关的移动接口（协议 v2 信封由 [DshClient] 负责）。
 *
 * 会话列表这类响应会把 `ok/revision/generatedAt` 留在明文、正文放进 `env`；
 * `DshClient` 解完 `env` 后这里只读业务字段。
 */
class MobileApi(private val client: DshClient) {
    private val json = Json {
        ignoreUnknownKeys = true
        isLenient = true
    }

    suspend fun sessions(archived: Boolean = false): List<SessionRow> {
        val query = if (archived) "?archived=1" else ""
        val root = rootOf(client.get(PATH_SESSIONS, query))
        val items = root["items"] as? JsonArray ?: return emptyList()
        return runCatching { json.decodeFromJsonElement(ListSerializer(SessionRow.serializer()), items) }
            .getOrElse { throw MobileApiException("bad-response", "会话列表内容异常", 200) }
    }

    suspend fun session(sessionId: String): SessionSummary {
        val root = rootOf(client.get(PATH_SESSION, "?sessionId=${encode(sessionId)}"))
        val node = root["session"] as? JsonObject
            ?: throw MobileApiException("bad-response", "会话详情内容异常", 200)
        return runCatching { json.decodeFromJsonElement(SessionSummary.serializer(), node) }
            .getOrElse { throw MobileApiException("bad-response", "会话详情内容异常", 200) }
    }

    suspend fun messages(
        sessionId: String,
        limit: Int = 50,
        beforeSeq: Long? = null,
        afterSeq: Long? = null,
    ): MessagesPage {
        val query = buildString {
            append("?sessionId=").append(encode(sessionId))
            if (beforeSeq != null) append("&beforeSeq=").append(beforeSeq)
            if (afterSeq != null) append("&afterSeq=").append(afterSeq)
            append("&limit=").append(limit)
        }
        val root = rootOf(client.get(PATH_MESSAGES, query))
        return runCatching { json.decodeFromJsonElement(MessagesPage.serializer(), root) }
            .getOrElse { throw MobileApiException("bad-response", "消息内容异常", 200) }
    }

    /**
     * 发一条文本消息。`clientMessageId` 是幂等键：同一条重投不会在电脑端生成第二条。
     *
     * @return `handledAs == "command"` 表示这条被当作 slash 命令执行，客户端不要画机器人气泡。
     */
    suspend fun send(sessionId: String, text: String, clientMessageId: String): String? {
        val body = buildJsonObject {
            put("sessionId", sessionId)
            put(
                "content",
                buildJsonArray {
                    add(
                        buildJsonObject {
                            put("type", "text")
                            put("text", text)
                        },
                    )
                },
            )
            put("clientMessageId", clientMessageId)
        }.toString()
        val root = rootOf(client.post(PATH_SEND, body))
        return root["handledAs"]?.jsonPrimitive?.contentOrNull
    }

    /** 审批作答：`outcome` 只接受 `allowed-once` / `rejected`，拒绝可带一句理由。 */
    suspend fun respondApproval(
        rpcId: String,
        sessionId: String,
        approvalId: String,
        outcome: String,
        reason: String = "",
    ): RespondResult {
        val body = buildJsonObject {
            put("rpcId", rpcId)
            put("sessionId", sessionId)
            put("approvalId", approvalId)
            put("outcome", outcome)
            if (reason.isNotBlank()) put("reason", reason)
        }
        return respond(PATH_APPROVAL, body)
    }

    /** 提问作答：每题恰好一条，`selected` 是选中项标签，`custom` 是自填内容。 */
    suspend fun respondQuestion(
        rpcId: String,
        sessionId: String,
        answers: List<QuestionAnswer>,
    ): RespondResult {
        val body = buildJsonObject {
            put("rpcId", rpcId)
            put("sessionId", sessionId)
            put(
                "answer",
                buildJsonObject {
                    put(
                        "answers",
                        buildJsonArray {
                            answers.forEach { answer ->
                                add(
                                    buildJsonObject {
                                        put("id", answer.id)
                                        put(
                                            "selected",
                                            buildJsonArray { answer.selected.forEach { add(it) } },
                                        )
                                        answer.custom?.let { put("custom", it) }
                                    },
                                )
                            }
                        },
                    )
                },
            )
        }
        return respond(PATH_QUESTION, body)
    }

    private suspend fun respond(path: String, body: JsonObject): RespondResult = try {
        rootOf(client.post(path, body.toString()))
        RespondResult.Accepted
    } catch (error: MobileApiException) {
        if (error.status == 409 && error.code == "not-pending") RespondResult.Expired
        else RespondResult.Failed(error.message)
    } catch (error: Exception) {
        RespondResult.Failed(error.message ?: "提交失败")
    }

    private fun rootOf(response: DshResponse): JsonObject {        if (!response.isSuccessful) {
            val (code, message) = parseError(response.text)
            throw MobileApiException(
                code.ifBlank { if (response.code == 401) "unauthorized" else "http-${response.code}" },
                message.ifBlank { "请求失败（HTTP ${response.code}）" },
                response.code,
            )
        }
        val root = runCatching { json.parseToJsonElement(response.text).jsonObject }.getOrNull()
            ?: throw MobileApiException("bad-response", "回包不是 JSON", response.code)
        if (root["ok"]?.jsonPrimitive?.contentOrNull == "false") {
            val (code, message) = parseError(response.text)
            throw MobileApiException(code.ifBlank { "error" }, message.ifBlank { "请求失败" }, response.code)
        }
        return root
    }

    /** 错误体有两种：`error: {code,message}` 与 `error: "文本"`。 */
    private fun parseError(text: String): Pair<String, String> {
        val root = runCatching { json.parseToJsonElement(text).jsonObject }.getOrNull()
            ?: return "" to text.take(160)
        return when (val error = root["error"]) {
            is JsonObject -> (error["code"]?.jsonPrimitive?.contentOrNull.orEmpty()) to
                (error["message"]?.jsonPrimitive?.contentOrNull.orEmpty())
            else -> "" to (error?.jsonPrimitive?.contentOrNull ?: text.take(160))
        }
    }

    private fun encode(text: String): String = URLEncoder.encode(text, "UTF-8")

    private companion object {
        const val PATH_SESSIONS = "/api/mobile/v1/sessions"
        const val PATH_SESSION = "/api/mobile/v1/session"
        const val PATH_MESSAGES = "/api/mobile/v1/session/messages"
        const val PATH_SEND = "/api/mobile/v1/session/send"
        const val PATH_APPROVAL = "/api/mobile/v1/approval/respond"
        const val PATH_QUESTION = "/api/mobile/v1/question/respond"
    }
}
