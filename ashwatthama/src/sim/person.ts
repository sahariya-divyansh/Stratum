import { clamp, gauss, type Rng } from '../engine/dsp.ts';
import { CUES, HIDDEN_CUES, type CueId, type HiddenCue } from '../engine/evidence.ts';
import type { Sample } from '../engine/recorder.ts';

/**
 * A simulated person in front of a simulated camera. Produces the same per-frame numbers a real
 * camera would, with the truth known, so the shipping engine can be scored.
 *
 * It is deliberately not a mirror of the engine. Rhythms drift, talking shakes the cheeks, breathing
 * changes during speech, light flickers, and honest people react to touchy questions. The engine is
 * told none of this.
 */
export interface Traits {
  /** Resting heart rate, breathing swing, slow wander: beats per minute. */
  hr: number;
  rsa: number;
  wander: number;
  /** Breaths per minute and blinks per second at rest. */
  breath: number;
  blink: number;
  /** Eye openness when open. */
  open: number;
  /** 0 (very light) to 1 (very dark). Sets both colour and how strongly the pulse shows. */
  tone: number;
  /** Typical answer delay and length in seconds. */
  delay: number;
  length: number;
  /** How many times longer a surprise question takes them, honest or not. */
  stump: number;
  /** Usual share of an answer that is silence. */
  hush: number;
  /** How fast their lips move while talking and at rest, in face heights a second. */
  mouth: { talk: number; rest: number };
  /** How lying changes this person, in units of their own variation. Drawn around the evidence. */
  lie: Record<CueId, number>;
  /** How hiding knowledge changes this person per showing. */
  hide: Record<HiddenCue['id'], number>;
  /** How strongly touchy questions stir this person when they are honest. 1 is typical. */
  nerves: number;
  /** Where their face rests. A stern person scores high on "brow" while feeling nothing. */
  rest: { press: number; brow: number; smile: number };
  /** How much their expression scores shift per degree of head turn (yaw, pitch). */
  leak: { brow: [number, number]; press: [number, number] };
  /** How much they fidget, and how far talking alone lifts their pulse in beats per minute. */
  lively: number;
  talk: number;
}

export interface Room {
  fps: number;
  /** Colour noise left after averaging a skin region, in 0..255 levels. */
  noise: number;
  /** Brightness multiplier; 1 is a well-lit face. */
  light: number;
  /** Slow brightness changes, as a fraction. */
  drift: number;
  /**
   * Colour disturbance inside the heartbeat's own frequency band, as a fraction. Comes from
   * movement, video compression and automatic white balance. This is what really limits camera
   * pulse reading, so it is tuned until errors match published results on real videos.
   */
  chroma: number;
  /** Restlessness of the head; 1 is someone sitting normally. */
  motion: number;
  /** Face width in pixels. */
  size: number;
  chest: boolean;
}

export interface Truth {
  hr: number;
  breath: number;
  blinks: number[];
  speaking: boolean;
}

/** `strength` scales every published effect: 1 as published, 0 means lying leaves no trace. */
export function drawTraits(r: Rng, strength = 1): Traits {
  const lie = {} as Traits['lie'];
  for (const c of CUES) lie[c.id] = strength * (c.d + c.tau * gauss(r));
  const hide = {} as Traits['hide'];
  for (const c of HIDDEN_CUES) hide[c.id] = strength * (c.d + c.tau * gauss(r));
  return {
    hr: clamp(74 + 10 * gauss(r), 52, 108),
    rsa: 1 + 3 * r(),
    wander: 1.4 + 1.6 * r(),
    breath: clamp(14.5 + 2.6 * gauss(r), 8, 22),
    blink: clamp(0.3 * Math.exp(0.45 * gauss(r)), 0.06, 0.8),
    open: 0.22 + 0.14 * r(),
    tone: r(),
    delay: 0.75 * Math.exp(0.25 * gauss(r)),
    length: 3.6 * Math.exp(0.35 * gauss(r)),
    // Honest people took 2.1 times as long over surprise questions as over control questions, and 1.4
    // times over expected ones (rosa2026). The ratio of the two is what counts here.
    stump: 1.5 * Math.exp(0.3 * gauss(r)),
    hush: clamp(0.24 + 0.09 * gauss(r), 0.04, 0.5),
    // Measured on 33 real speakers with word timings (real/speech.ts).
    mouth: { talk: 0.2 * Math.exp(0.22 * gauss(r)), rest: clamp(0.01 * Math.exp(gauss(r)), 0.002, 0.055) },
    lie,
    hide,
    nerves: Math.exp(0.5 * gauss(r)),
    // Ranges for the face come from running the real face model on synthetic faces (e2e/reader.html):
    // brow scores rest anywhere from 0.05 to 0.45 and shift by up to 0.017 per degree of turn.
    rest: { press: 0.02 + 0.2 * r(), brow: 0.05 + 0.4 * r(), smile: 0.02 + 0.2 * r() },
    leak: {
      brow: [0.009 * gauss(r), 0.007 * gauss(r)],
      press: [0.0016 * gauss(r), 0.0016 * gauss(r)],
    },
    lively: Math.exp(0.45 * gauss(r)),
    talk: 2.2 * Math.exp(0.4 * gauss(r)),
  };
}

