import { clamp, type Rng } from '../engine/dsp.ts';
import type { Channel } from '../engine/evidence.ts';

/**
 * The evidence tree. Each channel owns a sector around the head and a few bare limbs. Everything the
 * engine notices grows a twig on a limb of its channel, ending in a dot. Lengths and dots come from
 * measured sizes, so two sittings never grow the same tree.
 *
 * Units: one face height. Origin: the bridge of the nose. y points up.
 */
export interface Branch {
  channel: Channel;
  /** Points as x, y, z triplets. */
  pts: Float32Array;
  /** Distance from the head along the tree at each point. */
  s: Float32Array;
  /** Dot at the end: radius in the same units, 0 for a bare limb. */
  dot: number;
  /** Hollow dots mark evidence that points toward honesty. */
  hollow: boolean;
  width: number;
  /** Seconds after planting when growth starts, and how long it takes. */
  birth: number;
  grow: number;
  depth: number;
  limb: boolean;
}

interface Sector {
  /** Degrees; 0 is right, 90 is up. */
  from: number;
  to: number;
  /** Which way limbs curl. */
  curl: number;
  reach: number;
}

export const SECTORS: Record<Channel, Sector> = {
  head: { from: 58, to: 92, curl: -0.5, reach: 0.95 },
  pulse: { from: 98, to: 132, curl: 0.45, reach: 0.85 },
  eyes: { from: 140, to: 176, curl: 0.55, reach: 0.8 },
  breath: { from: 186, to: 222, curl: 0.6, reach: 0.72 },
  face: { from: 8, to: 46, curl: -0.65, reach: 1.15 },
  timing: { from: -42, to: -4, curl: -0.75, reach: 1.05 },
  sensor: { from: 228, to: 250, curl: 0.4, reach: 0.6 },
};

const STEPS = 16;
const TAU = Math.PI * 2;

/** Where the outline of the head sits at a given angle. */
function outline(a: number): [number, number] {
  const c = Math.cos(a);
  const s = Math.sin(a);
  const rx = 0.43;
  const ry = s > 0 ? 0.56 : 0.5;
  const k = 1 / Math.hypot(c / rx, s / ry);
  return [k * c, k * s + 0.02];
}

export class Tree {
  branches: Branch[] = [];
  private readonly r: Rng;
  private readonly limbs = new Map<Channel, Branch[]>();
  private readonly limit: number;

  constructor(r: Rng, limit = 420) {
    this.r = r;
    this.limit = limit;
  }

  /** Lays down the bare limbs. `at` is when they start growing. */
  plant(at: number, channels: readonly Channel[]): void {
    for (const ch of channels) {
      const sec = SECTORS[ch];
      const mine: Branch[] = [];
      const count = 6;
      for (let i = 0; i < count; i++) {
        const deg = sec.from + ((i + 0.5) / count) * (sec.to - sec.from) + 5 * (this.r() - 0.5);
        const a = (deg / 360) * TAU;
        const [x, y] = outline(a);
        const limb = this.path(
          ch,
          [x * 0.97, y * 0.97, -0.12 + 0.1 * this.r()],
          0,
          a,
          sec.reach * (0.62 + 0.38 * this.r()),
          sec.curl * (0.5 + this.r()),
          at + 0.12 * i + 0.25 * this.r(),
          1.5,
          0,
        );
        limb.limb = true;
        limb.width = 1.2;
        mine.push(limb);
        // Bare side shoots, so there is a full crown to grow on from the start.
        for (let j = 0; j < 3; j++) {
          const k = 4 + Math.floor((STEPS - 6) * this.r());
          const p = limb.pts;
          const way = Math.atan2(p[3 * k + 4]! - p[3 * k + 1]!, p[3 * k + 3]! - p[3 * k]!);
          const side = this.r() < 0.5 ? -1 : 1;
          const shoot = this.path(
            ch,
            [p[3 * k]!, p[3 * k + 1]!, p[3 * k + 2]!],
            limb.s[k]!,
            way + side * (0.3 + 0.4 * this.r()),
            sec.reach * (0.22 + 0.3 * this.r()),
            sec.curl * 0.7,
            limb.birth + 0.9 + 0.3 * this.r(),
            1.3,
            1,
          );
          shoot.limb = true;
          shoot.width = 0.9;
          mine.push(shoot);
        }
      }
      this.limbs.set(ch, mine);
      this.branches.push(...mine);
    }
  }

