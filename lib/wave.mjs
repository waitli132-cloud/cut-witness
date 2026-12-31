import { Buffer } from 'node:buffer';
import { isUint8Array } from 'node:util/types';

// IBM/Microsoft Multimedia Programming Interface and Data Specifications 1.0,
// RIFF chunk layout and WAVE cue points, pp. 11 and 56–64.
// https://www.mmsp.ece.mcgill.ca/Documents/AudioFormats/WAVE/Docs/riffmci.pdf

function fail(code, message) {
  throw Object.assign(new Error(message), { code });
}

// Node's 'ascii' decoder strips the high bit. Preserve it for exact comparisons.
function tag(bytes, at) {
  return bytes.toString('latin1', at, at + 4);
}

// A child and its alignment byte must both fit inside the enclosing RIFF or LIST.
// Subarrays are views. Neither parsing nor skipping a chunk copies its PCM bytes.
function* chunks(container, start) {
  let at = start;
  while (at < container.length) {
    if (container.length - at < 8) fail('WAVE_CHUNK', 'Incomplete chunk header.');
    const name = tag(container, at);
    const size = container.readUInt32LE(at + 4);
    const end = at + 8 + size;
    if (end > container.length) fail('WAVE_CHUNK', 'Chunk exceeds its container.');
    if (size % 2 && container[end] !== 0) fail('WAVE_CHUNK', 'Missing zero alignment byte.');
    yield [name, container.subarray(at + 8, end)];
    at = end + (size % 2);
  }
}

function readFormat(fmt) {
  if (fmt.length !== 16 && !(fmt.length === 18 && fmt.readUInt16LE(16) === 0)) {
    fail('WAVE_FMT', 'Expected a plain PCM format header.');
  }
  const channels = fmt.readUInt16LE(2);
  const bits = fmt.readUInt16LE(14);
  if (fmt.readUInt16LE(0) !== 1 || ![1, 2].includes(channels) || ![16, 24, 32].includes(bits)) {
    fail('WAVE_FMT', 'Use mono or stereo 16-, 24- or 32-bit integer PCM.');
  }
  if (fmt.readUInt32LE(4) !== 48_000) fail('WAVE_RATE', 'Use a 48000 Hz sample rate.');
  const stride = channels * (bits / 8);
  if (fmt.readUInt16LE(12) !== stride || fmt.readUInt32LE(8) !== 48_000 * stride) {
    fail('WAVE_FMT', 'PCM block alignment or byte rate disagrees with the format.');
  }
  return { channels, bits, stride };
}

function readCues(cue) {
  if (cue.length < 4) fail('WAVE_CUE', 'Missing cue count.');
  const count = cue.readUInt32LE(0);
  // The three-digit event namespace bounds the table before any marker allocation.
  if (count < 1 || count > 1000 || cue.length !== 4 + count * 24) {
    fail('WAVE_CUE', 'Cue table size or count is invalid.');
  }
  const offsets = new Map();
  for (let p = 4; p < cue.length; p += 24) {
    const key = cue.readUInt32LE(p);
    const position = cue.readUInt32LE(p + 4);
    const sample = cue.readUInt32LE(p + 20);
    if (tag(cue, p + 8) !== 'data' || cue.readUInt32LE(p + 12) || cue.readUInt32LE(p + 16)) {
      fail('WAVE_CUE', 'Cues must point directly into the flat PCM data.');
    }
    // Without a playlist, writers either clear dwPosition or mirror dwSampleOffset.
    if (position !== 0 && position !== sample) fail('WAVE_CUE', 'Conflicting cue positions.');
    if (offsets.has(key)) fail('WAVE_DUPLICATE', 'Repeated cue key.');
    offsets.set(key, sample);
  }
  return offsets;
}

const playbackChunks = new Set(['plst', 'wavl', 'slnt', 'smpl', 'ds64', 'RIFF', 'RIFX', 'RF64', 'BW64']);
const singletons = new Set(['fmt ', 'data', 'cue ', 'fact']);

