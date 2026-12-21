export interface ContentGenreCategory {
  id: string;
  label: string;
  tmdbMovieGenreId?: number;
  tmdbTvGenreId?: number;
  tmdbKeywordId?: number;
  /** Explicit TMDB keyword IDs — any keyword matches (for multi-keyword themed categories). */
  tmdbKeywordIds?: number[];
  /** Optional TMDB discover watch_provider / with_companies / primary_release_date ranges. */
  tmdbCompanyIds?: number[];
  tmdbMinVoteCount?: number;
  tmdbRegion?: string;
  mediaScope: 'both' | 'movie' | 'series';
  matchTerms: string[];
  defaultEnabled: boolean;
  /** Decorative emoji for themed rows/pills in UI. */
  emoji?: string;
  /** "theme" = seasonal / holiday collection, "genre" = classic genre. */
  kind?: 'genre' | 'theme';
}

export const CONTENT_GENRE_CATEGORIES: ContentGenreCategory[] = [
  {
    id: 'action',
    label: 'Action',
    tmdbMovieGenreId: 28,
    tmdbTvGenreId: 10759,
    mediaScope: 'both',
    matchTerms: ['action', 'martial arts', 'superhero'],
    defaultEnabled: true,
  },
  {
    id: 'comedy',
    label: 'Comedy',
    tmdbMovieGenreId: 35,
    tmdbTvGenreId: 35,
    mediaScope: 'both',
    matchTerms: ['comedy', 'funny', 'sitcom', 'humor'],
    defaultEnabled: true,
  },
  {
    id: 'standup',
    label: 'Stand-Up Comedy',
    tmdbMovieGenreId: 35,
    tmdbTvGenreId: 35,
    tmdbKeywordId: 9716,
    mediaScope: 'both',
    matchTerms: ['stand-up', 'standup', 'stand up', 'comedy special', 'comedian'],
    defaultEnabled: true,
  },
  {
    id: 'drama',
    label: 'Drama',
    tmdbMovieGenreId: 18,
    tmdbTvGenreId: 18,
    mediaScope: 'both',
    matchTerms: ['drama', 'prestige'],
    defaultEnabled: true,
  },
  {
    id: 'scifi',
    label: 'Sci-Fi & Fantasy',
    tmdbMovieGenreId: 878,
    tmdbTvGenreId: 10765,
    mediaScope: 'both',
    matchTerms: ['sci-fi', 'scifi', 'science fiction', 'fantasy', 'space', 'cyberpunk'],
    defaultEnabled: true,
  },
  {
    id: 'thriller',
    label: 'Thriller',
    tmdbMovieGenreId: 53,
    tmdbTvGenreId: 9648,
    mediaScope: 'both',
    matchTerms: ['thriller', 'suspense', 'psychological'],
    defaultEnabled: true,
  },
  {
    id: 'horror',
    label: 'Horror',
    tmdbMovieGenreId: 27,
    mediaScope: 'movie',
    matchTerms: ['horror', 'scary', 'slasher', 'supernatural'],
    defaultEnabled: true,
  },
  {
    id: 'crime',
    label: 'Crime',
    tmdbMovieGenreId: 80,
    tmdbTvGenreId: 80,
    mediaScope: 'both',
    matchTerms: ['crime', 'detective', 'heist', 'true crime', 'noir'],
    defaultEnabled: true,
  },
  {
    id: 'documentary',
    label: 'Documentary',
    tmdbMovieGenreId: 99,
    tmdbTvGenreId: 99,
    mediaScope: 'both',
    matchTerms: ['documentary', 'docuseries', 'nature', 'biography'],
    defaultEnabled: true,
  },
  {
    id: 'animation',
    label: 'Animation',
    tmdbMovieGenreId: 16,
    tmdbTvGenreId: 16,
    mediaScope: 'both',
    matchTerms: ['animation', 'animated', 'anime', 'cartoon'],
    defaultEnabled: true,
  },
  {
    id: 'family',
    label: 'Family',
    tmdbMovieGenreId: 10751,
    tmdbTvGenreId: 10751,
    mediaScope: 'both',
    matchTerms: ['family', 'kids', 'children'],
    defaultEnabled: true,
  },
  {
    id: 'romance',
    label: 'Romance',
    tmdbMovieGenreId: 10749,
    tmdbTvGenreId: 10749,
    mediaScope: 'both',
    matchTerms: ['romance', 'romantic', 'rom-com', 'love'],
    defaultEnabled: false,
  },
  {
    id: 'mystery',
    label: 'Mystery',
    tmdbMovieGenreId: 9648,
    tmdbTvGenreId: 9648,
    mediaScope: 'both',
    matchTerms: ['mystery', 'whodunit', 'investigative'],
    defaultEnabled: false,
  },
  {
    id: 'adventure',
    label: 'Adventure',
    tmdbMovieGenreId: 12,
    tmdbTvGenreId: 10759,
    mediaScope: 'both',
    matchTerms: ['adventure', 'quest', 'expedition'],
    defaultEnabled: false,
  },
  {
    id: 'western',
    label: 'Western',
    tmdbMovieGenreId: 37,
    tmdbTvGenreId: 37,
    mediaScope: 'both',
    matchTerms: ['western', 'cowboy', 'frontier'],
    defaultEnabled: false,
  },
  {
    id: 'war',
    label: 'War & History',
    tmdbMovieGenreId: 10752,
    tmdbTvGenreId: 10768,
    mediaScope: 'both',
    matchTerms: ['war', 'history', 'historical', 'military'],
    defaultEnabled: false,
  },
  // Seasonal & themed collections (all toggleable in Settings & Discover)
  {
    id: 'christmas',
    label: 'Christmas Movies',
    kind: 'theme',
    emoji: '🎄',
    tmdbKeywordIds: [207317],
    tmdbMinVoteCount: 5,
    mediaScope: 'both',
    matchTerms: ['christmas', 'xmas', 'santa', 'holiday romance', 'nativity', 'yuletide'],
    defaultEnabled: true,
  },
  {
    id: 'holiday',
    label: 'Holiday Films',
    kind: 'theme',
    emoji: '🎁',
    tmdbKeywordIds: [207317],
    tmdbMinVoteCount: 5,
    mediaScope: 'both',
    matchTerms: ['holiday', 'festive', 'holiday movie', 'holiday film', 'seasonal'],
    defaultEnabled: true,
  },
  {
    id: 'halloween',
    label: 'Halloween Movies',
    kind: 'theme',
    emoji: '🎃',
    tmdbKeywordIds: [3335, 9717, 12377, 34637],
    tmdbMovieGenreId: 27,
    tmdbMinVoteCount: 8,
    mediaScope: 'both',
    matchTerms: ['halloween', 'spooky', 'haunted', 'trick or treat', 'witch', 'monster'],
    defaultEnabled: true,
  },
  {
    id: 'valentines',
    label: 'Valentine’s Love Stories',
    kind: 'theme',
    emoji: '💖',
    tmdbMovieGenreId: 10749,
    tmdbKeywordIds: [10066, 214980],
    tmdbMinVoteCount: 20,
    mediaScope: 'both',
    matchTerms: ['valentine', 'valentines', 'romantic', 'love story', 'rom-com', 'romance', 'date night'],
    defaultEnabled: true,
  },
  {
    id: 'thanksgiving',
    label: 'Thanksgiving & Fall',
    kind: 'theme',
    emoji: '🍂',
    tmdbKeywordIds: [208486, 207317],
    tmdbMinVoteCount: 5,
    mediaScope: 'both',
    matchTerms: ['thanksgiving', 'fall movie', 'autumn', 'harvest', 'cozy'],
    defaultEnabled: true,
  },
  {
    id: 'new_years',
    label: 'New Year’s Celebration',
    kind: 'theme',
    emoji: '🎆',
    tmdbKeywordIds: [4690, 207317],
    tmdbMinVoteCount: 5,
    mediaScope: 'both',
    matchTerms: ['new year', 'new years', 'new year’s', 'celebration', 'party', 'midnight'],
    defaultEnabled: true,
  },
  {
    id: 'family_night',
    label: 'Family Movie Night',
    kind: 'theme',
    emoji: '👨‍👩‍👧‍👦',
    tmdbMovieGenreId: 10751,
    tmdbTvGenreId: 10751,
    tmdbKeywordId: 207317,
    tmdbMinVoteCount: 15,
    mediaScope: 'both',
    matchTerms: ['family', 'kids', 'children', 'family night', 'wholesome'],
    defaultEnabled: false,
  },
  {
    id: 'date_night',
    label: 'Date Night',
    kind: 'theme',
    emoji: '🍷',
    tmdbMovieGenreId: 10749,
    tmdbMinVoteCount: 15,
    mediaScope: 'both',
    matchTerms: ['date night', 'romance', 'romantic', 'dinner', 'love'],
    defaultEnabled: false,
  },
  {
    id: 'summer',
    label: 'Summer Blockbusters & Beach',
    kind: 'theme',
    emoji: '☀️',
    tmdbMovieGenreId: 12,
    tmdbKeywordId: 9715,
    tmdbMinVoteCount: 15,
    mediaScope: 'both',
    matchTerms: ['summer', 'beach', 'vacation', 'blockbuster', 'surf', 'ocean'],
    defaultEnabled: false,
  },
  {
    id: 'winter',
    label: 'Winter & Cozy Snow',
    kind: 'theme',
    emoji: '❄️',
    tmdbKeywordId: 207317,
    tmdbMinVoteCount: 5,
    mediaScope: 'both',
    matchTerms: ['winter', 'snow', 'snowy', 'cozy', 'ice', 'frost'],
    defaultEnabled: false,
  },
  {
    id: 'spooky',
    label: 'Spooky Season',
    kind: 'theme',
    emoji: '👻',
    tmdbMovieGenreId: 27,
    tmdbKeywordIds: [12377, 162846, 3133],
    tmdbMinVoteCount: 10,
    mediaScope: 'both',
    matchTerms: ['spooky', 'ghost', 'zombie', 'vampire', 'haunted', 'scary', 'supernatural'],
    defaultEnabled: false,
  },
  {
    id: 'feelgood',
    label: 'Feel-Good & Cozy',
    kind: 'theme',
    emoji: '🛋️',
    tmdbMovieGenreId: 35,
    tmdbTvGenreId: 35,
    tmdbMinVoteCount: 15,
    mediaScope: 'both',
    matchTerms: ['feel good', 'feel-good', 'cozy', 'comfort', 'uplifting', 'heartwarming'],
    defaultEnabled: false,
  },
  {
    id: 'anime',
    label: 'Anime & Animation',
    kind: 'theme',
    emoji: '🍿',
    tmdbMovieGenreId: 16,
    tmdbTvGenreId: 16,
    tmdbKeywordId: 210024,
    tmdbMinVoteCount: 10,
    mediaScope: 'both',
    matchTerms: ['anime', 'animation', 'animated', 'cartoon', 'manga'],
    defaultEnabled: false,
  },
];

export const CONTENT_THEME_CATEGORIES: ContentGenreCategory[] = CONTENT_GENRE_CATEGORIES.filter(
  (c) => c.kind === 'theme',
);

export const DEFAULT_ENABLED_GENRES: string[] = CONTENT_GENRE_CATEGORIES
  .filter((c) => c.defaultEnabled)
  .map((c) => c.id);

export function getGenreCategoryById(id: string): ContentGenreCategory | undefined {
  return CONTENT_GENRE_CATEGORIES.find((c) => c.id === id);
}

export function matchGenreCategories(query: string): ContentGenreCategory[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  return CONTENT_GENRE_CATEGORIES.filter(
    (c) =>
      c.label.toLowerCase().includes(q) ||
      c.id.toLowerCase().includes(q) ||
      (c.emoji ?? '').includes(q) ||
      c.matchTerms.some((term) => term.includes(q) || q.includes(term)),
  );
}
