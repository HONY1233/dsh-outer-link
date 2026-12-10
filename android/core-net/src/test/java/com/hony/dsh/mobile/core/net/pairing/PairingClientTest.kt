package com.hony.dsh.mobile.core.net.pairing

import com.hony.dsh.mobile.core.model.pairing.PairingPayload
import com.hony.dsh.mobile.core.model.pairing.PairingRoute
import com.hony.dsh.mobile.core.net.e2ee.E2ee
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test

class PairingClientTest {

    private val instanceId = "a1b2c3d4"
    private val ticket = E2ee.encodeB64Url(ByteArray(32) { 0x11 })
    private val pairKey = PairingCrypto.pairKey(ticket, instanceId)
    private val json = Json { ignoreUnknownKeys = true }
    private val server = MockWebServer().apply { start() }
    private val client = PairingClient()

    @After
    fun tearDown() {
        server.shutdown()
    }

    @Test
    fun `扫码配对成功并解出凭据`() {
        server.enqueue(MockResponse().setResponseCode(200).setBody(pairResponseBody()))

        val identity = DeviceIdentity.generate()
        val payload = PairingPayload(
            instanceId = instanceId,
            ticket = ticket,
            lanUrls = listOf(server.url("/").toString()),
        )
        val result = runBlocking { client.pair(payload, identity, mapOf("name" to "Pixel", "platform" to "android")) }

        val success = result as PairOutcome.Success
        assertEquals(server.url("/").toString().trimEnd('/'), success.baseUrl)
        assertEquals("a1b2c3d4.999.abc", success.response.deviceCredential)
        assertEquals("windows", success.response.hostPlatform)

        val recorded = server.takeRequest()
        assertEquals("/__lan_pair", recorded.path)
        assertEquals(instanceId, recorded.getHeader("X-Dsh-Instance"))

        val sealed = json.parseToJsonElement(recorded.body.readUtf8()).jsonObject
            .getValue("sealed").jsonPrimitive.content
        val plain = PairingCrypto.openResponse(pairKey, instanceId, sealed)
        assertTrue(plain.contains(identity.deviceKeyB64Url))
        assertTrue(plain.contains(identity.keyId))
        assertTrue(plain.contains("\"name\":\"Pixel\""))
    }

    @Test
    fun `宿主拒绝时直接返回不再试下一条`() {
        server.enqueue(
            MockResponse().setResponseCode(401).setBody("""{"ok":false,"error":"配对码错误"}"""),
        )
        val payload = PairingPayload(
            instanceId = instanceId,
            ticket = ticket,
            lanUrls = listOf(server.url("/").toString()),
        )
        val result = runBlocking { client.pair(payload, DeviceIdentity.generate(), emptyMap()) }

        val rejected = result as PairOutcome.Rejected
        assertEquals(401, rejected.status)
        assertEquals("配对码错误", rejected.message)
        assertEquals(1, server.requestCount)
    }

    @Test
    fun `回包不是加密信封时按协议错误处理`() {
        server.enqueue(
            MockResponse().setResponseCode(200).setBody("""{"ok":true,"instanceId":"a1b2c3d4","token":"t"}"""),
        )
        val payload = PairingPayload(
            instanceId = instanceId,
            ticket = ticket,
            lanUrls = listOf(server.url("/").toString()),
        )
        val result = runBlocking { client.pair(payload, DeviceIdentity.generate(), emptyMap()) }

        assertTrue(result is PairOutcome.ProtocolError)
    }

    @Test
    fun `中转拨不通时自动落到局域网`() {
        server.enqueue(MockResponse().setResponseCode(200).setBody(pairResponseBody()))
        val payload = PairingPayload(
            instanceId = instanceId,
            ticket = ticket,
            relayUrl = "http://127.0.0.1:1",
            lanUrls = listOf(server.url("/").toString()),
        )
        val result = runBlocking { client.pair(payload, DeviceIdentity.generate(), emptyMap()) }

        val success = result as PairOutcome.Success
        assertEquals(server.url("/").toString().trimEnd('/'), success.baseUrl)
        assertEquals(1, server.requestCount)
    }

    @Test
    fun `零接触登记返回实例号与有效期`() {
        server.enqueue(
            MockResponse().setResponseCode(200).setBody(
                """{"ok":true,"proto":2,"name":"客厅电脑","instanceId":"a1b2c3d4","claimId":"c-1","expiresIn":180,"hostPlatform":"windows","serverTime":1761292800000}""",
            ),
        )
        val result = runBlocking {
            client.claim(server.url("/").toString(), ticket, mapOf("name" to "Pixel", "platform" to "android"))
        }

        val success = result as ClaimOutcome.Success
        assertEquals("c-1", success.info.claimId)
        assertEquals("客厅电脑", success.info.name)
        assertEquals(180, success.info.expiresIn)

        val recorded = server.takeRequest()
        assertEquals("/__lan_pair_claim", recorded.path)
        val body = recorded.body.readUtf8()
        assertTrue(body.contains("\"proto\":2"))
        assertTrue(body.contains(ticket))
    }

    @Test
    fun `健康接口取到实例号`() {
        server.enqueue(
            MockResponse().setResponseCode(200).setBody(
                """{"ok":true,"service":"dsh-mobile-plugin","instanceId":"a1b2c3d4","apiVersion":1}""",
            ),
        )
        val info = runBlocking { client.health(server.url("/").toString()) }
        assertNotNull(info)
        assertEquals(instanceId, info!!.instanceId)
    }

    @Test
    fun `候选顺序与入口路径符合协议`() {
        val payload = PairingPayload(
            instanceId = instanceId,
            ticket = ticket,
            relayUrl = "https://relay.example.com",
            lanUrls = listOf("http://192.168.1.5:18787"),
            directUrl = "https://home.example.com",
            ipv6Candidates = listOf("http://[240e::1]:18787"),
            routes = listOf(
                PairingRoute(url = "https://zero.example.com", transport = "http"),
                PairingRoute(url = "zero.example.com:7000", transport = "tcp"),
            ),
        )
        val targets = client.targetsOf(payload)

        assertEquals(
            listOf(
                "https://relay.example.com|/api/mobile/v1/pair",
                "http://192.168.1.5:18787|/__lan_pair",
                "https://home.example.com|/__lan_pair",
                "http://[240e::1]:18787|/__lan_pair",
                "https://zero.example.com|/__lan_pair",
            ),
            targets.map { "${it.baseUrl}|${it.path}" },
        )
    }

    private fun pairResponseBody(): String {
        val plain = """{"ok":true,"proto":2,"instanceId":"a1b2c3d4","token":"a1b2c3d4.999.abc","deviceId":"dev-1","deviceCredential":"a1b2c3d4.999.abc","credentialExpiresAt":1890000000000,"serverTime":1761292800000,"hostPlatform":"windows","lanUrls":["http://192.168.1.5:18787"]}"""
        val sealed = E2ee.encodeB64(
            E2ee.seal(pairKey, E2ee.randomNonce(), plain.toByteArray(Charsets.UTF_8), E2ee.pairAad(instanceId)),
        )
        return """{"ok":true,"proto":2,"sealed":"$sealed"}"""
    }
}
