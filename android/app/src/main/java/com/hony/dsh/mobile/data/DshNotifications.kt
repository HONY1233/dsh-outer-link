package com.hony.dsh.mobile.data

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import androidx.core.app.NotificationCompat
import com.hony.dsh.mobile.MainActivity
import com.hony.dsh.mobile.core.model.interaction.PendingApproval
import com.hony.dsh.mobile.core.model.interaction.PendingQuestion

/**
 * 通知出口：一条常驻的「连接状态」，两条会响的「审批与提问」。
 *
 * 点击都带着电脑与会话，落到同一条会话页；通知 id 用 rpcId 的哈希，同一张卡重推只替换不叠加。
 */
class DshNotifications(private val context: Context) {
    private val manager = context.getSystemService(NotificationManager::class.java)

    init {
        manager.createNotificationChannel(
            NotificationChannel(CHANNEL_STATUS, "连接状态", NotificationManager.IMPORTANCE_LOW),
        )
        manager.createNotificationChannel(
            NotificationChannel(CHANNEL_ALERT, "审批与提问", NotificationManager.IMPORTANCE_HIGH),
        )
    }

    fun status(text: String): Notification = NotificationCompat.Builder(context, CHANNEL_STATUS)
        .setSmallIcon(android.R.drawable.stat_notify_sync)
        .setContentTitle("DSH")
        .setContentText(text)
        .setOngoing(true)
        .setOnlyAlertOnce(true)
        .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
        .setContentIntent(openApp(null, null))
        .build()

    fun updateStatus(text: String) {
        manager.notify(STATUS_ID, status(text))
    }

    fun notifyApproval(computerId: String, sessionId: String, approval: PendingApproval) {
        val summary = approval.fact.takeIf { it.isNotBlank() }
            ?: approval.command.takeIf { it.isNotBlank() }
            ?: approval.reason.takeIf { it.isNotBlank() }
            ?: "${approval.toolName} 请求执行"
        val body = buildString {
            append(summary)
            if (approval.command.isNotBlank() && approval.command != summary) append('\n').append(approval.command)
        }
        manager.notify(
            notificationId(approval.rpcId),
            NotificationCompat.Builder(context, CHANNEL_ALERT)
                .setSmallIcon(android.R.drawable.stat_sys_warning)
                .setContentTitle("需要你确认")
                .setContentText(summary)
                .setStyle(NotificationCompat.BigTextStyle().bigText(body))
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setAutoCancel(true)
                .setContentIntent(openApp(computerId, sessionId))
                .build(),
        )
    }

    fun notifyQuestion(computerId: String, sessionId: String, question: PendingQuestion) {
        val summary = question.questions.firstOrNull()
            ?.let { it.header.ifBlank { it.question } }
            ?.takeIf { it.isNotBlank() }
            ?: "DSH 有问题等你回答"
        val body = question.questions.joinToString("\n") { it.header.ifBlank { it.question } }
        manager.notify(
            notificationId(question.rpcId),
            NotificationCompat.Builder(context, CHANNEL_ALERT)
                .setSmallIcon(android.R.drawable.stat_sys_warning)
                .setContentTitle("DSH 在问你")
                .setContentText(summary)
                .setStyle(NotificationCompat.BigTextStyle().bigText(body))
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setAutoCancel(true)
                .setContentIntent(openApp(computerId, sessionId))
                .build(),
        )
    }

    fun cancel(rpcId: String) {
        manager.cancel(notificationId(rpcId))
    }

    private fun notificationId(rpcId: String): Int = rpcId.hashCode() and 0x7fffffff

    private fun openApp(computerId: String?, sessionId: String?): PendingIntent {
        val intent = Intent(context, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
            computerId?.let { putExtra(MainActivity.EXTRA_COMPUTER_ID, it) }
            sessionId?.let { putExtra(MainActivity.EXTRA_SESSION_ID, it) }
        }
        return PendingIntent.getActivity(
            context,
            (computerId.orEmpty() + "|" + sessionId.orEmpty()).hashCode(),
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
    }

    companion object {
        const val CHANNEL_STATUS = "dsh_connection"
        const val CHANNEL_ALERT = "dsh_interaction"
        const val STATUS_ID = 1001
    }
}
