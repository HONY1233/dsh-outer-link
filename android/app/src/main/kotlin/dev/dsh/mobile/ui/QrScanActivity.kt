package dev.dsh.mobile.ui

import android.content.Intent
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import dev.dsh.mobile.core.design.DshTheme

/**
 * Thin host for [QrScannerScreen] so non-Compose callers (the Flutter bridge)
 * can get a pairing URI through `startActivityForResult` instead of embedding
 * a second camera implementation.
 */
class QrScanActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContent {
            DshTheme {
                QrScannerScreen(
                    onScanned = { uri ->
                        setResult(RESULT_OK, Intent().putExtra(EXTRA_RESULT, uri))
                        finish()
                    },
                    onClose = { finish() },
                )
            }
        }
    }

    companion object {
        const val EXTRA_RESULT = "dev.dsh.mobile.extra.QR_RESULT"
    }
}
