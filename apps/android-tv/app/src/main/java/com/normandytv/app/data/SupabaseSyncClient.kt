package com.normandytv.app.data

import android.util.Base64
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.decodeFromJsonElement
import kotlinx.serialization.json.encodeToJsonElement
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.longOrNull
import kotlinx.serialization.json.put
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.net.URLEncoder
import java.time.Instant
import java.util.concurrent.TimeUnit

data class WatchHistorySyncResult(
    val watchHistory: List<WatchHistoryEntry>,
    val watchedIds: Set<String>,
    val watchlist: List<MediaItem>,
)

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
    private val refreshMutex = Mutex()
    @Volatile var sessionExpired: Boolean = false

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

        fun decodeJwtExpSec(jwt: String): Long? = runCatching {
            val parts = jwt.split(".")
            if (parts.size < 2) return@runCatching null
            val decoded = Base64.decode(parts[1], Base64.URL_SAFE or Base64.NO_WRAP or Base64.NO_PADDING)
            val obj = AppJson.decodeFromString<JsonObject>(String(decoded, Charsets.UTF_8))
            obj["exp"]?.jsonPrimitive?.longOrNull
        }.getOrNull()

        fun isTokenExpiringSoon(jwt: String, withinSec: Long = 120L): Boolean {
            val exp = decodeJwtExpSec(jwt) ?: return false
            val nowSec = System.currentTimeMillis() / 1000L
            return nowSec + withinSec >= exp
        }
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
            sessionExpired = false
            updated
        }
    }

    suspend fun refreshSession(failedAccessToken: String? = null): SupabaseConfig? = refreshMutex.withLock {
        val cfg = store.getSupabase()
        if (!cfg.isConfigured || cfg.refreshToken.isBlank()) return@withLock null
        // Another coroutine already rotated the session while we waited on the mutex.
        if (failedAccessToken != null &&
            cfg.accessToken.isNotBlank() &&
            cfg.accessToken != failedAccessToken &&
            !isTokenExpiringSoon(cfg.accessToken, 30L)
        ) {
            sessionExpired = false
            return@withLock cfg
        }
        withContext(Dispatchers.IO) {
            val payload = buildJsonObject { put("refresh_token", cfg.refreshToken) }.toString()
            val req = Request.Builder()
                .url("${cfg.url.trimEnd('/')}/auth/v1/token?grant_type=refresh_token")
                .header("apikey", cfg.anonKey)
                .post(payload.toRequestBody(jsonMedia))
                .build()
            runCatching {
                client.newCall(req).execute().use { res ->
                    if (res.code == 400 || res.code == 401) {
                        sessionExpired = true
                        return@use null
                    }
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
                    sessionExpired = false
                    updated
                }
            }.getOrNull()
        }
    }

    private suspend fun ensureFreshSession(): SupabaseConfig? {
        var cfg = ensureUserId(store.getSupabase())
        if (!cfg.isSignedIn || sessionExpired) return null
        if (isTokenExpiringSoon(cfg.accessToken, 120L)) {
            cfg = refreshSession(cfg.accessToken) ?: return null
        }
        return cfg
    }

    private suspend fun restGet(path: String): String = withContext(Dispatchers.IO) {
        var cfg = ensureFreshSession() ?: error(if (sessionExpired) "Session expired" else "Not signed in to Supabase")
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
            cfg = refreshSession(cfg.accessToken) ?: error("Session expired")
            val retry = attempt(cfg)
            code = retry.first
            body = retry.second
        }
        if (code !in 200..299) error("Supabase HTTP $code: ${body.take(160)}")
        body
    }

    private suspend fun authedWrite(buildRequest: (SupabaseConfig) -> Request): Boolean = withContext(Dispatchers.IO) {
        var cfg = ensureFreshSession() ?: return@withContext false
        val code = runCatching {
            client.newCall(buildRequest(cfg)).execute().use { it.code }
        }.getOrDefault(0)
        if (code == 401) {
            cfg = refreshSession(cfg.accessToken) ?: return@withContext false
            val retryCode = runCatching {
                client.newCall(buildRequest(cfg)).execute().use { it.code }
            }.getOrDefault(0)
            return@withContext retryCode in 200..299
        }
        code in 200..299
    }

    private fun normalizeWatchMediaType(raw: String): String = when (raw.trim().lowercase()) {
        "series", "tv" -> "series"
        "sports" -> "sports"
        "channel" -> "channel"
        else -> "movie"
    }

    private fun parseTsMs(iso: String?): Long =
        iso?.takeIf { it.isNotBlank() }?.let { runCatching { Instant.parse(it).toEpochMilli() }.getOrNull() } ?: 0L

    private fun watchEntryKey(mediaId: String, season: Int?, episode: Int?): String =
        "$mediaId:${season ?: 0}:${episode ?: 0}"

    private fun pruneTombstones(raw: Map<String, String>, maxEntries: Int = 100): Map<String, String> {
        val valid = raw.filter { (k, v) -> k.isNotBlank() && parseTsMs(v) > 0L }
        if (valid.size <= maxEntries) return valid
        val clearAll = valid["*"]?.let { "*" to it }
        val rest = valid.entries.filter { it.key != "*" }.sortedByDescending { parseTsMs(it.value) }
        val limit = if (clearAll != null) (maxEntries - 1).coerceAtLeast(0) else maxEntries
        return buildMap {
            if (clearAll != null) put(clearAll.first, clearAll.second)
            rest.take(limit).forEach { put(it.key, it.value) }
        }
    }

    private data class MergeResult(
        val merged: List<WatchHistoryEntry>,
        val uploadCandidates: List<WatchHistoryEntry>,
        val remoteDeleteKeys: List<WatchHistoryEntry>,
        val mergedTombstones: Map<String, String>,
    )

    private fun mergeWatchHistory(
        localList: List<WatchHistoryEntry>,
        remoteList: List<WatchHistoryEntry>,
        localTombs: Map<String, String>,
        remoteTombs: Map<String, String>,
    ): MergeResult {
        val combinedTombs = mutableMapOf<String, String>()
        for ((k, v) in remoteTombs) {
            val prev = combinedTombs[k]
            if (prev == null || parseTsMs(v) > parseTsMs(prev)) combinedTombs[k] = v
        }
        for ((k, v) in localTombs) {
            val prev = combinedTombs[k]
            if (prev == null || parseTsMs(v) > parseTsMs(prev)) combinedTombs[k] = v
        }
        val mergedTombs = pruneTombstones(combinedTombs)
        val clearAllMs = parseTsMs(mergedTombs["*"])

        fun isTombstoned(e: WatchHistoryEntry): Boolean {
            val entryMs = parseTsMs(e.updatedAt)
            if (clearAllMs > 0L && entryMs <= clearAllMs) return true
            val key = watchEntryKey(e.mediaId, e.season, e.episode)
            val tombMs = parseTsMs(mergedTombs[key])
            return tombMs > 0L && entryMs <= tombMs
        }

        fun isFinishedMovie(e: WatchHistoryEntry): Boolean {
            val isSeries = e.mediaType.equals("series", ignoreCase = true) || e.mediaType.equals("tv", ignoreCase = true)
            if (isSeries || e.durationSec < 300 || e.positionSec <= 0) return false
            val ratio = e.positionSec.toFloat() / e.durationSec.toFloat()
            return ratio >= 0.90f || (e.durationSec - e.positionSec) <= 180
        }

        val finishedMovieTombs = mergedTombs.toMutableMap()
        val liveRemote = remoteList.filterNot { isTombstoned(it) || isFinishedMovie(it) }
        val liveLocal = localList.filterNot { isTombstoned(it) || isFinishedMovie(it) }
        val tombDeletedRemote = remoteList.filter { e ->
            if (isFinishedMovie(e)) {
                finishedMovieTombs[watchEntryKey(e.mediaId, e.season, e.episode)] = e.updatedAt.ifBlank { Instant.now().toString() }
                true
            } else {
                isTombstoned(e)
            }
        }

        val (merged, superseded) = dedupeWatchHistory(liveRemote + liveLocal)
        val remoteByKey = remoteList.associateBy { watchEntryKey(it.mediaId, it.season, it.episode) }
        val winningKeys = merged.map { watchEntryKey(it.mediaId, it.season, it.episode) }.toSet()

        val uploadCandidates = merged.filter { entry ->
            val key = watchEntryKey(entry.mediaId, entry.season, entry.episode)
            val remoteMatch = remoteByKey[key]
            remoteMatch == null || parseTsMs(entry.updatedAt) > parseTsMs(remoteMatch.updatedAt)
        }
        val remoteDeleteKeys = (tombDeletedRemote + superseded.filter { s ->
            val k = watchEntryKey(s.mediaId, s.season, s.episode)
            k in remoteByKey && k !in winningKeys
        }).distinctBy { watchEntryKey(it.mediaId, it.season, it.episode) }

        return MergeResult(merged, uploadCandidates, remoteDeleteKeys, pruneTombstones(finishedMovieTombs))
    }

    private fun parseRemoteTombstones(catalogs: JsonObject?): Map<String, String> =
        parseStringMap(catalogs, "watchHistoryTombstones")

    private fun parseStringMap(catalogs: JsonObject?, key: String): Map<String, String> =
        (catalogs?.get(key) as? JsonObject)?.mapNotNull { (k, v) ->
            v.jsonPrimitive.contentOrNull?.takeIf { it.isNotBlank() }?.let { k to it }
        }?.toMap() ?: emptyMap()

    private fun pruneTimestampMap(raw: Map<String, String>, maxEntries: Int = 200): Map<String, String> {
        val valid = raw.filter { (k, v) -> k.isNotBlank() && parseTsMs(v) > 0L }
        if (valid.size <= maxEntries) return valid
        return valid.entries.sortedByDescending { parseTsMs(it.value) }.take(maxEntries).associate { it.key to it.value }
    }

    private fun mergeTimestampMaps(
        remoteMap: Map<String, String>,
        localMap: Map<String, String>,
        maxEntries: Int = 200,
    ): Map<String, String> {
        val out = mutableMapOf<String, String>()
        for (src in listOf(remoteMap, localMap)) {
            for ((k, v) in src) {
                if (k.isBlank() || parseTsMs(v) <= 0L) continue
                val prev = out[k]
                if (prev == null || parseTsMs(v) > parseTsMs(prev)) out[k] = v
            }
        }
        return pruneTimestampMap(out, maxEntries)
    }

    private data class WatchlistMergeResult(
        val merged: List<MediaItem>,
        val mergedAddedAt: Map<String, String>,
        val mergedTombstones: Map<String, String>,
        val remoteDirty: Boolean,
    )

    private fun mergeWatchlist(
        localList: List<MediaItem>,
        remoteList: List<MediaItem>,
        localAddedAt: Map<String, String>,
        remoteAddedAt: Map<String, String>,
        localTombs: Map<String, String>,
        remoteTombs: Map<String, String>,
    ): WatchlistMergeResult {
        val mergedAddedAt = mergeTimestampMaps(remoteAddedAt, localAddedAt, 250)
        val mergedTombs = mergeTimestampMaps(remoteTombs, localTombs, 200)
        fun isTombstoned(id: String): Boolean {
            val tombMs = parseTsMs(mergedTombs[id])
            if (tombMs <= 0L) return false
            val addedMs = parseTsMs(mergedAddedAt[id])
            return addedMs <= tombMs
        }
        fun richness(m: MediaItem): Int =
            (if (!m.poster.isNullOrBlank()) 1 else 0) +
                (if (!m.background.isNullOrBlank()) 1 else 0) +
                (if (!m.description.isNullOrBlank()) 1 else 0)

        val byId = linkedMapOf<String, MediaItem>()
        val orderIdx = mutableMapOf<String, Int>()
        var idx = 0
        for (item in localList + remoteList) {
            if (item.id.isBlank() || isTombstoned(item.id)) continue
            val existing = byId[item.id]
            if (existing == null) {
                byId[item.id] = item
                orderIdx[item.id] = idx++
            } else if (richness(item) > richness(existing)) {
                byId[item.id] = item
            }
        }
        val merged = byId.values.sortedWith(
            compareByDescending<MediaItem> { parseTsMs(mergedAddedAt[it.id]) }
                .thenBy { orderIdx[it.id] ?: 0 },
        ).take(250)
        val remoteDirty = merged.map { it.id } != remoteList.map { it.id } ||
            mergedAddedAt != pruneTimestampMap(remoteAddedAt, 250) ||
            mergedTombs != pruneTimestampMap(remoteTombs, 200)
        return WatchlistMergeResult(merged, mergedAddedAt, mergedTombs, remoteDirty)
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
        if (mergedWatchedIds != remoteWatchedIds) {
            runCatching { syncWatchedIds(mergedWatchedIds, activeId) }
        }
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
        if (tasteProfile != null) {
            store.saveTasteProfile(tasteProfile, activeId)
        }

        val curApp = store.getAppearance(activeId)
        val appearanceObj = settingsRow?.appearance
        val playbackObj = settingsRow?.playback
        val subStyleObj = catalogs?.get("subtitleStyle") as? JsonObject
        val remoteTsMs = settingsRow?.updatedAt?.let {
            runCatching { Instant.parse(it).toEpochMilli() }.getOrNull()
        } ?: 0L
        val localTsMs = store.getAppearanceUpdatedAt(activeId)
        val appearancePatch: AppearancePrefs? = if (localTsMs > 0L && (remoteTsMs == 0L || localTsMs >= remoteTsMs)) {
            // Local TV appearance/sizing/theme is newer (or just recovered from legacy prefs) — preserve it & push UP!
            runCatching { syncAppearance(curApp, activeId) }
            curApp
        } else if (appearanceObj != null || playbackObj != null || subStyleObj != null) {
            val remoteBgStyle = subStyleObj?.get("backgroundOpacity")?.jsonPrimitive?.contentOrNull
                ?: appearanceObj?.get("subtitleBgStyle")?.jsonPrimitive?.contentOrNull
                ?: curApp.subtitleBgStyle
            val remoteBgPct = subStyleObj?.get("backgroundOpacityPct")?.jsonPrimitive?.intOrNull
                ?: appearanceObj?.get("subtitleBgOpacityPct")?.jsonPrimitive?.intOrNull
                ?: curApp.subtitleBgOpacityPct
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
                animeSubtitleSource = appearanceObj?.get("animeSubtitleSource")?.jsonPrimitive?.contentOrNull
                    ?: playbackObj?.get("animeSubtitleSource")?.jsonPrimitive?.contentOrNull
                    ?: subStyleObj?.get("animeSubtitleSource")?.jsonPrimitive?.contentOrNull
                    ?: curApp.animeSubtitleSource,
                subtitleSize = subStyleObj?.get("fontSize")?.jsonPrimitive?.contentOrNull
                    ?: appearanceObj?.get("subtitleSize")?.jsonPrimitive?.contentOrNull
                    ?: curApp.subtitleSize,
                subtitleTextColor = subStyleObj?.get("textColor")?.jsonPrimitive?.contentOrNull
                    ?: appearanceObj?.get("subtitleTextColor")?.jsonPrimitive?.contentOrNull
                    ?: curApp.subtitleTextColor,
                subtitleBgStyle = remoteBgStyle,
                subtitleBgOpacityPct = remoteBgPct.coerceIn(0, 100),
                subtitleBgColor = subStyleObj?.get("backgroundColor")?.jsonPrimitive?.contentOrNull
                    ?: appearanceObj?.get("subtitleBgColor")?.jsonPrimitive?.contentOrNull
                    ?: curApp.subtitleBgColor,
                subtitleFont = subStyleObj?.get("fontFamily")?.jsonPrimitive?.contentOrNull
                    ?: appearanceObj?.get("subtitleFont")?.jsonPrimitive?.contentOrNull
                    ?: curApp.subtitleFont,
                subtitleEdge = subStyleObj?.get("edgeStyle")?.jsonPrimitive?.contentOrNull
                    ?: appearanceObj?.get("subtitleEdge")?.jsonPrimitive?.contentOrNull
                    ?: curApp.subtitleEdge,
                onlyShowPreferredAudio = playbackObj?.get("onlyShowPreferredAudioLanguages")?.jsonPrimitive?.booleanOrNull ?: curApp.onlyShowPreferredAudio,
                includeOriginalAudio = playbackObj?.get("includeOriginalAudio")?.jsonPrimitive?.booleanOrNull ?: curApp.includeOriginalAudio,
            ).also {
                store.saveAppearance(it, activeId)
                if (remoteTsMs > 0L) store.saveAppearanceUpdatedAt(remoteTsMs, activeId)
            }
        } else null

        // Cache every profile's addons locally so switching to a Kids/secondary profile offline
        // can still inherit VOD stream & subtitle addons from the primary profile when needed.
        allRows.forEach { (pid, row) ->
            if (row.addons.isNotEmpty()) {
                store.saveAddons(row.addons, pid)
            }
        }
        val primaryAdultId = profiles.firstOrNull { !it.isKids }?.id
        val primaryAdultAddons = primaryAdultId?.let { allRows[it]?.addons }.orEmpty()
        val resolvedActiveSettings = if (settingsRow != null && primaryAdultId != null && primaryAdultId != activeId && primaryAdultAddons.isNotEmpty()) {
            val mergedAddons = store.inheritMissingProfileAddons(settingsRow.addons, primaryAdultAddons)
            if (mergedAddons != settingsRow.addons) {
                store.saveAddons(mergedAddons, activeId)
                settingsRow.copy(addons = mergedAddons)
            } else {
                settingsRow
            }
        } else {
            settingsRow
        }
        if (settingsRow != null && settingsRow.playlists.isNotEmpty()) {
            store.savePlaylists(settingsRow.playlists, activeId)
        }
        val wlMerge = mergeWatchlist(
            localList = store.getWatchlist(activeId),
            remoteList = watchlist,
            localAddedAt = store.getWatchlistAddedAt(activeId),
            remoteAddedAt = parseStringMap(catalogs, "watchlistAddedAt"),
            localTombs = store.getWatchlistTombstones(activeId),
            remoteTombs = parseStringMap(catalogs, "watchlistTombstones"),
        )
        store.saveWatchlist(wlMerge.merged, activeId)
        store.saveWatchlistAddedAt(wlMerge.mergedAddedAt, activeId)
        store.saveWatchlistTombstones(wlMerge.mergedTombstones, activeId)
        if (wlMerge.remoteDirty) {
            runCatching { syncWatchlist(wlMerge.merged, wlMerge.mergedAddedAt, wlMerge.mergedTombstones, activeId) }
        }
        val mergedWatchlist = wlMerge.merged

        // Merge cloud history with profile-scoped local history using tombstones & latest-wins timestamps.
        val localTombs = store.getWatchHistoryTombstones(activeId)
        val remoteTombs = parseRemoteTombstones(catalogs)
        val mergeRes = mergeWatchHistory(store.getWatchHistory(activeId), history, localTombs, remoteTombs)
        for (old in mergeRes.remoteDeleteKeys) {
            runCatching { deleteWatchProgress(old.mediaId, old.season, old.episode, activeId) }
        }
        for (entry in mergeRes.uploadCandidates) {
            runCatching { upsertWatchProgress(entry, activeId) }
        }
        store.saveWatchHistory(mergeRes.merged, activeId)
        store.saveWatchHistoryTombstones(mergeRes.mergedTombstones, activeId)
        if (mergeRes.mergedTombstones != remoteTombs) {
            runCatching { syncWatchHistoryTombstones(mergeRes.mergedTombstones, activeId) }
        }
        val mergedHistory = mergeRes.merged
        if (favSports.isNotEmpty()) store.saveFavoriteSports(favSports, activeId)
        if (favLeagues.isNotEmpty()) store.saveFavoriteLeagues(favLeagues, activeId)
        if (catalogs != null) {
            if (catalogs.containsKey("favoriteChannels")) {
                store.saveFavoriteChannels(favChannels, activeId)
            }
            if (catalogs.containsKey("enabledPublicLivePresets")) {
                store.saveEnabledPublicPresets(livePresets, activeId)
            }
        }

        CloudSnapshot(
            profiles = profiles,
            activeSettings = resolvedActiveSettings,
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

    suspend fun syncWatchHistoryOnly(profileId: String = store.getActiveProfileId()): WatchHistorySyncResult? = runCatching {
        if (profileId == "default") return@runCatching null
        val cfg = ensureUserId(store.getSupabase())
        if (!cfg.isSignedIn) return@runCatching null

        val historyBody = restGet("watch_history?profile_id=eq.${enc(profileId)}&order=updated_at.desc&limit=50")
        val remoteHistory = AppJson.decodeFromString<JsonArray>(historyBody).mapNotNull { el ->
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

        val catalogs = runCatching {
            val body = restGet("profile_settings?profile_id=eq.${enc(profileId)}&select=catalogs_json")
            AppJson.decodeFromString<JsonArray>(body).firstOrNull()?.jsonObject?.get("catalogs_json") as? JsonObject
        }.getOrNull()

        val remoteTombs = parseRemoteTombstones(catalogs)
        val localTombs = store.getWatchHistoryTombstones(profileId)
        val mergeRes = mergeWatchHistory(store.getWatchHistory(profileId), remoteHistory, localTombs, remoteTombs)

        for (old in mergeRes.remoteDeleteKeys) {
            runCatching { deleteWatchProgress(old.mediaId, old.season, old.episode, profileId) }
        }
        for (entry in mergeRes.uploadCandidates) {
            runCatching { upsertWatchProgress(entry, profileId) }
        }
        if (mergeRes.mergedTombstones != remoteTombs) {
            runCatching { syncWatchHistoryTombstones(mergeRes.mergedTombstones, profileId) }
        }

        val remoteWatched = (catalogs?.get("watchedIds") as? JsonArray)?.mapNotNull {
            it.jsonPrimitive.contentOrNull?.takeIf { s -> s.isNotBlank() }
        }?.toSet() ?: emptySet()
        val mergedWatched = (remoteWatched + store.getWatchedIds(profileId)).take(1500).toSet()
        if (mergedWatched != remoteWatched) {
            runCatching { syncWatchedIds(mergedWatched, profileId) }
        }

        val remoteWatchlist = (catalogs?.get("watchlist") as? JsonArray)?.mapNotNull {
            runCatching { AppJson.decodeFromJsonElement<MediaItem>(it) }.getOrNull()
        } ?: emptyList()
        val wlMerge = mergeWatchlist(
            localList = store.getWatchlist(profileId),
            remoteList = remoteWatchlist,
            localAddedAt = store.getWatchlistAddedAt(profileId),
            remoteAddedAt = parseStringMap(catalogs, "watchlistAddedAt"),
            localTombs = store.getWatchlistTombstones(profileId),
            remoteTombs = parseStringMap(catalogs, "watchlistTombstones"),
        )
        if (wlMerge.remoteDirty) {
            runCatching { syncWatchlist(wlMerge.merged, wlMerge.mergedAddedAt, wlMerge.mergedTombstones, profileId) }
        }

        store.saveWatchHistory(mergeRes.merged, profileId)
        store.saveWatchHistoryTombstones(mergeRes.mergedTombstones, profileId)
        store.saveWatchedIds(mergedWatched, profileId)
        store.saveWatchlist(wlMerge.merged, profileId)
        store.saveWatchlistAddedAt(wlMerge.mergedAddedAt, profileId)
        store.saveWatchlistTombstones(wlMerge.mergedTombstones, profileId)

        WatchHistorySyncResult(mergeRes.merged, mergedWatched, wlMerge.merged)
    }.getOrNull()

    suspend fun upsertWatchProgress(entry: WatchHistoryEntry, profileId: String = store.getActiveProfileId()): Boolean {
        if (profileId == "default") return false
        val payload = buildJsonObject {
            put("profile_id", profileId)
            put("media_id", entry.mediaId)
            put("media_type", normalizeWatchMediaType(entry.mediaType))
            put("title", entry.title)
            entry.poster?.let { put("poster", it) }
            entry.backdrop?.let { put("backdrop", it) }
            // Always emit explicit JSON null for movies so PostgREST matches UNIQUE NULLS NOT DISTINCT.
            put("season", entry.season?.let { JsonPrimitive(it) } ?: JsonNull)
            put("episode", entry.episode?.let { JsonPrimitive(it) } ?: JsonNull)
            entry.episodeTitle?.let { put("episode_title", it) }
            put("position_sec", entry.positionSec)
            put("duration_sec", entry.durationSec)
            put("updated_at", entry.updatedAt.ifBlank { Instant.now().toString() })
        }.toString()
        return authedWrite { cfg ->
            Request.Builder()
                .url("${cfg.url.trimEnd('/')}/rest/v1/watch_history?on_conflict=profile_id,media_id,season,episode")
                .header("apikey", cfg.anonKey)
                .header("Authorization", "Bearer ${cfg.accessToken}")
                .header("Prefer", "resolution=merge-duplicates,return=minimal")
                .post(payload.toRequestBody(jsonMedia))
                .build()
        }
    }

    suspend fun syncWatchHistoryTombstones(tombstones: Map<String, String>, profileId: String = store.getActiveProfileId()) {
        if (profileId == "default") return
        runCatching {
            val body = restGet("profile_settings?profile_id=eq.${enc(profileId)}&select=catalogs_json")
            val arr = AppJson.decodeFromString<JsonArray>(body)
            val existingCatalogs = arr.firstOrNull()?.jsonObject?.get("catalogs_json")?.let { it as? JsonObject }
            val mergedCatalogs = buildJsonObject {
                existingCatalogs?.forEach { (k, v) ->
                    if (k != "watchHistoryTombstones") put(k, v)
                }
                put(
                    "watchHistoryTombstones",
                    buildJsonObject {
                        pruneTombstones(tombstones).forEach { (k, v) -> put(k, JsonPrimitive(v)) }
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
            val body = restGet("profile_settings?profile_id=eq.${enc(profileId)}&select=appearance_json,playback_json,catalogs_json")
            val arr = AppJson.decodeFromString<JsonArray>(body)
            val rowObj = arr.firstOrNull()?.jsonObject
            val existingApp = rowObj?.get("appearance_json") as? JsonObject
            val existingPlay = rowObj?.get("playback_json") as? JsonObject
            val existingCatalogs = rowObj?.get("catalogs_json") as? JsonObject
            val existingSubStyle = existingCatalogs?.get("subtitleStyle") as? JsonObject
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
                put("animeSubtitleSource", appearance.animeSubtitleSource)
                put("subtitleSize", appearance.subtitleSize)
                put("subtitleTextColor", appearance.subtitleTextColor)
                put("subtitleBgStyle", appearance.subtitleBgStyle)
                put("subtitleBgOpacityPct", appearance.subtitleBgOpacityPct)
                put("subtitleBgColor", appearance.subtitleBgColor)
                put("subtitleFont", appearance.subtitleFont)
                put("subtitleEdge", appearance.subtitleEdge)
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
                put("animeSubtitleSource", appearance.animeSubtitleSource)
            }
            val mergedSubStyle = buildJsonObject {
                existingSubStyle?.forEach { (k, v) -> put(k, v) }
                put("fontSize", appearance.subtitleSize)
                put("textColor", appearance.subtitleTextColor)
                put("backgroundOpacity", appearance.subtitleBgStyle)
                put("backgroundOpacityPct", appearance.subtitleBgOpacityPct)
                put("backgroundColor", appearance.subtitleBgColor)
                put("fontFamily", appearance.subtitleFont)
                put("edgeStyle", appearance.subtitleEdge)
                put("animeSubtitleSource", appearance.animeSubtitleSource)
            }
            val mergedCatalogs = buildJsonObject {
                existingCatalogs?.forEach { (k, v) -> put(k, v) }
                put("subtitleStyle", mergedSubStyle)
            }
            val payload = buildJsonObject {
                put("appearance_json", mergedApp)
                put("playback_json", mergedPlay)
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

    suspend fun syncWatchlist(
        watchlist: List<MediaItem>,
        addedAt: Map<String, String>,
        tombstones: Map<String, String>,
        profileId: String = store.getActiveProfileId(),
    ) {
        if (profileId == "default") return
        runCatching {
            val body = restGet("profile_settings?profile_id=eq.${enc(profileId)}&select=catalogs_json")
            val arr = AppJson.decodeFromString<JsonArray>(body)
            val existingCatalogs = arr.firstOrNull()?.jsonObject?.get("catalogs_json")?.let { it as? JsonObject }
            val mergedCatalogs = buildJsonObject {
                existingCatalogs?.forEach { (k, v) ->
                    if (k != "watchlist" && k != "watchlistAddedAt" && k != "watchlistTombstones") put(k, v)
                }
                put("watchlist", AppJson.encodeToJsonElement(watchlist.take(250)))
                put(
                    "watchlistAddedAt",
                    buildJsonObject {
                        pruneTimestampMap(addedAt, 250).forEach { (k, v) -> put(k, JsonPrimitive(v)) }
                    },
                )
                put(
                    "watchlistTombstones",
                    buildJsonObject {
                        pruneTimestampMap(tombstones, 200).forEach { (k, v) -> put(k, JsonPrimitive(v)) }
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
