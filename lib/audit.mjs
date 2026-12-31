import { parseTimecode, sampleBoundary } from './timecode.mjs';

const find = (code, message, rule, line) =>
  ({ code, message, rule, ...(line ? { line } : {}) });

class Unsupported extends Error {
  constructor(finding) {
    super(finding.message);
    this.finding = finding;
  }
}

function refuse(...args) { throw new Unsupported(find(...args)); }

function lines(text, rule) {
  if (typeof text !== 'string' || text.length > 1_048_576 || text.includes('\0')) {
    refuse('INPUT', 'Use a text handoff up to 1 MiB per file.', rule);
  }
  return text.replace(/^\uFEFF/, '').split(/\r\n?|\n/).map((value, i) =>
    ({ value: value.trim(), line: i + 1 })).filter(row => row.value);
}

function decode(label, mode, line, rule = 'labels') {
  try { return parseTimecode(label, mode); }
  catch (error) {
    if (!error.code?.startsWith('TC_')) throw error;
    refuse(error.code, error.message, rule, line);
  }
}

// A deliberately small interchange profile. Unknown records may be effects or retimes.
function picture(text) {
  const records = lines(text, 'splices');
  if (/^TITLE:/.test(records[0]?.value)) records.shift();
  const declaration = records.shift();
  const mode = declaration?.value === 'FCM: DROP FRAME' ? 'DF' :
    declaration?.value === 'FCM: NON-DROP FRAME' ? 'NDF' : null;
  if (!mode) refuse('FCM', 'Declare DROP FRAME or NON-DROP FRAME first.', 'labels',
    declaration?.line);
  if (!records.length) refuse('NO_EDITS', 'No picture events supplied.', 'splices');
  const seen = new Set();
  const edits = [];
  const findings = [];
  for (const { value, line } of records) {
    const fields = value.split(/[ \t]+/);
    const [id, reel, track, transition, , , label, endLabel] = fields;
    if (fields.length !== 8 || !/^[0-9]{3}$/.test(id) || !/^[\w.-]{1,32}$/.test(reel) ||
        track !== 'V' || transition !== 'C') {
      refuse('PROFILE', 'Use a single video track, straight cuts and four timecodes per row.',
        'splices', line);
    }
    if (seen.has(id)) refuse('DUPLICATE', 'Duplicate picture event ' + id + '.', 'splices', line);
    seen.add(id);
    const [sourceIn, sourceOut, start, end] = fields.slice(4).map(t => decode(t, mode, line));
    if (sourceIn >= sourceOut || start >= end) {
      refuse('RANGE', 'Expected a positive same-day span at event ' + id + '.', 'splices', line);
    }
    if (sourceOut - sourceIn !== end - start) {
      findings.push(find('DURATION', 'Source and record frame counts differ at ' + id + '.',
        'splices', line));
    }
    const prev = edits.at(-1);
    if (prev && prev.end !== start) {
      const gap = start - prev.end;
      const label = gap > 0 ? 'GAP' : 'OVERLAP';
      findings.push({ ...find(label, 'Record ' + label.toLowerCase() + ' before ' + id + '.',
        'splices', line), frames: Math.abs(gap) });
    }
    edits.push({ id, start, end, label, endLabel });
  }
  return { mode, edits, findings };
}

function sound(text, mode, edits) {
  const [header, ...rows] = lines(text, 'handoff');
  const parts = header?.value.split(/[ \t]+/) ?? [];
  if (parts.length !== 5 || parts.slice(0, 4).join(' ') !== 'CUT-WITNESS 1 30000/1001 48000') {
    refuse('CLOCK', 'Expected marker v1, picture 30000/1001 and sound 48000 Hz.', 'handoff',
      header?.line);
  }
  const zero = decode(parts[4], mode, header.line, 'handoff');
  if (zero !== edits[0].start) {
    refuse('ORIGIN', 'Sample zero must be anchored to the first record in.', 'handoff', header.line);
  }
  if (rows.length !== edits.length + 1) {
    refuse('COUNT', 'Supply one marker per edit and a final END marker.', 'handoff');
  }
  const samples = [];
  for (const [i, { value, line }] of rows.entries()) {
    const cells = value.split(/[ \t]+/);
    if (cells.length !== 2 || cells[0] !== (edits[i]?.id ?? 'END')) {
      refuse('IDENTITY', 'Marker ids must follow picture order, then END.', 'handoff', line);
    }
    const sample = Number(cells[1]);
    if (!/^(0|[1-9][0-9]*)$/.test(cells[1]) || !Number.isSafeInteger(sample)) {
      refuse('SAMPLE', 'Use an exact nonnegative integer sample index.', 'handoff', line);
    }
    if (i === 0 ? sample !== 0 : sample <= samples[i - 1]) {
      refuse('ORDER', 'Markers must start at zero and increase strictly.', 'handoff', line);
    }
    samples.push(sample);
  }
  return samples;
}

export function audit(edl, markers) {
  const rules = ['labels', 'splices'];
  let mode = null;
  let origin = null;
  try {
    const parsed = picture(edl);
    const { edits, findings } = parsed;
    mode = parsed.mode;
    origin = edits[0].label;
    if (findings.length) {
      return { decision: 'REVIEW_PICTURE', mode, origin, frames: null, boundaries: [], rules, findings };
    }
    rules.push('handoff');
    const observed = sound(markers, mode, edits);
    rules.push('phase');
    const boundaries = observed.map((sample, i) => {
      const frame = (edits[i]?.start ?? edits.at(-1).end) - edits[0].start;
      const label = edits[i]?.label ?? edits.at(-1).endLabel;
      const expected = sampleBoundary(frame);
      const delta = sample - expected;
      if (delta !== 0) {
        const amount = Math.abs(delta);
        findings.push({
          ...find('SAMPLE_OFFSET', label + ' is ' + amount + ' sample' + (amount === 1 ? '' : 's') +
            (delta > 0 ? ' late.' : ' early.'), 'phase'), frame, delta
        });
      }
      return {
        label, frame, expected, observed: sample, delta,
        after: edits[i - 1]?.id ?? null, before: edits[i]?.id ?? null
      };
    });
    return { decision: findings.length ? 'REVIEW_AUDIO' : 'ALIGNED', mode, origin,
      frames: boundaries.at(-1).frame, boundaries, rules, findings };
  } catch (error) {
    if (!(error instanceof Unsupported)) throw error;
    return { decision: 'UNSUPPORTED', mode, origin, frames: null, boundaries: [], rules,
      findings: [error.finding] };
  }
}
