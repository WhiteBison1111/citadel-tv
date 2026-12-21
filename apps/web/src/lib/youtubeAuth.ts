import type { WeTubeChannelRef, WeTubePlaylistRef, WeTubeVideo } from '@normandy/shared';

const YT_API_BASE = 'https://www.googleapis.com/youtube/v3';
const YT_SCOPE = 'https://www.googleapis.com/auth/youtube.readonly';

interface GoogleTokenResponse {
  access_token?: string;
  expires_in?: number;
  error?: string;
  error_description?: string;
}

interface GoogleAccountsOauth2 {
  initTokenClient: (config: {
    client_id: string;
    scope: string;
    callback: (resp: GoogleTokenResponse) => void;
    error_callback?: (err: { message?: string; type?: string }) => void;
  }) => { requestAccessToken: (opts?: { prompt?: string }) => void };
}

let gisLoadPromise: Promise<GoogleAccountsOauth2 | null> | null = null;

function loadGoogleIdentityServices(): Promise<GoogleAccountsOauth2 | null> {
  if (typeof window === 'undefined') return Promise.resolve(null);
  const win = window as Window & { google?: { accounts?: { oauth2?: GoogleAccountsOauth2 } } };
  if (win.google?.accounts?.oauth2) return Promise.resolve(win.google.accounts.oauth2);
  if (gisLoadPromise) return gisLoadPromise;

  gisLoadPromise = new Promise((resolve) => {
    const existing = document.getElementById('citadel-gis-script');
    if (existing) {
      existing.addEventListener('load', () => resolve(win.google?.accounts?.oauth2 ?? null));
      existing.addEventListener('error', () => resolve(null));
      return;
    }
    const script = document.createElement('script');
    script.id = 'citadel-gis-script';
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.defer = true;
    script.onload = () => resolve(win.google?.accounts?.oauth2 ?? null);
    script.onerror = () => resolve(null);
    document.head.appendChild(script);
  });
  return gisLoadPromise;
}

export async function requestYouTubeOAuthToken(
  clientId: string,
): Promise<{ accessToken: string; expiresAt: number }> {
  const cleanId = clientId.trim();
  if (!cleanId) {
    throw new Error('Provide a Google OAuth 2.0 Web Client ID to sign in with YouTube.');
  }
  const oauth2 = await loadGoogleIdentityServices();
  if (!oauth2) {
    throw new Error('Could not load Google Sign-In script. Check your network or ad blocker.');
  }

  return new Promise((resolve, reject) => {
    try {
      const client = oauth2.initTokenClient({
        client_id: cleanId,
        scope: YT_SCOPE,
        callback: (resp) => {
          if (resp.error || !resp.access_token) {
            reject(new Error(resp.error_description || resp.error || 'Google sign-in was cancelled.'));
            return;
          }
          const ttlSec = typeof resp.expires_in === 'number' && resp.expires_in > 0 ? resp.expires_in : 3500;
          resolve({
            accessToken: resp.access_token,
            expiresAt: Date.now() + ttlSec * 1000,
          });
        },
        error_callback: (err) => {
          reject(new Error(err?.message || 'Google Sign-In popup closed or blocked.'));
        },
      });
      client.requestAccessToken({ prompt: 'consent' });
    } catch (err) {
      reject(err instanceof Error ? err : new Error('Failed to start YouTube OAuth flow.'));
    }
  });
}

async function ytGet<T>(accessToken: string, path: string): Promise<T> {
  const res = await fetch(`${YT_API_BASE}${path}`, {
    headers: { Authorization: `Bearer ${accessToken}` },
    signal: AbortSignal.timeout(12_000),
  });
  if (!res.ok) {
    if (res.status === 401) throw new Error('YouTube session expired. Please reconnect.');
    throw new Error(`YouTube API HTTP ${res.status}`);
  }
  return (await res.json()) as T;
}

export async function fetchMyYouTubeProfile(accessToken: string): Promise<{
  channelId?: string;
  channelName: string;
  channelAvatar?: string;
}> {
  const data = await ytGet<{
    items?: Array<{
      id?: string;
      snippet?: {
        title?: string;
        thumbnails?: { default?: { url?: string }; medium?: { url?: string } };
      };
    }>;
  }>(accessToken, '/channels?part=snippet&mine=true');
  const ch = data.items?.[0];
  return {
    channelId: ch?.id,
    channelName: ch?.snippet?.title || 'YouTube Account',
    channelAvatar: ch?.snippet?.thumbnails?.medium?.url || ch?.snippet?.thumbnails?.default?.url,
  };
}

