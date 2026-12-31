import { readFileSync, statSync } from 'node:fs';
import { audit } from '../lib/audit.mjs';
import { auditWave } from '../lib/conform.mjs';

const args = process.argv.slice(2);
function load(file) {
  const info = statSync(file);
  if (!info.isFile() || info.size > 1_048_576) throw new Error('Expected a regular file up to 1 MiB.');
  return new TextDecoder('utf-8', { fatal: true }).decode(readFileSync(file));
}
const explain = args.at(-1) === '--explain';
if (explain) args.pop();
const waveMode = args.length === 4 && args[2] === '--zero';
if (args.length !== 2 && !waveMode) {
  console.error('Usage: node bin/audit.mjs PICTURE.edl AUDIO.markers [--explain]\n' +
    '       node bin/audit.mjs PICTURE.edl MIX.wav --zero LABEL [--explain]');
  process.exitCode = 2;
} else {
  try {
    let report;
    const edl = load(args[0]);
    if (waveMode) {
      const meta = statSync(args[1]);
      if (!meta.isFile() || meta.size > 256 * 1024 * 1024) throw new Error('WAVE limit');
      report = auditWave(edl, readFileSync(args[1]), args[3]);
    } else {
      report = audit(edl, load(args[1]));
    }
    if (explain) {
      const { verifyPack } = await import('../lib/proof.mjs');
      const { pin, evidence } = await verifyPack({ remount: true });
      report.pin = pin;
      report.lookups = Object.fromEntries(report.rules.map(k => [k, evidence[k]]));
    }
    console.log(JSON.stringify(report, null, 2));
    process.exitCode = report.decision === 'UNSUPPORTED' ? 2 :
      report.decision === 'ALIGNED' ? 0 : 1;
  } catch {
    console.error('Audit unavailable. Check regular input files (UTF-8 text up to 1 MiB, WAV up to 256 MiB).' +
      (explain ? ' Run node bin/verify.mjs --live to check rule receipts.' : ''));
    process.exitCode = 2;
  }
}
