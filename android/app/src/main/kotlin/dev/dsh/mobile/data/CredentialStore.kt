package dev.dsh.mobile.data

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import dev.dsh.mobile.core.model.Credentials
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import java.security.KeyStore
import java.util.Base64
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * Persists every paired host's device credential encrypted with one Android
 * Keystore key, plus which host is active.
 *
 * The key never leaves the keystore; the preferences file only holds
 * `iv || ciphertext || tag`. A read that cannot be authenticated clears the
 * vault instead of surfacing half-broken credentials. A single-host blob from
 * older builds is migrated on first read.
 */
class CredentialStore(context: Context) {
    private val prefs = context.getSharedPreferences("dsh-credentials", Context.MODE_PRIVATE)
    private val json = Json { ignoreUnknownKeys = true; explicitNulls = false }

    /** All paired hosts, most recently used first. */
    fun loadAll(): List<Credentials> = readVault().hosts
        .sortedByDescending { it.lastUsedAt }

    /** The host requests currently go to. */
    fun load(): Credentials? {
        val vault = readVault()
        return vault.hosts.firstOrNull { it.deviceId == vault.active }
            ?: vault.hosts.maxByOrNull { it.lastUsedAt }
    }

    /** Insert or replace one host and make it active; returns the stored copy. */
    fun save(credentials: Credentials): Credentials {
        val stored = credentials.copy(lastUsedAt = System.currentTimeMillis())
        val vault = readVault()
        val hosts = vault.hosts.filterNot { it.deviceId == stored.deviceId } + stored
        writeVault(Vault(active = stored.deviceId, hosts = hosts))
        return stored
    }

    /** Switch the active host; null when this device id is unknown. */
    fun activate(deviceId: String): Credentials? {
        val vault = readVault()
        val target = vault.hosts.firstOrNull { it.deviceId == deviceId } ?: return null
        val stored = target.copy(lastUsedAt = System.currentTimeMillis())
        writeVault(Vault(
            active = deviceId,
            hosts = vault.hosts.map { if (it.deviceId == deviceId) stored else it },
        ))
        return stored
    }

    /** Forget one host; returns the next active host, if any. */
    fun remove(deviceId: String): Credentials? {
        val vault = readVault()
        val remaining = vault.hosts.filterNot { it.deviceId == deviceId }
        val next = if (vault.active == deviceId) {
            remaining.maxByOrNull { it.lastUsedAt }
        } else {
            remaining.firstOrNull { it.deviceId == vault.active } ?: remaining.maxByOrNull { it.lastUsedAt }
        }
        writeVault(Vault(active = next?.deviceId, hosts = remaining))
        return next
    }

    /** Rename one host locally; the alias never travels to the Host. */
    fun rename(deviceId: String, alias: String): Credentials? {
        val vault = readVault()
        val target = vault.hosts.firstOrNull { it.deviceId == deviceId } ?: return null
        val stored = target.copy(alias = alias, lastUsedAt = System.currentTimeMillis())
        writeVault(Vault(
            active = vault.active,
            hosts = vault.hosts.map { if (it.deviceId == deviceId) stored else it },
        ))
        return stored
    }

    fun clear() {
        prefs.edit().remove(KEY_VAULT).remove(KEY_LEGACY).apply()
    }

    private fun readVault(): Vault {
        val current = prefs.getString(KEY_VAULT, null)
        if (current != null) {
            return runCatching {
                json.decodeFromString(Vault.serializer(), decrypt(current))
            }.onFailure { clear() }.getOrDefault(Vault())
        }
        val legacy = prefs.getString(KEY_LEGACY, null) ?: return Vault()
        return runCatching {
            val credentials = json.decodeFromString(Credentials.serializer(), decrypt(legacy))
            val migrated = credentials.copy(lastUsedAt = System.currentTimeMillis())
            val vault = Vault(active = migrated.deviceId, hosts = listOf(migrated))
            writeVault(vault)
            prefs.edit().remove(KEY_LEGACY).apply()
            vault
        }.onFailure { clear() }.getOrDefault(Vault())
    }

    private fun writeVault(vault: Vault) {
        prefs.edit().putString(KEY_VAULT, encrypt(json.encodeToString(Vault.serializer(), vault))).apply()
    }

    private fun encrypt(plain: String): String {
        val cipher = Cipher.getInstance(TRANSFORMATION)
        cipher.init(Cipher.ENCRYPT_MODE, key())
        val body = cipher.doFinal(plain.toByteArray(Charsets.UTF_8))
        return Base64.getEncoder().encodeToString(cipher.iv + body)
    }

    private fun decrypt(stored: String): String {
        val bytes = Base64.getDecoder().decode(stored)
        val iv = bytes.copyOfRange(0, IV_BYTES)
        val body = bytes.copyOfRange(IV_BYTES, bytes.size)
        val cipher = Cipher.getInstance(TRANSFORMATION)
        cipher.init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(TAG_BITS, iv))
        return cipher.doFinal(body).toString(Charsets.UTF_8)
    }

    private fun key(): SecretKey {
        val store = KeyStore.getInstance(ANDROID_KEYSTORE).apply { load(null) }
        (store.getEntry(ALIAS, null) as? KeyStore.SecretKeyEntry)?.let { return it.secretKey }
        val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, ANDROID_KEYSTORE)
        generator.init(
            KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build(),
        )
        return generator.generateKey()
    }

    @Serializable
    private data class Vault(
        val active: String? = null,
        val hosts: List<Credentials> = emptyList(),
    )

    private companion object {
        const val ANDROID_KEYSTORE = "AndroidKeyStore"
        const val ALIAS = "dsh-device-credentials"
        const val TRANSFORMATION = "AES/GCM/NoPadding"
        const val KEY_VAULT = "credentials_v2"
        const val KEY_LEGACY = "credentials"
        const val IV_BYTES = 12
        const val TAG_BITS = 128
    }
}
