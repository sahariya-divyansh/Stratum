import { CameraSource } from '../camera/camera.ts';
import { CUES } from '../engine/evidence.ts';
import type { Answer } from '../engine/host.ts';
import type { Reading } from '../engine/fusion.ts';
import { WARM_UP, advise } from '../engine/strategist.ts';
import { h, pct } from './dom.ts';
import { recall } from './memory.ts';
import type { Readouts } from './readouts.ts';
import type { Sitting } from './session.ts';
import { Wheel } from './wheel.ts';
import { capital, headline, innocent, reasons, strength } from './words.ts';

/** The person asking drives; the engine finds the answers and keeps the running reading. */
export async function runInterview(s: Sitting, readouts: Readouts | null): Promise<void> {
  const { rig, signal } = s;
  const saved = recall().effects;
  if (saved && !s.sim) await rig.call('setEffects', saved);
  else await rig.call('setEffects', {});
  const film = s.source instanceof CameraSource && s.source.recorded ? s.source.video : null;

  const answers: Answer[] = [];
  let sinceKnown = 0;
  let kind = 'known' as 'known' | 'topic';
  let last: Reading | null = null;
  let detail: number | undefined;
  let simLying = false;

  const wheel = new Wheel();
  rig.parts.add(wheel);
  rig.stage.onBeat = () => wheel.beat();
  signal.addEventListener('abort', () => {
    rig.parts.delete(wheel);
    rig.stage.onBeat = null;
  });

  const tip = h('p', { class: 'tip' });
  const example = h('p', { class: 'tip-example' });
  const why = h('p', { class: 'note' });
  const text = h('input', { type: 'text', class: 'ask-text', placeholder: 'Write the question down (optional)', maxlength: 160, 'aria-label': 'Question' });
  const known = h('button', { class: 'seg', 'aria-pressed': true }, 'I know the answer');
  const topic = h('button', { class: 'seg', 'aria-pressed': false }, 'I want to find out');
  const sudden = h('input', { type: 'checkbox', id: 'sudden' });
  const main = h('button', { class: 'button big' });
  const state = h('p', { class: 'ask-state', role: 'status' });
  const slider = h('input', { type: 'range', min: 0, max: 10, step: 1, value: 5, id: 'detail' });
  const rate = h('div', { class: 'rate', hidden: true }, h('label', { for: 'detail' }, 'How much detail did they give?'), slider, h('div', { class: 'rate-ends' }, h('span', {}, 'Almost none'), h('span', {}, 'A lot')));
  slider.addEventListener('input', () => {
    detail = Number(slider.value);
  });
  const reading = h('div', { class: 'reading' });
  const log = h('ol', { class: 'log' });
  const finish = h('button', { class: 'button quiet' }, 'Finish');

  const choose = (k: 'known' | 'topic'): void => {
    kind = k;
    known.setAttribute('aria-pressed', String(k === 'known'));
    topic.setAttribute('aria-pressed', String(k === 'topic'));
  };
  known.addEventListener('click', () => choose('known'));
  topic.addEventListener('click', () => choose('topic'));

  const coach = (): void => {
    const nKnown = answers.filter((a) => a.kind === 'known').length;
    const nTopic = answers.length - nKnown;
    const a = advise(nKnown, sinceKnown, nTopic, last);
    tip.textContent = a.tip;
    example.textContent = `“${a.example}”`;
    why.textContent = a.why;
    choose(a.kind);
    sudden.checked = a.surprise;
  };

  const paint = (): void => {
    const r = last;
    wheel.set(r && !r.blocked ? r.p : null);
    const nKnown = answers.filter((a) => a.kind === 'known').length;
    reading.replaceChildren(
      h('p', { class: 'reading-head' }, r ? headline(r) : nKnown < WARM_UP ? 'Learning their normal' : 'Ready for a real question'),
      h('p', { class: 'reading-sure' }, r ? strength(r) : `${nKnown} known ${nKnown === 1 ? 'answer' : 'answers'} so far`),
      ...(r && !r.blocked
        ? [
            h(
              'ul',
              { class: 'why' },
              ...reasons(r).map((x) =>
                h('li', { class: `to-${x.toward}`, style: { '--p': String(x.share) } }, h('span', {}, capital(x.text)), h('i', {}), h('small', {}, x.toward === 'lie' ? 'toward a lie' : 'toward the truth')),
              ),
            ),
            ...(r.verdict === 'lie' ? [h('p', { class: 'note' }, innocent(r))] : []),
          ]
        : []),
    );
  };

  const list = (): void => {
    log.replaceChildren(
      ...answers.map((a) =>
        h('li', { class: a.alone && !a.alone.blocked ? `was-${a.alone.verdict}` : 'was-known' }, h('span', {}, a.label), h('b', {}, a.kind === 'known' ? 'Known true' : a.alone!.blocked ? 'Unread' : headline(a.alone))),
      ),
    );
    log.scrollTop = log.scrollHeight;
  };

  s.root.classList.add('is-interview');
  const place = (): void => {
    const { innerWidth: w, innerHeight: hgt } = window;
    rig.stage.layout(w >= 900 ? { x: 0.52, y: 0.38, unit: hgt * 0.34 } : { x: 0.27, y: 0.185, unit: Math.min(w * 0.36, hgt * 0.16) });
  };
  place();
  addEventListener('resize', place);
  signal.addEventListener('abort', () => removeEventListener('resize', place));

  s.show(
    readouts?.lines,
    readouts?.el,
    h(
      'div',
      { class: 'panel ask' },
      film ?? h('div', { class: 'ask-tip' }, tip, example, why),
      h('div', { class: 'segs', role: 'group', 'aria-label': 'Do you already know the answer?' }, known, topic),
      h('label', { class: 'agree', for: 'sudden' }, sudden, h('span', {}, 'They couldn’t have prepared for this')),
      text,
      main,
      state,
      rate,
    ),
    h(
      'div',
      { class: 'verdict' },
      h('div', { class: 'gauge' }, wheel.el, reading),
      h('div', { class: 'panel side' }, h('h3', {}, 'Answers'), log, finish),
    ),
  );
  rig.stage.reveal(1, 1);
  coach();
  paint();

  let ended = false;
  const over = new Promise<void>((resolve) => {
    finish.addEventListener('click', () => {
      ended = true;
      resolve();
    });
  });

  while (!ended) {
    main.textContent = film ? 'The question just ended' : 'I’ve asked it, they can answer';
    main.disabled = false;
    state.textContent = film
      ? 'Play the video. Tap the moment a question ends.'
      : 'Ask out loud. Tap when you finish the question.';
    const next = new Promise<void>((resolve) => main.addEventListener('click', () => resolve(), { once: true }));
    await Promise.race([next, over]);
    if (ended || signal.aborted) break;

    const label = text.value.trim() || (kind === 'known' ? 'A question with a known answer' : `Question ${answers.length + 1}`);
    detail = undefined;
    slider.value = '5';
    const surprise = sudden.checked;
    await rig.call('ask', kind, label, surprise);
    if (s.sim) {
      // The simulated suspect lies about roughly half of what you really want to know.
      simLying = kind === 'topic' && Math.random() < 0.5;
      s.sim.who.ask({ lie: simLying, touchy: kind === 'known' ? 0.3 : 0.7, surprise });
    }
    main.textContent = 'They’ve finished answering';
    const close = (): void => void rig.call('closeAnswer');
    main.addEventListener('click', close);
    for (;;) {
      await rig.sleep(0.2, signal);
      const w = await rig.call('watch');
      if (!w || w.phase === 'done') break;
      state.textContent = w.lost
        ? film?.paused
          ? 'Press play to go on'
          : 'Can’t see a face'
        : { waiting: 'Waiting for them to speak', speaking: 'Listening', settling: 'Stay quiet for four seconds', done: '' }[w.phase];
      if (w.phase === 'settling') {
        main.disabled = true;
        rate.hidden = false;
      }
      // Nothing was noticed, and either a long time has passed or the video is over.
      if (w.phase === 'waiting' && (w.since > 25 || (w.lost && film?.ended))) close();
    }
    main.removeEventListener('click', close);
    film?.pause();
    const a = await rig.call('finishAnswer', detail);
    rate.hidden = true;
    answers.push(a);
    sinceKnown = a.kind === 'known' ? 0 : sinceKnown + 1;
    if (a.kind === 'topic') {
      last = a.together;
      for (const c of a.alone?.cues.slice(0, 7) ?? []) {
        const ch = CUES.find((x) => x.id === c.id)!.channel;
        rig.stage.sprout(ch, Math.min(1, 0.3 + Math.abs(c.llr)), c.llr < 0);
      }
      if (s.sim) state.textContent = simLying ? 'That one was a lie.' : 'That one was the truth.';
    }
    text.value = '';
    list();
    paint();
    coach();
    if (s.sim) await rig.sleep(1.6, signal);
  }
  if (signal.aborted) return;
  s.root.classList.remove('is-interview');
  removeEventListener('resize', place);
  await rig.use(null);
  rig.idle();
  report(s, answers, last);
}

