import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  KeyRound,
  Loader2,
  ShieldCheck,
  Tv,
  X,
} from 'lucide-react';
import {
  encryptQrAuthPayload,
  pickSyncableByokKeys,
  type QrAuthHandoffPayload,
} from '@normandy/shared';
import {
  approveTvQrLogin,
  DEFAULT_WORKER_BASE,
  getTvQrLoginStatus,
} from '../lib/api';
import { countSyncableByokKeys } from '../lib/qrAuthApply';
import { getActiveSupabaseConfig, getSupabaseClient } from '../lib/supabase';
import { useAppStore } from '../store/useAppStore';

interface TvLoginApproveModalProps {
  code: string | null;
  ephemeralKey: string | null;
  onClose: () => void;
}

function formatCode(code: string): string {
  const clean = code.replace(/[^A-Z0-9]/gi, '').toUpperCase();
  if (clean.length === 6) return `${clean.slice(0, 3)}-${clean.slice(3)}`;
  return clean;
}

export const TvLoginApproveModal: React.FC<TvLoginApproveModalProps> = ({
  code,
  ephemeralKey,
  onClose,
}) => {
  const { byok, cloudUserEmail, hydrateFromCloud } = useAppStore();
  const [statusLoading, setStatusLoading] = useState(true);
  const [deviceName, setDeviceName] = useState('Citadel TV Device');
  const [codeValid, setCodeValid] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [approved, setApproved] = useState(false);
  const [approving, setApproving] = useState(false);

  const [sessionEmail, setSessionEmail] = useState<string | null>(cloudUserEmail);
  const [emailInput, setEmailInput] = useState('');
  const [passwordInput, setPasswordInput] = useState('');
  const [signingIn, setSigningIn] = useState(false);

  const localSyncableKeys = pickSyncableByokKeys(byok);
  const localKeysCount = countSyncableByokKeys(localSyncableKeys);
  const [includeKeys, setIncludeKeys] = useState(localKeysCount > 0);

  useEffect(() => {
    setIncludeKeys(localKeysCount > 0);
  }, [localKeysCount]);

  useEffect(() => {
    if (!code || !ephemeralKey) return;
    let cancelled = false;
    setStatusLoading(true);
    setErrorMsg(null);
    setApproved(false);

    void Promise.all([
      getTvQrLoginStatus(code).catch(() => ({ valid: false, status: 'expired' as const })),
      getSupabaseClient()?.auth.getSession().then((r) => r.data.session?.user?.email ?? null) ??
        Promise.resolve(null),
    ]).then(([st, sessEmail]) => {
      if (cancelled) return;
      if (st.valid && st.status === 'pending') {
        setCodeValid(true);
        if (st.deviceName) setDeviceName(st.deviceName);
      } else {
        setCodeValid(false);
        setErrorMsg('This sign-in code has expired or was already used. Generate a new QR on your TV.');
      }
      setSessionEmail(sessEmail);
      setStatusLoading(false);
    });

    return () => {
      cancelled = true;
    };
  }, [code, ephemeralKey]);

  if (!code || !ephemeralKey) return null;

  const handleInlineSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    const client = getSupabaseClient();
    if (!client) {
      setErrorMsg('Cloud Sync (Supabase) is not configured on this browser.');
      return;
    }
    setSigningIn(true);
    setErrorMsg(null);
    try {
      const { data, error } = await client.auth.signInWithPassword({
        email: emailInput.trim(),
        password: passwordInput,
      });
      if (error) throw error;
      const uid = data.user?.id ?? null;
      const email = data.user?.email ?? emailInput.trim();
      setSessionEmail(email);
      if (uid) {
        await hydrateFromCloud(uid, email);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Sign-in failed.');
    } finally {
      setSigningIn(false);
    }
  };

  const handleApprove = async () => {
    const client = getSupabaseClient();
    if (!client) {
      setErrorMsg('Cloud Sync (Supabase) is not configured on this browser.');
      return;
    }
    setApproving(true);
    setErrorMsg(null);
    try {
      const { data: sessionData, error: sessionErr } = await client.auth.getSession();
      if (sessionErr || !sessionData.session) {
        throw new Error('Please sign in first before approving this device.');
      }
      const sess = sessionData.session;
      const supaCfg = getActiveSupabaseConfig();
      const activeWorker =
        byok.customWorkerUrl?.trim() && /^https?:\/\//i.test(byok.customWorkerUrl.trim())
          ? byok.customWorkerUrl.trim().replace(/\/+$/, '')
          : DEFAULT_WORKER_BASE;

      const payload: QrAuthHandoffPayload = {
        v: 1,
        workerUrl: activeWorker,
        appUrl: window.location.origin,
        supabaseUrl: supaCfg.url || undefined,
        supabaseAnonKey: supaCfg.anonKey || undefined,
        accessToken: sess.access_token,
        refreshToken: sess.refresh_token,
        email: sess.user.email ?? undefined,
        ...(includeKeys ? { syncedByokKeys: pickSyncableByokKeys(useAppStore.getState().byok) } : {}),
        createdAt: Date.now(),
      };

      const encryptedBlob = await encryptQrAuthPayload(payload, ephemeralKey);
      await approveTvQrLogin(code, encryptedBlob);
      setApproved(true);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to approve sign-in.');
    } finally {
      setApproving(false);
    }
  };

  return (
    <div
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
            <span>Approve Device Sign-In</span>
          </div>
          <button
            type="button"
            aria-label="Close approval modal"
            onClick={onClose}
            className="rounded-full border border-white/10 bg-white/5 p-1.5 text-zinc-300 hover:bg-white/15 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-4 space-y-4 text-xs">
          {statusLoading ? (
            <div className="flex items-center justify-center gap-2 py-8 text-zinc-300">
              <Loader2 className="h-5 w-5 animate-spin accent-text" />
              <span>Checking sign-in code...</span>
            </div>
          ) : approved ? (
            <div className="space-y-3 py-5 text-center">
              <CheckCircle2 className="mx-auto h-12 w-12 text-emerald-400" />
              <div className="text-base font-bold text-white">Approved!</div>
              <p className="text-zinc-300">
                Your <strong>{deviceName}</strong> will sign in and sync your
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
              <div className="rounded-xl border border-white/10 bg-white/[0.03] px-3.5 py-2.5 text-zinc-300">
                Sign in below to approve <strong>{deviceName}</strong> (
                <span className="font-mono font-bold text-white">{formatCode(code)}</span>).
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
              <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-4 text-center">
                <div className="text-[11px] text-zinc-400">Approve sign-in for</div>
                <div className="mt-0.5 text-sm font-bold text-white">{deviceName}</div>
                <div className="mt-1 font-mono text-2xl font-black tracking-[0.18em] text-white">
                  {formatCode(code)}
                </div>
                <div className="mt-2 text-[11px] text-emerald-300">
                  Account: <strong>{sessionEmail}</strong>
                </div>
              </div>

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
                disabled={approving}
                onClick={() => void handleApprove()}
                className="inline-flex w-full items-center justify-center gap-2 rounded-xl accent-bg py-3 text-xs font-bold disabled:opacity-60"
              >
                {approving && <Loader2 className="h-4 w-4 animate-spin" />}
                <span>{approving ? 'Approving...' : 'Approve & Sign In Device'}</span>
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
