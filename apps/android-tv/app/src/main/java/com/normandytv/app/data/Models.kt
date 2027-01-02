package com.normandytv.app.data

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject

val AppJson = Json {
    ignoreUnknownKeys = true
    isLenient = true
    coerceInputValues = true
    encodeDefaults = true
}

@Serializable
data class ByokConfig(
    val customWorkerUrl: String = "",
    val appWebUrl: String = "",
    val tmdbApiKey: String = "",
    val geminiApiKey: String = "",
    val groqApiKey: String = "",
    val customAiApiKey: String = "",
    val customAiUrl: String = "",
    val customAiModel: String = "",
    val rdToken: String = "",
    val torboxToken: String = "",
)

@Serializable
data class SupabaseConfig(
    val url: String = "",
    val anonKey: String = "",
    val accessToken: String = "",
    val refreshToken: String = "",
    val userId: String = "",
    val email: String = "",
) {
    val isConfigured: Boolean get() = url.isNotBlank() && anonKey.isNotBlank()
    val isSignedIn: Boolean get() = isConfigured && accessToken.isNotBlank() && userId.isNotBlank()
}

@Serializable
data class AppearancePrefs(
    val accentTheme: String = "white",
    val cardScale: String = "md",
    val heroCycleSec: Int = 9,
    val showSportsTab: Boolean = true,
    val showWetubeTab: Boolean = true,
    val showClock: Boolean = true,
    val clock24h: Boolean = false,
    val showStreamingShelves: Boolean = true,
    val showStudioShelves: Boolean = true,
    val showAddonShelves: Boolean = true,
    val hiddenCatalogKeys: List<String> = emptyList(),
    val blurUnwatchedEpisodes: Boolean = false,
    val hideUnwatchedDescriptions: Boolean = false,
    val kidsModeOverride: Boolean = false,
    val preferredAudioLang: String = "eng",
    val preferredSubLang: String = "eng",
    val subtitlesEnabledByDefault: Boolean = true,
    val onlyShowPreferredSubs: Boolean = true,
    val onlyShowPreferredAudio: Boolean = true,
    val includeOriginalAudio: Boolean = true,
    val subtitleSize: String = "md",
    val subtitleTextColor: String = "#ffffff",
    val subtitleBgStyle: String = "semi",
    val subtitleBgOpacityPct: Int = 62,
    val subtitleBgColor: String = "#000000",
    val subtitleFont: String = "sans",
    val subtitleEdge: String = "shadow",
    val animeSubtitleSource: String = "animetosho",
    val audioBoostDb: Int = 10,
    val autoPlayBestStream: Boolean = true,
    val autoPlayNextEpisode: Boolean = true,
    val autoPlayCountdownSec: Int = 10,
    val autoSkipIntro: Boolean = false,
    val autoSkipOutro: Boolean = false,
    val autoHideInvalidSportsLinks: Boolean = true,
    val wetubeKidsMode: Boolean = false,
    val wetubeSponsorBlock: Boolean = true,
)

@Serializable
data class UserProfile(
    val id: String = "default",
    val name: String = "Home",
    @SerialName("avatar_id") val avatarId: String = "popcorn",
    @SerialName("custom_avatar_url") val customAvatarUrl: String? = null,
    @SerialName("profile_type") val profileType: String = "normal",
    @SerialName("has_pin") val hasPin: Boolean = false,
    @SerialName("pin_hash") val pinHash: String? = null,
    val language: String = "system",
    @SerialName("max_rating") val maxRating: String = "R",
) {
    val isKids: Boolean
        get() = profileType.equals("kids", ignoreCase = true) ||
            maxRating.equals("G", ignoreCase = true) ||
            maxRating.equals("TV-Y", ignoreCase = true) ||
            maxRating.equals("TV-Y7", ignoreCase = true) ||
            maxRating.equals("TV-G", ignoreCase = true)
}

