"""
Trains the ball detector (task 5.12) on the synthetic photos from render.py: YOLOX (Apache-2.0,
https://github.com/Megvii-BaseDetection/YOLOX, release 0.1.1rc0), one class, "ball".

Run it with the training environment's Python, with YOLOX's source on the path:

  set PYTHONPATH=<train-env>/YOLOX
  <train-env>/Scripts/python scripts/synth/train_yolox.py --data <render dir> --out <run dir>
      [--model nano|tiny] [--weights <yolox_nano.pth>] [--epochs 80] [--batch 16] [--size 640]

YOLOX's own trainer needs TensorBoard and the old repository's launcher, so this is a small
loop of our own around its model, loss and augmentation, kept close to its recipe: SGD with
Nesterov momentum, a warm-up then cosine learning rate, mosaic augmentation switched off with
an L1 loss added for the last epochs, and an exponential moving average of the weights.

Two departures from the recipe, both for small balls:
  - YOLOX drops every box under 8 pixels after resizing; ours keep boxes down to 2 pixels,
    because a far ball in a phone photo of a whole table is a few pixels across.
  - The default input is 640 (YOLOX-Nano's is 416), for the same reason.

The run directory gets last.pth (to resume), best.pth (best AP50 on the validation split) and
log.csv. Only CPU training is supported here (the project's PC has no CUDA GPU).
"""

import argparse
import csv
import math
import os
import random
import time
import zlib

import cv2
import numpy as np
import torch
import torch.nn as nn
from torch.utils.data import DataLoader

from yolox.data.data_augment import _distort, _mirror, preproc
from yolox.data.datasets.datasets_wrapper import Dataset
from yolox.data.datasets.mosaicdetection import MosaicDetection
from yolox.exp import get_exp
from yolox.utils import postprocess
from yolox.utils.boxes import xyxy2cxcywh

MEANS = (0.485, 0.456, 0.406)
STD = (0.229, 0.224, 0.225)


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


class BallDataset(Dataset):
    """Pictures and YOLO labels (class cx cy w h, fractions) as written by render.py."""

    def __init__(self, root, ids, input_dim):
        super().__init__(input_dim)
        self.root = root
        self.ids = ids
        self.preproc = None

    def __len__(self):
        return len(self.ids)

    def load_anno(self, index):
        return self._labels(index)[0]

    def _labels(self, index):
        img = cv2.imread(os.path.join(self.root, self.ids[index] + ".jpg"))
        h, w = img.shape[:2]
        rows = []
        with open(os.path.join(self.root, self.ids[index] + ".txt"), encoding="utf-8") as f:
            for line in f:
                parts = line.split()
                if len(parts) != 5:
                    continue
                c, cx, cy, bw, bh = (float(v) for v in parts)
                rows.append([(cx - bw / 2) * w, (cy - bh / 2) * h, (cx + bw / 2) * w, (cy + bh / 2) * h, c])
        target = np.array(rows, dtype=np.float32).reshape(-1, 5)
        return target, img

    def pull_item(self, index):
        target, img = self._labels(index)
        return img, target, img.shape[:2], index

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


def split_ids(root, val_share=0.05):
    ids = sorted(f[:-4] for f in os.listdir(root) if f.endswith(".txt") and os.path.exists(os.path.join(root, f[:-4] + ".jpg")))
    # A stable split by name, so a resumed or repeated run validates on the same pictures.
    val = [i for i in ids if zlib.crc32(i.encode()) % 1000 < val_share * 1000]
    train = [i for i in ids if i not in set(val)]
    return train, val


def build_model(name, weights):
    exp_file = os.path.join(os.environ["PYTHONPATH"].split(os.pathsep)[0], "exps", "default", "nano.py" if name == "nano" else "yolox_tiny.py")
    exp = get_exp(exp_file, None)
    exp.num_classes = 1
    model = exp.get_model()
    if weights:
        state = torch.load(weights, map_location="cpu", weights_only=False)["model"]
        own = model.state_dict()
        kept = {k: v for k, v in state.items() if k in own and own[k].shape == v.shape}
        model.load_state_dict(kept, strict=False)
        print(f"loaded {len(kept)}/{len(own)} tensors from {os.path.basename(weights)} (the class layer is new)")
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


def lr_at(it, total, warmup, base, no_aug_from):
    if it < warmup:
        return base * (it / warmup) ** 2
    if it >= no_aug_from:
        return base * 0.05
    progress = (it - warmup) / max(1, no_aug_from - warmup)
    return base * 0.05 + 0.5 * (base - base * 0.05) * (1 + math.cos(math.pi * progress))


