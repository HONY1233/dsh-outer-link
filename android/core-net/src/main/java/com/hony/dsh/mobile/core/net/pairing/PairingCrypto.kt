package com.hony.dsh.mobile.core.net.pairing

import com.hony.dsh.mobile.core.net.e2ee.E2ee
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.security.SecureRandom

/**
 * 本机在配对时出示的设备身份。
 *
 * - `deviceKey`：32 字节主密钥，配对后所有请求的会话密钥与签名都从它派生；
 * - `keyId`：16 位小写十六进制，后续请求用它告诉宿主该拿哪把 deviceKey。
 *
 * 两者一旦配对就固定下来，随凭据一起存进 Keystore。（重新配对会换一把新的。）
 */
class DeviceIdentity private constructor(
    val deviceKey: ByteArray,
    val keyId: String,
) {
    val deviceKeyB64Url: String
        get() = E2ee.encodeB64Url(deviceKey)

    companion object {
        private val random = SecureRandom()

        fun generate(): DeviceIdentity {
            val key = ByteArray(32).also(random::nextBytes)
            val idBytes = ByteArray(8).also(random::nextBytes)
            val keyId = idBytes.joinToString("") { (it.toInt() and 0xff).toString(16).padStart(2, '0') }
            return DeviceIdentity(key, keyId)
        }

        /** 从已保存的 base64url 密钥还原（多电脑切换时用）。 */
        fun fromStored(deviceKeyB64Url: String, keyId: String): DeviceIdentity =
            DeviceIdentity(E2ee.decodeB64Url(deviceKeyB64Url), keyId)
    }
}

/**
 * 配对请求与回包的加解密，对应宿主 `lib/shared/e2ee-pair.js`。
 *
 * 密钥来自二维码里那张一次性票据：
 *
 *     pairKey = HKDF-SHA256(ticket, instanceId, "dsh-pair-v2", 32)
 *
 * 请求与回包用同一把 key、同一 AAD（`pair|v2|<instanceId>`）；回包必须当密文读，
 * 解不开就是失败，**绝不回退明文**——明文里是长期设备凭据。
 */
object PairingCrypto {

    fun pairKey(ticketB64Url: String, instanceId: String): ByteArray =
        E2ee.derivePairKey(E2ee.decodeB64Url(ticketB64Url), instanceId)

    /** 请求体里的 `sealed`：标准 base64 的 `nonce(12) || 密文 || tag(16)`。 */
    fun sealRequest(
        pairKey: ByteArray,
        instanceId: String,
        deviceKeyB64Url: String,
        keyId: String,
        device: Map<String, String>,
        nonce: ByteArray = E2ee.randomNonce(),
    ): String {
        val plain = buildJsonObject {
            put("deviceKey", deviceKeyB64Url)
            put("keyId", keyId)
            put("device", buildJsonObject { device.forEach { (name, value) -> put(name, value) } })
        }.toString()
        return E2ee.encodeB64(
            E2ee.seal(pairKey, nonce, plain.toByteArray(Charsets.UTF_8), E2ee.pairAad(instanceId)),
        )
    }

    /** 解回包里的 `sealed`，认证失败直接抛异常。 */
    fun openResponse(pairKey: ByteArray, instanceId: String, sealedB64: String): String {
        val sealed = E2ee.decodeB64(sealedB64)
        return String(E2ee.open(pairKey, sealed, E2ee.pairAad(instanceId)), Charsets.UTF_8)
    }
}
