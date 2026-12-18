package dev.dsh.mobile.local

import dev.dsh.mobile.core.net.OfficialConnect
import dev.dsh.mobile.engine.LocalEngineProtocol
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.security.KeyFactory
import java.security.MessageDigest
import java.security.Signature
import java.security.spec.X509EncodedKeySpec
import java.util.Base64
import java.util.UUID
import java.util.zip.ZipInputStream

/** Local engine failure codes added for real launcher/exchange (M4-01/M4-02). */
object LocalEngineCodes {
    const val READY_TIMEOUT = "local-engine-ready-timeout"
    const val EXCHANGE_FAILED = "local-engine-exchange-failed"
    const val CAPABILITIES_INVALID = "local-engine-capabilities-invalid"
    const val COMPANION_INVALID = "local-engine-companion-invalid"
    const val ROOTFS_INVALID = "local-engine-rootfs-invalid"
    const val ALREADY_STARTED = "local-engine-already-started"
    const val LAUNCHER_UNAVAILABLE = "local-engine-launcher-unavailable"
}

private val engineJson = Json { ignoreUnknownKeys = true }
private val HEX_64 = Regex("^[0-9a-f]{64}$")
private val SAFE_RELEASE_ID = Regex("^[A-Za-z0-9._-]{1,128}$")
private const val MAX_ROOTFS_BUNDLE_BYTES = 64 * 1024 * 1024
private const val MAX_ROOTFS_TREE_BYTES = 128 * 1024 * 1024

fun sha256Hex(bytes: ByteArray): String =
    MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(it) }

fun <T> LocalEditionResult<T>.getOrNull(): T? = (this as? LocalEditionResult.Ok)?.value

private fun JsonObject.string(name: String): String? =
    (this[name] as? JsonPrimitive)?.takeIf { it.isString }?.content

private fun JsonObject.int(name: String): Int? =
    (this[name] as? JsonPrimitive)?.intOrNull

data class CompanionPayload(
    val releaseId: String,
    val runtimeClosureHash: String,
    val rootfsBundleSha256: String,
    val rootfsFileCount: Int,
    val nodeVersion: String,
    val engine: String,
    val abis: List<String>,
    val peerRange: String,
    val cookieMaxAgeDays: Int,
)

/**
 * Verify the build-time self-signed companion and ensure its payload matches
 * the bundled closure fields (M4-01).
 */
