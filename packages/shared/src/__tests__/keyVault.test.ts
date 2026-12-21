import { describe, expect, it } from 'vitest';
import {
  decryptKeyVault,
  encryptKeyVault,
  mergeSyncedByokKeys,
  pickSyncableByokKeys,
} from '../keyVault.js';
import type { ByokBackendConfig, SyncedByokKeys } from '../types.js';

const SAMPLE_BYOK: ByokBackendConfig = {
  customWorkerUrl: 'https://my-worker.example.workers.dev',
  tmdbApiKey: 'tmdb_sample_123456',
  visionProvider: 'gemini',
  geminiApiKey: 'gem_sample_abc',
  groqApiKey: 'gsk_sample_xyz',
  customAiBaseUrl: 'https://api.example.com/v1',
  customAiApiKey: 'oai_sample_789',
  customAiModel: 'gpt-4o-mini',
  transmuxServerUrl: 'http://127.0.0.1:47821',
  googleClientId: '12345.apps.googleusercontent.com',
};

describe('keyVault', () => {
  it('round-trips all syncable BYOK keys with AES-256-GCM', async () => {
    const syncable: SyncedByokKeys = pickSyncableByokKeys(SAMPLE_BYOK);
    const envelope = await encryptKeyVault(syncable, 'correct horse battery staple');

    expect(envelope.v).toBe(1);
    expect(envelope.alg).toBe('AES-GCM-256');
    expect(envelope.kdf).toBe('PBKDF2-SHA256');
    expect(envelope.iterations).toBeGreaterThanOrEqual(100_000);
    expect(envelope.ctB64).not.toContain(SAMPLE_BYOK.tmdbApiKey);
    expect(envelope.ctB64).not.toContain(SAMPLE_BYOK.geminiApiKey);

    const decrypted = await decryptKeyVault(envelope, 'correct horse battery staple');
    expect(decrypted).toEqual(syncable);
  });

  it('uses fresh random salt and IV on every encryption', async () => {
    const syncable = pickSyncableByokKeys(SAMPLE_BYOK);
    const a = await encryptKeyVault(syncable, 'my-strong-pass');
    const b = await encryptKeyVault(syncable, 'my-strong-pass');
    expect(a.saltB64).not.toBe(b.saltB64);
    expect(a.ivB64).not.toBe(b.ivB64);
    expect(a.ctB64).not.toBe(b.ctB64);
  });

  it('throws on wrong passphrase', async () => {
    const envelope = await encryptKeyVault(pickSyncableByokKeys(SAMPLE_BYOK), 'right-pass');
    await expect(decryptKeyVault(envelope, 'wrong-pass')).rejects.toThrow(
      'Incorrect vault passphrase or corrupted vault.',
    );
  });

  it('throws on tampered ciphertext', async () => {
    const envelope = await encryptKeyVault(pickSyncableByokKeys(SAMPLE_BYOK), 'right-pass');
    const raw = Buffer.from(envelope.ctB64, 'base64');
    raw[0] ^= 0xff;
    const tampered = { ...envelope, ctB64: raw.toString('base64') };
    await expect(decryptKeyVault(tampered, 'right-pass')).rejects.toThrow(
      'Incorrect vault passphrase or corrupted vault.',
    );
  });

  it('omits local transmuxServerUrl when picking and preserves it when merging', () => {
    const picked = pickSyncableByokKeys(SAMPLE_BYOK);
    expect('transmuxServerUrl' in picked).toBe(false);

    const merged = mergeSyncedByokKeys(
      {
        ...SAMPLE_BYOK,
        tmdbApiKey: '',
        customWorkerUrl: '',
        transmuxServerUrl: 'http://127.0.0.1:9999',
      },
      picked,
    );
    expect(merged.tmdbApiKey).toBe(SAMPLE_BYOK.tmdbApiKey);
    expect(merged.customWorkerUrl).toBe(SAMPLE_BYOK.customWorkerUrl);
    expect(merged.googleClientId).toBe(SAMPLE_BYOK.googleClientId);
    expect(merged.transmuxServerUrl).toBe('http://127.0.0.1:9999');
  });
});
