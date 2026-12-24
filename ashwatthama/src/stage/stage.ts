import { REGIONS } from '../camera/measure-face.ts';
import { clamp, rng } from '../engine/dsp.ts';
import type { Channel } from '../engine/evidence.ts';
import type { Sample } from '../engine/recorder.ts';
import { INK, rgb } from './palette.ts';
import { BROWS, EYES, LIPS, REST, TRIANGLES, VERTS } from './puppet.ts';
import * as GL from './shaders.ts';
import { refine, subdivide } from './smooth.ts';
import { Tree } from './tree.ts';

export interface Layout {
  /** Where the nose bridge sits, as a fraction of the canvas. */
  x: number;
  y: number;
  /** Face height in CSS pixels. */
  unit: number;
}

export interface FaceFrame {
  sample: Sample;
  points: Float32Array | null;
  image: ImageBitmap | null;
  /** Frame size in pixels. */
  w: number;
  h: number;
  /** True for a selfie view. */
  mirror: boolean;
}

const FACE_CM = 17.66;
const CENTRE = 9;
const PATCHES = Object.values(REGIONS);
const FINE = subdivide(TRIANGLES, VERTS, 2);

interface Program {
  id: WebGLProgram;
  u: Record<string, WebGLUniformLocation | null>;
}

/** Vertex facts that never change: how hot each part of a face runs, and how far it is from the centre. */
function skinFacts(): Float32Array {
  const edges = new Map<string, number>();
  const link = Array.from({ length: VERTS }, () => new Set<number>());
  for (let i = 0; i < TRIANGLES.length; i += 3) {
    for (let k = 0; k < 3; k++) {
      const a = TRIANGLES[i + k]!;
      const b = TRIANGLES[i + ((k + 1) % 3)]!;
      const key = a < b ? `${a},${b}` : `${b},${a}`;
      edges.set(key, (edges.get(key) ?? 0) + 1);
      link[a]!.add(b);
      link[b]!.add(a);
    }
  }
  const level = new Int16Array(VERTS).fill(-1);
  let wave: number[] = [];
  for (const [key, n] of edges) {
    if (n === 1) for (const v of key.split(',').map(Number)) if (level[v] !== 0) (level[v] = 0), wave.push(v);
  }
  for (let l = 1; wave.length; l++) {
    const next: number[] = [];
    for (const v of wave) for (const w of link[v]!) if (level[w] === -1) (level[w] = l), next.push(w);
    wave = next;
  }
  const at = (i: number): [number, number, number] => [REST[3 * i]!, REST[3 * i + 1]!, REST[3 * i + 2]!];
  const glow = (i: number, j: number, r: number): number => {
    const [x, y, z] = at(i);
    const [a, b, c] = at(j);
    return Math.exp(-((x - a) ** 2 + (y - b) ** 2 + (z - c) ** 2) / (2 * r * r));
  };
  const out = new Float32Array(4 * VERTS);
  const lips = new Set(LIPS);
  for (let i = 0; i < VERTS; i++) {
    let heat = 0.46;
    heat += 0.4 * glow(i, CENTRE, 1.9);
    heat += 0.42 * (glow(i, 133, 0.8) + glow(i, 362, 0.8));
    heat += 0.16 * (glow(i, 50, 1.6) + glow(i, 280, 1.6));
    heat -= 0.34 * glow(i, 1, 1.5);
    heat += lips.has(i) ? 0.2 : 0;
    heat += 0.18 * glow(i, 152, 2.4);
    let brow = 0;
    for (const b of BROWS) brow = Math.max(brow, glow(i, b, 0.38));
    const [x, y, z] = at(i);
    const [gx, gy, gz] = at(CENTRE);
    out[4 * i] = heat;
    out[4 * i + 1] = brow;
    out[4 * i + 2] = Math.hypot(x - gx, y - gy, 0.7 * (z - gz)) / FACE_CM;
    out[4 * i + 3] = Math.min(1, level[i]! / 3);
  }
  return out;
}

