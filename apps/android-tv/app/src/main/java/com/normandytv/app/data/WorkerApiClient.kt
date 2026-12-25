package com.normandytv.app.data

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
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
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.net.URLEncoder
import java.util.concurrent.TimeUnit

class WorkerApiClient(private val byokProvider: () -> ByokConfig) {
    private val client = OkHttpClient.Builder()
        .connectTimeout(12, TimeUnit.SECONDS)
        .readTimeout(25, TimeUnit.SECONDS)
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

    private suspend fun getJson(path: String): JsonObject = withContext(Dispatchers.IO) {
        val base = baseUrl()
        require(base.startsWith("http://") || base.startsWith("https://")) { "Worker URL not configured" }
        val req = applyHeaders(Request.Builder().url("$base$path").get()).build()
        client.newCall(req).execute().use { res ->
            val body = res.body?.string().orEmpty()
            if (!res.isSuccessful) error("HTTP ${res.code}: ${body.take(180)}")
            AppJson.decodeFromString<JsonObject>(body)
        }
    }

    private suspend fun postJson(path: String, payload: String): JsonObject = withContext(Dispatchers.IO) {
        val base = baseUrl()
        require(base.startsWith("http://") || base.startsWith("https://")) { "Worker URL not configured" }
        val req = applyHeaders(
            Request.Builder().url("$base$path").post(payload.toRequestBody(jsonMedia)),
        ).build()
        client.newCall(req).execute().use { res ->
            val body = res.body?.string().orEmpty()
            if (!res.isSuccessful) error("HTTP ${res.code}: ${body.take(180)}")
            AppJson.decodeFromString<JsonObject>(body)
        }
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
            url = url,
            infoHash = infoHash,
            fileIdx = o["fileIdx"].intVal(),
            badges = parseBadges(o["badges"]),
            webCompatible = o["webCompatible"].boolVal() ?: true,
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
    ): List<ResolvedStream> {
        val body = buildJsonObject {
            put("type", if (type.equals("series", true) || type.equals("tv", true)) "series" else "movie")
            put("id", streamId)
            putJsonArray("addons") {
                addons.filter { it.enabled && it.manifestUrl.isNotBlank() }.forEach { a ->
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
                addons.filter { it.enabled && it.manifestUrl.isNotBlank() }.forEach { a ->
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
        val obj = postJson("/api/sports/streams", body)
        return obj["streams"].arrOrNull()?.mapNotNull { parseResolvedStream(it) } ?: emptyList()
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

    suspend fun startTvQrLogin(deviceName: String = "Android TV"): TvLoginStartResponse {
        val body = buildJsonObject { put("deviceName", deviceName) }.toString()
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
