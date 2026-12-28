// Microphone recording for voiceovers, shared by the desktop editor and the phone version.
// Voice.open() turns the microphone on and shows its level; start() and stop() mark the part that is kept.
// Samples are kept as they come (no compression), so a take lines up exactly with the moment recording started.
(function () {
  const WORKLET = `
class Tap extends AudioWorkletProcessor {
  constructor() { super(); this.b = new Float32Array(1024); this.n = 0; }
  process(inputs) {
    const I = inputs[0]; if (!I || !I.length) return true;
    for (let i = 0; i < I[0].length; i++) {
      let v = 0; for (const c of I) v += c[i];
      if (!this.n) this.f = currentFrame + i;
      this.b[this.n++] = v / I.length;
      if (this.n === this.b.length) { const d = this.b; this.port.postMessage({ d, f: this.f }, [d.buffer]); this.b = new Float32Array(1024); this.n = 0; }
    }
    return true;
  }
}
registerProcessor('tap', Tap);`;
  const sleep = ms => new Promise(r => setTimeout(r, ms));

  // mic: a device id ('' = the default one). clean: let the browser remove background noise and even out the volume.
  // onLevel(0..1) runs about 50 times a second. onLost() runs if the microphone is unplugged.
  async function open({ mic = '', clean = true, onLevel, onLost } = {}) {
    if (!navigator.mediaDevices || !window.AudioWorkletNode) throw new Error("This browser can't record. Please update it.");
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { ...(mic ? { deviceId: { ideal: mic } } : {}), channelCount: { ideal: 1 }, echoCancellation: false, noiseSuppression: clean, autoGainControl: clean } });
    const track = stream.getAudioTracks()[0], ac = new (window.AudioContext || window.webkitAudioContext)();
    let closed = false, chunks = null, from = 0;
    const close = () => { if (closed) return; closed = true; track.onended = null; track.stop(); ac.close().catch(() => {}); };
    try {
      const url = URL.createObjectURL(new Blob([WORKLET], { type: 'text/javascript' }));
      try { await ac.audioWorklet.addModule(url); } finally { URL.revokeObjectURL(url); }
      if (ac.state !== 'running') await Promise.race([ac.resume(), sleep(1500)]);
      const node = new AudioWorkletNode(ac, 'tap');
      node.port.onmessage = ({ data: { d, f } }) => {
        let pk = 0; for (let i = 0; i < d.length; i++) pk = Math.max(pk, Math.abs(d[i]));
        if (onLevel && !closed) onLevel(pk);
        if (!chunks || f + d.length <= from) return;
        const a = Math.max(0, from - f), p = new Int16Array(d.length - a);
        for (let i = 0; i < p.length; i++) p[i] = Math.max(-1, Math.min(1, d[a + i])) * 32767;
        chunks.push(p);
      };
      ac.createMediaStreamSource(stream).connect(node); node.connect(ac.destination);   // the node itself is silent
    } catch (e) { close(); throw e; }
    track.onended = () => { if (!closed && onLost) onLost(); };
    // What you say reaches us a little late; that delay is left out so your voice isn't behind the picture.
    const now = () => Math.round((ac.currentTime + Math.min(0.2, (track.getSettings().latency || 0))) * ac.sampleRate);
    return {
      mic: track.getSettings().deviceId || '', close,
      start() { from = now(); chunks = []; },
      // Resolves with the take: { pcm: Int16Array, rate }
      async stop() {
        const want = now() - from; await sleep(120);   // the last sounds are still on their way
        const L = chunks || []; chunks = null;
        const pcm = new Int16Array(Math.max(0, Math.min(want, L.reduce((n, c) => n + c.length, 0)))); let n = 0;
        for (const c of L) { if (n >= pcm.length) break; pcm.set(c.subarray(0, pcm.length - n), n); n += c.length; }
        return { pcm, rate: ac.sampleRate };
      },
    };
  }
  async function mics() {
    const L = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'audioinput' && d.deviceId !== 'communications');
    return L.map((d, i) => ({ id: d.deviceId, name: d.label || 'Microphone ' + (i + 1) }));
  }
  function wav({ pcm, rate }) {
    const h = new DataView(new ArrayBuffer(44)), w = (o, s) => [...s].forEach((c, i) => h.setUint8(o + i, c.charCodeAt(0))), n = pcm.length * 2;
    w(0, 'RIFF'); h.setUint32(4, 36 + n, true); w(8, 'WAVEfmt '); h.setUint32(16, 16, true); h.setUint16(20, 1, true); h.setUint16(22, 1, true);
    h.setUint32(24, rate, true); h.setUint32(28, rate * 2, true); h.setUint16(32, 2, true); h.setUint16(34, 16, true); w(36, 'data'); h.setUint32(40, n, true);
    return new Blob([h, pcm], { type: 'audio/wav' });
  }
  // The loudest moment of a take, 0..1. Below about 0.01 the microphone was muted or the wrong one.
  function peak({ pcm }) { let p = 0; for (let i = 0; i < pcm.length; i++) p = Math.max(p, Math.abs(pcm[i])); return p / 32767; }
  // When someone talks in a take: [[from, to], ...] in seconds, joined across short pauses.
  function talk({ pcm, rate }) {
    const H = Math.round(rate / 100), n = Math.floor(pcm.length / H), db = new Float32Array(n), out = [];
    for (let f = 0; f < n; f++) { let s = 0; for (let i = f * H; i < f * H + H; i++) s += pcm[i] * pcm[i]; db[f] = 10 * Math.log10(s / H / 1073676289 + 1e-10); }
    const q = Float32Array.from(db).sort(), lo = q[Math.floor(n * 0.08)] ?? -90, hi = q[Math.floor(n * 0.92)] ?? -90, thr = Math.max(-50, lo + Math.max(6, hi - lo) * 0.3);
    for (let f = 0, st = -1; f <= n; f++) {
      const on = f < n && db[f] > thr;
      if (on && st < 0) st = f;
      else if (!on && st >= 0) { if (f - st >= 4) { const L = out[out.length - 1], a = Math.max(0, st / 100 - 0.05), b = f / 100 + 0.05; if (L && a - L[1] < 0.75) L[1] = b; else out.push([a, b]); } st = -1; }
    }
    return out.map(([a, b]) => [+a.toFixed(2), +b.toFixed(2)]);
  }
  // Why the microphone couldn't be used, in plain words. allow: how to allow it on this device.
  function why(e, allow) {
    if (e.name === 'NotAllowedError' || e.name === 'SecurityError') return "22-clips isn't allowed to use the microphone. " + allow;
    if (e.name === 'NotFoundError' || e.name === 'OverconstrainedError') return 'No microphone found. Plug one in and try again.';
    if (e.name === 'NotReadableError') return "The microphone can't be used right now. Close other apps that use it, or allow it: " + allow;
    return "Couldn't start the microphone: " + e.message;
  }
  window.Voice = { open, mics, wav, peak, talk, why };
})();
