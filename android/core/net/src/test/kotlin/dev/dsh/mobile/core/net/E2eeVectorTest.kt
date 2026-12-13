package dev.dsh.mobile.core.net

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Test
import java.io.File

/** Byte-for-byte agreement with the host implementation, via the shared vectors. */
class E2eeVectorTest {
    private val vectors: JsonObject by lazy {
        val file = File("host-plugin/test/vectors/e2ee-vectors.json")
        check(file.exists()) { "missing vectors at ${file.absolutePath} (working dir ${File(".").absolutePath})" }
        Json.parseToJsonElement(file.readText()).jsonObject
    }

    private fun JsonObject.text(key: String): String = getValue(key).jsonPrimitive.content

    private fun hex(text: String): ByteArray =
        ByteArray(text.length / 2) { index -> text.substring(index * 2, index * 2 + 2).toInt(16).toByte() }

    private fun toHex(bytes: ByteArray): String = bytes.joinToString("") { "%02x".format(it) }

    @Test
    fun `keys match the contract vectors`() {
        val input = vectors.getValue("inputs").jsonObject
        val expect = vectors.getValue("expect").jsonObject
        val ticket = hex(input.text("ticket"))
        val deviceKey = hex(input.text("deviceKey"))

        val pairKey = E2ee.derivePairKey(ticket, input.text("instanceId"))
        assertEquals(expect.text("pairKey"), toHex(pairKey))

        val keys = E2ee.deriveSessionKeys(deviceKey)
        assertEquals(expect.text("keyUp"), toHex(keys.up))
        assertEquals(expect.text("keyDown"), toHex(keys.down))
        assertEquals(expect.text("keySig"), toHex(keys.sig))
    }

    @Test
    fun `sealed bodies match the contract vectors`() {
        val input = vectors.getValue("inputs").jsonObject
        val expect = vectors.getValue("expect").jsonObject
        val ticket = hex(input.text("ticket"))
        val deviceKey = hex(input.text("deviceKey"))
        val pairKey = E2ee.derivePairKey(ticket, input.text("instanceId"))
        val keys = E2ee.deriveSessionKeys(deviceKey)

        assertEquals(
            expect.text("pairSealed"),
            toHex(
                E2ee.sealWithNonce(
                    pairKey,
                    hex(input.text("pairNonce")),
                    input.text("pairPlain").toByteArray(Charsets.UTF_8),
                    E2ee.pairAad(input.text("instanceId")),
                ),
            ),
        )

        assertEquals(
            expect.text("upSealed"),
            toHex(
                E2ee.sealWithNonce(
                    keys.up,
                    hex(input.text("bodyNonce")),
                    input.text("bodyPlain").toByteArray(Charsets.UTF_8),
                    E2ee.upAad(input.text("requestMethod"), input.text("requestPath")),
                ),
            ),
        )

        assertEquals(
            expect.text("downSealed"),
            toHex(
                E2ee.sealWithNonce(
                    keys.down,
                    hex(input.text("downNonce")),
                    input.text("responsePlain").toByteArray(Charsets.UTF_8),
                    E2ee.downAad(
                        input.text("requestMethod"),
                        input.text("requestPath"),
                        input.text("requestTs").toLong(),
                        E2ee.b64url(hex(input.text("bodyNonce"))),
                    ),
                ),
            ),
        )
    }

    @Test
    fun `canonical string and signature match the contract vectors`() {
        val input = vectors.getValue("inputs").jsonObject
        val expect = vectors.getValue("expect").jsonObject
        val keys = E2ee.deriveSessionKeys(hex(input.text("deviceKey")))
        val nonce = E2ee.b64url(hex(input.text("bodyNonce")))
        val wire = """{"v":2,"c":"${java.util.Base64.getEncoder().encodeToString(hex(expect.text("upSealed")))}"}"""

        val canonical = E2ee.canonicalString(
            input.text("requestMethod"),
            input.text("requestPath"),
            input.text("requestQuery"),
            input.text("requestTs").toLong(),
            nonce,
            wire.toByteArray(Charsets.UTF_8),
        )
        assertEquals(expect.text("canonical"), canonical)
        assertEquals(expect.text("signature"), E2ee.sign(keys.sig, canonical))
    }
}
