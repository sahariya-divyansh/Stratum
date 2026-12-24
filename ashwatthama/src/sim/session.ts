import { gauss, rng, type Rng } from '../engine/dsp.ts';
import { learnNorms, measure, type Features, type Norms } from '../engine/features.ts';
import { buildBaseline, readAnswers, type Effects, type Reading } from '../engine/fusion.ts';
import { HIDDEN, planShowings, scoreHidden, type HiddenResult, type Showing } from '../engine/hidden.ts';
import type { Labelled } from '../engine/personal.ts';
import { Recorder } from '../engine/recorder.ts';
import { AnswerWatcher } from '../engine/watcher.ts';
import { SimPerson, drawTraits, type AskOptions, type Room, type Traits } from './person.ts';

/** Runs whole test sessions: simulated person in, shipping engine out. */
export interface Stage {
  who: SimPerson;
  rec: Recorder;
  r: Rng;
}

export function sit(seed: number, room: Room, strength = 1, change?: (t: Traits) => void): Stage {
  const r = rng(seed);
  const traits = drawTraits(r, strength);
  change?.(traits);
  return { who: new SimPerson(traits, room, r), rec: new Recorder(), r };
}

/** Same person, different day: keeps the traits, redraws everything else. */
export function sitAgain(traits: Traits, seed: number, room: Room): Stage {
  const r = rng(seed);
  return { who: new SimPerson(traits, room, r), rec: new Recorder(), r };
}

export function wait(s: Stage, seconds: number, sensor = false): void {
  const until = s.who.t + seconds;
  while (s.who.t < until) {
    s.rec.push(s.who.step());
    if (sensor && s.rec.n % 3 === 0) s.rec.pushExtra('sweat', s.who.t, s.who.sweat());
  }
}

/** Asks one question and lets the engine find the answer by itself, as it does live. */
export function askOne(s: Stage, o: AskOptions, norms: Norms, sensor = false): Features {
  s.who.ask(o);
  const w = new AnswerWatcher(s.who.t, norms.lipFloor);
  let frames = 0;
  while (w.phase !== 'done') {
    s.rec.push(s.who.step());
    if (sensor && s.rec.n % 3 === 0) s.rec.pushExtra('sweat', s.who.t, s.who.sweat());
    if (++frames % 8 === 0) w.update(s.rec);
    if (s.who.t - w.ask > 25) w.close(s.who.t);
  }
  wait(s, 1.5 + 1.5 * s.r(), sensor);
  // The listener's rating of how much detail they heard, for the optional cue.
  const shift = s.who.plan!.shift.detail ?? 0;
  return measure(s.rec, w.moment, norms, 5 + 1.8 * (shift + 0.9 * gauss(s.r)));
}

export interface InterviewOptions {
  baseline: number;
  topic: number;
  lie: boolean;
  /** How loaded the known-true warm-up questions are. */
  baselineTouchy?: number;
  topicTouchy?: number;
  sensor?: boolean;
  /** Drop cues the setup does not have. */
  drop?: readonly (keyof Features)[];
  /** What lying does to this person, learned from a practice test. */
  effects?: Effects;
}

export function interview(s: Stage, o: InterviewOptions): { reading: Reading; each: Reading[] } {
  wait(s, 20, o.sensor);
  let norms = learnNorms(s.rec);
  const strip = (f: Features): Features => {
    const g = { ...f };
    for (const k of o.drop ?? []) delete g[k];
    return g;
  };
  const known: Features[] = [];
  for (let i = 0; i < o.baseline; i++) {
    known.push(strip(askOne(s, { lie: false, touchy: o.baselineTouchy ?? 0.3 }, norms, o.sensor)));
    if (i === 1) norms = learnNorms(s.rec);
  }
  const base = buildBaseline(known);
  const asked: Features[] = [];
  for (let i = 0; i < o.topic; i++) {
    asked.push(strip(askOne(s, { lie: o.lie, touchy: o.topicTouchy ?? 0.8 }, norms, o.sensor)));
  }
  return {
    reading: readAnswers(asked, base, o.effects),
    each: asked.map((f) => readAnswers([f], base, o.effects)),
  };
}

export function practice(s: Stage, order: readonly boolean[]): Labelled[] {
  wait(s, 20);
  let norms = learnNorms(s.rec);
  return order.map((lie, i) => {
    if (i === 3) norms = learnNorms(s.rec);
    const f = askOne(s, { lie, touchy: 0.2 }, norms);
    delete f.detail;
    return { lie, f };
  });
}

export interface HiddenOptions {
  items: number;
  rounds: number;
  /** Index of the item being hidden, or -1 for someone who knows nothing. */
  secret: number;
  sensor?: boolean;
  shuffles?: number;
}

export function hidden(s: Stage, o: HiddenOptions): HiddenResult {
  wait(s, 12, o.sensor);
  const showings: Showing[] = planShowings(o.items, o.rounds, s.r).map(({ item, round }) => {
    const at = s.who.t;
    s.who.show(item >= 0 && item === o.secret);
    wait(s, HIDDEN.show + HIDDEN.gap + 0.8 * (s.r() - 0.5), o.sensor);
    return { item, round, at };
  });
  wait(s, 4, o.sensor);
  return scoreHidden(s.rec, showings, o.items, s.r, o.shuffles ?? 400);
}
