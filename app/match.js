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
  const api = { FW, FH, makeTemplate, nccAt, search, locate, frameScore, makeNegative, negScore, NEG_CUT };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Match = api;
})(this);
