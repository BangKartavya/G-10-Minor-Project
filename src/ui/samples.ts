/**
 * Sample library. Every JSON file in /samples is picked up at build time,
 * so adding a sample is a data-only change: drop a file in, nothing else.
 *
 * A malformed file is skipped (and logged) instead of stopping the app from
 * starting; SAMPLE_ERRORS keeps the reasons so the tests still fail loudly.
 */
import { parseSample, type Sample } from '../core/io/sample';

const files = import.meta.glob<unknown>('../../samples/*.json', { eager: true, import: 'default' });

export const SAMPLES: (Sample & { file: string })[] = [];
export const SAMPLE_ERRORS: string[] = [];

for (const [path, json] of Object.entries(files)) {
  const file = path.split('/').pop() ?? path;
  try {
    SAMPLES.push({ file, ...parseSample(json, file) });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    SAMPLE_ERRORS.push(msg);
    console.error(`Sample skipped: ${msg}`);
  }
}
SAMPLES.sort((a, b) => a.name.localeCompare(b.name));
