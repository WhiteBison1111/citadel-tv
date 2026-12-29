import http from 'node:http';
import net from 'node:net';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const PORT = Number(process.env.PORT || 11471);
const HOST = process.env.HOST || '127.0.0.1';
const ALLOW_PRIVATE_URLS = process.env.ALLOW_PRIVATE_URLS === '1';
const EXTRA_ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGINS || '')
  .split(',')
  .map((origin) => origin.trim())
  .filter(Boolean);
const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

function isAllowedOrigin(origin) {
  if (!origin) return false;
  if (EXTRA_ALLOWED_ORIGINS.includes('*') || EXTRA_ALLOWED_ORIGINS.includes(origin)) return true;
  try {
    const parsed = new URL(origin);
    // Deployed frontends must opt in via ALLOWED_ORIGINS (comma-separated).
    // Localhost and Capacitor origins are always allowed below.
    if (
      (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
      (parsed.hostname === 'localhost' ||
        parsed.hostname === '127.0.0.1' ||
        parsed.hostname === '[::1]')
    ) {
      return true;
    }
    return parsed.protocol === 'capacitor:' && parsed.hostname === 'localhost';
  } catch {
    return false;
  }
}

function setCorsHeaders(req, res) {
  const origin = typeof req.headers.origin === 'string' ? req.headers.origin : '';
  if (isAllowedOrigin(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Private-Network', 'true');
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Range, Content-Type, Accept');
  res.setHeader(
    'Access-Control-Expose-Headers',
    'Content-Length, Content-Range, Accept-Ranges, Content-Type, X-Thumb-Exact, X-Thumb-Sec',
  );
}

function sendJson(res, status, data) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(data));
}

function isPrivateIp(host) {
  const clean = host.replace(/^\[|\]$/g, '').replace(/\.+$/, '').toLowerCase();
  if (
    !clean ||
    clean === 'localhost' ||
    clean === 'metadata' ||
    clean === 'instance-data' ||
    clean === '::' ||
    clean === '::1' ||
    clean.endsWith('.local') ||
    clean.endsWith('.internal') ||
    clean.endsWith('.localhost') ||
    clean.endsWith('.home.arpa')
  ) {
    return true;
  }
  if (clean.includes(':')) {
    if (/^f[cd][0-9a-f]{2}:/.test(clean) || /^fe[89ab][0-9a-f]:/.test(clean)) return true; // fc00::/7 + fe80::/10
    if (/^ff[0-9a-f]{2}:/.test(clean)) return true; // Multicast
    if (/^2001:(0*db8|0*):/.test(clean) || /^2002:/.test(clean) || /^64:ff9b:/.test(clean)) return true;
    if (clean.startsWith('::ffff:')) {
      const mapped = clean.slice('::ffff:'.length).replace(/^0:/, '');
      if (net.isIPv4(mapped)) return isPrivateIp(mapped);
      if (/^(0*7f|0*0a|0*a9fe|0*c0a8|0*ac1[0-9a-f]|0*64[4-7][0-9a-f])/.test(mapped)) return true;
    }
    return false;
  }
  if (net.isIPv4(clean)) {
    const parts = clean.split('.').map(Number);
    const [a, b, c] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 192 && b === 0 && (c === 0 || c === 2)) return true;
    if (a === 192 && b === 88 && c === 99) return true;
    if (a === 198 && (b === 18 || b === 19)) return true;
    if (a === 198 && b === 51 && c === 100) return true;
    if (a === 203 && b === 0 && c === 113) return true;
    if (a >= 224) return true;
  }
  return false;
}

function isSafeTargetUrl(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    if (!ALLOW_PRIVATE_URLS && isPrivateIp(parsed.hostname)) return false;
    return true;
  } catch {
    return false;
  }
}

async function checkBinary(cmd) {
  try {
    const { stdout } = await execFileAsync(cmd, ['-version'], { timeout: 3000 });
    return { available: true, banner: String(stdout).split(/\r?\n/)[0] ?? '' };
  } catch {
    return { available: false, banner: '' };
  }
}

