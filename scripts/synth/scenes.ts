/**
 * Synthetic photo scenes for training the ball detector (task 5.12): what a player standing,
 * sitting or crouching at a table would photograph with a phone. Every scene is built from
 * Baize's own table, ball-set and rack data, so the true position and kind of every ball is
 * known exactly. `render.py` turns a scene into a picture with Blender.
 *
 * Run with `node scripts/synth/export.mjs <out.json>` (it loads this file through Vite, which
 * resolves the workspace packages).
 *
 * Coordinates: Baize's table coordinates (metres, origin at the baulk-left corner of the
 * cushion-nose rectangle, x across, y along), with z up and the bed at z = 0.
 */
import { buildTableGeometry } from "@baize/physics";
import type { Vec2 } from "@baize/physics";
import {
  CLOTH_COLOURS,
  CUSHION_TOP_DEPTH_M,
  ballAppearance,
  ballSizeOf,
  getBallSet,
  getTablePreset,
  markingsFor,
  rackFits,
  rackLayout,
  racksFor,
  sanitizeLayout,
  spotsFor,
} from "@baize/tables";
import type { BallKind, BallSetSpec, Layout, LayoutBall, TableSpec } from "@baize/tables";
import { RAIL_WOOD_M } from "../../apps/web/src/view/constants";
import { cushionShapes } from "../../apps/web/src/view/tableArt";
import type { ViewTransform } from "../../apps/web/src/view/transform";

/** A small seeded generator (mulberry32), so every scene can be made again exactly. */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Rand = () => number;
const between = (r: Rand, a: number, b: number): number => a + (b - a) * r();
const pick = <T>(r: Rand, xs: readonly T[]): T => xs[Math.floor(r() * xs.length)] as T;

export interface SceneBall {
  kind: BallKind;
  x: number;
  y: number;
  radiusM: number;
  colour: string;
  striped: boolean;
  /** The printed number on pool balls; absent on snooker and blackball balls. */
  number?: number;
}

export type Lighting = "hall" | "canopy" | "home" | "bar" | "bright";

export interface Scene {
  id: string;
  /** One line saying what the scene is meant to look like. */
  about: string;
  table: {
    presetId: string;
    game: TableSpec["game"];
    widthM: number;
    lengthM: number;
    noseHeightM: number;
    cushionDepthM: number;
    railWoodM: number;
    /** Height of the bed above the floor. */
    bedHeightM: number;
    /** Each cushion: nose line with its jaws, then two points along its back. */
    cushions: { points: [number, number][]; noseCount: number }[];
    pockets: { x: number; y: number; radiusM: number }[];
    sights: [number, number][];
    lines: { from: [number, number]; to: [number, number] }[];
    arcs: { centre: [number, number]; radiusM: number; startRad: number; endRad: number }[];
    spots: [number, number][];
  };
  cloth: { colour: string; wear: number };
  rail: { wood: string; finish: "oak" | "mahogany" | "walnut" | "black" | "grey" };
  /** "legs": a wooden frame on legs; "pub": a coin-op cabinet down to the floor. */
  cabinet: "legs" | "pub";
  balls: SceneBall[];
  camera: {
    position: [number, number, number];
    target: [number, number, number];
    rollDeg: number;
    portrait: boolean;
    /** Focal length as on a full-frame camera: phones' main cameras are 24 to 28 mm. */
    focal35mm: number;
    exposure: number;
  };
  room: {
    lighting: Lighting;
    warmthK: number;
    lampPower: number;
    floor: "wood" | "carpet" | "concrete" | "tiles";
    /** Busy rooms (pubs, clubs) get more furniture and other tables in the background. */
    busy: boolean;
    floorColour: string;
    wallColour: string;
    /** Distance from the table's outer edge to each wall: left, right, near, far. */
    wallGapM: [number, number, number, number];
    props: number;
    cueOnTable: boolean;
    seed: number;
  };
}

const IDENTITY: ViewTransform = {
  toScreen: (p: Vec2) => p,
  toTable: (p: Vec2) => p,
} as unknown as ViewTransform;

