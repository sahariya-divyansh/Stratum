import { type Num } from './dsp.ts';

/**
 * Follows one slowly changing rhythm (a heartbeat, a breath) through several noisy signals.
 *
 * Each signal gets a short-time spectrum. The spectra are averaged with more weight on the signal
 * that shows a clear peak, then the best continuous path through time is found with the Viterbi
 * algorithm, so a single burst of movement cannot make the rate jump.
 *
 * Adding the signals up in step (phase-aligned) before taking the spectrum was tried and was worse:
 * 4.0 against 3.1 beats per minute of error in the same simulated rooms, because colour noise that
 * all skin regions share also adds up in step.
 */
export interface RidgeOptions {
  fs: number;
  lo: number;
  hi: number;
  /** Frequency step in Hz. */
  df: number;
  /** Seconds between estimates. */
  hop: number;
  /** Window length in seconds. */
  win: number;
  /** Largest believable change in Hz per second. */
  slew: number;
  /** Credit given to energy at twice the frequency; keeps the path off half-rate errors. */
  harmonic: number;
  /** Power within this many Hz of the path counts as "on" it when confidence is worked out. */
  near: number;
  /**
   * How far, in Hz, the rate usually strays from its own average over the recording. The average is
   * found first from all windows together, where noise washes out, and then pulls on every estimate.
   */
  stray: number;
  /** How many grid steps the final value may move from the path to reach the nearest peak. */
  snap: number;
  /** The usual rate in Hz, if something better than the short windows below has found it. */
  home?: number;
}

export interface Ridge {
  t: Float64Array;
  f: Float64Array;
  /** Share of in-band power that sits on the path, 0..1. */
  conf: Float64Array;
}

interface Tables {
  freqs: Float64Array;
  cos: Float64Array;
  sin: Float64Array;
  cos2: Float64Array;
  sin2: Float64Array;
  len: number;
  hasHarmonic: Uint8Array;
}

const cache = new Map<string, Tables>();

function tables(o: RidgeOptions): Tables {
  const key = [o.fs, o.lo, o.hi, o.df, o.win].join();
  const hit = cache.get(key);
  if (hit) return hit;
  const len = Math.max(8, Math.round(o.win * o.fs));
  const nf = Math.round((o.hi - o.lo) / o.df) + 1;
  const freqs = new Float64Array(nf);
  const make = () => new Float64Array(nf * len);
  const T: Tables = {
    freqs,
    cos: make(),
    sin: make(),
    cos2: make(),
    sin2: make(),
    len,
    hasHarmonic: new Uint8Array(nf),
  };
  const sigma = len / 5;
  let wsum = 0;
  const w = new Float64Array(len);
  for (let i = 0; i < len; i++) {
    const u = (i - (len - 1) / 2) / sigma;
    w[i] = Math.exp(-0.5 * u * u);
    wsum += w[i]!;
  }
  for (let k = 0; k < nf; k++) {
    freqs[k] = o.lo + k * o.df;
    T.hasHarmonic[k] = 2 * freqs[k]! < o.fs / 2 ? 1 : 0;
    for (let i = 0; i < len; i++) {
      const a = (2 * Math.PI * freqs[k]! * i) / o.fs;
      const g = w[i]! / wsum;
      T.cos[k * len + i] = g * Math.cos(a);
      T.sin[k * len + i] = g * Math.sin(a);
      T.cos2[k * len + i] = g * Math.cos(2 * a);
      T.sin2[k * len + i] = g * Math.sin(2 * a);
    }
  }
  cache.set(key, T);
  return T;
}

