package dev.dsh.mobile

import android.content.Context
import android.net.nsd.NsdManager
import android.net.nsd.NsdServiceInfo
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import dev.dsh.mobile.data.LanDiscovery
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicReference

/**
 * Registers a v1-shaped service with Android's own NSD stack and verifies the
 * app's browser resolves it. This exercises TXT filtering and URL assembly
 * without needing a second machine on the LAN.
 */
@RunWith(AndroidJUnit4::class)
class LanDiscoveryTest {
    @Test
    fun formatsIpv6BaseUrl() {
        val host = LanDiscovery.Host("svc", "Host", "fd00::20", 3090, null, null)
        assertEquals("http://[fd00::20]:3090", host.baseUrl)
    }

    @Test
    fun discoversV1Host() {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val nsd = context.getSystemService(Context.NSD_SERVICE) as NsdManager
        val serviceType = "_dsh-v1-test._tcp"
        val serviceName = "DSH Test ${System.currentTimeMillis()}"
        val registered = CountDownLatch(1)
        val registeredName = AtomicReference<String>()
        val registrationError = AtomicReference<Int>()
        val registration = object : NsdManager.RegistrationListener {
            override fun onServiceRegistered(info: NsdServiceInfo) {
                registeredName.set(info.serviceName)
                registered.countDown()
            }
            override fun onRegistrationFailed(info: NsdServiceInfo, errorCode: Int) {
                registrationError.set(errorCode)
                registered.countDown()
            }
            override fun onServiceUnregistered(info: NsdServiceInfo) = Unit
            override fun onUnregistrationFailed(info: NsdServiceInfo, errorCode: Int) = Unit
        }
        val info = NsdServiceInfo().apply {
            this.serviceName = serviceName
            this.serviceType = serviceType
            port = 39090
            setAttribute("proto", "1")
            setAttribute("instance", "test1")
            setAttribute("name", "Test Host")
            setAttribute("path", "/api/mobile/v1")
        }
        val instrumentation = InstrumentationRegistry.getInstrumentation()
        instrumentation.runOnMainSync {
            nsd.registerService(info, NsdManager.PROTOCOL_DNS_SD, registration)
        }
        try {
            assertTrue("service registration timed out", registered.await(15, TimeUnit.SECONDS))
            val actualName = registeredName.get()
                ?: error("registration failed with code ${registrationError.get()}")

            val discovery = LanDiscovery(context, serviceType)
            val found = CountDownLatch(1)
            val host = AtomicReference<LanDiscovery.Host>()
            instrumentation.runOnMainSync {
                discovery.start(
                    onUpdate = { hosts ->
                        hosts.firstOrNull { it.serviceName == actualName }?.let {
                            host.set(it)
                            found.countDown()
                        }
                    },
                    onError = { error ->
                        host.set(LanDiscovery.Host("error", error, "", 0, null, null))
                        found.countDown()
                    },
                )
            }
            try {
                assertTrue("LAN discovery did not find the registered service", found.await(20, TimeUnit.SECONDS))
                val resolved = host.get()!!
                assertTrue("discovery error: ${resolved.name}", resolved.port != 0)
                assertEquals("test1", resolved.instanceId)
                assertEquals("Test Host", resolved.name)
                assertEquals(39090, resolved.port)
                assertEquals("/api/mobile/v1", resolved.path)
                assertTrue(resolved.host.isNotBlank())
                assertTrue(resolved.baseUrl.startsWith("http://"))
                assertTrue(resolved.baseUrl.endsWith(":39090"))
            } finally {
                instrumentation.runOnMainSync { discovery.stop() }
            }
        } finally {
            instrumentation.runOnMainSync { runCatching { nsd.unregisterService(registration) } }
        }
    }
}
