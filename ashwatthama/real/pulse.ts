/**
 * Compares the pulse the engine reads from real webcam video with a sensor on the finger.
 *
 *   node real/pulse.ts --pick <files.json> [2]    lists the videos to download, first or second group
 *   node real/pulse.ts --times <meta> <videos>    writes down when each frame was really taken
 *   node real/extract.mjs <videos> <read>         reads the faces
 *   node real/pulse.ts <read> <ppg> <meta> [--save]
 *
 * Data: MCD-rPPG (Egorov et al. 2025, CC BY 4.0), https://huggingface.co/datasets/kyegorov/mcd_rppg.
 * People sat in front of several cameras, once at rest and once just after exercise, with a pulse
 * sensor on. Only the camera facing them is used, which is how the app is used.
 *
 * The plan below was fixed before any video was downloaded:
 *   - 40 people drawn at random, both recordings each, first 45 seconds.
 *   - The true rate comes from the finger sensor alone: the strongest rhythm between 42 and 180 beats
 *     a minute, accepted only if a second method agrees within 4 beats. Otherwise the clip is left out.
 *   - Main result: average error of the engine's rate, computed as in the simulations, so that the
 *     two can be compared. The textbook method is run on the same clips.
 *   - Also: how often the engine trusts its own reading (reliability above 0.25, below which a change
 *     in pulse counts for nothing), the error when it does and when it doesn't, and whether the rise
 *     after exercise shows up on camera.
 *   - If the simulated "typical room" turns out kinder than these videos, it gets retuned.
 *
 * Added after downloading, before reading a face: the video files claim 24 frames a second, but the
 * logged frame times show about 30, so both the camera and the finger sensor use the logged times.
 *
 * What the first 40 people showed (engine of commit f54798d): average error 4.6 beats a minute (2.5 to
 * 7.2) where the textbook method managed 2.0, because the engine sometimes settled on the wrong rhythm.
 * It knew: all of those had a trust near zero. The engine was then changed using these clips, so they
 * no longer count as a test. The saved result comes from a second group of 40 people, drawn from the
 * same shuffle, and the engine was committed before their videos were downloaded.
 */
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { bandpass, mean, median, quantile, resample, rng, shuffle } from '../src/engine/dsp.ts';
import { analysePulse, pulseReliability } from '../src/engine/pulse.ts';
import { Recorder, type Sample } from '../src/engine/recorder.ts';
import { referenceHeartRate } from '../src/sim/reference.ts';

const SECONDS = 45;
const args = process.argv.slice(2);

if (args[0] === '--pick') {
  const all = JSON.parse(readFileSync(args[1]!, 'utf8')) as string[];
  const ids = [...new Set(all.map((f) => /^video\/(\d+)_FullHDwebcam_/.exec(f)?.[1]).filter((x): x is string => !!x))].sort();
  // Person 1020 was looked at while learning the file format, so they sit this one out.
  const skip = args[2] === '2' ? 40 : 0;
  const picked = shuffle(ids.filter((x) => x !== '1020'), rng(2026)).slice(skip, skip + 40);
  console.log(picked.flatMap((id) => [`${id}_FullHDwebcam_before`, `${id}_FullHDwebcam_after`]).join('\n'));
  process.exit(0);
}

/** Seconds since the first frame, from lines like "12  2023-11-13 14:10:52.052865". */
function frameTimes(file: string): number[] {
  const at = readFileSync(file, 'utf8').trim().split(/\r?\n/).map((l) => {
    const m = /(\d{4}-\d\d-\d\d) (\d\d:\d\d:\d\d)(\.\d+)?/.exec(l)!;
    return Date.parse(`${m[1]}T${m[2]}Z`) / 1000 + Number(m[3] ?? 0);
  });
  return at.map((t) => t - at[0]!);
}
if (args[0] === '--times') {
  const [, meta, videos] = args as [string, string, string];
  for (const f of readdirSync(videos).filter((x) => x.endsWith('.avi'))) {
    const t = frameTimes(join(meta, f.replace('.avi', '.txt'))).filter((x) => x <= SECONDS + 1);
    writeFileSync(join(videos, `${f}.times`), `${t.map((x) => x.toFixed(4)).join('\n')}\n`);
  }
  process.exit(0);
}

/** Beats a minute from a finger sensor, or null when two methods disagree. */
export function fingerRate(raw: readonly number[], fs: number): number | null {
  const x = bandpass(Float64Array.from(raw), fs, 0.7, 4);
  const n = x.length;
  let best = 0;
  let spectral = 0;
  for (let f = 0.7; f <= 3; f += 0.005) {
    let re = 0;
    let im = 0;
    for (let i = 0; i < n; i++) {
      const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1));
      re += w * x[i]! * Math.cos((2 * Math.PI * f * i) / fs);
      im += w * x[i]! * Math.sin((2 * Math.PI * f * i) / fs);
    }
    const p = re * re + im * im;
    if (p > best) {
      best = p;
      spectral = 60 * f;
    }
  }
  // Second opinion: the typical gap between beats, from upward crossings of the middle line.
  const gaps: number[] = [];
  let last = -1;
  for (let i = 1; i < n; i++) {
    if (x[i - 1]! >= 0 || x[i]! < 0) continue;
    const at = i - 1 + x[i - 1]! / (x[i - 1]! - x[i]!);
    if (last >= 0 && at - last < fs / 3.2) continue;
    if (last >= 0) gaps.push(at - last);
    last = at;
  }
  if (gaps.length < 10) return null;
  const counted = (60 * fs) / median(gaps);
  return Math.abs(counted - spectral) <= 4 ? spectral : null;
}

