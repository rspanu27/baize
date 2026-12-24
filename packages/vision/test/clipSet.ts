import { frictionalBallBall, mathavanCushion, prepareTable, simulate } from "@baize/physics";
import {
  BALL_BALL_FRICTION,
  cueEndMassKg,
  getBallSet,
  getTablePreset,
  makeCloth,
  sanitizeLayout,
} from "@baize/tables";
import type { BallKind, BallSetSpec, TableSpec } from "@baize/tables";
import { cameraFromCorners, homographyFromCorners, projectPoint, tableToImage } from "../src/index";
import type { Camera, ImagePoint, TableCorners } from "../src/index";
import { fitShot } from "../src/video/fit";
import type { FitRunner } from "../src/video/fit";
import { cueBallOf, findShots } from "../src/video/shotTiming";
import { createTracker } from "../src/video/track";
import type { TrackedFrame } from "../src/video/track";
import { renderClip } from "./clip";
import type { ClipBall, ClipSpec, Occluder, RenderedClip } from "./clip";
import { cameraOf, seeded } from "./synthetic";

/**
 * A set of drawn clips as people might take them (task 7.13), each made from its number alone:
 * table, cloth, light, camera (height, side, upright or lying, on a tripod or in the hand), the
 * balls and the shot (from a soft roll to a break), and the player's cue, which comes in, strikes
 * and is taken away. The truth is exact. What it lacks of real clips: textures, reflections, a
 * body and hands, compression, and a room behind the table.
 */

const TABLES = ["pool-9@1", "pool-8@1", "pool-7@1", "snooker-12@1", "snooker-6@1", "pool-9@1"];
const CLOTHS = ["#2f7fc4", "#1f7a45", "#2a5fa8", "#8f2330", "#2e7d4f", "#7a7f86", "#3a9ad0"];

export interface SetClip {
  spec: ClipSpec;
  /** The camera as calibrated on the first frame: corners placed a pixel or two off. */
  calibrated: Camera;
  /** In words: what is special about this clip. */
  about: string;
  /** The balls as the photo finder gives them: a few millimetres off. */
  start: ClipBall[];
}

