import type { PlaybackSettings, ResolvedStream } from './types.js';

export const SUPPORTED_AUDIO_LANGUAGES = [
  'English',
  'Spanish',
  'French',
  'German',
  'Italian',
  'Portuguese',
  'Japanese',
  'Korean',
  'Hindi',
  'Russian',
  'Polish',
  'Dutch',
  'Turkish',
  'Arabic',
  'Chinese',
  'Ukrainian',
  'Original',
] as const;

const LOCALE_LANGUAGE_MAP: Record<string, string> = {
  en: 'English',
  es: 'Spanish',
  fr: 'French',
  de: 'German',
  it: 'Italian',
  pt: 'Portuguese',
  ja: 'Japanese',
  ko: 'Korean',
  hi: 'Hindi',
  ru: 'Russian',
  pl: 'Polish',
  nl: 'Dutch',
  tr: 'Turkish',
  ar: 'Arabic',
  zh: 'Chinese',
  uk: 'Ukrainian',
};

const LANGUAGE_PATTERNS: Array<{ name: string; pattern: RegExp }> = [
  {
    name: 'English',
    pattern:
      /(?:\uD83C\uDDFA\uD83C\uDDF8|\uD83C\uDDEC\uD83C\uDDE7|\uD83C\uDDE6\uD83C\uDDFA|\uD83C\uDDE8\uD83C\uDDE6|\uD83C\uDDF3\uD83C\uDDFF|\uD83C\uDDEE\uD83C\uDDEA|\b(?:english|eng)\b|[\[\(\|]\s*(?:EN|ENG|US|UK)\s*[\]\)\|])/i,
  },
  {
    name: 'Multi',
    pattern: /(?:\uD83C\uDF10|\b(?:multi(?:[\s._-]?audio|lang|subs?)?|dual[\s._-]?audio|dual)\b)/i,
  },
  {
    name: 'Spanish',
    pattern:
      /(?:\uD83C\uDDEA\uD83C\uDDF8|\uD83C\uDDF2\uD83C\uDDFD|\uD83C\uDDE6\uD83C\uDDF7|\uD83C\uDDE8\uD83C\uDDF4|\uD83C\uDDE8\uD83C\uDDF1|\uD83C\uDDF5\uD83C\uDDEA|\b(?:spanish|espanol|espa[nñ]ol|castellano|latino|spa|esp)\b|[\[\(\|]\s*(?:ES|ESP|LAT)\s*[\]\)\|])/i,
  },
  {
    name: 'French',
    pattern:
      /(?:\uD83C\uDDEB\uD83C\uDDF7|\uD83C\uDDE7\uD83C\uDDEA|\b(?:french|fran[cç]ais|truefrench|vff|vfq|vostfr|vf2|fre|fra)\b|[\[\(\|]\s*(?:FR|VF)\s*[\]\)\|])/i,
  },
  {
    name: 'German',
    pattern: /(?:\uD83C\uDDE9\uD83C\uDDEA|\uD83C\uDDE6\uD83C\uDDF9|\b(?:german|deutsch|ger|deu)\b|[\[\(\|]\s*DE\s*[\]\)\|])/i,
  },
  {
    name: 'Italian',
    pattern: /(?:\uD83C\uDDEE\uD83C\uDDF9|\b(?:italian|italiano|ita)\b|[\[\(\|]\s*IT\s*[\]\)\|])/i,
  },
  {
    name: 'Portuguese',
    pattern:
      /(?:\uD83C\uDDF5\uD83C\uDDF9|\uD83C\uDDE7\uD83C\uDDF7|\b(?:portuguese|portugu[eê]s|dublado|dual[\s._-]?pt|pt[\s._-]?br|por|bra)\b|[\[\(\|]\s*(?:PT|BR)\s*[\]\)\|])/i,
  },
  {
    name: 'Russian',
    pattern: /(?:\uD83C\uDDF7\uD83C\uDDFA|\b(?:russian|rus|ru[\s._-]?dub)\b|\u0434\u0443\u0431\u043B\u044F\u0436|[\[\(\|]\s*RU\s*[\]\)\|])/i,
  },
  {
    name: 'Hindi',
    pattern: /(?:\uD83C\uDDEE\uD83C\uDDF3|\b(?:hindi|hin|tamil|telugu|malayalam|kannada|punjabi|bengali)\b)/i,
  },
  {
    name: 'Japanese',
    pattern: /(?:\uD83C\uDDEF\uD83C\uDDF5|\b(?:japanese|jpn|jap)\b|[\[\(\|]\s*JA\s*[\]\)\|])/i,
  },
  {
    name: 'Korean',
    pattern: /(?:\uD83C\uDDF0\uD83C\uDDF7|\b(?:korean|kor)\b|[\[\(\|]\s*KO\s*[\]\)\|])/i,
  },
  {
    name: 'Chinese',
    pattern: /(?:\uD83C\uDDE8\uD83C\uDDF3|\uD83C\uDDF9\uD83C\uDDFC|\uD83C\uDDED\uD83C\uDDF0|\b(?:chinese|mandarin|cantonese|chi|zho|chs|cht)\b)/i,
  },
  {
    name: 'Polish',
    pattern: /(?:\uD83C\uDDF5\uD83C\uDDF1|\b(?:polish|polski|lektor|pldub|pol)\b|[\[\(\|]\s*PL\s*[\]\)\|])/i,
  },
  {
    name: 'Dutch',
    pattern: /(?:\uD83C\uDDF3\uD83C\uDDF1|\b(?:dutch|nederlands|nld|dut)\b|[\[\(\|]\s*NL\s*[\]\)\|])/i,
  },
  {
    name: 'Turkish',
    pattern: /(?:\uD83C\uDDF9\uD83C\uDDF7|\b(?:turkish|t[uü]rk[cç]e|tur)\b|[\[\(\|]\s*TR\s*[\]\)\|])/i,
  },
  {
    name: 'Arabic',
    pattern: /(?:\uD83C\uDDF8\uD83C\uDDE6|\uD83C\uDDEA\uD83C\uDDEC|\uD83C\uDDE6\uD83C\uDDEA|\b(?:arabic|ara)\b|[\[\(\|]\s*AR\s*[\]\)\|])/i,
  },
  {
    name: 'Ukrainian',
    pattern: /(?:\uD83C\uDDFA\uD83C\uDDE6|\b(?:ukrainian|ukr)\b|[\[\(\|]\s*UK\s*[\]\)\|])/i,
  },
];

