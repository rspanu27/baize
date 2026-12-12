"""
Trains the ball detector (task 5.12): YOLOX (Apache-2.0,
https://github.com/Megvii-BaseDetection/YOLOX, release 0.1.1rc0), one class, "ball".

  PYTHONPATH=<YOLOX source> python scripts/synth/train_yolox.py --data <dir> --out <run dir>
      [--fold 0|1|2|all] [--model nano|tiny] [--weights <.pth>] [--epochs 60] [--batch 32]
      [--size 960] [--repeat instagram=8,pix2pockets=2] [--device cuda|cpu]

--data is either a folder made by build_dataset.py (images/, labels/, manifest.csv) or, as in
the first run, a render.py output folder (pictures and labels side by side, no manifest).

With a manifest, --fold k trains on every picture outside real-picture fold k and tests on
fold k at the end; --fold all trains on everything (the model to ship). Synthetic pictures of
fold "val" are never trained on and are checked every few epochs. No checkpoint is chosen by
its test score: the run trains for a fixed number of epochs and keeps the final averaged
weights, so the test figures of a fold are honest.

Real pictures are few (tens against thousands rendered), so each counts several times in the
pool that pictures are drawn from (--repeat), and augmentation makes the copies differ. An epoch
is --epoch-size draws from that pool (all of it when 0); fewer draws per epoch keep the CPU
work of the augmentation, which is what limits speed on a GPU machine, within bounds.

YOLOX's own trainer needs TensorBoard and the old repository's launcher, so this is a small
loop of our own around its model, loss and augmentation, kept close to its recipe: SGD with
Nesterov momentum, a warm-up then cosine learning rate, mosaic augmentation switched off with
an L1 loss added for the last epochs, and an exponential moving average of the weights. Two
departures, both for small balls: boxes are kept down to 2 pixels (YOLOX drops those under 8),
and the input is larger than YOLOX-Nano's 416.

The run directory gets last.pth (to resume), best.pth (the final averaged weights, the name
export_eval.py expects), log.csv and, after a fold run, test.json.
"""

import argparse
import csv
import json
import math
import os
import random
import time
import zlib

import cv2
import numpy as np
import torch
import torch.nn as nn
from torch.utils.data import DataLoader, RandomSampler

from yolox.data.data_augment import _distort, _mirror, preproc
from yolox.data.datasets.datasets_wrapper import Dataset
from yolox.data.datasets.mosaicdetection import MosaicDetection
from yolox.exp import get_exp
from yolox.utils import postprocess
from yolox.utils.boxes import xyxy2cxcywh

MEANS = (0.485, 0.456, 0.406)
STD = (0.229, 0.224, 0.225)
THRESHOLDS = (0.2, 0.3, 0.4, 0.5)


class ModelEMA:
    """An exponential moving average of the weights, as YOLOX keeps (its own helper imports
    NVIDIA's apex). The decay ramps up over the first few thousand updates."""

    def __init__(self, model, decay=0.9998):
        import copy

        self.ema = copy.deepcopy(model).eval()
        for p in self.ema.parameters():
            p.requires_grad_(False)
        self.decay = lambda n: decay * (1 - math.exp(-n / 2000))
        self.updates = 0

    @torch.no_grad()
    def update(self, model):
        self.updates += 1
        d = self.decay(self.updates)
        own = model.state_dict()
        for k, v in self.ema.state_dict().items():
            if v.dtype.is_floating_point:
                v.mul_(d).add_(own[k].detach(), alpha=1 - d)


class Pictures:
    """Where a set's pictures and labels are, for either folder layout."""

    def __init__(self, root):
        self.root = root
        self.flat = not os.path.exists(os.path.join(root, "manifest.csv"))

    def image(self, i):
        return os.path.join(self.root, i + ".jpg") if self.flat else os.path.join(self.root, "images", i + ".jpg")

    def label(self, i):
        return os.path.join(self.root, i + ".txt") if self.flat else os.path.join(self.root, "labels", i + ".txt")

    def boxes(self, i, w, h):
        rows = []
        with open(self.label(i), encoding="utf-8") as f:
            for line in f:
                p = line.split()
                if len(p) == 5:
                    c, cx, cy, bw, bh = (float(v) for v in p)
                    rows.append([(cx - bw / 2) * w, (cy - bh / 2) * h, (cx + bw / 2) * w, (cy + bh / 2) * h, c])
        return np.array(rows, dtype=np.float32).reshape(-1, 5)


