import assert from 'node:assert/strict';
import test from 'node:test';
import { dayFrames, formatTimecode, parseTimecode, sampleBoundary } from '../lib/timecode.mjs';

test('DF and NDF boundary examples include the first cut and the last legal frame', () => {
  assert.equal(dayFrames('DF'), 2_589_408);
  assert.equal(dayFrames('NDF'), 2_592_000);
  for (const [mode, label, frame] of [
    ['DF', '00:00:00;00', 0],
    ['DF', '00:00:59;29', 1799],
    ['DF', '00:01:00;02', 1800],
    ['DF', '00:01:59;29', 3597],
    ['DF', '00:02:00;02', 3598],
    ['DF', '00:09:59;29', 17981],
    ['DF', '00:10:00;00', 17982],
    ['DF', '01:00:00;00', 107892],
    ['DF', '23:59:59;29', 2_589_407],
    ['NDF', '00:01:00:00', 1800],
    ['NDF', '00:01:00:01', 1801],
    ['NDF', '01:00:00:00', 108000],
    ['NDF', '23:59:59:29', 2_591_999],
  ]) {
    assert.equal(parseTimecode(label, mode), frame);
    assert.equal(formatTimecode(frame, mode), label);
  }
});

test('rejects ambiguous modes and conflicting frame separators', () => {
  for (const mode of [undefined, null, false, 0, 'df', 'ndf', 'DF ', 'DROP FRAME', ['DF']]) {
    assert.throws(() => dayFrames(mode), { code: 'TC_MODE' });
    assert.throws(() => parseTimecode('00:00:00;00', mode), { code: 'TC_MODE' });
    assert.throws(() => formatTimecode(0, mode), { code: 'TC_MODE' });
  }
  assert.throws(() => parseTimecode('00:01:00:00', 'DF'), { code: 'TC_MODE' });
  assert.throws(() => parseTimecode('00:01:00;01', 'NDF'), { code: 'TC_MODE' });
});

test('rejects malformed fields without trimming, coercion, overflow or day rollover', () => {
  for (const label of [
    undefined, 0, null, {}, ['00:00:00;00'], '00:00:00;00\n', '00:00:00;00 ',
    ' 00:00:00;00', '0:00:00;00', '00:0:00;00', '00:00:0;00', '00:00:00;0',
    '00;00;00;00', '00:00:00.00', '00:00:00,00', '00:00:00;-1', '00:00:00;+1',
    '00:00:00;0x', '24:00:00;00', '00:60:00;00', '00:00:60;00', '00:00:00;30',
    '99:99:99;99', '00:00:00;０１',
  ]) {
    assert.throws(() => parseTimecode(label, 'DF'), { code: 'TC_SYNTAX' });
  }
  for (const mode of ['NDF', 'DF']) {
    const end = dayFrames(mode);
    assert.throws(() => formatTimecode(end, mode), { code: 'TC_RANGE' });
    assert.throws(() => formatTimecode(end + 1, mode), { code: 'TC_RANGE' });
  }
});

test('frame inputs and returned sample positions are safe integers', () => {
  for (const n of [-1, -0.1, 0.3, NaN, Infinity, -Infinity, '0', 0n, null, 2 ** 53]) {
    assert.throws(() => formatTimecode(n, 'NDF'), { code: 'TC_RANGE' });
    assert.throws(() => sampleBoundary(n), { code: 'TC_RANGE' });
  }
  assert.equal(sampleBoundary(5_623_875_658_554), 9_007_199_254_740_086);
  assert.throws(() => sampleBoundary(5_623_875_658_555), { code: 'TC_RANGE' });
  assert.throws(() => sampleBoundary(Number.MAX_SAFE_INTEGER), { code: 'TC_RANGE' });
});

test('independent clock enumerates every legal label in both modes and all DF omissions', () => {
  // Advance the clock by nested counters. The oracle uses no frame-index formula.
  const digits = Array.from({ length: 60 }, (_, n) => ('0' + n).slice(-2));
  for (const mode of ['DF', 'NDF']) {
    let frame = 0;
    let skipped = 0;
    for (let h = 0; h < 24; h++) {
      for (let m = 0; m < 60; m++) {
        const ordinaryDF = mode === 'DF' && ![0, 10, 20, 30, 40, 50].includes(m);
        for (let s = 0; s < 60; s++) {
          const prefix = [digits[h], digits[m], digits[s]].join(':') + (mode === 'DF' ? ';' : ':');
          for (let f = 0; f < 30; f++) {
            const label = prefix + digits[f];
            if (ordinaryDF && s === 0 && f < 2) {
              assert.throws(() => parseTimecode(label, mode), { code: 'TC_SKIPPED' });
              skipped++;
              continue;
            }
            assert.equal(parseTimecode(label, mode), frame);
            assert.equal(formatTimecode(frame, mode), label);
            frame++;
          }
        }
      }
    }
    assert.equal(frame, dayFrames(mode));
    assert.equal(skipped, mode === 'DF' ? 2592 : 0);
  }
});

test('48 kHz endpoints preserve the edit phase and stay within 0.4 sample across a day', () => {
  assert.deepEqual([0, 1, 2, 3, 4, 5].map(sampleBoundary), [0, 1602, 3203, 4805, 6406, 8008]);
  assert.equal(sampleBoundary(2) - sampleBoundary(1), 1601);
  assert.equal(sampleBoundary(17982), 28_799_971);
  let previous = 0;
  let worstError = 0;
  // At this range the unreduced products are all below 2^53. Compare in 1/30000 samples.
  for (let frame = 1; frame <= 2_592_000; frame++) {
    const sample = sampleBoundary(frame);
    const step = sample - previous;
    assert.ok(step === 1601 || step === 1602);
    const error = Math.abs(sample * 30_000 - frame * 1001 * 48_000);
    worstError = Math.max(worstError, error);
    previous = sample;
  }
  assert.equal(worstError, 12_000);
});
