import { ROIS, type Roi, type Sample } from '../engine/recorder.ts';

/** Landmark numbers are MediaPipe's. "R" and "L" are the subject's own right and left. */
export const REGIONS: Record<Roi, readonly number[]> = {
  glabella: [108, 151, 337, 336, 285, 8, 55, 107],
  brow: [67, 109, 10, 338, 297, 299, 337, 151, 108, 69],
  cheekL: [347, 346, 352, 411, 425, 266, 330],
  cheekR: [118, 117, 123, 187, 205, 36, 101],
};
const EYE_R = [33, 160, 158, 133, 153, 144] as const;
const EYE_L = [263, 387, 385, 362, 380, 373] as const;

/** Number of landmarks the face model returns, irises included. */
export const POINTS = 478;

export type Blend = Readonly<Record<string, number>>;

export interface Pixels {
  data: Uint8ClampedArray;
  /** Position and size of this crop inside the full frame, in frame pixels. */
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Average colour inside a polygon, skipping glare and deep shadow. */
export function polygonColour(
  px: Pixels,
  poly: readonly (readonly [number, number])[],
): { r: number; g: number; b: number; n: number; clipped: number } {
  let y0 = Infinity;
  let y1 = -Infinity;
  for (const [, y] of poly) {
    y0 = Math.min(y0, y);
    y1 = Math.max(y1, y);
  }
  y0 = Math.max(0, Math.ceil(y0 - px.y));
  y1 = Math.min(px.height - 1, Math.floor(y1 - px.y));
  let r = 0;
  let g = 0;
  let b = 0;
  let n = 0;
  let clipped = 0;
  const cross: number[] = [];
  for (let y = y0; y <= y1; y++) {
    cross.length = 0;
    const yy = y + px.y;
    for (let i = 0; i < poly.length; i++) {
      const [ax, ay] = poly[i]!;
      const [bx, by] = poly[(i + 1) % poly.length]!;
      if (ay <= yy !== by <= yy) cross.push(ax + ((yy - ay) / (by - ay)) * (bx - ax));
    }
    cross.sort((p, q) => p - q);
    for (let c = 0; c + 1 < cross.length; c += 2) {
      const xa = Math.max(0, Math.ceil(cross[c]! - px.x));
      const xb = Math.min(px.width - 1, Math.floor(cross[c + 1]! - px.x));
      for (let x = xa; x <= xb; x++) {
        const i = 4 * (y * px.width + x);
        const pr = px.data[i]!;
        const pg = px.data[i + 1]!;
        const pb = px.data[i + 2]!;
        if (pr > 250 || pg > 250 || pb > 250 || pr + pg + pb < 24) {
          clipped++;
          continue;
        }
        r += pr;
        g += pg;
        b += pb;
        n++;
      }
    }
  }
  return n ? { r: r / n, g: g / n, b: b / n, n, clipped } : { r: 0, g: 0, b: 0, n: 0, clipped };
}

export interface Pose {
  yaw: number;
  pitch: number;
  roll: number;
}

/** Head angles in degrees from the face model's column-major 4x4 matrix. */
export function poseFrom(m: ArrayLike<number>): Pose {
  const s = Math.hypot(m[0]!, m[1]!, m[2]!) || 1;
  const deg = 180 / Math.PI;
  return {
    yaw: Math.atan2(m[8]!, m[10]!) * deg,
    pitch: Math.asin(Math.max(-1, Math.min(1, -m[9]! / s))) * deg,
    roll: Math.atan2(m[1]!, m[5]!) * deg,
  };
}

const pair = (b: Blend, name: string): number =>
  ((b[`${name}Left`] ?? 0) + (b[`${name}Right`] ?? 0)) / 2;

/** Everything except colour and chest movement, from landmarks and expression scores. */
export function geometry(
  p: Float32Array,
  blend: Blend,
  pose: Pose,
  w: number,
  h: number,
): Omit<Sample, 't' | 'ok' | 'rgb' | 'chest' | 'luma' | 'clip'> {
  const at = (i: number): [number, number] => [p[3 * i]! * w, p[3 * i + 1]! * h];
  const dist = (i: number, j: number): number => {
    const [ax, ay] = at(i);
    const [bx, by] = at(j);
    return Math.hypot(ax - bx, ay - by);
  };
  const lidGap = (e: readonly number[]): number =>
    (dist(e[1]!, e[5]!) + dist(e[2]!, e[4]!)) / (2 * dist(e[0]!, e[3]!) || 1);
  // When the head turns, the far eye is foreshortened, so lean on the near one.
  const turn = Math.max(-1, Math.min(1, pose.yaw / 30));
  const right = 0.5 + 0.5 * turn;
  const tall = dist(10, 152) || 1;
  const b = (k: string): number => blend[k] ?? 0;
  return {
    open: right * lidGap(EYE_R) + (1 - right) * lidGap(EYE_L),
    shut: pair(blend, 'eyeBlink'),
    gazeX: (b('eyeLookOutLeft') - b('eyeLookInLeft') + b('eyeLookInRight') - b('eyeLookOutRight')) / 2,
    gazeY: pair(blend, 'eyeLookDown') - pair(blend, 'eyeLookUp'),
    lip: dist(13, 14) / tall,
    press: Math.max(pair(blend, 'mouthPress'), 0.8 * ((b('mouthRollLower') + b('mouthRollUpper')) / 2)),
    browDown: pair(blend, 'browDown'),
    browUp: Math.max(b('browInnerUp'), pair(blend, 'browOuterUp')),
    smile: pair(blend, 'mouthSmile'),
    cheek: pair(blend, 'cheekSquint'),
    skew:
      (Math.abs(b('mouthSmileLeft') - b('mouthSmileRight')) +
        Math.abs(b('browDownLeft') - b('browDownRight'))) /
      2,
    yaw: pose.yaw,
    pitch: pose.pitch,
    roll: pose.roll,
    bob: at(168)[1] / tall,
    size: dist(234, 454),
  };
}

/** Skin colour of every region, plus overall brightness and the share of unusable pixels. */
export function skinColour(
  px: Pixels,
  p: Float32Array,
  w: number,
  h: number,
): { rgb: Float32Array; luma: number; clip: number } {
  const rgb = new Float32Array(3 * ROIS.length);
  let luma = 0;
  let good = 0;
  let bad = 0;
  ROIS.forEach((roi, k) => {
    const poly = REGIONS[roi].map((i) => [p[3 * i]! * w, p[3 * i + 1]! * h] as const);
    const c = polygonColour(px, poly);
    rgb.set([c.r, c.g, c.b], 3 * k);
    luma += c.n * (0.299 * c.r + 0.587 * c.g + 0.114 * c.b);
    good += c.n;
    bad += c.clipped;
  });
  return { rgb, luma: good ? luma / good : 0, clip: bad / (good + bad || 1) };
}

/** Bounding box of the skin regions, padded, in whole pixels inside the frame. */
export function skinBox(p: Float32Array, w: number, h: number) {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const roi of ROIS) {
    for (const i of REGIONS[roi]) {
      x0 = Math.min(x0, p[3 * i]! * w);
      x1 = Math.max(x1, p[3 * i]! * w);
      y0 = Math.min(y0, p[3 * i + 1]! * h);
      y1 = Math.max(y1, p[3 * i + 1]! * h);
    }
  }
  x0 = Math.max(0, Math.floor(x0) - 1);
  y0 = Math.max(0, Math.floor(y0) - 1);
  x1 = Math.min(w, Math.ceil(x1) + 1);
  y1 = Math.min(h, Math.ceil(y1) + 1);
  return { x: x0, y: y0, width: Math.max(1, x1 - x0), height: Math.max(1, y1 - y0) };
}

