package com.hony.dsh.mobile.core.model.pairing

import kotlinx.serialization.json.Json
import java.net.URLDecoder

/** 配对码无法识别时抛出，`message` 直接给用户看。 */
class PairingInviteException(message: String, cause: Throwable? = null) : IllegalArgumentException(message, cause)

/**
 * `dshpair://v1?data=<encodeURIComponent(JSON)>` 的解析。
 *
 * 宿主用 `encodeURIComponent` 拼这一串（空格是 `%20`、非 ASCII 按 UTF-8 逐字节转义），
 * 所以这里用 `URLDecoder` 按 UTF-8 解；`+` 在 `encodeURIComponent` 里一定被转义成 `%2B`，
 * 不会被误当成空格。
 */
object PairingInvite {
    private const val PREFIX = "dshpair://"
    private const val VERSION = "v1"

    private val json = Json {
        ignoreUnknownKeys = true
        isLenient = true
    }

    private val ticketRegex = Regex("^[A-Za-z0-9_-]{43}$")

    fun isValidTicket(ticket: String): Boolean = ticketRegex.matches(ticket)

    /**
     * @throws PairingInviteException 不是配对码 / 版本不认识 / 缺票据（旧二维码）/ 内容不是合法载荷
     */
    fun parse(raw: String): PairingPayload {
        val text = raw.trim()
        if (text.length <= PREFIX.length || !text.startsWith(PREFIX, ignoreCase = true)) {
            throw PairingInviteException("这不是 DSH 配对二维码，请扫电脑面板上那张")
        }
        val rest = text.substring(PREFIX.length)
        val queryStart = rest.indexOf('?')
        if (queryStart < 0) throw PairingInviteException("配对码缺少数据部分")
        val version = rest.substring(0, queryStart).trim('/')
        if (!version.equals(VERSION, ignoreCase = true)) {
            throw PairingInviteException("配对码版本不支持（$version），请升级 App 或重新扫码")
        }

        val data = rest.substring(queryStart + 1)
            .split('&')
            .firstOrNull { it.startsWith("data=") }
            ?.substring("data=".length)
        if (data.isNullOrBlank()) throw PairingInviteException("配对码缺少数据部分")

        val decoded = try {
            URLDecoder.decode(data, "UTF-8")
        } catch (error: Exception) {
            throw PairingInviteException("配对码内容无法解码", error)
        }
        val payload = try {
            json.decodeFromString(PairingPayload.serializer(), decoded)
        } catch (error: Exception) {
            throw PairingInviteException("配对码内容无法解析", error)
        }

        if (payload.instanceId.isBlank()) throw PairingInviteException("配对码里没有电脑标识，请重新扫码")
        if (payload.ticket.isBlank()) {
            throw PairingInviteException("这张二维码是旧版本（没有配对票据），请用电脑面板上当前的二维码")
        }
        if (!isValidTicket(payload.ticket)) throw PairingInviteException("配对票据格式不对，请重新扫码")
        return payload
    }
}
