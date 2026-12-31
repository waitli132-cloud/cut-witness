import assert from 'node:assert/strict';
import path from 'node:path';
import { compilePack, capture, sha256 } from './build.mjs';
import { root, read, json, sandbox } from './tools.mjs';
import { catalog, keys } from './rules.mjs';

export const artifacts = path.join(root, 'pack');
export const locate = (key, dir = artifacts) => path.join(dir, key + '.receipt.json');

export function opens(dir = artifacts) {
  return {
    image: path.join(dir, 'files.v5'),
    policy: path.join(dir, 'policy.json'),
    pin: json(path.join(dir, 'pin.json'))
  };
}

// A valid receipt for an unrelated rule is a valid receipt. Refuse that substitution
// at the point where a finding is linked to its retrieved rule.
export function bindRule(key, proof, objectId) {
  assert(Object.hasOwn(catalog, key));
  const { query } = catalog[key];
  const r = proof.receipt;
  assert.equal(r.query, query, 'Receipt is for another question');
  assert.equal(r.imageId, 'cuts');
  assert.equal(r.match, 'all');
  assert.equal(r.hitCount, 1);
  assert.deepEqual(r.queryResult.hits, [{ objectId, kind: 'chunk' }], 'Different rule object');
  assert.deepEqual(r.authorization.allowedHits, r.queryResult.hits);
  assert.deepEqual(r.returned.map(v => v.objectId), [objectId]);
  assert.equal(r.queryResult.plan.textQuery.terms.map(t => t.text).join(' '), query.toLowerCase());
}

export function replay(reader, bundle, { image, pin }) {
  const verify = JSON.parse(reader.cli('receipt', 'verify', bundle, '--pack', image));
  const cite = JSON.parse(reader.cli('receipt', 'cite', bundle, '--pack', image));
  assert.equal(verify.ok, true);
  assert.equal(verify.integrity, 'record-and-replay');
  assert.equal(verify.decision, 'allow');
  assert.equal(verify.principal, 'box:reader');
  assert.equal(verify.byteSha256, pin.sha256);
  assert.equal(verify.stateRoot, pin.stateRoot);
  assert.equal(cite.version, 'knolo-verified-answer-v1');
  assert.deepEqual(cite.pack, { byteSha256: pin.sha256, stateRoot: pin.stateRoot });
  assert.equal(cite.bundleSha256, 'sha256-' + sha256(bundle));
  return { verify, cite };
}

export async function verifyPack({ dir = artifacts, remount = false } = {}) {
  const pack = opens(dir);
  const expected = json(path.join(dir, 'results.json'));
  const evidence = {};
  const replayHost = sandbox('verify');
  assert.equal(sha256(pack.image), pack.pin.sha256, 'Image bytes differ from pin');
  replayHost.cli('verify', pack.image);
  const rebuilt = compilePack();
  assert.deepEqual(rebuilt.pin, pack.pin, 'Rule sources no longer reproduce the published pin');
  assert.deepEqual(json(rebuilt.policy), json(pack.policy));

  for (const key of keys) {
    const entry = expected[key];
    const file = locate(key, dir);
    const result = replay(replayHost, file, pack);
    const proof = json(file);
    bindRule(key, proof, entry.objectId);
    assert.deepEqual(result, entry.outputs, 'Recorded CLI output mismatch for ' + key);
    assert.equal(result.verify.receiptId, proof.receipt.receiptId);
    const text = read(path.join(root, 'rules', key + '.txt')).replaceAll('\r\n', '\n').trim();
    evidence[key] = {
      ...catalog[key], excerpt: text.split('\n\n').slice(1).join('\n\n'),
      receiptId: result.verify.receiptId, bundleSha256: result.cite.bundleSha256
    };
  }
  if (remount) {
    // Fresh receipts carry new timestamps and ids. Compare the question and retrieved
    // object, not the new log's byte hash, to the committed run.
    await capture(pack, async ({ key, bundle, hit, reader }) => {
      assert.equal(hit.objectId, expected[key].objectId);
      replay(reader, bundle, pack);
      bindRule(key, json(bundle), hit.objectId);
    });
  }
  return { pin: pack.pin, evidence };
}
