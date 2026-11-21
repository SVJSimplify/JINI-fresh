package dev.jini.app

import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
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

class CoreClient {
    private val http = OkHttpClient.Builder()
        .pingInterval(20, TimeUnit.SECONDS)
        .readTimeout(0, TimeUnit.MILLISECONDS)
        .build()
    private val counter = AtomicLong(0)
    private val pending = ConcurrentHashMap<String, CompletableDeferred<Reply>>()
    private val _state = MutableStateFlow(LinkState.Disconnected)
    private val _lastError = MutableStateFlow<String?>(null)
    private var socket: WebSocket? = null
    private var token: String? = null

    val state: StateFlow<LinkState> = _state
    val lastError: StateFlow<String?> = _lastError

    @Synchronized
    fun connect(url: String, token: String?) {
        close()
        this.token = token
        _lastError.value = null
        val req = try {
            Request.Builder().url(url.trim()).build()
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
                pending.remove(reply.id)?.complete(reply)
            }

            override fun onClosed(webSocket: WebSocket, code: Int, reason: String) {
                drop(webSocket, null)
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
        val err = error ?: "Connection closed"
        pending.entries.toList().forEach { (k, v) ->
            pending.remove(k)
            v.complete(Reply(k, null, err))
        }
    }

    @Synchronized
    fun close() {
        val ws = socket
        socket = null
        ws?.close(1000, null)
        _state.value = LinkState.Disconnected
    }

    suspend fun call(method: String, params: JsonElement? = null, timeoutMs: Long = 90_000): Reply {
        val ws = socket
        if (ws == null || _state.value != LinkState.Connected) return Reply("", null, "Not connected")
        val id = counter.incrementAndGet().toString()
        val d = CompletableDeferred<Reply>()
        pending[id] = d
        if (!ws.send(Protocol.encode(id, method, params, token))) {
            pending.remove(id)
            return Reply(id, null, "Send failed")
        }
        return try {
            withTimeout(timeoutMs) { d.await() }
        } catch (e: Exception) {
            pending.remove(id)
            Reply(id, null, "Timed out")
        }
    }
}