export type RoomKind = 'good' | 'typical' | 'poor';

/**
 * Average error of the same pulse method on real recordings, which each kind of room is tuned to.
 * Good: seated, controlled light (POS on UBFC-rPPG and PURE, 1.1 to 2.2 bpm, arXiv 2511.21903).
 * Typical: people doing stressful tasks and talking (UBFC-PHYS, 4.5 bpm, arXiv 2210.00716).
 * Poor: hand-held phones, mixed light and skin tones (MMPD, 12.4 bpm, arXiv 2210.00716).
 */
export const ROOMS: Record<RoomKind, Room> = {
  good: { fps: 30, noise: 0.07, light: 1, drift: 0.01, chroma: 0.0033, motion: 0.7, size: 220, chest: true },
  typical: { fps: 30, noise: 0.13, light: 0.8, drift: 0.03, chroma: 0.0065, motion: 1, size: 170, chest: true },
  poor: { fps: 22, noise: 0.3, light: 0.5, drift: 0.08, chroma: 0.0290, motion: 1.6, size: 120, chest: false },
};

/** No two rooms are alike: a few are far worse than their kind suggests. */
export function drawRoom(kind: RoomKind, r: Rng): Room {
  const base = ROOMS[kind];
  const vary = (sd: number): number => Math.exp(sd * gauss(r));
  return {
    ...base,
    noise: base.noise * vary(0.3),
    chroma: base.chroma * vary(0.55),
    light: clamp(base.light * vary(0.15), 0.25, 1.15),
    drift: base.drift * vary(0.4),
    motion: base.motion * vary(0.3),
    size: base.size * vary(0.18),
    chest: base.chest && r() < 0.8,
  };
}

/** Relative size of the blood-volume signal in red, green and blue (de Haan & van Leest 2014). */
const PULSE_RGB = [0.33, 0.77, 0.53] as const;
/** Movement glare has its own colour, close to that of the light. */
const GLARE = [1, 0.96, 0.9] as const;
const ROI_LEVEL = [1, 1.04, 0.95, 0.93] as const;
const ROI_PULSE = [1.05, 1, 0.95, 0.95] as const;

const scaleOf = (id: CueId): number => CUES.find((c) => c.id === id)!.scale;

interface Bump {
  at: number;
  size: number;
  rise: number;
  hold: number;
  fall: number;
}

const bumpAt = (b: Bump, t: number): number => {
  const u = t - b.at;
  if (u <= 0) return 0;
  if (u < b.rise) return b.size * (0.5 - 0.5 * Math.cos((Math.PI * u) / b.rise));
  if (u < b.rise + b.hold) return b.size;
  return b.size * Math.exp(-(u - b.rise - b.hold) / b.fall);
};

/** Random walk that is pulled back to zero: a cheap stand-in for most slow body noise. */
class Drift {
  v = 0;
  private readonly sd: number;
  private readonly tau: number;
  constructor(sd: number, tau: number) {
    this.sd = sd;
    this.tau = tau;
  }
  step(dt: number, r: Rng): number {
    const a = Math.exp(-dt / this.tau);
    this.v = this.v * a + this.sd * Math.sqrt(1 - a * a) * gauss(r);
    return this.v;
  }
}

export interface AskOptions {
  lie: boolean;
  /** How loaded the question is, 0 for small talk to 1 for an accusation. */
  touchy: number;
  /** They couldn't have prepared for it. */
  surprise?: boolean;
}

interface Stretch {
  a: number;
  b: number;
}

