package com.normandytv.app.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.border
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
import androidx.compose.foundation.lazy.grid.LazyGridState
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.lazy.grid.rememberLazyGridState
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.ArrowBack
import androidx.compose.material.icons.rounded.GridView
import androidx.compose.material.icons.rounded.PlayArrow
import androidx.compose.material.icons.rounded.Refresh
import androidx.compose.material.icons.rounded.Star
import androidx.compose.material.icons.rounded.Visibility
import androidx.compose.material.icons.rounded.VisibilityOff
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil.compose.AsyncImage
import com.normandytv.app.data.ResolvedStream
import com.normandytv.app.data.SportsAddonItem
import com.normandytv.app.data.SportsEvent
import com.normandytv.app.ui.AppUiState
import com.normandytv.app.ui.theme.CitadelColors
import com.normandytv.app.ui.theme.TvFocusableCard
import com.normandytv.app.ui.theme.TvPillButton
import com.normandytv.app.ui.theme.TvSectionHeader

private val SPORTS_CATEGORIES = listOf(
    "football" to "Football",
    "basketball" to "Basketball",
    "baseball" to "Baseball",
    "hockey" to "Hockey",
    "soccer" to "Soccer",
    "mma" to "MMA",
    "racing" to "Motorsports",
    "tennis" to "Tennis",
    "golf" to "Golf",
)

private const val MAX_APPROVED_SPORTS_STREAMS = 25

private val RES_4K_RE = Regex("\\b(?:4k|2160p|uhd|3840\\s*[x\u00d7]\\s*2160)\\b", RegexOption.IGNORE_CASE)
private val RES_1440_RE = Regex("\\b(?:1440p|2560\\s*[x\u00d7]\\s*1440)\\b", RegexOption.IGNORE_CASE)
private val RES_1080_RE = Regex("\\b(?:1080[pi]?|fhd|1920\\s*[x\u00d7]\\s*1080)\\b", RegexOption.IGNORE_CASE)
private val RES_720_RE = Regex("\\b(?:720[pi]?|1280\\s*[x\u00d7]\\s*720)\\b", RegexOption.IGNORE_CASE)
private val RES_HD_RE = Regex("\\bhd\\b", RegexOption.IGNORE_CASE)
private val RES_DIM_RE = Regex("\\b(\\d{3,4})\\s*[x\u00d7]\\s*(\\d{3,4})\\b", RegexOption.IGNORE_CASE)
private val RES_576_RE = Regex("\\b576[pi]?\\b", RegexOption.IGNORE_CASE)
private val RES_540_RE = Regex("\\b540[pi]?\\b", RegexOption.IGNORE_CASE)
private val RES_480_RE = Regex("\\b480[pi]?\\b", RegexOption.IGNORE_CASE)
private val RES_360_RE = Regex("\\b360[pi]?\\b", RegexOption.IGNORE_CASE)
private val RES_240_RE = Regex("\\b240[pi]?\\b", RegexOption.IGNORE_CASE)
private val RES_GENERIC_LOW_RE = Regex("\\b([1-6]\\d{2})[pi]\\b", RegexOption.IGNORE_CASE)
private val RES_SD_RE = Regex("\\b(?:sd|lq|low[\\s._-]?quality|low[\\s._-]?res)\\b", RegexOption.IGNORE_CASE)
private val LOW_BITRATE_RE = Regex("(?:~?\\s*(?:0\\.\\d+|1\\.[0-5])\\s*mbps|\\b[2-9]\\d{2}\\s*kbps\\b)", RegexOption.IGNORE_CASE)
private val SLATE_BITRATE_RE = Regex("(?:~?\\s*0\\.[0-6]\\d*\\s*mbps|\\b[1-6]\\d{2}\\s*kbps\\b|\\b\\d{1,2}\\s*kbps\\b)", RegexOption.IGNORE_CASE)
private val FPS_HIGH_RE = Regex("\\b(?:50|60)\\s?fps\\b|\\b1080p?(?:50|60)\\b|\\b720p?(?:50|60)\\b", RegexOption.IGNORE_CASE)

private fun detectSportsHeight(
    stream: ResolvedStream,
    health: com.normandytv.app.data.StreamHealthInfo?,
): Int? {
    val probed = health?.height
    if (probed != null && probed > 0) return probed
    val combined = listOfNotNull(
        health?.detectedResolution,
        stream.badges.resolution,
        stream.cleanTitle,
        stream.rawTitle,
        stream.subtitle,
    ).joinToString(" ")
    if (combined.isBlank()) return null
    if (RES_4K_RE.containsMatchIn(combined)) return 2160
    if (RES_1440_RE.containsMatchIn(combined)) return 1440
    if (RES_1080_RE.containsMatchIn(combined)) return 1080
    if (RES_720_RE.containsMatchIn(combined)) return 720
    val dim = RES_DIM_RE.find(combined)
    if (dim != null) {
        val h = dim.groupValues[2].toIntOrNull()
        if (h != null && h in 180..4320) return h
    }
    if (RES_576_RE.containsMatchIn(combined)) return 576
    if (RES_540_RE.containsMatchIn(combined)) return 540
    if (RES_480_RE.containsMatchIn(combined)) return 480
    if (RES_360_RE.containsMatchIn(combined)) return 360
    if (RES_240_RE.containsMatchIn(combined)) return 240
    val genericLow = RES_GENERIC_LOW_RE.find(combined)?.groupValues?.get(1)?.toIntOrNull()
    if (genericLow != null && genericLow in 180..719) return genericLow
    if (RES_HD_RE.containsMatchIn(combined)) return 720
    if (RES_SD_RE.containsMatchIn(combined)) return 480
    return null
}