@Serializable
data class AddonCatalogDef(
    val type: String = "movie",
    val id: String = "",
    val name: String? = null,
)

@Serializable
data class AddonManifest(
    val id: String = "",
    val name: String = "",
    val description: String? = null,
    val version: String? = null,
    val catalogs: List<AddonCatalogDef> = emptyList(),
    val resources: List<JsonElement> = emptyList(),
)

@Serializable
data class InstalledAddon(
    val id: String = "",
    val name: String = "",
    val manifestUrl: String = "",
    val enabled: Boolean = true,
    val kind: String = "stremio",
    val manifest: AddonManifest? = null,
)

@Serializable
data class M3UPlaylistConfig(
    val id: String = "",
    val name: String = "",
    val url: String = "",
    val kind: String = "m3u",
    val enabled: Boolean = true,
)

@Serializable
data class MediaItem(
    val id: String = "",
    val type: String = "movie",
    val name: String = "",
    val poster: String? = null,
    val background: String? = null,
    val logo: String? = null,
    val description: String? = null,
    val releaseInfo: String? = null,
    val imdbRating: String? = null,
    val runtime: String? = null,
    val certification: String? = null,
    val genres: List<String> = emptyList(),
    val imdbId: String? = null,
    val tmdbId: String? = null,
) {
    val isSeries: Boolean get() = type.equals("series", ignoreCase = true) || type.equals("tv", ignoreCase = true)
    val thumbUrl: String? get() = poster ?: background
    val heroUrl: String? get() = background ?: poster
}

@Serializable
data class MediaShelf(
    val key: String,
    val title: String,
    val subtitle: String? = null,
    val badge: String? = null,
    val items: List<MediaItem> = emptyList(),
    val manifestUrl: String? = null,
    val catalogId: String? = null,
    val catalogType: String = "movie",
    val hasMore: Boolean = false,
    val accentHex: String? = null,
    val categoryKind: String = "catalog",
)

@Serializable
data class WatchHistoryEntry(
    val mediaId: String = "",
    val mediaType: String = "movie",
    val title: String = "",
    val poster: String? = null,
    val backdrop: String? = null,
    val season: Int? = null,
    val episode: Int? = null,
    val episodeTitle: String? = null,
    val positionSec: Int = 0,
    val durationSec: Int = 0,
    val updatedAt: String = "",
)

@Serializable
data class CastMember(
    val id: Int = 0,
    val name: String = "",
    val character: String? = null,
    val profilePath: String? = null,
    val episodeCount: Int? = null,
)

@Serializable
data class SeasonSummary(
    val seasonNumber: Int = 1,
    val name: String = "",
    val episodeCount: Int = 0,
    val poster: String? = null,
)

@Serializable
data class EpisodeItem(
    val season: Int = 1,
    val episode: Int = 1,
    val name: String = "",
    val overview: String? = null,
    val thumbnail: String? = null,
    val airDate: String? = null,
    val runtime: Int? = null,
    val voteAverage: Double? = null,
    val director: String? = null,
    val writer: String? = null,
    val guestStars: List<CastMember> = emptyList(),
)

@Serializable
data class TitleDetails(
    val id: String? = null,
    val tmdbId: Int? = null,
    val imdbId: String? = null,
    val mediaType: String? = null,
    val title: String? = null,
    val tagline: String? = null,
    val overview: String? = null,
    val poster: String? = null,
    val backdrop: String? = null,
    val releaseDate: String? = null,
    val runtime: Int? = null,
    val voteAverage: Double? = null,
    val status: String? = null,
    val certification: String? = null,
    val genres: List<String> = emptyList(),
    val originalLanguage: String? = null,
    val cast: List<CastMember> = emptyList(),
    val seasons: List<SeasonSummary> = emptyList(),
    val collectionName: String? = null,
    val collectionItems: List<MediaItem> = emptyList(),
    val spinoffs: List<MediaItem> = emptyList(),
    val recommendations: List<MediaItem> = emptyList(),
)

