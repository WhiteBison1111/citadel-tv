package com.normandytv.app.data

import android.util.Base64
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.decodeFromJsonElement
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.net.URLEncoder
import java.time.Instant
import java.util.concurrent.TimeUnit

data class CloudSnapshot(
    val profiles: List<UserProfile>,
    val activeSettings: CloudProfileSettingsRow?,
    val watchHistory: List<WatchHistoryEntry>,
    val syncedByokKeys: SyncedByokKeys?,
    val watchlist: List<MediaItem>,
    val favoriteSports: List<String>,
    val favoriteLeagues: List<String>,
    val favoriteChannels: Set<String>,
    val enabledPublicLivePresets: List<String>,
    val appearancePatch: AppearancePrefs?,
    val tasteProfile: ProfileTasteState? = null,
    val watchedIds: Set<String> = emptySet(),
)

class SupabaseSyncClient(private val store: LocalPrefsStore) {
    private val client = OkHttpClient.Builder()
        .connectTimeout(12, TimeUnit.SECONDS)
        .readTimeout(20, TimeUnit.SECONDS)
        .build()

    private val jsonMedia = "application/json; charset=utf-8".toMediaType()

    private fun enc(v: String): String = URLEncoder.encode(v, "UTF-8")

    companion object {
        /** Extracts (sub/userId, email) directly from a Supabase JWT access token without network I/O. */
        fun decodeJwtClaims(jwt: String): Pair<String?, String?> = runCatching {
            val parts = jwt.split(".")
            if (parts.size < 2) return@runCatching null to null
            val decoded = Base64.decode(parts[1], Base64.URL_SAFE or Base64.NO_WRAP or Base64.NO_PADDING)
            val obj = AppJson.decodeFromString<JsonObject>(String(decoded, Charsets.UTF_8))
            val sub = obj["sub"]?.jsonPrimitive?.contentOrNull?.takeIf { it.isNotBlank() }
            val email = obj["email"]?.jsonPrimitive?.contentOrNull?.takeIf { it.isNotBlank() }
            sub to email
        }.getOrDefault(null to null)
    }

    suspend fun ensureUserId(cfg: SupabaseConfig): SupabaseConfig {
        if (!cfg.isConfigured || cfg.accessToken.isBlank()) return cfg
        if (cfg.userId.isNotBlank()) return cfg

        val (jwtSub, jwtEmail) = decodeJwtClaims(cfg.accessToken)
        if (!jwtSub.isNullOrBlank()) {
            val updated = cfg.copy(
                userId = jwtSub,
                email = cfg.email.ifBlank { jwtEmail.orEmpty() },
            )
            store.saveSupabase(updated)
            return updated
        }

        // Fallback: query /auth/v1/user
        return withContext(Dispatchers.IO) {
            runCatching {
                val req = Request.Builder()
                    .url("${cfg.url.trimEnd('/')}/auth/v1/user")
                    .header("apikey", cfg.anonKey)
                    .header("Authorization", "Bearer ${cfg.accessToken}")
                    .get()
                    .build()
                client.newCall(req).execute().use { res ->
                    if (!res.isSuccessful) return@use cfg
                    val obj = AppJson.decodeFromString<JsonObject>(res.body?.string().orEmpty())
                    val id = obj["id"]?.jsonPrimitive?.contentOrNull.orEmpty()
                    val em = obj["email"]?.jsonPrimitive?.contentOrNull ?: cfg.email
                    if (id.isBlank()) return@use cfg
                    val updated = cfg.copy(userId = id, email = em)
                    store.saveSupabase(updated)
                    updated
                }
            }.getOrDefault(cfg)
        }
    }

    suspend fun signInWithPassword(email: String, password: String): SupabaseConfig = withContext(Dispatchers.IO) {
        val cfg = store.getSupabase()
        require(cfg.isConfigured) { "Cloud Sync is not configured yet" }
        val payload = buildJsonObject {
            put("email", email.trim())
            put("password", password)
        }.toString()
        val req = Request.Builder()
            .url("${cfg.url.trimEnd('/')}/auth/v1/token?grant_type=password")
            .header("apikey", cfg.anonKey)
            .post(payload.toRequestBody(jsonMedia))
            .build()
        client.newCall(req).execute().use { res ->
            val body = res.body?.string().orEmpty()
            if (!res.isSuccessful) error("Sign in failed (HTTP ${res.code})")
            val obj = AppJson.decodeFromString<JsonObject>(body)
            val access = obj["access_token"]?.jsonPrimitive?.contentOrNull.orEmpty()
            val (jwtSub, _) = decodeJwtClaims(access)
            val updated = cfg.copy(
                accessToken = access,
                refreshToken = obj["refresh_token"]?.jsonPrimitive?.contentOrNull.orEmpty(),
                userId = obj["user"]?.jsonObject?.get("id")?.jsonPrimitive?.contentOrNull ?: jwtSub.orEmpty(),
                email = obj["user"]?.jsonObject?.get("email")?.jsonPrimitive?.contentOrNull ?: email.trim(),
            )
            store.saveSupabase(updated)
            updated
        }
    }

