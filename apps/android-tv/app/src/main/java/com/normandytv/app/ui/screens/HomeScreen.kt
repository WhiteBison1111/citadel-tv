package com.normandytv.app.ui.screens

import android.view.KeyEvent as AndroidKeyEvent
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
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Bookmark
import androidx.compose.material.icons.rounded.BookmarkBorder
import androidx.compose.material.icons.rounded.AutoAwesome
import androidx.compose.material.icons.rounded.Check
import androidx.compose.material.icons.rounded.ChevronLeft
import androidx.compose.material.icons.rounded.ChevronRight
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.Delete
import androidx.compose.material.icons.rounded.Info
import androidx.compose.material.icons.rounded.PlayArrow
import androidx.compose.material.icons.rounded.QrCode2
import androidx.compose.material.icons.rounded.Refresh
import androidx.compose.material.icons.rounded.Search
import androidx.compose.material.icons.rounded.Shield
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import coil.compose.AsyncImage
import com.normandytv.app.data.MediaItem
import com.normandytv.app.data.MediaShelf
import com.normandytv.app.data.WatchHistoryEntry
import com.normandytv.app.ui.AppUiState
import com.normandytv.app.ui.theme.CitadelColors
import com.normandytv.app.ui.theme.TvFocusableCard
import com.normandytv.app.ui.theme.TvPillButton
import com.normandytv.app.ui.theme.TvPosterCard
import com.normandytv.app.ui.theme.TvSectionHeader
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

private val GENRE_PILLS = listOf(
    "all" to "All Catalogs",
    "action" to "Action",
    "comedy" to "Comedy",
    "drama" to "Drama",
    "scifi" to "Sci-Fi & Fantasy",
    "thriller" to "Thriller",
    "crime" to "Crime",
    "documentary" to "Documentary",
    "animation" to "Animation",
    "family" to "Family",
    "adventure" to "Adventure",
)

private val KIDS_GENRE_PILLS = listOf(
    "all" to "All Kids",
    "animation" to "Animation",
    "family" to "Family",
    "adventure" to "Adventure",
    "comedy" to "Comedy",
    "scifi" to "Sci-Fi & Fantasy",
    "documentary" to "Nature & Docs",
)

