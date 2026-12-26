# Third-party notices

Baize is released under the MIT License (`LICENSE`). Its packages `physics`, `tables`,
`vision` and `planner` have no third-party runtime dependencies (they depend only on each
other: `vision` and `planner` on `physics` and `tables`; `vision`'s tests use ONNX Runtime Web
to run the ball detector). The web app (`apps/web`) includes:

| Software                                          | Version                     | Licence                                    | Source                                          | Used for                                  |
| ------------------------------------------------- | --------------------------- | ------------------------------------------ | ----------------------------------------------- | ----------------------------------------- |
| React, React DOM                                  | see `apps/web/package.json` | MIT                                        | npm                                             | the editor                                |
| Zustand                                           | see `apps/web/package.json` | MIT                                        | npm                                             | the editor's store                        |
| Mediabunny                                        | 1.65.2 (pinned)             | MPL-2.0                                    | <https://github.com/Vanilagy/mediabunny>        | reading and writing video files (Phase 7) |
| Geist, Geist Mono                                 | 5.3.0 (pinned)              | OFL-1.1                                    | <https://github.com/vercel/geist-font>          | the interface's fonts (Phase 8)           |
| Lucide (lucide-react)                             | 1.72.0 (pinned)             | ISC (+ MIT)                                | <https://github.com/lucide-icons/lucide>        | the interface's icons (Phase 8)           |
| ONNX Runtime Web                                  | 1.31.1 (pinned)             | MIT (+ the notices of the libraries in it) | <https://github.com/microsoft/onnxruntime>      | running the ball detector (task 5.13)     |
| Ball detector model (`models/ball-detector.onnx`) | v2 (2026-12-13)             | Apache-2.0 (YOLOX)                         | <https://github.com/Megvii-BaseDetection/YOLOX> | finding balls in a photo (task 5.13)      |

## Mediabunny (MPL-2.0)

Copyright (c) 2026-present, Vanilagy and contributors. Licensed under the Mozilla Public License,
version 2.0. Baize uses it **unmodified**. The MPL's conditions that apply here:

- Its licence and copyright headers stay in its files (the production build keeps `/*!`
  comments; `apps/web/scripts/check-build.mjs` checks every build in CI).
- Recipients of the built site are told where its source is: the site serves
  `third-party-notices.txt` (from `apps/web/public/`) with this notice and the full licence
  text, linked from the editor.
- Changes to Mediabunny's own files would have to be published under the MPL. Baize makes none;
  it is reached only through `apps/web/src/video/media.ts` (enforced by lint), so it can be
  replaced by anything that provides that interface.

## Geist and Geist Mono (OFL-1.1)

Copyright 2024 The Geist Project Authors. Licensed under the SIL Open Font License, version 1.1,
through the npm packages `@fontsource-variable/geist` and `@fontsource-variable/geist-mono`
(5.3.0). The OFL's conditions that apply here:

- The font files Baize serves are Fontsource's WOFF2 builds, subset by script (Latin, Cyrillic
  and so on) from the original fonts. Under the OFL that makes them a Modified Version, which the
  licence permits. Geist declares no Reserved Font Name, so keeping the name is allowed. Baize
  itself changes nothing in the files.
- The copyright notice and the full licence text go with the fonts: the site serves them in
  `third-party-notices.txt`.
- The fonts are bundled with the app, never sold by themselves.

## Lucide (ISC, some icons MIT)

Copyright (c) 2026 Lucide Icons and Contributors, under the ISC License; the icons derived from
Feather are also under the MIT License (Copyright (c) 2013-present Cole Bemis). Both notices, in
full, are in `third-party-notices.txt`. Baize uses the icons unmodified.

## ONNX Runtime Web (MIT)

Copyright (c) Microsoft Corporation, under the MIT License. Baize uses the npm package
`onnxruntime-web` 1.31.1 unmodified, in the photo import's worker (`apps/web/src/photo/detector.ts`),
with two of its WebAssembly builds: the plain one (CPU) and the JSPI one (WebGPU); the site serves
only these two. Its licence header stays in the built worker. The WebAssembly is compiled from
ONNX Runtime together with libraries listed in ONNX Runtime's own ThirdPartyNotices.txt. That
file is in the repository, unchanged, as
[`apps/web/public/onnxruntime-third-party-notices.txt`](apps/web/public/onnxruntime-third-party-notices.txt)
(from [microsoft/onnxruntime, tag v1.31.1](https://github.com/microsoft/onnxruntime/blob/v1.31.1/ThirdPartyNotices.txt))
and served with the site; the served notices give ONNX Runtime's MIT text and point to it, and
`check-build.mjs` fails a build without it.

## The ball detector model (Apache-2.0)

`apps/web/public/models/ball-detector.onnx` is a YOLOX-Nano network (YOLOX, Copyright 2021 Megvii,
Base Detection, Apache License 2.0). Its training started from the YOLOX-Nano weights that
Megvii publishes with YOLOX. **Changes:** the class layer was replaced by one class ("ball") and
the whole network was trained further on Baize's own rendered pictures and the real pictures
below (`scripts/synth/train_yolox.py`, `scripts/synth/kaggle_run.py`; docs/DATASETS.md), then
exported to ONNX. The Apache License's full text is in the served notices.

The small network that names the balls, `apps/web/public/models/ball-namer.onnx`, is Baize's own
(`scripts/synth/train_namer.py`), trained from nothing on squares cut from the pictures below and
from the project owner's own videos; it is under this repository's MIT licence.

Pictures the two were trained on, none of which is in this repository or on the site:

- Rendered pictures made by Baize from CC0 assets (Poly Haven, Mint): no conditions.
- **pix2pockets**, "8-Ball Pool" set by the pix2pockets authors (Technical University of
  Denmark), <https://universe.roboflow.com/bachelorthesis/8-ball-pool-l530o>, licensed under
  CC BY 4.0 (<https://creativecommons.org/licenses/by/4.0/>). Changed for training: classes
  merged into one ("ball"; the namer keeps cue, black, solid and striped), the sights dropped,
  pictures cropped to the table.
- Screenshots of Instagram posts by **Nguyen Baylatry** (@nguyenbaylatrypool) and **Bralen
  Martin** (@traveling.pool.hustler), used with their permission. Thank you both.
