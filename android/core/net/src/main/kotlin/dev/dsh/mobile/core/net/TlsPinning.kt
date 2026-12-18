package dev.dsh.mobile.core.net

import java.security.KeyStore
import java.security.MessageDigest
import java.security.cert.CertificateException
import java.security.cert.X509Certificate
import java.util.Base64
import java.util.concurrent.atomic.AtomicReference
import javax.net.ssl.SSLContext
import javax.net.ssl.SSLException
import javax.net.ssl.TrustManagerFactory
import javax.net.ssl.X509TrustManager
import okhttp3.OkHttpClient

/**
 * TLS public-key pinning helpers (M2-04).
 *
 * Pins are `sha256/<base64(SPKI)>`, matching OkHttp `CertificatePinner`
 * syntax. The pinned trust manager delegates chain validation to the system
 * trust manager first and then requires the leaf SPKI pin to match; there is
 * no trust-downgrade or fallback path. A mismatch surfaces as an SSL failure
 * that callers treat as offline + re-pair required.
 */
object TlsPinning {
    const val PREFIX = "sha256/"
    const val FAILURE_MESSAGE = "DSH_PIN_MISMATCH"

    /** Normalize hex or `sha256/<base64>` into `sha256/<base64>`, or null. */
    fun normalizePin(raw: String?): String? {
        val text = raw?.trim().orEmpty()
        if (text.isEmpty()) return null
        val base64 = when {
            text.startsWith(PREFIX) -> text.removePrefix(PREFIX)
            text.length == 64 && text.all { it in "0123456789abcdefABCDEF" } ->
                Base64.getEncoder().encodeToString(text.chunked(2).map { it.toInt(16).toByte() }.toByteArray())
            else -> return null
        }
        val bytes = runCatching { Base64.getDecoder().decode(base64) }.getOrNull() ?: return null
        if (bytes.size != 32) return null
        if (Base64.getEncoder().encodeToString(bytes) != base64) return null
        return PREFIX + base64
    }

    /** Compute the normalized SPKI pin from a certificate's public-key bytes. */
    fun pinForPublicKey(encoded: ByteArray): String =
        PREFIX + Base64.getEncoder().encodeToString(
            MessageDigest.getInstance("SHA-256").digest(encoded),
        )

    /** Compute the normalized pin for an X.509 certificate. */
    fun pinFor(certificate: X509Certificate): String = pinForPublicKey(certificate.publicKey.encoded)

    /** Trust manager that records the validated leaf pin for first-use capture. */
    class CapturingTrustManager(private val delegate: X509TrustManager) : X509TrustManager {
        private val captured = AtomicReference<String?>(null)
        val pin: String? get() = captured.get()

        override fun checkServerTrusted(chain: Array<out X509Certificate>?, authType: String?) {
            delegate.checkServerTrusted(chain, authType)
            chain?.firstOrNull()?.let { captured.set(pinFor(it)) }
        }

        override fun checkClientTrusted(chain: Array<out X509Certificate>?, authType: String?) {
            delegate.checkClientTrusted(chain, authType)
        }

        override fun getAcceptedIssuers(): Array<X509Certificate> = delegate.acceptedIssuers
    }

    /** Trust manager requiring the leaf public-key pin; fails closed on mismatch. */
    class PinnedTrustManager(
        private val delegate: X509TrustManager,
        private val expectedPin: String,
    ) : X509TrustManager {
        override fun checkServerTrusted(chain: Array<out X509Certificate>?, authType: String?) {
            delegate.checkServerTrusted(chain, authType)
            val leaf = chain?.firstOrNull() ?: throw CertificateException(FAILURE_MESSAGE)
            val presented = pinFor(leaf)
            if (!MessageDigest.isEqual(presented.toByteArray(), expectedPin.toByteArray())) {
                throw CertificateException(FAILURE_MESSAGE)
            }
        }

        override fun checkClientTrusted(chain: Array<out X509Certificate>?, authType: String?) {
            delegate.checkClientTrusted(chain, authType)
        }

        override fun getAcceptedIssuers(): Array<X509Certificate> = delegate.acceptedIssuers
    }

    private fun systemTrustManager(): X509TrustManager {
        val factory = TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm())
        factory.init(null as KeyStore?)
        return factory.trustManagers.filterIsInstance<X509TrustManager>().firstOrNull()
            ?: throw IllegalStateException("system trust manager unavailable")
    }

    private fun contextWith(manager: X509TrustManager): SSLContext =
        SSLContext.getInstance("TLS").apply { init(null, arrayOf(manager), null) }

    /**
     * Return a client that requires `pin` (no-op when pin is absent/invalid).
     * `delegateTrustManager` lets callers (and TLS simulator tests) supply an
     * explicit chain-validating trust manager; production defaults to the
     * system trust store.
     */
    fun pinnedClient(
        base: OkHttpClient,
        pin: String?,
        delegateTrustManager: X509TrustManager? = null,
    ): OkHttpClient {
        val normalized = normalizePin(pin) ?: return base
        val manager = PinnedTrustManager(delegateTrustManager ?: systemTrustManager(), normalized)
        return base.newBuilder()
            .sslSocketFactory(contextWith(manager).socketFactory, manager)
            .build()
    }

    /** Build a client that captures the server leaf pin during a successful TLS handshake. */
    fun capturingClient(
        base: OkHttpClient,
        delegateTrustManager: X509TrustManager? = null,
    ): Pair<OkHttpClient, CapturingTrustManager> {
        val manager = CapturingTrustManager(delegateTrustManager ?: systemTrustManager())
        val client = base.newBuilder()
            .sslSocketFactory(contextWith(manager).socketFactory, manager)
            .build()
        return client to manager
    }

    /** True when an exception chain indicates pin failure (never a trust downgrade). */
    fun isPinFailure(error: Throwable?): Boolean {
        var current: Throwable? = error
        while (current != null) {
            val message = current.message.orEmpty()
            if (message.contains(FAILURE_MESSAGE)) return true
            current = current.cause
        }
        return false
    }
}
