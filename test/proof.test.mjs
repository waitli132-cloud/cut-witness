import assert from 'node:assert/strict';
import test from 'node:test';
import path from 'node:path';
import { readFileSync, writeFileSync } from 'node:fs';
import { bindRule, locate, opens, artifacts, replay, verifyPack } from '../lib/proof.mjs';
import { keys } from '../lib/rules.mjs';
import { json, sandbox } from '../lib/tools.mjs';
import { renderPage } from '../lib/view.mjs';
import { examples } from '../lib/examples.mjs';

test('rule sources rebuild to the pin and every published receipt replays and cites', async () => {
  const verified = await verifyPack();
  assert.deepEqual(Object.keys(verified.evidence), keys);
  assert.equal(new Set(keys.map(key => verified.evidence[key].receiptId)).size, keys.length);
  assert.match(verified.evidence.phase.excerpt, /51252/);
  const page = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.equal(page.replaceAll('\r\n', '\n'), renderPage({ cases: examples(), ...verified }),
    'Regenerate the offline demo after a fixture, rule, receipt or rendering change.');
});

test('a genuine receipt for a different rule verifies in Knolo but fails the handoff binding', () => {
  const pack = opens();
  const expected = json(path.join(artifacts, 'results.json'));
  const receipt = locate('splices');
  assert.equal(replay(sandbox('swap'), receipt, pack).verify.ok, true);
  assert.throws(() => bindRule('phase', json(receipt), expected.phase.objectId), /another question/);
  assert.throws(() => bindRule('splices', json(receipt), expected.phase.objectId), /Different rule/);
});

test('Knolo refuses a receipt from this pack when given different image bytes', () => {
  const host = sandbox('wrong-image');
  const bytes = readFileSync(opens().image);
  bytes[bytes.length - 1] ^= 1;
  const altered = host.file('changed.v5');
  writeFileSync(altered, bytes);
  for (const cmd of ['verify', 'cite']) {
    assert.throws(() => host.cli('receipt', cmd, locate('phase'), '--pack', altered),
      /receipt (?:verify|cite) failed/);
  }
});
