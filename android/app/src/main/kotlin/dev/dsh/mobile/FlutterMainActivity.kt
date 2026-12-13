package dev.dsh.mobile

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import android.provider.OpenableColumns
import dev.dsh.mobile.bridge.DshBridge
import dev.dsh.mobile.bridge.PickedAttachment
import dev.dsh.mobile.ui.QrScanActivity
import io.flutter.embedding.android.FlutterActivity
import io.flutter.embedding.engine.FlutterEngine

/**
 * Opt-in Flutter host. The Compose activity stays the launcher; this activity is
 * reached from Settings or, when "open links in Flutter" is enabled, from a
 * pairing deep link / session notification.
 */
class FlutterMainActivity : FlutterActivity() {
    private var bridge: DshBridge? = null
    private var pendingScan: ((String?) -> Unit)? = null
    private var pendingPick: ((PickedAttachment?) -> Unit)? = null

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
        requestNotificationPermission()
        deliverDeepLink(intent)
    }

    /** Flutter-only entry points (deep links / notifications) skip MainActivity. */
    private fun requestNotificationPermission() {
        if (Build.VERSION.SDK_INT < 33) return
        if (checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) ==
            PackageManager.PERMISSION_GRANTED
        ) {
            return
        }
        requestPermissions(
            arrayOf(Manifest.permission.POST_NOTIFICATIONS),
            NOTIFICATION_REQUEST,
        )
    }

    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)
        bridge = DshBridge(
            container = (application as DshApp).container,
            messenger = flutterEngine.dartExecutor.binaryMessenger,
            requestScan = ::launchScanner,
            requestPick = ::launchPicker,
        )
        deliverDeepLink(intent)
    }

    override fun cleanUpFlutterEngine(flutterEngine: FlutterEngine) {
        bridge?.dispose()
        bridge = null
        pendingScan = null
        pendingPick = null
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
        if (!sessionId.isNullOrBlank()) {
            return linkedMapOf("type" to "session", "sessionId" to sessionId)
        }
        return null
    }

    private companion object {
        const val SCAN_REQUEST = 0x5151
        const val NOTIFICATION_REQUEST = 0x5152
        const val PICK_REQUEST = 0x5153
        const val MAX_ATTACHMENT_BYTES = 40 * 1024 * 1024
    }
}
