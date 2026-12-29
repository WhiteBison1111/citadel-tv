import React, { useEffect, useRef, useState } from 'react';
import jsQR from 'jsqr';
import {
  Camera,
  CheckCircle2,
  ImageUp,
  KeyRound,
  Loader2,
  ShieldCheck,
  Tv,
  X,
} from 'lucide-react';
import {
  encryptQrAuthPayload,
  hashQrEphemeralKey,
  pickSyncableByokKeys,
  type QrAuthHandoffPayload,
} from '@normandy/shared';
import {
  approveTvQrLogin,
  DEFAULT_WORKER_BASE,
  getTvQrLoginStatus,
  isPrivateLanHostPort,
  LocalTvPushError,
  mintDedicatedTvSessionViaWorker,
  pushDirectToLocalTv,
} from '../lib/api';
import { countSyncableByokKeys } from '../lib/qrAuthApply';
import {
  getActiveSupabaseConfig,
  getSupabaseClient,
  mintDedicatedDeviceSession,
} from '../lib/supabase';
import { useAppStore } from '../store/useAppStore';

interface TvLanTarget {
  host: string;
  token: string;
}

interface TvLoginApproveModalProps {
  open: boolean;
  code: string | null;
  ephemeralKey: string | null;
  lanTarget?: TvLanTarget | null;
  onClose: () => void;
}

function encodeBase64UrlJson(value: unknown): string {
  const bytes = new TextEncoder().encode(JSON.stringify(value));
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function isExternalAndroidBrowser(): boolean {
  if (typeof navigator === 'undefined' || typeof window === 'undefined') return false;
  const ua = navigator.userAgent || '';
  const isAndroid = /android/i.test(ua);
  const w = window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } };
  const isCapacitor = Boolean(w.Capacitor?.isNativePlatform?.());
  return isAndroid && !isCapacitor;
}

function formatCode(code: string): string {
  const clean = code.replace(/[^A-Z0-9]/gi, '').toUpperCase();
  if (clean.length === 6) return `${clean.slice(0, 3)}-${clean.slice(3)}`;
  return clean;
}

