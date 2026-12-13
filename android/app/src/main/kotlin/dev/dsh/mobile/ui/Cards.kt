package dev.dsh.mobile.ui

import android.graphics.BitmapFactory
import android.util.Base64
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material.icons.Icons
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.Checkbox
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import dev.dsh.mobile.core.design.DshRadius
import dev.dsh.mobile.core.design.DshSpace
import dev.dsh.mobile.core.design.MarkdownText
import dev.dsh.mobile.core.design.MetaChip
import dev.dsh.mobile.core.design.ReasoningBlock
import dev.dsh.mobile.core.model.ChatMessage
import dev.dsh.mobile.core.model.ContextNode
import dev.dsh.mobile.core.model.FileAttachmentRef
import dev.dsh.mobile.core.model.ImageAttachmentRef
import dev.dsh.mobile.core.model.PendingApproval
import dev.dsh.mobile.core.model.PendingQuestion
import dev.dsh.mobile.core.model.QuestionAnswerItem
import dev.dsh.mobile.core.model.QuestionPrompt
import dev.dsh.mobile.core.model.ToolNode

@Composable
fun MessageBubble(
    message: ChatMessage,
    pending: Boolean = false,
    images: Map<String, String> = emptyMap(),
    onLoadImage: (ImageAttachmentRef) -> Unit = {},
    onOpenImage: (String) -> Unit = {},
) {
    if (message.role == "user") {
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
            Column(
                Modifier
                    .widthIn(max = 320.dp)
                    .background(
                        MaterialTheme.colorScheme.primaryContainer,
                        RoundedCornerShape(DshRadius.lg, DshRadius.lg, DshRadius.xs, DshRadius.lg),
                    )
                    .padding(horizontal = DshSpace.md, vertical = DshSpace.sm),
                verticalArrangement = Arrangement.spacedBy(DshSpace.xs),
            ) {
                message.attachments.forEach { attachment ->
                    when (attachment) {
                        is ImageAttachmentRef -> AttachmentImage(
                            attachment,
                            images[attachment.attachmentId],
                            onLoad = { onLoadImage(attachment) },
                            onOpen = { onOpenImage(attachment.attachmentId) },
                        )

                        is FileAttachmentRef -> Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(DshSpace.xs),
                        ) {
                            Text(
                                attachment.name.ifBlank { "附件" },
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onPrimaryContainer,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                            )
                        }
                    }
                }
                if (message.text.isNotBlank()) {
                    SelectionContainer {
                        Text(
                            message.text,
                            style = MaterialTheme.typography.bodyLarge,
                            color = MaterialTheme.colorScheme.onPrimaryContainer,
                        )
                    }
                }
                if (pending) {
                    Text(
                        "发送中…",
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.onPrimaryContainer.copy(alpha = 0.7f),
                        modifier = Modifier.padding(top = 2.dp),
                    )
                }
            }
        }
        return
    }

    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(DshSpace.xs)) {
        message.reasoning?.takeIf { it.isNotBlank() }?.let { ReasoningBlock(it) }
        if (message.text.isNotBlank()) {
            SelectionContainer {
                MarkdownText(message.text)
            }
        }
    }
}

/**
 * One user-message image: a thumbnail when its bytes are cached, otherwise a
 * tap-to-load row. Decoding happens from the base64 the Host returned.
 */
