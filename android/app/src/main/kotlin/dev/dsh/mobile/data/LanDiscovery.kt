package dev.dsh.mobile.data

import android.content.Context
import android.net.nsd.NsdManager
import android.net.nsd.NsdServiceInfo
import android.net.wifi.WifiManager
import android.os.Handler
import android.os.Looper

/**
 * Browses for v2 gateways published over DNS-SD.
 *
 * Discovery only fills in a base URL. It deliberately does not pair: the
 * pairing ticket still has to arrive over the trusted QR/paste channel. The
 * legacy `_dsh-mobile._tcp` service belongs to the upstream 0.5.x plugin and
 * is a different protocol, so we browse `_dsh-v2._tcp` instead.
 */
class LanDiscovery(
    context: Context,
    private val serviceType: String = SERVICE_TYPE,
) {
    data class Host(
        val serviceName: String,
        val name: String,
        val host: String,
        val port: Int,
        val instanceId: String?,
        val path: String?,
    ) {
        val baseUrl: String
            get() = if (host.contains(':')) "http://[$host]:$port" else "http://$host:$port"
    }

    private val appContext = context.applicationContext
    private val nsd = appContext.getSystemService(Context.NSD_SERVICE) as? NsdManager
    private val wifi = appContext.getSystemService(Context.WIFI_SERVICE) as? WifiManager
    private val main = Handler(Looper.getMainLooper())
    private val hosts = LinkedHashMap<String, Host>()
    private val pending = ArrayDeque<NsdServiceInfo>()
    private var resolving = false
    private var listener: NsdManager.DiscoveryListener? = null
    private var multicastLock: WifiManager.MulticastLock? = null
    private var onUpdate: ((List<Host>) -> Unit)? = null
    private var onError: ((String) -> Unit)? = null
    private var generation = 0

    /** Start browsing; replaces any earlier session. Callbacks run on the main thread. */
    fun start(onUpdate: (List<Host>) -> Unit, onError: (String) -> Unit) {
        stop()
        val nsd = nsd ?: run {
            onError("这台设备不支持局域网发现，请改用扫码或手填地址")
            return
        }
        val own = ++generation
        this.onUpdate = onUpdate
        this.onError = onError
        hosts.clear()
        pending.clear()
        resolving = false
        acquireMulticastLock()

        val discovery = object : NsdManager.DiscoveryListener {
            override fun onDiscoveryStarted(serviceType: String) = Unit

            override fun onDiscoveryStopped(serviceType: String) {
                if (own == generation) main.post { finish(own) }
            }

            override fun onStartDiscoveryFailed(serviceType: String, errorCode: Int) {
                if (own != generation) return
                main.post {
                    if (own != generation) return@post
                    stop()
                    onError("局域网发现启动失败（错误码 $errorCode）")
                }
            }

            override fun onStopDiscoveryFailed(serviceType: String, errorCode: Int) = Unit

            override fun onServiceFound(serviceInfo: NsdServiceInfo) {
                if (own != generation) return
                if (serviceInfo.serviceType.trimEnd('.').equals(serviceType.trimEnd('.'), ignoreCase = true)) {
                    main.post { if (own == generation) enqueue(serviceInfo, own) }
                }
            }

            override fun onServiceLost(serviceInfo: NsdServiceInfo) {
                if (own != generation) return
                main.post {
                    if (own != generation) return@post
                    if (hosts.remove(serviceInfo.serviceName) != null) emit()
                }
            }
        }
        listener = discovery
        try {
            nsd.discoverServices(serviceType, NsdManager.PROTOCOL_DNS_SD, discovery)
        } catch (error: Exception) {
            listener = null
            finish(own)
            onError(error.message ?: "局域网发现启动失败")
        }
    }

    /** Stop browsing and drop any partial results. Safe to call repeatedly. */
    fun stop() {
        generation++
        val current = listener
        listener = null
        current?.let { runCatching { nsd?.stopServiceDiscovery(it) } }
        pending.clear()
        resolving = false
        hosts.clear()
        onUpdate = null
        onError = null
        releaseMulticastLock()
    }

    private fun finish(own: Int) {
        if (own != generation) return
        listener = null
        pending.clear()
        resolving = false
        releaseMulticastLock()
    }

    private fun enqueue(info: NsdServiceInfo, own: Int) {
        if (own != generation) return
        pending.addLast(info)
        resolveNext(own)
    }

    private fun resolveNext(own: Int) {
        if (own != generation || resolving) return
        val info = pending.removeFirstOrNull() ?: return
        val nsd = nsd ?: return
        resolving = true
        try {
            nsd.resolveService(info, object : NsdManager.ResolveListener {
                override fun onResolveFailed(serviceInfo: NsdServiceInfo, errorCode: Int) {
                    main.post {
                        if (own != generation) return@post
                        resolving = false
                        resolveNext(own)
                    }
                }

                override fun onServiceResolved(serviceInfo: NsdServiceInfo) {
                    main.post {
                        if (own != generation) return@post
                        resolving = false
                        publish(serviceInfo)
                        resolveNext(own)
                    }
                }
            })
        } catch (error: Exception) {
            if (own == generation) {
                resolving = false
                resolveNext(own)
            }
        }
    }

    private fun publish(info: NsdServiceInfo) {
        val address = info.host?.hostAddress?.substringBefore('%') ?: return
        if (info.port !in 1..65535) return
        val attributes = info.attributes.orEmpty()
        fun text(key: String): String? = attributes[key]
            ?.toString(Charsets.UTF_8)
            ?.trim()
            ?.takeIf { it.isNotEmpty() }

        // A v2 host must say so; skip legacy or unrelated advertisements.
        if (text("proto") != "2") return
        val host = Host(
            serviceName = info.serviceName,
            name = text("name") ?: info.serviceName.substringBefore(" ("),
            host = address,
            port = info.port,
            instanceId = text("instance"),
            path = text("path"),
        )
        hosts[host.serviceName] = host
        emit()
    }

    private fun emit() {
        onUpdate?.invoke(hosts.values.sortedWith(compareBy({ it.name }, { it.baseUrl })))
    }

    private fun acquireMulticastLock() {
        multicastLock = runCatching {
            wifi?.createMulticastLock("dsh-lan-discovery")?.apply {
                setReferenceCounted(false)
                acquire()
            }
        }.getOrNull()
    }

    private fun releaseMulticastLock() {
        runCatching { multicastLock?.release() }
        multicastLock = null
    }

    companion object {
        /** Must match the host plugin's `discovery.serviceType`. */
        const val SERVICE_TYPE = "_dsh-v2._tcp"
    }
}
