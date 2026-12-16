package dev.dsh.mobile.bridge

import dev.dsh.mobile.AppContainer
import dev.dsh.mobile.core.model.QuestionAnswerItem
import dev.dsh.mobile.data.LanDiscovery
import dev.dsh.mobile.data.friendly
import io.flutter.plugin.common.BinaryMessenger
import io.flutter.plugin.common.EventChannel
import io.flutter.plugin.common.MethodCall
import io.flutter.plugin.common.MethodChannel
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch

/**
 * The Flutter boundary.
 *
 * Commands are fire-and-observe: the repository owns all async work and the
 * event channel reports the resulting state. This keeps one source of truth and
 * means an Activity restart can recover with `snapshot()` alone.
 */
class DshBridge(
    private val container: AppContainer,
    messenger: BinaryMessenger,
    /** Launches the native QR scanner; null when the host cannot show one. */
    private val requestScan: (((String?) -> Unit) -> Unit)? = null,
    /** Launches a document picker for `accept` (`image` or `any`). */
    private val requestPick: (((String, (PickedAttachment?) -> Unit) -> Unit))? = null,
) : MethodChannel.MethodCallHandler, EventChannel.StreamHandler {
    private val repository = container.repository
    private val methods = MethodChannel(messenger, METHOD_CHANNEL).also {
        it.setMethodCallHandler(this)
    }
    private val events = EventChannel(messenger, EVENT_CHANNEL).also {
        it.setStreamHandler(this)
    }
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private var sink: EventChannel.EventSink? = null
    private var job: Job? = null
    private var revision = 0L

    /** True once Dart has installed its method handler. */
    private var dartReady = false

    /** Attachment bytes already pushed as one-off `attachmentImage` calls. */
    private val sentImages = mutableSetOf<String>()

    /** Terminal transcript already pushed as `terminalOutput` deltas. */
    private var terminalKey: String? = null
    private var terminalChars = 0

    /** A deep link that arrived before Dart was listening, replayed on `ready`. */
    private var pendingDeepLink: Map<String, Any?>? = null

    /** DNS-SD browser while the Flutter pair screen is looking for nearby hosts. */
    private var lanDiscovery: LanDiscovery? = null

    /**
     * Delivers a pairing/session link to Flutter. Before Dart calls `ready` the
     * link is buffered: the engine attaches before `main()` runs, so an intent
     * on cold start would otherwise be lost.
     */
    fun deliverDeepLink(payload: Map<String, Any?>) {
        if (!dartReady) {
            pendingDeepLink = payload
            return
        }
        runCatching { methods.invokeMethod("deepLink", payload) }
    }

    fun dispose() {
        job?.cancel()
        job = null
        sink = null
        dartReady = false
        pendingDeepLink = null
        sentImages.clear()
        terminalKey = null
        terminalChars = 0
        lanDiscovery?.stop()
        lanDiscovery = null
        methods.setMethodCallHandler(null)
        events.setStreamHandler(null)
        scope.cancel()
    }

    override fun onListen(arguments: Any?, events: EventChannel.EventSink?) {
        sink = events
        job?.cancel()
        job = scope.launch {
            repository.state.collect { state ->
                container.syncStreamService(state.session)
                revision += 1
                val payload = linkedMapOf<String, Any?>(
                    "type" to "state",
                    "revision" to revision,
                    "state" to BridgeState.app(state, revision),
                )
                runCatching { sink?.success(payload) }
                // Images are large and load on demand, so they never ride the
                // full-state payload; each one is pushed once as its own call.
                state.attachmentImages.forEach { (id, data) ->
                    if (sentImages.add(id)) {
                        runCatching {
                            methods.invokeMethod(
                                "attachmentImage",
                                linkedMapOf("attachmentId" to id, "data" to data),
                            )
                        }
                    }
                }
                // The terminal transcript can grow to hundreds of kilobytes;
                // push increments instead of putting it in every state event.
                val terminal = state.session?.terminal
                if (terminal == null || !terminal.open || terminal.terminalId.isEmpty()) {
                    terminalKey = null
                    terminalChars = 0
                } else if (terminal.terminalId != terminalKey || terminal.output.length < terminalChars) {
                    terminalKey = terminal.terminalId
                    terminalChars = terminal.output.length
                    runCatching {
                        methods.invokeMethod(
                            "terminalOutput",
                            linkedMapOf(
                                "terminalId" to terminal.terminalId,
                                "text" to terminal.output,
                                "reset" to true,
                            ),
                        )
                    }
                } else if (terminal.output.length > terminalChars) {
                    val delta = terminal.output.substring(terminalChars)
                    terminalChars = terminal.output.length
                    runCatching {
                        methods.invokeMethod(
                            "terminalOutput",
                            linkedMapOf(
                                "terminalId" to terminal.terminalId,
                                "text" to delta,
                                "reset" to false,
                            ),
                        )
                    }
                }
            }
        }
    }

    override fun onCancel(arguments: Any?) {
        job?.cancel()
        job = null
        sink = null
    }

    override fun onMethodCall(call: MethodCall, result: MethodChannel.Result) {
        try {
            when (call.method) {
                "ready" -> {
                    dartReady = true
                    val replay = pendingDeepLink
                    pendingDeepLink = null
                    result.success(
                        linkedMapOf(
                            "ok" to true,
                            "deepLink" to replay,
                            "glassStrength" to container.glassStrength(),
                            "versionName" to container.versionName,
                            "versionCode" to container.versionCode,
                        ),
                    )
                }

                "snapshot" -> {
                    container.syncStreamService(repository.state.value.session)
                    result.success(
                        linkedMapOf(
                            "ok" to true,
                            "revision" to revision,
                            "state" to BridgeState.app(repository.state.value, revision),
                        ),
                    )
                }

                "pair" -> {
                    val uri = call.argument<String>("uri").orEmpty()
                    val baseUrl = call.argument<String>("baseUrl").orEmpty()
                    if (uri.isBlank()) return result.error("pair", "配对串为空", null)
                    repository.pair(uri, baseUrl)
                    result.success(ok())
                }

                "setGlassStrength" -> {
                    val value = call.argument<String>("value").orEmpty()
                    if (value !in setOf("full", "overlays", "off")) {
                        return result.error("setGlassStrength", "未知的玻璃强度", null)
                    }
                    container.setGlassStrength(value)
                    result.success(ok())
                }

                "unpair" -> {
                    repository.unpair()
                    result.success(ok())
                }

                "beginAddHost" -> {
                    repository.beginAddHost()
                    result.success(ok())
                }

                "cancelAddHost" -> {
                    repository.cancelAddHost()
                    result.success(ok())
                }

                "switchHost" -> {
                    val deviceId = call.argument<String>("deviceId").orEmpty()
                    if (deviceId.isBlank()) return result.error("switchHost", "deviceId 为空", null)
                    repository.switchHost(deviceId)
                    result.success(ok())
                }

                "forgetHost" -> {
                    val deviceId = call.argument<String>("deviceId").orEmpty()
                    if (deviceId.isBlank()) return result.error("forgetHost", "deviceId 为空", null)
                    repository.forgetHost(deviceId)
                    result.success(ok())
                }

                "renameHost" -> {
                    val deviceId = call.argument<String>("deviceId").orEmpty()
                    val alias = call.argument<String>("alias").orEmpty()
                    if (deviceId.isBlank()) return result.error("renameHost", "deviceId 为空", null)
                    repository.renameHost(deviceId, alias)
                    result.success(ok())
                }

                "refreshSessions" -> {
                    repository.refreshSessions()
                    result.success(ok())
                }

                "createSession" -> {
                    repository.createSession(
                        call.argument<String>("workspaceId"),
                        call.argument<String>("agentPreset"),
                    )
                    result.success(ok())
                }

                "loadAgentPresets" -> {
                    repository.loadAgentPresets(call.argument<Boolean>("refresh") == true)
                    result.success(ok())
                }

                "selectSessionMode" -> {
                    val agentPreset = call.argument<String>("agentPreset").orEmpty()
                    if (agentPreset.isBlank()) {
                        return result.error("selectSessionMode", "agentPreset 为空", null)
                    }
                    repository.selectSessionMode(agentPreset)
                    result.success(ok())
                }

                "clearModeError" -> {
                    repository.clearModeError()
                    result.success(ok())
                }

                "refreshWorkspaces" -> {
                    repository.refreshWorkspaces()
                    result.success(ok())
                }

                "openWorkspace" -> {
                    val id = call.argument<String>("workspaceId").orEmpty()
                    val workspace = repository.state.value.workspaces.firstOrNull { it.workspaceId == id }
                    if (workspace == null) {
                        repository.refreshWorkspaces()
                        return result.error("openWorkspace", "工作区不在当前列表里，已重新加载", null)
                    }
                    repository.openWorkspace(workspace)
                    result.success(ok())
                }

                "browseWorkspace" -> {
                    repository.browseWorkspace(call.argument<String>("path").orEmpty())
                    result.success(ok())
                }

                "closeWorkspaceBrowser" -> {
                    repository.closeWorkspaceBrowser()
                    result.success(ok())
                }

                "openWorkspaceFile" -> {
                    val path = call.argument<String>("path").orEmpty()
                    if (path.isBlank()) return result.error("openWorkspaceFile", "path 为空", null)
                    repository.openWorkspaceFile(path)
                    result.success(ok())
                }

                "closeWorkspaceFile" -> {
                    repository.closeWorkspaceFile()
                    result.success(ok())
                }

                "attachWorkspaceFile" -> {
                    val workspaceId = call.argument<String>("workspaceId").orEmpty()
                    val path = call.argument<String>("path").orEmpty()
                    if (workspaceId.isBlank() || path.isBlank()) {
                        return result.error("attachWorkspaceFile", "workspaceId/path 为空", null)
                    }
                    repository.attachWorkspaceFile(workspaceId, path)
                    result.success(ok())
                }

                "loadGit" -> {
                    val id = call.argument<String>("workspaceId").orEmpty()
                    if (id.isBlank()) return result.error("loadGit", "workspaceId 为空", null)
                    repository.loadGit(id)
                    result.success(ok())
                }

                "loadGitDiff" -> {
                    val id = call.argument<String>("workspaceId").orEmpty()
                    val path = call.argument<String>("path").orEmpty()
                    if (id.isBlank() || path.isBlank()) {
                        return result.error("loadGitDiff", "workspaceId/path 为空", null)
                    }
                    repository.loadGitDiff(id, path, call.argument<Boolean>("staged") ?: false)
                    result.success(ok())
                }

                "clearGit" -> {
                    repository.clearGit()
                    result.success(ok())
                }

                "pickAttachment" -> {
                    val launch = requestPick
                        ?: return result.error("pickAttachment", "当前界面不支持选择文件", null)
                    val accept = call.argument<String>("accept") ?: "any"
                    launch(accept) { picked ->
                        if (picked == null) {
                            result.success(linkedMapOf("ok" to false, "cancelled" to true))
                        } else {
                            repository.addAttachment(picked.name, picked.mime, picked.bytes)
                            result.success(linkedMapOf("ok" to true, "name" to picked.name))
                        }
                    }
                }

                "loadStats" -> {
                    repository.loadStats()
                    result.success(ok())
                }

                "openTerminal" -> {
                    repository.openTerminal()
                    result.success(ok())
                }

                "closeTerminal" -> {
                    repository.closeTerminal()
                    result.success(ok())
                }

                "terminalInput" -> {
                    val text = call.argument<String>("text").orEmpty()
                    if (text.isEmpty()) return result.error("terminalInput", "输入为空", null)
                    repository.sendTerminal(text, call.argument<Boolean>("submit") ?: true)
                    result.success(ok())
                }

                "clearTerminalError" -> {
                    repository.clearTerminalError()
                    result.success(ok())
                }

                "removeDraftImage" -> {
                    repository.removeDraftImage(call.argument<Int>("index") ?: -1)
                    result.success(ok())
                }

                "removeDraftFile" -> {
                    repository.removeDraftFile(call.argument<Int>("index") ?: -1)
                    result.success(ok())
                }

                "clearUploadError" -> {
                    repository.clearUploadError()
                    result.success(ok())
                }

                "loadAttachment" -> {
                    val id = call.argument<String>("attachmentId").orEmpty()
                    if (id.isBlank()) return result.error("loadAttachment", "attachmentId 为空", null)
                    repository.loadAttachment(
                        dev.dsh.mobile.core.model.ImageAttachmentRef(
                            attachmentId = id,
                            mediaType = call.argument<String>("mediaType") ?: "image/png",
                            bytes = (call.argument<Number>("bytes") ?: 0).toLong(),
                            width = (call.argument<Number>("width") ?: 0).toInt(),
                            height = (call.argument<Number>("height") ?: 0).toInt(),
                            name = call.argument<String>("name"),
                        ),
                    )
                    result.success(ok())
                }

                "openSession" -> {
                    val id = call.argument<String>("sessionId").orEmpty()
                    if (id.isBlank()) return result.error("openSession", "sessionId 为空", null)
                    repository.openSessionById(id)
                    result.success(ok())
                }

                "closeSession" -> {
                    repository.closeSession()
                    result.success(ok())
                }

                "loadOlder" -> {
                    repository.loadOlder()
                    result.success(ok())
                }

                "searchSessions" -> {
                    repository.searchSessions(call.argument<String>("query").orEmpty())
                    result.success(ok())
                }

                "clearSearch" -> {
                    repository.clearSearch()
                    result.success(ok())
                }

                "renameSession" -> {
                    val sessionId = call.argument<String>("sessionId").orEmpty()
                    val title = call.argument<String>("title").orEmpty()
                    if (sessionId.isBlank() || title.isBlank()) {
                        return result.error("renameSession", "sessionId/title 为空", null)
                    }
                    repository.renameSession(sessionId, title)
                    result.success(ok())
                }

                "clearRenameError" -> {
                    repository.clearRenameError()
                    result.success(ok())
                }

                "pinSession" -> {
                    val sessionId = call.argument<String>("sessionId").orEmpty()
                    val pinned = call.argument<Boolean>("pinned") ?: false
                    if (sessionId.isBlank()) return result.error("pinSession", "sessionId 为空", null)
                    repository.setSessionPinned(sessionId, pinned)
                    result.success(ok())
                }

                "archiveSession" -> {
                    val sessionId = call.argument<String>("sessionId").orEmpty()
                    val archived = call.argument<Boolean>("archived") ?: false
                    if (sessionId.isBlank()) return result.error("archiveSession", "sessionId 为空", null)
                    repository.setSessionArchived(sessionId, archived)
                    result.success(ok())
                }

                "loadModels" -> {
                    repository.loadModels(call.argument<Boolean>("refresh") == true)
                    result.success(ok())
                }

                "loadPlugins" -> {
                    repository.loadPlugins(call.argument<Boolean>("refresh") == true)
                    result.success(ok())
                }

                "setPluginEnabled" -> {
                    val id = call.argument<String>("id").orEmpty()
                    val enabled = call.argument<Boolean>("enabled")
                    if (id.isBlank() || enabled == null) {
                        return result.error("setPluginEnabled", "插件 id 或状态为空", null)
                    }
                    repository.setPluginEnabled(id, enabled)
                    result.success(ok())
                }

                "setPluginBundleEnabled" -> {
                    val id = call.argument<String>("id").orEmpty()
                    val enabled = call.argument<Boolean>("enabled")
                    if (id.isBlank() || enabled == null) {
                        return result.error("setPluginBundleEnabled", "插件包 id 或状态为空", null)
                    }
                    repository.setPluginBundleEnabled(id, enabled)
                    result.success(ok())
                }

                "refreshConnection" -> {
                    repository.refreshConnection()
                    result.success(ok())
                }

                "loadPluginContent" -> {
                    repository.loadPluginContent(call.argument<Boolean>("force") == true)
                    result.success(ok())
                }

                "loadJobOutput" -> {
                    val jobId = call.argument<String>("jobId").orEmpty()
                    if (jobId.isBlank()) return result.error("loadJobOutput", "jobId 为空", null)
                    repository.loadJobOutput(jobId)
                    result.success(ok())
                }

                "stopJob" -> {
                    val jobId = call.argument<String>("jobId").orEmpty()
                    if (jobId.isBlank()) return result.error("stopJob", "jobId 为空", null)
                    repository.stopJob(jobId)
                    result.success(ok())
                }

                "loadDeliverable" -> {
                    val path = call.argument<String>("path").orEmpty()
                    if (path.isBlank()) return result.error("loadDeliverable", "path 为空", null)
                    repository.loadDeliverable(path)
                    result.success(ok())
                }

                "clearDeliverable" -> {
                    repository.clearDeliverable()
                    result.success(ok())
                }

                "openWebPanel" -> {
                    val url = repository.state.value.webUiUrl
                    if (url.isBlank() || !container.openWebPanel(url)) {
                        return result.error("openWebPanel", "宿主未配置可访问的 Web UI", null)
                    }
                    result.success(ok())
                }

                "openDeliverable" -> {
                    val path = call.argument<String>("path").orEmpty()
                    if (path.isBlank()) return result.error("openDeliverable", "path 为空", null)
                    scope.launch {
                        try {
                            val file = repository.readDeliverableForExport(path)
                            val base64 = file.base64
                            val text = file.text
                            val bytes = when {
                                base64 != null ->
                                    android.util.Base64.decode(base64, android.util.Base64.DEFAULT)
                                text != null -> text.toByteArray()
                                else -> null
                            }
                            if (bytes == null) {
                                result.error(
                                    "openDeliverable",
                                    "该文件无法直接打开（可能过大）",
                                    null,
                                )
                                return@launch
                            }
                            val opened = container.openDeliverable(
                                name = file.name.ifBlank { "file" },
                                mediaType = file.mediaType,
                                bytes = bytes,
                            )
                            if (opened) {
                                result.success(ok())
                            } else {
                                result.error("openDeliverable", "没有可打开该文件的应用", null)
                            }
                        } catch (error: Exception) {
                            result.error("openDeliverable", error.friendly(), null)
                        }
                    }
                }

                "openSubagent" -> {
                    val sessionId = call.argument<String>("sessionId").orEmpty()
                    if (sessionId.isBlank()) return result.error("openSubagent", "sessionId 为空", null)
                    repository.openSubagent(
                        sessionId = sessionId,
                        title = call.argument<String>("title").orEmpty(),
                        mode = call.argument<String>("mode") ?: "one-shot",
                    )
                    result.success(ok())
                }

                "backFromConversation" -> {
                    repository.backFromConversation()
                    result.success(ok())
                }

                "selectModel" -> {
                    val provider = call.argument<String>("provider").orEmpty()
                    val model = call.argument<String>("model").orEmpty()
                    if (provider.isBlank() || model.isBlank()) {
                        return result.error("selectModel", "provider/model 为空", null)
                    }
                    repository.selectModel(
                        dev.dsh.mobile.core.model.ModelSelection(
                            provider = provider,
                            model = model,
                            reasoningEffort = call.argument<String>("reasoningEffort"),
                        ),
                    )
                    result.success(ok())
                }

                "send" -> {
                    val mode = call.argument<String>("mode") ?: "auto"
                    if (mode !in setOf("auto", "queue", "steer")) {
                        return result.error("send", "mode 必须是 auto/queue/steer", null)
                    }
                    repository.send(call.argument<String>("text").orEmpty(), mode)
                    result.success(ok())
                }

                "cancel" -> {
                    repository.cancel()
                    result.success(ok())
                }

                "answerApproval" -> {
                    val rpcId = call.argument<String>("rpcId").orEmpty()
                    val outcome = call.argument<String>("outcome").orEmpty()
                    if (rpcId.isBlank() || outcome.isBlank()) {
                        return result.error("answerApproval", "rpcId/outcome 为空", null)
                    }
                    repository.answerApproval(rpcId, outcome)
                    result.success(ok())
                }

                "answerQuestion" -> {
                    val rpcId = call.argument<String>("rpcId").orEmpty()
                    if (rpcId.isBlank()) return result.error("answerQuestion", "rpcId 为空", null)
                    repository.answerQuestion(rpcId, answers(call.argument<List<*>>("answers")))
                    result.success(ok())
                }

                "loadDevices" -> {
                    repository.loadDevices()
                    result.success(ok())
                }

                "renameDevice" -> {
                    val id = call.argument<String>("deviceId").orEmpty()
                    val name = call.argument<String>("name").orEmpty()
                    if (id.isBlank() || name.isBlank()) {
                        return result.error("renameDevice", "deviceId/name 为空", null)
                    }
                    repository.renameDevice(id, name)
                    result.success(ok())
                }

                "revokeDevice" -> {
                    val id = call.argument<String>("deviceId").orEmpty()
                    if (id.isBlank()) return result.error("revokeDevice", "deviceId 为空", null)
                    repository.revoke(id)
                    result.success(ok())
                }

                "setScope" -> {
                    val id = call.argument<String>("deviceId").orEmpty()
                    val scope = call.argument<String>("scope").orEmpty()
                    if (id.isBlank() || scope.isBlank()) {
                        return result.error("setScope", "deviceId/scope 为空", null)
                    }
                    repository.setScope(id, scope)
                    result.success(ok())
                }

                "legalDoc" -> {
                    val name = call.argument<String>("name").orEmpty()
                    val text = container.readLegalDoc(name)
                        ?: return result.error("legalDoc", "未找到声明文件", null)
                    result.success(text)
                }

                "openUrl" -> {
                    val url = call.argument<String>("url").orEmpty()
                    if (!url.startsWith("http://") && !url.startsWith("https://")) {
                        return result.error("openUrl", "只允许 http(s) 链接", null)
                    }
                    if (!container.openUrl(url)) {
                        return result.error("openUrl", "没有可打开该链接的应用", null)
                    }
                    result.success(ok())
                }

                "startLanDiscovery" -> {
                    val discovery = lanDiscovery ?: container.createLanDiscovery().also {
                        lanDiscovery = it
                    }
                    discovery.start(
                        onUpdate = { hosts ->
                            val rows = hosts.map { host ->
                                linkedMapOf<String, Any?>(
                                    "serviceName" to host.serviceName,
                                    "name" to host.name,
                                    "host" to host.host,
                                    "port" to host.port,
                                    "instanceId" to host.instanceId,
                                    "path" to host.path,
                                    "baseUrl" to host.baseUrl,
                                )
                            }
                            runCatching {
                                methods.invokeMethod("lanHosts", linkedMapOf("hosts" to rows))
                            }
                        },
                        onError = { message ->
                            runCatching { methods.invokeMethod("lanError", message) }
                        },
                    )
                    result.success(ok())
                }

                "stopLanDiscovery" -> {
                    lanDiscovery?.stop()
                    result.success(ok())
                }

                "scanPairQr" -> {
                    val launch = requestScan
                        ?: return result.error("scanPairQr", "当前界面不支持扫码", null)
                    launch { uri ->
                        if (uri.isNullOrBlank()) {
                            result.error("scanPairQr", "已取消扫码", null)
                        } else {
                            result.success(linkedMapOf("ok" to true, "uri" to uri))
                        }
                    }
                }

                "probeTransports" -> {
                    repository.probeTransports()
                    result.success(ok())
                }

                "probeP2p" -> {
                    repository.probeP2p()
                    result.success(ok())
                }

                "testP2pTunnel" -> {
                    repository.testP2pTunnel()
                    result.success(ok())
                }

                "setSmartConnection" -> {
                    repository.setSmartConnection(call.argument<Boolean>("enabled") ?: true)
                    result.success(ok())
                }

                "rehandshake" -> {
                    repository.rehandshake()
                    result.success(ok())
                }

                "setP2pTunnel" -> {
                    repository.setP2pTunnel(call.argument<Boolean>("enabled") ?: false)
                    result.success(ok())
                }

                "setTailnetEnabled" -> {
                    repository.setTailnetEnabled(call.argument<Boolean>("enabled") ?: false)
                    result.success(ok())
                }

                "openTailnetLogin" -> {
                    repository.openTailnetLogin()
                    result.success(ok())
                }

                "selectTransport" -> {
                    val url = call.argument<String>("url").orEmpty()
                    if (url.isBlank()) return result.error("selectTransport", "url 为空", null)
                    repository.selectTransport(url)
                    result.success(ok())
                }

                "addTransport" -> {
                    val url = call.argument<String>("url").orEmpty()
                    if (url.isBlank()) return result.error("addTransport", "url 为空", null)
                    repository.addTransport(url)
                    result.success(ok())
                }

                "addLine" -> {
                    val url = call.argument<String>("url").orEmpty()
                    if (url.isBlank()) return result.error("addLine", "url 为空", null)
                    repository.addTransport(
                        url = url,
                        name = call.argument<String>("name").orEmpty(),
                        transport = call.argument<String>("transport") ?: "http",
                    )
                    result.success(ok())
                }

                "removeTransport" -> {
                    val url = call.argument<String>("url").orEmpty()
                    if (url.isBlank()) return result.error("removeTransport", "url 为空", null)
                    repository.removeTransport(url)
                    result.success(ok())
                }

                "moveTransport" -> {
                    val url = call.argument<String>("url").orEmpty()
                    val offset = call.argument<Int>("offset") ?: 0
                    if (url.isBlank() || offset == 0) {
                        return result.error("moveTransport", "url 为空或 offset 为 0", null)
                    }
                    repository.moveTransport(url, offset)
                    result.success(ok())
                }

                "setAutoTransport" -> {
                    repository.setAutoTransport(call.argument<Boolean>("enabled") ?: true)
                    result.success(ok())
                }

                "appResumed" -> {
                    repository.onAppResumed()
                    result.success(ok())
                }

                "lanStart", "lanStop" -> result.error(
                    "not-implemented",
                    "${call.method} 尚未接入 Flutter 桥（M2c 范围外）",
                    null,
                )

                else -> result.notImplemented()
            }
        } catch (error: Exception) {
            result.error("bridge", error.message ?: "桥接命令失败", null)
        }
    }

    private fun answers(raw: List<*>?): List<QuestionAnswerItem> = raw.orEmpty().mapNotNull { entry ->
        val item = entry as? Map<*, *> ?: return@mapNotNull null
        val id = item["id"] as? String ?: return@mapNotNull null
        val selected = (item["selected"] as? List<*>)?.mapNotNull { it as? String }.orEmpty()
        QuestionAnswerItem(id = id, selected = selected, custom = item["custom"] as? String)
    }

    private fun ok(): Map<String, Any?> = linkedMapOf("ok" to true)

    companion object {
        const val METHOD_CHANNEL = "dev.dsh.mobile/bridge"
        const val EVENT_CHANNEL = "dev.dsh.mobile/state"
    }
}