function buildHwEncodeArgs(hwEncoder) {
  const keyframeArgs = ['-g', '48', '-keyint_min', '48', '-sc_threshold', '0', '-force_key_frames', 'expr:gte(t,n_forced*2)'];
  switch (hwEncoder) {
    case 'h264_nvenc':
      return ['-c:v', 'h264_nvenc', '-preset', 'p4', '-rc', 'vbr', '-cq', '20', '-b:v', '0', '-pix_fmt', 'yuv420p', ...keyframeArgs];
    case 'h264_qsv':
      return ['-c:v', 'h264_qsv', '-preset', 'veryfast', '-global_quality', '22', '-pix_fmt', 'yuv420p', ...keyframeArgs];
    case 'h264_amf':
      return ['-c:v', 'h264_amf', '-quality', 'speed', '-pix_fmt', 'yuv420p', ...keyframeArgs];
    default:
      return ['-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '21', '-pix_fmt', 'yuv420p', ...keyframeArgs];
  }
}

async function detectHardwareEncoder() {
  const candidates = [
    { name: 'h264_nvenc', args: ['-c:v', 'h264_nvenc', '-preset', 'p1', '-pix_fmt', 'yuv420p'] },
    { name: 'h264_qsv', args: ['-c:v', 'h264_qsv', '-preset', 'veryfast', '-pix_fmt', 'yuv420p'] },
    { name: 'h264_amf', args: ['-c:v', 'h264_amf', '-quality', 'speed', '-pix_fmt', 'yuv420p'] },
  ];
  for (const cand of candidates) {
    try {
      await execFileAsync(
        'ffmpeg',
        ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=black:s=256x144:d=0.1', '-frames:v', '1', ...cand.args, '-f', 'null', '-'],
        { timeout: 4000 },
      );
      return cand.name;
    } catch {
      // try next
    }
  }
  return 'libx264';
}

const hlsRootDir = path.join(os.tmpdir(), 'citadel-hls-server');
try {
  fs.rmSync(hlsRootDir, { recursive: true, force: true });
  fs.mkdirSync(hlsRootDir, { recursive: true });
} catch {
  // ignore
}

let hwEncoder = 'libx264';
const hwEncoderReady = detectHardwareEncoder()
  .then((enc) => {
    hwEncoder = enc;
    return enc;
  })
  .catch(() => 'libx264');

const probeCache = new Map();
const thumbCache = new Map();
const thumbInflight = new Map();
const THUMB_CACHE_MAX = 400;
const THUMB_WORKERS = 3;
let thumbActive = 0;
const thumbWaiters = [];
let thumbInteractive = 0;
let thumbPrewarmGen = 0;
let activeHlsSession = null;
let hlsGeneration = 0;

function thumbGet(key) {
  const hit = thumbCache.get(key);
  if (!hit) return null;
  // Refresh recency for simple LRU behavior.
  thumbCache.delete(key);
  thumbCache.set(key, hit);
  return hit;
}

function thumbPut(key, buf) {
  if (thumbCache.has(key)) thumbCache.delete(key);
  while (thumbCache.size >= THUMB_CACHE_MAX) {
    const oldest = thumbCache.keys().next().value;
    if (oldest === undefined) break;
    thumbCache.delete(oldest);
  }
  thumbCache.set(key, buf);
}

function thumbFindNearest(url, targetSec, maxDeltaSec = 90) {
  let best = null;
  for (const [key, buf] of thumbCache.entries()) {
    const sep = key.lastIndexOf('|');
    if (sep <= 0) continue;
    if (key.slice(0, sep) !== url) continue;
    const sec = Number(key.slice(sep + 1));
    if (!Number.isFinite(sec)) continue;
    const diff = Math.abs(sec - targetSec);
    if (diff <= maxDeltaSec && (!best || diff < best.diff)) {
      best = { sec, diff, buf };
    }
  }
  return best;
}

async function acquireThumbSlot(priority) {
  if (thumbActive < THUMB_WORKERS) {
    thumbActive++;
    return;
  }
  await new Promise((resolve) => {
    const waiter = { priority, resolve };
    thumbWaiters.push(waiter);
    thumbWaiters.sort((a, b) => b.priority - a.priority);
  });
}

function releaseThumbSlot() {
  const next = thumbWaiters.shift();
  if (next) {
    // Keep higher-priority interactive waits at the front.
    next.resolve();
  } else {
    thumbActive = Math.max(0, thumbActive - 1);
  }
}

function buildThumbArgs(targetUrl, sec, fast) {
  const base = ['-hide_banner', '-loglevel', 'error', '-user_agent', BROWSER_UA];
  if (!fast) {
    return [
      ...base,
      '-ss',
      String(sec),
      '-i',
      targetUrl,
      '-an',
      '-sn',
      '-dn',
      '-frames:v',
      '1',
      '-vf',
      'scale=320:-2:flags=fast_bilinear',
      '-q:v',
      '6',
      '-f',
      'image2pipe',
      '-vcodec',
      'mjpeg',
      'pipe:1',
    ];
  }
  return [
    ...base,
    '-probesize',
    '65536',
    '-analyzeduration',
    '500000',
    '-noaccurate_seek',
    '-ss',
    String(sec),
    '-skip_frame',
    'nokey',
    '-i',
    targetUrl,
    '-an',
    '-sn',
    '-dn',
    '-frames:v',
    '1',
    '-vf',
    'scale=320:-2:flags=fast_bilinear',
    '-q:v',
    '6',
    '-f',
    'image2pipe',
    '-vcodec',
    'mjpeg',
    'pipe:1',
  ];
}

function spawnThumbProcess(targetUrl, sec, fast, timeoutMs) {
  return new Promise((resolve) => {
    let ff;
    try {
      ff = spawn('ffmpeg', buildThumbArgs(targetUrl, sec, fast), {
        stdio: ['ignore', 'pipe', 'ignore'],
      });
    } catch {
      resolve(null);
      return;
    }
    const chunks = [];
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(value);
    };
    const timer = setTimeout(() => {
      killChild(ff);
      finish(null);
    }, timeoutMs);
    ff.stdout.on('data', (c) => chunks.push(c));
    ff.on('close', (code) => {
      const buf = code === 0 ? Buffer.concat(chunks) : Buffer.alloc(0);
      finish(buf.length > 100 ? buf : null);
    });
    ff.on('error', () => finish(null));
  });
}

