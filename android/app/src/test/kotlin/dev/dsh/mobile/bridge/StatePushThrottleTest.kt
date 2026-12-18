package dev.dsh.mobile.bridge

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class StatePushThrottleTest {
    @Test
    fun `default ceiling is at most ten pushes per second`() {
        assertTrue(StatePushThrottle.DEFAULT_MIN_INTERVAL_MS >= 100L)
    }

    @Test
    fun `first state pushes immediately`() {
        val throttle = StatePushThrottle<String>(100L)
        assertEquals("s0", throttle.offer("s0", 1_000L))
        assertFalse(throttle.hasPending)
        assertEquals(100L, throttle.delayUntilNextMs(1_000L))
    }

    @Test
    fun `bursts coalesce to the latest trailing state`() {
        val throttle = StatePushThrottle<String>(100L)
        assertEquals("s0", throttle.offer("s0", 0L))
        assertNull(throttle.offer("s1", 10L))
        assertNull(throttle.offer("s2", 50L))
        assertNull(throttle.offer("s3", 90L))
        assertTrue(throttle.hasPending)
        assertEquals(50L, throttle.delayUntilNextMs(50L))
        assertNull(throttle.flush(99L))
        assertTrue(throttle.hasPending)
        assertEquals("s3", throttle.flush(100L))
        assertFalse(throttle.hasPending)
        assertEquals(100L, throttle.delayUntilNextMs(100L))
    }

    @Test
    fun `immediate push clears stale pending and starts a new interval`() {
        val throttle = StatePushThrottle<String>(100L)
        assertEquals("s0", throttle.offer("s0", 0L))
        assertNull(throttle.offer("s1", 50L))
        // At the boundary the new state is allowed immediately; the old timer
        // must not push s1 afterwards.
        assertEquals("s2", throttle.offer("s2", 100L))
        assertFalse(throttle.hasPending)
        assertNull(throttle.flush(100L))
        assertNull(throttle.offer("s3", 150L))
        assertEquals(50L, throttle.delayUntilNextMs(150L))
        assertNull(throttle.flush(199L))
        assertEquals("s3", throttle.flush(200L))
    }

    @Test
    fun `repeated flushes without new states do not emit`() {
        val throttle = StatePushThrottle<String>(100L)
        assertEquals("s0", throttle.offer("s0", 0L))
        assertNull(throttle.flush(100L))
        assertNull(throttle.flush(200L))
        assertFalse(throttle.hasPending)
    }
}