@Composable
fun HomeScreen(
    state: AppUiState,
    accentColor: Color,
    onOpenDetail: (MediaItem) -> Unit,
    onPlay: (MediaItem) -> Unit,
    onToggleWatchlist: (MediaItem) -> Unit,
    onPlayHistory: (WatchHistoryEntry) -> Unit,
    onOpenCwMenu: (WatchHistoryEntry) -> Unit,
    onDismissCwMenu: () -> Unit,
    onRemoveCw: (WatchHistoryEntry) -> Unit,
    onClearAllCw: () -> Unit,
    onSelectGenre: (String) -> Unit,
    onOpenQrSetup: () -> Unit,
    onRetryHome: () -> Unit,
    onToggleBoxOpen: (String) -> Unit,
    onOpenTastePicker: () -> Unit,
    onCloseTastePicker: () -> Unit,
    onRefreshForYou: () -> Unit,
    onTasteSearchChange: (String) -> Unit,
    onToggleTasteFavorite: (MediaItem) -> Unit,
    onDismissForYouShelf: (String) -> Unit,
    onRestoreForYouShelves: () -> Unit,
    onToggleKidsMode: () -> Unit = {},
    onChangeCardScale: (String) -> Unit = {},
    listState: LazyListState = rememberLazyListState(),
    shelfStates: MutableMap<String, LazyListState> = remember { mutableMapOf() },
    restoreFocusKey: String? = null,
    onCardOpened: (String) -> Unit = {},
    onFocusRestored: () -> Unit = {},
) {
    val posterWidth = remember(state.appearance.cardScale) {
        when (state.appearance.cardScale) {
            "xs" -> 112.dp
            "sm" -> 126.dp
            "lg" -> 164.dp
            "xl" -> 186.dp
            else -> 142.dp
        }
    }
    val cwWidth = remember(state.appearance.cardScale) {
        when (state.appearance.cardScale) {
            "xs" -> 160.dp
            "sm" -> 182.dp
            "lg" -> 236.dp
            "xl" -> 264.dp
            else -> 208.dp
        }
    }

    val visibleShelves = remember(state.homeShelves, state.appearance.hiddenCatalogKeys) {
        val hidden = state.appearance.hiddenCatalogKeys.toSet()
        state.homeShelves.filterNot { it.key in hidden }
    }
    val coreShelves = remember(visibleShelves) {
        visibleShelves.filter {
            it.categoryKind != "streaming" && !it.key.startsWith("stream-") &&
                it.categoryKind != "studio" && !it.key.startsWith("studio-")
        }
    }
    val streamingShelves = remember(visibleShelves) {
        visibleShelves.filter { it.categoryKind == "streaming" || it.key.startsWith("stream-") }
    }
    val studioShelves = remember(visibleShelves) {
        visibleShelves.filter { it.categoryKind == "studio" || it.key.startsWith("studio-") }
    }
    val scope = rememberCoroutineScope()
    val restoreRequester = remember { FocusRequester() }
    LaunchedEffect(restoreFocusKey, state.cwMenuEntry, state.showTastePicker) {
        if (restoreFocusKey != null && state.cwMenuEntry == null && !state.showTastePicker) {
            repeat(6) {
                withFrameNanos { }
                if (runCatching { restoreRequester.requestFocus() }.isSuccess) {
                    onFocusRestored()
                    return@LaunchedEffect
                }
            }
            delay(60L)
            runCatching { restoreRequester.requestFocus() }
            onFocusRestored()
        }
    }
    fun shelfListState(key: String): LazyListState = shelfStates.getOrPut(key) { LazyListState() }
    fun cardFocusModifier(key: String): Modifier =
        if (key == restoreFocusKey) Modifier.focusRequester(restoreRequester) else Modifier

    Box(Modifier.fillMaxSize()) {
        LazyColumn(
            state = listState,
            contentPadding = PaddingValues(bottom = 36.dp),
            verticalArrangement = Arrangement.spacedBy(22.dp),
            modifier = Modifier.fillMaxSize(),
        ) {
            if (!state.workerConfigured) {
                item(key = "unpaired_banner") {
                    Box(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(start = 24.dp, end = 28.dp, top = 28.dp),
                    ) {
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.SpaceBetween,
                            modifier = Modifier
                                .fillMaxWidth()
                                .clip(RoundedCornerShape(18.dp))
                                .background(Color(0xFF1F1912))
                                .border(1.dp, Color(0x88FBBF24), RoundedCornerShape(18.dp))
                                .padding(horizontal = 20.dp, vertical = 16.dp),
                        ) {
                            Column(Modifier.weight(1f)) {
                                Text("Welcome to Citadel TV", color = Color.White, fontWeight = FontWeight.Bold, fontSize = 16.sp)
                                Spacer(Modifier.height(3.dp))
                                Text(
                                    "Link this TV in seconds with zero typing using your phone's camera.",
                                    color = Color(0xFFFDE68A),
                                    fontSize = 12.sp,
                                )
                            }
                            Spacer(Modifier.width(16.dp))
                            TvPillButton(
                                label = "Link TV with Phone (Show QR)",
                                icon = Icons.Rounded.QrCode2,
                                selected = true,
                                accentColor = CitadelColors.Emerald,
                                onClick = onOpenQrSetup,
                            )
                        }
                    }
                }
            } else if (state.cloudSessionExpired) {
                item(key = "session_expired_banner") {
                    Box(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(start = 24.dp, end = 28.dp, top = 16.dp),
                    ) {
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.SpaceBetween,
                            modifier = Modifier
                                .fillMaxWidth()
                                .clip(RoundedCornerShape(16.dp))
                                .background(Color(0xFF1F1912))
                                .border(1.dp, Color(0x88FBBF24), RoundedCornerShape(16.dp))
                                .padding(horizontal = 18.dp, vertical = 12.dp),
                        ) {
                            Column(Modifier.weight(1f)) {
                                Text("Cloud Sync Session Expired", color = Color.White, fontWeight = FontWeight.Bold, fontSize = 13.sp)
                                Spacer(Modifier.height(2.dp))
                                Text(
                                    "Reconnect via QR to upload this TV's Watchlist & Continue Watching to all devices.",
                                    color = Color(0xFFFDE68A),
                                    fontSize = 11.sp,
                                )
                            }
                            Spacer(Modifier.width(12.dp))
                            TvPillButton(
                                label = "Reconnect (QR)",
                                icon = Icons.Rounded.QrCode2,
                                compact = true,
                                selected = true,
                                accentColor = CitadelColors.Emerald,
                                onClick = onOpenQrSetup,
                            )
                        }
                    }
                }
            }

            if (state.activeGenre == "all" && state.heroItems.isNotEmpty()) {
                item(key = "hero") {
                    IsolatedHeroBanner(
                        items = state.heroItems,
                        watchlistIds = remember(state.watchlist) { state.watchlist.map { it.id }.toSet() },
                        heroCycleSec = state.appearance.heroCycleSec,
                        accentColor = accentColor,
                        onHeroFocused = {
                            if (restoreFocusKey == null && (listState.firstVisibleItemIndex > 0 || listState.firstVisibleItemScrollOffset > 0)) {
                                scope.launch { listState.animateScrollToItem(0, 0) }
                            }
                        },
                        onOpenDetail = onOpenDetail,
                        onPlay = onPlay,
                        onToggleWatchlist = onToggleWatchlist,
                    )
                }
            } else if (!state.workerConfigured) {
                item(key = "top_spacer") { Spacer(Modifier.height(8.dp)) }
            }

            // Inline Catalog Resizing bar right below the Hero (XS / S / M / L / XL)
            item(key = "catalog_scale_bar") {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(start = 24.dp, end = 28.dp)
                        .focusGroup(),
                ) {
                    Text(
                        "Catalog Size",
                        color = CitadelColors.TextMuted,
                        fontSize = 11.5.sp,
                        fontWeight = FontWeight.SemiBold,
                    )
                    listOf("xs" to "XS", "sm" to "S", "md" to "M", "lg" to "L", "xl" to "XL").forEach { (id, label) ->
                        TvPillButton(
                            label = label,
                            accentColor = accentColor,
                            selected = state.appearance.cardScale.equals(id, ignoreCase = true),
                            compact = true,
                        ) {
                            onChangeCardScale(id)
                        }
                    }
                }
            }

            val showCw = state.activeGenre == "all" &&
                state.watchHistory.isNotEmpty() &&
                (!state.appearance.kidsModeOverride || state.activeProfile.isKids)
            if (showCw) {
                item(key = "continue_watching") {
                    Column(Modifier.padding(start = 24.dp)) {
                        Box(Modifier.padding(end = 28.dp)) {
                            TvSectionHeader(
                                title = "Continue Watching",
                                badge = "OK for Resume, Info & Clear",
                            )
                        }
                        LazyRow(
                            state = shelfListState("continue_watching"),
                            contentPadding = PaddingValues(start = 12.dp, end = 28.dp, top = 12.dp, bottom = 12.dp),
                            horizontalArrangement = Arrangement.spacedBy(12.dp),
                        ) {
                            items(
                                state.watchHistory,
                                key = { "${it.mediaId}-${it.season ?: 0}-${it.episode ?: 0}" },
                            ) { entry ->
                                val cardKey = "cw:${entry.mediaId}:${entry.season ?: 0}:${entry.episode ?: 0}"
                                val pct = if (entry.durationSec > 0) {
                                    (entry.positionSec.toFloat() / entry.durationSec.toFloat()).coerceIn(0f, 1f)
                                } else 0.15f
                                TvFocusableCard(
                                    accentColor = accentColor,
                                    modifier = cardFocusModifier(cardKey).width(cwWidth),
                                    onClick = {
                                        onCardOpened(cardKey)
                                        onOpenCwMenu(entry)
                                    },
                                    onLongClick = {
                                        onCardOpened(cardKey)
                                        onOpenCwMenu(entry)
                                    },
                                ) {
                                    Column {
                                        Box(
                                            modifier = Modifier
                                                .fillMaxWidth()
                                                .aspectRatio(16f / 9f)
                                                .background(Color(0xFF1A1A22)),
                                        ) {
                                            val thumb = entry.backdrop ?: entry.poster
                                            if (!thumb.isNullOrBlank()) {
                                                AsyncImage(
                                                    model = thumb,
                                                    contentDescription = entry.title,
                                                    contentScale = ContentScale.Crop,
                                                    modifier = Modifier.fillMaxSize(),
                                                )
                                            }
                                            Box(
                                                modifier = Modifier
                                                    .fillMaxSize()
                                                    .background(Brush.verticalGradient(listOf(Color.Transparent, Color(0xCC000000)))),
                                            )
                                            if (entry.season != null && entry.episode != null) {
                                                Box(
                                                    modifier = Modifier
                                                        .align(Alignment.TopStart)
                                                        .padding(6.dp)
                                                        .clip(RoundedCornerShape(6.dp))
                                                        .background(Color(0xCC000000))
                                                        .padding(horizontal = 6.dp, vertical = 2.dp),
                                                ) {
                                                    Text(
                                                        "S${"%02d".format(entry.season)}E${"%02d".format(entry.episode)}",
                                                        color = Color.White,
                                                        fontSize = 9.sp,
                                                        fontWeight = FontWeight.Bold,
                                                    )
                                                }
                                            }
                                            Box(
                                                contentAlignment = Alignment.Center,
                                                modifier = Modifier
                                                    .align(Alignment.BottomEnd)
                                                    .padding(6.dp)
                                                    .size(26.dp)
                                                    .clip(CircleShape)
                                                    .background(accentColor),
                                            ) {
                                                Icon(Icons.Rounded.PlayArrow, null, tint = Color(0xFF09090B), modifier = Modifier.size(16.dp))
                                            }
                                        }
                                        Column(Modifier.padding(8.dp)) {
                                            Text(entry.title, color = Color.White, fontSize = 12.sp, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                            Spacer(Modifier.height(4.dp))
                                            LinearProgressIndicator(
                                                progress = { pct },
                                                color = accentColor,
                                                trackColor = Color(0xFF27272A),
                                                modifier = Modifier
                                                    .fillMaxWidth()
                                                    .height(3.dp)
                                                    .clip(CircleShape),
                                            )
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }

            // Kids Mode Toggle + Genre / Category Pills
            item(key = "genres") {
                val activeGenres = if (state.isKids) KIDS_GENRE_PILLS else GENRE_PILLS
                LazyRow(
                    contentPadding = PaddingValues(start = 24.dp, end = 28.dp, top = 6.dp, bottom = 6.dp),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    item(key = "kids_mode_toggle") {
                        TvPillButton(
                            label = when {
                                state.activeProfile.isKids -> "Kids Profile"
                                state.appearance.kidsModeOverride -> "Kids Mode: ON"
                                else -> "Kids Mode: Off"
                            },
                            icon = Icons.Rounded.Shield,
                            selected = state.isKids,
                            accentColor = CitadelColors.Sky,
                            onClick = onToggleKidsMode,
                        )
                    }
                    items(activeGenres, key = { it.first }) { (id, label) ->
                        TvPillButton(
                            label = label,
                            selected = state.activeGenre == id,
                            accentColor = accentColor,
                            onClick = { onSelectGenre(id) },
                        )
                    }
                }
            }

            if (state.activeGenre != "all") {
                item(key = "discover_header") {
                    Box(Modifier.padding(start = 24.dp, end = 28.dp)) {
                        TvSectionHeader(
                            title = GENRE_PILLS.firstOrNull { it.first == state.activeGenre }?.second ?: state.activeGenre,
                            badge = "Discover",
                        )
                    }
                }
                if (state.discoverLoading) {
                    item(key = "discover_loading") {
                        Box(Modifier.fillMaxWidth().padding(vertical = 32.dp), contentAlignment = Alignment.Center) {
                            CircularProgressIndicator(color = accentColor)
                        }
                    }
                } else {
                    items(state.discoverItems.chunked(6)) { rowItems ->
                        Row(
                            horizontalArrangement = Arrangement.spacedBy(12.dp),
                            modifier = Modifier.padding(start = 24.dp, end = 28.dp),
                        ) {
                            rowItems.forEach { item ->
                                val cardKey = "disc:${state.activeGenre}:${item.id}"
                                TvPosterCard(
                                    item = item,
                                    width = posterWidth,
                                    accentColor = accentColor,
                                    modifier = cardFocusModifier(cardKey),
                                    onClick = {
                                        onCardOpened(cardKey)
                                        onOpenDetail(item)
                                    },
                                )
                            }
                        }
                    }
                }
            } else {
                // Personalized "For You" Recommendations Engine (Recommendr + AI Themes)
                if (state.workerConfigured) {
                    item(key = "for_you_header") {
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.SpaceBetween,
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(start = 24.dp, end = 28.dp),
                        ) {
                            Column(Modifier.weight(1f)) {
                                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                    Icon(Icons.Rounded.AutoAwesome, null, tint = if (state.forYouUsedAi) Color(0xFFA78BFA) else accentColor, modifier = Modifier.size(18.dp))
                                    Text("For ${state.activeProfile.name}", color = Color.White, fontSize = 18.sp, fontWeight = FontWeight.Black)
                                    Box(
                                        modifier = Modifier
                                            .clip(RoundedCornerShape(50))
                                            .background(if (state.forYouUsedAi) Color(0x33A78BFA) else Color.White.copy(alpha = 0.08f))
                                            .padding(horizontal = 8.dp, vertical = 2.dp),
                                    ) {
                                        Text(
                                            if (state.forYouUsedAi) "AI Curated" else "For You",
                                            color = if (state.forYouUsedAi) Color(0xFFDDD6FE) else CitadelColors.TextSecondary,
                                            fontSize = 10.sp,
                                            fontWeight = FontWeight.Bold,
                                        )
                                    }
                                }
                                state.forYouTasteSummary?.takeIf { it.isNotBlank() }?.let { summary ->
                                    Spacer(Modifier.height(2.dp))
                                    Text(summary, color = CitadelColors.TextSecondary, fontSize = 11.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                }
                            }
                            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                if (state.tasteProfile.dismissedShelfIds.isNotEmpty()) {
                                    TvPillButton(
                                        label = "Restore (${state.tasteProfile.dismissedShelfIds.size})",
                                        accentColor = accentColor,
                                        onClick = onRestoreForYouShelves,
                                    )
                                }
                                TvPillButton(
                                    label = "Pick Favorites (${state.tasteProfile.seedFavorites.size})",
                                    icon = Icons.Rounded.AutoAwesome,
                                    accentColor = Color(0xFFA78BFA),
                                    onClick = onOpenTastePicker,
                                )
                                if (state.forYouShelves.isNotEmpty()) {
                                    TvPillButton(
                                        label = "Refresh",
                                        icon = Icons.Rounded.Refresh,
                                        accentColor = accentColor,
                                        onClick = onRefreshForYou,
                                    )
                                }
                            }
                        }
                    }

                    if (state.forYouLoading && state.forYouShelves.isEmpty()) {
                        item(key = "for_you_loading") {
                            Row(
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(10.dp),
                                modifier = Modifier.padding(start = 24.dp, end = 28.dp),
                            ) {
                                CircularProgressIndicator(color = accentColor, modifier = Modifier.size(18.dp), strokeWidth = 2.dp)
                                Text("Building personalized picks for ${state.activeProfile.name}...", color = CitadelColors.TextSecondary, fontSize = 12.sp)
                            }
                        }
                    } else if (state.forYouShelves.isEmpty()) {
                        item(key = "for_you_cta") {
                            Row(
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.SpaceBetween,
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .padding(start = 24.dp, end = 28.dp)
                                    .clip(RoundedCornerShape(18.dp))
                                    .background(Color(0xFF151520))
                                    .border(1.dp, Color(0x44A78BFA), RoundedCornerShape(18.dp))
                                    .padding(horizontal = 22.dp, vertical = 16.dp),
                            ) {
                                Column(Modifier.weight(1f)) {
                                    Text("Personalize your Home screen", color = Color.White, fontSize = 15.sp, fontWeight = FontWeight.Bold)
                                    Spacer(Modifier.height(3.dp))
                                    Text(
                                        "Pick 3–5 favorite movies or TV shows — or start watching — to unlock Top Picks, \"Because you watched\", and AI-curated theme rows tailored to ${state.activeProfile.name}.",
                                        color = CitadelColors.TextSecondary,
                                        fontSize = 12.sp,
                                        lineHeight = 16.sp,
                                    )
                                }
                                Spacer(Modifier.width(16.dp))
                                TvPillButton(
                                    label = "Pick Favorites",
                                    icon = Icons.Rounded.AutoAwesome,
                                    selected = true,
                                    accentColor = Color(0xFFA78BFA),
                                    onClick = onOpenTastePicker,
                                )
                            }
                        }
                    } else {
                        val visibleForYou = state.forYouShelves.filterNot { it.id in state.tasteProfile.dismissedShelfIds }
                        items(visibleForYou, key = { "fy-${it.id}" }) { shelf ->
                            val isAi = shelf.source == "ai" || shelf.kind == "ai_theme"
                            Column(Modifier.padding(start = 24.dp)) {
                                Row(
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.SpaceBetween,
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .padding(end = 28.dp, bottom = 8.dp),
                                ) {
                                    Row(
                                        verticalAlignment = Alignment.CenterVertically,
                                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                                        modifier = Modifier.weight(1f),
                                    ) {
                                        Text(shelf.title, color = Color.White, fontSize = 17.sp, fontWeight = FontWeight.Bold, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                        Box(
                                            modifier = Modifier
                                                .clip(RoundedCornerShape(50))
                                                .background(if (isAi) Color(0x33A78BFA) else Color.White.copy(alpha = 0.08f))
                                                .padding(horizontal = 8.dp, vertical = 2.dp),
                                        ) {
                                            Text(
                                                if (isAi) "AI Theme" else "For You",
                                                color = if (isAi) Color(0xFFDDD6FE) else CitadelColors.TextSecondary,
                                                fontSize = 10.sp,
                                                fontWeight = FontWeight.SemiBold,
                                            )
                                        }
                                    }
                                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                        Text(shelf.subtitle ?: "${shelf.items.size} picks", color = CitadelColors.TextMuted, fontSize = 11.sp, maxLines = 1)
                                        TvPillButton(
                                            label = "",
                                            icon = Icons.Rounded.Close,
                                            accentColor = CitadelColors.Rose,
                                            onClick = { onDismissForYouShelf(shelf.id) },
                                        )
                                    }
                                }
                                LazyRow(
                                    state = shelfListState("fy-${shelf.id}"),
                                    contentPadding = PaddingValues(start = 12.dp, end = 28.dp, top = 12.dp, bottom = 12.dp),
                                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                                ) {
                                    items(shelf.items, key = { "fy-${shelf.id}-${it.id}" }) { item ->
                                        val cardKey = "fy:${shelf.id}:${item.id}"
                                        TvPosterCard(
                                            item = item,
                                            width = posterWidth,
                                            accentColor = if (isAi) Color(0xFFA78BFA) else accentColor,
                                            modifier = cardFocusModifier(cardKey),
                                            onClick = {
                                                onCardOpened(cardKey)
                                                onOpenDetail(item)
                                            },
                                        )
                                    }
                                }
                            }
                        }
                    }
                }

                if (state.homeLoading && state.homeShelves.isEmpty()) {
                    item(key = "home_loading") {
                        Box(Modifier.fillMaxWidth().padding(vertical = 48.dp), contentAlignment = Alignment.Center) {
                            CircularProgressIndicator(color = accentColor)
                        }
                    }
                } else if (state.homeError != null && state.homeShelves.isEmpty() && state.workerConfigured) {
                    item(key = "home_error") {
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.SpaceBetween,
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(start = 24.dp, end = 28.dp)
                                .clip(RoundedCornerShape(16.dp))
                                .background(Color(0xFF1A1416))
                                .border(1.dp, Color(0x55FB7185), RoundedCornerShape(16.dp))
                                .padding(horizontal = 20.dp, vertical = 14.dp),
                        ) {
                            Text(state.homeError, color = Color(0xFFFECDD3), fontSize = 12.sp, modifier = Modifier.weight(1f))
                            Spacer(Modifier.width(12.dp))
                            TvPillButton("Retry", accentColor, icon = Icons.Rounded.Refresh, selected = true, onClick = onRetryHome)
                        }
                    }
                }
                items(coreShelves, key = { it.key }) { shelf ->
                    Column(Modifier.padding(start = 24.dp)) {
                        Box(Modifier.padding(end = 28.dp)) {
                            TvSectionHeader(
                                title = shelf.title,
                                badge = shelf.badge,
                                trailing = "${shelf.items.size} titles",
                            )
                        }
                        LazyRow(
                            state = shelfListState(shelf.key),
                            contentPadding = PaddingValues(start = 12.dp, end = 28.dp, top = 12.dp, bottom = 12.dp),
                            horizontalArrangement = Arrangement.spacedBy(12.dp),
                        ) {
                            items(shelf.items, key = { "${shelf.key}-${it.id}" }) { item ->
                                val cardKey = "shelf:${shelf.key}:${item.id}"
                                TvPosterCard(
                                    item = item,
                                    width = posterWidth,
                                    accentColor = accentColor,
                                    modifier = cardFocusModifier(cardKey),
                                    onClick = {
                                        onCardOpened(cardKey)
                                        onOpenDetail(item)
                                    },
                                )
                            }
                        }
                    }
                }

                // Streaming Services — clickable brand boxes (matches Web & Mobile)
                if (streamingShelves.isNotEmpty()) {
                    item(key = "streaming_hub_header") {
                        Box(Modifier.padding(start = 24.dp, end = 28.dp)) {
                            TvSectionHeader(
                                title = "Streaming Services",
                                badge = "${streamingShelves.size} services",
                                trailing = "Select a box to browse",
                            )
                        }
                    }
                    items(streamingShelves.chunked(5), key = { row -> "stream-row-${row.first().key}" }) { row ->
                        BrandHubBoxRow(
                            shelves = row,
                            columns = 5,
                            openBoxKeys = state.openBoxKeys,
                            kindLabel = "STREAMING",
                            fallbackAccent = accentColor,
                            onToggleBoxOpen = onToggleBoxOpen,
                        )
                    }
                    streamingShelves.filter { it.key in state.openBoxKeys }.forEach { shelf ->
                        item(key = "stream-open-${shelf.key}") {
                            ExpandedHubShelf(
                                shelf = shelf,
                                kindBadge = "Streaming Catalog",
                                posterWidth = posterWidth,
                                fallbackAccent = accentColor,
                                shelfState = shelfListState("expanded-${shelf.key}"),
                                restoreFocusKey = restoreFocusKey,
                                restoreRequester = restoreRequester,
                                onCardOpened = onCardOpened,
                                onCollapse = { onToggleBoxOpen(shelf.key) },
                                onOpenDetail = onOpenDetail,
                            )
                        }
                    }
                }

                // Studios — clickable brand boxes (matches Web & Mobile)
                if (studioShelves.isNotEmpty()) {
                    item(key = "studio_hub_header") {
                        Box(Modifier.padding(start = 24.dp, end = 28.dp)) {
                            TvSectionHeader(
                                title = "Studios",
                                badge = "${studioShelves.size} studios",
                                trailing = "Select a box to browse",
                            )
                        }
                    }
                    items(studioShelves.chunked(5), key = { row -> "studio-row-${row.first().key}" }) { row ->
                        BrandHubBoxRow(
                            shelves = row,
                            columns = 5,
                            openBoxKeys = state.openBoxKeys,
                            kindLabel = "STUDIO",
                            fallbackAccent = accentColor,
                            onToggleBoxOpen = onToggleBoxOpen,
                        )
                    }
                    studioShelves.filter { it.key in state.openBoxKeys }.forEach { shelf ->
                        item(key = "studio-open-${shelf.key}") {
                            ExpandedHubShelf(
                                shelf = shelf,
                                kindBadge = "Studio Catalog",
                                posterWidth = posterWidth,
                                fallbackAccent = accentColor,
                                shelfState = shelfListState("expanded-${shelf.key}"),
                                restoreFocusKey = restoreFocusKey,
                                restoreRequester = restoreRequester,
                                onCardOpened = onCardOpened,
                                onCollapse = { onToggleBoxOpen(shelf.key) },
                                onOpenDetail = onOpenDetail,
                            )
                        }
                    }
                }
            }
        }

        // Action modal for Continue Watching (true modal Dialog traps D-pad focus cleanly for TV remote)
        state.cwMenuEntry?.let { entry ->
            Dialog(
                onDismissRequest = onDismissCwMenu,
                properties = DialogProperties(
                    usePlatformDefaultWidth = false,
                    dismissOnBackPress = true,
                    dismissOnClickOutside = true,
                ),
            ) {
                val cwResumeFocus = remember(entry.mediaId, entry.season, entry.episode) { FocusRequester() }
                LaunchedEffect(entry.mediaId, entry.season, entry.episode) {
                    repeat(8) {
                        withFrameNanos { }
                        if (runCatching { cwResumeFocus.requestFocus() }.isSuccess) return@LaunchedEffect
                    }
                    delay(50L)
                    runCatching { cwResumeFocus.requestFocus() }
                }
                val posMin = entry.positionSec / 60
                val posRem = entry.positionSec % 60
                val cwSubtitle = if (entry.season != null && entry.episode != null) {
                    "S${"%02d".format(entry.season)}E${"%02d".format(entry.episode)}${entry.episodeTitle?.takeIf { it.isNotBlank() }?.let { " · $it" }.orEmpty()}"
                } else {
                    val typeLabel = if (entry.mediaType.equals("series", true) || entry.mediaType.equals("tv", true)) "TV Series" else "Movie"
                    if (entry.positionSec > 0) "$typeLabel · Resume at %d:%02d".format(posMin, posRem) else typeLabel
                }
                Box(
                    contentAlignment = Alignment.Center,
                    modifier = Modifier
                        .fillMaxSize()
                        .background(Color(0xB8000000)),
                ) {
                    Column(
                        verticalArrangement = Arrangement.spacedBy(10.dp),
                        modifier = Modifier
                            .width(400.dp)
                            .clip(RoundedCornerShape(22.dp))
                            .background(Color(0xFF121218))
                            .border(1.dp, CitadelColors.Border, RoundedCornerShape(22.dp))
                            .focusGroup()
                            .padding(22.dp),
                    ) {
                        Text(entry.title, color = Color.White, fontWeight = FontWeight.Bold, fontSize = 17.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        Text(cwSubtitle, color = CitadelColors.TextSecondary, fontSize = 12.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        Spacer(Modifier.height(2.dp))
                        TvPillButton(
                            label = "Resume Playback",
                            icon = Icons.Rounded.PlayArrow,
                            selected = true,
                            accentColor = accentColor,
                            modifier = Modifier.fillMaxWidth().focusRequester(cwResumeFocus),
                            onClick = {
                                onDismissCwMenu()
                                onPlayHistory(entry)
                            },
                        )
                        TvPillButton(
                            label = "Show / Movie Info",
                            icon = Icons.Rounded.Info,
                            accentColor = accentColor,
                            modifier = Modifier.fillMaxWidth(),
                            onClick = {
                                onDismissCwMenu()
                                onOpenDetail(MediaItem(id = entry.mediaId, type = entry.mediaType, name = entry.title, poster = entry.poster, background = entry.backdrop))
                            },
                        )
                        TvPillButton(
                            label = "Remove from Watch History",
                            icon = Icons.Rounded.Delete,
                            accentColor = CitadelColors.Rose,
                            modifier = Modifier.fillMaxWidth(),
                            onClick = { onRemoveCw(entry) },
                        )
                        TvPillButton(
                            label = "Clear All Continue Watching",
                            icon = Icons.Rounded.Delete,
                            accentColor = CitadelColors.Rose,
                            modifier = Modifier.fillMaxWidth(),
                            onClick = onClearAllCw,
                        )
                        TvPillButton(
                            label = "Cancel",
                            accentColor = accentColor,
                            modifier = Modifier.fillMaxWidth(),
                            onClick = onDismissCwMenu,
                        )
                    }
                }
            }
        }

        // Focus-trapped Taste / Favorites Picker Modal for TV remote
        if (state.showTastePicker) {
            TastePickerModal(
                state = state,
                accentColor = accentColor,
                onSearchChange = onTasteSearchChange,
                onToggleFavorite = onToggleTasteFavorite,
                onClose = onCloseTastePicker,
            )
        }
    }
}

@Composable
private fun TastePickerModal(
    state: AppUiState,
    accentColor: Color,
    onSearchChange: (String) -> Unit,
    onToggleFavorite: (MediaItem) -> Unit,
    onClose: () -> Unit,
) {
    val doneFocus = remember { FocusRequester() }
    LaunchedEffect(Unit) {
        delay(60L)
        runCatching { doneFocus.requestFocus() }
    }
    val favIds = remember(state.tasteProfile.seedFavorites) {
        state.tasteProfile.seedFavorites.map { it.id }.toSet()
    }
    val pool = remember(state.tasteSearchQuery, state.tasteSearchResults, state.homeShelves) {
        if (state.tasteSearchQuery.trim().length >= 2) {
            state.tasteSearchResults
        } else {
            state.homeShelves.flatMap { it.items.take(8) }.distinctBy { it.id }.take(18)
        }
    }

    Box(
        contentAlignment = Alignment.Center,
        modifier = Modifier
            .fillMaxSize()
            .background(Color(0xDD000000))
            .padding(24.dp),
    ) {
        Column(
            verticalArrangement = Arrangement.spacedBy(12.dp),
            modifier = Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(22.dp))
                .background(Color(0xFF121218))
                .border(1.dp, CitadelColors.Border, RoundedCornerShape(22.dp))
                .focusGroup()
                .padding(22.dp),
        ) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween,
                modifier = Modifier.fillMaxWidth(),
            ) {
                Column {
                    Text(
                        "Pick Favorites for ${state.activeProfile.name}",
                        color = Color.White,
                        fontSize = 18.sp,
                        fontWeight = FontWeight.Black,
                    )
                    Text(
                        "${state.tasteProfile.seedFavorites.size} selected · Tap any movie or show to toggle",
                        color = CitadelColors.TextSecondary,
                        fontSize = 11.sp,
                    )
                }
                TvPillButton(
                    label = "Done",
                    icon = Icons.Rounded.Check,
                    selected = true,
                    accentColor = CitadelColors.Emerald,
                    modifier = Modifier.focusRequester(doneFocus),
                    onClick = onClose,
                )
            }

            if (state.tasteProfile.seedFavorites.isNotEmpty()) {
                LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    items(state.tasteProfile.seedFavorites, key = { it.id }) { fav ->
                        TvPillButton(
                            label = fav.title,
                            icon = Icons.Rounded.Close,
                            selected = true,
                            accentColor = Color(0xFFA78BFA),
                            onClick = {
                                onToggleFavorite(
                                    MediaItem(
                                        id = fav.id,
                                        type = fav.mediaType,
                                        name = fav.title,
                                        poster = fav.poster,
                                        releaseInfo = fav.releaseInfo,
                                    ),
                                )
                            },
                        )
                    }
                }
            }

            OutlinedTextField(
                value = state.tasteSearchQuery,
                onValueChange = onSearchChange,
                singleLine = true,
                leadingIcon = { Icon(Icons.Rounded.Search, null, tint = CitadelColors.TextSecondary) },
                placeholder = { Text("Optional: search a favorite movie or TV show...", color = CitadelColors.TextMuted, fontSize = 12.sp) },
                colors = OutlinedTextFieldDefaults.colors(
                    focusedTextColor = Color.White,
                    unfocusedTextColor = Color.White,
                    focusedBorderColor = accentColor,
                    unfocusedBorderColor = CitadelColors.Border,
                    focusedContainerColor = Color(0xFF0B0B10),
                    unfocusedContainerColor = Color(0xFF0B0B10),
                ),
                shape = RoundedCornerShape(14.dp),
                modifier = Modifier.fillMaxWidth(),
            )

            if (state.tasteSearchLoading) {
                Box(Modifier.fillMaxWidth().padding(vertical = 24.dp), contentAlignment = Alignment.Center) {
                    CircularProgressIndicator(color = accentColor)
                }
            } else {
                LazyColumn(
                    verticalArrangement = Arrangement.spacedBy(10.dp),
                    modifier = Modifier.weight(1f, fill = false),
                ) {
                    items(pool.chunked(6)) { row ->
                        Row(
                            horizontalArrangement = Arrangement.spacedBy(10.dp),
                            modifier = Modifier.fillMaxWidth(),
                        ) {
                            row.forEach { item ->
                                val picked = item.id in favIds
                                Box(Modifier.weight(1f)) {
                                    TvPosterCard(
                                        item = item,
                                        width = 132.dp,
                                        accentColor = if (picked) CitadelColors.Emerald else accentColor,
                                        onClick = { onToggleFavorite(item) },
                                    )
                                    if (picked) {
                                        Box(
                                            modifier = Modifier
                                                .align(Alignment.TopEnd)
                                                .padding(6.dp)
                                                .clip(CircleShape)
                                                .background(CitadelColors.Emerald)
                                                .padding(4.dp),
                                        ) {
                                            Icon(Icons.Rounded.Check, null, tint = Color(0xFF09090B), modifier = Modifier.size(12.dp))
                                        }
                                    }
                                }
                            }
                            repeat((6 - row.size).coerceAtLeast(0)) {
                                Spacer(Modifier.weight(1f))
                            }
                        }
                    }
                }
            }
        }
    }
}