function parsePath(d: string): [number, number][] {
  const nums = d.replace(/[MLZ]/g, " ").trim().split(/\s+/).map(Number);
  const out: [number, number][] = [];
  for (let i = 0; i + 1 < nums.length; i += 2) out.push([nums[i] as number, nums[i + 1] as number]);
  return out;
}

function tableOf(table: TableSpec, bedHeightM: number): Scene["table"] {
  const geometry = buildTableGeometry(table);
  const shapes = cushionShapes(geometry, CUSHION_TOP_DEPTH_M, IDENTITY);
  const markings = markingsFor(table);
  return {
    presetId: table.id,
    game: table.game,
    widthM: table.playingArea.widthM,
    lengthM: table.playingArea.lengthM,
    noseHeightM: table.cushion.noseHeightM,
    cushionDepthM: CUSHION_TOP_DEPTH_M,
    railWoodM: RAIL_WOOD_M,
    bedHeightM,
    cushions: shapes.map((s) => {
      const points = parsePath(s.d);
      return { points, noseCount: points.length - 2 };
    }),
    pockets: geometry.pockets.map((p) => ({ x: p.centre.x, y: p.centre.y, radiusM: p.radiusM })),
    sights: markings.flatMap((m) =>
      m.kind === "sight" ? [[m.at.x, m.at.y] as [number, number]] : [],
    ),
    lines: markings.flatMap((m) =>
      m.kind === "line"
        ? [
            {
              from: [m.from.x, m.from.y] as [number, number],
              to: [m.to.x, m.to.y] as [number, number],
            },
          ]
        : [],
    ),
    arcs: markings.flatMap((m) =>
      m.kind === "arc"
        ? [
            {
              centre: [m.centre.x, m.centre.y] as [number, number],
              radiusM: m.radiusM,
              startRad: m.startRad,
              endRad: m.endRad,
            },
          ]
        : [],
    ),
    spots: markings.flatMap((m) =>
      m.kind === "spot" ? [[m.at.x, m.at.y] as [number, number]] : [],
    ),
  };
}

/**
 * How the balls look. "standard": Baize's own colours. "spots-stripes": the UK league set
 * (Ultimate Pool and others) on blackball tables: yellow solids numbered 1 to 7, red stripes
 * numbered 9 to 15 and the numbered black, in place of plain reds and yellows.
 */
type BallStyle = "standard" | "spots-stripes";

function ballsOf(layout: Layout, ballSet: BallSetSpec, style: BallStyle = "standard"): SceneBall[] {
  let yellows = 0;
  let reds = 0;
  return layout.balls.map((b) => {
    if (style === "spots-stripes" && b.kind !== "cue") {
      const radiusM = ballSizeOf(ballSet, b.kind).diameterM / 2;
      if (b.kind === "yellow")
        return {
          kind: b.kind,
          x: b.x,
          y: b.y,
          radiusM,
          colour: "#f2c200",
          striped: false,
          number: ++yellows,
        };
      if (b.kind === "red")
        return {
          kind: b.kind,
          x: b.x,
          y: b.y,
          radiusM,
          colour: "#b3141c",
          striped: true,
          number: 8 + ++reds,
        };
      if (b.kind === "black")
        return {
          kind: b.kind,
          x: b.x,
          y: b.y,
          radiusM,
          colour: "#141414",
          striped: false,
          number: 8,
        };
    }
    const look = ballAppearance(b.kind);
    const n = Number(b.kind);
    const numbered = Number.isInteger(n) && n >= 1 && n <= 15;
    return {
      kind: b.kind,
      x: b.x,
      y: b.y,
      radiusM: ballSizeOf(ballSet, b.kind).diameterM / 2,
      colour: look.colour,
      striped: look.striped,
      ...(numbered ? { number: n } : {}),
    };
  });
}