@Serializable
data class ActorCredit(
    val id: String = "",
    val title: String = "",
    val mediaType: String = "movie",
    val character: String? = null,
    val poster: String? = null,
    val year: Int? = null,
    val releaseInfo: String? = null,
    val voteAverage: Double? = null,
)

@Serializable
data class ActorAward(
    val name: String = "",
    val year: String = "",
    val status: String = "nominated",
)

@Serializable
data class PopularityPoint(
    val date: String = "",
    val value: Double = 0.0,
)

@Serializable
data class SharedTitle(
    val id: String = "",
    val mediaType: String = "movie",
    val title: String = "",
    val year: Int? = null,
    val poster: String? = null,
    val coStarCharacter: String? = null,
)

@Serializable
data class WorkedWithCoStar(
    val id: Int = 0,
    val name: String = "",
    val profilePath: String? = null,
    val titlesTogether: Int = 0,
    val firstYear: Int? = null,
    val latestYear: Int? = null,
    val firstTitle: String? = null,
    val latestTitle: String? = null,
    val sharedTitles: List<SharedTitle> = emptyList(),
)

@Serializable
data class ActorProfile(
    val id: Int = 0,
    val name: String = "",
    val subtitle: String? = null,
    val biography: String? = null,
    val birthday: String? = null,
    val age: Int? = null,
    val placeOfBirth: String? = null,
    val profilePath: String? = null,
    val knownForDepartment: String? = null,
    val trendingRank: Int? = null,
    val awardsWon: Int = 0,
    val awardsNominated: Int = 0,
    val awards: List<ActorAward> = emptyList(),
    val movieCount: Int = 0,
    val seriesCount: Int = 0,
    val firstRoleYear: Int? = null,
    val popularitySeries: List<PopularityPoint> = emptyList(),
    val credits: List<ActorCredit> = emptyList(),
)

@Serializable
data class StreamBadges(
    val resolution: String? = null,
    val hdr: String? = null,
    val audio: String? = null,
    val codec: String? = null,
    val sizeGb: Double? = null,
    val seeders: Int? = null,
)

@Serializable
data class ResolvedStream(
    val id: String = "",
    val addonId: String? = null,
    val addonName: String = "",
    val rawTitle: String = "",
    val cleanTitle: String = "",
    val subtitle: String? = null,
    val filename: String? = null,
    val url: String? = null,
    val infoHash: String? = null,
    val fileIdx: Int? = null,
    val badges: StreamBadges = StreamBadges(),
    val webCompatible: Boolean = false,
    val isDebridCached: Boolean = false,
)

@Serializable
data class ExternalSubtitleTrack(
    val id: String = "",
    val url: String = "",
    val lang: String = "en",
    val label: String = "English",
)

@Serializable
data class MediaSegment(
    val startSec: Double = 0.0,
    val endSec: Double = 0.0,
    val confidence: Double? = null,
    val submissionCount: Int? = null,
)

@Serializable
data class MediaSegments(
    val intro: MediaSegment? = null,
    val recap: MediaSegment? = null,
    val outro: MediaSegment? = null,
    val postCredits: MediaSegment? = null,
    val estimatedOutroDurationSec: Double? = null,
    val hasMidCredits: Boolean = false,
    val hasPostCredits: Boolean = false,
)

@Serializable
data class LiveChannel(
    val id: String = "",
    val name: String = "",
    val cleanName: String = "",
    val url: String = "",
    val logo: String? = null,
    val groupTitle: String? = null,
    val tvgId: String? = null,
    val sourceId: String = "public",
    val priority: String = "primary",
    val badges: StreamBadges = StreamBadges(),
)

@Serializable
data class EpgProgram(
    val title: String = "",
    val description: String? = null,
    val startMs: Long = 0L,
    val endMs: Long = 0L,
    val category: String? = null,
)

