package com.normandytv.app.ui

import android.app.Application
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import com.normandytv.app.data.ActorProfile
import com.normandytv.app.data.AddonCatalogDef
import com.normandytv.app.data.AppJson
import com.normandytv.app.data.AppUpdateAsset
import com.normandytv.app.data.AppUpdater
import com.normandytv.app.data.AppearancePrefs
import com.normandytv.app.data.ByokConfig
import com.normandytv.app.data.CastMember
import com.normandytv.app.data.EpisodeItem
import com.normandytv.app.data.InstalledAddon
import com.normandytv.app.data.LiveChannel
import com.normandytv.app.data.LiveNowNext
import com.normandytv.app.data.LocalPrefsStore
import com.normandytv.app.data.LocalSetupPayload
import com.normandytv.app.data.M3UPlaylistConfig
import com.normandytv.app.data.MediaItem
import com.normandytv.app.data.MediaShelf
import com.normandytv.app.data.PersonalizedShelf
import com.normandytv.app.data.PlaybackRequest
import com.normandytv.app.data.ProfileTasteState
import com.normandytv.app.data.PublicIptvPreset
import com.normandytv.app.data.QrAuthCrypto
import com.normandytv.app.data.RecommendationSeedInput
import com.normandytv.app.data.RecommendationsResult
import com.normandytv.app.data.ResolvedStream
import com.normandytv.app.data.SportLeagueSummary
import com.normandytv.app.data.SportsAddonItem
import com.normandytv.app.data.SportsEvent
import com.normandytv.app.data.SportsMatchSummary
import com.normandytv.app.data.SportsMultiViewSlot
import com.normandytv.app.data.StreamConnectingState
import com.normandytv.app.data.StreamHealthInfo
import com.normandytv.app.data.SupabaseConfig
import com.normandytv.app.data.SupabaseSyncClient
import com.normandytv.app.data.TasteSeedTitle
import com.normandytv.app.data.TitleDetails
import com.normandytv.app.data.UserProfile
import com.normandytv.app.data.WatchHistoryEntry
import com.normandytv.app.data.WeTubeVideo
import com.normandytv.app.data.WorkerApiClient
import com.normandytv.app.data.WorkedWithCoStar
import com.normandytv.app.data.XRayResult
import com.normandytv.app.data.canonicalWatchMediaId
import com.normandytv.app.data.dedupeWatchHistory
import com.normandytv.app.data.episodeWatchedKeys
import com.normandytv.app.data.isEpisodeWatched
import com.normandytv.app.data.isSameWatchShow
import com.normandytv.app.data.normalizeWatchTitle
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.encodeToString
import java.time.Instant

enum class AppTab {
    HOME, SEARCH, WATCHLIST, LIVE_TV, SPORTS, WETUBE, PROFILES, SETTINGS
}

data class AppUiState(
    val activeTab: AppTab = AppTab.HOME,
    val byok: ByokConfig = ByokConfig(),
    val supabase: SupabaseConfig = SupabaseConfig(),
    val appearance: AppearancePrefs = AppearancePrefs(),
    val profiles: List<UserProfile> = listOf(UserProfile()),
    val activeProfileId: String = "default",
    val deviceDefaultProfileId: String? = null,
    val addons: List<InstalledAddon> = emptyList(),
    val playlists: List<M3UPlaylistConfig> = emptyList(),
    val workerTestStatus: String? = null,
    val watchlist: List<MediaItem> = emptyList(),
    val watchedIds: Set<String> = emptySet(),
    val watchHistory: List<WatchHistoryEntry> = emptyList(),
    val heroItems: List<MediaItem> = emptyList(),
    val homeShelves: List<MediaShelf> = emptyList(),
    val openBoxKeys: Set<String> = emptySet(),
    val homeError: String? = null,
    val tasteProfile: ProfileTasteState = ProfileTasteState(),
    val forYouShelves: List<PersonalizedShelf> = emptyList(),
    val forYouTasteSummary: String? = null,
    val forYouUsedAi: Boolean = false,
    val forYouLoading: Boolean = false,
    val showTastePicker: Boolean = false,
    val tasteSearchQuery: String = "",
    val tasteSearchResults: List<MediaItem> = emptyList(),
    val tasteSearchLoading: Boolean = false,
    val activeGenre: String = "all",
    val discoverItems: List<MediaItem> = emptyList(),
    val discoverLoading: Boolean = false,
    val homeLoading: Boolean = false,
    val searchQuery: String = "",
    val searchResults: List<MediaItem> = emptyList(),
    val searchLoading: Boolean = false,
    val selectedTitle: MediaItem? = null,
    val selectedDetails: TitleDetails? = null,
    val selectedSeason: Int = 1,
    val seasonEpisodes: List<EpisodeItem> = emptyList(),
    val titleStreams: List<ResolvedStream> = emptyList(),
    val episodeStreams: List<ResolvedStream> = emptyList(),
    val episodeStreamsLoading: Boolean = false,
    val episodeStreamsKey: String? = null,
    val detailsLoading: Boolean = false,
    val selectedActor: ActorProfile? = null,
    val selectedActorCoStars: List<WorkedWithCoStar> = emptyList(),
    val actorLoading: Boolean = false,
    val actorCoStarsLoading: Boolean = false,
    val livePresets: List<PublicIptvPreset> = emptyList(),
    val enabledPresets: List<String> = emptyList(),
    val liveChannels: List<LiveChannel> = emptyList(),
    val liveNowPlaying: Map<String, LiveNowNext> = emptyMap(),
    val favoriteChannels: Set<String> = emptySet(),
    val liveLoading: Boolean = false,
    val sportsSport: String = "football",
    val sportsLeagueFilter: String = "all",
    val sportsLeagues: List<SportLeagueSummary> = emptyList(),
    val sportsEvents: List<SportsEvent> = emptyList(),
    val sportsAddonItems: List<SportsAddonItem> = emptyList(),
    val favoriteSports: List<String> = listOf("football", "basketball", "baseball", "hockey"),
    val favoriteLeagues: List<String> = listOf("nfl", "nba", "mlb", "nhl"),
    val sportsLoading: Boolean = false,
    val sportsAddonsLoading: Boolean = false,
    val selectedMatch: SportsEvent? = null,
    val selectedMatchSummary: SportsMatchSummary? = null,
    val selectedMatchStreams: List<ResolvedStream> = emptyList(),
    val selectedMatchHealth: Map<String, StreamHealthInfo> = emptyMap(),
    val selectedMatchLoading: Boolean = false,
    val multiViewSlots: List<SportsMultiViewSlot> = emptyList(),
    val multiViewOpen: Boolean = false,
    val wetubeVideos: List<WeTubeVideo> = emptyList(),
    val wetubeHistory: List<WeTubeVideo> = emptyList(),
    val wetubeCategory: String = "all",
    val wetubeLoading: Boolean = false,
    val activePlayback: PlaybackRequest? = null,
    val streamConnecting: StreamConnectingState? = null,
    val showQrDialog: Boolean = false,
    val hasAutoOpenedSetupQr: Boolean = false,
    val statusBanner: String? = null,
    val cwMenuEntry: WatchHistoryEntry? = null,
    val syncStatus: String = "idle",
    val cloudSessionExpired: Boolean = false,
    val updateLatest: AppUpdateAsset? = null,
    val updateAvailable: Boolean = false,
    val updateProgress: Int = 0,
    val updateStatus: String? = null,
) {
    val activeProfile: UserProfile get() = profiles.firstOrNull { it.id == activeProfileId } ?: profiles.firstOrNull() ?: UserProfile()
    val workerConfigured: Boolean get() = byok.customWorkerUrl.isNotBlank()
    val isKids: Boolean get() = activeProfile.isKids || appearance.kidsModeOverride
}

class AppViewModel(app: Application) : AndroidViewModel(app) {
    val store = LocalPrefsStore(app)
    val workerApi = WorkerApiClient { _state.value.byok }
    val supabaseSync = SupabaseSyncClient(store)
    val updater = AppUpdater(app, workerApi)
    private val creditsCache = mutableMapOf<String, List<CastMember>>()

    private val initialProfiles = store.applyProfileOrder(store.getProfiles())
    private val initialDeviceDefaultRaw = store.getDeviceDefaultProfileId()
    private val initialDeviceDefaultValid = initialDeviceDefaultRaw?.takeIf { id -> initialProfiles.any { it.id == id } }
    private val initialActiveProfileId = run {
        if (initialDeviceDefaultValid != null) {
            store.saveActiveProfileId(initialDeviceDefaultValid)
            initialDeviceDefaultValid
        } else {
            store.getActiveProfileId()
        }
    }
    private val initialFavSports = store.getFavoriteSports(initialActiveProfileId)
    private val initialSport = store.getLastSport().ifBlank { initialFavSports.firstOrNull() ?: "football" }

    private val _state = MutableStateFlow(
        AppUiState(
            byok = store.getByok(),
            supabase = store.getSupabase(),
            appearance = store.getAppearance(initialActiveProfileId),
            profiles = initialProfiles,
            activeProfileId = initialActiveProfileId,
            deviceDefaultProfileId = initialDeviceDefaultRaw,
            addons = store.getAddons(initialActiveProfileId),
            playlists = store.getPlaylists(initialActiveProfileId),
            watchlist = store.getWatchlist(initialActiveProfileId),
            watchedIds = store.getWatchedIds(initialActiveProfileId),
            watchHistory = dedupeWatchHistory(store.getWatchHistory(initialActiveProfileId)).first,
            favoriteChannels = store.getFavoriteChannels(initialActiveProfileId),
            favoriteSports = initialFavSports,
            sportsSport = initialSport,
            favoriteLeagues = store.getFavoriteLeagues(initialActiveProfileId),
            enabledPresets = store.getEnabledPublicPresets(initialActiveProfileId),
            wetubeHistory = store.getWeTubeHistory(initialActiveProfileId),
            tasteProfile = store.getTasteProfile(initialActiveProfileId),
        ),
    )
    val state: StateFlow<AppUiState> = _state.asStateFlow()

    private var isAppForegrounded = true
    private var lastWatchSyncMs = 0L

    init {
        val recovered = store.recoverLegacyProfileDataIfNeeded(store.getProfiles())
        if (recovered) {
            val pid = _state.value.activeProfileId
            _state.update {
                it.copy(
                    appearance = store.getAppearance(pid),
                    addons = store.getAddons(pid),
                    playlists = store.getPlaylists(pid),
                    watchlist = store.getWatchlist(pid),
                    watchedIds = store.getWatchedIds(pid),
                    watchHistory = dedupeWatchHistory(store.getWatchHistory(pid)).first,
                    favoriteChannels = store.getFavoriteChannels(pid),
                    tasteProfile = store.getTasteProfile(pid),
                )
            }
        }
        loadCachedHome()
        viewModelScope.launch {
            val supa = supabaseSync.ensureUserId(_state.value.supabase)
            if (supa != _state.value.supabase) {
                _state.update { it.copy(supabase = supa) }
            }
            if (supa.isSignedIn) {
                syncFromCloud(applyDeviceDefault = true)
            }
            if (_state.value.workerConfigured) {
                refreshHome(force = false)
            }
            checkForUpdates(silent = true)
        }
        viewModelScope.launch {
            while (true) {
                delay(25_000L)
                if (isAppForegrounded && _state.value.activePlayback == null && _state.value.supabase.isSignedIn && !_state.value.cloudSessionExpired) {
                    syncWatchHistorySilently(minIntervalMs = 20_000L)
                }
            }
        }
    }

    fun onAppForegrounded() {
        isAppForegrounded = true
        syncWatchHistorySilently(minIntervalMs = 4_000L)
    }

    fun onAppBackgrounded() {
        isAppForegrounded = false
    }

    fun syncWatchHistorySilently(minIntervalMs: Long = 0L) {
        val s = _state.value
        if (!s.supabase.isSignedIn || s.activeProfileId == "default" || s.cloudSessionExpired) return
        val now = System.currentTimeMillis()
        if (now - lastWatchSyncMs < minIntervalMs) return
        lastWatchSyncMs = now
        val targetProfileId = s.activeProfileId
        viewModelScope.launch {
            val res = supabaseSync.syncWatchHistoryOnly(targetProfileId)
            if (supabaseSync.sessionExpired) {
                _state.update { it.copy(cloudSessionExpired = true, syncStatus = "error") }
                return@launch
            }
            if (res == null || _state.value.activeProfileId != targetProfileId) return@launch
            _state.update {
                it.copy(
                    watchHistory = res.watchHistory,
                    watchedIds = res.watchedIds,
                    watchlist = res.watchlist,
                    cloudSessionExpired = false,
                )
            }
        }
    }

    fun setTab(tab: AppTab) {
        _state.update { it.copy(activeTab = tab, selectedTitle = null, selectedActor = null) }
        when (tab) {
            AppTab.HOME -> {
                if (_state.value.homeShelves.isEmpty() && _state.value.workerConfigured) refreshHome(force = true)
                if (_state.value.supabase.isSignedIn) syncWatchHistorySilently(minIntervalMs = 8_000L)
            }
            AppTab.WATCHLIST -> if (_state.value.supabase.isSignedIn) syncWatchHistorySilently(minIntervalMs = 5_000L)
            AppTab.LIVE_TV -> if (_state.value.liveChannels.isEmpty()) refreshLiveTv()
            AppTab.SPORTS -> if (_state.value.sportsEvents.isEmpty() && _state.value.sportsAddonItems.isEmpty()) refreshSports()
            AppTab.WETUBE -> if (_state.value.wetubeVideos.isEmpty()) refreshWeTube()
            else -> Unit
        }
    }

