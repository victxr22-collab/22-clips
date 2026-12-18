// 22-clips desktop app — wraps the editor (app/index.html) in its own window.
const { app, BrowserWindow, dialog, shell, Menu, Notification, ipcMain, protocol } = require('electron');
const crypto = require('crypto');
const { Readable } = require('stream');
const path = require('path');
const fs = require('fs');
const updater = require('./updater');
const { spawn } = require('child_process');

// FFmpeg ships inside the installed app; while developing, the system one is used.
const FFMPEG = app.isPackaged ? path.join(process.resourcesPath, 'ffmpeg.exe') : (process.env.FFMPEG_PATH || 'ffmpeg');

// Audio for captions and the clipper: mono, 16 kHz, 32-bit float. Streams the file,
// so even multi-GB recordings work (loading them whole is what caused the permission error).
ipcMain.handle('extract-audio', (e, file) => new Promise((resolve, reject) => {
  if (typeof file !== 'string' || !file || !fs.existsSync(file)) return reject(new Error('File not found: ' + file));
  const ff = spawn(FFMPEG, ['-nostdin', '-v', 'error', '-progress', 'pipe:2', '-nostats', '-i', file,
    '-map', 'a:0', '-vn', '-ac', '1', '-ar', '16000', '-f', 'f32le', 'pipe:1'], { windowsHide: true });
  const chunks = []; let err = '', lastSent = 0;
  ff.stdout.on('data', c => chunks.push(c));
  ff.stderr.on('data', d => {
    const s = d.toString(); err = (err + s).slice(-4000);
    const m = s.match(/out_time_us=(\d+)/g);
    if (m) { const sec = parseInt(m[m.length - 1].split('=')[1], 10) / 1e6; if (sec - lastSent > 1) { lastSent = sec; e.sender.send('extract-progress', sec); } }
  });
  ff.on('error', er => reject(new Error("Couldn't start FFmpeg: " + er.message)));
  ff.on('close', code => {
    const buf = Buffer.concat(chunks);
    if (code !== 0 && !buf.length) {
      const why = /matches no streams|does not contain any stream/i.test(err) ? 'This video has no sound track.' : (err.split('\n').filter(l => l && !/=/.test(l)).pop() || 'FFmpeg exit code ' + code);
      return reject(new Error(why));
    }
    // hand over a tight ArrayBuffer of floats
    resolve(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length - (buf.length % 4)));
  });
}));

// Loudness/sharpness every 10 ms for the clipper, computed while FFmpeg streams the audio,
// so even 8-hour Twitch VODs never need the whole soundtrack in memory.
ipcMain.handle('audio-features', (e, file) => new Promise((resolve, reject) => {
  if (typeof file !== 'string' || !file || !fs.existsSync(file)) return reject(new Error('File not found: ' + file));
  const ff = spawn(FFMPEG, ['-nostdin', '-v', 'error', '-progress', 'pipe:2', '-nostats', '-i', file,
    '-map', 'a:0', '-vn', '-ac', '1', '-ar', '16000', '-f', 'f32le', 'pipe:1'], { windowsHide: true });
  const H = 160; let cap = 1 << 16, n = 0;
  let rms = new Float32Array(cap), db = new Float32Array(cap), hf = new Float32Array(cap);
  let carry = Buffer.alloc(0), prev = 0, s = 0, h = 0, k = 0, err = '', lastSent = 0;
  ff.stdout.on('data', chunk => {
    const buf = carry.length ? Buffer.concat([carry, chunk]) : chunk, cnt = buf.length >> 2;
    for (let i = 0; i < cnt; i++) {
      const x = buf.readFloatLE(i * 4), d = x - prev; prev = x; s += x * x; h += d * d;
      if (++k === H) {
        if (n === cap) { cap *= 2; for (const nm of ['rms', 'db', 'hf']) { const a = new Float32Array(cap), o = { rms, db, hf }[nm]; a.set(o); if (nm === 'rms') rms = a; else if (nm === 'db') db = a; else hf = a; } }
        rms[n] = Math.sqrt(s / H); db[n] = 10 * Math.log10(s / H + 1e-10); hf[n] = h / H; n++; s = h = k = 0;
      }
    }
    carry = buf.subarray(cnt * 4);
  });
  ff.stderr.on('data', d => {
    const t = d.toString(); err = (err + t).slice(-4000);
    const m = t.match(/out_time_us=(\d+)/g);
    if (m) { const sec = parseInt(m[m.length - 1].split('=')[1], 10) / 1e6; if (sec - lastSent > 2) { lastSent = sec; e.sender.send('extract-progress', sec); } }
  });
  ff.on('error', er => reject(new Error("Couldn't start FFmpeg: " + er.message)));
  ff.on('close', code => {
    if (code !== 0 && !n) {
      const why = /matches no streams|does not contain any stream/i.test(err) ? 'This video has no sound track.' : (err.split('\n').filter(l => l && !/=/.test(l)).pop() || 'FFmpeg exit code ' + code);
      return reject(new Error(why));
    }
    resolve({ n, rms: rms.slice(0, n), db: db.slice(0, n), hf: hf.slice(0, n) });
  });
}));

