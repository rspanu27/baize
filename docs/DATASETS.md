# Public photo datasets for the photo import

Survey of 2026-11-14, made to see whether public data can stand in for the project's own
labelled photos (task 5.10) while those are being collected. Every entry was opened and a
sample of its pictures looked at. Only pix2pockets has been downloaded, to a folder outside
the repository; no image from any of these sets is in the repository.

## Result in one paragraph

No public set matches what the photo import receives: one phone photo of a whole table,
taken by a player standing at it, in an ordinary room. What exists is of three kinds:
frames from television broadcasts, pictures from a fixed camera above one table, and
close-ups of balls. One set (pix2pockets) is useful for **testing** the import, because it
has whole tables from many angles and carries the diamonds of the table, which give the
true position of every ball. Two more are useful for **training the naming of balls**.
None removes the need for the project's own photos; they reduce how many are needed.

## The sets

| Set | Pictures | Labels | Licence shown | What the pictures are | Use here |
|---|---|---|---|---|---|
| [pix2pockets, "8-Ball Pool"](https://universe.roboflow.com/bachelorthesis/8-ball-pool-l530o) ([paper](https://arxiv.org/abs/2504.12045), [project page](https://pix2pockets.compute.dtu.dk/)) | 247 (195 in the paper, plus pictures of the same layouts from top, front and diagonal) | Boxes: Dot (diamond), Cue, Black, Solid, Striped | CC BY 4.0 | Frames from videos of professional 8-ball events; blue and green cloths, many camera angles, whole table in view | **Test set for geometry and for finding balls.** Naming only to the level cue / black / solid / striped |
| [Pool Doublecam](https://universe.roboflow.com/bachelorthesis/pool-doublecam) (same authors) | 52 | Same five classes | CC BY 4.0 | The same tables from two angles | Check that two views of one layout give one answer |
| [pool ball detection (Ben Gann)](https://universe.roboflow.com/ben-gann-lscqy/pool-ball-detection) | 986 | Boxes: 1 to 15, cue | CC BY 4.0 | Phone photos, but mostly close-ups: balls in trays and racks, a few on a table | **Training the naming of numbered balls** |
| [Pool Balls (Bastogne Billiards)](https://universe.roboflow.com/bastogne-billiards/pool-balls-uibmm) | 774 | Boxes: 1 to 15, cue | CC BY 4.0 | One ball at a time from above, one teal cloth, hard shadows | Naming of numbered balls; one table only, so limited |
| [Pool balls (dapeef)](https://universe.roboflow.com/dapeef/pool-balls-qko5z) | 441 | Boxes: 1 to 15, cue, red, yellow, rack | CC BY 4.0 | Fixed wide-angle camera above one green table | Blackball reds and yellows are labelled, which is rare; one camera only |
| [Pool Billiard](https://universe.roboflow.com/nidacorian-protonmail-com/pool-billiard) | 488 | Cue ball and numbered balls | CC BY 4.0 | Frames from one broadcast, one blue table, one camera | Little: one view |
| [Snooker Ball Detection](https://universe.roboflow.com/snooker-acvs8/snooker-ball-detection-rnhxo) | 2,416 | Boxes: the eight snooker colours | CC BY 4.0 | Frames from the standard television camera at one end of the table | Naming of snooker colours; one view only |
| [Snooker pocket and ball detection](https://universe.roboflow.com/nxera/snooker-pocket-and-ball-detection) | 6,589 | The eight colours and pockets | CC BY 4.0 | The same television view | As above, with pockets |
| [Pool Balls (Pool Tracking)](https://universe.roboflow.com/pool-tracking/pool-balls-rpx9d) | 69 | 1 to 9, cue | CC BY 4.0 | Not looked at | Too small |
| [Snooker Vision](https://universe.roboflow.com/morgan-lewis/snooker-vision) | 281 | Two classes named "0" and "1" | MIT | Not looked at | Labels not usable as they are |

Also found and not usable: a Kaggle "Sports Ball" set (pictures of balls for
classification, no positions), and several sets on Roboflow and Ultralytics with no
description. A Hugging Face set (`nhantu2107/pool-detection`, under 1,000 pictures) was not
opened.

## Cautions

- **Licence of the pictures.** Most of these are frames from broadcasts or online videos.
  The person who published a set can license their labels, but probably does not own the
  footage. For this project that means: use them to test and to train, never copy the
  pictures into the repository or the site, and say in the model's training record which
  sets were used. Attribution is required by CC BY 4.0 in any case.
- **Roboflow needs a free account** to download a set. The pix2pockets authors also keep a
  copy of their set as a zip file in their [code repository](https://github.com/viktorseba/pix2pockets),
  which has no licence file of its own.
- **Broadcast pictures are not phone pictures.** They are taken from higher up, with long
  lenses, under even studio light, on clean tournament tables. Results on them say little
  about a bar table under a coloured lamp. The project's own photos remain the real test.
- **No set gives ball positions on the table.** For pix2pockets they can be worked out from
  the labelled diamonds (the authors report 0.4 cm with their method), which is what makes
  it usable for measuring position error. For the others only "found or not" and "named
  right or not" can be measured.

## First measurement on pix2pockets (2026-11-14)

The set was downloaded to a folder outside the repository (the zip in the authors' code
repository, 41 MB) and the import as it stood at commit `6bc1a5c` was run on all 247
pictures with `packages/vision/test/realSet.test.ts`. The truth comes from the marked
sights (`packages/vision/test/sights.ts`): good to about a centimetre, balls known only as
cue, black, solid or striped. A truth was made for 231 pictures (median distance between a
sight and its mark 1.0 pixel); 16 were left out because a rail had too few sights in view
or the fit was doubtful.

|                                 | Target | Corners given | Nothing given, table right |
| ------------------------------- | ------ | ------------- | -------------------------- |
| Pictures                        |        | 231           | 140                        |
| Balls found                     | 95 %   | 82.6 %        | 78.6 %                     |
| Named (to the group)            | 90 %   | 85.0 %        | 84.3 %                     |
| Position error, median          | 0.6 %  | 0.20 %        | 0.70 %                     |
| Position error, 95th percentile | 1.5 %  | 0.96 %        | 1.82 %                     |
| False balls per picture         | 0      | 3.5           | 4.2                        |

- **Finding the table alone:** a table was reported in 213 of 231 pictures and was the
  right one (every corner within 3 % of the table length) in 140, which is 61 %. So in
  four pictures of ten the person would have to move the corners.
- **Position is good when the corners are right** (median 0.20 % of the table length, the
  target is 0.6 %), and three to four times worse with the corners the finder gives. The
  geometry is sound; the corner finder is the weak part of it.
- **False balls are the largest fault.** There are none in the 25 pictures taken from
  straight above and 3.5 to 4 per picture in every angled view, so they come from what an
  angled view shows beside the cloth: cushion faces, pockets, rails.
- **One ball in six is missed**, more on the small bar tables (76 % found on the 7 ft
  Valley size) where a ball is about 8 pixels across.
- Only 14 of 231 pictures came out with every ball found and none invented.

These figures are the base line for task 5.11. The time for all the pictures, both ways,
was 2.5 minutes.

## After the first round of fixes (2026-11-15)

The same 231 pictures, after the changes recorded in the decisions log in
`docs/ARCHITECTURE.md` (ball finder, then table finder).

|                                 | Target | Corners given, before | Corners given, now | Nothing given, before | Nothing given, now |
| ------------------------------- | ------ | --------------------- | ------------------ | --------------------- | ------------------ |
| Table found right               |        |                       |                    | 61 %                  | 78.4 %             |
| Balls found                     | 95 %   | 82.6 %                | 89.9 %             | 78.6 %                | 87.9 %             |
| Named (to the group)            | 90 %   | 85.0 %                | 81.9 %             | 84.3 %                | 84.4 %             |
| Position error, median          | 0.6 %  | 0.20 %                | 0.19 %             | 0.70 %                | 0.44 %             |
| Position error, 95th percentile | 1.5 %  | 0.96 %                | 0.94 %             | 1.82 %                | 1.70 %             |
| False balls per picture         | 0      | 3.5                   | 0.43               | 4.2                   | 0.95               |

"Nothing given" counts only the pictures where the table was found right (140 before, 181
now). The share named fell with corners given because more balls are found, and the ones
added are the hard ones (dark balls, balls on the far side); in number, more balls are
named right than before (1963 against 1872).

What is left:

- **Racks.** Most of the balls still missed are in racks, where balls hide each other.
- **Tables that are small in the picture.** 18 pictures get no table. 12 of them are wide
  shots in which the playing area covers under 5 % of the picture (three of those also
  touch its edge), which is refused on purpose. The other 6 are described below.
- **Corners off by 3 to 13 % of the length** in about 30 pictures. Looked at one by one
  (2026-11-15), they are of two kinds:
  - About 13 (pictures 77 to 84, 92 and 189 to 193: Valley bar tables and one Diamond
    table) are errors of the truth, not of the finder. The corners found sit where the
    cushion noses meet; the "true" ones sit on the rail beyond the pocket mouths. Those
    tables have wider rails, and their sights are farther behind the nose than the
    3 11/16 in that `POOL_SIGHT_SETBACK_M` assumes. The share of tables found right is
    therefore understated, probably by about five points. **Corrected 2026-12-23: mostly
    wrong.** Laid flat, the far side of these pictures shows the found outline running along
    the foot of the far cushion, below its dark face, and not along the rail. The new table
    finder places all of these but one within 3 % of the same truth.
  - The rest are real. In end views of the Predator tables (pictures 109 to 130) the
    surroundings have the cloth's own hue (dark-blue carpet and banners), which the cloth
    test accepts as cloth in shadow, while a dark line along the cushion noses parts the
    cushion tops from the bed. Admitting pixels of the cloth's hue only near the cloth, and
    closing gaps of one or two pixels, made things worse (71 % and 48 % right against 76 %)
    and was not kept. This needs another way to find the outline, for example straight
    edges rather than an area of colour.
- **Tables away from the middle of the picture.** The cloth colour is read from the middle
  of the picture. In the six broadcast frames that should have been found (6, 7, 14a, 15,
  15a, 181) the middle shows a large banner, whose colour is taken for the cloth. A photo
  taken at the table, as the guidance asks, has the table in the middle.
- On synthetic photos the 95th percentile of position error rose from 0.58 % to 0.80 %
  (0.09 points from the wider cushion band the renderer now draws, the rest from the new
  table finder); still inside the 1.5 % target.

## After the stage A review (2026-11-15)

The ball finder had worked one step coarser than intended; with that fixed, corners given:
90.2 % found, 83.5 % named, position error median 0.16 % and 95th percentile 0.87 %, 0.49
false balls per picture. Nothing given, table right (181 pictures): 88.3 % found, 85.2 %
named, median 0.42 %, 95th percentile 1.71 %, 0.93 false balls per picture.

## Balls placed through the corners' perspective (2026-11-15)

Corners given: 91.1 % found, 83.7 % named, position error median 0.17 % and 95th percentile
0.89 %, 0.32 false balls per picture. Nothing given: a table reported in 213 of 231
pictures and the right one in 188 (81.4 %); where right, 92.6 % found, 85.4 % named, median
0.22 %, 95th percentile 0.86 %, 0.37 false balls per picture. Both the finder and the truth
use the corners' perspective now (see the decisions log), so part of the change is a more
faithful truth.

## Blue balls on blue cloth (2026-11-15)

Of the balls still missed, most were not in racks but alone in the open: blue balls and the
black on blue cloth. Part of such a ball reads as cloth in shadow, and its lit side, while
of the cloth's colour and darker than it, was not dark enough to count for the second pass.
It now fills the disc (the ring around it is still judged strictly). Corners given: 92.5 %
found (was 91.1 %), 0.34 false balls per picture (0.32). Nothing given, table right: 94.2 %
found (92.6 %), 0.38 false balls (0.37).

## The black ball (2026-11-15)

Naming by group, from a table of what each true group was named: cue 95 % right, solids
86 %, striped 83 %, the black only 50 %. The black on a blue cloth mirrors the cloth and
was named the blue 2 or the purple 4, and the one black slot then went to another solid.
The black is now compared with how bright it is seen (0.17 of the brightest ball pixels,
measured on this set; its paint is 0.08) and its tint counts at 0.3. Corners given: named
90.4 % (was 83.9 %); nothing given, table right: 90.6 % (85.5 %). Found and false balls
unchanged. The brightness was measured on the same pictures it is judged on, so it needs
confirming on other photos. Neither this change nor the one for blue balls has a synthetic
test that fails without it: the test renderer paints balls flat, without the cloth mirrored
in them, and a dark navy ball drawn there is not found at all. They are guarded only by the
measurement on this set. The black rule applies to the pool 8 only; the snooker and
blackball black were not in the set.

## What this changes in the plan

- Task 5.11 (measure stage A on real photos) can start on pix2pockets before the project's
  own set exists.
- Task 5.10 (the project's own photos) can be smaller, and should concentrate on what no
  public set has: ordinary rooms, low phone angles, snooker and blackball tables from the
  player's side, coloured light, corners out of frame.
- Task 5.12 (training) has material for naming numbered pool balls and snooker colours.

## Second survey, for training the detector (2026-12-10)

Made at the start of task 5.12, to find training data beyond the first survey. Every set
below was opened and a sample of twelve pictures looked at. Nothing has been downloaded.

| Set | Pictures | Labels | Licence shown | What the pictures are | Use here |
|---|---|---|---|---|---|
| [Billiard Pool](https://universe.roboflow.com/billiard-ball-data-set/billiard-pool) | 746 | 1 to 9, white ball, pool table, rack | CC BY 4.0 | Streams from a pool hall (grey and blue tables seen from the end at about head height, players in view) and some broadcast frames | **Training.** The closest to a player's view of any public set |
| [Pool Ball Detection V3](https://universe.roboflow.com/billiard-acbcc/pool-ball-detection-v3-sguyh) | 995 | 0 (cue) to 15 | CC BY 4.0 | Frames from a few videos with a fixed camera above the table; blue and grey cloths | Training the naming of numbered balls; top-down only |
| [billiards ball detection](https://universe.roboflow.com/billiards-dj5yt/billiards-ball-detection) | 302 | "objects" (every ball) and "stick" | CC BY 4.0 | UK blackball broadcasts (Ultimate Pool): reds and yellows on grey and other cloths, angled views | **Training finding balls on blackball tables**, which no other set has; no naming |
| [Billiards (object-detection-dq8xz)](https://universe.roboflow.com/object-detection-dq8xz/billiards-hfrjd) | 45 | Ball, Hole | CC BY 4.0 | **Phone photos of one home table, taken standing at it** | Training, and a small test of the real case |
| [Snooker Ball Finetuning](https://universe.roboflow.com/snooker-acvs8/snooker-ball-finetuning-emuw4) | 529 | Snooker colours | CC BY 4.0 | Television, the end camera | Naming snooker colours |
| [snooker ball detector](https://universe.roboflow.com/snooker-ball-detection/snooker-ball-detector-gzeiw) | 348 | Snooker colours | CC BY 4.0 | Stream of an amateur event, one fixed camera at the end of one table | Naming snooker colours; one view |
| [Snooker (test-2rbgh)](https://universe.roboflow.com/test-2rbgh/snooker-4acib-huzce) | 544 | Colours and pockets | Public Domain | Fixed camera straight above one snooker table | Naming snooker colours; top-down only |
| [Snooker balls (snooker-yuabl)](https://universe.roboflow.com/snooker-yuabl/snooker-balls-hfcp3) | 50 | Snooker colours | CC BY 4.0 | Television | Little: small |
| [Billiard Balls (PSEBilliard)](https://universe.roboflow.com/psebilliard/billiard-balls-4zdm3) | 1,492 | Pool balls | CC BY 4.0 | One fixed camera above one table with a projected white bed | Little: one table, unusual cloth |
| [pool ball detector (edual almal)](https://universe.roboflow.com/edual-almal-zuynd/pool-ball-detector) | 100 | Pool balls | CC BY 4.0 | Camera above one dark-green table | Little: one table |
| [pool-balls (Pool Ball)](https://universe.roboflow.com/pool-ball/pool-balls-n3yoz) | 93 | Pool balls | CC BY 4.0 | One fixed camera high in the corner of one room | Little: one view |
| [Pool Balls Detection (Mark)](https://universe.roboflow.com/mark-dj0yk/pool-balls-detection-srlqi) | 131 | 0 to 15 | CC BY 4.0 | Camera above one table | Little; a copy is on Hugging Face as `nhantu2107/pool-detection` (262 pictures after augmentation; its card says MIT, its Roboflow readme CC BY 4.0) |
| [billiardballdetection (taiqiubaoyolo)](https://universe.roboflow.com/taiqiubaoyolo/billiardballdetection) | 0 | | CC BY 4.0 | Empty | None |
| [Billiard-dataset](https://github.com/FJ-Rodriguez-Lozano/Billiard-dataset) ([paper](https://doi.org/10.1007/s10489-023-04542-3)) | 300 recordings, 190 GB | Hand-marked paths for 53 of them | CC BY-SA 4.0 | Blackball, carom and snooker shots filmed from above a laboratory table | Not for the photo detector. Possibly for testing the video tracker (Phase 7); ShareAlike |

Also listed and not opened: several small snooker sets by one author (`any-doggo`:
snookerv2, snooker2, SnookerBallv3), `kpdproject/snooker_balls1` (28 classes),
`letsthriveio/snooker-ball-detection`, `hongzhibin-vtzcc/snooker`,
`snooker-detection/ball8`, `project-oyrx2/billiards`.

### What this means for training

- Still no public set of phone photos of whole tables, apart from the 45 pictures of one
  home table. The project's own photos remain the real test (task 5.10).
- **pix2pockets must stay out of training.** It is the set the import is measured on; a
  model trained on it would be measured on what it has seen. The same holds for Pool
  Doublecam (the same tables).
- The sets label balls differently (every number, groups, colours, or just "ball"). The
  one label they all share is "a ball is here", which is also what the import most needs:
  most of its remaining faults are balls missed and balls invented, while naming by colour
  already reaches about 90 %.
- The same cautions as in the first survey: most pictures are frames from broadcasts or
  streams whose footage the set's publisher probably does not own. Use them to train only,
  never copy them into the repository or the site, and name every set in the model's
  training record (CC BY 4.0 asks for attribution in any case).
- Roboflow needs a free account to download a set.

### Training code: licences

The best-known detector code, Ultralytics YOLO, is AGPL-3.0, and Ultralytics states that
models trained with it fall under the same licence. That does not fit an MIT project whose
model ships in the page. Code bases with permissive licences (checked 2026-12-10):
YOLOX (Apache-2.0), RF-DETR (Apache-2.0 for Nano to Large; its smallest and largest
models are under Roboflow's own licence), D-FINE (Apache-2.0),
MultimediaTechLab YOLO (MIT), LibreYOLO (MIT). ONNX Runtime Web, which would run the model
in the page, is MIT.

## Synthetic photos (2026-12-10)

The public sets are mostly broadcast and overhead pictures, which is not what the import
receives. So the detector's training pictures are rendered: `scripts/synth/` builds scenes
from Baize's own table, ball-set and rack data (`scenes.ts`, run with `export.mjs`) and
renders them with Blender's path tracer (`render.py`, Blender 4.3) as a phone would take
them. Because every scene comes from Baize's data, the label of every ball (kind, table
position, box in the picture, share visible) and the table's corners in the picture are
exact.

What each picture varies:

- **Camera:** a phone's main lens (24 to 28 mm equivalent), upright or sideways; standing,
  sitting or crouching at the end, side or corner of the table, never higher than 1.70 m;
  a slight roll, phone-like depth of field.
- **Table and balls:** every preset; cloth colours; wooden or pub-table (grey rail, black
  cabinet) finishes; Baize's ball colours with stripes and printed numbers, or the UK
  "spots and stripes" set; red-spot cue balls; mid-game layouts, racks and snooker frames.
- **Wear:** chalk smudges, a chalk cube on the rail, worn cloth, a cue lying on the table.
- **Room:** a 360-degree photograph of a real venue as background and light, projected onto
  the floor at the right height (or a textured floor), with chairs, stools and tables, other
  pool tables, and people standing round the table, some holding cues; lamps over the table,
  a snooker canopy, or bright ceiling light.
- **Phone processing:** tone mapping that clips or rolls off highlights, glare, sensor
  noise, the phone's smoothing and sharpening, hand shake, vignetting, JPEG quality.

The assets are kept with the photos, outside the repository (`baize-data/synth/assets`),
with a record of where each came from (`polyhaven-record.json`, `mint-record.json`). All are
CC0 (public domain), so the pictures and a model trained on them carry no conditions:

| Assets | Source | Licence |
|---|---|---|
| 18 venue photographs (HDRI, 2k): billiard hall, bars, saloon, cafes, restaurants, halls, games room, lounges, garage | [Poly Haven](https://polyhaven.com/hdris) | CC0 |
| 8 floor textures (1k): carpet, laminate, wood, parquet, tiles, linoleum, rubber | [Poly Haven](https://polyhaven.com/textures) | CC0 |
| 7 furniture models: bar chair, chairs, stool, table, dartboard, hanging lamp | [Poly Haven](https://polyhaven.com/models) | CC0 |
| 39 people (35 used; hikers, a runner and a basketball player left out) | [Mint, "everyday people"](https://mint.gg/free-3d-models/collection/everyday-people) | CC0 |

A picture takes about 25 seconds on the project's GPU at 1008 by 756.

Not yet like a real photo: the people stand still and never lean over the table, the
venue photographs are soft where they are projected close to the camera, and there are no
players' hands or cues in the foreground. The project's own photos remain the test.


## First trained detector (2026-12-11)

YOLOX-Nano, one class ("ball"), 640 input, trained on the CPU for 40 epochs (5.8 hours) on the
2,000 rendered pictures of `train-v1` (`scripts/synth/train_yolox.py`). Exported to ONNX (3.9 MB;
largest difference from PyTorch 0.002). Model and run outside the repository, in
`baize-data/synth/runs/nano-v1`.

| Measured on                                                                   | Balls found | False balls per picture |
| ----------------------------------------------------------------------------- | ----------- | ----------------------- |
| Held-out rendered pictures (100), score ≥ 0.25                                | 92.6 %      | (precision 93.1 %)      |
| pix2pockets, 247 real pictures, whole picture, score ≥ 0.4                    | 80.5 %      | 2.04                    |
| the same, only detections inside the table (hull of the labelled sights)      | 78.7 %      | 0.66                    |
| the same, picture cropped to the table first, detections inside the table     | 85.3 %      | 0.68                    |
| for comparison: the current hand-written finder, nothing given (2026-11-15)   | 92.6 %      | 0.37                    |

A ball counts as found when a detection's centre is inside its labelled box; the hand-written
finder's figure is matched in table coordinates, so the rows are close but not identical tests.

What the pictures show:

- Most false balls on whole pictures are off the table: logos, the shot clock, rails, pockets.
  The app finds the table first, so these would be dropped. Some "false" balls inside the table
  are real balls the labels leave out (balls in the jaws, a cue ball).
- Missed balls are small: median 31 px wide in a 3,360 px picture, about 6 px at 640. Cropping
  to the table first finds 5 to 7 points more. Dark balls on blue cloth are missed most.
- pix2pockets is overhead broadcast footage. Every training picture is a phone photo from
  standing height or lower, so this is a test away from the intended use. There is still no
  set of real phone photos to measure on.

Verdict: on these pictures the model is below the hand-written finder (85 % against 93 %), so it
does not replace it yet.

## Training set v2 (2026-12-12)

`scripts/synth/build_dataset.py` puts every labelled source into one set with a manifest of
source, group and cross-validation fold:

| Source | Pictures | How it is used |
| --- | --- | --- |
| Rendered (`train-v1`) | 2,000 | 1,897 for training, 103 held out for checking |
| pix2pockets (CC BY 4.0) | 247 | cropped to the hull of its labelled sights; 12 groups by frame and table look; 3 folds of 82 to 83 |
| Instagram screenshots | 33 (318 balls) | phone-height pictures from public posts of creators who agreed, used for training only and kept outside the repository; 20 groups by table; 3 folds of 11 |

The screenshots were labelled by checking the first model's boxes (at 1,280 input, score
0.15 and up) by eye: chalk, diamonds, logos, a hand and a duplicate removed; no missed balls
were found. Because the labels started from that model, a ball both it and the check missed
would be absent, so recall on the screenshots may read a little high; pix2pockets' labels are
independent. Each screenshot is cropped to its main table; other tables in view are painted
over, and two objects that could not be told apart from a ball (a green chalk cube or ball) are
painted over too.

## Detector v2 results (2026-12-13)

YOLOX-Nano, 960 input, started from the first model, trained on Kaggle (2 × T4, about 5 hours
for the three folds and the final model; 40 epochs of 1,500 pictures). Model and logs outside
the repository, in `baize-data/synth/runs/kaggle-v2` (ONNX 4.1 MB; 56 ms per picture with
onnxruntime on the project's laptop CPU).

Cross-validation (each real picture tested by the model that did not train on its fold), a
ball found when a detection's centre is inside its box:

| Measured on | Score ≥ 0.4: balls found | False balls per picture | AP50 per fold |
| --- | --- | --- | --- |
| Instagram screenshots, 33 pictures, 318 balls | 100 % | 0.33 | 0.999, 1.000, 1.000 |
| pix2pockets, 247 pictures, 2,817 balls, cropped to the table | 98.8 % | 0.06 | 0.990, 0.970, 0.998 |
| Held-out rendered pictures (final model) | 94.8 % | 0.19 | |
| for comparison: first model, pix2pockets cropped (2026-12-11) | 85.3 % | 0.68 | |
| for comparison: hand-written finder, pix2pockets, nothing given, table right (2026-11-15; later 94.2 % and 0.38, see below). Matched in table coordinates, not by box, so a close but not identical test | 92.6 % | 0.37 | |

The held-out rendered pictures by game (final model, score ≥ 0.4, measured by the main session
during the task 5.13 review):

| Game | Pictures | Balls found | False balls per picture |
| --- | --- | --- | --- |
| Pool | 58 | 96.3 % | 0.14 |
| Blackball | 14 | 92.7 % | 0.29 |
| Snooker | 31 | 93.7 % | 0.26 |

No real snooker picture has been measured: pix2pockets and the screenshots are all pool. The
snooker figure is from rendered pictures only.

How far to trust these:

- pix2pockets is optimistic. Its folds were grouped by frame number and a k-means on the table's
  look, but 103 of the 247 frames have a near-identical frame (same table and camera, a mean
  thumbnail difference under 5 of 255) in another fold, so for those the model had trained on
  the same table. The screenshots have none (the nearest picture in another fold differs by 28
  at the median).
- The screenshots' labels started from the first model's boxes (checked by eye), so a ball that
  both missed is not in them and recall may read high. Their false balls (11 in 33 pictures)
  have not been looked at yet; some may be real balls the labels miss.
- Still no real photos from the project's own phone, which are the intended use.

Training note: YOLOX 0.1.1rc0's label assignment raised an error under mixed precision on every
picture and fell back to the CPU each time (its log calls this "OOM"). The results are the same
as on the GPU, only slower; a fix would cut the training time.

## The detector in the import (2026-12-14)

Task 5.13: the import now finds balls with the v2 model, run by ONNX Runtime Web (WASM, one
thread, as in a browser without WebGPU) on the picture cropped to the table it has found or been
given; the balls are then placed and named by the same code as before. Measured with
`packages/vision/test/realSet.test.ts` (`BAIZE_DETECTOR_MODEL` set to the model), on the same
231 pictures as every row above:

| | Target | Corners given, hand-written | Corners given, detector | Nothing given, hand-written | Nothing given, detector |
| --- | --- | --- | --- | --- | --- |
| Pictures | | 231 | 231 | 188 | 188 |
| Balls found | 95 % | 92.5 % | 97.5 % | 94.2 % | 98.8 % |
| Named (to the group) | 90 % | 90.4 % | 90.6 % | 90.6 % | 93.0 % |
| Position error, median | 0.6 % | 0.17 % | 0.09 % | 0.22 % | 0.18 % |
| Position error, 95th percentile | 1.5 % | 0.89 % | 0.37 % | 0.88 % | 0.88 % |
| False balls per picture | 0 | 0.34 | 0.02 | 0.38 | 0.03 |
| Marked uncertain (confidence < 0.6) | | 82.5 % | 82.7 % | | |

These are with the input made exactly as the training pictures were (build_dataset.py's crop
and shrink to 1280 px, then YOLOX's resize; a review fix, held by a golden fixture from the
training code). The first measurement, with one area resampling straight to 960 px, gave
97.6 % found, 91.5 % named, median 0.09 %, 95th percentile 0.37 % and 0.01 false balls with
corners given: the same within the noise of this set.

"Nothing given" counts the 188 pictures where the table was found right (81.4 %, unchanged:
the table finder is the same). One run over the set takes 2 to 4.5 minutes, of which 0.4 to
0.7 s per picture is the model (depending on how busy the machine is).

How far to trust these:

- **pix2pockets was in the detector's training set** (all 247 pictures, for the final model).
  These figures are therefore optimistic; the cross-validated ones above (98.8 % found, 0.06
  false balls per picture, with each picture judged by a model that had not seen it) are the
  fairer measure of the model on pictures like these, and even those share tables across folds.
- The pictures are broadcast frames, not phone photos. The project's own photos remain the test.
- The lowest score kept hardly matters here (measured before the review fix to the input): at 0.25, 0.4 and 0.55 the balls found were 97.7,
  97.6 and 97.4 % and the false balls 0.03, 0.01 and 0.00 per picture (corners given). 0.4,
  the training check's value, is kept.
- Four balls in five are marked uncertain with either finder (82.7 % against 82.5 %). The mark
  comes almost wholly from naming, which is the same code for both: telling the exact pool
  number from colour alone is rarely sure, and the truth here knows only the group. Worth
  revisiting with the naming (stage B's open question), not a fault of the detector.
- Position error halved with corners given because a box's centre is a better ball centre than
  a disc fitted to the not-cloth pixels, which a shadow or a neighbour pulls aside.

## The table finder rewritten (2026-12-23)

Asked by the owner whether rules could still beat the model. For finding balls they do not
(94.2 % against 98.8 %, above); finding the table is done by rules already and was the weak
step. Measured for the first time on pictures taken like a phone photo, it was far weaker than
pix2pockets had shown: pix2pockets is broadcast frames with the whole table in view and a cloth
that nothing else in the picture matches.

Three sets, each table counted as right when every corner is within 3 % of the table length:

| Set | Pictures | Before | Now |
| --- | --- | --- | --- |
| pix2pockets, truth from the sights | 231 | 188 (81.4 %) | 217 (93.9 %) |
| Instagram screenshots, judged by eye (below) | 33 | 8 (24 %) | 28 (85 %) |
| Rendered, first 300: a part of every side in view | 195 | 29 (15 %) | 110 (56 %) |
| Rendered, next 300, not looked at while working | 187 | 33 (18 %) | 100 (53 %) |

- **What a wrong answer costs:** of the rendered pictures for which a table was reported, the
  wrong ones fell from 158 of 220 to 57 of 268; on pix2pockets from 25 of 213 to 2 of 219. The
  other pictures give no table, and the corners are placed by hand.
- **Rooms without a table:** of 1,296 views cut from the 18 room photographs used for rendering,
  the old finder reported a table in 259 and the new one in 12. (One room is a billiard hall; it
  was not checked whether a table shows in any view.)
- **The screenshots have no measured truth.** The outline found was drawn over each picture and
  looked at; 28 follow the cushions. The old finder's corners were then compared with those. The
  screenshots were looked at while working, and six of the 33 are of one table.
- **The rendered pictures are harder than most photos** (very dark rooms, burnt-out cloth, wood
  of the cloth's hue), and 218 of the 600 leave a side of the table out of view or a corner
  farther outside than the finder accepts. Those are not in the table; six of them were
  reported as a table all the same, one of them rightly (before: 43, none rightly).
- pix2pockets and the first 300 rendered pictures were used to set the finder's numbers. The
  next 300 were at 96 when they were first measured; the fixes from the independent review,
  whose limits were tried on all four sets, brought them to 100.

What was wrong:

1. **Corners outside the photo.** One was allowed; standing at the end of a table, both near
   ones are often cut off. Now any may be, up to 35 % of the photo's size, if at least a quarter
   of every side is in view.
2. **Anything of the cloth's colour touching the table** (a second table behind it, a shirt)
   became part of its outline. Now straight edges are looked for, and the four that look most
   like a table are taken.
3. **The dark face of a far cushion** was taken for the end of the cloth, 10 to 30 cm short of
   the rail. Now the picture is read across each side to find where the rail begins.
4. **The cloth's colour** was read only from the middle of the photo. Now several likely colours
   are tried.

An outline is refused when it does not fit the table's proportions, when its edges are weak, or
when three of its corners show plain cloth where a table has a pocket.

The whole import on pix2pockets, with the detector and nothing given: 217 pictures (188), balls
found 98.2 % (98.8 %), named 91.8 % (93.0 %), position error median 0.18 % and 95th percentile
0.88 %, 0.02 false balls per picture. The shares fall a little because 29 harder pictures are now
counted. Corners given: unchanged.

Time to find the table, alone on the laptop: median 0.1 s, and 0.45 s at worst on a sixth of these
pictures (before: 0.02 s and 0.07 s). A picture of pure noise takes 0.9 s. A phone was not timed;
at five times slower that is about 0.5 s, and 2.2 s at worst.

Still not found, or found wrong:

- grey or white cloth beside rails and floors of the same grey (three of the five screenshots);
- cloth and rail of nearly the same colour (red cloth, reddish wood): the rail's outer edge is
  taken (partly fixed on 2026-12-24, see below);
- a side out of view, or a corner more than 35 % outside (two screenshots; 60 % since 2026-12-24,
  see below);
- a table that covers less than about 4 % of the picture (11 of the 14 pix2pockets misses are such
  wide shots, and ten of them give no table);
- a plain thing of a table's proportions with two dark corners, or seen so that fewer than three
  corners show, can still pass for a table.

To repeat it: `test/realSet.test.ts` and `test/renderedSet.test.ts` in `packages/vision` (see
its README).

### Second round (2026-12-24)

The first frame of a clip the owner filmed gave no table: black polished rails that mirror the blue
cloth, and a near corner half a picture outside. Three changes: the top of a far cushion is known as
cloth behind its dark face, a rail of nearly the cloth's colour is no longer taken for cloth, and
corners may lie up to 60 % outside.

| Set | Pictures | Before: right / wrong / none | Now |
| --- | --- | --- | --- |
| pix2pockets | 231 | 217 / 2 / 12 | 217 / 1 / 13 |
| Instagram screenshots, by eye | 33 | 28 / 2 / 3 | 30 / 2 / 1 |
| Rendered, first 300, all of them | 300 | 110 / 32 / 158 | 115 / 39 / 146 |
| Rendered, next 300, all of them | 300 | 101 / 25 / 174 | 107 / 30 / 163 |
| Rooms without a table | 1,296 | 12 reported | 11 reported |

- The owner's frame: every corner that can be seen is within 10 px of where it was marked by hand
  (1080 x 1920 px), the one outside the picture within 35 px.
- More wrong tables in the rendered pictures: most of the new ones are 5 to 10 % off, a corner or
  two to drag; before, those pictures gave nothing to drag.
- These sets were all looked at while choosing the rules, so the figures are not a fresh test.
- Still missed: two screenshots with grey cloth, and one with white cloth beside white rails.

### The owner's videos (2026-12-26)

Nine videos of the owner's own table (31 minutes, 8 ft pro, green cloth, one place of the camera, low
and near a corner), cut into 117 clips of one shot each. They stay outside the repository. The true
corners are the middle values of the finder's own answers over each video, looked at on a frame of each:
good for telling a right table from a wrong one, not for judging the last millimetre.

| Set | Pictures | Before: right / wrong / none | Now |
| --- | --- | --- | --- |
| Owner's videos, ten frames of each | 90 | 37 / 3 / 50 | 71 / 5 / 14 |
| Owner's 117 clips, opened as the site does | 117 | 46 / 3 / 68 | 107 / 9 / 1 |

- The colours of the videos (HDR) were turned into ordinary ones with one imitation of what a browser
  does; without it the 90 frames give 69 right.
- Two changes, both for clips only: the lens may look a little off the middle of the picture (3 % of
  its longer side; 5 % finds no more), and a clip whose first frame gives no table is looked at in
  later frames.
- Photos are found as before. Allowing the lens off the middle there too gave no more right tables on
  pix2pockets and the 600 rendered pictures, and five more wrong ones.
- What is left is the player in the way. In five of the nine wrong clips the first frame itself gives
  a wrong table, so no other frame is looked at.
- The rule and its limit were chosen on these videos, so they are not a fresh test of it.

### The ball namer (2026-12-26)

Until now the balls were named by rules on their colours. On the owner's videos those named 45 % of
the balls rightly (52,000 seen three times a second, labelled by eye place by place), the orange 13
never. The detector had no such trouble: beside the balls it reported about one hand, piece of chalk
or head in six frames. So a second, small network was trained to name the balls and to refuse what is
none (`scripts/synth/namer_crops.py`, `train_namer.py`; 0.13 million weights, trained on the project's
laptop in 20 minutes), and the detector was left as it is.

It learned from squares cut around single balls: 13,230 from the owner's videos (one ball set, one
table), 6,977 rendered, 2,817 of pix2pockets (known only as cue, 8, solid or striped) and 266 of the
screenshots, whose numbers were read by eye where they could be told; and from 3,638 that hold no ball.

Cross-validation in three parts, each named by a network that was not trained on it. No
screenshot table is in both, nor a pix2pockets one as far as the set lets one tell (see "How far to
trust these" under Detector v2); the owner's videos are kept apart as videos, but all show the
same table and ball set, so their row stands for a new video of a known table. Names are chosen
together for all balls of a picture:

| Measured on | Balls | Right number | Right group | Cue ball right | Rules on colour: number / group / cue |
| --- | --- | --- | --- | --- | --- |
| Owner's videos | 13,230 | 91.6 % | 97.2 % | 98.2 % | 45 % / 67 % / 73 % (all 52,000) |
| Screenshots (20 tables) | 266 | 75.9 % | 92.9 % | 96.7 % | 62.5 % / 83.6 % / 90 % (256 balls) |
| pix2pockets | 2,817 | not known | 98.8 % | 98.8 % | 90.7 % (whole import, group) |
| Rendered | 2,445 | 91.8 % | 96.7 % | 95.2 % | |

A ball is thrown out only when the network holds "no ball" for more likely than not. Of 942 hands,
heads and chalks in the videos it refuses 621; the others keep an uncertain mark. It throws out 82 of
the 13,230 real balls there and none on pix2pockets and the screenshots. (A first version let "no
ball" compete with each number alone: 736 refused, but 185 and 13 real balls lost without a word.)

The whole import on pix2pockets, corners given, with the model that is shipped (trained on these
pictures too): named 99.7 % (90.7 %), found and false balls unchanged, 34 % of the balls marked
uncertain (82.7 %). In cross-validation, names it holds for 90 % sure or more are right in 96 to 100 %,
those under the 60 % at which a ball is marked uncertain in 52 to 97 %.

The 117 clips opened and tracked as the site does it, each with a namer that had not seen its video.
Where no right table was found, the corners were given for the steps after it:

| | Before (2026-12-24) | Now |
| --- | --- | --- |
| Table found right | 46 | 107 |
| Table and shot found with nothing done by hand | 40 | 99 |
| Names right on the first frame | 47 % | 91 % |
| Cue ball named rightly, where it can be seen | 80 of 112 | 111 of 113 |
| Hands and the like taken for balls | 34 | 5 |
| The shot found (start within half a second) | 106 | 107 |
| Shots reported that are none | 15 | 7 |
| Start within 0.08 s / end within 0.5 s, of the shots found | 95 / 66 | 98 / 72 |
| Distance of the fitted shot from the tracks, median | 79 mm | 66 mm |

How far to trust these:

- All the videos show one ball set on one table under one lamp. The figure for other people's tables
  is the screenshots' 76 %: sets whose 4 is pink, 5 purple or 7 brown are the main trouble.
- The times of the shots were taken from the tracker and corrected by eye with the detector's
  positions three times a second, so the start and end figures favour the tracker.
- Four of the ten clips without their shot give no cue ball on the first frame. In two of them (0483 at
  3 min 41 s, 0488 at 3 min 41 s) it is there and gets another name, which the rules on colour had
  right; adding it by hand on the review screen settles it. The shipped model names both rightly, but
  it was trained on them.
- The clips were decoded outside a browser, with the one imitation of its colours named above; the
  namer was also tested with that one, and trained with many.
- The 13,230 squares of the owner's balls show about 470 places where a ball lay, so they are far from
  independent, and none shows a moving ball. The rules were measured on 256 of the 266 screenshot
  balls (one table was not found).
- The fitted shots are still far from the tracks in most clips (under 20 mm in 26 of 107). Not looked
  into yet.

## Credits and attribution for the shipped model

Since 2026-12-14 the model is part of the site, so the data it learned from is credited where
the site and the repository say what they contain (README "Thanks", `THIRD-PARTY-NOTICES.md`,
and the served `third-party-notices.txt`):

- **Nguyen Baylatry** (Instagram @nguyenbaylatrypool) and **Bralen Martin** (Instagram
  @traveling.pool.hustler), whose posts were screenshotted, with their permission, for the 33
  phone-height training pictures. The screenshots stay outside the repository.
- **pix2pockets**, "8-Ball Pool" set, by the pix2pockets authors (Technical University of
  Denmark), CC BY 4.0, with what was changed (classes merged into "ball", sights dropped,
  pictures cropped to the table). None of its pictures is in the repository or on the site.
- **YOLOX** (Megvii, Apache-2.0): the network and the starting weights.
- The rendered pictures use only CC0 assets, which need no credit.

