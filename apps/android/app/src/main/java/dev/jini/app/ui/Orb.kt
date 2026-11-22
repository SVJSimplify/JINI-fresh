package dev.jini.app.ui

import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.rotate
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.sin

@Composable
fun ArcReactor(active: Boolean, busy: Boolean, size: Dp = 260.dp, modifier: Modifier = Modifier) {
    val base = when {
        !active -> J.CyanDim
        busy -> J.Amber
        else -> J.Cyan
    }
    if (rememberReducedMotion()) {
        Canvas(modifier.size(size)) { drawOrb(base, 0f, 0f, 0f, 1f) }
    } else {
        val t = rememberInfiniteTransition(label = "orb")
        val spinMs = if (busy) 2200 else 9000
        val spin by t.animateFloat(0f, 360f, infiniteRepeatable(tween(spinMs, easing = LinearEasing)), label = "spin")
        val counter by t.animateFloat(360f, 0f, infiniteRepeatable(tween(spinMs * 2, easing = LinearEasing)), label = "counter")
        val slow by t.animateFloat(0f, 360f, infiniteRepeatable(tween(60000, easing = LinearEasing)), label = "slow")
        val pulse by t.animateFloat(0.85f, 1f, infiniteRepeatable(tween(1400), RepeatMode.Reverse), label = "pulse")
        Canvas(modifier.size(size)) { drawOrb(base, spin, counter, slow, pulse) }
    }
}

private fun DrawScope.drawOrb(base: Color, spin: Float, counter: Float, slow: Float, pulse: Float) {
    val c = center
    val r = this.size.minDimension / 2f
    drawCircle(Brush.radialGradient(listOf(base.copy(alpha = 0.32f * pulse), Color.Transparent), c, r), r, c)
    drawCircle(base.copy(alpha = 0.45f), r * 0.98f, c, style = Stroke(1.5f))
    rotate(slow, c) {
        val ro = r * 0.92f
        for (i in 0 until 72) {
            val a = i * 2 * PI / 72
            val len = if (i % 6 == 0) r * 0.07f else r * 0.03f
            drawLine(
                base.copy(alpha = if (i % 6 == 0) 0.9f else 0.5f),
                Offset(c.x + (ro * cos(a)).toFloat(), c.y + (ro * sin(a)).toFloat()),
                Offset(c.x + ((ro - len) * cos(a)).toFloat(), c.y + ((ro - len) * sin(a)).toFloat()),
                1.5f
            )
        }
    }
    rotate(spin, c) {
        val rr = r * 0.78f
        repeat(3) { i ->
            drawArc(
                base, i * 120f + 8f, 90f, false,
                Offset(c.x - rr, c.y - rr), Size(rr * 2, rr * 2),
                style = Stroke(r * 0.05f, cap = StrokeCap.Round)
            )
        }
    }
    rotate(counter, c) {
        val rr = r * 0.6f
        for (i in 0 until 24) {
            val a = i * 2 * PI / 24
            val len = if (i % 2 == 0) r * 0.1f else r * 0.05f
            drawLine(
                base.copy(alpha = 0.8f),
                Offset(c.x + (rr * cos(a)).toFloat(), c.y + (rr * sin(a)).toFloat()),
                Offset(c.x + ((rr - len) * cos(a)).toFloat(), c.y + ((rr - len) * sin(a)).toFloat()),
                2.5f
            )
        }
    }
    drawCircle(base.copy(alpha = 0.7f), r * 0.42f, c, style = Stroke(r * 0.02f))
    drawCircle(
        Brush.radialGradient(listOf(Color.White.copy(alpha = 0.95f * pulse), base, Color.Transparent), c, r * 0.33f),
        r * 0.33f, c
    )
}
