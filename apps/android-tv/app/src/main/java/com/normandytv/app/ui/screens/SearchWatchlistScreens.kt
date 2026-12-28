package com.normandytv.app.ui.screens

import androidx.compose.foundation.Canvas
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
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.ArrowBack
import androidx.compose.material.icons.rounded.Person
import androidx.compose.material.icons.rounded.Search
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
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
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil.compose.AsyncImage
import com.normandytv.app.data.MediaItem
import com.normandytv.app.data.PopularityPoint
import com.normandytv.app.ui.AppUiState
import com.normandytv.app.ui.theme.CitadelColors
import com.normandytv.app.ui.theme.TvFocusableCard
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
    var filter by remember { mutableStateOf("all") }
    val movies = remember(state.searchResults) { state.searchResults.filter { !it.isSeries } }
    val series = remember(state.searchResults) { state.searchResults.filter { it.isSeries } }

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
        if (state.searchResults.isNotEmpty() && !state.searchLoading) {
            Spacer(Modifier.height(12.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.focusGroup()) {
                TvPillButton("All (${state.searchResults.size})", accentColor, selected = filter == "all") { filter = "all" }
                TvPillButton("Movies (${movies.size})", accentColor, selected = filter == "movie") { filter = "movie" }
                TvPillButton("TV Series (${series.size})", accentColor, selected = filter == "series") { filter = "series" }
            }
        }
        Spacer(Modifier.height(16.dp))
        when {
            state.searchLoading -> Box(Modifier.fillMaxWidth().padding(40.dp), contentAlignment = Alignment.Center) {
                CircularProgressIndicator(color = accentColor)
            }
            state.searchResults.isEmpty() -> Text(
                if (state.searchQuery.length < 2) "Type at least 2 characters to search." else "No titles matched \"${state.searchQuery}\".",
                color = CitadelColors.TextSecondary,
                fontSize = 13.sp,
            )
            filter == "all" -> LazyColumn(
                verticalArrangement = Arrangement.spacedBy(20.dp),
                contentPadding = PaddingValues(top = 6.dp, bottom = 32.dp),
            ) {
                if (movies.isNotEmpty()) {
                    item(key = "search-movies") {
                        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                            TvSectionHeader("Movies", badge = "${movies.size}")
                            LazyRow(
                                horizontalArrangement = Arrangement.spacedBy(12.dp),
                                contentPadding = PaddingValues(end = 24.dp, top = 4.dp, bottom = 4.dp),
                            ) {
                                items(movies, key = { "m-${it.id}" }) { item ->
                                    TvPosterCard(item, 142.dp, accentColor) { onOpenDetail(item) }
                                }
                            }
                        }
                    }
                }
                if (series.isNotEmpty()) {
                    item(key = "search-series") {
                        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                            TvSectionHeader("TV Series", badge = "${series.size}")
                            LazyRow(
                                horizontalArrangement = Arrangement.spacedBy(12.dp),
                                contentPadding = PaddingValues(end = 24.dp, top = 4.dp, bottom = 4.dp),
                            ) {
                                items(series, key = { "s-${it.id}" }) { item ->
                                    TvPosterCard(item, 142.dp, accentColor) { onOpenDetail(item) }
                                }
                            }
                        }
                    }
                }
            }
            else -> {
                val filtered = if (filter == "movie") movies else series
                if (filtered.isEmpty()) {
                    Text(
                        if (filter == "movie") "No movies matched \"${state.searchQuery}\"." else "No TV series matched \"${state.searchQuery}\".",
                        color = CitadelColors.TextSecondary,
                        fontSize = 13.sp,
                    )
                } else {
                    LazyVerticalGrid(
                        columns = GridCells.Adaptive(142.dp),
                        horizontalArrangement = Arrangement.spacedBy(12.dp),
                        verticalArrangement = Arrangement.spacedBy(14.dp),
                        contentPadding = PaddingValues(top = 6.dp, bottom = 32.dp),
                    ) {
                        items(filtered, key = { it.id }) { item ->
                            TvPosterCard(item, 142.dp, accentColor) { onOpenDetail(item) }
                        }
                    }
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
    onChangeCardScale: (String) -> Unit = {},
) {
    var filter by remember { mutableStateOf("all") }
    val movies = remember(state.watchlist) { state.watchlist.filter { !it.isSeries } }
    val series = remember(state.watchlist) { state.watchlist.filter { it.isSeries } }
    val filtered = remember(state.watchlist, movies, series, filter) {
        when (filter) {
            "movie" -> movies
            "series" -> series
            else -> state.watchlist
        }
    }
    val normalizedScale = remember(state.appearance.cardScale) {
        when (state.appearance.cardScale.trim().lowercase()) {
            "xs" -> "xs"
            "sm", "s" -> "sm"
            "lg", "l" -> "lg"
            "xl" -> "xl"
            else -> "md"
        }
    }
    val gridColumns = remember(normalizedScale) {
        when (normalizedScale) {
            "xs" -> 8
            "sm" -> 6
            "lg" -> 4
            "xl" -> 3
            else -> 5
        }
    }
    val horizontalSpacing = remember(normalizedScale) {
        when (normalizedScale) {
            "xs" -> 10.dp
            "sm", "md" -> 12.dp
            "lg" -> 14.dp
            else -> 16.dp
        }
    }
    val verticalSpacing = remember(normalizedScale) {
        when (normalizedScale) {
            "xs" -> 10.dp
            "sm" -> 12.dp
            "md" -> 14.dp
            "lg" -> 16.dp
            else -> 18.dp
        }
    }
    val scaleOptions = remember {
        listOf("xs" to "XS", "sm" to "S", "md" to "M", "lg" to "L", "xl" to "XL")
    }
    val badgeText = if (filter == "all") {
        "${state.watchlist.size} saved"
    } else {
        "${filtered.size} of ${state.watchlist.size} saved"
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .padding(start = 24.dp, end = 28.dp, top = 24.dp),
    ) {
        TvSectionHeader("Watchlist", badge = badgeText)
        Spacer(Modifier.height(10.dp))
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween,
            modifier = Modifier
                .fillMaxWidth()
                .focusGroup(),
        ) {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                TvPillButton("All (${state.watchlist.size})", accentColor, selected = filter == "all", compact = true) { filter = "all" }
                TvPillButton("Movies (${movies.size})", accentColor, selected = filter == "movie", compact = true) { filter = "movie" }
                TvPillButton("TV Series (${series.size})", accentColor, selected = filter == "series", compact = true) { filter = "series" }
            }
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                Text("Size", color = CitadelColors.TextMuted, fontSize = 11.sp, fontWeight = FontWeight.SemiBold)
                scaleOptions.forEach { (key, label) ->
                    TvPillButton(label, accentColor, selected = normalizedScale == key, compact = true) {
                        onChangeCardScale(key)
                    }
                }
            }
        }
        Spacer(Modifier.height(12.dp))
        when {
            state.watchlist.isEmpty() -> Text(
                "Your watchlist is empty. Open any movie or series and tap Watchlist.",
                color = CitadelColors.TextSecondary,
                fontSize = 13.sp,
            )
            filtered.isEmpty() -> Text(
                if (filter == "movie") "No movies in your watchlist yet." else "No TV series in your watchlist yet.",
                color = CitadelColors.TextSecondary,
                fontSize = 13.sp,
            )
            else -> LazyVerticalGrid(
                columns = GridCells.Fixed(gridColumns),
                horizontalArrangement = Arrangement.spacedBy(horizontalSpacing),
                verticalArrangement = Arrangement.spacedBy(verticalSpacing),
                contentPadding = PaddingValues(start = 4.dp, end = 4.dp, top = 6.dp, bottom = 32.dp),
            ) {
                items(filtered, key = { "${it.type}:${it.id}" }) { item ->
                    TvPosterCard(
                        item = item,
                        width = Dp.Unspecified,
                        accentColor = accentColor,
                        compact = normalizedScale == "xs",
                    ) { onOpenDetail(item) }
                }
            }
        }
    }
}

