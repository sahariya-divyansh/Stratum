import { mean } from '../engine/dsp.ts';
import { auc } from '../engine/personal.ts';
import type { HiddenRow, PracticeRow, PulseRow, TopicRow } from './experiments.ts';

/** A share with its 95% confidence range (Wilson). */
export interface Share {
  p: number;
  lo: number;
  hi: number;
  n: number;
}

export function share(hits: number, n: number): Share {
  if (!n) return { p: 0, lo: 0, hi: 1, n: 0 };
  const z = 1.96;
  const p = hits / n;
  const d = 1 + (z * z) / n;
  const c = (p + (z * z) / (2 * n)) / d;
  const w = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / d;
  const r = (x: number): number => Math.round(1000 * x) / 1000;
  return { p: r(p), lo: r(Math.max(0, c - w)), hi: r(Math.min(1, c + w)), n };
}

export interface TopicSummary {
  n: number;
  /** Forced choice: right side of 50%. */
  accuracy: Share;
  /** Chance a random liar scores above a random honest person. */
  auc: number;
  /** How often it is willing to say something. */
  speaks: Share;
  /** How often it is right when it does. */
  right: Share;
  honestFlagged: Share;
  liarsCaught: Share;
  /** Forced choice on one answer alone. */
  single: Share | null;
}

const round = (x: number): number => Math.round(1000 * x) / 1000;

export function topic(rows: readonly TopicRow[]): TopicSummary {
  const spoke = rows.filter((r) => r.verdict !== 'unsure');
  const each = rows.flatMap((r) => r.each.map((p) => p > 0.5 === r.lie));
  const honest = rows.filter((r) => !r.lie);
  const liars = rows.filter((r) => r.lie);
  return {
    n: rows.length,
    accuracy: share(rows.filter((r) => r.p > 0.5 === r.lie).length, rows.length),
    auc: round(auc(rows.map((r) => r.p), rows.map((r) => r.lie))),
    speaks: share(spoke.length, rows.length),
    right: share(spoke.filter((r) => (r.verdict === 'lie') === r.lie).length, spoke.length),
    honestFlagged: share(honest.filter((r) => r.verdict === 'lie').length, honest.length),
    liarsCaught: share(liars.filter((r) => r.verdict === 'lie').length, liars.length),
    single: each.length ? share(each.filter(Boolean).length, each.length) : null,
  };
}

export interface HiddenSummary {
  n: number;
  found: Share;
  /** Share of people whose standout beat the 5% shuffle test. */
  standout: Share;
}

/** Says how often a stated probability came true, in bins. */
function calibration(rows: readonly TopicRow[]): { said: number; happened: Share }[] {
  const edges = [0, 0.3, 0.4, 0.5, 0.6, 0.7, 1.0001];
  return edges.slice(0, -1).flatMap((lo, i) => {
    const inside = rows.filter((r) => r.p >= lo && r.p < edges[i + 1]!);
    return inside.length < 15
      ? []
      : [{ said: round(mean(inside.map((r) => r.p))), happened: share(inside.filter((r) => r.lie).length, inside.length) }];
  });
}

export function summarise(all: Record<string, unknown[]>) {
  const topics: Record<string, TopicSummary> = {};
  const hiddens: Record<string, HiddenSummary> = {};
  const practices: Record<string, { before: TopicSummary; after: TopicSummary }> = {};
  const pulses: Record<string, { n: number; ours: number; textbook: number; byTone: { name: string; ours: number; n: number }[] }> = {};
  for (const [name, rows] of Object.entries(all)) {
    if (name.startsWith('hidden')) {
      const r = rows as HiddenRow[];
      hiddens[name] = {
        n: r.length,
        found: share(r.filter((x) => x.right).length, r.length),
        standout: share(r.filter((x) => x.chance <= 0.05).length, r.length),
      };
    } else if (name.startsWith('practice')) {
      const r = rows as PracticeRow[];
      practices[name] = {
        before: topic(r.map((x) => ({ lie: x.lie, p: x.before, verdict: x.beforeVerdict, each: [] }))),
        after: topic(r.map((x) => ({ lie: x.lie, p: x.after, verdict: x.afterVerdict, each: [] }))),
      };
    } else if (name.startsWith('pulse')) {
      const r = rows as PulseRow[];
      const tones = [
        ['Light', 0, 1 / 3],
        ['Medium', 1 / 3, 2 / 3],
        ['Dark', 2 / 3, 1.01],
      ] as const;
      pulses[name] = {
        n: r.length,
        ours: round(mean(r.map((x) => x.ours))),
        textbook: round(mean(r.map((x) => x.textbook))),
        byTone: tones.map(([label, lo, hi]) => {
          const v = r.filter((x) => x.tone >= lo && x.tone < hi);
          return { name: label, ours: round(mean(v.map((x) => x.ours))), n: v.length };
        }),
      };
    } else topics[name] = topic(rows as TopicRow[]);
  }
  const main = (all.interview ?? []) as TopicRow[];
  return {
    people: Object.values(all).reduce((a, r) => a + r.length, 0),
    topics,
    hidden: hiddens,
    practice: practices,
    pulse: pulses,
    calibration: calibration(main),
  };
}

export type Results = ReturnType<typeof summarise>;
