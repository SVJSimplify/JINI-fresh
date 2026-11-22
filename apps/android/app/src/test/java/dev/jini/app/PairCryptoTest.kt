package dev.jini.app

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Test

class PairCryptoTest {
    private val sharedHex = "4a5d9d5ba4ce2de1728e3bf480350f25e07e21c947d19e3376f09b3c1e161742"
    private val phonePub = "hSDwCYkwp1R0i33ctD73Wg2_Og0mOBr066SpjqqbTmo"
    private val desktopPub = "3p7bfXt9wbTTW2HC7OQ1Nz-DQ8hbeGdNrfx-FG-IK08"
    private val phonePriv = "dwdtCnMYpX08FsFyUbJmRd9ML4frwJkqsXf7pR25LCo"
    private val desktopPriv = "XasIfmJKikt54X-Lg4AO5m87sSkmGLb9HC-LJ_-I4Os"
    private val room = "00112233445566778899aabbccddeeff"
    private val code = "Zm9vYmFyYmF6cXV4MTIzNA"
    private val pn = "AQIDBAUGBwgJCgsMDQ4PEA"
    private val dn = "ISIjJCUmJygpKissLS4vMA"
    private val kpHex = "9feb1d108d5f32074243511d235066ea85f7becbe03df121f602615ee7ac9cbe"
    private val kdHex = "466d23bfc52ec6458c916ee91785efe0029e3c2999c0f687a7e1f35aa4acf19e"
    private val mac = "0IKzHgzv9dxDCh1kSgGN7LYpW1skcih93Wh7RbotgRc"
    private val sigDesktop = "xzb2-8FwMjUfZILJyT-Zi79i01ZsoF6sXTYfRj6Iv2o"
    private val sigPhone = "PN6rHgHvcMoSQxcZ_G8ssE4H3B0S24VklRO8gKgG7jY"
    private val authKeyHex = "0931e51295b889f78146e6e3eb468b8a5b441bba5b49040d9ab39381e2fd4263"
    private val plainP = """{"id":"1","method":"goals.list","params":{}}"""
    private val frameP = "d:5:E33L6zS7KZMjdS-CnKwlFFnhR-MYefvb9vl52eBo8bHFG0eo6mXPyYtZSpffoLNJD4Hw4A-m_lSile3K"
    private val plainD = """{"event":{"type":"session.ready"}}"""
    private val frameD = "d:0:K8Y8rkh9DbXafnlT1_xWILtk_JZe15PqpjWhJpO1G_z1iOXermZVDeaihbD2UjRDowM"

    private fun b(s: String, len: Int? = null): ByteArray = PairCrypto.unb64u(s, len)!!

    private fun hex(x: ByteArray): String = x.joinToString("") { "%02x".format(it) }

    private fun keys(): DirKeys {
        val shared = PairCrypto.sharedSecret(b(phonePriv, 32), b(desktopPub, 32))
        return PairCrypto.deriveKeys(shared, b(pn, 16), b(dn, 16))
    }

    @Test
    fun x25519MatchesRfc7748Vector() {
        val shared = PairCrypto.sharedSecret(b(phonePriv, 32), b(desktopPub, 32))
        assertEquals(sharedHex, hex(shared))
        assertEquals(sharedHex, hex(PairCrypto.sharedSecret(b(desktopPriv, 32), b(phonePub, 32))))
    }

    @Test
    fun generatedKeyPairsAgree() {
        val a = PairCrypto.generateKeyPair()
        val c = PairCrypto.generateKeyPair()
        assertArrayEquals(PairCrypto.sharedSecret(a.priv, c.pub), PairCrypto.sharedSecret(c.priv, a.pub))
        assertEquals(32, a.pub.size)
    }

    @Test
    fun derivesTheSameDirectionalKeysAsCore() {
        val k = keys()
        assertEquals(kpHex, hex(k.p2d))
        assertEquals(kdHex, hex(k.d2p))
    }

    @Test
    fun pairMacAndRelayAuthMatchCore() {
        assertEquals(mac, PairCrypto.b64u(PairCrypto.pairMac(code, room, b(phonePub, 32), b(pn, 16), b(desktopPub, 32))))
        val auth = PairCrypto.relayAuthKey(code)
        assertEquals(authKeyHex, hex(auth))
        assertEquals(sigDesktop, PairCrypto.relaySig(auth, room, "desktop"))
        assertEquals(sigPhone, PairCrypto.relaySig(auth, room, "phone"))
    }

