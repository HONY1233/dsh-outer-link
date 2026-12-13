package dev.dsh.mobile.data

import android.content.Context

/**
 * Remembers which conversation was open, so a process restart (including a
 * foreground service relaunch after the app was killed) reopens it instead of
 * dropping the user on the session list.
 */
class OpenSessionStore(context: Context) {
    private val prefs = context.getSharedPreferences("dsh-open-session", Context.MODE_PRIVATE)

    data class Open(val deviceId: String, val sessionId: String, val title: String)

    fun save(deviceId: String, sessionId: String, title: String) {
        prefs.edit()
            .putString(KEY_DEVICE, deviceId)
            .putString(KEY_SESSION, sessionId)
            .putString(KEY_TITLE, title)
            .apply()
    }

    fun load(): Open? {
        val deviceId = prefs.getString(KEY_DEVICE, null) ?: return null
        val sessionId = prefs.getString(KEY_SESSION, null) ?: return null
        return Open(deviceId, sessionId, prefs.getString(KEY_TITLE, null).orEmpty())
    }

    fun clear() {
        prefs.edit().clear().apply()
    }

    private companion object {
        const val KEY_DEVICE = "deviceId"
        const val KEY_SESSION = "sessionId"
        const val KEY_TITLE = "title"
    }
}
