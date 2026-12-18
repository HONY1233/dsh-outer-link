package dev.dsh.mobile

import dev.dsh.mobile.core.model.PendingApproval
import dev.dsh.mobile.core.model.PendingQuestion
import dev.dsh.mobile.data.ConversationState
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class AlertsTest {
    @Test
    fun `dedup key prefers rpcId and is stable across pending order`() {
        val first = ConversationState(
            sessionId = "s1",
            title = "t",
            pending = listOf(
                PendingApproval(rpcId = "a1", sessionId = "s1"),
                PendingQuestion(rpcId = "q1", sessionId = "s1"),
            ),
        )
        val reordered = first.copy(pending = first.pending.reversed())
        assertEquals("rpc:a1|rpc:q1", InteractionAlerts.notificationDedupKey(first))
        assertEquals(
            InteractionAlerts.notificationDedupKey(first),
            InteractionAlerts.notificationDedupKey(reordered),
        )
        val resolved = first.copy(pending = listOf(first.pending.first()))
        assertNotEquals(
            InteractionAlerts.notificationDedupKey(first),
            InteractionAlerts.notificationDedupKey(resolved),
        )
    }

    @Test
    fun `escalation approval reason exposes its sandbox tier`() {
        assertEquals(
            "danger-full-access",
            approvalEscalationTier("escalate sandbox to danger-full-access: rm -rf build"),
        )
        assertEquals("workspace-write", approvalEscalationTier("needs workspace-write"))
        assertEquals(null, approvalEscalationTier("run tests"))
    }

    @Test
    fun `missing rpcId falls back to the gateway session watermark`() {
        val session = ConversationState(
            sessionId = "s2",
            title = "t",
            lastSeq = 42,
            pending = listOf(PendingApproval(rpcId = "", sessionId = "s2", approvalId = "")),
        )
        assertEquals("gateway:s2:42", InteractionAlerts.notificationDedupKey(session))
    }

    @Test
    fun `turn completion notifies only a background running to idle transition`() {
        val running = ConversationState(sessionId = "s3", title = "t", running = true, lastSeq = 7)
        val idle = running.copy(running = false, lastSeq = 8)
        assertTrue(TaskCompletionAlerts.shouldNotify(running, idle, foreground = false))
        assertFalse(TaskCompletionAlerts.shouldNotify(running, idle, foreground = true))
        assertFalse(TaskCompletionAlerts.shouldNotify(null, idle, foreground = false))
        assertFalse(TaskCompletionAlerts.shouldNotify(running, running.copy(lastSeq = 9), foreground = false))
        val other = idle.copy(sessionId = "s4")
        assertFalse(TaskCompletionAlerts.shouldNotify(running, other, foreground = false))
    }

    @Test
    fun `pending interactions suppress the completion notification`() {
        val running = ConversationState(sessionId = "s5", title = "t", running = true, lastSeq = 7)
        val pending = PendingApproval(rpcId = "a1", sessionId = "s5")
        val idle = running.copy(running = false, lastSeq = 8, pending = listOf(pending))
        assertFalse(TaskCompletionAlerts.shouldNotify(running, idle, foreground = false))
    }
}
