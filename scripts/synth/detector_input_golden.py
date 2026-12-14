"""
Writes the golden fixture for the detector's input (packages/vision/test/fixtures/
detector-input-golden.json): what the training pipeline makes of two pictures, so that the
browser's pre-processing (packages/vision/src/balls/detector.ts) can be checked against it.

  python scripts/synth/detector_input_golden.py --yolox <YOLOX checkout> --out <json>

The pictures are drawn from integer formulas that the test repeats, so no picture is stored.
For each, the steps are those the real training pictures went through:

1. the crop around four "sight" points, as build_dataset.py cuts pix2pockets (box of the hull
   in whole pixels, plus int(4 %) of its longer side, inside the picture);
2. build_dataset.py's shrink to at most 1280 px on the longer side (INTER_AREA);
3. YOLOX's own `preproc` to 960 x 960 (INTER_LINEAR, top-left, grey 114, BGR to RGB).

Stored: the crop, the scale, and the RGB grey levels (before normalisation) on a 48 x 48 grid
of the 960 x 960 input, base64.
"""

import argparse
import base64
import json
import sys

import cv2
import numpy as np

SIDE = 960
GRID = 48
MAX_SIDE = 1280  # build_dataset.py --max-side default


def picture(w, h):
    """RGB from integer formulas: a ramp, a checkerboard and rings (repeated in the test)."""
    y, x = np.mgrid[0:h, 0:w].astype(np.int64)
    r = (x * 255) // (w - 1)
    g = ((x // 7 + y // 5) % 2) * 180 + 40
    b = ((x * x + y * y) // 97) % 256
    rgb = np.stack([r, g, b], axis=-1).astype(np.uint8)
    return rgb[:, :, ::-1].copy()  # BGR, as cv2.imread gives


def crop_box(points, w, h):
    """build_dataset.py's crop for pix2pockets."""
    dots = np.array(points, np.float32)
    x, y, bw, bh = cv2.boundingRect(cv2.convexHull(dots).astype(np.int32))
    m = int(0.04 * max(bw, bh))
    return max(0, x - m), max(0, y - m), min(w, x + bw + m), min(h, y + bh + m)


def shrink(img, max_side):
    """build_dataset.py's shrink."""
    h, w = img.shape[:2]
    s = min(1.0, max_side / max(h, w))
    if s < 1.0:
        img = cv2.resize(img, (round(w * s), round(h * s)), interpolation=cv2.INTER_AREA)
    return img, s


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--yolox", required=True)
    ap.add_argument("--out", required=True)
    args = ap.parse_args()
    sys.path.insert(0, args.yolox)
    from yolox.data.data_augment import preproc  # noqa: E402

    cases = [
        # Larger than 1280 after the crop: shrunk by area, then to 960 by YOLOX.
        {"name": "shrink", "w": 2600, "h": 1700,
         "points": [[210.6, 1490.2], [2380.9, 1530.7], [2050.3, 260.4], [530.8, 240.1]]},
        # Smaller than 960: enlarged by YOLOX only.
        {"name": "enlarge", "w": 500, "h": 320,
         "points": [[60.2, 290.7], [450.5, 280.1], [400.9, 40.6], [90.3, 30.2]]},
    ]
    out = []
    for c in cases:
        img = picture(c["w"], c["h"])
        x0, y0, x1, y1 = crop_box(c["points"], c["w"], c["h"])
        small, s = shrink(img[y0:y1, x0:x1], MAX_SIDE)
        x, r = preproc(small, (SIDE, SIDE), None, None)  # 3 x 960 x 960, RGB, 0..1
        idx = np.linspace(0, SIDE - 1, GRID).round().astype(int)
        grid = x[:, idx][:, :, idx]  # 3 x GRID x GRID
        levels = np.rint(grid * 255).astype(np.uint8)
        out.append({
            "name": c["name"], "w": c["w"], "h": c["h"], "points": c["points"],
            "crop": [x0, y0, x1, y1], "scale": s * r, "grid": idx.tolist(),
            "rgb": base64.b64encode(levels.tobytes()).decode(),
        })
    with open(args.out, "w", newline="\n") as f:
        json.dump({"side": SIDE, "cases": out}, f, indent=1)
        f.write("\n")


if __name__ == "__main__":
    main()
