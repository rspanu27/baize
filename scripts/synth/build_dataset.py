"""
Builds one training set for the ball detector from every labelled source, ready to upload:

  python scripts/synth/build_dataset.py --out <dir>
      --synthetic <render dir> [--synthetic <another render dir>]
      [--pix2pockets <dir with images/ and labels/>]
      [--instagram <dir with the screenshots> --instagram-labels <labels.json>]
      [--folds 3] [--max-side 1280]

Output: <dir>/images/<id>.jpg, <dir>/labels/<id>.txt (YOLO: 0 cx cy w h, as shares of the
picture) and <dir>/manifest.csv with one row per picture: id, source, group, fold.

- Synthetic pictures (render.py) are copied as they are. Fold -1: never tested on, except a
  stable 5 % that is held out for checking (fold "val").
- Real pictures are cropped to the table, as the app will crop to the table it finds before
  running the detector. pix2pockets: the hull of its labelled sights (diamonds) plus a
  margin; its classes Black, Cue, Solid, Striped become "ball" and Dot (the sights) is dropped.
  Instagram screenshots: the crop, masks and ball boxes in labels.json, checked by hand. Masked
  areas (other tables) and objects marked "ignore" are painted over with the colour around them.
- Real pictures are split into folds by group, so that pictures of the same table or the same
  match are always on the same side of a split: Instagram groups come from labels.json;
  pix2pockets pictures are grouped by frame number (its "12", "12f" and "12t" are versions of
  one frame) and then by the look of the table (a fixed k-means on the cloth's colour and the
  table's shape), since the set does not say which match a frame comes from.
"""

import argparse
import csv
import json
import os
import shutil
import zlib

import cv2
import numpy as np

P2P_BALLS = {0, 1, 3, 4}  # Black, Cue, Solid, Striped
P2P_DOT = 2


def write_labels(path, boxes, w, h):
    """boxes: centre x, centre y, width, height in pixels of a w x h picture."""
    with open(path, "w", encoding="utf-8", newline="\n") as f:
        for cx, cy, bw, bh in boxes:
            f.write(f"0 {cx / w:.6f} {cy / h:.6f} {bw / w:.6f} {bh / h:.6f}\n")


def shrink(img, boxes, max_side):
    h, w = img.shape[:2]
    s = min(1.0, max_side / max(h, w))
    if s < 1.0:
        img = cv2.resize(img, (round(w * s), round(h * s)), interpolation=cv2.INTER_AREA)
        boxes = [[v * s for v in b] for b in boxes]
    return img, boxes


