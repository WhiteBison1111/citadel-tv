import type { SportKey } from './types.js';

export interface SportCategoryDefinition {
  key: SportKey;
  label: string;
  shortLabel: string;
  description: string;
}

export interface SportLeagueDefinition {
  slug: string;
  name: string;
  shortName?: string;
}

/** Ordered sports/categories shown across the web, iOS, and Windows apps. */
export const SPORT_CATEGORIES: SportCategoryDefinition[] = [
  {
    key: 'football',
    label: 'American Football',
    shortLabel: 'Football',
    description: 'NFL, CFL, college football and more',
  },
  {
    key: 'redzone',
    label: 'NFL RedZone',
    shortLabel: 'RedZone',
    description: 'Live NFL RedZone whip-around & 24/7 NFL Network streams',
  },
  {
    key: 'basketball',
    label: 'Basketball',
    shortLabel: 'Basketball',
    description: 'NBA, WNBA and college basketball',
  },
  {
    key: 'baseball',
    label: 'Baseball',
    shortLabel: 'Baseball',
    description: 'MLB and college baseball',
  },
  {
    key: 'hockey',
    label: 'Hockey',
    shortLabel: 'Hockey',
    description: 'NHL and ice hockey',
  },
  {
    key: 'soccer',
    label: 'Soccer',
    shortLabel: 'Soccer',
    description: 'Premier League, Champions League, MLS and more',
  },
  {
    key: 'mma',
    label: 'MMA & Combat',
    shortLabel: 'MMA',
    description: 'UFC and combat sports',
  },
  {
    key: 'tennis',
    label: 'Tennis',
    shortLabel: 'Tennis',
    description: 'ATP and WTA tours',
  },
  {
    key: 'golf',
    label: 'Golf',
    shortLabel: 'Golf',
    description: 'PGA Tour and LPGA',
  },
  {
    key: 'racing',
    label: 'Motorsports',
    shortLabel: 'Racing',
    description: 'Formula 1 and NASCAR',
  },
];

/** League definitions per sport. Worker scoreboards and UI favorites share this catalog. */
export const SPORT_LEAGUES: Record<SportKey, SportLeagueDefinition[]> = {
  football: [
    { slug: 'nfl', name: 'NFL', shortName: 'NFL' },
    { slug: 'cfl', name: 'CFL', shortName: 'CFL' },
    { slug: 'college-football', name: 'NCAA Football', shortName: 'NCAA' },
  ],
  redzone: [
    { slug: 'nfl-redzone', name: 'NFL RedZone', shortName: 'RedZone' },
    { slug: 'nfl-network', name: 'NFL Network', shortName: 'NFL Net' },
  ],
  basketball: [
    { slug: 'nba', name: 'NBA', shortName: 'NBA' },
    { slug: 'wnba', name: 'WNBA', shortName: 'WNBA' },
    { slug: 'mens-college-basketball', name: "Men's College Basketball", shortName: 'NCAAM' },
  ],
  baseball: [
    { slug: 'mlb', name: 'MLB', shortName: 'MLB' },
    { slug: 'college-baseball', name: 'NCAA Baseball', shortName: 'NCAA' },
  ],
  hockey: [{ slug: 'nhl', name: 'NHL', shortName: 'NHL' }],
  soccer: [
    { slug: 'eng.1', name: 'Premier League', shortName: 'EPL' },
    { slug: 'uefa.champions', name: 'Champions League', shortName: 'UCL' },
    { slug: 'esp.1', name: 'La Liga', shortName: 'La Liga' },
    { slug: 'ita.1', name: 'Serie A', shortName: 'Serie A' },
    { slug: 'ger.1', name: 'Bundesliga', shortName: 'Bundesliga' },
    { slug: 'fra.1', name: 'Ligue 1', shortName: 'Ligue 1' },
    { slug: 'usa.1', name: 'MLS', shortName: 'MLS' },
    { slug: 'usa.nwsl', name: 'NWSL', shortName: 'NWSL' },
  ],
  mma: [{ slug: 'ufc', name: 'UFC', shortName: 'UFC' }],
  tennis: [
    { slug: 'atp', name: 'ATP Tour', shortName: 'ATP' },
    { slug: 'wta', name: 'WTA Tour', shortName: 'WTA' },
  ],
  golf: [
    { slug: 'pga', name: 'PGA Tour', shortName: 'PGA' },
    { slug: 'lpga', name: 'LPGA Tour', shortName: 'LPGA' },
  ],
  racing: [
    { slug: 'f1', name: 'Formula 1', shortName: 'F1' },
    { slug: 'nascar-premier', name: 'NASCAR Cup Series', shortName: 'NASCAR' },
  ],
};

export function getSportCategory(key: SportKey): SportCategoryDefinition {
  return SPORT_CATEGORIES.find((s) => s.key === key) ?? SPORT_CATEGORIES[0];
}

export function sportLeagueKey(sport: SportKey, slug: string): string {
  return `${sport}:${slug}`;
}

export function findSportLeagueByKey(key: string): {
  sport: SportKey;
  slug: string;
  name: string;
  shortName?: string;
} | null {
  const idx = key.indexOf(':');
  if (idx <= 0) return null;
  const sport = key.slice(0, idx) as SportKey;
  const slug = key.slice(idx + 1);
  const leagues = SPORT_LEAGUES[sport];
  if (!leagues) return null;
  const league = leagues.find((l) => l.slug === slug);
  if (!league) return null;
  return { sport, slug, name: league.name, shortName: league.shortName };
}
