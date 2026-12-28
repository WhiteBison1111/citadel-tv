package com.normandytv.app.ui.theme

import android.os.SystemClock
import android.view.KeyEvent as AndroidKeyEvent
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.clickable
import androidx.compose.foundation.focusable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Movie
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil.compose.AsyncImage
import com.normandytv.app.data.MediaItem

object CitadelColors {
    val Background = Color(0xFF09090B)
    val Surface = Color(0xFF14141A)
    val SurfaceElevated = Color(0xFF1C1C24)
    val Border = Color(0x1FFFFFFF)
    val TextPrimary = Color(0xFFF4F4F5)
    val TextSecondary = Color(0xFFA1A1AA)
    val TextMuted = Color(0xFF71717A)
    val Emerald = Color(0xFF34D399)
    val Rose = Color(0xFFFB7185)
    val Amber = Color(0xFFFBBF24)
    val Sky = Color(0xFF38BDF8)
}

fun accentColorFor(key: String): Color = when (key.lowercase()) {
    "gold" -> Color(0xFFFCD34D)
    "blue", "sky" -> Color(0xFF7DD3FC)
    "emerald" -> Color(0xFF6EE7B7)
    "crimson" -> Color(0xFFFB7185)
    "amber" -> Color(0xFFFB923C)
    "ruby" -> Color(0xFFEF4444)
    "violet" -> Color(0xFFA78BFA)
    "magenta" -> Color(0xFFE879F9)
    "indigo" -> Color(0xFF818CF8)
    "cyan" -> Color(0xFF22D3EE)
    "teal" -> Color(0xFF2DD4BF)
    "coral" -> Color(0xFFFF8A80)
    else -> Color.White
}

