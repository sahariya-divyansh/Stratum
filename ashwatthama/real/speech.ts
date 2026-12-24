/**
 * Checks how well the engine tells when real people are talking, against word-by-word timings.
 *
 *   node real/extract.mjs <clips> <clips-read> && node real/extract.mjs <stories> <stories-read>
 *   node real/speech.ts <clips> <clips-read> <align> <stories> <stories-read> <grids> [--save]
 *
 * Clips:   GRID corpus, https://doi.org/10.5281/zenodo.3625687 (CC BY 4.0). Videos named
 *          s1_bbaf2n.mpg, for speaker 1, and the .align files of `alignments.zip` in any folders.
 *          10 random clips from each of the 33 speakers with video.
 * Stories: AVbook, https://doi.org/10.5281/zenodo.8298272 (CC BY 4.0). The first 45 s of 10 random
 *          passages, 5 from each speaker, and the .TextGrid files of `TextGrid Files.zip`.
 *
 * The settings in src/engine/speech.ts were chosen on GRID's odd-numbered speakers only. The numbers
 * reported here come from the even-numbered ones, and from AVbook, which played no part in it.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { mean, median, type Num } from '../src/engine/dsp.ts';
import { findSpeech, findVoice, lipFloor, voiceLevels, type Span } from '../src/engine/speech.ts';

const [clips, clipsRead, align, stories, storiesRead, grids] = process.argv.slice(2) as string[] as [string, string, string, string, string, string];

/** Loudness 20 times a second, measured the way the app measures the microphone. */
function loudness(file: string, seconds: number): { t: number[]; db: number[] } {
  const pcm = execFileSync('ffmpeg', ['-v', 'quiet', '-t', String(seconds), '-i', file, '-vn', '-ac', '1', '-ar', '16000', '-af', 'highpass=f=100', '-f', 's16le', '-'], { maxBuffer: 1 << 28 });
  const x = new Int16Array(pcm.buffer, pcm.byteOffset, pcm.length >> 1);
  const t: number[] = [];
  const db: number[] = [];
  for (let i = 0; i + 800 <= x.length; i += 800) {
    let e = 0;
    for (let j = 0; j < 800; j++) e += (x[i + j]! / 32768) ** 2 / 800;
    t.push((i + 400) / 16000);
    db.push(Math.max(-90, 10 * Math.log10(e + 1e-12)));
  }
  return { t, db };
}
const lips = (file: string): { t: number[]; lip: number[]; seen: number } => {
  const { samples } = JSON.parse(readFileSync(file, 'utf8')) as { samples: { t: number; ok: boolean; lip: number }[] };
  const s = samples.filter((x) => x.ok);
  return { t: s.map((x) => x.t), lip: s.map((x) => x.lip), seen: s.length / samples.length };
};
const files = (dir: string, ext: string): Map<string, string> =>
  new Map((readdirSync(dir, { recursive: true }) as string[]).filter((f) => f.toLowerCase().endsWith(ext) && !f.includes('__MACOSX')).map((f) => [basename(f).slice(0, -ext.length), join(dir, f)]));
const inside = (spans: readonly Span[], t: number): boolean => spans.some((s) => t >= s.a && t <= s.b);
const off = (v: readonly number[]): number => median(v.map(Math.abs));

// Starts and ends of single sentences.
const timing = files(align, '.align');
interface Clip { said: Span; t: number[]; lip: number[]; sound: { t: number[]; db: number[] } }
const speakers = new Map<number, Clip[]>();
let faces = 0;
let read = 0;
for (const f of readdirSync(clipsRead).sort()) {
  const name = f.replace(/\.json$/, '');
  const [who, code] = name.replace(/\.\w+$/, '').split('_') as [string, string];
  const l = lips(join(clipsRead, f));
  if (l.t.length < 70) continue; // a few files in the corpus are cut short
  read++;
  faces += l.seen;
  const words = readFileSync(timing.get(code)!, 'utf8').trim().split(/\r?\n/).map((r) => r.split(' ')).filter((r) => r[2] !== 'sil' && r[2] !== 'sp');
  const said = { a: Number(words[0]![0]) / 25000, b: Number(words.at(-1)![1]) / 25000 };
  const k = Number(who.slice(1));
  speakers.set(k, [...(speakers.get(k) ?? []), { said, ...l, sound: loudness(join(clips, name), 4) }]);
}
const unseen = [...speakers].filter(([k]) => k % 2 === 0).map(([, c]) => c);
function sentences(find: (c: Clip, all: readonly Clip[]) => Span[]) {
  const start: number[] = [];
  const end: number[] = [];
  const agree: number[] = [];
  let n = 0;
  for (const all of unseen) {
    const hits = { talk: [] as number[], quiet: [] as number[] };
    for (const c of all) {
      n++;
      const spans = find(c, all);
      for (let q = 0.1; q < 2.9; q += 0.05) {
        const talking = q >= c.said.a && q <= c.said.b;
        hits[talking ? 'talk' : 'quiet'].push(inside(spans, q) === talking ? 1 : 0);
      }
      const over = spans.filter((s) => s.b > c.said.a && s.a < c.said.b);
      if (!over.length) continue;
      start.push(over[0]!.a - c.said.a);
      end.push(over.at(-1)!.b - c.said.b);
    }
    agree.push((mean(hits.talk) + mean(hits.quiet)) / 2);
  }
  return { sentences: n, noticed: start.length / n, start: off(start), end: off(end), agreement: median(agree) };
}
const byLips = sentences((c, all) => findSpeech(c.t, c.lip, median(all.map((x) => lipFloor(x.t, x.lip))), 1.4));
const byEar = sentences((c, all) => findVoice(c.sound.t, c.sound.db, voiceLevels(all.flatMap((x) => x.sound.db)), 1.4));

