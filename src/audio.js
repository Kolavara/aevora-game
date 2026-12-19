// Fully procedural Web Audio: engine, weapons, impacts, warnings and a generative score whose
// layers follow combat intensity. The game starts muted; nothing is created until the player
// turns sound on (M), and that choice is remembered for the next launch.
import { store } from './config.js';

// [bass root, three chord tones] as MIDI notes
const CHORDS = [[33, 57, 60, 64], [29, 57, 60, 65], [36, 55, 60, 64], [31, 55, 59, 62], [33, 57, 60, 64], [29, 57, 60, 65], [38, 57, 62, 65], [40, 56, 59, 64]];
const BOSS_CHORDS = [[33, 57, 60, 64], [33, 57, 60, 64], [29, 57, 60, 65], [28, 56, 59, 64]];
// lead line, one bar of sixteenths per chord (0 = rest)
const LEAD = [
  [76, 0, 0, 0, 0, 0, 74, 0, 72, 0, 0, 0, 0, 0, 0, 0], [72, 0, 0, 0, 0, 0, 69, 0, 0, 0, 72, 0, 0, 0, 0, 0],
  [76, 0, 0, 0, 0, 0, 79, 0, 0, 0, 76, 0, 0, 0, 74, 0], [74, 0, 0, 0, 0, 0, 0, 0, 71, 0, 0, 0, 74, 0, 0, 0],
  [76, 0, 0, 0, 0, 0, 81, 0, 0, 0, 79, 0, 0, 0, 76, 0], [77, 0, 0, 0, 0, 0, 76, 0, 72, 0, 0, 0, 0, 0, 0, 0],
  [74, 0, 0, 0, 0, 0, 77, 0, 0, 0, 81, 0, 0, 0, 77, 0], [76, 0, 0, 0, 0, 0, 0, 0, 80, 0, 0, 0, 83, 0, 0, 0],
];

export class GameAudio {
  constructor() { this.on = false; this.ctx = null; this.intensity = 0; this.target = 0; this.boss = false; this.paused = false; this.wanted = store.get('snd', false); }

  toggle() {
    if (!this.ctx) this.init();
    this.on = !this.on; this.wanted = this.on; store.set('snd', this.on);
    this.ctx.resume();
    this.level();
    return this.on;
  }
  // a returning player who had sound on gets it back on their first click (browsers need a gesture)
  restore() { if (this.wanted && !this.on) this.toggle(); return this.on; }
  setPaused(p) { this.paused = p; if (this.ctx) this.level(); }
  level() { this.master.gain.setTargetAtTime(this.on ? (this.paused ? 0.1 : 0.55) : 0, this.ctx.currentTime, 0.06); }

  init() {
    const c = (this.ctx = new (window.AudioContext || window.webkitAudioContext)());
    this.master = c.createGain(); this.master.gain.value = 0;
    const comp = c.createDynamicsCompressor(); comp.threshold.value = -14; comp.ratio.value = 6;
    this.analyser = c.createAnalyser(); this.analyser.fftSize = 1024;
    this.master.connect(comp); comp.connect(c.destination); comp.connect(this.analyser);
    const len = c.sampleRate * 2, buf = c.createBuffer(1, len, c.sampleRate), d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    this.noise = buf;
    // engine: detuned saws through a moving low-pass + filtered noise roar
    this.eng = [55, 82.7, 110.4].map((f) => { const o = c.createOscillator(); o.type = 'sawtooth'; o.frequency.value = f; o.start(); return o; });
    this.engFilter = c.createBiquadFilter(); this.engFilter.type = 'lowpass'; this.engFilter.frequency.value = 260; this.engFilter.Q.value = 3;
    this.engGain = c.createGain(); this.engGain.gain.value = 0.1;
    this.eng.forEach((o) => o.connect(this.engFilter)); this.engFilter.connect(this.engGain); this.engGain.connect(this.master);
    const n = c.createBufferSource(); n.buffer = buf; n.loop = true; n.start();
    this.roarFilter = c.createBiquadFilter(); this.roarFilter.type = 'bandpass'; this.roarFilter.frequency.value = 400; this.roarFilter.Q.value = 0.7;
    this.roarGain = c.createGain(); this.roarGain.gain.value = 0.03;
    n.connect(this.roarFilter); this.roarFilter.connect(this.roarGain); this.roarGain.connect(this.master);
    // tempo-synced echo for the arp and lead (dotted eighth at 118 bpm)
    this.echo = c.createGain(); this.echo.gain.value = 0.5;
    const dl = c.createDelay(1); dl.delayTime.value = (60 / 118) * 0.75;
    const fb = c.createGain(); fb.gain.value = 0.38;
    const ef = c.createBiquadFilter(); ef.type = 'lowpass'; ef.frequency.value = 2600;
    this.echo.connect(dl); dl.connect(ef); ef.connect(fb); fb.connect(dl); ef.connect(this.master);
    // generative score
    this.step = 0; this.nextT = c.currentTime + 0.1;
    this.timer = setInterval(() => this.schedule(), 60);
  }

