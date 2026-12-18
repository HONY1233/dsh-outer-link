package dev.dsh.mobile.core.net

import dev.dsh.mobile.core.model.AgentPresetsResponse
import dev.dsh.mobile.core.model.ApiErrorEnvelope
import dev.dsh.mobile.core.model.AttachmentRequest
import dev.dsh.mobile.core.model.AttachmentResponse
import dev.dsh.mobile.core.model.Capabilities
import dev.dsh.mobile.core.model.CommandsResponse
import dev.dsh.mobile.core.model.CordisInspectDirectoryResponse
import dev.dsh.mobile.core.model.CordisInspectQueryRequest
import dev.dsh.mobile.core.model.CordisInspectQueryResponse
import dev.dsh.mobile.core.model.GoalActionRequest
import dev.dsh.mobile.core.model.GoalActionResponse
import dev.dsh.mobile.core.model.LspQueryRequest
import dev.dsh.mobile.core.model.LspQueryResponse
import dev.dsh.mobile.core.model.SkillsResponse
import dev.dsh.mobile.core.model.ConnectionInfoResponse
import dev.dsh.mobile.core.model.Credentials
import dev.dsh.mobile.core.model.DevicesResponse
import dev.dsh.mobile.core.model.DeviceResponse
import dev.dsh.mobile.core.model.FileChunkData
import dev.dsh.mobile.core.model.FileChunkRequest
import dev.dsh.mobile.core.model.FileChunkResponse
import dev.dsh.mobile.core.model.FileCompleteRequest
import dev.dsh.mobile.core.model.FileCompleteResponse
import dev.dsh.mobile.core.model.FileInfoResponse
import dev.dsh.mobile.core.model.FileReferencesResponse
import dev.dsh.mobile.core.model.FileUploadRequest
import dev.dsh.mobile.core.model.FileUploadResponse
import dev.dsh.mobile.core.model.GitDiff
import dev.dsh.mobile.core.model.GitLog
import dev.dsh.mobile.core.model.GitSummary
import dev.dsh.mobile.core.model.Health
import dev.dsh.mobile.core.model.ImageAttachmentRef
import dev.dsh.mobile.core.model.MessagesPage
import dev.dsh.mobile.core.model.MultiplexSseFrame
import dev.dsh.mobile.core.model.MessageFeedbackListResponse
import dev.dsh.mobile.core.model.MessageFeedbackResponse
import dev.dsh.mobile.core.model.ModelsResponse
import dev.dsh.mobile.core.model.OkResponse
import dev.dsh.mobile.core.model.PairClaimPayload
import dev.dsh.mobile.core.model.PairPayload
import dev.dsh.mobile.core.model.PermissionPresetsResponse
import dev.dsh.mobile.core.model.PrivilegedBalanceResponse
import dev.dsh.mobile.core.model.PrivilegedProvidersResponse
import dev.dsh.mobile.core.model.PrivilegedValueResponse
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
import dev.dsh.mobile.core.model.ScheduleCatalogResponse
import dev.dsh.mobile.core.model.ScheduleCreateRequest
import dev.dsh.mobile.core.model.ScheduleDeleteRequest
import dev.dsh.mobile.core.model.ScheduleIdRequest
import dev.dsh.mobile.core.model.ScheduleMutationResponse
import dev.dsh.mobile.core.model.ScheduleUpdateRequest
import dev.dsh.mobile.core.model.ScheduleHistoryResponse
import dev.dsh.mobile.core.model.ScheduleListResponse
import dev.dsh.mobile.core.model.ScheduleViewResponse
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
import dev.dsh.mobile.core.model.WorkspacePreview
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
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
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