const [read, ppg, meta] = args as [string, string, string];
if (![read, ppg, meta].every((d) => d && existsSync(d))) throw new Error('Needs three folders: faces read, finger sensor, frame times');
interface Row {
  id: string;
  after: boolean;
  real: number;
  ours: number;
  textbook: number;
  rel: number;
}
const rows: Row[] = [];
let unclear = 0;
let faceless = 0;
for (const f of readdirSync(read).sort()) {
  const [id, , state] = f.split('.')[0]!.split('_') as [string, string, string];
  const { samples, fps } = JSON.parse(readFileSync(join(read, f), 'utf8')) as { samples: Sample[]; fps: number };
  // One line for every video frame: sensor value, then the time to the nearest sensor sample.
  const name = `${id}_FullHDwebcam_${state}.txt`;
  const finger = readFileSync(join(ppg, name), 'utf8').trim().split(/\r?\n/).map((l) => Number(l.split(/\s+/)[0]));
  const times = frameTimes(join(meta, name)).slice(0, finger.length);
  const real = fingerRate(Array.from(resample(times, finger.slice(0, times.length), 0, SECONDS, 30)), 30);
  if (real === null) {
    unclear++;
    continue;
  }
  const rec = new Recorder();
  for (const s of samples) if (s.t < SECONDS) rec.push({ ...s, chest: s.chest ?? NaN });
  if (rec.last - rec.first < 0.8 * SECONDS) {
    faceless++;
    continue;
  }
  const t = rec.view('t');
  const p = analysePulse(t, rec.skin(), rec.first, rec.last, 1);
  rows.push({
    id,
    after: state === 'after',
    real,
    ours: mean(p.rate.f),
    textbook: referenceHeartRate(t, rec.skin(), rec.first, rec.last),
    rel: pulseReliability(mean(p.rate.conf), fps),
  });
}
const people = [...new Set(rows.map((r) => r.id))];
/** An average with a range from resampling people. */
function ranged(f: (r: readonly Row[]) => number): [number, number, number] {
  const r = rng(9);
  const by = new Map(people.map((id) => [id, rows.filter((x) => x.id === id)]));
  const v = Array.from({ length: 3000 }, () => f(people.flatMap(() => by.get(people[Math.floor(r() * people.length)]!)!))).filter(Number.isFinite);
  return [f(rows), quantile(v, 0.025), quantile(v, 0.975)];
}
const err = (key: 'ours' | 'textbook') => (r: readonly Row[]) => mean(r.map((x) => Math.abs(x[key] - x.real)));
const trusted = rows.filter((r) => r.rel > 0.25);
const doubted = rows.filter((r) => r.rel <= 0.25);
const pairs = people.flatMap((id) => {
  const a = rows.find((r) => r.id === id && !r.after);
  const b = rows.find((r) => r.id === id && r.after);
  return a && b ? [{ real: b.real - a.real, ours: b.ours - a.ours, sure: Math.min(a.rel, b.rel) > 0.25 }] : [];
});
const within = (r: readonly Row[], k: number): number => mean(r.map((x) => (Math.abs(x.ours - x.real) <= k ? 1 : 0)));
const out = {
  people: people.length,
  clips: rows.length,
  unclear,
  faceless,
  ours: ranged(err('ours')),
  textbook: ranged(err('textbook')),
  middle: median(rows.map((r) => Math.abs(r.ours - r.real))),
  within5: within(rows, 5),
  textbookMiddle: median(rows.map((r) => Math.abs(r.textbook - r.real))),
  trusted: {
    share: trusted.length / rows.length,
    error: err('ours')(trusted),
    middle: median(trusted.map((r) => Math.abs(r.ours - r.real))),
    within5: within(trusted, 5),
  },
  doubted: { error: doubted.length ? err('ours')(doubted) : 0 },
  exercise: { pairs: pairs.length, real: mean(pairs.map((p) => p.real)), ours: mean(pairs.map((p) => p.ours)), sameWay: mean(pairs.map((p) => (p.real * p.ours > 0 ? 1 : 0))) },
};
const f1 = (v: readonly number[]): string => `${v[0]!.toFixed(1)} (${v[1]!.toFixed(1)} to ${v[2]!.toFixed(1)})`;
console.log(`${out.clips} clips of ${out.people} people; left out ${unclear} with an unclear finger sensor and ${faceless} without a steady face`);
console.log(`Average error: engine ${f1(out.ours)}, textbook ${f1(out.textbook)} beats a minute. Middle error ${out.middle.toFixed(1)}, within 5 beats ${(100 * out.within5).toFixed(0)}%`);
console.log(`Trusts ${(100 * out.trusted.share).toFixed(0)}% of readings: error ${out.trusted.error.toFixed(1)} there, ${out.doubted.error.toFixed(1)} on the rest`);
console.log(`After exercise the pulse really rose by ${out.exercise.real.toFixed(1)}, on camera by ${out.exercise.ours.toFixed(1)}; same direction in ${(100 * out.exercise.sameWay).toFixed(0)}% of ${out.exercise.pairs} people`);
if (args.includes('--save')) writeFileSync(new URL('../src/data/pulse.json', import.meta.url), `${JSON.stringify(out, null, 1)}\n`);
