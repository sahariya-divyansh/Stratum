import { analyseBreath, lineLength, typicalLineLength } from './breath.ts';
import { clamp, mad, mean, median, quantile, type Num } from './dsp.ts';
import type { CueId } from './evidence.ts';
import { countBetween, findBlinks, gazeAway } from './eyes.ts';
import { analysePulse, pulseReliability } from './pulse.ts';
import { lipFloor, speechIn } from './speech.ts';
import type { Column, Recorder } from './recorder.ts';

/** When things happened around one answer, in recorder time. */
export interface Moment {
  /** The question ended. */
  ask: number;
  /** The answer began. */
  start: number;
  /** The answer ended. */
  end: number;
  /** Nobody was noticed talking, so the two times above are only a guess at where to look. */
  guessed?: boolean;
}

export interface Measured {
  /** Value in the cue's raw unit. */
  x: number;
  /**
   * How far this reading can be trusted, 0..1: the share of its variation that is real change in the
   * person and not measurement error. Half means the error is as large as the thing measured.
   */
  rel: number;
}
export type Features = Partial<Record<CueId, Measured>>;

/** Seconds of quiet after an answer that the engine uses. */
export const AFTER = 4;
/** Seconds before the question searched for this person's current resting heart rate. */
export const REST = 45;

/** Slow-moving facts about this person and this room, refreshed between answers. */
export interface Norms {
  lipFloor: number;
  gazeX: number;
  gazeY: number;
  /** Blinks per second. */
  blinkRate: number;
  /** Short expressions per second. */
  burstRate: number;
  brow: number;
  press: number;
  /** How far those two scores shift per degree of yaw and pitch, for this face. */
  leak: { brow: [number, number]; press: [number, number] };
}

/**
 * Turning the head changes how the face model scores an unmoved brow, by an amount that differs
 * between faces. This learns that amount so it can be taken out. The small ridge term keeps the
 * answer at zero when the head has hardly moved.
 */
function learnLeak(y: Num, yaw: Num, pitch: Num): [number, number] {
  const my = mean(y);
  const ma = mean(yaw);
  const mb = mean(pitch);
  const n = y.length;
  let aa = 0.8 * n;
  let bb = 0.8 * n;
  let ab = 0;
  let ay = 0;
  let by = 0;
  for (let i = 0; i < n; i++) {
    const a = yaw[i]! - ma;
    const b = pitch[i]! - mb;
    const v = y[i]! - my;
    aa += a * a;
    bb += b * b;
    ab += a * b;
    ay += a * v;
    by += b * v;
  }
  const det = aa * bb - ab * ab;
  return n > 60 && det > 0 ? [(ay * bb - by * ab) / det, (by * aa - ay * ab) / det] : [0, 0];
}

const BURST_COLUMNS = ['browDown', 'browUp', 'smile', 'cheek', 'press'] as const;

/**
 * Split-second expressions: a score that leaps clear of its surroundings and falls back within half
 * a second. The noise level comes from the same trace, so a jittery camera raises the bar.
 */
export function findBursts(t: Num, x: Num): { t: number; dur: number; size: number }[] {
  const n = t.length;
  const out: { t: number; dur: number; size: number }[] = [];
  if (n < 30) return out;
  const diff = new Float64Array(n - 1);
  for (let i = 1; i < n; i++) diff[i - 1] = x[i]! - x[i - 1]!;
  const bar = Math.max(0.09, 6 * mad(diff));
  let i = 1;
  while (i < n - 1) {
    const from = Math.max(0, i - 8);
    let base = Infinity;
    for (let j = from; j < i; j++) base = Math.min(base, x[j]!);
    if (x[i]! - base > bar && x[i - 1]! - base <= bar) {
      let k = i;
      let top = x[i]!;
      while (k < n && x[k]! - base > bar / 2 && t[k]! - t[i]! <= 0.55) {
        top = Math.max(top, x[k]!);
        k++;
      }
      const dur = t[Math.min(k, n - 1)]! - t[i]!;
      if (k < n && dur >= 0.05 && dur <= 0.5) out.push({ t: t[i]!, dur, size: top - base });
      i = k + 6;
    } else i++;
  }
  return out;
}

export function learnNorms(rec: Recorder, t0?: number, t1?: number): Norms {
  const t = rec.view('t', t0, t1);
  const span = t.length > 1 ? t[t.length - 1]! - t[0]! : 1;
  const blinks = findBlinks(t, rec.view('open', t0, t1), rec.view('shut', t0, t1));
  let bursts = 0;
  for (const c of BURST_COLUMNS) bursts += findBursts(t, rec.view(c, t0, t1)).length;
  const yaw = rec.view('yaw', t0, t1);
  const pitch = rec.view('pitch', t0, t1);
  const down = rec.view('browDown', t0, t1);
  const brow = rec.view('browUp', t0, t1).map((v, i) => v + down[i]!);
  const press = rec.view('press', t0, t1);
  const leak = { brow: learnLeak(brow, yaw, pitch), press: learnLeak(press, yaw, pitch) };
  const level = (y: Num, w: [number, number]): number =>
    median(Array.from(y, (v, i) => v - w[0] * yaw[i]! - w[1] * pitch[i]!));
  return {
    lipFloor: lipFloor(t, rec.view('lip', t0, t1)),
    gazeX: median(rec.view('gazeX', t0, t1)),
    gazeY: median(rec.view('gazeY', t0, t1)),
    // One assumed blink every four seconds steadies the estimate for the first half minute.
    blinkRate: (blinks.length + 5) / (span + 20),
    burstRate: (bursts + 2) / (span + 20),
    brow: level(brow, leak.brow),
    press: level(press, leak.press),
    leak,
  };
}

