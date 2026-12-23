import { describe, expect, it } from 'vitest';
import {
  decryptQrAuthPayload,
  encryptQrAuthPayload,
  generateEphemeralQrKey,
} from '../qrAuthCrypto.js';
import {
  decodeDevicePairingCode,
  encodeDevicePairingCode,
} from '../devicePairing.js';

describe('qrAuthCrypto', () => {
  it('round-trips encrypted session + synced BYOK keys with AES-256-GCM', async () => {
    const key = generateEphemeralQrKey();
    expect(key.length).toBeGreaterThanOrEqual(40);

    const payload = {
      v: 1 as const,
      workerUrl: 'https://demo-worker.example.com',
      appUrl: 'https://demo-app.example.com',
      supabaseUrl: 'https://demo.supabase.co',
      supabaseAnonKey: 'anon-key-123',
      accessToken: 'acc_tok_sample',
      refreshToken: 'ref_tok_sample',
      email: 'viewer@example.com',
      syncedByokKeys: {
        tmdbApiKey: 'tmdb_sample_key',
        geminiApiKey: 'gem_sample_key',
        groqApiKey: 'groq_sample_key',
        visionProvider: 'auto' as const,
      },
      createdAt: Date.now(),
    };

    const blob = await encryptQrAuthPayload(payload, key);
    expect(blob.v).toBe(1);
    expect(blob.ctB64).not.toContain('acc_tok_sample');
    expect(blob.ctB64).not.toContain('tmdb_sample_key');

    const decrypted = await decryptQrAuthPayload(blob, key);
    expect(decrypted).toEqual(payload);
  });

  it('rejects decryption with wrong key or tampered ciphertext', async () => {
    const keyA = generateEphemeralQrKey();
    const keyB = generateEphemeralQrKey();
    const blob = await encryptQrAuthPayload(
      { v: 1, email: 'user@example.com', createdAt: Date.now() },
      keyA,
    );

    await expect(decryptQrAuthPayload(blob, keyB)).rejects.toThrow();

    const tampered = {
      ...blob,
      ctB64: (blob.ctB64[0] === 'A' ? 'B' : 'A') + blob.ctB64.slice(1),
    };
    await expect(decryptQrAuthPayload(tampered, keyA)).rejects.toThrow();
  });

  it('round-trips extended devicePairing code with appUrl and one-time handoff fields', () => {
    const ek = generateEphemeralQrKey();
    const encoded = encodeDevicePairingCode({
      v: 1,
      workerUrl: 'https://demo-worker.example.com/',
      appUrl: 'https://demo-app.example.com/',
      supabaseUrl: 'https://demo.supabase.co/',
      supabaseAnonKey: 'anon-abc',
      handoffCode: 'ab12cd',
      handoffSecret: 'secret-token-xyz',
      handoffKey: ek,
    });
    expect(decodeDevicePairingCode(encoded)).toEqual({
      v: 1,
      workerUrl: 'https://demo-worker.example.com',
      appUrl: 'https://demo-app.example.com',
      supabaseUrl: 'https://demo.supabase.co',
      supabaseAnonKey: 'anon-abc',
      handoffCode: 'AB12CD',
      handoffSecret: 'secret-token-xyz',
      handoffKey: ek,
    });
  });
});
