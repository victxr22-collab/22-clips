// 22-clips update check.
// Looks at the newest GitHub release of the 22-clips repository. If it is newer than this
// copy, it offers to download the installer and runs it when the app closes.
// Only public release information is read; nothing about the user is sent.
const { app, dialog, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const { spawn } = require('child_process');

const REPO = 'victxr22-collab/22-clips';
const LATEST_URL = process.env.TWENTYTWO_CLIPS_UPDATE_URL || `https://api.github.com/repos/${REPO}/releases/latest`;
const RELEASES_PAGE = `https://github.com/${REPO}/releases/latest`;

let getWin = () => null;
let busy = false;
let pendingInstaller = null;

const stateFile = () => path.join(app.getPath('userData'), 'update.json');
function readState() { try { return JSON.parse(fs.readFileSync(stateFile(), 'utf8')); } catch { return {}; } }
function writeState(s) { try { fs.writeFileSync(stateFile(), JSON.stringify(s)); } catch {} }

// "v1.10.0" > "1.9.2"
function isNewer(latest, current) {
  const p = v => String(v).replace(/^v/i, '').split(/[.-]/).map(n => parseInt(n, 10) || 0);
  const a = p(latest), b = p(current);
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if ((a[i] || 0) !== (b[i] || 0)) return (a[i] || 0) > (b[i] || 0);
  }
  return false;
}

function box(opts) {
  const w = getWin();
  return w && !w.isDestroyed() ? dialog.showMessageBox(w, opts) : dialog.showMessageBox(opts);
}

async function checkForUpdates({ manual = false } = {}) {
  if (busy) return;
  busy = true;
  try {
    let rel;
    try {
      const res = await fetch(LATEST_URL, { headers: { 'Accept': 'application/vnd.github+json', 'User-Agent': '22-clips-updater' } });
      if (res.status === 404) rel = null;           // no release published yet
      else if (!res.ok) throw new Error('HTTP ' + res.status);
      else rel = await res.json();
    } catch (e) {
      if (manual) await box({ type: 'warning', title: 'Check for updates', message: "Couldn't check for updates", detail: 'Check your internet connection and try again.' });
      return;
    }
    const current = app.getVersion();
    const latest = rel && String(rel.tag_name || '').replace(/^v/i, '');
    if (!latest || !isNewer(latest, current)) {
      if (manual) await box({ type: 'info', title: 'Check for updates', message: "You're up to date", detail: `22-clips ${current} is the newest version.` });
      return;
    }
    if (!manual && readState().skip === latest) return;

    const notes = String(rel.body || '').trim();
    const buttons = manual ? ['Download and install', 'Later'] : ['Download and install', 'Later', 'Skip this version'];
    const { response } = await box({
      type: 'info', title: 'Update available', buttons, defaultId: 0, cancelId: 1, noLink: true,
      message: `22-clips ${latest} is available`,
      detail: `You have version ${current}.` + (notes ? `\n\nWhat's new:\n${notes.length > 700 ? notes.slice(0, 700) + '…' : notes}` : '')
    });
    if (response === 2) { writeState({ ...readState(), skip: latest }); return; }
    if (response !== 0) return;

    const asset = (rel.assets || []).find(a => /\.exe$/i.test(a.name));
    if (!asset || process.platform !== 'win32' && !process.env.TWENTYTWO_CLIPS_UPDATE_URL) { shell.openExternal(rel.html_url || RELEASES_PAGE); return; }
    await downloadAndInstall(asset, latest);
  } finally { busy = false; }
}

async function downloadAndInstall(asset, version) {
  const w = getWin();
  const title = w && !w.isDestroyed() ? w.getTitle() : '22-clips';
  const target = path.join(app.getPath('temp'), `22-clips-update-${version}.exe`);
  try {
    const res = await fetch(asset.browser_download_url, { headers: { 'User-Agent': '22-clips-updater' } });
    if (!res.ok || !res.body) throw new Error('HTTP ' + res.status);
    const total = Number(res.headers.get('content-length')) || asset.size || 0;
    const out = fs.createWriteStream(target);
    const reader = res.body.getReader();
    let got = 0, lastPct = -1;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      got += value.length;
      if (!out.write(Buffer.from(value))) await new Promise(r => out.once('drain', r));
      const pct = total ? Math.floor(got / total * 100) : 0;
      if (pct !== lastPct && w && !w.isDestroyed()) { lastPct = pct; w.setProgressBar(total ? got / total : 2); w.setTitle(`22-clips: downloading update ${pct}%`); }
    }
    await new Promise((r, j) => out.end(e => e ? j(e) : r()));
    if (asset.size && fs.statSync(target).size !== asset.size) throw new Error('download incomplete');
  } catch (e) {
    try { fs.unlinkSync(target); } catch {}
    const { response } = await box({ type: 'warning', title: 'Update', buttons: ['Open download page', 'Close'], message: "Couldn't download the update", detail: 'You can download it from the 22-clips page instead.' });
    if (response === 0) shell.openExternal(RELEASES_PAGE);
    return;
  } finally {
    if (w && !w.isDestroyed()) { w.setProgressBar(-1); w.setTitle(title); }
  }

  pendingInstaller = target;
  const { response } = await box({
    type: 'info', title: 'Update ready', buttons: ['Restart and install', 'Install when I close 22-clips'], defaultId: 0, noLink: true,
    message: `22-clips ${version} is ready to install`,
    detail: 'Export anything you are working on first. Your edit is not saved when 22-clips closes.'
  });
  if (response === 0) app.quit();
}

// Start the installer only once the app is really closing, so unsaved work gets its warning first.
app.on('will-quit', () => {
  if (!pendingInstaller || !fs.existsSync(pendingInstaller)) return;
  try { const p = spawn(pendingInstaller, [], { detached: true, stdio: 'ignore' }); p.on('error', () => {}); p.unref(); } catch {}
  pendingInstaller = null;
});

function init(winGetter) {
  getWin = winGetter;
  setTimeout(() => checkForUpdates({ manual: false }), 5000); // quietly check a few seconds after start
}

module.exports = { init, checkForUpdates, isNewer };
