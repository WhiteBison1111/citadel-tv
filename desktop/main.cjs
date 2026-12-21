const { app, BrowserWindow, ipcMain, shell } = require('electron');
const path = require('node:path');
const { startEmbeddedTransmux } = require('./transmux.cjs');
const { createMpvController } = require('./mpvPlayer.cjs');

// Enable hardware GPU & HEVC video decoding on Windows/macOS
app.commandLine.appendSwitch('ignore-gpu-blocklist');
app.commandLine.appendSwitch('use-angle', 'd3d11');
app.commandLine.appendSwitch(
  'enable-features',
  'PlatformHEVCDecoderSupport,CanvasOopRasterization,MediaFoundationClearPlayback',
);
app.commandLine.appendSwitch('enable-gpu-rasterization');

const TARGET_URL = process.env.CITADEL_APP_URL || 'http://localhost:5173';

let mainWindow = null;
let transmuxHandle = null;
const mpvController = createMpvController();

function buildOfflineHtml(targetUrl, errorDesc) {
  const safeUrl = targetUrl.replace(/'/g, '%27');
  const safeDesc = String(errorDesc || 'Check your internet connection and try again.')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
  return `data:text/html;charset=utf-8,${encodeURIComponent(`<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>Citadel TV — Offline</title>
  <style>
    body { margin:0; min-height:100vh; display:flex; align-items:center; justify-content:center;
      background:#09090b; color:#f4f4f5; font-family:system-ui,-apple-system,sans-serif; }
    .card { max-width:420px; padding:32px; border-radius:20px; background:#18181b;
      border:1px solid rgba(255,255,255,0.12); text-align:center; }
    h1 { margin:0 0 10px; font-size:20px; }
    p { margin:0 0 20px; font-size:13px; color:#a1a1aa; line-height:1.5; }
    button { background:#fff; color:#09090b; border:none; border-radius:999px; padding:10px 22px;
      font-weight:700; font-size:13px; cursor:pointer; }
    button:hover { background:#e4e4e7; }
  </style>
</head>
<body>
  <div class="card">
    <h1>Unable to reach Citadel TV</h1>
    <p>${safeDesc}</p>
    <button onclick="location.href='${safeUrl}'">Retry</button>
  </div>
</body>
</html>`)}`;
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(async () => {
    transmuxHandle = await startEmbeddedTransmux(11471);

    ipcMain.handle('citadel-mpv:play', (_evt, opts) => mpvController.play(opts));
    ipcMain.handle('citadel-mpv:stop', () => mpvController.stop());
    ipcMain.handle('citadel-mpv:status', () => mpvController.getStatus());
    ipcMain.handle('citadel-mpv:capture', () => mpvController.captureFrame());

    mainWindow = new BrowserWindow({
      width: 1360,
      height: 860,
      minWidth: 960,
      minHeight: 600,
      backgroundColor: '#09090b',
      autoHideMenuBar: true,
      title: 'Citadel TV',
      icon: path.join(__dirname, 'icon.png'),
      webPreferences: {
        preload: path.join(__dirname, 'preload.cjs'),
        contextIsolation: true,
        nodeIntegration: false,
        additionalArguments: [
          `--citadel-transmux-url=${transmuxHandle.url}`,
          `--citadel-mpv-available=${mpvController.isAvailable() ? '1' : '0'}`,
        ],
      },
    });

    mainWindow.webContents.setWindowOpenHandler(({ url }) => {
      if (/^https?:\/\//i.test(url)) {
        void shell.openExternal(url);
      }
      return { action: 'deny' };
    });

    mainWindow.webContents.on(
      'did-fail-load',
      (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
        if (!isMainFrame || errorCode === -3) return;
        if (validatedURL && validatedURL.startsWith('data:')) return;
        void mainWindow.loadURL(buildOfflineHtml(TARGET_URL, errorDescription));
      },
    );

    await mainWindow.loadURL(TARGET_URL);

    mainWindow.on('closed', () => {
      mainWindow = null;
    });
  });

  app.on('before-quit', () => {
    mpvController.stop();
    if (transmuxHandle) {
      void transmuxHandle.close();
      transmuxHandle = null;
    }
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
      app.quit();
    }
  });
}
