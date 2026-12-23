package com.normandytv.app.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Download
import androidx.compose.material.icons.rounded.QrCode2
import androidx.compose.material.icons.rounded.Refresh
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.normandytv.app.BuildConfig
import com.normandytv.app.data.AppearancePrefs
import com.normandytv.app.ui.AppUiState
import com.normandytv.app.ui.theme.CitadelColors
import com.normandytv.app.ui.theme.TvPillButton

private val ACCENT_OPTIONS = listOf("white", "gold", "blue", "emerald", "crimson", "amber", "violet", "cyan", "coral")
private val SCALE_OPTIONS = listOf("xs", "sm", "md", "lg", "xl")

@Composable
fun SettingsScreen(
    state: AppUiState,
    accentColor: Color,
    onUpdateAppearance: ((AppearancePrefs) -> AppearancePrefs) -> Unit,
    onToggleAddon: (String) -> Unit,
    onOpenQrSetup: () -> Unit,
    onCheckUpdates: () -> Unit,
    onInstallUpdate: () -> Unit,
) {
    var section by remember { mutableStateOf("appearance") }
    val sections = listOf(
        "appearance" to "Appearance",
        "playback" to "Playback & Spoilers",
        "addons" to "Add-ons (${state.addons.size})",
        "about" to "About & Updates",
    )

    Row(
        horizontalArrangement = Arrangement.spacedBy(20.dp),
        modifier = Modifier
            .fillMaxSize()
            .padding(start = 82.dp, end = 28.dp, top = 24.dp, bottom = 24.dp),
    ) {
        Column(verticalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.width(200.dp)) {
            Text("Settings", color = Color.White, fontSize = 24.sp, fontWeight = FontWeight.Black)
            Spacer(Modifier.height(6.dp))
            sections.forEach { (id, label) ->
                TvPillButton(label, accentColor, selected = section == id, modifier = Modifier.fillMaxWidth()) {
                    section = id
                }
            }
        }

        LazyColumn(
            verticalArrangement = Arrangement.spacedBy(16.dp),
            contentPadding = PaddingValues(bottom = 24.dp),
            modifier = Modifier.weight(1f).fillMaxHeight(),
        ) {
            when (section) {
                "appearance" -> {
                    item {
                        SettingsCard("Accent Theme") {
                            LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                items(ACCENT_OPTIONS) { a ->
                                    TvPillButton(a.replaceFirstChar { it.uppercase() }, accentColor, selected = state.appearance.accentTheme == a) {
                                        onUpdateAppearance { it.copy(accentTheme = a) }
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
                        SettingsCard("Kids Mode") {
                            TvPillButton(
                                label = if (state.appearance.kidsModeOverride) "Kids Mode: ON" else "Kids Mode: OFF",
                                accentColor = CitadelColors.Sky,
                                selected = state.appearance.kidsModeOverride,
                            ) { onUpdateAppearance { it.copy(kidsModeOverride = !it.kidsModeOverride) } }
                        }
                    }
                }
                "playback" -> {
                    item {
                        SettingsCard("Spoiler Protection") {
                            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                                TvPillButton(
                                    label = "Blur Unwatched Thumbnails: ${if (state.appearance.blurUnwatchedEpisodes) "ON" else "OFF"}",
                                    accentColor = accentColor,
                                    selected = state.appearance.blurUnwatchedEpisodes,
                                ) { onUpdateAppearance { it.copy(blurUnwatchedEpisodes = !it.blurUnwatchedEpisodes) } }
                                TvPillButton(
                                    label = "Hide Descriptions: ${if (state.appearance.hideUnwatchedDescriptions) "ON" else "OFF"}",
                                    accentColor = accentColor,
                                    selected = state.appearance.hideUnwatchedDescriptions,
                                ) { onUpdateAppearance { it.copy(hideUnwatchedDescriptions = !it.hideUnwatchedDescriptions) } }
                            }
                        }
                    }
                    item {
                        SettingsCard("SponsorBlock (WeTube)") {
                            TvPillButton(
                                label = "Auto-Skip Sponsors: ${if (state.appearance.wetubeSponsorBlock) "ON" else "OFF"}",
                                accentColor = accentColor,
                                selected = state.appearance.wetubeSponsorBlock,
                            ) { onUpdateAppearance { it.copy(wetubeSponsorBlock = !it.wetubeSponsorBlock) } }
                        }
                    }
                }
                "addons" -> {
                    item {
                        SettingsCard("Installed Add-ons (Synced from Cloud)") {
                            if (state.addons.isEmpty()) {
                                Text("No add-ons loaded yet. Sync from Cloud in Profiles.", color = CitadelColors.TextSecondary, fontSize = 12.sp)
                            } else {
                                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                                    state.addons.forEach { a ->
                                        TvPillButton(
                                            label = "${if (a.enabled) "✓ " else "✕ "}${a.name} (${a.kind})",
                                            selected = a.enabled,
                                            accentColor = accentColor,
                                            modifier = Modifier.fillMaxWidth(),
                                        ) { onToggleAddon(a.id) }
                                    }
                                }
                            }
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
                            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                                TvPillButton("Check for Updates", accentColor, icon = Icons.Rounded.Refresh, onClick = onCheckUpdates)
                                if (state.updateAvailable && state.updateLatest != null) {
                                    TvPillButton(
                                        "Install v${state.updateLatest.version}",
                                        CitadelColors.Emerald,
                                        icon = Icons.Rounded.Download,
                                        selected = true,
                                        onClick = onInstallUpdate,
                                    )
                                }
                                TvPillButton("Pair with Phone QR", accentColor, icon = Icons.Rounded.QrCode2, onClick = onOpenQrSetup)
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
