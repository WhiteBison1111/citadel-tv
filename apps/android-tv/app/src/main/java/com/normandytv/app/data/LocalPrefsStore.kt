package com.normandytv.app.data

import android.content.Context
import kotlinx.serialization.encodeToString

class LocalPrefsStore(context: Context) {
    private val prefs = context.getSharedPreferences("citadel_tv_prefs", Context.MODE_PRIVATE)
    private val cachePrefs = context.getSharedPreferences("citadel_tv_swr_cache", Context.MODE_PRIVATE)

    companion object {
        const val FRESH_MS = 30 * 60_000L
        const val STALE_MS = 6 * 3600_000L
    }

    fun getByok(): ByokConfig = decode("byok") ?: ByokConfig()
    fun saveByok(cfg: ByokConfig) = encode("byok", cfg)

    fun getSupabase(): SupabaseConfig = decode("supabase") ?: SupabaseConfig()
    fun saveSupabase(cfg: SupabaseConfig) = encode("supabase", cfg)

    fun getActiveProfileId(): String = prefs.getString("active_profile_id", "default") ?: "default"
    fun saveActiveProfileId(id: String) {
        prefs.edit().putString("active_profile_id", id).apply()
    }

    /** Device-local default profile ID (never synced to Supabase so each TV/device can pin its own). */
    fun getDeviceDefaultProfileId(): String? =
        prefs.getString("device_default_profile_id", null)?.takeIf { it.isNotBlank() }

    fun saveDeviceDefaultProfileId(id: String?) {
        prefs.edit().apply {
            if (id.isNullOrBlank()) remove("device_default_profile_id")
            else putString("device_default_profile_id", id)
        }.apply()
    }

    fun getProfileOrder(): List<String> = decode("profile_order") ?: emptyList()
    fun saveProfileOrder(ids: List<String>) = encode("profile_order", ids)

    fun applyProfileOrder(profiles: List<UserProfile>, order: List<String> = getProfileOrder()): List<UserProfile> {
        if (order.isEmpty() || profiles.size <= 1) return profiles
        val indexById = order.withIndex().associate { (idx, id) -> id to idx }
        return profiles.withIndex()
            .sortedWith(compareBy({ indexById[it.value.id] ?: Int.MAX_VALUE }, { it.index }))
            .map { it.value }
    }

    fun getProfiles(): List<UserProfile> = decode("profiles") ?: listOf(UserProfile())
    fun saveProfiles(items: List<UserProfile>) = encode("profiles", items)

    private fun pKey(base: String, profileId: String = getActiveProfileId()): String = "p_${profileId}__$base"

    private fun primaryAdultProfileId(profiles: List<UserProfile> = getProfiles()): String =
        profiles.firstOrNull { !it.isKids }?.id ?: profiles.firstOrNull()?.id ?: "default"

    private fun isPrimaryProfile(profileId: String): Boolean =
        profileId == "default" || profileId == primaryAdultProfileId()

    private inline fun <reified T> decodeProfile(base: String, profileId: String = getActiveProfileId()): T? {
        val scoped = decode<T>(pKey(base, profileId))
        if (scoped != null) return scoped
        return if (isPrimaryProfile(profileId)) decode<T>(base) else null
    }

    private inline fun <reified T> encodeProfile(base: String, value: T, profileId: String = getActiveProfileId()) {
        encode(pKey(base, profileId), value)
    }

    fun getAppearanceUpdatedAt(profileId: String = getActiveProfileId()): Long =
        prefs.getLong(pKey("appearance_ts", profileId), 0L)

    fun saveAppearanceUpdatedAt(tsMs: Long, profileId: String = getActiveProfileId()) {
        prefs.edit().putLong(pKey("appearance_ts", profileId), tsMs).apply()
    }

