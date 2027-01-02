export type MediaType = 'movie' | 'series' | 'channel' | 'sports';

export interface StremioCatalogRef {
  type: string;
  id: string;
  name?: string;
  extra?: Array<{ name: string; isRequired?: boolean; options?: string[] }>;
}

export interface StremioManifest {
  id: string;
  version: string;
  name: string;
  description?: string;
  logo?: string;
  background?: string;
  resources: Array<string | { name: string; types: string[]; idPrefixes?: string[] }>;
  types: string[];
  catalogs: StremioCatalogRef[];
  idPrefixes?: string[];
  behaviorHints?: {
    configurable?: boolean;
    configurationRequired?: boolean;
  };
}

export interface InstalledAddon {
  id: string;
  name: string;
  manifestUrl: string;
  enabled: boolean;
  kind: 'stremio' | 'nuvio' | 'sports';
  manifest?: StremioManifest;
  manifestUpdatedAt?: number;
}

export interface StremioMetaPreview {
  id: string;
  type: 'movie' | 'series' | 'channel' | 'tv' | 'sport' | 'sports' | 'live' | 'events' | 'other';
  name: string;
  poster?: string;
  background?: string;
  logo?: string;
  description?: string;
  releaseInfo?: string;
  released?: string;
  imdbRating?: string;
  genres?: string[];
  runtime?: string;
  certification?: string;
  imdbId?: string;
  tmdbId?: number;
  /** Catalog item is a replay/highlight/recap. */
  isReplay?: boolean;
  /** Catalog item is a container that exposes playable videos via /meta. */
  isCollection?: boolean;
  behaviorHints?: {
    defaultVideoId?: string;
    [key: string]: unknown;
  };
}

export interface StremioVideoEpisode {
  id: string;
  title: string;
  season?: number;
  episode?: number;
  released?: string;
  thumbnail?: string;
  overview?: string;
  streams?: StremioStream[];
}

export interface StremioMeta extends StremioMetaPreview {
  cast?: string[];
  director?: string[];
  country?: string;
  videos?: StremioVideoEpisode[];
}

export interface StremioStream {
  name?: string;
  title?: string;
  description?: string;
  url?: string;
  ytId?: string;
  infoHash?: string;
  fileIdx?: number;
  externalUrl?: string;
  behaviorHints?: {
    bingeGroup?: string;
    notWebReady?: boolean;
    filename?: string;
    proxyHeaders?: {
      request?: Record<string, string>;
      response?: Record<string, string>;
    };
    [key: string]: unknown;
  };
}

export type DebridProvider = 'real-debrid' | 'torbox';

export interface DebridConfig {
  provider: DebridProvider;
  apiKey: string;
  enabled: boolean;
  username?: string;
  expiresAt?: string;
}

export interface TitleOptimizerConfig {
  enabled: boolean;
  removeWords: string[];
  stripCountryTags: boolean;
  stripEmojis: boolean;
}

export interface ExtractedTitleBadges {
  resolution?: string;
  codec?: string;
  hdr?: string;
  language?: string;
  fps?: string;
  region?: string;
}

export interface OptimizedTitleResult {
  rawTitle: string;
  cleanTitle: string;
  extractedBadges: ExtractedTitleBadges;
}

export interface ResolvedStream {
  id: string;
  addonId: string;
  addonName: string;
  rawTitle: string;
  cleanTitle: string;
  subtitle?: string;
  filename?: string;
  url?: string;
  infoHash?: string;
  fileIdx?: number;
  badges: ExtractedTitleBadges;
  isDebridCached?: boolean;
  webCompatible: boolean;
  bingeGroup?: string;
  audioTag?: string;
  sizeText?: string;
  webAudioSafe?: boolean;
  languages?: string[];
  originalIndex?: number;
}

export type ProfileType = 'normal' | 'kids';