export async function fetchMyYouTubeSubscriptions(
  accessToken: string,
): Promise<WeTubeChannelRef[]> {
  const data = await ytGet<{
    items?: Array<{
      snippet?: {
        title?: string;
        resourceId?: { channelId?: string };
        thumbnails?: { default?: { url?: string }; medium?: { url?: string } };
      };
    }>;
  }>(accessToken, '/subscriptions?part=snippet&mine=true&maxResults=50&order=alphabetical');
  const now = new Date().toISOString();
  return (data.items ?? [])
    .map((it): WeTubeChannelRef | null => {
      const channelId = it.snippet?.resourceId?.channelId;
      if (!channelId) return null;
      return {
        channelId,
        name: it.snippet?.title || 'Channel',
        avatar: it.snippet?.thumbnails?.medium?.url || it.snippet?.thumbnails?.default?.url,
        subscribedAt: now,
      };
    })
    .filter((x): x is WeTubeChannelRef => Boolean(x));
}

function isoDurationToSec(iso?: string): number | undefined {
  if (!iso) return undefined;
  const m = iso.match(/^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/);
  if (!m) return undefined;
  return Number(m[1] ?? 0) * 3600 + Number(m[2] ?? 0) * 60 + Number(m[3] ?? 0);
}

function formatDuration(sec?: number): string | undefined {
  if (!sec || sec <= 0) return undefined;
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  return h > 0
    ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
    : `${m}:${String(s).padStart(2, '0')}`;
}

export async function fetchMyYouTubeLikedVideos(accessToken: string): Promise<WeTubeVideo[]> {
  const data = await ytGet<{
    items?: Array<{
      id?: string;
      snippet?: {
        title?: string;
        channelTitle?: string;
        channelId?: string;
        publishedAt?: string;
        description?: string;
        thumbnails?: { high?: { url?: string }; medium?: { url?: string } };
      };
      contentDetails?: { duration?: string };
      statistics?: { viewCount?: string };
    }>;
  }>(accessToken, '/videos?part=snippet,contentDetails,statistics&myRating=like&maxResults=30');

  return (data.items ?? [])
    .filter((it) => it.id && /^[a-zA-Z0-9_-]{11}$/.test(it.id))
    .map((it) => {
      const durationSec = isoDurationToSec(it.contentDetails?.duration);
      const views = it.statistics?.viewCount ? Number(it.statistics.viewCount) : undefined;
      return {
        videoId: it.id!,
        title: it.snippet?.title || 'Untitled',
        author: it.snippet?.channelTitle || 'YouTube',
        authorId: it.snippet?.channelId,
        thumbnail:
          it.snippet?.thumbnails?.high?.url ||
          it.snippet?.thumbnails?.medium?.url ||
          `https://i.ytimg.com/vi/${it.id}/hqdefault.jpg`,
        durationSec,
        durationText: formatDuration(durationSec),
        views,
        viewsText:
          views !== undefined && Number.isFinite(views)
            ? views >= 1_000_000
              ? `${(views / 1_000_000).toFixed(1)}M views`
              : views >= 1_000
                ? `${(views / 1_000).toFixed(1)}K views`
                : `${views} views`
            : undefined,
        publishedText: it.snippet?.publishedAt?.slice(0, 10),
        description: it.snippet?.description?.slice(0, 300),
      };
    });
}

export async function fetchMyYouTubePlaylists(accessToken: string): Promise<WeTubePlaylistRef[]> {
  const data = await ytGet<{
    items?: Array<{
      id?: string;
      snippet?: {
        title?: string;
        thumbnails?: { high?: { url?: string }; medium?: { url?: string } };
      };
      contentDetails?: { itemCount?: number };
    }>;
  }>(accessToken, '/playlists?part=snippet,contentDetails&mine=true&maxResults=25');

  return (data.items ?? [])
    .filter((it) => Boolean(it.id))
    .map((it) => ({
      playlistId: it.id!,
      title: it.snippet?.title || 'Untitled Playlist',
      thumbnail: it.snippet?.thumbnails?.high?.url || it.snippet?.thumbnails?.medium?.url,
      itemCount: it.contentDetails?.itemCount,
      source: 'oauth' as const,
    }));
}

