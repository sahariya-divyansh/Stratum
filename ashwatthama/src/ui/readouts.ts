import type { Live } from '../engine/live.ts';
import { INK } from '../stage/palette.ts';
import { h, s } from './dom.ts';
import type { Animated, Rig } from './rig.ts';

interface Tile {
  el: HTMLElement;
  value: HTMLElement;
  unit: HTMLElement;
  line: SVGPathElement;
  dot: SVGCircleElement;
  /** Landmark the line starts from: the place on the face this number is read from. */
  from: number;
}

/**
 * Live numbers beside the face, each tied by a thin line to the spot it is measured at. Numbers the
 * engine doesn't trust are shown as a dash.
 */
export class Readouts implements Animated {
  readonly el: HTMLElement;
  readonly lines: SVGSVGElement;
  private readonly rig: Rig;
  private readonly tiles: Record<'pulse' | 'breath' | 'eyes' | 'head', Tile>;
  private readonly wave: HTMLCanvasElement;
  private readonly stopLive: () => void;
  private live: Live | null = null;

  constructor(rig: Rig) {
    this.rig = rig;
    this.lines = s('svg', { class: 'leaders', 'aria-hidden': 'true' });
    const tile = (id: keyof typeof INK, name: string, unit: string, from: number): Tile => {
      const value = h('b', {}, '–');
      const u = h('span', { class: 'tile-unit' }, unit);
      const line = s('path', { fill: 'none', stroke: INK[id], 'stroke-width': 1, opacity: 0.55 });
      const dot = s('circle', { r: 3, fill: 'none', stroke: INK[id], 'stroke-width': 1.4 });
      this.lines.append(line, dot);
      return {
        el: h('li', { class: `tile tile-${id}` }, h('span', { class: 'tile-name' }, name), value, u),
        value,
        unit: u,
        line,
        dot,
        from,
      };
    };
    this.tiles = {
      pulse: tile('pulse', 'Pulse', 'beats a minute', 9),
      eyes: tile('eyes', 'Blinks', 'a minute', 263),
      breath: tile('breath', 'Breath', 'a minute', 152),
      head: tile('head', 'Head', '', 10),
    };
    this.wave = h('canvas', { class: 'tile-wave', width: 300, height: 56, 'aria-hidden': 'true' });
    this.tiles.pulse.el.append(this.wave);
    this.el = h('ul', { class: 'readouts' }, ...Object.values(this.tiles).map((t) => t.el));
    this.stopLive = rig.onLive((l) => this.show(l));
    rig.parts.add(this);
  }

  remove(): void {
    this.stopLive();
    this.rig.parts.delete(this);
    this.el.remove();
    this.lines.remove();
  }

  private show(l: Live): void {
    this.live = l;
    const { pulse, breath, eyes, head } = this.tiles;
    pulse.value.textContent = l.bpm > 30 && l.pulseRel > 0.12 ? String(Math.round(l.bpm)) : '–';
    breath.value.textContent = l.breaths > 0 && l.breathRel > 0.15 ? String(Math.round(l.breaths)) : '–';
    eyes.value.textContent = l.view > 0.1 ? String(Math.round(l.blinks)) : '–';
    head.value.textContent = !l.face ? '–' : l.restless > 25 ? 'Moving' : l.restless > 9 ? 'Shifting' : 'Still';
    const ctx = this.wave.getContext('2d')!;
    const { width: w, height: hgt } = this.wave;
    ctx.clearRect(0, 0, w, hgt);
    ctx.strokeStyle = INK.pulse;
    ctx.globalAlpha = 0.25 + 0.75 * Math.min(1, l.pulseRel * 1.6);
    ctx.lineWidth = 2;
    ctx.beginPath();
    const n = l.wave.length;
    for (let i = 0; i < n; i++) {
      const y = hgt / 2 - Math.max(-1, Math.min(1, l.wave[i]! / 2.6)) * (hgt / 2 - 3);
      if (i) ctx.lineTo((i / (n - 1)) * w, y);
      else ctx.moveTo(0, y);
    }
    ctx.stroke();
  }

  frame(): void {
    const box = this.lines.getBoundingClientRect();
    for (const t of Object.values(this.tiles)) {
      const a = this.live?.face ? this.rig.stage.spot(t.from) : null;
      const r = t.el.getBoundingClientRect();
      const on = !!a && r.width > 0;
      t.line.style.display = on ? '' : 'none';
      t.dot.style.display = on ? '' : 'none';
      if (!a) continue;
      const [x, y] = [a[0] - box.left, a[1] - box.top];
      const right = r.left > a[0];
      const tx = (right ? r.left - 10 : r.right + 10) - box.left;
      const ty = r.top + 15 - box.top;
      const elbow = tx + (right ? -1 : 1) * Math.min(46, Math.abs(tx - x) * 0.4);
      const gap = right ? 4 : -4;
      t.line.setAttribute('d', `M${(x + gap).toFixed(1)} ${y.toFixed(1)}L${elbow.toFixed(1)} ${ty.toFixed(1)}H${tx.toFixed(1)}`);
      t.dot.setAttribute('cx', x.toFixed(1));
      t.dot.setAttribute('cy', y.toFixed(1));
    }
  }
}