/** Variance-steadied difference between a count and what was expected. About one unit of noise. */
const countShift = (count: number, expected: number): number =>
  2 * (Math.sqrt(count + 0.375) - Math.sqrt(expected + 0.375));

export function frameRate(rec: Recorder, t0: number, t1: number): number {
  const t = rec.view('t', t0, t1);
  return t.length > 1 ? (t.length - 1) / (t[t.length - 1]! - t[0]!) : 0;
}

/** How well the camera sees the face: size, exposure, frame rate, and how far the head is turned. */
export function viewQuality(rec: Recorder, t0: number, t1: number): number {
  const t = rec.view('t', t0, t1);
  if (t.length < 5) return 0;
  const size = median(rec.view('size', t0, t1));
  const yaw = median(rec.view('yaw', t0, t1).map(Math.abs));
  const pitch = median(rec.view('pitch', t0, t1).map(Math.abs));
  const fps = frameRate(rec, t0, t1);
  return (
    clamp((size - 50) / 90, 0, 1) *
    clamp((fps - 8) / 12, 0, 1) *
    clamp((45 - Math.max(yaw, pitch)) / 25, 0, 1)
  );
}

/** Sensors plugged into the recorder under these names feed the matching cues. */
export const EXTRA = { sweat: 'sweat', heart: 'heart' } as const;

/**
 * Heart rate during the answer minus the current resting level. The resting level is the lower
 * third of the last 45 seconds. A shorter "just before the question" window looks more natural but
 * still holds the previous answer's raised pulse, so several lies in a row would cancel out.
 */
function heartRise(
  t: Num,
  bpm: Num,
  m: Moment,
): { x: number; used: (i: number) => boolean } {
  const during = (at: number) => at >= m.start && at <= m.end + 3;
  const rest = (at: number) => at >= m.ask - REST && at <= m.ask;
  const a: number[] = [];
  const b: number[] = [];
  for (let i = 0; i < t.length; i++) {
    if (during(t[i]!)) a.push(bpm[i]!);
    else if (rest(t[i]!)) b.push(bpm[i]!);
  }
  return {
    x: a.length && b.length > 5 ? mean(a) - quantile(b, 0.35) : NaN,
    used: (i) => during(t[i]!) || rest(t[i]!),
  };
}

/**
 * Turns one answer into numbers. Uses only data between `ask - REST` and `end + AFTER + 3`.
 * `surprise` marks a question nobody could have prepared for. Those slow honest people down too, by
 * about half again, so their delay is a sign of its own and never compared with easy questions.
 */
