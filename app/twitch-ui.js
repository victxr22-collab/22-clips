// The "My Twitch clips" window, shared by the desktop editor and the phone version.
// TwitchUI.open(onFile) shows it; onFile gets the chosen clip as a file the page can import.
(function () {
  const T = window.Twitch, N = window.native && window.native.twitch;
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const len = s => { s = Math.round(s); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };

  // Desktop app: the sign-in and downloads live on the desktop side, so this page never sees the Twitch key.
  // Phone and browser: everything happens right here.
  function web() {
    const KEY = '22clips-twitch';
    const tw = T.create({ fetch: (...a) => fetch(...a), store: {
      get: () => { try { return JSON.parse(localStorage.getItem(KEY)); } catch (e) { return null; } },
      set: a => { try { a ? localStorage.setItem(KEY, JSON.stringify(a)) : localStorage.removeItem(KEY); } catch (e) {} } } });
    let stop = null;
    return { ...tw, async download(clip, onProgress) {
      const url = await tw.videoUrl(clip.id); stop = new AbortController();
      let r;
      try { r = await fetch(url, { signal: stop.signal }); if (!r.ok) throw new Error('HTTP ' + r.status); }
      catch (e) { if (e.name === 'AbortError') throw Object.assign(new Error('Cancelled'), { code: 'cancelled' }); throw Object.assign(new Error('blocked'), { code: 'blocked', url }); }
      const parts = [];
      try { await T.readAll(r, onProgress, c => { parts.push(c); }); }
      catch (e) { if (e.name === 'AbortError') throw Object.assign(new Error('Cancelled'), { code: 'cancelled' }); throw e; }
      return new File(parts, T.fileName(clip), { type: 'video/mp4' });
    }, stopDownload() { if (stop) stop.abort(); } };
  }
  // Errors lose their code on the way from the desktop side, so it sends {error, code} instead.
  const un = p => p.then(r => { if (r && r.error) throw Object.assign(new Error(r.error), { code: r.code }); return r && r.value; });
  const desktop = () => ({
    start: () => un(N.start()), wait: () => un(N.wait()), cancel: () => N.cancel(), check: () => un(N.check()), clips: o => un(N.clips(o)), logout: () => un(N.logout()),
    download: (clip, onP) => un(N.download(clip, onP)).then(f => ({ name: f.name, localPath: f.path, localUrl: 'clips://local/' + f.token, size: f.size, type: '' })),
    stopDownload: () => N.stopDownload()
  });
  const B = N ? desktop() : web();

  const css = `
#tw{position:fixed;inset:0;z-index:300;background:rgba(0,0,0,.7);display:flex;align-items:center;justify-content:center}
#tw[hidden],#tw [hidden]{display:none!important}
#tw .tw-win{background:var(--panel);border:1px solid var(--line2);border-radius:16px;width:min(920px,94vw);height:min(720px,90vh);display:flex;flex-direction:column;box-shadow:0 20px 80px rgba(0,0,0,.7);text-align:left}
#tw .tw-head{display:flex;align-items:center;gap:10px;padding:14px 16px;border-bottom:1px solid var(--line)}
#tw .tw-head b{flex:1;min-width:0;font-size:18px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#tw .tw-bar{display:flex;align-items:center;gap:8px;padding:10px 16px}
#tw .tw-bar select{flex:1;width:auto;min-width:0;max-width:260px}
#tw .tw-bar i{flex:1}
#tw .tw-body{flex:1;overflow:auto;padding:4px 16px 16px;-webkit-overflow-scrolling:touch}
#tw .tw-foot{padding:10px 16px calc(10px + env(safe-area-inset-bottom,0px));border-top:1px solid var(--line);text-align:center}
#tw a{color:#b9a8ff;font-weight:600}
#tw .tw-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(200px,1fr));gap:12px}
#tw .tw-clip{display:block;padding:0;overflow:hidden;text-align:left;border-radius:12px;height:auto;min-height:0;white-space:normal;background:var(--panel2);border:1px solid var(--line2)}
#tw .tw-clip:hover{border-color:var(--accent)}
#tw .tw-pic{position:relative;display:block;aspect-ratio:16/9;background:#000}
#tw .tw-pic img{width:100%;height:100%;object-fit:cover;display:block}
#tw .tw-pic em{position:absolute;right:6px;bottom:6px;font-style:normal;font-size:12px;font-weight:700;background:rgba(0,0,0,.75);color:#fff;border-radius:5px;padding:1px 6px}
#tw .tw-t{display:block;padding:8px 10px 0;font-weight:700;font-size:14px;line-height:1.3;overflow-wrap:anywhere}
#tw .tw-s{display:block;padding:2px 10px 10px;color:var(--mute);font-size:12.5px;font-weight:500}
#tw .tw-mid{min-height:100%;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;text-align:center;max-width:420px;margin:0 auto}
#tw .tw-mid p{margin:0;color:var(--mute)}
#tw .tw-mid h3{margin:0;font-size:19px;color:var(--text)}
#tw .tw-go{display:inline-flex;align-items:center;justify-content:center;min-height:46px;padding:10px 22px;border-radius:12px;background:#9146ff;border:1px solid #9146ff;color:#fff;font-weight:700;text-decoration:none;font-size:16px}
#tw .tw-code{font-size:26px;font-weight:800;letter-spacing:.14em;color:var(--text);user-select:text;-webkit-user-select:text}
#tw .tw-prog{width:100%;height:8px;border-radius:4px;background:var(--panel3);overflow:hidden}
#tw .tw-prog i{display:block;height:100%;width:0;background:var(--accent)}
@media (max-width:600px){#tw{align-items:flex-end}#tw .tw-win{width:100%;height:calc(100% - env(safe-area-inset-top,0px) - 12px);border-radius:18px 18px 0 0}#tw .tw-grid{grid-template-columns:1fr 1fr;gap:10px}}`;

  let el, onFile, clips = [], next = '', user = null, gen = 0;   // gen: answers that arrive after you moved on are ignored
  const q = s => el.querySelector(s);
  function build() {
    const st = document.createElement('style'); st.textContent = css; document.head.appendChild(st);
    el = document.createElement('div'); el.id = 'tw'; el.hidden = true;
    el.innerHTML = `<div class="tw-win" role="dialog" aria-modal="true" aria-label="My Twitch clips">
      <div class="tw-head"><b>My Twitch clips</b><button id="tw-x" aria-label="Close">✕</button></div>
      <div class="tw-bar" id="tw-bar"><select id="tw-days" aria-label="Which clips"><option value="7">Last 7 days</option><option value="30" selected>Last 30 days</option><option value="365">Last year</option><option value="0">All time (most watched)</option></select><i></i><button id="tw-out">Log out</button></div>
      <div class="tw-body" id="tw-body"></div>
      <div class="tw-foot" id="tw-foot"><a id="tw-dash" target="_blank" rel="noopener">Open my clips page on Twitch ↗</a></div></div>`;
    document.body.appendChild(el);
    q('#tw-x').onclick = close;
    el.addEventListener('pointerdown', e => { if (e.target === el) close(); });
    // the editor's own shortcuts (Space, S, Delete…) must not fire behind this window
    addEventListener('keydown', e => { if (el.hidden) return; if (e.key === 'Escape') close(); e.stopImmediatePropagation(); }, true);
    q('#tw-days').onchange = () => list();
    q('#tw-out').onclick = async () => { user = null; await B.logout().catch(() => {}); login(); };
  }
  const setDash = () => { q('#tw-dash').href = T.dashboardUrl(user && user.login); };
  function screen(html, signedIn) {
    q('#tw-bar').hidden = !signedIn; setDash(); q('#tw-foot').hidden = false;
    q('#tw-body').innerHTML = html; q('#tw-body').scrollTop = 0;
  }
  const mid = html => `<div class="tw-mid">${html}</div>`;
  const HOW = "On Twitch, open a clip and download it. Then come back here and open the file.";

  function close() { gen++; B.cancel(); B.stopDownload(); el.hidden = true; }
  async function open(cb) {
    if (!el) build();
    onFile = cb; el.hidden = false;
    if (!T.CLIENT_ID) {   // the login isn't set up: just the link
      screen(mid(`<h3>Get your clips from Twitch</h3><p>${HOW}</p><a class="tw-go" href="${T.dashboardUrl()}" target="_blank" rel="noopener">Open my clips page ↗</a>`));
      q('#tw-foot').hidden = true; return;
    }
    const g = ++gen; screen(mid('<p>Connecting to Twitch…</p>'));
    try { user = await B.check(); if (g !== gen) return; user ? list() : login(); }
    catch (e) { if (g === gen) e.code === 'signin' ? login() : fail(e, () => open(cb)); }
  }
  function fail(e, again, signedIn) {
    if (e.code === 'cancelled') return;
    if (e.code === 'signin') return login(e.message);
    screen(mid(`<h3>That didn't work</h3><p>${esc(e.message)}</p><button id="tw-again">Try again</button>`), signedIn);
    q('#tw-again').onclick = again;
  }
  function login(note) {
    gen++; B.cancel(); user = null;
    screen(mid(`<h3>See your own clips here</h3><p>${esc(note || 'Log in with Twitch, then pick any clip from your channel to edit it. 22-clips never sees your password.')}</p><button class="tw-go" id="tw-login">Log in with Twitch</button>`));
    q('#tw-login').onclick = connect;
  }
  async function connect() {
    const g = ++gen; screen(mid('<p>Connecting to Twitch…</p>'));
    try {
      const code = await B.start(); if (g !== gen) return;
      // a real link, because phones block pages that open by themselves
      screen(mid(`<h3>Approve 22-clips on Twitch</h3><p>Check that Twitch shows this code, and approve it. Then come back here.</p><div class="tw-code">${esc(code.userCode)}</div>
        <a class="tw-go" href="${esc(code.url)}" target="_blank" rel="noopener">Open Twitch ↗</a><p id="tw-wait">Waiting for Twitch…</p><button id="tw-cancel">Cancel</button>`));
      q('#tw-foot').hidden = true; q('#tw-cancel').onclick = () => login();
      const u = await B.wait(code); if (g !== gen) return;
      user = u; list();
    } catch (e) { if (g === gen) fail(e, connect); }
  }
  const card = (c, i) => `<button class="tw-clip" data-i="${i}"><span class="tw-pic"><img loading="lazy" alt="" src="${esc(/^https:/.test(c.thumb) ? c.thumb : '')}"><em>${len(c.duration)}</em></span><span class="tw-t">${esc(c.title)}</span><span class="tw-s">${new Date(c.created).toLocaleDateString()} · ${Number(c.views).toLocaleString()} view${c.views === 1 ? '' : 's'}</span></button>`;
  async function list(more) {
    const g = ++gen, days = +q('#tw-days').value;
    if (!more) { clips = []; next = ''; screen(mid('<p>Loading your clips…</p>'), true); }
    try {
      const r = await B.clips({ days, after: more ? next : '' }); if (g !== gen) return;
      const have = new Set(clips.map(c => c.id)); clips.push(...r.clips.filter(c => !have.has(c.id))); next = r.next;
      show();
    } catch (e) { if (g === gen) fail(e, () => list(more), true); }
  }
  function show() {
    const top = q('#tw-body').scrollTop, days = +q('#tw-days').value;
    if (!clips.length) return screen(mid(`<h3>No clips ${days ? 'from this time' : 'on your channel yet'}</h3><p>${days ? 'Pick a longer time above.' : 'Clips that you or your viewers make on your channel show up here.'}</p>`), true);
    screen(`<div class="tw-grid">${clips.map(card).join('')}</div>${next ? '<div style="text-align:center;margin-top:14px"><button id="tw-more">Show more</button></div>' : ''}`, true);
    q('#tw-body').scrollTop = top;
    q('.tw-grid').onclick = e => { const b = e.target.closest('[data-i]'); if (b) pick(clips[+b.dataset.i]); };
    if (next) q('#tw-more').onclick = e => { e.target.disabled = true; e.target.textContent = 'Loading…'; list(true); };
  }
  async function pick(clip) {
    const g = ++gen;
    screen(mid(`<h3>${esc(clip.title)}</h3><p>Getting your clip from Twitch…</p><div class="tw-prog"><i id="tw-p"></i></div><button id="tw-stop">Cancel</button>`));
    q('#tw-stop').onclick = () => { gen++; B.stopDownload(); show(); };
    try {
      const f = await B.download(clip, p => { if (g === gen) q('#tw-p').style.width = p * 100 + '%'; });
      if (g !== gen) return;
      close(); await onFile(f);
    } catch (e) {
      if (g !== gen) return;
      if (e.code !== 'blocked') return fail(e, () => pick(clip), true);
      // Twitch's file server may not let web pages read the video. Saving it and opening the file always works.
      screen(mid(`<h3>One more step</h3><p>This clip has to be saved first. Tap Save clip, then come back and open it from your files.</p>
        <a class="tw-go" href="${esc(e.url)}" target="_blank" rel="noopener">Save clip ↗</a><button id="tw-file">Open the saved clip</button><button id="tw-back">Back to my clips</button>`));
      q('#tw-file').onclick = () => { close(); document.querySelector('#file').click(); };
      q('#tw-back').onclick = () => { gen++; show(); };
    }
  }
  window.TwitchUI = { open };
})();
