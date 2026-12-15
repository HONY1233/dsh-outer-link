package dev.dsh.mobile.core.design

import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp

/** One block of model-authored Markdown. */
sealed interface MdBlock

data class MdHeading(val level: Int, val text: String) : MdBlock
data class MdParagraph(val text: String) : MdBlock
data class MdCode(val text: String, val language: String?) : MdBlock
data class MdBullets(val items: List<String>) : MdBlock
data class MdNumbered(val items: List<String>) : MdBlock
data class MdQuote(val text: String) : MdBlock
data object MdRule : MdBlock
data class MdTable(val header: List<String>, val rows: List<List<String>>) : MdBlock

enum class MdKind { TEXT, BOLD, ITALIC, CODE, LINK }

data class MdInline(val kind: MdKind, val text: String, val url: String? = null)

/**
 * Small Markdown subset for chat text: the blocks DeepSeek Harness models actually emit.
 * Deliberately not a CommonMark implementation; unknown syntax renders literally.
 */
object Markdown {
    private val heading = Regex("^(#{1,6})\\s+(.+?)\\s*#*\\s*$")
    private val bullet = Regex("^\\s*[-*+]\\s+(.+)$")
    private val ordered = Regex("^\\s*\\d+[.)]\\s+(.+)$")
    private val tableSeparator = Regex("^\\s*\\|?\\s*:?-{3,}:?\\s*(\\|\\s*:?-{3,}:?\\s*)*\\|?\\s*$")

    fun blocks(source: String): List<MdBlock> {
        val lines = decodeEntities(source).replace("\r\n", "\n").split("\n")
        val out = mutableListOf<MdBlock>()
        var i = 0
        while (i < lines.size) {
            val line = lines[i]
            if (line.isBlank()) {
                i += 1
                continue
            }
            if (line.trimStart().startsWith("```")) {
                val language = line.trim().removePrefix("```").trim().ifBlank { null }
                val body = mutableListOf<String>()
                i += 1
                while (i < lines.size && !lines[i].trimStart().startsWith("```")) {
                    body += lines[i]
                    i += 1
                }
                if (i < lines.size) i += 1
                out += MdCode(body.joinToString("\n"), language)
                continue
            }
            val headingMatch = heading.matchEntire(line)
            if (headingMatch != null) {
                out += MdHeading(headingMatch.groupValues[1].length, headingMatch.groupValues[2])
                i += 1
                continue
            }
            if (isRule(line)) {
                out += MdRule
                i += 1
                continue
            }
            if (i + 1 < lines.size && line.contains('|') && tableSeparator.matches(lines[i + 1])) {
                val header = cells(line)
                val rows = mutableListOf<List<String>>()
                i += 2
                while (i < lines.size && lines[i].contains('|') && lines[i].isNotBlank()) {
                    rows += cells(lines[i])
                    i += 1
                }
                out += MdTable(header, rows)
                continue
            }
            if (bullet.matches(line)) {
                val items = mutableListOf<String>()
                while (i < lines.size && bullet.matches(lines[i])) {
                    items += bullet.matchEntire(lines[i])!!.groupValues[1]
                    i += 1
                }
                out += MdBullets(items)
                continue
            }
            if (ordered.matches(line)) {
                val items = mutableListOf<String>()
                while (i < lines.size && ordered.matches(lines[i])) {
                    items += ordered.matchEntire(lines[i])!!.groupValues[1]
                    i += 1
                }
                out += MdNumbered(items)
                continue
            }
            if (line.trimStart().startsWith(">")) {
                val quote = mutableListOf<String>()
                while (i < lines.size && lines[i].trimStart().startsWith(">")) {
                    quote += lines[i].trimStart().removePrefix(">").trimStart()
                    i += 1
                }
                out += MdQuote(quote.joinToString("\n"))
                continue
            }
            val paragraph = mutableListOf(line.trim())
            i += 1
            while (i < lines.size && lines[i].isNotBlank() && !startsBlock(lines, i)) {
                paragraph += lines[i].trim()
                i += 1
            }
            out += MdParagraph(paragraph.joinToString(" "))
        }
        return out
    }

