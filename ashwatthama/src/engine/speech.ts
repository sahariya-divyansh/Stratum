import { quantile, resample, type Num } from './dsp.ts';

export interface Span {
  a: number;
  b: number;
}

const FS = 20;

/** How busily the lips are moving, as a short-window standard deviation. */
function lipEnergy(t: Num, lip: Num, t0: number, t1: number): Float64Array {
  const x = resample(t, lip, t0, t1, FS);
  const e = new Float64Array(x.length);
  const half = 5;
  for (let i = 0; i < x.length; i++) {
    const a = Math.max(0, i - half);
    const b = Math.min(x.length - 1, i + half);
    let m = 0;
    for (let j = a; j <= b; j++) m += x[j]!;
    m /= b - a + 1;
    let v = 0;
    for (let j = a; j <= b; j++) v += (x[j]! - m) ** 2;
    e[i] = Math.sqrt(v / (b - a + 1));
  }
  return e;
}

/** Lip movement at rest, measured once from quiet moments. */
export function lipFloor(t: Num, lip: Num): number {
  if (t.length < 20) return 0.002;
  return Math.max(0.0008, quantile(lipEnergy(t, lip, t[0]!, t[t.length - 1]!), 0.2));
}

/**
 * Finds when someone is talking by watching their lips, so answer delay and answer length can be
 * timed without a microphone. Pauses shorter than `gap` seconds stay inside one stretch of speech.
 */
export function findSpeech(t: Num, lip: Num, floor: number, gap = 0.9): Span[] {
  if (t.length < 10) return [];
  const t0 = t[0]!;
  const e = lipEnergy(t, lip, t0, t[t.length - 1]!);
  const on = Math.max(3.2 * floor, 0.006);
  const off = 0.6 * on;
  const raw: Span[] = [];
  let start = -1;
  for (let i = 0; i < e.length; i++) {
    if (start < 0) {
      if (e[i]! > on) start = i;
    } else if (e[i]! < off || i === e.length - 1) {
      // The energy window is half a second wide; pull both edges in to undo the smearing.
      const a = t0 + start / FS + 0.15;
      const b = t0 + i / FS - 0.15;
      if (b > a) raw.push({ a, b });
      start = -1;
    }
  }
  const out: Span[] = [];
  for (const s of raw) {
    const last = out[out.length - 1];
    if (last && s.a - last.b < gap) last.b = s.b;
    else out.push({ ...s });
  }
  return out.filter((s) => s.b - s.a >= 0.2);
}
