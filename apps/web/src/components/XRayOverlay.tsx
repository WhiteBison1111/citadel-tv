import React, { useEffect, useState } from 'react';
import { ChevronRight, Crosshair, ShieldCheck, Sparkles } from 'lucide-react';
import type { CastMember, XRayIdentifiedActor, XRayResponse } from '@normandy/shared';

interface XRayOverlayProps {
  title: string;
  badges?: { resolution?: string; fps?: string };
  xrayData: XRayResponse | null;
  loading: boolean;
  frameTainted?: boolean;
  zoomPickMode?: boolean;
  canZoomPick?: boolean;
  castList?: CastMember[];
  canTryVisionAi?: boolean;
  onTryVisionAi?: () => void;
  onToggleZoomPick?: () => void;
  onEnableProxyAndRetry?: () => void;
  onOpenActorProfile: (actorId: number, actorName?: string) => void;
}

const ROLE_LABELS: Record<XRayIdentifiedActor['roleKind'], string> = {
  live_action: 'On Screen',
  in_scene: 'In Scene',
  voice: 'Voice Actor',
  animated: 'Animated Character',
  cgi: 'CGI / Mo-Cap',
  masked: 'Masked / Prosthetic',
};

const SIGNAL_LABELS: Record<string, string> = {
  'face-embeddings': 'Face Embeddings',
  'shadow-lift': 'Shadow Lift',
  dialogue: 'Dialogue',
  'multi-frame': 'Multi-Frame',
  'zoom-crop': 'Zoomed',
};

