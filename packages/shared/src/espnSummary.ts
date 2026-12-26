import type {
  BoxScoreCategory,
  BoxScorePlayerRow,
  LeagueTableRow,
  LineupPlayer,
  MatchCommentaryItem,
  MatchDriveGroup,
  MatchEvent,
  MatchLeaderEntry,
  MatchLeaderItem,
  MatchLineups,
  MatchPeriodScore,
  MatchPlayItem,
  MatchRosterGroup,
  MatchRosterPlayer,
  MatchStats,
  MatchTeamStatItem,
  SportKey,
  SportMatchSummary,
  TeamBoxScore,
} from './types.js';

type AnyRecord = Record<string, unknown>;

function asRecord(v: unknown): AnyRecord | null {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as AnyRecord) : null;
}

function asArray(v: unknown): unknown[] {
  return Array.isArray(v) ? v : [];
}

function asString(v: unknown): string | undefined {
  if (typeof v === 'string') {
    const trimmed = v.trim();
    return trimmed.length > 0 ? trimmed : undefined;
  }
  if (typeof v === 'number' && Number.isFinite(v)) return String(v);
  return undefined;
}

function parseNumericStat(raw?: string): number | undefined {
  if (!raw) return undefined;
  const cleaned = raw.replace(/[,%\s]/g, '');
  if (!cleaned) return undefined;
  // Handle MM:SS time of possession
  const timeMatch = cleaned.match(/^(\d+):(\d{2})$/);
  if (timeMatch) {
    return Number(timeMatch[1]) * 60 + Number(timeMatch[2]);
  }
  // Handle X-Y made/attempted efficiency (e.g., 5-12 -> 5/12 ratio percentage)
  const effMatch = cleaned.match(/^(\d+)-(\d+)$/);
  if (effMatch) {
    const made = Number(effMatch[1]);
    const att = Number(effMatch[2]);
    if (att > 0) return Math.round((made / att) * 100);
    return made;
  }
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : undefined;
}

const STAT_PRIORITY_KEYS: Record<SportKey, string[]> = {
  football: [
    'totalyards',
    'netpassingyards',
    'rushingyards',
    'firstdowns',
    'thirddowneff',
    'fourthdowneff',
    'turnovers',
    'possessiontime',
    'redzoneattempts',
    'sacksyardslost',
    'totalpenaltiesyards',
    'yardsperplay',
  ],
  redzone: [
    'totalyards',
    'netpassingyards',
    'rushingyards',
    'firstdowns',
    'thirddowneff',
    'fourthdowneff',
    'turnovers',
    'possessiontime',
    'redzoneattempts',
    'sacksyardslost',
    'totalpenaltiesyards',
    'yardsperplay',
  ],
  basketball: [
    'fieldgoalpct',
    'threepointfieldgoalpct',
    'freethrowpct',
    'totalrebounds',
    'assists',
    'steals',
    'blocks',
    'turnovers',
    'pointsinpaint',
    'fastbreakpoints',
    'offensiverebounds',
    'largestlead',
  ],
  hockey: [
    'shotstotal',
    'shotsongoal',
    'shots',
    'hits',
    'powerplaygoals',
    'powerplaypct',
    'faceoffpercent',
    'faceoffwinpercentage',
    'blockedshots',
    'takeaways',
    'giveaways',
    'penaltyminutes',
    'saves',
  ],
  baseball: [
    'hits',
    'errors',
    'homeruns',
    'strikeouts',
    'walks',
    'leftonbase',
    'stolenbases',
    'battingaverage',
    'runs',
    'doubles',
    'triples',
    'atbats',
  ],
  soccer: [
    'possessionpct',
    'possession',
    'totalshots',
    'shotsontarget',
    'woncorners',
    'corners',
    'saves',
    'foulscommitted',
    'fouls',
    'offsides',
    'accuratepasses',
    'passpct',
    'tackles',
    'yellowcards',
    'redcards',
  ],
  mma: [
    'significantstrikes',
    'totalstrikes',
    'takedowns',
    'submissionattempts',
    'knockdowns',
    'controltime',
  ],
  tennis: [
    'aces',
    'doublefaults',
    'firstservepct',
    'breakpoints',
    'winners',
    'unforcederrors',
    'totalpointswon',
  ],
  golf: ['score', 'tospar', 'thru', 'birdies', 'pars', 'bogeys'],
  racing: ['position', 'laps', 'speed', 'pitstops', 'points'],
};

const FRIENDLY_STAT_LABELS: Record<string, string> = {
  totalyards: 'Total Yards',
  netpassingyards: 'Passing Yards',
  rushingyards: 'Rushing Yards',
  firstdowns: '1st Downs',
  thirddowneff: '3rd Down Eff.',
  fourthdowneff: '4th Down Eff.',
  turnovers: 'Turnovers',
  possessiontime: 'Time of Possession',
  redzoneattempts: 'Red Zone',
  sacksyardslost: 'Sacks-Yards',
  totalpenaltiesyards: 'Penalties',
  yardsperplay: 'Yards / Play',
  fieldgoalpct: 'FG%',
  threepointfieldgoalpct: '3PT%',
  freethrowpct: 'FT%',
  totalrebounds: 'Rebounds',
  pointsinpaint: 'Points in Paint',
  fastbreakpoints: 'Fast Break Pts',
  shotstotal: 'Shots on Goal',
  shotsongoal: 'Shots on Goal',
  powerplaygoals: 'Power Play Goals',
  faceoffpercent: 'Faceoff %',
  blockedshots: 'Blocked Shots',
  penaltyminutes: 'Penalty Min.',
  leftonbase: 'Left on Base',
  stolenbases: 'Stolen Bases',
  homeruns: 'Home Runs',
  possessionpct: 'Possession',
  shotsontarget: 'On Target',
  woncorners: 'Corners',
  foulscommitted: 'Fouls',
  accuratepasses: 'Passes',
};

