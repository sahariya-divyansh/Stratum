import { rng } from '../src/engine/dsp.ts';
import { ROOMS, SimPerson, drawTraits, type Room, type Traits } from '../src/sim/person.ts';
import { BROWS, LIFE_SIZE, LIPS, POINTS_OUT, REST, TRIANGLES, VERTS, pose } from '../src/stage/puppet.ts';

/**
 * A stand-in webcam. Draws a plain but realistic face on a canvas, moved by a simulated person whose
 * pulse, blinks and speech are known, and offers it as a video stream. Google's face model then has
 * to find and follow it like any other face.
 */
const VS = `#version 300 es
layout(location=0) in vec3 p; layout(location=1) in vec3 n; layout(location=2) in vec4 c; out vec3 vn; out vec4 vc; out vec2 vp;
void main(){ vn=n; vc=c; vp=p.xy; gl_Position=vec4(p.x*2.0-1.0, 1.0-p.y*2.0, p.z*0.8, 1.0); }`;
const FS = `#version 300 es
precision highp float; in vec3 vn; in vec4 vc; in vec2 vp; out vec4 o; uniform float seed;
float h(vec2 p){ return fract(sin(dot(p, vec2(12.9898,78.233))+seed)*43758.5453); }
void main(){ vec3 n=normalize(vn); float l = vc.a < 0.5 ? 1.0 : 0.80 + 0.26*dot(n, normalize(vec3(-0.35,0.5,0.8)));
 vec3 c = vc.rgb*l; c += (h(gl_FragCoord.xy)-0.5)*vec3(3.2/255.0); o=vec4(c,1.0); }`;

const at = (i: number) => [REST[3 * i]!, REST[3 * i + 1]!, REST[3 * i + 2]!] as const;
const near = (i: number, j: number, r: number): number => {
  const [x, y, z] = at(i);
  const [a, b, c] = at(j);
  return Math.exp(-((x - a) ** 2 + (y - b) ** 2 + (z - c) ** 2) / (2 * r * r));
};

export interface FakeCamera {
  who: SimPerson;
  stream: MediaStream;
  /** Seconds between the simulated clock and performance.now(). */
  offset: number;
  log: { t: number; hr: number; breath: number; speaking: boolean; yaw: number }[];
}

