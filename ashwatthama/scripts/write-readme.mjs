// Fills the numbers in README.md from src/data/results.json, so they always match the last run.
import { readFile, writeFile } from 'node:fs/promises';

const r = JSON.parse(await readFile(new URL('../src/data/results.json', import.meta.url), 'utf8'));
const pct = (s) => `${Math.round(100 * s.p)}%`;
const band = (s) => `${pct(s)} (${Math.round(100 * s.lo)} to ${Math.round(100 * s.hi)})`;
const T = r.topics;
const P = r.practice;
const H = r.hidden;
const row = (name, t) => `| ${name} | ${band(t.accuracy)} | ${pct(t.speaks)} | ${pct(t.right)} | ${pct(t.honestFlagged)} |`;

const table = [
  `Measured on ${r.people.toLocaleString('en')} simulated people. Ranges are 95% confidence.`,
  '',
  '| Interview, 5 known answers and 4 real ones | Right side of a coin flip | Gives a verdict | Right when it does | Honest people flagged |',
  '|---|---|---|---|---|',
  row('Typical room', T.interview),
  row('Good light, sitting still', T['interview.good']),
  row('Dim room, handheld phone', T['interview.poor']),
  row('After 24 practice questions with the same person', P['practice.24'].after),
  row('With a finger sensor and detail rating', T['interview.sensors']),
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
