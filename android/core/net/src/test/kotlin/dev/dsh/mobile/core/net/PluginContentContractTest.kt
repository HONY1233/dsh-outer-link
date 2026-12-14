package dev.dsh.mobile.core.net

import dev.dsh.mobile.core.model.PluginContentResponse
import dev.dsh.mobile.core.model.PluginDeliverableFile
import dev.dsh.mobile.core.model.PluginJobOutputResponse
import dev.dsh.mobile.core.model.PluginJobStopResponse
import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Wire shapes of the host plugin-content routes. */
class PluginContentContractTest {
    private val json = Json {
        ignoreUnknownKeys = true
        explicitNulls = false
    }

    @Test
    fun `plugin content decodes all five sections`() {
        val body = """
            {
              "ok": true,
              "sessionId": "s1",
              "asOfSeq": 42,
              "sections": {
                "deliverables": {
                  "count": 1,
                  "items": [
                    {"path": "/w/report.md", "description": "报告", "turn": 2, "seq": 41, "index": 0}
                  ]
                },
                "subagents": {
                  "count": 1,
                  "items": [
                    {"id": "c1", "name": "worker", "label": "worker", "mode": "continuable",
                     "status": "running", "title": "迁移", "tokens": 12345, "durationMs": 81000}
                  ]
                },
                "tasks": {
                  "count": 1,
                  "items": [
                    {"id": "t1", "subject": "补测试", "description": "覆盖五区",
                     "status": "in_progress", "ownerName": "lead", "ownerId": "a1", "blockedBy": ["t0"]}
                  ]
                },
                "jobs": {
                  "count": 1,
                  "items": [
                    {"id": "bash-1", "kind": "bash", "label": "npm test", "status": "running",
                     "progress": "3/10", "detail": null, "exitCode": null, "startedAt": 100,
                     "finishedAt": null, "output": {"total": 2048, "earliest": 0}}
                  ]
                },
                "others": {
                  "count": 1,
                  "items": [
                    {"id": "projection:myState", "plugin": "my-plugin", "kind": "projection",
                     "title": "myState", "summary": "{\"phase\":\"x\"}", "json": {"phase": "x"}, "seq": 12}
                  ]
                }
              }
            }
        """.trimIndent()

        val content = json.decodeFromString(PluginContentResponse.serializer(), body)

        assertTrue(content.ok)
        assertEquals("s1", content.sessionId)
        assertEquals(42L, content.asOfSeq)
        assertFalse(content.truncated)

        val deliverable = content.sections.deliverables.items.single()
        assertEquals("/w/report.md", deliverable.path)
        assertEquals("报告", deliverable.description)
        assertEquals(2, deliverable.turn)
        assertEquals(41L, deliverable.seq)

        val subagent = content.sections.subagents.items.single()
        assertEquals("c1", subagent.id)
        assertEquals("continuable", subagent.mode)
        assertEquals("running", subagent.status)
        assertEquals(12345L, subagent.tokens)
        assertEquals(81000L, subagent.durationMs)

        val task = content.sections.tasks.items.single()
        assertEquals("补测试", task.subject)
        assertEquals(listOf("t0"), task.blockedBy)
        assertEquals("lead", task.ownerName)

        val job = content.sections.jobs.items.single()
        assertEquals("bash-1", job.id)
        assertEquals("3/10", job.progress)
        assertEquals(2048L, job.output.total)
        assertNull(job.exitCode)

        val other = content.sections.others.items.single()
        assertEquals("my-plugin", other.plugin)
        assertEquals("projection", other.kind)
        assertEquals("{\"phase\":\"x\"}", other.json.toString())
    }

    @Test
    fun `section errors and caps survive decoding`() {
        val body = """
            {"ok":true,"sessionId":"s1","truncated":true,
             "sections":{"deliverables":{"count":0,"items":[],"error":"读取失败","retryable":true}}}
        """.trimIndent()

        val content = json.decodeFromString(PluginContentResponse.serializer(), body)

        assertTrue(content.truncated)
        val section = content.sections.deliverables
        assertEquals(0, section.count)
        assertEquals("读取失败", section.error)
        assertTrue(section.retryable)
        assertTrue(section.items.isEmpty())
        // Missing sections fall back to empty placeholders.
        assertEquals(0, content.sections.jobs.count)
    }

    @Test
    fun `job output page decodes chunks and lossiness`() {
        val body = """
            {"ok":true,"jobId":"bash-1","status":"running",
             "chunks":[{"at":100,"text":"pass 1\n","channel":"stdout"},
                       {"at":120,"text":"pass 2\n","channel":null}],
             "next":122,"lossy":true,"total":2048}
        """.trimIndent()

        val page = json.decodeFromString(PluginJobOutputResponse.serializer(), body)

        assertEquals("bash-1", page.jobId)
        assertEquals(2, page.chunks.size)
        assertEquals("pass 1\n", page.chunks[0].text)
        assertEquals("stdout", page.chunks[0].channel)
        assertEquals(122L, page.next)
        assertTrue(page.lossy)
        assertEquals(2048L, page.total)
    }

    @Test
    fun `job stop acknowledgement decodes`() {
        val stop = json.decodeFromString(
            PluginJobStopResponse.serializer(),
            """{"ok":true,"requested":true,"status":"stopping"}""",
        )

        assertTrue(stop.requested)
        assertEquals("stopping", stop.status)
    }

    @Test
    fun `deliverable file decodes text and image shapes`() {
        val text = json.decodeFromString(
            PluginDeliverableFile.serializer(),
            """{"ok":true,"kind":"text","path":"/w/a.md","name":"a.md",
                "mediaType":"text/markdown","bytes":7,"text":"# hello"}""",
        )
        assertEquals("text", text.kind)
        assertEquals("a.md", text.name)
        assertEquals("# hello", text.text)
        assertNull(text.base64)
        assertFalse(text.tooLarge)

        val image = json.decodeFromString(
            PluginDeliverableFile.serializer(),
            """{"ok":true,"kind":"image","path":"/w/a.png","name":"a.png",
                "mediaType":"image/png","bytes":4,"base64":"cG5n"}""",
        )
        assertEquals("image", image.kind)
        assertEquals("cG5n", image.base64)
    }
}
