package com.hony.dsh.mobile.core.net.e2ee

import java.security.MessageDigest
import java.security.SecureRandom
import java.util.Base64
import javax.crypto.Cipher
import javax.crypto.Mac
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec

/**
 * 协议 v2 的字节级原语，与宿主 `lib/shared/e2ee.js` 逐字节等价。
 *
 * 只有三样算法：AES-256-GCM、HKDF-SHA256、HMAC-SHA256。正确性靠宿主仓库里的
 * `test/e2ee-vectors.json` 保证（见 E2eeVectorsTest），不靠两份实现互相阅读。
 *
 * 几条容易写错的：
 *  - `seal` 的输出是 `nonce(12) || 密文 || tag(16)` 一整串；信封里再拆成 `n` / `c` 两格。
 *  - 签名签的是**密文**（线上原样的请求体字节），不是明文。
 *  - 规范串的摘要用小写十六进制 64 字符，分隔符是 `\n`。
 */
object E2ee {
    const val NONCE_BYTES = 12
    const val TAG_BYTES = 16

    private const val KEY_BYTES = 32
    private const val AEAD = "AES/GCM/NoPadding"
    private const val HMAC = "HmacSHA256"

    private val urlEncoder = Base64.getUrlEncoder().withoutPadding()
    private val urlDecoder = Base64.getUrlDecoder()
    private val stdEncoder = Base64.getEncoder()
    private val stdDecoder = Base64.getDecoder()

    fun encodeB64Url(bytes: ByteArray): String = urlEncoder.encodeToString(bytes)
    fun decodeB64Url(text: String): ByteArray = urlDecoder.decode(text)
    fun encodeB64(bytes: ByteArray): String = stdEncoder.encodeToString(bytes)
    fun decodeB64(text: String): ByteArray = stdDecoder.decode(text)

    /** RFC 5869 HKDF-SHA256，输出 32 字节（单块足够，不需要第二块）。 */
    fun hkdf32(ikm: ByteArray, salt: ByteArray, info: String): ByteArray {
        val mac = Mac.getInstance(HMAC)
        mac.init(SecretKeySpec(if (salt.isEmpty()) ByteArray(KEY_BYTES) else salt, HMAC))
        val prk = mac.doFinal(ikm)
        mac.init(SecretKeySpec(prk, HMAC))
        mac.update(ByteArray(0))
        mac.update(info.toByteArray(Charsets.UTF_8))
        mac.update(1)
        return mac.doFinal()
    }

    /** 二维码 / 零接触登记那张一次性票据 → 配对密钥。salt 取实例号。 */
    fun derivePairKey(ticket: ByteArray, instanceId: String): ByteArray =
        hkdf32(ticket, instanceId.toByteArray(Charsets.UTF_8), "dsh-pair-v2")

    /** 设备主密钥 → 上行 / 下行 / 签名三把，方向分开不共用。 */
    fun deriveSessionKeys(deviceKey: ByteArray): SessionKeys = SessionKeys(
        up = hkdf32(deviceKey, ByteArray(0), "dsh-v2|up"),
        down = hkdf32(deviceKey, ByteArray(0), "dsh-v2|down"),
        sig = hkdf32(deviceKey, ByteArray(0), "dsh-v2|sig"),
    )

    /** 封：`nonce(12) || 密文 || tag(16)`。 */
    fun seal(key: ByteArray, nonce: ByteArray, plain: ByteArray, aad: String): ByteArray {
        require(nonce.size == NONCE_BYTES) { "nonce 必须是 12 字节" }
        val cipher = Cipher.getInstance(AEAD)
        cipher.init(Cipher.ENCRYPT_MODE, SecretKeySpec(key, "AES"), GCMParameterSpec(TAG_BYTES * 8, nonce))
        cipher.updateAAD(aad.toByteArray(Charsets.UTF_8))
        return nonce + cipher.doFinal(plain)
    }

    /** 解：入参是 `nonce || 密文 || tag`。认证不过抛异常，绝不返回半截明文。 */
    fun open(key: ByteArray, sealed: ByteArray, aad: String): ByteArray {
        require(sealed.size >= NONCE_BYTES + TAG_BYTES) { "密文长度不足" }
        val nonce = sealed.copyOfRange(0, NONCE_BYTES)
        val body = sealed.copyOfRange(NONCE_BYTES, sealed.size)
        val cipher = Cipher.getInstance(AEAD)
        cipher.init(Cipher.DECRYPT_MODE, SecretKeySpec(key, "AES"), GCMParameterSpec(TAG_BYTES * 8, nonce))
        cipher.updateAAD(aad.toByteArray(Charsets.UTF_8))
        return cipher.doFinal(body)
    }

    fun pairAad(instanceId: String): String = "pair|v2|$instanceId"
    fun upAad(method: String, path: String): String = "v2|up|${method.uppercase()}|$path"
    fun downAad(method: String, path: String, ts: Long, nonce: String): String =
        "v2|down|${method.uppercase()}|$path|$ts|$nonce"
    fun paramsAad(ts: Long, nonce: String): String = "v2|params|$ts|$nonce"

    /** SSE 逐帧 AAD：绑路径、请求 ts/nonce 与帧序号（宿主从 1 起数）。 */
    fun sseAad(path: String, ts: Long, nonce: String, seq: Int): String =
        "v2|down|sse|$path|$ts|$nonce|$seq"

    /**
     * 签名规范串：`v2 \n METHOD \n PATH \n QUERY \n TS \n NONCE \n HEX(sha256(body))`。
     * `body` 是线上原样的请求体字节（GET 就是空字节）。
     */
    fun canonical(method: String, path: String, query: String, ts: Long, nonce: String, body: ByteArray): String {
        val digest = MessageDigest.getInstance("SHA-256").digest(body)
        return buildString {
            append("v2\n")
            append(method.uppercase()).append('\n')
            append(path).append('\n')
            append(query).append('\n')
            append(ts).append('\n')
            append(nonce).append('\n')
            append(digest.toHex())
        }
    }

    fun sign(keySig: ByteArray, canonical: String): String {
        val mac = Mac.getInstance(HMAC)
        mac.init(SecretKeySpec(keySig, HMAC))
        return encodeB64Url(mac.doFinal(canonical.toByteArray(Charsets.UTF_8)))
    }

    fun randomNonce(): ByteArray = ByteArray(NONCE_BYTES).also { SecureRandom().nextBytes(it) }

    private fun ByteArray.toHex(): String = joinToString("") {
        (it.toInt() and 0xff).toString(16).padStart(2, '0')
    }

    data class SessionKeys(val up: ByteArray, val down: ByteArray, val sig: ByteArray)
}
