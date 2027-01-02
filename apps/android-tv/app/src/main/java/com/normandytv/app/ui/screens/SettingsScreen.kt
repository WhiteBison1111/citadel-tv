package com.normandytv.app.ui.screens

import android.view.KeyEvent as AndroidKeyEvent
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.focusable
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
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.ArrowDownward
import androidx.compose.material.icons.rounded.ArrowUpward
import androidx.compose.material.icons.rounded.CloudSync
import androidx.compose.material.icons.rounded.Delete
import androidx.compose.material.icons.rounded.Download
import androidx.compose.material.icons.rounded.EmojiEvents
import androidx.compose.material.icons.rounded.Extension
import androidx.compose.material.icons.rounded.Info
import androidx.compose.material.icons.rounded.Key
import androidx.compose.material.icons.rounded.Palette
import androidx.compose.material.icons.rounded.PlayCircle
import androidx.compose.material.icons.rounded.QrCode2
import androidx.compose.material.icons.rounded.Refresh
import androidx.compose.material.icons.rounded.Shield
import androidx.compose.material.icons.rounded.Subtitles
import androidx.compose.material.icons.rounded.ViewCarousel
import androidx.compose.material3.LinearProgressIndicator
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
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.normandytv.app.BuildConfig
import com.normandytv.app.data.AppearancePrefs
import com.normandytv.app.ui.AppUiState
import com.normandytv.app.ui.theme.ALL_ACCENT_PALETTES
import com.normandytv.app.ui.theme.CitadelColors
import com.normandytv.app.ui.theme.TvPillButton