async function extractThumbBuffer(targetUrl, sec) {
  const fast = await spawnThumbProcess(targetUrl, sec, true, 5000);
  if (fast) return fast;
  return spawnThumbProcess(targetUrl, sec, false, 7000);
}

async function getOrExtractThumb(targetUrl, sec, priority) {
  const key = `${targetUrl}|${sec}`;
  const cached = thumbGet(key);
  if (cached) return cached;
  let job = thumbInflight.get(key);
  if (!job) {
    job = (async () => {
      await acquireThumbSlot(priority);
      try {
        const again = thumbGet(key);
        if (again) return again;
        const buf = await extractThumbBuffer(targetUrl, sec);
        if (buf) thumbPut(key, buf);
        return buf;
      } finally {
        releaseThumbSlot();
      }
    })().finally(() => {
      thumbInflight.delete(key);
    });
    thumbInflight.set(key, job);
  }
  return job;
}

function buildPrewarmSchedule(durationSec, focusSec = 0) {
  const clamped = Math.max(30, Math.min(28800, Math.round(durationSec)));
  const focus = Math.max(0, Math.min(clamped, Math.round(focusSec || 0)));
  const buckets = new Set();
  // Dense focus window around current playback position (5s steps) for instant scrubbing.
  for (let t = Math.max(0, focus - 45); t <= Math.min(clamped - 2, focus + 60); t += 5) {
    buckets.add(t);
  }
  // Coarse coverage across the full timeline.
  const step = Math.max(20, Math.ceil(clamped / 36 / 5) * 5);
  for (let t = 5; t < clamped - 2; t += step) {
    buckets.add(Math.floor(t / 5) * 5);
  }
  return [...buckets].sort((a, b) => {
    const da = Math.abs(a - focus);
    const db = Math.abs(b - focus);
    return da - db || a - b;
  });
}

