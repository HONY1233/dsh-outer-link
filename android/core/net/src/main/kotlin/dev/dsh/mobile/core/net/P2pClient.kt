package dev.dsh.mobile.core.net

import android.content.Context
import android.os.SystemClock
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import org.webrtc.DataChannel
import org.webrtc.IceCandidate
import org.webrtc.MediaConstraints
import org.webrtc.MediaStream
import org.webrtc.PeerConnection
import org.webrtc.PeerConnectionFactory
import org.webrtc.RtpReceiver
import org.webrtc.SdpObserver
import org.webrtc.SessionDescription
import java.io.IOException
import java.nio.ByteBuffer
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicReference

/** Result of one WebRTC DataChannel round trip. */
data class P2pProbeResult(
    val latencyMs: Long,
    val channel: String = "dsh",
)

/** An open DataChannel plus the signaling socket that negotiated it. */
internal class P2pLink(
    private val pc: PeerConnection,
    private val channel: DataChannel,
    private val socket: () -> WebSocket?,
) {
    private val sendLock = Any()

    /** Fired when the peer closes the channel (gateway restart, network loss). */
    @Volatile
    var onClosed: (() -> Unit)? = null

    fun send(bytes: ByteArray, binary: Boolean): Boolean = synchronized(sendLock) {
        channel.send(DataChannel.Buffer(ByteBuffer.wrap(bytes), binary))
    }

    fun sendText(text: String): Boolean = send(text.toByteArray(Charsets.UTF_8), false)

    fun close() {
        runCatching { channel.close() }
        runCatching { socket()?.close(1000, "done") }
        runCatching { pc.close() }
    }
}

/**
 * Minimal WebRTC data-channel client.
 *
 * The phone is the offerer and creates the `dsh` DataChannel; the Go gateway
 * answers over `/rtc/ws`. [probe] measures one ping round trip; [startTunnel]
 * multiplexes framed HTTP/SSE requests over the channel (see [P2pTunnel]).
 */
