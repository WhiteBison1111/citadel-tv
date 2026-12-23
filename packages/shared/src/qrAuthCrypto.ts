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
  return parsed;
}
