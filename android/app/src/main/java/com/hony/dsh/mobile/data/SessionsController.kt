package com.hony.dsh.mobile.data

import com.hony.dsh.mobile.core.model.pairing.PairedComputer
import com.hony.dsh.mobile.core.model.session.SessionRow
import com.hony.dsh.mobile.core.net.DshClient
import com.hony.dsh.mobile.core.net.session.MobileApi
import com.hony.dsh.mobile.core.net.session.MobileApiException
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
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive

/**
 * 一台电脑的会话列表控制器。
 *
 * `/events/stream` 只是「有东西变了」的信号：除心跳外任何帧都触发一次列表刷新（600ms
 * 去抖），另外每 15 秒兜底整表刷新一次。断线同样按前 3 条线路重连。
 */
class SessionsController(
    private val computer: PairedComputer,
    private val deviceKey: ByteArray,
) {
    data class State(
        val sessions: List<SessionRow> = emptyList(),
        val loading: Boolean = true,
        val refreshing: Boolean = false,
        val error: String? = null,
        val link: LinkState = LinkState.Connecting(1, 1),
        val authFailed: Boolean = false,
    )

    private val _state = MutableStateFlow(State())
    val state: StateFlow<State> = _state.asStateFlow()

    private var scope: CoroutineScope? = null
    private var job: Job? = null
    private var refreshJob: Job? = null
    @Volatile
    private var workingUrl: String? = null
    private val json = Json { ignoreUnknownKeys = true; isLenient = true }

    fun start(scope: CoroutineScope) {
        if (job != null) return
        this.scope = scope
        job = scope.launch {
            refreshInternal(initial = true)
            launch { streamLoop() }
            launch { pollLoop() }
        }
    }

    fun stop() {
        refreshJob?.cancel()
        job?.cancel()
        job = null
    }

    fun refresh() {
        scope?.launch { refreshInternal(initial = false) }
    }

    fun retry() {
        val scope = scope ?: return
        job?.cancel()
        job = scope.launch {
            _state.update { it.copy(authFailed = false, error = null) }
            refreshInternal(initial = true)
            launch { streamLoop() }
            launch { pollLoop() }
        }
    }

    /** 网络切换时主动重连：不清鉴权失败标记。 */
    fun reconnect() {
        if (_state.value.authFailed) return
        val scope = scope ?: return
        job?.cancel()
        job = scope.launch {
            refreshInternal(initial = false)
            launch { streamLoop() }
            launch { pollLoop() }
        }
    }

    fun dismissError() {
        _state.update { it.copy(error = null) }
    }

    private suspend fun refreshInternal(initial: Boolean) {
        _state.update { it.copy(refreshing = !initial, loading = initial && it.sessions.isEmpty()) }
        var lastError: String? = null
        for (url in retryOrder()) {
            try {
                val sessions = apiFor(url).sessions()
                workingUrl = url
                _state.update {
                    it.copy(
                        sessions = sessions.sortedWith(
                            compareByDescending<SessionRow> { row -> row.pinned }
                                .thenByDescending { row -> row.updatedAt },
                        ),
                        loading = false,
                        refreshing = false,
                        error = null,
                    )
                }
                return
            } catch (error: MobileApiException) {
                if (error.status == 401) {
                    val message = authMessage(error.code)
                    _state.update {
                        it.copy(loading = false, refreshing = false, authFailed = true, link = LinkState.Offline(message), error = message)
                    }
                    return
                }
                lastError = error.message
            } catch (error: Exception) {
                lastError = error.message ?: "加载失败"
            }
        }
        _state.update {
            it.copy(
                loading = false,
                refreshing = false,
                error = if (initial) lastError ?: "连不上这台电脑" else it.error,
            )
        }
    }

    private suspend fun streamLoop() {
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
                        path = "/api/mobile/v1/events/stream",
                        query = "",
                        onOpen = {
                            workingUrl = url
                            _state.update { it.copy(link = LinkState.Connected) }
                        },
                        onFrame = { frame -> onDeviceFrame(frame.payload) },
                    )
                    lastError = "连接被电脑关闭"
                } catch (error: SseHttpException) {
                    if (error.status == 401) {
                        _state.update {
                            it.copy(authFailed = true, link = LinkState.Offline("这台电脑已解绑本机或凭据过期，请重新配对"))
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

    private suspend fun pollLoop() {
        while (currentCoroutineContext().isActive) {
            delay(15_000)
            if (!_state.value.authFailed && _state.value.link is LinkState.Connected) {
                refreshInternal(initial = false)
            }
        }
    }

    private fun onDeviceFrame(payload: String) {
        val type = runCatching {
            json.parseToJsonElement(payload).jsonObject["type"]?.jsonPrimitive?.contentOrNull
        }.getOrNull()
        if (type == "device/heartbeat") {
            _state.update { it.copy(link = LinkState.Connected) }
            return
        }
        // 其余都是「清单变了」的信号；合并 600ms 内的多次变化，只刷新一次。
        val scope = scope ?: return
        refreshJob?.cancel()
        refreshJob = scope.launch {
            delay(600)
            refreshInternal(initial = false)
        }
    }

    private fun retryOrder(): List<String> {
        val ordered = buildList {
            workingUrl?.let(::add)
            addAll(computer.urls)
        }.distinct()
        return ordered.take(3).ifEmpty { computer.urls.take(3) }
    }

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

    private fun authMessage(code: String): String = when (code) {
        "device-revoked" -> "这台电脑已解绑本机，请重新扫码配对"
        "device-expired" -> "授权已过期，请重新扫码配对"
        else -> "凭据无效，请重新配对"
    }
}
