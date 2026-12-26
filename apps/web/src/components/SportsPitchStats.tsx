import React from 'react';
import { Loader2, Tv } from 'lucide-react';
import type {
  MatchLineups,
  MatchStats,
  SportKey,
  SportMatch,
  SportMatchSummary,
  SportTeam,
} from '@normandy/shared';

interface SportsPitchStatsProps {
  sport: SportKey;
  status: SportMatch['status'];
  statusText: string;
  mode: 'stats' | 'lineups';
  home: SportTeam;
  away: SportTeam;
  summary?: SportMatchSummary | null;
  loading?: boolean;
  stats?: MatchStats;
  lineups?: MatchLineups;
}

const VENUE_STYLE: Record<
  SportKey,
  { bg: string; border: string; label: string; badgeClass: string }
> = {
  football: {
    bg: 'bg-gradient-to-b from-[#0b2a19] via-[#0f3620] to-[#0b2a19]',
    border: 'border-emerald-400/25',
    label: 'Gridiron',
    badgeClass: 'bg-emerald-500/20 text-emerald-200',
  },
  redzone: {
    bg: 'bg-gradient-to-b from-[#2b0b0e] via-[#3c1116] to-[#2b0b0e]',
    border: 'border-rose-400/30',
    label: 'RedZone',
    badgeClass: 'bg-rose-500/20 text-rose-200',
  },
  basketball: {
    bg: 'bg-gradient-to-b from-[#2b1a0c] via-[#382210] to-[#2b1a0c]',
    border: 'border-amber-400/25',
    label: 'Hardwood',
    badgeClass: 'bg-amber-500/20 text-amber-200',
  },
  hockey: {
    bg: 'bg-gradient-to-b from-[#0e1c2b] via-[#132638] to-[#0e1c2b]',
    border: 'border-sky-300/25',
    label: 'Ice Rink',
    badgeClass: 'bg-sky-500/20 text-sky-200',
  },
  baseball: {
    bg: 'bg-gradient-to-b from-[#122618] via-[#1b3321] to-[#261f16]',
    border: 'border-lime-300/25',
    label: 'Diamond',
    badgeClass: 'bg-lime-500/20 text-lime-200',
  },
  soccer: {
    bg: 'bg-gradient-to-b from-emerald-950/60 via-[#102619] to-emerald-950/60',
    border: 'border-emerald-300/25',
    label: 'Pitch',
    badgeClass: 'bg-emerald-500/20 text-emerald-200',
  },
  mma: {
    bg: 'bg-gradient-to-b from-[#1f1215] via-[#271519] to-[#1f1215]',
    border: 'border-rose-400/25',
    label: 'Octagon',
    badgeClass: 'bg-rose-500/20 text-rose-200',
  },
  tennis: {
    bg: 'bg-gradient-to-b from-[#112438] via-[#16304c] to-[#112438]',
    border: 'border-cyan-300/25',
    label: 'Court',
    badgeClass: 'bg-cyan-500/20 text-cyan-200',
  },
  golf: {
    bg: 'bg-gradient-to-b from-[#0e2618] via-[#143321] to-[#0e2618]',
    border: 'border-emerald-400/20',
    label: 'Course',
    badgeClass: 'bg-emerald-500/20 text-emerald-200',
  },
  racing: {
    bg: 'bg-gradient-to-b from-[#18181b] via-[#202026] to-[#18181b]',
    border: 'border-red-400/25',
    label: 'Circuit',
    badgeClass: 'bg-red-500/20 text-red-200',
  },
};