/** Parses a #RRGGBB hex string from the Worker into a Compose Color. */
private fun parseBrandColor(hex: String?, fallback: Color): Color {
    if (hex.isNullOrBlank()) return fallback
    return runCatching { Color(android.graphics.Color.parseColor(hex.trim())) }.getOrDefault(fallback)
}

private fun catalogInitials(name: String): String {
    val words = name.trim().split(Regex("\\s+")).filter { it.isNotEmpty() }
    return when {
        words.isEmpty() -> "?"
        words.size == 1 -> words[0].take(2).uppercase()
        else -> (words[0].first().toString() + words[1].first().toString()).uppercase()
    }
}

@Composable
private fun BrandHubBoxRow(
    shelves: List<MediaShelf>,
    columns: Int,
    openBoxKeys: Set<String>,
    kindLabel: String,
    fallbackAccent: Color,
    onToggleBoxOpen: (String) -> Unit,
) {
    Row(
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        modifier = Modifier
            .fillMaxWidth()
            .padding(start = 24.dp, end = 28.dp),
    ) {
        shelves.forEach { shelf ->
            val brandColor = parseBrandColor(shelf.accentHex, fallbackAccent)
            val isOpen = shelf.key in openBoxKeys
            TvFocusableCard(
                accentColor = brandColor,
                cornerRadius = 16.dp,
                modifier = Modifier.weight(1f).height(98.dp),
                onClick = { onToggleBoxOpen(shelf.key) },
            ) {
                Box(
                    modifier = Modifier
                        .fillMaxSize()
                        .background(if (isOpen) Color(0xFF1F1F2B) else Color(0xFF121218))
                        .padding(horizontal = 14.dp, vertical = 12.dp),
                ) {
                    Text(
                        text = catalogInitials(shelf.title),
                        color = brandColor.copy(alpha = 0.13f),
                        fontSize = 46.sp,
                        fontWeight = FontWeight.Black,
                        modifier = Modifier.align(Alignment.BottomEnd),
                    )
                    Column(
                        verticalArrangement = Arrangement.SpaceBetween,
                        modifier = Modifier.fillMaxSize(),
                    ) {
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(6.dp),
                        ) {
                            Box(
                                modifier = Modifier
                                    .size(8.dp)
                                    .clip(CircleShape)
                                    .background(brandColor),
                            )
                            Text(
                                text = if (isOpen) "OPEN" else kindLabel,
                                color = if (isOpen) brandColor else CitadelColors.TextSecondary,
                                fontSize = 9.sp,
                                fontWeight = FontWeight.Bold,
                                maxLines = 1,
                            )
                        }
                        Text(
                            text = shelf.title,
                            color = Color.White,
                            fontSize = 14.sp,
                            fontWeight = FontWeight.Bold,
                            maxLines = 2,
                            overflow = TextOverflow.Ellipsis,
                            lineHeight = 16.sp,
                        )
                        Text(
                            text = "${shelf.items.size} titles · ${if (isOpen) "Hide" else "Browse"}",
                            color = CitadelColors.TextMuted,
                            fontSize = 10.sp,
                            maxLines = 1,
                        )
                    }
                }
            }
        }
        repeat((columns - shelves.size).coerceAtLeast(0)) {
            Spacer(Modifier.weight(1f))
        }
    }
}