/** `t0` is the time of the first sample. Signals must share one uniform sampling rate. */
export function trackRidge(signals: readonly Num[], t0: number, o: RidgeOptions): Ridge {
  const T = tables(o);
  const nf = T.freqs.length;
  const n = signals.length ? signals[0]!.length : 0;
  const step = Math.max(1, Math.round(o.hop * o.fs));
  const hops = n < T.len ? 0 : Math.floor((n - T.len) / step) + 1;
  const out: Ridge = {
    t: new Float64Array(hops),
    f: new Float64Array(hops),
    conf: new Float64Array(hops),
  };
  if (!hops) return out;

  const S = new Float64Array(hops * nf);
  const p = new Float64Array(nf);
  const p2 = new Float64Array(nf);
  for (let h = 0; h < hops; h++) {
    const s0 = h * step;
    let wTotal = 0;
    for (const x of signals) {
      let sum = 0;
      let peak = 0;
      let bad = false;
      for (let k = 0; k < nf; k++) {
        let re = 0;
        let im = 0;
        let re2 = 0;
        let im2 = 0;
        const row = k * T.len;
        const harm = T.hasHarmonic[k]!;
        for (let i = 0; i < T.len; i++) {
          const v = x[s0 + i]!;
          re += v * T.cos[row + i]!;
          im += v * T.sin[row + i]!;
          if (harm) {
            re2 += v * T.cos2[row + i]!;
            im2 += v * T.sin2[row + i]!;
          }
        }
        p[k] = re * re + im * im;
        p2[k] = re2 * re2 + im2 * im2;
        sum += p[k]!;
        if (p[k]! > peak) peak = p[k]!;
        if (!Number.isFinite(p[k]!)) bad = true;
      }
      if (bad || sum <= 0) continue;
      const w = ((peak * nf) / sum) ** 2;
      wTotal += w;
      for (let k = 0; k < nf; k++) {
        S[h * nf + k]! += (w * (p[k]! + o.harmonic * p2[k]!)) / sum;
      }
    }
    if (wTotal > 0) for (let k = 0; k < nf; k++) S[h * nf + k]! /= wTotal;
  }

  // First pass, unless the caller already knows: where does this rhythm sit on the whole? Blur, because
  // the true rate moves around.
  let home = o.home === undefined ? 0 : (o.home - o.lo) / o.df;
  if (o.home === undefined) {
    const whole = new Float64Array(nf);
    for (let h = 0; h < hops; h++) for (let k = 0; k < nf; k++) whole[k]! += S[h * nf + k]!;
    let best0 = -1;
    const blur = o.stray / 2 / o.df;
    for (let k = 0; k < nf; k++) {
      let v = 0;
      let g = 0;
      for (let j = 0; j < nf; j++) {
        const w = Math.exp(-0.5 * ((j - k) / blur) ** 2);
        v += w * whole[j]!;
        g += w;
      }
      if (v / g > best0) {
        best0 = v / g;
        home = k;
      }
    }
  }
  const pull = new Float64Array(nf);
  // Heavy tails: a real surge in rate is discouraged but never ruled out.
  for (let k = 0; k < nf; k++) {
    pull[k] = -1.5 * Math.log(1 + ((k - home) * o.df) ** 2 / (3 * o.stray * o.stray));
  }

  // Viterbi over log power, with a quadratic price on movement between neighbouring estimates.
  const maxStep = Math.max(1, Math.ceil((o.slew * o.hop * 2) / o.df));
  const typical = Math.max(0.5, (o.slew * o.hop) / o.df);
  const price = 0.5 / (typical * typical);
  const cost = new Float64Array(nf);
  const next = new Float64Array(nf);
  const back = new Int16Array(hops * nf);
  const eps = 1e-6;
  for (let k = 0; k < nf; k++) cost[k] = Math.log(S[k]! + eps) + pull[k]!;
  for (let h = 1; h < hops; h++) {
    for (let k = 0; k < nf; k++) {
      let best = -Infinity;
      let arg = k;
      const a = Math.max(0, k - maxStep);
      const b = Math.min(nf - 1, k + maxStep);
      for (let j = a; j <= b; j++) {
        const c = cost[j]! - price * (j - k) * (j - k);
        if (c > best) {
          best = c;
          arg = j;
        }
      }
      next[k] = best + Math.log(S[h * nf + k]! + eps) + pull[k]!;
      back[h * nf + k] = arg;
    }
    cost.set(next);
  }
  let k = 0;
  for (let j = 1; j < nf; j++) if (cost[j]! > cost[k]!) k = j;
  const half = Math.max(1, Math.round(o.near / o.df));
  for (let h = hops - 1; h >= 0; h--) {
    const row = h * nf;
    // The path picks the neighbourhood. The value itself comes from the nearest peak in the plain
    // spectrum, because the pull toward the average would otherwise flatten real changes by a third.
    let top = k;
    for (let j = Math.max(0, k - o.snap); j <= Math.min(nf - 1, k + o.snap); j++) {
      if (S[row + j]! > S[row + top]!) top = j;
    }
    // Parabolic interpolation recovers precision finer than the grid.
    let shift = 0;
    if (top > 0 && top < nf - 1) {
      const a = Math.log(S[row + top - 1]! + eps);
      const b = Math.log(S[row + top]! + eps);
      const c = Math.log(S[row + top + 1]! + eps);
      const den = a - 2 * b + c;
      if (den < 0) shift = Math.max(-0.5, Math.min(0.5, (0.5 * (a - c)) / den));
    }
    let on = 0;
    let all = 0;
    for (let j = 0; j < nf; j++) {
      all += S[row + j]!;
      if (Math.abs(j - k) <= half) on += S[row + j]!;
    }
    out.t[h] = t0 + (h * step + (T.len - 1) / 2) / o.fs;
    out.f[h] = T.freqs[top]! + shift * o.df;
    out.conf[h] = all > 0 ? on / all : 0;
    k = back[row + k]!;
  }
  return out;
}
