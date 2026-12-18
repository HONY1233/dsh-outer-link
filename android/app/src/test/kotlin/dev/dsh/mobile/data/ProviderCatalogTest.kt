package dev.dsh.mobile.data

import dev.dsh.mobile.core.model.PrivilegedBalanceResponse
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class ProviderCatalogTest {
    private fun parse(raw: String): List<HostProvider> =
        parseHostProviders(Json.parseToJsonElement(raw))

    @Test
    fun `normalizes provider arrays and provider wrapper objects`() {
        val rows = parse("""[{"id":"deepseek","name":"DeepSeek"},{"provider":"openai"},"bad",{"name":""}]""")
        assertEquals(
            listOf(HostProvider(id = "deepseek", name = "DeepSeek"), HostProvider(id = "openai", name = "openai")),
            rows,
        )
        val wrapped = parse("""{"providers":[{"id":"a","displayName":"Alpha"}],"ignored":true}""")
        assertEquals(listOf(HostProvider(id = "a", name = "Alpha")), wrapped)
    }

    @Test
    fun `dedupes ids, bounds names, and degrades non-object values`() {
        val rows = parse("""[{"id":"a","name":"A"},{"id":"a","name":"A2"}]""")
        assertEquals(1, rows.size)
        assertEquals("A", rows.single().name)
        assertTrue(parse("""null""").isEmpty())
        val longName = "n".repeat(400)
        val bounded = parse("""[{"id":"x","name":"$longName"}]""").single()
        assertEquals(256, bounded.name.length)
    }

    @Test
    fun `privileged balance snapshot decodes supported flag and projection`() {
        val json = Json { ignoreUnknownKeys = true }
        val supported = json.decodeFromString(
            PrivilegedBalanceResponse.serializer(),
            """{"ok":true,"supported":true,"snapshot":{"currency":"USD","remaining":4}}""",
        )
        assertTrue(supported.ok)
        assertTrue(supported.supported)
        assertEquals(listOf("currency", "remaining"), summarizePrivilegedValue(supported.snapshot))
        val unsupported = json.decodeFromString(
            PrivilegedBalanceResponse.serializer(),
            """{"ok":true,"supported":false,"snapshot":null}""",
        )
        assertEquals(false, unsupported.supported)
        assertEquals(emptyList<String>(), summarizePrivilegedValue(unsupported.snapshot))
    }

    @Test
    fun `privileged value summary returns top-level keys or item count`() {
        assertEquals(
            listOf("revision", "items"),
            summarizePrivilegedValue(Json.parseToJsonElement("""{"revision":1,"items":[1,2]}""")),
        )
        assertEquals(listOf("3 项"), summarizePrivilegedValue(Json.parseToJsonElement("""[1,2,3]""")))
        assertEquals(listOf("value"), summarizePrivilegedValue(Json.parseToJsonElement("""true""")))
    }
}