/**
 * Detects audio languages from flag emojis, bracketed country/language codes, and release tags.
 */
export function detectStreamLanguages(text: string): string[] {
  if (!text) return [];
  const found: string[] = [];
  for (const entry of LANGUAGE_PATTERNS) {
    if (entry.pattern.test(text)) {
      found.push(entry.name);
    }
  }
  return found;
}

/**
 * Resolves a stored audio language preference (including `'device'` / `'system'`) to a canonical language name.
 */
export function resolvePreferredLanguage(setting?: string, deviceLocale?: string): string {
  const trimmed = (setting ?? '').trim();
  if (!trimmed || trimmed.toLowerCase() === 'device' || trimmed.toLowerCase() === 'system') {
    const code = (deviceLocale ?? 'en').trim().toLowerCase().split(/[-_]/)[0];
    return LOCALE_LANGUAGE_MAP[code] ?? 'English';
  }
  const byCode = LOCALE_LANGUAGE_MAP[trimmed.toLowerCase()];
  if (byCode) return byCode;
  const matched = SUPPORTED_AUDIO_LANGUAGES.find(
    (l) => l.toLowerCase() === trimmed.toLowerCase(),
  );
  return matched ?? trimmed;
}

/**
 * Returns normalized detected audio languages for a resolved stream.
 */