// ---------- looking at the picture (home run graphics) ----------
const Match = require('./app/match.js');
// Runs FFmpeg to get small grayscale frames; calls onFrame(frame, time) for each, in order.
function grayFrames(src, { fps, keyOnly, maxSeconds }, onFrame, onProgress) {
  return new Promise((resolve, reject) => {
    const F = Match.FW * Match.FH;
    const vf = (fps ? `fps=${fps},` : '') + `scale=${Match.FW}:${Match.FH},format=gray,showinfo`;
    const args = ['-nostdin', '-hide_banner', '-nostats', ...(keyOnly ? ['-skip_frame', 'nokey'] : ['-hwaccel', 'auto']), '-i', src,
      ...(maxSeconds ? ['-t', String(maxSeconds)] : []), '-an', '-sn', '-vf', vf, '-fps_mode', 'passthrough', '-f', 'rawvideo', 'pipe:1'];
    const ff = spawn(FFMPEG, args, { windowsHide: true });
    const times = []; let tail = '', err = '', buf = Buffer.alloc(0), n = 0, lastP = 0;
    ff.stderr.on('data', d => {
      const t = tail + d.toString(), lines = t.split('\n'); tail = lines.pop();
      for (const l of lines) {
        const m = l.match(/\bn:\s*\d+.*?pts_time:\s*([-\d.]+)/);
        if (m) times.push(parseFloat(m[1])); else if (!/Parsed_showinfo|^\s*$/.test(l)) err = (err + l + '\n').slice(-3000);
      }
    });
    ff.stdout.on('data', c => {
      buf = buf.length ? Buffer.concat([buf, c]) : c;
      while (buf.length >= F) {
        const fr = new Uint8Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + F)); buf = buf.subarray(F);
        onFrame(fr, n); n++;
        const t = times[times.length - 1] || 0;
        if (onProgress && t - lastP > 5) { lastP = t; onProgress(t); }
      }
    });
    ff.on('error', er => reject(new Error("Couldn't start FFmpeg: " + er.message)));
    // frame i was shown at times[i] (read from FFmpeg's log once it's done, so the two can't get out of step)
    ff.on('close', code => n || code === 0 ? resolve(Array.from({ length: n }, (_, i) => times[i] ?? (times.length ? times[times.length - 1] : i / (fps || 3)))) : reject(new Error(err.split('\n').filter(Boolean).pop() || 'FFmpeg exit code ' + code)));
  });
}
// Frames of a short example clip, 2 per second, for teaching.
ipcMain.handle('example-frames', async (_e, file) => {
  if (typeof file !== 'string' || !fs.existsSync(file)) throw new Error('File not found');
  const frames = [];
  const times = await grayFrames(file, { fps: 2, maxSeconds: 180 }, f => frames.push(f));
  return { frames, times };
});
// Scores every sampled frame of a whole video against a learned graphic. Uses the smooth-preview
// copy when there is one (a full picture every 1/3 s, very fast to read), else the original at 3 per second.
ipcMain.handle('scan-graphic', async (e, file, proxyId, profile) => {
  let src = file, keyOnly = false;
  if (typeof proxyId === 'string' && /^[0-9a-f]{20}\.mp4$/.test(proxyId) && fs.existsSync(path.join(CACHE(), proxyId))) { src = path.join(CACHE(), proxyId); keyOnly = true; }
  if (typeof src !== 'string' || !fs.existsSync(src)) throw new Error('File not found');
  // One pass over the video scores it against every game's graphic at once.
  const profiles = Array.isArray(profile) ? profile : [profile], scores = profiles.map(() => []);
  const times = await grayFrames(src, { fps: keyOnly ? 0 : 3, keyOnly }, f => profiles.forEach((p, i) => scores[i].push(Match.frameScore(f, p))),
    t => e.sender.send('scan-progress', t));
  return { times: Float32Array.from(times), scores: scores.map(a => Float32Array.from(a)) };
});