export function fakeCamera(seed = 3, room: Partial<Room> = {}, change?: (t: Traits) => void, mouth = LIFE_SIZE): FakeCamera {
  const W = 640;
  const H = 480;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const gl = canvas.getContext('webgl2', { preserveDrawingBuffer: true, antialias: true })!;
  const prog = gl.createProgram();
  for (const [t, src] of [[gl.VERTEX_SHADER, VS], [gl.FRAGMENT_SHADER, FS]] as const) {
    const s = gl.createShader(t)!;
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)!);
    gl.attachShader(prog, s);
  }
  gl.linkProgram(prog);
  const uSeed = gl.getUniformLocation(prog, 'seed');
  const r = rng(seed);
  const traits = drawTraits(r);
  traits.tone = 0.25;
  change?.(traits);
  const who = new SimPerson(traits, { ...ROOMS.good, noise: 0, chroma: 0.0008, size: 215, ...room }, r);

  const lips = new Set(LIPS);
  const paint = Array.from({ length: VERTS }, (_, i) => {
    let brow = 0;
    for (const b of BROWS) brow = Math.max(brow, near(i, b, 0.42));
    const [x, y] = at(i);
    return { brow, lip: lips.has(i) ? 1 : 0, nostril: Math.max(near(i, 97, 0.3), near(i, 326, 0.3)), side: x, top: y };
  });
  const lid = new Set([246, 161, 160, 159, 158, 157, 173, 7, 163, 144, 145, 153, 154, 155, 33, 133, 466, 388, 387, 386, 385, 384, 398, 249, 390, 373, 374, 380, 381, 382, 263, 362]);
  const mouth = new Set([78, 191, 80, 81, 82, 13, 312, 311, 310, 415, 308, 324, 318, 402, 317, 14, 87, 178, 88, 95]);

  const buf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  for (const [loc, n, off] of [[0, 3, 0], [1, 3, 12], [2, 4, 24]] as const) {
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, n, gl.FLOAT, false, 40, off);
  }
  gl.enable(gl.DEPTH_TEST);

  const pts = new Float32Array(POINTS_OUT);
  const out: FakeCamera = { who, stream: canvas.captureStream(30), offset: performance.now() / 1000, log: [] };
  const ink = (c: ArrayLike<number>, k = 1): [number, number, number] => [(c[0]! * k) / 255, (c[1]! * k) / 255, (c[2]! * k) / 255];

  const draw = (): void => {
    requestAnimationFrame(draw);
    const now = performance.now() / 1000 - out.offset;
    let s = null;
    while (who.t < now) s = who.step();
    if (!s) return;
    out.log.push({ t: who.t + out.offset, hr: who.truth.hr, breath: who.truth.breath, speaking: who.truth.speaking, yaw: s.yaw });
    pose(s, pts, { w: W, h: H, cx: 0.5, cy: 0.42 }, mouth);
    const v: number[] = [];
    const push = (x: number, y: number, z: number, n: readonly number[], c: readonly number[], lit = 1): void => {
      v.push(x, y, z, n[0]!, n[1]!, n[2]!, c[0]!, c[1]!, c[2]!, lit);
    };
    const fan = (cx: number, cy: number, z: number, rx: number, ry: number, c: readonly number[], lit = 0, seg = 28): void => {
      for (let i = 0; i < seg; i++) {
        const a = (i / seg) * 2 * Math.PI;
        const b = ((i + 1) / seg) * 2 * Math.PI;
        push(cx, cy, z, [0, 0, 1], c, lit);
        push(cx + (rx * Math.cos(a)) / W, cy + (ry * Math.sin(a)) / H, z, [Math.cos(a), -Math.sin(a), 0.4], c, lit);
        push(cx + (rx * Math.cos(b)) / W, cy + (ry * Math.sin(b)) / H, z, [Math.cos(b), -Math.sin(b), 0.4], c, lit);
      }
    };
    const rgb = s.rgb;
    const brow = ink([rgb[3]!, rgb[4]!, rgb[5]!]);
    const glabella = ink([rgb[0]!, rgb[1]!, rgb[2]!]);
    const cl = ink([rgb[6]!, rgb[7]!, rgb[8]!]);
    const cr = ink([rgb[9]!, rgb[10]!, rgb[11]!]);
    // Shirt: striped, so there is something to follow as the chest rises.
    const tall = 17.66 * (s.size / 15.32);
    const lift = (Number.isFinite(s.chest) ? s.chest : 0) * tall;
    for (let i = 0; i < 26; i++) {
      const y0 = 0.8 + i * 0.014 - lift / H;
      const c = i % 2 ? [0.32, 0.38, 0.5] : [0.24, 0.29, 0.4];
      const w = Math.min(0.44, 0.13 + 0.055 * Math.sqrt(i * 3));
      const w2 = Math.min(0.44, 0.13 + 0.055 * Math.sqrt((i + 1) * 3));
      const q = [[0.5 - w, y0], [0.5 + w, y0], [0.5 - w2, y0 + 0.0142], [0.5 + w2, y0 + 0.0142]] as const;
      for (const k of [0, 1, 2, 2, 1, 3]) push(q[k]![0], q[k]![1], 0.6, [0, 0, 1], c, 0);
    }
    const nose = [pts[3 * 168]!, pts[3 * 168 + 1]!] as const;
    fan(nose[0], nose[1] + 0.33, 0.5, 48, 78, brow.map((x) => x * 0.72), 0); // neck
    fan(nose[0], nose[1] - 0.05, 0.4, 118, 146, [0.09, 0.07, 0.06], 0); // hair
    fan(pts[3 * 234]! - 0.012, pts[3 * 234 + 1]! + 0.02, 0.35, 11, 27, brow.map((x) => x * 0.8), 0);
    fan(pts[3 * 454]! + 0.012, pts[3 * 454 + 1]! + 0.02, 0.35, 11, 27, brow.map((x) => x * 0.8), 0);
    // Eyeballs sit just behind the lids.
    for (const [c, a, b] of [[468, 33, 133], [473, 263, 362]] as const) {
      const x = (pts[3 * a]! + pts[3 * b]!) / 2;
      const y = (pts[3 * a + 1]! + pts[3 * b + 1]!) / 2;
      const w = Math.abs(pts[3 * a]! - pts[3 * b]!) * W;
      const z = pts[3 * a + 2]! + 0.05;
      fan(x, y, z, w * 0.56, w * 0.36, [0.9, 0.89, 0.87], 0);
      fan(pts[3 * c]!, pts[3 * c + 1]!, z - 0.01, w * 0.23, w * 0.23, [0.2, 0.12, 0.07], 0);
      fan(pts[3 * c]!, pts[3 * c + 1]!, z - 0.015, w * 0.1, w * 0.1, [0.02, 0.02, 0.02], 0);
      fan(pts[3 * c]! - 0.003, pts[3 * c + 1]! - 0.004, z - 0.02, w * 0.035, w * 0.035, [1, 1, 1], 0);
    }
    const N = new Float32Array(3 * VERTS);
    for (let i = 0; i < TRIANGLES.length; i += 3) {
      const [a, b, c] = [3 * TRIANGLES[i]!, 3 * TRIANGLES[i + 1]!, 3 * TRIANGLES[i + 2]!];
      const X = (k: number): number => pts[k]! * W;
      const Y = (k: number): number => -pts[k + 1]! * H;
      const Z = (k: number): number => -pts[k + 2]! * W;
      const u = [X(b) - X(a), Y(b) - Y(a), Z(b) - Z(a)] as const;
      const w = [X(c) - X(a), Y(c) - Y(a), Z(c) - Z(a)] as const;
      const n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]] as const;
      for (const k of [a, b, c]) for (let d = 0; d < 3; d++) N[k + d]! += n[d]!;
    }
    for (let i = 0; i < TRIANGLES.length; i += 3) {
      const t = [TRIANGLES[i]!, TRIANGLES[i + 1]!, TRIANGLES[i + 2]!];
      if (t.every((k) => lid.has(k))) continue; // the eye openings stay open
      const hole = t.every((k) => mouth.has(k));
      for (const k of t) {
        const p = paint[k]!;
        const up = Math.max(0, Math.min(1, (p.top - 3) / 2.2));
        const mid = Math.exp(-((p.side / 1.6) ** 2));
        const side = p.side > 0 ? cl : cr;
        let c = [0, 1, 2].map((d) => side[d]! * (1 - up) + up * (glabella[d]! * mid + brow[d]! * (1 - mid)));
        const tint = (to: readonly number[], a: number): void => {
          c = c.map((x, d) => x * (1 - a) + to[d]! * a);
        };
        tint([0.16, 0.1, 0.08], 0.85 * p.brow);
        tint([c[0]! * 0.86, c[1]! * 0.52, c[2]! * 0.52], 0.9 * p.lip);
        tint([0.12, 0.06, 0.05], 0.8 * p.nostril);
        if (hole) c = [0.13, 0.05, 0.05];
        push(pts[3 * k]!, pts[3 * k + 1]!, pts[3 * k + 2]!, [N[3 * k]!, N[3 * k + 1]!, N[3 * k + 2]!], c, hole ? 0 : 1);
      }
    }
    gl.viewport(0, 0, W, H);
    gl.clearColor(0.62, 0.6, 0.56, 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.useProgram(prog);
    gl.uniform1f(uSeed, now % 10);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(v), gl.DYNAMIC_DRAW);
    gl.drawArrays(gl.TRIANGLES, 0, v.length / 10);
  };
  requestAnimationFrame(draw);
  Object.assign(out, { canvas });
  return out;
}

// Browser tests load this file as a plain script, so leave a handle where they can find it.
Object.assign(globalThis, { fakeCamera });
