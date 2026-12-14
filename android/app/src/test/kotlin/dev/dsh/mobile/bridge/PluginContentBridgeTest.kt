package dev.dsh.mobile.bridge

import dev.dsh.mobile.core.model.PluginContentResponse
import dev.dsh.mobile.core.model.PluginContentSections
import dev.dsh.mobile.core.model.PluginDeliverable
import dev.dsh.mobile.core.model.PluginDeliverableFile
import dev.dsh.mobile.core.model.PluginJob
import dev.dsh.mobile.core.model.PluginJobOutputInfo
import dev.dsh.mobile.core.model.PluginOther
import dev.dsh.mobile.core.model.PluginSection
import dev.dsh.mobile.core.model.PluginSubagent
import dev.dsh.mobile.core.model.PluginTask
import dev.dsh.mobile.data.AppState
import dev.dsh.mobile.data.ConversationState
import dev.dsh.mobile.data.JobOutputState
import kotlinx.serialization.json.JsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class PluginContentBridgeTest {
    @Test
    fun `plugin sections, job output and preview cross the bridge`() {
        val content = PluginContentResponse(
            sessionId = "s1",
            asOfSeq = 41,
            truncated = true,
            sections = PluginContentSections(
                deliverables = PluginSection(
                    count = 1,
                    items = listOf(
                        PluginDeliverable(
                            path = "/w/report.md",
                            description = "报告",
                            turn = 2,
                            seq = 40,
                            index = 0,
                        ),
                    ),
                ),
                subagents = PluginSection(
                    count = 1,
                    items = listOf(
                        PluginSubagent(
                            id = "c1",
                            name = "worker",
                            mode = "continuable",
                            status = "running",
                            tokens = 1200,
                            durationMs = 5000,
                        ),
                    ),
                ),
                tasks = PluginSection(
                    count = 1,
                    items = listOf(
                        PluginTask(
                            id = "t1",
                            subject = "补测试",
                            status = "in_progress",
                            ownerName = "lead",
                            blockedBy = listOf("t0"),
                        ),
                    ),
                ),
                jobs = PluginSection(
                    count = 1,
                    items = listOf(
                        PluginJob(
                            id = "bash-1",
                            label = "npm test",
                            progress = "3/10",
                            output = PluginJobOutputInfo(total = 2048, earliest = 0),
                        ),
                    ),
                ),
                others = PluginSection(
                    count = 1,
                    items = listOf(
                        PluginOther(
                            id = "projection:myState",
                            plugin = "my-plugin",
                            kind = "projection",
                            title = "myState",
                            summary = "{}",
                            json = JsonObject(emptyMap()),
                        ),
                    ),
                ),
            ),
        )
        val conversation = ConversationState(
            sessionId = "s1",
            title = "test",
            pluginContent = content,
            jobOutputs = mapOf(
                "bash-1" to JobOutputState(
                    text = "pass\n",
                    next = 12,
                    lossy = true,
                    status = "completed",
                ),
            ),
            deliverablePreview = PluginDeliverableFile(
                kind = "text",
                path = "/w/report.md",
                name = "report.md",
                mediaType = "text/markdown",
                bytes = 7,
                text = "# hello",
            ),
            parentSessionId = "p1",
            subagentMode = "one-shot",
        )

        val map = BridgeState.app(AppState(session = conversation), revision = 3)
        val row = map["conversation"] as Map<*, *>

        val plugin = row["pluginContent"] as Map<*, *>
        assertEquals("s1", plugin["sessionId"])
        assertEquals(41L, plugin["asOfSeq"])
        assertTrue(plugin["truncated"] as Boolean)
        val sections = plugin["sections"] as Map<*, *>
        val deliverables = sections["deliverables"] as Map<*, *>
        assertEquals(1, deliverables["count"])
        assertNull(deliverables["error"])
        assertFalse(deliverables["retryable"] as Boolean)
        val deliverable = (deliverables["items"] as List<*>).single() as Map<*, *>
        assertEquals("/w/report.md", deliverable["path"])
        assertEquals(40L, deliverable["seq"])

        val subagent = ((sections["subagents"] as Map<*, *>)["items"] as List<*>)
            .single() as Map<*, *>
        assertEquals("continuable", subagent["mode"])
        assertEquals(5000L, subagent["durationMs"])

        val task = ((sections["tasks"] as Map<*, *>)["items"] as List<*>)
            .single() as Map<*, *>
        assertEquals(listOf("t0"), task["blockedBy"])

        val job = ((sections["jobs"] as Map<*, *>)["items"] as List<*>)
            .single() as Map<*, *>
        assertEquals("3/10", job["progress"])
        assertEquals(2048L, (job["output"] as Map<*, *>)["total"])

        val other = ((sections["others"] as Map<*, *>)["items"] as List<*>)
            .single() as Map<*, *>
        assertEquals("my-plugin", other["plugin"])
        assertEquals("{}", other["json"])

        val output = (row["jobOutputs"] as Map<*, *>)["bash-1"] as Map<*, *>
        assertEquals("pass\n", output["text"])
        assertEquals(12L, output["next"])
        assertTrue(output["lossy"] as Boolean)
        assertEquals("completed", output["status"])
        assertFalse(output["loading"] as Boolean)

        val preview = row["deliverablePreview"] as Map<*, *>
        assertEquals("text", preview["kind"])
        assertEquals("# hello", preview["text"])
        assertEquals("text/markdown", preview["mediaType"])

        assertFalse(row["deliverableLoading"] as Boolean)
        assertNull(row["deliverableError"])
        assertEquals("p1", row["parentSessionId"])
        assertEquals("one-shot", row["subagentMode"])
    }

    @Test
    fun `no plugin content stays null`() {
        val map = BridgeState.app(
            AppState(session = ConversationState(sessionId = "s1", title = "t")),
            revision = 1,
        )
        val row = map["conversation"] as Map<*, *>

        assertNull(row["pluginContent"])
        assertNull(row["pluginContentError"])
        assertFalse(row["pluginContentLoading"] as Boolean)
        assertTrue((row["jobOutputs"] as Map<*, *>).isEmpty())
        assertNull(row["deliverablePreview"])
        assertNull(row["parentSessionId"])
    }
}
