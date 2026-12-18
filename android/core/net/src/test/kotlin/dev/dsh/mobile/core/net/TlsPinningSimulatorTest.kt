package dev.dsh.mobile.core.net

import okhttp3.OkHttpClient
import okhttp3.Request
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.IOException
import java.net.InetAddress
import java.security.KeyFactory
import java.security.KeyStore
import java.security.PrivateKey
import java.security.SecureRandom
import java.security.cert.CertificateFactory
import java.security.cert.X509Certificate
import java.security.spec.PKCS8EncodedKeySpec
import java.util.Base64
import java.util.Collections
import javax.net.ssl.KeyManagerFactory
import javax.net.ssl.SSLContext
import javax.net.ssl.SSLServerSocket
import javax.net.ssl.SSLServerSocketFactory
import javax.net.ssl.SSLSocket
import javax.net.ssl.TrustManagerFactory
import javax.net.ssl.X509TrustManager
import kotlin.concurrent.thread

/**
 * Simulator-level TLS fixtures for M2-04: a private test CA issues a valid leaf
 * and an expired leaf. These exercise real TLS handshakes through OkHttp and
 * TlsPinning without depending on a physical device or public network.
 */
class TlsPinningSimulatorTest {
    private fun pem(name: String): String =
        requireNotNull(javaClass.classLoader?.getResourceAsStream("tls/$name")) { "missing tls fixture $name" }
            .use { it.readBytes().toString(Charsets.UTF_8) }

    private fun certificate(name: String): X509Certificate =
        CertificateFactory.getInstance("X.509").generateCertificate(pem(name).byteInputStream()) as X509Certificate

    private fun privateKey(name: String): PrivateKey {
        val encoded = pem(name).lines()
            .filterNot { it.startsWith("-----") }
            .joinToString("")
        return KeyFactory.getInstance("RSA").generatePrivate(PKCS8EncodedKeySpec(Base64.getDecoder().decode(encoded)))
    }

    private fun trustManager(ca: X509Certificate): X509TrustManager {
        val store = KeyStore.getInstance(KeyStore.getDefaultType()).apply {
            load(null, null)
            setCertificateEntry("test-ca", ca)
        }
        val factory = TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm())
        factory.init(store)
        return factory.trustManagers.filterIsInstance<X509TrustManager>().single()
    }

    private fun serverContext(certName: String, keyName: String, ca: X509Certificate): SSLContext {
        val leaf = certificate(certName)
        val store = KeyStore.getInstance(KeyStore.getDefaultType()).apply {
            load(null, null)
            setKeyEntry("server", privateKey(keyName), "test".toCharArray(), arrayOf(leaf, ca))
        }
        val keyManagers = KeyManagerFactory.getInstance(KeyManagerFactory.getDefaultAlgorithm()).apply {
            init(store, "test".toCharArray())
        }
        return SSLContext.getInstance("TLS").apply {
            init(keyManagers.keyManagers, null, SecureRandom())
        }
    }

    private fun client(trustManager: X509TrustManager?): OkHttpClient {
        if (trustManager == null) return OkHttpClient.Builder().build()
        val context = SSLContext.getInstance("TLS").apply {
            init(null, arrayOf(trustManager), null)
        }
        return OkHttpClient.Builder()
            .sslSocketFactory(context.socketFactory, trustManager)
            .build()
    }

    private fun serveOne(
        context: SSLContext,
        connections: Int = 1,
        block: (port: Int, requests: MutableList<String>) -> Unit,
    ) {
        val server = context.serverSocketFactory.createServerSocket(
            0, 1, InetAddress.getByName("127.0.0.1"),
        ) as SSLServerSocket
        val requests = Collections.synchronizedList(mutableListOf<String>())
        val worker = thread(isDaemon = true) {
            try {
                repeat(connections) {
                    server.accept().use { raw ->
                        val socket = raw as SSLSocket
                        socket.soTimeout = 3000
                        socket.startHandshake()
                        val reader = socket.inputStream.bufferedReader(Charsets.ISO_8859_1)
                        val lines = mutableListOf<String>()
                        while (true) {
                            val line = reader.readLine() ?: break
                            if (line.isEmpty()) break
                            lines += line
                        }
                        requests += lines.joinToString("\r\n")
                        val response = "HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\n{}"
                        socket.outputStream.write(response.toByteArray(Charsets.ISO_8859_1))
                        socket.outputStream.flush()
                    }
                }
            } catch (_: Exception) {
            } finally {
                runCatching { server.close() }
            }
        }
        try {
            block((server.localPort), requests)
        } finally {
            runCatching { server.close() }
            worker.join(2000)
        }
    }

    private fun get(client: OkHttpClient, port: Int): Int =
        client.newCall(Request.Builder().url("https://127.0.0.1:$port/health").build()).execute().use { it.code }

    @Test
    fun `valid private CA leaf succeeds with matching pin and capture records it`() {
        val ca = certificate("ca.crt")
        val leaf = certificate("leaf.crt")
        val expectedPin = TlsPinning.pinFor(leaf)
        val context = serverContext("leaf.crt", "leaf.key", ca)
        val tm = trustManager(ca)
        serveOne(context, connections = 2) { port, requests ->
            val base = client(tm)
            assertEquals(200, get(TlsPinning.pinnedClient(base, expectedPin, tm), port))
            val (capturing, manager) = TlsPinning.capturingClient(client(tm), tm)
            assertEquals(200, get(capturing, port))
            assertEquals(expectedPin, manager.pin)
            assertTrue(requests.isNotEmpty())
        }
    }

    @Test
    fun `pin mismatch fails closed over a real TLS handshake`() {
        val ca = certificate("ca.crt")
        val expired = certificate("expired.crt")
        val wrongPin = TlsPinning.pinFor(expired)
        val context = serverContext("leaf.crt", "leaf.key", ca)
        val tm = trustManager(ca)
        serveOne(context) { port, _ ->
            val error = runCatching { get(TlsPinning.pinnedClient(client(tm), wrongPin, tm), port) }.exceptionOrNull()
            assertTrue(error is IOException)
            assertTrue(TlsPinning.isPinFailure(error))
        }
    }

    @Test
    fun `expired leaf fails certificate validation even with matching pin`() {
        val ca = certificate("ca.crt")
        val expired = certificate("expired.crt")
        val context = serverContext("expired.crt", "expired.key", ca)
        val tm = trustManager(ca)
        serveOne(context) { port, _ ->
            val error = runCatching {
                get(TlsPinning.pinnedClient(client(tm), TlsPinning.pinFor(expired), tm), port)
            }.exceptionOrNull()
            assertTrue(error is IOException)
            assertFalse(TlsPinning.isPinFailure(error))
        }
    }

    @Test
    fun `private CA is rejected by system trust before pinning can accept it`() {
        val ca = certificate("ca.crt")
        val leaf = certificate("leaf.crt")
        val context = serverContext("leaf.crt", "leaf.key", ca)
        serveOne(context) { port, requests ->
            val error = runCatching {
                get(TlsPinning.pinnedClient(client(null), TlsPinning.pinFor(leaf)), port)
            }.exceptionOrNull()
            assertTrue(error is IOException)
            assertFalse(TlsPinning.isPinFailure(error))
            assertTrue(requests.isEmpty())
        }
    }
}
