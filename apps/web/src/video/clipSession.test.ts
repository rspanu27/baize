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
    findTable: () => {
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
    expect(f.analyser.run).toHaveBeenCalledExactlyOnceWith(table, ballSet, { cropped: true });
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
    diagnostics: { cornersDetected: true } as ImportResult["diagnostics"],
  };
  type Four = readonly [number, number, number, number];
  /** The table's corners `by` pixels to the right, read from corner `from` on. */
  const seenAt = (by: number, from = 0): TableCorners => {
    const c = corners.map((p) => ({ u: p.u + by, v: p.v }));
    return ([0, 1, 2, 3] as Four).map((i) => c[(i + from) % 4]) as unknown as TableCorners;
  };

  /**
   * A clip of `durationS` seconds in which the table is hidden on the first frame, and on others
   * what `shows` says for their time: corners, nothing, or a frame that cannot be read.
   */
  function hidden(
    shows: Record<number, TableCorners | "unreadable">,
    over: {
      durationS?: number;
      frameS?: (timeS: number) => number;
      sizeAt?: (timeS: number) => number;
      onRead?: (atS: number) => void;
      againFails?: boolean;
    } = {},
  ) {
    const asked: number[] = [];
    const { clip, close } = fakeClip();
    const long: Clip = {
      ...clip,
      info: { ...clip.info, durationS: over.durationS ?? 10 },
      frameAt: (timeS) => {
        asked.push(timeS);
        return Promise.resolve({ ...FRAME, timestampS: over.frameS?.(timeS) ?? timeS });
      },
    };
    const urls = new Set<string>();
    const searched: number[] = [];
    let atS = 0;
    const run = vi.fn((_t: unknown, _b: unknown, o?: { corners?: TableCorners }) => {
      if (!o?.corners) return Promise.resolve(NOT_FOUND);
      if (over.againFails) return Promise.reject(new Error("out of memory"));
      const diagnostics = { cornersDetected: false } as ImportResult["diagnostics"];
      return Promise.resolve({ ...RESULT, corners: o.corners, diagnostics });
    });
    const dispose = vi.fn();
    const deps: ClipSessionDeps = {
      openClip: () => Promise.resolve(long),
      readFrame: (frame) => {
        atS = frame.timestampS;
        over.onRead?.(atS);
        if (shows[atS] === "unreadable") return Promise.reject(new Error("unreadable"));
        const url = `blob:${String(atS)}`;
        urls.add(url);
        const widthPx = over.sizeAt?.(atS) ?? 640;
        const data = new Uint8ClampedArray(4);
        return Promise.resolve({ image: { widthPx, heightPx: 480, data }, url });
      },
      createAnalyser: () => ({ run, dispose }),
      findTable: () => {
        searched.push(atS);
        const there = shows[atS];
        return Promise.resolve(there === "unreadable" ? undefined : there);
      },
      revokeUrl: (url) => void urls.delete(url),
    };
    const onSearching = vi.fn();
    const open = (signal = new AbortController().signal) =>
      openClipSession(file, table as NonNullable<typeof table>, ballSet, deps, signal, onSearching);
    return { open, asked, searched, run, dispose, urls, close, onSearching };
  }

  test("takes the corners from two later frames that agree", async () => {
    // A hand-held phone moves a little between them.
    const f = hidden({ 2.5: seenAt(3), 4: seenAt(8), 6: seenAt(12) });
    const session = await f.open();
    expect(f.searched).toEqual([1, 2.5, 4]);
    expect(f.onSearching).toHaveBeenCalledTimes(1);
    // The picture shown and its balls are still the first frame's.
    expect(session.frameUrl).toBe("blob:0");
    expect(f.run).toHaveBeenLastCalledWith(table, ballSet, { corners: seenAt(3) });
    // Not looked for a second time on the frame that does not show it.
    expect(f.run).toHaveBeenCalledTimes(2);
    expect(session.initial).toMatchObject({
      corners: seenAt(3),
      cornersDetected: true,
      cornersFromLaterFrame: true,
    });
    expect(session.initial.balls).toHaveLength(1);
    // Nothing of the other frames is kept.
    expect([...f.urls]).toEqual(["blob:0"]);
    expect(f.dispose).not.toHaveBeenCalled();
  });

  test("the first frame is looked at as a picture that may be cropped", async () => {
    const f = hidden({});
    await f.open();
    expect(f.run).toHaveBeenCalledWith(table, ballSet, { cropped: true });
  });

  test("finding the table again gives the later corners again, and placed corners are kept", async () => {
    const f = hidden({ 1: seenAt(0), 2.5: seenAt(0) });
    const { analyser } = await f.open();
    const again = await analyser.run(table, ballSet);
    expect(again.corners).toEqual(seenAt(0));
    expect(again.diagnostics.cornersFromLaterFrame).toBe(true);
    const placed = await analyser.run(table, ballSet, { corners: seenAt(50) });
    expect(placed.corners).toEqual(seenAt(50));
    expect(placed.diagnostics.cornersFromLaterFrame).toBeUndefined();
  });

  test("a part of the table taken for the whole on one frame is outvoted by two others", async () => {
    // 5 % of the picture off: near, but not the same table.
    const f = hidden({ 1: seenAt(32), 2.5: seenAt(0), 4: seenAt(0) });
    expect((await f.open()).initial.corners).toEqual(seenAt(0));
    // With nothing to compare it with, it is still a start for the person to correct.
    const alone = hidden({ 4: seenAt(32) });
    expect((await alone.open()).initial.corners).toEqual(seenAt(32));
    expect(alone.searched).toHaveLength(6);
  });

  test("the same table read from its other end agrees; read sideways it does not", async () => {
    const f = hidden({ 1: seenAt(0), 2.5: seenAt(0, 2) });
    expect((await f.open()).initial.corners).toEqual(seenAt(0));
    expect(f.searched).toEqual([1, 2.5]);
    const sideways = hidden({ 1: seenAt(0), 2.5: seenAt(0, 1), 4: seenAt(0) });
    await sideways.open();
    expect(sideways.searched).toEqual([1, 2.5, 4]);
  });

  test("a frame that cannot be read, or has another size, is passed over", async () => {
    const f = hidden(
      { 1: "unreadable", 2.5: seenAt(90), 4: seenAt(90), 6: seenAt(0), 7.5: seenAt(0) },
      { sizeAt: (timeS) => (timeS === 2.5 || timeS === 4 ? 320 : 640) },
    );
    const session = await f.open();
    expect(f.searched).toEqual([6, 7.5]);
    expect(session.initial.corners).toEqual(seenAt(0));
    expect([...f.urls]).toEqual(["blob:0"]);
  });

  test("a very short clip: no frame is looked at twice, so none agrees with itself", async () => {
    // Two frames in all: the first and one at 0.05 s.
    const f = hidden(
      { 0.05: seenAt(0) },
      { durationS: 0.1, frameS: (timeS) => (timeS < 0.05 ? 0 : 0.05) },
    );
    await f.open();
    expect(f.searched).toEqual([0.05]);
  });

  test("a clip of unknown length is not searched", async () => {
    const f = hidden({ 1: seenAt(0) }, { durationS: Number.NaN });
    expect((await f.open()).initial.corners).toBeUndefined();
    expect(f.asked).toEqual([0]);
  });

  test("when no frame shows the table, the corners are left to the person", async () => {
    const f = hidden({});
    const session = await f.open();
    expect(f.searched).toHaveLength(6);
    expect(session.initial.corners).toBeUndefined();
    expect(session.initial.problem).toBe("table-not-found");
    expect([...f.urls]).toEqual(["blob:0"]);
  });

  test("if the first frame cannot be analysed with them, the clip still opens", async () => {
    const f = hidden({ 1: seenAt(0), 2.5: seenAt(0) }, { againFails: true });
    expect((await f.open()).initial.problem).toBe("table-not-found");
  });

  test("closing the screen on the way stops the search and lets everything go", async () => {
    const abort = new AbortController();
    const onRead = (atS: number) => {
      if (atS === 2.5) abort.abort(new Error("closed"));
    };
    const f = hidden({}, { onRead });
    await expect(f.open(abort.signal)).rejects.toThrow("closed");
    expect(f.asked).toEqual([0, 1, 2.5]);
    expect(f.searched).toEqual([1]);
    expect(f.urls.size).toBe(0);
    expect(f.dispose).toHaveBeenCalledTimes(1);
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