function periodLabel(sport: SportKey, index: number): string {
  if (sport === 'football' || sport === 'redzone' || sport === 'basketball') {
    return index < 4 ? `Q${index + 1}` : index === 4 ? 'OT' : `${index - 3}OT`;
  }
  if (sport === 'hockey') {
    return index < 3 ? `P${index + 1}` : index === 3 ? 'OT' : `${index - 2}OT`;
  }
  if (sport === 'baseball') {
    return String(index + 1);
  }
  if (sport === 'soccer') {
    return index === 0 ? '1H' : index === 1 ? '2H' : `ET${index - 1}`;
  }
  if (sport === 'mma') {
    return `R${index + 1}`;
  }
  if (sport === 'tennis') {
    return `S${index + 1}`;
  }
  return `P${index + 1}`;
}

function resolveHomeAwayPair<T>(
  entries: T[],
  getHomeAway: (e: T) => string | undefined,
  getTeamId: (e: T) => string | undefined,
  homeTeamId?: string,
  awayTeamId?: string,
): { home?: T; away?: T } {
  if (entries.length === 0) return {};
  let home: T | undefined;
  let away: T | undefined;

  if (homeTeamId) home = entries.find((e) => getTeamId(e) === homeTeamId);
  if (awayTeamId) away = entries.find((e) => getTeamId(e) === awayTeamId);

  if (!home) home = entries.find((e) => getHomeAway(e) === 'home');
  if (!away) away = entries.find((e) => getHomeAway(e) === 'away');

  if (!home && entries[0]) home = entries[0];
  if (!away && entries[1] && entries[1] !== home) away = entries[1];
  return { home, away };
}

function extractPeriodScores(
  sport: SportKey,
  root: AnyRecord,
  homeTeamId?: string,
  awayTeamId?: string,
): MatchPeriodScore[] {
  const header = asRecord(root.header);
  const comp = asRecord(asArray(header?.competitions)[0]);
  const competitors = asArray(comp?.competitors).map(asRecord).filter((x): x is AnyRecord => Boolean(x));

  const { home, away } = resolveHomeAwayPair(
    competitors,
    (c) => asString(c.homeAway),
    (c) => asString(asRecord(c.team)?.id) ?? asString(c.id),
    homeTeamId,
    awayTeamId,
  );
  if (!home || !away) return [];

  const homeLines = asArray(home.linescores).map(asRecord);
  const awayLines = asArray(away.linescores).map(asRecord);
  const count = Math.max(homeLines.length, awayLines.length);
  if (count === 0) return [];

  const scores: MatchPeriodScore[] = [];
  for (let i = 0; i < count; i++) {
    const hVal = asString(homeLines[i]?.displayValue) ?? asString(homeLines[i]?.value) ?? '-';
    const aVal = asString(awayLines[i]?.displayValue) ?? asString(awayLines[i]?.value) ?? '-';
    scores.push({
      label: periodLabel(sport, i),
      home: hVal,
      away: aVal,
    });
  }
  return scores;
}

