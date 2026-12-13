package dev.dsh.mobile

import android.app.Activity
import android.content.Intent
import android.os.Bundle

/**
 * Legacy notification trampoline.
 *
 * Flutter is the only frontend now. Notifications posted by older builds still
 * target this activity, so forward their payload to [FlutterMainActivity] and
 * finish without drawing anything. New notifications use [UiPrefs.target]
 * directly.
 */
class MainActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val source = intent
        val forward = Intent(this, FlutterMainActivity::class.java).apply {
            source?.data?.let { data = it }
            source?.extras?.let { putExtras(it) }
            addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
        }
        startActivity(forward)
        finish()
    }
}
