package dev.jini.app

import android.content.Context
import android.content.SharedPreferences
import androidx.security.crypto.EncryptedSharedPreferences
import androidx.security.crypto.MasterKey

class Prefs(ctx: Context) {
    private val app = ctx.applicationContext
    private val p = app.getSharedPreferences("jini", Context.MODE_PRIVATE)

    private val secure: SharedPreferences by lazy {
        val key = MasterKey.Builder(app).setKeyScheme(MasterKey.KeyScheme.AES256_GCM).build()
        EncryptedSharedPreferences.create(
            app,
            "jini_secure",
            key,
            EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
            EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM
        )
    }

    var coreUrl: String
        get() = p.getString("coreUrl", "") ?: ""
        set(v) = p.edit().putString("coreUrl", v).apply()

    var token: String
        get() = p.getString("token", "") ?: ""
        set(v) = p.edit().putString("token", v).apply()

    var speak: Boolean
        get() = p.getBoolean("speak", true)
        set(v) = p.edit().putBoolean("speak", v).apply()

    var useRelay: Boolean
        get() = p.getBoolean("useRelay", false)
        set(v) = p.edit().putBoolean("useRelay", v).apply()

    fun loadPairing(): PairedDesktop? = try {
        secure.getString("pairing", null)?.let { Protocol.json.decodeFromString(PairedDesktop.serializer(), it) }
    } catch (e: Exception) {
        null
    }

    fun savePairing(v: PairedDesktop?): Boolean = try {
        val ed = secure.edit()
        if (v == null) ed.remove("pairing") else ed.putString("pairing", Protocol.json.encodeToString(PairedDesktop.serializer(), v))
        ed.commit()
    } catch (e: Exception) {
        false
    }
}
