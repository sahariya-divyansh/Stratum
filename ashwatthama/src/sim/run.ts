/**
 * Runs every experiment across all processors and writes src/data/results.json.
 *
 *   npm run simulate             the full set
 *   npm run simulate -- hidden   only experiments whose name contains "hidden" ("hidden=" for exactly that)
 *   npm run simulate -- --quick  a tenth of the people, to check that things run
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { fileURLToPath } from 'node:url';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { JOBS } from './experiments.ts';
import { summarise } from './summary.ts';

const CHUNK = 20;
const SEED = 20261224;

const seedFor = (job: number, i: number): number => (SEED + job * 7_000_003 + i * 104_729) >>> 0;

if (isMainThread) {
  const args = process.argv.slice(2);
  const quick = args.includes('--quick');
  const want = args.filter((a) => !a.startsWith('--'));
  const jobs = JOBS.map((j, id) => ({ ...j, id, n: quick ? Math.max(20, Math.round(j.n / 10)) : j.n })).filter(
    (j) => !want.length || want.some((w) => (w.endsWith('=') ? j.name === w.slice(0, -1) : j.name.includes(w))),
  );
  const queue = jobs.flatMap((j) =>
    Array.from({ length: Math.ceil(j.n / CHUNK) }, (_, k) => ({ id: j.id, from: k * CHUNK, to: Math.min(j.n, (k + 1) * CHUNK) })),
  );
  const total = queue.length;
  const rows = new Map<string, unknown[]>(jobs.map((j) => [j.name, []]));
  const cache = new URL('../../node_modules/.cache/ashwatthama/', import.meta.url);
  mkdirSync(cache, { recursive: true });
  const began = Date.now();
  let done = 0;
  const workers = Math.min(availableParallelism(), queue.length);
  await Promise.all(
    Array.from({ length: workers }, () =>
      new Promise<void>((resolve, reject) => {
        const w = new Worker(fileURLToPath(import.meta.url), { workerData: { ids: jobs.map((j) => j.id) } });
        const next = (): void => {
          const c = queue.shift();
          if (c) w.postMessage(c);
          else void w.terminate().then(() => resolve());
        };
        w.on('message', (m: { id: number; from: number; rows: unknown[] }) => {
          const list = rows.get(JOBS[m.id]!.name)!;
          m.rows.forEach((r, k) => (list[m.from + k] = r));
          if (++done % 40 === 0) console.log(`${done}/${total} batches, ${Math.round((Date.now() - began) / 1000)} s`);
          next();
        });
        w.on('error', reject);
        next();
      }),
    ),
  );
  for (const [name, list] of rows) writeFileSync(new URL(`${name}${quick ? '.quick' : ''}.json`, cache), JSON.stringify(list));
  console.log(`Simulated ${jobs.reduce((a, j) => a + j.n, 0)} people in ${Math.round((Date.now() - began) / 1000)} s`);

  // Combine with earlier results, so single experiments can be re-run on their own.
  const all: Record<string, unknown[]> = {};
  for (const j of JOBS) {
    try {
      all[j.name] = JSON.parse(readFileSync(new URL(`${j.name}${quick ? '.quick' : ''}.json`, cache), 'utf8')) as unknown[];
    } catch {
      console.log(`No results yet for ${j.name}`);
    }
  }
  const summary = summarise(all);
  if (!quick) writeFileSync(new URL('../data/results.json', import.meta.url), `${JSON.stringify(summary, null, 1)}\n`);
  console.log(JSON.stringify(summary, null, 1));
} else {
  void workerData;
  parentPort!.on('message', ({ id, from, to }: { id: number; from: number; to: number }) => {
    const out: unknown[] = [];
    for (let i = from; i < to; i++) out.push(JOBS[id]!.run(seedFor(id, i), i));
    parentPort!.postMessage({ id, from, rows: out });
  });
}
