export interface PublicIptvPreset {
  id: string;
  name: string;
  shortName: string;
  category: string;
  description: string;
  url: string;
  kind: 'm3u' | 'd1-verified';
  /** Default XMLTV guide URL for this preset (also auto-detected from the M3U header). */
  epgUrl?: string;
  /** Alternate M3U URLs tried in order when `url` fails or returns no channels. */
  fallbackUrls?: string[];
  /** Optional case-insensitive keywords; when set, only channels whose name/group/tvg-id match are kept. */
  includeKeywords?: string[];
}

const IPTV_ORG_US_EPG = 'https://epg.kanya.io/us/guide.xml.gz';

export const PUBLIC_IPTV_PRESETS: PublicIptvPreset[] = [
  {
    id: 'verified-fta',
    name: 'Verified Healthy FTA',
    shortName: 'Verified FTA',
    category: 'Curated',
    description: 'Health-checked free-to-air & sports channels verified every 30 min by your Worker.',
    url: '',
    kind: 'd1-verified',
    epgUrl: IPTV_ORG_US_EPG,
  },
  {
    id: 'iptv-org-us',
    name: 'US Free-to-Air',
    shortName: 'US Free TV',
    category: 'Regional',
    description: 'Public US broadcast, local news, weather, and free streaming channels (iptv-org).',
    url: 'https://iptv-org.github.io/iptv/countries/us.m3u',
    kind: 'm3u',
    epgUrl: IPTV_ORG_US_EPG,
  },
  {
    id: 'iptv-org-sports',
    name: 'Sports FTA',
    shortName: 'Sports FTA',
    category: 'Sports',
    description: 'Public free-to-air sports networks worldwide (iptv-org sports).',
    url: 'https://iptv-org.github.io/iptv/categories/sports.m3u',
    kind: 'm3u',
    epgUrl: IPTV_ORG_US_EPG,
  },
  {
    id: 'iptv-org-news',
    name: 'Global News',
    shortName: 'News',
    category: 'News',
    description: '24/7 international and US news networks (iptv-org news).',
    url: 'https://iptv-org.github.io/iptv/categories/news.m3u',
    kind: 'm3u',
    epgUrl: IPTV_ORG_US_EPG,
  },
  {
    id: 'iptv-org-movies',
    name: 'Movies & Cinema',
    shortName: 'Movies',
    category: 'Entertainment',
    description: 'Free ad-supported & public cinema channels (iptv-org movies).',
    url: 'https://iptv-org.github.io/iptv/categories/movies.m3u',
    kind: 'm3u',
    epgUrl: IPTV_ORG_US_EPG,
  },
  {
    id: 'iptv-org-entertainment',
    name: 'Entertainment',
    shortName: 'Entertainment',
    category: 'Entertainment',
    description: 'General entertainment, reality, and lifestyle channels (iptv-org entertainment).',
    url: 'https://iptv-org.github.io/iptv/categories/entertainment.m3u',
    kind: 'm3u',
    epgUrl: IPTV_ORG_US_EPG,
  },
  {
    id: 'iptv-org-kids',
    name: 'Kids & Family',
    shortName: 'Kids',
    category: 'Family',
    description: 'Cartoons and family-friendly public broadcasts (iptv-org kids).',
    url: 'https://iptv-org.github.io/iptv/categories/kids.m3u',
    kind: 'm3u',
    epgUrl: IPTV_ORG_US_EPG,
  },
  {
    id: 'iptv-org-music',
    name: 'Music TV',
    shortName: 'Music',
    category: 'Music',
    description: 'Live music video and concert channels worldwide (iptv-org music).',
    url: 'https://iptv-org.github.io/iptv/categories/music.m3u',
    kind: 'm3u',
    epgUrl: IPTV_ORG_US_EPG,
  },
  {
    id: 'free-tv-global',
    name: 'Free-TV/IPTV Global',
    shortName: 'Free-TV Global',
    category: 'Curated',
    description: 'Hand-curated global list of legal free-to-air TV streams (Free-TV/IPTV).',
    url: 'https://raw.githubusercontent.com/Free-TV/IPTV/master/playlist.m3u8',
    kind: 'm3u',
  },
  {
    id: 'free-tv-sports',
    name: 'Free-TV Sports',
    shortName: 'Free-TV Sports',
    category: 'Sports',
    description:
      'Sports channels (Rai Sport, Sportitalia, M4 Sport, ERT Sports, CBC Sport, Eurosport & more) filtered from the Free-TV/IPTV playlist.',
    url: 'https://raw.githubusercontent.com/Free-TV/IPTV/master/playlist.m3u8',
    kind: 'm3u',
    includeKeywords: [
      'sport',
      'sports',
      'football',
      'soccer',
      'calcio',
      'tennis',
      'basket',
      'nba',
      'nfl',
      'mlb',
      'nhl',
      'formula',
      'motogp',
      'rugby',
      'cricket',
      'golf',
      'cycling',
      'boxing',
      'ufc',
      'wwe',
      'eurosport',
      'dazn',
      'bein',
    ],
    fallbackUrls: ['https://iptv-org.github.io/iptv/categories/sports.m3u'],
  },
  {
    id: 'world-iptv',
    name: 'Romaxa55 World IPTV',
    shortName: 'World IPTV',
    category: 'Curated',
    description:
      'Public community IPTV list covering international channels (Romaxa55/world_ip_tv). Falls back to other public lists if unavailable.',
    url: 'https://raw.githubusercontent.com/Romaxa55/world_ip_tv/master/output/index.m3u',
    kind: 'm3u',
    // Romaxa55's repo layout/branch has changed before; try these instead of showing nothing.
    fallbackUrls: [
      'https://raw.githubusercontent.com/Free-TV/IPTV/master/playlist.m3u8',
      'https://iptv-org.github.io/iptv/index.m3u',
    ],
  },
];

export const DEFAULT_PUBLIC_IPTV_PRESET_IDS: string[] = [
  'iptv-org-us',
  'iptv-org-sports',
  'free-tv-global',
];

export const BUNDLE_PUBLIC_IPTV_PRESET_IDS: string[] = [
  'verified-fta',
  'iptv-org-us',
  'iptv-org-sports',
  'free-tv-global',
];

export function findPublicIptvPreset(id: string): PublicIptvPreset | undefined {
  return PUBLIC_IPTV_PRESETS.find((p) => p.id === id);
}
