package com.normandytv.app.data

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withPermit
import kotlinx.coroutines.withContext
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.decodeFromJsonElement
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.longOrNull
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray
import okhttp3.Call
import okhttp3.Callback
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import java.io.IOException
import java.net.URLEncoder
import java.util.concurrent.TimeUnit

class WorkerApiClient(private val byokProvider: () -> ByokConfig) {
    private val client = OkHttpClient.Builder()
        .dns(ResilientDns)
        .connectTimeout(12, TimeUnit.SECONDS)
        .readTimeout(25, TimeUnit.SECONDS)
        .build()

    private val probeClient = OkHttpClient.Builder()
        .dns(ResilientDns)
        .connectTimeout(5, TimeUnit.SECONDS)
        .readTimeout(6, TimeUnit.SECONDS)
        .followRedirects(true)
        .followSslRedirects(true)
        .build()

    private val jsonMedia = "application/json; charset=utf-8".toMediaType()

    private fun baseUrl(): String = byokProvider().customWorkerUrl.trim().trimEnd('/')

    private fun enc(v: String): String = URLEncoder.encode(v, "UTF-8")

    private fun JsonElement?.str(): String? = (this as? JsonPrimitive)?.contentOrNull?.takeIf { it.isNotBlank() }
    private fun JsonElement?.intVal(): Int? = (this as? JsonPrimitive)?.let { it.intOrNull ?: it.contentOrNull?.toIntOrNull() }
    private fun JsonElement?.longVal(): Long? = (this as? JsonPrimitive)?.let { it.longOrNull ?: it.contentOrNull?.toLongOrNull() }
    private fun JsonElement?.doubleVal(): Double? = (this as? JsonPrimitive)?.let { it.doubleOrNull ?: it.contentOrNull?.toDoubleOrNull() }
    private fun JsonElement?.boolVal(): Boolean? = (this as? JsonPrimitive)?.booleanOrNull
    private fun JsonElement?.objOrNull(): JsonObject? = this as? JsonObject
    private fun JsonElement?.arrOrNull(): JsonArray? = this as? JsonArray

    private fun applyHeaders(builder: Request.Builder): Request.Builder {
        val byok = byokProvider()
        if (byok.tmdbApiKey.isNotBlank()) builder.header("X-TMDB-Key", byok.tmdbApiKey.trim())
        if (byok.geminiApiKey.isNotBlank()) builder.header("X-Gemini-Key", byok.geminiApiKey.trim())
        if (byok.groqApiKey.isNotBlank()) builder.header("X-Groq-Key", byok.groqApiKey.trim())
        if (byok.customAiApiKey.isNotBlank()) builder.header("X-Custom-AI-Key", byok.customAiApiKey.trim())
        if (byok.customAiUrl.isNotBlank()) builder.header("X-Custom-AI-Url", byok.customAiUrl.trim())
        if (byok.customAiModel.isNotBlank()) builder.header("X-Custom-AI-Model", byok.customAiModel.trim())
        if (byok.rdToken.isNotBlank()) builder.header("X-RD-Token", byok.rdToken.trim())
        if (byok.torboxToken.isNotBlank()) builder.header("X-TorBox-Token", byok.torboxToken.trim())
        return builder
    }

    private suspend fun executeJson(req: Request): JsonObject = suspendCancellableCoroutine { cont ->
        val call = client.newCall(req)
        cont.invokeOnCancellation { runCatching { call.cancel() } }
        call.enqueue(object : Callback {
            override fun onFailure(call: Call, e: IOException) {
                if (cont.isActive) cont.resumeWithException(e)
            }

            override fun onResponse(call: Call, response: Response) {
                try {
                    response.use { res ->
                        val body = res.body?.string().orEmpty()
                        if (!res.isSuccessful) error("HTTP ${res.code}: ${body.take(180)}")
                        val decoded = AppJson.decodeFromString<JsonObject>(body)
                        if (cont.isActive) cont.resume(decoded)
                    }
                } catch (t: Throwable) {
                    if (cont.isActive) cont.resumeWithException(t)
                }
            }
        })
    }

    private fun isAllowedWorkerBase(base: String): Boolean {
        if (base.startsWith("https://", ignoreCase = true)) return true
        if (!base.startsWith("http://", ignoreCase = true)) return false
        val host = runCatching { java.net.URI(base).host?.lowercase().orEmpty() }.getOrDefault("")
        return host == "localhost" ||
            host == "127.0.0.1" ||
            Regex("^(192\\.168\\.|10\\.|172\\.(1[6-9]|2\\d|3[01])\\.)").containsMatchIn(host)
    }

    private suspend fun getJson(path: String): JsonObject {
        val base = baseUrl()
        require(isAllowedWorkerBase(base)) { "Worker URL must use HTTPS (or local LAN HTTP)" }
        val req = applyHeaders(Request.Builder().url("$base$path").get()).build()
        return executeJson(req)
    }

    private suspend fun postJson(path: String, payload: String): JsonObject {
        val base = baseUrl()
        require(isAllowedWorkerBase(base)) { "Worker URL must use HTTPS (or local LAN HTTP)" }
        val req = applyHeaders(
            Request.Builder().url("$base$path").post(payload.toRequestBody(jsonMedia)),
        ).build()
        return executeJson(req)
    }

    /** Resiliently parses TMDB / Stremio meta items even when numeric fields (tmdbId, imdbRating, releaseInfo) arrive as numbers or strings. */
    private fun parseMediaItem(el: JsonElement): MediaItem? {
        val o = el.objOrNull() ?: return null
        val id = o["id"].str() ?: o["tmdbId"].str() ?: return null
        val type = o["type"].str() ?: o["mediaType"].str() ?: "movie"
        val name = o["name"].str() ?: o["title"].str() ?: "Untitled"
        val genres = o["genres"].arrOrNull()?.mapNotNull { it.str() } ?: emptyList()
        return MediaItem(
            id = id,
            type = type,
            name = name,
            poster = o["poster"].str() ?: o["posterPath"].str(),
            background = o["background"].str() ?: o["backdrop"].str() ?: o["backdropPath"].str(),
            logo = o["logo"].str(),
            description = o["description"].str() ?: o["overview"].str(),
            releaseInfo = o["releaseInfo"].str() ?: o["releaseDate"].str()?.take(4) ?: o["year"].str(),
            imdbRating = o["imdbRating"].str() ?: o["voteAverage"].doubleVal()?.let { "%.1f".format(it) },
            runtime = o["runtime"].str(),
            certification = o["certification"].str(),
            genres = genres,
            imdbId = o["imdbId"].str(),
            tmdbId = o["tmdbId"].str(),
        )
    }

    private fun parseMediaItems(arr: JsonArray?): List<MediaItem> =
        arr?.mapNotNull { parseMediaItem(it) } ?: emptyList()

    private fun parseBadges(el: JsonElement?): StreamBadges {
        val b = el.objOrNull() ?: return StreamBadges()
        return StreamBadges(
            resolution = b["resolution"].str(),
            hdr = b["hdr"].str(),
            audio = b["audio"].str(),
            codec = b["codec"].str(),
            sizeGb = b["sizeGb"].doubleVal(),
            seeders = b["seeders"].intVal(),
        )
    }

    private fun parseLiveChannel(el: JsonElement): LiveChannel? {
        val o = el.objOrNull() ?: return null
        val url = o["url"].str() ?: return null
        val name = o["name"].str() ?: o["cleanName"].str() ?: "Channel"
        return LiveChannel(
            id = o["id"].str() ?: url,
            name = name,
            cleanName = o["cleanName"].str() ?: name,
            url = url,
            logo = o["logo"].str(),
            groupTitle = o["groupTitle"].str(),
            tvgId = o["tvgId"].str(),
            sourceId = o["sourceId"].str() ?: "public",
            priority = o["priority"].str() ?: "fallback",
            badges = parseBadges(o["badges"]),
        )
    }

    private fun parseResolvedStream(el: JsonElement, fallbackAddonName: String = ""): ResolvedStream? {
        val o = el.objOrNull() ?: return null
        val url = o["url"].str()
        val infoHash = o["infoHash"].str()
        if (url.isNullOrBlank() && infoHash.isNullOrBlank()) return null
        val clean = o["cleanTitle"].str() ?: o["title"].str() ?: o["channelName"].str() ?: o["rawTitle"].str() ?: "Stream"
        return ResolvedStream(
            id = o["id"].str() ?: url ?: infoHash ?: clean,
            addonId = o["addonId"].str(),
            addonName = o["addonName"].str() ?: o["sourceName"].str() ?: fallbackAddonName,
            rawTitle = o["rawTitle"].str() ?: o["channelName"].str() ?: clean,
            cleanTitle = clean,
            subtitle = o["subtitle"].str() ?: o["description"].str(),
            filename = o["filename"].str(),
            url = url,
            infoHash = infoHash,
            fileIdx = o["fileIdx"].intVal(),
            badges = parseBadges(o["badges"]),
            webCompatible = o["webCompatible"].boolVal() ?: true,
            isDebridCached = o["isDebridCached"].boolVal() ?: false,
        )
    }

    suspend fun fetchPopular(type: String, kids: Boolean = false, page: Int = 1): Pair<List<MediaItem>, Boolean> {
        val obj = getJson("/api/tmdb/popular?type=${enc(type)}&kids=${if (kids) "1" else "0"}&page=$page")
        val items = parseMediaItems(obj["items"].arrOrNull())
        val hasMore = obj["hasMore"].boolVal() ?: (items.size >= 15)
        return items to hasMore
    }

    suspend fun fetchDiscover(
        category: String,
        mediaType: String = "all",
        page: Int = 1,
        kids: Boolean = false,
    ): Pair<List<MediaItem>, Boolean> {
        val obj = getJson(
            "/api/tmdb/discover?category=${enc(category)}&type=${enc(mediaType)}&page=$page&kids=${if (kids) "1" else "0"}",
        )
        val items = parseMediaItems(obj["items"].arrOrNull())
        val hasMore = obj["hasMore"].boolVal() ?: (items.size >= 15)
        return items to hasMore
    }

