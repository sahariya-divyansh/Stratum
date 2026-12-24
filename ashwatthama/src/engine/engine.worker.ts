/// <reference lib="webworker" />
import { EngineHost } from './host.ts';
import type { Sample } from './recorder.ts';

/** Thin wrapper that lets the page call an EngineHost living in this worker. */
const scope = self as unknown as DedicatedWorkerGlobalScope;
const host = new EngineHost();

type In =
  | { type: 'push'; samples: Sample[] }
  | { type: 'extra'; id: string; t: number; x: number }
  | { type: 'call'; id: number; method: string; args: unknown[] };

scope.onmessage = ({ data }: MessageEvent<In>) => {
  if (data.type === 'push') {
    for (const s of data.samples) host.push(s);
    return;
  }
  if (data.type === 'extra') {
    host.extra(data.id, data.t, data.x);
    return;
  }
  const { id, method, args } = data;
  try {
    const fn = host[method as keyof EngineHost] as unknown as (...a: unknown[]) => unknown;
    scope.postMessage({ id, value: fn.apply(host, args) });
  } catch (e) {
    scope.postMessage({ id, error: e instanceof Error ? e.message : String(e) });
  }
};
