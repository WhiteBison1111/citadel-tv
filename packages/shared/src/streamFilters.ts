/**
 * Filters for streams that Citadel TV cannot play (or should not list):
 * - MPEG-DASH manifests (`.mpd`)
 * - ClearKey / Widevine / PlayReady / FairPlay DRM-encrypted streams
 * - Streams labelled as locked to another player (e.g. "Plays only in Nebula Player")
 */

const DRM_OR_PLAYER_LOCK_RE =
  /(clear\s*key|clearkey|widevine|playready|fairplay|nebula\s*player|plays?\s+only\s+in\s+(?:the\s+)?nebula|(?:^|[\s(\[·|])dash(?:$|[\s)\]·|]))/i;

const DASH_URL_RE = /\.mpd(?:[?#]|$)/i;
const DASH_QUERY_RE = /[?&](?:format|type|ext|output)=mpd(?:&|$)/i;

export function isDrmOrPlayerLockedLabel(text: string | undefined): boolean {
  if (!text) return false;
  return DRM_OR_PLAYER_LOCK_RE.test(text);
}

export function isDashManifestUrl(url: string | undefined): boolean {
  if (!url) return false;
  const trimmed = url.trim();
  return DASH_URL_RE.test(trimmed) || DASH_QUERY_RE.test(trimmed);
}

export interface StreamMetadataLike {
  url?: string;
  externalUrl?: string;
  name?: string;
  title?: string;
  description?: string;
}

/** True when a stream should be hidden from listings (DASH-only, DRM/ClearKey, or locked to another player). */
export function isBlockedDrmOrDashStream(stream: StreamMetadataLike): boolean {
  if (isDashManifestUrl(stream.url) || isDashManifestUrl(stream.externalUrl)) return true;
  const text = [stream.name, stream.title, stream.description].filter(Boolean).join(' · ');
  return isDrmOrPlayerLockedLabel(text);
}

/** True when a line inside an M3U entry advertises DRM/ClearKey (e.g. #KODIPROP license_type). */
export function isDrmDirectiveLine(line: string): boolean {
  if (!line) return false;
  return /(clearkey|clear\s*key|widevine|playready|fairplay|license_type|license_key|inputstream\.adaptive)/i.test(
    line,
  );
}

const LOW_CAM_RIP_RE =
  /\b(?:cam|hdcam|telesync|hdts|tsrip|dvdscr|screener|workprint|r5|lq|low[\s._-]?res|low[\s._-]?quality)\b/i;

const LOW_BITRATE_RE =
  /(?:~?\s*(?:0\.\d+|1\.[0-5])\s*mbps|\b[2-9]\d{2}\s*kbps\b)/i;

const SLATE_BITRATE_RE =
  /(?:~?\s*0\.[0-6]\d*\s*mbps|\b[1-6]\d{2}\s*kbps\b|\b\d{1,2}\s*kbps\b)/i;

const HLS_SLATE_URL_RE =
  /(?:^|[/_.-])(?:_?slate|starting[_-]?soon|offline|placeholder|standby|no[_-]?signal|not[_-]?started|coming[_-]?soon|off[_-]?air|intermission|promo[_-]?loop)(?:[/_.-]|$)/i;

const NON_STREAM_URL_RE =
  /\/(?:configure|health)(?:[/?#]|$)|^https?:\/\/(?:www\.)?google\.com(?:\/|$)|premium\.highfly\.to/i;

const SPORTS_PROMO_OR_NOTICE_RE =
  /please reinstall|token required|upgrade to (?:premium|watch)|christmas sale|tip:\s*use an external player|channels\s+may\s+be\s+down\s+before\s+the\s+event|if\s+streams\s+are\s+not\s+working.*external\s+player|not scheduled|no sources have been scheduled|visit\s+[\w.-]+\/configure/i;

const FUTURE_SLOT_MARKER_RE =
  /(?:[·|•]\s*next\s*(?:[·|•]|$)|(?:^|[·|•]\s*)next\s*[|·])/i;

const STARTING_SOON_LABEL_RE =
  /\b(?:starting\s+soon|will\s+be\s+starting\s+soon|not\s+started|coming\s+soon|standby|off[\s._-]?air)\b/i;

const EMBEDDED_TIMESTAMP_RE =
  /\((\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})\)/;

/**
 * Extracts vertical pixel height (e.g. 2160, 1080, 720, 540, 480, 360, 270) from a probed
 * HLS height, resolution badge, or stream title/label. Supports both ASCII `x` and Unicode `×`.
 */
export function detectStreamHeight(
  text: string | undefined,
  resolution?: string,
  probedHeight?: number,
): number | undefined {
  if (typeof probedHeight === 'number' && Number.isFinite(probedHeight) && probedHeight > 0) {
    return Math.round(probedHeight);
  }
  const combined = `${resolution ?? ''} ${text ?? ''}`.toLowerCase();
  if (!combined.trim()) return undefined;
  if (/\b(?:4k|2160p|uhd|3840\s*[x×]\s*2160)\b/.test(combined)) return 2160;
  if (/\b(?:1440p|2560\s*[x×]\s*1440)\b/.test(combined)) return 1440;
  if (/\b(?:1080[pi]?|fhd|1920\s*[x×]\s*1080)\b/.test(combined)) return 1080;
  if (/\b(?:720[pi]?|1280\s*[x×]\s*720)\b/.test(combined)) return 720;

  const dimMatch = combined.match(/\b(\d{3,4})\s*[x×]\s*(\d{3,4})\b/);
  if (dimMatch) {
    const h = Number.parseInt(dimMatch[2], 10);
    if (Number.isFinite(h) && h >= 180 && h <= 4320) return h;
  }

  if (/\b576[pi]?\b/.test(combined)) return 576;
  if (/\b540[pi]?\b/.test(combined)) return 540;
  if (/\b480[pi]?\b/.test(combined)) return 480;
  if (/\b360[pi]?\b/.test(combined)) return 360;
  if (/\b240[pi]?\b/.test(combined)) return 240;

  const genericP = combined.match(/\b([1-6]\d{2})[pi]\b/);
  if (genericP) {
    const h = Number.parseInt(genericP[1], 10);
    if (Number.isFinite(h) && h >= 180 && h < 720) return h;
  }

  if (/\bhd\b/.test(combined)) return 720;
  if (/\b(?:sd|lq|low[\s._-]?quality)\b/.test(combined)) return 480;
  return undefined;
}

/**
 * True when a stream is known to be below 720p (e.g. 576p/540p/480p/360p/270p/SD, probed height < 720,
 * CAM/HDTS low-quality rip, static slate bitrate < 700 kbps even if labelled 720p, or very low bitrate
 * without a confirmed >= 720p height).
 */
export function isBelow720pStream(
  text: string | undefined,
  resolution?: string,
  probedHeight?: number,
): boolean {
  const height = detectStreamHeight(text, resolution, probedHeight);
  if (height !== undefined && height < 720) return true;
  if (text && LOW_CAM_RIP_RE.test(text)) return true;
  if (text && SLATE_BITRATE_RE.test(text)) return true;
  if (height === undefined && text && LOW_BITRATE_RE.test(text)) return true;
  return false;
}

/** True when a playlist or segment URL indicates a static placeholder/slate/offline feed. */
export function isHlsSlateUrl(url: string | undefined): boolean {
  if (!url) return false;
  return HLS_SLATE_URL_RE.test(url);
}

/**
 * True when a sports stream entry is a promo, install/upgrade notice, health page, slate URL,
 * wrong-sport PPV slot, or future/unstarted "Next" slot during a live event.
 */
export function isSportsPlaceholderOrNonStream(opts: {
  url?: string;
  name?: string;
  title?: string;
  description?: string;
  matchStatus?: string;
  sport?: string;
  nowMs?: number;
}): boolean {
  const url = opts.url?.trim() ?? '';
  if (url && (NON_STREAM_URL_RE.test(url) || isHlsSlateUrl(url))) {
    return true;
  }

  const text = [opts.name, opts.title, opts.description].filter(Boolean).join(' · ');
  if (!text) return false;

  if (SPORTS_PROMO_OR_NOTICE_RE.test(text)) return true;

  if (opts.sport && opts.sport !== 'soccer' && /\bsoccer\s+ppv\b/i.test(text)) {
    return true;
  }

  if (opts.matchStatus === 'live') {
    if (FUTURE_SLOT_MARKER_RE.test(text)) return true;
    if (STARTING_SOON_LABEL_RE.test(text)) return true;
    const tsMatch = text.match(EMBEDDED_TIMESTAMP_RE);
    if (tsMatch) {
      const ts = Date.parse(`${tsMatch[1]}T${tsMatch[2]}Z`);
      const nowMs = opts.nowMs ?? Date.now();
      if (Number.isFinite(ts) && ts - nowMs > 90 * 60 * 1000) {
        return true;
      }
    }
  }

  return false;
}

const VOD_TITLE_STOP_WORDS = new Set([
  'the', 'a', 'an', 'of', 'and', 'in', 'to', 'for', 'at', 'by', 'on',
]);

const VOD_TECH_TOKENS = new Set([
  '2160p', '1440p', '1080p', '1080i', '720p', '576p', '540p', '480p', '360p', '240p',
  '4k', 'uhd', 'fhd', 'hd', 'sd', 'hdr', 'hdr10', 'hdr10plus', 'dv', 'dovi', 'dolby', 'vision', 'sdr',
  '10bit', '8bit', 'web', 'dl', 'webdl', 'webrip', 'bluray', 'bdrip', 'brrip', 'remux', 'hdtv',
  'dvdrip', 'hdrip', 'cam', 'hdcam', 'ts', 'hdts', 'tc', 'telesync', 'scr', 'dvdscr',
  'avc', 'hevc', 'x264', 'x265', 'h264', 'h265', 'av1', 'xvid', 'mpeg2',
  'aac', 'ac3', 'eac3', 'dd', 'ddp', 'dd5', 'ddp5', 'dts', 'dtshd', 'atmos', 'truehd', 'flac', 'mp3', 'opus', 'pcm',
  'multi', 'dual', 'audio', 'dub', 'dubbed', 'sub', 'subs', 'subbed',
  'mkv', 'mp4', 'avi', 'mov', 'm4v', 'webm', 'clean', 'proper', 'repack', 'extended', 'unrated', 'imax',
  'english', 'eng', 'hindi', 'tamil', 'telugu', 'spanish', 'french', 'german', 'italian', 'portuguese',
  'russian', 'japanese', 'korean', 'chinese', 'plaviohd', 'torrentio', 'comet', 'meteor', 'pikashow', 'hdhub4u', 'movies4u',
  'direct', 'stream', 'source', 'proxy', 'debrid', 'link', 'video', 'movie', 'series', 'episode', 'season', 'watch', 'play', 'cdn', 'server',
]);

const VOD_BONUS_OR_FEATURETTE_RE =
  /\b(?:special\s+look|world\s+premiere|behind\s+the\s+scenes|making\s+of|featurette|official\s+trailer|teaser\s+trailer|sneak\s+peek)\b/i;

const FAKE_TORRENT_TRAP_RE = /\breadme\.(?:mkv|mp4|avi|mov|txt)\b/i;

const ROMAN_NUMERAL_MAP: Record<string, string> = {
  ii: '2',
  iii: '3',
  iv: '4',
  v: '5',
  vi: '6',
  vii: '7',
  viii: '8',
  ix: '9',
  x: '10',
};

function normalizeVodToken(token: string): string {
  const lower = token.toLowerCase();
  return ROMAN_NUMERAL_MAP[lower] ?? lower;
}

function tokenizeVodWords(raw: string): string[] {
  const normalized = raw
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/['’`´]/g, '')
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
  if (!normalized) return [];
  const rawTokens = normalized.split(/\s+/).filter(Boolean);
  if (rawTokens.length > 1 && (rawTokens[0] === 'the' || rawTokens[0] === 'a' || rawTokens[0] === 'an')) {
    rawTokens.shift();
  }
  return rawTokens.map(normalizeVodToken);
}

function extractDeclaredVodTitle(streamText: string): string {
  const text = (streamText || '').replace(/\r?\n/g, ' ').trim();
  if (!text) return '';

  // 1) AIOStreams-style formatted label with movie clapper emoji `🎬`
  const clapperIdx = text.indexOf('🎬');
  if (clapperIdx >= 0) {
    let slice = text.slice(clapperIdx + '🎬'.length).trim();
    slice = slice.split(/[|🎥🎞🎧🔊🌐📦⏱🌱🔍]/u)[0]?.trim() ?? slice;
    slice = slice.replace(/\(\s*(?:19[2-9]\d|20[0-3]\d)\s*\).*$/u, '').trim();
    slice = slice.replace(/\s+\b(?:19[2-9]\d|20[0-3]\d)\b.*$/u, '').trim();
    slice = slice.replace(/\.(?:mkv|mp4|avi|mov|m4v|webm)\b.*$/i, '').trim();
    if (slice) return slice;
  }

  // 2) Generic release / addon line: strip provider badges, then stop at year, resolution, or SxxEyy
  let candidate = text
    .replace(/^\[[^\]]+\]\s*/g, '')
    .replace(/^(?:torrentio|comet|meteor|plaviohd|mediafusion|stremthru|jackettio)\b[^·|]*[·|]\s*/i, '')
    .replace(/^[^·|]{1,36}⚡\s*[·|]\s*/u, '')
    .trim();

  candidate = candidate.split(/[|]/)[0]?.trim() ?? candidate;
  const cutMatch = candidate.match(
    /\s*(?:\(\s*(?:19[2-9]\d|20[0-3]\d)\s*\)|(?<![a-z0-9])(?:19[2-9]\d|20[0-3]\d)(?![a-z0-9])|\b(?:2160p|1440p|1080[pi]?|720[pi]?|480p|4k|uhd)\b|\bS\d{1,2}\s*E\d{1,3}\b|\b(?:web-?dl|webrip|blu-?ray|remux|hdtv|hdcam|telesync)\b)/i,
  );
  if (cutMatch && cutMatch.index !== undefined && cutMatch.index > 0) {
    candidate = candidate.slice(0, cutMatch.index).trim();
  }
  candidate = candidate.replace(/\.(?:mkv|mp4|avi|mov|m4v|webm)\b.*$/i, '').trim();
  return candidate;
}

function vodTokensMatch(a: string, b: string): boolean {
  if (a === b) return true;
  // Handle possessive/plural splits such as "Howl's" ("howls") vs "Howl.s" ("howl")
  if (a.length >= 3 && b.length >= 3 && (`${a}s` === b || `${b}s` === a)) {
    return true;
  }
  return false;
}

function isOrderedSubsequence(needle: string[], haystack: string[]): boolean {
  let hIdx = 0;
  for (const word of needle) {
    let found = false;
    while (hIdx < haystack.length) {
      if (vodTokensMatch(haystack[hIdx], word)) {
        found = true;
        hIdx++;
        break;
      }
      hIdx++;
    }
    if (!found) return false;
  }
  return true;
}

/**
 * Returns true when a VOD stream's declared title/year clearly refers to a different
 * movie/show or bonus featurette (e.g. "Doomsday Avengers (2026)" returned for "Avengers: Doomsday").
 * Returns false for unlabeled streams so valid direct/debrid streams are never dropped unfairly.
 */
export function isMismatchedVodStreamTitle(
  streamText: string,
  expectedTitle: string,
  expectedYear?: string | number,
): boolean {
  const expectedClean = (expectedTitle || '').trim();
  if (!expectedClean || !streamText) return false;

  // Reject known fake torrent trap payloads (e.g. `readme/readme.mkv`)
  if (FAKE_TORRENT_TRAP_RE.test(streamText)) return true;

  const expectedWordsAll = tokenizeVodWords(expectedClean);
  const expectedSig = expectedWordsAll.filter(
    (w) => w.length >= 2 && !VOD_TITLE_STOP_WORDS.has(w),
  );
  if (expectedSig.length === 0) return false;

  const rawCandidate = extractDeclaredVodTitle(streamText);
  if (!rawCandidate) return false;

  // Strip trailing/embedded technical tokens from the extracted candidate
  const candidateTokens = tokenizeVodWords(rawCandidate).filter(
    (t) => t && !VOD_TECH_TOKENS.has(t),
  );
  const candidateCompact = candidateTokens.join('');
  if (candidateCompact.length < 2) return false;

  // Bonus / featurette / trailer / world premiere filter (unless expected title itself is one)
  if (
    VOD_BONUS_OR_FEATURETTE_RE.test(rawCandidate) &&
    !VOD_BONUS_OR_FEATURETTE_RE.test(expectedClean)
  ) {
    return true;
  }

  // Year mismatch check (only when caller supplies expectedYear, e.g. for movies)
  if (expectedYear !== undefined && expectedYear !== null && String(expectedYear).trim() !== '') {
    const expYearMatch = String(expectedYear).match(/(19[2-9]\d|20[0-3]\d)/);
    if (expYearMatch) {
      const expY = Number(expYearMatch[1]);
      // Inspect the title line/header (not file size or URL hashes) for explicit release years
      const yearScope = streamText.includes('🎬')
        ? streamText.slice(streamText.indexOf('🎬')).split(/[🎥🎞🎧🔊🌐📦⏱🌱🔍]/u)[0] ?? streamText
        : streamText.split(/[|📦⏱]/u)[0] ?? streamText;
      const foundYears = [...yearScope.matchAll(/(?<!\d)(19[2-9]\d|20[0-3]\d)(?!\d)/g)]
        .map((m) => Number(m[1]))
        .filter((y) => y !== 2160 && y !== 1080);
      if (foundYears.length > 0 && !foundYears.some((y) => Math.abs(y - expY) <= 1)) {
        return true;
      }
    }
  }

  // Ordered subsequence check on significant words
  const candidateSig = candidateTokens.filter((w) => w.length >= 2 && !VOD_TITLE_STOP_WORDS.has(w));
  if (candidateSig.length === 0) return false;

  if (isOrderedSubsequence(expectedSig, candidateSig)) {
    return false;
  }

  // Compact substring fallback for hyphenated/concatenated spellings (e.g. "SpiderMan" vs "Spider-Man")
  const expectedCompact = expectedSig.join('');
  if (expectedCompact.length >= 4 && candidateCompact.includes(expectedCompact)) {
    return false;
  }

  return true;
}

export interface ProfileAddonLike {
  id: string;
  name: string;
  manifestUrl: string;
  enabled: boolean;
  kind?: string;
  manifest?: {
    resources?: Array<string | { name: string }>;
  };
}

const SUBTITLE_ONLY_ADDON_RE = /subsense|subdl|subsource|opensub|subtitle|podnapisi|addic7ed/i;
const CATALOG_ONLY_HOST_RE = /v3-cinemeta\.strem\.io|aiometadata\.|addon-marvel\.gonp\.deno\.net/i;
const PLACEHOLDER_ADDON_HOST_RE = /(?:^|\/\/)(?:plavio\.example\.com|example\.com)(?:\/|$)/i;

function addonResourceNames(addon: ProfileAddonLike): string[] | null {
  const res = addon.manifest?.resources;
  if (!Array.isArray(res) || res.length === 0) return null;
  return res.map((r) => (typeof r === 'string' ? r : r.name).toLowerCase());
}

function normalizeAddonKey(url: string): string {
  return (url || '')
    .trim()
    .replace(/^stremio:\/\//i, 'https://')
    .replace(/\/+$/, '')
    .toLowerCase();
}

export function isVodStreamAddon(addon: ProfileAddonLike): boolean {
  if (!addon.enabled || !addon.manifestUrl?.trim()) return false;
  if (addon.kind === 'sports') return false;
  if (PLACEHOLDER_ADDON_HOST_RE.test(addon.manifestUrl)) return false;
  const resources = addonResourceNames(addon);
  if (resources) {
    return resources.includes('stream');
  }
  if (CATALOG_ONLY_HOST_RE.test(addon.manifestUrl)) return false;
  if (SUBTITLE_ONLY_ADDON_RE.test(`${addon.name} ${addon.manifestUrl}`)) return false;
  return true;
}

export function isVodSubtitleAddon(addon: ProfileAddonLike): boolean {
  if (!addon.enabled || !addon.manifestUrl?.trim()) return false;
  if (addon.kind === 'sports') return false;
  if (PLACEHOLDER_ADDON_HOST_RE.test(addon.manifestUrl)) return false;
  const resources = addonResourceNames(addon);
  if (resources) {
    return resources.includes('subtitles');
  }
  return SUBTITLE_ONLY_ADDON_RE.test(`${addon.name} ${addon.manifestUrl}`);
}

export function hasEnabledVodStreamAddon(addons: readonly ProfileAddonLike[] | undefined | null): boolean {
  return (addons ?? []).some(isVodStreamAddon);
}

/**
 * Ensures secondary / Kids profiles that only contain default catalog-only addons (e.g. Cinemeta
 * plus disabled placeholders) automatically inherit enabled non-sports VOD stream & subtitle addons
 * from the primary profile so movies and shows actually pull streams and subtitles.
 */
export function inheritMissingProfileAddons<T extends ProfileAddonLike>(
  activeAddons: readonly T[] | undefined | null,
  donorAddons: readonly T[] | undefined | null,
): T[] {
  const base = (activeAddons ?? []).map((a) => ({ ...a }));
  const donors = donorAddons ?? [];
  if (donors.length === 0) return base;

  const needStreams = !hasEnabledVodStreamAddon(base);
  const needSubtitles = !base.some(isVodSubtitleAddon);
  if (!needStreams && !needSubtitles) return base;

  const existingByUrl = new Set(base.map((a) => normalizeAddonKey(a.manifestUrl)));
  const inherited: T[] = [];

  for (const donor of donors) {
    if (!donor.enabled || !donor.manifestUrl?.trim() || donor.kind === 'sports') continue;
    if (PLACEHOLDER_ADDON_HOST_RE.test(donor.manifestUrl)) continue;
    const providesStream = needStreams && isVodStreamAddon(donor);
    const providesSub = needSubtitles && isVodSubtitleAddon(donor);
    if (!providesStream && !providesSub) continue;

    const key = normalizeAddonKey(donor.manifestUrl);
    if (existingByUrl.has(key)) continue;
    existingByUrl.add(key);
    inherited.push({ ...donor });
  }

  return inherited.length > 0 ? [...base, ...inherited] : base;
}

const ANIME_ID_PREFIX_RE = /^(?:kitsu|mal|anilist|anidb):/i;
const ANIME_RELEASE_GROUP_RE =
  /\[(?:subsplease|erai-raws|judas|ember|thora|horriblesubs|mtbb|commie|tsundere-raws|asw|golumpa|bakedfish|coalgirls|doki|fff|kawaiika-raws|reinforce)\]/i;

/**
 * Detects whether a title is anime (Japanese animation, explicit Anime genre, anime DB ID prefix,
 * or animated release from known anime fansub/BD groups) without falsely flagging Western animation.
 */
export function isAnimeContent(opts: {
  originalLanguage?: string | null;
  genres?: readonly string[] | null;
  mediaId?: string | null;
  streamText?: string | null;
}): boolean {
  const id = (opts.mediaId ?? '').trim();
  if (id && ANIME_ID_PREFIX_RE.test(id)) return true;

  const genres = (opts.genres ?? []).map((g) => g.trim().toLowerCase());
  if (genres.includes('anime')) return true;

  const lang = (opts.originalLanguage ?? '').trim().toLowerCase();
  const isJapanese = lang === 'ja' || lang === 'jpn' || lang === 'japanese';
  const isAnimation = genres.includes('animation');
  if (isJapanese && isAnimation) return true;

  const text = (opts.streamText ?? '').trim();
  if (text && ANIME_RELEASE_GROUP_RE.test(text) && (isAnimation || isJapanese || genres.length === 0)) {
    return true;
  }
  return false;
}

export function matchesAnimeSubtitleSource(
  track: { label?: string | null; addonName?: string | null },
  source: string | undefined | null,
): boolean {
  const s = (source ?? 'animetosho').trim().toLowerCase();
  if (!s || s === 'embedded') return false;
  const hay = `${track.label ?? ''} ${track.addonName ?? ''}`;
  switch (s) {
    case 'animetosho':
      return /\banimetosho\b/i.test(hay);
    case 'subsense':
      return /\bsubsense\b/i.test(hay);
    case 'subdl':
      return /\bsubdl\b/i.test(hay);
    case 'opensubtitles':
      return /\bopensubtitles\b/i.test(hay);
    default:
      return hay.toLowerCase().includes(s);
  }
}

/**
 * Re-orders preferred-language external subtitles for anime playback so tracks from the user's
 * chosen anime source (e.g. AnimeTosho) rank first, preferring full dialogue over forced Signs/Songs.
 */
export function orderExternalSubtitlesForAnime<
  T extends { label?: string; addonName?: string; isForced?: boolean; matchedRelease?: boolean; syncScore?: number },
>(subs: readonly T[], source: string | undefined | null): T[] {
  const s = (source ?? 'animetosho').trim().toLowerCase();
  if (!s || s === 'embedded') return [...subs];
  const forcedLabelRe = /\b(forced|signs\s*(?:&|and|\/)?\s*songs|signs\s+only|songs\s+only)\b/i;
  return [...subs].sort((a, b) => {
    const aForced = Boolean(a.isForced) || forcedLabelRe.test(a.label ?? '');
    const bForced = Boolean(b.isForced) || forcedLabelRe.test(b.label ?? '');
    if (aForced !== bForced) return aForced ? 1 : -1;

    const aSrc = matchesAnimeSubtitleSource(a, s) ? 0 : 1;
    const bSrc = matchesAnimeSubtitleSource(b, s) ? 0 : 1;
    if (aSrc !== bSrc) return aSrc - bSrc;

    // Secondary preference inside SubSense: AnimeTosho -> SubDL -> rest
    const aAt = /\banimetosho\b/i.test(`${a.label ?? ''} ${a.addonName ?? ''}`) ? 0 : 1;
    const bAt = /\banimetosho\b/i.test(`${b.label ?? ''} ${b.addonName ?? ''}`) ? 0 : 1;
    if (aAt !== bAt) return aAt - bAt;

    return (b.syncScore ?? 0) - (a.syncScore ?? 0);
  });
}

export interface SeriesOutroTriggerResult {
  validOutro: boolean;
  triggerSec: number;
  outroEndSec: number;
  fallbackWindowSec: number;
}

/**
 * Computes the exact playback timestamp (seconds) where Up Next / Skip Credits should appear
 * for a TV episode — accounting for rip-cut drift, single-submission IntroDB over-estimates
 * (e.g. bulk 40s entries on 30s animated credits), sibling-learned duration, and duration fallbacks.
 */
export function computeSeriesCreditsTiming(opts: {
  durationSec: number;
  outro?: { startSec: number; endSec: number; confidence?: number; submissionCount?: number } | null;
  hasPostCredits?: boolean;
  estimatedOutroDurationSec?: number | null;
}): SeriesOutroTriggerResult {
  const durSec = opts.durationSec;
  const maxSeriesOutro = durSec > 0 && durSec <= 32 * 60 ? 150 : 240;
  const minSeriesFrac = durSec > 0 && durSec <= 32 * 60 ? 0.82 : 0.8;
  const outro = opts.outro;
  const validOutro =
    outro != null &&
    durSec > 0 &&
    (outro.confidence === undefined || outro.confidence >= 0.6) &&
    outro.endSec - outro.startSec >= 5 &&
    outro.endSec - outro.startSec <= maxSeriesOutro &&
    outro.startSec >= durSec * minSeriesFrac;

  const learnedRaw =
    typeof opts.estimatedOutroDurationSec === 'number' &&
    opts.estimatedOutroDurationSec >= 18 &&
    opts.estimatedOutroDurationSec <= 120
      ? opts.estimatedOutroDurationSec
      : null;
  const learnedSafe =
    learnedRaw !== null
      ? Math.max(20, Math.min(90, learnedRaw > 30 ? learnedRaw - 8 : learnedRaw - 3))
      : null;
  const fallbackWindowSec =
    learnedSafe ?? (durSec <= 32 * 60 ? 30 : durSec <= 55 * 60 ? 42 : 55);

  if (!validOutro || !outro) {
    return {
      validOutro: false,
      triggerSec: Math.max(30, durSec - fallbackWindowSec),
      outroEndSec: durSec,
      fallbackWindowSec,
    };
  }

  const outroDur = outro.endSec - outro.startSec;
  const endDiff = durSec - outro.endSec;
  const shouldEndAnchor =
    !opts.hasPostCredits && ((endDiff >= 3 && endDiff <= 45) || (endDiff <= -3 && endDiff >= -120));
  let baseStart = shouldEndAnchor
    ? Math.min(durSec - 10, Math.max(durSec * minSeriesFrac, durSec - outroDur))
    : outro.startSec;
  const outroEndSec = shouldEndAnchor ? durSec : outro.endSec;

  // Apply a credits entry buffer so Up Next slides in right after credits begin instead of over the last line:
  // - Single uncorroborated IntroDB submissions (often bulk 40s guesses on 30s credits): +8s (or +3s if outro <= 28s)
  // - Corroborated (submissionCount >= 2) submissions: +3s gentle cut-in buffer
  const subCount = outro.submissionCount ?? 1;
  const leadInSec = subCount <= 1 ? (outroDur > 28 ? 8 : 3) : 3;
  const maxAllowedStart = Math.max(baseStart, outroEndSec - Math.min(18, outroDur * 0.6));
  baseStart = Math.min(maxAllowedStart, baseStart + leadInSec);

  return {
    validOutro: true,
    triggerSec: baseStart,
    outroEndSec,
    fallbackWindowSec,
  };
}
