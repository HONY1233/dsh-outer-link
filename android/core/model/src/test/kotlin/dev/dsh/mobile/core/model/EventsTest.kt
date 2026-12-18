package dev.dsh.mobile.core.model

import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class EventsTest {
    private val json = Json {
        ignoreUnknownKeys = true
        explicitNulls = false
        encodeDefaults = true
    }

    @Test
    fun `baseline carries the resume cursor`() {
        val event = json.decodeFromString<SseEvent>(
            """{"type":"baseline","seq":100,"time":1,"data":{"lastSeq":100,"running":false,"status":"idle","pendingInteractions":[],"resumeFrom":42}}""",
        )
        val baseline = event as BaselineEvent
        assertEquals(42L, baseline.data.resumeFrom)
    }

    @Test
    fun `resync-required decodes instead of breaking the stream`() {
        val event = json.decodeFromString<SseEvent>(
            """{"type":"session/resync-required","seq":5,"time":1,"data":{"reason":"gap"}}""",
        )
        assertTrue(event is ResyncRequiredEvent)
        assertEquals("gap", (event as ResyncRequiredEvent).data.reason)
    }

    @Test
    fun `baseline carries stale cursor and pending approvals`() {
        val event = json.decodeFromString<SseEvent>(
            """{"type":"baseline","seq":113,"time":1,"data":{"lastSeq":113,"running":false,"status":"idle","pendingInteractions":[],"resumeFrom":42,"cursorState":"stale","pendingApprovals":3}}""",
        )
        val baseline = event as BaselineEvent
        assertEquals("stale", baseline.data.cursorState)
        assertEquals(3, baseline.data.pendingApprovals)
    }

    @Test
    fun `multiplex baseline decodes per-session cursors`() {
        val event = json.decodeFromString<SseEvent>(
            """{"type":"baseline","seq":0,"time":1,"data":{"lastSeq":0,"pendingApprovals":1,"pendingInteractions":[],"sessions":[{"sessionId":"s1","lastSeq":10,"running":false,"pendingInteractions":[]},{"sessionId":"s2","lastSeq":20,"running":true,"pendingInteractions":[]}]}}""",
        )
        val baseline = event as BaselineEvent
        assertEquals(1, baseline.data.pendingApprovals)
        assertEquals(listOf("s1", "s2"), baseline.data.sessions.map { it.sessionId })
        assertEquals(10L, baseline.data.sessions[0].lastSeq)
        assertTrue(baseline.data.sessions[1].running)
    }

    @Test
    fun `stale cursor and approval expired decode`() {
        val stale = json.decodeFromString<SseEvent>(
            """{"type":"stale-cursor","seq":113,"time":2,"data":{"code":"STALE_CURSOR","resumeFrom":42,"lastSeq":113}}""",
        )
        assertTrue(stale is StaleCursorEvent)
        assertEquals(113L, (stale as StaleCursorEvent).data.lastSeq)

        val expired = json.decodeFromString<SseEvent>(
            """{"type":"approval/expired","seq":5,"time":3,"data":{"approvalId":"apr_1","rpcId":"apr_1","sessionId":"s1"}}""",
        )
        assertTrue(expired is ApprovalExpiredEvent)
        assertEquals("apr_1", (expired as ApprovalExpiredEvent).data.rpcId)
    }

    @Test
    fun `tool update decodes with its chunk`() {
        val event = json.decodeFromString<SseEvent>(
            """{"type":"tool/update","seq":9,"time":2,"data":{"callId":"call_1","stream":"stdout","chunk":"ok"}}""",
        )
        assertTrue(event is ToolUpdateEvent)
        val update = event as ToolUpdateEvent
        assertEquals("call_1", update.data.callId)
        assertEquals("ok", update.data.chunk)
    }

    @Test
    fun `tool result decodes durable image attachments`() {
        val event = json.decodeFromString<SseEvent>(
            """{"type":"tool/result","seq":12,"time":2,"data":{"callId":"c1","isError":false,"output":"Read image","attachments":[{"type":"image","attachmentId":"a-9","mediaType":"image/png","bytes":68,"width":1,"height":1,"name":"shot.png"}]}}""",
        )
        val result = event as ToolResultEvent
        val attachment = result.data.attachments.single() as ImageAttachmentRef
        assertEquals("a-9", attachment.attachmentId)
        assertEquals("shot.png", attachment.name)
    }
}
