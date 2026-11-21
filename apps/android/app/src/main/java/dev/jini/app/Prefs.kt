package dev.jini.app

import android.content.Context

class Prefs(ctx: Context) {
    private val p = ctx.getSharedPreferences("jini", Context.MODE_PRIVATE)

    var coreUrl: String
        get() = p.getString("coreUrl", "") ?: ""
        set(v) = p.edit().putString("coreUrl", v).apply()

    var relayUrl: String
        get() = p.getString("relayUrl", "") ?: ""
        set(v) = p.edit().putString("relayUrl", v).apply()

    var token: String
        get() = p.getString("token", "") ?: ""
        set(v) = p.edit().putString("token", v).apply()

    var speak: Boolean
        get() = p.getBoolean("speak", true)
        set(v) = p.edit().putBoolean("speak", v).apply()
}
