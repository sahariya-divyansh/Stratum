import { SimSource, type Source } from '../camera/source.ts';
import { EngineClient } from '../engine/client.ts';
import type { Live } from '../engine/live.ts';
import type { Sample } from '../engine/recorder.ts';
import { Stage } from '../stage/stage.ts';
import { calm } from './dom.ts';
import { pulseShape } from './wordmark.ts';

export interface Animated {
  frame(dt: number): void;
}

/**
 * Joins the three moving parts. Frames flow from the source to the stage at once and to the engine
 * in small batches; readings flow back a few times a second and set the stage in motion.
 */
export class Rig {
  engine = new EngineClient();
  readonly stage: Stage;
  live: Live | null = null;
  /** The pulse right now, for anything that wants to move with it. */
  wave = 0;
  trust = 0;
  source: Source | null = null;
  readonly parts = new Set<Animated>();
  private readonly listeners = new Set<(l: Live) => void>();
  private batch: Sample[] = [];
  private flushed = 0;
  private asked = 0;
  private busy = false;
  private last = 0;
  private phase = 0;
  private heldUntil = 0;
  /** Off-screen stage: keep the engine going but stop drawing. */
  hidden = false;
  /** Speeds up simulated people and every timer that waits for them. Real cameras always run at 1. */
  pace = 1;

  constructor(canvas: HTMLCanvasElement) {
    this.stage = new Stage(canvas, 0x5a77);
    this.stage.calm = calm();
    this.last = performance.now();
    requestAnimationFrame(this.tick);
    addEventListener('resize', () => this.stage.resize());
  }

  private figure: SimSource | null = null;

  /** Puts a silent, simulated figure on the stage while nobody is being read. */
  idle(): void {
    if (this.figure) return;
    const f = new SimSource(41, { motion: 0.7 });
    f.onFrame = (x) => {
      this.stage.setFace(x);
      this.stage.setLive({ bpm: f.who.truth.hr, beat: f.who.beatPhase, trust: 0.8, air: f.who.airNow });
    };
    this.figure = f;
    void f.start();
  }

  private endIdle(): void {
    if (!this.figure) return;
    this.figure.onFrame = null;
    this.figure.stop();
    this.figure = null;
  }

  /** Switches to a new source and forgets everything about the last person. */
  async use(source: Source | null): Promise<void> {
    this.endIdle();
    this.source?.stop();
    if (this.source) this.source.onFrame = null;
    this.source = source;
    this.live = null;
    this.trust = 0;
    this.batch = [];
    this.stage.dropFace();
    this.stage.setLive({ bpm: 0, beat: 0, trust: 0, air: 0 });
    this.engine.close();
    this.engine = new EngineClient();
    if (!source) return;
    source.onFrame = (f) => {
      this.stage.setFace(f);
      this.batch.push(f.sample);
    };
    await source.start();
  }

  /** Calls the engine after handing it every frame so far, so "now" means the same to both. */
  call: EngineClient['call'] = (method, ...args) => {
    if (this.batch.length) {
      this.engine.push(this.batch);
      this.batch = [];
      this.flushed = performance.now();
    }
    return this.engine.call(method, ...args);
  };

  /** Sends samples to the engine now, for simulated people running ahead of real time. */
  feed(samples: Sample[]): void {
    this.engine.push(samples);
  }

  /** Waits in the source's own time. Rejects when `signal` aborts, which ends whatever was waiting. */
  sleep(seconds: number, signal: AbortSignal): Promise<void> {
    return new Promise((resolve, reject) => {
      const stop = (): void => {
        clearTimeout(id);
        reject(new DOMException('Left the test', 'AbortError'));
      };
      const id = setTimeout(() => {
        signal.removeEventListener('abort', stop);
        resolve();
      }, (1000 * seconds) / this.pace);
      if (signal.aborted) stop();
      else signal.addEventListener('abort', stop, { once: true });
    });
  }

  onLive(fn: (l: Live) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** Stops new twigs for a while, so a planned moment can own the tree. */
  hush(seconds: number): void {
    this.heldUntil = performance.now() + 1000 * seconds;
  }

  private readonly tick = (now: number): void => {
    requestAnimationFrame(this.tick);
    const dt = (now - this.last) / 1000;
    this.last = now;
    if (this.batch.length && now - this.flushed > 90) {
      this.engine.push(this.batch);
      this.batch = [];
      this.flushed = now;
    }
    if (this.source && !this.busy && now - this.asked > 180) {
      this.asked = now;
      void this.poll();
    }
    if (this.live && this.live.bpm > 30) {
      this.phase += (this.live.bpm / 60) * Math.min(dt, 0.1);
      this.wave = pulseShape(this.phase);
      this.trust += (this.live.pulseRel - this.trust) * Math.min(1, dt * 2);
    } else this.trust *= 0.97;
    for (const p of this.parts) p.frame(dt);
    if (!this.hidden) this.stage.frame(dt);
  };

  private async poll(): Promise<void> {
    this.busy = true;
    const mine = this.engine;
    try {
      // The engine needs the same clock as the samples; the newest sample is "now".
      const l = await mine.call('readLive', -1);
      if (mine !== this.engine) return;
      this.live = l;
      const e = l.beat - (this.phase - Math.floor(this.phase));
      this.phase += 0.3 * (e - Math.round(e));
      this.stage.setLive({ bpm: l.bpm, beat: l.beat, trust: Math.max(l.pulseRel, l.bpm > 30 ? 0.12 : 0), air: l.air });
      if (performance.now() > this.heldUntil) {
        for (const p of l.happenings) this.stage.sprout(p.channel, p.size);
      }
      for (const fn of this.listeners) fn(l);
    } catch (e) {
      if (mine === this.engine) throw e;
    } finally {
      this.busy = false;
    }
  }
}
