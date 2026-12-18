package dev.dsh.mobile.engine

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Test

class LocalEngineProtocolTest {
    private fun line(token: String = "t".repeat(43), port: Int = 43123, protocol: Int = 1) =
        """DSH_ENGINE_READY {"type":"dsh-engine-ready","protocol":$protocol,"port":$port,"pid":42,"node":"v24.22.1","launchToken":"$token"}"""

    @Test
    fun `ready line requires protocol port and token`() {
        val parsed = LocalEngineProtocol.parseReadyLine(line(), 43123)
        assertNotNull(parsed)
        assertEquals("t".repeat(43), parsed!!.launchToken)
        assertEquals("v24.22.1", parsed.node)
        assertNull(LocalEngineProtocol.parseReadyLine(line(), 43124))
        assertNull(LocalEngineProtocol.parseReadyLine(line(protocol = 2), 43123))
        assertNull(LocalEngineProtocol.parseReadyLine(line(token = "short"), 43123))
        assertNull(LocalEngineProtocol.parseReadyLine(line(token = "bad token\n"), 43123))
        assertNull(LocalEngineProtocol.parseReadyLine("other", 43123))
        assertNull(LocalEngineProtocol.parseReadyLine("x".repeat(5000), 43123))
    }

    @Test
    fun `error line exposes only safe failure code`() {
        assertEquals("local-config-missing", LocalEngineProtocol.errorCode("""DSH_ENGINE_ERROR {"type":"dsh-engine-error","code":"local-config-missing"}"""))
        assertNull(LocalEngineProtocol.errorCode("""DSH_ENGINE_ERROR {"type":"dsh-engine-error","code":"bad code with spaces"}"""))
        assertNull(LocalEngineProtocol.errorCode("DSH_ENGINE_READY {}"))
    }
}
