// 22-clips desktop app — wraps the editor (app/index.html) in its own window.
const { app, BrowserWindow, dialog, shell, Menu, Notification, ipcMain, protocol, clipboard, net, safeStorage } = require('electron');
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

// Timeline waveform: the loudest sample in every 10 ms (0..255), so silence and clipping are easy to see.
ipcMain.handle('audio-peaks', (_e, file) => new Promise((resolve, reject) => {
  if (typeof file !== 'string' || !file || !fs.existsSync(file)) return reject(new Error('File not found'));
  const ff = spawn(FFMPEG, ['-nostdin', '-v', 'error', '-i', file, '-map', 'a:0', '-vn', '-ac', '1', '-ar', '8000', '-f', 's16le', 'pipe:1'], { windowsHide: true });
  const H = 80; let cap = 1 << 16, n = 0, out = new Uint8Array(cap), k = 0, mx = 0, carry = Buffer.alloc(0), err = '';
  ff.stdout.on('data', chunk => {
    const buf = carry.length ? Buffer.concat([carry, chunk]) : chunk, cnt = buf.length >> 1;
    for (let i = 0; i < cnt; i++) {
      const v = Math.abs(buf.readInt16LE(i * 2)); if (v > mx) mx = v;
      if (++k === H) { if (n === cap) { const a = new Uint8Array(cap *= 2); a.set(out); out = a; } out[n++] = Math.min(255, Math.round(mx / 32767 * 255)); k = 0; mx = 0; }
    }
    carry = buf.subarray(cnt * 2);
  });
  ff.stderr.on('data', d => { err = (err + d).slice(-2000); });
  ff.on('error', er => reject(new Error("Couldn't start FFmpeg: " + er.message)));
  ff.on('close', code => (n || code === 0) ? resolve(out.slice(0, n)) : reject(new Error(/matches no streams/i.test(err) ? 'No sound track' : 'FFmpeg exit code ' + code)));
}));

