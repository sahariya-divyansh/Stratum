import { ADAPTERS, hub } from '../sensors/index.ts';
import type { SensorAdapter } from '../sensors/types.ts';
import { h } from './dom.ts';
import type { View } from './landing.ts';
import { forget, recall } from './memory.ts';
import type { Rig } from './rig.ts';

const SKETCH = `// Two finger electrodes on a GSR module, signal pin to A0.
void setup() {
  Serial.begin(115200);
}
void loop() {
  long sum = 0;
  for (int i = 0; i < 20; i++) { sum += analogRead(A0); delay(2); }
  Serial.println(sum / 20.0);   // one number per line, about 25 a second
}`;

const ADAPTER = `import type { SensorAdapter } from './types.ts';

export const mySensor: SensorAdapter = {
  id: 'my-sensor',
  name: 'My sensor',
  feed: 'sweat',                 // or 'heart' or 'voice'
  unit: 'conductance',
  about: 'What it is and why it helps.',
  needs: 'What browser or cable it needs.',
  supported: () => true,
  async connect(emit, lost) {
    // Open your device here, then call emit(value) for every reading.
  },
  async disconnect() {},
};`;

export function sensors(rig: Rig, go: (r: string) => void): View {
  const off: (() => void)[] = [];
  const card = (a: SensorAdapter): HTMLElement => {
    const value = h('b', { class: 'sensor-value' }, '–');
    const status = h('p', { class: 'note', role: 'status' });
    const button = h('button', { class: 'button quiet' });
    const paint = (): void => {
      const on = hub.on.has(a.id);
      button.textContent = on ? 'Disconnect' : 'Connect';
      if (!on) value.textContent = '–';
      button.disabled = !a.supported();
      if (!a.supported()) status.textContent = `This browser can’t use it. ${a.needs}`;
    };
    button.addEventListener('click', () => {
      status.textContent = '';
      const job = hub.on.has(a.id) ? hub.disconnect(a) : hub.connect(a);
      job.catch((e: unknown) => {
        const name = e instanceof DOMException ? e.name : '';
        status.textContent =
          name === 'NotFoundError'
            ? 'Nothing was chosen. Turn the sensor on, then try again.'
            : name === 'NotAllowedError'
              ? 'The browser blocked it. Allow it from the icon beside the web address, then try again.'
              : 'It didn’t connect. Check that it is on and not in use by another app.';
      });
    });
    off.push(hub.onChange(paint));
    off.push(
      hub.listen((from, v) => {
        if (from.id === a.id) value.textContent = Math.abs(v) < 20 ? v.toFixed(2) : String(Math.round(v)).replace('-', '−');
      }),
    );
    paint();
    return h('li', {}, h('div', {}, h('h3', {}, a.name), h('p', {}, a.about), status), h('div', { class: 'sensor-side' }, value, h('span', {}, a.unit), button));
  };

  const pretend = h('input', { type: 'checkbox', id: 'pretend' });
  pretend.checked = hub.pretend;
  pretend.addEventListener('change', () => {
    hub.pretend = pretend.checked;
  });

  const saved = h('p', {});
  const wipe = h('button', { class: 'button quiet' }, 'Forget me');
  const memory = (): void => {
    const m = recall();
    const parts = [
      m.practice && `your practice score (${m.practice.correct} of ${m.practice.total})`,
      m.effects && 'what it learned about your tells',
      m.hidden && `your hidden-word tally (${m.hidden.right} of ${m.hidden.total})`,
    ].filter(Boolean);
    saved.textContent = parts.length ? `This browser is keeping ${parts.join(', ')}. No pictures, video or sound.` : 'Nothing is saved in this browser yet.';
    wipe.hidden = !parts.length;
  };
  wipe.addEventListener('click', () => {
    forget();
    memory();
  });
  memory();

  const el = h(
    'main',
    { class: 'page' },
    h('h1', {}, 'Add a sensor'),
    h('p', { class: 'page-lead' }, 'The camera is enough to start. The microphone is the easiest thing to add, and a sensor on the skin is steadier than any camera. Connect one here, then run any test.'),
    h('ul', { class: 'sensor-list' }, ...ADAPTERS.map(card)),
    h('label', { class: 'agree', for: 'pretend' }, pretend, h('span', {}, 'Give simulated people a pretend microphone and finger sensor, to see what they add')),
    h('section', {},
      h('h2', {}, 'Build the finger sensor'),
      h('p', {}, 'You need an Arduino or similar board and a Grove GSR module or any copy of it. Put the two electrodes on neighbouring fingers of one hand, load this sketch, and plug the board into the computer.'),
      h('pre', { tabindex: 0 }, h('code', {}, SKETCH)),
      h('p', { class: 'aside' }, 'Run the board from a laptop on battery, not from a wall charger, whenever electrodes touch someone’s skin.'),
    ),
    h('section', {},
      h('h2', {}, 'Write your own'),
      h('p', {}, 'A sensor is one small file. Copy this into src/sensors, fill in the two functions, and add it to the list in index.ts. The engine handles the rest.'),
      h('pre', { tabindex: 0 }, h('code', {}, ADAPTER)),
    ),
    h('section', {}, h('h2', {}, 'What this browser remembers'), saved, h('div', { class: 'actions' }, wipe)),
    h('div', { class: 'actions page-end' }, h('button', { class: 'button', onClick: () => go('start') }, 'Run a test')),
  );
  return {
    el,
    mount() {
      rig.stage.reveal(0, 0);
      rig.hidden = true;
      return () => {
        rig.hidden = false;
        for (const f of off) f();
      };
    },
  };
}
