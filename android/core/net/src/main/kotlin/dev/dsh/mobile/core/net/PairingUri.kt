package dev.dsh.mobile.core.net

import dev.dsh.mobile.core.model.PairPayload
import kotlinx.serialization.json.Json
import java.util.Base64

/** Parses the deep link / pasted text a host issues. */
object PairingUri {
    private val json = Json { ignoreUnknownKeys = true }

    /**
     * Accepts the full `dshpair://v1?data=…` URI, the raw base64url payload, or
     * the decoded JSON object, because all three reach the app in practice.
     */
    fun parse(text: String): PairPayload {
        val raw = text.trim()
        require(raw.isNotEmpty()) { "请粘贴配对串" }
        val data = when {
            raw.startsWith("{") -> raw
            raw.contains("data=") -> raw.substringAfter("data=").substringBefore('&')
            else -> raw
        }
        val jsonText = if (data.startsWith("{")) data
        else String(Base64.getUrlDecoder().decode(data), Charsets.UTF_8)
        return json.decodeFromString(PairPayload.serializer(), jsonText)
    }
}
