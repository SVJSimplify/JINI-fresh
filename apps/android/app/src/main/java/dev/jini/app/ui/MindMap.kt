package dev.jini.app.ui

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.gestures.detectTransformGestures
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.withTransform
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.drawText
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.sp
import dev.jini.app.MNode
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.sin

private class Placed(val label: String, val pos: Offset, val depth: Int, val parent: Offset?)

private fun leaves(n: MNode): Int = if (n.children.isEmpty()) 1 else n.children.sumOf { leaves(it) }

private fun layout(root: MNode, ring: Float): List<Placed> {
    val out = ArrayList<Placed>()
    fun place(n: MNode, depth: Int, a0: Double, a1: Double, parent: Offset?) {
        val mid = (a0 + a1) / 2
        val pos = if (depth == 0) Offset.Zero else Offset((ring * depth * cos(mid)).toFloat(), (ring * depth * sin(mid)).toFloat())
        out.add(Placed(n.label, pos, depth, parent))
        val total = leaves(n).toDouble()
        var a = a0
        for (c in n.children) {
            val span = (a1 - a0) * leaves(c) / total
            place(c, depth + 1, a, a + span, pos)
            a += span
        }
    }
    place(root, 0, 0.0, 2 * PI, null)
    return out
}

@Composable
fun MindMapView(root: MNode, modifier: Modifier = Modifier) {
    var scale by remember { mutableFloatStateOf(1f) }
    var pan by remember { mutableStateOf(Offset.Zero) }
    val measurer = rememberTextMeasurer()
    val placed = remember(root) { layout(root, 170f) }
    val depthColors = listOf(J.Amber, J.Cyan, Color(0xFF4DD0E1), Color(0xFF80DEEA))

    Canvas(
        modifier
            .fillMaxSize()
            .pointerInput(Unit) {
                detectTransformGestures { centroid, p, zoom, _ ->
                    val ns = (scale * zoom).coerceIn(0.3f, 4f)
                    val k = ns / scale
                    val c = Offset(size.width / 2f, size.height / 2f)
                    val rel = centroid - c
                    pan = rel - (rel - pan) * k + p
                    scale = ns
                }
            }
    ) {
        withTransform({
            translate(center.x + pan.x, center.y + pan.y)
            scale(scale, scale, Offset.Zero)
        }) {
            placed.forEach { n ->
                n.parent?.let { drawLine(J.CyanDim.copy(alpha = 0.7f), it, n.pos, 1.5f) }
            }
            placed.forEach { n ->
                val col = depthColors[n.depth.coerceAtMost(depthColors.lastIndex)]
                val rad = if (n.depth == 0) 16f else 9f
                drawCircle(col.copy(alpha = 0.25f), rad * 1.9f, n.pos)
                drawCircle(col, rad, n.pos, style = Stroke(2.5f))
                drawCircle(col, rad * 0.4f, n.pos)
                val layoutRes = measurer.measure(
                    n.label,
                    TextStyle(color = J.Text, fontSize = if (n.depth == 0) 14.sp else 11.sp, fontFamily = FontFamily.Monospace),
                    overflow = TextOverflow.Ellipsis,
                    maxLines = 2,
                    constraints = Constraints(maxWidth = 180)
                )
                drawText(layoutRes, topLeft = Offset(n.pos.x - layoutRes.size.width / 2f, n.pos.y + rad + 4f))
            }
        }
    }
}
