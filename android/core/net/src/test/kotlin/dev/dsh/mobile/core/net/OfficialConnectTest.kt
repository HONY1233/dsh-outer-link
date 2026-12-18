package dev.dsh.mobile.core.net

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.net.InetAddress
import java.net.ServerSocket
import java.util.Collections
import kotlin.concurrent.thread

class OfficialConnectTest {
    private fun withServer(
        response: String,
        block: (port: Int, requests: List<String>) -> Unit,
    ) {
        val server = ServerSocket(0, 1, InetAddress.getByName("127.0.0.1"))
        val requests = Collections.synchronizedList(mutableListOf<String>())
        val worker = thread(isDaemon = true) {
            try {
                server.accept().use { socket ->
                    socket.soTimeout = 3000
                    val reader = socket.getInputStream().bufferedReader(Charsets.ISO_8859_1)
                    val lines = mutableListOf<String>()
                    while (true) {
                        val line = reader.readLine() ?: break
                        if (line.isEmpty()) break
                        lines += line
                    }
                    requests += lines.joinToString("\r\n")
                    socket.getOutputStream().write(response.toByteArray(Charsets.ISO_8859_1))
                    socket.getOutputStream().flush()
                }
            } catch (_: Exception) {
            } finally {
                runCatching { server.close() }
            }
        }
        try {
            block(server.localPort, requests)
        } finally {
            runCatching { server.close() }
            worker.join(2000)
        }
    }

    private fun response(
        status: String = "302 Found",
        location: String = "./api/remote.mux",
        cookies: List<String> = listOf("dsh_session_abc=abc.def; Path=/; Max-Age=2592000; HttpOnly; SameSite=Strict"),
        body: String = "",
    ): String = buildString {
        append("HTTP/1.1 $status\r\n")
        if (location.isNotEmpty()) append("Location: $location\r\n")
        for (cookie in cookies) append("Set-Cookie: $cookie\r\n")
        append("Cache-Control: no-store\r\n")
        append("Content-Length: ${body.toByteArray().size}\r\n")
        append("Connection: close\r\n\r\n")
        append(body)
    }

    @Test
    fun `connect exchanges token and validates the API cookie attributes`() {
        withServer(response()) { port, requests ->
            val session = OfficialConnect.connect("http://127.0.0.1:$port", "launch-token", "answer", 2000)
            assertEquals("dsh_session_abc=abc.def", session.cookie)
            assertEquals("dsh_session_abc", session.cookieName)
            assertEquals("answer", session.interactions)
            assertEquals("./api/remote.mux", session.muxLocation)
            assertEquals("http://127.0.0.1:$port/api/", OfficialConnect.apiUrl("http://127.0.0.1:$port/"))
            assertEquals("ws://127.0.0.1:$port/api/remote.mux", OfficialConnect.muxUrl("http://127.0.0.1:$port/"))
            val request = requests.single()
            assertTrue(request.startsWith("GET /connect?"))
            assertTrue(request.contains("token=launch-token"))
            assertTrue(request.contains("interactions=answer"))
        }
    }

    @Test
    fun `basePath scopes the connect path and cookie Path`() {
        withServer(response(cookies = listOf("dsh_session_abc=abc.def; Path=/mobile; Max-Age=2592000; HttpOnly; SameSite=Strict"))) { port, requests ->
            val session = OfficialConnect.connect("http://127.0.0.1:$port/mobile/", "launch-token", "none", 2000)
            assertEquals("dsh_session_abc=abc.def", session.cookie)
            assertEquals("http://127.0.0.1:$port/mobile/api/", OfficialConnect.apiUrl("http://127.0.0.1:$port/mobile"))
            assertEquals("ws://127.0.0.1:$port/mobile/api/remote.mux", OfficialConnect.muxUrl("http://127.0.0.1:$port/mobile"))
            assertTrue(requests.single().startsWith("GET /mobile/connect?"))
        }
    }

