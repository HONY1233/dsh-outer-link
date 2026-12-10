package com.hony.dsh.mobile.core.net.pairing

import com.hony.dsh.mobile.core.net.e2ee.E2ee
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Test

/**
 * 用宿主 `test/e2ee-vectors.json` 的固定向量钉住配对这层。
 *
 * 向量输入是十六进制原始字节；二维码里票据是 base64url，所以测试先把十六进制转成
 * base64url 再进客户端接口。
 */
class PairingCryptoTest {

    private val ticketBytes = hex("1111111111111111111111111111111111111111111111111111111111111111")
    private val ticketB64Url = E2ee.encodeB64Url(ticketBytes)
    private val deviceKeyB64Url = E2ee.encodeB64Url(hex("2222222222222222222222222222222222222222222222222222222222222222"))
    private val instanceId = "a1b2c3d4"
    private val pairNonce = hex("333333333333333333333333")
    private val downNonce = hex("555555555555555555555555")

    private val pairSealedHex =
        "3333333333333333333333332e5df2fd321e26a782502236d93f117f235ceb9c51546018e7290c8d96fa5e9edafb1eaf5d562b2c43b96ba02b04cd8a0f65ee423391a9f90c41af83684fc646aed4b35a70bbdcc038b275d8e94d88c1dbe55d4c7ad60e5d37f6cff7b3933de2efb166d6d75a74c4d5ad6e8d3ab68c6f1dce3375d5bf0b28da49d33436e964424de9facef1a2576b46677bf1e55e7fc0d84f"

    @Test
    fun `票据派生出的配对密钥与宿主一致`() {
        assertArrayEquals(
            hex("e1d2ef23fffd21bb8662bfa22b9952e251588a96eb2ff6e85254a4a1edf62e59"),
            PairingCrypto.pairKey(ticketB64Url, instanceId),
        )
    }

    @Test
    fun `配对请求密文与宿主向量逐字节一致`() {
        val sealed = PairingCrypto.sealRequest(
            pairKey = PairingCrypto.pairKey(ticketB64Url, instanceId),
            instanceId = instanceId,
            deviceKeyB64Url = deviceKeyB64Url,
            keyId = "0011223344556677",
            device = linkedMapOf("name" to "iPhone", "platform" to "ios"),
            nonce = pairNonce,
        )
        assertEquals(pairSealedHex, toHex(E2ee.decodeB64(sealed)))
    }

    @Test
    fun `回包能解出明文，改一个字节就整条失败`() {
        val pairKey = PairingCrypto.pairKey(ticketB64Url, instanceId)
        val plain = """{"ok":true,"token":"a1b2c3d4.1.xyz"}"""
        val sealed = E2ee.seal(pairKey, downNonce, plain.toByteArray(Charsets.UTF_8), E2ee.pairAad(instanceId))
        assertEquals(plain, PairingCrypto.openResponse(pairKey, instanceId, E2ee.encodeB64(sealed)))

        val tampered = sealed.copyOf().also { it[it.size - 1] = (it[it.size - 1].toInt() xor 1).toByte() }
        assertThrows(Exception::class.java) {
            PairingCrypto.openResponse(pairKey, instanceId, E2ee.encodeB64(tampered))
        }
    }

    private fun hex(text: String): ByteArray =
        ByteArray(text.length / 2) { i -> text.substring(i * 2, i * 2 + 2).toInt(16).toByte() }

    private fun toHex(bytes: ByteArray): String =
        bytes.joinToString("") { (it.toInt() and 0xff).toString(16).padStart(2, '0') }
}
