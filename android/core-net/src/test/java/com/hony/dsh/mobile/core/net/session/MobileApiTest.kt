package com.hony.dsh.mobile.core.net.session

import com.hony.dsh.mobile.core.model.interaction.QuestionAnswer
import com.hony.dsh.mobile.core.net.DshClient
import com.hony.dsh.mobile.core.net.e2ee.E2ee
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.add
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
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

class MobileApiTest {

    private val instanceId = "a1b2c3d4"
    private val deviceKey = ByteArray(32) { 0x22 }
    private val keys = E2ee.deriveSessionKeys(deviceKey)
    private val server = MockWebServer()
    private val json = Json { ignoreUnknownKeys = true }

    @Before
    fun setUp() {
        server.start()
    }

    @After
    fun tearDown() {
        server.shutdown()
    }

    private fun api(): MobileApi = MobileApi(
        DshClient(
            baseUrl = server.url("/").toString(),
            keyId = "0011223344556677",
            deviceKey = deviceKey,
            credential = "a1b2c3d4.999.abc",
            instanceId = instanceId,
            deviceId = "dev-1",
        ),
    )

    @Test
    fun `会话列表外层元数据留明文、正文走 env`() {
        server.dispatcher = SealedDispatcher {
            buildJsonObject {
                put("revision", "r1")
                put("generatedAt", 123L)
                put(
                    "items",
                    buildJsonArray {
                        add(
                            buildJsonObject {
                                put("sessionId", "s1")
                                put("title", "客厅里的会话")
                                put("running", true)
                                put("updatedAt", 500L)
                                put(
                                    "lastMessage",
                                    buildJsonObject {
                                        put("role", "assistant")
                                        put("text", "你好，世界")
                                        put("at", 400L)
                                    },
                                )
                            },
                        )
                    },
                )
            }
        }

        val items = runBlocking { api().sessions() }
        assertEquals(1, items.size)
        assertEquals("s1", items[0].sessionId)
        assertEquals("客厅里的会话", items[0].title)
        assertTrue(items[0].running)
        assertEquals("你好，世界", items[0].lastMessage?.text)
    }

    @Test
    fun `消息分页读回历史与水位`() {
        server.dispatcher = SealedDispatcher {
            buildJsonObject {
                put("ok", true)
                put("hasMore", true)
                put("lastSeq", 9L)
                put("oldestSeq", 3L)
                put(
                    "items",
                    buildJsonArray {
                        add(
                            buildJsonObject {
                                put("id", "m1")
                                put("role", "user")
                                put("text", "你好")
                                put("seq", 3L)
                                put("time", 100L)
                                put("clientMessageId", "cm-1")
                            },
                        )
                    },
                )
            }
        }

        val page = runBlocking { api().messages("s1", limit = 50) }
        assertEquals(1, page.items.size)
        assertEquals("cm-1", page.items[0].clientMessageId)
        assertTrue(page.hasMore)
        assertEquals(9L, page.lastSeq)

        val request = server.takeRequest()
        assertTrue(request.path!!.startsWith("/api/mobile/v1/session/messages?sessionId=s1"))
        assertTrue(request.path!!.contains("limit=50"))
    }

    @Test
    fun `发送带幂等键且请求体按上行密钥封装`() {
        var decrypted = ""
        server.dispatcher = SealedDispatcher { request ->
            val body = request.body.readUtf8()
            val c = json.parseToJsonElement(body).jsonObject.getValue("c").jsonPrimitive.content
            decrypted = String(
                E2ee.open(
                    keys.up,
                    E2ee.decodeB64(c),
                    E2ee.upAad("POST", "/api/mobile/v1/session/send"),
                ),
                Charsets.UTF_8,
            )
            buildJsonObject {
                put("ok", true)
                put("accepted", true)
            }
        }

        val result = runBlocking { api().send("s1", "帮我看看这个 bug", "cm-42") }
        assertEquals(null, result)
        assertTrue(decrypted.contains("\"clientMessageId\":\"cm-42\""))
        assertTrue(decrypted.contains("帮我看看这个 bug"))
        assertTrue(decrypted.contains("\"sessionId\":\"s1\""))
        val request = server.takeRequest()
        assertEquals(instanceId, request.getHeader("X-Dsh-Instance"))
        assertEquals("2", request.getHeader("X-Dsh-Proto"))
    }

    @Test
    fun `401 明文错误按宿主错误码抛出`() {
        server.enqueue(
            MockResponse().setResponseCode(401).setBody(
                """{"ok":false,"error":{"code":"device-revoked","message":"这台设备已被解除绑定"}}""",
            ),
        )
        val error = assertThrows(MobileApiException::class.java) {
            runBlocking { api().sessions() }
        }
        assertEquals("device-revoked", error.code)
        assertEquals(401, error.status)
    }