// ---------- videos the editor can't play directly ----------
// Some formats (HEVC/H.265 from phones and GoPros, camcorder .MTS, AVI, WMV, AC-3 sound…) can't be
// played by the editor. Those are converted once to a normal MP4 kept in a cache folder, and served
// to the editor through clips://media/<id> (with seeking support).
const CACHE = () => path.join(app.getPath('userData'), 'converted');
protocol.registerSchemesAsPrivileged([{ scheme: 'clips', privileges: { standard: true, secure: true, stream: true, supportFetchAPI: true, corsEnabled: true } }]);

ipcMain.handle('probe-media', (_e, file) => new Promise(resolve => {
  if (typeof file !== 'string' || !fs.existsSync(file)) return resolve(null);
  const ff = spawn(FFMPEG, ['-hide_banner', '-nostdin', '-i', file], { windowsHide: true });
  let err = '';
  ff.stderr.on('data', d => { err += d; });
  ff.on('error', () => resolve(null));
  ff.on('close', () => {
    const v = err.match(/Stream #[^\n]*Video: (\w+)/), a = err.match(/Stream #[^\n]*Audio: (\w+)/), d = err.match(/Duration: (\d+):(\d+):([\d.]+)/);
    const pix = err.match(/Stream #[^\n]*Video: [^\n]*?(yuv\w+|p010\w*)/);
    resolve({ video: v ? v[1] : null, audio: a ? a[1] : null, pix: pix ? pix[1] : null,
      duration: d ? +d[1] * 3600 + +d[2] * 60 + +d[3] : 0, invalid: /Invalid data found/i.test(err) });
  });
}));

const SOCIALS = {
  tiktok: 'https://www.tiktok.com/tiktokstudio/upload',
  youtube: 'https://www.youtube.com/upload',
  instagram: 'https://www.instagram.com/',
  x: 'https://x.com/compose/post',
  facebook: 'https://www.facebook.com/reels/create'
};
let lastExport = '';
let converting = null, proxying = null;
ipcMain.handle('convert-media', (e, file, mode) => new Promise((resolve, reject) => {
  const isProxy = mode === 'proxy', channel = isProxy ? 'proxy-progress' : 'convert-progress';
  if (typeof file !== 'string' || !fs.existsSync(file)) return reject(new Error('File not found'));
  const st = fs.statSync(file), audioOnly = mode === 'audio-only';
  const id = crypto.createHash('sha1').update([file, st.size, st.mtimeMs, mode, 2].join('|')).digest('hex').slice(0, 20) + (audioOnly ? '.m4a' : '.mp4');
  const dir = CACHE(), out = path.join(dir, id);
  fs.mkdirSync(dir, { recursive: true });
  if (fs.existsSync(out)) { try { fs.utimesSync(out, new Date(), new Date()); } catch {} return resolve(id); } // converted before
  const part = out + '.part';
  const args = ['-nostdin', '-y', '-v', 'error', '-progress', 'pipe:2', '-nostats', ...(isProxy ? ['-hwaccel', 'auto'] : []), '-i', file];
  if (audioOnly) args.push('-map', '0:a:0', '-vn', '-c:a', 'aac', '-b:a', '192k');
  else {
    args.push('-map', '0:v:0', '-map', '0:a:0?');
    if (mode === 'remux') args.push('-c', 'copy', '-avoid_negative_ts', 'make_zero');
    else if (mode === 'audio') args.push('-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k');
    // Small preview copy for smooth scrubbing: 540p, a full picture every 10 frames, fast to decode.
    else if (isProxy) args.push('-c:v', 'libx264', '-preset', 'ultrafast', '-tune', 'fastdecode', '-crf', '27', '-g', '10', '-bf', '0', '-pix_fmt', 'yuv420p', '-fpsmax', '30',
      '-vf', "scale=w='min(960,iw)':h='min(540,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2",
      '-c:a', 'aac', '-b:a', '128k');
    else args.push('-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p',
      '-vf', "scale=w='min(1920,iw)':h='min(1920,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2",
      '-c:a', 'aac', '-b:a', '192k');
  }
  args.push('-movflags', '+faststart', '-f', audioOnly ? 'ipod' : 'mp4', part);
  const ff = spawn(FFMPEG, args, { windowsHide: true });
  if (isProxy) proxying = ff; else converting = ff;
  let err = '', last = 0;
  ff.stderr.on('data', d => {
    const s = d.toString(); err = (err + s).slice(-4000);
    const m = s.match(/out_time_us=(\d+)/g);
    if (m) { const sec = parseInt(m[m.length - 1].split('=')[1], 10) / 1e6; if (sec - last > 1) { last = sec; e.sender.send(channel, sec); } }
  });
  ff.on('error', er => reject(new Error("Couldn't start FFmpeg: " + er.message)));
  ff.on('close', code => {
    if (isProxy) proxying = null; else converting = null;
    if (code === 0) { fs.renameSync(part, out); return resolve(id); }
    try { fs.unlinkSync(part); } catch {}
    if (ff.killed) return reject(new Error('Cancelled'));
    reject(new Error(err.split('\n').filter(l => l && !/=/.test(l)).pop() || 'FFmpeg exit code ' + code));
  });
}));
ipcMain.handle('convert-cancel', () => { if (converting) converting.kill(); });
app.on('will-quit', () => { if (proxying) proxying.kill(); if (converting) converting.kill(); });

function serveConverted(req) {
  const id = decodeURIComponent(new URL(req.url).pathname.replace(/^\//, ''));
  if (!/^[0-9a-f]{20}\.(mp4|m4a)$/.test(id)) return new Response('Not found', { status: 404 });
  const file = path.join(CACHE(), id);
  if (!fs.existsSync(file)) return new Response('Not found', { status: 404 });
  const size = fs.statSync(file).size;
  const headers = { 'Content-Type': id.endsWith('.m4a') ? 'audio/mp4' : 'video/mp4', 'Accept-Ranges': 'bytes', 'Access-Control-Allow-Origin': '*' };
  const range = /bytes=(\d*)-(\d*)/.exec(req.headers.get('range') || '');
  if (range && (range[1] || range[2])) {
    let start = range[1] ? +range[1] : Math.max(0, size - +range[2]), end = range[1] && range[2] ? Math.min(+range[2], size - 1) : size - 1;
    if (start >= size) return new Response(null, { status: 416, headers: { ...headers, 'Content-Range': `bytes */${size}` } });
    return new Response(Readable.toWeb(fs.createReadStream(file, { start, end })), { status: 206,
      headers: { ...headers, 'Content-Range': `bytes ${start}-${end}/${size}`, 'Content-Length': String(end - start + 1) } });
  }
  return new Response(Readable.toWeb(fs.createReadStream(file)), { status: 200, headers: { ...headers, 'Content-Length': String(size) } });
}
// Converted copies are only needed while you edit; clear out ones older than two weeks.
function cleanCache() {
  try {
    for (const f of fs.readdirSync(CACHE())) {
      const p = path.join(CACHE(), f);
      if (f.endsWith('.part') || Date.now() - fs.statSync(p).mtimeMs > 14 * 864e5) fs.unlinkSync(p);
    }
  } catch {}
}

if (!app.requestSingleInstanceLock()) app.quit();

let win;
function uniquePath(dir, name) {
  const ext = path.extname(name), base = path.basename(name, ext);
  let p = path.join(dir, name), i = 2;
  while (fs.existsSync(p)) p = path.join(dir, `${base} (${i++})${ext}`);
  return p;
}

function createWindow() {
  win = new BrowserWindow({
    width: 1440, height: 900, minWidth: 1100, minHeight: 700,
    backgroundColor: '#111216',
    title: '22-clips',
    icon: path.join(__dirname, 'build', 'icon.ico'),
    show: false,
    webPreferences: { contextIsolation: true, sandbox: true, backgroundThrottling: false, preload: path.join(__dirname, 'preload.js') }
  });
  win.maximize();
  win.once('ready-to-show', () => win.show());
  win.loadFile(path.join(__dirname, 'app', 'index.html'));

  // "Post to your socials": opens the network's own upload page in the user's browser (they post it themselves).
  ipcMain.handle('open-social', (_e, key) => { const u = SOCIALS[key]; if (u) shell.openExternal(u); });
  ipcMain.handle('show-export', () => {
    if (lastExport && fs.existsSync(lastExport)) return shell.showItemInFolder(lastExport);
    const d = path.join(app.getPath('downloads'), '22-clips'); fs.mkdirSync(d, { recursive: true }); shell.openPath(d);
  });
  // Exports and subtitle files go straight to Downloads\22-clips (no Save dialog for every clip).
  win.webContents.session.on('will-download', (_e, item) => {
    const dir = path.join(app.getPath('downloads'), '22-clips');
    fs.mkdirSync(dir, { recursive: true });
    const target = uniquePath(dir, item.getFilename());
    item.setSavePath(target);
    if (/\.(mp4|webm)$/i.test(target)) lastExport = target;
    item.once('done', (_ev, state) => {
      if (state !== 'completed') return;
      const n = new Notification({ title: '22-clips', body: `Saved ${path.basename(target)} (click to show)`, icon: path.join(__dirname, 'build', 'icon-256.png') });
      n.on('click', () => shell.showItemInFolder(target));
      n.show();
    });
  });

  // The editor warns before closing with unsaved work; show a real dialog for it.
  win.webContents.on('will-prevent-unload', e => {
    const choice = dialog.showMessageBoxSync(win, {
      type: 'question', buttons: ['Close anyway', 'Keep editing'], defaultId: 1, cancelId: 1,
      title: 'Close 22-clips?', message: 'Close 22-clips?', detail: 'Your current edit is not saved. Export it first if you want to keep it.'
    });
    if (choice === 0) e.preventDefault();
  });

  // Never navigate away from the editor; open web links in the normal browser.
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:/.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith('file:')) { e.preventDefault(); } });
}

const menu = Menu.buildFromTemplate([
  { label: 'File', submenu: [
    { label: 'Open exports folder', click: () => { const d = path.join(app.getPath('downloads'), '22-clips'); fs.mkdirSync(d, { recursive: true }); shell.openPath(d); } },
    { type: 'separator' }, { role: 'quit', label: 'Exit' } ] },
  { label: 'View', submenu: [ { role: 'reload' }, { role: 'togglefullscreen' }, { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }, { type: 'separator' }, { role: 'toggleDevTools' } ] },
  { label: 'Help', submenu: [ { label: 'Check for updates…', click: () => updater.checkForUpdates({ manual: true }) }, { type: 'separator' }, { label: 'About 22-clips', click: () => dialog.showMessageBox(win, { title: 'About 22-clips', message: `22-clips ${app.getVersion()}`, detail: 'Your own video editor. Free, private, and yours.', icon: path.join(__dirname, 'build', 'icon-256.png') }) } ] }
]);

app.setAppUserModelId('com.twentytwoclips.editor');
app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
app.whenReady().then(() => { protocol.handle('clips', serveConverted); cleanCache(); Menu.setApplicationMenu(menu); createWindow(); updater.init(() => win); });
app.on('window-all-closed', () => app.quit());
