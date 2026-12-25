export interface KidsShelfDef {
  id: string;
  title: string;
  subtitle: string;
  mediaType: 'movie' | 'tv' | 'both';
  movieGenres?: string;
  tvGenres?: string;
  movieCompanies?: string;
  tvNetworks?: string;
  minVoteCount?: number;
  sortBy?: string;
}

/**
 * Curated kid-safe discovery shelves inspired by the Simple Kids Profile collection
 * (nuviocollections.com/collections/simple-kids-profile) with expanded preschool,
 * studio, animation, nature, and family-friendly superhero rows.
 */
export const KIDS_SHELF_DEFS: KidsShelfDef[] = [
  {
    id: 'kids-movies',
    title: 'Popular Kids Movies',
    subtitle: 'G & PG rated family movie favorites',
    mediaType: 'movie',
    movieGenres: '10751',
    minVoteCount: 50,
  },
  {
    id: 'kids-tv',
    title: 'Popular Kids Shows',
    subtitle: 'Top rated children & family series',
    mediaType: 'tv',
    tvGenres: '10762',
    minVoteCount: 15,
  },
  {
    id: 'kids-animation',
    title: 'Animated Favorites',
    subtitle: 'Cartoons, anime & animated features (PG & under)',
    mediaType: 'both',
    movieGenres: '16',
    tvGenres: '16,10762',
    minVoteCount: 25,
  },
  {
    id: 'kids-studios',
    title: 'Disney, Pixar, DreamWorks & Ghibli',
    subtitle: 'Classic and modern studio adventures',
    mediaType: 'movie',
    movieCompanies: '2|3|521|6704|10342',
    minVoteCount: 100,
  },
  {
    id: 'kids-preschool',
    title: 'Little Kids & Preschool',
    subtitle: 'Bluey, PBS Kids, Nick Jr., Disney Jr. & friends',
    mediaType: 'tv',
    tvGenres: '10762,16',
    tvNetworks: '13|281|14|56|1755|175|43',
    minVoteCount: 5,
  },
  {
    id: 'kids-comedy-adventure',
    title: 'Family Comedy & Adventure',
    subtitle: 'Laugh-out-loud quests the whole family can enjoy',
    mediaType: 'movie',
    movieGenres: '10751,35|12',
    minVoteCount: 60,
  },
  {
    id: 'kids-animals-nature',
    title: 'Animals & Nature Adventures',
    subtitle: 'Wildlife stories and curious discoveries',
    mediaType: 'both',
    movieGenres: '10751,12',
    tvGenres: '10762|10751',
    minVoteCount: 30,
  },
  {
    id: 'kids-superheroes',
    title: 'Kid-Friendly Action & Sci-Fi',
    subtitle: 'Heroes, space missions & imaginative worlds (PG & under)',
    mediaType: 'both',
    movieGenres: '10751,878|14',
    tvGenres: '10762,10759',
    minVoteCount: 20,
  },
];

export const KIDS_ALLOWED_RATINGS = new Set([
  'G',
  'PG',
  'TV-Y',
  'TV-Y7',
  'TV-Y7-FV',
  'TV-G',
  'TV-PG',
]);

export const KIDS_BLOCKED_GENRES_RE =
  /\b(horror|thriller|crime|war|adult|erotic|slasher|gore|mystery|film-noir)\b/i;

export const KIDS_BLOCKED_KEYWORDS_RE =
  /\b(18\+|nsfw|explicit|gore|horror|murder|slasher|deadpool|saw|terrifier|scream|conjuring|annabelle|chucky|exorcist|euphoria|the boys|squid game|game of thrones|breaking bad|dexter|dahmer|true crime|south park|family guy|rick and morty|hazbin|invincible|attack on titan|chainsaw man|bojack|big mouth|sausage party|american dad|smiling friends|robot chicken|ted:\s*the animated)\b/i;

export const KIDS_SAFE_GENRE_IDS = new Set([
  'all',
  'animation',
  'family',
  'comedy',
  'adventure',
  'scifi',
  'fantasy',
  'music',
  'documentary',
]);

export const KIDS_LIVE_CHANNEL_RE =
  /\b(kids?|cartoon|family|disney|nick(?:elodeon|jr|toons?)?|pbs(?: kids)?|baby|junior|animation|boomerang|cbbe?b?ies|cbbc|treehouse|qubo|discovery family|toons?|lego|pokemon|sesame|pbs kids|nursery|toddler|preschool|kidz|k i d s|children)\b/i;

/** Name-level exclusions that the kids regex alone could still let through. */
export const KIDS_LIVE_CHANNEL_BLOCK_RE =
  /\b(news|music|adult|18\+|xxx|crime|horror|thriller|war|combat|fight|ufc|boxing|mma|wrestling|gambling|poker|casino|reality|teen|drama|sports?|football|nba|nfl|mlb|nhl|soccer|racing|f1|motogp|porn|erotic|true crime|dateline|forensic)\b/i;

export function isKidsSafeTitle(item: {
  certification?: string;
  genres?: string[];
  name?: string;
  description?: string;
}): boolean {
  const cert = (item.certification ?? '').trim().toUpperCase();
  if (cert && !KIDS_ALLOWED_RATINGS.has(cert)) {
    return false;
  }
  const genres = item.genres ?? [];
  if (genres.some((g) => KIDS_BLOCKED_GENRES_RE.test(g))) {
    return false;
  }
  const name = (item.name ?? '').trim();
  if (name && KIDS_BLOCKED_KEYWORDS_RE.test(name)) {
    return false;
  }
  return true;
}
