# Cut Witness

**A WAV can pass a duration check and a PCM byte comparison while one cut marker is wrong.** Open [index.html](index.html) locally, select **Hidden slip** and inspect cut 003. The fixture differs from **Aligned** by one byte in a WAVE cue. Both contain the same 128,128 stereo sample frames of silence.

| Record label | Relative frame | Expected | Observed | Difference |
| --- | ---: | ---: | ---: | ---: |
| 00:01:00;02 | 16 | 25,626 | 25,626 | 0 |
| 00:01:00;18 | 32 | 51,251 | 51,252 | +1 sample |
| 00:01:02;06 | 80 | 128,128 | 128,128 | 0 |

At 48 kHz the misplaced marker is 20.83 µs late. A handoff engineer can ask for a corrected cue sheet without touching the mix. This checks marker positions only. It cannot tell you whether a take is right, a cut sounds good or a performance is in sync.

## Reproduce the discrepancy

Use Node.js 22.14+ or 24. The viewer, CLI audit and fixture generator work offline without installing dependencies. Run from the project root. Use a new directory name for each fixture export.

```sh
node bin/audit.mjs fixtures/bridge.edl fixtures/aligned.markers
node bin/fixtures.mjs masters
node bin/audit.mjs fixtures/bridge.edl masters/hidden.wav --zero "00:00:59;14"
```

The first audit exits 0. The second intentionally exits 1 with `REVIEW_AUDIO` and one `SAMPLE_OFFSET` at frame 32. The JSON reports both neighboring event IDs. Try `masters/accumulated.wav` to see a two-sample overrun when each shot is rounded separately. For the compact text equivalent, pass `fixtures/hidden.markers` without `--zero`.

| Exit | Meaning |
| --- | --- |
| 0 | `ALIGNED` under the declared clocks and origin |
| 1 | `REVIEW_PICTURE` for inconsistent picture spans, or `REVIEW_AUDIO` for misplaced sound markers |
| 2 | `UNSUPPORTED` input, unreadable file, usage error or unavailable proof |

## Replay the Knolo lookups

The [five short rules](rules/) are reusable as a local Knolo image. They cover timecode labels, splice continuity, event identity, WAVE cue locations and sample phase. See [the actual verify and cite outputs](pack/results.json) and [the pin](pack/pin.json).

```text
sha256     cd80ba9a89806ac657478ed7dc81cc520ac2341d7b1f538de903600bece09f42
stateRoot  sha256-876db5262cc05cdb2aa7a6c9f23f3248f3efa676234113b38afdc871ef5d8bd7
```

Install the pinned published packages once with pnpm. The remaining steps are local.

```sh
pnpm install --frozen-lockfile --ignore-scripts
node --test
node bin/verify.mjs --live
node node_modules/@knolo/cli/bin/knolo.mjs receipt verify pack/phase.receipt.json --pack pack/files.v5
node node_modules/@knolo/cli/bin/knolo.mjs receipt cite pack/phase.receipt.json --pack pack/files.v5
node bin/audit.mjs fixtures/bridge.edl fixtures/aligned.markers --explain
```

- `verify.mjs` rebuilds the image from five allowlisted files, checks the pin and policy, replays all five receipts, and compares their CLI outputs. `--live` starts a new local MCP reader, verifies the mount, searches, retrieves each rule, exports fresh receipts and checks them. Fresh IDs and timestamps can change. The retrieved objects must match.
- `--explain` adds the verified rule excerpts to the audit. A valid receipt for the wrong question must fail the binding check. Separate tests check the edit math, the one-byte example, invalid inputs and the generated viewer. A receipt proves the recorded lookup against a pack. It cannot establish the truth of a rule or authenticate a mix.
- `node bin/record.mjs fresh-pack` records a new pack and receipts. `node bin/demo.mjs preview.html` rebuilds the viewer from the committed receipts. Both require fresh destinations.
- The pack contains only original rules. Searches use fixed public phrases. Inputs stay outside the pack and query log. Reports include timecodes, event IDs and sample positions, so review them before sharing. Local proof runs leave working files under `.cut-witness/`.

## Input contract

See [bridge.edl](fixtures/bridge.edl) and [aligned.markers](fixtures/aligned.markers). This is a small interchange profile for a 30000/1001 timeline and 48 kHz audio.

- Picture uses an optional `TITLE:` then `FCM: DROP FRAME` or `FCM: NON-DROP FRAME`. Each event has a unique three-digit ID, a short reel token, `V C` and four timecodes (source in/out, record in/out). Use `HH:MM:SS;FF` for DF and `HH:MM:SS:FF` for NDF. Out points are exclusive. Use same-day, straight cuts only. Resolve gaps and overlaps before checking sound.
- Sound starts at the first record in. For text, specify `CUT-WITNESS 1 30000/1001 48000` followed by that timecode on the header line. Give one `ID sample` per event in timeline order, starting at zero. Finish with `END sample_count`. Text files are UTF-8 up to 1 MiB each.
- For RIFF/WAVE, supply the agreed timecode at sample zero. Use one flat `data` chunk of mono or stereo 16/24/32-bit integer PCM up to 256 MiB per file. Give each cue a matching three-digit `LIST/adtl/labl`. Cue IDs are join keys, independent of table order. Offsets count interleaved sample frames. The data length determines the exclusive end. Playlists, loops, compressed or ambiguous masters require another export.
- At relative picture frame `n` the shared boundary is `floor((8008 × n + 2) / 5)`. This contract rounds from one common zero. A different origin, phase or rate needs a different contract.

Format references include [SMPTE ST 12-1](https://pub.smpte.org/latest/st12-1/st0012-1-2014.pdf#page=10) and the [IBM/Microsoft RIFF specification](https://www.mmsp.ece.mcgill.ca/Documents/AudioFormats/WAVE/Docs/riffmci.pdf#page=61). The explicit origin and acceptance rules above are project choices. The proof workflow follows Knolo's [pack sharing](https://github.com/HiveForensics-AI/knolo-core/blob/main/docs/guides/pack-share-mount.md) and [receipt bundle](https://github.com/HiveForensics-AI/knolo-core/blob/main/docs/guides/receipt-bundle.md) guides.

## License and provenance

[Apache-2.0](LICENSE) for the project, rule text and synthetic examples. OpenAI Codex generated the implementation, examples, tests and documentation and ran the checks. No production media, private transcripts or user workspaces are in the image. Knolo packages remain separate dependencies.