    fun handleBack(): Boolean {
        val s = _state.value
        when {
            s.showTastePicker -> openTastePicker(false)
            s.cwMenuEntry != null -> _state.update { it.copy(cwMenuEntry = null) }
            s.showQrDialog -> _state.update { it.copy(showQrDialog = false) }
            s.selectedActor != null || s.actorLoading -> _state.update {
                it.copy(
                    selectedActor = null,
                    selectedActorCoStars = emptyList(),
                    actorLoading = false,
                    actorCoStarsLoading = false,
                )
            }
            s.activePlayback != null -> {
                _state.update { it.copy(activePlayback = null) }
                viewModelScope.launch {
                    delay(1_200L)
                    syncWatchHistorySilently(minIntervalMs = 0L)
                }
            }
            s.multiViewOpen -> _state.update { it.copy(multiViewOpen = false) }
            s.streamConnecting != null -> cancelStreamConnecting()
            s.selectedTitle != null -> _state.update { it.copy(selectedTitle = null, selectedDetails = null) }
            s.selectedMatch != null -> closeSportsMatch()
            s.activeTab != AppTab.HOME -> _state.update { it.copy(activeTab = AppTab.HOME) }
            s.activeGenre != "all" -> _state.update { it.copy(activeGenre = "all", discoverItems = emptyList()) }
            else -> return false
        }
        return true
    }

    fun openQrDialog(show: Boolean) {
        _state.update { it.copy(showQrDialog = show) }
    }

    fun maybeAutoOpenSetupQr() {
        val s = _state.value
        if (!s.workerConfigured && !s.hasAutoOpenedSetupQr && !s.showQrDialog) {
            _state.update { it.copy(showQrDialog = true, hasAutoOpenedSetupQr = true) }
        }
    }

    fun clearBanner() {
        _state.update { it.copy(statusBanner = null) }
    }

    private var homeRefreshGen: Long = 0L
    private var forYouRefreshGen: Long = 0L
    private var syncGen: Long = 0L

    private fun homeCacheKey(kids: Boolean): String = "home_shelves_v3_${if (kids) "kids" else "std"}"
    private fun forYouCacheKey(profileId: String, kids: Boolean): String =
        "for_you_v2_${profileId}_${if (kids) "kids" else "std"}"

    fun toggleKidsMode() {
        val cur = _state.value
        if (cur.activeProfile.isKids) {
            _state.update { it.copy(statusBanner = "Kids Mode is always on for ${cur.activeProfile.name}") }
            return
        }
        updateAppearance { it.copy(kidsModeOverride = !it.kidsModeOverride) }
    }

    fun updateAppearance(transform: (AppearancePrefs) -> AppearancePrefs) {
        val prev = _state.value.appearance
        val next = transform(prev)
        val pid = _state.value.activeProfileId
        store.saveAppearance(next, pid)
        store.saveAppearanceUpdatedAt(System.currentTimeMillis(), pid)
        if (_state.value.supabase.isSignedIn) {
            viewModelScope.launch { supabaseSync.syncAppearance(next, pid) }
        }
        val kidsToggled = prev.kidsModeOverride != next.kidsModeOverride
        _state.update {
            if (kidsToggled) {
                it.copy(
                    appearance = next,
                    homeShelves = emptyList(),
                    heroItems = emptyList(),
                    forYouShelves = emptyList(),
                    forYouTasteSummary = null,
                    discoverItems = emptyList(),
                    activeGenre = "all",
                    homeLoading = true,
                    statusBanner = if (next.kidsModeOverride) "Kids Mode ON" else "Kids Mode OFF",
                )
            } else {
                it.copy(appearance = next)
            }
        }
        if (kidsToggled) {
            homeRefreshGen++
            forYouRefreshGen++
            loadCachedHome()
            refreshHome(force = true)
            refreshForYou(forceRefresh = true)
        } else if (
            prev.showStreamingShelves != next.showStreamingShelves ||
            prev.showStudioShelves != next.showStudioShelves ||
            prev.showAddonShelves != next.showAddonShelves
        ) {
            refreshHome(force = true)
        }
    }

    fun reorderAddon(addonId: String, delta: Int) {
        val cur = _state.value.addons.toMutableList()
        val idx = cur.indexOfFirst { it.id == addonId }
        if (idx < 0) return
        val target = (idx + delta).coerceIn(0, cur.lastIndex)
        if (target == idx) return
        val item = cur.removeAt(idx)
        cur.add(target, item)
        store.saveAddons(cur)
        _state.update { it.copy(addons = cur) }
    }

    fun togglePlaylist(playlistId: String) {
        val next = _state.value.playlists.map {
            if (it.id == playlistId) it.copy(enabled = !it.enabled) else it
        }
        store.savePlaylists(next)
        _state.update { it.copy(playlists = next) }
    }

    fun toggleCatalogHidden(shelfKey: String) {
        updateAppearance { prefs ->
            val next = if (shelfKey in prefs.hiddenCatalogKeys) {
                prefs.hiddenCatalogKeys - shelfKey
            } else {
                prefs.hiddenCatalogKeys + shelfKey
            }
            prefs.copy(hiddenCatalogKeys = next)
        }
    }

    fun toggleShelfBoxOpen(shelfKey: String) {
        _state.update {
            val next = if (shelfKey in it.openBoxKeys) it.openBoxKeys - shelfKey else it.openBoxKeys + shelfKey
            it.copy(openBoxKeys = next)
        }
    }

    fun clearLocalCache() {
        store.clearCache()
        _state.update { it.copy(statusBanner = "Cache cleared — refreshing catalogs...") }
        refreshHome(force = true)
    }

    fun testWorkerConnection() {
        viewModelScope.launch {
            _state.update { it.copy(workerTestStatus = "Testing Worker...") }
            val (ok, msg) = workerApi.testWorkerHealth()
            _state.update { it.copy(workerTestStatus = if (ok) "✓ $msg" else "✕ $msg") }
        }
    }

    fun saveWorkerUrl(url: String) {
        val clean = url.trim().trimEnd('/')
        val next = _state.value.byok.copy(customWorkerUrl = clean)
        store.saveByok(next)
        _state.update { it.copy(byok = next, statusBanner = "Worker URL saved") }
        refreshHome(force = true)
    }

    fun applyLocalSetupPayload(
        payload: LocalSetupPayload,
        ephemeralKey: String? = null,
        onResult: (Boolean, String) -> Unit,
    ) {
        viewModelScope.launch {
            val encBlob = payload.encryptedBlob
            if (encBlob != null && !ephemeralKey.isNullOrBlank()) {
                val decrypted = runCatching {
                    QrAuthCrypto.decryptQrAuthPayload(encBlob, ephemeralKey)
                }.getOrNull()
                if (decrypted != null) {
                    applyQrHandoff(decrypted)
                    onResult(true, "Connected & synced!")
                    return@launch
                }
            }

            val rawPair = payload.pairCode?.trim().orEmpty()
            if (rawPair.isNotEmpty()) {
                val decoded = QrAuthCrypto.decodeDevicePairingCode(rawPair)
                if (decoded == null) {
                    onResult(false, "Invalid Setup Code received.")
                    return@launch
                }
                var byok = _state.value.byok
                if (!decoded.workerUrl.isNullOrBlank()) byok = byok.copy(customWorkerUrl = decoded.workerUrl)
                if (!decoded.appUrl.isNullOrBlank()) byok = byok.copy(appWebUrl = decoded.appUrl)
                store.saveByok(byok)

                var supa = _state.value.supabase
                if (!decoded.supabaseUrl.isNullOrBlank() && !decoded.supabaseAnonKey.isNullOrBlank()) {
                    supa = supa.copy(url = decoded.supabaseUrl, anonKey = decoded.supabaseAnonKey)
                    store.saveSupabase(supa)
                }
                _state.update { it.copy(byok = byok, supabase = supa) }

                if (!decoded.handoffCode.isNullOrBlank() && !decoded.handoffSecret.isNullOrBlank() && !decoded.handoffKey.isNullOrBlank()) {
                    val claimed = runCatching {
                        val poll = workerApi.pollTvQrLogin(decoded.handoffCode, decoded.handoffSecret)
                        if (poll.status == "approved" && poll.encryptedBlob != null) {
                            val handoff = QrAuthCrypto.decryptQrAuthPayload(poll.encryptedBlob, decoded.handoffKey)
                            applyQrHandoff(handoff)
                            true
                        } else false
                    }.getOrDefault(false)
                    if (claimed) {
                        onResult(true, "Connected & synced!")
                        return@launch
                    }
                }
                refreshHome(force = true)
                onResult(true, "Endpoints saved! Scan the live Phone Sign-In QR to finish.")
                return@launch
            }

            val worker = payload.workerUrl?.trim()?.trimEnd('/').orEmpty()
            if (!worker.startsWith("http://") && !worker.startsWith("https://")) {
                onResult(false, "Worker URL must start with https://")
                return@launch
            }
            var byok = _state.value.byok.copy(customWorkerUrl = worker)
            payload.appUrl?.takeIf { it.startsWith("http") }?.let { byok = byok.copy(appWebUrl = it.trimEnd('/')) }
            store.saveByok(byok)
            var supa = _state.value.supabase
            if (!payload.supabaseUrl.isNullOrBlank() && !payload.supabaseAnonKey.isNullOrBlank()) {
                supa = supa.copy(url = payload.supabaseUrl, anonKey = payload.supabaseAnonKey)
                store.saveSupabase(supa)
            }
            _state.update { it.copy(byok = byok, supabase = supa) }
            refreshHome(force = true)
            onResult(true, "Worker connected!")
        }
    }

    suspend fun applyQrHandoff(handoff: com.normandytv.app.data.QrAuthHandoffPayload) {
        var byok = _state.value.byok
        if (!handoff.workerUrl.isNullOrBlank()) byok = byok.copy(customWorkerUrl = handoff.workerUrl.trimEnd('/'))
        if (!handoff.appUrl.isNullOrBlank()) byok = byok.copy(appWebUrl = handoff.appUrl.trimEnd('/'))
        handoff.syncedByokKeys?.let { k ->
            if (!k.tmdbApiKey.isNullOrBlank()) byok = byok.copy(tmdbApiKey = k.tmdbApiKey)
            if (!k.geminiApiKey.isNullOrBlank()) byok = byok.copy(geminiApiKey = k.geminiApiKey)
            if (!k.groqApiKey.isNullOrBlank()) byok = byok.copy(groqApiKey = k.groqApiKey)
            if (!k.customAiApiKey.isNullOrBlank()) byok = byok.copy(customAiApiKey = k.customAiApiKey)
            if (!k.customAiUrl.isNullOrBlank()) byok = byok.copy(customAiUrl = k.customAiUrl)
            if (!k.customAiModel.isNullOrBlank()) byok = byok.copy(customAiModel = k.customAiModel)
            if (!k.customWorkerUrl.isNullOrBlank() && byok.customWorkerUrl.isBlank()) {
                byok = byok.copy(customWorkerUrl = k.customWorkerUrl.trimEnd('/'))
            }
        }
        store.saveByok(byok)

        var supa = _state.value.supabase
        if (!handoff.supabaseUrl.isNullOrBlank() && !handoff.supabaseAnonKey.isNullOrBlank()) {
            supa = supa.copy(url = handoff.supabaseUrl.trimEnd('/'), anonKey = handoff.supabaseAnonKey.trim())
        }
        if (!handoff.accessToken.isNullOrBlank() && !handoff.refreshToken.isNullOrBlank()) {
            val (jwtSub, jwtEmail) = SupabaseSyncClient.decodeJwtClaims(handoff.accessToken)
            supa = supa.copy(
                accessToken = handoff.accessToken,
                refreshToken = handoff.refreshToken,
                userId = jwtSub ?: supa.userId,
                email = handoff.email ?: jwtEmail ?: supa.email,
            )
        }
        store.saveSupabase(supa)
        supabaseSync.sessionExpired = false
        _state.update {
            it.copy(
                byok = byok,
                supabase = supa,
                cloudSessionExpired = false,
                showQrDialog = false,
                statusBanner = "Device connected!",
            )
        }
        if (supa.isConfigured && supa.accessToken.isNotBlank()) {
            supa = supabaseSync.ensureUserId(supa)
            _state.update { it.copy(supabase = supa) }
            if (SupabaseSyncClient.isTokenExpiringSoon(supa.accessToken, 120L)) {
                val refreshed = supabaseSync.refreshSession(supa.accessToken)
                if (refreshed != null) {
                    _state.update { it.copy(supabase = refreshed, cloudSessionExpired = false) }
                } else if (supabaseSync.sessionExpired) {
                    _state.update { it.copy(cloudSessionExpired = true, syncStatus = "error") }
                }
            }
            syncFromCloud()
        }
        refreshHome(force = true)
    }

