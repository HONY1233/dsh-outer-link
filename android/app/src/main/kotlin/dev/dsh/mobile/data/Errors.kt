package dev.dsh.mobile.data

import dev.dsh.mobile.core.net.ApiException
import dev.dsh.mobile.core.net.TlsPinning
import java.io.EOFException
import java.io.IOException
import java.net.ConnectException
import java.net.SocketTimeoutException
import java.net.UnknownHostException
import javax.net.ssl.SSLException

/** One human sentence plus a next step, never a stack trace. */
fun Throwable.friendly(): String = when (this) {
    is ApiException -> when (code) {
        "unpaired" -> "设备已被撤销，请重新配对"
        "credential-expired" -> "设备凭据已过期，请重新配对"
        "clock-skew" -> "手机与宿主时间相差过大，请校准时间后重试"
        "scope-denied" -> "这台设备没有执行该操作的权限"
        "not-pending" -> "这张卡已经结算了"
        "not-found" -> message
        "rate-limited" -> "请求太频繁，请稍后再试"
        "stale-revision" -> "插件清单已变化，请刷新后重试"
        "capability-disabled" -> "当前宿主版本不支持这项能力"
        else -> message.ifBlank { "宿主拒绝了请求（$code）" }
    }

    is UnknownHostException -> "找不到宿主，请检查地址和网络"
    is ConnectException -> "连不上宿主，请确认 DeepSeek Harness 正在运行"
    is SocketTimeoutException -> "连接超时，请检查网络后重试"
    is SSLException -> if (TlsPinning.isPinFailure(this)) {
        "宿主证书指纹已变化，需重新配对"
    } else {
        "TLS 握手失败，请检查宿主证书"
    }
    is EOFException -> "连接被中断，正在重连"
    is IOException -> "网络中断，请确认宿主仍在运行"
    is IllegalArgumentException -> message ?: "参数不正确"
    else -> message?.takeIf { it.isNotBlank() } ?: "未知错误"
}
