import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import test from 'node:test';
import { readCueWave } from '../lib/wave.mjs';

// Synthesize small, self-contained files. The test writer shares no reader logic.
const txt = s => Buffer.from(s, 'latin1');
const u16 = n => Buffer.of(n, n >>> 8);
const u32 = n => Buffer.of(n, n >>> 8, n >>> 16, n >>> 24);
const join = (...parts) => Buffer.concat(parts);
function chunk(name, ...parts) {
  const body = join(...parts);
  return join(txt(name), u32(body.length), body, Buffer.alloc(body.length % 2));
}
const riff = (...parts) => chunk('RIFF', txt('WAVE'), ...parts);
const list = (type, ...parts) => chunk('LIST', txt(type), ...parts);
const adtl = (...parts) => list('adtl', ...parts);
const labl = (key, name) => chunk('labl', u32(key), txt(name), Buffer.of(0));
const data = bytes => chunk('data', Buffer.alloc(bytes, 0xa5));
const cues = (...rows) => chunk('cue ', u32(rows.length), ...rows);
function point(key, offset, { position = 0, target = 'data', start = 0, block = 0 } = {}) {
  return join(u32(key), u32(position), txt(target), u32(start), u32(block), u32(offset));
}
function fmt({ tag = 1, channels = 1, bits = 16, rate = 48000, stride = channels * bits / 8,
               byteRate = stride * rate, extra = Buffer.alloc(0) } = {}) {
  return chunk('fmt ', u16(tag), u16(channels), u32(rate), u32(byteRate), u16(stride), u16(bits), extra);
}
const base = [fmt(), data(12), cues(point(7, 0)), adtl(labl(7, '001'))];
function replace(index, item) {
  const blocks = base.slice();
  blocks[index] = item;
  return riff(...blocks);
}
function rejects(bytes, code) {
  assert.throws(() => readCueWave(bytes), { code });
}

test('PCM widths and channel counts give identical sample positions, even for odd data sizes', () => {
  for (const channels of [1, 2]) {
    for (const bits of [16, 24, 32]) {
      const file = riff(
        chunk('JUNK', Buffer.of(1, 2, 3)), fmt({ channels, bits }),
        adtl(labl(0, '099'), chunk('note', u32(0), txt('xy\0')), labl(42, '001'), labl(0xffffffff, '231')),
        cues(point(0xffffffff, 8), point(42, 0), point(0, 2, { position: 2 })),
        data(9 * channels * bits / 8),
      );
      assert.deepEqual(readCueWave(file), {
        samples: 9, channels, bits,
        markers: [{ id: '001', sample: 0 }, { id: '099', sample: 2 }, { id: '231', sample: 8 }],
      });
    }
  }
});

test('handles Uint8Array views, empty format extensions, padding and ancillary data privately', () => {
  const hidden = 'PRIVATE_METADATA';
  const file = riff(
    fmt({ extra: u16(0) }), chunk('fact', u32(6)),
    list('INFO', chunk('IART', txt(hidden + '\0'))),
    chunk('bext', txt(hidden)), chunk('data', txt('PRIVATE_BITS')),
    cues(point(7, 0)), adtl(chunk('note', u32(7), txt(hidden + '\0')), labl(7, '001')),
  );
  const backing = join(Buffer.of(3), file, Buffer.of(4, 5));
  const original = Buffer.from(backing);
  const view = new Uint8Array(backing.buffer, backing.byteOffset + 1, file.length);
  assert.deepEqual(readCueWave(view), { samples: 6, channels: 1, bits: 16, markers: [{ id: '001', sample: 0 }] });
  assert.deepEqual(backing, original);
  for (const bad of [adtl(labl(7, hidden)), chunk('LIST', txt(hidden)), chunk('JUNK', txt(hidden))]) {
    assert.throws(() => readCueWave(replace(3, bad)), error =>
      /^WAVE_/.test(error.code) && !error.message.includes(hidden));
  }
});

test('requires one complete RIFF/WAVE container and handles every truncated prefix', () => {
  const file = riff(...base);
  for (const value of [undefined, null, [], 'WAVE', new DataView(file.buffer), new Uint16Array(8)]) {
    rejects(value, 'WAVE_RIFF');
  }
  for (let length = 0; length < file.length; length++) rejects(file.subarray(0, length), 'WAVE_RIFF');
  // Also repair the outer size, forcing the child reader to see each truncation.
  for (let length = 12; length < file.length; length++) {
    const cut = Buffer.from(file.subarray(0, length));
    cut.writeUInt32LE(length - 8, 4);
    assert.throws(() => readCueWave(cut), { code: /^WAVE_(CHUNK|MISSING|LABEL)$/ });
  }
  for (const id of ['RIFX', 'RF64', 'BW64', 'riff', '\xd2IFF']) {
    rejects(join(txt(id), file.subarray(4)), 'WAVE_RIFF');
  }
  rejects(chunk('RIFF', txt('AVI '), ...base), 'WAVE_RIFF');
  rejects(join(file, Buffer.of(0)), 'WAVE_RIFF');
  rejects(join(file.subarray(0, 4), u32(0xffffffff), file.subarray(8)), 'WAVE_RIFF');
});

