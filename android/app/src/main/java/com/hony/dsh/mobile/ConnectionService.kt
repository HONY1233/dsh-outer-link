package com.hony.dsh.mobile

import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import com.hony.dsh.mobile.data.BackgroundWatcher
import com.hony.dsh.mobile.data.DshNotifications
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel

/**
 * 常驻前台服务：保持「连接状态」通知，并让 [BackgroundWatcher] 在后台盯审批与提问。
 *
 * 只在有已配对电脑时启动；删光电脑后由仓库侧停掉。
 */
class ConnectionService : Service() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private lateinit var notifications: DshNotifications
    private lateinit var watcher: BackgroundWatcher

    override fun onCreate() {
        super.onCreate()
        notifications = DshNotifications(this)
        val type = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC
        } else {
            0
        }
        ServiceCompat.startForeground(
            this,
            DshNotifications.STATUS_ID,
            notifications.status("正在连接…"),
            type,
        )
        watcher = BackgroundWatcher(this, scope) { text -> notifications.updateStatus(text) }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        watcher.start()
        return START_STICKY
    }

    override fun onDestroy() {
        watcher.stop()
        scope.cancel()
        super.onDestroy()
    }

    override fun onBind(intent: Intent?): IBinder? = null

    companion object {
        fun start(context: Context) {
            runCatching {
                ContextCompat.startForegroundService(context, Intent(context, ConnectionService::class.java))
            }
        }

        fun stop(context: Context) {
            runCatching { context.stopService(Intent(context, ConnectionService::class.java)) }
        }
    }
}
