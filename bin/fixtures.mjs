import { writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { exampleWave } from '../lib/examples.mjs';
import { sandbox } from '../lib/tools.mjs';

const dest = process.argv[2] ? path.resolve(process.argv[2]) : sandbox('fixtures').file('wav');
mkdirSync(dest);
for (const name of ['aligned', 'hidden', 'accumulated']) {
  writeFileSync(path.join(dest, name + '.wav'), exampleWave(name), { flag: 'wx' });
}
console.log('Three silent PCM fixtures written to ' + dest);
