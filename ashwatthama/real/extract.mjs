// Runs video files through the app's face reader and saves the numbers it measures (never pictures).
//
//   node real/extract.mjs <folder of videos> <folder for results> [browsers side by side, 4] [face points to keep, 13,14,…]
//
// If a file called <video>.times sits next to a video, it holds the true time of every frame in seconds,
// one a line, and only those frames are read.
//
// Needs ffmpeg and Playwright. Built for the Real-life Trial dataset (Pérez-Rosas et al. 2015), which
// you can download from the University of Michigan. It is not included here.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const [folder, results, side = '4', keep = ''] = process.argv.slice(2);
const points = keep ? keep.split(',').map(Number) : [];
const root = fileURLToPath(new URL('..', import.meta.url));
const { chromium } = createRequire(import.meta.url)('playwright');
mkdirSync(results, { recursive: true });
const videos = readdirSync(folder, { recursive: true })
  .filter((f) => /\.(mp4|webm|mov|mpg|avi)$/i.test(f))
  .sort()
  .map((f) => join(folder, f))
  .filter((f) => !existsSync(join(results, `${basename(f)}.json`)));

const WIDTH = 640;
function shape(file) {
  const o = JSON.parse(spawnSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height,avg_frame_rate', '-of', 'json', file]).stdout);
  const s = o.streams[0];
  const [a, b] = s.avg_frame_rate.split('/').map(Number);
  const k = Math.min(1, WIDTH / s.width);
  const size = { w: 2 * Math.round((s.width * k) / 2), h: 2 * Math.round((s.height * k) / 2) };
  if (!existsSync(`${file}.times`)) return { ...size, fps: Math.min(30, a / (b || 1)) };
  const times = readFileSync(`${file}.times`, 'utf8').trim().split(/\s+/).map(Number);
  return { ...size, fps: (times.length - 1) / (times.at(-1) - times[0]), times };
}

const frames = createServer((req, res) => {
  const { file, w, h, fps, frames } = JSON.parse(decodeURIComponent(req.url.slice(1)));
  res.setHeader('Access-Control-Allow-Origin', '*');
  const size = `scale=${w}:${h}:flags=area`;
  const which = frames ? ['-vf', size, '-fps_mode', 'passthrough', '-frames:v', String(frames)] : ['-vf', `fps=${fps},${size}`];
  const ff = spawn('ffmpeg', ['-v', 'error', '-i', file, ...which, '-f', 'rawvideo', '-pix_fmt', 'rgba', '-']);
  ff.stdout.pipe(res);
}).listen(0, '127.0.0.1');
await new Promise((r) => frames.once('listening', r));
const port = 4201;
const server = spawn('npx', ['vite', '--port', String(port), '--strictPort', '--host', '127.0.0.1'], { cwd: root, stdio: 'ignore', detached: true });
const page_ = `http://127.0.0.1:${port}/real/extract.html`;
for (let i = 0; i < 60; i++) {
  if (await fetch(page_).then((r) => r.ok, () => false)) break;
  await new Promise((r) => setTimeout(r, 200));
}
const queue = [...videos];
let done = 0;
const began = Date.now();
await Promise.all(
  Array.from({ length: Number(side) }, async () => {
    const browser = await chromium.launch();
    const page = await browser.newPage();
    await page.goto(page_);
    await page.waitForFunction('window.isReady');
    for (let file; (file = queue.shift()); ) {
      const { times, ...s } = shape(file);
      const url = `http://127.0.0.1:${frames.address().port}/${encodeURIComponent(JSON.stringify({ file, ...s, frames: times?.length }))}`;
      const samples = await page.evaluate(([u, w, h, fps, p, t]) => window.extract(u, w, h, fps, p, t), [url, s.w, s.h, s.fps, points, times]);
      writeFileSync(join(results, `${basename(file)}.json`), JSON.stringify({ ...s, samples }));
      const seen = samples.filter((x) => x.ok).length;
      console.log(`${++done}/${videos.length} ${basename(file)}: ${samples.length} frames, face in ${Math.round((100 * seen) / samples.length)}%, ${Math.round((Date.now() - began) / 1000)} s so far`);
    }
    await browser.close();
  }),
);
frames.close();
process.kill(-server.pid);
process.exit(0);