    /**
     * One-time recovery of pre-v2.1.62 unscoped TV preferences & watch history into the primary
     * adult profile so updating across v2.1.62 never loses theme color, card size, or watch history.
     * Legacy keys are left intact (read-only) as a safety net.
     */
    fun recoverLegacyProfileDataIfNeeded(profiles: List<UserProfile> = getProfiles()): Boolean {
        if (prefs.getBoolean("legacy_profile_recovery_v1", false)) return false
        val primaryId = primaryAdultProfileId(profiles)
        var recovered = false

        val legacyApp = decode<AppearancePrefs>("appearance")
        if (legacyApp != null) {
            val upgraded = if (legacyApp.audioBoostDb == 6) legacyApp.copy(audioBoostDb = 10) else legacyApp
            saveAppearance(upgraded, primaryId)
            saveAppearanceUpdatedAt(System.currentTimeMillis(), primaryId)
            recovered = true
        }

        val legacyHistory = decode<List<WatchHistoryEntry>>("watch_history")
        if (!legacyHistory.isNullOrEmpty()) {
            val current = getWatchHistory(primaryId)
            val merged = dedupeWatchHistory(legacyHistory + current).first
            saveWatchHistory(merged, primaryId)
            recovered = true
        }

        val legacyWatchlist = decode<List<MediaItem>>("watchlist")
        if (!legacyWatchlist.isNullOrEmpty()) {
            val merged = (legacyWatchlist + getWatchlist(primaryId)).distinctBy { it.id }
            saveWatchlist(merged, primaryId)
            recovered = true
        }

        val legacyWatched = decode<List<String>>("watched_ids")
        if (!legacyWatched.isNullOrEmpty()) {
            val merged = (legacyWatched.toSet() + getWatchedIds(primaryId)).take(1500).toSet()
            saveWatchedIds(merged, primaryId)
            recovered = true
        }

        val legacyTaste = decode<ProfileTasteState>("taste_profile")
        if (legacyTaste != null) {
            val currentTaste = getTasteProfile(primaryId)
            if (currentTaste.seedFavorites.isEmpty() && currentTaste.ratings.isEmpty()) {
                saveTasteProfile(legacyTaste, primaryId)
                recovered = true
            }
        }

        val legacyAddons = decode<List<InstalledAddon>>("addons")
        if (!legacyAddons.isNullOrEmpty() && decode<List<InstalledAddon>>(pKey("addons", primaryId)).isNullOrEmpty()) {
            saveAddons(legacyAddons, primaryId)
            recovered = true
        }

        val legacyPlaylists = decode<List<M3UPlaylistConfig>>("playlists")
        if (!legacyPlaylists.isNullOrEmpty() && decode<List<M3UPlaylistConfig>>(pKey("playlists", primaryId)).isNullOrEmpty()) {
            savePlaylists(legacyPlaylists, primaryId)
            recovered = true
        }

        val legacyFavChannels = prefs.getStringSet("fav_channels", null)
        if (!legacyFavChannels.isNullOrEmpty() && !prefs.contains(pKey("fav_channels", primaryId))) {
            saveFavoriteChannels(legacyFavChannels.toSet(), primaryId)
            recovered = true
        }

        prefs.edit().putBoolean("legacy_profile_recovery_v1", true).apply()
        return recovered
    }

    fun getAppearance(profileId: String = getActiveProfileId()): AppearancePrefs {
        val loaded = decodeProfile<AppearancePrefs>("appearance", profileId) ?: AppearancePrefs()
        val migKey = "audio_boost_v10_migrated_$profileId"
        if (!prefs.getBoolean(migKey, false)) {
            val upgraded = if (loaded.audioBoostDb == 6) loaded.copy(audioBoostDb = 10) else loaded
            if (upgraded != loaded) saveAppearance(upgraded, profileId)
            prefs.edit().putBoolean(migKey, true).apply()
            return upgraded
        }
        return loaded
    }

    fun saveAppearance(prefsVal: AppearancePrefs, profileId: String = getActiveProfileId()) =
        encodeProfile("appearance", prefsVal, profileId)