class BallDataset(Dataset):
    """Pictures held in memory, already shrunk to fit the input size (mosaic would shrink them
    to that anyway), so the workers do not decode JPEGs again every epoch."""

    def __init__(self, pics, ids, input_dim):
        super().__init__(input_dim)
        self.ids = ids
        self.preproc = None
        self.cache = {}
        side = max(input_dim)
        for i in sorted(set(ids)):
            img = cv2.imread(pics.image(i))
            h, w = img.shape[:2]
            target = pics.boxes(i, w, h)
            s = min(1.0, side / max(h, w))
            if s < 1.0:
                img = cv2.resize(img, (round(w * s), round(h * s)), interpolation=cv2.INTER_AREA)
                target[:, :4] *= s
            self.cache[i] = (img, target)

    def __len__(self):
        return len(self.ids)

    def load_anno(self, index):
        return self.cache[self.ids[index]][1].copy()

    def pull_item(self, index):
        img, target = self.cache[self.ids[index]]
        return img.copy(), target.copy(), img.shape[:2], index

    @Dataset.resize_getitem
    def __getitem__(self, index):
        img, target, info, idx = self.pull_item(index)
        if self.preproc is not None:
            img, target = self.preproc(img, target, self.input_dim)
        return img, target, info, idx


class SmallBoxTrainTransform:
    """YOLOX's TrainTransform, keeping boxes down to `min_side` pixels instead of 8."""

    def __init__(self, max_labels=120, min_side=2.0):
        self.max_labels = max_labels
        self.min_side = min_side

    def __call__(self, image, targets, input_dim):
        boxes = targets[:, :4].copy()
        labels = targets[:, 4].copy()
        if len(boxes) == 0:
            image, _ = preproc(image, input_dim, MEANS, STD)
            return np.ascontiguousarray(image, dtype=np.float32), np.zeros((self.max_labels, 5), dtype=np.float32)
        image_t = _distort(image)
        image_t, boxes = _mirror(image_t, boxes)
        image_t, r = preproc(image_t, input_dim, MEANS, STD)
        boxes = xyxy2cxcywh(boxes) * r
        keep = np.minimum(boxes[:, 2], boxes[:, 3]) > self.min_side
        targets_t = np.hstack((labels[keep][:, None], boxes[keep]))
        padded = np.zeros((self.max_labels, 5), dtype=np.float32)
        padded[: min(len(targets_t), self.max_labels)] = targets_t[: self.max_labels]
        return np.ascontiguousarray(image_t, dtype=np.float32), padded


def read_manifest(root):
    with open(os.path.join(root, "manifest.csv"), encoding="utf-8") as f:
        return list(csv.DictReader(f))


def split(pics, fold, repeat):
    """Training ids (real ones repeated), the synthetic check set, and the test set by source."""
    if pics.flat:
        ids = sorted(f[:-4] for f in os.listdir(pics.root) if f.endswith(".txt") and os.path.exists(os.path.join(pics.root, f[:-4] + ".jpg")))
        val = [i for i in ids if zlib.crc32(i.encode()) % 1000 < 50]
        return [i for i in ids if i not in set(val)], val, {}
    train, val, test = [], [], {}
    for r in read_manifest(pics.root):
        if r["fold"] == "val":
            val.append(r["id"])
        elif fold != "all" and r["fold"] == str(fold):
            test.setdefault(r["source"], []).append(r["id"])
        else:
            train.extend([r["id"]] * repeat.get(r["source"], 1))
    return train, val, test


def build_model(name, weights, yolox_dir=None):
    yolox_dir = yolox_dir or os.environ["PYTHONPATH"].split(os.pathsep)[0]
    exp_file = os.path.join(yolox_dir, "exps", "default", "nano.py" if name == "nano" else "yolox_tiny.py")
    exp = get_exp(exp_file, None)
    exp.num_classes = 1
    model = exp.get_model()
    if weights:
        ck = torch.load(weights, map_location="cpu", weights_only=False)
        state = ck["model"]
        own = model.state_dict()
        kept = {k: v for k, v in state.items() if k in own and own[k].shape == v.shape}
        model.load_state_dict(kept, strict=False)
        print(f"loaded {len(kept)}/{len(own)} tensors from {os.path.basename(weights)}")
    return model