export async function fetchYouTubePlaylistItemsOAuth(
  accessToken: string,
  playlistId: string,
): Promise<WeTubeVideo[]> {
  const data = await ytGet<{
    items?: Array<{
      snippet?: {
        title?: string;
        videoOwnerChannelTitle?: string;
        videoOwnerChannelId?: string;
        publishedAt?: string;
        description?: string;
        resourceId?: { videoId?: string };
        thumbnails?: { high?: { url?: string }; medium?: { url?: string } };
      };
    }>;
  }>(
    accessToken,
    `/playlistItems?part=snippet&playlistId=${encodeURIComponent(playlistId)}&maxResults=35`,
  );

  return (data.items ?? [])
    .map((it): WeTubeVideo | null => {
      const videoId = it.snippet?.resourceId?.videoId;
      if (!videoId || !/^[a-zA-Z0-9_-]{11}$/.test(videoId)) return null;
      return {
        videoId,
        title: it.snippet?.title || 'Untitled',
        author: it.snippet?.videoOwnerChannelTitle || 'YouTube',
        authorId: it.snippet?.videoOwnerChannelId,
        thumbnail:
          it.snippet?.thumbnails?.high?.url ||
          it.snippet?.thumbnails?.medium?.url ||
          `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
        publishedText: it.snippet?.publishedAt?.slice(0, 10),
        description: it.snippet?.description?.slice(0, 300),
      };
    })
    .filter((x): x is WeTubeVideo => Boolean(x));
}

export function extractYouTubePlaylistId(input: string): string | null {
  const trimmed = input.trim();
  if (/^(PL|UU|FL|RD|OLAK5uy_)[a-zA-Z0-9_-]{10,}$/.test(trimmed)) return trimmed;
  try {
    const u = new URL(trimmed);
    const list = u.searchParams.get('list');
    if (list && /^[a-zA-Z0-9_-]{10,64}$/.test(list)) return list;
  } catch {
    // not a URL
  }
  return null;
}

export function parseTakeoutSubscriptionsCsv(csvText: string): WeTubeChannelRef[] {
  const lines = csvText.split(/\r?\n/).filter((l) => l.trim().length > 0);
  const now = new Date().toISOString();
  const out: WeTubeChannelRef[] = [];
  const seen = new Set<string>();

  for (const line of lines) {
    // Handle quoted CSV cells gracefully
    const cells = line.match(/(".*?"|[^",]+)(?=\s*,|\s*$)/g)?.map((c) => c.replace(/^"|"$/g, '').trim()) ?? [];
    const chId = cells[0] ?? '';
    if (!/^UC[a-zA-Z0-9_-]{20,26}$/.test(chId) || seen.has(chId)) continue;
    seen.add(chId);
    const name = cells[2] || cells[1] || 'Subscribed Channel';
    out.push({ channelId: chId, name, subscribedAt: now });
  }
  return out;
}

export function parseTakeoutWatchHistoryJson(jsonText: string): WeTubeVideo[] {
  const parsed = JSON.parse(jsonText) as Array<{
    title?: string;
    titleUrl?: string;
    time?: string;
    subtitles?: Array<{ name?: string; url?: string }>;
  }>;
  if (!Array.isArray(parsed)) return [];
  const out: WeTubeVideo[] = [];
  const seen = new Set<string>();

  for (const row of parsed) {
    const url = row.titleUrl ?? '';
    const m = url.match(/[?&]v=([a-zA-Z0-9_-]{11})/);
    if (!m || seen.has(m[1])) continue;
    seen.add(m[1]);
    const videoId = m[1];
    const cleanTitle = (row.title ?? 'Untitled').replace(/^Watched\s+/i, '').trim() || 'Untitled';
    const sub = row.subtitles?.[0];
    const chMatch = sub?.url?.match(/(UC[a-zA-Z0-9_-]{20,26})/);
    out.push({
      videoId,
      title: cleanTitle,
      author: sub?.name || 'YouTube',
      authorId: chMatch?.[1],
      thumbnail: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
      publishedText: row.time?.slice(0, 10),
    });
    if (out.length >= 50) break;
  }
  return out;
}
