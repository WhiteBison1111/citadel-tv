import React, { Suspense, lazy, useEffect, useState } from 'react';
import { useAppStore } from './store/useAppStore';
import { initSpatialNavigation } from './lib/spatialNav';
import { TopNavPill } from './components/TopNavPill';
import { HomePage } from './pages/HomePage';
import { ProfilePickerModal } from './components/ProfilePickerModal';
import { SeasonalBackdrop } from './components/SeasonalBackdrop';
import { isNativeAndroidTv } from './lib/playerBridge';
import { autoDetectTransmuxServer, fetchAddonManifest, isEmbeddedMpvShell } from './lib/api';
import { supabase } from './lib/supabase';
import { KeyRound, Loader2, X } from 'lucide-react';

const LiveTvPage = lazy(() => import('./pages/LiveTvPage').then((m) => ({ default: m.LiveTvPage })));
const SportsHubPage = lazy(() => import('./pages/SportsHubPage').then((m) => ({ default: m.SportsHubPage })));
const WeTubePage = lazy(() => import('./pages/WeTubePage').then((m) => ({ default: m.WeTubePage })));
const ProfilesPage = lazy(() => import('./pages/ProfilesPage').then((m) => ({ default: m.ProfilesPage })));
const SettingsPage = lazy(() => import('./pages/SettingsPage').then((m) => ({ default: m.SettingsPage })));
const ActorProfilePage = lazy(() =>
  import('./pages/ActorProfilePage').then((m) => ({ default: m.ActorProfilePage })),
);
const VideoPlayerModal = lazy(() =>
  import('./components/VideoPlayerModal').then((m) => ({ default: m.VideoPlayerModal })),
);

const LazyFallback: React.FC<{ label?: string }> = ({ label = 'Loading...' }) => (
  <div className="flex min-h-[40vh] w-full items-center justify-center p-8">
    <div className="tv-glass flex items-center gap-2.5 rounded-full px-5 py-2.5 text-sm font-medium text-zinc-200 shadow-glass">
      <Loader2 className="h-4 w-4 animate-spin text-white/80" />
      <span>{label}</span>
    </div>
  </div>
);

