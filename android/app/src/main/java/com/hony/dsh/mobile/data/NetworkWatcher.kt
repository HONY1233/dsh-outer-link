package com.hony.dsh.mobile.data

import android.content.Context
import android.net.ConnectivityManager
import android.net.Network

/**
 * 默认网络变化监听：切换 Wi-Fi / 蜂窝时立即回调，让会话流主动重连，不必等读超时。
 *
 * 注册后系统会立刻回报一次当前网络，那一次只是「现状」，不当成切换。
 */
class NetworkWatcher(context: Context) {
    private val manager = context.applicationContext
        .getSystemService(ConnectivityManager::class.java)
    private var callback: ConnectivityManager.NetworkCallback? = null

    fun start(onChange: () -> Unit) {
        stop()
        val watcher = object : ConnectivityManager.NetworkCallback() {
            private var initial = true

            override fun onAvailable(network: Network) {
                if (initial) {
                    initial = false
                    return
                }
                onChange()
            }
        }
        runCatching { manager?.registerDefaultNetworkCallback(watcher) }
        callback = watcher
    }

    fun stop() {
        val current = callback ?: return
        callback = null
        runCatching { manager?.unregisterNetworkCallback(current) }
    }
}
