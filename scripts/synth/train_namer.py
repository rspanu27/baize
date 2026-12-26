"""
Trains the ball namer (task 5.19): a small network that looks at one ball and says which of the
numbered pool balls it is, the cue ball, or no ball at all.

  python scripts/synth/train_namer.py --crops <crops.npz> --out <dir> [--fold 0|1|2|all]
      [--steps 1800] [--threads 4]

--crops comes from namer_crops.py. With --fold k the real pictures of a third of the groups
(tables, videos) are kept out of training and named at the end; three runs name every real picture
once by a network that has not seen its table. --fold all trains on everything, the model to ship,
and writes ball-namer.onnx. The run keeps its last averaged weights; nothing is chosen by its test
score.

The network has 0.13 million weights and is trained on the CPU in under half an hour. Each step
takes whole pictures, drawn by source (--mix), and changes the light of a picture for all its balls
together: brightness, contrast, colour of the light, saturation; HDR frames are turned into
ordinary ones with a different brightness each time, because every browser does that its own way.
"solid" and "stripe" labels are used as "one of these seven".
"""

import argparse
import collections
import json
import os
import time

import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F

KINDS = ["cue"] + [str(i) for i in range(1, 16)] + ["none"]
GROUPS = {"solid": range(1, 8), "stripe": range(9, 16)}
SOURCES = ["synthetic", "own", "pix2pockets", "screenshots"]
# Brightness given to HDR frames when testing and, as a range, when training.
HDR_GAIN = 4.0
HDR_GAINS = (1.5, 7.0)


def block(i, o, stride=1):
    return nn.Sequential(
        nn.Conv2d(i, o, 3, stride, 1, bias=False), nn.BatchNorm2d(o), nn.ReLU(inplace=True)
    )


class Namer(nn.Module):
    def __init__(self):
        super().__init__()
        self.look = nn.Sequential(
            block(3, 16), block(16, 24, 2), block(24, 32), block(32, 48, 2), block(48, 64),
            block(64, 96, 2),
        )
        self.mix = nn.Linear(192, 96)
        self.out = nn.Linear(96, len(KINDS))

    def forward(self, x):
        x = self.look(x)
        x = torch.cat([x.mean((2, 3)), x.amax((2, 3))], 1)
        return self.out(F.relu(self.mix(x)))


def ordinary(x, gain):
    """HLG with BT.2020 colours to sRGB, `gain` times as bright, clipped."""
    light = torch.where(
        x <= 0.5, x * x / 3, (torch.exp((x - 0.55991073) / 0.17883277) + 0.28466892) / 12
    )
    luma = (light * torch.tensor([0.2627, 0.678, 0.0593]).view(1, 3, 1, 1)).sum(1, True)
    light = light * gain * luma.clamp_min(1e-9) ** 0.2
    to_srgb = torch.tensor(
        [[1.6605, -0.5876, -0.0728], [-0.1246, 1.1329, -0.0083], [-0.0182, -0.1006, 1.1187]]
    )
    light = torch.einsum("ij,njhw->nihw", to_srgb, light).clamp(0, 1)
    return torch.where(
        light <= 0.0031308, 12.92 * light, 1.055 * light.clamp_min(1e-9) ** (1 / 2.4) - 0.055
    )