/** Balls placed at random, some near the cushions and pockets, none overlapping. */
function scatter(r: Rand, table: TableSpec, ballSet: BallSetSpec, kinds: BallKind[]): Layout {
  const { widthM: w, lengthM: l } = table.playingArea;
  const placed: LayoutBall[] = [];
  for (const kind of kinds) {
    const rad = ballSizeOf(ballSet, kind).diameterM / 2;
    for (let tries = 0; tries < 200; tries++) {
      let x = between(r, rad, w - rad);
      let y = between(r, rad, l - rad);
      if (r() < 0.25) {
        // Frozen or nearly frozen to a cushion.
        if (r() < 0.5) x = r() < 0.5 ? rad + between(r, 0, 0.03) : w - rad - between(r, 0, 0.03);
        else y = r() < 0.5 ? rad + between(r, 0, 0.03) : l - rad - between(r, 0, 0.03);
      }
      const clear = placed.every((p) => {
        const pr = ballSizeOf(ballSet, p.kind).diameterM / 2;
        return Math.hypot(p.x - x, p.y - y) > pr + rad + 0.001;
      });
      if (clear) {
        placed.push({ kind, x, y });
        break;
      }
    }
  }
  return { balls: placed };
}

function allKinds(ballSet: BallSetSpec): BallKind[] {
  return ballSet.kinds.flatMap((k) => Array.from({ length: k.count }, () => k.kind));
}

function shuffled<T>(r: Rand, xs: readonly T[]): T[] {
  const out = [...xs];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    [out[i], out[j]] = [out[j] as T, out[i] as T];
  }
  return out;
}

type LayoutPlan = "mid-game" | "rack" | "snooker-frame";

function layoutFor(r: Rand, table: TableSpec, ballSet: BallSetSpec, plan: LayoutPlan): Layout {
  if (plan === "rack") {
    // A rack that fits this table (a 15-red pack does not fit every small snooker table).
    const racks = racksFor(table.game).filter((k) => rackFits(table, ballSet, k));
    if (racks.length > 0) {
      const racked = rackLayout(table, ballSet, pick(r, racks));
      // Racked balls with the cue ball somewhere behind the head string or in the D.
      const cue = scatter(r, table, ballSet, ["cue"]).balls.filter(
        (b) => b.y < table.playingArea.lengthM * 0.3,
      );
      return { balls: [...racked.balls.filter((b) => b.kind !== "cue"), ...cue] };
    }
  }
  if (plan === "snooker-frame") {
    // Colours on their spots (a few off), the reds a broken pack near the pink and black plus
    // some loose ones, as in the middle of a frame.
    const spots = spotsFor(table);
    const balls: LayoutBall[] = [];
    for (const s of spots) {
      const kind = s.name as BallKind;
      if (!["yellow", "green", "brown", "blue", "pink", "black"].includes(kind)) continue;
      if (r() < 0.25) continue; // placed loose below
      balls.push({ kind, x: s.x, y: s.y });
    }
    const pink = spots.find((s) => s.name === "pink") ?? {
      x: table.playingArea.widthM / 2,
      y: table.playingArea.lengthM * 0.75,
    };
    const reds = Math.floor(between(r, 4, 12));
    const rad = ballSizeOf(ballSet, "red").diameterM / 2;
    for (let i = 0; i < reds; i++) {
      for (let t = 0; t < 100; t++) {
        const clustered = r() < 0.6;
        const x = clustered
          ? pink.x + between(r, -0.25, 0.25)
          : between(r, rad, table.playingArea.widthM - rad);
        const y = clustered
          ? pink.y + between(r, 0.04, 0.4)
          : between(r, rad, table.playingArea.lengthM - rad);
        if (balls.every((b) => Math.hypot(b.x - x, b.y - y) > 2 * rad + 0.002)) {
          balls.push({ kind: "red", x, y });
          break;
        }
      }
    }
    const loose = scatter(r, table, ballSet, ["cue"]);
    return { balls: [...balls, ...loose.balls] };
  }
  const kinds = allKinds(ballSet).filter((k) => k !== "cue");
  const keep = shuffled(r, kinds).slice(0, Math.floor(between(r, 3, Math.min(12, kinds.length))));
  return scatter(r, table, ballSet, ["cue", ...keep]);
}