@Serializable
data class PublicIptvPreset(
    val id: String = "",
    val name: String = "",
    val shortName: String = "",
    val description: String = "",
)

@Serializable
data class SportsTeam(
    val id: String = "",
    val name: String = "",
    val shortName: String = "",
    val abbreviation: String = "",
    val logo: String? = null,
    val score: String? = null,
)

@Serializable
data class LiveNowNext(
    val nowTitle: String? = null,
    val nowStartMs: Long? = null,
    val nowEndMs: Long? = null,
    val nextTitle: String? = null,
)

@Serializable
data class SportLeagueSummary(
    val id: String = "",
    val sport: String = "",
    val name: String = "",
    val slug: String = "",
    val liveCount: Int = 0,
    val totalCount: Int = 0,
)

@Serializable
data class SportsEvent(
    val id: String = "",
    val sport: String = "football",
    val leagueId: String = "nfl",
    val leagueName: String = "",
    val status: String = "scheduled",
    val statusText: String = "",
    val startTime: String = "",
    val minute: String? = null,
    val venue: String? = null,
    val broadcast: String? = null,
    val home: SportsTeam = SportsTeam(),
    val away: SportsTeam = SportsTeam(),
) {
    val league: String get() = leagueId
    val leagueLabel: String get() = leagueName.ifBlank { leagueId.uppercase() }
    val isLive: Boolean get() = status.equals("live", true) || status.equals("in", true)
}

@Serializable
data class MatchPeriodScore(
    val label: String = "",
    val home: String = "",
    val away: String = "",
)

@Serializable
data class MatchTeamStat(
    val label: String = "",
    val homeValue: String = "",
    val awayValue: String = "",
    val homeNum: Double? = null,
    val awayNum: Double? = null,
)

@Serializable
data class MatchLeader(
    val category: String = "",
    val teamSide: String = "",
    val playerName: String = "",
    val displayValue: String = "",
)

@Serializable
data class MatchPlay(
    val id: String = "",
    val clock: String? = null,
    val period: String? = null,
    val text: String = "",
    val scoringPlay: Boolean = false,
    val homeScore: String? = null,
    val awayScore: String? = null,
)

@Serializable
data class BoxScorePlayerRow(
    val name: String = "",
    val position: String? = null,
    val stats: List<String> = emptyList(),
)

@Serializable
data class BoxScoreCategory(
    val label: String = "",
    val columns: List<String> = emptyList(),
    val players: List<BoxScorePlayerRow> = emptyList(),
)

@Serializable
data class TeamBoxScore(
    val teamName: String = "",
    val side: String = "home",
    val categories: List<BoxScoreCategory> = emptyList(),
)

@Serializable
data class SportsMatchSummary(
    val periodScores: List<MatchPeriodScore> = emptyList(),
    val teamStats: List<MatchTeamStat> = emptyList(),
    val leaders: List<MatchLeader> = emptyList(),
    val plays: List<MatchPlay> = emptyList(),
    val boxScore: List<TeamBoxScore> = emptyList(),
)

data class SportsMultiViewSlot(
    val id: String,
    val title: String,
    val subtitle: String? = null,
    val url: String,
    val match: SportsEvent? = null,
    val stream: ResolvedStream? = null,
)

@Serializable
data class StreamHealthInfo(
    val url: String = "",
    val status: String = "unknown",
    val latencyMs: Int? = null,
    val reason: String? = null,
    val height: Int? = null,
    val detectedResolution: String? = null,
)

@Serializable
data class SportsAddonItem(
    val id: String = "",
    val title: String = "",
    val groupTitle: String? = null,
    val logo: String? = null,
    val poster: String? = null,
    val addonId: String = "",
    val addonName: String = "",
    val manifestUrl: String = "",
    val mediaType: String = "tv",
    val catalogId: String = "",
    val isReplay: Boolean = false,
    val isCollection: Boolean = false,
    val directUrl: String? = null,
)

