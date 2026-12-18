package dev.dsh.mobile

import android.content.Context
import android.content.Intent
import android.net.ConnectivityManager
import android.net.Network
import android.net.Uri
import dev.dsh.mobile.core.net.DshApi
import dev.dsh.mobile.core.net.P2pClient
import dev.dsh.mobile.core.tailnet.TailnetClient
import dev.dsh.mobile.data.CredentialStore
import dev.dsh.mobile.data.LanDiscovery
import dev.dsh.mobile.data.ConversationState
import dev.dsh.mobile.data.OpenSessionStore
import dev.dsh.mobile.data.SessionRepository
import dev.dsh.mobile.ui.WebPanelActivity
import dev.dsh.mobile.ui.WebPanelPolicy
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import java.io.File

/** One object graph for the whole process. */
class AppContainer(context: Context) {
    private val appContext = context.applicationContext
    val versionName: String = BuildConfig.VERSION_NAME
    val versionCode: Long = BuildConfig.VERSION_CODE.toLong()
    private val legalDocs = mapOf(
        "LICENSE" to "legal/LICENSE",
        "THIRD_PARTY_NOTICES.md" to "legal/THIRD_PARTY_NOTICES.md",
        "NODE_LICENSE" to "legal/LICENSE.node.txt",
    )
    private val api = DshApi()
    private val p2p = P2pClient(appContext)
    private val tailnet = TailnetClient(appContext)
    private val credentials = CredentialStore(appContext)
    private val openSessions = OpenSessionStore(appContext)
    val repository = SessionRepository(api, credentials, p2p, tailnet, openSessions, appContext).also { it.start() }
    private var streamKey: Pair<String, String>? = null

    /**
     * Mirrors new pending interactions into notifications. This lives outside the
     * activity because the stream keeps running while the UI is stopped (the
     * foreground service holds the process), and stop is exactly when the alert
     * matters.
     */
    private val alerts = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)

    init {
        alerts.launch {
            var lastKey: Pair<String?, List<String>>? = null
            var lastSession: ConversationState? = null
            repository.state.collect { state ->
                val session = state.session
                val key = session?.sessionId to (session?.pending?.map { it.rpcId } ?: emptyList())
                if (key != lastKey) {
                    lastKey = key
                    if (session == null) InteractionAlerts.clear(appContext)
                    else InteractionAlerts.sync(appContext, session, AppVisibility.isForeground)
                }
                TaskCompletionAlerts.sync(
                    appContext,
                    lastSession,
                    session,
                    AppVisibility.isForeground,
                )
                lastSession = session
            }
        }
        // Wi-Fi/cellular changes invalidate LAN and tunnel origins alike.
        runCatching {
            appContext.getSystemService(ConnectivityManager::class.java)
                ?.registerDefaultNetworkCallback(
                    object : ConnectivityManager.NetworkCallback() {
                        override fun onAvailable(network: Network) {
                            repository.onNetworkAvailable()
                        }
                    },
                )
        }
    }

    /** Re-raise whatever is still pending once the last activity goes away. */
    fun alertNow() {
        val session = repository.state.value.session
        if (session == null) InteractionAlerts.clear(appContext)
        else InteractionAlerts.sync(appContext, session, foreground = false)
    }

    /** Persisted local-edition instance id written by `LocalHostService`; never a secret. */
    fun localInstanceId(): String? = runCatching {
        File(appContext.filesDir, "local-engine/instance-id").readText(Charsets.UTF_8).trim()
    }.getOrNull()?.takeIf { it.matches(Regex("[A-Za-z0-9_.-]{1,128}")) }

    /** Reads a bundled legal document; null for anything outside the allowlist. */
    fun readLegalDoc(name: String): String? {
        val path = legalDocs[name] ?: return null
        return runCatching {
            appContext.assets.open(path).bufferedReader().use { it.readText() }
        }.getOrNull()
    }

    /**
     * Keep the foreground service aligned with whichever UI owns the session.
     * Both Compose and Flutter call into the same repository; this only avoids
     * starting the service again for every streamed revision.
     */
    fun syncStreamService(session: ConversationState?) {
        if (session == null) {
            if (streamKey != null) {
                StreamService.stop(appContext)
                streamKey = null
            }
            return
        }
        val next = session.sessionId to session.title
        if (next == streamKey) return
        StreamService.start(appContext, session.sessionId, session.title)
        streamKey = next
    }

    fun createLanDiscovery(): LanDiscovery = LanDiscovery(appContext)

    fun glassStrength(): String = UiPrefs.glassStrength(appContext)

    fun setGlassStrength(value: String) = UiPrefs.setGlassStrength(appContext, value)

    /** Open an http(s) link from Markdown; other schemes are rejected. */
    fun openUrl(url: String): Boolean {
        if (!url.startsWith("http://") && !url.startsWith("https://")) return false
        return runCatching {
            appContext.startActivity(
                Intent(Intent.ACTION_VIEW, Uri.parse(url))
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
            )
            true
        }.getOrDefault(false)
    }

    /** Launch the opt-in desktop Web UI viewer, only for a validated origin. */
    fun openWebPanel(url: String): Boolean {
        if (!WebPanelPolicy.isValid(url)) return false
        return runCatching {
            appContext.startActivity(
                Intent(appContext, WebPanelActivity::class.java)
                    .putExtra(WebPanelActivity.EXTRA_URL, url)
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
            )
            true
        }.getOrDefault(false)
    }

    /**
     * Hand one presented deliverable to a document viewer.
     *
     * The bytes are written to the app cache only (never shared storage) and
     * exposed through the single-purpose FileProvider path.
     */
    fun openDeliverable(name: String, mediaType: String, bytes: ByteArray): Boolean {
        val safe = name.replace(Regex("[^A-Za-z0-9._-]"), "_").take(96).ifBlank { "file" }
        val dir = java.io.File(appContext.cacheDir, "deliverables").apply { mkdirs() }
        val file = java.io.File(dir, safe)
        file.writeBytes(bytes)
        val uri = androidx.core.content.FileProvider.getUriForFile(
            appContext,
            "${appContext.packageName}.fileprovider",
            file,
        )
        val type = mediaType.ifBlank { "application/octet-stream" }
        return runCatching {
            appContext.startActivity(
                Intent(Intent.ACTION_VIEW)
                    .setDataAndType(uri, type)
                    .addFlags(
                        Intent.FLAG_GRANT_READ_URI_PERMISSION or
                            Intent.FLAG_ACTIVITY_NEW_TASK,
                    ),
            )
            true
        }.getOrDefault(false)
    }
}
