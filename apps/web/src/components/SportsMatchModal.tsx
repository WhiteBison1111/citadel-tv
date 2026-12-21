import React, { useState } from 'react';
import { Bell, Pin, Play, Star, X } from 'lucide-react';
import {
  sportLeagueKey,
  type MatchedSportStream,
  type SportMatch,
  type SportMatchSummary,
} from '@normandy/shared';
import { SportsPitchStats } from './SportsPitchStats';
import { useAppStore } from '../store/useAppStore';

interface SportsMatchModalProps {
  match: SportMatch;
  summary?: SportMatchSummary | null;
  loadingSummary?: boolean;
  streams: MatchedSportStream[];
  onWatchStream: (stream: MatchedSportStream) => void;
  onClose: () => void;
}

type ModalTab = 'channels' | 'stats' | 'lineups' | 'events' | 'commentary' | 'table' | 'h2h';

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
  onWatchStream,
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
  const [activeTab, setActiveTab] = useState<ModalTab>('stats');
  const [standingsView, setStandingsView] = useState<'divisions' | 'overall'>('divisions');

  const isPinned = pinnedMatch?.id === match.id;
  const isFollowingHome = followedTeams.includes(match.home.id);
  const leagueKey = sportLeagueKey(match.sport, match.leagueId);
  const isFavoriteLeague = favoriteLeagues.includes(leagueKey);
  const topStream = streams[0];

  const tabs: Array<{ id: ModalTab; label: string }> = [
    { id: 'channels', label: 'Channels' },
    { id: 'stats', label: 'Stats' },
    { id: 'lineups', label: match.sport === 'soccer' ? 'Lineups' : 'Roster' },
    { id: 'events', label: match.sport === 'soccer' ? 'Events' : 'Scoring Plays' },
    { id: 'commentary', label: match.sport === 'soccer' ? 'Commentary' : 'Drives / Log' },
    { id: 'table', label: match.sport === 'soccer' ? 'Table' : 'Standings' },
    { id: 'h2h', label: 'Head to head' },
  ];

  const periodScores = summary?.periodScores ?? [];
  const teamStats = summary?.teamStats ?? [];
  const eventsList = summary?.events?.length ? summary.events : match.events ?? [];
  const commentaryList = summary?.commentary?.length
    ? summary.commentary
    : match.commentary ?? [];
  const tableRows = summary?.table?.length ? summary.table : match.table ?? [];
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

          {/* Action Buttons (Explicitly NO Multi-View button) */}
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
                {streams.length === 0 ? (
                  <div className="rounded-2xl border border-white/10 bg-zinc-900/60 p-6 text-center text-sm text-zinc-400">
                    No matching channels found yet. Add your M3U/Xtream guide or sports addon in Settings.
                  </div>
                ) : (
                  streams.map((st) => (
                    <button
                      key={st.id}
                      data-focusable="true"
                      onClick={() => onWatchStream(st)}
                      className="flex w-full items-center justify-between rounded-2xl border border-white/10 bg-zinc-900/70 px-4 py-3.5 text-left hover:border-white/40 hover:bg-white/5"
                    >
                      <div>
                        <div className="text-sm font-semibold text-white">{st.cleanTitle}</div>
                        <div className="mt-0.5 text-xs text-zinc-400">
                          {st.sourceName} · {st.subtitle}
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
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
                  ))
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
              <div className="space-y-2.5">
                {commentaryList.length === 0 ? (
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
