package com.normandytv.app

import android.graphics.Bitmap
import android.os.Bundle
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.compose.setContent
import androidx.activity.viewModels
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.focusGroup
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.grid.rememberLazyGridState
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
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
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import coil.Coil
import coil.ImageLoader
import coil.disk.DiskCache
import coil.memory.MemoryCache
import com.normandytv.app.data.MediaItem
import com.normandytv.app.player.CitadelPlayerScreen
import com.normandytv.app.player.SportsMultiViewScreen
import com.normandytv.app.ui.AppTab
import com.normandytv.app.ui.AppViewModel
import com.normandytv.app.ui.components.NavRail
import com.normandytv.app.ui.screens.ActorDetailScreen
import com.normandytv.app.ui.screens.HomeScreen
import com.normandytv.app.ui.screens.LiveTvScreen
import com.normandytv.app.ui.screens.ProfilesScreen
import com.normandytv.app.ui.screens.SearchScreen
import com.normandytv.app.ui.screens.SettingsScreen
import com.normandytv.app.ui.screens.SportsMatchHubOverlay
import com.normandytv.app.ui.screens.SportsScreen
import com.normandytv.app.ui.screens.TitleDetailScreen
import com.normandytv.app.ui.screens.TvQrSetupDialog
import com.normandytv.app.ui.screens.WatchlistScreen
import com.normandytv.app.ui.screens.WeTubeScreen
import com.normandytv.app.ui.theme.CitadelColors
import com.normandytv.app.ui.theme.CitadelTvTheme
import com.normandytv.app.ui.theme.TvPillButton
import com.normandytv.app.ui.theme.accentColorFor
import kotlinx.coroutines.delay

class MainActivity : ComponentActivity() {
    private val vm: AppViewModel by viewModels()
    private var lastBackMs = 0L

    override fun onResume() {
        super.onResume()
        vm.onAppForegrounded()
    }

