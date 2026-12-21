import type { StremioMetaPreview } from './types.js';

export interface StreamingServiceCatalog {
  id: string;
  name: string;
  shortName?: string;
  color: string;
  description: string;
  /** Lower-cased TMDB watch-provider names (or aliases) to match per region. */
  aliases: string[];
  monetization: 'subscription' | 'free';
  defaultEnabled: boolean;
}

export interface StreamingServiceShelf {
  serviceId: string;
  name: string;
  shortName: string;
  color: string;
  region: string;
  providerId: number;
  page?: number;
  hasMore?: boolean;
  items: StremioMetaPreview[];
}

export interface StreamingServiceRegion {
  code: string;
  label: string;
}

/**
 * Major streaming services exposed as TMDB watch-provider catalog rows.
 * Provider IDs are resolved per region at runtime by the Worker (TMDB ids can
 * differ by region and provider naming), so only aliases are stored here.
 */
export const STREAMING_SERVICE_CATALOGS: StreamingServiceCatalog[] = [
  {
    id: 'netflix',
    name: 'Netflix',
    color: '#E50914',
    description: 'Movies and series streaming on Netflix.',
    aliases: ['netflix'],
    monetization: 'subscription',
    defaultEnabled: true,
  },
  {
    id: 'prime-video',
    name: 'Amazon Prime Video',
    shortName: 'Prime Video',
    color: '#00A8E1',
    description: 'Movies and series included with Amazon Prime Video.',
    aliases: ['amazon prime video', 'prime video', 'amazon video'],
    monetization: 'subscription',
    defaultEnabled: true,
  },
  {
    id: 'disney-plus',
    name: 'Disney+',
    color: '#113CCF',
    description: 'Disney, Pixar, Marvel, Star Wars and National Geographic titles on Disney+.',
    aliases: ['disney+', 'disney plus', 'disneyplus'],
    monetization: 'subscription',
    defaultEnabled: true,
  },
  {
    id: 'apple-tv-plus',
    name: 'Apple TV+',
    color: '#A3A3A3',
    description: 'Apple Original films and series on Apple TV+.',
    aliases: ['apple tv+', 'apple tv plus', 'apple tv'],
    monetization: 'subscription',
    defaultEnabled: true,
  },
  {
    id: 'max',
    name: 'Max',
    color: '#002BE7',
    description: 'HBO, Max Originals, DC, Warner Bros. and more on Max.',
    aliases: ['max', 'hbo max', 'max amazon channel', 'hbo max amazon channel'],
    monetization: 'subscription',
    defaultEnabled: true,
  },
  {
    id: 'hulu',
    name: 'Hulu',
    color: '#1CE783',
    description: 'Movies, series and next-day TV on Hulu.',
    aliases: ['hulu'],
    monetization: 'subscription',
    defaultEnabled: true,
  },
  {
    id: 'paramount-plus',
    name: 'Paramount+',
    color: '#0064FF',
    description: 'Paramount, CBS, Showtime and originals on Paramount+.',
    aliases: ['paramount+', 'paramount plus', 'paramount plus essential', 'paramount plus premium'],
    monetization: 'subscription',
    defaultEnabled: true,
  },
  {
    id: 'peacock',
    name: 'Peacock',
    color: '#F5C518',
    description: 'NBC, Universal, sports and originals on Peacock.',
    aliases: ['peacock', 'peacock premium', 'peacock premium plus'],
    monetization: 'subscription',
    defaultEnabled: true,
  },
  {
    id: 'crunchyroll',
    name: 'Crunchyroll',
    color: '#F47521',
    description: 'Anime movies and series streaming on Crunchyroll.',
    aliases: ['crunchyroll'],
    monetization: 'subscription',
    defaultEnabled: true,
  },
  {
    id: 'tubi',
    name: 'Tubi',
    color: '#FA382F',
    description: 'Free ad-supported movies and series on Tubi.',
    aliases: ['tubi', 'tubi tv'],
    monetization: 'free',
    defaultEnabled: true,
  },
  {
    id: 'pluto-tv',
    name: 'Pluto TV',
    color: '#FFE600',
    description: 'Free ad-supported movies and series on Pluto TV.',
    aliases: ['pluto tv', 'pluto'],
    monetization: 'free',
    defaultEnabled: true,
  },
  {
    id: 'starz',
    name: 'STARZ',
    color: '#C8A24A',
    description: 'Original series and movies on STARZ.',
    aliases: ['starz', 'starz amazon channel', 'starz apple tv channel'],
    monetization: 'subscription',
    defaultEnabled: true,
  },
  {
    id: 'showtime',
    name: 'Showtime',
    color: '#D81920',
    description: 'Showtime series, films and documentaries.',
    aliases: ['showtime', 'showtime amazon channel', 'showtime apple tv channel'],
    monetization: 'subscription',
    defaultEnabled: false,
  },
  {
    id: 'amc-plus',
    name: 'AMC+',
    color: '#FFD400',
    description: 'AMC, BBC America, IFC and Shudder titles on AMC+.',
    aliases: ['amc+', 'amc plus', 'amc+ amazon channel'],
    monetization: 'subscription',
    defaultEnabled: false,
  },
  {
    id: 'mgm-plus',
    name: 'MGM+',
    color: '#C8102E',
    description: 'MGM+ original series and movies.',
    aliases: ['mgm+', 'mgm plus', 'epix', 'epix amazon channel'],
    monetization: 'subscription',
    defaultEnabled: false,
  },
  {
    id: 'britbox',
    name: 'BritBox',
    color: '#1B365D',
    description: 'British mysteries, dramas and comedies on BritBox.',
    aliases: ['britbox', 'britbox amazon channel', 'britbox apple tv channel'],
    monetization: 'subscription',
    defaultEnabled: false,
  },
  {
    id: 'discovery-plus',
    name: 'discovery+',
    color: '#0069FF',
    description: 'Discovery, HGTV, Food Network and more on discovery+.',
    aliases: ['discovery+', 'discovery plus', 'discovery+ amazon channel'],
    monetization: 'subscription',
    defaultEnabled: false,
  },
  {
    id: 'mubi',
    name: 'MUBI',
    color: '#001489',
    description: 'Curated independent and world cinema on MUBI.',
    aliases: ['mubi', 'mubi amazon channel'],
    monetization: 'subscription',
    defaultEnabled: false,
  },
];

export const ALL_STREAMING_SERVICE_IDS: string[] = STREAMING_SERVICE_CATALOGS.map((s) => s.id);

export const DEFAULT_ENABLED_STREAMING_SERVICE_IDS: string[] = STREAMING_SERVICE_CATALOGS.filter(
  (s) => s.defaultEnabled,
).map((s) => s.id);

export const STREAMING_SERVICE_REGIONS: StreamingServiceRegion[] = [
  { code: 'US', label: 'United States' },
  { code: 'CA', label: 'Canada' },
  { code: 'GB', label: 'United Kingdom' },
  { code: 'AU', label: 'Australia' },
  { code: 'DE', label: 'Germany' },
  { code: 'FR', label: 'France' },
  { code: 'ES', label: 'Spain' },
  { code: 'IT', label: 'Italy' },
  { code: 'NL', label: 'Netherlands' },
  { code: 'IN', label: 'India' },
  { code: 'BR', label: 'Brazil' },
  { code: 'MX', label: 'Mexico' },
  { code: 'JP', label: 'Japan' },
  { code: 'KR', label: 'South Korea' },
];

export function findStreamingService(id: string): StreamingServiceCatalog | undefined {
  return STREAMING_SERVICE_CATALOGS.find((s) => s.id === id);
}
