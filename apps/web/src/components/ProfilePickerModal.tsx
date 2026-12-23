import React, { useState } from 'react';
import { Check, Lock, Plus, Shield } from 'lucide-react';
import type { UserProfile } from '@normandy/shared';
import { useAppStore } from '../store/useAppStore';
import { sha256Pin } from '../lib/supabase';
import { ProfileAvatar } from './ProfileAvatar';

export const ProfilePickerModal: React.FC = () => {
  const {
    profiles,
    activeProfileId,
    pendingProfilePicker,
    cloudUserEmail,
    unlockedProfileIds,
    selectProfile,
    unlockProfile,
    setPendingProfilePicker,
    setActiveTab,
  } = useAppStore();

  const [pinPromptProfile, setPinPromptProfile] = useState<UserProfile | null>(null);
  const [pinAttempt, setPinAttempt] = useState('');
  const [pinError, setPinError] = useState('');

  if (!pendingProfilePicker || profiles.length === 0) return null;

  const handleChoose = (p: UserProfile) => {
    if (p.hasPin && p.pinHash && !unlockedProfileIds.includes(p.id)) {
      setPinPromptProfile(p);
      setPinAttempt('');
      setPinError('');
      return;
    }
    selectProfile(p.id);
    setActiveTab('home');
  };

  const handleVerifyPin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pinPromptProfile?.pinHash) return;
    const hash = await sha256Pin(pinAttempt);
    if (hash === pinPromptProfile.pinHash) {
      unlockProfile(pinPromptProfile.id);
      selectProfile(pinPromptProfile.id);
      setPinPromptProfile(null);
      setActiveTab('home');
    } else {
      setPinError('Incorrect PIN. Try again.');
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Who's Watching"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-6 backdrop-blur-xl"
    >
      <div className="tv-glass w-full max-w-3xl rounded-3xl p-8 text-center shadow-2xl">
        <div className="text-xs font-semibold uppercase tracking-widest accent-text">
          Citadel TV · {cloudUserEmail ?? 'Cloud Account'}
        </div>
        <h2 className="mt-2 text-3xl font-bold tracking-tight text-white">Who&apos;s Watching?</h2>
        <p className="mt-1.5 text-sm text-zinc-400">
          Select an existing profile to load its catalogs, watchlist, and Continue Watching history.
        </p>

        <div className="mt-7 grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4">
          {profiles.map((p) => {
            const isCurrent = p.id === activeProfileId;
            return (
              <button
                key={p.id}
                data-focusable="true"
                onClick={() => handleChoose(p)}
                className={`tv-panel group flex flex-col items-center gap-3 rounded-2xl p-5 transition hover:-translate-y-1 hover:border-white/50 hover:bg-white/10 ${
                  isCurrent ? 'border-white/40 bg-white/10' : ''
                }`}
              >
                <div className="relative">
                  <ProfileAvatar
                    avatarId={p.avatarId}
                    customAvatarUrl={p.customAvatarUrl}
                    size="lg"
                  />
                  {isCurrent && (
                    <span className="absolute -bottom-1 -right-1 flex h-6 w-6 items-center justify-center rounded-full accent-bg shadow">
                      <Check className="h-3.5 w-3.5" />
                    </span>
                  )}
                </div>
                <div className="min-w-0 w-full">
                  <div className="truncate text-sm font-bold text-white">{p.name}</div>
                  <div className="mt-0.5 flex items-center justify-center gap-1 text-[11px] text-zinc-400">
                    {p.type === 'kids' && <Shield className="h-3 w-3 text-sky-400" />}
                    {p.hasPin && <Lock className="h-3 w-3 text-amber-300" />}
                    <span>{p.type === 'kids' ? 'Kids' : 'Normal'}</span>
                  </div>
                </div>
              </button>
            );
          })}
        </div>

        {pinPromptProfile && (
          <form
            onSubmit={handleVerifyPin}
            className="mx-auto mt-6 max-w-sm rounded-2xl border border-white/15 bg-zinc-950/90 p-5"
          >
            <div className="flex items-center justify-center gap-2 text-sm font-bold text-white">
              <Lock className="h-4 w-4 text-amber-300" />
              <span>Enter PIN for {pinPromptProfile.name}</span>
            </div>
            <input
              type="password"
              autoFocus
              value={pinAttempt}
              onChange={(e) => setPinAttempt(e.target.value)}
              placeholder="Enter PIN"
              className="mt-3 w-full rounded-xl border border-white/15 bg-zinc-900 px-4 py-2 text-center text-base tracking-widest text-white"
            />
            {pinError && <div className="mt-2 text-xs text-rose-400">{pinError}</div>}
            <div className="mt-4 flex gap-2">
              <button
                type="button"
                onClick={() => setPinPromptProfile(null)}
                className="flex-1 rounded-xl border border-white/15 py-2 text-xs font-semibold text-zinc-300"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="flex-1 rounded-xl accent-bg py-2 text-xs font-bold"
              >
                Unlock
              </button>
            </div>
          </form>
        )}

        <div className="mt-7 flex flex-wrap items-center justify-center gap-3">
          <button
            data-focusable="true"
            onClick={() => {
              setPendingProfilePicker(false);
              setActiveTab('profiles');
            }}
            className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/5 px-5 py-2 text-xs font-semibold text-zinc-200 hover:bg-white/15"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>Manage or Add Profile</span>
          </button>
        </div>
      </div>
    </div>
  );
};
