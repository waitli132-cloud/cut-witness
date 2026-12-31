import { copyFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { compilePack, capture } from '../lib/build.mjs';
import { replay, bindRule, locate } from '../lib/proof.mjs';
import { save, json, sandbox } from '../lib/tools.mjs';

const pack = compilePack();
const target = process.argv[2] ? path.resolve(process.argv[2]) : sandbox('record').file('pack');
mkdirSync(target); // leave existing records untouched
copyFileSync(pack.image, path.join(target, 'files.v5'));
copyFileSync(pack.policy, path.join(target, 'policy.json'));
save(path.join(target, 'pin.json'), pack.pin);
const results = {};
await capture(pack, async ({ key, bundle, hit, reader }) => {
  const outputs = replay(reader, bundle, pack);
  bindRule(key, json(bundle), hit.objectId);
  copyFileSync(bundle, locate(key, target));
  results[key] = { objectId: hit.objectId, outputs };
});
save(path.join(target, 'results.json'), results);
console.log('Wrote ' + Object.keys(results).length + ' checked lookups to ' + target);
console.log(pack.pin);
