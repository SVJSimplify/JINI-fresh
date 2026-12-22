package dev.jini.app

import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.TimeoutCancellationException
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.JsonElement
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicLong

enum class LinkState { Disconnected, Connecting, Connected }

interface Transport {
    val state: StateFlow<LinkState>
    val lastError: StateFlow<String?>
    suspend fun call(method: String, params: JsonElement? = null, timeoutMs: Long = 90_000): Reply
    fun close()
}

class CallTable {
    private val counter = AtomicLong(0)
    private val pending = ConcurrentHashMap<String, CompletableDeferred<Reply>>()

    fun next(): Pair<String, CompletableDeferred<Reply>> {
        val id = counter.incrementAndGet().toString()
        val d = CompletableDeferred<Reply>()
        pending[id] = d
        return id to d
    }

    fun complete(r: Reply) {
        pending.remove(r.id)?.complete(r)
    }

    fun cancel(id: String) {
        pending.remove(id)
    }

    fun failAll(err: String) {
        pending.entries.toList().forEach { (k, v) ->
            pending.remove(k)
            v.complete(Reply(k, null, err))
        }
    }

    suspend fun await(id: String, d: CompletableDeferred<Reply>, timeoutMs: Long): Reply =
        try {
            withTimeout(timeoutMs) { d.await() }
        } catch (e: TimeoutCancellationException) {
            pending.remove(id)
            Reply(id, null, "Timed out")
        }
}

fun newHttpClient(): OkHttpClient = OkHttpClient.Builder()
    .pingInterval(20, TimeUnit.SECONDS)
    .readTimeout(0, TimeUnit.MILLISECONDS)
    .build()

/** The core reads the pairing token from the address when the socket opens, not from later messages. */
fun withToken(url: String, token: String?): String =
    if (token.isNullOrBlank()) url
    else url + (if ('?' in url) "&" else "?") + "token=" + java.net.URLEncoder.encode(token.trim(), "UTF-8")

class DirectTransport(private val http: OkHttpClient, private val url: String, private val token: String?) : Transport {
    private val calls = CallTable()
    private val _state = MutableStateFlow(LinkState.Disconnected)
    private val _lastError = MutableStateFlow<String?>(null)
    private var socket: WebSocket? = null

    override val state: StateFlow<LinkState> = _state
    override val lastError: StateFlow<String?> = _lastError

    @Synchronized
    fun open() {
        val req = try {
            Request.Builder().url(withToken(url.trim(), token)).build()
        } catch (e: IllegalArgumentException) {
            _lastError.value = "Invalid URL"
            return
        }
        _state.value = LinkState.Connecting
        socket = http.newWebSocket(req, object : WebSocketListener() {
            override fun onOpen(webSocket: WebSocket, response: Response) {
                if (socket === webSocket) _state.value = LinkState.Connected
            }

            override fun onMessage(webSocket: WebSocket, text: String) {
                val reply = Protocol.decode(text) ?: return
                calls.complete(reply)
            }

            override fun onClosing(webSocket: WebSocket, code: Int, reason: String) {
                webSocket.close(1000, null)
                drop(webSocket, if (code == 4401) "Wrong pairing token" else null)
            }

            override fun onClosed(webSocket: WebSocket, code: Int, reason: String) {
                drop(webSocket, if (code == 4401) "Wrong pairing token" else null)
            }

            override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
                drop(webSocket, t.message ?: "Connection failed")
            }
        })
    }

    @Synchronized
    private fun drop(ws: WebSocket, error: String?) {
        if (socket !== ws) return
        socket = null
        _state.value = LinkState.Disconnected
        if (error != null) _lastError.value = error
        calls.failAll(error ?: "Connection closed")
    }

    @Synchronized
    override fun close() {
        val ws = socket
        socket = null
        ws?.close(1000, null)
        _state.value = LinkState.Disconnected
        calls.failAll("Connection closed")
    }

    override suspend fun call(method: String, params: JsonElement?, timeoutMs: Long): Reply {
        val ws = socket
        if (ws == null || _state.value != LinkState.Connected) return Reply("", null, "Not connected")
        val (id, d) = calls.next()
        if (!ws.send(Protocol.encode(id, method, params, token))) {
            calls.cancel(id)
            return Reply(id, null, "Send failed")
        }
        return calls.await(id, d, timeoutMs)
    }
}

class CoreClient(private val scope: CoroutineScope) {
    private val http = newHttpClient()
    private val _state = MutableStateFlow(LinkState.Disconnected)
    private val _lastError = MutableStateFlow<String?>(null)
    private var transport: Transport? = null
    private var bridge: Job? = null

    val state: StateFlow<LinkState> = _state
    val lastError: StateFlow<String?> = _lastError

    @Synchronized
    fun connectDirect(url: String, token: String?) {
        close()
        _lastError.value = null
        val t = DirectTransport(http, url, token)
        attach(t)
        t.open()
    }

    @Synchronized
    fun connectRelay(rec: PairedDesktop, deviceName: String, onPaired: () -> Unit, onRevoked: () -> Unit) {
        close()
        _lastError.value = null
        val t = RelayTransport(http, rec, scope, deviceName, onPaired, onRevoked)
        attach(t)
        t.open()
    }

    private fun attach(t: Transport) {
        transport = t
        bridge = scope.launch {
            launch { t.state.collect { _state.value = it } }
            launch { t.lastError.collect { if (it != null) _lastError.value = it } }
        }
    }

    @Synchronized
    fun close() {
        bridge?.cancel()
        bridge = null
        transport?.close()
        transport = null
        _state.value = LinkState.Disconnected
    }

    suspend fun call(method: String, params: JsonElement? = null, timeoutMs: Long = 90_000): Reply {
        val t = transport ?: return Reply("", null, "Not connected")
        return t.call(method, params, timeoutMs)
    }
}
