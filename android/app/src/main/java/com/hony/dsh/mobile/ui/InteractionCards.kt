package com.hony.dsh.mobile.ui

import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.hony.dsh.mobile.core.model.interaction.PendingApproval
import com.hony.dsh.mobile.core.model.interaction.PendingQuestion
import com.hony.dsh.mobile.core.model.interaction.QuestionAnswer

/**
 * 审批卡：地板文案（事实行）+ 原始命令 + 原因，两个按钮与宿主结论词一一对应。
 *
 * 允许只给「一次」：宿主没有长期授权的结论词，多给一个按钮就是假承诺。
 */
@Composable
fun ApprovalCard(
    approval: PendingApproval,
    busy: Boolean,
    onAllow: () -> Unit,
    onReject: () -> Unit,
) {
    Card(
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.secondaryContainer),
        modifier = Modifier.fillMaxWidth(),
    ) {
        Column(
            modifier = Modifier.padding(12.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Row(verticalAlignment = androidx.compose.ui.Alignment.CenterVertically) {
                Text(text = "需要你允许", fontWeight = FontWeight.SemiBold)
                Spacer(modifier = Modifier.width(8.dp))
                if (approval.toolName.isNotBlank()) {
                    Text(
                        text = approval.toolName,
                        fontFamily = FontFamily.Monospace,
                        fontSize = 12.sp,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
                Spacer(modifier = Modifier.weight(1f))
                if (busy) CircularProgressIndicator(modifier = Modifier.size(16.dp), strokeWidth = 2.dp)
            }
            if (approval.fact.isNotBlank()) {
                Text(
                    text = approval.fact,
                    fontWeight = if (approval.factHighlight) FontWeight.Bold else FontWeight.Normal,
                )
            }
            if (approval.command.isNotBlank()) {
                Surface(
                    shape = RoundedCornerShape(6.dp),
                    color = MaterialTheme.colorScheme.surface,
                ) {
                    Row(
                        modifier = Modifier
                            .horizontalScroll(rememberScrollState())
                            .padding(8.dp),
                    ) {
                        Text(text = approval.command, fontFamily = FontFamily.Monospace, fontSize = 12.sp)
                    }
                }
            }
            if (approval.reason.isNotBlank()) {
                Text(
                    text = approval.reason,
                    fontSize = 12.sp,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Button(onClick = onAllow, enabled = !busy) { Text("允许一次") }
                OutlinedButton(onClick = onReject, enabled = !busy) { Text("拒绝") }
            }
        }
    }
}

/**
 * 提问卡：选项用可点方块（单选/多选），每题都留一个自填框。
 *
 * 提交条件是「每题要么选了选项，要么填了自定义」，与宿主 `normalizeAnswers` 的校验对齐。
 */
@Composable
fun QuestionCard(
    question: PendingQuestion,
    busy: Boolean,
    onSubmit: (List<QuestionAnswer>) -> Unit,
) {
    val selections = remember(question.rpcId) { mutableStateMapOf<String, Set<String>>() }
    val customs = remember(question.rpcId) { mutableStateMapOf<String, String>() }

    Card(
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceVariant),
        modifier = Modifier.fillMaxWidth(),
    ) {
        Column(
            modifier = Modifier.padding(12.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Row(verticalAlignment = androidx.compose.ui.Alignment.CenterVertically) {
                Text(text = "DSH 在问你", fontWeight = FontWeight.SemiBold)
                Spacer(modifier = Modifier.weight(1f))
                if (busy) CircularProgressIndicator(modifier = Modifier.size(16.dp), strokeWidth = 2.dp)
            }

            question.questions.forEach { prompt ->
                Text(
                    text = prompt.header.ifBlank { prompt.question },
                    fontWeight = FontWeight.Medium,
                )
                if (prompt.header.isNotBlank() && prompt.question.isNotBlank()) {
                    Text(text = prompt.question, fontSize = 13.sp)
                }
                if (prompt.detail.isNotBlank()) {
                    Surface(
                        shape = RoundedCornerShape(6.dp),
                        color = MaterialTheme.colorScheme.surface,
                    ) {
                        Column(
                            modifier = Modifier
                                .heightIn(max = 200.dp)
                                .verticalScroll(rememberScrollState())
                                .padding(8.dp),
                        ) {
                            Text(text = prompt.detail, fontSize = 12.sp, lineHeight = 18.sp)
                        }
                    }
                }

                prompt.options.forEach { option ->
                    val selected = selections[prompt.id].orEmpty().contains(option.label)
                    Surface(
                        shape = RoundedCornerShape(8.dp),
                        color = if (selected) {
                            MaterialTheme.colorScheme.primaryContainer
                        } else {
                            MaterialTheme.colorScheme.surface
                        },
                        modifier = Modifier
                            .fillMaxWidth()
                            .clickable(enabled = !busy) {
                                selections[prompt.id] = if (prompt.multiSelect) {
                                    val current = selections[prompt.id].orEmpty()
                                    if (option.label in current) current - option.label else current + option.label
                                } else {
                                    setOf(option.label)
                                }
                            },
                    ) {
                        Column(modifier = Modifier.padding(10.dp)) {
                            Text(text = option.label, fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Normal)
                            if (option.description.isNotBlank()) {
                                Text(
                                    text = option.description,
                                    fontSize = 12.sp,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                                )
                            }
                        }
                    }
                }

                OutlinedTextField(
                    value = customs[prompt.id].orEmpty(),
                    onValueChange = { customs[prompt.id] = it },
                    label = { Text("其他回答（可选）") },
                    minLines = 1,
                    maxLines = 4,
                    enabled = !busy,
                    modifier = Modifier.fillMaxWidth(),
                )
            }

            val ready = question.questions.all { prompt ->
                !selections[prompt.id].isNullOrEmpty() || !customs[prompt.id].isNullOrBlank()
            }
            Button(
                onClick = {
                    onSubmit(
                        question.questions.map { prompt ->
                            QuestionAnswer(
                                id = prompt.id,
                                selected = selections[prompt.id]?.toList().orEmpty(),
                                custom = customs[prompt.id]?.trim()?.takeIf { it.isNotEmpty() },
                            )
                        },
                    )
                },
                enabled = !busy && ready,
                modifier = Modifier.fillMaxWidth(),
            ) {
                Text("提交回答")
            }
        }
    }
}