export interface UserProfile {
  id: string;
  name: string;
  avatarId: string;
  customAvatarUrl?: string;
  type: ProfileType;
  pinHash?: string;
  hasPin: boolean;
  language: string;
  maxRating: string;
}

export interface WatchHistoryEntry {
  mediaId: string;
  mediaType: 'movie' | 'series' | 'sports' | 'channel';
  title: string;
  poster?: string;
  backdrop?: string;
  season?: number;
  episode?: number;
  episodeTitle?: string;
  positionSec: number;
  durationSec: number;
  updatedAt: string;
}

export interface ControlCenterSectionConfig {
  hiddenCategories: string[];
  lockedCategories: string[];
  pinnedCategories: string[];
  hiddenItems: string[];
  lockedItems: string[];
  pinnedItems: string[];
  hiddenRows: string[];
  lockedRows: string[];
}

export interface ControlCenterConfig {
  liveTv: ControlCenterSectionConfig;
  movies: ControlCenterSectionConfig;
  series: ControlCenterSectionConfig;
}

export interface AwardItem {
  year: number;
  status: 'won' | 'nominated';
  name: string;
  work?: string;
}

export interface PopularityPoint {
  date: string;
  value: number;
}

export interface ActorCredit {
  id: number;
  mediaType: 'movie' | 'tv';
  title: string;
  character?: string;
  year?: number;
  poster?: string;
  imdbId?: string;
}

export interface ActorProfile {
  id: number;
  name: string;
  subtitle: string;
  biography: string;
  birthday?: string;
  age?: number;
  placeOfBirth?: string;
  profilePath?: string;
  trendingRank?: number;
  awardsWon: number;
  awardsNominated: number;
  awards: AwardItem[];
  movieCount: number;
  seriesCount: number;
  firstRoleYear?: number;
  inPlaylistCount: number;
  popularitySeries: PopularityPoint[];
  credits: ActorCredit[];
}

export interface SharedTitle {
  id: number;
  mediaType: 'movie' | 'tv';
  title: string;
  year?: number;
  poster?: string;
  coStarCharacter?: string;
}

export interface WorkedWithCoStar {
  id: number;
  name: string;
  profilePath?: string;
  titlesTogether: number;
  firstYear?: number;
  latestYear?: number;
  firstTitle?: string;
  latestTitle?: string;
  sharedTitles: SharedTitle[];
}

export interface CastMember {
  id: number;
  name: string;
  character: string;
  profilePath?: string;
  knownForDepartment?: string;
  order: number;
  roleKind?: 'live_action' | 'voice' | 'animated' | 'cgi' | 'masked';
  episodeCount?: number;
}

export interface TmdbSeasonSummary {
  seasonNumber: number;
  name: string;
  episodeCount: number;
  airDate?: string;
  overview?: string;
  poster?: string;
  voteAverage?: number;
}

export interface TmdbGuestStar {
  id: number;
  name: string;
  character: string;
  profilePath?: string;
}

export interface TmdbEpisodeInfo {
  episodeNumber: number;
  seasonNumber: number;
  name: string;
  overview: string;
  airDate?: string;
  runtimeMin?: number;
  voteAverage?: number;
  voteCount?: number;
  stillPath?: string;
  director?: string;
  writer?: string;
  guestStars: TmdbGuestStar[];
}

export interface TmdbSeasonDetails {
  seasonNumber: number;
  name: string;
  overview?: string;
  airDate?: string;
  poster?: string;
  voteAverage?: number;
  episodes: TmdbEpisodeInfo[];
}

export interface TmdbCollectionInfo {
  id: number;
  name: string;
  poster?: string;
  backdrop?: string;
  parts: StremioMetaPreview[];
}

