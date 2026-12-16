package dev.dsh.mobile.core.net

import dev.dsh.mobile.core.model.AgentPresetsResponse
import dev.dsh.mobile.core.model.ApiErrorEnvelope
import dev.dsh.mobile.core.model.AttachmentRequest
import dev.dsh.mobile.core.model.AttachmentResponse
import dev.dsh.mobile.core.model.Capabilities
import dev.dsh.mobile.core.model.ConnectionInfoResponse
import dev.dsh.mobile.core.model.Credentials
import dev.dsh.mobile.core.model.DevicesResponse
import dev.dsh.mobile.core.model.DeviceResponse
import dev.dsh.mobile.core.model.FileUploadRequest
import dev.dsh.mobile.core.model.FileUploadResponse
import dev.dsh.mobile.core.model.GitDiff
import dev.dsh.mobile.core.model.GitLog
import dev.dsh.mobile.core.model.GitSummary
import dev.dsh.mobile.core.model.Health
import dev.dsh.mobile.core.model.ImageAttachmentRef
import dev.dsh.mobile.core.model.MessagesPage
import dev.dsh.mobile.core.model.ModelsResponse
import dev.dsh.mobile.core.model.OkResponse
import dev.dsh.mobile.core.model.PairClaimPayload
import dev.dsh.mobile.core.model.PairPayload
import dev.dsh.mobile.core.model.PluginContentResponse
import dev.dsh.mobile.core.model.PluginDeliverableFile
import dev.dsh.mobile.core.model.PluginJobOutputResponse
import dev.dsh.mobile.core.model.PluginJobStopResponse
import dev.dsh.mobile.core.model.PluginToggleRequest
import dev.dsh.mobile.core.model.PluginToggleResponse
import dev.dsh.mobile.core.model.PluginsResponse
import dev.dsh.mobile.core.model.PromptRequest
import dev.dsh.mobile.core.model.PromptResponse
import dev.dsh.mobile.core.model.RenameSessionRequest
import dev.dsh.mobile.core.model.RenameSessionResponse
import dev.dsh.mobile.core.model.SelectModelRequest
import dev.dsh.mobile.core.model.SelectModelResponse
import dev.dsh.mobile.core.model.SessionArchiveRequest
import dev.dsh.mobile.core.model.SessionLifecycleResponse
import dev.dsh.mobile.core.model.SessionModeRequest
import dev.dsh.mobile.core.model.SessionModeResponse
import dev.dsh.mobile.core.model.SessionPinRequest
import dev.dsh.mobile.core.model.SessionSearchResponse
import dev.dsh.mobile.core.model.SessionStatsResponse
import dev.dsh.mobile.core.model.SseEvent
import dev.dsh.mobile.core.model.WorkspaceAttachmentRequest
import dev.dsh.mobile.core.model.SessionsResponse
import dev.dsh.mobile.core.model.TerminalCreateResponse
import dev.dsh.mobile.core.model.TerminalInputRequest
import dev.dsh.mobile.core.model.TerminalList
import dev.dsh.mobile.core.model.TerminalOutput
import dev.dsh.mobile.core.model.UpdateDeviceRequest
import dev.dsh.mobile.core.model.CancelResponse
import dev.dsh.mobile.core.model.CreateSessionRequest
import dev.dsh.mobile.core.model.CreateSessionResponse
import dev.dsh.mobile.core.model.WorkspaceFilePage
import dev.dsh.mobile.core.model.WorkspaceListing
import dev.dsh.mobile.core.model.WorkspacesResponse
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.channels.awaitClose
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.callbackFlow
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.KSerializer
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import okhttp3.Call
import okhttp3.Callback
import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import java.io.IOException
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean

/** Contract failure surfaced as a typed exception. */
class ApiException(
    val status: Int,
    val code: String,
    override val message: String,
    val retryable: Boolean = false,
) : IOException(message)

