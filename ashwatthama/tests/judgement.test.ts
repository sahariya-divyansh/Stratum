import { describe, expect, it } from 'vitest';
import { gauss, rng, shuffle } from '../src/engine/dsp.ts';
import { CUES, HIDDEN_CUES, type CueId } from '../src/engine/evidence.ts';
import type { Features } from '../src/engine/features.ts';
import { LIMITS, buildBaseline, readAnswers } from '../src/engine/fusion.ts';
import { planShowings, scoreRows } from '../src/engine/hidden.ts';
import { auc, learnEffects, scorePractice } from '../src/engine/personal.ts';
import { advise } from '../src/engine/strategist.ts';

type Shift = Partial<Record<CueId, number>>;
/** One answer, with each cue moved by `shift` in units of ordinary variation. */
const answer = (r: () => number, shift: Shift = {}, rel = 1): Features => {
  const f: Features = {};
  for (const c of CUES) f[c.id] = { x: 5 + c.scale * ((shift[c.id] ?? 0) + gauss(r)), rel };
  return f;
};
const many = (n: number, r: () => number, shift?: Shift, rel?: number): Features[] =>
  Array.from({ length: n }, () => answer(r, shift, rel));
const TEXTBOOK = Object.fromEntries(CUES.map((c) => [c.id, 2 * c.d])) as Shift;

describe('reading answers', () => {
  it('will not judge before it knows what normal looks like', () => {
    const r = rng(1);
    const out = readAnswers(many(3, r, TEXTBOOK), buildBaseline(many(LIMITS.minBaseline - 1, r)));
    expect(out).toMatchObject({ blocked: 'baseline', verdict: 'unsure', p: 0.5 });
  });
  it('will not judge what it could not see', () => {
    const r = rng(2);
    expect(readAnswers(many(3, r, TEXTBOOK, 0.02), buildBaseline(many(5, r)))).toMatchObject({ blocked: 'view', p: 0.5 });
  });
  it('leans the right way on average', () => {
    const r = rng(3);
    let lies = 0;
    let truths = 0;
    for (let i = 0; i < 200; i++) {
      const base = buildBaseline(many(5, r));
      lies += readAnswers(many(4, r, TEXTBOOK), base).p;
      truths += readAnswers(many(4, r), base).p;
    }
    expect(lies / 200).toBeGreaterThan(0.6);
    expect(truths / 200).toBeLessThan(0.45);
  });
  it('gives the same reading whatever units a sign is measured in', () => {
    const r = rng(4);
    const base = many(5, r);
    const ask = many(3, r, TEXTBOOK);
    const moved = (list: Features[]): Features[] => list.map((f) => ({ ...f, delay: { x: f.delay!.x + 40, rel: 1 } }));
    expect(readAnswers(moved(ask), buildBaseline(moved(base))).p).toBeCloseTo(readAnswers(ask, buildBaseline(base)).p, 10);
  });
  it('never lets one sign decide', () => {
    const r = rng(5);
    const base = buildBaseline(many(6, r));
    const calm = Object.fromEntries(CUES.map((c) => [c.id, { x: base[c.id]!.m, rel: 1 }])) as Features;
    const wild = { ...calm, length: { x: base.length!.m - 1e6, rel: 1 } };
    const out = readAnswers([wild, wild, wild], base);
    expect(Math.max(...out.cues.map((c) => Math.abs(c.llr)))).toBeLessThanOrEqual(LIMITS.perCue);
    expect(out.verdict).toBe('unsure');
  });
  it('does not read a change in the innocent direction as a lie', () => {
    const r = rng(6);
    const base = buildBaseline(many(6, r));
    const shift = (z: number): number =>
      readAnswers([{ length: { x: base.length!.m + z * base.length!.s, rel: 1 }, delay: { x: base.delay!.m, rel: 1 }, lips: { x: base.lips!.m, rel: 1 } }], base).p;
    expect(shift(3)).toBeLessThan(shift(0));
    expect(shift(-3)).toBeGreaterThan(shift(0));
  });
  it('gives famous myths almost no say', () => {
    const r = rng(7);
    const base = buildBaseline(many(6, r));
    const calm = Object.fromEntries(CUES.map((c) => [c.id, { x: base[c.id]!.m, rel: 1 }])) as Features;
    const shifty = { ...calm, gaze: { x: base.gaze!.m + 3 * base.gaze!.s, rel: 1 }, bursts: { x: base.bursts!.m + 3 * base.bursts!.s, rel: 1 } };
    expect(Math.abs(readAnswers([shifty, shifty], base).p - readAnswers([calm, calm], base).p)).toBeLessThan(0.05);
  });
});

