package com.hony.dsh.mobile.ui

import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.hony.dsh.mobile.data.LinkState
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/** 连接状态小胶囊：重连中 n/m · 已连接 · 离线。 */
@Composable
fun LinkStatus(link: LinkState, modifier: Modifier = Modifier) {
    val (text, color) = when (link) {
        is LinkState.Connecting -> "重连中 ${link.attempt}/${link.total}" to Color(0xFF8A5A00)
        LinkState.Connected -> "已连接" to Color(0xFF2E7D32)
        is LinkState.Offline -> "离线" to MaterialTheme.colorScheme.error
    }
    Surface(
        color = color.copy(alpha = 0.12f),
        shape = RoundedCornerShape(50),
        modifier = modifier,
    ) {
        Text(
            text = text,
            color = color,
            fontSize = 12.sp,
            modifier = Modifier.padding(horizontal = 10.dp, vertical = 4.dp),
        )
    }
}

fun clockTime(ms: Long): String {
    if (ms <= 0) return ""
    return SimpleDateFormat("HH:mm", Locale.getDefault()).format(Date(ms))
}

fun relativeTime(ms: Long): String {
    if (ms <= 0) return ""
    val diff = System.currentTimeMillis() - ms
    return when {
        diff < 60_000 -> "刚刚"
        diff < 3_600_000 -> "${diff / 60_000} 分钟前"
        diff < 86_400_000 -> "${diff / 3_600_000} 小时前"
        diff < 7 * 86_400_000L -> "${diff / 86_400_000} 天前"
        else -> SimpleDateFormat("MM-dd", Locale.getDefault()).format(Date(ms))
    }
}
