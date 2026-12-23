import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';

export interface LocalSetupStartResult {
  ok: boolean;
  url?: string;
  ip?: string;
  port?: number;
  token?: string;
  expiresInSec?: number;
  error?: string;
}

export interface LocalSetupReceivedPayload {
  pairCode?: string;
  workerUrl?: string;
  appUrl?: string;
  supabaseUrl?: string;
  supabaseAnonKey?: string;
}

interface LocalSetupServerBridge {
  startServer(): Promise<LocalSetupStartResult>;
  stopServer(): Promise<{ ok: boolean }>;
  addListener(
    eventName: 'setupReceived',
    listenerFunc: (event: { payloadJson: string }) => void,
  ): Promise<PluginListenerHandle>;
}

const LocalSetupServerNative = registerPlugin<LocalSetupServerBridge>('LocalSetupServerPlugin');

export function isLocalSetupServerAvailable(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
}

export async function startLocalSetupServer(): Promise<LocalSetupStartResult> {
  if (!isLocalSetupServerAvailable()) {
    return { ok: false, error: 'Local Wi-Fi QR setup is available in the Android / TV app.' };
  }
  return LocalSetupServerNative.startServer();
}

export async function stopLocalSetupServer(): Promise<void> {
  if (!isLocalSetupServerAvailable()) return;
  try {
    await LocalSetupServerNative.stopServer();
  } catch {
    // Ignore cleanup errors
  }
}

export async function listenForLocalSetup(
  onPayload: (payload: LocalSetupReceivedPayload) => void,
): Promise<() => void> {
  if (!isLocalSetupServerAvailable()) {
    return () => {};
  }
  const handle = await LocalSetupServerNative.addListener('setupReceived', (event) => {
    try {
      const parsed = JSON.parse(event.payloadJson) as LocalSetupReceivedPayload;
      if (parsed && typeof parsed === 'object') {
        onPayload(parsed);
      }
    } catch {
      // Ignore malformed JSON
    }
  });
  return () => {
    void handle.remove();
  };
}