interface Plan {
  id: string;
  about: string;
  presetId: string;
  cloth: string;
  layout: LayoutPlan;
  lighting: Lighting;
  /** Where the photographer stands. */
  stand: "corner" | "end" | "side";
  /** Pub table (grey rails, black cabinet) instead of a wooden one. */
  pub?: boolean;
  ballStyle?: BallStyle;
  pose: "standing" | "sitting" | "crouching";
  portrait: boolean;
  seed: number;
}

function cameraFor(r: Rand, t: Scene["table"], plan: Plan): Scene["camera"] {
  const outer = t.cushionDepthM + t.railWoodM;
  const gap = plan.pose === "crouching" ? between(r, 0.1, 0.3) : between(r, 0.3, 1.0);
  const w = t.widthM;
  const l = t.lengthM;
  let x: number;
  let y: number;
  if (plan.stand === "end") {
    x = w / 2 + between(r, -0.3, 0.3) * w;
    // Standing at the end, players usually stand right up to the table.
    y = -outer - (plan.pose === "standing" ? Math.min(gap, between(r, 0.2, 0.55)) : gap);
  } else if (plan.stand === "side") {
    x = -outer - gap;
    y = l * between(r, 0.25, 0.5);
  } else {
    const a = between(r, 0.15, 0.35) * Math.PI;
    x = -outer - gap * Math.cos(a);
    y = -outer - gap * Math.sin(a);
  }
  // Eye height above the floor; the phone is held at or a little below the eyes, never higher
  // than the head of a tall player.
  const eye =
    plan.pose === "standing"
      ? between(r, 1.45, 1.7)
      : plan.pose === "sitting"
        ? between(r, 1.05, 1.25)
        : between(r, 0.92, 1.05);
  const z = eye - t.bedHeightM;
  const target: [number, number, number] = [
    w / 2 + between(r, -0.12, 0.12) * w,
    // Aimed a little nearer than the middle, as people do to keep the near pockets in view.
    l * (plan.stand === "side" ? between(r, 0.42, 0.58) : between(r, 0.3, 0.45)),
    0,
  ];
  return {
    position: [x, y, z],
    target,
    rollDeg: between(r, -3, 3),
    portrait: plan.portrait,
    focal35mm: between(r, 24, 28),
    exposure: between(r, -0.9, -0.2),
  };
}

const FLOOR_COLOURS: Record<Scene["room"]["floor"], string[]> = {
  wood: ["#8a5a35", "#6b4528", "#a87b51", "#4a3021"],
  carpet: ["#5b1f24", "#2c3a5a", "#3b3b3b", "#6a4a2a", "#2f4a33"],
  concrete: ["#8d8b86", "#6f6d69", "#a19e98"],
  tiles: ["#d9d4c8", "#3a3a3a", "#b8b0a0"],
};
const WALL_COLOURS = [
  "#e8e2d6",
  "#c9b99b",
  "#7a2e2e",
  "#2e3f55",
  "#3d3d3d",
  "#d8d8d8",
  "#5a4632",
  "#244234",
];
const WOODS: Record<Scene["rail"]["finish"], string> = {
  oak: "#a8743f",
  mahogany: "#5e2a1a",
  walnut: "#3e2a1e",
  black: "#151515",
  grey: "#5f6265",
};