    suspend fun fetchStreamingShelves(region: String = "US", kids: Boolean = false): List<MediaShelf> {
        val obj = getJson("/api/tmdb/streaming-shelves?region=${enc(region)}&kids=${if (kids) "1" else "0"}&exclusive=1")
        return obj["shelves"].arrOrNull()?.mapNotNull { el ->
            val s = el.objOrNull() ?: return@mapNotNull null
            val id = s["serviceId"].str() ?: return@mapNotNull null
            val name = s["name"].str() ?: id
            val items = parseMediaItems(s["items"].arrOrNull())
            if (items.isEmpty()) null
            else MediaShelf(
                key = "stream-$id",
                title = name,
                badge = "Streaming",
                items = items,
                hasMore = s["hasMore"].boolVal() ?: false,
                accentHex = s["color"].str(),
                categoryKind = "streaming",
            )
        } ?: emptyList()
    }

    suspend fun fetchStudioShelves(kids: Boolean = false): List<MediaShelf> {
        val obj = getJson("/api/tmdb/studio-shelves?kids=${if (kids) "1" else "0"}")
        return obj["shelves"].arrOrNull()?.mapNotNull { el ->
            val s = el.objOrNull() ?: return@mapNotNull null
            val id = s["studioId"].str() ?: return@mapNotNull null
            val name = s["name"].str() ?: id
            val items = parseMediaItems(s["items"].arrOrNull())
            if (items.isEmpty()) null
            else MediaShelf(
                key = "studio-$id",
                title = name,
                badge = "Studio",
                items = items,
                hasMore = s["hasMore"].boolVal() ?: false,
                accentHex = s["color"].str(),
                categoryKind = "studio",
            )
        } ?: emptyList()
    }

    suspend fun fetchKidsCatalogs(): List<MediaShelf> {
        val obj = getJson("/api/tmdb/kids-catalogs")
        return obj["shelves"].arrOrNull()?.mapNotNull { el ->
            val s = el.objOrNull() ?: return@mapNotNull null
            val id = s["id"].str() ?: return@mapNotNull null
            val title = s["title"].str() ?: id
            val items = parseMediaItems(s["items"].arrOrNull())
            if (items.isEmpty()) null
            else MediaShelf(
                key = "kids-$id",
                title = title,
                badge = "Kids",
                items = items,
                hasMore = s["hasMore"].boolVal() ?: false,
                categoryKind = "kids",
            )
        } ?: emptyList()
    }

    suspend fun searchTitles(query: String, kids: Boolean = false): List<MediaItem> {
        val obj = getJson("/api/recommendations/search-seeds?q=${enc(query)}&kids=${if (kids) "1" else "0"}")
        return obj["items"].arrOrNull()?.mapNotNull { parseMediaItem(it) } ?: emptyList()
    }

    suspend fun fetchAddonCatalog(
        manifestUrl: String,
        type: String,
        catalogId: String,
        search: String? = null,
        skip: Int = 0,
        genre: String? = null,
    ): List<MediaItem> {
        val body = buildJsonObject {
            put("manifestUrl", manifestUrl)
            put("type", type)
            put("catalogId", catalogId)
            if (!search.isNullOrBlank()) {
                put("search", search)
            }
            if (!search.isNullOrBlank() || skip > 0 || !genre.isNullOrBlank()) {
                put(
                    "extra",
                    buildJsonObject {
                        if (!genre.isNullOrBlank()) put("genre", genre)
                        if (!search.isNullOrBlank()) put("search", search)
                        if (skip > 0) put("skip", skip.toString())
                    },
                )
            }
        }.toString()
        val obj = postJson("/api/addons/catalog", body)
        return parseMediaItems(obj["metas"].arrOrNull() ?: obj["items"].arrOrNull())
    }

    suspend fun fetchAddonManifest(manifestUrl: String): AddonManifest? {
        val body = buildJsonObject { put("manifestUrl", manifestUrl) }.toString()
        val obj = postJson("/api/addons/manifest", body)
        val el = obj["manifest"].objOrNull() ?: obj
        val catalogs = el["catalogs"].arrOrNull()?.mapNotNull { cEl ->
            val co = cEl.objOrNull() ?: return@mapNotNull null
            val cid = co["id"].str() ?: return@mapNotNull null
            val extra = co["extra"].arrOrNull()
            val requiresSearch = extra?.any { ex ->
                val eo = ex.objOrNull() ?: return@any false
                eo["name"].str() == "search" && eo["isRequired"].boolVal() == true
            } == true
            if (requiresSearch) return@mapNotNull null
            AddonCatalogDef(
                type = co["type"].str() ?: "movie",
                id = cid,
                name = co["name"].str(),
            )
        } ?: emptyList()
        val id = el["id"].str() ?: return null
        return AddonManifest(
            id = id,
            name = el["name"].str() ?: id,
            description = el["description"].str(),
            version = el["version"].str(),
            catalogs = catalogs,
        )
    }

    suspend fun fetchTitleDetails(type: String, id: String): TitleDetails? {
        val t = if (type.equals("series", true) || type.equals("tv", true)) "series" else "movie"
        val obj = getJson("/api/title/${enc(t)}/${enc(id)}/details")
        val d = obj["details"].objOrNull() ?: return null
        val cast = d["cast"].arrOrNull()?.mapNotNull { el ->
            val co = el.objOrNull() ?: return@mapNotNull null
            CastMember(
                id = co["id"].intVal() ?: return@mapNotNull null,
                name = co["name"].str() ?: "",
                character = co["character"].str(),
                profilePath = co["profilePath"].str(),
                episodeCount = co["episodeCount"].intVal(),
            )
        } ?: emptyList()
        val seasons = d["seasons"].arrOrNull()?.mapNotNull { el ->
            val so = el.objOrNull() ?: return@mapNotNull null
            SeasonSummary(
                seasonNumber = so["seasonNumber"].intVal() ?: return@mapNotNull null,
                name = so["name"].str() ?: "Season",
                episodeCount = so["episodeCount"].intVal() ?: 0,
                poster = so["poster"].str(),
            )
        } ?: emptyList()
        val collectionObj = d["collection"].objOrNull()
        val collectionName = collectionObj?.get("name").str()
        val collectionItems = parseMediaItems(
            collectionObj?.get("parts").arrOrNull()
                ?: collectionObj?.get("items").arrOrNull()
                ?: d["collectionItems"].arrOrNull(),
        )
        val spinoffs = parseMediaItems(
            d["relatedFranchise"].arrOrNull() ?: d["spinoffs"].arrOrNull(),
        )
        val recs = parseMediaItems(d["recommendations"].arrOrNull())
        val genres = d["genres"].arrOrNull()?.mapNotNull { it.str() } ?: emptyList()
        return TitleDetails(
            id = d["id"].str() ?: id,
            tmdbId = d["tmdbId"].intVal(),
            imdbId = d["imdbId"].str(),
            mediaType = d["mediaType"].str() ?: t,
            title = d["title"].str(),
            tagline = d["tagline"].str(),
            overview = d["overview"].str() ?: d["description"].str(),
            poster = d["poster"].str(),
            backdrop = d["backdrop"].str() ?: d["background"].str(),
            releaseDate = d["releaseDate"].str(),
            runtime = d["runtime"].intVal(),
            voteAverage = d["voteAverage"].doubleVal(),
            status = d["status"].str(),
            certification = d["certification"].str(),
            genres = genres,
            originalLanguage = d["originalLanguage"].str() ?: d["spokenLanguages"].arrOrNull()?.firstOrNull()?.str(),
            cast = cast,
            seasons = seasons,
            collectionName = collectionName,
            collectionItems = collectionItems,
            spinoffs = spinoffs,
            recommendations = recs,
        )
    }

    suspend fun fetchTitleCredits(type: String, id: String): List<CastMember> = runCatching {
        val t = if (type.equals("series", true) || type.equals("tv", true)) "series" else "movie"
        val obj = getJson("/api/title/${enc(t)}/${enc(id)}/credits")
        obj["cast"].arrOrNull()?.mapNotNull { el ->
            val co = el.objOrNull() ?: return@mapNotNull null
            CastMember(
                id = co["id"].intVal() ?: return@mapNotNull null,
                name = co["name"].str() ?: return@mapNotNull null,
                character = co["character"].str(),
                profilePath = co["profilePath"].str(),
                episodeCount = co["episodeCount"].intVal(),
            )
        } ?: emptyList()
    }.getOrDefault(emptyList())

    suspend fun fetchSeasonEpisodes(id: String, season: Int): List<EpisodeItem> {
        val obj = getJson("/api/title/series/${enc(id)}/season/$season")
        val eps = obj["season"].objOrNull()?.get("episodes").arrOrNull() ?: return emptyList()
        return eps.mapNotNull { el ->
            val o = el.objOrNull() ?: return@mapNotNull null
            val guests = o["guestStars"].arrOrNull()?.mapNotNull { gEl ->
                val go = gEl.objOrNull() ?: return@mapNotNull null
                CastMember(
                    id = go["id"].intVal() ?: return@mapNotNull null,
                    name = go["name"].str() ?: return@mapNotNull null,
                    character = go["character"].str(),
                    profilePath = go["profilePath"].str(),
                )
            } ?: emptyList()
            EpisodeItem(
                season = o["seasonNumber"].intVal() ?: o["season"].intVal() ?: season,
                episode = o["episodeNumber"].intVal() ?: o["episode"].intVal() ?: return@mapNotNull null,
                name = o["name"].str() ?: o["title"].str() ?: "Episode",
                overview = o["overview"].str(),
                thumbnail = o["stillPath"].str() ?: o["thumbnail"].str(),
                airDate = o["airDate"].str(),
                runtime = o["runtimeMin"].intVal() ?: o["runtime"].intVal(),
                voteAverage = o["voteAverage"].doubleVal(),
                director = o["director"].str(),
                writer = o["writer"].str(),
                guestStars = guests,
            )
        }
    }

