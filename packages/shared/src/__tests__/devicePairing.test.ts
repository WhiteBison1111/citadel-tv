import { describe, expect, it } from 'vitest';
import {
  decodeDevicePairingCode,
  encodeDevicePairingCode,
} from '../devicePairing.js';

describe('devicePairing codec', () => {
  it('round-trips valid worker + supabase pairing config and strips trailing slashes', () => {
    const code = encodeDevicePairingCode({
      v: 1,
      workerUrl: 'https://example-worker.workers.dev///',
      supabaseUrl: 'https://demo-project.supabase.co/',
      supabaseAnonKey: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.demo-key',
    });
    expect(code.startsWith('citadel-pair:')).toBe(true);

    const decoded = decodeDevicePairingCode(code);
    expect(decoded).toEqual({
      v: 1,
      workerUrl: 'https://example-worker.workers.dev',
      supabaseUrl: 'https://demo-project.supabase.co',
      supabaseAnonKey: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.demo-key',
    });
  });

  it('extracts pairing payload from URL hash and query param', () => {
    const rawCode = encodeDevicePairingCode({
      v: 1,
      workerUrl: 'https://my-worker.example.com',
      supabaseUrl: 'https://my-proj.supabase.co',
      supabaseAnonKey: 'anon-abc-123',
    });
    const b64 = rawCode.slice('citadel-pair:'.length);
    expect(decodeDevicePairingCode(`https://citadel.example.com/#citadel-pair=${b64}`)).toEqual({
      v: 1,
      workerUrl: 'https://my-worker.example.com',
      supabaseUrl: 'https://my-proj.supabase.co',
      supabaseAnonKey: 'anon-abc-123',
    });
    expect(decodeDevicePairingCode(`https://citadel.example.com/?pair=${b64}`)).toEqual({
      v: 1,
      workerUrl: 'https://my-worker.example.com',
      supabaseUrl: 'https://my-proj.supabase.co',
      supabaseAnonKey: 'anon-abc-123',
    });
  });

  it('rejects invalid URL schemes and malformed/empty payloads', () => {
    expect(
      decodeDevicePairingCode(
        JSON.stringify({ v: 1, workerUrl: 'javascript:alert(1)' }),
      ),
    ).toBeNull();
    expect(
      decodeDevicePairingCode(
        JSON.stringify({ v: 1, supabaseUrl: 'https://ok.supabase.co' }),
      ),
    ).toBeNull();
    expect(decodeDevicePairingCode('')).toBeNull();
    expect(decodeDevicePairingCode('citadel-pair:not-valid-base64!!!')).toBeNull();
    expect(decodeDevicePairingCode('https://citadel.example.com/no-hash')).toBeNull();
  });
});
