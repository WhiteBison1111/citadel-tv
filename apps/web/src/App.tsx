import React, { Component, Suspense, useEffect, useState, type ErrorInfo, type ReactNode } from 'react';
import { useAppStore } from './store/useAppStore';
import { focusFirstInMain, initSpatialNavigation, tryCloseActiveDialog } from './lib/spatialNav';
import { applyPlatformDocumentAttributes, isTvPlatform } from './lib/platform';
import { TopNavPill } from './components/TopNavPill';
import { HomePage } from './pages/HomePage';
import { ProfilePickerModal } from './components/ProfilePickerModal';
import { SeasonalBackdrop } from './components/SeasonalBackdrop';
import { isNativeAndroidTv } from './lib/playerBridge';
import {
  clearShellCachesAndReload,
  isChunkLoadError,
  lazyWithRetry,
  recoverFromStaleChunk,
} from './lib/lazyWithRetry';
import {
  autoDetectTransmuxServer,
  fetchAddonManifest,
  isEmbeddedMpvShell,
  isWorkerUnconfigured,
} from './lib/api';
import { DevicePairModal } from './components/DevicePairModal';
import { TvLoginApproveModal } from './components/TvLoginApproveModal';
import {
  canCheckNativeUpdatesOnStartup,
  checkForAppUpdate,
  installAppUpdate,
  openAndroidInstallPermission,
  type AppUpdateCheckResult,
  type UpdateProgressState,
} from './lib/appUpdater';
import {
  configureRuntimeSupabase,
  getSupabaseClient,
  onSupabaseConfigChange,
} from './lib/supabase';
import { decodeDevicePairingCode } from '@normandy/shared';
import { Download, KeyRound, Loader2, QrCode, ShieldCheck, X } from 'lucide-react';

const LiveTvPage = lazyWithRetry(() => import('./pages/LiveTvPage').then((m) => ({ default: m.LiveTvPage })));
const SportsHubPage = lazyWithRetry(() => import('./pages/SportsHubPage').then((m) => ({ default: m.SportsHubPage })));
const WeTubePage = lazyWithRetry(() => import('./pages/WeTubePage').then((m) => ({ default: m.WeTubePage })));
const ProfilesPage = lazyWithRetry(() => import('./pages/ProfilesPage').then((m) => ({ default: m.ProfilesPage })));
const SettingsPage = lazyWithRetry(() => import('./pages/SettingsPage').then((m) => ({ default: m.SettingsPage })));
const ActorProfilePage = lazyWithRetry(() =>
  import('./pages/ActorProfilePage').then((m) => ({ default: m.ActorProfilePage })),
);
const VideoPlayerModal = lazyWithRetry(() =>
  import('./components/VideoPlayerModal').then((m) => ({ default: m.VideoPlayerModal })),
);
const TvQrLoginModalLazy = lazyWithRetry(() =>
  import('./components/TvQrLoginModal').then((m) => ({ default: m.TvQrLoginModal })),
);

class AppErrorBoundary extends Component<
  { children: ReactNode; label?: string },
  { hasError: boolean; isChunkError: boolean; errorMessage: string }
