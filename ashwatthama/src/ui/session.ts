import { CameraError, CameraSource, type CameraProblem } from '../camera/camera.ts';
import { SimSource, type Source } from '../camera/source.ts';
import type { Live } from '../engine/live.ts';
import type { Channel } from '../engine/evidence.ts';
import { attachSensors, hub } from '../sensors/index.ts';
import { hearVideo, microphone } from '../sensors/microphone.ts';
import { h, type Kid } from './dom.ts';
import type { View } from './landing.ts';
import { Readouts } from './readouts.ts';
import type { Rig } from './rig.ts';
import { runHidden } from './run-hidden.ts';
import { runInterview } from './run-interview.ts';
import { runPractice } from './run-practice.ts';

export type Mode = 'hidden' | 'practice' | 'interview';

/** What every step of a sitting can use. */
export interface Sitting {
  rig: Rig;
  root: HTMLElement;
  /** Aborts when the visitor leaves; anything waiting on it stops. */
  signal: AbortSignal;
  source: Source;
  /** The simulated person, when there is one. */
  sim: SimSource | null;
  /** Replaces what is on screen. */
  show(...kids: Kid[]): void;
  /** Back to the list of tests. */
  again(): void;
  go(route: string): void;
}

export const CHANNELS: readonly Channel[] = ['pulse', 'breath', 'eyes', 'face', 'head', 'timing'];

const TESTS: { mode: Mode; name: string; what: string; time: string }[] = [
  {
    mode: 'hidden',
    name: 'Find the word I’m hiding',
    what: 'Secretly pick one of six words. They come up in random order while it watches which one your body treats differently.',
    time: 'About 4 to 6 minutes. The method with the best evidence behind it.',
  },
  {
    mode: 'practice',
    name: 'Learn how I lie',
    what: 'It asks simple questions and tells you when to lie. Then it learns your tells and scores itself honestly.',
    time: 'About 6 minutes. May make interviews with you more accurate.',
  },
  {
    mode: 'interview',
    name: 'Interview someone',
    what: 'Ask your own questions. Start with five you know the answers to, so it can learn what honest looks like on them.',
    time: 'As long as you like.',
  },
];

const PROBLEM: Record<CameraProblem, string> = {
  refused: 'The browser blocked the camera. Allow it from the icon beside the web address, then try again.',
  missing: 'No camera was found. Plug one in, or try this on a phone.',
  busy: 'Another app is using the camera. Close it, then try again.',
  insecure: 'Browsers only allow the camera on secure pages. Open this site with https.',
  reader: 'The face reader didn’t load. Check your connection, then try again.',
  file: 'This browser can’t play that file. Try an MP4 or WebM video.',
};

