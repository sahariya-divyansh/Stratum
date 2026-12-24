/** Tiny element builder. Children can be strings, nodes, or nothing. */
export type Kid = Node | string | number | null | undefined | false;
type Props = Record<string, unknown>;

const SVG = 'http://www.w3.org/2000/svg';

function fill<E extends Element>(el: E, props: Props | null, kids: readonly Kid[]): E {
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k.startsWith('on') && typeof v === 'function') {
      el.addEventListener(k.slice(2).toLowerCase(), v as EventListener);
    } else if (k === 'style' && typeof v === 'object') {
      for (const [p, q] of Object.entries(v as Record<string, string>)) {
        (el as unknown as HTMLElement).style.setProperty(p, q);
      }
    } else el.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of kids) if (c !== null && c !== undefined && c !== false) el.append(c instanceof Node ? c : String(c));
  return el;
}

export const h = <K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Props | null = null,
  ...kids: Kid[]
): HTMLElementTagNameMap[K] => fill(document.createElement(tag), props, kids);

export const s = <K extends keyof SVGElementTagNameMap>(
  tag: K,
  props: Props | null = null,
  ...kids: Kid[]
): SVGElementTagNameMap[K] => fill(document.createElementNS(SVG, tag), props, kids);

export const pct = (p: number): string => `${Math.round(100 * p)}%`;

export const calm = (): boolean => matchMedia('(prefers-reduced-motion: reduce)').matches;
