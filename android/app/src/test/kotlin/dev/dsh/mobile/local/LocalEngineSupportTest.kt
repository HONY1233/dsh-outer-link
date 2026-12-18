package dev.dsh.mobile.local

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.ByteArrayOutputStream
import java.io.File
import java.net.InetAddress
import java.net.ServerSocket
import java.util.Collections
import kotlin.concurrent.thread
import java.nio.file.Files
import java.security.KeyPairGenerator
import java.security.Signature
import java.util.Base64
import java.util.zip.ZipEntry
import java.util.zip.ZipOutputStream

class LocalEngineSupportTest {
    private val fixtureTreeHash = "72152640bc110f0766b6839ea6ba3f9caa5ac7b9cabcf4ae32638b66b8988453"
    private val peerRange = "^0.2.0-0 || ^0.3.0-alpha.1"

    private fun closure(hash: String, bundleName: String = "local-engine/rootfs.bundle") = LocalEngineClosure(
        releaseId = "local-test-1",
        runtimeClosureHash = hash,
        engineAar = "local-engine/engine.aar",
        rootfsBundle = bundleName,
        companions = listOf("local-engine/companion.json"),
        abis = listOf("arm64-v8a", "x86_64"),
        peerRange = peerRange,
        cookieMaxAgeDays = 30,
    )

    private fun signedCompanion(closure: LocalEngineClosure, bundleSha: String): String {
        val keyPair = KeyPairGenerator.getInstance("RSA").apply { initialize(2048) }.generateKeyPair()
        val payload = buildJsonObject {
            put("schema", 1)
            put("releaseId", closure.releaseId)
            put("runtimeClosureHash", closure.runtimeClosureHash)
            put("rootfsBundleSha256", bundleSha)
            put("rootfsFileCount", 2)
            put("nodeVersion", "24.22.1")
            put("engine", "nodejs-mobile-android-lite")
            putJsonArray("abis") { add(kotlinx.serialization.json.JsonPrimitive("arm64-v8a")); add(kotlinx.serialization.json.JsonPrimitive("x86_64")) }
            put("peerRange", closure.peerRange)
            put("cookieMaxAgeDays", closure.cookieMaxAgeDays)
        }.toString().toByteArray(Charsets.UTF_8)
        val signer = Signature.getInstance("SHA256withRSA").apply {
            initSign(keyPair.private)
            update(payload)
        }
        val signature = Base64.getEncoder().encodeToString(signer.sign())
        val publicKey = Base64.getMimeEncoder(64, "\n".toByteArray()).encodeToString(keyPair.public.encoded)
        return buildJsonObject {
            put("schema", 1)
            put("algorithm", "RSASSA-PKCS1-v1_5-SHA256")
            put("payloadBase64", Base64.getEncoder().encodeToString(payload))
            put("signature", signature)
            put("publicKeyPem", "-----BEGIN PUBLIC KEY-----\n$publicKey\n-----END PUBLIC KEY-----\n")
        }.toString()
    }

    private fun makeZip(entries: Map<String, ByteArray>): ByteArray {
        val out = ByteArrayOutputStream()
        ZipOutputStream(out).use { zip ->
            for ((name, bytes) in entries) {
                zip.putNextEntry(ZipEntry(name))
                zip.write(bytes)
                zip.closeEntry()
            }
        }
        return out.toByteArray()
    }

    private fun tempDir(prefix: String): File =
        Files.createTempDirectory(prefix).toFile().also { it.deleteOnExit() }

    @Test
    fun `companion signature verification rejects tampering and closure mismatch`() {
        val closure = closure(fixtureTreeHash)
        val raw = signedCompanion(closure, "a".repeat(64))
        val verified = verifyCompanion(raw, closure)
        assertTrue(verified is LocalEditionResult.Ok)
        assertTrue((verified as LocalEditionResult.Ok).value.releaseId == closure.releaseId)
        assertTrue(verifyCompanion(raw, closure.copy(runtimeClosureHash = "b".repeat(64))) is LocalEditionResult.Failed)
        val tampered = raw.replace("\"signature\":\"", "\"signature\":\"A")
        assertTrue(verifyCompanion(tampered, closure) is LocalEditionResult.Failed)
        assertTrue(verifyCompanion("{}", closure) is LocalEditionResult.Failed)
    }

