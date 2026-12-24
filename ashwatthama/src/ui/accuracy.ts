import data from '../data/results.json' with { type: 'json' };
import pulse from '../data/pulse.json' with { type: 'json' };
import real from '../data/real.json' with { type: 'json' };
import speech from '../data/speech.json' with { type: 'json' };
import timing from '../data/timing.json' with { type: 'json' };
import type { Results, Share, TopicSummary } from '../sim/summary.ts';
import { dots, honesty, type DotRow } from './charts.ts';
import { h, pct } from './dom.ts';
import type { View } from './landing.ts';
import type { Rig } from './rig.ts';

const results = data as unknown as Results;
const T = results.topics;
const row = (name: string, value: Share | undefined, extra: Partial<DotRow> = {}): DotRow[] => (value ? [{ name, value, ...extra }] : []);
const speaks = (t: TopicSummary | undefined): string =>
  t ? `It gave a verdict ${pct(t.speaks.p)} of the time and was right in ${pct(t.right.p)} of those.` : '';

/** Real recordings. Order as saved by real/score.ts: textbook, learned on new people, learned with overlap. */
const [plain, fresh, leaky] = real.results.map(
  (r): Share => ({ p: r.accuracy, lo: r.accuracyRange[0]!, hi: r.accuracyRange[1]!, n: real.clips }),
) as [Share, Share, Share];

/** Experiments where people were told to lie: value, then its 95% range. */
const signShare = ([p, lo, hi]: readonly number[], n: number): Share => ({ p: p!, lo: lo!, hi: hi!, n });

const COIN = [
  { at: 0.5, name: 'Coin flip' },
  { at: 0.54, name: '' },
  { at: 0.71, name: 'Best AI in 2026' },
];

