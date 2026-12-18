package dev.dsh.mobile

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import dev.dsh.mobile.core.model.Credentials
import dev.dsh.mobile.data.CredentialStore
import kotlinx.serialization.json.Json
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File
import java.security.KeyStore
import java.util.Base64
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.spec.GCMParameterSpec

@RunWith(AndroidJUnit4::class)
class CredentialStoreTest {
    private val json = Json { explicitNulls = false }
    private lateinit var context: Context
    private lateinit var prefs: android.content.SharedPreferences

    @Before
    fun setUp() {
        context = InstrumentationRegistry.getInstrumentation().targetContext
        prefs = context.getSharedPreferences("dsh-credentials", Context.MODE_PRIVATE)
        prefs.edit().clear().commit()
    }

    @After
    fun tearDown() {
        prefs.edit().clear().commit()
    }

    private fun credentials(id: String, baseUrl: String, pin: String? = null) = Credentials(
        baseUrl = baseUrl,
        instanceId = "inst-$id",
        instanceName = "Host $id",
        deviceId = id,
        credential = "secret-credential-$id",
        deviceKey = "secret-device-key-$id",
        keyId = "key-$id",
        tlsPin = pin,
    )

    private fun keystoreKey(): javax.crypto.SecretKey {
        val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (store.getEntry("dsh-device-credentials", null) as? KeyStore.SecretKeyEntry)?.let { return it.secretKey }
        val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
        generator.init(
            KeyGenParameterSpec.Builder(
                "dsh-device-credentials",
                KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT,
            )
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build(),
        )
        return generator.generateKey()
    }

    private fun encryptWithKeystore(plain: String): String {
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, keystoreKey())
        val body = cipher.doFinal(plain.toByteArray(Charsets.UTF_8))
        return Base64.getEncoder().encodeToString(cipher.iv + body)
    }

    @Test
    fun keystoreVaultEncryptsAllHostSecretsAndSwitchesActiveHost() {
        val store = CredentialStore(context)
        val pin = "sha256/AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA="
        val first = store.save(credentials("dev1", "https://first.example.test", pin))
        val second = store.save(credentials("dev2", "https://second.example.test"))
        assertEquals("dev2", second.deviceId)
        assertEquals("dev2", store.load()?.deviceId)

        val all = store.loadAll()
        assertEquals(listOf("dev2", "dev1"), all.map { it.deviceId })
        assertEquals(pin, all.first { it.deviceId == "dev1" }.tlsPin)
        assertEquals("secret-credential-dev1", all.first { it.deviceId == "dev1" }.credential)
        assertEquals("secret-device-key-dev2", all.first { it.deviceId == "dev2" }.deviceKey)
        assertEquals("dev1", store.activate("dev1")?.deviceId)
        assertEquals("dev1", store.load()?.deviceId)
        assertEquals("Renamed", store.rename("dev1", "Renamed")?.alias)
        assertEquals("Renamed", store.load()?.alias)
        assertEquals("dev2", store.remove("dev1")?.deviceId)

        val raw = prefs.all.values.joinToString("\n") { it.toString() }
        for (secret in listOf(
            "secret-credential-dev1",
            "secret-device-key-dev1",
            pin,
            "secret-credential-dev2",
            "secret-device-key-dev2",
            "https://first.example.test",
        )) {
            assertFalse("secret leaked into preferences: $secret", raw.contains(secret))
        }
        val xml = File(context.dataDir, "shared_prefs/dsh-credentials.xml")
        if (xml.isFile) {
            val text = xml.readText(Charsets.UTF_8)
            assertFalse(text.contains("secret-credential-dev1"))
            assertFalse(text.contains("secret-device-key-dev2"))
            assertFalse(text.contains(pin))
        }
        assertEquals(first.deviceId, "dev1")
    }

    @Test
    fun legacySingleHostBlobMigratesIntoEncryptedMultiHostVault() {
        val legacy = credentials("legacy", "https://legacy.example.test", "sha256/BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB=")
        val blob = encryptWithKeystore(json.encodeToString(Credentials.serializer(), legacy))
        prefs.edit().putString("credentials", blob).commit()

        val store = CredentialStore(context)
        val loaded = store.load()
        assertEquals("legacy", loaded?.deviceId)
        assertEquals("secret-device-key-legacy", loaded?.deviceKey)
        assertEquals("sha256/BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB=", loaded?.tlsPin)
        assertNull(prefs.getString("credentials", null))
        assertTrue(prefs.getString("credentials_v2", null)?.isNotBlank() == true)
        assertFalse(prefs.getString("credentials_v2", "").orEmpty().contains("secret-credential-legacy"))
    }

    @Test
    fun corruptedVaultFailsClosedWithoutReturningPartialCredentials() {
        prefs.edit().putString("credentials_v2", "not-a-valid-vault").commit()
        val store = CredentialStore(context)
        assertTrue(store.loadAll().isEmpty())
        assertNull(store.load())
        assertNull(prefs.getString("credentials_v2", null))
    }
}
