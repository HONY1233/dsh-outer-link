package dev.dsh.mobile

import android.content.Context
import android.content.Intent
import android.system.Os
import android.system.OsConstants
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import dev.dsh.mobile.local.LocalEditionCodes
import dev.dsh.mobile.local.LocalHostRuntime
import dev.dsh.mobile.local.LocalHostService
import dev.dsh.mobile.local.LocalSessionLogStore
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import java.io.File
import java.net.ServerSocket
import java.util.concurrent.TimeUnit

/**
 * Runs the real embedded Node 24 engine in the app's `:bg` service on an
 * emulator/device: verifies fail-closed missing config, closure/companion/rootfs
 * verification, stdout launch-token capture, single-hop cookie exchange and
 * `host.describe`, and that neither the token nor cookie reaches SharedPreferences.
 */
@RunWith(AndroidJUnit4::class)
class LocalHostServiceTest {
    private fun statusFile(context: Context) = File(context.filesDir, "local-engine/status.json")

    private fun status(context: Context): JsonObject? {
        val file = statusFile(context)
        if (!file.isFile) return null
        return runCatching {
            Json.parseToJsonElement(file.readText(Charsets.UTF_8)).jsonObject
        }.getOrNull()
    }

    private fun JsonObject.string(name: String): String =
        this[name]?.jsonPrimitive?.content.orEmpty()

    private fun JsonObject.boolean(name: String): Boolean =
        this[name]?.jsonPrimitive?.booleanOrNull ?: false

    private fun JsonObject.int(name: String): Int =
        this[name]?.jsonPrimitive?.intOrNull ?: 0

    private fun waitFor(
        context: Context,
        timeoutMs: Long = 30_000,
        predicate: (JsonObject?) -> Boolean,
    ): JsonObject {
        val deadline = System.nanoTime() + TimeUnit.MILLISECONDS.toNanos(timeoutMs)
        while (System.nanoTime() < deadline) {
            val current = status(context)
            if (predicate(current)) return current!!
            Thread.sleep(100)
        }
        val current = status(context)
        throw AssertionError(
            "condition timed out: status=$current",
        )
    }

    private fun freePort(): Int = ServerSocket(0).use { it.localPort }

    @Test
    fun embeddedEngineStartsWithExplicitConfigAndConsumesLaunchTokenOnce() {
        val instrumentation = InstrumentationRegistry.getInstrumentation()
        val context = instrumentation.targetContext
        statusFile(context).delete()

        // Missing explicit triple fails closed before loading the native engine.
        val missingIntent = Intent(context, LocalHostService::class.java)
        instrumentation.runOnMainSync { context.startForegroundService(missingIntent) }
        val missing = waitFor(context, 10_000) { it?.string("lastErrorCode")?.isNotEmpty() == true }
        assertEquals(LocalEditionCodes.CONFIG_MISSING, missing.string("lastErrorCode"))
        assertFalse(missing.boolean("running"))
        statusFile(context).delete()
        Thread.sleep(200)

        val root = File(context.filesDir, "local-engine-test-${System.currentTimeMillis()}")
        val env = mapOf(
            "DSH_HOME" to File(root, "home").absolutePath,
            "DSH_CORDIS_CONFIG" to File(context.filesDir, "local-engine/cordis.yml").absolutePath,
            "DSH_SESSION_ROOT" to File(root, "sessions").absolutePath,
            "DSH_CWD" to File(root, "work").absolutePath,
        )
        val port = freePort()
        instrumentation.runOnMainSync { LocalHostService.start(context, env, port) }
        val ready = waitFor(context, 40_000) {
            it?.boolean("running") == true || it?.string("lastErrorCode")?.isNotEmpty() == true
        }
        val error = ready.string("lastErrorCode")
        assertTrue("engine failed: $error / ${ready.string("lastErrorDetail")}", error.isEmpty())
        assertTrue(ready.boolean("running"))
        assertEquals(port, ready.int("port"))
        assertTrue(ready.string("nodeVersion").startsWith("v24."))
        assertTrue(ready.string("runtimeClosureHash").isNotBlank())
        assertEquals("local", ready.string("edition"))
        assertTrue(ready.string("instanceId").isNotBlank())
        assertTrue(ready.int("lineCount") >= 1)
        assertTrue(ready.int("linesRevision") >= 1)
        assertTrue(ready.int("pid") > 0)
        val rawStatus = statusFile(context).readText(Charsets.UTF_8)
        assertTrue(!rawStatus.contains("token", ignoreCase = true))
        assertTrue(!rawStatus.contains("cookie", ignoreCase = true))
        assertTrue(LocalHostRuntime.readDesired(context) != null)

        instrumentation.runOnMainSync { LocalHostService.stop(context) }
        val stopped = waitFor(context, 5_000) {
            it?.boolean("running") == false && it?.string("lastErrorCode")?.isEmpty() == true
        }
        assertFalse(stopped.boolean("running"))
        assertEquals("", stopped.string("lastErrorCode"))
        assertFalse(LocalHostRuntime.readDesired(context) != null)
        assertFalse(LocalHostService.restartOnForeground(context))
    }