export interface TmdbTitleDetails {
  tmdbId: number;
  imdbId?: string;
  mediaType: 'movie' | 'series';
  title: string;
  originalTitle?: string;
  tagline?: string;
  overview: string;
  poster?: string;
  backdrop?: string;
  releaseDate?: string;
  firstAirDate?: string;
  lastAirDate?: string;
  releaseYear?: string;
  status?: string;
  runtimeMin?: number;
  voteAverage?: number;
  voteCount?: number;
  certification?: string;
  genres: string[];
  directors: string[];
  creators: string[];
  writers: string[];
  studios: string[];
  networks: string[];
  originalLanguage?: string;
  spokenLanguages: string[];
  originCountry: string[];
  budget?: number;
  revenue?: number;
  numberOfSeasons?: number;
  numberOfEpisodes?: number;
  seasons?: TmdbSeasonSummary[];
  trailerUrl?: string;
  cast: CastMember[];
  collection?: TmdbCollectionInfo;
  relatedFranchise?: StremioMetaPreview[];
  recommendations?: StremioMetaPreview[];
}

export type XRayVisibility = 'face' | 'profile' | 'partial' | 'back' | 'silhouette' | 'voice_only';

export interface XRayIdentifiedActor {
  id: number;
  name: string;
  character: string;
  profilePath?: string;
  roleKind: 'live_action' | 'in_scene' | 'voice' | 'animated' | 'cgi' | 'masked';
  confidence: number;
  bio: string;
  /**
   * How the performer was identified on screen. Anything other than `face` means the
   * match leans on non-face evidence (silhouette, back of head, voice/dialogue continuity)
   * and should be presented to the viewer as a likely match rather than a certainty.
   */
  visibility?: XRayVisibility;
  /** Model's estimate of the visible person's apparent age, used to reject adult/child mix-ups. */
  apparentAge?: number;
  /** Model's estimate of the visible person's apparent gender. */
  apparentGender?: 'male' | 'female' | 'unknown';
  /** Whether the model judged the visible person's age/gender/appearance consistent with the reference. */
  ageMatch?: boolean;
  genderMatch?: boolean;
  appearanceMatch?: boolean;
}

export interface XRayResponse {
  mediaId: string;
  timestampSec: number;
  provider: 'face-id' | 'workers_ai' | 'gemini' | 'groq' | 'openai_compat' | 'cast-fallback' | 'cache';
  frameCaptured?: boolean;
  note?: string;
  signalsUsed?: string[];
  actors: XRayIdentifiedActor[];
}

export interface ExternalSubtitleTrack {
  id: string;
  url: string;
  lang: string;
  label: string;
  addonName: string;
  syncScore?: number;
  matchedRelease?: boolean;
  isForced?: boolean;
}

export interface CustomCatalogConfig {
  id: string;
  name: string;
  manifestUrl: string;
  type: 'movie' | 'series';
  catalogId: string;
  enabled: boolean;
}

export interface CatalogPrefEntry {
  enabled: boolean;
  order: number;
  customTitle?: string;
}

export type SportKey =
  | 'football'
  | 'basketball'
  | 'baseball'
  | 'hockey'
  | 'soccer'
  | 'mma'
  | 'tennis'
  | 'golf'
  | 'racing';

export interface SportLeague {
  id: string;
  sport: SportKey;
  name: string;
  slug: string;
  logo?: string;
  liveCount: number;
  totalCount: number;
}

export interface SportTeam {
  id: string;
  name: string;
  shortName: string;
  abbreviation: string;
  logo?: string;
  score?: number;
  halfScores?: number[];
}

export interface MatchStatBar {
  label: string;
  home: number;
  away: number;
  unit?: string;
}

export interface MatchShotPoint {
  x: number;
  y: number;
  team: 'home' | 'away';
  onTarget: boolean;
  scored: boolean;
  player?: string;
  minute?: number;
}

