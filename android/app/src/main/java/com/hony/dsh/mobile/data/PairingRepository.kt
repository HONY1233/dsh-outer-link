package com.hony.dsh.mobile.data

import android.content.Context
import android.os.Build
import com.hony.dsh.mobile.ConnectionService
import com.hony.dsh.mobile.core.model.pairing.ComputerBook
import com.hony.dsh.mobile.core.model.pairing.PairedComputer
import com.hony.dsh.mobile.core.model.pairing.PairingInvite
import com.hony.dsh.mobile.core.model.pairing.PairingPayload
import com.hony.dsh.mobile.core.net.DshClient
import com.hony.dsh.mobile.core.net.e2ee.E2ee
import com.hony.dsh.mobile.core.net.pairing.ClaimOutcome
import com.hony.dsh.mobile.core.net.pairing.DeviceIdentity
import com.hony.dsh.mobile.core.net.pairing.DialTarget
import com.hony.dsh.mobile.core.net.pairing.PairOutcome
import com.hony.dsh.mobile.core.net.pairing.PairResponse
import com.hony.dsh.mobile.core.net.pairing.PairingClient
import com.hony.dsh.mobile.core.net.pairing.StatusResult
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import java.security.SecureRandom

/**
 * 配对与多电脑的唯一入口：解析二维码、走配对、落盘、探测状态。
 *
 * UI 只与这里对话；协议细节留在 core-net。
 */