function pickPreferredAudioIdx(tracks, preferredLang) {
  if (!preferredLang || !Array.isArray(tracks) || tracks.length <= 1) return 0;
  const code = String(preferredLang).trim().toLowerCase();
  if (!code) return 0;
  const aliasMap = {
    en: ['en', 'eng', 'english'],
    es: ['es', 'spa', 'esp', 'spanish', 'lat', 'latino'],
    fr: ['fr', 'fra', 'fre', 'french', 'vff', 'vfq'],
    de: ['de', 'deu', 'ger', 'german', 'deutsch'],
    it: ['it', 'ita', 'italian'],
    pt: ['pt', 'por', 'pob', 'portuguese'],
    ja: ['ja', 'jpn', 'japanese'],
    ko: ['ko', 'kor', 'korean'],
    hi: ['hi', 'hin', 'hindi'],
    ru: ['ru', 'rus', 'russian'],
    pl: ['pl', 'pol', 'polish'],
    nl: ['nl', 'nld', 'dut', 'dutch'],
    tr: ['tr', 'tur', 'turkish'],
    ar: ['ar', 'ara', 'arabic'],
    zh: ['zh', 'zho', 'chi', 'chinese', 'cmn'],
    uk: ['uk', 'ukr', 'ukrainian'],
  };
  const aliases = Object.prototype.hasOwnProperty.call(aliasMap, code) ? aliasMap[code] : [code];
  const match = tracks.find((t) => {
    const hay = `${t.language || ''} ${t.title || ''}`.toLowerCase();
    return aliases.some((a) => {
      const escaped = String(a).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      return new RegExp(`\\b${escaped}\\b`, 'i').test(hay);
    });
  });
  return match ? match.audioIdx : 0;
}

function killChild(child) {
  if (!child || child.killed) return;
  try {
    child.kill('SIGKILL');
  } catch {
    try {
      child.kill('SIGTERM');
    } catch {
      // Already exited
    }
  }
}

function destroyHlsSession() {
  const sess = activeHlsSession;
  if (!sess) return;
  activeHlsSession = null;
  killChild(sess.child);
  setTimeout(() => {
    try {
      fs.rmSync(sess.dir, { recursive: true, force: true });
    } catch {
      // ignore
    }
  }, 250);
}

async function inspectMedia(targetUrl, timeoutMs = 10000) {
  const cached = probeCache.get(targetUrl);
  if (cached && Date.now() - cached.at < 10 * 60 * 1000) {
    return cached.info;
  }
  const { stdout } = await execFileAsync(
    'ffprobe',
    ['-v', 'quiet', '-user_agent', BROWSER_UA, '-print_format', 'json', '-show_format', '-show_streams', targetUrl],
    { timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024 },
  );
  const parsed = JSON.parse(stdout || '{}');
  const streams = Array.isArray(parsed.streams) ? parsed.streams : [];
  const durationSec = Number(parsed.format?.duration || 0) || 0;
  const videoStream = streams.find((s) => s.codec_type === 'video');

  let audioIdx = 0;
  const audioTracks = [];
  const subtitleTracks = [];

  for (const s of streams) {
    if (s.codec_type === 'audio') {
      audioTracks.push({
        index: s.index,
        audioIdx: audioIdx++,
        language: s.tags?.language || undefined,
        title: s.tags?.title || undefined,
        codec: s.codec_name || undefined,
        channels: s.channels || undefined,
      });
    } else if (s.codec_type === 'subtitle') {
      subtitleTracks.push({
        index: s.index,
        language: s.tags?.language || undefined,
        title: s.tags?.title || undefined,
        codec: s.codec_name || undefined,
      });
    }
  }

  const info = {
    ok: true,
    durationSec,
    videoCodec: videoStream?.codec_name ? String(videoStream.codec_name).toLowerCase() : undefined,
    pixFmt: videoStream?.pix_fmt ? String(videoStream.pix_fmt).toLowerCase() : undefined,
    audioTracks,
    subtitleTracks,
  };
  if (probeCache.size >= 80) {
    const oldest = probeCache.keys().next().value;
    if (oldest !== undefined) probeCache.delete(oldest);
  }
  probeCache.set(targetUrl, { at: Date.now(), info });
  return info;
}