@Serializable
data class WeTubeVideo(
    val videoId: String = "",
    val title: String = "",
    val author: String = "",
    val authorId: String? = null,
    val thumbnail: String = "",
    val durationText: String? = null,
    val viewsText: String? = null,
    val publishedText: String? = null,
    val isLive: Boolean = false,
)

@Serializable
data class SponsorBlockSegment(
    val startSec: Double = 0.0,
    val endSec: Double = 0.0,
    val category: String = "sponsor",
)

@Serializable
data class WeTubeStreamResponse(
    val videoId: String = "",
    val title: String = "",
    val author: String = "",
    val thumbnail: String = "",
    val hlsUrl: String? = null,
    val streams: List<ResolvedStream> = emptyList(),
    val sponsorSegments: List<SponsorBlockSegment> = emptyList(),
    val related: List<WeTubeVideo> = emptyList(),
    val mode: String = "direct",
    val note: String? = null,
)

@Serializable
data class AppUpdateAsset(
    val version: String = "",
    val buildNumber: Int = 0,
    val fileName: String = "",
    val url: String = "",
    val size: Long? = null,
    val sha256: String? = null,
    val builtAt: String? = null,
    val commit: String? = null,
    val notes: String? = null,
)

@Serializable
data class AppUpdateManifest(
    val repo: String = "WhiteBison1111/citadel-tv",
    val releaseUrl: String = "",
    val checkedAt: String = "",
    val android: AppUpdateAsset? = null,
    val androidTv: AppUpdateAsset? = null,
    val windows: AppUpdateAsset? = null,
)

@Serializable
data class EncryptedQrAuthBlob(
    val v: Int = 1,
    val ivB64: String = "",
    val ctB64: String = "",
)

@Serializable
data class SyncedByokKeys(
    val tmdbApiKey: String? = null,
    val geminiApiKey: String? = null,
    val groqApiKey: String? = null,
    val customAiApiKey: String? = null,
    val customAiUrl: String? = null,
    val customAiModel: String? = null,
    val customWorkerUrl: String? = null,
)

@Serializable
data class QrAuthHandoffPayload(
    val v: Int = 1,
    val workerUrl: String? = null,
    val appUrl: String? = null,
    val supabaseUrl: String? = null,
    val supabaseAnonKey: String? = null,
    val accessToken: String? = null,
    val refreshToken: String? = null,
    val email: String? = null,
    val syncedByokKeys: SyncedByokKeys? = null,
    val createdAt: Long = 0L,
)

@Serializable
data class DevicePairingPayload(
    val v: Int = 1,
    val workerUrl: String? = null,
    val appUrl: String? = null,
    val supabaseUrl: String? = null,
    val supabaseAnonKey: String? = null,
    val handoffCode: String? = null,
    val handoffSecret: String? = null,
    val handoffKey: String? = null,
)

@Serializable
data class LocalSetupPayload(
    val pairCode: String? = null,
    val workerUrl: String? = null,
    val appUrl: String? = null,
    val supabaseUrl: String? = null,
    val supabaseAnonKey: String? = null,
    val encryptedBlob: EncryptedQrAuthBlob? = null,
)

@Serializable
data class TvLoginStartResponse(
    val code: String = "",
    val pollSecret: String = "",
    val expiresInSec: Int = 300,
    val approveUrlBase: String = "",
)

@Serializable
data class TvLoginPollResponse(
    val status: String = "pending",
    val encryptedBlob: EncryptedQrAuthBlob? = null,
)