private enum class ActorTab { OVERVIEW, CREDITS, WORKED_WITH }

@Composable
fun ActorDetailScreen(
    state: AppUiState,
    accentColor: Color,
    onBack: () -> Unit,
    onOpenTitle: (MediaItem) -> Unit,
    onOpenActor: (Int) -> Unit,
) {
    val actor = state.selectedActor ?: return
    val coStars = state.selectedActorCoStars
    var tab by remember(actor.id) { mutableStateOf(ActorTab.OVERVIEW) }
    var creditFilter by remember(actor.id) { mutableStateOf("all") }
    var selectedCoStarIdx by remember(actor.id) { mutableIntStateOf(0) }
    val overviewTabFocusRequester = remember { FocusRequester() }

    LaunchedEffect(actor.id) {
        repeat(6) {
            withFrameNanos { }
            if (runCatching { overviewTabFocusRequester.requestFocus() }.isSuccess) return@LaunchedEffect
        }
    }

    val libraryIds = remember(state.watchlist, state.watchHistory) {
        (state.watchlist.map { it.id } + state.watchHistory.map { it.mediaId }).toSet()
    }
    val inLibraryCount = remember(actor.credits, libraryIds) {
        actor.credits.count { it.id in libraryIds }
    }
    val filteredCredits = remember(actor.credits, creditFilter) {
        when (creditFilter) {
            "movie" -> actor.credits.filter { it.mediaType == "movie" }
            "series" -> actor.credits.filter { it.mediaType == "series" }
            else -> actor.credits
        }
    }
    val selectedCoStar = coStars.getOrNull(selectedCoStarIdx.coerceIn(0, (coStars.size - 1).coerceAtLeast(0)))

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(
                Brush.verticalGradient(
                    listOf(Color(0xFF1A1410), CitadelColors.Background, CitadelColors.Background),
                ),
            ),
    ) {
        Row(
            horizontalArrangement = Arrangement.spacedBy(20.dp),
            modifier = Modifier
                .fillMaxSize()
                .padding(horizontal = 28.dp, vertical = 20.dp),
        ) {
            // Persistent Left Sidebar matching Web IMDb-style Performer Profile
            Column(
                modifier = Modifier
                    .width(268.dp)
                    .fillMaxHeight()
                    .clip(RoundedCornerShape(24.dp))
                    .background(Color(0xD9111116))
                    .border(1.dp, CitadelColors.Border, RoundedCornerShape(24.dp))
                    .verticalScroll(rememberScrollState())
                    .padding(18.dp),
            ) {
                TvPillButton("Back", accentColor, icon = Icons.AutoMirrored.Rounded.ArrowBack, onClick = onBack)
                Spacer(Modifier.height(14.dp))
                Box(
                    contentAlignment = Alignment.Center,
                    modifier = Modifier
                        .align(Alignment.CenterHorizontally)
                        .width(128.dp)
                        .aspectRatio(3f / 4f)
                        .clip(RoundedCornerShape(16.dp))
                        .background(Color(0xFF1E1E26))
                        .border(1.dp, CitadelColors.Border, RoundedCornerShape(16.dp)),
                ) {
                    if (!actor.profilePath.isNullOrBlank()) {
                        AsyncImage(
                            model = actor.profilePath,
                            contentDescription = actor.name,
                            contentScale = ContentScale.Crop,
                            modifier = Modifier.fillMaxSize(),
                        )
                    } else {
                        Text(actor.name.take(1).uppercase(), color = CitadelColors.TextMuted, fontSize = 36.sp, fontWeight = FontWeight.Black)
                    }
                }
                Spacer(Modifier.height(12.dp))
                Text(
                    actor.name,
                    color = Color.White,
                    fontSize = 19.sp,
                    fontWeight = FontWeight.Black,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.align(Alignment.CenterHorizontally),
                )
                val subtitle = actor.subtitle ?: actor.knownForDepartment
                if (!subtitle.isNullOrBlank()) {
                    Text(
                        subtitle,
                        color = CitadelColors.TextSecondary,
                        fontSize = 11.sp,
                        modifier = Modifier.align(Alignment.CenterHorizontally),
                    )
                }
                Spacer(Modifier.height(14.dp))
                HorizontalDivider(color = CitadelColors.Border)
                Spacer(Modifier.height(10.dp))

                ActorMetaRow(
                    label = "Trending",
                    value = actor.trendingRank?.let { "No. $it this week" } ?: "Rising",
                )
                val ageVal = buildString {
                    actor.age?.let { append("$it") }
                    actor.birthday?.takeIf { it.isNotBlank() }?.let {
                        if (isNotEmpty()) append(" · born ")
                        append(it)
                    }
                }.ifBlank { "—" }
                ActorMetaRow(label = "Age", value = ageVal)
                ActorMetaRow(label = "From", value = actor.placeOfBirth?.takeIf { it.isNotBlank() } ?: "—")
                ActorMetaRow(label = "Awards", value = "${actor.awardsWon} won · ${actor.awardsNominated} nom")

                Spacer(Modifier.height(16.dp))
                Text("ON SCREEN", color = CitadelColors.TextMuted, fontSize = 10.sp, fontWeight = FontWeight.Bold)
                Spacer(Modifier.height(8.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                    ActorStatTile("${actor.movieCount}", "movies", Modifier.weight(1f))
                    ActorStatTile("${actor.seriesCount}", "series", Modifier.weight(1f))
                }
                Spacer(Modifier.height(8.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                    ActorStatTile(actor.firstRoleYear?.toString() ?: "—", "first role", Modifier.weight(1f))
                    ActorStatTile("$inLibraryCount", "in library", Modifier.weight(1f))
                }
            }

            // Right Main Content Pane
            Column(
                modifier = Modifier
                    .weight(1f)
                    .fillMaxHeight(),
            ) {
                // Tab Bar
                Row(
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    modifier = Modifier
                        .clip(RoundedCornerShape(50))
                        .background(Color(0xD9111116))
                        .border(1.dp, CitadelColors.Border, RoundedCornerShape(50))
                        .padding(6.dp)
                        .focusGroup(),
                ) {
                    TvPillButton(
                        label = "Overview",
                        selected = tab == ActorTab.OVERVIEW,
                        accentColor = accentColor,
                        modifier = Modifier.focusRequester(overviewTabFocusRequester),
                        onClick = { tab = ActorTab.OVERVIEW },
                    )
                    TvPillButton(
                        label = "Movies & Series (${actor.credits.size})",
                        selected = tab == ActorTab.CREDITS,
                        accentColor = accentColor,
                        onClick = { tab = ActorTab.CREDITS },
                    )
                    TvPillButton(
                        label = if (state.actorCoStarsLoading && coStars.isEmpty()) "Worked With (...)" else "Worked With (${coStars.size})",
                        selected = tab == ActorTab.WORKED_WITH,
                        accentColor = accentColor,
                        onClick = { tab = ActorTab.WORKED_WITH },
                    )
                }

                Spacer(Modifier.height(16.dp))

                when (tab) {
                    ActorTab.OVERVIEW -> {
                        LazyColumn(
                            verticalArrangement = Arrangement.spacedBy(14.dp),
                            contentPadding = PaddingValues(bottom = 24.dp),
                            modifier = Modifier.fillMaxSize(),
                        ) {
                            item(key = "about_awards") {
                                Row(horizontalArrangement = Arrangement.spacedBy(14.dp), modifier = Modifier.fillMaxWidth()) {
                                    // About Card
                                    Column(
                                        modifier = Modifier
                                            .weight(1.35f)
                                            .clip(RoundedCornerShape(22.dp))
                                            .background(CitadelColors.Surface)
                                            .border(1.dp, CitadelColors.Border, RoundedCornerShape(22.dp))
                                            .padding(20.dp),
                                    ) {
                                        Text("ABOUT", color = CitadelColors.TextMuted, fontSize = 10.sp, fontWeight = FontWeight.Bold)
                                        Spacer(Modifier.height(10.dp))
                                        Text(
                                            actor.biography?.takeIf { it.isNotBlank() } ?: "No biography available.",
                                            color = Color(0xFFE4E4E7),
                                            fontSize = 13.sp,
                                            lineHeight = 19.sp,
                                            maxLines = 10,
                                            overflow = TextOverflow.Ellipsis,
                                        )
                                        Spacer(Modifier.height(10.dp))
                                        Text("TMDB & Wikidata", color = CitadelColors.TextMuted, fontSize = 10.sp)
                                    }

                                    // Awards Card
                                    Column(
                                        modifier = Modifier
                                            .weight(1f)
                                            .clip(RoundedCornerShape(22.dp))
                                            .background(CitadelColors.Surface)
                                            .border(1.dp, CitadelColors.Border, RoundedCornerShape(22.dp))
                                            .padding(20.dp),
                                    ) {
                                        Text("AWARDS", color = CitadelColors.TextMuted, fontSize = 10.sp, fontWeight = FontWeight.Bold)
                                        Spacer(Modifier.height(10.dp))
                                        Row(horizontalArrangement = Arrangement.spacedBy(22.dp)) {
                                            Column {
                                                Text("${actor.awardsWon}", color = Color.White, fontSize = 26.sp, fontWeight = FontWeight.Black)
                                                Text("won", color = CitadelColors.TextSecondary, fontSize = 11.sp)
                                            }
                                            Column {
                                                Text("${actor.awardsNominated}", color = Color(0xFFD4D4D8), fontSize = 26.sp, fontWeight = FontWeight.Black)
                                                Text("nominated", color = CitadelColors.TextSecondary, fontSize = 11.sp)
                                            }
                                        }
                                        Spacer(Modifier.height(12.dp))
                                        if (actor.awards.isEmpty()) {
                                            Text("No award entries listed yet.", color = CitadelColors.TextMuted, fontSize = 11.sp)
                                        } else {
                                            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                                                actor.awards.take(6).forEach { aw ->
                                                    val isWon = aw.status.equals("won", true)
                                                    Row(
                                                        verticalAlignment = Alignment.CenterVertically,
                                                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                                                    ) {
                                                        Box(
                                                            modifier = Modifier
                                                                .clip(RoundedCornerShape(6.dp))
                                                                .background(if (isWon) Color.White else Color(0xFF27272A))
                                                                .padding(horizontal = 6.dp, vertical = 2.dp),
                                                        ) {
                                                            Text(
                                                                if (isWon) "Won" else "Nom",
                                                                color = if (isWon) Color.Black else Color(0xFFE4E4E7),
                                                                fontSize = 9.sp,
                                                                fontWeight = FontWeight.Bold,
                                                            )
                                                        }
                                                        if (aw.year.isNotBlank()) {
                                                            Text(aw.year, color = CitadelColors.TextMuted, fontSize = 11.sp)
                                                        }
                                                        Text(aw.name, color = Color(0xFFE4E4E7), fontSize = 11.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                                    }
                                                }
                                            }
                                        }
                                    }
                                }
                            }

                            if (actor.popularitySeries.isNotEmpty()) {
                                item(key = "sparkline") {
                                    PopularitySparklineCard(actor.popularitySeries, accentColor)
                                }
                            }
                        }
                    }

                    ActorTab.CREDITS -> {
                        Column(Modifier.fillMaxSize()) {
                            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.focusGroup()) {
                                TvPillButton("All (${actor.credits.size})", accentColor, selected = creditFilter == "all") { creditFilter = "all" }
                                TvPillButton("Movies (${actor.credits.count { it.mediaType == "movie" }})", accentColor, selected = creditFilter == "movie") { creditFilter = "movie" }
                                TvPillButton("Series (${actor.credits.count { it.mediaType == "series" }})", accentColor, selected = creditFilter == "series") { creditFilter = "series" }
                            }
                            Spacer(Modifier.height(12.dp))
                            if (filteredCredits.isEmpty()) {
                                Text("No credits in this category.", color = CitadelColors.TextSecondary, fontSize = 13.sp)
                            } else {
                                LazyVerticalGrid(
                                    columns = GridCells.Adaptive(134.dp),
                                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                                    verticalArrangement = Arrangement.spacedBy(14.dp),
                                    contentPadding = PaddingValues(top = 4.dp, bottom = 28.dp),
                                    modifier = Modifier.fillMaxSize(),
                                ) {
                                    items(filteredCredits, key = { "${it.mediaType}-${it.id}" }) { c ->
                                        val item = MediaItem(
                                            id = c.id,
                                            type = c.mediaType,
                                            name = c.title,
                                            poster = c.poster,
                                            releaseInfo = c.releaseInfo ?: c.year?.toString(),
                                            imdbRating = c.voteAverage?.let { "%.1f".format(it) },
                                        )
                                        Column {
                                            TvPosterCard(item, 134.dp, accentColor) { onOpenTitle(item) }
                                            if (!c.character.isNullOrBlank()) {
                                                Text(
                                                    c.character,
                                                    color = CitadelColors.TextMuted,
                                                    fontSize = 9.5.sp,
                                                    maxLines = 1,
                                                    overflow = TextOverflow.Ellipsis,
                                                    modifier = Modifier.padding(top = 2.dp, start = 2.dp),
                                                )
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }

                    ActorTab.WORKED_WITH -> {
                        LazyColumn(
                            verticalArrangement = Arrangement.spacedBy(16.dp),
                            contentPadding = PaddingValues(bottom = 28.dp),
                            modifier = Modifier.fillMaxSize(),
                        ) {
                            when {
                                state.actorCoStarsLoading && coStars.isEmpty() -> item {
                                    Row(
                                        verticalAlignment = Alignment.CenterVertically,
                                        horizontalArrangement = Arrangement.spacedBy(10.dp),
                                        modifier = Modifier.padding(16.dp),
                                    ) {
                                        CircularProgressIndicator(color = accentColor, modifier = Modifier.size(20.dp), strokeWidth = 2.dp)
                                        Text("Loading frequent co-stars...", color = CitadelColors.TextSecondary, fontSize = 13.sp)
                                    }
                                }
                                coStars.isEmpty() -> item {
                                    Text("No recurring co-star credits found yet.", color = CitadelColors.TextSecondary, fontSize = 13.sp)
                                }
                                else -> {
                                    item(key = "costars_row") {
                                        LazyRow(
                                            contentPadding = PaddingValues(horizontal = 2.dp, vertical = 4.dp),
                                            horizontalArrangement = Arrangement.spacedBy(12.dp),
                                        ) {
                                            itemsIndexed(coStars, key = { _, cs -> cs.id }) { idx, cs ->
                                                val isSel = idx == selectedCoStarIdx
                                                TvFocusableCard(
                                                    accentColor = if (isSel) accentColor else Color.White,
                                                    modifier = Modifier.width(148.dp),
                                                    onClick = { selectedCoStarIdx = idx },
                                                ) {
                                                    Column(
                                                        horizontalAlignment = Alignment.CenterHorizontally,
                                                        modifier = Modifier
                                                            .fillMaxWidth()
                                                            .background(if (isSel) Color(0x22FFFFFF) else Color.Transparent)
                                                            .padding(10.dp),
                                                    ) {
                                                        Text(cs.name, color = Color.White, fontSize = 12.sp, fontWeight = FontWeight.Bold, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                                        Spacer(Modifier.height(8.dp))
                                                        Box(
                                                            contentAlignment = Alignment.Center,
                                                            modifier = Modifier
                                                                .size(86.dp)
                                                                .clip(RoundedCornerShape(14.dp))
                                                                .background(Color(0xFF27272A)),
                                                        ) {
                                                            if (!cs.profilePath.isNullOrBlank()) {
                                                                AsyncImage(
                                                                    model = cs.profilePath,
                                                                    contentDescription = cs.name,
                                                                    contentScale = ContentScale.Crop,
                                                                    modifier = Modifier.fillMaxSize(),
                                                                )
                                                            } else {
                                                                Icon(Icons.Rounded.Person, null, tint = CitadelColors.TextMuted)
                                                            }
                                                        }
                                                        Spacer(Modifier.height(6.dp))
                                                        Text("${cs.titlesTogether} titles together", color = CitadelColors.TextSecondary, fontSize = 10.sp)
                                                    }
                                                }
                                            }
                                        }
                                    }

                                    selectedCoStar?.let { cs ->
                                        item(key = "together-${cs.id}") {
                                            Column(
                                                modifier = Modifier
                                                    .fillMaxWidth()
                                                    .clip(RoundedCornerShape(22.dp))
                                                    .background(CitadelColors.Surface)
                                                    .border(1.dp, CitadelColors.Border, RoundedCornerShape(22.dp))
                                                    .padding(18.dp),
                                            ) {
                                                Row(
                                                    horizontalArrangement = Arrangement.SpaceBetween,
                                                    verticalAlignment = Alignment.CenterVertically,
                                                    modifier = Modifier.fillMaxWidth(),
                                                ) {
                                                    Column {
                                                        Text("TOGETHER WITH ${cs.name.uppercase()}", color = CitadelColors.TextMuted, fontSize = 10.sp, fontWeight = FontWeight.Bold)
                                                        Spacer(Modifier.height(4.dp))
                                                        Row(verticalAlignment = Alignment.Bottom, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                                            Text("${cs.titlesTogether}", color = Color.White, fontSize = 30.sp, fontWeight = FontWeight.Black)
                                                            Text(
                                                                "titles  ·  ${cs.firstYear ?: "—"} — ${cs.latestYear ?: "—"}",
                                                                color = CitadelColors.TextSecondary,
                                                                fontSize = 12.sp,
                                                                modifier = Modifier.padding(bottom = 4.dp),
                                                            )
                                                        }
                                                    }
                                                    TvPillButton(
                                                        label = "Open Profile",
                                                        icon = Icons.Rounded.Person,
                                                        selected = true,
                                                        accentColor = accentColor,
                                                        onClick = { onOpenActor(cs.id) },
                                                    )
                                                }
                                                Spacer(Modifier.height(8.dp))
                                                Row(horizontalArrangement = Arrangement.spacedBy(24.dp)) {
                                                    if (!cs.firstTitle.isNullOrBlank()) {
                                                        Text("First: ${cs.firstTitle}${cs.firstYear?.let { " · $it" }.orEmpty()}", color = Color(0xFFD4D4D8), fontSize = 11.sp)
                                                    }
                                                    if (!cs.latestTitle.isNullOrBlank()) {
                                                        Text("Latest: ${cs.latestTitle}${cs.latestYear?.let { " · $it" }.orEmpty()}", color = Color(0xFFD4D4D8), fontSize = 11.sp)
                                                    }
                                                }
                                                Spacer(Modifier.height(14.dp))
                                                LazyRow(
                                                    contentPadding = PaddingValues(end = 16.dp),
                                                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                                                ) {
                                                    items(cs.sharedTitles, key = { "${it.mediaType}-${it.id}" }) { st ->
                                                        val item = MediaItem(
                                                            id = st.id,
                                                            type = st.mediaType,
                                                            name = st.title,
                                                            poster = st.poster,
                                                            releaseInfo = st.year?.toString(),
                                                        )
                                                        Column {
                                                            TvPosterCard(item, 126.dp, accentColor) { onOpenTitle(item) }
                                                            if (!st.coStarCharacter.isNullOrBlank()) {
                                                                Text(
                                                                    st.coStarCharacter,
                                                                    color = CitadelColors.TextMuted,
                                                                    fontSize = 9.5.sp,
                                                                    maxLines = 1,
                                                                    overflow = TextOverflow.Ellipsis,
                                                                    modifier = Modifier.width(126.dp).padding(top = 2.dp),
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
                    }
                }
            }
        }
    }
}

@Composable
private fun ActorMetaRow(label: String, value: String) {
    Row(
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.Top,
        modifier = Modifier.fillMaxWidth().padding(vertical = 4.dp),
    ) {
        Text(label, color = CitadelColors.TextMuted, fontSize = 11.sp)
        Spacer(Modifier.width(10.dp))
        Text(
            value,
            color = Color(0xFFE4E4E7),
            fontSize = 11.sp,
            fontWeight = FontWeight.SemiBold,
            maxLines = 2,
            overflow = TextOverflow.Ellipsis,
        )
    }
}

@Composable
private fun ActorStatTile(value: String, label: String, modifier: Modifier = Modifier) {
    Column(
        modifier = modifier
            .clip(RoundedCornerShape(12.dp))
            .background(Color(0xFF17171E))
            .border(1.dp, CitadelColors.Border, RoundedCornerShape(12.dp))
            .padding(10.dp),
    ) {
        Text(value, color = Color.White, fontSize = 17.sp, fontWeight = FontWeight.Black)
        Text(label, color = CitadelColors.TextSecondary, fontSize = 10.sp)
    }
}

@Composable
private fun PopularitySparklineCard(points: List<PopularityPoint>, accentColor: Color) {
    val peak = remember(points) { points.maxByOrNull { it.value } }
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(22.dp))
            .background(CitadelColors.Surface)
            .border(1.dp, CitadelColors.Border, RoundedCornerShape(22.dp))
            .padding(20.dp),
    ) {
        Row(
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically,
            modifier = Modifier.fillMaxWidth(),
        ) {
            Text("POPULARITY, LAST 3 MONTHS", color = CitadelColors.TextMuted, fontSize = 10.sp, fontWeight = FontWeight.Bold)
            peak?.let {
                Text("Peak on ${it.date}", color = CitadelColors.TextSecondary, fontSize = 11.sp)
            }
        }
        Spacer(Modifier.height(14.dp))
        Canvas(modifier = Modifier.fillMaxWidth().height(110.dp)) {
            if (points.isEmpty()) return@Canvas
            val maxVal = points.maxOf { it.value }.coerceAtLeast(10.0)
            val minVal = points.minOf { it.value }.coerceAtMost(0.0)
            val span = (maxVal - minVal).coerceAtLeast(1.0)
            val padX = 12f
            val padY = 14f
            val usableW = (size.width - padX * 2).coerceAtLeast(1f)
            val usableH = (size.height - padY * 2).coerceAtLeast(1f)

            val path = Path()
            var peakPt = Offset(padX, padY)
            var peakValue = Double.NEGATIVE_INFINITY
            points.forEachIndexed { i, p ->
                val x = if (points.size > 1) padX + (i.toFloat() / (points.size - 1)) * usableW else size.width / 2f
                val norm = ((p.value - minVal) / span).toFloat()
                val y = padY + (1f - norm) * usableH
                if (i == 0) path.moveTo(x, y) else path.lineTo(x, y)
                if (p.value > peakValue) {
                    peakValue = p.value
                    peakPt = Offset(x, y)
                }
            }
            drawPath(
                path = path,
                color = Color.White.copy(alpha = 0.9f),
                style = Stroke(width = 4f, cap = StrokeCap.Round, join = StrokeJoin.Round),
            )
            drawCircle(color = accentColor, radius = 8f, center = peakPt)
            drawCircle(color = Color.White, radius = 4f, center = peakPt)
        }
    }
}
