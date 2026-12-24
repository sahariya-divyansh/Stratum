import { cue, type CueId } from '../engine/evidence.ts';
import type { Reading } from '../engine/fusion.ts';
import type { HiddenResult } from '../engine/hidden.ts';
import { pct } from './dom.ts';

/** Every sentence that describes a reading lives here, so the wording stays consistent and careful. */
export function headline(r: Reading | null): string {
  if (!r) return 'Waiting for an answer';
  if (r.blocked === 'baseline') return 'Needs more answers you know are true';
  if (r.blocked === 'view') return "Couldn't see enough to say";
  return { lie: 'Leans deceptive', truth: 'Leans truthful', unsure: "Can't tell" }[r.verdict];
}

/** How sure, always read toward whichever side it leans. */
export function strength(r: Reading | null): string {
  if (!r || r.blocked) return '';
  const side = Math.max(r.p, 1 - r.p);
  if (r.verdict === 'unsure') return `${pct(side)} is too close to a coin flip`;
  return `${pct(side)} sure, where 50% is a coin flip`;
}

export const change = (c: { id: CueId; z: number }): string => (c.z >= 0 ? cue(c.id).up : cue(c.id).down);

/** Rewrites a sentence about "them" so it is about "you". */
export const aboutYou = (t: string): string =>
  t.replace(/\bthey\b/g, 'you').replace(/\btheir\b/g, 'your');

/** The signs that did the most, in either direction. Tiny ones are left out. */
export function reasons(r: Reading, most = 3): { text: string; toward: 'lie' | 'truth'; share: number; id: CueId }[] {
  return r.cues
    .filter((c) => Math.abs(c.llr) > 0.05)
    .slice(0, most)
    .map((c) => ({
      id: c.id,
      text: change(c),
      toward: c.llr > 0 ? 'lie' : 'truth',
      share: Math.min(1, Math.abs(c.llr) / 1.3),
    }));
}

const OTHER: Partial<Record<CueId, string>> = {
  pulse: 'nerves, or a question that stings',
  breath: 'a deep breath before talking',
  blinkDuring: 'concentrating, or dry eyes',
  blinkAfter: 'a change of light',
  lips: 'a habit',
  brow: 'surprise at the question',
  head: 'getting comfortable',
  delay: 'a harder question',
  surprise: 'a question that really was hard',
  pauses: 'choosing words with care',
  length: 'a question that only needs a word',
  gaze: 'thinking',
  sweat: 'nerves, or a warm room',
  detail: 'a dull event with little to describe',
};

/** An innocent explanation for the strongest signs. Shown next to every reading that leans deceptive. */
export function innocent(r: Reading): string {
  const list = reasons(r)
    .filter((x) => x.toward === 'lie')
    .map((x) => OTHER[x.id])
    .filter((x): x is string => !!x);
  if (!list.length) return '';
  const words = list.length > 1 ? `${list.slice(0, -1).join('; ')}; or ${list[list.length - 1]}` : list[0]!;
  return `This could also be ${words}.`;
}

export const capital = (t: string): string => t.charAt(0).toUpperCase() + t.slice(1);

const HIDDEN_WORDS: Record<string, string> = {
  pulse: '% heart slowed',
  breath: '% breathing went quiet',
  blink: '% blinks held back',
  sweat: '% skin conductance jumped',
};

/** What stood out about the best match in the hidden-word test. */
export function cueWordsHidden(r: HiddenResult, whose: 'your' | 'their'): string {
  const c = [...r.items[r.best]!.cues].filter((x) => x.llr > 0.12).sort((a, b) => b.llr - a.llr);
  if (!c.length) return 'No single sign stood out.';
  const w = c.map((x) => HIDDEN_WORDS[x.id]!.replace('%', whose));
  const joined = w.length > 1 ? `${w.slice(0, -1).join(', ')} and ${w[w.length - 1]}` : w[0]!;
  return `When that word was on screen, ${joined} compared with the others.`;
}
