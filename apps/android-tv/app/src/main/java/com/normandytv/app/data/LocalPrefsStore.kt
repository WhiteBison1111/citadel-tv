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

    fun getAppearance(): AppearancePrefs {
        val loaded = decode<AppearancePrefs>("appearance") ?: AppearancePrefs()
        if (!prefs.getBoolean("audio_boost_v10_migrated", false)) {
            val upgraded = if (loaded.audioBoostDb == 6) loaded.copy(audioBoostDb = 10) else loaded
            if (upgraded != loaded) saveAppearance(upgraded)
            prefs.edit().putBoolean("audio_boost_v10_migrated", true).apply()
            return upgraded
        }
        return loaded
    }
    fun saveAppearance(prefsVal: AppearancePrefs) = encode("appearance", prefsVal)

    fun getActiveProfileId(): String = prefs.getString("active_profile_id", "default") ?: "default"
    fun saveActiveProfileId(id: String) {
        prefs.edit().putString("active_profile_id", id).apply()
    }

    fun getProfiles(): List<UserProfile> = decode("profiles") ?: listOf(UserProfile())
    fun saveProfiles(items: List<UserProfile>) = encode("profiles", items)

    fun getAddons(): List<InstalledAddon> = decode("addons") ?: defaultAddons()
    fun saveAddons(items: List<InstalledAddon>) = encode("addons", items)

    fun getPlaylists(): List<M3UPlaylistConfig> = decode("playlists") ?: emptyList()
    fun savePlaylists(items: List<M3UPlaylistConfig>) = encode("playlists", items)

    fun getWatchlist(): List<MediaItem> = decode("watchlist") ?: emptyList()
    fun saveWatchlist(items: List<MediaItem>) = encode("watchlist", items)

    fun getWatchedIds(): Set<String> = (decode<List<String>>("watched_ids") ?: emptyList()).toSet()
    fun saveWatchedIds(ids: Set<String>) = encode("watched_ids", ids.take(1500))

    fun getWatchHistory(): List<WatchHistoryEntry> = decode("watch_history") ?: emptyList()
    fun saveWatchHistory(items: List<WatchHistoryEntry>) = encode("watch_history", items.take(60))

    fun getFavoriteChannels(): Set<String> = prefs.getStringSet("fav_channels", emptySet())?.toSet() ?: emptySet()
    fun saveFavoriteChannels(ids: Set<String>) {
        prefs.edit().putStringSet("fav_channels", ids).apply()
    }

    fun getFavoriteLeagues(): List<String> = decode("fav_leagues") ?: listOf("nfl", "nba", "mlb", "nhl")
    fun saveFavoriteLeagues(ids: List<String>) = encode("fav_leagues", ids)

    fun getFavoriteSports(): List<String> =
        decode("fav_sports") ?: listOf("football", "basketball", "baseball", "hockey")
    fun saveFavoriteSports(ids: List<String>) = encode("fav_sports", ids)

    fun getLastSport(): String = prefs.getString("last_sport", "") ?: ""
    fun saveLastSport(sport: String) {
        prefs.edit().putString("last_sport", sport).apply()
    }

    fun getEnabledPublicPresets(): List<String> =
        decode("public_presets") ?: emptyList()
    fun saveEnabledPublicPresets(ids: List<String>) = encode("public_presets", ids)

    fun getWeTubeHistory(): List<WeTubeVideo> = decode("wetube_history") ?: emptyList()
    fun saveWeTubeHistory(items: List<WeTubeVideo>) = encode("wetube_history", items.take(50))

    fun getTasteProfile(): ProfileTasteState = decode("taste_profile") ?: ProfileTasteState()
    fun saveTasteProfile(taste: ProfileTasteState) = encode("taste_profile", taste)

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
