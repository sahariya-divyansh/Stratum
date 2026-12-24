// Drives the production build in a real browser. Needs `npm run build` first and Playwright
// (`npm i -D playwright && npx playwright install chromium` if you don't have it).
//
//   npm run e2e            everything
//   npm run e2e -- camera  only checks whose name contains "camera"
//   SITE=https://… npm run e2e   the same checks against a deployed site
import { spawn, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const out = fileURLToPath(new URL('./out/', import.meta.url));
mkdirSync(out, { recursive: true });
const { chromium } = createRequire(import.meta.url)('playwright');
const PORT = 4179;
const SITE = process.env.SITE;
const URL_ = SITE ?? `http://127.0.0.1:${PORT}/`;

spawnSync('npx', ['rolldown', 'e2e/fake-camera.ts', '-f', 'iife', '-n', 'Fake', '-o', 'e2e/out/fake-camera.js'], { cwd: root, stdio: 'ignore' });
const server = !SITE && spawn('npx', ['vite', 'preview', '--port', String(PORT), '--strictPort', '--host', '127.0.0.1'], { cwd: root, stdio: 'ignore', detached: true });
for (let i = 0; i < 50 && !SITE; i++) {
  if (await fetch(URL_).then((r) => r.ok, () => false)) break;
  await new Promise((r) => setTimeout(r, 200));
}
const browser = await chromium.launch({
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
});

const PHONE = { width: 390, height: 844 };
const DESK = { width: 1280, height: 800 };
const assert = (ok, what) => {
  if (!ok) throw new Error(what);
};

async function open(path, viewport, before) {
  const page = await browser.newPage({ viewport });
  const problems = [];
  page.on('pageerror', (e) => problems.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error' && !/XNNPACK|GL Driver/.test(m.text())) problems.push(m.text());
  });
  if (before) await before(page);
  await page.goto(URL_ + path);
  return { page, problems };
}
const begin = async (page, n) => {
  await page.click(`.choice:nth-child(${n})`);
  if (n === 3) await page.click('#agree');
  await page.click('text=Use a simulated person');
  await page.click('.button:text-is("Begin"):not([disabled])', { timeout: 20000 });
};