export function getStreamLanguages(
  stream: Pick<ResolvedStream, 'languages' | 'badges' | 'rawTitle' | 'cleanTitle' | 'subtitle'>,
): string[] {
  const set = new Set<string>(stream.languages ?? []);
  if (stream.badges?.language) {
    for (const part of stream.badges.language.split(/[/,|]/)) {
      const clean = part.trim();
      if (clean) set.add(clean);
    }
  }
  const detected = detectStreamLanguages(
    `${stream.rawTitle} ${stream.cleanTitle} ${stream.subtitle ?? ''}`,
  );
  for (const lang of detected) set.add(lang);
  return [...set];
}

export interface BrowserCodecCapabilities {
  eac3?: boolean;
  ac3?: boolean;
  aac?: boolean;
  hevc?: boolean;
}

/**
 * Detects audio codec tags commonly present in Stremio / Debrid release names.
 */
export function detectAudioTag(text: string): string | undefined {
  if (/\batmos\b/i.test(text)) return 'Atmos';
  if (/\btruehd\b|\btrue-hd\b/i.test(text)) return 'TrueHD';
  if (/\bdts-?hd\b|\bdts:x\b|\bdtshd\b/i.test(text)) return 'DTS-HD';
  if (/\bdts\b/i.test(text)) return 'DTS';
  if (/\b(e-?ac-?3|eac3|ddp|dd\+|dolby\s*digital\s*plus)\b/i.test(text)) return 'EAC3';
  if (/\b(ac-?3|ac3|dd5\.1|dd2\.0|dolby\s*digital)\b/i.test(text)) return 'AC3';
  if (/\bflac\b/i.test(text)) return 'FLAC';
  if (/\bopus\b/i.test(text)) return 'Opus';
  if (/\baac\b/i.test(text)) return 'AAC';
  if (/\bmp3\b/i.test(text)) return 'MP3';
  return undefined;
}

/**
 * Extracts human-readable file size strings like "4.2 GB" or "850 MB" from stream metadata.
 */
export function extractFileSize(text: string): string | undefined {
  const m = text.match(/\b(\d+(?:\.\d+)?)\s*(TB|GB|MB)\b/i);
  if (!m) return undefined;
  return `${m[1]} ${m[2].toUpperCase()}`;
}

/**
 * Determines whether a stream is expected to play audio reliably in standard desktop/mobile browsers.
 */
export function isBrowserAudioSafe(
  stream: Pick<
    ResolvedStream,
    'rawTitle' | 'cleanTitle' | 'subtitle' | 'url' | 'webCompatible' | 'audioTag' | 'webAudioSafe'
  >,
  caps?: BrowserCodecCapabilities,
): boolean {
  const haystack = `${stream.rawTitle} ${stream.cleanTitle} ${stream.subtitle ?? ''} ${stream.url ?? ''}`;
  const lower = haystack.toLowerCase();
  const tag = stream.audioTag ?? detectAudioTag(haystack);

  if (/\b(dts|dts-hd|truehd|atmos|flac)\b/i.test(tag ?? '') || /\.(mkv|avi)(\?|$)/i.test(lower)) {
    return false;
  }

  if (tag === 'EAC3' && !caps?.eac3) return false;
  if (tag === 'AC3' && !caps?.ac3) return false;

  if (tag === 'AAC' || tag === 'Opus' || tag === 'MP3') return true;
  if (/\.m3u8(\?|$)|\.mp4(\?|$)/i.test(lower)) {
    return stream.webCompatible !== false;
  }

  if (typeof stream.webAudioSafe === 'boolean') return stream.webAudioSafe;
  return stream.webCompatible !== false;
}

function getResolutionRank(res?: string): number {
  const lower = (res ?? '').toLowerCase();
  if (lower.includes('4k') || lower.includes('2160')) return 4;
  if (lower.includes('1080')) return 3;
  if (lower.includes('720')) return 2;
  if (lower.includes('480') || lower.includes('sd')) return 1;
  return 0;
}

/**
 * Parses file size strings like "45.2 GB", "1.4 TB", or "850 MB" into gigabytes.
 */