test('each chunk and alignment byte must stay inside its own parent', () => {
  const overrun = join(txt('JUNK'), u32(0xffffffff));
  const missingPad = join(txt('JUNK'), u32(1), Buffer.of(1));
  const badPad = join(missingPad, Buffer.of(1));
  const rawRiff = payload => join(txt('RIFF'), u32(payload.length + 4), txt('WAVE'), payload);
  for (const broken of [overrun, missingPad, badPad, Buffer.alloc(7)]) {
    rejects(rawRiff(join(...base, broken)), 'WAVE_CHUNK');
    rejects(riff(adtl(broken), ...base), 'WAVE_CHUNK');
    rejects(riff(list('INFO', broken), ...base), 'WAVE_CHUNK');
  }
  rejects(riff(...base, chunk('LIST', Buffer.of(1, 2))), 'WAVE_CHUNK');
  // A truncated nested label cannot borrow bytes from the next outer chunk.
  rejects(riff(...base, adtl(labl(2, '002').subarray(0, 12)), data(8)), 'WAVE_CHUNK');
});

test('requires unique structural chunks, one flat data stream and no alternate play order', () => {
  for (let i = 0; i < 3; i++) {
    rejects(riff(...base.filter((_, j) => j !== i)), 'WAVE_MISSING');
    rejects(riff(...base, base[i]), 'WAVE_DUPLICATE');
  }
  rejects(riff(base[1], base[0], ...base.slice(2)), 'WAVE_FMT');
  const fact = chunk('fact', u32(6));
  rejects(riff(...base, fact, fact), 'WAVE_DUPLICATE');
  for (const item of [
    chunk('plst', u32(0)), list('wavl', data(12)), chunk('slnt'), chunk('smpl'),
    chunk('ds64'), riff(...base), adtl(data(2)), list('INFO', adtl()), adtl(chunk('plst')),
  ]) rejects(riff(...base, item), 'WAVE_LAYOUT');
});

test('rejects unsupported PCM declarations, rate mismatches and partial frames', () => {
  for (const changes of [
    { tag: 3 }, { tag: 0xfffe }, { channels: 0 }, { channels: 3 }, { bits: 8 }, { bits: 64 },
    { stride: 3 }, { byteRate: 96001 }, { extra: u16(1) }, { extra: Buffer.alloc(6) },
  ]) rejects(replace(0, fmt(changes)), 'WAVE_FMT');
  for (const length of [0, 14, 15, 17]) rejects(replace(0, chunk('fmt ', Buffer.alloc(length))), 'WAVE_FMT');
  for (const rate of [0, 44100, 96000]) rejects(replace(0, fmt({ rate })), 'WAVE_RATE');
  for (const n of [0, 1, 9]) rejects(replace(1, data(n)), 'WAVE_DATA');
  rejects(riff(fmt({ channels: 2 }), data(10), ...base.slice(2)), 'WAVE_DATA');
  rejects(riff(...base, chunk('fact', u32(5))), 'WAVE_DATA');
  rejects(riff(...base, chunk('fact', u16(6))), 'WAVE_DATA');
});

test('uses only unambiguous flat cue locations within the half-open data extent', () => {
  for (const broken of [
    chunk('cue '), cues(), chunk('cue ', u32(0xffffffff)), chunk('cue ', u32(1), point(7, 0), u32(1)),
    cues(point(7, 0, { target: 'slnt' })), cues(point(7, 0, { target: '\xe4ata' })),
    cues(point(7, 0, { start: 2 })), cues(point(7, 0, { block: 4 })), cues(point(7, 0, { position: 1 })),
  ]) rejects(replace(2, broken), 'WAVE_CUE');
  for (const sample of [6, 7, 0xffffffff]) rejects(replace(2, cues(point(7, sample))), 'WAVE_RANGE');
  rejects(replace(2, cues(point(7, 1))), 'WAVE_START');
  rejects(replace(2, cues(point(7, 0), point(7, 1))), 'WAVE_DUPLICATE');
  rejects(riff(fmt(), data(12), cues(point(7, 0), point(8, 0)), adtl(labl(7, '001'), labl(8, '002'))),
    'WAVE_DUPLICATE');
});

test('requires a bijection between cue keys and terminated three-digit ASCII event IDs', () => {
  for (const value of ['', '01', '0001', 'END', '1 2', '1\0x', '1\xb22', '007\0']) {
    rejects(replace(3, adtl(labl(7, value))), 'WAVE_LABEL');
  }
  for (const item of [
    adtl(), adtl(labl(8, '001')), labl(7, '001'), list('INFO', labl(7, '001')),
    adtl(chunk('labl', u32(7), txt('003'))), adtl(chunk('labl', u32(7), txt('001X'))),
    adtl(labl(7, '001'), labl(9, '002')), adtl(chunk('note', u32(7), txt('001\0'))),
  ]) rejects(replace(3, item), 'WAVE_LABEL');
  rejects(riff(...base, adtl(labl(7, '002'))), 'WAVE_DUPLICATE');
  rejects(riff(fmt(), data(12), cues(point(7, 0), point(8, 2)), adtl(labl(7, '001'), labl(8, '001'))),
    'WAVE_DUPLICATE');
});

test('bounds marker storage by the three-digit namespace and sorts a full reversed table', () => {
  const events = Array.from({ length: 1000 }, (_, sample) => ({
    id: String(sample).padStart(3, '0'), sample,
  }));
  const rows = events.map(({ sample }) => point(9000 + sample, sample)).reverse();
  const labels = events.map(({ id, sample }) => labl(9000 + sample, id));
  const audio = data(2000);
  const wave = riff(fmt(), audio, cues(...rows), adtl(...labels));
  assert.deepEqual(readCueWave(wave).markers, events);
  rejects(riff(fmt(), audio, cues(...rows, point(0, 0)), adtl(...labels)), 'WAVE_CUE');
  rejects(riff(fmt(), audio, cues(...rows), adtl(...labels, labl(0, '000'))), 'WAVE_LABEL');
});
