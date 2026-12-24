/** Prints results.json (or the quick run) as a compact table: `node src/sim/print.ts [--quick]`. */
import { readFileSync } from 'node:fs';
import { JOBS } from './experiments.ts';
import { summarise, type Share } from './summary.ts';

const quick = process.argv.includes('--quick');
const all: Record<string, unknown[]> = {};
for (const j of JOBS) {
  try {
    const f = new URL(`../../node_modules/.cache/ashwatthama/${j.name}${quick ? '.quick' : ''}.json`, import.meta.url);
    all[j.name] = JSON.parse(readFileSync(f, 'utf8')) as unknown[];
  } catch {
    // Not run yet.
  }
}
const r = summarise(all);
const s = (x: Share): string => `${(100 * x.p).toFixed(0)}% (${(100 * x.lo).toFixed(0)}-${(100 * x.hi).toFixed(0)})`;
const line = (name: string, t: (typeof r.topics)[string]): void =>
  console.log(
    `${name.padEnd(26)} n ${String(t.n).padEnd(5)} acc ${s(t.accuracy)}  AUC ${t.auc.toFixed(2)}  speaks ${s(t.speaks)}  right ${s(t.right)}  honest flagged ${s(t.honestFlagged)}${t.single ? `  one answer ${s(t.single)}` : ''}`,
  );
for (const [k, t] of Object.entries(r.topics)) line(k, t);
for (const [k, p] of Object.entries(r.practice)) {
  line(`${k} before`, p.before);
  line(`${k} after`, p.after);
}
for (const [k, h] of Object.entries(r.hidden)) console.log(`${k.padEnd(26)} n ${String(h.n).padEnd(5)} found ${s(h.found)}  beats shuffle test ${s(h.standout)}`);
for (const [k, p] of Object.entries(r.pulse)) console.log(`${k.padEnd(26)} ours ${p.ours.toFixed(1)}  textbook ${p.textbook.toFixed(1)}  ${p.byTone.map((t) => `${t.name} ${t.ours.toFixed(1)}`).join(', ')}`);
console.log('calibration', r.calibration.map((c) => `${(100 * c.said).toFixed(0)}->${s(c.happened)}`).join('  '));
