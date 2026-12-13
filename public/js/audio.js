// Sons sintetizados (WebAudio): sem arquivos externos.
let ctx = null, master = null, crowdGain = null;
export function initAudio() {
  if (ctx) { ctx.resume?.(); return; }
  ctx = new (window.AudioContext || window.webkitAudioContext)();
  master = ctx.createGain(); master.gain.value = 0.6; master.connect(ctx.destination);
  // ruido de torcida
  const len = ctx.sampleRate * 2, buf = ctx.createBuffer(1, len, ctx.sampleRate), d = buf.getChannelData(0);
  let b0 = 0; for (let i = 0; i < len; i++) { b0 = 0.97 * b0 + (Math.random() * 2 - 1) * 0.12; d[i] = b0; }
  const src = ctx.createBufferSource(); src.buffer = buf; src.loop = true;
  const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 600; f.Q.value = 0.4;
  crowdGain = ctx.createGain(); crowdGain.gain.value = 0.05;
  src.connect(f).connect(crowdGain).connect(master); src.start();
}
function tone(freq, dur, type = 'sine', vol = 0.3, slide = 0, delay = 0) {
  if (!ctx) return; const t = ctx.currentTime + delay;
  const o = ctx.createOscillator(), g = ctx.createGain();
  o.type = type; o.frequency.setValueAtTime(freq, t); if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(20, freq + slide), t + dur);
  g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  o.connect(g).connect(master); o.start(t); o.stop(t + dur + 0.02);
}
function noise(dur, vol = 0.3, freq = 1500, delay = 0) {
  if (!ctx) return; const t = ctx.currentTime + delay;
  const len = Math.max(1, (ctx.sampleRate * dur) | 0), buf = ctx.createBuffer(1, len, ctx.sampleRate), d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
  const s = ctx.createBufferSource(); s.buffer = buf; const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = freq;
  const g = ctx.createGain(); g.gain.value = vol; s.connect(f).connect(g).connect(master); s.start(t);
}
export const sfx = {
  kick(p = 0.5) { tone(130 + 60 * p, 0.12, 'sine', 0.5 * (0.5 + p), -80); noise(0.06, 0.25 * (0.4 + p), 2500); },
  bounce(v = 0.5) { tone(110, 0.1, 'sine', 0.25 * v, -40); },
  wall(v = 0.5) { noise(0.08, 0.2 * v, 900); tone(90, 0.1, 'triangle', 0.15 * v, -30); },
  post() { tone(1400, 0.35, 'triangle', 0.35, -200); tone(900, 0.4, 'sine', 0.2, -100); },
  whistle() { tone(2900, 0.18, 'sine', 0.35); tone(2950, 0.5, 'sine', 0.35, 0, 0.2); },
  endWhistle() { for (let i = 0; i < 3; i++) tone(2900, 0.35, 'sine', 0.35, 0, i * 0.45); },
  tackle() { noise(0.15, 0.3, 700); },
  slide() { noise(0.5, 0.25, 1800); },
  save() { noise(0.1, 0.3, 3000); tone(220, 0.1, 'square', 0.12); },
  goal() { if (!ctx) return; tone(440, 0.5, 'sawtooth', 0.12); tone(554, 0.5, 'sawtooth', 0.12, 0, 0.0); tone(659, 0.8, 'sawtooth', 0.12, 0, 0.0); noise(2.5, 0.35, 1200); if (crowdGain) { crowdGain.gain.setTargetAtTime(0.28, ctx.currentTime, 0.1); crowdGain.gain.setTargetAtTime(0.05, ctx.currentTime + 3, 1); } },
  dribble() { tone(320, 0.09, 'triangle', 0.18, 200); },
  beep() { tone(880, 0.12, 'square', 0.15); },
};
