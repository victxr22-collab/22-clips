// Twitch: sign in, list your own clips and get their video files.
// Used by the desktop side (require, in main.js) and by the phone/browser version (window.Twitch).
//
// Signing in uses Twitch's "device code" flow: Twitch gives us a short code, the user approves it on
// twitch.tv, and we ask Twitch every few seconds whether that has happened. It needs no server and no secret.
(function (root) {
  // From https://dev.twitch.tv/console/apps (Client Type must be "Public"). This id is not a secret.
  // If it is empty, 22-clips only offers the link to the Twitch clips page.
  const CLIENT_ID = '78mzxze6rd3fghn3epx9pjqdzzxhbb';
  const SCOPE = 'channel:manage:clips';   // the permission Twitch asks for to download clips of your own channel
  const ID = 'https://id.twitch.tv/oauth2/', API = 'https://api.twitch.tv/helix/';
  const DASHBOARD = 'https://dashboard.twitch.tv/';
  const DAY = 864e5, CHECK_EVERY = 36e5;   // Twitch wants signed-in apps to check the sign-in every hour

  const err = (code, message) => Object.assign(new Error(message), { code });
  const dashboardUrl = login => DASHBOARD + (/^\w{1,40}$/.test(login || '') ? `u/${login}/` : '') + 'content/clips';
  // A file name that works on Windows and iPhone. tag adds the end of the clip id, so two saved clips with the same title stay apart.
  function fileName(clip, tag) {
    const t = String(clip.title || '').replace(/[\\/:*?"<>|\x00-\x1f]+/g, ' ').replace(/\s+/g, ' ').replace(/^[. ]+|[. ]+$/g, '');
    return ([...t].slice(0, 60).join('').trim() || 'Twitch clip') + (tag ? ' [' + String(clip.id).replace(/[^\w-]/g, '').slice(-8) + ']' : '') + '.mp4';
  }

  // fetch: how to reach the internet. store: {get() -> object or null, set(object or null)} keeps the sign-in.
  function create({ fetch, store, clientId = CLIENT_ID, now = Date.now, sleep = ms => new Promise(r => setTimeout(r, ms)) }) {
    let auth = store.get() || null, pending = 0, refreshing = null;
    const save = a => { auth = a; store.set(a); };
    const reach = async (url, opt) => { try { return await fetch(url, opt); } catch (e) { throw err('network', "Couldn't reach Twitch. Check your internet and try again."); } };
    const body = async r => { try { return await r.json(); } catch (e) { return {}; } };
    const post = async (path, params) => {
      const r = await reach(ID + path, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(params).toString() });
      return { ok: r.ok, status: r.status, j: await body(r) };
    };
    const signedOut = () => err('signin', 'Please log in to Twitch again.');

    // Step 1: get a code. The user opens `url` on twitch.tv and approves it.
    async function start() {
      if (!clientId) throw err('setup', "Twitch login isn't set up yet.");
      pending++;
      const { ok, j } = await post('device', { client_id: clientId, scopes: SCOPE });
      if (!ok || !j.device_code) throw err('twitch', 'Twitch refused the login' + (j.message ? ': ' + j.message : '.'));
      if (!/^https:\/\/(www\.)?twitch\.tv\//.test(j.verification_uri)) throw err('twitch', 'Twitch sent an unexpected login page.');
      return { url: j.verification_uri, userCode: j.user_code, deviceCode: j.device_code, interval: j.interval || 5, expires: now() + (j.expires_in || 1800) * 1000 };
    }
    // Step 2: wait until it's approved. Starting again or cancelling ends an older wait.
    async function wait(code) {
      const mine = pending;
      let gap = Math.max(1, code.interval) * 1000;
      while (now() < code.expires) {
        await sleep(gap);
        if (mine !== pending) throw err('cancelled', 'Cancelled');
        let r;
        // phones drop connections while the Twitch page is in front: keep trying
        try { r = await post('token', { client_id: clientId, scopes: SCOPE, device_code: code.deviceCode, grant_type: 'urn:ietf:params:oauth:grant-type:device_code' }); }
        catch (e) { if (e.code === 'network') continue; throw e; }
        if (mine !== pending) throw err('cancelled', 'Cancelled');
        if (r.ok && r.j.access_token) { save({ access: r.j.access_token, refresh: r.j.refresh_token }); return check(true); }
        const m = String(r.j.message || r.j.error || '');
        if (/slow_down/i.test(m)) gap += 5000;
        else if (r.status < 500 && !/authorization_pending/i.test(m)) throw err('twitch', /denied/i.test(m) ? 'The login was declined on Twitch.' : 'The Twitch login ran out. Please try again.');
      }
      throw err('twitch', 'The Twitch login ran out. Please try again.');
    }
    const cancel = () => { pending++; };

    // Twitch's renewal codes work once, so two requests must never renew at the same time.
    function refresh() {
      return refreshing || (refreshing = (async () => {
        const kept = store.get(); if (kept && auth && kept.refresh !== auth.refresh) { auth = kept; return; }   // another tab already renewed it
        if (!auth || !auth.refresh) { save(null); throw signedOut(); }
        const { ok, status, j } = await post('token', { client_id: clientId, grant_type: 'refresh_token', refresh_token: auth.refresh });
        if (!ok || !j.access_token) { if (status >= 500) throw err('twitch', 'Twitch is having trouble. Try again in a minute.'); save(null); throw signedOut(); }
        save({ ...auth, access: j.access_token, refresh: j.refresh_token || auth.refresh });
      })().finally(() => { refreshing = null; }));
    }
    // Who is signed in? Asks Twitch at most once an hour.
    async function check(force) {
      if (!auth) return null;
      if (!force && auth.user && now() - (auth.checked || 0) < CHECK_EVERY) return auth.user;
      const ask = () => reach(ID + 'validate', { headers: { Authorization: 'OAuth ' + auth.access } });
      let r = await ask();
      if (r.status === 401) { await refresh(); r = await ask(); }
      if (r.status === 401) { save(null); throw signedOut(); }
      if (!r.ok) throw err('twitch', 'Twitch is having trouble. Try again in a minute.');
      const j = await body(r);
      save({ ...auth, checked: now(), user: { id: j.user_id, login: j.login } });
      return auth.user;
    }
    async function api(path, params) {
      const user = await check(); if (!user) throw signedOut();
      const url = API + path + '?' + new URLSearchParams(params(user));
      const ask = () => reach(url, { headers: { Authorization: 'Bearer ' + auth.access, 'Client-Id': clientId } });
      let r = await ask();
      if (r.status === 401) { await refresh(); r = await ask(); }
      if (r.status === 401) { save(null); throw signedOut(); }
      if (r.status === 429) throw err('twitch', 'Too many requests to Twitch. Wait a minute and try again.');
      const j = await body(r);
      if (!r.ok) throw err('twitch', 'Twitch said no' + (j.message ? ': ' + j.message : ` (error ${r.status}).`));
      return j;
    }
    // Clips of the signed-in user's channel. days: only the last so many days, newest first (0 = all time).
    // Twitch always lists the most watched first, so "all time" comes a page at a time in that order.
    async function clips({ days = 0, after = '' } = {}) {
      const tidy = c => ({ id: c.id, title: c.title, thumb: c.thumbnail_url, duration: c.duration, views: c.view_count, created: c.created_at, by: c.creator_name });
      const range = days ? { started_at: new Date(now() - days * DAY).toISOString(), ended_at: new Date(now()).toISOString() } : {};
      const page = cur => api('clips', u => ({ broadcaster_id: u.id, first: '100', ...range, ...(cur ? { after: cur } : {}) }));
      let list = [], cur = after, n = 0;
      do {
        const j = await page(cur);
        list.push(...(j.data || []).map(tidy)); cur = (j.pagination && j.pagination.cursor) || '';
      } while (days && cur && ++n < 10);   // Twitch stops at about 1,000
      if (days) { const seen = new Set(); list = list.filter(c => !seen.has(c.id) && seen.add(c.id)).sort((a, b) => a.created < b.created ? 1 : -1); cur = ''; }
      return { clips: list, next: cur };
    }
    // A temporary link to a clip's video file.
    async function videoUrl(id) {
      if (!/^[\w-]{1,120}$/.test(id)) throw err('twitch', 'Unknown clip');
      const j = await api('clips/downloads', u => ({ editor_id: u.id, broadcaster_id: u.id, clip_id: id }));
      const d = (j.data || []).find(x => x.clip_id === id), url = d && (d.landscape_download_url || d.portrait_download_url);
      if (!url || !/^https:\/\//.test(url)) throw err('twitch', "Twitch doesn't have a video file for this clip.");
      return url;
    }
    async function logout() {
      const a = auth; cancel(); save(null);
      if (a) await post('revoke', { client_id: clientId, token: a.access }).catch(() => {});
    }
    return { start, wait, cancel, check, clips, videoUrl, logout };
  }

  // Reads a download piece by piece, so progress can be shown.
  async function readAll(res, onProgress, onChunk) {
    const total = +res.headers.get('content-length') || 0, rd = res.body.getReader(); let got = 0;
    for (;;) {
      const { done, value } = await rd.read(); if (done) break;
      await onChunk(value); got += value.length; if (onProgress && total) onProgress(Math.min(1, got / total));
    }
    if (!got || (total && !res.headers.get('content-encoding') && got < total)) throw err('network', 'The download stopped early. Try again.');
    return got;
  }

  const lib = { CLIENT_ID, create, dashboardUrl, fileName, readAll };
  if (typeof module !== 'undefined' && module.exports) module.exports = lib; else root.Twitch = lib;
})(this);
