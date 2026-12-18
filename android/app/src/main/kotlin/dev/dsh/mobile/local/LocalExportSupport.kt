package dev.dsh.mobile.local

import java.io.File

/**
 * Builds the explicit redacted local-session export payload before the user
 * chooses a document destination through the system picker (M4-06).
 */
private val LEGACY_DSH_SEGMENT = Regex("(^|/)\\.dsh(/|$)")

fun buildLocalExportBytes(
    sessionRootText: String,
    edition: String,
    instanceId: String,
    now: Long = System.currentTimeMillis(),
): LocalEditionResult<Pair<ByteArray, Int>> {
    val trimmed = sessionRootText.trim()
    val root = File(trimmed)
    if (trimmed.isEmpty() || trimmed.startsWith("~") || !root.isAbsolute ||
        LEGACY_DSH_SEGMENT.containsMatchIn(trimmed)
    ) {
        return LocalEditionResult.Failed(LocalLifecycleCodes.CONFIG_INVALID)
    }
    if (edition !in LOCAL_EDITIONS || instanceId.isBlank()) {
        return LocalEditionResult.Failed(LocalLifecycleCodes.EXPORT_INVALID)
    }
    return when (val built = LocalExporter(root).build(edition, instanceId, now = now)) {
        is LocalEditionResult.Failed -> built
        is LocalEditionResult.Ok -> {
            val sessions = (built.value["sessions"] as? kotlinx.serialization.json.JsonArray)?.size ?: 0
            val bytes = (built.value.toString() + "\n").toByteArray(Charsets.UTF_8)
            LocalEditionResult.Ok(bytes to sessions)
        }
    }
}
