import React, { useMemo, useState } from 'react';
import { Bell, ChevronDown, ChevronRight, LayoutGrid, Pin, Play, Search, Star, X } from 'lucide-react';
import {
  sportLeagueKey,
  type MatchPlayItem,
  type MatchedSportStream,
  type SportMatch,
  type SportMatchSummary,
  type StreamProbeResult,
} from '@normandy/shared';
import { SportsPitchStats } from './SportsPitchStats';
import { useAppStore } from '../store/useAppStore';

export type ModalTab =
  | 'channels'
  | 'stats'
  | 'boxscore'
  | 'lineups'
  | 'events'
  | 'commentary'
  | 'table'
  | 'h2h';

interface SportsMatchModalProps {
  match: SportMatch;
  summary?: SportMatchSummary | null;
  loadingSummary?: boolean;
  streams: MatchedSportStream[];
  streamHealth?: Record<string, StreamProbeResult>;
  probingStreams?: boolean;
  deadCount?: number;
  verifiedCount?: number;
  verifiedOnly?: boolean;
  onToggleVerifiedOnly?: () => void;
  hideDeadStreams?: boolean;
  onToggleHideDead?: () => void;
  onRecheckHealth?: () => void;
  initialTab?: ModalTab;
  onWatchStream: (stream: MatchedSportStream) => void;
  onToggleMultiView?: (stream: MatchedSportStream) => void;
  multiViewStreamIds?: string[];
  multiViewCount?: number;
  onOpenMultiView?: () => void;
  onClose: () => void;
}

function StatComparisonBar({
  label,
  home,
  away,
}: {
  label: string;
  home: number;
  away: number;
}) {
  const total = Math.max(1, home + away);
  const homePct = Math.round((home / total) * 100);
  const awayPct = 100 - homePct;

  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between text-xs">
        <span className="font-semibold text-white">{home}</span>
        <span className="text-zinc-400">{label}</span>
        <span className="font-semibold text-white">{away}</span>
      </div>
      <div className="flex h-1.5 overflow-hidden rounded-full bg-zinc-800">
        <div style={{ width: `${homePct}%` }} className="bg-white/85" />
        <div style={{ width: `${awayPct}%` }} className="bg-zinc-500" />
      </div>
    </div>
  );
}

