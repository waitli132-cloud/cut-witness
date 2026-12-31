import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { root, sandbox } from '../lib/tools.mjs';
import { exampleWave, fixture } from '../lib/examples.mjs';
import { auditWave } from '../lib/conform.mjs';
import { audit } from '../lib/audit.mjs';
import { readCueWave } from '../lib/wave.mjs';

const edl = fixture('bridge.edl');
const zero = '00:00:59;14';
const good = exampleWave('aligned');
const slip = exampleWave('hidden');

test('one cue byte moves the edit despite identical PCM payloads and totals', () => {
  assert.equal(good.length, slip.length);
  let count = 0;
  for (let i = 0; i < good.length; i++) if (good[i] !== slip[i]) ++count;
  assert.equal(count, 1);
  assert(good.subarray(-128128 * 6).equals(slip.subarray(-128128 * 6)));
  assert.equal(readCueWave(good).markers[2].sample, 51251);
  assert.equal(readCueWave(slip).markers[2].sample, 51252);
  assert.equal(auditWave(edl, good, zero).decision, 'ALIGNED');
  assert.equal(auditWave(edl, slip, zero).decision, 'REVIEW_AUDIO');
});

test('EDL + text and EDL + RIFF take independent input routes to the same boundaries', () => {
  for (const key of ['aligned','hidden','accumulated']) {
    const a = audit(edl, fixture(key + '.markers'));
    const b = auditWave(edl, exampleWave(key), zero);
    assert.equal(b.decision, a.decision);
    assert.deepEqual(b.boundaries, a.boundaries);
    assert.deepEqual(b.findings, a.findings);
    assert.equal(b.wave.samples, a.boundaries.at(-1).observed);
    assert.deepEqual(b.rules, ['wave', ...a.rules]);
    assert.equal(b.wave.bits, 24);
  }
});

test('missing or shifted picture zero never yields a sound verdict', () => {
  for (const anchor of [undefined, '', '00:00:59;13', '00:00:59;14\n']) {
    const r = auditWave(edl, good, anchor);
    assert.equal(r.decision, 'UNSUPPORTED');
    assert.equal(r.findings[0].code, 'ORIGIN');
    assert.deepEqual(r.boundaries, []);
  }
  const truncated = auditWave(edl, good.subarray(0, 13), zero);
  assert.equal(truncated.decision, 'UNSUPPORTED');
  assert.equal(truncated.findings[0].rule, 'wave');
  assert.equal(truncated.findings[0].code, 'WAVE_RIFF');
});

test('CLI reads a real file and requests the rule that explains its discrepancy', () => {
  const path = sandbox('wave').file('hidden.wav');
  writeFileSync(path, slip);
  const result = spawnSync(process.execPath, [
    'bin/audit.mjs', 'fixtures/bridge.edl', path, '--zero', zero
  ], { cwd: root, windowsHide: true, encoding: 'utf8' });
  assert.equal(result.status, 1);
  const summary = JSON.parse(result.stdout);
  assert.equal(summary.findings[0].rule, 'phase');
  assert.equal(summary.boundaries[2].observed, 51252);
  assert.deepEqual(summary.wave, { samples: 128128, channels: 2, bits: 24 });
  assert(!result.stdout.includes(path));
});
