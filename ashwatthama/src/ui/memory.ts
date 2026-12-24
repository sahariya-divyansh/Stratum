import type { Effects } from '../engine/fusion.ts';

/** The little that is kept between visits. It stays in this browser and holds no images or audio. */
export interface Memory {
  /** What the practice test learned about this person's tells. */
  effects?: Effects;
  practice?: { correct: number; total: number; chance: number };
  hidden?: { right: number; total: number };
}

const KEY = 'ashwatthama';

export function recall(): Memory {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? '{}') as Memory;
  } catch {
    return {};
  }
}

export function remember(change: Partial<Memory>): Memory {
  const next = { ...recall(), ...change };
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    // Private windows can refuse storage. The test still works, it just won't be remembered.
  }
  return next;
}

export const forget = (): void => localStorage.removeItem(KEY);
