package com.hony.dsh.mobile.data

import com.hony.dsh.mobile.core.model.interaction.PendingApproval
import com.hony.dsh.mobile.core.model.interaction.PendingQuestion
import com.hony.dsh.mobile.core.model.interaction.QuestionAnswer
import com.hony.dsh.mobile.core.model.pairing.PairedComputer
import com.hony.dsh.mobile.core.model.session.ChatMessage
import com.hony.dsh.mobile.core.net.DshClient
import com.hony.dsh.mobile.core.net.session.MobileApi
import com.hony.dsh.mobile.core.net.session.MobileApiException
import com.hony.dsh.mobile.core.net.session.RespondResult
import com.hony.dsh.mobile.core.net.session.SessionEvent
import com.hony.dsh.mobile.core.net.session.SessionEvents
import com.hony.dsh.mobile.core.net.session.SseHttpException
import com.hony.dsh.mobile.core.net.session.SseStream
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import java.io.IOException
import java.net.URLEncoder
import java.util.UUID

/**
 * 单个会话的控制器：历史分页 + 实时流 + 发送。
 *
 * 断线策略按计划书的 A 方案：顺序试前 3 条线路（界面显示「重连中 n/3」），
 * 全试完仍失败就标「离线」，2 秒后重来；续传用 `lastSeq`，服务端回
 * `session/resync-required` 时按权威历史整份重拉。
 */
