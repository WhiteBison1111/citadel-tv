package com.normandytv.app.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Refresh
import androidx.compose.material.icons.rounded.Search
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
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
import com.normandytv.app.data.WeTubeVideo
import com.normandytv.app.ui.AppUiState
import com.normandytv.app.ui.theme.CitadelColors
import com.normandytv.app.ui.theme.TvFocusableCard
import com.normandytv.app.ui.theme.TvPillButton

private val WETUBE_CATEGORIES = listOf(
    "all" to "Trending",
    "music" to "Music",
    "gaming" to "Gaming",
    "sports" to "Sports",
    "news" to "News",
    "tech" to "Tech",
)

@Composable
fun WeTubeScreen(
    state: AppUiState,
    accentColor: Color,
    onRefresh: (category: String, query: String?) -> Unit,
    onToggleKids: () -> Unit,
    onPlayVideo: (WeTubeVideo) -> Unit,
) {
    var query by remember { mutableStateOf("") }
    var showHistory by remember { mutableStateOf(false) }
    val videos = if (showHistory) state.wetubeHistory else state.wetubeVideos

    Column(
        modifier = Modifier
            .fillMaxSize()
            .padding(start = 24.dp, end = 24.dp, top = 20.dp),
    ) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(12.dp),
            modifier = Modifier.fillMaxWidth(),
        ) {
            Text("WeTube", color = Color.White, fontSize = 24.sp, fontWeight = FontWeight.Black)
            OutlinedTextField(
                value = query,
                onValueChange = { query = it },
                singleLine = true,
                leadingIcon = { Icon(Icons.Rounded.Search, null, tint = CitadelColors.TextSecondary) },
                placeholder = { Text("Search ad-free YouTube...", color = CitadelColors.TextMuted, fontSize = 12.sp) },
                colors = OutlinedTextFieldDefaults.colors(
                    focusedTextColor = Color.White,
                    unfocusedTextColor = Color.White,
                    focusedBorderColor = accentColor,
                    unfocusedBorderColor = CitadelColors.Border,
                    focusedContainerColor = CitadelColors.Surface,
                    unfocusedContainerColor = CitadelColors.Surface,
                ),
                shape = RoundedCornerShape(14.dp),
                modifier = Modifier.weight(1f),
            )
            TvPillButton("Search", accentColor, onClick = { showHistory = false; onRefresh(state.wetubeCategory, query) })
            TvPillButton(
                label = if (state.appearance.wetubeKidsMode) "Kids: On" else "Kids: Off",
                accentColor = CitadelColors.Sky,
                selected = state.appearance.wetubeKidsMode,
                onClick = onToggleKids,
            )
            TvPillButton("Refresh", accentColor, icon = Icons.Rounded.Refresh, onClick = { showHistory = false; onRefresh(state.wetubeCategory, null) })
        }

        Spacer(Modifier.height(10.dp))
        LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            items(WETUBE_CATEGORIES, key = { it.first }) { (id, label) ->
                TvPillButton(label, accentColor, selected = !showHistory && state.wetubeCategory == id, onClick = { showHistory = false; onRefresh(id, null) })
            }
            item {
                TvPillButton("History (${state.wetubeHistory.size})", accentColor, selected = showHistory, onClick = { showHistory = true })
            }
        }

        Spacer(Modifier.height(14.dp))
        if (state.wetubeLoading && !showHistory) {
            Box(Modifier.fillMaxWidth().padding(48.dp), contentAlignment = Alignment.Center) {
                CircularProgressIndicator(color = accentColor)
            }
        } else {
            LazyVerticalGrid(
                columns = GridCells.Adaptive(210.dp),
                horizontalArrangement = Arrangement.spacedBy(12.dp),
                verticalArrangement = Arrangement.spacedBy(14.dp),
                contentPadding = PaddingValues(top = 4.dp, bottom = 28.dp),
            ) {
                items(videos, key = { it.videoId }) { v ->
                    TvFocusableCard(accentColor = accentColor, onClick = { onPlayVideo(v) }) {
                        Column {
                            Box(Modifier.fillMaxWidth().aspectRatio(16f / 9f).background(Color.Black)) {
                                AsyncImage(
                                    model = v.thumbnail,
                                    contentDescription = v.title,
                                    contentScale = ContentScale.Crop,
                                    modifier = Modifier.fillMaxSize(),
                                )
                                v.durationText?.takeIf { it.isNotBlank() }?.let { dur ->
                                    Box(
                                        modifier = Modifier
                                            .align(Alignment.BottomEnd)
                                            .padding(6.dp)
                                            .clip(RoundedCornerShape(4.dp))
                                            .background(if (v.isLive) Color(0xFFDC2626) else Color(0xCC000000))
                                            .padding(horizontal = 5.dp, vertical = 2.dp),
                                    ) {
                                        Text(dur, color = Color.White, fontSize = 9.sp, fontWeight = FontWeight.Bold)
                                    }
                                }
                            }
                            Column(Modifier.padding(9.dp)) {
                                Text(v.title, color = Color.White, fontSize = 12.sp, fontWeight = FontWeight.SemiBold, maxLines = 2, overflow = TextOverflow.Ellipsis)
                                Spacer(Modifier.height(2.dp))
                                Text(v.author, color = CitadelColors.TextSecondary, fontSize = 10.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            }
                        }
                    }
                }
            }
        }
    }
}
