"""
Runs the whole detector training on a machine with one or more CUDA GPUs (made for a Kaggle
notebook with "GPU T4 x2"): a cross-validation over the real pictures, then the model to ship.

  python kaggle_run.py --root <folder with dataset/, code/, YOLOX/, weights/> --work <output>

Jobs: one per real-picture fold (train on everything else, test on that fold), then "all"
(train on every picture). They run side by side, one per GPU. Every job writes its own run
folder and is skipped if it has already finished, so a stopped notebook can be run again.

At the end: cv.json pools the folds' test results per source (each real picture is tested
exactly once, by the model that did not see its table); the final model is exported to ONNX;
results.zip holds what is worth downloading.
"""

import argparse
import json
import os
import subprocess
import sys
import time
import zipfile


def run_jobs(jobs, gpus, root, work, args):
    """jobs: (name, fold). Runs them `gpus` at a time, one GPU each."""
    env_base = dict(os.environ, PYTHONPATH=os.path.join(root, "YOLOX"), PYTHONWARNINGS="ignore")
    cpus = os.cpu_count() or 2
    workers = max(1, cpus // max(gpus, 1)) if not args.smoke else 0
    pending, running = list(jobs), {}
    free = list(range(max(gpus, 1)))
    while pending or running:
        while pending and free:
            name, fold = pending.pop(0)
            out = os.path.join(work, "runs", name)
            if os.path.exists(os.path.join(out, "best.pth")):
                print(f"{name}: already done", flush=True)
                continue
            os.makedirs(out, exist_ok=True)
            gpu = free.pop(0)
            env = dict(env_base, CUDA_VISIBLE_DEVICES=str(gpu)) if gpus else env_base
            cmd = [sys.executable, "-W", "ignore", os.path.join(root, "code", "train_yolox.py"),
                   "--data", os.path.join(root, "dataset"), "--out", out, "--fold", str(fold),
                   "--weights", os.path.join(root, "weights", "nano-v1.pth"),
                   "--epochs", str(args.epochs), "--size", str(args.size), "--batch", str(args.batch),
                   "--workers", str(workers), "--repeat", args.repeat, "--epoch-size", str(args.epoch_size),
                   "--no-aug-epochs", str(args.no_aug_epochs), "--eval-every", "10"]
            if args.smoke:
                cmd += ["--max-iters", "2", "--device", "cpu"]
            log = open(os.path.join(out, "train.log"), "a", encoding="utf-8")
            print(f"{name}: started on GPU {gpu}" if gpus else f"{name}: started", flush=True)
            running[name] = (subprocess.Popen(cmd, env=env, stdout=log, stderr=subprocess.STDOUT), gpu, log, time.time())
        time.sleep(1 if args.smoke else 30)
        for name in list(running):
            proc, gpu, log, t0 = running[name]
            if proc.poll() is not None:
                log.close()
                del running[name]
                free.append(gpu)
                status = "finished" if proc.returncode == 0 else f"FAILED (exit {proc.returncode}), see runs/{name}/train.log"
                print(f"{name}: {status} after {(time.time() - t0) / 60:.0f} min", flush=True)
            elif not args.smoke:
                lines = open(os.path.join(work, "runs", name, "train.log"), encoding="utf-8", errors="replace").read().splitlines()
                last = next((l for l in reversed(lines) if l.startswith("epoch")), "")
                if last:
                    print(f"  {name}: {last}", flush=True)


def pool(work, folds):
    """Adds up the folds' test counts per source."""
    out = {}
    for k in range(folds):
        path = os.path.join(work, "runs", f"fold{k}", "test.json")
        if not os.path.exists(path):
            continue
        rep = json.load(open(path, encoding="utf-8"))
        for src, m in rep["test"].items():
            s = out.setdefault(src, {"pictures": 0, "balls": 0, "ap50PerFold": [], "centre": {}})
            s["pictures"] += m["pictures"]
            s["balls"] += m["balls"]
            s["ap50PerFold"].append(round(m["ap50"], 4))
            for c in m["centre"]:
                t = s["centre"].setdefault(str(c["threshold"]), {"found": 0, "false": 0})
                t["found"] += c["foundCount"]
                t["false"] += c["falseCount"]
    for src, s in out.items():
        s["byThreshold"] = {t: {"found": round(v["found"] / max(s["balls"], 1), 4), "falsePerPicture": round(v["false"] / max(s["pictures"], 1), 3)}
                            for t, v in s["centre"].items()}
        del s["centre"]
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--root", required=True)
    ap.add_argument("--work", required=True)
    ap.add_argument("--folds", type=int, default=3)
    ap.add_argument("--epochs", type=int, default=40)
    ap.add_argument("--epoch-size", type=int, default=1500)
    ap.add_argument("--no-aug-epochs", type=int, default=6)
    ap.add_argument("--size", type=int, default=960)
    ap.add_argument("--batch", type=int, default=32)
    ap.add_argument("--repeat", default="instagram=8,pix2pockets=2")
    ap.add_argument("--skip-cv", action="store_true", help="train only the final model")
    ap.add_argument("--smoke", action="store_true", help="a two-step run on the CPU, to test this script")
    args = ap.parse_args()

    import torch

    gpus = 0 if args.smoke else torch.cuda.device_count()
    print(f"{gpus} GPU(s): {[torch.cuda.get_device_name(i) for i in range(gpus)]}, {os.cpu_count()} CPUs", flush=True)
    if not gpus and not args.smoke:
        sys.exit("No GPU. In the notebook's settings, set Accelerator to 'GPU T4 x2' and run again.")
    jobs = ([] if args.skip_cv else [(f"fold{k}", k) for k in range(args.folds)]) + [("final", "all")]
    t0 = time.time()
    run_jobs(jobs, gpus, args.root, args.work, args)
    print(f"all training done in {(time.time() - t0) / 60:.0f} min", flush=True)

    cv = pool(args.work, args.folds)
    json.dump(cv, open(os.path.join(args.work, "cv.json"), "w", encoding="utf-8"), indent=1)
    for src, s in cv.items():
        b = s["byThreshold"].get("0.4", {})
        print(f"cross-validation, {src}: {s['pictures']} pictures, {s['balls']} balls; score >= 0.4: found {100 * b.get('found', 0):.1f} %, "
              f"{b.get('falsePerPicture', 0):.2f} false per picture; AP50 per fold {s['ap50PerFold']}", flush=True)

    final = os.path.join(args.work, "runs", "final")
    if os.path.exists(os.path.join(final, "best.pth")):
        env = dict(os.environ, PYTHONPATH=os.path.join(args.root, "YOLOX"), PYTHONWARNINGS="ignore")
        subprocess.run([sys.executable, "-W", "ignore", os.path.join(args.root, "code", "export_eval.py"),
                        "--ckpt", os.path.join(final, "best.pth"), "--out", final], env=env, check=False)
    with zipfile.ZipFile(os.path.join(args.work, "results.zip"), "w", zipfile.ZIP_DEFLATED) as z:
        z.write(os.path.join(args.work, "cv.json"), "cv.json")
        for name in sorted(os.listdir(os.path.join(args.work, "runs"))):
            for f in ("best.pth", "ball-detector.onnx", "report.json", "test.json", "log.csv", "train.log"):
                p = os.path.join(args.work, "runs", name, f)
                if os.path.exists(p) and not (f == "best.pth" and name != "final"):
                    z.write(p, f"{name}/{f}")
    print(f"results.zip written ({os.path.getsize(os.path.join(args.work, 'results.zip')) / 1e6:.1f} MB)", flush=True)


if __name__ == "__main__":
    main()
