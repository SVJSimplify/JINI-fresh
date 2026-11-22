package dev.jini.app

import android.app.Application
import android.os.Build
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

class JiniViewModel(app: Application) : AndroidViewModel(app) {
    val prefs = Prefs(app)
    private val client = CoreClient(viewModelScope)

    var link by mutableStateOf(LinkState.Disconnected)
        private set
    var linkError by mutableStateOf<String?>(null)
        private set
    var busy by mutableStateOf(false)
        private set
    var notice by mutableStateOf<String?>(null)
        private set
    var provider by mutableStateOf<Provider?>(null)
        private set
    var mind by mutableStateOf<MNode?>(null)
        private set
    var mindGoalId by mutableStateOf<String?>(null)
        private set
    var pairing by mutableStateOf<PairedDesktop?>(null)
        private set
    var useRelay by mutableStateOf(false)
        private set

    val relayActive: Boolean get() = useRelay && pairing != null
    val linkMode: String get() = if (relayActive) "RELAY" else "LOCAL"

    val transcript = mutableStateListOf<Msg>()
    val goals = mutableStateListOf<Item>()
    val employees = mutableStateListOf<Item>()
    val automations = mutableStateListOf<Item>()
    val audit = mutableStateListOf<Item>()

    init {
        pairing = prefs.loadPairing()
        useRelay = prefs.useRelay && pairing != null
        viewModelScope.launch { client.state.collect { st -> link = st; if (st == LinkState.Connected) refresh() } }
        viewModelScope.launch { client.lastError.collect { linkError = it } }
        if (relayActive || prefs.coreUrl.isNotBlank()) connect()
    }

    fun saveConnection(core: String, token: String) {
        prefs.coreUrl = core.trim()
        prefs.token = token.trim()
        useRelay = false
        prefs.useRelay = false
        connect()
    }

    @JvmName("switchRelay")
    fun setUseRelay(v: Boolean) {
        val on = v && pairing != null
        useRelay = on
        prefs.useRelay = on
        connect()
    }

    fun pairFromQr(qr: String): Boolean {
        val rec = Pairings.fromQr(qr)
        if (rec == null) {
            notice = "Not a valid Jini pairing code"
            return false
        }
        if (!prefs.savePairing(rec)) {
            notice = "Secure storage unavailable; pairing was not saved"
            return false
        }
        pairing = rec
        setUseRelay(true)
        return true
    }

    fun unpair() {
        client.close()
        prefs.savePairing(null)
        pairing = null
        useRelay = false
        prefs.useRelay = false
        clearData()
        notice = "Unpaired. Also revoke this device on the desktop."
    }

    private fun onPaired() {
        val rec = pairing?.copy(code = null) ?: return
        if (prefs.savePairing(rec)) pairing = rec
    }

    private fun onRevoked() {
        prefs.savePairing(null)
        pairing = null
        useRelay = false
        prefs.useRelay = false
        clearData()
        notice = "The desktop revoked this device. Pair again to reconnect."
    }

    fun connect() {
        val rec = pairing
        if (useRelay && rec != null) {
            client.connectRelay(rec, Build.MODEL ?: "Android", ::onPaired, ::onRevoked)
            return
        }
        val url = prefs.coreUrl
        if (url.isBlank()) {
            notice = "Pair with a desktop or set a core URL in LINK"
            return
        }
        client.connectDirect(url, prefs.token.ifBlank { null })
    }

    private fun clearData() {
        goals.clear(); employees.clear(); automations.clear(); audit.clear()
        provider = null; mind = null; mindGoalId = null
    }

    fun disconnect() {
        client.close()
        clearData()
    }

    private fun fill(list: MutableList<Item>, items: List<Item>) {
        list.clear()
        list.addAll(items)
    }

    fun refresh() {
        viewModelScope.launch {
            client.call("goals.list").let { if (it.error == null) fill(goals, it.result.toItems()) }
            client.call("employees.list").let { if (it.error == null) fill(employees, it.result.toItems()) }
            client.call("automations.list").let { if (it.error == null) fill(automations, it.result.toItems()) }
            client.call("audit.list").let { if (it.error == null) fill(audit, it.result.toItems()) }
            client.call("provider.get").let { if (it.error == null) provider = it.result.toProvider() }
        }
    }

    fun send(text: String) {
        val t = text.trim()
        if (t.isEmpty() || busy) return
        transcript.add(Msg(true, t))
        busy = true
        viewModelScope.launch {
            val r = client.call("handle", buildJsonObject { put("text", t) })
            transcript.add(Msg(false, r.error?.let { "Error: $it" } ?: r.result.replyText().ifBlank { "(no reply)" }))
            busy = false
            if (r.error == null) refresh()
        }
    }

    fun loadMind(goalId: String) {
        mindGoalId = goalId
        viewModelScope.launch {
            val r = client.call("mindmap", buildJsonObject { put("goalId", goalId) })
            if (r.error != null) {
                notice = r.error
                mind = null
            } else {
                mind = r.result.toMindTree()
                if (mind == null) notice = "Mind map is empty"
            }
        }
    }

    fun saveProvider(kind: String, baseUrl: String, apiKey: String, model: String) {
        viewModelScope.launch {
            val params: JsonElement = buildJsonObject {
                put("kind", kind.trim())
                put("baseUrl", baseUrl.trim())
                put("apiKey", apiKey)
                put("model", model.trim())
            }
            val r = client.call("provider.set", params)
            notice = r.error ?: "Provider saved"
            if (r.error == null) {
                val g = client.call("provider.get")
                if (g.error == null) provider = g.result.toProvider()
            }
        }
    }

    fun clearMind() {
        mind = null
        mindGoalId = null
    }

    fun clearNotice() {
        notice = null
    }

    override fun onCleared() {
        client.close()
    }
}
