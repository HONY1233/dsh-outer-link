package dev.dsh.mobile.local

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray
import java.io.File
import java.io.FileOutputStream
import java.net.URI
import java.security.MessageDigest
import java.util.UUID

/** Local edition lifecycle contract mirrored from `lib/mobile-v1/local-lifecycle.js` (M4-06). */
object LocalLifecycleCodes {
    const val SESSION_EVENT_INVALID = "session-event-invalid"
    const val SESSION_EVENT_TOO_LARGE = "session-event-too-large"
    const val SESSION_LOG_CORRUPT = "session-log-corrupt"
    const val EXPORT_INVALID = "export-invalid"
    const val CONFIG_INVALID = "local-config-invalid"
}

const val LOCAL_SESSION_LOG_SCHEMA = 1
const val LOCAL_INSTALL_CACHE_SCHEMA = 1
const val LOCAL_EXPORT_SCHEMA = 1
const val MAX_SESSION_LOG_LINE_BYTES = 1024 * 1024

val LOCAL_EPHEMERAL_EVENT_TYPES = setOf(
    "assistant/chunk",
    "approval/requested",
    "approval/resolved",
    "approval/expired",
    "question/requested",
    "question/resolved",
    "session/heartbeat",
    "stale-cursor",
)

private val SESSION_ID_PATTERN = Regex("^[A-Za-z0-9_.-]{1,128}$")
private val LINE_CHANNEL_VALUES = setOf("lan", "cloudflared", "tailnet", "zeronews", "iepose-map", "iepose-mesh")
private val SENSITIVE_KEY_PATTERN = Regex(
    "(secret|token|password|passwd|pwd|cookie|credential|authorization|api[-_]?key|pairing[-_]?ticket|ticket|tunnel|auth[-_]?key|private[-_]?path|package[-_]?name|groupId)",
    RegexOption.IGNORE_CASE,
)
private val SECRET_VALUE_PATTERN = Regex("\\b(?:Bearer\\s+[A-Za-z0-9._~+/=-]+|dshpair://[^\\s]+)\\b")
private val QUERY_SECRET_PATTERN = Regex("([?&](?:token|access_token|auth|key|ticket)=)[^&#\\s]*", RegexOption.IGNORE_CASE)

private val lifecycleJson = Json { ignoreUnknownKeys = true; explicitNulls = false }

data class LocalSessionRebuild(
    val events: List<JsonObject>,
    val jobs: List<JsonObject> = emptyList(),
    val jobsResurrected: Boolean = false,
    val interruptedTurns: List<Int> = emptyList(),
)

data class LocalCacheLoad(
    val hit: Boolean,
    val data: JsonElement? = null,
    val reset: Boolean = false,
)

data class LocalCacheReconcile(
    val cacheReset: Boolean,
    val sessionRootPreserved: Boolean,
)

data class LocalBatteryDecision(
    val low: Boolean,
    val allowChunks: Boolean,
    val allowProbes: Boolean,
    val allowInteractive: Boolean,
    val engineKeepRunning: Boolean,
    val phaseUnchanged: Boolean,
)

fun isDurableEventType(type: String?): Boolean =
    !type.isNullOrEmpty() && type !in LOCAL_EPHEMERAL_EVENT_TYPES

/** Resolve one session log inside an explicit absolute session root. */
fun sessionLogFile(sessionRoot: File, sessionId: String): File {
    require(sessionRoot.isAbsolute) { "dsh-mobile: DSH_SESSION_ROOT must be absolute" }
    require(SESSION_ID_PATTERN.matches(sessionId) && sessionId != "." && sessionId != "..") {
        "dsh-mobile: invalid local session id"
    }
    val target = File(sessionRoot, "$sessionId.jsonl")
    require(target.canonicalFile.parentFile == sessionRoot.canonicalFile) {
        "dsh-mobile: session log escapes DSH_SESSION_ROOT"
    }
    return target
}

private fun setOwnerOnly(file: File, directory: Boolean = false) {
    runCatching {
        file.setReadable(false, false)
        file.setReadable(true, true)
        file.setWritable(false, false)
        file.setWritable(true, true)
        if (directory) {
            file.setExecutable(false, false)
            file.setExecutable(true, true)
        } else {
            file.setExecutable(false, false)
        }
    }
}

