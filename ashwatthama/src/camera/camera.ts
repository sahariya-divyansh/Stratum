import type { FaceFrame } from '../stage/stage.ts';
import type { FromReader, ToReader } from './protocol.ts';
import type { Source } from './source.ts';

export type CameraProblem = 'refused' | 'missing' | 'busy' | 'insecure' | 'reader' | 'file';

export class CameraError extends Error {
  readonly problem: CameraProblem;
  constructor(problem: CameraProblem, detail = '') {
    super(detail || problem);
    this.problem = problem;
  }
}

const base = new URL(import.meta.env.BASE_URL, document.baseURI);

/** The face reader is slow to load, so one is kept and shared by every camera session. */
let reader: Promise<Worker> | null = null;
function openReader(): Promise<Worker> {
  reader ??= new Promise<Worker>((resolve, reject) => {
    const w = new Worker(new URL('./reader.worker.ts', import.meta.url), { type: 'module', name: 'reader' });
    const fail = (why: string): void => {
      reader = null;
      w.terminate();
      reject(new CameraError('reader', why));
    };
    w.onerror = (e) => fail(e.message);
    w.onmessage = ({ data }: MessageEvent<FromReader>) => {
      if (data.type === 'ready') resolve(w);
      if (data.type === 'failed') fail(data.message);
    };
    const init: ToReader = {
      type: 'init',
      wasm: new URL('mediapipe/wasm', base).href,
      model: new URL('mediapipe/face_landmarker.task', base).href,
      ...(new URLSearchParams(location.search).has('cpu') ? { prefer: 'CPU' as const } : {}),
    };
    w.postMessage(init);
  });
  return reader;
}

/** A camera or a video file, read by the face model in a background thread. */
export class CameraSource implements Source {
  readonly simulated = false;
  onFrame: ((f: FaceFrame) => void) | null = null;
  readonly video = document.createElement('video');
  private readonly facing: 'user' | 'environment';
  private readonly file: File | null;
  private worker: Worker | null = null;
  private stream: MediaStream | null = null;
  private busy = false;
  private running = false;
  private handle = 0;

  constructor(facing: 'user' | 'environment' = 'user', file: File | null = null) {
    this.facing = facing;
    this.file = file;
    this.video.playsInline = true;
    this.video.muted = !file;
    this.video.controls = !!file;
  }

  /** True for a recording, which the visitor plays and pauses themselves. */
  get recorded(): boolean {
    return this.file !== null;
  }

  async start(): Promise<void> {
    if (this.file) {
      this.video.src = URL.createObjectURL(this.file);
      await new Promise<void>((resolve, reject) => {
        this.video.addEventListener('loadeddata', () => resolve(), { once: true });
        this.video.addEventListener('error', () => reject(new CameraError('file')), { once: true });
      });
    } else {
      if (!navigator.mediaDevices?.getUserMedia) throw new CameraError('insecure');
      this.stream = await navigator.mediaDevices
        .getUserMedia({
          audio: false,
          video: {
            facingMode: this.facing,
            width: { ideal: 640 },
            height: { ideal: 480 },
            frameRate: { ideal: 30 },
          },
        })
        .catch((e: unknown) => {
          const name = e instanceof DOMException ? e.name : '';
          throw new CameraError(
            name === 'NotAllowedError' ? 'refused' : name === 'NotReadableError' ? 'busy' : 'missing',
          );
        });
      this.video.srcObject = this.stream;
      // Some phones only decode a video that is part of the page, so it sits there unseen.
      this.video.className = 'camera-feed';
      document.body.append(this.video);
    }
    this.worker = await openReader();
    this.worker.onmessage = ({ data }: MessageEvent<FromReader>) => {
      if (data.type !== 'read') return;
      this.busy = false;
      if (!this.running) {
        data.image.close();
        return;
      }
      this.onFrame?.({
        sample: data.sample,
        points: data.points,
        image: data.image,
        w: data.image.width,
        h: data.image.height,
        mirror: !this.file && this.facing === 'user',
      });
    };
    this.running = true;
    if (!this.file) await this.video.play();
    this.next();
  }

  stop(): void {
    this.running = false;
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    if (this.handle) this.video.cancelVideoFrameCallback?.(this.handle);
    this.video.pause();
    if (this.file) URL.revokeObjectURL(this.video.src);
    this.video.srcObject = null;
    if (!this.file) this.video.remove();
  }

  private next(): void {
    if (!this.running) return;
    if (this.video.requestVideoFrameCallback) {
      this.handle = this.video.requestVideoFrameCallback((now, meta) => {
        // The capture time is steadier than the moment this callback happens to run. A recording has
        // none, and it can be wound back, so there the wall clock is the only one that always runs on.
        this.grab((meta.captureTime ?? now) / 1000);
        this.next();
      });
    } else {
      requestAnimationFrame((now) => {
        this.grab(now / 1000);
        this.next();
      });
    }
  }

  private grab(t: number): void {
    // Skip frames while the reader is busy, so readings stay current on slow phones.
    if (this.busy || !this.worker || this.video.readyState < 2) return;
    this.busy = true;
    createImageBitmap(this.video)
      .then((image) => {
        const m: ToReader = { type: 'frame', image, t };
        this.worker?.postMessage(m, [image]);
      })
      .catch(() => {
        this.busy = false;
      });
  }
}
