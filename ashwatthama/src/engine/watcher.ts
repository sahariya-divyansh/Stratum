import type { Moment } from './features.ts';
import { AFTER } from './features.ts';
import { speechIn } from './speech.ts';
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
  private guessed = false;

  constructor(ask: number, floor: number, silence = 1.4) {
    this.ask = ask;
    this.floor = floor;
    this.silence = silence;
  }

  /** Ends the answer now, for people who speak without much lip movement. */
  close(now: number): void {
    this.closed = true;
    if (!Number.isFinite(this.start)) {
      this.start = Math.min(now, this.ask + 1);
      this.guessed = true;
    }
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
      const { spans } = speechIn(rec, this.ask, now, this.floor, this.silence);
      const first = spans[0];
      if (first) {
        // Real testimony is full of silences longer than `silence`, so speech that starts again soon is
        // the same answer. A brief movement of the lips is not speech.
        let end = first.b;
        for (const s of spans) if (s.a - end < AFTER && s.b - s.a > 0.5) end = Math.max(end, s.b);
        this.start = first.a;
        this.end = end;
        this.phase = now - end > this.silence ? 'settling' : 'speaking';
      } else {
        // What looked like a word turned out not to be one.
        this.phase = 'waiting';
        this.start = NaN;
        this.end = NaN;
      }
    }
    if (this.phase === 'settling' && now - this.end >= AFTER) this.phase = 'done';
    return this.phase;
  }

  get moment(): Moment {
    return { ask: this.ask, start: this.start, end: this.end, ...(this.guessed ? { guessed: true } : {}) };
  }
}
