package dev.dsh.mobile.bridge

import dev.dsh.mobile.core.model.Credentials
import dev.dsh.mobile.core.model.PendingApproval
import dev.dsh.mobile.core.model.PendingQuestion
import dev.dsh.mobile.core.model.QuestionOption
import dev.dsh.mobile.core.model.QuestionPrompt
import dev.dsh.mobile.core.model.ToolNode
import dev.dsh.mobile.data.AppState
import dev.dsh.mobile.data.ConversationState
import dev.dsh.mobile.data.P2pStatus
import dev.dsh.mobile.data.TransportRow
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class BridgeStateTest {
    private val credentials = Credentials(
        baseUrl = "http://127.0.0.1:3090",
        instanceId = "dev4001",
        instanceName = "WSL",
        deviceId = "device_1",
        credential = "secret-credential",
        deviceKey = "secret-device-key",
        keyId = "key_1",
    )

    @Test
    fun `credentials cross the bridge without secrets`() {
        val map = BridgeState.app(AppState(credentials = credentials), revision = 9)
        val safe = map["credentials"] as Map<*, *>
        assertEquals(9L, map["revision"])
        assertEquals("http://127.0.0.1:3090", safe["baseUrl"])
        assertFalse(safe.containsKey("credential"))
        assertFalse(safe.containsKey("deviceKey"))
        assertNull(safe["credential"])
    }

    @Test
    fun `tool and pending interactions are serializable maps`() {
        val tool = ToolNode(
            callId = "call_1",
            name = "terminal",
            title = "pwd",
            status = "done",
            output = "/tmp",
            seq = 3,
            time = 100,
        )
        val conversation = ConversationState(
            sessionId = "s1",
            title = "test",
            items = listOf(tool),
            pending = listOf(
                PendingApproval(rpcId = "a1", sessionId = "s1", toolName = "terminal"),
                PendingQuestion(
                    rpcId = "q1",
                    sessionId = "s1",
                    questions = listOf(
                        QuestionPrompt(
                            id = "qid",
                            question = "Pick",
                            options = listOf(QuestionOption("A"), QuestionOption("B")),
                        ),
                    ),
                ),
            ),
            connected = true,
        )
        val map = BridgeState.app(
            AppState(credentials = credentials, session = conversation),
            revision = 1,
        )
        val wire = map["conversation"] as Map<*, *>
        val item = (wire["items"] as List<*>).single() as Map<*, *>
        assertEquals("tool", item["kind"])
        assertEquals("pwd", item["title"])
        assertEquals("/tmp", item["output"])
        val pending = wire["pending"] as List<*>
        assertEquals("approval", (pending[0] as Map<*, *>)["kind"])
        assertEquals("question", (pending[1] as Map<*, *>)["kind"])
        assertTrue((pending[1] as Map<*, *>)["questions"] is List<*>)
    }

    @Test
    fun `transport rows expose probe results and the active origin`() {
        val map = BridgeState.app(
            AppState(
                credentials = credentials,
                transports = listOf(
                    TransportRow(url = "http://127.0.0.1:3090", current = true, reachable = true, latencyMs = 12),
                    TransportRow(url = "http://100.64.0.5:3090", current = false, reachable = false, error = "timeout"),
                ),
                transportProbing = false,
            ),
            revision = 2,
        )
        val rows = map["transports"] as List<*>
        assertEquals(2, rows.size)
        val current = rows[0] as Map<*, *>
        assertEquals(true, current["current"])
        assertEquals(true, current["reachable"])
        assertEquals(12L, current["latencyMs"])
        val other = rows[1] as Map<*, *>
        assertEquals(false, other["current"])
        assertEquals("timeout", other["error"])
    }
    @Test
    fun `p2p line state crosses the bridge`() {
        val map = BridgeState.app(
            AppState(
                credentials = credentials.copy(tunnelEnabled = true),
                p2pLine = dev.dsh.mobile.data.P2pLineStatus(
                    active = true,
                    localUrl = "http://127.0.0.1:41234",
                ),
            ),
            revision = 5,
        )
        val safe = map["credentials"] as Map<*, *>
        assertEquals(true, safe["tunnelEnabled"])
        val line = map["p2pLine"] as Map<*, *>
        assertEquals(true, line["active"])
        assertEquals("http://127.0.0.1:41234", line["localUrl"])
    }

    @Test
    fun `p2p tunnel result crosses the bridge`() {
        val map = BridgeState.app(
            AppState(
                credentials = credentials,
                p2pTunnel = dev.dsh.mobile.data.P2pTunnelStatus(
                    healthMs = 14,
                    sessions = 6,
                    sseFrames = 1,
                    target = "http://127.0.0.1:3091",
                ),
            ),
            revision = 4,
        )
        val tunnel = map["p2pTunnel"] as Map<*, *>
        assertEquals(14L, tunnel["healthMs"])
        assertEquals(6, tunnel["sessions"])
        assertEquals(1, tunnel["sseFrames"])
        assertEquals(null, tunnel["error"])
    }

    @Test
    fun `p2p probe result crosses the bridge`() {
        val map = BridgeState.app(
            AppState(
                credentials = credentials,
                p2p = P2pStatus(
                    connected = true,
                    latencyMs = 8,
                    channel = "dsh",
                    url = "http://127.0.0.1:3091",
                ),
            ),
            revision = 3,
        )
        val p2p = map["p2p"] as Map<*, *>
        assertEquals(true, p2p["connected"])
        assertEquals(8L, p2p["latencyMs"])
        assertEquals("dsh", p2p["channel"])
        assertEquals("http://127.0.0.1:3091", p2p["url"])
    }

    @Test
    fun `stats terminal and git cross the bridge without the transcript`() {
        val conversation = ConversationState(
            sessionId = "s1",
            title = "test",
            stats = dev.dsh.mobile.core.model.SessionStatsResponse(
                sessionId = "s1",
                stats = dev.dsh.mobile.core.model.SessionStats(turns = 2, steps = 3),
                tokens = dev.dsh.mobile.core.model.TokenUsage(
                    uncachedInputTokens = 10,
                    outputTokens = 5,
                    totalTokens = 15,
                ),
                pressure = dev.dsh.mobile.core.model.ContextPressure(
                    projectedTokens = 100,
                    contextWindow = 1000,
                ),
            ),
            terminal = dev.dsh.mobile.data.TerminalSession(
                terminalId = "t1",
                shell = "bash",
                cwd = "/work",
                open = true,
                running = true,
                output = "secret transcript",
            ),
        )
        val git = dev.dsh.mobile.data.GitState(
            workspaceId = "w1",
            summary = dev.dsh.mobile.core.model.GitSummary(
                isRepo = true,
                branch = "main",
                counts = dev.dsh.mobile.core.model.GitCounts(staged = 1, untracked = 2),
            ),
            log = dev.dsh.mobile.core.model.GitLog(
                isRepo = true,
                items = listOf(
                    dev.dsh.mobile.core.model.GitCommit(
                        hash = "abc",
                        shortHash = "abc",
                        subject = "first",
                    ),
                ),
            ),
        )
        val map = BridgeState.app(
            AppState(credentials = credentials, session = conversation, git = git),
            revision = 1,
        )
        val wire = map["conversation"] as Map<*, *>
        val stats = wire["stats"] as Map<*, *>
        assertEquals("s1", stats["sessionId"])
        assertEquals(2, (stats["stats"] as Map<*, *>)["turns"])
        assertEquals(15L, (stats["tokens"] as Map<*, *>)["totalTokens"])
        assertEquals(1000L, (stats["pressure"] as Map<*, *>)["contextWindow"])
        val terminal = wire["terminal"] as Map<*, *>
        assertEquals("t1", terminal["terminalId"])
        assertTrue(terminal["open"] as Boolean)
        assertFalse(terminal.containsKey("output"))

        val gitWire = map["git"] as Map<*, *>
        assertEquals("w1", gitWire["workspaceId"])
        val summary = gitWire["summary"] as Map<*, *>
        assertEquals("main", summary["branch"])
        assertEquals(3, (summary["counts"] as Map<*, *>)["total"])
        val log = gitWire["log"] as Map<*, *>
        val commit = (log["items"] as List<*>).single() as Map<*, *>
        assertEquals("first", commit["subject"])
    }


    @Test
    fun `connection and session mode state cross the bridge`() {
        val conversation = ConversationState(
            sessionId = "s1",
            title = "blank",
            connected = true,
            agentPreset = "ptc",
            blank = true,
            selectingMode = true,
            modeError = "会话已开始，模式不可更改",
        )
        val map = BridgeState.app(
            AppState(
                credentials = credentials.copy(tunnelEnabled = true),
                transports = listOf(
                    dev.dsh.mobile.data.TransportRow(
                        url = credentials.baseUrl,
                        current = true,
                        reachable = true,
                    ),
                ),
                p2pLine = dev.dsh.mobile.data.P2pLineStatus(active = true),
                p2p = P2pStatus(connected = true, latencyMs = 22),
                agentPresets = listOf(
                    dev.dsh.mobile.core.model.AgentPresetInfo(
                        id = "ptc",
                        name = "PTC 模式",
                        description = "batch tools",
                        isDefault = false,
                        available = true,
                    ),
                ),
                agentPresetsUnavailable = false,
                selectingAgentPreset = true,
                session = conversation,
            ),
            revision = 11,
        )
        val connection = map["connection"] as Map<*, *>
        assertEquals("p2p", connection["mode"])
        assertEquals("P2P 直连", connection["label"])
        assertEquals(4, connection["signal"])
        assertEquals(22L, connection["latencyMs"])
        assertEquals(true, connection["connected"])

        val presets = map["agentPresets"] as List<*>
        val preset = presets.single() as Map<*, *>
        assertEquals("ptc", preset["id"])
        assertEquals("PTC 模式", preset["name"])
        assertEquals(true, map["selectingAgentPreset"])

        val wire = map["conversation"] as Map<*, *>
        assertEquals("ptc", wire["agentPreset"])
        assertEquals(true, wire["blank"])
        assertEquals(true, wire["selectingMode"])
        assertEquals("会话已开始，模式不可更改", wire["modeError"])
    }

    @Test
    fun `grouped plugins and protected flags cross the bridge`() {
        val plugin = dev.dsh.mobile.core.model.PluginInfo(
            id = "entry-gw",
            title = "移动网关",
            enabled = true,
            phase = "active",
            readOnly = true,
            protected = true,
        )
        val map = BridgeState.app(
            AppState(
                credentials = credentials,
                plugins = listOf(plugin),
                pluginGroups = listOf(
                    dev.dsh.mobile.core.model.PluginGroupInfo(
                        id = "g_voice",
                        title = "语音输入",
                        description = "voice",
                        kind = "official",
                        bundle = dev.dsh.mobile.core.model.PluginBundleState(
                            enabled = false,
                            toggleable = true,
                            protected = false,
                        ),
                        items = listOf(plugin),
                    ),
                ),
            ),
            revision = 12,
        )
        val groups = map["pluginGroups"] as List<*>
        val group = groups.single() as Map<*, *>
        assertEquals("g_voice", group["id"])
        assertEquals("语音输入", group["title"])
        val bundle = group["bundle"] as Map<*, *>
        assertEquals(false, bundle["enabled"])
        assertEquals(true, bundle["toggleable"])
        assertEquals(false, bundle["protected"])
        val items = group["items"] as List<*>
        val wire = items.single() as Map<*, *>
        assertEquals(true, wire["protected"])
        val flat = (map["plugins"] as List<*>).single() as Map<*, *>
        assertEquals(true, flat["protected"])
    }
}
