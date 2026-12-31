import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, lstatSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { root, read, json, save, sandbox, withReader } from './tools.mjs';
import { catalog, keys } from './rules.mjs';

export function sha256(file) {
  return createHash('sha256').update(readFileSync(file)).digest('hex');
}

export function compilePack() {
  const build = sandbox('publisher');
  const rules = build.file('rules');
  const output = build.file('box');
  const config = build.file('box.json');
  const out = build.file('public');
  mkdirSync(rules);
  mkdirSync(out);
  for (const key of keys) {
    const file = path.join(root, 'rules', key + '.txt');
    assert(lstatSync(file).isFile(), 'Rules must be regular files');
    writeFileSync(path.join(rules, key + '.txt'), read(file).replaceAll('\r\n', '\n'));
  }
  save(config, {
    output, grokHome: build.file('unused'), agents: ['box'], agentId: 'picture',
    scopes: {
      files: { roots: [rules] },
      skills: { roots: [] }, memory: { roots: [] }, transcripts: { roots: [] }
    }
  });
  build.box('build', '--config', config);
  const pins = json(path.join(output, 'pins.json')).scopes;
  assert.deepEqual(Object.keys(pins), ['files']);
  const { sha256: digest, stateRoot } = pins.files;
  const pin = { sha256: digest, stateRoot };
  const report = JSON.parse(build.box('export', '--config', config, '--out', out,
    '--scope', 'files', '--license', 'Apache-2.0'));
  assert.deepEqual(report.findings, []);
  assert.equal(report.images.length, 1);
  assert.equal(report.images[0].chunks, keys.length);
  const image = path.join(out, 'files.v5');
  assert.equal(sha256(image), digest);
  const policy = path.join(output, 'policy.json');
  build.cli('verify', image);
  return { image, pin, policy, out };
}

export async function capture({ image, policy, pin }, record) {
  const reader = sandbox('reader');
  const config = reader.file('knolo-mcp.json');
  const audit = reader.file('audit');
  mkdirSync(audit);
  reader.cli('mount', 'add', 'sha256:' + pin.sha256, '--path', image,
    '--policy', policy, '--config', config, '--id', 'cuts', '--agent', 'mix',
    '--audit-dir', audit);
  await withReader(reader, config, async call => {
    const check = await call('knolo_verify', { imageId: 'cuts' });
    assert.equal(check.results[0].valid, true);
    assert.equal(check.results[0].stateRoot, pin.stateRoot);
    for (const key of keys) {
      const { query } = catalog[key];
      const search = await call('knolo_search', { query, imageIds: ['cuts'], limit: 1 });
      const hit = search.hits[0];
      assert.equal(hit?.stateRoot, pin.stateRoot);
      const doc = await call('knolo_get', {
        imageId: hit.imageId, objectId: hit.objectId, stateRoot: hit.stateRoot
      });
      assert(doc.content.includes('rules/' + key + '.txt'), 'Wrong top hit for ' + key);
      const text = read(path.join(root, 'rules', key + '.txt')).replaceAll('\r\n', '\n').trim();
      assert(doc.content.includes(text), 'Mounted rule differs for ' + key);
      const id = search.receipts[0].receiptId;
      assert.match(id, /^qr_[0-9a-f]+$/);
      const bundle = reader.file(key + '.receipt.json');
      reader.cli('receipt', 'export', id, '--config', config, '--out', bundle);
      await record({ key, bundle, id, hit, reader, text });
    }
  });
}