interface Plan {
  ask: number;
  start: number;
  end: number;
  /** When the voice is on. */
  talk: Stretch[];
  /** When the lips move, which is not the same thing. */
  lips: Stretch[];
  shift: Partial<Record<CueId, number>>;
}

export class SimPerson {
  t = 0;
  readonly traits: Traits;
  readonly room: Room;
  readonly truth: Truth;
  /** Set while an answer is planned or under way. */
  plan: Plan | null = null;

  private readonly r: Rng;
  private beat: number;
  private breathPhase: number;
  private readonly bumps: Bump[] = [];
  private hush: Bump[] = [];
  private readonly d = {
    hr: new Drift(1, 9),
    settle: new Drift(2.2, 110),
    breathRate: new Drift(0.08, 15),
    breathSize: new Drift(0.14, 12),
    light: new Drift(1, 14),
    yaw: new Drift(1, 2.2),
    pitch: new Drift(1, 1.9),
    roll: new Drift(1, 3),
    up: new Drift(1, 6),
    gazeX: new Drift(0.05, 0.5),
    gazeY: new Drift(0.04, 0.5),
    press: new Drift(0.05, 4),
    brow: new Drift(0.05, 5),
    smile: new Drift(0.05, 6),
    browNoise: new Drift(0.045, 0.9),
    shake: [new Drift(1, 0.05), new Drift(1, 0.05), new Drift(1, 0.05), new Drift(1, 0.05)],
    // Shared colour disturbance (one per channel) and a private one for each region and channel.
    tint: [new Drift(1, 0.22), new Drift(1, 0.22), new Drift(1, 0.22)],
    blotch: Array.from({ length: 12 }, () => new Drift(1, 0.18)),
  };
  /** A spell of fidgeting, when colour disturbance is several times worse. */
  private fidget = 0;
  private closing = -1;
  private closeFor = 0.2;
  private lastBlink = -1;
  private blinkHold = 0;
  private glance: { until: number; x: number; y: number } | null = null;
  private burst: { at: number; dur: number; size: number; k: number } | null = null;
  private syllable = 0;
  private readonly busy = new Drift(0.45, 0.5);
  private readonly hum: number;
  private readonly sweatBumps: Bump[] = [];

  constructor(traits: Traits, room: Room, r: Rng) {
    this.traits = traits;
    this.room = room;
    this.r = r;
    this.beat = r();
    this.breathPhase = r();
    this.hum = -58 + 8 * r();
    this.truth = { hr: traits.hr, breath: traits.breath, blinks: [], speaking: false };
  }

  /** The question has just ended. The person will answer in their own time. */
  ask(o: AskOptions): Plan {
    const { r, traits: T } = this;
    const shift: Partial<Record<CueId, number>> = {};
    for (const c of CUES) {
      let s = o.lie ? T.lie[c.id] : 0;
      // A loaded question moves honest and lying people alike, mostly toward "looks nervous".
      const lean = c.id === 'pulse' || c.id === 'sweat' ? 0.25 : 0;
      s += o.touchy * T.nerves * (lean + c.touchy * gauss(r));
      shift[c.id] = s;
    }
    const timed = o.surprise ? 'surprise' : 'delay';
    const delay =
      T.delay * (o.surprise ? T.stump : 1) * Math.exp(scaleOf(timed) * (0.9 * gauss(r) + shift[timed]!));
    const length =
      T.length * Math.exp(scaleOf('length') * (0.9 * gauss(r) + shift.length!));
    const start = this.t + clamp(delay, 0.2, 9);
    const end = start + clamp(length, 0.5, 20);
    const talk = this.phrases(start, end, clamp(T.hush + scaleOf('pauses') * (0.9 * gauss(r) + shift.pauses!), 0, 0.7));
    // Lips part before the first sound and close after the last one, and in two pauses out of three
    // they never stop.
    const lips = talk.map((s) => ({ ...s }));
    lips[0]!.a = Math.max(this.t + 0.05, lips[0]!.a + clamp(-0.08 + 0.25 * gauss(r), -0.6, 0.4));
    lips[lips.length - 1]!.b += clamp(0.04 + 0.16 * gauss(r), -0.3, 0.5);
    for (let i = 1; i < lips.length; i++) if (r() < 0.66) lips[i - 1]!.b = lips[i]!.a;
    this.plan = { ask: this.t, start, end, talk, lips, shift };
    // Everyone's heart speeds up a little while talking; lying or nerves add to it.
    this.bumps.push({
      at: start - 0.3,
      size: T.talk + 0.8 * gauss(r) + scaleOf('pulse') * shift.pulse!,
      rise: 2,
      hold: end - start,
      fall: 5,
    });
    this.hush.push({
      at: this.t - 1,
      size: clamp(-scaleOf('breath') * shift.breath!, -0.8, 0.85),
      rise: 0.6,
      hold: Math.max(0.6, start - this.t),
      fall: 1,
    });
    this.sweatBumps.push({
      at: this.t + 1.6,
      size: 0.25 * Math.exp(0.5 * gauss(r) + scaleOf('sweat') * shift.sweat!),
      rise: 1.4,
      hold: 0.3,
      fall: 3.5,
    });
    return this.plan;
  }

