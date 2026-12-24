import { SimSource, type Source } from '../camera/source.ts';
import type { EngineClient } from '../engine/client.ts';
import { finger } from './finger.ts';
import { heartStrap } from './heart-strap.ts';
import { microphone } from './microphone.ts';
import type { SensorAdapter } from './types.ts';

/** Every sensor the app knows about. Add yours here. */
export const ADAPTERS: readonly SensorAdapter[] = [microphone, heartStrap, finger];

type Listener = (a: SensorAdapter, value: number, at: number) => void;

/** Connected sensors outlive any one page, so you can plug in first and test afterwards. */
class Hub {
  readonly on = new Set<string>();
  /** Gives simulated people a pretend finger sensor and microphone, to show what they add. */
  pretend = false;
  private readonly listeners = new Set<Listener>();
  private readonly changes = new Set<() => void>();

  async connect(a: SensorAdapter): Promise<void> {
    await a.connect(
      (v, at) => {
        for (const fn of this.listeners) fn(a, v, at ?? performance.now() / 1000);
      },
      () => {
        this.on.delete(a.id);
        this.tell();
      },
    );
    this.on.add(a.id);
    this.tell();
  }

  async disconnect(a: SensorAdapter): Promise<void> {
    await a.disconnect();
    this.on.delete(a.id);
    this.tell();
  }

  listen(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  onChange(fn: () => void): () => void {
    this.changes.add(fn);
    return () => this.changes.delete(fn);
  }

  private tell(): void {
    for (const fn of this.changes) fn();
  }
}
export const hub = new Hub();

/** Sends sensor readings to the engine for as long as a sitting lasts. */
export function attachSensors(engine: EngineClient, source: Source): () => void {
  if (source instanceof SimSource) {
    if (hub.pretend) {
      source.onSweat = (t, x) => engine.extra('sweat', t, x);
      source.onVoice = (t, x) => engine.extra('voice', t, x);
    }
    return () => {
      source.onSweat = null;
      source.onVoice = null;
    };
  }
  return hub.listen((a, v, at) => engine.extra(a.feed, at, v));
}