/** Splits the mesh into skin, eye openings and mouth opening, which are shaded differently. */
function parts(): { index: Uint16Array; count: [number, number, number] } {
  const lids = EYES.map((e) => ({ all: new Set<number>([...e.upper, ...e.lower, ...e.corners]) }));
  const inner = new Set([78, 191, 80, 81, 82, 13, 312, 311, 310, 415, 308, 324, 318, 402, 317, 14, 87, 178, 88, 95]);
  const kind: number[] = [];
  for (let i = 0; i < TRIANGLES.length; i += 3) {
    const t = [TRIANGLES[i]!, TRIANGLES[i + 1]!, TRIANGLES[i + 2]!];
    kind.push(
      lids.some((l) => t.every((v) => l.all.has(v))) ? 1 : t.every((v) => inner.has(v)) ? 2 : 0,
    );
  }
  const groups: [number[], number[], number[]] = [[], [], []];
  FINE.parent.forEach((p, i) => {
    groups[kind[p] as 0 | 1 | 2].push(FINE.tris[3 * i]!, FINE.tris[3 * i + 1]!, FINE.tris[3 * i + 2]!);
  });
  return {
    index: new Uint16Array(groups.flat()),
    count: [groups[0].length, groups[1].length, groups[2].length],
  };
}

const mat3 = (yaw: number, pitch: number, roll: number): Float32Array => {
  const [cy, sy, cp, sp, cr, sr] = [
    Math.cos(yaw),
    Math.sin(yaw),
    Math.cos(pitch),
    Math.sin(pitch),
    Math.cos(roll),
    Math.sin(roll),
  ];
  // Columns of roll * yaw * pitch.
  return new Float32Array([
    cr * cy, sr * cy, -sy,
    cr * sy * sp - sr * cp, sr * sy * sp + cr * cp, cy * sp,
    cr * sy * cp + sr * sp, sr * sy * cp - cr * sp, cy * cp,
  ]);
};

export class Stage {
  readonly tree: Tree;
  readonly canvas: HTMLCanvasElement;
  /** Seconds since the stage opened; tree births are on this clock. */
  time = 0;
  /** Set to stop all motion that is not a direct reading. */
  calm = false;
  /** Called on every heartbeat, for the wheel and the wordmark. */
  onBeat: (() => void) | null = null;

  private readonly gl: WebGL2RenderingContext;
  private readonly prog: Record<'back' | 'face' | 'twig' | 'dot' | 'mark', Program>;
  private readonly vao: Record<'back' | 'face' | 'twig' | 'dot' | 'mark', WebGLVertexArrayObject>;
  private readonly buf: Record<string, WebGLBuffer> = {};
  private readonly tex: WebGLTexture;
  private readonly partCount: [number, number, number];
  private twigs = 0;
  private dots = 0;
  private treeSize = -1;
  private treeStamp = 0;

  private face: FaceFrame | null = null;
  private fresh = false;
  private hasVideo = false;
  private readonly pos = new Float32Array(3 * VERTS);
  private readonly nrm = new Float32Array(3 * VERTS);
  private readonly uv = new Float32Array(2 * VERTS);
  /** The same three, blended onto the dense mesh. */
  private readonly fine = {
    pos: new Float32Array(3 * FINE.count),
    nrm: new Float32Array(3 * FINE.count),
    uv: new Float32Array(2 * FINE.count),
  };
  private readonly stagePts = new Float32Array(3 * 478);

  private centre: [number, number] | null = null;
  private tall = 0;
  private lean: [number, number] = [0, 0];
  private leanSlow: [number, number] = [0, 0];
  private angles = [0, 0, 0];
  private anglesSlow = [0, 0, 0];
  private show = 0;
  private showTarget = 1;
  private treeShow = 1;
  private treeTarget = 1;

