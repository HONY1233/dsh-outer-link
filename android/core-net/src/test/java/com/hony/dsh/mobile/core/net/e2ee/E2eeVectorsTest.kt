package com.hony.dsh.mobile.core.net.e2ee

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Test

/**
 * 用宿主仓库 `test/e2ee-vectors.json` 的固定向量钉住 Kotlin 实现。
 *
 * 这些数字是跨端的唯一真源：两端都不读对方的代码，只看同一份向量。
 * 协议改动时先重生成向量，再让两边测试一起红/绿。
 */
class E2eeVectorsTest {

    private val ticket = hex("1111111111111111111111111111111111111111111111111111111111111111")
    private val deviceKey = hex("2222222222222222222222222222222222222222222222222222222222222222")
    private val instanceId = "a1b2c3d4"
    private val pairNonce = hex("333333333333333333333333")
    private val bodyNonce = hex("444444444444444444444444")
    private val downNonce = hex("555555555555555555555555")
    private val paramsNonce = hex("666666666666666666666666")
    private val requestMethod = "POST"
    private val requestPath = "/api/mobile/v1/session/send"
    private val requestQuery = "?fresh=1"
    private val requestTs = 1761292800123L
    /** 请求头 nonce 在向量里的 base64url 形式（0x44 * 12）。 */
    private val requestNonce = "RERERERERERERERE"

    private val pairPlain = "{\"deviceKey\":\"IiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiI\",\"keyId\":\"0011223344556677\",\"device\":{\"name\":\"iPhone\",\"platform\":\"ios\"}}"
    private val bodyPlain = "{\"sessionId\":\"abc\",\"text\":\"你好，世界\"}"
    private val responsePlain = "{\"ok\":true,\"data\":{\"received\":1}}"
    private val paramsPlain = "{\"path\":\"/Users/x/project\",\"query\":\"日志\"}"

    @Test
    fun `配对密钥与三把会话密钥与宿主逐字节一致`() {
        assertArrayEquals(
            hex("e1d2ef23fffd21bb8662bfa22b9952e251588a96eb2ff6e85254a4a1edf62e59"),
            E2ee.derivePairKey(ticket, instanceId),
        )
        val keys = E2ee.deriveSessionKeys(deviceKey)
        assertArrayEquals(hex("066a168ca46a1d7698d4448b78f9b56900d472e7fd22fd851ce6cdc1410a86dc"), keys.up)
        assertArrayEquals(hex("20ac0b940cb5f7ce9b36e58f85a2a1c8418ccbb1c40256e1447187e0ae015ea0"), keys.down)
        assertArrayEquals(hex("3329b0136c54d7f6bf1844998a96f010c52bf775e2ff670cf084bddee7a93903"), keys.sig)
    }

    @Test
    fun `配对请求、上行体、下行回包、参数信封的密文字节一致`() {
        val pairKey = E2ee.derivePairKey(ticket, instanceId)
        assertEquals(
            "3333333333333333333333332e5df2fd321e26a782502236d93f117f235ceb9c51546018e7290c8d96fa5e9edafb1eaf5d562b2c43b96ba02b04cd8a0f65ee423391a9f90c41af83684fc646aed4b35a70bbdcc038b275d8e94d88c1dbe55d4c7ad60e5d37f6cff7b3933de2efb166d6d75a74c4d5ad6e8d3ab68c6f1dce3375d5bf0b28da49d33436e964424de9facef1a2576b46677bf1e55e7fc0d84f",
            toHex(E2ee.seal(pairKey, pairNonce, pairPlain.toByteArray(Charsets.UTF_8), E2ee.pairAad(instanceId))),
        )

        val keys = E2ee.deriveSessionKeys(deviceKey)
        assertEquals(
            "4444444444444444444444442c60dda80d79ab35be54e3fce408c2d2f188551547c7da64f3b6b065a6767706dc085a1f84b256933efad1bc56c19364301dd52991b3294acddc46b5",
            toHex(E2ee.seal(keys.up, bodyNonce, bodyPlain.toByteArray(Charsets.UTF_8), E2ee.upAad(requestMethod, requestPath))),
        )
        assertEquals(
            "5555555555555555555555557e046fddeef74bc5bd046454412b5e4a406d3e12c816c01f7b5154d2cba62e8396a590364a4e1837782605a624252d5243",
            toHex(E2ee.seal(keys.down, downNonce, responsePlain.toByteArray(Charsets.UTF_8), E2ee.downAad(requestMethod, requestPath, requestTs, requestNonce))),
        )
        assertEquals(
            "666666666666666666666666ee1c241b9c9ce7ed8279fdf2087dbce391c5fe4b71e04a02147c44a8b39523c2ec1afacf194036bf275400d71a9c0b27775854611268fa524b000be5",
            toHex(E2ee.seal(keys.up, paramsNonce, paramsPlain.toByteArray(Charsets.UTF_8), E2ee.paramsAad(requestTs, requestNonce))),
        )
    }

