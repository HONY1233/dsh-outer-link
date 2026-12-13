package dev.dsh.mobile

import android.content.Context

/**
 * User-facing UI preferences.
 *
 * Flutter is the only frontend: the launcher, pairing links and notifications
 * all land in [FlutterMainActivity]. The native Compose screens are no longer
 * reachable from the app.
 */
object UiPrefs {
    private const val FILE = "dsh-ui"
    private const val KEY_GLASS = "glass_strength"
    const val GLASS_FULL = "full"
    const val GLASS_OVERLAYS = "overlays"
    const val GLASS_OFF = "off"

    /** Liquid-glass intensity for the Flutter frontend. */
    fun glassStrength(context: Context): String {
        val value = prefs(context).getString(KEY_GLASS, GLASS_FULL)
        return when (value) {
            GLASS_OVERLAYS, GLASS_OFF -> value
            else -> GLASS_FULL
        }
    }

    fun setGlassStrength(context: Context, value: String) {
        val normalized = when (value) {
            GLASS_OVERLAYS, GLASS_OFF -> value
            else -> GLASS_FULL
        }
        prefs(context).edit().putString(KEY_GLASS, normalized).apply()
    }

    /** Activity that handles a session notification / deep link. */
    fun target(@Suppress("UNUSED_PARAMETER") context: Context): Class<*> =
        FlutterMainActivity::class.java

    private fun prefs(context: Context) =
        context.getSharedPreferences(FILE, Context.MODE_PRIVATE)
}
