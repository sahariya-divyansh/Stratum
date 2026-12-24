import { lowerBound } from './dsp.ts';

/** Skin regions read for colour. `glabella` is the spot between the eyebrows. */
export const ROIS = ['glabella', 'brow', 'cheekL', 'cheekR'] as const;
export type Roi = (typeof ROIS)[number];

/**
 * Everything the engine keeps about one camera frame. No image is stored, only these numbers.
 * A real camera and a simulated person both produce this same structure.
 */
export interface Sample {
  /** Seconds on a steadily increasing clock. */
  t: number;
  /** False when no face was found; the other fields are then ignored. */
  ok: boolean;
  /** Mean red, green, blue of each region in ROIS order (12 numbers, 0..255). */
  rgb: ArrayLike<number>;
  /** Eye openness: lid gap divided by eye width, averaged over both eyes. */
  open: number;
  /** The face model's own blink score, 0..1. */
  shut: number;
  /** Gaze direction, -1..1, relative to the head. */
  gazeX: number;
  gazeY: number;
  /** Gap between the inner lips divided by face height. */
  lip: number;
  press: number;
  browDown: number;
  browUp: number;
  smile: number;
  cheek: number;
  /** Left-right difference across paired expression scores. */
  skew: number;
  /** Head angles in degrees. */
  yaw: number;
  pitch: number;
  roll: number;
  /** Vertical position of the face in face heights. Rises and falls slightly with breathing. */
  bob: number;
  /** Vertical movement of the chest and shoulders in face heights; NaN when out of view. */
  chest: number;
  /** Face width in pixels, mean face brightness 0..255, share of over- or under-exposed skin. */
  size: number;
  luma: number;
  clip: number;
}

export const COLUMNS = [
  't',
  'open',
  'shut',
  'gazeX',
  'gazeY',
  'lip',
  'press',
  'browDown',
  'browUp',
  'smile',
  'cheek',
  'skew',
  'yaw',
  'pitch',
  'roll',
  'bob',
  'chest',
  'size',
  'luma',
  'clip',
  ...ROIS.flatMap((r) => [`${r}R`, `${r}G`, `${r}B`] as const),
] as const;
export type Column = (typeof COLUMNS)[number];

/** Append-only table of samples with fast time slicing. */
export class Recorder {
  n = 0;
  /** Frames where the face was missing, for the quality readout. */
  missed = 0;
  private cap = 2048;
  private readonly data = new Map<Column, Float64Array>();
  /** Extra signals from plugged-in sensors, each on its own clock. */
  readonly extra = new Map<string, { t: number[]; x: number[] }>();

  constructor() {
    for (const c of COLUMNS) this.data.set(c, new Float64Array(this.cap));
  }

  push(s: Sample): void {
    if (this.n && s.t <= this.data.get('t')![this.n - 1]!) return;
    if (!s.ok) {
      this.missed++;
      return;
    }
    if (this.n === this.cap) {
      this.cap *= 2;
      for (const c of COLUMNS) {
        const bigger = new Float64Array(this.cap);
        bigger.set(this.data.get(c)!);
        this.data.set(c, bigger);
      }
    }
    const i = this.n++;
    const put = (c: Column, v: number) => {
      this.data.get(c)![i] = v;
    };
    put('t', s.t);
    put('open', s.open);
    put('shut', s.shut);
    put('gazeX', s.gazeX);
    put('gazeY', s.gazeY);
    put('lip', s.lip);
    put('press', s.press);
    put('browDown', s.browDown);
    put('browUp', s.browUp);
    put('smile', s.smile);
    put('cheek', s.cheek);
    put('skew', s.skew);
    put('yaw', s.yaw);
    put('pitch', s.pitch);
    put('roll', s.roll);
    put('bob', s.bob);
    put('chest', s.chest);
    put('size', s.size);
    put('luma', s.luma);
    put('clip', s.clip);
    ROIS.forEach((r, k) => {
      put(`${r}R`, s.rgb[3 * k]!);
      put(`${r}G`, s.rgb[3 * k + 1]!);
      put(`${r}B`, s.rgb[3 * k + 2]!);
    });
  }

  pushExtra(id: string, t: number, x: number): void {
    let e = this.extra.get(id);
    if (!e) this.extra.set(id, (e = { t: [], x: [] }));
    if (e.t.length && t <= e.t[e.t.length - 1]!) return;
    e.t.push(t);
    e.x.push(x);
  }

  get first(): number {
    return this.n ? this.data.get('t')![0]! : 0;
  }

  get last(): number {
    return this.n ? this.data.get('t')![this.n - 1]! : 0;
  }

  /** View of a column between two times. Shares memory with the table: do not modify. */
  view(c: Column, t0 = -Infinity, t1 = Infinity): Float64Array {
    const t = this.data.get('t')!;
    const a = t0 === -Infinity ? 0 : lowerBound(t, t0, this.n);
    const b = t1 === Infinity ? this.n : lowerBound(t, t1, this.n);
    return this.data.get(c)!.subarray(a, Math.max(a, b));
  }

  /** Red, green and blue traces for every region between two times. */
  skin(t0?: number, t1?: number): [Float64Array, Float64Array, Float64Array][] {
    return ROIS.map((r) => [
      this.view(`${r}R`, t0, t1),
      this.view(`${r}G`, t0, t1),
      this.view(`${r}B`, t0, t1),
    ]);
  }

  /** Frames per second over the last few seconds. */
  fps(span = 4): number {
    const t = this.view('t', this.last - span);
    return t.length > 1 ? (t.length - 1) / (t[t.length - 1]! - t[0]!) : 0;
  }
}
