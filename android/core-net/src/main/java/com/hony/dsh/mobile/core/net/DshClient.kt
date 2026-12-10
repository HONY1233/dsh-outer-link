package com.hony.dsh.mobile.core.net

import com.hony.dsh.mobile.core.net.e2ee.E2ee
import com.hony.dsh.mobile.core.net.e2ee.Envelope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.util.concurrent.TimeUnit

/** 一条响应：状态码 + 已解封的正文（信封解不开时是原始正文）。 */
data class DshResponse(val code: Int, val text: String) {
    val isSuccessful: Boolean get() = code in 200..299
}

/**
 * 协议 v2 的移动端 HTTP 客户端。
 *
 * 每条请求都带设备凭据与 `X-Dsh-Proto: 2`；body 按信封加密，签名覆盖线上字节。
 * 响应统一走 [Envelope.openResponse]，明文业务错误（401/403/503）原样返回。
 */
class DshClient(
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

    suspend fun get(path: String, query: String = ""): DshResponse = request("GET", path, query, null)

    suspend fun post(path: String, json: String, query: String = ""): DshResponse =
        request("POST", path, query, json.toByteArray(Charsets.UTF_8))

    private suspend fun request(method: String, path: String, query: String, body: ByteArray?): DshResponse =
        withContext(Dispatchers.IO) {
            val signed = Envelope.sign(keys, keyId, method, path, query, body)
            val builder = Request.Builder()
                .url(base + path + query)
                .header("X-Dsh-Device-Credential", credential)
                .header("X-Dsh-Proto", "2")
            if (instanceId.isNotBlank()) builder.header("X-Dsh-Instance", instanceId)
            if (deviceId.isNotBlank()) builder.header("X-Dsh-Device", deviceId)
            signed.headers.forEach { (name, value) -> builder.header(name, value) }
            val requestBody = when {
                signed.body != null -> signed.body!!.toRequestBody(JSON)
                method == "GET" -> null
                else -> ByteArray(0).toRequestBody(JSON)
            }
            http.newCall(builder.method(method, requestBody).build()).execute().use { response ->
                val text = response.body?.string().orEmpty()
                DshResponse(
                    code = response.code,
                    text = Envelope.openResponse(keys, method, path, signed.ts, signed.nonce, text),
                )
            }
        }

    private companion object {
        val JSON = "application/json; charset=utf-8".toMediaType()

        fun defaultHttp(): OkHttpClient = OkHttpClient.Builder()
            .connectTimeout(10, TimeUnit.SECONDS)
            .readTimeout(20, TimeUnit.SECONDS)
            .build()
    }
}