@Composable
private fun ExpandedHubShelf(
    shelf: MediaShelf,
    kindBadge: String,
    posterWidth: androidx.compose.ui.unit.Dp,
    fallbackAccent: Color,
    shelfState: LazyListState,
    restoreFocusKey: String?,
    restoreRequester: FocusRequester,
    onCardOpened: (String) -> Unit,
    onCollapse: () -> Unit,
    onOpenDetail: (MediaItem) -> Unit,
) {
    val brandColor = parseBrandColor(shelf.accentHex, fallbackAccent)
    Column(Modifier.padding(start = 24.dp)) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween,
            modifier = Modifier
                .fillMaxWidth()
                .padding(end = 28.dp, bottom = 8.dp),
        ) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Box(
                    modifier = Modifier
                        .size(10.dp)
                        .clip(CircleShape)
                        .background(brandColor),
                )
                Text(shelf.title, color = Color.White, fontSize = 17.sp, fontWeight = FontWeight.Bold)
                Box(
                    modifier = Modifier
                        .clip(RoundedCornerShape(50))
                        .background(Color.White.copy(alpha = 0.08f))
                        .padding(horizontal = 8.dp, vertical = 2.dp),
                ) {
                    Text(kindBadge, color = CitadelColors.TextSecondary, fontSize = 10.sp, fontWeight = FontWeight.SemiBold)
                }
            }
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                Text("${shelf.items.size} titles", color = CitadelColors.TextMuted, fontSize = 11.sp)
                TvPillButton(label = "Collapse", accentColor = brandColor, onClick = onCollapse)
            }
        }
        LazyRow(
            state = shelfState,
            contentPadding = PaddingValues(start = 12.dp, end = 28.dp, top = 12.dp, bottom = 12.dp),
            horizontalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            items(shelf.items, key = { "${shelf.key}-${it.id}" }) { item ->
                val cardKey = "exp:${shelf.key}:${item.id}"
                TvPosterCard(
                    item = item,
                    width = posterWidth,
                    accentColor = brandColor,
                    modifier = if (cardKey == restoreFocusKey) Modifier.focusRequester(restoreRequester) else Modifier,
                    onClick = {
                        onCardOpened(cardKey)
                        onOpenDetail(item)
                    },
                )
            }
        }
    }
}