export function setClip(n: number): SetClip {
  const r = seeded(7919 * (n + 1));
  const pick = <T>(a: readonly T[]): T => a[Math.floor(r() * a.length)] as T;
  const between = (a: number, b: number) => a + (b - a) * r();
  const table = getTablePreset(TABLES[n % TABLES.length] as string) as TableSpec;
  const ballSet = getBallSet(table.defaultBallSetId) as BallSetSpec;
  const { widthM: W, lengthM: L } = table.playingArea;
  const R = ballSet.object.diameterM / 2;
  const cloth = pick(CLOTHS);

  // Where the camera stands: round the table, 0.4 to 1.2 m from the rail, eye to shelf height.
  const upright = r() < 0.4;
  const [widthPx, heightPx] = upright ? [540, 960] : [960, 540];
  const angle = between(0, 2 * Math.PI);
  const out = between(0.5, 1.3);
  const position = {
    x: W / 2 + (W / 2 + out) * Math.cos(angle) * 1.1,
    y: L / 2 + (L / 2 + out) * Math.sin(angle) * 1.02,
    z: between(0.75, 1.9),
  };
  const target = { x: W * between(0.4, 0.6), y: L * between(0.42, 0.58) };
  // As much of the table as a person would take in: most corners in the picture.
  const far = Math.hypot(position.x - target.x, position.y - target.y, position.z);
  const focalPx = Math.min(1.1, (0.62 * far) / (0.62 * L)) * Math.max(widthPx, heightPx) * 0.85;
  const hand = r() < 0.6 ? between(0.4, 1.6) : 0;
  const phase = [r(), r(), r(), r(), r(), r()].map((x) => 6.28 * x);
  const sway = (t: number, rate: number, k: number) =>
    Math.sin(rate * t + (phase[k] as number)) - Math.sin(phase[k] as number);
  const pose = (t: number): Camera =>
    cameraOf({
      position: {
        x: position.x + hand * 0.012 * sway(t, 1.3, 0),
        y: position.y + hand * 0.015 * sway(t, 0.9, 1),
        z: position.z + hand * 0.01 * sway(t, 1.1, 2),
      },
      target: {
        x: target.x + hand * (0.02 * sway(t, 1.7, 3) + 0.003 * sway(t, 19, 4)),
        y: target.y + hand * (0.02 * sway(t, 1.1, 5) + 0.003 * sway(t, 16, 0)),
      },
      rollRad: hand * 0.005 * sway(t, 1.5, 1),
      focalPx,
      widthPx,
      heightPx,
    });
  const camera = pose(0);

  const seenWell = (x: number, y: number) => {
    const p = projectPoint(camera, { x, y, z: R });
    return p !== undefined && p.u > 12 && p.v > 12 && p.u < widthPx - 12 && p.v < heightPx - 12;
  };
  const kinds: readonly BallKind[] =
    table.game === "snooker"
      ? ["cue", "red", "red", "black", "blue", "red", "pink", "yellow", "green", "red", "brown"]
      : ["cue", "3", "8", "11", "2", "7", "14", "1", "9", "5", "12", "6"];
  const many = Math.floor(between(2, kinds.length + 1));
  const balls: ClipBall[] = [];
  for (let tries = 0; balls.length < many && tries < 4000; tries++) {
    // Now and then a ball touching the last one: clusters are where balls get swapped.
    const last = balls[balls.length - 1];
    const a = between(0, 6.28);
    const close = balls.length > 2 && last && r() < 0.3;
    const x = close ? last.x + (2 * R + 0.0005) * Math.cos(a) : between(R + 0.02, W - R - 0.02);
    const y = close ? last.y + (2 * R + 0.0005) * Math.sin(a) : between(R + 0.02, L - R - 0.02);
    if (x < R || y < R || x > W - R || y > L - R || !seenWell(x, y)) continue;
    if (balls.some((b) => Math.hypot(b.x - x, b.y - y) < 2 * R + 0.0004)) continue;
    const kind = kinds[balls.length] as BallKind;
    balls.push({ id: `b${String(balls.length)}`, kind, x, y });
  }
  const cue = balls[0] as ClipBall;
  const aimed = balls[1 + Math.floor(r() * Math.max(1, balls.length - 1))] as ClipBall;
  const distance = Math.hypot(aimed.x - cue.x, aimed.y - cue.y);
  const cut = Math.asin(Math.max(-1, Math.min(1, (between(-1.4, 1.4) * R) / distance)));
  const aim = Math.atan2(aimed.y - cue.y, aimed.x - cue.x) + cut;
  const speedMps = r() < 0.2 ? between(5, 8) : between(0.9, 4);
  const fps = r() < 0.3 ? 60 : 30;
  const leadInS = 0.6;

  // The cue: laid behind the cue ball, drawn back, pushed through, then taken away.
  const dir = { x: Math.cos(aim), y: Math.sin(aim) };
  const pale = r() < 0.6;
  const occluder = (t: number): Occluder | undefined => {
    if (t > leadInS + 0.7) return undefined;
    const tipM =
      t < leadInS
        ? -(R + 0.008) - 0.12 * Math.abs(Math.sin(6 * (leadInS - t)))
        : Math.min(0.12, (t - leadInS) * speedMps * 0.6);
    const lift = Math.max(0, t - leadInS - 0.45) * 2;
    const at = (s: number, z: number) =>
      projectPoint(camera, { x: cue.x + s * dir.x, y: cue.y + s * dir.y, z: z + lift });
    const tip = at(tipM, R);
    const butt = at(tipM - 0.9, R + 0.12);
    const near = projectPoint(camera, { x: cue.x, y: cue.y, z: R });
    const edge = projectPoint(camera, { x: cue.x, y: cue.y, z: 2 * R });
    if (!tip || !butt || !near || !edge) return undefined;
    // About 7 mm at the tip against a ball's 28: the capsule has one width, a little more.
    const radiusPx = Math.max(1, 0.32 * Math.hypot(near.u - edge.u, near.v - edge.v));
    return { u0: tip.u, v0: tip.v, u1: butt.u, v1: butt.v, radiusPx };
  };

  const speedOfCloth = pick(["slow", "medium", "fast"] as const);
  const tipOffset = { side: between(-0.25, 0.25), vertical: between(-0.35, 0.35) };
  const look = { cloth, noise: between(0, 5), brightness: between(0.75, 1.1), seed: n + 1 };
  const shutter = between(0.2, 0.8);
  // Enough pictures per frame for a fast ball to be one streak, not a row of ghosts.
  const blurSamples = Math.min(14, 2 + Math.ceil((speedMps * shutter) / fps / (0.6 * R)));
  const spec: ClipSpec = {
    table,
    ballSet,
    cloth: makeCloth(cloth, speedOfCloth),
    balls,
    shot: {
      cueBallId: cue.id,
      aimAngleRad: aim,
      speedMps,
      tipOffset,
    },
    camera,
    ...(hand > 0 ? { cameraAt: pose } : {}),
    look,
    fps,
    leadInS,
    tailS: 0.4,
    blurSamples,
    shutter,
    occluder,
    occluderRgb: pale ? [226, 210, 176] : [72, 48, 34],
  };

  // The corners as a person or the finder places them.
  const corners = [
    [0, 0],
    [W, 0],
    [W, L],
    [0, L],
  ].map(([x, y]) => {
    const p = projectPoint(camera, {
      x: x as number,
      y: y as number,
      z: table.cushion.noseHeightM,
    }) as ImagePoint;
    return { u: p.u + between(-1.2, 1.2), v: p.v + between(-1.2, 1.2) };
  }) as unknown as TableCorners;
  const h = homographyFromCorners(corners, W, L);
  const calibrated =
    (h && cameraFromCorners(h, widthPx, heightPx, table.cushion.noseHeightM)) ?? camera;
  const about =
    `${table.id} ${cloth} ${upright ? "upright" : "lying"} ` +
    `${hand > 0 ? `hand ${hand.toFixed(1)}` : "tripod"} ${String(fps)} fps ` +
    `${String(balls.length)} balls ${speedMps.toFixed(1)} m/s ${pale ? "pale" : "dark"} cue`;
  const start = balls.map((b) => ({
    ...b,
    x: b.x + between(-0.006, 0.006),
    y: b.y + between(-0.006, 0.006),
  }));
  return { spec, calibrated, about, start };
}