function extractTeamStats(
  sport: SportKey,
  root: AnyRecord,
  homeTeamId?: string,
  awayTeamId?: string,
): { teamStats: MatchTeamStatItem[]; soccerStats?: MatchStats } {
  const boxscore = asRecord(root.boxscore);
  const rawTeams = asArray(boxscore?.teams).map(asRecord).filter((x): x is AnyRecord => Boolean(x));

  const { home, away } = resolveHomeAwayPair(
    rawTeams,
    (t) => asString(t.homeAway),
    (t) => asString(asRecord(t.team)?.id),
    homeTeamId,
    awayTeamId,
  );
  if (!home || !away) return { teamStats: [] };

  const statMap = new Map<string, { key: string; label: string; home: string; away: string }>();

  const readStats = (teamRec: AnyRecord, side: 'home' | 'away') => {
    for (const rawStat of asArray(teamRec.statistics)) {
      const s = asRecord(rawStat);
      if (!s) continue;
      const name = asString(s.name) ?? asString(s.abbreviation) ?? asString(s.label);
      const val = asString(s.displayValue) ?? asString(s.value);
      if (!name || val === undefined) continue;
      const key = name.toLowerCase();
      const label =
        FRIENDLY_STAT_LABELS[key] ??
        asString(s.label) ??
        name.replace(/([A-Z])/g, ' $1').replace(/^./, (ch) => ch.toUpperCase()).trim();
      const existing = statMap.get(key) ?? { key, label, home: '0', away: '0' };
      if (side === 'home') existing.home = val;
      else existing.away = val;
      statMap.set(key, existing);
    }
  };

  readStats(home, 'home');
  readStats(away, 'away');

  if (statMap.size === 0) return { teamStats: [] };

  const priority = STAT_PRIORITY_KEYS[sport] ?? [];
  const list: MatchTeamStatItem[] = Array.from(statMap.values()).map((st) => ({
    key: st.key,
    label: st.label,
    home: st.home,
    away: st.away,
    homeValue: parseNumericStat(st.home),
    awayValue: parseNumericStat(st.away),
  }));

  list.sort((a, b) => {
    const ai = priority.indexOf(a.key);
    const bi = priority.indexOf(b.key);
    const aRank = ai === -1 ? 999 : ai;
    const bRank = bi === -1 ? 999 : bi;
    if (aRank !== bRank) return aRank - bRank;
    return a.label.localeCompare(b.label);
  });

  let soccerStats: MatchStats | undefined;
  if (sport === 'soccer' && list.length > 0) {
    const num = (keys: string[], fallback = 0): number => {
      for (const k of keys) {
        const hit = statMap.get(k);
        if (hit) {
          const parsed = parseNumericStat(hit.home);
          if (parsed !== undefined) return parsed;
        }
      }
      return fallback;
    };
    const numAway = (keys: string[], fallback = 0): number => {
      for (const k of keys) {
        const hit = statMap.get(k);
        if (hit) {
          const parsed = parseNumericStat(hit.away);
          if (parsed !== undefined) return parsed;
        }
      }
      return fallback;
    };

    const possH = num(['possessionpct', 'possession'], 50);
    const possA = numAway(['possessionpct', 'possession'], Math.max(0, 100 - possH));

    soccerStats = {
      possessionHome: possH,
      possessionAway: possA,
      shotsHome: num(['totalshots', 'shots']),
      shotsAway: numAway(['totalshots', 'shots']),
      shotsOnTargetHome: num(['shotsontarget']),
      shotsOnTargetAway: numAway(['shotsontarget']),
      bigChancesHome: 0,
      bigChancesAway: 0,
      cornersHome: num(['woncorners', 'corners']),
      cornersAway: numAway(['woncorners', 'corners']),
      passesHome: num(['accuratepasses', 'passes']),
      passesAway: numAway(['accuratepasses', 'passes']),
      passAccuracyHome: num(['passpct']),
      passAccuracyAway: numAway(['passpct']),
      tacklesHome: num(['tackles']),
      tacklesAway: numAway(['tackles']),
      savesHome: num(['saves']),
      savesAway: numAway(['saves']),
      foulsHome: num(['foulscommitted', 'fouls']),
      foulsAway: numAway(['foulscommitted', 'fouls']),
      offsidesHome: num(['offsides']),
      offsidesAway: numAway(['offsides']),
    };
  }

  return { teamStats: list, soccerStats };
}

function toLeaderEntry(rec: AnyRecord | null): MatchLeaderEntry | undefined {
  if (!rec) return undefined;
  const athlete = asRecord(rec.athlete);
  const name = asString(athlete?.shortName) ?? asString(athlete?.displayName) ?? asString(rec.displayName);
  const value = asString(rec.displayValue) ?? asString(rec.value);
  if (!name || !value) return undefined;
  return {
    name,
    value,
    position: asString(asRecord(athlete?.position)?.abbreviation),
    jersey: asString(athlete?.jersey),
    headshot: asString(asRecord(athlete?.headshot)?.href),
  };
}

function extractLeaders(
  root: AnyRecord,
  homeTeamId?: string,
  awayTeamId?: string,
): MatchLeaderItem[] {
  const rawLeaders = asArray(root.leaders).map(asRecord).filter((x): x is AnyRecord => Boolean(x));
  if (rawLeaders.length === 0) return [];

  const { home, away } = resolveHomeAwayPair(
    rawLeaders,
    (t) => asString(t.homeAway),
    (t) => asString(asRecord(t.team)?.id),
    homeTeamId,
    awayTeamId,
  );

  const byCat = new Map<string, MatchLeaderItem>();
  const ingest = (teamRec: AnyRecord | undefined, side: 'home' | 'away') => {
    if (!teamRec) return;
    for (const rawCat of asArray(teamRec.leaders)) {
      const cat = asRecord(rawCat);
      if (!cat) continue;
      const category = asString(cat.displayName) ?? asString(cat.name);
      if (!category) continue;
      const top = toLeaderEntry(asRecord(asArray(cat.leaders)[0]));
      if (!top) continue;
      const entry = byCat.get(category) ?? { category };
      if (side === 'home') entry.home = top;
      else entry.away = top;
      byCat.set(category, entry);
    }
  };

  ingest(home, 'home');
  ingest(away, 'away');
  return Array.from(byCat.values()).slice(0, 6);
}

