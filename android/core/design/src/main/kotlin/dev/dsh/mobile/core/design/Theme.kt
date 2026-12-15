package dev.dsh.mobile.core.design

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Shapes
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

/** DeepSeek Harness's radius scale, mirrored from the web tokens. */
object DshRadius {
    val xs = 4.dp
    val sm = 8.dp
    val md = 12.dp
    val lg = 16.dp
    val xl = 20.dp
    val xxl = 28.dp
}

/** One spacing scale for every screen. */
object DshSpace {
    val xs = 4.dp
    val sm = 8.dp
    val md = 12.dp
    val lg = 16.dp
    val xl = 24.dp
    val xxl = 32.dp
}

private val Light = lightColorScheme(
    primary = Color(0xFF2F5FD0),
    onPrimary = Color.White,
    primaryContainer = Color(0xFFDCE6FF),
    onPrimaryContainer = Color(0xFF0B2B66),
    secondary = Color(0xFF5A6472),
    onSecondary = Color.White,
    background = Color(0xFFF6F6F4),
    onBackground = Color(0xFF1A1C1E),
    surface = Color(0xFFFCFCFB),
    onSurface = Color(0xFF1A1C1E),
    surfaceVariant = Color(0xFFEDEEEC),
    onSurfaceVariant = Color(0xFF5A6472),
    outline = Color(0xFFC9CBC8),
    outlineVariant = Color(0xFFE1E2DF),
    error = Color(0xFFB3261E),
    onError = Color.White,
    errorContainer = Color(0xFFF9DEDC),
    onErrorContainer = Color(0xFF410E0B),
)

private val Dark = darkColorScheme(
    primary = Color(0xFF9DB8FF),
    onPrimary = Color(0xFF0A2A66),
    primaryContainer = Color(0xFF1D3E7A),
    onPrimaryContainer = Color(0xFFDCE6FF),
    secondary = Color(0xFFB9C2D0),
    onSecondary = Color(0xFF243040),
    background = Color(0xFF101113),
    onBackground = Color(0xFFE6E7E9),
    surface = Color(0xFF191B1E),
    onSurface = Color(0xFFE6E7E9),
    surfaceVariant = Color(0xFF26282C),
    onSurfaceVariant = Color(0xFFB4B8BE),
    outline = Color(0xFF4A4D52),
    outlineVariant = Color(0xFF2E3135),
    error = Color(0xFFF2B8B5),
    onError = Color(0xFF601410),
    errorContainer = Color(0xFF8C1D18),
    onErrorContainer = Color(0xFFF9DEDC),
)

private val DshShapes = Shapes(
    extraSmall = RoundedCornerShape(DshRadius.xs),
    small = RoundedCornerShape(DshRadius.sm),
    medium = RoundedCornerShape(DshRadius.md),
    large = RoundedCornerShape(DshRadius.lg),
    extraLarge = RoundedCornerShape(DshRadius.xxl),
)

private val DshTypography = Typography(
    titleLarge = TextStyle(fontSize = 20.sp, lineHeight = 26.sp, fontWeight = FontWeight.SemiBold),
    titleMedium = TextStyle(fontSize = 16.sp, lineHeight = 22.sp, fontWeight = FontWeight.SemiBold),
    bodyLarge = TextStyle(fontSize = 16.sp, lineHeight = 24.sp),
    bodyMedium = TextStyle(fontSize = 15.sp, lineHeight = 22.sp),
    bodySmall = TextStyle(fontSize = 13.sp, lineHeight = 18.sp),
    labelLarge = TextStyle(fontSize = 15.sp, lineHeight = 20.sp, fontWeight = FontWeight.Medium),
    labelMedium = TextStyle(fontSize = 13.sp, lineHeight = 18.sp, fontWeight = FontWeight.Medium),
    labelSmall = TextStyle(fontSize = 12.sp, lineHeight = 16.sp),
)

@Composable
fun DshTheme(darkTheme: Boolean = isSystemInDarkTheme(), content: @Composable () -> Unit) {
    MaterialTheme(
        colorScheme = if (darkTheme) Dark else Light,
        typography = DshTypography,
        shapes = DshShapes,
        content = content,
    )
}
