# Baize

A shot diagram editor for pool and snooker that runs in the browser, with a real physics engine
underneath. Place the balls on a correctly scaled table, set up a shot (aim, where the tip hits
the cue ball, speed) and see where every ball goes: cut angles, throw, the cue ball's path after
contact, cushion rebounds and the effect of spin. Works for any table size and cloth.

Everything runs on your device. There is no server, no account and no tracking, and photos and
videos you import are never uploaded or stored.

## What it does

- **Editor:** drag balls, snap them to spots and racks, undo and redo. Readouts for the cut angle,
  angles between lines, distances and how far the cue ball travels.
- **Any table:** snooker 12, 10 and 6 ft; pool 9, 8 and 7 ft; UK blackball 7 and 6 ft; Chinese
  8-ball. Or enter your own table's size, ball size and pocket widths. Cloth colour and speed are
  settings too, and the speed changes the physics.
- **Physics:** an event-based simulator. Instead of stepping time, it works out exactly when the
  next collision, pocket or change from sliding to rolling happens, so fast balls never pass
  through each other and the same shot always gives the same result. It models throw, squirt,
  spin off the cushions and snooker cloth nap.
- **Playback:** animate the shot in real time or slow motion.
- **Sharing and export:** the whole diagram is stored in the link, so sharing the link shares the
  diagram. PNG and SVG export in three looks (table colours, print, dark), plus built-in drills.
  The shot can be saved as a video too, wide or upright for a phone.
- **On your device:** save diagrams by name in the browser, install Baize as an app, and use it
  with no network.
- **Photo import:** take or choose a photo of your table, and the table and balls are found and
  placed in the editor for you to check and correct. The balls are found by a small trained
  detector that runs in the browser (falling back to hand-written image analysis if it cannot
  load).
- **Position-play planner:** given a layout, it searches with the simulator for a route through
  the balls (which ball, which pocket, how to hit it and where the cue ball should stop) for
  snooker break-building and pool runouts, with kicks, banks, combinations and caroms where no
  direct pot is good, and suggests safeties when nothing is on. It can also
  rate a shot you set up yourself.
- **Video overlays:** load a clip of a shot from a still camera, and the balls are tracked and
  broadcast-style graphics are drawn over it (trails, ghost ball, minimap, speed, slow motion).
  The result is saved as a new video, in Chromium-based browsers for now.

## Status

Work in progress. The editor, physics, playback, planner and video overlays are built and
tested. Still to do:

- Photo import and video tracking have been measured on public and synthetic pictures and on
  clips of one real table, not yet on photos or on clips of other tables.

The task board is [docs/TASKS.md](docs/TASKS.md) and the progress log is
[docs/PROGRESS.md](docs/PROGRESS.md).

## Run it

Needs Node 22 or newer and pnpm.

```sh
pnpm install
pnpm --filter web dev
```

Then open the address Vite prints.

## Develop

| Command                              | What it does                                |
| ------------------------------------ | ------------------------------------------- |
| `pnpm check`                         | typecheck, lint and tests for every package |
| `pnpm --filter @baize/physics test`  | physics tests only                          |
| `pnpm --filter @baize/physics bench` | simulation benchmarks                       |
| `pnpm --filter web test:e2e`         | browser tests (Playwright)                  |
| `pnpm build`                         | production build                            |

### Layout

| Path               | What it is                                                                                             |
| ------------------ | ------------------------------------------------------------------------------------------------------ |
| `packages/physics` | the simulator; no runtime dependencies, deterministic, SI units ([README](packages/physics/README.md)) |
| `packages/tables`  | table, ball, pocket and cloth presets with a source for every number, markings, racks, drills          |
| `packages/vision`  | photo and video analysis in the browser ([README](packages/vision/README.md))                          |
| `packages/planner` | the position-play planner ([README](packages/planner/README.md))                                       |
| `apps/web`         | the editor (Vite, React, SVG)                                                                          |
| `scripts/synth`    | rendered training pictures and training for the ball detector and the ball namer                       |

The physics package can be used on its own in other projects. See its README for an example.

### Documents

- [docs/SPEC.md](docs/SPEC.md): what Baize is meant to be, phase by phase.
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): how it is built, and a log of design decisions.
- [docs/DESIGN.md](docs/DESIGN.md): the interface's design system.
- [docs/DATASETS.md](docs/DATASETS.md): the data used for photo import and its licences.
- [docs/CAPTURE.md](docs/CAPTURE.md) and [docs/CAPTURE-VIDEO.md](docs/CAPTURE-VIDEO.md): how to
  take photos and film clips for measuring photo import and tracking.
- [docs/DEPLOY.md](docs/DEPLOY.md): deployment.

## References

The physics follows Leckie and Greenspan's event-based approach (2006). The editor uses
Mathavan, Jackson and Parkin's (2010) cushion model, with Han's (2005) as a simpler option, and
draws on Dr. Dave Alciatore's work on throw, squirt and cloth friction. The open-source
simulator [pooltool](https://github.com/ekiefl/pooltool) was a design reference and was used to
check the cushion models. No code was copied from it.

## Thanks

The ball detector, and the small network that names the balls, learned partly from pictures that
others made:

- **Nguyen Baylatry** ([@nguyenbaylatrypool](https://www.instagram.com/nguyenbaylatrypool/)) and
  **Bralen Martin** ([@traveling.pool.hustler](https://www.instagram.com/traveling.pool.hustler/)),
  who let us use screenshots of their Instagram posts. Besides the project owner's own
  videos they are the only real phone-height pictures used.
- The authors of **pix2pockets** (Technical University of Denmark), whose labelled
  [8-Ball Pool set](https://universe.roboflow.com/bachelorthesis/8-ball-pool-l530o)
  ([paper](https://arxiv.org/abs/2504.12045), [project page](https://pix2pockets.compute.dtu.dk/))
  is licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). For the detector its labels were
  reduced to one class ("ball") and its pictures cropped to the table for training; none of its
  pictures is in this repository or on the site.

The detector is a YOLOX-Nano ([YOLOX](https://github.com/Megvii-BaseDetection/YOLOX), Apache-2.0,
Megvii) fine-tuned from YOLOX's own published weights. See
[docs/DATASETS.md](docs/DATASETS.md) for how it was trained.

## Licence

MIT, see [LICENSE](LICENSE). Third-party software used by the web app, the ball detector's
model, and their licences are listed in [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).
