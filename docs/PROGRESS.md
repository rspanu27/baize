# Baize progress log

One short entry at the end of each phase, newest first.

## 2026-11-12: Phase 1, physics core v1

**What exists**

- `@baize/physics`: event-based simulator with zero runtime dependencies. `simulate`, `sampleAt`, `kineticEnergy`, `prepareTable`, `buildTableGeometry`, `strike`. Sliding, rolling and spinning motion; frictionless ball-ball collisions with restitution and unequal balls; a cushion model with spin and nose height; real pocket jaws; level-cue strike with follow, draw and side.
- `@baize/tables`: 11 table presets, 5 ball sets, 7 cloth colours, 3 cloth speeds, custom-table validation with plain-word messages, markings and spots, racks, layout sanitising.
- Tests: 293 in physics, 162 in tables. `pnpm check` is green locally.

**Evidence**

- Verification (SPEC 5.8) on the smallest and largest presets, a rounded-jaw pool preset, custom-built tables and random tables: stop shot exact; 90 degree rule to 1e-9; 30 degree rule matches the analytic 33.7 degrees on a half-ball hit; roll transition time, place and speed to 1e-12; cloth ordering; mirror symmetry.
- Properties (SPEC 5.7): 12,000 random scenes terminate, are bit-identical on a second run, never gain energy, never overlap, never put a ball behind a cushion, and conserve momentum in ordinary collisions.
- Every rack of every preset is broken on three cloths with all invariants checked.
- Speed: 9-ball break 0.6 ms, snooker break-off 0.8 ms, hard snooker pack split 1.0 ms (medians in Node; the limit is 50 ms).

**What testing found and changed**

- Touching balls needed a real solver. Profiling and soak runs found three ways for balls in contact to trade thousands of microscopic collisions (a struck pack, a ball grazing a cushion, a row of balls frozen to a rail). Slow contacts are now solved per touching cluster, and balls below 1 cm/s after a collision are stopped.
- The independent review found one crash (a ball in a pressing contact reaching a pocket) and six should-fix items, all fixed: the pocket drop circle is now measured from the pocket origin, validation uses the real jaw cut-backs, balls over a pocket are rejected or moved out, racks that do not fit are refused.

**Honest limits**

- The cushion model matches pooltool's Han 2005 implementation to rounding error (checked 2026-11-12 on 1,080 impacts). It has not been checked against Han's paper, which is paywalled. Against pooltool's more detailed Mathavan model it is typically within 2.4 % in rebound speed and 2.6 degrees in direction, and up to about 10 degrees off in the worst cases with the default cushion values; see the decisions log.
- No published figures exist for pocket jaw shape, slate cut, or cushion bounce and grip on any preset; those are modelling choices. Snooker 6 ft, bar-box and blackball pocket openings are assumptions. Details and open questions: `docs/research/table-presets.md`.
- Rack arrangements and the masses of the smaller ball sets were not checked against sources (web access was rate-limited) and are marked `UNVERIFIED` in the code.
- Simultaneous multi-ball contacts are resolved in a fixed order; results near pocket jaws are approximate; there is no throw, squirt, swerve or nap yet (Phase 3).
- CI has not run: GitHub Actions is unavailable on the account until the student benefits return. The gate is local `pnpm check`.

## 2026-11-11: Phase 0, local parts complete

- Monorepo scaffolded: `packages/physics`, `packages/tables`, `apps/web` (Vite + React placeholder). TypeScript 7 strict, Vitest 5, pnpm 11, Node 24.
- ESLint + Prettier in place. Physics purity rules (relative imports only; no randomness, clocks, `Math` transcendentals or `**`) are enforced by lint and proven by `packages/physics/test/lint-guard.test.ts`.
- `pnpm check` (typecheck, lint, test) and `pnpm --filter web build` pass locally.
- CI workflow committed and pushed, but **not green**: GitHub fails every run at startup with zero jobs, including a one-line test workflow on a throwaway branch (since deleted). The cause is outside the repo; the project owner needs to check Actions billing and spending limits for the private repo.
- Cloudflare Pages: [DEPLOY.md](DEPLOY.md) written; the dashboard connection is the project owner's step.
- Notes: typescript-eslint 8 does not support TypeScript 7 yet, so linting is not type-aware. Vitest 5 benchmarks use the `test(..., ({ bench }) => ...)` form.
- Phase 0 is not closed until CI is green and the placeholder page is live.

## 2026-11-11: kickoff

- Kickoff interview held; every open decision in SPEC section 10 (now section 12) is settled and recorded in the decisions log in [ARCHITECTURE.md](ARCHITECTURE.md).
- Architecture written. Phases 0 to 2 broken into tasks in [TASKS.md](TASKS.md).
- No code yet.