    suspend fun fetchActorProfile(actorId: Int): ActorProfile? {
        val obj = getJson("/api/actors/$actorId")
        val a = obj["actor"].objOrNull() ?: return null
        val credits = a["credits"].arrOrNull()?.mapNotNull { el ->
            val co = el.objOrNull() ?: return@mapNotNull null
            val rawId = co["id"].str() ?: return@mapNotNull null
            val normId = if (rawId.startsWith("tmdb:") || rawId.startsWith("tt")) rawId else "tmdb:$rawId"
            val rawType = co["mediaType"].str() ?: co["type"].str() ?: "movie"
            val normType = if (rawType.equals("tv", true) || rawType.equals("series", true)) "series" else "movie"
            val year = co["year"].intVal()
            ActorCredit(
                id = normId,
                title = co["title"].str() ?: co["name"].str() ?: "",
                mediaType = normType,
                character = co["character"].str(),
                poster = co["poster"].str(),
                year = year,
                releaseInfo = co["releaseInfo"].str() ?: year?.toString(),
                voteAverage = co["voteAverage"].doubleVal(),
            )
        } ?: emptyList()
        val awards = a["awards"].arrOrNull()?.mapNotNull { el ->
            val ao = el.objOrNull() ?: return@mapNotNull null
            val name = ao["name"].str() ?: return@mapNotNull null
            ActorAward(
                name = name,
                year = ao["year"].str().orEmpty(),
                status = ao["status"].str() ?: "nominated",
            )
        } ?: emptyList()
        val popSeries = a["popularitySeries"].arrOrNull()?.mapNotNull { el ->
            val po = el.objOrNull() ?: return@mapNotNull null
            PopularityPoint(
                date = po["date"].str().orEmpty(),
                value = po["value"].doubleVal() ?: 0.0,
            )
        } ?: emptyList()
        return ActorProfile(
            id = a["id"].intVal() ?: actorId,
            name = a["name"].str() ?: "",
            subtitle = a["subtitle"].str(),
            biography = a["biography"].str(),
            birthday = a["birthday"].str(),
            age = a["age"].intVal(),
            placeOfBirth = a["placeOfBirth"].str(),
            profilePath = a["profilePath"].str(),
            knownForDepartment = a["knownForDepartment"].str() ?: a["subtitle"].str(),
            trendingRank = a["trendingRank"].intVal(),
            awardsWon = a["awardsWon"].intVal() ?: 0,
            awardsNominated = a["awardsNominated"].intVal() ?: 0,
            awards = awards,
            movieCount = a["movieCount"].intVal() ?: credits.count { it.mediaType == "movie" },
            seriesCount = a["seriesCount"].intVal() ?: credits.count { it.mediaType == "series" },
            firstRoleYear = a["firstRoleYear"].intVal(),
            popularitySeries = popSeries,
            credits = credits,
        )
    }

    suspend fun fetchActorWorkedWith(actorId: Int): List<WorkedWithCoStar> = runCatching {
        val obj = getJson("/api/actors/$actorId/worked-with")
        obj["coStars"].arrOrNull()?.mapNotNull { el ->
            val o = el.objOrNull() ?: return@mapNotNull null
            val id = o["id"].intVal() ?: return@mapNotNull null
            val name = o["name"].str() ?: return@mapNotNull null
            val shared = o["sharedTitles"].arrOrNull()?.mapNotNull { sEl ->
                val so = sEl.objOrNull() ?: return@mapNotNull null
                val rawId = so["id"].str() ?: return@mapNotNull null
                val normId = if (rawId.startsWith("tmdb:") || rawId.startsWith("tt")) rawId else "tmdb:$rawId"
                val rawType = so["mediaType"].str() ?: so["type"].str() ?: "movie"
                val normType = if (rawType.equals("tv", true) || rawType.equals("series", true)) "series" else "movie"
                SharedTitle(
                    id = normId,
                    mediaType = normType,
                    title = so["title"].str() ?: "",
                    year = so["year"].intVal(),
                    poster = so["poster"].str(),
                    coStarCharacter = so["coStarCharacter"].str(),
                )
            } ?: emptyList()
            WorkedWithCoStar(
                id = id,
                name = name,
                profilePath = o["profilePath"].str(),
                titlesTogether = o["titlesTogether"].intVal() ?: shared.size,
                firstYear = o["firstYear"].intVal(),
                latestYear = o["latestYear"].intVal(),
                firstTitle = o["firstTitle"].str(),
                latestTitle = o["latestTitle"].str(),
                sharedTitles = shared,
            )
        } ?: emptyList()
    }.getOrDefault(emptyList())

    suspend fun fetchStreamsForTitle(
        addons: List<InstalledAddon>,
        type: String,
        streamId: String,
        title: String? = null,
        releaseYear: String? = null,
    ): List<ResolvedStream> {
        val isSeries = type.equals("series", true) || type.equals("tv", true)
        val body = buildJsonObject {
            put("type", if (isSeries) "series" else "movie")
            put("id", streamId)
            title?.takeIf { it.isNotBlank() }?.let { put("title", it.trim()) }
            if (!isSeries) {
                releaseYear?.takeIf { it.isNotBlank() }?.let { put("releaseYear", it.trim()) }
            }
            putJsonArray("addons") {
                addons
                    .filter { it.enabled && it.manifestUrl.isNotBlank() && !it.kind.equals("sports", ignoreCase = true) }
                    .forEach { a ->
                        add(
                            buildJsonObject {
                                put("id", a.id)
                                put("name", a.name)
                                put("manifestUrl", a.manifestUrl)
                                put("enabled", true)
                                put("kind", a.kind)
                            },
                        )
                    }
            }
        }.toString()
        val obj = postJson("/api/addons/streams", body)
        return obj["streams"].arrOrNull()?.mapNotNull { parseResolvedStream(it) } ?: emptyList()
    }

    suspend fun resolveDebridUrl(stream: ResolvedStream): String? {
        val byok = byokProvider()
        val provider = when {
            byok.rdToken.isNotBlank() -> "realdebrid"
            byok.torboxToken.isNotBlank() -> "torbox"
            else -> return null
        }
        val body = buildJsonObject {
            put("provider", provider)
            stream.infoHash?.let { put("infoHash", it) }
            stream.fileIdx?.let { put("fileIdx", it) }
            stream.url?.let { put("link", it) }
        }.toString()
        val obj = postJson("/api/debrid/resolve", body)
        return obj["url"].str()
    }

    suspend fun fetchSubtitles(
        addons: List<InstalledAddon>,
        type: String,
        id: String,
        filename: String? = null,
        title: String? = null,
        releaseYear: String? = null,
        season: Int? = null,
        episode: Int? = null,
        preferredLanguages: List<String> = emptyList(),
    ): List<ExternalSubtitleTrack> {
        val body = buildJsonObject {
            put("type", if (type.equals("series", true) || type.equals("tv", true)) "series" else "movie")
            put("id", id)
            put("clientDirect", true)
            filename?.takeIf { it.isNotBlank() }?.let { put("filename", it) }
            title?.takeIf { it.isNotBlank() }?.let { put("title", it) }
            releaseYear?.takeIf { it.isNotBlank() }?.let { put("releaseYear", it) }
            season?.let { put("season", it) }
            episode?.let { put("episode", it) }
            if (preferredLanguages.isNotEmpty()) {
                putJsonArray("preferredLanguages") {
                    preferredLanguages.filter { it.isNotBlank() && it != "off" }.forEach { add(JsonPrimitive(it)) }
                }
            }
            putJsonArray("addons") {
                addons
                    .filter { it.enabled && it.manifestUrl.isNotBlank() && !it.kind.equals("sports", ignoreCase = true) }
                    .forEach { a ->
                        add(
                            buildJsonObject {
                                put("id", a.id)
                                put("name", a.name)
                                put("manifestUrl", a.manifestUrl)
                                put("enabled", true)
                                put("kind", a.kind)
                            },
                        )
                    }
            }
        }.toString()
        return runCatching {
            val obj = postJson("/api/addons/subtitles", body)
            obj["subtitles"].arrOrNull()?.mapNotNull { el ->
                val so = el.objOrNull() ?: return@mapNotNull null
                val url = so["url"].str() ?: return@mapNotNull null
                ExternalSubtitleTrack(
                    id = so["id"].str() ?: url,
                    url = url,
                    lang = so["lang"].str() ?: "en",
                    label = so["label"].str() ?: so["lang"].str() ?: "Subtitles",
                )
            } ?: emptyList()
        }.getOrDefault(emptyList())
    }

    suspend fun fetchSegments(id: String, type: String, season: Int?, episode: Int?): MediaSegments? {
        val normType = if (type.equals("series", true) || type.equals("tv", true)) "series" else "movie"
        val query = buildString {
            append("/api/segments?id=").append(enc(id)).append("&type=").append(enc(normType))
            if (normType == "series" && season != null && episode != null) {
                append("&season=").append(season).append("&episode=").append(episode)
            }
        }
        return runCatching {
            val obj = getJson(query)
            AppJson.decodeFromJsonElement<MediaSegments>(obj["segments"] ?: obj)
        }.getOrNull()
    }

    suspend fun fetchPublicIptvPresets(): List<PublicIptvPreset> = runCatching {
        val obj = getJson("/api/livetv/public/presets")
        obj["presets"].arrOrNull()?.mapNotNull { el ->
            val o = el.objOrNull() ?: return@mapNotNull null
            val id = o["id"].str() ?: return@mapNotNull null
            PublicIptvPreset(
                id = id,
                name = o["name"].str() ?: id,
                shortName = o["shortName"].str() ?: o["name"].str() ?: id,
                description = o["description"].str().orEmpty(),
            )
        } ?: emptyList()
    }.getOrDefault(emptyList())

