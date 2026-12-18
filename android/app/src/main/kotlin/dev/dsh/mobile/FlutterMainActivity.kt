package dev.dsh.mobile

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.provider.OpenableColumns
import dev.dsh.mobile.bridge.DshBridge
import dev.dsh.mobile.bridge.PickedAttachment
import dev.dsh.mobile.local.LocalHostService
import dev.dsh.mobile.ui.QrScanActivity
import io.flutter.embedding.android.FlutterActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.MethodChannel

/**
 * Opt-in Flutter host. The Compose activity stays the launcher; this activity is
 * reached from Settings or, when "open links in Flutter" is enabled, from a
 * pairing deep link / session notification.
 */
class FlutterMainActivity : FlutterActivity() {
    private var bridge: DshBridge? = null
    private var flutterEngine: FlutterEngine? = null
    private var pendingScan: ((String?) -> Unit)? = null
    private var pendingPick: ((PickedAttachment?) -> Unit)? = null
    private var pendingSave: ((String?) -> Unit)? = null
    private var pendingSaveBytes: ByteArray = ByteArray(0)
    private var pendingNotification: ((String) -> Unit)? = null
    private var splashGoneSent = false
    private var splashGonePending = false
    private val mainHandler = Handler(Looper.getMainLooper())

    // FlutterActivity extends Activity, not ComponentActivity, so the classic
    // result API is the one available here.
    @Deprecated("Deprecated in Java")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode == PICK_REQUEST) {
            val callback = pendingPick ?: return
            pendingPick = null
            val uri = data?.data
            if (resultCode != RESULT_OK || uri == null) {
                callback(null)
                return
            }
            val mime = contentResolver.getType(uri)
            val name = runCatching {
                contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { cursor ->
                    if (cursor.moveToFirst()) cursor.getString(0) else null
                }
            }.getOrNull()
            Thread {
                val bytes = runCatching { contentResolver.openInputStream(uri)?.use { it.readBytes() } }.getOrNull()
                runOnUiThread {
                    callback(
                        if (bytes == null || bytes.size > MAX_ATTACHMENT_BYTES) {
                            null
                        } else {
                            PickedAttachment(name, mime, bytes)
                        },
                    )
                }
            }.start()
            return
        }
        if (requestCode == SAVE_REQUEST) {
            val callback = pendingSave ?: return
            pendingSave = null
            val bytes = pendingSaveBytes
            pendingSaveBytes = ByteArray(0)
            val uri = data?.data
            if (resultCode != RESULT_OK || uri == null) {
                callback(null)
                return
            }
            Thread {
                val written = runCatching {
                    contentResolver.openOutputStream(uri, "w")?.use { out ->
                        out.write(bytes)
                        out.flush()
                    } ?: error("empty output stream")
                }.isSuccess
                runOnUiThread {
                    callback(if (written) displayName(uri) else null)
                }
            }.start()
            return
        }
        if (requestCode != SCAN_REQUEST) return
        val callback = pendingScan ?: return
        pendingScan = null
        callback(
            if (resultCode == RESULT_OK) {
                data?.getStringExtra(QrScanActivity.EXTRA_RESULT)
            } else {
                null
            },
        )
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // Android 12+ keeps its splash window over the Flutter view until the
        // default exit animation ends, which would swallow the branded start
        // card. Removing the splash as soon as it reports its exit lets Dart
        // start the card's minimum display at the moment it is really visible.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            val splash = splashScreen
            if (savedInstanceState == null && splash != null) {
                splash.setOnExitAnimationListener { provider ->
                    provider.remove()
                    notifySplashGone(0)
                }
            } else {
                notifySplashGone(0)
            }
        }
        deliverDeepLink(intent)
    }

    /** Pre-31 the launch window is replaced by the first Flutter frame. */
    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (hasFocus && Build.VERSION.SDK_INT < Build.VERSION_CODES.S) {
            notifySplashGone(0)
        }
    }

    /**
     * Tells Dart the platform splash is gone. The Dart handler may not be
     * registered yet, so a failed call is retried briefly.
     */
    private fun notifySplashGone(attempt: Int) {
        if (splashGoneSent) return
        val engine = flutterEngine
        if (engine == null) {
            splashGonePending = true
            return
        }
        MethodChannel(engine.dartExecutor.binaryMessenger, BRIDGE_CHANNEL)
            .invokeMethod(
                "systemSplashGone",
                null,
                object : MethodChannel.Result {
                    override fun success(result: Any?) {
                        splashGoneSent = true
                    }

                    override fun error(code: String, message: String?, details: Any?) = retry(attempt)

                    override fun notImplemented() = retry(attempt)
                },
            )
    }

    private fun retry(attempt: Int) {
        if (splashGoneSent || attempt >= SPLASH_RETRIES) return
        mainHandler.postDelayed({ notifySplashGone(attempt + 1) }, SPLASH_RETRY_MS)
    }

    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)
        this.flutterEngine = flutterEngine
        bridge = DshBridge(
            container = (application as DshApp).container,
            messenger = flutterEngine.dartExecutor.binaryMessenger,
            requestScan = ::launchScanner,
            requestPick = ::launchPicker,
            requestSave = ::launchSaver,
            requestNotificationPermission = ::launchNotificationPermission,
        )
        deliverDeepLink(intent)
        if (splashGonePending) notifySplashGone(0)
    }

    override fun cleanUpFlutterEngine(flutterEngine: FlutterEngine) {
        bridge?.dispose()
        bridge = null
        this.flutterEngine = null
        splashGoneSent = false
        splashGonePending = false
        pendingScan = null
        pendingPick = null
        pendingSave?.invoke(null)
        pendingSave = null
        pendingSaveBytes = ByteArray(0)
        pendingNotification?.invoke("cancelled")
        pendingNotification = null
        super.cleanUpFlutterEngine(flutterEngine)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        deliverDeepLink(intent)
    }

    override fun onStart() {
        super.onStart()
        // Mirror the Compose host: visible Flutter content owns the session,
        // and pending cards are on screen again.
        AppVisibility.enter()
        InteractionAlerts.clear(this)
    }

    override fun onResume() {
        super.onResume()
        // Foreground return is the only automatic recovery path for a local
        // engine killed by the system; explicit stop clears the desired config.
        LocalHostService.restartOnForeground(this)
    }

    override fun onStop() {
        AppVisibility.exit()
        (application as DshApp).container.alertNow()
        super.onStop()
    }

    private fun launchScanner(callback: (String?) -> Unit) {
        // One scanner request at a time; a second tap resolves the previous one.
        pendingScan?.invoke(null)
        pendingScan = callback
        startActivityForResult(
            Intent(this, QrScanActivity::class.java),
            SCAN_REQUEST,
        )
    }

    /**
     * Request POST_NOTIFICATIONS at most once, after Flutter reaches `ready`
     * and before the first task completes. Denial never changes connection
     * state and later calls return `previously-denied` without prompting.
     */
    private fun launchNotificationPermission(callback: (String) -> Unit) {
        if (Build.VERSION.SDK_INT < 33) {
            callback("unsupported")
            return
        }
        if (checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) ==
            PackageManager.PERMISSION_GRANTED
        ) {
            callback("granted")
            return
        }
        val prefs = getSharedPreferences("dsh-notifications", MODE_PRIVATE)
        if (prefs.getBoolean("asked", false)) {
            callback("previously-denied")
            return
        }
        pendingNotification?.invoke("cancelled")
        pendingNotification = callback
        prefs.edit().putBoolean("asked", true).apply()
        requestPermissions(
            arrayOf(Manifest.permission.POST_NOTIFICATIONS),
            NOTIFICATION_REQUEST,
        )
    }

    override fun onRequestPermissionsResult(
        requestCode: Int,
        permissions: Array<out String>,
        grantResults: IntArray,
    ) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode != NOTIFICATION_REQUEST) return
        val callback = pendingNotification ?: return
        pendingNotification = null
        val granted = grantResults.isNotEmpty() &&
            grantResults[0] == PackageManager.PERMISSION_GRANTED
        callback(if (granted) "granted" else "denied")
    }

    private fun displayName(uri: android.net.Uri): String? = runCatching {
        contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { cursor ->
            if (cursor.moveToFirst()) cursor.getString(0) else null
        }
    }.getOrNull() ?: uri.lastPathSegment

    private fun launchSaver(
        suggestedName: String,
        mime: String,
        bytes: ByteArray,
        callback: (String?) -> Unit,
    ) {
        pendingSave?.invoke(null)
        pendingSave = callback
        pendingSaveBytes = bytes
        val intent = Intent(Intent.ACTION_CREATE_DOCUMENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            type = mime
            putExtra(Intent.EXTRA_TITLE, suggestedName)
        }
        startActivityForResult(intent, SAVE_REQUEST)
    }

    private fun launchPicker(accept: String, callback: (PickedAttachment?) -> Unit) {
        // One picker at a time; a second request resolves the previous one.
        pendingPick?.invoke(null)
        pendingPick = callback
        val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            type = if (accept == "image") "image/*" else "*/*"
        }
        startActivityForResult(intent, PICK_REQUEST)
    }

    private fun deliverDeepLink(intent: Intent?) {
        val payload = deepLinkOf(intent) ?: return
        bridge?.deliverDeepLink(payload)
    }

    private fun deepLinkOf(intent: Intent?): Map<String, Any?>? {
        val uri = intent?.data?.toString()
        if (uri != null && uri.startsWith("dshpair://")) {
            return linkedMapOf("type" to "pair", "uri" to uri)
        }
        val sessionId = intent?.getStringExtra(StreamService.EXTRA_SESSION_ID)
        val rawTarget = intent?.getStringExtra(EXTRA_TARGET)
        val target = when (rawTarget) {
            "connection", "stability" -> "dock"
            "dock" -> "dock"
            else -> null
        }
        val edition = intent?.getStringExtra(EXTRA_EDITION)?.trim()?.takeIf { it.isNotEmpty() }
        val instanceId = intent?.getStringExtra(EXTRA_INSTANCE_ID)?.trim()?.takeIf { it.isNotEmpty() }
        if (!sessionId.isNullOrBlank()) {
            return linkedMapOf(
                "type" to "session",
                "sessionId" to sessionId,
                "target" to target,
                "edition" to edition,
                "instanceId" to instanceId,
            )
        }
        if (target != null) {
            return linkedMapOf("type" to "session", "target" to target)
        }
        return null
    }

    private companion object {
        const val SCAN_REQUEST = 0x5151
        const val NOTIFICATION_REQUEST = 0x5152
        const val PICK_REQUEST = 0x5153
        const val SAVE_REQUEST = 0x5154
        const val EXTRA_TARGET = "target"
        const val EXTRA_EDITION = "edition"
        const val EXTRA_INSTANCE_ID = "instanceId"
        const val MAX_ATTACHMENT_BYTES = 40 * 1024 * 1024
        const val BRIDGE_CHANNEL = "dev.dsh.mobile/bridge"
        const val SPLASH_RETRIES = 10
        const val SPLASH_RETRY_MS = 200L
    }
}