class ConversationController(
    private val computer: PairedComputer,
    private val sessionId: String,
    private val deviceKey: ByteArray,
) {
    data class State(
        val title: String = "",
        val link: LinkState = LinkState.Connecting(1, 1),
        val messages: List<ChatMessage> = emptyList(),
        val draft: String = "",
        val running: Boolean = false,
        val lastSeq: Long = 0,
        val hasMore: Boolean = false,
        val loading: Boolean = true,
        val sending: Boolean = false,
        val error: String? = null,
        val authFailed: Boolean = false,
        /** 当前等待作答的审批卡 / 提问卡。 */
        val approval: PendingApproval? = null,
        val question: PendingQuestion? = null,
        val interactionBusy: Boolean = false,
        val interactionError: String? = null,
    )

    private val _state = MutableStateFlow(State())
    val state: StateFlow<State> = _state.asStateFlow()

    private var scope: CoroutineScope? = null
    private var job: Job? = null
    @Volatile
    private var workingUrl: String? = null
    private var draftTurn: Int? = null
    private var draftStep: Int? = null

    fun start(scope: CoroutineScope) {
        if (job != null) return
        this.scope = scope
        job = scope.launch { run() }
    }

    fun stop() {
        job?.cancel()
        job = null
    }

    fun retry() {
        val scope = scope ?: return
        job?.cancel()
        job = scope.launch { run() }
    }

    /** 网络切换时主动重连：不清鉴权失败标记，停下当前流后重新走初始加载与重连循环。 */
    fun reconnect() {
        if (_state.value.authFailed) return
        val scope = scope ?: return
        job?.cancel()
        job = scope.launch { run() }
    }

    fun respondApproval(outcome: String, reason: String = "") {
        val pending = _state.value.approval ?: return
        val scope = scope ?: return
        _state.update { it.copy(interactionBusy = true, interactionError = null) }
        scope.launch {
            val result = try {
                apiOrNull()?.respondApproval(pending.rpcId, sessionId, pending.approvalId, outcome, reason)
                    ?: RespondResult.Failed("还没连上电脑")
            } catch (error: Exception) {
                RespondResult.Failed(error.message ?: "提交失败")
            }
            _state.update {
                when (result) {
                    RespondResult.Accepted -> it.copy(approval = null, interactionBusy = false)
                    RespondResult.Expired -> it.copy(
                        approval = null,
                        interactionBusy = false,
                        interactionError = "这条审批已失效，请回电脑端处理",
                    )
                    is RespondResult.Failed -> it.copy(interactionBusy = false, interactionError = result.message)
                }
            }
        }
    }

    fun respondQuestion(answers: List<QuestionAnswer>) {
        val pending = _state.value.question ?: return
        val scope = scope ?: return
        _state.update { it.copy(interactionBusy = true, interactionError = null) }
        scope.launch {
            val result = try {
                apiOrNull()?.respondQuestion(pending.rpcId, sessionId, answers)
                    ?: RespondResult.Failed("还没连上电脑")
            } catch (error: Exception) {
                RespondResult.Failed(error.message ?: "提交失败")
            }
            _state.update {
                when (result) {
                    RespondResult.Accepted -> it.copy(question = null, interactionBusy = false)
                    RespondResult.Expired -> it.copy(
                        question = null,
                        interactionBusy = false,
                        interactionError = "这条提问已失效，请回电脑端作答",
                    )
                    is RespondResult.Failed -> it.copy(interactionBusy = false, interactionError = result.message)
                }
            }
        }
    }

    fun dismissInteractionError() {
        _state.update { it.copy(interactionError = null) }
    }

    fun send(text: String) {
        val trimmed = text.trim()
        if (trimmed.isEmpty()) return
        val scope = scope ?: return
        val clientMessageId = UUID.randomUUID().toString()
        val optimistic = ChatMessage(
            id = "local:$clientMessageId",
            role = "user",
            text = trimmed,
            seq = Long.MAX_VALUE / 2,
            time = System.currentTimeMillis(),
            clientMessageId = clientMessageId,
        )
        _state.update { it.copy(messages = it.messages + optimistic, sending = true, error = null) }
        scope.launch {
            try {
                val api = apiOrNull() ?: throw IOException("还没连上电脑")
                api.send(sessionId, trimmed, clientMessageId)
                _state.update { it.copy(sending = false) }
            } catch (error: Exception) {
                _state.update {
                    it.copy(
                        messages = it.messages.filterNot { message -> message.id == optimistic.id },
                        sending = false,
                        error = error.message ?: "发送失败",
                    )
                }
            }
        }
    }

    fun loadMore() {
        val scope = scope ?: return
        val oldest = _state.value.messages.firstOrNull()?.seq ?: return
        scope.launch {
            try {
                val page = (apiOrNull() ?: return@launch).messages(sessionId, limit = 50, beforeSeq = oldest)
                _state.update { current ->
                    val merged = LinkedHashMap<String, ChatMessage>()
                    page.items.forEach { merged[it.id] = it }
                    current.messages.forEach { merged[it.id] = it }
                    current.copy(
                        messages = merged.values.sortedBy { it.seq },
                        hasMore = page.hasMore,
                    )
                }
            } catch (error: Exception) {
                _state.update { it.copy(error = error.message ?: "加载更早的消息失败") }
            }
        }
    }

    fun dismissError() {
        _state.update { it.copy(error = null) }
    }

    private suspend fun run() {
        try {
            initialLoad()
        } catch (error: MobileApiException) {
            if (error.status == 401) {
                _state.update {
                    it.copy(loading = false, authFailed = true, link = LinkState.Offline(authMessage(error.code)), error = authMessage(error.code))
                }
                return
            }
            _state.update { it.copy(loading = false, error = error.message) }
        } catch (error: Exception) {
            _state.update { it.copy(loading = false, error = error.message ?: "连不上这台电脑") }
        }

        while (currentCoroutineContext().isActive && !_state.value.authFailed) {
            val urls = retryOrder()
            var lastError = "没有可用地址"
            for ((index, url) in urls.withIndex()) {
                if (!currentCoroutineContext().isActive) break
                _state.update { it.copy(link = LinkState.Connecting(index + 1, urls.size)) }
                try {
                    SseStream(
                        baseUrl = url,
                        keyId = computer.keyId,
                        deviceKey = deviceKey,
                        credential = computer.credential,
                        instanceId = computer.instanceId,
                        deviceId = computer.deviceId,
                    ).open(
                        path = "/api/mobile/v1/session/stream",
                        query = "?sessionId=${encode(sessionId)}&lastSeq=${_state.value.lastSeq}",
                        onOpen = {
                            workingUrl = url
                            _state.update { it.copy(link = LinkState.Connected) }
                        },
                        onFrame = { frame -> handleFrame(frame.payload, apiFor(url)) },
                    )
                    lastError = "连接被电脑关闭"
                } catch (error: SseHttpException) {
                    if (error.status == 401) {
                        _state.update {
                            it.copy(
                                authFailed = true,
                                link = LinkState.Offline("这台电脑已解绑本机或凭据过期，请重新配对"),
                                error = "这台电脑已解绑本机或凭据过期，请重新配对",
                            )
                        }
                        return
                    }
                    lastError = "HTTP ${error.status}"
                } catch (error: Exception) {
                    lastError = error.message ?: "连接失败"
                }
            }
            _state.update { it.copy(link = LinkState.Offline(lastError)) }
            delay(2000)
        }
    }

    /** 先用第一条能响应的线路取详情与历史；返回详情用于标题。 */
    private suspend fun initialLoad(): com.hony.dsh.mobile.core.model.session.SessionSummary? {
        var lastError: Exception? = null
        for (url in retryOrder()) {
            val api = apiFor(url)
            try {
                val summary = api.session(sessionId)
                workingUrl = url
                _state.update {
                    it.copy(
                        title = summary.title.ifBlank { "会话" },
                        lastSeq = summary.lastSeq,
                        loading = false,
                    )
                }
                loadSnapshot(api, replace = true)
                return summary
            } catch (error: MobileApiException) {
                if (error.status == 401) throw error
                lastError = error
            } catch (error: Exception) {
                lastError = error
            }
        }
        throw (lastError ?: IOException("连不上这台电脑"))
    }

    private suspend fun loadSnapshot(api: MobileApi, replace: Boolean) {
        val page = api.messages(sessionId, limit = 50)
        _state.update { current ->
            val merged = LinkedHashMap<String, ChatMessage>()
            if (!replace) current.messages.forEach { merged[it.id] = it }
            page.items.forEach { merged[it.id] = it }
            // 本地乐观行：服务端已经回带同 clientMessageId 的就丢掉占位。
            current.messages.filter { it.id.startsWith("local:") }.forEach { local ->
                val echoed = merged.values.any { it.clientMessageId != null && it.clientMessageId == local.clientMessageId }
                if (!echoed) merged[local.id] = local
            }
            current.copy(
                messages = merged.values.sortedBy { it.seq },
                lastSeq = maxOf(current.lastSeq, page.lastSeq, page.items.maxOfOrNull { it.seq } ?: 0),
                hasMore = page.hasMore,
                loading = false,
            )
        }
    }

    private suspend fun handleFrame(payload: String, api: MobileApi) {
        when (val event = SessionEvents.parse(payload)) {
            is SessionEvent.Message -> upsert(event.message, event.lastSeq)
            is SessionEvent.Draft -> {
                if (draftTurn != event.turn || draftStep != event.step) {
                    draftTurn = event.turn
                    draftStep = event.step
                    _state.update { it.copy(draft = "") }
                }
                _state.update { it.copy(draft = it.draft + event.text, running = true) }
            }
            is SessionEvent.DraftDone -> {
                if (event.turn == draftTurn && event.step == draftStep) {
                    draftTurn = event.turn
                    draftStep = event.step
                    _state.update { it.copy(draft = "") }
                }
            }
            is SessionEvent.Running -> _state.update {
                it.copy(running = event.running, draft = if (event.running) it.draft else "")
            }
            SessionEvent.Resync -> runCatching { loadSnapshot(api, replace = true) }
            is SessionEvent.ApprovalRequested -> _state.update {
                it.copy(approval = event.approval, interactionError = null)
            }
            is SessionEvent.ApprovalResolved -> _state.update {
                if (it.approval?.approvalId == event.approvalId) it.copy(approval = null) else it
            }
            is SessionEvent.QuestionRequested -> _state.update {
                it.copy(question = event.question, interactionError = null)
            }
            is SessionEvent.QuestionResolved -> _state.update {
                if (it.question?.rpcId == event.rpcId) it.copy(question = null) else it
            }
            SessionEvent.Heartbeat, SessionEvent.Other -> Unit
        }
    }

    private fun upsert(message: ChatMessage, lastSeq: Long?) {
        _state.update { current ->
            val merged = LinkedHashMap<String, ChatMessage>()
            current.messages.forEach { merged[it.id] = it }
            merged[message.id] = message
            message.clientMessageId?.let { id -> merged.remove("local:$id") }
            current.copy(
                messages = merged.values.sortedBy { it.seq },
                lastSeq = maxOf(current.lastSeq, lastSeq ?: 0, message.seq),
                draft = if (message.role == "assistant") "" else current.draft,
            )
        }
    }

    /** 正在探测的线路顺序：上次成功那条优先，其余按保存顺序，最多 3 条。 */
    private fun retryOrder(): List<String> {
        val ordered = buildList {
            workingUrl?.let(::add)
            addAll(computer.urls)
        }.distinct()
        return ordered.take(3).ifEmpty { computer.urls.take(3) }
    }

    private fun apiOrNull(): MobileApi? = (workingUrl ?: computer.urls.firstOrNull())?.let(::apiFor)

    private fun apiFor(url: String): MobileApi = MobileApi(
        DshClient(
            baseUrl = url,
            keyId = computer.keyId,
            deviceKey = deviceKey,
            credential = computer.credential,
            instanceId = computer.instanceId,
            deviceId = computer.deviceId,
        ),
    )

    private fun encode(text: String): String = URLEncoder.encode(text, "UTF-8")

    private fun authMessage(code: String): String = when (code) {
        "device-revoked" -> "这台电脑已解绑本机，请重新扫码配对"
        "device-expired" -> "授权已过期，请重新扫码配对"
        else -> "凭据无效，请重新配对"
    }
}
