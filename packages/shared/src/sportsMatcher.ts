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
  soccer: ['futbol', 'football', 'soccer', 'calcio', 'bein', 'dazn', 'premier league', 'uefa', 'champions league', 'la liga', 'serie a', 'bundesliga', 'mls', 'gol tv', 'fox soccer'],
  basketball: ['nba', 'wnba', 'basketball', 'nba tv'],
  football: ['nfl', 'redzone', 'red zone', 'nfl network'],
  baseball: ['mlb', 'mlb network', 'baseball', 'yes network'],
  hockey: ['nhl', 'nhl network', 'hockey'],
  mma: ['ufc', 'mma', 'fight network', 'bellator', 'pfl', 'boxing'],
  tennis: ['tennis channel', 'atp', 'wta', 'tennis'],
  golf: ['golf channel', 'pga', 'lpga', 'golf'],
  racing: ['formula 1', 'f1', 'nascar', 'indycar', 'motogp', 'motorsport', 'racing'],
};

const LEAGUE_BROADCAST_KEYWORDS: Record<string, string[]> = {
  nfl: ['nfl', 'redzone', 'red zone', 'nfl network', 'cbs', 'fox', 'nbc', 'espn'],
  cfl: ['cfl', 'tsn'],
  'college-football': ['ncaa', 'college football', 'sec network', 'big ten', 'acc network', 'espn', 'cbs', 'fox'],
  nba: ['nba', 'nba tv', 'tnt', 'espn', 'abc'],
  wnba: ['wnba', 'nba tv', 'espn'],
  mlb: ['mlb', 'mlb network', 'yes network', 'fs1', 'fox', 'espn', 'tbs'],
  nhl: ['nhl', 'nhl network', 'tnt', 'espn'],
};

const WRONG_SPORT_TERMS: Record<string, string[]> = {
  football: [
    'golf',
    'cornhole',
    'cricket',
    'soccer',
    'futbol',
    'calcio',
    'tennis',
    'hockey',
    'baseball',
    'boxing',
    'ufc',
    'mma',
    'racing',
    'formula 1',
    'f1',
    'nascar',
    'motogp',
    'motorsport',
    'poker',
    'billiards',
    'snooker',
    'darts',
    'rugby',
    'volleyball',
    'bowling',
    'equestrian',
    'cycling',
    'surfing',
    'pickleball',
    'lacrosse',
    'golazo',
  ],
  basketball: ['golf', 'cornhole', 'cricket', 'soccer', 'futbol', 'tennis', 'hockey', 'baseball', 'poker', 'darts', 'snooker', 'rugby', 'racing', 'nascar', 'f1'],
  baseball: ['golf', 'cornhole', 'cricket', 'soccer', 'futbol', 'tennis', 'hockey', 'basketball', 'poker', 'darts', 'snooker', 'rugby', 'racing', 'nascar', 'f1'],
  hockey: ['golf', 'cornhole', 'cricket', 'soccer', 'futbol', 'tennis', 'baseball', 'basketball', 'poker', 'darts', 'snooker', 'rugby', 'racing', 'nascar', 'f1'],
  soccer: ['golf', 'cornhole', 'cricket', 'hockey', 'baseball', 'basketball', 'nfl', 'poker', 'darts', 'snooker', 'nascar', 'f1', 'bowling'],
};

