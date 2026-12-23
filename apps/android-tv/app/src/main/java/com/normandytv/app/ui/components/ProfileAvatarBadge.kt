package com.normandytv.app.ui.components

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.AutoAwesome
import androidx.compose.material.icons.rounded.EmojiEvents
import androidx.compose.material.icons.rounded.Face
import androidx.compose.material.icons.rounded.LocalActivity
import androidx.compose.material.icons.rounded.Movie
import androidx.compose.material.icons.rounded.Pets
import androidx.compose.material.icons.rounded.RocketLaunch
import androidx.compose.material.icons.rounded.Shield
import androidx.compose.material.icons.rounded.SportsBasketball
import androidx.compose.material.icons.rounded.SportsEsports
import androidx.compose.material.icons.rounded.SportsMotorsports
import androidx.compose.material.icons.rounded.SportsSoccer
import androidx.compose.material.icons.rounded.Star
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil.compose.AsyncImage
import com.normandytv.app.data.UserProfile

private data class AvatarVisual(val start: Color, val end: Color, val icon: ImageVector)

private fun resolveAvatarVisual(rawId: String): AvatarVisual {
    val mapped = when (rawId.lowercase()) {
        "astra" -> "sci-fi-pilot"
        "noah" -> "cyber-visor"
        "maya" -> "velvet-star"
        "leo" -> "soccer-striker"
        "panda" -> "red-panda"
        "fox" -> "space-fox"
        "owl" -> "happy-owl"
        else -> rawId.lowercase()
    }
    return when (mapped) {
        "blue-pup" -> AvatarVisual(Color(0xFF38BDF8), Color(0xFF1D4ED8), Icons.Rounded.Pets)
        "rescue-pup" -> AvatarVisual(Color(0xFFFB7185), Color(0xFFB91C1C), Icons.Rounded.Pets)
        "red-panda" -> AvatarVisual(Color(0xFFFB923C), Color(0xFFB45309), Icons.Rounded.Pets)
        "space-fox" -> AvatarVisual(Color(0xFFFBBF24), Color(0xFFC2410C), Icons.Rounded.RocketLaunch)
        "cozy-koala" -> AvatarVisual(Color(0xFF94A3B8), Color(0xFF334155), Icons.Rounded.Pets)
        "dino-buddy" -> AvatarVisual(Color(0xFF34D399), Color(0xFF0F766E), Icons.Rounded.AutoAwesome)
        "astro-cat" -> AvatarVisual(Color(0xFF818CF8), Color(0xFF6D28D9), Icons.Rounded.RocketLaunch)
        "star-unicorn" -> AvatarVisual(Color(0xFFF472B6), Color(0xFF7E22CE), Icons.Rounded.AutoAwesome)
        "happy-owl" -> AvatarVisual(Color(0xFF2DD4BF), Color(0xFF155E75), Icons.Rounded.Face)
        "polar-cub" -> AvatarVisual(Color(0xFF67E8F9), Color(0xFF0369A1), Icons.Rounded.Pets)
        "popcorn" -> AvatarVisual(Color(0xFFFBBF24), Color(0xFFBE123C), Icons.Rounded.LocalActivity)
        "noir-detective" -> AvatarVisual(Color(0xFF71717A), Color(0xFF18181B), Icons.Rounded.Face)
        "sci-fi-pilot" -> AvatarVisual(Color(0xFF06B6D4), Color(0xFF312E81), Icons.Rounded.RocketLaunch)
        "director-slate" -> AvatarVisual(Color(0xFF52525B), Color(0xFF09090B), Icons.Rounded.Movie)
        "velvet-star" -> AvatarVisual(Color(0xFFFACC15), Color(0xFFB45309), Icons.Rounded.Star)
        "film-reel" -> AvatarVisual(Color(0xFFA855F7), Color(0xFF312E81), Icons.Rounded.Movie)
        "pixel-hero" -> AvatarVisual(Color(0xFFA3E635), Color(0xFF065F46), Icons.Rounded.SportsEsports)
        "neon-knight" -> AvatarVisual(Color(0xFFD946EF), Color(0xFF581C87), Icons.Rounded.Shield)
        "cyber-visor" -> AvatarVisual(Color(0xFF3B82F6), Color(0xFF4C1D95), Icons.Rounded.SportsEsports)
        "retro-arcade" -> AvatarVisual(Color(0xFF34D399), Color(0xFF164E63), Icons.Rounded.SportsEsports)
        "soccer-striker" -> AvatarVisual(Color(0xFF4ADE80), Color(0xFF064E3B), Icons.Rounded.SportsSoccer)
        "hoops-pro" -> AvatarVisual(Color(0xFFFB923C), Color(0xFF991B1B), Icons.Rounded.SportsBasketball)
        "race-helmet" -> AvatarVisual(Color(0xFFEF4444), Color(0xFF18181B), Icons.Rounded.SportsMotorsports)
        "trophy-champ" -> AvatarVisual(Color(0xFFFCD34D), Color(0xFFA16207), Icons.Rounded.EmojiEvents)
        else -> AvatarVisual(Color(0xFFFBBF24), Color(0xFFBE123C), Icons.Rounded.LocalActivity)
    }
}

@Composable
fun ProfileAvatarBadge(
    profile: UserProfile,
    size: Dp = 40.dp,
    showKidsBadge: Boolean = false,
    modifier: Modifier = Modifier,
) {
    val visual = resolveAvatarVisual(profile.avatarId)
    Box(modifier = modifier.size(size)) {
        Box(
            contentAlignment = Alignment.Center,
            modifier = Modifier
                .fillMaxSize()
                .clip(CircleShape)
                .background(Brush.linearGradient(listOf(visual.start, visual.end)))
                .border(1.dp, Color.White.copy(alpha = 0.25f), CircleShape),
        ) {
            if (!profile.customAvatarUrl.isNullOrBlank()) {
                AsyncImage(
                    model = profile.customAvatarUrl,
                    contentDescription = profile.name,
                    contentScale = ContentScale.Crop,
                    modifier = Modifier.fillMaxSize(),
                )
            } else {
                Icon(
                    imageVector = visual.icon,
                    contentDescription = profile.name,
                    tint = Color.White,
                    modifier = Modifier.size(size * 0.54f),
                )
            }
        }
        if (showKidsBadge && profile.isKids) {
            Box(
                modifier = Modifier
                    .align(Alignment.BottomEnd)
                    .offset(x = 2.dp, y = 2.dp)
                    .clip(RoundedCornerShape(6.dp))
                    .background(Color(0xFF0EA5E9))
                    .padding(horizontal = 3.dp, vertical = 1.dp),
            ) {
                Text("K", color = Color.White, fontSize = 7.sp, fontWeight = FontWeight.Black)
            }
        }
    }
}