export interface MatchStats {
  possessionHome: number;
  possessionAway: number;
  shotsHome: number;
  shotsAway: number;
  shotsOnTargetHome: number;
  shotsOnTargetAway: number;
  bigChancesHome: number;
  bigChancesAway: number;
  cornersHome: number;
  cornersAway: number;
  passesHome: number;
  passesAway: number;
  passAccuracyHome: number;
  passAccuracyAway: number;
  tacklesHome: number;
  tacklesAway: number;
  savesHome: number;
  savesAway: number;
  foulsHome: number;
  foulsAway: number;
  offsidesHome: number;
  offsidesAway: number;
  shots?: MatchShotPoint[];
}

export interface LineupPlayer {
  id: string;
  name: string;
  number: string;
  position: string;
  x: number;
  y: number;
  rating?: number;
  avatar?: string;
  cards?: Array<'yellow' | 'red'>;
  goals?: number;
}

export interface MatchLineups {
  homeFormation: string;
  awayFormation: string;
  homeStarters: LineupPlayer[];
  awayStarters: LineupPlayer[];
}

export interface MatchEvent {
  id: string;
  minute: string;
  team: 'home' | 'away';
  type: 'goal' | 'yellow_card' | 'red_card' | 'substitution' | 'var';
  player: string;
  detail?: string;
}

export interface MatchCommentaryItem {
  id: string;
  minute: string;
  text: string;
  isHighlight?: boolean;
}

export interface LeagueTableRow {
  rank: number;
  teamId: string;
  teamName: string;
  teamLogo?: string;
  division?: string;
  winPct?: number;
  played: number;
  won: number;
  drawn: number;
  lost: number;
  goalDiff: number;
  points: number;
}

export interface SportMatch {
  id: string;
  sport: SportKey;
  leagueId: string;
  leagueName: string;
  leagueLogo?: string;
  status: 'live' | 'scheduled' | 'final';
  statusText: string;
  minute?: string;
  startTime: string;
  venue?: string;
  roundText?: string;
  home: SportTeam;
  away: SportTeam;
  stats?: MatchStats;
  lineups?: MatchLineups;
  events?: MatchEvent[];
  commentary?: MatchCommentaryItem[];
  table?: LeagueTableRow[];
  headToHead?: Array<{ date: string; competition: string; homeScore: number; awayScore: number; homeName: string; awayName: string }>;
}

export interface M3UPlaylistConfig {
  id: string;
  name: string;
  kind: 'm3u' | 'xtream';
  url: string;
  xtreamServer?: string;
  xtreamUsername?: string;
  xtreamPassword?: string;
  enabled: boolean;
  priority: 'byo' | 'fallback';
}

export interface M3UChannel {
  id: string;
  sourceId: string;
  priority: 'byo' | 'fallback';
  name: string;
  cleanName: string;
  logo?: string;
  groupTitle?: string;
  tvgId?: string;
  tvgName?: string;
  channelNumber?: number;
  catchupDays?: number;
  catchupSource?: string;
  url: string;
  badges: ExtractedTitleBadges;
  isHealthy?: boolean;
  latencyMs?: number;
}

export interface EpgSourceConfig {
  id: string;
  name: string;
  url: string;
  enabled: boolean;
  shiftMinutes?: number;
}

export interface EpgProgram {
  channelId: string;
  title: string;
  description?: string;
  category?: string;
  startMs: number;
  endMs: number;
  icon?: string;
}

export interface XtreamVodCategory {
  categoryId: string;
  name: string;
}

export interface XtreamVodItem {
  id: string;
  kind: 'movie' | 'series';
  name: string;
  cleanName: string;
  categoryId: string;
  poster?: string;
  rating?: string;
  year?: string;
  containerExtension?: string;
  streamUrl?: string;
  plot?: string;
}

export interface XtreamSeriesEpisode {
  id: string;
  season: number;
  episode: number;
  title: string;
  containerExtension?: string;
  streamUrl: string;
  duration?: string;
  overview?: string;
  thumbnail?: string;
}

export interface XtreamSeriesSeason {
  season: number;
  episodes: XtreamSeriesEpisode[];
}

