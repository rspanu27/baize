# @baize/vision

Turns one photo of a table into a `Layout` of balls, and a clip of a shot into the balls' tracks
and the shot the physics fits best, entirely in the browser.

Rules of this package (enforced by lint, see `test/lint-guard.test.ts`):

- A photo is pixels in memory, passed in by the caller. Nothing here reads files, talks to the
  network, or stores anything: no `fetch`, no `XMLHttpRequest`, no `WebSocket`, no storage.
- The only packages it may import are `@baize/tables` and, for the shot in a clip, `@baize/physics`.

Units: image points are pixels, `u` to the right and `v` down from the top-left corner of the
photo. Table points are metres in the table's own coordinates (see `@baize/tables`): origin at
the baulk/head-end left corner of the playing area, `x` across, `y` along, `z` up from the cloth.

## Evaluation

`scorePhoto` and `summarise` (in `src/evaluate.ts`) turn found balls and true balls into the
figures the targets are stated in: share of balls found, share named, position error as a
share of the table length (median and 95th percentile), and false balls per photo.

`test/evaluation.test.ts` runs them on a fixed set of synthetic photos as part of the test
suite. Set `BAIZE_EVAL_REPORT=<file>` to have the figures written to a file.

### Labels for real photos

Real photos are not in this repository. When the project has them, each photo gets a label
file beside it with the same name and `.json`:

```json
{
  "schema": 1,
  "photo": "IMG_0123.jpg",
  "table": "pool-9@1",
  "ballSet": "pool-57@1",
  "balls": [
    { "kind": "cue", "x": 0.635, "y": 0.635 },
    { "kind": "8", "x": 0.635, "y": 1.905 }
  ],
  "corners": [
    [412, 2210],
    [3310, 2105],
    [2650, 640],
    [1180, 655]
  ],
  "notes": "evening, lamps on, taken from the baulk-left corner"
}
```

- `table` is a preset id, or the custom table's fields as the editor stores them.
- `balls` are the true positions in table coordinates, metres (see the units above). The
  cheapest way to know them is to put balls on spots and racks, or to measure from two
  cushions with a tape.
- `corners` is optional: the four corners of the playing area in photo pixels, in the order
  baulk left, baulk right, top right, top left. With it the ball finder can be scored apart
  from the table finder.

Running the evaluation on real photos needs a JPEG decoder for Node, which this package does
not have (it has no dependencies beyond `@baize/tables`); that runner is part of stage B.

### Real pictures with marked sights

`test/realSet.test.ts` measures the import on pictures of pool tables in which the balls
and the sights (diamonds) are marked in YOLO format, such as the public pix2pockets set
(see `docs/DATASETS.md`). The pictures are never put in the repository. The true camera,
and with it the true place of every ball, is worked out from the sights (`test/sights.ts`).

1. Decode the pictures once, to a folder outside the repository (this uses the browser
   installed for the end-to-end tests, so no image decoder is needed):

   ```
   node apps/web/scripts/decode-photos.mjs <folder of pictures> <folder for pixels>
   ```

2. Run the measurement:

   ```
   BAIZE_REAL_LABELS=<folder of label files> BAIZE_REAL_PIXELS=<folder for pixels> \
   BAIZE_EVAL_REPORT=<report file> pnpm --filter @baize/vision exec vitest run test/realSet.test.ts
   ```

Without those variables the test is skipped, so `pnpm check` and CI do not need the
pictures.

### Rendered pictures

`test/renderedSet.test.ts` measures the table finder alone on the pictures rendered for training
the ball detector (`scripts/synth`), whose corners are known exactly. Decode the pictures as
above, then:

```
BAIZE_RENDERED_LABELS=<folder of the renderer's .json files> BAIZE_RENDERED_PIXELS=<folder for pixels> \
BAIZE_EVAL_REPORT=<report file> pnpm --filter @baize/vision exec vitest run test/renderedSet.test.ts
```

`BAIZE_RENDERED_FROM` and `BAIZE_RENDERED_TO` limit it to a range of picture numbers. Numbers 0
to 299 were used to set the finder's thresholds; judge a change on others.

## Naming the balls

`src/balls/namer.ts` prepares the input of the trained namer (`BAIZE_NAMER_MODEL` in
`test/realSet.test.ts`) and makes names of its output. Its training pictures are cut by
`scripts/synth/namer_crops.py`; when that changes, write the fixture again
(`--golden packages/vision/test/fixtures/namer-input-golden.json`, then Prettier) so that both cut
alike.

## Finding the table

`src/table/findTable.ts` describes the steps. In short: likely cloth colours
(`clothModel.ts`), the area of each around the middle of the photo, its straight edges
(`outlineLines.ts`), the four of them that look most like a table (`chooseQuad.ts`), and each
side moved to where the cloth ends at the rail (`railEdges.ts`). Results and known limits are in
`docs/DATASETS.md` (2026-12-23 and 2026-12-24).

### Clips

`test/clipSet.ts` draws clips with a known truth: clip `n` is always the same one, with its own
table, cloth, light, camera, hand movement, cue and shot. Drawing takes from ten seconds to
several minutes a clip, so the measurement runs only when asked:

```
BAIZE_CLIP_SET=200-247 BAIZE_EVAL_REPORT=clips.txt pnpm --filter @baize/vision test clipSet
```

Clips 0 to 47, 100 to 147 and 200 to 247 were looked at while the tracker was written. Measure on
others, and use new numbers after a change that was tuned on these; 300 to 323 were measured for each
version of task 7.14, but not looked at. The clips are simpler than real ones (one colour of light, no
players, no spectators), so the figures are the best case.