const checks = {
  async 'landing page reads its simulated suspect'() {
    const { page, problems } = await open('', DESK);
    await page.waitForFunction(() => /Leans|Can't tell/.test(document.querySelector('.talk-reading')?.textContent ?? ''), null, { timeout: 45000 });
    const said = await page.textContent('.talk-reading');
    assert(/It was (a lie|the truth)/.test(said), `odd reading: ${said}`);
    return { page, problems, note: said };
  },
  async 'camera finds a face and the right pulse'() {
    const { page, problems } = await open('?cpu#/start', PHONE, async (p) => {
      await p.addInitScript({ path: `${out}fake-camera.js` });
      await p.addInitScript(() => {
        navigator.mediaDevices.getUserMedia = async () => {
          window.fake = window.fakeCamera(5);
          return window.fake.stream;
        };
      });
    });
    await page.click('.choice:nth-child(1)');
    await page.click('text=Turn on the camera');
    await page.waitForSelector('.checks li:nth-child(4).ok', { timeout: 60000 });
    await page.waitForTimeout(5000);
    const { shown, real, checks } = await page.evaluate(() => ({
      shown: Number(document.querySelector('.tile-pulse b').textContent),
      real: window.fake.log.slice(-150).reduce((a, x) => a + x.hr, 0) / 150,
      checks: [...document.querySelectorAll('.checks li')].map((l) => l.textContent),
    }));
    assert(Math.abs(shown - real) < 5, `showed ${shown}, really ${real.toFixed(1)}`);
    return { page, problems, note: `showed ${shown}, really ${real.toFixed(1)}; ${checks.join(' / ')}` };
  },
  async 'recorded video can be interviewed'() {
    const { page, problems } = await open('?cpu#/start', DESK, (p) => p.addInitScript({ path: `${out}fake-camera.js` }));
    await page.click('.choice:nth-child(3)');
    await page.click('#agree');
    await page.evaluate(async () => {
      // This checks the way through a recording. Compression wipes out life-size lips on a drawn face, so
      // this one speaks clearly; real/speech.ts covers real lips.
      const cam = window.fakeCamera(9, {}, undefined, 44);
      const rec = new MediaRecorder(cam.stream, { mimeType: 'video/webm', videoBitsPerSecond: 4e6 });
      const parts = [];
      rec.ondataavailable = (e) => parts.push(e.data);
      const done = new Promise((r) => (rec.onstop = r));
      rec.start();
      setTimeout(() => cam.who.ask({ lie: false, touchy: 0.2 }), 3000);
      await new Promise((r) => setTimeout(r, 13000));
      rec.stop();
      await done;
      cam.stream.getTracks().forEach((t) => t.stop());
      const box = new DataTransfer();
      box.items.add(new File(parts, 'talk.webm', { type: 'video/webm' }));
      const input = document.querySelector('input[type=file]');
      input.files = box.files;
      input.dispatchEvent(new Event('change'));
    });
    const film = '.film';
    await page.waitForSelector(film, { timeout: 30000 });
    await page.$eval(film, (v) => ((v.muted = true), v.play()));
    await page.click('.button:text-is("Begin"):not([disabled])', { timeout: 20000 });
    assert(await page.$eval(film, (v) => v.paused && v.currentTime < 0.5), 'did not rewind');
    await page.$eval(film, (v) => v.play());
    await page.waitForTimeout(3000);
    await page.click('.ask .button.big');
    await page.waitForSelector('.log li', { timeout: 30000 });
    return { page, problems, note: await page.textContent('.log li') };
  },
  async 'microphone finds a face and times the answer'() {
    const { page, problems } = await open('?cpu#/start', DESK, async (p) => {
      await p.addInitScript({ path: `${out}fake-camera.js` });
      await p.addInitScript(() => {
        // A buzzer for the pretend person's voice, switched by the audio clock so a busy page can't smear it.
        const voice = () => {
          const ctx = new AudioContext();
          const buzz = new OscillatorNode(ctx, { type: 'sawtooth', frequency: 180 });
          const loud = new GainNode(ctx, { gain: 0.0005 });
          const line = ctx.createMediaStreamDestination();
          buzz.connect(loud).connect(line);
          buzz.start();
          window.say = () => {
            const plan = window.fake.who.ask({ lie: false, touchy: 0 });
            const shift = window.fake.offset + ctx.currentTime - performance.now() / 1000;
            for (const s of plan.talk) {
              loud.gain.setTargetAtTime(0.2, s.a + shift, 0.004);
              loud.gain.setTargetAtTime(0.0005, s.b + shift, 0.004);
            }
            return plan;
          };
          return line.stream;
        };
        navigator.mediaDevices.getUserMedia = async (c) => {
          if (c.audio) return voice();
          window.fake = window.fakeCamera(5);
          return window.fake.stream;
        };
        const real = URL.createObjectURL;
        URL.createObjectURL = (b) => {
          if (b.type === 'application/json') window.saved = b;
          return real.call(URL, b);
        };
      });
    });
    await page.click('.choice:nth-child(3)');
    await page.click('#agree');
    await page.click('#listen');
    await page.click('text=Use the front camera');
    await page.waitForSelector('.checks li:nth-child(1).ok', { timeout: 40000 });
    await page.evaluate(() => void window.say());
    await page.waitForSelector('.checks li:nth-child(5).ok:text("Voice heard")', { timeout: 15000 });
    // Someone still talking when you tap has started answering, so let the first answer end.
    await page.waitForFunction(() => window.fake.who.t > window.fake.who.plan.end + 3, null, { timeout: 40000 });
    await page.click('.button:text-is("Begin"):not([disabled])');
    await page.click('.ask .button.big');
    // Everything below is on the page's own clock, so slow test steps don't count as slow answers.
    const plan = await page.evaluate(() => {
      const { talk, start, end } = window.say();
      return { start: start + window.fake.offset, end: end + window.fake.offset, quiet: 1 - talk.reduce((a, s) => a + s.b - s.a, 0) / (end - start) };
    });
    await page.waitForSelector('.log li', { timeout: 40000 });
    await page.click('button:text-is("Finish")');
    await page.click('text=Save the numbers');
    const [a] = JSON.parse(await page.evaluate(() => window.saved.text())).answers;
    const off = { start: a.moment.start - plan.start, end: a.moment.end - plan.end, quiet: (a.features.pauses?.x ?? NaN) - plan.quiet };
    const note = `start off by ${off.start.toFixed(2)} s, end by ${off.end.toFixed(2)} s, share of silence by ${off.quiet.toFixed(2)}`;
    assert(Math.abs(off.start) < 0.2 && Math.abs(off.end) < 0.2 && Math.abs(off.quiet) < 0.12, note);
    return { page, problems, note };
  },
  async 'camera refusal is explained'() {
    const { page, problems } = await open('#/start', PHONE, (p) =>
      p.addInitScript(() => {
        navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException('no', 'NotAllowedError'));
      }),
    );
    await page.click('.choice:nth-child(1)');
    await page.click('text=Turn on the camera');
    await page.waitForSelector('text=The browser blocked the camera', { timeout: 10000 });
    assert(await page.isVisible('text=Turn on the camera'), 'no way to try again');
    return { page, problems };
  },
  async 'hidden word test finishes'() {
    const { page, problems } = await open('?pace=20#/start', PHONE);
    await begin(page, 1);
    await page.click('text=Shorter and less sure');
    await page.waitForSelector('.bars li', { timeout: 60000 });
    const total = await page.$$eval('.bars b', (b) => b.reduce((a, x) => a + parseInt(x.textContent, 10), 0));
    assert(Math.abs(total - 100) <= 4, `chances add up to ${total}`);
    return { page, problems, note: await page.textContent('.result h2') };
  },
  async 'practice test finishes'() {
    const { page, problems } = await open('?pace=24#/start', DESK);
    await begin(page, 2);
    await page.waitForSelector('.result h2', { timeout: 90000 });
    return { page, problems, note: await page.textContent('.result h2') };
  },
  async 'interview asks for consent, reads, and reports'() {
    const { page, problems } = await open('?pace=16#/start', PHONE);
    await page.click('.choice:nth-child(3)');
    await page.click('text=Use a simulated person');
    assert(await page.isVisible('text=Tick the box first'), 'started without consent');
    await page.click('#agree');
    await page.click('text=Use a simulated person');
    await page.click('.button:text-is("Begin"):not([disabled])', { timeout: 20000 });
    for (let i = 1; i <= 7; i++) {
      // Two of the five opening questions and the second real one are surprises.
      assert((await page.isChecked('#sudden')) === [3, 5, 7].includes(i), `question ${i} is marked wrongly`);
      await page.click('.ask .button.big:text("I’ve asked it")', { timeout: 30000 });
      await page.waitForSelector(`.log li:nth-child(${i})`, { timeout: 40000 });
    }
    const wide = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    assert(wide <= 0, `the interview is ${wide}px too wide for a phone`);
    await page.click('button:text-is("Finish")');
    await page.waitForSelector('.result .log-full li');
    return { page, problems, note: await page.textContent('.result h2') };
  },
  async 'every page fits a phone'() {
    const { page, problems } = await open('', PHONE);
    // From the narrowest phones still in use up to current ones.
    for (const width of [320, 360, 390]) {
      await page.setViewportSize({ width, height: 800 });
      for (const r of ['', 'start', 'accuracy', 'research', 'sensors']) {
        await page.evaluate((x) => (location.hash = `#/${x}`), r);
        await page.waitForTimeout(300);
        const wide = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
        assert(wide <= 0, `/${r} is ${wide}px too wide at ${width}px`);
        const bar = await page.evaluate(() => {
          const [home, nav] = document.querySelector('.bar').children;
          return nav.getBoundingClientRect().left - home.getBoundingClientRect().right;
        });
        assert(bar >= 6, `the menu runs into the name at ${width}px`);
      }
    }
    return { page, problems };
  },
  async 'live simulator runs'() {
    const { page, problems } = await open('#/accuracy', DESK);
    await page.click('text=Interview 100 simulated people');
    await page.waitForFunction(() => document.querySelectorAll('.lab-lane i').length >= 8, null, { timeout: 60000 });
    return { page, problems, note: await page.textContent('.lab-tally') };
  },
};