    @Test
    fun `审批作答与提问作答按协议字段封装`() {
        var approvalBody = ""
        server.dispatcher = SealedDispatcher { request ->
            val c = json.parseToJsonElement(request.body.readUtf8()).jsonObject.getValue("c").jsonPrimitive.content
            approvalBody = String(
                E2ee.open(keys.up, E2ee.decodeB64(c), E2ee.upAad("POST", "/api/mobile/v1/approval/respond")),
                Charsets.UTF_8,
            )
            buildJsonObject {
                put("ok", true)
                put("accepted", true)
            }
        }

        val result = runBlocking {
            api().respondApproval("m-1", "s1", "a1", "rejected", "不要删 build")
        }
        assertTrue(result is RespondResult.Accepted)
        assertTrue(approvalBody.contains("\"outcome\":\"rejected\""))
        assertTrue(approvalBody.contains("\"approvalId\":\"a1\""))
        assertTrue(approvalBody.contains("不要删 build"))

        var questionBody = ""
        server.dispatcher = SealedDispatcher { request ->
            val c = json.parseToJsonElement(request.body.readUtf8()).jsonObject.getValue("c").jsonPrimitive.content
            questionBody = String(
                E2ee.open(keys.up, E2ee.decodeB64(c), E2ee.upAad("POST", "/api/mobile/v1/question/respond")),
                Charsets.UTF_8,
            )
            buildJsonObject {
                put("ok", true)
                put("accepted", true)
            }
        }

        val answered = runBlocking {
            api().respondQuestion(
                "m-2",
                "s1",
                listOf(QuestionAnswer("q1", listOf("甲"), "自定义补充")),
            )
        }
        assertTrue(answered is RespondResult.Accepted)
        assertTrue(questionBody.contains("\"selected\":[\"甲\"]"))
        assertTrue(questionBody.contains("\"custom\":\"自定义补充\""))
        assertTrue(questionBody.contains("\"id\":\"q1\""))
    }

    @Test
    fun `409 not-pending 折算成已失效`() {
        server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse {
                val ts = request.getHeader("X-Dsh-Ts")!!.toLong()
                val nonce = request.getHeader("X-Dsh-Nonce")!!
                val path = request.path!!.substringBefore('?')
                val sealed = E2ee.seal(
                    keys.down,
                    E2ee.randomNonce(),
                    """{"ok":false,"error":{"code":"not-pending","message":"这条审批已经不在等待结论"}}"""
                        .toByteArray(Charsets.UTF_8),
                    E2ee.downAad("POST", path, ts, nonce),
                )
                val wire = buildJsonObject {
                    put("v", 2)
                    put("n", E2ee.encodeB64Url(sealed.copyOfRange(0, E2ee.NONCE_BYTES)))
                    put("c", E2ee.encodeB64(sealed.copyOfRange(E2ee.NONCE_BYTES, sealed.size)))
                }
                return MockResponse().setResponseCode(409).setBody(wire.toString())
            }
        }

        val result = runBlocking { api().respondApproval("m-1", "s1", "a1", "allowed-once") }
        assertTrue(result is RespondResult.Expired)
    }

    private inner class SealedDispatcher(
        private val payloadFor: (RecordedRequest) -> JsonElement,
    ) : Dispatcher() {
        override fun dispatch(request: RecordedRequest): MockResponse {
            val ts = request.getHeader("X-Dsh-Ts")!!.toLong()
            val nonce = request.getHeader("X-Dsh-Nonce")!!
            val method = request.method!!
            val path = request.path!!.substringBefore('?')
            val payload = payloadFor(request)
            val aad = E2ee.downAad(method, path, ts, nonce)
            val body = if (payload is JsonObject && payload["revision"] != null) {
                val keep = buildJsonObject {
                    put("ok", true)
                    put("revision", payload["revision"]!!.jsonPrimitive.content)
                    put("generatedAt", payload["generatedAt"]?.jsonPrimitive?.contentOrNull ?: "0")
                    put("env", wrapperOf(E2ee.seal(keys.down, E2ee.randomNonce(), stripMeta(payload).toByteArray(), aad)))
                }
                keep
            } else {
                wrapperOf(E2ee.seal(keys.down, E2ee.randomNonce(), payload.toString().toByteArray(), aad))
            }
            return MockResponse()
                .setHeader("content-type", "application/json")
                .setBody(body.toString())
        }

        private fun stripMeta(payload: JsonObject): String = buildJsonObject {
            payload.forEach { (key, value) ->
                if (key != "ok" && key != "revision" && key != "generatedAt") put(key, value)
            }
        }.toString()

        private fun wrapperOf(sealed: ByteArray): JsonObject = buildJsonObject {
            put("v", 2)
            put("n", E2ee.encodeB64Url(sealed.copyOfRange(0, E2ee.NONCE_BYTES)))
            put("c", E2ee.encodeB64(sealed.copyOfRange(E2ee.NONCE_BYTES, sealed.size)))
        }
    }
}
