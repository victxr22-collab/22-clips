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
  function search(frame, t, x0, y0, x1, y1, step = 2) {
    x0 = Math.max(0, x0); y0 = Math.max(0, y0); x1 = Math.min(FW - t.w, x1); y1 = Math.min(FH - t.h, y1);
    let best = -1, bx = x0, by = y0;
    for (let y = y0; y <= y1; y += step) for (let x = x0; x <= x1; x += step) { const v = nccAt(frame, t, x, y); if (v > best) { best = v; bx = x; by = y; } }
    if (step > 1) {
      const cx = bx, cy = by;
      for (let y = Math.max(y0, cy - step + 1); y <= Math.min(y1, cy + step - 1); y++)
        for (let x = Math.max(x0, cx - step + 1); x <= Math.min(x1, cx + step - 1); x++) { const v = nccAt(frame, t, x, y); if (v > best) { best = v; bx = x; by = y; } }
    }
    return { score: best, x: bx, y: by };
  }
  // Score of one frame against a learned profile: the graphic shows up near the spots seen in the examples,
  // or at the mirror spot on the other side of the screen (baseball games put the HOME RUN animation on the
  // left or the right depending on which side the batter hits from), so one example covers both.
  function frameScore(frame, profile) {
    let best = -1;
    for (const t of profile.templates) for (const [px, py] of t.pos) {
      let r = search(frame, t, px - 4, py - 4, px + 4, py + 4, 2);
      if (r.score > best) best = r.score;
      const mx = FW - px - t.w;
      if (Math.abs(mx - px) > 8 && !t.pos.some(([qx, qy]) => Math.abs(qx - mx) <= 12 && Math.abs(qy - py) <= 6)) {
        r = search(frame, t, mx - 12, py - 6, mx + 12, py + 6, 2);
        if (r.score > best) best = r.score;
      }
    }
    return best;
  }
  const api = { FW, FH, makeTemplate, nccAt, search, frameScore };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Match = api;
})(this);