    fun syncFromCloud(applyDeviceDefault: Boolean = false) {
        val mySyncGen = ++syncGen
        val targetProfileId = _state.value.activeProfileId
        viewModelScope.launch {
            _state.update { it.copy(syncStatus = "syncing") }
            val snap = supabaseSync.pullAccountSnapshot(applyDeviceDefault = applyDeviceDefault)
            if (mySyncGen != syncGen) return@launch
            if (!applyDeviceDefault && _state.value.activeProfileId != targetProfileId) return@launch
            if (snap != null) {
                var byok = _state.value.byok
                snap.syncedByokKeys?.let { k ->
                    if (!k.tmdbApiKey.isNullOrBlank()) byok = byok.copy(tmdbApiKey = k.tmdbApiKey)
                    if (!k.geminiApiKey.isNullOrBlank()) byok = byok.copy(geminiApiKey = k.geminiApiKey)
                    if (!k.groqApiKey.isNullOrBlank()) byok = byok.copy(groqApiKey = k.groqApiKey)
                    if (!k.customAiApiKey.isNullOrBlank()) byok = byok.copy(customAiApiKey = k.customAiApiKey)
                    if (!k.customAiUrl.isNullOrBlank()) byok = byok.copy(customAiUrl = k.customAiUrl)
                    if (!k.customAiModel.isNullOrBlank()) byok = byok.copy(customAiModel = k.customAiModel)
                    if (!k.customWorkerUrl.isNullOrBlank()) byok = byok.copy(customWorkerUrl = k.customWorkerUrl.trimEnd('/'))
                    store.saveByok(byok)
                }
                val resolvedActiveId = store.getActiveProfileId()
                val favSports = snap.favoriteSports.ifEmpty { store.getFavoriteSports(resolvedActiveId) }
                val nextPresets = snap.enabledPublicLivePresets.ifEmpty { store.getEnabledPublicPresets(resolvedActiveId) }
                _state.update {
                    it.copy(
                        byok = byok,
                        appearance = snap.appearancePatch ?: store.getAppearance(resolvedActiveId),
                        profiles = snap.profiles.ifEmpty { it.profiles },
                        activeProfileId = resolvedActiveId,
                        deviceDefaultProfileId = store.getDeviceDefaultProfileId(),
                        addons = store.getAddons(resolvedActiveId),
                        playlists = store.getPlaylists(resolvedActiveId),
                        watchlist = snap.watchlist,
                        watchedIds = snap.watchedIds,
                        watchHistory = dedupeWatchHistory(snap.watchHistory).first,
                        favoriteChannels = store.getFavoriteChannels(resolvedActiveId),
                        favoriteSports = favSports,
                        favoriteLeagues = store.getFavoriteLeagues(resolvedActiveId),
                        enabledPresets = nextPresets,
                        tasteProfile = snap.tasteProfile ?: store.getTasteProfile(resolvedActiveId),
                        syncStatus = "synced",
                        cloudSessionExpired = false,
                    )
                }
                refreshHome(force = true)
                refreshForYou(forceRefresh = true)
            } else {
                _state.update {
                    it.copy(
                        syncStatus = "error",
                        cloudSessionExpired = supabaseSync.sessionExpired,
                    )
                }
                if (_state.value.homeShelves.isEmpty() && _state.value.workerConfigured) {
                    refreshHome(force = true)
                } else {
                    _state.update { it.copy(homeLoading = false) }
                }
            }
        }
    }

    fun reorderProfile(profileId: String, delta: Int) {
        val current = _state.value.profiles
        if (current.size <= 1) return
        val fromIdx = current.indexOfFirst { it.id == profileId }
        if (fromIdx < 0) return
        val toIdx = (fromIdx + delta).coerceIn(0, current.lastIndex)
        if (fromIdx == toIdx) return
        val mutable = current.toMutableList()
        val moved = mutable.removeAt(fromIdx)
        mutable.add(toIdx, moved)
        val order = mutable.map { it.id }
        store.saveProfiles(mutable)
        store.saveProfileOrder(order)
        _state.update { it.copy(profiles = mutable, statusBanner = "Profile order updated") }
        if (_state.value.supabase.isSignedIn) {
            val activeId = _state.value.activeProfileId
            val primaryId = mutable.firstOrNull { !it.isKids }?.id
            viewModelScope.launch {
                supabaseSync.syncProfileOrder(order, activeId)
                if (!primaryId.isNullOrBlank() && primaryId != activeId) {
                    supabaseSync.syncProfileOrder(order, primaryId)
                }
            }
        }
    }

    fun setDeviceDefaultProfile(profileId: String?) {
        val cur = _state.value
        val next = if (profileId.isNullOrBlank() || profileId == cur.deviceDefaultProfileId) null else profileId
        store.saveDeviceDefaultProfileId(next)
        val targetName = next?.let { id -> cur.profiles.firstOrNull { it.id == id }?.name }
        val banner = if (next == null) "Cleared TV default profile" else "${targetName ?: "Profile"} set as default for this TV"
        _state.update { it.copy(deviceDefaultProfileId = next, statusBanner = banner) }
    }

    fun signOutCloud() {
        supabaseSync.sessionExpired = false
        val next = _state.value.supabase.copy(accessToken = "", refreshToken = "", userId = "", email = "")
        store.saveSupabase(next)
        _state.update { it.copy(supabase = next, cloudSessionExpired = false, statusBanner = "Signed out") }
    }

    fun selectProfile(profileId: String) {
        homeRefreshGen++
        forYouRefreshGen++
        syncGen++
        store.saveActiveProfileId(profileId)
        val nextAppearance = store.getAppearance(profileId)
        val nextAddons = store.getAddons(profileId)
        val nextPlaylists = store.getPlaylists(profileId)
        val nextWatchlist = store.getWatchlist(profileId)
        val nextWatchedIds = store.getWatchedIds(profileId)
        val nextHistory = dedupeWatchHistory(store.getWatchHistory(profileId)).first
        val nextTaste = store.getTasteProfile(profileId)
        val nextFavChannels = store.getFavoriteChannels(profileId)
        val nextFavSports = store.getFavoriteSports(profileId)
        val nextFavLeagues = store.getFavoriteLeagues(profileId)
        val nextPresets = store.getEnabledPublicPresets(profileId)
        val nextWeTubeHistory = store.getWeTubeHistory(profileId)
        _state.update {
            it.copy(
                activeProfileId = profileId,
                activeTab = AppTab.HOME,
                appearance = nextAppearance,
                addons = nextAddons,
                playlists = nextPlaylists,
                watchlist = nextWatchlist,
                watchedIds = nextWatchedIds,
                watchHistory = nextHistory,
                tasteProfile = nextTaste,
                favoriteChannels = nextFavChannels,
                favoriteSports = nextFavSports,
                favoriteLeagues = nextFavLeagues,
                enabledPresets = nextPresets,
                wetubeHistory = nextWeTubeHistory,
                homeShelves = emptyList(),
                heroItems = emptyList(),
                forYouShelves = emptyList(),
                forYouTasteSummary = null,
                discoverItems = emptyList(),
                activeGenre = "all",
                openBoxKeys = emptySet(),
                homeLoading = true,
            )
        }
        loadCachedHome()
        refreshHome(force = true)
        refreshForYou(forceRefresh = true)
        if (_state.value.supabase.isSignedIn) {
            syncFromCloud(applyDeviceDefault = false)
        }
    }

    private fun loadCachedHome() {
        val pid = _state.value.activeProfileId
        val kids = _state.value.isKids
        val cached = store.readCache(homeCacheKey(kids))
        if (cached != null) {
            runCatching {
                val shelves = AppJson.decodeFromString<List<MediaShelf>>(cached.first)
                if (shelves.isNotEmpty()) {
                    val hero = pickHeroItems(shelves)
                    _state.update { it.copy(homeShelves = shelves, heroItems = hero) }
                }
            }
        }
        val cachedRecs = store.readCache(forYouCacheKey(pid, kids))
        if (cachedRecs != null) {
            runCatching {
                val res = AppJson.decodeFromString<RecommendationsResult>(cachedRecs.first)
                if (res.shelves.isNotEmpty()) {
                    _state.update {
                        it.copy(
                            forYouShelves = res.shelves,
                            forYouTasteSummary = res.tasteSummary,
                            forYouUsedAi = res.usedAi,
                        )
                    }
                }
            }
        }
    }

    fun refreshForYou(forceRefresh: Boolean = false) {
        if (!_state.value.workerConfigured) return
        val s = _state.value
        val seeds = mutableListOf<RecommendationSeedInput>()
        val seenKeys = mutableSetOf<String>()
        fun addSeed(id: String, type: String, title: String, weight: Double, origin: String) {
            if (id.isBlank() || title.isBlank()) return
            val normType = if (type.equals("series", true) || type.equals("tv", true)) "series" else "movie"
            val key = "$normType:$id"
            if (seenKeys.add(key)) {
                seeds.add(RecommendationSeedInput(id = id, mediaType = normType, title = title, weight = weight, origin = origin))
            }
        }
        s.tasteProfile.seedFavorites.forEach { addSeed(it.id, it.mediaType, it.title, 4.0, "favorite") }
        s.tasteProfile.likedTitles.forEach { addSeed(it.id, it.mediaType, it.title, 3.5, "liked") }
        s.watchHistory.take(12).forEach { addSeed(it.mediaId, it.mediaType, it.title, 2.5, "watched") }
        s.watchlist.take(8).forEach { addSeed(it.id, it.type, it.name, 1.5, "watchlist") }

        if (seeds.isEmpty()) {
            _state.update { it.copy(forYouShelves = emptyList(), forYouTasteSummary = null, forYouUsedAi = false, forYouLoading = false) }
            return
        }

        val dislikedIds = s.tasteProfile.ratings.filterValues { it == "dislike" }.keys.toList()
        val excludeIds = (s.watchHistory.map { it.mediaId } + dislikedIds).distinct().take(200)
        val knownTitlesById = buildMap {
            s.homeShelves.flatMap { it.items }.forEach { put(it.id, it.name) }
            s.watchHistory.forEach { put(it.mediaId, it.title) }
            s.watchlist.forEach { put(it.id, it.name) }
        }
        val dislikedTitles = dislikedIds.mapNotNull { knownTitlesById[it] }.distinct().take(20)

        val gen = ++forYouRefreshGen
        val pid = s.activeProfileId
        val kids = s.isKids
        viewModelScope.launch {
            _state.update { it.copy(forYouLoading = true) }
            val result = workerApi.fetchForYouRecommendations(
                profileId = pid,
                profileName = s.activeProfile.name,
                kids = kids,
                seeds = seeds.take(24),
                excludeIds = excludeIds,
                dislikedTitles = dislikedTitles,
                forceRefresh = forceRefresh,
            )
            if (gen != forYouRefreshGen || _state.value.activeProfileId != pid || _state.value.isKids != kids) {
                return@launch
            }
            if (result != null && result.shelves.isNotEmpty()) {
                store.writeCache(forYouCacheKey(pid, kids), AppJson.encodeToString(result))
                _state.update {
                    it.copy(
                        forYouShelves = result.shelves,
                        forYouTasteSummary = result.tasteSummary,
                        forYouUsedAi = result.usedAi,
                        forYouLoading = false,
                    )
                }
            } else {
                _state.update { it.copy(forYouLoading = false) }
            }
        }
    }

    fun openTastePicker(show: Boolean) {
        _state.update {
            if (show) it.copy(showTastePicker = true)
            else it.copy(showTastePicker = false, tasteSearchQuery = "", tasteSearchResults = emptyList(), tasteSearchLoading = false)
        }
    }

    fun searchTasteSeeds(query: String) {
        _state.update { it.copy(tasteSearchQuery = query) }
        if (query.trim().length < 2) {
            _state.update { it.copy(tasteSearchResults = emptyList(), tasteSearchLoading = false) }
            return
        }
        viewModelScope.launch {
            _state.update { it.copy(tasteSearchLoading = true) }
            val res = runCatching { workerApi.searchTitles(query.trim(), _state.value.isKids) }.getOrDefault(emptyList())
            _state.update { it.copy(tasteSearchResults = res, tasteSearchLoading = false) }
        }
    }

    fun toggleTasteFavorite(item: MediaItem) {
        val cur = _state.value.tasteProfile
        val exists = cur.seedFavorites.any { it.id == item.id }
        val nextFavs = if (exists) {
            cur.seedFavorites.filterNot { it.id == item.id }
        } else {
            val seed = TasteSeedTitle(
                id = item.id,
                mediaType = if (item.isSeries) "series" else "movie",
                title = item.name,
                poster = item.poster,
                releaseInfo = item.releaseInfo,
            )
            listOf(seed) + cur.seedFavorites
        }
        val next = cur.copy(seedFavorites = nextFavs.take(24))
        store.saveTasteProfile(next)
        _state.update { it.copy(tasteProfile = next) }
        refreshForYou(forceRefresh = true)
    }

    fun rateTitle(item: MediaItem, rating: String) {
        val cur = _state.value.tasteProfile
        val prev = cur.ratings[item.id]
        val nextRatings = cur.ratings.toMutableMap()
        val nextLiked = cur.likedTitles.filterNot { it.id == item.id }.toMutableList()
        val cleared = prev == rating
        if (cleared) {
            nextRatings.remove(item.id)
        } else {
            nextRatings[item.id] = rating
            if (rating == "like") {
                nextLiked.add(
                    0,
                    TasteSeedTitle(
                        id = item.id,
                        mediaType = if (item.isSeries) "series" else "movie",
                        title = item.name,
                        poster = item.poster,
                        releaseInfo = item.releaseInfo,
                    ),
                )
            }
        }
        val next = cur.copy(ratings = nextRatings, likedTitles = nextLiked.take(30))
        store.saveTasteProfile(next)
        val banner = when {
            cleared -> "Rating cleared"
            rating == "like" -> "Liked — updating For You picks"
            else -> "Disliked — we'll show fewer like this"
        }
        _state.update { it.copy(tasteProfile = next, statusBanner = banner) }
        refreshForYou(forceRefresh = true)
    }

    fun dismissForYouShelf(shelfId: String) {
        val cur = _state.value.tasteProfile
        if (shelfId in cur.dismissedShelfIds) return
        val next = cur.copy(dismissedShelfIds = (cur.dismissedShelfIds + shelfId).takeLast(50))
        store.saveTasteProfile(next)
        _state.update { it.copy(tasteProfile = next, statusBanner = "Row hidden — restore anytime above") }
    }

