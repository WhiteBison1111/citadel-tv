import type { SyncedByokKeys } from './types.js';

export interface EncryptedQrAuthBlob {
  v: 1;
  ivB64: string;
  ctB64: string;
}

export interface QrAuthHandoffPayload {
  v: 1;
  workerUrl?: string;
  appUrl?: string;
  supabaseUrl?: string;
  supabaseAnonKey?: string;
  accessToken?: string;
  refreshToken?: string;
  email?: string;
  syncedByokKeys?: Partial<SyncedByokKeys>;
  createdAt: number;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function bytesToBase64Url(bytes: Uint8Array): string {
  return bytesToBase64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlToBytes(b64url: string): Uint8Array {
  const padded = b64url.trim().replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (padded.length % 4)) % 4;
  return base64ToBytes(padded + '='.repeat(padLen));
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

async function importAesKey(keyB64Url: string): Promise<CryptoKey> {
  const raw = base64UrlToBytes(keyB64Url);
  if (raw.byteLength !== 32) {
    throw new Error('Invalid ephemeral QR encryption key length');
  }
  return globalThis.crypto.subtle.importKey(
    'raw',
    toArrayBuffer(raw),
    { name: 'AES-GCM' },
    false,
    ['encrypt', 'decrypt'],
  );
}

export function generateEphemeralQrKey(): string {
  const keyBytes = new Uint8Array(32);
  globalThis.crypto.getRandomValues(keyBytes);
  return bytesToBase64Url(keyBytes);
}

/**
 * Returns the lowercase 64-hex SHA-256 hash of the base64url ephemeral key.
 * Sent to the Worker at /tv-login/start and verified at /tv-login/approve so
 * an attacker cannot substitute their own key for a victim's pairing code.
 */
export async function hashQrEphemeralKey(keyB64Url: string): Promise<string> {
  const bytes = new TextEncoder().encode(keyB64Url.trim());
  const digest = await globalThis.crypto.subtle.digest('SHA-256', toArrayBuffer(bytes));
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export async function encryptQrAuthPayload(
  payload: QrAuthHandoffPayload,
  keyB64Url: string,
): Promise<EncryptedQrAuthBlob> {
  const key = await importAesKey(keyB64Url);
  const iv = new Uint8Array(12);
  globalThis.crypto.getRandomValues(iv);
  const plaintext = new TextEncoder().encode(JSON.stringify(payload));
  const ct = await globalThis.crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: toArrayBuffer(iv) },
    key,
    toArrayBuffer(plaintext),
  );
  return {
    v: 1,
    ivB64: bytesToBase64(iv),
    ctB64: bytesToBase64(new Uint8Array(ct)),
  };
}

export async function decryptQrAuthPayload(
  blob: EncryptedQrAuthBlob,
  keyB64Url: string,
): Promise<QrAuthHandoffPayload> {
  if (!blob || blob.v !== 1 || typeof blob.ivB64 !== 'string' || typeof blob.ctB64 !== 'string') {
    throw new Error('Invalid encrypted QR auth payload');
  }
  const key = await importAesKey(keyB64Url);
  const iv = base64ToBytes(blob.ivB64);
  const ct = base64ToBytes(blob.ctB64);
  const pt = await globalThis.crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: toArrayBuffer(iv) },
    key,
    toArrayBuffer(ct),
  );
  const parsed = JSON.parse(new TextDecoder().decode(pt)) as QrAuthHandoffPayload;
  if (!parsed || typeof parsed !== 'object' || parsed.v !== 1) {
    throw new Error('Decrypted QR auth payload has unexpected format');
  }
  if (typeof parsed.createdAt === 'number' && Number.isFinite(parsed.createdAt)) {
    const ageMs = Date.now() - parsed.createdAt;
    if (ageMs > 15 * 60 * 1000 || ageMs < -5 * 60 * 1000) {
      throw new Error('QR sign-in payload has expired. Please generate a fresh QR code.');
    }
  }
  return parsed;
}
