package dev.dsh.mobile.ui

import java.net.URI
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class WebPanelPolicyTest {
    private fun uri(raw: String): URI = URI(raw)

    @Test
    fun `only http and https origins are accepted`() {
        assertTrue(WebPanelPolicy.isValid("https://dsh.example.com"))
        assertTrue(WebPanelPolicy.isValid("http://192.168.1.7:3090"))
        assertTrue(WebPanelPolicy.isValid("http://127.0.0.1:3090"))
        assertFalse(WebPanelPolicy.isValid(""))
        assertFalse(WebPanelPolicy.isValid("dsh.example.com"))
        assertFalse(WebPanelPolicy.isValid("file:///etc/passwd"))
        assertFalse(WebPanelPolicy.isValid("javascript:alert(1)"))
    }

    @Test
    fun `navigation is confined to the configured origin`() {
        val origin = uri("https://dsh.example.com/app")
        assertTrue(WebPanelPolicy.sameOrigin(origin, uri("https://dsh.example.com/other?x=1")))
        assertTrue(WebPanelPolicy.sameOrigin(origin, uri("https://DSH.example.com")))
        assertFalse(WebPanelPolicy.sameOrigin(origin, uri("http://dsh.example.com/app")))
        assertFalse(WebPanelPolicy.sameOrigin(origin, uri("https://evil.example.com/")))
        assertFalse(WebPanelPolicy.sameOrigin(origin, uri("https://dsh.example.com:8443/")))
    }

    @Test
    fun `default ports are the same origin`() {
        assertTrue(
            WebPanelPolicy.sameOrigin(
                uri("https://dsh.example.com/app"),
                uri("https://dsh.example.com:443/app"),
            ),
        )
        assertTrue(
            WebPanelPolicy.sameOrigin(
                uri("http://dsh.example.com/app"),
                uri("http://dsh.example.com:80/app"),
            ),
        )
    }

    @Test
    fun `cleartext warning only excludes loopback`() {
        assertTrue(WebPanelPolicy.isCleartext("http://192.168.1.7:3090"))
        assertFalse(WebPanelPolicy.isCleartext("https://dsh.example.com"))
        assertTrue(WebPanelPolicy.isLoopback(uri("http://127.0.0.1:3090")))
        assertTrue(WebPanelPolicy.isLoopback(uri("http://localhost:3090")))
        assertFalse(WebPanelPolicy.isLoopback(uri("http://192.168.1.7:3090")))
    }
}
