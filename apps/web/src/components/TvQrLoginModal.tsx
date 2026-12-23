import React, { useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import {
  CheckCircle2,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  X,
} from 'lucide-react';
import {
  decryptQrAuthPayload,
  generateEphemeralQrKey,
} from '@normandy/shared';
import { isWorkerUnconfigured, pollTvQrLogin, startTvQrLogin } from '../lib/api';
import { applyQrAuthHandoff, getSavedAppWebUrl } from '../lib/qrAuthApply';
import { useAppStore } from '../store/useAppStore';

interface TvQrLoginModalProps {
  open: boolean;
  onClose: () => void;
  onSignedIn?: (summary: { signedInEmail?: string; syncedKeysCount: number }) => void;
  onSwitchToPaste?: () => void;
}

function formatCode(code: string): string {
  const clean = code.replace(/[^A-Z0-9]/gi, '').toUpperCase();
  if (clean.length === 6) return `${clean.slice(0, 3)}-${clean.slice(3)}`;
  return clean;
}

function detectDeviceLabel(): string {
  if (typeof navigator === 'undefined') return 'Citadel TV Device';
  const ua = navigator.userAgent || '';
  if (/aft|tivo|android tv|googletv|bravia|shield/i.test(ua)) return 'Android TV';
  if (/android/i.test(ua)) return 'Android Device';
  if (/iphone|ipad/i.test(ua)) return 'iOS Device';
  if (/windows/i.test(ua)) return 'Windows PC';
  return 'Citadel TV Device';
}

export const TvQrLoginModal: React.FC<TvQrLoginModalProps> = ({
  open,
  onClose,
  onSignedIn,
  onSwitchToPaste,
}) => {
  const byok = useAppStore((s) => s.byok);
  const setByok = useAppStore((s) => s.setByok);
  const [phase, setPhase] = useState<'loading' | 'needs_worker' | 'ready' | 'success' | 'expired' | 'error'>('loading');
  const [workerDraft, setWorkerDraft] = useState(() => byok.customWorkerUrl ?? '');
  const [workerDraftErr, setWorkerDraftErr] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [qrDataUrl, setQrDataUrl] = useState('');
  const [approveUrl, setApproveUrl] = useState('');
  const [secondsLeft, setSecondsLeft] = useState(300);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);

  const pollTimerRef = useRef<number | null>(null);
  const countdownTimerRef = useRef<number | null>(null);

  const stopTimers = () => {
    if (pollTimerRef.current !== null) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
    if (countdownTimerRef.current !== null) {
      window.clearInterval(countdownTimerRef.current);
      countdownTimerRef.current = null;
    }
  };

  useEffect(() => {
    if (!open) {
      stopTimers();
      return;
    }

    let cancelled = false;
    stopTimers();
    setPhase('loading');
    setErrorMsg(null);
    setSuccessMsg(null);
    setQrDataUrl('');
    setCode('');

    if (isWorkerUnconfigured()) {
      setWorkerDraft(useAppStore.getState().byok.customWorkerUrl ?? '');
      setWorkerDraftErr(null);
      setPhase('needs_worker');
      return;
    }

    const start = async () => {
      try {
        const res = await startTvQrLogin(detectDeviceLabel());
        if (cancelled) return;

        const ephemeralKey = generateEphemeralQrKey();
        const approveBase = (
          res.approveUrlBase ||
          getSavedAppWebUrl() ||
          ''
        ).replace(/\/+$/, '');
        if (!approveBase) {
          throw new Error(
            'Web approval URL is not configured yet (set APP_WEB_URL on your Worker or pair once from your Web app).',
          );
        }

        const url = `${approveBase}/?tv-login=${encodeURIComponent(res.code)}#k=${encodeURIComponent(ephemeralKey)}`;
        const qr = await QRCode.toDataURL(url, {
          width: 280,
          margin: 2,
          errorCorrectionLevel: 'M',
          color: { dark: '#09090b', light: '#ffffff' },
        });
        if (cancelled) return;

        setCode(res.code);
        setApproveUrl(approveBase);
        setQrDataUrl(qr);
        setSecondsLeft(res.expiresInSec || 300);
        setPhase('ready');

        countdownTimerRef.current = window.setInterval(() => {
          setSecondsLeft((prev) => {
            if (prev <= 1) {
              stopTimers();
              setPhase('expired');
              return 0;
            }
            return prev - 1;
          });
        }, 1000);

        let busy = false;
        pollTimerRef.current = window.setInterval(() => {
          if (busy || cancelled) return;
          busy = true;
          void pollTvQrLogin(res.code, res.pollSecret)
            .then(async (pollRes) => {
              if (cancelled) return;
              if (pollRes.status === 'expired') {
                stopTimers();
                setPhase('expired');
                return;
              }
              if (pollRes.status === 'approved') {
                stopTimers();
                try {
                  const payload = await decryptQrAuthPayload(
                    pollRes.encryptedBlob,
                    ephemeralKey,
                  );
                  const summary = await applyQrAuthHandoff(payload);
                  if (cancelled) return;
                  const parts: string[] = [];
                  if (summary.signedInEmail) parts.push(`Signed in as ${summary.signedInEmail}`);
                  if (summary.syncedKeysCount > 0) {
                    parts.push(
                      `${summary.syncedKeysCount} API key${summary.syncedKeysCount === 1 ? '' : 's'} synced`,
                    );
                  }
                  setSuccessMsg(parts.join(' · ') || 'Signed in successfully!');
                  setPhase('success');
                  onSignedIn?.(summary);
                  window.setTimeout(() => {
                    if (!cancelled) onClose();
                  }, 1100);
                } catch (err) {
                  setPhase('error');
                  setErrorMsg(
                    err instanceof Error ? err.message : 'Failed to decrypt approval payload.',
                  );
                }
              }
            })
            .catch(() => {
              // Transient network blip — keep polling until expiry
            })
            .finally(() => {
              busy = false;
            });
        }, 2000);
      } catch (err) {
        if (cancelled) return;
        setPhase('error');
        setErrorMsg(err instanceof Error ? err.message : 'Could not start QR sign-in.');
      }
    };

    void start();
    return () => {
      cancelled = true;
      stopTimers();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, nonce]);

  if (!open) return null;

  const mins = Math.floor(secondsLeft / 60);
  const secs = String(secondsLeft % 60).padStart(2, '0');

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Link This TV with Your Phone"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="tv-panel w-full max-w-md rounded-3xl border border-white/15 bg-[#0e0e11] p-6 text-center shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 text-sm font-bold text-white">
            <Smartphone className="h-4 w-4 accent-text" />
            <span>Link This TV with Your Phone</span>
          </div>
          <button
            type="button"
            data-focusable="true"
            data-modal-close="true"
            autoFocus
            aria-label="Close QR sign-in"
            onClick={onClose}
            className="rounded-full border border-white/10 bg-white/5 p-1.5 text-zinc-300 hover:bg-white/15 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-5 space-y-4">
          {phase === 'loading' && (
            <div className="flex flex-col items-center gap-3 py-10 text-xs text-zinc-300">
              <Loader2 className="h-7 w-7 animate-spin accent-text" />
              <span>Creating secure one-time sign-in code...</span>
            </div>
          )}

          {phase === 'needs_worker' && (
            <div className="space-y-3.5 text-left text-xs">
              <p className="text-zinc-300">
                To show a live Phone Sign-In QR code, this TV needs to connect to your{' '}
                <strong>Worker URL</strong> first (one-time setup):
              </p>
              <form
                className="space-y-2.5"
                onSubmit={(e) => {
                  e.preventDefault();
                  const clean = workerDraft.trim().replace(/\/+$/, '');
                  if (!/^https?:\/\//i.test(clean)) {
                    setWorkerDraftErr('Enter a full URL starting with https://');
                    return;
                  }
                  setWorkerDraftErr(null);
                  setByok({ ...useAppStore.getState().byok, customWorkerUrl: clean });
                  setNonce((n) => n + 1);
                }}
              >
                <input
                  type="url"
                  data-focusable="true"
                  value={workerDraft}
                  onChange={(e) => setWorkerDraft(e.target.value)}
                  placeholder="https://your-worker.workers.dev"
                  className="w-full rounded-xl border border-white/15 bg-zinc-950 px-3.5 py-2.5 text-xs text-white placeholder:text-zinc-500 focus:border-white/40 focus:outline-none"
                />
                {workerDraftErr && (
                  <div className="text-[11px] text-rose-300">{workerDraftErr}</div>
                )}
                <button
                  type="submit"
                  data-focusable="true"
                  className="w-full rounded-xl accent-bg py-2.5 text-xs font-bold"
                >
                  Save &amp; Show Sign-In QR
                </button>
              </form>
              {onSwitchToPaste && (
                <button
                  type="button"
                  data-focusable="true"
                  onClick={onSwitchToPaste}
                  className="w-full rounded-xl border border-white/15 bg-white/5 py-2 text-xs font-semibold text-zinc-200 hover:bg-white/15"
                >
                  Or Paste Setup Code from Phone / PC
                </button>
              )}
              <p className="text-[10px] text-zinc-500">
                Tip: Copy the Setup Code from your already-connected PC/Phone (Profiles &rarr; Add New Device) to fill Worker URL, Cloud Sync &amp; sign in all at once.
              </p>
            </div>
          )}

          {phase === 'ready' && (
            <>
              <ol className="mx-auto max-w-xs space-y-1 text-left text-[11px] leading-snug text-zinc-300 list-decimal pl-4">
                <li>
                  Scan this QR with your phone&apos;s <strong>camera</strong>{' '}
                  <span className="text-zinc-400">(or Citadel TV → Approve a TV)</span>.
                </li>
                <li>
                  Confirm the code <strong className="font-mono text-white">{formatCode(code)}</strong> matches on your phone.
                </li>
                <li>
                  Tap <strong>Approve</strong> — your account &amp; API keys connect automatically.
                </li>
              </ol>

              <div className="mx-auto inline-flex items-center justify-center rounded-2xl bg-white p-3 shadow-xl">
                {qrDataUrl ? (
                  <img src={qrDataUrl} alt="Phone Sign-In QR Code" className="h-56 w-56" />
                ) : (
                  <div className="h-56 w-56" />
                )}
              </div>

              <div>
                <div className="text-[11px] uppercase tracking-wider text-zinc-400">
                  Confirmation Code
                </div>
                <div className="mt-1 font-mono text-3xl font-black tracking-[0.2em] text-white">
                  {formatCode(code)}
                </div>
                <div className="mt-1 text-[11px] text-zinc-400">
                  Expires in <span className="font-mono text-zinc-200">{mins}:{secs}</span>
                  {approveUrl ? ` · ${approveUrl.replace(/^https?:\/\//i, '')}` : ''}
                </div>
              </div>

              <div className="mx-auto flex max-w-xs items-center justify-center gap-1.5 rounded-full border border-emerald-400/25 bg-emerald-500/10 px-3 py-1.5 text-[10px] font-semibold text-emerald-200">
                <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
                <span>End-to-end encrypted · Auto-deleted after 1 use</span>
              </div>
            </>
          )}

          {phase === 'success' && (
            <div className="flex flex-col items-center gap-3 py-8">
              <CheckCircle2 className="h-12 w-12 text-emerald-400" />
              <div className="text-base font-bold text-white">Device Connected!</div>
              <div className="text-xs text-emerald-200">{successMsg}</div>
            </div>
          )}

          {phase === 'expired' && (
            <div className="space-y-4 py-8">
              <div className="text-sm font-semibold text-amber-200">
                This QR code has expired.
              </div>
              <button
                type="button"
                data-focusable="true"
                onClick={() => setNonce((n) => n + 1)}
                className="inline-flex items-center gap-2 rounded-full accent-bg px-5 py-2.5 text-xs font-bold"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                <span>Generate New Code</span>
              </button>
            </div>
          )}

          {phase === 'error' && (
            <div className="space-y-4 py-6">
              <div className="rounded-xl border border-rose-400/30 bg-rose-500/15 px-3.5 py-2.5 text-xs text-rose-200">
                {errorMsg}
              </div>
              <button
                type="button"
                data-focusable="true"
                onClick={() => setNonce((n) => n + 1)}
                className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/10 px-4 py-2 text-xs font-semibold text-white hover:bg-white/20"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                <span>Try Again</span>
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