function normalizeText(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function hasWholeTerm(haystack: string, rawTerm: string): boolean {
  const term = normalizeText(rawTerm);
  if (!term || !haystack) return false;
  return new RegExp(`(?:^|\\s)${escapeRegExp(term)}(?:\\s|$)`).test(haystack);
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

  // Only keep distinctive words (>= 4 chars) and skip generic city/club modifiers
  const GENERIC_TEAM_WORDS = new Set([
    'club',
    'united',
    'city',
    'sport',
    'sports',
    'state',
    'new',
    'san',
    'los',
    'las',
    'bay',
    'york',
    'england',
    'kansas',
    'north',
    'south',
    'east',
    'west',
    'saint',
    'real',
    'athletic',
    'inter',
  ]);
  for (const word of normName.split(' ')) {
    if (word.length >= 4 && !GENERIC_TEAM_WORDS.has(word)) {
      tokens.add(word);
    }
  }

  return [...tokens].filter(Boolean);
}

function isWebCompatibleUrl(url: string): boolean {
  const lower = url.toLowerCase();
  return lower.includes('.m3u8') || lower.includes('.mp4') || lower.includes('hls');
}

// Require exact network name boundaries for broad US broadcast networks so e.g. "FOX News"
// or "CBS News" or "FOX Weather" never matches an NFL/MLB/NBA game.
const NON_SPORTS_NETWORK_NOISE =
  /\b(news|weather|business|movies?|cinema|music|kids|shopping|comedy|drama|nature|history|travel|food|lifestyle|reality|religion|spanish\s+novelas|radio|classic\s+tv|game\s+show)\b/i;

export function matchStreamsForGame(
  match: SportMatch,
  addonStreams: MatchedSportStream[],
  channels: M3UChannel[],
): MatchedSportStream[] {
  const homeTerms = expandTeamTokens(match.home.name, match.home.shortName, match.home.abbreviation);
  const awayTerms = expandTeamTokens(match.away.name, match.away.shortName, match.away.abbreviation);
  const leagueNorm = normalizeText(match.leagueName);
  const leagueIdNorm = normalizeText(match.leagueId).replace(/\s+/g, '-');
  const sportTerms =
    LEAGUE_BROADCAST_KEYWORDS[leagueIdNorm] ??
    LEAGUE_BROADCAST_KEYWORDS[leagueNorm] ??
    BROADCAST_KEYWORDS[match.sport] ??
    [];
  const wrongSportTerms = WRONG_SPORT_TERMS[match.sport] ?? [];

  const m3uMatches: MatchedSportStream[] = [];

  for (const channel of channels) {
    // Match team/league/network strictly against the channel name — NOT groupTitle ("Sports"),
    // which previously caused every iptv-org sports channel (cornhole, golf, soccer, etc.)
    // to falsely match NFL/NBA/MLB matchups.
    const nameText = normalizeText(`${channel.cleanName} ${channel.name}`);
    const fullText = normalizeText(`${channel.cleanName} ${channel.name} ${channel.groupTitle ?? ''}`);
    if (!nameText) continue;

    let score = 0;

    const hitsHome = homeTerms.some((t) => hasWholeTerm(nameText, t));
    const hitsAway = awayTerms.some((t) => hasWholeTerm(nameText, t));
    if (hitsHome && hitsAway) {
      score += 100;
    } else if (hitsHome || hitsAway) {
      score += 65;
    }

    const hitsLeague = Boolean(leagueNorm && hasWholeTerm(nameText, leagueNorm));
    if (hitsLeague) {
      score += 40;
    }

    // For pro football (NFL), don't let college networks (ACC Digital Network, SEC, etc.) match
    const isProFootball = match.sport === 'football' && (leagueNorm === 'nfl' || leagueIdNorm === 'nfl');
    const isCollegeChannel = isProFootball && /\b(acc|sec|big\s*ten|pac\s*12|ncaa|college)\b/i.test(nameText);

    const isWrongSport =
      !hitsHome &&
      !hitsAway &&
      !hitsLeague &&
      (wrongSportTerms.some((kw) => hasWholeTerm(nameText, kw)) || isCollegeChannel);

    const isNoiseNetwork =
      !hitsHome &&
      !hitsAway &&
      !hitsLeague &&
      NON_SPORTS_NETWORK_NOISE.test(`${channel.cleanName} ${channel.name} ${channel.groupTitle ?? ''}`);

    const matchedSportTerms =
      isWrongSport || isNoiseNetwork
        ? []
        : sportTerms.filter((kw) => hasWholeTerm(nameText, kw));

    if (matchedSportTerms.length > 0) {
      score += Math.min(35, matchedSportTerms.length * 15);
    }

    // On public FTA fallback channels, never emit generic/non-matching channels
    if (channel.priority === 'fallback') {
      if (!hitsHome && !hitsAway && !hitsLeague && matchedSportTerms.length === 0) {
        continue;
      }
      if (isWrongSport || isNoiseNetwork) {
        continue;
      }
    } else if (score === 0) {
      // For user's BYO M3U playlist, still allow matching explicit team names inside groupTitle
      const groupHitsBoth =
        homeTerms.some((t) => hasWholeTerm(fullText, t)) &&
        awayTerms.some((t) => hasWholeTerm(fullText, t));
      if (groupHitsBoth) {
        score += 100;
      } else {
        continue;
      }
    }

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

    const subtitle =
      hitsHome && hitsAway
        ? `${match.home.shortName} vs ${match.away.shortName} · ${match.leagueName}`
        : hitsHome || hitsAway
          ? `Team channel · ${match.leagueName}`
          : hitsLeague
            ? `${match.leagueName} channel`
            : `Possible broadcaster (${matchedSportTerms[0]?.toUpperCase() || match.leagueName}) · verify live feed`;

    m3uMatches.push({
      id: `m3u-${channel.id}`,
      sourceKind: channel.priority === 'byo' ? 'byo-m3u' : 'fallback-fta',
      sourceName: channel.priority === 'byo' ? 'Your M3U Playlist' : 'Public FTA Fallback',
      channelName: channel.name,
      cleanTitle: channel.cleanName,
      subtitle,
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
