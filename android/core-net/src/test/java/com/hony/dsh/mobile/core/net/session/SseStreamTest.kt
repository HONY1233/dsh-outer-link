package com.hony.dsh.mobile.core.net.session

import com.hony.dsh.mobile.core.net.e2ee.E2ee
import kotlinx.coroutines.runBlocking
import okhttp3.mockwebserver.Dispatcher
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.RecordedRequest
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

class SseStreamTest {

    private val deviceKey = ByteArray(32) { 0x22 }
    private val keys = E2ee.deriveSessionKeys(deviceKey)
    private val server = MockWebServer()

    @Before
    fun setUp() {
        server.start()
    }

    @After
    fun tearDown() {
        server.shutdown()
    }

    @Test
    fun `逐帧解密并保留 SSE id`() {
        val frames = listOf(
            """{"type":"session/heartbeat","sessionId":"s1"}""",
            """{"type":"user/message","seq":3,"time":1,"data":{"id":"m1","role":"user","content":[{"type":"text","text":"你好"}]}}""",
        )
        server.dispatcher = sealedSse(frames)

        val collected = mutableListOf<SseFrame>()
        runBlocking {
            SseStream(
                baseUrl = server.url("/").toString(),
                keyId = "0011223344556677",
                deviceKey = deviceKey,
                credential = "a1b2c3d4.999.abc",
                instanceId = "a1b2c3d4",
            ).open(
                path = "/api/mobile/v1/session/stream",
                query = "?sessionId=s1&lastSeq=2",
                onFrame = { collected += it },
            )
        }

        assertEquals(2, collected.size)
        assertEquals("s1:1", collected[0].id)
        assertTrue(collected[0].payload.contains("session/heartbeat"))
        assertTrue(collected[1].payload.contains("\"seq\":3"))

        val request = server.takeRequest()
        assertEquals("/api/mobile/v1/session/stream?sessionId=s1&lastSeq=2", request.path)
        assertEquals("2", request.getHeader("X-Dsh-Proto"))
    }

    @Test
    fun `流没有加密时拒绝`() {
        server.enqueue(
            MockResponse()
                .setHeader("content-type", "text/event-stream")
                .setBody("data: {\"type\":\"session/heartbeat\"}\n\n"),
        )
        assertThrows(SseProtocolException::class.java) {
            runBlocking {
                SseStream(server.url("/").toString(), "0011223344556677", deviceKey, "cred").open(
                    path = "/api/mobile/v1/session/stream",
                    query = "?sessionId=s1",
                ) {}
            }
        }
    }

    @Test
    fun `非 200 按 HTTP 状态抛出`() {
        server.enqueue(MockResponse().setResponseCode(401).setBody("""{"ok":false}"""))
        val error = assertThrows(SseHttpException::class.java) {
            runBlocking {
                SseStream(server.url("/").toString(), "0011223344556677", deviceKey, "cred").open(
                    path = "/api/mobile/v1/session/stream",
                    query = "?sessionId=s1",
                ) {}
            }
        }
        assertEquals(401, error.status)
    }

    private fun sealedSse(payloads: List<String>): Dispatcher = object : Dispatcher() {
        override fun dispatch(request: RecordedRequest): MockResponse {
            val ts = request.getHeader("X-Dsh-Ts")!!.toLong()
            val nonce = request.getHeader("X-Dsh-Nonce")!!
            val path = request.path!!.substringBefore('?')
            val body = buildString {
                append(": connected\n\n")
                payloads.forEachIndexed { index, payload ->
                    val sealed = E2ee.seal(
                        keys.down,
                        E2ee.randomNonce(),
                        payload.toByteArray(Charsets.UTF_8),
                        E2ee.sseAad(path, ts, nonce, index + 1),
                    )
                    append("retry: 3000\n")
                    append("id: s1:${index + 1}\n")
                    append("data: {\"v\":2,\"n\":\"")
                    append(E2ee.encodeB64Url(sealed.copyOfRange(0, E2ee.NONCE_BYTES)))
                    append("\",\"c\":\"")
                    append(E2ee.encodeB64(sealed.copyOfRange(E2ee.NONCE_BYTES, sealed.size)))
                    append("\"}\n\n")
                    append(": ")
                    append(" ".repeat(32))
                    append("\n\n")
                }
            }
            return MockResponse()
                .setHeader("content-type", "text/event-stream")
                .setHeader("x-dsh-proto", "2")
                .setBody(body)
        }
    }
}