    suspend fun fetchPublicChannels(
        presets: List<String>,
        validPresetIds: Set<String> = emptySet(),
    ): Pair<List<LiveChannel>, Map<String, LiveNowNext>> {
        val filtered = if (validPresetIds.isNotEmpty()) {
            presets.filter { it in validPresetIds }.take(4)
        } else {
            presets.take(4)
        }
        val presetParam = if (filtered.isEmpty()) "bundle" else filtered.joinToString(",")
        val obj = getJson("/api/livetv/public/channels?preset=${enc(presetParam)}")
        val channels = obj["channels"].arrOrNull()?.mapNotNull { parseLiveChannel(it) } ?: emptyList()
        val nowMap = mutableMapOf<String, LiveNowNext>()
        obj["nowPlayingByChannel"].objOrNull()?.forEach { (chId, el) ->
            val nn = el.objOrNull() ?: return@forEach
            val nowObj = nn["now"].objOrNull()
            val nextObj = nn["next"].objOrNull()
            nowMap[chId] = LiveNowNext(
                nowTitle = nowObj?.get("title").str(),
                nowStartMs = nowObj?.get("start").longVal() ?: nowObj?.get("startMs").longVal(),
                nowEndMs = nowObj?.get("end").longVal() ?: nowObj?.get("endMs").longVal(),
                nextTitle = nextObj?.get("title").str(),
            )
        }
        return channels to nowMap
    }

    suspend fun fetchM3uPlaylistChannels(playlist: M3UPlaylistConfig): List<LiveChannel> = runCatching {
        val body = buildJsonObject {
            put(
                "playlist",
                buildJsonObject {
                    put("id", playlist.id)
                    put("name", playlist.name)
                    put("url", playlist.url)
                    put("kind", playlist.kind.ifBlank { "m3u" })
                    put("enabled", true)
                    put("priority", "byo")
                },
            )
        }.toString()
        val obj = postJson("/api/sports/m3u/parse", body)
        obj["channels"].arrOrNull()?.mapNotNull { parseLiveChannel(it) } ?: emptyList()
    }.getOrDefault(emptyList())

    suspend fun fetchScoreboard(sport: String, league: String = "all"): Pair<List<SportLeagueSummary>, List<SportsEvent>> {
        val obj = getJson("/api/sports/scoreboard?sport=${enc(sport)}&league=${enc(league)}")
        val leagues = obj["leagues"].arrOrNull()?.mapNotNull { el ->
            val o = el.objOrNull() ?: return@mapNotNull null
            val slug = o["slug"].str() ?: o["id"].str() ?: return@mapNotNull null
            SportLeagueSummary(
                id = o["id"].str() ?: slug,
                sport = o["sport"].str() ?: sport,
                name = o["name"].str() ?: slug.uppercase(),
                slug = slug,
                liveCount = o["liveCount"].intVal() ?: 0,
                totalCount = o["totalCount"].intVal() ?: 0,
            )
        } ?: emptyList()
        val matches = obj["matches"].arrOrNull()?.mapNotNull { el ->
            val o = el.objOrNull() ?: return@mapNotNull null
            val id = o["id"].str() ?: return@mapNotNull null
            val parseTeam: (JsonObject?) -> SportsTeam = { t ->
                SportsTeam(
                    id = t?.get("id").str().orEmpty(),
                    name = t?.get("name").str().orEmpty(),
                    shortName = t?.get("shortName").str().orEmpty(),
                    abbreviation = t?.get("abbreviation").str().orEmpty(),
                    logo = t?.get("logo").str(),
                    score = t?.get("score").str(),
                )
            }
            SportsEvent(
                id = id,
                sport = o["sport"].str() ?: sport,
                leagueId = o["leagueId"].str() ?: league,
                leagueName = o["leagueName"].str().orEmpty(),
                status = o["status"].str() ?: "scheduled",
                statusText = o["statusText"].str().orEmpty(),
                startTime = o["startTime"].str().orEmpty(),
                minute = o["minute"].str(),
                venue = o["venue"].str(),
                broadcast = o["broadcast"].str(),
                home = parseTeam(o["home"].objOrNull()),
                away = parseTeam(o["away"].objOrNull()),
            )
        } ?: emptyList()
        return leagues to matches
    }

    suspend fun fetchSportsMatchSummary(sport: String, leagueId: String, eventId: String): SportsMatchSummary? = runCatching {
        val obj = getJson("/api/sports/match/${enc(sport)}/${enc(leagueId)}/${enc(eventId)}")
        val p = obj["parsed"].objOrNull() ?: return@runCatching null
        val periods = p["periodScores"].arrOrNull()?.mapNotNull { el ->
            val o = el.objOrNull() ?: return@mapNotNull null
            MatchPeriodScore(
                label = o["label"].str().orEmpty(),
                home = o["home"].str().orEmpty(),
                away = o["away"].str().orEmpty(),
            )
        } ?: emptyList()
        val stats = p["teamStats"].arrOrNull()?.mapNotNull { el ->
            val o = el.objOrNull() ?: return@mapNotNull null
            MatchTeamStat(
                label = o["label"].str() ?: return@mapNotNull null,
                homeValue = o["home"].str() ?: "-",
                awayValue = o["away"].str() ?: "-",
                homeNum = o["homeValue"].doubleVal(),
                awayNum = o["awayValue"].doubleVal(),
            )
        } ?: emptyList()
        val leaders = mutableListOf<MatchLeader>()
        p["leaders"].arrOrNull()?.forEach { el ->
            val o = el.objOrNull() ?: return@forEach
            val cat = o["category"].str().orEmpty()
            o["away"].objOrNull()?.let { a ->
                leaders.add(
                    MatchLeader(
                        category = cat,
                        teamSide = "away",
                        playerName = a["name"].str().orEmpty(),
                        displayValue = a["value"].str().orEmpty(),
                    ),
                )
            }
            o["home"].objOrNull()?.let { h ->
                leaders.add(
                    MatchLeader(
                        category = cat,
                        teamSide = "home",
                        playerName = h["name"].str().orEmpty(),
                        displayValue = h["value"].str().orEmpty(),
                    ),
                )
            }
        }
        val plays = mutableListOf<MatchPlay>()
        p["plays"].arrOrNull()?.forEach { el ->
            val o = el.objOrNull() ?: return@forEach
            val txt = o["text"].str() ?: return@forEach
            plays.add(
                MatchPlay(
                    id = o["id"].str() ?: "${plays.size}",
                    clock = o["clock"].str(),
                    period = o["period"].str(),
                    text = txt,
                    scoringPlay = o["isScoring"].boolVal() ?: false,
                    homeScore = o["homeScore"].str(),
                    awayScore = o["awayScore"].str(),
                ),
            )
        }
        if (plays.isEmpty()) {
            p["commentary"].arrOrNull()?.forEach { el ->
                val o = el.objOrNull() ?: return@forEach
                val txt = o["text"].str() ?: return@forEach
                plays.add(
                    MatchPlay(
                        id = o["id"].str() ?: "c-${plays.size}",
                        clock = o["minute"].str(),
                        text = txt,
                        scoringPlay = o["isHighlight"].boolVal() ?: false,
                    ),
                )
            }
        }
        val boxScore = p["boxScore"].arrOrNull()?.mapNotNull { tEl ->
            val to = tEl.objOrNull() ?: return@mapNotNull null
            val cats = to["categories"].arrOrNull()?.mapNotNull { cEl ->
                val co = cEl.objOrNull() ?: return@mapNotNull null
                val cols = co["columns"].arrOrNull()?.mapNotNull { it.str() } ?: emptyList()
                val rows = co["rows"].arrOrNull()?.mapNotNull { rEl ->
                    val ro = rEl.objOrNull() ?: return@mapNotNull null
                    BoxScorePlayerRow(
                        name = ro["name"].str() ?: return@mapNotNull null,
                        position = ro["position"].str(),
                        stats = ro["stats"].arrOrNull()?.map { it.str() ?: "-" } ?: emptyList(),
                    )
                } ?: emptyList()
                if (rows.isEmpty()) null else BoxScoreCategory(
                    label = co["label"].str() ?: co["name"].str() ?: "Stats",
                    columns = cols,
                    players = rows,
                )
            } ?: emptyList()
            if (cats.isEmpty()) null else TeamBoxScore(
                teamName = to["teamName"].str() ?: "Team",
                side = to["side"].str() ?: "home",
                categories = cats,
            )
        } ?: emptyList()

        SportsMatchSummary(
            periodScores = periods,
            teamStats = stats,
            leaders = leaders,
            plays = plays,
            boxScore = boxScore,
        )
    }.getOrNull()

    suspend fun fetchSportsAddonCatalogs(addons: List<InstalledAddon>): List<SportsAddonItem> = runCatching {
        val sportsAddons = addons.filter { it.enabled && it.kind == "sports" && it.manifestUrl.isNotBlank() }
        if (sportsAddons.isEmpty()) return@runCatching emptyList()
        val body = buildJsonObject {
            putJsonArray("addons") {
                sportsAddons.forEach { a ->
                    add(
                        buildJsonObject {
                            put("id", a.id)
                            put("name", a.name)
                            put("manifestUrl", a.manifestUrl)
                            put("enabled", true)
                            put("kind", a.kind)
                        },
                    )
                }
            }
        }.toString()
        val obj = postJson("/api/sports/addon-catalogs", body)
        val out = mutableListOf<SportsAddonItem>()
        obj["groups"].arrOrNull()?.forEach { g ->
            val gObj = g.objOrNull() ?: return@forEach
            val gAddonId = gObj["addonId"].str().orEmpty()
            val gAddonName = gObj["addonName"].str().orEmpty()
            val gManifest = gObj["manifestUrl"].str().orEmpty()
            val gCatalogId = gObj["catalogId"].str().orEmpty()
            val gTitle = gObj["catalogName"].str() ?: gObj["title"].str() ?: gAddonName
            val gType = gObj["type"].str() ?: "tv"
            val gReplay = gObj["isReplay"].boolVal() == true || (gTitle.contains("replay", true))
            gObj["items"].arrOrNull()?.forEach { itemEl ->
                val iObj = itemEl.objOrNull() ?: return@forEach
                val itemReplay = iObj["isReplay"].boolVal() == true || gReplay
                out.add(
                    SportsAddonItem(
                        id = iObj["id"].str().orEmpty(),
                        title = iObj["name"].str() ?: iObj["title"].str() ?: "Sports Feed",
                        groupTitle = gTitle,
                        logo = iObj["logo"].str() ?: iObj["poster"].str(),
                        poster = iObj["poster"].str(),
                        addonId = iObj["addonId"].str() ?: gAddonId,
                        addonName = iObj["addonName"].str() ?: gAddonName,
                        manifestUrl = iObj["manifestUrl"].str() ?: gManifest,
                        mediaType = iObj["type"].str() ?: gType,
                        catalogId = gCatalogId,
                        isReplay = itemReplay,
                        isCollection = iObj["isCollection"].boolVal() == true,
                        directUrl = iObj["url"].str(),
                    ),
                )
            }
        }
        out
    }.getOrDefault(emptyList())