class Crops:
    def __init__(self, path, fold):
        d = np.load(path)
        self.x, self.kind, self.source, self.hlg = d["x"], d["kind"], d["source"], d["hlg"]
        self.may = np.zeros((len(self.kind), len(KINDS)), bool)
        for i, k in enumerate(self.kind):
            self.may[i, list(GROUPS.get(k, [KINDS.index(k) if k in KINDS else 0]))] = True
        pictures = collections.defaultdict(list)
        for i, key in enumerate(zip(d["source"], d["group"], d["picture"])):
            pictures[key].append(i)
        self.train = collections.defaultdict(list)
        self.test = collections.defaultdict(list)
        for source in SOURCES:
            sizes = collections.Counter()
            for (s, g, _), ids in pictures.items():
                if s == source:
                    sizes[g] += len(ids)
            # The largest groups first, each to the third with the fewest balls so far.
            load, third = [0, 0, 0], {}
            for g, n in sorted(sizes.items(), key=lambda v: (-v[1], v[0])):
                third[g] = min(range(3), key=lambda t: load[t])
                load[third[g]] += n
            for (s, g, _), ids in pictures.items():
                if s != source:
                    continue
                held = fold != "all" and third[g] == int(fold)
                # A tenth of the rendered pictures is enough to test on.
                if source == "synthetic":
                    held = held and int(g[-2:]) % 3 == 0
                (self.test if held else self.train)[source].append(ids)

    def batch(self, pictures, training):
        ids = np.concatenate([np.asarray(p) for p in pictures])
        of = torch.from_numpy(np.repeat(np.arange(len(pictures)), [len(p) for p in pictures]))
        x = torch.from_numpy(self.x[ids]).permute(0, 3, 1, 2).float() / 255
        n, m = len(pictures), len(ids)

        def each(low, high, shape=(1, 1, 1)):
            """One random number a picture, given to all its balls."""
            return (torch.rand((n, *shape)) * (high - low) + low)[of]

        hlg = torch.from_numpy(self.hlg[ids]).view(-1, 1, 1, 1)
        if hlg.any():
            gain = each(*HDR_GAINS) if training else torch.full((m, 1, 1, 1), HDR_GAIN)
            # Some players show such frames as they are.
            turned = each(0, 1) < 0.7 if training else torch.ones(m, 1, 1, 1, dtype=torch.bool)
            x = torch.where(hlg & turned, ordinary(x, gain), x)
        if training:
            angle = (torch.rand(m) - 0.5) * 0.5
            size = 1 + (torch.rand(m) - 0.5) * 0.24
            shift = (torch.rand(m, 2) - 0.5) * 0.16
            c, s = torch.cos(angle) * size, torch.sin(angle) * size
            affine = torch.stack(
                [torch.stack([c, -s, shift[:, 0]], 1), torch.stack([s, c, shift[:, 1]], 1)], 1
            )
            grid = F.affine_grid(affine, x.shape, align_corners=False)
            x = F.grid_sample(x, grid, padding_mode="border", align_corners=False)
            x = x.clamp(1e-4, 1) ** each(0.75, 1.35)
            x = x * each(0.7, 1.25) * each(0.85, 1.15, (3, 1, 1))
            grey = x.mean(1, True)
            x = grey + (x - grey) * each(0.65, 1.3)
            soft = torch.rand(m) < 0.35
            x[soft] = F.avg_pool2d(F.pad(x[soft], (1, 1, 1, 1), mode="replicate"), 3, 1)
            x = (x + torch.randn_like(x) * each(0, 0.04)).clamp(0, 1)
        return x, torch.from_numpy(self.may[ids]), ids


def group_of(kind):
    if kind in ("cue", "8", "none", "solid", "stripe"):
        return kind
    return "solid" if int(kind) < 8 else "stripe"


def together(cost):
    """The cheapest one-to-one choice of a column for each row (Hungarian method)."""
    n, m = cost.shape
    u, v, has, way = np.zeros(n + 1), np.zeros(m + 1), np.zeros(m + 1, int), np.zeros(m + 1, int)
    for i in range(1, n + 1):
        has[0], j0 = i, 0
        least, used = np.full(m + 1, np.inf), np.zeros(m + 1, bool)
        while True:
            used[j0] = True
            now = cost[has[j0] - 1] - u[has[j0]] - v[1:]
            better = ~used[1:] & (now < least[1:])
            least[1:][better] = now[better]
            way[1:][better] = j0
            j1 = 1 + int(np.argmin(np.where(used[1:], np.inf, least[1:])))
            delta = least[j1]
            u[has[used]] += delta
            v[used] -= delta
            least[~used] -= delta
            j0 = j1
            if has[j0] == 0:
                break
        while j0:
            has[j0], j0 = has[way[j0]], way[j0]
    choice = np.zeros(n, int)
    for j in range(1, m + 1):
        if has[j]:
            choice[has[j] - 1] = j - 1
    return choice


