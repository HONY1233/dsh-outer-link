package com.hony.dsh.mobile.core.net.pairing

import kotlinx.serialization.Serializable

/**
 * 配对回包明文（宿主 `lib/mobile/pairing.js` 的 payload）。
 *
 * 只列客户端真正用的字段；宿主多给的不影响解析。`token` / `cookie` / `deviceCredential`
 * 三样是同一枚每设备凭据，客户端存 `deviceCredential`（缺了就退 `token`）。
 */
@Serializable
data class PairResponse(
    val ok: Boolean = false,
    val proto: Int = 0,
    val instanceId: String = "",
    val token: String = "",
    val cookie: String = "",
    val deviceId: String = "",
    val deviceCredential: String = "",
    val permissions: List<String> = emptyList(),
    val credentialExpiresAt: Long = 0L,
    val serverTime: Long = 0L,
    val historyKey: String = "",
    val hostPlatform: String = "",
    val lanUrls: List<String> = emptyList(),
    val ipv6Candidates: List<String> = emptyList(),
    val directUrl: String = "",
    val tcpUrl: String = "",
    val cloudflareUrl: String = "",
)

/** `GET /api/mobile/v1/health`（公开接口，配对前用来取实例号）。 */
@Serializable
data class HealthInfo(
    val ok: Boolean = false,
    val service: String = "",
    val instanceId: String = "",
    val apiVersion: Int = 0,
)

/** `POST /__lan_pair_claim` 的成功回包；票据不回传。 */
@Serializable
data class ClaimInfo(
    val ok: Boolean = false,
    val proto: Int = 0,
    val name: String = "",
    val instanceId: String = "",
    val claimId: String = "",
    val expiresIn: Int = 0,
    val hostPlatform: String = "",
    val serverTime: Long = 0L,
)

@Serializable
internal data class ErrorBody(
    val ok: Boolean = false,
    val error: String = "",
    val code: String = "",
)

/** 一次扫码配对的结果。 */
sealed interface PairOutcome {
    /** `baseUrl` 是这次真正拨通的那条地址。 */
    data class Success(val baseUrl: String, val response: PairResponse) : PairOutcome

    /** 宿主明确答复的失败（400/401/413/429/503），不必再试别的线路。 */
    data class Rejected(val status: Int, val code: String, val message: String) : PairOutcome

    /** 所有候选都拨不通。 */
    data class NetworkError(val message: String) : PairOutcome

    /** 拨通了但回包不符合协议（不是信封 / 解不开 / 内容不对）。 */
    data class ProtocolError(val message: String) : PairOutcome
}

/** 零接触配对第一步（登记票据）的结果。 */
sealed interface ClaimOutcome {
    data class Success(val baseUrl: String, val info: ClaimInfo) : ClaimOutcome
    data class Rejected(val status: Int, val code: String, val message: String) : ClaimOutcome
    data class NetworkError(val message: String) : ClaimOutcome
}

/** 状态探测结果。 */
sealed interface StatusResult {
    data class Ok(val url: String) : StatusResult
    /** 401：设备被解绑 / 过期 / 凭据无效，`code` 区分原因。 */
    data class Unauthorized(val code: String, val message: String) : StatusResult
    data class Unreachable(val reason: String) : StatusResult
}

/** 一条拨号候选：地址 + 该入口上的配对路径。 */
data class DialTarget(val baseUrl: String, val path: String) {
    fun normalized(): DialTarget = DialTarget(baseUrl.trim().trimEnd('/'), path)
}