    suspend fun resolveSportsAddonStream(item: SportsAddonItem): List<ResolvedStream> {
        val body = buildJsonObject {
            put("manifestUrl", item.manifestUrl)
            put("type", item.mediaType.ifBlank { "tv" })
            put("id", item.id)
            if (item.addonId.isNotBlank()) put("addonId", item.addonId)
            if (item.addonName.isNotBlank()) put("addonName", item.addonName)
            put("itemName", item.title)
            item.poster?.let { put("poster", it) }
            put("isReplay", item.isReplay)
        }.toString()
        val obj = postJson("/api/sports/addon-stream", body)
        return obj["streams"].arrOrNull()?.mapNotNull { parseResolvedStream(it, item.addonName) } ?: emptyList()
    }

    private suspend fun getExternalJson(url: String): JsonObject? = withContext(Dispatchers.IO) {
        runCatching {
            val req = Request.Builder()
                .url(url)
                .header("Accept", "application/json")
                .get()
                .build()
            client.newCall(req).execute().use { res ->
                if (!res.isSuccessful) return@runCatching null
                val body = res.body?.string().orEmpty()
                if (body.isBlank()) return@runCatching null
                AppJson.decodeFromString<JsonObject>(body)
            }
        }.getOrNull()
    }

    private fun addonBaseUrl(manifestUrl: String): String =
        manifestUrl.trim().substringBefore("?").removeSuffix("/manifest.json").trimEnd('/')

    private fun hasWholeSportsToken(haystack: String, rawTerm: String): Boolean {
        val clean = rawTerm.lowercase().replace(Regex("[^a-z0-9\\s]"), " ").replace(Regex("\\s+"), " ").trim()
        if (clean.isEmpty() || haystack.isEmpty()) return false
        return Regex("(?:^|\\s)${Regex.escape(clean)}(?:\\s|$)").containsMatchIn(haystack)
    }

    private suspend fun fetchSportsStreamsDirectForAddon(
        event: SportsEvent,
        addon: InstalledAddon,
    ): List<ResolvedStream> {
        val manifestObj = getExternalJson(addon.manifestUrl) ?: return emptyList()
        val addonDisplayName = manifestObj["name"].str() ?: addon.name
        val catalogArr = manifestObj["catalogs"].arrOrNull() ?: return emptyList()
        val replayRe = Regex("replay|re-?watch|watch[\\s._-]?again|highlight|full[\\s._-]?(?:match|game|race)|classic[\\s._-]?(?:match|game)|recap|catch[\\s._-]?up|nflvideo|condensed\\s+game", RegexOption.IGNORE_CASE)
        val sportsTypes = setOf("tv", "channel", "channels", "sports", "sport", "live", "events", "other")
        val sportsCatRe = Regex("sport|live|tv|ppv|nfl|nba|mlb|nhl|ufc|mma|soccer|football|f1|racing|espn|dazn|sky|fox|bein|daddy|usa|stream|channel|event|box|golf|tennis|cricket", RegexOption.IGNORE_CASE)
        val leagueLower = event.leagueLabel.lowercase()
        val sportLower = event.sport.lowercase()
        val isRedZone = event.leagueId == "nfl-redzone" || event.id == "nfl-redzone" || event.id == "nfl-network"
        val wantsNetworkPrimary = event.id == "nfl-network"
        val redZoneRe = Regex("\\bred\\s*zone\\b|\\bredzone\\b|\\bnfl\\s*konferenz\\b|\\bscott\\s*hanson\\b", RegexOption.IGNORE_CASE)
        val nflNetRe = Regex("\\bnfl\\s*network\\b|\\bsky\\s*sports\\s*nfl\\b|\\bnfl\\s*tv\\b", RegexOption.IGNORE_CASE)

        data class CatRef(val type: String, val id: String, val score: Int)
        val cats = catalogArr.mapNotNull { el ->
            val o = el.objOrNull() ?: return@mapNotNull null
            val type = o["type"].str() ?: return@mapNotNull null
            val id = o["id"].str() ?: return@mapNotNull null
            val name = o["name"].str().orEmpty()
            val label = "$id $name".lowercase()
            if (replayRe.containsMatchIn(label)) return@mapNotNull null
            val isSports = type.lowercase() in sportsTypes || addon.kind == "sports" || sportsCatRe.containsMatchIn("$label $addonDisplayName")
            if (!isSports) return@mapNotNull null
            val extras = o["extra"].arrOrNull().orEmpty()
            val requiresSearch = extras.any { e ->
                val eo = e.objOrNull() ?: return@any false
                eo["name"].str().equals("search", true) && eo["isRequired"].boolVal() == true
            }
            if (requiresSearch) return@mapNotNull null
            var sc = 0
            if (isRedZone) {
                if (Regex("red\\s*zone|redzone|\\bnfl\\b|american[\\s._-]*football").containsMatchIn(label)) sc += 14
                if (Regex("networks?|channels?|dlhd|clown|\\btv\\b").containsMatchIn(label)) sc += 10
                if (Regex("\\blive\\b|\\btoday\\b|\\ball\\b|schedule").containsMatchIn(label)) sc += 6
                if ((Regex("soccer|cricket|tennis|golf|rugby|baseball|hockey|basketball|f1|motor").containsMatchIn(label) ||
                        (Regex("\\bfootball\\b").containsMatchIn(label) && !label.contains("american"))) &&
                    !Regex("\\ball\\b|live|networks?|channels?").containsMatchIn(label)
                ) {
                    sc -= 6
                }
            } else {
                if (Regex("\\blive\\b|\\btoday\\b").containsMatchIn(label)) sc += 3
                when (sportLower) {
                    "football" -> {
                        if (Regex("american[\\s._-]*football|\\bnfl\\b|\\bcfl\\b|\\bncaa\\b").containsMatchIn(label)) sc += 10
                        else if (Regex("\\bfootball\\b").containsMatchIn(label) && !label.contains("american")) sc -= 5
                    }
                    "soccer" -> {
                        if (Regex("\\bsoccer\\b|\\bfootball\\b").containsMatchIn(label) && !label.contains("american")) sc += 10
                    }
                    else -> if (label.contains(sportLower)) sc += 10
                }
                if (leagueLower.isNotBlank() && label.contains(leagueLower)) sc += 8
            }
            CatRef(type, id, sc)
        }.sortedByDescending { it.score }.take(if (isRedZone) 7 else 5)
        if (cats.isEmpty()) return emptyList()

        val base = addonBaseUrl(addon.manifestUrl)
        val homeTokens = listOf(event.home.shortName, event.home.name, event.home.abbreviation)
            .map { it.lowercase() }.filter { it.length >= 3 }
        val awayTokens = listOf(event.away.shortName, event.away.name, event.away.abbreviation)
            .map { it.lowercase() }.filter { it.length >= 3 }
        val matchupRe = Regex("\\b(?:vs\\.?|versus|at|v\\.?)\\b|@", RegexOption.IGNORE_CASE)

        data class MatchedMeta(val id: String, val type: String, val name: String, val score: Int, val hitBoth: Boolean)
        val discovered = coroutineScope {
            cats.map { cat ->
                async {
                    val catUrl = "$base/catalog/${enc(cat.type)}/${enc(cat.id)}.json"
                    val data = getExternalJson(catUrl) ?: return@async emptyList<MatchedMeta>()
                    data["metas"].arrOrNull()?.mapNotNull { mEl ->
                        val m = mEl.objOrNull() ?: return@mapNotNull null
                        val mId = m["id"].str() ?: return@mapNotNull null
                        val mName = m["name"].str().orEmpty()
                        val mType = m["type"].str() ?: cat.type
                        val desc = m["description"].str().orEmpty()
                        val genres = m["genres"].arrOrNull()?.mapNotNull { it.str() }?.joinToString(" ").orEmpty()
                        val rawText = "$mName $desc $genres"
                        if (replayRe.containsMatchIn(rawText)) return@mapNotNull null
                        if (isRedZone) {
                            val hitRz = redZoneRe.containsMatchIn(rawText)
                            val hitNfl = nflNetRe.containsMatchIn(rawText)
                            if (!hitRz && !hitNfl) return@mapNotNull null
                            if (matchupRe.containsMatchIn(mName) && !hitRz) return@mapNotNull null
                            val sc = if (hitRz) {
                                if (wantsNetworkPrimary) 130 else 220
                            } else {
                                if (wantsNetworkPrimary) 220 else 135
                            }
                            return@mapNotNull MatchedMeta(mId, mType, mName, sc, hitRz)
                        }
                        val norm = rawText.lowercase().replace(Regex("[^a-z0-9\\s]"), " ").replace(Regex("\\s+"), " ").trim()
                        val hitHome = homeTokens.any { hasWholeSportsToken(norm, it) }
                        val hitAway = awayTokens.any { hasWholeSportsToken(norm, it) }
                        if (matchupRe.containsMatchIn(mName) && !(hitHome && hitAway)) return@mapNotNull null
                        if (!hitHome && !hitAway) return@mapNotNull null
                        MatchedMeta(mId, mType, mName, if (hitHome && hitAway) 160 else 110, hitHome && hitAway)
                    } ?: emptyList()
                }
            }.awaitAll().flatten()
        }.distinctBy { it.id }.sortedByDescending { it.score }.take(if (isRedZone) 8 else 5)
        if (discovered.isEmpty()) return emptyList()

        val drmRe = Regex("(clear\\s*key|clearkey|widevine|playready|fairplay|nebula\\s*player|plays?\\s+only\\s+in\\s+(?:the\\s+)?nebula|(?:^|[\\s(\\[·|])dash(?:$|[\\s)\\]·|])|\\.mpd(?:[?#]|$))", RegexOption.IGNORE_CASE)
        val nonStreamUrlRe = Regex("/(?:configure|health)(?:[/?#]|$)|^https?://(?:www\\.)?google\\.com(?:/|$)|premium\\.highfly\\.to|(?:^|[/_.-])(?:_?slate|starting[_-]?soon|offline|placeholder|standby|no[_-]?signal|not[_-]?started|coming[_-]?soon|off[_-]?air|intermission|promo[_-]?loop)(?:[/_.-]|$)", RegexOption.IGNORE_CASE)
        val promoRe = Regex("support us|donat|ko-fi|patreon|please reinstall|token required|upgrade to (?:premium|watch)|christmas sale|tip:\\s*use an external player|channels\\s+may\\s+be\\s+down\\s+before\\s+the\\s+event|if\\s+streams\\s+are\\s+not\\s+working.*external\\s+player|not scheduled|no sources have been scheduled|visit\\s+[\\w.-]+/configure", RegexOption.IGNORE_CASE)
        val futureSlotRe = Regex("(?:[·|•]\\s*next\\s*(?:[·|•]|$)|(?:^|[·|•]\\s*)next\\s*[|·])|\\b(?:starting\\s+soon|will\\s+be\\s+starting\\s+soon|not\\s+started|coming\\s+soon|standby|off[\\s._-]?air)\\b", RegexOption.IGNORE_CASE)
        val lowResRe = Regex("(?:\\b(?:576|540|480|360|240|[1-6]\\d{2})[pi]\\b|\\b(?:sd|lq|cam|hdcam|hdts|low[\\s._-]?quality|low[\\s._-]?res)\\b|~?\\s*0\\.[0-6]\\d*\\s*mbps|\\b[1-6]\\d{2}\\s*kbps\\b)", RegexOption.IGNORE_CASE)
        val dimRe = Regex("\\b(\\d{3,4})\\s*[x\u00d7]\\s*(\\d{3,4})\\b", RegexOption.IGNORE_CASE)
        val isLive = event.status.equals("live", true)

        return coroutineScope {
            discovered.map { meta ->
                async {
                    val encodedId = enc(meta.id).replace("+", "%20")
                    val stUrl = "$base/stream/${enc(meta.type)}/$encodedId.json"
                    val data = getExternalJson(stUrl) ?: return@async emptyList<ResolvedStream>()
                    val out = mutableListOf<ResolvedStream>()
                    data["streams"].arrOrNull()?.forEachIndexed { idx, sEl ->
                        val s = sEl.objOrNull() ?: return@forEachIndexed
                        val url = s["url"].str() ?: return@forEachIndexed
                        if (!url.startsWith("http", true)) return@forEachIndexed
                        if (nonStreamUrlRe.containsMatchIn(url) || drmRe.containsMatchIn(url)) return@forEachIndexed
                        val sName = s["name"].str().orEmpty()
                        val sTitle = s["title"].str().orEmpty()
                        val sDesc = s["description"].str().orEmpty()
                        val rawInfo = listOf(sName, sTitle, sDesc).filter { it.isNotBlank() }.joinToString(" · ")
                        if (drmRe.containsMatchIn(rawInfo) || promoRe.containsMatchIn(rawInfo) || replayRe.containsMatchIn(rawInfo)) {
                            return@forEachIndexed
                        }
                        if (sportLower != "soccer" && Regex("\\bsoccer\\s+ppv\\b", RegexOption.IGNORE_CASE).containsMatchIn(rawInfo)) {
                            return@forEachIndexed
                        }
                        if (isLive && futureSlotRe.containsMatchIn(rawInfo)) return@forEachIndexed
                        val dimMatch = dimRe.find(rawInfo)
                        val dimHeight = dimMatch?.groupValues?.get(2)?.toIntOrNull()
                        if (dimHeight != null && dimHeight in 180..719) return@forEachIndexed
                        if (lowResRe.containsMatchIn(rawInfo)) return@forEachIndexed

                        val combinedLabel = when {
                            sName.isNotBlank() && sTitle.isNotBlank() && !sTitle.contains(sName, true) -> "$sName · $sTitle"
                            sTitle.isNotBlank() -> sTitle
                            sName.isNotBlank() -> sName
                            else -> meta.name
                        }
                        val resBadge = when {
                            Regex("\\b(?:4k|2160p|uhd|3840\\s*[x\u00d7]\\s*2160)\\b", RegexOption.IGNORE_CASE).containsMatchIn(combinedLabel) -> "4K"
                            Regex("\\b(?:1080[pi]?|fhd|1920\\s*[x\u00d7]\\s*1080)\\b", RegexOption.IGNORE_CASE).containsMatchIn(combinedLabel) -> "1080p"
                            Regex("\\b(?:720[pi]?|hd|1280\\s*[x\u00d7]\\s*720)\\b", RegexOption.IGNORE_CASE).containsMatchIn(combinedLabel) -> "720p"
                            else -> null
                        }
                        if (isRedZone) {
                            val streamCheck = "$sName $sTitle $sDesc ${meta.name}"
                            if (!redZoneRe.containsMatchIn(streamCheck) && !nflNetRe.containsMatchIn(streamCheck)) {
                                return@forEachIndexed
                            }
                        }
                        out.add(
                            ResolvedStream(
                                id = "direct-${addon.id}-${meta.id}-$idx",
                                addonId = addon.id,
                                addonName = addonDisplayName,
                                rawTitle = combinedLabel,
                                cleanTitle = combinedLabel,
                                subtitle = if (isRedZone) {
                                    if (redZoneRe.containsMatchIn("$combinedLabel ${meta.name}")) "NFL RedZone" else "NFL Network"
                                } else if (meta.hitBoth) {
                                    "${event.home.shortName.ifBlank { event.home.name }} vs ${event.away.shortName.ifBlank { event.away.name }}"
                                } else meta.name,
                                url = url,
                                badges = StreamBadges(resolution = resBadge),
                                webCompatible = url.contains(".m3u8", true) || url.contains(".mp4", true) || url.contains("hls", true),
                            ),
                        )
                    }
                    out
                }
            }.awaitAll().flatten()
        }
    }