    @Test
    fun `规范串与签名与宿主一致`() {
        val keys = E2ee.deriveSessionKeys(deviceKey)
        val envelopeJson = "{\"v\":2,\"c\":\"${E2ee.encodeB64(E2ee.seal(keys.up, bodyNonce, bodyPlain.toByteArray(Charsets.UTF_8), E2ee.upAad(requestMethod, requestPath)))}\"}"
        val canonical = E2ee.canonical(
            requestMethod, requestPath, requestQuery, requestTs, requestNonce,
            envelopeJson.toByteArray(Charsets.UTF_8),
        )
        assertEquals(
            "v2\nPOST\n/api/mobile/v1/session/send\n?fresh=1\n1761292800123\nRERERERERERERERE\n39abbda0fa1406570963b69ea850f349b6c3e340ad106a8865478b9b011ab1b3",
            canonical,
        )
        assertEquals("62h639TTDANOTHuxyQ90rys19u8U_Vcu2NPNzEuXJaY", E2ee.sign(keys.sig, canonical))
    }

    @Test
    fun `信封入口产出的 body 与签名与向量一致`() {
        val keys = E2ee.deriveSessionKeys(deviceKey)
        val signed = Envelope.sign(
            keys = keys,
            keyId = "0011223344556677",
            method = requestMethod,
            path = requestPath,
            query = requestQuery,
            plainBody = bodyPlain.toByteArray(Charsets.UTF_8),
            ts = requestTs,
            headerNonce = hex("444444444444444444444444"),
            bodyNonce = bodyNonce,
        )
        val body = String(signed.body!!, Charsets.UTF_8)
        assertEquals(
            "{\"v\":2,\"c\":\"${E2ee.encodeB64(E2ee.seal(keys.up, bodyNonce, bodyPlain.toByteArray(Charsets.UTF_8), E2ee.upAad(requestMethod, requestPath)))}\"}",
            body,
        )
        assertEquals("62h639TTDANOTHuxyQ90rys19u8U_Vcu2NPNzEuXJaY", signed.headers["X-Dsh-Sig"])
        assertEquals("2", signed.headers["X-Dsh-Proto"])
        assertEquals(requestNonce, signed.headers["X-Dsh-Nonce"])
    }

    @Test
    fun `回包解封：信封能还原明文，明文响应原样返回`() {
        val keys = E2ee.deriveSessionKeys(deviceKey)
        val sealed = E2ee.seal(keys.down, downNonce, responsePlain.toByteArray(Charsets.UTF_8), E2ee.downAad(requestMethod, requestPath, requestTs, requestNonce))
        val wire = "{\"v\":2,\"n\":\"${E2ee.encodeB64Url(downNonce)}\",\"c\":\"${E2ee.encodeB64(sealed.copyOfRange(E2ee.NONCE_BYTES, sealed.size))}\"}"
        assertEquals(
            responsePlain,
            Envelope.openResponse(keys, requestMethod, requestPath, requestTs, requestNonce, wire),
        )
        assertEquals(
            "{\"ok\":false,\"error\":{\"code\":\"device-revoked\"}}",
            Envelope.openResponse(keys, "GET", "/api/mobile/v1/status", 1L, "abc", "{\"ok\":false,\"error\":{\"code\":\"device-revoked\"}}"),
        )
    }

    @Test
    fun `列表响应的外层元数据与 env 正文都能读`() {
        val keys = E2ee.deriveSessionKeys(deviceKey)
        val inner = "{\"items\":[{\"sessionId\":\"s1\"}]}"
        val sealed = E2ee.seal(keys.down, downNonce, inner.toByteArray(Charsets.UTF_8), E2ee.downAad("GET", "/api/mobile/v1/sessions", requestTs, requestNonce))
        val wire = "{\"ok\":true,\"revision\":\"r1\",\"generatedAt\":1,\"env\":{\"v\":2,\"n\":\"${E2ee.encodeB64Url(downNonce)}\",\"c\":\"${E2ee.encodeB64(sealed.copyOfRange(E2ee.NONCE_BYTES, sealed.size))}\"}}"
        assertEquals(
            inner,
            Envelope.openResponse(keys, "GET", "/api/mobile/v1/sessions", requestTs, requestNonce, wire),
        )
    }

    @Test
    fun `SSE 帧按帧序号解密，错号必须失败`() {
        val keys = E2ee.deriveSessionKeys(deviceKey)
        val path = "/api/mobile/v1/session/stream"
        val plain = "{\"type\":\"session/heartbeat\"}"
        val sealed = E2ee.seal(keys.down, downNonce, plain.toByteArray(Charsets.UTF_8), E2ee.sseAad(path, requestTs, requestNonce, 1))
        val wire = "{\"v\":2,\"n\":\"${E2ee.encodeB64Url(downNonce)}\",\"c\":\"${E2ee.encodeB64(sealed.copyOfRange(E2ee.NONCE_BYTES, sealed.size))}\"}"
        assertEquals(plain, Envelope.openStreamFrame(keys, path, requestTs, requestNonce, 1, wire))
        assertThrows(Exception::class.java) {
            Envelope.openStreamFrame(keys, path, requestTs, requestNonce, 2, wire)
        }
    }

    private fun hex(text: String): ByteArray =
        ByteArray(text.length / 2) { i -> text.substring(i * 2, i * 2 + 2).toInt(16).toByte() }

    private fun toHex(bytes: ByteArray): String =
        bytes.joinToString("") { (it.toInt() and 0xff).toString(16).padStart(2, '0') }
}
