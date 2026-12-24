// Turns the site's research content into docs/RESEARCH.md, so the two can't drift apart.
import { writeFile } from 'node:fs/promises';
import { CUES, HIDDEN_CUES } from '../src/engine/evidence.ts';
import { REFERENCES, reference } from '../src/data/references.ts';
import { TOPICS } from '../src/data/research.ts';

const used = [];
const cite = (text) =>
  text.replace(/\s*\[([a-z0-9]+)\]/gi, (_, id) => {
    reference(id);
    if (!used.includes(id)) used.push(id);
    return ` [${used.indexOf(id) + 1}]`;
  });
const link = (id) => {
  if (!used.includes(id)) used.push(id);
  return `[${used.indexOf(id) + 1}]`;
};

const out = ['# Research', '', 'What is known about spotting lies, and what this project does about it. Generated from `src/data/research.ts` by `npm run docs`.', ''];
for (const t of TOPICS) out.push(`## ${t.title}`, '', ...t.body.flatMap((p) => [cite(p), '']), `**What it changed here:** ${t.so}`, '');

const signed = (d) => (d > 0 ? `+${d}` : String(d));
out.push('## The evidence table', '', 'These numbers are the engine’s starting beliefs and the simulator’s world. "Shift" is the average change when lying, in units of a person’s own answer-to-answer variation. "Spread" is how much that differs between people.', '', '| Sign | Shift | Spread | Why | Sources |', '|---|---|---|---|---|');
for (const c of CUES) out.push(`| ${c.name} | ${signed(c.d)} | ${c.tau} | ${c.why} | ${c.refs.map(link).join(' ')} |`);
out.push('', 'For the hidden-word test, per showing of the hidden word:', '', '| Sign | Shift | Spread | Why | Sources |', '|---|---|---|---|---|');
for (const c of HIDDEN_CUES) out.push(`| ${c.name} | ${signed(c.d)} | ${c.tau} | ${c.why} | ${c.refs.map(link).join(' ')} |`);

for (const r of REFERENCES) if (!used.includes(r.id)) used.push(r.id);
out.push('', '## Sources', '', 'Papers marked "full" were read in full. The rest were read as abstracts and quoted excerpts, so check the original before relying on a detail.', '');
used.forEach((id, i) => {
  const r = reference(id);
  out.push(`${i + 1}. ${r.who} (${r.year}). [${r.title}](${r.url}). ${r.where}.${r.read === 'full' ? ' Read in full.' : ''}`);
});
await writeFile(new URL('../docs/RESEARCH.md', import.meta.url), `${out.join('\n')}\n`);
console.log(`docs/RESEARCH.md: ${TOPICS.length} topics, ${used.length} sources`);