fun verifyCompanion(raw: String, closure: LocalEngineClosure): LocalEditionResult<CompanionPayload> {
    val root = runCatching { engineJson.parseToJsonElement(raw).jsonObject }.getOrNull()
        ?: return LocalEditionResult.Failed(LocalEngineCodes.COMPANION_INVALID)
    if (root.string("algorithm") != "RSASSA-PKCS1-v1_5-SHA256") {
        return LocalEditionResult.Failed(LocalEngineCodes.COMPANION_INVALID)
    }
    val payloadB64 = root.string("payloadBase64")
        ?: return LocalEditionResult.Failed(LocalEngineCodes.COMPANION_INVALID)
    val signatureB64 = root.string("signature")
        ?: return LocalEditionResult.Failed(LocalEngineCodes.COMPANION_INVALID)
    val publicKeyPem = root.string("publicKeyPem")
        ?: return LocalEditionResult.Failed(LocalEngineCodes.COMPANION_INVALID)
    val payloadBytes = runCatching { Base64.getDecoder().decode(payloadB64) }.getOrNull()
        ?: return LocalEditionResult.Failed(LocalEngineCodes.COMPANION_INVALID)
    val signatureBytes = runCatching { Base64.getDecoder().decode(signatureB64) }.getOrNull()
        ?: return LocalEditionResult.Failed(LocalEngineCodes.COMPANION_INVALID)
    val keyBody = publicKeyPem
        .replace("-----BEGIN PUBLIC KEY-----", "")
        .replace("-----END PUBLIC KEY-----", "")
        .filterNot { it.isWhitespace() }
    val keyBytes = runCatching { Base64.getDecoder().decode(keyBody) }.getOrNull()
        ?: return LocalEditionResult.Failed(LocalEngineCodes.COMPANION_INVALID)
    val verified = runCatching {
        val key = KeyFactory.getInstance("RSA").generatePublic(X509EncodedKeySpec(keyBytes))
        val verifier = Signature.getInstance("SHA256withRSA")
        verifier.initVerify(key)
        verifier.update(payloadBytes)
        verifier.verify(signatureBytes)
    }.getOrDefault(false)
    if (!verified) return LocalEditionResult.Failed(LocalEngineCodes.COMPANION_INVALID)
    val payload = runCatching { engineJson.parseToJsonElement(payloadBytes.decodeToString()).jsonObject }.getOrNull()
        ?: return LocalEditionResult.Failed(LocalEngineCodes.COMPANION_INVALID)
    if (payload.int("schema") != 1) return LocalEditionResult.Failed(LocalEngineCodes.COMPANION_INVALID)
    val releaseId = payload.string("releaseId")
    val runtimeClosureHash = payload.string("runtimeClosureHash")
    val bundleSha = payload.string("rootfsBundleSha256")
    val nodeVersion = payload.string("nodeVersion")
    val engine = payload.string("engine")
    val peerRange = payload.string("peerRange")
    val cookieMaxAgeDays = payload.int("cookieMaxAgeDays")
    val fileCount = payload.int("rootfsFileCount")
    val abis = payload["abis"]?.jsonArray?.mapNotNull { (it as? JsonPrimitive)?.content } ?: emptyList()
    if (releaseId == null || releaseId != closure.releaseId ||
        runtimeClosureHash == null || runtimeClosureHash != closure.runtimeClosureHash ||
        bundleSha == null || !HEX_64.matches(bundleSha) ||
        nodeVersion == null || nodeVersion.isEmpty() ||
        engine != "nodejs-mobile-android-lite" ||
        peerRange != closure.peerRange ||
        cookieMaxAgeDays != closure.cookieMaxAgeDays ||
        fileCount == null || fileCount < 0 ||
        abis != closure.abis
    ) {
        return LocalEditionResult.Failed(LocalEngineCodes.COMPANION_INVALID)
    }
    return LocalEditionResult.Ok(
        CompanionPayload(
            releaseId = releaseId,
            runtimeClosureHash = runtimeClosureHash,
            rootfsBundleSha256 = bundleSha,
            rootfsFileCount = fileCount,
            nodeVersion = nodeVersion,
            engine = engine,
            abis = abis,
            peerRange = peerRange,
            cookieMaxAgeDays = cookieMaxAgeDays,
        ),
    )
}

/** Canonical tree hash mirrored from `lib/mobile-v1/local-engine-rootfs.js`. */
fun rootfsTreeHash(root: File): String {
    val canonicalRoot = root.canonicalFile
    val files = ArrayList<Pair<String, File>>()
    fun walk(dir: File, prefix: String) {
        val children = dir.listFiles() ?: return
        for (child in children) {
            val rel = if (prefix.isEmpty()) child.name else "$prefix/${child.name}"
            if (child.isDirectory) {
                walk(child, rel)
            } else if (child.isFile) {
                val canonical = child.canonicalFile
                require(canonical.path.startsWith(canonicalRoot.path + File.separator)) {
                    "dsh-mobile: rootfs path escapes root"
                }
                files.add(rel to child)
            }
        }
    }
    walk(canonicalRoot, "")
    files.sortBy { it.first }
    val digest = MessageDigest.getInstance("SHA-256")
    for ((rel, file) in files) {
        val fileDigest = sha256Hex(file.readBytes())
        digest.update(rel.toByteArray(Charsets.UTF_8))
        digest.update(0)
        digest.update(fileDigest.toByteArray(Charsets.UTF_8))
        digest.update(10)
    }
    return digest.digest().joinToString("") { "%02x".format(it) }
}

private fun safeZipPath(name: String): String? {
    if (name.isEmpty() || name.contains('\\') || name.startsWith('/')) return null
    val parts = name.split('/')
    if (parts.any { it == ".." || it == "." }) return null
    return name
}

private fun setReadOnly(file: File) {
    // Owner-read-only after verification (0400) so a later launch cannot mutate the closure.
    runCatching {
        file.setReadable(false, false)
        file.setWritable(false, false)
        file.setExecutable(false, false)
        file.setReadable(true, true)
        file.setWritable(false, true)
    }
}