private fun atomicWriteOwnerOnly(path: File, text: String) {
    val dir = path.parentFile ?: error("dsh-mobile: output path has no parent")
    dir.mkdirs()
    setOwnerOnly(dir, directory = true)
    val temp = File(dir, "${path.name}.${UUID.randomUUID()}.tmp")
    temp.writeText(text, Charsets.UTF_8)
    setOwnerOnly(temp)
    if (path.exists() && !temp.renameTo(path)) {
        path.delete()
        check(temp.renameTo(path)) { "dsh-mobile: atomic rename failed" }
    } else if (!path.exists()) {
        check(temp.renameTo(path)) { "dsh-mobile: atomic rename failed" }
    }
    setOwnerOnly(path)
}

/** Durable session JSONL store under `DSH_SESSION_ROOT`; jobs never resurrect. */
class LocalSessionLogStore(private val sessionRoot: File) {
    fun pathFor(sessionId: String): File = sessionLogFile(sessionRoot, sessionId)

    fun append(sessionId: String, event: JsonObject): LocalEditionResult<Boolean> {
        val type = event["type"]?.jsonPrimitive?.content
        if (type.isNullOrEmpty()) {
            return LocalEditionResult.Failed(LocalLifecycleCodes.SESSION_EVENT_INVALID)
        }
        if (!isDurableEventType(type)) return LocalEditionResult.Ok(false)
        val line = buildJsonObject {
            put("schema", LOCAL_SESSION_LOG_SCHEMA)
            put("sessionId", sessionId)
            put("event", event)
        }.toString() + "\n"
        if (line.toByteArray(Charsets.UTF_8).size > MAX_SESSION_LOG_LINE_BYTES) {
            return LocalEditionResult.Failed(LocalLifecycleCodes.SESSION_EVENT_TOO_LARGE)
        }
        val file = sessionLogFile(sessionRoot, sessionId)
        file.parentFile?.let {
            it.mkdirs()
            setOwnerOnly(it, directory = true)
        }
        FileOutputStream(file, true).use { it.write(line.toByteArray(Charsets.UTF_8)) }
        setOwnerOnly(file)
        return LocalEditionResult.Ok(true)
    }

    fun read(sessionId: String): LocalEditionResult<List<JsonObject>> {
        val file = sessionLogFile(sessionRoot, sessionId)
        if (!file.exists()) return LocalEditionResult.Ok(emptyList())
        val events = ArrayList<JsonObject>()
        for (line in file.readLines(Charsets.UTF_8)) {
            if (line.isBlank()) continue
            val parsed = runCatching { lifecycleJson.parseToJsonElement(line).jsonObject }.getOrNull()
                ?: return LocalEditionResult.Failed(LocalLifecycleCodes.SESSION_LOG_CORRUPT)
            val schema = parsed["schema"]?.jsonPrimitive?.intOrNull
            val id = parsed["sessionId"]?.jsonPrimitive?.content
            val event = parsed["event"] as? JsonObject ?: return LocalEditionResult.Failed(LocalLifecycleCodes.SESSION_LOG_CORRUPT)
            val type = (event["type"] as? JsonPrimitive)?.content
            if (schema != LOCAL_SESSION_LOG_SCHEMA || id != sessionId || type.isNullOrEmpty()) {
                return LocalEditionResult.Failed(LocalLifecycleCodes.SESSION_LOG_CORRUPT)
            }
            events.add(event)
        }
        return LocalEditionResult.Ok(events)
    }

    fun rebuild(sessionId: String): LocalEditionResult<LocalSessionRebuild> {
        return when (val read = read(sessionId)) {
            is LocalEditionResult.Failed -> read
            is LocalEditionResult.Ok -> {
                val started = sortedSetOf<Int>()
                val ended = hashSetOf<Int>()
                for (event in read.value) {
                    val data = event["data"] as? JsonObject ?: continue
                    val turn = data["turn"]?.jsonPrimitive?.intOrNull ?: continue
                    when (event["type"]?.jsonPrimitive?.content) {
                        "turn/start" -> started.add(turn)
                        "turn/end" -> ended.add(turn)
                    }
                }
                LocalEditionResult.Ok(
                    LocalSessionRebuild(
                        events = read.value,
                        jobs = emptyList(),
                        jobsResurrected = false,
                        interruptedTurns = started.filter { it !in ended },
                    ),
                )
            }
        }
    }

    fun listSessions(): List<String> {
        val entries = sessionRoot.listFiles() ?: return emptyList()
        return entries.filter { it.isFile && it.name.endsWith(".jsonl") }
            .map { it.name.removeSuffix(".jsonl") }
            .filter { SESSION_ID_PATTERN.matches(it) }
            .sorted()
    }
}

