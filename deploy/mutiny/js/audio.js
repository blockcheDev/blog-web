'use strict';
/* =========================================================================
 * audio.js : WebAudio 合成音效（无需外部素材）
 * ========================================================================= */
const SFX = {
  ctx: null, master: null, noiseBuf: null, enabled: true,
  init() {
    if (this.ctx) return;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) { this.enabled = false; return; }
    this.ctx = new AC();
    this.master = this.ctx.createGain();
    this.master.gain.value = 0.5;
    this.master.connect(this.ctx.destination);
    const len = this.ctx.sampleRate * 1.6;
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    this.noiseBuf = buf;
  },
  resume() { if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume(); },
  _t() { return this.ctx.currentTime; },
  tone(freq, dur, type, vol, freqEnd, delay = 0) {
    if (!this.enabled || !this.ctx) return;
    // 参数合法性兜底：非有限值会让 WebAudio 抛异常，一旦抛出会打断整个音频链路
    if (!isFinite(freq) || !isFinite(dur) || dur <= 0) return;
    if (!isFinite(vol)) vol = 0.2;
    if (!isFinite(delay) || delay < 0) delay = 0;
    const t0 = this._t() + delay;
    const o = this.ctx.createOscillator(), g = this.ctx.createGain();
    o.type = type || 'square';
    o.frequency.setValueAtTime(freq, t0);
    if (freqEnd) o.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), t0 + dur);
    g.gain.setValueAtTime(0, t0);
    g.gain.linearRampToValueAtTime(vol || 0.2, t0 + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.connect(g); g.connect(this.master);
    o.start(t0); o.stop(t0 + dur + 0.02);
  },
  noise(dur, vol, type, f0, f1, delay = 0) {
    if (!this.enabled || !this.ctx) return;
    // 同 tone()：非有限参数会让 WebAudio 抛异常并打断音频链路
    if (!isFinite(dur) || dur <= 0) return;
    if (!isFinite(vol)) vol = 0.2;
    if (!isFinite(f0)) f0 = 800;
    if (!isFinite(f1)) f1 = 400;
    if (!isFinite(delay) || delay < 0) delay = 0;
    const t0 = this._t() + delay;
    const src = this.ctx.createBufferSource(); src.buffer = this.noiseBuf;
    const flt = this.ctx.createBiquadFilter();
    flt.type = type || 'lowpass';
    flt.frequency.setValueAtTime(f0, t0);
    flt.frequency.exponentialRampToValueAtTime(Math.max(40, f1), t0 + dur);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(vol, t0);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    src.connect(flt); flt.connect(g); g.connect(this.master);
    src.start(t0); src.stop(t0 + dur + 0.02);
  },
  click() { this.tone(680, 0.05, 'square', 0.13); },
  select() { this.tone(540, 0.06, 'square', 0.15); this.tone(800, 0.07, 'square', 0.11, null, 0.05); },
  charge(p) { if (!isFinite(p)) p = 0.5; this.tone(200 + p * 520, 0.045, 'sawtooth', 0.06); },
  launch() { this.noise(0.24, 0.16, 'bandpass', 900, 2600); this.tone(320, 0.16, 'sine', 0.11, 760); },
  throwW() { this.noise(0.18, 0.12, 'highpass', 700, 1500); },
  bounce() { this.tone(440, 0.07, 'square', 0.11, 300); },
  hit() { this.noise(0.1, 0.2, 'bandpass', 1700, 520); this.tone(170, 0.09, 'square', 0.13, 95); },
  hurt() { this.tone(320, 0.14, 'sawtooth', 0.15, 120); },
  explode(big) {
    const s = big ? 1.5 : 1;
    this.noise(0.55 * s, 0.4, 'lowpass', 1900, 60);
    this.tone(90 * (big ? 0.7 : 1), 0.45 * s, 'sine', 0.28, 28);
    this.tone(155, 0.18, 'square', 0.13, 40);
    if (big) this.noise(0.9, 0.18, 'lowpass', 700, 40, 0.12);
  },
  splash() { this.noise(0.42, 0.28, 'highpass', 420, 3200); this.noise(0.5, 0.15, 'lowpass', 1200, 200, 0.05); this.tone(430, 0.3, 'sine', 0.09, 90); },
  fire() { this.noise(0.35, 0.15, 'bandpass', 700, 300); },
  burn() { this.noise(0.16, 0.09, 'bandpass', 1200, 500); },
  horn() { this.tone(196, 0.55, 'sawtooth', 0.15); this.tone(294, 0.55, 'sawtooth', 0.12, null, 0.02); this.tone(392, 0.75, 'sawtooth', 0.11, null, 0.04); },
  chest() { [523, 659, 784, 1046].forEach((n, i) => this.tone(n, i === 3 ? 0.24 : 0.09, 'square', 0.15, null, i * 0.09)); },
  seagull() { for (let i = 0; i < 3; i++) { this.tone(1200, 0.1, 'sawtooth', 0.07, 1900, i * 0.15); this.tone(1900, 0.1, 'sawtooth', 0.05, 1000, i * 0.15 + 0.08); } },
  anchor() { this.tone(120, 0.5, 'sine', 0.2, 45); this.noise(0.4, 0.18, 'lowpass', 900, 80); },
  wave() { this.noise(2.2, 0.32, 'lowpass', 500, 2200); this.tone(60, 2.0, 'sine', 0.15, 200); },
  waveCrash() { this.noise(0.9, 0.38, 'highpass', 300, 2600); },
  voodoo() { this.tone(700, 0.12, 'triangle', 0.13, 300); this.tone(500, 0.16, 'triangle', 0.11, 180, 0.1); },
  turn(t) { const b = t === 0 ? 440 : 330; this.tone(b, 0.12, 'square', 0.15); this.tone(b * 1.5, 0.2, 'square', 0.13, null, 0.1); },
  win() { [392, 494, 587, 784].forEach((n, i) => this.tone(n, 0.28, 'square', 0.17, null, i * 0.13)); this.tone(784, 0.6, 'square', 0.15, null, 0.55); },
  lose() { [392, 330, 262, 196].forEach((n, i) => this.tone(n, 0.3, 'sawtooth', 0.15, null, i * 0.16)); },
  die() { this.tone(310, 0.35, 'sawtooth', 0.17, 70); this.noise(0.3, 0.13, 'lowpass', 900, 120); }
};