    fun restoreDismissedForYouShelves() {
        val cur = _state.value.tasteProfile
        val next = cur.copy(dismissedShelfIds = emptyList())
        store.saveTasteProfile(next)
        _state.update { it.copy(tasteProfile = next, statusBanner = "Restored hidden recommendation rows") }
    }

    private suspend fun ensureCastFor(mediaType: String, mediaId: String, imdbId: String?): List<CastMember> {
        val cacheKey = "$mediaType:$mediaId"
        creditsCache[cacheKey]?.takeIf { it.isNotEmpty() }?.let { return it }
        val primaryId = imdbId?.takeIf { it.isNotBlank() } ?: mediaId
        var fetched = workerApi.fetchTitleCredits(mediaType, primaryId)
        if (fetched.isEmpty() && !imdbId.isNullOrBlank() && imdbId != mediaId) {
            fetched = workerApi.fetchTitleCredits(mediaType, mediaId)
        }
        if (fetched.isEmpty()) {
            fetched = runCatching { workerApi.fetchTitleDetails(mediaType, mediaId)?.cast.orEmpty() }.getOrDefault(emptyList())
        }
        if (fetched.isNotEmpty()) {
            creditsCache[cacheKey] = fetched
        }
        return fetched
    }

    suspend fun runXRay(req: PlaybackRequest, timestampSec: Int, frameBase64: String?): XRayResult? {
        val resolvedCast = req.cast.ifEmpty { ensureCastFor(req.mediaType, req.mediaId, req.imdbId) }
        if (resolvedCast.isNotEmpty() && req.cast.isEmpty()) {
            _state.update {
                if (it.activePlayback?.mediaId == req.mediaId) {
                    it.copy(activePlayback = it.activePlayback.copy(cast = resolvedCast))
                } else {
                    it
                }
            }
        }
        return workerApi.analyzeXRayFrame(
            mediaId = req.mediaId,
            title = req.title,
            mediaType = req.mediaType,
            season = req.season,
            episode = req.episode,
            timestampSec = timestampSec,
            cast = resolvedCast,
            frameBase64 = frameBase64,
        )
    }

    suspend fun loadActorForXRay(actorId: Int): ActorProfile? {
        return runCatching { workerApi.fetchActorProfile(actorId) }.getOrNull()
    }

    private val kidsAllowedRatings = setOf("G", "PG", "TV-Y", "TV-Y7", "TV-Y7-FV", "TV-G", "TV-PG")
    private val kidsBlockedGenresRegex = Regex("\\b(horror|thriller|crime|war|adult|erotic|slasher|gore|mystery|film-noir)\\b", RegexOption.IGNORE_CASE)
    private val kidsBlockedKeywordsRegex = Regex(
        "\\b(18\\+|nsfw|explicit|gore|horror|murder|slasher|deadpool|saw|terrifier|scream|conjuring|annabelle|chucky|exorcist|euphoria|the boys|squid game|game of thrones|breaking bad|dexter|dahmer|true crime|south park|family guy|rick and morty|hazbin|invincible|attack on titan|chainsaw man|bojack|big mouth|sausage party|american dad|smiling friends|robot chicken|ted:\\s*the animated)\\b",
        RegexOption.IGNORE_CASE,
    )

    private fun isKidsSafeItem(item: MediaItem): Boolean {
        val cert = item.certification?.trim()?.uppercase().orEmpty()
        if (cert.isNotEmpty() && cert !in kidsAllowedRatings) return false
        if (item.genres.any { kidsBlockedGenresRegex.containsMatchIn(it) }) return false
        if (item.name.isNotBlank() && kidsBlockedKeywordsRegex.containsMatchIn(item.name)) return false
        return true
    }

    private fun pickHeroItems(shelves: List<MediaShelf>): List<MediaItem> {
        val all = shelves.flatMap { it.items.take(6) }.distinctBy { it.id }
        val withBackdrop = all.filter { !it.background.isNullOrBlank() }
        val withPoster = all.filter { it.background.isNullOrBlank() && !it.poster.isNullOrBlank() }
        return (withBackdrop + withPoster).take(8)
    }

    fun refreshHome(force: Boolean = false) {
        if (!_state.value.workerConfigured) return
        val kids = _state.value.isKids
        val cacheKey = homeCacheKey(kids)
        val cached = store.readCache(cacheKey)
        if (!force && cached != null && cached.second && _state.value.homeShelves.isNotEmpty()) return

        val gen = ++homeRefreshGen
        viewModelScope.launch {
            _state.update { it.copy(homeLoading = it.homeShelves.isEmpty(), homeError = null) }
            val appPrefs = _state.value.appearance
            val currentAddons = _state.value.addons
            val shelves = mutableListOf<MediaShelf>()

            coroutineScope {
                if (kids) {
                    val kidsDef = async { runCatching { workerApi.fetchKidsCatalogs() }.getOrDefault(emptyList()) }
                    val movDef = async { runCatching { workerApi.fetchPopular("movie", true, 1) }.getOrNull() }
                    val tvDef = async { runCatching { workerApi.fetchPopular("series", true, 1) }.getOrNull() }
                    val streamDef = async {
                        if (appPrefs.showStreamingShelves) runCatching { workerApi.fetchStreamingShelves("US", true) }.getOrDefault(emptyList())
                        else emptyList()
                    }
                    val studioDef = async {
                        if (appPrefs.showStudioShelves) runCatching { workerApi.fetchStudioShelves(true) }.getOrDefault(emptyList())
                        else emptyList()
                    }

                    shelves.addAll(kidsDef.await())
                    movDef.await()?.let { (items, more) ->
                        if (items.isNotEmpty()) shelves.add(MediaShelf("pop-movie-kids", "Kids Movies", badge = "TMDB", items = items, hasMore = more))
                    }
                    tvDef.await()?.let { (items, more) ->
                        if (items.isNotEmpty()) shelves.add(MediaShelf("pop-tv-kids", "Kids Shows", badge = "TMDB", items = items, hasMore = more))
                    }
                    shelves.addAll(streamDef.await())
                    shelves.addAll(studioDef.await())

                    // Fallback to safe Cinemeta Family/Animation catalogs when TMDB kids endpoints return empty
                    // (e.g. missing TMDB API key or upstream failure).
                    if (shelves.isEmpty()) {
                        val cinemetaUrl = "https://v3-cinemeta.strem.io/manifest.json"
                        val famMov = async {
                            runCatching { workerApi.fetchAddonCatalog(cinemetaUrl, "movie", "top", genre = "Family") }
                                .getOrDefault(emptyList()).filter(::isKidsSafeItem).take(24)
                        }
                        val animMov = async {
                            runCatching { workerApi.fetchAddonCatalog(cinemetaUrl, "movie", "top", genre = "Animation") }
                                .getOrDefault(emptyList()).filter(::isKidsSafeItem).take(24)
                        }
                        val famTv = async {
                            runCatching { workerApi.fetchAddonCatalog(cinemetaUrl, "series", "top", genre = "Family") }
                                .getOrDefault(emptyList()).filter(::isKidsSafeItem).take(24)
                        }
                        val famMovItems = famMov.await()
                        val animMovItems = animMov.await()
                        val famTvItems = famTv.await()
                        if (famMovItems.isNotEmpty()) {
                            shelves.add(MediaShelf("kids-cinemeta-family-mov", "Family Movies", badge = "Kids", items = famMovItems))
                        }
                        if (animMovItems.isNotEmpty()) {
                            shelves.add(MediaShelf("kids-cinemeta-anim-mov", "Animated Movies", badge = "Kids", items = animMovItems))
                        }
                        if (famTvItems.isNotEmpty()) {
                            shelves.add(MediaShelf("kids-cinemeta-family-tv", "Family TV Shows", badge = "Kids", items = famTvItems))
                        }
                    }
                } else {
                    val movDef = async { runCatching { workerApi.fetchPopular("movie", false, 1) }.getOrNull() }
                    val tvDef = async { runCatching { workerApi.fetchPopular("series", false, 1) }.getOrNull() }
                    val streamDef = async {
                        if (appPrefs.showStreamingShelves) runCatching { workerApi.fetchStreamingShelves("US", false) }.getOrDefault(emptyList())
                        else emptyList()
                    }
                    val studioDef = async {
                        if (appPrefs.showStudioShelves) runCatching { workerApi.fetchStudioShelves(false) }.getOrDefault(emptyList())
                        else emptyList()
                    }

                    val addonJobs = async {
                        if (!appPrefs.showAddonShelves) return@async emptyList<MediaShelf>()
                        val catalogAddons = currentAddons.filter {
                            it.enabled && it.kind != "sports" && it.manifestUrl.isNotBlank()
                        }.take(6)
                        val updatedAddons = currentAddons.toMutableList()
                        var addonsChanged = false
                        val fetchedShelves = mutableListOf<MediaShelf>()

                        for (addon in catalogAddons) {
                            var manifest = addon.manifest
                            if (manifest == null) {
                                manifest = runCatching { workerApi.fetchAddonManifest(addon.manifestUrl) }.getOrNull()
                                if (manifest != null) {
                                    val idx = updatedAddons.indexOfFirst { it.id == addon.id }
                                    if (idx >= 0) {
                                        updatedAddons[idx] = addon.copy(manifest = manifest)
                                        addonsChanged = true
                                    }
                                }
                            }
                            val rawCats = manifest?.catalogs.orEmpty()
                            val cats = if (rawCats.isNotEmpty()) {
                                rawCats.take(2)
                            } else if (addon.manifestUrl.contains("cinemeta", ignoreCase = true)) {
                                listOf(
                                    AddonCatalogDef("movie", "top", "Featured Movies"),
                                    AddonCatalogDef("series", "top", "Featured Series"),
                                )
                            } else {
                                emptyList()
                            }
                            for (cat in cats) {
                                val items = runCatching {
                                    workerApi.fetchAddonCatalog(addon.manifestUrl, cat.type, cat.id)
                                }.getOrDefault(emptyList())
                                if (items.isNotEmpty()) {
                                    val label = cat.name?.takeIf { it.isNotBlank() } ?: "${addon.name} ${cat.type.replaceFirstChar { c -> c.uppercase() }}"
                                    fetchedShelves.add(
                                        MediaShelf(
                                            key = "addon-${addon.id}-${cat.type}-${cat.id}",
                                            title = label,
                                            badge = addon.name,
                                            items = items.take(24),
                                            manifestUrl = addon.manifestUrl,
                                            catalogId = cat.id,
                                            catalogType = cat.type,
                                        ),
                                    )
                                }
                            }
                        }
                        if (addonsChanged) {
                            store.saveAddons(updatedAddons)
                            _state.update { it.copy(addons = updatedAddons) }
                        }
                        fetchedShelves
                    }

                    movDef.await()?.let { (items, more) ->
                        if (items.isNotEmpty()) shelves.add(MediaShelf("pop-movie", "Popular Movies", badge = "TMDB", items = items, hasMore = more))
                    }
                    tvDef.await()?.let { (items, more) ->
                        if (items.isNotEmpty()) shelves.add(MediaShelf("pop-tv", "Popular TV Shows", badge = "TMDB", items = items, hasMore = more))
                    }
                    shelves.addAll(addonJobs.await())
                    shelves.addAll(streamDef.await())
                    shelves.addAll(studioDef.await())
                }
            }

            if (gen != homeRefreshGen || _state.value.isKids != kids) return@launch
            val dedupedShelves = shelves.distinctBy { it.key }
            if (dedupedShelves.isNotEmpty()) {
                store.writeCache(cacheKey, AppJson.encodeToString(dedupedShelves))
                val hero = pickHeroItems(dedupedShelves)
                _state.update { it.copy(homeShelves = dedupedShelves, heroItems = hero, homeLoading = false, homeError = null) }
                refreshForYou(forceRefresh = false)
            } else {
                _state.update {
                    it.copy(
                        homeLoading = false,
                        homeError = "Could not load catalogs from ${it.byok.customWorkerUrl}. Check Worker connection or TMDB key.",
                    )
                }
            }
        }
    }

    fun selectGenre(genreId: String) {
        _state.update { it.copy(activeGenre = genreId) }
        if (genreId == "all") {
            _state.update { it.copy(discoverItems = emptyList(), discoverLoading = false) }
            return
        }
        viewModelScope.launch {
            _state.update { it.copy(discoverLoading = true) }
            val items = runCatching {
                workerApi.fetchDiscover(genreId, "all", 1, _state.value.isKids).first
            }.getOrDefault(emptyList())
            _state.update { it.copy(discoverItems = items, discoverLoading = false) }
        }
    }

    fun runSearch(query: String) {
        _state.update { it.copy(searchQuery = query) }
        if (query.trim().length < 2) {
            _state.update { it.copy(searchResults = emptyList(), searchLoading = false) }
            return
        }
        viewModelScope.launch {
            val kids = _state.value.isKids
            _state.update { it.copy(searchLoading = true) }
            val raw = runCatching { workerApi.searchTitles(query.trim(), kids) }.getOrDefault(emptyList())
            val res = if (kids) {
                raw.filter { item ->
                    if (!isKidsSafeItem(item)) return@filter false
                    val cert = item.certification?.trim()?.uppercase().orEmpty()
                    val hasAllowedCert = cert.isNotEmpty() && cert in kidsAllowedRatings
                    val hasCoreKidsGenre = item.genres.any {
                        Regex("\\b(family|kids?|children|animation)\\b", RegexOption.IGNORE_CASE).containsMatchIn(it)
                    }
                    when {
                        hasAllowedCert -> true
                        item.genres.isNotEmpty() -> hasCoreKidsGenre
                        else -> false
                    }
                }
            } else {
                raw
            }
            _state.update { it.copy(searchResults = res, searchLoading = false) }
        }
    }