/** Thin sealed client over the v1 contract. */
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

    /** Copy of this client enforcing the host's leaf SPKI pin when present. */
    fun withTlsPin(pin: String?): DshApi =
        DshApi(TlsPinning.pinnedClient(client, pin), originOverride = originOverride)

    /** Capture the leaf SPKI pin from a healthy HTTPS host (null for HTTP). */
    suspend fun captureTlsPin(baseUrl: String): String? = withContext(Dispatchers.IO) {
        val parsed = runCatching { baseUrl.toHttpUrl() }.getOrNull() ?: return@withContext null
        if (parsed.scheme != "https") return@withContext null
        val (captureClient, manager) = TlsPinning.capturingClient(client)
        captureClient.newCall(Request.Builder().url(url(baseUrl, "/api/mobile/v1/health")).build()).execute().use { response ->
            if (!response.isSuccessful) {
                throw ApiException(response.code, errorCode(response.body?.string().orEmpty()), "无法读取宿主证书")
            }
        }
        manager.pin
    }

    suspend fun health(baseUrl: String): Health =
        getJson(baseUrl, "/api/mobile/v1/health", Health.serializer())

    suspend fun capabilities(baseUrl: String): Capabilities =
        getJson(baseUrl, "/api/mobile/v1/capabilities", Capabilities.serializer())

    /** Re-authenticate and fetch fresh server time without side effects. */
    suspend fun rehandshake(
        credentials: Credentials,
        baseUrl: String = credentials.baseUrl,
    ): ConnectionInfoResponse {
        val body = authed(credentials, "POST", "/api/mobile/v1/connection/rehandshake", baseUrl = baseUrl)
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
        val body = authed(credentials, "GET", "/api/mobile/v1/connection", baseUrl = baseUrl)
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
                .url(url(baseUrl, "/api/mobile/v1/pair/claim"))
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
        val target = if (archived) "/api/mobile/v1/sessions?archived=true" else "/api/mobile/v1/sessions"
        val body = authed(credentials, "GET", target, baseUrl = baseUrl)
        return json.decodeFromString(SessionsResponse.serializer(), body)
    }

    suspend fun setSessionPinned(
        credentials: Credentials,
        sessionId: String,
        pinned: Boolean,
    ): SessionLifecycleResponse {
        val payload = json.encodeToString(SessionPinRequest.serializer(), SessionPinRequest(pinned))
        val body = authed(credentials, "POST", "/api/mobile/v1/sessions/$sessionId/pin", payload)
        return json.decodeFromString(SessionLifecycleResponse.serializer(), body)
    }

    suspend fun setSessionArchived(
        credentials: Credentials,
        sessionId: String,
        archived: Boolean,
    ): SessionLifecycleResponse {
        val payload = json.encodeToString(SessionArchiveRequest.serializer(), SessionArchiveRequest(archived))
        val body = authed(credentials, "POST", "/api/mobile/v1/sessions/$sessionId/archive", payload)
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
            "/api/mobile/v1/sessions",
            payload,
            extraHeaders = idempotencyHeaders(idempotencyKey),
        )
        return json.decodeFromString(CreateSessionResponse.serializer(), body)
    }

    suspend fun agentPresets(credentials: Credentials): AgentPresetsResponse {
        val body = authed(credentials, "GET", "/api/mobile/v1/agent-presets")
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
            "/api/mobile/v1/sessions/${encodePath(sessionId)}/mode",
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
        val body = authed(credentials, "GET", "/api/mobile/v1/sessions/$sessionId/messages$query")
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
            "/api/mobile/v1/sessions/$sessionId/prompt",
            json.encodeToString(PromptRequest.serializer(), request),
        )
        return json.decodeFromString(PromptResponse.serializer(), body)
    }

    suspend fun cancel(credentials: Credentials, sessionId: String): CancelResponse {
        val body = authed(credentials, "POST", "/api/mobile/v1/sessions/$sessionId/cancel")
        return json.decodeFromString(CancelResponse.serializer(), body)
    }

    suspend fun renameSession(credentials: Credentials, sessionId: String, title: String): RenameSessionResponse {
        val payload = json.encodeToString(
            RenameSessionRequest.serializer(),
            RenameSessionRequest(title),
        )
        val body = authed(credentials, "POST", "/api/mobile/v1/sessions/$sessionId/rename", payload)
        return json.decodeFromString(RenameSessionResponse.serializer(), body)
    }

    suspend fun fileReferences(credentials: Credentials, sessionId: String, query: String): FileReferencesResponse {
        val body = authed(
            credentials,
            "GET",
            "/api/mobile/v1/file-references?sessionId=${encodeQuery(sessionId)}&query=${encodeQuery(query)}",
        )
        return json.decodeFromString(FileReferencesResponse.serializer(), body)
    }

    suspend fun commands(credentials: Credentials, sessionId: String? = null): CommandsResponse {
        val query = if (sessionId.isNullOrBlank()) "" else "?sessionId=${encodeQuery(sessionId)}"
        val body = authed(credentials, "GET", "/api/mobile/v1/commands$query")
        return json.decodeFromString(CommandsResponse.serializer(), body)
    }

    suspend fun skills(credentials: Credentials, sessionId: String): SkillsResponse {
        val body = authed(
            credentials,
            "GET",
            "/api/mobile/v1/skills?sessionId=${encodeQuery(sessionId)}",
        )
        return json.decodeFromString(SkillsResponse.serializer(), body)
    }

    suspend fun goalAction(credentials: Credentials, request: GoalActionRequest): GoalActionResponse {
        val payload = json.encodeToString(GoalActionRequest.serializer(), request)
        val body = authed(credentials, "POST", "/api/mobile/v1/session/goal", payload)
        return json.decodeFromString(GoalActionResponse.serializer(), body)
    }

    suspend fun lspQuery(credentials: Credentials, request: LspQueryRequest): LspQueryResponse {
        val payload = json.encodeToString(LspQueryRequest.serializer(), request)
        val body = authed(credentials, "POST", "/api/mobile/v1/lsp/query", payload)
        return json.decodeFromString(LspQueryResponse.serializer(), body)
    }

    suspend fun cordisInspectDirectory(credentials: Credentials): CordisInspectDirectoryResponse {
        val body = authed(credentials, "GET", "/api/mobile/v1/cordis/inspect")
        return json.decodeFromString(CordisInspectDirectoryResponse.serializer(), body)
    }

    suspend fun cordisInspectQuery(
        credentials: Credentials,
        request: CordisInspectQueryRequest,
    ): CordisInspectQueryResponse {
        val payload = json.encodeToString(CordisInspectQueryRequest.serializer(), request)
        val body = authed(credentials, "POST", "/api/mobile/v1/cordis/inspect", payload)
        return json.decodeFromString(CordisInspectQueryResponse.serializer(), body)
    }

    suspend fun permissionPresets(credentials: Credentials, sessionId: String? = null): PermissionPresetsResponse {
        val query = if (sessionId.isNullOrBlank()) "" else "?sessionId=${encodeQuery(sessionId)}"
        val body = authed(credentials, "GET", "/api/mobile/v1/permission-presets$query")
        return json.decodeFromString(PermissionPresetsResponse.serializer(), body)
    }

    suspend fun scheduleCatalog(credentials: Credentials): ScheduleCatalogResponse {
        val body = authed(credentials, "GET", "/api/mobile/v1/schedule/catalog")
        return json.decodeFromString(ScheduleCatalogResponse.serializer(), body)
    }

    suspend fun scheduleList(credentials: Credentials, sessionId: String): ScheduleListResponse {
        val body = authed(credentials, "GET", "/api/mobile/v1/schedule/list?sessionId=${encodeQuery(sessionId)}")
        return json.decodeFromString(ScheduleListResponse.serializer(), body)
    }

    suspend fun scheduleView(credentials: Credentials, id: String): ScheduleViewResponse {
        val body = authed(credentials, "GET", "/api/mobile/v1/schedule/view?id=${encodeQuery(id)}")
        return json.decodeFromString(ScheduleViewResponse.serializer(), body)
    }

    suspend fun scheduleHistory(
        credentials: Credentials,
        id: String,
        limit: Int = 20,
        before: String? = null,
        sessionId: String? = null,
    ): ScheduleHistoryResponse {
        val query = buildString {
            append("?id=").append(encodeQuery(id))
            append("&limit=").append(limit.coerceIn(1, 100))
            if (!before.isNullOrBlank()) append("&before=").append(encodeQuery(before))
            if (!sessionId.isNullOrBlank()) append("&sessionId=").append(encodeQuery(sessionId))
        }
        val body = authed(credentials, "GET", "/api/mobile/v1/schedule/history$query")
        return json.decodeFromString(ScheduleHistoryResponse.serializer(), body)
    }

    suspend fun scheduleCreate(
        credentials: Credentials,
        request: ScheduleCreateRequest,
    ): ScheduleMutationResponse {
        val payload = json.encodeToString(ScheduleCreateRequest.serializer(), request)
        val body = authed(credentials, "POST", "/api/mobile/v1/schedule/create", payload)
        return json.decodeFromString(ScheduleMutationResponse.serializer(), body)
    }

    suspend fun scheduleUpdate(
        credentials: Credentials,
        request: ScheduleUpdateRequest,
    ): ScheduleMutationResponse {
        val payload = json.encodeToString(ScheduleUpdateRequest.serializer(), request)
        val body = authed(credentials, "POST", "/api/mobile/v1/schedule/update", payload)
        return json.decodeFromString(ScheduleMutationResponse.serializer(), body)
    }

    suspend fun schedulePause(
        credentials: Credentials,
        id: String,
        expectedUpdatedAt: String? = null,
    ): ScheduleMutationResponse {
        val payload = json.encodeToString(
            ScheduleIdRequest.serializer(),
            ScheduleIdRequest(id = id, expectedUpdatedAt = expectedUpdatedAt),
        )
        val body = authed(credentials, "POST", "/api/mobile/v1/schedule/pause", payload)
        return json.decodeFromString(ScheduleMutationResponse.serializer(), body)
    }

    suspend fun scheduleResume(
        credentials: Credentials,
        id: String,
        expectedUpdatedAt: String? = null,
    ): ScheduleMutationResponse {
        val payload = json.encodeToString(
            ScheduleIdRequest.serializer(),
            ScheduleIdRequest(id = id, expectedUpdatedAt = expectedUpdatedAt),
        )
        val body = authed(credentials, "POST", "/api/mobile/v1/schedule/resume", payload)
        return json.decodeFromString(ScheduleMutationResponse.serializer(), body)
    }

    suspend fun scheduleRun(credentials: Credentials, id: String): ScheduleMutationResponse {
        val payload = json.encodeToString(ScheduleIdRequest.serializer(), ScheduleIdRequest(id = id))
        val body = authed(credentials, "POST", "/api/mobile/v1/schedule/run", payload)
        return json.decodeFromString(ScheduleMutationResponse.serializer(), body)
    }

    suspend fun scheduleDelete(
        credentials: Credentials,
        id: String,
        sessionId: String? = null,
        expectedUpdatedAt: String? = null,
    ): ScheduleMutationResponse {
        val payload = json.encodeToString(
            ScheduleDeleteRequest.serializer(),
            ScheduleDeleteRequest(id = id, sessionId = sessionId, expectedUpdatedAt = expectedUpdatedAt),
        )
        val body = authed(credentials, "POST", "/api/mobile/v1/schedule/delete", payload)
        return json.decodeFromString(ScheduleMutationResponse.serializer(), body)
    }

    suspend fun messageFeedbackList(
        credentials: Credentials,
        sessionId: String,
    ): MessageFeedbackListResponse {
        val body = authed(credentials, "GET", "/api/mobile/v1/feedback/messages?sessionId=${encodeQuery(sessionId)}")
        return json.decodeFromString(MessageFeedbackListResponse.serializer(), body)
    }

    suspend fun messageFeedbackPut(
        credentials: Credentials,
        sessionId: String,
        messageId: String,
        rating: String,
        note: String? = null,
        ifVersion: String? = null,
    ): MessageFeedbackResponse {
        val payload = buildJsonObject {
            put("sessionId", sessionId)
            put("messageId", messageId)
            put("rating", rating)
            if (note != null) put("note", note)
            put("ifVersion", ifVersion?.let { JsonPrimitive(it) } ?: JsonNull)
        }.toString()
        val body = authed(credentials, "POST", "/api/mobile/v1/feedback/messages/put", payload)
        return json.decodeFromString(MessageFeedbackResponse.serializer(), body)
    }

    suspend fun messageFeedbackDelete(
        credentials: Credentials,
        sessionId: String,
        messageId: String,
        ifVersion: String,
    ): MessageFeedbackResponse {
        val payload = buildJsonObject {
            put("sessionId", sessionId)
            put("messageId", messageId)
            put("ifVersion", ifVersion)
        }.toString()
        val body = authed(credentials, "POST", "/api/mobile/v1/feedback/messages/delete", payload)
        return json.decodeFromString(MessageFeedbackResponse.serializer(), body)
    }

    suspend fun sessionFeedbackRecord(
        credentials: Credentials,
        sessionId: String,
        text: String? = null,
        category: String? = null,
    ): MessageFeedbackResponse {
        val payload = buildJsonObject {
            put("sessionId", sessionId)
            if (!text.isNullOrEmpty()) put("text", text)
            if (!category.isNullOrEmpty()) put("category", category)
        }.toString()
        val body = authed(credentials, "POST", "/api/mobile/v1/feedback/session", payload)
        return json.decodeFromString(MessageFeedbackResponse.serializer(), body)
    }

    /** Read the Host's provider catalog through the privileged readonly BFF endpoint. */
    suspend fun privilegedProviders(credentials: Credentials): PrivilegedProvidersResponse {
        val body = authed(credentials, "GET", "/api/mobile/v1/privileged/providers")
        return json.decodeFromString(PrivilegedProvidersResponse.serializer(), body)
    }

    private suspend fun privilegedValue(
        credentials: Credentials,
        path: String,
        query: String = "",
    ): PrivilegedValueResponse {
        val suffix = if (query.isBlank()) "" else "?$query"
        val body = authed(credentials, "GET", "/api/mobile/v1/privileged/$path$suffix")
        return json.decodeFromString(PrivilegedValueResponse.serializer(), body)
    }

    suspend fun privilegedSettingsRead(credentials: Credentials): PrivilegedValueResponse =
        privilegedValue(credentials, "settings/read")

    suspend fun privilegedAgentPresetRead(
        credentials: Credentials,
        agentPreset: String,
    ): PrivilegedValueResponse =
        privilegedValue(credentials, "presets/read", "agentPreset=${encodeQuery(agentPreset)}")

    /** BFF-side balance snapshot projection (never calls the removed `llm.balance` RPC). */
    suspend fun privilegedBalance(credentials: Credentials): PrivilegedBalanceResponse {
        val body = authed(credentials, "GET", "/api/mobile/v1/privileged/balance")
        return json.decodeFromString(PrivilegedBalanceResponse.serializer(), body)
    }

    suspend fun searchSessions(credentials: Credentials, query: String): SessionSearchResponse {
        val encoded = java.net.URLEncoder.encode(query, "UTF-8").replace("+", "%20")
        val body = authed(credentials, "GET", "/api/mobile/v1/sessions/search?q=$encoded")
        return json.decodeFromString(SessionSearchResponse.serializer(), body)
    }

    suspend fun sessionModels(credentials: Credentials, sessionId: String): ModelsResponse {
        val body = authed(credentials, "GET", "/api/mobile/v1/sessions/$sessionId/models")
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
        val body = authed(credentials, "POST", "/api/mobile/v1/sessions/$sessionId/model", payload)
        return json.decodeFromString(SelectModelResponse.serializer(), body)
    }

    suspend fun workspaces(credentials: Credentials): WorkspacesResponse {
        val body = authed(credentials, "GET", "/api/mobile/v1/workspaces")
        return json.decodeFromString(WorkspacesResponse.serializer(), body)
    }

    suspend fun plugins(credentials: Credentials, refresh: Boolean = false): PluginsResponse {
        val query = if (refresh) "?refresh=1" else ""
        val body = authed(credentials, "GET", "/api/mobile/v1/plugins$query")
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
            "/api/mobile/v1/plugins/${encodePath(id)}/enabled",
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
            "/api/mobile/v1/plugins/bundles/${encodePath(groupId)}/enabled",
            payload,
            extraHeaders = idempotencyHeaders(idempotencyKey),
        )
        return json.decodeFromString(PluginToggleResponse.serializer(), body)
    }

    suspend fun pluginContent(credentials: Credentials, sessionId: String): PluginContentResponse {
        val body = authed(
            credentials,
            "GET",
            "/api/mobile/v1/sessions/${encodePath(sessionId)}/plugin-content",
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
            "/api/mobile/v1/sessions/${encodePath(sessionId)}/plugin-content/jobs/${encodePath(jobId)}/output?from=$from",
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
            "/api/mobile/v1/sessions/${encodePath(sessionId)}/plugin-content/jobs/${encodePath(jobId)}/stop",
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
            "/api/mobile/v1/sessions/${encodePath(sessionId)}/plugin-content/files?path=${encodeQuery(path)}",
        )
        return json.decodeFromString(PluginDeliverableFile.serializer(), body)
    }

    suspend fun workspaceFiles(credentials: Credentials, workspaceId: String, path: String = ""): WorkspaceListing {
        val query = if (path.isEmpty()) "" else "?path=${encodeQuery(path)}"
        val body = authed(
            credentials,
            "GET",
            "/api/mobile/v1/workspaces/${encodePath(workspaceId)}/files$query",
        )
        return json.decodeFromString(WorkspaceListing.serializer(), body)
    }

    suspend fun workspaceTree(
        credentials: Credentials,
        workspaceId: String,
        targetKey: String,
    ): WorkspaceListing {
        val query = if (targetKey.isEmpty()) "" else "?targetKey=${encodeQuery(targetKey)}"
        val body = authed(
            credentials,
            "GET",
            "/api/mobile/v1/workspaces/${encodePath(workspaceId)}/tree$query",
        )
        return json.decodeFromString(WorkspaceListing.serializer(), body)
    }

    suspend fun workspacePreview(
        credentials: Credentials,
        workspaceId: String,
        targetKey: String,
    ): WorkspacePreview {
        val body = authed(
            credentials,
            "GET",
            "/api/mobile/v1/workspaces/${encodePath(workspaceId)}/preview?targetKey=${encodeQuery(targetKey)}",
        )
        return json.decodeFromString(WorkspacePreview.serializer(), body)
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
            "/api/mobile/v1/workspaces/${encodePath(workspaceId)}/file$query",
        )
        return json.decodeFromString(WorkspaceFilePage.serializer(), body)
    }

    suspend fun gitSummary(credentials: Credentials, workspaceId: String): GitSummary {
        val body = authed(credentials, "GET", "/api/mobile/v1/workspaces/${encodePath(workspaceId)}/git")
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
            "/api/mobile/v1/workspaces/${encodePath(workspaceId)}/git/diff$query",
        )
        return json.decodeFromString(GitDiff.serializer(), body)
    }

    suspend fun gitLog(credentials: Credentials, workspaceId: String, limit: Int = 20): GitLog {
        val body = authed(
            credentials,
            "GET",
            "/api/mobile/v1/workspaces/${encodePath(workspaceId)}/git/log?limit=$limit",
        )
        return json.decodeFromString(GitLog.serializer(), body)
    }

    suspend fun sessionStats(credentials: Credentials, sessionId: String): SessionStatsResponse {
        val body = authed(credentials, "GET", "/api/mobile/v1/sessions/$sessionId/stats")
        return json.decodeFromString(SessionStatsResponse.serializer(), body)
    }

    suspend fun terminals(credentials: Credentials, sessionId: String): TerminalList {
        val body = authed(credentials, "GET", "/api/mobile/v1/sessions/$sessionId/terminals")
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
        val body = authed(credentials, "POST", "/api/mobile/v1/sessions/$sessionId/terminals", payload)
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
            "/api/mobile/v1/sessions/$sessionId/terminals/${encodePath(terminalId)}/input",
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
            "/api/mobile/v1/sessions/$sessionId/terminals/${encodePath(terminalId)}/output?after=$after",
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
            "/api/mobile/v1/sessions/$sessionId/terminals/${encodePath(terminalId)}",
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
        val body = authed(credentials, "POST", "/api/mobile/v1/sessions/$sessionId/upload", payload)
        return json.decodeFromString(FileUploadResponse.serializer(), body)
    }

    /** Stage one completed chunked transfer as a prompt attachment receipt. */
    suspend fun stageTransferFile(
        credentials: Credentials,
        sessionId: String,
        fileId: String,
        name: String? = null,
    ): FileUploadResponse {
        val payload = json.encodeToString(
            FileUploadRequest.serializer(),
            FileUploadRequest(fileId = fileId, name = name),
        )
        val body = authed(credentials, "POST", "/api/mobile/v1/sessions/$sessionId/upload", payload)
        return json.decodeFromString(FileUploadResponse.serializer(), body)
    }

    suspend fun uploadChunk(
        credentials: Credentials,
        request: FileChunkRequest,
    ): FileChunkResponse {
        val payload = json.encodeToString(FileChunkRequest.serializer(), request)
        val body = authed(credentials, "POST", "/api/mobile/v1/files/chunks", payload)
        return json.decodeFromString(FileChunkResponse.serializer(), body)
    }

    suspend fun completeFile(
        credentials: Credentials,
        uploadId: String,
        sha256: String,
    ): FileCompleteResponse {
        val payload = json.encodeToString(
            FileCompleteRequest.serializer(),
            FileCompleteRequest(uploadId = uploadId, sha256 = sha256),
        )
        val body = authed(credentials, "POST", "/api/mobile/v1/files/complete", payload)
        return json.decodeFromString(FileCompleteResponse.serializer(), body)
    }

    suspend fun cancelTransfer(credentials: Credentials, uploadId: String): OkResponse {
        val body = authed(
            credentials,
            "DELETE",
            "/api/mobile/v1/files/chunks/${encodePath(uploadId)}?uploadId=${encodeQuery(uploadId)}",
        )
        return json.decodeFromString(OkResponse.serializer(), body)
    }

    suspend fun fileInfo(
        credentials: Credentials,
        fileId: String,
    ): FileInfoResponse {
        val body = authed(credentials, "GET", "/api/mobile/v1/files/${encodePath(fileId)}")
        return json.decodeFromString(FileInfoResponse.serializer(), body)
    }

    suspend fun downloadFileChunk(
        credentials: Credentials,
        fileId: String,
        index: Int,
    ): FileChunkData {
        val body = authed(
            credentials,
            "GET",
            "/api/mobile/v1/files/chunks/${encodePath(fileId)}?index=$index",
        )
        return json.decodeFromString(FileChunkData.serializer(), body)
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
            "/api/mobile/v1/sessions/$sessionId/attach-workspace",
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
        val body = authed(credentials, "POST", "/api/mobile/v1/sessions/$sessionId/attachment", payload)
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
        val body = authed(credentials, "POST", "/api/mobile/v1/approvals/$rpcId", payload)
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
        val body = authed(credentials, "POST", "/api/mobile/v1/questions/$rpcId", payload)
        return json.decodeFromString(OkResponse.serializer(), body)
    }

    suspend fun devices(credentials: Credentials): DevicesResponse {
        val body = authed(credentials, "GET", "/api/mobile/v1/devices")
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
        val body = authed(credentials, "DELETE", "/api/mobile/v1/devices/$deviceId", httpClient = http)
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
        val body = authed(credentials, "PATCH", "/api/mobile/v1/devices/$deviceId", payload)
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
    fun stream(credentials: Credentials, sessionId: String, after: Long? = null): Flow<SseEvent> {
        val target = buildString {
            append("/api/mobile/v1/sessions/").append(sessionId).append("/stream")
            if (after != null) append("?after=").append(after)
        }
        return streamSse(credentials, target, after) { signed, path, frameSeq, data ->
            openFrame(signed, path, frameSeq, data)
        }
    }

    /**
     * Open one multiplexed SSE connection for 1–16 sessions.
     *
     * Frames carry the connection-wide `seq`, the owning `sessionId` and
     * `sessionSeq`; baseline frames list each session's watermark in
     * `BaselineData.sessions`. Cancellation cancels the physical connection.
     */
    fun streamMultiplex(
        credentials: Credentials,
        sessionIds: List<String>,
        after: Long? = null,
    ): Flow<MultiplexSseFrame> {
        require(sessionIds.isNotEmpty() && sessionIds.size <= 16) { "sessionIds must contain 1..16 sessions" }
        require(sessionIds.distinct().size == sessionIds.size) { "sessionIds must be unique" }
        require(sessionIds.all { it.isNotBlank() }) { "sessionIds must not contain blanks" }
        val ids = sessionIds.joinToString(",") { java.net.URLEncoder.encode(it, Charsets.UTF_8.name()) }
        val target = buildString {
            append("/api/mobile/v1/stream?sessionIds=").append(ids)
            if (after != null) append("&after=").append(after)
        }
        return streamSse(credentials, target, after) { signed, path, frameSeq, data ->
            val raw = openFrameJson(signed, path, frameSeq, data) ?: return@streamSse null
            val root = runCatching { json.parseToJsonElement(raw).jsonObject }.getOrNull() ?: return@streamSse null
            val event = runCatching { json.decodeFromString(SseEvent.serializer(), raw) }.getOrNull()
                ?: return@streamSse null
            MultiplexSseFrame(
                connectionSeq = (root["seq"] as? JsonPrimitive)?.content?.toLongOrNull() ?: event.seq,
                sessionId = (root["sessionId"] as? JsonPrimitive)?.content,
                sessionSeq = (root["sessionSeq"] as? JsonPrimitive)?.content?.toLongOrNull(),
                event = event,
            )
        }
    }

    private fun <T> streamSse(
        credentials: Credentials,
        target: String,
        after: Long?,
        decode: (Signed, String, Int, String) -> T?,
    ): Flow<T> = callbackFlow {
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
                                        val event = decode(signed, url.encodedPath, frameSeq, data.toString())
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
        val raw = openFrameJson(signed, path, frameSeq, data) ?: return null
        return json.decodeFromString(SseEvent.serializer(), raw)
    }

    private fun openFrameJson(signed: Signed, path: String, frameSeq: Int, data: String): String? {
        val envelope = runCatching { json.parseToJsonElement(data).jsonObject }.getOrNull() ?: return null
        val noncePart = envelope["n"]?.jsonPrimitive?.content ?: return null
        val cipherPart = envelope["c"]?.jsonPrimitive?.content ?: return null
        val sealed = E2ee.unb64url(noncePart) + E2ee.unb64(cipherPart)
        val opened = E2ee.open(signed.keys.down, sealed, E2ee.sseAad(path, signed.ts, signed.nonce, frameSeq))
        return opened.toString(Charsets.UTF_8)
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
