package dev.dsh.mobile.data

import dev.dsh.mobile.core.model.AssistantChunkEvent
import dev.dsh.mobile.core.model.AssistantMessageEvent
import dev.dsh.mobile.core.model.BaselineData
import dev.dsh.mobile.core.model.BaselineEvent
import dev.dsh.mobile.core.model.ChunkData
import dev.dsh.mobile.core.model.ChatMessage
import dev.dsh.mobile.core.model.MultiplexSessionBaseline
import dev.dsh.mobile.core.model.MultiplexSseFrame
import dev.dsh.mobile.core.model.PendingApproval
import dev.dsh.mobile.core.model.StaleCursorEvent
import dev.dsh.mobile.core.model.StaleCursorData
import dev.dsh.mobile.core.model.UserMessageEvent
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class MultiplexStreamTest {
    private val approval = PendingApproval(rpcId = "apr_1", sessionId = "other")

    @Test
    fun `baseline uses the subscribed session row and derives cursor state`() {
        val frame = MultiplexSseFrame(
            connectionSeq = 0,
            sessionId = null,
            sessionSeq = null,
            event = BaselineEvent(
                seq = 0,
                time = 1,
                data = BaselineData(
                    lastSeq = 0,
                    pendingApprovals = 2,
                    cursorState = "stale",
                    resumeFrom = 7,
                    sessions = listOf(
                        MultiplexSessionBaseline(sessionId = "s1", lastSeq = 20, running = true),
                        MultiplexSessionBaseline(
                            sessionId = "other",
                            lastSeq = 9,
                            pendingInteractions = listOf(approval),
                        ),
                    ),
                ),
            ),
        )
        val event = adaptMultiplexEvent(frame, "s1", null) as BaselineEvent
        assertEquals(20L, event.seq)
        assertEquals(20L, event.data.lastSeq)
        assertTrue(event.data.running)
        assertEquals(2, event.data.pendingApprovals)
        assertTrue(event.data.pendingInteractions.isEmpty())
        assertNull(event.data.cursorState)
    }

    @Test
    fun `live frames map connection sequence to session sequence and filter other sessions`() {
        val message = UserMessageEvent(
            seq = 5,
            time = 6,
            data = ChatMessage(id = "m1", role = "user", text = "hi", seq = 21, time = 6),
        )
        val mapped = adaptMultiplexEvent(
            MultiplexSseFrame(5, "s1", 21, message),
            "s1",
            null,
        ) as UserMessageEvent
        assertEquals(21L, mapped.seq)

        val chunk = AssistantChunkEvent(seq = 0, time = 7, data = ChunkData(text = "he"))
        val mappedChunk = adaptMultiplexEvent(
            MultiplexSseFrame(5, "s1", 21, chunk),
            "s1",
            null,
        ) as AssistantChunkEvent
        assertEquals(21L, mappedChunk.seq)

        val ignored = adaptMultiplexEvent(
            MultiplexSseFrame(6, "other", 10, message),
            "s1",
            null,
        )
        assertNull(ignored)
    }

    @Test
    fun `stale cursor targets the latest session baseline watermark`() {
        val stale = StaleCursorEvent(
            seq = 0,
            time = 8,
            data = StaleCursorData(code = "STALE_CURSOR", resumeFrom = 3, lastSeq = 0),
        )
        val mapped = adaptMultiplexEvent(
            MultiplexSseFrame(0, null, null, stale),
            "s1",
            20,
        ) as StaleCursorEvent
        assertEquals(20L, mapped.seq)
        assertEquals(20L, mapped.data.lastSeq)
        assertEquals(3L, mapped.data.resumeFrom)
    }

    @Test
    fun `assistant message frames keep their session sequence`() {
        val message = AssistantMessageEvent(
            seq = 44,
            time = 9,
            data = ChatMessage(id = "a1", role = "assistant", text = "ok", seq = 22, time = 9),
        )
        val mapped = adaptMultiplexEvent(
            MultiplexSseFrame(9, "s1", 22, message),
            "s1",
            null,
        ) as AssistantMessageEvent
        assertEquals(22L, mapped.seq)
    }
}
