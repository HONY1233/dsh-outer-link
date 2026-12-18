package dev.dsh.mobile.local

import kotlinx.serialization.Serializable
import java.io.File

/** Local Host edition contract mirrored from `lib/mobile-v1/local-edition.js` (M4-02/04/05). */
object LocalEditionCodes {
    const val CONFIG_MISSING = "local-config-missing"
    const val CONFIG_INVALID = "local-config-invalid"
    const val CLOSURE_MISSING = "runtime-closure-missing"
    const val CLOSURE_CHANGED = "closure-change-requires-new-release"
    const val PORT_CONFLICT = "PORT_CONFLICT"
    const val LAUNCH_TOKEN_MISSING = "launch-token-missing"
    const val ENGINE_MISSING = "local-engine-missing"
    const val ENGINE_INVALID = "local-engine-invalid"
    const val ENGINE_LAUNCHER_UNAVAILABLE = "local-engine-launcher-unavailable"
}

val LOCAL_REQUIRED_ENV = listOf("DSH_HOME", "DSH_CORDIS_CONFIG", "DSH_SESSION_ROOT")
val LOCAL_EDITIONS = setOf("remote", "local")
private val SUPPORTED_ABIS = setOf("arm64-v8a", "x86_64", "armeabi-v7a")
private val CLOSURE_HASH = Regex("^[0-9a-fA-F]{16,128}$")

sealed interface LocalEditionResult<out T> {
    data class Ok<T>(val value: T) : LocalEditionResult<T>
    data class Failed(val code: String, val missing: List<String> = emptyList()) : LocalEditionResult<Nothing>
}

data class LocalEnvironment(
    val dshHome: String,
    val cordisConfig: String,
    val sessionRoot: String,
    val cwd: String,
)

data class LocalHostLaunchPlan(
    val environment: LocalEnvironment,
    val launchToken: String,
    val authority: String,
    val port: Int,
    val runtimeClosureHash: String,
    val cliAssetsHash: String?,
    val loopbackCookiePath: String = "/",
    val cookieMaxAgeDays: Int = 30,
)

data class ReleaseClosureFacts(
    val releaseId: String? = null,
    val runtimeClosureHash: String? = null,
    val cliAssetsHash: String? = null,
)

data class EditionKey(val edition: String, val instanceId: String) {
    val key: String get() = "$edition:$instanceId"
}

data class EditionSnapshot(val edition: String, val instanceId: String)

data class EditionSelection(
    val key: String,
    val switched: Boolean,
    val resetPending: Boolean,
)

/**
 * Engine closure manifest expected at `assets/local-engine/closure.json`.
 * Missing files/companions fail closed; closure changes require a new releaseId.
 */
@Serializable
data class LocalEngineClosure(
    val releaseId: String = "",
    val runtimeClosureHash: String = "",
    val cliAssetsHash: String? = null,
    val engineAar: String = "",
    val rootfsBundle: String = "",
    val companions: List<String> = emptyList(),
    val abis: List<String> = emptyList(),
    val peerRange: String = "",
    val cookieMaxAgeDays: Int = 30,
)

fun isValidClosureHash(value: String?): Boolean =
    value != null && CLOSURE_HASH.matches(value)

/** Validate the explicit launch triple; never falls back to an implicit home directory. */
fun validateLocalEnvironment(values: Map<String, String?>): LocalEditionResult<LocalEnvironment> {
    val missing = LOCAL_REQUIRED_ENV.filter { values[it]?.trim().isNullOrEmpty() }
    if (missing.isNotEmpty()) {
        return LocalEditionResult.Failed(LocalEditionCodes.CONFIG_MISSING, missing)
    }
    val home = values["DSH_HOME"]!!.trim()
    val config = values["DSH_CORDIS_CONFIG"]!!.trim()
    val root = values["DSH_SESSION_ROOT"]!!.trim()
    val cwd = values["DSH_CWD"]?.trim()?.takeIf { it.isNotEmpty() } ?: root
    val paths = listOf(home, config, root, cwd)
    if (paths.any { it.startsWith("~") || !File(it).isAbsolute }) {
        return LocalEditionResult.Failed(LocalEditionCodes.CONFIG_INVALID)
    }
    val legacy = File(System.getProperty("user.home").orEmpty(), ".dsh").path
    if (paths.any { it == legacy || it.startsWith("$legacy${File.separator}") }) {
        return LocalEditionResult.Failed(LocalEditionCodes.CONFIG_INVALID)
    }
    return LocalEditionResult.Ok(LocalEnvironment(home, config, root, cwd))
}

