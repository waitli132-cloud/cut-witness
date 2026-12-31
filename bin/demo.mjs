import { writeFileSync } from 'node:fs';
import { examples } from '../lib/examples.mjs';
import { verifyPack } from '../lib/proof.mjs';
import { renderPage } from '../lib/view.mjs';
import { sandbox } from '../lib/tools.mjs';

const dest = process.argv[2] ?? sandbox('viewer').file('index.html');
const proof = await verifyPack();
const page = renderPage({ cases: examples(), ...proof });
writeFileSync(dest, page, { flag: 'wx' });
console.log('Wrote verified synthetic demo to ' + dest);
