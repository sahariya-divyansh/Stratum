import { afterEach, describe, expect, it, vi } from 'vitest';
import { ChestFollower, STRIP, geometry, polygonColour, poseFrom } from '../src/camera/measure-face.ts';
import { REFERENCES, reference } from '../src/data/references.ts';
import { TOPICS } from '../src/data/research.ts';
import { CUES, HIDDEN_CUES } from '../src/engine/evidence.ts';
import { EngineHost } from '../src/engine/host.ts';
import { Recorder } from '../src/engine/recorder.ts';
import { readLine } from '../src/sensors/finger.ts';
import { readHeartPacket } from '../src/sensors/heart-strap.ts';
import { ROOMS, SimPerson, drawTraits } from '../src/sim/person.ts';
import { rng } from '../src/engine/dsp.ts';
import { POINTS_OUT, TRIANGLES, VERTS, pose } from '../src/stage/puppet.ts';
import { refine, subdivide } from '../src/stage/smooth.ts';
import { Tree } from '../src/stage/tree.ts';

const person = (seed: number): SimPerson => {
  const r = rng(seed);
  return new SimPerson(drawTraits(r), ROOMS.good, r);
};

afterEach(() => vi.restoreAllMocks());

describe('a whole sitting', () => {
  it('finishes an answer when the person looks away or the recording ends', () => {
    let wall = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => wall);
    for (const cut of [0.8, -0.6]) {
      const host = new EngineHost();
      const who = person(12);
      while (who.t < 20) host.push(who.step());
      host.ask('known', 'cut short');
      const plan = who.ask({ lie: false, touchy: 0 });
      // Frames stop just after the answer, or in the middle of it.
      while (who.t < plan.end + cut) host.push(who.step());
      wall += 500;
      expect(host.watch()).toMatchObject({ lost: false });
      wall += 3000;
      expect(host.watch()).toMatchObject({ phase: 'done', lost: true });
      const { moment } = host.finishAnswer();
      expect(moment.end).toBeGreaterThan(moment.start);
      expect(Math.abs(moment.end - plan.end)).toBeLessThan(1);
    }
  });
  it('finds answers by itself and reads real questions against known ones', () => {
    const host = new EngineHost();
    const who = person(5);
    const run = (s: number): void => {
      for (const end = who.t + s; who.t < end; ) host.push(who.step());
    };
    run(20);
    for (const kind of ['known', 'known', 'known', 'topic'] as const) {
      host.ask(kind, kind);
      const plan = who.ask({ lie: kind === 'topic', touchy: 0.3 });
      run(plan.end - who.t + 7);
      expect(host.watch()!.phase).toBe('done');
      const a = host.finishAnswer();
      // Lips part before the voice starts and close after it stops, so this is as close as lips get.
      expect(Math.abs(a.moment.start - plan.lips[0]!.a)).toBeLessThan(0.3);
      expect(Math.abs(a.moment.end - plan.lips.at(-1)!.b)).toBeLessThan(0.4);
      if (kind === 'topic') expect(a.together!.blocked).toBeNull();
      else expect(a.together).toBeNull();
    }
    expect(host.readLive(-1).face).toBe(true);
  });
  it('shows the right pulse, or says it is unsure', () => {
    let sure = 0;
    let wrong = 0;
    for (let seed = 1; seed <= 14; seed++) {
      const host = new EngineHost();
      const who = person(seed);
      let read = 0;
      while (who.t < 45) {
        host.push(who.step());
        if (who.t - read > 0.5) {
          read = who.t;
          host.readLive(-1);
        }
      }
      const live = host.readLive(-1);
      if (live.pulseRel <= 0.3) continue;
      sure++;
      if (Math.abs(live.bpm - who.truth.hr) > 8) wrong++;
    }
    expect(sure).toBeGreaterThan(6);
    expect(wrong).toBeLessThan(2);
    // Ten minutes of pretend video, which takes a slow computer more than the usual five seconds.
  }, 40_000);
  it('can be ended by hand when lips barely move', () => {
    const host = new EngineHost();
    const who = person(6);
    for (let i = 0; i < 700; i++) host.push(who.step());
    host.ask('known', 'silent');
    for (let i = 0; i < 90; i++) host.push(who.step());
    host.closeAnswer();
    for (let i = 0; i < 150; i++) host.push(who.step());
    expect(host.watch()!.phase).toBe('done');
    const { moment, features } = host.finishAnswer();
    expect(moment.end).toBeGreaterThan(20);
    // Nobody was seen talking, so there is no timing to use as evidence.
    expect(features.delay).toBeUndefined();
    expect(features.length).toBeUndefined();
    expect(features.blinkDuring).toBeDefined();
  });
  it('ignores frames without a face and frames out of order', () => {
    const rec = new Recorder();
    const s = person(7).step();
    rec.push(s);
    rec.push({ ...s, t: s.t - 1 });
    rec.push({ ...s, t: s.t + 1, ok: false });
    expect(rec.n).toBe(1);
    expect(rec.missed).toBe(1);
  });
});