    suspend fun refreshSession(): SupabaseConfig? = withContext(Dispatchers.IO) {
        val cfg = store.getSupabase()
        if (!cfg.isConfigured || cfg.refreshToken.isBlank()) return@withContext null
        val payload = buildJsonObject { put("refresh_token", cfg.refreshToken) }.toString()
        val req = Request.Builder()
            .url("${cfg.url.trimEnd('/')}/auth/v1/token?grant_type=refresh_token")
            .header("apikey", cfg.anonKey)
            .post(payload.toRequestBody(jsonMedia))
            .build()
        runCatching {
            client.newCall(req).execute().use { res ->
                if (!res.isSuccessful) return@use null
                val obj = AppJson.decodeFromString<JsonObject>(res.body?.string().orEmpty())
                val access = obj["access_token"]?.jsonPrimitive?.contentOrNull ?: cfg.accessToken
                val (jwtSub, jwtEmail) = decodeJwtClaims(access)
                val updated = cfg.copy(
                    accessToken = access,
                    refreshToken = obj["refresh_token"]?.jsonPrimitive?.contentOrNull ?: cfg.refreshToken,
                    userId = obj["user"]?.jsonObject?.get("id")?.jsonPrimitive?.contentOrNull ?: jwtSub ?: cfg.userId,
                    email = obj["user"]?.jsonObject?.get("email")?.jsonPrimitive?.contentOrNull ?: jwtEmail ?: cfg.email,
                )
                store.saveSupabase(updated)
                updated
            }
        }.getOrNull()
    }

    private suspend fun restGet(path: String): String = withContext(Dispatchers.IO) {
        var cfg = ensureUserId(store.getSupabase())
        require(cfg.isSignedIn) { "Not signed in to Supabase" }
        val attempt: (SupabaseConfig) -> Pair<Int, String> = { c ->
            val req = Request.Builder()
                .url("${c.url.trimEnd('/')}/rest/v1/$path")
                .header("apikey", c.anonKey)
                .header("Authorization", "Bearer ${c.accessToken}")
                .get()
                .build()
            client.newCall(req).execute().use { res -> res.code to res.body?.string().orEmpty() }
        }
        var (code, body) = attempt(cfg)
        if (code == 401) {
            cfg = refreshSession() ?: error("Session expired")
            val retry = attempt(cfg)
            code = retry.first
            body = retry.second
        }
        if (code !in 200..299) error("Supabase HTTP $code: ${body.take(160)}")
        body
    }

