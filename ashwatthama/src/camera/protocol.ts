import type { Sample } from '../engine/recorder.ts';

/** Messages between the page and the face-reading worker. */
export type ToReader =
  | { type: 'init'; wasm: string; model: string; prefer?: 'CPU' }
  | { type: 'frame'; image: ImageBitmap; t: number };

export type FromReader =
  | { type: 'ready'; delegate: 'GPU' | 'CPU' }
  | { type: 'failed'; message: string }
  | { type: 'read'; sample: Sample; points: Float32Array | null; image: ImageBitmap };
