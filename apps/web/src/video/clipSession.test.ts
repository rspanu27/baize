import { getBallSet, getTablePreset } from "@baize/tables";
import type { ImportResult, PhotoImage, TableCorners } from "@baize/vision";
import { describe, expect, test, vi } from "vitest";
import type { PhotoAnalyser } from "../photo/analyser";
import {
  MESSAGE_NO_CUE,
  MESSAGE_NO_FRAME,
  MESSAGE_UNREADABLE,
  clipLimitWarning,
  codecText,
  cueBallProblem,
  messageCueBalls,
  durationText,
  firstFrame,
  openClipSession,
  openingMessage,
  sizeText,
} from "./clipSession";
import type { ClipSessionDeps } from "./clipSession";
import type { Clip, ClipFrame } from "./media";

const table = getTablePreset("pool-9@1");
const maybeSet = table ? getBallSet(table.defaultBallSetId) : undefined;
if (!table || !maybeSet) throw new Error("missing preset");
const ballSet = maybeSet;

const corners: TableCorners = [
  { u: 100, v: 400 },
  { u: 540, v: 400 },
  { u: 460, v: 80 },
  { u: 180, v: 80 },
];
const RESULT: ImportResult = {
  corners,
  layout: { balls: [{ kind: "cue", x: 0.5, y: 0.6, confidence: 0.9 }] },
  diagnostics: { cornersDetected: true } as ImportResult["diagnostics"],
};

const FRAME = { canvas: {}, timestampS: 0, durationS: 1 / 30 } as unknown as ClipFrame;

function fakeClip(frames: { atStart?: ClipFrame; all?: ClipFrame[] } = { atStart: FRAME }) {
  const close = vi.fn();
  const clip: Clip = {
    info: { widthPx: 640, heightPx: 480, durationS: 2, rotationDeg: 0, codec: "avc" },
    async *frames() {
      for (const f of frames.all ?? []) {
        await Promise.resolve();
        yield f;
      }
    },
    frameAt: () => Promise.resolve(frames.atStart),
    close,
  };
  return { clip, close };
}

function fakes(
  over: {
    clip?: Clip;
    open?: () => Promise<Clip>;
    run?: () => Promise<ImportResult>;
  } = {},
) {
  const clip = over.clip ?? fakeClip().clip;
  const dispose = vi.fn();
  const revokeUrl = vi.fn();
  const handed: PhotoImage[] = [];
  const analyser: PhotoAnalyser = {
    run: vi.fn(over.run ?? (() => Promise.resolve(RESULT))),
    dispose,
  };
  const deps: ClipSessionDeps = {
    openClip: over.open ?? (() => Promise.resolve(clip)),
    readFrame: () =>
      Promise.resolve({
        image: { widthPx: 640, heightPx: 480, data: new Uint8ClampedArray(640 * 480 * 4) },
        url: "blob:frame",
      }),
    createAnalyser: (image) => {
      handed.push(image);
      return analyser;
    },
    createTableFinder: () => {
      throw new Error("no other frame should be looked at");
    },
    revokeUrl,
  };
  return { deps, analyser, dispose, revokeUrl, handed };
}

const file = new File(["not really a video"], "break.mp4", { type: "video/mp4" });

describe("openClipSession", () => {
  test("opens the clip, reads its first frame and finds the table on it", async () => {
    const { clip } = fakeClip();
    const f = fakes({ clip });
    const session = await openClipSession(
      file,
      table,
      ballSet,
      f.deps,
      new AbortController().signal,
    );
    expect(session.clip).toBe(clip);
    expect(session.fileName).toBe("break.mp4");
    expect(session.frameUrl).toBe("blob:frame");
    expect(session.frameSize).toEqual({ widthPx: 640, heightPx: 480 });
    expect(f.handed).toHaveLength(1);
    expect(f.analyser.run).toHaveBeenCalledWith(table, ballSet);
    expect(session.initial.corners).toEqual(corners);
    expect(session.initial.cornersDetected).toBe(true);
    expect(session.initial.balls).toHaveLength(1);
  });

  test("closing ends the worker, revokes the frame's URL and closes the clip, once", async () => {
    const { clip, close } = fakeClip();
    const f = fakes({ clip });
    const session = await openClipSession(
      file,
      table,
      ballSet,
      f.deps,
      new AbortController().signal,
    );
    expect(close).not.toHaveBeenCalled();
    session.close();
    session.close();
    expect(f.dispose).toHaveBeenCalledTimes(1);
    expect(f.revokeUrl).toHaveBeenCalledExactlyOnceWith("blob:frame");
    expect(close).toHaveBeenCalledTimes(1);
  });

  test("a clip that cannot be opened gives its plain message", async () => {
    const f = fakes({
      open: () => Promise.reject(new Error("This file has no video in it.")),
    });
    const failed = openClipSession(file, table, ballSet, f.deps, new AbortController().signal);
    await expect(failed).rejects.toThrow("This file has no video in it.");
    expect(f.handed).toHaveLength(0);
  });

  test("a clip without a frame is closed and explained", async () => {
    const { clip, close } = fakeClip({});
    const f = fakes({ clip });
    await expect(
      openClipSession(file, table, ballSet, f.deps, new AbortController().signal),
    ).rejects.toThrow(MESSAGE_NO_FRAME);
    expect(close).toHaveBeenCalledTimes(1);
  });

  test("if the table finder fails, everything made so far is let go", async () => {
    const { clip, close } = fakeClip();
    const f = fakes({
      clip,
      run: () => Promise.reject(new Error("The photo could not be analysed.")),
    });
    await expect(
      openClipSession(file, table, ballSet, f.deps, new AbortController().signal),
    ).rejects.toThrow("could not be analysed");
    expect(f.dispose).toHaveBeenCalledTimes(1);
    expect(f.revokeUrl).toHaveBeenCalledWith("blob:frame");
    expect(close).toHaveBeenCalledTimes(1);
  });

  test("closing the screen while the clip opens lets everything go", async () => {
    const { clip, close } = fakeClip();
    const abort = new AbortController();
    const f = fakes({
      clip,
      run: () => {
        abort.abort(new Error("closed"));
        return Promise.resolve(RESULT);
      },
    });
    await expect(openClipSession(file, table, ballSet, f.deps, abort.signal)).rejects.toThrow(
      "closed",
    );
    expect(f.dispose).toHaveBeenCalledTimes(1);
    expect(f.revokeUrl).toHaveBeenCalledTimes(1);
    expect(close).toHaveBeenCalledTimes(1);
  });
});