fun prepareLocalHostLaunch(
    env: Map<String, String?>,
    launchToken: String?,
    authority: String?,
    port: Int,
    runtimeClosureHash: String?,
    cliAssetsHash: String? = null,
): LocalEditionResult<LocalHostLaunchPlan> {
    val environment = when (val checked = validateLocalEnvironment(env)) {
        is LocalEditionResult.Failed -> return checked
        is LocalEditionResult.Ok -> checked.value
    }
    if (launchToken.isNullOrEmpty()) {
        return LocalEditionResult.Failed(LocalEditionCodes.LAUNCH_TOKEN_MISSING)
    }
    if (authority.isNullOrBlank()) {
        return LocalEditionResult.Failed(LocalEditionCodes.CONFIG_INVALID)
    }
    if (port !in 1..65535) {
        return LocalEditionResult.Failed(LocalEditionCodes.PORT_CONFLICT)
    }
    if (!isValidClosureHash(runtimeClosureHash)) {
        return LocalEditionResult.Failed(LocalEditionCodes.CLOSURE_MISSING)
    }
    return LocalEditionResult.Ok(
        LocalHostLaunchPlan(
            environment = environment,
            launchToken = launchToken,
            authority = authority,
            port = port,
            runtimeClosureHash = runtimeClosureHash!!,
            cliAssetsHash = cliAssetsHash?.take(32),
        ),
    )
}

/** Closure changes are only allowed under a new releaseId; hot updates are rejected. */
fun checkClosureChange(
    active: ReleaseClosureFacts?,
    next: ReleaseClosureFacts?,
): LocalEditionResult<Unit> {
    val nextHash = next?.runtimeClosureHash
    if (!isValidClosureHash(nextHash)) {
        return LocalEditionResult.Failed(LocalEditionCodes.CLOSURE_MISSING)
    }
    if (active == null) return LocalEditionResult.Ok(Unit)
    val changed = active.runtimeClosureHash != nextHash ||
        (active.cliAssetsHash != null && next?.cliAssetsHash != null &&
            active.cliAssetsHash != next.cliAssetsHash)
    if (!changed) return LocalEditionResult.Ok(Unit)
    if (next?.releaseId.isNullOrEmpty() || next?.releaseId == active.releaseId) {
        return LocalEditionResult.Failed(LocalEditionCodes.CLOSURE_CHANGED)
    }
    return LocalEditionResult.Ok(Unit)
}

/** Validate the bundled engine closure manifest before any launch attempt. */
fun validateEngineClosure(closure: LocalEngineClosure): LocalEditionResult<Unit> {
    if (closure.releaseId.isBlank()) {
        return LocalEditionResult.Failed(LocalEditionCodes.ENGINE_INVALID, listOf("releaseId"))
    }
    if (!isValidClosureHash(closure.runtimeClosureHash)) {
        return LocalEditionResult.Failed(LocalEditionCodes.CLOSURE_MISSING, listOf("runtimeClosureHash"))
    }
    val missing = buildList {
        if (closure.engineAar.isBlank()) add("engineAar")
        if (closure.rootfsBundle.isBlank()) add("rootfsBundle")
        if (closure.companions.isEmpty() || closure.companions.any { it.isBlank() }) add("companions")
        if (closure.abis.isEmpty()) add("abis")
        if (closure.abis.any { it !in SUPPORTED_ABIS }) add("abis")
        if (closure.peerRange.isBlank()) add("peerRange")
        if (closure.cookieMaxAgeDays != 30) add("cookieMaxAgeDays")
    }
    if (missing.isNotEmpty()) {
        return LocalEditionResult.Failed(LocalEditionCodes.ENGINE_INVALID, missing)
    }
    return LocalEditionResult.Ok(Unit)
}

/** Explicit `(edition, instanceId)` single-active arbiter. */
class EditionArbiter(initial: EditionKey? = null) {
    private var current: EditionKey? = initial?.also { requireValid(it) }

    private fun requireValid(input: EditionKey) {
        require(input.edition in LOCAL_EDITIONS && input.instanceId.isNotEmpty()) {
            "dsh-mobile: edition and instanceId are required"
        }
    }

    fun active(): EditionKey? = current

    fun select(edition: String, instanceId: String): EditionSelection {
        val next = EditionKey(edition, instanceId)
        requireValid(next)
        val switched = current == null || current != next
        current = next
        return EditionSelection(next.key, switched = switched, resetPending = switched)
    }

    fun key(edition: String, instanceId: String): String {
        val input = EditionKey(edition, instanceId)
        requireValid(input)
        return input.key
    }

    fun isActive(edition: String, instanceId: String): Boolean =
        current == EditionKey(edition, instanceId)

    fun matches(snapshot: EditionSnapshot?): Boolean =
        snapshot != null && current?.edition == snapshot.edition &&
            current?.instanceId == snapshot.instanceId

    fun clear() {
        current = null
    }
}


/**
 * Explicit deep-link edition guard (X15): a link carrying edition/instance
 * metadata must match the active edition and instance, otherwise the caller
 * returns to the session list instead of opening an unrelated session.
 */
fun deepLinkEditionMismatch(
    activeEdition: String,
    activeRemoteInstanceId: String?,
    localInstanceId: String?,
    linkEdition: String?,
    linkInstanceId: String?,
): Boolean {
    val wantedEdition = linkEdition?.trim().orEmpty()
    if (wantedEdition.isEmpty()) return false
    if (wantedEdition !in LOCAL_EDITIONS) return true
    if (activeEdition != wantedEdition) return true
    val wantedInstance = linkInstanceId?.trim().orEmpty()
    if (wantedInstance.isEmpty()) return false
    val activeInstance = when (activeEdition) {
        "local" -> localInstanceId?.trim().orEmpty()
        else -> activeRemoteInstanceId?.trim().orEmpty()
    }
    return activeInstance.isNotEmpty() && activeInstance != wantedInstance
}
