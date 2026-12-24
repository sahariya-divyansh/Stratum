/// <reference lib="webworker" />
import { rng } from '../engine/dsp.ts';
import { drawRoom } from './person.ts';
import { interview, sit } from './session.ts';

/** Interviews fresh simulated people one after another and reports each as it finishes. */
const scope = self as unknown as DedicatedWorkerGlobalScope;
scope.onmessage = ({ data }: MessageEvent<{ seed: number; n: number }>) => {
  for (let i = 0; i < data.n; i++) {
    const seed = (data.seed + i * 104_729) >>> 0;
    const lie = i % 2 === 0;
    const { reading } = interview(sit(seed, drawRoom('typical', rng(seed + 1))), {
      baseline: 5,
      topic: 4,
      lie,
      drop: ['detail', 'sweat'],
    });
    scope.postMessage({ lie, p: reading.p });
  }
};