    /** Inline spans in source order; unknown markers stay literal. */
    fun inlines(text: String): List<MdInline> {
        val source = decodeEntities(text)
        val out = mutableListOf<MdInline>()
        val plain = StringBuilder()
        fun flush() {
            if (plain.isNotEmpty()) {
                out += MdInline(MdKind.TEXT, plain.toString())
                plain.clear()
            }
        }
        var i = 0
        while (i < source.length) {
            val c = source[i]
            if (c == '`') {
                val end = source.indexOf('`', i + 1)
                if (end > i + 1) {
                    flush()
                    out += MdInline(MdKind.CODE, source.substring(i + 1, end))
                    i = end + 1
                    continue
                }
            }
            if (source.startsWith("**", i)) {
                val end = source.indexOf("**", i + 2)
                if (end > i + 2) {
                    flush()
                    out += MdInline(MdKind.BOLD, source.substring(i + 2, end))
                    i = end + 2
                    continue
                }
            }
            if (c == '*' || c == '_') {
                val end = source.indexOf(c, i + 1)
                val opens = (i == 0 || source[i - 1].isWhitespace())
                if (end > i + 1 && opens && !source[i + 1].isWhitespace()) {
                    flush()
                    out += MdInline(MdKind.ITALIC, source.substring(i + 1, end))
                    i = end + 1
                    continue
                }
            }
            if (c == '[') {
                val close = source.indexOf("](", i + 1)
                if (close > i + 1) {
                    val end = source.indexOf(')', close + 2)
                    if (end > close + 2) {
                        flush()
                        out += MdInline(MdKind.LINK, source.substring(i + 1, close), source.substring(close + 2, end))
                        i = end + 1
                        continue
                    }
                }
            }
            plain.append(c)
            i += 1
        }
        flush()
        if (out.isEmpty()) out += MdInline(MdKind.TEXT, "")
        return out
    }

    fun decodeEntities(text: String): String {
        if ('&' !in text) return text
        val out = StringBuilder(text.length)
        var i = 0
        while (i < text.length) {
            val c = text[i]
            if (c == '&') {
                val end = text.indexOf(';', i + 1)
                if (end > i + 1 && end - i <= 12) {
                    val entity = text.substring(i + 1, end)
                    val decoded = when {
                        entity.startsWith("#x") || entity.startsWith("#X") ->
                            entity.drop(2).toIntOrNull(16)?.let(::codePoint)
                        entity.startsWith("#") -> entity.drop(1).toIntOrNull()?.let(::codePoint)
                        entity == "amp" -> "&"
                        entity == "lt" -> "<"
                        entity == "gt" -> ">"
                        entity == "quot" -> "\""
                        entity == "apos" -> "'"
                        entity == "nbsp" -> " "
                        else -> null
                    }
                    if (decoded != null) {
                        out.append(decoded)
                        i = end + 1
                        continue
                    }
                }
            }
            out.append(c)
            i += 1
        }
        return out.toString()
    }

    private fun codePoint(value: Int): String? =
        if (value in 1..0x10FFFF) String(Character.toChars(value)) else null

    private fun cells(line: String): List<String> =
        line.trim().trim('|').split('|').map { it.trim() }

    private fun startsBlock(lines: List<String>, index: Int): Boolean {
        val line = lines[index]
        if (line.trimStart().startsWith("```") || line.trimStart().startsWith(">")) return true
        if (heading.matches(line) || bullet.matches(line) || ordered.matches(line) || isRule(line)) return true
        return index + 1 < lines.size && line.contains('|') && tableSeparator.matches(lines[index + 1])
    }

    private fun isRule(line: String): Boolean {
        val trimmed = line.trim()
        if (trimmed.length < 3) return false
        val ch = trimmed[0]
        return (ch == '-' || ch == '*' || ch == '_') && trimmed.all { it == ch }
    }
}

private val taskItem = Regex("^\\[([ xX])]\\s+(.+)$")

/** Render model Markdown with a small block set and tappable links. */
@Composable
fun MarkdownText(
    markdown: String,
    modifier: Modifier = Modifier,
    style: TextStyle = MaterialTheme.typography.bodyLarge,
    color: Color = MaterialTheme.colorScheme.onSurface,
) {
    val blocks = remember(markdown) { Markdown.blocks(markdown) }
    Column(modifier, verticalArrangement = Arrangement.spacedBy(DshSpace.xs)) {
        blocks.forEach { block ->
            when (block) {
                is MdHeading -> InlineText(
                    text = block.text,
                    style = if (block.level <= 2) {
                        MaterialTheme.typography.titleMedium
                    } else {
                        MaterialTheme.typography.titleSmall
                    },
                    color = color,
                )

                is MdParagraph -> InlineText(block.text, style, color)

                is MdCode -> CodeBlock(block)

                is MdRule -> HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)

                is MdQuote -> Column(
                    Modifier
                        .fillMaxWidth()
                        .background(
                            MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.45f),
                            RoundedCornerShape(DshRadius.sm),
                        )
                        .padding(DshSpace.sm),
                ) {
                    InlineText(
                        block.text,
                        MaterialTheme.typography.bodyMedium,
                        MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }

                is MdBullets -> Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    block.items.forEach { item ->
                        val task = taskItem.matchEntire(item.trim())
                        val marker = when {
                            task == null -> "•"
                            task.groupValues[1].equals("x", ignoreCase = true) -> "☑"
                            else -> "☐"
                        }
                        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(DshSpace.xs)) {
                            Text(marker, style = style, color = MaterialTheme.colorScheme.onSurfaceVariant)
                            InlineText(
                                task?.groupValues?.get(2) ?: item,
                                style,
                                color,
                                Modifier.weight(1f),
                            )
                        }
                    }
                }

                is MdNumbered -> Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    block.items.forEachIndexed { index, item ->
                        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(DshSpace.xs)) {
                            Text("${index + 1}.", style = style, color = MaterialTheme.colorScheme.onSurfaceVariant)
                            InlineText(item, style, color, Modifier.weight(1f))
                        }
                    }
                }

                is MdTable -> TableBlock(block.header, block.rows)
            }
        }
    }
}

