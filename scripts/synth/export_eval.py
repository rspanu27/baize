"""
Exports a trained ball detector (train_yolox.py's best.pth) to ONNX for the browser, checks
the ONNX model against PyTorch, and measures it on real labelled photos.

  set PYTHONPATH=<train-env>/YOLOX
  <train-env>/Scripts/python scripts/synth/export_eval.py --ckpt <run>/best.pth --out <run>
      [--real <dir with images/ and labels/>] [--real-classes 0,1,3,4]

The ONNX model takes a 1x3xSxS float tensor, made exactly as train_yolox.py does: the picture
resized to fit S by S (top-left aligned), padded with grey 114, RGB, divided by 255,
normalised with the ImageNet means and deviations. It returns 1xNx6 rows: centre x, centre y,
width, height (input pixels), objectness, ball score.

The real-photo measurement counts a ball found when a detection's centre falls inside its
labelled box (boxes of far balls are a few pixels, where box overlap is a poor test), and
reports recall and false detections per picture at several score thresholds.
"""

import argparse
import json
import os
import sys

import cv2
import numpy as np
import torch

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from train_yolox import MEANS, STD, build_model  # noqa: E402
from yolox.data.data_augment import preproc  # noqa: E402
from yolox.utils import postprocess  # noqa: E402


def load(ckpt_path):
    ck = torch.load(ckpt_path, map_location="cpu", weights_only=False)
    model = build_model(ck["args"]["model"], None)
    model.load_state_dict(ck["model"])
    model.eval()
    model.head.decode_in_inference = True
    return model, ck["args"]["size"], ck


def export(model, size, path):
    dummy = torch.zeros(1, 3, size, size)
    try:  # the classic exporter; `dynamo` exists only from PyTorch 2.5
        torch.onnx.export(model, dummy, path, input_names=["images"], output_names=["output"], opset_version=17, dynamo=False)
    except TypeError:
        torch.onnx.export(model, dummy, path, input_names=["images"], output_names=["output"], opset_version=17)
    import onnxruntime as ort

    x = np.random.default_rng(0).normal(0, 1, (1, 3, size, size)).astype(np.float32)
    ref = model(torch.from_numpy(x)).detach().numpy()
    got = ort.InferenceSession(path, providers=["CPUExecutionProvider"]).run(None, {"images": x})[0]
    err = float(np.abs(ref - got).max())
    print(f"ONNX {os.path.getsize(path) / 1e6:.1f} MB, output {got.shape}, largest difference from PyTorch {err:.2e}")
    return err


@torch.no_grad()
def measure_real(model, size, root, classes):
    imgs = os.path.join(root, "images")
    labels = os.path.join(root, "labels")
    thresholds = [0.1, 0.2, 0.3, 0.4, 0.5]
    found = {t: 0 for t in thresholds}
    false = {t: 0 for t in thresholds}
    n_balls = 0
    names = sorted(os.listdir(imgs))
    for name in names:
        img = cv2.imread(os.path.join(imgs, name))
        h, w = img.shape[:2]
        gts = []
        with open(os.path.join(labels, os.path.splitext(name)[0] + ".txt"), encoding="utf-8") as f:
            for line in f:
                p = line.split()
                if len(p) == 5 and int(float(p[0])) in classes:
                    _, cx, cy, bw, bh = (float(v) for v in p)
                    gts.append(((cx - bw / 2) * w, (cy - bh / 2) * h, (cx + bw / 2) * w, (cy + bh / 2) * h))
        n_balls += len(gts)
        x, r = preproc(img, (size, size), MEANS, STD)
        out = postprocess(model(torch.from_numpy(x)[None]), 1, conf_thre=min(thresholds), nms_thre=0.45)[0]
        dets = [] if out is None else [(float(d[4] * d[5]), (d[0] + d[2]) / 2 / r, (d[1] + d[3]) / 2 / r) for d in out.numpy()]
        for t in thresholds:
            used = [False] * len(gts)
            for score, cx, cy in sorted(dets, reverse=True):
                if score < t:
                    continue
                hit = next((i for i, (x0, y0, x1, y1) in enumerate(gts) if not used[i] and x0 <= cx <= x1 and y0 <= cy <= y1), None)
                if hit is None:
                    false[t] += 1
                else:
                    used[hit] = True
                    found[t] += 1
    rows = [{"threshold": t, "recall": found[t] / max(n_balls, 1), "falsePerPicture": false[t] / len(names)} for t in thresholds]
    for row in rows:
        print(f"score >= {row['threshold']:.1f}: found {100 * row['recall']:.1f} % of {n_balls} balls, {row['falsePerPicture']:.2f} false per picture ({len(names)} pictures)")
    return rows


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--ckpt", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--real")
    ap.add_argument("--real-classes", default="0,1,3,4", help="label classes that are balls (pix2pockets: Black, Cue, Solid, Striped)")
    args = ap.parse_args()
    torch.set_num_threads(8)
    model, size, ck = load(args.ckpt)
    report = {"epoch": ck.get("epoch"), "synthetic": ck.get("metrics"), "inputSize": size}
    report["onnxMaxError"] = export(model, size, os.path.join(args.out, "ball-detector.onnx"))
    if args.real:
        report["real"] = measure_real(model, size, args.real, {int(c) for c in args.real_classes.split(",")})
    with open(os.path.join(args.out, "report.json"), "w", encoding="utf-8") as f:
        json.dump(report, f, indent=1)


if __name__ == "__main__":
    main()
