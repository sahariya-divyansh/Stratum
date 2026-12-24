/** Small numeric toolbox. Pure functions, no dependencies. */

export type Num = ArrayLike<number>;

export const clamp = (x: number, lo: number, hi: number): number => (x < lo ? lo : x > hi ? hi : x);

export function mean(x: Num): number {
  let s = 0;
  let n = 0;
  for (let i = 0; i < x.length; i++) {
    const v = x[i]!;
    if (Number.isFinite(v)) {
      s += v;
      n++;
    }
  }
  return n ? s / n : NaN;
}

export function std(x: Num): number {
  const m = mean(x);
  let s = 0;
  let n = 0;
  for (let i = 0; i < x.length; i++) {
    const v = x[i]!;
    if (Number.isFinite(v)) {
      s += (v - m) * (v - m);
      n++;
    }
  }
  return n > 1 ? Math.sqrt(s / (n - 1)) : NaN;
}

export function quantile(x: Num, q: number): number {
  const a: number[] = [];
  for (let i = 0; i < x.length; i++) if (Number.isFinite(x[i]!)) a.push(x[i]!);
  if (!a.length) return NaN;
  a.sort((p, r) => p - r);
  const k = clamp(q, 0, 1) * (a.length - 1);
  const lo = Math.floor(k);
  const hi = Math.ceil(k);
  return a[lo]! + (a[hi]! - a[lo]!) * (k - lo);
}

export const median = (x: Num): number => quantile(x, 0.5);

/** Median absolute deviation, scaled so it estimates the standard deviation of normal data. */
export function mad(x: Num): number {
  const m = median(x);
  const d = new Float64Array(x.length);
  for (let i = 0; i < x.length; i++) d[i] = Math.abs(x[i]! - m);
  return 1.4826 * median(d);
}

/** Index of the first element >= value in an ascending array. */
export function lowerBound(a: Num, value: number, n = a.length): number {
  let lo = 0;
  let hi = n;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (a[mid]! < value) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** Linear resampling of an irregular series onto a uniform grid. Gaps are bridged, ends are held. */
export function resample(t: Num, x: Num, t0: number, t1: number, fs: number): Float64Array {
  const n = Math.max(0, Math.floor((t1 - t0) * fs) + 1);
  const out = new Float64Array(n);
  const tt: number[] = [];
  const xx: number[] = [];
  for (let i = 0; i < t.length; i++) {
    if (Number.isFinite(x[i]!)) {
      tt.push(t[i]!);
      xx.push(x[i]!);
    }
  }
  if (!tt.length) return out.fill(NaN);
  let j = 0;
  for (let i = 0; i < n; i++) {
    const at = t0 + i / fs;
    while (j < tt.length - 1 && tt[j + 1]! <= at) j++;
    if (at <= tt[0]!) out[i] = xx[0]!;
    else if (j >= tt.length - 1) out[i] = xx[tt.length - 1]!;
    else {
      const w = (at - tt[j]!) / (tt[j + 1]! - tt[j]!);
      out[i] = xx[j]! + w * (xx[j + 1]! - xx[j]!);
    }
  }
  return out;
}

/** One RBJ biquad run forwards then backwards, so the result has no phase lag. */
function biquadZeroPhase(x: Float64Array, fs: number, f0: number, type: 'lp' | 'hp'): Float64Array {
  const w0 = (2 * Math.PI * f0) / fs;
  const alpha = Math.sin(w0) / Math.SQRT2;
  const c = Math.cos(w0);
  const a0 = 1 + alpha;
  const b1 = type === 'lp' ? 1 - c : -(1 + c);
  const b0 = type === 'lp' ? b1 / 2 : (1 + c) / 2;
  const nb0 = b0 / a0;
  const nb1 = b1 / a0;
  const na1 = (-2 * c) / a0;
  const na2 = (1 - alpha) / a0;

  const pad = Math.min(x.length - 1, Math.round((3 * fs) / f0));
  const n = x.length + 2 * pad;
  let y = new Float64Array(n);
  // Odd reflection keeps the signal continuous at both ends.
  for (let i = 0; i < pad; i++) {
    y[i] = 2 * x[0]! - x[pad - i]!;
    y[n - 1 - i] = 2 * x[x.length - 1]! - x[x.length - 1 - pad + i]!;
  }
  y.set(x, pad);

  for (let pass = 0; pass < 2; pass++) {
    const out = new Float64Array(n);
    let x1 = y[0]!;
    let x2 = y[0]!;
    // Steady state for a constant input: low-pass passes it, high-pass blocks it.
    let y1 = type === 'lp' ? y[0]! : 0;
    let y2 = y1;
    for (let i = 0; i < n; i++) {
      const v = y[i]!;
      const o = nb0 * v + nb1 * x1 + nb0 * x2 - na1 * y1 - na2 * y2;
      x2 = x1;
      x1 = v;
      y2 = y1;
      y1 = o;
      out[i] = o;
    }
    y = out.reverse();
  }
  return y.slice(pad, pad + x.length);
}

export function bandpass(x: Float64Array, fs: number, lo: number, hi: number): Float64Array {
  if (x.length < 8) return new Float64Array(x.length);
  return biquadZeroPhase(biquadZeroPhase(x, fs, lo, 'hp'), fs, hi, 'lp');
}

export function lowpass(x: Float64Array, fs: number, hi: number): Float64Array {
  return x.length < 8 ? x.slice() : biquadZeroPhase(x, fs, hi, 'lp');
}

export function highpass(x: Float64Array, fs: number, lo: number): Float64Array {
  return x.length < 8 ? new Float64Array(x.length) : biquadZeroPhase(x, fs, lo, 'hp');
}

/** Standard normal cumulative distribution (Abramowitz & Stegun 7.1.26, error below 1.5e-7). */
export function normalCdf(z: number): number {
  const t = 1 / (1 + 0.3275911 * (Math.abs(z) / Math.SQRT2));
  const e =
    1 -
    ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) *
      t *
      Math.exp((-z * z) / 2);
  return z >= 0 ? (1 + e) / 2 : (1 - e) / 2;
}

export const logistic = (x: number): number => 1 / (1 + Math.exp(-x));
export const logit = (p: number): number => Math.log(p / (1 - p));

/** Seedable generator (mulberry32) so every simulation and every shuffled test can be replayed. */
export type Rng = () => number;
export function rng(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Box-Muller normal draw. */
export function gauss(r: Rng): number {
  let u = 0;
  while (u === 0) u = r();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * r());
}

export function shuffle<T>(items: readonly T[], r: Rng): T[] {
  const a = items.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
}