/** Versioned overwrite-install cache keyed by `(edition, instanceId)`; never touches session root. */
class LocalInstallCache(private val root: File) {
    fun key(edition: String, instanceId: String): String {
        require(edition in LOCAL_EDITIONS) { "dsh-mobile: invalid edition" }
        require(instanceId.isNotEmpty()) { "dsh-mobile: instanceId required" }
        val digest = MessageDigest.getInstance("SHA-256")
            .digest(instanceId.toByteArray(Charsets.UTF_8))
            .joinToString("") { "%02x".format(it) }
            .take(32)
        return "cache-$edition-$digest.json"
    }

    private fun fileFor(edition: String, instanceId: String): File = File(root, key(edition, instanceId))

    private fun resetEnvelope(edition: String, instanceId: String) =
        buildJsonObject {
            put("schema", LOCAL_INSTALL_CACHE_SCHEMA)
            put("edition", edition)
            put("instanceId", instanceId)
            put("data", JsonNull)
        }.toString() + "\n"

    fun load(edition: String, instanceId: String): LocalCacheLoad {
        val file = fileFor(edition, instanceId)
        if (!file.exists()) return LocalCacheLoad(hit = false, reset = false)
        val parsed = runCatching { lifecycleJson.parseToJsonElement(file.readText(Charsets.UTF_8)).jsonObject }.getOrNull()
        val schema = parsed?.get("schema")?.jsonPrimitive?.intOrNull
        val storedEdition = parsed?.get("edition")?.jsonPrimitive?.content
        val storedInstance = parsed?.get("instanceId")?.jsonPrimitive?.content
        if (parsed == null || schema != LOCAL_INSTALL_CACHE_SCHEMA ||
            storedEdition != edition || storedInstance != instanceId || !parsed.containsKey("data")
        ) {
            runCatching { atomicWriteOwnerOnly(file, resetEnvelope(edition, instanceId)) }
            return LocalCacheLoad(hit = false, reset = true)
        }
        return LocalCacheLoad(hit = true, data = parsed["data"], reset = false)
    }

    fun save(edition: String, instanceId: String, data: JsonElement?) {
        val envelope = buildJsonObject {
            put("schema", LOCAL_INSTALL_CACHE_SCHEMA)
            put("edition", edition)
            put("instanceId", instanceId)
            put("data", data ?: JsonNull)
        }.toString() + "\n"
        atomicWriteOwnerOnly(fileFor(edition, instanceId), envelope)
    }

    fun reconcile(edition: String, instanceId: String, sessionRoot: File?): LocalEditionResult<LocalCacheReconcile> {
        if (sessionRoot == null || !sessionRoot.isAbsolute) {
            return LocalEditionResult.Failed(LocalLifecycleCodes.CONFIG_INVALID)
        }
        val before = sessionRoot.exists()
        val file = fileFor(edition, instanceId)
        var cacheReset = false
        if (file.exists()) {
            val parsed = runCatching { lifecycleJson.parseToJsonElement(file.readText(Charsets.UTF_8)).jsonObject }.getOrNull()
            val valid = parsed != null &&
                parsed["schema"]?.jsonPrimitive?.intOrNull == LOCAL_INSTALL_CACHE_SCHEMA &&
                parsed["edition"]?.jsonPrimitive?.content == edition &&
                parsed["instanceId"]?.jsonPrimitive?.content == instanceId
            if (!valid) {
                atomicWriteOwnerOnly(file, resetEnvelope(edition, instanceId))
                cacheReset = true
            }
        }
        if (before != sessionRoot.exists()) {
            return LocalEditionResult.Failed("session-root-mutated")
        }
        return LocalEditionResult.Ok(LocalCacheReconcile(cacheReset, sessionRootPreserved = true))
    }
}

/** Low battery pauses chunks/probes only; it never stops the engine or changes `phase`. */
class LocalLowBatteryPolicy(private val threshold: Float = 0.15f) {
    fun evaluate(level: Float, charging: Boolean): LocalBatteryDecision {
        val low = !charging && level <= threshold
        return LocalBatteryDecision(
            low = low,
            allowChunks = !low,
            allowProbes = !low,
            allowInteractive = true,
            engineKeepRunning = true,
            phaseUnchanged = true,
        )
    }

    fun budgetBytes(baseBytes: Long, level: Float, charging: Boolean): Long {
        require(baseBytes >= 0) { "dsh-mobile: base budget must be non-negative" }
        return if (evaluate(level, charging).allowChunks) baseBytes else 0L
    }
}

