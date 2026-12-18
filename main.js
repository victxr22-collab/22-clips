// 22-clips desktop app — wraps the editor (app/index.html) in its own window.
const { app, BrowserWindow, dialog, shell, Menu, Notification, ipcMain } = require('electron');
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

  // Exports and subtitle files go straight to Downloads\22-clips (no Save dialog for every clip).
  win.webContents.session.on('will-download', (_e, item) => {
    const dir = path.join(app.getPath('downloads'), '22-clips');
    fs.mkdirSync(dir, { recursive: true });
    const target = uniquePath(dir, item.getFilename());
    item.setSavePath(target);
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
app.whenReady().then(() => { Menu.setApplicationMenu(menu); createWindow(); updater.init(() => win); });
app.on('window-all-closed', () => app.quit());
