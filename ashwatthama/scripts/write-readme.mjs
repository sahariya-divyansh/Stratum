// Fills the numbers in README.md from src/data/results.json, so they always match the last run.
import { readFile, writeFile } from 'node:fs/promises';

const r = JSON.parse(await readFile(new URL('../src/data/results.json', import.meta.url), 'utf8'));
const real = JSON.parse(await readFile(new URL('../src/data/real.json', import.meta.url), 'utf8'));
const timing = JSON.parse(await readFile(new URL('../src/data/timing.json', import.meta.url), 'utf8'));
const speech = JSON.parse(await readFile(new URL('../src/data/speech.json', import.meta.url), 'utf8'));
const pulse = JSON.parse(await readFile(new URL('../src/data/pulse.json', import.meta.url), 'utf8'));
const pct = (s) => `${Math.round(100 * s.p)}%`;
const band = (s) => `${pct(s)} (${Math.round(100 * s.lo)} to ${Math.round(100 * s.hi)})`;
const T = r.topics;
const P = r.practice;
const H = r.hidden;
const row = (name, t) => `| ${name} | ${band(t.accuracy)} | ${pct(t.speaks)} | ${pct(t.right)} | ${pct(t.honestFlagged)} |`;

const seen = (x) => `${Math.round(100 * x.accuracy)}% (${x.accuracyRange.map((v) => Math.round(100 * v)).join(' to ')})`;
const whole = (x) => `${Math.round(100 * x)}%`;
const sign = ([p, lo, hi]) => `${whole(p)} (${Math.round(100 * lo)} to ${Math.round(100 * hi)})`;
const same = timing.length.sameQuestion;
const table = [
  '**On real lies, no better than a coin flip.** 121 clips of court testimony from the',
  '[Real-life Trial dataset](https://doi.org/10.1145/2818346.2820758) went through the app\'s own face reader.',
  `${real.clips} showed a face well enough to measure. The analysis was committed before any result was seen.`,
  '',
  '| Real court testimony | Right side of a coin flip |',
  '|---|---|',
  `| Published signs, nothing learned | ${seen(real.results[0])} |`,
  `| Learned, tested on people it never met | ${seen(real.results[1])} |`,
  `| Learned, same people in training and testing (not a fair test) | ${seen(real.results[2])} |`,
  '',
  `It was a harder test than using the app: no known-true answers to compare with, a pulse in only ${real.pulse} clips,`,
  'and verdicts that are not always the truth. It is still the only test of the whole camera on real lies.',
  '',
  '**Timing is what held up.** Two teams published experiments in 2026 where people were told to lie or to be',
  `honest: [${timing.delay.people} people](https://doi.org/10.5281/zenodo.23689425) and [${timing.length.people} people](https://doi.org/10.5281/zenodo.24387696). They timed the answers, so this`,
  'tests the signs and not the app.',
  '',
  '| When people lied | How often (50% is useless) |',
  '|---|---|',
  `| Slower than honest people on surprise questions | ${sign(timing.delay.surprise)} |`,
  `| Slower than honest people on questions they expected | ${sign(timing.delay.expected)} |`,
  `| Shorter answer than their own truth, same question | ${sign(same.shorter)} |`,
  `| More silence than their own truth, same question | ${sign(same.morePauses)} |`,
  '',
  `**It can tell when real people talk.** Checked on ${speech.people} people reading sentences with every word timed`,
  '([GRID](https://doi.org/10.5281/zenodo.3625687)) and on longer narration ([AVbook](https://doi.org/10.1121/10.0019460)).',
  '',
  '| On people it was not tuned on | Watching lips | With the microphone |',
  '|---|---|---|',
  `| Sentences noticed | ${whole(speech.lips.noticed)} | ${whole(speech.ear.noticed)} |`,
  `| Start of speech, off by | ${speech.lips.start.toFixed(2)} s | ${speech.ear.start.toFixed(2)} s |`,
  `| Longer pauses noticed | ${whole(speech.lips.pausesSeen)} | ${whole(speech.ear.pausesSeen)} |`,
  '',
  `**It can read a real pulse.** ${pulse.people} people on a webcam with a sensor on their finger`,
  '([MCD-rPPG](https://doi.org/10.1145/3746027.3758255)), none of them used to tune it.',
  '',
  '| Off by, in beats a minute | Average | Middle |',
  '|---|---|---|',
  `| When it trusts itself, ${whole(pulse.trusted.share)} of clips | ${pulse.trusted.error.toFixed(1)} | ${pulse.trusted.middle.toFixed(1)} |`,
  `| All clips | ${pulse.ours[0].toFixed(1)} | ${pulse.middle.toFixed(1)} |`,
  `| Textbook method, all clips | ${pulse.textbook[0].toFixed(1)} | ${pulse.textbookMiddle.toFixed(1)} |`,
  '',
  `**On simulated people, better than that.** Measured on ${r.people.toLocaleString('en')} simulated people. Ranges are 95% confidence.`,
  '',
  '| Interview, 5 known answers and 4 real ones | Right side of a coin flip | Gives a verdict | Right when it does | Honest people flagged |',
  '|---|---|---|---|---|',
  row('Typical room', T.interview),
  row('Good light, sitting still', T['interview.good']),
  row('Dim room, handheld phone', T['interview.poor']),
  row('After 24 practice questions with the same person', P['practice.24'].after),
  row('With the microphone on', T['interview.voice']),
  row('With microphone, finger sensor and detail rating', T['interview.sensors']),
  row('Lying leaves no trace (control)', T['strength.0']),
  row('The published effect sizes are wrong', T['wrong-table']),
  row('Someone cheating the known questions', T.countermeasure),
  '',
  '| Hidden word, one of six (guessing gets 17%) | Finds it |',
  '|---|---|',
  `| 3 rounds, 3½ minutes | ${band(H['hidden.short'].found)} |`,
  `| 5 rounds, 5½ minutes | ${band(H.hidden.found)} |`,
  `| 5 rounds with a finger sensor | ${band(H['hidden.sensor'].found)} |`,
  '',
  `With no word in mind at all, it called a standout ${pct(H['hidden.innocent'].standout)} of the time. The design target is 5%.`,
].join('\n');

const file = new URL('../README.md', import.meta.url);
const text = await readFile(file, 'utf8');
const next = text.replace(/(<!-- results -->)[\s\S]*?(<!-- \/results -->)/, `$1\n${table}\n$2`);
if (next === text && !text.includes(table)) throw new Error('README.md has no results section');
await writeFile(file, next);
console.log('README.md numbers updated');
