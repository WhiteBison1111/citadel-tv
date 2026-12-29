import type {
  ByokBackendConfig,
  EncryptedKeyVaultEnvelope,
  SyncedByokKeys,
} from './types.js';

const DEFAULT_PBKDF2_ITERATIONS = 150_000;
const SALT_BYTE_LENGTH = 16;
const IV_BYTE_LENGTH = 12;

function getSubtleCrypto(): SubtleCrypto {
  const c = globalThis.crypto;
  if (!c || !c.subtle) {
    throw new Error('Web Crypto API is unavailable in this environment.');
  }
  return c.subtle;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

async function deriveAesKey(
  passphrase: string,
  salt: Uint8Array,
  iterations: number,
  usages: KeyUsage[],
): Promise<CryptoKey> {
  const subtle = getSubtleCrypto();
  const encoder = new TextEncoder();
  const keyMaterial = await subtle.importKey(
    'raw',
    encoder.encode(passphrase),
    'PBKDF2',
    false,
    ['deriveKey'],
  );
  return subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: toArrayBuffer(salt),
      iterations,
      hash: 'SHA-256',
    },
    keyMaterial,
    {
      name: 'AES-GCM',
      length: 256,
    },
    false,
    usages,
  );
}

/** Extracts only cross-device syncable BYOK fields (omits PC-local `transmuxServerUrl`). */
export function pickSyncableByokKeys(byok: ByokBackendConfig): SyncedByokKeys {
  return {
    customWorkerUrl: byok.customWorkerUrl ?? '',
    tmdbApiKey: byok.tmdbApiKey ?? '',
    visionProvider: byok.visionProvider ?? 'auto',
    geminiApiKey: byok.geminiApiKey ?? '',
    groqApiKey: byok.groqApiKey ?? '',
    customAiBaseUrl: byok.customAiBaseUrl ?? '',
    customAiApiKey: byok.customAiApiKey ?? '',
    customAiModel: byok.customAiModel ?? '',
    ...(byok.googleClientId !== undefined ? { googleClientId: byok.googleClientId } : {}),
  };
}

/** Merges synced BYOK keys onto the local config while preserving device-local `transmuxServerUrl`. */
export function mergeSyncedByokKeys(
  current: ByokBackendConfig,
  synced: Partial<SyncedByokKeys>,
): ByokBackendConfig {
  return {
    ...current,
    customWorkerUrl: synced.customWorkerUrl ?? current.customWorkerUrl,
    tmdbApiKey: synced.tmdbApiKey ?? current.tmdbApiKey,
    visionProvider: synced.visionProvider ?? current.visionProvider,
    geminiApiKey: synced.geminiApiKey ?? current.geminiApiKey,
    groqApiKey: synced.groqApiKey ?? current.groqApiKey,
    customAiBaseUrl: synced.customAiBaseUrl ?? current.customAiBaseUrl,
    customAiApiKey: synced.customAiApiKey ?? current.customAiApiKey,
    customAiModel: synced.customAiModel ?? current.customAiModel,
    ...(synced.googleClientId !== undefined ? { googleClientId: synced.googleClientId } : {}),
    transmuxServerUrl: current.transmuxServerUrl,
  };
}

export async function encryptKeyVault(
  keys: SyncedByokKeys,
  passphrase: string,
): Promise<EncryptedKeyVaultEnvelope> {
  const normalized = passphrase.trim();
  if (normalized.length < 4) {
    throw new Error('Vault passphrase must be at least 4 characters.');
  }
  const subtle = getSubtleCrypto();
  const salt = globalThis.crypto.getRandomValues(new Uint8Array(SALT_BYTE_LENGTH));
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(IV_BYTE_LENGTH));
  const aesKey = await deriveAesKey(normalized, salt, DEFAULT_PBKDF2_ITERATIONS, ['encrypt']);
  const plaintext = new TextEncoder().encode(JSON.stringify(keys));
  const ciphertext = await subtle.encrypt(
    { name: 'AES-GCM', iv: toArrayBuffer(iv) },
    aesKey,
    toArrayBuffer(plaintext),
  );

  return {
    v: 1,
    alg: 'AES-GCM-256',
    kdf: 'PBKDF2-SHA256',
    iterations: DEFAULT_PBKDF2_ITERATIONS,
    saltB64: bytesToBase64(salt),
    ivB64: bytesToBase64(iv),
    ctB64: bytesToBase64(new Uint8Array(ciphertext)),
    updatedAt: new Date().toISOString(),
  };
}

export async function decryptKeyVault(
  envelope: EncryptedKeyVaultEnvelope,
  passphrase: string,
): Promise<SyncedByokKeys> {
  if (
    !envelope ||
    envelope.v !== 1 ||
    envelope.alg !== 'AES-GCM-256' ||
    envelope.kdf !== 'PBKDF2-SHA256' ||
    !Number.isInteger(envelope.iterations) ||
    envelope.iterations < 10_000 ||
    envelope.iterations > 1_000_000
  ) {
    throw new Error('Unsupported or corrupted key vault format.');
  }
  const normalized = passphrase.trim();
  if (normalized.length < 4) {
    throw new Error('Incorrect vault passphrase or corrupted vault.');
  }
  try {
    const subtle = getSubtleCrypto();
    const salt = base64ToBytes(envelope.saltB64);
    const iv = base64ToBytes(envelope.ivB64);
    const ct = base64ToBytes(envelope.ctB64);
    const aesKey = await deriveAesKey(normalized, salt, envelope.iterations, ['decrypt']);
    const plainBuf = await subtle.decrypt(
      { name: 'AES-GCM', iv: toArrayBuffer(iv) },
      aesKey,
      toArrayBuffer(ct),
    );
    const parsed = JSON.parse(new TextDecoder().decode(plainBuf)) as Partial<SyncedByokKeys>;
    if (!parsed || typeof parsed !== 'object') {
      throw new Error('Invalid vault payload.');
    }
    return {
      customWorkerUrl: String(parsed.customWorkerUrl ?? ''),
      tmdbApiKey: String(parsed.tmdbApiKey ?? ''),
      visionProvider: (parsed.visionProvider ?? 'auto') as SyncedByokKeys['visionProvider'],
      geminiApiKey: String(parsed.geminiApiKey ?? ''),
      groqApiKey: String(parsed.groqApiKey ?? ''),
      customAiBaseUrl: String(parsed.customAiBaseUrl ?? ''),
      customAiApiKey: String(parsed.customAiApiKey ?? ''),
      customAiModel: String(parsed.customAiModel ?? ''),
      ...(parsed.googleClientId !== undefined ? { googleClientId: String(parsed.googleClientId) } : {}),
    };
  } catch {
    throw new Error('Incorrect vault passphrase or corrupted vault.');
  }
}
