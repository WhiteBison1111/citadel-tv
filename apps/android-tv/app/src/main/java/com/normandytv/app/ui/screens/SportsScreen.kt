package com.normandytv.app.ui.screens

import androidx.compose.foundation.background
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
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Refresh
import androidx.compose.material3.CircularProgressIndicator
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
import com.normandytv.app.data.SportsAddonItem
import com.normandytv.app.data.SportsEvent
import com.normandytv.app.ui.AppUiState
import com.normandytv.app.ui.theme.CitadelColors
import com.normandytv.app.ui.theme.TvFocusableCard
import com.normandytv.app.ui.theme.TvPillButton

private val LEAGUES = listOf("nfl" to "NFL", "nba" to "NBA", "mlb" to "MLB", "nhl" to "NHL", "cfb" to "NCAAF", "epl" to "EPL", "ufc" to "UFC")

@Composable
fun SportsScreen(
    state: AppUiState,
    accentColor: Color,
    onSelectLeague: (String) -> Unit,
    onPlayEvent: (SportsEvent) -> Unit,
    onPlayAddonItem: (SportsAddonItem) -> Unit,
) {
    var mode by remember { mutableStateOf("scores") } // scores | channels | replays
    val orderedLeagues = remember(state.favoriteLeagues) {
        val favs = state.favoriteLeagues.toSet()
        LEAGUES.sortedByDescending { it.first in favs }
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .padding(start = 82.dp, end = 24.dp, top = 20.dp),
    ) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween,
            modifier = Modifier.fillMaxWidth(),
        ) {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                TvPillButton("Scoreboard", accentColor, selected = mode == "scores", onClick = { mode = "scores" })
                TvPillButton("Live Channels", accentColor, selected = mode == "channels", onClick = { mode = "channels" })
                TvPillButton("Replays", accentColor, selected = mode == "replays", onClick = { mode = "replays" })
            }
            TvPillButton("Refresh", accentColor, icon = Icons.Rounded.Refresh, onClick = { onSelectLeague(state.sportsLeague) })
        }

        Spacer(Modifier.height(12.dp))
        if (mode == "scores") {
            LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                items(orderedLeagues, key = { it.first }) { (id, label) ->
                    TvPillButton(label, accentColor, selected = state.sportsLeague == id, onClick = { onSelectLeague(id) })
                }
            }
            Spacer(Modifier.height(14.dp))
            if (state.sportsLoading) {
                Box(Modifier.fillMaxWidth().padding(48.dp), contentAlignment = Alignment.Center) {
                    CircularProgressIndicator(color = accentColor)
                }
            } else if (state.sportsEvents.isEmpty()) {
                Text("No scheduled games found for ${state.sportsLeague.uppercase()}.", color = CitadelColors.TextSecondary, fontSize = 13.sp)
            } else {
                LazyVerticalGrid(
                    columns = GridCells.Adaptive(260.dp),
                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                    verticalArrangement = Arrangement.spacedBy(12.dp),
                    contentPadding = PaddingValues(top = 4.dp, bottom = 28.dp),
                ) {
                    items(state.sportsEvents, key = { it.id }) { ev ->
                        val isLive = ev.status.equals("in", true) || ev.status.equals("live", true)
                        TvFocusableCard(accentColor = accentColor, onClick = { onPlayEvent(ev) }) {
                            Column(Modifier.padding(14.dp)) {
                                Row(horizontalArrangement = Arrangement.SpaceBetween, modifier = Modifier.fillMaxWidth()) {
                                    Text(ev.leagueLabel.ifBlank { ev.league.uppercase() }, color = CitadelColors.TextSecondary, fontSize = 10.sp, fontWeight = FontWeight.Bold)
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
                            }
                        }
                    }
                }
            }
        } else {
            val isReplayMode = mode == "replays"
            val list = state.sportsAddonItems.filter { it.isReplay == isReplayMode }
            if (list.isEmpty()) {
                Text(
                    if (isReplayMode) "No sports replays loaded yet." else "No sports addon channels loaded yet.",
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
                    items(list, key = { "${it.addonId}-${it.id}-${it.title}" }) { item ->
                        TvFocusableCard(accentColor = accentColor, onClick = { onPlayAddonItem(item) }) {
                            Column(Modifier.padding(12.dp)) {
                                Text(item.title, color = Color.White, fontSize = 13.sp, fontWeight = FontWeight.Bold, maxLines = 2, overflow = TextOverflow.Ellipsis)
                                Spacer(Modifier.height(4.dp))
                                Text(item.addonName.ifBlank { item.groupTitle.orEmpty() }, color = CitadelColors.TextSecondary, fontSize = 10.sp, maxLines = 1)
                            }
                        }
                    }
                }
            }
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
