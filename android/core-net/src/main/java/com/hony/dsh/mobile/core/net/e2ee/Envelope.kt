package com.hony.dsh.mobile.core.net.e2ee

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive

/**
 * 协议 v2 的请求信封与响应解封，对应宿主 `lib/shared/e2ee-request.js`。
 *
 * 请求侧：密文 body 是 `{"v":2,"c":"<base64(nonce||密文||tag)>"}`，签名覆盖这串
 * **线上原样字节**（连同 `X-Dsh-Ts` / `X-Dsh-Nonce`）。
 *
 * 响应侧：`{"v":2,"n":"<base64url 的 12 字节 nonce>","c":"<base64 的密文+tag>"}`，
 * 拼回 `nonce||密文||tag` 再解；AAD 绑的是**请求**的 ts 与 nonce。
 * 明文响应（401/403/503 与业务错误）没有这两格，原样返回。
 */
data class SignedRequest(
    val headers: Map<String, String>,
    val body: ByteArray?,
    val ts: Long,
    val nonce: String,
)

object Envelope {
    private val json = Json { ignoreUnknownKeys = true }

    fun sign(
        keys: E2ee.SessionKeys,
        keyId: String,
        method: String,
        path: String,
        query: String = "",
        plainBody: ByteArray? = null,
        ts: Long = System.currentTimeMillis(),
        headerNonce: ByteArray = E2ee.randomNonce(),
        bodyNonce: ByteArray = E2ee.randomNonce(),
    ): SignedRequest {
        val nonce = E2ee.encodeB64Url(headerNonce)
        val bodyBytes = if (plainBody == null || plainBody.isEmpty()) {
            ByteArray(0)
        } else {
            val sealed = E2ee.seal(keys.up, bodyNonce, plainBody, E2ee.upAad(method, path))
            "{\"v\":2,\"c\":\"${E2ee.encodeB64(sealed)}\"}".toByteArray(Charsets.UTF_8)
        }
        val signature = E2ee.sign(keys.sig, E2ee.canonical(method, path, query, ts, nonce, bodyBytes))
        return SignedRequest(
            headers = mapOf(
                "X-Dsh-Proto" to "2",
                "X-Dsh-Key-Id" to keyId,
                "X-Dsh-Ts" to ts.toString(),
                "X-Dsh-Nonce" to nonce,
                "X-Dsh-Sig" to signature,
            ),
            body = bodyBytes.takeIf { it.isNotEmpty() },
            ts = ts,
            nonce = nonce,
        )
    }

    /**
     * 解一条响应。不是信封（明文业务响应）就原样返回文本。
     *
     * 列表类响应会「外层留 ok/revision/generatedAt、正文放进 env」：这里把 `env` 解出来
     * 返回正文，调用方只用读 items 之类的业务字段。
     *
     * @throws javax.crypto.AEADBadTagException 认证不过：这条响应不能信，调用方必须当失败处理。
     */
    fun openResponse(
        keys: E2ee.SessionKeys,
        method: String,
        path: String,
        ts: Long,
        nonce: String,
        text: String,
    ): String {
        val obj = runCatching { json.parseToJsonElement(text).jsonObject }.getOrNull() ?: return text
        if (obj.isEnvelope()) {
            return openWire(keys, E2ee.downAad(method, path, ts, nonce), obj)
        }
        // 列表类响应的外层形态：{ ok, revision, generatedAt, env: {v,n,c} }
        val env = obj["env"] as? kotlinx.serialization.json.JsonObject ?: return text
        if (!env.isEnvelope()) return text
        return openWire(keys, E2ee.downAad(method, path, ts, nonce), env)
    }

    /**
     * 解一条 SSE 帧。SSE 每帧独立信封，AAD 绑路径 + 请求 ts/nonce + 帧序号（从 1 起）。
     */
    fun openStreamFrame(
        keys: E2ee.SessionKeys,
        path: String,
        ts: Long,
        nonce: String,
        seq: Int,
        wire: String,
    ): String {
        val obj = runCatching { json.parseToJsonElement(wire).jsonObject }.getOrNull()
            ?: throw IllegalStateException("SSE 帧不是 JSON")
        if (!obj.isEnvelope()) throw IllegalStateException("SSE 帧不是加密信封")
        return openWire(keys, E2ee.sseAad(path, ts, nonce, seq), obj)
    }

    private fun kotlinx.serialization.json.JsonObject.isEnvelope(): Boolean =
        this["v"]?.jsonPrimitive?.intOrNull == 2

    private fun openWire(
        keys: E2ee.SessionKeys,
        aad: String,
        obj: kotlinx.serialization.json.JsonObject,
    ): String {
        val n = obj["n"]?.jsonPrimitive?.contentOrNull ?: throw IllegalStateException("信封缺少 n")
        val c = obj["c"]?.jsonPrimitive?.contentOrNull ?: throw IllegalStateException("信封缺少 c")
        val sealed = E2ee.decodeB64Url(n) + E2ee.decodeB64(c)
        return String(E2ee.open(keys.down, sealed, aad), Charsets.UTF_8)
    }
}
