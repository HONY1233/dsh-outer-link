package com.hony.dsh.mobile.core.net.pairing

import com.hony.dsh.mobile.core.model.pairing.PairingPayload
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.io.IOException
import java.util.concurrent.TimeUnit

/**
 * 配对握手客户端：扫码配对、零接触登记、健康探测。
 *
 * 拨号顺序严格按二维码里宿主给的数组（中转 → 局域网 → 手填直连 → IPv6 → 服务商线路），
 * 一条失败才试下一条。宿主明确答复的 4xx（票错、限流、策略拒绝）直接返回，不再白试。
 *
 * 两条入口路径不同：中转（`dsh-relay`）只转发 `/api/mobile/v1/pair`；局域网 / 直连 / 隧道
 * 打到宿主 web 口，用别名 `/__lan_pair`。
 */
class PairingClient(
    private val http: OkHttpClient = defaultHttp(),
) {
    private val json = Json { ignoreUnknownKeys = true; isLenient = true }

    /** 扫码配对：按候选顺序逐个试。 */
    suspend fun pair(
        payload: PairingPayload,
        identity: DeviceIdentity,
        device: Map<String, String>,
    ): PairOutcome {
        val targets = targetsOf(payload)
        if (targets.isEmpty()) return PairOutcome.NetworkError("这张二维码里没有可用的电脑地址")

        var last: PairOutcome = PairOutcome.NetworkError("没有可用的电脑地址")
        for (target in targets) {
            val outcome = pairAt(
                target = target,
                instanceId = payload.instanceId,
                ticket = payload.ticket,
                identity = identity,
                device = device,
            )
            when (outcome) {
                is PairOutcome.Success -> return outcome
                is PairOutcome.Rejected -> {
                    last = outcome
                    // 404 可能只是这条入口没注册配对别名，继续试下一条；其余 4xx 是宿主的最终答复。
                    if (outcome.status != 404) return outcome
                }
                is PairOutcome.NetworkError,
                is PairOutcome.ProtocolError,
                -> last = outcome
            }
        }
        return last
    }

    /** 在一条指定的地址上配对（零接触配对拿到实例号后用同一张票据走这里）。 */
    suspend fun pairAt(
        target: DialTarget,
        instanceId: String,
        ticket: String,
        identity: DeviceIdentity,
        device: Map<String, String>,
    ): PairOutcome = withContext(Dispatchers.IO) {
        val normalized = target.normalized()
        val pairKey = PairingCrypto.pairKey(ticket, instanceId)
        val sealed = PairingCrypto.sealRequest(
            pairKey = pairKey,
            instanceId = instanceId,
            deviceKeyB64Url = identity.deviceKeyB64Url,
            keyId = identity.keyId,
            device = device,
        )
        val body = buildJsonObject {
            put("instanceId", instanceId)
            put("sealed", sealed)
        }.toString().toRequestBody(JSON)

        val request = Request.Builder()
            .url(normalized.baseUrl + normalized.path)
            .header("X-Dsh-Instance", instanceId)
            .post(body)
            .build()

        try {
            http.newCall(request).execute().use { response ->
                val text = response.body?.string().orEmpty()
                if (response.code != 200) {
                    val error = parseError(text)
                    return@withContext PairOutcome.Rejected(
                        status = response.code,
                        code = error?.code.orEmpty(),
                        message = error?.error?.takeIf { it.isNotBlank() } ?: "HTTP ${response.code}",
                    )
                }
                val sealedB64 = parseSealed(text)
                    ?: return@withContext PairOutcome.ProtocolError("配对回包不是加密信封，已拒绝")
                val plain = try {
                    PairingCrypto.openResponse(pairKey, instanceId, sealedB64)
                } catch (error: Exception) {
                    return@withContext PairOutcome.ProtocolError("配对回包解不开，请重新扫码（${error.message}）")
                }
                val parsed = try {
                    json.decodeFromString(PairResponse.serializer(), plain)
                } catch (error: Exception) {
                    return@withContext PairOutcome.ProtocolError("配对回包内容异常")
                }
                if (!parsed.ok) return@withContext PairOutcome.ProtocolError("电脑拒绝了这次配对")
                val returnedInstance = parsed.instanceId.ifBlank { instanceId }
                if (returnedInstance != instanceId) {
                    return@withContext PairOutcome.ProtocolError("配对回包的电脑标识与二维码不一致，已拒绝")
                }
                if (parsed.token.isBlank() && parsed.deviceCredential.isBlank()) {
                    return@withContext PairOutcome.ProtocolError("配对回包里没有设备凭据")
                }
                PairOutcome.Success(normalized.baseUrl, parsed)
            }
        } catch (error: IOException) {
            PairOutcome.NetworkError(error.message ?: "连接失败")
        }
    }

    /** 公开健康接口，配对前用来取实例号。 */
    suspend fun health(baseUrl: String): HealthInfo? = withContext(Dispatchers.IO) {
        val request = Request.Builder()
            .url(baseUrl.trim().trimEnd('/') + "/api/mobile/v1/health")
            .get()
            .build()
        try {
            http.newCall(request).execute().use { response ->
                if (response.code != 200) return@withContext null
                val text = response.body?.string().orEmpty()
                runCatching { json.decodeFromString(HealthInfo.serializer(), text) }.getOrNull()
                    ?.takeIf { it.ok && it.instanceId.isNotBlank() }
            }
        } catch (error: IOException) {
            null
        }
    }

    /** 零接触配对第一步：把自己生成的票据登记到这台电脑上（票据不回传）。 */
    suspend fun claim(
        baseUrl: String,
        ticket: String,
        device: Map<String, String>,
    ): ClaimOutcome = withContext(Dispatchers.IO) {
        val normalized = baseUrl.trim().trimEnd('/')
        val body = buildJsonObject {
            put("proto", 2)
            put("ticket", ticket)
            put("device", buildJsonObject { device.forEach { (name, value) -> put(name, value) } })
        }.toString().toRequestBody(JSON)
        val request = Request.Builder()
            .url(normalized + "/__lan_pair_claim")
            .post(body)
            .build()
        try {
            http.newCall(request).execute().use { response ->
                val text = response.body?.string().orEmpty()
                if (response.code != 200) {
                    val error = parseError(text)
                    return@withContext ClaimOutcome.Rejected(
                        status = response.code,
                        code = error?.code.orEmpty(),
                        message = error?.error?.takeIf { it.isNotBlank() } ?: "HTTP ${response.code}",
                    )
                }
                val info = runCatching { json.decodeFromString(ClaimInfo.serializer(), text) }.getOrNull()
                    ?: return@withContext ClaimOutcome.Rejected(200, "", "登记回包内容异常")
                if (!info.ok || info.instanceId.isBlank()) {
                    return@withContext ClaimOutcome.Rejected(200, "", "电脑没有接受这次免扫码配对")
                }
                ClaimOutcome.Success(normalized, info)
            }
        } catch (error: IOException) {
            ClaimOutcome.NetworkError(error.message ?: "连接失败")
        }
    }

    /** 二维码里的候选按宿主给的顺序展开。 */
    fun targetsOf(payload: PairingPayload): List<DialTarget> {
        val out = mutableListOf<DialTarget>()
        payload.relays.forEach { out += DialTarget(it, RELAY_PAIR_PATH) }
        payload.lanUrls.forEach { out += DialTarget(it, LAN_PAIR_PATH) }
        payload.directUrl.trim().takeIf { it.isNotEmpty() }?.let { out += DialTarget(it, LAN_PAIR_PATH) }
        payload.ipv6Candidates.forEach { out += DialTarget(it, LAN_PAIR_PATH) }
        payload.routes.forEach { route ->
            if (route.transport.equals("http", ignoreCase = true)) out += DialTarget(route.url, LAN_PAIR_PATH)
        }
        return out.map { it.normalized() }
            .filter { it.baseUrl.startsWith("http://", true) || it.baseUrl.startsWith("https://", true) }
            .distinctBy { it.baseUrl + "|" + it.path }
    }

    private fun parseSealed(text: String): String? {
        val obj = runCatching { json.parseToJsonElement(text).jsonObject }.getOrNull() ?: return null
        if (obj["ok"]?.jsonPrimitive?.contentOrNull == "false") return null
        val sealed = obj["sealed"]?.jsonPrimitive?.contentOrNull ?: return null
        return sealed.takeIf { it.isNotBlank() }
    }

    private fun parseError(text: String): ErrorBody? =
        runCatching { json.decodeFromString(ErrorBody.serializer(), text) }.getOrNull()

    companion object {
        const val RELAY_PAIR_PATH = "/api/mobile/v1/pair"
        const val LAN_PAIR_PATH = "/__lan_pair"

        private val JSON = "application/json; charset=utf-8".toMediaType()

        private fun defaultHttp(): OkHttpClient = OkHttpClient.Builder()
            .connectTimeout(6, TimeUnit.SECONDS)
            // 电脑侧策略若是「询问」，要等人点允许，读超时给足。
            .readTimeout(30, TimeUnit.SECONDS)
            .retryOnConnectionFailure(false)
            .build()
    }
}