describe("a first frame on which the table is not found", () => {
  const NOT_FOUND: ImportResult = {
    layout: { balls: [] },
    problem: "table-not-found",
    diagnostics: { cornersDetected: false } as ImportResult["diagnostics"],
  };

  const shifted = (by: number) => corners.map((c) => ({ u: c.u + by, v: c.v })) as unknown;

  /**
   * A clip whose frames show the table from `fromS` on, or a part of it at `partAtS`; each frame
   * has its own analyser.
   */
  function blockedUntil(
    fromS: number,
    over: { failAtS?: number; partAtS?: number; onRead?: (atS: number) => void } = {},
  ) {
    const asked: number[] = [];
    const { clip, close } = fakeClip();
    const long: Clip = {
      ...clip,
      info: { ...clip.info, durationS: 10 },
      frameAt: (timeS) => {
        asked.push(timeS);
        return Promise.resolve({ ...FRAME, timestampS: timeS });
      },
    };
    const analysers: { whole: boolean; run: ReturnType<typeof vi.fn>; dispose: () => void }[] = [];
    const urls = new Set<string>();
    let atS = 0;
    const analyse = (whole: boolean) => {
      const mine = atS;
      const answer = (given: TableCorners | undefined): ImportResult => {
        if (given) return { ...RESULT, corners: given, diagnostics: NOT_FOUND.diagnostics };
        if (mine === over.partAtS) return { ...RESULT, corners: shifted(200) as TableCorners };
        return mine >= fromS ? { ...RESULT, corners: shifted(mine) as TableCorners } : NOT_FOUND;
      };
      const run = vi.fn((_t: unknown, _b: unknown, o?: { corners?: TableCorners }) =>
        Promise.resolve(answer(o?.corners)),
      );
      const dispose = vi.fn();
      analysers.push({ whole, run, dispose });
      return { run, dispose };
    };
    const deps: ClipSessionDeps = {
      openClip: () => Promise.resolve(long),
      readFrame: (frame) => {
        atS = frame.timestampS;
        over.onRead?.(atS);
        if (atS === over.failAtS) return Promise.reject(new Error("unreadable"));
        const url = `blob:${String(atS)}`;
        urls.add(url);
        const data = new Uint8ClampedArray(4);
        return Promise.resolve({ image: { widthPx: 640, heightPx: 480, data }, url });
      },
      createAnalyser: () => analyse(true),
      createTableFinder: () => analyse(false),
      revokeUrl: (url) => void urls.delete(url),
    };
    const open = (signal = new AbortController().signal) =>
      openClipSession(file, table as NonNullable<typeof table>, ballSet, deps, signal);
    return { open, asked, analysers, urls, close };
  }

  test("takes the corners from later frames that show the table", async () => {
    const f = blockedUntil(2.5);
    const session = await f.open();
    // The frames at 2.5 s and 4 s agree, within the small movement of a hand-held phone.
    expect(f.asked).toEqual([0, 1, 2.5, 4]);
    // The picture shown and its balls are still the first frame's.
    expect(session.frameUrl).toBe("blob:0");
    expect(f.analysers[0]?.run).toHaveBeenLastCalledWith(table, ballSet, {
      corners: shifted(2.5),
    });
    expect(session.initial.corners).toEqual(shifted(2.5));
    expect(session.initial.cornersDetected).toBe(true);
    expect(session.initial.balls).toHaveLength(1);
    // Nothing of the other frames is kept.
    expect([...f.urls]).toEqual(["blob:0"]);
    expect(f.analysers.map((a) => vi.mocked(a.dispose).mock.calls.length)).toEqual([0, 1, 1, 1]);
    // The balls are looked for on the first frame only.
    expect(f.analysers.map((a) => a.whole)).toEqual([true, false, false, false]);
  });

  test("a part of the table taken for the whole on one frame is outvoted by two others", async () => {
    const f = blockedUntil(2.5, { partAtS: 1 });
    expect((await f.open()).initial.corners).toEqual(shifted(2.5));
    // With nothing to compare it with, it is still a start for the person to correct.
    const alone = blockedUntil(Infinity, { partAtS: 4 });
    expect((await alone.open()).initial.corners).toEqual(shifted(200));
    expect(alone.asked).toHaveLength(7);
  });

  test("a frame that cannot be read is passed over", async () => {
    const f = blockedUntil(1, { failAtS: 1 });
    const session = await f.open();
    expect(f.asked).toEqual([0, 1, 2.5, 4]);
    expect(session.initial.corners).toEqual(shifted(2.5));
  });

  test("when no frame shows the table, the corners are left to the person", async () => {
    const f = blockedUntil(Infinity);
    const session = await f.open();
    expect(f.asked).toHaveLength(7);
    expect(session.initial.corners).toBeUndefined();
    expect(session.initial.problem).toBe("table-not-found");
    expect([...f.urls]).toEqual(["blob:0"]);
  });

  test("closing the screen on the way stops the search and lets everything go", async () => {
    const abort = new AbortController();
    const f = blockedUntil(Infinity, {
      onRead: (atS) => {
        if (atS === 2.5) abort.abort(new Error("closed"));
      },
    });
    await expect(f.open(abort.signal)).rejects.toThrow("closed");
    expect(f.asked).toEqual([0, 1, 2.5]);
    expect(f.urls.size).toBe(0);
    for (const a of f.analysers) expect(a.dispose).toHaveBeenCalledTimes(1);
    expect(f.close).toHaveBeenCalledTimes(1);
  });
});

