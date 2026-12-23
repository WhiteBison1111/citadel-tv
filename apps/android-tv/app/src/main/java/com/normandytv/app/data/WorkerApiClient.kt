package com.normandytv.app.data

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.decodeFromJsonElement
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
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

    private fun parseMediaItems(arr: JsonArray?): List<MediaItem> =
        arr?.mapNotNull { runCatching { AppJson.decodeFromJsonElement<MediaItem>(it) }.getOrNull() }
            ?: emptyList()

    suspend fun fetchPopular(type: String, kids: Boolean = false, page: Int = 1): Pair<List<MediaItem>, Boolean> {
        val obj = getJson("/api/tmdb/popular?type=${enc(type)}&kids=${if (kids) "1" else "0"}&page=$page")
        val items = parseMediaItems(obj["items"]?.jsonArray)
        val hasMore = obj["hasMore"]?.jsonPrimitive?.booleanOrNull ?: (items.size >= 15)
        return items to hasMore
    }

    suspend fun fetchDiscover(
        category: String,
        mediaType: String = "all",
        page: Int = 1,
        kids: Boolean = false,
    ): Pair<List<MediaItem>, Boolean> {
        val obj = getJson(
            "/api/tmdb/discover?category=${enc(category)}&mediaType=${enc(mediaType)}&page=$page&kids=${if (kids) "1" else "0"}",
        )
        val items = parseMediaItems(obj["items"]?.jsonArray)
        val hasMore = obj["hasMore"]?.jsonPrimitive?.booleanOrNull ?: (items.size >= 15)
        return items to hasMore
    }

    suspend fun fetchStreamingShelves(region: String = "US"): List<MediaShelf> {
        val obj = getJson("/api/tmdb/streaming-shelves?region=${enc(region)}&exclusive=1")
        return obj["shelves"]?.jsonArray?.mapNotNull { el ->
            val s = el.jsonObject
            val id = s["serviceId"]?.jsonPrimitive?.contentOrNull ?: return@mapNotNull null
            val name = s["name"]?.jsonPrimitive?.contentOrNull ?: id
            val items = parseMediaItems(s["items"]?.jsonArray)
            if (items.isEmpty()) null
            else MediaShelf(key = "stream-$id", title = name, badge = "Streaming", items = items)
        } ?: emptyList()
    }

    suspend fun fetchKidsCatalogs(): List<MediaShelf> {
        val obj = getJson("/api/tmdb/kids-catalogs")
        return obj["shelves"]?.jsonArray?.mapNotNull { el ->
            val s = el.jsonObject
            val id = s["id"]?.jsonPrimitive?.contentOrNull ?: return@mapNotNull null
            val title = s["title"]?.jsonPrimitive?.contentOrNull ?: id
            val items = parseMediaItems(s["items"]?.jsonArray)
            if (items.isEmpty()) null
            else MediaShelf(key = "kids-$id", title = title, badge = "Kids", items = items)
        } ?: emptyList()
    }

    suspend fun searchTitles(query: String, kids: Boolean = false): List<MediaItem> {
        val obj = getJson("/api/recommendations/search-seeds?q=${enc(query)}&kids=${if (kids) "1" else "0"}")
        return obj["items"]?.jsonArray?.mapNotNull { el ->
            val o = el.jsonObject
            val id = o["id"]?.jsonPrimitive?.contentOrNull ?: return@mapNotNull null
            val title = o["title"]?.jsonPrimitive?.contentOrNull ?: return@mapNotNull null
            val mediaType = o["mediaType"]?.jsonPrimitive?.contentOrNull ?: "movie"
            MediaItem(
                id = id,
                type = mediaType,
                name = title,
                poster = o["poster"]?.jsonPrimitive?.contentOrNull,
                releaseInfo = o["releaseInfo"]?.jsonPrimitive?.contentOrNull,
            )
        } ?: emptyList()
    }

    suspend fun fetchAddonCatalog(
        manifestUrl: String,
        type: String,
        catalogId: String,
        search: String? = null,
        skip: Int = 0,
    ): List<MediaItem> {
        val body = buildJsonObject {
            put("manifestUrl", manifestUrl)
            put("type", type)
            put("id", catalogId)
            if (!search.isNullOrBlank()) put("extra", buildJsonObject { put("search", search) })
            else if (skip > 0) put("extra", buildJsonObject { put("skip", skip.toString()) })
        }.toString()
        val obj = postJson("/api/addons/catalog", body)
        return parseMediaItems(obj["metas"]?.jsonArray ?: obj["items"]?.jsonArray)
    }

    suspend fun fetchAddonManifest(manifestUrl: String): AddonManifest? {
        val body = buildJsonObject { put("manifestUrl", manifestUrl) }.toString()
        val obj = postJson("/api/addons/manifest", body)
        val el = obj["manifest"] ?: obj
        return runCatching { AppJson.decodeFromJsonElement<AddonManifest>(el) }.getOrNull()
    }

    suspend fun fetchTitleDetails(type: String, id: String): TitleDetails? {
        val t = if (type.equals("series", true) || type.equals("tv", true)) "series" else "movie"
        val obj = getJson("/api/title/${enc(t)}/${enc(id)}/details")
        val d = obj["details"]?.jsonObject ?: return null
        val cast = d["cast"]?.jsonArray?.mapNotNull {
            runCatching { AppJson.decodeFromJsonElement<CastMember>(it) }.getOrNull()
        } ?: emptyList()
        val seasons = d["seasons"]?.jsonArray?.mapNotNull {
            runCatching { AppJson.decodeFromJsonElement<SeasonSummary>(it) }.getOrNull()
        } ?: emptyList()
        val collectionObj = d["collection"]?.jsonObject
        val collectionName = collectionObj?.get("name")?.jsonPrimitive?.contentOrNull
        val collectionItems = parseMediaItems(collectionObj?.get("items")?.jsonArray ?: d["collectionItems"]?.jsonArray)
        val spinoffs = parseMediaItems(d["spinoffs"]?.jsonArray)
        val recs = parseMediaItems(d["recommendations"]?.jsonArray)
        val genres = d["genres"]?.jsonArray?.mapNotNull { it.jsonPrimitive.contentOrNull } ?: emptyList()
        return TitleDetails(
            id = d["id"]?.jsonPrimitive?.contentOrNull ?: id,
            tmdbId = d["tmdbId"]?.jsonPrimitive?.intOrNull,
            imdbId = d["imdbId"]?.jsonPrimitive?.contentOrNull,
            mediaType = d["mediaType"]?.jsonPrimitive?.contentOrNull ?: t,
            title = d["title"]?.jsonPrimitive?.contentOrNull,
            tagline = d["tagline"]?.jsonPrimitive?.contentOrNull,
            overview = d["overview"]?.jsonPrimitive?.contentOrNull ?: d["description"]?.jsonPrimitive?.contentOrNull,
            poster = d["poster"]?.jsonPrimitive?.contentOrNull,
            backdrop = d["backdrop"]?.jsonPrimitive?.contentOrNull ?: d["background"]?.jsonPrimitive?.contentOrNull,
            releaseDate = d["releaseDate"]?.jsonPrimitive?.contentOrNull,
            runtime = d["runtime"]?.jsonPrimitive?.intOrNull,
            voteAverage = d["voteAverage"]?.jsonPrimitive?.doubleOrNull,
            certification = d["certification"]?.jsonPrimitive?.contentOrNull,
            genres = genres,
            cast = cast,
            seasons = seasons,
            collectionName = collectionName,
            collectionItems = collectionItems,
            spinoffs = spinoffs,
            recommendations = recs,
        )
    }

    suspend fun fetchSeasonEpisodes(id: String, season: Int): List<EpisodeItem> {
        val obj = getJson("/api/title/series/${enc(id)}/season/$season")
        val eps = obj["season"]?.jsonObject?.get("episodes")?.jsonArray ?: return emptyList()
        return eps.mapNotNull { el ->
            val o = el.jsonObject
            EpisodeItem(
                season = o["seasonNumber"]?.jsonPrimitive?.intOrNull ?: o["season"]?.jsonPrimitive?.intOrNull ?: season,
                episode = o["episodeNumber"]?.jsonPrimitive?.intOrNull ?: o["episode"]?.jsonPrimitive?.intOrNull ?: return@mapNotNull null,
                name = o["name"]?.jsonPrimitive?.contentOrNull ?: o["title"]?.jsonPrimitive?.contentOrNull ?: "Episode",
                overview = o["overview"]?.jsonPrimitive?.contentOrNull,
                thumbnail = o["stillPath"]?.jsonPrimitive?.contentOrNull ?: o["thumbnail"]?.jsonPrimitive?.contentOrNull,
                airDate = o["airDate"]?.jsonPrimitive?.contentOrNull,
                runtime = o["runtime"]?.jsonPrimitive?.intOrNull,
            )
        }
    }

    suspend fun fetchActorProfile(actorId: Int): ActorProfile? {
        val obj = getJson("/api/actors/$actorId")
        val a = obj["actor"]?.jsonObject ?: return null
        val credits = a["credits"]?.jsonArray?.mapNotNull {
            runCatching { AppJson.decodeFromJsonElement<ActorCredit>(it) }.getOrNull()
        } ?: emptyList()
        return ActorProfile(
            id = a["id"]?.jsonPrimitive?.intOrNull ?: actorId,
            name = a["name"]?.jsonPrimitive?.contentOrNull ?: "",
            biography = a["biography"]?.jsonPrimitive?.contentOrNull,
            birthday = a["birthday"]?.jsonPrimitive?.contentOrNull,
            placeOfBirth = a["placeOfBirth"]?.jsonPrimitive?.contentOrNull,
            profilePath = a["profilePath"]?.jsonPrimitive?.contentOrNull,
            knownForDepartment = a["knownForDepartment"]?.jsonPrimitive?.contentOrNull,
            credits = credits,
        )
    }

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
                        },
                    )
                }
            }
        }.toString()
        val obj = postJson("/api/addons/streams", body)
        return obj["streams"]?.jsonArray?.mapNotNull {
            runCatching { AppJson.decodeFromJsonElement<ResolvedStream>(it) }.getOrNull()
        } ?: emptyList()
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
        return obj["url"]?.jsonPrimitive?.contentOrNull
    }

    suspend fun fetchSubtitles(
        addons: List<InstalledAddon>,
        type: String,
        id: String,
    ): List<ExternalSubtitleTrack> {
        val body = buildJsonObject {
            put("type", if (type.equals("series", true) || type.equals("tv", true)) "series" else "movie")
            put("id", id)
            putJsonArray("addons") {
                addons.filter { it.enabled && it.manifestUrl.isNotBlank() }.forEach { a ->
                    add(
                        buildJsonObject {
                            put("id", a.id)
                            put("name", a.name)
                            put("manifestUrl", a.manifestUrl)
                        },
                    )
                }
            }
        }.toString()
        return runCatching {
            val obj = postJson("/api/addons/subtitles", body)
            obj["subtitles"]?.jsonArray?.mapNotNull {
                runCatching { AppJson.decodeFromJsonElement<ExternalSubtitleTrack>(it) }.getOrNull()
            } ?: emptyList()
        }.getOrDefault(emptyList())
    }

    suspend fun fetchSegments(imdbId: String, season: Int?, episode: Int?): MediaSegments? {
        val query = buildString {
            append("/api/segments?imdbId=").append(enc(imdbId))
            if (season != null && episode != null) {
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
        obj["presets"]?.jsonArray?.mapNotNull {
            runCatching { AppJson.decodeFromJsonElement<PublicIptvPreset>(it) }.getOrNull()
        } ?: emptyList()
    }.getOrDefault(emptyList())

    suspend fun fetchPublicChannels(presets: List<String>, kids: Boolean): List<LiveChannel> {
        val ids = presets.joinToString(",")
        val obj = getJson("/api/livetv/public/channels?presets=${enc(ids)}&kids=${if (kids) "1" else "0"}")
        return obj["channels"]?.jsonArray?.mapNotNull {
            runCatching { AppJson.decodeFromJsonElement<LiveChannel>(it) }.getOrNull()
        } ?: emptyList()
    }

    suspend fun fetchScoreboard(league: String): List<SportsEvent> = runCatching {
        val obj = getJson("/api/sports/scoreboard?league=${enc(league)}")
        obj["events"]?.jsonArray?.mapNotNull {
            runCatching { AppJson.decodeFromJsonElement<SportsEvent>(it) }.getOrNull()
        } ?: emptyList()
    }.getOrDefault(emptyList())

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
                        },
                    )
                }
            }
        }.toString()
        val obj = postJson("/api/sports/addon-catalogs", body)
        val out = mutableListOf<SportsAddonItem>()
        obj["groups"]?.jsonArray?.forEach { g ->
            val gObj = g.jsonObject
            val gTitle = gObj["title"]?.jsonPrimitive?.contentOrNull
            val isReplay = gObj["isReplay"]?.jsonPrimitive?.booleanOrNull == true ||
                (gTitle?.contains("replay", true) == true)
            gObj["items"]?.jsonArray?.forEach { itemEl ->
                val iObj = itemEl.jsonObject
                out.add(
                    SportsAddonItem(
                        id = iObj["id"]?.jsonPrimitive?.contentOrNull ?: "",
                        title = iObj["name"]?.jsonPrimitive?.contentOrNull
                            ?: iObj["title"]?.jsonPrimitive?.contentOrNull ?: "Sports Feed",
                        groupTitle = gTitle,
                        logo = iObj["logo"]?.jsonPrimitive?.contentOrNull ?: iObj["poster"]?.jsonPrimitive?.contentOrNull,
                        poster = iObj["poster"]?.jsonPrimitive?.contentOrNull,
                        addonId = iObj["addonId"]?.jsonPrimitive?.contentOrNull ?: "",
                        addonName = iObj["addonName"]?.jsonPrimitive?.contentOrNull ?: "",
                        manifestUrl = iObj["manifestUrl"]?.jsonPrimitive?.contentOrNull ?: "",
                        isReplay = isReplay,
                        directUrl = iObj["url"]?.jsonPrimitive?.contentOrNull,
                    ),
                )
            }
        }
        out
    }.getOrDefault(emptyList())

    suspend fun fetchSportsStreams(event: SportsEvent, addons: List<InstalledAddon>): List<ResolvedStream> {
        val sportsAddons = addons.filter { it.enabled && it.kind == "sports" && it.manifestUrl.isNotBlank() }
        val body = buildJsonObject {
            put("homeTeam", event.home.name)
            put("awayTeam", event.away.name)
            put("sport", event.sport)
            put("league", event.league)
            putJsonArray("addons") {
                sportsAddons.forEach { a ->
                    add(
                        buildJsonObject {
                            put("id", a.id)
                            put("name", a.name)
                            put("manifestUrl", a.manifestUrl)
                        },
                    )
                }
            }
        }.toString()
        val obj = postJson("/api/sports/streams", body)
        return obj["streams"]?.jsonArray?.mapNotNull {
            runCatching { AppJson.decodeFromJsonElement<ResolvedStream>(it) }.getOrNull()
        } ?: emptyList()
    }

    suspend fun fetchWeTubeTrending(category: String = "all", kids: Boolean = false): List<WeTubeVideo> = runCatching {
        val obj = getJson("/api/wetube/trending?category=${enc(category)}&kids=${if (kids) "1" else "0"}")
        obj["videos"]?.jsonArray?.mapNotNull {
            runCatching { AppJson.decodeFromJsonElement<WeTubeVideo>(it) }.getOrNull()
        } ?: emptyList()
    }.getOrDefault(emptyList())

    suspend fun searchWeTube(query: String, kids: Boolean = false): List<WeTubeVideo> = runCatching {
        val obj = getJson("/api/wetube/search?q=${enc(query)}&kids=${if (kids) "1" else "0"}")
        obj["videos"]?.jsonArray?.mapNotNull {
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
}