@Composable
fun CitadelTvTheme(accentTheme: String = "white", content: @Composable () -> Unit) {
    val accent = accentColorFor(accentTheme)
    val fg = if (accent == Color(0xFFEF4444) || accent == Color(0xFF818CF8)) Color.White else Color(0xFF09090B)
    val colors = darkColorScheme(
        primary = accent,
        onPrimary = fg,
        background = CitadelColors.Background,
        surface = CitadelColors.Surface,
        onBackground = CitadelColors.TextPrimary,
        onSurface = CitadelColors.TextPrimary,
    )
    MaterialTheme(colorScheme = colors, content = content)
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
fun TvFocusableCard(
    accentColor: Color,
    modifier: Modifier = Modifier,
    cornerRadius: Dp = 14.dp,
    onClick: () -> Unit,
    onLongClick: (() -> Unit)? = null,
    content: @Composable BoxScope.(focused: Boolean) -> Unit,
) {
    var focused by remember { mutableStateOf(false) }
    var longPressConsumed by remember { mutableStateOf(false) }
    var lastLongClickMs by remember { mutableLongStateOf(0L) }
    val fireLongClick: (() -> Unit)? = onLongClick?.let { cb ->
        {
            lastLongClickMs = SystemClock.uptimeMillis()
            cb()
        }
    }
    val scale by animateFloatAsState(
        targetValue = if (focused) 1.045f else 1f,
        animationSpec = tween(durationMillis = 120),
        label = "cardScale",
    )
    val shape = RoundedCornerShape(cornerRadius)
    val interaction = remember { MutableInteractionSource() }

    val keyModifier = if (fireLongClick != null) {
        Modifier.onPreviewKeyEvent { evt ->
            val code = evt.nativeKeyEvent.keyCode
            val isOk = code == AndroidKeyEvent.KEYCODE_DPAD_CENTER ||
                code == AndroidKeyEvent.KEYCODE_ENTER ||
                code == AndroidKeyEvent.KEYCODE_NUMPAD_ENTER
            when (evt.type) {
                KeyEventType.KeyDown -> {
                    if (code == AndroidKeyEvent.KEYCODE_MENU || code == AndroidKeyEvent.KEYCODE_INFO) {
                        fireLongClick()
                        return@onPreviewKeyEvent true
                    }
                    if (isOk) {
                        if (!longPressConsumed && (evt.nativeKeyEvent.isLongPress || evt.nativeKeyEvent.repeatCount >= 4)) {
                            longPressConsumed = true
                            fireLongClick()
                            return@onPreviewKeyEvent true
                        }
                        if (longPressConsumed) return@onPreviewKeyEvent true
                    }
                }
                KeyEventType.KeyUp -> {
                    if (longPressConsumed && isOk) {
                        longPressConsumed = false
                        return@onPreviewKeyEvent true
                    }
                }
            }
            false
        }
    } else {
        Modifier
    }

    Box(
        modifier = modifier
            .graphicsLayer {
                scaleX = scale
                scaleY = scale
            }
            .clip(shape)
            .background(CitadelColors.Surface)
            .border(
                width = if (focused) 2.5.dp else 1.dp,
                color = if (focused) accentColor else CitadelColors.Border,
                shape = shape,
            )
            .onFocusChanged { focused = it.isFocused }
            .then(keyModifier)
            .combinedClickable(
                interactionSource = interaction,
                indication = null,
                onClick = {
                    if (SystemClock.uptimeMillis() - lastLongClickMs > 500L) {
                        onClick()
                    }
                },
                onLongClick = fireLongClick,
            )
            .focusable(interactionSource = interaction),
    ) {
        content(focused)
    }
}

@Composable
fun TvPillButton(
    label: String,
    accentColor: Color,
    modifier: Modifier = Modifier,
    icon: ImageVector? = null,
    selected: Boolean = false,
    compact: Boolean = false,
    onClick: () -> Unit,
) {
    var focused by remember { mutableStateOf(false) }
    val scale by animateFloatAsState(
        targetValue = if (focused) (if (selected) 1.06f else if (compact) 1.03f else 1.04f) else 1f,
        animationSpec = tween(durationMillis = 110),
        label = "pillScale",
    )
    val bg = when {
        focused && selected -> accentColor
        selected -> accentColor.copy(alpha = 0.9f)
        focused -> Color.White.copy(alpha = 0.22f)
        else -> Color(0xFF1A1A22)
    }
    val fg = when {
        selected -> if (accentColor == Color(0xFFEF4444) || accentColor == Color(0xFF818CF8)) Color.White else Color(0xFF09090B)
        else -> Color.White
    }
    val focusBorderColor = if (selected) {
        if (accentColor == Color.White) CitadelColors.Sky else Color.White
    } else {
        accentColor
    }
    val shape = RoundedCornerShape(50)

    Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.Center,
        modifier = modifier
            .graphicsLayer {
                scaleX = scale
                scaleY = scale
            }
            .clip(shape)
            .background(bg)
            .border(
                width = if (focused) (if (selected) 2.5.dp else if (compact) 2.dp else 2.5.dp) else 1.dp,
                color = if (focused) focusBorderColor else if (selected) Color.Transparent else CitadelColors.Border,
                shape = shape,
            )
            .onFocusChanged { focused = it.isFocused }
            .clickable(onClick = onClick)
            .focusable()
            .padding(
                horizontal = when {
                    label.isBlank() && compact -> 8.dp
                    label.isBlank() -> 10.dp
                    compact -> 11.dp
                    else -> 16.dp
                },
                vertical = if (compact) 6.dp else 9.dp,
            ),
    ) {
        if (icon != null) {
            Icon(
                icon,
                contentDescription = label.ifBlank { null },
                tint = fg,
                modifier = Modifier.size(if (compact) 14.dp else 16.dp),
            )
            if (label.isNotBlank()) Spacer(Modifier.width(if (compact) 5.dp else 6.dp))
        }
        if (label.isNotBlank()) {
            Text(
                text = label,
                color = fg,
                fontSize = if (compact) 11.5.sp else 13.sp,
                fontWeight = if (selected || focused) FontWeight.Bold else FontWeight.SemiBold,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
    }
}

@Composable
fun TvSectionHeader(title: String, badge: String? = null, trailing: String? = null) {
    Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.SpaceBetween,
        modifier = Modifier
            .fillMaxWidth()
            .padding(bottom = 8.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(title, color = Color.White, fontSize = 17.sp, fontWeight = FontWeight.Bold)
            if (!badge.isNullOrBlank()) {
                Box(
                    modifier = Modifier
                        .clip(RoundedCornerShape(50))
                        .background(Color.White.copy(alpha = 0.08f))
                        .padding(horizontal = 8.dp, vertical = 2.dp),
                ) {
                    Text(badge, color = CitadelColors.TextSecondary, fontSize = 10.sp, fontWeight = FontWeight.SemiBold)
                }
            }
        }
        if (!trailing.isNullOrBlank()) {
            Text(trailing, color = CitadelColors.TextMuted, fontSize = 11.sp)
        }
    }
}

@Composable
fun TvPosterCard(
    item: MediaItem,
    width: Dp,
    accentColor: Color,
    modifier: Modifier = Modifier,
    compact: Boolean = width != Dp.Unspecified && width <= 104.dp,
    onClick: () -> Unit,
) {
    val sizeModifier = if (width != Dp.Unspecified) modifier.width(width) else modifier.fillMaxWidth()
    TvFocusableCard(
        accentColor = accentColor,
        modifier = sizeModifier,
        cornerRadius = if (compact) 10.dp else 14.dp,
        onClick = onClick,
    ) {
        Column {
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .aspectRatio(2f / 3f)
                    .background(Color(0xFF1A1A22)),
            ) {
                val url = item.thumbUrl
                if (!url.isNullOrBlank()) {
                    AsyncImage(
                        model = url,
                        contentDescription = item.name,
                        contentScale = ContentScale.Crop,
                        modifier = Modifier.fillMaxSize(),
                    )
                } else {
                    Icon(
                        Icons.Rounded.Movie,
                        contentDescription = null,
                        tint = CitadelColors.TextMuted,
                        modifier = Modifier
                            .align(Alignment.Center)
                            .size(if (compact) 24.dp else 32.dp),
                    )
                }
                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(if (compact) 32.dp else 44.dp)
                        .align(Alignment.BottomCenter)
                        .background(Brush.verticalGradient(listOf(Color.Transparent, Color(0xBB000000)))),
                )
                if (!item.imdbRating.isNullOrBlank()) {
                    Box(
                        modifier = Modifier
                            .align(Alignment.TopEnd)
                            .padding(if (compact) 4.dp else 6.dp)
                            .clip(RoundedCornerShape(if (compact) 5.dp else 6.dp))
                            .background(Color(0xCC09090B))
                            .padding(
                                horizontal = if (compact) 4.dp else 6.dp,
                                vertical = if (compact) 1.dp else 2.dp,
                            ),
                    ) {
                        Text(
                            "★ ${item.imdbRating}",
                            color = accentColor,
                            fontSize = if (compact) 8.5.sp else 10.sp,
                            fontWeight = FontWeight.Bold,
                        )
                    }
                }
            }
            Column(
                Modifier.padding(
                    horizontal = if (compact) 6.dp else 8.dp,
                    vertical = if (compact) 5.dp else 7.dp,
                ),
            ) {
                Text(
                    item.name,
                    color = Color.White,
                    fontSize = if (compact) 10.5.sp else 12.sp,
                    fontWeight = FontWeight.SemiBold,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                Text(
                    listOfNotNull(
                        item.releaseInfo?.take(4),
                        if (item.isSeries) "TV Series" else "Movie",
                    ).joinToString(" · "),
                    color = CitadelColors.TextSecondary,
                    fontSize = if (compact) 8.5.sp else 10.sp,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
        }
    }
}
