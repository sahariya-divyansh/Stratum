import { bandpass, resample, std, type Num } from './dsp.ts';
import { trackRidge, type Ridge } from './ridge.ts';

/** Heart rates outside this band (42 to 180 beats per minute) are not looked for. */
export const PULSE_BAND = { lo: 0.7, hi: 3.0 } as const;
export const PULSE_FS = 30;
const RIDGE_FS = 15;

/**
 * Plane-Orthogonal-to-Skin projection (Wang, den Brinker, Stuijk, de Haan 2017).
 *
 * Each 1.6 s window is divided by its own mean, which removes skin tone and slow lighting change.
 * What is left is projected onto two axes where brightness changes cancel, and the two are mixed so
 * that leftover movement cancels too. Windows are overlap-added into one waveform.
 */
export function pos(r: Num, g: Num, b: Num, fs: number): Float64Array {
  const n = r.length;
  const l = Math.max(8, Math.round(1.6 * fs));
  const out = new Float64Array(n);
  if (n < l) return out;
  const x = new Float64Array(l);
  const y = new Float64Array(l);
  let sr = 0;
  let sg = 0;
  let sb = 0;
  for (let i = 0; i < l; i++) {
    sr += r[i]!;
    sg += g[i]!;
    sb += b[i]!;
  }
  for (let s = 0; s + l <= n; s++) {
    if (s > 0) {
      sr += r[s + l - 1]! - r[s - 1]!;
      sg += g[s + l - 1]! - g[s - 1]!;
      sb += b[s + l - 1]! - b[s - 1]!;
    }
    if (sr <= 0 || sg <= 0 || sb <= 0) continue;
    let mx = 0;
    let my = 0;
    for (let i = 0; i < l; i++) {
      const rn = (r[s + i]! * l) / sr;
      const gn = (g[s + i]! * l) / sg;
      const bn = (b[s + i]! * l) / sb;
      x[i] = gn - bn;
      y[i] = gn + bn - 2 * rn;
      mx += x[i]!;
      my += y[i]!;
    }
    mx /= l;
    my /= l;
    let vx = 0;
    let vy = 0;
    for (let i = 0; i < l; i++) {
      vx += (x[i]! - mx) ** 2;
      vy += (y[i]! - my) ** 2;
    }
    const alpha = vy > 0 ? Math.sqrt(vx / vy) : 0;
    for (let i = 0; i < l; i++) out[s + i]! += x[i]! - mx + alpha * (y[i]! - my);
  }
  return out;
}

export interface PulseAnalysis {
  /** Heart rate path. `f` is in beats per minute. */
  rate: Ridge;
  /** Combined waveform at PULSE_FS, unit variance, for display and beat phase. */
  wave: Float64Array;
  waveT0: number;
}

/**
 * `rois` holds one [r, g, b] trace per skin region, all sampled at times `t`.
 * `hop` trades detail for speed; 0.5 s suits event analysis, 1 s suits the live readout.
 */
export function analysePulse(
  t: Num,
  rois: readonly (readonly [Num, Num, Num])[],
  t0: number,
  t1: number,
  hop = 0.5,
): PulseAnalysis {
  const waves: Float64Array[] = [];
  const slow: Float64Array[] = [];
  for (const [r, g, b] of rois) {
    const raw = pos(
      resample(t, r, t0, t1, PULSE_FS),
      resample(t, g, t0, t1, PULSE_FS),
      resample(t, b, t0, t1, PULSE_FS),
      PULSE_FS,
    );
    const s = std(raw);
    if (!(s > 0)) continue;
    const clean = bandpass(raw, PULSE_FS, PULSE_BAND.lo, 6);
    waves.push(clean);
    const half = new Float64Array(Math.floor(clean.length / 2));
    for (let i = 0; i < half.length; i++) half[i] = clean[2 * i]!;
    slow.push(half);
  }
  const rate = trackRidge(slow, t0, {
    fs: RIDGE_FS,
    lo: PULSE_BAND.lo,
    hi: PULSE_BAND.hi,
    df: 0.025,
    hop,
    win: 8,
    slew: 0.06,
    harmonic: 0.35,
    near: 0.12,
    stray: 0.11,
    snap: 2,
  });
  for (let i = 0; i < rate.f.length; i++) rate.f[i]! *= 60;

  const n = waves.length ? waves[0]!.length : 0;
  const wave = new Float64Array(n);
  for (const w of waves) {
    const s = std(w) || 1;
    for (let i = 0; i < n; i++) wave[i]! += w[i]! / s;
  }
  const s = std(wave) || 1;
  for (let i = 0; i < n; i++) wave[i]! /= s;
  return { rate, wave, waveT0: t0 };
}

/**
 * Turns path confidence into a 0..1 reliability: the squared correlation between measured and true
 * changes in heart rate around an answer, fitted on simulated people whose true rate is known.
 * Below 0.25 a measured change says nothing; above 0.45 it is close to a chest strap.
 */
export const pulseReliability = (conf: number, fps = 30): number =>
  0.92 *
  Math.min(1, Math.max(0, (conf - 0.25) / 0.2)) *
  // A slow camera takes too few looks at each beat, and what is left can still look like a rhythm.
  Math.min(1, Math.max(0, (fps - 7) / 8));

/** Phase of the pulse at time `at`, in beats (0..1), from a fit at the current rate. */
export function pulsePhase(a: PulseAnalysis, bpm: number, at: number): number {
  const f = bpm / 60;
  const n = a.wave.length;
  const span = Math.min(n, Math.round(5 * PULSE_FS));
  const s0 = n - span;
  let re = 0;
  let im = 0;
  for (let i = 0; i < span; i++) {
    const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (span - 1));
    const ph = 2 * Math.PI * f * ((s0 + i) / PULSE_FS + a.waveT0 - at);
    re += w * a.wave[s0 + i]! * Math.cos(ph);
    im -= w * a.wave[s0 + i]! * Math.sin(ph);
  }
  const turns = Math.atan2(im, re) / (2 * Math.PI);
  return turns - Math.floor(turns);
}
