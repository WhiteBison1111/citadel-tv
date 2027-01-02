import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import {
  ArrowDown,
  ArrowLeftRight,
  ArrowUp,
  Check,
  CheckCircle2,
  Cloud,
  Copy,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  GripVertical,
  Info,
  KeyRound,
  LayoutGrid,
  ListVideo,
  Lock,
  PlayCircle,
  Plus,
  QrCode,
  RefreshCw,
  Shield,
  Sliders,
  Sparkles,
  Subtitles,
  Trash2,
  Trophy,
  Tv,
  Unlock,
  Upload,
  X,
} from 'lucide-react';
import {
  ACCENT_THEME_PRESETS,
  ALL_STUDIO_IDS,
  CONTENT_GENRE_CATEGORIES,
  DEFAULT_ENABLED_GENRES,
  DEFAULT_ENABLED_STUDIO_IDS,
  DEFAULT_ENABLED_STREAMING_SERVICE_IDS,
  SEASONAL_THEME_DEFS,
  SPORTS_ADDON_PRESETS,
  STREAMING_SERVICE_CATALOGS,
  STREAMING_SERVICE_REGIONS,
  STUDIO_CATALOGS,
  SUBTITLE_BG_COLOR_PRESETS,
  SUPPORTED_AUDIO_LANGUAGES,
  buildNormandyBackupJson,
  defaultOpacityPctForStyle,
  formatMediaTypeLabel,
  getAddonConfigureUrl,
  getSeasonalThemeForDate,
  optimizeTitle,
  parseNuvioLiveTvBackupJson,
  parseTransferPayload,
  resolvePreferredLanguage,
  resolveSubtitleBgCss,
  resolveSubtitleBgOpacityPct,
  type CardScale,
  type ContentGenreCategory,
  type ControlCenterSectionConfig,
  type DebridProvider,
  type DetectedDebridCredential,
  type HeroSourceMode,
  type HomeLayoutMode,
  type InstalledAddon,
  type M3UPlaylistConfig,
  type PosterDensity,
  type SportsAddonPreset,
  type TransferImportCandidate,
  type VisionProviderMode,
  type WatchHistoryEntry,
} from '@normandy/shared';
import { DEFAULT_BYOK, useAppStore } from '../store/useAppStore';
import {
  DEFAULT_WORKER_BASE,
  autoDetectTransmuxServer,
  fetchAddonManifest,
  fetchRecommendedSportsAddons,
  getDesktopBridgeInfo,
  importFromStremioAccount,
  isWorkerUnconfigured,
  parseM3uPlaylistWithMeta,
  testTmdbByokKey,
  testTransmuxServer,
  testVisionByokKey,
  testWorkerHealth,
  verifyDebridKey,
} from '../lib/api';
import {
  checkForAppUpdate,
  getInstalledAppInfo,
  installAppUpdate,
  openAndroidInstallPermission,
  type AppUpdateCheckResult,
  type InstalledAppInfo,
  type UpdateProgressState,
} from '../lib/appUpdater';
import {
  clearRuntimeSupabase,
  configureRuntimeSupabase,
  getActiveSupabaseConfig,
  onSupabaseConfigChange,
} from '../lib/supabase';
import { DevicePairModal } from '../components/DevicePairModal';
import { TvLoginApproveModal } from '../components/TvLoginApproveModal';
import { CopyProfileAddonsModal } from '../components/CopyProfileAddonsModal';
import { getDeviceLocale } from '../lib/playerBridge';
import {
  findInstalledSportsPreset,
  installSportsAddonPreset,
} from '../lib/sportsAddonPresets';
import {
  NUVIO_DEFAULT_API_URL,
  fetchNuvioProfiles,
  loginToNuvio,
  pullNuvioProfileData,
  type NuvioProfile,
  type NuvioProfileImport,
  type NuvioSession,
} from '../lib/nuvioSync';

type SettingsSection =
  | 'browsing'
  | 'catalogs'
  | 'playlists'
  | 'transfer'
  | 'byok'
  | 'playback'
  | 'subtitles'
  | 'optimization'
  | 'protection'
  | 'sports'
  | 'control_center'
  | 'about';