export const SportsMatchModal: React.FC<SportsMatchModalProps> = ({
  match,
  summary,
  loadingSummary,
  streams,
  streamHealth,
  probingStreams,
  deadCount = 0,
  verifiedCount = 0,
  verifiedOnly = false,
  onToggleVerifiedOnly,
  hideDeadStreams = true,
  onToggleHideDead,
  onRecheckHealth,
  initialTab = 'stats',
  onWatchStream,
  onToggleMultiView,
  multiViewStreamIds = [],
  multiViewCount = 0,
  onOpenMultiView,
  onClose,
}) => {
  const {
    pinnedMatch,
    setPinnedMatch,
    followedTeams,
    toggleFollowTeam,
    favoriteLeagues,
    toggleFavoriteLeague,
  } = useAppStore();
  const [activeTab, setActiveTab] = useState<ModalTab>(initialTab);
  const [standingsView, setStandingsView] = useState<'divisions' | 'overall'>('divisions');
  const [playFilter, setPlayFilter] = useState<'all' | 'scoring' | 'drives'>('all');
  const [playOrder, setPlayOrder] = useState<'newest' | 'oldest'>('newest');
  const [playSearch, setPlaySearch] = useState('');
  const [expandedDriveIds, setExpandedDriveIds] = useState<Set<string>>(() => new Set());
  const [drivesInitialized, setDrivesInitialized] = useState(false);
  const [boxTeamSide, setBoxTeamSide] = useState<'away' | 'home'>('away');
  const [boxCategory, setBoxCategory] = useState<string>('all');

  const isPinned = pinnedMatch?.id === match.id;
  const isFollowingHome = followedTeams.includes(match.home.id);
  const leagueKey = sportLeagueKey(match.sport, match.leagueId);
  const isFavoriteLeague = favoriteLeagues.includes(leagueKey);
  const topStream = streams[0];

  const tabs: Array<{ id: ModalTab; label: string }> = [
    { id: 'channels', label: 'Channels' },
    { id: 'stats', label: 'Stats' },
    { id: 'boxscore', label: 'Box Score' },
    { id: 'lineups', label: match.sport === 'soccer' ? 'Lineups' : 'Roster' },
    { id: 'events', label: match.sport === 'soccer' ? 'Events' : 'Scoring Plays' },
    { id: 'commentary', label: 'Plays' },
    { id: 'table', label: match.sport === 'soccer' ? 'Table' : 'Standings' },
    { id: 'h2h', label: 'Head to head' },
  ];

  const periodScores = summary?.periodScores ?? [];
  const teamStats = summary?.teamStats ?? [];
  const eventsList = summary?.events?.length ? summary.events : match.events ?? [];
  const commentaryList = summary?.commentary?.length
    ? summary.commentary
    : match.commentary ?? [];
  const playsList = summary?.plays ?? [];
  const drivesList = summary?.drives ?? [];
  const boxScoreTeams = summary?.boxScore ?? [];
  const tableRows = summary?.table?.length ? summary.table : match.table ?? [];

  const scoringPlaysCount = useMemo(
    () => playsList.filter((p) => p.isScoring).length,
    [playsList],
  );

  // drivesList is already newest-first from parseEspnMatchSummary
  const orderedDrives = useMemo(
    () => (playOrder === 'newest' ? drivesList : [...drivesList].reverse()),
    [drivesList, playOrder],
  );

  const filteredPlays = useMemo(() => {
    const q = playSearch.trim().toLowerCase();
    const base = playFilter === 'scoring' ? playsList.filter((p) => p.isScoring) : playsList;
    const searched = q
      ? base.filter((p) => {
          const hay = [p.text, p.teamAbbr, p.type, p.downDistance, p.period, p.clock]
            .filter(Boolean)
            .join(' ')
            .toLowerCase();
          return hay.includes(q);
        })
      : base;
    return playOrder === 'newest' ? searched : [...searched].reverse();
  }, [playsList, playFilter, playSearch, playOrder]);

  const activeDriveIds = useMemo(() => {
    if (drivesInitialized || drivesList.length === 0) return expandedDriveIds;
    const newest = drivesList[0];
    return newest ? new Set([newest.id]) : expandedDriveIds;
  }, [drivesInitialized, drivesList, expandedDriveIds]);

  const toggleDriveExpanded = (id: string) => {
    const base = drivesInitialized
      ? new Set(expandedDriveIds)
      : new Set(activeDriveIds);
    if (base.has(id)) base.delete(id);
    else base.add(id);
    setDrivesInitialized(true);
    setExpandedDriveIds(base);
  };

  const activeBoxTeam =
    boxScoreTeams.find((t) => t.side === boxTeamSide) ?? boxScoreTeams[0] ?? null;

  const visibleBoxCategories = useMemo(() => {
    if (!activeBoxTeam) return [];
    if (boxCategory === 'all') return activeBoxTeam.categories;
    const matched = activeBoxTeam.categories.filter((c) => c.name === boxCategory);
    return matched.length > 0 ? matched : activeBoxTeam.categories;
  }, [activeBoxTeam, boxCategory]);

  const renderPlayRow = (p: MatchPlayItem, compact = false) => {
    const clockLabel = [p.period, p.clock].filter(Boolean).join(' ');
    const hasScore =
      typeof p.awayScore === 'number' && typeof p.homeScore === 'number';
    return (
      <div
        key={p.id}
        className={`rounded-xl border px-3.5 py-2.5 text-xs ${
          p.isScoring
            ? 'border-emerald-400/45 bg-emerald-500/10 text-white'
            : p.isKeyPlay
              ? 'border-amber-400/35 bg-amber-500/10 text-zinc-100'
              : compact
                ? 'border-white/5 bg-zinc-950/60 text-zinc-200'
                : 'border-white/10 bg-zinc-900/70 text-zinc-200'
        }`}
      >
        <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {clockLabel && (
              <span className="rounded bg-white/10 px-1.5 py-0.5 text-[10px] font-bold tabular-nums text-white">
                {clockLabel}
              </span>
            )}
            {p.teamAbbr && (
              <span className="rounded bg-zinc-800 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-zinc-200">
                {p.teamAbbr}
              </span>
            )}
            {p.downDistance && (
              <span className="text-[10px] font-medium text-zinc-400">
                {p.downDistance}
              </span>
            )}
            {p.isScoring && (
              <span className="rounded bg-emerald-400/20 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wider text-emerald-300">
                Score
              </span>
            )}
            {!p.isScoring && p.isKeyPlay && (
              <span className="rounded bg-amber-400/20 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wider text-amber-300">
                Key Play
              </span>
            )}
          </div>
          {hasScore && (
            <span className="shrink-0 rounded bg-black/40 px-2 py-0.5 text-[10px] font-bold tabular-nums text-zinc-200">
              {match.away.shortName} {p.awayScore} – {p.homeScore} {match.home.shortName}
            </span>
          )}
        </div>
        <p className="leading-relaxed text-zinc-100">{p.text}</p>
      </div>
    );
  };
  const periodTitle =
    match.sport === 'football' || match.sport === 'basketball'
      ? 'Score by quarter'
      : match.sport === 'hockey'
        ? 'Score by period'
        : match.sport === 'baseball'
          ? 'Linescore'
          : 'Score by half';

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/80 p-4 backdrop-blur-md">
      <div className="tv-glass relative flex h-[88vh] w-full max-w-6xl overflow-hidden rounded-3xl shadow-glass">
        <button
          data-focusable="true"
          onClick={onClose}
          className="absolute right-5 top-5 z-20 rounded-full bg-white/10 p-2 text-zinc-300 hover:bg-white hover:text-black"
        >
          <X className="h-4 w-4" />
        </button>

        {/* Left Column: Scoreboard + Half Grid + Actions (NO Multi-View) */}
        <div className="flex w-full max-w-xs shrink-0 flex-col justify-between border-r border-white/10 bg-zinc-950/60 p-6">
          <div>
            <div className="flex items-center gap-2 text-xs font-medium text-zinc-400">
              <span className="font-bold text-white">Citadel TV</span>
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
            </div>

            <div className="mt-4 text-center">
              <div className="text-xs font-medium text-zinc-300">{match.leagueName}</div>
              <div className="mt-4 flex items-center justify-between gap-2">
                <div className="w-24 text-center">
                  <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-white/10 text-sm font-bold text-white">
                    {match.home.abbreviation}
                  </div>
                  <div className="mt-2 truncate text-xs font-semibold text-white">
                    {match.home.shortName}
                  </div>
                </div>

                <div className="text-center">
                  <div className="text-3xl font-bold tracking-tight text-white">
                    {match.home.score ?? 0} - {match.away.score ?? 0}
                  </div>
                  <div className="mt-1 inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-400">
                    {match.status === 'live' && (
                      <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 animate-pulse" />
                    )}
                    <span>{match.statusText}</span>
                  </div>
                </div>

                <div className="w-24 text-center">
                  <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-white/10 text-sm font-bold text-white">
                    {match.away.abbreviation}
                  </div>
                  <div className="mt-2 truncate text-xs font-semibold text-white">
                    {match.away.shortName}
                  </div>
                </div>
              </div>

              {match.roundText && (
                <div className="mt-2 text-[11px] text-zinc-500">{match.roundText}</div>
              )}
            </div>

            {/* Sport-appropriate period linescore */}
            {periodScores.length > 0 && (
              <div className="mt-5 overflow-x-auto rounded-2xl border border-white/10 bg-zinc-900/70 p-3">
                <div className="mb-2 text-[11px] text-zinc-400">{periodTitle}</div>
                <table className="w-full text-center text-[11px]">
                  <thead>
                    <tr className="text-zinc-500">
                      <th className="pr-2 text-left font-medium">Team</th>
                      {periodScores.map((p) => (
                        <th key={p.label} className="px-1 font-medium">
                          {p.label}
                        </th>
                      ))}
                      <th className="pl-2 font-semibold text-zinc-300">T</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr>
                      <td className="pr-2 text-left font-medium text-zinc-200">
                        {match.home.abbreviation}
                      </td>
                      {periodScores.map((p) => (
                        <td key={p.label} className="px-1 font-semibold text-white">
                          {p.home}
                        </td>
                      ))}
                      <td className="pl-2 font-bold text-white">{match.home.score ?? 0}</td>
                    </tr>
                    <tr>
                      <td className="pr-2 text-left font-medium text-zinc-200">
                        {match.away.abbreviation}
                      </td>
                      {periodScores.map((p) => (
                        <td key={p.label} className="px-1 font-semibold text-white">
                          {p.away}
                        </td>
                      ))}
                      <td className="pl-2 font-bold text-white">{match.away.score ?? 0}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Action Buttons */}
          <div className="space-y-2.5">
            {topStream && (
              <button
                data-focusable="true"
                onClick={() => onWatchStream(topStream)}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-white px-4 py-3 text-xs font-bold text-black hover:bg-zinc-200"
              >
                <Play className="h-3.5 w-3.5 fill-current" />
                <span>Watch on {topStream.cleanTitle}</span>
              </button>
            )}

            {topStream && onToggleMultiView && (
              <button
                type="button"
                data-focusable="true"
                disabled={!multiViewStreamIds.includes(topStream.id) && multiViewCount >= 4}
                onClick={() => onToggleMultiView(topStream)}
                className={`flex w-full items-center justify-center gap-2 rounded-xl border px-4 py-2.5 text-xs font-bold transition disabled:opacity-40 ${
                  multiViewStreamIds.includes(topStream.id)
                    ? 'border-emerald-400/50 bg-emerald-500/20 text-emerald-200'
                    : 'border-white/15 bg-white/10 text-white hover:bg-white/20'
                }`}
              >
                <LayoutGrid className="h-3.5 w-3.5" />
                <span>
                  {multiViewStreamIds.includes(topStream.id)
                    ? `In Multi-View (${multiViewCount}/4)`
                    : `+ Add to Multi-View (${multiViewCount}/4)`}
                </span>
              </button>
            )}

            {multiViewCount > 0 && onOpenMultiView && (
              <button
                type="button"
                data-focusable="true"
                onClick={() => {
                  onOpenMultiView();
                  onClose();
                }}
                className="flex w-full items-center justify-center gap-2 rounded-xl accent-bg px-4 py-2.5 text-xs font-bold transition"
              >
                <LayoutGrid className="h-3.5 w-3.5" />
                <span>Open Multi-View ({multiViewCount}/4)</span>
              </button>
            )}

            <button
              data-focusable="true"
              onClick={() => setPinnedMatch(isPinned ? null : match)}
              className={`flex w-full items-center gap-2.5 rounded-xl border px-4 py-2.5 text-xs font-medium transition ${
                isPinned
                  ? 'border-emerald-400/50 bg-emerald-500/15 text-emerald-200'
                  : 'border-white/10 bg-zinc-900/80 text-zinc-200 hover:bg-white/10'
              }`}
            >
              <Pin className="h-3.5 w-3.5" />
              <span>{isPinned ? 'Unpin score' : 'Pin the score'}</span>
            </button>

            <button
              data-focusable="true"
              onClick={() => toggleFollowTeam(match.home.id)}
              className={`flex w-full items-center gap-2.5 rounded-xl border px-4 py-2.5 text-xs font-medium transition ${
                isFollowingHome
                  ? 'border-amber-400/50 bg-amber-500/15 text-amber-200'
                  : 'border-white/10 bg-zinc-900/80 text-zinc-200 hover:bg-white/10'
              }`}
            >
              {isFollowingHome ? <Star className="h-3.5 w-3.5 fill-current" /> : <Bell className="h-3.5 w-3.5" />}
              <span>{isFollowingHome ? `Following ${match.home.shortName}` : `Follow ${match.home.shortName}`}</span>
            </button>

            <button
              data-focusable="true"
              onClick={() => toggleFavoriteLeague(leagueKey)}
              className={`flex w-full items-center gap-2.5 rounded-xl border px-4 py-2.5 text-xs font-medium transition ${
                isFavoriteLeague
                  ? 'border-amber-400/50 bg-amber-500/15 text-amber-200'
                  : 'border-white/10 bg-zinc-900/80 text-zinc-200 hover:bg-white/10'
              }`}
            >
              <Star className={`h-3.5 w-3.5 ${isFavoriteLeague ? 'fill-current' : ''}`} />
              <span>
                {isFavoriteLeague
                  ? `${match.leagueName} is a favorite league`
                  : `Favorite ${match.leagueName}`}
              </span>
            </button>
          </div>
        </div>

        {/* Right Column: Tabs & Match Analytics */}
        <div className="flex flex-1 flex-col overflow-hidden p-6">
          <div className="flex flex-wrap items-center gap-1.5 pr-10">
            {tabs.map((t) => (
              <button
                key={t.id}
                data-focusable="true"
                onClick={() => setActiveTab(t.id)}
                className={`rounded-full px-4 py-1.5 text-xs font-semibold transition ${
                  activeTab === t.id
                    ? 'bg-white text-black'
                    : 'text-zinc-400 hover:bg-white/10 hover:text-white'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          <div className="mt-5 flex-1 space-y-4 overflow-y-auto pr-1">
            {activeTab === 'channels' && (
              <div className="space-y-2.5">
                {(probingStreams || deadCount > 0 || onRecheckHealth) && (
                  <div className="flex flex-wrap items-center justify-between gap-2 pb-1">
                    <span className="text-[11px] text-zinc-400">
                      {probingStreams
                        ? 'Checking outer playlist + inner stream health…'
                        : `${streams.length} shown${deadCount > 0 && hideDeadStreams ? ` · ${deadCount} invalid ${deadCount === 1 ? 'link' : 'links'} hidden` : ''}`}
                    </span>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {verifiedCount > 0 && onToggleVerifiedOnly && (
                        <button
                          type="button"
                          data-focusable="true"
                          onClick={onToggleVerifiedOnly}
                          className={`rounded-full border px-2.5 py-1 text-[11px] font-semibold transition ${
                            verifiedOnly
                              ? 'border-emerald-400 bg-emerald-500/25 text-emerald-100'
                              : 'border-white/15 bg-zinc-900/70 text-zinc-300 hover:text-white'
                          }`}
                        >
                          Verified ({verifiedCount})
                        </button>
                      )}
                      {deadCount > 0 && !verifiedOnly && onToggleHideDead && (
                        <button
                          type="button"
                          data-focusable="true"
                          onClick={onToggleHideDead}
                          className={`rounded-full border px-2.5 py-1 text-[11px] font-semibold transition ${
                            hideDeadStreams
                              ? 'border-emerald-400/40 bg-emerald-500/15 text-emerald-200'
                              : 'border-white/15 bg-zinc-900/70 text-zinc-300 hover:text-white'
                          }`}
                        >
                          {hideDeadStreams ? `Hide invalid links (${deadCount})` : 'Show working only'}
                        </button>
                      )}
                      {onRecheckHealth && (
                        <button
                          type="button"
                          data-focusable="true"
                          disabled={probingStreams}
                          onClick={onRecheckHealth}
                          className="rounded-full border border-white/15 bg-zinc-900/70 px-2.5 py-1 text-[11px] font-semibold text-zinc-300 hover:bg-white/10 hover:text-white disabled:opacity-50"
                        >
                          {probingStreams ? 'Checking…' : 'Recheck'}
                        </button>
                      )}
                    </div>
                  </div>
                )}

                {streams.length === 0 ? (
                  <div className="rounded-2xl border border-white/10 bg-zinc-900/60 p-6 text-center text-sm text-zinc-400">
                    No matching channels found yet. Add your M3U/Xtream guide or sports addon in Settings.
                  </div>
                ) : (
                  streams.map((st) => {
                    const health = streamHealth?.[st.url];
                    const inMulti = multiViewStreamIds.includes(st.id);
                    return (
                      <div
                        key={st.id}
                        className={`flex w-full items-center justify-between gap-2 rounded-2xl border px-4 py-3 transition ${
                          health?.status === 'dead' || health?.status === 'timeout'
                            ? 'border-rose-500/25 bg-zinc-900/40 opacity-65 hover:opacity-100'
                            : 'border-white/10 bg-zinc-900/70 hover:border-white/40 hover:bg-white/5'
                        }`}
                      >
                        <button
                          type="button"
                          data-focusable="true"
                          onClick={() => onWatchStream(st)}
                          className="flex min-w-0 flex-1 items-center justify-between gap-3 text-left"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2">
                              {health?.status === 'ok' && (
                                <span className="h-2 w-2 shrink-0 rounded-full bg-emerald-400" />
                              )}
                              {(health?.status === 'dead' || health?.status === 'timeout') && (
                                <span className="h-2 w-2 shrink-0 rounded-full bg-rose-500" />
                              )}
                              {health?.status === 'blocked' && (
                                <span className="h-2 w-2 shrink-0 rounded-full bg-amber-400" />
                              )}
                              <div className="truncate text-sm font-semibold text-white">
                                {st.cleanTitle}
                              </div>
                            </div>
                            <div className="mt-0.5 truncate text-xs text-zinc-400">
                              {st.sourceName} · {st.subtitle}
                              {health?.status === 'ok' && typeof health.latencyMs === 'number'
                                ? ` · Verified ${health.latencyMs}ms`
                                : health?.status === 'dead' || health?.status === 'timeout'
                                  ? ` · ${health.reason || 'Invalid link'}`
                                  : health?.status === 'blocked'
                                    ? ` · ${health.reason || 'Blocked'}`
                                    : ''}
                            </div>
                          </div>
                          <div className="flex shrink-0 items-center gap-2">
                            {st.badges.resolution && (
                              <span className="rounded bg-white/15 px-2 py-0.5 text-[11px] font-bold text-white">
                                {st.badges.resolution}
                              </span>
                            )}
                            <span className="rounded-full bg-white px-3 py-1 text-xs font-bold text-black">
                              Watch
                            </span>
                          </div>
                        </button>
                        {onToggleMultiView && (
                          <button
                            type="button"
                            data-focusable="true"
                            disabled={!inMulti && multiViewCount >= 4}
                            onClick={() => onToggleMultiView(st)}
                            title={inMulti ? 'Remove from Multi-View' : 'Add to Multi-View (up to 4)'}
                            className={`shrink-0 inline-flex items-center gap-1 rounded-full border px-3 py-1 text-[11px] font-bold transition disabled:opacity-35 ${
                              inMulti
                                ? 'border-emerald-400/60 bg-emerald-500/20 text-emerald-200'
                                : 'border-white/15 bg-white/5 text-zinc-200 hover:bg-white/15 hover:text-white'
                            }`}
                          >
                            <LayoutGrid className="h-3 w-3" />
                            <span>{inMulti ? 'In Multi ✓' : '+ Multi'}</span>
                          </button>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            )}

            {activeTab === 'stats' && (
              <>
                <SportsPitchStats
                  sport={match.sport}
                  status={match.status}
                  statusText={match.statusText}
                  mode="stats"
                  home={match.home}
                  away={match.away}
                  summary={summary}
                  loading={loadingSummary}
                  stats={match.stats}
                />

                {teamStats.length > 0 ? (
                  <div className="grid grid-cols-1 gap-3 rounded-2xl border border-white/10 bg-zinc-900/70 p-4 md:grid-cols-2">
                    {teamStats.map((st) => {
                      const hNum = st.homeValue ?? 0;
                      const aNum = st.awayValue ?? 0;
                      const total = hNum + aNum;
                      const homePct = total > 0 ? Math.round((hNum / total) * 100) : 50;
                      return (
                        <div key={st.key} className="space-y-1">
                          <div className="flex items-center justify-between text-xs">
                            <span className="font-semibold text-white">{st.home}</span>
                            <span className="text-zinc-400">{st.label}</span>
                            <span className="font-semibold text-white">{st.away}</span>
                          </div>
                          <div className="flex h-1.5 overflow-hidden rounded-full bg-zinc-800">
                            <div style={{ width: `${homePct}%` }} className="bg-white/85" />
                            <div style={{ width: `${100 - homePct}%` }} className="bg-zinc-500" />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  match.sport === 'soccer' &&
                  match.stats && (
                    <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                      <div className="space-y-3 rounded-2xl border border-white/10 bg-zinc-900/70 p-4">
                        <div className="text-xs font-semibold text-zinc-300">Defense</div>
                        <StatComparisonBar label="Tackles" home={match.stats.tacklesHome} away={match.stats.tacklesAway} />
                        <StatComparisonBar label="Saves" home={match.stats.savesHome} away={match.stats.savesAway} />
                      </div>
                      <div className="space-y-3 rounded-2xl border border-white/10 bg-zinc-900/70 p-4">
                        <div className="text-xs font-semibold text-zinc-300">Discipline & Passing</div>
                        <StatComparisonBar label="Fouls" home={match.stats.foulsHome} away={match.stats.foulsAway} />
                        <StatComparisonBar label="Passes" home={match.stats.passesHome} away={match.stats.passesAway} />
                      </div>
                    </div>
                  )
                )}
              </>
            )}

            {activeTab === 'boxscore' && (
              <div className="space-y-4">
                {loadingSummary && boxScoreTeams.length === 0 ? (
                  <div className="rounded-2xl border border-white/10 bg-zinc-900/60 p-6 text-center text-xs text-zinc-400">
                    Loading box score…
                  </div>
                ) : boxScoreTeams.length === 0 ? (
                  <div className="rounded-2xl border border-white/10 bg-zinc-900/60 p-6 text-center text-xs text-zinc-400">
                    Box score is not available yet for this game.
                  </div>
                ) : (
                  <>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        {(['away', 'home'] as const).map((side) => {
                          const teamBox = boxScoreTeams.find((t) => t.side === side);
                          if (!teamBox) return null;
                          const isSelected = activeBoxTeam?.side === side;
                          return (
                            <button
                              key={side}
                              type="button"
                              data-focusable="true"
                              onClick={() => {
                                setBoxTeamSide(side);
                                setBoxCategory('all');
                              }}
                              className={`flex items-center gap-2 rounded-full px-3.5 py-1.5 text-xs font-semibold transition ${
                                isSelected
                                  ? 'bg-white text-black'
                                  : 'border border-white/10 bg-zinc-900/70 text-zinc-300 hover:bg-white/10 hover:text-white'
                              }`}
                            >
                              {teamBox.teamLogo && (
                                <img
                                  src={teamBox.teamLogo}
                                  alt={teamBox.teamAbbr || teamBox.teamName}
                                  className="h-4 w-4 object-contain"
                                />
                              )}
                              <span>{teamBox.teamName}</span>
                            </button>
                          );
                        })}
                      </div>

                      {activeBoxTeam && activeBoxTeam.categories.length > 1 && (
                        <div className="flex flex-wrap items-center gap-1">
                          <button
                            type="button"
                            data-focusable="true"
                            onClick={() => setBoxCategory('all')}
                            className={`rounded-full px-2.5 py-1 text-[11px] font-semibold transition ${
                              boxCategory === 'all'
                                ? 'bg-white/20 text-white'
                                : 'bg-zinc-900/70 text-zinc-400 hover:text-white'
                            }`}
                          >
                            All
                          </button>
                          {activeBoxTeam.categories.map((cat) => (
                            <button
                              key={cat.name}
                              type="button"
                              data-focusable="true"
                              onClick={() => setBoxCategory(cat.name)}
                              className={`rounded-full px-2.5 py-1 text-[11px] font-semibold transition ${
                                boxCategory === cat.name
                                  ? 'bg-white/20 text-white'
                                  : 'bg-zinc-900/70 text-zinc-400 hover:text-white'
                              }`}
                            >
                              {cat.label}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>

                    {visibleBoxCategories.map((cat) => (
                      <div
                        key={`${activeBoxTeam?.side}-${cat.name}`}
                        className="overflow-hidden rounded-2xl border border-white/10 bg-zinc-900/70"
                      >
                        <div className="flex items-center justify-between border-b border-white/10 bg-zinc-950/75 px-4 py-2">
                          <span className="text-[11px] font-bold uppercase tracking-wider text-zinc-200">
                            {cat.label}
                          </span>
                          <span className="text-[10px] text-zinc-500">
                            {cat.rows.length} {cat.rows.length === 1 ? 'player' : 'players'}
                          </span>
                        </div>
                        <div className="overflow-x-auto">
                          <table className="w-full min-w-[460px] text-left text-xs">
                            <thead className="border-b border-white/10 bg-zinc-950/40 text-[10px] uppercase tracking-wider text-zinc-400">
                              <tr>
                                <th className="sticky left-0 z-10 min-w-[170px] bg-zinc-950/95 px-4 py-2 font-semibold">
                                  Player
                                </th>
                                {cat.columns.map((col, idx) => (
                                  <th
                                    key={`${cat.name}-col-${idx}`}
                                    className="whitespace-nowrap px-2.5 py-2 text-right font-semibold"
                                  >
                                    {col}
                                  </th>
                                ))}
                              </tr>
                            </thead>
                            <tbody>
                              {cat.rows.map((row) => (
                                <tr
                                  key={`${cat.name}-${row.id}`}
                                  className="border-b border-white/5 text-zinc-200 last:border-b-0 hover:bg-white/[0.03]"
                                >
                                  <td className="sticky left-0 z-10 bg-zinc-900/95 px-4 py-2">
                                    <div className="flex items-center gap-2">
                                      {row.headshot ? (
                                        <img
                                          src={row.headshot}
                                          alt={row.name}
                                          className="h-6 w-6 shrink-0 rounded-full bg-zinc-800 object-cover"
                                        />
                                      ) : null}
                                      <div className="min-w-0">
                                        <div className="flex items-center gap-1.5">
                                          <span className="truncate font-semibold text-white">
                                            {row.name}
                                          </span>
                                          {row.starter && (
                                            <span
                                              title="Starter"
                                              className="h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-400"
                                            />
                                          )}
                                        </div>
                                        {(row.jersey || row.position) && (
                                          <div className="text-[10px] text-zinc-500">
                                            {[
                                              row.jersey ? `#${row.jersey}` : null,
                                              row.position || null,
                                            ]
                                              .filter(Boolean)
                                              .join(' · ')}
                                          </div>
                                        )}
                                      </div>
                                    </div>
                                  </td>
                                  {row.note ? (
                                    <td
                                      colSpan={Math.max(1, cat.columns.length)}
                                      className="px-3 py-2 text-right text-[11px] italic text-zinc-500"
                                    >
                                      {row.note}
                                    </td>
                                  ) : (
                                    cat.columns.map((_, idx) => (
                                      <td
                                        key={`${row.id}-stat-${idx}`}
                                        className="whitespace-nowrap px-2.5 py-2 text-right tabular-nums text-zinc-200"
                                      >
                                        {row.stats[idx] ?? '–'}
                                      </td>
                                    ))
                                  )}
                                </tr>
                              ))}
                              {cat.totals && cat.totals.length > 0 && (
                                <tr className="border-t border-white/15 bg-white/[0.06] font-bold text-white">
                                  <td className="sticky left-0 z-10 bg-zinc-900 px-4 py-2 text-[11px] uppercase tracking-wider">
                                    Totals
                                  </td>
                                  {cat.columns.map((_, idx) => (
                                    <td
                                      key={`${cat.name}-tot-${idx}`}
                                      className="whitespace-nowrap px-2.5 py-2 text-right tabular-nums"
                                    >
                                      {cat.totals?.[idx] ?? '–'}
                                    </td>
                                  ))}
                                </tr>
                              )}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    ))}
                  </>
                )}
              </div>
            )}

            {activeTab === 'lineups' && (
              <SportsPitchStats
                sport={match.sport}
                status={match.status}
                statusText={match.statusText}
                mode="lineups"
                home={match.home}
                away={match.away}
                summary={summary}
                loading={loadingSummary}
                lineups={match.lineups}
              />
            )}

            {activeTab === 'events' && (
              <div className="space-y-2">
                {eventsList.length === 0 ? (
                  <div className="rounded-2xl border border-white/10 bg-zinc-900/60 p-6 text-center text-xs text-zinc-400">
                    No scoring plays or events recorded yet.
                  </div>
                ) : (
                  eventsList.map((ev) => (
                    <div
                      key={ev.id}
                      className="flex items-center justify-between rounded-xl border border-white/10 bg-zinc-900/70 px-4 py-3 text-xs"
                    >
                      <div className="flex min-w-0 items-center gap-3">
                        <span className="shrink-0 rounded bg-white/10 px-2 py-0.5 font-bold text-white">
                          {ev.minute}
                        </span>
                        <span className="shrink-0 font-semibold text-white">{ev.player}</span>
                        <span className="truncate text-zinc-400">{ev.detail}</span>
                      </div>
                      <span className="shrink-0 uppercase tracking-wider text-zinc-400">
                        {ev.type.replace('_', ' ')}
                      </span>
                    </div>
                  ))
                )}
              </div>
            )}

            {activeTab === 'commentary' && (
              <div className="space-y-3">
                {playsList.length > 0 && (
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        data-focusable="true"
                        onClick={() => setPlayFilter('all')}
                        className={`rounded-full px-3 py-1 text-xs font-semibold transition ${
                          playFilter === 'all'
                            ? 'bg-white text-black'
                            : 'border border-white/10 bg-zinc-900/70 text-zinc-300 hover:text-white'
                        }`}
                      >
                        All Plays ({playsList.length})
                      </button>
                      <button
                        type="button"
                        data-focusable="true"
                        onClick={() => setPlayFilter('scoring')}
                        className={`rounded-full px-3 py-1 text-xs font-semibold transition ${
                          playFilter === 'scoring'
                            ? 'bg-emerald-400 text-black'
                            : 'border border-white/10 bg-zinc-900/70 text-zinc-300 hover:text-white'
                        }`}
                      >
                        Scoring Only ({scoringPlaysCount})
                      </button>
                      {drivesList.length > 0 && (
                        <button
                          type="button"
                          data-focusable="true"
                          onClick={() => setPlayFilter('drives')}
                          className={`rounded-full px-3 py-1 text-xs font-semibold transition ${
                            playFilter === 'drives'
                              ? 'bg-white text-black'
                              : 'border border-white/10 bg-zinc-900/70 text-zinc-300 hover:text-white'
                          }`}
                        >
                          By Drive ({drivesList.length})
                        </button>
                      )}
                    </div>

                    <div className="flex items-center gap-2">
                      {playFilter !== 'drives' && (
                        <div className="relative">
                          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-500" />
                          <input
                            type="text"
                            value={playSearch}
                            onChange={(e) => setPlaySearch(e.target.value)}
                            placeholder="Filter plays…"
                            className="w-40 rounded-full border border-white/10 bg-zinc-900/80 py-1 pl-8 pr-3 text-xs text-white placeholder:text-zinc-500 focus:border-white/30 focus:outline-none"
                          />
                        </div>
                      )}
                      <button
                        type="button"
                        data-focusable="true"
                        onClick={() =>
                          setPlayOrder((prev) => (prev === 'newest' ? 'oldest' : 'newest'))
                        }
                        className="rounded-full border border-white/10 bg-zinc-900/70 px-3 py-1 text-xs font-semibold text-zinc-300 hover:bg-white/10 hover:text-white"
                      >
                        {playOrder === 'newest' ? 'Newest' : 'Oldest'}
                      </button>
                    </div>
                  </div>
                )}

                {loadingSummary && playsList.length === 0 && commentaryList.length === 0 ? (
                  <div className="rounded-2xl border border-white/10 bg-zinc-900/60 p-6 text-center text-xs text-zinc-400">
                    Loading play-by-play…
                  </div>
                ) : playsList.length > 0 && playFilter === 'drives' ? (
                  <div className="space-y-2.5">
                    {orderedDrives.map((drive) => {
                      const isExpanded = activeDriveIds.has(drive.id);
                      return (
                        <div
                          key={drive.id}
                          className={`overflow-hidden rounded-2xl border ${
                            drive.isScore
                              ? 'border-emerald-400/40 bg-emerald-500/[0.06]'
                              : 'border-white/10 bg-zinc-900/70'
                          }`}
                        >
                          <button
                            type="button"
                            data-focusable="true"
                            onClick={() => toggleDriveExpanded(drive.id)}
                            className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left hover:bg-white/[0.03]"
                          >
                            <div className="flex min-w-0 items-center gap-2.5">
                              {isExpanded ? (
                                <ChevronDown className="h-4 w-4 shrink-0 text-zinc-400" />
                              ) : (
                                <ChevronRight className="h-4 w-4 shrink-0 text-zinc-400" />
                              )}
                              {drive.teamLogo && (
                                <img
                                  src={drive.teamLogo}
                                  alt={drive.teamAbbr || drive.teamName || 'Team'}
                                  className="h-5 w-5 shrink-0 object-contain"
                                />
                              )}
                              <div className="min-w-0">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="text-xs font-bold text-white">
                                    {drive.teamAbbr || drive.teamName || 'Drive'}
                                  </span>
                                  {drive.result && (
                                    <span
                                      className={`rounded px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider ${
                                        drive.isScore
                                          ? 'bg-emerald-400/20 text-emerald-300'
                                          : 'bg-white/10 text-zinc-300'
                                      }`}
                                    >
                                      {drive.result}
                                    </span>
                                  )}
                                </div>
                                {drive.description && (
                                  <div className="text-[11px] text-zinc-400">
                                    {drive.description}
                                  </div>
                                )}
                              </div>
                            </div>
                            <span className="shrink-0 text-[10px] font-medium text-zinc-500">
                              {drive.plays.length}{' '}
                              {drive.plays.length === 1 ? 'play' : 'plays'}
                            </span>
                          </button>
                          {isExpanded && drive.plays.length > 0 && (
                            <div className="space-y-1.5 border-t border-white/10 bg-black/20 p-3">
                              {drive.plays.map((p) => renderPlayRow(p, true))}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                ) : playsList.length > 0 ? (
                  filteredPlays.length === 0 ? (
                    <div className="rounded-2xl border border-white/10 bg-zinc-900/60 p-6 text-center text-xs text-zinc-400">
                      No plays match this filter.
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {filteredPlays.map((p) => renderPlayRow(p))}
                    </div>
                  )
                ) : commentaryList.length === 0 ? (
                  <div className="rounded-2xl border border-white/10 bg-zinc-900/60 p-6 text-center text-xs text-zinc-400">
                    No play-by-play commentary posted yet.
                  </div>
                ) : (
                  commentaryList.map((c) => (
                    <div
                      key={c.id}
                      className={`rounded-xl border px-4 py-3 text-xs ${
                        c.isHighlight
                          ? 'border-emerald-400/40 bg-emerald-500/10 text-white'
                          : 'border-white/10 bg-zinc-900/70 text-zinc-300'
                      }`}
                    >
                      <span className="mr-2 font-bold text-white">{c.minute}</span>
                      <span>{c.text}</span>
                    </div>
                  ))
                )}
              </div>
            )}

            {activeTab === 'table' && (
              <div className="space-y-3">
                {summary?.tableGroups && summary.tableGroups.length > 1 && (
                  <div className="flex items-center gap-1.5">
                    {(
                      [
                        { id: 'divisions', label: 'By Division' },
                        { id: 'overall', label: 'Overall' },
                      ] as const
                    ).map((mode) => (
                      <button
                        key={mode.id}
                        type="button"
                        data-focusable="true"
                        onClick={() => setStandingsView(mode.id)}
                        className={`rounded-full px-3 py-1 text-xs font-semibold transition ${
                          standingsView === mode.id
                            ? 'bg-white text-black'
                            : 'border border-white/10 bg-zinc-900/70 text-zinc-400 hover:text-white'
                        }`}
                      >
                        {mode.label}
                      </button>
                    ))}
                  </div>
                )}

                {tableRows.length === 0 ? (
                  <div className="rounded-2xl border border-white/10 bg-zinc-900/70 p-6 text-center text-xs text-zinc-400">
                    Standings unavailable for this matchup.
                  </div>
                ) : standingsView === 'divisions' &&
                  summary?.tableGroups &&
                  summary.tableGroups.length > 1 ? (
                  <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
                    {summary.tableGroups.map((group) => (
                      <div
                        key={group.name}
                        className="overflow-hidden rounded-2xl border border-white/10 bg-zinc-900/70"
                      >
                        <div className="border-b border-white/10 bg-zinc-950/70 px-4 py-2 text-[11px] font-bold uppercase tracking-wider text-zinc-300">
                          {group.name}
                        </div>
                        <table className="w-full text-left text-xs">
                          <thead className="border-b border-white/5 text-[10px] text-zinc-500">
                            <tr>
                              <th className="px-3 py-2">#</th>
                              <th className="px-3 py-2">Team</th>
                              <th className="px-2 py-2 text-right">W</th>
                              <th className="px-2 py-2 text-right">L</th>
                              <th className="px-2 py-2 text-right">
                                {match.sport === 'soccer' ? 'PTS' : 'DIFF'}
                              </th>
                            </tr>
                          </thead>
                          <tbody>
                            {group.rows.map((row) => (
                              <tr
                                key={`${group.name}-${row.teamId}`}
                                className="border-b border-white/5 text-zinc-200 last:border-b-0"
                              >
                                <td className="px-3 py-2 text-zinc-400">{row.rank}</td>
                                <td className="px-3 py-2 font-semibold text-white">{row.teamName}</td>
                                <td className="px-2 py-2 text-right font-semibold text-white">{row.won}</td>
                                <td className="px-2 py-2 text-right">{row.lost}</td>
                                <td className="px-2 py-2 text-right font-bold text-white">
                                  {match.sport === 'soccer' ? row.points : row.goalDiff}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="overflow-hidden rounded-2xl border border-white/10 bg-zinc-900/70">
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-white/10 text-zinc-400">
                        <tr>
                          <th className="px-4 py-3">#</th>
                          <th className="px-4 py-3">Team</th>
                          <th className="px-3 py-3 text-right">P</th>
                          <th className="px-3 py-3 text-right">W</th>
                          <th className="px-3 py-3 text-right">D</th>
                          <th className="px-3 py-3 text-right">L</th>
                          <th className="px-3 py-3 text-right">GD</th>
                          <th className="px-4 py-3 text-right">PTS</th>
                        </tr>
                      </thead>
                      <tbody>
                        {tableRows.map((row) => (
                          <tr key={row.teamId} className="border-b border-white/5 text-zinc-200">
                            <td className="px-4 py-2.5">{row.rank}</td>
                            <td className="px-4 py-2.5 font-semibold text-white">
                              {row.teamName}
                              {row.division && (
                                <span className="ml-2 text-[10px] font-normal text-zinc-500">
                                  {row.division}
                                </span>
                              )}
                            </td>
                            <td className="px-3 py-2.5 text-right">{row.played}</td>
                            <td className="px-3 py-2.5 text-right font-semibold text-white">{row.won}</td>
                            <td className="px-3 py-2.5 text-right">{row.drawn}</td>
                            <td className="px-3 py-2.5 text-right">{row.lost}</td>
                            <td className="px-3 py-2.5 text-right">{row.goalDiff}</td>
                            <td className="px-4 py-2.5 text-right font-bold text-white">{row.points}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}

            {activeTab === 'h2h' && (
              <div className="space-y-2.5">
                {(match.headToHead ?? []).map((h, i) => (
                  <div
                    key={i}
                    className="flex items-center justify-between rounded-xl border border-white/10 bg-zinc-900/70 px-4 py-3 text-xs"
                  >
                    <span className="text-zinc-400">{h.date} · {h.competition}</span>
                    <span className="font-semibold text-white">
                      {h.homeName} {h.homeScore} - {h.awayScore} {h.awayName}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
