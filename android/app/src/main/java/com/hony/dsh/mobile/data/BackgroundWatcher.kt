package com.hony.dsh.mobile.data

import android.content.Context
import com.hony.dsh.mobile.core.model.pairing.PairedComputer
import com.hony.dsh.mobile.core.model.session.SessionRow
import com.hony.dsh.mobile.core.net.DshClient
import com.hony.dsh.mobile.core.net.e2ee.E2ee
import com.hony.dsh.mobile.core.net.session.MobileApi
import com.hony.dsh.mobile.core.net.session.SessionEvent
import com.hony.dsh.mobile.core.net.session.SessionEvents
import com.hony.dsh.mobile.core.net.session.SseStream
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import java.net.URLEncoder
import java.util.concurrent.ConcurrentHashMap

/**
 * 后台守护：连着当前电脑，盯着正在跑的会话，把审批/提问送到系统通知。
 *
 * 不做「每台电脑都连」——首版只服务当前选中的那台，避免多份凭据同时跑流。
 * 审批卡只出现在跑着的会话里，所以按 8 秒节拍看一次会话列表，只给 running 的会话开流；
 * 打开某条流时宿主会把仍挂着的卡补发一遍（`attachSession`），因此掉线重连不会漏卡。
 */
class BackgroundWatcher(
    context: Context,
    private val scope: CoroutineScope,
    private val onStatus: (String) -> Unit,
) {
    private val store = CredentialStore(context.applicationContext)
    private val notifications = DshNotifications(context.applicationContext)
    private val jobs = mutableMapOf<String, Job>()
    private val notified = ConcurrentHashMap.newKeySet<String>()
    private val approvalRpc = ConcurrentHashMap<String, String>()

    @Volatile
    private var workingUrl: String? = null

    private var pollJob: Job? = null
    private var computerId: String? = null

    fun start() {
        if (pollJob != null) return
        pollJob = scope.launch { poll() }
    }

    fun stop() {
        pollJob?.cancel()
        pollJob = null
        synchronized(jobs) {
            jobs.values.forEach { it.cancel() }
            jobs.clear()
        }
    }

    private suspend fun poll() {
        while (currentCoroutineContext().isActive) {
            val computer = store.load().active
            if (computer == null) {
                cancelStreams()
                onStatus("没有已配对的电脑")
                delay(5000)
                continue
            }
            if (computer.id != computerId) {
                cancelStreams()
                computerId = computer.id
            }
            val deviceKey = runCatching { E2ee.decodeB64Url(computer.deviceKey) }.getOrNull()
            if (deviceKey == null) {
                onStatus("凭据损坏，请重新配对")
                delay(10_000)
                continue
            }

            val sessions = loadSessions(computer, deviceKey)
            if (sessions == null) {
                onStatus("连接失败，正在重试")
                delay(5000)
                continue
            }
            onStatus("已连接 · ${computer.name}")

            val running = sessions.filter { it.running }.take(3)
            val runningIds = running.map { it.sessionId }.toSet()
            synchronized(jobs) {
                jobs.keys.filter { it !in runningIds }.forEach { id -> jobs.remove(id)?.cancel() }
                running.forEach { row ->
                    if (row.sessionId !in jobs) {
                        jobs[row.sessionId] = scope.launch {
                            streamSession(computer, deviceKey, row.sessionId)
                        }
                    }
                }
            }
            delay(8000)
        }
    }

    private suspend fun loadSessions(computer: PairedComputer, deviceKey: ByteArray): List<SessionRow>? {
        for (url in orderedUrls(computer)) {
            try {
                val sessions = apiFor(url, computer, deviceKey).sessions()
                workingUrl = url
                return sessions
            } catch (error: CancellationException) {
                throw error
            } catch (error: Exception) {
                // 换下一条线路
            }
        }
        return null
    }

    private suspend fun streamSession(computer: PairedComputer, deviceKey: ByteArray, sessionId: String) {
        while (currentCoroutineContext().isActive) {
            var lastSeq = 0L
            val urls = orderedUrls(computer)
            if (urls.isEmpty()) {
                delay(5000)
                continue
            }
            var opened = false
            for (url in urls) {
                if (!currentCoroutineContext().isActive) return
                try {
                    val summary = apiFor(url, computer, deviceKey).session(sessionId)
                    lastSeq = summary.lastSeq
                    workingUrl = url
                    opened = true
                    break
                } catch (error: CancellationException) {
                    throw error
                } catch (error: Exception) {
                    // 换下一条线路
                }
            }
            if (!opened) {
                delay(3000)
                continue
            }
            try {
                val url = workingUrl ?: urls.first()
                SseStream(
                    baseUrl = url,
                    keyId = computer.keyId,
                    deviceKey = deviceKey,
                    credential = computer.credential,
                    instanceId = computer.instanceId,
                    deviceId = computer.deviceId,
                ).open(
                    path = "/api/mobile/v1/session/stream",
                    query = "?sessionId=${encode(sessionId)}&lastSeq=$lastSeq",
                    onFrame = { frame -> handleFrame(frame.payload, computer, sessionId) },
                )
            } catch (error: CancellationException) {
                throw error
            } catch (error: Exception) {
                // 断线：稍后重连
            }
            delay(2500)
        }
    }

    private fun handleFrame(payload: String, computer: PairedComputer, sessionId: String) {
        when (val event = SessionEvents.parse(payload)) {
            is SessionEvent.ApprovalRequested -> {
                val approval = event.approval
                approvalRpc[approval.approvalId] = approval.rpcId
                if (notified.add(approval.rpcId)) {
                    notifications.notifyApproval(computer.id, sessionId, approval)
                }
            }
            is SessionEvent.ApprovalResolved -> {
                val rpcId = approvalRpc.remove(event.approvalId) ?: return
                if (notified.remove(rpcId)) notifications.cancel(rpcId)
            }
            is SessionEvent.QuestionRequested -> {
                if (notified.add(event.question.rpcId)) {
                    notifications.notifyQuestion(computer.id, sessionId, event.question)
                }
            }
            is SessionEvent.QuestionResolved -> {
                if (notified.remove(event.rpcId)) notifications.cancel(event.rpcId)
            }
            else -> Unit
        }
    }

    private fun cancelStreams() {
        synchronized(jobs) {
            jobs.values.forEach { it.cancel() }
            jobs.clear()
        }
        workingUrl = null
        computerId = null
    }

    private fun orderedUrls(computer: PairedComputer): List<String> {
        val ordered = buildList {
            workingUrl?.let(::add)
            addAll(computer.urls)
        }.distinct()
        return ordered.take(3).ifEmpty { computer.urls.take(3) }
    }

    private fun apiFor(url: String, computer: PairedComputer, deviceKey: ByteArray): MobileApi = MobileApi(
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
}