@torch.no_grad()
def evaluate(model, root, ids, size, conf=0.25, iou_match=0.5):
    """AP50, and precision and recall at `conf`, over the validation pictures."""
    model.eval()
    scored, n_gt, tp_at, fp_at = [], 0, 0, 0
    for i in ids:
        img = cv2.imread(os.path.join(root, i + ".jpg"))
        h, w = img.shape[:2]
        x, r = preproc(img, (size, size), MEANS, STD)
        out = postprocess(model(torch.from_numpy(x)[None]), 1, conf_thre=0.01, nms_thre=0.45)[0]
        gts = []
        with open(os.path.join(root, i + ".txt"), encoding="utf-8") as f:
            for line in f:
                p = line.split()
                if len(p) == 5:
                    _, cx, cy, bw, bh = (float(v) for v in p)
                    gts.append([(cx - bw / 2) * w, (cy - bh / 2) * h, (cx + bw / 2) * w, (cy + bh / 2) * h])
        gts = np.array(gts, dtype=np.float32).reshape(-1, 4)
        n_gt += len(gts)
        used = np.zeros(len(gts), dtype=bool)
        if out is None:
            continue
        out = out.numpy()
        out = out[np.argsort(-(out[:, 4] * out[:, 5]))]
        for det in out:
            box = det[:4] / r
            score = det[4] * det[5]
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
            scored.append((score, hit))
            if score >= conf:
                tp_at += hit
                fp_at += not hit
    scored.sort(key=lambda s: -s[0])
    tp = np.cumsum([s[1] for s in scored]) if scored else np.zeros(0)
    fp = np.cumsum([not s[1] for s in scored]) if scored else np.zeros(0)
    recall = tp / max(n_gt, 1)
    precision = tp / np.maximum(tp + fp, 1)
    ap = 0.0
    for t in np.linspace(0, 1, 101):
        p = precision[recall >= t]
        ap += (p.max() if len(p) else 0) / 101
    model.train()
    return {"ap50": ap, "precision": tp_at / max(tp_at + fp_at, 1), "recall": tp_at / max(n_gt, 1), "balls": n_gt}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--data", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--model", default="nano", choices=["nano", "tiny"])
    ap.add_argument("--weights")
    ap.add_argument("--epochs", type=int, default=80)
    ap.add_argument("--batch", type=int, default=16)
    ap.add_argument("--size", type=int, default=640)
    ap.add_argument("--workers", type=int, default=4)
    ap.add_argument("--threads", type=int, default=10)
    ap.add_argument("--no-aug-epochs", type=int, default=10)
    ap.add_argument("--eval-every", type=int, default=5)
    ap.add_argument("--max-iters", type=int, default=0, help="stop after this many iterations (a smoke test)")
    args = ap.parse_args()

    torch.set_num_threads(args.threads)
    random.seed(0)
    torch.manual_seed(0)
    os.makedirs(args.out, exist_ok=True)
    train_ids, val_ids = split_ids(args.data)
    print(f"{len(train_ids)} training pictures, {len(val_ids)} for validation")

    size = (args.size, args.size)
    base = BallDataset(args.data, train_ids, size)
    data = MosaicDetection(
        base, img_size=size, mosaic=True, preproc=SmallBoxTrainTransform(),
        degrees=5.0, translate=0.1, scale=(0.5, 1.5), shear=1.0, enable_mixup=False,
    )
    loader = DataLoader(data, batch_size=args.batch, shuffle=True, num_workers=args.workers, drop_last=True,
                        persistent_workers=args.workers > 0)

    model = build_model(args.model, args.weights)
    model.train()
    ema = ModelEMA(model, 0.9998)
    lr = 0.01 / 64 * args.batch
    opt = optimizer_for(model, lr)
    per_epoch = len(loader)
    total = per_epoch * args.epochs
    warmup = per_epoch * 3
    no_aug_from = per_epoch * (args.epochs - args.no_aug_epochs)
    start_epoch, best = 0, -1.0

    last = os.path.join(args.out, "last.pth")
    if os.path.exists(last):
        ck = torch.load(last, map_location="cpu", weights_only=False)
        model.load_state_dict(ck["model"])
        ema.ema.load_state_dict(ck["ema"])
        ema.updates = ck["ema_updates"]
        opt.load_state_dict(ck["optimizer"])
        start_epoch, best = ck["epoch"] + 1, ck["best"]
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
                g["lr"] = lr_at(it, total, warmup, lr, no_aug_from)
            out = model(imgs.float(), targets.float())
            opt.zero_grad()
            out["total_loss"].backward()
            opt.step()
            ema.update(model)
            sums += [float(out[k].detach()) if torch.is_tensor(out[k]) else float(out[k]) for k in ("total_loss", "iou_loss", "conf_loss", "cls_loss", "l1_loss")]
            n += 1
            it += 1
            if n % 20 == 0:
                print(f"epoch {epoch} {n}/{per_epoch} loss {sums[0] / n:.3f} {(time.time() - t0) / n:.2f} s/batch", flush=True)
            if args.max_iters and it >= args.max_iters:
                break
        metrics = {}
        if (epoch + 1) % args.eval_every == 0 or epoch + 1 == args.epochs or args.max_iters:
            metrics = evaluate(ema.ema, args.data, val_ids, args.size)
            print(f"epoch {epoch} AP50 {metrics['ap50']:.3f} precision {metrics['precision']:.3f} recall {metrics['recall']:.3f} ({metrics['balls']} balls)", flush=True)
        state = {"model": model.state_dict(), "ema": ema.ema.state_dict(), "ema_updates": ema.updates,
                 "optimizer": opt.state_dict(), "epoch": epoch, "best": best, "args": vars(args)}
        if metrics and metrics["ap50"] > best:
            best = metrics["ap50"]
            state["best"] = best
            torch.save({"model": ema.ema.state_dict(), "args": vars(args), "metrics": metrics, "epoch": epoch}, os.path.join(args.out, "best.pth"))
        torch.save(state, last)
        writer.writerow([epoch, *(sums / max(n, 1)).round(4), round(opt.param_groups[0]["lr"], 6), round(time.time() - t0),
                         *(round(metrics[k], 4) if metrics else "" for k in ("ap50", "precision", "recall"))])
        log.flush()
        if args.max_iters and it >= args.max_iters:
            break
    log.close()


if __name__ == "__main__":
    main()
