package dev.dsh.mobile.engine

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit

/** Parsed single-line startup announcement printed by the embedded engine. */
@Serializable
data class EngineReady(
    val type: String = "",
    val protocol: Int = 0,
    val port: Int = 0,
    val pid: Int = 0,
    val node: String = "",
    val launchToken: String = "",
)

/** Pure parser for the stdout ready line; unit-testable without the Android runtime. */
object LocalEngineProtocol {
    const val READY_PREFIX = "DSH_ENGINE_READY "
    const val ERROR_PREFIX = "DSH_ENGINE_ERROR "
    const val PROTOCOL = 1
    const val MAX_READY_LINE_BYTES = 4096
    const val MAX_TOKEN_LENGTH = 512
    private val json = Json { ignoreUnknownKeys = true }

    fun parseReadyLine(line: String, expectedPort: Int): EngineReady? {
        if (!line.startsWith(READY_PREFIX)) return null
        if (line.toByteArray(Charsets.UTF_8).size > MAX_READY_LINE_BYTES) return null
        val payload = line.removePrefix(READY_PREFIX).trim()
        val parsed = runCatching { json.decodeFromString(EngineReady.serializer(), payload) }.getOrNull() ?: return null
        if (parsed.type != "dsh-engine-ready" || parsed.protocol != PROTOCOL) return null
        if (parsed.port != expectedPort || expectedPort !in 1..65535) return null
        if (parsed.pid <= 0) return null
        if (parsed.launchToken.length !in 16..MAX_TOKEN_LENGTH) return null
        if (parsed.launchToken.any { it.isWhitespace() || it.code < 0x20 }) return null
        return parsed
    }

    fun errorCode(line: String): String? {
        if (!line.startsWith(ERROR_PREFIX)) return null
        val payload = runCatching {
            json.parseToJsonElement(line.removePrefix(ERROR_PREFIX).trim()).let { element ->
                (element as? kotlinx.serialization.json.JsonObject)
                    ?.get("code")
                    ?.let { (it as? kotlinx.serialization.json.JsonPrimitive)?.content }
            }
        }.getOrNull()
        return payload?.takeIf { Regex("^[A-Za-z0-9._-]{1,64}$").matches(it) }
    }
}

sealed interface EngineStartResult {
    data object Started : EngineStartResult
    data class Failed(val code: String) : EngineStartResult
}

/**
 * Process-local bridge to the embedded Node 24 runtime (M4-01/M4-02).
 *
 * Node is embedded via `libnode.so`; its stdout/stderr are redirected through
 * native pipes into callbacks, so the launch token never lands in logcat or a
 * file. Only one engine can run per process (Node limitation), enforced
 * natively as well as here.
 */
object NativeNodeEngine {
    private val stdoutQueue = LinkedBlockingQueue<String>()
    private val stderrTail = ArrayDeque<String>()
    @Volatile private var exitCode: Int? = null
    @Volatile private var loaded = false
    @Volatile private var startAttempted = false

    private fun ensureLoaded(): Boolean {
        if (loaded) return true
        synchronized(this) {
            if (loaded) return true
            loaded = runCatching {
                System.loadLibrary("node")
                System.loadLibrary("dsh_node_engine")
                true
            }.getOrDefault(false)
        }
        return loaded
    }

    /** Start Node on a native thread; returns immediately. */
    fun start(arguments: Array<String>, workDir: String): EngineStartResult {
        synchronized(this) {
            if (startAttempted) return EngineStartResult.Failed("local-engine-already-started")
            startAttempted = true
            if (!ensureLoaded()) {
                startAttempted = false
                return EngineStartResult.Failed("local-engine-launcher-unavailable")
            }
            val code = runCatching { nativeStart(arguments, workDir) }.getOrDefault(-99)
            if (code != 0) {
                startAttempted = false
                return EngineStartResult.Failed("local-engine-start-failed")
            }
            return EngineStartResult.Started
        }
    }

    /** Wait for the next stdout line without logging its contents. */
    fun pollStdout(timeoutMs: Long): String? = stdoutQueue.poll(timeoutMs, TimeUnit.MILLISECONDS)

    fun stderrLines(): List<String> = synchronized(stderrTail) { stderrTail.toList() }

    fun lastExitCode(): Int? = exitCode

    @JvmStatic
    private fun onStdoutLine(line: String) {
        if (line.length <= LocalEngineProtocol.MAX_READY_LINE_BYTES * 4) stdoutQueue.offer(line)
    }

    @JvmStatic
    private fun onStderrLine(line: String) {
        // Keep only the short tail; callers classify failure codes, never print raw engine output.
        synchronized(stderrTail) {
            if (stderrTail.size >= 32) stderrTail.removeFirst()
            stderrTail.addLast(line.take(512))
        }
    }

    @JvmStatic
    private fun onEngineExit(code: Int) {
        exitCode = code
    }

    private external fun nativeStart(arguments: Array<String>, workDir: String): Int
}
