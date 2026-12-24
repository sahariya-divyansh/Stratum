import { calm, h, s } from './dom.ts';

/**
 * The truth gauge. In the Mahabharata, Yudhishthira's chariot rode four fingers above the ground
 * because he had never lied. When he told Drona a half-truth, it came down to earth. Here the wheel
 * floats at a height set by the current reading and turns one notch with every heartbeat.
 */
const R = 96;
const GROUND = 262;
const FINGER = 13;

function drawing(): SVGGElement {
  const g = s('g', { fill: 'none', stroke: 'currentColor' });
  const ring = (r: number, w: number): SVGElement => s('circle', { r, 'stroke-width': w });
  g.append(ring(R, 1.7), ring(87.5, 0.9), ring(78, 1.1), ring(75, 0.5));
  for (let i = 0; i < 56; i++) {
    const a = (i / 56) * 2 * Math.PI;
    g.append(s('circle', { cx: 91.8 * Math.cos(a), cy: 91.8 * Math.sin(a), r: 1.5, fill: 'currentColor', stroke: 'none' }));
  }
  for (let i = 0; i < 16; i++) {
    const wide = i % 2 === 0;
    const spoke = s('g', { transform: `rotate(${i * 22.5})` });
    if (wide) {
      spoke.append(
        s('path', { d: 'M -2 -20 C -3 -32 -8 -38 -7.5 -48 C -7 -58 -3 -62 -2.6 -75 L 2.6 -75 C 3 -62 7 -58 7.5 -48 C 8 -38 3 -32 2 -20 Z', 'stroke-width': 1 }),
        s('circle', { cy: -48, r: 4.4, 'stroke-width': 0.9 }),
        s('circle', { cy: -48, r: 1.4, fill: 'currentColor', stroke: 'none' }),
      );
    } else {
      spoke.append(
        s('path', { d: 'M 0 -20 V -75', 'stroke-width': 0.9 }),
        s('circle', { cy: -34, r: 1.7, fill: 'currentColor', stroke: 'none' }),
        s('path', { d: 'M 0 -52 l 3 5 l -3 5 l -3 -5 Z', 'stroke-width': 0.8 }),
        s('circle', { cy: -63, r: 1.7, fill: 'currentColor', stroke: 'none' }),
      );
    }
    g.append(spoke);
  }
  for (let i = 0; i < 12; i++) {
    g.append(s('path', { d: 'M 0 -13 Q 4 -17 0 -20.5 Q -4 -17 0 -13', 'stroke-width': 0.8, transform: `rotate(${i * 30})` }));
  }
  g.append(ring(20.5, 1.1), ring(12.5, 0.9), ring(6.5, 1.1));
  g.append(s('circle', { r: 2.4, fill: 'currentColor', stroke: 'none' }));
  return g;
}

export class Wheel {
  readonly el: HTMLElement;
  private readonly lift: SVGGElement;
  private readonly spin: SVGGElement;
  private readonly fingers: SVGRectElement[] = [];
  private readonly ground: SVGPathElement;
  private readonly glow: SVGEllipseElement;
  private turn = 0;
  private y = 2;
  private speed = 0;
  private target = 2;
  private down = false;
  private shock = 0;
  private known = false;

  constructor() {
    this.spin = s('g');
    this.spin.append(drawing());
    this.lift = s('g');
    this.lift.append(this.spin);
    this.ground = s('path', { class: 'wheel-ground', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.3 });
    this.glow = s('ellipse', { cx: 120, cy: GROUND + 5, rx: 60, ry: 3, class: 'wheel-shadow' });
    const scale = s('g', { class: 'wheel-fingers' });
    for (let i = 0; i < 4; i++) {
      const f = s('rect', { x: 226, y: GROUND - (i + 1) * FINGER + 1.5, width: 20, height: FINGER - 3, rx: 5 });
      this.fingers.push(f);
      scale.append(f);
    }
    this.el = h(
      'div',
      { class: 'wheel', role: 'img' },
      s('svg', { viewBox: '-10 0 270 284', 'aria-hidden': 'true' }, this.glow, this.lift, this.ground, scale),
    );
    this.set(null);
    this.draw();
  }

  /** `p` is the probability of deception. Null means no reading yet: the wheel waits at half height. */
  set(p: number | null): void {
    this.known = p !== null;
    this.target = p === null ? 2 : 4 * Math.min(1, Math.max(0, (0.9 - p) / 0.8));
    this.el.classList.toggle('is-waiting', !this.known);
    this.el.setAttribute(
      'aria-label',
      p === null
        ? 'Truth wheel: no reading yet'
        : `Truth wheel: ${this.target.toFixed(1)} of 4 fingers above the ground`,
    );
  }

  /** One heartbeat, one notch. */
  beat(): void {
    if (!calm()) this.turn += 22.5;
  }

  frame(dt: number): void {
    // A spring, so the wheel bobs when it changes height, and lands with weight.
    const k = this.target < 0.15 ? 26 : 9;
    this.speed += (k * (this.target - this.y) - 3.1 * this.speed) * dt;
    this.y += this.speed * dt;
    if (this.y <= 0) {
      if (!this.down && this.speed < -0.4 && !calm()) this.shock = 1;
      this.down = true;
      this.y = 0;
      this.speed = Math.max(0, -0.25 * this.speed);
    } else if (this.y > 0.2) this.down = false;
    this.shock *= Math.exp(-dt * 2.6);
    this.draw();
  }

  private draw(): void {
    const y = GROUND - 1 - R - this.y * FINGER;
    this.lift.setAttribute('transform', `translate(120 ${y.toFixed(2)})`);
    this.spin.style.transform = `rotate(${this.turn}deg)`;
    this.fingers.forEach((f, i) => {
      f.style.opacity = String(0.16 + 0.84 * Math.min(1, Math.max(0, this.y - i)));
    });
    this.glow.style.opacity = String(0.5 - 0.1 * this.y);
    this.glow.setAttribute('rx', (66 - 6 * this.y).toFixed(1));
    if (this.shock > 0.01) {
      const t = performance.now() / 1000;
      let d = '';
      for (let x = -10; x <= 260; x += 6) {
        const far = Math.abs(x - 120);
        const wave = Math.sin(far * 0.13 - t * 16) * this.shock * 9 * Math.exp(-far / 90);
        d += `${d ? 'L' : 'M'}${x} ${(GROUND + wave).toFixed(1)}`;
      }
      this.ground.setAttribute('d', d);
    } else this.ground.setAttribute('d', `M-10 ${GROUND}H260`);
  }
}
