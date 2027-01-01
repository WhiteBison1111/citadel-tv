import React, { useEffect, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Check,
  ChevronDown,
  ChevronUp,
  Cloud,
  Copy,
  GripVertical,
  Lock,
  Pin,
  Plus,
  QrCode,
  RefreshCw,
  Shield,
  Smartphone,
  Trash2,
  Tv,
  Upload,
} from 'lucide-react';
import type { ProfileType, UserProfile } from '@normandy/shared';
import { useAppStore } from '../store/useAppStore';
import { isWorkerUnconfigured } from '../lib/api';
import {
  getSupabaseClient,
  isSupabaseReady,
  onSupabaseConfigChange,
  sha256Pin,
} from '../lib/supabase';
import { DevicePairModal } from '../components/DevicePairModal';
import { TvQrLoginModal } from '../components/TvQrLoginModal';
import { TvLoginApproveModal } from '../components/TvLoginApproveModal';
import { CopyProfileAddonsModal } from '../components/CopyProfileAddonsModal';
import {
  AVATAR_CATALOG,
  ProfileAvatar,
  type AvatarCategory,
} from '../components/ProfileAvatar';

function resizeImageToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement('canvas');
        canvas.width = 160;
        canvas.height = 160;
        const ctx = canvas.getContext('2d');
        if (!ctx) return reject(new Error('Canvas unavailable'));
        const scale = Math.max(160 / img.width, 160 / img.height);
        const w = img.width * scale;
        const h = img.height * scale;
        ctx.drawImage(img, (160 - w) / 2, (160 - h) / 2, w, h);
        resolve(canvas.toDataURL('image/jpeg', 0.85));
      };
      img.onerror = reject;
      img.src = String(reader.result);
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

