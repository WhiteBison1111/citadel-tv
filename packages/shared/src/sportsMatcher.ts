import type { M3UChannel, MatchedSportStream, SportMatch, StreamProbeResult } from './types.js';
import { detectStreamHeight, isBelow720pStream } from './streamFilters.js';

export const MAX_APPROVED_SPORTS_STREAMS = 25;

export function getSportsProviderReliabilityBonus(
  sourceName?: string,
  sourceKind?: string,
): number {
  const name = (sourceName ?? '').toLowerCase();
  if (name.includes('nebula')) return 22;
  if (name.includes('sports streams') || name.includes('highfly') || name.includes('sports.fly')) {
    return 16;
  }
  if (sourceKind === 'byo-m3u') return 14;
  if (name.includes('nuvio')) return -10;
  if (sourceKind === 'stremio-addon') return 4;
  return 0;
}

export function getSportsStreamQualityScore(
  stream: Pick<MatchedSportStream, 'badges' | 'cleanTitle' | 'channelName' | 'subtitle'> &
    Partial<Pick<MatchedSportStream, 'sourceName' | 'sourceKind'>>,
  healthOrLatency?: Pick<StreamProbeResult, 'latencyMs' | 'height' | 'detectedResolution'> | number,
): number {
  const latencyMs =
    typeof healthOrLatency === 'number' ? healthOrLatency : healthOrLatency?.latencyMs;
  const probedHeight =
    typeof healthOrLatency === 'object' ? healthOrLatency?.height : undefined;
  const detectedRes =
    typeof healthOrLatency === 'object' ? healthOrLatency?.detectedResolution : undefined;

  const combined = `${stream.badges?.resolution ?? ''} ${stream.cleanTitle ?? ''} ${stream.channelName ?? ''} ${stream.subtitle ?? ''}`.toLowerCase();
  const height = detectStreamHeight(combined, detectedRes ?? stream.badges?.resolution, probedHeight);

  let score = 8;
  if (height !== undefined) {
    if (height >= 2160) score = 44;
    else if (height >= 1080) score = 40;
    else if (height >= 720) score = 22;
    else score = -100;
  }

  if (score >= 0) {
    score += getSportsProviderReliabilityBonus(stream.sourceName, stream.sourceKind);
  }

  if (/\b(?:50|60)\s?fps\b|\b1080p?(?:50|60)\b|\b720p?(?:50|60)\b/.test(combined)) {
    score += 5;
  }
  if (typeof latencyMs === 'number' && latencyMs > 4500) {
    score -= 8;
  }
  return score;
}

export interface RankedSportsStreams {
  approved: MatchedSportStream[];
  invalid: MatchedSportStream[];
  totalApprovedCount: number;
  verifiedCount: number;
  invalidCount: number;
  lowQualityCount: number;
}