const server = http.createServer(async (req, res) => {
  setCorsHeaders(req, res);

  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    sendJson(res, 405, { ok: false, error: 'Method not allowed' });
    return;
  }

  const reqUrl = new URL(req.url || '/', `http://${req.headers.host || '127.0.0.1'}`);

  if (reqUrl.pathname === '/health' || reqUrl.pathname === '/') {
    await hwEncoderReady;
    const [ffmpeg, ffprobe] = await Promise.all([
      checkBinary('ffmpeg'),
      checkBinary('ffprobe'),
    ]);
    sendJson(res, 200, {
      ok: ffmpeg.available,
      service: 'citadel-transmux',
      version: '2.0.0',
      ffmpeg: ffmpeg.available,
      ffprobe: ffprobe.available,
      hls: ffmpeg.available,
      thumbs: ffmpeg.available,
      prewarm: ffmpeg.available,
      hwEncoder,
      ffmpegVersion: ffmpeg.banner,
    });
    return;
  }

  if (reqUrl.pathname === '/probe') {
    const targetUrl = reqUrl.searchParams.get('url') || '';
    if (!targetUrl || !isSafeTargetUrl(targetUrl)) {
      sendJson(res, 400, { ok: false, error: 'Invalid or blocked target stream URL' });
      return;
    }
    try {
      const info = await inspectMedia(targetUrl, 12000);
      sendJson(res, 200, info);
    } catch (err) {
      sendJson(res, 502, {
        ok: false,
        error: err instanceof Error ? err.message : 'ffprobe inspection failed',
      });
    }
    return;
  }

  if (reqUrl.pathname === '/hls/stop') {
    destroyHlsSession();
    sendJson(res, 200, { ok: true });
    return;
  }

  if (reqUrl.pathname === '/hls/start') {
    const targetUrl = reqUrl.searchParams.get('url') || '';
    if (!targetUrl || !isSafeTargetUrl(targetUrl)) {
      sendJson(res, 400, { ok: false, error: 'Invalid or blocked target stream URL' });
      return;
    }

    await hwEncoderReady;
    hlsGeneration += 1;
    const myGen = hlsGeneration;
    destroyHlsSession();

    let probed = null;
    try {
      probed = await inspectMedia(targetUrl, 5000);
    } catch {
      probed = null;
    }

    if (myGen !== hlsGeneration) {
      sendJson(res, 409, { ok: false, error: 'Superseded by a newer stream request' });
      return;
    }

    const rawStart = Math.max(0, Number(reqUrl.searchParams.get('t') || 0) || 0);
    const durationSec = probed?.durationSec ?? 0;
    const effectiveStartSec = durationSec > 0 && rawStart >= durationSec - 2 ? 0 : rawStart;

    const requestedAudio = Math.max(0, Math.floor(Number(reqUrl.searchParams.get('audio') || 0) || 0));
    const explicitAudio = reqUrl.searchParams.get('explicitAudio') === '1';
    const preferredLang = reqUrl.searchParams.get('preferredLang') || '';
    const audioIdx =
      !explicitAudio && preferredLang && probed?.audioTracks?.length > 1
        ? pickPreferredAudioIdx(probed.audioTracks, preferredLang)
        : requestedAudio;
    const forceTranscode = reqUrl.searchParams.get('forceTranscode') === '1';
    const canCopyH264 =
      !forceTranscode &&
      probed?.videoCodec === 'h264' &&
      (!probed?.pixFmt || probed.pixFmt === 'yuv420p' || probed.pixFmt === 'yuvj420p');

    const encoder = canCopyH264 ? 'copy' : hwEncoder;
    const hasAudio = !probed || (probed.audioTracks && probed.audioTracks.length > 0);

    const sessionId = crypto.randomBytes(6).toString('hex');
    const sessionDir = path.join(hlsRootDir, sessionId);
    fs.mkdirSync(sessionDir, { recursive: true });
    const playlistPath = path.join(sessionDir, 'index.m3u8');
    const segmentPattern = path.join(sessionDir, 'seg_%05d.ts');

    const args = [
      '-hide_banner',
      '-loglevel',
      'error',
      '-user_agent',
      BROWSER_UA,
      '-reconnect',
      '1',
      '-reconnect_streamed',
      '1',
      '-reconnect_delay_max',
      '5',
      '-rw_timeout',
      '15000000',
      '-probesize',
      '2M',
      '-analyzeduration',
      '2000000',
      '-fflags',
      '+discardcorrupt',
    ];
    if (effectiveStartSec > 0) {
      args.push('-ss', String(effectiveStartSec));
    }
    args.push(
      '-i',
      targetUrl,
      '-map',
      '0:v:0',
      '-map',
      `0:a:${audioIdx}?`,
      ...(canCopyH264 ? ['-c:v', 'copy'] : buildHwEncodeArgs(hwEncoder)),
      ...(hasAudio
        ? ['-c:a', 'aac', '-ac', '2', '-b:a', '192k', '-af', 'aresample=async=1:first_pts=0']
        : ['-an']),
      '-avoid_negative_ts',
      'make_zero',
      '-max_muxing_queue_size',
      '4096',
      '-f',
      'hls',
      '-hls_time',
      '2',
      '-hls_list_size',
      '0',
      '-hls_playlist_type',
      'event',
      '-hls_flags',
      'independent_segments+temp_file',
      '-hls_segment_filename',
      segmentPattern,
      playlistPath,
    );

    const ff = spawn('ffmpeg', args, { stdio: ['ignore', 'ignore', 'pipe'] });
    const sess = {
      id: sessionId,
      dir: sessionDir,
      child: ff,
      stderrBuf: '',
      exited: false,
      exitCode: null,
    };
    activeHlsSession = sess;

    ff.stderr.on('data', (chunk) => {
      if (sess.stderrBuf.length < 2048) sess.stderrBuf += chunk.toString();
    });
    ff.on('close', (code) => {
      sess.exited = true;
      sess.exitCode = code;
    });
    ff.on('error', (err) => {
      sess.exited = true;
      sess.exitCode = -1;
      sess.stderrBuf = err.message;
    });

    const deadline = Date.now() + 16000;
    let ready = false;
    while (Date.now() < deadline) {
      if (!activeHlsSession || activeHlsSession.id !== sessionId) {
        sendJson(res, 409, { ok: false, error: 'Superseded by a newer stream request' });
        return;
      }
      if (fs.existsSync(playlistPath)) {
        try {
          const content = fs.readFileSync(playlistPath, 'utf8');
          const segMatch = content.match(/seg_\d+\.ts/);
          if (segMatch && fs.existsSync(path.join(sessionDir, segMatch[0]))) {
            ready = true;
            break;
          }
        } catch {
          // wait
        }
      }
      if (sess.exited) break;
      await new Promise((r) => setTimeout(r, 120));
    }

    if (!ready) {
      const errMsg =
        sess.stderrBuf.trim() ||
        (sess.exited
          ? `FFmpeg exited with code ${sess.exitCode ?? 1}`
          : 'Timed out waiting for initial HLS segment');
      if (activeHlsSession && activeHlsSession.id === sessionId) {
        destroyHlsSession();
      }
      sendJson(res, 502, { ok: false, error: errMsg });
      return;
    }

    const origin = `http://${req.headers.host || `127.0.0.1:${PORT}`}`;
    sendJson(res, 200, {
      ok: true,
      sessionId,
      playlistUrl: `${origin}/hls/${sessionId}/index.m3u8`,
      durationSec,
      effectiveStartSec,
      videoCodec: probed?.videoCodec,
      encoder,
      selectedAudioIdx: audioIdx,
      audioTracks: probed?.audioTracks ?? [],
    });
    return;
  }

  const hlsMatch = reqUrl.pathname.match(/^\/hls\/([a-f0-9]+)\/([a-zA-Z0-9._-]+)$/);
  if (hlsMatch) {
    const [, sessionId, fileName] = hlsMatch;
    const safePath = path.join(hlsRootDir, sessionId, fileName);
    if (!safePath.startsWith(hlsRootDir) || !fs.existsSync(safePath)) {
      sendJson(res, 404, { ok: false, error: 'HLS resource not found' });
      return;
    }
    if (fileName.endsWith('.m3u8')) {
      try {
        const txt = fs.readFileSync(safePath, 'utf8');
        res.writeHead(200, {
          'Content-Type': 'application/vnd.apple.mpegurl; charset=utf-8',
          'Cache-Control': 'no-store',
        });
        res.end(req.method === 'HEAD' ? undefined : txt);
      } catch {
        sendJson(res, 404, { ok: false, error: 'Playlist unavailable' });
      }
      return;
    }
    if (fileName.endsWith('.ts')) {
      const stat = fs.statSync(safePath);
      res.writeHead(200, {
        'Content-Type': 'video/mp2t',
        'Content-Length': String(stat.size),
        'Cache-Control': 'public, max-age=3600',
      });
      if (req.method === 'HEAD') {
        res.end();
        return;
      }
      fs.createReadStream(safePath).pipe(res);
      return;
    }
    sendJson(res, 404, { ok: false, error: 'Unsupported HLS file' });
    return;
  }

  if (reqUrl.pathname === '/thumbs/prewarm') {
    const targetUrl = reqUrl.searchParams.get('url') || '';
    const durationSec = Number(reqUrl.searchParams.get('duration') || 0) || 0;
    const focusSec = Number(reqUrl.searchParams.get('focus') || 0) || 0;
    if (!targetUrl || !isSafeTargetUrl(targetUrl)) {
      sendJson(res, 400, { ok: false, error: 'Invalid or blocked target stream URL' });
      return;
    }
    if (!Number.isFinite(durationSec) || durationSec < 30) {
      sendJson(res, 400, { ok: false, error: 'duration must be >= 30 seconds' });
      return;
    }
    const schedule = buildPrewarmSchedule(durationSec, focusSec);
    const myGen = ++thumbPrewarmGen;
    sendJson(res, 200, { ok: true, queued: schedule.length, focus: Math.round(focusSec) });

    void (async () => {
      for (const sec of schedule) {
        if (thumbPrewarmGen !== myGen) return;
        while (thumbInteractive > 0) {
          if (thumbPrewarmGen !== myGen) return;
          await new Promise((r) => setTimeout(r, 60));
        }
        if (thumbPrewarmGen !== myGen) return;
        const key = `${targetUrl}|${sec}`;
        if (thumbGet(key)) continue;
        await getOrExtractThumb(targetUrl, sec, 0);
      }
    })().catch(() => {});
    return;
  }

  if (reqUrl.pathname === '/thumb') {
    const targetUrl = reqUrl.searchParams.get('url') || '';
    if (!targetUrl || !isSafeTargetUrl(targetUrl)) {
      sendJson(res, 400, { ok: false, error: 'Invalid or blocked target stream URL' });
      return;
    }
    const rawSec = Math.max(0, Number(reqUrl.searchParams.get('t') || 0) || 0);
    const bucketSec = Math.max(0, Math.round(rawSec / 5) * 5);
    const allowNearest =
      reqUrl.searchParams.get('nearest') === '1' ||
      reqUrl.searchParams.get('nearest') === 'true';
    const key = `${targetUrl}|${bucketSec}`;

    const sendJpeg = (buf, exact, matchedSec) => {
      res.writeHead(200, {
        'Content-Type': 'image/jpeg',
        'Content-Length': String(buf.length),
        'Cache-Control': exact ? 'public, max-age=3600' : 'no-store',
        'X-Thumb-Exact': exact ? '1' : '0',
        'X-Thumb-Sec': String(matchedSec),
      });
      res.end(req.method === 'HEAD' ? undefined : buf);
    };

    const cachedBuf = thumbGet(key);
    if (cachedBuf) {
      sendJpeg(cachedBuf, true, bucketSec);
      return;
    }

    if (allowNearest) {
      const near = thumbFindNearest(targetUrl, bucketSec, 90);
      if (near) {
        sendJpeg(near.buf, false, near.sec);
      } else {
        sendJson(res, 404, { ok: false, error: 'No cached thumbnail near timestamp' });
      }
      return;
    }

    thumbInteractive++;
    try {
      // Re-check cache / share any in-flight work before spawning FFmpeg.
      const jpg = await getOrExtractThumb(targetUrl, bucketSec, 1);
      if (!jpg) {
        sendJson(res, 404, { ok: false, error: 'Thumbnail unavailable' });
        return;
      }
      sendJpeg(jpg, true, bucketSec);
    } finally {
      thumbInteractive = Math.max(0, thumbInteractive - 1);
    }
    return;
  }

  if (reqUrl.pathname === '/play') {
    const targetUrl = reqUrl.searchParams.get('url') || '';
    if (!targetUrl || !isSafeTargetUrl(targetUrl)) {
      sendJson(res, 400, { ok: false, error: 'Invalid or blocked target stream URL' });
      return;
    }

    const startSec = Math.max(0, Number(reqUrl.searchParams.get('t') || 0) || 0);
    const audioIdx = Math.max(0, Math.floor(Number(reqUrl.searchParams.get('audio') || 0) || 0));
    const vcodec = reqUrl.searchParams.get('vcodec') === 'h264' ? 'h264' : 'copy';
    const tagHevc = reqUrl.searchParams.get('hevc') === '1' && vcodec === 'copy';

    const args = [
      '-hide_banner',
      '-loglevel',
      'error',
      '-user_agent',
      BROWSER_UA,
      '-reconnect',
      '1',
      '-reconnect_streamed',
      '1',
      '-reconnect_delay_max',
      '5',
      '-rw_timeout',
      '15000000',
      '-probesize',
      '2M',
      '-analyzeduration',
      '2000000',
      '-fflags',
      '+discardcorrupt',
    ];
    if (startSec > 0) {
      args.push('-ss', String(startSec));
    }
    args.push(
      '-i',
      targetUrl,
      '-map',
      '0:v:0',
      '-map',
      `0:a:${audioIdx}?`,
      ...(vcodec === 'h264'
        ? buildHwEncodeArgs(hwEncoder)
        : ['-c:v', 'copy', '-video_track_timescale', '90000', ...(tagHevc ? ['-tag:v', 'hvc1'] : [])]),
      '-c:a',
      'aac',
      '-ac',
      '2',
      '-b:a',
      '192k',
      '-avoid_negative_ts',
      'make_zero',
      '-max_muxing_queue_size',
      '4096',
      '-movflags',
      'frag_keyframe+empty_moov+default_base_moof',
      '-f',
      'mp4',
      'pipe:1',
    );

    const ff = spawn('ffmpeg', args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let headersSent = false;
    let stderrBuf = '';

    ff.stderr.on('data', (chunk) => {
      if (stderrBuf.length < 2048) stderrBuf += chunk.toString();
    });

    ff.stdout.once('data', (firstChunk) => {
      headersSent = true;
      res.writeHead(200, {
        'Content-Type': 'video/mp4',
        'Cache-Control': 'no-store',
        'Accept-Ranges': 'none',
      });
      res.write(firstChunk);
      ff.stdout.pipe(res);
    });

    ff.on('error', (err) => {
      if (!headersSent && !res.writableEnded) {
        sendJson(res, 502, { ok: false, error: err.message });
      } else if (!res.writableEnded) {
        res.end();
      }
    });

    ff.on('close', (code) => {
      if (!headersSent && !res.writableEnded) {
        sendJson(res, 502, {
          ok: false,
          error: stderrBuf.trim() || `ffmpeg exited with code ${code}`,
        });
      } else if (!res.writableEnded) {
        res.end();
      }
    });

    const cleanup = () => killChild(ff);
    req.on('close', cleanup);
    res.on('close', cleanup);
    return;
  }

  sendJson(res, 404, { ok: false, error: 'Not found' });
});

server.listen(PORT, HOST, () => {
  console.log(`[citadel-transmux] Listening on http://${HOST}:${PORT} (HLS + NVENC + Thumbnails)`);
  if (HOST !== '127.0.0.1' && HOST !== 'localhost' && HOST !== '::1') {
    console.warn(
      '[citadel-transmux] WARNING: bound to a non-loopback interface. Use firewall rules and an authenticated HTTPS reverse proxy before exposing this service remotely.',
    );
  }
});
