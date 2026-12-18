package dev.dsh.mobile.core.net

import java.math.BigInteger
import java.security.PublicKey
import java.security.cert.CertificateException
import java.security.cert.X509Certificate
import java.util.Date
import javax.net.ssl.X509TrustManager
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test

class TlsPinningTest {
    private val pinBytes = ByteArray(32) { it.toByte() }
    private val pin = TlsPinning.pinForPublicKey(pinBytes)

    private class FakeCert(private val key: PublicKey) : X509Certificate() {
        override fun checkValidity() = Unit
        override fun checkValidity(date: Date?) = Unit
        override fun getVersion(): Int = 3
        override fun getSerialNumber(): BigInteger = BigInteger.ONE
        override fun getIssuerDN() = null
        override fun getSubjectDN() = null
        override fun getNotBefore(): Date = Date(0)
        override fun getNotAfter(): Date = Date(Long.MAX_VALUE)
        override fun getTBSCertificate(): ByteArray = ByteArray(0)
        override fun getSignature(): ByteArray = ByteArray(0)
        override fun getSigAlgName(): String = "none"
        override fun getSigAlgOID(): String = "none"
        override fun getSigAlgParams(): ByteArray? = null
        override fun getIssuerUniqueID(): BooleanArray? = null
        override fun getSubjectUniqueID(): BooleanArray? = null
        override fun getKeyUsage(): BooleanArray? = null
        override fun getBasicConstraints(): Int = -1
        override fun hasUnsupportedCriticalExtension(): Boolean = false
        override fun getExtensionValue(oid: String?): ByteArray? = null
        override fun getCriticalExtensionOIDs(): MutableSet<String>? = null
        override fun getNonCriticalExtensionOIDs(): MutableSet<String>? = null
        override fun getEncoded(): ByteArray = ByteArray(0)
        override fun verify(key: PublicKey?) = Unit
        override fun verify(key: PublicKey?, sigProvider: String?) = Unit
        override fun toString(): String = "FakeCert"
        override fun getPublicKey(): PublicKey = key
    }

    private fun fakePublicKey(encoded: ByteArray): PublicKey = object : PublicKey {
        override fun getAlgorithm(): String = "RSA"
        override fun getFormat(): String = "X.509"
        override fun getEncoded(): ByteArray = encoded
    }

    private val delegate = object : X509TrustManager {
        override fun checkClientTrusted(chain: Array<out X509Certificate>?, authType: String?) = Unit
        override fun checkServerTrusted(chain: Array<out X509Certificate>?, authType: String?) = Unit
        override fun getAcceptedIssuers(): Array<X509Certificate> = emptyArray()
    }

    @Test
    fun `pin is sha256 base64 and accepts hex input`() {
        assertTrue(pin.startsWith("sha256/"))
        assertEquals(51, pin.length)
        val digest = java.util.Base64.getDecoder().decode(pin.removePrefix("sha256/"))
        val hex = digest.joinToString("") { "%02x".format(it) }
        assertEquals(pin, TlsPinning.normalizePin(hex))
        assertEquals(pin, TlsPinning.normalizePin(pin))
        assertEquals(null, TlsPinning.normalizePin(""))
        assertEquals(null, TlsPinning.normalizePin("sha256/short"))
        assertEquals(null, TlsPinning.normalizePin("not-a-pin"))
    }

    @Test
    fun `pinned trust manager rejects mismatched leaf and accepts matching pin`() {
        val key = ByteArray(64) { (it * 3).toByte() }
        val leaf = FakeCert(fakePublicKey(key))
        val expected = TlsPinning.pinFor(leaf)
        TlsPinning.PinnedTrustManager(delegate, expected).checkServerTrusted(arrayOf(leaf), "RSA")
        var failed = false
        try {
            TlsPinning.PinnedTrustManager(delegate, pin).checkServerTrusted(arrayOf(leaf), "RSA")
        } catch (error: CertificateException) {
            failed = error.message == TlsPinning.FAILURE_MESSAGE
        }
        assertTrue(failed)
        val capture = TlsPinning.CapturingTrustManager(delegate)
        capture.checkServerTrusted(arrayOf(leaf), "RSA")
        assertEquals(expected, capture.pin)
    }

    @Test
    fun `pin failure is detected through exception causes`() {
        assertTrue(TlsPinning.isPinFailure(IllegalStateException("wrap", CertificateException(TlsPinning.FAILURE_MESSAGE))))
        assertFalse(TlsPinning.isPinFailure(CertificateException("expired")))
        assertFalse(TlsPinning.isPinFailure(null))
        assertNotNull(TlsPinning.normalizePin(pin))
    }
}
