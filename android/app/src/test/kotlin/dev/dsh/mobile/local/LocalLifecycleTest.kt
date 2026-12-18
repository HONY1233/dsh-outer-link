package dev.dsh.mobile.local

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.nio.file.Files

class LocalLifecycleTest {
    private fun tempDir(prefix: String): File =
        Files.createTempDirectory(prefix).toFile().also { it.deleteOnExit() }

    private fun event(type: String, seq: Int, data: JsonObject = buildJsonObject {}) =
        buildJsonObject {
            put("type", JsonPrimitive(type))
            put("seq", JsonPrimitive(seq))
            put("data", data)
        }

    @Test
    fun `durable JSONL store skips ephemeral frames and rebuild never resurrects jobs`() {
        val root = tempDir("dsh-local-log-")
        val store = LocalSessionLogStore(root)
        assertFalse(isDurableEventType("assistant/chunk"))
        assertTrue(isDurableEventType("assistant/message"))
        assertEquals(LocalEditionResult.Ok(true), store.append("s1", event("turn/start", 1, buildJsonObject { put("turn", 1) })))
        assertEquals(LocalEditionResult.Ok(true), store.append("s1", event("assistant/message", 2)))
        assertEquals(LocalEditionResult.Ok(false), store.append("s1", event("assistant/chunk", 2)))
        assertEquals(LocalEditionResult.Ok(false), store.append("s1", event("approval/requested", 2)))
        assertEquals(LocalEditionResult.Ok(false), store.append("s1", event("session/heartbeat", 2)))

        val read = store.read("s1") as LocalEditionResult.Ok
        assertEquals(listOf("turn/start", "assistant/message"), read.value.map { it["type"]!!.jsonPrimitive.content })
        val rebuilt = (store.rebuild("s1") as LocalEditionResult.Ok).value
        assertTrue(rebuilt.jobs.isEmpty())
        assertFalse(rebuilt.jobsResurrected)
        assertEquals(listOf(1), rebuilt.interruptedTurns)
        assertEquals(listOf("s1"), store.listSessions())

        root.resolve("bad.jsonl").writeText("{not json}\n")
        assertEquals(
            LocalLifecycleCodes.SESSION_LOG_CORRUPT,
            (store.read("bad") as LocalEditionResult.Failed).code,
        )
        val tooLarge = event("assistant/message", 3, buildJsonObject { put("blob", "x".repeat(MAX_SESSION_LOG_LINE_BYTES)) })
        assertEquals(
            LocalLifecycleCodes.SESSION_EVENT_TOO_LARGE,
            (store.append("s1", tooLarge) as LocalEditionResult.Failed).code,
        )
        var rejected = false
        try {
            store.pathFor("../escape")
        } catch (error: IllegalArgumentException) {
            rejected = true
        }
        assertTrue(rejected)
    }

    @Test
    fun `install cache is versioned and dual-keyed while preserving session root`() {
        val root = tempDir("dsh-local-cache-")
        val sessionRoot = tempDir("dsh-local-sessions-")
        val marker = sessionRoot.resolve("s1.jsonl").apply { writeText("preserved") }
        val cache = LocalInstallCache(root)
        assertTrue(cache.key("remote", "i1") != cache.key("local", "i1"))
        assertTrue(cache.key("local", "i1") != cache.key("local", "i2"))
        assertEquals(LocalCacheLoad(hit = false, reset = false), cache.load("local", "i1"))
        cache.save("local", "i1", buildJsonObject { put("draft", "a") })
        val loaded = cache.load("local", "i1")
        assertTrue(loaded.hit)
        assertEquals("a", loaded.data!!.jsonObject["draft"]!!.jsonPrimitive.content)
        assertFalse(cache.load("remote", "i1").hit)

        File(root, cache.key("local", "i1")).writeText(
            """{"schema":0,"edition":"local","instanceId":"i1","data":{"old":true}}""",
        )
        assertEquals(LocalCacheLoad(hit = false, reset = true), cache.load("local", "i1"))
        val reconciled = (cache.reconcile("local", "i1", sessionRoot) as LocalEditionResult.Ok).value
        assertTrue(reconciled.sessionRootPreserved)
        assertEquals("preserved", marker.readText())
        val invalid = cache.reconcile("local", "i1", File("relative"))
        assertEquals(LocalLifecycleCodes.CONFIG_INVALID, (invalid as LocalEditionResult.Failed).code)
    }

    @Test
    fun `low battery pauses only background work and never touches engine or phase`() {
        val policy = LocalLowBatteryPolicy()
        val low = policy.evaluate(level = 0.1f, charging = false)
        assertTrue(low.low)
        assertFalse(low.allowChunks)
        assertFalse(low.allowProbes)
        assertTrue(low.allowInteractive)
        assertTrue(low.engineKeepRunning)
        assertTrue(low.phaseUnchanged)
        assertEquals(0L, policy.budgetBytes(50L * 1024 * 1024, 0.1f, false))
        val charging = policy.evaluate(level = 0.1f, charging = true)
        assertFalse(charging.low)
        assertTrue(charging.allowChunks)
        assertEquals(50L * 1024 * 1024, policy.budgetBytes(50L * 1024 * 1024, 0.1f, true))
        assertTrue(policy.evaluate(level = 0.8f, charging = false).allowChunks)
    }