export interface MatchedSportStream {
  id: string;
  sourceKind: 'stremio-addon' | 'byo-m3u' | 'fallback-fta';
  sourceName: string;
  channelName: string;
  cleanTitle: string;
  subtitle?: string;
  logo?: string;
  url: string;
  infoHash?: string;
  fileIdx?: number;
  ytId?: string;
  externalUrl?: string;
  isReplay?: boolean;
  badges: ExtractedTitleBadges;
  score: number;
  isHealthy?: boolean;
  webCompatible: boolean;
}

export interface SportsAddonCatalogGroup {
  addonId: string;
  addonName: string;
  manifestUrl: string;
  catalogId: string;
  catalogName: string;
  type: string;
  isReplay?: boolean;
  genres?: string[];
  activeGenre?: string;
  items: StremioMetaPreview[];
}

export interface ScannedSportsAddonSummary {
  id: string;
  name: string;
  catalogsScanned: number;
  matchesFound: number;
}

export type StreamHealthStatus = 'ok' | 'dead' | 'blocked' | 'timeout';

export interface StreamProbeResult {
  url: string;
  status: StreamHealthStatus;
  httpCode?: number;
  latencyMs?: number;
  reason?: string;
  /** True when inferred from another failed link on the exact same host. */
  inferred?: boolean;
  /** Max vertical resolution detected from HLS master playlist RESOLUTION=WxH. */
  height?: number;
  /** Formatted label for probed resolution (e.g. '4K', '1080p', '720p', '480p'). */
  detectedResolution?: string;
}

export type HeroStyle = 'cinematic' | 'compact' | 'hidden';
export type HeroSourceMode = 'popular_mixed' | 'popular_movies' | 'popular_series' | 'watchlist' | 'custom_catalog';
export type PosterDensity = 'comfortable' | 'compact' | 'large';
export type AccentTheme = string;
export type SeasonalTheme =
  | 'none'
  | 'christmas'
  | 'new_years'
  | 'fall'
  | 'halloween'
  | 'valentines'
  | 'summer'
  | 'spring'
  | 'winter';

export type CardScale = 'xs' | 'sm' | 'md' | 'lg' | 'xl';
export type HomeLayoutMode = 'row' | 'grid';

export interface AppearanceSettings {
  seasonalTheme?: SeasonalTheme;
  seasonalEffects?: boolean;
  heroStyle: HeroStyle;
  heroSource?: HeroSourceMode;
  heroCustomCatalogKey?: string;
  heroCycleSec?: number;
  heroHeight?: 'compact' | 'standard' | 'cinema';
  posterDensity: PosterDensity;
  accentTheme: AccentTheme;
  showRatings: boolean;
  showReleaseYear: boolean;
  clockFormat: '12h' | '24h';
  showClock: boolean;
  rowOrder: string[];
  cardScale?: CardScale;
  uiScale?: number;
  cardStyle?: 'poster' | 'landscape';
  rowGap?: 'tight' | 'normal' | 'spacious';
  layoutMode?: HomeLayoutMode;
  showHero?: boolean;
  showContinueWatching?: boolean;
  showSearchBar?: boolean;
  showSportsTab?: boolean;
  showWetubeTab?: boolean;
  showCardTitles?: boolean;
  showMediaTypeBadge?: boolean;
  blurUnwatchedEpisodes?: boolean;
  hideUnwatchedDescriptions?: boolean;
  showWatchlistRow?: boolean;
  showGenreBar?: boolean;
  enabledGenres?: string[];
  /** TMDB watch-provider streaming catalog rows (Netflix, Disney+, Prime Video, ...). */
  enabledStreamingServices?: string[];
  streamingServiceOrder?: string[];
  streamingServiceRegion?: string;
  /** Only show titles carried by a single enabled service (true exclusives). Defaults on. */
  streamingExclusivesOnly?: boolean;
  /** Catalogs that stay expanded instead of collapsing into logo tiles. */
  alwaysOpenStreamingServices?: string[];
  /** TMDB studio/company catalog rows (Marvel, DC, Studio Ghibli, Pixar, ...). */
  enabledStudios?: string[];
  studioOrder?: string[];
  alwaysOpenStudios?: string[];
  homeSectionOrder?: string[];
  /** Show personalized "For You" shelves on Discover Home. */
  showForYouShelves?: boolean;
  /** Enable AI-curated Netflix-style thematic micro-genre rows inside "For You". */
  enableAiForYouRows?: boolean;
}

