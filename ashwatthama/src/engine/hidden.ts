import { analyseBreath, lineLength, typicalLineLength } from './breath.ts';
import { clamp, mean, shuffle, type Num, type Rng } from './dsp.ts';
import { HIDDEN_CUES, type HiddenCue } from './evidence.ts';
import { countBetween, findBlinks } from './eyes.ts';
import { EXTRA, frameRate, viewQuality } from './features.ts';
import { analysePulse, pulseReliability } from './pulse.ts';
import type { Recorder } from './recorder.ts';

/**
 * The hidden-knowledge test, known in the literature as the Concealed Information Test.
 *
 * It does not ask "are you lying?". It shows several items that look equally likely to anyone who
 * knows nothing, in random order, and checks whether the body singles one out. Someone with nothing
 * to hide has no reason to react more to any item, so the false alarm rate can be calculated from
 * the shuffling itself and does not depend on any theory about liars.
 */
export interface Showing {
  /** Index of the item shown; -1 for the warm-up item, which is never scored. */
  item: number;
  round: number;
  /** Recorder time when it appeared. */
  at: number;
}

export const HIDDEN = {
  /** Seconds each item stays up, and the blank gap after it. */
  show: 8,
  gap: 2.5,
} as const;

/** Random order inside each round, never the same item twice in a row, one warm-up item first. */
export function planShowings(items: number, rounds: number, r: Rng): { item: number; round: number }[] {
  const out: { item: number; round: number }[] = [{ item: -1, round: 0 }];
  let last = -1;
  for (let k = 0; k < rounds; k++) {
    let order = shuffle([...Array(items).keys()], r);
    while (order[0] === last && items > 1) order = shuffle(order, r);
    last = order[items - 1]!;
    for (const item of order) out.push({ item, round: k });
  }
  return out;
}

type Row = Record<HiddenCue['id'], number>;

export interface HiddenResult {
  /** Per item: score in log-odds against "not the hidden one", and its share of the probability. */
  items: { score: number; p: number; cues: { id: HiddenCue['id']; z: number; llr: number }[] }[];
  best: number;
  /** Chance of a standout this strong if nothing was recognised. */
  chance: number;
  rel: Record<HiddenCue['id'], number>;
}

function rowsFrom(rec: Recorder, showings: readonly Showing[]) {
  const t0 = rec.first;
  const t1 = rec.last;
  const t = rec.view('t');
  const pulse = analysePulse(t, rec.skin(), t0, t1);
  const breath = analyseBreath(t, rec.view('chest'), rec.view('bob'), t0, t1);
  const usual = typicalLineLength(breath);
  const blinks = findBlinks(t, rec.view('open'), rec.view('shut'));
  const rate = (blinks.length + 5) / (t1 - t0 + 20);
  const sweat = rec.extra.get(EXTRA.sweat);
  const strap = rec.extra.get(EXTRA.heart);
  const heart = strap && strap.t.length > 20 ? { t: strap.t, f: strap.x } : pulse.rate;
  const avg = (tt: Num, f: Num, a: number, b: number): number => {
    const v: number[] = [];
    for (let i = 0; i < tt.length; i++) if (tt[i]! >= a && tt[i]! <= b) v.push(f[i]!);
    return mean(v);
  };
  const rows: Row[] = showings.map(({ at }) => {
    let jump = NaN;
    if (sweat) {
      const base = avg(sweat.t, sweat.x, at - 1, at + 1);
      let top = -Infinity;
      for (let i = 0; i < sweat.t.length; i++) {
        if (sweat.t[i]! > at + 1 && sweat.t[i]! < at + 7) top = Math.max(top, sweat.x[i]!);
      }
      jump = Math.log(0.02 + Math.max(0, top - base));
    }
    const seen = countBetween(blinks, at, at + 7);
    return {
      pulse: avg(heart.t, heart.f, at + 3, at + 10) - avg(heart.t, heart.f, at - 2, at + 1),
      breath: Math.log(lineLength(breath, at + 0.5, at + 9.5) / usual),
      blink: 2 * (Math.sqrt(seen + 0.375) - Math.sqrt(7 * rate + 0.375)),
      sweat: jump,
    };
  });
  const rel: Record<HiddenCue['id'], number> = {
    pulse: heart === pulse.rate ? pulseReliability(mean(pulse.rate.conf), frameRate(rec, t0, t1)) : 1,
    breath: breath.quality,
    blink: viewQuality(rec, t0, t1),
    sweat: sweat ? 1 : 0,
  };
  return { rows, rel };
}