    suspend fun fetchSportsStreams(event: SportsEvent, addons: List<InstalledAddon>): List<ResolvedStream> {
        val sportsAddons = addons.filter { it.enabled && it.manifestUrl.isNotBlank() }
        val body = buildJsonObject {
            put(
                "match",
                buildJsonObject {
                    put("id", event.id)
                    put("sport", event.sport)
                    put("leagueId", event.leagueId)
                    put("leagueName", event.leagueLabel)
                    put("status", event.status)
                    put("statusText", event.statusText)
                    put("startTime", event.startTime)
                    put(
                        "home",
                        buildJsonObject {
                            put("id", event.home.id)
                            put("name", event.home.name)
                            put("shortName", event.home.shortName.ifBlank { event.home.name })
                            put("abbreviation", event.home.abbreviation)
                            event.home.logo?.let { put("logo", it) }
                        },
                    )
                    put(
                        "away",
                        buildJsonObject {
                            put("id", event.away.id)
                            put("name", event.away.name)
                            put("shortName", event.away.shortName.ifBlank { event.away.name })
                            put("abbreviation", event.away.abbreviation)
                            event.away.logo?.let { put("logo", it) }
                        },
                    )
                },
            )
            putJsonArray("addons") {
                sportsAddons.forEach { a ->
                    add(
                        buildJsonObject {
                            put("id", a.id)
                            put("name", a.name)
                            put("manifestUrl", a.manifestUrl)
                            put("enabled", true)
                            put("kind", a.kind)
                        },
                    )
                }
            }
            put("includeFallback", true)
        }.toString()

        var workerFailed = false
        val obj = runCatching { postJson("/api/sports/streams", body) }.getOrElse {
            workerFailed = true
            null
        }
        val streams = obj?.get("streams")?.arrOrNull()?.mapNotNull { parseResolvedStream(it) }?.toMutableList() ?: mutableListOf()
        val failedIds = obj?.get("failedAddonIds")?.arrOrNull()?.mapNotNull { it.str() }.orEmpty().toSet()

        val directCandidates = sportsAddons.filter { a ->
            a.id in failedIds || (workerFailed && (a.kind == "sports" || a.kind == "nuvio" || a.kind == "stremio"))
        }
        if (directCandidates.isNotEmpty()) {
            val directStreams = coroutineScope {
                directCandidates.map { addon ->
                    async { runCatching { fetchSportsStreamsDirectForAddon(event, addon) }.getOrDefault(emptyList()) }
                }.awaitAll().flatten()
            }
            val seenUrls = streams.mapNotNull { it.url?.lowercase() }.toMutableSet()
            for (ds in directStreams) {
                val u = ds.url?.lowercase() ?: continue
                if (seenUrls.add(u)) streams.add(ds)
            }
        }
        return streams
    }