function extractRoster(
  sport: SportKey,
  root: AnyRecord,
  homeTeamId?: string,
  awayTeamId?: string,
): { roster?: MatchRosterGroup; soccerLineups?: MatchLineups } {
  const rawRosters = asArray(root.rosters).map(asRecord).filter((x): x is AnyRecord => Boolean(x));

  if (rawRosters.length > 0) {
    const { home, away } = resolveHomeAwayPair(
      rawRosters,
      (r) => asString(r.homeAway),
      (r) => asString(asRecord(r.team)?.id),
      homeTeamId,
      awayTeamId,
    );

    const mapRoster = (rec: AnyRecord | undefined): MatchRosterPlayer[] => {
      if (!rec) return [];
      const out: MatchRosterPlayer[] = [];
      for (const rawItem of asArray(rec.roster)) {
        const item = asRecord(rawItem);
        if (!item) continue;
        const athlete = asRecord(item.athlete);
        const name = asString(athlete?.shortName) ?? asString(athlete?.displayName);
        if (!name) continue;
        const stats = asArray(item.stats)
          .map((s) => asRecord(s))
          .filter((s): s is AnyRecord => Boolean(s))
          .slice(0, 2)
          .map((s) => `${asString(s.abbreviation) ?? ''} ${asString(s.displayValue) ?? ''}`.trim())
          .filter(Boolean)
          .join(' · ');
        out.push({
          id: asString(athlete?.id) ?? `${name}-${out.length}`,
          name,
          jersey: asString(item.jersey) ?? asString(athlete?.jersey),
          position: asString(asRecord(item.position)?.abbreviation) ?? asString(asRecord(athlete?.position)?.abbreviation),
          starter: Boolean(item.starter),
          statLine: stats || undefined,
          headshot: asString(asRecord(athlete?.headshot)?.href),
        });
      }
      return out.sort((a, b) => (a.starter === b.starter ? 0 : a.starter ? -1 : 1)).slice(0, 18);
    };

    const homePlayers = mapRoster(home);
    const awayPlayers = mapRoster(away);
    if (homePlayers.length > 0 || awayPlayers.length > 0) {
      let soccerLineups: MatchLineups | undefined;
      if (sport === 'soccer') {
        const homeStarters = homePlayers.filter((p) => p.starter).slice(0, 11);
        const awayStarters = awayPlayers.filter((p) => p.starter).slice(0, 11);
        if (homeStarters.length >= 7 && awayStarters.length >= 7) {
          const placeTeam = (players: MatchRosterPlayer[], side: 'home' | 'away'): LineupPlayer[] => {
            const slots = [
              [8, 50],
              [20, 20], [20, 40], [20, 60], [20, 80],
              [31, 28], [31, 50], [31, 72],
              [42, 24], [42, 50], [42, 76],
            ];
            return players.map((p, idx) => {
              const slot = slots[idx] ?? [28, 50];
              return {
                id: p.id,
                name: p.name,
                number: p.jersey ?? String(idx + 1),
                position: p.position ?? '',
                x: side === 'home' ? slot[0] : 100 - slot[0],
                y: slot[1],
                avatar: p.headshot,
              };
            });
          };
          soccerLineups = {
            homeFormation: asString(home?.formation) ?? 'XI',
            awayFormation: asString(away?.formation) ?? 'XI',
            homeStarters: placeTeam(homeStarters, 'home'),
            awayStarters: placeTeam(awayStarters, 'away'),
          };
        }
      }

      return {
        roster: {
          home: homePlayers,
          away: awayPlayers,
          homeLabel: asString(asRecord(home?.team)?.shortDisplayName) ?? asString(asRecord(home?.team)?.displayName),
          awayLabel: asString(asRecord(away?.team)?.shortDisplayName) ?? asString(asRecord(away?.team)?.displayName),
        },
        soccerLineups,
      };
    }
  }

  // Fallback to boxscore.players for NFL / NBA / NHL / MLB top performers
  const boxscore = asRecord(root.boxscore);
  const rawPlayers = asArray(boxscore?.players).map(asRecord).filter((x): x is AnyRecord => Boolean(x));
  if (rawPlayers.length === 0) return {};

  const { home, away } = resolveHomeAwayPair(
    rawPlayers,
    (p) => asString(p.homeAway),
    (p) => asString(asRecord(p.team)?.id),
    homeTeamId,
    awayTeamId,
  );

  const mapBoxPlayers = (teamRec: AnyRecord | undefined): MatchRosterPlayer[] => {
    if (!teamRec) return [];
    const seen = new Set<string>();
    const out: MatchRosterPlayer[] = [];
    for (const rawGrp of asArray(teamRec.statistics)) {
      const grp = asRecord(rawGrp);
      if (!grp) continue;
      const keys = asArray(grp.labels).map((l) => asString(l) ?? '').filter(Boolean);
      const grpName = asString(grp.name);
      for (const rawAth of asArray(grp.athletes).slice(0, 5)) {
        const athRec = asRecord(rawAth);
        const athlete = asRecord(athRec?.athlete);
        const id = asString(athlete?.id);
        const name = asString(athlete?.shortName) ?? asString(athlete?.displayName);
        if (!name || !id || seen.has(id)) continue;
        seen.add(id);
        const vals = asArray(athRec?.stats).map((v) => asString(v) ?? '');
        const statPairs = vals
          .slice(0, 3)
          .map((v, idx) => (v ? `${keys[idx] ? `${keys[idx]} ` : ''}${v}` : ''))
          .filter(Boolean)
          .join(' · ');
        out.push({
          id,
          name,
          jersey: asString(athlete?.jersey),
          position: asString(asRecord(athlete?.position)?.abbreviation) ?? grpName,
          starter: Boolean(athRec?.starter),
          statLine: statPairs || undefined,
          headshot: asString(asRecord(athlete?.headshot)?.href),
        });
        if (out.length >= 12) return out;
      }
    }
    return out;
  };

  const homePlayers = mapBoxPlayers(home);
  const awayPlayers = mapBoxPlayers(away);
  if (homePlayers.length === 0 && awayPlayers.length === 0) return {};
  return {
    roster: {
      home: homePlayers,
      away: awayPlayers,
      homeLabel: asString(asRecord(home?.team)?.shortDisplayName) ?? asString(asRecord(home?.team)?.displayName),
      awayLabel: asString(asRecord(away?.team)?.shortDisplayName) ?? asString(asRecord(away?.team)?.displayName),
    },
  };
}