    suspend fun pullAccountSnapshot(): CloudSnapshot? = runCatching {
        val cfg = ensureUserId(store.getSupabase())
        if (!cfg.isSignedIn) return@runCatching null

        val profilesBody = restGet("profiles?user_id=eq.${enc(cfg.userId)}&order=created_at.asc")
        val profiles = AppJson.decodeFromString<JsonArray>(profilesBody).mapNotNull {
            runCatching { AppJson.decodeFromJsonElement<UserProfile>(it) }.getOrNull()
        }
        if (profiles.isEmpty()) {
            return@runCatching CloudSnapshot(
                profiles = emptyList(),
                activeSettings = null,
                watchHistory = emptyList(),
                syncedByokKeys = null,
                watchlist = emptyList(),
                favoriteSports = emptyList(),
                favoriteLeagues = emptyList(),
                favoriteChannels = emptySet(),
                enabledPublicLivePresets = emptyList(),
                appearancePatch = null,
            )
        }

        val activeId = store.getActiveProfileId().let { saved ->
            if (profiles.any { it.id == saved }) saved else profiles.first().id
        }
        store.saveActiveProfileId(activeId)
        store.saveProfiles(profiles)

        val settingsBody = restGet("profile_settings?profile_id=eq.${enc(activeId)}")
        val settingsArr = AppJson.decodeFromString<JsonArray>(settingsBody)
        val settingsRow = settingsArr.firstOrNull()?.let {
            runCatching { AppJson.decodeFromJsonElement<CloudProfileSettingsRow>(it) }.getOrNull()
        }

        val historyBody = restGet("watch_history?profile_id=eq.${enc(activeId)}&order=updated_at.desc&limit=40")
        val history = AppJson.decodeFromString<JsonArray>(historyBody).mapNotNull { el ->
            val o = el.jsonObject
            WatchHistoryEntry(
                mediaId = o["media_id"]?.jsonPrimitive?.contentOrNull ?: return@mapNotNull null,
                mediaType = o["media_type"]?.jsonPrimitive?.contentOrNull ?: "movie",
                title = o["title"]?.jsonPrimitive?.contentOrNull ?: "",
                poster = o["poster"]?.jsonPrimitive?.contentOrNull,
                backdrop = o["backdrop"]?.jsonPrimitive?.contentOrNull,
                season = o["season"]?.jsonPrimitive?.intOrNull,
                episode = o["episode"]?.jsonPrimitive?.intOrNull,
                episodeTitle = o["episode_title"]?.jsonPrimitive?.contentOrNull,
                positionSec = o["position_sec"]?.jsonPrimitive?.intOrNull ?: 0,
                durationSec = o["duration_sec"]?.jsonPrimitive?.intOrNull ?: 0,
                updatedAt = o["updated_at"]?.jsonPrimitive?.contentOrNull.orEmpty(),
            )
        }

        val catalogs = settingsRow?.catalogs
        val watchlist = catalogs?.get("watchlist")?.let { it as? JsonArray }?.mapNotNull {
            runCatching { AppJson.decodeFromJsonElement<MediaItem>(it) }.getOrNull()
        } ?: emptyList()
        val remoteWatchedIds = catalogs?.get("watchedIds")?.let { it as? JsonArray }?.mapNotNull {
            it.jsonPrimitive.contentOrNull?.takeIf { s -> s.isNotBlank() }
        }?.toSet() ?: emptySet()
        val mergedWatchedIds = (remoteWatchedIds + store.getWatchedIds()).take(1500).toSet()
        if (mergedWatchedIds.isNotEmpty()) store.saveWatchedIds(mergedWatchedIds)
        val favSports = catalogs?.get("favoriteSports")?.let { it as? JsonArray }?.mapNotNull {
            it.jsonPrimitive.contentOrNull
        } ?: emptyList()
        val favLeagues = catalogs?.get("favoriteLeagues")?.let { it as? JsonArray }?.mapNotNull {
            it.jsonPrimitive.contentOrNull
        } ?: emptyList()
        val favChannels = catalogs?.get("favoriteChannels")?.let { it as? JsonArray }?.mapNotNull {
            it.jsonPrimitive.contentOrNull
        }?.toSet() ?: emptySet()
        val livePresets = catalogs?.get("enabledPublicLivePresets")?.let { it as? JsonArray }?.mapNotNull {
            it.jsonPrimitive.contentOrNull
        } ?: emptyList()
        val syncedKeys = catalogs?.get("syncedByokKeys")?.takeIf { it is JsonObject }?.let {
            runCatching { AppJson.decodeFromJsonElement<SyncedByokKeys>(it) }.getOrNull()
        }
        val tasteProfile = catalogs?.get("tasteProfile")?.takeIf { it is JsonObject }?.let { rawEl ->
            runCatching {
                val tpObj = rawEl.jsonObject
                val seedFavs = (tpObj["seedFavorites"] as? JsonArray)?.mapNotNull { el ->
                    runCatching { AppJson.decodeFromJsonElement<TasteSeedTitle>(el) }.getOrNull()
                } ?: emptyList()
                val liked = (tpObj["likedTitles"] as? JsonArray)?.mapNotNull { el ->
                    runCatching { AppJson.decodeFromJsonElement<TasteSeedTitle>(el) }.getOrNull()
                } ?: emptyList()
                val ratings = (tpObj["ratings"] as? JsonObject)?.mapNotNull { (k, v) ->
                    v.jsonPrimitive.contentOrNull?.let { k to it }
                }?.toMap() ?: emptyMap()
                val dismissed = (tpObj["dismissedShelfIds"] as? JsonArray)?.mapNotNull { el ->
                    el.jsonPrimitive.contentOrNull?.takeIf { it.isNotBlank() }
                } ?: emptyList()
                ProfileTasteState(seedFavorites = seedFavs, ratings = ratings, likedTitles = liked, dismissedShelfIds = dismissed)
            }.getOrNull()
        }
        if (tasteProfile != null) {
            store.saveTasteProfile(tasteProfile)
        }

        val curApp = store.getAppearance()
        val appearanceObj = settingsRow?.appearance
        val playbackObj = settingsRow?.playback
        val appearancePatch = if (appearanceObj != null || playbackObj != null) {
            curApp.copy(
                accentTheme = appearanceObj?.get("accentTheme")?.jsonPrimitive?.contentOrNull ?: curApp.accentTheme,
                cardScale = appearanceObj?.get("cardScale")?.jsonPrimitive?.contentOrNull ?: curApp.cardScale,
                heroCycleSec = appearanceObj?.get("heroCycleSec")?.jsonPrimitive?.intOrNull ?: curApp.heroCycleSec,
                showSportsTab = appearanceObj?.get("showSportsTab")?.jsonPrimitive?.booleanOrNull ?: curApp.showSportsTab,
                showWetubeTab = appearanceObj?.get("showWetubeTab")?.jsonPrimitive?.booleanOrNull ?: curApp.showWetubeTab,
                showClock = appearanceObj?.get("showClock")?.jsonPrimitive?.booleanOrNull ?: curApp.showClock,
                blurUnwatchedEpisodes = playbackObj?.get("blurUnwatchedEpisodes")?.jsonPrimitive?.booleanOrNull
                    ?: appearanceObj?.get("blurUnwatchedEpisodes")?.jsonPrimitive?.booleanOrNull
                    ?: curApp.blurUnwatchedEpisodes,
                hideUnwatchedDescriptions = playbackObj?.get("hideUnwatchedDescriptions")?.jsonPrimitive?.booleanOrNull
                    ?: appearanceObj?.get("hideUnwatchedDescriptions")?.jsonPrimitive?.booleanOrNull
                    ?: curApp.hideUnwatchedDescriptions,
                kidsModeOverride = appearanceObj?.get("kidsModeOverride")?.jsonPrimitive?.booleanOrNull ?: curApp.kidsModeOverride,
                wetubeKidsMode = appearanceObj?.get("wetubeKidsMode")?.jsonPrimitive?.booleanOrNull ?: curApp.wetubeKidsMode,
                wetubeSponsorBlock = playbackObj?.get("wetubeSponsorBlock")?.jsonPrimitive?.booleanOrNull ?: curApp.wetubeSponsorBlock,
                autoPlayNextEpisode = playbackObj?.get("autoPlayNextEpisode")?.jsonPrimitive?.booleanOrNull ?: curApp.autoPlayNextEpisode,
                autoPlayCountdownSec = playbackObj?.get("autoPlayCountdownSec")?.jsonPrimitive?.intOrNull ?: curApp.autoPlayCountdownSec,
                audioBoostDb = playbackObj?.get("audioBoostDb")?.jsonPrimitive?.intOrNull ?: curApp.audioBoostDb,
                onlyShowPreferredAudio = playbackObj?.get("onlyShowPreferredAudioLanguages")?.jsonPrimitive?.booleanOrNull ?: curApp.onlyShowPreferredAudio,
                includeOriginalAudio = playbackObj?.get("includeOriginalAudio")?.jsonPrimitive?.booleanOrNull ?: curApp.includeOriginalAudio,
            ).also { store.saveAppearance(it) }
        } else null

        if (settingsRow != null && settingsRow.addons.isNotEmpty()) {
            store.saveAddons(settingsRow.addons)
        }
        if (settingsRow != null && settingsRow.playlists.isNotEmpty()) {
            store.savePlaylists(settingsRow.playlists)
        }
        if (watchlist.isNotEmpty()) store.saveWatchlist(watchlist)
        val (dedupedHistory, supersededRemote) = dedupeWatchHistory(history)
        if (supersededRemote.isNotEmpty()) {
            for (old in supersededRemote) {
                runCatching { deleteWatchProgress(old.mediaId, old.season, old.episode) }
            }
        }
        if (dedupedHistory.isNotEmpty()) store.saveWatchHistory(dedupedHistory)
        if (favSports.isNotEmpty()) store.saveFavoriteSports(favSports)
        if (favLeagues.isNotEmpty()) store.saveFavoriteLeagues(favLeagues)
        if (favChannels.isNotEmpty()) store.saveFavoriteChannels(favChannels)
        if (livePresets.isNotEmpty()) store.saveEnabledPublicPresets(livePresets)

        CloudSnapshot(
            profiles = profiles,
            activeSettings = settingsRow,
            watchHistory = dedupedHistory,
            syncedByokKeys = syncedKeys,
            watchlist = watchlist,
            favoriteSports = favSports,
            favoriteLeagues = favLeagues,
            favoriteChannels = favChannels,
            enabledPublicLivePresets = livePresets,
            appearancePatch = appearancePatch,
            tasteProfile = tasteProfile,
            watchedIds = mergedWatchedIds,
        )
    }.getOrNull()

