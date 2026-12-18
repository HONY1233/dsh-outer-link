package dev.dsh.mobile.data

import dev.dsh.mobile.core.model.Credentials
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class ConnectionSummaryTest {
    private fun credentials(
        baseUrl: String,
        tunnelEnabled: Boolean = false,
        tailnetEnabled: Boolean = false,
    ) = Credentials(
        baseUrl = baseUrl,
        instanceId = "dev4001",
        instanceName = "WSL",
        deviceId = "device_1",
        credential = "secret",
        deviceKey = "secret-key",
        keyId = "key_1",
        tunnelEnabled = tunnelEnabled,
        tailnetEnabled = tailnetEnabled,
    )

    private fun state(
        baseUrl: String = "http://127.0.0.1:3090",
        tunnelEnabled: Boolean = false,
        tailnetEnabled: Boolean = false,
        current: TransportRow? = TransportRow(url = baseUrl, current = true, reachable = true),
        p2pLine: P2pLineStatus = P2pLineStatus(),
        p2p: P2pStatus = P2pStatus(),
        p2pTunnel: P2pTunnelStatus = P2pTunnelStatus(),
        tailnet: TailnetStatus = TailnetStatus(),
        session: ConversationState? = null,
        peerState: String = "valid",
        connectionReason: String? = null,
        lastProbeAtMs: Long? = null,
        retryTierMs: Long? = null,
        rehandshakeCount: Int = 0,
        contract: String = "",
        contractAdvertised: String = "",
        p2pSupported: Boolean = false,
    ) = AppState(
        credentials = credentials(baseUrl, tunnelEnabled, tailnetEnabled),
        transports = listOfNotNull(current),
        p2pLine = p2pLine,
        p2p = p2p,
        p2pTunnel = p2pTunnel,
        tailnet = tailnet,
        session = session,
        peerState = peerState,
        connectionReason = connectionReason,
        lastProbeAtMs = lastProbeAtMs,
        retryTierMs = retryTierMs,
        rehandshakeCount = rehandshakeCount,
        contract = contractAdvertised,
        p2pSupported = p2pSupported,
    )

    @Test
    fun `no credentials means offline`() {
        val summary = connectionSummary(AppState())
        assertEquals("offline", summary.mode)
        assertEquals("未连接", summary.label)
        assertEquals(0, summary.signal)
        assertFalse(summary.connected)
    }

    @Test
    fun `loopback is the default local route`() {
        val summary = connectionSummary(state())
        assertEquals("loopback", summary.mode)
        assertEquals("本机转发", summary.label)
        assertTrue(summary.connected)
        assertEquals(3, summary.signal)
    }

    @Test
    fun `p2p line wins and prefers probe latency`() {
        val summary = connectionSummary(
            state(
                tunnelEnabled = true,
                p2pLine = P2pLineStatus(active = true, localUrl = "http://127.0.0.1:40000"),
                p2p = P2pStatus(connected = true, latencyMs = 22),
                p2pTunnel = P2pTunnelStatus(healthMs = 14),
                current = TransportRow(url = "https://dsh.example.com", current = true, reachable = true, latencyMs = 99),
            ),
        )
        assertEquals("p2p", summary.mode)
        assertEquals("P2P 直连", summary.label)
        assertEquals(22L, summary.latencyMs)
        assertEquals(4, summary.signal)
    }

    @Test
    fun `p2p falls back to tunnel health when the probe has no latency`() {
        val summary = connectionSummary(
            state(
                tunnelEnabled = true,
                p2pLine = P2pLineStatus(active = true),
                p2pTunnel = P2pTunnelStatus(healthMs = 140),
            ),
        )
        assertEquals("p2p", summary.mode)
        assertEquals(140L, summary.latencyMs)
        assertEquals(3, summary.signal)
    }

    @Test
    fun `tailnet requires both the tsnet node and a CGNAT origin`() {
        val running = TailnetStatus(state = "running")
        val onTailnet = connectionSummary(
            state(
                baseUrl = "http://100.64.0.5:3090",
                tailnetEnabled = true,
                tailnet = running,
                current = TransportRow(url = "http://100.64.0.5:3090", current = true, reachable = true, latencyMs = 45),
            ),
        )
        assertEquals("tailnet", onTailnet.mode)
        assertEquals("Tailnet", onTailnet.label)
        assertEquals(4, onTailnet.signal)

        val stopped = connectionSummary(
            state(
                baseUrl = "http://100.64.0.5:3090",
                tailnetEnabled = true,
                tailnet = TailnetStatus(state = "stopped"),
            ),
        )
        assertEquals("https", stopped.mode)
    }

    @Test
    fun `lan cloudflare and public https are classified by origin`() {
        assertEquals(
            "lan",
            connectionSummary(state(baseUrl = "http://192.168.1.20:3090")).mode,
        )
        assertEquals(
            "lan",
            connectionSummary(state(baseUrl = "http://my-pc.local:3090")).mode,
        )
        assertEquals(
            "cloudflare",
            connectionSummary(state(baseUrl = "https://abc.trycloudflare.com")).mode,
        )
        assertEquals(
            "cloudflare",
            connectionSummary(
                state(
                    baseUrl = "https://abc.trycloudflare.com",
                    current = TransportRow(
                        url = "https://abc.trycloudflare.com",
                        current = true,
                        reachable = true,
                        name = "Cloudflare Tunnel",
                        source = "host",
                    ),
                ),
            ).mode,
        )
        assertEquals(
            "https",
            connectionSummary(state(baseUrl = "https://dsh.example.com")).mode,
        )
    }

    @Test
    fun `signal thresholds follow latency buckets`() {
        fun signalFor(latency: Long) = connectionSummary(
            state(
                current = TransportRow(
                    url = "http://127.0.0.1:3090",
                    current = true,
                    reachable = true,
                    latencyMs = latency,
                ),
            ),
        ).signal

        assertEquals(4, signalFor(80))
        assertEquals(3, signalFor(81))
        assertEquals(3, signalFor(200))
        assertEquals(2, signalFor(201))
        assertEquals(2, signalFor(500))
        assertEquals(1, signalFor(501))
    }

    @Test
    fun `unprobed or missing route is offline until verified`() {
        val unprobed = connectionSummary(
            state(
                current = TransportRow(url = "http://127.0.0.1:3090", current = true, reachable = null),
            ),
        )
        assertEquals("offline", unprobed.mode)
        assertEquals(0, unprobed.signal)
        assertFalse(unprobed.connected)

        val missing = connectionSummary(state(current = null))
        assertEquals("offline", missing.mode)
        assertFalse(missing.connected)
    }

    @Test
    fun `verified p2p route is required to report p2p online`() {
        val unverified = connectionSummary(
            state(
                tunnelEnabled = true,
                p2pLine = P2pLineStatus(active = true),
                current = TransportRow(url = "https://dsh.example.com", current = true, reachable = null),
            ),
        )
        assertEquals("offline", unverified.mode)
        assertFalse(unverified.connected)

        val staleSession = connectionSummary(
            state(
                session = ConversationState(sessionId = "s1", title = "t", connected = true),
                current = TransportRow(url = "http://127.0.0.1:3090", current = true, reachable = false),
            ),
        )
        assertEquals("offline", staleSession.mode)
        assertFalse(staleSession.connected)
    }

    @Test
    fun `unreachable transport or disconnected session is offline`() {
        val unreachable = connectionSummary(
            state(
                current = TransportRow(url = "http://127.0.0.1:3090", current = true, reachable = false),
            ),
        )
        assertEquals("offline", unreachable.mode)
        assertEquals(0, unreachable.signal)
        assertFalse(unreachable.connected)

        val disconnected = connectionSummary(
            state(
                session = ConversationState(sessionId = "s1", title = "t", connected = false),
            ),
        )
        assertEquals("offline", disconnected.mode)
        assertFalse(disconnected.connected)

        val connected = connectionSummary(
            state(
                session = ConversationState(sessionId = "s1", title = "t", connected = true),
            ),
        )
        assertTrue(connected.connected)
        assertEquals("loopback", connected.mode)
    }

    @Test
    fun `full diagnostics reflect phase layers cursor and retry state`() {
        val summary = connectionSummary(
            state(
                session = ConversationState(
                    sessionId = "s1",
                    title = "t",
                    connected = true,
                    generation = "gen_1",
                    cursorState = "stale",
                    pendingReplayed = true,
                    pending = emptyList(),
                ),
                peerState = "valid",
                retryTierMs = 4000L,
                rehandshakeCount = 2,
                contractAdvertised = "2026-12-12",
            ),
        )
        assertEquals("connected", summary.phase)
        assertTrue(summary.connected)
        assertEquals("valid", summary.peerState)
        assertEquals("stale", summary.cursorState)
        assertEquals("gen_1", summary.generation)
        assertEquals("loopback", summary.channel)
        assertEquals("up", summary.linkState)
        assertEquals("live", summary.streamState)
        assertEquals(4000L, summary.retryTierMs)
        assertEquals(2, summary.rehandshakeCount)
        assertEquals("2026-12-12", summary.contract)
        assertTrue(summary.pendingReplayed)
        assertEquals("remote", summary.activeEdition)
        assertEquals("dev4001", summary.instanceId)
    }

    @Test
    fun `missing edition or instance marks state incomplete offline`() {
        val missingEdition = connectionSummary(
            state().copy(edition = ""),
        )
        assertEquals("offline", missingEdition.phase)
        assertFalse(missingEdition.connected)
        assertEquals("state-incomplete", missingEdition.reason)
        assertEquals(0, missingEdition.signal)
        assertEquals("unknown", missingEdition.activeEdition)

        val missingInstance = connectionSummary(
            state().copy(
                credentials = credentials("http://127.0.0.1:3090").copy(instanceId = ""),
            ),
        )
        assertEquals("offline", missingInstance.phase)
        assertEquals("state-incomplete", missingInstance.reason)
        assertEquals("", missingInstance.instanceId)
    }

    @Test
    fun `revoked peer is offline with peer-revoked reason`() {
        val summary = connectionSummary(
            state(
                peerState = "revoked",
                connectionReason = "auth-failed",
                current = TransportRow(url = "http://127.0.0.1:3090", current = true, reachable = true),
            ),
        )
        assertEquals("offline", summary.phase)
        assertFalse(summary.connected)
        assertEquals("revoked", summary.peerState)
        assertEquals("peer-revoked", summary.reason)
        assertEquals(0, summary.signal)
        assertEquals("down", summary.linkState)
    }

    @Test
    fun `probing route reports connecting phase without pretending online`() {
        val summary = connectionSummary(
            state(
                p2pLine = P2pLineStatus(starting = true),
                current = TransportRow(url = "http://127.0.0.1:3090", current = true, reachable = null),
            ),
        )
        assertEquals("connecting", summary.phase)
        assertFalse(summary.connected)
        assertEquals("switching", summary.channel)
        assertEquals(0, summary.signal)
    }

    @Test
    fun `recovering session exposes reopening stream state`() {
        val summary = connectionSummary(
            state(
                session = ConversationState(sessionId = "s1", title = "t", connected = false),
                current = TransportRow(url = "http://127.0.0.1:3090", current = true, reachable = true),
            ),
        )
        assertEquals("recovering", summary.phase)
        assertEquals("reopening", summary.streamState)
        assertFalse(summary.connected)
        assertEquals(0, summary.signal)
    }
}
