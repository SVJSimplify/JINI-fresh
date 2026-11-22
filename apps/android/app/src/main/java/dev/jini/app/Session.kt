package dev.jini.app

class Session(private val keys: DirKeys, private val room: String) {
    private var sendCtr = 0L
    private var recvCtr = -1L

    @Synchronized
    fun seal(plaintext: String): String = PairCrypto.seal(keys.p2d, room, 'p', sendCtr++, plaintext)

    @Synchronized
    fun open(frame: String): String? {
        val o = PairCrypto.open(keys.d2p, room, 'd', frame) ?: return null
        if (o.counter <= recvCtr) return null
        recvCtr = o.counter
        return o.plaintext
    }
}
