package dev.dsh.mobile.core.model

/**
 * Pure line-list rules, shared by the repository and unit tests.
 *
 * A line only answers "how do I reach the host"; the v2 envelope is identical
 * on every line. Persisted lines keep their order (the auto-select priority),
 * host lines are appended read-only, and the active origin is always present.
 */
object Lines {
    const val MAX = 16

    fun sameUrl(a: String, b: String): Boolean = a.trimEnd('/') == b.trimEnd('/')

    /** Old credentials stored a base URL plus fallbacks; make them pair lines. */
    fun migrate(baseUrl: String, altUrls: List<String>): List<Line> =
        (listOf(baseUrl) + altUrls)
            .filter { it.isNotBlank() }
            .distinct()
            .map { Line(url = it, source = "pair") }

    /**
     * Merge persisted and host-published lines.
     *
     * Order is preserved, the same URL appears once (first writer wins), only
     * http lines are usable today, and the active origin is prepended when a
     * host rotation removed it from the list.
     */
    fun merge(saved: List<Line>, baseUrl: String, hostLines: List<Line>): List<Line> {
        val source = saved.ifEmpty { listOf(Line(url = baseUrl, source = "pair")) }
        val merged = ArrayList<Line>()
        val seen = HashSet<String>()
        for (line in source + hostLines) {
            val url = line.url.trimEnd('/')
            if (url.isEmpty() || line.transport != "http") continue
            if (!seen.add(url)) continue
            merged += line.copy(url = url)
        }
        if (merged.none { sameUrl(it.url, baseUrl) }) {
            merged.add(0, Line(url = baseUrl.trimEnd('/'), source = "pair"))
        }
        return merged
    }
}