private fun deleteTree(file: File) {
    runCatching {
        if (file.isDirectory) file.listFiles()?.forEach(::deleteTree)
        file.delete()
    }
}

/**
 * Extract a verified `rootfs.bundle` into app-private storage and verify its
 * canonical tree hash. Entry traversal is rejected fail-closed.
 */
fun extractRootfsBundle(
    bundleBytes: ByteArray,
    destination: File,
    closure: LocalEngineClosure,
    companion: CompanionPayload,
): LocalEditionResult<File> {
    if (bundleBytes.size > MAX_ROOTFS_BUNDLE_BYTES) {
        return LocalEditionResult.Failed(LocalEngineCodes.ROOTFS_INVALID)
    }
    if (sha256Hex(bundleBytes) != companion.rootfsBundleSha256) {
        return LocalEditionResult.Failed(LocalEngineCodes.ROOTFS_INVALID)
    }
    if (!SAFE_RELEASE_ID.matches(closure.releaseId)) {
        return LocalEditionResult.Failed(LocalEngineCodes.ROOTFS_INVALID)
    }
    if (destination.isDirectory && runCatching { rootfsTreeHash(destination) }.getOrNull() == closure.runtimeClosureHash) {
        return LocalEditionResult.Ok(destination)
    }
    destination.parentFile?.mkdirs()
    val temp = File(destination.parentFile, "${destination.name}.tmp-${UUID.randomUUID()}")
    try {
        var total = 0L
        ZipInputStream(ByteArrayInputStream(bundleBytes)).use { zip ->
            while (true) {
                val entry = zip.nextEntry ?: break
                val name = safeZipPath(entry.name.removeSuffix("/"))
                if (name == null) {
                    deleteTree(temp)
                    return LocalEditionResult.Failed(LocalEngineCodes.ROOTFS_INVALID)
                }
                val target = File(temp, name)
                val canonicalBase = temp.canonicalFile.path + File.separator
                if (!target.canonicalFile.path.startsWith(canonicalBase)) {
                    deleteTree(temp)
                    return LocalEditionResult.Failed(LocalEngineCodes.ROOTFS_INVALID)
                }
                if (entry.isDirectory) {
                    target.mkdirs()
                    continue
                }
                target.parentFile?.mkdirs()
                FileOutputStream(target).use { out ->
                    val buffer = ByteArray(16 * 1024)
                    while (true) {
                        val read = zip.read(buffer)
                        if (read < 0) break
                        total += read
                        if (total > MAX_ROOTFS_TREE_BYTES) {
                            deleteTree(temp)
                            return LocalEditionResult.Failed(LocalEngineCodes.ROOTFS_INVALID)
                        }
                        out.write(buffer, 0, read)
                    }
                }
                zip.closeEntry()
            }
        }
        val actual = rootfsTreeHash(temp)
        if (actual != closure.runtimeClosureHash) {
            deleteTree(temp)
            return LocalEditionResult.Failed(LocalEngineCodes.ROOTFS_INVALID)
        }
        // Make files read-only after verification so a later launch cannot silently mutate the closure.
        temp.walkBottomUp().forEach { if (it.isFile) setReadOnly(it) }
        if (destination.exists()) deleteTree(destination)
        if (!temp.renameTo(destination)) {
            deleteTree(temp)
            return LocalEditionResult.Failed(LocalEngineCodes.ROOTFS_INVALID)
        }
        return LocalEditionResult.Ok(destination)
    } catch (_: Exception) {
        deleteTree(temp)
        return LocalEditionResult.Failed(LocalEngineCodes.ROOTFS_INVALID)
    }
}

data class EngineExchangeResult(val ok: Boolean, val code: String)

data class LocalCapabilitiesSummary(
    val edition: String,
    val lineCount: Int,
    val linesRevision: Int,
    val loopbackUrl: String,
)

/**
 * Consume the engine launch token with the official `GET /connect` API-peer
 * exchange, then verify the resulting API Cookie can call the official
 * `host.describe` method. Neither the token nor the Cookie is persisted or
 * logged.
 */