    fun openTitleDetail(item: MediaItem) {
        _state.update {
            it.copy(
                activePlayback = null,
                selectedActor = null,
                selectedActorCoStars = emptyList(),
                actorLoading = false,
                actorCoStarsLoading = false,
                selectedTitle = item,
                selectedDetails = null,
                seasonEpisodes = emptyList(),
                titleStreams = emptyList(),
                episodeStreams = emptyList(),
                episodeStreamsLoading = false,
                episodeStreamsKey = null,
                selectedSeason = 1,
                detailsLoading = true,
            )
        }
        viewModelScope.launch {
            val details = runCatching { workerApi.fetchTitleDetails(item.type, item.id) }.getOrNull()
            _state.update { it.copy(selectedDetails = details, detailsLoading = false) }
            if (item.isSeries) {
                val firstSeason = details?.seasons?.firstOrNull { it.seasonNumber > 0 }?.seasonNumber ?: 1
                loadSeason(item.id, firstSeason)
            }
            val streamId = details?.imdbId ?: item.imdbId ?: item.id
            val streams = runCatching {
                workerApi.fetchStreamsForTitle(
                    _state.value.addons,
                    item.type,
                    streamId,
                    title = details?.title ?: item.name,
                    releaseYear = if (!item.isSeries) (details?.releaseDate?.take(4) ?: item.releaseInfo) else null,
                )
            }.getOrDefault(emptyList())
            _state.update { it.copy(titleStreams = streams) }
        }
    }

    fun loadSeason(seriesId: String, season: Int) {
        _state.update { it.copy(selectedSeason = season) }
        viewModelScope.launch {
            val eps = runCatching { workerApi.fetchSeasonEpisodes(seriesId, season) }.getOrDefault(emptyList())
            _state.update { it.copy(seasonEpisodes = eps) }
        }
    }

    fun loadEpisodeStreams(item: MediaItem, season: Int, episode: Int) {
        val epKey = "${item.id}:$season:$episode"
        _state.update {
            it.copy(
                episodeStreamsKey = epKey,
                episodeStreamsLoading = true,
                episodeStreams = emptyList(),
            )
        }
        viewModelScope.launch {
            val baseImdb = _state.value.selectedDetails?.imdbId?.takeIf { it.isNotBlank() }
                ?: item.imdbId?.takeIf { it.isNotBlank() }
                ?: item.id
            var streams = runCatching {
                workerApi.fetchStreamsForTitle(
                    _state.value.addons,
                    item.type,
                    "$baseImdb:$season:$episode",
                    title = _state.value.selectedDetails?.title ?: item.name,
                )
            }.getOrDefault(emptyList())
            if (streams.isEmpty() && baseImdb != item.id) {
                streams = runCatching {
                    workerApi.fetchStreamsForTitle(
                        _state.value.addons,
                        item.type,
                        "${item.id}:$season:$episode",
                        title = _state.value.selectedDetails?.title ?: item.name,
                    )
                }.getOrDefault(emptyList())
            }
            val externalOnlyRe = Regex("clearkey|nebula player|plays only in", RegexOption.IGNORE_CASE)
            val playable = streams.filterNot {
                externalOnlyRe.containsMatchIn("${it.rawTitle} ${it.cleanTitle} ${it.subtitle.orEmpty()}")
            }
            _state.update { cur ->
                if (cur.episodeStreamsKey != epKey) cur
                else cur.copy(episodeStreams = playable, episodeStreamsLoading = false)
            }
        }
    }

    fun openActor(actorId: Int) {
        if (actorId <= 0) return
        _state.update {
            it.copy(
                actorLoading = true,
                actorCoStarsLoading = true,
                selectedActorCoStars = emptyList(),
            )
        }
        viewModelScope.launch {
            val profile = runCatching { workerApi.fetchActorProfile(actorId) }.getOrNull()
            _state.update {
                if (profile != null) {
                    it.copy(selectedActor = profile, actorLoading = false)
                } else {
                    it.copy(actorLoading = false, statusBanner = "Could not load actor profile (check TMDB key)")
                }
            }
        }
        viewModelScope.launch {
            val coStars = runCatching { workerApi.fetchActorWorkedWith(actorId) }.getOrDefault(emptyList())
            _state.update {
                if (it.selectedActor?.id == actorId || it.actorLoading) {
                    it.copy(selectedActorCoStars = coStars, actorCoStarsLoading = false)
                } else {
                    it.copy(actorCoStarsLoading = false)
                }
            }
        }
    }

    fun openActorFromPlayer(actorId: Int) {
        // Keep activePlayback alive and paused underneath so Back returns immediately to the paused frame.
        openActor(actorId)
    }

    fun toggleWatchlist(item: MediaItem) {
        val profileId = _state.value.activeProfileId
        val exists = _state.value.watchlist.any { it.id == item.id }
        val next = if (exists) _state.value.watchlist.filterNot { it.id == item.id } else listOf(item) + _state.value.watchlist
        val nowIso = Instant.now().toString()
        val nextAddedAt = store.getWatchlistAddedAt(profileId).toMutableMap()
        val nextTombs = store.getWatchlistTombstones(profileId).toMutableMap()
        if (exists) {
            nextTombs[item.id] = nowIso
        } else {
            nextAddedAt[item.id] = nowIso
        }
        store.saveWatchlist(next, profileId)
        store.saveWatchlistAddedAt(nextAddedAt, profileId)
        store.saveWatchlistTombstones(nextTombs, profileId)
        _state.update { it.copy(watchlist = next, statusBanner = if (exists) "Removed from Watchlist" else "Added to Watchlist") }
        if (_state.value.supabase.isSignedIn && profileId != "default") {
            viewModelScope.launch {
                supabaseSync.syncWatchlist(next, nextAddedAt, nextTombs, profileId)
                if (supabaseSync.sessionExpired) {
                    _state.update { it.copy(cloudSessionExpired = true, syncStatus = "error") }
                }
            }
        }
    }

    fun toggleAddon(addonId: String) {
        val next = _state.value.addons.map { if (it.id == addonId) it.copy(enabled = !it.enabled) else it }
        store.saveAddons(next)
        _state.update { it.copy(addons = next) }
    }

    private var prefetchedNextKey: String? = null
    private var prefetchedNextRequest: PlaybackRequest? = null
    private var prefetchingKey: String? = null
    private var playMediaJob: Job? = null
    private var activePlayRequestId: Long = 0L
    private var sportsScoreboardJob: Job? = null
    private var sportsAddonsJob: Job? = null
    private var sportsMatchJob: Job? = null
    private val sportsScoreboardCache = mutableMapOf<String, Pair<Long, Pair<List<SportLeagueSummary>, List<SportsEvent>>>>()
    private var sportsAddonsLoadedAtMs: Long = 0L

    fun cancelStreamConnecting() {
        activePlayRequestId++
        playMediaJob?.cancel()
        playMediaJob = null
        _state.update { it.copy(streamConnecting = null) }
    }

    private suspend fun resolveNextEpisode(mediaId: String, currentSeason: Int, currentEpisode: Int): EpisodeItem? {
        val currentSeasonEps = _state.value.seasonEpisodes
            .takeIf { it.isNotEmpty() && it.first().season == currentSeason }
            ?: runCatching { workerApi.fetchSeasonEpisodes(mediaId, currentSeason) }.getOrDefault(emptyList())
        val nextInSeason = currentSeasonEps
            .sortedBy { it.episode }
            .firstOrNull { it.episode > currentEpisode }
        if (nextInSeason != null) return nextInSeason
        val nextSeasonEps = runCatching { workerApi.fetchSeasonEpisodes(mediaId, currentSeason + 1) }.getOrDefault(emptyList())
        return nextSeasonEps.sortedBy { it.episode }.firstOrNull()
    }

    private fun attachNextEpisodeAsync(mediaId: String, season: Int, episode: Int) {
        viewModelScope.launch {
            val nextEp = resolveNextEpisode(mediaId, season, episode) ?: return@launch
            _state.update { s ->
                val active = s.activePlayback ?: return@update s
                if (active.mediaId == mediaId && active.season == season && active.episode == episode) {
                    s.copy(activePlayback = active.copy(nextEpisode = nextEp))
                } else {
                    s
                }
            }
        }
    }

    fun prefetchNextEpisode(req: PlaybackRequest) {
        val nextEp = req.nextEpisode ?: return
        val key = "${req.mediaId}:${nextEp.season}:${nextEp.episode}"
        if (prefetchedNextKey == key || prefetchingKey == key) return
        prefetchingKey = key
        viewModelScope.launch {
            try {
                val baseImdb = req.imdbId?.takeIf { it.isNotBlank() } ?: req.mediaId
                val streamId = "$baseImdb:${nextEp.season}:${nextEp.episode}"
                val streams = runCatching {
                    workerApi.fetchStreamsForTitle(
                        _state.value.addons,
                        req.mediaType,
                        streamId,
                        title = req.title,
                    )
                }.getOrDefault(emptyList())
                val chosen = streams.firstOrNull { !it.url.isNullOrBlank() } ?: streams.firstOrNull() ?: return@launch
                val directUrl = if (!chosen.url.isNullOrBlank()) {
                    chosen.url
                } else {
                    runCatching { workerApi.resolveDebridUrl(chosen) }.getOrNull()
                }
                if (directUrl.isNullOrBlank()) return@launch
                val subs = runCatching {
                    workerApi.fetchSubtitles(
                        addons = _state.value.addons,
                        type = req.mediaType,
                        id = streamId,
                        filename = chosen.filename ?: chosen.rawTitle,
                        title = req.title,
                        season = nextEp.season,
                        episode = nextEp.episode,
                        preferredLanguages = listOf(_state.value.appearance.preferredSubLang),
                    )
                }.getOrDefault(emptyList())
                val segs = if (baseImdb.isNotBlank()) {
                    runCatching { workerApi.fetchSegments(baseImdb, req.mediaType, nextEp.season, nextEp.episode) }.getOrNull()
                } else null
                val built = PlaybackRequest(
                    mediaId = req.mediaId,
                    mediaType = req.mediaType,
                    title = req.title,
                    subtitle = "S${"%02d".format(nextEp.season)}E${"%02d".format(nextEp.episode)}${if (nextEp.name.isNotBlank()) " · ${nextEp.name}" else ""}",
                    poster = req.poster,
                    backdrop = nextEp.thumbnail ?: req.backdrop,
                    season = nextEp.season,
                    episode = nextEp.episode,
                    episodeTitle = nextEp.name,
                    url = directUrl,
                    startPositionSec = 0,
                    externalSubtitles = subs,
                    streams = streams,
                    segments = segs,
                    imdbId = baseImdb,
                    originalLanguage = req.originalLanguage,
                    isAnime = req.isAnime,
                    showStatus = req.showStatus,
                    isSeriesFinale = false,
                    cast = req.cast,
                )
                prefetchedNextRequest = built
                prefetchedNextKey = key
                _state.update { s ->
                    val active = s.activePlayback ?: return@update s
                    if (active.mediaId == req.mediaId && active.season == req.season && active.episode == req.episode) {
                        s.copy(activePlayback = active.copy(nextEpisodePrefetched = true))
                    } else {
                        s
                    }
                }
            } finally {
                if (prefetchingKey == key) prefetchingKey = null
            }
        }
    }

    fun playNextEpisode(req: PlaybackRequest) {
        val nextEp = req.nextEpisode ?: return
        val key = "${req.mediaId}:${nextEp.season}:${nextEp.episode}"
        val cached = if (prefetchedNextKey == key) prefetchedNextRequest else null
        prefetchedNextKey = null
        prefetchedNextRequest = null
        prefetchingKey = null
        if (cached != null) {
            playMediaJob?.cancel()
            val reqId = ++activePlayRequestId
            val nextSub = cached.subtitle ?: "S${"%02d".format(nextEp.season)}E${"%02d".format(nextEp.episode)}"
            playMediaJob = viewModelScope.launch {
                // Tear down the outgoing ExoPlayer + SurfaceView + MediaCodec completely BEFORE
                // composing the next episode so two 4K hardware decoders/buffers never coexist in TV RAM.
                _state.update {
                    it.copy(
                        activePlayback = null,
                        statusBanner = null,
                        streamConnecting = StreamConnectingState(
                            title = req.title,
                            subtitle = nextSub,
                            backdrop = cached.backdrop ?: req.backdrop ?: req.poster,
                            stage = "Starting next episode...",
                        ),
                    )
                }
                delay(240L)
                if (reqId != activePlayRequestId) return@launch
                _state.update {
                    it.copy(
                        activePlayback = cached,
                        streamConnecting = null,
                        statusBanner = null,
                    )
                }
                saveWatchProgress(cached, 1, 0)
                attachNextEpisodeAsync(cached.mediaId, nextEp.season, nextEp.episode)
            }
        } else {
            val item = MediaItem(
                id = req.mediaId,
                type = req.mediaType,
                name = req.title,
                poster = req.poster,
                background = req.backdrop,
                imdbId = req.imdbId,
            )
            playMedia(item, nextEp.season, nextEp.episode, nextEp.name, 0)
        }
    }