describe('timing an answer', () => {
  /** Runs one question past a person and returns what the engine made of it. */
  const ask = (seed: number, o: { surprise?: boolean; voice?: boolean } = {}) => {
    const host = new EngineHost();
    const who = person(seed);
    const run = (s: number): void => {
      for (const end = who.t + s; who.t < end; ) {
        host.push(who.step());
        if (o.voice) host.extra('voice', who.t, who.voice());
      }
    };
    run(20);
    host.ask('known', 'q', o.surprise);
    const plan = who.ask({ lie: false, touchy: 0, surprise: o.surprise ?? false });
    run(plan.end - who.t + 7);
    host.watch();
    return { plan, answer: host.finishAnswer() };
  };
  it('keeps surprise questions apart from ordinary ones', () => {
    const plain = ask(21).answer.features;
    const sudden = ask(21, { surprise: true }).answer.features;
    expect(plain.delay).toBeDefined();
    expect(plain.surprise).toBeUndefined();
    expect(sudden.surprise).toBeDefined();
    expect(sudden.delay).toBeUndefined();
  });
  it('times by ear when there is a microphone, and only then counts pauses', () => {
    let measured = 0;
    for (let seed = 30; seed < 42; seed++) {
      const { plan, answer } = ask(seed, { voice: true });
      expect(Math.abs(answer.moment.start - plan.start)).toBeLessThan(0.12);
      expect(Math.abs(answer.moment.end - plan.end)).toBeLessThan(0.12);
      const long = plan.end - plan.start;
      const quiet = 1 - plan.talk.reduce((a, s) => a + s.b - s.a, 0) / long;
      if (long < 2) continue;
      measured++;
      expect(Math.abs(answer.features.pauses!.x - quiet)).toBeLessThan(0.12);
    }
    expect(measured).toBeGreaterThan(5);
    expect(ask(30).answer.features.pauses).toBeUndefined();
  });
  it('goes back to the lips when the microphone hears nothing', () => {
    const host = new EngineHost();
    const who = person(8);
    const run = (s: number): void => {
      for (const end = who.t + s; who.t < end; ) {
        host.push(who.step());
        host.extra('voice', who.t, -90);
      }
    };
    run(20);
    host.ask('known', 'muted');
    const plan = who.ask({ lie: false, touchy: 0 });
    run(plan.end - who.t + 7);
    expect(host.watch()!.phase).toBe('done');
    expect(host.finishAnswer().features.pauses).toBeUndefined();
  });
});

