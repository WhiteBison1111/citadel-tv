const http = require('node:http');
const net = require('node:net');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFile, spawn } = require('node:child_process');
const { promisify } = require('node:util');
const { Readable } = require('node:stream');
const ffmpegStatic = require('ffmpeg-static');
const ffprobeStatic = require('ffprobe-static');

const execFileAsync = promisify(execFile);

const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

function resolveUnpacked(binPath) {
  if (!binPath) return '';
  return String(binPath).replace(/app\.asar([\\/])/i, 'app.asar.unpacked$1');
}

function setCorsHeaders(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Range, Content-Type, Accept, *');
  res.setHeader('Access-Control-Expose-Headers', 'Content-Length, Content-Range, Accept-Ranges, Content-Type');
  res.setHeader('Access-Control-Allow-Private-Network', 'true');
}

function sendJson(res, status, data) {
  setCorsHeaders(res);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(data));
}

function isPrivateIp(host) {
  const clean = host.replace(/^\[|\]$/g, '').toLowerCase();
  if (
    clean === 'localhost' ||
    clean === '::1' ||
    clean.endsWith('.local') ||
    clean.endsWith('.internal') ||
    clean.endsWith('.localhost')
  ) {
    return true;
  }
  if (net.isIPv4(clean)) {
    const parts = clean.split('.').map(Number);
    if (parts[0] === 127 || parts[0] === 10 || parts[0] === 0) return true;
    if (parts[0] === 169 && parts[1] === 254) return true;
    if (parts[0] === 192 && parts[1] === 168) return true;
    if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
    if (parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127) return true;
  }
  return false;
}

function isSafeTargetUrl(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    if (isPrivateIp(parsed.hostname)) return false;
    return true;
  } catch {
    return false;
  }
}

