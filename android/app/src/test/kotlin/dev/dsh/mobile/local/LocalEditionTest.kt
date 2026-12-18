package dev.dsh.mobile.local

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class LocalEditionTest {
    private val env = mapOf(
        "DSH_HOME" to "/data/user/0/dev.dsh.mobile/files/home",
        "DSH_CORDIS_CONFIG" to "/data/user/0/dev.dsh.mobile/files/cordis.yml",
        "DSH_SESSION_ROOT" to "/data/user/0/dev.dsh.mobile/files/sessions",
    )

    @Test
    fun `explicit environment triple is required and cwd defaults to session root`() {
        val missing = validateLocalEnvironment(mapOf("DSH_HOME" to "/tmp/home"))
        assertTrue(missing is LocalEditionResult.Failed)
        assertEquals(LocalEditionCodes.CONFIG_MISSING, (missing as LocalEditionResult.Failed).code)
        assertEquals(listOf("DSH_CORDIS_CONFIG", "DSH_SESSION_ROOT"), missing.missing)

        for (key in listOf("DSH_HOME", "DSH_CORDIS_CONFIG", "DSH_SESSION_ROOT")) {
            val result = validateLocalEnvironment(env - key)
            assertTrue(result is LocalEditionResult.Failed)
            assertEquals(LocalEditionCodes.CONFIG_MISSING, (result as LocalEditionResult.Failed).code)
            assertEquals(listOf(key), result.missing)
        }

        val relative = validateLocalEnvironment(env + ("DSH_SESSION_ROOT" to "sessions"))
        assertTrue(relative is LocalEditionResult.Failed)
        assertEquals(LocalEditionCodes.CONFIG_INVALID, (relative as LocalEditionResult.Failed).code)

        val ok = validateLocalEnvironment(env) as LocalEditionResult.Ok
        assertEquals(env["DSH_SESSION_ROOT"], ok.value.cwd)
        val explicit = validateLocalEnvironment(env + ("DSH_CWD" to "/data/work")) as LocalEditionResult.Ok
        assertEquals("/data/work", explicit.value.cwd)
    }

    @Test
    fun `launch plan validates token authority port and closure hash`() {
        val token = prepareLocalHostLaunch(env, null, "127.0.0.1:3090", 3090, "0123456789abcdef")
        assertEquals(LocalEditionCodes.LAUNCH_TOKEN_MISSING, (token as LocalEditionResult.Failed).code)
        assertTrue(prepareLocalHostLaunch(env, "t", "", 3090, "0123456789abcdef") is LocalEditionResult.Failed)
        val port = prepareLocalHostLaunch(env, "t", "127.0.0.1:3090", 0, "0123456789abcdef")
        assertEquals(LocalEditionCodes.PORT_CONFLICT, (port as LocalEditionResult.Failed).code)
        assertTrue(prepareLocalHostLaunch(env, "t", "127.0.0.1:3090", 70000, "0123456789abcdef") is LocalEditionResult.Failed)
        val closure = prepareLocalHostLaunch(env, "t", "127.0.0.1:3090", 3090, "not-hex")
        assertEquals(LocalEditionCodes.CLOSURE_MISSING, (closure as LocalEditionResult.Failed).code)
        val plan = prepareLocalHostLaunch(
            env,
            "launch-token",
            "127.0.0.1:3090",
            3090,
            "0123456789abcdef0123456789abcdef",
            "cli-assets-hash",
        )
        assertTrue(plan is LocalEditionResult.Ok)
        val value = (plan as LocalEditionResult.Ok).value
        assertEquals("0123456789abcdef0123456789abcdef", value.runtimeClosureHash)
        assertEquals("/", value.loopbackCookiePath)
        assertEquals(30, value.cookieMaxAgeDays)
    }

    @Test
    fun `closure changes require a new releaseId`() {
        val active = ReleaseClosureFacts("rel-1", "0123456789abcdef", "cli-1")
        assertTrue(checkClosureChange(null, ReleaseClosureFacts("rel-1", "0123456789abcdef")) is LocalEditionResult.Ok)
        assertTrue(checkClosureChange(active, ReleaseClosureFacts("rel-1", "0123456789abcdef", "cli-1")) is LocalEditionResult.Ok)
        val hot = checkClosureChange(active, ReleaseClosureFacts("rel-1", "fedcba9876543210", "cli-1"))
        assertEquals(LocalEditionCodes.CLOSURE_CHANGED, (hot as LocalEditionResult.Failed).code)
        assertTrue(checkClosureChange(active, ReleaseClosureFacts("rel-2", "fedcba9876543210", "cli-1")) is LocalEditionResult.Ok)
        val missing = checkClosureChange(active, ReleaseClosureFacts("rel-2", ""))
        assertEquals(LocalEditionCodes.CLOSURE_MISSING, (missing as LocalEditionResult.Failed).code)
    }

    @Test
    fun `edition arbiter keys snapshots by edition and instanceId`() {
        val arbiter = EditionArbiter()
        assertNull(arbiter.active())
        val first = arbiter.select("remote", "inst-1")
        assertEquals("remote:inst-1", first.key)
        assertTrue(first.switched)
        assertTrue(first.resetPending)
        assertFalse(arbiter.select("remote", "inst-1").switched)
        assertTrue(arbiter.isActive("remote", "inst-1"))
        assertTrue(arbiter.matches(EditionSnapshot("remote", "inst-1")))
        assertFalse(arbiter.matches(EditionSnapshot("local", "inst-1")))
        assertTrue(arbiter.matches(null).not())
        val switched = arbiter.select("local", "inst-1")
        assertTrue(switched.switched)
        assertTrue(switched.resetPending)
        var rejected = false
        try {
            arbiter.select("other", "inst-1")
        } catch (error: IllegalArgumentException) {
            rejected = true
        }
        assertTrue(rejected)
        arbiter.clear()
        assertNull(arbiter.active())
    }

    @Test
    fun `engine closure manifest requires all release artifacts`() {
        val closure = LocalEngineClosure(
            releaseId = "rel-1",
            runtimeClosureHash = "0123456789abcdef0123456789abcdef",
            engineAar = "local-engine/engine.aar",
            rootfsBundle = "local-engine/rootfs.bundle",
            companions = listOf("local-engine/libnode.so"),
            abis = listOf("arm64-v8a"),
            peerRange = ">=0.2.0-0 || ^0.3.0-alpha.1",
        )
        assertTrue(validateEngineClosure(closure) is LocalEditionResult.Ok)
        val invalid = validateEngineClosure(closure.copy(companions = emptyList(), cookieMaxAgeDays = 7))
        assertTrue(invalid is LocalEditionResult.Failed)
        assertEquals(LocalEditionCodes.ENGINE_INVALID, (invalid as LocalEditionResult.Failed).code)
        assertTrue(invalid.missing.containsAll(listOf("companions", "cookieMaxAgeDays")))
        val badHash = validateEngineClosure(closure.copy(runtimeClosureHash = "short"))
        assertEquals(LocalEditionCodes.CLOSURE_MISSING, (badHash as LocalEditionResult.Failed).code)
        val badAbi = validateEngineClosure(closure.copy(abis = listOf("riscv64")))
        assertTrue(badAbi is LocalEditionResult.Failed)
        assertNotNull(badAbi)
    }

    @Test
    fun `deep link edition and instance mismatch falls back to session list`() {
        assertFalse(deepLinkEditionMismatch("remote", "inst-1", null, null, null))
        assertFalse(deepLinkEditionMismatch("remote", "inst-1", null, "remote", "inst-1"))
        assertTrue(deepLinkEditionMismatch("remote", "inst-1", null, "local", "inst-1"))
        assertTrue(deepLinkEditionMismatch("remote", "inst-1", null, "remote", "inst-2"))
        assertTrue(deepLinkEditionMismatch("remote", "inst-1", null, "other", "inst-1"))
        assertTrue(deepLinkEditionMismatch("local", "remote-1", "local-7", "remote", "remote-1"))
        assertFalse(deepLinkEditionMismatch("local", "remote-1", "local-7", "local", "local-7"))
        assertTrue(deepLinkEditionMismatch("local", "remote-1", "local-7", "local", "local-8"))
        // Missing local id is unknown, not an automatic mismatch.
        assertFalse(deepLinkEditionMismatch("local", "remote-1", null, "local", "local-7"))
    }
}