export const App: React.FC = () => {
  const {
    activeTab,
    selectedTitle,
    selectedActorId,
    activePlayback,
    openTitleDetail,
    openActorProfile,
    closePlayback,
    hydrateFromCloud,
    setCloudSession,
    appearance,
    pinnedMatch,
    setPinnedMatch,
    setActiveTab,
    cloudUserId,
    keySyncMode,
    remoteKeyVault,
    vaultUnlocked,
    byok,
  } = useAppStore();
  const [vaultBannerDismissed, setVaultBannerDismissed] = useState(false);
  const [vaultBannerHiddenForever, setVaultBannerHiddenForever] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem('citadel:hide-vault-unlock-pill') === '1';
    } catch {
      return false;
    }
  });
  const [syncedVaultTimestamp, setSyncedVaultTimestamp] = useState<string | null>(() => {
    try {
      return window.localStorage.getItem('citadel:vault-synced-at');
    } catch {
      return null;
    }
  });

  useEffect(() => {
    if (vaultUnlocked && remoteKeyVault?.updatedAt) {
      setSyncedVaultTimestamp(remoteKeyVault.updatedAt);
      try {
        window.localStorage.setItem('citadel:vault-synced-at', remoteKeyVault.updatedAt);
      } catch {
        // ignore storage errors
      }
    }
  }, [vaultUnlocked, remoteKeyVault?.updatedAt]);

  useEffect(() => {
    if (vaultUnlocked || !remoteKeyVault) {
      setVaultBannerDismissed(false);
    }
  }, [vaultUnlocked, remoteKeyVault]);

  const hasLocalSyncedKeys = Boolean(
    byok.tmdbApiKey?.trim() ||
      byok.geminiApiKey?.trim() ||
      byok.groqApiKey?.trim() ||
      byok.customWorkerUrl?.trim() ||
      byok.customAiApiKey?.trim(),
  );
  const vaultAlreadySyncedHere =
    hasLocalSyncedKeys ||
    Boolean(remoteKeyVault?.updatedAt && syncedVaultTimestamp === remoteKeyVault.updatedAt);

  useEffect(() => {
    document.documentElement.dataset.accent = appearance.accentTheme || 'white';
  }, [appearance.accentTheme]);

  useEffect(() => {
    const theme = appearance.seasonalTheme && appearance.seasonalTheme !== 'none'
      ? appearance.seasonalTheme
      : '';
    if (theme) document.documentElement.dataset.season = theme;
    else delete document.documentElement.dataset.season;
  }, [appearance.seasonalTheme]);

  // App-wide UI scaling (web, iOS Capacitor, Windows WebView2). Tailwind uses rem
  // units, so adjusting the root font-size behaves like browser page zoom.
  useEffect(() => {
    const raw = Number(appearance.uiScale ?? 1);
    const clamped = Number.isFinite(raw) ? Math.min(1.5, Math.max(0.75, raw)) : 1;
    document.documentElement.style.fontSize = `${Math.round(clamped * 10000) / 100}%`;
  }, [appearance.uiScale]);

  // Warm up local audio bridge detection in background so clicking Play has 0ms probe delay
  useEffect(() => {
    if (isNativeAndroidTv()) return;
    if (useAppStore.getState().byok.transmuxServerUrl?.trim()) return;
    void autoDetectTransmuxServer();
  }, []);

  // Automatic Stremio / Nuvio addon manifest updater (startup + every 6 hours)
  useEffect(() => {
    const STALE_MS = 6 * 3600_000;
    let cancelled = false;
    const refreshStaleAddons = async () => {
      const { addons, updateAddonManifest } = useAppStore.getState();
      const now = Date.now();
      const stale = addons.filter(
        (a) =>
          a.enabled &&
          a.manifestUrl &&
          (!a.manifest || !a.manifestUpdatedAt || now - a.manifestUpdatedAt > STALE_MS),
      );
      if (stale.length === 0) return;
      await Promise.allSettled(
        stale.map(async (addon) => {
          const manifest = await fetchAddonManifest(addon.manifestUrl);
          if (!cancelled && manifest) {
            updateAddonManifest(addon.id, manifest);
          }
        }),
      );
    };
    void refreshStaleAddons();
    const id = window.setInterval(() => void refreshStaleAddons(), STALE_MS);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, []);

  useEffect(() => {
    if (!supabase) return;
    let active = true;

    const handleSession = (userId: string | null, email: string | null) => {
      if (!active) return;
      if (userId) {
        const st = useAppStore.getState();
        if (st.cloudUserId !== userId || st.cloudSyncStatus === 'idle') {
          void st.hydrateFromCloud(userId, email);
        }
      } else {
        setCloudSession(null, null);
      }
    };

    void supabase.auth.getSession().then(({ data }) => {
      handleSession(data.session?.user?.id ?? null, data.session?.user?.email ?? null);
    });

    const { data: sub } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === 'SIGNED_OUT') {
        setCloudSession(null, null);
      } else if (session?.user) {
        handleSession(session.user.id, session.user.email ?? null);
      }
    });

    const refreshIfStale = () => {
      if (document.visibilityState === 'hidden') return;
      const st = useAppStore.getState();
      if (!st.cloudUserId || st.cloudSyncStatus === 'syncing') return;
      const last = st.cloudLastSyncedAt ? Date.parse(st.cloudLastSyncedAt) : 0;
      if (Date.now() - last > 30_000) {
        void st.hydrateFromCloud(st.cloudUserId, st.cloudUserEmail);
      }
    };

    document.addEventListener('visibilitychange', refreshIfStale);
    window.addEventListener('online', refreshIfStale);

    return () => {
      active = false;
      sub.subscription.unsubscribe();
      document.removeEventListener('visibilitychange', refreshIfStale);
      window.removeEventListener('online', refreshIfStale);
    };
  }, [hydrateFromCloud, setCloudSession]);

  useEffect(() => {
    const cleanup = initSpatialNavigation(() => {
      if (activePlayback) {
        closePlayback();
      } else if (selectedActorId) {
        openActorProfile(null);
      } else if (selectedTitle) {
        openTitleDetail(null);
      }
    });
    return cleanup;
  }, [activePlayback, selectedActorId, selectedTitle, closePlayback, openActorProfile, openTitleDetail]);

  const nativeVideoPlaying = Boolean(
    activePlayback && (isNativeAndroidTv() || isEmbeddedMpvShell()),
  );

  useEffect(() => {
    document.documentElement.classList.toggle('native-video-active', nativeVideoPlaying);
    document.body.classList.toggle('native-video-active', nativeVideoPlaying);
    return () => {
      document.documentElement.classList.remove('native-video-active');
      document.body.classList.remove('native-video-active');
    };
  }, [nativeVideoPlaying]);

  return (
    <div
      className={`min-h-screen text-zinc-100 ${
        nativeVideoPlaying ? 'bg-transparent' : 'bg-[var(--season-bg-a)]'
      }`}
    >
      {/* Subtle Apple TV ambient top backdrop tinted by active accent/season theme */}
      {!nativeVideoPlaying && (
        <div
          className="pointer-events-none fixed inset-0"
          style={{
            background:
              'radial-gradient(ellipse at top, var(--season-glow, var(--accent-glow)), transparent 55%)',
          }}
        />
      )}
      {!nativeVideoPlaying && <SeasonalBackdrop />}

      <div className={nativeVideoPlaying ? 'hidden' : 'relative z-10 pb-20 md:pb-8'}>
        <TopNavPill />

        <main
          className={
            activeTab === 'home' && !selectedTitle
              ? ''
              : activeTab === 'home' && selectedTitle
                ? 'pt-2 md:pl-[76px] md:pt-3'
                : 'pt-14 md:pl-[76px] md:pt-14'
          }
        >
          <Suspense fallback={<LazyFallback />}>
            {activeTab === 'home' && <HomePage />}
            {activeTab === 'live' && <LiveTvPage />}
            {activeTab === 'sports' && <SportsHubPage />}
            {activeTab === 'wetube' && <WeTubePage />}
            {activeTab === 'profiles' && <ProfilesPage />}
            {activeTab === 'settings' && <SettingsPage />}
          </Suspense>
        </main>
      </div>

      {/* Actor Profile Fullscreen Modal */}
      {selectedActorId && (
        <Suspense fallback={<LazyFallback label="Loading profile..." />}>
          <ActorProfilePage />
        </Suspense>
      )}

      {/* Strict Single-Instance Fullscreen Video Player Modal */}
      {activePlayback && (
        <Suspense fallback={<LazyFallback label="Starting player..." />}>
          <VideoPlayerModal />
        </Suspense>
      )}

      {/* Existing Profile Selection Modal on Interactive Sign-In */}
      <ProfilePickerModal />

      {/* Encrypted API Key Vault Unlock Pill */}
      {cloudUserId &&
        keySyncMode === 'vault' &&
        remoteKeyVault &&
        !vaultUnlocked &&
        !vaultAlreadySyncedHere &&
        !activePlayback &&
        !vaultBannerDismissed &&
        !vaultBannerHiddenForever &&
        activeTab !== 'settings' && (
          <div className="tv-glass fixed bottom-20 right-4 z-30 flex items-center gap-2 rounded-full border border-amber-400/30 px-4 py-2 text-xs shadow-glass md:bottom-5 md:right-6">
            <button
              data-focusable="true"
              onClick={() => {
                try {
                  window.sessionStorage.setItem('citadel:settings-tab', 'byok');
                } catch {
                  // ignore storage errors
                }
                setActiveTab('settings');
              }}
              className="flex items-center gap-2 text-left text-amber-100 hover:text-white"
            >
              <KeyRound className="h-3.5 w-3.5 text-amber-300" />
              <span className="font-semibold">Encrypted API keys synced — Unlock in Settings</span>
            </button>
            <button
              data-focusable="true"
              onClick={() => {
                setVaultBannerHiddenForever(true);
                try {
                  window.localStorage.setItem('citadel:hide-vault-unlock-pill', '1');
                } catch {
                  // ignore storage errors
                }
              }}
              className="rounded-full border border-white/15 bg-white/5 px-2 py-0.5 text-[10px] font-medium text-zinc-300 hover:bg-white/15 hover:text-white"
            >
              Don&apos;t show again
            </button>
            <button
              data-focusable="true"
              onClick={() => setVaultBannerDismissed(true)}
              aria-label="Dismiss vault unlock notice"
              className="rounded-full bg-white/10 p-1 text-zinc-300 hover:text-white"
            >
              <X className="h-3 w-3" />
            </button>
          </div>
        )}

      {/* Mtivi Floating Pinned Score Pill */}
      {pinnedMatch && !activePlayback && (
        <div className="tv-glass fixed bottom-20 left-4 z-30 flex items-center gap-3 rounded-full px-4 py-2 text-xs shadow-glass md:bottom-5 md:left-24">
          <button
            data-focusable="true"
            onClick={() => setActiveTab('sports')}
            className="flex items-center gap-2 text-left"
          >
            <span className="h-2 w-2 rounded-full bg-emerald-400 animate-pulse" />
            <span className="font-semibold text-white">
              {pinnedMatch.home.abbreviation} {pinnedMatch.home.score ?? 0} –{' '}
              {pinnedMatch.away.score ?? 0} {pinnedMatch.away.abbreviation}
            </span>
            <span className="text-[11px] text-emerald-300">{pinnedMatch.statusText}</span>
          </button>
          <button
            data-focusable="true"
            onClick={() => setPinnedMatch(null)}
            aria-label="Unpin score"
            className="rounded-full bg-white/10 p-1 text-zinc-300 hover:text-white"
          >
            <X className="h-3 w-3" />
          </button>
        </div>
      )}
    </div>
  );
};

export default App;
