package dev.dsh.mobile.bridge

/**
 * Coalesces bridge state pushes to at most one per [minIntervalMs] while
 * preserving the first state and the latest trailing state.
 *
 * [offer] returns the value to push immediately, or null when it was retained
 * as the pending trailing value. Schedule [flush] after [delayUntilNextMs]
 * (re-checking the remaining delay if an immediate push overtook it) and push
 * a non-null result. Callers drive this from one serialized dispatcher.
 */
internal class StatePushThrottle<T>(private val minIntervalMs: Long = DEFAULT_MIN_INTERVAL_MS) {
    init {
        require(minIntervalMs > 0) { "minIntervalMs must be positive" }
    }

    private var lastPushMs: Long? = null
    private var pending: T? = null

    /** Whether a trailing value is waiting for the next allowed slot. */
    val hasPending: Boolean
        get() = pending != null

    /**
     * Offer one upstream value.
     * @param value state snapshot.
     * @param nowMs monotonic time in milliseconds.
     * @return value to push now, or null when deferred.
     */
    fun offer(value: T, nowMs: Long): T? {
        val last = lastPushMs
        if (last == null || nowMs - last >= minIntervalMs) {
            lastPushMs = nowMs
            pending = null
            return value
        }
        pending = value
        return null
    }

    /**
     * Take the pending value when the interval has elapsed.
     * @param nowMs monotonic time in milliseconds.
     * @return pending value to push, or null when none/not due.
     */
    fun flush(nowMs: Long): T? {
        val value = pending ?: return null
        val last = lastPushMs
        if (last != null && nowMs - last < minIntervalMs) return null
        pending = null
        lastPushMs = nowMs
        return value
    }

    /**
     * Milliseconds until another push is allowed.
     * @param nowMs monotonic time in milliseconds.
     * @return non-negative delay.
     */
    fun delayUntilNextMs(nowMs: Long): Long {
        val last = lastPushMs ?: return 0L
        return (minIntervalMs - (nowMs - last)).coerceAtLeast(0L)
    }

    companion object {
        /** 10 Hz ceiling for full-state bridge pushes. */
        const val DEFAULT_MIN_INTERVAL_MS = 100L
    }
}