export function accuracy(rig: Rig, go: (r: string) => void): View {
  const main = T.interview!;
  const taught = results.practice['practice.24']!;
  const hid = results.hidden.hidden!;
  const none = T['strength.0']!;

  const lab = liveLab();
  const crowd = accused(taught.after);

  const el = h(
    'main',
    { class: 'page' },
    h('h1', {}, 'How accurate is it?'),
    h(
      'p',
      { class: 'page-lead' },
      `On recordings of real people lying in court, no better than a coin flip. On simulated people, about ${pct(main.accuracy.p)}, or ${pct(taught.after.accuracy.p)} after practising with the same person.`,
    ),
    h(
      'p',
      { class: 'page-warn' },
      'So treat every reading as a guess. The simulations show that the software does what it should in a world built from published research. The real recordings show how far that world is from ours.',
    ),

    h('section', {},
      h('h2', {}, 'On real lies'),
      h(
        'p',
        {},
        `The University of Michigan collected 121 clips of court testimony, labelled lie or truth by how the cases ended. Each frame went through the same face reader this app uses, and ${real.clips} clips showed a face well enough to measure. The analysis was fixed before any result was seen.`,
      ),
      dots(
        [
          { name: 'Published signs, nothing learned', value: plain, lead: true },
          { name: 'Learned, tested on new people', value: fresh, lead: true },
          { name: 'Learned, same people in both halves', value: leaky, more: 'Not a fair test: it can recognise the speaker.' },
        ],
        { min: 0.3, max: 1, marks: COIN.slice(0, 1), label: 'Accuracy on real court testimony', of: 'court clips' },
      ),
      h(
        'p',
        { class: 'aside' },
        `The last row is how many impressive claims are made. When the same speakers appear in training and testing, the score climbs to ${pct(leaky.p)}, because it is partly recognising people. On people it has never seen, that falls to ${pct(fresh.p)}.`,
      ),
      h(
        'p',
        { class: 'aside' },
        `This was harder than using the app. There were no known-true answers to compare with, television video hid the pulse in all but ${real.pulse} clips, and a verdict isn’t always the truth. But it is the only test so far of the whole camera on real lies, and it found nothing. Repeating it after the fixes described below changed nothing either: ${pct(real.again.accuracy)}, with a range from ${pct(real.again.accuracyRange[0]!)} to ${pct(real.again.accuracyRange[1]!)}.`,
      ),
    ),

    h('section', {},
      h('h2', {}, 'What did hold up'),
      h(
        'p',
        {},
        `Two teams published experiments in 2026 where people were told to lie or to be honest, ${timing.delay.people} people in one and ${timing.length.people} in the other. They timed the answers themselves, so this tests the signs and not the app. At 50% a sign is useless. Below that, it points the wrong way.`,
      ),
      dots(
        [
          { name: 'Slower on surprise questions', value: signShare(timing.delay.surprise, timing.delay.people), lead: true },
          { name: 'Slower on questions they expected', value: signShare(timing.delay.expected, timing.delay.people) },
          { name: 'Shorter answer to the same question', value: signShare(timing.length.sameQuestion.shorter, timing.length.people), lead: true },
          { name: 'More silence inside the answer', value: signShare(timing.length.sameQuestion.morePauses, timing.length.people), lead: true },
        ],
        { min: 0.2, max: 1, marks: COIN.slice(0, 1), label: 'How often lying showed more of each sign than honesty did', of: 'people' },
      ),
      h(
        'p',
        { class: 'aside' },
        `The second row is a warning. Liars who saw the question coming answered faster than honest people. And surprise questions slowed honest people to ${timing.delay.honestSlowdown.toFixed(1)} times their usual delay, so on that sign the first version of this app would have leaned toward a lie for ${pct(timing.delay.leansDeceptive.honest)} of them. It now compares surprise questions only with other surprise questions.`,
      ),
    ),

    h('section', {},
      h('h2', {}, 'Can it tell when someone is talking?'),
      h(
        'p',
        {},
        `Those signs all need good timing. So it watched ${speech.people} people read sentences aloud, with the timing of every word already known. It found their face in every frame. This is how it did on the ${speech.tested} people it wasn’t tuned on.`,
      ),
      h(
        'table',
        { class: 'plain' },
        h('thead', {}, h('tr', {}, h('th', {}, ''), h('th', {}, 'Watching lips'), h('th', {}, 'With the microphone'))),
        h(
          'tbody',
          {},
          ...(
            [
              ['Sentences noticed', (r) => pct(r.noticed)],
              ['Start of speech, off by', (r) => `${r.start.toFixed(2)} s`],
              ['End of speech, off by', (r) => `${r.end.toFixed(2)} s`],
              ['Longer pauses noticed', (r) => pct(r.pausesSeen)],
            ] as [string, (r: typeof speech.lips) => string][]
          ).map(([name, f]) => h('tr', {}, h('th', {}, name), h('td', {}, f(speech.lips)), h('td', {}, f(speech.ear)))),
        ),
      ),
      h(
        'p',
        { class: 'aside' },
        'The first version noticed only 74% of these sentences, and this test is how that came to light. The last row comes from two other people narrating a story. Mouths keep moving while the voice is silent, so the camera misses most pauses, and that sign needs the microphone.',
      ),
    ),

    h('section', {},
      h('h2', {}, 'Can it read a pulse?'),
      h(
        'p',
        {},
        `It watched ${pulse.people} people sit in front of a webcam, at rest and just after exercise, while a sensor on their finger recorded the real thing. This is how far off it was, in beats a minute.`,
      ),
      h(
        'table',
        { class: 'plain' },
        h('thead', {}, h('tr', {}, h('th', {}, ''), h('th', {}, 'Average error'), h('th', {}, 'Middle error'))),
        h(
          'tbody',
          {},
          ...[
            [`When it trusts itself, ${pct(pulse.trusted.share)} of clips`, pulse.trusted.error, pulse.trusted.middle],
            ['All clips', pulse.ours[0]!, pulse.middle],
            ['Textbook method, all clips', pulse.textbook[0]!, pulse.textbookMiddle],
          ].map(([name, a, m]) => h('tr', {}, h('th', {}, String(name)), h('td', {}, Number(a).toFixed(1)), h('td', {}, Number(m).toFixed(1)))),
        ),
      ),
      h(
        'p',
        { class: 'aside' },
        `On average it does no better than the textbook method. What it adds is knowing when it is wrong: ${pct(pulse.trusted.within5)} of the readings it trusts are within 5 beats, and the ones it doubts count for little or nothing. These people played no part in tuning it. They sat still in decent light, and nobody noted their skin tone, so the simulation further down is still the only check on that.`,
      ),
    ),

    h('p', { class: 'page-divide' }, `Everything below comes from ${results.people.toLocaleString('en')} simulated people.`),

    h('section', {},
      h('h2', {}, 'Interviews, simulated'),
      h('p', {}, 'Each simulated person gives five answers known to be true, then four to a real question. Half of them lie. The dot is how often it lands on the right side when forced to choose.'),
      dots(
        [
          ...row('One answer on its own', main.single ?? undefined),
          ...row('Four answers', main.accuracy, { lead: true, more: speaks(main) }),
          ...row('Good light, sitting still', T['interview.good']?.accuracy, { more: speaks(T['interview.good']) }),
          ...row('Dim room, handheld phone', T['interview.poor']?.accuracy, { more: speaks(T['interview.poor']) }),
          ...row('Eight known, eight real', T['interview.long']?.accuracy, { more: speaks(T['interview.long']) }),
          ...row('With the microphone on', T['interview.voice']?.accuracy, { more: speaks(T['interview.voice']) }),
          ...row('With microphone, finger sensor and detail rating', T['interview.sensors']?.accuracy, { more: speaks(T['interview.sensors']) }),
          ...row('After 12 practice questions', results.practice['practice.12']?.after.accuracy, { more: speaks(results.practice['practice.12']?.after) }),
          ...row('After 24 practice questions', taught.after.accuracy, { lead: true, more: speaks(taught.after) }),
        ],
        { min: 0.4, max: 1, marks: COIN, label: 'Interview accuracy in simulation' },
      ),
      Math.abs(T['interview.good']!.accuracy.p - T['interview.poor']!.accuracy.p) < 0.04 &&
        h('p', { class: 'aside' }, 'Better light helps less than you might expect. Most of the reading comes from when and how long people answer, which any camera can see.'),
      h('p', { class: 'aside' }, `Most of the time it won’t commit. Without practice it gives a verdict in ${pct(main.speaks.p)} of interviews and is right in ${pct(main.right.p)} of those. With practice it speaks up in ${pct(taught.after.speaks.p)} and is right in ${pct(taught.after.right.p)}. That gain depends on people lying in different ways. When simulated people are made half as different, practice ${gain(results.practice['practice.24.alike']!)}: ${pct(results.practice['practice.24.alike']!.before.accuracy.p)} before and ${pct(results.practice['practice.24.alike']!.after.accuracy.p)} after. Nobody knows yet how different real people are.`),
    ),

    h('section', {},
      h('h2', {}, 'The hidden word, simulated'),
      h('p', {}, 'Six words, one of them secret. Guessing gets 17%.'),
      dots(
        [
          ...row('Three rounds, 3½ minutes', results.hidden['hidden.short']?.found),
          ...row('Five rounds, 5½ minutes', hid.found, { lead: true }),
          ...row('Five rounds in good light', results.hidden['hidden.good']?.found),
          ...row('Five rounds in a dim room', results.hidden['hidden.poor']?.found),
          ...row('Five rounds with a finger sensor', results.hidden['hidden.sensor']?.found),
        ],
        { min: 0, max: 1, marks: [{ at: 1 / 6, name: 'Guessing' }], label: 'Hidden word found, in simulation' },
      ),
      h('p', { class: 'aside' }, `When someone had no word in mind at all, it called a standout ${pct(results.hidden['hidden.innocent']!.standout.p)} of the time. It is designed to do that 5% of the time.`),
    ),

    h('section', {},
      h('h2', {}, 'Trying to break it'),
      h('p', {}, 'A tool that finds lies where there are none is worse than useless. So some of these runs are built to fail.'),
      dots(
        [
          ...row('Lying leaves no trace at all', none.accuracy, { lead: true, more: speaks(none) }),
          ...row('Every sign half as strong as published', T['strength.0.5']?.accuracy, { more: speaks(T['strength.0.5']) }),
          ...row('The published numbers are wrong', T['wrong-table']?.accuracy, { more: 'Each group of 20 lives in a world with different true effects.' }),
          ...row('Very nervous honest people', T.nervous?.accuracy, { more: `It wrongly flagged ${pct(T.nervous!.honestFlagged.p)} of the honest ones.` }),
          ...row('Someone cheating the warm-up', T.countermeasure?.accuracy, { more: 'They tense up on purpose during the questions known to be true.' }),
          ...row('No personal baseline', T['no-baseline']?.accuracy, { more: speaks(T['no-baseline']) }),
        ],
        { min: 0.4, max: 1, marks: COIN.slice(0, 1), label: 'Accuracy in runs designed to fail' },
      ),
      h('p', { class: 'aside' }, failNotes()),
    ),

    h('section', { class: 'split' },
      h('div', {},
        h('h2', {}, 'Does 70% mean 70%?'),
        h('p', {}, 'A percentage is only useful if it comes true that often. This compares what it said with what happened.'),
      ),
      honesty(results.calibration),
    ),

    h('section', {}, h('h2', {}, 'Who gets accused?'), crowd),

    h('section', {},
      h('h2', {}, 'It reads some skin better than others'),
      h('p', {}, 'Average error in heart rate, in beats a minute. The simulated cameras are tuned so that the textbook method makes the same mistakes it makes on real videos.'),
      h(
        'table',
        { class: 'plain' },
        h('thead', {}, h('tr', {}, h('th', {}, 'Room'), h('th', {}, 'Light skin'), h('th', {}, 'Medium'), h('th', {}, 'Dark'), h('th', {}, 'Everyone'), h('th', {}, 'Textbook'))),
        h('tbody', {}, ...(['good', 'typical', 'poor'] as const).map((k) => {
          const p = results.pulse[`pulse.${k}`]!;
          return h('tr', {}, h('th', {}, { good: 'Good light', typical: 'Typical', poor: 'Dim, handheld' }[k]), ...p.byTone.map((t) => h('td', {}, t.ours.toFixed(1))), h('td', {}, p.ours.toFixed(1)), h('td', {}, p.textbook.toFixed(1)));
        })),
      ),
      h('p', { class: 'aside' }, 'When the pulse is unreliable the engine notices and stops counting it, so a bad reading becomes “can’t tell” and not a false accusation. A heart-rate strap removes the gap.'),
    ),

    h('section', {}, h('h2', {}, 'Run it yourself'), lab.el),

    h('div', { class: 'actions page-end' }, h('button', { class: 'button', onClick: () => go('start') }, 'Test it on me'), h('button', { class: 'button quiet', onClick: () => go('research') }, 'Read the research')),
  );

  return {
    el,
    mount() {
      rig.stage.reveal(0, 0);
      rig.hidden = true;
      return () => {
        rig.hidden = false;
        lab.stop();
      };
    },
  };
}

