package dev.jini.app.ui

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color

object J {
    val Bg = Color(0xFF04090F)
    val Surface = Color(0xFF0A1621)
    val Surface2 = Color(0xFF112333)
    val Cyan = Color(0xFF00E5FF)
    val CyanDim = Color(0xFF0A7C8C)
    val Amber = Color(0xFFFFB300)
    val Text = Color(0xFFD7F4FA)
    val Muted = Color(0xFF6E8E99)
    val Danger = Color(0xFFFF5C5C)
}

private val scheme = darkColorScheme(
    primary = J.Cyan,
    onPrimary = J.Bg,
    secondary = J.Amber,
    onSecondary = J.Bg,
    background = J.Bg,
    onBackground = J.Text,
    surface = J.Surface,
    onSurface = J.Text,
    surfaceVariant = J.Surface2,
    onSurfaceVariant = J.Muted,
    outline = J.CyanDim,
    error = J.Danger
)

@Composable
fun JiniTheme(content: @Composable () -> Unit) {
    MaterialTheme(colorScheme = scheme, content = content)
}
