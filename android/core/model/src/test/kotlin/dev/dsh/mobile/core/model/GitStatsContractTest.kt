package dev.dsh.mobile.core.model

import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Wire shapes for the P2 Git, stats, and terminal endpoints. */
class GitStatsContractTest {
    private val json = Json {
        ignoreUnknownKeys = true
        explicitNulls = false
    }

    @Test
    fun `git summary decodes counts and derived total`() {
        val summary = json.decodeFromString(
            GitSummary.serializer(),
            """
            {"ok":true,"isRepo":true,"root":"/work","name":"repo","branch":"main",
             "detached":false,"head":"abc","upstream":"origin/main","ahead":1,"behind":2,
             "counts":{"staged":1,"unstaged":2,"untracked":3,"conflicted":1},
             "truncated":false}
            """.trimIndent(),
        )
        assertTrue(summary.isRepo)
        assertEquals("main", summary.branch)
        assertEquals(1, summary.ahead)
        assertEquals(7, summary.counts.total)
    }

    @Test
    fun `git summary defaults when the workspace is not a repository`() {
        val summary = json.decodeFromString(
            GitSummary.serializer(),
            """{"ok":true,"isRepo":false}""",
        )
        assertEquals(false, summary.isRepo)
        assertEquals(0, summary.counts.total)
        assertNull(summary.branch)
        assertNull(summary.upstream)
    }

    @Test
    fun `git log keeps commits newest first`() {
        val log = json.decodeFromString(
            GitLog.serializer(),
            """
            {"ok":true,"isRepo":true,"items":[
              {"hash":"b2","shortHash":"b2","author":"A","time":2,"subject":"second"},
              {"hash":"a1","shortHash":"a1","author":"B","time":1,"subject":"first"}
            ],"truncated":false}
            """.trimIndent(),
        )
        assertEquals(listOf("second", "first"), log.items.map { it.subject })
    }

    @Test
    fun `stats response keeps optional projections null`() {
        val response = json.decodeFromString(
            SessionStatsResponse.serializer(),
            """
            {"ok":true,"sessionId":"s1",
             "stats":{"turns":2,"steps":3,"llmMs":10,"toolMs":4,"ttftMs":5,
                      "ttftSteps":1,"decodeMs":6,"decodeTokens":7}}
            """.trimIndent(),
        )
        assertEquals("s1", response.sessionId)
        assertEquals(2, response.stats?.turns)
        assertEquals(7L, response.stats?.decodeTokens)
        assertNull(response.tokens)
        assertNull(response.pressure)
    }

    @Test
    fun `terminal output decodes chunks and running state`() {
        val output = json.decodeFromString(
            TerminalOutput.serializer(),
            """
            {"ok":true,"chunks":[{"seq":3,"text":"hi\n"}],
             "next":4,"running":true,"truncated":false,"hasMore":true}
            """.trimIndent(),
        )
        assertEquals("hi\n", output.chunks.single().text)
        assertEquals(4, output.next)
        assertTrue(output.running)
        assertTrue(output.hasMore)
    }
}
