import React, { useEffect, useMemo, useRef, useState } from 'react';
import QRCode from 'qrcode';
import jsQR from 'jsqr';
import {
  Camera,
  Check,
  Copy,
  ImageUp,
  KeyRound,
  Loader2,
  QrCode,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  X,
} from 'lucide-react';
import {
  decodeDevicePairingCode,
  decryptQrAuthPayload,
  encodeDevicePairingCode,
  encryptQrAuthPayload,
  generateEphemeralQrKey,
  pickSyncableByokKeys,
  type DevicePairingPayload,
  type QrAuthHandoffPayload,
} from '@normandy/shared';
import { createQrHandoff, DEFAULT_WORKER_BASE, mintDedicatedTvSessionViaWorker, pollTvQrLogin } from '../lib/api';
import { applyQrAuthHandoff, countSyncableByokKeys, saveAppWebUrl } from '../lib/qrAuthApply';
import {
  configureRuntimeSupabase,
  getActiveSupabaseConfig,
  getSupabaseClient,
} from '../lib/supabase';
import { useAppStore } from '../store/useAppStore';

interface DevicePairModalProps {
  open: boolean;
  initialMode?: 'show' | 'scan' | 'paste';
  onClose: () => void;
  onPaired?: (payload: DevicePairingPayload) => void;
}

function isLocalhostUrl(url: string): boolean {
  try {
    const h = new URL(url).hostname.toLowerCase();
    return h === 'localhost' || h === '127.0.0.1';
  } catch {
    return true;
  }
}

