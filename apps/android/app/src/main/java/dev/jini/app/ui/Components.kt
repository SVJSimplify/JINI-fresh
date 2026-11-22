package dev.jini.app.ui

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.jini.app.Item
import dev.jini.app.JiniViewModel
import dev.jini.app.LinkState

fun Modifier.holo(accent: Color = J.Cyan): Modifier = this.drawBehind {
    val w = size.width
    val h = size.height
    val k = 12.dp.toPx()
    val sw = 2.dp.toPx()
    drawRect(accent.copy(alpha = 0.28f), style = Stroke(1.dp.toPx()))
    val bright = accent.copy(alpha = 0.95f)
    drawLine(bright, Offset(0f, 0f), Offset(k, 0f), sw)
    drawLine(bright, Offset(0f, 0f), Offset(0f, k), sw)
    drawLine(bright, Offset(w, 0f), Offset(w - k, 0f), sw)
    drawLine(bright, Offset(w, 0f), Offset(w, k), sw)
    drawLine(bright, Offset(0f, h), Offset(k, h), sw)
    drawLine(bright, Offset(0f, h), Offset(0f, h - k), sw)
    drawLine(bright, Offset(w, h), Offset(w - k, h), sw)
    drawLine(bright, Offset(w, h), Offset(w, h - k), sw)
}

@Composable
fun HudBackdrop(modifier: Modifier = Modifier) {
    Canvas(modifier.fillMaxSize()) {
        val step = 32.dp.toPx()
        val line = J.Cyan.copy(alpha = 0.05f)
        var x = 0f
        while (x < size.width) {
            drawLine(line, Offset(x, 0f), Offset(x, size.height), 1f)
            x += step
        }
        var y = 0f
        while (y < size.height) {
            drawLine(line, Offset(0f, y), Offset(size.width, y), 1f)
            y += step
        }
        val c = Offset(size.width / 2f, size.height * 0.36f)
        val base = size.minDimension * 0.5f
        for (i in 1..4) drawCircle(J.Cyan.copy(alpha = 0.07f), base * i * 0.45f, c, style = Stroke(1f))
    }
}

@Composable
fun LinkPill(state: LinkState, mode: String) {
    val (txt, col) = when (state) {
        LinkState.Connected -> "LINKED / $mode" to J.Cyan
        LinkState.Connecting -> "CONNECTING" to J.Amber
        LinkState.Disconnected -> "OFFLINE" to J.Muted
    }
    Text(
        txt,
        color = col,
        fontSize = 11.sp,
        fontFamily = J.Mono,
        letterSpacing = 2.sp,
        modifier = Modifier
            .border(1.dp, col, RoundedCornerShape(50))
            .padding(horizontal = 10.dp, vertical = 3.dp)
    )
}

@Composable
fun TopBar(vm: JiniViewModel) {
    Row(
        Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.SpaceBetween
    ) {
        Text("J.I.N.I", color = J.Cyan, fontSize = 16.sp, fontWeight = FontWeight.Bold, letterSpacing = 4.sp, fontFamily = J.Mono)
        LinkPill(vm.link, vm.linkMode)
    }
}

@Composable
fun Stat(label: String, value: Int, modifier: Modifier = Modifier) {
    Column(modifier, horizontalAlignment = Alignment.CenterHorizontally) {
        Text("%02d".format(value), color = J.Cyan, fontSize = 26.sp, fontFamily = J.Mono, fontWeight = FontWeight.Bold)
        Text(label, color = J.Muted, fontSize = 10.sp, fontFamily = J.Mono, letterSpacing = 2.sp)
    }
}

@Composable
fun SectionLabel(t: String) {
    Text(t.uppercase(), color = J.Amber, fontSize = 12.sp, letterSpacing = 2.sp, fontFamily = J.Mono)
}

@Composable
fun MonoRow(label: String, value: String) {
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
        Text(label, color = J.Muted, fontSize = 12.sp, fontFamily = J.Mono, letterSpacing = 1.sp)
        Text(value, color = J.Text, fontSize = 12.sp, fontFamily = J.Mono)
    }
}

@Composable
fun ItemCard(i: Item, onClick: (() -> Unit)? = null) {
    Column(
        Modifier
            .fillMaxWidth()
            .background(J.Surface2.copy(alpha = 0.6f), RoundedCornerShape(4.dp))
            .border(1.dp, J.CyanDim.copy(alpha = 0.6f), RoundedCornerShape(4.dp))
            .let { if (onClick != null) it.clickable(onClick = onClick) else it }
            .padding(12.dp)
    ) {
        Text(i.title, color = J.Text, fontSize = 15.sp, fontWeight = FontWeight.Medium)
        if (i.detail.isNotBlank()) Text(i.detail, color = J.Muted, fontSize = 12.sp, fontFamily = J.Mono)
    }
}

@Composable
fun fieldColors() = OutlinedTextFieldDefaults.colors(
    focusedBorderColor = J.Cyan,
    unfocusedBorderColor = J.CyanDim,
    focusedTextColor = J.Text,
    unfocusedTextColor = J.Text,
    cursorColor = J.Cyan,
    focusedLabelColor = J.Cyan,
    unfocusedLabelColor = J.Muted
)

@Composable
fun Field(label: String, value: String, onChange: (String) -> Unit, secret: Boolean = false, hint: String? = null) {
    OutlinedTextField(
        value = value,
        onValueChange = onChange,
        label = { Text(label) },
        placeholder = hint?.let { { Text(it, color = J.Muted) } },
        singleLine = true,
        modifier = Modifier.fillMaxWidth(),
        colors = fieldColors(),
        visualTransformation = if (secret) PasswordVisualTransformation() else VisualTransformation.None
    )
}