describe('learning one person', () => {
  it('picks up a tell that contradicts the textbook', () => {
    const r = rng(11);
    // This person speeds up and talks more when lying, the reverse of the published average.
    const odd: Shift = { delay: -2, length: 2 };
    const train = Array.from({ length: 24 }, (_, i) => ({ lie: i % 2 === 0, f: answer(r, i % 2 === 0 ? odd : {}) }));
    const { effects } = learnEffects(train);
    expect(effects.delay!.d).toBeLessThan(-0.3);
    expect(effects.length!.d).toBeGreaterThan(0.3);
  });
  it('rarely claims success when lying changes nothing', () => {
    let claims = 0;
    const runs = 60;
    for (let k = 0; k < runs; k++) {
      const r = rng(500 + k);
      const labels = shuffle([...Array(16).keys()].map((i) => i < 8), r);
      if (scorePractice(labels.map((lie) => ({ lie, f: answer(r) })), r, 40).chance <= 0.05) claims++;
    }
    expect(claims / runs).toBeLessThan(0.13);
  });
  it('scores ranking correctly', () => {
    expect(auc([0.9, 0.8, 0.2], [true, true, false])).toBe(1);
    expect(auc([0.5, 0.5], [true, false])).toBe(0.5);
    expect(auc([0.1, 0.9], [true, false])).toBe(0);
  });
});

describe('hidden word', () => {
  const items = 6;
  const rounds = 5;
  const run = (seed: number, secret: number, strength = 1) => {
    const r = rng(seed);
    const plan = planShowings(items, rounds, r).map((p, i) => ({ ...p, at: i * 10 }));
    const rows = plan.map(({ item }) =>
      Object.fromEntries(HIDDEN_CUES.map((c) => [c.id, (item === secret ? strength * 2.5 * c.d : 0) + gauss(r)])),
    ) as unknown as Parameters<typeof scoreRows>[0];
    return scoreRows(rows, { pulse: 1, breath: 1, blink: 1, sweat: 1 }, plan, items, r, 200);
  };
  it('shows every word once a round, never twice in a row, after one warm-up', () => {
    const plan = planShowings(items, rounds, rng(8));
    expect(plan[0]!.item).toBe(-1);
    expect(plan).toHaveLength(items * rounds + 1);
    for (let k = 0; k < rounds; k++) {
      expect(plan.filter((p) => p.round === k && p.item >= 0).map((p) => p.item).sort()).toEqual([0, 1, 2, 3, 4, 5]);
    }
    for (let i = 1; i < plan.length; i++) expect(plan[i]!.item).not.toBe(plan[i - 1]!.item);
  });
  it('finds a strong reaction', () => {
    let hits = 0;
    for (let k = 0; k < 40; k++) if (run(k, k % items).best === k % items) hits++;
    expect(hits).toBeGreaterThan(35);
  });
  it('raises false alarms about as often as it says it does', () => {
    let alarms = 0;
    const n = 300;
    for (let k = 0; k < n; k++) if (run(9000 + k, -1).chance <= 0.1) alarms++;
    expect(alarms / n).toBeGreaterThan(0.05);
    expect(alarms / n).toBeLessThan(0.15);
  });
  it('gives probabilities that add up to one', () => {
    expect(run(1, 2).items.reduce((a, x) => a + x.p, 0)).toBeCloseTo(1);
  });
});

describe('advice', () => {
  it('asks for known answers first and again later', () => {
    expect(advise(0, 0, 0, null).kind).toBe('known');
    expect(advise(5, 0, 0, null).kind).toBe('topic');
    expect(advise(5, 4, 4, null).kind).toBe('known');
  });
});