    @Test
    fun `connect maps 400 and 401 failures without echoing the token`() {
        withServer(response(status = "400 Bad Request", location = "", cookies = emptyList(), body = """{"ok":false,"error":{"code":"bad-request"}}""")) { port, _ ->
            val error = runCatching { OfficialConnect.connect("http://127.0.0.1:$port", "secret-token") }.exceptionOrNull()
            assertTrue(error is OfficialConnectException)
            assertEquals("bad-request", (error as OfficialConnectException).code)
            assertFalse(error.message.contains("secret-token"))
        }
        withServer(response(status = "401 Unauthorized", location = "", cookies = emptyList(), body = """{"ok":false,"error":{"code":"UNAUTHORIZED"}}""")) { port, _ ->
            val error = runCatching { OfficialConnect.connect("http://127.0.0.1:$port", "secret-token") }.exceptionOrNull()
            assertTrue(error is OfficialConnectException)
            assertEquals("UNAUTHORIZED", (error as OfficialConnectException).code)
        }
    }

    @Test
    fun `connect rejects invalid inputs before making a request`() {
        withServer(response()) { port, requests ->
            assertEquals("invalid-argument", (runCatching { OfficialConnect.connect("http://127.0.0.1:$port", "") }.exceptionOrNull() as OfficialConnectException).code)
            assertEquals("invalid-argument", (runCatching { OfficialConnect.connect("http://127.0.0.1:$port", "t", "maybe") }.exceptionOrNull() as OfficialConnectException).code)
            assertEquals("invalid-argument", (runCatching { OfficialConnect.connect("http://user:pw@127.0.0.1:$port", "t") }.exceptionOrNull() as OfficialConnectException).code)
            assertTrue(requests.isEmpty())
        }
    }

    @Test
    fun `connect rejects malformed or downgraded cookie responses`() {
        val badCookies = listOf(
            "dsh_session_abc=abc.def; Path=/; Max-Age=2592000; SameSite=Strict",
            "dsh_session_abc=abc.def; Path=/; Max-Age=2592000; HttpOnly",
            "dsh_session_abc=abc.def; Path=/other; Max-Age=2592000; HttpOnly; SameSite=Strict",
            "dsh_session_abc=abc.def; Path=/; Max-Age=2592000; HttpOnly; SameSite=Strict; Secure",
            "dsh_session_abc=abc.def; Path=/; Max-Age=2592000; HttpOnly; SameSite=Strict; Domain=example.test",
            "dsh_session_abc=abc.def; Path=/; HttpOnly; SameSite=Strict",
            "other=abc.def; Path=/; Max-Age=2592000; HttpOnly; SameSite=Strict",
        )
        for (cookie in badCookies) {
            withServer(response(cookies = listOf(cookie))) { port, _ ->
                val error = runCatching { OfficialConnect.connect("http://127.0.0.1:$port", "token") }.exceptionOrNull()
                assertTrue("expected failure for $cookie", error is OfficialConnectException)
                assertEquals("invalid-cookie", (error as OfficialConnectException).code)
            }
        }
        withServer(response(cookies = listOf(
            "dsh_session_abc=abc.def; Path=/; Max-Age=2592000; HttpOnly; SameSite=Strict",
            "dsh_session_def=def.ghi; Path=/; Max-Age=2592000; HttpOnly; SameSite=Strict",
        ))) { port, _ ->
            val error = runCatching { OfficialConnect.connect("http://127.0.0.1:$port", "token") }.exceptionOrNull()
            assertEquals("invalid-cookie", (error as OfficialConnectException).code)
        }
        withServer(response(location = "./")) { port, _ ->
            val error = runCatching { OfficialConnect.connect("http://127.0.0.1:$port", "token") }.exceptionOrNull()
            assertEquals("connect-failed", (error as OfficialConnectException).code)
        }
        withServer(response(status = "200 OK")) { port, _ ->
            val error = runCatching { OfficialConnect.connect("http://127.0.0.1:$port", "token") }.exceptionOrNull()
            assertEquals("connect-failed", (error as OfficialConnectException).code)
        }
    }
}
