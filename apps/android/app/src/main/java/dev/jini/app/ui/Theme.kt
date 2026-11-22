package dev.jini.app.ui

import android.provider.Settings
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.unit.sp

object J {
    val Bg = Color(0xFF030812)
    val Surface = Color(0xFF07121F)
    val Surface2 = Color(0xFF0C1D2E)
    val Cyan = Color(0xFF2DE2FF)
    val CyanDim = Color(0xFF0F6F82)
    val Amber = Color(0xFFFFB020)
    val Text = Color(0xFFCDEFF7)
    val Muted = Color(0xFF5F8794)
    val Danger = Color(0xFFFF5C5C)
    val Mono = FontFamily.Monospace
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

private val type = Typography(
    bodyLarge = TextStyle(fontFamily = FontFamily.Default, fontSize = 15.sp, color = J.Text),
    bodyMedium = TextStyle(fontFamily = FontFamily.Default, fontSize = 14.sp, color = J.Text),
    labelLarge = TextStyle(fontFamily = J.Mono, fontSize = 13.sp, letterSpacing = 1.sp),
    labelMedium = TextStyle(fontFamily = J.Mono, fontSize = 12.sp, letterSpacing = 1.sp)
)

@Composable
fun rememberReducedMotion(): Boolean {
    val ctx = LocalContext.current
    return remember {
        Settings.Global.getFloat(ctx.contentResolver, Settings.Global.ANIMATOR_DURATION_SCALE, 1f) == 0f
    }
}

@Composable
fun JiniTheme(content: @Composable () -> Unit) {
    MaterialTheme(colorScheme = scheme, typography = type, content = content)
}
