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
    fun `tool update decodes with its chunk`() {
        val event = json.decodeFromString<SseEvent>(
            """{"type":"tool/update","seq":9,"time":2,"data":{"callId":"call_1","stream":"stdout","chunk":"ok"}}""",
        )
        assertTrue(event is ToolUpdateEvent)
        val update = event as ToolUpdateEvent
        assertEquals("call_1", update.data.callId)
        assertEquals("ok", update.data.chunk)
    }
}