function report(s: Sitting, answers: Answer[], total: Reading | null): void {
  const { stage } = s.rig;
  stage.reveal(0.75, 1);
  const wide = window.innerWidth >= 900;
  stage.layout(wide ? { x: 0.8, y: 0.46, unit: window.innerHeight * 0.36 } : { x: 0.5, y: 0.16, unit: window.innerHeight * 0.15 });
  const save = (): void => {
    const blob = new Blob([JSON.stringify({ made: new Date().toISOString(), note: 'Research tool. Not evidence of lying or honesty.', answers }, null, 2)], { type: 'application/json' });
    const a = h('a', { href: URL.createObjectURL(blob), download: 'ashwatthama-interview.json' });
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  const real = answers.filter((a) => a.kind === 'topic');
  s.show(
    h(
      'div',
      { class: 'panel panel-wide result' },
      h('h2', { tabindex: -1 }, real.length ? `Altogether: ${headline(total).toLowerCase()}` : 'No real questions were asked'),
      real.length > 0 && h('p', {}, `${capital(strength(total) || 'there wasn’t enough to read')}. This comes from ${real.length} ${real.length === 1 ? 'answer' : 'answers'} measured against ${answers.length - real.length} known to be true.`),
      h(
        'ol',
        { class: 'log log-full' },
        ...real.map((a) =>
          h(
            'li',
            { class: a.alone!.blocked ? 'was-known' : `was-${a.alone!.verdict}` },
            h('span', {}, a.label),
            h('b', {}, a.alone!.blocked ? 'Unread' : `${headline(a.alone)}, ${pct(Math.max(a.alone!.p, 1 - a.alone!.p))}`),
            h('small', {}, reasons(a.alone!, 2).map((x) => capital(x.text)).join('. ')),
          ),
        ),
      ),
      h('p', { class: 'note' }, 'This is a hunch, not proof. Nerves, illness, tiredness, autism and plain shyness can all look like lying to a camera.'),
      h('div', { class: 'actions' }, h('button', { class: 'button', onClick: s.again }, 'Start over'), answers.length > 0 && h('button', { class: 'button quiet', onClick: save }, 'Save the numbers')),
    ),
  );
}
