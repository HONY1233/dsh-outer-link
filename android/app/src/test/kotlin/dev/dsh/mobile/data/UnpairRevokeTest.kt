package dev.dsh.mobile.data

import kotlinx.coroutines.delay
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class UnpairRevokeTest {
    @Test
    fun `successful revocation returns true`() = runBlocking {
        var calls = 0
        val ok = bestEffortRevoke(500) { calls += 1 }
        assertTrue(ok)
        assertTrue(calls == 1)
    }

    @Test
    fun `network failure is swallowed`() = runBlocking {
        val ok = bestEffortRevoke(500) { throw IllegalStateException("offline") }
        assertFalse(ok)
    }

    @Test
    fun `slow revocation is bounded`() = runBlocking {
        val started = System.currentTimeMillis()
        val ok = bestEffortRevoke(50) { delay(5_000) }
        assertFalse(ok)
        assertTrue(System.currentTimeMillis() - started < 1_500)
    }
}
