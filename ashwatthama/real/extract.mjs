// Runs video files through the app's face reader and saves the numbers it measures (never pictures).
//
//   node real/extract.mjs <folder of videos> <folder for results> [part/parts]
//
// Needs ffmpeg and Playwright. Built for the Real-life Trial dataset (Pérez-Rosas et al. 2015), which
// you can download from the University of Michigan. It is not included here.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const [folder, results, part = '1/1'] = process.argv.slice(2);
const [mine, parts] = part.split('/').map(Number);
const root = fileURLToPath(new URL('..', import.meta.url));
const { chromium } = createRequire(import.meta.url)('playwright');
mkdirSync(results, { recursive: true });
const videos = readdirSync(folder, { recursive: true })
  .filter((f) => /\.(mp4|webm|mov)$/i.test(f))
  .sort()
  .filter((_, i) => i % parts === mine - 1)
  .map((f) => join(folder, f));

const WIDTH = 640;
function shape(file) {
  const o = JSON.parse(spawnSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height,avg_frame_rate', '-of', 'json', file]).stdout);
  const s = o.streams[0];
  const [a, b] = s.avg_frame_rate.split('/').map(Number);
  const k = Math.min(1, WIDTH / s.width);
  return { w: 2 * Math.round((s.width * k) / 2), h: 2 * Math.round((s.height * k) / 2), fps: Math.min(30, a / (b || 1)) };
}

const frames = createServer((req, res) => {
  const { file, w, h, fps } = JSON.parse(decodeURIComponent(req.url.slice(1)));
  res.setHeader('Access-Control-Allow-Origin', '*');
  const ff = spawn('ffmpeg', ['-v', 'error', '-i', file, '-vf', `fps=${fps},scale=${w}:${h}:flags=area`, '-f', 'rawvideo', '-pix_fmt', 'rgba', '-']);
  ff.stdout.pipe(res);
}).listen(0, '127.0.0.1');
await new Promise((r) => frames.once('listening', r));
const port = 4200 + mine;
const server = spawn('npx', ['vite', '--port', String(port), '--strictPort', '--host', '127.0.0.1'], { cwd: root, stdio: 'ignore', detached: true });
const page_ = `http://127.0.0.1:${port}/real/extract.html`;
for (let i = 0; i < 60; i++) {
  if (await fetch(page_).then((r) => r.ok, () => false)) break;
  await new Promise((r) => setTimeout(r, 200));
}
const browser = await chromium.launch();
const page = await browser.newPage();
await page.goto(page_);
await page.waitForFunction('window.isReady');
for (const [i, file] of videos.entries()) {
  const save = join(results, `${basename(file)}.json`);
  if (existsSync(save)) continue;
  const s = shape(file);
  const began = Date.now();
  const url = `http://127.0.0.1:${frames.address().port}/${encodeURIComponent(JSON.stringify({ file, ...s }))}`;
  const samples = await page.evaluate(([u, w, h, fps]) => window.extract(u, w, h, fps), [url, s.w, s.h, s.fps]);
  writeFileSync(save, JSON.stringify({ ...s, samples }));
  const seen = samples.filter((x) => x.ok).length;
  console.log(`${i + 1}/${videos.length} ${basename(file)}: ${samples.length} frames, face in ${Math.round((100 * seen) / samples.length)}%, ${((Date.now() - began) / samples.length).toFixed(0)} ms a frame`);
}
await browser.close();
frames.close();
process.kill(-server.pid);
process.exit(0);