    /**
     * Probes HLS/video stream URLs directly from the TV's residential connection (matching ExoPlayer's
     * User-Agent & ResilientDns) so Cloudflare datacenter IP blocks/timeouts never falsely hide working streams.
     */
    suspend fun probeSportsStreamsDirect(urls: List<String>): Map<String, StreamHealthInfo> = withContext(Dispatchers.IO) {
        val clean = urls.map { it.trim() }.filter { it.startsWith("http", true) }.distinct().take(64)
        if (clean.isEmpty()) return@withContext emptyMap()

        val ua = "Mozilla/5.0 (Linux; Android 13; TV) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
        val slateUrlRe = Regex("(?:^|[/_.-])(?:_?slate|starting[_-]?soon|offline|placeholder|standby|no[_-]?signal|not[_-]?started|coming[_-]?soon|off[_-]?air|intermission|promo[_-]?loop)(?:[/_.-]|$)", RegexOption.IGNORE_CASE)
        val vodEndRe = Regex("#EXT-X-ENDLIST\\b|#EXT-X-PLAYLIST-TYPE\\s*:\\s*VOD\\b", RegexOption.IGNORE_CASE)
        val resRe = Regex("RESOLUTION\\s*=\\s*\\d+\\s*x\\s*(\\d+)", RegexOption.IGNORE_CASE)
        val bwRe = Regex("BANDWIDTH\\s*=\\s*(\\d+)", RegexOption.IGNORE_CASE)
        val extinfRe = Regex("#EXTINF\\s*:\\s*(\\d+(?:\\.\\d+)?)", RegexOption.IGNORE_CASE)

        fun resolveUri(base: String, rel: String): String? = runCatching {
            java.net.URI(base).resolve(rel).toString()
        }.getOrNull()

        fun firstPlaylistUri(text: String, baseUrl: String): String? {
            for (rawLine in text.lineSequence()) {
                val line = rawLine.trim()
                if (line.isBlank() || line.startsWith("#")) continue
                return resolveUri(baseUrl, line)
            }
            return null
        }

        fun pickHighestVariant(masterText: String, baseUrl: String): String? {
            val lines = masterText.lines()
            var bestUri: String? = null
            var bestH = -1
            var bestBw = -1L
            for (i in lines.indices) {
                val line = lines[i].trim()
                if (!line.startsWith("#EXT-X-STREAM-INF:", ignoreCase = true)) continue
                val h = resRe.find(line)?.groupValues?.get(1)?.toIntOrNull() ?: 0
                val bw = bwRe.find(line)?.groupValues?.get(1)?.toLongOrNull() ?: 0L
                var nextUri: String? = null
                for (j in i + 1 until lines.size) {
                    val cand = lines[j].trim()
                    if (cand.isBlank() || cand.startsWith("#")) continue
                    nextUri = cand
                    break
                }
                if (nextUri == null) continue
                if (h > bestH || (h == bestH && bw > bestBw)) {
                    val abs = resolveUri(baseUrl, nextUri) ?: continue
                    bestUri = abs
                    bestH = h
                    bestBw = bw
                }
            }
            return bestUri ?: firstPlaylistUri(masterText, baseUrl)
        }

        fun hasSlateSegment(mediaText: String, baseUrl: String): Boolean {
            var checked = 0
            for (rawLine in mediaText.lineSequence()) {
                val line = rawLine.trim()
                if (line.isBlank() || line.startsWith("#")) continue
                checked++
                val abs = resolveUri(baseUrl, line) ?: line
                if (slateUrlRe.containsMatchIn(abs)) return true
                if (checked >= 3) break
            }
            return false
        }

        fun readBoundedUtf8(res: okhttp3.Response, maxBytes: Int = 32768): String {
            val source = res.body?.source() ?: return ""
            return runCatching {
                source.request(maxBytes.toLong())
                val snap = source.buffer.snapshot()
                val take = snap.size.coerceAtMost(maxBytes)
                String(snap.toByteArray(), 0, take, Charsets.UTF_8)
            }.getOrDefault("")
        }

        fun formatHeight(h: Int): String = when {
            h >= 2160 -> "4K"
            h >= 1440 -> "1440p"
            h >= 1080 -> "1080p"
            h >= 720 -> "720p"
            else -> "${h}p"
        }

        fun probeOne(url: String): StreamHealthInfo {
            if (slateUrlRe.containsMatchIn(url)) {
                return StreamHealthInfo(url = url, status = "dead", reason = "Stream starting soon (slate)")
            }
            val startMs = System.currentTimeMillis()
            var detectedHeight: Int? = null
            var detectedRes: String? = null
            fun elapsed() = (System.currentTimeMillis() - startMs).toInt().coerceAtLeast(1)

            return try {
                val req = Request.Builder()
                    .url(url)
                    .header("User-Agent", ua)
                    .header("Accept", "application/vnd.apple.mpegurl, application/x-mpegURL, video/*, */*")
                    .get()
                    .build()
                probeClient.newCall(req).execute().use { res ->
                    val ct = res.header("Content-Type").orEmpty().lowercase()
                    val finalUrl = res.request.url.toString()
                    if (res.code == 403) {
                        return StreamHealthInfo(url, "blocked", elapsed(), "HTTP 403")
                    }
                    if (!res.isSuccessful && res.code != 206) {
                        return StreamHealthInfo(url, "dead", elapsed(), "HTTP ${res.code}")
                    }
                    if (ct.contains("application/json")) {
                        return StreamHealthInfo(url, "dead", elapsed(), "Notice / non-stream")
                    }
                    if (ct.contains("text/html")) {
                        return StreamHealthInfo(url, "dead", elapsed(), "HTML page")
                    }
                    val looksHls = finalUrl.contains(".m3u8", true) || ct.contains("mpegurl") || ct.contains("text/")
                    if (!looksHls) {
                        return StreamHealthInfo(url, "ok", elapsed())
                    }
                    val bodyText = readBoundedUtf8(res, 32768)
                    val trimmed = bodyText.trimStart()
                    if (trimmed.isBlank()) {
                        return StreamHealthInfo(url, "dead", elapsed(), "Empty playlist")
                    }
                    val leadLower = trimmed.take(120).lowercase()
                    if (leadLower.startsWith("<!doctype") || leadLower.startsWith("<html") || leadLower.startsWith("<script")) {
                        return StreamHealthInfo(url, "dead", elapsed(), "HTML page")
                    }
                    if (leadLower.startsWith("{") || leadLower.startsWith("[")) {
                        return StreamHealthInfo(url, "dead", elapsed(), "Notice / non-stream")
                    }
                    if (!trimmed.startsWith("#EXTM3U")) {
                        return StreamHealthInfo(url, "ok", elapsed())
                    }
                    if (slateUrlRe.containsMatchIn(finalUrl)) {
                        return StreamHealthInfo(url, "dead", elapsed(), "Stream starting soon (slate)")
                    }
                    val isMaster = bodyText.contains("#EXT-X-STREAM-INF", ignoreCase = true)
                    val nextUri = if (isMaster) pickHighestVariant(bodyText, finalUrl) else firstPlaylistUri(bodyText, finalUrl)
                    if (nextUri == null) {
                        return StreamHealthInfo(url, "dead", elapsed(), "Empty HLS")
                    }

                    val mediaText: String
                    val mediaBaseUrl: String
                    if (isMaster) {
                        val maxH = resRe.findAll(bodyText).mapNotNull { it.groupValues[1].toIntOrNull() }.filter { it in 180..4320 }.maxOrNull()
                        if (maxH != null) {
                            detectedHeight = maxH
                            detectedRes = formatHeight(maxH)
                            if (maxH < 720) {
                                return StreamHealthInfo(url, "dead", elapsed(), "Below 720p ($detectedRes)", maxH, detectedRes)
                            }
                        }
                        val maxBw = bwRe.findAll(bodyText).mapNotNull { it.groupValues[1].toLongOrNull() }.maxOrNull()
                        if (maxBw != null && maxBw < 650_000L) {
                            return StreamHealthInfo(url, "dead", elapsed(), "Low-bitrate slate", detectedHeight, detectedRes)
                        }
                        if (slateUrlRe.containsMatchIn(nextUri)) {
                            return StreamHealthInfo(url, "dead", elapsed(), "Stream starting soon (slate)", detectedHeight, detectedRes)
                        }
                        val childReq = Request.Builder()
                            .url(nextUri)
                            .header("User-Agent", ua)
                            .header("Accept", "application/vnd.apple.mpegurl, */*")
                            .get()
                            .build()
                        val childPair = probeClient.newCall(childReq).execute().use { cres ->
                            val cct = cres.header("Content-Type").orEmpty().lowercase()
                            if (cres.code == 403) return StreamHealthInfo(url, "blocked", elapsed(), "Child HTTP 403", detectedHeight, detectedRes)
                            if (!cres.isSuccessful && cres.code != 206) {
                                return StreamHealthInfo(url, "dead", elapsed(), "Child HTTP ${cres.code}", detectedHeight, detectedRes)
                            }
                            if (cct.contains("text/html")) {
                                return StreamHealthInfo(url, "dead", elapsed(), "Invalid child playlist", detectedHeight, detectedRes)
                            }
                            cres.request.url.toString() to readBoundedUtf8(cres, 16384)
                        }
                        mediaBaseUrl = childPair.first
                        mediaText = childPair.second
                        if (mediaText.isBlank()) {
                            return StreamHealthInfo(url, "dead", elapsed(), "Empty child playlist", detectedHeight, detectedRes)
                        }
                        if (slateUrlRe.containsMatchIn(mediaBaseUrl) || hasSlateSegment(mediaText, mediaBaseUrl)) {
                            return StreamHealthInfo(url, "dead", elapsed(), "Stream starting soon (slate)", detectedHeight, detectedRes)
                        }
                        if (vodEndRe.containsMatchIn(mediaText)) {
                            return StreamHealthInfo(url, "dead", elapsed(), "Placeholder slate (VOD)", detectedHeight, detectedRes)
                        }
                    } else {
                        if (!bodyText.contains("#EXTINF", ignoreCase = true)) {
                            return StreamHealthInfo(url, "ok", elapsed())
                        }
                        if (hasSlateSegment(bodyText, finalUrl)) {
                            return StreamHealthInfo(url, "dead", elapsed(), "Stream starting soon (slate)")
                        }
                        if (vodEndRe.containsMatchIn(bodyText)) {
                            return StreamHealthInfo(url, "dead", elapsed(), "Placeholder slate (VOD)")
                        }
                        mediaBaseUrl = finalUrl
                        mediaText = bodyText
                    }

                    val segUri = firstPlaylistUri(mediaText, mediaBaseUrl)
                    if (segUri != null) {
                        if (slateUrlRe.containsMatchIn(segUri)) {
                            return StreamHealthInfo(url, "dead", elapsed(), "Stream starting soon (slate)", detectedHeight, detectedRes)
                        }
                        val segReq = Request.Builder()
                            .url(segUri)
                            .header("User-Agent", ua)
                            .get()
                            .build()
                        probeClient.newCall(segReq).execute().use { sres ->
                            if (sres.code == 403) {
                                return StreamHealthInfo(url, "blocked", elapsed(), "Segment HTTP 403", detectedHeight, detectedRes)
                            }
                            if (!sres.isSuccessful && sres.code != 206) {
                                return StreamHealthInfo(url, "dead", elapsed(), "Segment HTTP ${sres.code}", detectedHeight, detectedRes)
                            }
                            val contentLen = sres.header("Content-Length")?.toLongOrNull()
                            val extinf = extinfRe.find(mediaText)?.groupValues?.get(1)?.toDoubleOrNull()
                            if (contentLen != null && contentLen > 0L && extinf != null && extinf >= 2.0) {
                                val kbps = ((contentLen * 8.0) / (extinf * 1000.0)).toInt()
                                if (kbps < 350) {
                                    return StreamHealthInfo(url, "dead", elapsed(), "Static slate (~$kbps kbps)", detectedHeight, detectedRes)
                                }
                            }
                        }
                    }

                    StreamHealthInfo(url, "ok", elapsed(), height = detectedHeight, detectedResolution = detectedRes)
                }
            } catch (_: java.net.SocketTimeoutException) {
                StreamHealthInfo(url, "timeout", elapsed(), "Timeout", detectedHeight, detectedRes)
            } catch (_: Throwable) {
                StreamHealthInfo(url, "dead", elapsed(), "Unreachable", detectedHeight, detectedRes)
            }
        }

        val sem = Semaphore(14)
        val out = coroutineScope {
            clean.map { u ->
                async {
                    sem.withPermit { u to probeOne(u) }
                }
            }.awaitAll()
        }
        out.toMap()
    }