function sceneFor(plan: Plan): Scene {
  const r = rng(plan.seed);
  const table = getTablePreset(plan.presetId);
  if (!table) throw new Error(`no preset ${plan.presetId}`);
  const ballSet = getBallSet(table.defaultBallSetId);
  if (!ballSet) throw new Error(`no ball set ${table.defaultBallSetId}`);
  const bed = table.game === "snooker" ? between(r, 0.84, 0.87) : between(r, 0.76, 0.8);
  const t = tableOf(table, bed);
  const raw = layoutFor(r, table, ballSet, plan.layout);
  const layout = sanitizeLayout(raw, table, ballSet).layout;
  const cloth = CLOTH_COLOURS.find((c) => c.id === plan.cloth)?.hex ?? plan.cloth;
  // Snooker tables are nearly always dark hardwood; pool tables come in every finish.
  const finish: Scene["rail"]["finish"] = plan.pub
    ? "grey"
    : table.game === "snooker"
      ? pick(r, ["mahogany", "walnut"] as const)
      : pick(r, ["oak", "mahogany", "walnut", "black"] as const);
  const floor =
    plan.lighting === "home"
      ? pick(r, ["wood", "carpet", "tiles"] as const)
      : pick(r, ["carpet", "concrete", "wood"] as const);
  const warm =
    plan.lighting === "canopy"
      ? between(r, 4000, 5200)
      : plan.lighting === "home"
        ? between(r, 2800, 4200)
        : between(r, 2900, 4000);
  return {
    id: plan.id,
    about: plan.about,
    table: t,
    cloth: { colour: cloth, wear: between(r, 0, 1) },
    rail: { wood: WOODS[finish], finish },
    balls: ballsOf(layout, ballSet, plan.ballStyle),
    cabinet: plan.pub ? "pub" : "legs",
    camera: cameraFor(r, t, plan),
    room: {
      lighting: plan.lighting,
      warmthK: warm,
      lampPower: between(r, 0.7, 1.3),
      floor,
      floorColour: pick(r, FLOOR_COLOURS[floor]),
      wallColour: pick(r, WALL_COLOURS),
      // Clubs are big rooms; homes and small pubs are not.
      wallGapM:
        plan.lighting === "bright"
          ? [between(r, 2.0, 4.0), between(r, 2.0, 4.0), between(r, 1.2, 2.5), between(r, 5.0, 9.0)]
          : [
              between(r, 1.0, 2.5),
              between(r, 1.0, 2.5),
              between(r, 1.2, 2.5),
              between(r, 1.0, 2.5),
            ],
      busy: plan.lighting === "bright" || plan.lighting === "bar" || plan.lighting === "hall",
      props: Math.floor(between(r, 2, 7)),
      cueOnTable: r() < 0.4,
      seed: plan.seed,
    },
  };
}

/** The example set: one scene for each kind of photo the import should handle. */
export const EXAMPLE_PLANS: Plan[] = [
  {
    id: "01-pool9-hall-corner",
    about: "9 ft pool table in a pool hall, mid-game, photographed standing at a corner",
    presetId: "pool-9@1",
    cloth: "tournament-blue",
    layout: "mid-game",
    lighting: "hall",
    stand: "corner",
    pose: "standing",
    portrait: false,
    seed: 101,
  },
  {
    id: "02-pool7-bar-end",
    about: "7 ft bar table, 8-ball mid-game, standing at the end, phone upright",
    presetId: "pool-7@1",
    cloth: "red",
    layout: "mid-game",
    lighting: "bar",
    stand: "end",
    pose: "standing",
    portrait: true,
    seed: 202,
  },
  {
    id: "03-snooker12-club-end",
    about: "12 ft snooker table under its canopy, mid-frame, standing behind the baulk cushion",
    presetId: "snooker-12@1",
    cloth: "green",
    layout: "snooker-frame",
    lighting: "canopy",
    stand: "end",
    pose: "standing",
    portrait: false,
    seed: 303,
  },
  {
    id: "04-blackball-pub-crouch",
    about: "UK blackball table in a pub, reds and yellows, crouched low as when lining up a shot",
    presetId: "blackball-7@1",
    cloth: "green",
    layout: "mid-game",
    lighting: "bar",
    stand: "end",
    pose: "crouching",
    portrait: false,
    seed: 404,
  },
  {
    id: "07-ultimate-pool-pub-end",
    about:
      "UK pub table, teal cloth, spots and stripes, bright club lights, standing at the end, phone upright",
    presetId: "blackball-7@1",
    cloth: "#17aebf",
    layout: "mid-game",
    lighting: "bright",
    stand: "end",
    pose: "standing",
    portrait: true,
    pub: true,
    ballStyle: "spots-stripes",
    seed: 707,
  },
  {
    id: "08-ultimate-pool-club-end",
    about: "The same kind of table in a big club, a little to one side of the end",
    presetId: "blackball-7@1",
    cloth: "#19b3c4",
    layout: "mid-game",
    lighting: "bright",
    stand: "end",
    pose: "standing",
    portrait: true,
    pub: true,
    ballStyle: "spots-stripes",
    seed: 808,
  },
  {
    id: "05-pool8-home-rack",
    about: "8 ft table at home, racked for the break, standing at the side",
    presetId: "pool-8@1",
    cloth: "grey",
    layout: "rack",
    lighting: "home",
    stand: "side",
    pose: "standing",
    portrait: false,
    seed: 505,
  },
  {
    id: "06-snooker10-home-sitting",
    about: "10 ft snooker table at home, one lamp, photographed sitting at a corner",
    presetId: "snooker-10@1",
    cloth: "green",
    layout: "snooker-frame",
    lighting: "home",
    stand: "corner",
    pose: "sitting",
    portrait: true,
    seed: 606,
  },
];