const gain = (x: { before: TopicSummary; after: TopicSummary }): string =>
  x.after.accuracy.p - x.before.accuracy.p < 0.02 ? 'doesn’t help' : 'helps less';

function failNotes(): string {
  const none = T['strength.0']!;
  const alone = T['no-baseline']!;
  const main = T.interview!;
  const helps = main.accuracy.p - alone.accuracy.p;
  return `With no trace to find it falls to a coin flip, which is the right behaviour, and stays quiet ${pct(1 - none.speaks.p)} of the time. ${
    helps >= 0.04
      ? `Comparing people with an average stranger, and not with their own normal, drops it from ${pct(main.accuracy.p)} to ${pct(alone.accuracy.p)} and flags ${pct(alone.honestFlagged.p)} of honest people where it would have flagged ${pct(main.honestFlagged.p)}.`
      : `Comparing people with an average stranger, and not with their own normal, scores about the same when forced to choose: ${pct(alone.accuracy.p)} against ${pct(main.accuracy.p)}. But it accuses more honest people, ${pct(alone.honestFlagged.p)} of them against ${pct(main.honestFlagged.p)}.`
  }`;
}

/** Shows how many honest people get accused when lies are rare. */
function accused(t: TopicSummary): HTMLElement {
  const slider = h('input', { type: 'range', min: 1, max: 50, value: 5, id: 'base-rate' });
  const label = h('label', { for: 'base-rate' });
  const says = h('p', { class: 'crowd-says' });
  const grid = h('div', { class: 'crowd', role: 'img' });
  const paint = (): void => {
    const rate = Number(slider.value) / 100;
    const liars = Math.round(1000 * rate);
    const caught = Math.round(liars * t.liarsCaught.p);
    const wrong = Math.round((1000 - liars) * t.honestFlagged.p);
    label.textContent = `If ${Math.round(100 * rate)} in 100 people are lying`;
    const all = caught + wrong;
    says.textContent = all
      ? `Out of 1,000 people it would accuse ${all}. ${wrong} of them would be honest, and ${liars - caught} liars would walk past.`
      : 'It would accuse nobody.';
    grid.setAttribute('aria-label', says.textContent);
    grid.replaceChildren(...Array.from({ length: all }, (_, i) => h('i', { class: i < caught ? 'caught' : 'wrong' })));
  };
  slider.addEventListener('input', paint);
  paint();
  return h(
    'div',
    {},
    h('p', {}, 'Lies are usually rare, and that changes everything. Drag to see who it would point at after a practice round.'),
    h('div', { class: 'crowd-in' }, label, slider),
    says,
    grid,
    h('p', { class: 'key' }, h('span', { class: 'caught' }, 'Liar, caught'), h('span', { class: 'wrong' }, 'Honest, accused')),
  );
}