export const ProfilesPage: React.FC = () => {
  const {
    profiles,
    activeProfileId,
    addons,
    profileSettingsCache,
    selectProfile,
    addOrUpdateProfile,
    deleteProfile,
    reorderProfiles,
    deviceDefaultProfileId,
    setDeviceDefaultProfile,
    unlockedProfileIds,
    unlockProfile,
    cloudUserEmail,
    lastAccountEmail,
    cloudSyncStatus,
    cloudLastSyncedAt,
    cloudSyncError,
    unsyncedLocalAddonsCount,
    hydrateFromCloud,
    syncNow,
    pushActiveProfileToCloud,
    pullActiveProfileFromCloud,
    setCloudSession,
    setActiveTab,
    byok,
    keySyncMode,
    remoteKeyVault,
    vaultUnlocked,
    unlockKeyVaultFromCloud,
  } = useAppStore();

  const [supabaseReady, setSupabaseReady] = useState<boolean>(() => isSupabaseReady());
  const [pairModalMode, setPairModalMode] = useState<'show' | 'scan' | null>(null);
  const [showTvQrModal, setShowTvQrModal] = useState(false);
  const [approveTvOpen, setApproveTvOpen] = useState(false);
  const [showCopyAddonsModal, setShowCopyAddonsModal] = useState(false);
  const [vaultPassInput, setVaultPassInput] = useState('');
  const [vaultUnlockBusy, setVaultUnlockBusy] = useState(false);
  const [vaultUnlockMsg, setVaultUnlockMsg] = useState<string | null>(null);
  const [vaultUnlockErr, setVaultUnlockErr] = useState(false);

  useEffect(() => {
    return onSupabaseConfigChange(() => {
      setSupabaseReady(isSupabaseReady());
    });
  }, []);

  const [name, setName] = useState('');
  const [avatarId, setAvatarId] = useState('popcorn');
  const [customAvatarUrl, setCustomAvatarUrl] = useState('');
  const [avatarCategory, setAvatarCategory] = useState<'all' | AvatarCategory>('all');
  const [profileType, setProfileType] = useState<ProfileType>('normal');
  const [enablePin, setEnablePin] = useState(false);
  const [pinInput, setPinInput] = useState('');
  const [language, setLanguage] = useState('system');
  const [showAddForm, setShowAddForm] = useState(profiles.length === 0);

  // Selective carry-over options when creating a new profile
  const [seedSourceId, setSeedSourceId] = useState<string>(profiles[0]?.id ?? '');
  const [seedAddonIds, setSeedAddonIds] = useState<string[]>([]);
  const [seedIncludePlaylists, setSeedIncludePlaylists] = useState(false);
  const [seedIncludeWetubeSubs, setSeedIncludeWetubeSubs] = useState(false);
  const [seedIncludeAppearance, setSeedIncludeAppearance] = useState(false);

  const seedSourceAddons = React.useMemo(() => {
    if (!seedSourceId) return [];
    if (seedSourceId === activeProfileId) return addons;
    return profileSettingsCache[seedSourceId]?.addons ?? [];
  }, [seedSourceId, activeProfileId, addons, profileSettingsCache]);

  useEffect(() => {
    if (!seedSourceId && profiles[0]?.id) {
      setSeedSourceId(profiles[0].id);
    }
  }, [profiles, seedSourceId]);

  useEffect(() => {
    if (!seedSourceId || profileType === 'kids') {
      setSeedAddonIds([]);
      return;
    }
    setSeedAddonIds(seedSourceAddons.map((a) => a.id));
  }, [seedSourceId, profileType, seedSourceAddons]);

  const [pinPromptProfile, setPinPromptProfile] = useState<UserProfile | null>(null);
  const [pinAttempt, setPinAttempt] = useState('');
  const [pinError, setPinError] = useState('');
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [dragOverIndex, setDragOverIndex] = useState<number | null>(null);

  const [authEmail, setAuthEmail] = useState(lastAccountEmail ?? '');
  const [authPassword, setAuthPassword] = useState('');
  const [authStatus, setAuthStatus] = useState<string | null>(null);

  useEffect(() => {
    if (!authEmail && lastAccountEmail) {
      setAuthEmail(lastAccountEmail);
    }
  }, [lastAccountEmail, authEmail]);

  useEffect(() => {
    if (profiles.length === 0) {
      setShowAddForm(true);
    }
  }, [profiles.length]);

  const visibleAvatars =
    avatarCategory === 'all'
      ? AVATAR_CATALOG
      : AVATAR_CATALOG.filter((a) => a.category === avatarCategory);

  const handleUploadCustomAvatar = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const dataUrl = await resizeImageToDataUrl(file);
      setCustomAvatarUrl(dataUrl);
    } catch {
      // Ignore malformed image
    }
  };

  const handleCreateProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    const pinHash = enablePin && pinInput.length >= 4 ? await sha256Pin(pinInput) : undefined;
    const newProfile: UserProfile = {
      id: crypto.randomUUID(),
      name: name.trim(),
      avatarId,
      customAvatarUrl: customAvatarUrl.trim() || undefined,
      type: profileType,
      pinHash,
      hasPin: Boolean(pinHash),
      language,
      maxRating: profileType === 'kids' ? 'PG' : 'NC-17',
    };
    addOrUpdateProfile(
      newProfile,
      profiles.length > 0 && seedSourceId
        ? {
            sourceProfileId: seedSourceId,
            addonIds: seedAddonIds,
            includePlaylists: seedIncludePlaylists,
            includeWetubeSubs: seedIncludeWetubeSubs,
            includeAppearance: seedIncludeAppearance,
          }
        : undefined,
    );
    setName('');
    setCustomAvatarUrl('');
    setPinInput('');
    setEnablePin(false);
    setSeedIncludePlaylists(false);
    setSeedIncludeWetubeSubs(false);
    setSeedIncludeAppearance(false);
    setActiveTab('home');
  };

  const handleSelectProfile = (p: UserProfile) => {
    if (p.hasPin && p.pinHash && !unlockedProfileIds.includes(p.id)) {
      setPinPromptProfile(p);
      setPinAttempt('');
      setPinError('');
      return;
    }
    selectProfile(p.id);
  };

  const handleVerifyPin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pinPromptProfile?.pinHash) return;
    const hash = await sha256Pin(pinAttempt);
    if (hash === pinPromptProfile.pinHash) {
      unlockProfile(pinPromptProfile.id);
      selectProfile(pinPromptProfile.id);
      setPinPromptProfile(null);
    } else {
      setPinError('Incorrect PIN. Try again.');
    }
  };

  const handleSupabaseAuth = async (mode: 'signin' | 'signup') => {
    const client = getSupabaseClient();
    if (!client) {
      setAuthStatus('Pair this device with a QR code or pairing code to enable cloud sync.');
      return;
    }
    setAuthStatus(mode === 'signin' ? 'Signing in & downloading your cloud profile...' : 'Creating account...');
    const res =
      mode === 'signin'
        ? await client.auth.signInWithPassword({ email: authEmail.trim(), password: authPassword })
        : await client.auth.signUp({ email: authEmail.trim(), password: authPassword });
    if (res.error) {
      setAuthStatus(res.error.message);
      return;
    }
    if (mode === 'signup' && !res.data.session) {
      setAuthStatus('Account created! Check your email to confirm your address, then sign in.');
      return;
    }
    const uid = res.data.user?.id ?? null;
    const email = res.data.user?.email ?? authEmail.trim();
    if (uid) {
      await hydrateFromCloud(uid, email, { interactiveLogin: true });
    } else {
      setCloudSession(uid, email);
    }
    setAuthStatus(
      useAppStore.getState().profiles.length > 0
        ? 'Signed in — select your profile below.'
        : 'Signed in! Create your first profile below.',
    );
  };

  return (
    <div className="mx-auto max-w-6xl space-y-8 px-6 pb-16 pt-4">
      <div className="text-center">
        <h1 className="text-3xl font-bold tracking-tight text-white">
          Cloud Sync &amp; Profiles
        </h1>
        <p className="mt-2 text-sm text-zinc-400">
          Select an existing profile on your account, remember your active session automatically, and
          sync catalogs, watchlist, and Continue Watching across Web, iOS, and Android TV.
        </p>
      </div>

      {/* Prominent Top Cloud Account + Who's Watching Switcher */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="tv-panel rounded-3xl p-5 lg:col-span-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-white">
              <Cloud className="h-4 w-4 text-sky-400" />
              <span>Supabase Cloud Account</span>
            </div>
            <span className="text-[11px] text-zinc-400">
              {cloudUserEmail ?? (supabaseReady ? 'Signed out' : 'Not connected')}
            </span>
          </div>

          {cloudUserEmail ? (
            <div className="mt-3 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2 text-emerald-300">
                  <span>Signed in as {cloudUserEmail}</span>
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                      cloudSyncStatus === 'error'
                        ? 'bg-rose-500/20 text-rose-300'
                        : cloudSyncStatus === 'syncing'
                          ? 'bg-sky-500/20 text-sky-300'
                          : 'bg-emerald-500/20 text-emerald-300'
                    }`}
                  >
                    {cloudSyncStatus === 'syncing'
                      ? 'Syncing...'
                      : cloudSyncStatus === 'error'
                        ? 'Sync Error'
                        : 'Up to date'}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    data-focusable="true"
                    onClick={() => void syncNow()}
                    disabled={cloudSyncStatus === 'syncing'}
                    className="flex items-center gap-1 rounded-lg border border-white/15 bg-white/10 px-2.5 py-1 text-white hover:bg-white/20 disabled:opacity-50"
                  >
                    <RefreshCw
                      className={`h-3 w-3 ${cloudSyncStatus === 'syncing' ? 'animate-spin' : ''}`}
                    />
                    <span>Sync Now</span>
                  </button>
                  <button
                    data-focusable="true"
                    onClick={async () => {
                      await getSupabaseClient()?.auth.signOut();
                      setCloudSession(null, null);
                    }}
                    className="rounded-lg border border-white/15 px-2.5 py-1 text-zinc-300 hover:bg-white/10"
                  >
                    Sign out
                  </button>
                </div>
              </div>
              {cloudLastSyncedAt && (
                <div className="text-[11px] text-zinc-400">
                  Session stays signed in automatically · Last synced{' '}
                  {new Date(cloudLastSyncedAt).toLocaleTimeString()}
                </div>
              )}
              {cloudSyncError && (
                <div className="text-[11px] text-rose-300">{cloudSyncError}</div>
              )}

              {unsyncedLocalAddonsCount > 0 && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-400/35 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-100">
                  <span>
                    {unsyncedLocalAddonsCount} add-on{unsyncedLocalAddonsCount === 1 ? '' : 's'} on this device aren&apos;t in Cloud yet (preserved safely).
                  </span>
                  <button
                    type="button"
                    data-focusable="true"
                    disabled={cloudSyncStatus === 'syncing'}
                    onClick={() => {
                      setAuthStatus(null);
                      void pushActiveProfileToCloud()
                        .then(() =>
                          setAuthStatus("Pushed this device's add-ons & settings to Cloud."),
                        )
                        .catch((err) =>
                          setAuthStatus(err instanceof Error ? err.message : 'Push failed.'),
                        );
                    }}
                    className="rounded-full bg-amber-400 px-3 py-1 text-[10px] font-bold text-black hover:bg-amber-300 disabled:opacity-50"
                  >
                    Push to Cloud
                  </button>
                </div>
              )}

              <div className="flex flex-wrap gap-2 pt-1 text-[11px]">
                <button
                  type="button"
                  data-focusable="true"
                  disabled={cloudSyncStatus === 'syncing'}
                  onClick={() => {
                    setAuthStatus(null);
                    void pushActiveProfileToCloud()
                      .then(() =>
                        setAuthStatus("Pushed this device's add-ons & settings to Cloud."),
                      )
                      .catch((err) =>
                        setAuthStatus(err instanceof Error ? err.message : 'Push failed.'),
                      );
                  }}
                  className="inline-flex items-center gap-1 rounded-lg border border-emerald-400/30 bg-emerald-500/10 px-2.5 py-1.5 font-semibold text-emerald-200 hover:bg-emerald-500/20 disabled:opacity-50"
                >
                  <Upload className="h-3 w-3" />
                  <span>Push This Device &rarr; Cloud</span>
                </button>
                <button
                  type="button"
                  data-focusable="true"
                  disabled={cloudSyncStatus === 'syncing'}
                  onClick={() => {
                    setAuthStatus(null);
                    void pullActiveProfileFromCloud()
                      .then(() => {
                        const st = useAppStore.getState();
                        const needsVault =
                          st.keySyncMode === 'vault' &&
                          Boolean(st.remoteKeyVault) &&
                          !st.vaultUnlocked;
                        setAuthStatus(
                          needsVault
                            ? 'Pulled add-ons & settings. Enter your Vault Passphrase below to unlock your TMDB, Groq & Gemini API keys.'
                            : 'Pulled latest add-ons & settings from Cloud.',
                        );
                      })
                      .catch((err) =>
                        setAuthStatus(err instanceof Error ? err.message : 'Pull failed.'),
                      );
                  }}
                  className="inline-flex items-center gap-1 rounded-lg border border-sky-400/30 bg-sky-500/10 px-2.5 py-1.5 font-semibold text-sky-200 hover:bg-sky-500/20 disabled:opacity-50"
                >
                  <Cloud className="h-3 w-3" />
                  <span>Pull Cloud &rarr; This Device</span>
                </button>
              </div>
              {authStatus && <div className="text-[11px] text-emerald-200">{authStatus}</div>}

              {keySyncMode === 'vault' && remoteKeyVault && !vaultUnlocked && (
                <div className="space-y-2 rounded-xl border border-amber-400/35 bg-amber-500/10 p-3 text-xs">
                  <div className="flex items-start gap-2 text-amber-100">
                    <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-300" />
                    <div className="space-y-0.5">
                      <div className="font-semibold text-amber-200">
                        API Keys Locked in Encrypted Vault
                      </div>
                      <p className="text-[11px] text-amber-100/80">
                        {!byok.tmdbApiKey || !byok.groqApiKey || !byok.geminiApiKey
                          ? 'Your TMDB, Groq, and Gemini keys are encrypted in the cloud and are not applied until you unlock the vault on this device.'
                          : 'Enter your Vault Passphrase to pull the latest encrypted API keys on this device.'}
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      type="password"
                      value={vaultPassInput}
                      onChange={(e) => setVaultPassInput(e.target.value)}
                      placeholder="Enter Vault Passphrase..."
                      className="min-w-[180px] flex-1 rounded-lg border border-amber-300/30 bg-black/50 px-2.5 py-1.5 text-xs text-white placeholder-zinc-400 focus:border-amber-300 focus:outline-none"
                    />
                    <button
                      type="button"
                      data-focusable="true"
                      disabled={vaultUnlockBusy || !vaultPassInput.trim()}
                      onClick={() => {
                        setVaultUnlockBusy(true);
                        setVaultUnlockMsg(null);
                        setVaultUnlockErr(false);
                        void unlockKeyVaultFromCloud(vaultPassInput)
                          .then(() => {
                            setVaultPassInput('');
                            setVaultUnlockMsg(
                              'Vault unlocked — TMDB, Groq, Gemini & Worker URL applied to this device.',
                            );
                            setVaultUnlockErr(false);
                          })
                          .catch((err) => {
                            setVaultUnlockMsg(
                              err instanceof Error ? err.message : 'Incorrect passphrase.',
                            );
                            setVaultUnlockErr(true);
                          })
                          .finally(() => setVaultUnlockBusy(false));
                      }}
                      className="rounded-lg bg-amber-300 px-3 py-1.5 text-xs font-semibold text-black hover:bg-amber-200 disabled:opacity-50"
                    >
                      {vaultUnlockBusy ? 'Unlocking...' : 'Unlock & Apply Keys'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveTab('settings')}
                      className="rounded-lg border border-amber-300/30 px-2.5 py-1.5 text-[11px] font-medium text-amber-100 hover:bg-amber-400/15"
                    >
                      Key Sync Settings
                    </button>
                  </div>
                  {vaultUnlockMsg && (
                    <div
                      className={`text-[11px] ${
                        vaultUnlockErr ? 'text-rose-300' : 'text-emerald-300'
                      }`}
                    >
                      {vaultUnlockMsg}
                    </div>
                  )}
                </div>
              )}

              {/* Clear role-based device linking actions */}
              <div className="grid gap-2 pt-2 sm:grid-cols-2">
                {!isWorkerUnconfigured() && (
                  <button
                    type="button"
                    data-focusable="true"
                    onClick={() => setApproveTvOpen(true)}
                    className="flex flex-col items-start gap-0.5 rounded-xl border border-emerald-400/35 bg-emerald-500/10 px-3 py-2 text-left transition hover:bg-emerald-500/20"
                  >
                    <span className="inline-flex items-center gap-1.5 text-xs font-bold text-emerald-200">
                      <Tv className="h-3.5 w-3.5" />
                      <span>Approve a TV</span>
                    </span>
                    <span className="text-[10px] text-emerald-100/75">
                      Scan a TV&apos;s QR code &amp; confirm its 6-digit code
                    </span>
                  </button>
                )}
                <button
                  type="button"
                  data-focusable="true"
                  onClick={() => setPairModalMode('show')}
                  className="flex flex-col items-start gap-0.5 rounded-xl border border-white/15 bg-white/5 px-3 py-2 text-left transition hover:bg-white/15"
                >
                  <span className="inline-flex items-center gap-1.5 text-xs font-bold text-white">
                    <QrCode className="h-3.5 w-3.5" />
                    <span>Add New Device</span>
                  </span>
                  <span className="text-[10px] text-zinc-400">
                    Show Setup QR for a new phone or tablet
                  </span>
                </button>
              </div>
            </div>
          ) : !supabaseReady ? (
            <div className="mt-3 space-y-3 rounded-2xl border border-sky-400/25 bg-sky-500/10 p-3.5 text-xs">
              <div>
                <div className="font-bold text-white">Connect This Device</div>
                <p className="mt-1 text-[11px] leading-relaxed text-sky-100/85">
                  Choose the option that matches this screen:
                </p>
              </div>
              <div className="space-y-2">
                <button
                  type="button"
                  data-focusable="true"
                  onClick={() => setShowTvQrModal(true)}
                  className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl border border-emerald-400/40 bg-emerald-500/20 px-3.5 py-2.5 text-xs font-bold text-emerald-100 hover:bg-emerald-500/30"
                >
                  <Smartphone className="h-4 w-4" />
                  <span>Link This TV with Phone (Show QR)</span>
                </button>
                <button
                  type="button"
                  data-focusable="true"
                  onClick={() => setPairModalMode('scan')}
                  className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl accent-bg px-3 py-2 text-[11px] font-bold"
                >
                  <QrCode className="h-3.5 w-3.5" />
                  <span>Scan Setup QR (Phone / Tablet)</span>
                </button>
              </div>
              {authStatus && <div className="text-[11px] text-emerald-300">{authStatus}</div>}
            </div>
          ) : (
            <div className="mt-3 space-y-2.5">
              <p className="text-[11px] text-zinc-400">
                Sign in to load your existing profiles without auto-creating extra ones.
              </p>
              <input
                type="email"
                value={authEmail}
                onChange={(e) => setAuthEmail(e.target.value)}
                placeholder="Email address"
                className="w-full rounded-xl border border-white/10 bg-zinc-950/70 px-3 py-2 text-xs text-white placeholder:text-zinc-500"
              />
              <input
                type="password"
                value={authPassword}
                onChange={(e) => setAuthPassword(e.target.value)}
                placeholder="Password"
                className="w-full rounded-xl border border-white/10 bg-zinc-950/70 px-3 py-2 text-xs text-white placeholder:text-zinc-500"
              />
              <div className="flex gap-2">
                <button
                  data-focusable="true"
                  onClick={() => void handleSupabaseAuth('signin')}
                  className="flex-1 rounded-xl accent-bg py-2 text-xs font-bold"
                >
                  Sign In
                </button>
                <button
                  data-focusable="true"
                  onClick={() => void handleSupabaseAuth('signup')}
                  className="flex-1 rounded-xl border border-white/15 bg-white/5 py-2 text-xs font-semibold text-white hover:bg-white/10"
                >
                  Create Account
                </button>
              </div>
              <button
                type="button"
                data-focusable="true"
                onClick={() => setShowTvQrModal(true)}
                className="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-emerald-400/35 bg-emerald-500/15 py-2 text-xs font-bold text-emerald-100 transition hover:bg-emerald-500/25"
              >
                <Smartphone className="h-3.5 w-3.5" />
                <span>Link This TV with Phone (Show QR)</span>
              </button>
              {authStatus && <div className="text-[11px] text-zinc-300">{authStatus}</div>}
            </div>
          )}
        </div>

        {/* Existing Profiles Selector */}
        <section className="tv-glass rounded-3xl p-5 lg:col-span-7">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-bold text-white">Who&apos;s Watching</h2>
              <p className="text-xs text-zinc-400">
                Pick an existing profile on this account ({profiles.length} available)
                {profiles.length > 1 ? ' · Drag cards or use arrows to reorder' : ''}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {profiles.length > 1 && (
                <button
                  type="button"
                  data-focusable="true"
                  onClick={() => setShowCopyAddonsModal(true)}
                  className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/5 px-3.5 py-1.5 text-xs font-semibold text-zinc-200 hover:bg-white/15 hover:text-white"
                >
                  <Copy className="h-3.5 w-3.5" />
                  <span>Copy Add-ons</span>
                </button>
              )}
              <button
                type="button"
                data-focusable="true"
                onClick={() => setShowAddForm((v) => !v)}
                className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/10 px-4 py-1.5 text-xs font-semibold text-white hover:bg-white/20"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Add Profile</span>
                {showAddForm ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
              </button>
            </div>
          </div>

          {profiles.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-white/15 bg-zinc-950/60 p-6 text-center text-xs text-zinc-400">
              No profiles on this cloud account yet. Create your profile using the form below.
            </div>
          ) : (
            <div className="space-y-2">
              <p className="text-[11px] text-zinc-400">
                Profile order syncs across your account. Pin a profile to set a default just for this device.
              </p>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {profiles.map((p, idx) => {
                const isActive = p.id === activeProfileId;
                const isDeviceDefault = p.id === deviceDefaultProfileId;
                const isDropTarget = dragOverIndex === idx && dragIndex !== idx;
                return (
                  <div
                    key={p.id}
                    draggable={profiles.length > 1}
                    onDragStart={(e) => {
                      setDragIndex(idx);
                      e.dataTransfer.effectAllowed = 'move';
                      e.dataTransfer.setData('text/plain', String(idx));
                    }}
                    onDragOver={(e) => {
                      if (profiles.length <= 1) return;
                      e.preventDefault();
                      e.dataTransfer.dropEffect = 'move';
                      if (dragOverIndex !== idx) setDragOverIndex(idx);
                    }}
                    onDrop={(e) => {
                      e.preventDefault();
                      if (dragIndex !== null && dragIndex !== idx) {
                        reorderProfiles(dragIndex, idx);
                      }
                      setDragIndex(null);
                      setDragOverIndex(null);
                    }}
                    onDragEnd={() => {
                      setDragIndex(null);
                      setDragOverIndex(null);
                    }}
                    className={`tv-panel flex items-center justify-between gap-2 rounded-2xl p-4 transition ${
                      isActive ? 'border-white/50 bg-white/10' : ''
                    } ${dragIndex === idx ? 'opacity-60' : ''} ${
                      isDropTarget ? 'ring-2 ring-white/60 bg-white/15' : ''
                    }`}
                  >
                    {profiles.length > 1 && (
                      <div
                        className="cursor-grab text-zinc-500 hover:text-zinc-300 active:cursor-grabbing"
                        title="Drag to reorder"
                      >
                        <GripVertical className="h-4 w-4" />
                      </div>
                    )}
                    <button
                      data-focusable="true"
                      onClick={() => {
                        handleSelectProfile(p);
                        if (!(p.hasPin && p.pinHash && !unlockedProfileIds.includes(p.id))) {
                          setActiveTab('home');
                        }
                      }}
                      className="flex min-w-0 flex-1 items-center gap-3 text-left"
                    >
                      <ProfileAvatar
                        avatarId={p.avatarId}
                        customAvatarUrl={p.customAvatarUrl}
                        size="md"
                      />
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 truncate text-sm font-semibold text-white">
                          <span className="truncate">{p.name}</span>
                          {idx === 0 && (
                            <span className="rounded-full bg-amber-500/20 px-1.5 py-0.5 text-[9px] font-bold text-amber-200">
                              Primary
                            </span>
                          )}
                          {isDeviceDefault && (
                            <span className="rounded-full bg-emerald-500/20 px-1.5 py-0.5 text-[9px] font-bold text-emerald-200">
                              Default on This Device
                            </span>
                          )}
                          {isActive && <Check className="h-3.5 w-3.5 shrink-0 text-emerald-400" />}
                        </div>
                        <div className="flex items-center gap-1 text-[11px] text-zinc-400">
                          {p.type === 'kids' && <Shield className="h-3 w-3 text-sky-400" />}
                          {p.hasPin && <Lock className="h-3 w-3 text-amber-300" />}
                          <span>{p.type === 'kids' ? 'Kids' : 'Normal'}</span>
                        </div>
                      </div>
                    </button>

                    <div className="flex shrink-0 items-center gap-0.5">
                      <button
                        type="button"
                        data-focusable="true"
                        onClick={() => setDeviceDefaultProfile(isDeviceDefault ? null : p.id)}
                        className={`rounded-lg p-1.5 transition ${
                          isDeviceDefault
                            ? 'bg-emerald-500/20 text-emerald-300 hover:bg-emerald-500/30'
                            : 'text-zinc-400 hover:bg-white/10 hover:text-white'
                        }`}
                        title={
                          isDeviceDefault
                            ? 'Default on this device (click to clear)'
                            : 'Set as default profile on this device'
                        }
                        aria-label={
                          isDeviceDefault
                            ? `Clear ${p.name} as default on this device`
                            : `Set ${p.name} as default on this device`
                        }
                      >
                        <Pin className="h-3.5 w-3.5" />
                      </button>
                      {profiles.length > 1 && (
                        <>
                          <button
                            type="button"
                            data-focusable="true"
                            disabled={idx === 0}
                            onClick={() => reorderProfiles(idx, idx - 1)}
                            className="rounded-lg p-1.5 text-zinc-400 hover:bg-white/10 hover:text-white disabled:opacity-25"
                            title="Move profile earlier"
                            aria-label={`Move ${p.name} up`}
                          >
                            <ArrowUp className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            data-focusable="true"
                            disabled={idx === profiles.length - 1}
                            onClick={() => reorderProfiles(idx, idx + 1)}
                            className="rounded-lg p-1.5 text-zinc-400 hover:bg-white/10 hover:text-white disabled:opacity-25"
                            title="Move profile later"
                            aria-label={`Move ${p.name} down`}
                          >
                            <ArrowDown className="h-3.5 w-3.5" />
                          </button>
                          <button
                            data-focusable="true"
                            onClick={() => deleteProfile(p.id)}
                            className="rounded-lg p-1.5 text-zinc-500 hover:bg-white/10 hover:text-rose-400"
                            title="Delete profile"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
              </div>
            </div>
          )}
        </section>
      </div>

      {/* Collapsible Create New Profile Drawer */}
      {showAddForm && (
      <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
        <div className="flex flex-col justify-center lg:col-span-5">
          <h2 className="text-2xl font-bold text-white">Create a new profile</h2>
          <p className="mt-1 text-base font-medium text-zinc-200">
            Personalized Experience on Every Screen
          </p>
          <p className="mt-3 text-sm leading-relaxed text-zinc-400">
            Each profile keeps its own sports teams, watchlist, Continue watching, Title Optimizer
            presets, and Citadel TV layout preferences synced to any device linked to your account.
          </p>
        </div>

        <form onSubmit={handleCreateProfile} className="tv-glass rounded-3xl p-6 lg:col-span-7">
          <div className="flex items-center gap-4">
            <ProfileAvatar
              avatarId={avatarId}
              customAvatarUrl={customAvatarUrl.trim() || undefined}
              size="lg"
            />
            <div className="flex-1">
              <label className="text-xs font-medium text-zinc-400">Profile name</label>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Living Room or Kids"
                className="mt-1 w-full rounded-xl border border-white/15 bg-zinc-950/80 px-4 py-2.5 text-sm text-white placeholder:text-zinc-500 focus:border-white focus:outline-none"
              />
            </div>
          </div>

          {/* Categorized Copyright-Safe Avatar Picker */}
          <div className="mt-5">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-medium text-zinc-400">
                Profile picture ({AVATAR_CATALOG.length} original icons)
              </span>
              <div className="flex gap-1">
                {(['all', 'kids', 'cinema', 'gaming', 'sports'] as const).map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    data-focusable="true"
                    onClick={() => setAvatarCategory(cat)}
                    className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold capitalize ${
                      avatarCategory === cat
                        ? 'bg-white text-black'
                        : 'bg-white/5 text-zinc-400 hover:bg-white/10'
                    }`}
                  >
                    {cat}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex max-h-40 flex-wrap gap-2.5 overflow-y-auto rounded-2xl border border-white/10 bg-zinc-950/50 p-3">
              {visibleAvatars.map((av) => (
                <button
                  key={av.id}
                  type="button"
                  data-focusable="true"
                  onClick={() => {
                    setAvatarId(av.id);
                    setCustomAvatarUrl('');
                    if (av.category === 'kids' && !name) {
                      setProfileType('kids');
                    }
                  }}
                  title={av.label}
                  className={`flex flex-col items-center gap-1 rounded-xl p-1 transition ${
                    avatarId === av.id && !customAvatarUrl
                      ? 'bg-white/15 ring-2 ring-white'
                      : 'opacity-80 hover:opacity-100'
                  }`}
                >
                  <ProfileAvatar avatarId={av.id} size="md" />
                  <span className="max-w-[54px] truncate text-[9px] text-zinc-300">
                    {av.label}
                  </span>
                </button>
              ))}
            </div>

            {/* Private Custom Upload / Image URL */}
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-white/15 bg-white/5 px-3 py-1.5 text-xs font-semibold text-zinc-200 hover:bg-white/10">
                <Upload className="h-3.5 w-3.5" />
                <span>Upload photo</span>
                <input
                  type="file"
                  accept="image/*"
                  onChange={handleUploadCustomAvatar}
                  className="hidden"
                />
              </label>
              <input
                type="url"
                value={customAvatarUrl.startsWith('data:') ? '' : customAvatarUrl}
                onChange={(e) => setCustomAvatarUrl(e.target.value)}
                placeholder="Or paste custom avatar image URL..."
                className="flex-1 rounded-xl border border-white/10 bg-zinc-950/70 px-3 py-1.5 text-xs text-white placeholder:text-zinc-500"
              />
              {customAvatarUrl && (
                <button
                  type="button"
                  onClick={() => setCustomAvatarUrl('')}
                  className="text-xs text-zinc-400 hover:text-white"
                >
                  Clear
                </button>
              )}
            </div>
          </div>

          <div className="mt-5 divide-y divide-white/10 rounded-2xl border border-white/10 bg-zinc-950/60">
            <div className="flex items-center justify-between px-4 py-3">
              <div>
                <div className="text-xs font-semibold text-white">Type</div>
                <div className="text-[11px] text-zinc-400">
                  {profileType === 'kids'
                    ? 'Restricted to G / PG / Family titles'
                    : 'On Who’s watching, for anyone.'}
                </div>
              </div>
              <select
                value={profileType}
                onChange={(e) => setProfileType(e.target.value as ProfileType)}
                className="rounded-lg border border-white/15 bg-zinc-900 px-3 py-1.5 text-xs font-semibold text-white"
              >
                <option value="normal">Normal</option>
                <option value="kids">Kids</option>
              </select>
            </div>

            <div className="flex items-center justify-between px-4 py-3">
              <div>
                <div className="text-xs font-semibold text-white">
                  PIN to open {name || 'profile'}
                </div>
                <div className="text-[11px] text-zinc-400">
                  Optional. Asked each time someone opens this profile.
                </div>
              </div>
              <div className="flex items-center gap-2">
                {enablePin && (
                  <input
                    type="password"
                    maxLength={6}
                    value={pinInput}
                    onChange={(e) => setPinInput(e.target.value)}
                    placeholder="4-digit PIN"
                    className="w-24 rounded-lg border border-white/15 bg-zinc-900 px-2.5 py-1 text-xs text-white"
                  />
                )}
                <button
                  type="button"
                  data-focusable="true"
                  onClick={() => setEnablePin((v) => !v)}
                  className={`rounded-full px-3 py-1 text-xs font-semibold ${
                    enablePin ? 'bg-white text-black' : 'bg-white/10 text-zinc-300'
                  }`}
                >
                  {enablePin ? 'On' : 'Off'}
                </button>
              </div>
            </div>

            <div className="flex items-center justify-between px-4 py-3">
              <div>
                <div className="text-xs font-semibold text-white">Language</div>
                <div className="text-[11px] text-zinc-400">
                  App & metadata language for this profile.
                </div>
              </div>
              <select
                value={language}
                onChange={(e) => setLanguage(e.target.value)}
                className="rounded-lg border border-white/15 bg-zinc-900 px-3 py-1.5 text-xs font-semibold text-white"
              >
                <option value="system">Same as this device</option>
                <option value="en">English</option>
                <option value="es">Español</option>
                <option value="fr">Français</option>
              </select>
            </div>
          </div>

          {profiles.length > 0 && (
            <div className="mt-5 space-y-3 rounded-2xl border border-white/10 bg-zinc-950/60 p-4 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="font-semibold text-white">Carry Over Add-ons &amp; Settings</div>
                  <div className="text-[11px] text-zinc-400">
                    Choose whether to start fresh or pick specific add-ons from an existing profile.
                  </div>
                </div>
                <select
                  value={seedSourceId}
                  onChange={(e) => setSeedSourceId(e.target.value)}
                  aria-label="Carry over from profile"
                  className="rounded-lg border border-white/15 bg-zinc-900 px-3 py-1.5 text-xs font-semibold text-white"
                >
                  <option value="">Start Fresh (Default Cinemeta Only)</option>
                  {profiles.map((p, idx) => (
                    <option key={p.id} value={p.id}>
                      Copy from {p.name}
                      {idx === 0 ? ' (Primary)' : ''}
                    </option>
                  ))}
                </select>
              </div>

              {seedSourceId && (
                <>
                  {seedSourceAddons.length > 0 && (
                    <div className="space-y-2">
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="font-semibold text-zinc-300">
                          Add-ons ({seedAddonIds.length}/{seedSourceAddons.length} selected)
                        </span>
                        <div className="flex gap-2">
                          <button
                            type="button"
                            onClick={() => setSeedAddonIds(seedSourceAddons.map((a) => a.id))}
                            className="font-semibold accent-text hover:underline"
                          >
                            Select All
                          </button>
                          <button
                            type="button"
                            onClick={() => setSeedAddonIds([])}
                            className="font-semibold text-zinc-400 hover:text-white"
                          >
                            None
                          </button>
                        </div>
                      </div>
                      <div className="flex max-h-36 flex-wrap gap-1.5 overflow-y-auto">
                        {seedSourceAddons.map((addon) => {
                          const checked = seedAddonIds.includes(addon.id);
                          return (
                            <button
                              key={addon.id}
                              type="button"
                              data-focusable="true"
                              onClick={() =>
                                setSeedAddonIds((prev) =>
                                  prev.includes(addon.id)
                                    ? prev.filter((id) => id !== addon.id)
                                    : [...prev, addon.id],
                                )
                              }
                              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium transition ${
                                checked
                                  ? 'border-white/40 bg-white/15 text-white'
                                  : 'border-white/10 bg-zinc-900/60 text-zinc-400 hover:text-white'
                              }`}
                            >
                              {checked && <Check className="h-3 w-3 text-emerald-300" />}
                              <span>{addon.name}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  <div className="flex flex-wrap gap-x-4 gap-y-2 border-t border-white/10 pt-2.5 text-[11px] text-zinc-300">
                    <label className="flex cursor-pointer items-center gap-1.5">
                      <input
                        type="checkbox"
                        checked={seedIncludePlaylists}
                        onChange={(e) => setSeedIncludePlaylists(e.target.checked)}
                      />
                      <span>IPTV Playlists &amp; EPG</span>
                    </label>
                    <label className="flex cursor-pointer items-center gap-1.5">
                      <input
                        type="checkbox"
                        checked={seedIncludeWetubeSubs}
                        onChange={(e) => setSeedIncludeWetubeSubs(e.target.checked)}
                      />
                      <span>WeTube Subscriptions &amp; Playlists</span>
                    </label>
                    <label className="flex cursor-pointer items-center gap-1.5">
                      <input
                        type="checkbox"
                        checked={seedIncludeAppearance}
                        onChange={(e) => setSeedIncludeAppearance(e.target.checked)}
                      />
                      <span>Layout &amp; Appearance</span>
                    </label>
                  </div>
                </>
              )}

              <p className="text-[10px] text-zinc-500">
                Watch History, Watchlist, WeTube History, and YouTube Sign-In always start fresh for each profile.
              </p>
            </div>
          )}

          <div className="mt-5 flex justify-end gap-2">
            <button
              type="button"
              data-focusable="true"
              onClick={() => {
                setName('');
                setCustomAvatarUrl('');
                if (profiles.length > 0) setShowAddForm(false);
              }}
              className="rounded-xl border border-white/15 px-4 py-2 text-xs font-semibold text-zinc-300 hover:bg-white/10"
            >
              Cancel
            </button>
            <button
              type="submit"
              data-focusable="true"
              className="inline-flex items-center gap-1.5 rounded-xl bg-white px-5 py-2 text-xs font-bold text-black hover:bg-zinc-200"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Save & Switch</span>
            </button>
          </div>
        </form>
      </div>
      )}

      {pinPromptProfile && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-md">
          <form
            onSubmit={handleVerifyPin}
            className="tv-glass w-full max-w-sm rounded-3xl p-6 text-center"
          >
            <Lock className="mx-auto h-8 w-8 text-amber-300" />
            <h3 className="mt-3 text-lg font-bold text-white">
              Enter PIN for {pinPromptProfile.name}
            </h3>
            <input
              type="password"
              autoFocus
              value={pinAttempt}
              onChange={(e) => setPinAttempt(e.target.value)}
              placeholder="Enter PIN"
              className="mt-4 w-full rounded-xl border border-white/15 bg-zinc-950 px-4 py-2.5 text-center text-base tracking-widest text-white"
            />
            {pinError && <div className="mt-2 text-xs text-rose-400">{pinError}</div>}
            <div className="mt-5 flex gap-2">
              <button
                type="button"
                onClick={() => setPinPromptProfile(null)}
                className="flex-1 rounded-xl border border-white/15 py-2 text-xs font-semibold text-zinc-300"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="flex-1 rounded-xl bg-white py-2 text-xs font-bold text-black"
              >
                Unlock
              </button>
            </div>
          </form>
        </div>
      )}

      <DevicePairModal
        open={pairModalMode !== null}
        initialMode={pairModalMode ?? 'scan'}
        onClose={() => setPairModalMode(null)}
        onPaired={() => {
          setSupabaseReady(isSupabaseReady());
          setAuthStatus('Paired! Sign in below to load your profiles and synced settings.');
        }}
      />

      <TvQrLoginModal
        open={showTvQrModal}
        onClose={() => setShowTvQrModal(false)}
        onSignedIn={(summary) => {
          setSupabaseReady(isSupabaseReady());
          const extra =
            summary.syncedKeysCount > 0
              ? ` + ${summary.syncedKeysCount} API key${summary.syncedKeysCount === 1 ? '' : 's'} synced`
              : '';
          setAuthStatus(
            `Signed in${summary.signedInEmail ? ` as ${summary.signedInEmail}` : ''}${extra}!`,
          );
        }}
      />

      <TvLoginApproveModal
        open={approveTvOpen}
        code={null}
        ephemeralKey={null}
        onClose={() => setApproveTvOpen(false)}
      />

      <CopyProfileAddonsModal
        open={showCopyAddonsModal}
        initialSourceProfileId={profiles[0]?.id}
        onClose={() => setShowCopyAddonsModal(false)}
      />
    </div>
  );
};
