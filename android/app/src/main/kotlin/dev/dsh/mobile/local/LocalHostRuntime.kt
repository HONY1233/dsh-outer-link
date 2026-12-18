package dev.dsh.mobile.local

import android.content.Context
import android.system.ErrnoException
import android.system.Os
import android.system.OsConstants
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import java.io.File
import java.util.UUID

/** Explicit local-engine launch configuration persisted for foreground-return restart. */
@Serializable
data class LocalRuntimeConfig(
    val dshHome: String,
    val cordisConfig: String,
    val sessionRoot: String,
    val cwd: String? = null,
    val port: Int = LocalHostService.DEFAULT_PORT,
)

/** Cross-process read-only status facts written by `:bg` (never tokens/cookies). */
@Serializable
data class LocalRuntimeStatus(
    val running: Boolean = false,
    val starting: Boolean = false,
    val pid: Int = 0,
    val port: Int = 0,
)

/**
 * Persistence and foreground-return restart policy for the local Host engine
 * (M4-02). The desired config is only written after the explicit environment
 * triple validates; it contains app-private paths, never tokens or cookies.
 * Restart happens only on explicit start or foreground return, never from a
 * background poll. A live pid is checked before restarting so repeated
 * `onResume` calls cannot start a second engine.
 */
object LocalHostRuntime {
    private const val DIR = "local-engine"
    private const val DESIRED = "desired.json"
    private const val STATUS = "status.json"
    private val json = Json { ignoreUnknownKeys = true; explicitNulls = false }

    fun dir(context: Context): File = File(context.filesDir, DIR).apply { mkdirs() }

    fun configFile(context: Context): File = File(dir(context), DESIRED)

    fun statusFile(context: Context): File = File(dir(context), STATUS)

    fun writeDesired(
        context: Context,
        env: Map<String, String?>,
        port: Int,
    ): LocalEditionResult<LocalRuntimeConfig> {
        if (port !in 1..65535) return LocalEditionResult.Failed(LocalEditionCodes.PORT_CONFLICT)
        val checked = validateLocalEnvironment(env)
        if (checked is LocalEditionResult.Failed) return checked
        val environment = (checked as LocalEditionResult.Ok).value
        val config = LocalRuntimeConfig(
            dshHome = environment.dshHome,
            cordisConfig = environment.cordisConfig,
            sessionRoot = environment.sessionRoot,
            cwd = environment.cwd,
            port = port,
        )
        writeAtomic(configFile(context), json.encodeToString(LocalRuntimeConfig.serializer(), config) + "\n")
        return LocalEditionResult.Ok(config)
    }

    fun envOf(config: LocalRuntimeConfig): Map<String, String> = mapOf(
        "DSH_HOME" to config.dshHome,
        "DSH_CORDIS_CONFIG" to config.cordisConfig,
        "DSH_SESSION_ROOT" to config.sessionRoot,
        "DSH_CWD" to (config.cwd ?: config.sessionRoot),
    )

    fun readDesired(context: Context): LocalRuntimeConfig? {
        val file = configFile(context)
        if (!file.isFile) return null
        val parsed = runCatching {
            json.decodeFromString(LocalRuntimeConfig.serializer(), file.readText(Charsets.UTF_8))
        }.getOrNull()
        if (parsed == null || parsed.port !in 1..65535 ||
            validateLocalEnvironment(envOf(parsed)) !is LocalEditionResult.Ok
        ) {
            clearDesired(context)
            return null
        }
        return parsed
    }

    fun clearDesired(context: Context) {
        runCatching { configFile(context).delete() }
    }

    fun readStatus(context: Context): LocalRuntimeStatus? {
        val file = statusFile(context)
        if (!file.isFile) return null
        return runCatching {
            json.decodeFromString(LocalRuntimeStatus.serializer(), file.readText(Charsets.UTF_8))
        }.getOrNull()
    }

    /** True when a recorded engine process is still alive in `:bg`. */
    fun processAlive(pid: Int): Boolean {
        if (pid <= 0) return false
        return try {
            Os.kill(pid, 0)
            true
        } catch (error: ErrnoException) {
            error.errno == OsConstants.EPERM
        } catch (_: Exception) {
            false
        }
    }

    /**
     * Foreground-return recovery: restart only when a previously validated
     * explicit config exists and its recorded service pid is no longer alive.
     * Returns true when a start was issued.
     */
    fun restartOnForeground(context: Context): Boolean {
        val config = readDesired(context) ?: return false
        val status = readStatus(context)
        if (status != null && status.pid > 0 && processAlive(status.pid) &&
            (status.running || status.starting)
        ) {
            return false
        }
        LocalHostService.start(context, envOf(config), config.port)
        return true
    }

    fun writeStatus(context: Context, status: JsonObject) {
        writeAtomic(statusFile(context), status.toString())
    }

    private fun writeAtomic(target: File, text: String) {
        val parent = target.parentFile ?: error("dsh-mobile: status path has no parent")
        parent.mkdirs()
        runCatching {
            parent.setReadable(false, false)
            parent.setReadable(true, true)
            parent.setWritable(false, false)
            parent.setWritable(true, true)
            parent.setExecutable(false, false)
            parent.setExecutable(true, true)
        }
        val temp = File(parent, "${target.name}.${UUID.randomUUID()}.tmp")
        temp.writeText(text, Charsets.UTF_8)
        runCatching {
            temp.setReadable(false, false)
            temp.setReadable(true, true)
            temp.setWritable(false, false)
            temp.setWritable(true, true)
            temp.setExecutable(false, false)
        }
        if (!temp.renameTo(target)) {
            target.delete()
            temp.renameTo(target)
        }
    }
}
