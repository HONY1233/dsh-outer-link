package com.hony.dsh.mobile.core.model.pairing

import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test
import java.net.URLEncoder

class PairingInviteTest {

    private val ticket = "A".repeat(43)

    /** 与宿主的 `encodeURIComponent(JSON.stringify(payload))` 等价的近似实现。 */
    private fun encodeComponent(text: String): String =
        URLEncoder.encode(text, "UTF-8").replace("+", "%20")

    private fun invite(json: String): String = "dshpair://v1?data=${encodeComponent(json)}"

    @Test
    fun `解析二维码并保留中文与全部地址字段`() {
        val raw = invite(
            """
            {
              "type": "dsh-pair",
              "version": 1,
              "name": "客厅电脑",
              "instanceId": "a1b2c3d4",
              "proto": 2,
              "ticket": "$ticket",
              "relayUrl": "https://relay.example.com",
              "relayUrls": ["https://relay.example.com", "https://backup.example.com"],
              "lanUrls": ["http://192.168.1.5:18787"],
              "directUrl": "https://home.example.com",
              "tcpUrl": "home.example.com:3389",
              "ipv6Candidates": ["http://[240e::1]:18787"],
              "routes": [{"url": "https://zero.example.com", "name": "ZeroNews", "transport": "http"}],
              "extraUnknown": "忽略我"
            }
            """.trimIndent(),
        )

        val payload = PairingInvite.parse(raw)
        assertEquals("客厅电脑", payload.name)
        assertEquals("a1b2c3d4", payload.instanceId)
        assertEquals(ticket, payload.ticket)
        assertEquals(listOf("https://relay.example.com", "https://backup.example.com"), payload.relayUrls)
        assertEquals("ZeroNews", payload.routes.single().name)
    }

    @Test
    fun `旧二维码没有票据时给出明确提示`() {
        val raw = invite("""{"type":"dsh-pair","version":1,"name":"老电脑","instanceId":"a1b2c3d4","code":"123456"}""")
        val error = assertThrows(PairingInviteException::class.java) { PairingInvite.parse(raw) }
        assertTrue(error.message!!.contains("旧版本"))
    }

    @Test
    fun `不认识的方案与版本都被拒绝`() {
        assertThrows(PairingInviteException::class.java) { PairingInvite.parse("https://example.com") }
        assertThrows(PairingInviteException::class.java) {
            PairingInvite.parse("dshpair://v2?data=%7B%7D")
        }
    }

    @Test
    fun `票据格式不对时拒绝`() {
        val raw = invite("""{"instanceId":"a1b2c3d4","ticket":"too-short"}""")
        assertThrows(PairingInviteException::class.java) { PairingInvite.parse(raw) }
    }

    @Test
    fun `拨号顺序按宿主给的数组且去重`() {
        val payload = PairingPayload(
            instanceId = "a1b2c3d4",
            ticket = ticket,
            relayUrl = "https://relay.example.com/",
            lanUrls = listOf("http://192.168.1.5:18787", "https://relay.example.com"),
            directUrl = "https://home.example.com/",
            ipv6Candidates = listOf("http://[240e::1]:18787"),
            routes = listOf(
                PairingRoute(url = "https://zero.example.com/", transport = "http"),
                PairingRoute(url = "zero.example.com:7000", transport = "tcp"),
                PairingRoute(url = "wss://broker.example.com/mqtt", transport = "mqtt"),
            ),
        )
        assertEquals(
            listOf(
                "https://relay.example.com",
                "http://192.168.1.5:18787",
                "https://home.example.com",
                "http://[240e::1]:18787",
                "https://zero.example.com",
            ),
            payload.dialUrls(),
        )
    }
}
