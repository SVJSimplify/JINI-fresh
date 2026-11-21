package dev.jini.app

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull

data class Msg(val fromUser: Boolean, val text: String)

data class Item(val id: String, val title: String, val detail: String)

data class MNode(val label: String, val children: List<MNode>)

data class Provider(val kind: String, val baseUrl: String, val model: String, val apiKeyMasked: String)

private val titleKeys = listOf("title", "name", "label", "text", "description", "id")
private val detailKeys = listOf("status", "role", "kind", "schedule", "trigger", "action", "actor", "ts", "at")

private fun JsonObject.str(k: String): String? =
    (this[k] as? JsonPrimitive)?.takeIf { it !is JsonNull }?.contentOrNull

fun JsonElement?.asList(): List<JsonElement> = when (this) {
    is JsonArray -> this.toList()
    is JsonObject -> this.values.firstOrNull { it is JsonArray }?.let { (it as JsonArray).toList() } ?: emptyList()
    else -> emptyList()
}

fun JsonElement.toItem(i: Int): Item {
    if (this is JsonPrimitive) return Item(i.toString(), contentOrNull ?: "", "")
    val o = this as? JsonObject ?: return Item(i.toString(), toString(), "")
    val id = o.str("id") ?: i.toString()
    val title = titleKeys.firstNotNullOfOrNull { o.str(it) } ?: id
    val detail = detailKeys.mapNotNull { k -> o.str(k)?.let { "$k: $it" } }.joinToString("  |  ")
    return Item(id, title, detail)
}

fun JsonElement?.toItems(): List<Item> = asList().mapIndexed { i, e -> e.toItem(i) }

fun JsonElement?.replyText(): String = when (this) {
    null, is JsonNull -> ""
    is JsonPrimitive -> content
    is JsonObject -> listOf("reply", "text", "message", "output").firstNotNullOfOrNull { str(it) } ?: toString()
    else -> toString()
}

fun JsonElement?.toProvider(): Provider? {
    val o = this as? JsonObject ?: return null
    return Provider(
        o.str("kind") ?: "",
        o.str("baseUrl") ?: "",
        o.str("model") ?: "",
        o.str("apiKeyMasked") ?: ""
    )
}

private fun nodeLabel(o: JsonObject): String =
    listOf("label", "title", "name", "text").firstNotNullOfOrNull { o.str(it) } ?: o.str("id") ?: "-"

private fun treeOf(o: JsonObject, depth: Int): MNode {
    val kids = if (depth > 12) emptyList() else
        (o["children"] as? JsonArray)?.mapNotNull { (it as? JsonObject)?.let { c -> treeOf(c, depth + 1) } } ?: emptyList()
    return MNode(nodeLabel(o), kids)
}

fun JsonElement?.toMindTree(): MNode? {
    val o = this as? JsonObject ?: return null
    val nodes = o["nodes"] as? JsonArray
    if (nodes != null) {
        val objs = nodes.mapNotNull { it as? JsonObject }
        if (objs.isEmpty()) return null
        fun parentOf(n: JsonObject) = n.str("parentId") ?: n.str("parent")
        val ids = objs.mapNotNull { it.str("id") }.toSet()
        val byParent = objs.groupBy { parentOf(it) ?: "" }
        val root = objs.firstOrNull { n -> parentOf(n).let { it == null || it !in ids } } ?: objs.first()
        val seen = HashSet<String>()
        fun build(n: JsonObject, d: Int): MNode {
            val id = n.str("id") ?: ""
            if (!seen.add(id) || d > 12) return MNode(nodeLabel(n), emptyList())
            return MNode(nodeLabel(n), (byParent[id] ?: emptyList()).map { build(it, d + 1) })
        }
        return build(root, 0)
    }
    val r = (o["root"] as? JsonObject) ?: o
    if (r["children"] == null && r["label"] == null && r["title"] == null && r["name"] == null) return null
    return treeOf(r, 0)
}