    @Test
    fun `explicit export redacts secrets and excludes credentials and jobs`() {
        val root = tempDir("dsh-local-export-")
        val outDir = tempDir("dsh-local-out-")
        val store = LocalSessionLogStore(root)
        store.append(
            "s1",
            event(
                "assistant/message",
                1,
                buildJsonObject {
                    put("text", "Authorization: Bearer secret-token")
                    put("apiKey", "do-not-export")
                    put("cookie", "c")
                },
            ),
        )
        store.append("s1", event("assistant/chunk", 1, buildJsonObject { put("text", "ephemeral") }))
        val exporter = LocalExporter(root)
        val built = (exporter.build("local", "i1", now = 123L) as LocalEditionResult.Ok).value
        assertEquals(LOCAL_EXPORT_SCHEMA, built["schema"]!!.jsonPrimitive.content.toInt())
        val serialized = built.toString()
        assertFalse(serialized.contains("secret-token"))
        assertFalse(serialized.contains("do-not-export"))
        assertFalse(serialized.contains("ephemeral"))
        assertEquals(0, (built["jobs"] as JsonArray).size)
        assertTrue(serialized.contains("export-excludes-credentials-and-jobs"))

        val output = File(outDir, "export.json")
        val count = (exporter.write("local", "i1", output, now = 123L) as LocalEditionResult.Ok).value
        assertEquals(1, count)
        assertTrue(output.exists())
        assertTrue(output.readText().contains("\"schema\": $LOCAL_EXPORT_SCHEMA") || output.readText().contains("\"schema\":$LOCAL_EXPORT_SCHEMA"))
        val invalid = exporter.write("other", "i1", output)
        assertEquals(LocalLifecycleCodes.EXPORT_INVALID, (invalid as LocalEditionResult.Failed).code)
    }

    @Test
    fun `local lines default to loopback and filter invalid outbound lines`() {
        val loopback = buildLocalEditionLines(43123)
        assertEquals(1, loopback.size)
        assertEquals("http://127.0.0.1:43123", loopback[0]["url"]!!.jsonPrimitive.content)
        assertEquals("lan", loopback[0]["channel"]!!.jsonPrimitive.content)

        val lines = buildLocalEditionLines(
            43123,
            listOf(
                buildJsonObject {
                    put("url", "http://127.0.0.1:43123")
                    put("channel", "lan")
                },
                buildJsonObject {
                    put("url", "https://example.test/mobile")
                    put("channel", "cloudflared")
                    put("name", "Tunnel")
                },
                buildJsonObject {
                    put("url", "http://insecure.example.test")
                    put("channel", "cloudflared")
                },
                buildJsonObject {
                    put("url", "https://mesh.example.test")
                    put("channel", "unknown")
                },
            ),
        )
        assertEquals(listOf("http://127.0.0.1:43123", "https://example.test/mobile"), lines.map { it["url"]!!.jsonPrimitive.content })
        assertEquals("Tunnel", lines[1]["name"]!!.jsonPrimitive.content)
        assertNull(buildLocalEditionLines(43123, emptyList()).firstOrNull { it["channel"]!!.jsonPrimitive.content == "cloudflared" })
    }

    @Test
    fun `explicit local export bytes reject implicit roots and redact secrets`() {
        val root = tempDir("dsh-local-export-")
        val store = LocalSessionLogStore(root)
        store.append(
            "s1",
            event(
                "assistant/message",
                1,
                buildJsonObject {
                    put("text", "Authorization: Bearer secret-token")
                    put("apiKey", "do-not-export")
                },
            ),
        )
        val built = buildLocalExportBytes(root.absolutePath, "local", "i1", now = 456L)
        assertTrue(built is LocalEditionResult.Ok)
        val (bytes, count) = (built as LocalEditionResult.Ok).value
        val text = String(bytes, Charsets.UTF_8)
        assertEquals(1, count)
        assertFalse(text.contains("secret-token"))
        assertFalse(text.contains("do-not-export"))
        assertTrue(text.contains("\"schema\":$LOCAL_EXPORT_SCHEMA") || text.contains("\"schema\": $LOCAL_EXPORT_SCHEMA"))
        assertEquals(
            LocalLifecycleCodes.CONFIG_INVALID,
            (buildLocalExportBytes("relative/path", "local", "i1") as LocalEditionResult.Failed).code,
        )
        assertEquals(
            LocalLifecycleCodes.CONFIG_INVALID,
            (buildLocalExportBytes("~/.dsh/sessions", "local", "i1") as LocalEditionResult.Failed).code,
        )
        assertEquals(
            LocalLifecycleCodes.CONFIG_INVALID,
            (buildLocalExportBytes("/home/example/.dsh/sessions", "local", "i1") as LocalEditionResult.Failed).code,
        )
        assertEquals(
            LocalLifecycleCodes.EXPORT_INVALID,
            (buildLocalExportBytes(root.absolutePath, "gateway", "i1") as LocalEditionResult.Failed).code,
        )
        assertEquals(
            LocalLifecycleCodes.EXPORT_INVALID,
            (buildLocalExportBytes(root.absolutePath, "local", " ") as LocalEditionResult.Failed).code,
        )
    }
}