// Pauses inside longer speech.
const GAP = 0.25;
const PIECE = 9;
const books = files(grids, '.textgrid');
const truth: number[] = [];
const lipSaid: number[] = [];
const earSaid: number[] = [];
const seen = { lips: [] as number[], ear: [] as number[] };
for (const f of readdirSync(storiesRead)) {
  const name = f.replace(/\.json$/, '');
  const tier = readFileSync(books.get(name.replace(/\.\w+$/, ''))!, 'utf8').split(/item \[\d+\]:/)[1]!;
  const said: Span[] = [];
  for (const [, a, b, w] of tier.matchAll(/xmin = ([\d.]+)\s*xmax = ([\d.]+)\s*text = "([^"]*)"/g)) {
    if (!w!.trim() || /^<.*>$/.test(w!)) continue;
    const last = said.at(-1);
    if (last && Number(a) - last.b < GAP) last.b = Number(b);
    else said.push({ a: Number(a), b: Number(b) });
  }
  const l = lips(join(storiesRead, f));
  const s = loudness(join(stories, name), 45);
  const mouth = findSpeech(l.t, l.lip, lipFloor(l.t, l.lip), GAP);
  const voice = findVoice(s.t, s.db, voiceLevels(s.db), GAP);
  said.slice(1).forEach((x, i) => {
    const gap = x.a - said[i]!.b;
    if (gap < 0.6 || x.a > 44.5) return;
    const mid = x.a - gap / 2;
    seen.lips.push(inside(mouth, mid) ? 0 : 1);
    seen.ear.push(inside(voice, mid) ? 0 : 1);
  });
  for (let a = 0; a + PIECE <= 45; a += PIECE) {
    const quiet = (spans: readonly Span[]): number => mean(Array.from({ length: 180 }, (_, i) => (inside(spans, a + i / 20) ? 0 : 1)));
    truth.push(quiet(said));
    lipSaid.push(quiet(mouth));
    earSaid.push(quiet(voice));
  }
}
function corr(a: Num, b: Num): number {
  const ma = mean(a);
  const mb = mean(b);
  let ab = 0;
  let aa = 0;
  let bb = 0;
  for (let i = 0; i < a.length; i++) {
    ab += (a[i]! - ma) * (b[i]! - mb);
    aa += (a[i]! - ma) ** 2;
    bb += (b[i]! - mb) ** 2;
  }
  return ab / Math.sqrt(aa * bb);
}
const out = {
  people: speakers.size,
  clips: read,
  faceFound: faces / read,
  tested: unseen.length,
  lips: { ...byLips, pausesSeen: mean(seen.lips), silence: corr(truth, lipSaid) },
  ear: { ...byEar, pausesSeen: mean(seen.ear), silence: corr(truth, earSaid) },
  pauses: seen.ear.length,
};
console.log(`${out.people} people, ${out.clips} clips, face found in ${(100 * out.faceFound).toFixed(1)}% of frames. Tested on ${out.tested} people not used for tuning.`);
for (const [name, r] of [['Lips', out.lips], ['Microphone', out.ear]] as const) {
  console.log(
    `${name.padEnd(11)} noticed ${(100 * r.noticed).toFixed(0)}% of ${r.sentences} sentences, start off by ${r.start.toFixed(2)} s, end by ${r.end.toFixed(2)} s, agreement ${r.agreement.toFixed(2)}; saw ${(100 * r.pausesSeen).toFixed(0)}% of ${out.pauses} longer pauses, silence share r ${r.silence.toFixed(2)}`,
  );
}
if (process.argv.includes('--save')) writeFileSync(new URL('../src/data/speech.json', import.meta.url), `${JSON.stringify(out, null, 1)}\n`);
