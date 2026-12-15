package dev.dsh.mobile

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.IBinder
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import dev.dsh.mobile.data.OpenSessionStore

/**
 * Keeps the process (and therefore the session stream) alive while the user is
 * away. It owns no protocol state: the repository keeps streaming, this service
 * only raises the process priority and shows the ongoing notification.
 *
 * Started with `START_STICKY`, so after the process is killed Android recreates
 * it with a null intent; the notification then comes from the persisted open
 * session and the repository reopens that conversation on its own.
 */
class StreamService : Service() {
    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val restored = if (intent == null) OpenSessionStore(this).load() else null
        val sessionId = intent?.getStringExtra(EXTRA_SESSION_ID) ?: restored?.sessionId.orEmpty()
        val title = (intent?.getStringExtra(EXTRA_TITLE) ?: restored?.title).orEmpty().ifBlank { "会话" }
        if (sessionId.isBlank()) {
            stopSelf()
            return START_NOT_STICKY
        }
        ensureChannel(this)
        val notification = buildNotification(this, sessionId, title)
        ServiceCompat.startForeground(
            this,
            NOTIFICATION_ID,
            notification,
            if (android.os.Build.VERSION.SDK_INT >= 29) ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC else 0,
        )
        return START_STICKY
    }

    override fun onDestroy() {
        ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
        super.onDestroy()
    }

    companion object {
        const val EXTRA_SESSION_ID = "sessionId"
        const val EXTRA_TITLE = "title"
        private const val CHANNEL_ID = "dsh-stream"
        private const val NOTIFICATION_ID = 41

        fun start(context: Context, sessionId: String, title: String) {
            val intent = Intent(context, StreamService::class.java)
                .putExtra(EXTRA_SESSION_ID, sessionId)
                .putExtra(EXTRA_TITLE, title)
            context.startForegroundService(intent)
        }

        fun stop(context: Context) {
            context.stopService(Intent(context, StreamService::class.java))
        }

        private fun ensureChannel(context: Context) {
            val manager = context.getSystemService(NotificationManager::class.java)
            if (manager.getNotificationChannel(CHANNEL_ID) != null) return
            manager.createNotificationChannel(
                NotificationChannel(CHANNEL_ID, "会话连接", NotificationManager.IMPORTANCE_LOW).apply {
                    description = "保持与 DeepSeek Harness 宿主的会话连接"
                    setShowBadge(false)
                },
            )
        }

        private fun buildNotification(context: Context, sessionId: String, title: String): Notification {
            val open = Intent(context, UiPrefs.target(context))
                .putExtra(EXTRA_SESSION_ID, sessionId)
                .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP)
            val pending = PendingIntent.getActivity(
                context,
                0,
                open,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
            )
            return NotificationCompat.Builder(context, CHANNEL_ID)
                .setSmallIcon(android.R.drawable.stat_notify_sync)
                .setContentTitle(title)
                .setContentText("正在保持会话连接")
                .setContentIntent(pending)
                .setOngoing(true)
                .setSilent(true)
                .setCategory(NotificationCompat.CATEGORY_SERVICE)
                .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
                .build()
        }
    }
}