const BOX_CATEGORY_LABELS: Record<string, string> = {
  passing: 'Passing',
  rushing: 'Rushing',
  receiving: 'Receiving',
  fumbles: 'Fumbles',
  defensive: 'Defense',
  interceptions: 'Interceptions',
  kickreturns: 'Kick Returns',
  puntreturns: 'Punt Returns',
  kicking: 'Kicking',
  punting: 'Punting',
  batting: 'Batting',
  pitching: 'Pitching',
  skaters: 'Skaters',
  forwards: 'Forwards',
  defenses: 'Defensemen',
  goalies: 'Goalies',
  athletes: 'Players',
  players: 'Players',
};

function formatBoxCategoryLabel(name: string, displayName?: string): string {
  if (displayName && displayName.trim()) return displayName.trim();
  const key = name.toLowerCase();
  if (BOX_CATEGORY_LABELS[key]) return BOX_CATEGORY_LABELS[key];
  return name.replace(/([A-Z])/g, ' $1').replace(/^./, (ch) => ch.toUpperCase()).trim();
}

function asNumber(v: unknown): number | undefined {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && v.trim() !== '') {
    const n = Number(v);
    if (Number.isFinite(n)) return n;
  }
  return undefined;
}

function formatPlayPeriod(sport: SportKey, num?: number): string | undefined {
  if (!num || num <= 0) return undefined;
  return periodLabel(sport, num - 1);
}

function parseSinglePlay(
  sport: SportKey,
  raw: unknown,
  fallbackId: string,
  homeTeamId?: string,
  fallbackTeam?: 'home' | 'away',
  fallbackTeamAbbr?: string,
  teamAbbrById?: Record<string, string>,
): MatchPlayItem | null {
  const p = asRecord(raw);
  if (!p) return null;
  const text = asString(p.text) ?? asString(asRecord(p.type)?.text);
  if (!text) return null;
  const teamRec = asRecord(p.team);
  const teamId = asString(teamRec?.id) ?? asString(asRecord(p.start)?.team && asRecord(asRecord(p.start)?.team)?.id);
  const team: 'home' | 'away' | undefined =
    teamId && homeTeamId
      ? teamId === homeTeamId
        ? 'home'
        : 'away'
      : fallbackTeam;
  const periodNum = asNumber(asRecord(p.period)?.number);
  const isScoring = Boolean(p.scoringPlay);
  const typeText = asString(asRecord(p.type)?.text);
  const isKeyPlay =
    isScoring ||
    /\b(touchdown|field goal|interception|fumble|sack|penalty|goal|home run|double|triple|steal|block|3-pt|three point|dunk|turnover|red card|yellow card|knockdown|takedown|submission)\b/i.test(
      `${typeText ?? ''} ${text}`,
    );

  return {
    id: asString(p.id) ?? fallbackId,
    period: formatPlayPeriod(sport, periodNum),
    clock: asString(asRecord(p.clock)?.displayValue),
    team,
    teamAbbr:
      asString(teamRec?.abbreviation) ??
      (teamId && teamAbbrById ? teamAbbrById[teamId] : undefined) ??
      fallbackTeamAbbr,
    downDistance:
      asString(asRecord(p.start)?.downDistanceText) ??
      asString(asRecord(p.start)?.shortDownDistanceText),
    type: typeText,
    text,
    homeScore: asNumber(p.homeScore),
    awayScore: asNumber(p.awayScore),
    isScoring,
    isKeyPlay,
  };
}

