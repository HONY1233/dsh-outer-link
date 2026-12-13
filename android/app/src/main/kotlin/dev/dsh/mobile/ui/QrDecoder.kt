package dev.dsh.mobile.ui

import com.google.zxing.BarcodeFormat
import com.google.zxing.BinaryBitmap
import com.google.zxing.DecodeHintType
import com.google.zxing.MultiFormatReader
import com.google.zxing.PlanarYUVLuminanceSource
import com.google.zxing.common.HybridBinarizer

/** Decodes pairing QR codes with ZXing; frames come from CameraX as YUV. */
object QrDecoder {
    private const val PAIR_SCHEME = "dshpair://"

    private val hints = mapOf(
        DecodeHintType.POSSIBLE_FORMATS to listOf(BarcodeFormat.QR_CODE),
        DecodeHintType.TRY_HARDER to true,
    )

    /**
     * Decode one luminance frame. QR finder patterns make this orientation
     * independent, so the camera rotation does not need to be applied.
     *
     * @param yuv Y plane bytes with [rowStride] padding per row.
     * @param rowStride bytes per row in [yuv].
     * @param width visible frame width.
     * @param height visible frame height.
     * @return the raw `dshpair://` payload, or null when nothing matched.
     */
    fun decodeYuv(yuv: ByteArray, rowStride: Int, width: Int, height: Int): String? {
        if (width <= 0 || height <= 0 || rowStride < width) return null
        if (yuv.size < rowStride * height) return null
        return try {
            val source = PlanarYUVLuminanceSource(
                yuv,
                rowStride,
                height,
                0,
                0,
                width,
                height,
                false,
            )
            val result = MultiFormatReader().apply { setHints(hints) }
                .decodeWithState(BinaryBitmap(HybridBinarizer(source)))
            result?.text?.takeIf { it.startsWith(PAIR_SCHEME, ignoreCase = true) }
        } catch (_: Exception) {
            null
        }
    }
}
