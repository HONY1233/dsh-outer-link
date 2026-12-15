package dev.dsh.mobile.core.net

import java.io.BufferedReader
import java.io.InputStreamReader
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.Proxy
import java.net.ServerSocket
import java.util.concurrent.atomic.AtomicReference
import kotlin.concurrent.thread
import kotlinx.coroutines.runBlocking
import okhttp3.OkHttpClient
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The P2P tunnel only carries HTTP requests. Without an HTTP origin override,
 * OkHttp turns an `https://` active line into CONNECT, which the tunnel rejects
 * and every request then fails even though the DataChannel is connected.
 */
class TunnelOriginTest {
    @Test
    fun `https line through the tunnel is sent as absolute-form http`() = runBlocking {
        val requestLine = AtomicReference<String>()
        val server = ServerSocket(0, 1, InetAddress.getByName("127.0.0.1"))
        val worker = thread {
            server.accept().use { socket ->
                val reader = BufferedReader(InputStreamReader(socket.getInputStream()))
                requestLine.set(reader.readLine())
                while (reader.readLine()?.isNotEmpty() == true) {
                    // Drain the request headers.
                }
                val body = """{"ok":true,"service":"dsh-mobile","version":"0.2.0","time":1}"""
                val response = buildString {
                    append("HTTP/1.1 200 OK\r\n")
                    append("Content-Type: application/json\r\n")
                    append("Content-Length: ${body.toByteArray().size}\r\n")
                    append("Connection: close\r\n\r\n")
                    append(body)
                }
                socket.getOutputStream().write(response.toByteArray())
                socket.getOutputStream().flush()
            }
        }
        try {
            val proxy = Proxy(Proxy.Type.HTTP, InetSocketAddress("127.0.0.1", server.localPort))
            val api = DshApi(
                OkHttpClient.Builder().proxy(proxy).build(),
                originOverride = "http://dsh-tunnel.local",
            )
            api.health("https://mobile.flab.bid")
            worker.join(5_000)
            val line = requestLine.get()
            assertTrue("unexpected request line: $line", line.startsWith("GET http://dsh-tunnel.local/api/mobile/v2/health"))
            assertFalse("tunnel must not receive CONNECT: $line", line.startsWith("CONNECT"))
        } finally {
            server.close()
            worker.join(5_000)
        }
    }
}