describe('measuring a face', () => {
  it('averages colour inside a shape and skips glare', () => {
    const w = 20;
    const data = new Uint8ClampedArray(4 * w * w).fill(255);
    for (let y = 5; y < 15; y++) for (let x = 5; x < 15; x++) data.set([180, 120, 90, 255], 4 * (y * w + x));
    const c = polygonColour({ data, x: 0, y: 0, width: w, height: w }, [[2, 2], [17, 2], [17, 17], [2, 17]]);
    expect(c.r).toBe(180);
    expect(c.n).toBe(100);
    expect(c.clipped).toBeGreaterThan(50);
  });
  it('recovers head angles', () => {
    const y = 0.35;
    const turn = [Math.cos(y), 0, -Math.sin(y), 0, 0, 1, 0, 0, Math.sin(y), 0, Math.cos(y), 0, 0, 0, 0, 1];
    expect(poseFrom(turn).yaw).toBeCloseTo((y * 180) / Math.PI);
    expect(poseFrom(turn).pitch).toBeCloseTo(0);
  });
  it('sees the simulated face open its mouth and shut its eyes', () => {
    const s = person(8).step();
    const shape = (over: object) => {
      const p = new Float32Array(POINTS_OUT);
      pose({ ...s, yaw: 0, pitch: 0, roll: 0, ...over }, p);
      return geometry(p, {}, { yaw: 0, pitch: 0, roll: 0 }, 640, 480);
    };
    expect(shape({ lip: 0.08 }).lip).toBeGreaterThan(shape({ lip: 0.003 }).lip + 0.04);
    expect(shape({ shut: 0.93, open: 0.03 }).open).toBeLessThan(0.4 * shape({ shut: 0.08, open: 0.3 }).open);
  });
  it('follows a chest moving by less than a pixel', () => {
    const p = new Float32Array(POINTS_OUT);
    p.set([0.5, 0.2, 0], 30);
    p.set([0.5, 0.6, 0], 456);
    const f = new ChestFollower();
    expect(f.place(p, 640, 480)).not.toBeNull();
    const strip = (shift: number): Uint8ClampedArray => {
      const px = new Uint8ClampedArray(4 * STRIP.w * STRIP.h);
      for (let y = 0; y < STRIP.h; y++) for (let x = 0; x < STRIP.w; x++) px.fill(128 + 90 * Math.sin((y + shift) / 4), 4 * (y * STRIP.w + x), 4 * (y * STRIP.w + x) + 4);
      return px;
    };
    f.update(strip(0), 192);
    const up = f.update(strip(0.5), 192);
    const back = f.update(strip(0), 192);
    expect(up).toBeGreaterThan(0);
    expect(Math.abs(back)).toBeLessThan(0.15 * up);
  });
});

describe('sensors', () => {
  it('decodes heart-rate packets with and without beat gaps', () => {
    expect(readHeartPacket(new DataView(new Uint8Array([0x00, 72]).buffer))).toEqual({ bpm: 72, gaps: [] });
    const wide = readHeartPacket(new DataView(new Uint8Array([0x19, 0x50, 0x00, 0x09, 0x00, 0x00, 0x04, 0x00, 0x02]).buffer));
    expect(wide).toEqual({ bpm: 80, gaps: [1, 0.5] });
  });
  it('reads numbers however the board prints them', () => {
    expect(['4.21', 'sweat:512', '{"sweat":3.5}', '-1.5 uS', 'hello', ''].map(readLine)).toEqual([4.21, 512, 3.5, -1.5, null, null]);
  });
});

describe('drawing', () => {
  it('smooths the face without moving it', () => {
    const f = subdivide(TRIANGLES, VERTS, 1);
    expect(f.tris).toHaveLength(4 * TRIANGLES.length);
    const ones = refine(f, new Float32Array(VERTS).fill(1), 1, new Float32Array(f.count));
    for (const v of ones) expect(v).toBeCloseTo(1, 2);
  });
  it('grows twigs away from the face and never past the limit', () => {
    const tree = new Tree(rng(1), 200);
    tree.plant(0, ['pulse', 'eyes']);
    for (let i = 0; i < 400; i++) tree.sprout(i % 2 ? 'pulse' : 'eyes', 0.6, 1);
    expect(tree.branches.length).toBeLessThanOrEqual(200);
    for (const b of tree.branches) expect(Math.hypot(b.pts[0]!, b.pts[1]!)).toBeGreaterThan(0.38);
    expect(tree.sprout('head', 1, 0)).toBeNull();
  });
});

describe('what it claims', () => {
  it('has a real source behind every citation', () => {
    for (const t of TOPICS) for (const p of t.body) for (const m of p.matchAll(/\[([a-z0-9]+)\]/gi)) reference(m[1]!);
    for (const c of [...CUES, ...HIDDEN_CUES]) {
      expect(c.refs.length).toBeGreaterThan(0);
      c.refs.forEach(reference);
    }
    for (const r of REFERENCES) expect(r.url).toMatch(/^https?:\/\//);
    expect(new Set(REFERENCES.map((r) => r.id)).size).toBe(REFERENCES.length);
  });
});
