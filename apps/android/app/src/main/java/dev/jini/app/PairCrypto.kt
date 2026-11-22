package dev.jini.app

import com.google.crypto.tink.subtle.Hkdf
import com.google.crypto.tink.subtle.X25519
import java.nio.ByteBuffer
import java.security.GeneralSecurityException
import java.security.MessageDigest
import java.util.Base64
import javax.crypto.Cipher
import javax.crypto.Mac
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonObject

fun JsonObject.strOf(k: String): String? = (this[k] as? JsonPrimitive)?.contentOrNull

class KeyPair(val priv: ByteArray, val pub: ByteArray)

class DirKeys(val p2d: ByteArray, val d2p: ByteArray)

class Opened(val counter: Long, val plaintext: String)

class QrPayload(val relay: String, val room: String, val pub: String, val code: String)

object PairCrypto {
    const val MAX_FRAME = 262144
    private const val SESSION_INFO = "jini-relay-v1"
    private const val AUTH_INFO = "jini-relay-auth-v1"
    private const val PAIR_TAG = "jini-pair-v1"
    private const val TAG_BITS = 128
    private const val MAC = "HmacSha256"
    private val DATA_RE = Regex("^d:(\\d{1,15}):([A-Za-z0-9_-]+)$")
    private val ROOM_RE = Regex("^[0-9a-f]{32}$")
    private val B64_RE = Regex("^[A-Za-z0-9_-]*$")

    fun b64u(b: ByteArray): String = Base64.getUrlEncoder().withoutPadding().encodeToString(b)

    fun unb64u(s: String, len: Int? = null): ByteArray? {
        if (!B64_RE.matches(s)) return null
        val b = try {
            Base64.getUrlDecoder().decode(s)
        } catch (e: IllegalArgumentException) {
            return null
        }
        return if (len != null && b.size != len) null else b
    }

    fun generateKeyPair(): KeyPair {
        val priv = X25519.generatePrivateKey()
        return KeyPair(priv, X25519.publicFromPrivate(priv))
    }

    fun sharedSecret(priv: ByteArray, peerPub: ByteArray): ByteArray = X25519.computeSharedSecret(priv, peerPub)

    fun deriveKeys(shared: ByteArray, phoneNonce: ByteArray, desktopNonce: ByteArray): DirKeys {
        val okm = Hkdf.computeHkdf(MAC, shared, phoneNonce + desktopNonce, SESSION_INFO.toByteArray(Charsets.UTF_8), 64)
        return DirKeys(okm.copyOfRange(0, 32), okm.copyOfRange(32, 64))
    }

    private fun nonceFor(counter: Long): ByteArray = ByteBuffer.allocate(12).putInt(0).putLong(counter).array()

    private fun aad(room: String, dir: Char): ByteArray = "jini1|$room|$dir".toByteArray(Charsets.UTF_8)

    fun seal(key: ByteArray, room: String, dir: Char, counter: Long, plaintext: String): String {
        val c = Cipher.getInstance("AES/GCM/NoPadding")
        c.init(Cipher.ENCRYPT_MODE, SecretKeySpec(key, "AES"), GCMParameterSpec(TAG_BITS, nonceFor(counter)))
        c.updateAAD(aad(room, dir))
        return "d:$counter:" + b64u(c.doFinal(plaintext.toByteArray(Charsets.UTF_8)))
    }

    fun open(key: ByteArray, room: String, dir: Char, frame: String): Opened? {
        val m = DATA_RE.matchEntire(frame) ?: return null
        val counter = m.groupValues[1].toLongOrNull() ?: return null
        val buf = unb64u(m.groupValues[2]) ?: return null
        if (buf.size < TAG_BITS / 8) return null
        return try {
            val c = Cipher.getInstance("AES/GCM/NoPadding")
            c.init(Cipher.DECRYPT_MODE, SecretKeySpec(key, "AES"), GCMParameterSpec(TAG_BITS, nonceFor(counter)))
            c.updateAAD(aad(room, dir))
            Opened(counter, String(c.doFinal(buf), Charsets.UTF_8))
        } catch (e: GeneralSecurityException) {
            null
        }
    }

    private fun hmac(key: ByteArray, msg: String): ByteArray {
        val m = Mac.getInstance("HmacSHA256")
        m.init(SecretKeySpec(key, "HmacSHA256"))
        return m.doFinal(msg.toByteArray(Charsets.UTF_8))
    }

    fun pairMac(code: String, room: String, phonePub: ByteArray, phoneNonce: ByteArray, desktopPub: ByteArray): ByteArray =
        hmac(code.toByteArray(Charsets.UTF_8), "$PAIR_TAG|$room|${b64u(phonePub)}|${b64u(phoneNonce)}|${b64u(desktopPub)}")

    fun relayAuthKey(code: String): ByteArray =
        Hkdf.computeHkdf(MAC, code.toByteArray(Charsets.UTF_8), ByteArray(32), AUTH_INFO.toByteArray(Charsets.UTF_8), 32)

    fun relaySig(authKey: ByteArray, room: String, role: String): String = b64u(hmac(authKey, "$room|$role"))

    fun constantTimeEquals(a: ByteArray, b: ByteArray): Boolean = MessageDigest.isEqual(a, b)

    fun decodeQr(qr: String): QrPayload? {
        val raw = unb64u(qr.trim()) ?: return null
        val o: JsonObject = try {
            Protocol.json.parseToJsonElement(String(raw, Charsets.UTF_8)).jsonObject
        } catch (e: Exception) {
            return null
        }
        val v = (o["v"] as? JsonPrimitive)?.intOrNull
        val relay = o.strOf("relay")
        val room = o.strOf("room")
        val pub = o.strOf("pub")
        val code = o.strOf("code")
        if (v != 1 || relay == null || room == null || pub == null || code == null) return null
        if (!ROOM_RE.matches(room) || unb64u(pub, 32) == null) return null
        if (!relay.startsWith("wss://") && !relay.startsWith("ws://")) return null
        return QrPayload(relay.trimEnd('/'), room, pub, code)
    }
}
