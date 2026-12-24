import { describe, expect, it } from 'vitest';
import { analyseBreath, lineLength } from '../src/engine/breath.ts';
import { bandpass, gauss, mad, mean, median, normalCdf, resample, rng, shuffle, std } from '../src/engine/dsp.ts';
import { findBlinks } from '../src/engine/eyes.ts';
import { analysePulse, pulsePhase, pulseReliability } from '../src/engine/pulse.ts';
import { findSpeech, findVoice, lipFloor, voiceLevels } from '../src/engine/speech.ts';

const FPS = 30;
const clock = (seconds: number): Float64Array => Float64Array.from({ length: seconds * FPS }, (_, i) => i / FPS);

/** Skin colour over time with a known pulse, lighting drift and camera noise. */
function skin(t: Float64Array, bpm: (at: number) => number, depth: number, noise: number, seed = 1) {
  const r = rng(seed);
  let beat = 0;
  const waves = t.map((at, i) => {
    beat += i ? (bpm(at) / 60) * (at - t[i - 1]!) : 0;
    return Math.sin(2 * Math.PI * beat) + 0.35 * Math.sin(4 * Math.PI * beat - 0.9);
  });
  const roi = () =>
    [170, 120, 100].map((base, c) =>
      t.map((at, i) => base * (1 + 0.05 * Math.sin(at / 7)) * (1 - depth * [0.33, 0.77, 0.53][c]! * waves[i]!) + noise * gauss(r)),
    ) as unknown as [Float64Array, Float64Array, Float64Array];
  return [roi(), roi(), roi(), roi()];
}

describe('numbers', () => {
  it('handles gaps and outliers in summaries', () => {
    expect(mean([1, NaN, 3])).toBe(2);
    expect(median([5, 1, 100])).toBe(5);
    expect(mad([1, 1, 1, 50])).toBe(0);
    expect(mean([])).toBeNaN();
  });
  it('resamples uneven frames and bridges missing values', () => {
    const y = resample([0, 0.4, 1], [0, NaN, 10], 0, 1, 10);
    expect(y).toHaveLength(11);
    expect(y[5]).toBeCloseTo(5);
  });
  it('band-pass keeps the band, drops the rest, and adds no delay', () => {
    const t = clock(20);
    const wanted = t.map((x) => Math.sin(2 * Math.PI * 1.2 * x));
    const y = bandpass(t.map((x, i) => wanted[i]! + 3 * Math.sin(2 * Math.PI * 0.1 * x) + 2), FPS, 0.7, 4);
    const inside = y.slice(150, 450);
    expect(std(inside)).toBeGreaterThan(0.6);
    expect(std(inside)).toBeLessThan(0.8);
    const lag = (k: number): number => mean(inside.map((v, i) => v * wanted[150 + i + k]!));
    expect(lag(0)).toBeGreaterThan(lag(2));
    expect(lag(0)).toBeGreaterThan(lag(-2));
  });
  it('is repeatable from a seed and fair when shuffling', () => {
    expect([1, 2, 3].map(rng(9))).toEqual([1, 2, 3].map(rng(9)));
    const r = rng(3);
    const first = [0, 0, 0];
    for (let i = 0; i < 6000; i++) first[shuffle([0, 1, 2], r)[0]!]!++;
    for (const n of first) expect(n).toBeGreaterThan(1850);
    expect(normalCdf(1.96)).toBeCloseTo(0.975, 3);
  });
});

describe('pulse from skin colour', () => {
  it.each([52, 72, 118])('finds %i beats a minute', (bpm) => {
    const t = clock(30);
    const p = analysePulse(t, skin(t, () => bpm, 0.006, 0.15), 0, 29.9);
    expect(mean(p.rate.f)).toBeGreaterThan(bpm - 1.5);
    expect(mean(p.rate.f)).toBeLessThan(bpm + 1.5);
    expect(pulseReliability(mean(p.rate.conf))).toBeGreaterThan(0.6);
  });
  it('follows a rate that climbs', () => {
    const t = clock(60);
    const p = analysePulse(t, skin(t, (at) => 65 + at / 4, 0.006, 0.12), 0, 59.9);
    expect(p.rate.f.at(-1)! - p.rate.f[0]!).toBeGreaterThan(9);
  });
  it('admits it when there is no pulse', () => {
    for (const seed of [1, 2, 3, 4]) {
      const t = clock(30);
      const p = analysePulse(t, skin(t, () => 70, 0, 0.3, seed), 0, 29.9);
      expect(pulseReliability(mean(p.rate.conf))).toBeLessThan(0.1);
    }
  });
  it('does not trust a camera that is too slow', () => {
    expect(pulseReliability(0.6, 30)).toBeGreaterThan(0.9);
    expect(pulseReliability(0.6, 10)).toBeLessThan(0.4);
    expect(pulseReliability(0.6, 6)).toBe(0);
  });
  it('keeps time with the beat', () => {
    const t = clock(20);
    const p = analysePulse(t, skin(t, () => 60, 0.008, 0.05), 0, 19.9);
    const half = Math.abs(pulsePhase(p, 60, 18) - pulsePhase(p, 60, 18.5));
    expect(Math.abs(half - 0.5)).toBeLessThan(0.08);
  });
});