const want = process.argv.slice(2);
const list = Object.entries(checks).filter(([n]) => !want.length || want.some((w) => n.includes(w)));
let failed = 0;
async function check([name, run]) {
  const t = Date.now();
  try {
    const { page, problems, note } = await run();
    await page.close();
    assert(!problems.length, `errors on the page: ${problems.slice(0, 3).join(' | ')}`);
    console.log(`ok    ${name} (${((Date.now() - t) / 1000).toFixed(0)} s)${note ? `\n      ${note}` : ''}`);
  } catch (e) {
    failed++;
    console.log(`FAIL  ${name}\n      ${String(e.message).split('\n')[0]}`);
  }
}
// Reading a face in software needs a processor to itself. On a crowded machine the camera drops to a
// few frames a second, and the app rightly refuses to read a pulse from that.
const live = /finds a face|recorded video/;
for (const job of list.filter(([n]) => live.test(n))) await check(job);
const queue = list.filter(([n]) => !live.test(n));
await Promise.all(
  Array.from({ length: 3 }, async () => {
    for (let job; (job = queue.shift()); ) await check(job);
  }),
);
await browser.close();
if (server) process.kill(-server.pid);
console.log(failed ? `${failed} of ${list.length} failed` : `All ${list.length} passed`);
process.exit(failed ? 1 : 0);
