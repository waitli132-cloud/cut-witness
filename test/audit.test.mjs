import assert from 'node:assert/strict';
import { test } from 'node:test';
import { spawnSync } from 'node:child_process';
import { audit } from '../lib/audit.mjs';
import { fixture, examples } from '../lib/examples.mjs';
import { formatTimecode } from '../lib/timecode.mjs';
import { root } from '../lib/tools.mjs';

const edl = fixture('bridge.edl');
const markers = fixture('aligned.markers');
const three = examples().map(x => x.report);
function refusal(edits, sidecar, code) {
  const result = audit(edits, sidecar);
  assert.equal(result.decision, 'UNSUPPORTED', code);
  assert.deepEqual(result.boundaries, []);
  assert.equal(result.findings[0].code, code);
  assert(result.rules.includes(result.findings[0].rule));
}

test('the same master length hides a single interior slip', () => {
  const [hidden, good] = three;
  assert.equal(good.decision, 'ALIGNED');
  assert.equal(hidden.decision, 'REVIEW_AUDIO');
  assert.equal(hidden.frames, 80);
  assert.equal(hidden.mode, 'DF');
  assert.deepEqual(hidden.boundaries.map(b => b.delta), [0,0,1,0,0,0]);
  assert.deepEqual(hidden.boundaries[2], {
    label: '00:01:00;18', frame: 32, expected: 51251, observed: 51252,
    delta: 1, after: '002', before: '003'
  });
  for (const i of [0, -1]) assert.deepEqual(hidden.boundaries.at(i), good.boundaries.at(i));
  assert.equal(hidden.findings.length, 1);
  assert.equal(hidden.findings[0].rule, 'phase');
  assert.deepEqual(good.findings, []);
});

test('independent shot rounding and early markers have different residuals', () => {
  assert.deepEqual(three[2].boundaries.map(b => b.delta), [0, 0, 1, 1, 2, 2]);
  assert.equal(three[2].boundaries.at(-1).observed, 128130);
  const early = audit(edl, markers.replace('25626', '25625'));
  assert.equal(early.findings[0].delta, -1);
  assert.match(early.findings[0].message, /early/);
});

test('mixed line endings, tabs and BOM do not change the result or leak clip names', () => {
  const result = audit('\uFEFF' + edl.replaceAll('\n', '\r\n')
    .replace('REEL_B', 'ANONYMOUS').replaceAll('  ', '\t'), markers.replaceAll('\n', '\r'));
  assert.deepEqual(result, audit(edl, markers));
  assert.doesNotMatch(JSON.stringify(result), /ANONYMOUS|REEL|Bridge/);
});

test('validate declarations and reject skipped or mixed labels before doing arithmetic', () => {
  refusal(edl.replace('FCM:', 'CLOCK:'), markers, 'FCM');
  refusal(edl.replace('00:01:00;02', '00:01:00;01'), markers, 'TC_SKIPPED');
  refusal(edl.replace('03;00', '03:00'), markers, 'TC_MODE');
  refusal(edl.replace('03;00', '03;30'), markers, 'TC_SYNTAX');
  refusal(edl.replace('00:00:03;00', '23:59:58;00'), markers, 'RANGE');
  refusal(edl.replace('03;16', '03;00'), markers, 'RANGE');
});

test('unsupported constructs cannot silently vanish from the timeline', () => {
  for (const value of ['  A  C ', '  V  D 024 ', '  V2  C ']) {
    refusal(edl.replace('  V  C ', value), markers, 'PROFILE');
  }
  refusal(edl + '\nM2 REEL_A 24.0 00:00:03;00', markers, 'PROFILE');
  refusal(edl.replace('002 ', '001 '), markers, 'DUPLICATE');
  refusal('FCM: DROP FRAME\n', markers, 'NO_EDITS');
  refusal(edl + '\0', markers, 'INPUT');
});

test('picture defects take precedence over a misleading audio residual', () => {
  const cases = [
    [edl.replace('03;16', '03;15'), 'DURATION'],
    [edl.replace('00:01:00;02 00:01:00;18', '00:01:00;03 00:01:00;19'), 'GAP'],
    [edl.replace('00:01:00;02 00:01:00;18', '00:00:59;29 00:01:00;17'), 'OVERLAP']
  ];
  for (const [broken, code] of cases) {
    const result = audit(broken, 'not a mix');
    assert.equal(result.decision, 'REVIEW_PICTURE');
    assert.equal(result.findings[0].code, code);
    assert.equal(result.boundaries.length, 0);
    assert(!result.rules.includes('phase'));
    if (code !== 'DURATION') assert.equal(result.findings[0].frames, 1);
  }
});

test('fail closed on bad rates, shifted origins and missing or relabeled events', () => {
  for (const [old, value, code] of [
    ['48000', '44100', 'CLOCK'], ['30000/1001', '29.97', 'CLOCK'],
    ['59;14', '59;13', 'ORIGIN'], ['003 51251', '008 51251', 'IDENTITY'],
    ['END 128128', '', 'COUNT'], ['END 128128', 'END 128128\nEND 128129', 'COUNT'],
    ['END', '006', 'IDENTITY'], ['001 0', '001 1', 'ORDER'], ['51251', '25626', 'ORDER'],
    ['51251', '2e5', 'SAMPLE'], ['51251', '051251', 'SAMPLE'],
    ['51251', '-1', 'SAMPLE'], ['51251', '9007199254740992', 'SAMPLE']
  ]) refusal(edl, markers.replace(old, value), code);
});

test('phase is resolved from the declared zero even when the first edit is off the five-frame grid', () => {
  const plan = [0, 1, 2, 3, 7, 38, 251];
  for (const mode of ['DF','NDF']) {
    for (const offset of [1, 2, 3, 4, 1799, 17981, 107891]) {
      const tc = n => formatTimecode(n + offset, mode);
      const rows = ['FCM: ' + (mode === 'DF' ? '' : 'NON-') + 'DROP FRAME'];
      const mix = ['CUT-WITNESS 1 30000/1001 48000 ' + tc(0)];
      for (let i = 0; i < plan.length; i++) {
        const start = plan[i];
        const end = plan[i + 1];
        const id = String(i).padStart(3, '0');
        if (end) rows.push([id, 'S', 'V', 'C', tc(start), tc(end), tc(start), tc(end)].join(' '));
        mix.push([end ? id : 'END', Math.round(start * 48000 * 1001 / 30000)].join(' '));
      }
      const report = audit(rows.join('\n'), mix.join('\n'));
      assert.equal(report.decision, 'ALIGNED');
      assert.equal(report.boundaries[2].observed, 3203);
      assert.equal(report.frames, 251);
    }
  }
});

test('CLI has three exit classes and works without the Knolo dependencies', () => {
  for (const [file, status, decision] of [
    ['fixtures/aligned.markers', 0, 'ALIGNED'],
    ['fixtures/hidden.markers', 1, 'REVIEW_AUDIO'],
    ['fixtures/bridge.edl', 2, 'UNSUPPORTED']
  ]) {
    const result = spawnSync(process.execPath, ['bin/audit.mjs', 'fixtures/bridge.edl', file],
      { cwd: root, encoding: 'utf8', windowsHide: true });
    assert.equal(result.status, status);
    assert.equal(JSON.parse(result.stdout).decision, decision);
  }
});
