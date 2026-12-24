import { bandpass, resample, type Num } from '../engine/dsp.ts';
import { pos } from '../engine/pulse.ts';

/**
 * The textbook pipeline: average the whole face, POS, band-pass 0.75 to 2.5 Hz, take the biggest
 * peak of one spectrum over the whole recording. This is how the rPPG-Toolbox benchmark scores POS,
 * so it is the yardstick for tuning simulated rooms. The app does not use it.
 */
export function referenceHeartRate(
  t: Num,
  rois: readonly (readonly [Num, Num, Num])[],
  t0: number,
  t1: number,
): number {
  const fs = 30;
  const mix = [0, 1, 2].map((c) => {
    const n = rois[0]![0].length;
    const v = new Float64Array(n);
    for (const roi of rois) for (let i = 0; i < n; i++) v[i]! += roi[c]![i]! / rois.length;
    return resample(t, v, t0, t1, fs);
  });
  const x = bandpass(pos(mix[0]!, mix[1]!, mix[2]!, fs), fs, 0.75, 2.5);
  let best = 0;
  let at = 0;
  for (let f = 0.75; f <= 2.5; f += 1 / 240) {
    let re = 0;
    let im = 0;
    for (let i = 0; i < x.length; i++) {
      const a = (2 * Math.PI * f * i) / fs;
      re += x[i]! * Math.cos(a);
      im += x[i]! * Math.sin(a);
    }
    if (re * re + im * im > best) {
      best = re * re + im * im;
      at = f;
    }
  }
  return at * 60;
}