const VenueMarkings: React.FC<{ sport: SportKey; home: SportTeam; away: SportTeam }> = ({
  sport,
  home,
  away,
}) => {
  if (sport === 'football') {
    return (
      <div className="pointer-events-none absolute inset-0 overflow-hidden rounded-xl opacity-80">
        {/* Left & Right Endzones */}
        <div className="absolute inset-y-0 left-0 flex w-[11%] items-center justify-center border-r-2 border-white/25 bg-black/25">
          <span className="-rotate-90 whitespace-nowrap text-[10px] font-black tracking-[0.22em] text-white/30">
            {home.abbreviation}
          </span>
        </div>
        <div className="absolute inset-y-0 right-0 flex w-[11%] items-center justify-center border-l-2 border-white/25 bg-black/25">
          <span className="rotate-90 whitespace-nowrap text-[10px] font-black tracking-[0.22em] text-white/30">
            {away.abbreviation}
          </span>
        </div>
        {/* Yard lines: 10, 20, 30, 40, 50, 40, 30, 20, 10 */}
        {[20, 28, 36, 44, 50, 56, 64, 72, 80].map((pct, i) => (
          <div
            key={pct}
            style={{ left: `${pct}%` }}
            className={`absolute inset-y-0 w-px ${i === 4 ? 'bg-white/35' : 'bg-white/15'}`}
          />
        ))}
        {/* Subtle hash lines */}
        <div className="absolute inset-x-[11%] top-[36%] h-px border-t border-dashed border-white/15" />
        <div className="absolute inset-x-[11%] bottom-[36%] h-px border-t border-dashed border-white/15" />
        <div className="absolute bottom-1.5 left-1/2 flex w-[68%] -translate-x-1/2 justify-between text-[8px] font-bold tracking-widest text-white/25">
          <span>10</span>
          <span>20</span>
          <span>30</span>
          <span>40</span>
          <span>50</span>
          <span>40</span>
          <span>30</span>
          <span>20</span>
          <span>10</span>
        </div>
      </div>
    );
  }

  if (sport === 'basketball') {
    return (
      <div className="pointer-events-none absolute inset-0 overflow-hidden rounded-xl opacity-85">
        {/* Half-court line & center circle */}
        <div className="absolute inset-y-0 left-1/2 w-px bg-amber-100/20" />
        <div className="absolute left-1/2 top-1/2 h-16 w-16 -translate-x-1/2 -translate-y-1/2 rounded-full border border-amber-100/25" />
        <div className="absolute left-1/2 top-1/2 h-5 w-5 -translate-x-1/2 -translate-y-1/2 rounded-full border border-amber-100/20" />
        {/* Left & Right painted keys + 3pt arcs */}
        <div className="absolute left-0 top-[30%] h-[40%] w-[18%] border-y border-r border-amber-100/25 bg-amber-500/10" />
        <div className="absolute right-0 top-[30%] h-[40%] w-[18%] border-y border-l border-amber-100/25 bg-amber-500/10" />
        <div className="absolute -left-[12%] top-[12%] h-[76%] w-[38%] rounded-full border border-amber-100/20" />
        <div className="absolute -right-[12%] top-[12%] h-[76%] w-[38%] rounded-full border border-amber-100/20" />
      </div>
    );
  }

  if (sport === 'hockey') {
    return (
      <div className="pointer-events-none absolute inset-0 overflow-hidden rounded-xl opacity-85">
        {/* Center red line & blue lines */}
        <div className="absolute inset-y-0 left-1/2 w-0.5 bg-red-400/35" />
        <div className="absolute inset-y-0 left-[32%] w-0.5 bg-sky-400/35" />
        <div className="absolute inset-y-0 right-[32%] w-0.5 bg-sky-400/35" />
        {/* Center faceoff circle */}
        <div className="absolute left-1/2 top-1/2 h-16 w-16 -translate-x-1/2 -translate-y-1/2 rounded-full border border-sky-300/30" />
        <div className="absolute left-1/2 top-1/2 h-2 w-2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-sky-300/40" />
        {/* Four zone faceoff circles */}
        {[
          'left-[14%] top-[24%]',
          'left-[14%] bottom-[24%]',
          'right-[14%] top-[24%]',
          'right-[14%] bottom-[24%]',
        ].map((pos) => (
          <div
            key={pos}
            className={`absolute h-10 w-10 rounded-full border border-red-400/25 ${pos}`}
          />
        ))}
        {/* Goal creases */}
        <div className="absolute left-[5%] top-1/2 h-8 w-4 -translate-y-1/2 rounded-r-full border border-red-300/30 bg-sky-400/15" />
        <div className="absolute right-[5%] top-1/2 h-8 w-4 -translate-y-1/2 rounded-l-full border border-red-300/30 bg-sky-400/15" />
      </div>
    );
  }

  if (sport === 'baseball') {
    return (
      <div className="pointer-events-none absolute inset-0 overflow-hidden rounded-xl opacity-80">
        {/* Outfield arc */}
        <div className="absolute -bottom-[60%] left-1/2 h-[155%] w-[115%] -translate-x-1/2 rounded-full border border-white/15" />
        {/* Infield diamond */}
        <div className="absolute bottom-[10%] left-1/2 h-28 w-28 -translate-x-1/2 rotate-45 border-2 border-amber-200/25 bg-amber-900/20" />
        {/* Pitcher's mound */}
        <div className="absolute bottom-[36%] left-1/2 h-4 w-4 -translate-x-1/2 rounded-full border border-amber-200/30 bg-amber-800/40" />
      </div>
    );
  }

  if (sport === 'tennis') {
    return (
      <div className="pointer-events-none absolute inset-0 overflow-hidden rounded-xl opacity-80">
        <div className="absolute inset-x-[6%] inset-y-[12%] border border-white/25" />
        <div className="absolute inset-x-[6%] inset-y-[22%] border-y border-white/20" />
        <div className="absolute inset-y-[12%] left-1/2 w-0.5 bg-white/40" />
        <div className="absolute inset-y-[22%] left-[27%] w-px bg-white/20" />
        <div className="absolute inset-y-[22%] right-[27%] w-px bg-white/20" />
        <div className="absolute inset-x-[27%] top-1/2 h-px bg-white/20" />
      </div>
    );
  }

  if (sport === 'mma') {
    return (
      <div className="pointer-events-none absolute inset-0 flex items-center justify-center overflow-hidden rounded-xl opacity-75">
        <div
          className="h-44 w-44 border-2 border-rose-300/25 bg-rose-950/15"
          style={{
            clipPath: 'polygon(30% 0%, 70% 0%, 100% 30%, 100% 70%, 70% 100%, 30% 100%, 0% 70%, 0% 30%)',
          }}
        />
      </div>
    );
  }

  if (sport === 'racing') {
    return (
      <div className="pointer-events-none absolute inset-0 overflow-hidden rounded-xl opacity-70">
        <div className="absolute inset-x-6 top-1/2 h-24 -translate-y-1/2 rounded-full border-2 border-dashed border-white/20" />
        <div className="absolute inset-y-0 left-1/2 w-1 bg-[repeating-linear-gradient(to_bottom,rgba(255,255,255,0.25)_0px,rgba(255,255,255,0.25)_6px,transparent_6px,transparent_12px)]" />
      </div>
    );
  }

  // Soccer pitch (and fallback circle for golf)
  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden rounded-xl opacity-80">
      <div className="absolute inset-y-0 left-1/2 w-px bg-white/15" />
      <div className="absolute left-1/2 top-1/2 h-20 w-20 -translate-x-1/2 -translate-y-1/2 rounded-full border border-white/15" />
      <div className="absolute left-0 top-1/4 h-1/2 w-10 border-y border-r border-white/15" />
      <div className="absolute right-0 top-1/4 h-1/2 w-10 border-y border-l border-white/15" />
    </div>
  );
};

