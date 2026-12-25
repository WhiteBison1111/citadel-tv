package com.normandytv.app.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.LiveTv
import androidx.compose.material.icons.rounded.Refresh
import androidx.compose.material.icons.rounded.Star
import androidx.compose.material3.CircularProgressIndicator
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
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil.compose.AsyncImage
import com.normandytv.app.data.LiveChannel
import com.normandytv.app.ui.AppUiState
import com.normandytv.app.ui.theme.CitadelColors
import com.normandytv.app.ui.theme.TvFocusableCard
import com.normandytv.app.ui.theme.TvPillButton

@Composable
fun LiveTvScreen(
    state: AppUiState,
    accentColor: Color,
    onRefresh: () -> Unit,
    onTogglePreset: (String) -> Unit,
    onToggleFavorite: (LiveChannel) -> Unit,
    onPlayChannel: (LiveChannel) -> Unit,
) {
    var selectedGroup by remember { mutableStateOf("All") }
    val groups = remember(state.liveChannels) {
        val g = state.liveChannels.mapNotNull { it.groupTitle?.takeIf { s -> s.isNotBlank() } }.distinct().sorted()
        listOf("All", "Favorites") + g
    }
    val filtered = remember(state.liveChannels, selectedGroup, state.favoriteChannels) {
        when (selectedGroup) {
            "All" -> state.liveChannels
            "Favorites" -> state.liveChannels.filter { it.id in state.favoriteChannels || it.cleanName.lowercase() in state.favoriteChannels }
            else -> state.liveChannels.filter { it.groupTitle == selectedGroup }
        }
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .padding(start = 24.dp, end = 24.dp, top = 20.dp),
    ) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween,
            modifier = Modifier.fillMaxWidth(),
        ) {
            Column {
                Text("Live TV", color = Color.White, fontSize = 24.sp, fontWeight = FontWeight.Black)
                Text(
                    "${state.liveChannels.size} channels loaded · Hold OK on a channel to favorite",
                    color = CitadelColors.TextSecondary,
                    fontSize = 11.sp,
                )
            }
            TvPillButton("Refresh", accentColor, icon = Icons.Rounded.Refresh, onClick = onRefresh)
        }

        if (state.livePresets.isNotEmpty()) {
            Spacer(Modifier.height(10.dp))
            LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                items(state.livePresets, key = { it.id }) { preset ->
                    val on = preset.id in state.enabledPresets
                    TvPillButton(
                        label = "${if (on) "✓ " else "+ "}${preset.shortName.ifBlank { preset.name }}",
                        selected = on,
                        accentColor = accentColor,
                        onClick = { onTogglePreset(preset.id) },
                    )
                }
            }
        }

        Spacer(Modifier.height(14.dp))
        Row(Modifier.fillMaxSize(), horizontalArrangement = Arrangement.spacedBy(16.dp)) {
            // Left Categories Column
            LazyColumn(
                verticalArrangement = Arrangement.spacedBy(6.dp),
                contentPadding = PaddingValues(bottom = 28.dp),
                modifier = Modifier
                    .width(190.dp)
                    .fillMaxHeight(),
            ) {
                items(groups, key = { it }) { grp ->
                    TvPillButton(
                        label = grp,
                        selected = selectedGroup == grp,
                        accentColor = accentColor,
                        modifier = Modifier.fillMaxWidth(),
                        onClick = { selectedGroup = grp },
                    )
                }
            }

            // Right Channels Grid
            when {
                state.liveLoading && filtered.isEmpty() -> Box(Modifier.weight(1f).fillMaxHeight(), contentAlignment = Alignment.Center) {
                    CircularProgressIndicator(color = accentColor)
                }
                filtered.isEmpty() -> Box(Modifier.weight(1f).fillMaxHeight(), contentAlignment = Alignment.Center) {
                    Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(10.dp)) {
                        Text(
                            if (selectedGroup == "Favorites") "No favorite channels yet. Hold OK on any channel to star it."
                            else "No Live TV channels loaded yet.",
                            color = CitadelColors.TextSecondary,
                            fontSize = 13.sp,
                        )
                        TvPillButton("Refresh Channels", accentColor, icon = Icons.Rounded.Refresh, onClick = onRefresh)
                    }
                }
                else -> LazyVerticalGrid(
                    columns = GridCells.Adaptive(210.dp),
                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                    verticalArrangement = Arrangement.spacedBy(12.dp),
                    contentPadding = PaddingValues(start = 4.dp, end = 4.dp, top = 4.dp, bottom = 28.dp),
                    modifier = Modifier.weight(1f).fillMaxHeight(),
                ) {
                    items(filtered, key = { it.id }) { ch ->
                        val isFav = ch.id in state.favoriteChannels || ch.cleanName.lowercase() in state.favoriteChannels
                        val nowNext = state.liveNowPlaying[ch.id]
                        val nowTitle = nowNext?.nowTitle
                        val nextTitle = nowNext?.nextTitle
                        TvFocusableCard(
                            accentColor = accentColor,
                            onClick = { onPlayChannel(ch) },
                            onLongClick = { onToggleFavorite(ch) },
                        ) {
                            Row(
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(10.dp),
                                modifier = Modifier.padding(12.dp).fillMaxWidth(),
                            ) {
                                if (!ch.logo.isNullOrBlank()) {
                                    AsyncImage(
                                        model = ch.logo,
                                        contentDescription = ch.name,
                                        contentScale = ContentScale.Fit,
                                        modifier = Modifier
                                            .size(44.dp)
                                            .clip(RoundedCornerShape(10.dp))
                                            .background(Color(0xFF09090B))
                                            .padding(4.dp),
                                    )
                                } else {
                                    Box(
                                        contentAlignment = Alignment.Center,
                                        modifier = Modifier
                                            .size(44.dp)
                                            .clip(RoundedCornerShape(10.dp))
                                            .background(Color(0xFF27272A)),
                                    ) {
                                        Icon(Icons.Rounded.LiveTv, null, tint = CitadelColors.TextMuted, modifier = Modifier.size(20.dp))
                                    }
                                }
                                Column(Modifier.weight(1f)) {
                                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                                        Text(
                                            ch.cleanName.ifBlank { ch.name },
                                            color = Color.White,
                                            fontSize = 12.sp,
                                            fontWeight = FontWeight.Bold,
                                            maxLines = 1,
                                            overflow = TextOverflow.Ellipsis,
                                            modifier = Modifier.weight(1f, fill = false),
                                        )
                                        if (isFav) {
                                            Icon(Icons.Rounded.Star, null, tint = Color(0xFFFBBF24), modifier = Modifier.size(12.dp))
                                        }
                                    }
                                    if (!nowTitle.isNullOrBlank()) {
                                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(5.dp)) {
                                            Box(Modifier.size(6.dp).clip(CircleShape).background(CitadelColors.Emerald))
                                            Text(
                                                nowTitle,
                                                color = CitadelColors.Emerald,
                                                fontSize = 10.sp,
                                                maxLines = 1,
                                                overflow = TextOverflow.Ellipsis,
                                            )
                                        }
                                        if (!nextTitle.isNullOrBlank()) {
                                            Text(
                                                "Next: $nextTitle",
                                                color = CitadelColors.TextSecondary,
                                                fontSize = 9.sp,
                                                maxLines = 1,
                                                overflow = TextOverflow.Ellipsis,
                                            )
                                        }
                                    } else {
                                        Text(
                                            ch.groupTitle ?: "Live",
                                            color = CitadelColors.TextSecondary,
                                            fontSize = 10.sp,
                                            maxLines = 1,
                                            overflow = TextOverflow.Ellipsis,
                                        )
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}
