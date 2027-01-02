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
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Movie
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.luminance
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

data class AccentPalette(
    val id: String,
    val label: String,
    val primary: Color,
    val secondary: Color? = null,
    val tertiary: Color? = null,
    val group: String = "classic",
) {
    val isGradient: Boolean get() = secondary != null
    val swatchColors: List<Color> get() = listOfNotNull(primary, secondary, tertiary)
    fun brush(alpha: Float = 1f): Brush {
        val stops = swatchColors.map { it.copy(alpha = alpha) }
        return if (stops.size >= 2) Brush.linearGradient(stops) else Brush.linearGradient(listOf(primary.copy(alpha = alpha), primary.copy(alpha = alpha)))
    }
}

val ALL_ACCENT_PALETTES: List<AccentPalette> = listOf(
    // Classic solids
    AccentPalette("white", "Pure White", Color(0xFFFFFFFF), group = "classic"),
    AccentPalette("gold", "Cinema Gold", Color(0xFFFCD34D), group = "classic"),
    AccentPalette("amber", "Sunset Amber", Color(0xFFFB923C), group = "classic"),
    AccentPalette("crimson", "Velvet Rose", Color(0xFFFB7185), group = "classic"),
    AccentPalette("ruby", "Cinema Red", Color(0xFFEF4444), group = "classic"),
    AccentPalette("violet", "Royal Violet", Color(0xFFA78BFA), group = "classic"),
    AccentPalette("magenta", "Neon Magenta", Color(0xFFE879F9), group = "classic"),
    AccentPalette("indigo", "Midnight Indigo", Color(0xFF818CF8), group = "classic"),
    AccentPalette("blue", "Arctic Blue", Color(0xFF7DD3FC), group = "classic"),
    AccentPalette("cyan", "Electric Cyan", Color(0xFF22D3EE), group = "classic"),
    AccentPalette("teal", "Ocean Teal", Color(0xFF2DD4BF), group = "classic"),
    AccentPalette("emerald", "Live Emerald", Color(0xFF6EE7B7), group = "classic"),
    AccentPalette("champagne", "Champagne", Color(0xFFF5E1B8), group = "classic"),
    AccentPalette("silver", "Sterling Silver", Color(0xFFCBD5E1), group = "classic"),
    AccentPalette("slate", "Blue Slate", Color(0xFF94A3B8), group = "classic"),

    // Vibrant solids
    AccentPalette("coral", "Coral Reef", Color(0xFFFF8A80), group = "vibrant"),
    AccentPalette("lime", "Lime Zest", Color(0xFFBEF264), group = "vibrant"),
    AccentPalette("copper", "Burnished Copper", Color(0xFFD97706), group = "vibrant"),
    AccentPalette("electric-blue", "Electric Blue", Color(0xFF3B82F6), group = "vibrant"),
    AccentPalette("cobalt", "Deep Cobalt", Color(0xFF6366F1), group = "vibrant"),
    AccentPalette("hot-pink", "Hot Pink", Color(0xFFEC4899), group = "vibrant"),
    AccentPalette("neon-green", "Neon Matrix", Color(0xFF22C55E), group = "vibrant"),
    AccentPalette("turquoise", "Turquoise", Color(0xFF14B8A6), group = "vibrant"),
    AccentPalette("orchid", "Electric Orchid", Color(0xFFC084FC), group = "vibrant"),
    AccentPalette("scarlet", "Scarlet Blaze", Color(0xFFF43F5E), group = "vibrant"),
    AccentPalette("sunflower", "Sunflower", Color(0xFFEAB308), group = "vibrant"),
    AccentPalette("bronze", "Warm Bronze", Color(0xFFB45309), group = "vibrant"),
    AccentPalette("ice-blue", "Glacier Ice", Color(0xFF38BDF8), group = "vibrant"),
    AccentPalette("berry", "Wild Berry", Color(0xFFD946EF), group = "vibrant"),
    AccentPalette("jade", "Imperial Jade", Color(0xFF10B981), group = "vibrant"),

    // Pastel & Cozy solids
    AccentPalette("peach", "Warm Peach", Color(0xFFFDBA74), group = "pastel"),
    AccentPalette("mint", "Fresh Mint", Color(0xFF86EFAC), group = "pastel"),
    AccentPalette("mint-cream", "Mint Cream", Color(0xFFA7F3D0), group = "pastel"),
    AccentPalette("olive", "Olive Grove", Color(0xFFA3B18A), group = "pastel"),
    AccentPalette("sand", "Desert Sand", Color(0xFFE7C9A9), group = "pastel"),
    AccentPalette("sky", "Clear Sky", Color(0xFF93C5FD), group = "pastel"),
    AccentPalette("periwinkle", "Periwinkle", Color(0xFFC4B5FD), group = "pastel"),
    AccentPalette("lilac", "Lilac Haze", Color(0xFFD8B4FE), group = "pastel"),
    AccentPalette("blush", "Rose Blush", Color(0xFFFBCFE8), group = "pastel"),
    AccentPalette("sakura", "Sakura Pink", Color(0xFFF9A8D4), group = "pastel"),

    // Multi-Color Gradients (2-color & 3-color blends)
    AccentPalette("aurora", "Aurora Borealis", Color(0xFF34D399), Color(0xFF818CF8), group = "multicolor"),
    AccentPalette("sunset", "Miami Sunset", Color(0xFFF472B6), Color(0xFFFBBF24), group = "multicolor"),
    AccentPalette("tangerine", "Tangerine Pop", Color(0xFFFB7185), Color(0xFFFB923C), group = "multicolor"),
    AccentPalette("prism", "Prism Rainbow", Color(0xFFFF6B6B), Color(0xFFFCD34D), Color(0xFF38BDF8), group = "multicolor"),
    AccentPalette("cyberpunk", "Cyberpunk", Color(0xFFEC4899), Color(0xFFA855F7), Color(0xFF22D3EE), group = "multicolor"),
    AccentPalette("northern-lights", "Northern Lights", Color(0xFF34D399), Color(0xFF22D3EE), Color(0xFF818CF8), group = "multicolor"),
    AccentPalette("solar-flare", "Solar Flare", Color(0xFFEF4444), Color(0xFFF97316), Color(0xFFFDE047), group = "multicolor"),
    AccentPalette("synthwave", "Synthwave", Color(0xFFE879F9), Color(0xFFFB7185), Color(0xFFFBBF24), group = "multicolor"),
    AccentPalette("oceanic", "Deep Ocean", Color(0xFF3B82F6), Color(0xFF22D3EE), Color(0xFF2DD4BF), group = "multicolor"),
    AccentPalette("cotton-candy", "Cotton Candy", Color(0xFFF472B6), Color(0xFFC4B5FD), Color(0xFF7DD3FC), group = "multicolor"),
    AccentPalette("tropical", "Tropical Punch", Color(0xFF2DD4BF), Color(0xFFBEF264), Color(0xFFFB7185), group = "multicolor"),
    AccentPalette("royal-gold", "Royal Gold", Color(0xFF6366F1), Color(0xFFA78BFA), Color(0xFFFCD34D), group = "multicolor"),
    AccentPalette("nebula", "Cosmic Nebula", Color(0xFF818CF8), Color(0xFFE879F9), Color(0xFFFB7185), group = "multicolor"),
    AccentPalette("emerald-gold", "Gilded Forest", Color(0xFF10B981), Color(0xFF84CC16), Color(0xFFFCD34D), group = "multicolor"),
    AccentPalette("berry-blast", "Berry Blast", Color(0xFFF43F5E), Color(0xFFD946EF), Color(0xFF818CF8), group = "multicolor"),

    // Seasonal palettes
    AccentPalette("winter-frost", "Winter Frost", Color(0xFFBAE6FD), Color(0xFFC7D2FE), group = "seasonal"),
    AccentPalette("holiday", "Holiday Red & Holly", Color(0xFFF87171), Color(0xFF4ADE80), group = "seasonal"),
    AccentPalette("candy-cane", "Candy Cane", Color(0xFFFDA4AF), Color(0xFFF9FAFB), group = "seasonal"),
    AccentPalette("pumpkin", "Pumpkin Spice", Color(0xFFFB923C), Color(0xFFB45309), group = "seasonal"),
    AccentPalette("autumn-leaf", "Autumn Leaf", Color(0xFFF59E0B), Color(0xFFDC2626), group = "seasonal"),
    AccentPalette("spooky-orange", "Spooky Orange", Color(0xFFF97316), Color(0xFFA855F7), group = "seasonal"),
    AccentPalette("valentine", "Valentine Rose", Color(0xFFFB7185), Color(0xFFF472B6), group = "seasonal"),
    AccentPalette("new-year-gold", "New Year Gold", Color(0xFFFDE047), Color(0xFFFACC15), group = "seasonal"),
    AccentPalette("firework", "Firework Fizz", Color(0xFF60A5FA), Color(0xFFF472B6), group = "seasonal"),
)