export function session(rig: Rig, go: (route: string) => void): View {
  const root = h('main', { class: 'session' });
  const leave = new AbortController();
  let readouts: Readouts | null = null;

  const show = (...kids: Kid[]): void => {
    root.replaceChildren(...kids.filter((k): k is Node => k instanceof Node));
    root.querySelector<HTMLElement>('h2')?.focus();
  };

  const place = (kind: 'choose' | 'camera'): void => {
    const { innerWidth: w, innerHeight: hgt } = window;
    const wide = w >= 900;
    if (kind === 'choose') {
      rig.stage.layout(wide ? { x: 0.74, y: 0.44, unit: hgt * 0.4 } : { x: 0.5, y: 0.13, unit: hgt * 0.13 });
    } else {
      rig.stage.layout(wide ? { x: 0.62, y: 0.42, unit: hgt * 0.4 } : { x: 0.5, y: 0.24, unit: Math.min(w * 0.52, hgt * 0.23) });
    }
  };

  // Tests take minutes without a touch. Without this, phones dim and lock halfway through.
  let awake: WakeLockSentinel | null = null;
  const stayAwake = async (): Promise<void> => {
    if (document.visibilityState !== 'visible' || leave.signal.aborted) return;
    awake = (await navigator.wakeLock?.request('screen').catch(() => null)) ?? null;
    if (leave.signal.aborted) void awake?.release();
  };
  document.addEventListener('visibilitychange', () => void stayAwake(), { signal: leave.signal });

  const clearReadouts = (): void => {
    readouts?.remove();
    readouts = null;
  };

  function choose(): void {
    clearReadouts();
    root.classList.remove('is-interview');
    void rig.use(null).then(() => {
      if (!leave.signal.aborted) rig.idle();
    });
    if (!rig.stage.tree.branches.length) {
      rig.stage.tree.plant(rig.stage.time + 0.2, CHANNELS);
      for (let i = 0; i < 120; i++) rig.stage.sprout(CHANNELS[i % 6]!, 0.1 + 0.6 * Math.random() ** 2, false, 0.9 + 0.012 * i);
    }
    rig.stage.reveal(0.8, 0.8);
    place('choose');
    show(
      h(
        'div',
        { class: 'choose' },
        h('h2', { tabindex: -1 }, 'What should it try?'),
        h(
          'div',
          { class: 'choices' },
          ...TESTS.map((t) =>
            h(
              'button',
              { class: 'choice', onClick: () => setup(t.mode) },
              h('span', { class: 'choice-name' }, t.name),
              h('span', { class: 'choice-what' }, t.what),
              h('span', { class: 'choice-time' }, t.time),
            ),
          ),
        ),
      ),
    );
  }

  function setup(mode: Mode): void {
    place('camera');
    const status = h('p', { class: 'setup-status', role: 'status' });
    const agree = h('input', { type: 'checkbox', id: 'agree' });
    const listen = h('input', { type: 'checkbox', id: 'listen' });
    listen.checked = hub.on.has(microphone.id);
    const pickFile = h('input', { type: 'file', accept: 'video/*', hidden: true });
    const buttons = h('div', { class: 'actions' });
    const intro: Record<Mode, string> = {
      hidden: 'Prop the phone or laptop up so you don’t have to hold it. Face a window or a lamp, sit back a little, and keep your shoulders in view.',
      practice: 'Prop the phone or laptop up so you don’t have to hold it. Face a window or a lamp, and sit where you can talk out loud.',
      interview: 'Point the camera at the other person’s face, about an arm’s length away, with light on their face and not behind them.',
    };
    const allowed = (): boolean => mode !== 'interview' || agree.checked;
    const start = async (make: () => Source): Promise<void> => {
      if (!allowed()) {
        status.textContent = 'Tick the box first. Only test people who said yes.';
        agree.focus();
        return;
      }
      buttons.replaceChildren();
      status.textContent = 'Starting. The first time, it downloads the face reader (about 9 MB).';
      const source = make();
      try {
        await rig.use(source);
      } catch (e) {
        await rig.use(null);
        if (leave.signal.aborted) return;
        rig.idle();
        status.textContent = PROBLEM[e instanceof CameraError ? e.problem : 'reader'];
        offer();
        return;
      }
      if (leave.signal.aborted) {
        source.stop();
        return;
      }
      void stayAwake();
      if (listen.checked && !source.simulated && !hub.on.has(microphone.id)) {
        // Refused or missing: carry on, and time answers from the lips.
        await hub.connect(microphone).then(
          () => leave.signal.addEventListener('abort', () => void hub.disconnect(microphone)),
          () => undefined,
        );
      }
      check(mode, source);
    };
    const pretend = (): Source => {
      const sim = new SimSource((Date.now() % 100000) + 1, { chroma: 0.0012 });
      const pace = Number(new URLSearchParams(location.search).get('pace')) || 1;
      sim.pace = pace;
      rig.pace = pace;
      return sim;
    };
    const offer = (): void => {
      const camera = (facing: 'user' | 'environment') => () => {
        rig.pace = 1;
        void start(() => new CameraSource(facing));
      };
      buttons.replaceChildren(
        h('button', { class: 'button', onClick: camera(mode === 'interview' ? 'environment' : 'user') }, 'Turn on the camera'),
        ...(mode === 'interview'
          ? [
              h('button', { class: 'button quiet', onClick: camera('user') }, 'Use the front camera'),
              h('button', { class: 'button quiet', onClick: () => pickFile.click() }, 'Open a video'),
            ]
          : []),
        h('button', { class: 'button quiet', onClick: () => void start(pretend) }, 'Use a simulated person'),
      );
    };
    pickFile.addEventListener('change', () => {
      const f = pickFile.files?.[0];
      rig.pace = 1;
      if (f) void start(() => new CameraSource('environment', f));
    });
    offer();
    show(
      h(
        'div',
        { class: 'panel' },
        h('button', { class: 'back', onClick: choose }, 'All tests'),
        h('h2', { tabindex: -1 }, TESTS.find((t) => t.mode === mode)!.name),
        h('p', {}, intro[mode]),
        mode !== 'hidden' &&
          microphone.supported() &&
          h('label', { class: 'agree', for: 'listen' }, listen, h('span', {}, 'Listen too. Sound times answers far better than lips do, and only loudness is measured')),
        mode === 'interview' &&
          h('label', { class: 'agree', for: 'agree' }, agree, h('span', {}, 'They know this is running and agreed to it')),
        status,
        buttons,
        pickFile,
        h('p', { class: 'note' }, 'Frames are measured on this device and thrown away. Nothing is recorded or uploaded.'),
      ),
    );
  }

  /** Shows the live face with a few plain checks until there is enough signal to begin. */
  function check(mode: Mode, source: Source): void {
    rig.stage.tree.clear();
    rig.stage.tree.plant(rig.stage.time + 0.2, CHANNELS);
    rig.stage.reveal(1, 0.9);
    readouts = new Readouts(rig);
    const items = {
      face: h('li', {}, 'Looking for a face'),
      light: h('li', {}, 'Checking the light'),
      size: h('li', {}, 'Checking the distance'),
      pulse: h('li', {}, 'Looking for a pulse, which takes about 15 seconds'),
    };
    const set = (li: HTMLElement, ok: boolean | null, text: string): void => {
      if (li.textContent !== text) li.textContent = text;
      li.className = ok === null ? '' : ok ? 'ok' : 'bad';
    };
    const film = source instanceof CameraSource && source.recorded ? source.video : null;
    film?.classList.add('film');
    const voice = !!film || (!source.simulated && hub.on.has(microphone.id)) ? h('li', {}, 'Listening for a voice') : null;
    const begin = h('button', { class: 'button', disabled: true }, 'Begin');
    const stop = rig.onLive((l: Live) => {
      set(items.face, l.face, l.face ? 'Face found' : 'No face in view');
      if (l.face) {
        set(
          items.light,
          l.luma > 55 && l.clip < 0.25,
          l.luma <= 55 ? 'Too dark. Turn toward a window or lamp' : l.clip >= 0.25 ? 'Too bright on the skin. Move out of direct sun' : 'Good light',
        );
        set(items.size, l.size > 95, l.size > 95 ? 'Good distance' : 'Too far away. Come closer');
        const sure = l.pulseRel > 0.15;
        set(
          items.pulse,
          l.bpm > 30 ? (sure ? true : null) : null,
          sure
            ? `Pulse found: ${Math.round(l.bpm)} beats a minute`
            : l.bpm <= 30
              ? 'Looking for a pulse, which takes about 15 seconds'
              : l.fps < 12
                ? 'This device is too slow to read a pulse. You can begin without it'
                : 'Pulse is faint. You can begin, but it will count for less',
        );
      }
      if (voice) set(voice, l.heard || null, l.heard ? 'Voice heard' : film ? 'Listening for a voice' : 'Say something, so it can hear you');
      begin.disabled = !l.face;
    });
    leave.signal.addEventListener('abort', stop);
    const plugged = attachSensors(rig.engine, source);
    const sound = film ? hearVideo(film, rig.engine) : null;
    const sensors = (): void => {
      plugged();
      sound?.();
    };
    leave.signal.addEventListener('abort', sensors);
    begin.addEventListener('click', () => {
      stop();
      const sitting: Sitting = {
        rig,
        root,
        signal: leave.signal,
        source,
        sim: source instanceof SimSource ? source : null,
        show,
        go,
        again() {
          sensors();
          choose();
        },
      };
      if (film) {
        film.pause();
        film.currentTime = 0;
      }
      if (mode !== 'interview') clearReadouts();
      const run = { hidden: runHidden, practice: runPractice, interview: runInterview }[mode];
      run(sitting, readouts).catch((e: unknown) => {
        if (e instanceof DOMException && e.name === 'AbortError') return;
        throw e;
      });
    });
    show(
      readouts.lines,
      readouts.el,
      h(
        'div',
        { class: 'panel' },
        h('button', { class: 'back', onClick: choose }, 'All tests'),
        h('h2', { tabindex: -1 }, source.simulated ? 'Simulated person ready' : film ? 'Play a few seconds' : 'Get comfortable'),
        film,
        h('ul', { class: 'checks' }, ...Object.values(items), voice),
        h('div', { class: 'actions' }, begin),
      ),
    );
  }

  return {
    el: root,
    mount() {
      choose();
      const resize = (): void => rig.stage.resize();
      addEventListener('resize', resize);
      return () => {
        leave.abort();
        void awake?.release();
        clearReadouts();
        rig.pace = 1;
        void rig.use(null);
        removeEventListener('resize', resize);
      };
    },
  };
}