function readList(list, labels) {
  if (list.length < 4) fail('WAVE_CHUNK', 'Missing LIST type.');
  const type = tag(list, 0);
  if (playbackChunks.has(type)) fail('WAVE_LAYOUT', 'Unsupported playback list.');
  for (const [name, entry] of chunks(list, 4)) {
    if (singletons.has(name) || playbackChunks.has(name) || name === 'LIST') {
      fail('WAVE_LAYOUT', 'Nested structural chunks are outside this profile.');
    }
    if (name !== 'labl') continue; // Ignore INFO, notes and other ancillary fields.
    if (type !== 'adtl' || entry.length !== 8 || entry[7] !== 0) {
      fail('WAVE_LABEL', 'Expected a terminated three-digit label inside LIST/adtl.');
    }
    const key = entry.readUInt32LE(0);
    const id = entry.toString('latin1', 4, 7);
    if (!/^[0-9]{3}$/.test(id)) fail('WAVE_LABEL', 'Event labels must be three ASCII digits.');
    if (labels.has(key)) fail('WAVE_DUPLICATE', 'Multiple labels for one cue.');
    if (labels.size >= 1000) fail('WAVE_LABEL', 'Too many event labels.');
    labels.set(key, id);
  }
}

/**
 * Read a single flat RIFF/WAVE master. All offsets count interleaved sample
 * frames from the start of data. Its length is the sole exclusive end.
 * No decoded audio, free text, file paths or other metadata leave this reader.
 */
export function readCueWave(bytes) {
  if (!isUint8Array(bytes) || bytes.byteLength < 12) {
    fail('WAVE_RIFF', 'Expected a complete RIFF/WAVE byte array.');
  }
  const wave = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (tag(wave, 0) !== 'RIFF' || tag(wave, 8) !== 'WAVE' || wave.readUInt32LE(4) !== wave.length - 8) {
    fail('WAVE_RIFF', 'Expected one exact-length little-endian RIFF/WAVE file.');
  }
  const fields = new Map();
  const labels = new Map();
  for (const [name, payload] of chunks(wave, 12)) {
    if (playbackChunks.has(name)) fail('WAVE_LAYOUT', 'Unsupported playback or container chunk.');
    if (name === 'labl' || name === 'adtl') fail('WAVE_LABEL', 'Labels require LIST/adtl.');
    if (name === 'LIST') readList(payload, labels);
    if (!singletons.has(name)) continue;
    if (fields.has(name)) fail('WAVE_DUPLICATE', 'Repeated structural chunk.');
    if (name === 'fmt ' && fields.has('data')) fail('WAVE_FMT', 'Format must precede data.');
    fields.set(name, payload);
  }
  if (!fields.has('fmt ') || !fields.has('data') || !fields.has('cue ')) {
    fail('WAVE_MISSING', 'Required fmt, data or cue chunk is missing.');
  }
  const { channels, bits, stride } = readFormat(fields.get('fmt '));
  const samples = fields.get('data').length / stride;
  if (!samples || !Number.isInteger(samples)) fail('WAVE_DATA', 'Expected complete PCM sample frames.');
  const fact = fields.get('fact');
  if (fact && (fact.length < 4 || fact.readUInt32LE(0) !== samples)) {
    fail('WAVE_DATA', 'Fact length disagrees with PCM data.');
  }
  const offsets = readCues(fields.get('cue '));
  if (offsets.size !== labels.size) fail('WAVE_LABEL', 'Each cue requires exactly one event label.');
  const ids = new Set();
  const markers = [];
  for (const [key, sample] of offsets) {
    const id = labels.get(key);
    if (id === undefined) fail('WAVE_LABEL', 'Cue and label keys do not match.');
    if (sample >= samples) fail('WAVE_RANGE', 'Cue lies at or beyond the exclusive end.');
    if (ids.has(id)) fail('WAVE_DUPLICATE', 'Repeated event label.');
    ids.add(id);
    markers.push({ id, sample });
  }
  markers.sort((a, b) => a.sample - b.sample);
  if (markers[0].sample !== 0) fail('WAVE_START', 'The first cue must start at sample zero.');
  for (let i = 1; i < markers.length; i++) {
    if (markers[i].sample === markers[i - 1].sample) fail('WAVE_DUPLICATE', 'Cues share a position.');
  }
  return { samples, channels, bits, markers };
}
