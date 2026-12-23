package com.normandytv.app.data

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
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
    val favoriteLeagues: List<String>,
    val favoriteChannels: Set<String>,
)

class SupabaseSyncClient(private val store: LocalPrefsStore) {
    private val client = OkHttpClient.Builder()
        .connectTimeout(12, TimeUnit.SECONDS)
        .readTimeout(20, TimeUnit.SECONDS)
        .build()

    private val jsonMedia = "application/json; charset=utf-8".toMediaType()

    private fun enc(v: String): String = URLEncoder.encode(v, "UTF-8")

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
            val updated = cfg.copy(
                accessToken = obj["access_token"]?.jsonPrimitive?.contentOrNull.orEmpty(),
                refreshToken = obj["refresh_token"]?.jsonPrimitive?.contentOrNull.orEmpty(),
                userId = obj["user"]?.jsonObject?.get("id")?.jsonPrimitive?.contentOrNull.orEmpty(),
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
                val updated = cfg.copy(
                    accessToken = obj["access_token"]?.jsonPrimitive?.contentOrNull ?: cfg.accessToken,
                    refreshToken = obj["refresh_token"]?.jsonPrimitive?.contentOrNull ?: cfg.refreshToken,
                    userId = obj["user"]?.jsonObject?.get("id")?.jsonPrimitive?.contentOrNull ?: cfg.userId,
                    email = obj["user"]?.jsonObject?.get("email")?.jsonPrimitive?.contentOrNull ?: cfg.email,
                )
                store.saveSupabase(updated)
                updated
            }
        }.getOrNull()
    }

    private suspend fun restGet(path: String): String = withContext(Dispatchers.IO) {
        var cfg = store.getSupabase()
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
        val cfg = store.getSupabase()
        if (!cfg.isSignedIn) return@runCatching null

        val profilesBody = restGet("profiles?user_id=eq.${enc(cfg.userId)}&order=created_at.asc")
        val profiles = AppJson.decodeFromString<JsonArray>(profilesBody).mapNotNull {
            runCatching { AppJson.decodeFromJsonElement<UserProfile>(it) }.getOrNull()
        }
        if (profiles.isEmpty()) return@runCatching CloudSnapshot(emptyList(), null, emptyList(), null, emptyList(), emptyList(), emptySet())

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
        val watchlist = catalogs?.get("watchlist")?.jsonArray?.mapNotNull {
            runCatching { AppJson.decodeFromJsonElement<MediaItem>(it) }.getOrNull()
        } ?: emptyList()
        val favLeagues = catalogs?.get("favoriteLeagues")?.jsonArray?.mapNotNull {
            it.jsonPrimitive.contentOrNull
        } ?: emptyList()
        val favChannels = catalogs?.get("favoriteChannels")?.jsonArray?.mapNotNull {
            it.jsonPrimitive.contentOrNull
        }?.toSet() ?: emptySet()
        val syncedKeys = catalogs?.get("syncedByokKeys")?.takeIf { it is JsonObject }?.let {
            runCatching { AppJson.decodeFromJsonElement<SyncedByokKeys>(it) }.getOrNull()
        }

        if (settingsRow != null && settingsRow.addons.isNotEmpty()) {
            store.saveAddons(settingsRow.addons)
        }
        if (settingsRow != null && settingsRow.playlists.isNotEmpty()) {
            store.savePlaylists(settingsRow.playlists)
        }
        if (watchlist.isNotEmpty()) store.saveWatchlist(watchlist)
        if (history.isNotEmpty()) store.saveWatchHistory(history)
        if (favLeagues.isNotEmpty()) store.saveFavoriteLeagues(favLeagues)
        if (favChannels.isNotEmpty()) store.saveFavoriteChannels(favChannels)

        CloudSnapshot(
            profiles = profiles,
            activeSettings = settingsRow,
            watchHistory = history,
            syncedByokKeys = syncedKeys,
            watchlist = watchlist,
            favoriteLeagues = favLeagues,
            favoriteChannels = favChannels,
        )
    }.getOrNull()

    suspend fun upsertWatchProgress(entry: WatchHistoryEntry) = withContext(Dispatchers.IO) {
        val cfg = store.getSupabase()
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
        val cfg = store.getSupabase()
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

    suspend fun clearAllWatchHistory() = withContext(Dispatchers.IO) {
        val cfg = store.getSupabase()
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
