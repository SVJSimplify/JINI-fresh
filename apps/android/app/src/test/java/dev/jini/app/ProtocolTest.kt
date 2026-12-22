package dev.jini.app

import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ProtocolTest {
    @Test
    fun encodesRequestWithToken() {
        val s = Protocol.encode("7", "handle", buildJsonObject { put("text", "hi") }, "tok")
        val o = Protocol.json.parseToJsonElement(s).jsonObject
        assertEquals("7", o["id"]!!.jsonPrimitive.content)
        assertEquals("handle", o["method"]!!.jsonPrimitive.content)
        assertEquals("tok", o["token"]!!.jsonPrimitive.content)
        assertEquals("hi", o["params"]!!.jsonObject["text"]!!.jsonPrimitive.content)
    }

    @Test
    fun putsTokenInAddress() {
        assertEquals("ws://pc:7777?token=a%2Bb", withToken("ws://pc:7777", "a+b"))
        assertEquals("ws://pc:7777/?x=1&token=t", withToken("ws://pc:7777/?x=1", " t "))
        assertEquals("ws://pc:7777", withToken("ws://pc:7777", ""))
    }

    @Test
    fun omitsBlankToken() {
        val o = Protocol.json.parseToJsonElement(Protocol.encode("1", "goals.list", null, "")).jsonObject
        assertNull(o["token"])
        assertTrue(o["params"] is JsonObject)
    }

    @Test
    fun decodesResult() {
        val r = Protocol.decode("""{"id":"3","result":{"kind":"openai","model":"m"}}""")
        assertNotNull(r)
        assertEquals("3", r!!.id)
        assertNull(r.error)
        assertEquals("openai", r.result.toProvider()!!.kind)
    }

    @Test
    fun decodesError() {
        val r = Protocol.decode("""{"id":"4","error":"denied"}""")
        assertEquals("denied", r!!.error)
        assertNull(r.result)
    }

    @Test
    fun decodesNumericId() {
        assertEquals("9", Protocol.decode("""{"id":9,"result":[]}""")!!.id)
    }

    @Test
    fun rejectsGarbage() {
        assertNull(Protocol.decode("not json"))
        assertNull(Protocol.decode("""{"result":1}"""))
    }
}
