import React, { useEffect, useState } from 'react';
import {
  Bookmark,
  Home,
  Maximize,
  Minimize,
  PlaySquare,
  Search,
  Settings,
  Trophy,
  Tv,
} from 'lucide-react';
import { useAppStore, type ActiveTab } from '../store/useAppStore';
import { getDesktopBridgeInfo } from '../lib/api';
import { isTvPlatform } from '../lib/platform';
import { ProfileAvatar } from './ProfileAvatar';

export const TopNavPill: React.FC = () => {
  const {
    activeTab,
    setActiveTab,
    librarySection,
    setLibrarySection,
    librarySearchOpen,
    setLibrarySearchOpen,
    profiles,
    activeProfileId,
    pinnedMatch,
    openTitleDetail,
    openActorProfile,
    appearance,
  } = useAppStore();

  const formatNow = () =>
    new Date().toLocaleTimeString([], {
      hour: 'numeric',
      minute: '2-digit',
      hour12: appearance.clockFormat !== '24h',
    });

  const [clock, setClock] = useState(formatNow);
  const [isFullscreen, setIsFullscreen] = useState(false);

  useEffect(() => {
    setClock(formatNow());
    const id = setInterval(() => {
      setClock(formatNow());
    }, 15_000);
    return () => clearInterval(id);
  }, [appearance.clockFormat]);

  useEffect(() => {
    const bridgeWin = getDesktopBridgeInfo()?.window;
    if (bridgeWin?.isFullscreen) {
      void bridgeWin.isFullscreen().then((fs) => setIsFullscreen(Boolean(fs))).catch(() => {});
    }
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  const isTv = isTvPlatform();
  const currentProfile = profiles.find((p) => p.id === activeProfileId) ?? profiles[0];
  const showSports = appearance.showSportsTab !== false;
  const showWetube = appearance.showWetubeTab !== false;

  const navigateHomeDiscover = () => {
    openTitleDetail(null);
    openActorProfile(null);
    setActiveTab('home');
    setLibrarySection('discover');
    setLibrarySearchOpen(false);
  };

  const navigateSearch = () => {
    openTitleDetail(null);
    openActorProfile(null);
    setActiveTab('home');
    setLibrarySection('discover');
    setLibrarySearchOpen(activeTab === 'home' ? !librarySearchOpen : true);
  };

  const navigateWatchlist = () => {
    openTitleDetail(null);
    openActorProfile(null);
    setActiveTab('home');
    setLibrarySection('watchlist');
    setLibrarySearchOpen(false);
  };

  const navigateTab = (tab: ActiveTab) => {
    openTitleDetail(null);
    openActorProfile(null);
    setLibrarySearchOpen(false);
    setActiveTab(tab);
  };

  const handleToggleFullscreen = async () => {
    const bridgeWin = getDesktopBridgeInfo()?.window;
    if (bridgeWin?.toggleFullscreen) {
      const res = await bridgeWin.toggleFullscreen().catch(() => null);
      if (res && typeof res.fullscreen === 'boolean') {
        setIsFullscreen(res.fullscreen);
      }
      return;
    }
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
        setIsFullscreen(false);
      } else {
        await document.documentElement.requestFullscreen();
        setIsFullscreen(true);
      }
    } catch {
      // Ignore fullscreen denial on restricted platforms (e.g., iOS Safari)
    }
  };

  const isHomeActive =
    activeTab === 'home' && librarySection === 'discover' && !librarySearchOpen;
  const isSearchActive = activeTab === 'home' && librarySearchOpen;
  const isWatchlistActive =
    activeTab === 'home' && librarySection === 'watchlist' && !librarySearchOpen;
  const isLiveActive = activeTab === 'live';
  const isSportsActive = activeTab === 'sports';
  const isWetubeActive = activeTab === 'wetube';
  const isProfilesActive = activeTab === 'profiles';
  const isSettingsActive = activeTab === 'settings';

  const railItems: Array<{
    id: string;
    label: string;
    icon: React.ReactNode;
    active: boolean;
    onClick: () => void;
    hidden?: boolean;
  }> = [
    {
      id: 'home',
      label: 'Home',
      icon: <Home className="h-[19px] w-[19px]" />,
      active: isHomeActive,
      onClick: navigateHomeDiscover,
    },
    {
      id: 'search',
      label: 'Search',
      icon: <Search className="h-[19px] w-[19px]" />,
      active: isSearchActive,
      onClick: navigateSearch,
    },
    {
      id: 'watchlist',
      label: 'Watchlist',
      icon: <Bookmark className="h-[19px] w-[19px]" />,
      active: isWatchlistActive,
      onClick: navigateWatchlist,
    },
    {
      id: 'live',
      label: 'Live TV',
      icon: <Tv className="h-[19px] w-[19px]" />,
      active: isLiveActive,
      onClick: () => navigateTab('live'),
    },
    {
      id: 'sports',
      label: 'Sports',
      icon: <Trophy className="h-[19px] w-[19px]" />,
      active: isSportsActive,
      onClick: () => navigateTab('sports'),
      hidden: !showSports,
    },
    {
      id: 'wetube',
      label: 'WeTube',
      icon: <PlaySquare className="h-[19px] w-[19px]" />,
      active: isWetubeActive,
      onClick: () => navigateTab('wetube'),
      hidden: !showWetube,
    },
    {
      id: 'settings',
      label: 'Settings',
      icon: <Settings className="h-[19px] w-[19px]" />,
      active: isSettingsActive,
      onClick: () => navigateTab('settings'),
    },
  ];

  const visibleRailItems = railItems.filter((item) => !item.hidden);

  return (
    <>
      {/* Desktop / TV Left Floating Vertical Icon Rail (Nuvio Style) */}
      <aside
        aria-label="Primary Navigation"
        data-tv-col="true"
        className={`fixed inset-y-0 left-0 z-30 flex-col items-center justify-between overflow-visible bg-gradient-to-r from-[#09090b]/90 via-[#09090b]/50 to-transparent ${
          isTv ? 'flex w-[68px] py-3' : 'hidden w-[72px] py-5 md:flex'
        }`}
      >
        {/* Top-left Profile Avatar */}
        <div className="group relative">
          <button
            type="button"
            data-focusable="true"
            onClick={() => navigateTab('profiles')}
            title={`${currentProfile?.name ?? 'Profiles'}`}
            className={`relative flex items-center justify-center rounded-full p-0.5 transition ${
              isTv ? 'h-9 w-9' : 'h-10 w-10'
            } ${
              isProfilesActive
                ? 'ring-2 ring-[var(--accent)] shadow-lg'
                : 'ring-1 ring-white/25 hover:ring-white/60'
            }`}
          >
            <ProfileAvatar
              avatarId={currentProfile?.avatarId ?? 'popcorn'}
              customAvatarUrl={currentProfile?.customAvatarUrl}
              size="sm"
            />
            {currentProfile?.type === 'kids' && (
              <span className="absolute -bottom-1 -right-1 rounded-full bg-sky-500 px-1 py-0 text-[8px] font-black text-white shadow">
                KIDS
              </span>
            )}
          </button>
          <span className="pointer-events-none absolute left-14 top-1/2 -translate-y-1/2 whitespace-nowrap rounded-lg border border-white/15 bg-zinc-950/95 px-2.5 py-1 text-xs font-semibold text-white opacity-0 shadow-glass transition group-hover:opacity-100 group-focus-within:opacity-100">
            {currentProfile?.name ?? 'Profiles'}
          </span>
        </div>

        {/* Vertically Centered Navigation Icons */}
        <nav className={`flex flex-col items-center ${isTv ? 'gap-2' : 'gap-3.5'}`}>
          {visibleRailItems.map((item) => (
            <div key={item.id} className="group relative">
              <button
                type="button"
                data-focusable="true"
                onClick={item.onClick}
                aria-label={item.label}
                className={`flex items-center justify-center transition ${
                  isTv ? 'h-9 w-9 rounded-xl' : 'h-11 w-11 rounded-2xl'
                } ${
                  item.active
                    ? 'accent-bg shadow-[0_6px_22px_rgba(0,0,0,0.45)]'
                    : 'text-zinc-300 hover:bg-white/12 hover:text-white'
                }`}
              >
                {item.icon}
              </button>
              <span className="pointer-events-none absolute left-14 top-1/2 -translate-y-1/2 whitespace-nowrap rounded-lg border border-white/15 bg-zinc-950/95 px-2.5 py-1 text-xs font-semibold text-white opacity-0 shadow-glass transition group-hover:opacity-100 group-focus-within:opacity-100">
                {item.label}
              </span>
            </div>
          ))}
        </nav>

        {/* Bottom Spacer to match Nuvio vertical symmetry */}
        <div className={isTv ? 'h-3' : 'h-10'} aria-hidden="true" />
      </aside>

      {/* Mobile Top Safe-Area Scrim so scrolled content never clashes with iOS status bar / Dynamic Island */}
      {!isTv && (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed inset-x-0 top-0 z-30 h-[env(safe-area-inset-top,0px)] bg-[#09090b]/85 backdrop-blur-md md:hidden"
        />
      )}

      {/* Subtle Top-Right Floating Utility Cluster */}
      <div className="fixed right-4 top-[calc(env(safe-area-inset-top,0px)+0.75rem)] z-40 flex items-center gap-2 sm:right-6 sm:top-4">
        {pinnedMatch && (
          <button
            type="button"
            data-focusable="true"
            onClick={() => navigateTab('sports')}
            className="hidden sm:flex items-center gap-2 rounded-full border border-emerald-500/30 bg-black/55 px-3 py-1.5 text-xs font-semibold text-zinc-100 backdrop-blur-md hover:border-emerald-400/60"
          >
            <span className="h-2 w-2 rounded-full bg-emerald-400 animate-pulse" />
            <span>
              {pinnedMatch.home.abbreviation} {pinnedMatch.home.score ?? 0} -{' '}
              {pinnedMatch.away.score ?? 0} {pinnedMatch.away.abbreviation}
            </span>
            {pinnedMatch.minute && <span className="text-emerald-400">{pinnedMatch.minute}</span>}
          </button>
        )}

        <div className="flex items-center gap-2 rounded-full border border-white/10 bg-black/45 px-3 py-1.5 backdrop-blur-md">
          <img
            src="/icons/icon-192.png?v=4"
            alt="Citadel TV"
            className="h-5 w-5 rounded-md object-cover ring-1 ring-white/15"
          />
          <span className="text-xs font-bold tracking-tight text-white">Citadel TV</span>
          {appearance.showClock && (
            <>
              <span className="h-1 w-1 rounded-full accent-dot" />
              <span className="text-[11px] font-medium text-zinc-300">{clock}</span>
            </>
          )}
        </div>

        {!isTv && (
          <button
            type="button"
            data-focusable="true"
            onClick={() => void handleToggleFullscreen()}
            title={isFullscreen ? 'Exit Fullscreen' : 'Fullscreen'}
            aria-label={isFullscreen ? 'Exit Fullscreen' : 'Enter Fullscreen'}
            className="hidden h-9 w-9 items-center justify-center rounded-2xl border border-white/15 bg-black/45 text-zinc-200 backdrop-blur-md transition hover:bg-white/15 hover:text-white sm:flex"
          >
            {isFullscreen ? <Minimize className="h-4 w-4" /> : <Maximize className="h-4 w-4" />}
          </button>
        )}
      </div>

      {/* Mobile Top-Left Profile Pill (keeps mobile clean without stealing hero height) */}
      {!isTv && (
        <div className="fixed left-3.5 top-[calc(env(safe-area-inset-top,0px)+0.75rem)] z-40 flex items-center gap-2 md:hidden">
          <button
            type="button"
            data-focusable="true"
            onClick={() => navigateTab('profiles')}
            aria-label={`Switch profile (${currentProfile?.name ?? 'Profile'})`}
            className={`flex items-center gap-1.5 rounded-full border bg-black/75 px-2.5 py-1 text-xs font-semibold text-zinc-100 shadow-lg backdrop-blur-md transition active:scale-95 ${
              isProfilesActive ? 'border-[var(--accent)] ring-1 ring-[var(--accent)]' : 'border-white/25 hover:border-white/50'
            }`}
          >
            <ProfileAvatar
              avatarId={currentProfile?.avatarId ?? 'popcorn'}
              customAvatarUrl={currentProfile?.customAvatarUrl}
              size="sm"
            />
            <span className="max-w-[88px] truncate">{currentProfile?.name ?? 'Profile'}</span>
          </button>
        </div>
      )}

      {/* Mobile Compact Bottom Tab Bar */}
      {!isTv && (
        <nav
          aria-label="Mobile Navigation"
          className="fixed inset-x-0 bottom-0 z-30 flex items-center justify-around border-t border-white/10 bg-[#09090b]/92 px-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] pt-2 backdrop-blur-xl md:hidden"
        >
          {visibleRailItems.map((item) => (
            <button
              key={item.id}
              type="button"
              data-focusable="true"
              onClick={item.onClick}
              className={`flex flex-col items-center gap-0.5 rounded-xl px-2 py-1.5 text-[10px] font-semibold transition ${
                item.active ? 'accent-bg' : 'text-zinc-400 hover:text-white'
              }`}
            >
              {item.icon}
              <span>{item.label}</span>
            </button>
          ))}
        </nav>
      )}
    </>
  );
};