def paint_over(img, x0, y0, x1, y1):
    """Fills a rectangle with the median colour of a band around it."""
    h, w = img.shape[:2]
    x0, y0, x1, y1 = max(0, int(x0)), max(0, int(y0)), min(w, int(x1)), min(h, int(y1))
    pad = max(4, (x1 - x0) // 4)
    X0, Y0, X1, Y1 = max(0, x0 - pad), max(0, y0 - pad), min(w, x1 + pad), min(h, y1 + pad)
    ring = img[Y0:Y1, X0:X1].reshape(-1, 3)
    img[y0:y1, x0:x1] = np.median(ring, axis=0).astype(np.uint8)


def assign_folds(groups_with_sizes, folds):
    """Largest groups first, each to the fold with the fewest pictures so far (ties by index)."""
    load = [0] * folds
    out = {}
    for g, n in sorted(groups_with_sizes.items(), key=lambda kv: (-kv[1], kv[0])):
        f = min(range(folds), key=lambda i: (load[i], i))
        out[g] = f
        load[f] += n
    return out


def read_yolo(path, w, h):
    rows = []
    with open(path, encoding="utf-8") as f:
        for line in f:
            p = line.split()
            if len(p) == 5:
                c, cx, cy, bw, bh = int(float(p[0])), *(float(v) for v in p[1:])
                rows.append((c, cx * w, cy * h, bw * w, bh * h))
    return rows


def kmeans(x, k, iters=50):
    """Plain k-means with a fixed start (evenly spaced points after sorting), so it is repeatable."""
    order = np.argsort(x[:, 0] + x[:, 1] + x[:, 2])
    centres = x[order[np.linspace(0, len(x) - 1, k).astype(int)]].copy()
    for _ in range(iters):
        lab = np.argmin(((x[:, None] - centres[None]) ** 2).sum(-1), axis=1)
        for j in range(k):
            if np.any(lab == j):
                centres[j] = x[lab == j].mean(0)
    return lab


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", required=True)
    ap.add_argument("--synthetic", action="append", default=[])
    ap.add_argument("--pix2pockets")
    ap.add_argument("--instagram")
    ap.add_argument("--instagram-labels")
    ap.add_argument("--folds", type=int, default=3)
    ap.add_argument("--p2p-groups", type=int, default=12)
    ap.add_argument("--max-side", type=int, default=1280)
    args = ap.parse_args()

    img_dir, lab_dir = os.path.join(args.out, "images"), os.path.join(args.out, "labels")
    os.makedirs(img_dir, exist_ok=True)
    os.makedirs(lab_dir, exist_ok=True)
    rows = []

    for k, src in enumerate(args.synthetic):
        n = 0
        for name in sorted(os.listdir(src)):
            if not name.endswith(".txt") or not os.path.exists(os.path.join(src, name[:-4] + ".jpg")):
                continue
            sid = f"syn{k}-{name[:-4]}"
            shutil.copyfile(os.path.join(src, name[:-4] + ".jpg"), os.path.join(img_dir, sid + ".jpg"))
            shutil.copyfile(os.path.join(src, name), os.path.join(lab_dir, sid + ".txt"))
            fold = "val" if zlib.crc32(sid.encode()) % 1000 < 50 else -1
            rows.append([sid, "synthetic", f"syn{k}", fold])
            n += 1
        print(f"synthetic {src}: {n} pictures")

    if args.pix2pockets:
        root = args.pix2pockets
        names = sorted(os.listdir(os.path.join(root, "images")))
        crops, looks = {}, {}
        for name in names:
            img = cv2.imread(os.path.join(root, "images", name))
            h, w = img.shape[:2]
            labels = read_yolo(os.path.join(root, "labels", os.path.splitext(name)[0] + ".txt"), w, h)
            dots = np.array([(cx, cy) for c, cx, cy, _, _ in labels if c == P2P_DOT], np.float32)
            balls = [(cx, cy, bw, bh) for c, cx, cy, bw, bh in labels if c in P2P_BALLS]
            if len(dots) >= 6:
                x, y, bw, bh = cv2.boundingRect(cv2.convexHull(dots).astype(np.int32))
                m = int(0.04 * max(bw, bh))
                x0, y0, x1, y1 = max(0, x - m), max(0, y - m), min(w, x + bw + m), min(h, y + bh + m)
            else:
                x0, y0, x1, y1 = 0, 0, w, h
            inside = [b for b in balls if x0 <= b[0] <= x1 and y0 <= b[1] <= y1]
            crop = img[y0:y1, x0:x1]
            crops[name] = (crop, [(cx - x0, cy - y0, bw, bh) for cx, cy, bw, bh in inside])
            small = cv2.resize(crop, (16, 8), interpolation=cv2.INTER_AREA).astype(np.float32) / 255
            looks[name] = np.concatenate([small.reshape(-1, 3).mean(0), np.median(small.reshape(-1, 3), 0), [crop.shape[1] / crop.shape[0] / 4]])
        frame = lambda n: n.split("_png")[0].rstrip("aft")
        bases = sorted({frame(n) for n in names})
        base_look = np.array([np.mean([looks[n] for n in names if frame(n) == b], 0) for b in bases])
        cluster = dict(zip(bases, kmeans(base_look, args.p2p_groups)))
        groups = {n: f"p2p{cluster[frame(n)]}" for n in names}
        sizes = {}
        for g in groups.values():
            sizes[g] = sizes.get(g, 0) + 1
        fold_of = assign_folds(sizes, args.folds)
        for i, name in enumerate(names):
            crop, boxes = crops[name]
            crop, boxes = shrink(crop, boxes, args.max_side)
            sid = f"p2p-{i:03d}"
            cv2.imwrite(os.path.join(img_dir, sid + ".jpg"), crop, [cv2.IMWRITE_JPEG_QUALITY, 92])
            write_labels(os.path.join(lab_dir, sid + ".txt"), boxes, crop.shape[1], crop.shape[0])
            rows.append([sid, "pix2pockets", groups[name], fold_of[groups[name]]])
        print(f"pix2pockets: {len(names)} pictures in {len(sizes)} groups")

    if args.instagram:
        spec = json.load(open(args.instagram_labels, encoding="utf-8"))["pictures"]
        sizes = {}
        for p in spec:
            sizes[p["group"]] = sizes.get(p["group"], 0) + 1
        fold_of = assign_folds(sizes, args.folds)
        for i, p in enumerate(spec):
            img = cv2.imread(os.path.join(args.instagram, p["file"]))
            for x0, y0, x1, y1 in p["masks"]:
                paint_over(img, x0, y0, x1, y1)
            for cx, cy, bw, bh in p["ignore"]:
                paint_over(img, cx - bw * 0.6, cy - bh * 0.6, cx + bw * 0.6, cy + bh * 0.6)
            x0, y0, x1, y1 = p["crop"]
            crop = img[y0:y1, x0:x1]
            boxes = [(cx - x0, cy - y0, bw, bh) for cx, cy, bw, bh in p["balls"]]
            crop, boxes = shrink(crop, boxes, args.max_side)
            sid = f"ig-{i:02d}"
            cv2.imwrite(os.path.join(img_dir, sid + ".jpg"), crop, [cv2.IMWRITE_JPEG_QUALITY, 92])
            write_labels(os.path.join(lab_dir, sid + ".txt"), boxes, crop.shape[1], crop.shape[0])
            rows.append([sid, "instagram", p["group"], fold_of[p["group"]]])
        print(f"instagram: {len(spec)} pictures in {len(sizes)} groups")

    with open(os.path.join(args.out, "manifest.csv"), "w", newline="", encoding="utf-8") as f:
        w = csv.writer(f)
        w.writerow(["id", "source", "group", "fold"])
        w.writerows(rows)
    for src in ("synthetic", "pix2pockets", "instagram"):
        per = {}
        for r in rows:
            if r[1] == src:
                per[r[3]] = per.get(r[3], 0) + 1
        if per:
            print(src, "pictures per fold:", dict(sorted(per.items(), key=lambda kv: str(kv[0]))))


if __name__ == "__main__":
    main()
