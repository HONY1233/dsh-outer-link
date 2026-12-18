package dev.dsh.mobile

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import androidx.core.app.NotificationCompat
import dev.dsh.mobile.data.ConversationState
import dev.dsh.mobile.core.model.PendingApproval
import dev.dsh.mobile.core.model.PendingQuestion

/** Tracks whether any activity is visible, without pulling in lifecycle-process. */
object AppVisibility {
    @Volatile
    private var started = 0

    val isForeground: Boolean get() = started > 0

    fun enter() {
        started++
    }

    fun exit() {
        if (started > 0) started--
    }
}

/**
 * Infer a sandbox escalation tier from the Host approval reason.
 * Matches `escalate sandbox to <tier>` and the two closed tiers.
 */
fun approvalEscalationTier(reason: String?): String? {
    val text = reason.orEmpty()
    val match = Regex("escalate sandbox to\\s+([a-z-]+)", RegexOption.IGNORE_CASE).find(text)
    val parsed = match?.groupValues?.getOrNull(1)?.lowercase()
    if (parsed == "workspace-write" || parsed == "danger-full-access") return parsed
    if (text.contains("danger-full-access")) return "danger-full-access"
    if (text.contains("workspace-write")) return "workspace-write"
    return null
}

/**
 * Posts a high-priority notification when an approval or question arrives while
 * the app is in the background. The conversation screen is the source of truth;
 * this only mirrors the pending set so the user notices it from outside.
 */
object InteractionAlerts {
    private const val CHANNEL_ID = "dsh-actions"
    private const val ID_BASE = 1000

    /** Notification ids currently posted, so stale ones can be cancelled. */
    private val posted = mutableMapOf<Int, String>()

    /**
     * Stable dedup key for one pending set: each interaction prefers its rpcId,
     * falling back to the session watermark only when the host omitted it.
     */
    fun notificationDedupKey(session: ConversationState): String {
        if (session.pending.isEmpty()) return "empty:${session.sessionId}"
        return session.pending
            .map { item ->
                val rpc = item.rpcId.ifBlank {
                    (item as? PendingApproval)?.approvalId.orEmpty()
                }
                if (rpc.isBlank()) "gateway:${session.sessionId}:${session.lastSeq}" else "rpc:$rpc"
            }
            .sorted()
            .joinToString("|")
    }

    fun sync(context: Context, session: ConversationState, foreground: Boolean) {
        if (session.pending.isEmpty()) {
            cancel(context, idFor(session.sessionId))
            return
        }
        if (foreground) {
            // The on-screen card is the foreground presentation; never mirror
            // it as a second notification while the app is visible.
            cancel(context, idFor(session.sessionId))
            return
        }

        val fingerprint = notificationDedupKey(session)
        val id = idFor(session.sessionId)
        val firstPost = posted[id] != fingerprint
        ensureChannel(context)
        val builder = NotificationCompat.Builder(context, CHANNEL_ID)
            .setSmallIcon(android.R.drawable.stat_notify_chat)
            .setContentTitle(title(session))
            .setContentText(body(session))
            .setStyle(NotificationCompat.BigTextStyle().bigText(body(session)))
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setCategory(NotificationCompat.CATEGORY_MESSAGE)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setAutoCancel(true)
            .setOnlyAlertOnce(!firstPost)
            .setContentIntent(openIntent(context, session))
        // A single approval can be answered from the lock screen; questions
        // still need the conversation UI.
        val approval = session.pending.singleOrNull() as? PendingApproval
        if (approval != null) {
            val rpcId = approval.rpcId.ifBlank { approval.approvalId }
            builder
                .addAction(
                    0,
                    "拒绝",
                    ApprovalActionReceiver.pendingIntent(
                        context,
                        rpcId,
                        "rejected",
                        session.sessionId,
                    ),
                )
                .addAction(
                    0,
                    "允许一次",
                    ApprovalActionReceiver.pendingIntent(
                        context,
                        rpcId,
                        "allowed-once",
                        session.sessionId,
                    ),
                )
        }
        context.getSystemService(NotificationManager::class.java).notify(id, builder.build())
        posted[id] = fingerprint
    }

    /** Remove one session's alert, e.g. after answering from the lock screen. */
    fun dismiss(context: Context, sessionId: String) {
        cancel(context, idFor(sessionId))
    }

    fun clear(context: Context) {
        for (id in posted.keys.toList()) cancel(context, id)
    }

    private fun cancel(context: Context, id: Int) {
        context.getSystemService(NotificationManager::class.java).cancel(id)
        posted.remove(id)
    }

    private fun idFor(sessionId: String): Int =
        ID_BASE + (sessionId.hashCode() and 0x7fffffff) % 1000

    private fun title(session: ConversationState): String = when {
        session.pending.size > 1 -> "${session.pending.size} 项待处理"
        session.pending.first() is PendingApproval &&
            approvalEscalationTier((session.pending.first() as PendingApproval).reason) != null ->
            "权限升级：${session.title}"
        session.pending.first() is PendingApproval -> "等待授权：${session.title}"
        else -> "需要回答：${session.title}"
    }

