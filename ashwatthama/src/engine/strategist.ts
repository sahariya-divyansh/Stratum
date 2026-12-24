import type { Reading } from './fusion.ts';

export interface Advice {
  kind: 'known' | 'topic';
  /** They couldn't have prepared for it. Compared only with other surprise questions. */
  surprise: boolean;
  /** What to do next, said to the person asking. */
  tip: string;
  example: string;
  why: string;
}

/** Known-true questions to open with. Two are surprises, to learn how much a surprise slows them. */
export const WARM_UP = 5;
const OPENERS: readonly { surprise: boolean; example: string }[] = [
  { surprise: false, example: 'What did you do this morning?' },
  { surprise: false, example: 'How do you usually get to work?' },
  { surprise: true, example: 'What was I wearing when you came in?' },
  { surprise: false, example: 'Tell me about the last film we saw.' },
  { surprise: true, example: 'Who sat on your left at dinner yesterday?' },
];

/**
 * Picks the next question worth asking. How you ask matters more than how you watch, and that is
 * the part a camera can't do for you.
 */
export function advise(known: number, sinceKnown: number, topic: number, r: Reading | null): Advice {
  const opener = OPENERS[known];
  if (opener) {
    return {
      kind: 'known',
      surprise: opener.surprise,
      tip:
        known === 0
          ? 'Start with something you already know is true'
          : opener.surprise
            ? `Surprise them with something you know (${known} of ${WARM_UP})`
            : `Ask something you know is true (${known} of ${WARM_UP})`,
      example: opener.example,
      why: opener.surprise
        ? 'Surprise questions slow honest people down too. It has to see by how much before it can read one.'
        : 'It needs to see this person being honest first. Pick questions as long and as personal as the real one.',
    };
  }
  if (topic === 0) {
    return {
      kind: 'topic',
      surprise: false,
      tip: 'Now ask what you want to know, and keep it open',
      example: 'Tell me everything about that evening.',
      why: 'Open questions get longer answers, and long answers hold more to read.',
    };
  }
  if (sinceKnown >= 4) {
    return {
      kind: 'known',
      surprise: false,
      tip: 'Slip in another question you know is true',
      example: 'What did you have for lunch?',
      why: 'People relax or tire as you go. This checks that their normal hasn’t drifted.',
    };
  }
  if (topic % 2 === 1) {
    return {
      kind: 'topic',
      surprise: true,
      tip: 'Ask something they won’t have rehearsed',
      example: 'Where was everyone standing when you walked in?',
      why: 'A prepared lie comes out quickly. A surprise question makes it slow again.',
    };
  }
  if (r?.verdict === 'lie') {
    return {
      kind: 'topic',
      surprise: false,
      tip: 'Ask for a detail you could check',
      example: 'Who saw you there? What did you pay with?',
      why: 'Honest people offer things that can be verified. People who lie tend to avoid them.',
    };
  }
  return {
    kind: 'topic',
    surprise: false,
    tip: 'Ask for the same story from the end to the beginning',
    example: 'Start from when you got home and work backwards.',
    why: 'Telling it in reverse is harder when it has to be made up. Studies disagree about how much this helps.',
  };
}
