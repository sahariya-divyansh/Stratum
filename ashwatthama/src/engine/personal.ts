import { shuffle, type Rng } from './dsp.ts';
import { CUES, type CueId } from './evidence.ts';
import type { Features } from './features.ts';
import { buildBaseline, readAnswers, shift, type Effects } from './fusion.ts';

/** One answer where the software knew whether it was a lie, because it asked for one. */
export interface Labelled {
  lie: boolean;
  f: Features;
}

/**
 * Learns how lying changes this particular person. For each cue the population average is the
 * starting belief, and the person's own practice answers pull it toward what was actually seen
 * (normal prior, normal likelihood).
 */
export function learnEffects(train: readonly Labelled[]): {
  effects: Effects;
  base: ReturnType<typeof buildBaseline>;
} {
  const base = buildBaseline(train.filter((a) => !a.lie).map((a) => a.f));
  const effects: Effects = {};
  for (const c of CUES) {
    const b = base[c.id];
    if (!b) continue;
    const seen = shift(
      train.filter((a) => a.lie).map((a) => a.f),
      c.id,
      b,
    );
    if (!seen || seen.count < 2) continue;
    const noise = 1 / seen.n + 1 / b.n;
    const prior = c.tau ** 2;
    const k = prior / (prior + noise);
    effects[c.id] = { d: c.d + k * (seen.z - c.d), tau: Math.sqrt(prior * (1 - k)) };
  }
  return { effects, base };
}

/** Leaves each answer out in turn, learns from the rest, and predicts the one left out. */
export function crossCheck(all: readonly Labelled[]): number[] {
  return all.map((held, i) => {
    const { effects, base } = learnEffects(all.filter((_, j) => j !== i));
    return readAnswers([held.f], base, effects).p;
  });
}

/** Chance that a random lie scores above a random truth. 0.5 is guessing, 1 is perfect. */
export function auc(p: readonly number[], lie: readonly boolean[]): number {
  let wins = 0;
  let pairs = 0;
  for (let i = 0; i < p.length; i++) {
    if (!lie[i]) continue;
    for (let j = 0; j < p.length; j++) {
      if (lie[j]) continue;
      pairs++;
      wins += p[i]! > p[j]! ? 1 : p[i]! === p[j]! ? 0.5 : 0;
    }
  }
  return pairs ? wins / pairs : 0.5;
}

export interface PracticeResult {
  /** Held-out probability for each answer, in the order given. */
  p: number[];
  correct: number;
  total: number;
  auc: number;
  /** How often shuffled labels score at least this well. Small means the signal is probably real. */
  chance: number;
  /** The person's strongest signs, largest first. */
  tells: { id: CueId; d: number; sure: number }[];
  effects: Effects;
}

/**
 * Scores the practice test honestly. The software picked at random which prompts were lies, so if
 * lying changed nothing, shuffling the labels would do just as well. Counting how often it does
 * gives a chance level that needs no assumption about how signals are distributed.
 */
export function scorePractice(all: readonly Labelled[], r: Rng, shuffles = 300): PracticeResult {
  const p = crossCheck(all);
  const labels = all.map((a) => a.lie);
  const score = auc(p, labels);
  let asGood = 1;
  for (let k = 0; k < shuffles; k++) {
    const mixed = shuffle(labels, r);
    const fake = all.map((a, i) => ({ f: a.f, lie: mixed[i]! }));
    if (auc(crossCheck(fake), mixed) >= score - 1e-9) asGood++;
  }
  const { effects } = learnEffects(all);
  const tells = CUES.flatMap((c) => {
    const e = effects[c.id];
    return e ? [{ id: c.id, d: e.d, sure: Math.abs(e.d) / (e.tau || 1) }] : [];
  }).sort((a, b) => Math.abs(b.d) - Math.abs(a.d));
  return {
    p,
    correct: p.filter((v, i) => v > 0.5 === labels[i]).length,
    total: all.length,
    auc: score,
    chance: asGood / (shuffles + 1),
    tells,
    effects,
  };
}
