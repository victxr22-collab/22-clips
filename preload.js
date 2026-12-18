// Bridge between the editor page and the desktop side (kept tiny on purpose).
const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('native', {
  // Real path of a file the user picked or dropped (empty if unknown).
  pathFor: file => { try { return webUtils.getPathForFile(file) || ''; } catch { return ''; } },
  // Mono 16 kHz audio as Float32 samples, read with FFmpeg (works for any size/format).
  extractAudio: (path, onProgress) => {
    const h = (_e, sec) => onProgress && onProgress(sec);
    ipcRenderer.on('extract-progress', h);
    return ipcRenderer.invoke('extract-audio', path).finally(() => ipcRenderer.removeListener('extract-progress', h));
  },
  // Clipper data (loudness and sharpness every 10 ms) without loading the whole soundtrack.
  audioFeatures: (path, onProgress) => {
    const h = (_e, sec) => onProgress && onProgress(sec);
    ipcRenderer.on('extract-progress', h);
    return ipcRenderer.invoke('audio-features', path).finally(() => ipcRenderer.removeListener('extract-progress', h));
  },
  // Which video/audio codecs a file uses, so the editor knows if it can play it.
  probe: path => ipcRenderer.invoke('probe-media', path),
  // Convert a file the editor can't play into a normal MP4; resolves with its id (clips://media/<id>).
  convert: (path, mode, onProgress) => {
    const h = (_e, sec) => onProgress && onProgress(sec);
    ipcRenderer.on('convert-progress', h);
    return ipcRenderer.invoke('convert-media', path, mode).finally(() => ipcRenderer.removeListener('convert-progress', h));
  },
  cancelConvert: () => ipcRenderer.invoke('convert-cancel')
});
