import { clamp, gauss, mean, rng, shuffle } from '../engine/dsp.ts';
import { CUES, type CueId } from '../engine/evidence.ts';
import { learnNorms, type Features, type Norms } from '../engine/features.ts';
import { buildBaseline, readAnswers, type Baseline } from '../engine/fusion.ts';
import { learnEffects } from '../engine/personal.ts';
import { analysePulse } from '../engine/pulse.ts';
import { drawRoom, type Room, type RoomKind, type Traits } from './person.ts';
import { referenceHeartRate } from './reference.ts';
import { askOne, hidden, interview, practice, sit, sitAgain, wait, type Feeds } from './session.ts';

/**
 * Every experiment is a function of a seed that returns one plain row, so runs can be split across
 * processors and repeated exactly. All of them drive the same engine code the app ships.
 */
export interface Job {
  name: string;
  /** People simulated. */
  n: number;
  run(seed: number, i: number): unknown;
}

const CAMERA_ONLY = ['detail', 'sweat'] as const satisfies readonly CueId[];

export interface TopicRow {
  lie: boolean;
  p: number;
  verdict: 'truth' | 'unsure' | 'lie';
  each: number[];
}

interface Setup {
  room?: RoomKind;
  strength?: number;
  baseline?: number;
  topic?: number;
  change?: (t: Traits, i: number) => void;
  baselineTouchy?: number;
  topicTouchy?: number;
  drop?: readonly CueId[];
  feeds?: Feeds;
}

const topicJob = (name: string, n: number, o: Setup = {}): Job => ({
  name,
  n,
  run(seed, i): TopicRow {
    const room = drawRoom(o.room ?? 'typical', rng(seed + 1));
    const s = sit(seed, room, o.strength ?? 1, (t) => o.change?.(t, i));
    const lie = i % 2 === 0;
    const { reading, each } = interview(s, {
      baseline: o.baseline ?? 5,
      topic: o.topic ?? 4,
      lie,
      drop: o.drop ?? CAMERA_ONLY,
      ...(o.baselineTouchy !== undefined ? { baselineTouchy: o.baselineTouchy } : {}),
      ...(o.topicTouchy !== undefined ? { topicTouchy: o.topicTouchy } : {}),
      ...(o.feeds ? { feeds: o.feeds } : {}),
    });
    return { lie, p: reading.p, verdict: reading.verdict, each: each.map((r) => r.p) };
  },
});

export interface HiddenRow {
  hid: boolean;
  right: boolean;
  chance: number;
  p: number;
}

const hiddenJob = (
  name: string,
  n: number,
  o: { room?: RoomKind; rounds?: number; knows?: boolean; sensor?: boolean; strength?: number } = {},
): Job => ({
  name,
  n,
  run(seed): HiddenRow {
    const s = sit(seed, drawRoom(o.room ?? 'typical', rng(seed + 1)), o.strength ?? 1);
    const secret = o.knows === false ? -1 : Math.floor(s.r() * 6);
    const r = hidden(s, { items: 6, rounds: o.rounds ?? 5, secret, sensor: o.sensor ?? false, shuffles: 400 });
    return { hid: secret >= 0, right: r.best === secret, chance: r.chance, p: r.items[r.best]!.p };
  },
});

/** Practice on someone, then interview the same person on another day, with and without what was learned. */
export interface PracticeRow {
  lie: boolean;
  before: number;
  after: number;
  beforeVerdict: TopicRow['verdict'];
  afterVerdict: TopicRow['verdict'];
}

const practiceJob = (name: string, n: number, prompts: number, tauScale = 1): Job => ({
  name,
  n,
  run(seed, i): PracticeRow {
    const change = (t: Traits): void => {
      // Shrinks how much people differ, to test how far the benefit depends on that assumption.
      for (const c of CUES) t.lie[c.id] = c.d + tauScale * (t.lie[c.id] - c.d);
    };
    const s = sit(seed, drawRoom('typical', rng(seed + 1)), 1, change);
    const order = shuffle([...Array(prompts).keys()].map((k) => k < prompts / 2), s.r);
    const { effects } = learnEffects(practice(s, order));
    const lie = i % 2 === 0;
    const again = () => {
      const room: Room = drawRoom('typical', rng(seed + 2));
      return sitAgain(s.who.traits, seed + 55, room);
    };
    const opts = { baseline: 5, topic: 4, lie, drop: CAMERA_ONLY };
    const a = interview(again(), opts).reading;
    const b = interview(again(), { ...opts, effects }).reading;
    return { lie, before: a.p, after: b.p, beforeVerdict: a.verdict, afterVerdict: b.verdict };
  },
});

