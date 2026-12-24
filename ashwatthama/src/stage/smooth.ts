/**
 * Loop subdivision, worked out once as a table. Google's face mesh has only 468 points, which makes
 * contour lines look like polygons. Every fine vertex is a fixed blend of a few coarse ones, so the
 * dense face can follow the live one with a handful of multiplications per vertex.
 */
export interface Fine {
  count: number;
  tris: Uint16Array;
  /** Which coarse triangle each fine triangle came from. */
  parent: Uint16Array;
  /** Blend table: vertex v uses entries start[v] to start[v + 1]. */
  start: Uint32Array;
  from: Uint16Array;
  weight: Float32Array;
}

type Blend = Map<number, number>;

function once(tris: readonly number[], n: number, soften: number) {
  const edge = new Map<string, { a: number; b: number; opp: number[]; id: number }>();
  const key = (a: number, b: number): string => (a < b ? `${a},${b}` : `${b},${a}`);
  let next = n;
  for (let i = 0; i < tris.length; i += 3) {
    for (let k = 0; k < 3; k++) {
      const a = tris[i + k]!;
      const b = tris[i + ((k + 1) % 3)]!;
      const c = tris[i + ((k + 2) % 3)]!;
      const e = edge.get(key(a, b));
      if (e) e.opp.push(c);
      else edge.set(key(a, b), { a, b, opp: [c], id: next++ });
    }
  }
  const ring = Array.from({ length: n }, () => new Set<number>());
  const rim = Array.from({ length: n }, () => [] as number[]);
  for (const e of edge.values()) {
    ring[e.a]!.add(e.b);
    ring[e.b]!.add(e.a);
    if (e.opp.length === 1) {
      rim[e.a]!.push(e.b);
      rim[e.b]!.push(e.a);
    }
  }
  const blend: Blend[] = Array.from({ length: next }, () => new Map());
  for (let v = 0; v < n; v++) {
    const m = blend[v]!;
    if (rim[v]!.length === 2) {
      m.set(v, 1 - soften / 4);
      for (const w of rim[v]!) m.set(w, soften / 8);
    } else {
      const k = ring[v]!.size;
      const beta = (soften * (k === 3 ? 3 / 16 : 3 / (8 * k)));
      m.set(v, 1 - k * beta);
      for (const w of ring[v]!) m.set(w, beta);
    }
  }
  for (const e of edge.values()) {
    const m = blend[e.id]!;
    if (e.opp.length === 2) {
      m.set(e.a, 3 / 8);
      m.set(e.b, 3 / 8);
      for (const o of e.opp) m.set(o, (m.get(o) ?? 0) + 1 / 8);
    } else {
      m.set(e.a, 1 / 2);
      m.set(e.b, 1 / 2);
    }
  }
  const out: number[] = [];
  const parent: number[] = [];
  for (let i = 0; i < tris.length; i += 3) {
    const [a, b, c] = [tris[i]!, tris[i + 1]!, tris[i + 2]!];
    const ab = edge.get(key(a, b))!.id;
    const bc = edge.get(key(b, c))!.id;
    const ca = edge.get(key(c, a))!.id;
    out.push(a, ab, ca, ab, b, bc, ca, bc, c, ab, bc, ca);
    for (let k = 0; k < 4; k++) parent.push(i / 3);
  }
  return { tris: out, parent, blend, n: next };
}

export function subdivide(coarse: ArrayLike<number>, verts: number, levels: number): Fine {
  let tris = Array.from(coarse);
  let parent = Array.from({ length: tris.length / 3 }, (_, i) => i);
  let table: Blend[] = Array.from({ length: verts }, (_, v) => new Map([[v, 1]]));
  let n = verts;
  for (let l = 0; l < levels; l++) {
    // Soften old points only a little, so eyelids and lips keep their shape.
    const s = once(tris, n, 0.35);
    table = s.blend.map((m) => {
      const t: Blend = new Map();
      for (const [v, w] of m) for (const [u, q] of table[v]!) t.set(u, (t.get(u) ?? 0) + w * q);
      return t;
    });
    parent = s.parent.map((i) => parent[i]!);
    tris = s.tris;
    n = s.n;
  }
  const start = new Uint32Array(n + 1);
  const from: number[] = [];
  const weight: number[] = [];
  table.forEach((m, v) => {
    for (const [u, w] of m) {
      if (w > 1e-4) {
        from.push(u);
        weight.push(w);
      }
    }
    start[v + 1] = from.length;
  });
  return {
    count: n,
    tris: new Uint16Array(tris),
    parent: new Uint16Array(parent),
    start,
    from: new Uint16Array(from),
    weight: new Float32Array(weight),
  };
}

/** Applies the blend table to coarse data with `size` numbers per vertex. */
export function refine(f: Fine, coarse: ArrayLike<number>, size: number, out: Float32Array): Float32Array {
  for (let v = 0; v < f.count; v++) {
    for (let c = 0; c < size; c++) {
      let s = 0;
      for (let k = f.start[v]!; k < f.start[v + 1]!; k++) {
        s += f.weight[k]! * coarse[size * f.from[k]! + c]!;
      }
      out[size * v + c] = s;
    }
  }
  return out;
}
