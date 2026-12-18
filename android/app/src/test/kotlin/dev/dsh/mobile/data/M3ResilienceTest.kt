package dev.dsh.mobile.data

import dev.dsh.mobile.bridge.BridgeState
import dev.dsh.mobile.core.model.Credentials
import dev.dsh.mobile.core.model.SessionRow
import dev.dsh.mobile.core.model.StreamErrorData
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class M3ResilienceTest {
    private val credentials = Credentials(
        baseUrl = "http://127.0.0.1:3090",
        instanceId = "dev4001",
        instanceName = "WSL",
        deviceId = "device_1",
        credential = "secret-credential",
        deviceKey = "secret-device-key",
        keyId = "key_1",
    )

    @Test
    fun `archived and missing deep links fall back to the session list`() {
        val active = SessionRow(sessionId = "active", title = "Active")
        val archived = SessionRow(sessionId = "archived", title = "Archived", archived = true)
        val activeHit = resolveDeepLinkedSession("active", listOf(active), listOf(archived))
        assertEquals(active, activeHit.first)
        assertFalse(activeHit.second)

        val archivedHit = resolveDeepLinkedSession("archived", listOf(active), listOf(archived))
        assertEquals(archived, archivedHit.first)
        assertTrue(archivedHit.second)

        val missing = resolveDeepLinkedSession("missing", listOf(active), listOf(archived))
        assertNull(missing.first)
        assertTrue(missing.second)
    }

    @Test
    fun `continuity errors are terminal while physical errors remain retryable`() {
        assertTrue(isNonRetryableStreamError(StreamErrorData(code = "not-found", retryable = true)))
        assertTrue(isNonRetryableStreamError(StreamErrorData(code = "credential-expired", retryable = true)))
        assertTrue(isNonRetryableStreamError(StreamErrorData(code = "host-error", retryable = false)))
        assertFalse(isNonRetryableStreamError(StreamErrorData(code = "host-error", retryable = true)))
        assertFalse(isNonRetryableStreamError(StreamErrorData(code = "rate-limited", retryable = true)))
    }

    @Test
    fun `session list fallback crosses the bridge without secrets`() {
        val map = BridgeState.app(
            AppState(credentials = credentials, sessionListFallback = true, sessionsError = "该会话已归档，请在会话列表中恢复"),
            revision = 3,
        )
        assertEquals(true, map["sessionListFallback"])
        assertEquals("该会话已归档，请在会话列表中恢复", map["sessionsError"])
        val safe = map["credentials"] as Map<*, *>
        assertFalse(safe.containsKey("credential"))
        assertFalse(safe.containsKey("deviceKey"))
    }
}
