import real from '../data/real.json' with { type: 'json' };
import { CUES, type Channel } from '../engine/evidence.ts';
import { INK } from '../stage/palette.ts';
import { Demo } from './demo.ts';
import { h } from './dom.ts';
import type { Rig } from './rig.ts';
import { Wheel } from './wheel.ts';
import { headline } from './words.ts';
import { Wordmark } from './wordmark.ts';

const SIGNALS: { channel: Channel; name: string; how: string }[] = [
  { channel: 'pulse', name: 'Pulse', how: 'Skin gets very slightly redder with every heartbeat. The camera reads it best between the eyebrows.' },
  { channel: 'breath', name: 'Breath', how: 'Shoulders rise and fall by a pixel or two. Holding something back makes them go quiet.' },
  { channel: 'eyes', name: 'Blinks', how: 'Hard thinking holds blinks back. Looking away is shown too, but it means almost nothing.' },
  { channel: 'face', name: 'Face', how: 'Pressed lips and a working brow. Split-second expressions are shown but not counted.' },
  { channel: 'head', name: 'Head', how: 'How much it moves compared with a calm answer.' },
  { channel: 'timing', name: 'Timing', how: 'How long before they speak, and how long they go on, timed by watching their lips.' },
];

export interface View {
  el: HTMLElement;
  /** Runs once the element is on the page. Returns a clean-up function. */
  mount(): () => void;
}

