// Bridge between the editor page and the desktop side (kept tiny on purpose).
const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('native', {
  // Fast export: FFmpeg renders the edit (see main.js).
  exportJob: () => ipcRenderer.invoke('export-job'),
  exportFile: (id, name, data) => ipcRenderer.invoke('export-file', id, name, data),
  mediaFile: (name, data) => ipcRenderer.invoke('media-file', name, data),
  exportRun: (id, job, onProgress) => {
    const h = (_e, f) => onProgress && onProgress(f); ipcRenderer.on('export-progress', h);   // f: 0 to 1
    return ipcRenderer.invoke('export-run', id, job).finally(() => ipcRenderer.removeListener('export-progress', h));
  },
  exportInfo: () => ipcRenderer.invoke('export-info'),
  exportDone: id => ipcRenderer.send('export-done', id),
  exportCancel: () => ipcRenderer.invoke('export-cancel'),
  // Projects (.22clips files), autosave, and the File menu.
  projectOpen: p => ipcRenderer.invoke('project-open', p || null),
  recentList: () => ipcRenderer.invoke('recent-list'),
  // Series templates (Home screen).
  templateList: () => ipcRenderer.invoke('template-list'),
  templateSave: (id, json) => ipcRenderer.invoke('template-save', id || null, json),
  templateOpen: id => ipcRenderer.invoke('template-open', id),
  templateRename: (id, name) => ipcRenderer.invoke('template-rename', id, name),
  templateDelete: id => ipcRenderer.invoke('template-delete', id),
  projectSave: (json, p, saveAs, name) => ipcRenderer.invoke('project-save', json, p || null, !!saveAs, name),
  locateMedia: name => ipcRenderer.invoke('locate-media', name),
  autosaveWrite: json => ipcRenderer.invoke('autosave-write', json),
  autosaveRead: () => ipcRenderer.invoke('autosave-read'),
  autosaveClear: () => ipcRenderer.invoke('autosave-clear'),
  // Your own Twitch clips (see app/twitch.js). The sign-in stays on the desktop side.
  twitch: {
    start: () => ipcRenderer.invoke('twitch', 'start'),
    wait: () => ipcRenderer.invoke('twitch', 'wait'),
    cancel: () => ipcRenderer.invoke('twitch', 'cancel'),
    check: () => ipcRenderer.invoke('twitch', 'check'),
    clips: o => ipcRenderer.invoke('twitch', 'clips', o),
    logout: () => ipcRenderer.invoke('twitch', 'logout'),
    download: (clip, onProgress) => {
      const h = (_e, p) => onProgress && onProgress(p); ipcRenderer.on('twitch-progress', h);
      return ipcRenderer.invoke('twitch', 'download', { id: clip.id, title: clip.title }).finally(() => ipcRenderer.removeListener('twitch-progress', h));
    },
    stopDownload: () => ipcRenderer.invoke('twitch', 'stopDownload')
  },
  onMenu: cb => ipcRenderer.on('menu', (_e, m) => cb(m)),
  // Opens a social network's upload page in the browser; shows the exported video in its folder.
  openSocial: key => ipcRenderer.invoke('open-social', key),
  showExport: () => ipcRenderer.invoke('show-export'),
  exportDirGet: () => ipcRenderer.invoke('export-dir-get'),
  exportDirPick: () => ipcRenderer.invoke('export-dir-pick'),
  exportDirReset: () => ipcRenderer.invoke('export-dir-reset'),
  onExportDir: cb => { ipcRenderer.removeAllListeners('export-dir'); ipcRenderer.on('export-dir', (_e, d) => cb(d)); },
  copyText: t => ipcRenderer.invoke('copy-text', String(t).slice(0, 5000)),
  // Real path of a file the user picked or dropped (empty if unknown).
  pathFor: file => { if (file && typeof file.localPath === 'string') return file.localPath; try { return webUtils.getPathForFile(file) || ''; } catch { return ''; } },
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
  // Loudest sample every 10 ms, for the timeline waveform.
  audioPeaks: path => ipcRenderer.invoke('audio-peaks', path),
  // Which video/audio codecs a file uses, so the editor knows if it can play it.
  probe: path => ipcRenderer.invoke('probe-media', path),
  // Convert a file the editor can't play into a normal MP4; resolves with its id (clips://media/<id>).
  convert: (path, mode, onProgress) => {
    const h = (_e, sec) => onProgress && onProgress(sec);
    ipcRenderer.on('convert-progress', h);
    return ipcRenderer.invoke('convert-media', path, mode).finally(() => ipcRenderer.removeListener('convert-progress', h));
  },
  // A slow-motion or sped-up copy of part of a video.
  speedCopy: (path, from, to, k, onProgress) => {
    const h = (_e, sec) => onProgress && onProgress(sec); ipcRenderer.on('convert-progress', h);
    return ipcRenderer.invoke('speed-copy', path, from, to, k).finally(() => ipcRenderer.removeListener('convert-progress', h));
  },
  // Saves a voiceover recording (WAV) and gives back the file.
  voiceSave: (name, data) => ipcRenderer.invoke('voice-save', name, data),
  cancelConvert: () => ipcRenderer.invoke('convert-cancel'),
  // Small grayscale frames of a short clip (teaching the home run graphic).
  exampleFrames: path => ipcRenderer.invoke('example-frames', path),
  framesAt: (path, start, seconds) => ipcRenderer.invoke('frames-at', path, start, seconds),
  // Pictures from a video (a JPEG, whole or cropped), and how long it is.
  frameJpg: (path, t, crop, width) => ipcRenderer.invoke('frame-jpg', path, t, crop, width),
  videoLength: path => ipcRenderer.invoke('video-length', path),
  // The score bug: one cropped picture, and the score changes through a whole video.
  scoreFrame: (path, t, crop, size) => ipcRenderer.invoke('score-frame', path, t, crop, size),
  scanScore: (path, prof, onProgress) => {
    const h = (_e, t) => onProgress && onProgress(t); ipcRenderer.on('scan-progress', h);
    return ipcRenderer.invoke('scan-score', path, prof).finally(() => ipcRenderer.removeListener('scan-progress', h));
  },
  // How much each moment of a video looks like the learned graphic.
  scanGraphic: (path, proxyId, profile, onProgress) => {
    const h = (_e, sec) => onProgress && onProgress(sec);
    ipcRenderer.on('scan-progress', h);
    return ipcRenderer.invoke('scan-graphic', path, proxyId, profile).finally(() => ipcRenderer.removeListener('scan-progress', h));
  },
  // Low-res preview copy for smooth scrubbing (runs in the background).
  makeProxy: (path, onProgress) => {
    const h = (_e, sec) => onProgress && onProgress(sec);
    ipcRenderer.on('proxy-progress', h);
    return ipcRenderer.invoke('convert-media', path, 'proxy').finally(() => ipcRenderer.removeListener('proxy-progress', h));
  }
});