@torch.no_grad()
def test(net, crops, pictures):
    count, wrong = collections.Counter(), collections.Counter()
    for p in pictures:
        x, may, ids = crops.batch([p], False)
        log = net(x).log_softmax(1).numpy()
        # As namesFrom in packages/vision/src/balls/namer.ts: only what is likelier no ball than one
        # is thrown out.
        none = np.where(np.exp(log[:, 16:]) > 0.5, 0.0, 1000.0)
        choice = np.minimum(together(np.concatenate([-log[:, :16], np.repeat(none, len(p), 1)], 1)), 16)
        for row, i in enumerate(ids):
            true, named = str(crops.kind[i]), KINDS[choice[row]]
            if true == "none":
                count["not balls"] += 1
                count["refused"] += named == "none"
                continue
            count["balls"] += 1
            count["cue balls"] += true == "cue"
            right = bool(may[row, choice[row]])
            count["right"] += right
            count["group right"] += group_of(true) == group_of(named)
            count["cue right"] += right and true == "cue"
            count["thrown out"] += named == "none"
            if not right:
                wrong[f"{true} as {named}"] += 1
    return dict(count), wrong.most_common(12)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--crops", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--fold", default="all", choices=["0", "1", "2", "all"])
    ap.add_argument("--steps", type=int, default=1800)
    ap.add_argument("--mix", default="0.35,0.27,0.18,0.2", help="shares of " + ", ".join(SOURCES))
    ap.add_argument("--threads", type=int, default=4)
    ap.add_argument("--test-only", action="store_true", help="name the held-out part again with --out's weights")
    args = ap.parse_args()
    os.makedirs(args.out, exist_ok=True)
    torch.set_num_threads(args.threads)
    torch.manual_seed(1)
    rng = np.random.default_rng(1)
    crops = Crops(args.crops, args.fold)
    mix = np.array([float(v) for v in args.mix.split(",")])
    mix = mix * [len(crops.train[s]) > 0 for s in SOURCES]
    mix /= mix.sum()
    net, mean = Namer(), Namer()
    mean.load_state_dict(net.state_dict())
    opt = torch.optim.AdamW(net.parameters(), 2e-3, weight_decay=1e-3)
    rate = torch.optim.lr_scheduler.OneCycleLR(opt, 3e-3, total_steps=args.steps, pct_start=0.15)
    if args.test_only:
        args.steps = 0
        mean.load_state_dict(torch.load(os.path.join(args.out, "namer.pth")))
    start = time.time()
    for step in range(args.steps):
        net.train()
        pictures = []
        for s in rng.choice(len(SOURCES), 40, p=mix):
            pool = crops.train[SOURCES[s]]
            pictures.append(pool[rng.integers(len(pool))])
        x, may, _ = crops.batch(pictures, True)
        out = net(x)
        right = torch.logsumexp(out.masked_fill(~may, -1e9), 1) - torch.logsumexp(out, 1)
        loss = -(0.95 * right + 0.05 * out.log_softmax(1).mean(1)).mean()
        opt.zero_grad()
        loss.backward()
        nn.utils.clip_grad_norm_(net.parameters(), 2.0)
        opt.step()
        rate.step()
        keep = min(0.995, (step + 1) / (step + 10))
        with torch.no_grad():
            for a, b in zip(mean.state_dict().values(), net.state_dict().values()):
                a.copy_(a * keep + b * (1 - keep) if a.dtype.is_floating_point else b)
        if step % 100 == 99:
            print(f"step {step + 1} loss {loss.item():.3f} {time.time() - start:.0f} s", flush=True)
    mean.eval()
    torch.save(mean.state_dict(), os.path.join(args.out, "namer.pth"))
    if args.fold == "all":
        torch.onnx.export(
            mean, torch.zeros(2, 3, 40, 40), os.path.join(args.out, "ball-namer.onnx"),
            input_names=["balls"], output_names=["kinds"], opset_version=17, dynamo=False,
            dynamic_axes={"balls": {0: "count"}, "kinds": {0: "count"}},
        )
        return
    report = {}
    for s in SOURCES:
        if crops.test[s]:
            count, wrong = test(mean, crops, crops.test[s])
            report[s] = {"count": count, "wrong": wrong}
            print(s, count, wrong, flush=True)
    with open(os.path.join(args.out, "test.json"), "w", encoding="utf-8") as f:
        json.dump(report, f, indent=1)


if __name__ == "__main__":
    main()