    suspend fun upsertWatchProgress(entry: WatchHistoryEntry) = withContext(Dispatchers.IO) {
        val cfg = ensureUserId(store.getSupabase())
        val profileId = store.getActiveProfileId()
        if (!cfg.isSignedIn || profileId == "default") return@withContext
        val payload = buildJsonObject {
            put("profile_id", profileId)
            put("media_id", entry.mediaId)
            put("media_type", entry.mediaType)
            put("title", entry.title)
            entry.poster?.let { put("poster", it) }
            entry.backdrop?.let { put("backdrop", it) }
            entry.season?.let { put("season", it) }
            entry.episode?.let { put("episode", it) }
            entry.episodeTitle?.let { put("episode_title", it) }
            put("position_sec", entry.positionSec)
            put("duration_sec", entry.durationSec)
            put("updated_at", Instant.now().toString())
        }.toString()
        val req = Request.Builder()
            .url("${cfg.url.trimEnd('/')}/rest/v1/watch_history?on_conflict=profile_id,media_id,season,episode")
            .header("apikey", cfg.anonKey)
            .header("Authorization", "Bearer ${cfg.accessToken}")
            .header("Prefer", "resolution=merge-duplicates,return=minimal")
            .post(payload.toRequestBody(jsonMedia))
            .build()
        runCatching { client.newCall(req).execute().close() }
    }

