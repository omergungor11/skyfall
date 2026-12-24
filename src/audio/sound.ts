import { clamp, len, smoothstep } from "../math/vec";
import type { Flight, Sample } from "../physics/flight";
import { DiveSound } from "../play/dive";
import type { Close, Pass } from "../play/near";
import { WallSound } from "./wall";

/** Everything is synthesised: wind from filtered noise, a pulse and a drone under it. */
export class Sound {
  private ctx = new AudioContext();
  private master = this.ctx.createGain();
  private wind = this.ctx.createGain();
  private windF = this.ctx.createBiquadFilter();
  private hiss = this.ctx.createGain();
  private pad = this.ctx.createGain();
  private padF = this.ctx.createBiquadFilter();
  private noise: AudioBuffer;
  private dive: DiveSound;
  private wall: WallSound;
  private beat = -1;
  private shot = -1;
  private opened = false;
  private landed = false;
  private jumped = false;

  constructor(public f: Flight) {
    const c = this.ctx;
    this.master.gain.value = 0.7;
    const lim = c.createDynamicsCompressor();
    // what still gets past the limiter is rounded off, not cut
    const round = c.createWaveShaper();
    round.curve = Float32Array.from({ length: 4097 }, (_, i) => {
      const x = (i / 2048 - 1) * 2;
      return Math.sign(x) * (Math.min(Math.abs(x), 0.7) + 0.27 * Math.tanh(Math.max(0, Math.abs(x) - 0.7) / 0.27));
    });
    const half = c.createGain();
    half.gain.value = 0.5;
    this.master.connect(lim).connect(half).connect(round).connect(c.destination);
    this.noise = c.createBuffer(1, c.sampleRate * 4, c.sampleRate);
    const d = this.noise.getChannelData(0);
    let b = 0;
    for (let i = 0; i < d.length; i++) d[i] = (b = 0.97 * b + 0.03 * (Math.random() * 2 - 1)) * 6 + (Math.random() * 2 - 1) * 0.12;
    const src = c.createBufferSource();
    src.buffer = this.noise;
    src.loop = true;
    this.windF.type = "lowpass";
    src.connect(this.windF).connect(this.wind).connect(this.master);
    const hp = c.createBiquadFilter();
    hp.type = "bandpass";
    hp.frequency.value = 2600;
    src.connect(hp).connect(this.hiss).connect(this.master);
    this.dive = new DiveSound(c, src, this.master);
    this.wall = new WallSound(c, src, this.master);
    src.start();
    this.wind.gain.value = this.hiss.gain.value = this.pad.gain.value = 0;
    this.padF.type = "lowpass";
    this.padF.connect(this.pad).connect(this.master);
    for (const [fr, de] of [[55, 0], [55.3, 3], [82.4, -4], [110.4, 5], [164.8, -3]] as const) {
      const o = c.createOscillator();
      o.type = "sawtooth";
      o.frequency.value = fr;
      o.detune.value = de;
      const g = c.createGain();
      g.gain.value = 0.09;
      o.connect(g).connect(this.padF);
      o.start();
    }
  }
  resume() { void this.ctx.resume(); }
  /** Nobody can see the page: the clock of the sound stops with it. */
  sleep(on: boolean) { void (on ? this.ctx.suspend() : this.ctx.resume()); }
  mute(m: boolean) { this.master.gain.setTargetAtTime(m ? 0 : 0.7, this.ctx.currentTime, 0.08); }

  private thump(freq: number, gain: number, dur: number, noisy = 0.3) {
    const c = this.ctx;
    const t = c.currentTime;
    const o = c.createOscillator();
    const g = c.createGain();
    o.frequency.setValueAtTime(freq * 2.6, t);
    o.frequency.exponentialRampToValueAtTime(freq, t + 0.09);
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.0008, t + dur);
    o.connect(g).connect(this.master);
    o.start(t);
    o.stop(t + dur);
    const n = c.createBufferSource();
    n.buffer = this.noise;
    const ng = c.createGain();
    ng.gain.setValueAtTime(gain * noisy, t);
    ng.gain.exponentialRampToValueAtTime(0.0008, t + dur * 0.6);
    n.connect(ng).connect(this.master);
    n.start(t, Math.random() * 3, dur);
  }

  /** near: metres from camera to pilot. rock: how close the mountain is, in a flight of your own. */
  update(s: Sample, film: number, shot: number, rate: number, near: number, playing: boolean, rock: { close: Close; passes: readonly Pass[] } | null = null) {
    const t = this.ctx.currentTime;
    const v = len(s.v);
    const ev = this.f.events;
    const hush = this.dive.update(s, rate, 0.35 + 0.65 * smoothstep(90, 4, near), playing) * this.wall.update(rock?.close ?? null, rock?.passes ?? [], s, playing);
    const a = playing ? (Math.pow(clamp(v / 75, 0, 1), 1.5) * (0.35 + 0.65 * smoothstep(90, 4, near)) + 0.05) * hush : 0;
    this.wind.gain.setTargetAtTime(a * 0.9, t, 0.08);
    this.windF.frequency.setTargetAtTime((160 + v * 22) * (0.45 + 0.55 * rate), t, 0.1);
    this.hiss.gain.setTargetAtTime(a * 0.8 * smoothstep(15, 70, v) * rate, t, 0.1);
    const flying = s.t > ev.exit && s.t < ev.deploy;
    this.pad.gain.setTargetAtTime(playing ? (flying ? 0.5 * (0.4 + 0.6 * hush) : 0.3) : 0, t, 0.6);
    this.padF.frequency.setTargetAtTime(flying ? 260 + 9 * v * rate : 190, t, 0.4);
    if (!playing) return;
    const n = Math.floor(film * 2);
    if (n !== this.beat) {
      this.beat = n;
      if (flying && s.t > ev.exit + 5) this.thump(n % 4 === 0 ? 46 : 58, n % 2 ? 0.16 : 0.38, 0.32, 0.12);
      else if (s.t < ev.exit && n % 2 === 0) this.thump(40, 0.3, 0.25, 0.02); // heartbeat
    }
    if (shot !== this.shot) {
      if (this.shot >= 0 && flying) this.thump(34, 0.75, 1.5, 0.25);
      this.shot = shot;
    }
    const off = s.t > ev.exit - 0.1;
    if (off && !this.jumped && s.t < ev.exit + 0.5) this.thump(52, 0.45, 0.25, 1.4); // boots leaving the snow
    this.jumped = off;
    const op = s.t > ev.deploy + 2.2 && s.t < ev.open + 4;
    if (op && !this.opened) this.thump(62, 1, 0.8, 1.6);
    this.opened = op;
    const la = s.t > ev.land;
    if (la && !this.landed) this.thump(70, 0.5, 0.2, 0.9);
    this.landed = la;
  }
}