class PairingRepository(
    context: Context,
    private val client: PairingClient = PairingClient(),
) {
    private val appContext = context.applicationContext
    private val store = CredentialStore(appContext)
    private val json = Json { ignoreUnknownKeys = true }

    sealed interface PairAttempt {
        data class Success(val computer: PairedComputer, val status: StatusResult) : PairAttempt
        data class Failed(val message: String) : PairAttempt
    }

    fun book(): ComputerBook = store.load()

    /** 扫码 / 粘贴配对码配对；成功后立刻用 /status 验收 M0 遗留项。 */
    suspend fun pair(rawInvite: String, deviceName: String): PairAttempt = withContext(Dispatchers.IO) {
        val payload = try {
            PairingInvite.parse(rawInvite)
        } catch (error: Exception) {
            return@withContext PairAttempt.Failed(error.message ?: "配对码无法识别")
        }
        val identity = DeviceIdentity.generate()
        val device = deviceMeta(deviceName)
        when (val outcome = client.pair(payload, identity, device)) {
            is PairOutcome.Success -> {
                val computer = buildComputer(
                    name = payload.name,
                    payload = payload,
                    baseUrl = outcome.baseUrl,
                    response = outcome.response,
                    identity = identity,
                )
                upsert(computer)
                PairAttempt.Success(computer, checkStatus(computer))
            }
            is PairOutcome.Rejected -> PairAttempt.Failed(rejectionMessage(outcome.status, outcome.code, outcome.message))
            is PairOutcome.NetworkError -> PairAttempt.Failed("连不上这台电脑：${outcome.message}")
            is PairOutcome.ProtocolError -> PairAttempt.Failed(outcome.message)
        }
    }

    /**
     * 零接触配对：在同一局域网（或用户手填地址）上，自己生成票据登记后再配对。
     *
     * @param baseUrl 从 mDNS 发现或用户手填的入口地址（可带不带 scheme）
     */
    suspend fun pairWithoutScan(baseUrl: String, deviceName: String): PairAttempt =
        withContext(Dispatchers.IO) {
            val url = normalizeBaseUrl(baseUrl)
                ?: return@withContext PairAttempt.Failed("地址格式不对，请输入 IP:端口 或 http://地址")
            val health = client.health(url)
                ?: return@withContext PairAttempt.Failed("这个地址上没有响应 DSH：请确认电脑与手机在同一个 Wi-Fi")
            val identity = DeviceIdentity.generate()
            val device = deviceMeta(deviceName)
            val ticket = E2ee.encodeB64Url(ByteArray(32).also { SecureRandom().nextBytes(it) })
            when (val claim = client.claim(url, ticket, device)) {
                is ClaimOutcome.Success -> {
                    val instanceId = claim.info.instanceId.ifBlank { health.instanceId }
                    when (
                        val outcome = client.pairAt(
                            target = DialTarget(url, PairingClient.LAN_PAIR_PATH),
                            instanceId = instanceId,
                            ticket = ticket,
                            identity = identity,
                            device = device,
                        )
                    ) {
                        is PairOutcome.Success -> {
                            val computer = buildComputer(
                                name = claim.info.name,
                                payload = PairingPayload(instanceId = instanceId, ticket = ticket, name = claim.info.name),
                                baseUrl = outcome.baseUrl,
                                response = outcome.response,
                                identity = identity,
                                extraUrls = listOf(url),
                            )
                            upsert(computer)
                            PairAttempt.Success(computer, checkStatus(computer))
                        }
                        is PairOutcome.Rejected -> PairAttempt.Failed(
                            rejectionMessage(outcome.status, outcome.code, outcome.message),
                        )
                        is PairOutcome.NetworkError -> PairAttempt.Failed("配对请求没送到：${outcome.message}")
                        is PairOutcome.ProtocolError -> PairAttempt.Failed(outcome.message)
                    }
                }
                is ClaimOutcome.Rejected -> PairAttempt.Failed(claimMessage(claim))
                is ClaimOutcome.NetworkError -> PairAttempt.Failed("登记失败：${claim.message}")
            }
        }

    /** 用 /status 探测一台电脑；成功会把这条地址提到拨号顺序最前。 */
    suspend fun checkStatus(computer: PairedComputer): StatusResult = withContext(Dispatchers.IO) {
        if (computer.urls.isEmpty()) return@withContext StatusResult.Unreachable("没有保存的电脑地址")
        val deviceKey = runCatching { E2ee.decodeB64Url(computer.deviceKey) }.getOrNull()
            ?: return@withContext StatusResult.Unreachable("设备密钥损坏，请重新配对")

        var last = "连接失败"
        for (url in computer.urls) {
            val dsh = DshClient(
                baseUrl = url,
                keyId = computer.keyId,
                deviceKey = deviceKey,
                credential = computer.credential,
                instanceId = computer.instanceId,
                deviceId = computer.deviceId,
            )
            try {
                val response = dsh.get("/api/mobile/v1/status")
                if (response.isSuccessful) {
                    markWorkingUrl(computer.id, url)
                    return@withContext StatusResult.Ok(url)
                }
                if (response.code == 401) {
                    val (code, message) = parseAuthError(response.text)
                    return@withContext StatusResult.Unauthorized(code, message)
                }
                last = "HTTP ${response.code}"
            } catch (error: Exception) {
                last = error.message ?: "连接失败"
            }
        }
        StatusResult.Unreachable(last)
    }

    fun setActive(id: String) {
        val book = store.load()
        store.save(book.copy(activeId = id))
    }

    fun rename(id: String, name: String) {
        val book = store.load()
        store.save(
            book.copy(computers = book.computers.map { if (it.id == id) it.copy(name = name) else it }),
        )
    }

    fun delete(id: String) {
        val book = store.load()
        val remaining = book.computers.filterNot { it.id == id }
        val activeId = if (book.activeId == id) remaining.firstOrNull()?.id.orEmpty() else book.activeId
        store.save(ComputerBook(computers = remaining, activeId = activeId))
        if (remaining.isEmpty()) ConnectionService.stop(appContext)
    }

    private fun upsert(computer: PairedComputer) {
        val book = store.load()
        val merged = book.computers.filterNot { it.id == computer.id } + computer
        store.save(ComputerBook(computers = merged, activeId = computer.id))
    }

    private fun markWorkingUrl(id: String, url: String) {
        val book = store.load()
        val target = book.computers.firstOrNull { it.id == id } ?: return
        if (target.urls.firstOrNull() == url) return
        val reordered = listOf(url) + target.urls.filterNot { it == url }
        store.save(
            book.copy(computers = book.computers.map { if (it.id == id) it.copy(urls = reordered) else it }),
        )
    }

    private fun buildComputer(
        name: String,
        payload: PairingPayload,
        baseUrl: String,
        response: PairResponse,
        identity: DeviceIdentity,
        extraUrls: List<String> = emptyList(),
    ): PairedComputer {
        val instanceId = response.instanceId.ifBlank { payload.instanceId }
        val urls = buildList {
            add(baseUrl)
            addAll(extraUrls)
            addAll(payload.dialUrls())
            addAll(response.lanUrls)
            response.directUrl.takeIf { it.isNotBlank() }?.let(::add)
            addAll(response.ipv6Candidates)
        }
            .map { it.trim().trimEnd('/') }
            .filter { it.startsWith("http://", true) || it.startsWith("https://", true) }
            .distinct()

        return PairedComputer(
            id = instanceId,
            name = name.ifBlank { payload.name }.ifBlank { "我的电脑" },
            instanceId = instanceId,
            credential = response.deviceCredential.ifBlank { response.token },
            deviceId = response.deviceId,
            deviceKey = identity.deviceKeyB64Url,
            keyId = identity.keyId,
            urls = urls,
            hostPlatform = response.hostPlatform,
            credentialExpiresAt = response.credentialExpiresAt,
            pairedAt = System.currentTimeMillis(),
        )
    }

    private fun deviceMeta(deviceName: String): Map<String, String> = buildMap {
        put("name", deviceName)
        put("platform", "android")
        Build.MODEL?.takeIf { it.isNotBlank() }?.let { put("model", it) }
        Build.VERSION.RELEASE?.takeIf { it.isNotBlank() }?.let { put("osVersion", it) }
    }

    private fun normalizeBaseUrl(raw: String): String? {
        val trimmed = raw.trim().trimEnd('/')
        if (trimmed.isEmpty()) return null
        val withScheme = if (trimmed.startsWith("http://", true) || trimmed.startsWith("https://", true)) {
            trimmed
        } else {
            "http://$trimmed"
        }
        return runCatching { java.net.URL(withScheme) }.getOrNull()
            ?.takeIf { !it.host.isNullOrBlank() }
            ?.let { withScheme }
    }

    private fun rejectionMessage(status: Int, code: String, message: String): String = when {
        status == 429 -> "尝试太频繁了，请稍等一分钟再试"
        status == 401 -> "配对失败：二维码可能已失效，请刷新电脑面板上当前的二维码（$message）"
        status == 503 -> "电脑暂时没准备好接收配对，请稍后重试"
        code == "legacy-pairing-retired" || code == "pairing-code-retired" -> message
        else -> "配对失败（HTTP $status）：$message"
    }

    private fun claimMessage(claimed: ClaimOutcome.Rejected): String = when {
        claimed.status == 503 -> "电脑暂时没准备好接收配对，请稍后重试"
        claimed.status == 401 -> "电脑拒绝了这次免扫码配对：请把电脑侧配对策略改成允许，或改用扫码"
        claimed.status == 404 -> "这个地址不支持免扫码配对，请改用扫码（局域网端口默认 51887，以电脑面板为准）"
        claimed.status == 429 -> "尝试太频繁了，请稍等一分钟再试"
        else -> "免扫码配对失败（HTTP ${claimed.status}）：${claimed.message}"
    }

    /** 401 明文响应：`{"ok":false,"error":{"code":"device-revoked","message":"…"}}`。 */
    private fun parseAuthError(text: String): Pair<String, String> {
        val root = runCatching { json.parseToJsonElement(text).jsonObject }.getOrNull()
            ?: return "unauthorized" to text.take(120)
        val error = root["error"]
        val code = error?.let { runCatching { it.jsonObject["code"]?.jsonPrimitive?.contentOrNull }.getOrNull() }
            ?: "unauthorized"
        val message = error?.let {
            runCatching { it.jsonObject["message"]?.jsonPrimitive?.contentOrNull }.getOrNull()
        } ?: text.take(120)
        return code to message
    }
}