## Phase 2: editor MVP (finished 2026-11-13)

Done: every task 2.1 to 2.18. The editor at the site root sets up any preset or custom table, places and drags balls, racks, aims (drag on the cloth or the handle, to any angle), sets tip and speed, draws the simulated paths, plays the shot back, continues from the result, measures distances, shows the cut angle, exports PNG and SVG, and shares the whole diagram in a link.

Checks: `pnpm check` (tables 162, physics 297, web 423 tests) and the Playwright smoke test (`pnpm --filter web test:e2e`: custom table, rack, aim, measure, play, export, share, reopen identical; phone layout).

Found on first use by the project owner and fixed: the table replaced by a huge black and white shape at some aim angles in Chrome (paths are now polylines, labels use normal font sizes; confirmed gone), aim drags getting stuck, the table scrolling out of view, and no visible way to play a shot.

Independent review (2.18): no blockers and no hard-rule violations. Fixed from it: playback returning after undo and redo; Copy link adding an empty undo step because documents were compared with field order; the table hiding its balls from screen readers (`role="img"`); no keyboard control for the tip position; exported labels losing their outline; stuck ball drags; aim slider values out of range; the aim handle drawn off a smaller table.

Known gaps carried forward:
- Clicking an object ball does not aim at it directly (select it, then "Aim at the selected ball").
- Two quick link changes in the address bar can resolve out of order; the older one may win.
- CI has not run: GitHub Actions is unavailable on the account for now. The local checks above are the gate.
- The playground page (`?playground`) still draws paths as curves.
- Physics v1 limits are unchanged: no throw, squirt, swerve or nap; cushion model as measured in Phase 1.

## Phase 3: physics v2 (finished 2026-11-13)

Done: tasks 3.1 to 3.9 and 3.11. Task 3.10 (swerve) is skipped: the spec marks it optional and it needs cue elevation, which the editor has no control for and the engine rejects.

What the editor now models:
- **Throw:** friction between balls, stronger at low rubbing speed, with spin transfer.
- **Squirt:** with side, the cue ball leaves off the aim line. The ghost ball, cut angle and distance follow the real line; the dashed aim line stays where the cue points.
- **Cushions:** the Mathavan (2010) model, integrated through the impact. Against pooltool's implementation on 1,080 impacts: velocity within 0.06 % of the incoming speed at the median, 1.4 % at worst.
- **Nap:** a constant push along the nap on rolling balls, followed in constant-acceleration pieces; within 1 % of the nap's effect against a fine integration of the exact equation.
- **Debug panel ("Physics numbers"):** eight values can be changed live. They are never saved in the link.

The version 2 models are opt-in in the engine, so no version 1 test or golden snapshot changed.

Checks: `pnpm check` (tables 166, physics 401, web 453 tests), the Playwright smoke test, and a 6,000-run soak of the random-scene tests with all the new models.

Engine bugs found by random runs and by the review, all fixed with regression tests:
- A slow touch on a ball spinning on the spot wound its spin back up (energy rose).
- A spinning ball squeezed between a rail and another ball sank into the rail 0.1 micrometres per cycle.
- A hold on a rail outlasted the rail: a ball could cross a pocket mouth in a straight line.
- On a napped cloth a ball rolling along a rail broke into hundreds of microscopic slides.

Independent review (3.11): no blockers and no hard-rule violations. Besides the two rail findings above, fixed from it: balls starting on a rail were not held; the shot panel read the tuning store during render; the nap limit was written twice; `strike` checked the cue end mass only on shots with side; one unchecked value lacked its UNVERIFIED mark.

Known gaps carried forward:
- Three numbers are estimates with no measured source, marked UNVERIFIED in `packages/tables`: the cue end-mass ratio (squirt size), the nap push, and the slow/fast sliding friction offsets. The ball-ball friction fit was read from pooltool, not from the original proof.
- Not modelled: swerve (added on 2026-12-24), and the effect of side spin on a napped cloth.
- The playground page (`?playground`) still uses the version 1 models.
- Results near pocket jaws remain approximate, as before.
- CI still has not run; the local checks are the gate.

## Phase 4: playback and polish (finished 2026-11-13)

Done: tasks 4.1 to 4.5 and 4.7. Task 4.6 (saving the animation as a video) is skipped: it is a stretch item and would work in some browsers only.

What is new:
- **Look:** three themes (table colours, print on white, dark), solid, dashed or dotted paths in three weights, numbers on balls on or off, and a caption under the table. Exports carry all of it.
- **Drills:** nine drills (four snooker, four pool, one blackball) in `packages/tables`, placed from the table's spots and size; the editor offers the ones that fit and loads one as a single undo step.
- **Playback:** tenth speed, repeat, and the space bar to play and pause.
- **Link format:** `schemaVersion` 2 for the new style fields. Version 1 links open as the same diagram (a recorded one is a test fixture).