    fun playMedia(item: MediaItem, season: Int? = null, episode: Int? = null, episodeTitle: String? = null, resumeSec: Int = 0, explicitStream: ResolvedStream? = null) {
        prefetchedNextKey = null
        prefetchedNextRequest = null
        prefetchingKey = null
        playMediaJob?.cancel()
        val reqId = ++activePlayRequestId
        playMediaJob = viewModelScope.launch {
            var resolvedSeason = season
            var resolvedEpisode = episode
            var resolvedEpisodeTitle = episodeTitle
            var resolvedResumeSec = resumeSec
            if (item.isSeries && (resolvedSeason == null || resolvedEpisode == null)) {
                val baseId = canonicalWatchMediaId(item.id)
                val normTitle = normalizeWatchTitle(item.name)
                val existingEp = _state.value.watchHistory.firstOrNull { h ->
                    h.season != null && h.episode != null && (
                        canonicalWatchMediaId(h.mediaId) == baseId ||
                            (normTitle.isNotEmpty() && normalizeWatchTitle(h.title) == normTitle)
                        )
                }
                if (existingEp != null) {
                    resolvedSeason = existingEp.season
                    resolvedEpisode = existingEp.episode
                    resolvedEpisodeTitle = existingEp.episodeTitle
                    if (resolvedResumeSec == 0) resolvedResumeSec = existingEp.positionSec
                } else {
                    resolvedSeason = 1
                    resolvedEpisode = 1
                }
            }
            val epSubtitle = if (resolvedSeason != null && resolvedEpisode != null) {
                "S${"%02d".format(resolvedSeason)}E${"%02d".format(resolvedEpisode)}${if (!resolvedEpisodeTitle.isNullOrBlank()) " · $resolvedEpisodeTitle" else ""}"
            } else null
            val hadActivePlayback = _state.value.activePlayback != null
            _state.update {
                it.copy(
                    activePlayback = null,
                    statusBanner = null,
                    streamConnecting = StreamConnectingState(
                        title = item.name,
                        subtitle = epSubtitle,
                        backdrop = item.background ?: item.poster,
                        stage = "Searching for streams...",
                    ),
                )
            }
            if (hadActivePlayback) {
                delay(240L)
                if (reqId != activePlayRequestId) return@launch
            }
            try {
                var details = _state.value.selectedDetails?.takeIf {
                    it.id == item.id || (!it.imdbId.isNullOrBlank() && it.imdbId == item.imdbId)
                }
                var baseImdb = details?.imdbId ?: item.imdbId ?: item.id
                // Ensure Continue Watching / Hero / Quick-Play TMDB IDs resolve to IMDb IDs before querying addons
                if (!baseImdb.startsWith("tt") && item.id.startsWith("tmdb:")) {
                    val fetchedDetails = runCatching {
                        withTimeoutOrNull(4_500L) { workerApi.fetchTitleDetails(item.type, item.id) }
                    }.getOrNull()
                    if (reqId != activePlayRequestId) return@launch
                    if (fetchedDetails != null) {
                        details = fetchedDetails
                        baseImdb = fetchedDetails.imdbId?.takeIf { it.isNotBlank() } ?: baseImdb
                    }
                }
                val initialCast = details?.cast.orEmpty().ifEmpty { creditsCache["${item.type}:${item.id}"].orEmpty() }
                if (initialCast.isNotEmpty()) {
                    creditsCache["${item.type}:${item.id}"] = initialCast
                }
                val streamId = if (resolvedSeason != null && resolvedEpisode != null) "$baseImdb:$resolvedSeason:$resolvedEpisode" else baseImdb
                val prefetchedTitleStreams = if (
                    explicitStream == null &&
                    !item.isSeries &&
                    _state.value.selectedTitle?.id == item.id &&
                    _state.value.titleStreams.isNotEmpty()
                ) {
                    _state.value.titleStreams
                } else {
                    emptyList()
                }
                var streams = when {
                    explicitStream != null -> {
                        (listOf(explicitStream) + _state.value.titleStreams).distinctBy { it.url ?: it.infoHash ?: it.id }
                    }
                    prefetchedTitleStreams.isNotEmpty() -> prefetchedTitleStreams
                    else -> {
                        runCatching {
                            withTimeoutOrNull(20_000L) {
                                workerApi.fetchStreamsForTitle(
                                    _state.value.addons,
                                    item.type,
                                    streamId,
                                    title = details?.title ?: item.name,
                                    releaseYear = if (!item.isSeries) (details?.releaseDate?.take(4) ?: item.releaseInfo) else null,
                                )
                            }
                        }.getOrNull().orEmpty()
                    }
                }
                if (reqId != activePlayRequestId) return@launch
                if (explicitStream == null && streams.isEmpty() && baseImdb != item.id) {
                    val fallbackId = if (resolvedSeason != null && resolvedEpisode != null) "${item.id}:$resolvedSeason:$resolvedEpisode" else item.id
                    streams = runCatching {
                        withTimeoutOrNull(14_000L) {
                            workerApi.fetchStreamsForTitle(
                                _state.value.addons,
                                item.type,
                                fallbackId,
                                title = details?.title ?: item.name,
                                releaseYear = if (!item.isSeries) (details?.releaseDate?.take(4) ?: item.releaseInfo) else null,
                            )
                        }
                    }.getOrNull().orEmpty()
                    if (reqId != activePlayRequestId) return@launch
                }
                val externalOnlyRe = Regex("clearkey|nebula player|plays only in", RegexOption.IGNORE_CASE)
                val uncachedRe = Regex("⏳|\\buncached\\b|\\bdownload(?:ing)?\\b", RegexOption.IGNORE_CASE)
                val rankedCandidates = if (explicitStream != null) {
                    listOf(explicitStream) + streams.filter { it.id != explicitStream.id }
                } else {
                    val httpPlayable = streams.filter {
                        val u = it.url.orEmpty()
                        (u.startsWith("http://", true) || u.startsWith("https://", true)) &&
                            !externalOnlyRe.containsMatchIn("${it.rawTitle} ${it.cleanTitle} ${it.subtitle.orEmpty()}")
                    }
                    val cachedHttp = httpPlayable.filter { it.isDebridCached }
                    val regularHttp = httpPlayable.filter {
                        !it.isDebridCached &&
                            !uncachedRe.containsMatchIn("${it.rawTitle} ${it.cleanTitle} ${it.subtitle.orEmpty()}")
                    }
                    val uncachedHttp = httpPlayable.filter {
                        !it.isDebridCached &&
                            uncachedRe.containsMatchIn("${it.rawTitle} ${it.cleanTitle} ${it.subtitle.orEmpty()}")
                    }
                    val otherHttp = streams.filter {
                        val u = it.url.orEmpty()
                        (u.startsWith("http://", true) || u.startsWith("https://", true)) && it !in httpPlayable
                    }
                    val hashOnly = streams.filter { it.url.isNullOrBlank() && !it.infoHash.isNullOrBlank() }
                    cachedHttp + regularHttp + uncachedHttp + otherHttp + hashOnly
                }
                if (rankedCandidates.isEmpty()) {
                    _state.update { it.copy(streamConnecting = null, statusBanner = "No playable streams found for ${item.name}") }
                    return@launch
                }
                _state.update {
                    it.copy(
                        streamConnecting = it.streamConnecting?.copy(stage = "Connecting to stream..."),
                    )
                }
                var chosen: ResolvedStream? = null
                var directUrl: String? = null
                for (cand in rankedCandidates.take(3)) {
                    val u = cand.url
                    val resolved = if (!u.isNullOrBlank() && (u.startsWith("http://", true) || u.startsWith("https://", true))) {
                        u
                    } else {
                        runCatching { withTimeoutOrNull(4_000L) { workerApi.resolveDebridUrl(cand) } }.getOrNull()
                    }
                    if (reqId != activePlayRequestId) return@launch
                    if (!resolved.isNullOrBlank()) {
                        chosen = cand
                        directUrl = resolved
                        break
                    }
                }
                if (chosen == null || directUrl.isNullOrBlank()) {
                    _state.update { it.copy(streamConnecting = null, statusBanner = "Stream requires Debrid token (configure on Web/PC)") }
                    return@launch
                }
                val orderedStreams = (listOf(chosen) + rankedCandidates.filter { it.id != chosen.id }).ifEmpty { streams }
                val effectiveGenres = (details?.genres.orEmpty().ifEmpty { item.genres }).map { it.trim().lowercase() }
                val effectiveOrigLang = details?.originalLanguage?.trim()?.lowercase().orEmpty()
                val streamNameHint = "${chosen.rawTitle} ${chosen.filename.orEmpty()}"
                val isAnimeTitle = Regex("^(?:kitsu|mal|anilist|anidb):", RegexOption.IGNORE_CASE).containsMatchIn(item.id) ||
                    effectiveGenres.contains("anime") ||
                    ((effectiveOrigLang == "ja" || effectiveOrigLang == "jpn" || effectiveOrigLang == "japanese") && effectiveGenres.contains("animation")) ||
                    (Regex("\\[(?:subsplease|erai-raws|judas|ember|thora|horriblesubs|mtbb|commie|tsundere-raws|asw|golumpa|bakedfish)\\]", RegexOption.IGNORE_CASE).containsMatchIn(streamNameHint) && (effectiveGenres.contains("animation") || effectiveOrigLang == "ja" || effectiveGenres.isEmpty()))
                val validSeasons = details?.seasons.orEmpty().filter { it.seasonNumber > 0 }
                val lastSeasonSummary = validSeasons.maxByOrNull { it.seasonNumber }
                val isFinale = item.isSeries &&
                    lastSeasonSummary != null &&
                    resolvedSeason != null &&
                    resolvedEpisode != null &&
                    resolvedSeason >= lastSeasonSummary.seasonNumber &&
                    lastSeasonSummary.episodeCount > 0 &&
                    resolvedEpisode >= lastSeasonSummary.episodeCount
                _state.update {
                    it.copy(
                        statusBanner = null,
                        streamConnecting = null,
                        activePlayback = PlaybackRequest(
                            mediaId = item.id,
                            mediaType = item.type,
                            title = item.name,
                            subtitle = epSubtitle ?: chosen.addonName,
                            poster = item.poster,
                            backdrop = item.background,
                            season = resolvedSeason,
                            episode = resolvedEpisode,
                            episodeTitle = resolvedEpisodeTitle,
                            url = directUrl,
                            startPositionSec = resolvedResumeSec,
                            externalSubtitles = emptyList(),
                            externalSubsLoading = true,
                            streams = orderedStreams,
                            segments = null,
                            imdbId = baseImdb,
                            originalLanguage = details?.originalLanguage,
                            isAnime = isAnimeTitle,
                            showStatus = details?.status,
                            isSeriesFinale = isFinale,
                            cast = initialCast,
                        ),
                    )
                }
                // Fetch ALL external subtitle addons asynchronously (generous 18s timeout so slow addons like
                // SubSense / AIOStreams / OpenSubtitles always load and attach via buffer-preserving sidecar).
                launch {
                    val fetchedSubs = runCatching {
                        withTimeoutOrNull(18_000L) {
                            workerApi.fetchSubtitles(
                                addons = _state.value.addons,
                                type = item.type,
                                id = streamId,
                                filename = chosen.filename ?: chosen.rawTitle,
                                title = details?.title ?: item.name,
                                releaseYear = (details?.releaseDate ?: item.releaseInfo)?.take(4),
                                season = resolvedSeason,
                                episode = resolvedEpisode,
                                preferredLanguages = listOf(_state.value.appearance.preferredSubLang),
                            )
                        }
                    }.getOrNull().orEmpty()
                    _state.update {
                        val ap = it.activePlayback
                        if (
                            ap != null &&
                            ap.mediaId == item.id &&
                            ap.season == resolvedSeason &&
                            ap.episode == resolvedEpisode
                        ) {
                            it.copy(
                                activePlayback = ap.copy(
                                    externalSubtitles = fetchedSubs.ifEmpty { ap.externalSubtitles },
                                    externalSubsLoading = false,
                                ),
                            )
                        } else {
                            it
                        }
                    }
                }
                if (baseImdb.isNotBlank()) {
                    launch {
                        val segs = runCatching {
                            withTimeoutOrNull(4_000L) {
                                workerApi.fetchSegments(baseImdb, item.type, resolvedSeason, resolvedEpisode)
                            }
                        }.getOrNull()
                        if (segs != null) {
                            _state.update {
                                val ap = it.activePlayback
                                if (ap != null && ap.mediaId == item.id && ap.url == directUrl) {
                                    it.copy(activePlayback = ap.copy(segments = segs))
                                } else {
                                    it
                                }
                            }
                        }
                    }
                }
                if (item.isSeries && resolvedSeason != null && resolvedEpisode != null) {
                    attachNextEpisodeAsync(item.id, resolvedSeason, resolvedEpisode)
                }
                // Prefetch cast credits in background when started from Continue Watching / Hero quick-play
                if (initialCast.isEmpty()) {
                    launch {
                        val fetched = ensureCastFor(item.type, item.id, baseImdb)
                        if (fetched.isNotEmpty()) {
                            _state.update {
                                if (it.activePlayback?.mediaId == item.id) {
                                    it.copy(activePlayback = it.activePlayback.copy(cast = fetched))
                                } else {
                                    it
                                }
                            }
                        }
                    }
                }
            } finally {
                if (reqId == activePlayRequestId) {
                    _state.update { it.copy(streamConnecting = null) }
                }
            }
        }
    }

    fun playContinueWatching(entry: WatchHistoryEntry) {
        val item = MediaItem(id = entry.mediaId, type = entry.mediaType, name = entry.title, poster = entry.poster, background = entry.backdrop)
        playMedia(item, entry.season, entry.episode, entry.episodeTitle, entry.positionSec)
    }

