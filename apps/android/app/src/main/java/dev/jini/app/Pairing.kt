package dev.jini.app

import kotlinx.serialization.Serializable

@Serializable
data class PairedDesktop(
    val relay: String,
    val room: String,
    val desktopPub: String,
    val auth: String,
    val phonePriv: String,
    val phonePub: String,
    val code: String? = null
) {
    val host: String get() = relay.substringAfter("://").substringBefore('/')
    val shortRoom: String get() = room.take(4) + "..." + room.takeLast(4)
}

object Pairings {
    fun fromQr(qr: String): PairedDesktop? {
        val q = PairCrypto.decodeQr(qr) ?: return null
        val kp = PairCrypto.generateKeyPair()
        return PairedDesktop(
            relay = q.relay,
            room = q.room,
            desktopPub = q.pub,
            auth = PairCrypto.b64u(PairCrypto.relayAuthKey(q.code)),
            phonePriv = PairCrypto.b64u(kp.priv),
            phonePub = PairCrypto.b64u(kp.pub),
            code = q.code
        )
    }
}
