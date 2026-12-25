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

    private suspend fun authedWrite(buildRequest: (SupabaseConfig) -> Request): Boolean = withContext(Dispatchers.IO) {
        var cfg = ensureUserId(store.getSupabase())
        if (!cfg.isSignedIn) return@withContext false
        val code = runCatching {
            client.newCall(buildRequest(cfg)).execute().use { it.code }
        }.getOrDefault(0)
        if (code == 401) {
            cfg = refreshSession() ?: return@withContext false
            val retryCode = runCatching {
                client.newCall(buildRequest(cfg)).execute().use { it.code }
            }.getOrDefault(0)
            return@withContext retryCode in 200..299
        }
        code in 200..299
    }

    suspend fun pullAccountSnapshot(applyDeviceDefault: Boolean = false): CloudSnapshot? = runCatching {
        val cfg = ensureUserId(store.getSupabase())
        if (!cfg.isSignedIn) return@runCatching null

        val profilesBody = restGet("profiles?user_id=eq.${enc(cfg.userId)}&order=created_at.asc")
        val rawProfiles = AppJson.decodeFromString<JsonArray>(profilesBody).mapNotNull {
            runCatching { AppJson.decodeFromJsonElement<UserProfile>(it) }.getOrNull()
        }
        if (rawProfiles.isEmpty()) {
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

        // Fetch profile_settings for ALL profiles in one request so we can read account-wide
        // profileOrder and syncedByokKeys even when the active profile is Kids/secondary.
        val inIds = rawProfiles.joinToString(",") { it.id }
        val allRows: Map<String, CloudProfileSettingsRow> = runCatching {
            val allSettingsBody = restGet("profile_settings?profile_id=in.($inIds)")
            AppJson.decodeFromString<JsonArray>(allSettingsBody).mapNotNull { el ->
                runCatching { AppJson.decodeFromJsonElement<CloudProfileSettingsRow>(el) }.getOrNull()
            }.filter { it.profileId.isNotBlank() }.associateBy { it.profileId }
        }.getOrDefault(emptyMap())

        val preferredOrderFromCloud: List<String> = allRows.values.firstNotNullOfOrNull { row ->
            (row.catalogs?.get("profileOrder") as? JsonArray)
                ?.mapNotNull { it.jsonPrimitive.contentOrNull?.takeIf { s -> s.isNotBlank() } }
                ?.takeIf { it.isNotEmpty() }
        }.orEmpty()
        val effectiveOrder = preferredOrderFromCloud.ifEmpty { store.getProfileOrder() }
        if (preferredOrderFromCloud.isNotEmpty()) {
            store.saveProfileOrder(preferredOrderFromCloud)
        }
        val profiles = store.applyProfileOrder(rawProfiles, effectiveOrder)
        store.saveProfiles(profiles)

        // Recover any pre-v2.1.62 unscoped TV settings / watch history into the primary adult profile
        // BEFORE comparing timestamps or merging with the cloud snapshot.
        store.recoverLegacyProfileDataIfNeeded(profiles)

        val deviceDefault = store.getDeviceDefaultProfileId()?.takeIf { id -> profiles.any { it.id == id } }
        val saved = store.getActiveProfileId().takeIf { id -> profiles.any { it.id == id } }
        val activeId = if (applyDeviceDefault && deviceDefault != null) {
            deviceDefault
        } else {
            saved ?: deviceDefault ?: profiles.first().id
        }
        store.saveActiveProfileId(activeId)

        val settingsRow = allRows[activeId]

        val history = runCatching {
            val historyBody = restGet("watch_history?profile_id=eq.${enc(activeId)}&order=updated_at.desc&limit=40")
            AppJson.decodeFromString<JsonArray>(historyBody).mapNotNull { el ->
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
        }.getOrDefault(emptyList())

        val catalogs = settingsRow?.catalogs
        val watchlist = catalogs?.get("watchlist")?.let { it as? JsonArray }?.mapNotNull {
            runCatching { AppJson.decodeFromJsonElement<MediaItem>(it) }.getOrNull()
        } ?: emptyList()
        val remoteWatchedIds = catalogs?.get("watchedIds")?.let { it as? JsonArray }?.mapNotNull {
            it.jsonPrimitive.contentOrNull?.takeIf { s -> s.isNotBlank() }
        }?.toSet() ?: emptySet()
        val mergedWatchedIds = (remoteWatchedIds + store.getWatchedIds(activeId)).take(1500).toSet()
        store.saveWatchedIds(mergedWatchedIds, activeId)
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
        val syncedKeys = (catalogs?.get("syncedByokKeys")?.takeIf { it is JsonObject }
            ?: allRows.values.firstNotNullOfOrNull { it.catalogs?.get("syncedByokKeys")?.takeIf { el -> el is JsonObject } })
            ?.let { runCatching { AppJson.decodeFromJsonElement<SyncedByokKeys>(it) }.getOrNull() }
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
        store.saveTasteProfile(tasteProfile ?: ProfileTasteState(), activeId)

        val curApp = store.getAppearance(activeId)
        val appearanceObj = settingsRow?.appearance
        val playbackObj = settingsRow?.playback
        val remoteTsMs = settingsRow?.updatedAt?.let {
            runCatching { Instant.parse(it).toEpochMilli() }.getOrNull()
        } ?: 0L
        val localTsMs = store.getAppearanceUpdatedAt(activeId)
        val appearancePatch: AppearancePrefs? = if (localTsMs > 0L && (remoteTsMs == 0L || localTsMs >= remoteTsMs)) {
            // Local TV appearance/sizing/theme is newer (or just recovered from legacy prefs) — preserve it & push UP!
            runCatching { syncAppearance(curApp, activeId) }
            curApp
        } else if (appearanceObj != null || playbackObj != null) {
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
            ).also {
                store.saveAppearance(it, activeId)
                if (remoteTsMs > 0L) store.saveAppearanceUpdatedAt(remoteTsMs, activeId)
            }
        } else null

        if (settingsRow != null && settingsRow.addons.isNotEmpty()) {
            store.saveAddons(settingsRow.addons, activeId)
        }
        if (settingsRow != null && settingsRow.playlists.isNotEmpty()) {
            store.savePlaylists(settingsRow.playlists, activeId)
        }
        val mergedWatchlist = (watchlist + store.getWatchlist(activeId)).distinctBy { it.id }
        store.saveWatchlist(mergedWatchlist, activeId)

        // Merge cloud history with strictly profile-scoped local history so TV-local watches survive & sync UP,
        // while keeping Kids/secondary profiles completely isolated.
        val (dedupedRemote, supersededRemote) = dedupeWatchHistory(history)
        val localForActive = store.getWatchHistory(activeId)
        val (mergedHistory, supersededLocal) = dedupeWatchHistory(dedupedRemote + localForActive)
        val remoteKeySet = dedupedRemote.map { "${it.mediaId}:${it.season ?: 0}:${it.episode ?: 0}" }.toSet()
        for (old in (supersededRemote + supersededLocal).distinctBy { "${it.mediaId}:${it.season ?: 0}:${it.episode ?: 0}" }) {
            if ("${old.mediaId}:${old.season ?: 0}:${old.episode ?: 0}" in remoteKeySet || supersededRemote.contains(old)) {
                runCatching { deleteWatchProgress(old.mediaId, old.season, old.episode, activeId) }
            }
        }
        for (entry in mergedHistory) {
            val k = "${entry.mediaId}:${entry.season ?: 0}:${entry.episode ?: 0}"
            if (k !in remoteKeySet) {
                runCatching { upsertWatchProgress(entry, activeId) }
            }
        }
        store.saveWatchHistory(mergedHistory, activeId)
        if (favSports.isNotEmpty()) store.saveFavoriteSports(favSports, activeId)
        if (favLeagues.isNotEmpty()) store.saveFavoriteLeagues(favLeagues, activeId)
        if (catalogs != null) {
            store.saveFavoriteChannels(favChannels, activeId)
            store.saveEnabledPublicPresets(livePresets, activeId)
        }

        CloudSnapshot(
            profiles = profiles,
            activeSettings = settingsRow,
            watchHistory = mergedHistory,
            syncedByokKeys = syncedKeys,
            watchlist = mergedWatchlist,
            favoriteSports = favSports,
            favoriteLeagues = favLeagues,
            favoriteChannels = favChannels,
            enabledPublicLivePresets = livePresets,
            appearancePatch = appearancePatch,
            tasteProfile = tasteProfile,
            watchedIds = mergedWatchedIds,
        )
    }.getOrNull()

    suspend fun upsertWatchProgress(entry: WatchHistoryEntry, profileId: String = store.getActiveProfileId()) {
        if (profileId == "default") return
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
            put("updated_at", entry.updatedAt.ifBlank { Instant.now().toString() })
        }.toString()
        authedWrite { cfg ->
            Request.Builder()
                .url("${cfg.url.trimEnd('/')}/rest/v1/watch_history?on_conflict=profile_id,media_id,season,episode")
                .header("apikey", cfg.anonKey)
                .header("Authorization", "Bearer ${cfg.accessToken}")
                .header("Prefer", "resolution=merge-duplicates,return=minimal")
                .post(payload.toRequestBody(jsonMedia))
                .build()
        }
    }

    suspend fun deleteWatchProgress(mediaId: String, season: Int?, episode: Int?, profileId: String = store.getActiveProfileId()) {
        if (profileId == "default") return
        val query = buildString {
            append("watch_history?profile_id=eq.").append(enc(profileId))
            append("&media_id=eq.").append(enc(mediaId))
            if (season != null) append("&season=eq.").append(season) else append("&season=is.null")
            if (episode != null) append("&episode=eq.").append(episode) else append("&episode=is.null")
        }
        authedWrite { cfg ->
            Request.Builder()
                .url("${cfg.url.trimEnd('/')}/rest/v1/$query")
                .header("apikey", cfg.anonKey)
                .header("Authorization", "Bearer ${cfg.accessToken}")
                .delete()
                .build()
        }
    }

    suspend fun syncAppearance(appearance: AppearancePrefs, profileId: String = store.getActiveProfileId()) {
        if (profileId == "default") return
        runCatching {
            val body = restGet("profile_settings?profile_id=eq.${enc(profileId)}&select=appearance_json,playback_json")
            val arr = AppJson.decodeFromString<JsonArray>(body)
            val rowObj = arr.firstOrNull()?.jsonObject
            val existingApp = rowObj?.get("appearance_json") as? JsonObject
            val existingPlay = rowObj?.get("playback_json") as? JsonObject
            val mergedApp = buildJsonObject {
                existingApp?.forEach { (k, v) -> put(k, v) }
                put("accentTheme", appearance.accentTheme)
                put("cardScale", appearance.cardScale)
                put("heroCycleSec", appearance.heroCycleSec)
                put("showSportsTab", appearance.showSportsTab)
                put("showWetubeTab", appearance.showWetubeTab)
                put("showClock", appearance.showClock)
                put("kidsModeOverride", appearance.kidsModeOverride)
                put("wetubeKidsMode", appearance.wetubeKidsMode)
                put("blurUnwatchedEpisodes", appearance.blurUnwatchedEpisodes)
                put("hideUnwatchedDescriptions", appearance.hideUnwatchedDescriptions)
            }
            val mergedPlay = buildJsonObject {
                existingPlay?.forEach { (k, v) -> put(k, v) }
                put("audioBoostDb", appearance.audioBoostDb)
                put("autoPlayNextEpisode", appearance.autoPlayNextEpisode)
                put("autoPlayCountdownSec", appearance.autoPlayCountdownSec)
                put("wetubeSponsorBlock", appearance.wetubeSponsorBlock)
                put("onlyShowPreferredAudioLanguages", appearance.onlyShowPreferredAudio)
                put("includeOriginalAudio", appearance.includeOriginalAudio)
                put("blurUnwatchedEpisodes", appearance.blurUnwatchedEpisodes)
                put("hideUnwatchedDescriptions", appearance.hideUnwatchedDescriptions)
            }
            val payload = buildJsonObject {
                put("appearance_json", mergedApp)
                put("playback_json", mergedPlay)
                put("updated_at", Instant.now().toString())
            }.toString()
            authedWrite { cfg ->
                Request.Builder()
                    .url("${cfg.url.trimEnd('/')}/rest/v1/profile_settings?profile_id=eq.${enc(profileId)}")
                    .header("apikey", cfg.anonKey)
                    .header("Authorization", "Bearer ${cfg.accessToken}")
                    .header("Prefer", "return=minimal")
                    .patch(payload.toRequestBody(jsonMedia))
                    .build()
            }
        }
    }

    suspend fun syncWatchedIds(watchedIds: Set<String>, profileId: String = store.getActiveProfileId()) {
        if (profileId == "default") return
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
            authedWrite { cfg ->
                Request.Builder()
                    .url("${cfg.url.trimEnd('/')}/rest/v1/profile_settings?profile_id=eq.${enc(profileId)}")
                    .header("apikey", cfg.anonKey)
                    .header("Authorization", "Bearer ${cfg.accessToken}")
                    .header("Prefer", "return=minimal")
                    .patch(payload.toRequestBody(jsonMedia))
                    .build()
            }
        }
    }

    suspend fun syncProfileOrder(order: List<String>, profileId: String = store.getActiveProfileId()) {
        if (profileId == "default" || order.isEmpty()) return
        runCatching {
            val body = restGet("profile_settings?profile_id=eq.${enc(profileId)}&select=catalogs_json")
            val arr = AppJson.decodeFromString<JsonArray>(body)
            val existingCatalogs = arr.firstOrNull()?.jsonObject?.get("catalogs_json")?.let { it as? JsonObject }
            val mergedCatalogs = buildJsonObject {
                existingCatalogs?.forEach { (k, v) ->
                    if (k != "profileOrder") put(k, v)
                }
                put(
                    "profileOrder",
                    buildJsonArray {
                        order.forEach { add(JsonPrimitive(it)) }
                    },
                )
            }
            val payload = buildJsonObject {
                put("catalogs_json", mergedCatalogs)
                put("updated_at", Instant.now().toString())
            }.toString()
            authedWrite { cfg ->
                Request.Builder()
                    .url("${cfg.url.trimEnd('/')}/rest/v1/profile_settings?profile_id=eq.${enc(profileId)}")
                    .header("apikey", cfg.anonKey)
                    .header("Authorization", "Bearer ${cfg.accessToken}")
                    .header("Prefer", "return=minimal")
                    .patch(payload.toRequestBody(jsonMedia))
                    .build()
            }
        }
    }

    suspend fun clearAllWatchHistory(profileId: String = store.getActiveProfileId()) {
        if (profileId == "default") return
        authedWrite { cfg ->
            Request.Builder()
                .url("${cfg.url.trimEnd('/')}/rest/v1/watch_history?profile_id=eq.${enc(profileId)}")
                .header("apikey", cfg.anonKey)
                .header("Authorization", "Bearer ${cfg.accessToken}")
                .delete()
                .build()
        }
    }
}
