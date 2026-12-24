import { analyseBreath } from './breath.ts';
import { clamp, mean, median } from './dsp.ts';
import { findBlinks } from './eyes.ts';
import type { Channel } from './evidence.ts';
import { findBursts, viewQuality } from './features.ts';
import { analysePulse, PULSE_FS, pulsePhase, pulseReliability, type PulseAnalysis } from './pulse.ts';
import type { Recorder } from './recorder.ts';
import { lipFloor, speechIn } from './speech.ts';

/** Something the engine just noticed. Drives the tree on screen; carries no judgement. */
export interface Happening {
  t: number;
  channel: Channel;
  /** 0..1. */
  size: number;
}

/** What the screen shows while the camera runs. Refreshed a few times a second. */
export interface Live {
  t: number;
  /** Face currently in view. */
  face: boolean;
  bpm: number;
  pulseRel: number;
  /** Position inside the current heartbeat at time t, 0..1. */
  beat: number;
  breaths: number;
  breathRel: number;
  /** Current chest position, about -1.5 (out) to 1.5 (in). */
  air: number;
  /** Blinks seen in the last 60 seconds, and when the latest one happened. */
  blinks: number;
  lastBlink: number;
  speaking: boolean;
  /** A microphone is on and can tell the voice from the room. */
  heard: boolean;
  view: number;
  fps: number;
  luma: number;
  clip: number;
  size: number;
  restless: number;
  /** The last few seconds of pulse waveform at PULSE_FS. */
  wave: Float32Array;
  happenings: Happening[];
}

export const LIVE_WAVE_SECONDS = 5;

export class LiveReader {
  private pulse: PulseAnalysis | null = null;
  private bpm = 0;
  private rel = 0;
  private breaths = 0;
  private breathRel = 0;
  private air = 0;
  private floor = 0.02;
  private slowAt = -1;
  private readonly seen: Record<Channel, number> = {
    pulse: 0,
    breath: 0,
    eyes: 0,
    face: 0,
    head: 0,
    timing: 0,
    sensor: 0,
  };
  private talking = false;
  private calmBpm = 0;

  /** `at` is the moment to describe, on the recorder's clock; negative means the latest sample. */
  read(rec: Recorder, at: number): Live {
    const t1 = rec.last;
    const now = at < 0 ? t1 : at;
    const span = t1 - rec.first;
    if (span > 9) {
      const t0 = Math.max(rec.first, t1 - 14);
      this.pulse = analysePulse(rec.view('t', t0), rec.skin(t0), t0, t1, 1);
      const { f, conf } = this.pulse.rate;
      if (f.length) {
        const rel = pulseReliability(mean(conf) + 0.02, rec.fps());
        // The shown rate glides, and follows confident readings faster than doubtful ones.
        const target = f[f.length - 1]!;
        this.bpm = this.bpm ? this.bpm + (0.15 + 0.45 * rel) * (target - this.bpm) : target;
        this.rel += 0.4 * (rel - this.rel);
      }
    }
    if (t1 - this.slowAt > 1 && span > 18) {
      this.slowAt = t1;
      const t0 = Math.max(rec.first, t1 - 40);
      const b = analyseBreath(rec.view('t', t0), rec.view('chest', t0), rec.view('bob', t0), t0, t1);
      if (b.rate.f.length) {
        this.breaths = median(b.rate.f.slice(-5));
        this.breathRel = b.quality;
        this.air = clamp(b.wave[b.wave.length - 1] ?? 0, -2, 2);
      }
      this.floor = lipFloor(rec.view('t', t0), rec.view('lip', t0));
    }
    const m0 = Math.max(rec.first, t1 - 60);
    const blinks = findBlinks(rec.view('t', m0), rec.view('open', m0), rec.view('shut', m0));
    const s0 = t1 - 2.5;
    const { spans: talk, heard } = speechIn(rec, s0, t1, this.floor);
    const turn = rec.view('yaw', t1 - 3);
    let restless = 0;
    for (let i = 3; i < turn.length; i += 3) restless += Math.abs(turn[i]! - turn[i - 3]!);

    const speaking = talk.length > 0 && t1 - talk[talk.length - 1]!.b < 0.35;
    const happenings = this.notice(rec, t1, blinks, speaking, restless / 3);

    const wave = new Float32Array(LIVE_WAVE_SECONDS * PULSE_FS);
    if (this.pulse) {
      const w = this.pulse.wave;
      const from = Math.max(0, w.length - wave.length);
      for (let i = from; i < w.length; i++) wave[wave.length - (w.length - i)] = w[i]!;
    }
    return {
      t: now,
      face: now - t1 < 0.6 && rec.n > 0,
      bpm: this.bpm,
      pulseRel: this.rel,
      beat: this.pulse && this.bpm ? pulsePhase(this.pulse, this.bpm, now) : 0,
      breaths: this.breaths,
      breathRel: this.breathRel,
      air: this.air,
      blinks: blinks.length * (60 / Math.max(20, Math.min(60, span))),
      lastBlink: blinks.length ? blinks[blinks.length - 1]!.t : -1,
      speaking,
      heard,
      view: viewQuality(rec, t1 - 2, t1 + 0.01),
      fps: rec.fps(),
      luma: median(rec.view('luma', t1 - 2)),
      clip: mean(rec.view('clip', t1 - 2)),
      size: median(rec.view('size', t1 - 2)),
      restless: turn.length ? restless / 3 : 0,
      wave,
      happenings,
    };
  }

  /** Lists what is new since the last call. */
  private notice(
    rec: Recorder,
    now: number,
    blinks: readonly { t: number; dur: number }[],
    speaking: boolean,
    restless: number,
  ): Happening[] {
    const out: Happening[] = [];
    const add = (channel: Channel, t: number, size: number, gap: number): void => {
      if (t <= this.seen[channel] + gap) return;
      this.seen[channel] = t;
      out.push({ t, channel, size: clamp(size, 0.15, 1) });
    };
    for (const b of blinks) if (b.t > now - 3) add('eyes', b.t, 0.25 + 2 * (b.dur - 0.1), 0);
    const t = rec.view('t', now - 2);
    for (const c of ['browDown', 'browUp', 'smile', 'press'] as const) {
      for (const b of findBursts(t, rec.view(c, now - 2))) add('face', b.t, 1.6 * b.size, 0.4);
    }
    if (speaking !== this.talking) {
      this.talking = speaking;
      if (speaking) add('timing', now, 0.6, 1);
    } else if (speaking) add('timing', now, 0.3, 0.8);
    if (restless > 14) add('head', now, restless / 60, 1.1);
    if (this.breaths > 0 && this.breathRel > 0.2) {
      add('breath', now, 0.25 + 0.4 * this.breathRel, 60 / this.breaths);
    }
    if (this.bpm > 0 && this.rel > 0.15) {
      this.calmBpm = this.calmBpm ? this.calmBpm + 0.02 * (this.bpm - this.calmBpm) : this.bpm;
      add('pulse', now, 0.2 + Math.abs(this.bpm - this.calmBpm) / 12, 2.4);
    }
    return out;
  }
}
