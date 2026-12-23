package com.normandytv.app.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.ArrowBack
import androidx.compose.material.icons.rounded.Search
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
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
import com.normandytv.app.data.MediaItem
import com.normandytv.app.ui.AppUiState
import com.normandytv.app.ui.theme.CitadelColors
import com.normandytv.app.ui.theme.TvPillButton
import com.normandytv.app.ui.theme.TvPosterCard
import com.normandytv.app.ui.theme.TvSectionHeader

@Composable
fun SearchScreen(
    state: AppUiState,
    accentColor: Color,
    onQueryChange: (String) -> Unit,
    onOpenDetail: (MediaItem) -> Unit,
) {
    Column(
        modifier = Modifier
            .fillMaxSize()
            .padding(start = 24.dp, end = 28.dp, top = 24.dp),
    ) {
        Text("Search", color = Color.White, fontSize = 24.sp, fontWeight = FontWeight.Black)
        Spacer(Modifier.height(12.dp))
        OutlinedTextField(
            value = state.searchQuery,
            onValueChange = onQueryChange,
            singleLine = true,
            leadingIcon = { Icon(Icons.Rounded.Search, null, tint = CitadelColors.TextSecondary) },
            placeholder = { Text("Search movies & TV series...", color = CitadelColors.TextMuted) },
            colors = OutlinedTextFieldDefaults.colors(
                focusedTextColor = Color.White,
                unfocusedTextColor = Color.White,
                focusedBorderColor = accentColor,
                unfocusedBorderColor = CitadelColors.Border,
                focusedContainerColor = CitadelColors.Surface,
                unfocusedContainerColor = CitadelColors.Surface,
            ),
            shape = RoundedCornerShape(14.dp),
            modifier = Modifier.fillMaxWidth(0.65f),
        )
        Spacer(Modifier.height(18.dp))
        when {
            state.searchLoading -> Box(Modifier.fillMaxWidth().padding(40.dp), contentAlignment = Alignment.Center) {
                CircularProgressIndicator(color = accentColor)
            }
            state.searchResults.isEmpty() -> Text(
                if (state.searchQuery.length < 2) "Type at least 2 characters to search." else "No titles matched \"${state.searchQuery}\".",
                color = CitadelColors.TextSecondary,
                fontSize = 13.sp,
            )
            else -> LazyVerticalGrid(
                columns = GridCells.Adaptive(142.dp),
                horizontalArrangement = Arrangement.spacedBy(12.dp),
                verticalArrangement = Arrangement.spacedBy(14.dp),
                contentPadding = PaddingValues(top = 6.dp, bottom = 32.dp),
            ) {
                items(state.searchResults, key = { it.id }) { item ->
                    TvPosterCard(item, 142.dp, accentColor) { onOpenDetail(item) }
                }
            }
        }
    }
}

@Composable
fun WatchlistScreen(
    state: AppUiState,
    accentColor: Color,
    onOpenDetail: (MediaItem) -> Unit,
) {
    Column(
        modifier = Modifier
            .fillMaxSize()
            .padding(start = 24.dp, end = 28.dp, top = 24.dp),
    ) {
        TvSectionHeader("Watchlist", badge = "${state.watchlist.size} saved")
        Spacer(Modifier.height(8.dp))
        if (state.watchlist.isEmpty()) {
            Text("Your watchlist is empty. Open any movie or series and tap Watchlist.", color = CitadelColors.TextSecondary, fontSize = 13.sp)
        } else {
            LazyVerticalGrid(
                columns = GridCells.Adaptive(142.dp),
                horizontalArrangement = Arrangement.spacedBy(12.dp),
                verticalArrangement = Arrangement.spacedBy(14.dp),
                contentPadding = PaddingValues(top = 6.dp, bottom = 32.dp),
            ) {
                items(state.watchlist, key = { it.id }) { item ->
                    TvPosterCard(item, 142.dp, accentColor) { onOpenDetail(item) }
                }
            }
        }
    }
}

@Composable
fun ActorDetailScreen(
    state: AppUiState,
    accentColor: Color,
    onBack: () -> Unit,
    onOpenTitle: (MediaItem) -> Unit,
) {
    val actor = state.selectedActor ?: return
    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(CitadelColors.Background)
            .padding(start = 24.dp, end = 32.dp, top = 22.dp, bottom = 24.dp),
    ) {
        TvPillButton("Back", accentColor, icon = Icons.AutoMirrored.Rounded.ArrowBack, onClick = onBack)
        Spacer(Modifier.height(16.dp))
        Row(horizontalArrangement = Arrangement.spacedBy(20.dp), verticalAlignment = Alignment.Top) {
            if (!actor.profilePath.isNullOrBlank()) {
                AsyncImage(
                    model = actor.profilePath,
                    contentDescription = actor.name,
                    contentScale = ContentScale.Crop,
                    modifier = Modifier
                        .size(120.dp)
                        .clip(RoundedCornerShape(18.dp))
                        .border(1.dp, CitadelColors.Border, RoundedCornerShape(18.dp)),
                )
            }
            Column(Modifier.weight(1f)) {
                Text(actor.name, color = Color.White, fontSize = 26.sp, fontWeight = FontWeight.Black)
                val meta = listOfNotNull(actor.knownForDepartment, actor.birthday, actor.placeOfBirth).joinToString(" · ")
                if (meta.isNotBlank()) Text(meta, color = CitadelColors.TextSecondary, fontSize = 12.sp)
                Spacer(Modifier.height(8.dp))
                actor.biography?.takeIf { it.isNotBlank() }?.let {
                    Text(it, color = Color(0xFFE4E4E7), fontSize = 12.sp, maxLines = 5, overflow = TextOverflow.Ellipsis, lineHeight = 16.sp)
                }
            }
        }
        Spacer(Modifier.height(22.dp))
        TvSectionHeader("Known For", badge = "${actor.credits.size}")
        LazyRow(
            contentPadding = PaddingValues(top = 6.dp, bottom = 8.dp, end = 24.dp),
            horizontalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            items(actor.credits.take(24), key = { "${it.mediaType}-${it.id}" }) { c ->
                val item = MediaItem(id = c.id, type = c.mediaType, name = c.title, poster = c.poster, releaseInfo = c.releaseInfo, imdbRating = c.voteAverage?.let { "%.1f".format(it) })
                TvPosterCard(item, 134.dp, accentColor) { onOpenTitle(item) }
            }
        }
    }
}