/** Thin sealed client over the v2 contract. */
class DshApi(
    baseClient: OkHttpClient = defaultClient(),
    /**
     * Optional logical origin for every request URL. The P2P tunnel is a plain
     * HTTP proxy in front of the host, so a caller whose active line is HTTPS
     * must hand it an `http://` origin; otherwise OkHttp sends CONNECT and the
     * tunnel (which only carries HTTP requests) rejects it.
     */
    private val originOverride: String? = null,
) {
    private val json = Json {
        ignoreUnknownKeys = true
        explicitNulls = false
        encodeDefaults = true
    }

    /** Long-lived stream carrier: no read timeout, cancellation closes the socket. */
    private val streamClient = baseClient.newBuilder()
        .readTimeout(0, TimeUnit.MILLISECONDS)
        .callTimeout(0, TimeUnit.MILLISECONDS)
        .build()

    private val client = baseClient

    suspend fun health(baseUrl: String): Health =
        getJson(baseUrl, "/api/mobile/v2/health", Health.serializer())

    suspend fun capabilities(baseUrl: String): Capabilities =
        getJson(baseUrl, "/api/mobile/v2/capabilities", Capabilities.serializer())

    /** Re-authenticate and fetch fresh server time without side effects. */
    suspend fun rehandshake(
        credentials: Credentials,
        baseUrl: String = credentials.baseUrl,
    ): ConnectionInfoResponse {
        val body = authed(credentials, "POST", "/api/mobile/v2/connection/rehandshake", baseUrl = baseUrl)
        return json.decodeFromString(ConnectionInfoResponse.serializer(), body)
    }

    /**
     * Lightweight authenticated probe. It proves the current credential, signature
     * clock and E2EE envelope all work, not just that the port is open.
     */
    suspend fun connection(
        credentials: Credentials,
        baseUrl: String = credentials.baseUrl,
    ): ConnectionInfoResponse {
        val body = authed(credentials, "GET", "/api/mobile/v2/connection", baseUrl = baseUrl)
        return json.decodeFromString(ConnectionInfoResponse.serializer(), body)
    }

    // ── pairing ──────────────────────────────────────────────────────────

    /**
     * Redeem one pairing URI payload.
     * @param baseUrl host root, e.g. `http://192.168.1.20:3090`.
     * @param payload decoded `dshpair://` payload.
     * @param deviceKey freshly generated 32-byte key (base64url).
     * @param keyId 16 hex characters.
     * @param name device display name.
     */
    suspend fun claimPairing(
        baseUrl: String,
        payload: PairPayload,
        deviceKey: ByteArray,
        keyId: String,
        name: String,
        platform: String,
        model: String?,
    ): PairClaimPayload = withContext(Dispatchers.IO) {
        val pairKey = E2ee.derivePairKey(E2ee.unb64url(payload.ticket), payload.instanceId)
        val plain = buildJsonObject {
            put("deviceKey", E2ee.b64url(deviceKey))
            put("keyId", keyId)
            put("device", buildJsonObject {
                put("name", name)
                put("platform", platform)
                if (model != null) put("model", model)
            })
        }.toString()
        val sealed = E2ee.seal(pairKey, plain.toByteArray(Charsets.UTF_8), E2ee.pairAad(payload.instanceId))

        val wire = buildJsonObject {
            put("instanceId", payload.instanceId)
            put("sealed", E2ee.b64(sealed))
        }.toString().toRequestBody(JSON_MEDIA)
        val response = execute(
            Request.Builder()
                .url(url(baseUrl, "/api/mobile/v2/pair/claim"))
                .post(wire)
                .build(),
        )
        val body = response.body?.string().orEmpty()
        val envelope = runCatching { json.parseToJsonElement(body).jsonObject }.getOrNull()
        val sealedResponse = envelope?.get("sealed")?.jsonPrimitive?.content
            ?: throw ApiException(response.code, "pairing-failed", errorMessage(body), retryable = false)
        val opened = E2ee.open(pairKey, E2ee.unb64(sealedResponse), E2ee.pairAad(payload.instanceId))
        json.decodeFromString(PairClaimPayload.serializer(), opened.toString(Charsets.UTF_8))
    }

    // ── sessions ─────────────────────────────────────────────────────────

    suspend fun sessions(
        credentials: Credentials,
        archived: Boolean = false,
        baseUrl: String = credentials.baseUrl,
    ): SessionsResponse {
        val target = if (archived) "/api/mobile/v2/sessions?archived=true" else "/api/mobile/v2/sessions"
        val body = authed(credentials, "GET", target, baseUrl = baseUrl)
        return json.decodeFromString(SessionsResponse.serializer(), body)
    }

    suspend fun setSessionPinned(
        credentials: Credentials,
        sessionId: String,
        pinned: Boolean,
    ): SessionLifecycleResponse {
        val payload = json.encodeToString(SessionPinRequest.serializer(), SessionPinRequest(pinned))
        val body = authed(credentials, "POST", "/api/mobile/v2/sessions/$sessionId/pin", payload)
        return json.decodeFromString(SessionLifecycleResponse.serializer(), body)
    }

    suspend fun setSessionArchived(
        credentials: Credentials,
        sessionId: String,
        archived: Boolean,
    ): SessionLifecycleResponse {
        val payload = json.encodeToString(SessionArchiveRequest.serializer(), SessionArchiveRequest(archived))
        val body = authed(credentials, "POST", "/api/mobile/v2/sessions/$sessionId/archive", payload)
        return json.decodeFromString(SessionLifecycleResponse.serializer(), body)
    }

    suspend fun createSession(
        credentials: Credentials,
        cwd: String? = null,
        workspaceId: String? = null,
        agentPreset: String? = null,
        idempotencyKey: String? = null,
    ): CreateSessionResponse {
        val payload = json.encodeToString(
            CreateSessionRequest.serializer(),
            CreateSessionRequest(cwd = cwd, workspaceId = workspaceId, agentPreset = agentPreset),
        )
        val body = authed(
            credentials,
            "POST",
            "/api/mobile/v2/sessions",
            payload,
            extraHeaders = idempotencyHeaders(idempotencyKey),
        )
        return json.decodeFromString(CreateSessionResponse.serializer(), body)
    }

    suspend fun agentPresets(credentials: Credentials): AgentPresetsResponse {
        val body = authed(credentials, "GET", "/api/mobile/v2/agent-presets")
        return json.decodeFromString(AgentPresetsResponse.serializer(), body)
    }

    suspend fun selectSessionMode(
        credentials: Credentials,
        sessionId: String,
        agentPreset: String,
        idempotencyKey: String? = null,
    ): SessionModeResponse {
        val payload = json.encodeToString(
            SessionModeRequest.serializer(),
            SessionModeRequest(agentPreset = agentPreset),
        )
        val body = authed(
            credentials,
            "POST",
            "/api/mobile/v2/sessions/${encodePath(sessionId)}/mode",
            payload,
            extraHeaders = idempotencyHeaders(idempotencyKey),
        )
        return json.decodeFromString(SessionModeResponse.serializer(), body)
    }

    suspend fun messages(
        credentials: Credentials,
        sessionId: String,
        limit: Int = 50,
        before: Long? = null,
        after: Long? = null,
    ): MessagesPage {
        val query = buildString {
            append("?limit=").append(limit)
            if (before != null) append("&before=").append(before)
            if (after != null) append("&after=").append(after)
        }
        val body = authed(credentials, "GET", "/api/mobile/v2/sessions/$sessionId/messages$query")
        return json.decodeFromString(MessagesPage.serializer(), body)
    }

    suspend fun prompt(
        credentials: Credentials,
        sessionId: String,
        content: String,
        clientMessageId: String,
        mode: String = "auto",
    ): PromptResponse = promptParts(
        credentials,
        sessionId,
        listOf(dev.dsh.mobile.core.model.PromptContent.Text(content)),
        clientMessageId,
        mode,
    )

    /** Submit text, inline images, and staged file receipts in one prompt. */
    suspend fun promptParts(
        credentials: Credentials,
        sessionId: String,
        content: List<dev.dsh.mobile.core.model.PromptContent>,
        clientMessageId: String,
        mode: String = "auto",
    ): PromptResponse {
        val request = PromptRequest(
            content = content,
            clientMessageId = clientMessageId,
            mode = mode,
        )
        val body = authed(
            credentials,
            "POST",
            "/api/mobile/v2/sessions/$sessionId/prompt",
            json.encodeToString(PromptRequest.serializer(), request),
        )
        return json.decodeFromString(PromptResponse.serializer(), body)
    }

    suspend fun cancel(credentials: Credentials, sessionId: String): CancelResponse {
        val body = authed(credentials, "POST", "/api/mobile/v2/sessions/$sessionId/cancel")
        return json.decodeFromString(CancelResponse.serializer(), body)
    }

    suspend fun renameSession(credentials: Credentials, sessionId: String, title: String): RenameSessionResponse {
        val payload = json.encodeToString(
            RenameSessionRequest.serializer(),
            RenameSessionRequest(title),
        )
        val body = authed(credentials, "POST", "/api/mobile/v2/sessions/$sessionId/rename", payload)
        return json.decodeFromString(RenameSessionResponse.serializer(), body)
    }

    suspend fun searchSessions(credentials: Credentials, query: String): SessionSearchResponse {
        val encoded = java.net.URLEncoder.encode(query, "UTF-8").replace("+", "%20")
        val body = authed(credentials, "GET", "/api/mobile/v2/sessions/search?q=$encoded")
        return json.decodeFromString(SessionSearchResponse.serializer(), body)
    }

    suspend fun sessionModels(credentials: Credentials, sessionId: String): ModelsResponse {
        val body = authed(credentials, "GET", "/api/mobile/v2/sessions/$sessionId/models")
        return json.decodeFromString(ModelsResponse.serializer(), body)
    }

    suspend fun selectModel(
        credentials: Credentials,
        sessionId: String,
        provider: String,
        model: String,
        reasoningEffort: String? = null,
    ): SelectModelResponse {
        val payload = json.encodeToString(
            SelectModelRequest.serializer(),
            SelectModelRequest(provider = provider, model = model, reasoningEffort = reasoningEffort),
        )
        val body = authed(credentials, "POST", "/api/mobile/v2/sessions/$sessionId/model", payload)
        return json.decodeFromString(SelectModelResponse.serializer(), body)
    }

    suspend fun workspaces(credentials: Credentials): WorkspacesResponse {
        val body = authed(credentials, "GET", "/api/mobile/v2/workspaces")
        return json.decodeFromString(WorkspacesResponse.serializer(), body)
    }

    suspend fun plugins(credentials: Credentials, refresh: Boolean = false): PluginsResponse {
        val query = if (refresh) "?refresh=1" else ""
        val body = authed(credentials, "GET", "/api/mobile/v2/plugins$query")
        return json.decodeFromString(PluginsResponse.serializer(), body)
    }

    suspend fun setPluginEnabled(
        credentials: Credentials,
        id: String,
        enabled: Boolean,
        expectedRevision: String? = null,
        idempotencyKey: String? = null,
    ): PluginToggleResponse {
        val payload = json.encodeToString(
            PluginToggleRequest.serializer(),
            PluginToggleRequest(enabled = enabled, expectedRevision = expectedRevision),
        )
        val body = authed(
            credentials,
            "POST",
            "/api/mobile/v2/plugins/${encodePath(id)}/enabled",
            payload,
            extraHeaders = idempotencyHeaders(idempotencyKey),
        )
        return json.decodeFromString(PluginToggleResponse.serializer(), body)
    }

    suspend fun setPluginBundleEnabled(
        credentials: Credentials,
        groupId: String,
        enabled: Boolean,
        expectedRevision: String? = null,
        idempotencyKey: String? = null,
    ): PluginToggleResponse {
        val payload = json.encodeToString(
            PluginToggleRequest.serializer(),
            PluginToggleRequest(enabled = enabled, expectedRevision = expectedRevision),
        )
        val body = authed(
            credentials,
            "POST",
            "/api/mobile/v2/plugins/bundles/${encodePath(groupId)}/enabled",
            payload,
            extraHeaders = idempotencyHeaders(idempotencyKey),
        )
        return json.decodeFromString(PluginToggleResponse.serializer(), body)
    }

    suspend fun pluginContent(credentials: Credentials, sessionId: String): PluginContentResponse {
        val body = authed(
            credentials,
            "GET",
            "/api/mobile/v2/sessions/${encodePath(sessionId)}/plugin-content",
        )
        return json.decodeFromString(PluginContentResponse.serializer(), body)
    }

    suspend fun jobOutput(
        credentials: Credentials,
        sessionId: String,
        jobId: String,
        from: Long = 0,
    ): PluginJobOutputResponse {
        val body = authed(
            credentials,
            "GET",
            "/api/mobile/v2/sessions/${encodePath(sessionId)}/plugin-content/jobs/${encodePath(jobId)}/output?from=$from",
        )
        return json.decodeFromString(PluginJobOutputResponse.serializer(), body)
    }

    suspend fun stopJob(
        credentials: Credentials,
        sessionId: String,
        jobId: String,
    ): PluginJobStopResponse {
        val body = authed(
            credentials,
            "POST",
            "/api/mobile/v2/sessions/${encodePath(sessionId)}/plugin-content/jobs/${encodePath(jobId)}/stop",
            "{}",
        )
        return json.decodeFromString(PluginJobStopResponse.serializer(), body)
    }

    suspend fun deliverableFile(
        credentials: Credentials,
        sessionId: String,
        path: String,
    ): PluginDeliverableFile {
        val body = authed(
            credentials,
            "GET",
            "/api/mobile/v2/sessions/${encodePath(sessionId)}/plugin-content/files?path=${encodeQuery(path)}",
        )
        return json.decodeFromString(PluginDeliverableFile.serializer(), body)
    }

    suspend fun workspaceFiles(credentials: Credentials, workspaceId: String, path: String = ""): WorkspaceListing {
        val query = if (path.isEmpty()) "" else "?path=${encodeQuery(path)}"
        val body = authed(
            credentials,
            "GET",
            "/api/mobile/v2/workspaces/${encodePath(workspaceId)}/files$query",
        )
        return json.decodeFromString(WorkspaceListing.serializer(), body)
    }

    suspend fun workspaceFile(
        credentials: Credentials,
        workspaceId: String,
        path: String,
        offset: Int = 0,
        limit: Int = 1000,
    ): WorkspaceFilePage {
        val query = "?path=${encodeQuery(path)}&offset=$offset&limit=$limit"
        val body = authed(
            credentials,
            "GET",
            "/api/mobile/v2/workspaces/${encodePath(workspaceId)}/file$query",
        )
        return json.decodeFromString(WorkspaceFilePage.serializer(), body)
    }

    suspend fun gitSummary(credentials: Credentials, workspaceId: String): GitSummary {
        val body = authed(credentials, "GET", "/api/mobile/v2/workspaces/${encodePath(workspaceId)}/git")
        return json.decodeFromString(GitSummary.serializer(), body)
    }

    suspend fun gitDiff(
        credentials: Credentials,
        workspaceId: String,
        path: String = "",
        staged: Boolean = false,
    ): GitDiff {
        val query = buildString {
            append("?staged=").append(if (staged) "1" else "0")
            if (path.isNotEmpty()) append("&path=").append(encodeQuery(path))
        }
        val body = authed(
            credentials,
            "GET",
            "/api/mobile/v2/workspaces/${encodePath(workspaceId)}/git/diff$query",
        )
        return json.decodeFromString(GitDiff.serializer(), body)
    }

    suspend fun gitLog(credentials: Credentials, workspaceId: String, limit: Int = 20): GitLog {
        val body = authed(
            credentials,
            "GET",
            "/api/mobile/v2/workspaces/${encodePath(workspaceId)}/git/log?limit=$limit",
        )
        return json.decodeFromString(GitLog.serializer(), body)
    }

    suspend fun sessionStats(credentials: Credentials, sessionId: String): SessionStatsResponse {
        val body = authed(credentials, "GET", "/api/mobile/v2/sessions/$sessionId/stats")
        return json.decodeFromString(SessionStatsResponse.serializer(), body)
    }

    suspend fun terminals(credentials: Credentials, sessionId: String): TerminalList {
        val body = authed(credentials, "GET", "/api/mobile/v2/sessions/$sessionId/terminals")
        return json.decodeFromString(TerminalList.serializer(), body)
    }

    suspend fun createTerminal(
        credentials: Credentials,
        sessionId: String,
        cols: Int = 100,
        rows: Int = 30,
    ): TerminalCreateResponse {
        val payload = buildJsonObject {
            put("cols", cols)
            put("rows", rows)
        }.toString()
        val body = authed(credentials, "POST", "/api/mobile/v2/sessions/$sessionId/terminals", payload)
        return json.decodeFromString(TerminalCreateResponse.serializer(), body)
    }

    suspend fun terminalInput(
        credentials: Credentials,
        sessionId: String,
        terminalId: String,
        text: String,
        submit: Boolean = true,
    ): OkResponse {
        val payload = json.encodeToString(
            TerminalInputRequest.serializer(),
            TerminalInputRequest(text = text, submit = submit),
        )
        val body = authed(
            credentials,
            "POST",
            "/api/mobile/v2/sessions/$sessionId/terminals/${encodePath(terminalId)}/input",
            payload,
        )
        return json.decodeFromString(OkResponse.serializer(), body)
    }

    suspend fun terminalOutput(
        credentials: Credentials,
        sessionId: String,
        terminalId: String,
        after: Long = 0,
    ): TerminalOutput {
        val body = authed(
            credentials,
            "GET",
            "/api/mobile/v2/sessions/$sessionId/terminals/${encodePath(terminalId)}/output?after=$after",
        )
        return json.decodeFromString(TerminalOutput.serializer(), body)
    }

    suspend fun closeTerminal(
        credentials: Credentials,
        sessionId: String,
        terminalId: String,
    ): OkResponse {
        val body = authed(
            credentials,
            "DELETE",
            "/api/mobile/v2/sessions/$sessionId/terminals/${encodePath(terminalId)}",
        )
        return json.decodeFromString(OkResponse.serializer(), body)
    }

    suspend fun uploadFile(
        credentials: Credentials,
        sessionId: String,
        data: ByteArray,
        name: String? = null,
    ): FileUploadResponse {
        val payload = json.encodeToString(
            FileUploadRequest.serializer(),
            FileUploadRequest(
                data = java.util.Base64.getEncoder().encodeToString(data),
                name = name,
            ),
        )
        val body = authed(credentials, "POST", "/api/mobile/v2/sessions/$sessionId/upload", payload)
        return json.decodeFromString(FileUploadResponse.serializer(), body)
    }

    suspend fun attachWorkspaceFile(
        credentials: Credentials,
        sessionId: String,
        workspaceId: String,
        path: String,
    ): FileUploadResponse {
        val payload = json.encodeToString(
            WorkspaceAttachmentRequest.serializer(),
            WorkspaceAttachmentRequest(workspaceId = workspaceId, path = path),
        )
        val body = authed(
            credentials,
            "POST",
            "/api/mobile/v2/sessions/$sessionId/attach-workspace",
            payload,
        )
        return json.decodeFromString(FileUploadResponse.serializer(), body)
    }

    suspend fun readAttachment(
        credentials: Credentials,
        sessionId: String,
        attachment: ImageAttachmentRef,
    ): AttachmentResponse {
        val payload = json.encodeToString(
            AttachmentRequest.serializer(),
            AttachmentRequest(attachment),
        )
        val body = authed(credentials, "POST", "/api/mobile/v2/sessions/$sessionId/attachment", payload)
        return json.decodeFromString(AttachmentResponse.serializer(), body)
    }

    private fun encodeQuery(value: String): String =
        java.net.URLEncoder.encode(value, "UTF-8").replace("+", "%20")

    private fun encodePath(value: String): String =
        java.net.URLEncoder.encode(value, "UTF-8").replace("+", "%20")

    suspend fun answerApproval(credentials: Credentials, rpcId: String, sessionId: String, outcome: String): OkResponse {
        val payload = buildJsonObject {
            put("sessionId", sessionId)
            put("outcome", outcome)
        }.toString()
        val body = authed(credentials, "POST", "/api/mobile/v2/approvals/$rpcId", payload)
        return json.decodeFromString(OkResponse.serializer(), body)
    }

    suspend fun answerQuestion(
        credentials: Credentials,
        rpcId: String,
        sessionId: String,
        answers: List<dev.dsh.mobile.core.model.QuestionAnswerItem>,
    ): OkResponse {
        val payload = json.encodeToString(
            dev.dsh.mobile.core.model.QuestionAnswerRequest.serializer(),
            dev.dsh.mobile.core.model.QuestionAnswerRequest(
                sessionId = sessionId,
                answer = dev.dsh.mobile.core.model.QuestionAnswer(answers),
            ),
        )
        val body = authed(credentials, "POST", "/api/mobile/v2/questions/$rpcId", payload)
        return json.decodeFromString(OkResponse.serializer(), body)
    }

    suspend fun devices(credentials: Credentials): DevicesResponse {
        val body = authed(credentials, "GET", "/api/mobile/v2/devices")
        return json.decodeFromString(DevicesResponse.serializer(), body)
    }

    suspend fun revoke(
        credentials: Credentials,
        deviceId: String,
        timeoutMs: Long = 0,
    ): OkResponse {
        val http = if (timeoutMs > 0) {
            client.newBuilder().callTimeout(timeoutMs, TimeUnit.MILLISECONDS).build()
        } else {
            client
        }
        val body = authed(credentials, "DELETE", "/api/mobile/v2/devices/$deviceId", httpClient = http)
        return json.decodeFromString(OkResponse.serializer(), body)
    }

    suspend fun updateDevice(
        credentials: Credentials,
        deviceId: String,
        scope: String? = null,
        name: String? = null,
    ): DeviceResponse {
        val payload = json.encodeToString(
            UpdateDeviceRequest.serializer(),
            UpdateDeviceRequest(scope = scope, name = name),
        )
        val body = authed(credentials, "PATCH", "/api/mobile/v2/devices/$deviceId", payload)
        return json.decodeFromString(DeviceResponse.serializer(), body)
    }

    // ── stream ───────────────────────────────────────────────────────────

    /**
     * Open the session stream. The flow emits decoded frames until the socket
     * closes; cancellation cancels the call.
     *
     * [after] is the local watermark. The gateway echoes it in `baseline.data`
     * (`resumeFrom`); the client reconciles any gap through `/messages?after=`.
     */
    fun stream(credentials: Credentials, sessionId: String, after: Long? = null): Flow<SseEvent> = callbackFlow {
        val target = buildString {
            append("/api/mobile/v2/sessions/").append(sessionId).append("/stream")
            if (after != null) append("?after=").append(after)
        }
        val url = url(credentials.baseUrl, target)
        val signed = sign(credentials, "GET", url, ByteArray(0))
        val request = Request.Builder().url(url).headers(signed.headers).get().apply {
            if (after != null) header("Last-Event-ID", after.toString())
        }.build()
        val call = streamClient.newCall(request)
        val producer = this
        val closed = AtomicBoolean(false)
        fun fail(error: Throwable) {
            if (closed.compareAndSet(false, true)) close(error)
        }
        call.enqueue(object : Callback {
            override fun onFailure(call: Call, e: IOException) {
                fail(e)
            }

            override fun onResponse(call: Call, response: Response) {
                if (!response.isSuccessful) {
                    val text = response.use { it.body?.string().orEmpty() }
                    fail(ApiException(response.code, errorCode(text), errorMessage(text)))
                    return
                }
                // Blocking socket reads must not run on the collector's dispatcher
                // (a runBlocking caller would starve its own flow collection).
                producer.launch(Dispatchers.IO) {
                    try {
                        response.use {
                            val source = it.body?.source() ?: error("stream has no body")
                            var frameSeq = 0
                            val data = StringBuilder()
                            while (isActive) {
                                val line = source.readUtf8Line() ?: break
                                if (line.isEmpty()) {
                                    if (data.isNotEmpty()) {
                                        frameSeq += 1
                                        val event = openFrame(signed, url.encodedPath, frameSeq, data.toString())
                                        data.setLength(0)
                                        if (event != null) trySend(event)
                                    }
                                    continue
                                }
                                when {
                                    line.startsWith("data: ") -> data.append(line.removePrefix("data: "))
                                    line.startsWith("data:") -> data.append(line.removePrefix("data:"))
                                }
                            }
                        }
                    } catch (error: Throwable) {
                        fail(error)
                    } finally {
                        if (closed.compareAndSet(false, true)) close()
                    }
                }
            }
        })
        awaitClose {
            closed.set(true)
            call.cancel()
        }
    }

    // ── internals ────────────────────────────────────────────────────────

    private suspend fun <T> getJson(baseUrl: String, target: String, serializer: KSerializer<T>): T =
        withContext(Dispatchers.IO) {
            val response = execute(Request.Builder().url(url(baseUrl, target)).get().build())
            val body = response.body?.string().orEmpty()
            if (!response.isSuccessful) {
                throw ApiException(response.code, errorCode(body), errorMessage(body), retryable = true)
            }
            json.decodeFromString(serializer, body)
        }

    private fun execute(request: Request, http: OkHttpClient = client): Response {
        val response = http.newCall(request).execute()
        return response
    }

    private suspend fun authed(
        credentials: Credentials,
        method: String,
        target: String,
        plainBody: String? = null,
        httpClient: OkHttpClient = client,
        baseUrl: String = credentials.baseUrl,
        extraHeaders: List<Pair<String, String>> = emptyList(),
    ): String = withContext(Dispatchers.IO) {
        val url = url(baseUrl, target)
        val keys = E2ee.deriveSessionKeys(E2ee.unb64url(credentials.deviceKey))
        val wire = plainBody?.let {
            val sealed = E2ee.seal(keys.up, it.toByteArray(Charsets.UTF_8), E2ee.upAad(method, url.encodedPath))
            buildJsonObject {
                put("v", 2)
                put("c", E2ee.b64(sealed))
            }.toString()
        }
        val signed = sign(credentials, method, url, wire?.toByteArray(Charsets.UTF_8) ?: ByteArray(0), keys)
        val builder = Request.Builder().url(url).headers(signed.headers)
        for ((name, value) in extraHeaders) builder.header(name, value)
        when (method) {
            "GET" -> builder.get()
            "DELETE" -> builder.delete()
            else -> builder.method(method, (wire ?: "").toRequestBody(JSON_MEDIA))
        }
        val response = execute(builder.build(), httpClient)
        val text = response.body?.string().orEmpty()
        if (!response.isSuccessful) {
            throw ApiException(response.code, errorCode(text), errorMessage(text), retryable = response.code >= 500)
        }
        openResponse(signed, method, url.encodedPath, text)
    }

    private data class Signed(
        val keys: E2ee.SessionKeys,
        val ts: Long,
        val nonce: String,
        val headers: okhttp3.Headers,
    )

    private fun idempotencyHeaders(key: String?): List<Pair<String, String>> =
        if (key.isNullOrBlank()) emptyList() else listOf("Idempotency-Key" to key)

    private fun sign(
        credentials: Credentials,
        method: String,
        url: HttpUrl,
        body: ByteArray,
        keys: E2ee.SessionKeys = E2ee.deriveSessionKeys(E2ee.unb64url(credentials.deviceKey)),
    ): Signed {
        val ts = System.currentTimeMillis() + credentials.clockOffsetMs
        val nonce = E2ee.b64url(E2ee.randomBytes(16))
        val query = url.encodedQuery?.let { "?$it" } ?: ""
        val canonical = E2ee.canonicalString(method, url.encodedPath, query, ts, nonce, body)
        val headers = okhttp3.Headers.Builder()
            .add("content-type", "application/json")
            .add("x-dsh-key-id", credentials.keyId)
            .add("x-dsh-ts", ts.toString())
            .add("x-dsh-nonce", nonce)
            .add("x-dsh-sig", E2ee.sign(keys.sig, canonical))
            .add("x-dsh-device-credential", credentials.credential)
            .build()
        return Signed(keys, ts, nonce, headers)
    }

    private fun openResponse(signed: Signed, method: String, path: String, wire: String): String {
        val root = json.parseToJsonElement(wire).jsonObject
        // List responses may keep `ok`/`revision` outside and the body in `env`.
        val envelope = (root["env"] as? JsonObject) ?: root
        val noncePart = envelope["n"]?.jsonPrimitive?.content
        val cipherPart = envelope["c"]?.jsonPrimitive?.content
        if (noncePart == null || cipherPart == null) return wire
        val sealed = E2ee.unb64url(noncePart) + E2ee.unb64(cipherPart)
        val opened = E2ee.open(signed.keys.down, sealed, E2ee.downAad(method, path, signed.ts, signed.nonce))
        return opened.toString(Charsets.UTF_8)
    }

    private fun openFrame(signed: Signed, path: String, frameSeq: Int, data: String): SseEvent? {
        val envelope = runCatching { json.parseToJsonElement(data).jsonObject }.getOrNull() ?: return null
        val noncePart = envelope["n"]?.jsonPrimitive?.content ?: return null
        val cipherPart = envelope["c"]?.jsonPrimitive?.content ?: return null
        val sealed = E2ee.unb64url(noncePart) + E2ee.unb64(cipherPart)
        val opened = E2ee.open(signed.keys.down, sealed, E2ee.sseAad(path, signed.ts, signed.nonce, frameSeq))
        return json.decodeFromString(SseEvent.serializer(), opened.toString(Charsets.UTF_8))
    }

    private fun url(baseUrl: String, target: String): HttpUrl =
        ((originOverride ?: baseUrl).trimEnd('/') + target).toHttpUrl()

    private fun errorCode(body: String): String =
        runCatching { json.decodeFromString(ApiErrorEnvelope.serializer(), body).error?.code }
            .getOrNull() ?: "host-error"

    private fun errorMessage(body: String): String {
        val parsed = runCatching { json.decodeFromString(ApiErrorEnvelope.serializer(), body) }.getOrNull()
        return parsed?.error?.message?.takeIf { it.isNotBlank() } ?: "请求失败"
    }

    companion object {
        private val JSON_MEDIA = "application/json; charset=utf-8".toMediaType()

        fun defaultClient(): OkHttpClient = OkHttpClient.Builder()
            .connectTimeout(10, TimeUnit.SECONDS)
            .readTimeout(30, TimeUnit.SECONDS)
            .writeTimeout(30, TimeUnit.SECONDS)
            .build()
    }
}
