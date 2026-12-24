package dev.jini.app

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.put
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import java.security.GeneralSecurityException
import java.security.SecureRandom
import kotlin.math.min

class RelayTransport(
    private val http: OkHttpClient,
    private val rec: PairedDesktop,
    private val scope: CoroutineScope,
    private val deviceName: String,
    private val onPaired: () -> Unit,
    private val onRevoked: () -> Unit
) : Transport {
    private val lock = Any()
    private val calls = CallTable()
    private val rng = SecureRandom()
    private val _state = MutableStateFlow(LinkState.Disconnected)
    private val _lastError = MutableStateFlow<String?>(null)
    private val phonePriv = PairCrypto.unb64u(rec.phonePriv, 32)
    private val phonePub = PairCrypto.unb64u(rec.phonePub, 32)
    private val desktopPub = PairCrypto.unb64u(rec.desktopPub, 32)
    private val auth = PairCrypto.unb64u(rec.auth, 32)
    private var socket: WebSocket? = null
    private var session: Session? = null
    private var nonce = ByteArray(16)
    private var paired = rec.code == null
    private var closed = false
    private var attempt = 0
    private var retry: Job? = null

    override val state: StateFlow<LinkState> = _state
    override val lastError: StateFlow<String?> = _lastError

    private val listener = object : WebSocketListener() {
        override fun onOpen(webSocket: WebSocket, response: Response) {
            synchronized(lock) { if (socket === webSocket) _lastError.value = null }
        }

        override fun onMessage(webSocket: WebSocket, text: String) {
            handle(webSocket, text)
        }

        override fun onClosing(webSocket: WebSocket, code: Int, reason: String) {
            webSocket.close(1000, null)
        }

        override fun onClosed(webSocket: WebSocket, code: Int, reason: String) {
            lost(webSocket, code, null)
        }

        override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
            lost(webSocket, response?.code, t.message ?: "Relay connection failed")
        }
    }

    fun open() {
        synchronized(lock) {
            if (closed) return
            val a = auth
            if (phonePriv == null || phonePub == null || desktopPub == null || a == null) {
                _lastError.value = "Stored pairing is corrupt"
                return
            }
            _state.value = LinkState.Connecting
            val url = "${rec.relay}/room/${rec.room}?role=phone&sig=${PairCrypto.relaySig(a, rec.room, "phone")}"
            val req = try {
                Request.Builder().url(url).build()
            } catch (e: IllegalArgumentException) {
                _lastError.value = "Invalid relay URL"
                _state.value = LinkState.Disconnected
                return
            }
            socket = http.newWebSocket(req, listener)
        }
    }

    private fun lost(ws: WebSocket, code: Int?, error: String?) {
        synchronized(lock) {
            if (socket !== ws) return
            socket = null
            session = null
            if (closed) return
            if (code == 4003 || code == 410 || code == 4410) {
                revoke("This device was revoked or the pairing expired")
                return
            }
            if (code == 403 || code == 400 || code == 4403) {
                giveUp("Relay refused this device")
                return
            }
            if (error != null) _lastError.value = error
            // The relay forgets a room nobody is in, also when the PC is only switched off. It opens again with the PC.
            if (code == 4404) _lastError.value = "Your PC is offline. Trying again"
            if (attempt >= 3) _lastError.value = "Your PC looks offline. Trying again. If Jini is open there, scan a new QR code"
            _state.value = LinkState.Connecting
            calls.failAll(error ?: "Connection closed")
            val wait = min(30_000L, 1_000L shl min(attempt, 5))
            attempt += 1
            retry = scope.launch {
                delay(wait)
                open()
            }
        }
    }

    private fun giveUp(msg: String) {
        closed = true
        _lastError.value = msg
        _state.value = LinkState.Disconnected
        calls.failAll(msg)
    }

    private fun revoke(msg: String) {
        giveUp(msg)
        scope.launch { onRevoked() }
    }

    private fun handle(ws: WebSocket, text: String) {
        if (text == "pong") return
        if (text.startsWith("d:")) {
            val plain = synchronized(lock) { if (socket === ws) session?.open(text) else null } ?: return
            onPlain(ws, plain)
            return
        }
        if (!text.startsWith("{")) return
        val o: JsonObject = try {
            Protocol.json.parseToJsonElement(text).jsonObject
        } catch (e: Exception) {
            return
        }
        when (o.strOf("t")) {
            "peer" -> {
                if ((o["online"] as? JsonPrimitive)?.booleanOrNull == true) {
                    sendHello(ws)
                } else {
                    synchronized(lock) {
                        if (socket === ws) {
                            session = null
                            if (!closed) _state.value = LinkState.Connecting
                        }
                    }
                }
            }
            "welcome" -> onWelcome(ws, o.strOf("n"))
            "reject" -> synchronized(lock) {
                _lastError.value = "Desktop rejected the connection: " + (o.strOf("reason") ?: "unknown")
            }
        }
    }

    private fun sendHello(ws: WebSocket) {
        val pub = phonePub ?: return
        val dpub = desktopPub ?: return
        val msg: String
        synchronized(lock) {
            if (socket !== ws || closed) return
            val n = ByteArray(16)
            rng.nextBytes(n)
            nonce = n
            val code = rec.code
            msg = buildJsonObject {
                put("t", "hello")
                put("pub", PairCrypto.b64u(pub))
                put("n", PairCrypto.b64u(n))
                if (!paired && code != null) put("mac", PairCrypto.b64u(PairCrypto.pairMac(code, rec.room, pub, n, dpub)))
            }.toString()
        }
        ws.send(msg)
    }

    private fun onWelcome(ws: WebSocket, n: String?) {
        val priv = phonePriv ?: return
        val dpub = desktopPub ?: return
        val dn = n?.let { PairCrypto.unb64u(it, 16) } ?: return
        synchronized(lock) {
            if (socket !== ws) return
            try {
                val keys = PairCrypto.deriveKeys(PairCrypto.sharedSecret(priv, dpub), nonce, dn)
                session = Session(keys, rec.room)
            } catch (e: GeneralSecurityException) {
                _lastError.value = "Key agreement failed"
            }
        }
    }

    private fun onPlain(ws: WebSocket, plain: String) {
        val o: JsonObject = try {
            Protocol.json.parseToJsonElement(plain).jsonObject
        } catch (e: Exception) {
            return
        }
        val ev = o["event"] as? JsonObject
        when (ev?.strOf("type")) {
            "session.ready" -> {
                var first = false
                synchronized(lock) {
                    if (socket !== ws || session == null) return
                    attempt = 0
                    _lastError.value = null
                    _state.value = LinkState.Connected
                    if (!paired) {
                        paired = true
                        first = true
                    }
                }
                if (first) scope.launch { onPaired() }
                sendEncrypted(buildJsonObject { put("hello", buildJsonObject { put("name", deviceName) }) }.toString())
            }
            "session.revoked" -> synchronized(lock) { revoke("This device was revoked on the desktop") }
            else -> Protocol.decode(plain)?.let { calls.complete(it) }
        }
    }

    private fun sendEncrypted(plain: String): Boolean {
        synchronized(lock) {
            val ws = socket ?: return false
            val s = session ?: return false
            val frame = s.seal(plain)
            if (frame.length > PairCrypto.MAX_FRAME) return false
            return ws.send(frame)
        }
    }

    override suspend fun call(method: String, params: JsonElement?, timeoutMs: Long): Reply {
        if (_state.value != LinkState.Connected) return Reply("", null, "Not connected")
        val (id, d) = calls.next()
        val plain = Protocol.encode(id, method, params, null)
        if (plain.length > PairCrypto.MAX_FRAME / 2 || !sendEncrypted(plain)) {
            calls.cancel(id)
            return Reply(id, null, "Send failed")
        }
        return calls.await(id, d, timeoutMs)
    }

    override fun close() {
        synchronized(lock) {
            closed = true
            retry?.cancel()
            val ws = socket
            socket = null
            session = null
            ws?.close(1000, null)
            _state.value = LinkState.Disconnected
            calls.failAll("Connection closed")
        }
    }
}