/** Size of the grey strip that chest movement is read from. */
export const STRIP = { w: 24, h: 72 } as const;

/**
 * Follows the vertical movement of the chest and shoulders. Compares each frame's strip with the
 * last one and solves for the sub-pixel shift that best explains the change (Lucas-Kanade in one
 * dimension). Breathing moves the shoulders by only a pixel or two, which is plenty for this.
 */
export class ChestFollower {
  private prev: Float32Array | null = null;
  private pos = 0;
  /** The strip's place in the frame. Kept still while the head is, so head jitter does not leak in. */
  private box: { x: number; y: number; w: number; h: number } | null = null;

  place(p: Float32Array, w: number, h: number): { x: number; y: number; w: number; h: number } | null {
    const chinY = p[3 * 152 + 1]! * h;
    const chinX = p[3 * 152]! * w;
    const tall = chinY - p[3 * 10 + 1]! * h;
    if (!(tall > 10)) return null;
    const next = { x: chinX - 0.8 * tall, y: chinY + 0.22 * tall, w: 1.6 * tall, h: 0.75 * tall };
    if (next.y + next.h > h) next.h = h - next.y;
    if (next.h < 0.3 * tall) {
      this.reset();
      return null;
    }
    const b = this.box;
    if (!b || Math.abs(b.x - next.x) > 0.3 * tall || Math.abs(b.y - next.y) > 0.22 * tall) {
      this.box = next;
      this.prev = null;
    }
    return this.box;
  }

  reset(): void {
    this.box = null;
    this.prev = null;
  }

  /** `rgba` is the strip scaled to STRIP size. Returns movement in face heights, positive up. */
  update(rgba: Uint8ClampedArray, faceHeight: number): number {
    const { w, h } = STRIP;
    const grey = new Float32Array(w * h);
    for (let i = 0; i < grey.length; i++) {
      grey[i] = 0.3 * rgba[4 * i]! + 0.59 * rgba[4 * i + 1]! + 0.11 * rgba[4 * i + 2]!;
    }
    const last = this.prev;
    this.prev = grey;
    if (last && this.box) {
      let num = 0;
      let den = 60 * w;
      for (let y = 1; y < h - 1; y++) {
        for (let x = 0; x < w; x++) {
          const i = y * w + x;
          const gy =
            (grey[i + w]! - grey[i - w]! + last[i + w]! - last[i - w]!) / 4;
          num += gy * (grey[i]! - last[i]!);
          den += gy * gy;
        }
      }
      const rows = Math.max(-2, Math.min(2, num / den));
      this.pos += (rows * this.box.h) / h / faceHeight;
    }
    return this.pos;
  }
}
