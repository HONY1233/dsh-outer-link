package dev.dsh.mobile.data

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ConnectionLineTest {
    @Test
    fun `connected route names mode latency and probe action`() {
        val line = connectionLine(
            ConnectionSummary(
                mode = "p2p",
                label = "P2P 直连",
                signal = 4,
                latencyMs = 32,
                connected = true,
                phase = "connected",
                peerState = "valid",
            ),
        )
        assertEquals("P2P 直连 · 32ms", line.sentence)
        assertEquals("可操作", line.word)
        assertEquals("探测线路", line.action)
        assertEquals(4, line.signal)
        assertFalse(line.stale)
    }

    @Test
    fun `connected without latency uses neutral signal and dash`() {
        val line = connectionLine(
            ConnectionSummary(
                label = "局域网",
                signal = 3,
                connected = true,
                phase = "connected",
                peerState = "valid",
            ),
        )
        assertEquals("局域网 · —", line.sentence)
        assertEquals(3, line.signal)
        assertEquals("探测线路", line.action)
    }

    @Test
    fun `revoked peer always needs repair and has no signal`() {
        val line = connectionLine(
            ConnectionSummary(
                phase = "offline",
                peerState = "revoked",
                reason = "peer-revoked",
                signal = 4,
                connected = true,
            ),
        )
        assertEquals("需重新配对", line.sentence)
        assertEquals("需你处理", line.word)
        assertEquals("重新配对", line.action)
        assertEquals(0, line.signal)
        assertTrue(line.stale)
    }

    @Test
    fun `phase progression maps to conservative waiting lines`() {
        val connecting = connectionLine(
            ConnectionSummary(phase = "connecting", signal = 4),
        )
        assertEquals("正在建立连接", connecting.sentence)
        assertEquals("等待", connecting.word)
        assertNull(connecting.action)
        assertEquals(0, connecting.signal)

        val switching = connectionLine(
            ConnectionSummary(phase = "recovering", channel = "switching"),
        )
        assertEquals("正在切换线路", switching.sentence)
        assertEquals("等待", switching.word)

        val recovering = connectionLine(ConnectionSummary(phase = "recovering"))
        assertEquals("重连中…", recovering.sentence)
        assertEquals("等待", recovering.word)
    }

    @Test
    fun `baseline timeout and incomplete state offer diagnostics`() {
        val timeout = connectionLine(
            ConnectionSummary(phase = "recovering", reason = "baseline-timeout"),
        )
        assertEquals("仍未连上", timeout.sentence)
        assertEquals("查看诊断", timeout.action)
        assertTrue(timeout.stale)

        val incomplete = connectionLine(
            ConnectionSummary(phase = "offline", reason = "state-incomplete"),
        )
        assertEquals("未连接", incomplete.sentence)
        assertEquals("查看诊断", incomplete.action)

        val noReachable = connectionLine(
            ConnectionSummary(phase = "offline", reason = "no-reachable-line"),
        )
        assertEquals("未连接", noReachable.sentence)
        assertEquals("重新配对", noReachable.action)
    }

    @Test
    fun `stale cursor keeps connected sentence and marks stale`() {
        val line = connectionLine(
            ConnectionSummary(
                label = "本机转发",
                signal = 4,
                latencyMs = 12,
                connected = true,
                phase = "connected",
                peerState = "valid",
                cursorState = "stale",
            ),
        )
        assertEquals("部分历史正在同步", line.sentence)
        assertEquals("等待", line.word)
        assertNull(line.action)
        assertEquals(4, line.signal)
        assertTrue(line.stale)
    }
}
