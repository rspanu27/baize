# Baize design

How Baize looks and feels. Tokens live in `apps/web/src/tokens.css`. The table drawing's colours live in `apps/web/src/view/theme.ts`.

## 1. Idea

**A table under its lamp.**
- The shell is near-black and almost neutral.
- The cloth is the only large saturated area on the screen.
- The interface is quiet, dense and precise, like a pro creative tool. It is not a website.
- One accent colour: cue-chalk blue (`--accent`). It marks primary actions, selection, focus and the active tab. Nothing else is blue.
- Never violet.

## 2. Shell

- **Top bar** across the page:
  - Brand mark and wordmark.
  - Undo and Redo as icon buttons with labels for screen readers.
  - The playback controls.
  - Share as the one primary button, on the right.
- **Table area** on the left. It takes all the remaining space; the page itself never scrolls.
- **Side panel** on the right, about 22 rem wide, organised in tabs:
  - **Balls:** add a ball, remove and clear, racks, drills.
  - **Shot:** the shot panel, the measuring tool and readouts.
  - **Plan:** the planner.
  - **Table:** table, ball set, cloth, units.
  - **Open** (id `import`): my diagrams, photo and video.
  - **Save** (id `export`): save on this device, look, picture, video, debug.
  - Each tab has an icon and a visible label.
  - Each tab is a `role="tablist"` with arrow-key movement, and its panel scrolls on its own.
  - The physics note and the licence line sit at the foot of the panel.
- **Phone held upright (under 800 px and portrait, or under 520 px):** the table on top at full width and the tabs below it. The tab strip scrolls sideways if needed, and the panel takes the rest of the height (at least 16rem; on a smaller window the shell scrolls).
- **Short screens (landscape, 560 px tall or less):** a phone on its side or a laptop at 200% zoom. The layout is picked by the window's shape, not its width: stacking a narrow, short window leaves no height for the panel. So the table stays beside the panel, and:
  - The top bar is one line: the mark without the wordmark, Undo/Redo, the playback controls (they wrap inside their cell only when they must, with "Continue" short), and Share as an icon. The wordmark and Share's label stay as accessible names.
  - The tabs are lower and share the panel's width, so none is cut off.
  - The table area and the panel have tighter padding.
- **Panel width:** `clamp(16rem, 42vw, 22rem)`, beside the table and in the photo/video dialog. Panels lay themselves out by the panel's own width (`.side-panel-body` is a size container). In a narrow panel the aim nudges go to two rows, the export buttons stack, and segmented choices wrap instead of being cut off.

## 3. Components

All of them use the tokens; none uses a raw colour.

- **Buttons:** three kinds only.
  - **Primary:** accent fill.
  - **Secondary:** `--surface-2` with a border.
  - **Ghost:** no fill, used for icon buttons.
  - All share one height (`--control-h`), radius `--radius-md` and weight 500.
  - On hover the button gets lighter. On press it moves down 1 px and gets darker.
  - Disabled is 45 % opacity with no hover.
- **Segmented control:** for two to four choices (speed, units, theme, path line). It replaces selects where every option fits.
- **Fields:**
  - The label sits above the field, never only as a placeholder.
  - The field is `--surface-2` with a border, and gets an accent border on focus.
  - The error sits under its own field in `--danger`.
- **Sliders:** an accent track fill and a round thumb. Their value is shown in mono with tabular figures.
- **Sections inside a tab:** a small heading in `--text-muted`, 12 px, weight 600, small caps tracking, with `--space-5` between sections. No boxes inside boxes.
- **Readouts:** a label and value grid. Values are in `--font-mono` with tabular figures.
- **Icons:** Lucide, 16 px in buttons and 18 px in tabs, stroke 1.75. Never emoji.
- **Focus:** a 2 px `--focus` outline offset by 2 px on every control, shown on `:focus-visible`.
- **Motion:** only colour, opacity and 1 px moves, taking `--dur-fast` or `--dur-med`. Nothing moves under reduced motion.

## 4. Table drawing ("table" theme)

The table drawing aims to look like a real table seen from above, lit from above, while keeping every dimension exact. All of it is drawn with SVG gradients only: no filters, so dragging stays at 60 fps.

- **Rail:** wood, with a gentle gradient across its width. Its outer edge is lighter and its inner edge darker where it meets the rubber. There is a thin bevel line on the outer edge.
- **Cushions:** a gradient from the nose, slightly lighter, to the back, darker, oriented by each cushion's normal. There is a thin light line along the nose.
- **Cloth:** the document's colour, with a soft radial "lamp" gradient: about 6 % lighter at the centre and about 10 % darker at the corners.
- **Pockets:** a radial gradient into black, with a dark rim ring.
- **Sights:** pearl-coloured diamonds on pool and blackball tables, and dots on snooker tables, with a faint shading.
- **Balls:**
  - Shading: a highlight in the top left and darker at the rim.
  - A soft contact shadow on the cloth, drawn as a radial-gradient ellipse offset slightly down and right.
  - Number discs stay legible.
- **Print and dark themes:** flat, as before. Exports from those themes must not change.

## 5. Rules

- No new runtime dependency without a licence entry in `THIRD-PARTY-NOTICES.md` and `apps/web/public/third-party-notices.txt`.
- Contrast is at least 4.5:1 for text and 3:1 for control borders and icons.
- Touch targets are at least 44 px on coarse pointers.
- Layout is checked at 1440, 1024, 768 and 390 px wide.
