/**
 * Language-aware labels for audio & subtitle tracks.
 *
 * Player backends report tracks as free-form strings like
 * "eng · Dolby Digital 5.1", "English SDH", "SPA [Forced]", "Japanese (Commentary)".
 * The helpers below normalize those into a language name, a short code, native name,
 * and quality badges so the player drawer can group and label them consistently.
 */

export interface LanguageMeta {
  name: string;
  nativeName: string;
  code: string;
  emoji: string;
}

const LANGUAGES: Record<string, LanguageMeta> = {
  en: { name: 'English', nativeName: 'English', code: 'EN', emoji: '🇬🇧' },
  es: { name: 'Spanish', nativeName: 'Español', code: 'ES', emoji: '🇪🇸' },
  fr: { name: 'French', nativeName: 'Français', code: 'FR', emoji: '🇫🇷' },
  de: { name: 'German', nativeName: 'Deutsch', code: 'DE', emoji: '🇩🇪' },
  it: { name: 'Italian', nativeName: 'Italiano', code: 'IT', emoji: '🇮🇹' },
  pt: { name: 'Portuguese', nativeName: 'Português', code: 'PT', emoji: '🇵🇹' },
  ja: { name: 'Japanese', nativeName: '日本語', code: 'JA', emoji: '🇯🇵' },
  ko: { name: 'Korean', nativeName: '한국어', code: 'KO', emoji: '🇰🇷' },
  hi: { name: 'Hindi', nativeName: 'हिन्दी', code: 'HI', emoji: '🇮🇳' },
  ru: { name: 'Russian', nativeName: 'Русский', code: 'RU', emoji: '🇷🇺' },
  pl: { name: 'Polish', nativeName: 'Polski', code: 'PL', emoji: '🇵🇱' },
  nl: { name: 'Dutch', nativeName: 'Nederlands', code: 'NL', emoji: '🇳🇱' },
  tr: { name: 'Turkish', nativeName: 'Türkçe', code: 'TR', emoji: '🇹🇷' },
  ar: { name: 'Arabic', nativeName: 'العربية', code: 'AR', emoji: '🇸🇦' },
  zh: { name: 'Chinese', nativeName: '中文', code: 'ZH', emoji: '🇨🇳' },
  uk: { name: 'Ukrainian', nativeName: 'Українська', code: 'UK', emoji: '🇺🇦' },
  sv: { name: 'Swedish', nativeName: 'Svenska', code: 'SV', emoji: '🇸🇪' },
  da: { name: 'Danish', nativeName: 'Dansk', code: 'DA', emoji: '🇩🇰' },
  no: { name: 'Norwegian', nativeName: 'Norsk', code: 'NO', emoji: '🇳🇴' },
  fi: { name: 'Finnish', nativeName: 'Suomi', code: 'FI', emoji: '🇫🇮' },
  el: { name: 'Greek', nativeName: 'Ελληνικά', code: 'EL', emoji: '🇬🇷' },
  he: { name: 'Hebrew', nativeName: 'עברית', code: 'HE', emoji: '🇮🇱' },
  cs: { name: 'Czech', nativeName: 'Čeština', code: 'CS', emoji: '🇨🇿' },
  hu: { name: 'Hungarian', nativeName: 'Magyar', code: 'HU', emoji: '🇭🇺' },
  ro: { name: 'Romanian', nativeName: 'Română', code: 'RO', emoji: '🇷🇴' },
  th: { name: 'Thai', nativeName: 'ไทย', code: 'TH', emoji: '🇹🇭' },
  vi: { name: 'Vietnamese', nativeName: 'Tiếng Việt', code: 'VI', emoji: '🇻🇳' },
  id: { name: 'Indonesian', nativeName: 'Bahasa Indonesia', code: 'ID', emoji: '🇮🇩' },
  ms: { name: 'Malay', nativeName: 'Bahasa Melayu', code: 'MS', emoji: '🇲🇾' },
  multi: { name: 'Multi', nativeName: 'Multi-language', code: 'MULTI', emoji: '🌐' },
  und: { name: 'Untagged', nativeName: 'No language metadata', code: '??', emoji: '🎧' },
};

