package dev.dsh.mobile.ui

import java.net.URI

/**
 * URL rules for the experimental desktop Web UI viewer.
 *
 * The console is only ever loaded from the owner-configured origin; links that
 * leave it are blocked instead of opening arbitrary pages with the owner's
 * browser session.
 */
object WebPanelPolicy {
    fun isValid(raw: String): Boolean {
        val uri = runCatching { URI(raw) }.getOrNull() ?: return false
        val scheme = uri.scheme?.lowercase() ?: return false
        if (scheme != "http" && scheme != "https") return false
        return !uri.host.isNullOrEmpty()
    }

    fun sameOrigin(a: URI, b: URI): Boolean =
        a.scheme.equals(b.scheme, ignoreCase = true) &&
            a.host.equals(b.host, ignoreCase = true) &&
            port(a) == port(b)

    fun isCleartext(raw: String): Boolean = raw.startsWith("http://", ignoreCase = true)

    fun isLoopback(uri: URI): Boolean =
        uri.host in setOf("127.0.0.1", "localhost", "::1", "[::1]")

    private fun port(uri: URI): Int {
        if (uri.port != -1) return uri.port
        return when (uri.scheme?.lowercase()) {
            "https" -> 443
            "http" -> 80
            else -> -1
        }
    }
}
