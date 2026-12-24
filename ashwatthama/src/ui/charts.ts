import type { Share } from '../sim/summary.ts';
import { h, pct, s } from './dom.ts';

/** One line of a dot chart: a measured share and its 95% range. */
export interface DotRow {
  name: string;
  value: Share;
  /** Extra line for the tooltip. */
  more?: string;
  /** The row the chart is about; the others are drawn quieter. */
  lead?: boolean;
}

export interface Mark {
  at: number;
  name: string;
}

const tip = h('div', { class: 'tip-box', role: 'status', hidden: true });
function hover(el: Element, text: () => string): void {
  const place = (x: number, y: number): void => {
    if (!tip.isConnected) document.body.append(tip);
    tip.textContent = text();
    tip.hidden = false;
    const w = tip.offsetWidth;
    tip.style.left = `${Math.max(8, Math.min(innerWidth - w - 8, x - w / 2))}px`;
    tip.style.top = `${Math.max(8, y - tip.offsetHeight - 14)}px`;
  };
  el.addEventListener('pointermove', (e) => place((e as PointerEvent).clientX, (e as PointerEvent).clientY));
  el.addEventListener('pointerleave', () => (tip.hidden = true));
  el.addEventListener('focus', () => {
    const r = el.getBoundingClientRect();
    place(r.left + r.width / 2, r.top);
  });
  el.addEventListener('blur', () => (tip.hidden = true));
}

const range = (v: Share): string => `${pct(v.lo)} to ${pct(v.hi)}`;

/** Horizontal dots with ranges. Every value is printed, so the chart also reads as a list. */
export function dots(
  rows: readonly DotRow[],
  o: { min: number; max: number; marks: readonly Mark[]; label: string; of?: string },
): HTMLElement {
  const of = o.of ?? 'simulated people';
  const x = (v: number): string => `${(100 * (v - o.min)) / (o.max - o.min)}%`;
  return h(
    'div',
    { class: 'dots', role: 'table', 'aria-label': o.label },
    h(
      'div',
      { class: 'dots-marks', 'aria-hidden': 'true' },
      ...o.marks.map((m) => h('span', { style: { left: x(m.at) } }, h('em', {}, m.name))),
    ),
    ...rows.map((r) => {
      const track = h(
        'span',
        { class: 'dots-track', role: 'cell', tabindex: 0, 'aria-label': `${pct(r.value.p)}, range ${range(r.value)}, ${r.value.n} ${of}` },
        h('i', { class: 'dots-range', style: { left: x(Math.max(o.min, r.value.lo)), right: `calc(100% - ${x(Math.min(o.max, r.value.hi))})` } }),
        h('i', { class: 'dots-dot', style: { left: x(r.value.p) } }),
      );
      hover(track, () => `${r.name}: ${pct(r.value.p)}. 95% range ${range(r.value)}, from ${r.value.n.toLocaleString('en')} ${of}.${r.more ? ` ${r.more}` : ''}`);
      return h('div', { class: `dots-row${r.lead ? ' is-lead' : ''}`, role: 'row' }, h('span', { class: 'dots-name', role: 'rowheader' }, r.name), track, h('b', { role: 'cell' }, pct(r.value.p)));
    }),
  );
}

/** What it said against what happened. Dots on the line mean its percentages can be taken at face value. */
export function honesty(points: readonly { said: number; happened: Share }[]): HTMLElement {
  const W = 340;
  const H = 300;
  const L = 44;
  const B = 40;
  const x = (v: number): number => L + v * (W - L - 20);
  const y = (v: number): number => H - B - v * (H - B - 14);
  const svg = s('svg', { viewBox: `0 0 ${W} ${H}`, class: 'honesty', role: 'img', 'aria-label': `Said against happened: ${points.map((p) => `${pct(p.said)} came true ${pct(p.happened.p)}`).join(', ')}` });
  for (const v of [0, 0.25, 0.5, 0.75, 1]) {
    svg.append(
      s('path', { d: `M${x(0)} ${y(v)}H${x(1)}`, class: 'grid' }),
      s('text', { x: L - 8, y: y(v) + 4, 'text-anchor': 'end' }, pct(v)),
      s('text', { x: x(v), y: H - B + 20, 'text-anchor': 'middle' }, pct(v)),
    );
  }
  svg.append(s('path', { d: `M${x(0)} ${y(0)}L${x(1)} ${y(1)}`, class: 'ideal' }));
  for (const p of points) {
    const g = s('g', { tabindex: 0, class: 'honesty-dot' });
    g.append(
      s('path', { d: `M${x(p.said)} ${y(p.happened.lo)}V${y(p.happened.hi)}`, class: 'span' }),
      s('circle', { cx: x(p.said), cy: y(p.happened.p), r: 5.5 }),
      s('rect', { x: x(p.said) - 14, y: y(1), width: 28, height: y(0) - y(1), fill: 'transparent' }),
    );
    hover(g, () => `When it said ${pct(p.said)}, the person was lying ${pct(p.happened.p)} of the time (${range(p.happened)}), over ${p.happened.n} simulated interviews.`);
    svg.append(g);
  }
  return h('figure', { class: 'honesty-fig' }, svg, h('figcaption', {}, 'Across: the chance of a lie it gave. Up: how often the person really was lying. The line is perfect honesty.'));
}