/** 2-letter code -> canonical key, plus common 3-letter ISO 639-2 variants. */
const CODE_ALIASES: Record<string, string> = {
  eng: 'en', en: 'en',
  spa: 'es', esp: 'es', es: 'es',
  fre: 'fr', fra: 'fr', fr: 'fr',
  ger: 'de', deu: 'de', de: 'de',
  ita: 'it', it: 'it',
  por: 'pt', pt: 'pt',
  jpn: 'ja', ja: 'ja',
  kor: 'ko', ko: 'ko',
  hin: 'hi', hi: 'hi',
  rus: 'ru', ru: 'ru',
  pol: 'pl', pl: 'pl',
  dut: 'nl', nld: 'nl', nl: 'nl',
  tur: 'tr', tr: 'tr',
  ara: 'ar', ar: 'ar',
  chi: 'zh', zho: 'zh', zh: 'zh',
  ukr: 'uk', uk: 'uk',
  swe: 'sv', sv: 'sv',
  dan: 'da', da: 'da',
  nor: 'no', no: 'no',
  fin: 'fi', fi: 'fi',
  gre: 'el', ell: 'el', el: 'el',
  heb: 'he', he: 'he',
  cze: 'cs', ces: 'cs', cs: 'cs',
  hun: 'hu', hu: 'hu',
  rum: 'ro', ron: 'ro', ro: 'ro',
  tha: 'th', th: 'th',
  vie: 'vi', vi: 'vi',
  ind: 'id', id: 'id',
  may: 'ms', msa: 'ms', ms: 'ms',
};

const LANGUAGE_WORD_PATTERNS: Array<{ key: string; pattern: RegExp }> = [
  { key: 'en', pattern: /\b(?:english|eng)\b/i },
  { key: 'es', pattern: /\b(?:spanish|espanol|español|castellano|latino|spa)\b/i },
  { key: 'fr', pattern: /\b(?:french|français|francais|vff|vfq|vostfr|fre|fra)\b/i },
  { key: 'de', pattern: /\b(?:german|deutsch|ger|deu)\b/i },
  { key: 'it', pattern: /\b(?:italian|italiano|ita)\b/i },
  { key: 'pt', pattern: /\b(?:portuguese|português|portugues|dublado|por)\b/i },
  { key: 'ja', pattern: /\b(?:japanese|jpn|jap)\b/i },
  { key: 'ko', pattern: /\b(?:korean|kor)\b/i },
  { key: 'zh', pattern: /\b(?:chinese|mandarin|cantonese|chi|zho|chs|cht)\b/i },
  { key: 'ru', pattern: /\b(?:russian|rus)\b/i },
  { key: 'hi', pattern: /\b(?:hindi|hin|tamil|telugu|malayalam|kannada|punjabi|bengali)\b/i },
  { key: 'ar', pattern: /\b(?:arabic|ara)\b/i },
  { key: 'pl', pattern: /\b(?:polish|polski|lektor|pol)\b/i },
  { key: 'nl', pattern: /\b(?:dutch|nederlands|nld|dut)\b/i },
  { key: 'tr', pattern: /\b(?:turkish|türkçe|turkce|tur)\b/i },
  { key: 'uk', pattern: /\b(?:ukrainian|ukr)\b/i },
  { key: 'sv', pattern: /\b(?:swedish|svenska|swe)\b/i },
  { key: 'da', pattern: /\b(?:danish|dansk|dan)\b/i },
  { key: 'no', pattern: /\b(?:norwegian|norsk|nor)\b/i },
  { key: 'fi', pattern: /\b(?:finnish|suomi|fin)\b/i },
  { key: 'el', pattern: /\b(?:greek|elli̱niká|ellenika|gre|ell)\b/i },
  { key: 'he', pattern: /\b(?:hebrew|heb)\b/i },
  { key: 'cs', pattern: /\b(?:czech|čeština|cestina|cze|ces)\b/i },
  { key: 'hu', pattern: /\b(?:hungarian|magyar|hun)\b/i },
  { key: 'ro', pattern: /\b(?:romanian|română|romana|rum|ron)\b/i },
  { key: 'th', pattern: /\b(?:thai|tha)\b/i },
  { key: 'vi', pattern: /\b(?:vietnamese|vie)\b/i },
  { key: 'id', pattern: /\b(?:indonesian|ind)\b/i },
  { key: 'ms', pattern: /\b(?:malay|msa|may)\b/i },
  { key: 'multi', pattern: /\b(?:multi(?:[\s._-]?(?:audio|lang|subs?))?|dual[\s._-]?audio|dual)\b/i },
];

