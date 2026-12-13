package dev.dsh.mobile.core.net

import android.os.SystemClock
import android.util.Log
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.add
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import java.io.BufferedInputStream
import java.io.BufferedOutputStream
import java.io.Closeable
import java.io.IOException
import java.io.InputStream
import java.io.OutputStream
import java.net.InetAddress
import java.net.ServerSocket
import java.net.URI
import java.net.Socket
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.atomic.AtomicLong

/**
 * Exposes a loopback HTTP origin that tunnels every request through the WebRTC
 * DataChannel. The existing [DshApi]/OkHttp stack can then be pointed at
 * [localUrl] without knowing about WebRTC.
 *
 * Framing matches `gateway/rtc_tunnel.go`:
 * `[type:1][streamId:4][length:4][payload]`, 12 KiB payload chunks.
 */
class P2pTunnel internal constructor(
    private val link: P2pLink,
    private val onClose: () -> Unit = {},
) : Closeable {
    private val server = ServerSocket(0, 64, InetAddress.getByName("127.0.0.1"))
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val streams = ConcurrentHashMap<Int, LinkedBlockingQueue<TunnelFrame>>()
    private val ids = AtomicInteger(1)
    private val closed = AtomicBoolean(false)
    private val lastSeen = AtomicLong(SystemClock.elapsedRealtime())
    private val json = Json { ignoreUnknownKeys = true }

    val localUrl: String = "http://127.0.0.1:${server.localPort}"
    val port: Int get() = server.localPort

    init {
        link.onClosed = { close() }
        scope.launch { acceptLoop() }
        scope.launch { keepalive() }
    }

    /**
     * DataChannel close callbacks are slow after an abrupt peer death, so
     * probe every 5s and drop the tunnel after 15s of silence.
     */
    private suspend fun keepalive() {
        while (!closed.get()) {
            delay(5_000)
            if (closed.get()) break
            if (SystemClock.elapsedRealtime() - lastSeen.get() > 15_000) {
                Log.w("P2pTunnel", "keepalive timeout, closing")
                close()
                break
            }
            sendFrame(FRAME_PING, 0, ByteArray(0))
        }
    }

    fun onChannelMessage(data: ByteArray, binary: Boolean) {
        if (!binary || data.size < HEADER) return
        if (closed.get()) return
        lastSeen.set(SystemClock.elapsedRealtime())
        val type = data[0].toInt() and 0xff
        val id = readInt(data, 1)
        val length = readInt(data, 5)
        if (length < 0 || 9 + length > data.size) return
        val payload = data.copyOfRange(9, 9 + length)
        val queue = streams[id] ?: return
        queue.offer(TunnelFrame(type, payload))
    }

    private suspend fun acceptLoop() = withContext(Dispatchers.IO) {
        while (!closed.get()) {
            val socket = runCatching { server.accept() }.getOrNull() ?: break
            Log.d("P2pTunnel", "accepted ${socket.remoteSocketAddress} on $localUrl")
            scope.launch {
                runCatching { handle(socket) }
                runCatching { socket.close() }
            }
        }
    }

    private fun handle(socket: Socket) {
        socket.tcpNoDelay = true
        val input = BufferedInputStream(socket.getInputStream())
        val output = BufferedOutputStream(socket.getOutputStream())

        val requestLine = readLine(input) ?: return
        val parts = requestLine.split(' ')
        if (parts.size < 3) return
        val method = parts[0]
        if (method.equals("CONNECT", true)) {
            // OkHttp only uses CONNECT for https origins; the gateway is http.
            writeError(output, 501, "CONNECT unsupported")
            return
        }
        // Absolute-form appears when OkHttp is configured with this as an HTTP proxy.
        val target = parts[1]
        val path = when {
            target.startsWith("http://") || target.startsWith("https://") -> {
                val uri = runCatching { URI(target) }.getOrNull() ?: run {
                    writeError(output, 400, "bad proxy target")
                    return
                }
                (uri.rawPath.ifEmpty { "/" }) + (uri.rawQuery?.let { "?$it" } ?: "")
            }

            else -> target
        }
        if (!path.startsWith("/")) {
            writeError(output, 400, "bad target")
            return
        }

        val headers = mutableListOf<Pair<String, String>>()
        while (true) {
            val line = readLine(input) ?: return
            if (line.isEmpty()) break
            val split = line.indexOf(':')
            if (split <= 0) continue
            headers += line.substring(0, split).trim() to line.substring(split + 1).trim()
        }
        fun header(name: String): String? =
            headers.firstOrNull { it.first.equals(name, ignoreCase = true) }?.second

        val contentLength = header("Content-Length")?.toIntOrNull() ?: 0
        if (contentLength > MAX_REQUEST) {
            writeError(output, 413, "request too large")
            return
        }
        val body = if (contentLength > 0) readN(input, contentLength) else null
        if (contentLength > 0 && body == null) {
            writeError(output, 400, "truncated body")
            return
        }

        Log.d("P2pTunnel", "request $method $path")
        val id = ids.getAndIncrement()
        val queue = LinkedBlockingQueue<TunnelFrame>()
        streams[id] = queue
        try {
            val forwarded = headers.filterNot { (name, _) ->
                name.equals("Host", true) ||
                    name.equals("Connection", true) ||
                    name.equals("Content-Length", true) ||
                    name.equals("Accept-Encoding", true) ||
                    name.equals("Proxy-Connection", true)
            }
            val head = buildJsonObject {
                put("method", method)
                put("path", path)
                put("hasBody", body != null)
                put("headers", buildJsonObject {
                    forwarded.groupBy({ it.first }) { it.second }.forEach { (name, values) ->
                        put(name, buildJsonArray { values.forEach { add(it) } })
                    }
                })
            }
            if (!sendFrame(FRAME_REQUEST, id, head.toString().toByteArray())) return
            if (body != null) {
                var offset = 0
                while (offset < body.size) {
                    val end = minOf(offset + MAX_PAYLOAD, body.size)
                    if (!sendFrame(FRAME_REQUEST_BODY, id, body.copyOfRange(offset, end))) return
                    offset = end
                }
            }
            if (!sendFrame(FRAME_REQUEST_END, id, ByteArray(0))) return

            val headFrame = queue.poll(20, TimeUnit.SECONDS) ?: run {
                writeError(output, 504, "p2p timeout")
                return
            }
            if (headFrame.type != FRAME_RESPONSE_HEAD) {
                writeError(output, 502, "p2p protocol error")
                return
            }
            val status = runCatching {
                json.parseToJsonElement(headFrame.payload.toString(Charsets.UTF_8)).jsonObject
            }.getOrNull() ?: run {
                writeError(output, 502, "p2p missing response head")
                return
            }
            val code = status["status"]?.jsonPrimitive?.content?.toIntOrNull() ?: 502
            val responseHeaders = status["headers"]?.jsonObject
                ?.mapValues { (_, value) -> (value as? JsonArray)?.map { it.jsonPrimitive.content }.orEmpty() }
                ?: emptyMap()

            writeResponse(output, code, responseHeaders, queue)
        } catch (error: IOException) {
            Log.w("P2pTunnel", "request failed: ${error.message}", error)
            runCatching { writeError(output, 502, error.message ?: "p2p failed") }
        } finally {
            streams.remove(id)
            // Also covers OkHttp closing an SSE body early: without this the
            // gateway would keep the upstream stream open forever.
            runCatching { sendFrame(FRAME_CANCEL, id, ByteArray(0)) }
            runCatching { output.flush() }
        }
    }

    private fun writeResponse(
        output: OutputStream,
        status: Int,
        headers: Map<String, List<String>>,
        queue: LinkedBlockingQueue<TunnelFrame>,
    ) {
        val contentLength = headers.entries
            .firstOrNull { it.key.equals("Content-Length", true) }
            ?.value?.firstOrNull()?.toIntOrNull()
        val chunked = contentLength == null

        output.write("HTTP/1.1 $status ${reason(status)}\r\n".toByteArray())
        for ((name, values) in headers) {
            if (HOPS.any { it.equals(name, true) }) continue
            if (name.equals("Content-Length", true) && chunked) continue
            for (value in values) {
                output.write("$name: $value\r\n".toByteArray())
            }
        }
        if (chunked) output.write("Transfer-Encoding: chunked\r\n".toByteArray())
        output.write("Connection: close\r\n\r\n".toByteArray())
        output.flush()

        while (!closed.get()) {
            val frame = queue.poll(120, TimeUnit.SECONDS) ?: break
            when (frame.type) {
                FRAME_RESPONSE_BODY -> {
                    if (chunked) {
                        output.write("${Integer.toHexString(frame.payload.size)}\r\n".toByteArray())
                        output.write(frame.payload)
                        output.write("\r\n".toByteArray())
                    } else {
                        output.write(frame.payload)
                    }
                    output.flush()
                }

                FRAME_RESPONSE_END -> break
            }
        }
        if (chunked) {
            output.write("0\r\n\r\n".toByteArray())
            output.flush()
        }
    }

    private fun sendFrame(type: Int, id: Int, payload: ByteArray): Boolean {
        val out = ByteArray(HEADER + payload.size)
        out[0] = type.toByte()
        writeInt(out, 1, id)
        writeInt(out, 5, payload.size)
        payload.copyInto(out, HEADER)
        return link.send(out, true)
    }

    private fun readLine(input: InputStream): String? {
        val buffer = StringBuilder()
        while (buffer.length < MAX_LINE) {
            val value = input.read()
            if (value < 0) return null
            if (value == '\n'.code) return buffer.toString().removeSuffix("\r")
            buffer.append(value.toChar())
        }
        return null
    }

    private fun readN(input: InputStream, size: Int): ByteArray? {
        val out = ByteArray(size)
        var offset = 0
        while (offset < size) {
            val count = input.read(out, offset, size - offset)
            if (count < 0) return null
            offset += count
        }
        return out
    }

    private fun writeError(output: OutputStream, status: Int, message: String) {
        val body = """{"ok":false,"error":{"code":"p2p-tunnel","message":"$message"}}"""
            .toByteArray(Charsets.UTF_8)
        output.write(
            (
                "HTTP/1.1 $status ${reason(status)}\r\n" +
                    "Content-Type: application/json; charset=utf-8\r\n" +
                    "Content-Length: ${body.size}\r\n" +
                    "Connection: close\r\n\r\n"
                ).toByteArray(),
        )
        output.write(body)
        output.flush()
    }

    override fun close() {
        if (!closed.compareAndSet(false, true)) return
        runCatching { server.close() }
        streams.clear()
        link.close()
        scope.cancel()
        onClose()
    }

    private data class TunnelFrame(val type: Int, val payload: ByteArray)

    companion object {
        private const val HEADER = 9
        private const val MAX_PAYLOAD = 12 shl 10
        private const val MAX_REQUEST = 1 shl 20
        private const val MAX_LINE = 16 shl 10

        private const val FRAME_REQUEST = 0x01
        private const val FRAME_REQUEST_BODY = 0x02
        private const val FRAME_REQUEST_END = 0x03
        private const val FRAME_RESPONSE_HEAD = 0x04
        private const val FRAME_RESPONSE_BODY = 0x05
        private const val FRAME_RESPONSE_END = 0x06
        private const val FRAME_CANCEL = 0x07
        private const val FRAME_PING = 0x08

        private val HOPS = setOf(
            "Connection",
            "Keep-Alive",
            "Proxy-Authenticate",
            "Proxy-Authorization",
            "TE",
            "Trailer",
            "Transfer-Encoding",
            "Upgrade",
        )

        private fun readInt(data: ByteArray, offset: Int): Int =
            ((data[offset].toInt() and 0xff) shl 24) or
                ((data[offset + 1].toInt() and 0xff) shl 16) or
                ((data[offset + 2].toInt() and 0xff) shl 8) or
                (data[offset + 3].toInt() and 0xff)

        private fun writeInt(data: ByteArray, offset: Int, value: Int) {
            data[offset] = (value ushr 24).toByte()
            data[offset + 1] = (value ushr 16).toByte()
            data[offset + 2] = (value ushr 8).toByte()
            data[offset + 3] = value.toByte()
        }

        private fun reason(status: Int): String = when (status) {
            200 -> "OK"
            201 -> "Created"
            204 -> "No Content"
            400 -> "Bad Request"
            401 -> "Unauthorized"
            403 -> "Forbidden"
            404 -> "Not Found"
            409 -> "Conflict"
            413 -> "Payload Too Large"
            500 -> "Internal Server Error"
            502 -> "Bad Gateway"
            504 -> "Gateway Timeout"
            else -> "Status"
        }
    }
}
