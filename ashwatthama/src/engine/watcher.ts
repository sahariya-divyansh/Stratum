import type { Moment } from './features.ts';
import { AFTER } from './features.ts';
import { findSpeech } from './speech.ts';
import type { Recorder } from './recorder.ts';

export type Phase = 'waiting' | 'speaking' | 'settling' | 'done';

/**
 * Follows one answer as it happens. Watches the lips to notice when it starts and ends, then waits
 * a few quiet seconds, because blinks and breathing right after an answer are part of the reading.
 */
export class AnswerWatcher {
  readonly ask: number;
  phase: Phase = 'waiting';
  start = NaN;
  end = NaN;
  private readonly floor: number;
  private readonly silence: number;
  private closed = false;

  constructor(ask: number, floor: number, silence = 1.4) {
    this.ask = ask;
    this.floor = floor;
    this.silence = silence;
  }

  /** Ends the answer now, for people who speak without much lip movement. */
  close(now: number): void {
    this.closed = true;
    if (!Number.isFinite(this.start)) this.start = Math.min(now, this.ask + 1);
    if (!(this.end > this.start)) this.end = Math.max(this.start + 0.3, now);
    this.phase = 'settling';
  }

  /** Frames have stopped coming. Finish with what was seen. */
  wrapUp(now: number): Phase {
    if (this.phase === 'speaking') this.close(now);
    return (this.phase = 'done');
  }

  update(rec: Recorder): Phase {
    if (this.phase === 'done') return this.phase;
    const now = rec.last;
    if (!this.closed) {
      const t = rec.view('t', this.ask, now);
      const spans = findSpeech(t, rec.view('lip', this.ask, now), this.floor, this.silence);
      const first = spans[0];
      if (first) {
        this.start = first.a;
        this.end = first.b;
        this.phase = now - first.b > this.silence ? 'settling' : 'speaking';
      }
    }
    if (this.phase === 'settling' && now - this.end >= AFTER) this.phase = 'done';
    return this.phase;
  }

  get moment(): Moment {
    return { ask: this.ask, start: this.start, end: this.end };
  }
}