  private phase = 0;
  private bpm = 66;
  private trust = 0;
  private trustTarget = 0;
  private beats = [-9, -9, -9];
  private air = 0;
  private airTarget = 0;

  private now: Layout = { x: 0.5, y: 0.45, unit: 260 };
  private aim: Layout = { x: 0.5, y: 0.45, unit: 260 };
  private dpr = 1;
  private slowFrames = 0;
  private cssW = 1;
  private cssH = 1;

  constructor(canvas: HTMLCanvasElement, seed: number) {
    this.canvas = canvas;
    this.tree = new Tree(rng(seed));
    const gl = canvas.getContext('webgl2', {
      alpha: false,
      antialias: true,
      powerPreference: 'high-performance',
    });
    if (!gl) throw new Error('WebGL 2 is not available');
    this.gl = gl;
    this.prog = {
      back: this.program(GL.BACK_V, GL.BACK_F),
      face: this.program(GL.FACE_V, GL.FACE_F),
      twig: this.program(GL.TWIG_V, GL.TWIG_F),
      dot: this.program(GL.DOT_V, GL.DOT_F),
      mark: this.program(GL.MARK_V, GL.MARK_F),
    };
    const vao = () => gl.createVertexArray();
    this.vao = { back: vao(), face: vao(), twig: vao(), dot: vao(), mark: vao() };

    const split = parts();
    this.partCount = split.count;
    gl.bindVertexArray(this.vao.face);
    this.attrib('pos', 0, 3, null, gl.DYNAMIC_DRAW);
    this.attrib('nrm', 1, 3, null, gl.DYNAMIC_DRAW);
    this.attrib('skin', 2, 4, refine(FINE, skinFacts(), 4, new Float32Array(4 * FINE.count)), gl.STATIC_DRAW);
    this.attrib('uv', 3, 2, null, gl.DYNAMIC_DRAW);
    this.attrib('rest', 4, 3, refine(FINE, REST, 3, new Float32Array(3 * FINE.count)), gl.STATIC_DRAW);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, split.index, gl.STATIC_DRAW);

    this.instanced('twig', 'twigs', [4, 4, 4, 4, 2]);
    this.instanced('dot', 'dots', [4, 4, 3]);
    this.instanced('mark', 'marks', [4, 4]);
    gl.bindVertexArray(null);

