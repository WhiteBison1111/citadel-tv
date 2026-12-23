export interface DevicePairingPayload {
  v: 1;
  workerUrl?: string;
  appUrl?: string;
  supabaseUrl?: string;
  supabaseAnonKey?: string;
  handoffCode?: string;
  handoffSecret?: string;
  handoffKey?: string;
}

const PREFIX = 'citadel-pair:';

function isValidHttpUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    return u.protocol === 'https:' || u.protocol === 'http:';
  } catch {
    return false;
  }
}

function cleanUrl(raw?: string): string | undefined {
  if (!raw || typeof raw !== 'string') return undefined;
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed || !isValidHttpUrl(trimmed)) return undefined;
  return trimmed;
}

function utf8ToBase64Url(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlToUtf8(b64url: string): string | null {
  try {
    const padded = b64url.replace(/-/g, '+').replace(/_/g, '/');
    const padLen = (4 - (padded.length % 4)) % 4;
    const binary = atob(padded + '='.repeat(padLen));
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new TextDecoder().decode(bytes);
  } catch {
    return null;
  }
}

/**
 * Encodes public client endpoint config (Worker URL, App URL, Supabase URL, Supabase anon key)
 * plus optional one-time E2E-encrypted handoff pointers (code, claimSecret, ephemeral decryption key).
 * Never embeds passwords, session tokens, or private API keys directly in the QR string.
 */
export function encodeDevicePairingCode(payload: DevicePairingPayload): string {
  const compact: {
    v: 1;
    w?: string;
    a?: string;
    u?: string;
    k?: string;
    c?: string;
    s?: string;
    ek?: string;
  } = { v: 1 };
  const w = cleanUrl(payload.workerUrl);
  const a = cleanUrl(payload.appUrl);
  const u = cleanUrl(payload.supabaseUrl);
  const k = typeof payload.supabaseAnonKey === 'string' ? payload.supabaseAnonKey.trim() : '';
  const c = typeof payload.handoffCode === 'string' ? payload.handoffCode.trim().toUpperCase() : '';
  const s = typeof payload.handoffSecret === 'string' ? payload.handoffSecret.trim() : '';
  const ek = typeof payload.handoffKey === 'string' ? payload.handoffKey.trim() : '';
  if (w) compact.w = w;
  if (a) compact.a = a;
  if (u && k) {
    compact.u = u;
    compact.k = k;
  }
  if (c && s && ek) {
    compact.c = c;
    compact.s = s;
    compact.ek = ek;
  }
  return `${PREFIX}${utf8ToBase64Url(JSON.stringify(compact))}`;
}

export function decodeDevicePairingCode(raw: string): DevicePairingPayload | null {
  if (!raw || typeof raw !== 'string') return null;
  let candidate = raw.trim();
  if (!candidate) return null;

  // 1. Handle full URLs with #citadel-pair=... or ?pair=...
  if (/^https?:\/\//i.test(candidate)) {
    try {
      const parsedUrl = new URL(candidate);
      const hash = parsedUrl.hash || '';
      const hashMatch = hash.match(/citadel-pair=([^&]+)/i);
      const queryVal = parsedUrl.searchParams.get('pair');
      if (hashMatch && hashMatch[1]) {
        candidate = decodeURIComponent(hashMatch[1]);
      } else if (queryVal) {
        candidate = queryVal;
      } else {
        return null;
      }
    } catch {
      return null;
    }
  }

  // 2. Strip prefix if present
  if (candidate.toLowerCase().startsWith(PREFIX)) {
    candidate = candidate.slice(PREFIX.length).trim();
  }

  // 3. Parse either raw JSON or base64url JSON
  let jsonStr: string | null = null;
  if (candidate.startsWith('{')) {
    jsonStr = candidate;
  } else {
    jsonStr = base64UrlToUtf8(candidate);
  }
  if (!jsonStr) return null;

  try {
    const obj = JSON.parse(jsonStr) as Record<string, unknown>;
    if (!obj || typeof obj !== 'object') return null;

    const rawWorker = typeof obj.w === 'string' ? obj.w : typeof obj.workerUrl === 'string' ? obj.workerUrl : undefined;
    const rawApp = typeof obj.a === 'string' ? obj.a : typeof obj.appUrl === 'string' ? obj.appUrl : undefined;
    const rawSupaUrl = typeof obj.u === 'string' ? obj.u : typeof obj.supabaseUrl === 'string' ? obj.supabaseUrl : undefined;
    const rawSupaKey = typeof obj.k === 'string' ? obj.k : typeof obj.supabaseAnonKey === 'string' ? obj.supabaseAnonKey : undefined;
    const rawCode = typeof obj.c === 'string' ? obj.c : typeof obj.handoffCode === 'string' ? obj.handoffCode : undefined;
    const rawSecret = typeof obj.s === 'string' ? obj.s : typeof obj.handoffSecret === 'string' ? obj.handoffSecret : undefined;
    const rawEk = typeof obj.ek === 'string' ? obj.ek : typeof obj.handoffKey === 'string' ? obj.handoffKey : undefined;

    const workerUrl = cleanUrl(rawWorker);
    const appUrl = cleanUrl(rawApp);
    const supabaseUrl = cleanUrl(rawSupaUrl);
    const supabaseAnonKey = rawSupaKey?.trim() || undefined;
    const handoffCode = rawCode?.trim().toUpperCase() || undefined;
    const handoffSecret = rawSecret?.trim() || undefined;
    const handoffKey = rawEk?.trim() || undefined;

    const hasValidSupabase = Boolean(supabaseUrl && supabaseAnonKey);
    const hasValidHandoff = Boolean(handoffCode && handoffSecret && handoffKey);
    if (!workerUrl && !hasValidSupabase && !hasValidHandoff) {
      return null;
    }

    return {
      v: 1,
      ...(workerUrl ? { workerUrl } : {}),
      ...(appUrl ? { appUrl } : {}),
      ...(hasValidSupabase ? { supabaseUrl, supabaseAnonKey } : {}),
      ...(hasValidHandoff ? { handoffCode, handoffSecret, handoffKey } : {}),
    };
  } catch {
    return null;
  }
}