  // Synthwave score, 118 bpm in A minor. An eight-bar chord cycle (Am F C G | Am F Dm E) drives an octave-bouncing
  // bass, a plucked arpeggio and a lead line through a tempo-synced echo; drums and brightness build with combat
  // intensity. Cruising keeps the pads, bass and a soft arp; the corvette swaps in a darker Am-Am-F-E loop with stabs.
  schedule() {
    const c = this.ctx; if (!this.on || this.paused) { this.nextT = c.currentTime + 0.1; return; }
    this.intensity += (this.target - this.intensity) * 0.08;
    const I = this.intensity, spb = 60 / 118 / 4, B = this.boss;
    const hz = (m) => 440 * Math.pow(2, (m - 69) / 12);
    while (this.nextT < c.currentTime + 0.15) {
      const t = this.nextT, s = this.step % 16, bar = Math.floor(this.step / 16), ph = Math.floor(bar / 8);
      const ch = B ? BOSS_CHORDS[bar % 4] : CHORDS[bar % 8], [root, t0, t1, t2] = ch;
      // drums
      if (s % 4 === 0 && (I > 0.22 || s % 8 === 0)) this.tone(B ? 52 : 60, t, 0.17, 'sine', 0.3, 300, 30);
      if (I > 0.32 && s % 8 === 4) { this.burst(t, 0.12, 1800, 'bandpass', 0.1); this.burst(t, 0.05, 5000, 'highpass', 0.04); }
      if (s % 4 === 2 || (I > 0.6 && s % 2 === 1)) this.burst(t, 0.035, 8000, 'highpass', s % 4 === 2 ? 0.045 : 0.022);
      if (I > 0.75 && s === 14) this.burst(t, 0.07, 1500, 'bandpass', 0.07);
      // bass: eighths bouncing root / octave; the corvette gets a sixteenth-note gallop
      if (B ? s % 4 !== 1 : s % 2 === 0) this.tone(hz(root + (!B && s % 4 === 2 ? 12 : 0)), t, B ? 0.11 : 0.2, 'sawtooth', 0.13 + 0.05 * I, 320 + 800 * I);
      // plucked arpeggio into the echo
      const arp = [t0, t1, t2, t0 + 12, t1 + 12, t2 + 12, t1 + 12, t0 + 12, t2, t1, t0, t1, t2, t0 + 12, t2, t1][s];
      if (!B || s % 2 === 0) this.tone(hz(arp + (I > 0.7 ? 12 : 0)), t, 0.14, 'triangle', 0.03 + 0.035 * I, 1800 + 2600 * I, 0, true);
      // pad
      if (s === 0) for (const m of [t0 - 12, t1, t2]) this.pad(hz(m - (B ? 12 : 0)), t, spb * 16, 0.015 + 0.01 * I);
      if (B) { if (s === 0 || s === 6 || s === 12) for (const m of [t0 - 12, t1 - 12, t2 - 12]) this.tone(hz(m), t, 0.2, 'sawtooth', 0.035, 1500); }
      else { // lead: always in a fight, every other phrase while cruising
        const n = LEAD[bar % 8][s];
        if (n && (I > 0.4 || ph % 2 === 1)) this.tone(hz(n), t, spb * 3.4, 'sawtooth', 0.022 + 0.03 * I, 1500 + 1500 * I, 0, true);
      }
      this.step++; this.nextT += spb;
    }
  }

