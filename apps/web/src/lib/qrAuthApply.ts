import {
  mergeSyncedByokKeys,
  type QrAuthHandoffPayload,
  type SyncedByokKeys,
} from '@normandy/shared';
import { configureRuntimeSupabase, getSupabaseClient } from './supabase';
import { useAppStore } from '../store/useAppStore';

const APP_WEB_URL_STORAGE_KEY = 'citadel:app-web-url';

export function getSavedAppWebUrl(): string {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const saved = (window.localStorage.getItem(APP_WEB_URL_STORAGE_KEY) || '').trim();
      if (saved && /^https?:\/\//i.test(saved)) {
        return saved.replace(/\/+$/, '');
      }
    }
  } catch {
    // Ignore storage error
  }
  if (typeof window !== 'undefined') {
    const host = (window.location.hostname || '').toLowerCase();
    if (
      window.location.protocol === 'https:' &&
      host &&
      host !== 'localhost' &&
      host !== '127.0.0.1'
    ) {
      return window.location.origin.replace(/\/+$/, '');
    }
  }
  return '';
}

export function saveAppWebUrl(url: string): void {
  const clean = (url || '').trim().replace(/\/+$/, '');
  if (!clean || !/^https?:\/\//i.test(clean)) return;
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(APP_WEB_URL_STORAGE_KEY, clean);
    }
  } catch {
    // Ignore storage error
  }
}

export function countSyncableByokKeys(keys?: Partial<SyncedByokKeys> | null): number {
  if (!keys) return 0;
  let count = 0;
  if (keys.tmdbApiKey?.trim()) count++;
  if (keys.geminiApiKey?.trim()) count++;
  if (keys.groqApiKey?.trim()) count++;
  if (keys.customAiApiKey?.trim()) count++;
  if (keys.customWorkerUrl?.trim()) count++;
  if (keys.googleClientId?.trim()) count++;
  return count;
}

export async function applyQrAuthHandoff(
  payload: QrAuthHandoffPayload,
): Promise<{
  signedInEmail?: string;
  syncedKeysCount: number;
  configuredCloud: boolean;
}> {
  if (payload.appUrl) {
    saveAppWebUrl(payload.appUrl);
  }

  const store = useAppStore.getState();
  const mergedKeysInput: Partial<SyncedByokKeys> = {
    ...(payload.syncedByokKeys ?? {}),
    ...(payload.workerUrl ? { customWorkerUrl: payload.workerUrl } : {}),
  };

  let syncedKeysCount = 0;
  if (Object.keys(mergedKeysInput).length > 0) {
    const currentByok = store.byok;
    const nextByok = mergeSyncedByokKeys(currentByok, mergedKeysInput);
    if (payload.workerUrl && !nextByok.customWorkerUrl?.trim()) {
      nextByok.customWorkerUrl = payload.workerUrl;
    }
    store.setByok(nextByok);
    syncedKeysCount = countSyncableByokKeys(payload.syncedByokKeys);
  }

  let configuredCloud = false;
  if (payload.supabaseUrl && payload.supabaseAnonKey) {
    configuredCloud = configureRuntimeSupabase(payload.supabaseUrl, payload.supabaseAnonKey);
  }

  let signedInEmail: string | undefined;
  if (payload.accessToken && payload.refreshToken) {
    const client = getSupabaseClient();
    if (client) {
      const { data, error } = await client.auth.setSession({
        access_token: payload.accessToken,
        refresh_token: payload.refreshToken,
      });
      if (error) {
        throw new Error(`Could not sign in with transferred session: ${error.message}`);
      }
      const userId = data.user?.id ?? null;
      const email = data.user?.email ?? payload.email ?? null;
      signedInEmail = email ?? undefined;
      if (userId) {
        await useAppStore.getState().hydrateFromCloud(userId, email, {
          interactiveLogin: true,
        });
      }
      // If we just transferred API keys, suppress the "Unlock vault" reminder pill for this device
      if (syncedKeysCount > 0) {
        const latest = useAppStore.getState();
        if (latest.remoteKeyVault?.updatedAt) {
          try {
            window.localStorage.setItem(
              'citadel:vault-synced-at',
              latest.remoteKeyVault.updatedAt,
            );
          } catch {
            // Ignore storage error
          }
        }
      }
    }
  }

  return {
    signedInEmail,
    syncedKeysCount,
    configuredCloud,
  };
}