const ISO_CODE_RE = /(?:^|[\s._[\]()|/-])([a-z]{2,3})(?=$|[\s._[\]()|/-])/i;

/** Resolve a language key from an explicit track language code and/or its label. */
export function resolveLanguageKey(lang?: string | null, label?: string | null): string {
  const langRaw = String(lang ?? '').trim().toLowerCase();
  if (langRaw) {
    const first = langRaw.split(/[-_]/)[0];
    const alias = CODE_ALIASES[langRaw] ?? CODE_ALIASES[first];
    if (alias) return alias;
    const word = LANGUAGE_WORD_PATTERNS.find((w) => w.pattern.test(langRaw));
    if (word) return word.key;
  }

  const text = String(label ?? '').trim();
  if (!text) return 'und';

  // Explicit bracket/pipe language tags win over words in the release name.
  const bracketMatch = text.match(/[\[(|]\s*([a-z]{2,3})\s*[\])|]/i);
  if (bracketMatch) {
    const alias = CODE_ALIASES[bracketMatch[1].toLowerCase()];
    if (alias) return alias;
  }

  for (const entry of LANGUAGE_WORD_PATTERNS) {
    if (entry.pattern.test(text)) return entry.key;
  }

  const iso = text.match(ISO_CODE_RE);
  if (iso) {
    const alias = CODE_ALIASES[iso[1].toLowerCase()];
    if (alias) return alias;
  }

  return 'und';
}

export function getLanguageMeta(lang?: string | null, label?: string | null): LanguageMeta {
  return LANGUAGES[resolveLanguageKey(lang, label)] ?? LANGUAGES.und;
}

/**
 * Returns true when a track (identified by lang code and/or label) matches any
 * of the user's preferred languages. Multi-language tracks always pass.
 */
export function matchesPreferredLanguages(
  lang: string | null | undefined,
  label: string | null | undefined,
  preferredLanguages: string[],
  includeUntagged = false,
): boolean {
  const preferredKeys = new Set(
    preferredLanguages
      .map((p) => resolveLanguageKey(p, p))
      .filter((k) => k && k !== 'und'),
  );
  if (preferredKeys.size === 0) return true;
  const resolved = resolveLanguageKey(lang, label);
  if (resolved === 'multi') return true;
  if (resolved === 'und') return includeUntagged;
  return preferredKeys.has(resolved);
}

export type TrackQuality =
  | 'Forced'
  | 'SDH'
  | 'CC'
  | 'Commentary'
  | 'Dub'
  | 'Description'
  | 'Default';

