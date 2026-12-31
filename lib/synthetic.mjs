import { Buffer } from 'node:buffer';

// Tiny in-memory fixture writer. The two control tracks have byte-identical
// silent stereo 24-bit PCM. Cue ids deliberately differ from event numbers.
function four(value) {
  const b = Buffer.alloc(4);
  b.writeUInt32LE(value);
  return b;
}
function chunk(name, payload) {
  return Buffer.concat([Buffer.from(name), four(payload.length), payload,
    Buffer.alloc(payload.length % 2)]);
}
export function makeFixture(offsets, frames) {
  if (!Array.isArray(offsets) || offsets.length !== 5 || !Number.isInteger(frames) ||
      frames < 1 || frames > 200_000) throw new RangeError('Expected a five-cut fixture');
  const fmt = Buffer.alloc(16);
  fmt.writeUInt16LE(1, 0);
  fmt.writeUInt16LE(2, 2);
  fmt.writeUInt32LE(48000, 4);
  fmt.writeUInt32LE(48000 * 6, 8);
  fmt.writeUInt16LE(6, 12);
  fmt.writeUInt16LE(24, 14);
  const keys = [81, 13, 230, 97, 29];
  const labels = keys.map((key, i) => chunk('labl',
    Buffer.concat([four(key), Buffer.from('00' + (i + 1) + '\0')])));
  const entries = [3, 1, 4, 0, 2].map(i => Buffer.concat([
    four(keys[i]), four(0), Buffer.from('data'), four(0), four(0), four(offsets[i])
  ]));
  return chunk('RIFF', Buffer.concat([
    Buffer.from('WAVE'), chunk('fmt ', fmt),
    chunk('cue ', Buffer.concat([four(entries.length), ...entries])),
    chunk('LIST', Buffer.concat([Buffer.from('adtl'), ...labels.reverse()])),
    chunk('data', Buffer.alloc(frames * 6))
  ]));
}