/** Runs new simulated interviews in the visitor's own browser. */
function liveLab(): { el: HTMLElement; stop(): void } {
  let worker: Worker | null = null;
  const tally = h('p', { class: 'lab-tally', role: 'status' });
  const lane = (name: string): { el: HTMLElement; box: HTMLElement } => {
    const box = h('div', { class: 'lab-lane' });
    return { el: h('div', { class: 'lab-row' }, h('span', {}, name), box), box };
  };
  const honest = lane('Honest');
  const lying = lane('Lying');
  const button = h('button', { class: 'button' }, 'Interview 100 simulated people');
  const stop = (): void => {
    worker?.terminate();
    worker = null;
    button.textContent = 'Interview another 100';
  };
  button.addEventListener('click', () => {
    if (worker) {
      stop();
      return;
    }
    honest.box.replaceChildren();
    lying.box.replaceChildren();
    button.textContent = 'Stop';
    let n = 0;
    let right = 0;
    worker = new Worker(new URL('../sim/lab.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = ({ data: r }: MessageEvent<{ lie: boolean; p: number }>) => {
      n++;
      if (r.p > 0.5 === r.lie) right++;
      const dot = h('i', { class: r.p > 0.5 === r.lie ? 'hit' : 'miss' });
      dot.style.left = `${100 * r.p}%`;
      dot.style.top = `${12 + 76 * Math.random()}%`;
      (r.lie ? lying : honest).box.append(dot);
      tally.textContent = `${n} interviewed. Right side ${right} times (${pct(right / n)}).`;
      if (n >= 100) stop();
    };
    worker.postMessage({ seed: (Math.random() * 1e9) | 0, n: 100 });
  });
  tally.textContent = 'Each dot is one new person, read by the same engine the camera uses. Honest people should land on the left, liars on the right.';
  return {
    el: h('div', { class: 'lab' }, honest.el, lying.el, h('div', { class: 'lab-ends', 'aria-hidden': 'true' }, h('span', {}, 'Leans truthful'), h('span', {}, 'Leans deceptive')), tally, button),
    stop: () => worker?.terminate(),
  };
}