const TeamBadge: React.FC<{ team: SportTeam }> = ({ team }) => (
  <div className="flex flex-col items-center gap-1 text-center">
    {team.logo ? (
      <img src={team.logo} alt="" className="h-10 w-10 object-contain drop-shadow" />
    ) : (
      <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-white/15 bg-black/40 text-xs font-bold text-white">
        {team.abbreviation}
      </div>
    )}
    <span className="max-w-[100px] truncate text-[11px] font-semibold text-white">
      {team.shortName}
    </span>
  </div>
);

export const SportsPitchStats: React.FC<SportsPitchStatsProps> = ({
  sport,
  status,
  statusText,
  mode,
  home,
  away,
  summary,
  loading,
  stats,
  lineups,
}) => {
  const style = VENUE_STYLE[sport] ?? VENUE_STYLE.football;
  const effectiveSoccerLineups = sport === 'soccer' ? summary?.soccerLineups ?? lineups : undefined;
  const effectiveSoccerStats = sport === 'soccer' ? summary?.soccerStats ?? stats : undefined;
  const realTeamStats = summary?.teamStats ?? [];
  const roster = summary?.roster;
  const leaders = summary?.leaders ?? [];

  if (loading) {
    return (
      <div
        className={`relative flex h-60 w-full flex-col items-center justify-center overflow-hidden rounded-2xl border p-4 ${style.border} ${style.bg}`}
      >
        <VenueMarkings sport={sport} home={home} away={away} />
        <Loader2 className="relative z-10 h-6 w-6 animate-spin text-white/80" />
        <span className="relative z-10 mt-2 text-xs font-medium text-zinc-200">
          Loading {style.label.toLowerCase()} data...
        </span>
      </div>
    );
  }

  // LINEUPS / ROSTER MODE
  if (mode === 'lineups') {
    // Authentic tactical formation pitch ONLY for soccer when real formation data exists
    if (sport === 'soccer' && effectiveSoccerLineups) {
      return (
        <div
          className={`relative h-64 w-full overflow-hidden rounded-2xl border p-3 ${style.border} ${style.bg}`}
        >
          <div className="relative h-full w-full rounded-xl border border-white/15">
            <VenueMarkings sport="soccer" home={home} away={away} />
            {effectiveSoccerLineups.homeStarters.map((p) => (
              <div
                key={p.id}
                style={{ left: `${p.x}%`, top: `${p.y}%` }}
                className="absolute -translate-x-1/2 -translate-y-1/2 text-center"
              >
                <div className="mx-auto flex h-7 w-7 items-center justify-center rounded-full border border-amber-300/70 bg-zinc-900 text-[10px] font-bold text-white shadow">
                  {p.number}
                </div>
                <div className="mt-0.5 whitespace-nowrap rounded bg-black/75 px-1 text-[9px] font-medium text-zinc-200">
                  {p.name}
                </div>
              </div>
            ))}
            {effectiveSoccerLineups.awayStarters.map((p) => (
              <div
                key={p.id}
                style={{ left: `${p.x}%`, top: `${p.y}%` }}
                className="absolute -translate-x-1/2 -translate-y-1/2 text-center"
              >
                <div className="mx-auto flex h-7 w-7 items-center justify-center rounded-full border border-sky-300/70 bg-zinc-900 text-[10px] font-bold text-white shadow">
                  {p.number}
                </div>
                <div className="mt-0.5 whitespace-nowrap rounded bg-black/75 px-1 text-[9px] font-medium text-zinc-200">
                  {p.name}
                </div>
              </div>
            ))}
          </div>
        </div>
      );
    }

    // Two-column roster / key performers for NFL, NBA, NHL, MLB, etc.
    if (roster && (roster.home.length > 0 || roster.away.length > 0)) {
      return (
        <div
          className={`relative max-h-72 w-full overflow-y-auto rounded-2xl border p-3 ${style.border} ${style.bg}`}
        >
          <div className="mb-2 flex items-center justify-between text-[11px] font-bold text-zinc-200">
            <span>{roster.homeLabel || home.shortName}</span>
            <span className={`rounded-full px-2 py-0.5 text-[10px] ${style.badgeClass}`}>
              {sport === 'soccer' ? 'Lineups' : 'Key Players'}
            </span>
            <span>{roster.awayLabel || away.shortName}</span>
          </div>
          <div className="grid grid-cols-2 gap-2">
            {[roster.home, roster.away].map((list, sideIdx) => (
              <div key={sideIdx} className="space-y-1.5">
                {list.slice(0, 8).map((p) => (
                  <div
                    key={p.id}
                    className="flex items-center gap-2 rounded-xl border border-white/10 bg-black/35 px-2.5 py-1.5"
                  >
                    <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-white/10 text-[10px] font-bold text-white">
                      {p.jersey || p.position?.slice(0, 2) || '•'}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[11px] font-semibold text-white">
                        {p.name}
                        {p.position && (
                          <span className="ml-1 text-[9px] font-normal text-zinc-400">
                            {p.position}
                          </span>
                        )}
                      </div>
                      {p.statLine && (
                        <div className="truncate text-[9px] text-zinc-400">{p.statLine}</div>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            ))}
          </div>
        </div>
      );
    }

    // Leaders fallback inside lineup tab when ESPN returns team leaders before boxscore
    if (leaders.length > 0) {
      return (
        <div
          className={`relative w-full space-y-2 overflow-hidden rounded-2xl border p-4 ${style.border} ${style.bg}`}
        >
          <div className="flex items-center justify-between text-[11px] font-bold text-zinc-200">
            <span>{home.shortName}</span>
            <span className={`rounded-full px-2 py-0.5 text-[10px] ${style.badgeClass}`}>
              Team Leaders
            </span>
            <span>{away.shortName}</span>
          </div>
          {leaders.slice(0, 4).map((l) => (
            <div
              key={l.category}
              className="grid grid-cols-3 items-center gap-2 rounded-xl border border-white/10 bg-black/35 px-3 py-2 text-[11px]"
            >
              <div className="min-w-0 text-left">
                <div className="truncate font-semibold text-white">{l.home?.name ?? '—'}</div>
                <div className="truncate text-[10px] text-zinc-400">{l.home?.value ?? ''}</div>
              </div>
              <div className="text-center text-[10px] font-semibold uppercase tracking-wide text-zinc-400">
                {l.category}
              </div>
              <div className="min-w-0 text-right">
                <div className="truncate font-semibold text-white">{l.away?.name ?? '—'}</div>
                <div className="truncate text-[10px] text-zinc-400">{l.away?.value ?? ''}</div>
              </div>
            </div>
          ))}
        </div>
      );
    }

    // Honest empty state (NEVER fall through to fake soccer stats!)
    return (
      <div
        className={`relative flex h-56 w-full flex-col items-center justify-center overflow-hidden rounded-2xl border p-5 text-center ${style.border} ${style.bg}`}
      >
        <VenueMarkings sport={sport} home={home} away={away} />
        <div className="relative z-10 flex items-center gap-6">
          <TeamBadge team={home} />
          <div className="space-y-1">
            <span className={`inline-block rounded-full px-2.5 py-0.5 text-[10px] font-bold ${style.badgeClass}`}>
              {style.label} · {status === 'scheduled' ? 'Pre-Game' : 'Lineups'}
            </span>
            <div className="text-[11px] font-semibold text-zinc-200">{statusText}</div>
          </div>
          <TeamBadge team={away} />
        </div>
        <p className="relative z-10 mt-3 max-w-xs text-[11px] text-zinc-300/90">
          {sport === 'soccer'
            ? 'Official starting lineups will appear closer to kickoff.'
            : 'Active roster & player stat lines will appear once the game begins.'}
        </p>
      </div>
    );
  }

  // STATS MODE
  // 1) Soccer with real stats -> classic tactical soccer pitch view
  if (sport === 'soccer' && effectiveSoccerStats) {
    const s = effectiveSoccerStats;
    return (
      <div className={`rounded-2xl border p-4 ${style.border} bg-zinc-950/80`}>
        <div className="mb-2 flex items-center justify-between text-xs font-semibold text-zinc-300">
          <span>{home.shortName}</span>
          <span className={`rounded-full px-2 py-0.5 text-[10px] ${style.badgeClass}`}>
            Match Stats
          </span>
          <span>{away.shortName}</span>
        </div>

        <div className={`relative h-48 w-full overflow-hidden rounded-xl border border-white/15 p-3 ${style.bg}`}>
          <VenueMarkings sport="soccer" home={home} away={away} />
          <div className="relative z-10 flex h-full flex-col justify-between text-xs">
            <div className="flex justify-between text-zinc-200">
              <span>{s.cornersHome} corners</span>
              <span>{s.savesAway} saves</span>
            </div>
            <div className="flex items-center justify-between px-4">
              <div className="space-y-1 text-left">
                <div className="text-sm font-bold text-white">
                  {s.shotsHome} <span className="text-[11px] font-normal text-zinc-300">shots</span>
                </div>
                <div className="text-xs text-zinc-200">
                  {s.shotsOnTargetHome} <span className="text-zinc-400">on target</span>
                </div>
              </div>
              <div className="flex items-center gap-2 rounded-full border border-white/15 bg-black/55 px-3 py-1.5">
                <span className="text-base font-bold text-white">{s.possessionHome}%</span>
                <span className="text-[10px] text-zinc-400">Ball</span>
                <span className="text-base font-bold text-white">{s.possessionAway}%</span>
              </div>
              <div className="space-y-1 text-right">
                <div className="text-sm font-bold text-white">
                  {s.shotsAway} <span className="text-[11px] font-normal text-zinc-300">shots</span>
                </div>
                <div className="text-xs text-zinc-200">
                  {s.shotsOnTargetAway} <span className="text-zinc-400">on target</span>
                </div>
              </div>
            </div>
            <div className="flex justify-between text-zinc-200">
              <span>{s.savesHome} saves</span>
              <span>
                Offsides {s.offsidesHome} · {s.offsidesAway}
              </span>
              <span>{s.cornersAway} corners</span>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // 2) All sports with real ESPN boxscore teamStats
  if (realTeamStats.length > 0) {
    return (
      <div className={`rounded-2xl border p-4 ${style.border} bg-zinc-950/85`}>
        <div className="mb-2.5 flex items-center justify-between text-xs font-semibold text-zinc-200">
          <span>{home.shortName}</span>
          <span className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold ${style.badgeClass}`}>
            {style.label} · Team Stats
          </span>
          <span>{away.shortName}</span>
        </div>

        <div className={`relative overflow-hidden rounded-xl border border-white/10 p-3.5 ${style.bg}`}>
          <VenueMarkings sport={sport} home={home} away={away} />
          <div className="relative z-10 space-y-2.5">
            {realTeamStats.slice(0, 6).map((st) => {
              const hNum = st.homeValue ?? 0;
              const aNum = st.awayValue ?? 0;
              const total = hNum + aNum;
              const homePct = total > 0 ? Math.round((hNum / total) * 100) : 50;
              return (
                <div key={st.key} className="space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-bold text-white">{st.home}</span>
                    <span className="text-[11px] font-medium text-zinc-200/90">{st.label}</span>
                    <span className="font-bold text-white">{st.away}</span>
                  </div>
                  <div className="flex h-1.5 overflow-hidden rounded-full bg-black/45">
                    <div style={{ width: `${homePct}%` }} className="accent-bg transition-all" />
                    <div style={{ width: `${100 - homePct}%` }} className="bg-zinc-400/50 transition-all" />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    );
  }

  // 3) Pre-game / scheduled / no stats posted yet (ZERO fabricated stats!)
  return (
    <div
      className={`relative flex min-h-[210px] w-full flex-col items-center justify-between overflow-hidden rounded-2xl border p-5 text-center ${style.border} ${style.bg}`}
    >
      <VenueMarkings sport={sport} home={home} away={away} />

      <div className="relative z-10 flex w-full items-center justify-between text-[10px]">
        <span className={`rounded-full px-2.5 py-0.5 font-bold ${style.badgeClass}`}>
          {style.label} · {status === 'scheduled' ? 'Pre-Game Preview' : status === 'final' ? 'Final' : 'Live'}
        </span>
        {summary?.broadcast && (
          <span className="inline-flex items-center gap-1 rounded-full bg-black/45 px-2.5 py-0.5 font-medium text-zinc-200">
            <Tv className="h-3 w-3" />
            {summary.broadcast}
          </span>
        )}
      </div>

      <div className="relative z-10 my-3 flex w-full items-center justify-around gap-4">
        <TeamBadge team={home} />
        <div className="space-y-0.5">
          <div className="text-lg font-extrabold tracking-tight text-white">
            {status === 'scheduled'
              ? 'VS'
              : `${home.score ?? 0} – ${away.score ?? 0}`}
          </div>
          <div className="text-[11px] font-semibold text-zinc-200">{statusText}</div>
          {(summary?.venue) && (
            <div className="max-w-[180px] truncate text-[10px] text-zinc-300/80">
              {summary.venue}
            </div>
          )}
        </div>
        <TeamBadge team={away} />
      </div>

      {leaders.length > 0 ? (
        <div className="relative z-10 grid w-full grid-cols-1 gap-1.5 sm:grid-cols-2">
          {leaders.slice(0, 2).map((l) => (
            <div
              key={l.category}
              className="flex items-center justify-between rounded-xl border border-white/10 bg-black/40 px-2.5 py-1.5 text-[10px]"
            >
              <span className="truncate font-semibold text-white">{l.home?.name ?? '—'}</span>
              <span className="mx-1 shrink-0 text-zinc-400">{l.category}</span>
              <span className="truncate font-semibold text-white">{l.away?.name ?? '—'}</span>
            </div>
          ))}
        </div>
      ) : (
        <div className="relative z-10 text-[11px] text-zinc-300/85">
          {status === 'scheduled'
            ? 'Live team stats will appear once play begins.'
            : 'Detailed boxscore stats are not posted for this matchup.'}
        </div>
      )}
    </div>
  );
};
