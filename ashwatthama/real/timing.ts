/**
 * Checks the two timing signs on real experiments where people were told to lie.
 *
 *   node real/timing.ts <folder> [--save]
 *
 * The folder holds three open files (CC BY 4.0), used as downloaded:
 *   dataset_subject_level.xlsx, dataset_unexpected_item_level.xlsx   https://doi.org/10.5281/zenodo.23689425
 *   PauseFeatures.csv                                               https://doi.org/10.5281/zenodo.24387696
 *
 * The plan below was fixed before any result was seen:
 *   A. Delay. 60 people, 31 of them lying about an event in their life. The app's own measure, the log
 *      of the delay compared with the same person's control questions, averaged over 12 surprise
 *      questions. Main result: how well it ranks liars above honest people. Also: the same for
 *      questions they expected, the strength next to the one in the evidence table, accuracy with the
 *      cut-off learned on everyone else, and which way the app's own cut-off would lean.
 *   B. Length. 196 people, each telling four truths and four lies about a filmed theft. Main result:
 *      within a person, how often the lie is the shorter of two answers. Truths came first for some
 *      people and lies for others, so the two orders count equally. Also: talking time, and pauses.
 * Ranges come from resampling whole people.
 *
 * What the first run (commit d0841a6) changed:
 *   - The app compared surprise questions with easy ones, so its delay sign leaned deceptive for 93%
 *     of honest people. Surprise questions now have a sign of their own (see `surprise` in evidence.ts).
 *   - The four questions in B turned out to be asked in a different order for lies and for truths.
 *     "Same question" below pairs them by what was asked. That was decided after seeing the data.
 *   - Slowdowns now compare averages with averages. The first run compared an average of logs with the
 *     log of an average, which made everyone look faster than they were.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { clamp, mean, quantile, rng, std } from '../src/engine/dsp.ts';
import { cue } from '../src/engine/evidence.ts';
import { auc } from '../src/engine/personal.ts';

const folder = process.argv[2]!;

/** First sheet of a workbook as rows of text and numbers. */
function sheet(file: string): (string | number)[][] {
  const part = (name: string): string => {
    try {
      return execFileSync('unzip', ['-p', join(folder, file), name], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    } catch {
      return '';
    }
  };
  const text = (xml: string): string => [...xml.matchAll(/<t[^>]*>([^<]*)<\/t>/g)].map((m) => m[1]).join('');
  const shared = [...part('xl/sharedStrings.xml').matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => text(m[1]!));
  return [...part('xl/worksheets/sheet1.xml').matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)].map((row) =>
    [...row[1]!.matchAll(/<c([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)].map(([, tag, body = '']) => {
      const v = body.match(/<v>([^<]*)<\/v>/)?.[1] ?? '';
      if (/t="s"/.test(tag!)) return shared[Number(v)]!;
      return /t="inlineStr"/.test(tag!) ? text(body) : Number(v);
    }),
  );
}
const table = (rows: (string | number)[][]) =>
  rows.slice(1).map((r) => Object.fromEntries(rows[0]!.map((k, i) => [k, r[i]!])) as Record<string, string | number>);

/** Main value with a 95% range from resampling people. */
function ranged<P>(people: readonly P[], f: (p: readonly P[]) => number, seed: number): [number, number, number] {
  const r = rng(seed);
  const v = Array.from({ length: 4000 }, () => f(people.map(() => people[Math.floor(r() * people.length)]!))).filter(Number.isFinite);
  return [f(people), quantile(v, 0.025), quantile(v, 0.975)];
}
const show = ([v, a, b]: readonly number[], digits = 2): string => `${v!.toFixed(digits)} (${a!.toFixed(digits)} to ${b!.toFixed(digits)})`;

// A. Delay.
const slow = (seconds: number): number => Math.log(Math.max(0.15, seconds)); // as in features.ts
const items = table(sheet('dataset_unexpected_item_level.xlsx'));
const people = table(sheet('dataset_subject_level.xlsx')).map((s) => {
  const base = slow(Number(s['Latenza controllo']));
  const asked = items.filter((i) => i.Soggetto === s.Soggetto).map((i) => slow(Number(i.Latenza)));
  return {
    liar: s.Gruppo_label === 'bugiardi',
    surprise: mean(asked) - base,
    expected: slow(Number(s['Latenza aspettate'])) - base,
    slowdown: slow(Number(s['Latenza inaspettate'])) - base,
    // What the engine did before this test: a spread of 0.45, and deceptive from 0.09 spreads up.
    leaned: mean(asked.map((x) => clamp((x - base) / 0.45, -4, 4))) > 0.09,
  };
});
type Person = (typeof people)[number];
type Score = (p: Person) => number;
const rank = (f: Score) => (p: readonly Person[]) => auc(p.map(f), p.map((x) => x.liar));
const strength = (f: Score) => (p: readonly Person[]) => {
  const a = p.filter((x) => x.liar).map(f);
  const b = p.filter((x) => !x.liar).map(f);
  return (mean(a) - mean(b)) / Math.sqrt((std(a) ** 2 + std(b) ** 2) / 2);
};
const surprise: Score = (p) => p.surprise;
const expected: Score = (p) => p.expected;
const right = people.map((p) => {
  const rest = people.filter((x) => x !== p);
  const cut = (mean(rest.filter((x) => x.liar).map(surprise)) + mean(rest.filter((x) => !x.liar).map(surprise))) / 2;
  return surprise(p) > cut === p.liar ? 1 : 0;
});
const leans = (liar: boolean): number => mean(people.filter((p) => p.liar === liar).map((p) => (p.leaned ? 1 : 0)));

const delay = {
  people: people.length,
  liars: people.filter((p) => p.liar).length,
  surprise: ranged(people, rank(surprise), 1),
  expected: ranged(people, rank(expected), 2),
  strength: ranged(people, strength(surprise), 3),
  strengthExpected: ranged(people, strength(expected), 4),
  accuracy: ranged(right, mean, 5),
  leansDeceptive: { liars: leans(true), honest: leans(false) },
  honestSlowdown: Math.exp(mean(people.filter((p) => !p.liar).map((p) => p.slowdown))),
  liarSlowdown: Math.exp(mean(people.filter((p) => p.liar).map((p) => p.slowdown))),
};
console.log(`A. Delay: ${delay.people} people, ${delay.liars} lying`);
console.log(`   ranks liars above honest people, surprise questions  ${show(delay.surprise)}`);
console.log(`   ranks liars above honest people, expected questions  ${show(delay.expected)}`);
console.log(`   strength d: surprise ${show(delay.strength)}, expected ${show(delay.strengthExpected)}; evidence table ${cue('surprise').d}, in units of one person's spread`);
console.log(`   right with a cut-off learned on everyone else        ${show(delay.accuracy)}`);
console.log(`   slower than their own control questions: honest x${delay.honestSlowdown.toFixed(2)}, liars x${delay.liarSlowdown.toFixed(2)}`);
console.log(`   before this test, the app would have leaned deceptive for ${(100 * delay.leansDeceptive.liars).toFixed(0)}% of liars and ${(100 * delay.leansDeceptive.honest).toFixed(0)}% of honest people`);

// B. Length.
const lines = readFileSync(join(folder, 'PauseFeatures.csv'), 'utf8').replace(/^\uFEFF/, '').trim().split(/\r?\n/);
const head = lines[0]!.split(',');
const col = (name: string): number => head.indexOf(name);
/** What each numbered question was about, for truths and for lies. */
const ASKED = { truth: ['', 'story', 'scene', 'looks', 'count'], lie: ['', 'count', 'scene', 'looks', 'story'] } as const;
interface Answer { lie: boolean; about: string; length: number; talking: number; pauses: number }
const tellers = new Map<string, { lieFirst: boolean; answers: Answer[] }>();
for (const line of lines.slice(1)) {
  const v = line.split(',');
  const talk = Number(v[col('pause_speech_duration')]);
  const gap = Number(v[col('pause_total_pause_duration')]);
  if (!(talk >= 0.3)) continue; // no speech was found in the clip
  const id = v[col('participant_id')]!;
  if (!tellers.has(id)) tellers.set(id, { lieFirst: v[col('side')] === 'B', answers: [] });
  const lie = v[col('label')] === '1';
  const about = ASKED[lie ? 'lie' : 'truth'][Number(v[col('question_number')])]!;
  tellers.get(id)!.answers.push({ lie, about, length: Math.log(talk + gap), talking: Math.log(talk), pauses: gap / (talk + gap) });
}
type Teller = { lieFirst: boolean; answers: Answer[] };
const all = [...tellers.values()].filter((p) => p.answers.some((a) => a.lie) && p.answers.some((a) => !a.lie));
/** Chance that a lie scores higher than a truth of the same person, both orders counting equally. */
const within = (f: (a: Answer) => number) => (p: readonly Teller[]) => {
  const one = (t: Teller): number => {
    const l = t.answers.filter((a) => a.lie).map(f);
    const h = t.answers.filter((a) => !a.lie).map(f);
    return mean(l.flatMap((x) => h.map((y) => (x > y ? 1 : x === y ? 0.5 : 0))));
  };
  return mean([true, false].map((first) => mean(p.filter((t) => t.lieFirst === first).map(one))));
};
/** Same, but each lie only meets the truth told in answer to the same question. */
const matched = (f: (a: Answer) => number) => (p: readonly Teller[]) =>
  mean(
    p.flatMap((t) =>
      t.answers
        .filter((a) => a.lie)
        .flatMap((l) => t.answers.filter((a) => !a.lie && a.about === l.about).map((h) => (f(l) > f(h) ? 1 : f(l) === f(h) ? 0.5 : 0))),
    ),
  );
const length = {
  people: all.length,
  answers: all.reduce((a, p) => a + p.answers.length, 0),
  shorter: ranged(all, (p) => 1 - within((a) => a.length)(p), 6),
  lessTalk: ranged(all, (p) => 1 - within((a) => a.talking)(p), 7),
  morePauses: ranged(all, within((a) => a.pauses), 8),
  sameQuestion: {
    shorter: ranged(all, (p) => 1 - matched((a) => a.length)(p), 9),
    lessTalk: ranged(all, (p) => 1 - matched((a) => a.talking)(p), 10),
    morePauses: ranged(all, matched((a) => a.pauses), 11),
  },
  byOrder: [false, true].map((first) => 1 - mean([...all].filter((t) => t.lieFirst === first).map((t) => {
    const l = t.answers.filter((a) => a.lie);
    const h = t.answers.filter((a) => !a.lie);
    return mean(l.flatMap((x) => h.map((y) => (x.length > y.length ? 1 : x.length === y.length ? 0.5 : 0))));
  }))),
};
console.log(`\nB. Length: ${length.people} people, ${length.answers} answers`);
console.log(`   the lie is the shorter answer       ${show(length.shorter)}   (truth first ${length.byOrder[0]!.toFixed(2)}, lie first ${length.byOrder[1]!.toFixed(2)})`);
console.log(`   the lie has less talking            ${show(length.lessTalk)}`);
console.log(`   the lie has more pauses             ${show(length.morePauses)}`);
const same = length.sameQuestion;
console.log(`   same question: shorter ${show(same.shorter)}, less talking ${show(same.lessTalk)}, more pauses ${show(same.morePauses)}`);

if (process.argv.includes('--save')) {
  writeFileSync(new URL('../src/data/timing.json', import.meta.url), `${JSON.stringify({ delay, length }, null, 1)}\n`);
}
