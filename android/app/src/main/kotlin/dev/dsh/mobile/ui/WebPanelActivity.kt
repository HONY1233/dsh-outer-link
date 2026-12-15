package dev.dsh.mobile.ui

import android.annotation.SuppressLint
import android.app.Activity
import android.graphics.Color
import android.os.Bundle
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.webkit.CookieManager
import android.webkit.PermissionRequest
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebStorage
import android.webkit.WebView
import android.webkit.WebViewClient
import android.webkit.WebViewDatabase
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.TextView
import android.widget.Toast
import java.net.URI

/**
 * Experimental, owner-configured viewer for the desktop Web UI.
 *
 * DeepSeek Harness has no per-panel URL, so this shows the whole console and the owner logs
 * in inside the WebView. Device credentials never enter the page, there is no
 * JS bridge, navigation is confined to the configured origin, and leaving the
 * screen drops cookies, storage and cache.
 */
class WebPanelActivity : Activity() {
    private lateinit var web: WebView
    private lateinit var progress: ProgressBar
    private lateinit var error: TextView
    private lateinit var title: TextView
    private lateinit var origin: URI

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val url = intent.getStringExtra(EXTRA_URL).orEmpty()
        if (!WebPanelPolicy.isValid(url)) {
            Toast.makeText(this, "Web UI 地址无效", Toast.LENGTH_SHORT).show()
            finish()
            return
        }
        origin = URI(url)
        setContentView(buildLayout())
        web.loadUrl(url)
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun buildLayout(): View {
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(BG)
        }

        val bar = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(8), dp(6), dp(8), dp(6))
        }
        val back = action("返回") { finish() }
        bar.addView(back)
        title = TextView(this).apply {
            text = origin.host ?: "电脑 Web 面板"
            setTextColor(TEXT)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 15f)
            maxLines = 1
            ellipsize = android.text.TextUtils.TruncateAt.END
            setPadding(dp(8), 0, dp(8), 0)
        }
        bar.addView(title, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        bar.addView(
            action("刷新") {
                hideError()
                web.reload()
            },
        )
        bar.addView(
            action("清除登录") {
                clearSession()
                hideError()
                web.loadUrl(origin.toString())
            },
        )
        root.addView(bar)

        if (WebPanelPolicy.isCleartext(origin.toString()) && !WebPanelPolicy.isLoopback(origin)) {
            root.addView(
                TextView(this).apply {
                    text = "明文 HTTP 地址，仅建议在可信局域网或 tailnet 中使用。"
                    setTextColor(WARNING)
                    setTextSize(TypedValue.COMPLEX_UNIT_SP, 11f)
                    setPadding(dp(12), dp(2), dp(12), dp(4))
                },
            )
        }

        progress = ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal).apply {
            isIndeterminate = false
            max = 100
        }
        root.addView(progress, LinearLayout.LayoutParams.MATCH_PARENT, dp(2))

        error = TextView(this).apply {
            visibility = View.GONE
            setTextColor(WARNING)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 11f)
            setPadding(dp(12), dp(6), dp(12), dp(6))
        }
        root.addView(error)

        web = WebView(this)
        harden(web)
        root.addView(web, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, 0, 1f))
        return root
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun harden(web: WebView) {
        with(web.settings) {
            javaScriptEnabled = true
            domStorageEnabled = true
            databaseEnabled = false
            allowFileAccess = false
            allowContentAccess = false
            javaScriptCanOpenWindowsAutomatically = false
            setSupportMultipleWindows(false)
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            mediaPlaybackRequiresUserGesture = true
            setGeolocationEnabled(false)
            cacheMode = WebSettings.LOAD_DEFAULT
        }
        CookieManager.getInstance().apply {
            setAcceptCookie(true)
            setAcceptThirdPartyCookies(web, false)
        }
        web.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(
                view: WebView,
                request: WebResourceRequest,
            ): Boolean {
                // Leaving the configured origin (or any non-http scheme) is
                // blocked rather than loaded with the owner's session.
                val target = runCatching { URI(request.url.toString()) }.getOrNull()
                    ?: return true
                return !WebPanelPolicy.sameOrigin(origin, target)
            }

            override fun onPageFinished(view: WebView, url: String) {
                progress.visibility = View.GONE
            }

            override fun onReceivedError(
                view: WebView,
                request: WebResourceRequest,
                errorDescription: WebResourceError,
            ) {
                if (!request.isForMainFrame) return
                progress.visibility = View.GONE
                error.text = errorDescription.description?.takeIf { it.isNotBlank() }
                    ?: "页面加载失败"
                error.visibility = View.VISIBLE
            }
        }
        web.webChromeClient = object : WebChromeClient() {
            override fun onProgressChanged(view: WebView, newProgress: Int) {
                progress.progress = newProgress
                progress.visibility = if (newProgress >= 100) View.GONE else View.VISIBLE
            }

            override fun onPermissionRequest(request: PermissionRequest) {
                // The console does not need camera, microphone or notifications.
                request.deny()
            }
        }
        // No download path: files are opened from the native deliverables panel.
        web.setDownloadListener { _, _, _, _, _ -> }
    }

    private fun hideError() {
        error.visibility = View.GONE
    }

    private fun clearSession() {
        CookieManager.getInstance().removeAllCookies(null)
        CookieManager.getInstance().flush()
        WebStorage.getInstance().deleteAllData()
        runCatching {
            WebViewDatabase.getInstance(this).clearFormData()
            WebViewDatabase.getInstance(this).clearHttpAuthUsernamePassword()
        }
        web.clearCache(true)
        web.clearFormData()
        web.clearHistory()
    }

    private fun action(label: String, onClick: () -> Unit): TextView =
        TextView(this).apply {
            text = label
            setTextColor(PRIMARY)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
            setPadding(dp(10), dp(8), dp(10), dp(8))
            setOnClickListener { onClick() }
        }

    private fun dp(value: Int): Int =
        (value * resources.displayMetrics.density).toInt()

    @Suppress("DEPRECATION")
    override fun onBackPressed() {
        if (::web.isInitialized && web.canGoBack()) {
            web.goBack()
            return
        }
        super.onBackPressed()
    }

    override fun onPause() {
        if (::web.isInitialized) web.onPause()
        super.onPause()
    }

    override fun onResume() {
        super.onResume()
        if (::web.isInitialized) web.onResume()
    }

    override fun onDestroy() {
        if (::web.isInitialized) {
            clearSession()
            web.destroy()
        }
        super.onDestroy()
    }

    companion object {
        const val EXTRA_URL = "url"

        private val BG = Color.rgb(15, 18, 23)
        private val TEXT = Color.rgb(230, 237, 247)
        private val PRIMARY = Color.rgb(156, 196, 255)
        private val WARNING = Color.rgb(240, 198, 116)
    }
}
