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
  // Watches the score numbers in a cropped picture of the game's score bug (any size: cw x ch, grayscale).
  // prof = { cw, ch, boxes: [{x, y, w, h}] (one per team's score), anchors: [{x, y, w, h, data}] (steady parts of the bug) }.
  // The numbers count only while every steady part is on screen (not during replays, inning breaks, menus).
  // A number that changes and then holds for `hold` seconds is a new score. Only one team scores on a play,
  // so when every team's number changes at the same moment it's a new game (the score went back to 0-0).
  function patch(frame, cw, b, dx = 0, dy = 0) {
    const d = new Float32Array(b.w * b.h); let s = 0;
    for (let r = 0; r < b.h; r++) for (let c = 0; c < b.w; c++) { const v = frame[(b.y + dy + r) * cw + b.x + dx + c]; d[r * b.w + c] = v; s += v; }
    const mean = s / d.length; let n = 0;
    for (let i = 0; i < d.length; i++) { d[i] -= mean; n += d[i] * d[i]; }
    n = Math.sqrt(n); if (n / Math.sqrt(d.length) < 6) return null;   // flat: the number is mid-animation or hidden
    for (let i = 0; i < d.length; i++) d[i] /= n;
    return d;
  }
  const dotp = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s; };
  function anchorScore(frame, cw, ch, a) {
    let best = -1;
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
      if (a.x + dx < 0 || a.y + dy < 0 || a.x + dx + a.w > cw || a.y + dy + a.h > ch) continue;
      const p = patch(frame, cw, a, dx, dy); if (p) best = Math.max(best, dotp(p, a.data));
    }
    return best;
  }
  // how alike two looks of one box are, allowing the bug to sit up to 2 px off (it nudges after some animations)
  function lookSim(a, b, w, h, m = 2) {
    if (w <= 2 * m + 2 || h <= 2 * m + 2) return dotp(a, b);
    const iw = w - 2 * m, ih = h - 2 * m, n = iw * ih, A = new Float32Array(n), B = new Float32Array(n);
    const norm = d => { let s = 0; for (const v of d) s += v; const mu = s / d.length; let q = 0; for (let i = 0; i < d.length; i++) { d[i] -= mu; q += d[i] * d[i]; } q = Math.sqrt(q) || 1; for (let i = 0; i < d.length; i++) d[i] /= q; };
    for (let r = 0; r < ih; r++) for (let c = 0; c < iw; c++) A[r * iw + c] = a[(r + m) * w + c + m];
    norm(A); let best = -1;
    for (let dy = -m; dy <= m; dy++) for (let dx = -m; dx <= m; dx++) {
      for (let r = 0; r < ih; r++) for (let c = 0; c < iw; c++) B[r * iw + c] = b[(r + m + dy) * w + c + m + dx];
      norm(B); best = Math.max(best, dotp(A, B));
    }
    return best;
  }
  function scoreTracker(prof, opt = {}) {
    const SAME = opt.same ?? 0.9, HOLD = opt.hold ?? 1.5, MINSEG = opt.minSeg ?? 6, ANCHOR = opt.anchor ?? 0.7, TOGETHER = opt.together ?? 5;
    // per team: runs of frames where the number looks the same
    const boxes = prof.boxes.map(b => ({ ...b, runs: [], cur: null }));
    let shown = 0, hidden = 0;
    const unit = d => { let n = 0; for (const v of d) n += v * v; n = Math.sqrt(n) || 1; return d.map(v => v / n); };
    // a run's look is the average of its frames, so one blurry frame at either end doesn't decide it
    const close = b => { if (b.cur && b.cur.t1 - b.cur.t0 >= HOLD && b.cur.n >= 2) b.runs.push({ ...b.cur, look: unit(b.cur.sum) }); b.cur = null; };
    function step(frame, t) {
      const vis = prof.anchors.every(a => anchorScore(frame, prof.cw, prof.ch, a) >= ANCHOR);
      if (!vis) { hidden++; return; }   // the bug isn't on screen: skip, don't break what we were watching
      shown++;
      for (const b of boxes) {
        let p = null, best = -2;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          if (b.x + dx < 0 || b.y + dy < 0 || b.x + dx + b.w > prof.cw || b.y + dy + b.h > prof.ch) continue;
          const q = patch(frame, prof.cw, b, dx, dy); if (!q) continue;
          const v = b.cur ? dotp(q, b.cur.look) : -(Math.abs(dx) + Math.abs(dy)); if (v > best) { best = v; p = q; }   // a new number starts from the box as drawn
        }
        if (!p) { close(b); continue; }
        if (b.cur && best >= SAME) { b.cur.t1 = t; b.cur.n++; for (let i = 0; i < p.length; i++) b.cur.sum[i] += p[i]; }
        else { close(b); b.cur = { look: p, sum: Float32Array.from(p), t0: t, t1: t, n: 1 }; }
      }
    }
    function finish() {
      const changes = [];   // { t, team }
      boxes.forEach((b, bi) => {
        close(b);
        // a look that lasts only a few seconds is a banner or animation over the number, not a score
        const segs = [];
        for (const r of b.runs) {
          if (r.t1 - r.t0 < MINSEG) continue;
          const last = segs[segs.length - 1];
          if (last && lookSim(last.look, r.look, b.w, b.h) >= SAME) last.t1 = r.t1; else segs.push({ ...r });
        }
        for (let i = 1; i < segs.length; i++) changes.push({ t: segs[i - 1].t1, team: bi, look: segs[i].look, w: b.w, h: b.h, gap: segs[i].t0 - segs[i - 1].t1 });
      });
      changes.sort((x, y) => x.t - y.t);
      // only one team scores on a play: every team's number changing together to the same number means a new game (0-0)
      const events = [], used = new Set(), nb = boxes.length;
      for (let i = 0; i < changes.length; i++) {
        if (used.has(i)) continue;
        const grp = [i];
        for (let j = i + 1; j < changes.length && changes[j].t - changes[i].t <= TOGETHER; j++) if (!used.has(j) && !grp.some(k => changes[k].team === changes[j].team)) grp.push(j);
        // ...when every team then shows the same number (0 and 0), or after a long break (menus between games)
        if (nb > 1 && grp.length === nb && (grp.every(k => (changes[k].w !== changes[grp[0]].w || changes[k].h !== changes[grp[0]].h ? dotp(changes[k].look, changes[grp[0]].look) : lookSim(changes[k].look, changes[grp[0]].look, changes[k].w, changes[k].h)) >= SAME) || grp.every(k => changes[k].gap >= 15))) { grp.forEach(k => used.add(k)); events.push({ kind: 'game', t: changes[i].t }); }
        else { used.add(i); events.push({ kind: 'score', t: changes[i].t, team: changes[i].team }); }
      }
      return events;
    }
    return { step, finish, stats: () => ({ shown, hidden }), boxes };
  }
  function makeAnchor(frame, cw, x, y, w, h) {
    const d = patch(frame, cw, { x, y, w, h }); return d ? { x, y, w, h, data: d } : null;
  }
  const api = { scoreTracker, makeAnchor, anchorScore, FW, FH, makeTemplate, nccAt, search, inside, locate, frameScore, makeNegative, negScore, NEG_CUT };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Match = api;
})(this);
