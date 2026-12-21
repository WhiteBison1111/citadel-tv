const { contextBridge, ipcRenderer } = require('electron');

const arg = process.argv.find((a) => a.startsWith('--citadel-transmux-url='));
const transmuxUrl = arg ? arg.slice('--citadel-transmux-url='.length) : '';
const mpvAvailable = process.argv.includes('--citadel-mpv-available=1');

contextBridge.exposeInMainWorld('__CITADEL_DESKTOP__', {
  isDesktop: true,
  version: '2.0.0',
  transmuxUrl,
  platform: process.platform,
  mpv: {
    available: mpvAvailable,
    play: (opts) => ipcRenderer.invoke('citadel-mpv:play', opts),
    stop: () => ipcRenderer.invoke('citadel-mpv:stop'),
    getStatus: () => ipcRenderer.invoke('citadel-mpv:status'),
    captureFrame: () => ipcRenderer.invoke('citadel-mpv:capture'),
  },
});