def optimizer_for(model, lr):
    no_decay, decay, biases = [], [], []
    for _, m in model.named_modules():
        if hasattr(m, "bias") and isinstance(m.bias, nn.Parameter):
            biases.append(m.bias)
        if isinstance(m, nn.BatchNorm2d) or "bn" in type(m).__name__.lower():
            no_decay.append(m.weight)
        elif hasattr(m, "weight") and isinstance(m.weight, nn.Parameter):
            decay.append(m.weight)
    opt = torch.optim.SGD(no_decay, lr=lr, momentum=0.9, nesterov=True)
    opt.add_param_group({"params": decay, "weight_decay": 5e-4})
    opt.add_param_group({"params": biases})
    return opt


def lr_at(it, warmup, base, no_aug_from):
    if it < warmup:
        return base * (it / warmup) ** 2
    if it >= no_aug_from:
        return base * 0.05
    progress = (it - warmup) / max(1, no_aug_from - warmup)
    return base * 0.05 + 0.5 * (base - base * 0.05) * (1 + math.cos(math.pi * progress))


@torch.no_grad()
def evaluate(model, pics, ids, size, device, conf=0.25, iou_match=0.5):
    """AP50, precision and recall at `conf` (box overlap 0.5), and, at several score thresholds,
    the share of balls found and false balls per picture counting a ball found when a
    detection's centre is inside its box (the boxes of far balls are a few pixels, where box
    overlap is a poor test). The last is how docs/DATASETS.md reports real pictures."""
    model.eval()
    scored, n_gt, tp_at, fp_at = [], 0, 0, 0
    found = {t: 0 for t in THRESHOLDS}
    false = {t: 0 for t in THRESHOLDS}
    for i in ids:
        img = cv2.imread(pics.image(i))
        h, w = img.shape[:2]
        x, r = preproc(img, (size, size), MEANS, STD)
        out = postprocess(model(torch.from_numpy(x)[None].to(device)), 1, conf_thre=0.01, nms_thre=0.45)[0]
        gts = pics.boxes(i, w, h)[:, :4]
        n_gt += len(gts)
        dets = np.zeros((0, 5), np.float32) if out is None else out.cpu().numpy()
        dets = np.column_stack([dets[:, :4] / r, dets[:, 4] * dets[:, 5]]) if len(dets) else np.zeros((0, 5), np.float32)
        dets = dets[np.argsort(-dets[:, 4])]
        used = np.zeros(len(gts), dtype=bool)
        for box in dets:
            hit = False
            if len(gts):
                ix0 = np.maximum(gts[:, 0], box[0]); iy0 = np.maximum(gts[:, 1], box[1])
                ix1 = np.minimum(gts[:, 2], box[2]); iy1 = np.minimum(gts[:, 3], box[3])
                inter = np.clip(ix1 - ix0, 0, None) * np.clip(iy1 - iy0, 0, None)
                union = (box[2] - box[0]) * (box[3] - box[1]) + (gts[:, 2] - gts[:, 0]) * (gts[:, 3] - gts[:, 1]) - inter
                iou = np.where(used, 0, inter / np.maximum(union, 1e-9))
                j = int(np.argmax(iou))
                if iou[j] >= iou_match:
                    used[j] = True
                    hit = True
            scored.append((box[4], hit))
            if box[4] >= conf:
                tp_at += hit
                fp_at += not hit
        for t in THRESHOLDS:
            taken = np.zeros(len(gts), dtype=bool)
            for box in dets[dets[:, 4] >= t]:
                cx, cy = (box[0] + box[2]) / 2, (box[1] + box[3]) / 2
                inside = (~taken) & (gts[:, 0] <= cx) & (cx <= gts[:, 2]) & (gts[:, 1] <= cy) & (cy <= gts[:, 3]) if len(gts) else np.zeros(0, bool)
                if inside.any():
                    taken[int(np.argmax(inside))] = True
                    found[t] += 1
                else:
                    false[t] += 1
    scored.sort(key=lambda s: -s[0])
    tp = np.cumsum([s[1] for s in scored]) if scored else np.zeros(0)
    fp = np.cumsum([not s[1] for s in scored]) if scored else np.zeros(0)
    recall = tp / max(n_gt, 1)
    precision = tp / np.maximum(tp + fp, 1)
    ap = sum((precision[recall >= t].max() if np.any(recall >= t) else 0) for t in np.linspace(0, 1, 101)) / 101
    model.train()
    return {
        "pictures": len(ids), "balls": n_gt, "ap50": float(ap),
        "precision": tp_at / max(tp_at + fp_at, 1), "recall": tp_at / max(n_gt, 1),
        "centre": [{"threshold": t, "found": found[t] / max(n_gt, 1), "falsePerPicture": false[t] / max(len(ids), 1),
                    "foundCount": found[t], "falseCount": false[t]} for t in THRESHOLDS],
    }