  /** Grows one twig. `size` is 0..1. Returns it so the caller can point at it. */
  sprout(ch: Channel, size: number, at: number, hollow = false): Branch | null {
    const limbs = this.limbs.get(ch);
    if (!limbs?.length) return null;
    const { r } = this;
    // Prefer young wood: attach to recent twigs about half of the time, so clusters thicken.
    const own = this.branches.filter((b) => b.channel === ch && !b.limb && b.depth < 3);
    const parent =
      own.length > 3 && r() < 0.5 ? own[Math.floor(own.length * r())]! : limbs[Math.floor(limbs.length * r())]!;
    const u = 0.28 + 0.66 * Math.sqrt(r());
    const k = Math.min(STEPS - 2, Math.floor(u * (STEPS - 1)));
    const p = parent.pts;
    const from: [number, number, number] = [p[3 * k]!, p[3 * k + 1]!, p[3 * k + 2]!];
    const heading = Math.atan2(p[3 * k + 4]! - p[3 * k + 1]!, p[3 * k + 3]! - p[3 * k]!);
    const side = r() < 0.5 ? -1 : 1;
    const b = this.path(
      ch,
      from,
      parent.s[k]!,
      heading + side * (0.25 + 0.55 * r()),
      (0.11 + 0.3 * size) * (0.75 + 0.5 * r()) * 0.86 ** parent.depth,
      SECTORS[ch].curl * 0.6 - side * 0.5 * r(),
      at,
      0.9 + 0.5 * size,
      parent.depth + 1,
    );
    b.dot = 0.0045 + 0.0095 * size * size;
    b.hollow = hollow;
    b.width = 0.95;
    this.branches.push(b);
    if (this.branches.length > this.limit) {
      const old = this.branches.findIndex((x) => !x.limb);
      if (old >= 0) this.branches.splice(old, 1);
    }
    return b;
  }

  clear(): void {
    this.branches = [];
    this.limbs.clear();
  }

  private path(
    channel: Channel,
    from: readonly [number, number, number],
    s0: number,
    heading: number,
    length: number,
    curl: number,
    birth: number,
    grow: number,
    depth: number,
  ): Branch {
    const { r } = this;
    const pts = new Float32Array(3 * STEPS);
    const s = new Float32Array(STEPS);
    let [x, y, z] = from;
    let a = heading;
    let bend = 0;
    const step = length / (STEPS - 1);
    const tilt = 0.5 * (r() - 0.5);
    for (let i = 0; i < STEPS; i++) {
      pts.set([x, y, z], 3 * i);
      s[i] = s0 + i * step;
      // A wandering bend on top of a steady curl gives the long lazy curves of real dendrites.
      bend = 0.82 * bend + 0.16 * (r() - 0.5);
      a += (curl * 1.1) / STEPS + bend;
      // Never grow back across the face.
      const out = Math.atan2(y, x);
      let off = a - out;
      off -= TAU * Math.round(off / TAU);
      if (Math.abs(off) > 1.35) a -= (off - Math.sign(off) * 1.35) * 0.35;
      x += step * Math.cos(a);
      y += step * Math.sin(a);
      z += step * tilt;
    }
    return {
      channel,
      pts,
      s,
      dot: 0,
      hollow: false,
      width: 1,
      birth,
      grow,
      depth: clamp(depth, 0, 6),
      limb: false,
    };
  }
}