    override fun onPause() {
        super.onPause()
        vm.onAppBackgrounded()
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        // Record any uncaught exception to filesDir/last_crash.txt before handing off to Android's default handler.
        val crashFile = filesDir.resolve("last_crash.txt")
        val previousHandler = Thread.getDefaultUncaughtExceptionHandler()
        Thread.setDefaultUncaughtExceptionHandler { thread, throwable ->
            runCatching {
                val trace = throwable.stackTrace.take(16).joinToString("\n") { "  at $it" }
                val cause = throwable.cause?.let { c -> "\nCaused by: ${c.javaClass.name}: ${c.message}" }.orEmpty()
                crashFile.writeText(
                    "${throwable.javaClass.simpleName}: ${throwable.message.orEmpty()}$cause\nThread: ${thread.name}\n$trace",
                )
            }
            previousHandler?.uncaughtException(thread, throwable)
        }

        // Configure TV-friendly Coil cache (RGB_565 + 15% heap cap so 4K ExoPlayer buffers have ample RAM headroom).
        Coil.setImageLoader(
            ImageLoader.Builder(this)
                .bitmapConfig(Bitmap.Config.RGB_565)
                .memoryCache {
                    MemoryCache.Builder(this).maxSizePercent(0.15).build()
                }
                .diskCache {
                    DiskCache.Builder()
                        .directory(cacheDir.resolve("coil_images"))
                        .maxSizeBytes(96L * 1024L * 1024L)
                        .build()
                }
                .crossfade(false)
                .build(),
        )

        // Surface any recorded crash summary briefly on next launch so device-specific issues are immediately visible.
        runCatching {
            if (crashFile.exists()) {
                val summary = crashFile.readLines().take(2).joinToString(" | ").take(200)
                crashFile.delete()
                if (summary.isNotBlank()) {
                    Toast.makeText(this, "Recovered from crash: $summary", Toast.LENGTH_LONG).show()
                }
            }
        }

        WindowCompat.setDecorFitsSystemWindows(window, false)
        val controller = WindowInsetsControllerCompat(window, window.decorView)
        controller.systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
        controller.hide(WindowInsetsCompat.Type.systemBars())

        onBackPressedDispatcher.addCallback(
            this,
            object : OnBackPressedCallback(true) {
                override fun handleOnBackPressed() {
                    if (vm.handleBack()) {
                        lastBackMs = 0L
                        return
                    }
                    val now = System.currentTimeMillis()
                    if (now - lastBackMs < 2000L) {
                        finish()
                    } else {
                        lastBackMs = now
                        Toast.makeText(this@MainActivity, "Press Back again to exit Citadel TV", Toast.LENGTH_SHORT).show()
                    }
                }
            },
        )

        setContent {
            val state by vm.state.collectAsState()
            val accent = accentColorFor(state.appearance.accentTheme)

            LaunchedEffect(state.statusBanner) {
                if (state.statusBanner != null) {
                    delay(3200L)
                    vm.clearBanner()
                }
            }

            LaunchedEffect(state.workerConfigured) {
                if (!state.workerConfigured) {
                    vm.maybeAutoOpenSetupQr()
                }
            }

            CitadelTvTheme(state.appearance.accentTheme) {
                val homeListState = rememberLazyListState()
                val homeShelfStates = remember { mutableMapOf<String, LazyListState>() }
                var lastOpenedHomeCardKey by remember { mutableStateOf<String?>(null) }
                val sportsGridState = rememberLazyGridState()
                var lastOpenedMatchKey by remember { mutableStateOf<String?>(null) }
                var prevHomeProfileId by remember { mutableStateOf(state.activeProfileId) }
                var prevHomeGenre by remember { mutableStateOf(state.activeGenre) }
                LaunchedEffect(state.activeProfileId, state.activeGenre) {
                    if (prevHomeProfileId != state.activeProfileId || prevHomeGenre != state.activeGenre) {
                        prevHomeProfileId = state.activeProfileId
                        prevHomeGenre = state.activeGenre
                        lastOpenedHomeCardKey = null
                        homeListState.scrollToItem(0)
                    }
                }

                Box(Modifier.fillMaxSize().background(CitadelColors.Background)) {
                    val activePlayback = state.activePlayback
                    val actorOverlayOpen = state.selectedActor != null || state.actorLoading
                    if (activePlayback != null) {
                        key(activePlayback.mediaId, activePlayback.season, activePlayback.episode, activePlayback.url) {
                            CitadelPlayerScreen(
                                request = activePlayback,
                                appearance = state.appearance,
                                accentColor = accent,
                                workerBaseUrl = state.byok.customWorkerUrl,
                                isOverlayActive = actorOverlayOpen,
                                onUpdateAppearance = { vm.updateAppearance(it) },
                                onProgressSave = { pos, dur -> vm.saveWatchProgress(activePlayback, pos, dur) },
                                onAnalyzeXRay = { pos, b64 -> vm.runXRay(activePlayback, pos, b64) },
                                onLoadActor = { vm.loadActorForXRay(it) },
                                onOpenFullActorProfile = { id -> vm.openActorFromPlayer(id) },
                                onPrefetchNextEpisode = { vm.prefetchNextEpisode(activePlayback) },
                                onPlayNextEpisode = { vm.playNextEpisode(activePlayback) },
                                onMarkWatched = {
                                    vm.markEpisodeWatched(
                                        activePlayback.mediaId,
                                        activePlayback.imdbId,
                                        activePlayback.season,
                                        activePlayback.episode,
                                    )
                                },
                                onSwitchSource = { stream ->
                                    val match = state.selectedMatch
                                    val title = state.selectedTitle
                                    when {
                                        title != null -> vm.playMedia(title, activePlayback.season, activePlayback.episode, activePlayback.episodeTitle, activePlayback.startPositionSec, stream)
                                        match != null -> vm.playSportsStream(match, stream)
                                        else -> {
                                            val fallback = MediaItem(
                                                id = activePlayback.mediaId,
                                                type = activePlayback.mediaType,
                                                name = activePlayback.title,
                                                poster = activePlayback.poster,
                                                background = activePlayback.backdrop,
                                                imdbId = activePlayback.imdbId,
                                            )
                                            vm.playMedia(fallback, activePlayback.season, activePlayback.episode, activePlayback.episodeTitle, activePlayback.startPositionSec, stream)
                                        }
                                    }
                                },
                                onClose = { vm.handleBack() },
                            )
                        }
                    } else if (state.multiViewOpen && state.multiViewSlots.isNotEmpty()) {
                        SportsMultiViewScreen(
                            slots = state.multiViewSlots,
                            accentColor = accent,
                            onOpenFullscreen = { slot -> vm.openMultiViewSlotFullscreen(slot) },
                            onRemoveSlot = { id -> vm.removeMultiViewSlot(id) },
                            onAddGame = { vm.closeMultiView() },
                            onClearAll = { vm.clearMultiView() },
                            onClose = { vm.closeMultiView() },
                        )
                    } else if (state.selectedTitle != null) {
                        // Full-screen Title Detail without NavRail so clicking any movie/show focuses Play cleanly.
                        TitleDetailScreen(
                            state = state,
                            accentColor = accent,
                            onBack = { vm.handleBack() },
                            onPlay = { item, s, e, epTitle, stream -> vm.playMedia(item, s, e, epTitle, 0, stream) },
                            onToggleWatchlist = { vm.toggleWatchlist(it) },
                            onSelectSeason = { id, s -> vm.loadSeason(id, s) },
                            onOpenActor = { vm.openActor(it) },
                            onOpenTitle = { vm.openTitleDetail(it) },
                            onRateTitle = { item, rating -> vm.rateTitle(item, rating) },
                            onToggleEpisodeWatched = { item, imdb, s, e -> vm.toggleEpisodeWatched(item, imdb, s, e) },
                            onLoadEpisodeStreams = { item, s, e -> vm.loadEpisodeStreams(item, s, e) },
                        )
                    } else if (state.selectedMatch != null) {
                        // Full-screen Sports Match Hub without NavRail so focus cannot jump back to Profile while loading/browsing streams.
                        val match = state.selectedMatch!!
                        SportsMatchHubOverlay(
                            match = match,
                            state = state,
                            accentColor = accent,
                            onBack = { vm.closeSportsMatch() },
                            onPlayStream = { stream, approvedList -> vm.playSportsStream(match, stream, approvedList) },
                            onToggleMultiView = { stream -> vm.toggleMultiViewStream(match, stream) },
                            onOpenMultiView = { vm.openMultiView() },
                        )
                    } else {
                        // True side-by-side Row so Left/Right D-pad jumps cleanly between NavRail and the page at ANY scroll depth.
                        Row(Modifier.fillMaxSize()) {
                            NavRail(
                                activeTab = state.activeTab,
                                profile = state.activeProfile,
                                accentColor = accent,
                                showSports = state.appearance.showSportsTab,
                                showWetube = state.appearance.showWetubeTab,
                                onSelect = { vm.setTab(it) },
                            )

                            Box(
                                modifier = Modifier
                                    .weight(1f)
                                    .fillMaxHeight()
                                    .focusGroup(),
                            ) {
                                when (state.activeTab) {
                                    AppTab.HOME -> HomeScreen(
                                            state = state,
                                            accentColor = accent,
                                            listState = homeListState,
                                            shelfStates = homeShelfStates,
                                            restoreFocusKey = lastOpenedHomeCardKey,
                                            onCardOpened = { lastOpenedHomeCardKey = it },
                                            onFocusRestored = { lastOpenedHomeCardKey = null },
                                            onOpenDetail = { vm.openTitleDetail(it) },
                                            onPlay = { vm.playMedia(it) },
                                            onToggleWatchlist = { vm.toggleWatchlist(it) },
                                            onPlayHistory = { vm.playContinueWatching(it) },
                                            onOpenCwMenu = { vm.openCwMenu(it) },
                                            onDismissCwMenu = { vm.openCwMenu(null) },
                                            onRemoveCw = { vm.removeWatchHistory(it) },
                                            onClearAllCw = { vm.clearAllWatchHistory() },
                                            onSelectGenre = { vm.selectGenre(it) },
                                            onOpenQrSetup = { vm.openQrDialog(true) },
                                            onRetryHome = { vm.refreshHome(force = true) },
                                            onToggleBoxOpen = { vm.toggleShelfBoxOpen(it) },
                                            onOpenTastePicker = { vm.openTastePicker(true) },
                                            onCloseTastePicker = { vm.openTastePicker(false) },
                                            onRefreshForYou = { vm.refreshForYou(forceRefresh = true) },
                                            onTasteSearchChange = { vm.searchTasteSeeds(it) },
                                            onToggleTasteFavorite = { vm.toggleTasteFavorite(it) },
                                            onDismissForYouShelf = { vm.dismissForYouShelf(it) },
                                            onRestoreForYouShelves = { vm.restoreDismissedForYouShelves() },
                                            onToggleKidsMode = { vm.toggleKidsMode() },
                                            onChangeCardScale = { scale ->
                                                vm.updateAppearance { it.copy(cardScale = scale) }
                                            },
                                        )
                                        AppTab.SEARCH -> SearchScreen(
                                            state = state,
                                            accentColor = accent,
                                            onQueryChange = { vm.runSearch(it) },
                                            onOpenDetail = { vm.openTitleDetail(it) },
                                        )
                                        AppTab.WATCHLIST -> WatchlistScreen(
                                            state = state,
                                            accentColor = accent,
                                            onOpenDetail = { vm.openTitleDetail(it) },
                                            onChangeCardScale = { scale -> vm.updateAppearance { it.copy(cardScale = scale) } },
                                        )
                                        AppTab.LIVE_TV -> LiveTvScreen(
                                            state = state,
                                            accentColor = accent,
                                            onRefresh = { vm.refreshLiveTv() },
                                            onTogglePreset = { vm.toggleLivePreset(it) },
                                            onToggleFavorite = { vm.toggleFavoriteChannel(it) },
                                            onPlayChannel = { vm.playLiveChannel(it) },
                                        )
                                        AppTab.SPORTS -> SportsScreen(
                                            state = state,
                                            accentColor = accent,
                                            gridState = sportsGridState,
                                            restoreFocusKey = lastOpenedMatchKey,
                                            onFocusRestored = { lastOpenedMatchKey = null },
                                            onSelectSport = { vm.refreshSports(it) },
                                            onRefreshSports = { vm.refreshSports(it, force = true) },
                                            onSelectLeagueFilter = { vm.selectSportsLeagueFilter(it) },
                                            onToggleFavoriteSport = { vm.toggleFavoriteSport(it) },
                                            onOpenMatch = { ev ->
                                                lastOpenedMatchKey = "${ev.leagueId}-${ev.id}"
                                                vm.openSportsMatch(ev)
                                            },
                                            onPlayAddonItem = { vm.playSportsAddonItem(it) },
                                            onOpenMultiView = { vm.openMultiView() },
                                            onToggleMultiViewAddonItem = { vm.toggleMultiViewAddonItem(it) },
                                        )
                                        AppTab.WETUBE -> WeTubeScreen(
                                            state = state,
                                            accentColor = accent,
                                            onRefresh = { cat, q -> vm.refreshWeTube(cat, q) },
                                            onToggleKids = {
                                                vm.updateAppearance { it.copy(wetubeKidsMode = !it.wetubeKidsMode) }
                                                vm.refreshWeTube(state.wetubeCategory, null)
                                            },
                                            onPlayVideo = { vm.playWeTubeVideo(it) },
                                        )
                                        AppTab.PROFILES -> ProfilesScreen(
                                            state = state,
                                            accentColor = accent,
                                            onSelectProfile = { vm.selectProfile(it) },
                                            onReorderProfile = { id, delta -> vm.reorderProfile(id, delta) },
                                            onSetDeviceDefault = { vm.setDeviceDefaultProfile(it) },
                                            onOpenQrSetup = { vm.openQrDialog(true) },
                                            onSyncNow = { vm.syncFromCloud() },
                                            onSignOut = { vm.signOutCloud() },
                                        )
                                        AppTab.SETTINGS -> SettingsScreen(
                                            state = state,
                                            accentColor = accent,
                                            onUpdateAppearance = { vm.updateAppearance(it) },
                                            onToggleAddon = { vm.toggleAddon(it) },
                                            onReorderAddon = { id, d -> vm.reorderAddon(id, d) },
                                            onTogglePlaylist = { vm.togglePlaylist(it) },
                                            onToggleCatalogHidden = { vm.toggleCatalogHidden(it) },
                                            onRefreshCatalogs = { vm.refreshHome(force = true) },
                                            onClearCache = { vm.clearLocalCache() },
                                            onClearWatchHistory = { vm.clearAllWatchHistory() },
                                            onTestWorker = { vm.testWorkerConnection() },
                                            onSyncCloud = { vm.syncFromCloud() },
                                            onToggleFavoriteSport = { vm.toggleFavoriteSport(it) },
                                            onOpenQrSetup = { vm.openQrDialog(true) },
                                            onCheckUpdates = { vm.checkForUpdates(silent = false) },
                                            onInstallUpdate = { vm.installLatestUpdate() },
                                        )
                                }
                            }
                        }
                    }

                    // Full-screen Actor Profile overlay renders above paused player or any screen without destroying playback.
                    if (state.selectedActor != null) {
                        ActorDetailScreen(
                            state = state,
                            accentColor = accent,
                            onBack = { vm.handleBack() },
                            onOpenTitle = { vm.openTitleDetail(it) },
                            onOpenActor = { vm.openActor(it) },
                        )
                    } else if (state.actorLoading) {
                        Box(
                            contentAlignment = Alignment.Center,
                            modifier = Modifier.fillMaxSize().background(Color(0xCC09090B)),
                        ) {
                            Column(
                                horizontalAlignment = Alignment.CenterHorizontally,
                                verticalArrangement = Arrangement.spacedBy(12.dp),
                            ) {
                                CircularProgressIndicator(color = accent)
                                Text(
                                    "Loading performer profile...",
                                    color = Color.White,
                                    fontSize = 13.sp,
                                    fontWeight = FontWeight.SemiBold,
                                )
                            }
                        }
                    }

                    if (state.showQrDialog) {
                        TvQrSetupDialog(
                            state = state,
                            vm = vm,
                            accentColor = accent,
                            onClose = { vm.openQrDialog(false) },
                        )
                    }

                    state.streamConnecting?.let { conn ->
                        if (activePlayback == null) {
                            val cancelFocusRequester = remember { FocusRequester() }
                            LaunchedEffect(conn.title) {
                                repeat(4) {
                                    withFrameNanos { }
                                    if (runCatching { cancelFocusRequester.requestFocus() }.isSuccess) return@LaunchedEffect
                                }
                            }
                            Box(
                                contentAlignment = Alignment.Center,
                                modifier = Modifier
                                    .fillMaxSize()
                                    .background(Color(0xDD09090B)),
                            ) {
                                Column(
                                    horizontalAlignment = Alignment.CenterHorizontally,
                                    verticalArrangement = Arrangement.spacedBy(10.dp),
                                    modifier = Modifier
                                        .width(420.dp)
                                        .clip(RoundedCornerShape(22.dp))
                                        .background(Color(0xF512121A))
                                        .border(1.dp, accent.copy(alpha = 0.5f), RoundedCornerShape(22.dp))
                                        .padding(horizontal = 28.dp, vertical = 24.dp),
                                ) {
                                    CircularProgressIndicator(
                                        color = accent,
                                        strokeWidth = 3.dp,
                                        modifier = Modifier.size(38.dp),
                                    )
                                    Text(
                                        conn.title,
                                        color = Color.White,
                                        fontSize = 17.sp,
                                        fontWeight = FontWeight.Bold,
                                        maxLines = 1,
                                        overflow = TextOverflow.Ellipsis,
                                    )
                                    conn.subtitle?.takeIf { it.isNotBlank() }?.let { sub ->
                                        Text(
                                            sub,
                                            color = CitadelColors.TextSecondary,
                                            fontSize = 12.sp,
                                            maxLines = 1,
                                            overflow = TextOverflow.Ellipsis,
                                        )
                                    }
                                    Text(
                                        conn.stage,
                                        color = accent,
                                        fontSize = 13.sp,
                                        fontWeight = FontWeight.SemiBold,
                                    )
                                    Spacer(Modifier.height(4.dp))
                                    TvPillButton(
                                        label = "Cancel",
                                        accentColor = accent,
                                        compact = true,
                                        modifier = Modifier.focusRequester(cancelFocusRequester),
                                        onClick = { vm.cancelStreamConnecting() },
                                    )
                                }
                            }
                        }
                    }

                    state.statusBanner?.let { msg ->
                        Box(
                            modifier = Modifier
                                .align(Alignment.BottomCenter)
                                .padding(bottom = 26.dp)
                                .clip(RoundedCornerShape(50))
                                .background(Color(0xF018181E))
                                .border(1.dp, CitadelColors.Border, RoundedCornerShape(50))
                                .padding(horizontal = 20.dp, vertical = 9.dp),
                        ) {
                            Text(msg, color = Color.White, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
                        }
                    }
                }
            }
        }
    }
}
