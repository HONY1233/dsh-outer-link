package dev.dsh.mobile.core.net

import dev.dsh.mobile.core.model.BaselineEvent
import dev.dsh.mobile.core.model.Credentials
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Test

/**
 * Round trip against a running WSL dev host. Skipped unless DSH_PAIR_URI holds
 * a fresh `dshpair://` URI issued moments earlier by `tools/pair.mjs new`.
 */
class DshApiIntegrationTest {
    private val base = System.getenv("DSH_DEV_BASE") ?: "http://127.0.0.1:3090"
    private val pairUri = System.getenv("DSH_PAIR_URI")

    @Test
    fun `pairs, lists sessions, reads history and opens the stream`() = runBlocking {
        assumeTrue("set DSH_PAIR_URI to a fresh pairing URI", !pairUri.isNullOrBlank())

        val api = DshApi()
        val capabilities = api.capabilities(base)
        assertEquals(1, capabilities.proto)

        val payload = PairingUri.parse(pairUri!!)
        val deviceKey = E2ee.randomBytes(32)
        val keyId = E2ee.randomBytes(8).joinToString("") { "%02x".format(it) }
        val claim = api.claimPairing(base, payload, deviceKey, keyId, "JVM test", "test", null)
        assertTrue(claim.ok)
        assertTrue(claim.token.isNotBlank())

        val credentials = Credentials(
            baseUrl = base,
            instanceId = payload.instanceId,
            deviceId = claim.deviceId,
            credential = claim.deviceCredential ?: claim.token,
            deviceKey = E2ee.b64url(deviceKey),
            keyId = keyId,
            serverTime = claim.serverTime,
            clockOffsetMs = claim.serverTime - System.currentTimeMillis(),
        )

        try {
            val sessions = api.sessions(credentials)
            assertTrue(sessions.ok)
            val devices = api.devices(credentials)
            assertTrue(devices.items.any { it.current && it.deviceId == credentials.deviceId })

            val row = sessions.items.firstOrNull()
            if (row != null) {
                val page = api.messages(credentials, row.sessionId, limit = 5)
                assertTrue(page.ok)
                assertTrue(page.lastSeq >= 0)

                val first = withTimeout(15_000) { api.stream(credentials, row.sessionId).first() }
                assertTrue("first frame must be baseline, got $first", first is BaselineEvent)
                assertTrue((first as BaselineEvent).data.lastSeq >= page.lastSeq)

                val mux = withTimeout(15_000) {
                    api.streamMultiplex(credentials, listOf(row.sessionId)).first()
                }
                assertTrue("first multiplex frame must be baseline, got $mux", mux.event is BaselineEvent)
                assertTrue((mux.event as BaselineEvent).data.sessions.any { it.sessionId == row.sessionId })

                val presets = api.permissionPresets(credentials, row.sessionId)
                assertTrue(presets.ok)
            }
        } finally {
            api.revoke(credentials, credentials.deviceId)
        }
    }
}