    private fun addonResourceNames(addon: InstalledAddon): List<String>? {
        val raw = addon.manifest?.resources ?: return null
        if (raw.isEmpty()) return null
        val names = raw.mapNotNull { el ->
            when (el) {
                is kotlinx.serialization.json.JsonPrimitive -> el.content.lowercase().takeIf { it.isNotBlank() }
                is kotlinx.serialization.json.JsonObject -> (el["name"] as? kotlinx.serialization.json.JsonPrimitive)?.content?.lowercase()?.takeIf { it.isNotBlank() }
                else -> null
            }
        }
        return names.takeIf { it.isNotEmpty() }
    }

    private fun normalizeAddonUrlKey(url: String): String =
        url.trim()
            .replace(Regex("^stremio://", RegexOption.IGNORE_CASE), "https://")
            .trimEnd('/')
            .lowercase()

    private fun isPlaceholderAddonUrl(url: String): Boolean =
        Regex("(?:^|//)(?:plavio\\.example\\.com|example\\.com)(?:/|$)", RegexOption.IGNORE_CASE).containsMatchIn(url)

    private fun isSubtitleAddon(addon: InstalledAddon): Boolean {
        if (!addon.enabled || addon.manifestUrl.isBlank() || addon.kind.equals("sports", true)) return false
        if (isPlaceholderAddonUrl(addon.manifestUrl)) return false
        val resources = addonResourceNames(addon)
        if (resources != null) return "subtitles" in resources
        return Regex("subsense|subdl|subsource|opensub|subtitle|podnapisi|addic7ed", RegexOption.IGNORE_CASE)
            .containsMatchIn("${addon.name} ${addon.manifestUrl}")
    }

    private fun isVodStreamAddon(addon: InstalledAddon): Boolean {
        if (!addon.enabled || addon.manifestUrl.isBlank() || addon.kind.equals("sports", true)) return false
        if (isPlaceholderAddonUrl(addon.manifestUrl)) return false
        val resources = addonResourceNames(addon)
        if (resources != null) return "stream" in resources
        if (Regex("v3-cinemeta\\.strem\\.io|aiometadata\\.|addon-marvel\\.gonp\\.deno\\.net", RegexOption.IGNORE_CASE)
                .containsMatchIn(addon.manifestUrl)
        ) {
            return false
        }
        if (Regex("subsense|subdl|subsource|opensub|subtitle|podnapisi|addic7ed", RegexOption.IGNORE_CASE)
                .containsMatchIn("${addon.name} ${addon.manifestUrl}")
        ) {
            return false
        }
        return true
    }

    fun inheritMissingProfileAddons(
        activeAddons: List<InstalledAddon>,
        donorAddons: List<InstalledAddon>,
    ): List<InstalledAddon> {
        if (donorAddons.isEmpty()) return activeAddons
        val needStreams = activeAddons.none(::isVodStreamAddon)
        val needSubs = activeAddons.none(::isSubtitleAddon)
        if (!needStreams && !needSubs) return activeAddons

        val seenUrls = activeAddons.map { normalizeAddonUrlKey(it.manifestUrl) }.toMutableSet()
        val extras = mutableListOf<InstalledAddon>()
        for (donor in donorAddons) {
            if (!donor.enabled || donor.manifestUrl.isBlank() || donor.kind.equals("sports", true)) continue
            if (isPlaceholderAddonUrl(donor.manifestUrl)) continue
            val providesStream = needStreams && isVodStreamAddon(donor)
            val providesSub = needSubs && isSubtitleAddon(donor)
            if (!providesStream && !providesSub) continue
            val key = normalizeAddonUrlKey(donor.manifestUrl)
            if (seenUrls.add(key)) {
                extras.add(donor)
            }
        }
        return if (extras.isNotEmpty()) activeAddons + extras else activeAddons
    }

