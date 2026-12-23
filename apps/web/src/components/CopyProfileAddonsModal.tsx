import React, { useEffect, useMemo, useState } from 'react';
import { Check, Copy, Loader2, X } from 'lucide-react';
import type { InstalledAddon } from '@normandy/shared';
import { useAppStore } from '../store/useAppStore';

interface CopyProfileAddonsModalProps {
  open: boolean;
  onClose: () => void;
  initialSourceProfileId?: string;
}

function getManifestHost(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return url;
  }
}

export const CopyProfileAddonsModal: React.FC<CopyProfileAddonsModalProps> = ({
  open,
  onClose,
  initialSourceProfileId,
}) => {
  const {
    profiles,
    activeProfileId,
    addons,
    profileSettingsCache,
    copyProfileAddons,
  } = useAppStore();

  const defaultSourceId = initialSourceProfileId || profiles[0]?.id || activeProfileId;
  const [sourceProfileId, setSourceProfileId] = useState(defaultSourceId);
  const [targetProfileIds, setTargetProfileIds] = useState<string[]>([]);
  const [selectedAddonIds, setSelectedAddonIds] = useState<string[]>([]);
  const [mode, setMode] = useState<'merge' | 'replace'>('merge');
  const [includePlaylists, setIncludePlaylists] = useState(false);
  const [includeWetubeSubs, setIncludeWetubeSubs] = useState(false);
  const [saving, setSaving] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const sourceAddons: InstalledAddon[] = useMemo(() => {
    if (!sourceProfileId) return [];
    if (sourceProfileId === activeProfileId) return addons;
    return profileSettingsCache[sourceProfileId]?.addons ?? [];
  }, [sourceProfileId, activeProfileId, addons, profileSettingsCache]);

  const targetCandidates = useMemo(
    () => profiles.filter((p) => p.id !== sourceProfileId),
    [profiles, sourceProfileId],
  );

  useEffect(() => {
    if (!open) return;
    const nextSource = initialSourceProfileId || profiles[0]?.id || activeProfileId;
    setSourceProfileId(nextSource);
    setStatusMsg(null);
    setSaving(false);
  }, [open, initialSourceProfileId, profiles, activeProfileId]);

  useEffect(() => {
    if (!open) return;
    setSelectedAddonIds(sourceAddons.map((a) => a.id));
    setTargetProfileIds((prev) => {
      const valid = prev.filter((id) => targetCandidates.some((c) => c.id === id));
      return valid.length > 0 ? valid : targetCandidates.map((c) => c.id);
    });
  }, [open, sourceProfileId, sourceAddons, targetCandidates]);

  if (!open) return null;

  const toggleTarget = (id: string) => {
    setTargetProfileIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  };

  const toggleAddon = (id: string) => {
    setSelectedAddonIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  };

  const handleSubmit = async () => {
    if (targetProfileIds.length === 0) {
      setStatusMsg('Select at least one target profile.');
      return;
    }
    if (selectedAddonIds.length === 0 && !includePlaylists && !includeWetubeSubs) {
      setStatusMsg('Select at least one add-on or setting to carry over.');
      return;
    }
    setSaving(true);
    setStatusMsg(null);
    try {
      const res = await copyProfileAddons({
        sourceProfileId,
        targetProfileIds,
        addonIds: selectedAddonIds,
        mode,
        includePlaylists,
        includeWetubeSubs,
      });
      setStatusMsg(
        `Carried over ${res.copiedAddons} add-on${res.copiedAddons === 1 ? '' : 's'} to ${res.updatedProfiles} profile${res.updatedProfiles === 1 ? '' : 's'}.`,
      );
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Failed to carry over add-ons.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Carry Over Add-ons Between Profiles"
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="tv-glass max-h-[88vh] w-full max-w-2xl overflow-y-auto rounded-3xl border border-white/15 shadow-2xl"
      >
        <div className="flex items-start justify-between gap-3 border-b border-white/10 p-5">
          <div>
            <h2 className="text-lg font-bold text-white">Carry Over Add-ons Between Profiles</h2>
            <p className="mt-1 text-xs text-zinc-400">
              Each profile keeps its own add-ons, Watch History, WeTube history, and YouTube login.
              Choose exactly which add-ons to copy between profiles.
            </p>
          </div>
          <button
            type="button"
            data-focusable="true"
            onClick={onClose}
            aria-label="Close"
            className="rounded-full bg-white/10 p-1.5 text-zinc-300 hover:bg-white/20 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-5 p-5 text-xs">
          {/* Source Profile */}
          <div className="space-y-1.5">
            <label className="font-semibold uppercase tracking-wider text-zinc-400">
              Copy From Profile
            </label>
            <select
              value={sourceProfileId}
              onChange={(e) => setSourceProfileId(e.target.value)}
              className="w-full rounded-xl border border-white/15 bg-zinc-950/80 px-3 py-2.5 text-sm text-white"
            >
              {profiles.map((p, idx) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                  {idx === 0 ? ' (Primary)' : ''}
                  {p.type === 'kids' ? ' · Kids' : ''}
                </option>
              ))}
            </select>
          </div>

          {/* Target Profiles */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold uppercase tracking-wider text-zinc-400">
                Copy To Profiles ({targetProfileIds.length}/{targetCandidates.length})
              </span>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setTargetProfileIds(targetCandidates.map((c) => c.id))}
                  className="text-[11px] font-semibold accent-text hover:underline"
                >
                  Select All
                </button>
                <button
                  type="button"
                  onClick={() => setTargetProfileIds([])}
                  className="text-[11px] font-semibold text-zinc-400 hover:text-white"
                >
                  None
                </button>
              </div>
            </div>
            {targetCandidates.length === 0 ? (
              <div className="rounded-xl border border-white/10 bg-zinc-950/50 p-3 text-zinc-400">
                Create a second profile first to copy add-ons between profiles.
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {targetCandidates.map((p) => {
                  const checked = targetProfileIds.includes(p.id);
                  const isPrimary = profiles[0]?.id === p.id;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      data-focusable="true"
                      onClick={() => toggleTarget(p.id)}
                      className={`flex items-center justify-between rounded-xl border px-3 py-2 text-left transition ${
                        checked
                          ? 'border-white/40 bg-white/10 text-white'
                          : 'border-white/10 bg-zinc-950/50 text-zinc-400 hover:bg-white/5'
                      }`}
                    >
                      <span className="flex items-center gap-2 font-semibold">
                        <span>{p.name}</span>
                        {isPrimary && (
                          <span className="rounded-full bg-amber-500/20 px-1.5 py-0.5 text-[9px] font-bold text-amber-200">
                            Primary
                          </span>
                        )}
                        {p.type === 'kids' && (
                          <span className="rounded-full bg-sky-500/20 px-1.5 py-0.5 text-[9px] font-bold text-sky-200">
                            Kids
                          </span>
                        )}
                      </span>
                      <span
                        className={`flex h-4 w-4 items-center justify-center rounded border ${
                          checked ? 'accent-bg border-transparent' : 'border-white/25'
                        }`}
                      >
                        {checked && <Check className="h-3 w-3" />}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Add-on Checklist */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold uppercase tracking-wider text-zinc-400">
                Add-ons to Carry Over ({selectedAddonIds.length}/{sourceAddons.length})
              </span>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setSelectedAddonIds(sourceAddons.map((a) => a.id))}
                  className="text-[11px] font-semibold accent-text hover:underline"
                >
                  Select All
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedAddonIds([])}
                  className="text-[11px] font-semibold text-zinc-400 hover:text-white"
                >
                  None
                </button>
              </div>
            </div>
            {sourceAddons.length === 0 ? (
              <div className="rounded-xl border border-white/10 bg-zinc-950/50 p-3 text-zinc-400">
                This profile has no add-ons installed yet.
              </div>
            ) : (
              <div className="max-h-52 space-y-1.5 overflow-y-auto rounded-2xl border border-white/10 bg-zinc-950/50 p-2.5">
                {sourceAddons.map((addon) => {
                  const checked = selectedAddonIds.includes(addon.id);
                  return (
                    <button
                      key={addon.id}
                      type="button"
                      data-focusable="true"
                      onClick={() => toggleAddon(addon.id)}
                      className={`flex w-full items-center justify-between gap-3 rounded-xl border px-3 py-2 text-left transition ${
                        checked
                          ? 'border-white/30 bg-white/10 text-white'
                          : 'border-white/5 bg-transparent text-zinc-400 hover:bg-white/5'
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2 font-semibold">
                          <span className="truncate">{addon.name}</span>
                          <span
                            className={`rounded-full px-1.5 py-0.5 text-[9px] font-bold ${
                              addon.kind === 'sports'
                                ? 'bg-emerald-500/20 text-emerald-200'
                                : 'bg-white/10 text-zinc-300'
                            }`}
                          >
                            {addon.kind === 'sports' ? 'Sports Addon' : 'Stremio / Nuvio'}
                          </span>
                        </div>
                        <div className="truncate text-[10px] text-zinc-500">
                          {getManifestHost(addon.manifestUrl)}
                        </div>
                      </div>
                      <span
                        className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border ${
                          checked ? 'accent-bg border-transparent' : 'border-white/25'
                        }`}
                      >
                        {checked && <Check className="h-3 w-3" />}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Mode & Optional Extras */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="space-y-1">
              <span className="font-semibold uppercase tracking-wider text-zinc-400">
                Copy Mode
              </span>
              <select
                value={mode}
                onChange={(e) => setMode(e.target.value as 'merge' | 'replace')}
                className="w-full rounded-xl border border-white/15 bg-zinc-950/80 px-3 py-2 text-xs text-white"
              >
                <option value="merge">Merge (keep target&apos;s existing add-ons)</option>
                <option value="replace">Replace target&apos;s add-ons with selected</option>
              </select>
            </label>
            <div className="flex flex-col justify-center gap-2 rounded-xl border border-white/10 bg-zinc-950/50 p-3">
              <label className="flex cursor-pointer items-center gap-2 text-zinc-200">
                <input
                  type="checkbox"
                  checked={includePlaylists}
                  onChange={(e) => setIncludePlaylists(e.target.checked)}
                />
                <span>Also carry over IPTV Playlists &amp; EPG</span>
              </label>
              <label className="flex cursor-pointer items-center gap-2 text-zinc-200">
                <input
                  type="checkbox"
                  checked={includeWetubeSubs}
                  onChange={(e) => setIncludeWetubeSubs(e.target.checked)}
                />
                <span>Also carry over WeTube Subscriptions</span>
              </label>
            </div>
          </div>

          {statusMsg && (
            <div className="rounded-xl border border-emerald-400/30 bg-emerald-500/15 px-3 py-2 font-medium text-emerald-200">
              {statusMsg}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-end gap-2 border-t border-white/10 pt-4">
            <button
              type="button"
              data-focusable="true"
              onClick={onClose}
              className="rounded-xl border border-white/15 px-4 py-2 font-semibold text-zinc-300 hover:bg-white/10"
            >
              Close
            </button>
            <button
              type="button"
              data-focusable="true"
              disabled={saving || targetCandidates.length === 0}
              onClick={() => void handleSubmit()}
              className="inline-flex items-center gap-1.5 rounded-xl accent-bg px-5 py-2 font-bold disabled:opacity-50"
            >
              {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Copy className="h-3.5 w-3.5" />}
              <span>{saving ? 'Copying...' : 'Carry Over Selected'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