    @Test
    fun sealsExactlyTheCoreFrame() {
        assertEquals(frameP, PairCrypto.seal(keys().p2d, room, 'p', 5L, plainP))
    }

    @Test
    fun opensTheCoreFrames() {
        val k = keys()
        val p = PairCrypto.open(k.p2d, room, 'p', frameP)
        assertNotNull(p)
        assertEquals(5L, p!!.counter)
        assertEquals(plainP, p.plaintext)
        val d = PairCrypto.open(k.d2p, room, 'd', frameD)
        assertNotNull(d)
        assertEquals(0L, d!!.counter)
        assertEquals(plainD, d.plaintext)
    }

    @Test
    fun rejectsWrongDirectionRoomKeyAndTamper() {
        val k = keys()
        assertNull(PairCrypto.open(k.d2p, room, 'p', frameD))
        assertNull(PairCrypto.open(k.d2p, "ff".repeat(16), 'd', frameD))
        assertNull(PairCrypto.open(k.p2d, room, 'd', frameD))
        val tampered = frameD.dropLast(2) + if (frameD.endsWith("AA")) "BB" else "AA"
        assertNull(PairCrypto.open(k.d2p, room, 'd', tampered))
        assertNull(PairCrypto.open(k.d2p, room, 'd', "d:0:"))
        assertNull(PairCrypto.open(k.d2p, room, 'd', "x:0:AAAA"))
    }

    @Test
    fun sessionCountsAndRejectsReplay() {
        val k = keys()
        val s = Session(k, room)
        assertEquals(plainD, s.open(frameD))
        assertNull(s.open(frameD))
        val first = s.seal("""{"a":1}""")
        val second = s.seal("""{"a":2}""")
        assertNotEquals(first, second)
        assertEquals("d:0:", first.substring(0, 4))
        assertEquals("d:1:", second.substring(0, 4))
        assertEquals("""{"a":2}""", PairCrypto.open(k.p2d, room, 'p', second)!!.plaintext)
    }

    @Test
    fun decodesQrPayload() {
        val json = """{"v":1,"relay":"wss://relay.example.workers.dev","room":"$room","pub":"$desktopPub","code":"$code"}"""
        val q = PairCrypto.decodeQr(PairCrypto.b64u(json.toByteArray()))
        assertNotNull(q)
        assertEquals("wss://relay.example.workers.dev", q!!.relay)
        assertEquals(room, q.room)
        assertEquals(desktopPub, q.pub)
        assertEquals(code, q.code)
    }

    @Test
    fun rejectsBadQrPayloads() {
        assertNull(PairCrypto.decodeQr("not base64 !!"))
        assertNull(PairCrypto.decodeQr(PairCrypto.b64u("{}".toByteArray())))
        val badRoom = """{"v":1,"relay":"wss://r.example","room":"xyz","pub":"$desktopPub","code":"$code"}"""
        assertNull(PairCrypto.decodeQr(PairCrypto.b64u(badRoom.toByteArray())))
        val badRelay = """{"v":1,"relay":"https://r.example","room":"$room","pub":"$desktopPub","code":"$code"}"""
        assertNull(PairCrypto.decodeQr(PairCrypto.b64u(badRelay.toByteArray())))
        val badVersion = """{"v":2,"relay":"wss://r.example","room":"$room","pub":"$desktopPub","code":"$code"}"""
        assertNull(PairCrypto.decodeQr(PairCrypto.b64u(badVersion.toByteArray())))
    }

    @Test
    fun pairingFromQrDerivesRelayAuth() {
        val json = """{"v":1,"relay":"wss://r.example/","room":"$room","pub":"$desktopPub","code":"$code"}"""
        val rec = Pairings.fromQr(PairCrypto.b64u(json.toByteArray()))!!
        assertEquals("wss://r.example", rec.relay)
        assertEquals(authKeyHex, hex(b(rec.auth, 32)))
        assertEquals(code, rec.code)
        assertEquals(32, b(rec.phonePub, 32).size)
    }
}
