import React, { useEffect, useState } from 'react';
import { ArrowLeft, ChevronRight, Loader2, UserRoundX } from 'lucide-react';
import type { ActorProfile, WorkedWithCoStar } from '@normandy/shared';
import { useAppStore } from '../store/useAppStore';
import { fetchActorProfile, fetchActorWorkedWith } from '../lib/api';
import { DEMO_ACTORS, DEMO_WORKED_WITH } from '../lib/mockData';

type ActorTab = 'overview' | 'credits' | 'worked_with';

function normalizeActorName(value?: string | null): string {
  return String(value ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
}

export const ActorProfilePage: React.FC = () => {
  const { selectedActorId, selectedActorName, openActorProfile, openTitleDetail } = useAppStore();
  const [tab, setTab] = useState<ActorTab>('overview');
  const [actor, setActor] = useState<ActorProfile | null>(null);
  const [coStars, setCoStars] = useState<WorkedWithCoStar[]>([]);
  const [selectedCoStarIdx, setSelectedCoStarIdx] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [coStarsLoading, setCoStarsLoading] = useState(false);
  const [reloadTick, setReloadTick] = useState(0);

  useEffect(() => {
    if (!selectedActorId) {
      setActor(null);
      setError(null);
      setLoading(false);
      return;
    }
    if (!Number.isFinite(selectedActorId) || selectedActorId <= 0) {
      setActor(null);
      setCoStars([]);
      setCoStarsLoading(false);
      setError('This performer is not linked to a verified TMDB profile yet.');
      setLoading(false);
      return;
    }

    let cancelled = false;
    const demoActor = DEMO_ACTORS[selectedActorId];
    const normalizedSelection = normalizeActorName(selectedActorName);
    const canUseDemo =
      Boolean(demoActor) &&
      (!normalizedSelection || normalizeActorName(demoActor!.name) === normalizedSelection);

    setActor(null);
    setCoStars([]);
    setError(null);
    setLoading(true);
    setCoStarsLoading(true);
    setSelectedCoStarIdx(0);

    void fetchActorProfile(selectedActorId)
      .then((liveActor) => {
        if (cancelled) return;
        if (liveActor) {
          setActor(liveActor);
          setError(null);
        } else if (canUseDemo && demoActor) {
          setActor(demoActor);
          setError(null);
        } else {
          setActor(null);
          const label = selectedActorName ? ` for ${selectedActorName}` : '';
          setError(
            `No verified TMDB profile could be loaded${label}. The actor may be a guest performer, or the TMDB key/worker is unavailable.`,
          );
        }
      })
      .catch(() => {
        if (cancelled) return;
        if (canUseDemo && demoActor) {
          setActor(demoActor);
          setError(null);
        } else {
          setActor(null);
          const label = selectedActorName ? ` for ${selectedActorName}` : '';
          setError(`Could not reach the profile service${label}. Check your connection and try again.`);
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    // Co-star credits load independently so the main profile appears immediately.
    void fetchActorWorkedWith(selectedActorId)
      .then((liveCoStars) => {
        if (cancelled) return;
        if (liveCoStars.length > 0) {
          setCoStars(liveCoStars);
        } else if (canUseDemo && DEMO_WORKED_WITH[selectedActorId]) {
          setCoStars(DEMO_WORKED_WITH[selectedActorId]);
        } else {
          setCoStars([]);
        }
      })
      .catch(() => {
        if (cancelled) return;
        setCoStars(canUseDemo && DEMO_WORKED_WITH[selectedActorId] ? DEMO_WORKED_WITH[selectedActorId] : []);
      })
      .finally(() => {
        if (!cancelled) setCoStarsLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [selectedActorId, selectedActorName, reloadTick]);

  if (!selectedActorId) return null;

  if (loading || !actor) {
    const headingName = selectedActorName || 'Performer profile';
    return (
      <div className="fixed inset-0 z-[60] overflow-y-auto bg-[#0c0a09]/95 backdrop-blur-xl">
        <div className="pointer-events-none fixed inset-0 bg-[radial-gradient(ellipse_at_top,_rgba(120,68,36,0.18),_transparent_60%)]" />
        <div className="relative mx-auto flex min-h-full max-w-3xl items-center justify-center p-6">
          <div className="tv-glass w-full rounded-3xl p-8 text-center">
            <button
              data-focusable="true"
              onClick={() => openActorProfile(null)}
              className="mb-6 inline-flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-1.5 text-xs font-medium text-zinc-200 hover:bg-white hover:text-black"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span>Back</span>
            </button>
            {loading ? (
              <>
                <Loader2 className="mx-auto h-9 w-9 animate-spin text-white" />
                <h1 className="mt-4 text-xl font-bold text-white">{headingName}</h1>
                <p className="mt-1 text-xs text-zinc-400">Loading verified TMDB profile...</p>
              </>
            ) : (
              <>
                <UserRoundX className="mx-auto h-9 w-9 text-zinc-300" />
                <h1 className="mt-4 text-xl font-bold text-white">{headingName}</h1>
                <p className="mx-auto mt-2 max-w-md text-xs leading-relaxed text-zinc-400">
                  {error ?? 'Profile unavailable.'}
                </p>
                <div className="mt-5 flex items-center justify-center gap-2">
                  <button
                    data-focusable="true"
                    onClick={() => setReloadTick((n) => n + 1)}
                    className="rounded-full accent-bg px-4 py-2 text-xs font-bold text-white hover:opacity-90"
                  >
                    Try again
                  </button>
                  <button
                    data-focusable="true"
                    onClick={() => openActorProfile(null)}
                    className="rounded-full bg-white/10 px-4 py-2 text-xs font-semibold text-zinc-200 hover:bg-white/20"
                  >
                    Go back
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    );
  }

  // Build SVG path for Popularity sparkline (Image 1)
  const pts = actor.popularitySeries;
  const maxVal = Math.max(10, ...pts.map((p) => p.value));
  const minVal = Math.min(0, ...pts.map((p) => p.value));
  const peakIdx = pts.reduce((best, cur, i, arr) => (cur.value > arr[best].value ? i : best), 0);
  const svgCoords = pts.map((p, i) => {
    const x = pts.length > 1 ? (i / (pts.length - 1)) * 680 + 10 : 350;
    const norm = (p.value - minVal) / Math.max(1, maxVal - minVal);
    const y = 115 - norm * 90;
    return { x, y, ...p };
  });
  const polylinePath = svgCoords.map((c, i) => `${i === 0 ? 'M' : 'L'} ${c.x} ${c.y}`).join(' ');
  const peakCoord = svgCoords[peakIdx];
  const selectedCoStar = coStars[selectedCoStarIdx];

  return (
    <div className="fixed inset-0 z-[60] overflow-y-auto bg-[#0c0a09]/95 backdrop-blur-xl">
      {/* Warm ambient background glow matching Image 1 & 5 */}
      <div className="pointer-events-none fixed inset-0 bg-[radial-gradient(ellipse_at_top,_rgba(120,68,36,0.18),_transparent_60%)]" />

      <div className="relative mx-auto flex max-w-6xl flex-col gap-6 p-6 pt-[calc(env(safe-area-inset-top,0px)+1rem)] md:flex-row md:pt-6">
        {/* Persistent Left Sidebar matching Image 1 & 5 */}
        <aside className="tv-glass flex w-full shrink-0 flex-col justify-between rounded-3xl p-5 md:w-72">
          <div>
            <button
              data-focusable="true"
              onClick={() => openActorProfile(null)}
              className="mb-4 inline-flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-1.5 text-xs font-medium text-zinc-200 hover:bg-white hover:text-black"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span>Back</span>
            </button>

            <div className="mx-auto w-36 overflow-hidden rounded-2xl border border-white/15 bg-zinc-900">
              {actor.profilePath ? (
                <img
                  src={actor.profilePath}
                  alt={actor.name}
                  className="aspect-[3/4] w-full object-cover"
                />
              ) : (
                <div className="flex aspect-[3/4] items-center justify-center text-3xl font-bold text-zinc-400">
                  {actor.name.charAt(0)}
                </div>
              )}
            </div>

            <div className="mt-4 text-center">
              <h1 className="text-xl font-bold text-white">{actor.name}</h1>
              <p className="text-xs text-zinc-400">{actor.subtitle}</p>
            </div>

            <div className="mt-5 space-y-2.5 border-t border-white/10 pt-4 text-xs">
              <div className="flex justify-between gap-2">
                <span className="text-zinc-500">Trending</span>
                <span className="font-semibold text-white">
                  {actor.trendingRank ? `No. ${actor.trendingRank} this week` : 'Rising'}
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-zinc-500">Age</span>
                <span className="text-right font-medium text-zinc-200">
                  {actor.age ? `${actor.age}` : '—'}
                  {actor.birthday ? ` · born ${actor.birthday}` : ''}
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-zinc-500">From</span>
                <span className="text-right font-medium text-zinc-200">
                  {actor.placeOfBirth ?? '—'}
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-zinc-500">Awards</span>
                <span className="font-semibold text-zinc-200">
                  {actor.awardsWon} won · {actor.awardsNominated} nominated
                </span>
              </div>
            </div>
          </div>

          {/* 2x2 ON SCREEN Stats Grid */}
          <div className="mt-6">
            <div className="mb-2 text-[10px] font-semibold uppercase tracking-widest text-zinc-500">
              On Screen
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div className="rounded-xl border border-white/10 bg-zinc-900/70 p-2.5">
                <div className="text-lg font-bold text-white">{actor.movieCount}</div>
                <div className="text-[11px] text-zinc-400">movies</div>
              </div>
              <div className="rounded-xl border border-white/10 bg-zinc-900/70 p-2.5">
                <div className="text-lg font-bold text-white">{actor.seriesCount}</div>
                <div className="text-[11px] text-zinc-400">series</div>
              </div>
              <div className="rounded-xl border border-white/10 bg-zinc-900/70 p-2.5">
                <div className="text-lg font-bold text-white">{actor.firstRoleYear ?? '—'}</div>
                <div className="text-[11px] text-zinc-400">first role</div>
              </div>
              <div className="rounded-xl border border-white/10 bg-zinc-900/70 p-2.5">
                <div className="text-lg font-bold text-white">{actor.inPlaylistCount}</div>
                <div className="text-[11px] text-zinc-400">in your library</div>
              </div>
            </div>
          </div>
        </aside>

        {/* Right Main Content */}
        <main className="flex-1 space-y-5">
          {/* Header Bar */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 rounded-full bg-zinc-900/80 border border-white/10 px-4 py-1.5 text-xs">
              <span className="font-bold text-white">Citadel TV</span>
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
            </div>

            <div className="flex items-center gap-1.5 rounded-full bg-zinc-900/80 border border-white/10 p-1">
              {[
                { id: 'overview', label: 'Overview' },
                { id: 'credits', label: 'Movies and series' },
                { id: 'worked_with', label: 'Worked with' },
              ].map((item) => (
                <button
                  key={item.id}
                  data-focusable="true"
                  onClick={() => setTab(item.id as ActorTab)}
                  className={`rounded-full px-4 py-1.5 text-xs font-semibold transition ${
                    tab === item.id
                      ? 'bg-white text-black'
                      : 'text-zinc-300 hover:bg-white/10 hover:text-white'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>

          {tab === 'overview' && (
            <div className="space-y-5">
              <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
                {/* ABOUT Card */}
                <div className="tv-panel rounded-3xl p-6 lg:col-span-7">
                  <div className="text-[11px] font-semibold uppercase tracking-widest text-zinc-500">
                    About
                  </div>
                  <p className="mt-3 text-sm leading-relaxed text-zinc-200">{actor.biography}</p>
                  <div className="mt-4 text-[11px] text-zinc-500">From public sources · TMDB & Wikidata</div>
                </div>

                {/* AWARDS Card */}
                <div className="tv-panel rounded-3xl p-6 lg:col-span-5">
                  <div className="text-[11px] font-semibold uppercase tracking-widest text-zinc-500">
                    Awards
                  </div>
                  <div className="mt-3 flex items-baseline gap-6">
                    <div>
                      <div className="text-3xl font-bold text-white">{actor.awardsWon}</div>
                      <div className="text-xs text-zinc-400">won</div>
                    </div>
                    <div>
                      <div className="text-3xl font-bold text-zinc-300">{actor.awardsNominated}</div>
                      <div className="text-xs text-zinc-400">nominated</div>
                    </div>
                  </div>
                  <div className="mt-4 space-y-2">
                    {actor.awards.slice(0, 6).map((aw, i) => (
                      <div key={i} className="flex items-center gap-2.5 text-xs">
                        <span
                          className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                            aw.status === 'won'
                              ? 'bg-white text-black'
                              : 'bg-zinc-800 text-zinc-300'
                          }`}
                        >
                          {aw.status === 'won' ? 'Won' : 'Nom'}
                        </span>
                        <span className="text-zinc-500">{aw.year}</span>
                        <span className="truncate font-medium text-zinc-200">{aw.name}</span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              {/* Popularity Sparkline Card */}
              <div className="tv-panel rounded-3xl p-6">
                <div className="flex items-center justify-between">
                  <div className="text-[11px] font-semibold uppercase tracking-widest text-zinc-500">
                    Popularity, Last 3 Months
                  </div>
                  {peakCoord && (
                    <div className="text-xs text-zinc-400">Highest on {peakCoord.date}</div>
                  )}
                </div>

                <div className="mt-4">
                  <svg viewBox="0 0 700 130" className="h-36 w-full overflow-visible">
                    <path
                      d={polylinePath}
                      fill="none"
                      stroke="rgba(255,255,255,0.88)"
                      strokeWidth="2.5"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                    {peakCoord && (
                      <g>
                        <circle cx={peakCoord.x} cy={peakCoord.y} r="5" fill="#ffffff" />
                        <text
                          x={peakCoord.x}
                          y={peakCoord.y - 12}
                          fill="#e4e4e7"
                          fontSize="11"
                          fontWeight="600"
                        >
                          Peak {peakCoord.date}
                        </text>
                      </g>
                    )}
                  </svg>
                </div>
              </div>
            </div>
          )}

          {tab === 'credits' && (
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4">
              {actor.credits.map((c) => (
                <button
                  key={`${c.mediaType}-${c.id}`}
                  type="button"
                  data-focusable="true"
                  onClick={() => {
                    openTitleDetail({
                      id: `tmdb:${c.id}`,
                      type: c.mediaType === 'tv' ? 'series' : 'movie',
                      name: c.title,
                      poster: c.poster,
                      releaseInfo: c.year ? String(c.year) : undefined,
                    });
                    openActorProfile(null);
                  }}
                  className="tv-panel group overflow-hidden rounded-2xl text-left transition hover:scale-[1.02] hover:border-white/30"
                >
                  <div className="aspect-[2/3] bg-zinc-900">
                    {c.poster && (
                      <img src={c.poster} alt={c.title} className="h-full w-full object-cover" />
                    )}
                  </div>
                  <div className="p-3">
                    <div className="truncate text-xs font-semibold text-white group-hover:underline">{c.title}</div>
                    <div className="truncate text-[11px] text-zinc-400">
                      {c.year ?? '—'} {c.character ? `· ${c.character}` : ''}
                    </div>
                  </div>
                </button>
              ))}
            </div>
          )}

          {tab === 'worked_with' && (
            <div className="space-y-5">
              {/* Co-star Horizontal Cards matching Image 5 */}
              {coStarsLoading && coStars.length === 0 && (
                <div className="flex items-center gap-2 rounded-2xl border border-white/10 bg-zinc-900/60 px-4 py-3 text-xs text-zinc-400">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  <span>Loading co-star credits...</span>
                </div>
              )}
              {!coStarsLoading && coStars.length === 0 && (
                <div className="rounded-2xl border border-white/10 bg-zinc-900/60 px-4 py-3 text-xs text-zinc-400">
                  No co-star credits are available for this performer yet.
                </div>
              )}
              <div className="flex gap-3 overflow-x-auto pb-2">
                {coStars.map((cs, idx) => {
                  const isFocused = idx === selectedCoStarIdx;
                  return (
                    <div
                      key={cs.id}
                      data-focusable="true"
                      tabIndex={0}
                      onClick={() => setSelectedCoStarIdx(idx)}
                      className={`w-40 shrink-0 cursor-pointer rounded-2xl border p-3 text-center transition ${
                        isFocused
                          ? 'border-white bg-white/10'
                          : 'border-white/10 bg-zinc-900/70 hover:border-white/30'
                      }`}
                    >
                      <div className="text-xs font-semibold text-white truncate">{cs.name}</div>
                      <div className="mx-auto mt-2 h-24 w-24 overflow-hidden rounded-xl bg-zinc-800">
                        {cs.profilePath && (
                          <img src={cs.profilePath} alt={cs.name} className="h-full w-full object-cover" />
                        )}
                      </div>
                      <div className="mt-2 text-[11px] text-zinc-400">
                        {cs.titlesTogether} titles together
                      </div>
                      {isFocused && (
                        <button
                          data-focusable="true"
                          onClick={(e) => {
                            e.stopPropagation();
                            openActorProfile(cs.id, cs.name);
                          }}
                          className="mt-2 inline-flex items-center gap-0.5 text-[11px] font-semibold text-white hover:underline"
                        >
                          <span>Open profile</span>
                          <ChevronRight className="h-3 w-3" />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* TOGETHER Timeline & Shared Titles Card matching Image 5 */}
              {selectedCoStar && (
                <div className="tv-panel rounded-3xl p-6">
                  <div className="text-[11px] font-semibold uppercase tracking-widest text-zinc-500">
                    Together
                  </div>
                  <div className="mt-3 flex flex-col gap-6 md:flex-row">
                    <div className="w-full shrink-0 md:w-52">
                      <div className="flex items-baseline gap-2">
                        <span className="text-4xl font-bold text-white">
                          {selectedCoStar.titlesTogether}
                        </span>
                        <span className="text-sm text-zinc-400">titles</span>
                      </div>
                      <div className="mt-3 flex items-center gap-2 text-xs text-zinc-400">
                        <span>{selectedCoStar.firstYear ?? '—'}</span>
                        <div className="h-px flex-1 bg-white/20" />
                        <span>{selectedCoStar.latestYear ?? '—'}</span>
                      </div>
                      <div className="mt-4 space-y-2 text-xs">
                        <div>
                          <div className="text-zinc-500">First</div>
                          <div className="font-semibold text-white">
                            {selectedCoStar.firstTitle} · {selectedCoStar.firstYear}
                          </div>
                        </div>
                        <div>
                          <div className="text-zinc-500">Latest</div>
                          <div className="font-semibold text-white">
                            {selectedCoStar.latestTitle} · {selectedCoStar.latestYear}
                          </div>
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-1 gap-3 overflow-x-auto pb-1">
                      {selectedCoStar.sharedTitles.map((st) => (
                        <button
                          key={`${st.mediaType}-${st.id}`}
                          type="button"
                          data-focusable="true"
                          onClick={() => {
                            openTitleDetail({
                              id: `tmdb:${st.id}`,
                              type: st.mediaType === 'tv' ? 'series' : 'movie',
                              name: st.title,
                              poster: st.poster,
                              releaseInfo: st.year ? String(st.year) : undefined,
                            });
                            openActorProfile(null);
                          }}
                          className="group w-36 shrink-0 overflow-hidden rounded-2xl border border-white/10 bg-zinc-900/70 text-left transition hover:scale-[1.02] hover:border-white/30"
                        >
                          <div className="aspect-[2/3] bg-zinc-800">
                            {st.poster && (
                              <img src={st.poster} alt={st.title} className="h-full w-full object-cover" />
                            )}
                          </div>
                          <div className="p-2.5">
                            <div className="truncate text-xs font-semibold text-white group-hover:underline">{st.title}</div>
                            <div className="truncate text-[10px] text-zinc-400">
                              {st.year} {st.coStarCharacter ? `· ${st.coStarCharacter}` : ''}
                            </div>
                          </div>
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}
        </main>
      </div>
    </div>
  );
};