export interface PlaybackSettings {
  maxQuality: 'auto' | '4k' | '1080p' | '720p';
  preferredAudioLang: string;
  preferredAudioLanguages?: string[];
  onlyShowPreferredAudioLanguages?: boolean;
  includeOriginalAudio?: boolean;
  audioBoostDb?: number;
  autoPlayNextEpisode: boolean;
  preferCachedDebrid: boolean;
  xrayAutoOnPause: boolean;
  xrayEngine?: 'hybrid_face_id' | 'face_id_only' | 'vision_llm';
  hardwareAcceleration: boolean;
  autoPlayBestStream?: boolean;
  autoPlayCountdownSec?: number;
  autoSkipSilentWebStreams?: boolean;
  hideBrowserAudioWarning?: boolean;
  preferWebSafeAudio?: boolean;
  externalPlayer?: 'builtin' | 'vlc' | 'infuse' | 'outplayer' | 'vidhub' | 'iina' | 'mpv';
  desktopPlayerEngine?: 'builtin_hls' | 'native_mpv';
  defaultPlaybackSpeed?: number;
  defaultAspectRatio?: 'contain' | 'cover' | 'fill';
  skipStepSec?: number;
  transmuxMode?: 'auto' | 'always' | 'off';
  showSeekPreview?: boolean;
}

export type AnimeSubtitleSource =
  | 'animetosho'
  | 'subsense'
  | 'subdl'
  | 'opensubtitles'
  | 'embedded';

export interface SubtitleStyleSettings {
  language: string;
  preferredLanguages?: string[];
  onlyShowPreferredLanguages?: boolean;
  autoEnable?: boolean;
  /** Preferred subtitle source automatically prioritized for anime titles instead of embedded MKV subs. */
  animeSubtitleSource?: AnimeSubtitleSource;
  fontSize: 'xs' | 'sm' | 'md' | 'lg' | 'xl' | 'xxl';
  textColor: string;
  backgroundOpacity: 'none' | 'semi' | 'pill' | 'solid';
  backgroundOpacityPct?: number;
  backgroundColor?: string;
  fontFamily?: 'sans' | 'rounded' | 'serif' | 'condensed' | 'mono';
  edgeStyle?: 'shadow' | 'outline' | 'none';
}

export interface TransferImportCandidate {
  id: string;
  name: string;
  manifestUrl: string;
  kind: 'stremio' | 'nuvio' | 'sports';
  description?: string;
  sourceFormat: 'stremio' | 'nuvio' | 'normandy' | 'urls';
}

export interface ImportedCatalogPref {
  addonUrl?: string;
  type: string;
  id: string;
  name?: string;
  enabled: boolean;
}

export interface DetectedDebridCredential {
  provider: DebridProvider;
  apiKey: string;
}

export type VisionProviderMode =
  | 'auto'
  | 'workers_ai'
  | 'gemini'
  | 'groq'
  | 'openai_compat';

export interface ByokBackendConfig {
  customWorkerUrl: string;
  tmdbApiKey: string;
  visionProvider: VisionProviderMode;
  geminiApiKey: string;
  groqApiKey: string;
  customAiBaseUrl: string;
  customAiApiKey: string;
  customAiModel: string;
  transmuxServerUrl?: string;
  googleClientId?: string;
}

