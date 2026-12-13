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
 * Posts a high-priority notification when an approval or question arrives while
 * the app is in the background. The conversation screen is the source of truth;
 * this only mirrors the pending set so the user notices it from outside.
 */
object InteractionAlerts {
    private const val CHANNEL_ID = "dsh-actions"
    private const val ID_BASE = 1000

    /** Notification ids currently posted, so stale ones can be cancelled. */
    private val posted = mutableMapOf<Int, String>()

    fun sync(context: Context, session: ConversationState, foreground: Boolean) {
        if (session.pending.isEmpty()) {
            cancel(context, idFor(session.sessionId))
            return
        }
        if (foreground) return

        val fingerprint = session.pending.joinToString("|") { it.rpcId }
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
        session.pending.first() is PendingApproval -> "等待授权：${session.title}"
        else -> "需要回答：${session.title}"
    }

    private fun body(session: ConversationState): String {
        val item = session.pending.first()
        return when (item) {
            is PendingApproval -> listOfNotNull(item.toolName ?: "工具调用", item.reason)
                .joinToString(" · ")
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