    fun openCwMenu(entry: WatchHistoryEntry?) {
        _state.update { it.copy(cwMenuEntry = entry) }
    }

    fun saveWatchProgress(req: PlaybackRequest, positionSec: Int, durationSec: Int) {
        if (req.isLive || req.mediaType == "wetube" || req.mediaType == "sports") return
        val isSeries = req.mediaType.equals("series", ignoreCase = true) || req.mediaType.equals("tv", ignoreCase = true)
        val entry = WatchHistoryEntry(
            mediaId = req.mediaId,
            mediaType = req.mediaType,
            title = req.title,
            poster = req.poster,
            backdrop = req.backdrop,
            season = req.season,
            episode = req.episode,
            episodeTitle = req.episodeTitle,
            positionSec = positionSec,
            durationSec = durationSec,
            updatedAt = Instant.now().toString(),
        )
        if (durationSec > 60 && positionSec.toFloat() / durationSec.toFloat() >= 0.85f) {
            markEpisodeWatched(req.mediaId, req.imdbId, req.season, req.episode)
        }
        val finishedMovie = !isSeries && durationSec >= 300 &&
            (positionSec.toFloat() / durationSec.toFloat() >= 0.90f || (durationSec - positionSec) <= 180)
        val endedOrCanceledShow = req.showStatus?.trim()?.lowercase() in setOf("ended", "canceled", "cancelled")
        val finishedEndedSeries = isSeries && req.isSeriesFinale && endedOrCanceledShow &&
            durationSec >= 120 && positionSec.toFloat() / durationSec.toFloat() >= 0.90f
        // Finished movies (and finished finales of Ended/Canceled shows) auto-remove from Continue Watching.
        // Active / returning TV shows ALWAYS stay on Continue Watching.
        if (finishedMovie || finishedEndedSeries) {
            removeWatchHistory(entry)
            return
        }
        val superseded = _state.value.watchHistory.filter { isSameWatchShow(it, entry) }
        val filtered = _state.value.watchHistory.filterNot { isSameWatchShow(it, entry) }
        val next = (listOf(entry) + filtered).take(60)
        store.saveWatchHistory(next)
        _state.update { it.copy(watchHistory = next) }
        viewModelScope.launch {
            supabaseSync.upsertWatchProgress(entry)
            for (old in superseded) {
                if (old.mediaId != entry.mediaId || old.season != entry.season || old.episode != entry.episode) {
                    runCatching { supabaseSync.deleteWatchProgress(old.mediaId, old.season, old.episode) }
                }
            }
        }
    }

    fun markEpisodeWatched(mediaId: String, imdbId: String?, season: Int?, episode: Int?) {
        val keys = if (season != null && episode != null) {
            episodeWatchedKeys(mediaId, imdbId, season, episode)
        } else {
            buildList {
                val base = canonicalWatchMediaId(mediaId)
                if (base.isNotEmpty()) add(base)
                val imdbBase = imdbId?.let { canonicalWatchMediaId(it) }.orEmpty()
                if (imdbBase.isNotEmpty() && imdbBase != base) add(imdbBase)
            }
        }
        if (keys.isEmpty()) return
        val cur = _state.value.watchedIds
        val fresh = keys.filter { it !in cur }
        if (fresh.isEmpty()) return
        val next = (fresh + cur).take(1500).toSet()
        store.saveWatchedIds(next)
        _state.update { it.copy(watchedIds = next) }
        viewModelScope.launch { supabaseSync.syncWatchedIds(next) }
    }

    fun toggleEpisodeWatched(item: MediaItem, imdbId: String?, season: Int, episode: Int) {
        val keys = episodeWatchedKeys(item.id, imdbId, season, episode)
        if (keys.isEmpty()) return
        val cur = _state.value.watchedIds
        val currentlyWatched = isEpisodeWatched(cur, item.id, imdbId, season, episode)
        val tag = "S${"%02d".format(season)}E${"%02d".format(episode)}"
        val next = if (currentlyWatched) {
            cur - keys.toSet()
        } else {
            (keys + cur).take(1500).toSet()
        }
        store.saveWatchedIds(next)
        _state.update {
            it.copy(
                watchedIds = next,
                statusBanner = if (currentlyWatched) "Marked $tag unwatched" else "Marked $tag watched",
            )
        }
        viewModelScope.launch { supabaseSync.syncWatchedIds(next) }
    }

    fun removeWatchHistory(entry: WatchHistoryEntry) {
        val removed = _state.value.watchHistory.filter { isSameWatchShow(it, entry) }
        val next = _state.value.watchHistory.filterNot { isSameWatchShow(it, entry) }
        val nowIso = Instant.now().toString()
        val profileId = _state.value.activeProfileId
        val nextTombs = store.getWatchHistoryTombstones(profileId).toMutableMap()
        nextTombs["${entry.mediaId}:${entry.season ?: 0}:${entry.episode ?: 0}"] = nowIso
        for (old in removed) {
            nextTombs["${old.mediaId}:${old.season ?: 0}:${old.episode ?: 0}"] = nowIso
        }
        store.saveWatchHistory(next, profileId)
        store.saveWatchHistoryTombstones(nextTombs, profileId)
        _state.update { it.copy(watchHistory = next, cwMenuEntry = null) }
        viewModelScope.launch {
            if (removed.isNotEmpty()) {
                for (old in removed) {
                    runCatching { supabaseSync.deleteWatchProgress(old.mediaId, old.season, old.episode, profileId) }
                }
            } else {
                supabaseSync.deleteWatchProgress(entry.mediaId, entry.season, entry.episode, profileId)
            }
            supabaseSync.syncWatchHistoryTombstones(nextTombs, profileId)
        }
    }

    fun clearAllWatchHistory() {
        val profileId = _state.value.activeProfileId
        val nowIso = Instant.now().toString()
        val nextTombs = mapOf("*" to nowIso)
        store.saveWatchHistory(emptyList(), profileId)
        store.saveWatchHistoryTombstones(nextTombs, profileId)
        _state.update { it.copy(watchHistory = emptyList(), cwMenuEntry = null, statusBanner = "Watch history cleared") }
        viewModelScope.launch {
            supabaseSync.clearAllWatchHistory(profileId)
            supabaseSync.syncWatchHistoryTombstones(nextTombs, profileId)
        }
    }

    fun refreshLiveTv() {
        if (!_state.value.workerConfigured) return
        viewModelScope.launch {
            _state.update { it.copy(liveLoading = true) }
            val presets = workerApi.fetchPublicIptvPresets()
            val validIds = presets.map { it.id }.toSet()
            val curPresets = _state.value.enabledPresets
            val sanitized = if (validIds.isNotEmpty()) curPresets.filter { it in validIds } else emptyList()
            if (sanitized != curPresets) {
                store.saveEnabledPublicPresets(sanitized)
            }

            val playlists = store.getPlaylists().filter { it.enabled && it.url.isNotBlank() }
            val mergedChannels = mutableListOf<LiveChannel>()
            var nowPlaying: Map<String, LiveNowNext> = emptyMap()

            coroutineScope {
                val publicDef = async {
                    runCatching { workerApi.fetchPublicChannels(sanitized, validIds) }
                        .getOrDefault(emptyList<LiveChannel>() to emptyMap())
                }
                val byoDefs = playlists.map { pl ->
                    async { runCatching { workerApi.fetchM3uPlaylistChannels(pl) }.getOrDefault(emptyList()) }
                }
                val byoAll = byoDefs.awaitAll().flatten()
                val (pubCh, pubNow) = publicDef.await()
                nowPlaying = pubNow
                val seen = mutableSetOf<String>()
                for (ch in (byoAll + pubCh)) {
                    val key = ch.url.trim().lowercase()
                    if (seen.add(key)) mergedChannels.add(ch)
                }
            }

            _state.update {
                it.copy(
                    livePresets = presets.ifEmpty { it.livePresets },
                    enabledPresets = sanitized,
                    liveChannels = mergedChannels,
                    liveNowPlaying = nowPlaying,
                    liveLoading = false,
                )
            }
        }
    }

    fun toggleLivePreset(presetId: String) {
        val cur = _state.value.enabledPresets
        val next = if (presetId in cur) cur - presetId else (cur + presetId).takeLast(4)
        store.saveEnabledPublicPresets(next)
        _state.update { it.copy(enabledPresets = next) }
        refreshLiveTv()
    }

    fun toggleFavoriteChannel(ch: LiveChannel) {
        val cur = _state.value.favoriteChannels
        val exists = ch.id in cur
        val next = if (exists) cur - ch.id else cur + ch.id
        store.saveFavoriteChannels(next)
        _state.update {
            it.copy(
                favoriteChannels = next,
                statusBanner = if (exists) "Removed ${ch.cleanName.ifBlank { ch.name }} from favorites" else "Added ${ch.cleanName.ifBlank { ch.name }} to favorites",
            )
        }
    }

    fun playLiveChannel(ch: LiveChannel) {
        _state.update {
            it.copy(
                activePlayback = PlaybackRequest(
                    mediaId = ch.id,
                    mediaType = "channel",
                    title = ch.cleanName.ifBlank { ch.name },
                    subtitle = ch.groupTitle,
                    poster = ch.logo,
                    url = ch.url,
                    isLive = true,
                ),
            )
        }
    }

    fun refreshSports(sport: String = _state.value.sportsSport, league: String = "all", force: Boolean = false) {
        if (!_state.value.workerConfigured) return
        store.saveLastSport(sport)
        sportsScoreboardJob?.cancel()
        val now = System.currentTimeMillis()
        val cached = sportsScoreboardCache[sport]
        if (!force && cached != null && (now - cached.first) < 60_000L) {
            _state.update {
                it.copy(
                    sportsSport = sport,
                    sportsLeagueFilter = league,
                    sportsLeagues = cached.second.first,
                    sportsEvents = cached.second.second,
                    sportsLoading = false,
                )
            }
        } else {
            _state.update { it.copy(sportsSport = sport, sportsLeagueFilter = league, sportsLoading = true) }
            sportsScoreboardJob = viewModelScope.launch {
                val res = runCatching {
                    withTimeoutOrNull(10_000L) { workerApi.fetchScoreboard(sport, "all") }
                }.getOrNull()
                if (res != null) {
                    sportsScoreboardCache[sport] = System.currentTimeMillis() to res
                }
                if (_state.value.sportsSport == sport) {
                    _state.update {
                        it.copy(
                            sportsLeagues = res?.first ?: it.sportsLeagues,
                            sportsEvents = res?.second ?: it.sportsEvents,
                            sportsLoading = false,
                        )
                    }
                }
            }
        }
        refreshSportsAddons(force = force)
    }

    private fun refreshSportsAddons(force: Boolean = false) {
        val now = System.currentTimeMillis()
        if (!force && _state.value.sportsAddonItems.isNotEmpty() && (now - sportsAddonsLoadedAtMs) < 300_000L) {
            return
        }
        if (!force && sportsAddonsJob?.isActive == true) {
            return
        }
        if (force) sportsAddonsJob?.cancel()
        _state.update { it.copy(sportsAddonsLoading = true) }
        val addonsSnapshot = _state.value.addons
        sportsAddonsJob = viewModelScope.launch {
            val addonItems = runCatching {
                withTimeoutOrNull(12_000L) { workerApi.fetchSportsAddonCatalogs(addonsSnapshot) }
            }.getOrNull()
            if (addonItems != null) {
                sportsAddonsLoadedAtMs = System.currentTimeMillis()
            }
            _state.update {
                val nextItems = when {
                    addonItems == null -> it.sportsAddonItems
                    addonItems.isEmpty() && force && addonsSnapshot.isNotEmpty() -> it.sportsAddonItems
                    else -> addonItems
                }
                it.copy(
                    sportsAddonItems = nextItems,
                    sportsAddonsLoading = false,
                )
            }
        }
    }

    fun selectSportsLeagueFilter(leagueSlug: String) {
        _state.update { it.copy(sportsLeagueFilter = leagueSlug) }
    }

    fun toggleFavoriteSport(sportKey: String) {
        val cur = _state.value.favoriteSports
        val exists = sportKey in cur
        val next = if (exists) cur - sportKey else listOf(sportKey) + cur
        store.saveFavoriteSports(next)
        _state.update {
            it.copy(
                favoriteSports = next,
                statusBanner = if (exists) "Removed from favorite sports" else "Added to favorite sports",
            )
        }
    }