@Composable
private fun CodeBlock(block: MdCode) {    Column(
        Modifier
            .fillMaxWidth()
            .background(MaterialTheme.colorScheme.surfaceVariant, RoundedCornerShape(DshRadius.sm))
            .padding(DshSpace.sm),
        verticalArrangement = Arrangement.spacedBy(2.dp),
    ) {
        block.language?.let {
            Text(
                it,
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
        SelectionContainer {
            Text(
                block.text,
                style = MaterialTheme.typography.bodySmall.copy(fontFamily = FontFamily.Monospace),
            )
        }
    }
}

@Composable
private fun TableBlock(header: List<String>, rows: List<List<String>>) {
    val columns = maxOf(header.size, rows.maxOfOrNull { it.size } ?: 0).coerceAtLeast(1)
    Column(
        Modifier
            .fillMaxWidth()
            .background(
                MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.35f),
                RoundedCornerShape(DshRadius.sm),
            )
            .padding(DshSpace.xs),
        verticalArrangement = Arrangement.spacedBy(2.dp),
    ) {
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(DshSpace.xs)) {
            repeat(columns) { column ->
                Text(
                    header.getOrNull(column).orEmpty(),
                    style = MaterialTheme.typography.labelMedium,
                    modifier = Modifier.weight(1f),
                )
            }
        }
        HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
        rows.forEach { row ->
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(DshSpace.xs)) {
                repeat(columns) { column ->
                    Text(
                        row.getOrNull(column).orEmpty(),
                        style = MaterialTheme.typography.bodySmall,
                        modifier = Modifier.weight(1f),
                    )
                }
            }
        }
    }
}

@Composable
private fun InlineText(text: String, style: TextStyle, color: Color, modifier: Modifier = Modifier) {
    val linkColor = MaterialTheme.colorScheme.primary
    val codeBackground = MaterialTheme.colorScheme.surfaceVariant
    val annotated = remember(text, linkColor, codeBackground) {
        buildInline(text, linkColor, codeBackground)
    }
    val uriHandler = LocalUriHandler.current
    var layout by remember { mutableStateOf<TextLayoutResult?>(null) }
    Text(
        text = annotated,
        style = style,
        color = color,
        modifier = modifier.pointerInput(annotated) {
            detectTapGestures { position ->
                val result = layout ?: return@detectTapGestures
                val offset = result.getOffsetForPosition(position)
                annotated.getStringAnnotations("URL", offset, offset).firstOrNull()?.let {
                    runCatching { uriHandler.openUri(it.item) }
                }
            }
        },
        onTextLayout = { layout = it },
    )
}

private fun buildInline(text: String, linkColor: Color, codeBackground: Color): AnnotatedString =
    buildAnnotatedString {
        Markdown.inlines(text).forEach { segment ->
            when (segment.kind) {
                MdKind.TEXT -> append(segment.text)
                MdKind.BOLD -> withStyle(SpanStyle(fontWeight = FontWeight.Bold)) { append(segment.text) }
                MdKind.ITALIC -> withStyle(SpanStyle(fontStyle = androidx.compose.ui.text.font.FontStyle.Italic)) {
                    append(segment.text)
                }

                MdKind.CODE -> withStyle(
                    SpanStyle(fontFamily = FontFamily.Monospace, background = codeBackground),
                ) { append(segment.text) }

                MdKind.LINK -> {
                    val url = segment.url
                    if (url != null) pushStringAnnotation("URL", url)
                    withStyle(SpanStyle(color = linkColor, textDecoration = TextDecoration.Underline)) {
                        append(segment.text)
                    }
                    if (url != null) pop()
                }
            }
        }
    }