private val ACCENT_GROUPS = listOf(
    "classic" to "Classic Solids",
    "vibrant" to "Vibrant Solids",
    "pastel" to "Pastel & Cozy",
    "multicolor" to "Multi-Color Gradients",
    "seasonal" to "Seasonal",
)
private val SCALE_OPTIONS = listOf("xs", "sm", "md", "lg", "xl")
private val HERO_CYCLE_OPTIONS = listOf(0 to "Off", 6 to "6s", 9 to "9s", 15 to "15s")
private val AUDIO_LANG_OPTIONS = listOf(
    "eng" to "English",
    "spa" to "Spanish",
    "fra" to "French",
    "deu" to "German",
    "jpn" to "Japanese",
    "kor" to "Korean",
    "und" to "Original",
)
private val SUB_LANG_OPTIONS = listOf(
    "eng" to "English",
    "spa" to "Spanish",
    "fra" to "French",
    "deu" to "German",
    "por" to "Portuguese",
    "jpn" to "Japanese",
    "kor" to "Korean",
    "off" to "Off",
)
private val SUB_SIZE_OPTIONS = listOf("sm" to "Small", "md" to "Medium", "lg" to "Large")
private val SPORT_OPTIONS = listOf(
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

private data class SettingsSectionItem(val id: String, val label: String, val icon: ImageVector)

@Composable
fun SettingsScreen(
    state: AppUiState,
    accentColor: Color,
    onUpdateAppearance: ((AppearancePrefs) -> AppearancePrefs) -> Unit,
    onToggleAddon: (String) -> Unit,
    onReorderAddon: (String, Int) -> Unit,
    onTogglePlaylist: (String) -> Unit,
    onToggleCatalogHidden: (String) -> Unit,
    onRefreshCatalogs: () -> Unit,
    onClearCache: () -> Unit,
    onClearWatchHistory: () -> Unit,
    onTestWorker: () -> Unit,
    onSyncCloud: () -> Unit,
    onToggleFavoriteSport: (String) -> Unit,
    onOpenQrSetup: () -> Unit,
    onCheckUpdates: () -> Unit,
    onInstallUpdate: () -> Unit,
) {
    var section by remember { mutableStateOf("browsing") }
    val sections = remember(state.addons.size, state.playlists.size) {
        listOf(
            SettingsSectionItem("browsing", "Browsing & Appearance", Icons.Rounded.Palette),
            SettingsSectionItem("catalogs", "Catalogs & Layout", Icons.Rounded.ViewCarousel),
            SettingsSectionItem("playlists", "Playlists & Add-ons (${state.addons.size})", Icons.Rounded.Extension),
            SettingsSectionItem("byok", "API Keys & Backend", Icons.Rounded.Key),
            SettingsSectionItem("playback", "Playback", Icons.Rounded.PlayCircle),
            SettingsSectionItem("subtitles", "Subtitles", Icons.Rounded.Subtitles),
            SettingsSectionItem("protection", "Protection & Spoilers", Icons.Rounded.Shield),
            SettingsSectionItem("sports", "Sports", Icons.Rounded.EmojiEvents),
            SettingsSectionItem("about", "About & Updates", Icons.Rounded.Info),
        )
    }

    Row(
        horizontalArrangement = Arrangement.spacedBy(20.dp),
        modifier = Modifier
            .fillMaxSize()
            .padding(start = 24.dp, end = 28.dp, top = 22.dp, bottom = 22.dp),
    ) {
        LazyColumn(
            verticalArrangement = Arrangement.spacedBy(6.dp),
            contentPadding = PaddingValues(bottom = 24.dp),
            modifier = Modifier.width(236.dp).fillMaxHeight(),
        ) {
            item {
                Text("Settings", color = Color.White, fontSize = 24.sp, fontWeight = FontWeight.Black)
                Spacer(Modifier.height(8.dp))
            }
            items(sections, key = { it.id }) { item ->
                TvPillButton(
                    label = item.label,
                    accentColor = accentColor,
                    icon = item.icon,
                    selected = section == item.id,
                    modifier = Modifier.fillMaxWidth(),
                ) { section = item.id }
            }
        }

        LazyColumn(
            verticalArrangement = Arrangement.spacedBy(14.dp),
            contentPadding = PaddingValues(bottom = 28.dp),
            modifier = Modifier.weight(1f).fillMaxHeight(),
        ) {
            when (section) {
                "browsing" -> {
                    item {
                        SettingsCard("Accent Theme (Solids & Multi-Color Gradients)") {
                            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                                ACCENT_GROUPS.forEach { (groupId, groupLabel) ->
                                    val groupPalettes = remember(groupId) {
                                        ALL_ACCENT_PALETTES.filter { it.group == groupId }
                                    }
                                    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                                        Text(
                                            groupLabel.uppercase(),
                                            color = CitadelColors.TextMuted,
                                            fontSize = 10.sp,
                                            fontWeight = FontWeight.Bold,
                                            letterSpacing = 0.8.sp,
                                        )
                                        LazyRow(
                                            contentPadding = PaddingValues(horizontal = 4.dp, vertical = 4.dp),
                                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                                        ) {
                                            items(groupPalettes, key = { it.id }) { palette ->
                                                TvPillButton(
                                                    label = palette.label,
                                                    accentColor = accentColor,
                                                    swatchColors = palette.swatchColors,
                                                    selected = state.appearance.accentTheme == palette.id,
                                                    compact = true,
                                                ) { onUpdateAppearance { it.copy(accentTheme = palette.id) } }
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }
                    item {
                        SettingsCard("Poster & Continue Watching Scale") {
                            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                SCALE_OPTIONS.forEach { s ->
                                    TvPillButton(s.uppercase(), accentColor, selected = state.appearance.cardScale == s) {
                                        onUpdateAppearance { it.copy(cardScale = s) }
                                    }
                                }
                            }
                        }
                    }
                    item {
                        SettingsCard("Hero Auto-Cycle") {
                            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                HERO_CYCLE_OPTIONS.forEach { (sec, label) ->
                                    TvPillButton(label, accentColor, selected = state.appearance.heroCycleSec == sec) {
                                        onUpdateAppearance { it.copy(heroCycleSec = sec) }
                                    }
                                }
                            }
                        }
                    }
                    item {
                        SettingsCard("Navigation Tabs & Clock") {
                            LazyRow(
                                contentPadding = PaddingValues(horizontal = 6.dp, vertical = 6.dp),
                                horizontalArrangement = Arrangement.spacedBy(8.dp),
                            ) {
                                item {
                                    TvPillButton(
                                        label = "Sports Tab: ${if (state.appearance.showSportsTab) "ON" else "OFF"}",
                                        accentColor = accentColor,
                                        selected = state.appearance.showSportsTab,
                                    ) { onUpdateAppearance { it.copy(showSportsTab = !it.showSportsTab) } }
                                }
                                item {
                                    TvPillButton(
                                        label = "WeTube Tab: ${if (state.appearance.showWetubeTab) "ON" else "OFF"}",
                                        accentColor = accentColor,
                                        selected = state.appearance.showWetubeTab,
                                    ) { onUpdateAppearance { it.copy(showWetubeTab = !it.showWetubeTab) } }
                                }
                                item {
                                    TvPillButton(
                                        label = "Clock: ${if (state.appearance.showClock) "ON" else "OFF"}",
                                        accentColor = accentColor,
                                        selected = state.appearance.showClock,
                                    ) { onUpdateAppearance { it.copy(showClock = !it.showClock) } }
                                }
                                item {
                                    TvPillButton(
                                        label = "24h Time: ${if (state.appearance.clock24h) "ON" else "OFF"}",
                                        accentColor = accentColor,
                                        selected = state.appearance.clock24h,
                                    ) { onUpdateAppearance { it.copy(clock24h = !it.clock24h) } }
                                }
                            }
                        }
                    }
                }

                "catalogs" -> {
                    item {
                        SettingsCard("Built-in Shelf Groups") {
                            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                TvPillButton(
                                    label = "Streaming: ${if (state.appearance.showStreamingShelves) "ON" else "OFF"}",
                                    accentColor = accentColor,
                                    selected = state.appearance.showStreamingShelves,
                                ) { onUpdateAppearance { it.copy(showStreamingShelves = !it.showStreamingShelves) } }
                                TvPillButton(
                                    label = "Studios: ${if (state.appearance.showStudioShelves) "ON" else "OFF"}",
                                    accentColor = accentColor,
                                    selected = state.appearance.showStudioShelves,
                                ) { onUpdateAppearance { it.copy(showStudioShelves = !it.showStudioShelves) } }
                                TvPillButton(
                                    label = "Add-ons: ${if (state.appearance.showAddonShelves) "ON" else "OFF"}",
                                    accentColor = accentColor,
                                    selected = state.appearance.showAddonShelves,
                                ) { onUpdateAppearance { it.copy(showAddonShelves = !it.showAddonShelves) } }
                                TvPillButton(
                                    label = "Refresh Catalogs",
                                    icon = Icons.Rounded.Refresh,
                                    accentColor = CitadelColors.Emerald,
                                    onClick = onRefreshCatalogs,
                                )
                            }
                        }
                    }
                    item {
                        val hiddenSet = state.appearance.hiddenCatalogKeys.toSet()
                        val ordered = remember(state.homeShelves, hiddenSet) {
                            state.homeShelves.sortedBy { if (it.key in hiddenSet) 1 else 0 }
                        }
                        SettingsCard("Home Catalogs (Shown on Top, Hidden at Bottom)") {
                            if (ordered.isEmpty()) {
                                Text("No catalogs loaded yet. Tap Refresh Catalogs above.", color = CitadelColors.TextSecondary, fontSize = 12.sp)
                            } else {
                                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                                    ordered.forEach { shelf ->
                                        val hidden = shelf.key in hiddenSet
                                        TvPillButton(
                                            label = "${if (hidden) "HIDDEN · " else "SHOWN · "}${shelf.title}${shelf.badge?.let { " ($it)" } ?: ""}",
                                            selected = !hidden,
                                            accentColor = if (hidden) CitadelColors.TextMuted else accentColor,
                                            modifier = Modifier.fillMaxWidth(),
                                        ) { onToggleCatalogHidden(shelf.key) }
                                    }
                                }
                            }
                        }
                    }
                }

                "playlists" -> {
                    item {
                        SettingsCard("Installed Add-ons (${state.addons.size})") {
                            if (state.addons.isEmpty()) {
                                Text("No add-ons loaded yet. Sync from Cloud in Profiles.", color = CitadelColors.TextSecondary, fontSize = 12.sp)
                            } else {
                                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                                    state.addons.forEachIndexed { idx, a ->
                                        Row(
                                            verticalAlignment = Alignment.CenterVertically,
                                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                                            modifier = Modifier.fillMaxWidth(),
                                        ) {
                                            TvPillButton(
                                                label = "${if (a.enabled) "✓ " else "✕ "}${a.name} (${a.kind})",
                                                selected = a.enabled,
                                                accentColor = accentColor,
                                                modifier = Modifier.weight(1f),
                                            ) { onToggleAddon(a.id) }
                                            if (idx > 0) {
                                                TvPillButton(
                                                    label = "Up",
                                                    icon = Icons.Rounded.ArrowUpward,
                                                    accentColor = accentColor,
                                                ) { onReorderAddon(a.id, -1) }
                                            }
                                            if (idx < state.addons.lastIndex) {
                                                TvPillButton(
                                                    label = "Down",
                                                    icon = Icons.Rounded.ArrowDownward,
                                                    accentColor = accentColor,
                                                ) { onReorderAddon(a.id, 1) }
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }
                    item {
                        SettingsCard("IPTV / M3U Playlists (${state.playlists.size})") {
                            if (state.playlists.isEmpty()) {
                                Text("No custom M3U playlists synced yet. Add them on Web/PC and tap Sync.", color = CitadelColors.TextSecondary, fontSize = 12.sp)
                            } else {
                                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                                    state.playlists.forEach { pl ->
                                        TvPillButton(
                                            label = "${if (pl.enabled) "✓ " else "✕ "}${pl.name.ifBlank { pl.url }} (${pl.kind})",
                                            selected = pl.enabled,
                                            accentColor = accentColor,
                                            modifier = Modifier.fillMaxWidth(),
                                        ) { onTogglePlaylist(pl.id) }
                                    }
                                }
                            }
                            Spacer(Modifier.height(10.dp))
                            TvPillButton(
                                label = if (state.syncStatus == "syncing") "Syncing..." else "Sync from Cloud Now",
                                icon = Icons.Rounded.CloudSync,
                                accentColor = accentColor,
                                onClick = onSyncCloud,
                            )
                        }
                    }
                }

                "byok" -> {
                    item {
                        SettingsCard("Worker & Cloud Sync") {
                            Text(
                                "Worker: ${state.byok.customWorkerUrl.ifBlank { "Not configured" }}",
                                color = Color.White,
                                fontSize = 13.sp,
                                fontWeight = FontWeight.SemiBold,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                            )
                            Spacer(Modifier.height(4.dp))
                            Text(
                                "Cloud Account: ${if (state.supabase.isSignedIn) state.supabase.email.ifBlank { "Signed in" } else "Not signed in"} · Status: ${state.syncStatus}",
                                color = CitadelColors.TextSecondary,
                                fontSize = 12.sp,
                            )
                            Spacer(Modifier.height(12.dp))
                            LazyRow(
                                contentPadding = PaddingValues(horizontal = 6.dp, vertical = 6.dp),
                                horizontalArrangement = Arrangement.spacedBy(8.dp),
                            ) {
                                item(key = "test_worker") {
                                    TvPillButton("Test Worker Connection", accentColor, icon = Icons.Rounded.Refresh, compact = true, onClick = onTestWorker)
                                }
                                item(key = "sync_keys_qr") {
                                    TvPillButton("Sync Keys via Phone QR", CitadelColors.Emerald, icon = Icons.Rounded.QrCode2, selected = true, compact = true, onClick = onOpenQrSetup)
                                }
                                if (state.supabase.isSignedIn) {
                                    item(key = "sync_now") {
                                        TvPillButton("Sync Now", accentColor, icon = Icons.Rounded.CloudSync, compact = true, onClick = onSyncCloud)
                                    }
                                }
                            }
                            state.workerTestStatus?.let { st ->
                                Spacer(Modifier.height(8.dp))
                                Text(
                                    st,
                                    color = if (st.startsWith("✓")) CitadelColors.Emerald else if (st.startsWith("✕")) CitadelColors.Rose else CitadelColors.TextSecondary,
                                    fontSize = 12.sp,
                                    fontWeight = FontWeight.SemiBold,
                                )
                            }
                        }
                    }
                    item {
                        SettingsCard("Synced API Key Status (Edit securely on Web/Phone)") {
                            KeyStatusRow("TMDB API Key", state.byok.tmdbApiKey.isNotBlank())
                            KeyStatusRow("Gemini AI Key", state.byok.geminiApiKey.isNotBlank())
                            KeyStatusRow("Groq AI Key", state.byok.groqApiKey.isNotBlank())
                            KeyStatusRow("Custom AI Endpoint", state.byok.customAiApiKey.isNotBlank() || state.byok.customAiUrl.isNotBlank())
                            KeyStatusRow("Real-Debrid Token", state.byok.rdToken.isNotBlank())
                            KeyStatusRow("TorBox Token", state.byok.torboxToken.isNotBlank())
                        }
                    }
                }

                "playback" -> {
                    item {
                        SettingsCard("Preferred Audio Language") {
                            LazyRow(
                                contentPadding = PaddingValues(horizontal = 6.dp, vertical = 6.dp),
                                horizontalArrangement = Arrangement.spacedBy(8.dp),
                            ) {
                                items(AUDIO_LANG_OPTIONS, key = { it.first }) { (code, label) ->
                                    TvPillButton(label, accentColor, selected = state.appearance.preferredAudioLang == code) {
                                        onUpdateAppearance { it.copy(preferredAudioLang = code) }
                                    }
                                }
                            }
                        }
                    }
                    item {
                        SettingsCard("Audio Language & Loudness") {
                            LazyRow(
                                contentPadding = PaddingValues(horizontal = 6.dp, vertical = 6.dp),
                                horizontalArrangement = Arrangement.spacedBy(8.dp),
                            ) {
                                item {
                                    TvPillButton(
                                        label = "Only Show Preferred: ${if (state.appearance.onlyShowPreferredAudio) "ON" else "OFF"}",
                                        accentColor = accentColor,
                                        selected = state.appearance.onlyShowPreferredAudio,
                                    ) { onUpdateAppearance { it.copy(onlyShowPreferredAudio = !it.onlyShowPreferredAudio) } }
                                }
                                item {
                                    TvPillButton(
                                        label = "Keep Original Language: ${if (state.appearance.includeOriginalAudio) "ON" else "OFF"}",
                                        accentColor = accentColor,
                                        selected = state.appearance.includeOriginalAudio,
                                    ) { onUpdateAppearance { it.copy(includeOriginalAudio = !it.includeOriginalAudio) } }
                                }
                            }
                            Spacer(Modifier.height(10.dp))
                            Text("Volume Amplifier (Audio Boost · Default +10 dB)", color = CitadelColors.TextSecondary, fontSize = 11.sp, fontWeight = FontWeight.SemiBold)
                            Spacer(Modifier.height(6.dp))
                            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                listOf(0 to "Off", 4 to "+4 dB", 6 to "+6 dB", 10 to "+10 dB", 14 to "+14 dB").forEach { (db, label) ->
                                    TvPillButton(label, accentColor, selected = state.appearance.audioBoostDb == db) {
                                        onUpdateAppearance { it.copy(audioBoostDb = db) }
                                    }
                                }
                            }
                        }
                    }
                    item {
                        SettingsCard("Stream Selection & Auto-Skip") {
                            LazyRow(
                                contentPadding = PaddingValues(horizontal = 6.dp, vertical = 6.dp),
                                horizontalArrangement = Arrangement.spacedBy(8.dp),
                            ) {
                                item {
                                    TvPillButton(
                                        label = "Auto-Play Best Stream: ${if (state.appearance.autoPlayBestStream) "ON" else "OFF"}",
                                        accentColor = accentColor,
                                        selected = state.appearance.autoPlayBestStream,
                                    ) { onUpdateAppearance { it.copy(autoPlayBestStream = !it.autoPlayBestStream) } }
                                }
                                item {
                                    TvPillButton(
                                        label = "Auto-Play Next Episode: ${if (state.appearance.autoPlayNextEpisode) "ON" else "OFF"}",
                                        accentColor = accentColor,
                                        selected = state.appearance.autoPlayNextEpisode,
                                    ) { onUpdateAppearance { it.copy(autoPlayNextEpisode = !it.autoPlayNextEpisode) } }
                                }
                                item {
                                    TvPillButton(
                                        label = "Auto-Skip Intro: ${if (state.appearance.autoSkipIntro) "ON" else "OFF"}",
                                        accentColor = accentColor,
                                        selected = state.appearance.autoSkipIntro,
                                    ) { onUpdateAppearance { it.copy(autoSkipIntro = !it.autoSkipIntro) } }
                                }
                                item {
                                    TvPillButton(
                                        label = "Auto-Skip Outro: ${if (state.appearance.autoSkipOutro) "ON" else "OFF"}",
                                        accentColor = accentColor,
                                        selected = state.appearance.autoSkipOutro,
                                    ) { onUpdateAppearance { it.copy(autoSkipOutro = !it.autoSkipOutro) } }
                                }
                                item {
                                    TvPillButton(
                                        label = "WeTube SponsorBlock: ${if (state.appearance.wetubeSponsorBlock) "ON" else "OFF"}",
                                        accentColor = accentColor,
                                        selected = state.appearance.wetubeSponsorBlock,
                                    ) { onUpdateAppearance { it.copy(wetubeSponsorBlock = !it.wetubeSponsorBlock) } }
                                }
                            }
                        }
                    }
                }

                "subtitles" -> {
                    item {
                        val effectiveBgPct = if (state.appearance.subtitleBgStyle == "none") {
                            0
                        } else {
                            state.appearance.subtitleBgOpacityPct.coerceIn(0, 100)
                        }
                        val previewFg = runCatching { Color(android.graphics.Color.parseColor(state.appearance.subtitleTextColor)) }.getOrDefault(Color.White)
                        val previewBg = if (effectiveBgPct <= 0) {
                            Color.Transparent
                        } else {
                            val base = runCatching { Color(android.graphics.Color.parseColor(state.appearance.subtitleBgColor)) }.getOrDefault(Color.Black)
                            base.copy(alpha = (effectiveBgPct / 100f).coerceIn(0f, 1f))
                        }
                        val previewSp = when (state.appearance.subtitleSize) {
                            "xs" -> 12.sp
                            "sm" -> 14.sp
                            "lg" -> 20.sp
                            "xl" -> 24.sp
                            "xxl" -> 28.sp
                            else -> 17.sp
                        }
                        SettingsCard("Live Subtitle Preview (Opacity: $effectiveBgPct%)") {
                            Box(
                                contentAlignment = Alignment.Center,
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .height(78.dp)
                                    .clip(RoundedCornerShape(12.dp))
                                    .background(Color(0xFF0A0A10))
                                    .border(1.dp, CitadelColors.Border, RoundedCornerShape(12.dp))
                                    .padding(horizontal = 12.dp),
                            ) {
                                Text(
                                    text = "“The signal came from beneath the fjord.”",
                                    color = previewFg,
                                    fontSize = previewSp,
                                    fontWeight = FontWeight.SemiBold,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis,
                                    modifier = Modifier
                                        .clip(if (state.appearance.subtitleBgStyle == "pill") CircleShape else RoundedCornerShape(8.dp))
                                        .background(previewBg)
                                        .padding(horizontal = 14.dp, vertical = 6.dp),
                                )
                            }
                        }
                    }
                    item {
                        SettingsCard("Subtitle Defaults & Filtering") {
                            LazyRow(
                                contentPadding = PaddingValues(horizontal = 6.dp, vertical = 6.dp),
                                horizontalArrangement = Arrangement.spacedBy(8.dp),
                            ) {
                                item {
                                    TvPillButton(
                                        label = "Auto-Enable Subs: ${if (state.appearance.subtitlesEnabledByDefault) "ON" else "OFF"}",
                                        accentColor = accentColor,
                                        selected = state.appearance.subtitlesEnabledByDefault,
                                    ) { onUpdateAppearance { it.copy(subtitlesEnabledByDefault = !it.subtitlesEnabledByDefault) } }
                                }
                                item {
                                    TvPillButton(
                                        label = "Only Show Preferred: ${if (state.appearance.onlyShowPreferredSubs) "ON" else "OFF"}",
                                        accentColor = accentColor,
                                        selected = state.appearance.onlyShowPreferredSubs,
                                    ) { onUpdateAppearance { it.copy(onlyShowPreferredSubs = !it.onlyShowPreferredSubs) } }
                                }
                            }
                        }
                    }
                    item {
                        SettingsCard("Preferred Subtitle Language") {
                            LazyRow(
                                contentPadding = PaddingValues(horizontal = 6.dp, vertical = 6.dp),
                                horizontalArrangement = Arrangement.spacedBy(8.dp),
                            ) {
                                items(SUB_LANG_OPTIONS, key = { it.first }) { (code, label) ->
                                    TvPillButton(label, accentColor, selected = state.appearance.preferredSubLang == code) {
                                        onUpdateAppearance { it.copy(preferredSubLang = code) }
                                    }
                                }
                            }
                        }
                    }
                    item {
                        SettingsCard("Anime Subtitle Source") {
                            Text(
                                "Auto-select subtitles from this external source on anime titles instead of embedded MKV subs (falls back to embedded only if unavailable).",
                                color = CitadelColors.TextSecondary,
                                fontSize = 11.5.sp,
                                lineHeight = 16.sp,
                            )
                            Spacer(Modifier.height(6.dp))
                            LazyRow(
                                contentPadding = PaddingValues(horizontal = 6.dp, vertical = 6.dp),
                                horizontalArrangement = Arrangement.spacedBy(8.dp),
                            ) {
                                items(
                                    listOf(
                                        "animetosho" to "AnimeTosho (Recommended)",
                                        "subsense" to "SubSense (Best Match)",
                                        "subdl" to "SubDL",
                                        "opensubtitles" to "OpenSubtitles",
                                        "embedded" to "Embedded (Default)",
                                    ),
                                    key = { "anime-sub-src-${it.first}" },
                                ) { (code, label) ->
                                    TvPillButton(
                                        label = label,
                                        accentColor = accentColor,
                                        selected = state.appearance.animeSubtitleSource.equals(code, ignoreCase = true),
                                    ) {
                                        onUpdateAppearance { it.copy(animeSubtitleSource = code) }
                                    }
                                }
                            }
                        }
                    }
                    item {
                        SettingsCard("Text Size") {
                            LazyRow(
                                contentPadding = PaddingValues(horizontal = 4.dp, vertical = 4.dp),
                                horizontalArrangement = Arrangement.spacedBy(8.dp),
                            ) {
                                items(
                                    listOf("xs" to "XS", "sm" to "S", "md" to "M", "lg" to "L", "xl" to "XL", "xxl" to "XXL"),
                                    key = { "sub-sz-${it.first}" },
                                ) { (id, label) ->
                                    TvPillButton(label, accentColor, selected = state.appearance.subtitleSize == id) {
                                        onUpdateAppearance { it.copy(subtitleSize = id) }
                                    }
                                }
                            }
                        }
                    }
                    item {
                        SettingsCard("Text Color & Font") {
                            LazyRow(
                                contentPadding = PaddingValues(horizontal = 6.dp, vertical = 6.dp),
                                horizontalArrangement = Arrangement.spacedBy(8.dp),
                            ) {
                                items(
                                    listOf(
                                        "#ffffff" to "White",
                                        "#fde047" to "Yellow",
                                        "#fbbf24" to "Amber",
                                        "#67e8f9" to "Cyan",
                                        "#86efac" to "Mint",
                                        "#f9a8d4" to "Rose",
                                        "#d4d4d8" to "Silver",
                                    ),
                                ) { (hex, label) ->
                                    val c = runCatching { Color(android.graphics.Color.parseColor(hex)) }.getOrDefault(accentColor)
                                    TvPillButton(label, c, selected = state.appearance.subtitleTextColor == hex) {
                                        onUpdateAppearance { it.copy(subtitleTextColor = hex) }
                                    }
                                }
                            }
                            Spacer(Modifier.height(10.dp))
                            LazyRow(
                                contentPadding = PaddingValues(horizontal = 6.dp, vertical = 6.dp),
                                horizontalArrangement = Arrangement.spacedBy(8.dp),
                            ) {
                                items(
                                    listOf(
                                        "sans" to "Sans",
                                        "rounded" to "Rounded",
                                        "serif" to "Serif",
                                        "condensed" to "Condensed",
                                        "mono" to "Mono",
                                    ),
                                ) { (id, label) ->
                                    TvPillButton(label, accentColor, selected = state.appearance.subtitleFont == id) {
                                        onUpdateAppearance { it.copy(subtitleFont = id) }
                                    }
                                }
                            }
                        }
                    }
                    item {
                        val effectiveBgPct = if (state.appearance.subtitleBgStyle == "none") {
                            0
                        } else {
                            state.appearance.subtitleBgOpacityPct.coerceIn(0, 100)
                        }
                        var opacitySliderFocused by remember { mutableStateOf(false) }
                        val bgColorPresets = listOf(
                            "#000000" to "Black",
                            "#18181b" to "Charcoal",
                            "#334155" to "Slate",
                            "#0f172a" to "Navy",
                            "#1e1b4b" to "Indigo",
                            "#052e16" to "Forest",
                            "#450a0a" to "Burgundy",
                            "#292524" to "Espresso",
                            "#ffffff" to "White",
                        )
                        fun setOpacity(nextPct: Int) {
                            val clamped = nextPct.coerceIn(0, 100)
                            onUpdateAppearance {
                                it.copy(
                                    subtitleBgOpacityPct = clamped,
                                    subtitleBgStyle = when {
                                        clamped == 0 -> "none"
                                        it.subtitleBgStyle == "none" -> "semi"
                                        else -> it.subtitleBgStyle
                                    },
                                )
                            }
                        }

                        SettingsCard("Background Style, Color, Opacity & Edge") {
                            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                listOf(
                                    Triple("none", "None", 0),
                                    Triple("semi", "Semi", 62),
                                    Triple("pill", "Pill", 78),
                                    Triple("solid", "Solid", 94),
                                ).forEach { (id, label, pct) ->
                                    TvPillButton(label, accentColor, selected = state.appearance.subtitleBgStyle == id) {
                                        onUpdateAppearance { it.copy(subtitleBgStyle = id, subtitleBgOpacityPct = pct) }
                                    }
                                }
                            }
                            Spacer(Modifier.height(12.dp))
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                Text(
                                    "Background Opacity: $effectiveBgPct%",
                                    color = if (opacitySliderFocused) accentColor else Color.White,
                                    fontSize = 12.sp,
                                    fontWeight = FontWeight.SemiBold,
                                )
                                Text(
                                    if (opacitySliderFocused) "Use Left / Right on remote" else "Focus slider & press Left / Right",
                                    color = CitadelColors.TextMuted,
                                    fontSize = 10.5.sp,
                                )
                            }
                            Spacer(Modifier.height(6.dp))
                            Box(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .clip(RoundedCornerShape(10.dp))
                                    .background(if (opacitySliderFocused) Color(0x28FFFFFF) else Color(0x14FFFFFF))
                                    .border(
                                        width = if (opacitySliderFocused) 1.5.dp else 1.dp,
                                        color = if (opacitySliderFocused) accentColor else Color.White.copy(alpha = 0.14f),
                                        shape = RoundedCornerShape(10.dp),
                                    )
                                    .onFocusChanged { opacitySliderFocused = it.isFocused }
                                    .onPreviewKeyEvent { evt ->
                                        if (evt.type == KeyEventType.KeyDown && opacitySliderFocused) {
                                            when (evt.nativeKeyEvent.keyCode) {
                                                AndroidKeyEvent.KEYCODE_DPAD_LEFT -> {
                                                    setOpacity(effectiveBgPct - 5)
                                                    return@onPreviewKeyEvent true
                                                }
                                                AndroidKeyEvent.KEYCODE_DPAD_RIGHT -> {
                                                    setOpacity(effectiveBgPct + 5)
                                                    return@onPreviewKeyEvent true
                                                }
                                            }
                                        }
                                        false
                                    }
                                    .focusable()
                                    .padding(horizontal = 10.dp, vertical = 10.dp),
                            ) {
                                LinearProgressIndicator(
                                    progress = { (effectiveBgPct / 100f).coerceIn(0f, 1f) },
                                    color = accentColor,
                                    trackColor = Color.White.copy(alpha = 0.18f),
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .height(7.dp)
                                        .clip(CircleShape),
                                )
                            }
                            Spacer(Modifier.height(8.dp))
                            LazyRow(
                                contentPadding = PaddingValues(horizontal = 4.dp, vertical = 4.dp),
                                horizontalArrangement = Arrangement.spacedBy(6.dp),
                            ) {
                                item { TvPillButton("-10%", accentColor, compact = true) { setOpacity(effectiveBgPct - 10) } }
                                item { TvPillButton("-5%", accentColor, compact = true) { setOpacity(effectiveBgPct - 5) } }
                                item { TvPillButton("+5%", accentColor, compact = true) { setOpacity(effectiveBgPct + 5) } }
                                item { TvPillButton("+10%", accentColor, compact = true) { setOpacity(effectiveBgPct + 10) } }
                                items(listOf(0, 25, 50, 75, 100), key = { "op-$it" }) { pct ->
                                    TvPillButton(
                                        "$pct%",
                                        accentColor,
                                        selected = effectiveBgPct == pct,
                                        compact = true,
                                    ) { setOpacity(pct) }
                                }
                            }
                            Spacer(Modifier.height(10.dp))
                            Text(
                                "Background Color",
                                color = Color.White,
                                fontSize = 12.sp,
                                fontWeight = FontWeight.SemiBold,
                            )
                            Spacer(Modifier.height(6.dp))
                            LazyRow(
                                contentPadding = PaddingValues(horizontal = 4.dp, vertical = 4.dp),
                                horizontalArrangement = Arrangement.spacedBy(8.dp),
                            ) {
                                items(bgColorPresets, key = { it.first }) { (hex, label) ->
                                    val c = runCatching { Color(android.graphics.Color.parseColor(hex)) }.getOrDefault(accentColor)
                                    TvPillButton(
                                        label,
                                        if (hex.equals("#000000", true)) accentColor else c,
                                        selected = state.appearance.subtitleBgColor.equals(hex, true),
                                        compact = true,
                                    ) {
                                        onUpdateAppearance {
                                            it.copy(
                                                subtitleBgColor = hex,
                                                subtitleBgOpacityPct = if (it.subtitleBgStyle == "none" || it.subtitleBgOpacityPct <= 0) 62 else it.subtitleBgOpacityPct,
                                                subtitleBgStyle = if (it.subtitleBgStyle == "none") "semi" else it.subtitleBgStyle,
                                            )
                                        }
                                    }
                                }
                            }
                            Spacer(Modifier.height(8.dp))
                            LazyRow(
                                contentPadding = PaddingValues(horizontal = 6.dp, vertical = 6.dp),
                                horizontalArrangement = Arrangement.spacedBy(8.dp),
                            ) {
                                items(listOf("shadow" to "Shadow", "outline" to "Outline", "none" to "No Edge"), key = { it.first }) { (id, label) ->
                                    TvPillButton(label, accentColor, selected = state.appearance.subtitleEdge == id) {
                                        onUpdateAppearance { it.copy(subtitleEdge = id) }
                                    }
                                }
                            }
                        }
                    }
                }

                "protection" -> {
                    item {
                        SettingsCard("Spoiler Protection") {
                            LazyRow(
                                contentPadding = PaddingValues(horizontal = 6.dp, vertical = 6.dp),
                                horizontalArrangement = Arrangement.spacedBy(8.dp),
                            ) {
                                item(key = "blur_unwatched") {
                                    TvPillButton(
                                        label = "Blur Unwatched Thumbnails: ${if (state.appearance.blurUnwatchedEpisodes) "ON" else "OFF"}",
                                        accentColor = accentColor,
                                        selected = state.appearance.blurUnwatchedEpisodes,
                                        compact = true,
                                    ) { onUpdateAppearance { it.copy(blurUnwatchedEpisodes = !it.blurUnwatchedEpisodes) } }
                                }
                                item(key = "hide_desc") {
                                    TvPillButton(
                                        label = "Hide Descriptions: ${if (state.appearance.hideUnwatchedDescriptions) "ON" else "OFF"}",
                                        accentColor = accentColor,
                                        selected = state.appearance.hideUnwatchedDescriptions,
                                        compact = true,
                                    ) { onUpdateAppearance { it.copy(hideUnwatchedDescriptions = !it.hideUnwatchedDescriptions) } }
                                }
                            }
                        }
                    }
                    item {
                        SettingsCard("Kids Safety") {
                            LazyRow(
                                contentPadding = PaddingValues(horizontal = 6.dp, vertical = 6.dp),
                                horizontalArrangement = Arrangement.spacedBy(8.dp),
                            ) {
                                item(key = "kids_mode") {
                                    TvPillButton(
                                        label = "Kids Mode: ${if (state.appearance.kidsModeOverride) "ON" else "OFF"}",
                                        accentColor = CitadelColors.Sky,
                                        selected = state.appearance.kidsModeOverride,
                                        compact = true,
                                    ) { onUpdateAppearance { it.copy(kidsModeOverride = !it.kidsModeOverride) } }
                                }
                                item(key = "wetube_kids") {
                                    TvPillButton(
                                        label = "WeTube Kids Mode: ${if (state.appearance.wetubeKidsMode) "ON" else "OFF"}",
                                        accentColor = CitadelColors.Sky,
                                        selected = state.appearance.wetubeKidsMode,
                                        compact = true,
                                    ) { onUpdateAppearance { it.copy(wetubeKidsMode = !it.wetubeKidsMode) } }
                                }
                            }
                        }
                    }
                    item {
                        SettingsCard("Maintenance") {
                            LazyRow(
                                contentPadding = PaddingValues(horizontal = 6.dp, vertical = 6.dp),
                                horizontalArrangement = Arrangement.spacedBy(8.dp),
                            ) {
                                item(key = "clear_cw") {
                                    TvPillButton(
                                        label = "Clear Continue Watching History",
                                        icon = Icons.Rounded.Delete,
                                        accentColor = CitadelColors.Rose,
                                        compact = true,
                                        onClick = onClearWatchHistory,
                                    )
                                }
                                item(key = "clear_cache") {
                                    TvPillButton(
                                        label = "Clear Local Catalog Cache",
                                        icon = Icons.Rounded.Refresh,
                                        accentColor = CitadelColors.Amber,
                                        compact = true,
                                        onClick = onClearCache,
                                    )
                                }
                            }
                        }
                    }
                }

                "sports" -> {
                    item {
                        SettingsCard("Favorite Sports (Shown First in Sports Hub)") {
                            LazyRow(
                                contentPadding = PaddingValues(horizontal = 6.dp, vertical = 6.dp),
                                horizontalArrangement = Arrangement.spacedBy(8.dp),
                            ) {
                                items(SPORT_OPTIONS, key = { it.first }) { (id, label) ->
                                    val fav = id in state.favoriteSports
                                    TvPillButton(
                                        label = "${if (fav) "★ " else "☆ "}$label",
                                        accentColor = Color(0xFFFBBF24),
                                        selected = fav,
                                    ) { onToggleFavoriteSport(id) }
                                }
                            }
                        }
                    }
                    item {
                        SettingsCard("Stream Filtering") {
                            TvPillButton(
                                label = "Auto-Hide Invalid Links: ${if (state.appearance.autoHideInvalidSportsLinks) "ON" else "OFF"}",
                                accentColor = accentColor,
                                selected = state.appearance.autoHideInvalidSportsLinks,
                            ) { onUpdateAppearance { it.copy(autoHideInvalidSportsLinks = !it.autoHideInvalidSportsLinks) } }
                        }
                    }
                }

                "about" -> {
                    item {
                        SettingsCard("Citadel TV — Native Android TV Edition") {
                            Text(
                                "Version v${BuildConfig.VERSION_NAME} (build ${BuildConfig.VERSION_CODE})",
                                color = Color.White,
                                fontWeight = FontWeight.Bold,
                                fontSize = 14.sp,
                            )
                            Spacer(Modifier.height(4.dp))
                            Text(
                                "Engine: Kotlin + Jetpack Compose + Media3 ExoPlayer 1.3.1 (Jellyfin FFmpeg Audio)",
                                color = CitadelColors.TextSecondary,
                                fontSize = 12.sp,
                            )
                            Spacer(Modifier.height(4.dp))
                            Text(
                                "Worker: ${state.byok.customWorkerUrl.ifBlank { "Not paired yet" }}",
                                color = CitadelColors.TextSecondary,
                                fontSize = 12.sp,
                            )
                            Spacer(Modifier.height(14.dp))
                            LazyRow(
                                contentPadding = PaddingValues(horizontal = 6.dp, vertical = 6.dp),
                                horizontalArrangement = Arrangement.spacedBy(8.dp),
                            ) {
                                item(key = "check_updates") {
                                    TvPillButton("Check for Updates", accentColor, icon = Icons.Rounded.Refresh, compact = true, onClick = onCheckUpdates)
                                }
                                if (state.updateAvailable && state.updateLatest != null) {
                                    item(key = "install_update") {
                                        TvPillButton(
                                            "Install v${state.updateLatest.version}",
                                            CitadelColors.Emerald,
                                            icon = Icons.Rounded.Download,
                                            selected = true,
                                            compact = true,
                                            onClick = onInstallUpdate,
                                        )
                                    }
                                }
                                item(key = "pair_qr") {
                                    TvPillButton("Pair with Phone QR", accentColor, icon = Icons.Rounded.QrCode2, compact = true, onClick = onOpenQrSetup)
                                }
                            }
                            if (state.updateProgress in 1..99) {
                                Spacer(Modifier.height(12.dp))
                                LinearProgressIndicator(
                                    progress = { state.updateProgress / 100f },
                                    color = CitadelColors.Emerald,
                                    trackColor = Color(0xFF27272A),
                                    modifier = Modifier.fillMaxWidth().height(6.dp).clip(CircleShape),
                                )
                            }
                            state.updateStatus?.let {
                                Spacer(Modifier.height(8.dp))
                                Text(it, color = CitadelColors.Emerald, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun KeyStatusRow(label: String, configured: Boolean) {
    Row(
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically,
        modifier = Modifier
            .fillMaxWidth()
            .padding(vertical = 4.dp)
            .clip(RoundedCornerShape(10.dp))
            .background(Color(0xFF0E0E13))
            .border(1.dp, CitadelColors.Border, RoundedCornerShape(10.dp))
            .padding(horizontal = 14.dp, vertical = 8.dp),
    ) {
        Text(label, color = Color.White, fontSize = 12.sp, fontWeight = FontWeight.Medium)
        Text(
            if (configured) "Configured" else "Not set",
            color = if (configured) CitadelColors.Emerald else CitadelColors.TextMuted,
            fontSize = 11.sp,
            fontWeight = FontWeight.Bold,
        )
    }
}

@Composable
private fun SettingsCard(title: String, content: @Composable () -> Unit) {
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(18.dp))
            .background(CitadelColors.Surface)
            .padding(18.dp),
    ) {
        Text(title, color = Color.White, fontWeight = FontWeight.Bold, fontSize = 15.sp)
        Spacer(Modifier.height(10.dp))
        content()
    }
}
