import { readCueWave } from './wave.mjs';
import { audit } from './audit.mjs';

export function auditWave(edl, bytes, zero) {
  let parsed;
  try {
    parsed = readCueWave(bytes);
  } catch (err) {
    if (!err.code?.startsWith('WAVE_')) throw err;
    return {
      decision: 'UNSUPPORTED', mode: null, frames: null, origin: null, boundaries: [],
      rules: ['wave'], findings: [{ code: err.code, message: err.message, rule: 'wave' }]
    };
  }
  // A WAV cue offset has no picture-timecode origin. Require that information
  // separately, even when the cue table looks self-consistent.
  if (typeof zero !== 'string' || zero.length !== 11 || /\s/.test(zero)) {
    return {
      decision: 'UNSUPPORTED', mode: null, frames: null, origin: null, boundaries: [],
      rules: ['wave', 'handoff'],
      findings: [{ code: 'ORIGIN', message: 'Provide the picture label at sample zero.', rule: 'handoff' }]
    };
  }
  const { markers, samples, channels, bits } = parsed;
  const report = audit(edl, [
    'CUT-WITNESS 1 30000/1001 48000 ' + zero,
    ...markers.map(m => m.id + ' ' + m.sample),
    'END ' + samples
  ].join('\n'));
  return { ...report, rules: ['wave', ...report.rules], wave: { samples, channels, bits } };
}
