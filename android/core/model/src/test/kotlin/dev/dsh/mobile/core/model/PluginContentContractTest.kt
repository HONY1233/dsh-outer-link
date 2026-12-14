package dev.dsh.mobile.core.model

import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Wire shapes for the drawer's plugin content, including the plan section. */
class PluginContentContractTest {
    private val json = Json {
        ignoreUnknownKeys = true
        explicitNulls = false
    }

    @Test
    fun `plan section decodes todos with statuses`() {
        val response = json.decodeFromString(
            PluginContentResponse.serializer(),
            """
            {"ok":true,"sessionId":"s1","sections":{
              "plan":{"count":3,"active":true,"pending":true,"items":[
                {"id":"todo:0","subject":"补契约","status":"completed"},
                {"id":"todo:1","subject":"补宿主","status":"in_progress"},
                {"id":"todo:2","subject":"补客户端","status":"pending"}
              ]}
            }}
            """.trimIndent(),
        )
        val plan = response.sections.plan
        assertEquals(3, plan.count)
        assertTrue(plan.active)
        assertTrue(plan.pending)
        assertEquals(listOf("补契约", "补宿主", "补客户端"), plan.items.map { it.subject })
        assertEquals("in_progress", plan.items[1].status)
        assertNull(plan.error)
    }

    @Test
    fun `missing plan section defaults to an empty inactive plan`() {
        val response = json.decodeFromString(
            PluginContentResponse.serializer(),
            """{"ok":true,"sessionId":"s1","sections":{}}""",
        )
        val plan = response.sections.plan
        assertEquals(0, plan.count)
        assertTrue(plan.items.isEmpty())
        assertFalse(plan.active)
        assertFalse(plan.pending)
    }

    @Test
    fun `plan section keeps a projection failure for the retry row`() {
        val response = json.decodeFromString(
            PluginContentResponse.serializer(),
            """
            {"ok":true,"sessionId":"s1","sections":{
              "plan":{"count":0,"items":[],"active":false,
                      "error":"投影不可用","retryable":true}
            }}
            """.trimIndent(),
        )
        assertEquals("投影不可用", response.sections.plan.error)
        assertTrue(response.sections.plan.retryable)
    }
}
