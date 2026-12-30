// Finding an on-screen graphic (like a game's "HOME RUN!" banner) in small grayscale frames.
// Used by the editor page (window.Match) and by the desktop side (require) for scanning long videos.
(function (root) {
  const FW = 320, FH = 180; // every frame is looked at in this size

  // Template from a box in a frame: zero-mean, unit-length so matching is brightness/contrast independent.
  function makeTemplate(frame, x, y, w, h) {
    const d = new Float32Array(w * h); let s = 0;
    for (let r = 0; r < h; r++) for (let c = 0; c < w; c++) { const v = frame[(y + r) * FW + x + c]; d[r * w + c] = v; s += v; }
    const mean = s / (w * h); let n = 0;
    for (let i = 0; i < d.length; i++) { d[i] -= mean; n += d[i] * d[i]; }
    n = Math.sqrt(n); if (n < 1e-6) return null;
    for (let i = 0; i < d.length; i++) d[i] /= n;
    return { w, h, data: d, contrast: n / Math.sqrt(w * h) };
  }
  // Normalized cross-correlation of the template at (x, y): 1 = identical, 0 = unrelated.
  function nccAt(frame, t, x, y) {
    const w = t.w, h = t.h, td = t.data, n = w * h;
    let s = 0, s2 = 0, dot = 0;
    for (let r = 0; r < h; r++) {
      let off = (y + r) * FW + x, k = r * w;
      for (let c = 0; c < w; c++, off++, k++) { const v = frame[off]; s += v; s2 += v * v; dot += v * td[k]; }
    }
    const vs = s2 - s * s / n;
    return vs > 1e-3 * n ? dot / Math.sqrt(vs) : 0;
  }
  // Best match inside a rectangle of top-left positions (coarse step, then exact around the best).
  function search(frame, t, x0, y0, x1, y1, step = 2, ystep = step) {
    x0 = Math.max(0, x0); y0 = Math.max(0, y0); x1 = Math.min(FW - t.w, x1); y1 = Math.min(FH - t.h, y1);
    let best = -1, bx = x0, by = y0;
    for (let y = y0; y <= y1; y += ystep) for (let x = x0; x <= x1; x += step) { const v = nccAt(frame, t, x, y); if (v > best) { best = v; bx = x; by = y; } }
    if (step > 1 || ystep > 1) {
      const cx = bx, cy = by;
      for (let y = Math.max(y0, cy - ystep + 1); y <= Math.min(y1, cy + ystep - 1); y++)
        for (let x = Math.max(x0, cx - step + 1); x <= Math.min(x1, cx + step - 1); x++) { const v = nccAt(frame, t, x, y); if (v > best) { best = v; bx = x; by = y; } }
    }
    return { score: best, x: bx, y: by };
  }
  // How well a smaller learned graphic matches somewhere inside a bigger one (1 = it's in there).
  function inside(big, t) {
    let best = -1; const n = t.w * t.h;
    for (let y = 0; y + t.h <= big.h; y++) for (let x = 0; x + t.w <= big.w; x++) {
      let s = 0, s2 = 0, dot = 0;
      for (let r = 0, k = 0; r < t.h; r++) for (let c = 0, o = (y + r) * big.w + x; c < t.w; c++, k++, o++) { const v = big.data[o]; s += v; s2 += v * v; dot += v * t.data[k]; }
      const vs = s2 - s * s / n; if (vs > 1e-9) best = Math.max(best, dot / Math.sqrt(vs));
    }
    return best;
  }
  // Score of one frame against a learned profile. The graphic shows up near the spots seen in the examples,
  // or anywhere else at the same height: baseball games put the HOME RUN banner on the left or the right
  // depending on which side the batter hits from, so one example covers both.
  function locate(frame, profile) {
    let best = { score: -1, ti: 0, x: 0, y: 0 };
    profile.templates.forEach((t, ti) => {
      const rows = [], take = r => { if (r.score > best.score) best = { score: r.score, ti, x: r.x, y: r.y }; };
      for (const [px, py] of t.pos) {
        take(search(frame, t, px - 4, py - 4, px + 4, py + 4, 1));
        if (!rows.some(y => Math.abs(y - py) <= 3)) rows.push(py);
      }
      if (best.score >= 0.9) return;   // already a clear match where it was taught
      for (const py of rows) take(search(frame, t, 0, py - 2, FW - t.w, py + 2, 2, 1));   // every row, every other column
    });
    return best;
  }
  // "Not a home run": a bigger picture around the match in a wrong clip (e.g. the same banner saying STRIKEOUT!).
  // A frame that looks like one of these around the match is not the moment.
  const NEG_CUT = 0.75;
  function makeNegative(frame, profile) {
    const b = locate(frame, profile), t = profile.templates[b.ti]; if (!t || b.score < 0.3) return null;
    const px = 6, py = Math.max(10, t.h);
    const X = Math.max(0, b.x - px), Y = Math.max(0, b.y - py), W = Math.min(FW, b.x + t.w + px) - X, H = Math.min(FH, b.y + t.h + py) - Y;
    const n = makeTemplate(frame, X, Y, W, H); if (!n) return null;
    return { ti: b.ti, ox: X - b.x, oy: Y - b.y, w: n.w, h: n.h, data: n.data };
  }
  function negScore(frame, profile, b) {
    let m = -1;
    for (const n of profile.neg || []) {
      if (n.ti !== b.ti) continue;
      const x = b.x + n.ox, y = b.y + n.oy, r = search(frame, n, x - 3, y - 3, x + 3, y + 3, 1);
      if (r.score > m) m = r.score;
    }
    return m;
  }
  function frameScore(frame, profile) {
    const b = locate(frame, profile);
    if (profile.neg && profile.neg.length && b.score >= 0.5 && negScore(frame, profile, b) >= NEG_CUT) return Math.min(b.score, 0.3);
    return b.score;
  }

  // ---------- score bug ----------
  // The user draws one box around the whole score bug. findScore looks through a few pictures of it and works out which
  // two numbers are the score; scoreTracker then reads those two numbers through a whole video.
  const D = typeof module !== 'undefined' && module.exports ? require('./digits.js') : root.Digits;
  const MAXS = 30;   // scores 0..29
  // Every number (one or two digits) in a picture. levels = [[brightness, 1 for light numbers | -1 for dark ones], ...]
  function numbersIn(px, w, h, levels, minH, maxH, sure = 0.6) {
    let ds = [];
    for (const [lv, sign] of levels) for (const s of D.shapes(px, w, h, lv, sign, minH, maxH)) {
      const p = D.classify(D.glyph(px, w, s, sign)); let v = 0; for (let i = 1; i < 10; i++) if (p[i] > p[v]) v = i;
      if (p[v] >= sure) ds.push({ ...s, sign, v, p: p[v], probs: p });
    }
    // the same digit found at several brightness levels: keep the clearest look
    ds.sort((a, b) => b.p - a.p);
    const keep = [];
    for (const d of ds) if (!keep.some(k => Math.min(k.x + k.w, d.x + d.w) > Math.max(k.x, d.x) && Math.min(k.y + k.h, d.y + d.h) > Math.max(k.y, d.y))) keep.push(d);
    keep.sort((a, b) => a.x - b.x);
    // digits side by side make one number
    const out = [], used = new Set();
    for (const a of keep) {
      if (used.has(a)) continue; used.add(a);
      const run = [a];
      for (const b of keep) { const l = run[run.length - 1]; if (used.has(b) || b.sign !== a.sign) continue;
        if (b.x - (l.x + l.w) < 0.35 * a.h && b.x >= l.x + l.w && Math.abs(b.y - a.y) < 0.15 * a.h && Math.abs(b.h - a.h) < 0.15 * a.h + 1) { run.push(b); used.add(b); } }
      if (run.length > 2) continue;
      const e = run[run.length - 1], hh = Math.max(...run.map(d => d.h));
      out.push({ cx: (a.x + e.x + e.w) / 2, cy: run.reduce((s, d) => s + d.y + d.h / 2, 0) / run.length, h: hh, w: e.x + e.w - a.x, sign: a.sign,
        v: run.reduce((s, d) => s * 10 + d.v, 0), p: Math.min(...run.map(d => d.p)), probs: run.length === 1 ? a.probs : null });
    }
    return out;
  }
  const FIND_LEVELS = [[100, 1], [130, 1], [160, 1], [190, 1], [215, 1], [110, -1], [80, -1], [50, -1]];
  // frames: pictures (cw x ch) of the boxed bug from different moments, in order. Returns the two score boxes, best first:
  // { boxes: [{cx, cy, h, sign}, {...}], numbers: every number spot seen }, or boxes null when there's no pair that looks like a score.
  function findScore(frames, cw, ch) {
    const spots = [];
    frames.forEach((f, k) => {
      for (const n of numbersIn(f, cw, ch, FIND_LEVELS, 9, ch * 0.7, 0.8)) {
        let s = spots.find(s => s.sign === n.sign && Math.abs(s.cx - n.cx) < 0.35 * s.h && Math.abs(s.cy - n.cy) < 0.2 * s.h && Math.abs(s.h - n.h) < 0.18 * s.h);
        if (!s) spots.push(s = { cx: n.cx, cy: n.cy, h: n.h, sign: n.sign, at: [] });
        if (s.at.length && s.at[s.at.length - 1].k === k) continue;
        s.at.push({ k, v: n.v, cx: n.cx, cy: n.cy, h: n.h });
      }
    });
    const med = a => a.sort((x, y) => x - y)[a.length >> 1];
    for (const s of spots) { s.cx = med(s.at.map(a => a.cx)); s.cy = med(s.at.map(a => a.cy)); s.h = med(s.at.map(a => a.h)); }
    const most = Math.max(0, ...spots.map(s => s.at.length)), real = spots.filter(s => s.at.length >= most * 0.3);
    const big = Math.max(1, ...real.map(s => s.h));
    let best = null, bs = -Infinity;
    for (const a of real) for (const b of real) {
      if (a === b || Math.abs(a.h - b.h) > 0.15 * Math.max(a.h, b.h) + 1) continue;
      const h = (a.h + b.h) / 2, dx = b.cx - a.cx, dy = b.cy - a.cy;
      const row = Math.abs(dy) < 0.2 * h && dx > 1.8 * h, col = Math.abs(dx) < 0.45 * h && dy > 1.05 * h && dy < 4 * h;
      if (!row && !col) continue;
      // Scores only go up, until both go back down for a new game. Counts, outs and innings jump around.
      const bv = new Map(b.at.map(x => [x.k, x.v])), both = a.at.filter(x => bv.has(x.k)).map(x => [x.v, bv.get(x.k)]);
      if (!both.length) continue;
      let odd = 0, moves = 0;
      for (let i = 1; i < both.length; i++) { const [p, q] = both[i - 1], [r, s] = both[i]; if (p !== r || q !== s) moves++; if ((r < p || s < q) && r + s > 0) odd++; }
      const score = 1.5 * h / big + both.length / most + (col ? 0.3 : 0) - 3 * odd / Math.max(4, both.length) - 0.5 * moves / Math.max(4, both.length);
      if (score > bs) { bs = score; best = [a, b]; }
    }
    const strip = s => ({ cx: s.cx, cy: s.cy, h: s.h, sign: s.sign });
    return { boxes: best && best.map(strip), numbers: real.map(strip) };
  }
  // The number at one score spot: { v, p, probs? } or null when there's none (bug hidden, or a banner over it).
  function readScore(frame, cw, ch, b) {
    const x0 = Math.max(0, Math.floor(b.cx - 1.2 * b.h)), x1 = Math.min(cw, Math.ceil(b.cx + 1.2 * b.h)), y0 = Math.max(0, Math.floor(b.cy - 0.85 * b.h)), y1 = Math.min(ch, Math.ceil(b.cy + 0.85 * b.h));
    const w = x1 - x0, h = y1 - y0, px = new Uint8Array(w * h); let lo = 255, hi = 0;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const v = px[y * w + x] = frame[(y0 + y) * cw + x0 + x]; if (v < lo) lo = v; if (v > hi) hi = v; }
    if (hi - lo < 40) return null;
    const lv = q => [b.sign > 0 ? lo + (hi - lo) * q : hi - (hi - lo) * q, b.sign];
    let best = null;
    for (const n of numbersIn(px, w, h, [lv(0.45), lv(0.6), lv(0.72), lv(0.82)], Math.max(6, b.h * 0.8), b.h * 1.2 + 1)) {
      n.cx += x0; n.cy += y0;
      if (Math.abs(n.cy - b.cy) > 0.25 * b.h || Math.abs(n.cx - b.cx) > 0.6 * b.h) continue;
      if (n.v < MAXS && (!best || Math.abs(n.cx - b.cx) < Math.abs(best.cx - b.cx))) best = n;
    }
    return best;
  }
  // Reads both numbers in every picture, then finds the most sensible story of the game through all of it:
  // scores hold for a while, go up one team at a time, and go back to 0-0 for a new game. A misread or a banner can't break it.
  // prof.spots: places the bug can be (MVP 2005 moves it to the other side for left- and right-handed batters).
  // step gets one picture per spot; the first spot where both numbers read wins.
  function scoreTracker(prof) {
    const spots = prof.spots || [prof], bins = [], seen = []; let shown = 0, hidden = 0;
    function step(frames, t) {
      if (!Array.isArray(frames)) frames = [frames];
      let r = null;
      for (let j = 0; j < spots.length && !r; j++) {
        const sp = spots[j], fr = frames[j]; if (!fr) continue;
        const q = sp.boxes.map(b => readScore(fr, sp.cw, sp.ch, b));
        if (q.every(Boolean)) r = q;
      }
      if (!r) { hidden++; return; }
      shown++; seen.push([t, r[0].v, r[1].v]);
      const s = Math.floor(t); let bin = bins[bins.length - 1];
      if (!bin || bin.s !== s) bins.push(bin = { s, t0: t, n: 0, e: [new Float32Array(MAXS), new Float32Array(MAXS)] });
      bin.n++; bin.t1 = t;
      r.forEach((x, i) => { for (let v = 0; v < MAXS; v++) bin.e[i][v] += Math.log(0.9 * (x.probs ? (v < 10 ? x.probs[v] : 0) : v === x.v ? x.p : 0) + 0.003); });
    }
    function finish() {
      const M = MAXS, N = M * M, T = bins.length, events = [];
      if (!T) return events;
      const WT = 0.55, UP = 5, JUMP = 14, NEW = 10, ANY = 25;
      let cur = new Float64Array(N), nxt = new Float64Array(N); const back = [];
      const emit = (b, a, c) => WT * (b.e[0][a] + b.e[1][c]) / Math.max(1, b.n / 3);
      for (let a = 0; a < M; a++) for (let c = 0; c < M; c++) cur[a * M + c] = emit(bins[0], a, c);
      for (let k = 1; k < T; k++) {
        const bk = new Uint16Array(N); let gi = 0; for (let i = 1; i < N; i++) if (cur[i] > cur[gi]) gi = i;
        const colBest = new Int32Array(M).fill(-1);
        for (let a = 0; a < M; a++) { let rowBest = -1; for (let c = 0; c < M; c++) {
          const i = a * M + c; let v = cur[i], from = i; const tryIt = (j, cost) => { if (cur[j] - cost > v) { v = cur[j] - cost; from = j; } };
          for (let d = 1; d <= 4; d++) { if (a >= d) tryIt(i - d * M, UP + 0.15 * d); if (c >= d) tryIt(i - d, UP + 0.15 * d); }
          if (rowBest >= 0) tryIt(rowBest, JUMP); if (colBest[c] >= 0) tryIt(colBest[c], JUMP);
          tryIt(gi, i === 0 ? NEW : ANY);
          nxt[i] = v + emit(bins[k], a, c); bk[i] = from;
          if (rowBest < 0 || cur[i] > cur[rowBest]) rowBest = i; if (colBest[c] < 0 || cur[i] > cur[colBest[c]]) colBest[c] = i;
        } }
        back.push(bk); [cur, nxt] = [nxt, cur];
      }
      let i = 0; for (let j = 1; j < N; j++) if (cur[j] > cur[i]) i = j;
      const path = new Array(T); path[T - 1] = i; for (let k = T - 2; k >= 0; k--) path[k] = i = back[k][i];
      const sc = p => [Math.floor(p / M), p % M];
      for (let k = 1; k < T; k++) {
        if (path[k] === path[k - 1]) continue;
        const from = sc(path[k - 1]), to = sc(path[k]);
        // the change happened right after the old score was last seen
        let t = bins[k - 1].t1;
        for (let j = seen.length - 1; j >= 0; j--) { if (seen[j][0] > bins[k].t1) continue; if (seen[j][0] < bins[k - 1].t0) break; if (seen[j][1] === from[0] && seen[j][2] === from[1]) { t = seen[j][0]; break; } }
        const up = [to[0] > from[0], to[1] > from[1]];
        if (to[0] < from[0] || to[1] < from[1]) events.push({ kind: 'game', t, from, to });
        else events.push({ kind: 'score', t, from, to, team: up[0] && up[1] ? null : up[0] ? 0 : 1 });
      }
      return events;
    }
    return { step, finish, stats: () => ({ shown, hidden, first: seen.length ? seen[0].slice(1) : null }) };
  }
  const api = { scoreTracker, findScore, readScore, numbersIn, FIND_LEVELS, FW, FH, makeTemplate, nccAt, search, inside, locate, frameScore, makeNegative, negScore, NEG_CUT };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Match = api;
})(this);
