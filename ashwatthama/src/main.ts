import './styles.css';
import { accuracy } from './ui/accuracy.ts';
import { h } from './ui/dom.ts';
import { landing, type View } from './ui/landing.ts';
import { research } from './ui/research.ts';
import { Rig } from './ui/rig.ts';
import { sensors } from './ui/sensors.ts';
import { session } from './ui/session.ts';

const app = document.getElementById('app')!;
const rig = new Rig(document.getElementById('stage') as HTMLCanvasElement);

const routes: Record<string, (rig: Rig, go: (r: string) => void) => View> = {
  '': landing,
  start: session,
  accuracy,
  research,
  sensors,
};

const PAGES = [
  ['accuracy', 'Accuracy'],
  ['research', 'Research'],
  ['sensors', 'Sensors'],
] as const;

let leave: (() => void) | null = null;
const go = (route: string): void => {
  location.hash = route ? `#/${route}` : '#/';
};

function show(): void {
  const route = location.hash.replace(/^#\/?/, '');
  leave?.();
  const view = (routes[route] ?? landing)(rig, go);
  app.replaceChildren(
    h(
      'header',
      { class: 'bar' },
      h('a', { class: 'bar-home', href: '#/', 'aria-label': 'Ashwatthama, home', translate: 'no' }, 'Ashwatthama'),
      h(
        'nav',
        { 'aria-label': 'Pages' },
        ...PAGES.map(([id, name]) => h('a', { href: `#/${id}`, 'aria-current': route === id ? 'page' : null }, name)),
      ),
    ),
    view.el,
  );
  window.scrollTo(0, 0);
  leave = view.mount();
}
addEventListener('hashchange', show);
show();

if (import.meta.env.DEV) Object.assign(window, { rig });
