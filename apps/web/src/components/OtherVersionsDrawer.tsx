import React, { useMemo, useState } from 'react';
import { Check, Copy, ExternalLink, Volume2, VolumeX, X } from 'lucide-react';
import {
  buildExternalPlayerUrl,
  getStreamLanguages,
  type PlaybackSettings,
  type ResolvedStream,
} from '@normandy/shared';
import { isLikelyBrowserSilentCodec, isNativeAndroidTv } from '../lib/playerBridge';
import { matchesPreferredLanguages } from '../lib/trackLabels';

interface OtherVersionsDrawerProps {
  open: boolean;
  versions: ResolvedStream[];
  currentStreamId: string;
  externalPlayer?: PlaybackSettings['externalPlayer'];
  preferredLanguages?: string[];
  onlyShowPreferredLanguages?: boolean;
  onSelectVersion: (stream: ResolvedStream) => void;
  onClose: () => void;
}

export const OtherVersionsDrawer: React.FC<OtherVersionsDrawerProps> = ({
  open,
  versions,
  currentStreamId,
  externalPlayer = 'builtin',
  preferredLanguages = [],
  onlyShowPreferredLanguages = false,
  onSelectVersion,
  onClose,
}) => {
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [langFilter, setLangFilter] = useState<string>('all');
  const [showAllOverride, setShowAllOverride] = useState(false);

  const filterByPref = onlyShowPreferredLanguages && preferredLanguages.length > 0 && !showAllOverride;

  const baseVersions = useMemo(() => {
    if (!filterByPref) return versions;
    return versions.filter((v) => {
      if (v.id === currentStreamId) return true;
      const langs = getStreamLanguages(v);
      if (langs.length === 0) return true;
      return langs.some((l) => matchesPreferredLanguages(l, l, preferredLanguages, true));
    });
  }, [versions, filterByPref, currentStreamId, preferredLanguages]);

  const hiddenByPrefCount = Math.max(0, versions.length - baseVersions.length);

  const availableLanguages = useMemo(() => {
    const counts = new Map<string, number>();
    for (const v of baseVersions) {
      for (const l of getStreamLanguages(v)) {
        counts.set(l, (counts.get(l) ?? 0) + 1);
      }
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1]);
  }, [baseVersions]);

  const filteredVersions = useMemo(() => {
    if (langFilter === 'all') return baseVersions;
    return baseVersions.filter((v) => getStreamLanguages(v).includes(langFilter));
  }, [baseVersions, langFilter]);

  if (!open) return null;

  const onWeb = !isNativeAndroidTv();
  const targetExternal = externalPlayer !== 'builtin' ? externalPlayer : 'vlc';

  return (
    <div className="tv-glass absolute bottom-32 right-4 top-4 z-40 flex w-full max-w-md flex-col rounded-2xl p-4 shadow-glass">
      <div className="flex items-center justify-between border-b border-white/10 pb-3">
        <div>
          <h3 className="text-sm font-semibold text-white">Same title, other version</h3>
          <p className="text-xs text-zinc-400">
            Title-optimized sources · switches mid-playback
          </p>
        </div>
        <button
          data-focusable="true"
          onClick={onClose}
          className="rounded-full p-1.5 text-zinc-400 hover:bg-white/10 hover:text-white"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {(availableLanguages.length > 0 || (onlyShowPreferredLanguages && preferredLanguages.length > 0)) && (
        <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
          {onlyShowPreferredLanguages && preferredLanguages.length > 0 && (
            <button
              type="button"
              onClick={() => {
                setShowAllOverride((v) => !v);
                setLangFilter('all');
              }}
              className="rounded-full border border-white/15 bg-white/5 px-2.5 py-0.5 text-[10px] font-semibold text-zinc-200 hover:bg-white/15"
            >
              {showAllOverride
                ? 'Preferred only'
                : hiddenByPrefCount > 0
                  ? `Show all (${hiddenByPrefCount} hidden)`
                  : `Filtered: ${preferredLanguages.join(', ')}`}
            </button>
          )}
          <button
            type="button"
            onClick={() => setLangFilter('all')}
            className={`rounded-full px-2.5 py-0.5 text-[10px] font-semibold transition ${
              langFilter === 'all' ? 'accent-bg' : 'bg-white/10 text-zinc-300 hover:bg-white/20'
            }`}
          >
            All ({baseVersions.length})
          </button>
          {availableLanguages.map(([lang, count]) => (
            <button
              key={lang}
              type="button"
              onClick={() => setLangFilter(lang)}
              className={`rounded-full px-2.5 py-0.5 text-[10px] font-semibold transition ${
                langFilter === lang ? 'accent-bg' : 'bg-white/10 text-zinc-300 hover:bg-white/20'
              }`}
            >
              {lang} ({count})
            </button>
          ))}
        </div>
      )}

      <div className="mt-3 min-h-0 flex-1 space-y-2 overflow-y-auto overscroll-contain pb-2 pr-1">
        {filteredVersions.map((stream) => {
          const isPlaying = stream.id === currentStreamId;
          const mayBeSilent = onWeb && isLikelyBrowserSilentCodec(stream);
          const streamLangLabel = stream.badges.language || getStreamLanguages(stream).join(' / ');
          return (
            <div
              key={stream.id}
              className={`rounded-xl border p-3 transition ${
                isPlaying
                  ? 'border-white bg-white/10'
                  : 'border-white/10 bg-zinc-900/60 hover:bg-white/5'
              }`}
            >
              <button
                data-focusable="true"
                onClick={() => onSelectVersion(stream)}
                className="flex w-full items-center justify-between gap-3 text-left"
              >
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-semibold text-white">
                    {stream.cleanTitle}
                  </div>
                  <div className="mt-0.5 truncate text-[11px] uppercase tracking-wide text-zinc-400">
                    {stream.addonName} {stream.subtitle ? `· ${stream.subtitle}` : ''}
                  </div>
                </div>

                <div className="flex shrink-0 flex-wrap items-center justify-end gap-1">
                  {streamLangLabel && (
                    <span className="rounded bg-sky-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-sky-200">
                      {streamLangLabel}
                    </span>
                  )}
                  {stream.isDebridCached && (
                    <span className="rounded bg-emerald-500/20 px-1.5 py-0.5 text-[10px] font-bold text-emerald-300">
                      Cached
                    </span>
                  )}
                  {stream.audioTag && (
                    <span className="rounded bg-white/10 px-1.5 py-0.5 text-[10px] font-semibold text-zinc-200">
                      {stream.audioTag}
                    </span>
                  )}
                  {stream.sizeText && (
                    <span className="rounded bg-white/10 px-1.5 py-0.5 text-[10px] text-zinc-300">
                      {stream.sizeText}
                    </span>
                  )}
                  {stream.badges.resolution && (
                    <span className="rounded-md bg-white/15 px-2 py-0.5 text-[11px] font-bold text-white">
                      {stream.badges.resolution}
                    </span>
                  )}
                  {stream.badges.hdr && (
                    <span className="rounded-md bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-amber-200">
                      {stream.badges.hdr}
                    </span>
                  )}
                </div>
              </button>

              <div className="mt-2 flex items-center justify-between border-t border-white/5 pt-2 text-[10px]">
                <div className="flex items-center gap-1.5">
                  {onWeb && (
                    <span
                      className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-semibold ${
                        mayBeSilent
                          ? 'bg-amber-500/15 text-amber-300'
                          : 'bg-emerald-500/15 text-emerald-300'
                      }`}
                    >
                      {mayBeSilent ? (
                        <VolumeX className="h-2.5 w-2.5" />
                      ) : (
                        <Volume2 className="h-2.5 w-2.5" />
                      )}
                      {mayBeSilent ? 'Dolby / MKV' : 'Web Audio'}
                    </span>
                  )}
                  {isPlaying && (
                    <span className="inline-flex items-center gap-1 font-semibold text-emerald-400">
                      <Check className="h-3 w-3" />
                      Playing
                    </span>
                  )}
                </div>

                {stream.url && (
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        void navigator.clipboard?.writeText(stream.url!);
                        setCopiedId(stream.id);
                        setTimeout(() => setCopiedId(null), 1800);
                      }}
                      className="inline-flex items-center gap-1 rounded-md bg-white/10 px-2 py-0.5 text-zinc-300 hover:bg-white/20 hover:text-white"
                    >
                      <Copy className="h-2.5 w-2.5" />
                      <span>{copiedId === stream.id ? 'Copied' : 'Copy'}</span>
                    </button>
                    <a
                      href={buildExternalPlayerUrl(targetExternal, stream.url)}
                      className="inline-flex items-center gap-1 rounded-md bg-white/10 px-2 py-0.5 font-semibold text-zinc-200 hover:bg-white/20 hover:text-white"
                    >
                      <ExternalLink className="h-2.5 w-2.5" />
                      <span className="uppercase">{targetExternal}</span>
                    </a>
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