    @Test
    fun `rootfs tree hash matches browser build framing`() {
        val root = tempDir("dsh-rootfs-hash-")
        File(root, "b").mkdirs()
        File(root, "a.txt").writeBytes("hello".toByteArray())
        File(root, "b/c.txt").writeBytes("world".toByteArray())
        assertEquals(fixtureTreeHash, rootfsTreeHash(root))
    }

    @Test
    fun `rootfs bundle extraction verifies digest and rejects traversal`() {
        val bundle = makeZip(
            mapOf(
                "a.txt" to "hello".toByteArray(),
                "b/c.txt" to "world".toByteArray(),
            ),
        )
        val closure = closure(fixtureTreeHash)
        val companion = (verifyCompanion(signedCompanion(closure, sha256Hex(bundle)), closure) as LocalEditionResult.Ok).value
        val target = File(tempDir("dsh-rootfs-out-"), "rootfs")
        val extracted = extractRootfsBundle(bundle, target, closure, companion)
        assertTrue(extracted is LocalEditionResult.Ok)
        assertTrue(File(target, "a.txt").isFile)
        assertTrue(File(target, "b/c.txt").isFile)
        assertFalse(File(target, "a.txt").canWrite())

        val mismatch = companion.copy(rootfsBundleSha256 = "c".repeat(64))
        assertTrue(extractRootfsBundle(bundle, target, closure, mismatch) is LocalEditionResult.Failed)

        val evil = makeZip(mapOf("../escape.txt" to "bad".toByteArray()))
        val evilCompanion = companion.copy(rootfsBundleSha256 = sha256Hex(evil))
        val escapeTarget = File(tempDir("dsh-rootfs-evil-"), "rootfs")
        assertTrue(extractRootfsBundle(evil, escapeTarget, closure, evilCompanion) is LocalEditionResult.Failed)
        assertFalse(File(escapeTarget.parentFile, "escape.txt").exists())
    }

    @Test
    fun `rootfs bundle hash mismatch is rejected fail closed`() {
        val bundle = makeZip(mapOf("a.txt" to "other".toByteArray()))
        val closure = closure(fixtureTreeHash)
        val companion = (verifyCompanion(signedCompanion(closure, sha256Hex(bundle)), closure) as LocalEditionResult.Ok).value
        val target = File(tempDir("dsh-rootfs-wrong-"), "rootfs")
        val result = extractRootfsBundle(bundle, target, closure, companion)
        assertTrue(result is LocalEditionResult.Failed)
        assertEquals(LocalEngineCodes.ROOTFS_INVALID, (result as LocalEditionResult.Failed).code)
    }
}


class LocalEngineExchangeTest {
    private fun startServer(responses: List<String>, requests: MutableList<String>): ServerSocket {
        val server = ServerSocket(0, 4, InetAddress.getByName("127.0.0.1"))
        thread(isDaemon = true) {
            try {
                for (response in responses) {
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
                }
            } catch (_: Exception) {
            } finally {
                runCatching { server.close() }
            }
        }
        return server
    }

    private fun response(status: String, headers: List<String>, body: String = ""): String = buildString {
        append("HTTP/1.1 $status\r\n")
        for (header in headers) append("$header\r\n")
        append("Content-Length: ${body.toByteArray().size}\r\n")
        append("Connection: close\r\n\r\n")
        append(body)
    }

    @Test
    fun `local engine exchange uses connect and probes official api with the API cookie`() {
        val requests = Collections.synchronizedList(mutableListOf<String>())
        val server = startServer(
            listOf(
                response(
                    "302 Found",
                    listOf(
                        "Location: ./api/remote.mux",
                        "Set-Cookie: dsh_session_test=abc.def; Path=/; Max-Age=2592000; HttpOnly; SameSite=Strict",
                    ),
                ),
                response(
                    "200 OK",
                    emptyList(),
                    """{"type":"server-response","rpcId":"local-engine-probe","result":{"ok":true,"value":{}}}""",
                ),
            ),
            requests,
        )
        try {
            val result = LocalEngineExchange.consume(server.localPort, "launch-token", 2000)
            assertTrue(result.ok)
            assertEquals("ok", result.code)
            val seen = requests.toList()
            assertEquals(2, seen.size)
            assertTrue(seen[0].startsWith("GET /connect?"))
            assertTrue(seen[0].contains("token=launch-token"))
            assertTrue(seen[0].contains("interactions=none"))
            assertTrue(seen[1].startsWith("POST /api/ HTTP/1.1"))
            assertTrue(seen[1].contains("Cookie: dsh_session_test=abc.def"))
        } finally {
            runCatching { server.close() }
        }
    }