private fun redactExport(value: JsonElement): JsonElement = when (value) {
    is JsonArray -> JsonArray(value.map(::redactExport))
    is JsonObject -> buildJsonObject {
        for ((key, child) in value) {
            if (key == "details") continue
            if (SENSITIVE_KEY_PATTERN.containsMatchIn(key)) {
                put(key, JsonPrimitive("[redacted]"))
            } else {
                put(key, redactExport(child))
            }
        }
    }
    is JsonPrimitive -> {
        if (value.isString) {
            JsonPrimitive(
                value.content
                    .replace(SECRET_VALUE_PATTERN, "[redacted]")
                    .replace(QUERY_SECRET_PATTERN) { "${it.groupValues[1]}[redacted]" },
            )
        } else {
            value
        }
    }
}

/** Explicit user export bundle: redacted durable events only, no credentials. */
class LocalExporter(private val sessionRoot: File) {
    private val log = LocalSessionLogStore(sessionRoot)

    fun build(
        edition: String,
        instanceId: String,
        sessionIds: List<String>? = null,
        now: Long = System.currentTimeMillis(),
    ): LocalEditionResult<JsonObject> {
        if (edition !in LOCAL_EDITIONS || instanceId.isEmpty()) {
            return LocalEditionResult.Failed(LocalLifecycleCodes.EXPORT_INVALID)
        }
        val ids = sessionIds ?: log.listSessions()
        val sessions = buildJsonArray {
            for (id in ids) {
                val rebuilt = log.rebuild(id)
                if (rebuilt is LocalEditionResult.Failed) return rebuilt
                val events = (rebuilt as LocalEditionResult.Ok).value.events
                add(
                    buildJsonObject {
                        put("id", id)
                        put("events", redactExport(JsonArray(events)))
                    },
                )
            }
        }
        val bundle = buildJsonObject {
            put("schema", LOCAL_EXPORT_SCHEMA)
            put("exportedAt", now)
            put("edition", edition)
            put("instanceId", instanceId)
            put("sessions", sessions)
            putJsonArray("jobs") {}
            putJsonArray("warnings") { add(JsonPrimitive("export-excludes-credentials-and-jobs")) }
        }
        return LocalEditionResult.Ok(bundle)
    }

    fun write(
        edition: String,
        instanceId: String,
        output: File,
        sessionIds: List<String>? = null,
        now: Long = System.currentTimeMillis(),
    ): LocalEditionResult<Int> {
        if (!output.isAbsolute) return LocalEditionResult.Failed(LocalLifecycleCodes.EXPORT_INVALID)
        return when (val built = build(edition, instanceId, sessionIds, now)) {
            is LocalEditionResult.Failed -> built
            is LocalEditionResult.Ok -> {
                atomicWriteOwnerOnly(output, lifecycleJson.encodeToString(JsonObject.serializer(), built.value) + "\n")
                val count = (built.value["sessions"] as? JsonArray)?.size ?: 0
                LocalEditionResult.Ok(count)
            }
        }
    }
}

/** Local edition lines: one loopback line plus optional validated outbound lines (max 16). */
fun buildLocalEditionLines(port: Int, outbound: List<JsonObject> = emptyList()): List<JsonObject> {
    require(port in 1..65535) { "dsh-mobile: local port must be 1..65535" }
    val loopbackUrl = "http://127.0.0.1:$port"
    val seen = hashSetOf(loopbackUrl)
    val lines = mutableListOf(
        buildJsonObject {
            put("url", loopbackUrl)
            put("name", "本机")
            put("transport", "http")
            put("source", "host")
            put("channel", "lan")
        },
    )
    for (row in outbound) {
        if (lines.size >= 16) break
        val url = (row["url"] as? JsonPrimitive)?.content ?: continue
        val channel = (row["channel"] as? JsonPrimitive)?.content ?: continue
        if (channel !in LINE_CHANNEL_VALUES) continue
        val uri = runCatching { URI(url) }.getOrNull() ?: continue
        val scheme = uri.scheme?.lowercase()
        if (scheme != "https" && !(scheme == "http" && channel == "lan")) continue
        val normalized = url.trimEnd('/')
        if (!seen.add(normalized)) continue
        val name = (row["name"] as? JsonPrimitive)?.content?.takeIf { it.isNotEmpty() } ?: channel
        lines.add(
            buildJsonObject {
                put("url", url)
                put("name", name)
                put("transport", "http")
                put("source", "host")
                put("channel", channel)
            },
        )
    }
    return lines
}
