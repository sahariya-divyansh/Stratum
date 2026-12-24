import { CUES } from '../engine/evidence.ts';
import { shuffle } from '../engine/dsp.ts';
import type { AnswerKind } from '../engine/host.ts';
import type { PracticeResult } from '../engine/personal.ts';
import { h } from './dom.ts';
import { remember } from './memory.ts';
import type { Readouts } from './readouts.ts';
import type { Sitting } from './session.ts';
import { aboutYou, change } from './words.ts';

const QUESTIONS = [
  'What did you last eat?',
  'What colour is your front door?',
  'Where did you grow up?',
  'What was the last film you watched?',
  'Who did you last talk to on the phone?',
  'What is your favourite fruit?',
  'How did you last travel somewhere?',
  'What is the name of a friend from school?',
  'What did you do last Sunday morning?',
  'What is on the table nearest to you?',
  'What was the last thing you bought?',
  'Which sport do you like best?',
  'What is your favourite season?',
  'What time did you wake up today?',
  'What was your first job or chore?',
  'Which song do you know by heart?',
  'What is the farthest place you have been?',
  'What pet did you want as a child?',
  'What is your favourite street food?',
  'What are you a little afraid of?',
  'What did you wear yesterday?',
  'What would you do with a free afternoon?',
  'Which festival do you enjoy most?',
  'What was your last message about?',
  'What was the weather like yesterday?',
  'Which room do you spend most time in?',
] as const;
const WARM_UPS = 2;
const SCORED = 24;
/** With fewer than this there is too little to learn from. */
const ENOUGH = 12;

export async function runPractice(s: Sitting, _: Readouts | null): Promise<void> {
  const { rig, signal } = s;
  rig.stage.reveal(0.16, 0.45);
  const order = h('p', { class: 'order' });
  const question = h('p', { class: 'order-q' });
  const state = h('p', { class: 'order-state', role: 'status' });
  const count = h('span');
  const done = h('button', { class: 'button quiet' }, 'I’ve finished answering');
  const stop = h('button', { class: 'button quiet' }, 'Stop here and score');
  let early = false;
  done.addEventListener('click', () => void rig.call('closeAnswer'));
  stop.addEventListener('click', () => {
    early = true;
  });
  s.show(
    h(
      'div',
      { class: 'test' },
      h('div', { class: 'flash is-on' }, order, question, state),
      h('div', { class: 'earth' }),
      h('div', { class: 'test-foot' }, count, h('div', { class: 'actions' }, done, stop)),
    ),
  );
  done.hidden = true;
  stop.hidden = true;
  order.textContent = 'Sit still for a moment';
  question.textContent = 'You’ll see a question and be told to lie or tell the truth. Answer out loud in a sentence, then stay quiet.';
  await rig.sleep(18, signal);

  const asked = shuffle(QUESTIONS, Math.random);
  const lies = shuffle([...Array(SCORED).keys()].map((i) => i < SCORED / 2), Math.random);
  let scored = 0;
  for (let i = 0; i < WARM_UPS + SCORED && !early; i++) {
    const lie = i >= WARM_UPS && lies[i - WARM_UPS]!;
    const kind: AnswerKind = i < WARM_UPS ? 'known' : lie ? 'lie' : 'truth';
    order.textContent = lie ? 'Lie' : 'Tell the truth';
    order.classList.toggle('is-lie', lie);
    question.textContent = asked[i]!;
    state.textContent = 'Read it, then answer out loud';
    count.textContent = i < WARM_UPS ? 'Warming up' : `${i - WARM_UPS + 1} of ${SCORED}`;
    done.hidden = false;
    stop.hidden = scored < ENOUGH;
    // Reading takes everyone a moment. Starting the clock after it keeps the delay meaningful.
    await rig.sleep(0.8 + 0.045 * asked[i]!.length, signal);
    await rig.call('ask', kind, asked[i]!);
    s.sim?.who.ask({ lie, touchy: 0.2 });
    for (;;) {
      await rig.sleep(0.2, signal);
      const w = await rig.call('watch');
      if (!w || w.phase === 'done') break;
      state.textContent = w.lost
        ? 'Can’t see your face. Look at the screen'
        : { waiting: 'Listening', speaking: 'Listening', settling: 'Stay quiet for a few seconds', done: '' }[w.phase];
      done.hidden = w.phase === 'settling';
      if (w.phase === 'waiting' && w.since > 20) await rig.call('closeAnswer');
    }
    await rig.call('finishAnswer');
    if (i >= WARM_UPS) scored++;
    await rig.sleep(1, signal);
  }
  order.textContent = 'Scoring itself';
  order.classList.remove('is-lie');
  question.textContent = 'It hides each answer from itself, learns from the others, then guesses.';
  state.textContent = '';
  done.hidden = true;
  stop.hidden = true;
  const r = await rig.call('finishPractice', (Math.random() * 1e9) | 0);
  if (signal.aborted) return;
  await rig.use(null);
  rig.idle();
  reveal(s, r);
}

function reveal(s: Sitting, r: PracticeResult): void {
  const real = r.chance <= 0.05;
  if (!s.sim) {
    remember({
      practice: { correct: r.correct, total: r.total, chance: r.chance },
      ...(real ? { effects: r.effects } : {}),
    });
  }
  const tells = r.tells.filter((t) => Math.abs(t.d) > 0.25 && t.sure > 0.9).slice(0, 4);
  const { stage } = s.rig;
  stage.reveal(0.75, 1);
  for (const t of r.tells) {
    const ch = CUES.find((c) => c.id === t.id)!.channel;
    for (let k = 0; k < Math.round(16 * Math.min(2, Math.abs(t.d))); k++) stage.sprout(ch, 0.3 + 0.6 * Math.random(), false, 0.04 * k);
  }
  const wide = window.innerWidth >= 900;
  stage.layout(wide ? { x: 0.76, y: 0.46, unit: window.innerHeight * 0.4 } : { x: 0.5, y: 0.18, unit: window.innerHeight * 0.17 });
  const who = s.sim ? 'They' : 'You';
  s.show(
    h(
      'div',
      { class: 'panel panel-wide result' },
      h('h2', { tabindex: -1 }, `It read ${s.sim ? 'them' : 'you'} right ${r.correct} times out of ${r.total}`),
      h(
        'p',
        {},
        real
          ? `Luck alone would do this well ${r.chance < 0.015 ? 'no more than once in 100 tries' : `about ${Math.round(100 * r.chance)} times in 100`}, so it has probably found something real.`
          : `Luck alone would do this well about ${Math.round(100 * r.chance)} times in 100, so this could easily be chance. ${who === 'You' ? 'You’re hard to read, or the light was poor.' : 'They’re hard to read.'}`,
      ),
      tells.length > 0 && h('h3', {}, real ? 'What gave it away' : 'The closest it came to a tell'),
      tells.length > 0 &&
        h(
          'ul',
          { class: 'tells' },
          ...tells.map((t) => {
            const said = change({ id: t.id, z: t.d });
            return h('li', {}, `When lying, ${s.sim ? said : aboutYou(said)}`);
          }),
        ),
      h(
        'p',
        { class: 'note' },
        s.sim
          ? 'Nothing from a simulated person is saved.'
          : real
            ? 'Saved in this browser. The next interview on this device will use it, so only interview the same person.'
            : 'Nothing was saved, because it wouldn’t help.',
      ),
      h('div', { class: 'actions' }, h('button', { class: 'button', onClick: s.again }, 'Try another test')),
    ),
  );
}
