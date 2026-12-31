// The public queries are fixed. An editor's EDL never becomes a search term.
export const catalog = Object.freeze({
  labels: { title: 'Drop-frame numbering', query: 'drop frame numbering minute transitions' },
  splices: { title: 'Exclusive out points', query: 'picture splices exclusive points' },
  phase: { title: 'Shared sample boundaries', query: 'rounding phase shared audio boundaries' },
  handoff: { title: 'Marker identity', query: 'handoff identity clock origin' },
  wave: { title: 'WAVE cue positions', query: 'cue labels interleaved PCM sample frames' }
});
export const keys = Object.keys(catalog);
