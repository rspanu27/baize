# Third-party notices

Baize is released under the MIT License (`LICENSE`). Its packages `physics`, `tables`,
`vision` and `planner` have no third-party runtime dependencies (they depend only on each
other: `vision` and `planner` on `physics` and `tables`). The web app (`apps/web`) includes:

| Software              | Version                     | Licence     | Source                                   | Used for                                  |
| --------------------- | --------------------------- | ----------- | ---------------------------------------- | ----------------------------------------- |
| React, React DOM      | see `apps/web/package.json` | MIT         | npm                                      | the editor                                |
| Zustand               | see `apps/web/package.json` | MIT         | npm                                      | the editor's store                        |
| Mediabunny            | 1.65.2 (pinned)             | MPL-2.0     | <https://github.com/Vanilagy/mediabunny> | reading and writing video files (Phase 7) |
| Geist, Geist Mono     | 5.3.0 (pinned)              | OFL-1.1     | <https://github.com/vercel/geist-font>   | the interface's fonts (Phase 8)           |
| Lucide (lucide-react) | 1.72.0 (pinned)             | ISC (+ MIT) | <https://github.com/lucide-icons/lucide> | the interface's icons (Phase 8)           |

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