// ---------- looking at the picture (home run graphics) ----------
const Match = require('./app/match.js');
// Runs FFmpeg to get small grayscale frames; calls onFrame(frame, time) for each, in order.
function grayFrames(src, { fps, keyOnly, maxSeconds, start, crop, size, one }, onFrame, onProgress) {
  return new Promise((resolve, reject) => {
    // crop = part of the picture {x, y, w, h} as fractions; size = [w, h] to scale it to (even numbers)
    const [W, H] = size || [Match.FW, Match.FH], F = W * H;
    const cr = crop ? `crop=iw*${(+crop.w).toFixed(5)}:ih*${(+crop.h).toFixed(5)}:iw*${(+crop.x).toFixed(5)}:ih*${(+crop.y).toFixed(5)},` : '';
    const vf = (fps ? `fps=${fps},` : '') + cr + `scale=${W}:${H},format=gray,showinfo`;
    const args = ['-nostdin', '-hide_banner', '-nostats', ...(one ? ['-noaccurate_seek'] : keyOnly ? ['-skip_frame', 'nokey'] : ['-hwaccel', 'auto']), ...(start ? ['-ss', String(start)] : []), '-i', src,
      ...(one ? ['-frames:v', '1'] : maxSeconds ? ['-t', String(maxSeconds)] : []), '-an', '-sn', '-vf', vf, '-fps_mode', 'passthrough', '-f', 'rawvideo', 'pipe:1'];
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
        onFrame(fr, n, fps ? (start || 0) + n / fps : times[n] ?? 0); n++;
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
// A few seconds of frames from inside a video (to learn from a clip that was wrong).
ipcMain.handle('frames-at', async (_e, file, start, seconds) => {
  if (typeof file !== 'string' || !fs.existsSync(file)) throw new Error('File not found');
  start = Math.max(0, +start || 0); seconds = Math.min(30, Math.max(0.5, +seconds || 4));
  const frames = [];
  const times = await grayFrames(file, { fps: 3, maxSeconds: seconds, start }, f => frames.push(f));
  return { frames, times: times.map(t => t + start) };
});
// ---------- score bug ----------
const ffGrab = (args, ok) => new Promise((resolve, reject) => {
  const ff = spawn(FFMPEG, ['-nostdin', '-hide_banner', ...args], { windowsHide: true }), out = []; let err = '';
  ff.stdout.on('data', d => out.push(d)); ff.stderr.on('data', d => { err = (err + d).slice(-20000); });
  ff.on('error', er => reject(new Error("Couldn't start FFmpeg: " + er.message)));
  ff.on('close', () => { const r = ok(Buffer.concat(out), err); if (r) resolve(r); else reject(new Error("Couldn't read that moment")); });
});
const cropOk = c => c && ['x', 'y', 'w', 'h'].every(k => Number.isFinite(+c[k])) && c.w > 0.005 && c.h > 0.005 && c.x >= 0 && c.y >= 0 && c.x + c.w <= 1.0001 && c.y + c.h <= 1.0001;
const sizeOk = z => Array.isArray(z) && z.length === 2 && z.every(v => Number.isInteger(v) && v >= 8 && v <= 1200 && v % 2 === 0);
// One picture from a video as a JPEG, whole or cropped.
ipcMain.handle('frame-jpg', async (_e, file, t, crop, width) => {
  if (typeof file !== 'string' || !fs.existsSync(file) || (crop && !cropOk(crop))) throw new Error('Bad request');
  const w = Math.min(2400, Math.max(64, Math.round(+width || 640))), f = v => (+v).toFixed(5);
  const cr = crop ? `crop=iw*${f(crop.w)}:ih*${f(crop.h)}:iw*${f(crop.x)}:ih*${f(crop.y)},` : '';
  return ffGrab(['-v', 'error', '-noaccurate_seek', '-ss', String(Math.max(0, +t || 0)), '-i', file, '-an', '-sn', '-frames:v', '1', '-fps_mode', 'passthrough', '-vf', `${cr}scale=${w}:-2`, '-q:v', '3', '-c:v', 'mjpeg', '-f', 'image2pipe', 'pipe:1'], b => b.length ? b : null);
});
ipcMain.handle('video-length', async (_e, file) => {
  if (typeof file !== 'string' || !fs.existsSync(file)) throw new Error('File not found');
  return ffGrab(['-i', file], (_b, err) => { const m = err.match(/Duration:\s*(\d+):(\d+):([\d.]+)/); return m ? +m[1] * 3600 + +m[2] * 60 + +m[3] : 0; });
});
// One sharp, cropped picture of the score bug at a moment (to find the score numbers in). Same moment as frame-jpg: both start at the nearest full picture.
ipcMain.handle('score-frame', async (_e, file, t, crop, size) => {
  if (typeof file !== 'string' || !fs.existsSync(file) || !cropOk(crop) || !sizeOk(size)) throw new Error('Bad request');
  let fr = null;
  await grayFrames(file, { start: Math.max(0, +t || 0), one: true, crop, size }, f => { if (!fr) fr = f; });
  if (!fr) throw new Error("Couldn't read that moment");
  return fr;
});
// Watches the score numbers through a whole video. Returns the moments the score changed, and new games.
ipcMain.handle('scan-score', async (e, file, prof) => {
  if (typeof file !== 'string' || !fs.existsSync(file) || !prof) throw new Error('Bad request');
  // the main spot, plus the other side when the bug moves (left / right-handed batters)
  const list = [prof, ...(prof.alt ? [prof.alt] : [])];
  for (const q of list) {
    if (!cropOk(q.crop) || !sizeOk([q.cw, q.ch])) throw new Error('Bad request');
    if (!Array.isArray(q.boxes) || q.boxes.length !== 2 || !q.boxes.every(b => b && [b.cx, b.cy, b.h].every(Number.isFinite) && b.h >= 5 && b.h <= q.ch)) throw new Error('Set up the score bug again');
  }
  const spots = list.map(q => ({ crop: q.crop, cw: q.cw, ch: q.ch, boxes: q.boxes.map(b => ({ cx: b.cx, cy: b.cy, h: b.h, sign: b.sign < 0 ? -1 : 1 })) }));
  const tr = Match.scoreTracker({ spots });
  if (spots.length === 1) {
    const q = spots[0];
    await grayFrames(file, { fps: 3, crop: q.crop, size: [q.cw, q.ch] }, (f, i, t) => tr.step(f, t), t => e.sender.send('scan-progress', t));
  } else {
    // one pass over the part of the picture that holds both spots, then each spot is cut out of it
    const x0 = Math.min(...spots.map(q => q.crop.x)), y0 = Math.min(...spots.map(q => q.crop.y));
    const x1 = Math.max(...spots.map(q => q.crop.x + q.crop.w)), y1 = Math.max(...spots.map(q => q.crop.y + q.crop.h));
    const u = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
    let kx = Math.max(...spots.map(q => q.cw / q.crop.w)), ky = Math.max(...spots.map(q => q.ch / q.crop.h));
    const cap = Math.min(1, 2400 / (u.w * kx), 1200 / (u.h * ky)); kx *= cap; ky *= cap;
    const even = v => Math.max(16, Math.round(v / 2) * 2), W = even(u.w * kx), H = even(u.h * ky);
    const cut = (f, q) => {
      const out = new Uint8Array(q.cw * q.ch), ox = (q.crop.x - u.x) / u.w * W, oy = (q.crop.y - u.y) / u.h * H, sx = q.crop.w / u.w * W / q.cw, sy = q.crop.h / u.h * H / q.ch;
      for (let y = 0; y < q.ch; y++) { const r = Math.min(H - 1, Math.floor(oy + (y + 0.5) * sy)) * W; for (let x = 0; x < q.cw; x++) out[y * q.cw + x] = f[r + Math.min(W - 1, Math.floor(ox + (x + 0.5) * sx))]; }
      return out;
    };
    await grayFrames(file, { fps: 3, crop: u, size: [W, H] }, (f, i, t) => tr.step(spots.map(q => cut(f, q)), t), t => e.sender.send('scan-progress', t));
  }
  return { events: tr.finish(), ...tr.stats() };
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

const probeMedia = file => new Promise(resolve => {
  if (typeof file !== 'string' || !fs.existsSync(file)) return resolve(null);
  const ff = spawn(FFMPEG, ['-hide_banner', '-nostdin', '-i', file], { windowsHide: true });
  let err = '';
  ff.stderr.on('data', d => { err += d; });
  ff.on('error', () => resolve(null));
  ff.on('close', () => {
    const v = err.match(/Stream #[^\n]*Video: (\w+)/), a = err.match(/Stream #[^\n]*Audio: (\w+)/), d = err.match(/Duration: (\d+):(\d+):([\d.]+)/);
    const pix = err.match(/Stream #[^\n]*Video: [^\n]*?(yuv\w+|p010\w*)/);
    const fps = err.match(/Stream #[^\n]*Video: [^\n]*?([\d.]+) fps/);
    resolve({ video: v ? v[1] : null, audio: a ? a[1] : null, pix: pix ? pix[1] : null, fps: fps ? +fps[1] : 0,
      duration: d ? +d[1] * 3600 + +d[2] * 60 + +d[3] : 0, invalid: /Invalid data found/i.test(err) });
  });
});
ipcMain.handle('probe-media', (_e, file) => probeMedia(file));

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
  if (isProxy) { proxying = ff; try { os.setPriority(ff.pid, os.constants.priority.PRIORITY_BELOW_NORMAL); } catch {} } else converting = ff;   // the preview copy must not slow down editing or an export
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
// A slowed-down or sped-up copy of part of a video (k = speed). Kept with the user's videos, because projects point at these files.
const SPEED_DIR = () => path.join(app.getPath('videos'), '22-clips Speed clips');
ipcMain.handle('speed-copy', async (e, file, from, to, k) => {
  if (typeof file !== 'string' || !fs.existsSync(file)) throw new Error('File not found');
  from = Math.max(0, +from || 0); to = +to; k = +k;
  if (!(to - from > 0.05) || !(k >= 0.1 && k <= 10)) throw new Error('Bad request');
  const st = fs.statSync(file), id = crypto.createHash('sha1').update([file, st.size, st.mtimeMs, from.toFixed(3), to.toFixed(3), k].join('|')).digest('hex').slice(0, 8);
  const out = path.join(SPEED_DIR(), `${safeName(path.basename(file, path.extname(file))).slice(0, 60)} ${k}x ${id}.mp4`), part = out + '.part';
  if (fs.existsSync(out)) return fileInfo(out);
  fs.mkdirSync(SPEED_DIR(), { recursive: true });
  const info = await probeMedia(file), fps = (info && info.fps) || 30;
  // slow motion from a 30 fps recording: blend the pictures in between, so it doesn't stutter
  const vf = `setpts=(PTS-STARTPTS)/${k}` + (k < 1 && fps * k < 24 ? ',framerate=fps=30' : '') + ',scale=trunc(iw/2)*2:trunc(ih/2)*2';
  const tempo = []; let left = k; while (left < 0.5) { tempo.push('atempo=0.5'); left /= 0.5; } while (left > 2) { tempo.push('atempo=2'); left /= 2; } tempo.push('atempo=' + left.toFixed(4));
  const sound = info && info.audio ? ['-map', '0:a:0', '-af', 'asetpts=PTS-STARTPTS,' + tempo.join(','), '-c:a', 'aac', '-b:a', '192k'] : [];
  await new Promise((resolve, reject) => {
    const ff = spawn(FFMPEG, ['-nostdin', '-y', '-v', 'error', '-progress', 'pipe:2', '-nostats', '-hwaccel', 'auto', '-ss', from.toFixed(6), '-t', (to - from).toFixed(6), '-i', file,
      '-map', '0:v:0', '-vf', vf, '-fpsmax', '60', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '17', '-g', '30', '-pix_fmt', 'yuv420p', ...sound, '-movflags', '+faststart', '-f', 'mp4', part], { windowsHide: true });
    converting = ff; let err = '';
    ff.stderr.on('data', d => { const s = d.toString(), m = s.match(/out_time_us=(\d+)/); err = (err + s).slice(-4000); if (m) e.sender.send('convert-progress', +m[1] / 1e6); });
    ff.on('error', er => { converting = null; reject(new Error("Couldn't start FFmpeg: " + er.message)); });
    ff.on('close', code => {
      converting = null; if (code === 0) return resolve();
      fs.rmSync(part, { force: true }); reject(new Error(ff.killed ? 'Cancelled' : err.split('\n').filter(l => l && !/=/.test(l)).pop() || 'FFmpeg exit code ' + code));
    });
  });
  fs.renameSync(part, out); return fileInfo(out);
});
// Voiceover recordings. Kept with the user's videos, because projects point at these files.
const VOICE_DIR = () => path.join(app.getPath('videos'), '22-clips Voiceovers');
ipcMain.handle('voice-save', async (_e, name, data) => {
  fs.mkdirSync(VOICE_DIR(), { recursive: true });
  const out = uniquePath(VOICE_DIR(), safeName(path.basename(String(name), '.wav')) + '.wav');
  await fs.promises.writeFile(out, Buffer.from(data)); return { name: path.basename(out), ...fileInfo(out) };
});
ipcMain.handle('convert-cancel', () => { if (converting) converting.kill(); });
// ---------- export folder ----------
// Exports go to Downloads\22-clips until the user picks a folder of their own; the choice is remembered.
const SETTINGS = () => path.join(app.getPath('userData'), 'settings.json');
const readSettings = () => { try { return JSON.parse(fs.readFileSync(SETTINGS(), 'utf8')) || {}; } catch { return {}; } };
const writeSettings = o => { fs.writeFileSync(SETTINGS(), JSON.stringify({ ...readSettings(), ...o }, null, 2)); };
const DEFAULT_EXPORT = () => path.join(app.getPath('downloads'), '22-clips');
function exportDir() {
  const d = readSettings().exportDir;
  if (typeof d === 'string' && d && fs.existsSync(d)) return d;
  const def = DEFAULT_EXPORT(); fs.mkdirSync(def, { recursive: true }); return def;
}
const dirInfo = () => { const d = exportDir(); return { path: d, isDefault: path.resolve(d) === path.resolve(DEFAULT_EXPORT()) }; };
async function pickExportDir() {
  const r = await dialog.showOpenDialog(win, { title: 'Choose where exported videos are saved', defaultPath: exportDir(), buttonLabel: 'Save exports here', properties: ['openDirectory', 'createDirectory'] });
  if (!r.canceled && r.filePaths[0]) { writeSettings({ exportDir: r.filePaths[0] }); if (win) win.webContents.send('export-dir', dirInfo()); }
  return dirInfo();
}
ipcMain.handle('export-dir-get', () => dirInfo());
ipcMain.handle('export-dir-pick', () => pickExportDir());
ipcMain.handle('export-dir-reset', () => { writeSettings({ exportDir: null }); const i = dirInfo(); if (win) win.webContents.send('export-dir', i); return i; });

// ---------- fast export ----------
// The editor describes the edit (which bits of which files, where, with what fades) and FFmpeg renders it
// straight to an MP4, much faster than playing it back in real time. Text, captions and pictures are drawn by
// the editor once per change and handed over as transparent PNGs.
const os = require('os');
const jobs = new Map(); let exportCancelled = false;
ipcMain.handle('export-job', () => {
  const id = crypto.randomBytes(8).toString('hex'), dir = path.join(os.tmpdir(), '22clips-export-' + id);
  fs.mkdirSync(dir, { recursive: true }); jobs.set(id, dir); return id;
});
ipcMain.handle('export-file', (_e, id, name, data) => {
  const dir = jobs.get(id); if (!dir || !/^[\w.-]{1,64}$/.test(name)) throw new Error('Bad export file');
  const p = path.join(dir, name); fs.writeFileSync(p, typeof data === 'string' ? data : Buffer.from(data)); return p;
});
// Files the editor only has in memory (brand kit items) get a copy on disk so FFmpeg can read them.
ipcMain.handle('media-file', (_e, name, data) => {
  const buf = Buffer.from(data), ext = (path.extname(String(name)).toLowerCase().match(/^\.[a-z0-9]{1,5}$/) || ['.bin'])[0];
  const p = path.join(CACHE(), 'mem-' + crypto.createHash('sha1').update(buf).digest('hex').slice(0, 20) + ext);
  fs.mkdirSync(CACHE(), { recursive: true });
  if (!fs.existsSync(p)) fs.writeFileSync(p, buf); else fs.utimesSync(p, new Date(), new Date());
  return p;
});
// Hardware video encoders (NVIDIA / Intel / AMD) are many times faster than the CPU. Each is tried once on a tiny
// clip; the first that works is used, and libx264 (CPU) is the fallback. Quality: std, high (bigger file) or small.
const Q = (q, std, high, small) => String(q === 'high' ? high : q === 'small' ? small : std);
const ENCODERS = [
  ['h264_nvenc', q => ['-pix_fmt', 'yuv420p', '-preset', 'p4', '-rc', 'vbr', '-cq', Q(q, 21, 17, 26), '-b:v', '0']],
  ['h264_qsv', q => ['-pix_fmt', 'nv12', '-preset', 'faster', '-global_quality', Q(q, 22, 18, 27)]],
  ['h264_amf', q => ['-pix_fmt', 'yuv420p', '-quality', 'speed', '-rc', 'cqp', '-qp_i', Q(q, 20, 16, 25), '-qp_p', Q(q, 22, 18, 27)]],
];
const X264 = ['libx264', q => ['-pix_fmt', 'yuv420p', '-preset', 'veryfast', '-crf', Q(q, 20, 17, 25)]];
let hwEnc;   // undefined = not checked yet, null = none works
let hwCheck = null;
function findHwEncoder() {
  if (hwEnc !== undefined || process.env.FX_NO_HW) return Promise.resolve(hwEnc || null);
  const test = ([name, opts]) => new Promise(res => {
    const ff = spawn(FFMPEG, ['-hide_banner', '-nostdin', '-f', 'lavfi', '-i', 'color=c=black:s=640x360:r=30:d=0.5', '-c:v', name, ...opts('std'), '-f', 'null', '-'], { windowsHide: true });
    const t = setTimeout(() => ff.kill(), 8000);
    ff.on('error', () => { clearTimeout(t); res(false); }); ff.on('close', code => { clearTimeout(t); res(code === 0); });
  });
  return hwCheck || (hwCheck = (async () => { for (const e of ENCODERS) if (await test(e)) return (hwEnc = e); return (hwEnc = null); })());
}
// How many parts of the picture to render side by side. (Graphics cards allow only a few encoders at once.)
const CORES = os.cpus().length || 4;
const workersFor = hw => Math.min(hw ? 3 : 4, Math.max(1, CORES < 4 ? 1 : CORES < 8 ? 2 : CORES < 16 ? 3 : 4));
ipcMain.handle('export-info', async () => ({ workers: workersFor(await findHwEncoder()) }));
ipcMain.on('export-done', (_e, id) => { const dir = jobs.get(id); jobs.delete(id); if (dir) fs.rm(dir, { recursive: true, force: true }, () => {}); });
ipcMain.handle('export-run', async (e, id, job) => {
  const dir = jobs.get(id); if (!dir) throw new Error('Export job not found');
  exportCancelled = false;
  const hw = await findHwEncoder();
  try { return await runExport(e, dir, job, hw || X264); }
  catch (err) {
    if (!hw || !/^FFmpeg/.test(err.message)) throw err;
    hwEnc = null; console.warn('hardware encoder failed, using the CPU', err.message);   // e.g. an old graphics driver
    return runExport(e, dir, job, X264);
  }
});
// Runs one FFmpeg of an export. onFrame gets how many frames are done.
const exporting = new Set();
const ffRun = (args, onFrame) => new Promise((resolve, reject) => {
  if (exportCancelled) return reject(new Error('Cancelled'));
  const ff = spawn(FFMPEG, ['-hide_banner', '-nostdin', '-y', ...args], { windowsHide: true }); exporting.add(ff);
  let err = '';
  ff.stderr.on('data', d => {
    const s = d.toString(); err = (err + s).slice(-6000);
    const m = onFrame && s.match(/^frame=(\d+)/gm); if (m) onFrame(+m[m.length - 1].slice(6));
  });
  ff.on('error', er => { exporting.delete(ff); reject(new Error("Couldn't start FFmpeg: " + er.message)); });
  ff.on('close', code => {
    exporting.delete(ff);
    if (exportCancelled) return reject(new Error('Cancelled'));
    if (code === 0) return resolve();
    console.error(err); reject(new Error('FFmpeg: ' + (err.split('\n').filter(l => l && !/=/.test(l)).slice(-3).join(' ') || 'code ' + code)));
  });
});
const killExport = () => { for (const ff of exporting) ff.kill(); };
function inputArgs(dir, inputs, sound) {
  const args = [];
  for (const inp of inputs) {
    if (typeof inp.path !== 'string' || !fs.existsSync(inp.path)) throw new Error('Missing file: ' + path.basename(String(inp.path)));
    if (inp.concat) { if (!inp.path.startsWith(dir)) throw new Error('Bad list'); args.push('-f', 'concat', '-safe', '0'); }
    else if (inp.image) args.push('-loop', '1', '-framerate', String(+inp.fps || 30));
    else args.push(...(sound ? ['-vn'] : ['-hwaccel', 'auto', '-an']));
    if (inp.ss > 0) args.push('-ss', (+inp.ss).toFixed(6));
    if (inp.t > 0) args.push('-t', (+inp.t).toFixed(6));
    args.push('-i', inp.path);
  }
  return args;
}
// Renders the parts of the picture side by side, and the sound next to them, then joins everything without encoding again.
async function runExport(e, dir, job, enc) {
  const fps = job.fps === 60 ? 60 : 30, N = job.parts.length, workers = Math.min(N, workersFor(enc !== X264));
  const total = job.parts.reduce((a, p) => a + p.frames, 0), done = new Array(N).fill(0); let last = 0;
  const report = () => { const f = done.reduce((a, b) => a + b, 0) / total * 0.98; if (f - last > 0.004) { last = f; e.sender.send('export-progress', f); } };
  const script = (name, text) => { const p = path.join(dir, name); fs.writeFileSync(p, String(text)); return p; };
  const picture = async i => {
    const p = job.parts[i], out = path.join(dir, `part${i}.mp4`);
    await ffRun([...inputArgs(dir, p.inputs), '-filter_complex_script', script(`part${i}.txt`, p.graph), '-map', '[vout]', '-r', String(fps), '-an',
      '-c:v', enc[0], ...enc[1](job.quality), ...(enc === X264 && workers > 1 ? ['-threads', String(Math.max(2, Math.ceil(CORES * 1.5 / workers)))] : []),
      '-video_track_timescale', '90000', '-progress', 'pipe:2', '-nostats', '-f', 'mp4', out], n => { done[i] = Math.min(n, p.frames); report(); });
    done[i] = p.frames; report();
  };
  const sound = path.join(dir, 'sound.m4a');
  const audio = () => ffRun([...inputArgs(dir, job.audio.inputs, true), '-filter_complex_script', script('sound.txt', job.audio.graph), '-map', '[aout]', '-t', (+job.T).toFixed(3),
    '-vn', '-c:a', 'aac', '-b:a', '192k', '-f', 'mp4', sound]);
  let next = 0; const worker = async () => { while (next < N) await picture(next++); };
  const tasks = [audio(), ...Array.from({ length: workers }, worker)];
  try { await Promise.all(tasks); }
  catch (err) { next = N; killExport(); await Promise.allSettled(tasks); throw exportCancelled ? new Error('Cancelled') : err; }
  const list = script('parts.txt', 'ffconcat version 1.0\n' + job.parts.map((p, i) => `file part${i}.mp4\nduration ${(p.frames / fps).toFixed(6)}\n`).join(''));
  const out = uniquePath(exportDir(), safeName(job.name) + '.mp4'), part = out + '.part';
  try {
    await ffRun(['-f', 'concat', '-safe', '0', '-i', N > 1 ? list : path.join(dir, 'part0.mp4'), '-i', sound, '-map', '0:v', '-map', '1:a', '-c', 'copy',
      '-video_track_timescale', '90000', '-movflags', '+faststart', '-f', 'mp4', part].slice(N > 1 ? 0 : 4));
  } catch (err) { fs.rmSync(part, { force: true }); throw err; }
  fs.renameSync(part, out); lastExport = out; return out;
}
ipcMain.handle('export-cancel', () => { exportCancelled = true; killExport(); });
// Working files left behind by an export that was cut off (a crash, a power cut).
function cleanExports() {
  try { for (const f of fs.readdirSync(os.tmpdir())) if (/^22clips-export-[0-9a-f]{16}$/.test(f)) fs.rmSync(path.join(os.tmpdir(), f), { recursive: true, force: true }); } catch {}
}

app.on('will-quit', () => { if (proxying) proxying.kill(); if (converting) converting.kill(); exportCancelled = true; killExport(); for (const d of jobs.values()) fs.rmSync(d, { recursive: true, force: true }); });

const MIME = { mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/mp4', webm: 'video/webm', mkv: 'video/webm', mp3: 'audio/mpeg', wav: 'audio/wav',
  m4a: 'audio/mp4', aac: 'audio/aac', ogg: 'audio/ogg', opus: 'audio/ogg', flac: 'audio/flac', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg',
  gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp', svg: 'image/svg+xml' };
// clips://media/<id> = a converted copy in the cache; clips://local/<token> = an original file from a project the user opened.
function serveConverted(req) {
  const u = new URL(req.url), id = decodeURIComponent(u.pathname.replace(/^\//, ''));
  let file;
  if (u.host === 'local') file = localFiles.get(id);
  else if (/^[0-9a-f]{20}\.(mp4|m4a)$/.test(id)) file = path.join(CACHE(), id);
  if (!file || !fs.existsSync(file)) return new Response('Not found', { status: 404 });
  const size = fs.statSync(file).size, ext = path.extname(file).slice(1).toLowerCase();
  const headers = { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Accept-Ranges': 'bytes', 'Access-Control-Allow-Origin': '*' };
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

// ---------- projects ----------
// A project (.22clips) is a small JSON file: the edit plus where its videos are on this PC.
const localFiles = new Map();   // token -> path of an original file the editor may play
const allowLocal = p => { const t = crypto.createHash('sha1').update(p).digest('hex').slice(0, 24); localFiles.set(t, p); return t; };
const PROJ_DIR = () => path.join(app.getPath('documents'), '22-clips Projects');
const RECENT = () => path.join(app.getPath('userData'), 'recent.json');
const AUTOSAVE = () => path.join(app.getPath('userData'), 'autosave.22clips');
const knownProjects = new Set();   // project files the user picked or saved this session
function recent() {
  try { return JSON.parse(fs.readFileSync(RECENT(), 'utf8')).filter(p => typeof p === 'string' && fs.existsSync(p)).slice(0, 10); } catch { return []; }
}
function addRecent(p) {
  knownProjects.add(p);
  try { fs.writeFileSync(RECENT(), JSON.stringify([p, ...recent().filter(x => x !== p)].slice(0, 10))); } catch {}
  Menu.setApplicationMenu(buildMenu());
}
const fileInfo = p => ({ path: p, token: allowLocal(p), size: fs.statSync(p).size });
function readProject(p, remember = true) {
  let proj;
  try { proj = JSON.parse(fs.readFileSync(p, 'utf8')); } catch { throw new Error("This project file can't be read"); }
  if (!proj || proj.app !== '22-clips' || !Array.isArray(proj.media)) throw new Error('This is not a 22-clips project');
  const files = {};
  for (const m of proj.media) {
    if (typeof m.path !== 'string' || !m.path) continue;
    let mp = m.path;
    if (!fs.existsSync(mp)) {   // moved along with the project file, or the folder was renamed
      const near = path.join(path.dirname(p), path.basename(mp.replace(/\\/g, '/')));
      if (fs.existsSync(near)) mp = near;
    }
    if (fs.existsSync(mp) && fs.statSync(mp).isFile()) files[m.id] = fileInfo(mp);
  }
  if (remember) addRecent(p);
  return { path: p, project: proj, files };
}
ipcMain.handle('recent-list', () => recent().map(p => { const st = fs.statSync(p); return { path: p, name: path.basename(p).replace(/\.22clips$/i, ''), when: st.mtimeMs }; }));
ipcMain.handle('project-open', async (_e, p) => {
  if (!p) {
    fs.mkdirSync(PROJ_DIR(), { recursive: true });
    const r = await dialog.showOpenDialog(win, { title: 'Open project', defaultPath: PROJ_DIR(), filters: [{ name: '22-clips project', extensions: ['22clips'] }], properties: ['openFile'] });
    if (r.canceled || !r.filePaths[0]) return null;
    p = r.filePaths[0];
  } else if (!recent().includes(p) && !knownProjects.has(p)) throw new Error('That project is no longer in the recent list');
  return readProject(p);
});
ipcMain.handle('project-save', async (_e, json, p, saveAs, name) => {
  if (!p || saveAs || !knownProjects.has(p)) {
    fs.mkdirSync(PROJ_DIR(), { recursive: true });
    const base = String(name || 'My project').replace(/[\\/:*?"<>|]+/g, '-').slice(0, 80);
    const r = await dialog.showSaveDialog(win, { title: 'Save project', defaultPath: path.join(p && knownProjects.has(p) ? path.dirname(p) : PROJ_DIR(), base + '.22clips'),
      filters: [{ name: '22-clips project', extensions: ['22clips'] }] });
    if (r.canceled || !r.filePath) return null;
    p = r.filePath;
  }
  fs.writeFileSync(p + '.tmp', String(json)); fs.renameSync(p + '.tmp', p);
  addRecent(p); try { fs.rmSync(AUTOSAVE(), { force: true }); } catch {}
  return p;
});
ipcMain.handle('locate-media', async (_e, name) => {
  const r = await dialog.showOpenDialog(win, { title: 'Find ' + String(name), properties: ['openFile'] });
  return r.canceled || !r.filePaths[0] ? null : fileInfo(r.filePaths[0]);
});
// ---------- your own Twitch clips ----------
// The sign-in is kept encrypted in the app's own folder. If this computer can't encrypt, it lasts until you close the app.
const Twitch = require('./app/twitch.js');
const TW_AUTH = () => path.join(app.getPath('userData'), 'twitch.bin');
const TW_DIR = () => path.join(app.getPath('videos'), '22-clips Twitch clips');   // kept, because projects point at these files
let tw = null, twCode = null, twStop = null;
const twitch = () => tw || (tw = Twitch.create({
  fetch: (u, o) => net.fetch(u, { ...o, credentials: 'omit' }),
  store: {
    get: () => { try { return JSON.parse(safeStorage.decryptString(fs.readFileSync(TW_AUTH()))); } catch { return null; } },
    set: a => { try { if (!a) fs.rmSync(TW_AUTH(), { force: true }); else if (safeStorage.isEncryptionAvailable()) fs.writeFileSync(TW_AUTH(), safeStorage.encryptString(JSON.stringify(a))); } catch (e) { console.warn('twitch sign-in not saved', e.message); } }
  }
}));
async function twitchDownload(clip, onProgress) {
  const c = { id: String(clip && clip.id), title: String((clip && clip.title) || '') }, name = Twitch.fileName(c), out = path.join(TW_DIR(), Twitch.fileName(c, true));
  if (fs.existsSync(out)) return { name, ...fileInfo(out) };   // downloaded before
  const stop = twStop = new AbortController(), part = out + '.part';
  const url = await twitch().videoUrl(c.id);
  let fd = null;
  try {
    const r = await net.fetch(url, { signal: stop.signal, credentials: 'omit' });
    if (!r.ok) throw new Error(`Twitch couldn't send this clip (error ${r.status}).`);
    fs.mkdirSync(TW_DIR(), { recursive: true }); fd = fs.openSync(part, 'w');
    await Twitch.readAll(r, onProgress, b => { fs.writeSync(fd, b); });
    fs.closeSync(fd); fd = null; fs.renameSync(part, out);
  } catch (e) {
    if (fd !== null) fs.closeSync(fd);
    fs.rmSync(part, { force: true });
    if (stop.signal.aborted) throw Object.assign(new Error('Cancelled'), { code: 'cancelled' });
    throw /^net::/.test(e.message) ? new Error("Couldn't download the clip. Check your internet and try again.") : e;
  }
  return { name, ...fileInfo(out) };
}
const TW_DO = {
  start: async () => { twCode = await twitch().start(); return { url: twCode.url, userCode: twCode.userCode }; },
  wait: () => { if (!twCode) throw new Error('Start the login first'); return twitch().wait(twCode); },
  cancel: () => twitch().cancel(),
  check: () => twitch().check(),
  clips: (_e, o) => twitch().clips({ days: Math.max(0, +(o && o.days) || 0), after: String((o && o.after) || '') }),
  logout: () => twitch().logout(),
  download: (e, clip) => twitchDownload(clip, p => e.sender.send('twitch-progress', p)),
  stopDownload: () => { if (twStop) twStop.abort(); }
};
ipcMain.handle('twitch', async (e, what, arg) => {
  try { if (!Object.hasOwn(TW_DO, what)) throw new Error('Unknown request'); return { value: await TW_DO[what](e, arg) }; }
  catch (er) { return { error: er.message, code: er.code || '' }; }
});

// Series templates: a saved starting edit (intro, outro, music, logo…) the Home screen offers in one click.
// Kept in the app's own folder; the editor only ever names them by a short id.
const TPL_DIR = () => path.join(app.getPath('userData'), 'templates');
const tplPath = id => { if (typeof id !== 'string' || !/^[a-f0-9]{16}$/.test(id)) throw new Error('Unknown template'); return path.join(TPL_DIR(), id + '.22clips'); };
ipcMain.handle('template-list', () => {
  try {
    return fs.readdirSync(TPL_DIR()).filter(f => /^[a-f0-9]{16}\.22clips$/.test(f)).map(f => {
      try {
        const p = path.join(TPL_DIR(), f), j = JSON.parse(fs.readFileSync(p, 'utf8')), t = j.template || {};
        return { id: f.slice(0, 16), name: String(t.name || 'Template'), thumb: typeof t.thumb === 'string' && /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(t.thumb) ? t.thumb : '',
          info: String(t.info || ''), when: t.used || fs.statSync(p).mtimeMs };
      } catch { return null; }
    }).filter(Boolean).sort((a, b) => b.when - a.when);
  } catch { return []; }
});
ipcMain.handle('template-save', (_e, id, json) => {
  fs.mkdirSync(TPL_DIR(), { recursive: true });
  const p = tplPath(id || crypto.randomBytes(8).toString('hex'));
  const j = JSON.parse(String(json)); if (!j || j.app !== '22-clips' || !j.template) throw new Error('Not a template');
  fs.writeFileSync(p + '.tmp', JSON.stringify(j)); fs.renameSync(p + '.tmp', p);
  return path.basename(p, '.22clips');
});
ipcMain.handle('template-open', (_e, id) => {
  const p = tplPath(id), res = readProject(p, false);
  try { const j = res.project; j.template.used = Date.now(); fs.writeFileSync(p, JSON.stringify(j)); } catch {}   // most used first
  return { project: res.project, files: res.files, path: '' };
});
ipcMain.handle('template-rename', (_e, id, name) => {
  const p = tplPath(id), j = JSON.parse(fs.readFileSync(p, 'utf8'));
  j.template.name = String(name).slice(0, 40); fs.writeFileSync(p, JSON.stringify(j));
});
ipcMain.handle('template-delete', (_e, id) => { fs.rmSync(tplPath(id), { force: true }); });
ipcMain.handle('autosave-write', (_e, json) => { fs.writeFileSync(AUTOSAVE() + '.tmp', String(json)); fs.renameSync(AUTOSAVE() + '.tmp', AUTOSAVE()); });
ipcMain.handle('autosave-read', () => { try { return fs.existsSync(AUTOSAVE()) ? readProject(AUTOSAVE(), false) : null; } catch { return null; } });
ipcMain.handle('autosave-clear', () => { try { fs.rmSync(AUTOSAVE(), { force: true }); } catch {} });
const menuCmd = (cmd, extra) => () => { if (win) win.webContents.send('menu', { cmd, ...extra }); };

if (!app.requestSingleInstanceLock()) app.quit();

let win;
// The name typed in the top bar, minus what Windows can't have in a file name (accents, & and ' are fine).
function safeName(t) {
  const n = String(t || '').replace(/[\\/:*?"<>|\x00-\x1f]+/g, ' ').replace(/\s+/g, ' ').slice(0, 120).replace(/^[. ]+|[. ]+$/g, '');
  return !n ? 'my-video' : /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(n) ? '_' + n : n;
}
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
  ipcMain.handle('copy-text', (_e, t) => { clipboard.writeText(String(t)); });
  ipcMain.handle('show-export', () => {
    if (lastExport && fs.existsSync(lastExport)) return shell.showItemInFolder(lastExport);
    shell.openPath(exportDir());
  });
  // Exports and subtitle files go straight to the export folder (no Save dialog for every clip).
  win.webContents.session.on('will-download', (_e, item) => {
    const dir = exportDir();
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
      type: 'question', buttons: ['Save', "Don't save", 'Cancel'], defaultId: 0, cancelId: 2,
      title: '22-clips', message: 'Save your project before closing?', detail: "Your changes will be lost if you don't save them."
    });
    if (choice === 0) win.webContents.send('menu', { cmd: 'save-close' });
    if (choice === 1) { try { fs.rmSync(AUTOSAVE(), { force: true }); } catch {} e.preventDefault(); }
  });

  // Never navigate away from the editor; open web links in the normal browser.
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:/.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith('file:')) { e.preventDefault(); } });
}

const buildMenu = () => Menu.buildFromTemplate([
  { label: 'File', submenu: [
    { label: 'New project', accelerator: 'CmdOrCtrl+N', click: menuCmd('new') },
    { label: 'Open project…', accelerator: 'CmdOrCtrl+O', click: menuCmd('open') },
    { label: 'Open recent', submenu: recent().length ? recent().map(p => ({ label: path.basename(p, '.22clips') + '   ' + path.dirname(p), click: menuCmd('open', { path: p }) }))
        : [{ label: 'No recent projects', enabled: false }] },
    { type: 'separator' },
    { label: 'Save project', accelerator: 'CmdOrCtrl+S', click: menuCmd('save') },
    { label: 'Save project as…', accelerator: 'CmdOrCtrl+Shift+S', click: menuCmd('save-as') },
    { label: 'Save as series template…', click: menuCmd('save-template') },
    { label: 'Home', accelerator: 'CmdOrCtrl+H', click: menuCmd('home') },
    { type: 'separator' },
    { label: 'Open exports folder', click: () => shell.openPath(exportDir()) },
    { label: 'Choose export folder…', click: () => pickExportDir() },
    { type: 'separator' }, { role: 'quit', label: 'Exit' } ] },
  { label: 'View', submenu: [ { role: 'reload' }, { role: 'togglefullscreen' }, { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }, { type: 'separator' }, { role: 'toggleDevTools' } ] },
  { label: 'Help', submenu: [ { label: 'Check for updates…', click: () => updater.checkForUpdates({ manual: true }) }, { type: 'separator' }, { label: 'About 22-clips', click: () => dialog.showMessageBox(win, { title: 'About 22-clips', message: `22-clips ${app.getVersion()}`, detail: 'Your own video editor. Free, private, and yours.', icon: path.join(__dirname, 'build', 'icon-256.png') }) } ] }
]);

app.setAppUserModelId('com.twentytwoclips.editor');
app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
app.whenReady().then(() => { protocol.handle('clips', serveConverted); cleanCache(); cleanExports(); setTimeout(findHwEncoder, 5000); Menu.setApplicationMenu(buildMenu()); createWindow(); updater.init(() => win); });
app.on('window-all-closed', () => app.quit());