private val ACCENT_PALETTE_MAP: Map<String, AccentPalette> = ALL_ACCENT_PALETTES.associateBy { it.id }

fun accentPaletteFor(key: String): AccentPalette =
    ACCENT_PALETTE_MAP[key.trim().lowercase()] ?: ALL_ACCENT_PALETTES.first()

fun accentColorFor(key: String): Color = accentPaletteFor(key).primary

fun readableOnAccent(colors: List<Color>): Color {
    if (colors.isEmpty()) return Color(0xFF09090B)
    val avgLum = colors.map { it.luminance() }.average().toFloat()
    return if (avgLum < 0.34f) Color.White else Color(0xFF09090B)
}

val LocalAccentPalette = staticCompositionLocalOf { ALL_ACCENT_PALETTES.first() }

@Composable
fun CitadelTvTheme(accentTheme: String = "white", content: @Composable () -> Unit) {
    val palette = accentPaletteFor(accentTheme)
    val accent = palette.primary
    val fg = readableOnAccent(palette.swatchColors)
    val colors = darkColorScheme(
        primary = accent,
        onPrimary = fg,
        background = CitadelColors.Background,
        surface = CitadelColors.Surface,
        onBackground = CitadelColors.TextPrimary,
        onSurface = CitadelColors.TextPrimary,
    )
    CompositionLocalProvider(LocalAccentPalette provides palette) {
        MaterialTheme(colorScheme = colors, content = content)
    }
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

    val activePalette = LocalAccentPalette.current
    val useGradientBorder = focused && activePalette.isGradient && accentColor == activePalette.primary
    val borderModifier = if (useGradientBorder) {
        Modifier.border(width = 2.5.dp, brush = activePalette.brush(), shape = shape)
    } else {
        Modifier.border(
            width = if (focused) 2.5.dp else 1.dp,
            color = if (focused) accentColor else CitadelColors.Border,
            shape = shape,
        )
    }

    Box(
        modifier = modifier
            .graphicsLayer {
                scaleX = scale
                scaleY = scale
            }
            .clip(shape)
            .background(CitadelColors.Surface)
            .then(borderModifier)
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
    swatchColors: List<Color>? = null,
    selected: Boolean = false,
    compact: Boolean = false,
    onClick: () -> Unit,
) {
    var focused by remember { mutableStateOf(false) }
    val activePalette = LocalAccentPalette.current
    val useActiveGradient = activePalette.isGradient && accentColor == activePalette.primary
    val scale by animateFloatAsState(
        targetValue = if (focused) (if (selected) 1.06f else if (compact) 1.03f else 1.04f) else 1f,
        animationSpec = tween(durationMillis = 110),
        label = "pillScale",
    )
    val bgModifier = when {
        selected && useActiveGradient -> Modifier.background(activePalette.brush(if (focused) 1f else 0.92f))
        focused && selected -> Modifier.background(accentColor)
        selected -> Modifier.background(accentColor.copy(alpha = 0.9f))
        focused -> Modifier.background(Color.White.copy(alpha = 0.22f))
        else -> Modifier.background(Color(0xFF1A1A22))
    }
    val fg = when {
        selected && useActiveGradient -> readableOnAccent(activePalette.swatchColors)
        selected -> readableOnAccent(listOf(accentColor))
        else -> Color.White
    }
    val focusBorderColor = if (selected) {
        if (accentColor == Color.White && !useActiveGradient) CitadelColors.Sky else Color.White
    } else {
        accentColor
    }
    val shape = RoundedCornerShape(50)
    val borderWidth = if (focused) (if (selected) 2.5.dp else if (compact) 2.dp else 2.5.dp) else 1.dp
    val borderModifier = if (focused && !selected && useActiveGradient) {
        Modifier.border(width = borderWidth, brush = activePalette.brush(), shape = shape)
    } else {
        Modifier.border(
            width = borderWidth,
            color = if (focused) focusBorderColor else if (selected) Color.Transparent else CitadelColors.Border,
            shape = shape,
        )
    }

    Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.Center,
        modifier = modifier
            .graphicsLayer {
                scaleX = scale
                scaleY = scale
            }
            .clip(shape)
            .then(bgModifier)
            .then(borderModifier)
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
        if (!swatchColors.isNullOrEmpty()) {
            val dotMod = if (swatchColors.size >= 2) {
                Modifier.background(Brush.linearGradient(swatchColors), CircleShape)
            } else {
                Modifier.background(swatchColors.first(), CircleShape)
            }
            Box(
                modifier = Modifier
                    .size(if (compact) 10.dp else 12.dp)
                    .then(dotMod)
                    .border(
                        width = 1.dp,
                        color = if (selected) fg.copy(alpha = 0.45f) else Color.White.copy(alpha = 0.4f),
                        shape = CircleShape,
                    ),
            )
            if (label.isNotBlank()) Spacer(Modifier.width(if (compact) 5.dp else 7.dp))
        } else if (icon != null) {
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
