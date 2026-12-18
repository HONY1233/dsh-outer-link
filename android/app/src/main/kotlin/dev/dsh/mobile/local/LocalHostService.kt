package dev.dsh.mobile.local

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import android.os.Process
import android.system.Os
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import dev.dsh.mobile.engine.EngineReady
import dev.dsh.mobile.engine.EngineStartResult
import dev.dsh.mobile.engine.NativeNodeEngine
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.io.File
import java.io.IOException
import java.util.UUID

/**
 * `:bg` foreground service for the local Host edition (M4-02).
 *
 * It exists in its own process, requires explicit `DSH_HOME` / `DSH_CORDIS_CONFIG`
 * / `DSH_SESSION_ROOT` extras, verifies the bundled closure + self-signed
 * companion + rootfs hash, starts the embedded Node 24 engine, captures its
 * stdout launch token in memory, consumes it with one official `GET /connect`
 * API-peer exchange, and verifies the resulting API Cookie against `host.describe`. The launch
 * token is never persisted or logged. Failures stop closed with a code-only
 * error and never report a running engine that did not start.
 */
class LocalHostService : Service() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val json = Json { ignoreUnknownKeys = true }
    @Volatile private var reportedRunning = false
    @Volatile private var starting = false
    @Volatile private var engineStarted = false

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (starting || reportedRunning || engineStarted) return START_NOT_STICKY
        starting = true
        ensureChannel(this)
        val requestedPort = intent?.getIntExtra(EXTRA_PORT, DEFAULT_PORT) ?: DEFAULT_PORT
        recordStarting(requestedPort)
        ServiceCompat.startForeground(
            this,
            NOTIFICATION_ID,
            buildNotification(this, "正在启动本地引擎…"),
            if (Build.VERSION.SDK_INT >= 29) ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC else 0,
        )
        scope.launch {
            val failure = try {
                launchEngine(intent)
            } catch (_: Exception) {
                Failure(LocalEngineCodes.LAUNCHER_UNAVAILABLE, "本地引擎启动异常")
            }
            starting = false
            if (failure != null) {
                recordFailure(failure.code, failure.detail)
                stopSelf()
            }
        }
        // LMK / force stop is restarted only by an explicit user action or foreground return.
        return START_NOT_STICKY
    }

    override fun onDestroy() {
        val killProcessAfterStop = engineStarted || reportedRunning
        if (reportedRunning) recordStopped()
        scope.cancel()
        ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
        super.onDestroy()
        // The Node runtime runs inside this dedicated `:bg` process with no
        // external shutdown handle. Stop it with the service so a later
        // restart creates a clean engine instead of a second instance.
        if (killProcessAfterStop) Process.killProcess(Process.myPid())
    }

    private data class Failure(val code: String, val detail: String)

    private fun launchEngine(intent: Intent?): Failure? {
        val env = mapOf(
            "DSH_HOME" to intent?.getStringExtra(EXTRA_DSH_HOME),
            "DSH_CORDIS_CONFIG" to intent?.getStringExtra(EXTRA_DSH_CORDIS_CONFIG),
            "DSH_SESSION_ROOT" to intent?.getStringExtra(EXTRA_DSH_SESSION_ROOT),
            "DSH_CWD" to intent?.getStringExtra(EXTRA_DSH_CWD),
        )
        when (val checked = validateLocalEnvironment(env)) {
            is LocalEditionResult.Failed -> return Failure(
                checked.code,
                if (checked.missing.isEmpty()) "本地环境配置无效" else "缺少 ${checked.missing.joinToString(", ")}",
            )
            is LocalEditionResult.Ok -> Unit
        }
        val port = intent?.getIntExtra(EXTRA_PORT, DEFAULT_PORT) ?: DEFAULT_PORT
        if (port !in 1..65535) {
            return Failure(LocalEditionCodes.PORT_CONFLICT, "本地引擎端口无效")
        }
        when (val desired = LocalHostRuntime.writeDesired(this, env, port)) {
            is LocalEditionResult.Failed -> return Failure(desired.code, "本地引擎配置无效")
            is LocalEditionResult.Ok -> Unit
        }
        val closure = try {
            val raw = assets.open(CLOSURE_ASSET).bufferedReader().use { it.readText() }
            json.decodeFromString(LocalEngineClosure.serializer(), raw)
        } catch (error: IOException) {
            return Failure(LocalEditionCodes.ENGINE_MISSING, "缺少 $CLOSURE_ASSET")
        } catch (error: Exception) {
            return Failure(LocalEditionCodes.ENGINE_INVALID, "本地引擎闭包清单无法解析")
        }
        when (val checked = validateEngineClosure(closure)) {
            is LocalEditionResult.Failed -> return Failure(
                checked.code,
                if (checked.missing.isEmpty()) "本地引擎闭包无效" else "本地引擎闭包缺少 ${checked.missing.joinToString(", ")}",
            )
            is LocalEditionResult.Ok -> Unit
        }
        val companionPath = closure.companions.firstOrNull { it.endsWith("companion.json") }
            ?: return Failure(LocalEngineCodes.COMPANION_INVALID, "本地引擎缺少自签名伴生件")
        val missing = (listOf(closure.rootfsBundle, companionPath) + closure.companions)
            .distinct()
            .filter { path -> runCatching { assets.open(path).use { } }.isFailure }
        if (missing.isNotEmpty()) {
            return Failure(LocalEditionCodes.ENGINE_MISSING, "缺少本地引擎伴生件：${missing.joinToString(", ")}")
        }
        val companionRaw = runCatching {
            assets.open(companionPath).bufferedReader().use { it.readText() }
        }.getOrNull() ?: return Failure(LocalEngineCodes.COMPANION_INVALID, "本地引擎伴生件无法读取")
        val companion = when (val verified = verifyCompanion(companionRaw, closure)) {
            is LocalEditionResult.Failed -> return Failure(verified.code, "本地引擎伴生件签名或内容校验失败")
            is LocalEditionResult.Ok -> verified.value
        }
        val bundleBytes = runCatching { assets.open(closure.rootfsBundle).use { it.readBytes() } }.getOrNull()
            ?: return Failure(LocalEditionCodes.ENGINE_MISSING, "缺少 ${closure.rootfsBundle}")
        val rootfsDest = File(filesDir, "local-engine/${closure.releaseId}/rootfs")
        val rootfs = when (val extracted = extractRootfsBundle(bundleBytes, rootfsDest, closure, companion)) {
            is LocalEditionResult.Failed -> return Failure(extracted.code, "本地引擎 rootfs 闭包校验失败")
            is LocalEditionResult.Ok -> extracted.value
        }
        when (val prepared = prepareLocalEngineDirectories(env, filesDir, assets)) {
            is LocalEditionResult.Failed -> return Failure(prepared.code, "本地引擎配置目录无效")
            is LocalEditionResult.Ok -> Unit
        }
        val instanceId = instanceIdFile().let { file ->
            if (file.isFile) {
                file.readText(Charsets.UTF_8).trim()
            } else {
                val generated = UUID.randomUUID().toString()
                file.parentFile?.mkdirs()
                file.writeText(generated, Charsets.UTF_8)
                runCatching {
                    file.setReadable(false, false)
                    file.setReadable(true, true)
                    file.setWritable(false, false)
                    file.setWritable(true, true)
                }
                generated
            }
        }
        if (instanceId.isEmpty()) return Failure(LocalEditionCodes.CONFIG_INVALID, "本地实例标识无效")

        val tmpDir = File(cacheDir, "local-engine-tmp").apply { mkdirs() }
        val environment = (validateLocalEnvironment(env) as LocalEditionResult.Ok).value
        try {
            Os.setenv("HOME", filesDir.absolutePath, true)
            Os.setenv("TMPDIR", tmpDir.absolutePath, true)
            Os.setenv("DSH_HOME", environment.dshHome, true)
            Os.setenv("DSH_CORDIS_CONFIG", environment.cordisConfig, true)
            Os.setenv("DSH_SESSION_ROOT", environment.sessionRoot, true)
            Os.setenv("DSH_CWD", environment.cwd, true)
            Os.setenv("DSH_ENGINE_PORT", port.toString(), true)
            Os.setenv("DSH_INSTANCE_ID", instanceId, true)
            Os.setenv("DSH_RUNTIME_CLOSURE_HASH", closure.runtimeClosureHash, true)
            Os.setenv("DSH_RELEASE_ID", closure.releaseId, true)
            Os.setenv("NODE_OPTIONS", "--max-old-space-size-percentage=25", true)
        } catch (_: Exception) {
            return Failure(LocalEditionCodes.CONFIG_INVALID, "无法注入本地引擎环境变量")
        }

        val mainScript = File(rootfs, "main.js")
        if (!mainScript.isFile) return Failure(LocalEngineCodes.ROOTFS_INVALID, "本地引擎入口缺失")
        when (val started = NativeNodeEngine.start(arrayOf("node", mainScript.absolutePath), rootfs.absolutePath)) {
            is EngineStartResult.Failed -> return Failure(started.code, "本地引擎启动器不可用")
            is EngineStartResult.Started -> engineStarted = true
        }
        val ready: EngineReady = when (val awaited = LocalEngineReadiness.await(port)) {
            is LocalEditionResult.Failed -> return Failure(awaited.code, "本地引擎启动超时或失败")
            is LocalEditionResult.Ok -> awaited.value
        }
        val exchanged = LocalEngineExchange.consume(port, ready.launchToken)
        // ready.launchToken goes out of scope here; it is never stored or logged.
        if (!exchanged.ok) {
            return Failure(exchanged.code, "启动令牌单跳兑换失败")
        }
        val capabilities = when (val verified = LocalEngineExchange.verifyCapabilities(port)) {
            is LocalEditionResult.Failed -> return Failure(verified.code, "本地引擎能力输出校验失败")
            is LocalEditionResult.Ok -> verified.value
        }
        recordRunning(port, closure, ready, capabilities, instanceId)
        watchEngineExit()
        return null
    }

    private fun watchEngineExit() {
        scope.launch {
            while (isActive) {
                delay(500)
                if (NativeNodeEngine.lastExitCode() != null) {
                    recordFailure("local-engine-exited", "本地引擎已退出")
                    LocalHostRuntime.clearDesired(this@LocalHostService)
                    stopSelf()
                    break
                }
            }
        }
    }

    private fun instanceIdFile(): File = File(filesDir, "local-engine/instance-id")

    private fun recordStarting(port: Int) {
        val now = System.currentTimeMillis()
        LocalHostRuntime.writeStatus(
            this,
            buildJsonObject {
                put("running", false)
                put("starting", true)
                put("pid", Process.myPid())
                put("port", port)
                put("lastCheckedAt", now)
            },
        )
    }

    private fun recordRunning(
        port: Int,
        closure: LocalEngineClosure,
        ready: EngineReady,
        capabilities: LocalCapabilitiesSummary,
        instanceId: String,
    ) {
        reportedRunning = true
        getSharedPreferences(PREFS, MODE_PRIVATE).edit()
            .putBoolean("running", true)
            .putInt("port", port)
            .putString("releaseId", closure.releaseId)
            .putString("runtimeClosureHash", closure.runtimeClosureHash)
            .putString("nodeVersion", ready.node)
            .putLong("lastStartedAt", System.currentTimeMillis())
            .putString("lastErrorCode", "")
            .putString("lastErrorDetail", "")
            .commit()
        LocalHostRuntime.writeStatus(
            this,
            buildJsonObject {
                put("running", true)
                put("starting", false)
                put("pid", Process.myPid())
                put("port", port)
                put("releaseId", closure.releaseId)
                put("runtimeClosureHash", closure.runtimeClosureHash)
                put("nodeVersion", ready.node)
                put("edition", capabilities.edition)
                put("instanceId", instanceId)
                put("lineCount", capabilities.lineCount)
                put("linesRevision", capabilities.linesRevision)
                put("lastStartedAt", System.currentTimeMillis())
                put("lastErrorCode", "")
                put("lastErrorDetail", "")
            },
        )
    }

    private fun recordStopped() {
        reportedRunning = false
        val now = System.currentTimeMillis()
        getSharedPreferences(PREFS, MODE_PRIVATE).edit()
            .putBoolean("running", false)
            .putString("lastErrorCode", "")
            .putString("lastErrorDetail", "")
            .putLong("lastCheckedAt", now)
            .commit()
        LocalHostRuntime.writeStatus(
            this,
            buildJsonObject {
                put("running", false)
                put("starting", false)
                put("pid", 0)
                put("lastErrorCode", "")
                put("lastErrorDetail", "")
                put("lastCheckedAt", now)
            },
        )
    }

    private fun recordFailure(code: String, detail: String) {
        reportedRunning = false
        LocalHostRuntime.clearDesired(this)
        val now = System.currentTimeMillis()
        getSharedPreferences(PREFS, MODE_PRIVATE).edit()
            .putBoolean("running", false)
            .putString("lastErrorCode", code)
            .putString("lastErrorDetail", detail)
            .putLong("lastCheckedAt", now)
            .commit()
        LocalHostRuntime.writeStatus(
            this,
            buildJsonObject {
                put("running", false)
                put("starting", false)
                put("pid", 0)
                put("lastErrorCode", code)
                put("lastErrorDetail", detail)
                put("lastCheckedAt", now)
            },
        )
    }

    private fun ensureChannel(context: Context) {
        val manager = context.getSystemService(NotificationManager::class.java)
        if (manager.getNotificationChannel(CHANNEL_ID) != null) return
        manager.createNotificationChannel(
            NotificationChannel(CHANNEL_ID, "本地 Host 引擎", NotificationManager.IMPORTANCE_LOW).apply {
                description = "本地 edition 引擎生命周期"
                setShowBadge(false)
            },
        )
    }

    private fun buildNotification(context: Context, text: String): Notification =
        NotificationCompat.Builder(context, CHANNEL_ID)
            .setSmallIcon(android.R.drawable.stat_notify_sync)
            .setContentTitle("本地 Host 引擎")
            .setContentText(text)
            .setOngoing(true)
            .setSilent(true)
            .setCategory(NotificationCompat.CATEGORY_SERVICE)
            .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
            .build()

    companion object {
        const val EXTRA_DSH_HOME = "DSH_HOME"
        const val EXTRA_DSH_CORDIS_CONFIG = "DSH_CORDIS_CONFIG"
        const val EXTRA_DSH_SESSION_ROOT = "DSH_SESSION_ROOT"
        const val EXTRA_DSH_CWD = "DSH_CWD"
        const val EXTRA_PORT = "port"
        const val DEFAULT_PORT = 43123
        const val CLOSURE_ASSET = "local-engine/closure.json"
        const val PREFS = "dsh-local-host"
        private const val CHANNEL_ID = "dsh-local-host"
        private const val NOTIFICATION_ID = 42

        /** Start requires an explicit environment map; missing keys fail closed in `:bg`. */
        fun start(context: Context, env: Map<String, String>, port: Int = DEFAULT_PORT) {
            val intent = Intent(context, LocalHostService::class.java)
                .putExtra(EXTRA_DSH_HOME, env["DSH_HOME"])
                .putExtra(EXTRA_DSH_CORDIS_CONFIG, env["DSH_CORDIS_CONFIG"])
                .putExtra(EXTRA_DSH_SESSION_ROOT, env["DSH_SESSION_ROOT"])
                .putExtra(EXTRA_DSH_CWD, env["DSH_CWD"])
                .putExtra(EXTRA_PORT, port)
            context.startForegroundService(intent)
        }

        fun stop(context: Context) {
            LocalHostRuntime.clearDesired(context)
            context.stopService(Intent(context, LocalHostService::class.java))
        }

        /**
         * Foreground-return recovery: restart only a previously validated
         * local engine whose process is gone; explicit stop clears the desired
         * config so it is not resurrected.
         */
        fun restartOnForeground(context: Context): Boolean =
            LocalHostRuntime.restartOnForeground(context)
    }
}
