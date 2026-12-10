package com.hony.dsh.mobile.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.hony.dsh.mobile.core.model.interaction.QuestionAnswer
import com.hony.dsh.mobile.core.model.session.ChatMessage
import com.hony.dsh.mobile.data.ConversationController

@Composable
fun ConversationScreen(
    computerName: String,
    fallbackTitle: String,
    state: ConversationController.State,
    onBack: () -> Unit,
    onSend: (String) -> Unit,
    onLoadMore: () -> Unit,
    onDismissError: () -> Unit,
    onAllow: () -> Unit,
    onReject: () -> Unit,
    onAnswer: (List<QuestionAnswer>) -> Unit,
    onDismissInteractionError: () -> Unit,
) {
    var input by rememberSaveable { mutableStateOf("") }
    val listState = rememberLazyListState()
    val itemCount = state.messages.size + if (state.draft.isNotBlank()) 1 else 0

    LaunchedEffect(itemCount, state.draft.length) {
        if (itemCount <= 0) return@LaunchedEffect
        withFrameNanos { }
        val total = listState.layoutInfo.totalItemsCount
        if (total > 0) listState.scrollToItem(total - 1)
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .imePadding(),
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 12.dp, vertical = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            TextButton(onClick = onBack) { Text("返回") }
            Column(modifier = Modifier.weight(1f)) {
                Text(
                    text = state.title.ifBlank { fallbackTitle }.ifBlank { "会话" },
                    fontWeight = FontWeight.SemiBold,
                    fontSize = 17.sp,
                    maxLines = 1,
                )
                Text(text = computerName, fontSize = 11.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
            LinkStatus(state.link)
        }
        HorizontalDivider()

        LazyColumn(
            state = listState,
            modifier = Modifier
                .fillMaxWidth()
                .weight(1f),
            contentPadding = PaddingValues(12.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            if (state.hasMore) {
                item(key = "load-more") {
                    TextButton(onClick = onLoadMore) { Text("加载更早的消息") }
                }
            }
            items(state.messages, key = { it.id }) { message ->
                MessageBubble(message)
            }
            if (state.draft.isNotBlank()) {
                item(key = "draft") {
                    MessageBubble(
                        message = ChatMessage(
                            id = "draft",
                            role = "assistant",
                            text = state.draft,
                            time = 0,
                        ),
                        streaming = true,
                    )
                }
            } else if (state.running) {
                item(key = "thinking") {
                    Text(
                        text = "正在思考…",
                        fontSize = 12.sp,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
            }
            if (state.authFailed) {
                item(key = "auth-failed") {
                    Text(
                        text = "这台电脑已解绑本机或凭据过期。回到首页删除这台电脑后重新扫码。",
                        fontSize = 12.sp,
                        color = MaterialTheme.colorScheme.error,
                    )
                }
            }
        }

        state.approval?.let { approval ->
            Column(modifier = Modifier.padding(horizontal = 12.dp, vertical = 4.dp)) {
                ApprovalCard(
                    approval = approval,
                    busy = state.interactionBusy,
                    onAllow = onAllow,
                    onReject = onReject,
                )
            }
        }
        state.question?.let { question ->
            Column(modifier = Modifier.padding(horizontal = 12.dp, vertical = 4.dp)) {
                QuestionCard(
                    question = question,
                    busy = state.interactionBusy,
                    onSubmit = onAnswer,
                )
            }
        }
        state.interactionError?.let { message ->
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 12.dp, vertical = 4.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(
                    text = message,
                    fontSize = 12.sp,
                    color = MaterialTheme.colorScheme.error,
                    modifier = Modifier.weight(1f),
                )
                TextButton(onClick = onDismissInteractionError) { Text("知道了") }
            }
        }

        state.error?.let { message ->
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 12.dp, vertical = 4.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(
                    text = message,
                    fontSize = 12.sp,
                    color = MaterialTheme.colorScheme.error,
                    modifier = Modifier.weight(1f),
                )
                TextButton(onClick = onDismissError) { Text("知道了") }
            }
        }

        HorizontalDivider()
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(12.dp),
            verticalAlignment = Alignment.Bottom,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            OutlinedTextField(
                value = input,
                onValueChange = { input = it },
                modifier = Modifier.weight(1f),
                placeholder = { Text("发消息给 DSH…") },
                maxLines = 5,
                enabled = !state.authFailed,
            )
            Button(
                onClick = {
                    val text = input.trim()
                    if (text.isNotEmpty()) {
                        onSend(text)
                        input = ""
                    }
                },
                enabled = !state.authFailed && input.isNotBlank() && !state.sending,
            ) {
                Text(if (state.sending) "发送中" else "发送")
            }
        }
    }
}

@Composable
private fun MessageBubble(message: ChatMessage, streaming: Boolean = false) {
    var expanded by rememberSaveable(message.id) { mutableStateOf(false) }
    val isUser = message.role == "user"
    val longText = message.text.length > 600

    Column(
        modifier = Modifier.fillMaxWidth(),
        horizontalAlignment = if (isUser) Alignment.End else Alignment.Start,
    ) {
        Surface(
            shape = RoundedCornerShape(12.dp),
            color = if (isUser) {
                MaterialTheme.colorScheme.primaryContainer
            } else {
                MaterialTheme.colorScheme.surfaceVariant
            },
            modifier = Modifier.widthIn(max = 320.dp),
        ) {
            Column(
                modifier = Modifier.padding(10.dp),
                verticalArrangement = Arrangement.spacedBy(4.dp),
            ) {
                Text(
                    text = if (isUser) "我" else "DSH",
                    fontSize = 11.sp,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                if (longText && !expanded) {
                    Text(
                        text = message.text.take(600).trimEnd() + "…",
                        fontSize = 15.sp,
                        lineHeight = 22.sp,
                    )
                    TextButton(onClick = { expanded = true }) { Text("展开全文") }
                } else {
                    MarkdownText(text = message.text)
                    if (longText) {
                        TextButton(onClick = { expanded = false }) { Text("收起") }
                    }
                }
                if (streaming) {
                    Text(
                        text = "正在输入…",
                        fontSize = 11.sp,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
            }
        }
        clockTime(message.time).takeIf { it.isNotBlank() }?.let { time ->
            Text(
                text = time,
                fontSize = 11.sp,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.padding(horizontal = 4.dp, vertical = 2.dp),
            )
        }
    }
}