function listenOnLoopback(server, port) {
  return new Promise((resolve, reject) => {
    const onError = (err) => {
      server.removeListener('listening', onListening);
      reject(err);
    };
    const onListening = () => {
      server.removeListener('error', onError);
      const addr = server.address();
      resolve(typeof addr === 'object' && addr ? addr.port : port);
    };
    server.once('error', onError);
    server.once('listening', onListening);
    server.listen(port, '127.0.0.1');
  });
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

async function detectHardwareEncoder(ffmpegPath) {
  if (!ffmpegPath || !fs.existsSync(ffmpegPath)) return 'libx264';
  const candidates = [
    { name: 'h264_nvenc', args: ['-c:v', 'h264_nvenc', '-preset', 'p1', '-pix_fmt', 'yuv420p'] },
    { name: 'h264_qsv', args: ['-c:v', 'h264_qsv', '-preset', 'veryfast', '-pix_fmt', 'yuv420p'] },
    { name: 'h264_amf', args: ['-c:v', 'h264_amf', '-quality', 'speed', '-pix_fmt', 'yuv420p'] },
  ];
  for (const cand of candidates) {
    try {
      await execFileAsync(
        ffmpegPath,
        ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=black:s=256x144:d=0.1', '-frames:v', '1', ...cand.args, '-f', 'null', '-'],
        { timeout: 4000, windowsHide: true },
      );
      return cand.name;
    } catch {
      // Try next encoder
    }
  }
  return 'libx264';
}

async function startEmbeddedTransmux(preferredPort = 11471) {
  const ffmpegPath = resolveUnpacked(ffmpegStatic);
  const ffprobePath = resolveUnpacked(ffprobeStatic && ffprobeStatic.path);
  const activeChildren = new Set();
  const probeCache = new Map();
  const thumbCache = new Map();
  const thumbInflight = new Map();
  const hlsRootDir = path.join(os.tmpdir(), 'citadel-hls');

  try {
    fs.rmSync(hlsRootDir, { recursive: true, force: true });
    fs.mkdirSync(hlsRootDir, { recursive: true });
  } catch {
    // ignore temp init errors
  }

  let hwEncoder = 'libx264';
  const hwEncoderReady = detectHardwareEncoder(ffmpegPath)
    .then((enc) => {
      hwEncoder = enc;
      return enc;
    })
    .catch(() => 'libx264');

  let activeHlsSession = null;
  let activeThumbChild = null;
  let hlsGeneration = 0;

  const pickPreferredAudioIdx = (tracks, preferredLang) => {
    if (!preferredLang || !Array.isArray(tracks) || tracks.length <= 1) return 0;
    const code = String(preferredLang).trim().toLowerCase();
    if (!code) return 0;
    const aliases = {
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
    }[code] || [code];
    const match = tracks.find((t) => {
      const hay = `${t.language || ''} ${t.title || ''}`.toLowerCase();
      return aliases.some((a) => new RegExp(`\\b${a}\\b`, 'i').test(hay));
    });
    return match ? match.audioIdx : 0;
  };

  const killChild = (child) => {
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
  };

  const destroyHlsSession = () => {
    const sess = activeHlsSession;
    if (!sess) return;
    activeHlsSession = null;
    killChild(sess.child);
    activeChildren.delete(sess.child);
    setTimeout(() => {
      try {
        fs.rmSync(sess.dir, { recursive: true, force: true });
      } catch {
        // ignore cleanup error
      }
    }, 250);
  };

  async function inspectMedia(targetUrl, timeoutMs = 10000) {
    const cached = probeCache.get(targetUrl);
    if (cached && Date.now() - cached.at < 10 * 60 * 1000) {
      return cached.info;
    }
    if (!ffprobePath || !fs.existsSync(ffprobePath)) {
      throw new Error('Bundled ffprobe binary unavailable');
    }
    const { stdout } = await execFileAsync(
      ffprobePath,
      ['-v', 'quiet', '-user_agent', BROWSER_UA, '-print_format', 'json', '-show_format', '-show_streams', targetUrl],
      { timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024, windowsHide: true },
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

  let actualPort = preferredPort;

  const server = http.createServer(async (req, res) => {
    setCorsHeaders(res);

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
      const hasFfmpeg = Boolean(ffmpegPath && fs.existsSync(ffmpegPath));
      const hasFfprobe = Boolean(ffprobePath && fs.existsSync(ffprobePath));
      sendJson(res, 200, {
        ok: hasFfmpeg,
        service: 'citadel-transmux',
        version: '2.0.0',
        embedded: true,
        ffmpeg: hasFfmpeg,
        ffprobe: hasFfprobe,
        hls: hasFfmpeg,
        thumbs: hasFfmpeg,
        hwEncoder,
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
      if (!ffmpegPath || !fs.existsSync(ffmpegPath)) {
        sendJson(res, 500, { ok: false, error: 'Bundled ffmpeg binary unavailable' });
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
      const effectiveStartSec =
        durationSec > 0 && rawStart >= durationSec - 2 ? 0 : rawStart;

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

      const ff = spawn(ffmpegPath, args, { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true });
      activeChildren.add(ff);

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
        activeChildren.delete(ff);
        sess.exited = true;
        sess.exitCode = code;
      });
      ff.on('error', (err) => {
        activeChildren.delete(ff);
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
            // keep polling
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

      const origin = req.headers.host
        ? `http://${req.headers.host}`
        : `http://127.0.0.1:${actualPort}`;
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
      setCorsHeaders(res);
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

    if (reqUrl.pathname === '/thumb') {
      const targetUrl = reqUrl.searchParams.get('url') || '';
      if (!targetUrl || !isSafeTargetUrl(targetUrl)) {
        sendJson(res, 400, { ok: false, error: 'Invalid or blocked target stream URL' });
        return;
      }
      if (!ffmpegPath || !fs.existsSync(ffmpegPath)) {
        sendJson(res, 500, { ok: false, error: 'Bundled ffmpeg binary unavailable' });
        return;
      }
      const rawSec = Math.max(0, Number(reqUrl.searchParams.get('t') || 0) || 0);
      const bucketSec = Math.max(0, Math.round(rawSec / 5) * 5);
      const key = `${targetUrl}|${bucketSec}`;
      const cachedBuf = thumbCache.get(key);
      if (cachedBuf) {
        setCorsHeaders(res);
        res.writeHead(200, {
          'Content-Type': 'image/jpeg',
          'Content-Length': String(cachedBuf.length),
          'Cache-Control': 'public, max-age=3600',
        });
        res.end(req.method === 'HEAD' ? undefined : cachedBuf);
        return;
      }

      if (activeThumbChild) {
        killChild(activeThumbChild);
        activeThumbChild = null;
      }

      let job = thumbInflight.get(key);
      if (!job) {
        job = new Promise((resolve) => {
          const ff = spawn(
            ffmpegPath,
            [
              '-hide_banner',
              '-loglevel',
              'error',
              '-user_agent',
              BROWSER_UA,
              '-ss',
              String(bucketSec),
              '-i',
              targetUrl,
              '-frames:v',
              '1',
              '-vf',
              'scale=320:-2',
              '-q:v',
              '6',
              '-f',
              'image2',
              '-vcodec',
              'mjpeg',
              'pipe:1',
            ],
            { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true },
          );
          activeThumbChild = ff;
          const chunks = [];
          const timeout = setTimeout(() => {
            killChild(ff);
            resolve(null);
          }, 8000);

          ff.stdout.on('data', (c) => chunks.push(c));
          ff.on('close', (code) => {
            clearTimeout(timeout);
            if (activeThumbChild === ff) activeThumbChild = null;
            const buf = code === 0 ? Buffer.concat(chunks) : Buffer.alloc(0);
            if (buf.length > 100) {
              if (thumbCache.size >= 80) {
                const oldest = thumbCache.keys().next().value;
                if (oldest !== undefined) thumbCache.delete(oldest);
              }
              thumbCache.set(key, buf);
              resolve(buf);
            } else {
              resolve(null);
            }
          });
          ff.on('error', () => {
            clearTimeout(timeout);
            if (activeThumbChild === ff) activeThumbChild = null;
            resolve(null);
          });
        }).finally(() => {
          thumbInflight.delete(key);
        });
        thumbInflight.set(key, job);
      }

      const jpg = await job;
      if (!jpg) {
        sendJson(res, 404, { ok: false, error: 'Thumbnail unavailable' });
        return;
      }
      setCorsHeaders(res);
      res.writeHead(200, {
        'Content-Type': 'image/jpeg',
        'Content-Length': String(jpg.length),
        'Cache-Control': 'public, max-age=3600',
      });
      res.end(req.method === 'HEAD' ? undefined : jpg);
      return;
    }

    if (reqUrl.pathname === '/direct') {
      const targetUrl = reqUrl.searchParams.get('url') || '';
      if (!targetUrl || !isSafeTargetUrl(targetUrl)) {
        sendJson(res, 400, { ok: false, error: 'Invalid or blocked target URL' });
        return;
      }

      const upstreamHeaders = { 'User-Agent': BROWSER_UA };
      if (req.headers.range) upstreamHeaders.Range = req.headers.range;

      try {
        const upstream = await fetch(targetUrl, {
          method: req.method === 'HEAD' ? 'HEAD' : 'GET',
          headers: upstreamHeaders,
          redirect: 'follow',
        });

        if (!isSafeTargetUrl(upstream.url || targetUrl)) {
          sendJson(res, 403, { ok: false, error: 'Redirect target blocked' });
          return;
        }

        setCorsHeaders(res);
        const headersOut = {
          'Content-Type': upstream.headers.get('content-type') || 'application/octet-stream',
        };
        for (const h of ['content-length', 'content-range', 'accept-ranges', 'cache-control']) {
          const val = upstream.headers.get(h);
          if (val) headersOut[h] = val;
        }
        res.writeHead(upstream.status, headersOut);

        if (req.method === 'HEAD' || !upstream.body) {
          res.end();
          return;
        }

        const nodeStream = Readable.fromWeb(upstream.body);
        nodeStream.pipe(res);
        const abortStream = () => {
          nodeStream.destroy();
        };
        req.on('close', abortStream);
      } catch (err) {
        if (!res.headersSent) {
          sendJson(res, 502, {
            ok: false,
            error: err instanceof Error ? err.message : 'Direct passthrough failed',
          });
        } else if (!res.writableEnded) {
          res.end();
        }
      }
      return;
    }

    if (reqUrl.pathname === '/play') {
      const targetUrl = reqUrl.searchParams.get('url') || '';
      if (!targetUrl || !isSafeTargetUrl(targetUrl)) {
        sendJson(res, 400, { ok: false, error: 'Invalid or blocked target stream URL' });
        return;
      }
      if (!ffmpegPath || !fs.existsSync(ffmpegPath)) {
        sendJson(res, 500, { ok: false, error: 'Bundled ffmpeg binary unavailable' });
        return;
      }

      const startSec = Math.max(0, Number(reqUrl.searchParams.get('t') || 0) || 0);
      const audioIdx = Math.max(0, Math.floor(Number(reqUrl.searchParams.get('audio') || 0) || 0));
      const vcodec = reqUrl.searchParams.get('vcodec') === 'h264' ? 'h264' : 'copy';
      let tagHevc = reqUrl.searchParams.get('hevc') === '1' && vcodec === 'copy';
      let probed = null;
      try {
        probed = await inspectMedia(targetUrl, 3000);
        if (vcodec === 'copy' && !tagHevc && (probed.videoCodec === 'hevc' || probed.videoCodec === 'h265')) {
          tagHevc = true;
        }
      } catch {
        probed = null;
      }

      const hasAudio = !probed || (probed.audioTracks && probed.audioTracks.length > 0);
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
        ...(hasAudio ? ['-c:a', 'aac', '-ac', '2', '-b:a', '192k'] : ['-an']),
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

      const ff = spawn(ffmpegPath, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
      activeChildren.add(ff);

      let headersSent = false;
      let stderrBuf = '';

      ff.stderr.on('data', (chunk) => {
        if (stderrBuf.length < 2048) stderrBuf += chunk.toString();
      });

      ff.stdout.once('data', (firstChunk) => {
        headersSent = true;
        setCorsHeaders(res);
        res.writeHead(200, {
          'Content-Type': 'video/mp4',
          'Cache-Control': 'no-store',
          'Accept-Ranges': 'none',
        });
        res.write(firstChunk);
        ff.stdout.pipe(res);
      });

      ff.on('error', (err) => {
        activeChildren.delete(ff);
        if (!headersSent && !res.writableEnded) {
          sendJson(res, 502, { ok: false, error: err.message });
        } else if (!res.writableEnded) {
          res.end();
        }
      });

      ff.on('close', (code) => {
        activeChildren.delete(ff);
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

  try {
    actualPort = await listenOnLoopback(server, preferredPort);
  } catch (err) {
    if (err && err.code === 'EADDRINUSE') {
      actualPort = await listenOnLoopback(server, 0);
    } else {
      throw err;
    }
  }

  return {
    port: actualPort,
    url: `http://127.0.0.1:${actualPort}`,
    close: async () => {
      destroyHlsSession();
      if (activeThumbChild) {
        killChild(activeThumbChild);
        activeThumbChild = null;
      }
      for (const child of activeChildren) {
        killChild(child);
      }
      activeChildren.clear();
      try {
        fs.rmSync(hlsRootDir, { recursive: true, force: true });
      } catch {
        // ignore cleanup error
      }
      await new Promise((resolve) => server.close(() => resolve()));
    },
  };
}

module.exports = { startEmbeddedTransmux };
