import { HIDDEN, planShowings, type HiddenResult } from '../engine/hidden.ts';
import { cueWordsHidden } from './words.ts';
import { h, pct } from './dom.ts';
import { recall, remember } from './memory.ts';
import type { Readouts } from './readouts.ts';
import type { Sitting } from './session.ts';

/** Six equally likely words. The seventh warms people up and is never scored. */
export const WORDS = [
  { sa: 'गज', name: 'Elephant' },
  { sa: 'अश्व', name: 'Horse' },
  { sa: 'सिंह', name: 'Lion' },
  { sa: 'मयूर', name: 'Peacock' },
  { sa: 'नाग', name: 'Serpent' },
  { sa: 'गरुड', name: 'Eagle' },
] as const;
const WARM_UP = { sa: 'वृषभ', name: 'Bull' } as const;

const minutes = (rounds: number): string => {
  const halves = Math.round(((WORDS.length * rounds + 1) * (HIDDEN.show + HIDDEN.gap) + 16) / 30);
  return `${Math.floor(halves / 2)}${halves % 2 ? '½' : ''} minutes`;
};

export async function runHidden(s: Sitting, _: Readouts | null): Promise<void> {
  const rounds = await pick(s);
  const secret = s.sim ? Math.floor(Math.random() * WORDS.length) : -1;

  // The face would be a distraction, and seeing your own pulse changes it. Leave only a dim tree.
  s.rig.stage.reveal(0, 0.3);
  s.rig.stage.layout({ x: 0.5, y: 0.42, unit: window.innerHeight * 0.34 });
  const word = h('p', { class: 'flash-word', lang: 'sa' });
  const name = h('p', { class: 'flash-name' });
  const flash = h('div', { class: 'flash', 'aria-live': 'off' }, word, name);
  const earth = h('i');
  const count = h('span');
  s.show(
    h(
      'div',
      { class: 'test' },
      flash,
      h('div', { class: 'earth' }, earth),
      h(
        'div',
        { class: 'test-foot' },
        count,
        h('button', { class: 'button quiet', onClick: s.again }, 'Stop'),
      ),
    ),
  );
  const fill = (seconds: number): void => {
    earth.style.transition = 'none';
    earth.style.transform = 'scaleX(0)';
    void earth.offsetWidth;
    earth.style.transition = `transform ${seconds / s.rig.pace}s linear`;
    earth.style.transform = 'scaleX(1)';
  };

  name.textContent = 'Sit still and breathe normally';
  count.textContent = 'Watch the words. When yours comes up, don’t let it show.';
  fill(12);
  await s.rig.sleep(12, s.signal);

  const plan = planShowings(WORDS.length, rounds, Math.random);
  for (const [i, { item, round }] of plan.entries()) {
    const w = item < 0 ? WARM_UP : WORDS[item]!;
    word.textContent = w.sa;
    name.textContent = w.name;
    flash.classList.add('is-on');
    count.textContent = `${i + 1} of ${plan.length}`;
    await s.rig.call('show', item, round);
    s.sim?.who.show(item === secret);
    fill(HIDDEN.show);
    await s.rig.sleep(HIDDEN.show, s.signal);
    flash.classList.remove('is-on');
    await s.rig.sleep(HIDDEN.gap + 0.8 * (Math.random() - 0.5), s.signal);
  }
  word.textContent = '';
  name.textContent = 'Last few seconds. Stay still.';
  flash.classList.add('is-on');
  await s.rig.sleep(4, s.signal);
  name.textContent = 'Working it out';
  const result = await s.rig.call('finishHidden', WORDS.length, (Math.random() * 1e9) | 0);
  if (s.signal.aborted) return;
  await s.rig.use(null);
  s.rig.idle();
  reveal(s, result, secret);
}