/** The shortcut most lie-detector apps take: compare everyone with an average person. */
let crowd: Baseline | null = null;
function averagePerson(): Baseline {
  if (crowd) return crowd;
  const known: Features[] = [];
  for (let k = 0; k < 60; k++) {
    const s = sit(900001 + 31 * k, drawRoom('typical', rng(7 * k + 3)));
    wait(s, 20);
    const norms = learnNorms(s.rec);
    // Without a personal baseline there are no personal norms either.
    known.push({
      ...askOne(s, { lie: false, touchy: 0.3 }, { ...norms, ...COMMON }),
      surprise: askOne(s, { lie: false, touchy: 0.3, surprise: true }, { ...norms, ...COMMON }).surprise!,
    });
  }
  const b = buildBaseline(known);
  for (const c of CUES) {
    const st = b[c.id];
    const v = known.map((f) => f[c.id]?.x).filter((x): x is number => x !== undefined && Number.isFinite(x));
    if (!st || v.length < 5) continue;
    const m = mean(v);
    st.m = m;
    st.s = Math.sqrt(mean(v.map((x) => clamp(x - m, -4 * c.scale, 4 * c.scale) ** 2)));
    st.n = 40;
  }
  return (crowd = b);
}
const COMMON: Partial<Norms> = {
  blinkRate: 0.33,
  burstRate: 0.08,
  brow: 0.25,
  press: 0.12,
  gazeX: 0,
  gazeY: 0,
  leak: { brow: [0, 0], press: [0, 0] },
};

const nobodyJob = (name: string, n: number): Job => ({
  name,
  n,
  run(seed, i): TopicRow {
    const base = averagePerson();
    const s = sit(seed, drawRoom('typical', rng(seed + 1)));
    const lie = i % 2 === 0;
    wait(s, 20);
    const norms = { ...learnNorms(s.rec), ...COMMON };
    const f = Array.from({ length: 4 }, (_, k) => {
      const x = askOne(s, { lie, touchy: 0.8, surprise: k % 2 === 1 }, norms);
      delete x.detail;
      return x;
    });
    const r = readAnswers(f, base);
    return { lie, p: r.p, verdict: r.verdict, each: [] };
  },
});

export interface PulseRow {
  room: RoomKind;
  tone: number;
  ours: number;
  textbook: number;
}

const pulseJob = (name: string, n: number, kind: RoomKind): Job => ({
  name,
  n,
  run(seed): PulseRow {
    const s = sit(seed, drawRoom(kind, rng(seed + 1)));
    const hr: number[] = [];
    let ask = 12;
    while (s.who.t < 60) {
      if (s.who.t > ask) {
        s.who.ask({ lie: false, touchy: 0.3 });
        ask += 15;
      }
      s.rec.push(s.who.step());
      hr.push(s.who.truth.hr);
    }
    const t = s.rec.view('t');
    const real = mean(hr);
    const p = analysePulse(t, s.rec.skin(), s.rec.first, s.rec.last, 1);
    return {
      room: kind,
      tone: s.who.traits.tone,
      ours: Math.abs(mean(p.rate.f) - real),
      textbook: Math.abs(referenceHeartRate(t, s.rec.skin(), s.rec.first, s.rec.last) - real),
    };
  },
});

export const JOBS: readonly Job[] = [
  topicJob('interview', 1200),
  topicJob('interview.good', 500, { room: 'good' }),
  topicJob('interview.poor', 500, { room: 'poor' }),
  topicJob('interview.voice', 800, { feeds: { voice: true } }),
  topicJob('interview.sensors', 500, { drop: [], feeds: { sweat: true, voice: true } }),
  topicJob('interview.long', 500, { baseline: 8, topic: 8 }),
  topicJob('strength.0', 800, { strength: 0 }),
  topicJob('strength.0.5', 500, { strength: 0.5 }),
  topicJob('strength.1.5', 500, { strength: 1.5 }),
  topicJob('nervous', 600, { change: (t) => void (t.nerves = 2.6) }),
  topicJob('nervous.matched', 600, { change: (t) => void (t.nerves = 2.6), baselineTouchy: 0.8 }),
  // Someone who tenses up on purpose during the known-true questions, to spoil the comparison.
  topicJob('countermeasure', 500, { baselineTouchy: 3 }),
  // What if the published averages are wrong? Every block of 20 people lives in a world where each
  // sign is worth something else: on average 60% of the table, and sometimes the opposite of it.
  topicJob('wrong-table', 800, {
    change: (t, i) => {
      const world = rng(4242 + Math.floor(i / 20));
      for (const c of CUES) t.lie[c.id] += c.d * (0.6 - 1) + 0.18 * gauss(world);
    },
  }),
  nobodyJob('no-baseline', 600),
  practiceJob('practice.12', 400, 12),
  practiceJob('practice.24', 600, 24),
  practiceJob('practice.24.alike', 400, 24, 0.5),
  hiddenJob('hidden', 1500),
  hiddenJob('hidden.short', 1500, { rounds: 3 }),
  hiddenJob('hidden.good', 300, { room: 'good' }),
  hiddenJob('hidden.poor', 300, { room: 'poor' }),
  hiddenJob('hidden.sensor', 300, { sensor: true }),
  hiddenJob('hidden.innocent', 600, { knows: false }),
  hiddenJob('hidden.strength.0.5', 300, { strength: 0.5 }),
  pulseJob('pulse.good', 400, 'good'),
  pulseJob('pulse.typical', 400, 'typical'),
  pulseJob('pulse.poor', 400, 'poor'),
];