class P2pClient(
    context: Context,
    private val signalingClient: OkHttpClient = defaultSignalingClient(),
) {
    private val appContext = context.applicationContext
    private val json = Json { ignoreUnknownKeys = true }
    private val busy = AtomicBoolean(false)
    private val tunnelRef = AtomicReference<P2pTunnel?>()

    /** Notified when an established tunnel closes unexpectedly. */
    @Volatile
    var onTunnelClosed: (() -> Unit)? = null

    suspend fun probe(
        baseUrl: String,
        credential: String? = null,
        timeoutMs: Long = 20_000,
    ): P2pProbeResult {
        if (!busy.compareAndSet(false, true)) {
            throw IOException("正在测试 P2P 通道")
        }
        try {
            return withContext(Dispatchers.IO) {
                val pong = CompletableDeferred<Pong>()
                val link = connect(baseUrl, credential, onMessage = { data, binary ->
                    if (binary) return@connect
                    val frame = runCatching {
                        json.parseToJsonElement(data.toString(Charsets.UTF_8)).jsonObject
                    }.getOrNull() ?: return@connect
                    if (frame["t"]?.jsonPrimitive?.content != "pong") return@connect
                    pong.complete(Pong(frame["ts"]?.jsonPrimitive?.content?.toLongOrNull()))
                })
                try {
                    val sentAt = SystemClock.elapsedRealtime()
                    if (!link.sendText(buildJsonObject {
                            put("t", "ping")
                            put("seq", 1)
                            put("ts", sentAt)
                            put("echo", "dsh")
                        }.toString())
                    ) {
                        throw IOException("P2P 通道写入失败")
                    }
                    withTimeout(timeoutMs) { pong.await() }
                    P2pProbeResult(
                        latencyMs = (SystemClock.elapsedRealtime() - sentAt).coerceAtLeast(1),
                        channel = "dsh",
                    )
                } finally {
                    link.close()
                }
            }
        } finally {
            busy.set(false)
        }
    }

    /** Opens the tunnel or returns the already running one. */
    suspend fun startTunnel(baseUrl: String, credential: String? = null): P2pTunnel {
        tunnelRef.get()?.let { return it }
        return withContext(Dispatchers.IO) {
            tunnelRef.get()?.let { return@withContext it }
            val router = AtomicReference<((ByteArray, Boolean) -> Unit)?>(null)
            val link = connect(baseUrl, credential, onMessage = { data, binary -> router.get()?.invoke(data, binary) })
            lateinit var tunnel: P2pTunnel
            tunnel = P2pTunnel(link) {
                if (tunnelRef.compareAndSet(tunnel, null)) onTunnelClosed?.invoke()
            }
            router.set { data, binary -> tunnel.onChannelMessage(data, binary) }
            val previous = tunnelRef.getAndSet(tunnel)
            if (previous != null) {
                tunnel.close()
                return@withContext previous
            }
            tunnel
        }
    }

    fun closeTunnel() {
        tunnelRef.getAndSet(null)?.close()
    }

    val tunnel: P2pTunnel? get() = tunnelRef.get()

    /**
     * Negotiates one PeerConnection. [onMessage] runs on the WebRTC signaling
     * thread, so it must not block; [onOpen] fires once the channel is usable.
     */
    internal suspend fun connect(
        baseUrl: String,
        credential: String? = null,
        onMessage: (ByteArray, Boolean) -> Unit = { _, _ -> },
        onOpen: () -> Unit = {},
    ): P2pLink = withContext(Dispatchers.IO) {
        val wsUrl = signalingUrl(baseUrl)
        val factory = factory()

        val opened = CompletableDeferred<Unit>()
        val socket = AtomicReference<WebSocket?>(null)
        val pcRef = AtomicReference<PeerConnection?>()
        val channelRef = AtomicReference<DataChannel?>()
        val offerSent = AtomicBoolean(false)
        val offerStarted = AtomicBoolean(false)

        fun fail(error: Throwable) {
            opened.completeExceptionally(error)
        }

        fun closeAll() {
            runCatching { socket.get()?.close(1000, "done") }
            runCatching { channelRef.get()?.close() }
            runCatching { pcRef.get()?.close() }
        }

        val observer = object : PeerConnection.Observer {
            override fun onIceCandidate(candidate: IceCandidate) {
                if (!offerSent.get()) return
                val payload = buildJsonObject {
                    put("type", "ice")
                    put("candidate", buildJsonObject {
                        put("candidate", candidate.sdp)
                        put("sdpMid", candidate.sdpMid)
                        put("sdpMLineIndex", candidate.sdpMLineIndex)
                    })
                }
                socket.get()?.send(payload.toString())
            }

            override fun onIceCandidatesRemoved(candidates: Array<out IceCandidate>?) {}
            override fun onSignalingChange(state: PeerConnection.SignalingState?) {}

            override fun onIceConnectionChange(state: PeerConnection.IceConnectionState?) {
                if (state == PeerConnection.IceConnectionState.FAILED && !opened.isCompleted) {
                    fail(IOException("ICE 连接失败"))
                }
            }

            override fun onIceConnectionReceivingChange(receiving: Boolean) {}
            override fun onIceGatheringChange(state: PeerConnection.IceGatheringState?) {}
            override fun onAddStream(stream: MediaStream?) {}
            override fun onRemoveStream(stream: MediaStream?) {}
            override fun onDataChannel(channel: DataChannel?) {}
            override fun onRenegotiationNeeded() {}
            override fun onAddTrack(receiver: RtpReceiver?, streams: Array<out MediaStream>?) {}
        }

        lateinit var link: P2pLink

        val pc = factory.createPeerConnection(
            PeerConnection.RTCConfiguration(emptyList()).apply {
                sdpSemantics = PeerConnection.SdpSemantics.UNIFIED_PLAN
                continualGatheringPolicy = PeerConnection.ContinualGatheringPolicy.GATHER_ONCE
            },
            observer,
        ) ?: throw IOException("无法创建 PeerConnection")
        pcRef.set(pc)

        val dataChannel = pc.createDataChannel(CHANNEL, DataChannel.Init())
        channelRef.set(dataChannel)
        link = P2pLink(pc, dataChannel) { socket.get() }
        dataChannel.registerObserver(object : DataChannel.Observer {
            override fun onBufferedAmountChange(previousAmount: Long) {}

            override fun onStateChange() {
                when (dataChannel.state()) {
                    DataChannel.State.OPEN -> {
                        if (opened.complete(Unit)) onOpen()
                    }

                    DataChannel.State.CLOSED -> {
                        if (!opened.isCompleted) {
                            fail(IOException("P2P 通道已关闭"))
                        } else {
                            link.onClosed?.invoke()
                        }
                    }

                    else -> Unit
                }
            }

            override fun onMessage(buffer: DataChannel.Buffer) {
                val bytes = ByteArray(buffer.data.remaining())
                buffer.data.get(bytes)
                onMessage(bytes, buffer.binary)
            }
        })

        fun startOffer(webSocket: WebSocket) {
            if (!offerStarted.compareAndSet(false, true)) return
            pc.createOffer(object : SdpObserver {
                    override fun onCreateSuccess(sdp: SessionDescription) {
                        pc.setLocalDescription(object : SdpObserver {
                            override fun onSetSuccess() {
                                offerSent.set(true)
                                webSocket.send(buildJsonObject {
                                    put("type", "offer")
                                    put("sdp", sdp.description)
                                }.toString())
                            }

                            override fun onSetFailure(error: String?) {
                                fail(IOException("设置本地 SDP 失败: ${error ?: "unknown"}"))
                            }

                            override fun onCreateSuccess(desc: SessionDescription?) {}
                            override fun onCreateFailure(error: String?) {}
                        }, sdp)
                    }

                    override fun onCreateFailure(error: String?) {
                        fail(IOException("创建 Offer 失败: ${error ?: "unknown"}"))
                    }

                    override fun onSetSuccess() {}
                    override fun onSetFailure(error: String?) {}
                }, MediaConstraints())
        }

        val listener = object : WebSocketListener() {
            override fun onOpen(webSocket: WebSocket, response: Response) {
                // The gateway sends `hello` with ICE servers first; fall back to
                // an empty configuration if it never arrives.
                FALLBACK.schedule({ startOffer(webSocket) }, 2, TimeUnit.SECONDS)
            }

            override fun onMessage(webSocket: WebSocket, text: String) {
                val frame = runCatching {
                    json.parseToJsonElement(text).jsonObject
                }.getOrNull() ?: return
                when (frame["type"]?.jsonPrimitive?.content) {
                    "hello" -> {
                        applyIceServers(pc, frame)
                        startOffer(webSocket)
                    }

                    "answer" -> {
                        val sdp = frame["sdp"]?.jsonPrimitive?.content ?: return
                        pc.setRemoteDescription(object : SdpObserver {
                            override fun onSetSuccess() {}
                            override fun onSetFailure(error: String?) {
                                fail(IOException("设置远端 SDP 失败: ${error ?: "unknown"}"))
                            }

                            override fun onCreateSuccess(desc: SessionDescription?) {}
                            override fun onCreateFailure(error: String?) {}
                        }, SessionDescription(SessionDescription.Type.ANSWER, sdp))
                    }

                    "ice" -> parseCandidate(frame)?.let { pc.addIceCandidate(it) }

                    "error" -> fail(
                        IOException(frame["error"]?.jsonPrimitive?.content ?: "信令失败"),
                    )
                }
            }

            override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
                fail(IOException("信令 WebSocket 失败: ${t.message ?: t::class.java.simpleName}"))
            }

            override fun onClosed(webSocket: WebSocket, code: Int, reason: String) {
                if (!opened.isCompleted) fail(IOException("信令已关闭: $reason"))
            }
        }

        val request = Request.Builder().url(wsUrl).apply {
            if (!credential.isNullOrBlank()) {
                header("X-Dsh-Device-Credential", credential)
            }
        }.build()
        socket.set(signalingClient.newWebSocket(request, listener))
        try {
            withTimeout(20_000) { opened.await() }
        } catch (error: Throwable) {
            closeAll()
            throw if (error is java.util.concurrent.TimeoutException) {
                IOException("P2P 通道建立超时", error)
            } else {
                error
            }
        }
        link
    }

    private fun applyIceServers(pc: PeerConnection, hello: JsonObject) {
        val relayOnly = hello["relayOnly"]?.jsonPrimitive?.content?.toBoolean() == true
        val servers = (hello["iceServers"] as? JsonArray).orEmpty().mapNotNull { element ->
            val entry = element.jsonObject
            val urls = (entry["urls"] as? JsonArray).orEmpty().mapNotNull {
                it.jsonPrimitive.content
            }.filter { it.isNotBlank() }
            if (urls.isEmpty()) return@mapNotNull null
            PeerConnection.IceServer.builder(urls)
                .setUsername(entry["username"]?.jsonPrimitive?.content ?: "")
                .setPassword(entry["credential"]?.jsonPrimitive?.content ?: "")
                .createIceServer()
        }
        val config = PeerConnection.RTCConfiguration(servers).apply {
            sdpSemantics = PeerConnection.SdpSemantics.UNIFIED_PLAN
            continualGatheringPolicy = PeerConnection.ContinualGatheringPolicy.GATHER_ONCE
            iceTransportsType = if (relayOnly) {
                PeerConnection.IceTransportsType.RELAY
            } else {
                PeerConnection.IceTransportsType.ALL
            }
        }
        runCatching { pc.setConfiguration(config) }
    }

    private fun factory(): PeerConnectionFactory = synchronized(FACTORY_LOCK) {
        FACTORY.get() ?: run {
            if (!INITIALIZED.get()) {
                PeerConnectionFactory.initialize(
                    PeerConnectionFactory.InitializationOptions.builder(appContext)
                        .setEnableInternalTracer(false)
                        .createInitializationOptions(),
                )
                INITIALIZED.set(true)
            }
            PeerConnectionFactory.builder()
                .createPeerConnectionFactory()
                .also { FACTORY.set(it) }
        }
    }

    private fun parseCandidate(frame: JsonObject): IceCandidate? {
        val candidate = frame["candidate"]?.jsonObject ?: return null
        return IceCandidate(
            candidate["sdpMid"]?.jsonPrimitive?.content,
            candidate["sdpMLineIndex"]?.jsonPrimitive?.int ?: 0,
            candidate["candidate"]?.jsonPrimitive?.content ?: return null,
        )
    }

    private data class Pong(val ts: Long?)

    companion object {
        private const val CHANNEL = "dsh"
        private val FACTORY_LOCK = Any()
        private val FACTORY = AtomicReference<PeerConnectionFactory?>()
        private val INITIALIZED = AtomicBoolean(false)

        private val FALLBACK = Executors.newSingleThreadScheduledExecutor { runnable ->
            Thread(runnable, "p2p-offer").apply { isDaemon = true }
        }

        private fun defaultSignalingClient(): OkHttpClient = OkHttpClient.Builder()
            .connectTimeout(10, TimeUnit.SECONDS)
            .readTimeout(0, TimeUnit.MILLISECONDS)
            .build()

        /** `http(s)://host:port` → `ws(s)://host:port/rtc/ws`. */
        fun signalingUrl(baseUrl: String): String {
            val trimmed = baseUrl.trim().trimEnd('/')
            val base = when {
                trimmed.startsWith("https://") -> "wss://" + trimmed.removePrefix("https://")
                trimmed.startsWith("http://") -> "ws://" + trimmed.removePrefix("http://")
                trimmed.startsWith("wss://") || trimmed.startsWith("ws://") -> trimmed
                else -> throw IOException("线路地址不是 http(s): $baseUrl")
            }
            return if (base.endsWith("/rtc/ws")) base else "$base/rtc/ws"
        }
    }
}
