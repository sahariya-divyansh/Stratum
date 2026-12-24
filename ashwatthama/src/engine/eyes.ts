import { median, quantile, type Num } from './dsp.ts';

export interface Blink {
  t: number;
  /** Seconds from closing to reopening. */
  dur: number;
}

/**
 * Finds blinks in the eye-openness trace. The threshold follows the person's own open-eye level,
 * because lid shape differs a lot between people. The face model's blink score can also trigger a
 * closing, which rescues narrow eyes where the lid gap is only a few pixels.
 */
export function findBlinks(t: Num, open: Num, shut: Num): Blink[] {
  const n = t.length;
  if (n < 5) return [];
  const top = quantile(open, 0.9);
  const awake: number[] = [];
  for (let i = 0; i < n; i++) if (open[i]! > 0.7 * top) awake.push(open[i]!);
  const level = median(awake);
  if (!(level > 0)) return [];
  const out: Blink[] = [];
  let start = -1;
  for (let i = 0; i < n; i++) {
    const o = open[i]! / level;
    if (start < 0) {
      if (o < 0.62 || (o < 0.8 && shut[i]! > 0.55)) start = i;
    } else if (o > 0.8 && shut[i]! < 0.5) {
      const from = start > 0 ? (t[start - 1]! + t[start]!) / 2 : t[start]!;
      const dur = (t[i - 1]! + t[i]!) / 2 - from;
      // Shorter than two frames is noise. Longer than 0.6 s is a closed eye, not a blink.
      if (dur >= 0.05 && dur <= 0.6) out.push({ t: from, dur });
      start = -1;
    }
  }
  return out;
}

export const countBetween = (events: readonly { t: number }[], a: number, b: number): number => {
  let c = 0;
  for (const e of events) if (e.t >= a && e.t < b) c++;
  return c;
};

/** Share of time the gaze sits well away from where this person usually looks. */
export function gazeAway(x: Num, y: Num, cx: number, cy: number, limit = 0.28): number {
  let away = 0;
  for (let i = 0; i < x.length; i++) if (Math.hypot(x[i]! - cx, y[i]! - cy) > limit) away++;
  return x.length ? away / x.length : NaN;
}