private fun isBelow720pSportsStream(
    stream: ResolvedStream,
    health: com.normandytv.app.data.StreamHealthInfo?,
): Boolean {
    val h = detectSportsHeight(stream, health)
    if (h != null && h < 720) return true
    val combined = listOfNotNull(stream.cleanTitle, stream.rawTitle, stream.subtitle).joinToString(" ")
    if (SLATE_BITRATE_RE.containsMatchIn(combined)) return true
    if (h == null && LOW_BITRATE_RE.containsMatchIn(combined)) return true
    return false
}

private fun sportsProviderReliabilityBonus(stream: ResolvedStream): Int {
    val name = stream.addonName.lowercase()
    return when {
        name.contains("nebula") -> 22
        name.contains("sports streams") || name.contains("highfly") || name.contains("sports.fly") -> 16
        name.contains("nuvio") -> -10
        else -> 4
    }
}

private fun sportsQualityScore(
    stream: ResolvedStream,
    health: com.normandytv.app.data.StreamHealthInfo?,
): Int {
    val h = detectSportsHeight(stream, health)
    var score = when {
        h == null -> 8
        h >= 2160 -> 44
        h >= 1080 -> 40
        h >= 720 -> 22
        else -> -100
    }
    if (score >= 0) {
        score += sportsProviderReliabilityBonus(stream)
    }
    val combined = listOfNotNull(stream.badges.resolution, stream.cleanTitle, stream.rawTitle, stream.subtitle).joinToString(" ")
    if (FPS_HIGH_RE.containsMatchIn(combined)) score += 5
    val latencyMs = health?.latencyMs
    if (latencyMs != null && latencyMs > 4500) score -= 8
    return score
}

