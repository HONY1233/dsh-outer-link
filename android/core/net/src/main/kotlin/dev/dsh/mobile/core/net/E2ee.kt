package dev.dsh.mobile.core.net

import java.io.ByteArrayOutputStream
import java.security.MessageDigest
import java.security.SecureRandom
import java.util.Base64
import javax.crypto.Cipher
import javax.crypto.Mac
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec

/**
 * Protocol v2 byte primitives. This is the Android counterpart of
 * `host-plugin/src/vendor/e2ee.cjs`; `host-plugin/test/vectors/e2ee-vectors.json`
 * is the authority for every function here.
 */
object E2ee {
    const val NONCE_BYTES = 12
    const val TAG_BYTES = 16
    const val KEY_BYTES = 32

    private const val AEAD = "AES/GCM/NoPadding"
    private const val HMAC = "HmacSHA256"
    private val random = SecureRandom()

    fun b64url(bytes: ByteArray): String =
        Base64.getUrlEncoder().withoutPadding().encodeToString(bytes)

    fun unb64url(text: String): ByteArray {
        require(text.isEmpty() || Regex("^[A-Za-z0-9_-]*={0,2}$").matches(text)) { "bad base64url" }
        return Base64.getUrlDecoder().decode(text)
    }

    fun b64(bytes: ByteArray): String = Base64.getEncoder().encodeToString(bytes)

    fun unb64(text: String): ByteArray {
        require(text.isEmpty() || Regex("^[A-Za-z0-9+/]*={0,2}$").matches(text)) { "bad base64" }
        return Base64.getDecoder().decode(text)
    }

    fun randomBytes(size: Int): ByteArray = ByteArray(size).also(random::nextBytes)

    /** RFC 5869 HKDF-SHA256; an empty salt becomes 32 zero bytes like Node's hkdfSync. */
    fun hkdf(ikm: ByteArray, salt: ByteArray, info: String, length: Int = KEY_BYTES): ByteArray {
        val effectiveSalt = if (salt.isEmpty()) ByteArray(KEY_BYTES) else salt
        val prk = hmac(effectiveSalt, ikm)
        val out = ByteArrayOutputStream()
        var previous = ByteArray(0)
        var counter = 1
        while (out.size() < length) {
            val mac = Mac.getInstance(HMAC)
            mac.init(SecretKeySpec(prk, HMAC))
            mac.update(previous)
            mac.update(info.toByteArray(Charsets.UTF_8))
            mac.update(counter.toByte())
            previous = mac.doFinal()
            out.write(previous)
            counter += 1
        }
        return out.toByteArray().copyOf(length)
    }

    fun derivePairKey(ticket: ByteArray, instanceId: String): ByteArray =
        hkdf(ticket, instanceId.toByteArray(Charsets.UTF_8), "dsh-pair-v2")

    data class SessionKeys(val up: ByteArray, val down: ByteArray, val sig: ByteArray)

    fun deriveSessionKeys(deviceKey: ByteArray): SessionKeys = SessionKeys(
        up = hkdf(deviceKey, ByteArray(0), "dsh-v2|up"),
        down = hkdf(deviceKey, ByteArray(0), "dsh-v2|down"),
        sig = hkdf(deviceKey, ByteArray(0), "dsh-v2|sig"),
    )

    fun seal(key: ByteArray, plain: ByteArray, aad: String, nonce: ByteArray = randomBytes(NONCE_BYTES)): ByteArray =
        sealWithNonce(key, nonce, plain, aad)

    fun sealWithNonce(key: ByteArray, nonce: ByteArray, plain: ByteArray, aad: String): ByteArray {
        require(nonce.size == NONCE_BYTES) { "nonce must be 12 bytes" }
        val cipher = Cipher.getInstance(AEAD)
        cipher.init(Cipher.ENCRYPT_MODE, SecretKeySpec(key, "AES"), GCMParameterSpec(TAG_BYTES * 8, nonce))
        cipher.updateAAD(aad.toByteArray(Charsets.UTF_8))
        val sealed = cipher.doFinal(plain)
        return nonce + sealed
    }

    /** Opens `nonce || ciphertext || tag`; authentication failure throws. */
    fun open(key: ByteArray, sealed: ByteArray, aad: String): ByteArray {
        require(sealed.size >= NONCE_BYTES + TAG_BYTES) { "ciphertext too short" }
        val nonce = sealed.copyOfRange(0, NONCE_BYTES)
        val body = sealed.copyOfRange(NONCE_BYTES, sealed.size - TAG_BYTES)
        val tag = sealed.copyOfRange(sealed.size - TAG_BYTES, sealed.size)
        val cipher = Cipher.getInstance(AEAD)
        cipher.init(Cipher.DECRYPT_MODE, SecretKeySpec(key, "AES"), GCMParameterSpec(TAG_BYTES * 8, nonce))
        cipher.updateAAD(aad.toByteArray(Charsets.UTF_8))
        return cipher.doFinal(body + tag)
    }

    fun pairAad(instanceId: String): String = "pair|v2|$instanceId"

    fun upAad(method: String, path: String): String = "v2|up|${method.uppercase()}|$path"

    fun downAad(method: String, path: String, ts: Long, nonce: String): String =
        "v2|down|${method.uppercase()}|$path|$ts|$nonce"

    fun sseAad(path: String, ts: Long, nonce: String, seq: Int): String =
        "v2|down|sse|$path|$ts|$nonce|$seq"

    fun canonicalString(
        method: String,
        path: String,
        query: String,
        ts: Long,
        nonce: String,
        bodyBytes: ByteArray,
    ): String {
        val digest = MessageDigest.getInstance("SHA-256").digest(bodyBytes)
        val hex = digest.joinToString("") { "%02x".format(it) }
        return listOf("v2", method.uppercase(), path, query, ts.toString(), nonce, hex).joinToString("\n")
    }

    fun sign(sigKey: ByteArray, canonical: String): String =
        b64url(hmac(sigKey, canonical.toByteArray(Charsets.UTF_8)))

    private fun hmac(key: ByteArray, data: ByteArray): ByteArray {
        val mac = Mac.getInstance(HMAC)
        mac.init(SecretKeySpec(key, HMAC))
        return mac.doFinal(data)
    }
}
