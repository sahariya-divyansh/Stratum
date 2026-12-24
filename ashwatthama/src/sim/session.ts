import { gauss, rng, type Rng } from '../engine/dsp.ts';
import { learnNorms, measure, type Features, type Norms } from '../engine/features.ts';
import { buildBaseline, readAnswers, type Effects, type Reading } from '../engine/fusion.ts';
import { HIDDEN, planShowings, scoreHidden, type HiddenResult, type Showing } from '../engine/hidden.ts';
import type { Labelled } from '../engine/personal.ts';
import { Recorder } from '../engine/recorder.ts';
import { VOICE } from '../engine/speech.ts';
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

/** Add-on sensors in use. */
export interface Feeds {
  sweat?: boolean;
  voice?: boolean;
}

function tick(s: Stage, feeds: Feeds): void {
  s.rec.push(s.who.step());
  if (feeds.sweat && s.rec.n % 3 === 0) s.rec.pushExtra('sweat', s.who.t, s.who.sweat());
  if (feeds.voice && s.rec.n % 2 === 0) s.rec.pushExtra(VOICE, s.who.t, s.who.voice());
}

export function wait(s: Stage, seconds: number, feeds: Feeds = {}): void {
  const until = s.who.t + seconds;
  while (s.who.t < until) tick(s, feeds);
}

/** Asks one question and lets the engine find the answer by itself, as it does live. */
export function askOne(s: Stage, o: AskOptions, norms: Norms, feeds: Feeds = {}): Features {
  s.who.ask(o);
  const w = new AnswerWatcher(s.who.t, norms.lipFloor);
  let frames = 0;
  while (w.phase !== 'done') {
    tick(s, feeds);
    if (++frames % 8 !== 0) continue;
    const phase = w.update(s.rec);
    // Nobody waits for ever: in the app, a tap ends an answer that was never noticed.
    if (s.who.t - w.ask > 40 && (phase === 'waiting' || phase === 'speaking')) w.close(s.who.t);
  }
  wait(s, 1.5 + 1.5 * s.r(), feeds);
  // The listener's rating of how much detail they heard, for the optional cue.
  const shift = s.who.plan!.shift.detail ?? 0;
  return measure(s.rec, w.moment, norms, 5 + 1.8 * (shift + 0.9 * gauss(s.r)), o.surprise);
}

export interface InterviewOptions {
  baseline: number;
  topic: number;
  lie: boolean;
  /** How loaded the known-true warm-up questions are. */
  baselineTouchy?: number;
  topicTouchy?: number;
  feeds?: Feeds;
  /** Drop cues the setup does not have. */
  drop?: readonly (keyof Features)[];
  /** What lying does to this person, learned from a practice test. */
  effects?: Effects;
}

export function interview(s: Stage, o: InterviewOptions): { reading: Reading; each: Reading[] } {
  wait(s, 20, o.feeds);
  let norms = learnNorms(s.rec);
  const strip = (f: Features): Features => {
    const g = { ...f };
    for (const k of o.drop ?? []) delete g[k];
    return g;
  };
  const known: Features[] = [];
  for (let i = 0; i < o.baseline; i++) {
    // The mix the app's own advice leads to: surprises among the known answers and the real ones.
    const surprise = i % 5 === 2 || i % 5 === 4;
    known.push(strip(askOne(s, { lie: false, touchy: o.baselineTouchy ?? 0.3, surprise }, norms, o.feeds)));
    if (i === 1) norms = learnNorms(s.rec);
  }
  const base = buildBaseline(known);
  const asked: Features[] = [];
  for (let i = 0; i < o.topic; i++) {
    asked.push(strip(askOne(s, { lie: o.lie, touchy: o.topicTouchy ?? 0.8, surprise: i % 2 === 1 }, norms, o.feeds)));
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
  const feeds = { sweat: o.sensor ?? false };
  wait(s, 12, feeds);
  const showings: Showing[] = planShowings(o.items, o.rounds, s.r).map(({ item, round }) => {
    const at = s.who.t;
    s.who.show(item >= 0 && item === o.secret);
    wait(s, HIDDEN.show + HIDDEN.gap + 0.8 * (s.r() - 0.5), feeds);
    return { item, round, at };
  });
  wait(s, 4, feeds);
  return scoreHidden(s.rec, showings, o.items, s.r, o.shuffles ?? 400);
}
