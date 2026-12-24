import type { SensorAdapter } from './types.ts';

interface Port {
  readable: ReadableStream<Uint8Array> | null;
  open(o: { baudRate: number }): Promise<void>;
  close(): Promise<void>;
}
const serial = (): { requestPort(): Promise<Port> } | undefined =>
  (globalThis.navigator as unknown as { serial?: { requestPort(): Promise<Port> } } | undefined)?.serial;

/** Pulls a number out of one line of text: "4.21", "sweat:4.21" and {"sweat":4.21} all work. */
export function readLine(line: string): number | null {
  const m = /-?\d+(?:\.\d+)?(?:e-?\d+)?\s*[^\d]*$/i.exec(line.trim());
  const v = m ? Number.parseFloat(m[0]) : NaN;
  return Number.isFinite(v) ? v : null;
}

let port: Port | null = null;
let reader: ReadableStreamDefaultReader<string> | null = null;

/** A skin-conductance sensor on an Arduino or similar board, over USB. */
export const finger: SensorAdapter = {
  id: 'finger',
  name: 'Finger sweat sensor (Arduino)',
  feed: 'sweat',
  unit: 'conductance',
  about: 'A cheap GSR module on two fingers. The strongest body signal in hidden-word research, and one the camera can’t see at all.',
  needs: 'Needs Chrome or Edge on a computer, and a USB cable.',
  supported: () => !!serial(),
  async connect(emit, lost) {
    port = await serial()!.requestPort();
    await port.open({ baudRate: 115200 });
    reader = port.readable!.pipeThrough(new TextDecoderStream() as unknown as ReadableWritablePair<string, Uint8Array>).getReader();
    void (async () => {
      let rest = '';
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          rest += value;
          const lines = rest.split(/\r?\n/);
          rest = lines.pop() ?? '';
          for (const l of lines) {
            const v = readLine(l);
            if (v !== null) emit(v);
          }
        }
      } catch {
        // Unplugged mid-read; handled the same as a normal end.
      }
      lost();
    })();
  },
  async disconnect() {
    await reader?.cancel().catch(() => undefined);
    reader = null;
    await port?.close().catch(() => undefined);
    port = null;
  },
};
