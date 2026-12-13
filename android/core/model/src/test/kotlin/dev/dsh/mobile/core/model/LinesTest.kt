package dev.dsh.mobile.core.model

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class LinesTest {
    @Test
    fun `old altUrls become pair lines`() {
        val lines = Lines.migrate("http://127.0.0.1:3090", listOf("http://192.168.0.101:3090"))
        assertEquals(
            listOf(
                Line("http://127.0.0.1:3090", source = "pair"),
                Line("http://192.168.0.101:3090", source = "pair"),
            ),
            lines,
        )
    }

    @Test
    fun `merge appends host lines once and preserves order`() {
        val saved = listOf(
            Line("http://127.0.0.1:3090", source = "pair"),
            Line("http://100.64.0.5:3090", name = "Tailnet", source = "user"),
        )
        val host = listOf(
            Line("https://blue-fox.trycloudflare.com", name = "CF", source = "host"),
            Line("http://127.0.0.1:3090", name = "dup", source = "host"),
        )
        val merged = Lines.merge(saved, "http://127.0.0.1:3090", host)
        assertEquals(listOf("http://127.0.0.1:3090", "http://100.64.0.5:3090", "https://blue-fox.trycloudflare.com"), merged.map { it.url })
        assertEquals("host", merged.last().source)
        assertEquals("Tailnet", merged[1].name)
    }

    @Test
    fun `active origin is prepended when a host line rotated away`() {
        val merged = Lines.merge(
            listOf(Line("http://127.0.0.1:3090", source = "pair")),
            "https://old-tunnel.trycloudflare.com",
            emptyList(),
        )
        assertEquals("https://old-tunnel.trycloudflare.com", merged.first().url)
        assertEquals("pair", merged.first().source)
    }

    @Test
    fun `non-http lines are not selectable yet`() {
        val merged = Lines.merge(
            listOf(Line("http://127.0.0.1:3090", source = "pair")),
            "http://127.0.0.1:3090",
            listOf(Line("dsh.example.com:9000", transport = "tcp", source = "host")),
        )
        assertEquals(1, merged.size)
        assertTrue(merged.none { it.transport == "tcp" })
    }

    @Test
    fun `trailing slashes dedupe`() {
        val merged = Lines.merge(
            listOf(Line("http://127.0.0.1:3090/", source = "pair")),
            "http://127.0.0.1:3090",
            listOf(Line("http://127.0.0.1:3090", name = "dup", source = "host")),
        )
        assertEquals(1, merged.size)
        assertEquals("http://127.0.0.1:3090", merged.first().url)
    }
}
