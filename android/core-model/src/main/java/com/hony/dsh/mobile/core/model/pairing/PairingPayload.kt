package com.hony.dsh.mobile.core.model.pairing

import kotlinx.serialization.Serializable

/**
 * 配对二维码里的载荷，对应宿主 `lib/relay/pairing-payload.cjs`。
 *
 * 二维码是一张卡的形状：一张码同时服务新旧 App，所以字段大多是「有就带、没有就空」。
 * 这里把宿主会写的格子都收进来，解析时忽略不认识的字段（往后加字段不用改客户端）。
 *
 * 拨号顺序完全按宿主给的数组来（中转 → 局域网 → 手填直连 → IPv6 → 服务商线路），
 * 不按「看起来更快」自行排序——宿主那边对每条线路的可达性比客户端清楚。
 */
@Serializable
data class PairingRoute(
    val url: String = "",
    val name: String = "",
    /** `http` / `tcp` / `mqtt`；首版只会拨 `http`。 */
    val transport: String = "http",
)

@Serializable
data class PairingPayload(
    val type: String = "dsh-pair",
    val version: Int = 1,
    val name: String = "",
    val instanceId: String = "",
    /** 六位配对码，已停用；保留只为认得出旧码并给出「请重新扫码」的提示。 */
    val code: String = "",
    val proto: Int = 0,
    /** 一次性票据（43 字符 base64url）。配对密钥由它派生，绝不经过中转。 */
    val ticket: String = "",
    val relayUrl: String = "",
    val relayUrls: List<String> = emptyList(),
    val lanUrls: List<String> = emptyList(),
    /** 用户手填的直连地址（穿透域名 / 公网 IP），单独一格。 */
    val directUrl: String = "",
    /** 裸 TCP 直连目标 `host:port`；首版不拨，留给后续版本。 */
    val tcpUrl: String = "",
    val ipv6Candidates: List<String> = emptyList(),
    /** 服务商 / 自建线路清单；其中 `http` 的可以拿来配对，`tcp`/`mqtt` 首版跳过。 */
    val routes: List<PairingRoute> = emptyList(),
) {
    /** 中转地址：数组优先，没有数组就退化到单条（数组恒等时宿主不写数组）。 */
    val relays: List<String>
        get() = (relayUrls + relayUrl).filter { it.isNotBlank() }

    /**
     * 扫码那一刻可以拨的地址，按宿主建议的顺序排列、去重。
     *
     * 只留 `http(s)`：局域网代理、直连、IPv6、服务商隧道都是 HTTP 入口；
     * `tcp` / `mqtt` 需要原生连接，首版不参与扫码配对。
     */
    fun dialUrls(): List<String> = buildList {
        addAll(relays)
        addAll(lanUrls)
        directUrl.takeIf { it.isNotBlank() }?.let { add(it) }
        addAll(ipv6Candidates)
        routes.filter { it.transport.equals("http", ignoreCase = true) }.forEach { add(it.url) }
    }
        .mapNotNull { url ->
            val trimmed = url.trim().trimEnd('/')
            trimmed.takeIf { it.startsWith("http://", ignoreCase = true) || it.startsWith("https://", ignoreCase = true) }
        }
        .distinct()
}
