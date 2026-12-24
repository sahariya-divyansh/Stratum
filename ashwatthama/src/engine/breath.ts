import { bandpass, clamp, mean, median, resample, std, type Num } from './dsp.ts';
import { trackRidge, type Ridge } from './ridge.ts';

export const BREATH_FS = 10;
const BAND = { lo: 0.1, hi: 0.6 } as const;

export interface BreathAnalysis {
  /** Breathing waveform at BREATH_FS, scaled so its typical size is 1. */
  wave: Float64Array;
  t0: number;
  /** Breaths per minute over time. */
  rate: Ridge;
  /** How cleanly the breath shows, 0..1. */
  quality: number;
  source: 'chest' | 'head' | 'none';
}

function candidate(t: Num, x: Num, t0: number, t1: number) {
  const u = resample(t, x, t0, t1, BREATH_FS);
  if (!u.length || !Number.isFinite(u[0]!)) return null;
  const wave = bandpass(u, BREATH_FS, BAND.lo, BAND.hi);
  // Slow posture drift piles up at the bottom of the band and can pass for very slow breathing.
  // Following the speed of movement instead of its position flattens that out.
  const speed = new Float64Array(wave.length);
  for (let i = 1; i < wave.length; i++) speed[i] = wave[i]! - wave[i - 1]!;
  const rate = trackRidge([speed], t0, {
    fs: BREATH_FS,
    lo: BAND.lo,
    hi: BAND.hi,
    df: 0.0125,
    hop: 1,
    win: 16,
    slew: 0.012,
    harmonic: 0.15,
    near: 0.035,
    stray: 0.05,
    snap: 2,
  });
  return { wave, rate, conf: rate.conf.length ? mean(rate.conf) : 0 };
}

/**
 * Breathing from movement. The chest is best when the camera can see it. The slight rise and fall
 * of the head is the fallback.
 */
export function analyseBreath(
  t: Num,
  chest: Num,
  bob: Num,
  t0: number,
  t1: number,
): BreathAnalysis {
  const c = candidate(t, chest, t0, t1);
  const h = candidate(t, bob, t0, t1);
  const pick = c && (!h || c.conf + 0.08 >= h.conf) ? c : h;
  if (!pick) {
    const none = { t: new Float64Array(), f: new Float64Array(), conf: new Float64Array() };
    return { wave: new Float64Array(), t0, rate: none, quality: 0, source: 'none' };
  }
  const s = std(pick.wave) || 1;
  const wave = pick.wave.map((v) => v / s);
  const rate = { ...pick.rate, f: pick.rate.f.map((v) => v * 60) };
  return {
    wave,
    t0,
    rate,
    quality: clamp((pick.conf - 0.33) / 0.18, 0, 1),
    source: pick === c ? 'chest' : 'head',
  };
}

/**
 * Respiration line length: how far the breathing trace travels in a window. Slower and shallower
 * breathing both shorten it, which is why concealed-information research uses it.
 */
export function lineLength(b: BreathAnalysis, from: number, to: number): number {
  const a = Math.max(0, Math.round((from - b.t0) * BREATH_FS));
  const z = Math.min(b.wave.length - 1, Math.round((to - b.t0) * BREATH_FS));
  if (z - a < BREATH_FS) return NaN;
  let s = 0;
  for (let i = a; i < z; i++) s += Math.abs(b.wave[i + 1]! - b.wave[i]!);
  return (s * BREATH_FS) / (z - a);
}

/** Typical line length per second across a recording, for scaling. */
export function typicalLineLength(b: BreathAnalysis, span = 8): number {
  const v: number[] = [];
  const end = b.t0 + b.wave.length / BREATH_FS;
  for (let s = b.t0; s + span <= end; s += span / 2) v.push(lineLength(b, s, s + span));
  return median(v);
}
