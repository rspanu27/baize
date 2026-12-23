# @baize/planner

Position-play planner for Baize (SPEC section 10, ARCHITECTURE section 10): given a layout, it
searches over shots with the simulator for a route through the balls (which ball, which
pocket, how to hit it, where the cue ball should stop), suggests safety shots when no pot is
reasonable, and rates a shot set up by hand.

- Depends only on `@baize/physics` and `@baize/tables`; no runtime dependencies of its own.
- Deterministic like the physics (lint-enforced): no randomness, no clocks, no `Math`
  transcendentals. The search is limited by a count of simulator calls, not by time, so the
  same input gives the same route on every machine.
- It does not choose the physics. The caller hands it a `ShotRunner`, `(balls, shot) =>
SimResult`; the editor builds one with `editorRunner` in `apps/web/src/sim/simulator.ts`,
  so planned shots are exactly what the editor draws.

## Use

```ts
import { PLAYER_LEVELS, defaultGameState, planRoute, rateShot } from "@baize/planner";

const input = {
  table, // TableSpec
  balls, // { id, kind, x, y, radiusM, massKg }[]
  cueBallId: "cue",
  state: defaultGameState(ballSet, balls), // or e.g. { game: "nine-ball" }
  level: PLAYER_LEVELS[1], // club player
  cloth, // { slidingFriction, rollingResistance }
  run, // ShotRunner
};
const { best, safeties } = planRoute(input); // or iterate planRoutes(input) for progress
// best.steps[k]: { kind: "pot", targetId, via?, pocketId, shot, chance, value, result, cueStop }
// targetId is the ball potted; via is absent for a direct pot, else { kind: "kick" },
// { kind: "bank" } or { kind: "combination", firstBallId }.
const rating = rateShot(input, { aimAngleRad, speedMps, tipOffset });
```

## How it works

| Module         | What it does                                                                                                                                                                                                                                                                                                                                                                                               |
| -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `rules.ts`     | Balls on, values, the basic fouls judged from a `SimResult`, the next state, snooker respotting.                                                                                                                                                                                                                                                                                                           |
| `geometry.ts`  | Pocket targets, ghost ball, blocked lines, cut, and the straight-line aim window.                                                                                                                                                                                                                                                                                                                          |
| `shots.ts`     | Pot candidates: aim refined with the simulator until the object ball leaves along the pocket line, the window of aims that pot found by bisection, then variants of speed and tip, each played at three speeds for the player's speed error.                                                                                                                                                               |
| `indirect.ts`  | Kicks and banks off one cushion and two-ball combinations, where the direct pots are poor: mirrored lines give a first aim, the simulator corrects it, and each way of playing the shot has its own window measured.                                                                                                                                                                                       |
| `position.ts`  | What a position is worth. `runValue`, for routes: the best next pot and the whole run after it, each later ball with the chance it has once the cue ball is reasonably placed, so open balls count for a position and stuck ones against it. `positionValue`, for safeties and ratings: the best next direct pot alone. Both use the geometric estimate, widened by the measured `GEOMETRIC_WINDOW_SCALE`. |
| `search.ts`    | The search: carries on the most promising route, and corrects the estimate of the rest of the run by what is found there. The best shots are improved by small steps in speed and tip, and judged over the player's errors in speed, tip height and aim together.                                                                                                                                          |
| `safety.ts`    | Safeties scored by what the opponent is left, over aim and speed errors.                                                                                                                                                                                                                                                                                                                                   |
| `rate.ts`      | Rating of a hand-set shot, with the window searched around the user's own aim.                                                                                                                                                                                                                                                                                                                             |
| `levels.ts`    | Player levels: aim, speed and tip-height error spreads (UNVERIFIED estimates).                                                                                                                                                                                                                                                                                                                             |
| `execution.ts` | How hard a stroke is apart from its geometry: power, spin and a raised cue widen the aim error, and tip heights the cue cannot reach over a cushion or a ball are left out (UNVERIFIED sizes).                                                                                                                                                                                                             |

Measured (2026-12-22, Node, development machine): a 3-shot route on the benchmark layouts in
0.4 to 2.0 s; a full snooker table (15 reds and the colours) in 2.4 s with the first route
after 0.35 s. Pot chances against replays with the player's errors: mean gap 0.03 per bin.

### Kicks, banks and combinations

They are looked for only where no direct pot is at least 0.4 likely (measured in its own window), or
for a ball worth more than any direct pot (in nine-ball, the 9 off the ball on) whose estimated
chance times value also beats the best direct pot's, and the best four by the geometric estimate
go to the simulator in four ways each. On random layouts they beat the best direct pot in 94 of
182 positions below 0.4 and in 35 of 298 above it, where they added only 0.01 to the chance; see
`DEFAULT_INDIRECT_OPTIONS`. A direct pot of the same expected value is kept. Their chances against
replays with the player's errors: mean gap 0.02 to 0.04, per bin and per shot.

- Combinations follow the rules: the ball hit first is on, and the ball potted is legal and scores
  (red onto red in snooker, own group onto own group in eight-ball, any ball in nine-ball and
  straight pool; never the 8 or black early).
- The value of the position a shot leaves (`position.ts`) and what a safety leaves the opponent
  still count direct pots only.
- The chance is as good as the simulator's cushions: a player who misjudges the rebound of a real
  table, or a table whose cushions differ from the model, does worse on kicks and banks.
- The 9 by a combination is worth the whole rack, while a run is counted three shots deep, so with
  many balls left the combination is favoured over a run that would go further.

## Not modelled

Shots off two or more cushions, combinations of three or more balls and kicks into combinations;
caroms (the cue ball off one ball onto another); rules beyond the basic fouls (ball in hand,
push-outs, free balls); the opponent's reply beyond their next pot (safeties).
