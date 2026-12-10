package com.hony.dsh.mobile.data

import android.content.Context
import androidx.security.crypto.EncryptedSharedPreferences
import androidx.security.crypto.MasterKey
import com.hony.dsh.mobile.core.model.pairing.ComputerBook
import kotlinx.serialization.json.Json

/**
 * 凭据落盘：整本电脑清单（含设备密钥与每设备凭据）作为一份 JSON 存进
 * EncryptedSharedPreferences，由 Android Keystore 里的主密钥加密。
 *
 * 只存一份整本，不按字段拆：读写都是一次原子替换，多电脑切换不会出现半本状态。
 */
class CredentialStore(context: Context) {
    private val json = Json {
        ignoreUnknownKeys = true
        encodeDefaults = true
    }

    private val prefs = run {
        val masterKey = MasterKey.Builder(context)
            .setKeyScheme(MasterKey.KeyScheme.AES256_GCM)
            .build()
        EncryptedSharedPreferences.create(
            context,
            FILE_NAME,
            masterKey,
            EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
            EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM,
        )
    }

    fun load(): ComputerBook {
        val raw = prefs.getString(KEY_BOOK, null) ?: return ComputerBook()
        return runCatching { json.decodeFromString(ComputerBook.serializer(), raw) }
            .getOrElse { ComputerBook() }
    }

    fun save(book: ComputerBook) {
        prefs.edit()
            .putString(KEY_BOOK, json.encodeToString(ComputerBook.serializer(), book))
            .apply()
    }

    private companion object {
        const val FILE_NAME = "dsh_credentials"
        const val KEY_BOOK = "computer_book_v1"
    }
}
