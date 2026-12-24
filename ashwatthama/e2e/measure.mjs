// Scores the whole camera path against the truth: a synthetic face with a known pulse, breath,
// blinks and speech goes in as video, through Google's face model, and the readings come out.
//
//   npm run e2e:truth -- 3 8     one run per seed, side by side (about a minute)
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const { chromium } = createRequire(import.meta.url)('playwright');
const seeds = process.argv.slice(2).length ? process.argv.slice(2) : ['3', '8'];
const PORT = 4180;
const server = spawn('npx', ['vite', '--port', String(PORT), '--strictPort', '--host', '127.0.0.1'], { cwd: root, stdio: 'ignore', detached: true });
const at = `http://127.0.0.1:${PORT}/e2e/reader.html`;
for (let i = 0; i < 50; i++) {
  if (await fetch(at).then((r) => r.ok, () => false)) break;
  await new Promise((r) => setTimeout(r, 200));
}
const script = readFileSync(new URL('./reader-check.js', import.meta.url), 'utf8');
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
await Promise.all(
  seeds.map(async (seed) => {
    const page = await browser.newPage({ viewport: { width: 660, height: 500 } });
    await page.goto(`${at}?cpu&seed=${seed}`);
    const r = await page.evaluate(script);
    console.log(
      [
        `Face ${seed}: ${r.seconds} s at ${r.fps} frames a second, ${r.missed} frames without a face`,
        `  pulse   ${r.pulse.measured} (really ${r.pulse.real}), average error ${r.pulse.mae}`,
        `  breath  ${r.breath.measured} (really ${r.breath.real}), read from the ${r.breath.source}`,
        `  blinks  ${r.blinks.hit} of ${r.blinks.real} found, ${r.blinks.found - r.blinks.hit} false`,
        `  answers started ${r.answers.map((a) => a.startErr).join(', ')} s and ended ${r.answers.map((a) => a.endErr).join(', ')} s from the truth`,
        `  head    ${r.yawCorr} correlation with the true turn`,
      ].join('\n'),
    );
  }),
);
await browser.close();
process.kill(-server.pid);
