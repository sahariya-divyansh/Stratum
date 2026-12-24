import mesh from '../data/face-mesh.json' with { type: 'json' };
import type { Sample } from '../engine/recorder.ts';

/**
 * Moves Google's average 3D face so it matches a set of measurements. This is how a simulated person
 * gets a face: the result has the same layout the camera's face model produces, so everything
 * downstream treats both alike.
 */
export const VERTS = 468;
/** Length of a full landmark array: 478 points, x y z each. */
export const POINTS_OUT = 478 * 3;
export const TRIANGLES = new Uint16Array(mesh.i);
export const REST = new Float32Array(mesh.v);

const UPPER_R = [246, 161, 160, 159, 158, 157, 173];
const LOWER_R = [7, 163, 144, 145, 153, 154, 155];
const LID_R = [247, 30, 29, 27, 28, 56, 190];
const UPPER_L = [466, 388, 387, 386, 385, 384, 398];
const LOWER_L = [249, 390, 373, 374, 380, 381, 382];
const LID_L = [467, 260, 259, 257, 258, 286, 414];
export const EYES = [
  { upper: UPPER_R, lower: LOWER_R, lid: LID_R, corners: [33, 133] },
  { upper: UPPER_L, lower: LOWER_L, lid: LID_L, corners: [263, 362] },
] as const;
export const BROWS = [70, 63, 105, 66, 107, 55, 65, 52, 53, 46, 300, 293, 334, 296, 336, 285, 295, 282, 283, 276];
export const LIPS = [
  61, 185, 40, 39, 37, 0, 267, 269, 270, 409, 291, 375, 321, 405, 314, 17, 84, 181, 91, 146, 78, 191,
  80, 81, 82, 13, 312, 311, 310, 415, 308, 324, 318, 402, 317, 14, 87, 178, 88, 95,
];
const MOUTH_Y = -4.27;

const x0 = (i: number): number => REST[3 * i]!;
const y0 = (i: number): number => REST[3 * i + 1]!;
const z0 = (i: number): number => REST[3 * i + 2]!;
const near = (i: number, j: number, r: number): number => {
  const d2 = (x0(i) - x0(j)) ** 2 + (y0(i) - y0(j)) ** 2;
  return Math.exp(-d2 / (2 * r * r));
};

const drop = new Float32Array(VERTS);
const browW = new Float32Array(VERTS);
const cornerR = new Float32Array(VERTS);
const cornerL = new Float32Array(VERTS);
const lipW = new Float32Array(VERTS);
const lowerLip = new Set([
  95, 88, 178, 87, 14, 317, 402, 318, 324, 146, 91, 181, 84, 17, 314, 405, 321, 375, 77, 90, 180, 85,
  16, 315, 404, 320, 307, 96, 89, 179, 86, 15, 316, 403, 319, 325,
]);
for (let i = 0; i < VERTS; i++) {
  // The jaw carries everything below the lips, fading out toward the ears. The lower lip hangs
  // between two fixed corners, which gives a round opening.
  const below = Math.max(0, Math.min(1, (MOUTH_Y - 0.5 - y0(i)) / 0.9));
  drop[i] = lowerLip.has(i)
    ? Math.max(0, 1 - Math.abs(x0(i) / 2.5) ** 2.4)
    : below * Math.exp(-((x0(i) / 5.2) ** 4));
  let b = 0;
  for (const j of BROWS) b = Math.max(b, near(i, j, 0.7));
  browW[i] = b;
  cornerR[i] = near(i, 61, 1.5);
  cornerL[i] = near(i, 291, 1.5);
  lipW[i] = LIPS.includes(i) ? 1 : 0;
}

export interface View {
  w: number;
  h: number;
  cx: number;
  cy: number;
}

/** One face height in the units of REST, so a lip gap in face heights is drawn at its true size. */
export const LIFE_SIZE = 17.6;
/** Real lips barely part when we talk. On the stage they open wider, so you can see them move. */
const STAGE_MOUTH = 2.5 * LIFE_SIZE;