export function parseFileSizeGB(text: string): number {
  const m = text.match(/\b(\d+(?:\.\d+)?)\s*(TB|GB|MB)\b/i);
  if (!m) return 0;
  const val = Number(m[1]);
  if (!Number.isFinite(val) || val <= 0) return 0;
  const unit = m[2].toUpperCase();
  if (unit === 'TB') return val * 1024;
  if (unit === 'MB') return val / 1024;
  return val;
}

/**
 * Scores source quality tiers (Remux > BluRay > WEB-DL > WEBRip > DVDRip > CAM).
 */
export function detectSourceQualityRank(text: string): number {
  if (/\b(?:bdremux|remux)\b/i.test(text)) return 5;
  if (/\b(?:bluray|blu-ray|bdrip|brrip)\b/i.test(text)) return 4;
  if (/\bweb-?dl\b/i.test(text)) return 3;
  if (/\b(?:webrip|hdtv)\b/i.test(text)) return 2;
  if (/\bdvdrip\b/i.test(text)) return 1;
  if (/\b(?:cam|hdcam|telesync|hdts|\bts\b)\b/i.test(text)) return -4;
  return 0;
}

/**
 * Ranks available stream versions using strict tiered priority:
 * 1. Cached Content -> 2. Preferred Language -> 3. Highest Resolution -> 4. Quality & File Size.
 * Optional web-safe audio preference applies only when explicitly enabled.
 */
