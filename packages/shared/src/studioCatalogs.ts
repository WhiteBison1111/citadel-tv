import type { StremioMetaPreview } from './types.js';

export interface StudioCatalog {
  id: string;
  name: string;
  shortName?: string;
  color: string;
  description: string;
  /** TMDB production company IDs (multiple IDs are OR-matched). */
  tmdbCompanyIds: number[];
  /** Optional TMDB TV network IDs, used for TV catalog rows instead of companies. */
  tmdbNetworkIds?: number[];
  defaultEnabled: boolean;
}

export interface StudioCatalogShelf {
  studioId: string;
  name: string;
  shortName: string;
  color: string;
  page?: number;
  hasMore?: boolean;
  items: StremioMetaPreview[];
}

/**
 * Studio catalog rows shown on Discover. Company/network IDs are stable TMDB
 * identifiers; titles are resolved live through the Worker (never bundled).
 */
export const STUDIO_CATALOGS: StudioCatalog[] = [
  {
    id: 'marvel',
    name: 'Marvel',
    color: '#ED1D24',
    description: 'Marvel Studios and Marvel Entertainment films and series.',
    tmdbCompanyIds: [420, 7505],
    defaultEnabled: true,
  },
  {
    id: 'dc',
    name: 'DC',
    color: '#0476F2',
    description: 'DC Studios, DC Entertainment and DC Films titles.',
    tmdbCompanyIds: [184898, 9993, 128064],
    defaultEnabled: true,
  },
  {
    id: 'studio-ghibli',
    name: 'Studio Ghibli',
    color: '#2B7A78',
    description: 'Animated classics from Studio Ghibli.',
    tmdbCompanyIds: [10342],
    defaultEnabled: true,
  },
  {
    id: 'pixar',
    name: 'Pixar',
    color: '#00A6E0',
    description: 'Feature films and series from Pixar Animation Studios.',
    tmdbCompanyIds: [3],
    defaultEnabled: true,
  },
  {
    id: 'disney',
    name: 'Walt Disney Pictures',
    shortName: 'Disney',
    color: '#113CCF',
    description: 'Live-action and animated films from Walt Disney Pictures.',
    tmdbCompanyIds: [2],
    defaultEnabled: true,
  },
  {
    id: 'lucasfilm',
    name: 'Lucasfilm',
    color: '#C9A227',
    description: 'Star Wars, Indiana Jones and more from Lucasfilm.',
    tmdbCompanyIds: [1],
    defaultEnabled: true,
  },
  {
    id: 'dreamworks',
    name: 'DreamWorks',
    color: '#8B5CF6',
    description: 'Animation and films from DreamWorks Animation and Television.',
    tmdbCompanyIds: [521, 42141],
    defaultEnabled: true,
  },
  {
    id: 'a24',
    name: 'A24',
    color: '#E11D48',
    description: 'Independent films and series from A24.',
    tmdbCompanyIds: [41077],
    defaultEnabled: true,
  },
  {
    id: 'universal',
    name: 'Universal Pictures',
    shortName: 'Universal',
    color: '#1D4ED8',
    description: 'Classic and modern films from Universal Pictures.',
    tmdbCompanyIds: [33],
    defaultEnabled: false,
  },
  {
    id: 'warner-bros',
    name: 'Warner Bros.',
    color: '#0EA5E9',
    description: 'Films and series from Warner Bros. Pictures.',
    tmdbCompanyIds: [174],
    defaultEnabled: false,
  },
  {
    id: 'paramount',
    name: 'Paramount Pictures',
    shortName: 'Paramount',
    color: '#0064FF',
    description: 'Films and series from Paramount Pictures.',
    tmdbCompanyIds: [4],
    defaultEnabled: false,
  },
  {
    id: 'sony-columbia',
    name: 'Sony / Columbia Pictures',
    shortName: 'Sony Pictures',
    color: '#EAB308',
    description: 'Films from Columbia Pictures and Sony Pictures.',
    tmdbCompanyIds: [5],
    defaultEnabled: false,
  },
  {
    id: 'illumination',
    name: 'Illumination',
    color: '#FACC15',
    description: 'Animated features from Illumination.',
    tmdbCompanyIds: [6704],
    defaultEnabled: false,
  },
  {
    id: '20th-century',
    name: '20th Century Studios',
    color: '#7C3AED',
    description: 'Films from 20th Century Studios.',
    tmdbCompanyIds: [127928],
    defaultEnabled: false,
  },
  {
    id: 'lionsgate',
    name: 'Lionsgate',
    color: '#D97706',
    description: 'Films and series from Lionsgate.',
    tmdbCompanyIds: [1632],
    defaultEnabled: false,
  },
  {
    id: 'searchlight',
    name: 'Searchlight Pictures',
    color: '#0F766E',
    description: 'Prestige and independent films from Searchlight Pictures.',
    tmdbCompanyIds: [127929, 43],
    defaultEnabled: false,
  },
  {
    id: 'legendary',
    name: 'Legendary Entertainment',
    shortName: 'Legendary',
    color: '#64748B',
    description: 'Blockbuster films from Legendary Pictures.',
    tmdbCompanyIds: [923],
    defaultEnabled: false,
  },
  {
    id: 'blumhouse',
    name: 'Blumhouse',
    color: '#DC2626',
    description: 'Horror films from Blumhouse Productions.',
    tmdbCompanyIds: [3172],
    defaultEnabled: false,
  },
  {
    id: 'hbo',
    name: 'HBO',
    color: '#8B0000',
    description: 'HBO original films and series.',
    tmdbCompanyIds: [3268],
    tmdbNetworkIds: [49],
    defaultEnabled: false,
  },
  {
    id: 'bbc',
    name: 'BBC Films',
    shortName: 'BBC',
    color: '#E4002B',
    description: 'Films from BBC Film.',
    tmdbCompanyIds: [288],
    defaultEnabled: false,
  },
  {
    id: 'toho',
    name: 'Toho',
    color: '#1F2937',
    description: 'Japanese genre films from Toho.',
    tmdbCompanyIds: [882],
    defaultEnabled: false,
  },
  {
    id: 'toei-animation',
    name: 'Toei Animation',
    color: '#F97316',
    description: 'Anime films and series from Toei Animation.',
    tmdbCompanyIds: [5542, 292385],
    defaultEnabled: false,
  },
];

export const ALL_STUDIO_IDS: string[] = STUDIO_CATALOGS.map((s) => s.id);

export const DEFAULT_ENABLED_STUDIO_IDS: string[] = STUDIO_CATALOGS.filter(
  (s) => s.defaultEnabled,
).map((s) => s.id);

export function findStudioCatalog(id: string): StudioCatalog | undefined {
  return STUDIO_CATALOGS.find((s) => s.id === id);
}