@Serializable
data class PlaybackRequest(
    val mediaId: String,
    val mediaType: String,
    val title: String,
    val subtitle: String? = null,
    val poster: String? = null,
    val backdrop: String? = null,
    val season: Int? = null,
    val episode: Int? = null,
    val episodeTitle: String? = null,
    val url: String,
    val isLive: Boolean = false,
    val startPositionSec: Int = 0,
    val externalSubtitles: List<ExternalSubtitleTrack> = emptyList(),
    val externalSubsLoading: Boolean = false,
    val streams: List<ResolvedStream> = emptyList(),
    val segments: MediaSegments? = null,
    val sponsorSegments: List<SponsorBlockSegment> = emptyList(),
    val imdbId: String? = null,
    val originalLanguage: String? = null,
    val isAnime: Boolean = false,
    val showStatus: String? = null,
    val isSeriesFinale: Boolean = false,
    val cast: List<CastMember> = emptyList(),
    val nextEpisode: EpisodeItem? = null,
    val nextEpisodePrefetched: Boolean = false,
)

data class StreamConnectingState(
    val title: String,
    val subtitle: String? = null,
    val backdrop: String? = null,
    val stage: String = "Searching for streams...",
)

@Serializable
data class XRayActorResult(
    val id: Int = 0,
    val name: String = "",
    val character: String = "",
    val profilePath: String? = null,
    val confidence: Double = 0.0,
    val bio: String = "",
)

@Serializable
data class XRayResult(
    val provider: String = "cast-fallback",
    val frameCaptured: Boolean = false,
    val note: String? = null,
    val actors: List<XRayActorResult> = emptyList(),
)

@Serializable
data class CloudProfileSettingsRow(
    @SerialName("profile_id") val profileId: String = "",
    @SerialName("addons_json") val addons: List<InstalledAddon> = emptyList(),
    @SerialName("playlists_json") val playlists: List<M3UPlaylistConfig> = emptyList(),
    @SerialName("followed_teams_json") val followedTeams: List<String> = emptyList(),
    @SerialName("appearance_json") val appearance: JsonObject? = null,
    @SerialName("playback_json") val playback: JsonObject? = null,
    @SerialName("catalogs_json") val catalogs: JsonObject? = null,
    @SerialName("updated_at") val updatedAt: String? = null,
)

@Serializable
data class TasteSeedTitle(
    val id: String = "",
    val mediaType: String = "movie",
    val title: String = "",
    val poster: String? = null,
    val releaseInfo: String? = null,
)

@Serializable
data class ProfileTasteState(
    val seedFavorites: List<TasteSeedTitle> = emptyList(),
    val ratings: Map<String, String> = emptyMap(),
    val likedTitles: List<TasteSeedTitle> = emptyList(),
    val dismissedShelfIds: List<String> = emptyList(),
)

@Serializable
data class RecommendationSeedInput(
    val id: String,
    val mediaType: String,
    val title: String,
    val weight: Double = 1.0,
    val origin: String = "watched",
)

@Serializable
data class PersonalizedShelf(
    val id: String = "",
    val kind: String = "top_picks",
    val title: String = "",
    val subtitle: String? = null,
    val reason: String? = null,
    val source: String = "tmdb",
    val items: List<MediaItem> = emptyList(),
)

@Serializable
data class RecommendationsResult(
    val shelves: List<PersonalizedShelf> = emptyList(),
    val usedAi: Boolean = false,
    val aiProvider: String? = null,
    val tasteSummary: String? = null,
)

fun normalizeWatchTitle(title: String): String =
    title.lowercase().replace(Regex("[^a-z0-9]+"), " ").trim()

fun canonicalWatchMediaId(mediaId: String): String {
    val trimmed = mediaId.trim()
    if (trimmed.isEmpty()) return ""
    if (trimmed.lowercase().startsWith("tmdb:")) {
        val parts = trimmed.split(":")
        return if (parts.size >= 2) "tmdb:${parts[1].trim()}" else trimmed.lowercase()
    }
    return trimmed.substringBefore(":").trim().ifEmpty { trimmed }
}

fun isSeriesWatchType(mediaType: String): Boolean {
    val t = mediaType.trim().lowercase()
    return t == "series" || t == "tv"
}