export const SettingsPage: React.FC = () => {
  const {
    profiles,
    activeProfileId,
    titleOptimizer,
    setTitleOptimizer,
    controlCenter,
    setControlCenter,
    addons,
    setAddons,
    debrid,
    setDebrid,
    playlists,
    setPlaylists,
    epgSources,
    setEpgSources,
    favoriteChannels,
    setFavoriteChannels,
    favoriteLiveGroups,
    setFavoriteLiveGroups,
    hiddenLiveGroups,
    setHiddenLiveGroups,
    followedTeams,
    toggleFollowTeam,
    byoChannels,
    setByoChannels,
    includeFtaFallback,
    setIncludeFtaFallback,
    autoProxyWebStreams,
    setAutoProxyWebStreams,
    appearance,
    setAppearance,
    kidsModeOverride,
    setKidsModeOverride,
    wetubeKidsMode,
    setWetubeKidsMode,
    playback,
    setPlayback,
    subtitleStyle,
    setSubtitleStyle,
    catalogPrefs,
    setCatalogPref,
    setCatalogPrefs,
    customCatalogs,
    addCustomCatalog,
    removeCustomCatalog,
    byok,
    setByok,
    cloudUserId,
    cloudUserEmail,
    cloudSyncStatus,
    cloudSyncError,
    unsyncedLocalAddonsCount,
    pushActiveProfileToCloud,
    pullActiveProfileFromCloud,
    keySyncMode,
    remoteKeyVault,
    vaultUnlocked,
    setKeySyncMode,
    saveKeyVaultToCloud,
    unlockKeyVaultFromCloud,
    mergeImportedAddons,
    updateAddonManifest,
    importWatchHistory,
    importWatchlist,
    setActiveTab,
  } = useAppStore();

  const [section, setSection] = useState<SettingsSection>(() => {
    try {
      const target = window.sessionStorage.getItem('citadel:settings-tab') as SettingsSection | null;
      if (target) {
        window.sessionStorage.removeItem('citadel:settings-tab');
        return target;
      }
    } catch {
      // ignore storage errors
    }
    return 'browsing';
  });
  const [newWord, setNewWord] = useState('');
  const [sampleInput, setSampleInput] = useState('|EN| Channel A | 4K HDR | HEVC | UHD');

  // Addon form
  const [addonUrl, setAddonUrl] = useState('');
  const [addonKind, setAddonKind] = useState<InstalledAddon['kind']>('stremio');
  const [addonMsg, setAddonMsg] = useState<string | null>(null);
  const [addonTestMsg, setAddonTestMsg] = useState<string | null>(null);
  const [addonTestBusy, setAddonTestBusy] = useState(false);

  // Recommended sports add-ons served by the Worker (falls back to shared defaults)
  const [recommendedSportsAddons, setRecommendedSportsAddons] =
    useState<SportsAddonPreset[]>(SPORTS_ADDON_PRESETS);
  const [sportsPresetBusyId, setSportsPresetBusyId] = useState<string | null>(null);
  const [sportsPresetMsg, setSportsPresetMsg] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void fetchRecommendedSportsAddons()
      .then((res) => {
        if (!cancelled && Array.isArray(res.addons) && res.addons.length > 0) {
          setRecommendedSportsAddons(res.addons);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  // Debrid status
  const [debridMsg, setDebridMsg] = useState<string | null>(null);

  // BYOK & Backend state
  const [showSecrets, setShowSecrets] = useState(false);
  const [workerStatusMsg, setWorkerStatusMsg] = useState<string | null>(null);
  const [tmdbStatusMsg, setTmdbStatusMsg] = useState<string | null>(null);
  const [visionTestMsg, setVisionTestMsg] = useState<string | null>(null);
  const [transmuxStatusMsg, setTransmuxStatusMsg] = useState<string | null>(null);
  const [vaultPassphraseInput, setVaultPassphraseInput] = useState('');
  const [vaultOverwriteMode, setVaultOverwriteMode] = useState(false);
  const [vaultBusy, setVaultBusy] = useState(false);
  const [vaultStatusMsg, setVaultStatusMsg] = useState<string | null>(null);
  const [vaultStatusIsError, setVaultStatusIsError] = useState(false);

  // In-app Updater state (About tab)
  const [installedAppInfo, setInstalledAppInfo] = useState<InstalledAppInfo | null>(null);
  const [updateCheckResult, setUpdateCheckResult] = useState<AppUpdateCheckResult | null>(null);
  const [checkingUpdates, setCheckingUpdates] = useState(false);
  const [installingUpdate, setInstallingUpdate] = useState(false);
  const [updateProgress, setUpdateProgress] = useState<UpdateProgressState | null>(null);
  const [updateStatusMsg, setUpdateStatusMsg] = useState<string | null>(null);
  const [updateNeedsPerm, setUpdateNeedsPerm] = useState(false);

  // Runtime Cloud Sync (Supabase) & Device Pairing state
  const [supaConfigInfo, setSupaConfigInfo] = useState(() => getActiveSupabaseConfig());
  const [runtimeSupaUrl, setRuntimeSupaUrl] = useState(() => getActiveSupabaseConfig().url);
  const [runtimeSupaKey, setRuntimeSupaKey] = useState(() => getActiveSupabaseConfig().anonKey);
  const [supaConfigMsg, setSupaConfigMsg] = useState<string | null>(null);
  const [pairModalMode, setPairModalMode] = useState<'show' | 'scan' | null>(null);
  const [approveTvOpen, setApproveTvOpen] = useState(false);
  const [showCopyAddonsModal, setShowCopyAddonsModal] = useState(false);
  const [addonDragIdx, setAddonDragIdx] = useState<number | null>(null);
  const [addonDragOverIdx, setAddonDragOverIdx] = useState<number | null>(null);
  const [copiedAddonUrlId, setCopiedAddonUrlId] = useState<string | null>(null);
  const activeProfile = profiles.find((p) => p.id === activeProfileId) ?? profiles[0];

  const copyAddonManifestUrl = (id: string, url: string) => {
    const finish = () => {
      setCopiedAddonUrlId(id);
      window.setTimeout(() => {
        setCopiedAddonUrlId((cur) => (cur === id ? null : cur));
      }, 2000);
    };
    const fallbackCopy = () => {
      try {
        const ta = document.createElement('textarea');
        ta.value = url;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        ta.style.left = '-9999px';
        document.body.appendChild(ta);
        ta.focus();
        ta.select();
        ta.setSelectionRange(0, url.length);
        document.execCommand('copy');
        document.body.removeChild(ta);
        finish();
      } catch {
        // ignore copy errors
      }
    };
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      void navigator.clipboard.writeText(url).then(finish).catch(fallbackCopy);
    } else {
      fallbackCopy();
    }
  };

  const moveAddon = (fromIdx: number, toIdx: number) => {
    if (
      fromIdx === toIdx ||
      fromIdx < 0 ||
      toIdx < 0 ||
      fromIdx >= addons.length ||
      toIdx >= addons.length
    ) {
      return;
    }
    const next = [...addons];
    const [moved] = next.splice(fromIdx, 1);
    if (!moved) return;
    next.splice(toIdx, 0, moved);
    setAddons(next);
  };
  const [apkQrDataUrl, setApkQrDataUrl] = useState<string>('');

  const LATEST_TV_APK_URL =
    'https://github.com/WhiteBison1111/citadel-tv/releases/download/latest/CitadelTV-android-tv.apk';
  const LATEST_MOBILE_APK_URL =
    'https://github.com/WhiteBison1111/citadel-tv/releases/download/latest/CitadelTV-android-mobile.apk';

  useEffect(() => {
    return onSupabaseConfigChange(() => {
      const cfg = getActiveSupabaseConfig();
      setSupaConfigInfo(cfg);
      setRuntimeSupaUrl(cfg.url);
      setRuntimeSupaKey(cfg.anonKey);
    });
  }, []);

  useEffect(() => {
    if (section !== 'about') return;
    let cancelled = false;
    void QRCode.toDataURL(LATEST_TV_APK_URL, {
      width: 180,
      margin: 2,
      errorCorrectionLevel: 'M',
      color: { dark: '#09090b', light: '#ffffff' },
    })
      .then((url) => {
        if (!cancelled) setApkQrDataUrl(url);
      })
      .catch(() => {
        if (!cancelled) setApkQrDataUrl('');
      });
    return () => {
      cancelled = true;
    };
  }, [section]);

  useEffect(() => {
    if (section !== 'about') return;
    let cancelled = false;
    void getInstalledAppInfo().then((info) => {
      if (!cancelled) setInstalledAppInfo(info);
    });
    return () => {
      cancelled = true;
    };
  }, [section]);

  // Catalog Manager form
  const [newCatName, setNewCatName] = useState('');
  const [newCatManifest, setNewCatManifest] = useState('https://v3-cinemeta.strem.io/manifest.json');
  const [newCatType, setNewCatType] = useState<'movie' | 'series'>('movie');
  const [newCatId, setNewCatId] = useState('top');
  const [catStatusMsg, setCatStatusMsg] = useState<string | null>(null);

  // Playlist / Xtream form
  const [plName, setPlName] = useState('');
  const [epgName, setEpgName] = useState('');
  const [epgUrl, setEpgUrl] = useState('');
  const [epgMsg, setEpgMsg] = useState<string | null>(null);
  const [plKind, setPlKind] = useState<'m3u' | 'xtream'>('m3u');
  const [plUrl, setPlUrl] = useState('');
  const [xtServer, setXtServer] = useState('');
  const [xtUser, setXtUser] = useState('');
  const [xtPass, setXtPass] = useState('');
  const [plMsg, setPlMsg] = useState<string | null>(null);

  // Transfer & Import state
  const [stremioEmail, setStremioEmail] = useState('');
  const [stremioPassword, setStremioPassword] = useState('');
  const [stremioAuthKey, setStremioAuthKey] = useState('');
  const [transferPaste, setTransferPaste] = useState('');
  const [transferCandidates, setTransferCandidates] = useState<TransferImportCandidate[]>([]);
  const [selectedCandidateUrls, setSelectedCandidateUrls] = useState<Set<string>>(new Set());
  const [parsedWatchHistory, setParsedWatchHistory] = useState<WatchHistoryEntry[]>([]);
  const [optInWatchHistory, setOptInWatchHistory] = useState(true);
  const [detectedDebrid, setDetectedDebrid] = useState<DetectedDebridCredential | null>(null);
  const [optInDebrid, setOptInDebrid] = useState(false);
  const [importCompleted, setImportCompleted] = useState(false);
  const [transferStatus, setTransferStatus] = useState<string | null>(null);
  const [transferLoading, setTransferLoading] = useState(false);

  // Nuvio account import state (session lives in memory only)
  const [nuvioEmail, setNuvioEmail] = useState('');
  const [nuvioPassword, setNuvioPassword] = useState('');
  const [nuvioShowAdvanced, setNuvioShowAdvanced] = useState(false);
  const [nuvioApiUrl, setNuvioApiUrl] = useState('');
  const [nuvioAnonKey, setNuvioAnonKey] = useState('');
  const [nuvioSession, setNuvioSession] = useState<NuvioSession | null>(null);
  const [nuvioProfiles, setNuvioProfiles] = useState<NuvioProfile[]>([]);
  const [nuvioImport, setNuvioImport] = useState<NuvioProfileImport | null>(null);
  const [optInNuvioWatchlist, setOptInNuvioWatchlist] = useState(true);
  const [optInNuvioCatalogs, setOptInNuvioCatalogs] = useState(true);
  const [optInNuvioSettings, setOptInNuvioSettings] = useState(true);

  // NuvioPlusIPTV Live TV backup importer state
  const [liveTvBackupPaste, setLiveTvBackupPaste] = useState('');
  const [liveTvBackupStatus, setLiveTvBackupStatus] = useState<string | null>(null);

  // Control Center manage modal
  const [managingCc, setManagingCc] = useState<{
    group: 'liveTv' | 'movies' | 'series';
    groupLabel: string;
    target: 'Categories' | 'Items' | 'My Collection';
  } | null>(null);

  const previewResult = optimizeTitle(sampleInput, titleOptimizer);

  const handleAddWord = (e: React.FormEvent) => {
    e.preventDefault();
    const w = newWord.trim();
    if (!w) return;
    if (!titleOptimizer.removeWords.some((x) => x.toLowerCase() === w.toLowerCase())) {
      setTitleOptimizer({
        ...titleOptimizer,
        removeWords: [...titleOptimizer.removeWords, w],
      });
    }
    setNewWord('');
  };

  const handleRemoveWord = (word: string) => {
    setTitleOptimizer({
      ...titleOptimizer,
      removeWords: titleOptimizer.removeWords.filter((w) => w !== word),
    });
  };

  const handleTestAddonManifest = async () => {
    const url = addonUrl.trim();
    if (!url) {
      setAddonTestMsg('Enter a manifest URL first.');
      return;
    }
    setAddonTestBusy(true);
    setAddonTestMsg('Fetching manifest...');
    try {
      const manifest = await fetchAddonManifest(url);
      const catalogs = Array.isArray(manifest.catalogs)
        ? manifest.catalogs.map((c) => `${c.type}:${c.id}`).join(', ')
        : '';
      const resources = Array.isArray(manifest.resources)
        ? manifest.resources
            .map((r) => (typeof r === 'string' ? r : r.name))
            .join(', ')
        : '';
      setAddonTestMsg(
        `OK — ${manifest.name ?? 'Unnamed'} v${manifest.version ?? '?'} · resources: ${resources || 'none'} · catalogs: ${catalogs || 'none'}`,
      );
    } catch (err) {
      setAddonTestMsg(`Failed: ${err instanceof Error ? err.message : 'unknown error'}`);
    } finally {
      setAddonTestBusy(false);
    }
  };

  const handleInstallAddon = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!addonUrl.trim()) return;
    setAddonMsg('Loading manifest...');
    try {
      const manifest = await fetchAddonManifest(addonUrl.trim());
      const entry: InstalledAddon = {
        id: manifest.id,
        name: manifest.name,
        manifestUrl: addonUrl.trim(),
        enabled: true,
        kind: addonKind,
        manifest,
      };
      setAddons([...addons.filter((a) => a.id !== entry.id), entry]);
      setAddonUrl('');
      setAddonMsg(`Installed ${manifest.name} v${manifest.version}`);
    } catch {
      const fallbackEntry: InstalledAddon = {
        id: `custom-${Date.now()}`,
        name: new URL(addonUrl.trim()).hostname,
        manifestUrl: addonUrl.trim(),
        enabled: true,
        kind: addonKind,
      };
      setAddons([...addons, fallbackEntry]);
      setAddonUrl('');
      setAddonMsg('Saved addon manifest URL.');
    }
  };

  const handleInstallSportsPreset = async (preset: SportsAddonPreset) => {
    setSportsPresetBusyId(preset.id);
    setSportsPresetMsg(`Installing ${preset.name}...`);
    const { nextAddons, entry, fetchedManifest } = await installSportsAddonPreset(preset, addons);
    setAddons(nextAddons);
    setSportsPresetBusyId(null);
    setSportsPresetMsg(
      fetchedManifest
        ? `${entry.name} installed and enabled. Open the Sports tab to scan its catalogs.`
        : `${entry.name} saved with its manifest URL. Open the Sports tab to scan its catalogs.`,
    );
  };

  const handleVerifyDebrid = async () => {
    if (!debrid.apiKey.trim()) return;
    setDebridMsg('Verifying...');
    try {
      const res = await verifyDebridKey(debrid.provider, debrid.apiKey);
      if (res.valid) {
        setDebrid({ ...debrid, enabled: true, username: res.username, expiresAt: res.expiresAt });
        setDebridMsg(`Connected as ${res.username ?? 'Premium User'}`);
      } else {
        setDebridMsg(res.error ?? 'Invalid token');
      }
    } catch {
      setDebrid({ ...debrid, enabled: true });
      setDebridMsg('Saved key (start Worker to verify live).');
    }
  };

  const handleAddPlaylist = async (e: React.FormEvent) => {
    e.preventDefault();
    const pl: M3UPlaylistConfig = {
      id: `pl-${Date.now()}`,
      name: plName.trim() || (plKind === 'xtream' ? 'Xtream Playlist' : 'M3U Playlist'),
      kind: plKind,
      url: plUrl.trim(),
      xtreamServer: xtServer.trim() || undefined,
      xtreamUsername: xtUser.trim() || undefined,
      xtreamPassword: xtPass.trim() || undefined,
      enabled: true,
      priority: 'byo',
    };
    setPlaylists([...playlists, pl]);
    setPlName('');
    setPlUrl('');
    setPlMsg('Importing channels...');
    try {
      const { channels, embeddedEpgUrls } = await parseM3uPlaylistWithMeta(pl, titleOptimizer);
      setByoChannels([...byoChannels, ...channels]);
      let addedEpgs = 0;
      if (embeddedEpgUrls.length > 0) {
        const existingEpg = new Set(epgSources.map((s) => s.url.trim().toLowerCase()));
        const nextEpgs = [...epgSources];
        for (const u of embeddedEpgUrls) {
          if (existingEpg.has(u.trim().toLowerCase())) continue;
          existingEpg.add(u.trim().toLowerCase());
          nextEpgs.push({
            id: `epg-${Date.now()}-${addedEpgs}`,
            name: `${pl.name} Guide`,
            url: u,
            enabled: true,
          });
          addedEpgs++;
        }
        if (addedEpgs > 0) setEpgSources(nextEpgs);
      }
      setPlMsg(
        `Imported ${channels.length} channels from ${pl.name}${
          addedEpgs > 0 ? ` + ${addedEpgs} embedded EPG source(s)` : ''
        }.`,
      );
    } catch {
      setPlMsg('Playlist saved (channels will load once Worker proxy is active).');
    }
  };

  const handleAddEpgSource = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanedUrl = epgUrl.trim();
    if (!/^https?:\/\//i.test(cleanedUrl)) {
      setEpgMsg('Enter a valid http(s) XMLTV or .xml.gz URL.');
      return;
    }
    if (epgSources.some((s) => s.url.trim().toLowerCase() === cleanedUrl.toLowerCase())) {
      setEpgMsg('That EPG URL is already added.');
      return;
    }
    setEpgSources([
      ...epgSources,
      {
        id: `epg-${Date.now()}`,
        name: epgName.trim() || 'XMLTV Guide',
        url: cleanedUrl,
        enabled: true,
      },
    ]);
    setEpgName('');
    setEpgUrl('');
    setEpgMsg('EPG source added. Open Live TV to load guide listings.');
  };

  const handleStremioAccountFetch = async (e: React.FormEvent) => {
    e.preventDefault();
    setTransferLoading(true);
    setTransferStatus('Connecting to Stremio via Worker...');
    try {
      const found = await importFromStremioAccount({
        email: stremioEmail || undefined,
        password: stremioPassword || undefined,
        authKey: stremioAuthKey || undefined,
      });
      setTransferCandidates(found);
      setSelectedCandidateUrls(new Set(found.map((f) => f.manifestUrl)));
      setTransferStatus(
        found.length > 0
          ? `Found ${found.length} addon(s) on your Stremio account. Review and click Import Selected.`
          : 'Connected, but no addons were returned.',
      );
      setStremioPassword('');
    } catch {
      setTransferStatus(
        'Could not reach Worker (/api/transfer/stremio). Start Worker with `npm run dev:worker`, or paste your Stremio/Nuvio JSON or manifest URLs below.',
      );
    } finally {
      setTransferLoading(false);
    }
  };

  const handleNuvioLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!nuvioEmail.trim() || !nuvioPassword) {
      setTransferStatus('Enter your Nuvio email and password.');
      return;
    }
    setTransferLoading(true);
    setTransferStatus('Signing in to Nuvio...');
    setNuvioImport(null);
    try {
      const session = await loginToNuvio(nuvioEmail, nuvioPassword, {
        apiUrl: nuvioApiUrl || undefined,
        anonKey: nuvioAnonKey || undefined,
      });
      setNuvioPassword('');
      setNuvioSession(session);
      const profiles = await fetchNuvioProfiles(session);
      setNuvioProfiles(profiles);
      if (profiles.length === 1) {
        await handleNuvioPullProfile(profiles[0], session);
      } else {
        setTransferStatus(
          `Signed in as ${session.email ?? 'Nuvio user'}. Choose which Nuvio profile to import.`,
        );
      }
    } catch (err) {
      setTransferStatus(err instanceof Error ? err.message : 'Nuvio sign-in failed.');
    } finally {
      setTransferLoading(false);
    }
  };

  const handleNuvioPullProfile = async (profile: NuvioProfile, sessionArg?: NuvioSession) => {
    const session = sessionArg ?? nuvioSession;
    if (!session) return;
    setTransferLoading(true);
    setTransferStatus(`Pulling addons, library, progress & catalogs for "${profile.name}"...`);
    try {
      const data = await pullNuvioProfileData(session, profile);
      setNuvioImport(data);
      setTransferCandidates(data.addons);
      setSelectedCandidateUrls(new Set(data.addons.map((a) => a.manifestUrl)));
      setParsedWatchHistory(data.watchHistory);
      setOptInWatchHistory(data.watchHistory.length > 0);
      setDetectedDebrid(data.detectedDebrid ?? null);
      setOptInDebrid(false);
      setOptInNuvioWatchlist(data.watchlist.length > 0);
      setOptInNuvioCatalogs(data.catalogPrefs.length > 0);
      setOptInNuvioSettings(true);
      setImportCompleted(false);
      setTransferStatus(
        `Nuvio "${profile.name}": ${data.addons.length} addon(s), ${data.watchlist.length} library item(s), ` +
          `${data.watchHistory.length} Continue Watching item(s), ${data.catalogPrefs.length} catalog pref(s)` +
          `${data.warnings.length ? ` (${data.warnings.join(' ')})` : ''}. Review below and click Import Selected.`,
      );
    } catch (err) {
      setTransferStatus(err instanceof Error ? err.message : 'Could not read Nuvio profile data.');
    } finally {
      setTransferLoading(false);
    }
  };

  const handleNuvioSignOut = () => {
    setNuvioSession(null);
    setNuvioProfiles([]);
    setNuvioImport(null);
    setTransferStatus('Signed out of Nuvio. Nothing from your Nuvio session was stored.');
  };

  const handleParseBulkInput = (rawText: string) => {
    const parsed = parseTransferPayload(rawText);
    setTransferCandidates(parsed.candidates);
    setSelectedCandidateUrls(new Set(parsed.candidates.map((c) => c.manifestUrl)));
    setParsedWatchHistory(parsed.watchHistory ?? []);
    setOptInWatchHistory((parsed.watchHistory?.length ?? 0) > 0);
    setDetectedDebrid(parsed.detectedDebrid ?? null);
    setOptInDebrid(false);
    setImportCompleted(false);
    if (parsed.titleOptimizer) setTitleOptimizer(parsed.titleOptimizer);
    if (parsed.appearance) setAppearance(parsed.appearance);
    if (parsed.playback) setPlayback(parsed.playback);
    if (parsed.subtitleStyle) setSubtitleStyle(parsed.subtitleStyle);

    const extras: string[] = [];
    if (parsed.watchHistory?.length) extras.push(`${parsed.watchHistory.length} watch history items`);
    if (parsed.detectedDebrid) extras.push(`${parsed.detectedDebrid.provider} key`);
    if (parsed.catalogPrefs?.length) extras.push(`${parsed.catalogPrefs.length} catalog prefs`);

    const liveTvParsed = parseNuvioLiveTvBackupJson(rawText);
    if (liveTvParsed.playlists.length > 0 || liveTvParsed.followedTeams.length > 0) {
      setLiveTvBackupPaste(rawText);
      const liveExtras: string[] = [];
      if (liveTvParsed.playlists.length > 0) {
        liveExtras.push(`${liveTvParsed.playlists.length} Live TV playlist(s)`);
      }
      if (liveTvParsed.followedTeams.length > 0) {
        liveExtras.push(`${liveTvParsed.followedTeams.length} followed team(s)`);
      }
      extras.push(...liveExtras);
      setLiveTvBackupStatus(
        `Detected ${liveExtras.join(' and ')} — click "Import Live TV Playlists & Teams" below to merge them.`,
      );
    }

    setTransferStatus(
      parsed.candidates.length > 0 || extras.length > 0
        ? `Detected ${parsed.candidates.length} unique addon manifest(s)${extras.length ? ` + ${extras.join(', ')}` : ''}.`
        : 'No valid manifest URLs or Stremio/Nuvio JSON detected.',
    );
  };

  const handleImportLiveTvBackup = (rawText: string) => {
    const parsed = parseNuvioLiveTvBackupJson(rawText);
    if (
      parsed.playlists.length === 0 &&
      parsed.epgSources.length === 0 &&
      parsed.favoriteChannels.length === 0 &&
      parsed.favoriteGroups.length === 0 &&
      parsed.hiddenGroups.length === 0 &&
      parsed.followedTeams.length === 0
    ) {
      setLiveTvBackupStatus(
        'No M3U/Xtream playlists, EPG sources, favorites, or followed teams found. Choose your Nuvio Live TV backup.json file or paste its contents.',
      );
      return;
    }

    const existingUrls = new Set(playlists.map((p) => p.url.trim().toLowerCase()));
    const newPlaylists = parsed.playlists.filter(
      (p) => !existingUrls.has(p.url.trim().toLowerCase()),
    );
    if (newPlaylists.length > 0) {
      setPlaylists([...playlists, ...newPlaylists]);
    }

    const existingEpgUrls = new Set(epgSources.map((s) => s.url.trim().toLowerCase()));
    const newEpgs = parsed.epgSources.filter(
      (s) => !existingEpgUrls.has(s.url.trim().toLowerCase()),
    );
    if (newEpgs.length > 0) {
      setEpgSources([...epgSources, ...newEpgs]);
    }

    let addedFavChannels = 0;
    if (parsed.favoriteChannels.length > 0) {
      const merged = new Set(favoriteChannels.map((c) => c.toLowerCase()));
      const nextFavs = [...favoriteChannels];
      for (const ch of parsed.favoriteChannels) {
        const key = ch.trim().toLowerCase();
        if (!key || merged.has(key)) continue;
        merged.add(key);
        nextFavs.push(key);
        addedFavChannels++;
      }
      if (addedFavChannels > 0) setFavoriteChannels(nextFavs);
    }

    let addedFavGroups = 0;
    if (parsed.favoriteGroups.length > 0) {
      const merged = new Set(favoriteLiveGroups.map((g) => g.toLowerCase()));
      const nextGroups = [...favoriteLiveGroups];
      for (const g of parsed.favoriteGroups) {
        const key = g.trim().toLowerCase();
        if (!key || merged.has(key)) continue;
        merged.add(key);
        nextGroups.push(g.trim());
        addedFavGroups++;
      }
      if (addedFavGroups > 0) setFavoriteLiveGroups(nextGroups);
    }

    let addedHiddenGroups = 0;
    if (parsed.hiddenGroups.length > 0) {
      const merged = new Set(hiddenLiveGroups.map((g) => g.toLowerCase()));
      const nextHidden = [...hiddenLiveGroups];
      for (const g of parsed.hiddenGroups) {
        const key = g.trim().toLowerCase();
        if (!key || merged.has(key)) continue;
        merged.add(key);
        nextHidden.push(g.trim());
        addedHiddenGroups++;
      }
      if (addedHiddenGroups > 0) setHiddenLiveGroups(nextHidden);
    }

    const existingTeams = new Set(followedTeams.map((t) => t.trim().toLowerCase()));
    let addedTeams = 0;
    for (const team of parsed.followedTeams) {
      const key = team.trim().toLowerCase();
      if (!existingTeams.has(key)) {
        existingTeams.add(key);
        toggleFollowTeam(team);
        addedTeams++;
      }
    }

    const sourceLabel = parsed.device ? ` from ${parsed.device}` : '';
    const parts = [`${newPlaylists.length} playlist(s)`];
    if (newEpgs.length > 0) parts.push(`${newEpgs.length} EPG source(s)`);
    if (addedFavChannels > 0) parts.push(`${addedFavChannels} favorite channel(s)`);
    if (addedFavGroups > 0) parts.push(`${addedFavGroups} favorite group(s)`);
    if (addedHiddenGroups > 0) parts.push(`${addedHiddenGroups} hidden group(s)`);
    if (addedTeams > 0) parts.push(`${addedTeams} followed team(s)`);
    setLiveTvBackupStatus(`Imported ${parts.join(', ')}${sourceLabel}.`);
  };

  const handleUploadLiveTvBackupFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    setLiveTvBackupPaste(text);
    handleImportLiveTvBackup(text);
    e.target.value = '';
  };

  const handleUploadBackupFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    setTransferPaste(text);
    handleParseBulkInput(text);
  };

  const handleImportSelectedCandidates = async () => {
    const chosen = transferCandidates.filter((c) => selectedCandidateUrls.has(c.manifestUrl));
    const addedCount = mergeImportedAddons(chosen);

    const nuvioExtras: string[] = [];
    if (nuvioImport) {
      if (optInNuvioWatchlist && nuvioImport.watchlist.length > 0) {
        const n = importWatchlist(nuvioImport.watchlist);
        nuvioExtras.push(`${n} watchlist item(s)`);
      }
      if (optInNuvioCatalogs && nuvioImport.catalogPrefs.length > 0) {
        const nextPrefs = { ...useAppStore.getState().catalogPrefs };
        for (const p of nuvioImport.catalogPrefs) {
          nextPrefs[p.key] = { enabled: p.enabled, order: p.order, customTitle: p.customTitle };
        }
        setCatalogPrefs(nextPrefs);
        nuvioExtras.push(`${nuvioImport.catalogPrefs.length} catalog pref(s)`);
      }
      if (optInNuvioSettings) {
        const s = nuvioImport.settings;
        const nextPlayback = { ...useAppStore.getState().playback };
        let changed = false;
        if (typeof s.autoPlayNext === 'boolean') {
          nextPlayback.autoPlayNextEpisode = s.autoPlayNext;
          changed = true;
        }
        if (s.audioLanguage) {
          const lang = resolvePreferredLanguage(s.audioLanguage);
          if ((SUPPORTED_AUDIO_LANGUAGES as readonly string[]).includes(lang)) {
            nextPlayback.preferredAudioLang = lang;
            changed = true;
          }
        }
        if (changed) {
          setPlayback(nextPlayback);
          nuvioExtras.push('playback settings');
        }
      }
    }

    let historyImported = 0;
    if (optInWatchHistory && parsedWatchHistory.length > 0) {
      historyImported = importWatchHistory(parsedWatchHistory);
    }

    if (optInDebrid && detectedDebrid) {
      setDebrid({
        provider: detectedDebrid.provider,
        apiKey: detectedDebrid.apiKey,
        enabled: true,
      });
    }

    setTransferLoading(true);
    setTransferStatus(`Imported ${addedCount} addon(s). Hydrating manifests from Worker...`);
    let hydrated = 0;
    const latestAddons = useAppStore.getState().addons;
    await Promise.allSettled(
      latestAddons
        .filter((a) => a.enabled && chosen.some((c) => c.manifestUrl === a.manifestUrl))
        .map(async (addon) => {
          const manifest = await fetchAddonManifest(addon.manifestUrl);
          updateAddonManifest(addon.id, manifest);
          hydrated++;
        }),
    );

    setTransferLoading(false);
    setImportCompleted(true);
    setTransferStatus(
      `Done! Imported ${addedCount} new addon(s) (${hydrated} manifest(s) hydrated)${
        historyImported > 0 ? `, ${historyImported} watch history items` : ''
      }${optInDebrid && detectedDebrid ? `, and ${detectedDebrid.provider} key` : ''}${
        nuvioExtras.length ? ` + ${nuvioExtras.join(', ')}` : ''
      }.`,
    );
  };

  const handleRefreshAllManifests = async () => {
    setAddonMsg('Checking updates for enabled addons...');
    let ok = 0;
    let updated = 0;
    await Promise.allSettled(
      addons
        .filter((a) => a.enabled && a.manifestUrl)
        .map(async (a) => {
          const prevVersion = a.manifest?.version;
          const manifest = await fetchAddonManifest(a.manifestUrl);
          updateAddonManifest(a.id, manifest);
          ok++;
          if (prevVersion && manifest.version && prevVersion !== manifest.version) updated++;
        }),
    );
    setAddonMsg(
      updated > 0
        ? `Refreshed ${ok} addon(s) · ${updated} updated to a new version.`
        : `All ${ok} enabled addon(s) are up to date (auto-checks every 6h).`,
    );
  };

  const handleExportBackup = () => {
    const json = buildNormandyBackupJson({
      addons,
      titleOptimizer,
      appearance,
      playback,
      subtitleStyle,
    });
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `citadel-tv-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const moveHomeSection = (idx: number, dir: -1 | 1) => {
    const base = appearance.homeSectionOrder ?? ['hero', 'continue_watching'];
    const next = [...base];
    const target = idx + dir;
    if (target < 0 || target >= next.length) return;
    [next[idx], next[target]] = [next[target], next[idx]];
    setAppearance({ ...appearance, homeSectionOrder: next });
  };

  // Discover all catalogs across enabled addons + custom catalogs
  const discoveredCatalogs = React.useMemo(() => {
    const list: Array<{
      key: string;
      name: string;
      source: string;
      type: 'movie' | 'series';
      catalogId: string;
      customId?: string;
    }> = [];
    for (const addon of addons) {
      if (!addon.enabled) continue;
      for (const cat of addon.manifest?.catalogs ?? []) {
        if (cat.type !== 'movie' && cat.type !== 'series') continue;
        if (cat.extra?.some((e) => e.name === 'search' && e.isRequired)) continue;
        const key = `${addon.manifestUrl}:${cat.type}:${cat.id}`;
        list.push({
          key,
          name:
            catalogPrefs[key]?.customTitle ||
            (cat.name
              ? `${cat.name} (${cat.type === 'series' ? 'Series' : 'Movies'})`
              : `${addon.name} · ${cat.id}`),
          source: addon.name,
          type: cat.type,
          catalogId: cat.id,
        });
      }
    }
    for (const cc of customCatalogs) {
      const key = `${cc.manifestUrl}:${cc.type}:${cc.catalogId}`;
      list.push({
        key,
        name: catalogPrefs[key]?.customTitle || cc.name,
        source: 'Custom Catalog',
        type: cc.type,
        catalogId: cc.catalogId,
        customId: cc.id,
      });
    }
    return list.sort((a, b) => {
      const aEnabled = catalogPrefs[a.key]?.enabled !== false;
      const bEnabled = catalogPrefs[b.key]?.enabled !== false;
      if (aEnabled !== bEnabled) return aEnabled ? -1 : 1;
      return (catalogPrefs[a.key]?.order ?? 999) - (catalogPrefs[b.key]?.order ?? 999);
    });
  }, [addons, customCatalogs, catalogPrefs]);

  const enabledStreamingServiceSet = React.useMemo(
    () => new Set(appearance.enabledStreamingServices ?? DEFAULT_ENABLED_STREAMING_SERVICE_IDS),
    [appearance.enabledStreamingServices],
  );

  const orderedStreamingServices = React.useMemo(() => {
    const saved = appearance.streamingServiceOrder ?? [];
    const all = STREAMING_SERVICE_CATALOGS;
    const seen = new Set<string>();
    const ordered: typeof all = [];
    for (const id of saved) {
      const svc = all.find((s) => s.id === id);
      if (svc && !seen.has(id)) {
        seen.add(id);
        ordered.push(svc);
      }
    }
    for (const svc of all) {
      if (!seen.has(svc.id)) ordered.push(svc);
    }
    const shown = ordered.filter((s) => enabledStreamingServiceSet.has(s.id));
    const hidden = ordered.filter((s) => !enabledStreamingServiceSet.has(s.id));
    return [...shown, ...hidden];
  }, [appearance.streamingServiceOrder, enabledStreamingServiceSet]);

  const toggleStreamingService = (id: string) => {
    const nextEnabled = new Set(enabledStreamingServiceSet);
    const willEnable = !nextEnabled.has(id);
    if (willEnable) nextEnabled.add(id);
    else nextEnabled.delete(id);

    const others = orderedStreamingServices.filter((s) => s.id !== id);
    const target = orderedStreamingServices.find((s) => s.id === id);
    const shown = others.filter((s) => nextEnabled.has(s.id));
    const hidden = others.filter((s) => !nextEnabled.has(s.id));
    const reordered = target
      ? willEnable
        ? [...shown, target, ...hidden]
        : [...shown, ...hidden, target]
      : [...shown, ...hidden];

    setAppearance({
      ...appearance,
      enabledStreamingServices: Array.from(nextEnabled),
      streamingServiceOrder: reordered.map((s) => s.id),
    });
  };

  const alwaysOpenStreamingSet = new Set(appearance.alwaysOpenStreamingServices ?? []);
  const toggleAlwaysOpenStreaming = (id: string) => {
    const next = new Set(alwaysOpenStreamingSet);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setAppearance({ ...appearance, alwaysOpenStreamingServices: Array.from(next) });
  };

  const alwaysOpenStudioSet = new Set(appearance.alwaysOpenStudios ?? []);
  const toggleAlwaysOpenStudio = (id: string) => {
    const next = new Set(alwaysOpenStudioSet);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setAppearance({ ...appearance, alwaysOpenStudios: Array.from(next) });
  };

  const moveStreamingService = (idx: number, dir: -1 | 1) => {
    const target = idx + dir;
    if (target < 0 || target >= orderedStreamingServices.length) return;
    const current = orderedStreamingServices[idx];
    const swap = orderedStreamingServices[target];
    if (!current || !swap) return;
    if (enabledStreamingServiceSet.has(current.id) !== enabledStreamingServiceSet.has(swap.id)) {
      return;
    }
    const next = [...orderedStreamingServices];
    next[idx] = swap;
    next[target] = current;
    setAppearance({
      ...appearance,
      streamingServiceOrder: next.map((s) => s.id),
    });
  };

  const moveStreamingServiceToFront = (idx: number) => {
    if (idx <= 0) return;
    const picked = orderedStreamingServices[idx];
    if (!picked || !enabledStreamingServiceSet.has(picked.id)) return;
    const next = [...orderedStreamingServices];
    next.splice(idx, 1);
    next.unshift(picked);
    setAppearance({
      ...appearance,
      streamingServiceOrder: next.map((s) => s.id),
    });
  };

  const enabledStudioSet = React.useMemo(
    () => new Set(appearance.enabledStudios ?? DEFAULT_ENABLED_STUDIO_IDS),
    [appearance.enabledStudios],
  );

  const orderedStudios = React.useMemo(() => {
    const saved = appearance.studioOrder ?? [];
    const all = STUDIO_CATALOGS;
    const seen = new Set<string>();
    const ordered: typeof all = [];
    for (const id of saved) {
      const studio = all.find((s) => s.id === id);
      if (studio && !seen.has(id)) {
        seen.add(id);
        ordered.push(studio);
      }
    }
    for (const studio of all) {
      if (!seen.has(studio.id)) ordered.push(studio);
    }
    const shown = ordered.filter((s) => enabledStudioSet.has(s.id));
    const hidden = ordered.filter((s) => !enabledStudioSet.has(s.id));
    return [...shown, ...hidden];
  }, [appearance.studioOrder, enabledStudioSet]);

  const toggleStudio = (id: string) => {
    const nextEnabled = new Set(enabledStudioSet);
    const willEnable = !nextEnabled.has(id);
    if (willEnable) nextEnabled.add(id);
    else nextEnabled.delete(id);

    const others = orderedStudios.filter((s) => s.id !== id);
    const target = orderedStudios.find((s) => s.id === id);
    const shown = others.filter((s) => nextEnabled.has(s.id));
    const hidden = others.filter((s) => !nextEnabled.has(s.id));
    const reordered = target
      ? willEnable
        ? [...shown, target, ...hidden]
        : [...shown, ...hidden, target]
      : [...shown, ...hidden];

    setAppearance({
      ...appearance,
      enabledStudios: Array.from(nextEnabled),
      studioOrder: reordered.map((s) => s.id),
    });
  };

  const moveStudio = (idx: number, dir: -1 | 1) => {
    const target = idx + dir;
    if (target < 0 || target >= orderedStudios.length) return;
    const current = orderedStudios[idx];
    const swap = orderedStudios[target];
    if (!current || !swap) return;
    if (enabledStudioSet.has(current.id) !== enabledStudioSet.has(swap.id)) return;
    const next = [...orderedStudios];
    next[idx] = swap;
    next[target] = current;
    setAppearance({ ...appearance, studioOrder: next.map((s) => s.id) });
  };

  const moveStudioToFront = (idx: number) => {
    if (idx <= 0) return;
    const picked = orderedStudios[idx];
    if (!picked || !enabledStudioSet.has(picked.id)) return;
    const next = [...orderedStudios];
    next.splice(idx, 1);
    next.unshift(picked);
    setAppearance({ ...appearance, studioOrder: next.map((s) => s.id) });
  };

  const moveCatalogOrder = (idx: number, dir: -1 | 1) => {
    const target = idx + dir;
    if (target < 0 || target >= discoveredCatalogs.length) return;
    const current = discoveredCatalogs[idx];
    const swap = discoveredCatalogs[target];
    if (!current || !swap) return;
    const currentEnabled = catalogPrefs[current.key]?.enabled !== false;
    const swapEnabled = catalogPrefs[swap.key]?.enabled !== false;
    if (currentEnabled !== swapEnabled) return;
    const reordered = [...discoveredCatalogs];
    [reordered[idx], reordered[target]] = [reordered[target], reordered[idx]];
    const nextPrefs = { ...catalogPrefs };
    reordered.forEach((item, pos) => {
      const prev = nextPrefs[item.key];
      nextPrefs[item.key] = {
        enabled: prev?.enabled !== false,
        order: pos,
        customTitle: prev?.customTitle,
      };
    });
    setCatalogPrefs(nextPrefs);
  };

  const toggleCatalogVisibility = (key: string) => {
    const prevEnabled = catalogPrefs[key]?.enabled !== false;
    const nextEnabled = !prevEnabled;
    const others = discoveredCatalogs.filter((item) => item.key !== key);
    const target = discoveredCatalogs.find((item) => item.key === key);
    const shown = others.filter((item) => catalogPrefs[item.key]?.enabled !== false);
    const hidden = others.filter((item) => catalogPrefs[item.key]?.enabled === false);
    const reordered = target
      ? nextEnabled
        ? [...shown, target, ...hidden]
        : [...shown, ...hidden, target]
      : [...shown, ...hidden];
    const nextPrefs = { ...catalogPrefs };
    reordered.forEach((item, pos) => {
      const prev = nextPrefs[item.key];
      nextPrefs[item.key] = {
        enabled: item.key === key ? nextEnabled : prev?.enabled !== false,
        order: pos,
        customTitle: prev?.customTitle,
      };
    });
    setCatalogPrefs(nextPrefs);
  };

  const toggleCcItem = (
    group: 'liveTv' | 'movies' | 'series',
    field: keyof ControlCenterSectionConfig,
    value: string,
  ) => {
    const current = controlCenter[group];
    const list = current[field];
    const updated = list.includes(value)
      ? list.filter((x) => x !== value)
      : [...list, value];
    setControlCenter({
      ...controlCenter,
      [group]: { ...current, [field]: updated },
    });
  };

  // Hybrid Nuvio + Mtivi Sidebar (Strictly NO Recording & Downloads)
  const navItems: Array<{ id: SettingsSection; label: string; icon: React.ReactNode }> = [
    { id: 'browsing', label: 'Browsing & Appearance', icon: <LayoutGrid className="h-4 w-4" /> },
    { id: 'catalogs', label: 'Catalogs & Layout', icon: <Sliders className="h-4 w-4" /> },
    { id: 'playlists', label: 'Playlists & Add-ons', icon: <ListVideo className="h-4 w-4" /> },
    { id: 'transfer', label: 'Transfer & Import', icon: <ArrowLeftRight className="h-4 w-4" /> },
    { id: 'byok', label: 'API Keys & Backend', icon: <KeyRound className="h-4 w-4" /> },
    { id: 'playback', label: 'Playback', icon: <PlayCircle className="h-4 w-4" /> },
    { id: 'subtitles', label: 'Subtitles', icon: <Subtitles className="h-4 w-4" /> },
    { id: 'optimization', label: 'Optimization', icon: <Sparkles className="h-4 w-4" /> },
    { id: 'protection', label: 'Protection', icon: <Shield className="h-4 w-4" /> },
    { id: 'sports', label: 'Sports', icon: <Trophy className="h-4 w-4" /> },
    { id: 'control_center', label: 'Control Center', icon: <Sliders className="h-4 w-4" /> },
    { id: 'about', label: 'About', icon: <Info className="h-4 w-4" /> },
  ];

  return (
    <div className="flex w-full flex-col gap-5 px-4 pb-16 pt-2 md:flex-row md:px-5 lg:gap-6 lg:px-6">
      <aside data-tv-col="true" className="tv-panel h-fit w-full shrink-0 rounded-3xl p-2.5 md:sticky md:top-16 md:max-h-[calc(100vh-5rem)] md:w-56 md:self-start md:overflow-y-auto md:p-3">
        <div className="flex gap-1 overflow-x-auto pb-1 md:flex-col md:overflow-x-visible md:pb-0">
          {navItems.map((item) => (
            <button
              key={item.id}
              data-focusable="true"
              onClick={() => setSection(item.id)}
              className={`flex shrink-0 items-center gap-2.5 whitespace-nowrap rounded-2xl px-3.5 py-2.5 text-left text-xs font-semibold transition md:w-full ${
                section === item.id
                  ? 'bg-white/15 text-white'
                  : 'text-zinc-400 hover:bg-white/5 hover:text-zinc-200'
              }`}
            >
              {item.icon}
              <span>{item.label}</span>
            </button>
          ))}
        </div>
      </aside>

      <main className="tv-glass min-w-0 flex-1 overflow-x-hidden rounded-3xl p-5 md:p-7">
        {/* Hybrid Nuvio + Mtivi Browsing & Appearance */}
        {section === 'browsing' && (
          <div className="space-y-6">
            <div>
              <h1 className="text-2xl font-bold text-white">Browsing & Appearance</h1>
              <p className="mt-1 text-xs text-zinc-400">
                Customize your Citadel TV home showcase, global interface scale, poster grid density, accent color, and top pill clock.
              </p>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="rounded-2xl border border-white/10 bg-zinc-900/70 p-4">
                <div className="text-xs font-semibold text-white">Home Layout Style</div>
                <div className="mt-2 flex gap-2">
                  {(
                    [
                      { id: 'row', label: 'Horizontal Rows' },
                      { id: 'grid', label: 'Poster Grid' },
                    ] as Array<{ id: HomeLayoutMode; label: string }>
                  ).map((mode) => (
                    <button
                      key={mode.id}
                      data-focusable="true"
                      onClick={() => setAppearance({ ...appearance, layoutMode: mode.id })}
                      className={`flex-1 rounded-xl py-2 text-xs font-semibold ${
                        (appearance.layoutMode ?? 'row') === mode.id
                          ? 'accent-bg'
                          : 'bg-white/5 text-zinc-300 hover:bg-white/10'
                      }`}
                    >
                      {mode.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="rounded-2xl border border-white/10 bg-zinc-900/70 p-4">
                <div className="text-xs font-semibold text-white">Card &amp; Poster Size</div>
                <div className="mt-2 flex gap-1.5">
                  {(
                    [
                      { id: 'xs', label: 'XS', density: 'compact' },
                      { id: 'sm', label: 'S', density: 'compact' },
                      { id: 'md', label: 'M', density: 'comfortable' },
                      { id: 'lg', label: 'L', density: 'comfortable' },
                      { id: 'xl', label: 'XL', density: 'large' },
                    ] as Array<{ id: CardScale; label: string; density: PosterDensity }>
                  ).map((sz) => (
                    <button
                      key={sz.id}
                      data-focusable="true"
                      onClick={() =>
                        setAppearance({
                          ...appearance,
                          cardScale: sz.id,
                          posterDensity: sz.density,
                        })
                      }
                      className={`flex-1 rounded-xl py-2 text-xs font-semibold ${
                        (appearance.cardScale ?? 'md') === sz.id
                          ? 'accent-bg'
                          : 'bg-white/5 text-zinc-300 hover:bg-white/10'
                      }`}
                    >
                      {sz.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="rounded-2xl border border-white/10 bg-zinc-900/70 p-4 sm:col-span-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-xs font-semibold text-white">Interface &amp; Catalog Scale</div>
                    <div className="mt-0.5 text-[11px] text-zinc-400">
                      Scales the whole app like webpage zoom across web, iOS, and Windows.
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="rounded-full bg-white/10 px-2.5 py-1 font-mono text-xs font-bold text-white">
                      {Math.round((appearance.uiScale ?? 1) * 100)}%
                    </span>
                    <button
                      type="button"
                      data-focusable="true"
                      onClick={() => setAppearance({ ...appearance, uiScale: 1 })}
                      className="rounded-lg bg-white/5 px-2.5 py-1 text-[11px] font-semibold text-zinc-300 hover:bg-white/10 hover:text-white"
                    >
                      Reset
                    </button>
                  </div>
                </div>
                <div className="mt-3 flex items-center gap-3">
                  <span className="w-10 text-right font-mono text-[10px] text-zinc-500">75%</span>
                  <input
                    type="range"
                    min={0.75}
                    max={1.5}
                    step={0.05}
                    value={Math.min(1.5, Math.max(0.75, appearance.uiScale ?? 1))}
                    onChange={(e) =>
                      setAppearance({ ...appearance, uiScale: Number(e.target.value) })
                    }
                    aria-label="Interface and catalog scale"
                    className="h-1.5 flex-1 cursor-pointer accent-white"
                  />
                  <span className="w-10 font-mono text-[10px] text-zinc-500">150%</span>
                </div>
                <div className="mt-3 flex flex-wrap gap-1.5">
                  {[0.8, 0.9, 1, 1.1, 1.25, 1.5].map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      data-focusable="true"
                      onClick={() => setAppearance({ ...appearance, uiScale: preset })}
                      className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold transition ${
                        Math.abs((appearance.uiScale ?? 1) - preset) < 0.001
                          ? 'accent-bg text-white'
                          : 'bg-white/5 text-zinc-400 hover:bg-white/10 hover:text-white'
                      }`}
                    >
                      {Math.round(preset * 100)}%
                    </button>
                  ))}
                </div>
              </div>

              <div className="rounded-2xl border border-white/10 bg-zinc-900/70 p-4">
                <div className="text-xs font-semibold text-white">Card Aspect Style &amp; Spacing</div>
                <div className="mt-2 grid grid-cols-2 gap-2">
                  <button
                    data-focusable="true"
                    onClick={() => setAppearance({ ...appearance, cardStyle: 'poster' })}
                    className={`rounded-xl py-2 text-xs font-semibold ${
                      (appearance.cardStyle ?? 'poster') === 'poster'
                        ? 'accent-bg'
                        : 'bg-white/5 text-zinc-300 hover:bg-white/10'
                    }`}
                  >
                    Poster (2:3)
                  </button>
                  <button
                    data-focusable="true"
                    onClick={() => setAppearance({ ...appearance, cardStyle: 'landscape' })}
                    className={`rounded-xl py-2 text-xs font-semibold ${
                      appearance.cardStyle === 'landscape'
                        ? 'accent-bg'
                        : 'bg-white/5 text-zinc-300 hover:bg-white/10'
                    }`}
                  >
                    Landscape (16:9)
                  </button>
                </div>
                <div className="mt-2 flex gap-1.5">
                  {(['tight', 'normal', 'spacious'] as const).map((gap) => (
                    <button
                      key={gap}
                      data-focusable="true"
                      onClick={() => setAppearance({ ...appearance, rowGap: gap })}
                      className={`flex-1 rounded-lg py-1.5 text-[11px] font-semibold capitalize ${
                        (appearance.rowGap ?? 'normal') === gap
                          ? 'bg-white text-black'
                          : 'bg-white/5 text-zinc-400 hover:bg-white/10'
                      }`}
                    >
                      {gap}
                    </button>
                  ))}
                </div>
              </div>

              <div className="rounded-2xl border border-white/10 bg-zinc-900/70 p-4 sm:col-span-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-xs font-semibold text-white">App-Wide Accent Theme</div>
                    <div className="mt-0.5 text-[11px] text-zinc-400">
                      {ACCENT_THEME_PRESETS.length} solid &amp; multi-color accent palettes across classic, vibrant, pastel, multi-color gradient, and seasonal moods.
                    </div>
                  </div>
                  <span className="rounded-full bg-white/10 px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-zinc-300">
                    {ACCENT_THEME_PRESETS.find((s) => s.id === appearance.accentTheme)?.label ??
                      'Custom'}
                  </span>
                </div>
                <div className="mt-3 space-y-3">
                  {(
                    [
                      { id: 'classic', label: 'Classic Solids' },
                      { id: 'vibrant', label: 'Vibrant Solids' },
                      { id: 'pastel', label: 'Pastel & Cozy' },
                      { id: 'multicolor', label: 'Multi-Color Gradients' },
                      { id: 'seasonal', label: 'Seasonal' },
                    ] as const
                  ).map((group) => {
                    const presets = ACCENT_THEME_PRESETS.filter((s) => s.group === group.id);
                    if (presets.length === 0) return null;
                    return (
                      <div key={group.id}>
                        <div className="mb-1.5 text-[10px] font-semibold uppercase tracking-widest text-zinc-500">
                          {group.label}
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {presets.map((sw) => (
                            <button
                              key={sw.id}
                              type="button"
                              data-focusable="true"
                              title={sw.label}
                              onClick={() => setAppearance({ ...appearance, accentTheme: sw.id })}
                              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1.5 text-[11px] font-semibold transition ${
                                appearance.accentTheme === sw.id
                                  ? 'border-white/50 bg-white/15 text-white'
                                  : 'border-white/10 bg-zinc-950/60 text-zinc-400 hover:border-white/25 hover:text-white'
                              }`}
                            >
                              <span
                                className="h-3.5 w-3.5 rounded-full ring-1 ring-white/25"
                                style={{
                                  background: sw.color3
                                    ? `linear-gradient(135deg, ${sw.color}, ${sw.color2 ?? sw.color}, ${sw.color3})`
                                    : sw.color2
                                      ? `linear-gradient(135deg, ${sw.color}, ${sw.color2})`
                                      : sw.color,
                                }}
                              />
                              <span>{sw.label}</span>
                              {appearance.accentTheme === sw.id && <Check className="h-2.5 w-2.5" />}
                            </button>
                          ))}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="rounded-2xl border border-white/10 bg-zinc-900/70 p-4 sm:col-span-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-xs font-semibold text-white">Seasonal Themes</div>
                    <div className="mt-0.5 text-[11px] text-zinc-400">
                      Dress the whole app for the season. Each theme is fully optional and can be
                      combined with any accent palette.
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      data-focusable="true"
                      onClick={() =>
                        setAppearance({
                          ...appearance,
                          seasonalTheme: getSeasonalThemeForDate(new Date()),
                        })
                      }
                      className="rounded-lg bg-white/5 px-2.5 py-1 text-[10px] font-semibold text-zinc-300 hover:bg-white/10 hover:text-white"
                    >
                      Match Today
                    </button>
                    <button
                      type="button"
                      data-focusable="true"
                      onClick={() =>
                        setAppearance({
                          ...appearance,
                          seasonalEffects: !(appearance.seasonalEffects !== false),
                        })
                      }
                      className={`rounded-full px-3 py-1 text-[10px] font-bold ${
                        appearance.seasonalEffects !== false
                          ? 'accent-bg'
                          : 'bg-zinc-800 text-zinc-400'
                      }`}
                    >
                      Effects {appearance.seasonalEffects !== false ? 'On' : 'Off'}
                    </button>
                  </div>
                </div>
                <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
                  {SEASONAL_THEME_DEFS.map((theme) => {
                    const selected = (appearance.seasonalTheme ?? 'none') === theme.id;
                    return (
                      <div
                        key={theme.id}
                        className={`rounded-xl border p-2.5 transition ${
                          selected
                            ? 'border-white/45 bg-white/10'
                            : 'border-white/10 bg-zinc-950/60 hover:border-white/25'
                        }`}
                      >
                        <button
                          type="button"
                          data-focusable="true"
                          onClick={() =>
                            setAppearance({
                              ...appearance,
                              seasonalTheme: theme.id,
                            })
                          }
                          className="w-full text-left"
                        >
                          <div className="flex items-center gap-1.5 text-xs font-semibold text-white">
                            <span className="text-base leading-none">{theme.emoji}</span>
                            <span className="truncate">{theme.label}</span>
                          </div>
                          <div className="mt-1 line-clamp-2 text-[10px] leading-snug text-zinc-400">
                            {theme.description}
                          </div>
                        </button>
                        <div className="mt-2 flex items-center justify-between gap-1">
                          <div className="flex items-center gap-1">
                            <span
                              className="h-2.5 w-2.5 rounded-full"
                              style={{ backgroundColor: theme.accent }}
                            />
                            <span
                              className="h-2.5 w-2.5 rounded-full"
                              style={{ backgroundColor: theme.accent2 }}
                            />
                          </div>
                          {selected && theme.id !== 'none' && (
                            <button
                              type="button"
                              onClick={() =>
                                setAppearance({
                                  ...appearance,
                                  accentTheme: theme.suggestedAccent,
                                })
                              }
                              className="rounded-md bg-white/10 px-1.5 py-0.5 text-[9px] font-semibold text-zinc-200 hover:bg-white/20 hover:text-white"
                            >
                              Match accent
                            </button>
                          )}
                          {selected && <Check className="h-3 w-3 text-emerald-300" />}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Hero Showcase & Auto-Cycle Customization */}
            <div className="rounded-2xl border border-white/10 bg-zinc-900/70 p-4 space-y-4 text-xs">
              <div>
                <div className="text-sm font-semibold text-white">Hero Showcase &amp; Cycle Source</div>
                <div className="text-zinc-400">
                  Choose what your top Library Hero cycles through and how often it rotates.
                </div>
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div>
                  <div className="mb-1.5 text-[11px] font-medium text-zinc-300">Hero Display &amp; Height</div>
                  <select
                    value={
                      appearance.heroStyle === 'hidden'
                        ? 'hidden'
                        : appearance.heroHeight ?? (appearance.heroStyle === 'compact' ? 'compact' : 'standard')
                    }
                    onChange={(e) => {
                      const val = e.target.value;
                      if (val === 'hidden') {
                        setAppearance({ ...appearance, heroStyle: 'hidden', showHero: false });
                      } else {
                        setAppearance({
                          ...appearance,
                          heroStyle: val === 'compact' ? 'compact' : 'cinematic',
                          heroHeight: val as 'compact' | 'standard' | 'cinema',
                          showHero: true,
                        });
                      }
                    }}
                    className="w-full rounded-xl border border-white/15 bg-zinc-950 px-3 py-2 text-white"
                  >
                    <option value="hidden">Hidden</option>
                    <option value="compact">Compact</option>
                    <option value="standard">Standard</option>
                    <option value="cinema">Cinema Tall</option>
                  </select>
                </div>

                <div>
                  <div className="mb-1.5 text-[11px] font-medium text-zinc-300">Hero Cycle Source</div>
                  <select
                    value={appearance.heroSource ?? 'popular_mixed'}
                    onChange={(e) =>
                      setAppearance({
                        ...appearance,
                        heroSource: e.target.value as HeroSourceMode,
                      })
                    }
                    className="w-full rounded-xl border border-white/15 bg-zinc-950 px-3 py-2 text-white"
                  >
                    <option value="popular_mixed">Popular Movies &amp; Series</option>
                    <option value="popular_movies">Popular Movies Only</option>
                    <option value="popular_series">Popular TV Series Only</option>
                    <option value="watchlist">My Watchlist</option>
                    <option value="custom_catalog">Specific Catalog Shelf</option>
                  </select>
                </div>

                <div>
                  <div className="mb-1.5 text-[11px] font-medium text-zinc-300">Auto-Cycle Interval</div>
                  <select
                    value={String(appearance.heroCycleSec ?? 8)}
                    onChange={(e) =>
                      setAppearance({ ...appearance, heroCycleSec: Number(e.target.value) })
                    }
                    className="w-full rounded-xl border border-white/15 bg-zinc-950 px-3 py-2 text-white"
                  >
                    <option value="0">Manual Only</option>
                    <option value="6">Every 6 Seconds</option>
                    <option value="8">Every 8 Seconds</option>
                    <option value="12">Every 12 Seconds</option>
                    <option value="18">Every 18 Seconds</option>
                  </select>
                </div>
              </div>

              {appearance.heroSource === 'custom_catalog' && (
                <div>
                  <div className="mb-1.5 text-[11px] font-medium text-zinc-300">
                    Choose Catalog Shelf for Hero
                  </div>
                  <select
                    value={appearance.heroCustomCatalogKey ?? ''}
                    onChange={(e) =>
                      setAppearance({ ...appearance, heroCustomCatalogKey: e.target.value })
                    }
                    className="w-full rounded-xl border border-white/15 bg-zinc-950 px-3 py-2 text-white"
                  >
                    <option value="">Select a catalog...</option>
                    {discoveredCatalogs.map((cat) => (
                      <option key={cat.key} value={cat.key}>
                        {cat.name} ({cat.source})
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>

            {/* Content Filter Categories Manager (Toggle On/Off) */}
            <div className="rounded-2xl border border-white/10 bg-zinc-900/70 p-4 space-y-4 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-sm font-semibold text-white">
                    Content Filter Categories (Genre Bar)
                  </div>
                  <div className="text-zinc-400">
                    Toggle Comedy, Stand-Up Comedy, Action, Drama, and more on or off in Library.
                  </div>
                </div>
                <button
                  data-focusable="true"
                  onClick={() =>
                    setAppearance({
                      ...appearance,
                      showGenreBar: !(appearance.showGenreBar !== false),
                    })
                  }
                  className={`rounded-full px-3.5 py-1.5 font-bold ${
                    appearance.showGenreBar !== false ? 'accent-bg' : 'bg-zinc-800 text-zinc-400'
                  }`}
                >
                  {appearance.showGenreBar !== false ? 'Bar On' : 'Bar Off'}
                </button>
              </div>

              {(
                [
                  { id: 'genres', label: 'Genres', items: CONTENT_GENRE_CATEGORIES.filter((c) => c.kind !== 'theme') },
                  { id: 'themes', label: 'Holiday & Themed Collections', items: CONTENT_GENRE_CATEGORIES.filter((c) => c.kind === 'theme') },
                ] as Array<{ id: string; label: string; items: ContentGenreCategory[] }>
              ).map((group) => (
                <div key={group.id}>
                  <div className="mb-1.5 text-[10px] font-semibold uppercase tracking-widest text-zinc-500">
                    {group.label}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {group.items.map((cat) => {
                      const activeGenres = appearance.enabledGenres ?? DEFAULT_ENABLED_GENRES;
                      const enabled = activeGenres.includes(cat.id);
                      return (
                        <button
                          key={cat.id}
                          type="button"
                          data-focusable="true"
                          onClick={() => {
                            const next = enabled
                              ? activeGenres.filter((id) => id !== cat.id)
                              : [...activeGenres, cat.id];
                            setAppearance({ ...appearance, enabledGenres: next });
                          }}
                          className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 font-semibold transition ${
                            enabled
                              ? 'accent-soft border-white/40 text-white'
                              : 'border-white/10 bg-zinc-950/60 text-zinc-500 hover:text-zinc-300'
                          }`}
                        >
                          {enabled && <Check className="h-3 w-3" />}
                          {cat.emoji && <span>{cat.emoji}</span>}
                          <span>{cat.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() =>
                    setAppearance({
                      ...appearance,
                      enabledGenres: CONTENT_GENRE_CATEGORIES.map((c) => c.id),
                    })
                  }
                  className="rounded-lg border border-white/15 bg-white/5 px-3 py-1.5 font-semibold text-zinc-200 hover:bg-white/10"
                >
                  Enable All
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setAppearance({
                      ...appearance,
                      enabledGenres: [
                        ...new Set([
                          ...(appearance.enabledGenres ?? DEFAULT_ENABLED_GENRES),
                          ...CONTENT_GENRE_CATEGORIES.filter((c) => c.kind === 'theme').map((c) => c.id),
                        ]),
                      ],
                    })
                  }
                  className="rounded-lg border border-white/15 bg-white/5 px-3 py-1.5 font-semibold text-zinc-200 hover:bg-white/10"
                >
                  Enable All Themes
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setAppearance({
                      ...appearance,
                      enabledGenres: (appearance.enabledGenres ?? DEFAULT_ENABLED_GENRES).filter(
                        (id) => !CONTENT_GENRE_CATEGORIES.some((c) => c.id === id && c.kind === 'theme'),
                      ),
                    })
                  }
                  className="rounded-lg border border-white/15 bg-white/5 px-3 py-1.5 font-semibold text-zinc-200 hover:bg-white/10"
                >
                  Hide All Themes
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setAppearance({ ...appearance, enabledGenres: DEFAULT_ENABLED_GENRES })
                  }
                  className="rounded-lg border border-white/15 bg-white/5 px-3 py-1.5 font-semibold text-zinc-200 hover:bg-white/10"
                >
                  Reset Defaults
                </button>
              </div>
            </div>

            {/* Metadata, Sections & Tab Visibility Toggles */}
            <div className="divide-y divide-white/10 rounded-2xl border border-white/10 bg-zinc-900/70">
              <div className="flex items-center justify-between px-4 py-3 text-xs">
                <div>
                  <div className="font-semibold text-white">Show Watchlist Row in Discover</div>
                  <div className="text-zinc-400">Pin your saved Watchlist shelf right on Discover</div>
                </div>
                <button
                  data-focusable="true"
                  onClick={() =>
                    setAppearance({
                      ...appearance,
                      showWatchlistRow: !(appearance.showWatchlistRow !== false),
                    })
                  }
                  className={`rounded-full px-3.5 py-1 font-bold ${
                    appearance.showWatchlistRow !== false ? 'accent-bg' : 'bg-zinc-800 text-zinc-400'
                  }`}
                >
                  {appearance.showWatchlistRow !== false ? 'On' : 'Off'}
                </button>
              </div>

              <div className="flex items-center justify-between px-4 py-3 text-xs">
                <div>
                  <div className="font-semibold text-white">For You Personalized Rows</div>
                  <div className="text-zinc-400">
                    Netflix-style picks based on each profile&apos;s watch history, likes &amp; starter favorites
                  </div>
                </div>
                <button
                  data-focusable="true"
                  onClick={() =>
                    setAppearance({
                      ...appearance,
                      showForYouShelves: !(appearance.showForYouShelves !== false),
                    })
                  }
                  className={`rounded-full px-3.5 py-1 font-bold ${
                    appearance.showForYouShelves !== false ? 'accent-bg' : 'bg-zinc-800 text-zinc-400'
                  }`}
                >
                  {appearance.showForYouShelves !== false ? 'On' : 'Off'}
                </button>
              </div>

              <div className="flex items-center justify-between px-4 py-3 text-xs">
                <div>
                  <div className="font-semibold text-white">AI-Curated Theme Rows</div>
                  <div className="text-zinc-400">
                    Add dynamic thematic micro-genre rows using synced Gemini, Groq, Custom AI, or Workers AI
                  </div>
                </div>
                <button
                  data-focusable="true"
                  disabled={appearance.showForYouShelves === false}
                  onClick={() =>
                    setAppearance({
                      ...appearance,
                      enableAiForYouRows: !(appearance.enableAiForYouRows !== false),
                    })
                  }
                  className={`rounded-full px-3.5 py-1 font-bold disabled:opacity-40 ${
                    appearance.enableAiForYouRows !== false ? 'accent-bg' : 'bg-zinc-800 text-zinc-400'
                  }`}
                >
                  {appearance.enableAiForYouRows !== false ? 'On' : 'Off'}
                </button>
              </div>

              <div className="flex items-center justify-between px-4 py-3 text-xs">
                <div>
                  <div className="font-semibold text-white">Show Card Titles &amp; Info</div>
                  <div className="text-zinc-400">Turn off for clean poster-only Nuvio artwork walls</div>
                </div>
                <button
                  data-focusable="true"
                  onClick={() =>
                    setAppearance({
                      ...appearance,
                      showCardTitles: !(appearance.showCardTitles !== false),
                    })
                  }
                  className={`rounded-full px-3.5 py-1 font-bold ${
                    appearance.showCardTitles !== false ? 'accent-bg' : 'bg-zinc-800 text-zinc-400'
                  }`}
                >
                  {appearance.showCardTitles !== false ? 'On' : 'Off'}
                </button>
              </div>

              <div className="flex items-center justify-between px-4 py-3 text-xs">
                <div>
                  <div className="font-semibold text-white">Show Media Type Badges</div>
                  <div className="text-zinc-400">Display Movie / TV Series pill on poster corner</div>
                </div>
                <button
                  data-focusable="true"
                  onClick={() =>
                    setAppearance({
                      ...appearance,
                      showMediaTypeBadge: !(appearance.showMediaTypeBadge !== false),
                    })
                  }
                  className={`rounded-full px-3.5 py-1 font-bold ${
                    appearance.showMediaTypeBadge !== false
                      ? 'accent-bg'
                      : 'bg-zinc-800 text-zinc-400'
                  }`}
                >
                  {appearance.showMediaTypeBadge !== false ? 'On' : 'Off'}
                </button>
              </div>
              <div className="flex items-center justify-between px-4 py-3 text-xs">
                <div>
                  <div className="font-semibold text-white">Blur Unwatched Episode Thumbnails</div>
                  <div className="text-zinc-400">
                    Blur TV episode stills until watched or manually revealed (avoids spoilers)
                  </div>
                </div>
                <button
                  type="button"
                  data-focusable="true"
                  onClick={() =>
                    setAppearance({
                      ...appearance,
                      blurUnwatchedEpisodes: !appearance.blurUnwatchedEpisodes,
                    })
                  }
                  className={`rounded-full px-3.5 py-1 font-bold ${
                    appearance.blurUnwatchedEpisodes ? 'accent-bg' : 'bg-zinc-800 text-zinc-400'
                  }`}
                >
                  {appearance.blurUnwatchedEpisodes ? 'On' : 'Off'}
                </button>
              </div>
              <div className="flex items-center justify-between px-4 py-3 text-xs">
                <div>
                  <div className="font-semibold text-white">Hide Unwatched Episode Descriptions</div>
                  <div className="text-zinc-400">
                    Mask episode synopses until watched or tapped to reveal
                  </div>
                </div>
                <button
                  type="button"
                  data-focusable="true"
                  onClick={() =>
                    setAppearance({
                      ...appearance,
                      hideUnwatchedDescriptions: !appearance.hideUnwatchedDescriptions,
                    })
                  }
                  className={`rounded-full px-3.5 py-1 font-bold ${
                    appearance.hideUnwatchedDescriptions ? 'accent-bg' : 'bg-zinc-800 text-zinc-400'
                  }`}
                >
                  {appearance.hideUnwatchedDescriptions ? 'On' : 'Off'}
                </button>
              </div>
              <div className="flex items-center justify-between px-4 py-3 text-xs">
                <div>
                  <div className="font-semibold text-white">Show Search Bar</div>
                  <div className="text-zinc-400">Toggle search bar on the Library screen</div>
                </div>
                <button
                  data-focusable="true"
                  onClick={() =>
                    setAppearance({
                      ...appearance,
                      showSearchBar: !(appearance.showSearchBar !== false),
                    })
                  }
                  className={`rounded-full px-3.5 py-1 font-bold ${
                    appearance.showSearchBar !== false ? 'accent-bg' : 'bg-zinc-800 text-zinc-400'
                  }`}
                >
                  {appearance.showSearchBar !== false ? 'On' : 'Off'}
                </button>
              </div>

              <div className="flex items-center justify-between px-4 py-3 text-xs">
                <div>
                  <div className="font-semibold text-white">Show Continue Watching Row</div>
                  <div className="text-zinc-400">Hide or show your resume playback shelf</div>
                </div>
                <button
                  data-focusable="true"
                  onClick={() =>
                    setAppearance({
                      ...appearance,
                      showContinueWatching: !(appearance.showContinueWatching !== false),
                    })
                  }
                  className={`rounded-full px-3.5 py-1 font-bold ${
                    appearance.showContinueWatching !== false
                      ? 'accent-bg'
                      : 'bg-zinc-800 text-zinc-400'
                  }`}
                >
                  {appearance.showContinueWatching !== false ? 'On' : 'Off'}
                </button>
              </div>

              <div className="flex items-center justify-between px-4 py-3 text-xs">
                <div>
                  <div className="font-semibold text-white">Show Sports Mode Tab</div>
                  <div className="text-zinc-400">Hide Sports Mode from top navigation if unused</div>
                </div>
                <button
                  data-focusable="true"
                  onClick={() =>
                    setAppearance({
                      ...appearance,
                      showSportsTab: !(appearance.showSportsTab !== false),
                    })
                  }
                  className={`rounded-full px-3.5 py-1 font-bold ${
                    appearance.showSportsTab !== false ? 'accent-bg' : 'bg-zinc-800 text-zinc-400'
                  }`}
                >
                  {appearance.showSportsTab !== false ? 'On' : 'Off'}
                </button>
              </div>

              <div className="flex items-center justify-between px-4 py-3 text-xs">
                <div>
                  <div className="font-semibold text-white">Show WeTube Tab</div>
                  <div className="text-zinc-400">Ad-free YouTube browsing with SponsorBlock skip</div>
                </div>
                <button
                  data-focusable="true"
                  onClick={() =>
                    setAppearance({
                      ...appearance,
                      showWetubeTab: !(appearance.showWetubeTab !== false),
                    })
                  }
                  className={`rounded-full px-3.5 py-1 font-bold ${
                    appearance.showWetubeTab !== false ? 'accent-bg' : 'bg-zinc-800 text-zinc-400'
                  }`}
                >
                  {appearance.showWetubeTab !== false ? 'On' : 'Off'}
                </button>
              </div>

              <div className="flex items-center justify-between px-4 py-3 text-xs">
                <div>
                  <div className="font-semibold text-white">Kids Mode (Simple Kids Profile)</div>
                  <div className="text-zinc-400">
                    Restrict Home, Discover & Live TV to G/PG curated kids collections (Disney, Pixar, Bluey, PBS Kids & more)
                  </div>
                </div>
                <button
                  data-focusable="true"
                  onClick={() => setKidsModeOverride(!kidsModeOverride)}
                  className={`rounded-full px-3.5 py-1 font-bold ${
                    kidsModeOverride ? 'bg-sky-500 text-white' : 'bg-zinc-800 text-zinc-400'
                  }`}
                >
                  {kidsModeOverride ? 'On' : 'Off'}
                </button>
              </div>

              <div className="flex items-center justify-between px-4 py-3 text-xs">
                <div>
                  <div className="font-semibold text-white">WeTube Kids Mode</div>
                  <div className="text-zinc-400">
                    Filter WeTube feeds and search to kid-friendly videos (auto-on for Kids profiles)
                  </div>
                </div>
                <button
                  data-focusable="true"
                  onClick={() => setWetubeKidsMode(!wetubeKidsMode)}
                  className={`rounded-full px-3.5 py-1 font-bold ${
                    wetubeKidsMode ? 'bg-sky-500 text-white' : 'bg-zinc-800 text-zinc-400'
                  }`}
                >
                  {wetubeKidsMode ? 'On' : 'Off'}
                </button>
              </div>

              <div className="flex items-center justify-between px-4 py-3 text-xs">
                <div>
                  <div className="font-semibold text-white">Show IMDb Rating Badges</div>
                  <div className="text-zinc-400">Display ★ scores on poster corners</div>
                </div>
                <button
                  data-focusable="true"
                  onClick={() =>
                    setAppearance({ ...appearance, showRatings: !appearance.showRatings })
                  }
                  className={`rounded-full px-3.5 py-1 font-bold ${
                    appearance.showRatings ? 'accent-bg' : 'bg-zinc-800 text-zinc-400'
                  }`}
                >
                  {appearance.showRatings ? 'On' : 'Off'}
                </button>
              </div>

              <div className="flex items-center justify-between px-4 py-3 text-xs">
                <div>
                  <div className="font-semibold text-white">Show Release Year</div>
                  <div className="text-zinc-400">Display release year under titles</div>
                </div>
                <button
                  data-focusable="true"
                  onClick={() =>
                    setAppearance({ ...appearance, showReleaseYear: !appearance.showReleaseYear })
                  }
                  className={`rounded-full px-3.5 py-1 font-bold ${
                    appearance.showReleaseYear ? 'accent-bg' : 'bg-zinc-800 text-zinc-400'
                  }`}
                >
                  {appearance.showReleaseYear ? 'On' : 'Off'}
                </button>
              </div>

              <div className="flex items-center justify-between px-4 py-3 text-xs">
                <div>
                  <div className="font-semibold text-white">Top Pill Clock</div>
                  <div className="text-zinc-400">Toggle clock visibility &amp; 12h/24h format</div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    data-focusable="true"
                    onClick={() =>
                      setAppearance({
                        ...appearance,
                        clockFormat: appearance.clockFormat === '12h' ? '24h' : '12h',
                      })
                    }
                    className="rounded-full border border-white/15 bg-white/5 px-3 py-1 font-semibold text-white"
                  >
                    {appearance.clockFormat}
                  </button>
                  <button
                    data-focusable="true"
                    onClick={() => setAppearance({ ...appearance, showClock: !appearance.showClock })}
                    className={`rounded-full px-3.5 py-1 font-bold ${
                      appearance.showClock ? 'accent-bg' : 'bg-zinc-800 text-zinc-400'
                    }`}
                  >
                    {appearance.showClock ? 'On' : 'Off'}
                  </button>
                </div>
              </div>
            </div>

            {/* Home Top Block Order */}
            <div className="rounded-2xl border border-white/10 bg-zinc-900/70 p-4">
              <div className="mb-2 text-xs font-semibold text-white">Top Home Section Order</div>
              <div className="space-y-2">
                {(appearance.homeSectionOrder ?? ['hero', 'continue_watching']).map((secKey, idx, arr) => (
                  <div
                    key={secKey}
                    className="flex items-center justify-between rounded-xl border border-white/10 bg-zinc-950/60 px-3.5 py-2 text-xs"
                  >
                    <span className="font-medium text-white">
                      {secKey === 'hero' ? 'Featured Hero Showcase' : 'Continue Watching'}
                    </span>
                    <div className="flex gap-1">
                      <button
                        data-focusable="true"
                        onClick={() => moveHomeSection(idx, -1)}
                        disabled={idx === 0}
                        className="rounded-lg bg-white/10 p-1.5 text-zinc-200 disabled:opacity-30"
                      >
                        <ArrowUp className="h-3.5 w-3.5" />
                      </button>
                      <button
                        data-focusable="true"
                        onClick={() => moveHomeSection(idx, 1)}
                        disabled={idx === arr.length - 1}
                        className="rounded-lg bg-white/10 p-1.5 text-zinc-200 disabled:opacity-30"
                      >
                        <ArrowDown className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* Nuvio-Style Catalog Manager */}
        {section === 'catalogs' && (
          <div className="space-y-6">
            <div>
              <h1 className="text-2xl font-bold text-white">Catalogs &amp; Layout Manager</h1>
              <p className="mt-1 text-xs text-zinc-400">
                Add custom Nuvio/Stremio catalogs, toggle any shelf on or off, or reorder how rows
                appear on your Library home screen (synced across all devices).
              </p>
            </div>

            {/* Add Custom Catalog */}
            <div className="rounded-2xl border border-white/10 bg-zinc-900/70 p-4 space-y-3">
              <div className="text-xs font-semibold uppercase tracking-wider text-zinc-300">
                Add Catalog Shelf
              </div>
              <div className="grid gap-2.5 sm:grid-cols-2">
                <input
                  value={newCatName}
                  onChange={(e) => setNewCatName(e.target.value)}
                  placeholder="Display Name (e.g. Trending Movies)"
                  className="rounded-xl border border-white/15 bg-zinc-950/70 px-3 py-2 text-xs text-white placeholder-zinc-500"
                />
                <input
                  value={newCatManifest}
                  onChange={(e) => setNewCatManifest(e.target.value)}
                  placeholder="Addon manifest.json URL"
                  className="rounded-xl border border-white/15 bg-zinc-950/70 px-3 py-2 text-xs text-white placeholder-zinc-500"
                />
                <select
                  value={newCatType}
                  onChange={(e) => setNewCatType(e.target.value as 'movie' | 'series')}
                  className="rounded-xl border border-white/15 bg-zinc-950 px-3 py-2 text-xs text-white"
                >
                  <option value="movie">Movies</option>
                  <option value="series">Series</option>
                </select>
                <input
                  value={newCatId}
                  onChange={(e) => setNewCatId(e.target.value)}
                  placeholder="Catalog ID (e.g. top, year, imdbRating)"
                  className="rounded-xl border border-white/15 bg-zinc-950/70 px-3 py-2 text-xs text-white placeholder-zinc-500"
                />
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap gap-1.5 text-[11px]">
                  {[
                    { label: 'Cinemeta Top Movies', name: 'Popular Movies', type: 'movie' as const, id: 'top' },
                    { label: 'Cinemeta Top Series', name: 'Popular Series', type: 'series' as const, id: 'top' },
                    { label: 'Featured Films', name: 'Featured Films', type: 'movie' as const, id: 'imdbRating' },
                  ].map((p) => (
                    <button
                      key={p.label}
                      type="button"
                      onClick={() => {
                        setNewCatName(p.name);
                        setNewCatManifest('https://v3-cinemeta.strem.io/manifest.json');
                        setNewCatType(p.type);
                        setNewCatId(p.id);
                      }}
                      className="rounded-full border border-white/10 bg-white/5 px-2.5 py-1 text-zinc-300 hover:bg-white/15"
                    >
                      + {p.label}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  data-focusable="true"
                  onClick={() => {
                    if (!newCatManifest.trim() || !newCatId.trim()) {
                      setCatStatusMsg('Enter a manifest URL and catalog ID.');
                      return;
                    }
                    const id = `cat-${Date.now()}`;
                    addCustomCatalog({
                      id,
                      name: newCatName.trim() || `${newCatType} · ${newCatId.trim()}`,
                      manifestUrl: newCatManifest.trim(),
                      type: newCatType,
                      catalogId: newCatId.trim(),
                      enabled: true,
                    });
                    setNewCatName('');
                    setCatStatusMsg('Added catalog shelf to your Library.');
                  }}
                  className="inline-flex items-center gap-1.5 rounded-xl accent-bg px-4 py-2 text-xs font-bold"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>Add Catalog</span>
                </button>
              </div>
              {catStatusMsg && <div className="text-xs text-emerald-300">{catStatusMsg}</div>}
            </div>

            {/* Streaming Service Catalogs (TMDB watch providers) */}
            <div className="space-y-3 rounded-2xl border border-white/10 bg-zinc-900/70 p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="text-xs font-semibold uppercase tracking-wider text-zinc-300">
                    Streaming Service Catalogs
                  </div>
                  <p className="mt-1 text-[11px] text-zinc-400">
                    TMDB watch-provider rows for Netflix, Prime Video, Disney+, Apple TV+,
                    Max and more. Exclusives-only keeps a title in the one enabled catalog
                    that carries it (e.g. Dig under Peacock) while Search still finds
                    everything. Catalogs collapse into logo tiles by default; pin one open
                    to always show its titles. Uses your TMDB key (Worker or BYOK in Backend
                    &amp; BYOK).
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    data-focusable="true"
                    onClick={() =>
                      setAppearance({
                        ...appearance,
                        streamingExclusivesOnly: appearance.streamingExclusivesOnly === false,
                      })
                    }
                    aria-pressed={appearance.streamingExclusivesOnly !== false}
                    className={`rounded-full border px-3 py-1 text-[11px] font-semibold ${
                      appearance.streamingExclusivesOnly !== false
                        ? 'border-emerald-400/30 bg-emerald-500/15 text-emerald-200'
                        : 'border-white/10 bg-white/5 text-zinc-300 hover:bg-white/10 hover:text-white'
                    }`}
                  >
                    {appearance.streamingExclusivesOnly !== false
                      ? 'Exclusives only'
                      : 'All service titles'}
                  </button>
                  <select
                    value={appearance.streamingServiceRegion || 'US'}
                    onChange={(e) =>
                      setAppearance({ ...appearance, streamingServiceRegion: e.target.value })
                    }
                    aria-label="Streaming service region"
                    className="rounded-xl border border-white/15 bg-zinc-950/70 px-3 py-1.5 text-[11px] font-semibold text-white"
                  >
                    {STREAMING_SERVICE_REGIONS.map((region) => (
                      <option key={region.code} value={region.code}>
                        {region.label} ({region.code})
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    data-focusable="true"
                    onClick={() =>
                      setAppearance({
                        ...appearance,
                        enabledStreamingServices: DEFAULT_ENABLED_STREAMING_SERVICE_IDS,
                        streamingServiceOrder: STREAMING_SERVICE_CATALOGS.map((s) => s.id),
                        alwaysOpenStreamingServices: [],
                      })
                    }
                    className="rounded-full border border-white/10 bg-white/5 px-3 py-1 text-[11px] font-semibold text-zinc-300 hover:bg-white/10 hover:text-white"
                  >
                    Defaults
                  </button>
                  <button
                    type="button"
                    data-focusable="true"
                    onClick={() =>
                      setAppearance({
                        ...appearance,
                        enabledStreamingServices: STREAMING_SERVICE_CATALOGS.map((s) => s.id),
                      })
                    }
                    className="rounded-full border border-white/10 bg-white/5 px-3 py-1 text-[11px] font-semibold text-zinc-300 hover:bg-white/10 hover:text-white"
                  >
                    Show all
                  </button>
                </div>
              </div>
              <div className="space-y-2">
                {orderedStreamingServices.map((svc, idx) => {
                  const enabled = enabledStreamingServiceSet.has(svc.id);
                  const prevSvc = orderedStreamingServices[idx - 1];
                  const nextSvc = orderedStreamingServices[idx + 1];
                  const prevEnabled = prevSvc ? enabledStreamingServiceSet.has(prevSvc.id) : null;
                  const nextEnabled = nextSvc ? enabledStreamingServiceSet.has(nextSvc.id) : null;
                  const isFirstHidden = !enabled && prevEnabled === true;
                  const hiddenCount = orderedStreamingServices.filter(
                    (s) => !enabledStreamingServiceSet.has(s.id),
                  ).length;
                  return (
                    <React.Fragment key={svc.id}>
                      {isFirstHidden && (
                        <div className="pt-2 text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
                          Hidden ({hiddenCount})
                        </div>
                      )}
                      <div
                        className={`flex flex-wrap items-center justify-between gap-3 rounded-2xl border px-4 py-3 text-xs ${
                          enabled
                            ? 'border-white/10 bg-zinc-950/60'
                            : 'border-white/5 bg-zinc-950/35 opacity-75'
                        }`}
                      >
                        <div className="flex min-w-0 flex-1 items-center gap-3">
                          <span
                            className="h-3 w-3 shrink-0 rounded-full ring-2 ring-white/10"
                            style={{ backgroundColor: svc.color }}
                          />
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2 font-semibold text-white">
                              <span>{svc.name}</span>
                              {svc.monetization === 'free' && (
                                <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-medium text-emerald-200">
                                  Free
                                </span>
                              )}
                            </div>
                            <div className="truncate text-[11px] text-zinc-400">
                              {svc.description}
                            </div>
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            data-focusable="true"
                            onClick={() => moveStreamingServiceToFront(idx)}
                            disabled={!enabled || idx === 0}
                            className="rounded-lg bg-white/10 px-2 py-1.5 text-[10px] font-bold text-zinc-200 disabled:opacity-30"
                            title="Move to front"
                          >
                            Front
                          </button>
                          <button
                            type="button"
                            data-focusable="true"
                            onClick={() => moveStreamingService(idx, -1)}
                            disabled={idx === 0 || prevEnabled !== enabled}
                            className="rounded-lg bg-white/10 p-1.5 text-zinc-200 disabled:opacity-30"
                            title="Move up"
                          >
                            <ArrowUp className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            data-focusable="true"
                            onClick={() => moveStreamingService(idx, 1)}
                            disabled={idx === orderedStreamingServices.length - 1 || nextEnabled !== enabled}
                            className="rounded-lg bg-white/10 p-1.5 text-zinc-200 disabled:opacity-30"
                            title="Move down"
                          >
                            <ArrowDown className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            data-focusable="true"
                            onClick={() => toggleStreamingService(svc.id)}
                            className={`rounded-full px-3 py-1 font-bold ${
                              enabled ? 'accent-bg' : 'bg-zinc-800 text-zinc-400'
                            }`}
                          >
                            {enabled ? 'Shown' : 'Hidden'}
                          </button>
                          <button
                            type="button"
                            data-focusable="true"
                            disabled={!enabled}
                            onClick={() => toggleAlwaysOpenStreaming(svc.id)}
                            title="Keep this catalog expanded instead of collapsing it into a tile"
                            className={`rounded-full px-2.5 py-1 font-semibold transition disabled:opacity-30 ${
                              alwaysOpenStreamingSet.has(svc.id)
                                ? 'bg-amber-500/20 text-amber-200'
                                : 'bg-white/5 text-zinc-400 hover:bg-white/10 hover:text-white'
                            }`}
                          >
                            {alwaysOpenStreamingSet.has(svc.id) ? 'Pin open' : 'Collapsed'}
                          </button>
                        </div>
                      </div>
                    </React.Fragment>
                  );
                })}
              </div>
            </div>

            {/* Studio Catalogs (TMDB companies/networks) */}
            <div className="space-y-3 rounded-2xl border border-white/10 bg-zinc-900/70 p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="text-xs font-semibold uppercase tracking-wider text-zinc-300">
                    Studio Catalogs
                  </div>
                  <p className="mt-1 text-[11px] text-zinc-400">
                    Marvel, DC, Studio Ghibli, Pixar and more via TMDB production companies.
                    Catalogs collapse into logo tiles by default; pin one open to always show
                    its titles. Uses your TMDB key (Worker or BYOK in Backend &amp; BYOK).
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    data-focusable="true"
                    onClick={() =>
                      setAppearance({
                        ...appearance,
                        enabledStudios: DEFAULT_ENABLED_STUDIO_IDS,
                        studioOrder: ALL_STUDIO_IDS,
                        alwaysOpenStudios: [],
                      })
                    }
                    className="rounded-full border border-white/10 bg-white/5 px-3 py-1 text-[11px] font-semibold text-zinc-300 hover:bg-white/10 hover:text-white"
                  >
                    Defaults
                  </button>
                  <button
                    type="button"
                    data-focusable="true"
                    onClick={() =>
                      setAppearance({
                        ...appearance,
                        enabledStudios: STUDIO_CATALOGS.map((s) => s.id),
                      })
                    }
                    className="rounded-full border border-white/10 bg-white/5 px-3 py-1 text-[11px] font-semibold text-zinc-300 hover:bg-white/10 hover:text-white"
                  >
                    Show all
                  </button>
                </div>
              </div>
              <div className="space-y-2">
                {orderedStudios.map((studio, idx) => {
                  const enabled = enabledStudioSet.has(studio.id);
                  const prevStudio = orderedStudios[idx - 1];
                  const nextStudio = orderedStudios[idx + 1];
                  const prevEnabled = prevStudio ? enabledStudioSet.has(prevStudio.id) : null;
                  const nextEnabled = nextStudio ? enabledStudioSet.has(nextStudio.id) : null;
                  const isFirstHidden = !enabled && prevEnabled === true;
                  const hiddenCount = orderedStudios.filter(
                    (s) => !enabledStudioSet.has(s.id),
                  ).length;
                  return (
                    <React.Fragment key={studio.id}>
                      {isFirstHidden && (
                        <div className="pt-2 text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
                          Hidden ({hiddenCount})
                        </div>
                      )}
                      <div
                        className={`flex flex-wrap items-center justify-between gap-3 rounded-2xl border px-4 py-3 text-xs ${
                          enabled
                            ? 'border-white/10 bg-zinc-950/60'
                            : 'border-white/5 bg-zinc-950/35 opacity-75'
                        }`}
                      >
                        <div className="flex min-w-0 flex-1 items-center gap-3">
                          <span
                            className="h-3 w-3 shrink-0 rounded-full ring-2 ring-white/10"
                            style={{ backgroundColor: studio.color }}
                          />
                          <div className="min-w-0">
                            <div className="font-semibold text-white">{studio.name}</div>
                            <div className="truncate text-[11px] text-zinc-400">
                              {studio.description}
                            </div>
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            data-focusable="true"
                            onClick={() => moveStudioToFront(idx)}
                            disabled={!enabled || idx === 0}
                            className="rounded-lg bg-white/10 px-2 py-1.5 text-[10px] font-bold text-zinc-200 disabled:opacity-30"
                            title="Move to front"
                          >
                            Front
                          </button>
                          <button
                            type="button"
                            data-focusable="true"
                            onClick={() => moveStudio(idx, -1)}
                            disabled={idx === 0 || prevEnabled !== enabled}
                            className="rounded-lg bg-white/10 p-1.5 text-zinc-200 disabled:opacity-30"
                            title="Move up"
                          >
                            <ArrowUp className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            data-focusable="true"
                            onClick={() => moveStudio(idx, 1)}
                            disabled={idx === orderedStudios.length - 1 || nextEnabled !== enabled}
                            className="rounded-lg bg-white/10 p-1.5 text-zinc-200 disabled:opacity-30"
                            title="Move down"
                          >
                            <ArrowDown className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            data-focusable="true"
                            onClick={() => toggleStudio(studio.id)}
                            className={`rounded-full px-3 py-1 font-bold ${
                              enabled ? 'accent-bg' : 'bg-zinc-800 text-zinc-400'
                            }`}
                          >
                            {enabled ? 'Shown' : 'Hidden'}
                          </button>
                          <button
                            type="button"
                            data-focusable="true"
                            disabled={!enabled}
                            onClick={() => toggleAlwaysOpenStudio(studio.id)}
                            title="Keep this catalog expanded instead of collapsing it into a tile"
                            className={`rounded-full px-2.5 py-1 font-semibold transition disabled:opacity-30 ${
                              alwaysOpenStudioSet.has(studio.id)
                                ? 'bg-amber-500/20 text-amber-200'
                                : 'bg-white/5 text-zinc-400 hover:bg-white/10 hover:text-white'
                            }`}
                          >
                            {alwaysOpenStudioSet.has(studio.id) ? 'Pin open' : 'Collapsed'}
                          </button>
                        </div>
                      </div>
                    </React.Fragment>
                  );
                })}
              </div>
            </div>

            {/* Active Catalogs List */}
            <div className="space-y-2">
              <div className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
                Active Addon &amp; Custom Catalogs ({discoveredCatalogs.length})
              </div>
              {discoveredCatalogs.length === 0 ? (
                <div className="rounded-2xl border border-white/10 bg-zinc-900/60 p-4 text-xs text-zinc-400">
                  No addon catalogs loaded yet. Visit Library once or refresh addon manifests in
                  Playlists &amp; Add-ons.
                </div>
              ) : (
                discoveredCatalogs.map((item, idx) => {
                  const enabled = catalogPrefs[item.key]?.enabled !== false;
                  const prevItem = discoveredCatalogs[idx - 1];
                  const nextItem = discoveredCatalogs[idx + 1];
                  const prevEnabled = prevItem ? catalogPrefs[prevItem.key]?.enabled !== false : null;
                  const nextEnabled = nextItem ? catalogPrefs[nextItem.key]?.enabled !== false : null;
                  const isFirstHidden = !enabled && prevEnabled === true;
                  const hiddenCount = discoveredCatalogs.filter(
                    (c) => catalogPrefs[c.key]?.enabled === false,
                  ).length;
                  return (
                    <React.Fragment key={item.key}>
                      {isFirstHidden && (
                        <div className="pt-2 text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
                          Hidden ({hiddenCount})
                        </div>
                      )}
                      <div
                        className={`flex flex-wrap items-center justify-between gap-3 rounded-2xl border px-4 py-3 text-xs ${
                          enabled
                            ? 'border-white/10 bg-zinc-900/70'
                            : 'border-white/5 bg-zinc-900/35 opacity-75'
                        }`}
                      >
                        <div className="min-w-0 flex-1">
                          <div className="font-semibold text-white">{item.name}</div>
                          <div className="truncate text-[11px] text-zinc-400">
                            {item.source} · {formatMediaTypeLabel(item.type)} · ID: {item.catalogId}
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <button
                            data-focusable="true"
                            onClick={() => moveCatalogOrder(idx, -1)}
                            disabled={idx === 0 || prevEnabled !== enabled}
                            className="rounded-lg bg-white/10 p-1.5 text-zinc-200 disabled:opacity-30"
                            title="Move up"
                          >
                            <ArrowUp className="h-3.5 w-3.5" />
                          </button>
                          <button
                            data-focusable="true"
                            onClick={() => moveCatalogOrder(idx, 1)}
                            disabled={idx === discoveredCatalogs.length - 1 || nextEnabled !== enabled}
                            className="rounded-lg bg-white/10 p-1.5 text-zinc-200 disabled:opacity-30"
                            title="Move down"
                          >
                            <ArrowDown className="h-3.5 w-3.5" />
                          </button>
                          <button
                            data-focusable="true"
                            onClick={() => toggleCatalogVisibility(item.key)}
                            className={`rounded-full px-3 py-1 font-bold ${
                              enabled ? 'accent-bg' : 'bg-zinc-800 text-zinc-400'
                            }`}
                          >
                            {enabled ? 'Shown' : 'Hidden'}
                          </button>
                          {item.customId && (
                            <button
                              data-focusable="true"
                              onClick={() => removeCustomCatalog(item.customId!)}
                              className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-1.5 text-rose-200 hover:bg-rose-500/20"
                              title="Remove custom catalog"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                    </React.Fragment>
                  );
                })
              )}
            </div>
          </div>
        )}

        {/* Stremio & Nuvio Transfer Tool */}
        {section === 'transfer' && (
          <div className="space-y-6">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h1 className="text-2xl font-bold text-white">Stremio & Nuvio Transfer Tool</h1>
                <p className="mt-1 text-xs text-zinc-400">
                  Import your installed addons directly from Stremio or Nuvio (sign in), paste a
                  Nuvio/Stremio JSON export or manifest URL list, or export a portable Citadel TV backup.
                </p>
              </div>
              <button
                data-focusable="true"
                onClick={handleExportBackup}
                className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/10 px-4 py-2 text-xs font-semibold text-white hover:bg-white hover:text-black"
              >
                <Download className="h-3.5 w-3.5" />
                <span>Export Backup</span>
              </button>
            </div>

            {/* Method 1: Stremio Account Sync */}
            <form
              onSubmit={handleStremioAccountFetch}
              className="space-y-3 rounded-2xl border border-white/10 bg-zinc-900/70 p-4"
            >
              <div className="text-xs font-semibold uppercase tracking-wider text-zinc-300">
                1. Pull Directly from Stremio Account
              </div>
              <p className="text-[11px] text-zinc-400">
                Credentials are sent only to the Worker to fetch your addon collection once and are
                never stored.
              </p>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <input
                  type="email"
                  value={stremioEmail}
                  onChange={(e) => setStremioEmail(e.target.value)}
                  placeholder="Stremio email"
                  className="rounded-xl border border-white/15 bg-zinc-950/70 px-3 py-2 text-xs text-white"
                />
                <input
                  type="password"
                  value={stremioPassword}
                  onChange={(e) => setStremioPassword(e.target.value)}
                  placeholder="Stremio password"
                  className="rounded-xl border border-white/15 bg-zinc-950/70 px-3 py-2 text-xs text-white"
                />
              </div>
              <div className="flex flex-wrap gap-2">
                <input
                  type="password"
                  value={stremioAuthKey}
                  onChange={(e) => setStremioAuthKey(e.target.value)}
                  placeholder="Or paste Stremio AuthKey directly (optional)"
                  className="flex-1 rounded-xl border border-white/15 bg-zinc-950/70 px-3 py-2 text-xs text-white"
                />
                <button
                  type="submit"
                  disabled={transferLoading}
                  data-focusable="true"
                  className="rounded-xl bg-white px-4 py-2 text-xs font-bold text-black hover:bg-zinc-200 disabled:opacity-50"
                >
                  {transferLoading ? 'Fetching...' : 'Fetch Stremio Addons'}
                </button>
              </div>
            </form>

            {/* Method 2: Nuvio Account Sign-In (browser -> api.nuvio.tv directly) */}
            <form
              onSubmit={handleNuvioLogin}
              className="space-y-3 rounded-2xl border border-white/10 bg-zinc-900/70 p-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs font-semibold uppercase tracking-wider text-zinc-300">
                  2. Sign In with Nuvio Account
                </div>
                {nuvioSession && (
                  <button
                    type="button"
                    data-focusable="true"
                    onClick={handleNuvioSignOut}
                    className="rounded-full border border-white/15 px-3 py-1 text-[11px] font-semibold text-zinc-300 hover:bg-white/10"
                  >
                    Sign out ({nuvioSession.email})
                  </button>
                )}
              </div>
              <p className="text-[11px] text-zinc-400">
                Pulls addons, library (watchlist), Continue Watching, home catalog layout and playback
                preferences from Nuvio Sync. Your password goes straight from this device to Nuvio's
                official API — it never touches the Citadel TV Worker and is never saved.
              </p>
              {!nuvioSession && (
                <>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    <input
                      type="email"
                      autoComplete="username"
                      value={nuvioEmail}
                      onChange={(e) => setNuvioEmail(e.target.value)}
                      placeholder="Nuvio email"
                      className="rounded-xl border border-white/15 bg-zinc-950/70 px-3 py-2 text-xs text-white"
                    />
                    <input
                      type="password"
                      autoComplete="current-password"
                      value={nuvioPassword}
                      onChange={(e) => setNuvioPassword(e.target.value)}
                      placeholder="Nuvio password"
                      className="rounded-xl border border-white/15 bg-zinc-950/70 px-3 py-2 text-xs text-white"
                    />
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <button
                      type="button"
                      data-focusable="true"
                      onClick={() => setNuvioShowAdvanced((v) => !v)}
                      className="text-[11px] text-zinc-400 underline-offset-2 hover:text-white hover:underline"
                    >
                      {nuvioShowAdvanced ? 'Hide self-hosted Nuvio server' : 'Self-hosted Nuvio server?'}
                    </button>
                    <button
                      type="submit"
                      disabled={transferLoading}
                      data-focusable="true"
                      className="rounded-xl bg-white px-4 py-2 text-xs font-bold text-black hover:bg-zinc-200 disabled:opacity-50"
                    >
                      {transferLoading ? 'Signing in...' : 'Sign In & Fetch Nuvio Setup'}
                    </button>
                  </div>
                  {nuvioShowAdvanced && (
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      <input
                        value={nuvioApiUrl}
                        onChange={(e) => setNuvioApiUrl(e.target.value)}
                        placeholder={`${NUVIO_DEFAULT_API_URL} (default)`}
                        className="rounded-xl border border-white/15 bg-zinc-950/70 px-3 py-2 text-xs text-white"
                      />
                      <input
                        type="password"
                        value={nuvioAnonKey}
                        onChange={(e) => setNuvioAnonKey(e.target.value)}
                        placeholder="Publishable / anon key (blank = official)"
                        className="rounded-xl border border-white/15 bg-zinc-950/70 px-3 py-2 text-xs text-white"
                      />
                    </div>
                  )}
                </>
              )}
              {nuvioSession && nuvioProfiles.length > 0 && (
                <div className="space-y-2">
                  <div className="text-[11px] text-zinc-400">Choose a Nuvio profile to import:</div>
                  <div className="flex flex-wrap gap-2">
                    {nuvioProfiles.map((p) => {
                      const active = nuvioImport?.profile.profileIndex === p.profileIndex;
                      return (
                        <button
                          key={p.profileIndex}
                          type="button"
                          data-focusable="true"
                          disabled={transferLoading}
                          onClick={() => void handleNuvioPullProfile(p)}
                          className={`inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-xs font-semibold disabled:opacity-50 ${
                            active
                              ? 'border-white bg-white text-black'
                              : 'border-white/15 bg-white/5 text-zinc-200 hover:bg-white/10'
                          }`}
                        >
                          {p.avatarUrl ? (
                            <img src={p.avatarUrl} alt="" className="h-5 w-5 rounded-full object-cover" />
                          ) : (
                            <span
                              className="h-5 w-5 rounded-full"
                              style={{ backgroundColor: p.colorHex ?? '#52525b' }}
                            />
                          )}
                          <span>{p.name}</span>
                          {p.pinEnabled && <span className="text-[10px] opacity-70">PIN</span>}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </form>

            {/* Method 3: Nuvio / JSON / URL Bulk Import */}
            <div className="space-y-3 rounded-2xl border border-white/10 bg-zinc-900/70 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs font-semibold uppercase tracking-wider text-zinc-300">
                  3. Paste Nuvio / Stremio JSON or Manifest URLs
                </div>
                <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-white/15 bg-white/5 px-3 py-1.5 text-xs font-semibold text-zinc-200 hover:bg-white/10">
                  <Upload className="h-3.5 w-3.5" />
                  <span>Upload .json / .txt</span>
                  <input
                    type="file"
                    accept=".json,.txt,application/json,text/plain"
                    onChange={handleUploadBackupFile}
                    className="hidden"
                  />
                </label>
              </div>

              <textarea
                rows={4}
                value={transferPaste}
                onChange={(e) => setTransferPaste(e.target.value)}
                placeholder="Paste Nuvio plugin JSON, Stremio addonCollectionGet JSON, Citadel TV backup JSON, or one manifest.json URL per line..."
                className="w-full rounded-xl border border-white/15 bg-zinc-950/80 p-3 text-xs text-white placeholder:text-zinc-500 focus:border-white/40 focus:outline-none"
              />
              <button
                type="button"
                data-focusable="true"
                onClick={() => handleParseBulkInput(transferPaste)}
                className="rounded-xl bg-white/15 px-4 py-2 text-xs font-semibold text-white hover:bg-white hover:text-black"
              >
                Scan & Preview Addons
              </button>
            </div>

            {/* Method 4: NuvioPlusIPTV Live TV Backup JSON */}
            <div className="space-y-3 rounded-2xl border border-white/10 bg-zinc-900/70 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs font-semibold uppercase tracking-wider text-zinc-300">
                  4. Import NuvioPlusIPTV Backup JSON (Playlists &amp; Teams)
                </div>
                <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-white/15 bg-white/5 px-3 py-1.5 text-xs font-semibold text-zinc-200 hover:bg-white/10">
                  <Upload className="h-3.5 w-3.5" />
                  <span>Upload Backup .json</span>
                  <input
                    type="file"
                    accept=".json,application/json"
                    onChange={handleUploadLiveTvBackupFile}
                    className="hidden"
                  />
                </label>
              </div>
              <p className="text-[11px] text-zinc-400">
                Upload or paste <code className="rounded bg-white/10 px-1 py-0.5 text-[10px]">Nuvio Live TV backup.json</code>{' '}
                from your NuvioPlusIPTV mobile or TV app to merge M3U / Xtream playlists and followed sports teams into Citadel TV.
              </p>
              <textarea
                rows={3}
                value={liveTvBackupPaste}
                onChange={(e) => setLiveTvBackupPaste(e.target.value)}
                placeholder='Paste Nuvio Live TV backup.json contents ({"format":1,"data":{"playlists":...,"sports_mine":...}})...'
                className="w-full rounded-xl border border-white/15 bg-zinc-950/80 p-3 text-xs text-white placeholder:text-zinc-500 focus:border-white/40 focus:outline-none"
              />
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  data-focusable="true"
                  onClick={() => handleImportLiveTvBackup(liveTvBackupPaste)}
                  className="rounded-xl bg-white/15 px-4 py-2 text-xs font-semibold text-white hover:bg-white hover:text-black"
                >
                  Import Live TV Playlists &amp; Teams
                </button>
              </div>
              {liveTvBackupStatus && (
                <div className="rounded-xl border border-white/10 bg-zinc-950/70 px-3.5 py-2 text-xs text-emerald-300">
                  {liveTvBackupStatus}
                </div>
              )}
            </div>

            {transferStatus && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/10 bg-zinc-950/70 px-4 py-2.5 text-xs text-emerald-300">
                <span>{transferStatus}</span>
                {importCompleted && (
                  <button
                    type="button"
                    data-focusable="true"
                    onClick={() => setActiveTab('home')}
                    className="rounded-full bg-white px-3.5 py-1 text-xs font-bold text-black hover:bg-zinc-200"
                  >
                    Go to Library
                  </button>
                )}
              </div>
            )}

            {/* Opt-in Watch History & Debrid from Nuvio Backup */}
            {(parsedWatchHistory.length > 0 || detectedDebrid || nuvioImport) && (
              <div className="space-y-2 rounded-2xl border border-white/10 bg-zinc-900/70 p-4 text-xs">
                {nuvioImport && nuvioImport.watchlist.length > 0 && (
                  <label className="flex cursor-pointer items-center justify-between gap-3">
                    <span className="text-zinc-200">
                      Import {nuvioImport.watchlist.length} Nuvio library items into Watchlist
                    </span>
                    <input
                      type="checkbox"
                      checked={optInNuvioWatchlist}
                      onChange={(e) => setOptInNuvioWatchlist(e.target.checked)}
                      className="h-4 w-4 accent-white"
                    />
                  </label>
                )}
                {nuvioImport && nuvioImport.catalogPrefs.length > 0 && (
                  <label className="flex cursor-pointer items-center justify-between gap-3">
                    <span className="text-zinc-200">
                      Apply {nuvioImport.catalogPrefs.length} home catalog order / visibility prefs
                    </span>
                    <input
                      type="checkbox"
                      checked={optInNuvioCatalogs}
                      onChange={(e) => setOptInNuvioCatalogs(e.target.checked)}
                      className="h-4 w-4 accent-white"
                    />
                  </label>
                )}
                {nuvioImport &&
                  (nuvioImport.settings.autoPlayNext !== undefined || nuvioImport.settings.audioLanguage) && (
                    <label className="flex cursor-pointer items-center justify-between gap-3">
                      <span className="text-zinc-200">
                        Apply Nuvio playback prefs
                        {nuvioImport.settings.autoPlayNext !== undefined &&
                          ` · Autoplay next: ${nuvioImport.settings.autoPlayNext ? 'On' : 'Off'}`}
                        {nuvioImport.settings.audioLanguage &&
                          ` · Audio: ${resolvePreferredLanguage(nuvioImport.settings.audioLanguage)}`}
                      </span>
                      <input
                        type="checkbox"
                        checked={optInNuvioSettings}
                        onChange={(e) => setOptInNuvioSettings(e.target.checked)}
                        className="h-4 w-4 accent-white"
                      />
                    </label>
                  )}
                {nuvioImport && nuvioImport.collectionsCount > 0 && (
                  <div className="text-[11px] text-zinc-500">
                    Found {nuvioImport.collectionsCount} Nuvio collection(s) — their catalogs come across
                    with your addons; folder layouts stay in Nuvio.
                  </div>
                )}
                {nuvioImport && (
                  <div className="text-[11px] text-zinc-500">
                    Debrid / TMDB keys live inside your AIOStreams config URL (imported with the addon) or
                    stay on-device in Nuvio, so re-enter them under Debrid / BYOK if needed.
                  </div>
                )}
                {parsedWatchHistory.length > 0 && (
                  <label className="flex cursor-pointer items-center justify-between gap-3">
                    <span className="text-zinc-200">
                      Import {parsedWatchHistory.length} watch history / Continue Watching items
                    </span>
                    <input
                      type="checkbox"
                      checked={optInWatchHistory}
                      onChange={(e) => setOptInWatchHistory(e.target.checked)}
                      className="h-4 w-4 accent-white"
                    />
                  </label>
                )}
                {detectedDebrid && (
                  <label className="flex cursor-pointer items-center justify-between gap-3">
                    <span className="text-amber-200">
                      Import detected {detectedDebrid.provider} API key from backup
                    </span>
                    <input
                      type="checkbox"
                      checked={optInDebrid}
                      onChange={(e) => setOptInDebrid(e.target.checked)}
                      className="h-4 w-4 accent-white"
                    />
                  </label>
                )}
              </div>
            )}

            {/* Candidate Checklist */}
            {transferCandidates.length > 0 && (
              <div className="space-y-3 rounded-2xl border border-white/15 bg-zinc-950/80 p-4">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-white">
                    Detected Addons ({selectedCandidateUrls.size}/{transferCandidates.length} selected)
                  </span>
                  <button
                    type="button"
                    data-focusable="true"
                    onClick={handleImportSelectedCandidates}
                    className="rounded-full bg-white px-4 py-1.5 text-xs font-bold text-black hover:bg-zinc-200"
                  >
                    Import Selected
                  </button>
                </div>

                <div className="max-h-60 space-y-2 overflow-y-auto pr-1">
                  {transferCandidates.map((cand) => {
                    const checked = selectedCandidateUrls.has(cand.manifestUrl);
                    return (
                      <div
                        key={cand.manifestUrl}
                        className={`flex w-full items-start justify-between gap-3 rounded-xl border px-3.5 py-2.5 text-left text-xs ${
                          checked
                            ? 'border-white/50 bg-white/10'
                            : 'border-white/10 bg-zinc-900/50 opacity-60'
                        }`}
                      >
                        <div className="min-w-0 flex-1">
                          <div className="font-semibold text-white">{cand.name}</div>
                          <div
                            className="mt-1 break-all select-text cursor-text font-mono text-[11px] leading-relaxed text-zinc-300"
                            style={{ WebkitUserSelect: 'text', userSelect: 'text' }}
                            onMouseDown={(e) => e.stopPropagation()}
                            onTouchStart={(e) => e.stopPropagation()}
                          >
                            {cand.manifestUrl}
                          </div>
                        </div>
                        <button
                          type="button"
                          data-focusable="true"
                          aria-pressed={checked}
                          aria-label={`${checked ? 'Deselect' : 'Select'} ${cand.name}`}
                          onClick={() => {
                            const next = new Set(selectedCandidateUrls);
                            if (next.has(cand.manifestUrl)) next.delete(cand.manifestUrl);
                            else next.add(cand.manifestUrl);
                            setSelectedCandidateUrls(next);
                          }}
                          className="flex shrink-0 items-center gap-2 pt-0.5"
                        >
                          <span className="rounded bg-white/10 px-2 py-0.5 text-[10px] uppercase text-zinc-300">
                            {cand.kind}
                          </span>
                          <span
                            className={`flex h-5 w-5 items-center justify-center rounded-md ${
                              checked ? 'bg-white text-black' : 'border border-white/20'
                            }`}
                          >
                            {checked && <Check className="h-3.5 w-3.5" />}
                          </span>
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}

        {section === 'optimization' && (
          <div className="space-y-6">
            <div>
              <h1 className="flex items-center gap-2 text-2xl font-bold text-white">
                <Sparkles className="h-5 w-5" />
                <span>Title Optimizer</span>
              </h1>
              <p className="mt-1 text-xs leading-relaxed text-zinc-400">
                Your playlist, cleaned. Strip the clutter from every channel, movie and show title:
                4K, HD, HEVC, country tags, even emojis. One list, applied everywhere, instantly.
              </p>
            </div>

            <div className="flex items-center justify-between rounded-2xl border border-white/10 bg-zinc-900/70 px-5 py-4">
              <div>
                <div className="text-sm font-semibold text-white">Enable Title Optimizer</div>
                <div className="text-xs text-zinc-400">
                  {titleOptimizer.enabled
                    ? 'On. Your words are stripped from every title.'
                    : 'Off. Raw addon and playlist titles are shown.'}
                </div>
              </div>
              <button
                data-focusable="true"
                onClick={() =>
                  setTitleOptimizer({ ...titleOptimizer, enabled: !titleOptimizer.enabled })
                }
                className={`h-7 w-12 rounded-full p-1 transition ${
                  titleOptimizer.enabled ? 'bg-white' : 'bg-zinc-700'
                }`}
              >
                <div
                  className={`h-5 w-5 rounded-full transition ${
                    titleOptimizer.enabled ? 'translate-x-5 bg-black' : 'translate-x-0 bg-zinc-300'
                  }`}
                />
              </button>
            </div>

            <div className="rounded-2xl border border-white/10 bg-zinc-950/80 p-5">
              <div className="text-[10px] font-semibold uppercase tracking-widest text-zinc-500">
                Live Preview
              </div>
              <div className="mt-2">
                <div className="text-[11px] text-zinc-500">Before</div>
                <input
                  type="text"
                  value={sampleInput}
                  onChange={(e) => setSampleInput(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-white/10 bg-zinc-900 px-3 py-1.5 text-xs text-zinc-300"
                />
              </div>
              <div className="mt-3">
                <div className="text-[11px] text-zinc-500">After</div>
                <div className="mt-1 text-lg font-bold text-white">{previewResult.cleanTitle}</div>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <button
                data-focusable="true"
                onClick={() =>
                  setTitleOptimizer({
                    ...titleOptimizer,
                    stripCountryTags: !titleOptimizer.stripCountryTags,
                  })
                }
                className="flex items-center justify-between rounded-2xl border border-white/10 bg-zinc-900/60 px-4 py-3 text-xs"
              >
                <span className="font-medium text-white">Strip wrapped country tags (|EN|, [UK])</span>
                <span className={titleOptimizer.stripCountryTags ? 'text-emerald-400 font-bold' : 'text-zinc-500'}>
                  {titleOptimizer.stripCountryTags ? 'On' : 'Off'}
                </span>
              </button>
              <button
                data-focusable="true"
                onClick={() =>
                  setTitleOptimizer({
                    ...titleOptimizer,
                    stripEmojis: !titleOptimizer.stripEmojis,
                  })
                }
                className="flex items-center justify-between rounded-2xl border border-white/10 bg-zinc-900/60 px-4 py-3 text-xs"
              >
                <span className="font-medium text-white">Strip emojis</span>
                <span className={titleOptimizer.stripEmojis ? 'text-emerald-400 font-bold' : 'text-zinc-500'}>
                  {titleOptimizer.stripEmojis ? 'On' : 'Off'}
                </span>
              </button>
            </div>

            <div>
              <div className="text-sm font-semibold text-white">Words to remove</div>
              <p className="mt-0.5 text-xs text-zinc-400">
                Tap a word to remove it. Matching is case-insensitive (4k = 4K) and catches wrapped
                forms like (HD), [4K] or |EN|.
              </p>

              <form onSubmit={handleAddWord} className="mt-3 flex gap-2">
                <input
                  type="text"
                  value={newWord}
                  onChange={(e) => setNewWord(e.target.value)}
                  placeholder="Add custom clutter tag (e.g. CAM, PRO)"
                  className="flex-1 rounded-xl border border-white/15 bg-zinc-950/70 px-3.5 py-2 text-xs text-white placeholder:text-zinc-500"
                />
                <button
                  type="submit"
                  data-focusable="true"
                  className="inline-flex items-center gap-1 rounded-xl bg-white px-4 py-2 text-xs font-bold text-black"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>Add</span>
                </button>
              </form>

              <div className="mt-4 flex flex-wrap gap-2">
                {titleOptimizer.removeWords.map((word) => (
                  <button
                    key={word}
                    data-focusable="true"
                    onClick={() => handleRemoveWord(word)}
                    className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-zinc-900/90 px-3 py-1.5 text-xs font-semibold text-zinc-200 hover:border-white hover:bg-white hover:text-black"
                  >
                    <span>{word}</span>
                    <X className="h-3 w-3 opacity-70" />
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}

        {section === 'control_center' && (
          <div className="space-y-6">
            <div>
              <h1 className="text-2xl font-bold text-white">Control Center</h1>
              <p className="mt-1 text-xs text-zinc-400">
                Manage what you remove, lock or pin, section by section. Open a list and toggle
                Hide, Lock (PIN), or Pin.
              </p>
            </div>

            {(
              [
                { key: 'liveTv', title: 'LIVE TV', collectionDesc: 'Hide or lock built-in rows (Favorites, Recent)' },
                { key: 'movies', title: 'MOVIES', collectionDesc: 'Hide or lock built-in rows (Favorites, Continue Watching, Watched)' },
                { key: 'series', title: 'SERIES', collectionDesc: 'Hide or lock built-in rows (Favorites, Continue Watching, Watched)' },
              ] as const
            ).map((grp) => {
              const cfg = controlCenter[grp.key];
              return (
                <div
                  key={grp.key}
                  className="rounded-2xl border border-white/10 bg-zinc-900/70 p-4"
                >
                  <div className="mb-3 text-[11px] font-semibold uppercase tracking-widest text-zinc-400">
                    {grp.title}
                  </div>
                  <div className="divide-y divide-white/5">
                    <div className="flex items-center justify-between py-2.5">
                      <div>
                        <div className="text-sm font-semibold text-white">Categories</div>
                        <div className="text-xs text-zinc-400">
                          Hide, lock or pin categories ({cfg.pinnedCategories.length} pinned · {cfg.hiddenCategories.length} hidden)
                        </div>
                      </div>
                      <button
                        data-focusable="true"
                        onClick={() =>
                          setManagingCc({ group: grp.key, groupLabel: grp.title, target: 'Categories' })
                        }
                        className="rounded-full bg-white/10 px-4 py-1.5 text-xs font-semibold text-white hover:bg-white hover:text-black"
                      >
                        Manage
                      </button>
                    </div>

                    <div className="flex items-center justify-between py-2.5">
                      <div>
                        <div className="text-sm font-semibold text-white">Items</div>
                        <div className="text-xs text-zinc-400">
                          Restore, unlock or unpin individual items ({cfg.hiddenItems.length} hidden)
                        </div>
                      </div>
                      <button
                        data-focusable="true"
                        onClick={() =>
                          setManagingCc({ group: grp.key, groupLabel: grp.title, target: 'Items' })
                        }
                        className="rounded-full bg-white/10 px-4 py-1.5 text-xs font-semibold text-white hover:bg-white hover:text-black"
                      >
                        Manage
                      </button>
                    </div>

                    <div className="flex items-center justify-between py-2.5">
                      <div>
                        <div className="text-sm font-semibold text-white">My Collection</div>
                        <div className="text-xs text-zinc-400">{grp.collectionDesc}</div>
                      </div>
                      <button
                        data-focusable="true"
                        onClick={() =>
                          setManagingCc({ group: grp.key, groupLabel: grp.title, target: 'My Collection' })
                        }
                        className="rounded-full bg-white/10 px-4 py-1.5 text-xs font-semibold text-white hover:bg-white hover:text-black"
                      >
                        Manage
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}

            {managingCc && (
              <div className="rounded-2xl border border-white/20 bg-zinc-950/90 p-5">
                <div className="flex items-center justify-between">
                  <div className="text-sm font-bold text-white">
                    {managingCc.groupLabel} · {managingCc.target}
                  </div>
                  <button
                    data-focusable="true"
                    onClick={() => setManagingCc(null)}
                    className="rounded-full bg-white/10 p-1 text-zinc-300"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
                <div className="mt-3 space-y-2">
                  {(managingCc.target === 'My Collection'
                    ? ['Favorites', 'Continue Watching', 'Watched']
                    : ['Sports', 'Sci-Fi', 'Drama', '4K HDR', 'Action']
                  ).map((rowName) => {
                    const sec = controlCenter[managingCc.group];
                    const hideField =
                      managingCc.target === 'My Collection' ? 'hiddenRows' : 'hiddenCategories';
                    const lockField =
                      managingCc.target === 'My Collection' ? 'lockedRows' : 'lockedCategories';
                    const isHidden = sec[hideField].includes(rowName);
                    const isLocked = sec[lockField].includes(rowName);

                    return (
                      <div
                        key={rowName}
                        className="flex items-center justify-between rounded-xl border border-white/10 bg-zinc-900/70 px-3.5 py-2.5 text-xs"
                      >
                        <span className="font-medium text-white">{rowName}</span>
                        <div className="flex gap-2">
                          <button
                            data-focusable="true"
                            onClick={() => toggleCcItem(managingCc.group, hideField, rowName)}
                            className={`rounded-lg px-2.5 py-1 font-semibold ${
                              isHidden ? 'bg-rose-500/20 text-rose-300' : 'bg-white/10 text-zinc-300'
                            }`}
                          >
                            {isHidden ? 'Hidden' : 'Hide'}
                          </button>
                          <button
                            data-focusable="true"
                            onClick={() => toggleCcItem(managingCc.group, lockField, rowName)}
                            className={`rounded-lg px-2.5 py-1 font-semibold ${
                              isLocked ? 'bg-amber-500/20 text-amber-300' : 'bg-white/10 text-zinc-300'
                            }`}
                          >
                            {isLocked ? 'Locked' : 'Lock'}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}

        {section === 'playlists' && (
          <div className="space-y-6">
            <div>
              <h1 className="text-2xl font-bold text-white">Stremio, Nuvio, Debrid & Playlists</h1>
              <p className="mt-1 text-xs text-zinc-400">
                Connect AIOStreams, AIOMetadata, PlavioHD, Real-Debrid / TorBox, and BYO M3U or Xtream guides.
              </p>
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-white/10 bg-white/[0.04] px-3.5 py-2.5 text-xs">
                <div className="flex flex-wrap items-center gap-2 text-zinc-300">
                  <span>
                    Profile: <strong className="text-white">{activeProfile?.name ?? 'Default'}</strong> &mdash; Add-ons &amp; playlists here belong only to this profile.
                  </span>
                  {cloudUserId ? (
                    unsyncedLocalAddonsCount > 0 ? (
                      <span className="rounded-full bg-amber-500/20 px-2 py-0.5 text-[10px] font-bold text-amber-200">
                        {unsyncedLocalAddonsCount} unsynced local add-on{unsyncedLocalAddonsCount === 1 ? '' : 's'}
                      </span>
                    ) : cloudSyncStatus === 'error' ? (
                      <span className="rounded-full bg-rose-500/20 px-2 py-0.5 text-[10px] font-bold text-rose-200">
                        Sync error{cloudSyncError ? `: ${cloudSyncError}` : ''}
                      </span>
                    ) : cloudSyncStatus === 'syncing' ? (
                      <span className="rounded-full bg-sky-500/20 px-2 py-0.5 text-[10px] font-bold text-sky-200">
                        Syncing...
                      </span>
                    ) : (
                      <span className="rounded-full bg-emerald-500/20 px-2 py-0.5 text-[10px] font-bold text-emerald-200">
                        Synced to Cloud
                      </span>
                    )
                  ) : (
                    <span className="rounded-full bg-white/10 px-2 py-0.5 text-[10px] font-semibold text-zinc-300">
                      Local only &mdash; sign in under Profiles
                    </span>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {cloudUserId && (
                    <>
                      <button
                        type="button"
                        data-focusable="true"
                        disabled={cloudSyncStatus === 'syncing'}
                        onClick={() => {
                          setAddonMsg('Pushing add-ons & settings to Cloud...');
                          void pushActiveProfileToCloud()
                            .then(() =>
                              setAddonMsg("Pushed this device's add-ons & settings to Cloud."),
                            )
                            .catch((err) =>
                              setAddonMsg(
                                err instanceof Error ? err.message : 'Failed to push to Cloud.',
                              ),
                            );
                        }}
                        className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 font-semibold transition disabled:opacity-50 ${
                          unsyncedLocalAddonsCount > 0
                            ? 'border-amber-400/50 bg-amber-400 text-black hover:bg-amber-300'
                            : 'border-emerald-400/35 bg-emerald-500/15 text-emerald-200 hover:bg-emerald-500/25'
                        }`}
                      >
                        <Upload className="h-3.5 w-3.5" />
                        <span>Push Add-ons to Cloud</span>
                      </button>
                      <button
                        type="button"
                        data-focusable="true"
                        disabled={cloudSyncStatus === 'syncing'}
                        onClick={() => {
                          setAddonMsg('Pulling latest add-ons & settings from Cloud...');
                          void pullActiveProfileFromCloud()
                            .then(() =>
                              setAddonMsg('Pulled latest add-ons & settings from Cloud.'),
                            )
                            .catch((err) =>
                              setAddonMsg(
                                err instanceof Error ? err.message : 'Failed to pull from Cloud.',
                              ),
                            );
                        }}
                        className="inline-flex items-center gap-1.5 rounded-full border border-sky-400/35 bg-sky-500/10 px-3 py-1 font-semibold text-sky-200 transition hover:bg-sky-500/20 disabled:opacity-50"
                      >
                        <Cloud className="h-3.5 w-3.5" />
                        <span>Pull from Cloud</span>
                      </button>
                    </>
                  )}
                  {profiles.length > 1 && (
                    <button
                      type="button"
                      data-focusable="true"
                      onClick={() => setShowCopyAddonsModal(true)}
                      className="inline-flex items-center gap-1.5 rounded-full border border-white/20 bg-white/10 px-3 py-1 font-semibold text-white transition hover:bg-white/20"
                    >
                      <Copy className="h-3.5 w-3.5" />
                      <span>Copy Add-ons Between Profiles</span>
                    </button>
                  )}
                </div>
              </div>
            </div>

            <div className="space-y-3 rounded-2xl border border-white/10 bg-zinc-900/70 p-4">
              <div className="flex items-center justify-between">
                <div className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
                  Stremio & Nuvio Addons
                </div>
                <button
                  type="button"
                  data-focusable="true"
                  onClick={() => void handleRefreshAllManifests()}
                  className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/5 px-3 py-1 text-[11px] font-semibold text-zinc-200 hover:bg-white/15"
                >
                  <RefreshCw className="h-3 w-3" />
                  <span>Refresh Manifests</span>
                </button>
              </div>
              <form onSubmit={handleInstallAddon} className="flex flex-wrap gap-2">
                <input
                  type="url"
                  value={addonUrl}
                  onChange={(e) => setAddonUrl(e.target.value)}
                  placeholder="https://addon-host/manifest.json"
                  className="flex-1 rounded-xl border border-white/15 bg-zinc-950/70 px-3.5 py-2 text-xs text-white"
                />
                <select
                  value={addonKind}
                  onChange={(e) => setAddonKind(e.target.value as InstalledAddon['kind'])}
                  className="rounded-xl border border-white/15 bg-zinc-950/70 px-3 py-2 text-xs text-white"
                >
                  <option value="stremio">Stremio</option>
                  <option value="nuvio">Nuvio / PlavioHD</option>
                  <option value="sports">Sports Addon</option>
                </select>
                <button
                  type="button"
                  data-focusable="true"
                  disabled={addonTestBusy}
                  onClick={() => void handleTestAddonManifest()}
                  className="rounded-xl border border-white/15 bg-white/5 px-4 py-2 text-xs font-semibold text-zinc-200 hover:bg-white/10 disabled:opacity-60"
                >
                  {addonTestBusy ? 'Testing...' : 'Test URL'}
                </button>
                <button
                  type="submit"
                  data-focusable="true"
                  className="rounded-xl bg-white px-4 py-2 text-xs font-bold text-black"
                >
                  Install
                </button>
              </form>
              {addonTestMsg && (
                <div className="text-xs text-zinc-300 break-words">{addonTestMsg}</div>
              )}
              {addonMsg && <div className="text-xs text-emerald-300">{addonMsg}</div>}

              {recommendedSportsAddons.length > 0 && (
                <div className="space-y-2 rounded-xl border border-emerald-400/20 bg-emerald-500/5 p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-emerald-200/90">
                      Recommended Sports Add-ons
                    </div>
                    <span className="text-[10px] text-zinc-500">
                      One-click manifest presets · kept updatable from the Worker
                    </span>
                  </div>
                  {recommendedSportsAddons.map((preset) => {
                    const installed = findInstalledSportsPreset(addons, preset);
                    const busy = sportsPresetBusyId === preset.id;
                    return (
                      <div
                        key={preset.id}
                        className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/10 bg-zinc-950/60 px-3.5 py-3 text-xs"
                      >
                        <div className="min-w-0 flex-1 pr-2">
                          <div className="flex flex-wrap items-center gap-2 font-semibold text-white">
                            <Trophy className="h-3.5 w-3.5 text-amber-300" />
                            <span>{preset.name}</span>
                            {preset.badge && (
                              <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold text-amber-200">
                                {preset.badge}
                              </span>
                            )}
                            {installed && (
                              <span
                                className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                                  installed.enabled
                                    ? 'bg-emerald-500/20 text-emerald-200'
                                    : 'bg-white/10 text-zinc-300'
                                }`}
                              >
                                {installed.enabled ? 'Installed' : 'Installed · Disabled'}
                              </span>
                            )}
                          </div>
                          <div className="mt-1 text-[11px] text-zinc-400">
                            {preset.description}
                          </div>
                          <div
                            className="mt-1 break-all select-text cursor-text font-mono text-[10px] leading-relaxed text-zinc-400"
                            style={{ WebkitUserSelect: 'text', userSelect: 'text' }}
                            onMouseDown={(e) => e.stopPropagation()}
                            onTouchStart={(e) => e.stopPropagation()}
                          >
                            {preset.manifestUrl}
                          </div>
                        </div>
                        <button
                          type="button"
                          data-focusable="true"
                          disabled={busy}
                          onClick={() => void handleInstallSportsPreset(preset)}
                          className={`shrink-0 rounded-full px-4 py-1.5 text-[11px] font-bold transition disabled:opacity-60 ${
                            installed?.enabled
                              ? 'border border-white/15 bg-white/5 text-zinc-200 hover:bg-white/10'
                              : 'bg-white text-black hover:bg-zinc-200'
                          }`}
                        >
                          {busy
                            ? 'Installing...'
                            : installed
                              ? installed.enabled
                                ? 'Refresh / Reinstall'
                                : 'Enable'
                              : 'Install'}
                        </button>
                      </div>
                    );
                  })}
                  {sportsPresetMsg && (
                    <div className="text-[11px] text-emerald-300">{sportsPresetMsg}</div>
                  )}
                </div>
              )}

              <div className="space-y-2 pt-1">
                {addons.map((a, idx) => {
                  const configureUrl = getAddonConfigureUrl(a);
                  const isDropTarget = addonDragOverIdx === idx && addonDragIdx !== idx;
                  const isCopied = copiedAddonUrlId === a.id;
                  return (
                    <div
                      key={a.id}
                      onDragOver={(e) => {
                        if (addons.length <= 1) return;
                        e.preventDefault();
                        e.dataTransfer.dropEffect = 'move';
                        if (addonDragOverIdx !== idx) setAddonDragOverIdx(idx);
                      }}
                      onDrop={(e) => {
                        e.preventDefault();
                        if (addonDragIdx !== null && addonDragIdx !== idx) {
                          moveAddon(addonDragIdx, idx);
                        }
                        setAddonDragIdx(null);
                        setAddonDragOverIdx(null);
                      }}
                      className={`flex flex-wrap items-start justify-between gap-3 rounded-xl border bg-zinc-950/60 px-3.5 py-2.5 text-xs transition ${
                        isDropTarget
                          ? 'border-white/50 bg-white/10 ring-2 ring-white/40'
                          : 'border-white/10'
                      } ${addonDragIdx === idx ? 'opacity-60' : ''}`}
                    >
                      <div className="flex min-w-0 flex-1 basis-[240px] items-start gap-2.5">
                        {addons.length > 1 && (
                          <div
                            draggable
                            onDragStart={(e) => {
                              setAddonDragIdx(idx);
                              e.dataTransfer.effectAllowed = 'move';
                              e.dataTransfer.setData('text/plain', String(idx));
                            }}
                            onDragEnd={() => {
                              setAddonDragIdx(null);
                              setAddonDragOverIdx(null);
                            }}
                            className="mt-0.5 shrink-0 cursor-grab text-zinc-500 hover:text-zinc-300 active:cursor-grabbing"
                            title="Drag to reorder"
                          >
                            <GripVertical className="h-4 w-4" />
                          </div>
                        )}
                        <div className="min-w-0 flex-1">
                          <div className="truncate font-semibold text-white">{a.name}</div>
                          <div
                            className="mt-1 break-all select-text cursor-text rounded-lg border border-white/10 bg-black/35 px-2.5 py-1.5 font-mono text-[11px] leading-relaxed text-zinc-300"
                            style={{ WebkitUserSelect: 'text', userSelect: 'text' }}
                            onMouseDown={(e) => e.stopPropagation()}
                            onTouchStart={(e) => e.stopPropagation()}
                            onDoubleClick={(e) => {
                              try {
                                const sel = window.getSelection();
                                if (!sel) return;
                                const range = document.createRange();
                                range.selectNodeContents(e.currentTarget);
                                sel.removeAllRanges();
                                sel.addRange(range);
                              } catch {
                                // ignore selection errors
                              }
                            }}
                            title={a.manifestUrl}
                          >
                            {a.manifestUrl}
                          </div>
                        </div>
                      </div>
                      <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          data-focusable="true"
                          onClick={() => copyAddonManifestUrl(a.id, a.manifestUrl)}
                          title={`Copy ${a.name} manifest URL`}
                          aria-label={`Copy ${a.name} manifest URL`}
                          className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-semibold transition ${
                            isCopied
                              ? 'border-emerald-400/40 bg-emerald-500/20 text-emerald-200'
                              : 'border-white/15 bg-white/10 text-zinc-200 hover:bg-white/20 hover:text-white'
                          }`}
                        >
                          {isCopied ? (
                            <Check className="h-3 w-3" />
                          ) : (
                            <Copy className="h-3 w-3" />
                          )}
                          <span>{isCopied ? 'Copied' : 'Copy URL'}</span>
                        </button>
                        {addons.length > 1 && (
                          <div className="flex items-center gap-0.5 pr-1">
                            <button
                              type="button"
                              data-focusable="true"
                              disabled={idx === 0}
                              onClick={() => moveAddon(idx, idx - 1)}
                              title="Move up"
                              aria-label={`Move ${a.name} up`}
                              className="rounded-lg bg-white/10 p-1.5 text-zinc-200 hover:bg-white/20 disabled:opacity-30"
                            >
                              <ArrowUp className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              data-focusable="true"
                              disabled={idx === addons.length - 1}
                              onClick={() => moveAddon(idx, idx + 1)}
                              title="Move down"
                              aria-label={`Move ${a.name} down`}
                              className="rounded-lg bg-white/10 p-1.5 text-zinc-200 hover:bg-white/20 disabled:opacity-30"
                            >
                              <ArrowDown className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        )}
                        {configureUrl && (
                          <a
                            href={configureUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            data-focusable="true"
                            title={`Configure ${a.name}`}
                            className="inline-flex items-center gap-1 rounded-full border border-sky-400/35 bg-sky-500/10 px-2.5 py-1 text-[11px] font-semibold text-sky-200 transition hover:bg-sky-500/20 hover:text-white"
                          >
                            <ExternalLink className="h-3 w-3" />
                            <span>Configure</span>
                          </a>
                        )}
                        <select
                          value={a.kind}
                          onChange={(e) =>
                            setAddons(
                              addons.map((x) =>
                                x.id === a.id
                                  ? { ...x, kind: e.target.value as InstalledAddon['kind'] }
                                  : x,
                              ),
                            )
                          }
                          className="rounded-xl border border-white/15 bg-zinc-900 px-2.5 py-1 text-[11px] font-medium text-zinc-200"
                        >
                          <option value="stremio">Stremio</option>
                          <option value="nuvio">Nuvio / Plavio</option>
                          <option value="sports">Sports Addon</option>
                        </select>
                        <button
                          data-focusable="true"
                          onClick={() =>
                            setAddons(
                              addons.map((x) => (x.id === a.id ? { ...x, enabled: !x.enabled } : x)),
                            )
                          }
                          className={`rounded-full px-3 py-1 font-semibold ${
                            a.enabled ? 'bg-white text-black' : 'bg-white/10 text-zinc-400'
                          }`}
                        >
                          {a.enabled ? 'Enabled' : 'Disabled'}
                        </button>
                        <button
                          data-focusable="true"
                          onClick={() => setAddons(addons.filter((x) => x.id !== a.id))}
                          className="rounded-lg p-1 text-zinc-500 hover:text-rose-400"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="space-y-3 rounded-2xl border border-white/10 bg-zinc-900/70 p-4">
              <div className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
                Debrid Provider (Real-Debrid / TorBox)
              </div>
              <div className="flex flex-wrap gap-2">
                <select
                  value={debrid.provider}
                  onChange={(e) =>
                    setDebrid({ ...debrid, provider: e.target.value as DebridProvider })
                  }
                  className="rounded-xl border border-white/15 bg-zinc-950/70 px-3 py-2 text-xs text-white"
                >
                  <option value="real-debrid">Real-Debrid</option>
                  <option value="torbox">TorBox</option>
                </select>
                <input
                  type="password"
                  value={debrid.apiKey}
                  onChange={(e) => setDebrid({ ...debrid, apiKey: e.target.value })}
                  placeholder="Paste API Token"
                  className="flex-1 rounded-xl border border-white/15 bg-zinc-950/70 px-3.5 py-2 text-xs text-white"
                />
                <button
                  data-focusable="true"
                  onClick={() => void handleVerifyDebrid()}
                  className="rounded-xl bg-white px-4 py-2 text-xs font-bold text-black"
                >
                  Verify & Save
                </button>
              </div>
              {debridMsg && (
                <div className="flex items-center gap-1.5 text-xs text-emerald-300">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  <span>{debridMsg}</span>
                </div>
              )}
            </div>

            <form
              onSubmit={handleAddPlaylist}
              className="space-y-3 rounded-2xl border border-white/10 bg-zinc-900/70 p-4"
            >
              <div className="flex items-center justify-between">
                <div className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
                  BYO M3U / Xtream Sports & Live TV
                </div>
                <span className="text-[11px] text-zinc-400">
                  {byoChannels.length} channels loaded
                </span>
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                <input
                  type="text"
                  value={plName}
                  onChange={(e) => setPlName(e.target.value)}
                  placeholder="Playlist label"
                  className="rounded-xl border border-white/15 bg-zinc-950/70 px-3 py-2 text-xs text-white"
                />
                <select
                  value={plKind}
                  onChange={(e) => setPlKind(e.target.value as 'm3u' | 'xtream')}
                  className="rounded-xl border border-white/15 bg-zinc-950/70 px-3 py-2 text-xs text-white"
                >
                  <option value="m3u">M3U URL</option>
                  <option value="xtream">Xtream Codes</option>
                </select>
                <button
                  type="submit"
                  data-focusable="true"
                  className="rounded-xl bg-white px-4 py-2 text-xs font-bold text-black"
                >
                  Add Playlist
                </button>
              </div>

              {plKind === 'm3u' ? (
                <input
                  type="url"
                  value={plUrl}
                  onChange={(e) => setPlUrl(e.target.value)}
                  placeholder="https://example.com/playlist.m3u8"
                  className="w-full rounded-xl border border-white/15 bg-zinc-950/70 px-3 py-2 text-xs text-white"
                />
              ) : (
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                  <input
                    type="url"
                    value={xtServer}
                    onChange={(e) => setXtServer(e.target.value)}
                    placeholder="http://server:port"
                    className="rounded-xl border border-white/15 bg-zinc-950/70 px-3 py-2 text-xs text-white"
                  />
                  <input
                    type="text"
                    value={xtUser}
                    onChange={(e) => setXtUser(e.target.value)}
                    placeholder="Username"
                    className="rounded-xl border border-white/15 bg-zinc-950/70 px-3 py-2 text-xs text-white"
                  />
                  <input
                    type="password"
                    value={xtPass}
                    onChange={(e) => setXtPass(e.target.value)}
                    placeholder="Password"
                    className="rounded-xl border border-white/15 bg-zinc-950/70 px-3 py-2 text-xs text-white"
                  />
                </div>
              )}
              {plMsg && <div className="text-xs text-emerald-300">{plMsg}</div>}
            </form>

            {/* EPG Guide Sources (XMLTV / .xml.gz) */}
            <form
              onSubmit={handleAddEpgSource}
              className="space-y-3 rounded-2xl border border-white/10 bg-zinc-900/70 p-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
                  EPG Guide Sources (XMLTV / .xml.gz)
                </div>
                <span className="text-[11px] text-zinc-400">
                  {epgSources.filter((s) => s.enabled).length} enabled
                </span>
              </div>
              <p className="text-[11px] text-zinc-400">
                Xtream Codes playlists automatically include their built-in <code className="rounded bg-white/10 px-1 py-0.5 text-[10px]">xmltv.php</code> guide. Add extra XMLTV or <code className="rounded bg-white/10 px-1 py-0.5 text-[10px]">.xml.gz</code> feeds here.
              </p>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                <input
                  type="text"
                  value={epgName}
                  onChange={(e) => setEpgName(e.target.value)}
                  placeholder="Guide label (optional)"
                  className="rounded-xl border border-white/15 bg-zinc-950/70 px-3 py-2 text-xs text-white"
                />
                <input
                  type="url"
                  value={epgUrl}
                  onChange={(e) => setEpgUrl(e.target.value)}
                  placeholder="https://example.com/epg.xml.gz"
                  className="rounded-xl border border-white/15 bg-zinc-950/70 px-3 py-2 text-xs text-white"
                />
                <button
                  type="submit"
                  data-focusable="true"
                  className="rounded-xl bg-white px-4 py-2 text-xs font-bold text-black"
                >
                  Add EPG Source
                </button>
              </div>
              {epgSources.length > 0 && (
                <div className="space-y-1.5 pt-1">
                  {epgSources.map((src) => (
                    <div
                      key={src.id}
                      className="flex items-center justify-between gap-2 rounded-xl border border-white/10 bg-zinc-950/60 px-3 py-2 text-xs"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="truncate font-semibold text-white">{src.name}</div>
                        <div className="truncate text-[11px] text-zinc-400">{src.url}</div>
                      </div>
                      <button
                        type="button"
                        data-focusable="true"
                        onClick={() =>
                          setEpgSources(
                            epgSources.map((s) =>
                              s.id === src.id ? { ...s, enabled: !s.enabled } : s,
                            ),
                          )
                        }
                        className={`rounded-full px-2.5 py-1 text-[10px] font-bold ${
                          src.enabled ? 'accent-bg' : 'bg-zinc-800 text-zinc-400'
                        }`}
                      >
                        {src.enabled ? 'On' : 'Off'}
                      </button>
                      <button
                        type="button"
                        data-focusable="true"
                        onClick={() => setEpgSources(epgSources.filter((s) => s.id !== src.id))}
                        className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-1.5 text-rose-200 hover:bg-rose-500/20"
                        title="Remove EPG source"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
              {epgMsg && <div className="text-xs text-emerald-300">{epgMsg}</div>}
            </form>
          </div>
        )}

        {section === 'sports' && (
          <div className="space-y-5">
            <h1 className="text-2xl font-bold text-white">Sports Hub Sources</h1>
            <div className="flex items-center justify-between rounded-2xl border border-white/10 bg-zinc-900/70 px-5 py-4">
              <div>
                <div className="text-sm font-semibold text-white">
                  Enable Public FTA GitHub Fallback Lists
                </div>
                <div className="text-xs text-zinc-400">
                  Uses iptv-org/iptv, Free-TV/IPTV, and Romaxa55/world_ip_tv validated every 30
                  minutes by Cloudflare Worker Cron as tier-2 fallback behind your BYO playlists.
                </div>
              </div>
              <button
                data-focusable="true"
                onClick={() => setIncludeFtaFallback(!includeFtaFallback)}
                className={`rounded-full px-4 py-1.5 text-xs font-bold ${
                  includeFtaFallback ? 'bg-white text-black' : 'bg-zinc-800 text-zinc-400'
                }`}
              >
                {includeFtaFallback ? 'On' : 'Off'}
              </button>
            </div>
          </div>
        )}

        {/* Expanded Nuvio + Mtivi Playback Controls */}
        {section === 'playback' && (
          <div className="space-y-5">
            <div>
              <h1 className="text-2xl font-bold text-white">Playback & Proxy</h1>
              <p className="mt-1 text-xs text-zinc-400">
                Tune stream sort order, audio transmux bridge, X-Ray behavior, and ExoPlayer decoding.
              </p>
            </div>

            <div className="rounded-2xl border border-emerald-500/25 bg-emerald-500/10 px-4 py-3 text-xs text-emerald-100">
              <div className="font-semibold">Stream Sort Priority</div>
              <div className="mt-0.5 text-emerald-100/80">
                1. Cached Debrid &rarr; 2. Preferred Language &rarr; 3. Highest Resolution &rarr; 4. Quality &amp; File Size
              </div>
            </div>

            <div className="divide-y divide-white/10 rounded-2xl border border-white/10 bg-zinc-900/70">
              <div className="flex items-center justify-between px-5 py-3.5 text-xs">
                <div>
                  <div className="font-semibold text-white">Default Max Quality</div>
                  <div className="text-zinc-400">Auto-select streams up to this resolution</div>
                </div>
                <select
                  value={playback.maxQuality}
                  onChange={(e) =>
                    setPlayback({
                      ...playback,
                      maxQuality: e.target.value as typeof playback.maxQuality,
                    })
                  }
                  className="rounded-xl border border-white/15 bg-zinc-950 px-3 py-1.5 text-xs text-white"
                >
                  <option value="auto">Auto (Best Available)</option>
                  <option value="4k">4K UHD</option>
                  <option value="1080p">1080p FHD</option>
                  <option value="720p">720p HD</option>
                </select>
              </div>

              <div className="flex items-center justify-between px-5 py-3.5 text-xs">
                <div>
                  <div className="font-semibold text-white">Preferred Audio Language</div>
                  <div className="text-zinc-400">
                    Ranks preferred-language streams first and selects matching audio tracks (defaults to your device language)
                  </div>
                </div>
                <select
                  value={playback.preferredAudioLang || 'device'}
                  onChange={(e) => setPlayback({ ...playback, preferredAudioLang: e.target.value })}
                  className="rounded-xl border border-white/15 bg-zinc-950 px-3 py-1.5 text-xs text-white"
                >
                  <option value="device">
                    Device Language (Auto — {resolvePreferredLanguage('device', getDeviceLocale())})
                  </option>
                  {SUPPORTED_AUDIO_LANGUAGES.map((lang) => (
                    <option key={lang} value={lang}>
                      {lang}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-2.5 px-5 py-3.5 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="font-semibold text-white">Preferred Audio Languages</div>
                    <div className="text-zinc-400">
                      Pick one or more languages to keep in your Audio &amp; Versions pickers
                    </div>
                  </div>
                  <button
                    type="button"
                    data-focusable="true"
                    onClick={() =>
                      setPlayback({
                        ...playback,
                        onlyShowPreferredAudioLanguages: !playback.onlyShowPreferredAudioLanguages,
                      })
                    }
                    className={`rounded-full px-3 py-1 text-[11px] font-bold transition ${
                      playback.onlyShowPreferredAudioLanguages
                        ? 'accent-bg'
                        : 'bg-zinc-800 text-zinc-400 hover:text-white'
                    }`}
                  >
                    {playback.onlyShowPreferredAudioLanguages ? 'Only Show Preferred: On' : 'Only Show Preferred: Off'}
                  </button>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {SUPPORTED_AUDIO_LANGUAGES.map((lang) => {
                    const effectiveList = playback.preferredAudioLanguages?.length
                      ? playback.preferredAudioLanguages
                      : [resolvePreferredLanguage(playback.preferredAudioLang || 'device', getDeviceLocale())];
                    const selected = effectiveList.includes(lang);
                    return (
                      <button
                        key={lang}
                        type="button"
                        data-focusable="true"
                        onClick={() => {
                          const next = selected
                            ? effectiveList.filter((l) => l !== lang)
                            : [...effectiveList, lang];
                          if (next.length === 0) return;
                          setPlayback({
                            ...playback,
                            preferredAudioLanguages: next,
                            preferredAudioLang: next[0],
                          });
                        }}
                        className={`rounded-full border px-2.5 py-1 text-[11px] font-semibold transition ${
                          selected
                            ? 'border-white/60 accent-bg'
                            : 'border-white/10 bg-zinc-950/70 text-zinc-300 hover:border-white/30 hover:text-white'
                        }`}
                      >
                        {lang}
                      </button>
                    );
                  })}
                </div>
                <div className="flex items-center justify-between pt-2">
                  <div>
                    <div className="font-semibold text-white">Keep Original Show / Film Language</div>
                    <div className="text-[11px] text-zinc-400">
                      Always keep the title&apos;s original audio track visible alongside your preferred language (e.g. English dub + original)
                    </div>
                  </div>
                  <button
                    type="button"
                    data-focusable="true"
                    onClick={() =>
                      setPlayback({
                        ...playback,
                        includeOriginalAudio: playback.includeOriginalAudio === false,
                      })
                    }
                    className={`rounded-full px-3 py-1 text-[11px] font-bold transition ${
                      playback.includeOriginalAudio !== false
                        ? 'accent-bg'
                        : 'bg-zinc-800 text-zinc-400 hover:text-white'
                    }`}
                  >
                    {playback.includeOriginalAudio !== false ? 'On' : 'Off'}
                  </button>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-3.5 text-xs">
                <div>
                  <div className="font-semibold text-white">Volume Amplifier (Audio Boost)</div>
                  <div className="text-zinc-400">
                    Boosts quiet streams &amp; levels surround downmixes (default +10 dB). Managed here in Settings to keep playback controls clean.
                  </div>
                </div>
                <div className="flex gap-1.5">
                  {([0, 4, 6, 10, 14] as const).map((db) => (
                    <button
                      key={db}
                      type="button"
                      data-focusable="true"
                      onClick={() => setPlayback({ ...playback, audioBoostDb: db })}
                      className={`rounded-lg px-2.5 py-1 text-[11px] font-bold ${
                        (playback.audioBoostDb ?? 10) === db
                          ? 'bg-white text-black'
                          : 'bg-white/10 text-zinc-300 hover:text-white'
                      }`}
                    >
                      {db === 0 ? 'Off' : `+${db} dB`}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex items-center justify-between px-5 py-3.5 text-xs">
                <div>
                  <div className="font-semibold text-white">X-Ray Recognition Engine</div>
                  <div className="text-zinc-400">
                    Local Face ID uses 128-D facial-geometry matching (fast, accurate, no API key);
                    Cloud Vision LLM handles animated/CGI/masked roles
                  </div>
                </div>
                <select
                  value={playback.xrayEngine ?? 'hybrid_face_id'}
                  onChange={(e) =>
                    setPlayback({
                      ...playback,
                      xrayEngine: e.target.value as NonNullable<typeof playback.xrayEngine>,
                    })
                  }
                  className="rounded-xl border border-white/15 bg-zinc-950 px-3 py-1.5 text-xs text-white"
                >
                  <option value="hybrid_face_id">Local Face ID + AI Fallback (Recommended)</option>
                  <option value="face_id_only">Local Face ID Only (On-Device)</option>
                  <option value="vision_llm">Cloud Vision LLM Only (Groq / Gemini / Workers AI)</option>
                </select>
              </div>

              <div className="flex items-center justify-between px-5 py-3.5 text-xs">
                <div>
                  <div className="font-semibold text-white">Default External Player (Browser Fallback)</div>
                  <div className="text-zinc-400">
                    Used when launching Dolby AC3 / EAC3 / DTS / MKV files directly in native apps
                  </div>
                </div>
                <select
                  value={playback.externalPlayer ?? 'builtin'}
                  onChange={(e) =>
                    setPlayback({
                      ...playback,
                      externalPlayer: e.target.value as NonNullable<typeof playback.externalPlayer>,
                    })
                  }
                  className="rounded-xl border border-white/15 bg-zinc-950 px-3 py-1.5 text-xs text-white"
                >
                  <option value="builtin">
                    Built-In (Movi WebCodecs — MKV/HEVC/Dolby in iPad &amp; Web)
                  </option>
                  <option value="vlc">VLC Media Player</option>
                  <option value="infuse">Infuse (iOS / macOS)</option>
                  <option value="outplayer">Outplayer (iOS Free)</option>
                  <option value="vidhub">VidHub (iOS / Apple TV)</option>
                  <option value="iina">IINA (macOS)</option>
                  <option value="mpv">MPV</option>
                </select>
              </div>

              <div className="flex items-center justify-between px-5 py-3.5 text-xs">
                <div>
                  <div className="font-semibold text-white">Windows Desktop App Video Engine</div>
                  <div className="text-zinc-400">
                    Choose In-Window Local HLS+NVENC (with live X-Ray &amp; hover thumbnails) or Native MPV
                    (Stremio/Nuvio direct GPU playback for all 4K HDR/DV/Atmos MKVs)
                  </div>
                </div>
                <select
                  value={playback.desktopPlayerEngine ?? 'builtin_hls'}
                  onChange={(e) =>
                    setPlayback({
                      ...playback,
                      desktopPlayerEngine: e.target.value as 'builtin_hls' | 'native_mpv',
                    })
                  }
                  className="rounded-xl border border-white/15 bg-zinc-950 px-3 py-1.5 text-xs text-white"
                >
                  <option value="builtin_hls">Built-in Local HLS + NVENC</option>
                  <option value="native_mpv">Native MPV Engine (Stremio/Nuvio)</option>
                </select>
              </div>

              <div className="flex items-center justify-between px-5 py-3.5 text-xs">
                <div>
                  <div className="font-semibold text-white">Up Next Autoplay Countdown</div>
                  <div className="text-zinc-400">Seconds before advancing to the next episode</div>
                </div>
                <select
                  value={playback.autoPlayCountdownSec ?? 10}
                  onChange={(e) =>
                    setPlayback({ ...playback, autoPlayCountdownSec: Number(e.target.value) })
                  }
                  className="rounded-xl border border-white/15 bg-zinc-950 px-3 py-1.5 text-xs text-white"
                >
                  <option value={5}>5 seconds</option>
                  <option value={10}>10 seconds</option>
                  <option value={15}>15 seconds</option>
                </select>
              </div>

              {(
                [
                  {
                    key: 'preferCachedDebrid',
                    title: 'Prefer Cached Debrid Streams First',
                    desc: 'Sort [RD+] / [TB+] instant streams to the top of Versions',
                  },
                  {
                    key: 'preferWebSafeAudio',
                    title: 'Prioritize Web-Safe Audio in Browser (Opt-in)',
                    desc: 'Optional override: pushes browser-native AAC/MP4 streams ahead of higher-res Dolby/MKV streams when no Audio Transmux Bridge is configured',
                  },
                  {
                    key: 'autoSkipSilentWebStreams',
                    title: 'Auto-Skip Silent Web Audio Streams',
                    desc: 'Automatically switches to another version if the browser decodes silent audio',
                  },
                  {
                    key: 'autoPlayNextEpisode',
                    title: 'Auto-Play Next Episode',
                    desc: 'Shows Up Next countdown near episode end and launches the next episode automatically',
                  },
                  {
                    key: 'xrayAutoOnPause',
                    title: 'Auto-Open Vision X-Ray on Pause',
                    desc: 'Scan paused Movie/Series frames automatically (disabled automatically in Sports Mode)',
                  },
                  {
                    key: 'hardwareAcceleration',
                    title: 'Hardware Codec Tunneling (Android TV)',
                    desc: 'Recommended for smooth 4K HDR/HEVC on TiVo Stream 4K',
                  },
                  {
                    key: 'showSeekPreview',
                    title: 'Seekbar Thumbnail Previews',
                    desc: 'Show a live video frame preview when hovering, scrubbing, or skipping along the timeline.',
                  },
                ] as const
              ).map((opt) => {
                const enabled =
                  opt.key === 'showSeekPreview'
                    ? playback.showSeekPreview !== false
                    : Boolean(playback[opt.key]);
                return (
                  <div key={opt.key} className="flex items-center justify-between px-5 py-3.5 text-xs">
                    <div>
                      <div className="font-semibold text-white">{opt.title}</div>
                      <div className="text-zinc-400">{opt.desc}</div>
                    </div>
                    <button
                      data-focusable="true"
                      onClick={() => setPlayback({ ...playback, [opt.key]: !enabled })}
                      className={`rounded-full px-4 py-1.5 font-bold ${
                        enabled ? 'accent-bg' : 'bg-zinc-800 text-zinc-400'
                      }`}
                    >
                      {enabled ? 'On' : 'Off'}
                    </button>
                  </div>
                );
              })}

              <div className="flex items-center justify-between px-5 py-3.5 text-xs">
                <div>
                  <div className="font-semibold text-white">
                    Cloudflare Worker CORS Proxy (Web Browser)
                  </div>
                  <div className="text-zinc-400">
                    Routes cross-origin HLS streams through Worker /api/proxy for canvas X-Ray
                  </div>
                </div>
                <button
                  data-focusable="true"
                  onClick={() => setAutoProxyWebStreams(!autoProxyWebStreams)}
                  className={`rounded-full px-4 py-1.5 font-bold ${
                    autoProxyWebStreams ? 'bg-white text-black' : 'bg-zinc-800 text-zinc-400'
                  }`}
                >
                  {autoProxyWebStreams ? 'On' : 'Off'}
                </button>
              </div>
            </div>

            {/* Browser Audio Transmux Bridge (FFmpeg / Stremio Server) */}
            <div className="rounded-2xl border border-white/10 bg-zinc-900/70 p-4 space-y-3 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-sm font-semibold text-white">
                    Browser Audio Transmux Bridge (Optional — Full Dolby/DTS/MKV Audio)
                  </div>
                  <div className="text-zinc-400">
                    Connect a Citadel Transmux companion server or Stremio Streaming Server so Chrome &amp; Safari play 4K AC3/EAC3/DTS/TrueHD/MKV streams with full audio and zero codec filtering.
                  </div>
                </div>
                <select
                  value={playback.transmuxMode ?? 'auto'}
                  onChange={(e) =>
                    setPlayback({
                      ...playback,
                      transmuxMode: e.target.value as 'auto' | 'always' | 'off',
                    })
                  }
                  className="rounded-xl border border-white/15 bg-zinc-950 px-3 py-1.5 text-xs text-white"
                >
                  <option value="auto">Auto (Dolby / DTS / MKV)</option>
                  <option value="always">Always</option>
                  <option value="off">Off</option>
                </select>
              </div>

              {getDesktopBridgeInfo()?.isDesktop && (
                <div className="flex items-center gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2.5 text-xs font-semibold text-emerald-300">
                  <CheckCircle2 className="h-4 w-4 shrink-0" />
                  <span>
                    Built-In Desktop Audio Engine Active — FFmpeg bundled locally (Dolby / DTS /
                    TrueHD / MKV ready, auto-updating UI)
                  </span>
                </div>
              )}

              <div className="flex flex-wrap gap-2">
                <input
                  type="url"
                  value={byok.transmuxServerUrl ?? ''}
                  onChange={(e) => setByok({ ...byok, transmuxServerUrl: e.target.value })}
                  placeholder="Leave blank to auto-detect Stremio (11470) / Citadel Transmux (11471) on this device"
                  className="min-w-[260px] flex-1 rounded-xl border border-white/10 bg-black/50 px-3 py-2 text-xs text-white placeholder-zinc-500 focus:border-white/30 focus:outline-none"
                />
                <button
                  type="button"
                  data-focusable="true"
                  onClick={() => {
                    const url = byok.transmuxServerUrl?.trim() ?? '';
                    if (!url) {
                      setTransmuxStatusMsg('Searching this device for Stremio Server / Citadel Transmux...');
                      void autoDetectTransmuxServer(true).then((found) => {
                        setTransmuxStatusMsg(
                          found
                            ? `Auto-detected ${
                                found.kind === 'stremio' ? 'Stremio Streaming Server' : 'Citadel Transmux'
                              } at ${found.serverUrl} — Dolby/DTS/MKV audio will route through it automatically.`
                            : 'No local bridge found. Install & open Stremio Desktop (or Stremio Service) on this computer and it will be picked up automatically — or paste a remote HTTPS bridge URL.',
                        );
                      });
                      return;
                    }
                    setTransmuxStatusMsg('Testing audio transmux bridge...');
                    void testTransmuxServer(url).then((res) => {
                      if (res.ok) {
                        setTransmuxStatusMsg(
                          res.kind === 'stremio'
                            ? 'Verified — Connected to Stremio Streaming Server (/hlsv2).'
                            : `Verified — Citadel Transmux v${res.version ?? '1.0.0'} (FFmpeg ready).`,
                        );
                      } else {
                        setTransmuxStatusMsg(`Bridge test failed: ${res.error ?? 'Unavailable'}`);
                      }
                    });
                  }}
                  className="rounded-xl bg-white px-4 py-2 text-xs font-semibold text-black hover:bg-zinc-200"
                >
                  {byok.transmuxServerUrl?.trim() ? 'Test Bridge' : 'Auto-Detect'}
                </button>
              </div>
              {transmuxStatusMsg && <div className="text-xs text-zinc-300">{transmuxStatusMsg}</div>}
              <div className="rounded-xl bg-black/40 p-3 text-[11px] text-zinc-400">
                <span className="font-semibold text-zinc-200">Zero setup:</span> leave the URL blank. If
                Stremio Desktop / Stremio Service is running on this computer, Citadel uses its built-in
                streaming server automatically whenever a stream has Dolby/DTS/TrueHD audio. The Android
                / Android TV app never needs a bridge (ExoPlayer + FFmpeg decodes everything natively),
                and Safari on iPhone/iPad/Mac already plays Dolby Digital (+) in MP4/HLS.
                <br />
                Advanced self-host: run <code className="text-zinc-200">node apps/transmux/server.mjs</code> or{' '}
                <code className="text-zinc-200">docker compose up -d</code> inside{' '}
                <code className="text-zinc-200">apps/transmux</code> (copies video untouched, converts only surround audio to AAC).
              </div>
            </div>
          </div>
        )}

        {/* Expanded Subtitles with Live Preview */}
        {section === 'subtitles' && (
          <div className="space-y-6">
            <div>
              <h1 className="text-2xl font-bold text-white">Subtitles</h1>
              <p className="mt-1 text-xs text-zinc-400">
                Customize language, typography scale, text color, and background contrast.
              </p>
            </div>

            {/* Live Cinema Preview */}
            <div className="flex h-32 items-end justify-center rounded-2xl border border-white/10 bg-gradient-to-b from-zinc-900 to-black p-5">
              <span
                style={{
                  color: subtitleStyle.textColor,
                  fontFamily:
                    subtitleStyle.fontFamily === 'rounded'
                      ? 'ui-rounded, "SF Pro Rounded", system-ui, sans-serif'
                      : subtitleStyle.fontFamily === 'serif'
                        ? 'Georgia, "Times New Roman", serif'
                        : subtitleStyle.fontFamily === 'condensed'
                          ? '"Arial Narrow", Impact, sans-serif'
                          : subtitleStyle.fontFamily === 'mono'
                            ? 'ui-monospace, SFMono-Regular, monospace'
                            : 'system-ui, -apple-system, sans-serif',
                  backgroundColor: resolveSubtitleBgCss(subtitleStyle),
                  textShadow:
                    subtitleStyle.edgeStyle === 'none'
                      ? 'none'
                      : subtitleStyle.edgeStyle === 'outline'
                        ? '-1px -1px 0 #000, 1px -1px 0 #000, -1px 1px 0 #000, 1px 1px 0 #000'
                        : '0 2px 6px rgba(0,0,0,0.95)',
                }}
                className={`px-3 py-1 font-medium leading-snug ${
                  subtitleStyle.backgroundOpacity === 'pill' ? 'rounded-full px-4' : 'rounded-lg'
                } ${
                  subtitleStyle.fontSize === 'xs'
                    ? 'text-[11px]'
                    : subtitleStyle.fontSize === 'sm'
                      ? 'text-xs'
                      : subtitleStyle.fontSize === 'lg'
                        ? 'text-lg'
                        : subtitleStyle.fontSize === 'xl'
                          ? 'text-xl'
                          : subtitleStyle.fontSize === 'xxl'
                            ? 'text-2xl'
                            : 'text-sm'
                }`}
              >
                “The signal came from beneath the fjord.”
              </span>
            </div>

            <div className="divide-y divide-white/10 rounded-2xl border border-white/10 bg-zinc-900/70 text-xs">
              <div className="flex items-center justify-between px-5 py-3.5">
                <div>
                  <div className="font-semibold text-white">Auto-Enable Subtitles</div>
                  <div className="text-[11px] text-zinc-400">
                    Automatically turn on your preferred subtitle track for all movies &amp; shows
                  </div>
                </div>
                <button
                  type="button"
                  data-focusable="true"
                  onClick={() =>
                    setSubtitleStyle({
                      ...subtitleStyle,
                      autoEnable: subtitleStyle.autoEnable === false,
                    })
                  }
                  className={`rounded-full px-3 py-1 text-[11px] font-bold transition ${
                    subtitleStyle.autoEnable !== false
                      ? 'accent-bg'
                      : 'bg-zinc-800 text-zinc-400 hover:text-white'
                  }`}
                >
                  {subtitleStyle.autoEnable !== false ? 'On' : 'Off'}
                </button>
              </div>

              <div className="flex items-center justify-between px-5 py-3.5">
                <span className="font-semibold text-white">Preferred Language</span>
                <select
                  value={subtitleStyle.language}
                  onChange={(e) => {
                    const nextLang = e.target.value;
                    const existing = subtitleStyle.preferredLanguages ?? [];
                    const nextList =
                      nextLang === 'Off'
                        ? existing
                        : existing.includes(nextLang)
                          ? [nextLang, ...existing.filter((l) => l !== nextLang)]
                          : [nextLang, ...existing];
                    setSubtitleStyle({
                      ...subtitleStyle,
                      language: nextLang,
                      preferredLanguages: nextList.length > 0 ? nextList : undefined,
                    });
                  }}
                  className="rounded-xl border border-white/15 bg-zinc-950 px-3 py-1.5 text-white"
                >
                  <option value="Off">Off</option>
                  {SUPPORTED_AUDIO_LANGUAGES.map((lang) => (
                    <option key={lang} value={lang}>
                      {lang}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5">
                <div>
                  <div className="font-semibold text-white">Anime Subtitle Source</div>
                  <div className="text-[11px] text-zinc-400">
                    Auto-select from this external source on anime titles instead of embedded MKV subs (falls back to embedded only if unavailable)
                  </div>
                </div>
                <select
                  value={subtitleStyle.animeSubtitleSource ?? 'animetosho'}
                  onChange={(e) =>
                    setSubtitleStyle({
                      ...subtitleStyle,
                      animeSubtitleSource: e.target.value as NonNullable<
                        typeof subtitleStyle.animeSubtitleSource
                      >,
                    })
                  }
                  className="rounded-xl border border-white/15 bg-zinc-950 px-3 py-1.5 text-white"
                >
                  <option value="animetosho">AnimeTosho (Recommended)</option>
                  <option value="subsense">SubSense (Best Match)</option>
                  <option value="subdl">SubDL</option>
                  <option value="opensubtitles">OpenSubtitles</option>
                  <option value="embedded">Embedded (Default)</option>
                </select>
              </div>

              <div className="space-y-2.5 px-5 py-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="font-semibold text-white">Preferred Subtitle Languages</div>
                    <div className="text-[11px] text-zinc-400">
                      Filter the player&apos;s Subtitle drawer to show only the languages you select
                    </div>
                  </div>
                  <button
                    type="button"
                    data-focusable="true"
                    onClick={() =>
                      setSubtitleStyle({
                        ...subtitleStyle,
                        onlyShowPreferredLanguages: !subtitleStyle.onlyShowPreferredLanguages,
                      })
                    }
                    className={`rounded-full px-3 py-1 text-[11px] font-bold transition ${
                      subtitleStyle.onlyShowPreferredLanguages
                        ? 'accent-bg'
                        : 'bg-zinc-800 text-zinc-400 hover:text-white'
                    }`}
                  >
                    {subtitleStyle.onlyShowPreferredLanguages ? 'Only Show Preferred: On' : 'Only Show Preferred: Off'}
                  </button>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {SUPPORTED_AUDIO_LANGUAGES.map((lang) => {
                    const effectiveList = subtitleStyle.preferredLanguages?.length
                      ? subtitleStyle.preferredLanguages
                      : subtitleStyle.language && subtitleStyle.language !== 'Off'
                        ? [subtitleStyle.language]
                        : [];
                    const selected = effectiveList.includes(lang);
                    return (
                      <button
                        key={lang}
                        type="button"
                        data-focusable="true"
                        onClick={() => {
                          const next = selected
                            ? effectiveList.filter((l) => l !== lang)
                            : [...effectiveList, lang];
                          setSubtitleStyle({
                            ...subtitleStyle,
                            preferredLanguages: next,
                            language: next.length > 0 ? next[0] : 'Off',
                          });
                        }}
                        className={`rounded-full border px-2.5 py-1 text-[11px] font-semibold transition ${
                          selected
                            ? 'border-white/60 accent-bg'
                            : 'border-white/10 bg-zinc-950/70 text-zinc-300 hover:border-white/30 hover:text-white'
                        }`}
                      >
                        {lang}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="flex items-center justify-between px-5 py-3.5">
                <span className="font-semibold text-white">Text Size</span>
                <div className="flex gap-1.5">
                  {(['xs', 'sm', 'md', 'lg', 'xl', 'xxl'] as const).map((sz) => (
                    <button
                      key={sz}
                      data-focusable="true"
                      onClick={() => setSubtitleStyle({ ...subtitleStyle, fontSize: sz })}
                      className={`rounded-lg px-3 py-1 font-bold uppercase ${
                        subtitleStyle.fontSize === sz
                          ? 'bg-white text-black'
                          : 'bg-white/10 text-zinc-300'
                      }`}
                    >
                      {sz}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-3.5">
                <span className="font-semibold text-white">Font Family</span>
                <div className="flex flex-wrap gap-1.5">
                  {(
                    [
                      { id: 'sans', label: 'Sans' },
                      { id: 'rounded', label: 'Rounded' },
                      { id: 'serif', label: 'Serif' },
                      { id: 'condensed', label: 'Condensed' },
                      { id: 'mono', label: 'Mono' },
                    ] as const
                  ).map((f) => (
                    <button
                      key={f.id}
                      data-focusable="true"
                      onClick={() => setSubtitleStyle({ ...subtitleStyle, fontFamily: f.id })}
                      className={`rounded-lg px-3 py-1 font-semibold ${
                        (subtitleStyle.fontFamily ?? 'sans') === f.id
                          ? 'bg-white text-black'
                          : 'bg-white/10 text-zinc-300'
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-3.5">
                <span className="font-semibold text-white">Text Color</span>
                <div className="flex flex-wrap gap-1.5">
                  {(
                    [
                      { color: '#ffffff', label: 'White' },
                      { color: '#fde047', label: 'Yellow' },
                      { color: '#fbbf24', label: 'Amber' },
                      { color: '#67e8f9', label: 'Cyan' },
                      { color: '#86efac', label: 'Mint' },
                      { color: '#f9a8d4', label: 'Rose' },
                      { color: '#d4d4d8', label: 'Silver' },
                    ] as const
                  ).map((c) => (
                    <button
                      key={c.color}
                      data-focusable="true"
                      onClick={() => setSubtitleStyle({ ...subtitleStyle, textColor: c.color })}
                      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 font-semibold ${
                        subtitleStyle.textColor === c.color
                          ? 'border-white bg-white/15 text-white'
                          : 'border-white/10 text-zinc-400'
                      }`}
                    >
                      <span
                        style={{ backgroundColor: c.color }}
                        className="h-3 w-3 rounded-full"
                      />
                      <span>{c.label}</span>
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-3.5">
                <span className="font-semibold text-white">Background Style</span>
                <div className="flex gap-1.5">
                  {(['none', 'semi', 'pill', 'solid'] as const).map((bg) => (
                    <button
                      key={bg}
                      data-focusable="true"
                      onClick={() =>
                        setSubtitleStyle({
                          ...subtitleStyle,
                          backgroundOpacity: bg,
                          backgroundOpacityPct: defaultOpacityPctForStyle(bg),
                        })
                      }
                      className={`rounded-lg px-3 py-1 font-semibold capitalize ${
                        subtitleStyle.backgroundOpacity === bg
                          ? 'bg-white text-black'
                          : 'bg-white/10 text-zinc-300'
                      }`}
                    >
                      {bg}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-2 px-5 py-3.5">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="font-semibold text-white">Background Opacity</div>
                    <div className="text-[11px] text-zinc-400">
                      Fine-tune how solid or transparent the subtitle backdrop looks
                    </div>
                  </div>
                  <span className="rounded-lg bg-white/10 px-2.5 py-1 font-mono text-xs font-bold text-white">
                    {resolveSubtitleBgOpacityPct(subtitleStyle)}%
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={100}
                  step={5}
                  value={resolveSubtitleBgOpacityPct(subtitleStyle)}
                  onChange={(e) => {
                    const val = Number(e.target.value);
                    setSubtitleStyle({
                      ...subtitleStyle,
                      backgroundOpacityPct: val,
                      backgroundOpacity:
                        val === 0
                          ? 'none'
                          : subtitleStyle.backgroundOpacity === 'none'
                            ? 'semi'
                            : subtitleStyle.backgroundOpacity,
                    });
                  }}
                  aria-label="Subtitle background opacity"
                  className="h-2 w-full cursor-pointer accent-white"
                />
                <div className="flex justify-between text-[10px] text-zinc-500">
                  <span>0% (Clear)</span>
                  <span>50%</span>
                  <span>100% (Solid)</span>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-3.5">
                <span className="font-semibold text-white">Background Color</span>
                <div className="flex flex-wrap items-center gap-1.5">
                  {SUBTITLE_BG_COLOR_PRESETS.map((bgc) => {
                    const active = (subtitleStyle.backgroundColor ?? '#000000').toLowerCase() === bgc.hex.toLowerCase();
                    return (
                      <button
                        key={bgc.hex}
                        data-focusable="true"
                        onClick={() =>
                          setSubtitleStyle({
                            ...subtitleStyle,
                            backgroundColor: bgc.hex,
                            ...(resolveSubtitleBgOpacityPct(subtitleStyle) === 0
                              ? { backgroundOpacity: 'semi', backgroundOpacityPct: 62 }
                              : {}),
                          })
                        }
                        className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 font-semibold ${
                          active
                            ? 'border-white bg-white/15 text-white'
                            : 'border-white/10 text-zinc-400 hover:border-white/30 hover:text-zinc-200'
                        }`}
                      >
                        <span
                          style={{ backgroundColor: bgc.hex }}
                          className="h-3 w-3 rounded-full border border-white/30"
                        />
                        <span>{bgc.label}</span>
                      </button>
                    );
                  })}
                  <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-white/15 bg-zinc-950 px-2.5 py-1 font-semibold text-zinc-200 hover:border-white/40">
                    <input
                      type="color"
                      value={/^#[0-9a-fA-F]{6}$/.test(subtitleStyle.backgroundColor ?? '') ? subtitleStyle.backgroundColor! : '#000000'}
                      onChange={(e) =>
                        setSubtitleStyle({
                          ...subtitleStyle,
                          backgroundColor: e.target.value,
                          ...(resolveSubtitleBgOpacityPct(subtitleStyle) === 0
                            ? { backgroundOpacity: 'semi', backgroundOpacityPct: 62 }
                            : {}),
                        })
                      }
                      aria-label="Custom subtitle background color"
                      className="h-4 w-4 cursor-pointer rounded border-0 bg-transparent p-0"
                    />
                    <span>Custom</span>
                  </label>
                </div>
              </div>

              <div className="flex items-center justify-between px-5 py-3.5">
                <span className="font-semibold text-white">Text Edge</span>
                <div className="flex gap-1.5">
                  {(['shadow', 'outline', 'none'] as const).map((edge) => (
                    <button
                      key={edge}
                      data-focusable="true"
                      onClick={() => setSubtitleStyle({ ...subtitleStyle, edgeStyle: edge })}
                      className={`rounded-lg px-3 py-1 font-semibold capitalize ${
                        (subtitleStyle.edgeStyle ?? 'shadow') === edge
                          ? 'bg-white text-black'
                          : 'bg-white/10 text-zinc-300'
                      }`}
                    >
                      {edge}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}

        {section === 'byok' && (
          <div className="space-y-6">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h1 className="text-2xl font-bold text-white">API Keys & Backend (BYOK)</h1>
                <p className="mt-1 text-xs text-zinc-400">
                  Public zero-cost setup: use the shared frontend with your own API keys or point
                  to your own self-hosted Cloudflare Worker deployment.
                </p>
              </div>
              <button
                data-focusable="true"
                onClick={() => setShowSecrets((v) => !v)}
                className="flex items-center gap-1.5 rounded-full border border-white/15 bg-white/10 px-3.5 py-2 text-xs font-medium text-zinc-200 hover:bg-white/20"
              >
                {showSecrets ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                <span>{showSecrets ? 'Hide Keys' : 'Reveal Keys'}</span>
              </button>
            </div>

            <div className="rounded-2xl border border-white/10 bg-zinc-900/70 p-4 space-y-3.5">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2">
                    <Cloud className="h-4 w-4 text-sky-400" />
                    <h2 className="text-sm font-semibold text-white">Cloud API Key Sync</h2>
                  </div>
                  <p className="mt-1 text-xs text-zinc-400">
                    Sync TMDB, Gemini, Groq, OpenAI-compatible, Custom Worker URL, and WeTube Google
                    Client ID across your devices. Standalone Debrid tokens and your PC&apos;s local
                    transmux server URL always stay device-local.
                  </p>
                </div>
                <span
                  className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold ${
                    keySyncMode === 'vault' && vaultUnlocked
                      ? 'border-emerald-400/30 bg-emerald-500/15 text-emerald-200'
                      : keySyncMode === 'vault' && remoteKeyVault
                        ? 'border-amber-400/30 bg-amber-500/15 text-amber-200'
                        : keySyncMode === 'rls'
                          ? 'border-sky-400/30 bg-sky-500/15 text-sky-200'
                          : 'border-white/15 bg-white/5 text-zinc-300'
                  }`}
                >
                  {keySyncMode === 'vault' ? (
                    vaultUnlocked ? (
                      <>
                        <Unlock className="h-3 w-3" />
                        <span>Encrypted Vault • Unlocked</span>
                      </>
                    ) : (
                      <>
                        <Lock className="h-3 w-3" />
                        <span>
                          {remoteKeyVault ? 'Encrypted Vault • Locked' : 'Encrypted Vault • Setup'}
                        </span>
                      </>
                    )
                  ) : keySyncMode === 'rls' ? (
                    <>
                      <Cloud className="h-3 w-3" />
                      <span>Auto-Sync • Private RLS</span>
                    </>
                  ) : (
                    <>
                      <Shield className="h-3 w-3" />
                      <span>Device-Only</span>
                    </>
                  )}
                </span>
              </div>

              <div className="grid gap-2 sm:grid-cols-3">
                {(
                  [
                    {
                      id: 'local' as const,
                      title: 'Device-Only',
                      desc: 'Saved only in this browser. Clears any cloud copy.',
                    },
                    {
                      id: 'vault' as const,
                      title: 'Encrypted Vault',
                      desc: 'Zero-knowledge AES-256-GCM with your passphrase.',
                    },
                    {
                      id: 'rls' as const,
                      title: 'Auto-Sync (RLS)',
                      desc: 'No passphrase prompt. Best for TVs on private Supabase.',
                    },
                  ]
                ).map((opt) => {
                  const active = keySyncMode === opt.id;
                  return (
                    <button
                      key={opt.id}
                      data-focusable="true"
                      disabled={vaultBusy}
                      onClick={() => {
                        setVaultStatusMsg(null);
                        setVaultStatusIsError(false);
                        setVaultOverwriteMode(false);
                        if (opt.id === 'vault') {
                          void setKeySyncMode('vault');
                          return;
                        }
                        if (opt.id !== 'local' && !cloudUserId) {
                          setVaultStatusMsg(
                            'Sign in under Profiles → Cloud Sync to enable cross-device key sync.',
                          );
                          setVaultStatusIsError(true);
                          return;
                        }
                        setVaultBusy(true);
                        void setKeySyncMode(opt.id)
                          .then(() => {
                            setVaultStatusMsg(
                              opt.id === 'local'
                                ? 'Switched to Device-Only. Cloud API keys were cleared.'
                                : 'Auto-Sync (Private RLS) enabled. Your API keys synced to your account.',
                            );
                            setVaultStatusIsError(false);
                          })
                          .catch((err) => {
                            setVaultStatusMsg(
                              err instanceof Error ? err.message : 'Failed to update key sync mode.',
                            );
                            setVaultStatusIsError(true);
                          })
                          .finally(() => setVaultBusy(false));
                      }}
                      className={`rounded-xl border p-3 text-left transition ${
                        active
                          ? 'border-white/40 bg-white/15 text-white'
                          : 'border-white/10 bg-black/35 text-zinc-300 hover:border-white/25 hover:bg-white/5'
                      }`}
                    >
                      <div className="text-xs font-semibold">{opt.title}</div>
                      <div className="mt-1 text-[11px] leading-snug text-zinc-400">{opt.desc}</div>
                    </button>
                  );
                })}
              </div>

              {!cloudUserId && keySyncMode !== 'local' && (
                <div className="rounded-xl border border-amber-400/25 bg-amber-500/10 p-3 text-xs text-amber-200">
                  Sign in to your account under <strong>Profiles → Cloud Sync</strong> to sync keys
                  across devices.
                </div>
              )}

              {cloudUserId && keySyncMode === 'vault' && (
                <div className="space-y-2.5 rounded-xl border border-white/10 bg-black/35 p-3">
                  {remoteKeyVault && !vaultUnlocked && !vaultOverwriteMode ? (
                    <>
                      <div className="text-xs font-medium text-white">
                        Unlock synced keys for {cloudUserEmail ?? 'your account'}
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <input
                          type={showSecrets ? 'text' : 'password'}
                          value={vaultPassphraseInput}
                          onChange={(e) => setVaultPassphraseInput(e.target.value)}
                          placeholder="Enter Vault Passphrase..."
                          className="min-w-[220px] flex-1 rounded-xl border border-white/15 bg-black/60 px-3 py-2 text-xs text-white placeholder-zinc-500 focus:border-white/35 focus:outline-none"
                        />
                        <button
                          data-focusable="true"
                          disabled={vaultBusy}
                          onClick={() => {
                            setVaultBusy(true);
                            setVaultStatusMsg(null);
                            setVaultStatusIsError(false);
                            void unlockKeyVaultFromCloud(vaultPassphraseInput)
                              .then(() => {
                                setVaultPassphraseInput('');
                                setVaultStatusMsg(
                                  'Vault unlocked — TMDB, AI keys, Custom Worker URL & Google Client ID applied.',
                                );
                                setVaultStatusIsError(false);
                              })
                              .catch((err) => {
                                setVaultStatusMsg(
                                  err instanceof Error ? err.message : 'Failed to unlock vault.',
                                );
                                setVaultStatusIsError(true);
                              })
                              .finally(() => setVaultBusy(false));
                          }}
                          className="rounded-xl bg-white px-4 py-2 text-xs font-semibold text-black hover:bg-zinc-200 disabled:opacity-50"
                        >
                          {vaultBusy ? 'Unlocking...' : 'Unlock & Apply Keys'}
                        </button>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setVaultOverwriteMode(true);
                          setVaultStatusMsg(null);
                        }}
                        className="text-[11px] text-zinc-400 underline underline-offset-2 hover:text-zinc-200"
                      >
                        Forgot passphrase? Overwrite cloud vault with this device&apos;s keys
                      </button>
                    </>
                  ) : (
                    <>
                      <div className="text-xs font-medium text-white">
                        {vaultUnlocked
                          ? 'Vault unlocked — edits below auto-re-encrypt and sync to your account.'
                          : 'Create a Vault Passphrase to encrypt your keys locally before uploading.'}
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <input
                          type={showSecrets ? 'text' : 'password'}
                          value={vaultPassphraseInput}
                          onChange={(e) => setVaultPassphraseInput(e.target.value)}
                          placeholder="Vault Passphrase (min 6 characters)..."
                          className="min-w-[220px] flex-1 rounded-xl border border-white/15 bg-black/60 px-3 py-2 text-xs text-white placeholder-zinc-500 focus:border-white/35 focus:outline-none"
                        />
                        <button
                          data-focusable="true"
                          disabled={vaultBusy}
                          onClick={() => {
                            setVaultBusy(true);
                            setVaultStatusMsg(null);
                            setVaultStatusIsError(false);
                            void saveKeyVaultToCloud(vaultPassphraseInput)
                              .then(() => {
                                setVaultPassphraseInput('');
                                setVaultOverwriteMode(false);
                                setVaultStatusMsg(
                                  'Encrypted vault saved to your account. Plaintext keys never left your device.',
                                );
                                setVaultStatusIsError(false);
                              })
                              .catch((err) => {
                                setVaultStatusMsg(
                                  err instanceof Error ? err.message : 'Failed to save vault.',
                                );
                                setVaultStatusIsError(true);
                              })
                              .finally(() => setVaultBusy(false));
                          }}
                          className="rounded-xl bg-white px-4 py-2 text-xs font-semibold text-black hover:bg-zinc-200 disabled:opacity-50"
                        >
                          {vaultBusy ? 'Encrypting...' : 'Encrypt & Sync Keys Now'}
                        </button>
                      </div>
                      {vaultOverwriteMode && remoteKeyVault && (
                        <button
                          type="button"
                          onClick={() => setVaultOverwriteMode(false)}
                          className="text-[11px] text-zinc-400 underline underline-offset-2 hover:text-zinc-200"
                        >
                          Cancel overwrite and unlock existing vault
                        </button>
                      )}
                      {remoteKeyVault?.updatedAt && (
                        <div className="text-[11px] text-zinc-500">
                          Last vault sync: {new Date(remoteKeyVault.updatedAt).toLocaleString()}
                        </div>
                      )}
                    </>
                  )}
                </div>
              )}

              {cloudUserId && keySyncMode === 'rls' && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-sky-400/25 bg-sky-500/10 p-3 text-xs text-sky-100">
                  <div className="max-w-xl text-sky-100/90">
                    Active for <strong>{cloudUserEmail ?? 'your account'}</strong>. Keys sync
                    automatically on sign-in under Supabase Row-Level Security (
                    <code className="text-white">auth.uid() = user_id</code>). Readable inside your
                    own Supabase admin dashboard — never accessible to other users.
                  </div>
                  <button
                    data-focusable="true"
                    disabled={vaultBusy}
                    onClick={() => {
                      setVaultBusy(true);
                      setVaultStatusMsg(null);
                      setVaultStatusIsError(false);
                      void setKeySyncMode('rls')
                        .then(() => {
                          setVaultStatusMsg('API keys synced via Private RLS.');
                          setVaultStatusIsError(false);
                        })
                        .catch((err) => {
                          setVaultStatusMsg(
                            err instanceof Error ? err.message : 'Failed to sync keys.',
                          );
                          setVaultStatusIsError(true);
                        })
                        .finally(() => setVaultBusy(false));
                    }}
                    className="rounded-xl bg-white px-3.5 py-1.5 text-xs font-semibold text-black hover:bg-zinc-200 disabled:opacity-50"
                  >
                    {vaultBusy ? 'Syncing...' : 'Sync Keys Now'}
                  </button>
                </div>
              )}

              {vaultStatusMsg && (
                <div
                  className={`text-xs ${
                    vaultStatusIsError ? 'text-rose-300' : 'text-emerald-300'
                  }`}
                >
                  {vaultStatusMsg}
                </div>
              )}
            </div>

            {/* Cloud Sync (Supabase) & Device Linking */}
            <div className="rounded-2xl border border-sky-500/25 bg-sky-500/5 p-4 space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <h2 className="text-sm font-semibold text-white">
                    Cloud Sync (Supabase) &amp; Device Linking
                  </h2>
                  <p className="text-xs text-zinc-400">
                    Pick the option that matches what you&apos;re trying to do right now:
                  </p>
                </div>
                <span
                  className={`rounded-full px-2.5 py-0.5 text-[10px] font-semibold ${
                    supaConfigInfo.source === 'none'
                      ? 'bg-amber-500/15 text-amber-300'
                      : 'bg-emerald-500/15 text-emerald-300'
                  }`}
                >
                  {supaConfigInfo.source === 'runtime'
                    ? 'Connected (Paired)'
                    : supaConfigInfo.source === 'env'
                      ? 'Connected (Build Env)'
                      : 'Not Configured'}
                </span>
              </div>

              <div className="grid gap-2.5 sm:grid-cols-3">
                {cloudUserId && !isWorkerUnconfigured() && (
                  <button
                    type="button"
                    data-focusable="true"
                    onClick={() => setApproveTvOpen(true)}
                    className="flex flex-col items-start gap-1 rounded-xl border border-emerald-400/35 bg-emerald-500/10 p-3 text-left transition hover:bg-emerald-500/20"
                  >
                    <span className="inline-flex items-center gap-1.5 text-xs font-bold text-emerald-200">
                      <Tv className="h-3.5 w-3.5" />
                      <span>Approve a TV</span>
                    </span>
                    <span className="text-[10px] leading-snug text-emerald-100/80">
                      Scan a QR shown on your TV, confirm the 6-digit code, and sign it in.
                    </span>
                  </button>
                )}
                <button
                  type="button"
                  data-focusable="true"
                  onClick={() => setPairModalMode('show')}
                  className="flex flex-col items-start gap-1 rounded-xl border border-white/20 bg-white/10 p-3 text-left transition hover:bg-white/20"
                >
                  <span className="inline-flex items-center gap-1.5 text-xs font-bold text-white">
                    <QrCode className="h-3.5 w-3.5" />
                    <span>Add New Device</span>
                  </span>
                  <span className="text-[10px] leading-snug text-zinc-300">
                    Show a Setup QR for a new phone or tablet.
                  </span>
                </button>
                <button
                  type="button"
                  data-focusable="true"
                  onClick={() => setPairModalMode('scan')}
                  className="flex flex-col items-start gap-1 rounded-xl border border-white/15 bg-black/40 p-3 text-left transition hover:bg-white/10"
                >
                  <span className="inline-flex items-center gap-1.5 text-xs font-bold text-white">
                    <QrCode className="h-3.5 w-3.5" />
                    <span>Connect This Device</span>
                  </span>
                  <span className="text-[10px] leading-snug text-zinc-400">
                    Scan a Setup QR from your connected PC or phone.
                  </span>
                </button>
              </div>

              <div className="grid gap-2.5 pt-1 md:grid-cols-2">
                <input
                  value={runtimeSupaUrl}
                  onChange={(e) => setRuntimeSupaUrl(e.target.value)}
                  placeholder="https://your-project.supabase.co"
                  className="rounded-xl border border-white/10 bg-black/50 px-3 py-2 text-xs text-white placeholder-zinc-500 focus:border-white/30 focus:outline-none"
                />
                <input
                  type={showSecrets ? 'text' : 'password'}
                  value={runtimeSupaKey}
                  onChange={(e) => setRuntimeSupaKey(e.target.value)}
                  placeholder="Supabase anon public key..."
                  className="rounded-xl border border-white/10 bg-black/50 px-3 py-2 text-xs text-white placeholder-zinc-500 focus:border-white/30 focus:outline-none"
                />
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  data-focusable="true"
                  onClick={() => {
                    const ok = configureRuntimeSupabase(runtimeSupaUrl, runtimeSupaKey);
                    setSupaConfigMsg(
                      ok
                        ? 'Cloud Sync saved! Open Profiles to sign in.'
                        : 'Enter a valid https:// Supabase URL and non-empty anon key.',
                    );
                  }}
                  className="rounded-xl accent-bg px-3.5 py-1.5 text-xs font-semibold"
                >
                  Save Cloud Sync
                </button>
                {supaConfigInfo.source === 'runtime' && (
                  <button
                    type="button"
                    data-focusable="true"
                    onClick={() => {
                      clearRuntimeSupabase();
                      setSupaConfigMsg('Cleared runtime Cloud Sync override.');
                    }}
                    className="rounded-xl border border-white/15 bg-white/5 px-3 py-1.5 text-xs text-zinc-300 hover:bg-white/10"
                  >
                    Reset Override
                  </button>
                )}
                {supaConfigMsg && <span className="text-xs text-zinc-300">{supaConfigMsg}</span>}
              </div>
            </div>

            {/* Bring Your Own Worker */}
            <div className="rounded-2xl border border-white/10 bg-zinc-900/70 p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-semibold text-white">
                    Bring Your Own Cloudflare Worker (Optional)
                  </h2>
                  <p className="text-xs text-zinc-400">
                    Leave blank to use the public worker ({DEFAULT_WORKER_BASE}), or paste your own
                    free-tier Worker URL so your traffic uses your own 100k req/day quota.
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                <input
                  value={byok.customWorkerUrl}
                  onChange={(e) => setByok({ ...byok, customWorkerUrl: e.target.value })}
                  placeholder={DEFAULT_WORKER_BASE}
                  className="min-w-[260px] flex-1 rounded-xl border border-white/10 bg-black/50 px-3 py-2 text-xs text-white placeholder-zinc-500 focus:border-white/30 focus:outline-none"
                />
                <button
                  data-focusable="true"
                  onClick={() => {
                    setWorkerStatusMsg('Testing connection...');
                    void testWorkerHealth(byok.customWorkerUrl).then((res) => {
                      if (res.ok) {
                        setWorkerStatusMsg(
                          `Connected • Vision: ${res.visionProvider ?? 'workers_ai'} • BYOK: ${
                            res.supportsByok ? 'Yes' : 'Legacy'
                          } • Server TMDB: ${res.hasTmdbKey ? 'Bound' : 'Client BYOK'}`,
                        );
                      } else {
                        setWorkerStatusMsg(`Connection error: ${res.error ?? 'Unknown error'}`);
                      }
                    });
                  }}
                  className="rounded-xl bg-white px-4 py-2 text-xs font-semibold text-black hover:bg-zinc-200"
                >
                  Test Connection
                </button>
                {byok.customWorkerUrl && (
                  <button
                    data-focusable="true"
                    onClick={() => {
                      setByok({ ...byok, customWorkerUrl: '' });
                      setWorkerStatusMsg('Reset to default public Worker.');
                    }}
                    className="rounded-xl border border-white/15 px-3 py-2 text-xs text-zinc-300 hover:bg-white/10"
                  >
                    Reset Default
                  </button>
                )}
              </div>
              {workerStatusMsg && <div className="text-xs text-zinc-300">{workerStatusMsg}</div>}
              <div className="rounded-xl bg-black/40 p-3 text-[11px] text-zinc-400">
                Self-host in 3 steps (see <code className="text-zinc-200">SELF_HOST.md</code>): 1)
                Clone repo &amp; run <code className="text-zinc-200">npx wrangler d1 create</code> +
                KV &rarr; 2) Run <code className="text-zinc-200">npx wrangler deploy</code> inside{' '}
                <code className="text-zinc-200">apps/worker</code> &rarr; 3) Paste your{' '}
                <code className="text-zinc-200">*.workers.dev</code> URL above.
              </div>
            </div>

            {/* TMDB API Key */}
            <div className="rounded-2xl border border-white/10 bg-zinc-900/70 p-4 space-y-3">
              <div>
                <h2 className="text-sm font-semibold text-white">
                  TMDB API Key (Free — Cast Bios &amp; Worked-With Graph)
                </h2>
                <p className="text-xs text-zinc-400">
                  Sent per request via <code className="text-zinc-200">X-TMDB-Key</code> header to
                  unlock full actor profiles, awards, and X-Ray cast candidates.
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <input
                  type={showSecrets ? 'text' : 'password'}
                  value={byok.tmdbApiKey}
                  onChange={(e) => setByok({ ...byok, tmdbApiKey: e.target.value })}
                  placeholder="Enter your free TMDB v3 API Key..."
                  className="min-w-[260px] flex-1 rounded-xl border border-white/10 bg-black/50 px-3 py-2 text-xs text-white placeholder-zinc-500 focus:border-white/30 focus:outline-none"
                />
                <button
                  data-focusable="true"
                  onClick={() => {
                    setTmdbStatusMsg('Testing TMDB key...');
                    void testTmdbByokKey(byok.tmdbApiKey).then((res) => {
                      setTmdbStatusMsg(
                        res.ok
                          ? 'Verified — TMDB cast credits & actor profiles are active.'
                          : `TMDB test failed: ${res.error ?? 'Invalid key'}`,
                      );
                    });
                  }}
                  className="rounded-xl bg-white px-4 py-2 text-xs font-semibold text-black hover:bg-zinc-200"
                >
                  Test TMDB Key
                </button>
              </div>
              {tmdbStatusMsg && <div className="text-xs text-zinc-300">{tmdbStatusMsg}</div>}
            </div>

            {/* Vision LLM X-Ray Provider */}
            <div className="rounded-2xl border border-white/10 bg-zinc-900/70 p-4 space-y-4">
              <div>
                <h2 className="text-sm font-semibold text-white">
                  Vision AI X-Ray Provider (Pause Frame Identification)
                </h2>
                <p className="text-xs text-zinc-400">
                  Choose which model identifies live-action, voice, CGI, and masked characters on
                  pause. Auto prefers your personal keys first, then falls back cleanly.
                </p>
              </div>

              <div className="flex flex-wrap gap-2">
                {(
                  [
                    { id: 'auto', label: 'Auto (BYOK -> Workers AI)' },
                    { id: 'gemini', label: 'Google Gemini' },
                    { id: 'groq', label: 'Groq Vision' },
                    { id: 'workers_ai', label: 'Cloudflare Workers AI' },
                    { id: 'openai_compat', label: 'OpenAI-Compatible' },
                  ] as Array<{ id: VisionProviderMode; label: string }>
                ).map((mode) => (
                  <button
                    key={mode.id}
                    data-focusable="true"
                    onClick={() => setByok({ ...byok, visionProvider: mode.id })}
                    className={`rounded-full px-3.5 py-1.5 text-xs font-medium transition ${
                      byok.visionProvider === mode.id
                        ? 'bg-white text-black'
                        : 'border border-white/15 bg-black/40 text-zinc-300 hover:bg-white/10'
                    }`}
                  >
                    {mode.label}
                  </button>
                ))}
              </div>

              <div className="grid gap-3 md:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-medium text-zinc-300">
                    Google Gemini API Key (AI Studio Free Tier)
                  </label>
                  <input
                    type={showSecrets ? 'text' : 'password'}
                    value={byok.geminiApiKey}
                    onChange={(e) => setByok({ ...byok, geminiApiKey: e.target.value })}
                    placeholder="AIza..."
                    className="w-full rounded-xl border border-white/10 bg-black/50 px-3 py-2 text-xs text-white placeholder-zinc-500 focus:border-white/30 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-zinc-300">
                    Groq API Key (Auto-discovers active Groq vision models)
                  </label>
                  <input
                    type={showSecrets ? 'text' : 'password'}
                    value={byok.groqApiKey}
                    onChange={(e) => setByok({ ...byok, groqApiKey: e.target.value })}
                    placeholder="gsk_..."
                    className="w-full rounded-xl border border-white/10 bg-black/50 px-3 py-2 text-xs text-white placeholder-zinc-500 focus:border-white/30 focus:outline-none"
                  />
                </div>
              </div>

              {(byok.visionProvider === 'openai_compat' || byok.visionProvider === 'auto') && (
                <div className="rounded-xl border border-white/10 bg-black/40 p-3 space-y-2.5">
                  <div className="text-xs font-medium text-zinc-200">
                    Custom OpenAI-Compatible Endpoint (OpenRouter, Together, OpenAI, Fireworks)
                  </div>
                  <div className="grid gap-2.5 md:grid-cols-3">
                    <input
                      value={byok.customAiBaseUrl}
                      onChange={(e) => setByok({ ...byok, customAiBaseUrl: e.target.value })}
                      placeholder="https://openrouter.ai/api/v1"
                      className="rounded-xl border border-white/10 bg-zinc-900 px-3 py-2 text-xs text-white placeholder-zinc-500 focus:border-white/30 focus:outline-none"
                    />
                    <input
                      type={showSecrets ? 'text' : 'password'}
                      value={byok.customAiApiKey}
                      onChange={(e) => setByok({ ...byok, customAiApiKey: e.target.value })}
                      placeholder="API Key (sk-or-... / sk-...)"
                      className="rounded-xl border border-white/10 bg-zinc-900 px-3 py-2 text-xs text-white placeholder-zinc-500 focus:border-white/30 focus:outline-none"
                    />
                    <input
                      value={byok.customAiModel}
                      onChange={(e) => setByok({ ...byok, customAiModel: e.target.value })}
                      placeholder="Model (e.g. gpt-4o-mini)"
                      className="rounded-xl border border-white/10 bg-zinc-900 px-3 py-2 text-xs text-white placeholder-zinc-500 focus:border-white/30 focus:outline-none"
                    />
                  </div>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2">
                <button
                  data-focusable="true"
                  onClick={() => {
                    setVisionTestMsg('Testing Vision AI endpoint...');
                    void testVisionByokKey(byok).then((res) => {
                      setVisionTestMsg(
                        res.ok
                          ? `${res.visionVerified ? 'Vision Verified' : 'Verified'} — Active Vision AI: ${res.provider}${res.model ? ` (${res.model})` : ''}`
                          : `Vision test failed (${res.provider ?? 'error'}): ${res.error ?? 'Check your API key'}`,
                      );
                    });
                  }}
                  className="rounded-xl accent-bg px-4 py-2 text-xs font-semibold"
                >
                  Test Vision AI Key
                </button>
                <button
                  data-focusable="true"
                  onClick={() => {
                    setByok(DEFAULT_BYOK);
                    setWorkerStatusMsg('Cleared all local BYOK keys & custom Worker URL.');
                    setTmdbStatusMsg(null);
                    setVisionTestMsg(null);
                  }}
                  className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2 text-xs font-medium text-rose-200 hover:bg-rose-500/20"
                >
                  Clear Saved BYOK Keys
                </button>
              </div>
              {visionTestMsg && <div className="text-xs text-zinc-300">{visionTestMsg}</div>}
            </div>
          </div>
        )}

        {section === 'protection' && (
          <div className="space-y-4">
            <h1 className="text-2xl font-bold text-white">Protection & Kids Lock</h1>
            <p className="text-xs text-zinc-400">
              Create PIN-locked Kids profiles in the Profiles tab. Kids profiles automatically
              hide mature ratings (TV-MA / R) across Library and Search.
            </p>
          </div>
        )}

        {section === 'about' && (
          <div className="space-y-4">
            <h1 className="text-2xl font-bold text-white">Citadel TV</h1>
            <p className="text-sm text-zinc-300">
              Lean single-player streaming client built for Web, iOS Safari Web App, Android TV
              (TiVo Stream 4K optimized), and Android tablets. Zero multi-view overhead and zero
              local DVR buffering.
            </p>
            <div className="rounded-2xl border border-white/10 bg-zinc-900/70 p-4 text-xs text-zinc-400">
              <div>Frontend: React + Tailwind CSS + HLS.js / Native Safari HLS + Capacitor 6</div>
              <div>Native TV Player: AndroidX Media3 ExoPlayer (4K HDR / HEVC / MKV)</div>
              <div>Backend: Cloudflare Workers + D1 + KV + Supabase Cross-Device Sync</div>
            </div>

            {/* In-App Updates (Windows Desktop & Android / Android TV) */}
            <div className="rounded-2xl border border-emerald-500/25 bg-emerald-500/5 p-4 space-y-3 text-xs">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="text-sm font-semibold text-white">App Updates</div>
                  <div className="mt-0.5 text-zinc-400">
                    Platform:{' '}
                    <span className="font-medium text-zinc-200">
                      {installedAppInfo?.platform === 'windows'
                        ? 'Windows Desktop (Rust + MPV)'
                        : installedAppInfo?.platform === 'android-tv'
                          ? 'Android TV Edition (Remote-First)'
                          : installedAppInfo?.platform === 'android'
                            ? 'Android Mobile Edition (Touch-First)'
                            : 'Web / Safari PWA'}
                    </span>
                  </div>
                  <div className="mt-0.5 text-zinc-400">
                    Installed:{' '}
                    <span className="font-mono text-zinc-200">
                      {installedAppInfo
                        ? installedAppInfo.platform === 'web'
                          ? 'Web (auto-updated)'
                          : `v${installedAppInfo.version}${installedAppInfo.buildNumber > 0 ? ` (build ${installedAppInfo.buildNumber})` : ''}`
                        : 'Checking...'}
                    </span>
                    {updateCheckResult?.latest && (
                      <>
                        {' · '}Latest:{' '}
                        <span className="font-mono text-emerald-300">
                          v{updateCheckResult.latest.version} (build{' '}
                          {updateCheckResult.latest.buildNumber})
                        </span>
                      </>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {installedAppInfo?.platform === 'web' ? (
                    <button
                      type="button"
                      data-focusable="true"
                      onClick={() => {
                        setUpdateStatusMsg('Clearing cached shell and reloading...');
                        const reload = () => window.location.reload();
                        if ('caches' in window) {
                          void caches
                            .keys()
                            .then((keys) => Promise.all(keys.map((k) => caches.delete(k))))
                            .finally(reload);
                        } else {
                          reload();
                        }
                      }}
                      className="inline-flex items-center gap-1.5 rounded-full bg-white px-4 py-1.5 font-bold text-black hover:bg-zinc-200"
                    >
                      <RefreshCw className="h-3.5 w-3.5" />
                      <span>Refresh Web App</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      data-focusable="true"
                      aria-disabled={checkingUpdates || installingUpdate}
                      onClick={() => {
                        if (checkingUpdates || installingUpdate) return;
                        setCheckingUpdates(true);
                        setUpdateStatusMsg(null);
                        setUpdateNeedsPerm(false);
                        void checkForAppUpdate(true)
                          .then((res) => {
                            setUpdateCheckResult(res);
                            setInstalledAppInfo(res.installed);
                            if (res.error) {
                              setUpdateStatusMsg(`Update check failed: ${res.error}`);
                            } else if (!res.latest) {
                              setUpdateStatusMsg('No published release found for this platform yet.');
                            } else if (res.updateAvailable) {
                              setUpdateStatusMsg(
                                `New version v${res.latest.version} (build ${res.latest.buildNumber}) is ready to install.`,
                              );
                            } else {
                              setUpdateStatusMsg("You're up to date!");
                            }
                          })
                          .finally(() => setCheckingUpdates(false));
                      }}
                      className={`inline-flex items-center gap-1.5 rounded-full bg-white px-4 py-1.5 font-bold text-black hover:bg-zinc-200 ${
                        checkingUpdates || installingUpdate ? 'opacity-60' : ''
                      }`}
                    >
                      <RefreshCw className={`h-3.5 w-3.5 ${checkingUpdates ? 'animate-spin' : ''}`} />
                      <span>{checkingUpdates ? 'Checking...' : 'Check for Updates'}</span>
                    </button>
                  )}
                </div>
              </div>

              {installedAppInfo?.platform === 'web' && (
                <p className="text-[11px] text-zinc-400">
                  The Web &amp; iOS Safari PWA updates automatically whenever you open or refresh
                  the site. Use the button above to force-clear cached files.
                </p>
              )}

              {updateCheckResult?.latest && installedAppInfo?.platform !== 'web' && (
                <div className="rounded-xl border border-white/10 bg-black/35 p-3 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-zinc-300">
                    <span className="font-semibold text-white">
                      {updateCheckResult.latest.fileName}
                      {updateCheckResult.latest.commit
                        ? ` · ${updateCheckResult.latest.commit}`
                        : ''}
                    </span>
                    {updateCheckResult.latest.size ? (
                      <span>
                        {(updateCheckResult.latest.size / (1024 * 1024)).toFixed(1)} MB
                      </span>
                    ) : null}
                  </div>
                  {updateCheckResult.latest.notes && (
                    <p className="text-[11px] text-zinc-400">{updateCheckResult.latest.notes}</p>
                  )}

                  {updateProgress && (
                    <div className="space-y-1">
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

                  <div className="flex flex-wrap items-center gap-2">
                    {installedAppInfo?.canSelfUpdate ? (
                      <button
                        type="button"
                        data-focusable="true"
                        disabled={installingUpdate}
                        onClick={() => {
                          const asset = updateCheckResult.latest;
                          if (!asset) return;
                          setInstallingUpdate(true);
                          setUpdateStatusMsg(null);
                          setUpdateNeedsPerm(false);
                          void installAppUpdate(asset, (p) => setUpdateProgress(p)).then((res) => {
                            if (!res.ok) {
                              setInstallingUpdate(false);
                              setUpdateProgress(null);
                              setUpdateNeedsPerm(Boolean(res.needsPermission));
                              setUpdateStatusMsg(res.error || 'Update failed.');
                            } else {
                              setUpdateStatusMsg(
                                installedAppInfo.platform === 'windows'
                                  ? 'Update ready — restarting Citadel TV...'
                                  : 'Installer opened — tap Install to finish updating.',
                              );
                            }
                          });
                        }}
                        className="inline-flex items-center gap-1.5 rounded-full bg-emerald-400 px-4 py-1.5 font-bold text-black hover:bg-emerald-300 disabled:opacity-60"
                      >
                        <Download className="h-3.5 w-3.5" />
                        <span>
                          {installingUpdate
                            ? 'Updating...'
                            : updateCheckResult.updateAvailable
                              ? 'Download & Install Update'
                              : 'Reinstall Latest'}
                        </span>
                      </button>
                    ) : (
                      <a
                        href={updateCheckResult.latest.url}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1.5 rounded-full bg-emerald-400 px-4 py-1.5 font-bold text-black hover:bg-emerald-300"
                      >
                        <Download className="h-3.5 w-3.5" />
                        <span>Download Latest Release (One-Time Setup)</span>
                      </a>
                    )}

                    {(installedAppInfo?.platform === 'android' ||
                      installedAppInfo?.platform === 'android-tv') &&
                      (updateNeedsPerm || installedAppInfo.canRequestPackageInstalls === false) && (
                        <button
                          type="button"
                          data-focusable="true"
                          onClick={() => {
                            void openAndroidInstallPermission();
                          }}
                          className="inline-flex items-center gap-1.5 rounded-full bg-amber-400 px-3.5 py-1.5 font-bold text-black hover:bg-amber-300"
                        >
                          <Shield className="h-3.5 w-3.5" />
                          <span>Allow App Installs</span>
                        </button>
                      )}
                  </div>
                </div>
              )}

              {updateStatusMsg && (
                <div className="text-[11px] font-medium text-zinc-200">{updateStatusMsg}</div>
              )}
            </div>

            {/* Install on Android & Android TV */}
            <div className="rounded-2xl border border-white/10 bg-zinc-900/70 p-4 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div className="min-w-[220px] flex-1 space-y-2">
                  <div className="text-sm font-semibold text-white">
                    Install on Android &amp; Android TV
                  </div>
                  <p className="text-zinc-400">
                    One-time install with permanent release signing — all future updates arrive
                    directly inside the app.
                  </p>
                  <div className="rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-[11px] text-zinc-300">
                    TV Downloader short link:{' '}
                    <code className="font-semibold text-emerald-300">
                      {typeof window !== 'undefined' && /^https?:/i.test(window.location.origin) && !window.location.origin.includes('localhost')
                        ? `${window.location.origin}/apk`
                        : 'https://github.com/WhiteBison1111/citadel-tv/releases/tag/latest'}
                    </code>
                  </div>
                  <div className="flex flex-wrap gap-2 pt-1">
                    <a
                      href={LATEST_TV_APK_URL}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1.5 rounded-full bg-white px-4 py-1.5 font-bold text-black hover:bg-zinc-200"
                    >
                      <Download className="h-3.5 w-3.5" />
                      <span>Download Android TV APK</span>
                    </a>
                    <a
                      href={LATEST_MOBILE_APK_URL}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/10 px-4 py-1.5 font-semibold text-white hover:bg-white/20"
                    >
                      <Download className="h-3.5 w-3.5" />
                      <span>Download Mobile APK</span>
                    </a>
                    <button
                      type="button"
                      data-focusable="true"
                      onClick={() => setPairModalMode('show')}
                      className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/10 px-4 py-1.5 font-semibold text-white hover:bg-white/20"
                    >
                      <QrCode className="h-3.5 w-3.5" />
                      <span>Show Setup QR for New Device</span>
                    </button>
                  </div>
                </div>
                {apkQrDataUrl && (
                  <div className="flex flex-col items-center gap-1.5 rounded-2xl bg-white p-2.5 text-center shadow-lg">
                    <img src={apkQrDataUrl} alt="Download Android TV APK QR Code" className="h-28 w-28" />
                    <span className="text-[10px] font-bold text-zinc-900">Scan for TV APK</span>
                  </div>
                )}
              </div>
            </div>

            <div className="rounded-2xl border border-sky-500/25 bg-sky-500/10 p-4 space-y-2 text-xs text-sky-100">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold">Install on iPhone / iPad (Safari Web App)</span>
                <span className="rounded-full bg-white/10 px-2.5 py-0.5 text-[10px] font-medium text-sky-200">
                  {typeof window !== 'undefined' &&
                  (window.matchMedia?.('(display-mode: standalone)').matches ||
                    (window.navigator as Navigator & { standalone?: boolean }).standalone)
                    ? 'Running Standalone'
                    : 'Browser Tab'}
                </span>
              </div>
              <ol className="list-decimal space-y-1 pl-4 text-sky-100/85">
                <li>
                  Open{' '}
                  <code className="text-white">
                    {typeof window !== 'undefined' ? window.location.origin : 'this site'}
                  </code>{' '}
                  in <strong>Safari</strong> on iPhone or iPad.
                </li>
                <li>
                  Tap the <strong>Share</strong> icon (square with upward arrow) at the bottom bar.
                </li>
                <li>
                  Tap <strong>Add to Home Screen</strong> &rarr; Citadel TV launches full-screen
                  like a native app with native AirPlay &amp; HLS playback.
                </li>
              </ol>
            </div>
          </div>
        )}
      </main>

      <DevicePairModal
        open={pairModalMode !== null}
        initialMode={pairModalMode ?? 'show'}
        onClose={() => setPairModalMode(null)}
        onPaired={() => {
          setSupaConfigMsg('Paired! Cloud Sync & Worker backend updated.');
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
        initialSourceProfileId={activeProfileId}
        onClose={() => setShowCopyAddonsModal(false)}
      />
    </div>
  );
};