export function rankAndTrimSportsStreams(
  streams: MatchedSportStream[],
  streamHealth: Record<string, StreamProbeResult | undefined>,
  options?: { maxApproved?: number },
): RankedSportsStreams {
  const maxApproved = options?.maxApproved ?? MAX_APPROVED_SPORTS_STREAMS;
  const approvedAll: MatchedSportStream[] = [];
  const invalid: MatchedSportStream[] = [];
  let lowQualityCount = 0;

  for (const st of streams) {
    const health = st.url ? streamHealth[st.url] : undefined;
    const status = health?.status;
    if (status === 'dead' || status === 'blocked' || status === 'timeout') {
      invalid.push(st);
      continue;
    }
    const combined = `${st.cleanTitle ?? ''} ${st.channelName ?? ''} ${st.subtitle ?? ''}`;
    if (isBelow720pStream(combined, health?.detectedResolution ?? st.badges?.resolution, health?.height)) {
      lowQualityCount++;
      invalid.push(st);
      continue;
    }
    approvedAll.push(st);
  }

  // If we have plenty of confirmed >= 720p streams, drop unlabelled unknown-res streams so every slot is guaranteed >= 720p.
  const confirmedHd = approvedAll.filter((st) => {
    const health = st.url ? streamHealth[st.url] : undefined;
    const combined = `${st.cleanTitle ?? ''} ${st.channelName ?? ''} ${st.subtitle ?? ''}`;
    const h = detectStreamHeight(combined, health?.detectedResolution ?? st.badges?.resolution, health?.height);
    return h !== undefined && h >= 720;
  });
  const pool = confirmedHd.length >= 10 ? confirmedHd : approvedAll;

  pool.sort((a, b) => {
    const ha = a.url ? streamHealth[a.url] : undefined;
    const hb = b.url ? streamHealth[b.url] : undefined;
    const verifiedA = ha?.status === 'ok' ? 0 : 1;
    const verifiedB = hb?.status === 'ok' ? 0 : 1;
    if (verifiedA !== verifiedB) return verifiedA - verifiedB;

    const qA = getSportsStreamQualityScore(a, ha);
    const qB = getSportsStreamQualityScore(b, hb);
    if (qA !== qB) return qB - qA;

    if (verifiedA === 0) {
      const lA = ha?.latencyMs ?? 9999;
      const lB = hb?.latencyMs ?? 9999;
      if (lA !== lB) return lA - lB;
    }

    return b.score - a.score;
  });

  const invalidOrder: Record<string, number> = { blocked: 0, timeout: 1, dead: 2 };
  invalid.sort((a, b) => {
    const sa = (a.url ? streamHealth[a.url]?.status : undefined) ?? 'low';
    const sb = (b.url ? streamHealth[b.url]?.status : undefined) ?? 'low';
    return (invalidOrder[sa] ?? 3) - (invalidOrder[sb] ?? 3);
  });

  const approved = pool.slice(0, Math.max(0, maxApproved));
  const verifiedCount = approved.filter(
    (st) => st.url && streamHealth[st.url]?.status === 'ok',
  ).length;

  return {
    approved,
    invalid,
    totalApprovedCount: pool.length,
    verifiedCount,
    invalidCount: invalid.length,
    lowQualityCount,
  };
}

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
  'nfl-redzone': ['redzone', 'red zone', 'nfl redzone', 'nfl konferenz', 'nfl network', 'sky sports nfl'],
  'nfl-network': ['nfl network', 'sky sports nfl', 'nfl tv', 'redzone', 'red zone'],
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

const REDZONE_RE = /\bred\s*zone\b|\bredzone\b|\bnfl\s*konferenz\b|\bscott\s*hanson\b/i;
const NFL_NET_RE = /\bnfl\s*network\b|\bsky\s*sports\s*nfl\b|\bnfl\s*tv\b/i;

export function matchStreamsForGame(
  match: SportMatch,
  addonStreams: MatchedSportStream[],
  channels: M3UChannel[],
): MatchedSportStream[] {
  const isRedZone =
    match.leagueId === 'nfl-redzone' || match.id === 'nfl-redzone' || match.id === 'nfl-network';
  const wantsNetworkPrimary = match.id === 'nfl-network';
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

    if (isRedZone) {
      const hitRz = REDZONE_RE.test(nameText);
      const hitNflNet = NFL_NET_RE.test(nameText);
      if (!hitRz && !hitNflNet) continue;
      if (/\b(?:vs\.?|versus|at|v\.?)\b|@/i.test(channel.name) && !hitRz) continue;
      if (hitRz) score += wantsNetworkPrimary ? 90 : 180;
      else if (hitNflNet) score += wantsNetworkPrimary ? 180 : 90;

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
        subtitle: hitRz ? 'NFL RedZone' : 'NFL Network',
        logo: channel.logo,
        url: channel.url,
        badges: channel.badges,
        score: score + tierBonus + resolutionBonus,
        isHealthy: channel.isHealthy,
        webCompatible: isWebCompatibleUrl(channel.url),
      });
      continue;
    }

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
