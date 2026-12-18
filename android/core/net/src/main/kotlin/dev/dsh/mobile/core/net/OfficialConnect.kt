package dev.dsh.mobile.core.net

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.OkHttpClient
import okhttp3.Request
import java.io.IOException
import java.util.concurrent.TimeUnit

/** Failure from the official `/connect` launch-token exchange. */
class OfficialConnectException(val code: String, override val message: String) : IOException(message)

/** Authority-scoped API session returned by the official `/connect` exchange. */
data class OfficialApiSession(
    /** Cookie pair (`name=value`) for subsequent `/api/` and downlink requests. Never log. */
    val cookie: String,
    /** Cookie name; deterministic for the host authority. */
    val cookieName: String,
    /** Interaction role declared on this API peer (`answer` or `none`). */
    val interactions: String,
    /** Relative WebSocket mux target advertised by the host. */
    val muxLocation: String,
)

/**
 * Official API-peer handshake (M2-01):
 *
 * `GET {base}/connect?token=…&interactions=…` with redirects disabled. The host
 * validates the per-process launch token and authority, returns `302` with
 * `Location: ./api/remote.mux`, and sets an authority-bound host-only cookie
 * (HttpOnly, SameSite=Strict, Path=/ or basePath, 30-day Max-Age, Secure only
 * over TLS). The launch token is never logged or persisted; the cookie is
 * returned to the caller in memory.
 */
object OfficialConnect {
    const val CONNECT_PATH = "/connect"
    const val INTERACTIONS_ANSWER = "answer"
    const val INTERACTIONS_NONE = "none"
    const val MUX_LOCATION = "./api/remote.mux"

    private val json = Json { ignoreUnknownKeys = true }

    /**
     * Redeem a launch token for an API session cookie.
     * @param baseUrl clean host origin (optionally carrying a basePath).
     * @param launchToken per-process launch token; blank input fails closed.
     * @param interactions `answer` or `none`; anything else fails closed.
     * @param timeoutMs connect/read/write timeout for the exchange.
     * @param baseClient optional client (for example a pinned TLS client).
     */
    fun connect(
        baseUrl: String,
        launchToken: String,
        interactions: String = INTERACTIONS_NONE,
        timeoutMs: Int = 5000,
        baseClient: OkHttpClient = DshApi.defaultClient(),
    ): OfficialApiSession {
        if (launchToken.isBlank()) throw OfficialConnectException("invalid-argument", "missing launch token")
        if (interactions != INTERACTIONS_ANSWER && interactions != INTERACTIONS_NONE) {
            throw OfficialConnectException("invalid-argument", "interactions must be answer or none")
        }
        if (timeoutMs <= 0) throw OfficialConnectException("invalid-argument", "timeout must be positive")
        val origin = parseOrigin(baseUrl)
        val basePath = origin.encodedPath.trimEnd('/')
        val expectedCookiePath = if (basePath.isEmpty()) "/" else basePath
        val connectUrl = origin.newBuilder()
            .encodedPath(if (basePath.isEmpty()) CONNECT_PATH else "$basePath$CONNECT_PATH")
            .query(null)
            .addQueryParameter("token", launchToken)
            .addQueryParameter("interactions", interactions)
            .build()
        val client = baseClient.newBuilder()
            .followRedirects(false)
            .followSslRedirects(false)
            .connectTimeout(timeoutMs.toLong(), TimeUnit.MILLISECONDS)
            .readTimeout(timeoutMs.toLong(), TimeUnit.MILLISECONDS)
            .writeTimeout(timeoutMs.toLong(), TimeUnit.MILLISECONDS)
            .build()
        val response = try {
            client.newCall(Request.Builder().url(connectUrl).get().build()).execute()
        } catch (error: IOException) {
            throw OfficialConnectException("connect-failed", "connect request failed")
        }
        return response.use {
            if (it.code != 302) {
                val body = it.body?.string().orEmpty()
                val code = when (it.code) {
                    400 -> "bad-request"
                    401 -> "UNAUTHORIZED"
                    else -> "connect-failed"
                }
                val hostCode = runCatching {
                    json.parseToJsonElement(body).jsonObject["error"]?.jsonObject?.get("code")?.jsonPrimitive?.content
                }.getOrNull()
                throw OfficialConnectException(code, "connect failed with status ${it.code}" + if (hostCode != null) " ($hostCode)" else "")
            }
            val location = it.header("Location")
            if (location != MUX_LOCATION) {
                throw OfficialConnectException("connect-failed", "connect returned unexpected mux location")
            }
            val setCookies = it.headers("Set-Cookie")
            if (setCookies.size != 1) {
                throw OfficialConnectException("invalid-cookie", "connect must set exactly one cookie")
            }
            val session = validateCookie(
                setCookie = setCookies.single(),
                expectedPath = expectedCookiePath,
                secure = origin.isHttps,
                interactions = interactions,
            )
            session
        }
    }

