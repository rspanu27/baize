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
| `indirect.ts`  | Kicks and banks off one or two cushions, combinations of two or three balls and caroms, where the direct pots are poor: mirrored lines give a first aim, the simulator corrects it, and each way of playing the shot has its own window measured.                                                                                                                                                          |
| `position.ts`  | What a position is worth. `runValue`, for routes: the best next pot and the whole run after it, each later ball with the chance it has once the cue ball is reasonably placed, so open balls count for a position and stuck ones against it. `positionValue`, for safeties and ratings: the best next direct pot alone. Both use the geometric estimate, widened by the measured `GEOMETRIC_WINDOW_SCALE`. |
| `search.ts`    | The search: carries on the most promising route, and corrects the estimate of the rest of the run by what is found there. The best shots are improved by small steps in speed and tip, and judged over the player's errors in speed, tip height and aim together.                                                                                                                                          |
| `inhand.ts`    | Where to put a cue ball in hand: places behind the balls that are on, within the area the game allows, ranked by `runValue`; the search plays from the best six that lie apart.                                                                                                                                                                                                                            |
| `safety.ts`    | Safeties scored by what the opponent is left, over speed errors and the same aim errors as for pots.                                                                                                                                                                                                                                                                                                       |
| `rate.ts`      | Rating of a hand-set shot, with the window searched around the user's own aim.                                                                                                                                                                                                                                                                                                                             |
| `levels.ts`    | Player levels: aim, speed and tip-height error spreads (UNVERIFIED estimates).                                                                                                                                                                                                                                                                                                                             |
| `execution.ts` | How hard a stroke is apart from its geometry: power, spin and a cue raised over a cushion or a ball widen the aim error, and tip heights too low for the cue are left out; centre ball always counts as in reach (UNVERIFIED sizes).                                                                                                                                                                       |

Measured (2026-12-24, Node, development machine), ten random layouts each of a full table (15 reds
and the colours, or 15 pool balls); median, and the worst in brackets:

|                            | First route   | 3-shot route  | Longest step |
| -------------------------- | ------------- | ------------- | ------------ |
| Pool, 9 ft                 | 0.3 s (0.5 s) | 0.7 s (1.3 s) | 39 ms (67)   |
| Snooker, 12 ft             | 0.3 s (0.4 s) | 0.9 s (1.1 s) | 32 ms (48)   |
| Pool, ball behind the line | 0.2 s (0.4 s) | 1.8 s (2.0 s) | 36 ms (61)   |
| Snooker, ball in the D     | 0.3 s (0.3 s) | 2.0 s (2.5 s) | 25 ms (44)   |

Pot chances against replays with the player's errors: mean gap 0.03 per bin.

### Is the advice good?

`test/playout.ts` is a yardstick: a simulated player follows the advice with errors, and what counts
is what goes down. Against the planner before phase 10, over whole visits of up to 8 shots (70
random layouts with a pot on, 6 tables, 4 player levels, 2 shots ahead; new minus old, with the
standard error):

|                        | Old  | New, `humanErrors`   | Old   | New, `plainErrors`   |
| ---------------------- | ---- | -------------------- | ----- | -------------------- |
| Nine-ball (24), balls  | 2.39 | 2.43 (+0.03 ± 0.10)  | 2.99  | 2.85 (-0.13 ± 0.11)  |
| Eight-ball (24), balls | 2.23 | 2.59 (+0.36 ± 0.15)  | 2.94  | 3.04 (+0.10 ± 0.16)  |
| Snooker (22), points   | 8.82 | 10.39 (+1.57 ± 0.60) | 13.40 | 13.39 (-0.01 ± 0.80) |

So it is better in eight-ball and snooker for a player whose accuracy suffers from power, spin and
an awkward bridge about as much as `humanErrors` assumes, and no different for one to whom every
stroke is as easy. Nobody has measured real players for this project. First shots promised 84 % and
made 82 % with `humanErrors`; the old planner promised 87 % and made 80 %.

### Kicks, banks, combinations and caroms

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
- The 9 by a combination is worth the whole rack, while the rest of a run is an
  estimate on the cautious side, so in close cases the combination may still be favoured.

## Not modelled

Shots off three or more cushions, combinations of four or more balls, kicks into combinations and
caroms off a cushion; rules beyond the basic fouls (push-outs, free balls); that a foul gives the
opponent the cue ball in hand; the opponent's reply beyond their next pot (safeties).