function pick(s: Sitting): Promise<number> {
  return new Promise((resolve) => {
    const go = (rounds: number) => () => resolve(rounds);
    s.rig.stage.reveal(0.25, 0.35);
    s.show(
      h(
        'div',
        { class: 'panel panel-wide' },
        h('h2', { tabindex: -1 }, s.sim ? 'It will hide one of these' : 'Pick one and keep it secret'),
        h(
          'ul',
          { class: 'words' },
          ...WORDS.map((w) => h('li', {}, h('span', { lang: 'sa' }, w.sa), h('span', {}, w.name))),
        ),
        h(
          'p',
          {},
          s.sim
            ? 'The simulated person chooses one at random. You’ll find out which at the end.'
            : 'Don’t say it or tap it. Each word will come up several times. When you see yours, act as if it means nothing.',
        ),
        h(
          'div',
          { class: 'actions' },
          h('button', { class: 'button', onClick: go(5) }, `Start, ${minutes(5)}`),
          h('button', { class: 'button quiet', onClick: go(3) }, `Shorter and less sure, ${minutes(3)}`),
        ),
      ),
    );
  });
}

function reveal(s: Sitting, r: HiddenResult, secret: number): void {
  const best = WORDS[r.best]!;
  const p = r.items[r.best]!.p;
  const clear = r.chance <= 0.1 || p >= 0.55;
  const { rig } = s;
  rig.stage.reveal(0.75, 1);
  // Each word gets a limb; the one that stood out gets most of the growth.
  r.items.forEach((it, i) => {
    const ch = (['pulse', 'eyes', 'breath', 'timing', 'face', 'head'] as const)[i]!;
    for (let k = 0; k < Math.round(46 * it.p); k++) rig.stage.sprout(ch, 0.3 + 0.7 * Math.random(), false, 0.3 + 0.03 * k);
  });
  const wide = window.innerWidth >= 900;
  rig.stage.layout(wide ? { x: 0.74, y: 0.46, unit: window.innerHeight * 0.4 } : { x: 0.5, y: 0.2, unit: window.innerHeight * 0.18 });

  const verdict = h('div', { class: 'actions' });
  const tally = h('p', { class: 'note' });
  const showTally = (): void => {
    const m = recall().hidden;
    if (m) tally.textContent = `On this device it has been right ${m.right} of ${m.total} times. Guessing gets 1 in ${WORDS.length}.`;
  };
  const mark = (right: boolean) => () => {
    const m = recall().hidden ?? { right: 0, total: 0 };
    remember({ hidden: { right: m.right + (right ? 1 : 0), total: m.total + 1 } });
    verdict.replaceChildren(h('button', { class: 'button', onClick: s.again }, 'Try another test'));
    showTally();
  };
  if (s.sim) {
    verdict.append(h('button', { class: 'button', onClick: s.again }, 'Try another test'));
    tally.textContent =
      secret === r.best
        ? `Right. The simulated person was hiding ${WORDS[secret]!.name.toLowerCase()}.`
        : `Wrong. The simulated person was hiding ${WORDS[secret]!.name.toLowerCase()}.`;
  } else {
    verdict.append(
      h('button', { class: 'button', onClick: mark(true) }, 'Yes, that’s it'),
      h('button', { class: 'button quiet', onClick: mark(false) }, 'No, wrong one'),
    );
  }
  const luck = Math.max(2, Math.round(1 / r.chance));
  s.show(
    h(
      'div',
      { class: 'panel panel-wide result' },
      h('h2', { tabindex: -1 }, clear ? `${s.sim ? 'They were' : 'You were'} hiding ${article(best.name)}` : `Maybe ${article(best.name)}, but it isn’t clear`),
      h(
        'ul',
        { class: 'bars' },
        ...r.items.map((it, i) =>
          h(
            'li',
            { class: i === r.best ? 'is-best' : '' },
            h('span', {}, WORDS[i]!.name),
            h('i', { style: { '--p': String(it.p) } }),
            h('b', {}, pct(it.p)),
          ),
        ),
      ),
      h('p', {}, cueWordsHidden(r, s.sim ? 'their' : 'your')),
      h(
        'p',
        {},
        r.chance > 0.3
          ? 'Someone with nothing in mind would often produce a result like this.'
          : `Someone with nothing in mind would produce a standout like this about 1 time in ${luck}.`,
      ),
      verdict,
      tally,
    ),
  );
  if (!s.sim) showTally();
}

const article = (name: string): string => `the ${name.toLowerCase()}`;
