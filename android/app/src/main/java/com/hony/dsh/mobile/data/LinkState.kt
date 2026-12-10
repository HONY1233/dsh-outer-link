package com.hony.dsh.mobile.data

/** 与电脑之间的连接状态，供界面显示「连接中 n/m · 已连接 · 离线」。 */
sealed interface LinkState {
    data class Connecting(val attempt: Int, val total: Int) : LinkState
    data object Connected : LinkState
    data class Offline(val reason: String) : LinkState
}