    fun getAddons(profileId: String = getActiveProfileId()): List<InstalledAddon> {
        val scoped = decodeProfile<List<InstalledAddon>>("addons", profileId)
        val profiles = getProfiles()
        val primaryId = profiles.firstOrNull { !it.isKids }?.id ?: profiles.firstOrNull()?.id
        val primaryAddons = if (!primaryId.isNullOrBlank() && primaryId != profileId) {
            decodeProfile<List<InstalledAddon>>("addons", primaryId).orEmpty()
        } else {
            emptyList()
        }
        if (!scoped.isNullOrEmpty()) {
            return inheritMissingProfileAddons(scoped, primaryAddons)
        }
        if (primaryAddons.isNotEmpty()) {
            return inheritMissingProfileAddons(defaultAddons(), primaryAddons)
        }
        return defaultAddons()
    }

    fun saveAddons(items: List<InstalledAddon>, profileId: String = getActiveProfileId()) =
        encodeProfile("addons", items, profileId)

    fun getPlaylists(profileId: String = getActiveProfileId()): List<M3UPlaylistConfig> {
        val scoped = decodeProfile<List<M3UPlaylistConfig>>("playlists", profileId)
        if (!scoped.isNullOrEmpty()) return scoped
        val primaryId = getProfiles().firstOrNull()?.id
        if (!primaryId.isNullOrBlank() && primaryId != profileId) {
            val primaryPlaylists = decodeProfile<List<M3UPlaylistConfig>>("playlists", primaryId)
            if (!primaryPlaylists.isNullOrEmpty()) return primaryPlaylists
        }
        return emptyList()
    }

    fun savePlaylists(items: List<M3UPlaylistConfig>, profileId: String = getActiveProfileId()) =
        encodeProfile("playlists", items, profileId)

    fun getWatchlist(profileId: String = getActiveProfileId()): List<MediaItem> =
        decodeProfile("watchlist", profileId) ?: emptyList()

    fun saveWatchlist(items: List<MediaItem>, profileId: String = getActiveProfileId()) =
        encodeProfile("watchlist", items, profileId)

    fun getWatchlistAddedAt(profileId: String = getActiveProfileId()): Map<String, String> =
        decodeProfile("watchlist_added_at", profileId) ?: emptyMap()

    fun saveWatchlistAddedAt(map: Map<String, String>, profileId: String = getActiveProfileId()) =
        encodeProfile("watchlist_added_at", map, profileId)

    fun getWatchlistTombstones(profileId: String = getActiveProfileId()): Map<String, String> =
        decodeProfile("watchlist_tombstones", profileId) ?: emptyMap()

    fun saveWatchlistTombstones(map: Map<String, String>, profileId: String = getActiveProfileId()) =
        encodeProfile("watchlist_tombstones", map, profileId)

    fun getWatchedIds(profileId: String = getActiveProfileId()): Set<String> =
        (decodeProfile<List<String>>("watched_ids", profileId) ?: emptyList()).toSet()

    fun saveWatchedIds(ids: Set<String>, profileId: String = getActiveProfileId()) =
        encodeProfile("watched_ids", ids.take(1500), profileId)

    fun getWatchHistory(profileId: String = getActiveProfileId()): List<WatchHistoryEntry> =
        decodeProfile("watch_history", profileId) ?: emptyList()

    fun saveWatchHistory(items: List<WatchHistoryEntry>, profileId: String = getActiveProfileId()) =
        encodeProfile("watch_history", items.take(60), profileId)

    fun getWatchHistoryTombstones(profileId: String = getActiveProfileId()): Map<String, String> =
        decodeProfile("watch_tombstones", profileId) ?: emptyMap()

    fun saveWatchHistoryTombstones(tombs: Map<String, String>, profileId: String = getActiveProfileId()) =
        encodeProfile("watch_tombstones", tombs, profileId)