/** Writes 478 points (x, y, z in fractions of the frame, y down) into `out`. */
export function pose(s: Sample, out: Float32Array, view: View = { w: 640, h: 480, cx: 0.5, cy: 0.47 }, mouth = STAGE_MOUTH): void {
  const shut = Math.min(1, Math.max(0, (s.shut - 0.08) / 0.85));
  const gap = s.lip * mouth;
  const yaw = (s.yaw * Math.PI) / 180;
  const pitch = (s.pitch * Math.PI) / 180;
  const roll = (s.roll * Math.PI) / 180;
  const cyw = Math.cos(yaw);
  const syw = Math.sin(yaw);
  const cp = Math.cos(pitch);
  const sp = Math.sin(pitch);
  const cr = Math.cos(roll);
  const sr = Math.sin(roll);
  const scale = s.size / 15.32;
  // The head turns about the top of the neck, not about the nose.
  const py = -7;
  const pz = -5;
  const rise = Number.isFinite(s.bob) ? s.bob * 17.6 : 0;

  const put = (i: number, x: number, y: number, z: number): void => {
    const a = y - py;
    const b = z - pz;
    const y1 = a * cp - b * sp;
    const z1 = a * sp + b * cp;
    const x2 = x * cyw + z1 * syw;
    const z2 = -x * syw + z1 * cyw;
    const x3 = x2 * cr - y1 * sr;
    const y3 = x2 * sr + y1 * cr;
    const depth = 58 / (58 - (z2 + pz));
    out[3 * i] = view.cx + (x3 * depth * scale) / view.w;
    out[3 * i + 1] = view.cy - ((y3 + py + rise) * depth * scale) / view.h;
    out[3 * i + 2] = -((z2 + pz) * scale) / view.w;
  };

  const lift = 1.1 * (s.browUp - 0.1);
  const frown = 0.8 * (s.browDown - 0.1);
  const grin = s.smile - 0.1;
  const tight = 0.55 * Math.max(0, s.press - 0.12);
  for (let i = 0; i < VERTS; i++) {
    let x = x0(i);
    let y = y0(i);
    let z = z0(i);
    y += browW[i]! * (lift - frown);
    x -= Math.sign(x) * browW[i]! * 0.25 * Math.max(0, frown);
    const c = cornerR[i]! + cornerL[i]!;
    y += 0.75 * grin * c;
    x += 0.55 * grin * (cornerL[i]! - cornerR[i]!);
    if (lipW[i]) y = MOUTH_Y + (y - MOUTH_Y) * (1 - tight);
    y -= drop[i]! * Math.max(0, gap - 0.05);
    put(i, x, y, z);
  }
  // Lids: the upper lid travels down to meet the lower one.
  const wide = Math.max(0.6, Math.min(1.35, s.open / (1 - 0.88 * shut) / 0.29));
  for (const eye of EYES) {
    eye.upper.forEach((u, k) => {
      const l = eye.lower[k]!;
      const top = y0(l) + (y0(u) - y0(l)) * 1.3 * wide * (1 - 0.96 * shut);
      put(u, x0(u), top, z0(u) + 0.06 * shut);
      const f = eye.lid[k]!;
      put(f, x0(f), y0(f) - 0.45 * shut * (y0(u) - y0(l)), z0(f));
    });
  }
  // Irises: a centre and four rim points each, sliding with the gaze.
  [468, 473].forEach((base, e) => {
    const [a, b] = EYES[e]!.corners;
    const mx = (x0(a) + x0(b)) / 2 + 0.75 * s.gazeX;
    const my = (y0(a) + y0(b)) / 2 + 0.05 - 0.35 * s.gazeY;
    const mz = (z0(a) + z0(b)) / 2 + 0.55;
    const rim = [
      [0, 0],
      [0.6, 0],
      [0, 0.6],
      [-0.6, 0],
      [0, -0.6],
    ] as const;
    rim.forEach(([dx, dy], k) => put(base + k, mx + dx, my + dy, mz));
  });
}
