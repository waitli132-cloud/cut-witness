import { readFileSync } from 'node:fs';
import { auditWave } from './conform.mjs';
import { makeFixture } from './synthetic.mjs';

export function fixture(file) {
  return readFileSync(new URL('../fixtures/' + file, import.meta.url), 'utf8');
}

export function exampleWave(key) {
  if (!['aligned', 'hidden', 'accumulated'].includes(key)) throw new Error('Unknown fixture');
  const values = fixture(key + '.markers').trim().split(/\r?\n/).slice(1)
    .map(line => Number(line.split(' ')[1]));
  return makeFixture(values.slice(0, -1), values.at(-1));
}

export function examples() {
  const edl = fixture('bridge.edl');
  return [
    ['Hidden slip', 'Identical PCM, same duration. One WAVE cue lands a sample late.', 'hidden'],
    ['Aligned', 'Shared boundaries preserve the fractional remainder at every cut.', 'aligned'],
    ['Accumulated drift', 'Rounding every shot separately adds two samples by the end.', 'accumulated']
  ].map(([name, note, file]) => ({ name, note, report: auditWave(edl, exampleWave(file), '00:00:59;14') }));
}
