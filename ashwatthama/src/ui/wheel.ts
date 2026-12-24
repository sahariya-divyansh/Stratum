import { calm, h, s } from './dom.ts';

/**
 * The truth gauge: the escape wheel of a mechanical watch, which moves on by one tooth at every tick.
 * Here a tick is a heartbeat. The wheel floats high while a reading looks honest and sinks to the
 * ground as it leans the other way.
 */
const R = 96;
const GROUND = 262;
const STEP = 13;
const TEETH = 16;

function drawing(): SVGGElement {
  const g = s('g', { fill: 'none', stroke: 'currentColor', 'stroke-linejoin': 'round' });
  const ring = (r: number, w: number): SVGElement => s('circle', { r, 'stroke-width': w });
  const at = (r: number, deg: number): string => {
    const a = (deg * Math.PI) / 180;
    return `${(r * Math.cos(a)).toFixed(2)} ${(r * Math.sin(a)).toFixed(2)}`;
  };
  // Each tooth leans into the turn and ends in a small flat foot, the part a real watch pushes against.
  const pitch = 360 / TEETH;
  let rim = `M ${at(78, 0)}`;
  for (let i = 0; i < TEETH; i++) {
    const a = i * pitch;
    rim += ` A 78 78 0 0 1 ${at(78, a + 9)} Q ${at(82, a + 14)} ${at(R, a + 17.5)} L ${at(R - 3.5, a + 21)} Q ${at(83, a + 17.5)} ${at(78, a + pitch)}`;
  }
  g.append(s('path', { d: `${rim} Z`, 'stroke-width': 1.5 }), ring(71, 1.1), ring(60, 0.5));
  for (let i = 0; i < 80; i++) {
    const long = i % 5 === 0;
    g.append(s('path', { d: `M 0 ${long ? -61 : -65} V -69`, 'stroke-width': long ? 1 : 0.6, transform: `rotate(${i * 4.5})` }));
  }
  for (let i = 0; i < 4; i++) {
    g.append(
      s('path', { d: 'M -5 -15.5 C -2.6 -26 -2 -40 -4.4 -60 M 5 -15.5 C 2.6 -26 2 -40 4.4 -60', 'stroke-width': 1.1, transform: `rotate(${i * 90})` }),
      s('circle', { cy: -51, r: 1.5, 'stroke-width': 0.8, transform: `rotate(${i * 90})` }),
      s('path', { d: 'M -22 -22 A 31.1 31.1 0 0 1 22 -22', 'stroke-width': 0.6, transform: `rotate(${i * 90})` }),
    );
  }
  g.append(ring(16, 1.2), ring(11, 0.7), ring(5.6, 1.1));
  g.append(s('circle', { r: 2.2, fill: 'currentColor', stroke: 'none' }));
  return g;
}

export class Wheel {
  readonly el: HTMLElement;
  private readonly lift: SVGGElement;
  private readonly spin: SVGGElement;
  private readonly steps: SVGRectElement[] = [];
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
    const scale = s('g', { class: 'wheel-steps' });
    for (let i = 0; i < 4; i++) {
      const f = s('rect', { x: 226, y: GROUND - (i + 1) * STEP + 1.5, width: 20, height: STEP - 3, rx: 5 });
      this.steps.push(f);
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
        : `Truth wheel: ${this.target.toFixed(1)} of 4 steps above the ground`,
    );
  }

  /** One heartbeat, one notch. */
  beat(): void {
    if (!calm()) this.turn += 360 / TEETH;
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
    const y = GROUND - 1 - R - this.y * STEP;
    this.lift.setAttribute('transform', `translate(120 ${y.toFixed(2)})`);
    this.spin.style.transform = `rotate(${this.turn}deg)`;
    this.steps.forEach((f, i) => {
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
