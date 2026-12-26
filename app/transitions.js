// Transitions between two clips, for the editor's preview (canvas) and its fast export (FFmpeg).
// A transition is centred on the cut and lasts N frames. Frame j is at progress p = j / N (0 = start, 1 = end).
// Each one is made of up to three parts, done the same way in the preview and the export:
//   mix: how the outgoing picture (A) turns into the incoming one (B): FFmpeg's xfade, redrawn here on a canvas
//   fx:  camera moves on the mixed picture: zoom, stretch, shake, spin, blur, motion blur, RGB split
//   ov:  graphics drawn on top (sports stingers, light leak, strobe, glitch bars), drawn by the canvas for both
(function (root) {
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const ease = x => { x = clamp(x, 0, 1); return x * x * (3 - 2 * x); };
  const peak = p => ease(1 - Math.abs(2 * p - 1));                 // 0 at both ends, 1 on the cut
  const hold = p => 0.5 + 4 * Math.pow(p - 0.5, 3);                 // fast in, nearly still on the cut, fast out
  const rnd = (s, j) => { const x = Math.sin(s * 12.9898 + j * 78.233) * 43758.5453; return x - Math.floor(x); };   // same "random" every time
  const GOLD = '#ffd400', NAVY = '#0d1530';

  // Sports stinger: slanted stripes sweep across and cover the screen on the cut.
  function slash(g, p, W, H) {
    const k = H * 0.35, Gw = W + 2 * k, Lx = -Gw - k + hold(p) * (W + Gw + 2 * k);
    const band = (a, b, col) => {
      const x0 = Lx + a * Gw, x1 = Lx + b * Gw;
      g.fillStyle = col; g.beginPath(); g.moveTo(x0 + k, 0); g.lineTo(x1 + k + 1, 0); g.lineTo(x1 + 1, H); g.lineTo(x0, H); g.closePath(); g.fill();
    };
    band(0, 0.05, '#fff'); band(0.05, 0.13, GOLD); band(0.13, 0.87, NAVY); band(0.87, 0.95, GOLD); band(0.95, 1, '#fff');
  }
  // Speed bars: bars fly in from alternate sides, meet on the cut, then fly out.
  function bars(g, p, W, H) {
    const n = 6, bh = H / n;
    for (let i = 0; i < n; i++) {
      const q = clamp(p + (i - (n - 1) / 2) * 0.025, 0, 1), dir = i % 2 ? -1 : 1, u = (2 * hold(q) - 1) * dir;   // -1..1 of the width
      const x = u * W * 1.08, y = Math.floor(i * bh), h = Math.ceil(bh) + 1, edge = Math.max(4, W * 0.012);
      g.fillStyle = i % 3 === 1 ? '#151d3d' : NAVY; g.fillRect(x, y, W, h);
      g.fillStyle = GOLD; g.fillRect(dir > 0 ? x + W - edge : x, y, edge, h);           // bright leading edge
      g.fillStyle = '#ffffff22'; g.fillRect(x, y, W, Math.max(2, h * 0.06));
    }
  }
  // Warm light leak that glows over a crossfade.
  function leak(g, p, W, H) {
    const a = peak(p), R = Math.max(W, H);
    if (a < 0.01) return;
    for (const [cx, cy, r, col] of [[0.15 + 0.7 * p, 0.3, 0.75, '255,140,30'], [0.85 - 0.5 * p, 0.75, 0.6, '255,60,40'], [0.5, 0.5, 0.45, '255,235,170']]) {
      const gr = g.createRadialGradient(cx * W, cy * H, 0, cx * W, cy * H, r * R);
      gr.addColorStop(0, `rgba(${col},${(0.95 * a).toFixed(3)})`); gr.addColorStop(1, `rgba(${col},0)`);
      g.fillStyle = gr; g.fillRect(0, 0, W, H);
    }
  }
  // Strobe: the screen flashes white on every other frame around the cut.
  function strobe(g, p, W, H, s, j) {
    const a = peak(p); if (j % 2 || a < 0.15) return;
    g.fillStyle = `rgba(255,255,255,${(0.9 * a).toFixed(3)})`; g.fillRect(0, 0, W, H);
  }
  // A short white flash right on the cut (for the impact shake).
  function impact(g, p, W, H) {
    const a = clamp(1 - Math.abs(p - 0.5) * 10, 0, 1) * 0.75; if (a <= 0) return;
    g.fillStyle = `rgba(255,255,255,${a.toFixed(3)})`; g.fillRect(0, 0, W, H);
  }
  // Glitch: torn colour bars and scan lines.
  function glitchBars(g, p, W, H, s, j) {
    const e = peak(p); if (e < 0.05) return;
    const cols = ['255,0,140', '0,240,255', '255,255,255', '0,0,0'];
    for (let b = 0; b < 7; b++) {
      if (rnd(s, j * 7 + b) > e) continue;
      const y = rnd(s, j * 13 + b) * H, h = (0.01 + 0.06 * rnd(s, j * 17 + b)) * H, x = (rnd(s, j * 19 + b) - 0.5) * W * 0.3;
      g.fillStyle = `rgba(${cols[b % 4]},${(0.35 + 0.4 * e).toFixed(3)})`; g.fillRect(x, y, W, h);
    }
    g.fillStyle = `rgba(0,0,0,${(0.25 * e).toFixed(3)})`;
    for (let y = 0, st = Math.max(3, H / 180); y < H; y += st * 2) g.fillRect(0, y, W, st);
  }
  // Instant replay: a badge grows from the centre, covers the screen on the cut, then shrinks away.
  function replay(g, p, W, H) {
    const R = Math.hypot(W, H) / 2 * 1.04, e = ease(1 - Math.abs(2 * p - 1) * 1.05), r = R * Math.min(1, e * 1.25);
    if (r < 2) return;
    const m = Math.min(W, H);
    g.save(); g.translate(W / 2, H / 2);
    g.fillStyle = NAVY; g.beginPath(); g.arc(0, 0, r, 0, Math.PI * 2); g.fill();
    g.lineWidth = m * 0.035; g.strokeStyle = GOLD; g.beginPath(); g.arc(0, 0, Math.max(1, r - m * 0.02), 0, Math.PI * 2); g.stroke();
    g.lineWidth = m * 0.008; g.strokeStyle = '#fff'; g.beginPath(); g.arc(0, 0, Math.max(1, r - m * 0.05), 0, Math.PI * 2); g.stroke();
    const sz = m * 0.16 * Math.min(1, r / (m * 0.55));
    if (sz > 4) {
      g.rotate(-0.12 + (1 - e) * (p < 0.5 ? -1 : 1) * 0.6);
      g.font = `italic 900 ${sz}px "Arial Black", Impact, sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.lineJoin = 'round'; g.lineWidth = sz * 0.12; g.strokeStyle = '#000'; g.strokeText('REPLAY', 0, 0);
      g.fillStyle = '#fff'; g.fillText('REPLAY', 0, 0);
      g.fillStyle = GOLD; g.fillRect(-sz * 2.1, sz * 0.62, sz * 4.2, sz * 0.12);
    }
    g.restore();
  }

  // fx values are in pixels of a 1080-line picture (scaled to the real size), angles in radians.
  // z: zoom, sx: extra horizontal stretch, dx/dy: shift (fraction of the width/height), rot, blur, hblur, vblur, rgb.
  const LIST = [
    { k: 'fade', name: 'Crossfade', icon: '🌗', mix: 'fade', d: 0.5 },
    { k: 'black', name: 'Dip to black', icon: '🌑', mix: 'fadeblack', d: 0.6 },
    { k: 'flash', name: 'Flash', icon: '⚡', mix: 'fadewhite', d: 0.4, sfx: 'hit' },
    { k: 'zoom', name: 'Zoom punch', icon: '🔍', mix: 'cut', d: 0.4, sfx: 'woosh', fx: p => { const e = peak(p); return { z: 1 + 0.9 * e * e, blur: 14 * e * e }; } },
    { k: 'whipl', name: 'Whip left', icon: '⏪', mix: 'slideleft', d: 0.35, sfx: 'woosh', fx: p => ({ hblur: 45 * peak(p) }) },
    { k: 'whipr', name: 'Whip right', icon: '⏩', mix: 'slideright', d: 0.35, sfx: 'woosh', fx: p => ({ hblur: 45 * peak(p) }) },
    { k: 'whipu', name: 'Whip up', icon: '⏫', mix: 'slideup', d: 0.35, sfx: 'woosh', fx: p => ({ vblur: 45 * peak(p) }) },
    { k: 'spin', name: 'Spin', icon: '🌀', mix: 'cut', d: 0.5, sfx: 'woosh', fx: p => { const e = peak(p); return { rot: (p < 0.5 ? 1 : -1) * e * Math.PI / 2, z: 1 + 0.6 * e, blur: 10 * e }; } },
    { k: 'glitch', name: 'Glitch', icon: '📺', mix: 'cut', d: 0.45, sfx: 'glitch', ov: glitchBars, seeded: true,
      fx: (p, j, s) => { const e = peak(p); return rnd(s, j + 300) < 0.3 + 0.7 * e ? { z: 1.1, rgb: 6 + (15 + 45 * rnd(s, j + 50)) * e, dx: (rnd(s, j + 99) - 0.5) * 0.08 * e } : { z: 1.1 }; } },
    { k: 'rgb', name: 'RGB split', icon: '🌈', mix: 'fade', d: 0.4, sfx: 'hit', fx: p => { const e = peak(p); return { rgb: 60 * e, z: 1 + 0.12 * e }; } },
    { k: 'shake', name: 'Impact shake', icon: '💥', mix: 'cut', d: 0.6, sfx: 'boom', ov: impact,
      fx: (p, j, s) => { const a = p < 0.5 ? 0.25 * ease(p * 2) : 1 - ease((p - 0.5) * 2); return { z: 1.1, dx: 0.035 * a * Math.sin(j * 2.4 + s), dy: 0.035 * a * Math.cos(j * 3.1 + s) }; } },
    { k: 'stretch', name: 'Stretch', icon: '↔️', mix: 'cut', d: 0.35, sfx: 'woosh', fx: p => { const e = peak(p); return { sx: 1 + 2.5 * e * e, hblur: 25 * e }; } },
    { k: 'iris', name: 'Iris', icon: '⭕', mix: 'circleopen', d: 0.6 },
    { k: 'slash', name: 'Sports slash', icon: '⚔️', mix: 'cut', d: 0.7, sfx: 'woosh', ov: slash },
    { k: 'bars', name: 'Speed bars', icon: '🏁', mix: 'cut', d: 0.7, sfx: 'woosh', ov: bars },
    { k: 'leak', name: 'Light leak', icon: '🌅', mix: 'fade', d: 0.9, ov: leak },
    { k: 'pixel', name: 'Pixelate', icon: '👾', mix: 'pixelize', d: 0.6, sfx: 'glitch' },
    { k: 'strobe', name: 'Strobe', icon: '📸', mix: 'cut', d: 0.5, sfx: 'shutter', ov: strobe },
    { k: 'blur', name: 'Blur', icon: '💨', mix: 'fade', d: 0.6, fx: p => ({ blur: 28 * peak(p) }) },
    { k: 'replay', name: 'Instant replay', icon: '🔁', mix: 'cut', d: 0.8, sfx: 'woosh', ov: replay },
  ];
  const BY = Object.fromEntries(LIST.map(t => [t.k, t]));
  const FX0 = { z: 1, sx: 1, dx: 0, dy: 0, rot: 0, blur: 0, hblur: 0, vblur: 0, rgb: 0 };
  const fxAt = (T, p, j, s) => ({ ...FX0, ...(T.fx ? T.fx(p, j, s) : {}) });

  /* ---------- canvas ---------- */
  const pool = {};
  function tmp(name, W, H) {
    const key = name + W + 'x' + H, c = pool[key] || (pool[key] = document.createElement('canvas'));   // one per size ('both' draws two)
    if (c.width !== W || c.height !== H) { c.width = W; c.height = H; }
    const x = c.getContext('2d'); x.setTransform(1, 0, 0, 1, 0, 0); x.globalAlpha = 1; x.globalCompositeOperation = 'source-over'; x.filter = 'none';
    return [c, x];
  }
  const ss = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
  // Same formulas as FFmpeg's xfade, where P runs from 1 (all A) down to 0 (all B).
  function mix(kind, g, A, B, p, W, H) {
    const P = 1 - p;
    g.fillStyle = '#000'; g.fillRect(0, 0, W, H);
    if (kind === 'cut') { g.drawImage(p < 0.5 ? A : B, 0, 0); return; }
    if (kind === 'fade') { g.drawImage(A, 0, 0); g.globalAlpha = p; g.drawImage(B, 0, 0); g.globalAlpha = 1; return; }
    if (kind === 'fadeblack' || kind === 'fadewhite') {   // added up: A·wA + B·wB + colour·rest
      const wA = ss(0.8, 1, P) * P, wB = (1 - ss(0.2, 1, P)) * (1 - P);
      g.globalCompositeOperation = 'lighter';
      g.globalAlpha = wA; g.drawImage(A, 0, 0); g.globalAlpha = wB; g.drawImage(B, 0, 0);
      if (kind === 'fadewhite') { g.globalAlpha = clamp(1 - wA - wB, 0, 1); g.fillStyle = '#fff'; g.fillRect(0, 0, W, H); }
      g.globalAlpha = 1; g.globalCompositeOperation = 'source-over'; return;
    }
    if (kind === 'slideleft') { g.drawImage(A, -p * W, 0); g.drawImage(B, W - p * W, 0); return; }
    if (kind === 'slideright') { g.drawImage(A, p * W, 0); g.drawImage(B, p * W - W, 0); return; }
    if (kind === 'slideup') { g.drawImage(A, 0, -p * H); g.drawImage(B, 0, H - p * H); return; }
    if (kind === 'circleopen') {   // B shows through a soft circle that grows from the middle
      const [m, mx] = tmp('mask', W, H), z = Math.hypot(W / 2, H / 2), c = (P - 0.5) * 3;
      mx.drawImage(B, 0, 0); mx.globalCompositeOperation = 'destination-in';
      const gr = mx.createRadialGradient(W / 2, H / 2, 0, W / 2, H / 2, z * 1.42);
      for (let i = 0; i <= 20; i++) { const d = i / 20 * 1.42; gr.addColorStop(i / 20, `rgba(0,0,0,${(1 - ss(0, 1, d + c)).toFixed(4)})`); }
      mx.fillStyle = gr; mx.fillRect(0, 0, W, H);
      g.drawImage(A, 0, 0); g.drawImage(m, 0, 0); return;
    }
    if (kind === 'pixelize') {   // blocks grow towards the cut while A fades into B
      const dist = Math.ceil(Math.min(P, 1 - P) * 50) / 50, bs = Math.max(1, 2 * dist * Math.min(W, H) / 20);
      const w = Math.max(1, Math.round(W / bs)), h = Math.max(1, Math.round(H / bs)), [sm, sx] = tmp('pix', w, h);
      sx.drawImage(A, 0, 0, w, h); sx.globalAlpha = p; sx.drawImage(B, 0, 0, w, h);
      g.imageSmoothingEnabled = false; g.drawImage(sm, 0, 0, W, H); g.imageSmoothingEnabled = true; return;
    }
    g.drawImage(p < 0.5 ? A : B, 0, 0);
  }
  // Motion blur along one direction: an average of shifted copies.
  function smear(src, W, H, dx, dy) {
    const [c, x] = tmp('smear', W, H), n = 9;
    x.fillStyle = '#000'; x.fillRect(0, 0, W, H);
    for (let i = 0; i < n; i++) { const f = (i / (n - 1) - 0.5) * 2 * 1.73; x.globalAlpha = 1 / (i + 1); x.drawImage(src, f * dx, f * dy); }
    return c;
  }
  // Red to the left, blue to the right (like FFmpeg's rgbashift).
  function rgbSplit(g, src, W, H, s) {
    const ch = (name, col) => { const [c, x] = tmp(name, W, H); x.drawImage(src, 0, 0); x.globalCompositeOperation = 'multiply'; x.fillStyle = col; x.fillRect(0, 0, W, H); return c; };
    const r = ch('cr', '#f00'), gg = ch('cg', '#0f0'), b = ch('cb', '#00f');
    g.fillStyle = '#000'; g.fillRect(0, 0, W, H); g.globalCompositeOperation = 'lighter';
    g.drawImage(r, -s, 0); g.drawImage(gg, 0, 0); g.drawImage(b, s, 0);
    g.globalCompositeOperation = 'source-over';
  }
  // Draws frame p of transition T into g (W×H) from the two clip pictures A and B (canvases of the same size).
  function draw(g, T, A, B, p, j, s, W, H) {
    const k = Math.min(W, H) / 1080, f = fxAt(T, p, j, s);
    const [M, mx] = tmp('mix', W, H); mix(T.mix, mx, A, B, p, W, H);
    let src = M;
    if (f.z !== 1 || f.sx !== 1 || f.dx || f.dy || f.rot || f.blur) {
      const [F, fx] = tmp('fx', W, H);
      fx.fillStyle = '#000'; fx.fillRect(0, 0, W, H);
      fx.translate(W / 2, H / 2); fx.rotate(f.rot); fx.translate(Math.round(f.dx * W), Math.round(f.dy * H)); fx.scale(f.z * f.sx, f.z);
      if (f.blur > 0.3) fx.filter = `blur(${(f.blur * k).toFixed(1)}px)`;
      fx.drawImage(M, -W / 2, -H / 2); src = F;
    }
    if (f.hblur > 0.3 || f.vblur > 0.3) src = smear(src, W, H, f.hblur * k, f.vblur * k);
    const sh = Math.round(f.rgb * k);
    if (sh) rgbSplit(g, src, W, H, sh); else g.drawImage(src, 0, 0);
    if (T.ov) { g.save(); T.ov(g, p, W, H, s, j); g.restore(); }
  }

  /* ---------- FFmpeg ---------- */
  // Per-frame value as an expression of the frame number n (constant when it never changes).
  const perFrame = (vals, n = 'n') => vals.every(v => v === vals[0]) ? String(vals[0]) : vals.map((v, j) => v ? `eq(${n},${j})*${v}` : '').filter(Boolean).join('+') || '0';
  // Filters that turn the mixed picture into the finished transition (camera moves, blur, RGB split). '' if none.
  // N frames at fps frames a second. The "random" and shaky parts are timed in 30ths of a second, like the preview.
  function filters(T, N, s, W, H, tag, fps = 30) {
    if (!T.fx) return '';
    const k = Math.min(W, H) / 1080, F = Array.from({ length: N }, (_, j) => fxAt(T, j / N, Math.floor(j * 30 / fps), s)), out = [], cmds = [];
    // spin first: turning and zooming both happen around the middle, and this way the zoom keeps the turned corners
    if (F.some(f => f.rot)) out.push(`rotate=a='${perFrame(F.map(f => +f.rot.toFixed(4)))}':c=black`);
    if (F.some(f => f.z !== 1 || f.sx !== 1 || f.dx || f.dy)) {
      // zoom, stretch and shift at a fixed size: the part of the picture that fills the frame, corner by corner
      const r2 = v => +v.toFixed(2), cx = F.map(f => W / 2 - f.dx * W), cy = F.map(f => H / 2 - f.dy * H), hw = F.map(f => W / 2 / (f.z * f.sx)), hh = F.map(f => H / 2 / f.z);
      const X = sg => perFrame(cx.map((c, j) => r2(c + sg * hw[j])), 'in'), Y = sg => perFrame(cy.map((c, j) => r2(c + sg * hh[j])), 'in');
      out.push(`perspective=x0='${X(-1)}':y0='${Y(-1)}':x1='${X(1)}':y1='${Y(-1)}':x2='${X(-1)}':y2='${Y(1)}':x3='${X(1)}':y3='${Y(1)}':sense=source:eval=frame`);
    }
    const sg = f => +((f.blur || f.hblur) * k).toFixed(2), sv = f => +((f.blur || f.vblur) * k).toFixed(2);
    if (F.some(f => sg(f) > 0.3 || sv(f) > 0.3)) {
      out.push(`gblur@${tag}b=sigma=0:sigmaV=0`);
      F.forEach((f, j) => cmds.push(`${(j / fps).toFixed(4)} gblur@${tag}b sigma ${sg(f) > 0.3 ? sg(f) : 0},gblur@${tag}b sigmaV ${sv(f) > 0.3 ? sv(f) : 0}`));
    }
    if (F.some(f => Math.round(f.rgb * k))) {
      out.push(`rgbashift@${tag}r=rh=0:bh=0`);
      F.forEach((f, j) => { const v = Math.round(f.rgb * k); cmds.push(`${(j / fps).toFixed(4)} rgbashift@${tag}r rh ${-v},rgbashift@${tag}r bh ${v}`); });
    }
    if (cmds.length) out.unshift(`sendcmd=c='${cmds.join(';')}'`);
    return out.join(',');
  }
  // The graphic layer alone (transparent around it), for the export. False when the transition has none.
  function overlay(g, T, p, j, s, W, H) { g.clearRect(0, 0, W, H); if (!T.ov) return false; g.save(); T.ov(g, p, W, H, s, j); g.restore(); return true; }

  const free = () => { for (const k of Object.keys(pool)) delete pool[k]; };   // lets go of the working canvases
  root.Trans = { LIST, BY, draw, filters, overlay, peak, free };
})(typeof window !== 'undefined' ? window : globalThis);