/** Typical spread between showings, in raw units. Steadies the scale when there are few rounds. */
const SPREAD: Row = { pulse: 2.2, breath: 0.25, blink: 1, sweat: 0.6 };
const PRIOR = 4;
const CAP = 2.2;
const TEMPER = 0.95;

export function scoreHidden(
  rec: Recorder,
  showings: readonly Showing[],
  items: number,
  r: Rng,
  shuffles = 1000,
): HiddenResult {
  const { rows, rel } = rowsFrom(rec, showings);
  return scoreRows(rows, rel, showings, items, r, shuffles);
}

export function scoreRows(
  rows: readonly Row[],
  rel: Record<HiddenCue['id'], number>,
  showings: readonly Showing[],
  items: number,
  r: Rng,
  shuffles: number,
): HiddenResult {
  const rounds = new Map<number, number[]>();
  showings.forEach((s, i) => {
    if (s.item >= 0) rounds.set(s.round, [...(rounds.get(s.round) ?? []), i]);
  });

  // Standardise inside each round, so slow drift in heart rate or boredom cancels out.
  const z = new Map<HiddenCue['id'], Float64Array>();
  for (const c of HIDDEN_CUES) {
    if (rel[c.id] <= 0.05) continue;
    const col = new Float64Array(rows.length).fill(NaN);
    let ss = PRIOR * SPREAD[c.id] ** 2;
    let df = PRIOR;
    for (const idx of rounds.values()) {
      const ok = idx.filter((i) => Number.isFinite(rows[i]![c.id]));
      if (ok.length < 3) continue;
      const m = mean(ok.map((i) => rows[i]![c.id]));
      for (const i of ok) {
        col[i] = rows[i]![c.id] - m;
        ss += clamp(col[i]!, -3 * SPREAD[c.id], 3 * SPREAD[c.id]) ** 2;
      }
      df += ok.length - 1;
    }
    const s = Math.sqrt(ss / df);
    for (let i = 0; i < col.length; i++) col[i] = clamp(col[i]! / s, -3.5, 3.5);
    z.set(c.id, col);
  }

  const score = (label: readonly number[], detail: boolean) => {
    const out = Array.from({ length: items }, () => ({
      score: 0,
      p: 0,
      cues: [] as { id: HiddenCue['id']; z: number; llr: number }[],
    }));
    for (const c of HIDDEN_CUES) {
      const col = z.get(c.id);
      if (!col) continue;
      const sum = new Float64Array(items);
      const n = new Float64Array(items);
      for (let i = 0; i < label.length; i++) {
        const k = label[i]!;
        if (k < 0 || !Number.isFinite(col[i]!)) continue;
        sum[k]! += col[i]!;
        n[k]!++;
      }
      const mu = c.d * Math.sqrt(rel[c.id]);
      for (let k = 0; k < items; k++) {
        if (!n[k]) continue;
        const zbar = sum[k]! / n[k]!;
        const v = 1 / n[k]! + (rel[c.id] * c.tau ** 2) / 2;
        const llr = clamp((mu / v) * (zbar - mu / 2), -CAP, CAP);
        out[k]!.score += TEMPER * llr;
        if (detail) out[k]!.cues.push({ id: c.id, z: zbar, llr });
      }
    }
    return out;
  };

  const real = showings.map((s) => s.item);
  const scored = score(real, true);
  const top = Math.max(...scored.map((s) => s.score));
  const total = scored.reduce((a, s) => a + Math.exp(s.score), 0);
  for (const s of scored) s.p = Math.exp(s.score) / total;

  let asStrong = 1;
  const label = real.slice();
  for (let b = 0; b < shuffles; b++) {
    for (const idx of rounds.values()) {
      const mixed = shuffle(idx.map((i) => real[i]!), r);
      idx.forEach((i, j) => (label[i] = mixed[j]!));
    }
    if (Math.max(...score(label, false).map((s) => s.score)) >= top - 1e-12) asStrong++;
  }
  return {
    items: scored,
    best: scored.findIndex((s) => s.score === top),
    chance: asStrong / (shuffles + 1),
    rel,
  };
}