    /** Clean API endpoint (`{base}/api/`) for an origin that may include a basePath. */
    fun apiUrl(baseUrl: String): String {
        val origin = parseOrigin(baseUrl)
        val basePath = origin.encodedPath.trimEnd('/')
        return origin.newBuilder().encodedPath("$basePath/api/").query(null).build().toString()
    }

    /** Clean mux WebSocket URL (`ws(s)://{base}/api/remote.mux`) for an origin. */
    fun muxUrl(baseUrl: String): String {
        val origin = parseOrigin(baseUrl)
        val basePath = origin.encodedPath.trimEnd('/')
        val path = origin.newBuilder()
            .encodedPath("$basePath/api/remote.mux")
            .query(null)
            .build()
            .toString()
            .substringAfter("://")
        return (if (origin.isHttps) "wss://" else "ws://") + path
    }

    private fun parseOrigin(baseUrl: String): HttpUrl {
        val parsed = runCatching { baseUrl.trim().toHttpUrl() }.getOrNull()
            ?: throw OfficialConnectException("invalid-argument", "invalid host URL")
        if (parsed.scheme != "http" && parsed.scheme != "https") {
            throw OfficialConnectException("invalid-argument", "unsupported host scheme")
        }
        if (parsed.username.isNotEmpty() || parsed.password.isNotEmpty()) {
            throw OfficialConnectException("invalid-argument", "host URL must not embed credentials")
        }
        if (parsed.query != null || parsed.fragment != null) {
            throw OfficialConnectException("invalid-argument", "host URL must not carry query or fragment")
        }
        return parsed
    }

    private fun validateCookie(
        setCookie: String,
        expectedPath: String,
        secure: Boolean,
        interactions: String,
    ): OfficialApiSession {
        val parts = setCookie.split(';').map { it.trim() }.filter { it.isNotEmpty() }
        if (parts.isEmpty()) throw OfficialConnectException("invalid-cookie", "empty Set-Cookie")
        val pair = parts.first()
        val at = pair.indexOf('=')
        if (at <= 0) throw OfficialConnectException("invalid-cookie", "malformed session cookie")
        val name = pair.substring(0, at).trim()
        val value = pair.substring(at + 1).trim()
        if (!name.startsWith("dsh_session_") || value.isEmpty() || !value.contains('.')) {
            throw OfficialConnectException("invalid-cookie", "unexpected session cookie shape")
        }
        var httpOnly = false
        var sameSiteStrict = false
        var cookiePath: String? = null
        var maxAge: Long? = null
        var secureFlag = false
        for (attribute in parts.drop(1)) {
            val lower = attribute.lowercase()
            when {
                lower == "httponly" -> httpOnly = true
                lower == "secure" -> secureFlag = true
                lower.startsWith("samesite=") -> sameSiteStrict = lower.substringAfter("samesite=").trim() == "strict"
                lower.startsWith("path=") -> cookiePath = attribute.substring(5).trim()
                lower.startsWith("max-age=") -> maxAge = attribute.substring(8).trim().toLongOrNull()
                lower.startsWith("domain=") -> throw OfficialConnectException("invalid-cookie", "cookie must be host-only")
            }
        }
        if (!httpOnly || !sameSiteStrict) {
            throw OfficialConnectException("invalid-cookie", "cookie must be HttpOnly and SameSite=Strict")
        }
        if (cookiePath != expectedPath) {
            throw OfficialConnectException("invalid-cookie", "cookie path does not match host base path")
        }
        if (maxAge == null || maxAge <= 0) {
            throw OfficialConnectException("invalid-cookie", "cookie max age is missing or invalid")
        }
        if (secure != secureFlag) {
            throw OfficialConnectException("invalid-cookie", if (secure) "TLS cookie must set Secure" else "loopback HTTP cookie must not set Secure")
        }
        return OfficialApiSession(pair, name, interactions, MUX_LOCATION)
    }
}
