package dev.dsh.mobile.ui

import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter

/** Short, local, and stable: "刚刚" / "12 分钟前" / "昨天 18:20" / "03-14 09:12". */
fun relativeTime(epochMs: Long, now: Long = System.currentTimeMillis()): String {
    if (epochMs <= 0) return ""
    val diff = now - epochMs
    if (diff < 60_000) return "刚刚"
    if (diff < 3_600_000) return "${diff / 60_000} 分钟前"
    if (diff < 86_400_000) return "${diff / 3_600_000} 小时前"
    val instant = Instant.ofEpochMilli(epochMs).atZone(ZoneId.systemDefault())
    val today = Instant.ofEpochMilli(now).atZone(ZoneId.systemDefault()).toLocalDate()
    return when (instant.toLocalDate()) {
        today.minusDays(1) -> "昨天 " + instant.format(DateTimeFormatter.ofPattern("HH:mm"))
        else -> instant.format(DateTimeFormatter.ofPattern("MM-dd HH:mm"))
    }
}

/** Wall-clock time used inside message cards. */
fun clockTime(epochMs: Long): String =
    Instant.ofEpochMilli(epochMs).atZone(ZoneId.systemDefault()).format(DateTimeFormatter.ofPattern("HH:mm"))