describe("firstFrame", () => {
  test("is the frame at 0 s, or the first frame of a clip that starts later", async () => {
    expect(await firstFrame(fakeClip().clip)).toBe(FRAME);
    const later = { ...FRAME, timestampS: 0.04 };
    expect(await firstFrame(fakeClip({ all: [later, FRAME] }).clip)).toBe(later);
    expect(await firstFrame(fakeClip({}).clip)).toBeUndefined();
  });
});

describe("clip details in words", () => {
  test("size, length and codec", () => {
    expect(sizeText({ widthPx: 1920, heightPx: 1080 })).toBe("1920 × 1080");
    expect(durationText(8.43)).toBe("8.4 s");
    expect(durationText(65.2)).toBe("1 min 05 s");
    expect(durationText(Number.NaN)).toBe("unknown length");
    expect(codecText("avc")).toBe("H.264");
    expect(codecText("hevc")).toBe("HEVC (H.265)");
    expect(codecText("prores")).toBe("prores");
  });

  test("an opening error is shown in its own words, or a plain fallback", () => {
    expect(openingMessage(new Error("This file has no video in it."))).toBe(
      "This file has no video in it.",
    );
    expect(openingMessage("boom")).toBe(MESSAGE_UNREADABLE);
  });
});

describe("before tracking", () => {
  test("exactly one cue ball, or a message in plain words", () => {
    expect(cueBallProblem([{ kind: "cue" }, { kind: "1" }])).toBeUndefined();
    expect(cueBallProblem([{ kind: "1" }])).toBe(MESSAGE_NO_CUE);
    expect(cueBallProblem([])).toBe(MESSAGE_NO_CUE);
    expect(cueBallProblem([{ kind: "cue" }, { kind: "cue" }])).toBe(messageCueBalls(2));
    expect(messageCueBalls(2)).toMatch(/^There are 2 cue balls on the first frame/);
  });

  test("a warning for a clip over a minute, or larger than 1920 px at over 60 fps", () => {
    const base = { widthPx: 1920, heightPx: 1080, durationS: 30, fps: 60 };
    expect(clipLimitWarning(base)).toBeUndefined();
    expect(clipLimitWarning({ ...base, widthPx: 3840, heightPx: 2160, fps: 30 })).toBeUndefined();
    expect(clipLimitWarning({ ...base, fps: 240 })).toBeUndefined();
    expect(clipLimitWarning({ ...base, fps: undefined })).toBeUndefined();
    expect(clipLimitWarning({ ...base, durationS: 75 })).toMatch(/longer than 60 seconds/);
    const big = clipLimitWarning({ ...base, widthPx: 1080, heightPx: 2400, fps: 120 });
    expect(big).toMatch(/larger than 1920 pixels at more than 60 frames a second/);
    expect(big).toMatch(/you can still try/);
    expect(clipLimitWarning({ ...base, durationS: 90, widthPx: 3840, fps: 120 })).toMatch(
      /longer than 60 seconds, and it is larger/,
    );
  });
});
