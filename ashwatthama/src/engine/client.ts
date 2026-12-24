import type { EngineHost } from './host.ts';
import type { Sample } from './recorder.ts';

type Methods = {
  [K in keyof EngineHost as EngineHost[K] extends (...a: never[]) => unknown ? K : never]: EngineHost[K];
};

/** Page-side handle on one engine worker. Each sitting gets its own, so they can't disturb each other. */
export class EngineClient {
  private readonly worker = new Worker(new URL('./engine.worker.ts', import.meta.url), {
    type: 'module',
    name: 'engine',
  });
  private next = 1;
  private readonly waiting = new Map<
    number,
    { resolve: (v: never) => void; reject: (e: Error) => void }
  >();

  constructor() {
    this.worker.onmessage = ({ data }: MessageEvent<{ id: number; value?: never; error?: string }>) => {
      const w = this.waiting.get(data.id);
      if (!w) return;
      this.waiting.delete(data.id);
      if (data.error) w.reject(new Error(data.error));
      else w.resolve(data.value as never);
    };
  }

  /** Ends this engine. Calls still waiting are rejected as aborted, which ends whatever made them. */
  close(): void {
    this.worker.terminate();
    for (const w of this.waiting.values()) w.reject(new DOMException('This sitting is over', 'AbortError'));
    this.waiting.clear();
  }

  push(samples: Sample[]): void {
    this.worker.postMessage({ type: 'push', samples });
  }

  extra(id: string, t: number, x: number): void {
    this.worker.postMessage({ type: 'extra', id, t, x });
  }

  call<K extends keyof Methods>(
    method: K,
    ...args: Parameters<Methods[K]>
  ): Promise<ReturnType<Methods[K]>> {
    const id = this.next++;
    return new Promise((resolve, reject) => {
      this.waiting.set(id, { resolve: resolve as (v: never) => void, reject });
      this.worker.postMessage({ type: 'call', id, method, args });
    });
  }
}