export function scoreStreamForPlayback(
  stream: ResolvedStream,
  opts: {
    onWeb: boolean;
    isIos?: boolean;
    caps?: BrowserCodecCapabilities;
    playback: PlaybackSettings;
    preferredBingeGroup?: string;
    deviceLocale?: string;
  },
): number {
  const haystack = `${stream.rawTitle} ${stream.cleanTitle} ${stream.subtitle ?? ''} ${stream.url ?? ''}`;
  const tag = stream.audioTag ?? detectAudioTag(haystack);
  let score = 0;

  // Tier 1: Cached Debrid / Direct Instant Streams
  const isExplicitUncached = /⏳|\[(?:rd|tb|ad|pm|ed)\s*(?:download|-)\]|uncached/i.test(haystack);
  if (opts.playback.preferCachedDebrid !== false) {
    if (stream.isDebridCached && !isExplicitUncached) {
      score += 10_000;
    } else if (stream.url && /^https?:\/\//i.test(stream.url) && !isExplicitUncached) {
      score += 8_500;
    }
  } else if (stream.url && /^https?:\/\//i.test(stream.url)) {
    score += 50;
  }

  // Tier 2: Preferred Language (Device Language by default)
  const targetLang = resolvePreferredLanguage(opts.playback.preferredAudioLang, opts.deviceLocale);
  if (targetLang !== 'Original') {
    const streamLangs = getStreamLanguages(stream);
    const hasExactLang = streamLangs.some(
      (l) => l.toLowerCase() === targetLang.toLowerCase(),
    );
    const hasMulti = streamLangs.some((l) => l.toLowerCase() === 'multi');

    if (hasExactLang) {
      score += 2_000 + (streamLangs.length === 1 ? 40 : 0);
    } else if (hasMulti) {
      score += targetLang === 'English' ? 1_600 : 1_200;
    } else if (streamLangs.length === 0) {
      const orderBoost = Math.max(0, 30 - (stream.originalIndex ?? 30));
      score += 1_400 + orderBoost;
    } else {
      score -= 2_000;
    }
  }

  // Tier 3: Highest Resolution (respecting optional maxQuality cap)
  const rank = getResolutionRank(stream.badges.resolution);
  const maxQuality = opts.playback.maxQuality;
  if (maxQuality === '1080p') {
    score += rank === 3 ? 1_600 : rank === 4 ? 600 : rank * 400;
  } else if (maxQuality === '720p') {
    score += rank === 2 ? 1_600 : rank > 2 ? 400 : rank * 400;
  } else {
    score += rank * 400;
  }

  // Tier 4: Quality & File Size (strictly < 400 so it never overrides a resolution tier)
  score += detectSourceQualityRank(haystack) * 18;
  const hdrUpper = (stream.badges.hdr ?? '').toUpperCase();
  if (hdrUpper === 'DV') score += 35;
  else if (hdrUpper === 'HDR10+') score += 28;
  else if (hdrUpper.includes('HDR')) score += 22;

  if (tag === 'Atmos' || tag === 'TrueHD' || tag === 'DTS-HD') score += 20;
  else if (tag === 'EAC3' || tag === 'DTS' || tag === 'FLAC') score += 12;
  else if (tag === 'AC3' || tag === 'AAC' || tag === 'Opus') score += 6;

  const sizeGB = parseFileSizeGB(stream.sizeText ?? haystack);
  if (sizeGB > 0) {
    score += Math.min(90, Math.round(Math.log2(1 + sizeGB) * 18));
  }

  // Optional opt-in override for browsers without an Audio Transmux Bridge
  if (opts.onWeb && opts.playback.preferWebSafeAudio === true) {
    const lower = haystack.toLowerCase();
    if (isBrowserAudioSafe(stream, opts.caps)) {
      score += 500;
      if (tag === 'AAC' || tag === 'Opus' || tag === 'MP3') score += 20;
      if (/\.mp4(\?|$)|\.m3u8(\?|$)/i.test(lower)) score += 15;
    } else {
      score -= 500;
    }
  }

  // iOS / iPadOS Safari AVPlayer natively supports H.264 MP4/M4V/MOV/HLS (+ AAC/AC3/EAC3),
  // but fails on MKV/AVI and plays black-screen audio-only on hev1 HEVC / DV / 10-bit / AV1 MP4s.
  // When using a native iOS external player (Outplayer, Infuse, VidHub, VLC), keep 4K DV/HDR/MKV top-ranked.
  const usingIosExternalPlayer =
    opts.playback.externalPlayer && opts.playback.externalPlayer !== 'builtin';
  if (opts.isIos && !usingIosExternalPlayer) {
    const lower = haystack.toLowerCase();
    if (/\.(mp4|m4v|mov|m3u8)(\?|$)/i.test(lower)) {
      score += 3_500;
    } else if (/\.(mkv|avi|wmv|flv|ts)(\?|$)/i.test(lower)) {
      score -= 3_500;
    }
    if (tag === 'AAC' || tag === 'AC3' || tag === 'EAC3' || tag === 'MP3') {
      score += 200;
    }
    if (/\b(x264|h\.?264|avc)\b/i.test(lower)) {
      score += 1_500;
    } else if (
      /\b(x265|h\.?265|hevc|av1|10[\s._-]?bit|dv|dovi|dolby[\s._-]?vision)\b/i.test(lower) ||
      hdrUpper === 'DV'
    ) {
      score -= 2_500;
    }
  }

  if (opts.preferredBingeGroup && stream.bingeGroup && stream.bingeGroup === opts.preferredBingeGroup) {
    score += 60;
  }

  return score;
}

/**
 * Builds an external player deep-link URI for VLC, Infuse, Outplayer, VidHub, IINA, or MPV.
 */
export function buildExternalPlayerUrl(
  player: 'vlc' | 'infuse' | 'outplayer' | 'vidhub' | 'iina' | 'mpv',
  rawUrl: string,
): string {
  switch (player) {
    case 'vlc':
      return `vlc://${rawUrl}`;
    case 'infuse':
      return `infuse://x-callback-url/play?url=${encodeURIComponent(rawUrl)}`;
    case 'outplayer':
      return `outplayer://${rawUrl}`;
    case 'vidhub':
      return `open-vidhub://x-callback-url/open?url=${encodeURIComponent(rawUrl)}`;
    case 'iina':
      return `iina://weblink?url=${encodeURIComponent(rawUrl)}`;
    case 'mpv':
      return `mpv://${rawUrl}`;
  }
}