fun isSameWatchShow(a: WatchHistoryEntry, b: WatchHistoryEntry): Boolean {
    val aSeries = isSeriesWatchType(a.mediaType)
    val bSeries = isSeriesWatchType(b.mediaType)
    if (aSeries != bSeries) return false
    val aBase = canonicalWatchMediaId(a.mediaId)
    val bBase = canonicalWatchMediaId(b.mediaId)
    if (aBase.isNotEmpty() && bBase.isNotEmpty() && aBase == bBase) return true
    if (aSeries) {
        val aTitle = normalizeWatchTitle(a.title)
        val bTitle = normalizeWatchTitle(b.title)
        if (aTitle.isNotEmpty() && bTitle.isNotEmpty() && aTitle == bTitle) return true
    }
    return false
}

/**
 * Collapses duplicate Continue Watching rows for the same movie/series
 * (e.g. a bare `X-Men` entry alongside `X-Men S4E14`, or older episodes alongside newer ones).
 */
fun dedupeWatchHistory(entries: List<WatchHistoryEntry>): Pair<List<WatchHistoryEntry>, List<WatchHistoryEntry>> {
    val groups = mutableListOf<MutableList<WatchHistoryEntry>>()
    for (entry in entries) {
        val match = groups.firstOrNull { isSameWatchShow(it.first(), entry) }
        if (match != null) {
            match.add(entry)
        } else {
            groups.add(mutableListOf(entry))
        }
    }
    val kept = mutableListOf<WatchHistoryEntry>()
    val superseded = mutableListOf<WatchHistoryEntry>()
    val comparator = Comparator<WatchHistoryEntry> { a, b ->
        val isSeries = isSeriesWatchType(a.mediaType) || isSeriesWatchType(b.mediaType)
        if (isSeries) {
            val aHasSE = a.season != null && a.episode != null
            val bHasSE = b.season != null && b.episode != null
            if (aHasSE != bHasSE) return@Comparator if (aHasSE) -1 else 1
        }
        val tsCmp = b.updatedAt.compareTo(a.updatedAt)
        if (tsCmp != 0) return@Comparator tsCmp
        val sCmp = (b.season ?: 0).compareTo(a.season ?: 0)
        if (sCmp != 0) return@Comparator sCmp
        val eCmp = (b.episode ?: 0).compareTo(a.episode ?: 0)
        if (eCmp != 0) return@Comparator eCmp
        b.positionSec.compareTo(a.positionSec)
    }
    for (group in groups) {
        val sorted = group.sortedWith(comparator)
        kept.add(sorted.first())
        if (sorted.size > 1) {
            superseded.addAll(sorted.drop(1))
        }
    }
    kept.sortByDescending { it.updatedAt }
    return kept to superseded
}

fun episodeWatchedKeys(mediaId: String, imdbId: String?, season: Int, episode: Int): List<String> {
    val out = mutableListOf<String>()
    val base = canonicalWatchMediaId(mediaId)
    if (base.isNotEmpty()) out.add("$base:$season:$episode")
    val imdbBase = imdbId?.let { canonicalWatchMediaId(it) }.orEmpty()
    if (imdbBase.isNotEmpty() && imdbBase != base) out.add("$imdbBase:$season:$episode")
    return out
}

fun isEpisodeWatched(watchedIds: Set<String>, mediaId: String, imdbId: String?, season: Int, episode: Int): Boolean {
    if (watchedIds.isEmpty()) return false
    val base = canonicalWatchMediaId(mediaId)
    val imdbBase = imdbId?.let { canonicalWatchMediaId(it) }.orEmpty()
    if (mediaId in watchedIds || (base.isNotEmpty() && base in watchedIds) ||
        (!imdbId.isNullOrBlank() && imdbId in watchedIds) ||
        (imdbBase.isNotEmpty() && imdbBase in watchedIds)
    ) {
        return true
    }
    return episodeWatchedKeys(mediaId, imdbId, season, episode).any { it in watchedIds }
}
