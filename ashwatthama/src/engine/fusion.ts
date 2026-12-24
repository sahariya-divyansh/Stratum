import { clamp, logistic, median } from './dsp.ts';
import { CUES, type Cue, type CueId } from './evidence.ts';
import type { Features } from './features.ts';

/**
 * Evidence is added up as log-likelihood ratios: how much more likely is this reading if the
 * person is lying than if they are truthful? Three things keep it modest.
 *
 * 1. Everything is measured against the person's own known-true answers, never a fixed threshold.
 * 2. Lying looks different in different people (`tau`) and honest people react to touchy questions
 *    (`touchy`). Both widen the distributions, which shrinks every weight.
 * 3. A reading counts by how reliable it is, and no single sign can decide alone.
 */
export const LIMITS = {
  /** Most that one sign can add or subtract, in log-odds. */
  perCue: 1.3,
  /** Shrinks the total because signs overlap (a racing heart also changes breathing and blinks). */
  temper: 0.9,
  /** Known-true answers needed before anything is read. */
  minBaseline: 3,
  /** Below this the reading leans truthful, above `lie` it leans deceptive. Between: can't tell. */
  truth: 0.3,
  lie: 0.7,
} as const;

export interface Stat {
  /** This person's normal value and their own answer-to-answer spread. */
  m: number;
  s: number;
  /** Trustworthy answers behind it: each counts by its reliability. */
  n: number;
}
export type Baseline = Partial<Record<CueId, Stat>> & { answers: number };

/** Prior weight, in answers, of the typical spread while the personal baseline is still short. */
const PRIOR_ANSWERS = 5;
/** Readings less reliable than this are ignored. */
const MIN_REL = 0.08;

export function usable(f: Features, id: CueId): { x: number; rel: number } | null {
  const v = f[id];
  return v && Number.isFinite(v.x) && v.rel >= MIN_REL ? v : null;
}

export function buildBaseline(known: readonly Features[]): Baseline {
  const out: Baseline = { answers: known.length };
  for (const c of CUES) {
    const v = known.map((f) => usable(f, c.id)).filter((x) => x !== null);
    const n = v.reduce((a, x) => a + x.rel, 0);
    if (v.length < 2 || n < 0.6) continue;
    // Average weighted by reliability, with odd answers pulled in toward the middle one.
    const mid = median(v.map((x) => x.x));
    const m = mid + v.reduce((a, x) => a + x.rel * clamp(x.x - mid, -2 * c.scale, 2 * c.scale), 0) / n;
    // An unreliable reading scatters more than the person does; weighting by reliability undoes it.
    const ss = v.reduce((a, x) => a + x.rel * clamp(x.x - m, -3 * c.scale, 3 * c.scale) ** 2, 0);
    const s = Math.sqrt((PRIOR_ANSWERS * c.scale ** 2 + ss) / (PRIOR_ANSWERS + Math.max(0, n - 1)));
    out[c.id] = { m, s, n };
  }
  return out;
}

/** What a lie does to one cue: average shift and uncertainty about it. */
export interface Effect {
  d: number;
  tau: number;
}
export type Effects = Partial<Record<CueId, Effect>>;

export interface CueReading {
  id: CueId;
  /** Average shift from this person's normal, in units of their own variation. */
  z: number;
  rel: number;
  /** Contribution in log-odds. Positive points toward a lie. */
  llr: number;
  n: number;
}

export type Verdict = 'truth' | 'unsure' | 'lie';

export interface Reading {
  /** Probability of deception given everything measured, starting from even odds. */
  p: number;
  lo: number;
  hi: number;
  verdict: Verdict;
  cues: CueReading[];
  answers: number;
  /** Set when there is not enough to go on. */
  blocked: 'baseline' | 'view' | null;
}

export function readAnswers(
  answers: readonly Features[],
  base: Baseline,
  effects: Effects = {},
): Reading {
  const cues: CueReading[] = [];
  let total = 0;
  let noise = 0;
  let weight = 0;
  for (const c of CUES) {
    const b = base[c.id];
    if (!b) continue;
    const seen = shift(answers, c.id, b);
    if (!seen) continue;
    const e = effects[c.id] ?? c;
    const { llr, variance } = weigh(c, e, seen.z, 1 / seen.n + 1 / b.n);
    const rel = seen.n / seen.count;
    cues.push({ id: c.id, z: seen.z, rel, llr, n: seen.count });
    total += llr;
    noise += variance;
    weight += rel;
  }
  const blocked =
    base.answers < LIMITS.minBaseline ? 'baseline' : !answers.length || weight < 1.5 ? 'view' : null;
  const lo = blocked ? 0 : LIMITS.temper * total;
  const sd = LIMITS.temper * Math.sqrt(noise);
  const p = logistic(lo);
  return {
    p,
    lo: logistic(lo - sd),
    hi: logistic(lo + sd),
    verdict: blocked ? 'unsure' : p >= LIMITS.lie ? 'lie' : p <= LIMITS.truth ? 'truth' : 'unsure',
    cues: cues.sort((a, b) => Math.abs(b.llr) - Math.abs(a.llr)),
    answers: answers.length,
    blocked,
  };
}

/** Average shift from normal across answers, in units of the person's own spread. */
export function shift(
  answers: readonly Features[],
  id: CueId,
  b: Stat,
): { z: number; n: number; count: number } | null {
  let sum = 0;
  let n = 0;
  let count = 0;
  for (const a of answers) {
    const x = usable(a, id);
    if (!x) continue;
    sum += x.rel * clamp((x.x - b.m) / b.s, -4, 4);
    n += x.rel;
    count++;
  }
  return count ? { z: sum / n, n, count } : null;
}

function weigh(c: Cue, e: Effect, z: number, sampling: number): { llr: number; variance: number } {
  // Average of the "lying" and "truthful" variances, which makes the weight linear in z. A linear
  // weight cannot treat a big change in the wrong direction as a sign of lying.
  const v = sampling + (e.tau ** 2 + c.touchy ** 2) / 2;
  const slope = e.d / v;
  return {
    llr: clamp(slope * (z - e.d / 2), -LIMITS.perCue, LIMITS.perCue),
    variance: slope * slope * sampling,
  };
}
