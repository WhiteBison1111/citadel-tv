package com.normandytv.app.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.focusGroup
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
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.ArrowBack
import androidx.compose.material.icons.rounded.Bookmark
import androidx.compose.material.icons.rounded.BookmarkBorder
import androidx.compose.material.icons.rounded.Check
import androidx.compose.material.icons.rounded.Layers
import androidx.compose.material.icons.rounded.Person
import androidx.compose.material.icons.rounded.PlayArrow
import androidx.compose.material.icons.rounded.ThumbDown
import androidx.compose.material.icons.rounded.ThumbUp
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.blur
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil.compose.AsyncImage
import com.normandytv.app.data.EpisodeItem
import com.normandytv.app.data.MediaItem
import com.normandytv.app.data.ResolvedStream
import com.normandytv.app.data.isEpisodeWatched
import com.normandytv.app.ui.AppUiState
import com.normandytv.app.ui.theme.CitadelColors
import com.normandytv.app.ui.theme.TvFocusableCard
import com.normandytv.app.ui.theme.TvPillButton
import com.normandytv.app.ui.theme.TvPosterCard
import com.normandytv.app.ui.theme.TvSectionHeader

@Composable
fun TitleDetailScreen(
    state: AppUiState,
    accentColor: Color,
    onBack: () -> Unit,
    onPlay: (MediaItem, Int?, Int?, String?, ResolvedStream?) -> Unit,
    onToggleWatchlist: (MediaItem) -> Unit,
    onSelectSeason: (String, Int) -> Unit,
    onOpenActor: (Int) -> Unit,
    onOpenTitle: (MediaItem) -> Unit,
    onRateTitle: (MediaItem, String) -> Unit,
    onToggleEpisodeWatched: (MediaItem, String?, Int, Int) -> Unit = { _, _, _, _ -> },
) {
    val item = state.selectedTitle ?: return
    val details = state.selectedDetails
    val saved = state.watchlist.any { it.id == item.id }
    val title = details?.title ?: item.name
    val overview = details?.overview ?: item.description
    val backdrop = details?.backdrop ?: item.heroUrl
    val poster = details?.poster ?: item.thumbUrl
    var showSources by remember { mutableStateOf(false) }
    val playFocusRequester = remember { FocusRequester() }
    val sourcesCloseRequester = remember { FocusRequester() }

    LaunchedEffect(item.id) {
        repeat(6) {
            withFrameNanos { }
            if (runCatching { playFocusRequester.requestFocus() }.isSuccess) return@LaunchedEffect
        }
    }

    LaunchedEffect(showSources) {
        if (showSources) {
            repeat(6) {
                withFrameNanos { }
                if (runCatching { sourcesCloseRequester.requestFocus() }.isSuccess) return@LaunchedEffect
            }
        }
    }

    Box(Modifier.fillMaxSize().background(CitadelColors.Background)) {
        LazyColumn(
            contentPadding = PaddingValues(bottom = 36.dp),
            verticalArrangement = Arrangement.spacedBy(20.dp),
            modifier = Modifier.fillMaxSize(),
        ) {
            item(key = "header") {
                Box(Modifier.fillMaxWidth().height(320.dp)) {
                    if (!backdrop.isNullOrBlank()) {
                        AsyncImage(
                            model = backdrop,
                            contentDescription = title,
                            contentScale = ContentScale.Crop,
                            alignment = Alignment.TopCenter,
                            modifier = Modifier.fillMaxSize(),
                        )
                    }
                    Box(
                        modifier = Modifier
                            .fillMaxSize()
                            .background(Brush.verticalGradient(listOf(Color(0x9909090B), CitadelColors.Background))),
                    )
                    Column(
                        modifier = Modifier
                            .fillMaxSize()
                            .padding(start = 24.dp, end = 32.dp, top = 24.dp, bottom = 18.dp),
                        verticalArrangement = Arrangement.SpaceBetween,
                    ) {
                        TvPillButton(
                            label = "Back",
                            icon = Icons.AutoMirrored.Rounded.ArrowBack,
                            accentColor = accentColor,
                            onClick = onBack,
                        )
                        Row(verticalAlignment = Alignment.Bottom, horizontalArrangement = Arrangement.spacedBy(20.dp)) {
                            if (!poster.isNullOrBlank()) {
                                AsyncImage(
                                    model = poster,
                                    contentDescription = title,
                                    contentScale = ContentScale.Crop,
                                    modifier = Modifier
                                        .width(120.dp)
                                        .aspectRatio(2f / 3f)
                                        .clip(RoundedCornerShape(14.dp))
                                        .border(1.dp, CitadelColors.Border, RoundedCornerShape(14.dp)),
                                )
                            }
                            Column(Modifier.weight(1f)) {
                                Text(title, color = Color.White, fontSize = 28.sp, fontWeight = FontWeight.Black, maxLines = 2, overflow = TextOverflow.Ellipsis)
                                details?.tagline?.takeIf { it.isNotBlank() }?.let {
                                    Text("\"$it\"", color = CitadelColors.TextSecondary, fontSize = 12.sp)
                                }
                                Spacer(Modifier.height(6.dp))
                                Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
                                    val yr = (details?.releaseDate ?: item.releaseInfo)?.take(4)
                                    if (!yr.isNullOrBlank()) Text(yr, color = CitadelColors.TextSecondary, fontSize = 12.sp)
                                    details?.voteAverage?.takeIf { it > 0 }?.let {
                                        Text("★ ${"%.1f".format(it)}", color = Color(0xFFF5C518), fontSize = 12.sp, fontWeight = FontWeight.Bold)
                                    }
                                    details?.certification?.takeIf { it.isNotBlank() }?.let {
                                        Text(it, color = Color.White, fontSize = 10.sp, fontWeight = FontWeight.Bold)
                                    }
                                }
                                if (!overview.isNullOrBlank()) {
                                    Spacer(Modifier.height(6.dp))
                                    Text(overview, color = Color(0xFFE4E4E7), fontSize = 12.sp, maxLines = 3, overflow = TextOverflow.Ellipsis, lineHeight = 16.sp)
                                }
                                Spacer(Modifier.height(12.dp))
                                Row(horizontalArrangement = Arrangement.spacedBy(10.dp), modifier = Modifier.focusGroup()) {
                                    TvPillButton(
                                        label = "Play",
                                        icon = Icons.Rounded.PlayArrow,
                                        selected = true,
                                        accentColor = accentColor,
                                        modifier = Modifier.focusRequester(playFocusRequester),
                                        onClick = { onPlay(item, null, null, null, null) },
                                    )
                                    TvPillButton(
                                        label = if (saved) "In Watchlist" else "Watchlist",
                                        icon = if (saved) Icons.Rounded.Bookmark else Icons.Rounded.BookmarkBorder,
                                        accentColor = accentColor,
                                        onClick = { onToggleWatchlist(item) },
                                    )
                                    val userRating = state.tasteProfile.ratings[item.id]
                                    TvPillButton(
                                        label = if (userRating == "like") "Liked" else "Like",
                                        icon = Icons.Rounded.ThumbUp,
                                        selected = userRating == "like",
                                        accentColor = CitadelColors.Emerald,
                                        onClick = { onRateTitle(item, "like") },
                                    )
                                    TvPillButton(
                                        label = "",
                                        icon = Icons.Rounded.ThumbDown,
                                        selected = userRating == "dislike",
                                        accentColor = CitadelColors.Rose,
                                        onClick = { onRateTitle(item, "dislike") },
                                    )
                                    if (state.titleStreams.isNotEmpty()) {
                                        TvPillButton(
                                            label = "Sources (${state.titleStreams.size})",
                                            icon = Icons.Rounded.Layers,
                                            accentColor = accentColor,
                                            onClick = { showSources = true },
                                        )
                                    }
                                }
                            }
                        }
                    }
                }
            }

            if (state.detailsLoading) {
                item(key = "loading") {
                    Box(Modifier.fillMaxWidth().padding(24.dp), contentAlignment = Alignment.Center) {
                        CircularProgressIndicator(color = accentColor)
                    }
                }
            }

            // Cast right under description
            val cast = details?.cast.orEmpty()
            if (cast.isNotEmpty()) {
                item(key = "cast") {
                    Column(Modifier.padding(start = 24.dp)) {
                        TvSectionHeader("Cast & Performers")
                        LazyRow(
                            contentPadding = PaddingValues(start = 4.dp, end = 28.dp, top = 4.dp, bottom = 6.dp),
                            horizontalArrangement = Arrangement.spacedBy(10.dp),
                        ) {
                            items(cast, key = { it.id }) { member ->
                                TvFocusableCard(
                                    accentColor = accentColor,
                                    modifier = Modifier.width(120.dp),
                                    onClick = { onOpenActor(member.id) },
                                ) {
                                    Column(
                                        horizontalAlignment = Alignment.CenterHorizontally,
                                        modifier = Modifier.padding(10.dp).fillMaxWidth(),
                                    ) {
                                        if (!member.profilePath.isNullOrBlank()) {
                                            AsyncImage(
                                                model = member.profilePath,
                                                contentDescription = member.name,
                                                contentScale = ContentScale.Crop,
                                                modifier = Modifier.size(56.dp).clip(CircleShape),
                                            )
                                        } else {
                                            Box(
                                                contentAlignment = Alignment.Center,
                                                modifier = Modifier.size(56.dp).clip(CircleShape).background(Color(0xFF27272A)),
                                            ) {
                                                Icon(Icons.Rounded.Person, null, tint = CitadelColors.TextMuted)
                                            }
                                        }
                                        Spacer(Modifier.height(6.dp))
                                        Text(member.name, color = Color.White, fontSize = 11.sp, fontWeight = FontWeight.Bold, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                        member.character?.takeIf { it.isNotBlank() }?.let {
                                            Text(it, color = CitadelColors.TextSecondary, fontSize = 9.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }

            // Seasons & Horizontal Episodes for TV Series
            val seasons = details?.seasons.orEmpty().filter { it.seasonNumber > 0 }
            if (item.isSeries && seasons.isNotEmpty()) {
                item(key = "episodes") {
                    Column(Modifier.padding(start = 24.dp)) {
                        TvSectionHeader("Episodes", badge = "Season ${state.selectedSeason}")
                        LazyRow(
                            contentPadding = PaddingValues(start = 4.dp, end = 28.dp, bottom = 10.dp),
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                        ) {
                            items(seasons, key = { it.seasonNumber }) { s ->
                                TvPillButton(
                                    label = s.name.ifBlank { "Season ${s.seasonNumber}" },
                                    selected = s.seasonNumber == state.selectedSeason,
                                    accentColor = accentColor,
                                    onClick = { onSelectSeason(item.id, s.seasonNumber) },
                                )
                            }
                        }
                        LazyRow(
                            contentPadding = PaddingValues(start = 4.dp, end = 28.dp, top = 4.dp, bottom = 8.dp),
                            horizontalArrangement = Arrangement.spacedBy(12.dp),
                        ) {
                            items(state.seasonEpisodes, key = { "${it.season}-${it.episode}" }) { ep ->
                                val epHistory = state.watchHistory.firstOrNull { h ->
                                    (h.mediaId == item.id || (!details?.imdbId.isNullOrBlank() && h.mediaId == details?.imdbId)) &&
                                        h.season == ep.season && h.episode == ep.episode
                                }
                                val epPct = if (epHistory != null && epHistory.durationSec > 0) {
                                    (epHistory.positionSec.toFloat() / epHistory.durationSec.toFloat()).coerceIn(0f, 1f)
                                } else 0f
                                val epWatched = epPct >= 0.85f || isEpisodeWatched(state.watchedIds, item.id, details?.imdbId, ep.season, ep.episode)
                                EpisodeCard(
                                    ep = ep,
                                    isWatched = epWatched,
                                    progress = epPct,
                                    blurSpoilers = state.appearance.blurUnwatchedEpisodes && !epWatched,
                                    hideDesc = state.appearance.hideUnwatchedDescriptions && !epWatched,
                                    accentColor = accentColor,
                                    onClick = { onPlay(item, ep.season, ep.episode, ep.name, null) },
                                    onLongClick = { onToggleEpisodeWatched(item, details?.imdbId, ep.season, ep.episode) },
                                )
                            }
                        }
                    }
                }
            }

            val collectionItems = details?.collectionItems.orEmpty()
            if (collectionItems.isNotEmpty()) {
                item(key = "collection") {
                    Column(Modifier.padding(start = 24.dp)) {
                        TvSectionHeader(details?.collectionName ?: "Collection", badge = "${collectionItems.size} Movies")
                        LazyRow(
                            contentPadding = PaddingValues(start = 4.dp, end = 28.dp, top = 4.dp, bottom = 8.dp),
                            horizontalArrangement = Arrangement.spacedBy(12.dp),
                        ) {
                            items(collectionItems, key = { "col-${it.id}" }) { rec ->
                                TvPosterCard(rec, 134.dp, accentColor) { onOpenTitle(rec) }
                            }
                        }
                    }
                }
            }

            val spinoffs = details?.spinoffs.orEmpty()
            if (spinoffs.isNotEmpty()) {
                item(key = "spinoffs") {
                    Column(Modifier.padding(start = 24.dp)) {
                        TvSectionHeader("Spin-Offs & Related")
                        LazyRow(
                            contentPadding = PaddingValues(start = 4.dp, end = 28.dp, top = 4.dp, bottom = 8.dp),
                            horizontalArrangement = Arrangement.spacedBy(12.dp),
                        ) {
                            items(spinoffs, key = { "spin-${it.id}" }) { rec ->
                                TvPosterCard(rec, 134.dp, accentColor) { onOpenTitle(rec) }
                            }
                        }
                    }
                }
            }

            val recs = details?.recommendations.orEmpty()
            if (recs.isNotEmpty()) {
                item(key = "recommendations") {
                    Column(Modifier.padding(start = 24.dp)) {
                        TvSectionHeader("Recommended & More Like This")
                        LazyRow(
                            contentPadding = PaddingValues(start = 4.dp, end = 28.dp, top = 4.dp, bottom = 8.dp),
                            horizontalArrangement = Arrangement.spacedBy(12.dp),
                        ) {
                            items(recs, key = { "rec-${it.id}" }) { rec ->
                                TvPosterCard(rec, 134.dp, accentColor) { onOpenTitle(rec) }
                            }
                        }
                    }
                }
            }
        }

        if (showSources) {
            Box(
                contentAlignment = Alignment.Center,
                modifier = Modifier.fillMaxSize().background(Color(0xCC000000)).focusGroup(),
            ) {
                Column(
                    modifier = Modifier
                        .width(560.dp)
                        .height(400.dp)
                        .clip(RoundedCornerShape(22.dp))
                        .background(Color(0xFF121218))
                        .border(1.dp, CitadelColors.Border, RoundedCornerShape(22.dp))
                        .padding(20.dp),
                ) {
                    Row(
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically,
                        modifier = Modifier.fillMaxWidth(),
                    ) {
                        Text("Select Source", color = Color.White, fontWeight = FontWeight.Bold, fontSize = 17.sp)
                        TvPillButton("Close", accentColor, modifier = Modifier.focusRequester(sourcesCloseRequester)) { showSources = false }
                    }
                    Spacer(Modifier.height(12.dp))
                    LazyColumn(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        items(state.titleStreams) { stream ->
                            TvPillButton(
                                label = listOfNotNull(stream.badges.resolution, stream.badges.hdr, stream.addonName, stream.cleanTitle)
                                    .joinToString(" · ")
                                    .ifBlank { stream.rawTitle },
                                accentColor = accentColor,
                                modifier = Modifier.fillMaxWidth(),
                                onClick = {
                                    showSources = false
                                    onPlay(item, null, null, null, stream)
                                },
                            )
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun EpisodeCard(
    ep: EpisodeItem,
    isWatched: Boolean,
    progress: Float,
    blurSpoilers: Boolean,
    hideDesc: Boolean,
    accentColor: Color,
    onClick: () -> Unit,
    onLongClick: () -> Unit = {},
) {
    TvFocusableCard(
        accentColor = accentColor,
        modifier = Modifier.width(256.dp),
        onClick = onClick,
        onLongClick = onLongClick,
    ) {
        Column {
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .aspectRatio(16f / 9f)
                    .background(Color(0xFF1A1A22)),
            ) {
                if (!ep.thumbnail.isNullOrBlank()) {
                    AsyncImage(
                        model = ep.thumbnail,
                        contentDescription = ep.name,
                        contentScale = ContentScale.Crop,
                        modifier = Modifier
                            .fillMaxSize()
                            .then(if (blurSpoilers) Modifier.blur(18.dp) else Modifier),
                    )
                }
                Box(
                    modifier = Modifier
                        .align(Alignment.TopStart)
                        .padding(6.dp)
                        .clip(RoundedCornerShape(6.dp))
                        .background(Color(0xCC000000))
                        .padding(horizontal = 6.dp, vertical = 2.dp),
                ) {
                    Text("E${ep.episode}", color = Color.White, fontSize = 10.sp, fontWeight = FontWeight.Bold)
                }
                if (isWatched) {
                    Box(
                        contentAlignment = Alignment.Center,
                        modifier = Modifier
                            .align(Alignment.TopEnd)
                            .padding(6.dp)
                            .size(22.dp)
                            .clip(CircleShape)
                            .background(Color(0xE610B981))
                            .border(1.dp, Color(0x88000000), CircleShape),
                    ) {
                        Icon(
                            imageVector = Icons.Rounded.Check,
                            contentDescription = "Watched",
                            tint = Color(0xFF052E16),
                            modifier = Modifier.size(14.dp),
                        )
                    }
                } else if (progress > 0.02f) {
                    LinearProgressIndicator(
                        progress = { progress },
                        color = accentColor,
                        trackColor = Color(0xAA000000),
                        modifier = Modifier
                            .align(Alignment.BottomCenter)
                            .fillMaxWidth()
                            .height(3.dp),
                    )
                }
            }
            Column(Modifier.padding(horizontal = 10.dp, vertical = 8.dp)) {
                Text(ep.name, color = Color.White, fontSize = 12.sp, fontWeight = FontWeight.Bold, maxLines = 1, overflow = TextOverflow.Ellipsis)
                if (!hideDesc && !ep.overview.isNullOrBlank()) {
                    Spacer(Modifier.height(2.dp))
                    Text(ep.overview, color = CitadelColors.TextSecondary, fontSize = 10.5.sp, lineHeight = 13.5.sp, maxLines = 3, overflow = TextOverflow.Ellipsis)
                }
            }
        }
    }
}
