const fs = require('node:fs');
const os = require('node:os');
const net = require('node:net');
const path = require('node:path');
const { spawn } = require('node:child_process');

const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

function resolveMpvPath() {
  const candidates = [];
  if (process.resourcesPath) {
    candidates.push(path.join(process.resourcesPath, 'mpv', 'mpv.exe'));
  }
  candidates.push(path.join(__dirname, 'bin', 'mpv', 'mpv.exe'));
  for (const cand of candidates) {
    if (cand && fs.existsSync(cand)) return cand;
  }
  return '';
}

function isSafeHttpUrl(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function createMpvController() {
  let child = null;
  let pipePath = '';
  let reqId = 1;

  const isAvailable = () => Boolean(resolveMpvPath());

  const stop = () => {
    const proc = child;
    child = null;
    pipePath = '';
    if (proc && !proc.killed) {
      try {
        proc.kill('SIGKILL');
      } catch {
        try {
          proc.kill('SIGTERM');
        } catch {
          // already exited
        }
      }
    }
    return { ok: true };
  };

  const sendIpc = (commandArray, timeoutMs = 1500) => {
    return new Promise((resolve) => {
      if (!child || !pipePath) {
        resolve(null);
        return;
      }
      const id = reqId++;
      let settled = false;
      let buf = '';

      const socket = net.createConnection(pipePath);
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        try {
          socket.destroy();
        } catch {
          // ignore
        }
        resolve(null);
      }, timeoutMs);

      const finish = (val) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        try {
          socket.end();
        } catch {
          // ignore
        }
        resolve(val);
      };

      socket.on('connect', () => {
        socket.write(`${JSON.stringify({ command: commandArray, request_id: id })}\n`);
      });

      socket.on('data', (chunk) => {
        buf += chunk.toString('utf8');
        const lines = buf.split(/\r?\n/);
        buf = lines.pop() || '';
        for (const line of lines) {
          if (!line.trim()) continue;
          try {
            const parsed = JSON.parse(line);
            if (parsed && parsed.request_id === id) {
              finish(parsed);
              return;
            }
          } catch {
            // keep reading
          }
        }
      });

      socket.on('error', () => finish(null));
      socket.on('close', () => finish(null));
    });
  };

  const play = async (opts) => {
    const mpvExe = resolveMpvPath();
    if (!mpvExe) {
      return { ok: false, error: 'Bundled mpv.exe not found' };
    }
    const rawUrl = String(opts?.url || '').trim();
    if (!isSafeHttpUrl(rawUrl)) {
      return { ok: false, error: 'Invalid playback URL' };
    }

    stop();

    const nextPipe = `\\\\.\\pipe\\citadel-mpv-${process.pid}-${Date.now()}`;
    const args = [
      '--hwdec=auto-safe',
      '--vo=gpu-next',
      '--tone-mapping=auto',
      '--target-colorspace-hint=yes',
      '--cache=yes',
      '--demuxer-max-bytes=150MiB',
      '--demuxer-readahead-secs=30',
      `--user-agent=${BROWSER_UA}`,
      '--force-window=immediate',
      '--keep-open=no',
      `--title=Citadel TV — ${String(opts?.title || 'Playback')}`,
      `--input-ipc-server=${nextPipe}`,
    ];

    const startSec = Number(opts?.startSec || 0);
    if (Number.isFinite(startSec) && startSec > 2) {
      args.push(`--start=${Math.floor(startSec)}`);
    }
    const audioLang = String(opts?.audioLang || '').trim().toLowerCase();
    if (audioLang && /^[a-z]{2,3}$/.test(audioLang)) {
      args.push(`--alang=${audioLang},eng,en`);
    } else {
      args.push('--alang=eng,en');
    }
    args.push(rawUrl);

    try {
      const proc = spawn(mpvExe, args, {
        cwd: path.dirname(mpvExe),
        stdio: 'ignore',
        windowsHide: false,
      });
      child = proc;
      pipePath = nextPipe;

      proc.on('close', () => {
        if (child === proc) {
          child = null;
          pipePath = '';
        }
      });
      proc.on('error', () => {
        if (child === proc) {
          child = null;
          pipePath = '';
        }
      });

      return { ok: true };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Failed to launch mpv' };
    }
  };

  const getStatus = async () => {
    if (!child || !pipePath) {
      return { active: false, positionSec: 0, durationSec: 0, paused: false };
    }
    const [posRes, durRes, pauseRes] = await Promise.all([
      sendIpc(['get_property', 'time-pos']),
      sendIpc(['get_property', 'duration']),
      sendIpc(['get_property', 'pause']),
    ]);
    return {
      active: Boolean(child),
      positionSec: typeof posRes?.data === 'number' && Number.isFinite(posRes.data) ? posRes.data : 0,
      durationSec: typeof durRes?.data === 'number' && Number.isFinite(durRes.data) ? durRes.data : 0,
      paused: Boolean(pauseRes?.data),
    };
  };

  const captureFrame = async () => {
    if (!child || !pipePath) {
      return { ok: false, error: 'MPV is not active' };
    }
    const tmpFile = path.join(os.tmpdir(), `citadel-mpv-shot-${Date.now()}.jpg`);
    try {
      const res = await sendIpc(['screenshot-to-file', tmpFile, 'video'], 2500);
      if (!res || res.error !== 'success' || !fs.existsSync(tmpFile)) {
        return { ok: false, error: res?.error || 'Could not capture frame from MPV' };
      }
      const buf = fs.readFileSync(tmpFile);
      const base64 = `data:image/jpeg;base64,${buf.toString('base64')}`;
      return { ok: true, base64 };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Screenshot failed' };
    } finally {
      try {
        if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile);
      } catch {
        // ignore
      }
    }
  };

  return {
    isAvailable,
    play,
    stop,
    getStatus,
    captureFrame,
  };
}

module.exports = { createMpvController };
