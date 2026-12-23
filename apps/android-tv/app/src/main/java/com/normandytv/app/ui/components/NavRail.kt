package com.normandytv.app.ui.components

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.focusable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Bookmark
import androidx.compose.material.icons.rounded.EmojiEvents
import androidx.compose.material.icons.rounded.Home
import androidx.compose.material.icons.rounded.LiveTv
import androidx.compose.material.icons.rounded.Person
import androidx.compose.material.icons.rounded.PlayCircle
import androidx.compose.material.icons.rounded.Search
import androidx.compose.material.icons.rounded.Settings
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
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
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.normandytv.app.ui.AppTab
import com.normandytv.app.ui.theme.CitadelColors

private data class RailItem(val tab: AppTab, val label: String, val icon: ImageVector)

@Composable
fun NavRail(
    activeTab: AppTab,
    profileName: String,
    accentColor: Color,
    onSelect: (AppTab) -> Unit,
    modifier: Modifier = Modifier,
) {
    val items = remember {
        listOf(
            RailItem(AppTab.HOME, "Home", Icons.Rounded.Home),
            RailItem(AppTab.SEARCH, "Search", Icons.Rounded.Search),
            RailItem(AppTab.WATCHLIST, "Watchlist", Icons.Rounded.Bookmark),
            RailItem(AppTab.LIVE_TV, "Live TV", Icons.Rounded.LiveTv),
            RailItem(AppTab.SPORTS, "Sports", Icons.Rounded.EmojiEvents),
            RailItem(AppTab.WETUBE, "WeTube", Icons.Rounded.PlayCircle),
            RailItem(AppTab.SETTINGS, "Settings", Icons.Rounded.Settings),
        )
    }

    Column(
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.SpaceBetween,
        modifier = modifier
            .fillMaxHeight()
            .width(68.dp)
            .background(
                Brush.horizontalGradient(listOf(Color(0xEE09090B), Color(0x8809090B), Color.Transparent)),
            )
            .padding(vertical = 18.dp),
    ) {
        RailButton(
            icon = Icons.Rounded.Person,
            label = profileName,
            active = activeTab == AppTab.PROFILES,
            accentColor = accentColor,
            circular = true,
            onClick = { onSelect(AppTab.PROFILES) },
        )

        Column(
            verticalArrangement = Arrangement.spacedBy(10.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            items.forEach { item ->
                RailButton(
                    icon = item.icon,
                    label = item.label,
                    active = activeTab == item.tab,
                    accentColor = accentColor,
                    onClick = { onSelect(item.tab) },
                )
            }
        }

        Spacer(Modifier.height(12.dp))
    }
}

@Composable
private fun RailButton(
    icon: ImageVector,
    label: String,
    active: Boolean,
    accentColor: Color,
    circular: Boolean = false,
    onClick: () -> Unit,
) {
    var focused by remember { mutableStateOf(false) }
    val scale by animateFloatAsState(
        targetValue = if (focused) 1.1f else 1f,
        animationSpec = tween(durationMillis = 100),
        label = "railScale",
    )
    val shape = if (circular) CircleShape else RoundedCornerShape(14.dp)
    val bg = when {
        active -> accentColor
        focused -> Color.White.copy(alpha = 0.22f)
        else -> Color.Transparent
    }
    val fg = when {
        active -> if (accentColor == Color(0xFFEF4444) || accentColor == Color(0xFF818CF8)) Color.White else Color(0xFF09090B)
        focused -> Color.White
        else -> CitadelColors.TextSecondary
    }

    Box(contentAlignment = Alignment.CenterStart) {
        Box(
            contentAlignment = Alignment.Center,
            modifier = Modifier
                .size(42.dp)
                .graphicsLayer {
                    scaleX = scale
                    scaleY = scale
                }
                .clip(shape)
                .background(bg)
                .border(
                    width = if (focused) 2.dp else if (circular) 1.dp else 0.dp,
                    color = when {
                        focused -> accentColor
                        circular -> Color.White.copy(alpha = 0.3f)
                        else -> Color.Transparent
                    },
                    shape = shape,
                )
                .onFocusChanged { focused = it.isFocused }
                .clickable(onClick = onClick)
                .focusable(),
        ) {
            Icon(icon, contentDescription = label, tint = fg, modifier = Modifier.size(20.dp))
        }
        if (focused) {
            Row(
                modifier = Modifier
                    .padding(start = 52.dp)
                    .clip(RoundedCornerShape(8.dp))
                    .background(Color(0xF5111116))
                    .border(1.dp, CitadelColors.Border, RoundedCornerShape(8.dp))
                    .padding(horizontal = 10.dp, vertical = 4.dp),
            ) {
                Text(label, color = Color.White, fontSize = 11.sp, fontWeight = FontWeight.Bold, maxLines = 1)
            }
        }
    }
}