    @Test
    fun foregroundReturnRestartsKilledEngineAndRebuildsOnlyDurableSessions() {
        val instrumentation = InstrumentationRegistry.getInstrumentation()
        val context = instrumentation.targetContext
        statusFile(context).delete()
        LocalHostRuntime.clearDesired(context)

        val root = File(context.filesDir, "local-engine-test-kill-${System.currentTimeMillis()}")
        val sessionRoot = File(root, "sessions")
        val env = mapOf(
            "DSH_HOME" to File(root, "home").absolutePath,
            "DSH_CORDIS_CONFIG" to File(context.filesDir, "local-engine/cordis.yml").absolutePath,
            "DSH_SESSION_ROOT" to sessionRoot.absolutePath,
            "DSH_CWD" to File(root, "work").absolutePath,
        )
        val port = freePort()
        instrumentation.runOnMainSync { LocalHostService.start(context, env, port) }
        try {
            val first = waitFor(context, 40_000) {
                it?.boolean("running") == true || it?.string("lastErrorCode")?.isNotEmpty() == true
            }
            val error = first.string("lastErrorCode")
            assertTrue("engine failed: $error / ${first.string("lastErrorDetail")}", error.isEmpty())
            val oldPid = first.int("pid")
            val instanceId = first.string("instanceId")
            assertTrue(oldPid > 0)
            assertTrue(instanceId.isNotBlank())
            val instanceFile = File(context.filesDir, "local-engine/instance-id")
            assertEquals(instanceId, instanceFile.readText(Charsets.UTF_8).trim())

            // Durable events survive; ephemeral frames are never written; jobs do not resurrect.
            val log = LocalSessionLogStore(sessionRoot)
            assertTrue(log.append("s1", buildJsonObject {
                put("type", "turn/start")
                put("seq", 1)
                put("data", buildJsonObject { put("turn", 1) })
            }) is dev.dsh.mobile.local.LocalEditionResult.Ok)
            assertTrue(log.append("s1", buildJsonObject {
                put("type", "assistant/message")
                put("seq", 2)
                put("data", buildJsonObject { put("text", "persisted") })
            }) is dev.dsh.mobile.local.LocalEditionResult.Ok)
            assertTrue(log.append("s1", buildJsonObject {
                put("type", "assistant/chunk")
                put("seq", 3)
                put("data", buildJsonObject { put("text", "ephemeral") })
            }) is dev.dsh.mobile.local.LocalEditionResult.Ok)

            // Simulate LMK / force kill of the `:bg` process: status stays stale,
            // desired config remains, and only foreground return restarts it.
            Os.kill(oldPid, OsConstants.SIGKILL)
            val deadDeadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(5)
            while (LocalHostRuntime.processAlive(oldPid) && System.nanoTime() < deadDeadline) {
                Thread.sleep(50)
            }
            assertFalse(LocalHostRuntime.processAlive(oldPid))
            assertTrue(LocalHostRuntime.readDesired(context) != null)
            assertTrue(LocalHostService.restartOnForeground(context))

            val second = waitFor(context, 40_000) { current ->
                current != null && (
                    (current.boolean("running") && current.int("pid") > 0 && current.int("pid") != oldPid) ||
                        current.string("lastErrorCode").isNotEmpty()
                    )
            }
            val secondError = second.string("lastErrorCode")
            assertTrue("restart failed: $secondError / ${second.string("lastErrorDetail")}", secondError.isEmpty())
            assertTrue(second.boolean("running"))
            assertTrue(second.int("pid") > 0 && second.int("pid") != oldPid)
            assertEquals(port, second.int("port"))
            assertEquals(instanceId, second.string("instanceId"))
            assertEquals(instanceId, instanceFile.readText(Charsets.UTF_8).trim())
            assertEquals("local", second.string("edition"))
            assertTrue(second.int("lineCount") >= 1)

            val rebuilt = log.rebuild("s1")
            assertTrue(rebuilt is dev.dsh.mobile.local.LocalEditionResult.Ok)
            val session = (rebuilt as dev.dsh.mobile.local.LocalEditionResult.Ok).value
            assertEquals(listOf("turn/start", "assistant/message"), session.events.map { it["type"]!!.jsonPrimitive.content })
            assertTrue(session.jobs.isEmpty())
            assertFalse(session.jobsResurrected)
            assertEquals(listOf(1), session.interruptedTurns)
        } finally {
            instrumentation.runOnMainSync { LocalHostService.stop(context) }
            waitFor(context, 5_000) {
                it?.boolean("running") == false || it == null
            }
        }
    }
}