    fun getFavoriteChannels(profileId: String = getActiveProfileId()): Set<String> {
        val scopedKey = pKey("fav_channels", profileId)
        if (prefs.contains(scopedKey)) {
            return prefs.getStringSet(scopedKey, emptySet())?.toSet() ?: emptySet()
        }
        return if (isPrimaryProfile(profileId)) {
            prefs.getStringSet("fav_channels", emptySet())?.toSet() ?: emptySet()
        } else {
            emptySet()
        }
    }

    fun saveFavoriteChannels(ids: Set<String>, profileId: String = getActiveProfileId()) {
        prefs.edit().putStringSet(pKey("fav_channels", profileId), ids).apply()
    }

    fun getFavoriteLeagues(profileId: String = getActiveProfileId()): List<String> =
        decodeProfile("fav_leagues", profileId) ?: listOf("nfl", "nba", "mlb", "nhl")

    fun saveFavoriteLeagues(ids: List<String>, profileId: String = getActiveProfileId()) =
        encodeProfile("fav_leagues", ids, profileId)

    fun getFavoriteSports(profileId: String = getActiveProfileId()): List<String> =
        decodeProfile("fav_sports", profileId) ?: listOf("football", "basketball", "baseball", "hockey")

    fun saveFavoriteSports(ids: List<String>, profileId: String = getActiveProfileId()) =
        encodeProfile("fav_sports", ids, profileId)

    fun getLastSport(): String = prefs.getString("last_sport", "") ?: ""
    fun saveLastSport(sport: String) {
        prefs.edit().putString("last_sport", sport).apply()
    }

    fun getEnabledPublicPresets(profileId: String = getActiveProfileId()): List<String> =
        decodeProfile("public_presets", profileId) ?: emptyList()

    fun saveEnabledPublicPresets(ids: List<String>, profileId: String = getActiveProfileId()) =
        encodeProfile("public_presets", ids, profileId)

    fun getWeTubeHistory(profileId: String = getActiveProfileId()): List<WeTubeVideo> =
        decodeProfile("wetube_history", profileId) ?: emptyList()

    fun saveWeTubeHistory(items: List<WeTubeVideo>, profileId: String = getActiveProfileId()) =
        encodeProfile("wetube_history", items.take(50), profileId)

    fun getTasteProfile(profileId: String = getActiveProfileId()): ProfileTasteState =
        decodeProfile("taste_profile", profileId) ?: ProfileTasteState()

    fun saveTasteProfile(taste: ProfileTasteState, profileId: String = getActiveProfileId()) =
        encodeProfile("taste_profile", taste, profileId)

    fun readCache(key: String): Pair<String, Boolean>? {
        val raw = cachePrefs.getString(key, null) ?: return null
        val savedAt = cachePrefs.getLong("${key}__ts", 0L)
        val age = System.currentTimeMillis() - savedAt
        if (savedAt <= 0L || age < 0L || age > STALE_MS) {
            cachePrefs.edit().remove(key).remove("${key}__ts").apply()
            return null
        }
        return raw to (age < FRESH_MS)
    }

    fun writeCache(key: String, json: String) {
        cachePrefs.edit()
            .putString(key, json)
            .putLong("${key}__ts", System.currentTimeMillis())
            .apply()
    }

    fun clearCache() {
        cachePrefs.edit().clear().apply()
    }

    private inline fun <reified T> decode(key: String): T? {
        val raw = prefs.getString(key, null) ?: return null
        return runCatching { AppJson.decodeFromString<T>(raw) }.getOrNull()
    }

    private inline fun <reified T> encode(key: String, value: T) {
        runCatching {
            prefs.edit().putString(key, AppJson.encodeToString(value)).apply()
        }
    }

    private fun defaultAddons(): List<InstalledAddon> = listOf(
        InstalledAddon(
            id = "cinemeta",
            name = "Cinemeta",
            manifestUrl = "https://v3-cinemeta.strem.io/manifest.json",
            enabled = true,
            kind = "stremio",
        ),
    )
}