object LocalEngineExchange {
    fun consume(port: Int, token: String, timeoutMs: Int = 5000): EngineExchangeResult {
        if (port !in 1..65535 || token.isEmpty()) {
            return EngineExchangeResult(false, LocalEngineCodes.EXCHANGE_FAILED)
        }
        val baseUrl = "http://127.0.0.1:$port"
        return try {
            val session = OfficialConnect.connect(
                baseUrl = baseUrl,
                launchToken = token,
                interactions = OfficialConnect.INTERACTIONS_NONE,
                timeoutMs = timeoutMs,
            )
            val payload = """{"type":"client-request","rpcId":"local-engine-probe","method":"host.describe","payload":{}}"""
            val probe = URL(OfficialConnect.apiUrl(baseUrl)).openConnection() as HttpURLConnection
            probe.requestMethod = "POST"
            probe.doOutput = true
            probe.instanceFollowRedirects = false
            probe.connectTimeout = timeoutMs
            probe.readTimeout = timeoutMs
            probe.useCaches = false
            probe.setRequestProperty("Content-Type", "application/json; charset=utf-8")
            probe.setRequestProperty("Cookie", session.cookie)
            probe.outputStream.use { it.write(payload.toByteArray(Charsets.UTF_8)) }
            val probeStatus = probe.responseCode
            val body = (if (probeStatus in 200..299) probe.inputStream else probe.errorStream)
                ?.bufferedReader(Charsets.UTF_8)?.use { it.readText() }.orEmpty()
            if (probeStatus != 200) {
                return EngineExchangeResult(false, LocalEngineCodes.EXCHANGE_FAILED)
            }
            val parsed = runCatching { engineJson.parseToJsonElement(body).jsonObject }.getOrNull()
                ?: return EngineExchangeResult(false, LocalEngineCodes.EXCHANGE_FAILED)
            val result = parsed["result"]?.jsonObject
            val ok = result?.get("ok")?.let { (it as? JsonPrimitive)?.booleanOrNull } == true
            if (!ok) return EngineExchangeResult(false, LocalEngineCodes.EXCHANGE_FAILED)
            EngineExchangeResult(true, "ok")
        } catch (_: Exception) {
            EngineExchangeResult(false, LocalEngineCodes.EXCHANGE_FAILED)
        }
    }

    /**
     * Verify the engine's anonymous local capabilities projection: edition
     * must be `local`, the only default line is loopback, diagnostics are
     * read-only enums, and no token/cookie value appears in the body.
     */
    fun verifyCapabilities(port: Int, timeoutMs: Int = 5000): LocalEditionResult<LocalCapabilitiesSummary> {
        if (port !in 1..65535) return LocalEditionResult.Failed(LocalEngineCodes.CAPABILITIES_INVALID)
        return try {
            val connection = URL("http://127.0.0.1:$port/api/mobile/v1/capabilities")
                .openConnection() as HttpURLConnection
            connection.requestMethod = "GET"
            connection.instanceFollowRedirects = false
            connection.connectTimeout = timeoutMs
            connection.readTimeout = timeoutMs
            connection.useCaches = false
            val status = connection.responseCode
            val body = if (status in 200..299) {
                connection.inputStream.bufferedReader(Charsets.UTF_8).use { it.readText() }
            } else {
                connection.errorStream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() }.orEmpty()
            }
            if (status != 200) return LocalEditionResult.Failed(LocalEngineCodes.CAPABILITIES_INVALID)
            if (Regex("launchToken|cookie", RegexOption.IGNORE_CASE).containsMatchIn(body)) {
                return LocalEditionResult.Failed(LocalEngineCodes.CAPABILITIES_INVALID)
            }
            val parsed = runCatching { engineJson.parseToJsonElement(body).jsonObject }.getOrNull()
                ?: return LocalEditionResult.Failed(LocalEngineCodes.CAPABILITIES_INVALID)
            val edition = parsed.string("edition") ?: return LocalEditionResult.Failed(LocalEngineCodes.CAPABILITIES_INVALID)
            val lines = parsed["lines"]?.jsonArray ?: return LocalEditionResult.Failed(LocalEngineCodes.CAPABILITIES_INVALID)
            val revision = parsed.int("linesRevision") ?: return LocalEditionResult.Failed(LocalEngineCodes.CAPABILITIES_INVALID)
            val sandbox = parsed.string("sandboxProviderState")
            val loopback = "http://127.0.0.1:$port"
            val first = lines.firstOrNull()?.jsonObject
            val firstUrl = first?.string("url")
            val valid = edition == "local" &&
                revision >= 1 &&
                sandbox == "absent" &&
                lines.isNotEmpty() &&
                firstUrl == loopback &&
                first?.string("source") == "host" &&
                first?.string("channel") == "lan"
            if (!valid) return LocalEditionResult.Failed(LocalEngineCodes.CAPABILITIES_INVALID)
            LocalEditionResult.Ok(
                LocalCapabilitiesSummary(
                    edition = edition,
                    lineCount = lines.size,
                    linesRevision = revision,
                    loopbackUrl = loopback,
                ),
            )
        } catch (_: Exception) {
            LocalEditionResult.Failed(LocalEngineCodes.CAPABILITIES_INVALID)
        }
    }
}

