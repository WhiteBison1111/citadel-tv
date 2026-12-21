import type { M3UChannel, MatchedSportStream, SportMatch } from './types.js';

const TEAM_ALIASES: Record<string, string[]> = {
  'manchester united': ['man utd', 'man united', 'mufc'],
  'manchester city': ['man city', 'mcfc'],
  'tottenham hotspur': ['tottenham', 'spurs'],
  'arsenal': ['afc'],
  'real madrid': ['madrid', 'rmcf'],
  'fc barcelona': ['barcelona', 'barca'],
  'los angeles lakers': ['lakers', 'lal'],
  'golden state warriors': ['warriors', 'gsw'],
  'boston celtics': ['celtics', 'bos'],
  'kansas city chiefs': ['chiefs', 'kc'],
  'new york yankees': ['yankees', 'nyy'],
  'toronto argonauts': ['argonauts', 'toronto argos', 'argos'],
  'calgary stampeders': ['stampeders', 'calgary stamps', 'stamps'],
  'winnipeg blue bombers': ['blue bombers', 'bombers', 'wpg'],
  'alabama crimson tide': ['crimson tide', 'alabama'],
};

const BROADCAST_KEYWORDS: Record<string, string[]> = {
  soccer: ['sport', 'futbol', 'football', 'soccer', 'calcio', 'arena', 'bein', 'dazn', 'espn', 'sky', 'tnt', 'premier', 'uefa', 'euro'],
  basketball: ['nba', 'wnba', 'espn', 'tnt', 'sport', 'basket', 'arena'],
  football: ['nfl', 'cfl', 'ncaa', 'college', 'redzone', 'fox', 'cbs', 'nbc', 'espn', 'sport'],
  baseball: ['mlb', 'ncaa', 'espn', 'fox', 'sport', 'yes'],
  hockey: ['nhl', 'espn', 'tnt', 'sport', 'hockey'],
  mma: ['ufc', 'ppv', 'fight', 'espn', 'sport', 'boxing'],
  tennis: ['tennis', 'atp', 'wta', 'espn', 'sport', 'tennis channel'],
  golf: ['golf', 'pga', 'lpga', 'espn', 'sport', 'golf channel'],
  racing: ['f1', 'formula', 'nascar', 'racing', 'motor', 'espn', 'sport'],
};

function normalizeText(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function expandTeamTokens(name: string, shortName: string, abbr: string): string[] {
  const normName = normalizeText(name);
  const normShort = normalizeText(shortName);
  const normAbbr = normalizeText(abbr);
  const tokens = new Set<string>([normName, normShort]);
  if (normAbbr.length >= 3) tokens.add(normAbbr);

  for (const [canonical, aliases] of Object.entries(TEAM_ALIASES)) {
    if (normName.includes(canonical) || aliases.some((a) => normName.includes(a) || normShort.includes(a))) {
      tokens.add(canonical);
      for (const alias of aliases) tokens.add(alias);
    }
  }

  for (const word of normName.split(' ')) {
    if (word.length >= 4 && word !== 'club' && word !== 'united' && word !== 'city' && word !== 'sport') {
      tokens.add(word);
    }
  }

  return [...tokens].filter(Boolean);
}

function isWebCompatibleUrl(url: string): boolean {
  const lower = url.toLowerCase();
  return lower.includes('.m3u8') || lower.includes('.mp4') || lower.includes('hls');
}

export function matchStreamsForGame(
  match: SportMatch,
  addonStreams: MatchedSportStream[],
  channels: M3UChannel[],
): MatchedSportStream[] {
  const homeTerms = expandTeamTokens(match.home.name, match.home.shortName, match.home.abbreviation);
  const awayTerms = expandTeamTokens(match.away.name, match.away.shortName, match.away.abbreviation);
  const leagueNorm = normalizeText(match.leagueName);
  const sportTerms = BROADCAST_KEYWORDS[match.sport] ?? ['sport'];

  const m3uMatches: MatchedSportStream[] = [];

  for (const channel of channels) {
    const haystack = normalizeText(`${channel.cleanName} ${channel.name} ${channel.groupTitle ?? ''}`);
    let score = 0;

    const hitsHome = homeTerms.some((t) => haystack.includes(t));
    const hitsAway = awayTerms.some((t) => haystack.includes(t));
    if (hitsHome && hitsAway) {
      score += 100;
    } else if (hitsHome || hitsAway) {
      score += 65;
    }

    if (leagueNorm && haystack.includes(leagueNorm)) {
      score += 40;
    }

    const sportHits = sportTerms.filter((kw) => haystack.includes(kw)).length;
    if (sportHits > 0) {
      score += Math.min(35, sportHits * 15);
    }

    if (score === 0) continue;

    // Priority tier bonus: BYO playlists outrank public fallback playlists
    const tierBonus = channel.priority === 'byo' ? 50 : 0;
    const resolutionBonus =
      channel.badges.resolution === '4K'
        ? 12
        : channel.badges.resolution === '1080p'
          ? 8
          : channel.badges.resolution === 'HD'
            ? 4
            : 0;

    m3uMatches.push({
      id: `m3u-${channel.id}`,
      sourceKind: channel.priority === 'byo' ? 'byo-m3u' : 'fallback-fta',
      sourceName: channel.priority === 'byo' ? 'Your M3U Playlist' : 'Public FTA Fallback',
      channelName: channel.name,
      cleanTitle: channel.cleanName,
      subtitle: `${match.home.shortName} vs ${match.away.shortName} · ${match.leagueName}`,
      logo: channel.logo,
      url: channel.url,
      badges: channel.badges,
      score: score + tierBonus + resolutionBonus,
      isHealthy: channel.isHealthy,
      webCompatible: isWebCompatibleUrl(channel.url),
    });
  }

  const combined = [...addonStreams, ...m3uMatches];
  const seenUrls = new Set<string>();
  const deduped: MatchedSportStream[] = [];

  // Sort by priority rank: byo-m3u & stremio-addon above fallback-fta, then descending score
  const kindOrder: Record<MatchedSportStream['sourceKind'], number> = {
    'byo-m3u': 3,
    'stremio-addon': 2,
    'fallback-fta': 1,
  };

  combined.sort((a, b) => {
    const kindDiff = kindOrder[b.sourceKind] - kindOrder[a.sourceKind];
    if (kindDiff !== 0) return kindDiff;
    return b.score - a.score;
  });

  for (const item of combined) {
    if (seenUrls.has(item.url)) continue;
    seenUrls.add(item.url);
    deduped.push(item);
  }

  return deduped;
}
