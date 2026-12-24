import { clamp, lowerBound, quantile, resample, type Num } from './dsp.ts';
import type { Recorder } from './recorder.ts';

export interface Span {
  a: number;
  b: number;
}

const FS = 20;
/** Smoothing: a quarter of a second to each side. */
const HALF = 5;

/**
 * How fast the gap between the lips is changing, in face heights per second.
 *
 * Tuned on real speech with every word timed (GRID corpus, see real/speech.ts). Speed works much
 * better than how far the gap varies: a mouth that slowly falls open varies a lot and says nothing.
 */
function lipSpeed(t: Num, lip: Num, t0: number, t1: number): Float64Array {
  const x = resample(t, lip, t0, t1, FS);
  const n = x.length;
  const v = new Float64Array(n);
  for (let i = 1; i < n; i++) v[i] = Math.abs(x[i]! - x[i - 1]!) * FS;
  if (n > 1) v[0] = v[1]!;
  const out = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const a = Math.max(0, i - HALF);
    const b = Math.min(n - 1, i + HALF);
    let s = 0;
    for (let j = a; j <= b; j++) s += v[j]!;
    out[i] = s / (b - a + 1);
  }
  return out;
}

/** Lip speed at rest, measured once from quiet moments. */
export function lipFloor(t: Num, lip: Num): number {
  if (t.length < 20) return 0.02;
  return quantile(lipSpeed(t, lip, t[0]!, t[t.length - 1]!), 0.2);
}

/**
 * Finds when someone is talking by watching their lips, so answer delay and answer length can be
 * timed without a microphone. Pauses shorter than `gap` seconds stay inside one stretch of speech.
 */
export function findSpeech(t: Num, lip: Num, floor: number, gap = 0.9): Span[] {
  if (t.length < 10) return [];
  const t0 = t[0]!;
  const e = lipSpeed(t, lip, t0, t[t.length - 1]!);
  // Real mouths rest at about 0.01 and talk at 0.14 to 0.26. The ceiling matters: someone who talks
  // through the warm-up has no quiet moments to learn from, and must still be heard.
  const on = clamp(2.5 * floor, 0.07, 0.15);
  const off = 0.6 * on;
  const raw: Span[] = [];
  let start = -1;
  for (let i = 0; i < e.length; i++) {
    if (start < 0) {
      if (e[i]! > on) start = i;
    } else if (e[i]! < off || i === e.length - 1) {
      // The smoothing window is half a second wide; pull both edges in to undo the smearing.
      const a = t0 + (start + HALF / 2) / FS;
      const b = t0 + (i - HALF / 2) / FS;
      if (b > a) raw.push({ a, b });
      start = -1;
    }
  }
  const out: Span[] = [];
  for (const s of raw) {
    const last = out[out.length - 1];
    if (last && s.a - last.b < gap) last.b = s.b;
    else out.push({ ...s });
  }
  return out.filter((s) => s.b - s.a >= 0.2);
}

/** The room's own noise and this voice's usual loudness, in decibels. */
export interface Levels {
  quiet: number;
  loud: number;
}

export function voiceLevels(db: Num): Levels {
  const quiet = quantile(db, 0.05);
  // Near the peak, so that a single word after a long silence still counts as a voice.
  return { quiet, loud: quantile(db, 0.99) };
}

/**
 * The same as findSpeech, from a microphone's loudness. Several times more exact than lips, and the
 * only way to notice pauses inside an answer: mouths keep moving while the voice is silent.
 */
export function findVoice(t: Num, db: Num, { quiet, loud }: Levels, gap = 0.9): Span[] {
  const on = quiet + 0.35 * (loud - quiet);
  const off = quiet + 0.25 * (loud - quiet);
  const out: Span[] = [];
  let start = -1;
  for (let i = 0; i < t.length; i++) {
    if (start < 0) {
      if (db[i]! > on) start = i;
    } else if (db[i]! < off || i === t.length - 1) {
      const s = { a: t[start]!, b: t[i]! };
      start = -1;
      const last = out[out.length - 1];
      if (last && s.a - last.b < gap) last.b = s.b;
      else out.push(s);
    }
  }
  // Clicks and knocks are shorter than any word.
  return out.filter((s) => s.b - s.a >= 0.12);
}

/** Name of the microphone's feed in the recorder. */
export const VOICE = 'voice';

/**
 * When this person was talking between two moments. Uses the microphone if one is on and has heard
 * a voice stand out from the room, and lips if not.
 */
export function speechIn(rec: Recorder, t0: number, t1: number, floor: number, gap?: number): { spans: Span[]; heard: boolean } {
  const v = rec.extra.get(VOICE);
  if (v) {
    const a = lowerBound(v.t, t0);
    const b = lowerBound(v.t, t1);
    const lately = v.x.slice(lowerBound(v.t, t1 - 90), b);
    if (b - a > 8 * (t1 - t0)) {
      const levels = voiceLevels(lately);
      // A muted or missing microphone sends a flat line.
      if (levels.loud - levels.quiet > 14) {
        return { spans: findVoice(v.t.slice(a, b), v.x.slice(a, b), levels, gap), heard: true };
      }
    }
  }
  return { spans: findSpeech(rec.view('t', t0, t1), rec.view('lip', t0, t1), floor, gap), heard: false };
}
