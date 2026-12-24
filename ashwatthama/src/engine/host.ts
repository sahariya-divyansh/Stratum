import { rng } from './dsp.ts';
import { learnNorms, measure, type Features, type Moment, type Norms } from './features.ts';
import { buildBaseline, readAnswers, type Effects, type Reading } from './fusion.ts';
import { scoreHidden, type HiddenResult, type Showing } from './hidden.ts';
import { LiveReader, type Live } from './live.ts';
import { scorePractice, type PracticeResult } from './personal.ts';
import { Recorder, type Sample } from './recorder.ts';
import { AnswerWatcher, type Phase } from './watcher.ts';

export type AnswerKind = 'known' | 'topic' | 'truth' | 'lie';

export interface Answer {
  id: number;
  kind: AnswerKind;
  label: string;
  /** The question couldn't have been prepared for. */
  surprise: boolean;
  moment: Moment;
  features: Features;
  /** This answer alone. Null for answers used to learn from. */
  alone: Reading | null;
  /** Every topic answer so far, taken together. */
  together: Reading | null;
}

export interface WatchState {
  phase: Phase;
  /** Seconds since the question ended. */
  since: number;
  /** No usable frame has arrived for a while: the face is gone, or the recording has stopped. */
  lost: boolean;
}

/** Milliseconds without a usable frame before an answer in progress is wrapped up. */
const STALL = 2000;

/**
 * One sitting with one person. Holds the recording in memory, finds answers as they happen, and
 * hands back readings. Runs in a worker in the app and directly in tests.
 */
export class EngineHost {
  readonly rec = new Recorder();
  effects: Effects = {};
  readonly answers: Answer[] = [];
  private readonly live = new LiveReader();
  private norms: Norms | null = null;
  private watcher: AnswerWatcher | null = null;
  private pending: { kind: AnswerKind; label: string; surprise: boolean } | null = null;
  private readonly showings: Showing[] = [];

  /** When the last usable frame arrived. The recording's own clock stops when frames do. */
  private fedAt = performance.now();

  push(s: Sample): void {
    const before = this.rec.n;
    this.rec.push(s);
    if (this.rec.n > before) this.fedAt = performance.now();
  }

  extra(id: string, t: number, x: number): void {
    this.rec.pushExtra(id, t, x);
  }

  setEffects(e: Effects): void {
    this.effects = e;
  }

  readLive(now: number): Live {
    return this.live.read(this.rec, now);
  }

  /** The question has just ended; start watching for the answer. */
  ask(kind: AnswerKind, label: string, surprise = false): void {
    // Refresh what "normal" looks like until the personal baseline is in place.
    if (!this.norms || this.answers.length < 4) this.norms = learnNorms(this.rec);
    this.watcher = new AnswerWatcher(this.rec.last, this.norms.lipFloor);
    this.pending = { kind, label, surprise };
  }

  closeAnswer(): void {
    this.watcher?.close(this.rec.last);
  }

  watch(): WatchState | null {
    if (!this.watcher) return null;
    let phase = this.watcher.update(this.rec);
    const lost = performance.now() - this.fedAt > STALL;
    // Without this, looking away after answering would leave everyone waiting forever.
    if (lost && (phase === 'speaking' || phase === 'settling')) phase = this.watcher.wrapUp(this.rec.last);
    return { phase, since: this.rec.last - this.watcher.ask, lost };
  }

  /** Call once the watcher reports "done". `detail` is the listener's 0 to 10 rating, if given. */
  finishAnswer(detail?: number): Answer {
    if (!this.watcher || !this.pending || !this.norms) throw new Error('No answer is under way');
    const moment = this.watcher.moment;
    const features = measure(this.rec, moment, this.norms, detail, this.pending.surprise);
    const answer: Answer = {
      id: this.answers.length,
      ...this.pending,
      moment,
      features,
      alone: null,
      together: null,
    };
    this.watcher = null;
    this.pending = null;
    this.answers.push(answer);
    if (answer.kind === 'topic') {
      const base = buildBaseline(this.answers.filter((a) => a.kind === 'known').map((a) => a.features));
      answer.alone = readAnswers([features], base, this.effects);
      answer.together = readAnswers(
        this.answers.filter((a) => a.kind === 'topic').map((a) => a.features),
        base,
        this.effects,
      );
    }
    return answer;
  }

  finishPractice(seed: number): PracticeResult {
    return scorePractice(
      this.answers
        .filter((a) => a.kind === 'truth' || a.kind === 'lie')
        .map((a) => ({ lie: a.kind === 'lie', f: a.features })),
      rng(seed),
      200,
    );
  }

  show(item: number, round: number): void {
    this.showings.push({ item, round, at: this.rec.last });
  }

  finishHidden(items: number, seed: number): HiddenResult {
    return scoreHidden(this.rec, this.showings, items, rng(seed), 2000);
  }
}
