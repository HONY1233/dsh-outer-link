package dev.dsh.mobile.bridge

import dev.dsh.mobile.core.model.CommandInfo
import dev.dsh.mobile.core.model.CommandInput
import dev.dsh.mobile.core.model.CordisInspectMethod
import dev.dsh.mobile.core.model.CordisInspectProvider
import dev.dsh.mobile.core.model.CordisInspectQueryResponse
import dev.dsh.mobile.core.model.Credentials
import dev.dsh.mobile.core.model.FileReferenceItem
import dev.dsh.mobile.core.model.GoalBlockedReason
import dev.dsh.mobile.core.model.GoalInfo
import dev.dsh.mobile.core.model.ImageAttachmentRef
import dev.dsh.mobile.core.model.LspHover
import dev.dsh.mobile.core.model.LspLocation
import dev.dsh.mobile.core.model.LspPosition
import dev.dsh.mobile.core.model.LspQueryResponse
import dev.dsh.mobile.core.model.LspRange
import dev.dsh.mobile.core.model.PluginContentResponse
import dev.dsh.mobile.core.model.PluginContentSections
import dev.dsh.mobile.core.model.PluginSection
import dev.dsh.mobile.core.model.PluginWorkflow
import dev.dsh.mobile.core.model.PluginWorkflowMember
import dev.dsh.mobile.core.model.PluginWorkflowPhase
import dev.dsh.mobile.core.model.SkillInfo
import dev.dsh.mobile.core.model.MessageFeedbackItem
import dev.dsh.mobile.core.model.PendingApproval
import dev.dsh.mobile.core.model.PendingQuestion
import dev.dsh.mobile.core.model.PermissionPresetInfo
import dev.dsh.mobile.core.model.ScheduleEntry
import dev.dsh.mobile.core.model.ScheduleHistoryRecord
import dev.dsh.mobile.core.model.QuestionOption
import dev.dsh.mobile.core.model.QuestionPrompt
import dev.dsh.mobile.core.model.ToolNode
import dev.dsh.mobile.data.WorkspaceBrowserState
import dev.dsh.mobile.data.WorkspaceFileState
import dev.dsh.mobile.core.model.WorkspaceEntry
import dev.dsh.mobile.data.AppState
import dev.dsh.mobile.data.FileDownloadState
import dev.dsh.mobile.data.HostProvider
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
                        source = "host",
                        channel = "iepose-map",
                        rotates = true,
                        state = "locked",
                        reason = "quota-exhausted",
                        p2p = true,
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
        assertEquals("remote", connection["activeEdition"])
        assertEquals(credentials.instanceId, connection["instanceId"])

        val transport = (map["transports"] as List<*>).single() as Map<*, *>
        assertEquals("iepose-map", transport["channel"])
        assertEquals(true, transport["rotates"])
        assertEquals(true, transport["locked"])
        assertEquals("quota-exhausted", transport["reason"])
        assertEquals(true, transport["p2p"])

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

    @Test
    fun `surface and privileged diagnostics cross the bridge as read-only maps`() {
        val state = AppState(
            credentials = credentials,
            commands = listOf(CommandInfo(name = "plan", description = "Plan", input = CommandInput(hint = "goal"))),
            fileReferences = listOf(FileReferenceItem(path = "src/main.dart", kind = "file")),
            permissionPresets = listOf(
                PermissionPresetInfo(value = "workspace-write", name = "Workspace Write", description = "write"),
                PermissionPresetInfo(value = "danger-full-access", name = "Full access"),
            ),
            permissionPresetsAvailable = true,
            permissionPresetDefault = "workspace-write",
            permissionPresetCurrent = "danger-full-access",
            privilegedProviders = listOf(HostProvider(id = "deepseek", name = "DeepSeek")),
            privilegedProvidersLoading = true,
            transferDownload = FileDownloadState(
                fileId = "file_${"a".repeat(24)}",
                name = "archive.zip",
                downloading = true,
                progress = 0.5f,
                receivedBytes = 5,
                totalBytes = 10,
                savedName = "",
            ),
            privilegedSettingsKeys = listOf("revision", "items"),
            privilegedPresetKeys = listOf("name"),
            surfaceStates = mapOf("commands" to "available", "askUser" to "locked"),
            privilegedStates = mapOf("readonly" to mapOf("settings.read" to "available")),
            linesRevision = 7,
            browser = WorkspaceBrowserState(
                workspaceId = "w1",
                title = "DSH",
                path = "",
                targetKey = "tk1.root",
                parentTargetKey = "",
                entries = listOf(WorkspaceEntry(name = "a.txt", targetKey = "tk1.a", displayPath = "a.txt")),
                file = WorkspaceFileState(
                    path = "shot.png",
                    kind = "image",
                    mediaType = "image/png",
                    encoding = "base64",
                    base64 = "iVBORw0KGgo=",
                    size = 68,
                ),
            ),
        )
        val map = BridgeState.app(state, revision = 3)
        val command = (map["commands"] as List<*>).single() as Map<*, *>
        assertEquals("plan", command["name"])
        assertEquals("goal", (command["input"] as Map<*, *>)["hint"])
        val reference = (map["fileReferences"] as List<*>).single() as Map<*, *>
        assertEquals("src/main.dart", reference["path"])
        val presets = map["permissionPresets"] as List<*>
        assertEquals(2, presets.size)
        val firstPreset = presets.first() as Map<*, *>
        assertEquals("workspace-write", firstPreset["value"])
        assertEquals("Workspace Write", firstPreset["name"])
        assertEquals(true, map["permissionPresetsAvailable"])
        assertEquals("workspace-write", map["permissionPresetDefault"])
        assertEquals("danger-full-access", map["permissionPresetCurrent"])
        val providers = map["privilegedProviders"] as List<*>
        val firstProvider = providers.single() as Map<*, *>
        assertEquals("deepseek", firstProvider["id"])
        assertEquals("DeepSeek", firstProvider["name"])
        assertEquals(true, map["privilegedProvidersLoading"])
        val download = map["transferDownload"] as Map<*, *>
        assertEquals("archive.zip", download["name"])
        assertEquals(true, download["downloading"])
        assertEquals(0.5f, download["progress"])
        assertEquals(5L, download["receivedBytes"])
        assertEquals(listOf("revision", "items"), map["privilegedSettingsKeys"])
        assertEquals(listOf("name"), map["privilegedPresetKeys"])
        assertEquals(mapOf("commands" to "available", "askUser" to "locked"), map["surfaceStates"])
        assertEquals(mapOf("readonly" to mapOf("settings.read" to "available")), map["privilegedStates"])
        assertEquals(7, map["linesRevision"])
        val browser = map["browser"] as Map<*, *>
        assertEquals("tk1.root", browser["targetKey"])
        val entry = (browser["entries"] as List<*>).single() as Map<*, *>
        assertEquals("tk1.a", entry["targetKey"])
        val file = browser["file"] as Map<*, *>
        assertEquals("image", file["kind"])
        assertEquals("image/png", file["mediaType"])
        assertEquals("base64", file["encoding"])
        assertEquals("iVBORw0KGgo=", file["base64"])
    }

    @Test
    fun `schedule catalog and history cross the bridge read-only`() {
        val state = AppState(
            credentials = credentials,
            automationTasks = listOf(
                ScheduleEntry(
                    id = "task-1",
                    sessionId = "s1",
                    kind = "cron",
                    title = "Daily report",
                    prompt = "summarize",
                    state = "active",
                    status = "active",
                    expression = "0 9 * * *",
                    timeZone = "Asia/Shanghai",
                    scheduledAt = "2026-12-18T01:00:00Z",
                    executionActive = true,
                ),
            ),
            automationLoading = false,
            automationHistoryTaskId = "task-1",
            automationHistory = listOf(
                ScheduleHistoryRecord(
                    messageId = "m1",
                    scheduledAt = "2026-12-17T01:00:00Z",
                    deliveredAt = "2026-12-17T01:00:02Z",
                    prompt = "check status",
                ),
            ),
            automationHistoryRetentionDays = 7,
            automationHistoryRetentionRecords = 100,
            automationHistoryNextBefore = "m0",
        )
        val map = BridgeState.app(state, revision = 4)
        val task = (map["automationTasks"] as List<*>).single() as Map<*, *>
        assertEquals("task-1", task["id"])
        assertEquals("Daily report", task["title"])
        assertEquals("cron", task["kind"])
        assertEquals("active", task["state"])
        assertEquals("0 9 * * *", task["expression"])
        assertEquals(true, task["executionActive"])
        val history = (map["automationHistory"] as List<*>).single() as Map<*, *>
        assertEquals("m1", history["messageId"])
        assertEquals("check status", history["prompt"])
        assertEquals("task-1", map["automationHistoryTaskId"])
        assertEquals(7, map["automationHistoryRetentionDays"])
        assertEquals(100, map["automationHistoryRetentionRecords"])
        assertEquals("m0", map["automationHistoryNextBefore"])
    }

    @Test
    fun `message feedback crosses the bridge without model history`() {
        val state = AppState(
            credentials = credentials,
            feedbackSessionId = "s1",
            feedbackItems = listOf(
                MessageFeedbackItem(
                    messageId = "m1",
                    rating = "positive",
                    note = "clear answer",
                    version = "v-1",
                    createdAt = 1000,
                    updatedAt = 1100,
                ),
            ),
            feedbackLoading = false,
            feedbackUnavailable = false,
            feedbackActionKey = "put:m1",
            feedbackActionError = null,
            feedbackNotice = "已记录为有帮助",
        )
        val map = BridgeState.app(state, revision = 5)
        assertEquals("s1", map["feedbackSessionId"])
        val item = (map["feedbackItems"] as List<*>).single() as Map<*, *>
        assertEquals("m1", item["messageId"])
        assertEquals("positive", item["rating"])
        assertEquals("clear answer", item["note"])
        assertEquals("v-1", item["version"])
        assertEquals(1000L, item["createdAt"])
        assertEquals(1100L, item["updatedAt"])
        assertEquals("put:m1", map["feedbackActionKey"])
        assertEquals("已记录为有帮助", map["feedbackNotice"])
    }


    @Test
    fun `runtime panels serialize skills, goal and workflow sections`() {
        val session = ConversationState(
            sessionId = "s1",
            title = "Chat",
            pluginContent = PluginContentResponse(
                sessionId = "s1",
                sections = PluginContentSections(
                    goal = GoalInfo(
                        id = "goal-1",
                        revision = 2,
                        objective = "Ship runtime panel",
                        phase = "active",
                        maxGoalRounds = 6,
                        blockedReason = GoalBlockedReason(code = "waiting", message = "等待审批"),
                        roundsStarted = 1,
                    ),
                    skills = PluginSection(count = 1, items = listOf(SkillInfo(name = "release", description = "helper", modelInvocable = true))),
                    workflows = PluginSection(
                        count = 1,
                        items = listOf(
                            PluginWorkflow(
                                id = "workflow-run-1",
                                name = "survey",
                                status = "running",
                                seq = 2,
                                phases = listOf(
                                    PluginWorkflowPhase(
                                        phase = "scan",
                                        members = listOf(
                                            PluginWorkflowMember(seq = 0, label = "worker", status = "running", childId = "c1"),
                                        ),
                                    ),
                                ),
                            ),
                        ),
                    ),
                ),
            ),
        )
        val state = AppState(
            credentials = credentials,
            session = session,
            skills = listOf(SkillInfo(name = "release", description = "Release helper", modelInvocable = true)),
            skillsLoading = false,
            goalActionKey = null,
            goalActionError = null,
            goalNotice = "已更新目标",
            myScope = "admin",
        )
        val map = BridgeState.app(state, revision = 6)
        val skill = (map["skills"] as List<*>).single() as Map<*, *>
        assertEquals("release", skill["name"])
        assertEquals(true, skill["modelInvocable"])
        assertEquals("已更新目标", map["goalNotice"])
        val sessionMap = map["conversation"] as Map<*, *>
        val content = sessionMap["pluginContent"] as Map<*, *>
        val sections = content["sections"] as Map<*, *>
        val goal = sections["goal"] as Map<*, *>
        assertEquals("goal-1", goal["id"])
        assertEquals(2, goal["revision"])
        assertEquals("等待审批", (goal["blockedReason"] as Map<*, *>)["message"])
        assertEquals("release", (((sections["skills"] as Map<*, *>)["items"] as List<*>).single() as Map<*, *>)["name"])
        val workflow = ((sections["workflows"] as Map<*, *>)["items"] as List<*>).single() as Map<*, *>
        assertEquals("workflow-run-1", workflow["id"])
        val phase = (workflow["phases"] as List<*>).single() as Map<*, *>
        assertEquals("scan", phase["phase"])
        assertEquals("worker", ((phase["members"] as List<*>).single() as Map<*, *>)["label"])
    }

    @Test
    fun `lsp runtime panel serializes locations and hover`() {
        val state = AppState(
            credentials = credentials,
            lspLoading = false,
            lspError = null,
            lspResult = LspQueryResponse(
                operation = "goToDefinition",
                kind = "locations",
                resolvedWorkspaceUri = "file:///work",
                locations = listOf(
                    LspLocation(
                        uri = "file:///work/src/a.ts",
                        displayPath = "src/a.ts",
                        range = LspRange(
                            start = LspPosition(line = 0, character = 1),
                            end = LspPosition(line = 0, character = 5),
                        ),
                    ),
                ),
                hover = LspHover(contents = "const value: number"),
            ),
        )
        val map = BridgeState.app(state, revision = 7)
        val result = map["lspResult"] as Map<*, *>
        assertEquals("goToDefinition", result["operation"])
        assertEquals("locations", result["kind"])
        val location = (result["locations"] as List<*>).single() as Map<*, *>
        assertEquals("src/a.ts", location["displayPath"])
        val range = location["range"] as Map<*, *>
        assertEquals(1, ((range["start"] as Map<*, *>)["character"]))
        assertEquals("const value: number", (result["hover"] as Map<*, *>)["contents"])
        assertEquals("file:///work", result["resolvedWorkspaceUri"])
    }

    @Test
    fun `cordis inspect directory and query results serialize json data`() {
        val map = BridgeState.app(
            AppState(
                credentials = credentials,
                cordisProviders = listOf(
                    CordisInspectProvider(
                        platform = "host",
                        id = "Runtime",
                        description = "Running version",
                        methods = listOf(
                            CordisInspectMethod(
                                name = "getVersion",
                                description = "Version",
                                inputSchema = kotlinx.serialization.json.Json.parseToJsonElement(
                                    """{"type":"object","properties":{}}""",
                                ),
                            ),
                        ),
                    ),
                ),
                cordisResult = CordisInspectQueryResponse(
                    platform = "host",
                    provider = "Runtime",
                    method = "getVersion",
                    data = kotlinx.serialization.json.Json.parseToJsonElement(
                        """{"version":"0.5.183","items":[1,true],"none":null}""",
                    ),
                ),
            ),
            revision = 12,
        )
        val providers = map["cordisProviders"] as List<*>
        val provider = providers.single() as Map<*, *>
        assertEquals("host", provider["platform"])
        assertEquals("Runtime", provider["id"])
        val method = (provider["methods"] as List<*>).single() as Map<*, *>
        assertEquals("getVersion", method["name"])
        val schema = method["inputSchema"] as Map<*, *>
        assertEquals("object", schema["type"])
        val result = map["cordisResult"] as Map<*, *>
        assertEquals("Runtime", result["provider"])
        val data = result["data"] as Map<*, *>
        assertEquals("0.5.183", data["version"])
        assertEquals(listOf(1L, true), data["items"])
        assertTrue(data.containsKey("none"))
        assertNull(data["none"])
    }

    @Test
    fun `tool node serializes result image attachments`() {
        val map = BridgeState.app(
            AppState(
                credentials = credentials,
                session = ConversationState(
                    sessionId = "s1",
                    title = "read_image",
                    items = listOf(
                        ToolNode(
                            callId = "c1",
                            name = "read_image",
                            title = "Read image shot.png",
                            status = "ok",
                            meta = dev.dsh.mobile.core.model.ToolMeta(kind = "read"),
                            attachments = listOf(
                                ImageAttachmentRef(
                                    attachmentId = "a-9",
                                    mediaType = "image/png",
                                    bytes = 68,
                                    width = 1,
                                    height = 1,
                                    name = "shot.png",
                                ),
                            ),
                            seq = 12,
                            time = 100,
                        ),
                    ),
                    connected = true,
                ),
            ),
            revision = 2,
        )
        val wire = map["conversation"] as Map<*, *>
        val item = (wire["items"] as List<*>).single() as Map<*, *>
        val attachment = (item["attachments"] as List<*>).single() as Map<*, *>
        assertEquals("image", attachment["type"])
        assertEquals("a-9", attachment["attachmentId"])
        assertEquals("shot.png", attachment["name"])
        assertEquals(1, attachment["width"])
    }
}
