/**
 * What every add-on sensor looks like to the rest of the app. To add one, write an object like this
 * and put it in the list in index.ts. The engine already knows what to do with these feeds:
 *
 *   heart  beats per minute. Replaces the camera's pulse, which is far less steady.
 *   sweat  skin conductance in microsiemens (any steady unit works). Adds a new sign.
 *   voice  loudness in decibels, at least 10 times a second. Times answers and hears pauses.
 */
export type Feed = 'heart' | 'sweat' | 'voice';

export interface SensorAdapter {
  id: string;
  name: string;
  feed: Feed;
  unit: string;
  /** One line on what it is and why you would want it. */
  about: string;
  /** Shown when this browser or device can't use it. */
  needs: string;
  supported(): boolean;
  /**
   * Opens the device, then calls `emit` for every reading. `at` is in seconds on the
   * `performance.now()` clock; leave it out for "just now". Call `lost` if the device drops off.
   */
  connect(emit: (value: number, at?: number) => void, lost: () => void): Promise<void>;
  disconnect(): Promise<void>;
}
