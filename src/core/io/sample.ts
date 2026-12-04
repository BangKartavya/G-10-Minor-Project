/** A sample design: metadata + a schematic. Samples are plain JSON files in /samples. */
import type { Schematic } from '../model/types';
import { parseSchematic } from './parseSchematic';

export interface Sample {
  name: string;
  description: string;
  schematic: Schematic;
}

export function parseSample(v: unknown, file: string): Sample {
  if (typeof v !== 'object' || v === null) throw new Error(`${file}: not an object`);
  const o = v as Record<string, unknown>;
  if (typeof o.name !== 'string' || typeof o.description !== 'string') throw new Error(`${file}: needs "name" and "description"`);
  return { name: o.name, description: o.description, schematic: parseSchematic(o.schematic, file) };
}