export function measure(rec: Recorder, m: Moment, norms: Norms, detail?: number, surprise = false): Features {
  const out: Features = {};
  const view = viewQuality(rec, m.ask, m.end);
  const from = Math.max(rec.first, m.ask - 25);
  const to = Math.min(rec.last, m.end + AFTER + 3);

  const avg = (t: Num, f: Num, a: number, b: number): number => {
    const v: number[] = [];
    for (let i = 0; i < t.length; i++) if (t[i]! >= a && t[i]! <= b) v.push(f[i]!);
    return mean(v);
  };
  const strap = rec.extra.get(EXTRA.heart);
  if (strap && strap.t.length > 5 && strap.t[strap.t.length - 1]! > m.start) {
    const { x } = heartRise(strap.t, strap.x, m);
    if (Number.isFinite(x)) out.pulse = { x, rel: 1 };
  } else {
    const h0 = Math.max(rec.first, m.ask - REST);
    if (to - h0 > 12) {
      const p = analysePulse(rec.view('t', h0, to), rec.skin(h0, to), h0, to, 1);
      const { x, used } = heartRise(p.rate.t, p.rate.f, m);
      const conf = mean(p.rate.conf.filter((_, i) => used(i)));
      if (Number.isFinite(x)) out.pulse = { x, rel: pulseReliability(conf, frameRate(rec, h0, to)) };
    }
  }

  // Breathing in the gap between hearing the question and speaking, when it is not disturbed by talk.
  if (to - from > 20) {
    const b = analyseBreath(
      rec.view('t', from, to),
      rec.view('chest', from, to),
      rec.view('bob', from, to),
      from,
      to,
    );
    const len = lineLength(b, m.ask - 1.5, Math.max(m.start, m.ask + 1));
    const usual = typicalLineLength(b);
    if (len > 0 && usual > 0) {
      out.breath = { x: Math.log(len / usual), rel: 0.7 * b.quality };
    }
  }

  const et = rec.view('t', m.ask - 1, to);
  const blinks = findBlinks(et, rec.view('open', m.ask - 1, to), rec.view('shut', m.ask - 1, to));
  const talk = Math.max(0.5, m.end - m.ask);
  out.blinkDuring = {
    x: countShift(countBetween(blinks, m.ask, m.end), norms.blinkRate * talk),
    rel: view,
  };
  const tail = Math.max(0.5, Math.min(AFTER, to - m.end));
  out.blinkAfter = {
    x: countShift(countBetween(blinks, m.end, m.end + tail), norms.blinkRate * tail),
    rel: view * clamp(tail / AFTER, 0, 1),
  };

  out.gaze = {
    x: gazeAway(
      rec.view('gazeX', m.ask, m.end),
      rec.view('gazeY', m.ask, m.end),
      norms.gazeX,
      norms.gazeY,
    ),
    rel: view,
  };

  /** A score's average between two times, with the effect of head turns taken out. */
  const levelled = (cols: readonly Column[], w: [number, number], a: number, b: number): number[] => {
    const yaw = rec.view('yaw', a, b);
    const pitch = rec.view('pitch', a, b);
    const parts = cols.map((c) => rec.view(c, a, b));
    return Array.from(yaw, (y, i) => parts.reduce((s, p) => s + p[i]!, 0) - w[0] * y - w[1] * pitch[i]!);
  };

  // Lips can only be pressed when they are not busy talking.
  const quiet = [
    ...levelled(['press'], norms.leak.press, m.ask, m.start),
    ...levelled(['press'], norms.leak.press, m.end, m.end + 2),
  ];
  if (quiet.length > 8) out.lips = { x: mean(quiet) - norms.press, rel: view };

  const brow = levelled(['browDown', 'browUp'], norms.leak.brow, m.ask, m.end);
  if (brow.length > 5) out.brow = { x: mean(brow) - norms.brow, rel: view };

  let bursts = 0;
  for (const c of BURST_COLUMNS) {
    bursts += countBetween(
      findBursts(rec.view('t', m.ask, m.end + 1), rec.view(c, m.ask, m.end + 1)),
      m.ask,
      m.end + 1,
    );
  }
  out.bursts = { x: countShift(bursts, norms.burstRate * (talk + 1)), rel: view };

  // Head movement as average turning speed, ignoring frame-to-frame jitter.
  const ht = rec.view('t', m.ask, m.end);
  const yaw = rec.view('yaw', m.ask, m.end);
  const pitch = rec.view('pitch', m.ask, m.end);
  const step = 6;
  if (ht.length > 3 * step) {
    let s = 0;
    let c = 0;
    for (let i = step; i < ht.length; i += step) {
      s +=
        Math.hypot(yaw[i]! - yaw[i - step]!, pitch[i]! - pitch[i - step]!) /
        (ht[i]! - ht[i - step]!);
      c++;
    }
    out.head = { x: Math.log(0.5 + s / c), rel: clamp(view * 1.2, 0, 1) };
  }

  // Against word-by-word timings, lips place the start of speech within about 0.2 s and a microphone
  // within 0.08 s (real/speech.ts).
  const long = m.end - m.start;
  const { spans, heard } = speechIn(rec, m.start - 0.1, m.end + 0.1, norms.lipFloor, 0.25);
  // On faces under 70 pixels wide, lip reading was no better than chance.
  const near = clamp((median(rec.view('size', m.ask, m.end)) - 60) / 40, 0, 1);
  const seen = view > 0 ? 0.85 * near : 0;
  if (!m.guessed) {
    out[surprise ? 'surprise' : 'delay'] = { x: Math.log(Math.max(0.15, m.start - m.ask)), rel: heard ? 1 : seen };
    out.length = { x: Math.log(Math.max(0.2, long)), rel: heard ? 1 : seen };
  }
  if (heard && !m.guessed) {
    const talk = spans.reduce((a, s) => a + Math.max(0, Math.min(s.b, m.end) - Math.max(s.a, m.start)), 0);
    // A one-word answer has no room for a pause.
    out.pauses = { x: clamp(1 - talk / long, 0, 1), rel: clamp((long - 0.8) / 2.2, 0, 1) };
  }

  const sweat = rec.extra.get(EXTRA.sweat);
  if (sweat) {
    const before = avg(sweat.t, sweat.x, m.ask - 2, m.ask + 0.5);
    let top = -Infinity;
    for (let i = 0; i < sweat.t.length; i++) {
      if (sweat.t[i]! > m.ask + 0.5 && sweat.t[i]! < m.end + AFTER) top = Math.max(top, sweat.x[i]!);
    }
    if (Number.isFinite(before) && Number.isFinite(top)) {
      out.sweat = { x: Math.log(0.02 + Math.max(0, top - before)), rel: 1 };
    }
  }
  if (detail !== undefined) out.detail = { x: detail, rel: 1 };
  return out;
}
