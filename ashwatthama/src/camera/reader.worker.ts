/// <reference lib="webworker" />
import { FaceLandmarker, FilesetResolver } from '@mediapipe/tasks-vision';
import type { Sample } from '../engine/recorder.ts';
import {
  ChestFollower,
  POINTS,
  STRIP,
  geometry,
  poseFrom,
  skinBox,
  skinColour,
} from './measure-face.ts';
import type { FromReader, ToReader } from './protocol.ts';

/**
 * Finds the face and measures it, off the main thread. Frames arrive as bitmaps, are measured, and
 * are handed straight back for display. Nothing is saved and nothing leaves the device.
 */
const scope = self as unknown as DedicatedWorkerGlobalScope;
let finder: FaceLandmarker | null = null;
const chest = new ChestFollower();
const skinCanvas = new OffscreenCanvas(8, 8);
const skin = skinCanvas.getContext('2d', { willReadFrequently: true })!;
const stripCanvas = new OffscreenCanvas(STRIP.w, STRIP.h);
const strip = stripCanvas.getContext('2d', { willReadFrequently: true })!;
let lastMs = -1;

const send = (m: FromReader, transfer: Transferable[] = []): void => scope.postMessage(m, transfer);

const EMPTY: Omit<Sample, 't'> = {
  ok: false,
  rgb: new Float32Array(12),
  open: 0,
  shut: 0,
  gazeX: 0,
  gazeY: 0,
  lip: 0,
  press: 0,
  browDown: 0,
  browUp: 0,
  smile: 0,
  cheek: 0,
  skew: 0,
  yaw: 0,
  pitch: 0,
  roll: 0,
  bob: 0,
  chest: NaN,
  size: 0,
  luma: 0,
  clip: 0,
};

let make: ((d: 'GPU' | 'CPU') => Promise<FaceLandmarker>) | null = null;
let delegate: 'GPU' | 'CPU' = 'GPU';
/** Time spent on recent frames, to notice a graphics chip that is slower than the processor. */
const spent: number[] = [];

async function init(wasm: string, model: string, prefer?: 'CPU'): Promise<void> {
  const files = await FilesetResolver.forVisionTasks(wasm, true);
  make = (d) =>
    FaceLandmarker.createFromOptions(files, {
      baseOptions: { modelAssetPath: model, delegate: d },
      runningMode: 'VIDEO',
      numFaces: 1,
      outputFaceBlendshapes: true,
      outputFacialTransformationMatrixes: true,
    });
  delegate = prefer ?? 'GPU';
  try {
    finder = await make(delegate);
  } catch (e) {
    if (delegate === 'CPU') throw e;
    delegate = 'CPU';
    finder = await make('CPU');
  }
  send({ type: 'ready', delegate });
}

/** Swaps to the processor when the graphics path can't keep up with the camera. */
function reconsider(ms: number): void {
  if (delegate === 'CPU' || !make) return;
  spent.push(ms);
  // The first few frames include one-off warm-up work.
  if (spent.length < 25) return;
  const mid = spent.slice(5).sort((a, b) => a - b)[10]!;
  spent.length = 0;
  if (mid < 45) return;
  delegate = 'CPU';
  const slow = finder;
  void make('CPU').then((f) => {
    finder = f;
    lastMs = -1;
    slow?.close();
  });
}

function read(image: ImageBitmap, t: number): void {
  if (!finder) {
    image.close();
    return;
  }
  // The model needs whole, strictly increasing milliseconds.
  const ms = Math.max(lastMs + 1, Math.round(t * 1000));
  lastMs = ms;
  const began = performance.now();
  const res = finder.detectForVideo(image, ms);
  reconsider(performance.now() - began);
  const found = res.faceLandmarks[0];
  if (!found) {
    chest.reset();
    send({ type: 'read', sample: { ...EMPTY, t }, points: null, image }, [image]);
    return;
  }
  const w = image.width;
  const h = image.height;
  const p = new Float32Array(POINTS * 3);
  found.forEach((q, i) => p.set([q.x, q.y, q.z], 3 * i));
  const blend: Record<string, number> = {};
  for (const c of res.faceBlendshapes[0]?.categories ?? []) blend[c.categoryName] = c.score;
  const m = res.facialTransformationMatrixes[0]?.data;
  const pose = m ? poseFrom(m) : { yaw: 0, pitch: 0, roll: 0 };

  const box = skinBox(p, w, h);
  if (skinCanvas.width < box.width || skinCanvas.height < box.height) {
    skinCanvas.width = box.width + 32;
    skinCanvas.height = box.height + 32;
  }
  skin.drawImage(image, box.x, box.y, box.width, box.height, 0, 0, box.width, box.height);
  const { data } = skin.getImageData(0, 0, box.width, box.height);
  const colour = skinColour({ data, ...box }, p, w, h);

  let moved = NaN;
  const s = chest.place(p, w, h);
  if (s) {
    strip.drawImage(image, s.x, s.y, s.w, s.h, 0, 0, STRIP.w, STRIP.h);
    moved = chest.update(
      strip.getImageData(0, 0, STRIP.w, STRIP.h).data,
      (p[3 * 152 + 1]! - p[3 * 10 + 1]!) * h,
    );
  }
  const sample: Sample = { t, ok: true, ...geometry(p, blend, pose, w, h), ...colour, chest: moved };
  send({ type: 'read', sample, points: p, image }, [image, p.buffer]);
}

scope.onmessage = ({ data }: MessageEvent<ToReader>) => {
  if (data.type === 'init') {
    init(data.wasm, data.model, data.prefer).catch((e: unknown) =>
      send({ type: 'failed', message: e instanceof Error ? e.message : String(e) }),
    );
  } else read(data.image, data.t);
};