    suspend fun probeSportsStreams(urls: List<String>, force: Boolean = false): Map<String, StreamHealthInfo> = runCatching {
        val clean = urls.filter { it.startsWith("http") }.distinct().take(24)
        if (clean.isEmpty()) return@runCatching emptyMap()
        val body = buildJsonObject {
            putJsonArray("urls") { clean.forEach { add(JsonPrimitive(it)) } }
            put("force", force)
        }.toString()
        val obj = postJson("/api/sports/probe-streams", body)
        val map = mutableMapOf<String, StreamHealthInfo>()
        obj["results"].arrOrNull()?.forEach { el ->
            val o = el.objOrNull() ?: return@forEach
            val u = o["url"].str() ?: return@forEach
            map[u] = StreamHealthInfo(
                url = u,
                status = o["status"].str() ?: "unknown",
                latencyMs = o["latencyMs"].intVal(),
                reason = o["reason"].str(),
                height = o["height"].intVal(),
                detectedResolution = o["detectedResolution"].str(),
            )
        }
        map
    }.getOrDefault(emptyMap())

    suspend fun fetchWeTubeTrending(category: String = "all", kids: Boolean = false): List<WeTubeVideo> = runCatching {
        val obj = getJson("/api/wetube/trending?category=${enc(category)}&kids=${if (kids) "1" else "0"}")
        obj["videos"].arrOrNull()?.mapNotNull {
            runCatching { AppJson.decodeFromJsonElement<WeTubeVideo>(it) }.getOrNull()
        } ?: emptyList()
    }.getOrDefault(emptyList())

    suspend fun searchWeTube(query: String, kids: Boolean = false): List<WeTubeVideo> = runCatching {
        val obj = getJson("/api/wetube/search?q=${enc(query)}&kids=${if (kids) "1" else "0"}")
        obj["videos"].arrOrNull()?.mapNotNull {
            runCatching { AppJson.decodeFromJsonElement<WeTubeVideo>(it) }.getOrNull()
        } ?: emptyList()
    }.getOrDefault(emptyList())

    suspend fun fetchWeTubeStream(videoId: String): WeTubeStreamResponse? = runCatching {
        val obj = getJson("/api/wetube/stream/${enc(videoId)}")
        AppJson.decodeFromJsonElement<WeTubeStreamResponse>(obj)
    }.getOrNull()

    suspend fun startTvQrLogin(
        deviceName: String = "Android TV",
        keyHash: String? = null,
    ): TvLoginStartResponse {
        val body = buildJsonObject {
            put("deviceName", deviceName)
            if (!keyHash.isNullOrBlank()) put("keyHash", keyHash)
        }.toString()
        val obj = postJson("/api/config/tv-login/start", body)
        return AppJson.decodeFromJsonElement<TvLoginStartResponse>(obj)
    }

    suspend fun pollTvQrLogin(code: String, pollSecret: String): TvLoginPollResponse {
        val body = buildJsonObject {
            put("code", code)
            put("pollSecret", pollSecret)
        }.toString()
        val obj = postJson("/api/config/tv-login/poll", body)
        return AppJson.decodeFromJsonElement<TvLoginPollResponse>(obj)
    }

    suspend fun fetchAppUpdateManifest(fresh: Boolean = true): AppUpdateManifest {
        val obj = getJson("/api/config/app-update${if (fresh) "?fresh=1" else ""}")
        return AppJson.decodeFromJsonElement<AppUpdateManifest>(obj)
    }

    suspend fun fetchForYouRecommendations(
        profileId: String,
        profileName: String,
        kids: Boolean,
        seeds: List<RecommendationSeedInput>,
        excludeIds: List<String>,
        dislikedTitles: List<String>,
        forceRefresh: Boolean = false,
    ): RecommendationsResult? = runCatching {
        val body = buildJsonObject {
            put("profileId", profileId)
            put("profileName", profileName)
            put("kids", kids)
            put("includeAi", true)
            put("forceRefresh", forceRefresh)
            putJsonArray("seeds") {
                seeds.forEach { s ->
                    add(
                        buildJsonObject {
                            put("id", s.id)
                            put("mediaType", if (s.mediaType.equals("series", true) || s.mediaType.equals("tv", true)) "series" else "movie")
                            put("title", s.title)
                            put("weight", s.weight)
                            put("origin", s.origin)
                        },
                    )
                }
            }
            putJsonArray("excludeIds") { excludeIds.forEach { add(JsonPrimitive(it)) } }
            putJsonArray("dislikedTitles") { dislikedTitles.forEach { add(JsonPrimitive(it)) } }
        }.toString()
        val obj = postJson("/api/recommendations/for-you", body)
        val shelves = obj["shelves"].arrOrNull()?.mapNotNull { el ->
            val s = el.objOrNull() ?: return@mapNotNull null
            val id = s["id"].str() ?: return@mapNotNull null
            val items = parseMediaItems(s["items"].arrOrNull())
            if (items.isEmpty()) null
            else PersonalizedShelf(
                id = id,
                kind = s["kind"].str() ?: "top_picks",
                title = s["title"].str() ?: "Recommended",
                subtitle = s["subtitle"].str(),
                reason = s["reason"].str(),
                source = s["source"].str() ?: "tmdb",
                items = items,
            )
        } ?: emptyList()
        RecommendationsResult(
            shelves = shelves,
            usedAi = obj["usedAi"].boolVal() == true,
            aiProvider = obj["aiProvider"].str(),
            tasteSummary = obj["tasteSummary"].str(),
        )
    }.getOrNull()

    suspend fun analyzeXRayFrame(
        mediaId: String,
        title: String,
        mediaType: String,
        season: Int?,
        episode: Int?,
        timestampSec: Int,
        cast: List<CastMember>,
        frameBase64: String?,
    ): XRayResult? = runCatching {
        val body = buildJsonObject {
            put("mediaId", mediaId)
            put("title", title)
            put("mediaType", mediaType)
            season?.let { put("season", it) }
            episode?.let { put("episode", it) }
            put("timestampSec", timestampSec)
            frameBase64?.let { put("frameBase64", it) }
            putJsonArray("cast") {
                cast.take(24).forEach { m ->
                    add(
                        buildJsonObject {
                            put("id", m.id)
                            put("name", m.name)
                            m.character?.let { put("character", it) }
                            m.profilePath?.let { put("profilePath", it) }
                        },
                    )
                }
            }
        }.toString()
        val obj = postJson("/api/xray/analyze", body)
        val actors = obj["actors"].arrOrNull()?.mapNotNull { el ->
            val a = el.objOrNull() ?: return@mapNotNull null
            XRayActorResult(
                id = a["id"].intVal() ?: 0,
                name = a["name"].str() ?: return@mapNotNull null,
                character = a["character"].str().orEmpty(),
                profilePath = a["profilePath"].str(),
                confidence = a["confidence"].doubleVal() ?: 0.5,
                bio = a["bio"].str().orEmpty(),
            )
        } ?: emptyList()
        XRayResult(
            provider = obj["provider"].str() ?: "cast-fallback",
            frameCaptured = obj["frameCaptured"].boolVal() == true,
            note = obj["note"].str(),
            actors = actors,
        )
    }.getOrNull()

    suspend fun testWorkerHealth(): Pair<Boolean, String> {
        val start = System.currentTimeMillis()
        return runCatching {
            val obj = getJson("/api/health")
            val ms = (System.currentTimeMillis() - start).coerceAtLeast(1L)
            val hasTmdb = obj["hasTmdbKey"].boolVal() == true
            true to "Connected (${ms}ms) · TMDB on Worker: ${if (hasTmdb) "Yes" else "BYOK"}"
        }.getOrElse { err ->
            false to (err.message ?: "Connection failed")
        }
    }
}