    fun openSportsMatch(event: SportsEvent) {
        sportsMatchJob?.cancel()
        _state.update {
            it.copy(
                selectedMatch = event,
                selectedMatchSummary = null,
                selectedMatchStreams = emptyList(),
                selectedMatchHealth = emptyMap(),
                selectedMatchLoading = true,
            )
        }
        sportsMatchJob = viewModelScope.launch {
            launch {
                val summary = runCatching { workerApi.fetchSportsMatchSummary(event.sport, event.leagueId, event.id) }.getOrNull()
                if (_state.value.selectedMatch?.id == event.id && summary != null) {
                    _state.update { it.copy(selectedMatchSummary = summary) }
                }
            }
            val streams = runCatching { workerApi.fetchSportsStreams(event, _state.value.addons) }.getOrDefault(emptyList())
            if (_state.value.selectedMatch?.id != event.id) return@launch
            _state.update {
                it.copy(
                    selectedMatchStreams = streams,
                    selectedMatchLoading = false,
                )
            }
            // Prioritize reliable providers (Nebula Sports -> Sports Streams -> other -> Nuvio) before
            // round-robin bucketing across (addonName, hostname), then probe directly from the TV's residential IP.
            fun sportsProviderPriority(addonName: String): Int {
                val n = addonName.lowercase()
                return when {
                    n.contains("nebula") -> 3
                    n.contains("sports streams") || n.contains("highfly") -> 2
                    n.contains("nuvio") -> 0
                    else -> 1
                }
            }
            val prioritizedStreams = streams.sortedByDescending { sportsProviderPriority(it.addonName) }
            val buckets = linkedMapOf<String, MutableList<String>>()
            for (s in prioritizedStreams) {
                val u = s.url?.takeIf { it.startsWith("http", true) } ?: continue
                val host = runCatching { java.net.URI(u).host?.lowercase() }.getOrNull().orEmpty().ifBlank { "other" }
                val key = "${s.addonName}|$host"
                buckets.getOrPut(key) { mutableListOf() }.add(u)
            }
            val sampled = mutableListOf<String>()
            val seenSampled = mutableSetOf<String>()
            var round = 0
            while (sampled.size < 64) {
                var added = false
                for (list in buckets.values) {
                    if (round < list.size && sampled.size < 64) {
                        val candidate = list[round]
                        if (seenSampled.add(candidate)) sampled.add(candidate)
                        added = true
                    }
                }
                if (!added) break
                round++
            }
            if (sampled.isNotEmpty()) {
                val merged = workerApi.probeSportsStreamsDirect(sampled).toMutableMap()
                // Infer failing status only on non-shared hosts where >= 4 hard transport failures occurred and 0 passed.
                val sharedProxyHosts = setOf(
                    "nuviosports.xyz",
                    "sports.nebulapro.xyz",
                    "sports.highfly.to",
                    "addon.plavio.site",
                )
                val hostOk = mutableMapOf<String, Int>()
                val hostHardDead = mutableMapOf<String, Int>()
                val hostReason = mutableMapOf<String, String>()
                merged.forEach { (u, info) ->
                    val host = runCatching { java.net.URI(u).host?.lowercase() }.getOrNull().orEmpty()
                    if (host.isBlank()) return@forEach
                    when {
                        info.status == "ok" -> hostOk[host] = (hostOk[host] ?: 0) + 1
                        info.status == "blocked" || info.reason == "Unreachable" || info.reason == "Timeout" -> {
                            hostHardDead[host] = (hostHardDead[host] ?: 0) + 1
                            if (!hostReason.containsKey(host) && !info.reason.isNullOrBlank()) {
                                hostReason[host] = info.reason
                            }
                        }
                    }
                }
                streams.forEach { s ->
                    val u = s.url?.takeIf { it.startsWith("http", true) } ?: return@forEach
                    if (merged.containsKey(u)) return@forEach
                    val host = runCatching { java.net.URI(u).host?.lowercase() }.getOrNull().orEmpty()
                    if (host.isNotBlank() && host !in sharedProxyHosts && (hostOk[host] ?: 0) == 0 && (hostHardDead[host] ?: 0) >= 4) {
                        val r = hostReason[host]
                        merged[u] = StreamHealthInfo(
                            url = u,
                            status = "dead",
                            reason = if (r != null) "Host failing ($r)" else "Host failing",
                        )
                    }
                }
                if (_state.value.selectedMatch?.id == event.id) {
                    _state.update { it.copy(selectedMatchHealth = merged) }
                }
            }
        }
    }

    fun closeSportsMatch() {
        _state.update {
            it.copy(
                selectedMatch = null,
                selectedMatchSummary = null,
                selectedMatchStreams = emptyList(),
                selectedMatchHealth = emptyMap(),
                selectedMatchLoading = false,
            )
        }
    }

    fun playSportsStream(event: SportsEvent, stream: ResolvedStream, rankedStreams: List<ResolvedStream>? = null) {
        val url = stream.url
        if (url.isNullOrBlank()) {
            _state.update { it.copy(statusBanner = "Stream URL unavailable") }
            return
        }
        _state.update {
            it.copy(
                multiViewOpen = false,
                activePlayback = PlaybackRequest(
                    mediaId = event.id,
                    mediaType = "sports",
                    title = "${event.away.shortName.ifBlank { event.away.name }} @ ${event.home.shortName.ifBlank { event.home.name }}",
                    subtitle = "${event.leagueLabel} · ${stream.addonName.ifBlank { stream.cleanTitle }}",
                    url = url,
                    isLive = true,
                    streams = rankedStreams ?: it.selectedMatchStreams.take(25),
                ),
            )
        }
    }

    fun toggleMultiViewStream(event: SportsEvent, stream: ResolvedStream) {
        val url = stream.url?.takeIf { it.isNotBlank() }
        if (url == null) {
            _state.update { it.copy(statusBanner = "Stream URL unavailable for Multi-View") }
            return
        }
        val slotId = "${event.id}:$url"
        val cur = _state.value.multiViewSlots
        val exists = cur.any { it.id == slotId }
        if (exists) {
            val next = cur.filterNot { it.id == slotId }
            _state.update {
                it.copy(
                    multiViewSlots = next,
                    multiViewOpen = if (next.isEmpty()) false else it.multiViewOpen,
                    statusBanner = "Removed from Multi-View (${next.size}/4)",
                )
            }
            return
        }
        if (cur.size >= 4) {
            _state.update { it.copy(statusBanner = "Multi-View is full (max 4 games)") }
            return
        }
        val title = "${event.away.shortName.ifBlank { event.away.name }} @ ${event.home.shortName.ifBlank { event.home.name }}"
        val subtitle = "${event.leagueLabel} · ${stream.addonName.ifBlank { stream.cleanTitle }}"
        val next = cur + SportsMultiViewSlot(
            id = slotId,
            title = title,
            subtitle = subtitle,
            url = url,
            match = event,
            stream = stream,
        )
        _state.update {
            it.copy(
                multiViewSlots = next,
                statusBanner = "Added to Multi-View (${next.size}/4)",
            )
        }
    }

    fun toggleMultiViewAddonItem(item: SportsAddonItem) {
        val existingId = "addon:${item.id}"
        val cur = _state.value.multiViewSlots
        if (cur.any { it.id == existingId }) {
            val next = cur.filterNot { it.id == existingId }
            _state.update {
                it.copy(
                    multiViewSlots = next,
                    multiViewOpen = if (next.isEmpty()) false else it.multiViewOpen,
                    statusBanner = "Removed ${item.title} from Multi-View (${next.size}/4)",
                )
            }
            return
        }
        if (cur.size >= 4) {
            _state.update { it.copy(statusBanner = "Multi-View is full (max 4 games)") }
            return
        }
        val direct = item.directUrl
        if (!direct.isNullOrBlank()) {
            val next = cur + SportsMultiViewSlot(
                id = existingId,
                title = item.title,
                subtitle = item.addonName,
                url = direct,
            )
            _state.update { it.copy(multiViewSlots = next, statusBanner = "Added ${item.title} to Multi-View (${next.size}/4)") }
            return
        }
        viewModelScope.launch {
            _state.update { it.copy(statusBanner = "Adding ${item.title} to Multi-View...") }
            val streams = runCatching { workerApi.resolveSportsAddonStream(item) }.getOrDefault(emptyList())
            val first = streams.firstOrNull { !it.url.isNullOrBlank() }
            if (first?.url.isNullOrBlank()) {
                _state.update { it.copy(statusBanner = "No live stream available for ${item.title}") }
                return@launch
            }
            _state.update { stateNow ->
                if (stateNow.multiViewSlots.size >= 4 || stateNow.multiViewSlots.any { it.id == existingId }) {
                    stateNow.copy(statusBanner = null)
                } else {
                    val next = stateNow.multiViewSlots + SportsMultiViewSlot(
                        id = existingId,
                        title = item.title,
                        subtitle = first.addonName.ifBlank { item.addonName },
                        url = first.url,
                        stream = first,
                    )
                    stateNow.copy(
                        multiViewSlots = next,
                        statusBanner = "Added ${item.title} to Multi-View (${next.size}/4)",
                    )
                }
            }
        }
    }

    fun removeMultiViewSlot(slotId: String) {
        val next = _state.value.multiViewSlots.filterNot { it.id == slotId }
        _state.update {
            it.copy(
                multiViewSlots = next,
                multiViewOpen = if (next.isEmpty()) false else it.multiViewOpen,
            )
        }
    }

    fun openMultiView() {
        if (_state.value.multiViewSlots.isEmpty()) {
            _state.update {
                it.copy(statusBanner = "Open a live game and select + Multi on up to 4 streams to launch Multi-View")
            }
            return
        }
        _state.update { it.copy(multiViewOpen = true, selectedMatch = null) }
    }

    fun closeMultiView() {
        _state.update { it.copy(multiViewOpen = false) }
    }

    fun clearMultiView() {
        _state.update { it.copy(multiViewSlots = emptyList(), multiViewOpen = false, statusBanner = "Multi-View cleared") }
    }

    fun openMultiViewSlotFullscreen(slot: SportsMultiViewSlot) {
        _state.update {
            it.copy(
                multiViewOpen = false,
                activePlayback = PlaybackRequest(
                    mediaId = slot.match?.id ?: slot.id,
                    mediaType = "sports",
                    title = slot.title,
                    subtitle = slot.subtitle,
                    url = slot.url,
                    isLive = true,
                ),
            )
        }
    }

    fun playSportsAddonItem(item: SportsAddonItem) {
        val direct = item.directUrl
        if (!direct.isNullOrBlank()) {
            _state.update {
                it.copy(
                    activePlayback = PlaybackRequest(
                        mediaId = item.id,
                        mediaType = "sports",
                        title = item.title,
                        subtitle = item.addonName,
                        poster = item.logo ?: item.poster,
                        url = direct,
                        isLive = !item.isReplay,
                    ),
                )
            }
            return
        }
        viewModelScope.launch {
            _state.update { it.copy(statusBanner = "Resolving stream for ${item.title}...") }
            val streams = runCatching { workerApi.resolveSportsAddonStream(item) }.getOrDefault(emptyList())
            val first = streams.firstOrNull { !it.url.isNullOrBlank() }
            if (first?.url.isNullOrBlank()) {
                _state.update { it.copy(statusBanner = "No playable streams found for ${item.title}") }
                return@launch
            }
            _state.update {
                it.copy(
                    statusBanner = null,
                    activePlayback = PlaybackRequest(
                        mediaId = item.id,
                        mediaType = "sports",
                        title = item.title,
                        subtitle = first.addonName.ifBlank { item.addonName },
                        poster = item.logo ?: item.poster,
                        url = first.url,
                        isLive = !item.isReplay,
                        streams = streams,
                    ),
                )
            }
        }
    }

    fun refreshWeTube(category: String = _state.value.wetubeCategory, query: String? = null) {
        if (!_state.value.workerConfigured) return
        _state.update { it.copy(wetubeCategory = category, wetubeLoading = true) }
        viewModelScope.launch {
            val kids = _state.value.isKids || _state.value.appearance.wetubeKidsMode
            val vids = if (!query.isNullOrBlank()) {
                workerApi.searchWeTube(query.trim(), kids)
            } else {
                workerApi.fetchWeTubeTrending(category, kids)
            }
            _state.update { it.copy(wetubeVideos = vids, wetubeLoading = false) }
        }
    }

    fun playWeTubeVideo(v: WeTubeVideo) {
        viewModelScope.launch {
            _state.update { it.copy(statusBanner = "Loading video...") }
            val res = workerApi.fetchWeTubeStream(v.videoId)
            val url = res?.hlsUrl ?: res?.streams?.firstOrNull { !it.url.isNullOrBlank() }?.url
            if (res == null || url.isNullOrBlank()) {
                _state.update { it.copy(statusBanner = "Could not resolve direct stream for this video") }
                return@launch
            }
            val nextHist = (listOf(v) + _state.value.wetubeHistory.filterNot { it.videoId == v.videoId }).take(50)
            store.saveWeTubeHistory(nextHist)
            _state.update {
                it.copy(
                    statusBanner = null,
                    wetubeHistory = nextHist,
                    activePlayback = PlaybackRequest(
                        mediaId = v.videoId,
                        mediaType = "wetube",
                        title = res.title.ifBlank { v.title },
                        subtitle = res.author.ifBlank { v.author },
                        poster = v.thumbnail,
                        url = url,
                        isLive = v.isLive,
                        streams = res.streams,
                        sponsorSegments = if (_state.value.appearance.wetubeSponsorBlock) res.sponsorSegments else emptyList(),
                    ),
                )
            }
        }
    }

    fun checkForUpdates(silent: Boolean = false) {
        viewModelScope.launch {
            if (!silent) _state.update { it.copy(updateStatus = "Checking for updates...") }
            val res = updater.checkForUpdate()
            _state.update {
                it.copy(
                    updateLatest = res.latest,
                    updateAvailable = res.updateAvailable,
                    updateStatus = when {
                        res.error != null -> if (silent) null else "Check failed: ${res.error}"
                        res.updateAvailable && res.latest != null -> "Update v${res.latest.version} (build ${res.latest.buildNumber}) available!"
                        silent -> null
                        else -> "You're up to date!"
                    },
                )
            }
        }
    }

    fun installLatestUpdate() {
        val asset = _state.value.updateLatest ?: return
        viewModelScope.launch {
            val result = updater.downloadAndInstall(asset) { pct, msg ->
                _state.update { it.copy(updateProgress = pct, updateStatus = msg) }
            }
            result.onFailure { err ->
                _state.update { it.copy(updateProgress = 0, updateStatus = err.message ?: "Update failed") }
            }
        }
    }
}