  tone(f, t, dur, type, vol, cutoff = 4000, fEnd = 0, echo = false) {
    const c = this.ctx, o = c.createOscillator(), g = c.createGain(), fl = c.createBiquadFilter();
    o.type = type; o.frequency.setValueAtTime(f, t); if (fEnd) o.frequency.exponentialRampToValueAtTime(fEnd, t + dur);
    fl.type = 'lowpass'; fl.frequency.value = cutoff;
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0008, t + dur);
    o.connect(fl); fl.connect(g); g.connect(this.master); if (echo) g.connect(this.echo); o.start(t); o.stop(t + dur + 0.02);
  }
  pad(f, t, dur, vol) {
    const c = this.ctx, g = c.createGain(), fl = c.createBiquadFilter();
    fl.type = 'lowpass'; fl.frequency.value = 900;
    g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(vol, t + dur * 0.4); g.gain.linearRampToValueAtTime(0.0001, t + dur);
    for (const det of [-6, 7]) { const o = c.createOscillator(); o.type = 'sawtooth'; o.frequency.value = f; o.detune.value = det; o.connect(fl); o.start(t); o.stop(t + dur + 0.05); }
    fl.connect(g); g.connect(this.master);
  }
  burst(t, dur, freq, type, vol, fEnd = 0) {
    const c = this.ctx, n = c.createBufferSource(), g = c.createGain(), fl = c.createBiquadFilter();
    n.buffer = this.noise; n.loop = true; fl.type = type; fl.frequency.setValueAtTime(freq, t); if (fEnd) fl.frequency.exponentialRampToValueAtTime(fEnd, t + dur);
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0008, t + dur);
    n.connect(fl); fl.connect(g); g.connect(this.master); n.start(t, Math.random()); n.stop(t + dur + 0.02);
  }

  engine(speed01, boost, brake = 0) {
    if (!this.on) return;
    const t = this.ctx.currentTime, k = 1 + speed01 * 0.5 + boost * 0.35 - brake * 0.22;
    this.eng.forEach((o, i) => o.frequency.setTargetAtTime([55, 82.7, 110.4][i] * k, t, 0.08));
    this.engFilter.frequency.setTargetAtTime(240 + 500 * Math.max(0, speed01) + 900 * boost, t, 0.08);
    this.roarFilter.frequency.setTargetAtTime(380 + 1500 * boost + 500 * brake, t, 0.1);
    this.roarGain.gain.setTargetAtTime(0.03 + 0.16 * boost + 0.07 * brake, t, 0.08);
  }
  // 0..1 RMS of the output right now (used by the automated check to prove sound is really playing)
  rms() { if (!this.analyser) return 0; const b = new Float32Array(this.analyser.fftSize); this.analyser.getFloatTimeDomainData(b); let s = 0; for (const v of b) s += v * v; return Math.sqrt(s / b.length); }

  get now() { return this.ctx.currentTime; }
  shot(tier = 1) { if (this.on) { this.tone(1500 + tier * 90, this.now, 0.09, 'square', 0.055, 5000, 260); this.burst(this.now, 0.04, 3500, 'highpass', 0.04); } }
  lance() { if (this.on) { this.tone(700, this.now, 0.16, 'sawtooth', 0.09, 3800, 160); this.burst(this.now, 0.08, 2200, 'bandpass', 0.08); } }
  enemyShot(v = 1) { if (this.on) this.tone(520, this.now, 0.16, 'sawtooth', 0.05 * v, 2200, 120); }
  heavyShot(v = 1) { if (this.on) { this.tone(190, this.now, 0.3, 'sawtooth', 0.12 * v, 1200, 60); this.burst(this.now, 0.14, 900, 'lowpass', 0.14 * v); } }
  hit() { if (this.on) { this.burst(this.now, 0.07, 2600, 'bandpass', 0.14); this.tone(900, this.now, 0.05, 'triangle', 0.06, 3000, 300); } }
  deflect() { if (this.on) this.tone(2300, this.now, 0.07, 'sine', 0.05, 6000, 1500); }
  shieldHit() { if (this.on) { this.tone(480, this.now, 0.22, 'sine', 0.2, 2400, 180); this.burst(this.now, 0.16, 3200, 'bandpass', 0.16, 900); } }
  hurt() { if (this.on) { this.burst(this.now, 0.25, 900, 'lowpass', 0.4, 120); this.tone(140, this.now, 0.25, 'sawtooth', 0.2, 700, 50); } }
  explode(v = 1) { if (this.on) { this.burst(this.now, 0.9, 1800, 'lowpass', 0.6 * v, 80); this.tone(110, this.now, 0.7, 'sine', 0.6 * v, 400, 28); this.burst(this.now, 0.12, 5000, 'highpass', 0.2 * v); } }
  bigExplode() { if (this.on) { this.burst(this.now, 2.6, 1400, 'lowpass', 0.9, 40); this.tone(70, this.now, 2.2, 'sine', 0.9, 300, 20); this.burst(this.now + 0.05, 0.4, 4000, 'highpass', 0.3); } }
  vent() { if (this.on) this.burst(this.now, 1.3, 6500, 'highpass', 0.2, 1800); }
  roll() { if (this.on) this.burst(this.now, 0.5, 500, 'bandpass', 0.2, 2600); }
  lock() { if (this.on) this.tone(1320, this.now, 0.05, 'sine', 0.06); }
  mslTone() { if (this.on) { this.tone(1760, this.now, 0.07, 'square', 0.035, 5000); this.tone(1760, this.now + 0.1, 0.07, 'square', 0.035, 5000); this.tone(2349, this.now + 0.2, 0.14, 'square', 0.04, 5000); } }
  missile() { if (this.on) { this.burst(this.now, 0.7, 900, 'bandpass', 0.35, 3800); this.tone(220, this.now, 0.5, 'sawtooth', 0.12, 1500, 660); } }
  deny() { if (this.on) this.tone(180, this.now, 0.12, 'square', 0.06, 900); }
  rearm() { if (this.on) { this.tone(660, this.now, 0.04, 'triangle', 0.07); this.burst(this.now, 0.03, 4000, 'highpass', 0.05); } }
  warn() { if (this.on) this.tone(980, this.now, 0.09, 'square', 0.06, 3000); }
  alarm() { if (this.on) { this.tone(440, this.now, 0.16, 'square', 0.05, 1800); this.tone(330, this.now + 0.18, 0.2, 'square', 0.05, 1800); } }
  pickup(n = 0) { if (this.on) { const f = 880 * Math.pow(2, Math.min(n, 12) / 12); this.tone(f, this.now, 0.07, 'triangle', 0.1, 6000); this.tone(f * 1.5, this.now + 0.05, 0.11, 'triangle', 0.09, 6000); } }
  tierUp() { if (this.on) [0, 4, 7, 12, 16].forEach((m, i) => this.tone(523 * Math.pow(2, m / 12), this.now + i * 0.07, 0.25, 'sawtooth', 0.09, 3600)); }
  thread() { if (this.on) { this.burst(this.now, 0.35, 600, 'bandpass', 0.3, 5000); this.tone(1047, this.now + 0.05, 0.3, 'sine', 0.12); this.tone(1568, this.now + 0.13, 0.4, 'sine', 0.1); } }
  flyby(v = 1) { if (this.on) this.burst(this.now, 0.45, 2400, 'bandpass', 0.22 * v, 300); }
  horn() { if (this.on) for (const [f, d] of [[55, 0], [82.4, 0], [110, 0.02]]) this.tone(f, this.now + d, 2.4, 'sawtooth', 0.3, 520, f * 0.94); }
  wave() { if (this.on) [0, 0.12, 0.24].forEach((d, i) => this.tone(330 * Math.pow(1.26, i), this.now + d, 0.22, 'triangle', 0.14, 3000)); }
  dead() { if (this.on) [0, 3, 7].forEach((m, i) => this.tone(220 / Math.pow(2, m / 12), this.now + 0.5 + i * 0.3, 0.9, 'sawtooth', 0.12, 900)); }
}
