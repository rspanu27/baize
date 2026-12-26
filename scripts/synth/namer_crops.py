"""
Cuts the training pictures of the ball namer (task 5.19): one small square around every labelled
ball, and around things that are no ball.

  python scripts/synth/namer_crops.py --out <crops.npz> [--synthetic <render dir>]
      [--labelled <pictures.json> ...]
  python scripts/synth/namer_crops.py --golden <fixture.json>

--synthetic is a render.py output folder; its pool pictures are used, and three squares a picture
that hold no ball. --labelled files list real pictures, which stay outside the repository:

  {"pictures": [{"file": "a.jpg", "group": "table A", "source": "photos", "balls":
     [[centre x, centre y, box width, box height, "7"], ...]}, ...]}

`file` is relative to the list; a frame of a video is "b.mov#1234" (frame number). The last value
is the ball's kind, "none" for something that is no ball, or "solid" / "stripe" when only that is
known. `group` keeps pictures of one table together when they are split for testing.

Real videos are HDR; their frames are kept as decoded (HLG), marked so, and turned into ordinary
colours in many ways while training (train_namer.py).

`crop` must stay the same as `namerInput` in packages/vision/src/balls/namer.ts; --golden writes
the fixture that holds the two together.
"""

import argparse
import base64
import collections
import glob
import json
import os
import random
from concurrent.futures import ProcessPoolExecutor

import cv2
import numpy as np

SIDE = 40
SPAN = 1.6
KINDS = ["cue"] + [str(i) for i in range(1, 16)]


def crop(img, cx, cy, diameter):
    """The square SPAN diameters wide around a ball, SIDE x SIDE: each pixel is the mean of
    n x n bilinear readings, n being the picture's pixels that fall on it, rounded up."""
    side = SPAN * diameter
    step = side / SIDE
    n = max(1, int(np.ceil(step)))
    offsets = (np.arange(SIDE * n) + 0.5) / n * step
    h, w = img.shape[:2]
    xs = np.clip(cx - side / 2 + offsets - 0.5, 0, w - 1.001)
    ys = np.clip(cy - side / 2 + offsets - 0.5, 0, h - 1.001)
    x0, y0 = xs.astype(int), ys.astype(int)
    fx, fy = (xs - x0)[None, :, None], (ys - y0)[:, None, None]
    top = img[y0][:, x0] * (1 - fx) + img[y0][:, x0 + 1] * fx
    bottom = img[y0 + 1][:, x0] * (1 - fx) + img[y0 + 1][:, x0 + 1] * fx
    mean = (top * (1 - fy) + bottom * fy).reshape(SIDE, n, SIDE, n, 3).mean((1, 3))
    return np.floor(mean + 0.5).astype(np.uint8)


def synthetic(paths):
    out = []
    for path in paths:
        info = json.load(open(path, encoding="utf-8"))
        info = info[0] if isinstance(info, list) else info
        if not info["about"].startswith("pool"):
            continue
        img = cv2.imread(path[:-5] + ".jpg")[:, :, ::-1]
        h, w = img.shape[:2]
        name = os.path.basename(path)[:-5]
        balls = []
        for b in info["balls"]:
            x0, y0, x1, y1 = b["box"]
            cx, cy, d = (x0 + x1) / 2, (y0 + y1) / 2, max(x1 - x0, y1 - y0)
            balls.append((cx, cy, d))
            if b.get("visible", 1) >= 0.35 and 0 < cx < w and 0 < cy < h and d >= 7:
                out.append((crop(img, cx, cy, d), b["kind"], "synthetic", name, name, False))
        rnd = random.Random(name)
        for _ in range(3 if balls else 0):
            d = rnd.choice(balls)[2]
            cx, cy = rnd.uniform(0, w), rnd.uniform(0, h)
            if all(np.hypot(cx - b[0], cy - b[1]) > 0.75 * (d + b[2]) for b in balls):
                out.append((crop(img, cx, cy, d), "none", "synthetic", name, name, False))
    return out


def labelled(root, pictures):
    out = []
    by_file = collections.defaultdict(list)
    for p in pictures:
        file, _, frame = p["file"].partition("#")
        by_file[file].append((int(frame) if frame else -1, p))
    for file, rows in by_file.items():
        path = os.path.join(root, file)
        video = cv2.VideoCapture(path) if rows[0][0] >= 0 else None
        at = 0
        for frame, p in sorted(rows, key=lambda r: r[0]):
            if video is None:
                img = cv2.imread(path)
            else:
                while at < frame:
                    video.grab()
                    at += 1
                ok, img = video.read()
                at += 1
                if not ok:
                    break
            img = img[:, :, ::-1]
            for cx, cy, bw, bh, kind in p["balls"]:
                hlg = bool(p.get("hlg"))
                out.append((crop(img, cx, cy, max(bw, bh)), kind, p["source"], p["file"], p["group"], hlg))
    return out


def golden(path):
    w, h = 120, 90
    y, x = np.mgrid[0:h, 0:w]
    img = np.stack(
        [x * 255 // (w - 1), ((x // 7 + y // 5) % 2) * 180 + 40, ((x * x + y * y) // 97) % 256], -1
    ).astype(np.uint8)
    balls = [[40.3, 31.7, 11.4], [70.0, 45.0, 50.0], [3.2, 88.1, 27.5]]
    crops = [base64.b64encode(crop(img, *b).tobytes()).decode() for b in balls]
    with open(path, "w", encoding="utf-8", newline="\n") as f:
        json.dump({"w": w, "h": h, "side": SIDE, "balls": balls, "rgb": crops}, f, indent=1)
        f.write("\n")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out")
    ap.add_argument("--synthetic", action="append", default=[])
    ap.add_argument("--labelled", action="append", default=[])
    ap.add_argument("--golden")
    ap.add_argument("--jobs", type=int, default=6)
    args = ap.parse_args()
    if args.golden:
        golden(args.golden)
        return
    rows = []
    with ProcessPoolExecutor(args.jobs) as pool:
        jobs = []
        for folder in args.synthetic:
            paths = [p for p in sorted(glob.glob(os.path.join(folder, "*.json"))) if os.path.exists(p[:-5] + ".jpg")]
            jobs += [pool.submit(synthetic, paths[i::16]) for i in range(16)]
        for path in args.labelled:
            files = collections.defaultdict(list)
            for p in json.load(open(path, encoding="utf-8"))["pictures"]:
                files[p["file"].partition("#")[0]].append(p)
            jobs += [pool.submit(labelled, os.path.dirname(path), ps) for ps in files.values()]
        for job in jobs:
            rows += job.result()
    x, kind, source, picture, group, hlg = zip(*rows)
    np.savez(args.out, x=np.stack(x), kind=np.array(kind), source=np.array(source),
             picture=np.array(picture), group=np.array(group), hlg=np.array(hlg))
    print(len(rows), collections.Counter((s, "none" if k == "none" else "ball") for s, k in zip(source, kind)))


if __name__ == "__main__":
    main()
