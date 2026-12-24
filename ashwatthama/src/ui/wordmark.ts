import { calm, h } from './dom.ts';

/**
 * The name, set in a typeface whose weight and width can change continuously. The letters carry the
 * live pulse wave: it enters at the middle and runs outward, so the word itself is the monitor.
 */
export class Wordmark {
  readonly el: HTMLElement;
  private readonly letters: HTMLElement[];
  private readonly history = new Float32Array(90);
  private head = 0;
  private clock = 0;

  constructor(text = 'Ashwatthama') {
    this.letters = [...text].map((c) => h('span', { 'aria-hidden': 'true' }, c));
    this.el = h('h1', { class: 'wordmark', 'aria-label': text, translate: 'no' }, ...this.letters);
    this.paint(new Float32Array(this.letters.length));
  }

  /** `v` is the pulse wave right now, roughly -1..1; `trust` scales how far the letters move. */
  frame(dt: number, v: number, trust: number): void {
    this.clock += dt;
    if (this.clock < 1 / 30 || calm()) return;
    this.clock = 0;
    this.head = (this.head + 1) % this.history.length;
    this.history[this.head] = Math.max(-1, Math.min(1.4, v)) * trust;
    const mid = (this.letters.length - 1) / 2;
    this.paint(
      this.letters.map((_, i) => {
        const back = Math.round(Math.abs(i - mid) * 2.2);
        return this.history[(this.head - back + this.history.length) % this.history.length]!;
      }),
    );
  }

  private paint(v: ArrayLike<number>): void {
    let sum = 0;
    for (let i = 0; i < v.length; i++) sum += v[i]!;
    const mean = sum / v.length;
    this.letters.forEach((el, i) => {
      const wght = 170 + 330 * Math.max(0, v[i]!);
      // Width is shared out: what one letter gains the others give up, so the word never jumps.
      const wdth = 103 + 20 * (v[i]! - mean);
      el.style.fontVariationSettings = `"wght" ${wght.toFixed(0)}, "wdth" ${wdth.toFixed(1)}`;
    });
  }
}

/** A plausible fingertip pulse shape for a phase between beats, 0..1. */
export function pulseShape(phase: number): number {
  const p = phase - Math.floor(phase);
  const up = Math.exp(-((p - 0.12) ** 2) / 0.0045);
  const notch = 0.42 * Math.exp(-((p - 0.38) ** 2) / 0.009);
  return 1.25 * up + notch - 0.22;
}