> {
  state = { hasError: false, isChunkError: false, errorMessage: '' };

  static getDerivedStateFromError(error: Error) {
    return {
      hasError: true,
      isChunkError: isChunkLoadError(error),
      errorMessage: error?.message ? String(error.message).slice(0, 180) : '',
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('[Citadel ErrorBoundary]', error, info);
    if (isChunkLoadError(error)) {
      recoverFromStaleChunk();
    }
  }

  render() {
    if (!this.state.hasError) return this.props.children;
    return (
      <div className="flex min-h-[45vh] w-full items-center justify-center p-6">
        <div className="tv-glass max-w-sm space-y-3 rounded-3xl border border-white/15 p-6 text-center shadow-glass">
          <div className="text-base font-bold text-white">
            {this.state.isChunkError ? 'App updated' : this.props.label || 'Something went wrong'}
          </div>
          <p className="text-xs leading-relaxed text-zinc-300">
            {this.state.isChunkError
              ? 'A newer version of Citadel TV was deployed. Tap Reload to pull in the latest assets.'
              : 'This view hit an unexpected error. Tap Reload to refresh and continue.'}
          </p>
          {!this.state.isChunkError && this.state.errorMessage && (
            <p className="break-words rounded-xl border border-white/10 bg-black/40 px-2.5 py-1.5 font-mono text-[10px] text-zinc-400">
              {this.state.errorMessage}
            </p>
          )}
          <button
            type="button"
            data-focusable="true"
            onClick={() => clearShellCachesAndReload()}
            className="inline-flex items-center justify-center rounded-full bg-white px-5 py-2 text-xs font-bold text-black transition hover:bg-zinc-200"
          >
            Reload App
          </button>
        </div>
      </div>
    );
  }
}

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
    cloudSyncStatus,
    keySyncMode,
    remoteKeyVault,
    vaultUnlocked,
    byok,
  } = useAppStore();
  const [vaultBannerDismissed, setVaultBannerDismissed] = useState(false);
  const [pairModalOpen, setPairModalOpen] = useState<'scan' | 'paste' | null>(null);
  const [showBannerTvQr, setShowBannerTvQr] = useState(false);
  const [tvApproveReq, setTvApproveReq] = useState<{
    code: string | null;
    key: string;
    lanTarget: { host: string; token: string } | null;
  } | null>(null);
  const [supabaseRev, setSupabaseRev] = useState(0);
  const [startupUpdate, setStartupUpdate] = useState<AppUpdateCheckResult | null>(null);
  const [updateBannerDismissed, setUpdateBannerDismissed] = useState(false);
  const [updateInstalling, setUpdateInstalling] = useState(false);
  const [updateProgress, setUpdateProgress] = useState<UpdateProgressState | null>(null);
  const [updateError, setUpdateError] = useState<string | null>(null);
  const [updateNeedsPerm, setUpdateNeedsPerm] = useState(false);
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
    applyPlatformDocumentAttributes();
  }, []);

  useEffect(() => {
    if (!isTvPlatform()) return;
    const timer = window.setTimeout(() => {
      const ae = document.activeElement;
      if (!ae || ae === document.body || ae === document.documentElement) {
        focusFirstInMain();
      }
    }, 60);
    return () => window.clearTimeout(timer);
  }, [activeTab]);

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

  // Silent startup check for native Windows Desktop & Android / Android TV app updates
  useEffect(() => {
    if (!canCheckNativeUpdatesOnStartup()) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void checkForAppUpdate(false).then((res) => {
        if (cancelled || !res.updateAvailable || !res.latest) return;
        const key = `${res.latest.version}-${res.latest.buildNumber}`;
        try {
          if (window.localStorage.getItem('citadel:dismissed-update') === key) return;
        } catch {
          // ignore storage errors
        }
        setStartupUpdate(res);
      });
    }, 2500);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, []);

  // Automatic Stremio / Nuvio addon manifest updater (startup + every 6 hours).
  // Waits until initial cloud hydration settles so it never runs against stale local add-ons.
  useEffect(() => {
    if (cloudUserId && cloudSyncStatus !== 'synced') return;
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
  }, [cloudUserId, cloudSyncStatus]);

  // Listen for runtime Supabase pairing updates, #citadel-pair=... links, & ?tv-login= / ?tv-setup= approval links
  useEffect(() => {
    const unsub = onSupabaseConfigChange(() => setSupabaseRev((r) => r + 1));

    const handleIncomingLink = (rawUrl: string, mutateHistory: boolean) => {
      try {
        const parsed = new URL(rawUrl, window.location.origin);
        const params = parsed.searchParams;
        const hash = parsed.hash || '';
        const keyMatch = hash.match(/(?:^|[#&])k=([^&]+)/i);
        const keyFromParam = params.get('k')?.trim();
        const rawKey = keyMatch?.[1] || keyFromParam || '';
        const ephKey = rawKey ? decodeURIComponent(rawKey) : '';

        const tvCode = params.get('tv-login')?.trim() || null;
        const tvSetup = params.get('tv-setup')?.trim() || null;
        const tvHost = params.get('tv')?.trim() || null;
        const tvToken = params.get('t')?.trim() || tvSetup || null;

        if (ephKey && (tvCode || (tvHost && tvToken))) {
          setTvApproveReq({
            code: tvCode ? tvCode.toUpperCase() : null,
            key: ephKey,
            lanTarget: tvHost && tvToken ? { host: tvHost, token: tvToken } : null,
          });
          return;
        }

        if (hash.includes('citadel-pair=') || rawUrl.includes('citadel-pair:')) {
          const decoded = decodeDevicePairingCode(rawUrl);
          if (decoded) {
            if (decoded.workerUrl) {
              const cur = useAppStore.getState().byok;
              useAppStore.getState().setByok({ ...cur, customWorkerUrl: decoded.workerUrl });
            }
            if (decoded.supabaseUrl && decoded.supabaseAnonKey) {
              configureRuntimeSupabase(decoded.supabaseUrl, decoded.supabaseAnonKey);
            }
            if (mutateHistory) {
              window.history.replaceState(null, '', window.location.pathname + window.location.search);
            }
          }
        }
      } catch {
        // Ignore malformed URL / hash
      }
    };

    handleIncomingLink(window.location.href, true);

    const w = window as unknown as { __CITADEL_OPEN_DEEP_LINK__?: (url: string) => void };
    w.__CITADEL_OPEN_DEEP_LINK__ = (deepUrl: string) => {
      if (deepUrl) handleIncomingLink(deepUrl, false);
    };

    return () => {
      delete w.__CITADEL_OPEN_DEEP_LINK__;
      unsub();
    };
  }, []);

  useEffect(() => {
    const client = getSupabaseClient();
    if (!client) return;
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

    void client.auth.getSession().then(({ data }) => {
      handleSession(data.session?.user?.id ?? null, data.session?.user?.email ?? null);
    });

    const { data: sub } = client.auth.onAuthStateChange((event, session) => {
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
      } else {
        void st.syncWatchHistoryNow();
      }
    };

    let lastWatchPullMs = 0;
    let realtimeDebounce: number | null = null;
    const pullWatchHistoryThrottled = (minGapMs = 5_000) => {
      if (document.visibilityState === 'hidden') return;
      const st = useAppStore.getState();
      if (!st.cloudUserId) return;
      const now = Date.now();
      if (now - lastWatchPullMs < minGapMs) return;
      lastWatchPullMs = now;
      void st.syncWatchHistoryNow();
    };

    const onWindowFocus = () => pullWatchHistoryThrottled(4_000);
    const watchPollId = window.setInterval(() => {
      if (document.visibilityState === 'visible' && !useAppStore.getState().activePlayback) {
        pullWatchHistoryThrottled(20_000);
      }
    }, 30_000);

    const watchChannel = client
      .channel('citadel-watch-history-sync')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'watch_history' },
        () => {
          if (realtimeDebounce !== null) window.clearTimeout(realtimeDebounce);
          realtimeDebounce = window.setTimeout(() => {
            realtimeDebounce = null;
            void useAppStore.getState().syncWatchHistoryNow();
          }, 450);
        },
      )
      .subscribe();

    document.addEventListener('visibilitychange', refreshIfStale);
    window.addEventListener('focus', onWindowFocus);
    window.addEventListener('online', refreshIfStale);

    return () => {
      active = false;
      if (realtimeDebounce !== null) window.clearTimeout(realtimeDebounce);
      window.clearInterval(watchPollId);
      void client.removeChannel(watchChannel);
      sub.subscription.unsubscribe();
      document.removeEventListener('visibilitychange', refreshIfStale);
      window.removeEventListener('focus', onWindowFocus);
      window.removeEventListener('online', refreshIfStale);
    };
  }, [hydrateFromCloud, setCloudSession, supabaseRev]);

  useEffect(() => {
    const win = window as Window & { __CITADEL_HANDLE_BACK__?: () => boolean };
    win.__CITADEL_HANDLE_BACK__ = () => {
      if (tryCloseActiveDialog()) {
        return true;
      }
      const st = useAppStore.getState();
      if (st.activePlayback) {
        st.closePlayback();
        return true;
      }
      if (st.selectedActorId) {
        st.openActorProfile(null);
        return true;
      }
      if (st.selectedTitle) {
        st.openTitleDetail(null);
        return true;
      }
      if (st.librarySearchOpen) {
        st.setLibrarySearchOpen(false);
        return true;
      }
      if (st.activeTab !== 'home') {
        st.setActiveTab('home');
        return true;
      }
      if (st.librarySection !== 'discover') {
        st.setLibrarySection('discover');
        return true;
      }
      return false;
    };
    return () => {
      delete win.__CITADEL_HANDLE_BACK__;
    };
  }, []);

  useEffect(() => {
    const cleanup = initSpatialNavigation(() => {
      if (activePlayback) {
        closePlayback();
      } else if (selectedActorId) {
        openActorProfile(null);
      } else if (selectedTitle) {
        openTitleDetail(null);
      } else if (useAppStore.getState().librarySearchOpen) {
        useAppStore.getState().setLibrarySearchOpen(false);
      } else if (activeTab !== 'home') {
        setActiveTab('home');
      }
    });
    return cleanup;
  }, [activePlayback, selectedActorId, selectedTitle, activeTab, closePlayback, openActorProfile, openTitleDetail, setActiveTab]);

  const isTv = isTvPlatform();
  const nativeVideoPlaying = Boolean(
    activePlayback && (isNativeAndroidTv() || isEmbeddedMpvShell()),
  );
  const workerUnconfigured = React.useMemo(
    () => isWorkerUnconfigured(),
    [byok.customWorkerUrl],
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

      <div className={nativeVideoPlaying ? 'hidden' : isTv ? 'relative z-10 pb-8' : 'relative z-10 pb-20 md:pb-8'}>
        <TopNavPill />

        {workerUnconfigured && (
          <div className={isTv ? 'mx-auto max-w-4xl pl-[80px] pr-8 pt-14' : 'mx-auto max-w-4xl px-4 pt-16 md:pl-[92px] md:pt-14'}>
            <div className="tv-glass flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-400/35 bg-amber-500/10 px-4 py-3 text-xs text-amber-100 shadow-lg">
              <div className="min-w-[200px] flex-1">
                <div className="font-bold text-white">Connect This Device</div>
                <div className="mt-0.5 text-[11px] text-amber-100/85">
                  On your PC/Web app, open <strong>Profiles → Add New Device</strong>, then scan the Setup QR (phone) or paste the Setup Code (TV).
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  data-focusable="true"
                  onClick={() => setShowBannerTvQr(true)}
                  className="inline-flex items-center gap-1.5 rounded-full bg-emerald-400 px-3.5 py-1.5 font-bold text-black hover:bg-emerald-300"
                >
                  <QrCode className="h-3.5 w-3.5" />
                  <span>Link TV with Phone (Show QR)</span>
                </button>
                <button
                  type="button"
                  data-focusable="true"
                  onClick={() => setPairModalOpen('scan')}
                  className="inline-flex items-center gap-1.5 rounded-full bg-white px-3.5 py-1.5 font-bold text-black hover:bg-zinc-200"
                >
                  <QrCode className="h-3.5 w-3.5" />
                  <span>Scan Setup QR (Phone)</span>
                </button>
                <button
                  type="button"
                  data-focusable="true"
                  onClick={() => setPairModalOpen('paste')}
                  className="rounded-full border border-white/25 bg-white/10 px-3 py-1.5 font-semibold text-white hover:bg-white/20"
                >
                  Paste Setup Code (TV)
                </button>
                <button
                  type="button"
                  data-focusable="true"
                  onClick={() => {
                    try {
                      window.sessionStorage.setItem('citadel:settings-tab', 'byok');
                    } catch {
                      // ignore storage errors
                    }
                    setActiveTab('settings');
                  }}
                  className="rounded-full border border-white/20 bg-white/5 px-3 py-1.5 font-semibold text-zinc-200 hover:bg-white/15"
                >
                  Settings
                </button>
              </div>
            </div>
          </div>
        )}

        <main
          className={
            workerUnconfigured
              ? activeTab === 'home' && !selectedTitle
                ? 'pt-[calc(env(safe-area-inset-top,0px)+3.25rem)] md:pt-3'
                : isTv
                  ? 'pl-[72px] pt-4'
                  : 'pt-[calc(env(safe-area-inset-top,0px)+3.5rem)] md:pl-[76px] md:pt-4'
              : activeTab === 'home' && !selectedTitle
                ? ''
                : activeTab === 'home' && selectedTitle
                  ? isTv
                    ? 'pl-[72px] pt-2'
                    : 'pt-[calc(env(safe-area-inset-top,0px)+3.5rem)] md:pl-[76px] md:pt-3'
                  : isTv
                    ? 'pl-[72px] pt-14'
                    : 'pt-[calc(env(safe-area-inset-top,0px)+4rem)] md:pl-[76px] md:pt-14'
          }
        >
          <AppErrorBoundary label="Unable to load this section">
            <Suspense fallback={<LazyFallback />}>
              {activeTab === 'home' && <HomePage />}
              {activeTab === 'live' && <LiveTvPage />}
              {activeTab === 'sports' && <SportsHubPage />}
              {activeTab === 'wetube' && <WeTubePage />}
              {activeTab === 'profiles' && <ProfilesPage />}
              {activeTab === 'settings' && <SettingsPage />}
            </Suspense>
          </AppErrorBoundary>
        </main>
      </div>

      {/* Actor Profile Fullscreen Modal */}
      {selectedActorId && (
        <AppErrorBoundary label="Unable to load actor profile">
          <Suspense fallback={<LazyFallback label="Loading profile..." />}>
            <ActorProfilePage />
          </Suspense>
        </AppErrorBoundary>
      )}

      {/* Strict Single-Instance Fullscreen Video Player Modal */}
      {activePlayback && (
        <AppErrorBoundary label="Unable to start player">
          <Suspense fallback={<LazyFallback label="Starting player..." />}>
            <VideoPlayerModal />
          </Suspense>
        </AppErrorBoundary>
      )}

      {/* Existing Profile Selection Modal on Interactive Sign-In */}
      <ProfilePickerModal />

      {/* In-App Update Available Banner (Android / Android TV & Windows Rust Desktop) */}
      {startupUpdate?.updateAvailable &&
        startupUpdate.latest &&
        !updateBannerDismissed &&
        !activePlayback &&
        activeTab !== 'settings' && (
          <div className="tv-glass fixed bottom-20 right-4 z-40 w-[min(360px,calc(100vw-2rem))] rounded-2xl border border-emerald-400/35 p-3.5 text-xs shadow-2xl md:bottom-5 md:right-6">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2">
                <Download className="h-4 w-4 shrink-0 text-emerald-300" />
                <div>
                  <div className="font-bold text-white">
                    Update Available · v{startupUpdate.latest.version}
                  </div>
                  <div className="text-[11px] text-zinc-300">
                    {startupUpdate.platform === 'windows'
                      ? 'Citadel TV Windows Desktop'
                      : 'Citadel TV Android / TV'}{' '}
                    (build {startupUpdate.latest.buildNumber})
                  </div>
                </div>
              </div>
              {!updateInstalling && (
                <button
                  type="button"
                  aria-label="Dismiss update banner"
                  onClick={() => {
                    setUpdateBannerDismissed(true);
                    if (startupUpdate.latest) {
                      try {
                        window.localStorage.setItem(
                          'citadel:dismissed-update',
                          `${startupUpdate.latest.version}-${startupUpdate.latest.buildNumber}`,
                        );
                      } catch {
                        // ignore storage errors
                      }
                    }
                  }}
                  className="rounded-full bg-white/10 p-1 text-zinc-300 hover:text-white"
                >
                  <X className="h-3 w-3" />
                </button>
              )}
            </div>

            {updateProgress && (
              <div className="mt-2.5 space-y-1">
                <div className="flex items-center justify-between text-[11px] text-zinc-200">
                  <span>{updateProgress.message || updateProgress.stage}</span>
                  <span>{updateProgress.percent}%</span>
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/10">
                  <div
                    className="h-full bg-emerald-400 transition-all"
                    style={{ width: `${Math.max(4, updateProgress.percent)}%` }}
                  />
                </div>
              </div>
            )}

            {updateError && (
              <div className="mt-2 rounded-lg border border-rose-400/30 bg-rose-500/15 px-2.5 py-1.5 text-[11px] text-rose-200">
                {updateError}
              </div>
            )}

            <div className="mt-3 flex flex-wrap items-center gap-2">
              {updateNeedsPerm ? (
                <button
                  type="button"
                  data-focusable="true"
                  onClick={() => {
                    setUpdateNeedsPerm(false);
                    setUpdateError(null);
                    void openAndroidInstallPermission();
                  }}
                  className="inline-flex items-center gap-1.5 rounded-full bg-amber-400 px-3.5 py-1.5 font-bold text-black hover:bg-amber-300"
                >
                  <ShieldCheck className="h-3.5 w-3.5" />
                  <span>Allow App Installs</span>
                </button>
              ) : (
                <button
                  type="button"
                  data-focusable="true"
                  disabled={updateInstalling}
                  onClick={() => {
                    const asset = startupUpdate.latest;
                    if (!asset) return;
                    setUpdateInstalling(true);
                    setUpdateError(null);
                    setUpdateNeedsPerm(false);
                    void installAppUpdate(asset, (p) => setUpdateProgress(p)).then((res) => {
                      if (!res.ok) {
                        setUpdateInstalling(false);
                        setUpdateProgress(null);
                        setUpdateNeedsPerm(Boolean(res.needsPermission));
                        setUpdateError(res.error || 'Update failed');
                      }
                    });
                  }}
                  className="inline-flex items-center gap-1.5 rounded-full bg-emerald-400 px-3.5 py-1.5 font-bold text-black hover:bg-emerald-300 disabled:opacity-60"
                >
                  {updateInstalling ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Download className="h-3.5 w-3.5" />
                  )}
                  <span>{updateInstalling ? 'Updating...' : 'Update Now'}</span>
                </button>
              )}
              {!updateInstalling && (
                <button
                  type="button"
                  data-focusable="true"
                  onClick={() => setUpdateBannerDismissed(true)}
                  className="rounded-full border border-white/15 bg-white/5 px-3 py-1.5 font-medium text-zinc-200 hover:bg-white/15"
                >
                  Later
                </button>
              )}
            </div>
          </div>
        )}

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
      {/* Device Pairing Modal (opened from unpaired backend banner) */}
      <DevicePairModal
        open={pairModalOpen !== null}
        initialMode={pairModalOpen ?? 'scan'}
        onClose={() => setPairModalOpen(null)}
      />

      {/* TV Phone QR Sign-In Modal (accessible from unpaired banner too) */}
      {showBannerTvQr && (
        <Suspense fallback={null}>
          <TvQrLoginModalLazy
            open={showBannerTvQr}
            onClose={() => setShowBannerTvQr(false)}
            onSwitchToPaste={() => {
              setShowBannerTvQr(false);
              setPairModalOpen('paste');
            }}
          />
        </Suspense>
      )}

      {/* Phone Approval Modal for Android TV / Mobile QR Sign-In */}
      <TvLoginApproveModal
        open={Boolean(tvApproveReq)}
        code={tvApproveReq?.code ?? null}
        ephemeralKey={tvApproveReq?.key ?? null}
        lanTarget={tvApproveReq?.lanTarget ?? null}
        onClose={() => {
          setTvApproveReq(null);
          try {
            const params = new URLSearchParams(window.location.search);
            params.delete('tv-login');
            params.delete('tv-setup');
            params.delete('tv');
            params.delete('t');
            params.delete('k');
            const qs = params.toString();
            window.history.replaceState(null, '', `${window.location.pathname}${qs ? `?${qs}` : ''}`);
          } catch {
            // ignore history error
          }
        }}
      />
    </div>
  );
};

export default App;