function extractDrivesAndPlays(
  sport: SportKey,
  root: AnyRecord,
  homeTeamId?: string,
  teamAbbrById?: Record<string, string>,
): { drives: MatchDriveGroup[]; plays: MatchPlayItem[] } {
  const drives: MatchDriveGroup[] = [];
  const flatPlays: MatchPlayItem[] = [];

  const drivesRec = asRecord(root.drives);
  const rawDrives = [
    ...asArray(drivesRec?.previous),
    ...(asRecord(drivesRec?.current) ? [drivesRec?.current] : []),
  ];

  if (rawDrives.length > 0) {
    for (let di = 0; di < rawDrives.length; di++) {
      const d = asRecord(rawDrives[di]);
      if (!d) continue;
      const teamRec = asRecord(d.team);
      const teamId = asString(teamRec?.id);
      const teamSide: 'home' | 'away' | undefined =
        teamId && homeTeamId ? (teamId === homeTeamId ? 'home' : 'away') : undefined;
      const teamAbbr =
        asString(teamRec?.abbreviation) ??
        (teamId && teamAbbrById ? teamAbbrById[teamId] : undefined);
      const teamLogo =
        asString(asArray(teamRec?.logos).map((l) => asRecord(l)?.href)[0]) ??
        asString(teamRec?.logo);
      const drivePlays: MatchPlayItem[] = [];
      const rawPlays = asArray(d.plays);
      for (let pi = 0; pi < rawPlays.length; pi++) {
        const parsed = parseSinglePlay(
          sport,
          rawPlays[pi],
          `d${di}-p${pi}`,
          homeTeamId,
          teamSide,
          teamAbbr,
          teamAbbrById,
        );
        if (parsed) {
          drivePlays.push(parsed);
          flatPlays.push(parsed);
        }
      }
      if (drivePlays.length === 0 && !asString(d.description)) continue;
      drives.push({
        id: asString(d.id) ?? `drive-${di}`,
        team: teamSide,
        teamAbbr,
        teamName: asString(teamRec?.shortDisplayName) ?? asString(teamRec?.displayName),
        teamLogo,
        description: asString(d.description),
        result: asString(d.displayResult) ?? asString(d.result),
        isScore: Boolean(d.isScore),
        plays: drivePlays,
      });
    }
  } else {
    const rawPlays = asArray(root.plays);
    for (let i = 0; i < rawPlays.length; i++) {
      const parsed = parseSinglePlay(
        sport,
        rawPlays[i],
        `pl-${i}`,
        homeTeamId,
        undefined,
        undefined,
        teamAbbrById,
      );
      if (parsed) flatPlays.push(parsed);
    }
  }

  // Keep newest plays first for quick live reading; drives newest-first with plays chronological inside each drive
  return {
    drives: drives.reverse(),
    plays: flatPlays.slice(-400).reverse(),
  };
}

function extractBoxScore(
  root: AnyRecord,
  homeTeamId?: string,
  awayTeamId?: string,
): TeamBoxScore[] {
  const boxscore = asRecord(root.boxscore);
  const rawPlayers = asArray(boxscore?.players)
    .map(asRecord)
    .filter((x): x is AnyRecord => Boolean(x));
  if (rawPlayers.length === 0) return [];

  const { home, away } = resolveHomeAwayPair(
    rawPlayers,
    (p) => asString(p.homeAway),
    (p) => asString(asRecord(p.team)?.id),
    homeTeamId,
    awayTeamId,
  );

  const buildTeamBox = (teamRec: AnyRecord | undefined, side: 'home' | 'away'): TeamBoxScore | null => {
    if (!teamRec) return null;
    const team = asRecord(teamRec.team);
    const categories: BoxScoreCategory[] = [];
    for (const rawGrp of asArray(teamRec.statistics)) {
      const grp = asRecord(rawGrp);
      if (!grp) continue;
      const athletes = asArray(grp.athletes).map(asRecord).filter((a): a is AnyRecord => Boolean(a));
      if (athletes.length === 0) continue;
      const columns = asArray(grp.labels)
        .map((l) => asString(l) ?? '')
        .filter((s) => s.length > 0);
      const grpName = asString(grp.name) ?? `cat-${categories.length}`;
      const grpLabel = formatBoxCategoryLabel(grpName, asString(grp.text) ?? asString(grp.displayName));
      const rows: BoxScorePlayerRow[] = [];
      for (let i = 0; i < athletes.length; i++) {
        const athRec = athletes[i];
        const ath = asRecord(athRec.athlete);
        const name = asString(ath?.displayName) ?? asString(ath?.shortName);
        if (!name) continue;
        const stats = asArray(athRec.stats).map((v) => asString(v) ?? '-');
        const didNotPlay = Boolean(athRec.didNotPlay);
        rows.push({
          id: asString(ath?.id) ?? `${grpName}-${i}`,
          name,
          jersey: asString(ath?.jersey),
          position: asString(asRecord(ath?.position)?.abbreviation),
          headshot: asString(asRecord(ath?.headshot)?.href),
          starter: Boolean(athRec.starter),
          stats,
          note: didNotPlay ? asString(athRec.reason) ?? 'DNP' : undefined,
        });
      }
      if (rows.length === 0) continue;
      const totalsRaw = asArray(grp.totals).map((v) => asString(v) ?? '');
      const hasTotals = totalsRaw.some((v) => v.length > 0);
      categories.push({
        name: grpName,
        label: grpLabel,
        columns,
        rows,
        totals: hasTotals ? totalsRaw : undefined,
      });
    }
    if (categories.length === 0) return null;
    return {
      teamId: asString(team?.id),
      teamName: asString(team?.displayName) ?? asString(team?.shortDisplayName) ?? (side === 'home' ? 'Home' : 'Away'),
      teamAbbr: asString(team?.abbreviation),
      teamLogo: asString(team?.logo),
      side,
      categories,
    };
  };

  const out: TeamBoxScore[] = [];
  const awayBox = buildTeamBox(away, 'away');
  const homeBox = buildTeamBox(home, 'home');
  if (awayBox) out.push(awayBox);
  if (homeBox) out.push(homeBox);
  return out;
}