def parse_repeat(text):
    out = {}
    for part in filter(None, text.split(",")):
        k, v = part.split("=")
        out[k.strip()] = int(v)
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--data", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--fold", default="all", help="real-picture fold to test on (0, 1, ...), or all")
    ap.add_argument("--model", default="nano", choices=["nano", "tiny"])
    ap.add_argument("--weights")
    ap.add_argument("--epochs", type=int, default=60)
    ap.add_argument("--batch", type=int, default=32)
    ap.add_argument("--size", type=int, default=960)
    ap.add_argument("--repeat", default="instagram=8,pix2pockets=2")
    ap.add_argument("--epoch-size", type=int, default=0, help="pictures drawn per epoch (0: the whole pool)")
    ap.add_argument("--workers", type=int, default=4)
    ap.add_argument("--threads", type=int, default=0, help="CPU threads for PyTorch (0: its default)")
    ap.add_argument("--device", default="cuda" if torch.cuda.is_available() else "cpu")
    ap.add_argument("--lr", type=float, default=0.01, help="learning rate per 64 pictures")
    ap.add_argument("--no-aug-epochs", type=int, default=10)
    ap.add_argument("--eval-every", type=int, default=10)
    ap.add_argument("--max-iters", type=int, default=0, help="stop after this many iterations (a smoke test)")
    args = ap.parse_args()

    if args.threads:
        torch.set_num_threads(args.threads)
    random.seed(0)
    np.random.seed(0)
    torch.manual_seed(0)
    device = torch.device(args.device)
    amp = device.type == "cuda"
    os.makedirs(args.out, exist_ok=True)
    pics = Pictures(args.data)
    train_ids, val_ids, test = split(pics, args.fold, parse_repeat(args.repeat))
    print(f"pool of {len(train_ids)} ({len(set(train_ids))} pictures), {args.epoch_size or len(train_ids)} drawn per epoch, {len(val_ids)} synthetic for checking, "
          f"test: {', '.join(f'{k} {len(v)}' for k, v in test.items()) or 'none'}; device {device}", flush=True)

    size = (args.size, args.size)
    t0 = time.time()
    base = BallDataset(pics, train_ids, size)
    print(f"pictures loaded in {time.time() - t0:.0f} s", flush=True)
    data = MosaicDetection(
        base, img_size=size, mosaic=True, preproc=SmallBoxTrainTransform(),
        degrees=5.0, translate=0.1, scale=(0.5, 1.5), shear=1.0, enable_mixup=False,
    )
    sampler = RandomSampler(data, num_samples=args.epoch_size or len(data), generator=torch.Generator().manual_seed(0))
    loader = DataLoader(data, batch_size=args.batch, sampler=sampler, num_workers=args.workers, drop_last=True,
                        persistent_workers=args.workers > 0, pin_memory=amp)

    model = build_model(args.model, args.weights).to(device)
    model.train()
    ema = ModelEMA(model, 0.9998)
    lr = args.lr / 64 * args.batch
    opt = optimizer_for(model, lr)
    scaler = torch.amp.GradScaler("cuda", enabled=amp)
    per_epoch = len(loader)
    warmup = per_epoch * 3
    no_aug_from = per_epoch * (args.epochs - args.no_aug_epochs)
    start_epoch = 0

    last = os.path.join(args.out, "last.pth")
    if os.path.exists(last):
        ck = torch.load(last, map_location=device, weights_only=False)
        model.load_state_dict(ck["model"])
        ema.ema.load_state_dict(ck["ema"])
        ema.updates = ck["ema_updates"]
        opt.load_state_dict(ck["optimizer"])
        scaler.load_state_dict(ck.get("scaler", scaler.state_dict()))
        start_epoch = ck["epoch"] + 1
        print(f"resumed after epoch {ck['epoch']}")

    log_path = os.path.join(args.out, "log.csv")
    new_log = not os.path.exists(log_path)
    log = open(log_path, "a", newline="", encoding="utf-8")
    writer = csv.writer(log)
    if new_log:
        writer.writerow(["epoch", "loss", "iou", "conf", "cls", "l1", "lr", "seconds", "ap50", "precision", "recall"])

    it = start_epoch * per_epoch
    for epoch in range(start_epoch, args.epochs):
        if epoch * per_epoch >= no_aug_from:
            data.enable_mosaic = False
            model.head.use_l1 = True
        t0 = time.time()
        sums = np.zeros(5)
        n = 0
        for imgs, targets, _, _ in loader:
            for g in opt.param_groups:
                g["lr"] = lr_at(it, warmup, lr, no_aug_from)
            imgs = imgs.to(device, non_blocking=True).float()
            targets = targets.to(device, non_blocking=True).float()
            with torch.autocast(device.type, enabled=amp):
                out = model(imgs, targets)
            opt.zero_grad(set_to_none=True)
            scaler.scale(out["total_loss"]).backward()
            scaler.step(opt)
            scaler.update()
            ema.update(model)
            sums += [float(out[k].detach()) if torch.is_tensor(out[k]) else float(out[k]) for k in ("total_loss", "iou_loss", "conf_loss", "cls_loss", "l1_loss")]
            n += 1
            it += 1
            if n % 50 == 0:
                print(f"epoch {epoch} {n}/{per_epoch} loss {sums[0] / n:.3f} {(time.time() - t0) / n:.2f} s/batch", flush=True)
            if args.max_iters and it >= args.max_iters:
                break
        metrics = {}
        if (epoch + 1) % args.eval_every == 0 or epoch + 1 == args.epochs or args.max_iters:
            metrics = evaluate(ema.ema, pics, val_ids, args.size, device)
            print(f"epoch {epoch} synthetic check: AP50 {metrics['ap50']:.3f} precision {metrics['precision']:.3f} recall {metrics['recall']:.3f}", flush=True)
        state = {"model": model.state_dict(), "ema": ema.ema.state_dict(), "ema_updates": ema.updates,
                 "optimizer": opt.state_dict(), "scaler": scaler.state_dict(), "epoch": epoch, "args": vars(args)}
        torch.save(state, last)
        writer.writerow([epoch, *(sums / max(n, 1)).round(4), round(opt.param_groups[0]["lr"], 6), round(time.time() - t0),
                         *(round(metrics[k], 4) if metrics else "" for k in ("ap50", "precision", "recall"))])
        log.flush()
        if args.max_iters and it >= args.max_iters:
            break
    log.close()

    final = {k: v.detach().cpu() for k, v in ema.ema.state_dict().items()}
    torch.save({"model": final, "args": vars(args), "metrics": metrics, "epoch": epoch}, os.path.join(args.out, "best.pth"))
    if test:
        report = {"fold": args.fold, "epochs": epoch + 1, "synthetic": metrics,
                  "test": {src: evaluate(ema.ema, pics, ids, args.size, device) for src, ids in sorted(test.items())}}
        with open(os.path.join(args.out, "test.json"), "w", encoding="utf-8") as f:
            json.dump(report, f, indent=1)
        for src, m in report["test"].items():
            c = next(c for c in m["centre"] if c["threshold"] == 0.4)
            print(f"fold {args.fold} test {src}: AP50 {m['ap50']:.3f}; score >= 0.4: found {100 * c['found']:.1f} % of {m['balls']} balls, "
                  f"{c['falsePerPicture']:.2f} false per picture", flush=True)


if __name__ == "__main__":
    main()