Checks: `pnpm check` (tables 216, physics 401, web 522 tests) and three Playwright tests (the acceptance flow, the Look panel with a saved SVG, the phone layout).

Independent review (4.7): no blockers and no hard-rule violations. Fixed from it: a link could carry a caption with characters that broke the exported file; the stop-shot ladder's description did not match how it can be played; turning ball numbers off also hid the marks on uncertain balls; every caption key press re-ran the physics and a theme change stopped playback; drill descriptions named a corner by a screen position that the editor draws elsewhere; missing tests for loading a drill and for the saved picture. Smaller ones: the caption counter and limit now count the same way, a trailing space is dropped when the box is left, and the three-quarter-ball drill is right for a cue ball of a different size.

Known gaps carried forward:
- Drill spacings are this project's own layout of the common drills; no coaching text was consulted.
- In the print and dark themes some ball paths share a colour (for example yellow, orange and pink are the same grey in print).
- Dashed and dotted paths do not show where a ball slides and where it rolls.
- The repeat hold and the print-theme export were checked by tests and one look in the browser, not on a phone.
- No video export. CI still has not run; the local checks are the gate.

## Phase 5, stage A: photo import without a trained model (finished 2026-11-15)

Done: tasks 5.1 to 5.9 and the stage A review. Task 5.11 (measurement on real photos) has started on a public set; the project's own photos (5.10) and stage B (5.12 to 5.14) are still to come.

What is new:
- **Import from photo** in the editor: the photo is read in the page, the table and balls are found, and a review screen lets the person move corners, turn the table round, rename, add and remove balls before the layout is loaded as one undo step. The photo never leaves the device.
- **Table finder** from the cloth colour, for any cloth; one corner may be out of frame (the owner's decision, 2026-11-15). **Ball finder** from what is on the cloth and not cloth, sized and placed through the recovered camera, with corners at cushion-nose height.
- **Analysis in a worker**, so the page stays responsive.
- **Measurement on real pictures:** 231 pictures of the public pix2pockets set, with the true positions worked out from the table's sights (`docs/DATASETS.md`), and a script for speed.

Figures. Real pictures, corners given: 90.2 % of balls found, 83.5 % named to the group (cue, black, solid, striped), position error median 0.16 % and 95th percentile 0.87 % of the table length, 0.49 false balls per picture. Nothing given: the table is found right in 78 % of pictures (probably about 83 %: some of the misses are errors of the truth on bar tables). Synthetic photos: 94.8 % found, 99.4 % named, no false balls. Speed for a 12-megapixel photo: 0.74 s, 2.6 s and 4.1 s with the CPU slowed 1x, 4x and 6x, against an 8 s limit.

Checks: `pnpm check` (tables 220, physics 401, vision 120, web 554 tests) and seven Playwright tests; CI runs on every push since 2026-11-14.

Independent review (stage A): two correctness bugs and some gaps, all closed. A corner dragged inwards, or three corners in a line, had been accepted with a meaningless camera; now refused. The ball finder had worked one step coarser than intended; fixed and re-measured (balls found and named both up on real pictures). Also: the upload guard is tighter (only short script fetches from the site after a photo is chosen, and no sizeable WebSocket messages); the pixels are handed to the worker instead of copied; a failed re-run is shown and blocks confirming; tests for the worker messages, the dark-ball pass and the review status; two more lint bans in `packages/vision`.

Later the same day, balls were placed through the corners' own perspective instead of the recovered camera alone: on real pictures with nothing given, 92.6 % of balls found, 0.37 false balls per picture and a median error of 0.22 %, with the table found right in 81 % (see `docs/DATASETS.md`).

Known gaps carried forward:
- Targets not met on real pictures: 95 % of balls found (92.5 % with corners given, 94.2 % unaided where the table is found right) and the table found unaided in 90 % of photos (81 %). Naming reached 90 % on the same pictures after the black ball was treated by how it is seen, but that was measured on the pictures it was tuned on. Racks are found poorly; tables whose surroundings share the cloth's colour, or that are not in the middle of the picture, are often not found.
- Measured on broadcast pictures and one real phone photo only; no real-phone timing. The project's own photos are needed.
- With corners found automatically, the user's photo shows two doubled balls; placing the corners by hand avoids them. The dark-ball pass can add a false ball on a red cloth.
- `CUSHION_TOP_DEPTH_M` is one constant, not a table field, and is a seen value; balls are placed through a camera that cannot match four imperfect corners exactly.
- Unverified numbers remain in `packages/tables` (marked).

## Phase 6: position-play planner (finished 2026-11-19)

Done: tasks 6.1 to 6.12. The vision's planner (SPEC section 1) became SPEC section 10 and this phase, with the video overlays as Phase 7.

What is new:
- **`@baize/planner`**, a package that depends only on the physics and tables and follows the physics' determinism rules. Given a layout it plans a route a few shots deep: which ball, which pocket, how hard, with what tip, and where the cue ball should stop. Games: snooker break-building, 9-ball, 8-ball and blackball, straight pool, with the basic fouls and snooker respotting.
- **Shots are played through the editor's own physics** (a shot runner built by the editor), so throw, squirt, the cushion model and nap are all allowed for, and a planned shot is exactly what the editor draws.
- **Pot chances** come from the window of aims that still pot, searched with the simulator, against a player level's aim and speed error. Against replays of the same shots with the player's errors, predicted and observed rates agree to a mean of 0.005 to 0.034 per bin across four tables, levels and spins (target 0.10). The player levels are estimates (UNVERIFIED).
- **Safeties** when the best pot is under 40 %: legal shots ranked by what they leave the opponent.
- **In the editor**: a Plan panel (game, ball on, level, depth), Find a route in a worker with the best route shown as it improves, the route drawn on the table, "Use this shot" and "Next shot", safeties, and "Rate my shot" for a hand-set shot.

Speed (production build, Chromium, desktop): first route in 0.24 to 0.37 s; a 3-shot route in 1.2 s for a 9-ball ending and 2.2 to 2.9 s for a full snooker table; the page never blocked by a long task.

Checks: `pnpm check` (tables 220, physics 402, vision 124, planner 124, web 607 tests) and eight Playwright tests, including the planner's (a route found, its first shot used and played, the planned ball potted).

Independent review (6.12): no hard-rule violations; fixed from it: the easiest pots got a chance of 0 (the window search started past its own limit); a shot used during a search could be followed by a step from a later route; "Next shot" could add duplicate balls when the editor's result differed at all; the 8 and the black counted the opponent's balls; the faster speed node was clamped back to the planned speed at the speed limit; settings and debug-panel changes did not drop a route; the planner could take an object ball as the cue ball; a rating took an opponent's ball as the pot; the search did not pause between pots for a page fallback. After the fixes, a two-ball 9-ball ending was planned as one shot (a short route's score ended in an optimistic estimate); routes are now compared only where the search really ended.

