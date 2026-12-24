/**
 * Scores the engine's signals on real recordings with known outcomes.
 *
 *   node real/score.ts <results of extract.mjs> <groups.json> [--save]
 *
 * groups.json maps each file name to a speaker or case number. File names must contain "lie" or
 * "truth", as they do in the Real-life Trial dataset.
 *
 * The plan below was fixed before any result was seen:
 *   1. Textbook: published signs with their published directions and strengths, nothing learned.
 *   2. Learned, new people: a small logistic model, always tested on speakers it never trained on.
 *   3. Learned, same people: the same model with clips split at random, so a speaker can appear on
 *      both sides. This is how many published results were obtained, and it is here to show the gap.
 *   4. Within one speaker or case: does the textbook score rank a person's lies above their truths?
 * Ranges come from resampling whole speakers, because clips of one person are not independent.
 *
 * The saved result is the first run, with the engine as it was in commit 851b8cd. `--again` keeps it and
 * adds the textbook score of the current engine next to it.
 */
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { clamp, mean, median, quantile, rng, shuffle, std } from '../src/engine/dsp.ts';
import { cue, type CueId } from '../src/engine/evidence.ts';
import { findBlinks, gazeAway } from '../src/engine/eyes.ts';
import { findBursts, learnNorms } from '../src/engine/features.ts';
import { auc } from '../src/engine/personal.ts';
import { analysePulse, pulseReliability } from '../src/engine/pulse.ts';
import { Recorder, type Sample } from '../src/engine/recorder.ts';
import { findSpeech } from '../src/engine/speech.ts';

const [folder, groupsFile] = process.argv.slice(2) as [string, string];
const groups = JSON.parse(readFileSync(groupsFile, 'utf8')) as Record<string, number>;

/** Each measure stands in for one sign of the evidence table and borrows its direction and strength. */
const MEASURES = ['blinkDuring', 'gaze', 'lips', 'brow', 'bursts', 'head', 'length', 'delay'] as const satisfies readonly CueId[];

interface Clip {
  lie: boolean;
  group: number;
  x: number[];
  pulse: number;
}

function read(file: string): Clip | null {
  const { samples, fps } = JSON.parse(readFileSync(join(folder, file), 'utf8')) as { samples: Sample[]; fps: number };
  const rec = new Recorder();
  for (const s of samples) rec.push({ ...s, chest: s.chest ?? NaN });
  const seconds = rec.n / fps;
  // Skip clips where the face is out of view most of the time.
  if (rec.n < 0.5 * samples.length || seconds < 4) return null;
  const t = rec.view('t');
  const norms = learnNorms(rec);
  const talk = findSpeech(t, rec.view('lip'), norms.lipFloor, 0.4);
  const talking = talk.reduce((a, s) => a + s.b - s.a, 0);
  const gaps = talk.slice(1).map((s, i) => s.a - talk[i]!.b);
  const yaw = rec.view('yaw');
  const pitch = rec.view('pitch');
  let turn = 0;
  let steps = 0;
  for (let i = 6; i < t.length; i += 6) {
    const dt = t[i]! - t[i - 6]!;
    if (dt > 0.6) continue; // a cut or a lost face, not a movement
    turn += Math.hypot(yaw[i]! - yaw[i - 6]!, pitch[i]! - pitch[i - 6]!) / dt;
    steps++;
  }
  let bursts = 0;
  for (const c of ['browDown', 'browUp', 'smile', 'press'] as const) bursts += findBursts(t, rec.view(c)).length;
  const p = analysePulse(t, rec.skin(), rec.first, rec.last, 1);
  return {
    lie: file.includes('lie'),
    group: groups[file.replace(/\.json$/, '')]!,
    pulse: p.rate.conf.length ? pulseReliability(mean(p.rate.conf), fps) : 0,
    x: [
      Math.sqrt((60 * findBlinks(t, rec.view('open'), rec.view('shut')).length) / seconds),
      gazeAway(rec.view('gazeX'), rec.view('gazeY'), norms.gazeX, norms.gazeY),
      norms.press,
      norms.brow,
      Math.sqrt((60 * bursts) / seconds),
      Math.log(0.5 + turn / Math.max(1, steps)),
      talking / Math.max(1, rec.last - rec.first),
      Math.log(0.2 + (gaps.length ? median(gaps) : 0.2)),
    ],
  };
}

const files = readdirSync(folder).filter((f) => f.endsWith('.json')).sort();
const clips = files.map(read).filter((c): c is Clip => c !== null);
const labels = clips.map((c) => c.lie);

const scaler = (rows: readonly Clip[]) => {
  const m = MEASURES.map((_, k) => mean(rows.map((r) => r.x[k]!)));
  const s = MEASURES.map((_, k) => std(rows.map((r) => r.x[k]!)) || 1);
  return (r: Clip): number[] => r.x.map((v, k) => clamp((v - m[k]!) / s[k]!, -3, 3));
};

// 1. Textbook. Needs no labels, only the average clip to compare with.
const z = scaler(clips);
const textbook = clips.map((c) => z(c).reduce((a, v, k) => a + cue(MEASURES[k]!).d * v, 0));