export interface SetScore {
  about: string;
  /**
   * Shots found (should be 1), and how far off its start (frames) and end (seconds) are; the end
   * only where every ball stays in the picture.
   */
  shots: number;
  startOff?: number;
  endOffS?: number;
  /** Moving balls in frames in which at least half of them can be seen: how many, how many right. */
  moving: number;
  right: number;
  /** Balls called moving, lost or potted before the strike. */
  falseMoves: number;
  /** Balls whose last state (on the table or potted) is wrong. */
  wrongEnd: number;
  speedOff?: number;
  rmsM?: number;
  /** Where the camera's movement was misjudged most, pixels. */
  viewOffPx: number;
  /** What `cueBallOf` makes of the clip when the cue ball is named rightly ... */
  cueKept: boolean;
  /** ... and of each other ball named as the cue ball: how many, and how many it puts right. */
  misnamed: number;
  putRight: number;
}

/** Tracks a clip of the set, finds its shot and fits it. */
export function scoreClip(
  n: number,
  options: {
    /** Fit the physics too (default). */
    fit?: boolean;
    /** Look at this many frames only (default all): the rest is not drawn. */
    frames?: number;
    /** The clip already drawn (from `renderClip(setClip(n).spec)`, possibly kept on disk). */
    clip?: Pick<RenderedClip, "widthPx" | "heightPx" | "frameCount" | "frame" | "truth">;
  } = {},
): SetScore {
  const { spec, calibrated, about, start } = setClip(n);
  const { table, ballSet } = spec;
  const R = ballSet.object.diameterM / 2;
  const clip = options.clip ?? renderClip(spec);
  const tracker = createTracker(table, ballSet, calibrated, start);
  const frames: TrackedFrame[] = [];
  const score: SetScore = {
    about,
    shots: 0,
    moving: 0,
    right: 0,
    falseMoves: 0,
    wrongEnd: 0,
    viewOffPx: 0,
    cueKept: true,
    misnamed: 0,
    putRight: 0,
  };
  const early = new Set<string>();
  // Balls that rolled out of the picture: nobody can say where or when they stopped.
  const away = new Set<string>();
  let endS = 0;
  // The calibration is a pixel or two off, so a ball's true place is where the calibrated camera
  // puts what the true one sees: compare in the picture, in units of the ball's radius there.
  let truthStart = -1;
  let truth = clip.truth(0);
  for (let i = 0; i < Math.min(clip.frameCount, options.frames ?? Infinity); i++) {
    const drawn = clip.frame(i);
    truth = drawn.truth;
    const f = tracker.push(drawn.image, truth.timeS);
    frames.push(f);
    if (truthStart < 0 && truth.balls[0]?.moving) truthStart = i;
    for (const t of truth.balls) {
      const got = f.balls.find((b) => b.id === t.id);
      if (!got) throw new Error(`no ${t.id}`);
      if (truthStart < 0 && got.state !== "rest") early.add(t.id);
      const { u, v } = t.centre;
      const out = u < 0 || v < 0 || u > clip.widthPx || v > clip.heightPx;
      if (out && !t.pocketed) away.add(t.id);
      if (t.moving && !t.pocketed && !away.has(t.id)) endS = truth.timeS;
      if (out || t.pocketed || !t.moving || t.hidden > 0.5) continue;
      score.moving++;
      const p = projectPoint(calibrated, { x: got.x, y: got.y, z: R });
      const q = p && (f.view ? tableToImage(f.view, { x: p.u, y: p.v }) : p);
      const on = got.state !== "lost" && got.state !== "pocketed";
      if (q && on && Math.hypot(q.u - u, q.v - v) <= 2 * t.radiusPx) score.right++;
    }
    const mid = { x: table.playingArea.widthM / 2, y: table.playingArea.lengthM / 2, z: R };
    const now = projectPoint(spec.cameraAt?.(truth.timeS) ?? spec.camera, mid);
    const was = projectPoint(spec.camera, mid);
    if (now && was) {
      const q = f.view ? tableToImage(f.view, { x: was.u, y: was.v }) : was;
      score.viewOffPx = Math.max(score.viewOffPx, Math.hypot(q.u - now.u, q.v - now.v));
    }
  }
  score.falseMoves = early.size;
  const last = frames[frames.length - 1] as TrackedFrame;
  for (const t of truth.balls) {
    const got = last.balls.find((b) => b.id === t.id);
    if (away.has(t.id)) continue;
    if ((got?.state === "pocketed" || got?.state === "lost") !== t.pocketed) score.wrongEnd++;
  }
  const cueId = spec.shot.cueBallId;
  for (const b of last.balls) {
    const right = cueBallOf(frames, b.id, ballSet.object.diameterM) === cueId;
    if (b.id === cueId) score.cueKept = right;
    else {
      score.misnamed++;
      if (right) score.putRight++;
    }
  }
  const shots = findShots(frames, cueId);
  score.shots = shots.length;
  const shot = shots[0];
  if (!shot) return score;
  score.startOff = shot.startIndex - truthStart;
  if (away.size === 0) score.endOffS = shot.endS - endS;
  if (options.fit === false) return score;
  const prepared = prepareTable(table);
  const models = { ballBall: frictionalBallBall(BALL_BALL_FRICTION), cushion: mathavanCushion };
  const run: FitRunner = (balls, s) => {
    const cue = balls.find((b) => b.id === s.ballId);
    return simulate({
      table: prepared,
      cloth: spec.cloth,
      balls,
      ballRestitution: ballSet.restitution,
      shot: { ...s, ...(cue ? { cueEndMassKg: cueEndMassKg(cue.massKg) } : {}) },
      models,
    });
  };
  // Balls that touch are measured overlapping by a hair; the app moves them apart before the fit
  // (`placeableBalls`), the cue ball first so that it keeps its place.
  const before = (frames[shot.startIndex - 1] as TrackedFrame).balls.filter(
    (b) => b.state === "rest",
  );
  const { layout, removed } = sanitizeLayout(
    { balls: before.map((b) => ({ kind: b.kind, x: b.x, y: b.y })) },
    table,
    ballSet,
  );
  const placed = before
    .filter((_, k) => !removed.includes(k))
    .map((b, k) => {
      const at = layout.balls[k] ?? b;
      return { id: b.id, kind: b.kind, x: at.x, y: at.y };
    });
  const fit = fitShot({
    ballSet,
    balls: placed,
    cueBallId: cueId,
    frames: frames.slice(shot.startIndex - 1, shot.endIndex + 1),
    run,
  });
  if (fit) {
    score.speedOff = fit.shot.speedMps / spec.shot.speedMps - 1;
    score.rmsM = fit.rmsM;
  }
  return score;
}