    private fun body(session: ConversationState): String {
        val item = session.pending.first()
        return when (item) {
            is PendingApproval -> {
                val tier = approvalEscalationTier(item.reason)
                listOfNotNull(
                    if (tier == null) null else "权限升级 · $tier",
                    item.toolName ?: "工具调用",
                    item.reason,
                ).joinToString(" · ")
            }
            is PendingQuestion -> item.questions.firstOrNull()?.question
                ?: item.questions.firstOrNull()?.header
                ?: "有一个问题等待回答"
        }
    }

    private fun openIntent(context: Context, session: ConversationState): PendingIntent {
        val intent = Intent(context, UiPrefs.target(context))
            .putExtra(StreamService.EXTRA_SESSION_ID, session.sessionId)
            .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP)
        return PendingIntent.getActivity(
            context,
            idFor(session.sessionId),
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
    }

    private fun ensureChannel(context: Context) {
        val manager = context.getSystemService(NotificationManager::class.java)
        if (manager.getNotificationChannel(CHANNEL_ID) != null) return
        manager.createNotificationChannel(
            NotificationChannel(CHANNEL_ID, "待处理事项", NotificationManager.IMPORTANCE_HIGH).apply {
                description = "审批请求与待回答的问题"
                setShowBadge(true)
            },
        )
    }
}


/**
 * Background task-completion notification. One turn end produces at most one
 * notification per session; a new turn replaces it and pending interactions
 * keep their own separate channel/notification so the same event never shows
 * twice.
 */
object TaskCompletionAlerts {
    private const val CHANNEL_ID = "dsh-tasks"
    private const val ID_BASE = 2000
    private val posted = mutableMapOf<Int, String>()

    /**
     * Decide whether a state transition is a background turn completion worth
     * notifying. Only an observed running -> idle transition for the same open
     * session qualifies; initial loads and foreground changes never notify.
     */
    fun shouldNotify(
        previous: ConversationState?,
        next: ConversationState?,
        foreground: Boolean,
    ): Boolean {
        if (foreground || previous == null || next == null) return false
        if (previous.sessionId != next.sessionId) return false
        if (!previous.running || next.running) return false
        return next.pending.isEmpty()
    }

    fun sync(context: Context, previous: ConversationState?, next: ConversationState?, foreground: Boolean) {
        if (previous != null && previous.sessionId != next?.sessionId) {
            cancel(context, previous.sessionId)
        }
        if (next == null) {
            clear(context)
            return
        }
        if (next.running) {
            cancel(context, next.sessionId)
            return
        }
        if (!shouldNotify(previous, next, foreground)) return
        val fingerprint = "${next.sessionId}:${next.lastSeq}:${next.error.orEmpty()}"
        val id = idFor(next.sessionId)
        if (posted[id] == fingerprint) return
        ensureChannel(context)
        val failed = next.error != null
        val builder = NotificationCompat.Builder(context, CHANNEL_ID)
            .setSmallIcon(android.R.drawable.stat_notify_chat)
            .setContentTitle(if (failed) "任务失败：${next.title}" else "任务完成：${next.title}")
            .setContentText(if (failed) next.error else "回复已生成，点击查看")
            .setStyle(
                NotificationCompat.BigTextStyle().bigText(
                    if (failed) next.error else "回复已生成，点击查看",
                ),
            )
            .setPriority(NotificationCompat.PRIORITY_DEFAULT)
            .setCategory(NotificationCompat.CATEGORY_STATUS)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setAutoCancel(true)
            .setContentIntent(openIntent(context, next.sessionId))
        context.getSystemService(NotificationManager::class.java).notify(id, builder.build())
        posted[id] = fingerprint
    }

    fun cancel(context: Context, sessionId: String) {
        if (sessionId.isBlank()) return
        val id = idFor(sessionId)
        context.getSystemService(NotificationManager::class.java).cancel(id)
        posted.remove(id)
    }

    fun clear(context: Context) {
        for (id in posted.keys.toList()) {
            context.getSystemService(NotificationManager::class.java).cancel(id)
            posted.remove(id)
        }
    }

    private fun idFor(sessionId: String): Int =
        ID_BASE + (sessionId.hashCode() and 0x7fffffff) % 1000

    private fun openIntent(context: Context, sessionId: String): PendingIntent {
        val intent = Intent(context, UiPrefs.target(context))
            .putExtra(StreamService.EXTRA_SESSION_ID, sessionId)
            .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP)
        return PendingIntent.getActivity(
            context,
            idFor(sessionId),
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
    }

    private fun ensureChannel(context: Context) {
        val manager = context.getSystemService(NotificationManager::class.java)
        if (manager.getNotificationChannel(CHANNEL_ID) != null) return
        manager.createNotificationChannel(
            NotificationChannel(CHANNEL_ID, "任务完成", NotificationManager.IMPORTANCE_DEFAULT).apply {
                description = "后台回合完成或失败提醒"
                setShowBadge(true)
            },
        )
    }
}
