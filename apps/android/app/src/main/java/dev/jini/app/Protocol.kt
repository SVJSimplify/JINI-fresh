package dev.jini.app

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put

data class Reply(val id: String, val result: JsonElement?, val error: String?)

object Protocol {
    val json = Json { ignoreUnknownKeys = true; isLenient = true }

    fun encode(id: String, method: String, params: JsonElement? = null, token: String? = null): String =
        buildJsonObject {
            put("id", id)
            put("method", method)
            put("params", params ?: JsonObject(emptyMap()))
            if (!token.isNullOrBlank()) put("token", token)
        }.toString()

    fun decode(text: String): Reply? {
        val obj = try {
            json.parseToJsonElement(text).jsonObject
        } catch (e: Exception) {
            return null
        }
        val idEl = obj["id"]
        val id = if (idEl == null || idEl is JsonNull) return null else idEl.jsonPrimitive.contentOrNull ?: return null
        val err = obj["error"]
        val errText = when {
            err == null || err is JsonNull -> null
            err is JsonPrimitive -> err.content
            err is JsonObject -> err["message"]?.jsonPrimitive?.contentOrNull ?: err.toString()
            else -> err.toString()
        }
        return Reply(id, obj["result"], errText)
    }
}
