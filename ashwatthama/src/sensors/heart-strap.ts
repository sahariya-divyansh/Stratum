import type { SensorAdapter } from './types.ts';

// Just the parts of Web Bluetooth this file uses; TypeScript does not ship them yet.
interface Characteristic extends EventTarget {
  value?: DataView;
  startNotifications(): Promise<Characteristic>;
}
interface Device extends EventTarget {
  gatt: {
    connect(): Promise<{
      getPrimaryService(id: string): Promise<{ getCharacteristic(id: string): Promise<Characteristic> }>;
    }>;
    disconnect(): void;
  };
}
interface Bluetooth {
  requestDevice(o: { filters: { services: string[] }[] }): Promise<Device>;
}
const bluetooth = (): Bluetooth | undefined =>
  (globalThis.navigator as unknown as { bluetooth?: Bluetooth } | undefined)?.bluetooth;

export interface HeartPacket {
  bpm: number;
  /** Gaps between beats in seconds, oldest first, when the strap sends them. */
  gaps: number[];
}

/** Decodes the standard Heart Rate Measurement packet (Bluetooth characteristic 0x2A37). */
export function readHeartPacket(v: DataView): HeartPacket {
  const flags = v.getUint8(0);
  const wide = (flags & 1) === 1;
  const bpm = wide ? v.getUint16(1, true) : v.getUint8(1);
  let i = wide ? 3 : 2;
  if (flags & 8) i += 2; // energy used
  const gaps: number[] = [];
  if (flags & 16) for (; i + 1 < v.byteLength; i += 2) gaps.push(v.getUint16(i, true) / 1024);
  return { bpm, gaps };
}

let device: Device | null = null;

/** Any chest strap or armband that speaks the standard Bluetooth heart-rate profile. */
export const heartStrap: SensorAdapter = {
  id: 'heart-strap',
  name: 'Bluetooth heart-rate strap',
  feed: 'heart',
  unit: 'beats a minute',
  about: 'Polar, Garmin, Wahoo, Coospo and most other straps. Replaces the camera’s pulse, so dim light and dark skin stop mattering.',
  needs: 'Needs Chrome or Edge on Android, Windows, Mac or Linux.',
  supported: () => !!bluetooth(),
  async connect(emit, lost) {
    device = await bluetooth()!.requestDevice({ filters: [{ services: ['heart_rate'] }] });
    device.addEventListener('gattserverdisconnected', lost);
    const server = await device.gatt.connect();
    const service = await server.getPrimaryService('heart_rate');
    const c = await service.getCharacteristic('heart_rate_measurement');
    c.addEventListener('characteristicvaluechanged', () => {
      if (!c.value) return;
      const { bpm, gaps } = readHeartPacket(c.value);
      const now = performance.now() / 1000;
      if (!gaps.length) {
        if (bpm > 25) emit(bpm, now);
        return;
      }
      // Beat-to-beat gaps are finer than the averaged number, so use them when they exist.
      let at = now - gaps.reduce((a, b) => a + b, 0);
      for (const g of gaps) {
        at += g;
        if (g > 0.3 && g < 2) emit(60 / g, at);
      }
    });
    await c.startNotifications();
  },
  async disconnect() {
    device?.gatt.disconnect();
    device = null;
  },
};
