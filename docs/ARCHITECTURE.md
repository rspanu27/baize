# Baize architecture

Companion to [SPEC.md](SPEC.md). Where this file and the spec disagree, this file wins; every such difference is in the [decisions log](#12-decisions-log).

## 1. Package layout and module boundaries

```
packages/tables   No dependencies at all. Types, preset data, pure helpers.
packages/physics  No runtime dependencies. devDependencies: @baize/tables (tests only), vitest, fast-check.
packages/vision   Phase 5. Depends on @baize/tables (types). ONNX Runtime Web allowed.
packages/planner  Phase 6. Depends on @baize/physics and @baize/tables only. No runtime dependencies of its own.
apps/web          Vite + React + Zustand. Depends on physics, tables, vision and planner.
```

Dependency direction: `web -> physics`, `web -> tables`, `web -> vision`, `web -> planner`, `vision -> tables`, `planner -> physics`, `planner -> tables`. Nothing depends on `web`. `physics` never imports `tables` from `src/`.

### packages/tables

| Module | Contents |
|---|---|
| `types.ts` | `TableSpec`, `BallSetSpec`, `ClothSpec`, `BallKind`, `Layout`, `CustomTableFields`, `ValidationIssue` |
| `presets/tables.ts` | Table presets. A source comment on every number. |
| `presets/balls.ts` | Ball sets. |
| `presets/cloth.ts` | Cloth colour presets and speed presets. |
| `validate.ts` | `validateTable`, `resolveCustomTable` (fills derived defaults). Plain-word messages. |
| `markings.ts` | `markingsFor(table)`, `spotsFor(table)`. Derived, never stored. |
| `racks.ts` | `rackLayout(table, ballSet, rack)`. |
| `layout.ts` | `sanitizeLayout(layout, table, ballSet)`: no overlaps, inside cushions, duplicate identities resolved by confidence. |

### packages/physics

| Module | Contents |
|---|---|
| `types.ts` | Input and result types (section 3). |
| `math/vec.ts`, `math/trig.ts`, `math/quadratic.ts`, `math/roots.ts` | Vector helpers, deterministic `sinCos`, stable quadratic, `firstDownCrossing`. |
| `motion.ts` | Segment construction, evaluation, transition times, state classification. |
| `geometry.ts` | `buildTableGeometry`. |
| `detect.ts` | Event time functions and the contact rule. |
| `models/ballBall.ts`, `models/cushion.ts`, `strike.ts` | Collision models and cue strike. |
| `simulate.ts` | Scheduler, same-instant resolution, caps, result assembly. |
| `sample.ts` | `sampleAt`, `kineticEnergy`. |
| `index.ts` | Public API only. |

`physics` declares its own minimal input interfaces (`TableInput`, `ClothInput`, `BallInput`). The `tables` types are structural supersets; a type-level test in `packages/physics/test` proves `TableSpec extends TableInput` and `ClothSpec extends ClothInput`. This keeps `physics` installable alone and avoids a dependency cycle.

Lint guards on `packages/physics/src`: relative imports only; `Math.random`, `Date.now`, `performance.now` and every `Math` transcendental (`sin`, `cos`, `tan`, `atan2`, `acos`, `asin`, `atan`, `pow`, `exp`, `log`, `cbrt`, `hypot`) are banned. `Math.sqrt`, `Math.abs`, `Math.min`, `Math.max`, `Math.floor` are allowed.

### apps/web

```
src/doc/        DiagramDoc, resolveDoc, URL codec, migrations. Pure, no React.
src/store/      Zustand store: doc + undo/redo, ui state, loadLayout.
src/sim/        Simulator interface, frame-coalesced re-simulation, path model.
src/geometry/   Ghost ball, cut angle, line angles, distances. Pure.
src/units/      Metric/imperial formatting and parsing. Pure.
src/components/ Table, balls, paths, shot controls, panels.
src/export/     SVG and PNG export.
```

## 2. Coordinates and units

- SI everywhere in `physics`, `tables` and `DiagramDoc`: metres, seconds, radians, kilograms.
- Origin at the baulk/head-end left corner of the playing area, which is the cushion-nose rectangle. `x` runs across the width (`0..W`), `y` along the length (`0..L`) towards the top/foot end, `z` up. Right-handed.
- Angles are measured counter-clockwise from `+x`. An aim of `pi/2` points straight up the table.
- Screen orientation (portrait or landscape) is a single view transform in `apps/web`. Conversion to mm, inches or pixels happens only there.

## 3. Data model

```ts
// packages/tables
type GameType = 'snooker' | 'pool' | 'blackball';      // drives markings and default ball set

interface TableSpec {
  id: string;                                          // 'snooker-12@1', ... or 'custom'
  name: string;
  game: GameType;
  playingArea: { lengthM: number; widthM: number };    // cushion nose to cushion nose
  pockets: { corner: PocketSpec; middle: PocketSpec };
  cushion: { noseHeightM: number; restitution: number; friction: number };
  defaultBallSetId: string;
}

interface PocketSpec {
  mouthM: number;            // width of the opening where the two jaw facings begin (after the knuckle arcs)
  jawRadiusM: number;        // knuckle arc radius; 0 = sharp point
  facingAngleRad: number;    // angle between rail nose line and jaw facing; pi/2 = square
  dropRadiusM: number;       // drop circle (the slate cut): a ball is potted when its centre enters
  dropSetbackM: number;      // drop circle centre, measured outwards from the pocket origin along the pocket axis; may be 0
}

interface BallSetSpec {
  id: string;
  style?: 'reds-yellows' | 'spots-stripes';            // pool-type sets only; agrees with kinds
  kinds: { kind: BallKind; count: number }[];
  object: { diameterM: number; massKg: number };
  cue?: { diameterM: number; massKg: number };         // only when the cue ball differs
  restitution: number;                                 // ball-ball
}

interface ClothSpec {
  colour: string;                                      // hex, visual only
  speedPreset: 'slow' | 'medium' | 'fast' | 'custom';
  slidingFriction: number;
  rollingResistance: number;
  spinningFriction: number;
  nap?: { directionRad: number; strength: number };    // stored from v1, ignored until Phase 3
}

interface Layout {
  balls: { kind: BallKind; x: number; y: number; confidence?: number }[];
}

// apps/web/src/doc
interface DiagramDoc {
  schemaVersion: 3;
  table: { preset: string } | { custom: CustomTableFields };
  ballSet: { preset: string; diameterM?: number; cueDiameterM?: number; style?: BallStyle };
  cloth: ClothSpec;
  balls: { id: string; kind: BallKind; x: number; y: number; confidence?: number }[];
  shot?: {
    cueBallId: string;
    aimAngleRad: number;
    tipOffset: { side: number; vertical: number };     // fraction of ball radius
    speedMps: number;                                  // cue-ball speed just after the strike
    elevationRad?: number;                             // reserved; must be 0 or absent in v1
  };
  annotations: Annotation[];
  source?: { kind: 'manual' | 'photo' };
  style?: DiagramStyle;
}
```

`CustomTableFields` holds only what the user enters: game, length, width, corner mouth, middle mouth, and optionally jaw style (`angled` or `rounded`). `resolveCustomTable` turns it into a full `TableSpec`.

`resolveDoc(doc)` produces the scene the renderer and the simulator use: `{ table: TableSpec, ballSet: BallSetSpec, cloth: ClothSpec, balls }`.

### URL format

`#v3.<c|u>.<payload>` (older `v1` and `v2` links are migrated on opening). The doc is written as compact JSON with positions quantised to 0.01 mm, then deflated with the built-in `CompressionStream` (`c`) or left uncompressed (`u`, fallback), then base64url. No dependency. Any change to the format needs a `schemaVersion` bump and a migration in `src/doc/migrations.ts`.

Preset ids are immutable once the project is public. A corrected preset gets a new revision (`pool-9@2`); the old one stays resolvable so old links never change meaning.

## 4. Physics API

```ts
prepareTable(table: TableInput): PreparedTable      // geometry + derived constants; reuse across drags
buildTableGeometry(table: TableInput): TableGeometry
strike(ball: BallInput, shot: ShotInput): BallKinematics
simulate(input: SimInput, params?: Partial<SimParams>): SimResult
sampleAt(result: SimResult, t: number): BallSample[]
kineticEnergy(result: SimResult, t: number): number

interface SimInput {
  table: TableInput | PreparedTable;
  cloth: ClothInput;
  balls: BallInput[];        // id, radiusM, massKg, x, y, optional initial velocity and spin
  shot?: ShotInput;          // ballId, aimAngleRad, speedMps, tipOffset, elevationRad
  models?: { ballBall?: BallBallModel; cushion?: CushionModel };
}

interface SimParams { gravity: number; maxEvents: number; maxTimeS: number; /* tolerances */ }

interface SimResult {
  status: 'complete' | 'eventLimit' | 'timeLimit';
  events: SimEvent[];        // ordered; type, time, ball ids, geometry id, contact point
  tracks: BallTrack[];       // one per ball, in input order
  durationS: number;
  stats: SimStats;           // event counts, root-finder calls
}

interface Segment {
  t0: number;                // absolute start time
  state: 'stationary' | 'spinning' | 'sliding' | 'rolling' | 'pocketed';
  r0: Vec2; v0: Vec2; a: Vec2;          // position = r0 + v0*tau + a*tau^2/2
  omega0: Vec3; alpha: Vec3;            // spin, linear in tau, vertical component clamped at zero
}
```

- Invalid input (overlapping balls beyond tolerance, ball outside the table, non-zero elevation, tip offset past the miscue limit, non-finite numbers) throws `SimInputError` with a code.
- Hitting a cap does not throw. The result carries what was simulated plus `status`, so the editor can draw it with a warning.
- Every path piece is a parabola, so it converts exactly to an SVG quadratic Bezier with control point `r0 + v0*T/2`.

## 5. Motion model

Ball: radius `R`, mass `m`, inertia `2/5 m R^2`. Slip of the contact point on the cloth: `u = v + R (z x omega)`.

| State | Acceleration | Ends at |
|---|---|---|
| sliding | `-mu_s g u_hat`, direction constant for the whole slide | `2 |u0| / (7 mu_s g)`, then rolling |
| rolling | `-mu_r g v_hat` | `|v0| / (mu_r g)`, then spinning or stationary |
| spinning | none | `2 R |omega_z| / (5 mu_sp g)`, then stationary |
| stationary, pocketed | none | never |

- Vertical spin decays linearly at `5 mu_sp g / (2R)` in every state and is clamped at zero. It does not affect translation in v1 (no swerve).
- `mu_s`, `mu_r`, `mu_sp` come from `ClothInput`. `g` is `SimParams.gravity`. The engine holds no cloth or table constants.
- State after any impulse is classified from `|v|`, `|u|` and `|omega_z|` against tolerances.

**The one structural rule: constant acceleration vector per segment.** Positions are therefore quadratic in time for every state, which is all the event maths assumes.

### Nap

Nap is a constant push b along the nap on every rolling ball (`ClothInput.napDrift`: direction, and size as a fraction of g), as if the bed sloped very slightly down towards the top cushion. One vector gives the three things players report: a ball runs further with the nap than against it; a ball crossing the nap drifts the way the nap runs; a ball going against the nap at an angle falls away from its line, while one going with it is straightened. Sliding balls and balls at rest are not affected, and the push must stay below 0.8 of the rolling resistance.

The exact motion, v' = -mu_r g v_hat + b, is not a polynomial in time, so a roll on a napped cloth is followed in pieces. Each piece is an ordinary constant-acceleration segment, -mu_r g h + b, with h the heading predicted for the middle of the piece (midpoint rule). A piece ends when the heading has turned by 0.03 rad or the speed has fallen to 85 % of what it was; the next piece starts from the velocity actually reached. When less than 10 micrometres of roll is left, the last piece is straight. Against a fine numerical integration of the exact equation the stopping point is within 1 % of the nap's whole effect, for pushes from 1 % to 80 % of the rolling resistance. Speed falls throughout every piece, so the energy invariant holds. Pieces of one roll are segments in the track but not events. Collision maths is untouched.

The document stores a strength from 0 to 1; `napDrift()` in `packages/tables` turns it into the push (0.03 of the rolling resistance at full strength, UNVERIFIED). Direction is fixed baulk to top in the UI; the stored angle is kept for the future. Not modelled: the effect of side spin on a napped cloth (side "taking" one way with the nap and the other way against it).

### Cue strike (v1)

Level cue. `speedMps` is the cue-ball speed after the strike, along the aim direction. Spin follows from the impulse acting at the tip offset `(a, b)` (fractions of `R`): roll-axis spin `5 v b / (2R)`, vertical spin `5 v a / (2R)` with sign by the coordinate convention. `b = 0.4` gives natural roll. Offsets beyond the miscue limit are rejected. Squirt arrives with v2.

## 6. Table geometry

`buildTableGeometry` turns any valid `TableInput` into:

- **Segments:** one-sided lines with an inward normal (rails and jaw facings).
- **Arcs:** convex circular arcs (jaw knuckles). Radius 0 is a sharp jaw point.
- **Pocket zones:** one drop circle per pocket.

Rails are cut back at each pocket by the mouth width. Each jaw is a knuckle arc (`jawRadiusM`, turning from the rail direction to the facing direction) followed by a straight facing that runs until it meets the drop circle, so the boundary is closed by construction. Pool jaws have a near-zero radius; snooker, blackball and Chinese 8-ball jaws have a large one. The custom-table jaw style only picks defaults for these numbers. Middle pockets sit on the long rails (`x = 0` and `x = W`) at `y = L/2`. Order and ids are stable (`rail:left-lower`, `jaw:corner-bl:a`, ...).

Cushion contact uses the real nose: a ball touches a nose of height `h` when its centre is `sqrt(R^2 - (h - R)^2)` from the nose line, computed per ball.

Guarantees, tested on every preset and on random custom tables: the boundary is closed (a ball of the smallest radius in play cannot leave without hitting a primitive or a drop circle), and the geometry is mirror-symmetric. The engine also fails loudly if a ball centre ever leaves the outer bounds.

A ball is potted when its centre crosses a drop circle. There is no slate-edge or shelf physics; results close to the jaws are approximate and documented as such.

## 7. Events and numerical strategy

### Root finding

One routine, `firstDownCrossing(poly, T, accept)`, for a polynomial of degree at most 4 on `[0, T]`:

1. Roots of `f''` (quadratic, stable closed form) split the window into monotone pieces of `f'`.
2. Each piece gives at most one root of `f'`, found by safeguarded Newton/bisection.
3. Roots of `f'` split the window into monotone pieces of `f`. Pieces where `f` decreases are scanned in order.
4. A crossing is refined by safeguarded Newton/bisection until the bracket cannot shrink. Iterations are capped.

No complex arithmetic and no Ferrari formula. A vanishing leading coefficient needs no special case. The window is always finite: `T` is the earliest segment end of the balls involved, and at least one of them is moving. `accept` lets the caller reject a crossing (for example, outside an arc's angular range) and continue to the next.

Users: ball-ball (`|dr(t)|^2 - (R1+R2)^2`), ball-arc and ball-pocket (`|r(t) - c|^2 - rho^2`). Ball-segment is the degree-2 case plus a check that the contact lies within the segment.

### Contact rule

With `f` the gap function:

- A collision is the first time `f <= 0` while `f' < 0`.
- A pair that starts in contact and is separating is ignored until it has separated.
- A pair that starts in contact and is closing collides immediately.
- A pair in contact with zero closing speed collides only once it has penetrated by a tiny bound. This prevents zero-time loops.

The engine never moves a ball to fix an overlap. Collisions change velocities only.

### Same-instant resolution

After any collision the affected balls' event times are recomputed. A touching neighbour that is now being closed on reports an event at the same instant, and that is resolved next, in the fixed scan order. Two rules make such chains end:

- Closing speeds below `INELASTIC_SPEED` (1 cm/s) are resolved with no rebound.
- A ball that leaves a collision with both speed and slip below `REST_SPEED` (1 cm/s) is put to rest. If that leaves its partner still closing on it, the remaining closing speed is taken out of the partner.

This is how frozen balls and tight racks are handled.

### Slow contacts and pressing: the cluster solver

A collision closing slower than `INELASTIC_SPEED` is not resolved as a lone pair. A line or pack of touching balls would need hundreds of pairwise events to agree on a common speed, and balls pushed together by friction (a rolling ball behind a sliding one, a train of balls pushed along a rail) would trade microscopic collisions for as long as they stay together. Instead, `resolveCluster` takes the pair and every ball touching it, directly or through a chain, and solves the cluster in one event, by relaxation in a fixed order:

1. **Speeds.** Closing speeds between touching balls are removed (no rebound). Momentum is kept between sliding balls; a rolling ball keeps rolling, so the cloth takes part of the impulse and the pair's momentum changes by a small amount (at most about a sixth of the closing speed, which is itself below 1 cm/s). A ball left below the rest threshold is stopped and then treated as immovable. A ball whose slip is below the threshold is put into natural roll.
2. **Accelerations.** Where friction would push two touching balls together, they get the mean acceleration along their line of centres, which is what the contact force between them does.

A rolling ball stays rolling through all of this, so part of every push goes into its rotation: along the line of centres it behaves like a mass of 7/5 m and its spin follows its velocity. A sliding ball takes the push on its velocity alone.

The shared accelerations keep every segment a constant-acceleration segment, conserve momentum and cannot add energy (the weighted mean of squares is never below the square of the weighted mean). They last until the earliest of: a rolling ball's natural stop, a pushed-back ball turning round, a sliding ball's slip running out, 50 ms (the lines of centres turn as balls move), or anything else happening to a ball in the group. Then the group is released and each ball is re-classified from its actual velocity and spin.

Contacts closing faster than `INELASTIC_SPEED` are never touched by the solver; they come back from the event loop as ordinary collisions.

A ball left with no speed into a cushion but with friction pushing it in is held by the cushion in the same spirit: the inward part of its acceleration is removed.

### Scheduler

- Each ball has one current segment. Only balls involved in an event get a new segment; nothing else is re-based, so there is no drift and tracks stay minimal.
- Cached per ball: transition time. Cached per pair and per ball-primitive: next event time. A cache entry is recomputed only when one of its balls gets a new segment.
- The next event is a linear scan (at most 22 balls). Ties are broken by (time, event type rank, ball index, other index).
- Broad phase: bounding boxes of the paths over the search window reject most pairs; a ball whose box stays well inside the playing rectangle skips all cushion, jaw and pocket tests.
- Caps: `maxEvents` and `maxTimeS`.

### Determinism

- The core uses only `+ - * /` and `Math.sqrt`, which are bit-exact on every JavaScript engine. `Math.sin` and friends are not, so the aim angle goes through the in-package `sinCos`, and the cushion model gets its angle from `sqrt`.
- No `Math.random`, no clocks, no iteration over unordered collections in the loop. Balls are processed in input order.

### Collision models

Both are pure functions behind interfaces, and both are tested for no energy gain.

- `BallBallModel` v1: instantaneous, frictionless, restitution from the ball set, unequal masses supported. Spins are unchanged. Momentum is conserved exactly.
- `CushionModel` v1 (`noseImpulseCushion`): an impulse at the cushion nose with restitution and Coulomb friction, sticking or sliding, accounting for spin and nose height. It uses Han's (2005) formulation of the contact but is derived from first principles in `models/cushion.ts`, not transcribed from the paper or from another code base. The vertical velocity it produces is discarded because there is no airborne state; that only removes energy.

## 8. Editor architecture

- Store: `doc` (the only persisted, shareable state) with snapshot undo/redo; separate transient `ui` state (selection, tool, panels). Unit preference lives in `localStorage`, not in the doc.
- `loadLayout(layout, { source, mode })` is the single entry point for putting balls on the table and is one undoable step.
- Simulation is derived from the resolved scene, recomputed at most once per animation frame during drags, behind a `Simulator` interface so it can move to a Worker if measurements call for it.
- The table SVG draws the engine's own geometry in table coordinates under one view transform.
- Paths: the cue ball and the first object ball have paths; the other balls only with the show-all toggle ("Show every ball's path"). Every ball that moves gets a dotted outline in its own colour where it stops. A "physics v1: no throw or squirt" note is shown in the editor and in exports until Phase 3.

## 9. Photo import integration points

Phase 5 must be additive. These pieces exist from Phases 1-2:

| Need | Provided by |
|---|---|
| Exact playing area for the homography | `TableSpec.playingArea` |
| Nose height and ball radius for height correction | `TableSpec.cushion.noseHeightM`, `BallSetSpec` |
| A layout exchange type | `Layout` in `tables` |
| Snap and sanity checks (pipeline step 5) | `sanitizeLayout` in `tables` |
| Loading a layout into the editor | `loadLayout` store action |
| Uncertain balls | `confidence` on balls, low-confidence marker in the ball renderer; dragging a ball clears its confidence |

`packages/vision` exports `importPhoto(image, table, ballSet) -> { corners, layout, diagnostics }` (hand-written ball finder) and, since task 5.13, `importPhotoWithDetector(image, table, ballSet, detector)`, where `detector` is a function that runs the trained model on an input `vision` prepares. The model runs in the web app's analysis worker with ONNX Runtime Web (`apps/web/src/photo/detector.ts`); `vision` itself still reaches nothing outside the pixels it is given. The review screen keeps the photo in component state only. It never enters the store, the undo history, the URL or any storage. `source.kind` becomes `'photo'`.

Phase 5 parameters fixed at kickoff: single photo through the system camera or file picker; automatic table detection needs all four corners, otherwise the user places four corner handles, which may sit outside the image (changed with the user on 2026-11-15: one corner may be out of frame, see the decisions log); position targets scale with table length (median <= 0.6%, 95th percentile <= 1.5%); time <= 3 s with WebGPU, <= 8 s on WASM. Photo collection starts in Phase 5.

## 10. Position-play planner (Phase 6)

### Package and boundaries

`packages/planner` is pure TypeScript with the physics package's determinism rules, enforced by the same lint guards: no `Math.random`, no clocks, no `Math` transcendentals (it has its own deterministic `atan2`, and uses `sinCos` and `expNeg` from physics), no iteration over unordered collections where order matters. It has no network, storage or page access. It runs in a Web Worker in the editor.

The planner does not choose the physics. It is handed a **shot runner**, a function `(balls, shot) => SimResult`, built by the caller. The editor builds it with the same code that builds its own simulation (version 2 models, squirt from the cue end mass, nap drift, and any debug-panel numbers), so a route the planner finds is exactly what the editor will draw when the shot is used. Tests build runners directly from `@baize/physics`, with the version 1 or version 2 models.

| Module | Contents |
|---|---|
| `types.ts` | `PlanInput`, `PlanBall`, `GameState`, `PlayerLevel`, `PlannedShot`, `Route`, `PlanProgress`, `ShotRunner` |
| `math.ts` | Deterministic `atan2`, the normal distribution function, angle wrapping |
| `rules.ts` | Which balls are on, what a pot is worth (`ballsLeftFor`), the basic fouls judged from a `SimResult`, the next game state, snooker respotting |
| `geometry.ts` | Pocket aim points, ghost ball, blocked lines, cut angle, the geometric aim window, chance in a window |
| `levels.ts` | Player levels |
| `shots.ts` | Shot candidates for one position: aim refined with the runner, the pot window by searching the aim angle, variants, pot chance; `remeasureChance` |
| `position.ts` | The value of the position a pot leaves |
| `search.ts` | Beam search over shot sequences with a simulation budget, reporting the best route so far |
| `safety.ts` | Safety candidates and their score |
| `rate.ts` | Rating of one given shot (pot chance and the position it leaves) |

### Game state

```ts
type GameState =
  | { game: 'snooker'; phase: 'red' | 'colour' | 'colours' }   // 'colours': the lowest colour left is on
  | { game: 'nine-ball' }
  | { game: 'eight-ball'; group: 'solids' | 'stripes' | 'reds' | 'yellows'; }
  | { game: 'straight' };
```

The game is inferred from the ball set (snooker sets, 9-ball rack, 8-ball and blackball, the 15-ball rack) and can be changed in the panel; the group for 8-ball and blackball is the user's choice. The state is not stored in the document: it belongs to the planner panel only, so the URL format does not change.

### Shots, chance and position

1. For each ball on and each pocket: the aim point in the pocket mouth, the ghost ball, skipped if a line is blocked or the cut is beyond 80 degrees; pairs ranked by the geometric estimate and only the best few go on to the simulator.
2. For each kept pair: the aim angle is refined with the runner (secant steps on where the object ball crosses the pocket line) for a stun shot at a middle speed; the pot window is the range of aim angles that still pots, found by bisection on each side.
3. Variants: a spread of speeds and tip positions, each re-centred in one or two runner calls, sharing the window width of the pair for ranking. The shots the search keeps have their window measured again with their own speed and tip, around their own aim (`remeasureChance`).
4. Pot chance: the window against the player's aim error, `Phi(hi / sigma) - Phi(lo / sigma)`, times the share of the speed-error offsets at which the ball still drops. The planned speed is capped so that the faster speed offset stays within the speed limit.
5. Position: the cue ball's stopping place at the planned speed and at fixed speed offsets; the value of each is the best geometric next-shot estimate, averaged.

Player levels (`PlayerLevel`: aim error in radians at the cue, speed error as a share) are estimates kept in `packages/planner` with a source note and the UNVERIFIED mark; they are not table, ball or cloth values.

### Search

Beam search: each node is a game state with ball positions; it is expanded into its best shots, and the routes are scored by expected value, `sum_k (prod_{j<=k} p_j) v_k`, plus the end-of-route estimate times the chance of getting there. `v_k` is points (snooker), or one per ball potted with the game ball worth all the balls the player can still pot (pool; in eight-ball the own group and the game ball, not the opponent's balls). Depth grows one shot at a time (1, 2, 3, ...), so a usable route exists early; the run stops at a budget of runner calls, never at a time, so the result does not depend on the machine. Ties are broken by a fixed order (ball id, pocket id, variant index). The search reports between pots (each pot is up to about 120 runner calls), so a caller can pause between reports.

### Editor

`apps/web/src/planner/`: the worker (`plannerWorker.ts`, behind a small client like the photo analyser, falling back to the main thread, paused between reports), the panel, and the route layer drawn over the table. "Use this shot" writes `doc.shot` (one undo step) and stops a running search, so the route stays the one the shot came from; "Next shot" continues from the editor's own result, puts back any colour the planner respotted, and sets the next step's shot (one undo step). A route belongs to the document, the debug-panel numbers, the game and the level it was planned for; any other change drops it. Nothing from the planner is stored in the document or the link. The 100 ms responsiveness target holds with the worker; on the fallback the page is blocked for up to one pot's simulations at a time.

## 11. Video overlays (Phase 7)

Settled now, the rest at the start of the phase (task 7.1):

- The clip is processed in the page and a worker only, never uploaded or stored, with the same three guards as photos: lint bans in the packages, a store test, and the browser test that fails on any upload.
- Tracking, shot timing and the physics fit live in `packages/vision` (pure, testable). The physics fit needs the simulator, so `vision` may then also depend on `@baize/physics`. Decoding, encoding and the screen live in `apps/web/src/video/`.
- The camera is still in version 1: the table and camera are found once, on a still frame, with the photo-import code.
- Tests use synthetic clips: a shot simulated by the physics and drawn through a known camera by the photo renderer, frame by frame, with motion blur and a moving occluder. They give exact ground truth for every frame.
- Overlays are drawn by the editor's own drawing code (the same SVG layers and themes), rasterised onto the frames.
- Files are read and written with **Mediabunny 1.65.2** (MPL-2.0, pinned exactly), chosen with the project owner on 2026-11-23 over the browser's video element and recorder (frames not guaranteed exact, recording only in real time) and over our own MP4 and WebM code (weeks of work, fragile on odd phone files). It parses MP4, MOV and WebM, hands every frame over with its exact time, and writes MP4 (H.264 where the browser can encode it) or WebM faster than real time, all through the browser's own WebCodecs, with no network and no dependencies of its own.
- Only `apps/web/src/video/media.ts` imports it (lint rule), behind a small interface of our own: `openClip(file) -> Clip` (size as shown, duration, rotation, codec; `frames(from, to)` and `frameAt(t)` as canvases with exact timestamps) and `createClipWriter(canvas) -> ClipWriter` (`add(t, duration)`, `finish() -> Blob`). Anything that provides that interface can replace it. The licence notice is in `THIRD-PARTY-NOTICES.md` and served with the site as `third-party-notices.txt`, linked from the editor.
- Browsers: WebCodecs decoding and encoding are in every current desktop browser (Chromium since 94, Firefox since 130, Safari fully since 26); Firefox for Android has none. A clip the browser cannot decode (for example HEVC outside Apple devices) is refused with a plain message suggesting H.264. Checked in Chromium by `apps/web/e2e/video.e2e.ts`: 30 frames written as MP4 (H.264) and read back with exact frame times, nothing sent.
- Limits (set after the Phase 7 review): the analysis keeps every tracked frame and the written file is held in memory until saved, so before tracking the screen warns (in plain words; tracking can still go ahead) when a clip is longer than 60 s, or larger than 1920 px on its longer side at more than 60 fps (frame rate from the file's first 120 packets). The saved video is at most 1920 px on its longer side and 60 fps; slow motion repeats frames rather than using the clip's extra frames (good enough for now).

## 12. Decisions log

| Date | Decision | Why |
|---|---|---|
| 2026-11-11 | Name stays "Baize" / `@baize/*` for now. License MIT from the first commit. | Kickoff interview. pooltool is Apache-2.0: used as a reference only, no code copied. |
| 2026-11-11 | Snooker 10 ft and 6 ft dimensions are researched from manufacturers and signed off by the project owner before encoding. | Sizes vary by maker; no numbers from memory. |
| 2026-11-11 | Pool presets: 9 ft, 8 ft (88x44 in), 8 ft pro (92x46 in), 7 ft (78x39 in), 7 ft Valley (74x37 in). Extra presets: UK blackball 7 ft and 6 ft, Chinese 8-ball 9 ft. | Interview. |
| 2026-11-11 | Custom table: required fields are game, length, width, ball diameter, corner mouth, middle mouth. Advanced: jaw shape only. Cushion height, drop geometry and ball mass are derived. | Interview. |
| 2026-11-11 | Ball size moves from `TableSpec` to `BallSetSpec`; the engine supports per-ball radius and mass. | Some setups (blackball, bar boxes) have a different cue ball. Cheap now, costly to retrofit. Differs from the spec sketch. |
| 2026-11-11 | Ball sets: snooker 15/10/6 red; pool 8-ball, 9-ball, straight 15 rack; blackball reds and yellows. No 10-ball rack. | Interview. |
| 2026-11-11 | Cloth: three speed presets plus raw coefficients. Seven colour presets plus custom. Rails follow the cloth; no second stored colour. | Interview. |
| 2026-11-11 | Nap is stored only until Phase 3. UI will offer none / light / heavy with direction fixed baulk to top. | Interview; no validated nap coefficients yet. |
| 2026-11-11 | React + Zustand. | Spec default; matches the `ui-builder` agent. |
| 2026-11-11 | v1 cushion model is Han 2005 behind `CushionModel`. | Restitution-only would draw wrong paths for side spin and rolling balls, against "correct before pretty". |
| 2026-11-11 | v1 ball-ball stays frictionless behind `BallBallModel`; the editor labels the missing throw and squirt. | Keeps exact conservation tests simple; honest labelling instead of silent error. |
| 2026-11-11 | No cue elevation in v1. Field reserved; non-zero values rejected. | Spec default. |
| 2026-11-11 | Coordinates: corner origin at the baulk/head end, `x` across, `y` along the length. | The spec default was ambiguous. All-positive coordinates, matches common references. |
| 2026-11-11 | Pockets: real jaw geometry, simple drop circle, no shelf physics. | Rattles and rejections matter; full pocket physics is research-grade. |
| 2026-11-11 | `shot.speedMps` is cue-ball speed after the strike, not cue speed. | It is what players and readouts mean, and removes cue mass from v1. |
| 2026-11-11 | Markings are derived, not stored on `TableSpec`. Balls in `DiagramDoc` carry a `kind`. | Smaller URLs, no stale data; the spec sketch had no ball identity. |
| 2026-11-11 | `DiagramDoc` and the URL codec live in `apps/web/src/doc`, `Layout` lives in `tables`. | Vision needs `Layout` without importing the app; a fifth package is not justified yet. |
| 2026-11-11 | Preset ids are immutable once public; corrections get a new revision. | Old links must keep their meaning. |
| 2026-11-11 | Physics input types are declared in `physics`; `tables` types are structural supersets, checked by a type-level test. | Physics stays dependency-free and installable alone, with no cycle. |
| 2026-11-11 | Roots by derivative bracketing, not Ferrari or companion-matrix eigenvalues. | Robust, sqrt-only (bit-exact), handles degenerate leading coefficients, finds the first crossing directly. |
| 2026-11-11 | Core arithmetic limited to `+ - * /` and `sqrt`; own `sinCos`. | Bit-identical results across browsers, so a shared link shows the same paths everywhere. |
| 2026-11-11 | Simultaneous contacts are resolved pairwise in a fixed order; sub-threshold closing speeds are inelastic. | Deterministic and energy-safe. Known limitation: for exactly simultaneous multi-ball contact the outcome depends on that order. |
| 2026-11-11 | Caps return a partial result with a status; invalid input throws. | The editor can still draw something useful. |
| 2026-11-11 | Cushion contact distance uses the nose height, per ball. | About 1 mm on a snooker ball; free to do correctly. |
| 2026-11-11 | Deployment by Cloudflare Pages Git integration. Running cost target is zero. | Interview: free tiers only, no paid services, no analytics, one lean CI job. |
| 2026-11-11 | Units: metric/imperial toggle as a browser preference. Speed slider with named stops. Path emphasis on cue ball and first object ball. | Interview. |
| 2026-11-11 | Priority if time is short: physics correctness first; export, measuring tool and mobile polish slip first. | Interview. |
| 2026-11-11 | Photo import: collection starts in Phase 5; manual corner handles may sit off-image; accuracy targets scale with table length; single photo through the system camera. | Interview. |
| 2026-11-11 | Pockets are described per type by five numbers (`mouthM`, `jawRadiusM`, `facingAngleRad`, `dropRadiusM`, `dropSetbackM`); jaw style is only a custom-table input that picks defaults. Facings run until they meet the drop circle. | One geometry code path for angled and rounded jaws; closure is guaranteed by construction instead of by a separate facing-length number. Replaces the `jaw: { style, ... }` sketch. |
| 2026-11-11 | Ball-ball restitution is a required `SimInput` field, taken from the ball set. | The engine holds no material constants. |
| 2026-11-11 | The v1 cushion model is a first-principles nose-impulse model in Han's formulation, not a transcription of Han 2005. In the sliding case friction opposes the actual slip direction. | The paper was not available to check equation by equation, and copying another project's implementation was ruled out. For a sphere the slip direction cannot change during the impact, so this is the exact Coulomb result under the same assumptions, and it passes a no-energy-gain property test. To be compared against the paper and pooltool in Phase 3. |
| 2026-11-11 | `mouthM` is the opening where the jaw facings begin (the ends of the knuckle arcs). | Equals the point-to-point mouth on pool tables and the end-of-curve opening on snooker tables, which is how each is conventionally measured. |
| 2026-11-11 | Contact tolerances: 0.1 um penetration bound, 1e-9 m/s closing-speed bound (later 1e-6, see below), 20 um input overlap allowed (`TOUCH_TOLERANCE_M`). | Link positions are quantised to 10 um, so touching balls can reload slightly overlapping. |
| 2026-11-11 | Rest threshold: a ball leaving a collision below 1 cm/s in both speed and slip is stopped; closing speeds below 1 cm/s do not rebound. | Found by profiling a snooker break: without it, balls nudged inside the pack traded thousands of microscopic collisions and the run never finished. At 1 cm/s a rolling ball would travel about 0.5 mm more, so the visible error is negligible. It only removes energy. |
| 2026-11-11 | Pressing contact: a touching pair pushed together by friction shares its acceleration along the line of centres until either segment ends. | Impulses cannot represent a sustained contact force; this keeps segments quadratic, conserves momentum and cannot add energy. |
| 2026-11-11 | Closing-speed tolerance for pairs that start in contact raised to 1e-6 m/s. | Supersedes the earlier 1e-9 m/s; values below it are rounding noise after a no-rebound contact. |
| 2026-11-12 | "Touching" in the contact rule means a gap of at most 0.1 um, not exactly zero. A ball left with no speed into a cushion but with friction pushing it in is held by the cushion (that part of its acceleration is removed). | Found by a verification test: a slow ball grazing a rail left it by a rounding error and re-touched it every two nanoseconds until the event cap. |
| 2026-11-12 | Slow contacts are solved per touching cluster in one event (`resolveCluster`), with rolling balls treated as 7/5 m along the push. A slip below 1 cm/s is settled straight to natural roll. | Found by a 12,000-scene soak run: a row of balls frozen to a rail and each other, struck along the rail, took thousands of pairwise events. Now 15. Supersedes the pairwise pressing rule added the day before. |
| 2026-11-12 | Break shots simulate in about 1 ms (9-ball break 0.6 ms, snooker break-off 0.8 ms, hard snooker pack split 1.0 ms; medians in Node on the development machine), so simulation stays on the main thread. | The spec limit is 50 ms. No Worker is needed for Phase 2. |
| 2026-11-12 | `dropSetbackM` is measured from the pocket origin (the corner of the nose rectangle, or the middle of the opening on the nose line), not from the line joining the facing starts. Defaults: 0 for corners, half the mouth for middles. | Review finding: with rounded jaws the old reference sat a ball radius behind the nose, so balls came to rest inside the pocket without being potted. |
| 2026-11-12 | A ball placed over a drop circle is rejected (`ball-in-pocket`), and `sanitizeLayout` moves such balls out. Input overlap tolerance raised to 50 um. | Review findings: a resting ball over a pocket was never potted until touched; a sanitised layout could fail validation after a link round-trip. |
| 2026-11-12 | Spin decaying on the spot does not count against `maxTimeS`. | Review finding: every ball was already in its final place, yet the run reported `timeLimit`. |
| 2026-11-12 | Known limits kept after the Phase 1 review: a ball can come to rest hanging on a jaw, slightly outside the nose rectangle (a later shot must sanitise it first); closure for ball centres is tested by simulation, not proved for hand-written presets with unusual drop circles; tunnelling is checked by the root finder's own tests plus sampling inside every segment, not by an analytic minimum-distance check. | Recorded so they are not mistaken for guarantees. |
| 2026-11-12 | Cushion model validated against pooltool. It matches pooltool 0.6.0's Han 2005 implementation to rounding error (1e-15 relative) on 1,080 impacts, and the result is pinned by `test/models/cushion-reference.test.ts` with data from `scripts/pooltool_cushion_reference.py`. No change to the model was needed. | Requested by the project owner before Phase 2. pooltool is Apache-2.0; only numbers produced by running it are stored. |
| 2026-11-12 | Han's paper itself could not be read (paywalled). From the pooltool author's notes on it, the paper's sliding case directs friction by the incidence angle of the ball, and his 2020 write-up compares the stick impulse with the normal impulse without the friction coefficient. Baize and current pooltool both use the Coulomb forms instead: friction opposes the actual slip at the contact point, and the contact sticks only if the impulse needed is within friction times the normal impulse. | The Coulomb forms are the physically correct ones (with the paper's form, side spin would not affect a sliding contact). Recorded because "matches Han" here means "matches Han as implemented and corrected in pooltool", not "checked against the paper". |
| 2026-11-12 | Measured distance from pooltool's Mathavan 2010 model (which integrates through the impact and includes the table's friction), over the same impacts: rebound speed differs by a median of 2.4 % of the incoming speed (90th percentile 9.6 %), rebound direction by a median of 2.6 degrees (90th percentile 8.4, worst 19). With Baize's default cushion values the worst cases are 9 % and 10 degrees. A plain rolling ball with no side: 1.1 % and 1.9 degrees at the median. The gap is largest for square-on impacts (speed), mid angles with backspin or heavy check side (direction), and high cushion noses. | This is the known error of the v1 cushion model. Mathavan is planned for Phase 3; the test pins the gap so it cannot grow unnoticed. |
| 2026-11-13 | Ball paths are drawn as polylines within 0.1 mm of the exact parabolas, not as SVG quadratic curves; ball labels are drawn at a normal font size inside a scaled group. | A user saw the table replaced by a huge black and white shape at some aim angles in Chrome. It could not be reproduced locally, so the two riskiest things in a drawing made in metres were removed: degenerate quadratics (control point on the end point, hairpins) under a dashed round stroke, and font sizes of a few hundredths of a unit. The path model still holds the exact curves. |
| 2026-11-13 | The editor page never scrolls: play bar and table on one side, panels scrolling on their own. Playback state lives in the editor shell, keyed by the document, so any edit ends it. "Continue from result" is a document operation (`continueFromShot`) and one undo step. | The table must stay in view while using the panel, and playing a shot must be findable without scrolling. |
| 2026-11-13 | The editor always draws the table lengthways, on phones too; the portrait view transform stays in the code but is unused. | With the table fixed at the top and the panels below, a lengthways table on an upright phone is larger (full width) and leaves more room for the panels than an upright one. |
| 2026-11-13 | "Copy link" replaces the document with the one the link carries (one undo step) when they differ. | A link stores positions to 0.01 mm. A hard shot into a pack is sensitive even to that, so without this the receiver could see different paths from the sender. Found by the Playwright smoke test. The URL format is unchanged. |
| 2026-11-13 | The end-to-end test (`pnpm --filter web test:e2e`, Playwright, headless Chromium) is separate from `pnpm check`. | It needs a browser download and a dev server; `pnpm check` stays fast and dependency-free. CI runs both. |
| 2026-11-13 | Physics version 2 models are opt-in in the engine (`SimInput.models`, `ShotInput.cueEndMassKg`); the engine's defaults stay version 1. The editor always simulates with the newest models, and the document does not record which. | No existing physics test or golden snapshot had to change. A link stores the setup, not the result, and both ends run the same deployed app, so they still see the same shot; an old link may show a different result after a physics upgrade, which is the intent. |
| 2026-11-13 | Throw: ball-ball friction as a single impulse against the relative surface velocity at the contact point, with a speed-dependent coefficient mu = a + b exp(-c v) and a cap at the impulse that stops the rubbing. The vertical part of the friction impulse changes spins but not velocities. | Matches the standard treatment (Alciatore TP A.14, pooltool's frictional model). The cap is what makes outside "gearing" side give no throw and guarantees no energy gain. Balls cannot leave the bed in this engine, so the vertical impulse is dropped from the velocities, which only loses energy. |
| 2026-11-13 | `expNeg` (exp(-x) by range reduction and a Taylor kernel) joins `sinCos` as an in-package deterministic function. | `Math.exp` is not bit-identical across engines; the friction law needs an exponential. |
| 2026-11-13 | Squirt formula derived in `strike.ts` from a no-slip tip and a cue end mass: tan(alpha) = (5/2) s c / (1 + m/m_e + (5/2) c^2). `speedMps` remains the ball's speed. The cue end-mass ratio (28) is marked UNVERIFIED in `packages/tables`. | The source (Alciatore TP A.31) could not be fetched, so the derivation is written out where it can be checked. The ratio was chosen to give about 2 degrees at maximum side, the commonly reported middle value; it needs a measured source. |
| 2026-11-13 | Bug fix in the slow-contact (cluster) solver: the spin of a ball spinning on the spot is read at the present time. | It was read at the start of the ball's spinning segment, so a slow touch wound its spin back up and total energy rose. Found by a random property run (seed -1565606891); pinned in `test/regressions.test.ts`. The property tests now accept `BAIZE_PROPERTY_SEED` to replay a reported failure. |
| 2026-11-13 | Cushion version 2: the Mathavan, Jackson and Parkin (2010) model, integrated in 400 fixed impulse steps per compression with exact end-of-phase steps, behind the same `CushionModel` interface (which gained an optional fourth argument, the cloth, for the bed's friction). Opt-in in the engine; the editor uses it. | It follows the slip directions at the nose and at the bed through the impact, which the single-impulse model cannot. Measured against pooltool's implementation of the same paper on the 1080-impact fixture: velocity within 0.06 % of the incoming speed at the median and 1.4 % at worst, direction within 1.1 degrees at worst. A full break with all version 2 models takes 1 to 3 ms. |
| 2026-11-13 | In the Mathavan integration, friction at a contact point that is about to stop slipping is scaled down so the step ends the slip instead of reversing it; a point with no slip gets no friction; the bed's reaction is never negative. | pooltool applies full friction in an arbitrary direction there. On a square, spin-free impact that chatter fed a little energy in (found by the property test). These are the cases where the two implementations differ most. |
| 2026-11-13 | Nap is a constant push along the nap on rolling balls, followed in constant-acceleration pieces by a midpoint rule (see "Nap"). The engine reads a new physical field, `ClothInput.napDrift`; the stored `nap.strength` (0 to 1) is left as it is and converted in `packages/tables`. | One vector reproduces the direction of every plain-ball nap effect in the coaching notes found (Frank Callan, "The Nap of the Cloth"); no measurement of its size was found, so the size is marked UNVERIFIED. A separate field means the link format does not change and a `ClothSpec` passed straight to the engine cannot be misread as a physical coefficient. Heading-at-start pieces (the Phase 3 plan) were tried on paper and rejected: their error is of first order, about 20 % of the drift for a weak nap. |
| 2026-11-13 | A ball resting against a straight rail is held from the start of every new segment (after a collision, a release, the slow-contact solver, or a natural transition), not only after a slow cushion contact. In the slow-contact solver a rail that a ball touches is a fixed contact: it takes slow closing speeds and pushes, like a ball that has been put to rest. A velocity below the rest tolerance is not given a time-to-reverse. | A spinning ball squeezed between a rail and another ball lost the rail's hold each time it got a new segment and sank 0.1 micrometres per cycle (found by a random run, seed 2004746535; pinned in `test/regressions.test.ts`). The second rule stops a held ball with a rounding-noise velocity from being given segments 1e-17 s long. No golden snapshot changed. |
| 2026-11-13 | Debug panel ("Physics numbers"): cushion bounce and friction, ball bounce, the three ball-ball friction numbers, the cue end-mass ratio and the heavy-nap push can be changed live. The changes live in their own small store (`sim/tuning.ts`), are passed to the simulator beside the scene, and are part of the simulation cache key. They are never written to the document, the link or the undo history; the panel warns while any is changed and exports made then say "non-standard physics numbers". Cloth friction is not in the panel because it already is part of the diagram (Setup). | These numbers are the same for everyone who opens a link, so a link must not carry them: two people would otherwise see different shots from the same link without knowing why. Keeping them out of the document also means no schema change. |
| 2026-11-13 | Aim guide with side: the dashed aim line and the handle stay where the cue points (that is what the document stores and what a player lines up); the ghost ball, the target ball, the cut angle and the distance are taken along the line the cue ball actually leaves on. That direction comes from the physics' own `strike`, so the guide cannot disagree with the simulation. | Moving the aim line itself would make the handle and the stored angle mean something a player cannot point a cue at. The ghost ball is the thing that must be right, and a test checks it against the simulated first contact to a micrometre. |
| 2026-11-13 | Holds on cushions end where the cushion does. A ball held on a straight rail is released when it passes the end of the rail; a ball held on a curved jaw keeps one hold only while its line of contact turns by 0.1 rad, and repeated holds on the same cushion are one `ball-cushion` event. A rolling ball that is held keeps rolling (its spin follows the held acceleration). A ball that starts on a rail, driven into it, is held from t = 0. When `restart` stops a creep into a rail slower than 1 cm/s, no cushion event is recorded. | Review of Phase 3: a held segment used to keep its hold for its whole length, so a ball running up a rail with spin into it crossed the mouth of the middle pocket in a straight line (about 6 mm of error there); and on a napped cloth a ball rolling along a rail was broken into hundreds of microscopic slides. Pinned in `test/regressions.test.ts` and `test/nap.test.ts`. No golden snapshot changed. |
| 2026-11-13 | `schemaVersion` 2: the style gains theme (table, print, dark), path line (solid, dashed, dotted), path weight, ball labels on or off, and a caption of up to 140 characters. Links are written as `v2.`; the migration from 1 passes the payload through unchanged. | Every new field is optional with the old look as its default, so a version 1 payload is already a valid version 2 payload and old links are drawn exactly as before (a recorded version 1 link is a test fixture). The version is bumped anyway, as the hard rule requires, so that an older copy of the app says "made by a newer version" instead of silently dropping the style. |
| 2026-11-13 | Themes are drawn, not stored as colours: `view/theme.ts` holds one colour set per theme, `TableView` provides it to the layers through a context, and the document's cloth colour is never changed by a theme. Print and dark draw an opaque sheet behind the table so exports have a background; the table theme stays transparent. A caption is svg text in a band below the table inside the same svg, so it is part of every export. | The export copies computed styles from the live svg, so anything drawn on screen is in the picture with no second code path. With no style set the drawing is meant to be unchanged, so old links look the same: tests show that an absent style, an empty style and explicit defaults give identical markup, and the existing component tests pass unchanged; there is no recorded copy of the earlier markup to compare with. |
| 2026-11-13 | One `cleanCaption` defines what a caption may be (one line, no control characters, nothing an XML file cannot hold, at most 140 UTF-16 units without cutting a character). `setStyle` applies it, the link writer applies it and drops the trailing space, and the link reader refuses any caption that is not already clean. | Review of Phase 4: a crafted link could carry a control character that the editor showed but that made the exported SVG malformed. Refusing on read keeps the rule "a link holds only what the editor could have written". |
| 2026-11-13 | A change of style alone (`sameExceptStyle`: every other field of the document is the same object) reuses the last simulation and does not end a playback. | Typing a caption created a new document per key press and re-ran the physics each time; changing the theme stopped the animation. Annotations and source are part of the comparison so that undo and redo of anything else still end a playback. |
| 2026-11-13 | The mark on an uncertain ball is always drawn; "Numbers on balls" hides only the numbers. Dashed and dotted path lines replace the sliding/rolling distinction of the solid line (a path is drawn as one run). | The mark is a warning about a photo-imported position, not a label, and the setting travels in the link. The second is a known trade-off of the line styles. |
| 2026-11-13 | Phase 5 is built in two stages. Stage A: geometry (homography, camera recovery, height correction), a cloth-colour table finder and a ball finder that uses no trained model, tested against synthetic photos rendered through a known camera. Stage B: the learned detector, once the project has its own labelled photos. | The geometry and the review screen do not depend on a model and are where most position error comes from; synthetic photos give exact ground truth for them without waiting for data. The detector needs real photos to train and to be judged, and those must come from the project owner. Stage A also keeps `packages/vision` free of runtime dependencies until a model is really needed. |
| 2026-11-13 | `packages/vision` may import `@baize/tables` (not only its types) and nothing else; lint bans the network, storage and the page (`fetch`, `XMLHttpRequest`, `WebSocket`, `navigator`, the storage globals, `document`, `window`) in its source, proven by a lint test. | Pipeline step 5 needs `sanitizeLayout` and ball sizes from tables. The ban turns the hard rule "photos are processed in the browser only, never uploaded or stored" into something a careless change cannot break silently. A later model runtime (ONNX) will need an explicit exception recorded here. |
| 2026-11-13 | Ball positions from a photo use the recovered camera, not the cloth homography alone: the camera (focal length, rotation, position) is solved from the four corners assuming square pixels and the principal point at the middle of the photo, and a ball is placed where the ray through its image meets the plane one ball radius above the cloth. When the view does not determine the focal length (looking straight down) a phone value of 0.72 of the long side is assumed and flagged. | Mapping a ball's image with the homography puts it too far from the camera by distance x radius / camera height: 7 cm at the far end of a 12 ft table from standing height, several times the target. With exact corners the recovered positions are exact (tested on 500 random camera positions); with corners 2 px off on a 12 megapixel photo the error stays a small part of the budget. |
| 2026-11-13 | Table finder: the cloth colour is the commonest tint (chroma over brightness) in the middle of the photo; the cloth is the connected area of that tint, which runs out to the rails because cushions wear the same cloth; its outline is reduced to the four enclosing sides (pocket cut-offs go first), each side refitted to its edge pixels; the playing area is that rectangle shrunk by a cushion depth (`CUSHION_TOP_DEPTH_M` in tables, UNVERIFIED). Which sides are the long ones is decided by which reading of the corners fits a rectangle of the table's shape (the focal-length equations agree), then by how phone-like the focal length is, then by length in the photo. The nearer end is taken as the baulk end and reported as a guess. A table that touches the edge of the photo is refused. | Works for any cloth colour with no training, and each step can be checked on synthetic photos (corners within 1.5 px on an 800 px photo for every preset and cloth colour). Known limits: cushion tops are a few centimetres above the cloth and are treated as level with it; the cushion depth is a typical value. Both are within what dragging a corner fixes. The baulk end cannot be seen from the outline at all. |
| 2026-11-13 | Ball finder without a model: for every not-cloth pixel, the ball that would have its centre there is placed on the table (ray cut one radius above the cloth), its expected size in the photo is computed, and the disc is scored by how much of it is not cloth and how much of the ring around it is. Best discs are taken first; none may stand inside another. Rail-coloured pixels beyond the cushions and the dark of pocket openings are left out. Balls are named by tint and brightness against the set's colours (brightness relative to the brightest ball), within the set's counts; share of white separates stripes from solids and the cue ball. Confidence is the lower of how ball-like the disc is and how clear the name is. | Reasoning in table coordinates gives the height correction and the expected size for free and copes with partly hidden balls better than shapes in the picture. Measured on synthetic photos: spread balls are all found, with a median error under 0.3 % of the table length; a full 15-ball rack is 75 % found; a ball of the cloth's colour is missed or marked uncertain. Real photos will be worse. These are the gaps the stage B detector is for. |
| 2026-11-13 | Photo import in the editor: the chosen file is decoded to pixels in the page (`photo/decode.ts`, longer side capped at 4000 px), `importPhoto` runs on the main thread, and a full-window review dialog shows the photo with the table outline, four labelled corner handles (draggable beyond the photo, movable by keys) and the balls found. Moving a corner finds the balls again. Balls can be renamed, removed and added before "Use these balls" loads them as one undo step with `source: photo`. The photo, its pixels and its object URL live only in the state of the components under `apps/web/src/photo/`. | The hard rule (never upload or persist a photo) is checked three ways: lint in `packages/vision`, a store test that the document holds nothing from the photo, and a browser test that no network request is made and nothing is written to storage or the link. A blob much larger than a ball should look at its place can be read as two balls; the second is marked uncertain. |
| 2026-11-14 | First real photo (a bar table under orange light, one corner out of frame). Four changes came from it. (1) The corners of the playing area are at cushion-nose height, not on the cloth: the camera is recovered from the plane at nose height (`cameraFromCorners`) and the cushion tops and rails are placed at that height. (2) Cloth in shadow is accepted by its hue, for coloured cloths. (3) Left out of the judging of a ball: a 1.5 cm strip of bed along each cushion (the shadow under the overhang), the pockets with their hardware, any long patch of not-cloth joined to the cushions, and the pixels a ball already taken explains (its shadow). (4) Ball colours are judged relative to the colour of the light, read from the brightest pixels on the balls. | Before: 16 balls reported for 8, most of them along the cushions, and the cue ball named as the 1. Treating nose corners as lying on the cloth put far balls about 7 cm too near, and that made the cushion look like a row of balls. After: exactly the 8 balls, 6 named right (orange and maroon are confused under that light). The synthetic renderer draws flat cushions and no cast shadows on cushions, which is why none of this showed earlier; tests with it pass `cornerHeightM: 0`. Costs: a full rack is now 62 % found on synthetic photos (was 75 %), and a ball frozen to a cushion that is not recognised as cloth is lost. The photo is not in the repository. |
| 2026-11-14 | Real pictures are measured with a truth worked out from the marked sights of the table (`packages/vision/test/sights.ts`), not from measured ball positions. The pictures stay outside the repository; they are decoded once to raw pixels with the browser that the end-to-end tests install (`apps/web/scripts/decode-photos.mjs`), and the test that measures them is skipped unless it is pointed at them. | No public set gives ball positions, but pix2pockets marks the 18 sights, which fix the camera. The truth is good to about a centimetre (tested on projected sights with a pixel of noise) and rests on two assumed numbers: sights 3 11/16 in behind the nose (`POOL_SIGHT_SETBACK_M`, unverified) and the rail top at nose height. Which end is baulk cannot be known from sights, so a table found turned end for end counts as found. A JPEG decoder was not added as a dependency. |
| 2026-11-14 | Ball finder changes from the pix2pockets pictures: the face of a far cushion is left out where it has the cloth's hue or is dark; the finder works on the part of the photo that holds the table, at a detail that leaves the farthest ball four pixels of radius; cloth paled by lamp glare is cloth; a disc only just unlike the cloth is not a ball; dark balls taken for shaded cloth are found in a second pass (round dark patches with lit cloth around, the disc moved onto the middle of what it covers); beyond its own disc a ball explains only shadow-dark pixels; the light's colour is read from near-white pixels only; a very dark ball's tint counts less when naming it. | Measured on 231 real pictures with corners given: false balls 3.5 to 0.43 per picture, found 82.6 % to 89.9 %. Every rule was kept only if the synthetic tests still passed and the real figures improved. The row of false balls along the far cushion was the largest single fault: seen from across the table a cushion shows its face, which is darker than the bed. |
| 2026-11-15 | Table finder changes: anything with the cloth's hue joins the cloth area (the dark faces of the far cushions had cut the cushion tops off from the bed); thin attachments of the cloth's colour are removed by wearing the area down three pixels and growing it back; each side is refitted in three passes with narrowing bands, the second fit of each pass leaving out pixels off the first line; when opposite sides are within 20 % of each other in length (little perspective) the longer pair are the long sides, whatever the focal-length fit says. `CUSHION_TOP_DEPTH_M` 0.05 to 0.06 m, measured on the same pictures, and the synthetic renderer now draws that depth. | Table found right without help 61 % to 78.4 %, median corner error 2.2 % to 1.3 % of the length. Seen from above or through a long lens, the focal-length fit had swapped long and short sides in about a dozen pictures. The cushion depth is measured against a truth that rests on the unverified sight setback, and on tournament tables only. Cost: synthetic 95th-percentile position error 0.67 % to 0.80 %. |
| 2026-11-15 | Automatic table finding accepts a table with one corner out of frame (the user's decision, reversing the kickoff rule that all four must be in view). The outline along the photo's edge is left out, the four-sided fit extends the two sides that meet at the hidden corner, and the result is kept only if exactly one corner of the outline is outside the photo, at least half of each of those two sides is in view, and the playing area's corner lies within the room the review screen leaves around the photo (`CORNER_OUTSIDE_SHARE` = 12 %, now also the editor's `PAD_FRACTION`). Otherwise the corners are placed by hand as before. | The user's first real photo had one corner just out of frame and was refused. With this it is found (corners within about 60 px of hand-placed ones on a 1500 x 2000 photo); the balls are then 7 of 8 found with two doubles, against 8 of 8 with hand-placed corners. A synthetic photo with one corner 66 px below the frame gives corners within 3 px. Two corners out, or a side along the photo's edge, is still refused. No change on the pix2pockets set, which has no such pictures. |
| 2026-11-15 | The photo analysis runs in a module Web Worker (`photo/importWorker.ts`, behind `photo/analyser.ts`), started when a photo is chosen and ended when the review closes. The pixels are copied to it once; each re-run sends only the table, ball set and corners. Where a worker cannot start, the same calls run on the main thread. The browser test that guards against uploads now fails on any request with a body, any method other than GET, or any other origin, instead of on any request at all, because the page fetches the worker's own script from the site. | Measured on a 12-megapixel photo in a production build (`apps/web/scripts/measure-photo-speed.mjs`): on the main thread the import took 0.74 s, 2.6 s and 4.1 s with the CPU slowed 1x, 4x and 6x, a frozen page that long; with the worker the page is blocked at most 0.16, 0.62 and 0.96 s at a time (decoding the JPEG and handing over the pixels). Chromium's slow-down may not apply to workers, so the main-thread times are the ones to read against the 8 s limit. The photo still never leaves the page. |
| 2026-11-15 | Stage A review fixes. Hand-placed corners must make a strictly convex figure turning the table's way (a folded figure or three corners in a line had passed). A check that the recovered camera sees the four corners again was tried and not kept: measured corners never fit a camera exactly (up to 82 px at the far end on the user's photo), so it refused good corners. The ball finder now uses the detail it chose (it had worked one block coarser). The photo's pixels are handed over to the worker, not copied, and the review keeps only the photo's size; a re-run that fails says so and blocks "Use these balls". The upload guard allows, after the photo is chosen, only short same-origin GETs of scripts, and fails on any sizeable WebSocket message. `require` and `importScripts` are banned in `packages/vision`. | The camera recovered from four corners is made a true camera (perpendicular axes, one focal length), so when the corners are not exactly those of a table of the given size seen by such a camera, balls far from the camera are placed with some error; placing balls through the homography instead is an open question for stage B. `CUSHION_TOP_DEPTH_M` is one constant for all tables: a custom table cannot set its own cushion depth, which falls short of the rule that every feature works for any custom table; acceptable while it only steers automatic table finding, which the person can always correct by hand. Recorded here as a known limit. |
| 2026-11-15 | A camera recovered from four corners carries the corners' own perspective at their height (`Camera.plane`). `projectPoint` and `imageToTableAtHeight` map points at that height through it, so the corners are honoured exactly, and use the camera only to carry a point along its line of sight to or from another height. Cameras known exactly (the synthetic test cameras) have no such perspective and behave as before. | Four measured corners never fit a pinhole camera with its optical centre in the middle of the photo exactly (82 px off at the far end on the user's photo); before, balls were placed through that compromise camera. With an optical centre 12 % off the middle, balls now land within 4 mm, against several times that through the camera alone (test). Measured: synthetic 95th-percentile error 0.83 % to 0.38 % of the table length; real pictures with nothing given, balls found 88.3 % to 92.6 %, false balls 0.93 to 0.37 per picture, median error 0.42 % to 0.22 %, tables found right 78.4 % to 81.4 %. The truth for real pictures moved too: it now honours the fit of the 18 sights exactly at rail height, which is more faithful to the labels. The doubled far balls on the user's photo with automatic corners remain (three now, from two); they come from a far ball and its shadow forming one stretched patch, not from the camera. |
| 2026-11-15 | In naming, the black ball is compared with how bright it is seen (0.17 of the brightest ball pixels) rather than its paint (0.08), and its tint counts at 0.3 of other balls'. Lighter shade of the cloth's colour now fills a dark-ball disc (the ring around it still judged strictly). | A naming confusion table on the 231 real pictures showed half of the 8 balls named the blue 2 or purple 4 (a black ball mirrors a blue cloth), with the black slot then given to another solid. Named to the group: 83.9 % to 90.4 % with corners given. Most balls still missed were blue balls and the black on blue cloth, alone in the open: found 91.1 % to 92.5 %. Both constants were measured on the set they are judged on. |
| 2026-11-19 | Two phases added with the project owner: Phase 6, the position-play planner, and Phase 7, broadcast-style video overlays (SPEC sections 10 and 11). The planner comes first. | Both were always part of the vision (SPEC section 1) but were outside the build plan. The planner builds directly on the finished physics and needs no new data; the overlays need the project's own clips and benefit from the learned detector of stage B. |
| 2026-11-19 | The planner is a separate package, `packages/planner`, with the physics package's determinism rules; it is handed a shot runner instead of choosing the physics; its search is limited by a count of simulations, not by time; game state lives in the planner panel, not in the document. | A runner keeps the planner's shots identical to what the editor draws, with the debug-panel numbers included, and keeps the planner testable with either model version. A simulation budget makes the route the same on every machine. Keeping game state out of the document leaves the URL format unchanged. |
| 2026-11-19 | "Play the route" is a "Next shot" button that steps through the route one shot per press (continue from the editor's result, then the next shot), each one undo step, rather than playing all the shots in one animation. | Each step stays something the user can look at, play back and undo; the playback controls stay as they are. SPEC section 10 updated. |
| 2026-11-19 | Phase 6 review fixes. The window search capped its first step at the edge limit, so the easiest pots (a hanger with the cue ball close) got a window, and a chance, of 0; it now starts at most half-way and reports the limit when the pot still drops there. Variants share their pot's window for ranking, which overstated some chances (a route showed 34 % for a shot rated 27 %); the shots the search keeps are measured again with their own window, and a test holds the route's chances within 3 points of a rating of the same shots. In eight-ball the game ball counted the opponent's balls; it now counts the own group and itself. The planned speed is capped so the faster speed node is not clamped back to it. Cuts beyond 80 degrees are skipped, as this section says. | Found by the independent review (task 6.12). Two rules tests encoded the old eight-ball count and were corrected. |
| 2026-11-19 | The search reports as best only routes that end where the search really ended: finished racks, routes whose carrying on found no pot (scored with nothing for the next shot), and the routes of the deepest level reached. A route that was carried on is replaced by its continuations. | A route's score ends in the geometric estimate of the next shot, which runs above the simulated chances once kept shots are measured with their own windows: a two-ball 9-ball ending was planned as "pot the 8" alone, scoring higher than "the 8, then the 9". Found by the editor's end-to-end test after the review fixes; pinned in `packages/planner/test/search.test.ts`. The best route reported while searching can now fall in value as it gets deeper (it becomes more honest), so the progress test checks that it gets deeper instead. |
| 2026-11-23 | Video files are read and written with Mediabunny 1.65.2 (MPL-2.0), the project's first runtime dependency outside the editor's React and Zustand, chosen by the project owner after comparing it with the browser's video element and recorder and with writing the file handling ourselves. Safeguards: pinned to an exact version at least two weeks old; reached only through `apps/web/src/video/media.ts` (lint rule); its licence notice in `THIRD-PARTY-NOTICES.md` and on the site; the browser test that fails on any upload covers the video code. | Exact frame times are needed for the Phase 7 timing targets, and phone files (MOV, MP4, rotation, variable frame rates) are the hard part of reading video. MPL-2.0 is compatible with this project's MIT licence as long as Mediabunny is used unmodified and its notices are kept. The physics, tables, vision and planner packages stay free of runtime dependencies. |
| 2026-11-23 | Task 7.4: the video screen (`apps/web/src/video/VideoScreen.tsx`) is loaded with `React.lazy`, and the build puts Mediabunny in a chunk of its own (`build.rolldownOptions.output.codeSplitting`), loaded only with that screen. Vite drops legal comments when it minifies, so `output.comments.legal` is set to keep them: Mediabunny's MPL-2.0 headers stay in its chunk (React's `@license` headers now stay in the main one too). Calibration reuses the photo review (`PhotoReviewDialog` with a `calibration` prop): same corner handles and table finder, no ball editing, and confirming hands over the corners and camera instead of touching the document. | The editor does not download 400 kB of video code it may never use; the licence asks that its notice travel with the code; one corner-handle screen to maintain, not two. |
| 2026-11-23 | `packages/vision` now depends on `@baize/physics` (as section 11 foresaw): the physics fit of a tracked shot (`video/fit.ts`) samples simulated shots. The lint rule allows `@baize/physics` in vision's source, and the lint test that used a physics import as its example of a forbidden package now uses another package. The fit is handed a runner with the editor's own physics, as the planner is. It searches the strike (aim, speed, tip, moment of the hit) by Nelder-Mead in two ways and keeps the better: everything at once from a first guess, and first the cue ball's run to its first contact (aim, speed, hit time, tip height) then everything; the hit time is held between the last frame with the cue ball at rest and the first with it moving. | Physics is a dependency-free package, so vision stays free of outside code. A single search from the first guess fitted a pool shot well but a snooker follow shot badly (speed 19 % off): a later hit with more speed and less follow passes close to the same positions. The bounded hit time and the cue-ball-first stage remove that. On synthetic clips: speed within 3 %, direction within 0.33 degrees, tip height within 0.04; about 600 simulations, 7 to 10 s in Node. |
| 2026-11-23 | Task 7.8: video overlays are drawn with the canvas 2D API rather than by rasterising the editor's SVG, but from the editor's own parts: the themes, `pathColour`, the ball looks, and the table helpers (`cushionPaths`, `pocketCircles`, `markingShapes`, `tableRect`) given a view transform that maps straight to frame pixels. Paths in the picture are the fit's positions sampled every 5 ms and at every event, projected at ball-centre height; the minimap is turned like the table in the clip (a rotation, never a mirror), and its table is drawn once per analysis and theme on an `OffscreenCanvas`. With no document, the minimap's cloth in the "table" theme is the first cloth preset. | The picture is in perspective, which the flat SVG layers cannot draw, and rasterising SVG per frame is slow and asynchronous. Canvas works in a worker and draws a 1080p frame's overlays in about 1 ms in Chromium. |
| 2026-11-23 | Video export has no MediaRecorder fallback: a browser that cannot encode video through WebCodecs gets a plain message (`ClipError` "cannot-encode"). | Every current desktop browser encodes with WebCodecs (section 11). MediaRecorder records only in real time, chooses its own format and drops frames when the page is busy, which is a poor result to offer; the gap is Firefox for Android, which also cannot decode clips, so the video screen cannot work there anyway. |
| 2026-11-23 | Task 7.10: "Open in editor" puts the shot's layout and fitted strike into the document as one `replaceDoc` step (`docWithClipShot` composes `loadLayout` and `setShot`), with `source: { kind: "photo" }`. A chosen shot's video runs from 1 s before its start to 1 s after its end. The preview plays the timeline by decoding the clip in order (as the export does) and says so when it falls behind real time. | The document format has only "manual" and "photo" sources, and adding "video" would need a schema bump for no visible difference; "photo" (from a camera picture) is the nearer meaning. One document change keeps undo to one step without a new store action. |
| 2026-11-26 | Phase 7 review fixes, web side. Every shot span the shot finder reports is kept: `ClipShot` is a union on `fitted`, and a shot the fit cannot explain (or whose simulations all fail) is listed as "could not be fitted", has no overlays and cannot be opened; a shot's overlays end where the next span starts. The balls a fit starts from go through `sanitizeLayout` (cue ball first, so it keeps its place) and that cleaned layout is what the shot stores and "Open in editor" places. Calibration now allows ball editing, and exactly one cue ball is checked before any frame is decoded. Stopping kills the analysis worker at once, even mid-fit. The saved video is capped at 60 fps, the opened shot at the editor's `SPEED_MAX` (with a note), and big clips get a warning (section 11, Limits). | Tracked rest positions can overlap or sit over a pocket, and then the simulator refused every candidate and the shot vanished without a word. Tracking starts from the calibration's balls, so they must be right, and a missing cue ball used to surface only after the whole clip. |
| 2026-11-26 | Phase 7 review fixes in the tracker. A ball is at rest once it has moved less than 3 mm in 0.15 s (over time, not frames). A resting ball's first move takes only a blob about one ball (and its streak) in size and near the ball's colour, which keeps a cue or a hand over it from being taken for it. Start places are refined on the first frame. Hidden balls slow (0.2 m/s per second) and bounce off the cushions; a ball counts as potted only if it vanishes near a pocket within two frames of last being seen; lost balls are looked for again. A blob holds balls by their expected areas (discs and streaks), so a streak is not shared. The fit's strike window starts where the cue ball's first moves point back to, less 30 ms. On the web side: tracked layouts are sanitised before the fit, unfitted shots are kept and shown, Stop ends the worker at once, balls can be edited during calibration, saved videos are capped at 60 fps, and a CI step checks that the build keeps Mediabunny's licence header. | Found by the independent review (task 7.12). A rule that a resting ball moves only once its place shows cloth was tried and dropped: when one ball strikes another, the striker covers the struck ball's place, so the struck ball was not looked for and the two swapped. New tests (a cue lying over the cue ball, a slow shot at 120 fps with camera noise, start places 1.5 cm off) fail on the earlier tracker except the last. |
| 2026-11-28 | Phase 8: the interface gets one token system (`apps/web/src/tokens.css`, docs/DESIGN.md): a near-neutral dark shell with one accent (cue-chalk blue), the side panel in tabs, and the table drawn with SVG gradients (no filters) in the "table" theme only. Print and dark themes stay flat. | The cloth should be the only saturated area, like a table under its lamp. Gradients cost nothing per frame while dragging, unlike SVG filters. Print and dark exports are for paper and slides, where flat drawing reads better and existing exports must not change. |
| 2026-11-28 | Task 8.2: the realistic table look is gated on `ThemeColours.realistic` (table theme only). Ball sphere shading is one colour-independent overlay gradient (white to clear to black) and the contact shadow one more, both defined once per `<svg>` by `TableView` and shared through `BallGradientContext`; a `BallBody` outside a table defines its own. Rail shading uses four mitred strips with a gradient each, cushions one gradient each along their normal. Gradient ids come from `useId`, sanitised. Exports rewrite any absolute `url(...#id)` paint to `url(#id)`. | Shared overlay gradients keep the markup small and cost nothing per frame while dragging; per-colour gradients would multiply defs by ball kinds. Several drawings share a page and exports copy one into a file, so ids must be unique and self-contained. Some browsers report gradient references as page addresses, which would break a saved file. |
| 2026-11-28 | Task 8.3, the shell. Every tab panel stays mounted and is hidden when not chosen (`hidden`), so a planner search, its worker, a custom-table draft and the link-opening effect live on across tabs; the panel scrolls as one element and keeps each tab's scroll place. The photo review and the video screen render into `document.body` (a portal), so they show whatever tab is open. Share makes and copies the link on the first press and opens a popover with the link, its status and Copy link; a link that cannot be opened opens that popover with the problem. The open tab is remembered in localStorage (`baize.panelTab`), a convenience only. Segmented controls are aria-pressed buttons in a named group (as the units toggle already was), not radios. The fonts, tokens and base styles are imported before `App`, so component CSS comes later in the cascade and refines the base. | Unmounting hidden panels would end a running planner search and lose drafts, and the URL loading lived in the share panel. A modal under a `hidden` panel would not show. One press for the common case (copy the link) and the popover for the rest. Aria-pressed groups keep the names tests and assistive tech already use, and need no roving focus. |
| 2026-11-28 | Phase 8 review fixes. An exported SVG gets ids of its own: `scopeIds` prefixes every `id`, `url(#…)` and `href="#…"` inside tags with `b` + the FNV-1a hash of the serialised markup, so two exports inlined in one HTML page never paint with each other's gradients, and the same picture always exports byte for byte the same (no randomness). Measuring is switched off when the Shot tab (which holds its switch) is left; it is UI state, not part of the document. Share keeps one always-present, visually hidden `role="status"` region beside the button; the popover is a non-modal `role="dialog"`. Secondary buttons and segmented controls use `--border-strong` (3:1); hovering a button lightens its border to `--text-faint`. | Phase 8 review findings. |
| 2026-11-29 | Task 8.5, short screens. The shell's layout is chosen by the window's shape: it stacks the table over the panel only when portrait and under 800 px, or under 520 px, never on a short landscape window (a phone on its side, a laptop at 200% zoom), where stacking left the panel with no height at all. Short landscape windows (560 px tall or less) get a one-line top bar and shared-width tabs. The panel is `clamp(16rem, 42vw, 22rem)` and its contents use container queries on `.side-panel-body`, so they follow the panel's width, not the window's. The grid rows have minimum heights (12rem beside, 16rem stacked) and the shell scrolls (`overflow-y: auto`) when even those do not fit, so the panel is never hidden. The same queries apply to the photo/video dialog. | Owner report: unusable on a phone in landscape and at 200% zoom. |
| 2026-11-30 | The photo input has no `capture` attribute. With `capture="environment"` a phone opened the camera only, so a photo already in the gallery could not be imported. Without it the phone's own chooser offers the camera, the photo library and files (the clip input already worked this way). The "single photo through the system camera" decision of 2026-11-11 stands; the camera is still one choice. | Owner report: no way to pick from the gallery. |
| 2026-12-10 | Task 5.12: the ball detector is trained on rendered pictures rather than public sets, which are broadcast and overhead views. `scripts/synth/scenes.ts` builds scenes from Baize's own table, ball-set and rack data (cushion outlines from the editor's `cushionShapes`, the physics' pockets), so labels are exact; `render.py` renders them in Blender 4.3 (Cycles) like a phone photo, in rooms made from CC0 assets (Poly Haven venue photographs projected onto the floor, furniture; Mint people). Assets, renders and labels live outside the repository (`baize-data/synth`); the scripts are not part of any package and nothing in the app depends on them. Training code must be permissive (YOLOX, RF-DETR Nano to Large, D-FINE, or MIT YOLO), not Ultralytics, which is AGPL-3.0 and extends that to trained models. | Owner: public data looked unlike the real use and might hurt the model; owner's reference photos of pub tables. |
| 2026-12-12 | Detector training v2: every labelled source in one set (2,000 rendered, 247 pix2pockets, 33 Instagram screenshots), real pictures cropped to the table, 3-fold cross-validation over the real pictures split by group (same table or match never on both sides), a fixed number of epochs with the final averaged weights kept (no checkpoint picked by its test score), then a final model on every picture. YOLOX-Nano at 960 input, started from the first model. Trained on a free Kaggle GPU (`scripts/synth/kaggle_run.py`). | The app will crop to the table it finds before detecting, so training on table crops matches its use and doubles to triples the size of far balls. With only 33 pictures of the intended kind, a single held-out set would be a handful of pictures; folds test every real picture once. Picking a checkpoint by its test fold would flatter the figures. The screenshots are creators' content used with their permission: they go only to a private Kaggle dataset and never into the repository. |
| 2026-12-13 | Ball style is separate from the ball set: `BallSetSpec.style` (`reds-yellows` or `spots-stripes`, pool-type sets only) and an optional `DocBallSet.style`, stored only when it is not the preset's own. `withBallStyle` swaps the kinds and keeps sizes, masses and restitution, so a UK table keeps its 2 in balls and 1 7/8 in cue ball with numbers on them. Racks and drills are written once in their game's own style and mapped with `restyleBalls` (solids and reds, stripes and yellows, the 8 and the black; reds take the lowest free numbers in order); the 9-ball and 15-ball racks need numbered balls and are not offered with reds and yellows. Switching the style, or the table between pool and UK pool, converts the balls in place as one undo step. The planner infers its game from the style, not from `BallSetSpec.game`. `schemaVersion` 3 adds `y` (`r` or `s`) to the ball set's object form; the migration from 2 passes the payload through, as no style means the set's own. | Owner: UK pub tables are often played with spots and stripes, and any pool table may be. Keeping the style apart from the set avoids a preset per size and style, keeps ball size tied to the table, and lets old links (which have no style) open exactly as before. Mapping groups rather than dropping balls keeps a layout when the style or table changes. |
| 2026-12-13 | Changing the table carries the layout with `carryLayout` (`packages/tables/src/carry.ts`) instead of scaling every position with the playing area. Balls within 2 mm of each other, surface to surface, move as one group: anchored on a ball that sits on a spot the new table also has (within 1 mm), else at the same share of the length and width for the group's centre; inside a group, offsets scale only with the ball size. A ball on its own still keeps its share of the table, or goes to the new spot if it was on one. A rack carried to another table of its game is that table's own rack (to rounding; the snooker pack's 1 mm gap from the pink scales with the ball size). | Owner report: a rack spread apart on a bigger table and was squeezed together on a smaller one. Touching balls are an arrangement, not a set of independent positions; spots are where racks and colours belong on any table. 2 mm takes in the snooker pack and frozen balls but not the drills' deliberate spacing. |
| 2026-12-13 | Without "Show every ball's path", balls other than the cue ball and the first ball hit get no path line at all (they were drawn faint), and a contact between two such balls gets no dot. With it, every path is drawn as strongly as before. The dotted final-position rings are drawn in each ball's own colour, including dark balls (2, 4, 7, 8, black), which get a faint light edge (`ringColours`, the theme's `darkPath` at 45 %) so they still show on dark cloth; the cue ball's ring uses the cue path colour, and on the print theme a light ball's ring uses its stand-in grey. Pocket rings stay. | Owner request: the faint lines cluttered the diagram, and white rings did not say which ball stops where. |
| 2026-12-14 | Task 5.13: photo import finds balls with the trained detector (YOLOX-Nano v2, `apps/web/public/models/ball-detector.onnx`, 4.1 MB, committed) run by ONNX Runtime Web 1.31.1 in the analysis worker; the hand-written finder stays as the fallback. `packages/vision` prepares the model's input (the photo cropped to the table's sights plus 4 %, as the real training pictures were cut, area-resampled to fit 960 px, padded grey 114, ImageNet-normalised) and reads its output (score = objectness x ball score >= 0.4, non-maximum suppression at IoU 0.45, boxes back to photo pixels); it receives the model as a `BallDetector` function and keeps its lint ban on the network. Detected centres are placed and named by the hand-written finder's own code (`placeDetectedBalls`: ray at ball-radius height, kept if on the playing area with half a radius of slack, not in a pocket, apart from better ones; then `nameBalls`, with the detection score as the shape part of the confidence). The worker starts loading the model when the photo reaches it; each run waits for it only after the table has been found, so the download overlaps that search, and at most 12 s from the start of the run, after which the hand-written finder is used (review fix, below). Backend: WASM, one thread (the site is not cross-origin isolated), by default; WebGPU through ORT's JSPI build only when asked for with `?detector=webgpu` and the browser has WebGPU, an adapter and JSPI (review fix, below). A model that cannot be fetched or run leaves the hand-written finder, and the review dialog says which ran (`data-ball-finder`). The upload guard now allows two more same-origin GETs without body: the model and ORT's `.wasm`, by name, and it watches the worker's requests too. | On pix2pockets with corners given, balls found rose from 92.5 % to 97.6 % and false balls fell from 0.34 to 0.01 per picture (docs/DATASETS.md); pix2pockets was in the training set, so this is optimistic. The score threshold barely matters (0.25 to 0.55 within 0.3 points), so 0.4 is kept. ORT's default WebGPU build (`ort.webgpu`, asyncify, 28.7 MB) and the JSEP build (29.5 MB) are over Cloudflare Pages' 25 MiB per file; the JSPI build (17.9 MB) and the plain WASM build (14.8 MB) fit, and `check-build.mjs` now fails on any file over 25 MiB. Browsers with WebGPU but no JSPI (Safari, Firefox) therefore run the model on the CPU. On a laptop the WebGPU path is slower than WASM for one picture (shader setup on every new worker) and at or slightly over the 3 s target (1.94 to 3.03 s). Committing the 4.1 MB model is the simplest way for CI to deploy it; the training data stays outside the repository. Naming still uses colours: the share of balls marked uncertain is the same with either finder (82 %, almost all from naming the exact pool number). |
| 2026-12-14 | Task 5.13 review fixes. (1) The detector is handed to `importPhotoWithDetector` as a promise and waited for only after `locate`; the worker races it against 12 s (`DETECTOR_LOAD_LIMIT_MS`) and a rejection leaves the hand-written finder with its reason, so a stalled download no longer keeps the review busy. (2) **WASM is the default backend**; WebGPU only with `?detector=webgpu` (passed from the page to the worker with the photo). (3) Runs in the worker are queued one at a time, and a run that a newer one replaced while it waited is answered with an error the review ignores, so one ORT session never runs twice at once. (4) A WebGPU run that fails rebuilds the session once on WASM and stays there. (5) The input is made exactly as the training pictures were: build_dataset.py's crop (box of the sights in whole pixels plus `int(4 %)` of its longer side), its shrink to at most 1280 px (INTER_AREA), then YOLOX's bilinear resize to 960; a golden fixture from the training code (`scripts/synth/detector_input_golden.py`) holds it to within one grey level. If the worker itself dies, the review shows its existing "could not be analysed" message: the page handed the photo's pixels to the worker and has no copy to fall back with. | WebGPU was not shown to be faster: on the project's laptop it took 1.94 to 3.03 s against 1.41 s on WASM in one session (each import starts a new worker and the GPU shaders are set up again), and 1.93 s against 2.46 s in another, when the machine was slower; the phone time on WASM (about 7.7 s) is an extrapolation without the first download, not a measurement; and iPhones, Safari and Firefox have no JSPI, so they take the WASM path anyway. The time limit is generous enough that a slow phone network still gets the detector on the first import in most cases, and a later run (a corner moved) uses it once it has arrived. Matching the training pipeline step by step removes a doubt about results that depend on the resampling; it costs one more pass over the cropped photo. Keeping a copy of the photo on the page so that a dead worker could be replaced would double the memory a 12-megapixel photo takes, which is what handing it over avoided. |
| 2026-12-17 | Task 5.13, second round of review fixes. (1) The crop the detector runs on boxes the corners of the rectangle the sights lie on, not the sights themselves: the real training pictures were cut around the hull of their labelled sights, which leaves out those corners, so in perspective the browser's crop is a little larger than training's. (2) The shrink before YOLOX's resize sizes the picture with Python's round-half-to-even, as build_dataset.py does (a 2560 x 1441 crop becomes 1280 x 720, not 721). (3) Each run of the model must settle within 30 s (`DETECTOR_RUN_LIMIT_MS`); a run that does not is given up and so is the detector, whose session may still be busy, so later runs use the hand-written finder at once. The run queue continues after a failed job (`queue.then(job, job)`). The time limits and the queue live in `apps/web/src/photo/workerQueue.ts`, tested with fake timers. (4) The photo import's lint also bans `WebTransport`, `RTCPeerConnection` and `window.open` / `self.open`. | A tighter crop can cut a corner pocket, and balls in its jaws, out of view; the larger one only makes the balls a little smaller in the model's input (not measured). A lost WebGPU device can leave a run pending for good, which would have kept every later run, and the review, waiting. |
| 2026-12-22 | Installable, offline editor (9.1): a hand-written service worker, filled in with the list of built files by a small Vite plugin (`apps/web/pwa/`). The page is taken from the network first (4 s, then the stored copy), hashed files from the store, and the ball finder's model and runtime are stored only once used, in a cache of their own that survives releases which do not change them. No `skipWaiting`. A file answered with the page (how the host answers a missing file) fails the install and is never handed out, and the model's address carries a hash of its contents. The link preview's address comes from a build variable, `SITE_URL`. | A library (Workbox) would be a new dependency for about 60 lines. Network first means an online visit shows the newest page unless the network stalls or the host fails; not taking over open pages means they never miss a script of their own version. Only files named in the lists are stored, so a photo or clip never can be. Chat apps need the picture's full address, and the site's address is not kept in the repository. |
| 2026-12-22 | My diagrams (9.2) are kept in `localStorage` as the text of their links, not as documents. Saving under a name that exists replaces it, and the button says so; deleting has an undo; unreadable contents are put aside instead of written over. The tabs Import and Export are now called Open and Save (their ids are unchanged). The welcome card (9.3) is shown once per browser, never over an opened link, and not to someone the browser already knows. | A link already carries its version and goes through the migrations, so saved diagrams stay readable as shared ones do, with no second format to keep. A diagram is about 1 kB, so `localStorage`'s few megabytes hold thousands. People look for saved work under Open and Save. |
| 2026-12-22 | Saving a shot as a video (9.4, the stretch task 4.6 taken up again): `apps/web/src/shotVideo/`. The editor's own components are drawn once out of sight and taken apart into the empty table and one small picture per ball; frames place those pictures and draw the paths' exact curves up to that moment, and Phase 7's writer (`video/media.ts`) encodes them at 60 fps. Two shapes: the diagram's own, and 9:16 with the table upright. | Drawing the SVG again for every frame would be tens of times slower, and drawing the table a second time in canvas code would drift from the editor's look. Joining the sampled positions with straight lines would cut the corners at cushions; the curves do not. Creators post upright video. |