Known gaps carried forward:
- Player levels and the geometric window scale are estimates or measured on this project's own simulator, not on real players.
- Not planned: kicks, combinations, plants; ball in hand, push-outs, free balls; the opponent's reply beyond their next pot.
- On the main-thread fallback (no worker) the page is blocked for up to one pot's simulations at a time; the 100 ms target holds with the worker.
- Slow phones are not measured (Chromium's CPU slow-down does not reach the worker).

## Phase 8: interface and table graphics (finished 2026-11-28)

Done: tasks 8.1 to 8.4, asked for by the owner. Spec: docs/DESIGN.md; tokens in `apps/web/src/tokens.css`.

What is new:
- **One design system**: a near-black, almost neutral shell, so the cloth is the only saturated area; one accent (cue-chalk blue) for primary actions, selection, focus and the active tab; the Geist font with mono tabular figures for readouts; Lucide icons. Text is at least 4.5:1 on every surface, control borders at least 3:1.
- **Shell**: a top bar (brand mark, Undo and Redo, playback, Share), and the side panel in six ARIA tabs (Balls, Shot, Plan, Table, Import, Export) remembered per browser. One button system, segmented controls in place of short selects, and a phone layout with the table on top and the tabs below. The photo review and video screen use the same tokens.
- **Table drawing** in the "table" theme: wood rails with grain and a bevel, cushions shaded along their normals, a lamp-lit cloth derived from any cloth colour, deep pockets with the rail cut away behind them, pearl diamonds, and shaded balls with contact shadows. It is built with SVG gradients only, with no filters, so dragging stays smooth. Print and dark exports are unchanged. Every exported SVG gets ids of its own.

Checks: `pnpm check` (tables 220, physics 402, planner 124, vision 150, web 839 tests), the build and its licence check, and 26 Playwright tests, including no sideways scroll or overlap at 1440, 1024, 768 and 390 px and 44 px targets in every tab on a touch phone.

Independent review (8.4): one high finding (two "nothing is sent" e2e tests could catch the new font download), two medium (secondary control borders under 3:1; exported SVGs from different diagrams shared gradient ids), and six low (share status not announced, touch check covering one tab, measuring left on in a hidden tab, a connected Undo test lost, motion under reduced motion, dead CSS). All are fixed.

Known gaps: a faint band can show around the lamp's centre, because Chrome does not dither gradients. The video overlays (canvas) keep the flat table look.

## Phase 5, stage B: the trained detector in the browser (tasks 5.12 to 5.14, finished 2026-12-17)

Done: 5.12 (training, docs/DATASETS.md), 5.13 (the model in the browser) and 5.14 (independent
review). The review ran three times: once over 5.12 and 5.13 (no high, 4 medium, 9 low), then
over each round of fixes, until every finding was fixed or recorded as a decision. Besides the
fixes below: each model run must finish within 30 s, after which that photo's review uses the
hand-written finder; runs are queued one at a time; ONNX Runtime's own third-party notices are
served with the site; the photo import's lint bans every way found to send data out.
Photo import finds the balls with the trained ball detector (YOLOX-Nano v2, task 5.12), run with
ONNX Runtime Web 1.31.1 in the analysis worker, on the CPU in WebAssembly by default (WebGPU
only when asked for with `?detector=webgpu`, see below). The hand-written finder stays as the
fallback when the model cannot be loaded within 12 s or cannot run; the review dialog records
which one ran. `packages/vision` prepares the model's input exactly as the training pictures
were made (checked against the training code by a golden fixture) and reads its output, but
still never reaches the network; only `apps/web/src/photo/detector.ts` may import ONNX Runtime
or fetch in the photo import, and it fetches the model and the runtime's WebAssembly from the
site itself. The video screen's first-frame calibration uses the same worker, so it gets the
detector too.

Figures (pix2pockets, 231 pictures, corners given; docs/DATASETS.md): balls found 92.5 % to
97.5 %, named 90.4 % to 90.6 %, position error median 0.17 % to 0.09 % and 95th percentile
0.89 % to 0.37 % of the table length, false balls 0.34 to 0.02 per picture. Optimistic:
pix2pockets was in the training set. On held-out rendered pictures: pool 96.3 %, blackball
92.7 %, snooker 93.7 % found. No real snooker picture has been measured.

Speed (`apps/web/scripts/measure-photo-speed.mjs`, production build, Chromium, the project's
laptop, a 12-megapixel synthetic photo, median of 3 from choosing the file to the review shown,
model and runtime loaded from the local server each time, not over a network):

| Path | Session | CPU slowed 1x | 4x | 6x | Target |
| --- | --- | --- | --- | --- | --- |
| WASM (headless) | first | 1.41 s | 1.73 s | 1.93 s | 8 s |
| WASM (headless) | review fixes | 2.46 s | 3.14 s | 3.61 s | 8 s |
| WebGPU (JSPI, in a window) | first | 1.94 to 3.03 s (two runs) | 2.19 to 2.31 s | 2.42 to 2.52 s | 3 s |
| WebGPU (JSPI, in a window) | review fixes | 1.93 s | 2.18 s | 2.37 s | 3 s |
| hand-written finder, for comparison | 2026-11-15 | 0.74 s | 2.6 s | 4.1 s | |

The two sessions are not comparable with each other: during the second the laptop ran the same
model on the same input in Node in about 690 ms, against 421 ms during the first. The fixes add
about 0.2 s (making the input in two steps, as in training: 0.25 s for a 12-megapixel crop in
Node). In the browser during the second session the stages were: table 0.17 to 0.18 s, waiting
for the model and runtime to load 0.7 to 0.84 s (only the table search overlaps it), the input
0.35 to 0.38 s, the model 0.72 to 0.74 s, placing and naming 0.08 s.

What this says about the targets:

- **WebGPU, 3 s:** at or slightly over the limit on this laptop (1.93 to 3.03 s across runs).
  WebGPU is used only in browsers with JSPI (Chrome); iPhones, Safari and Firefox take the
  WASM path.
- **WASM, 8 s:** not measured on a phone. Chromium's CPU slow-down does not reach the worker,
  so the 4x and 6x rows understate a slow phone. Scaling the first session's 1.41 s by the
  slow-down the hand-written finder showed when it ran on the page (5.5 times at 6x) gives about
  7.7 s; that is an extrapolation, and it leaves out the first download.
- **First use** downloads about 8 to 8.6 MB (the model, 4.1 MB, and the runtime's
  WebAssembly, 3.9 MB compressed, or 4.5 MB for WebGPU); later imports use the browser's cache.
  If it takes more than 12 s, that import uses the hand-written finder.
- **Default backend:** WASM. WebGPU was slower than WASM in the first session and faster in the
  second, so it has not been shown to be faster; WASM works in every browser and downloads less.
  To be decided again on a real phone.

Checks: `pnpm check`, the build and its licence check (also: ONNX Runtime's header and its
own third-party notices served, the notices' attributions, the served model, no file over
25 MiB), and the Playwright tests with `CI=1`, including that the photo import uses the
detector, works without the model, and sends nothing except same-origin GETs of its code, the
model and the runtime's WebAssembly by exact path.

Known gaps:
- Not measured on the project's own phone photos, nor on a real phone: the time criterion for
  phones is open.
- No real snooker or blackball picture has been measured; the snooker and blackball figures are
  from rendered pictures.
- Browsers with WebGPU but without JSPI (Safari, Firefox) use the CPU: ONNX Runtime's other
  WebGPU builds are over the host's 25 MiB file limit.
- If the analysis worker itself dies, the review says the photo could not be analysed: the page
  has handed the photo's pixels to the worker and keeps no copy.

## Phase 9: sharing, saving and more shots (finished 2026-12-22)

Done: tasks 9.1 to 9.6, chosen by the owner from a list of ideas.

What is new:
- **Link preview and app**: posted links can show a picture of the table; the editor installs as an app and opens with no network (a hand-written service worker, `apps/web/pwa/`).
- **My diagrams**: save by name on the device, reopen, rename, delete and replace with undo. The Import and Export tabs are now Open and Save.
- **First visit**: a card with an example shot and five tips, once per browser, never over a shared link.
- **Shot video**: the shot as an MP4 (or WebM) made in the browser, in real time, half or quarter speed, in the diagram's shape or 9:16, with the paths drawn as the balls move.
- **Planner**: one-cushion kicks and banks and two-ball combinations where no direct pot is good.

Checks: `pnpm check` (tables 257, physics 402, planner 170, vision 172, web 998 tests), the build and its check, and 48 Playwright tests, among them the built site with the network off and the saved videos read back.

Independent review (9.6): 9.1 to 9.4 had one high finding (an install during a deploy could store the page as a script and leave the editor blank), six medium and eleven low; a second pass found one medium and six low, a third two low. 9.5 had one high (the search stopped with an error when a ball came to rest in a pocket's mouth, an older defect) and six low; a second pass found one low. All are fixed. The review of 9.5 also met a stuck simulation (9.7): a ball in a slot of its own width between two still balls. It looked very rare (one in 126,529 crowded shots), but with balls frozen along a rail it was 3 % of random shots; it is fixed, also for a ball between a pocket jaw and a still ball, with every golden recording unchanged.

Known gaps:
- The preview picture needs `SITE_URL` in the host's build settings (docs/DEPLOY.md).
- Saving a video was tested in Chromium only; not in Safari or Firefox, nor on a phone.
- Saved diagrams live in one browser. Safari on iPhone may clear them after about a week without a visit unless the site is on the home screen.
- The planner counts only direct pots in the position a shot leaves, and favours a combination on the 9 when many balls are left (docs/ARCHITECTURE.md).

## Phase 10: a better planner (finished 2026-12-23)

Done: tasks 10.1 to 10.4, asked for by the owner.

What is new:
- **Choice of shot**: power, spin and a cue raised over a cushion or a ball now make a shot harder; a position is judged by the whole rest of the run; the best shots are tuned in small steps.
- **Power and spin**: every planned shot and safety shows its power, its spin in words and where to strike the cue ball. A rating of the user's own shot says when the cue cannot get that low.
- **A yardstick**: a simulated player who follows the advice (`packages/planner/test/playout.ts`). Better in eight-ball and snooker for a player with the errors we assume, the same in nine-ball, and no change for a player to whom every stroke is as easy; figures in `packages/planner/README.md`.

Independent review (10.4): one high finding (a ball just behind the cue ball ruled out every pot in that direction), five medium (safeties without the new errors, tuning that made shots worse, a claim that was too strong, weaker advice in some 6 ft snooker layouts, long steps) and seven low. All closed except the 6 ft snooker layouts, which were known issue K3 (closed since, see "Phase 10 again"). The fixes were checked by tests and by the measurement above, not by a second review.

Known gaps:
- The sizes of the stroke penalties and of the player levels are estimates; no real player has been measured.
- Planned shots are played with a level cue: a raised one costs accuracy, and its swerve is not planned with (the physics has it since 2026-12-24).

## Phase 5 again: finding the table (tasks 5.15 and 5.16, finished 2026-12-23)

Asked for by the owner. The photo import's table finder was measured on pictures taken like a phone
photo for the first time, turned out far weaker there than on broadcast frames, and was rewritten.
It still uses rules only; nothing more is downloaded.

What is new:
- The table is found in 93.9 % of the pix2pockets pictures (81.4 % before; the target is 90 %), in
  28 of 33 phone screenshots (8 before, judged by eye) and in 53 % of rendered pictures not used
  for tuning (18 % before).
- Wrong tables are rarer: 2 on pix2pockets (25 before), and 12 instead of 259 on 1,296 views of
  rooms without a table.
- Corners may lie up to 35 % outside the photo when part of every side is in view; the review
  screen makes room for them.

Independent review (5.16): no high finding, three medium (the shape was not checked again after the
sides were moved, long and short sides swapped from low viewpoints, the rule against weak outlines
had no test) and five low. All are fixed. While testing the fixes, a plain rug or sheet of paper
seen straight on still passed for a table; pockets are now looked for at the corners. The fixes were
checked by tests, each of which fails without its rule, and by measurement, not by a second review.

Checks: types, lint and format; tests (tables 257, physics 411, planner 196, vision 195, web 1003);
49 Playwright tests, among them one for a corner dragged while a run is waiting.

Known gaps:
- Grey or white cloth beside rails or a floor of the same grey, red cloth on reddish wood, and
  tables with a whole side out of view (docs/DATASETS.md).
- Not measured on the owner's own photos, nor timed on a phone.

## Phase 7 again: clips filmed by hand (task 7.13, finished 2026-12-24)

Asked for by the owner, whose own clip gave no shot at all: held in the hand, the cue and an arm over
the balls, a cue ball that mirrors the blue cloth, and a near corner far outside the picture.

What is new:
- The camera's movement is followed from the table's edges, frame by frame.
- Balls are matched to what is seen all together, by place and colour, through blur, shadows and
  things that cross them. A ball that is covered for long is given up and found again.
- A shot starts when the cue ball starts, and is kept when the clip ends before it does.
- The fit no longer settles on a wrong shot, and where it is still off, trails, ghost ball, slow
  motion and roles all follow the tracked balls.
- The owner's clip gives its one shot, from the strike to the last ball, the 7 potted.

Measured on drawn clips with a known truth (`packages/vision/test/clipSet.ts`). Clips 200 to 247
were not looked at while the tracker was written:

| 48 clips, 200 to 247 | Before | Now | Target |
| --- | --- | --- | --- |
| A moving ball within two radii | 49.9 % of frames | 95.2 % | 95 % |
| Exactly one shot found | 25 | 47 | |
| Start within 2 frames | | 47 | all |
| End within 0.5 s, where it can be told | | 20 of 20 | all |
| Speed within 10 % | 12 | 44 | all |

The two sets that were looked at stand at 93 and 89 %. The clips are simpler than real ones, so
these are best-case figures.

Independent review: two high findings (a ball found again could fly off with its old speed; a potted
ball's shot ended too late), five medium and six low. All are closed. Going through the rules without
a test, one did nothing on 144 clips and the owner's, and was removed; every other now has a short
clip that fails without it. The fixes were checked by tests and by measurement, not by a second
review.

Known gaps:
- One real clip only. Labelled clips from the owner's table are still wanted (task 7.11).
- Two balls in line with a low camera can still be swapped.
- Clips were not tried in Safari or Firefox, nor on a phone.

## Phases 3, 5, 9 and 10 again: swerve, tables, stuck balls, more shots (2026-12-24)

Tasks 3.10, 5.17, 9.8, 9.9 and 10.5 to 10.7, chosen by the owner from a list of what could be
improved without them.

What is new:
- **Swerve (3.10)**: the Shot tab has a cue angle of 0 to 30 degrees. With side it bends the cue
  ball's path; the direction it ends up in agrees with Coriolis's rule.
- **Finding the table (5.17)**: black rails that mirror the cloth, rails of nearly the cloth's
  colour, and corners up to 60 % outside the photo. The owner's clip gives its table, and 30 of 33
  screenshots instead of 28. On rendered pictures more tables are right (222 of 600 against 211),
  and more are wrong (69 against 57), where there was no table to correct before.
- **No ball leaves the table (9.8, known issue K2)**: through a rail beside a pocket's mouth, or at
  jaws of odd shapes (0 of 85,512 random shots; 527 before).
- **Far fewer stuck simulations (9.9, known issue K1)**: a spinning ball held by its neighbours
  took thousands of events; now none of 20,000 such scenes reaches the limit (483 before). Pressed
  against a pocket's jaw it still can (known issue K4).
- **Planner, more shots (10.5)**: kicks and banks off two cushions, three balls in a row, caroms.
- **Planner, ball in hand (10.6)**: where to put the cue ball, in each game's area.

Measured: figures and timings in `packages/planner/README.md`. Known issue K3 is closed: over 72
six-foot snooker layouts the planner is worth 8.38 points a visit against 6.45 for the one before
phase 10.

Independent review (10.7): the physics had no fault. One high finding (sharing a shot with the cue
at 30 degrees lost its paths), three medium (a clip opened in the editor kept the old cue angle; two
fouls behind the head string in pool; K3 closed without a figure) and six low. All are fixed. The
fix of K1 came after it and had a review of its own, with one medium finding (between spinning
neighbours the ball never got going) and two low; fixed, but for jaws (K4). The other fixes were read
in that second review.

Known gaps:
- Known issue K4 (docs/TASKS.md).
- Grey or white cloth beside rails or a floor of the same grey: two or three of 33 screenshots.
- The planner does not plan swerve, and values the position a shot leaves by direct pots alone.
- The hop of a ball struck with a steep cue is not modelled.
- Safeties behind the head string are sought only straight at a ball, so there may be none when
  every ball that is on lies behind it.

## Phase 7 once more: which ball is the cue ball (task 7.14, 2026-12-24)

The owner tried the clip on the site after task 7.13 and still got "no shot found". The tracker had
only been tried with the balls named by hand. The site names them from the first frame, and there it
took the cue ball, which lay in the shade, for the 10, and the 15 for the cue ball.

What is new:
- The ball that moves first is taken as the cue ball when the marked one was not struck. The two
  swap names and the results say so. A cue ball marked by hand is never changed, and placing the
  table again starts from the names as they ended up (until a corner is moved, which names the balls
  afresh), so that a wrong swap can be put right.
- The tracker finds a struck ball sooner when only its white top shows, gives it the right speed when
  it was missed for a few frames, and does not look for it farther off than a shot can take it.

The owner's clip, from the balls as the site names them, now gives its one shot: 4.3 to 7.4 s, cue
ball 4.7 m/s, 7.6 mm from what was seen. The clip is HDR, which each browser shows in its own way, so
ten colour renderings were tried as well: all give the shot, starting at 4.3 to 4.4 s with 4.7 m/s
(before, none). In the darkest the fit is rough (31 mm).
The owner then ran the clip on the live site, where it gives its shot.

Measured on drawn clips (`BAIZE_CLIP_SET`, `packages/vision/README.md`), the last 24 of which (300 to
323) were not looked at:

| Drawn clips | Before | Now |
| --- | --- | --- |
| Moving ball within two radii, 144 clips looked at | 92.9 % | 93.5 % |
| The same, 24 clips not looked at | 88.7 % | 89.1 % |
| Cue ball named rightly and kept, all 168 | 168 | 167 |
| Another ball named as the cue ball, put right | 0 of 978 | 926 of 978 |

Two independent reviews. The first had two high findings (a rightly named cue ball was changed when it
lay within about a centimetre of the ball it hit, or was under a hand, or when the clip began just
after the contact), three medium and five low. The second, of the fixes, had one high (a cue ball
named from its colours could count as marked by hand, and then the clip could not change it), one
medium (a ball that comes back off a cushion past the cue ball's place while a hand covers it) and
four low. All are closed but that medium one, which is a known gap; every rule kept has a test that
fails without it.

Known gaps:
- In clip 227 the tracker never finds the struck cue ball, and the ball it hits is then taken for it,
  whatever was marked (11 of the 52 names not put right). Before there was no shot at all in it.
- Elsewhere a wrong name mostly stays as it is where the clip does not show clearly which ball went
  first, or where the shot begins in its first quarter of a second.
- A rightly named cue ball is changed when a hand hides it until the ball it hit has come back past
  its place off a cushion (20 to 30 of 1,138 simulated shots with a covered cue ball). A rule against it was
  tried and taken out: it left 26 more of the 978 wrong names as they were. Marking the cue ball by
  hand settles it.
- The drawn clips have no hands or bodies; those cases are tested one by one
  (`packages/vision/test/cueBall.test.ts`).

## The owner's videos (tasks 5.18 and 5.19, 2026-12-26)

Nine videos of one table, 31 minutes, cut into 117 clips of one shot each: the first real footage
beyond a single clip. Opened as the site opens them, the table was found on 46 and the balls named
rightly 47 % of the time. Now 107 and 92 % (the names in cross-validation by video). Two changes: the
table finder allows for videos cropped off centre and looks at later frames when a player hides the
table, and a small trained network names the pool balls. Figures and their limits:
docs/DATASETS.md, "The owner's videos" and "The ball namer".

Known gaps:
- A player who hides one side of the table on the first frame can still give a wrong table (9 clips).
- The simulated shot fits the tracks to a median of 66 mm, which is poor.
- Snooker and blackball sets are still named by colour.
- The measurement asked for in task 7.11 (positions marked on sampled frames, several cloths and
  lights) is still to do.
