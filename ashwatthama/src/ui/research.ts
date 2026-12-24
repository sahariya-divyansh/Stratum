import { REFERENCES, reference } from '../data/references.ts';
import { TOPICS } from '../data/research.ts';
import { CUES } from '../engine/evidence.ts';
import { INK } from '../stage/palette.ts';
import { h, type Kid } from './dom.ts';
import type { View } from './landing.ts';
import type { Rig } from './rig.ts';

/** Splits text at [id] markers and turns each into a numbered link. */
function cited(text: string, order: string[]): Kid[] {
  return text.split(/\s*\[([a-z0-9]+)\]/i).map((part, i) => {
    if (i % 2 === 0) return part;
    const r = reference(part);
    if (!order.includes(part)) order.push(part);
    return h('a', { class: 'cite', href: r.url, target: '_blank', rel: 'noreferrer', title: `${r.who} (${r.year}). ${r.title}` }, String(order.indexOf(part) + 1));
  });
}

export function research(rig: Rig, go: (r: string) => void): View {
  const order: string[] = [];
  const biggest = Math.max(...CUES.map((c) => Math.abs(c.d)));
  const cues = [...CUES].sort((a, b) => Math.abs(b.d) - Math.abs(a.d));
  const topics = TOPICS.map((t) =>
    h(
      'section',
      { id: `topic-${t.id}` },
      h('h2', {}, t.title),
      ...t.body.map((p) => h('p', {}, ...cited(p, order))),
      h('p', { class: 'so' }, h('b', {}, 'What it changed here. '), t.so),
    ),
  );
  const table = h(
    'section',
    {},
    h('h2', {}, 'The evidence table'),
    h('p', {}, 'These numbers are built into the engine. The bar is how far a sign shifts when someone lies, compared with their own ordinary ups and downs. The pale part is how much that differs between people. Where it is longer than the solid bar, plenty of people go the other way.'),
    h(
      'ul',
      { class: 'cues' },
      ...cues.map((c) =>
        h(
          'li',
          { style: { '--ink': INK[c.channel], '--d': String(Math.abs(c.d) / (biggest * 2)), '--t': String((Math.abs(c.d) + c.tau) / (biggest * 2)) } },
          h('div', { class: 'cue-head' }, h('h3', {}, c.name), h('span', {}, c.d === 0 ? 'No effect' : `${Math.abs(c.d).toFixed(2)} ${c.d > 0 ? 'more' : 'less'}`)),
          h('span', { class: 'cue-bar', 'aria-hidden': 'true' }),
          h('p', {}, c.why, ...cited(c.refs.map((r) => `[${r}]`).join(' '), order)),
        ),
      ),
    ),
  );
  for (const r of REFERENCES) if (!order.includes(r.id)) order.push(r.id);
  const el = h(
    'main',
    { class: 'page' },
    h('h1', {}, 'What science knows about lying'),
    h('p', { class: 'page-lead' }, `Drawn from ${REFERENCES.length} papers, court rulings, reviews and news reports. The short version: no sign proves a lie, most famous ones are myths, and how you ask matters more than how closely you watch.`),
    h('nav', { class: 'jump', 'aria-label': 'Topics' }, ...TOPICS.map((t) => h('button', { onClick: () => document.getElementById(`topic-${t.id}`)?.scrollIntoView({ behavior: 'smooth' }) }, t.title))),
    ...topics.slice(0, 2),
    table,
    ...topics.slice(2),
    h(
      'section',
      { class: 'sources' },
      h('h2', {}, 'Sources'),
      h('p', {}, 'Those marked “read in full” were. The rest were read as abstracts and quoted excerpts, so check the original before relying on a detail.'),
      h('ol', {}, ...order.map((id) => {
        const r = reference(id);
        return h('li', {}, `${r.who} (${r.year}). `, h('a', { href: r.url, target: '_blank', rel: 'noreferrer' }, r.title), `. ${r.where}.`, r.read === 'full' && ' Read in full.');
      })),
    ),
    h('div', { class: 'actions page-end' }, h('button', { class: 'button', onClick: () => go('start') }, 'Try it'), h('button', { class: 'button quiet', onClick: () => go('accuracy') }, 'See how accurate it is')),
  );
  return {
    el,
    mount() {
      rig.stage.reveal(0, 0);
      rig.hidden = true;
      return () => {
        rig.hidden = false;
      };
    },
  };
}