export function landing(rig: Rig, go: (route: string) => void): View {
  const wheel = new Wheel();
  const word = new Wordmark();
  const q = h('p', { class: 'talk-q' });
  const a = h('p', { class: 'talk-a' });
  const verdict = h('span', { class: 'talk-verdict' });
  const truth = h('span', { class: 'talk-truth' });
  const talk = h('div', { class: 'talk' }, q, a, h('p', { class: 'talk-reading', 'aria-live': 'polite' }, verdict, truth));

  const hero = h(
    'section',
    { class: 'hero' },
    talk,
    h(
      'div',
      { class: 'hero-earth' },
      word.el,
      wheel.el,
    ),
    h(
      'div',
      { class: 'hero-foot' },
      h(
        'p',
        { class: 'lead' },
        'It watches a face for six small signals, weighs them against that person’s own normal, and says so when it can’t tell.',
      ),
      h(
        'div',
        { class: 'actions' },
        h('button', { class: 'button', onClick: () => go('start') }, 'Start with my camera'),
        h('button', { class: 'button quiet', onClick: () => go('accuracy') }, 'See how accurate it is'),
      ),
      h('p', { class: 'note' }, 'The person above is simulated, and a terrible liar. The reading is real. Your own video never leaves your device.'),
    ),
  );

  const loud = h('span', { class: 'loud' }, 'Ashwatthama is dead');
  const hush = h('span', { class: 'hush' }, 'the elephant');
  const story = h(
    'section',
    { class: 'story' },
    h('p', {}, 'In the Mahabharata, no one can defeat Drona while he believes his son Ashwatthama is alive. So an elephant with the same name is killed, and Drona asks the one man who never lies. Yudhishthira answers:'),
    h('p', { class: 'half-truth', 'aria-label': 'Ashwatthama is dead. Then, under his breath: the elephant.' }, loud, hush),
    h('p', {}, 'Until then his chariot had floated four fingers above the ground. After that sentence it came down to earth.'),
    h('p', {}, 'This is named after the half he said out loud. It looks for signs of the half he didn’t. Ashwatthama himself was born with a gem between his eyebrows, which happens to be where a camera reads the pulse best.'),
  );

  const biggest = Math.max(...CUES.map((c) => Math.abs(c.d)));
  const signals = h(
    'section',
    { class: 'signals' },
    h('h2', {}, 'Six signals, none of them proof'),
    h('p', { class: 'intro' }, 'No single sign gives a liar away. The bars show how much each one is allowed to count, which comes from published studies and not from television.'),
    h(
      'ul',
      { class: 'signal-list' },
      ...SIGNALS.map(({ channel, name, how }) => {
        const mine = CUES.filter((c) => c.channel === channel);
        const weight = Math.max(...mine.map((c) => Math.abs(c.d))) / biggest;
        return h(
          'li',
          { style: { '--ink': INK[channel] } },
          h('h3', {}, name),
          h('p', {}, how),
          h('span', { class: 'signal-bar', role: 'img', 'aria-label': `Counts for ${Math.round(100 * weight)}% of the strongest sign` }, h('i', { style: { width: `${Math.max(3, 100 * weight)}%` } })),
        );
      }),
    ),
  );

  const limits = h(
    'section',
    { class: 'limits' },
    h('h2', {}, 'What it can’t do'),
    h('p', { class: 'intro' }, `People spot lies about 54% of the time. The best AI in a 2026 international challenge reached 71% on faces it had never seen, and second place got 58%. On ${real.clips} clips of real court testimony, this tool did no better than a coin flip.`),
    h('p', { class: 'intro' }, 'Treat a reading as a hunch worth a second question. Don’t use it to decide about someone’s job, relationship or freedom, and only point it at people who said yes.'),
    h('div', { class: 'actions' }, h('button', { class: 'button quiet', onClick: () => go('research') }, 'Read the research')),
  );

  const el = h('main', { class: 'landing' }, hero, story, signals, limits);

  return {
    el,
    mount() {
      const wide = matchMedia('(min-width: 900px)');
      const place = (jump: boolean): void => {
        const { innerWidth: w, innerHeight: hgt } = window;
        rig.stage.layout(
          wide.matches ? { x: 0.52, y: 0.39, unit: hgt * 0.37 } : { x: 0.5, y: 0.245, unit: Math.min(w * 0.46, hgt * 0.215) },
          jump,
        );
      };
      place(true);
      const resize = (): void => place(false);
      addEventListener('resize', resize);

      const { stage } = rig;
      stage.tree.clear();
      stage.reveal(1, 1);
      // The opening: the crown bursts out of the head once, then only real readings add to it.
      const start = stage.time + 0.25;
      const channels = SIGNALS.map((x) => x.channel);
      stage.tree.plant(start, channels);
      for (let i = 0; i < 190; i++) {
        stage.tree.sprout(channels[i % 6]!, 0.12 + 0.75 * Math.random() ** 1.6, start + 0.7 + i * 0.011);
      }

      const demo = new Demo(rig, {
        question(text) {
          q.textContent = text;
          a.textContent = '';
          truth.textContent = '';
          talk.classList.add('is-on');
          verdict.textContent = '';
        },
        answer(text) {
          a.textContent = text;
          verdict.textContent = 'Reading';
        },
        reading(ans, lie) {
          const r = ans.alone!;
          wheel.set(r.blocked ? null : r.p);
          verdict.textContent = headline(r);
          truth.textContent = lie ? 'It was a lie.' : 'It was the truth.';
          verdict.textContent += '.';
          for (const c of r.cues.slice(0, 6)) {
            const ch = CUES.find((x) => x.id === c.id)!.channel;
            stage.sprout(ch, Math.min(1, 0.35 + Math.abs(c.llr)), c.llr < 0);
          }
        },
        quiet() {
          talk.classList.remove('is-on');
        },
      });
      demo.start().catch((e: unknown) => {
        if (!(e instanceof DOMException && e.name === 'AbortError')) throw e;
      });

      const wave = { frame: (dt: number) => word.frame(dt, rig.wave, rig.trust) };
      rig.parts.add(wheel);
      rig.parts.add(wave);
      rig.stage.onBeat = () => wheel.beat();

      const scroll = (): void => {
        const y = window.scrollY / window.innerHeight;
        document.documentElement.style.setProperty('--away', String(Math.min(1, y * 1.4)));
        rig.hidden = y > 1.05;
        const box = story.getBoundingClientRect();
        // As the story passes the middle of the screen, weight drains from what was said to what wasn't.
        const t = Math.min(1, Math.max(0, (window.innerHeight * 0.72 - box.top) / (window.innerHeight * 0.6)));
        loud.style.fontVariationSettings = `"wght" ${Math.round(760 - 640 * t)}, "wdth" ${Math.round(118 - 30 * t)}`;
        hush.style.fontVariationSettings = `"wght" ${Math.round(100 + 660 * t)}, "wdth" ${Math.round(80 + 40 * t)}`;
        hush.style.opacity = String(0.14 + 0.86 * t);
        loud.style.opacity = String(1 - 0.62 * t);
      };
      scroll();
      addEventListener('scroll', scroll, { passive: true });

      return () => {
        demo.stop();
        rig.parts.delete(wheel);
        rig.parts.delete(wave);
        rig.stage.onBeat = null;
        rig.hidden = false;
        removeEventListener('scroll', scroll);
        removeEventListener('resize', resize);
        document.documentElement.style.setProperty('--away', '0');
      };
    },
  };
}