    suspend fun deleteWatchProgress(mediaId: String, season: Int?, episode: Int?) = withContext(Dispatchers.IO) {
        val cfg = ensureUserId(store.getSupabase())
        val profileId = store.getActiveProfileId()
        if (!cfg.isSignedIn || profileId == "default") return@withContext
        val query = buildString {
            append("watch_history?profile_id=eq.").append(enc(profileId))
            append("&media_id=eq.").append(enc(mediaId))
            if (season != null) append("&season=eq.").append(season) else append("&season=is.null")
            if (episode != null) append("&episode=eq.").append(episode) else append("&episode=is.null")
        }
        val req = Request.Builder()
            .url("${cfg.url.trimEnd('/')}/rest/v1/$query")
            .header("apikey", cfg.anonKey)
            .header("Authorization", "Bearer ${cfg.accessToken}")
            .delete()
            .build()
        runCatching { client.newCall(req).execute().close() }
    }

    suspend fun syncWatchedIds(watchedIds: Set<String>) = withContext(Dispatchers.IO) {
        val cfg = ensureUserId(store.getSupabase())
        val profileId = store.getActiveProfileId()
        if (!cfg.isSignedIn || profileId == "default") return@withContext
        runCatching {
            val body = restGet("profile_settings?profile_id=eq.${enc(profileId)}&select=catalogs_json")
            val arr = AppJson.decodeFromString<JsonArray>(body)
            val existingCatalogs = arr.firstOrNull()?.jsonObject?.get("catalogs_json")?.let { it as? JsonObject }
            val mergedCatalogs = buildJsonObject {
                existingCatalogs?.forEach { (k, v) ->
                    if (k != "watchedIds") put(k, v)
                }
                put(
                    "watchedIds",
                    buildJsonArray {
                        watchedIds.take(1500).forEach { add(JsonPrimitive(it)) }
                    },
                )
            }
            val payload = buildJsonObject {
                put("catalogs_json", mergedCatalogs)
                put("updated_at", Instant.now().toString())
            }.toString()
            val req = Request.Builder()
                .url("${cfg.url.trimEnd('/')}/rest/v1/profile_settings?profile_id=eq.${enc(profileId)}")
                .header("apikey", cfg.anonKey)
                .header("Authorization", "Bearer ${cfg.accessToken}")
                .header("Prefer", "return=minimal")
                .patch(payload.toRequestBody(jsonMedia))
                .build()
            client.newCall(req).execute().close()
        }
    }

    suspend fun clearAllWatchHistory() = withContext(Dispatchers.IO) {
        val cfg = ensureUserId(store.getSupabase())
        val profileId = store.getActiveProfileId()
        if (!cfg.isSignedIn || profileId == "default") return@withContext
        val req = Request.Builder()
            .url("${cfg.url.trimEnd('/')}/rest/v1/watch_history?profile_id=eq.${enc(profileId)}")
            .header("apikey", cfg.anonKey)
            .header("Authorization", "Bearer ${cfg.accessToken}")
            .delete()
            .build()
        runCatching { client.newCall(req).execute().close() }
    }
}