function extractEventsAndCommentary(
  root: AnyRecord,
  homeTeamId?: string,
): { events: MatchEvent[]; commentary: MatchCommentaryItem[] } {
  const events: MatchEvent[] = [];
  const commentary: MatchCommentaryItem[] = [];

  for (const raw of asArray(root.scoringPlays).slice(-25)) {
    const p = asRecord(raw);
    if (!p) continue;
    const text = asString(p.text) ?? asString(asRecord(p.type)?.text) ?? 'Scoring play';
    const clock = asString(asRecord(p.clock)?.displayValue) ?? '';
    const periodNum = asString(asRecord(p.period)?.number);
    const minute = periodNum ? `P${periodNum} ${clock}`.trim() : clock || 'Play';
    const teamId = asString(asRecord(p.team)?.id);
    const team: 'home' | 'away' = teamId && homeTeamId && teamId !== homeTeamId ? 'away' : 'home';
    const id = asString(p.id) ?? `sp-${events.length}`;
    events.push({
      id,
      minute,
      team,
      type: 'goal',
      player: asString(asRecord(p.type)?.text) ?? 'Score',
      detail: text,
    });
    commentary.push({
      id: `c-${id}`,
      minute,
      text,
      isHighlight: true,
    });
  }

  for (const raw of asArray(root.keyEvents).slice(-25)) {
    const k = asRecord(raw);
    if (!k) continue;
    const text = asString(k.text) ?? asString(asRecord(k.type)?.text);
    if (!text) continue;
    const clock = asString(asRecord(k.clock)?.displayValue) ?? asString(k.shortText) ?? 'Event';
    const teamId = asString(asRecord(k.team)?.id);
    const team: 'home' | 'away' = teamId && homeTeamId && teamId !== homeTeamId ? 'away' : 'home';
    const typeText = (asString(asRecord(k.type)?.text) ?? '').toLowerCase();
    const evType: MatchEvent['type'] = typeText.includes('red')
      ? 'red_card'
      : typeText.includes('yellow')
        ? 'yellow_card'
        : typeText.includes('sub')
          ? 'substitution'
          : typeText.includes('var')
            ? 'var'
            : 'goal';
    const id = asString(k.id) ?? `ke-${events.length}`;
    events.push({
      id,
      minute: clock,
      team,
      type: evType,
      player: asString(asRecord(asArray(k.participants)[0])?.athlete)
        ? asString(asRecord(asRecord(asArray(k.participants)[0])?.athlete)?.displayName) ?? asString(asRecord(k.type)?.text) ?? 'Event'
        : asString(asRecord(k.type)?.text) ?? 'Event',
      detail: text,
    });
    commentary.push({
      id: `kc-${id}`,
      minute: clock,
      text,
      isHighlight: evType === 'goal' || evType === 'red_card',
    });
  }

  // Fallback to drives/plays for football when scoringPlays empty
  if (commentary.length === 0) {
    const drives = asRecord(root.drives);
    for (const rawDrive of asArray(drives?.previous).slice(-8)) {
      const d = asRecord(rawDrive);
      const desc = asString(d?.description);
      const result = asString(d?.displayResult) ?? asString(d?.result);
      if (!desc) continue;
      commentary.push({
        id: asString(d?.id) ?? `dr-${commentary.length}`,
        minute: result ?? 'Drive',
        text: desc,
        isHighlight: Boolean(d?.isScore),
      });
    }
  }

  return {
    events: events.slice(-30).reverse(),
    commentary: commentary.slice(-35).reverse(),
  };
}

function sortStandingsRows(sport: SportKey, rows: LeagueTableRow[]): LeagueTableRow[] {
  const sorted = [...rows].sort((a, b) => {
    if (sport === 'soccer') {
      if (b.points !== a.points) return b.points - a.points;
      if (b.goalDiff !== a.goalDiff) return b.goalDiff - a.goalDiff;
      if (b.won !== a.won) return b.won - a.won;
      return a.lost - b.lost;
    }
    if (b.won !== a.won) return b.won - a.won;
    if (a.lost !== b.lost) return a.lost - b.lost;
    if (b.drawn !== a.drawn) return b.drawn - a.drawn;
    if ((b.winPct ?? -1) !== (a.winPct ?? -1)) return (b.winPct ?? -1) - (a.winPct ?? -1);
    if (b.goalDiff !== a.goalDiff) return b.goalDiff - a.goalDiff;
    return b.points - a.points;
  });
  return sorted.map((row, idx) => ({ ...row, rank: idx + 1 }));
}