  /** Breaks an answer into stretches of talk with pauses between them. */
  private phrases(start: number, end: number, silence: number): Stretch[] {
    const { r } = this;
    const gaps: number[] = [];
    let left = silence * (end - start);
    while (left > 0.3) {
      const g = Math.min(left, clamp(0.35 - 0.5 * Math.log(1 - r()), 0.35, 3));
      gaps.push(g);
      left -= g;
    }
    const talking = end - start - gaps.reduce((a, g) => a + g, 0);
    while (gaps.length && talking / (gaps.length + 1) < 0.35) gaps.pop();
    const cut = gaps.map(() => r()).sort((a, b) => a - b);
    const total = end - start - gaps.reduce((a, g) => a + g, 0);
    const out: Stretch[] = [];
    let at = start;
    let done = 0;
    gaps.forEach((g, i) => {
      const even = (i + 1) / (gaps.length + 1);
      const upto = total * (0.5 * even + 0.5 * cut[i]!);
      const b = at + Math.max(0.15, upto - done);
      out.push({ a: at, b });
      done += b - at;
      at = b + g;
    });
    out.push({ a: at, b: Math.max(at + 0.2, end) });
    return out;
  }

  /** An item appears in the hidden-knowledge test. `mine` marks the one being hidden. */
  show(mine: boolean): void {
    const { r, traits: T } = this;
    const s = mine ? T.hide : { pulse: 0, breath: 0, blink: 0, sweat: 0 };
    this.bumps.push({ at: this.t + 1.2, size: 2.2 * s.pulse, rise: 2.5, hold: 5, fall: 3 });
    this.hush.push({ at: this.t + 0.3, size: clamp(-0.25 * s.breath, -0.6, 0.6), rise: 1, hold: 7, fall: 1.5 });
    this.blinkHold = s.blink;
    this.sweatBumps.push({
      at: this.t + 1.6,
      size: 0.16 * Math.exp(0.6 * (gauss(r) + s.sweat)),
      rise: 1.4,
      hold: 0.3,
      fall: 3.5,
    });
  }

  /** Where in the current heartbeat this person is, 0..1, and how full their chest is. */
  get beatPhase(): number {
    return this.beat - Math.floor(this.beat);
  }

  get airNow(): number {
    return Math.sin(2 * Math.PI * this.breathPhase);
  }

  /** Skin conductance in microsiemens, for the optional sensor. */
  sweat(): number {
    return 4 + this.sweatBumps.reduce((a, b) => a + bumpAt(b, this.t), 0) + 0.004 * gauss(this.r);
  }

  /** Loudness at a microphone in decibels, for the optional sensor. */
  voice(): number {
    const { r, t } = this;
    const on = this.plan?.talk.some((s) => t >= s.a && t < s.b);
    // Closed consonants cut the sound for a moment, even mid-word.
    return on && r() > 0.05 ? -30 + 5 * gauss(r) : this.hum + 1.5 * gauss(r);
  }

