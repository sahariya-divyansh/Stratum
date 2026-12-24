import type { Channel } from '../engine/evidence.ts';

/** One colour per signal, taken from the strip on the Neurones poster and tuned for black. */
export const INK: Record<Channel, string> = {
  pulse: '#ff5233',
  breath: '#5fdcf2',
  eyes: '#5b6bff',
  face: '#f49add',
  head: '#35d97d',
  timing: '#f2ec6e',
  sensor: '#f3efd9',
};

/** Heat ramp for skin, dark to light: night, forest, verdigris, mint, cream. */
export const HEAT = ['#03100d', '#0a4437', '#2d9c78', '#9be0b3', '#f4f1c6'] as const;

export const rgb = (hex: string): [number, number, number] => [
  parseInt(hex.slice(1, 3), 16) / 255,
  parseInt(hex.slice(3, 5), 16) / 255,
  parseInt(hex.slice(5, 7), 16) / 255,
];