@Composable
private fun AttachmentImage(
    attachment: ImageAttachmentRef,
    base64: String?,
    onLoad: () -> Unit,
    onOpen: () -> Unit,
) {
    val bitmap = remember(base64) {
        base64?.let {
            runCatching {
                val bytes = Base64.decode(it, Base64.DEFAULT)
                BitmapFactory.decodeByteArray(bytes, 0, bytes.size)?.asImageBitmap()
            }.getOrNull()
        }
    }
    if (bitmap != null) {
        Image(
            bitmap = bitmap,
            contentDescription = attachment.name ?: "图片",
            contentScale = ContentScale.Fit,
            modifier = Modifier
                .heightIn(max = 220.dp)
                .clickable(onClick = onOpen),
        )
    } else {
        Row(
            Modifier
                .clickable(onClick = onLoad)
                .padding(vertical = 2.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(DshSpace.xs),
        ) {
            Text(
                attachment.name ?: "图片（点击加载）",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onPrimaryContainer,
            )
        }
    }
}

@Composable
fun DraftBubble(text: String, reasoning: String) {
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(DshSpace.xs)) {
        if (reasoning.isNotBlank()) ReasoningBlock(reasoning)
        if (text.isNotBlank()) {
            Text(
                text = text + " ▍",
                style = MaterialTheme.typography.bodyLarge,
                color = MaterialTheme.colorScheme.onSurface,
            )
        } else {
            Text("正在思考…", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
    }
}

@Composable
fun ToolCard(node: ToolNode) {
    var expanded by remember(node.callId) { mutableStateOf(false) }
    Card(
        Modifier.fillMaxWidth(),
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
        border = androidx.compose.foundation.BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant),
    ) {
        Column(Modifier.padding(DshSpace.md), verticalArrangement = Arrangement.spacedBy(DshSpace.xs)) {
            Row(
                Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(DshSpace.sm),
            ) {
                Text(node.name, style = MaterialTheme.typography.labelLarge)
                Text(
                    text = toolHeading(node),
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f),
                )
                MetaChip(
                    when (node.status) {
                        "running" -> "运行中"
                        "error" -> "失败"
                        else -> "完成"
                    },
                )
            }

            Row(horizontalArrangement = Arrangement.spacedBy(DshSpace.xs)) {
                node.meta?.kind?.let { MetaChip(it) }
                node.meta?.exitCode?.let { MetaChip("exit $it") }
                if (node.meta?.additions != null || node.meta?.deletions != null) {
                    MetaChip("+${node.meta?.additions ?: 0} −${node.meta?.deletions ?: 0}")
                }
                node.meta?.path?.let { MetaChip(it) }
                if (node.meta?.truncated == true) MetaChip("已截断")
            }

            node.summary?.takeIf { !expanded && node.status != "running" && !it.startsWith("<") }?.let { summary ->
                Text(
                    summary,
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                )
            }

            if (expanded) {
                node.arguments?.let {
                    Text("参数", style = MaterialTheme.typography.labelMedium)
                    Text(
                        it.toString(),
                        style = MaterialTheme.typography.bodySmall.copy(fontFamily = FontFamily.Monospace),
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
                node.output?.let {
                    Text("输出", style = MaterialTheme.typography.labelMedium)
                    SelectionContainer {
                        Text(
                            it,
                            style = MaterialTheme.typography.bodySmall.copy(fontFamily = FontFamily.Monospace),
                            modifier = Modifier
                                .fillMaxWidth()
                                .background(MaterialTheme.colorScheme.surfaceVariant, RoundedCornerShape(DshRadius.sm))
                                .padding(DshSpace.sm),
                        )
                    }
                }
            }

            if (node.summary != null || node.output != null || node.arguments != null) {
                TextButton(onClick = { expanded = !expanded }) {
                    Text(if (expanded) "收起" else "展开")
                }
            }
        }
    }
}

@Composable
fun ApprovalCard(approval: PendingApproval, onAnswer: (String) -> Unit) {
    Card(
        Modifier.fillMaxWidth(),
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
        border = androidx.compose.foundation.BorderStroke(1.dp, MaterialTheme.colorScheme.outline),
    ) {
        Column(Modifier.padding(DshSpace.md), verticalArrangement = Arrangement.spacedBy(DshSpace.sm)) {
            Text("需要审批", style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.primary)
            approval.toolName?.let { Text(it, style = MaterialTheme.typography.titleMedium) }
            approval.reason?.takeIf { it.isNotBlank() }?.let {
                Text(it, style = MaterialTheme.typography.bodyMedium)
            }
            Row(horizontalArrangement = Arrangement.spacedBy(DshSpace.sm)) {
                TextButton(onClick = { onAnswer("rejected") }) { Text("拒绝") }
                Button(onClick = { onAnswer("allowed-once") }) { Text("允许一次") }
            }
        }
    }
}

@Composable
fun QuestionCard(question: PendingQuestion, onSubmit: (List<QuestionAnswerItem>) -> Unit) {
    val selections = remember(question.rpcId) {
        question.questions.associate { it.id to mutableStateOf<Set<String>>(emptySet()) }
    }
    val customs = remember(question.rpcId) {
        question.questions.associate { it.id to mutableStateOf("") }
    }

    Card(
        Modifier.fillMaxWidth(),
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
        border = androidx.compose.foundation.BorderStroke(1.dp, MaterialTheme.colorScheme.outline),
    ) {
        Column(Modifier.padding(DshSpace.md), verticalArrangement = Arrangement.spacedBy(DshSpace.md)) {
            Text("需要你的选择", style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.primary)
            question.questions.forEach { prompt ->
                QuestionBlock(
                    prompt = prompt,
                    selected = selections.getValue(prompt.id).value,
                    custom = customs.getValue(prompt.id).value,
                    onSelect = { label ->
                        val state = selections.getValue(prompt.id)
                        state.value = if (prompt.multiSelect) {
                            if (label in state.value) state.value - label else state.value + label
                        } else {
                            setOf(label)
                        }
                    },
                    onCustom = { customs.getValue(prompt.id).value = it },
                )
            }
            Button(
                onClick = {
                    onSubmit(
                        question.questions.map { prompt ->
                            QuestionAnswerItem(
                                id = prompt.id,
                                selected = selections.getValue(prompt.id).value.toList(),
                                custom = customs.getValue(prompt.id).value.trim().ifBlank { null },
                            )
                        },
                    )
                },
            ) { Text("提交") }
        }
    }
}

@Composable
private fun QuestionBlock(
    prompt: QuestionPrompt,
    selected: Set<String>,
    custom: String,
    onSelect: (String) -> Unit,
    onCustom: (String) -> Unit,
) {
    Column(verticalArrangement = Arrangement.spacedBy(DshSpace.xs)) {
        prompt.header?.let {
            Text(it, style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        Text(prompt.question, style = MaterialTheme.typography.bodyLarge)
        prompt.detail?.let {
            Text(it, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        prompt.options.orEmpty().forEach { option ->
            Row(
                Modifier
                    .fillMaxWidth()
                    .padding(vertical = 2.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                if (prompt.multiSelect) {
                    Checkbox(checked = option.label in selected, onCheckedChange = { onSelect(option.label) })
                } else {
                    RadioButton(selected = option.label in selected, onClick = { onSelect(option.label) })
                }
                Column(Modifier.padding(start = DshSpace.xs)) {
                    Text(option.label, style = MaterialTheme.typography.bodyMedium)
                    option.description?.let {
                        Text(
                            it,
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                }
            }
        }
        OutlinedTextField(
            value = custom,
            onValueChange = onCustom,
            label = { Text("其他答案（可选）") },
            singleLine = true,
            modifier = Modifier.fillMaxWidth(),
        )
    }
}

/**
 * Injected context is not user speech: it stays collapsed to two preview lines
 * and expands in place, matching the desktop disclosure.
 */
@Composable
fun ContextCard(node: ContextNode) {
    var open by remember(node.id) { mutableStateOf(false) }
    Column(
        Modifier
            .fillMaxWidth()
            .padding(horizontal = DshSpace.lg)
            .background(
                MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.4f),
                RoundedCornerShape(DshRadius.md),
            )
            .clickable { open = !open }
            .padding(DshSpace.sm),
        verticalArrangement = Arrangement.spacedBy(2.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(
                contextLabel(node.sourceKind),
                style = MaterialTheme.typography.labelMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.weight(1f),
            )
            Text(
                if (open) "收起" else "展开",
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.primary,
            )
        }
        Text(
            if (open) contextBody(node.text) else contextPreview(node.text),
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            maxLines = if (open) Int.MAX_VALUE else 2,
            overflow = TextOverflow.Ellipsis,
        )
        if (open && node.truncated) {
            Text(
                "内容已截断",
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
    }
}

/** Skill results arrive wrapped in an XML tag; never use that as the heading. */
private fun toolHeading(node: ToolNode): String =
    node.title ?: node.summary?.takeUnless { it.startsWith("<") } ?: ""

private fun contextLabel(kind: String): String = when (kind) {
    "runtime-context" -> "环境上下文"
    "time-context" -> "时间上下文"
    "skill-catalog" -> "技能目录"
    else -> "上下文 · $kind"
}

/** The wrapper tags are protocol plumbing, not content. */
private fun contextBody(text: String): String = text.lineSequence()
    .filterNot { it.trim() == "<system-reminder>" || it.trim() == "</system-reminder>" }
    .joinToString("\n")
    .trim()
    .ifBlank { "（空上下文）" }

/** Skip the wrapper tags so the collapsed form starts with readable content. */
private fun contextPreview(text: String): String = contextBody(text).lineSequence()
    .map { it.trim() }
    .filter { it.isNotEmpty() }
    .take(2)
    .joinToString(" ")
