import { SimSource } from '../camera/source.ts';
import { AFTER } from '../engine/features.ts';
import type { Answer, AnswerKind } from '../engine/host.ts';
import type { Sample } from '../engine/recorder.ts';
import type { CueId } from '../engine/evidence.ts';
import type { Rig } from './rig.ts';

/** The short interrogation that plays on the landing page. The person is simulated; the reading is not. */
const SCRIPT: readonly { q: string; a: string; lie: boolean }[] = [
  { q: 'Did you open the blue folder?', a: 'No.', lie: true },
  { q: 'How did you get here today?', a: 'By bus. It was late, so I stood the whole way.', lie: false },
  { q: 'Where were you at nine last night?', a: 'Home. Asleep.', lie: true },
  { q: 'Who else has a key?', a: 'My sister. And the man who fixed the lift in March.', lie: false },
  { q: 'What happened to the photographs?', a: 'What photographs?', lie: true },
  { q: 'What was on your desk this morning?', a: 'Two files, cold tea, and a photo of my dog.', lie: false },
];
const KNOWN = ['Is it raining?', 'What day is it?', 'What are you wearing on your feet?', 'What did you eat last?', 'What is your brother called?'];

/**
 * A terrible liar, several times worse than average, so the page has something to show. The page says
 * so. An average person mostly gets "can't tell".
 */
const TELLS: Partial<Record<CueId, number>> = {
  pulse: 2.4,
  breath: -1.4,
  blinkDuring: -1.8,
  blinkAfter: 1.3,
  gaze: 0.2,
  lips: 1.9,
  brow: 1.6,
  bursts: 0.6,
  head: 0.5,
  delay: 2,
  length: -2,
};

export interface DemoEvents {
  question(q: string): void;
  answer(a: string): void;
  reading(a: Answer, lie: boolean): void;
  quiet(): void;
}

export class Demo {
  private readonly rig: Rig;
  private readonly on: DemoEvents;
  private source: SimSource | null = null;
  private stopped = false;
  private round = 0;

  constructor(rig: Rig, on: DemoEvents) {
    this.rig = rig;
    this.on = on;
  }

  async start(): Promise<void> {
    const source = new SimSource(20, { chroma: 0.0006, motion: 0.75 }, (t) => {
      Object.assign(t.lie, TELLS);
      Object.assign(t, { hr: 71, nerves: 0.6, tone: 0.45, delay: 0.8, length: 3.4, blink: 0.3, open: 0.31 });
    });
    this.source = source;
    await this.rig.use(null);
    if (this.stopped) return;
    // Begin with a sitting already warmed up: 20 quiet seconds and five answers known to be true.
    this.ahead(20);
    for (const q of KNOWN) {
      if (this.stopped) return;
      await this.quick('known', q);
    }
    if (this.stopped) return;
    // rig.use() would wipe that warm-up, so attach the source by hand.
    this.rig.source = source;
    source.onFrame = (f) => {
      this.rig.stage.setFace(f);
      this.rig.feed([f.sample]);
    };
    await source.start();
    this.loop().catch((e: unknown) => {
      // Leaving the page resets the engine under a question in progress. That is not an error.
      if (!this.stopped) throw e;
    });
  }

  stop(): void {
    this.stopped = true;
    this.source?.stop();
  }

  private ahead(seconds: number): void {
    const batch: Sample[] = [];
    this.source!.skip(seconds, (x) => batch.push(x));
    this.rig.feed(batch);
  }

  private async quick(kind: AnswerKind, label: string): Promise<void> {
    const { engine } = this.rig;
    await engine.call('ask', kind, label);
    const plan = this.source!.who.ask({ lie: false, touchy: 0.2 });
    this.ahead(plan.end - this.source!.who.t + AFTER + 2.2);
    await engine.call('watch');
    await engine.call('finishAnswer');
  }

  private wait(seconds: number): Promise<void> {
    return new Promise((r) => setTimeout(r, 1000 * seconds));
  }

  private async loop(): Promise<void> {
    // Hold on to this engine: after the visitor leaves, rig.engine belongs to someone else.
    const { engine } = this.rig;
    await this.wait(2.2);
    while (!this.stopped) {
      const line = SCRIPT[this.round % SCRIPT.length]!;
      this.on.question(line.q);
      await this.wait(1.1 + line.q.length * 0.035);
      if (this.stopped) return;
      await engine.call('ask', 'topic', line.q);
      const plan = this.source!.who.ask({ lie: line.lie, touchy: 0.35 });
      const until = plan.start - this.source!.who.t;
      await this.wait(Math.max(0.1, until));
      if (this.stopped) return;
      this.on.answer(line.a);
      for (let i = 0; i < 160; i++) {
        await this.wait(0.2);
        if (this.stopped) return;
        const w = await engine.call('watch');
        if (!w || w.phase === 'done') break;
        if (w.since > 22) await engine.call('closeAnswer');
      }
      const answer = await engine.call('finishAnswer');
      if (this.stopped) return;
      this.on.reading(answer, line.lie);
      await this.wait(5);
      if (this.stopped) return;
      this.on.quiet();
      await this.wait(0.8);
      this.round++;
    }
  }
}