export const XRayOverlay: React.FC<XRayOverlayProps> = ({
  title,
  badges,
  xrayData,
  loading,
  frameTainted,
  zoomPickMode,
  canZoomPick,
  castList = [],
  canTryVisionAi,
  onTryVisionAi,
  onToggleZoomPick,
  onEnableProxyAndRetry,
  onOpenActorProfile,
}) => {
  const [showFullCast, setShowFullCast] = useState(false);
  const rawActors = xrayData?.actors ?? [];
  const showingCastList = showFullCast && castList.length > 0;
  const actors: XRayIdentifiedActor[] = showingCastList
    ? castList.slice(0, 16).map((c) => ({
        id: c.id,
        name: c.name,
        character: c.character,
        profilePath: c.profilePath,
        roleKind: c.roleKind ?? 'live_action',
        confidence: 0,
        bio: c.character ? `${c.name} portrays ${c.character} in ${title}.` : `${c.name} appears in ${title}.`,
      }))
    : rawActors;
  const [selectedIndex, setSelectedIndex] = useState(0);

  useEffect(() => {
    setSelectedIndex(0);
    setShowFullCast(false);
  }, [xrayData?.timestampSec, xrayData?.provider, rawActors.length]);

  const isFallbackCast = showingCastList || xrayData?.provider === 'cast-fallback';
  const isFaceId = !showingCastList && xrayData?.provider === 'face-id';
  const frameScanned = xrayData?.frameCaptured !== false && xrayData?.provider !== 'cast-fallback';
  const providerLabel =
    xrayData?.provider === 'face-id'
      ? 'Face ID'
      : xrayData?.provider === 'groq'
        ? 'Groq Vision AI'
        : xrayData?.provider === 'gemini'
          ? 'Gemini Vision AI'
          : xrayData?.provider === 'workers_ai'
            ? 'Workers AI'
            : xrayData?.provider === 'openai_compat'
              ? 'Custom Vision AI'
              : xrayData?.provider === 'cache'
                ? 'Cached'
                : 'Full Cast List';

  return (
    <div className="pointer-events-none absolute inset-0 z-20 flex flex-col justify-between bg-gradient-to-t from-black/90 via-black/15 to-black/75 px-6 pt-6 pb-28">
      {/* Top Info Bar matching Image 4 */}
      <div className="flex items-start justify-between">
        <div>
          <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-zinc-300">
            <span className="font-bold tracking-tight text-white">Citadel TV</span>
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
            {badges?.resolution && (
              <span className="rounded bg-white/15 px-1.5 py-0.5 text-[10px] font-semibold text-white">
                {badges.resolution}
              </span>
            )}
            {badges?.fps && (
              <span className="rounded bg-white/15 px-1.5 py-0.5 text-[10px] font-semibold text-white">
                {badges.fps}
              </span>
            )}
            <span
              className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold ${
                !loading && isFaceId
                  ? 'border-emerald-400/35 bg-emerald-500/20 text-emerald-200'
                  : 'border-amber-400/30 bg-amber-500/20 text-amber-200'
              }`}
            >
              <Sparkles className="h-2.5 w-2.5" />
              X-Ray ·{' '}
              {loading
                ? 'Scanning frame...'
                : `${providerLabel}${frameScanned && !showingCastList ? ' · Scanned' : ''}`}
            </span>
            {!loading &&
              frameScanned &&
              (xrayData?.signalsUsed ?? [])
                .filter((s) => Boolean(SIGNAL_LABELS[s]))
                .map((sig) => (
                  <span
                    key={sig}
                    className="rounded-full bg-white/10 border border-white/15 px-2 py-0.5 text-[10px] font-medium text-zinc-200"
                  >
                    {SIGNAL_LABELS[sig]}
                  </span>
                ))}
            {canZoomPick && onToggleZoomPick && !loading && (
              <button
                type="button"
                data-focusable="true"
                onClick={onToggleZoomPick}
                className={`pointer-events-auto inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[10px] font-bold transition ${
                  zoomPickMode
                    ? 'accent-bg shadow-pill'
                    : 'bg-white/15 text-white hover:bg-white/25 border border-white/15'
                }`}
              >
                <Crosshair className="h-3 w-3" />
                <span>{zoomPickMode ? 'Cancel Zoom' : 'Zoom & Scan Person'}</span>
              </button>
            )}
          </div>
          <h2 className="mt-1 text-lg font-semibold text-white drop-shadow">{title}</h2>
          {zoomPickMode && (
            <div className="mt-2 inline-flex items-center gap-2 rounded-full border border-white/25 bg-black/85 px-3.5 py-1.5 text-xs font-medium text-white shadow-glass">
              <Crosshair className="h-3.5 w-3.5 accent-text" />
              <span>
                Click or tap any person in the paused frame to zoom in &amp; identify them (Esc to cancel)
              </span>
            </div>
          )}
          {!loading && (xrayData?.note || frameTainted) && (
            <div className="pointer-events-auto mt-1.5 flex flex-wrap items-center gap-2.5 max-w-2xl rounded-xl bg-black/75 border border-amber-400/25 px-3 py-1.5 text-[11px] text-amber-200/95">
              <span>
                {xrayData?.note ||
                  'Stream blocked pixel capture due to upstream CORS headers. Enable CORS Proxy to scan this paused frame.'}
              </span>
              {(frameTainted || xrayData?.frameCaptured === false) && onEnableProxyAndRetry && (
                <button
                  data-focusable="true"
                  onClick={onEnableProxyAndRetry}
                  className="inline-flex items-center gap-1 rounded-full accent-bg px-2.5 py-1 text-[10px] font-bold"
                >
                  <ShieldCheck className="h-3 w-3" />
                  <span>Reload via CORS Proxy &amp; Scan</span>
                </button>
              )}
            </div>
          )}
        </div>

        <div className="text-sm font-medium text-zinc-200">
          {new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}
        </div>
      </div>

      {/* Bottom Floating Bio Card + Circular Avatar Strip (matches Image 4) */}
      <div className="pointer-events-auto flex flex-col gap-4">
        {!loading && actors[selectedIndex] && (() => {
          const activeActor = actors[selectedIndex];
          return (
            <div className="flex justify-end">
              <div className="tv-glass flex max-w-md items-center gap-4 rounded-2xl p-4 shadow-glass">
                {activeActor.profilePath ? (
                  <img
                    src={activeActor.profilePath}
                    alt={activeActor.name}
                    className="h-24 w-20 rounded-xl object-cover ring-1 ring-white/15"
                  />
                ) : (
                  <div className="flex h-24 w-20 items-center justify-center rounded-xl bg-zinc-800 text-2xl font-bold text-zinc-300">
                    {activeActor.name.charAt(0)}
                  </div>
                )}
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <h3 className="truncate text-base font-semibold text-white">
                      {activeActor.name}
                    </h3>
                    <span
                      title={
                        activeActor.visibility && activeActor.visibility !== 'face'
                          ? `Identified without a clear face (${activeActor.visibility.replace('_', ' ')}) using build, hair, clothing, continuity and dialogue`
                          : undefined
                      }
                      className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider ${
                        !isFallbackCast &&
                        activeActor.visibility &&
                        activeActor.visibility !== 'face'
                          ? 'border border-amber-300/40 bg-amber-400/15 text-amber-200'
                          : 'bg-white/10 text-zinc-200'
                      }`}
                    >
                      {isFallbackCast
                        ? 'Cast'
                        : activeActor.visibility && activeActor.visibility !== 'face'
                          ? 'Likely'
                          : (ROLE_LABELS[activeActor.roleKind] ?? 'On Screen')}
                    </span>
                  </div>
                  <p className="mt-0.5 text-xs font-medium text-zinc-300">
                    as {activeActor.character}
                  </p>
                  <p className="mt-2 line-clamp-3 text-xs leading-relaxed text-zinc-400">
                    {activeActor.bio}
                  </p>
                </div>
              </div>
            </div>
          );
        })()}

        {/* Horizontal Avatar Strip */}
        <div className="flex items-center gap-2.5 overflow-x-auto pb-1">
          {loading ? (
            <div className="rounded-full bg-zinc-900/90 border border-white/10 px-4 py-2 text-xs text-zinc-300">
              Scanning frame with Face ID &amp; TMDB cast...
            </div>
          ) : !loading && frameScanned && actors.length === 0 ? (
            <div className="flex flex-wrap items-center gap-2">
              <div className="rounded-full bg-zinc-900/90 border border-white/15 px-4 py-2 text-xs text-zinc-200">
                {providerLabel}: no clear face matched in this shot.
              </div>
              {canTryVisionAi && onTryVisionAi && (
                <button
                  type="button"
                  data-focusable="true"
                  onClick={onTryVisionAi}
                  className="inline-flex items-center gap-1.5 rounded-full border border-amber-400/35 bg-amber-500/20 px-3.5 py-2 text-xs font-semibold text-amber-100 hover:bg-amber-500/35"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  <span>Try AI Scene Scan</span>
                </button>
              )}
              {castList.length > 0 && (
                <button
                  type="button"
                  data-focusable="true"
                  onClick={() => setShowFullCast(true)}
                  className="rounded-full border border-white/15 bg-white/10 px-3.5 py-2 text-xs font-semibold text-white hover:bg-white/20"
                >
                  Show Cast ({castList.length})
                </button>
              )}
            </div>
          ) : (
            actors.map((actor, idx) => {
              const isSelected = idx === selectedIndex;
              const hasVerifiedProfile = Number.isFinite(actor.id) && actor.id > 0;
              if (isSelected) {
                if (!hasVerifiedProfile) {
                  return (
                    <div
                      key={`${actor.id}-${idx}`}
                      className="flex shrink-0 items-center gap-3 rounded-full border border-white/15 bg-zinc-900/90 py-1.5 pl-1.5 pr-4 text-left"
                    >
                      {actor.profilePath ? (
                        <img
                          src={actor.profilePath}
                          alt={actor.name}
                          className="h-10 w-10 rounded-full object-cover"
                        />
                      ) : (
                        <div className="flex h-10 w-10 items-center justify-center rounded-full bg-zinc-800 text-sm font-bold text-white">
                          {actor.name.charAt(0)}
                        </div>
                      )}
                      <div>
                        <div className="text-xs font-bold leading-tight text-white">{actor.name}</div>
                        <div className="text-[11px] font-medium text-amber-200/90">
                          Profile not linked to TMDB
                        </div>
                      </div>
                    </div>
                  );
                }
                return (
                  <button
                    key={`${actor.id}-${idx}`}
                    data-focusable="true"
                    onClick={() => onOpenActorProfile(actor.id, actor.name)}
                    className="flex shrink-0 items-center gap-3 rounded-full accent-bg py-1.5 pl-1.5 pr-4 text-left shadow-pill transition"
                  >
                    {actor.profilePath ? (
                      <img
                        src={actor.profilePath}
                        alt={actor.name}
                        className="h-10 w-10 rounded-full object-cover"
                      />
                    ) : (
                      <div className="flex h-10 w-10 items-center justify-center rounded-full bg-zinc-900 text-sm font-bold text-white">
                        {actor.name.charAt(0)}
                      </div>
                    )}
                    <div>
                      <div className="text-xs font-bold leading-tight">{actor.name}</div>
                      <div className="flex items-center gap-0.5 text-[11px] font-medium opacity-75">
                        <span>Open profile</span>
                        <ChevronRight className="h-3 w-3" />
                      </div>
                    </div>
                  </button>
                );
              }

              return (
                <button
                  key={`${actor.id}-${idx}`}
                  data-focusable="true"
                  onClick={() => setSelectedIndex(idx)}
                  title={`${actor.name} (${actor.character})`}
                  className="shrink-0 rounded-full border border-white/15 bg-zinc-900/80 p-0.5 opacity-80 transition hover:scale-105 hover:opacity-100"
                >
                  {actor.profilePath ? (
                    <img
                      src={actor.profilePath}
                      alt={actor.name}
                      className="h-11 w-11 rounded-full object-cover"
                    />
                  ) : (
                    <div className="flex h-11 w-11 items-center justify-center rounded-full bg-zinc-800 text-sm font-semibold text-white">
                      {actor.name.charAt(0)}
                    </div>
                  )}
                </button>
              );
            })
          )}
          {!loading && actors.length > 0 && !showingCastList && canTryVisionAi && onTryVisionAi && (
            <button
              type="button"
              data-focusable="true"
              onClick={onTryVisionAi}
              className="shrink-0 inline-flex items-center gap-1 rounded-full border border-white/15 bg-zinc-900/80 px-3 py-1.5 text-[11px] font-semibold text-zinc-200 hover:bg-white/15 hover:text-white"
              title="Run Cloud Vision LLM scan instead of local Face ID"
            >
              <Sparkles className="h-3 w-3 text-amber-300" />
              <span>AI Scan</span>
            </button>
          )}
          {!loading && actors.length > 0 && castList.length > 0 && (
            <button
              type="button"
              data-focusable="true"
              onClick={() => {
                setSelectedIndex(0);
                setShowFullCast((v) => !v);
              }}
              className="shrink-0 rounded-full border border-white/15 bg-zinc-900/80 px-3 py-1.5 text-[11px] font-semibold text-zinc-300 hover:bg-white/15 hover:text-white"
            >
              {showingCastList ? 'Back to Match' : `Cast (${castList.length})`}
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