/** Isolated Hero Banner owning its own cycle timer so Home shelves never recompose. */
@Composable
private fun IsolatedHeroBanner(
    items: List<MediaItem>,
    watchlistIds: Set<String>,
    heroCycleSec: Int,
    accentColor: Color,
    onHeroFocused: () -> Unit,
    onOpenDetail: (MediaItem) -> Unit,
    onPlay: (MediaItem) -> Unit,
    onToggleWatchlist: (MediaItem) -> Unit,
) {
    var index by remember { mutableIntStateOf(0) }
    var heroHasFocus by remember { mutableStateOf(false) }
    LaunchedEffect(heroHasFocus) {
        if (heroHasFocus) {
            delay(60L)
            onHeroFocused()
            delay(140L)
            onHeroFocused()
        }
    }
    LaunchedEffect(items.size, heroCycleSec) {
        if (items.size <= 1 || heroCycleSec <= 0) return@LaunchedEffect
        while (true) {
            delay(heroCycleSec * 1000L)
            index = (index + 1) % items.size
        }
    }
    val item = items.getOrNull(index % items.size.coerceAtLeast(1)) ?: return
    val saved = item.id in watchlistIds

    Box(
        modifier = Modifier
            .fillMaxWidth()
            .padding(start = 24.dp, end = 24.dp, top = 16.dp)
            .height(320.dp)
            .clip(RoundedCornerShape(20.dp))
            .background(CitadelColors.Surface)
            .border(1.dp, CitadelColors.Border, RoundedCornerShape(20.dp))
            .onFocusChanged { heroHasFocus = it.hasFocus }
            .onPreviewKeyEvent { evt ->
                if (evt.type == KeyEventType.KeyDown && evt.nativeKeyEvent.keyCode == AndroidKeyEvent.KEYCODE_DPAD_UP) {
                    onHeroFocused()
                }
                false
            },
    ) {
        item.heroUrl?.let { url ->
            AsyncImage(
                model = url,
                contentDescription = item.name,
                contentScale = ContentScale.Crop,
                alignment = Alignment.TopCenter,
                modifier = Modifier.fillMaxSize(),
            )
        }
        Box(
            modifier = Modifier
                .fillMaxSize()
                .background(Brush.horizontalGradient(listOf(Color(0xE609090B), Color(0x6609090B), Color.Transparent))),
        )
        Box(
            modifier = Modifier
                .fillMaxSize()
                .background(
                    Brush.verticalGradient(
                        0.0f to Color(0x8809090B),
                        0.24f to Color.Transparent,
                        0.70f to Color(0x6609090B),
                        1.0f to CitadelColors.Background,
                    ),
                ),
        )
        Column(
            modifier = Modifier
                .align(Alignment.BottomStart)
                .padding(start = 28.dp, end = 40.dp, top = 28.dp, bottom = 24.dp)
                .width(520.dp),
        ) {
            Text(
                item.name,
                color = Color.White,
                fontSize = 28.sp,
                lineHeight = 32.sp,
                fontWeight = FontWeight.Black,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
            )
            Spacer(Modifier.height(6.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                Text(
                    if (item.isSeries) "TV SERIES" else "MOVIE",
                    color = CitadelColors.TextSecondary,
                    fontSize = 11.sp,
                    fontWeight = FontWeight.Bold,
                )
                item.releaseInfo?.take(4)?.let {
                    Text("· $it", color = CitadelColors.TextSecondary, fontSize = 11.sp)
                }
                item.imdbRating?.let {
                    Text("· ★ $it", color = Color(0xFFF5C518), fontSize = 12.sp, fontWeight = FontWeight.Bold)
                }
            }
            item.description?.takeIf { it.isNotBlank() }?.let {
                Spacer(Modifier.height(6.dp))
                Text(
                    it,
                    color = Color(0xFFE4E4E7),
                    fontSize = 12.sp,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                    lineHeight = 16.sp,
                )
            }
            Spacer(Modifier.height(14.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
                TvPillButton(
                    label = "View Details",
                    selected = true,
                    accentColor = accentColor,
                    onClick = { onOpenDetail(item) },
                )
                TvPillButton(
                    label = "Play Now",
                    icon = Icons.Rounded.PlayArrow,
                    accentColor = accentColor,
                    onClick = { onPlay(item) },
                )
                TvPillButton(
                    label = if (saved) "Saved" else "Watchlist",
                    icon = if (saved) Icons.Rounded.Bookmark else Icons.Rounded.BookmarkBorder,
                    accentColor = accentColor,
                    onClick = { onToggleWatchlist(item) },
                )
            }
        }
        if (items.size > 1) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                modifier = Modifier
                    .align(Alignment.BottomEnd)
                    .padding(end = 28.dp, bottom = 24.dp),
            ) {
                Row(horizontalArrangement = Arrangement.spacedBy(5.dp), verticalAlignment = Alignment.CenterVertically) {
                    items.forEachIndexed { idx, _ ->
                        val active = idx == (index % items.size)
                        Box(
                            modifier = Modifier
                                .height(6.dp)
                                .width(if (active) 20.dp else 6.dp)
                                .clip(CircleShape)
                                .background(if (active) Color.White else Color.White.copy(alpha = 0.38f)),
                        )
                    }
                }
                TvPillButton(
                    label = "",
                    icon = Icons.Rounded.ChevronLeft,
                    accentColor = accentColor,
                    onClick = { index = (index - 1 + items.size) % items.size },
                )
                TvPillButton(
                    label = "",
                    icon = Icons.Rounded.ChevronRight,
                    accentColor = accentColor,
                    onClick = { index = (index + 1) % items.size },
                )
            }
        }
    }
}