/**
 * Wait for the engine ready line without logging it; classifies stderr/exit
 * failures into a code-only result.
 */
object LocalEngineReadiness {
    fun await(port: Int, timeoutMs: Long = 15_000): LocalEditionResult<dev.dsh.mobile.engine.EngineReady> {
        val deadline = System.nanoTime() + timeoutMs * 1_000_000
        while (System.nanoTime() < deadline) {
            val remaining = ((deadline - System.nanoTime()) / 1_000_000).coerceAtLeast(0)
            val line = dev.dsh.mobile.engine.NativeNodeEngine.pollStdout(minOf(remaining, 250))
            if (line != null) {
                val ready = LocalEngineProtocol.parseReadyLine(line, port)
                if (ready != null) return LocalEditionResult.Ok(ready)
            }
            val exit = dev.dsh.mobile.engine.NativeNodeEngine.lastExitCode()
            if (exit != null) {
                val errorLine = dev.dsh.mobile.engine.NativeNodeEngine.stderrLines()
                    .asReversed().firstNotNullOfOrNull { LocalEngineProtocol.errorCode(it) }
                return LocalEditionResult.Failed(errorLine ?: "local-engine-exit-$exit")
            }
        }
        val errorLine = dev.dsh.mobile.engine.NativeNodeEngine.stderrLines()
            .asReversed().firstNotNullOfOrNull { LocalEngineProtocol.errorCode(it) }
        return LocalEditionResult.Failed(errorLine ?: LocalEngineCodes.READY_TIMEOUT)
    }
}

/** Stage directories and the bundled cordis profile for an explicit env map. */
fun prepareLocalEngineDirectories(env: Map<String, String?>, filesDir: File, assets: android.content.res.AssetManager): LocalEditionResult<Unit> {
    val checked = validateLocalEnvironment(env)
    if (checked is LocalEditionResult.Failed) return checked
    val environment = (checked as LocalEditionResult.Ok).value
    val dirs = listOf(environment.dshHome, environment.sessionRoot, environment.cwd).map(::File)
    for (dir in dirs) {
        if (!dir.exists() && !dir.mkdirs()) {
            return LocalEditionResult.Failed(LocalEditionCodes.CONFIG_INVALID)
        }
    }
    val config = File(environment.cordisConfig)
    val bundledConfig = File(filesDir, "local-engine/cordis.yml").canonicalFile
    if (config.canonicalFile == bundledConfig && !config.exists()) {
        config.parentFile?.mkdirs()
        val text = runCatching { assets.open("local-engine/cordis.yml").bufferedReader().use { it.readText() } }.getOrNull()
            ?: return LocalEditionResult.Failed(LocalEditionCodes.CONFIG_INVALID)
        config.writeText(text, Charsets.UTF_8)
        runCatching {
            config.setReadable(false, false)
            config.setReadable(true, true)
            config.setWritable(false, false)
            config.setWritable(true, true)
        }
    }
    if (!config.isFile) return LocalEditionResult.Failed(LocalEditionCodes.CONFIG_INVALID)
    return LocalEditionResult.Ok(Unit)
}
