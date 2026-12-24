import { rng } from '../engine/dsp.ts';
import type { Sample } from '../engine/recorder.ts';
import { ROOMS, SimPerson, drawTraits, type Room, type Traits } from '../sim/person.ts';
import { pose, POINTS_OUT } from '../stage/puppet.ts';
import type { FaceFrame } from '../stage/stage.ts';

/** Anything that can put a face on the stage: a camera, a video file, or a simulated person. */
export interface Source {
  readonly simulated: boolean;
  onFrame: ((f: FaceFrame) => void) | null;
  start(): Promise<void>;
  stop(): void;
}

/** A made-up person running in real time. */
export class SimSource implements Source {
  readonly simulated = true;
  onFrame: Source['onFrame'] = null;
  /** Simulated finger sensor, on the same clock as the frames. */
  onSweat: ((t: number, x: number) => void) | null = null;
  /** Simulated microphone, likewise. */
  onVoice: ((t: number, x: number) => void) | null = null;
  private ticks = 0;
  readonly who: SimPerson;
  /** Runs this many times faster than real life. Only ever changed for testing. */
  pace = 1;
  private raf = 0;
  private last = 0;
  private debt = 0;

  constructor(seed: number, room: Partial<Room> = {}, change?: (t: Traits) => void) {
    const r = rng(seed);
    const traits = drawTraits(r);
    change?.(traits);
    this.who = new SimPerson(traits, { ...ROOMS.good, chroma: 0.0008, motion: 0.8, ...room }, r);
  }

  async start(): Promise<void> {
    this.last = performance.now();
    const tick = (now: number): void => {
      this.raf = requestAnimationFrame(tick);
      // Catch up after a slow frame, but never by more than a quarter second.
      this.debt = Math.min(0.25 * this.pace, this.debt + (this.pace * (now - this.last)) / 1000);
      this.last = now;
      const step = 1 / this.who.room.fps;
      while (this.debt >= step) {
        this.debt -= step;
        this.emit(this.who.step());
        if (this.onSweat && ++this.ticks % 3 === 0) this.onSweat(this.who.t, this.who.sweat());
        this.onVoice?.(this.who.t, this.who.voice());
      }
    };
    this.raf = requestAnimationFrame(tick);
  }

  stop(): void {
    cancelAnimationFrame(this.raf);
  }

  /** Runs ahead of real time, so a page can open on a sitting already in progress. */
  skip(seconds: number, into: (s: Sample) => void): void {
    const until = this.who.t + seconds;
    while (this.who.t < until) into(this.who.step());
  }

  private emit(sample: Sample): void {
    const points = new Float32Array(POINTS_OUT);
    pose(sample, points);
    this.onFrame?.({ sample, points, image: null, w: 640, h: 480, mirror: false });
  }
}