// 2 and 3. Ridge logistic regression by Newton's method.
function fit(rows: readonly Clip[], lambda = 1): (c: Clip) => number {
  const norm = scaler(rows);
  const X = rows.map((r) => [1, ...norm(r)]);
  const n = X[0]!.length;
  let w = new Array<number>(n).fill(0);
  for (let it = 0; it < 25; it++) {
    const g = w.map((v, j) => (j ? -lambda * v : 0));
    const H = w.map((_, i) => w.map((__, j) => (i === j ? (i ? lambda : 1e-6) : 0)));
    X.forEach((x, r) => {
      const p = 1 / (1 + Math.exp(-x.reduce((a, v, j) => a + v * w[j]!, 0)));
      for (let i = 0; i < n; i++) {
        g[i]! += ((rows[r]!.lie ? 1 : 0) - p) * x[i]!;
        for (let j = 0; j < n; j++) H[i]![j]! += p * (1 - p) * x[i]! * x[j]!;
      }
    });
    // Solve H d = g by elimination.
    const A = H.map((row, i) => [...row, g[i]!]);
    for (let i = 0; i < n; i++) {
      for (let k = i + 1; k < n; k++) {
        const f = A[k]![i]! / A[i]![i]!;
        for (let j = i; j <= n; j++) A[k]![j]! -= f * A[i]![j]!;
      }
    }
    const d = new Array<number>(n).fill(0);
    for (let i = n - 1; i >= 0; i--) d[i] = (A[i]![n]! - A[i]!.reduce((a, v, j) => (j > i && j < n ? a + v * d[j]! : a), 0)) / A[i]![i]!;
    w = w.map((v, i) => v + d[i]!);
  }
  return (c) => [1, ...norm(c)].reduce((a, v, j) => a + v * w[j]!, 0);
}
const ids = [...new Set(clips.map((c) => c.group))];
const newPeople = clips.map(() => 0);
for (const g of ids) {
  const model = fit(clips.filter((c) => c.group !== g));
  clips.forEach((c, i) => {
    if (c.group === g) newPeople[i] = model(c);
  });
}
const r = rng(1);
const mixed = clips.map(() => 0);
const REPEATS = 20;
for (let k = 0; k < REPEATS; k++) {
  const order = shuffle([...clips.keys()], r);
  for (let f = 0; f < 10; f++) {
    const held = new Set(order.filter((_, i) => i % 10 === f));
    const model = fit(clips.filter((_, i) => !held.has(i)));
    for (const i of held) mixed[i]! += model(clips[i]!) / REPEATS;
  }
}

const right = (s: readonly number[], pick: readonly number[]): number =>
  pick.filter((i) => s[i]! > 0 === labels[i]).length / pick.length;
/** Accuracy and ranking with ranges from resampling speakers. */
function summary(name: string, s: readonly number[]) {
  const all = [...clips.keys()];
  const by = ids.map((g) => all.filter((i) => clips[i]!.group === g));
  const acc: number[] = [];
  const rank: number[] = [];
  const b = rng(2);
  for (let k = 0; k < 2000; k++) {
    const pick = by.map(() => by[Math.floor(b() * by.length)]!).flat();
    acc.push(right(s, pick));
    rank.push(auc(pick.map((i) => s[i]!), pick.map((i) => labels[i]!)));
  }
  const band = (v: number[]): [number, number] => [quantile(v, 0.025), quantile(v, 0.975)];
  const out = { name, accuracy: right(s, all), accuracyRange: band(acc), auc: auc(s, labels), aucRange: band(rank) };
  console.log(
    `${name.padEnd(28)} right ${(100 * out.accuracy).toFixed(0)}% (${out.accuracyRange.map((v) => (100 * v).toFixed(0)).join('-')})   ranking ${out.auc.toFixed(2)} (${out.aucRange.map((v) => v.toFixed(2)).join('-')})`,
  );
  return out;
}

console.log(`${clips.length} of ${files.length} clips usable, ${ids.length} speakers or cases, ${labels.filter(Boolean).length} lies`);
console.log(`Pulse readable in ${clips.filter((c) => c.pulse > 0.25).length} clips, so it is left out`);
const results = [summary('Textbook, nothing learned', textbook), summary('Learned, new people', newPeople), summary('Learned, same people mixed in', mixed)];

let wins = 0;
let pairs = 0;
const both = ids.filter((g) => new Set(clips.filter((c) => c.group === g).map((c) => c.lie)).size === 2);
for (const g of both) {
  clips.forEach((a, i) => {
    if (a.group !== g || !a.lie) return;
    clips.forEach((c, j) => {
      if (c.group !== g || c.lie) return;
      pairs++;
      wins += textbook[i]! > textbook[j]! ? 1 : 0;
    });
  });
}
console.log(`Within one speaker or case: lie ranked above truth in ${wins} of ${pairs} pairs, ${both.length} speakers or cases`);
console.log('Each sign alone, as the chance a lie scores higher than a truth:');
MEASURES.forEach((m, k) => console.log(`  ${cue(m).name.padEnd(32)} ${auc(clips.map((c) => c.x[k]!), labels).toFixed(2)}   textbook says ${cue(m).d > 0 ? 'higher' : cue(m).d < 0 ? 'lower' : 'no difference'}`));
const file = new URL('../src/data/real.json', import.meta.url);
if (process.argv.includes('--again')) {
  writeFileSync(file, `${JSON.stringify({ ...(JSON.parse(readFileSync(file, 'utf8')) as object), again: results[0] }, null, 1)}\n`);
}
if (process.argv.includes('--save')) {
  writeFileSync(
    file,
    `${JSON.stringify({ clips: clips.length, speakers: ids.length, pulse: clips.filter((c) => c.pulse > 0.25).length, results, within: { wins, pairs, groups: both.length } }, null, 1)}\n`,
  );
}