const QUALITY_PATTERNS: Array<{ quality: TrackQuality; pattern: RegExp }> = [
  { quality: 'Forced', pattern: /\bforced\b|\bforeign[\s._-]?only\b/i },
  { quality: 'SDH', pattern: /\bsdh\b|\bhearing[\s._-]?impaired\b/i },
  { quality: 'CC', pattern: /\bcc\b|\bclosed[\s._-]?captions?\b/i },
  { quality: 'Commentary', pattern: /\bcommentary\b|\bcommentaire\b|\bkommentar\b/i },
  { quality: 'Dub', pattern: /\bdub(?:bed)?\b|\bdubbed\b|\bdublado\b|\bdoublage\b/i },
  {
    quality: 'Description',
    pattern: /\baudio[\s._-]?description\b|\bdescriptive\b|\bdescribed\b|\bdescription\b/i,
  },
  { quality: 'Default', pattern: /\bdefault\b/i },
];

export function getTrackQualities(label?: string | null): TrackQuality[] {
  const text = String(label ?? '');
  if (!text) return [];
  const found: TrackQuality[] = [];
  for (const entry of QUALITY_PATTERNS) {
    if (entry.pattern.test(text)) found.push(entry.quality);
  }
  return found;
}

/** Strips language names/codes and release clutter, leaving the useful part of the label. */
export function cleanTrackLabel(label?: string | null): string {
  const raw = String(label ?? '').trim();
  if (!raw) return '';
  let text = raw
    .replace(/[\u{1F1E6}-\u{1F1FF}]{2}/gu, ' ')
    .replace(/[\[(|]\s*(?:en|eng|es|spa|esp|fr|fre|fra|de|ger|deu|it|ita|pt|por|ja|jpn|ko|kor|zh|chi|zho|ru|rus|hi|hin|ar|ara|pl|pol|nl|dut|nld|tr|tur|uk|ukr|sv|swe|da|dan|no|nor|fi|fin|el|gre|ell|he|heb|cs|cze|ces|hu|hun|ro|rum|ron|th|tha|vi|vie|id|ind|ms|may|multi)\s*[\])|]/gi, ' ')
    .replace(/\b(?:english|spanish|español|espanol|castellano|french|français|francais|german|deutsch|italian|italiano|portuguese|português|portugues|japanese|korean|chinese|mandarin|cantonese|russian|hindi|arabic|polish|polski|dutch|nederlands|turkish|türkçe|turkce|ukrainian|swedish|danish|norwegian|finnish|greek|hebrew|czech|hungarian|romanian|thai|vietnamese|indonesian|malay)\b/gi, ' ')
    .replace(/\b(?:x264|x265|h\.?264|h\.?265|hevc|avc|aac|ac3|eac3|dts(?:-hd)?|truehd|atmos|ddp?5\.1|5\.1|7\.1|2\.0|web-?dl|webrip|bluray|bdrip|hdtv|srt|ass|ssa|vtt|subrip)\b/gi, ' ')
    .replace(/[·•|]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .replace(/^[\s._-]+|[\s._-]+$/g, '')
    .trim();
  if (!text) return '';
  return text.length > 36 ? `${text.slice(0, 34)}…` : text;
}

export interface GroupedTrack<T> {
  language: LanguageMeta;
  tracks: T[];
}

/** Groups tracks by language while preserving the original track order. */
export function groupTracksByLanguage<T>(
  tracks: T[],
  getLang: (track: T) => string | undefined,
  getLabel: (track: T) => string | undefined,
): GroupedTrack<T>[] {
  const groups = new Map<string, GroupedTrack<T>>();
  for (const track of tracks) {
    const resolved = resolveLanguageKey(getLang(track), getLabel(track));
    // Untagged tracks are distinct tracks, not one "Unknown" pile: keep each
    // label (codec/channels/title) in its own group so the list stays useful.
    const key =
      resolved === 'und'
        ? `und:${cleanTrackLabel(getLabel(track)) || `track-${groups.size}`}`
        : resolved;
    const existing = groups.get(key);
    if (existing) {
      existing.tracks.push(track);
    } else {
      groups.set(key, {
        language: LANGUAGES[resolved] ?? LANGUAGES.und,
        tracks: [track],
      });
    }
  }
  return [...groups.values()];
}