const weighted = <T>(r: Rand, items: readonly (readonly [T, number])[]): T => {
  const total = items.reduce((s, [, w]) => s + w, 0);
  let x = r() * total;
  for (const [item, w] of items) {
    x -= w;
    if (x < 0) return item;
  }
  return (items[items.length - 1] as readonly [T, number])[0];
};

/** Teal and turquoise cloths, common on UK pub tables and not among Baize's presets. */
const PUB_CLOTHS = ["#17aebf", "#19b3c4", "#0f8fa3"];

/**
 * `count` random plans for a training set, drawn from `seed`: every table preset, weighted
 * towards the tables people photograph most (pub and bar tables), with the room, light,
 * stance and phone orientation that go with each.
 */
export function randomPlans(count: number, seed: number): Plan[] {
  const r = rng(seed);
  const plans: Plan[] = [];
  for (let i = 0; i < count; i++) {
    const presetId = weighted(r, [
      ["blackball-7@1", 20],
      ["blackball-6@1", 5],
      ["pool-7@1", 14],
      ["pool-7-valley@1", 5],
      ["pool-8@1", 9],
      ["pool-8-pro@1", 4],
      ["pool-9@1", 14],
      ["chinese8-9@1", 4],
      ["snooker-12@1", 12],
      ["snooker-10@1", 7],
      ["snooker-6@1", 6],
    ] as const);
    const game = presetId.startsWith("snooker")
      ? "snooker"
      : presetId.startsWith("blackball")
        ? "blackball"
        : "pool";
    const pub =
      game === "blackball" ? r() < 0.7 : presetId.startsWith("pool-7") ? r() < 0.4 : false;
    const cloth =
      game === "snooker"
        ? weighted(r, [
            ["green", 9],
            ["blue", 1],
          ] as const)
        : pub && r() < 0.5
          ? pick(r, PUB_CLOTHS)
          : pick(r, [
              "green",
              "blue",
              "tournament-blue",
              "red",
              "grey",
              "black",
              "purple",
            ] as const);
    const lighting: Lighting =
      game === "snooker"
        ? weighted(r, [
            ["canopy", 5],
            ["hall", 2],
            ["home", 3],
          ] as const)
        : pub
          ? weighted(r, [
              ["bar", 4],
              ["bright", 5],
              ["home", 1],
            ] as const)
          : weighted(r, [
              ["hall", 4],
              ["bar", 3],
              ["bright", 2],
              ["home", 3],
            ] as const);
    const layout: LayoutPlan =
      game === "snooker"
        ? r() < 0.8
          ? "snooker-frame"
          : "rack"
        : r() < 0.82
          ? "mid-game"
          : "rack";
    plans.push({
      id: `s${String(seed)}-${String(i).padStart(5, "0")}`,
      about: `${presetId}, ${lighting}`,
      presetId,
      cloth,
      layout,
      lighting,
      stand: weighted(r, [
        ["end", 5],
        ["corner", 3],
        ["side", 2],
      ] as const),
      pose: weighted(r, [
        ["standing", 75],
        ["crouching", 15],
        ["sitting", 10],
      ] as const),
      portrait: r() < 0.55,
      pub,
      ballStyle: pub && game === "blackball" && r() < 0.5 ? "spots-stripes" : "standard",
      seed: Math.floor(r() * 2 ** 31),
    });
  }
  return plans;
}

export function buildScenes(plans: Plan[] = EXAMPLE_PLANS): Scene[] {
  return plans.map(sceneFor);
}
