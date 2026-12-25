import type { ExtractedTitleBadges, TitleOptimizerConfig, OptimizedTitleResult } from './types.js';

export const DEFAULT_REMOVE_WORDS: string[] = [
  '4K',
  'UHD',
  'FHD',
  'HD',
  'SD',
  'HQ',
  'HEVC',
  'H265',
  'H264',
  'H.265',
  'H.264',
  'x265',
  'x264',
  'HDR',
  'HDR10',
  'HDR10+',
  'DV',
  'Dolby Vision',
  'Atmos',
  'REMUX',
  'WEB-DL',
  'WEBRip',
  'BluRay',
  '10bit',
  '60fps',
  '50fps',
  'VIP',
  'RAW',
];

export const DEFAULT_TITLE_OPTIMIZER_CONFIG: TitleOptimizerConfig = {
  enabled: true,
  removeWords: [...DEFAULT_REMOVE_WORDS],
  stripCountryTags: true,
  stripEmojis: true,
};

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function extractBadgesFromTitle(raw: string): ExtractedTitleBadges {
  const badges: ExtractedTitleBadges = {};

  if (/\b(2160p|4k|uhd|3840x2160)\b/i.test(raw)) {
    badges.resolution = '4K';
  } else if (/\b(1080[pi]?|fhd|1920x1080)\b/i.test(raw)) {
    badges.resolution = '1080p';
  } else if (/\b(720[pi]?|1280x720)\b/i.test(raw)) {
    badges.resolution = '720p';
  } else if (/\bhd\b/i.test(raw)) {
    badges.resolution = 'HD';
  } else if (/\b(576[pi]?|540[pi]?|480[pi]?|360[pi]?|240[pi]?|960x540|854x480|720x576|640x360|426x240|sd)\b/i.test(raw)) {
    badges.resolution = 'SD';
  }

  if (/\b(dolby\s*vision|dv)\b/i.test(raw)) {
    badges.hdr = 'DV';
  } else if (/\bhdr10\+/i.test(raw)) {
    badges.hdr = 'HDR10+';
  } else if (/\bhdr(?:10)?\b/i.test(raw)) {
    badges.hdr = 'HDR';
  }

  if (/\b(hevc|h\.?265|x265)\b/i.test(raw)) {
    badges.codec = 'HEVC';
  } else if (/\b(av1)\b/i.test(raw)) {
    badges.codec = 'AV1';
  } else if (/\b(h\.?264|x264|avc)\b/i.test(raw)) {
    badges.codec = 'H264';
  }

  const fpsMatch = raw.match(/\b(60|50|30|24)\s*fps\b/i);
  if (fpsMatch) {
    badges.fps = `${fpsMatch[1]} fps`;
  }

  const regionMatch = raw.match(/(?:\||\[|\()(EN|US|UK|CA|EU|DE|FR|ES|IT|PT|NL|BR|AU)(?:\||\]|\))/i);
  if (regionMatch) {
    badges.region = regionMatch[1].toUpperCase();
  }

  if (/\b(english|eng)\b|\|(?:EN|US|UK|CA)\||\[(?:EN|US|UK|CA)\]/i.test(raw)) {
    badges.language = 'English';
  } else if (/\b(spanish|esp|latino)\b|\|ES\||\[ES\]/i.test(raw)) {
    badges.language = 'Spanish';
  } else if (/\b(french|fre)\b|\|FR\||\[FR\]/i.test(raw)) {
    badges.language = 'French';
  } else if (/\b(german|ger)\b|\|DE\||\[DE\]/i.test(raw)) {
    badges.language = 'German';
  } else if (/\b(italian|ita)\b|\|IT\||\[IT\]/i.test(raw)) {
    badges.language = 'Italian';
  }

  return badges;
}

export function optimizeTitle(
  raw: string,
  config: TitleOptimizerConfig = DEFAULT_TITLE_OPTIMIZER_CONFIG,
): OptimizedTitleResult {
  const rawTitle = raw ?? '';
  const extractedBadges = extractBadgesFromTitle(rawTitle);

  if (!config.enabled || !rawTitle.trim()) {
    return {
      rawTitle,
      cleanTitle: rawTitle.trim(),
      extractedBadges,
    };
  }

  let cleaned = rawTitle;

  if (config.stripEmojis) {
    cleaned = cleaned.replace(/[\p{Extended_Pictographic}\uFE0F]/gu, ' ');
  }

  if (config.stripCountryTags) {
    // Strip wrapped country/language prefixes like |EN|, [US], (UK), UK:, US -
    cleaned = cleaned.replace(
      /(?:^|\s)([|\[({]\s*[A-Z]{2,3}\s*[|\])}])(?=\s|$)/g,
      ' ',
    );
    cleaned = cleaned.replace(/^\s*(?:US|UK|CA|EU|EN|DE|FR|ES|IT|PT|NL)\s*[:-]\s*/i, '');
  }

  if (config.removeWords.length > 0) {
    // Sort longest first so multi-word/compound tokens like "HDR10+" or "Dolby Vision" match before "HDR"
    const sorted = [...config.removeWords]
      .map((w) => w.trim())
      .filter(Boolean)
      .sort((a, b) => b.length - a.length);

    for (const word of sorted) {
      const escaped = escapeRegExp(word).replace(/\\\s+/g, '\\s+');
      // Match wrapped tokens like [4K], (HD), |HEVC|, {UHD}
      const wrappedRegex = new RegExp(
        `[\\[({|]\\s*${escaped}\\s*[\\])}|]`,
        'gi',
      );
      cleaned = cleaned.replace(wrappedRegex, ' ');

      // Match standalone tokens bounded by start/end, whitespace, punctuation or pipes
      const standaloneRegex = new RegExp(
        `(^|[\\s|\\-/•_.,:;\\[\\]()])${escaped}(?=$|[\\s|\\-/•_.,:;\\[\\]()])`,
        'gi',
      );
      cleaned = cleaned.replace(standaloneRegex, '$1');
    }
  }

  // Clean empty brackets and orphaned separators
  cleaned = cleaned
    .replace(/\[\s*\]|\(\s*\)|\{\s*\}/g, ' ')
    .replace(/(?:\s*[|•]+\s*){2,}/g, ' | ')
    .replace(/^[\s|•\-:/]+|[\s|•\-:/]+$/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();

  // If stripping everything left an empty string, preserve the original trimmed title
  if (!cleaned) {
    cleaned = rawTitle.trim();
  }

  return {
    rawTitle,
    cleanTitle: cleaned,
    extractedBadges,
  };
}

const MEDIA_TYPE_LABELS: Record<string, string> = {
  movie: 'Movie',
  series: 'TV Series',
  tv: 'TV',
  channel: 'Live TV',
  sports: 'Sports',
};

/**
 * Formats raw Stremio / TMDB media types into properly punctuated display labels.
 */
export function formatMediaTypeLabel(type?: string): string {
  const trimmed = (type ?? '').trim();
  if (!trimmed) return 'Title';
  const mapped = MEDIA_TYPE_LABELS[trimmed.toLowerCase()];
  if (mapped) return mapped;
  return trimmed.replace(/\b\w/g, (c) => c.toUpperCase());
}