    this.tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
    for (const [k, v] of [
      [gl.TEXTURE_MIN_FILTER, gl.LINEAR],
      [gl.TEXTURE_MAG_FILTER, gl.LINEAR],
      [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE],
      [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE],
    ] as const) {
      gl.texParameteri(gl.TEXTURE_2D, k, v);
    }
    gl.disable(gl.DEPTH_TEST);
    gl.enable(gl.BLEND);
    this.resize();
  }

  // ---- what the rest of the app calls ----

  /** Moves the face to a new place on the canvas; glides unless `jump` is set. */
  layout(l: Layout, jump = false): void {
    this.aim = { ...l };
    if (jump) this.now = { ...l };
  }

  setFace(f: FaceFrame): void {
    if (this.face?.image && this.face.image !== f.image) this.face.image.close();
    this.face = f;
    this.fresh = true;
  }

  dropFace(): void {
    this.face?.image?.close();
    this.face = null;
    this.centre = null;
  }

  /** `trust` fades the heartbeat light in and out with how sure the engine is of the pulse. */
  setLive(l: { bpm: number; beat: number; trust: number; air: number }): void {
    if (l.bpm > 30) {
      this.bpm = l.bpm;
      let e = l.beat - (this.phase - Math.floor(this.phase));
      e -= Math.round(e);
      this.phase += 0.35 * e;
    }
    this.trustTarget = l.trust;
    this.airTarget = l.air;
  }

  reveal(face: number, tree: number): void {
    this.showTarget = face;
    this.treeTarget = tree;
  }

  sprout(ch: Channel, size: number, hollow = false, delay = 0): void {
    this.tree.sprout(ch, size, this.time + delay, hollow);
  }

  /** CSS-pixel position of a landmark, or null when there is no face. */
  spot(i: number): [number, number] | null {
    if (!this.face?.points) return null;
    return this.project(this.stagePts[3 * i]!, this.stagePts[3 * i + 1]!, this.stagePts[3 * i + 2]!);
  }

  resize(): void {
    const r = this.canvas.getBoundingClientRect();
    this.cssW = Math.max(1, r.width);
    this.cssH = Math.max(1, r.height);
    this.dpr = Math.min(this.slowFrames > 40 ? 1 : 2, window.devicePixelRatio || 1);
    const w = Math.round(this.cssW * this.dpr);
    const h = Math.round(this.cssH * this.dpr);
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
  }

  // ---- drawing ----

  frame(dtRaw: number): void {
    const dt = Math.min(0.1, dtRaw);
    // A slow phone gets fewer pixels before it gets fewer frames.
    if (this.dpr > 1) {
      this.slowFrames = clamp(this.slowFrames + (dtRaw > 0.03 ? 1 : -2), 0, 60);
      if (this.slowFrames > 40) this.resize();
    }
    this.time += dt;
    const ease = (tau: number): number => 1 - Math.exp(-dt / tau);
    this.show += ease(0.5) * (this.showTarget - this.show);
    this.treeShow += ease(0.6) * (this.treeTarget - this.treeShow);
    this.trust += ease(0.8) * (this.trustTarget - this.trust);
    this.air += ease(0.35) * (this.airTarget - this.air);
    for (const k of ['x', 'y', 'unit'] as const) this.now[k] += ease(0.45) * (this.aim[k] - this.now[k]);

    const before = Math.floor(this.phase);
    this.phase += (this.bpm / 60) * dt;
    if (Math.floor(this.phase) > before) {
      this.beats = [this.time, this.beats[0]!, this.beats[1]!];
      if (this.trust > 0.15) this.onBeat?.();
    }

    this.follow(dt);
    this.loadTree();
    this.draw();
  }

  /** Turns landmarks into stage space, keeping the head centred but letting it lean. */
  private follow(dt: number): void {
    const f = this.face;
    const ease = (tau: number): number => 1 - Math.exp(-dt / tau);
    if (f?.points && this.fresh) {
      const p = f.points;
      const m = f.mirror ? -1 : 1;
      const px = (i: number): [number, number] => [p[3 * i]! * f.w, p[3 * i + 1]! * f.h];
      const [cx, cy] = px(168);
      const [ax, ay] = px(10);
      const [bx, by] = px(152);
      const [lx, ly] = px(234);
      const [rx, ry] = px(454);
      const tall = Math.max(Math.hypot(ax - bx, ay - by), 1.12 * Math.hypot(lx - rx, ly - ry));
      if (!this.centre) {
        this.centre = [cx, cy];
        this.tall = tall;
      }
      this.centre[0] += ease(1.6) * (cx - this.centre[0]);
      this.centre[1] += ease(1.6) * (cy - this.centre[1]);
      this.tall += ease(0.9) * (tall - this.tall);
      const k = 1 / this.tall;
      const [ox, oy] = this.centre;
      for (let i = 0; i < 478; i++) {
        this.stagePts[3 * i] = m * (p[3 * i]! * f.w - ox) * k;
        this.stagePts[3 * i + 1] = -(p[3 * i + 1]! * f.h - oy) * k;
        this.stagePts[3 * i + 2] = -p[3 * i + 2]! * f.w * k;
      }
      this.pos.set(this.stagePts.subarray(0, 3 * VERTS));
      for (let i = 0; i < VERTS; i++) {
        this.uv[2 * i] = p[3 * i]!;
        this.uv[2 * i + 1] = p[3 * i + 1]!;
      }
      this.lean = [m * (cx - ox) * k, -(cy - oy) * k];
      const d = Math.PI / 180;
      this.angles = [m * f.sample.yaw * d, f.sample.pitch * d, m * f.sample.roll * d];
      this.normals(m);
      this.fresh = false;

      const gl = this.gl;
      if (f.image) {
        gl.bindTexture(gl.TEXTURE_2D, this.tex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, f.image);
      }
      this.hasVideo = !!f.image;
      for (const [name, coarse, size] of [
        ['pos', this.pos, 3],
        ['nrm', this.nrm, 3],
        ['uv', this.uv, 2],
      ] as const) {
        gl.bindBuffer(gl.ARRAY_BUFFER, this.buf[name]!);
        gl.bufferData(gl.ARRAY_BUFFER, refine(FINE, coarse, size, this.fine[name]), gl.DYNAMIC_DRAW);
      }
    }
    for (let i = 0; i < 3; i++) this.anglesSlow[i]! += ease(0.7) * (this.angles[i]! - this.anglesSlow[i]!);
    for (let i = 0; i < 2; i++) this.leanSlow[i]! += ease(0.8) * (this.lean[i]! - this.leanSlow[i]!);
  }

  private normals(m: number): void {
    const { pos: P, nrm: N } = this;
    N.fill(0);
    for (let i = 0; i < TRIANGLES.length; i += 3) {
      const a = 3 * TRIANGLES[i]!;
      const b = 3 * TRIANGLES[i + 1]!;
      const c = 3 * TRIANGLES[i + 2]!;
      const ux = P[b]! - P[a]!;
      const uy = P[b + 1]! - P[a + 1]!;
      const uz = P[b + 2]! - P[a + 2]!;
      const vx = P[c]! - P[a]!;
      const vy = P[c + 1]! - P[a + 1]!;
      const vz = P[c + 2]! - P[a + 2]!;
      const nx = m * (uy * vz - uz * vy);
      const ny = m * (uz * vx - ux * vz);
      const nz = m * (ux * vy - uy * vx);
      for (const v of [a, b, c]) {
        N[v]! += nx;
        N[v + 1]! += ny;
        N[v + 2]! += nz;
      }
    }
  }

  private loadTree(): void {
    const list = this.tree.branches;
    const last = list[list.length - 1];
    const stamp = last ? last.birth + list.length : 0;
    if (list.length === this.treeSize && stamp === this.treeStamp) return;
    this.treeSize = list.length;
    this.treeStamp = stamp;
    const seg: number[] = [];
    const dot: number[] = [];
    for (const b of list) {
      const [r, g, bl] = rgb(INK[b.channel]);
      const n = b.s.length;
      for (let i = 0; i < n - 1; i++) {
        seg.push(
          b.pts[3 * i]!, b.pts[3 * i + 1]!, b.pts[3 * i + 2]!, b.s[i]!,
          b.pts[3 * i + 3]!, b.pts[3 * i + 4]!, b.pts[3 * i + 5]!, b.s[i + 1]!,
          b.birth, b.grow, i / (n - 1), (i + 1) / (n - 1),
          r, g, bl, b.width,
          b.limb ? 0.62 : 0.86, 0,
        );
      }
      if (b.dot > 0) {
        dot.push(
          b.pts[3 * n - 3]!, b.pts[3 * n - 2]!, b.pts[3 * n - 1]!, b.s[n - 1]!,
          b.birth, b.grow, b.dot, b.hollow ? 1 : 0,
          r, g, bl,
        );
      }
    }
    this.twigs = seg.length / 18;
    this.dots = dot.length / 11;
    const { gl } = this;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buf.twigs!);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(seg), gl.DYNAMIC_DRAW);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buf.dots!);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(dot), gl.DYNAMIC_DRAW);
  }

  private project(x: number, y: number, z: number): [number, number] {
    const w = 1 - z * 0.16;
    return [
      this.now.x * this.cssW + (x * this.now.unit) / w,
      this.now.y * this.cssH - (y * this.now.unit) / w,
    ];
  }

  private draw(): void {
    const { gl, now, cssW, cssH } = this;
    const H = this.canvas.height;
    gl.viewport(0, 0, this.canvas.width, H);
    gl.clearColor(0, 0, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    const view = [(now.unit * 2) / cssW, (now.unit * 2) / cssH, now.x * 2 - 1, 1 - now.y * 2] as const;
    const px = 2 / H;
    const ages = this.beats.map((b) => this.time - b);
    const motion = this.calm ? 0 : 1;

    const common = (p: Program, show: number): void => {
      gl.useProgram(p.id);
      gl.uniform4f(p.u.uView!, ...view);
      gl.uniform1f(p.u.uShow!, show);
      gl.uniform1f(p.u.uTime!, this.time);
      gl.uniform1f(p.u.uAir!, this.air);
      gl.uniform1f(p.u.uPx!, px);
      gl.uniform1f(p.u.uAspect!, cssW / cssH);
      gl.uniform1f(p.u.uUnit!, now.unit * this.dpr);
      gl.uniform1f(p.u.uTrust!, this.trust);
      gl.uniform3f(p.u.uBeats!, ages[0]!, ages[1]!, ages[2]!);
    };

    const f = this.face;
    const seen = f?.points ? this.show : 0;

    // Backdrop.
    gl.blendFunc(gl.ONE, gl.ONE);
    common(this.prog.back, this.show * (f ? 1 : 0));
    gl.uniform1f(this.prog.back.u.uHasVideo!, this.hasVideo ? 1 : 0);
    gl.uniform1f(this.prog.back.u.uTilt!, this.anglesSlow[2]!);
    if (f && this.centre) {
      const k = 1 / this.tall;
      const m = f.mirror ? -1 : 1;
      gl.uniform4f(
        this.prog.back.u.uFrame!,
        m / (k * f.w),
        -1 / (k * f.h),
        this.centre[0] / f.w,
        this.centre[1] / f.h,
      );
    }
    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    gl.bindVertexArray(this.vao.back);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    // Tree behind the face, so branches seem to rise from the skull.
    const drawTree = (): void => {
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      const fast = mat3(this.angles[0]!, this.angles[1]!, this.angles[2]!);
      const slow = mat3(this.anglesSlow[0]!, this.anglesSlow[1]!, this.anglesSlow[2]!);
      for (const [name, n] of [
        ['twig', this.twigs],
        ['dot', this.dots],
      ] as const) {
        if (!n) continue;
        const p = this.prog[name];
        common(p, this.treeShow);
        gl.uniformMatrix3fv(p.u.uFast!, false, fast);
        gl.uniformMatrix3fv(p.u.uSlow!, false, slow);
        gl.uniform2f(p.u.uLean!, ...this.lean);
        gl.uniform2f(p.u.uLeanSlow!, ...this.leanSlow);
        gl.bindVertexArray(this.vao[name]);
        gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, n);
      }
    };
    drawTree();

    if (seen > 0.01) {
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      const p = this.prog.face;
      common(p, seen);
      gl.uniform1f(p.u.uHasVideo!, this.hasVideo ? 1 : 0);
      const q = this.stagePts;
      const iris = [468, 473].flatMap((i) => [
        q[3 * i]!,
        q[3 * i + 1]!,
        Math.hypot(q[3 * i]! - q[3 * i + 3]!, q[3 * i + 1]! - q[3 * i + 4]!),
      ]);
      gl.uniform3fv(p.u['uIris[0]']!, iris);
      gl.bindVertexArray(this.vao.face);
      // Depth matters only here: on a turned head the nose must hide the far cheek.
      gl.enable(gl.DEPTH_TEST);
      gl.clear(gl.DEPTH_BUFFER_BIT);
      let at = 0;
      for (let k = 0; k < 3; k++) {
        const n = this.partCount[k]!;
        gl.uniform1i(p.u.uPart!, k);
        gl.drawElements(gl.TRIANGLES, n, gl.UNSIGNED_SHORT, 2 * at);
        at += n;
      }
      gl.disable(gl.DEPTH_TEST);
      this.drawMarks(seen, ages[0]!, motion);
    }
    gl.bindVertexArray(null);
  }

  private drawMarks(show: number, sinceBeat: number, motion: number): void {
    const { gl } = this;
    const s = this.stagePts;
    const rows: number[] = [];
    const [r, g, b] = rgb(INK.pulse);
    // One ring over the middle of each patch of skin the pulse is read from.
    for (const patch of PATCHES) {
      const mid = [0, 1, 2].map((d) => patch.reduce((sum, i) => sum + s[3 * i + d]!, 0) / patch.length);
      rows.push(mid[0]!, mid[1]!, mid[2]!, 0.02, r, g, b, 1);
    }
    const p = this.prog.mark;
    gl.useProgram(p.id);
    gl.uniform4f(p.u.uView!, (this.now.unit * 2) / this.cssW, (this.now.unit * 2) / this.cssH, this.now.x * 2 - 1, 1 - this.now.y * 2);
    gl.uniform1f(p.u.uPx!, 2 / this.canvas.height);
    gl.uniform1f(p.u.uAspect!, this.cssW / this.cssH);
    gl.uniform1f(p.u.uUnit!, this.now.unit * this.dpr);
    gl.uniform1f(p.u.uShow!, show);
    gl.uniform1f(p.u.uTime!, this.time);
    gl.uniform1f(p.u.uKick!, this.trust * Math.exp(-sinceBeat / 0.24) * (0.4 + 0.6 * motion));
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buf.marks!);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(rows), gl.DYNAMIC_DRAW);
    gl.bindVertexArray(this.vao.mark);
    gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, rows.length / 8);
  }

  // ---- plumbing ----

  private program(vs: string, fs: string): Program {
    const { gl } = this;
    const id = gl.createProgram();
    for (const [type, src] of [
      [gl.VERTEX_SHADER, vs],
      [gl.FRAGMENT_SHADER, fs],
    ] as const) {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
        throw new Error(`Shader: ${gl.getShaderInfoLog(s) ?? 'unknown error'}`);
      }
      gl.attachShader(id, s);
    }
    gl.linkProgram(id);
    if (!gl.getProgramParameter(id, gl.LINK_STATUS)) {
      throw new Error(`Program: ${gl.getProgramInfoLog(id) ?? 'unknown error'}`);
    }
    const u: Program['u'] = {};
    const n = gl.getProgramParameter(id, gl.ACTIVE_UNIFORMS) as number;
    for (let i = 0; i < n; i++) {
      const name = gl.getActiveUniform(id, i)!.name;
      u[name] = gl.getUniformLocation(id, name);
    }
    // Uniforms a program does not use resolve to null, which WebGL ignores.
    return { id, u: new Proxy(u, { get: (o, k: string) => o[k] ?? null }) };
  }

  private attrib(name: string, loc: number, size: number, data: Float32Array | null, usage: number): void {
    const { gl } = this;
    const b = gl.createBuffer();
    this.buf[name] = b;
    gl.bindBuffer(gl.ARRAY_BUFFER, b);
    gl.bufferData(gl.ARRAY_BUFFER, data ?? new Float32Array(size * FINE.count), usage);
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, size, gl.FLOAT, false, 0, 0);
  }

  private instanced(vao: 'twig' | 'dot' | 'mark', name: string, sizes: readonly number[]): void {
    const { gl } = this;
    gl.bindVertexArray(this.vao[vao]);
    this.buf[name] = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buf[name]!);
    const stride = 4 * sizes.reduce((a, b) => a + b, 0);
    let at = 0;
    sizes.forEach((n, i) => {
      gl.enableVertexAttribArray(i);
      gl.vertexAttribPointer(i, n, gl.FLOAT, false, stride, at);
      gl.vertexAttribDivisor(i, 1);
      at += 4 * n;
    });
  }
}
