package com.hony.dsh.mobile.core.net.pairing

import com.hony.dsh.mobile.core.model.pairing.PairingInvite
import com.hony.dsh.mobile.core.net.DshClient
import com.hony.dsh.mobile.core.net.session.MobileApi
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Test

/**
 * 真实宿主联调：用一张真二维码完成配对，再用签发的凭据跑只读接口。
 *
 * 默认跳过（CI 不依赖任何宿主）；设置 `DSH_LIVE_INVITE` 为二维码原文才会执行。
 */
class LivePairingTest {

    @Test
    fun `真实宿主配对与只读接口`(): Unit = runBlocking {
        val raw = System.getenv("DSH_LIVE_INVITE").orEmpty()
        assumeTrue("未设置 DSH_LIVE_INVITE，跳过真实宿主联调", raw.isNotBlank())

        val payload = PairingInvite.parse(raw)
        println("live: host=${payload.name} instance=${payload.instanceId}")
        val identity = DeviceIdentity.generate()
        val outcome = PairingClient().pair(
            payload = payload,
            identity = identity,
            device = mapOf("name" to "JVM 联调", "platform" to "jvm", "model" to "live-test"),
        )
        when (outcome) {
            is PairOutcome.Success -> println("live: pair=ok baseUrl=${outcome.baseUrl}")
            else -> println("live: pair=$outcome")
        }
        assertTrue("配对失败：$outcome", outcome is PairOutcome.Success)

        val success = outcome as PairOutcome.Success
        val response = success.response
        val credential = response.deviceCredential.ifBlank { response.token }
        assertTrue("配对回包没有设备凭据", credential.isNotBlank())
        println("live: baseUrl=${success.baseUrl} deviceId=${response.deviceId} lanUrls=${response.lanUrls.size}")

        val client = DshClient(
            baseUrl = success.baseUrl,
            keyId = identity.keyId,
            deviceKey = identity.deviceKey,
            credential = credential,
            instanceId = payload.instanceId,
            deviceId = response.deviceId,
        )
        val status = client.get("/api/mobile/v1/status")
        println("live: status=${status.code} body=${status.text.take(180)}")
        assertTrue("status 未通过：${status.code}", status.isSuccessful)

        val api = MobileApi(client)
        val sessions = api.sessions()
        println("live: sessions=${sessions.size}")
        sessions.firstOrNull()?.let { row ->
            val summary = api.session(row.sessionId)
            val page = api.messages(row.sessionId, limit = 20)
            println(
                "live: session=${row.sessionId} title=${row.title.take(40)} " +
                    "lastSeq=${summary.lastSeq} messages=${page.items.size} hasMore=${page.hasMore}",
            )
        }

        val revoked = client.post("/api/mobile/v1/device-credential/revoke", "{}")
        println("live: revoke=${revoked.code} ${revoked.text.take(120)}")
        Unit
    }
}
