package com.hony.dsh.mobile.core.net.session

import com.hony.dsh.mobile.core.net.e2ee.E2ee
import com.hony.dsh.mobile.core.net.e2ee.Envelope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.OkHttpClient
import okhttp3.Request
import java.io.IOException
import java.util.concurrent.TimeUnit

class SseHttpException(val status: Int, val bodyText: String) : IOException("HTTP $status")

class SseProtocolException(message: String) : IOException(message)

/** 一条已解密的 SSE 记录：`id` 是 SSE 层字段（断线续传用），`payload` 是明文字 JSON。 */
data class SseFrame(val id: String?, val payload: String)

/**
 * 协议 v2 的 SSE 连接。
 *
 * 请求本身走签名头；响应必须是 `X-Dsh-Proto: 2`，每条 `data:` 是独立信封，AAD 绑
 * 路径 + 请求 ts/nonce + 帧序号（宿主从 1 起数，心跳也占一个号）。
 *
 * 读超时 45s：宿主每 15s 必发一次 `session/heartbeat`，三拍不到就当断线。
 */
class SseStream(
    baseUrl: String,
    private val keyId: String,
    deviceKey: ByteArray,
    private val credential: String,
    private val instanceId: String = "",
    private val deviceId: String = "",
    private val http: OkHttpClient = defaultHttp(),
) {
    private val base = baseUrl.trim().trimEnd('/')
    private val keys = E2ee.deriveSessionKeys(deviceKey)

    suspend fun open(
        path: String,
        query: String,
        onOpen: () -> Unit = {},
        onFrame: suspend (SseFrame) -> Unit,
    ): Unit = withContext(Dispatchers.IO) {
        val signed = Envelope.sign(keys, keyId, "GET", path, query)
        val builder = Request.Builder()
            .url(base + path + query)
            .header("X-Dsh-Device-Credential", credential)
            .header("X-Dsh-Proto", "2")
            .header("Accept", "text/event-stream")
        if (instanceId.isNotBlank()) builder.header("X-Dsh-Instance", instanceId)
        if (deviceId.isNotBlank()) builder.header("X-Dsh-Device", deviceId)
        signed.headers.forEach { (name, value) -> builder.header(name, value) }

        http.newCall(builder.get().build()).execute().use { response ->
            if (response.code != 200) {
                throw SseHttpException(response.code, response.body?.string().orEmpty())
            }
            if (response.header("x-dsh-proto") != "2") {
                throw SseProtocolException("这条流没有加密，已拒绝")
            }
            onOpen()
            val source = response.body?.source() ?: throw SseProtocolException("流响应没有正文")

            var frameSeq = 0
            var data = StringBuilder()
            var id: String? = null
            var hasData = false

            while (true) {
                val line = source.readUtf8Line() ?: break
                when {
                    line.isEmpty() -> {
                        if (!hasData) continue
                        frameSeq += 1
                        val plain = try {
                            Envelope.openStreamFrame(keys, path, signed.ts, signed.nonce, frameSeq, data.toString())
                        } catch (error: Exception) {
                            throw SseProtocolException("SSE 第 $frameSeq 帧解不开：${error.message}")
                        }
                        onFrame(SseFrame(id, plain))
                        data = StringBuilder()
                        id = null
                        hasData = false
                    }
                    line.startsWith(":") -> Unit
                    line.startsWith("data:") -> {
                        val part = line.substring(5).removePrefix(" ")
                        if (hasData) data.append('\n')
                        data.append(part)
                        hasData = true
                    }
                    line.startsWith("id:") -> id = line.substring(3).trim()
                    line.startsWith("retry:") -> Unit
                }
            }
        }
    }

    private companion object {
        fun defaultHttp(): OkHttpClient = OkHttpClient.Builder()
            .connectTimeout(8, TimeUnit.SECONDS)
            .readTimeout(45, TimeUnit.SECONDS)
            .retryOnConnectionFailure(false)
            .build()
    }
}
