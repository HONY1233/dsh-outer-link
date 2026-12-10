package com.hony.dsh.mobile

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.core.content.ContextCompat
import com.hony.dsh.mobile.data.CredentialStore
import com.hony.dsh.mobile.data.DshNotifications
import com.hony.dsh.mobile.data.PairingRepository
import com.hony.dsh.mobile.ui.DshApp

class MainActivity : ComponentActivity() {

    companion object {
        const val EXTRA_COMPUTER_ID = "com.hony.dsh.mobile.computerId"
        const val EXTRA_SESSION_ID = "com.hony.dsh.mobile.sessionId"
    }

    /** 从通知点进来时要直接落到的会话；Compose 消费后清空。 */
    private var openTarget by mutableStateOf<Pair<String, String>?>(null)

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        openTarget = targetOf(intent)

        val repository = PairingRepository(applicationContext)
        val deviceName = Build.MODEL?.takeIf { it.isNotBlank() } ?: "Android 手机"
        DshNotifications(applicationContext)
        if (repository.book().computers.isNotEmpty()) {
            ConnectionService.start(this)
        }
        requestNotificationPermission()

        setContent {
            MaterialTheme {
                Surface(modifier = Modifier.fillMaxSize()) {
                    DshApp(
                        repo = repository,
                        deviceName = deviceName,
                        openTarget = openTarget,
                        onOpenTargetConsumed = { openTarget = null },
                    )
                }
            }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        openTarget = targetOf(intent)
    }

    private fun targetOf(intent: Intent?): Pair<String, String>? {
        val computerId = intent?.getStringExtra(EXTRA_COMPUTER_ID) ?: return null
        val sessionId = intent.getStringExtra(EXTRA_SESSION_ID) ?: return null
        return computerId to sessionId
    }

    private fun requestNotificationPermission() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) !=
            PackageManager.PERMISSION_GRANTED
        ) {
            requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), 2001)
        }
    }
}