export type KeySyncMode = 'local' | 'vault' | 'rls';

export interface SyncedByokKeys {
  customWorkerUrl: string;
  tmdbApiKey: string;
  visionProvider: VisionProviderMode;
  geminiApiKey: string;
  groqApiKey: string;
  customAiBaseUrl: string;
  customAiApiKey: string;
  customAiModel: string;
  googleClientId?: string;
}

export interface EncryptedKeyVaultEnvelope {
  v: 1;
  alg: 'AES-GCM-256';
  kdf: 'PBKDF2-SHA256';
  iterations: number;
  saltB64: string;
  ivB64: string;
  ctB64: string;
  updatedAt: string;
}

export interface MediaTimeSegment {
  startSec: number;
  endSec: number;
  confidence?: number;
  submissionCount?: number;
}

export interface MediaSegments {
  imdbId?: string;
  intro: MediaTimeSegment | null;
  recap: MediaTimeSegment | null;
  outro: MediaTimeSegment | null;
  postCredits: MediaTimeSegment | null;
  /** Learned credits duration (seconds) from a sibling episode in the same season when this episode has no exact outro timestamp. */
  estimatedOutroDurationSec?: number;
  hasMidCredits?: boolean;
  hasPostCredits?: boolean;
  noIntro?: boolean;
  noOutro?: boolean;
  source: 'introdb' | 'none';
}

export interface MatchTeamStatItem {
  key: string;
  label: string;
  home: string;
  away: string;
  homeValue?: number;
  awayValue?: number;
  category?: string;
}

export interface MatchPeriodScore {
  label: string;
  home: string;
  away: string;
}

export interface MatchLeaderEntry {
  name: string;
  value: string;
  position?: string;
  jersey?: string;
  headshot?: string;
}

export interface MatchLeaderItem {
  category: string;
  home?: MatchLeaderEntry;
  away?: MatchLeaderEntry;
}

export interface MatchRosterPlayer {
  id: string;
  name: string;
  jersey?: string;
  position?: string;
  statLine?: string;
  starter?: boolean;
  headshot?: string;
}

export interface MatchRosterGroup {
  home: MatchRosterPlayer[];
  away: MatchRosterPlayer[];
  homeLabel?: string;
  awayLabel?: string;
}

export interface MatchPlayItem {
  id: string;
  period?: string;
  clock?: string;
  team?: 'home' | 'away';
  teamAbbr?: string;
  downDistance?: string;
  type?: string;
  text: string;
  homeScore?: number;
  awayScore?: number;
  isScoring?: boolean;
  isKeyPlay?: boolean;
}

export interface MatchDriveGroup {
  id: string;
  team?: 'home' | 'away';
  teamAbbr?: string;
  teamName?: string;
  teamLogo?: string;
  description?: string;
  result?: string;
  isScore?: boolean;
  plays: MatchPlayItem[];
}

export interface BoxScorePlayerRow {
  id: string;
  name: string;
  jersey?: string;
  position?: string;
  headshot?: string;
  starter?: boolean;
  stats: string[];
  note?: string;
}

export interface BoxScoreCategory {
  name: string;
  label: string;
  columns: string[];
  rows: BoxScorePlayerRow[];
  totals?: string[];
}

export interface TeamBoxScore {
  teamId?: string;
  teamName: string;
  teamAbbr?: string;
  teamLogo?: string;
  side: 'home' | 'away';
  categories: BoxScoreCategory[];
}

export interface SportMatchSummary {
  sport: SportKey;
  periodScores: MatchPeriodScore[];
  teamStats: MatchTeamStatItem[];
  leaders: MatchLeaderItem[];
  roster?: MatchRosterGroup;
  events: MatchEvent[];
  commentary: MatchCommentaryItem[];
  plays?: MatchPlayItem[];
  drives?: MatchDriveGroup[];
  boxScore?: TeamBoxScore[];
  table: LeagueTableRow[];
  tableGroups?: Array<{ name: string; rows: LeagueTableRow[] }>;
  venue?: string;
  broadcast?: string;
  attendance?: number;
  soccerStats?: MatchStats;
  soccerLineups?: MatchLineups;
}

