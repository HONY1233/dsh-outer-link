package dev.dsh.mobile.data

import dev.dsh.mobile.core.model.Credentials
import dev.dsh.mobile.core.model.Line
import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class ExternalChannelTest {
    private fun hostLine(
        channel: String,
        url: String,
        transport: String = "http",
        source: String = "host",
    ) = Line(url = url, transport = transport, source = source, channel = channel)

    @Test
    fun `host channel gate enforces https and 100 x mesh only`() {
        assertTrue(allowedHostLine(hostLine("lan", "http://192.168.1.5:51887")))
        assertTrue(allowedHostLine(hostLine("tailnet", "http://100.64.1.2:51887")))
        for (channel in listOf("cloudflared", "zeronews", "iepose-map")) {
            assertTrue(allowedHostLine(hostLine(channel, "https://example.test")))
            assertFalse(channel, allowedHostLine(hostLine(channel, "http://example.test")))
        }
        assertTrue(allowedHostLine(hostLine("iepose-mesh", "http://100.64.1.2:8080")))
        assertTrue(allowedHostLine(hostLine("iepose-mesh", "http://100.127.255.1:8080")))
        assertFalse(allowedHostLine(hostLine("iepose-mesh", "http://100.63.1.2:8080")))
        assertFalse(allowedHostLine(hostLine("iepose-mesh", "http://100.128.1.2:8080")))
        assertFalse(allowedHostLine(hostLine("iepose-mesh", "http://192.168.1.5:8080")))
        assertFalse(allowedHostLine(hostLine("iepose-mesh", "https://100.64.1.2:8080")))
        assertFalse(allowedHostLine(hostLine("zeronews", "https://example.test", source = "user")))
        assertFalse(allowedHostLine(hostLine("zeronews", "https://example.test", transport = "tcp")))
        assertFalse(allowedHostLine(hostLine("unknown", "https://example.test")))
    }

    @Test
    fun `line metadata decodes read only and locked external row leaves summary unchanged`() {
        val decoded = Json.decodeFromString(
            Line.serializer(),
            """{"url":"https://zero.example","name":"ZeroNews","transport":"http","source":"host","channel":"zeronews","accessLayer":["basic-auth","ip-allowlist"],"rotates":false,"quota":{"requests":10},"state":"locked","reason":"quota-exhausted","p2p":false}""",
        )
        assertEquals("zeronews", decoded.channel)
        assertEquals(listOf("basic-auth", "ip-allowlist"), decoded.accessLayer)
        assertFalse(decoded.rotates)
        assertEquals("locked", decoded.state)
        assertEquals("quota-exhausted", decoded.reason)

        val row = TransportRow(
            url = decoded.url,
            current = false,
            name = decoded.name,
            transport = decoded.transport,
            source = decoded.source,
            channel = decoded.channel,
            rotates = decoded.rotates,
            state = decoded.state,
            reason = decoded.reason,
            p2p = decoded.p2p,
        )
        assertTrue(row.readOnly)
        assertTrue(row.locked)
        assertFalse(row.current)

        val credentials = Credentials(
            baseUrl = "http://127.0.0.1:3090",
            instanceId = "dev4001",
            instanceName = "Host",
            deviceId = "device_1",
            credential = "credential-value",
            deviceKey = "device-key-value",
            keyId = "key_1",
        )
        val base = AppState(
            credentials = credentials,
            transports = listOf(TransportRow(url = credentials.baseUrl, current = true, reachable = true, latencyMs = 12)),
            peerState = "valid",
        )
        val withLocked = base.copy(transports = base.transports + row)
        assertEquals(connectionSummary(base), connectionSummary(withLocked))
        assertEquals("connected", connectionSummary(withLocked).phase)
        assertEquals("loopback", connectionSummary(withLocked).mode)
    }
}
