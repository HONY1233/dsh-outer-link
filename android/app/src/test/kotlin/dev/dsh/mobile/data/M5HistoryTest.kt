package dev.dsh.mobile.data

import dev.dsh.mobile.core.model.ChatMessage
import dev.dsh.mobile.core.model.ToolNode
import org.junit.Assert.assertEquals
import org.junit.Test

class M5HistoryTest {
    @Test
    fun `same fold dedupes messages by id and merges tool call with result`() {
        val call = ToolNode(callId = "c1", name = "read", status = "running", seq = 2, time = 20)
        val result = ToolNode(callId = "c1", name = "read", status = "done", output = "ok", seq = 3, time = 30, endedSeq = 4)
        val current = listOf(
            ChatMessage(id = "m1", role = "user", text = "q", seq = 1, time = 10),
            call,
        )
        val incoming = listOf(
            ChatMessage(id = "m1", role = "user", text = "q", seq = 1, time = 10),
            ChatMessage(id = "m2", role = "assistant", text = "a", seq = 5, time = 50),
            result,
        )
        val merged = mergeItems(incoming, current)
        assertEquals(listOf("m1", "c1", "m2"), merged.map {
            when (it) {
                is ChatMessage -> it.id
                is ToolNode -> it.callId
                else -> "other"
            }
        })
        val tool = merged.filterIsInstance<ToolNode>().single()
        assertEquals("done", tool.status)
        assertEquals("ok", tool.output)
        assertEquals(2, tool.seq)
        assertEquals(3, result.seq)
    }

    @Test
    fun `merge keeps the newer call frame identity and bounded seq order`() {
        val first = ToolNode(callId = "c2", name = "write", status = "running", seq = 10, time = 100)
        val newer = ToolNode(callId = "c2", name = "write", status = "error", summary = "failed", seq = 11, time = 110)
        val merged = mergeItems(listOf(newer), listOf(first))
        assertEquals(1, merged.size)
        val tool = merged.single() as ToolNode
        assertEquals("c2", tool.callId)
        assertEquals("write", tool.name)
        assertEquals("error", tool.status)
        assertEquals("failed", tool.summary)
        // The call frame keeps the original identity/seq while taking result fields.
        assertEquals(10, tool.seq)
    }
}
