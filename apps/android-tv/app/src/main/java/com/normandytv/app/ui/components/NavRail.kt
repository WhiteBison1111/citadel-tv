package com.normandytv.app.ui.components

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.focusGroup
import androidx.compose.foundation.focusable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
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
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.normandytv.app.data.UserProfile
import com.normandytv.app.ui.AppTab
import com.normandytv.app.ui.theme.CitadelColors

private data class RailItem(val tab: AppTab, val label: String, val icon: ImageVector)

@Composable
fun NavRail(
    activeTab: AppTab,
    profile: UserProfile,
    accentColor: Color,
    showSports: Boolean = true,
    showWetube: Boolean = true,
    onSelect: (AppTab) -> Unit,
    modifier: Modifier = Modifier,
) {
    val items = remember(showSports, showWetube) {
        listOfNotNull(
            RailItem(AppTab.HOME, "Home", Icons.Rounded.Home),
            RailItem(AppTab.SEARCH, "Search", Icons.Rounded.Search),
            RailItem(AppTab.WATCHLIST, "Saved", Icons.Rounded.Bookmark),
            RailItem(AppTab.LIVE_TV, "Live TV", Icons.Rounded.LiveTv),
            if (showSports) RailItem(AppTab.SPORTS, "Sports", Icons.Rounded.EmojiEvents) else null,
            if (showWetube) RailItem(AppTab.WETUBE, "WeTube", Icons.Rounded.PlayCircle) else null,
            RailItem(AppTab.SETTINGS, "Settings", Icons.Rounded.Settings),
        )
    }

    Box(
        modifier = modifier
            .fillMaxHeight()
            .width(74.dp)
            .background(Color(0xFF0C0C10))
            .focusGroup(),
    ) {
        // Subtle vertical divider separating the rail cleanly from the content pane.
        Box(
            modifier = Modifier
                .align(Alignment.CenterEnd)
                .fillMaxHeight()
                .width(1.dp)
                .background(Color(0x14FFFFFF)),
        )

        Column(
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.SpaceBetween,
            modifier = Modifier
                .fillMaxHeight()
                .width(74.dp)
                .padding(vertical = 16.dp),
        ) {
            ProfileRailButton(
                profile = profile,
                active = activeTab == AppTab.PROFILES,
                accentColor = accentColor,
                onClick = { onSelect(AppTab.PROFILES) },
            )

            Column(
                verticalArrangement = Arrangement.spacedBy(8.dp),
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

            Spacer(Modifier.height(6.dp))
        }
    }
}

@Composable
private fun ProfileRailButton(
    profile: UserProfile,
    active: Boolean,
    accentColor: Color,
    onClick: () -> Unit,
) {
    var focused by remember { mutableStateOf(false) }
    val scale by animateFloatAsState(
        targetValue = if (focused) 1.08f else 1f,
        animationSpec = tween(durationMillis = 100),
        label = "profileRailScale",
    )

    Column(
        horizontalAlignment = Alignment.CenterHorizontally,
        modifier = Modifier
            .graphicsLayer {
                scaleX = scale
                scaleY = scale
            }
            .onFocusChanged { focused = it.isFocused }
            .clickable(onClick = onClick)
            .focusable(),
    ) {
        Box(
            contentAlignment = Alignment.Center,
            modifier = Modifier
                .size(44.dp)
                .clip(CircleShape)
                .border(
                    width = if (focused || active) 2.dp else 1.dp,
                    color = when {
                        focused -> accentColor
                        active -> accentColor
                        else -> Color.White.copy(alpha = 0.25f)
                    },
                    shape = CircleShape,
                )
                .padding(2.dp),
        ) {
            ProfileAvatarBadge(profile = profile, size = 38.dp, showKidsBadge = true)
        }
        Spacer(Modifier.height(2.dp))
        Text(
            text = profile.name,
            color = if (focused || active) Color.White else CitadelColors.TextMuted,
            fontSize = 9.sp,
            fontWeight = if (focused || active) FontWeight.Bold else FontWeight.Medium,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.padding(horizontal = 4.dp),
        )
    }
}

@Composable
private fun RailButton(
    icon: ImageVector,
    label: String,
    active: Boolean,
    accentColor: Color,
    onClick: () -> Unit,
) {
    var focused by remember { mutableStateOf(false) }
    val scale by animateFloatAsState(
        targetValue = if (focused) 1.08f else 1f,
        animationSpec = tween(durationMillis = 100),
        label = "railScale",
    )
    val shape = RoundedCornerShape(14.dp)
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

    Column(
        horizontalAlignment = Alignment.CenterHorizontally,
        modifier = Modifier
            .graphicsLayer {
                scaleX = scale
                scaleY = scale
            }
            .onFocusChanged { focused = it.isFocused }
            .clickable(onClick = onClick)
            .focusable(),
    ) {
        Box(
            contentAlignment = Alignment.Center,
            modifier = Modifier
                .size(40.dp)
                .clip(shape)
                .background(bg)
                .border(
                    width = if (focused) 2.dp else 0.dp,
                    color = if (focused) accentColor else Color.Transparent,
                    shape = shape,
                ),
        ) {
            Icon(icon, contentDescription = label, tint = fg, modifier = Modifier.size(20.dp))
        }
        if (focused || active) {
            Text(
                text = label,
                color = if (focused) Color.White else accentColor,
                fontSize = 9.sp,
                fontWeight = FontWeight.Bold,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
    }
}
