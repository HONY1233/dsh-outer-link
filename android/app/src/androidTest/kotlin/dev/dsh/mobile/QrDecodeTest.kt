package dev.dsh.mobile

import android.graphics.Bitmap
import android.graphics.Color
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.google.zxing.BarcodeFormat
import com.google.zxing.EncodeHintType
import com.google.zxing.qrcode.QRCodeWriter
import dev.dsh.mobile.ui.QrDecoder
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import org.junit.runner.RunWith
import kotlin.math.roundToInt

/**
 * Exercises the ZXing decoder with the exact payload shape the pair screen
 * accepts. Runs on-device; the camera itself is not involved.
 */
@RunWith(AndroidJUnit4::class)
class QrDecodeTest {
    @Test
    fun decodesPairingUri() {
        val payload = "dshpair://v1?data=eyJ2IjoxLCJpZCI6ImRldjQwMDEiLCJ1cmxzIjpbImh0dHA6Ly8xMjcuMC4wLjE6MzA5MCJdfQ"
        assertEquals(payload, decode(qrCode(payload)))
    }

    @Test
    fun ignoresNonPairingPayload() {
        assertNull(decode(qrCode("https://example.com/not-a-pairing-code")))
    }

    private fun qrCode(text: String): Bitmap {
        val matrix = QRCodeWriter().encode(
            text,
            BarcodeFormat.QR_CODE,
            720,
            720,
            mapOf(EncodeHintType.MARGIN to 1),
        )
        val pixels = IntArray(matrix.width * matrix.height)
        for (y in 0 until matrix.height) {
            for (x in 0 until matrix.width) {
                pixels[y * matrix.width + x] = if (matrix[x, y]) Color.BLACK else Color.WHITE
            }
        }
        return Bitmap.createBitmap(matrix.width, matrix.height, Bitmap.Config.ARGB_8888)
            .apply { setPixels(pixels, 0, matrix.width, 0, 0, matrix.width, matrix.height) }
    }

    /** Convert the rendered QR bitmap to the Y plane CameraX hands to the analyzer. */
    private fun decode(bitmap: Bitmap): String? {
        val width = bitmap.width
        val height = bitmap.height
        val pixels = IntArray(width * height)
        bitmap.getPixels(pixels, 0, width, 0, 0, width, height)
        val yuv = ByteArray(width * height)
        pixels.forEachIndexed { index, pixel ->
            val r = Color.red(pixel)
            val g = Color.green(pixel)
            val b = Color.blue(pixel)
            yuv[index] = (0.299 * r + 0.587 * g + 0.114 * b).roundToInt().toByte()
        }
        return QrDecoder.decodeYuv(yuv, width, width, height)
    }
}