@Composable
fun SportsScreen(
    state: AppUiState,
    accentColor: Color,
    gridState: LazyGridState = rememberLazyGridState(),
    restoreFocusKey: String? = null,
    onFocusRestored: () -> Unit = {},
    onSelectSport: (String) -> Unit,
    onRefreshSports: (String) -> Unit = onSelectSport,
    onSelectLeagueFilter: (String) -> Unit,
    onToggleFavoriteSport: (String) -> Unit,
    onOpenMatch: (SportsEvent) -> Unit,
    onPlayAddonItem: (SportsAddonItem) -> Unit,
    onOpenMultiView: () -> Unit = {},
    onToggleMultiViewAddonItem: (SportsAddonItem) -> Unit = {},
) {
    var mode by remember { mutableStateOf("scores") } // scores | channels | replays
    var selectedAddonGroup by remember { mutableStateOf("All") }
    val scoreboardPillFocusRequester = remember { FocusRequester() }
    val restoreCardFocusRequester = remember { FocusRequester() }

    val orderedSports = remember(state.favoriteSports) {
        val favs = state.favoriteSports.toSet()
        SPORTS_CATEGORIES.sortedByDescending { it.first in favs }
    }
    val filteredMatches = remember(state.sportsEvents, state.sportsLeagueFilter) {
        if (state.sportsLeagueFilter == "all") state.sportsEvents
        else state.sportsEvents.filter { it.leagueId == state.sportsLeagueFilter }
    }

    LaunchedEffect(restoreFocusKey, filteredMatches.size) {
        if (restoreFocusKey == null) return@LaunchedEffect
        val exists = mode == "scores" && filteredMatches.any { "${it.leagueId}-${it.id}" == restoreFocusKey }
        repeat(6) {
            withFrameNanos { }
            val target = if (exists) restoreCardFocusRequester else scoreboardPillFocusRequester
            if (runCatching { target.requestFocus() }.isSuccess) {
                onFocusRestored()
                return@LaunchedEffect
            }
        }
        onFocusRestored()
    }

    LaunchedEffect(state.sportsLoading) {
        if (!state.sportsLoading && mode == "scores" && filteredMatches.isEmpty() && restoreFocusKey == null) {
            withFrameNanos { }
            runCatching { scoreboardPillFocusRequester.requestFocus() }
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
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                TvPillButton(
                    "Scoreboard",
                    accentColor,
                    selected = mode == "scores",
                    modifier = Modifier.focusRequester(scoreboardPillFocusRequester),
                    onClick = { mode = "scores" },
                )
                TvPillButton("Live Channels", accentColor, selected = mode == "channels", onClick = { mode = "channels"; selectedAddonGroup = "All" })
                TvPillButton("Replays", accentColor, selected = mode == "replays", onClick = { mode = "replays"; selectedAddonGroup = "All" })
            }
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                val mvCount = state.multiViewSlots.size
                TvPillButton(
                    label = if (mvCount > 0) "Multi-View ($mvCount/4)" else "Multi-View",
                    accentColor = if (mvCount > 0) CitadelColors.Emerald else accentColor,
                    selected = mvCount > 0,
                    icon = Icons.Rounded.GridView,
                    onClick = onOpenMultiView,
                )
                if (mode == "scores") {
                    val isFav = state.sportsSport in state.favoriteSports
                    TvPillButton(
                        label = if (isFav) "★ Favorited" else "☆ Favorite",
                        accentColor = Color(0xFFFBBF24),
                        selected = isFav,
                        icon = Icons.Rounded.Star,
                        onClick = { onToggleFavoriteSport(state.sportsSport) },
                    )
                }
                TvPillButton("Refresh", accentColor, icon = Icons.Rounded.Refresh, onClick = { onRefreshSports(state.sportsSport) })
            }
        }

        Spacer(Modifier.height(12.dp))
        if (mode == "scores") {
            // Sport categories row
            LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                items(orderedSports, key = { it.first }) { (id, label) ->
                    val star = if (id in state.favoriteSports) "★ " else ""
                    TvPillButton(
                        label = "$star$label",
                        accentColor = accentColor,
                        selected = state.sportsSport == id,
                        onClick = { onSelectSport(id) },
                    )
                }
            }

            // League filter pills row
            if (state.sportsLeagues.size > 1) {
                Spacer(Modifier.height(8.dp))
                LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    item {
                        TvPillButton(
                            label = "All Leagues (${state.sportsEvents.size})",
                            accentColor = accentColor,
                            selected = state.sportsLeagueFilter == "all",
                            onClick = { onSelectLeagueFilter("all") },
                        )
                    }
                    items(state.sportsLeagues, key = { it.slug }) { lg ->
                        val suffix = if (lg.liveCount > 0) " (${lg.liveCount} live)" else " (${lg.totalCount})"
                        TvPillButton(
                            label = "${lg.name}$suffix",
                            accentColor = if (lg.liveCount > 0) CitadelColors.Emerald else accentColor,
                            selected = state.sportsLeagueFilter == lg.slug,
                            onClick = { onSelectLeagueFilter(lg.slug) },
                        )
                    }
                }
            }

            Spacer(Modifier.height(14.dp))
            if (state.sportsLoading) {
                Box(Modifier.fillMaxWidth().padding(48.dp), contentAlignment = Alignment.Center) {
                    CircularProgressIndicator(color = accentColor)
                }
            } else if (filteredMatches.isEmpty()) {
                val sportLabel = SPORTS_CATEGORIES.firstOrNull { it.first == state.sportsSport }?.second ?: state.sportsSport.uppercase()
                Column(verticalArrangement = Arrangement.spacedBy(10.dp), modifier = Modifier.padding(top = 20.dp)) {
                    Text("No scheduled games found for $sportLabel.", color = CitadelColors.TextSecondary, fontSize = 14.sp)
                    Text("Try another sport category or check Live Channels & Replays above.", color = CitadelColors.TextMuted, fontSize = 12.sp)
                }
            } else {
                LazyVerticalGrid(
                    state = gridState,
                    columns = GridCells.Adaptive(265.dp),
                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                    verticalArrangement = Arrangement.spacedBy(12.dp),
                    contentPadding = PaddingValues(top = 4.dp, bottom = 28.dp),
                ) {
                    items(filteredMatches, key = { "${it.leagueId}-${it.id}" }) { ev ->
                        val isLive = ev.isLive
                        val cardKey = "${ev.leagueId}-${ev.id}"
                        TvFocusableCard(
                            accentColor = accentColor,
                            modifier = if (cardKey == restoreFocusKey) Modifier.focusRequester(restoreCardFocusRequester) else Modifier,
                            onClick = { onOpenMatch(ev) },
                        ) {
                            Column(Modifier.padding(14.dp)) {
                                Row(horizontalArrangement = Arrangement.SpaceBetween, modifier = Modifier.fillMaxWidth()) {
                                    Text(ev.leagueLabel, color = CitadelColors.TextSecondary, fontSize = 10.sp, fontWeight = FontWeight.Bold, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                    Text(
                                        if (isLive) "● LIVE ${ev.minute.orEmpty()}".trim() else ev.statusText,
                                        color = if (isLive) CitadelColors.Emerald else CitadelColors.TextSecondary,
                                        fontSize = 10.sp,
                                        fontWeight = FontWeight.Bold,
                                    )
                                }
                                Spacer(Modifier.height(10.dp))
                                TeamScoreRow(ev.away.shortName.ifBlank { ev.away.name }, ev.away.logo, ev.away.score)
                                Spacer(Modifier.height(6.dp))
                                TeamScoreRow(ev.home.shortName.ifBlank { ev.home.name }, ev.home.logo, ev.home.score)
                                ev.venue?.takeIf { it.isNotBlank() }?.let { venue ->
                                    Spacer(Modifier.height(8.dp))
                                    Text(venue, color = CitadelColors.TextMuted, fontSize = 9.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                }
                            }
                        }
                    }
                }
            }
        } else {
            val isReplayMode = mode == "replays"
            val baseList = remember(state.sportsAddonItems, isReplayMode) {
                state.sportsAddonItems.filter { it.isReplay == isReplayMode }
            }
            val groupNames = remember(baseList) {
                listOf("All") + baseList.mapNotNull { it.groupTitle?.takeIf { g -> g.isNotBlank() } ?: it.addonName.takeIf { a -> a.isNotBlank() } }.distinct().sorted()
            }
            val list = remember(baseList, selectedAddonGroup) {
                if (selectedAddonGroup == "All") baseList
                else baseList.filter { it.groupTitle == selectedAddonGroup || it.addonName == selectedAddonGroup }
            }

            if (groupNames.size > 1) {
                LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    items(groupNames, key = { it }) { g ->
                        TvPillButton(g, accentColor, selected = selectedAddonGroup == g, onClick = { selectedAddonGroup = g })
                    }
                }
                Spacer(Modifier.height(12.dp))
            }

            if (state.sportsAddonsLoading && baseList.isEmpty()) {
                Box(Modifier.fillMaxWidth().padding(48.dp), contentAlignment = Alignment.Center) {
                    CircularProgressIndicator(color = accentColor)
                }
            } else if (list.isEmpty()) {
                Text(
                    if (isReplayMode) "No sports replays loaded from your enabled sports add-ons."
                    else "No sports add-on channels loaded yet. Sync your sports add-ons in Profiles.",
                    color = CitadelColors.TextSecondary,
                    fontSize = 13.sp,
                )
            } else {
                LazyVerticalGrid(
                    columns = GridCells.Adaptive(220.dp),
                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                    verticalArrangement = Arrangement.spacedBy(12.dp),
                    contentPadding = PaddingValues(top = 4.dp, bottom = 28.dp),
                ) {
                    items(list, key = { "${it.addonId}-${it.catalogId}-${it.id}-${it.title}" }) { item ->
                        val inMulti = !isReplayMode && state.multiViewSlots.any { it.id == "addon:${item.id}" }
                        TvFocusableCard(
                            accentColor = if (inMulti) CitadelColors.Emerald else accentColor,
                            onClick = { onPlayAddonItem(item) },
                            onLongClick = if (!isReplayMode) { { onToggleMultiViewAddonItem(item) } } else null,
                        ) {
                            Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                                val img = item.poster ?: item.logo
                                if (!img.isNullOrBlank()) {
                                    AsyncImage(
                                        model = img,
                                        contentDescription = item.title,
                                        contentScale = ContentScale.Crop,
                                        modifier = Modifier
                                            .fillMaxWidth()
                                            .height(100.dp)
                                            .clip(RoundedCornerShape(8.dp))
                                            .background(Color(0xFF09090B)),
                                    )
                                }
                                Text(item.title, color = Color.White, fontSize = 13.sp, fontWeight = FontWeight.Bold, maxLines = 2, overflow = TextOverflow.Ellipsis)
                                Text(item.addonName.ifBlank { item.groupTitle.orEmpty() }, color = CitadelColors.TextSecondary, fontSize = 10.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
fun SportsMatchHubOverlay(
    match: SportsEvent,
    state: AppUiState,
    accentColor: Color,
    onBack: () -> Unit,
    onPlayStream: (ResolvedStream, List<ResolvedStream>) -> Unit,
    onToggleMultiView: (ResolvedStream) -> Unit = {},
    onOpenMultiView: () -> Unit = {},
) {
    var hubTab by remember { mutableStateOf("streams") } // streams | stats | boxscore | plays
    var showInvalid by remember(state.appearance.autoHideInvalidSportsLinks) {
        mutableStateOf(!state.appearance.autoHideInvalidSportsLinks)
    }
    var boxTeamIdx by remember { mutableIntStateOf(0) }
    val watchLiveFocusRequester = remember { FocusRequester() }
    val firstStreamFocusRequester = remember { FocusRequester() }
    var autoFocusedFirstStream by remember(match.id) { mutableStateOf(false) }

    val summary = state.selectedMatchSummary
    val healthMap = state.selectedMatchHealth

    val (workingStreams, invalidStreams, totalApprovedCount) = remember(state.selectedMatchStreams, healthMap) {
        val good = mutableListOf<ResolvedStream>()
        val bad = mutableListOf<ResolvedStream>()
        state.selectedMatchStreams.forEach { s ->
            val h = s.url?.let { healthMap[it] }
            val st = h?.status
            if (st == "dead" || st == "blocked" || st == "timeout" || isBelow720pSportsStream(s, h)) {
                bad.add(s)
            } else {
                good.add(s)
            }
        }
        val confirmedHd = good.filter { s ->
            val h = detectSportsHeight(s, s.url?.let { healthMap[it] })
            h != null && h >= 720
        }
        val pool = if (confirmedHd.size >= 10) confirmedHd else good
        val sortedGood = pool.sortedWith(
            compareBy<ResolvedStream> { s -> if (s.url?.let { healthMap[it]?.status } == "ok") 0 else 1 }
                .thenByDescending { s -> sportsQualityScore(s, s.url?.let { healthMap[it] }) }
                .thenBy { s -> s.url?.let { healthMap[it]?.latencyMs } ?: 9999 },
        )
        val invalidOrder = mapOf("blocked" to 0, "timeout" to 1, "dead" to 2)
        val sortedBad = bad.sortedBy { s -> invalidOrder[s.url?.let { healthMap[it]?.status }] ?: 3 }
        Triple(sortedGood.take(MAX_APPROVED_SPORTS_STREAMS), sortedBad, sortedGood.size)
    }

    LaunchedEffect(match.id) {
        repeat(6) {
            withFrameNanos { }
            if (runCatching { watchLiveFocusRequester.requestFocus() }.isSuccess) return@LaunchedEffect
        }
    }

    LaunchedEffect(state.selectedMatchLoading, workingStreams.size, hubTab) {
        if (!state.selectedMatchLoading && hubTab == "streams" && workingStreams.isNotEmpty() && !autoFocusedFirstStream) {
            repeat(6) {
                withFrameNanos { }
                if (runCatching { firstStreamFocusRequester.requestFocus() }.isSuccess) {
                    autoFocusedFirstStream = true
                    return@LaunchedEffect
                }
            }
        }
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(CitadelColors.Background)
            .padding(start = 24.dp, end = 24.dp, top = 20.dp),
    ) {
        // Match Header
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(12.dp),
            modifier = Modifier.fillMaxWidth(),
        ) {
            TvPillButton("Back", accentColor, icon = Icons.AutoMirrored.Rounded.ArrowBack, onClick = onBack)
            Text(match.leagueLabel, color = CitadelColors.TextSecondary, fontSize = 11.sp, fontWeight = FontWeight.Bold)
            Text(
                if (match.isLive) "● LIVE ${match.minute.orEmpty()}".trim() else match.statusText,
                color = if (match.isLive) CitadelColors.Emerald else CitadelColors.TextSecondary,
                fontSize = 11.sp,
                fontWeight = FontWeight.Bold,
            )
            match.venue?.takeIf { it.isNotBlank() }?.let {
                Text("· $it", color = CitadelColors.TextMuted, fontSize = 11.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            Spacer(Modifier.weight(1f))
            if (state.multiViewSlots.isNotEmpty()) {
                TvPillButton(
                    label = "Open Multi-View (${state.multiViewSlots.size}/4)",
                    icon = Icons.Rounded.GridView,
                    accentColor = CitadelColors.Emerald,
                    selected = true,
                    compact = true,
                    onClick = onOpenMultiView,
                )
            }
        }

        Spacer(Modifier.height(12.dp))
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween,
            modifier = Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(16.dp))
                .background(CitadelColors.Surface)
                .border(1.dp, CitadelColors.Border, RoundedCornerShape(16.dp))
                .padding(horizontal = 24.dp, vertical = 14.dp),
        ) {
            MatchHeaderTeam(match.away.name, match.away.logo, match.away.score, alignEnd = false, modifier = Modifier.weight(1f))
            Text("VS", color = CitadelColors.TextMuted, fontSize = 12.sp, fontWeight = FontWeight.Black, modifier = Modifier.padding(horizontal = 16.dp))
            MatchHeaderTeam(match.home.name, match.home.logo, match.home.score, alignEnd = true, modifier = Modifier.weight(1f))
        }

        Spacer(Modifier.height(12.dp))
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            TvPillButton(
                "Watch Live (${workingStreams.size})",
                accentColor,
                selected = hubTab == "streams",
                modifier = Modifier.focusRequester(watchLiveFocusRequester),
                onClick = { hubTab = "streams" },
            )
            TvPillButton("Stats & Leaders", accentColor, selected = hubTab == "stats", onClick = { hubTab = "stats" })
            TvPillButton("Box Score", accentColor, selected = hubTab == "boxscore", onClick = { hubTab = "boxscore" })
            TvPillButton("Key Plays", accentColor, selected = hubTab == "plays", onClick = { hubTab = "plays" })
        }

        Spacer(Modifier.height(14.dp))
        if (state.selectedMatchLoading) {
            Box(Modifier.fillMaxWidth().padding(48.dp), contentAlignment = Alignment.Center) {
                CircularProgressIndicator(color = accentColor)
            }
        } else {
            LazyColumn(
                verticalArrangement = Arrangement.spacedBy(10.dp),
                contentPadding = PaddingValues(bottom = 32.dp),
                modifier = Modifier.fillMaxSize(),
            ) {
                when (hubTab) {
                    "streams" -> {
                        item {
                            Row(
                                horizontalArrangement = Arrangement.spacedBy(8.dp),
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                if (workingStreams.isNotEmpty()) {
                                    Text(
                                        if (totalApprovedCount > workingStreams.size) {
                                            "Top ${workingStreams.size} of $totalApprovedCount · Sorted by Reliability, Quality & Latency"
                                        } else {
                                            "Sorted by Reliability, Quality & Latency"
                                        },
                                        color = CitadelColors.TextSecondary,
                                        fontSize = 11.sp,
                                        fontWeight = FontWeight.SemiBold,
                                        modifier = Modifier.weight(1f),
                                    )
                                }
                                if (invalidStreams.isNotEmpty()) {
                                    TvPillButton(
                                        label = if (showInvalid) "Hide Invalid Links (${invalidStreams.size})" else "Show Invalid Links (${invalidStreams.size})",
                                        icon = if (showInvalid) Icons.Rounded.VisibilityOff else Icons.Rounded.Visibility,
                                        accentColor = CitadelColors.Rose,
                                        selected = showInvalid,
                                        onClick = { showInvalid = !showInvalid },
                                    )
                                }
                            }
                        }
                        if (workingStreams.isEmpty() && !showInvalid) {
                            item {
                                Text(
                                    "No working live streams matched for this game. Try Live Channels tab for 24/7 sports networks.",
                                    color = CitadelColors.TextSecondary,
                                    fontSize = 13.sp,
                                )
                            }
                        }
                        val shown = if (showInvalid) workingStreams + invalidStreams else workingStreams
                        itemsIndexed(shown, key = { idx, it -> "$idx-${it.id}-${it.url.orEmpty()}" }) { idx, s ->
                            val health = s.url?.let { healthMap[it] }
                            val isLowQ = isBelow720pSportsStream(s, health)
                            val isBad = health?.status == "dead" || health?.status == "blocked" || health?.status == "timeout" || isLowQ
                            val resLabel = health?.detectedResolution ?: s.badges.resolution
                            val slotId = "${match.id}:${s.url.orEmpty()}"
                            val inMulti = !s.url.isNullOrBlank() && state.multiViewSlots.any { it.id == slotId }
                            Row(
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(8.dp),
                                modifier = Modifier.fillMaxWidth(),
                            ) {
                                TvFocusableCard(
                                    accentColor = if (isBad) CitadelColors.Rose else accentColor,
                                    modifier = Modifier
                                        .weight(1f)
                                        .then(if (idx == 0) Modifier.focusRequester(firstStreamFocusRequester) else Modifier),
                                    onClick = { onPlayStream(s, workingStreams) },
                                ) {
                                    Row(
                                        verticalAlignment = Alignment.CenterVertically,
                                        horizontalArrangement = Arrangement.SpaceBetween,
                                        modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 12.dp),
                                    ) {
                                        Column(Modifier.weight(1f)) {
                                            Text(s.cleanTitle.ifBlank { s.rawTitle }, color = Color.White, fontSize = 13.sp, fontWeight = FontWeight.Bold, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                            val meta = listOfNotNull(
                                                s.addonName.takeIf { it.isNotBlank() },
                                                resLabel,
                                                s.subtitle?.takeIf { it.isNotBlank() },
                                            ).joinToString(" · ")
                                            if (meta.isNotBlank()) {
                                                Text(meta, color = CitadelColors.TextSecondary, fontSize = 10.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                            }
                                        }
                                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                            if (!resLabel.isNullOrBlank()) {
                                                Box(
                                                    modifier = Modifier
                                                        .clip(RoundedCornerShape(6.dp))
                                                        .background(Color(0x26FFFFFF))
                                                        .padding(horizontal = 7.dp, vertical = 3.dp),
                                                ) {
                                                    Text(resLabel, color = Color.White, fontSize = 9.5.sp, fontWeight = FontWeight.Bold)
                                                }
                                            }
                                            when {
                                                isLowQ -> Text("Below 720p", color = CitadelColors.Rose, fontSize = 10.sp, fontWeight = FontWeight.Bold)
                                                health?.status == "ok" -> Text(
                                                    if (health.latencyMs != null) "● ${health.latencyMs}ms" else "● LIVE",
                                                    color = CitadelColors.Emerald,
                                                    fontSize = 10.sp,
                                                    fontWeight = FontWeight.Bold,
                                                )
                                                health?.status == "dead" || health?.status == "blocked" || health?.status == "timeout" -> Text(
                                                    health.reason ?: "Invalid",
                                                    color = CitadelColors.Rose,
                                                    fontSize = 10.sp,
                                                    fontWeight = FontWeight.Bold,
                                                )
                                            }
                                            Row(
                                                verticalAlignment = Alignment.CenterVertically,
                                                horizontalArrangement = Arrangement.spacedBy(4.dp),
                                                modifier = Modifier
                                                    .clip(RoundedCornerShape(50))
                                                    .background(if (isBad) Color(0x33F43F5E) else accentColor)
                                                    .padding(horizontal = 12.dp, vertical = 6.dp),
                                            ) {
                                                Icon(
                                                    Icons.Rounded.PlayArrow,
                                                    contentDescription = null,
                                                    tint = if (isBad) Color.White else Color.Black,
                                                    modifier = Modifier.size(14.dp),
                                                )
                                                Text(
                                                    "Play",
                                                    color = if (isBad) Color.White else Color.Black,
                                                    fontSize = 11.sp,
                                                    fontWeight = FontWeight.Bold,
                                                )
                                            }
                                        }
                                    }
                                }
                                if (!s.url.isNullOrBlank()) {
                                    TvPillButton(
                                        label = if (inMulti) "In Multi ✓" else "+ Multi",
                                        icon = Icons.Rounded.GridView,
                                        accentColor = if (inMulti) CitadelColors.Emerald else accentColor,
                                        selected = inMulti,
                                        compact = true,
                                        onClick = { onToggleMultiView(s) },
                                    )
                                }
                            }
                        }
                    }

                    "stats" -> {
                        if (summary == null || (summary.periodScores.isEmpty() && summary.teamStats.isEmpty() && summary.leaders.isEmpty())) {
                            item {
                                Text("Detailed stats are not available for this matchup yet.", color = CitadelColors.TextSecondary, fontSize = 13.sp)
                            }
                        } else {
                            if (summary.periodScores.isNotEmpty()) {
                                item {
                                    TvSectionHeader("Line Score")
                                    Column(
                                        modifier = Modifier
                                            .fillMaxWidth()
                                            .clip(RoundedCornerShape(14.dp))
                                            .background(CitadelColors.Surface)
                                            .padding(14.dp),
                                        verticalArrangement = Arrangement.spacedBy(6.dp),
                                    ) {
                                        Row(Modifier.fillMaxWidth()) {
                                            Text("TEAM", color = CitadelColors.TextMuted, fontSize = 10.sp, fontWeight = FontWeight.Bold, modifier = Modifier.width(120.dp))
                                            summary.periodScores.forEach { p ->
                                                Text(p.label, color = CitadelColors.TextMuted, fontSize = 10.sp, fontWeight = FontWeight.Bold, textAlign = TextAlign.Center, modifier = Modifier.weight(1f))
                                            }
                                        }
                                        Row(Modifier.fillMaxWidth()) {
                                            Text(match.away.abbreviation.ifBlank { match.away.shortName }, color = Color.White, fontSize = 12.sp, fontWeight = FontWeight.Bold, modifier = Modifier.width(120.dp))
                                            summary.periodScores.forEach { p ->
                                                Text(p.away, color = Color.White, fontSize = 12.sp, textAlign = TextAlign.Center, modifier = Modifier.weight(1f))
                                            }
                                        }
                                        Row(Modifier.fillMaxWidth()) {
                                            Text(match.home.abbreviation.ifBlank { match.home.shortName }, color = Color.White, fontSize = 12.sp, fontWeight = FontWeight.Bold, modifier = Modifier.width(120.dp))
                                            summary.periodScores.forEach { p ->
                                                Text(p.home, color = Color.White, fontSize = 12.sp, textAlign = TextAlign.Center, modifier = Modifier.weight(1f))
                                            }
                                        }
                                    }
                                }
                            }
                            if (summary.teamStats.isNotEmpty()) {
                                item { TvSectionHeader("Team Stats") }
                                items(summary.teamStats, key = { it.label }) { stat ->
                                    val aNum = stat.awayNum ?: 0.0
                                    val hNum = stat.homeNum ?: 0.0
                                    val total = (aNum + hNum).coerceAtLeast(1.0)
                                    val awayFrac = if (aNum + hNum > 0) (aNum / total).toFloat().coerceIn(0.05f, 0.95f) else 0.5f
                                    Column(
                                        modifier = Modifier
                                            .fillMaxWidth()
                                            .clip(RoundedCornerShape(12.dp))
                                            .background(CitadelColors.Surface)
                                            .padding(horizontal = 16.dp, vertical = 10.dp),
                                    ) {
                                        Row(horizontalArrangement = Arrangement.SpaceBetween, modifier = Modifier.fillMaxWidth()) {
                                            Text(stat.awayValue, color = Color.White, fontSize = 12.sp, fontWeight = FontWeight.Bold)
                                            Text(stat.label, color = CitadelColors.TextSecondary, fontSize = 11.sp)
                                            Text(stat.homeValue, color = Color.White, fontSize = 12.sp, fontWeight = FontWeight.Bold)
                                        }
                                        Spacer(Modifier.height(6.dp))
                                        Row(Modifier.fillMaxWidth().height(5.dp).clip(RoundedCornerShape(50)).background(Color(0xFF27272A))) {
                                            Box(Modifier.weight(awayFrac).fillMaxHeight().background(CitadelColors.Sky))
                                            Box(Modifier.weight(1f - awayFrac).fillMaxHeight().background(accentColor))
                                        }
                                    }
                                }
                            }
                            if (summary.leaders.isNotEmpty()) {
                                item { TvSectionHeader("Top Performers") }
                                items(summary.leaders.take(12)) { l ->
                                    Row(
                                        horizontalArrangement = Arrangement.SpaceBetween,
                                        modifier = Modifier
                                            .fillMaxWidth()
                                            .clip(RoundedCornerShape(10.dp))
                                            .background(CitadelColors.Surface)
                                            .padding(horizontal = 14.dp, vertical = 9.dp),
                                    ) {
                                        Text("${l.category} (${l.teamSide.uppercase()})", color = CitadelColors.TextSecondary, fontSize = 11.sp)
                                        Text("${l.playerName} · ${l.displayValue}", color = Color.White, fontSize = 12.sp, fontWeight = FontWeight.Bold)
                                    }
                                }
                            }
                        }
                    }

                    "boxscore" -> {
                        val boxes = summary?.boxScore.orEmpty()
                        if (boxes.isEmpty()) {
                            item {
                                Text("Box score is not available for this matchup yet.", color = CitadelColors.TextSecondary, fontSize = 13.sp)
                            }
                        } else {
                            item {
                                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                    boxes.forEachIndexed { idx, tb ->
                                        TvPillButton(tb.teamName, accentColor, selected = boxTeamIdx == idx, onClick = { boxTeamIdx = idx })
                                    }
                                }
                            }
                            val activeTeam = boxes.getOrNull(boxTeamIdx) ?: boxes.first()
                            activeTeam.categories.forEach { cat ->
                                item(key = "bs-hdr-${cat.label}") {
                                    TvSectionHeader(cat.label)
                                }
                                item(key = "bs-cols-${cat.label}") {
                                    Row(Modifier.fillMaxWidth().padding(horizontal = 12.dp)) {
                                        Text("PLAYER", color = CitadelColors.TextMuted, fontSize = 10.sp, fontWeight = FontWeight.Bold, modifier = Modifier.width(170.dp))
                                        cat.columns.take(6).forEach { col ->
                                            Text(col, color = CitadelColors.TextMuted, fontSize = 10.sp, fontWeight = FontWeight.Bold, textAlign = TextAlign.Center, modifier = Modifier.weight(1f))
                                        }
                                    }
                                }
                                items(cat.players.take(15)) { p ->
                                    Row(
                                        verticalAlignment = Alignment.CenterVertically,
                                        modifier = Modifier
                                            .fillMaxWidth()
                                            .clip(RoundedCornerShape(8.dp))
                                            .background(CitadelColors.Surface)
                                            .padding(horizontal = 12.dp, vertical = 7.dp),
                                    ) {
                                        Text(
                                            if (!p.position.isNullOrBlank()) "${p.name} (${p.position})" else p.name,
                                            color = Color.White,
                                            fontSize = 11.sp,
                                            maxLines = 1,
                                            overflow = TextOverflow.Ellipsis,
                                            modifier = Modifier.width(170.dp),
                                        )
                                        p.stats.take(6).forEach { st ->
                                            Text(st, color = CitadelColors.TextSecondary, fontSize = 11.sp, textAlign = TextAlign.Center, modifier = Modifier.weight(1f))
                                        }
                                    }
                                }
                            }
                        }
                    }

                    "plays" -> {
                        val plays = summary?.plays.orEmpty()
                        if (plays.isEmpty()) {
                            item {
                                Text("Play-by-play commentary is not available yet.", color = CitadelColors.TextSecondary, fontSize = 13.sp)
                            }
                        } else {
                            items(plays.take(60), key = { it.id }) { play ->
                                Row(
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .clip(RoundedCornerShape(10.dp))
                                        .background(if (play.scoringPlay) Color(0xFF0E291F) else CitadelColors.Surface)
                                        .border(
                                            1.dp,
                                            if (play.scoringPlay) Color(0x5534D399) else Color.Transparent,
                                            RoundedCornerShape(10.dp),
                                        )
                                        .padding(horizontal = 14.dp, vertical = 10.dp),
                                ) {
                                    val stamp = listOfNotNull(play.period, play.clock).joinToString(" ")
                                    if (stamp.isNotBlank()) {
                                        Text(
                                            stamp,
                                            color = if (play.scoringPlay) CitadelColors.Emerald else CitadelColors.TextMuted,
                                            fontSize = 10.sp,
                                            fontWeight = FontWeight.Bold,
                                            modifier = Modifier.width(64.dp),
                                        )
                                    }
                                    Text(play.text, color = Color.White, fontSize = 12.sp, modifier = Modifier.weight(1f))
                                    if (!play.awayScore.isNullOrBlank() && !play.homeScore.isNullOrBlank()) {
                                        Text(
                                            "${play.awayScore}-${play.homeScore}",
                                            color = if (play.scoringPlay) CitadelColors.Emerald else CitadelColors.TextSecondary,
                                            fontSize = 11.sp,
                                            fontWeight = FontWeight.Bold,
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

@Composable
private fun MatchHeaderTeam(
    name: String,
    logo: String?,
    score: String?,
    alignEnd: Boolean,
    modifier: Modifier = Modifier,
) {
    Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = if (alignEnd) Arrangement.End else Arrangement.Start,
        modifier = modifier,
    ) {
        if (alignEnd) {
            Text(score ?: "—", color = Color.White, fontSize = 26.sp, fontWeight = FontWeight.Black)
            Spacer(Modifier.width(12.dp))
            Text(name, color = Color.White, fontSize = 15.sp, fontWeight = FontWeight.Bold, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Spacer(Modifier.width(10.dp))
        }
        if (!logo.isNullOrBlank()) {
            AsyncImage(model = logo, contentDescription = name, contentScale = ContentScale.Fit, modifier = Modifier.size(36.dp))
        } else {
            Box(Modifier.size(36.dp).clip(RoundedCornerShape(8.dp)).background(Color(0xFF27272A)))
        }
        if (!alignEnd) {
            Spacer(Modifier.width(10.dp))
            Text(name, color = Color.White, fontSize = 15.sp, fontWeight = FontWeight.Bold, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Spacer(Modifier.width(12.dp))
            Text(score ?: "—", color = Color.White, fontSize = 26.sp, fontWeight = FontWeight.Black)
        }
    }
}

@Composable
private fun TeamScoreRow(name: String, logo: String?, score: String?) {
    Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.fillMaxWidth()) {
        if (!logo.isNullOrBlank()) {
            AsyncImage(
                model = logo,
                contentDescription = name,
                contentScale = ContentScale.Fit,
                modifier = Modifier.size(22.dp).clip(RoundedCornerShape(4.dp)),
            )
        } else {
            Box(Modifier.size(22.dp).clip(RoundedCornerShape(4.dp)).background(Color(0xFF27272A)))
        }
        Spacer(Modifier.size(8.dp))
        Text(name, color = Color.White, fontSize = 13.sp, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
        Text(score ?: "—", color = Color.White, fontSize = 15.sp, fontWeight = FontWeight.Black)
    }
}
