package dev.dsh.mobile.core.design

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class MarkdownTest {
    @Test
    fun decodesNumericAndNamedEntities() {
        assertEquals("🟦\n", Markdown.decodeEntities("&#128998;&#10;"))
        assertEquals("<a & b>", Markdown.decodeEntities("&lt;a &amp; b&gt;"))
        assertEquals("&#xZZ;", Markdown.decodeEntities("&#xZZ;"))
    }

    @Test
    fun parsesHeadingsParagraphsAndRules() {
        val blocks = Markdown.blocks("# 标题\n\n第一行\n第二行\n\n---")
        assertEquals(MdHeading(1, "标题"), blocks[0])
        assertEquals(MdParagraph("第一行 第二行"), blocks[1])
        assertEquals(MdRule, blocks[2])
    }

    @Test
    fun parsesListsCodeAndTables() {
        val source = """
            - one
            - **two**

            1. first
            2. second

            ```kotlin
            val x = 1
            ```

            | a | b |
            |---|---|
            | 1 | 2 |
        """.trimIndent()
        val blocks = Markdown.blocks(source)
        assertEquals(MdBullets(listOf("one", "**two**")), blocks[0])
        assertEquals(MdNumbered(listOf("first", "second")), blocks[1])
        assertEquals(MdCode("val x = 1", "kotlin"), blocks[2])
        assertEquals(MdTable(listOf("a", "b"), listOf(listOf("1", "2"))), blocks[3])
    }

    @Test
    fun parsesInlineSpans() {
        val spans = Markdown.inlines("**bold** and `code` [link](https://example.com) *it*")
        assertTrue(spans.contains(MdInline(MdKind.BOLD, "bold")))
        assertTrue(spans.contains(MdInline(MdKind.CODE, "code")))
        assertTrue(spans.contains(MdInline(MdKind.LINK, "link", "https://example.com")))
        assertTrue(spans.contains(MdInline(MdKind.ITALIC, "it")))
    }

    @Test
    fun leavesUnclosedMarkersLiteral() {
        val spans = Markdown.inlines("**open and `tick")
        assertEquals(MdKind.TEXT, spans.single().kind)
        assertEquals("**open and `tick", spans.single().text)
    }
}