export interface KidsCatalogShelf {
  id: string;
  title: string;
  subtitle?: string;
  items: StremioMetaPreview[];
  hasMore?: boolean;
}

export type WeTubeCardScale = 'sm' | 'md' | 'lg' | 'xl';
export type WeTubeLayoutMode = 'grid' | 'list';

export interface WeTubeVideo {
  videoId: string;
  title: string;
  author: string;
  authorId?: string;
  authorAvatar?: string;
  thumbnail: string;
  durationSec?: number;
  durationText?: string;
  views?: number;
  viewsText?: string;
  publishedText?: string;
  isLive?: boolean;
  description?: string;
}

export interface WeTubeChannelRef {
  channelId: string;
  name: string;
  avatar?: string;
  subscribedAt: string;
}

export interface WeTubePlaylistRef {
  playlistId: string;
  title: string;
  thumbnail?: string;
  itemCount?: number;
  source: 'oauth' | 'url';
}

export interface SponsorBlockSegment {
  startSec: number;
  endSec: number;
  category: string;
}

export interface WeTubeStreamResponse {
  videoId: string;
  title: string;
  author: string;
  authorId?: string;
  description?: string;
  durationSec?: number;
  thumbnail: string;
  hlsUrl?: string;
  streams: ResolvedStream[];
  sponsorSegments: SponsorBlockSegment[];
  related: WeTubeVideo[];
  embedUrl: string;
  mode: 'direct' | 'embed';
  note?: string;
}

export type TasteRatingValue = 'like' | 'dislike';

export interface TasteSeedTitle {
  id: string;
  mediaType: 'movie' | 'series';
  title: string;
  poster?: string;
  releaseInfo?: string;
  genres?: string[];
  certification?: string;
}

export interface ProfileTasteState {
  seedFavorites: TasteSeedTitle[];
  ratings: Record<string, TasteRatingValue>;
  likedTitles?: TasteSeedTitle[];
  dismissedShelfIds?: string[];
}

export interface RecommendationSeedInput {
  id: string;
  mediaType: 'movie' | 'series';
  title: string;
  weight?: number;
  origin?: 'watched' | 'liked' | 'favorite' | 'watchlist';
}

export interface PersonalizedShelf {
  id: string;
  kind: 'top_picks' | 'because_watched' | 'creator_spotlight' | 'ai_theme';
  title: string;
  subtitle?: string;
  reason?: string;
  source: 'tmdb' | 'ai';
  items: StremioMetaPreview[];
}

export interface RecommendationsRequest {
  profileId: string;
  profileName?: string;
  kids?: boolean;
  seeds: RecommendationSeedInput[];
  excludeIds: string[];
  dislikedTitles?: string[];
  includeAi?: boolean;
  forceRefresh?: boolean;
}

export interface RecommendationsResponse {
  shelves: PersonalizedShelf[];
  configured: boolean;
  usedAi: boolean;
  aiProvider?: string;
  aiModel?: string;
  tasteSummary?: string;
  generatedAt: string;
  source: 'kv-cache' | 'live';
}

export interface AppUpdatePlatformAsset {
  version: string;
  buildNumber: number;
  fileName: string;
  url: string;
  size?: number;
  sha256?: string;
  builtAt?: string;
  commit?: string;
  notes?: string;
}

export interface AppUpdateManifest {
  repo: string;
  releaseUrl: string;
  checkedAt: string;
  android: AppUpdatePlatformAsset | null;
  androidTv?: AppUpdatePlatformAsset | null;
  windows: AppUpdatePlatformAsset | null;
}
