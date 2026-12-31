// 30000/1001 fps throughout. The mode changes the frame labels only.
// See SMPTE ST 12-1:2014 §5.2 and Apple Technical Note TN2162.
const LABELS_PER_MINUTE = 30 * 60;
const SHORT_MINUTE = LABELS_PER_MINUTE - 2;
const DF_BLOCK = LABELS_PER_MINUTE + 9 * SHORT_MINUTE;
const PAIR = Array.from({ length: 60 }, (_, n) => String(n).padStart(2, '0'));

function fail(code, message) {
  throw Object.assign(new RangeError(message), { code });
}

function separator(mode) {
  if (mode === 'DF') return ';';
  if (mode === 'NDF') return ':';
  fail('TC_MODE', 'Specify DF or NDF explicitly.');
}

/** Count of frame labels in one timecode day. The upper bound is exclusive. */
export function dayFrames(mode) {
  separator(mode);
  return mode === 'DF' ? 144 * DF_BLOCK : 1440 * LABELS_PER_MINUTE;
}

/** Read a strict HH:MM:SS;FF (DF) or HH:MM:SS:FF (NDF) into a zero-based frame. */
export function parseTimecode(label, mode) {
  const mark = separator(mode);
  const parts = typeof label === 'string' && label.length === 11 &&
    /^(\d{2}):(\d{2}):(\d{2})([:;])(\d{2})$/.exec(label);
  if (!parts) fail('TC_SYNTAX', 'Expected four two-digit timecode fields.');
  if (parts[4] !== mark) fail('TC_MODE', 'Frame separator disagrees with the mode.');

  const hour = Number(parts[1]);
  const minute = Number(parts[2]);
  const second = Number(parts[3]);
  const frame = Number(parts[5]);
  if (hour >= 24 || minute >= 60 || second >= 60 || frame >= 30) {
    fail('TC_SYNTAX', 'Timecode field exceeds 23 hours, 59 minutes, 59 seconds or 29 frames.');
  }

  const minutes = hour * 60 + minute;
  const nominal = minutes * LABELS_PER_MINUTE + second * 30 + frame;
  if (mode === 'NDF') return nominal;
  if (minute % 10 !== 0 && second === 0 && frame < 2) {
    fail('TC_SKIPPED', 'DF skips ;00 and ;01 at the start of non-tenth minutes.');
  }
  return nominal - 2 * (minutes - Math.floor(minutes / 10));
}

/** Label a frame on the same day. Crossing midnight requires a separate day origin. */
export function formatTimecode(frame, mode) {
  const limit = dayFrames(mode);
  if (!Number.isSafeInteger(frame) || frame < 0 || frame >= limit) {
    fail('TC_RANGE', 'Frame index must be an integer within one timecode day.');
  }
  let nominal = frame;
  if (mode === 'DF') {
    // Each ten-minute block opens with one full minute and nine shorter ones.
    const blocks = Math.floor(frame / DF_BLOCK);
    const offset = frame % DF_BLOCK;
    const shortMinutesStarted = offset < LABELS_PER_MINUTE
      ? 0
      : 1 + Math.floor((offset - LABELS_PER_MINUTE) / SHORT_MINUTE);
    nominal += 2 * (9 * blocks + shortMinutesStarted);
  }
  const seconds = Math.floor(nominal / 30);
  const hours = PAIR[Math.floor(seconds / 3600)];
  const minutes = PAIR[Math.floor(seconds / 60) % 60];
  return hours + ':' + minutes + ':' + PAIR[seconds % 60] + separator(mode) + PAIR[nominal % 30];
}

/** Nearest 48 kHz sample at an absolute frame boundary. Subtract endpoints for spans. */
export function sampleBoundary(frame) {
  if (!Number.isSafeInteger(frame) || frame < 0) {
    fail('TC_RANGE', 'Sample conversion needs a nonnegative safe integer frame index.');
  }
  // 48000 * 1001 / 30000 = 8008/5. Fifths never land exactly on a half sample.
  const sample = (BigInt(frame) * 8008n + 2n) / 5n;
  if (sample > BigInt(Number.MAX_SAFE_INTEGER)) {
    fail('TC_RANGE', 'Sample index exceeds the safe integer range.');
  }
  return Number(sample);
}