function parseTvLoginQrUrl(
  raw: string,
): { code: string | null; key: string | null; lanTarget: TvLanTarget | null } | null {
  const text = (raw || '').trim();
  if (!text) return null;
  try {
    const parsed = new URL(text);
    const codeRaw = parsed.searchParams.get('tv-login')?.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
    const tvSetup = parsed.searchParams.get('tv-setup')?.trim() || null;
    const tvHostParam = parsed.searchParams.get('tv')?.trim() || null;
    const tvTokenParam = parsed.searchParams.get('t')?.trim() || tvSetup || null;
    const keyParam = parsed.searchParams.get('k')?.trim() || null;
    const hash = parsed.hash || '';
    const keyMatch = hash.match(/(?:^|[#&])k=([^&]+)/i);
    const keyVal = keyMatch?.[1] ? decodeURIComponent(keyMatch[1]) : keyParam;

    const safeLanHost = tvHostParam && isPrivateLanHostPort(tvHostParam) ? tvHostParam : null;

    if (codeRaw && codeRaw.length >= 6 && keyVal) {
      return {
        code: codeRaw,
        key: keyVal,
        lanTarget: safeLanHost && tvTokenParam ? { host: safeLanHost, token: tvTokenParam } : null,
      };
    }

    if (safeLanHost && tvTokenParam && keyVal) {
      return {
        code: null,
        key: keyVal,
        lanTarget: { host: safeLanHost, token: tvTokenParam },
      };
    }

    // Direct TV LAN QR: http://<lan-ip>:<port>/?t=<token>[#k=<key>] (supports older TV APKs without #k=)
    if (
      parsed.protocol === 'http:' &&
      tvTokenParam &&
      isPrivateLanHostPort(parsed.host)
    ) {
      return {
        code: null,
        key: keyVal || null,
        lanTarget: { host: parsed.host, token: tvTokenParam },
      };
    }
  } catch {
    // Not a URL
  }
  return null;
}

export const TvLoginApproveModal: React.FC<TvLoginApproveModalProps> = ({
  open,
  code,
  ephemeralKey,
  lanTarget = null,
  onClose,
}) => {
  const { byok, cloudUserEmail } = useAppStore();
  const [activeCode, setActiveCode] = useState<string | null>(code);
  const [activeKey, setActiveKey] = useState<string | null>(ephemeralKey);
  const [activeLan, setActiveLan] = useState<TvLanTarget | null>(lanTarget);

  const [statusLoading, setStatusLoading] = useState(false);
  const [deviceName, setDeviceName] = useState('Android TV');
  const [codeValid, setCodeValid] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [approved, setApproved] = useState(false);
  const [approving, setApproving] = useState(false);

  const [sessionEmail, setSessionEmail] = useState<string | null>(cloudUserEmail);
  const [emailInput, setEmailInput] = useState('');
  const [passwordInput, setPasswordInput] = useState('');
  const [tvSessionPassword, setTvSessionPassword] = useState('');
  const [mintedTvSession, setMintedTvSession] = useState<{
    accessToken: string;
    refreshToken: string;
    email: string;
  } | null>(null);
  const [signingIn, setSigningIn] = useState(false);

  const [cameraActive, setCameraActive] = useState(false);
  const [cameraBusy, setCameraBusy] = useState(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const scanTimerRef = useRef<number | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const localSyncableKeys = pickSyncableByokKeys(byok);
  const localKeysCount = countSyncableByokKeys(localSyncableKeys);
  const [includeKeys, setIncludeKeys] = useState(localKeysCount > 0);

  const stopCamera = () => {
    if (scanTimerRef.current !== null) {
      window.clearInterval(scanTimerRef.current);
      scanTimerRef.current = null;
    }
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraActive(false);
    setCameraBusy(false);
  };

  useEffect(() => {
    setIncludeKeys(localKeysCount > 0);
  }, [localKeysCount]);

  useEffect(() => {
    if (!open) {
      stopCamera();
      setActiveCode(null);
      setActiveKey(null);
      setActiveLan(null);
      setErrorMsg(null);
      setApproved(false);
      setCodeValid(false);
      setStatusLoading(false);
      setMintedTvSession(null);
      setTvSessionPassword('');
      return;
    }
    setActiveCode(code);
    setActiveKey(ephemeralKey);
    setActiveLan(lanTarget ?? null);
    setApproved(false);
    setErrorMsg(null);
    setMintedTvSession(null);
    setTvSessionPassword('');
  }, [open, code, ephemeralKey, lanTarget]);

  // Validate code (if relay) & check current phone session + optional passwordless TV session minting
  useEffect(() => {
    const hasRelay = Boolean(activeCode && activeKey);
    const hasLan = Boolean(activeLan);
    if (!open || (!hasRelay && !hasLan)) return;
    stopCamera();
    let cancelled = false;
    setStatusLoading(true);
    setErrorMsg(null);

    const statusPromise = hasRelay
      ? getTvQrLoginStatus(activeCode!).catch(() => ({ valid: false, status: 'expired' as const }))
      : Promise.resolve({ valid: true, status: 'pending' as const, deviceName: 'Android TV' });

    const sessionPromise =
      getSupabaseClient()?.auth.getSession().then((r) => r.data.session ?? null) ??
      Promise.resolve(null);

    void Promise.all([statusPromise, sessionPromise]).then(async ([st, sess]) => {
      if (cancelled) return;
      if (st.valid && st.status === 'pending') {
        setCodeValid(true);
        setDeviceName(st.deviceName || 'Android TV');
      } else if (hasLan) {
        // Relay expired or unavailable — fall back seamlessly to direct local Wi-Fi push
        setCodeValid(true);
        setDeviceName('Android TV');
        setActiveCode(null);
      } else {
        setCodeValid(false);
        setErrorMsg(
          'This confirmation code has expired or was already used. Generate a new QR code on your TV.',
        );
      }
      setSessionEmail(sess?.user?.email ?? null);
      if (sess?.access_token) {
        try {
          const minted = await mintDedicatedTvSessionViaWorker(sess.access_token);
          if (!cancelled && minted.supported) {
            setMintedTvSession({
              accessToken: minted.accessToken,
              refreshToken: minted.refreshToken,
              email: minted.email || sess.user.email || '',
            });
          }
        } catch {
          // Non-fatal: fall back to password confirmation
        }
      }
      if (!cancelled) setStatusLoading(false);
    });

    return () => {
      cancelled = true;
    };
  }, [open, activeCode, activeKey, activeLan]);

  const startScanner = async () => {
    setErrorMsg(null);
    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
      setErrorMsg(
        'No camera detected on this device. Open your phone camera app and scan the QR on your TV, or upload a screenshot below.',
      );
      return;
    }
    setCameraBusy(true);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' } },
        audio: false,
      });
      streamRef.current = stream;
      const video = videoRef.current;
      if (!video) {
        stopCamera();
        return;
      }
      video.srcObject = stream;
      await video.play();
      setCameraActive(true);
      setCameraBusy(false);

      const hasBarcodeDetector =
        typeof (window as unknown as { BarcodeDetector?: unknown }).BarcodeDetector === 'function';
      const detector = hasBarcodeDetector
        ? new (window as unknown as {
            BarcodeDetector: new (opts: { formats: string[] }) => {
              detect: (source: HTMLVideoElement | HTMLCanvasElement) => Promise<Array<{ rawValue?: string }>>;
            };
          }).BarcodeDetector({ formats: ['qr_code'] })
        : null;

      scanTimerRef.current = window.setInterval(() => {
        const v = videoRef.current;
        const c = canvasRef.current;
        if (!v || !c || v.readyState < 2 || v.videoWidth === 0) return;

        if (detector) {
          void detector
            .detect(v)
            .then((codes) => {
              for (const item of codes) {
                const hit = item.rawValue ? parseTvLoginQrUrl(item.rawValue) : null;
                if (hit) {
                  stopCamera();
                  setActiveCode(hit.code);
                  setActiveKey(hit.key);
                  setActiveLan(hit.lanTarget);
                  break;
                }
              }
            })
            .catch(() => {
              // Fallback to jsQR below
            });
        }

        const w = Math.min(640, v.videoWidth);
        const h = Math.round((v.videoHeight / v.videoWidth) * w);
        c.width = w;
        c.height = h;
        const ctx = c.getContext('2d', { willReadFrequently: true });
        if (!ctx) return;
        ctx.drawImage(v, 0, 0, w, h);
        const imgData = ctx.getImageData(0, 0, w, h);
        const found = jsQR(imgData.data, w, h, { inversionAttempts: 'dontInvert' });
        const hit = found?.data ? parseTvLoginQrUrl(found.data) : null;
        if (hit) {
          stopCamera();
          setActiveCode(hit.code);
          setActiveKey(hit.key);
          setActiveLan(hit.lanTarget);
        }
      }, 180);
    } catch (err) {
      stopCamera();
      const msg = err instanceof Error ? err.message : 'Camera permission denied';
      setErrorMsg(
        `Could not open camera (${msg}). You can also point your phone's built-in Camera app at the TV screen.`,
      );
    }
  };

  // Auto-start camera when opened directly as "Approve a TV" scanner (no prefilled code or LAN target)
  useEffect(() => {
    if (!open || activeCode || activeLan) return;
    if (typeof navigator.mediaDevices?.getUserMedia === 'function') {
      void startScanner();
    }
    return () => {
      stopCamera();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, activeKey, activeCode, activeLan]);

  const handleImageUpload = async (file: File) => {
    setErrorMsg(null);
    try {
      const bitmap = await createImageBitmap(file);
      const canvas = document.createElement('canvas');
      const maxDim = 1024;
      const scale = Math.min(1, maxDim / Math.max(bitmap.width, bitmap.height));
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) throw new Error('Canvas unavailable');
      ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const found = jsQR(imgData.data, canvas.width, canvas.height, { inversionAttempts: 'attemptBoth' });
      const hit = found?.data ? parseTvLoginQrUrl(found.data) : null;
      if (!hit) {
        setErrorMsg(
          'That image is not a TV Sign-In QR code. On your TV, tap "Link This TV with Phone (Show QR)".',
        );
        return;
      }
      stopCamera();
      setActiveCode(hit.code);
      setActiveKey(hit.key);
      setActiveLan(hit.lanTarget);
    } catch {
      setErrorMsg('Could not read that image file.');
    }
  };

  if (!open) return null;

  const handleInlineSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    setSigningIn(true);
    setErrorMsg(null);
    try {
      // Mint a dedicated in-memory TV session without saving it to this browser's localStorage.
      // That prevents iOS Safari / mobile browsers from reusing and revoking the TV's refresh token.
      const dedicated = await mintDedicatedDeviceSession(emailInput.trim(), passwordInput);
      setMintedTvSession(dedicated);
      setSessionEmail(dedicated.email);
      setPasswordInput('');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Sign-in failed.');
    } finally {
      setSigningIn(false);
    }
  };

  const handleApprove = async () => {
    if (!activeCode && !activeLan) return;
    setApproving(true);
    setErrorMsg(null);
    try {
      const supaCfg = getActiveSupabaseConfig();
      const activeWorker =
        byok.customWorkerUrl?.trim() && /^https?:\/\//i.test(byok.customWorkerUrl.trim())
          ? byok.customWorkerUrl.trim().replace(/\/+$/, '')
          : DEFAULT_WORKER_BASE;

      // Legacy TV APKs without #k= only accept unencrypted endpoints over local Wi-Fi
      if (!activeKey && activeLan) {
        const endpointsBody = {
          workerUrl: activeWorker,
          appUrl: window.location.origin,
          supabaseUrl: supaCfg.url || undefined,
          supabaseAnonKey: supaCfg.anonKey || undefined,
        };
        try {
          await pushDirectToLocalTv(activeLan.host, activeLan.token, endpointsBody);
        } catch (lanErr) {
          if (lanErr instanceof LocalTvPushError && lanErr.kind === 'mixed_content') {
            const encoded = encodeBase64UrlJson(endpointsBody);
            window.location.href = `http://${activeLan.host}/?t=${encodeURIComponent(activeLan.token)}#apply=${encoded}`;
            return;
          }
          if (lanErr instanceof LocalTvPushError && lanErr.kind === 'unreachable') {
            throw new Error(
              'Could not reach your TV on local Wi-Fi — make sure your phone and TV are on the same Wi-Fi network, or regenerate the QR code.',
            );
          }
          throw lanErr;
        }
        setApproved(true);
        return;
      }

      if (!activeKey) return;

      let tvAccessToken: string;
      let tvRefreshToken: string;
      let tvEmail: string | undefined;

      if (mintedTvSession) {
        tvAccessToken = mintedTvSession.accessToken;
        tvRefreshToken = mintedTvSession.refreshToken;
        tvEmail = mintedTvSession.email;
      } else {
        const client = getSupabaseClient();
        if (!client) {
          throw new Error('Cloud Sync (Supabase) is not configured on this browser.');
        }
        const { data: sessionData, error: sessionErr } = await client.auth.getSession();
        if (sessionErr || !sessionData.session) {
          throw new Error('Please sign in first before approving this TV.');
        }
        const sessEmail = sessionData.session.user.email;
        if (!sessEmail || !tvSessionPassword.trim()) {
          throw new Error(
            'Enter your account password so your TV gets its own independent sign-in (sharing your phone session causes Supabase to sign the TV out after ~1 hour).',
          );
        }
        const dedicated = await mintDedicatedDeviceSession(sessEmail, tvSessionPassword);
        tvAccessToken = dedicated.accessToken;
        tvRefreshToken = dedicated.refreshToken;
        tvEmail = dedicated.email;
      }

      const payload: QrAuthHandoffPayload = {
        v: 1,
        workerUrl: activeWorker,
        appUrl: window.location.origin,
        supabaseUrl: supaCfg.url || undefined,
        supabaseAnonKey: supaCfg.anonKey || undefined,
        accessToken: tvAccessToken,
        refreshToken: tvRefreshToken,
        email: tvEmail,
        ...(includeKeys ? { syncedByokKeys: pickSyncableByokKeys(useAppStore.getState().byok) } : {}),
        createdAt: Date.now(),
      };

      const encryptedBlob = await encryptQrAuthPayload(payload, activeKey);
      const keyHash = await hashQrEphemeralKey(activeKey);
      const localBody = {
        workerUrl: activeWorker,
        appUrl: window.location.origin,
        supabaseUrl: supaCfg.url || undefined,
        supabaseAnonKey: supaCfg.anonKey || undefined,
        encryptedBlob,
      };

      let delivered = false;
      if (activeCode) {
        try {
          await approveTvQrLogin(activeCode, encryptedBlob, keyHash);
          delivered = true;
        } catch (relayErr) {
          if (!activeLan || !isPrivateLanHostPort(activeLan.host)) throw relayErr;
        }
      }

      if (!delivered && activeLan) {
        if (!isPrivateLanHostPort(activeLan.host)) {
          throw new Error('Blocked unsafe TV address. Only local Wi-Fi addresses are allowed.');
        }
        try {
          await pushDirectToLocalTv(activeLan.host, activeLan.token, localBody);
          delivered = true;
        } catch (lanErr) {
          if (lanErr instanceof LocalTvPushError && lanErr.kind === 'mixed_content') {
            // Avoid HTTPS -> HTTP mixed-content blocking by handing off same-origin to the TV page
            const encoded = encodeBase64UrlJson(localBody);
            window.location.href = `http://${activeLan.host}/?t=${encodeURIComponent(activeLan.token)}#apply=${encoded}`;
            return;
          }
          if (lanErr instanceof LocalTvPushError && lanErr.kind === 'unreachable') {
            throw new Error(
              'Could not reach your TV on local Wi-Fi — make sure your phone and TV are on the same Wi-Fi network, or regenerate the QR code.',
            );
          }
          throw lanErr;
        }
      }

      setMintedTvSession(null);
      setTvSessionPassword('');
      setApproved(true);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to approve TV.');
    } finally {
      setApproving(false);
    }
  };

  const isScanningMode = !activeCode && !activeLan;
  const isLegacyEndpointsOnly = Boolean(activeLan && !activeCode && !activeKey);
  const deepLinkHref = (() => {
    if (!activeKey) return null;
    const p = new URLSearchParams();
    if (activeCode) p.set('tv-login', activeCode);
    if (activeLan) {
      p.set('tv', activeLan.host);
      p.set('t', activeLan.token);
    }
    p.set('k', activeKey);
    return `citadel-tv://pair?${p.toString()}`;
  })();

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={isScanningMode ? 'Approve a TV (Scan TV QR)' : 'Confirm TV Code'}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="tv-panel w-full max-w-md rounded-3xl border border-white/15 bg-[#0e0e11] p-6 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 text-sm font-bold text-white">
            <Tv className="h-4 w-4 accent-text" />
            <span>{isScanningMode ? 'Approve a TV (Scan TV QR)' : 'Confirm TV Code'}</span>
          </div>
          <button
            type="button"
            data-focusable="true"
            data-modal-close="true"
            aria-label="Close TV approval dialog"
            onClick={onClose}
            className="rounded-full border border-white/10 bg-white/5 p-1.5 text-zinc-300 hover:bg-white/15 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-4 space-y-4 text-xs">
          {isScanningMode ? (
            <div className="space-y-4">
              <p className="text-zinc-300">
                On your TV, open <strong>Profiles → Link This TV with Phone (Show QR)</strong>.
                Then point your phone camera at the TV screen below.
              </p>

              <div className="overflow-hidden rounded-2xl border border-white/10 bg-black/70">
                <div className="relative flex aspect-video items-center justify-center">
                  <video
                    ref={videoRef}
                    playsInline
                    muted
                    className={`h-full w-full object-cover ${cameraActive ? 'block' : 'hidden'}`}
                  />
                  <canvas ref={canvasRef} className="hidden" />
                  {cameraActive && (
                    <div className="pointer-events-none absolute inset-6 rounded-2xl border-2 border-emerald-400/80 shadow-[0_0_0_999px_rgba(0,0,0,0.35)]" />
                  )}
                  {!cameraActive && (
                    <div className="flex flex-col items-center gap-2.5 px-4 text-center">
                      {cameraBusy ? (
                        <Loader2 className="h-6 w-6 animate-spin text-zinc-300" />
                      ) : (
                        <Camera className="h-8 w-8 text-zinc-500" />
                      )}
                      <button
                        type="button"
                        onClick={() => void startScanner()}
                        disabled={cameraBusy}
                        className="rounded-full accent-bg px-4 py-2 font-bold disabled:opacity-60"
                      >
                        {cameraBusy ? 'Opening Camera...' : 'Start Camera Scanner'}
                      </button>
                    </div>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/10 bg-white/[0.03] px-3.5 py-2.5">
                <span className="text-zinc-300">Have a photo of the TV screen?</span>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void handleImageUpload(f);
                    e.target.value = '';
                  }}
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/10 px-3 py-1.5 font-semibold text-white hover:bg-white/20"
                >
                  <ImageUp className="h-3.5 w-3.5" />
                  <span>Scan from Photo</span>
                </button>
              </div>

              {errorMsg && (
                <div className="rounded-xl border border-rose-400/30 bg-rose-500/15 px-3 py-2 text-rose-200">
                  {errorMsg}
                </div>
              )}
            </div>
          ) : statusLoading ? (
            <div className="flex items-center justify-center gap-2 py-8 text-zinc-300">
              <Loader2 className="h-5 w-5 animate-spin accent-text" />
              <span>Checking confirmation code...</span>
            </div>
          ) : approved ? (
            <div className="space-y-3 py-5 text-center">
              <CheckCircle2 className="mx-auto h-12 w-12 text-emerald-400" />
              <div className="text-base font-bold text-white">TV Approved!</div>
              <p className="text-zinc-300">
                Your <strong>{deviceName}</strong>
                {activeCode ? (
                  <>
                    {' '}(code{' '}
                    <span className="font-mono font-bold text-white">{formatCode(activeCode)}</span>)
                  </>
                ) : null}{' '}
                will sign in and sync your
                {includeKeys && localKeysCount > 0 ? ' account + API keys' : ' account'} within 2
                seconds.
              </p>
              <button
                type="button"
                onClick={onClose}
                className="mt-2 rounded-full bg-white px-5 py-2 font-bold text-black hover:bg-zinc-200"
              >
                Done
              </button>
            </div>
          ) : !codeValid ? (
            <div className="space-y-3 py-4 text-center">
              <div className="rounded-xl border border-rose-400/30 bg-rose-500/15 px-3.5 py-2.5 text-rose-200">
                {errorMsg || 'Invalid or expired code.'}
              </div>
              <button
                type="button"
                onClick={onClose}
                className="rounded-full border border-white/15 bg-white/10 px-4 py-2 font-semibold text-white hover:bg-white/20"
              >
                Close
              </button>
            </div>
          ) : !sessionEmail ? (
            <form onSubmit={(e) => void handleInlineSignIn(e)} className="space-y-3">
              {isExternalAndroidBrowser() && deepLinkHref && (
                <a
                  href={deepLinkHref}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-emerald-400/40 bg-emerald-500/20 py-2.5 text-xs font-bold text-emerald-100 hover:bg-emerald-500/30"
                >
                  <Tv className="h-4 w-4" />
                  <span>Open in Citadel App (Skip Sign-In)</span>
                </a>
              )}
              <div className="rounded-xl border border-white/10 bg-white/[0.03] px-3.5 py-2.5 text-zinc-300">
                Sign in below to approve <strong>{deviceName}</strong>
                {activeCode ? (
                  <>
                    {' '}(verify code{' '}
                    <span className="font-mono font-bold text-white">{formatCode(activeCode)}</span>)
                  </>
                ) : (
                  ' over local Wi-Fi'
                )}
                .
              </div>
              <input
                type="email"
                required
                value={emailInput}
                onChange={(e) => setEmailInput(e.target.value)}
                placeholder="Email address"
                className="w-full rounded-xl border border-white/15 bg-zinc-950 px-3 py-2 text-white placeholder:text-zinc-500"
              />
              <input
                type="password"
                required
                value={passwordInput}
                onChange={(e) => setPasswordInput(e.target.value)}
                placeholder="Password"
                className="w-full rounded-xl border border-white/15 bg-zinc-950 px-3 py-2 text-white placeholder:text-zinc-500"
              />
              {errorMsg && (
                <div className="rounded-xl border border-rose-400/30 bg-rose-500/15 px-3 py-2 text-rose-200">
                  {errorMsg}
                </div>
              )}
              <button
                type="submit"
                disabled={signingIn}
                className="w-full rounded-xl accent-bg py-2.5 font-bold disabled:opacity-60"
              >
                {signingIn ? 'Signing in...' : 'Sign In & Continue'}
              </button>
            </form>
          ) : (
            <div className="space-y-4">
              <div className="rounded-2xl border border-emerald-400/30 bg-emerald-500/10 p-4 text-center">
                <div className="text-xs font-bold text-white">
                  {activeCode ? 'Ready to approve this TV' : 'Ready to connect over local Wi-Fi'}
                </div>
                {activeCode && (
                  <div className="mt-1.5 font-mono text-lg font-bold tracking-[0.18em] text-emerald-300">
                    {formatCode(activeCode)}
                  </div>
                )}
                <div className="mt-1.5 text-[11px] text-zinc-300">
                  Device: <strong>{deviceName}</strong> · Account:{' '}
                  <strong className="text-white">{sessionEmail}</strong>
                </div>
                {activeCode && (
                  <p className="mt-1.5 text-[10px] text-zinc-400">
                    Visual check only — no need to type this code.
                  </p>
                )}
              </div>

              {isLegacyEndpointsOnly ? (
                <div className="rounded-xl border border-emerald-400/35 bg-emerald-500/10 p-3 text-[11px] text-emerald-100">
                  Sends your Worker URL &amp; Cloud Sync endpoint directly to this TV over Wi-Fi — no setup code needed. Then scan the TV&apos;s refreshed QR to finish signing in.
                </div>
              ) : mintedTvSession ? (
                <div className="flex items-start gap-2 rounded-xl border border-emerald-400/35 bg-emerald-500/10 p-3 text-emerald-100">
                  <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-300" />
                  <p className="text-[11px] leading-relaxed">
                    <strong>Dedicated TV session ready</strong> — independent from this browser so
                    your TV won&apos;t get signed out when your phone refreshes.
                  </p>
                </div>
              ) : (
                <div className="space-y-1.5 rounded-xl border border-white/10 bg-white/[0.03] p-3">
                  <label className="block font-semibold text-white">
                    Confirm password for dedicated TV session
                  </label>
                  <input
                    type="password"
                    autoComplete="current-password"
                    value={tvSessionPassword}
                    onChange={(e) => setTvSessionPassword(e.target.value)}
                    placeholder="Account password (required for permanent TV sync)"
                    className="w-full rounded-lg border border-white/15 bg-zinc-950 px-3 py-2 text-white placeholder:text-zinc-500"
                  />
                  <p className="text-[10px] leading-relaxed text-zinc-400">
                    Gives your TV its own independent Supabase sign-in so refreshing your phone or browser never signs the TV out.
                  </p>
                </div>
              )}

              <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-white/10 bg-white/[0.03] p-3">
                <input
                  type="checkbox"
                  checked={includeKeys}
                  onChange={(e) => setIncludeKeys(e.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded accent-emerald-400"
                />
                <div>
                  <div className="flex items-center gap-1.5 font-semibold text-white">
                    <KeyRound className="h-3.5 w-3.5 text-amber-300" />
                    <span>
                      Include my synced API keys
                      {localKeysCount > 0 ? ` (${localKeysCount} saved)` : ''}
                    </span>
                  </div>
                  <div className="mt-0.5 text-[11px] text-zinc-400">
                    Transfers TMDB, Gemini, Groq, Custom AI &amp; Worker URL end-to-end encrypted.
                  </div>
                </div>
              </label>

              <div className="flex items-center gap-1.5 text-[10px] text-zinc-400">
                <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-emerald-300" />
                <span>Encrypted in your browser before upload · Deleted immediately after TV reads it</span>
              </div>

              {errorMsg && (
                <div className="rounded-xl border border-rose-400/30 bg-rose-500/15 px-3 py-2 text-rose-200">
                  {errorMsg}
                </div>
              )}

              <button
                type="button"
                disabled={approving || (!isLegacyEndpointsOnly && !mintedTvSession && !tvSessionPassword.trim())}
                onClick={() => void handleApprove()}
                className="inline-flex w-full items-center justify-center gap-2 rounded-xl accent-bg py-3 text-xs font-bold disabled:opacity-60"
              >
                {approving && <Loader2 className="h-4 w-4 animate-spin" />}
                <span>{approving ? 'Approving TV...' : 'Approve TV'}</span>
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