describe('breath', () => {
  it('prefers the chest, falls back to the head, and gives up without either', () => {
    const t = clock(60);
    const chest = t.map((x) => 0.01 * Math.sin(2 * Math.PI * 0.25 * x));
    const r = rng(2);
    const noise = t.map(() => 0.0004 * gauss(r));
    const none = t.map(() => NaN);
    const a = analyseBreath(t, chest, noise, 0, 59.9);
    expect(a.source).toBe('chest');
    expect(median(a.rate.f)).toBeCloseTo(15, 0);
    expect(analyseBreath(t, none, chest, 0, 59.9).source).toBe('head');
    expect(analyseBreath(t, none, none, 0, 59.9).quality).toBe(0);
  });
  it('line length shrinks when breathing goes quiet', () => {
    const t = clock(60);
    const chest = t.map((x) => 0.01 * (x > 30 && x < 42 ? 0.3 : 1) * Math.sin(2 * Math.PI * 0.27 * x));
    const b = analyseBreath(t, chest, chest, 0, 59.9);
    expect(lineLength(b, 32, 41)).toBeLessThan(0.55 * lineLength(b, 10, 19));
  });
});

describe('eyes and lips', () => {
  const openness = (t: Float64Array, blinks: readonly number[], long = 0.18): Float64Array =>
    t.map((x) => (blinks.some((b) => x >= b && x < b + long) ? 0.05 : 0.3));
  it('counts blinks and ignores a single bad frame', () => {
    const t = clock(20);
    const open = openness(t, [3, 7.2, 12, 12.6]);
    open[500] = 0.02;
    expect(findBlinks(t, open, new Float64Array(t.length)).map((b) => Math.round(b.t))).toEqual([3, 7, 12, 13]);
  });
  it('does not call closed eyes a blink', () => {
    const t = clock(10);
    expect(findBlinks(t, openness(t, [4], 1.5), new Float64Array(t.length))).toHaveLength(0);
  });
  // Real lips swing by about a hundredth of a face height, at 0.14 to 0.26 face heights a second.
  const mutter = (x: number): number => 0.012 * Math.sin(27 * x);
  it('hears someone who barely moves their lips', () => {
    const t = clock(20);
    const r = rng(5);
    const lip = t.map((x) => 0.01 + (x > 6 && x < 9 ? mutter(x) : 0) + 0.0005 * gauss(r));
    expect(findSpeech(t, lip, lipFloor(t, lip))).toHaveLength(1);
  });
  it('still hears someone who never stops talking', () => {
    const t = clock(20);
    const lip = t.map((x) => 0.02 + mutter(x));
    expect(findSpeech(t, lip, lipFloor(t, lip))[0]!.b).toBeGreaterThan(19);
  });
  it('does not take a mouth that slowly falls open for speech', () => {
    const t = clock(20);
    const r = rng(6);
    const lip = t.map((x) => 0.004 + 0.03 * Math.min(1, Math.max(0, (x - 8) / 3)) + 0.0005 * gauss(r));
    expect(findSpeech(t, lip, lipFloor(t, lip))).toHaveLength(0);
  });
  it('times speech from loudness, ignoring knocks', () => {
    const t = clock(20);
    const r = rng(7);
    const on = (x: number): boolean => (x > 5 && x < 8) || (x > 10 && x < 12) || (x > 15 && x < 15.05);
    const db = t.map((x) => (on(x) ? -30 : -60) + 2 * gauss(r));
    const spans = findVoice(t, db, voiceLevels(db), 0.3);
    expect(spans.map((s) => [Math.round(s.a), Math.round(s.b)])).toEqual([[5, 8], [10, 12]]);
  });
  it('times speech from lip movement, keeping short pauses inside one answer', () => {
    const t = clock(20);
    const r = rng(4);
    const lip = t.map((x) => ((x > 5 && x < 8) || (x > 8.6 && x < 11) ? 0.04 + 0.03 * Math.sin(27 * x) : 0.003) + 0.0008 * gauss(r));
    const spans = findSpeech(t, lip, lipFloor(t, lip));
    expect(spans).toHaveLength(1);
    expect(Math.abs(spans[0]!.a - 5)).toBeLessThan(0.25);
    expect(Math.abs(spans[0]!.b - 11)).toBeLessThan(0.25);
  });
});