export const DevicePairModal: React.FC<DevicePairModalProps> = ({
  open,
  initialMode = 'scan',
  onClose,
  onPaired,
}) => {
  const { byok, setByok, cloudUserId, cloudUserEmail } = useAppStore();
  const [mode, setMode] = useState<'show' | 'scan'>(initialMode === 'show' ? 'show' : 'scan');
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [pairCode, setPairCode] = useState<string>('');
  const [qrBusy, setQrBusy] = useState(false);
  const [includeAuthAndKeys, setIncludeAuthAndKeys] = useState<boolean>(() => Boolean(cloudUserId));
  const [qrNonce, setQrNonce] = useState(0);
  const [copied, setCopied] = useState(false);

  const [manualCode, setManualCode] = useState('');
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraBusy, setCameraBusy] = useState(false);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const scanTimerRef = useRef<number | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const pasteInputRef = useRef<HTMLTextAreaElement | null>(null);

  const supaCfg = useMemo(() => (open ? getActiveSupabaseConfig() : { url: '', anonKey: '', source: 'none' as const }), [open]);

  const activeWorkerUrl = useMemo(() => {
    const custom = byok.customWorkerUrl?.trim();
    if (custom && /^https?:\/\//i.test(custom) && !isLocalhostUrl(custom)) {
      return custom.replace(/\/+$/, '');
    }
    if (DEFAULT_WORKER_BASE && !isLocalhostUrl(DEFAULT_WORKER_BASE)) {
      return DEFAULT_WORKER_BASE.replace(/\/+$/, '');
    }
    return '';
  }, [byok.customWorkerUrl]);

  const activeAppUrl = useMemo(() => {
    if (typeof window === 'undefined') return '';
    if (window.location.protocol === 'https:' && !isLocalhostUrl(window.location.origin)) {
      return window.location.origin.replace(/\/+$/, '');
    }
    return '';
  }, []);

  const syncableKeysCount = useMemo(
    () => countSyncableByokKeys(pickSyncableByokKeys(byok)),
    [byok],
  );

  const canBuildBasePair = Boolean(activeWorkerUrl || (supaCfg.url && supaCfg.anonKey));
  const canIncludeAuth = Boolean(cloudUserId && activeWorkerUrl && supaCfg.url && supaCfg.anonKey);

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
    if (!open) {
      stopCamera();
      setStatusMsg(null);
      setStatusError(null);
      setManualCode('');
      setCopied(false);
      return;
    }
    const nextMode = initialMode === 'show' ? 'show' : 'scan';
    setMode(nextMode);
    setIncludeAuthAndKeys(Boolean(cloudUserId));
    window.setTimeout(() => {
      if (initialMode === 'paste') {
        pasteInputRef.current?.focus();
      } else {
        const targetBtn = document.querySelector<HTMLElement>(
          `[data-pair-tab="${nextMode}"]`,
        );
        targetBtn?.focus();
      }
    }, 60);
  }, [open, initialMode, cloudUserId]);

  useEffect(() => {
    if (!open || mode !== 'show' || !canBuildBasePair) {
      setQrDataUrl('');
      setPairCode('');
      return;
    }
    let cancelled = false;
    const generate = async () => {
      setQrBusy(true);
      setStatusError(null);
      try {
        let codePayload: DevicePairingPayload = {
          v: 1,
          workerUrl: activeWorkerUrl || undefined,
          appUrl: activeAppUrl || undefined,
          supabaseUrl: supaCfg.url || undefined,
          supabaseAnonKey: supaCfg.anonKey || undefined,
        };

        let ecl: 'M' | 'L' = 'M';
        if (includeAuthAndKeys && canIncludeAuth) {
          const client = getSupabaseClient();
          const sessRes = await client?.auth.getSession();
          const sess = sessRes?.data.session;
          if (sess) {
            let handoffAccess = sess.access_token;
            let handoffRefresh = sess.refresh_token;
            let handoffEmail = sess.user.email ?? cloudUserEmail ?? undefined;
            try {
              const minted = await mintDedicatedTvSessionViaWorker(sess.access_token);
              if (minted.supported) {
                handoffAccess = minted.accessToken;
                handoffRefresh = minted.refreshToken;
                handoffEmail = minted.email || handoffEmail;
              }
            } catch {
              // Non-fatal: fall back to current session token
            }
            const ephemeralKey = generateEphemeralQrKey();
            const handoffPayload: QrAuthHandoffPayload = {
              v: 1,
              workerUrl: activeWorkerUrl || undefined,
              appUrl: activeAppUrl || undefined,
              supabaseUrl: supaCfg.url || undefined,
              supabaseAnonKey: supaCfg.anonKey || undefined,
              accessToken: handoffAccess,
              refreshToken: handoffRefresh,
              email: handoffEmail,
              syncedByokKeys: pickSyncableByokKeys(useAppStore.getState().byok),
              createdAt: Date.now(),
            };
            const encryptedBlob = await encryptQrAuthPayload(handoffPayload, ephemeralKey);
            const handoff = await createQrHandoff(encryptedBlob);
            if (cancelled) return;
            codePayload = {
              ...codePayload,
              // Keep QR compact when handoff is attached (endpoints come back inside decrypted blob too)
              handoffCode: handoff.code,
              handoffSecret: handoff.claimSecret,
              handoffKey: ephemeralKey,
            };
            ecl = 'L';
          }
        }

        const encoded = encodeDevicePairingCode(codePayload);
        const url = await QRCode.toDataURL(encoded, {
          width: 280,
          margin: 2,
          errorCorrectionLevel: ecl,
          color: { dark: '#09090b', light: '#ffffff' },
        });
        if (!cancelled) {
          setPairCode(encoded);
          setQrDataUrl(url);
        }
      } catch (err) {
        if (!cancelled) {
          setStatusError(
            err instanceof Error
              ? `Could not create secure QR handoff (${err.message}). Toggle off 1-Time Sign-In to pair endpoints only.`
              : 'Could not generate pairing QR code.',
          );
          setPairCode('');
          setQrDataUrl('');
        }
      } finally {
        if (!cancelled) setQrBusy(false);
      }
    };
    void generate();
    return () => {
      cancelled = true;
    };
  }, [
    open,
    mode,
    canBuildBasePair,
    canIncludeAuth,
    includeAuthAndKeys,
    activeWorkerUrl,
    activeAppUrl,
    supaCfg.url,
    supaCfg.anonKey,
    cloudUserEmail,
    qrNonce,
  ]);

  const applyPairingRaw = (rawText: string): boolean => {
    const decoded = decodeDevicePairingCode(rawText);
    if (!decoded) {
      setStatusError('Invalid pairing QR code or text. Copy the code from Profiles → Add New Device in the Citadel TV web or phone app.');
      setStatusMsg(null);
      return false;
    }

    stopCamera();
    if (decoded.appUrl) {
      saveAppWebUrl(decoded.appUrl);
    }
    if (decoded.workerUrl) {
      setByok({ ...useAppStore.getState().byok, customWorkerUrl: decoded.workerUrl });
    }
    if (decoded.supabaseUrl && decoded.supabaseAnonKey) {
      configureRuntimeSupabase(decoded.supabaseUrl, decoded.supabaseAnonKey);
    }

    if (decoded.handoffCode && decoded.handoffSecret && decoded.handoffKey) {
      setStatusError(null);
      setStatusMsg('Paired! Claiming encrypted sign-in & synced API keys...');
      void (async () => {
        try {
          const poll = await pollTvQrLogin(decoded.handoffCode!, decoded.handoffSecret!);
          if (poll.status !== 'approved') {
            setStatusMsg('Endpoints paired, but the 1-time sign-in token expired. Use "Sign in with Phone (QR)" or enter your password.');
            onPaired?.(decoded);
            return;
          }
          const payload = await decryptQrAuthPayload(poll.encryptedBlob, decoded.handoffKey!);
          const summary = await applyQrAuthHandoff(payload);
          const parts = ['Paired!'];
          if (summary.signedInEmail) parts.push(`Signed in as ${summary.signedInEmail}`);
          if (summary.syncedKeysCount > 0) {
            parts.push(`${summary.syncedKeysCount} API key${summary.syncedKeysCount === 1 ? '' : 's'} synced`);
          }
          setStatusMsg(parts.join(' · '));
          onPaired?.(decoded);
          window.setTimeout(() => onClose(), 850);
        } catch (err) {
          setStatusError(
            err instanceof Error
              ? `Endpoints paired, but sign-in handoff failed: ${err.message}`
              : 'Endpoints paired, but sign-in handoff failed.',
          );
          onPaired?.(decoded);
        }
      })();
      return true;
    }

    setStatusError(null);
    setStatusMsg('Paired! Cloud Sync & Backend connected — sign in below to load your profiles.');
    onPaired?.(decoded);
    window.setTimeout(() => {
      onClose();
    }, 650);
    return true;
  };

  const startCamera = async () => {
    setStatusError(null);
    setStatusMsg(null);
    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
      setStatusError('No camera detected on this device. Use "Scan from QR Image" or "Paste Pairing Code" below (best for Android TV).');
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
              const hit = codes.find((item) => item.rawValue && decodeDevicePairingCode(item.rawValue));
              if (hit?.rawValue) {
                applyPairingRaw(hit.rawValue);
              }
            })
            .catch(() => {
              // Fallback to jsQR below on next tick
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
        if (found?.data && decodeDevicePairingCode(found.data)) {
          applyPairingRaw(found.data);
        }
      }, 180);
    } catch (err) {
      stopCamera();
      const msg = err instanceof Error ? err.message : 'Camera permission denied';
      setStatusError(
        `Could not open camera (${msg}). You can upload a QR screenshot or paste the pairing code below.`,
      );
    }
  };

  useEffect(() => {
    if (!open || mode !== 'scan') {
      stopCamera();
      return;
    }
    if (initialMode === 'scan' && typeof navigator.mediaDevices?.getUserMedia === 'function') {
      void startCamera();
    }
    return () => {
      stopCamera();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, mode]);

  const handleImageFile = async (file: File) => {
    setStatusError(null);
    setStatusMsg(null);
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
      if (!found?.data) {
        setStatusError('No QR code found in that image. Try a clearer screenshot.');
        return;
      }
      applyPairingRaw(found.data);
    } catch {
      setStatusError('Could not read that image file.');
    }
  };

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={mode === 'show' ? 'Add a New Phone, Tablet, or TV' : 'Connect This Device'}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="tv-panel flex max-h-[90vh] w-full max-w-lg flex-col overflow-hidden rounded-3xl border border-white/15 bg-[#0e0e11] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-white/10 px-5 py-4">
          <div className="flex items-center gap-2">
            <QrCode className="h-5 w-5 accent-text" />
            <h2 className="text-base font-bold text-white">
              {mode === 'show' ? 'Add a New Phone, Tablet, or TV' : 'Connect This Device'}
            </h2>
          </div>
          <button
            type="button"
            data-focusable="true"
            data-modal-close="true"
            aria-label="Close pairing dialog"
            onClick={onClose}
            className="rounded-full border border-white/10 bg-white/5 p-1.5 text-zinc-300 hover:bg-white/15 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Mode Tabs */}
        <div className="grid grid-cols-2 gap-1.5 border-b border-white/10 bg-black/30 p-2 text-xs">
          <button
            type="button"
            data-focusable="true"
            data-pair-tab="scan"
            onClick={() => {
              setStatusError(null);
              setStatusMsg(null);
              setMode('scan');
            }}
            className={`inline-flex items-center justify-center gap-1.5 rounded-xl py-2 font-semibold transition ${
              mode === 'scan' ? 'accent-bg' : 'text-zinc-300 hover:bg-white/10'
            }`}
          >
            <Camera className="h-3.5 w-3.5" />
            <span>Connect This Device</span>
          </button>
          <button
            type="button"
            data-focusable="true"
            data-pair-tab="show"
            onClick={() => {
              setStatusError(null);
              setStatusMsg(null);
              setMode('show');
            }}
            className={`inline-flex items-center justify-center gap-1.5 rounded-xl py-2 font-semibold transition ${
              mode === 'show' ? 'accent-bg' : 'text-zinc-300 hover:bg-white/10'
            }`}
          >
            <Smartphone className="h-3.5 w-3.5" />
            <span>Add Another Device</span>
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto px-5 py-5 text-xs">
          {mode === 'show' ? (
            !canBuildBasePair ? (
              <div className="rounded-2xl border border-amber-500/30 bg-amber-500/10 p-4 text-amber-100">
                Cloud Sync and Worker URL are not configured on this device yet. Open{' '}
                <strong>Profiles → Pair Device</strong> on your already-connected PC or Web app to
                generate the QR code.
              </div>
            ) : (
              <div className="space-y-4 text-center">
                <p className="text-zinc-300">
                  Use this on your <strong>PC or already-connected phone</strong> to set up a{' '}
                  <strong>new</strong> phone/tablet (scan this QR) or a new Android TV (copy the
                  Setup Code below).
                </p>

                {canIncludeAuth && (
                  <label className="mx-auto flex max-w-sm cursor-pointer items-start gap-2.5 rounded-xl border border-white/10 bg-white/[0.03] px-3.5 py-2.5 text-left text-[11px]">
                    <input
                      type="checkbox"
                      checked={includeAuthAndKeys}
                      onChange={(e) => setIncludeAuthAndKeys(e.target.checked)}
                      className="mt-0.5 h-4 w-4 rounded accent-emerald-400"
                    />
                    <div>
                      <div className="flex items-center gap-1.5 font-semibold text-white">
                        <KeyRound className="h-3.5 w-3.5 text-amber-300" />
                        <span>Include 1-Time Sign-In &amp; Synced API Keys (2 min)</span>
                      </div>
                      <div className="text-zinc-400">
                        E2E encrypted · Auto-deleted after 1 scan
                        {syncableKeysCount > 0 ? ` · ${syncableKeysCount} saved key(s)` : ''}
                      </div>
                    </div>
                  </label>
                )}

                <div className="mx-auto inline-flex items-center justify-center rounded-2xl bg-white p-3 shadow-xl">
                  {qrDataUrl && !qrBusy ? (
                    <img src={qrDataUrl} alt="Citadel TV Device Pairing QR Code" className="h-60 w-60" />
                  ) : (
                    <div className="flex h-60 w-60 items-center justify-center text-zinc-500">
                      <Loader2 className="h-6 w-6 animate-spin" />
                    </div>
                  )}
                </div>

                <div className="mx-auto max-w-sm rounded-xl border border-white/10 bg-white/[0.03] px-3.5 py-2.5 text-left text-[11px] text-zinc-300">
                  <div className="flex items-center gap-1.5 font-semibold text-emerald-300">
                    <ShieldCheck className="h-3.5 w-3.5" />
                    <span>
                      {includeAuthAndKeys && canIncludeAuth
                        ? 'Encrypted 1-time handoff includes:'
                        : 'Included in QR (no passwords or private API keys):'}
                    </span>
                  </div>
                  <ul className="mt-1 space-y-0.5 pl-5 list-disc text-zinc-400">
                    {supaCfg.url && supaCfg.anonKey && <li>Cloud Sync (Supabase endpoint)</li>}
                    {activeWorkerUrl && <li>Worker Backend ({activeWorkerUrl})</li>}
                    {includeAuthAndKeys && canIncludeAuth && (
                      <li>
                        1-time Supabase login ({cloudUserEmail ?? 'active account'}) &amp; synced
                        API keys
                      </li>
                    )}
                  </ul>
                </div>

                <div className="flex flex-wrap items-center justify-center gap-2">
                  <button
                    type="button"
                    data-focusable="true"
                    disabled={!pairCode || qrBusy}
                    onClick={() => {
                      void navigator.clipboard?.writeText(pairCode).then(() => {
                        setCopied(true);
                        window.setTimeout(() => setCopied(false), 1800);
                      });
                    }}
                    className="inline-flex items-center gap-1.5 rounded-full border border-white/20 bg-white/10 px-4 py-2 font-semibold text-white hover:bg-white/20 disabled:opacity-50"
                  >
                    {copied ? <Check className="h-3.5 w-3.5 text-emerald-300" /> : <Copy className="h-3.5 w-3.5" />}
                    <span>{copied ? 'Copied Setup Code' : 'Copy Setup Code (for Android TV)'}</span>
                  </button>
                  {includeAuthAndKeys && canIncludeAuth && (
                    <button
                      type="button"
                      data-focusable="true"
                      disabled={qrBusy}
                      onClick={() => setQrNonce((n) => n + 1)}
                      className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/5 px-3.5 py-2 font-semibold text-zinc-200 hover:bg-white/15 disabled:opacity-50"
                    >
                      <RefreshCw className="h-3.5 w-3.5" />
                      <span>Regenerate</span>
                    </button>
                  )}
                </div>
                <p className="text-[10px] text-zinc-400">
                  Already seeing a QR code on your TV screen? Close this and tap{' '}
                  <strong className="text-zinc-200">Approve a TV</strong> instead.
                </p>
              </div>
            )
          ) : (
            <div className="space-y-4">
              <p className="rounded-xl border border-white/10 bg-white/[0.03] px-3.5 py-2.5 text-[11px] text-zinc-300">
                Use this on a <strong>new</strong> device. On your already-connected PC or phone,
                open <strong>Profiles → Add New Device</strong> to show the Setup QR or Setup Code.
              </p>

              {/* Camera Scanner */}
              <div className="space-y-1.5">
                <div className="text-[11px] font-semibold text-zinc-200">
                  Phone / Tablet (with camera)
                </div>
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
                      <div className="pointer-events-none absolute inset-6 rounded-2xl border-2 border-emerald-400/70 shadow-[0_0_0_999px_rgba(0,0,0,0.35)]" />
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
                          data-focusable="true"
                          onClick={() => void startCamera()}
                          disabled={cameraBusy}
                          className="rounded-full accent-bg px-4 py-2 font-bold disabled:opacity-60"
                        >
                          {cameraBusy ? 'Opening Camera...' : 'Start Camera Scanner'}
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {/* QR Image Upload Fallback */}
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/10 bg-white/[0.03] px-3.5 py-2.5">
                <span className="text-zinc-300">Have a screenshot of the Setup QR?</span>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void handleImageFile(f);
                    e.target.value = '';
                  }}
                />
                <button
                  type="button"
                  data-focusable="true"
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/10 px-3 py-1.5 font-semibold text-white hover:bg-white/20"
                >
                  <ImageUp className="h-3.5 w-3.5" />
                  <span>Scan from Screenshot</span>
                </button>
              </div>

              {/* Manual Paste Fallback (Android TV / Remote App) */}
              <div className="space-y-2 rounded-xl border border-white/10 bg-white/[0.03] p-3">
                <label className="block font-semibold text-zinc-200">
                  Android TV / No Camera — Paste Setup Code
                </label>
                <textarea
                  ref={pasteInputRef}
                  data-focusable="true"
                  rows={3}
                  value={manualCode}
                  onChange={(e) => setManualCode(e.target.value)}
                  placeholder="citadel-pair:eyJ2IjoxLC..."
                  className="w-full rounded-xl border border-white/10 bg-zinc-950 px-3 py-2 font-mono text-[11px] text-white placeholder:text-zinc-600 focus:border-white/30 focus:outline-none"
                />
                <button
                  type="button"
                  data-focusable="true"
                  disabled={!manualCode.trim()}
                  onClick={() => applyPairingRaw(manualCode)}
                  className="w-full rounded-xl bg-white py-2 font-bold text-black hover:bg-zinc-200 disabled:opacity-40"
                >
                  Connect This Device
                </button>
              </div>
            </div>
          )}

          {statusError && (
            <div className="rounded-xl border border-rose-400/30 bg-rose-500/15 px-3 py-2 text-[11px] text-rose-200">
              {statusError}
            </div>
          )}
          {statusMsg && (
            <div className="rounded-xl border border-emerald-400/30 bg-emerald-500/15 px-3 py-2 text-[11px] text-emerald-200">
              {statusMsg}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
