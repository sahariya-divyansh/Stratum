// Runs in the page: asks three questions, then scores what the camera path measured against the truth.
(async () => {
  const D = await import('/src/engine/dsp.ts'), P = await import('/src/engine/pulse.ts'), B = await import('/src/engine/breath.ts'), E = await import('/src/engine/eyes.ts');
  const wait = (s) => new Promise((r) => setTimeout(r, 1000 * s));
  const { host, cam } = window; const answers = [];
  while (host.rec.n < 20) await wait(0.2);
  await wait(20);
  for (let k = 0; k < 3; k++) {
    host.ask('known', 'q' + k); const plan = cam.who.ask({ lie: false, touchy: 0.2 }); const ask = host.rec.last; const offset = cam.offset;
    for (let i = 0; i < 130; i++) { await wait(0.15); const w = host.watch(); if (w.phase === 'done') break; if (w.since > 22) host.closeAnswer(); }
    const a = host.finishAnswer(); answers.push({ startErr: +(a.moment.start - (plan.start + offset)).toFixed(2), endErr: +(a.moment.end - (plan.end + offset)).toFixed(2), rel: +(a.features.pulse?.rel ?? 0).toFixed(2) }); await wait(1);
  }
  const rec = host.rec, t = rec.view('t');
  const p = P.analysePulse(t, rec.skin(), rec.first, rec.last), b = B.analyseBreath(t, rec.view('chest'), rec.view('bob'), rec.first, rec.last);
  const log = cam.log.filter((x) => x.t >= rec.first && x.t <= rec.last);
  const errs = Array.from(p.rate.t, (at, i) => Math.abs(p.rate.f[i] - D.mean(log.filter((x) => Math.abs(x.t - at) < 2).map((x) => x.hr))));
  const found = E.findBlinks(t, rec.view('open'), rec.view('shut')), real = cam.who.truth.blinks.map((x) => x + cam.offset).filter((x) => x > rec.first + 0.3 && x < rec.last - 0.5);
  const hit = real.filter((x) => found.some((f) => Math.abs(f.t - x) < 0.3)).length;
  const yaw = rec.view('yaw'); const ty = D.resample(log.map((x) => x.t), log.map((x) => x.yaw), t[0], t[t.length - 1], 10), my = D.resample(t, yaw, t[0], t[t.length - 1], 10);
  const mx = D.mean(ty), mm = D.mean(my); let sxy = 0, sxx = 0, syy = 0; for (let i = 0; i < ty.length; i++) { sxy += (ty[i] - mx) * (my[i] - mm); sxx += (ty[i] - mx) ** 2; syy += (my[i] - mm) ** 2; }
  return { fps: +rec.fps().toFixed(1), seconds: Math.round(rec.last - rec.first), missed: rec.missed, pulse: { measured: +D.mean(p.rate.f).toFixed(1), real: +D.mean(log.map((x) => x.hr)).toFixed(1), mae: +D.mean(errs).toFixed(2), conf: +D.mean(p.rate.conf).toFixed(2) },
    breath: { measured: +D.median(b.rate.f).toFixed(1), real: +D.median(log.map((x) => x.breath)).toFixed(1), quality: +b.quality.toFixed(2), source: b.source }, blinks: { real: real.length, found: found.length, hit }, yawCorr: +(sxy / Math.sqrt(sxx * syy)).toFixed(3), yawSlope: +(sxy / sxx).toFixed(2), answers,
    levels: Object.fromEntries(['open', 'shut', 'press', 'browDown', 'browUp', 'smile', 'cheek', 'lip', 'luma', 'size'].map((c) => [c, [D.median(rec.view(c)).toFixed(3), D.mad(rec.view(c)).toFixed(3)]])) };
})()
