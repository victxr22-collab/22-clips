// Reads small score numbers (0-9) in grayscale pictures: finds letter-like shapes, and a tiny neural net says which digit each one is.
// Used by match.js to read a game's score bug. The net's weights are in digits-net.js.
(function (root) {
  const GW = 16, GH = 20;   // every shape is looked at in this size

  // Connected shapes lighter (sign 1) or darker (sign -1) than a level, inside a w x h picture.
  function shapes(px, w, h, level, sign, minH, maxH) {
    const N = w * h, seen = new Uint8Array(N), stack = new Int32Array(N), out = [];
    const on = i => sign > 0 ? px[i] >= level : px[i] <= level;
    for (let s = 0; s < N; s++) {
      if (seen[s] || !on(s)) continue;
      let top = 0, x0 = w, x1 = 0, y0 = h, y1 = 0, n = 0; stack[top++] = s; seen[s] = 1;
      while (top) {
        const i = stack[--top], x = i % w, y = (i - x) / w; n++;
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
        if (x > 0 && !seen[i - 1] && on(i - 1)) { seen[i - 1] = 1; stack[top++] = i - 1; }
        if (x < w - 1 && !seen[i + 1] && on(i + 1)) { seen[i + 1] = 1; stack[top++] = i + 1; }
        if (y > 0 && !seen[i - w] && on(i - w)) { seen[i - w] = 1; stack[top++] = i - w; }
        if (y < h - 1 && !seen[i + w] && on(i + w)) { seen[i + w] = 1; stack[top++] = i + w; }
      }
      const bw = x1 - x0 + 1, bh = y1 - y0 + 1;
      if (bh < minH || bh > maxH || bw > bh * 1.35 || bw < bh * 0.12 || n < bw * bh * 0.2) continue;
      if (x0 === 0 || y0 === 0 || x1 === w - 1 || y1 === h - 1) continue;   // runs off the edge: part of something bigger
      out.push({ x: x0, y: y0, w: bw, h: bh });
    }
    return out;
  }
  // One shape as a GW x GH picture: full height, width kept in proportion, ink = 1, background = 0.
  function glyph(px, w, b, sign) {
    const g = new Float32Array(GW * GH), k = b.h / GH, gw = Math.min(GW, b.w / k), kx = b.w / gw, ox = (GW - gw) / 2;
    let lo = 255, hi = 0;
    for (let y = b.y; y < b.y + b.h; y++) for (let x = b.x; x < b.x + b.w; x++) { const v = px[y * w + x]; if (v < lo) lo = v; if (v > hi) hi = v; }
    const span = Math.max(1, hi - lo);
    const at = (x, y) => { x = x < b.x ? b.x : x > b.x + b.w - 1 ? b.x + b.w - 1 : x; y = y < b.y ? b.y : y > b.y + b.h - 1 ? b.y + b.h - 1 : y; return px[y * w + x]; };
    for (let r = 0; r < GH; r++) for (let c = 0; c < GW; c++) {
      if (c + 0.5 < ox || c + 0.5 > ox + gw) continue;
      const fx = b.x + (c + 0.5 - ox) * kx - 0.5, fy = b.y + (r + 0.5) * k - 0.5, xi = Math.floor(fx), yi = Math.floor(fy), ax = fx - xi, ay = fy - yi;
      const v = (at(xi, yi) * (1 - ax) + at(xi + 1, yi) * ax) * (1 - ay) + (at(xi, yi + 1) * (1 - ax) + at(xi + 1, yi + 1) * ax) * ay;
      g[r * GW + c] = sign > 0 ? (v - lo) / span : (hi - v) / span;
    }
    return g;
  }
  let net = null;
  const setNet = n => { net = n; };
  // Chances of 0..9, and at [10] of "not a number".
  function classify(g) {
    let a = g;
    for (let l = 0; l < net.length; l++) {
      const { W, B, i: ni, o: no } = net[l], out = new Float32Array(no);
      for (let o = 0; o < no; o++) { let s = B[o]; for (let i = 0, k = o * ni; i < ni; i++) s += W[k + i] * a[i]; out[o] = l < net.length - 1 ? Math.max(0, s) : s; }
      a = out;
    }
    let mx = -Infinity, s = 0; for (const v of a) mx = Math.max(mx, v);
    for (let i = 0; i < a.length; i++) s += a[i] = Math.exp(a[i] - mx);
    for (let i = 0; i < a.length; i++) a[i] /= s;
    return a;
  }
  // Weights come as { dims: [320, 48, 11], scale: [..], data: base64 of int8 }.
  function loadNet(o) {
    const bin = typeof Buffer !== 'undefined' ? Buffer.from(o.data, 'base64') : Uint8Array.from(atob(o.data), c => c.charCodeAt(0));
    let p = 0, s = 0; const layers = [], take = (n, k) => { const a = new Float32Array(n); for (let i = 0; i < n; i++) a[i] = (bin[p++] << 24 >> 24) * k; return a; };
    for (let l = 0; l + 1 < o.dims.length; l++) { const i = o.dims[l], n = o.dims[l + 1]; layers.push({ i, o: n, W: take(i * n, o.scale[s++]), B: take(n, o.scale[s++]) }); }
    setNet(layers);
  }
  const api = { GW, GH, shapes, glyph, classify, loadNet };
  if (typeof module !== 'undefined' && module.exports) { module.exports = api; try { loadNet(require('./digits-net.js')); } catch {} } else { root.Digits = api; if (root.DIGITS_NET) loadNet(root.DIGITS_NET); }
})(this);
