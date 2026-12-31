import { verifyPack } from '../lib/proof.mjs';

const args = process.argv.slice(2);
if (args.length && !(args.length === 1 && args[0] === '--live')) {
  throw new Error('Usage: node bin/verify.mjs [--live]');
}
const { pin, evidence } = await verifyPack({ remount: args.length === 1 });
console.log('Rule sources reproduce the image.');
console.log('sha256      ' + pin.sha256);
console.log('stateRoot   ' + pin.stateRoot);
for (const [key, hit] of Object.entries(evidence)) {
  console.log('OK  ' + key.padEnd(9) + ' ' + hit.receiptId + '  ' + hit.bundleSha256);
}
if (args.length) console.log('Fresh offline MCP search, get, verify, export and replay passed.');
console.log('These receipts check the lookups. Run the separate edit tests for the calculations.');
