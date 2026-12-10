package com.hony.dsh.mobile.data

import android.content.Context
import android.net.nsd.NsdManager
import android.net.nsd.NsdServiceInfo
import android.os.Handler
import android.os.Looper

/**
 * 局域网发现：在 `_dsh-mobile._tcp` 上找支持零接触配对的电脑。
 *
 * 广播里没有实例号（那是身份，不能公开广播），只拿电脑名与 `zt` 标记；
 * 实例号在配对时由 `/health` 或登记回包给出。
 *
 * mDNS 在很多路由器 / 省电策略下并不可靠，失败只降级（提示手填地址），不阻塞扫码。
 */
class LanDiscovery(context: Context) {
    private val nsdManager = context.applicationContext
        .getSystemService(Context.NSD_SERVICE) as? NsdManager
    private val mainHandler = Handler(Looper.getMainLooper())
    private val resolving = mutableSetOf<String>()
    private var listener: NsdManager.DiscoveryListener? = null

    data class Found(
        val name: String,
        val host: String,
        val port: Int,
        val supportsZeroTouch: Boolean,
    ) {
        val baseUrl: String
            get() = if (host.contains(':')) "http://[$host]:$port" else "http://$host:$port"
    }

    fun start(onFound: (Found) -> Unit, onError: (String) -> Unit) {
        val nsd = nsdManager ?: run {
            onError("这台手机不支持局域网发现，请改用扫码或手填地址")
            return
        }
        stop()
        val discovery = object : NsdManager.DiscoveryListener {
            override fun onDiscoveryStarted(serviceType: String) = Unit
            override fun onDiscoveryStopped(serviceType: String) = Unit
            override fun onStartDiscoveryFailed(serviceType: String, errorCode: Int) {
                stop()
                mainHandler.post { onError("局域网发现启动失败（错误码 $errorCode）") }
            }

            override fun onStopDiscoveryFailed(serviceType: String, errorCode: Int) = Unit
            override fun onServiceLost(serviceInfo: NsdServiceInfo) = Unit

            override fun onServiceFound(serviceInfo: NsdServiceInfo) {
                if (serviceInfo.serviceType.trimEnd('.') != SERVICE_TYPE) return
                resolve(nsd, serviceInfo, onFound)
            }
        }
        listener = discovery
        try {
            nsd.discoverServices(SERVICE_TYPE, NsdManager.PROTOCOL_DNS_SD, discovery)
        } catch (error: Exception) {
            listener = null
            onError(error.message ?: "局域网发现启动失败")
        }
    }

    fun stop() {
        val current = listener ?: return
        listener = null
        runCatching { nsdManager?.stopServiceDiscovery(current) }
        synchronized(resolving) { resolving.clear() }
    }

    private fun resolve(nsd: NsdManager, info: NsdServiceInfo, onFound: (Found) -> Unit) {
        val key = info.serviceName
        synchronized(resolving) {
            if (!resolving.add(key)) return
        }
        try {
            nsd.resolveService(info, object : NsdManager.ResolveListener {
                override fun onResolveFailed(serviceInfo: NsdServiceInfo, errorCode: Int) {
                    synchronized(resolving) { resolving.remove(key) }
                }

                override fun onServiceResolved(serviceInfo: NsdServiceInfo) {
                    synchronized(resolving) { resolving.remove(key) }
                    val host = serviceInfo.host?.hostAddress ?: return
                    val attributes = serviceInfo.attributes ?: emptyMap()
                    val zeroTouch = attributes["zt"]?.toString(Charsets.UTF_8) == "1"
                    val name = attributes["n"]?.toString(Charsets.UTF_8)?.takeIf { it.isNotBlank() }
                        ?: serviceInfo.serviceName
                    val found = Found(name, host, serviceInfo.port, zeroTouch)
                    mainHandler.post { onFound(found) }
                }
            })
        } catch (error: Exception) {
            synchronized(resolving) { resolving.remove(key) }
        }
    }

    companion object {
        const val SERVICE_TYPE = "_dsh-mobile._tcp"
    }
}