    @Test
    fun `local engine exchange fails closed when connect does not issue an API cookie`() {
        val requests = Collections.synchronizedList(mutableListOf<String>())
        val server = startServer(
            listOf(
                response(
                    "303 See Other",
                    listOf(
                        "Location: ./",
                        "Set-Cookie: dsh_session_test=abc.def; Path=/; Max-Age=2592000; HttpOnly; SameSite=Strict",
                    ),
                ),
            ),
            requests,
        )
        try {
            val result = LocalEngineExchange.consume(server.localPort, "launch-token", 2000)
            assertFalse(result.ok)
            assertEquals(LocalEngineCodes.EXCHANGE_FAILED, result.code)
            assertEquals(1, requests.size)
        } finally {
            runCatching { server.close() }
        }
    }

    private fun capabilityServer(body: (Int) -> String, requests: MutableList<String>): ServerSocket {
        val server = ServerSocket(0, 4, InetAddress.getByName("127.0.0.1"))
        val port = server.localPort
        thread(isDaemon = true) {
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
                    val payload = body(port)
                    socket.getOutputStream().write(
                        response("200 OK", listOf("Content-Type: application/json"), payload)
                            .toByteArray(Charsets.ISO_8859_1),
                    )
                    socket.getOutputStream().flush()
                }
            } catch (_: Exception) {
            } finally {
                runCatching { server.close() }
            }
        }
        return server
    }

    @Test
    fun `local engine capabilities require local edition loopback line and closed diagnostics`() {
        val requests = Collections.synchronizedList(mutableListOf<String>())
        val valid = capabilityServer({ port ->
            """{"proto":1,"edition":"local","linesRevision":1,"sandboxProviderState":"absent","features":[],""" +
                """"lines":[{"url":"http://127.0.0.1:$port","source":"host","channel":"lan"}]}"""
        }, requests)
        try {
            val result = LocalEngineExchange.verifyCapabilities(valid.localPort, 2000)
            assertTrue(result is LocalEditionResult.Ok)
            val summary = (result as LocalEditionResult.Ok).value
            assertEquals("local", summary.edition)
            assertEquals(1, summary.lineCount)
            assertEquals(1, summary.linesRevision)
            assertEquals("http://127.0.0.1:${valid.localPort}", summary.loopbackUrl)
            assertTrue(requests.single().startsWith("GET /api/mobile/v1/capabilities HTTP/1.1"))
        } finally {
            runCatching { valid.close() }
        }

        val wrongEdition = capabilityServer({ port ->
            """{"proto":1,"edition":"remote","linesRevision":1,"sandboxProviderState":"absent","""" +
                """"lines":[{"url":"http://127.0.0.1:$port","source":"host","channel":"lan"}]}"""
        }, Collections.synchronizedList(mutableListOf()))
        try {
            val result = LocalEngineExchange.verifyCapabilities(wrongEdition.localPort, 2000)
            assertTrue(result is LocalEditionResult.Failed)
            assertEquals(LocalEngineCodes.CAPABILITIES_INVALID, (result as LocalEditionResult.Failed).code)
        } finally {
            runCatching { wrongEdition.close() }
        }

        val leaked = capabilityServer({ port ->
            """{"proto":1,"edition":"local","linesRevision":1,"sandboxProviderState":"absent","cookie":"x","""" +
                """"lines":[{"url":"http://127.0.0.1:$port","source":"host","channel":"lan"}]}"""
        }, Collections.synchronizedList(mutableListOf()))
        try {
            val result = LocalEngineExchange.verifyCapabilities(leaked.localPort, 2000)
            assertEquals(LocalEngineCodes.CAPABILITIES_INVALID, (result as LocalEditionResult.Failed).code)
        } finally {
            runCatching { leaked.close() }
        }
    }
}