  step(): Sample {
    const { r, traits: T, room: R, d } = this;
    const dt = 1 / R.fps;
    // Webcams do not deliver frames perfectly evenly.
    this.t += dt * (1 + 0.08 * (r() - 0.5));
    const t = this.t;
    const p = this.plan;
    const speaking = !!p && t >= p.start && t < p.end;
    this.truth.speaking = speaking;
    const near = !!p && t >= p.ask && t < p.end + 0.2;
    const sh = (id: CueId): number => p?.shift[id] ?? 0;

    // Breath.
    this.hush = this.hush.filter((b) => t - b.at < b.rise + b.hold + 6 * b.fall);
    const hush = clamp(this.hush.reduce((a, b) => a + bumpAt(b, t), 0), -0.9, 0.9);
    const rate = (T.breath / 60) * (1 + d.breathRate.step(dt, r)) * (speaking ? 0.75 : 1) * (1 - 0.45 * hush);
    this.breathPhase += rate * dt;
    const size = (1 + d.breathSize.step(dt, r)) * (speaking ? 0.65 : 1) * (1 - 0.55 * hush);
    const u = 2 * Math.PI * this.breathPhase;
    const air = size * (Math.sin(u) + 0.22 * Math.sin(2 * u + 0.6));
    this.truth.breath = rate * 60;

    // Heart.
    const bpm =
      T.hr +
      // Most people arrive a little keyed up and calm down over the first minutes.
      4 * Math.exp(-t / 90) +
      d.settle.step(dt, r) +
      T.wander * d.hr.step(dt, r) +
      T.rsa * Math.sin(u + 0.5) +
      this.bumps.reduce((a, b) => a + bumpAt(b, t), 0);
    this.truth.hr = bpm;
    this.beat += (bpm / 60) * dt;
    const q = 2 * Math.PI * this.beat;
    const wave = Math.sin(q) + 0.38 * Math.sin(2 * q - 0.9) + 0.12 * Math.sin(3 * q - 1.7);

    // Head.
    const lively = R.motion * T.lively * (near ? Math.exp(scaleOf('head') * sh('head')) : 1) * (speaking ? 1.8 : 1);
    const yaw = 5 * lively * d.yaw.step(dt, r);
    const pitch = 3.4 * lively * d.pitch.step(dt, r);
    const roll = 2 * d.roll.step(dt, r);
    const up = 0.006 * R.motion * d.up.step(dt, r);

    // Skin colour. Darker skin reflects less light and shows a weaker pulse.
    const dark = T.tone;
    const base = [208 - 128 * dark, 160 - 112 * dark, 140 - 106 * dark];
    const depth = 0.0085 * (1 - 0.72 * dark);
    const light = R.light * (1 + R.drift * d.light.step(dt, r));
    const glare = 0.0016 * yaw + 0.0011 * pitch;
    if (this.fidget > 0) this.fidget -= dt;
    else if (r() < 0.035 * R.motion * dt) this.fidget = 1 + 3 * r();
    const stir = R.chroma * (this.fidget > 0 ? 4 : 1) * (speaking ? 1.35 : 1);
    const tint = d.tint.map((x) => stir * x.step(dt, r));
    const rgb = new Float64Array(12);
    for (let k = 0; k < 4; k++) {
      // Talking makes the cheeks shimmer; the forehead stays calm.
      const shimmer = d.shake[k]!.step(dt, r) * (speaking && k > 1 ? 0.004 : 0.0007) * R.motion;
      const side = k === 2 ? 1 : k === 3 ? -1 : 0.15;
      for (let c = 0; c < 3; c++) {
        const beatPart = 1 - depth * ROI_PULSE[k]! * PULSE_RGB[c]! * wave * 1.3;
        const blotch = 0.8 * stir * d.blotch[3 * k + c]!.step(dt, r);
        const v =
          base[c]! *
          ROI_LEVEL[k]! *
          light *
          beatPart *
          (1 + (side * glare + shimmer) * GLARE[c]! + tint[c]! + blotch);
        rgb[3 * k + c] = clamp(v + R.noise * gauss(r), 0, 255);
      }
    }

    // Blinks. The rate bends with speech, effort, and whatever lying does to this person.
    const tilt = (z: number, seconds: number): number => {
      const c = Math.sqrt(T.blink * seconds);
      return clamp(c + z / 2, 0.1, 9) ** 2 / (c * c);
    };
    let hazard = T.blink * (speaking ? 1.35 : 1);
    if (p && t >= p.ask && t < p.end) hazard *= tilt(sh('blinkDuring'), p.end - p.ask);
    else if (p && t >= p.end && t < p.end + 4) hazard *= tilt(sh('blinkAfter'), 4);
    if (this.blinkHold) hazard *= tilt(this.blinkHold, 7);
    if (this.closing < 0 && t - this.lastBlink > 0.35 && r() < hazard * dt * 1.12) {
      this.closing = t;
      this.lastBlink = t;
      this.closeFor = 0.14 + 0.14 * r();
      this.truth.blinks.push(t);
    }
    let shut = 0;
    if (this.closing >= 0) {
      const v = (t - this.closing) / this.closeFor;
      if (v >= 1) this.closing = -1;
      else shut = v < 0.35 ? v / 0.35 : v < 0.55 ? 1 : 1 - (v - 0.55) / 0.45;
    }
    const jitter = 0.018 * (170 / R.size);

    // Gaze: small wander plus glances away, more of them while thinking.
    if (!this.glance && r() < (near ? 0.22 * Math.exp(0.5 * sh('gaze')) : 0.07) * dt) {
      const a = 2 * Math.PI * r();
      this.glance = { until: t + 0.5 + r(), x: 0.5 * Math.cos(a), y: 0.4 * Math.sin(a) };
    }
    if (this.glance && t > this.glance.until) this.glance = null;
    // Lids lower when the eyes look down, which is easy to mistake for a blink.
    const droop = this.glance ? clamp(this.glance.y, 0, 0.4) * 0.9 : 0;

    // Split-second expressions come at random and know nothing about lies.
    if (!this.burst && r() < 0.06 * (near ? Math.exp(0.5 * sh('bursts')) : 1) * dt) {
      this.burst = { at: t, dur: 0.12 + 0.3 * r(), size: 0.15 + 0.3 * r(), k: Math.floor(4 * r()) };
    }
    let flash = 0;
    if (this.burst) {
      const v = (t - this.burst.at) / this.burst.dur;
      if (v >= 1) this.burst = null;
      else flash = this.burst.size * Math.sin(Math.PI * v);
    }
    const flashOn = (k: number): number => (this.burst?.k === k ? flash : 0);

    const pace = 4.3 + 0.8 * Math.sin(t * 1.7);
    this.syllable += dt * 2 * Math.PI * pace;
    const moving = p?.lips.some((s) => t >= s.a && t < s.b) ?? false;
    const busy = Math.exp(this.busy.step(dt, r) - 0.1);
    // A swing of size A at f cycles a second covers 4Af; steady noise at 30 frames a second, about 19 times its size.
    const swing = moving ? (T.mouth.talk * busy) / (4 * pace) : 0;
    const lip = 0.004 + swing * (1.3 + Math.sin(this.syllable)) + (T.mouth.rest / 19) * gauss(r);
    const still = near && !speaking;
    const afterwards = !!p && t >= p.end && t < p.end + 2;
    const s01 = (v: number): number => clamp(v + 0.012 * gauss(r), 0, 1);
    const browMove = d.brow.step(dt, r) + (near ? scaleOf('brow') * sh('brow') : 0);

    return {
      t,
      ok: true,
      rgb,
      open: Math.max(0.02, T.open * (1 - droop) * (1 - 0.88 * shut) + jitter * gauss(r)),
      shut: s01(0.08 + 0.6 * droop + 0.85 * shut),
      gazeX: d.gazeX.step(dt, r) + (this.glance?.x ?? 0),
      gazeY: d.gazeY.step(dt, r) + (this.glance?.y ?? 0),
      lip: Math.max(0, lip),
      press: s01(
        T.rest.press +
          d.press.step(dt, r) +
          T.leak.press[0] * yaw +
          T.leak.press[1] * pitch +
          (still || afterwards ? scaleOf('lips') * sh('lips') : 0) +
          flashOn(0),
      ),
      browDown: s01(0.3 * T.rest.brow + 0.5 * browMove + flashOn(1)),
      browUp: s01(
        0.7 * T.rest.brow +
          0.5 * browMove +
          d.browNoise.step(dt, r) +
          T.leak.brow[0] * yaw +
          T.leak.brow[1] * pitch +
          flashOn(2),
      ),
      smile: s01(T.rest.smile + d.smile.step(dt, r) + flashOn(3)),
      cheek: s01(0.5 * T.rest.smile + 0.5 * d.smile.v),
      skew: 0.02 + 0.01 * gauss(r),
      yaw: yaw + 0.15 * gauss(r),
      pitch: pitch + 0.15 * gauss(r),
      roll,
      bob: up + 0.0016 * air + 0.0006 * gauss(r),
      chest: R.chest ? 0.012 * air + 0.004 * R.motion * d.up.v + 0.0015 * gauss(r) : NaN,
      size: R.size,
      luma: (0.3 * rgb[0]! + 0.59 * rgb[1]! + 0.11 * rgb[2]!),
      clip: 0,
    };
  }
}