function extractTable(
  sport: SportKey,
  root: AnyRecord,
): { table: LeagueTableRow[]; tableGroups: Array<{ name: string; rows: LeagueTableRow[] }> } {
  const standings = asRecord(root.standings);
  const groups = asArray(standings?.groups);
  const tableGroups: Array<{ name: string; rows: LeagueTableRow[] }> = [];
  const allRowsMap = new Map<string, LeagueTableRow>();

  for (const rawGroup of groups) {
    const g = asRecord(rawGroup);
    if (!g) continue;
    const divisionName =
      asString(g.header) ?? asString(g.name) ?? asString(g.abbreviation) ?? `Group ${tableGroups.length + 1}`;
    const entries = asArray(asRecord(g.standings)?.entries);
    const groupRows: LeagueTableRow[] = [];

    for (const rawEntry of entries) {
      const e = asRecord(rawEntry);
      if (!e) continue;
      const stats = new Map<string, number>();
      for (const rawStat of asArray(e.stats)) {
        const s = asRecord(rawStat);
        const name = asString(s?.name)?.toLowerCase();
        const val = typeof s?.value === 'number' ? s.value : Number(s?.displayValue);
        if (name && Number.isFinite(val)) stats.set(name, val);
      }
      const teamName = asString(e.team) ?? asString(asRecord(e.team)?.displayName) ?? 'Team';
      const teamId = asString(e.id) ?? asString(asRecord(e.team)?.id) ?? `${divisionName}-${groupRows.length}`;
      const row: LeagueTableRow = {
        rank: stats.get('rank') ?? groupRows.length + 1,
        teamId,
        teamName,
        teamLogo: asString(asArray(e.logo)[0]),
        division: divisionName,
        winPct: stats.get('winpercent') ?? stats.get('winpct'),
        played:
          stats.get('gamesplayed') ??
          (stats.get('wins') ?? 0) + (stats.get('losses') ?? 0) + (stats.get('ties') ?? 0),
        won: stats.get('wins') ?? 0,
        drawn: stats.get('ties') ?? stats.get('draws') ?? 0,
        lost: stats.get('losses') ?? 0,
        goalDiff: stats.get('pointdifferential') ?? stats.get('differential') ?? 0,
        points: stats.get('points') ?? stats.get('wins') ?? 0,
      };
      groupRows.push(row);
      const dedupeKey = teamName.toLowerCase();
      if (!allRowsMap.has(dedupeKey)) {
        allRowsMap.set(dedupeKey, row);
      }
    }

    if (groupRows.length > 0) {
      tableGroups.push({
        name: divisionName,
        rows: sortStandingsRows(sport, groupRows),
      });
    }
  }

  const table = sortStandingsRows(sport, Array.from(allRowsMap.values())).slice(0, 32);
  return { table, tableGroups };
}

export function parseEspnMatchSummary(
  sport: SportKey,
  raw: unknown,
  homeTeamId?: string,
  awayTeamId?: string,
): SportMatchSummary {
  const root = asRecord(raw);
  if (!root) {
    return {
      sport,
      periodScores: [],
      teamStats: [],
      leaders: [],
      events: [],
      commentary: [],
      table: [],
    };
  }

  // Infer homeTeamId/awayTeamId and abbreviation map from header
  let resolvedHomeId = homeTeamId;
  let resolvedAwayId = awayTeamId;
  const headerComp = asRecord(asArray(asRecord(root.header)?.competitions)[0]);
  const comps = asArray(headerComp?.competitors).map(asRecord).filter((x): x is AnyRecord => Boolean(x));
  const teamAbbrById: Record<string, string> = {};
  for (const c of comps) {
    const team = asRecord(c.team);
    const id = asString(team?.id);
    const abbr = asString(team?.abbreviation);
    if (id && abbr) teamAbbrById[id] = abbr;
  }
  if (!resolvedHomeId) {
    resolvedHomeId = asString(asRecord(comps.find((c) => asString(c.homeAway) === 'home')?.team)?.id);
  }
  if (!resolvedAwayId) {
    resolvedAwayId = asString(asRecord(comps.find((c) => asString(c.homeAway) === 'away')?.team)?.id);
  }

  const periodScores = extractPeriodScores(sport, root, resolvedHomeId, resolvedAwayId);
  const { teamStats, soccerStats } = extractTeamStats(sport, root, resolvedHomeId, resolvedAwayId);
  const leaders = extractLeaders(root, resolvedHomeId, resolvedAwayId);
  const { roster, soccerLineups } = extractRoster(sport, root, resolvedHomeId, resolvedAwayId);
  const { events, commentary } = extractEventsAndCommentary(root, resolvedHomeId);
  const { drives, plays } = extractDrivesAndPlays(sport, root, resolvedHomeId, teamAbbrById);
  const boxScore = extractBoxScore(root, resolvedHomeId, resolvedAwayId);
  const { table, tableGroups } = extractTable(sport, root);

  const gameInfo = asRecord(root.gameInfo);
  const venue = asString(asRecord(gameInfo?.venue)?.fullName) ?? asString(asRecord(headerComp?.venue)?.fullName);
  const attendanceRaw = gameInfo?.attendance;
  const attendance = typeof attendanceRaw === 'number' && Number.isFinite(attendanceRaw) ? attendanceRaw : undefined;

  const broadcasts = asArray(headerComp?.broadcasts)
    .map((b) => asRecord(b))
    .flatMap((b) => asArray(b?.names).map(asString))
    .filter((s): s is string => Boolean(s));
  const broadcast = broadcasts.length > 0 ? Array.from(new Set(broadcasts)).slice(0, 3).join(', ') : undefined;

  return {
    sport,
    periodScores,
    teamStats,
    leaders,
    roster,
    events,
    commentary,
    plays: plays.length > 0 ? plays : undefined,
    drives: drives.length > 0 ? drives : undefined,
    boxScore: boxScore.length > 0 ? boxScore : undefined,
    table,
    tableGroups,
    venue,
    broadcast,
    attendance,
    soccerStats,
    soccerLineups,
  };
}
