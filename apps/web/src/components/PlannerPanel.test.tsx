import { sampleAt } from "@baize/physics";
import { PLAYER_LEVELS, indirectCandidates, makeContext, rateShot } from "@baize/planner";
import type { PlanProgress, PlannedShot, Route } from "@baize/planner";
import { spotsFor } from "@baize/tables";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { placeBall, setBallStyle, setStyle } from "../doc/ops";
import { newDoc, resolveDoc } from "../doc/resolve";
import type { Scene } from "../doc/resolve";
import type { DiagramDoc, DocBall } from "../doc/types";
import { cueBallIdOf, planInputOf } from "../planner/planInput";
import { mainThreadPlanner } from "../planner/plannerClient";
import type { PlannerClient } from "../planner/plannerClient";
import {
  cueAreaFor,
  gameStateFor,
  pocketWords,
  shotPatch,
  valueWords,
} from "../planner/plannerModel";
import { nextStepOf, planFor, ratingFor, usePlanner, canUseShots } from "../planner/plannerStore";
import { editorRunner } from "../sim/simulator";
import { NO_TUNING, useTuningStore } from "../sim/tuning";
import { simulationFor } from "../sim/useSimulation";
import { useEditor } from "../store/store";
import { makeViewTransform } from "../view/transform";
import { ViewTransformContext } from "../view/viewContext";
import { PlannerPanelView, stepWords } from "./PlannerPanel";
import { RouteLayerView, routeArt } from "./RouteLayer";
import { pressed, segmentedFor } from "./ui/testMarkup";

type Placed = readonly [string, DocBall["kind"], number, number];

/** A document on a preset table with balls at shares of the playing area. */
function docWith(tablePreset: string, balls: readonly Placed[], ballSet?: string): DiagramDoc {
  const base = newDoc(tablePreset);
  const withSet = ballSet ? { ...base, ballSet: { preset: ballSet } } : base;
  const resolved = resolveDoc(withSet);
  if (!resolved.ok) throw new Error(resolved.problems.join(" "));
  const { widthM, lengthM } = resolved.scene.table.playingArea;
  return {
    ...withSet,
    balls: balls.map(([id, kind, fx, fy]) => ({ id, kind, x: widthM * fx, y: lengthM * fy })),
  };
}

function sceneOf(doc: DiagramDoc): Scene {
  const r = resolveDoc(doc);
  if (!r.ok) throw new Error(r.problems.join(" "));
  return r.scene;
}

/** A nine-ball ending: the 8 then the 9, both in open positions. */
const NINE_BALL_ENDING: readonly Placed[] = [
  ["cue", "cue", 0.5, 0.25],
  ["8", "8", 0.4, 0.5],
  ["9", "9", 0.55, 0.75],
];

const SNOOKER_COLOURS = ["yellow", "green", "brown", "blue", "pink", "black"] as const;

/** A snooker position: the cue ball, two reds near the top corners, the colours on their spots. */
function twoRedsAndTheColours(): DiagramDoc {
  const base = docWith("snooker-12@1", [["cue", "cue", 0.5, 0.5]]);
  const table = sceneOf(base).table;
  const { widthM, lengthM } = table.playingArea;
  const spots = spotsFor(table);
  return {
    ...base,
    balls: [
      { id: "cue", kind: "cue", x: widthM * 0.5, y: lengthM * 0.62 },
      { id: "r1", kind: "red", x: widthM * 0.2, y: lengthM * 0.86 },
      { id: "r2", kind: "red", x: widthM * 0.8, y: lengthM * 0.86 },
      ...SNOOKER_COLOURS.map((kind) => {
        const spot = spots.find((p) => p.name === kind);
        if (!spot) throw new Error(`no ${kind} spot`);
        return { id: kind, kind, x: spot.x, y: spot.y };
      }),
    ],
  };
}

/**
 * The planner on this thread with a small budget, so tests are quick and deterministic. Tests
 * that need routes of two or three shots pass a larger one.
 */
function fastClient(budget = 1_500): PlannerClient {
  const inner = mainThreadPlanner();
  return {
    plan: (req, onProgress) =>
      inner.plan({ ...req, options: { ...req.options, budget } }, onProgress),
    cancel: inner.cancel,
    dispose: inner.dispose,
  };
}

/** Enough runner calls for a route of two or three shots. */
const MULTI_SHOT_BUDGET = 6_000;

/** A client that answers every plan with the given final progress. */
function fixedClient(progress: PlanProgress): PlannerClient {
  return {
    plan: (_req, onProgress) => {
      onProgress(progress);
      return Promise.resolve(progress);
    },
    cancel: () => undefined,
    dispose: () => undefined,
  };
}

function present(): DiagramDoc {
  return useEditor.getState().history.present;
}

/** The panel for the current document and planner state, as static markup. */
function panelMarkup(): string {
  const doc = present();
  const s = usePlanner.getState();
  const scene = resolveDoc(doc);
  const sc = scene.ok ? scene.scene : undefined;
  const markup = renderToStaticMarkup(
    <PlannerPanelView
      doc={doc}
      scene={sc}
      state={sc ? gameStateFor(sc, s.chosenState) : undefined}
      inHand={sc ? cueAreaFor(sc.table, s.inHand) : undefined}
      levelId={s.levelId}
      maxDepth={s.maxDepth}
      plan={planFor(s.plan, doc)}
      rating={ratingFor(s.rating, doc)}
      orientation="landscape"
      units="metric"
      actions={{
        setState: () => undefined,
        setInHand: () => undefined,
        setLevel: () => undefined,
        setDepth: () => undefined,
        find: () => undefined,
        stop: () => undefined,
        select: () => undefined,
        useShot: () => undefined,
        nextShot: () => undefined,
        rate: () => undefined,
      }}
    />,
  );
  // Text joined from several parts may carry empty comments; they are not part of what is read.
  return markup.replaceAll("<!-- -->", "");
}

beforeEach(() => {
  useTuningStore.getState().reset();
  usePlanner.getState().reset();
  useEditor.getState().openDoc(docWith("pool-9@1", NINE_BALL_ENDING));
});

afterEach(() => {
  usePlanner.getState().reset();
});

describe("the game the planner plays", () => {
  test("is inferred from the ball set and the balls", () => {
    const nine = sceneOf(docWith("pool-9@1", NINE_BALL_ENDING));
    expect(gameStateFor(nine, undefined)).toEqual({ game: "nine-ball" });
    const eight = sceneOf(
      docWith("pool-9@1", [
        ["cue", "cue", 0.5, 0.2],
        ["3", "3", 0.3, 0.5],
        ["12", "12", 0.7, 0.6],
        ["8", "8", 0.5, 0.8],
      ]),
    );
    expect(gameStateFor(eight, undefined)).toEqual({ game: "eight-ball", group: "solids" });
    const reds = sceneOf(
      docWith("snooker-12@1", [
        ["cue", "cue", 0.5, 0.2],
        ["r1", "red", 0.4, 0.7],
        ["bk", "black", 0.5, 0.9],
      ]),
    );
    expect(gameStateFor(reds, undefined)).toEqual({ game: "snooker", phase: "red" });
    const colours = sceneOf(
      docWith("snooker-12@1", [
        ["cue", "cue", 0.5, 0.2],
        ["bk", "black", 0.5, 0.9],
      ]),
    );
    expect(gameStateFor(colours, undefined)).toEqual({ game: "snooker", phase: "colours" });
    const blackball = sceneOf(
      docWith(
        "blackball-7@1",
        [
          ["cue", "cue", 0.5, 0.2],
          ["y", "yellow", 0.4, 0.6],
        ],
        "blackball-51@1",
      ),
    );
    expect(gameStateFor(blackball, undefined)).toEqual({ game: "eight-ball", group: "reds" });
  });

  test("the user's choice wins, unless it does not fit the ball set", () => {
    const nine = sceneOf(docWith("pool-9@1", NINE_BALL_ENDING));
    expect(gameStateFor(nine, { game: "straight" })).toEqual({ game: "straight" });
    expect(gameStateFor(nine, { game: "snooker", phase: "red" })).toEqual({ game: "nine-ball" });
    expect(gameStateFor(nine, { game: "eight-ball", group: "reds" })).toEqual({
      game: "nine-ball",
    });
  });

  test("the panel offers the fields of the ball set's games", () => {
    const pool = panelMarkup();
    expect(pool).toContain(">Game</label>");
    expect(pool).toContain("9-ball");
    expect(pool).toContain("Straight pool");
    expect(pool).not.toContain("Your group");
    expect(pool).toContain(">Player level</label>");
    expect(pool).toMatch(/<option value="club" selected="">Club player<\/option>/);
    expect(pressed(segmentedFor(pool, "Shots ahead"))).toBe("3");
    expect(pool).toMatch(/<option value="" selected="">Where it lies<\/option>/);
    expect(pool).toContain("In hand, anywhere");
    expect(pool).toContain("In hand, behind the head string");
    // What another kind of table does not have is not carried over to it.
    usePlanner.getState().setInHand("d");
    expect(panelMarkup()).toMatch(/<option value="" selected="">Where it lies<\/option>/);
    usePlanner.getState().setInHand(undefined);

    usePlanner.getState().setChosenState({ game: "eight-ball", group: "solids" });
    const eight = panelMarkup();
    expect(eight).toContain(">Your group</label>");
    expect(eight).toContain("Stripes (9 to 15)");

    useEditor.getState().openDoc(
      docWith("snooker-12@1", [
        ["cue", "cue", 0.5, 0.2],
        ["r1", "red", 0.4, 0.7],
      ]),
    );
    const snooker = panelMarkup();
    expect(snooker).toContain(">Ball on</label>");
    expect(snooker).toContain("In hand, in the D");
    expect(snooker).not.toContain("In hand, anywhere");
    expect(snooker).toMatch(/<option value="red" selected="">A red<\/option>/);
    expect(snooker).not.toContain(">Game</label>");
  });

  test("the groups follow the ball style, not the table", () => {
    // Spots and stripes on a UK table: numbered games and solids/stripes.
    const numbered = setBallStyle(
      docWith("blackball-7@1", [
        ["cue", "cue", 0.5, 0.2],
        ["3", "red", 0.3, 0.5],
        ["12", "yellow", 0.7, 0.6],
        ["13", "yellow", 0.2, 0.7],
        ["8", "black", 0.5, 0.8],
      ]),
      "spots-stripes",
    );
    expect(numbered.balls.map((b) => b.kind)).toEqual(["cue", "1", "9", "10", "8"]);
    const ukScene = sceneOf(numbered);
    expect(gameStateFor(ukScene, undefined)).toEqual({ game: "eight-ball", group: "solids" });
    expect(gameStateFor(ukScene, { game: "eight-ball", group: "reds" })).toEqual({
      game: "eight-ball",
      group: "solids",
    });
    expect(gameStateFor(ukScene, { game: "eight-ball", group: "stripes" })).toEqual({
      game: "eight-ball",
      group: "stripes",
    });
    useEditor.getState().openDoc(numbered);
    const uk = panelMarkup();
    expect(uk).toContain(">Game</label>");
    expect(uk).toContain("Solids (1 to 7)");
    expect(uk).not.toContain(">Reds</option>");

    // Reds and yellows on a 9 ft pool table: blackball, reds or yellows.
    const reds = setBallStyle(docWith("pool-9@1", NINE_BALL_ENDING), "reds-yellows");
    const poolScene = sceneOf(reds);
    expect(gameStateFor(poolScene, undefined)).toEqual({ game: "eight-ball", group: "reds" });
    expect(gameStateFor(poolScene, { game: "nine-ball" })).toEqual({
      game: "eight-ball",
      group: "reds",
    });
    expect(gameStateFor(poolScene, { game: "eight-ball", group: "yellows" })).toEqual({
      game: "eight-ball",
      group: "yellows",
    });
    useEditor.getState().openDoc(reds);
    const pool = panelMarkup();
    expect(pool).toContain("Game: blackball");
    expect(pool).toContain(">Yellows</option>");
    expect(pool).not.toContain("Stripes (9 to 15)");
  });

  test("without a cue ball the panel says what to do", () => {
    useEditor.getState().openDoc(docWith("pool-9@1", [["9", "9", 0.5, 0.5]]));
    expect(panelMarkup()).toContain("Add a cue ball");
  });
});

describe("words", () => {
  test("pockets are named as the table is drawn", () => {
    expect(pocketWords("corner-bl", "landscape")).toBe("top-left corner");
    expect(pocketWords("corner-br", "landscape")).toBe("bottom-left corner");
    expect(pocketWords("corner-tr", "landscape")).toBe("bottom-right corner");
    expect(pocketWords("middle-l", "landscape")).toBe("top middle");
    expect(pocketWords("middle-r", "landscape")).toBe("bottom middle");
    expect(pocketWords("corner-bl", "portrait")).toBe("bottom-left corner");
    expect(pocketWords("middle-l", "portrait")).toBe("left middle");
  });

  test("values are points for snooker, chances or balls for pool", () => {
    expect(valueWords(0.123, { game: "nine-ball" })).toBe("12%");
    expect(valueWords(2.5, { game: "nine-ball" })).toBe("2.5 balls");
    expect(valueWords(3.21, { game: "snooker", phase: "red" })).toBe("3.2 points");
  });
});

describe("finding a route", () => {
  test("shows the route as numbered steps with ball, pocket and chance", async () => {
    await usePlanner.getState().findRoute(fastClient());
    const plan = usePlanner.getState().plan;
    expect(plan?.running).toBe(false);
    expect(plan?.error).toBeUndefined();
    const steps = plan?.route?.steps ?? [];
    expect(steps.length).toBeGreaterThanOrEqual(1);
    expect(steps[0]?.targetId).toBe("8");
    const markup = panelMarkup();
    expect(markup).toMatch(/<ol class="planner-route" aria-label="Route">/);
    expect(markup).toMatch(
      /<li><button type="button" aria-pressed="false">8 ball, [a-z-]+ (corner|middle), \d+%<\/button><div class="strike">/,
    );
    // Each step says how to hit it, and so does each safety if there are any.
    const shots = steps.length + (plan?.safeties?.length ?? 0);
    expect(markup.match(/<dt>Power<\/dt>/g)).toHaveLength(shots);
    expect(markup.match(/<dt>Spin<\/dt>/g)).toHaveLength(shots);
    expect(markup).toContain("Use this shot");
    expect(markup).toContain("Searched");
  });

  test("progress shows the best route so far while the search runs", async () => {
    const seen: (number | undefined)[] = [];
    const inner = fastClient();
    const watching: PlannerClient = {
      ...inner,
      plan: (req, onProgress) =>
        inner.plan(req, (p) => {
          onProgress(p);
          const plan = usePlanner.getState().plan;
          if (plan?.running) seen.push(plan.route?.steps.length);
        }),
    };
    await usePlanner.getState().findRoute(watching);
    expect(seen.some((n) => n !== undefined)).toBe(true);
  });

  test("errors are shown in plain words", async () => {
    useEditor.getState().openDoc(docWith("pool-9@1", [["9", "9", 0.5, 0.5]]));
    await usePlanner.getState().findRoute(fastClient());
    expect(usePlanner.getState().plan?.error).toBe("There is no cue ball on the table.");
  });

  test("the route is drawn: numbers, pocket lines, cue paths and stops, not catching pointers", async () => {
    await usePlanner.getState().findRoute(fastClient());
    const plan = usePlanner.getState().plan;
    if (!plan?.route) throw new Error("no route");
    const scene = sceneOf(present());
    const kindOf = new Map(plan.planDoc.balls.map((b) => [b.id, b.kind] as const));
    const art = routeArt(plan.route.steps, scene, plan.cueBallId, kindOf);
    expect(art[0]?.pocket).toBeDefined();
    expect(art[0]?.cuePieces.length).toBeGreaterThan(0);
    const view = makeViewTransform(scene.table.playingArea, "landscape");
    const markup = renderToStaticMarkup(
      <ViewTransformContext.Provider value={view}>
        <svg>
          <RouteLayerView art={art} selected={0} cueRadiusM={0.028} ballRadiusM={0.028} />
        </svg>
      </ViewTransformContext.Provider>,
    );
    expect(markup).toContain('pointer-events="none"');
    expect(markup).toContain('data-route-step="1" data-selected="true"');
    expect(markup).toContain("data-route-pocket-line");
    expect(markup).toContain("data-route-cue-path");
    expect(markup).toContain("data-route-stop");
    expect(markup).toContain("Shot 1: 8 ball");
  });

  test("a pot that is not direct says how, and a banked ball's real path is drawn", async () => {
    await usePlanner.getState().findRoute(fastClient());
    const plan = usePlanner.getState().plan;
    const step = plan?.route?.steps[0];
    if (!plan || !step) throw new Error("no route");
    const scene = sceneOf(present());
    const kindOf = new Map(plan.planDoc.balls.map((b) => [b.id, b.kind] as const));
    const words = (via?: PlannedShot["via"]) =>
      stepWords({ ...step, ...(via ? { via } : {}) }, kindOf, { game: "nine-ball" }, "landscape");
    expect(words()).toMatch(/^8 ball, \S+/);
    expect(words()).not.toMatch(/banked|cushion|onto/);
    expect(words({ kind: "bank", cushions: 1 })).toMatch(/^8 ball, banked, /);
    expect(words({ kind: "bank", cushions: 2 })).toMatch(/^8 ball, banked off two cushions, /);
    expect(words({ kind: "kick", cushions: 1 })).toMatch(/^8 ball, off a cushion first, /);
    expect(words({ kind: "kick", cushions: 2 })).toMatch(/^8 ball, off two cushions first, /);
    const other = plan.cueBallId;
    expect(words({ kind: "combination", firstBallId: other })).toMatch(/^\S+ ball onto 8 ball, /i);
    expect(words({ kind: "combination", firstBallId: other, secondBallId: other })).toMatch(
      /^\S+ ball onto \S+ ball onto 8 ball, /i,
    );
    expect(words({ kind: "carom", firstBallId: other })).toMatch(/^8 ball, off the \S+ ball, /i);

    expect(routeArt([step], scene, plan.cueBallId, kindOf)[0]).toMatchObject({
      targetPieces: undefined,
      between: [],
    });
  });

  test.each([
    [
      "bank",
      [
        ["cue", "cue", 0.28, 0.37],
        ["r1", "red", 0.93, 0.37],
        ["y1", "yellow", 0.39, 0.27],
        ["y2", "yellow", 0.21, 0.06],
        ["y3", "yellow", 0.45, 0.79],
        ["black", "black", 0.93, 0.42],
      ],
    ],
    [
      "combination",
      [
        ["cue", "cue", 0.5, 0.45],
        ["r1", "red", 0.62, 0.66],
        ["r2", "red", 0.8, 0.86],
        ["y1", "yellow", 0.3, 0.3],
      ],
    ],
    [
      "carom",
      [
        ["cue", "cue", 0.27, 0.6],
        ["r1", "red", 0.32, 0.67],
        ["r2", "red", 0.07, 0.96],
      ],
    ],
  ] as const)("a real %s is drawn along the balls' own paths", (kind, layout) => {
    const doc = docWith("blackball-7@1", layout, "blackball-51@1");
    const scene = sceneOf(doc);
    const input = planInputOf({
      scene,
      tuning: NO_TUNING,
      state: { game: "eight-ball", group: "reds" },
      levelId: "strong",
    });
    const ctx = makeContext(input);
    const c = indirectCandidates(ctx, input, []).find((x) => x.via?.kind === kind);
    const outcome = c?.outcomes[0];
    if (!c || !outcome) throw new Error(`no ${kind}`);
    const step: PlannedShot = {
      kind: "pot",
      targetId: c.targetId,
      ...(c.via ? { via: c.via } : {}),
      pocketId: c.pocketId,
      shot: c.shot,
      chance: c.chance,
      value: c.value,
      result: outcome.result,
      cueStop: { x: 0.5, y: 0.5 },
    };
    const kindOf = new Map(doc.balls.map((b) => [b.id, b.kind] as const));
    const [direct, art] = routeArt([step, step], scene, "cue", kindOf);
    if (!direct || !art) throw new Error("no drawing");
    // The potted ball's path goes from where it is to where it drops.
    const pieces = art.targetPieces ?? [];
    expect(pieces[0]?.from.x).toBeCloseTo(art.target?.x ?? 0, 9);
    expect(pieces.at(-1)?.to.x).toBeCloseTo(art.pocket?.x ?? 0, 6);
    expect(pieces.at(-1)?.to.y).toBeCloseTo(art.pocket?.y ?? 0, 6);
    const markup = renderToStaticMarkup(
      <ViewTransformContext.Provider
        value={makeViewTransform(scene.table.playingArea, "landscape")}
      >
        <svg>
          <RouteLayerView art={[art]} selected={0} cueRadiusM={0.028} ballRadiusM={0.028} />
        </svg>
      </ViewTransformContext.Provider>,
    );
    expect(markup).toMatch(/<path data-route-pocket-line/);
    if (kind === "combination") {
      expect(art.between).toHaveLength(1);
      expect(art.between[0]?.pieces.length).toBeGreaterThan(0);
      expect(markup).toContain("data-route-between-path");
      expect(markup).toContain('data-route-target="between"');
    } else if (kind === "carom") {
      // The first ball is marked; the cue ball's own path shows the way on from it.
      expect(art.between).toHaveLength(1);
      expect(markup).toContain('data-route-target="between"');
      expect(markup).not.toContain("data-route-between-path");
    } else {
      expect(art.between).toEqual([]);
      // Off the cushion: longer than the straight line to the pocket.
      expect(pieces.length).toBeGreaterThan(1);
    }
  });

  test("the selected step also shows the paths of the other balls it moves, faintly", async () => {
    await usePlanner.getState().findRoute(fastClient());
    const plan = usePlanner.getState().plan;
    if (!plan?.route) throw new Error("no route");
    const scene = sceneOf(present());
    const kindOf = new Map(plan.planDoc.balls.map((b) => [b.id, b.kind] as const));
    const art = routeArt(plan.route.steps, scene, plan.cueBallId, kindOf);
    expect(art[0]?.otherPaths.map((p) => p.ballId)).toContain("8");
    const view = makeViewTransform(scene.table.playingArea, "landscape");
    const draw = (selected: number | undefined) =>
      renderToStaticMarkup(
        <ViewTransformContext.Provider value={view}>
          <svg>
            <RouteLayerView art={art} selected={selected} cueRadiusM={0.028} ballRadiusM={0.028} />
          </svg>
        </ViewTransformContext.Provider>,
      );
    const selected = draw(0);
    expect(selected).toMatch(/<path data-route-ball-path="8" d="M[^"]+"[^>]*stroke-opacity="0.45"/);
    expect(selected).not.toContain('data-route-ball-path="cue"');
    expect(draw(undefined)).not.toContain("data-route-ball-path");
  });
});

describe("using the route", () => {
  test("Use this shot sets the document's shot to step 1 as one undo step, as planned", async () => {
    await usePlanner.getState().findRoute(fastClient());
    const plan = usePlanner.getState().plan;
    const step = plan?.route?.steps[0];
    if (!plan || !step) throw new Error("no route");
    const pastBefore = useEditor.getState().history.past.length;
    usePlanner.getState().useShot("route", 0);
    const doc = present();
    expect(doc.shot).toEqual(shotPatch("cue", step));
    expect(useEditor.getState().history.past.length).toBe(pastBefore + 1);
    // The editor's own simulation of the used shot is the planned one.
    expect(simulationFor(doc, NO_TUNING).outcome.result).toEqual(step.result);
    // The route stays, step 1 is highlighted, and undo goes back to the planned document.
    expect(planFor(usePlanner.getState().plan, doc)?.selected).toBe(0);
    useEditor.getState().undo();
    expect(present()).toBe(plan.planDoc);
    expect(planFor(usePlanner.getState().plan, present())).toBeDefined();
  });

  test("Next shot continues from the result and sets step 2", async () => {
    useEditor.getState().openDoc(twoRedsAndTheColours());
    usePlanner.getState().setDepth(2);
    await usePlanner.getState().findRoute(fastClient(MULTI_SHOT_BUDGET));
    const steps = usePlanner.getState().plan?.route?.steps ?? [];
    expect(steps.length).toBe(2);
    const [first, second] = steps;
    if (!first || !second) throw new Error("no two steps");
    expect(panelMarkup()).toMatch(/<button type="button" disabled="">Next shot<\/button>/);

    usePlanner.getState().useShot("route", 0);
    expect(panelMarkup()).toContain("Next shot (2 of 2)");
    const pastBefore = useEditor.getState().history.past.length;
    usePlanner.getState().nextShot();
    const doc = present();
    expect(useEditor.getState().history.past.length).toBe(pastBefore + 1);
    // The balls of the planner's position after step 1: the potted red is gone.
    expect(doc.balls.map((b) => b.id)).toEqual(sampleAt(second.result, 0).map((b) => b.id));
    expect(doc.balls.filter((b) => b.kind === "red")).toHaveLength(1);
    expect(doc.shot).toEqual(shotPatch("cue", second));
    expect(simulationFor(doc, NO_TUNING).outcome.result).toEqual(second.result);
    expect(planFor(usePlanner.getState().plan, doc)?.selected).toBe(1);
    // At the last step there is no next one, and step 1 cannot be used on this layout.
    const markup = panelMarkup();
    expect(markup).toMatch(/<button type="button" disabled="">Next shot<\/button>/);
    expect(markup).toMatch(/<button type="button" disabled="">Use this shot<\/button>/);
  });

  test("with the cue ball in hand the shot is used from the place the planner chose", async () => {
    useEditor.getState().openDoc(twoRedsAndTheColours());
    usePlanner.getState().setDepth(2);
    usePlanner.getState().setInHand("d");
    expect(panelMarkup()).toMatch(/<option value="d" selected="">In hand, in the D<\/option>/);
    await usePlanner.getState().findRoute(fastClient(MULTI_SHOT_BUDGET));
    const plan = usePlanner.getState().plan;
    const [first, second] = plan?.route?.steps ?? [];
    const at = first?.cueStart;
    if (!plan || !first || !second || !at) throw new Error("no route from the D");
    expect(panelMarkup()).toContain("Put the cue ball where the ring is on the table");
    const kindOf = new Map(plan.planDoc.balls.map((b) => [b.id, b.kind] as const));
    const art = routeArt([first, second], sceneOf(plan.planDoc), plan.cueBallId, kindOf);
    expect(art.map((a) => a.cueStart)).toEqual([at, undefined]);

    const pastBefore = useEditor.getState().history.past.length;
    usePlanner.getState().useShot("route", 0);
    const doc = present();
    // The ball is put down and the shot set in one undo step, exactly as planned.
    expect(useEditor.getState().history.past.length).toBe(pastBefore + 1);
    expect(doc.balls.find((b) => b.id === "cue")).toMatchObject(at);
    expect(simulationFor(doc, NO_TUNING).outcome.result).toEqual(first.result);
    // It is not in hand any more, and the route goes on.
    expect(usePlanner.getState().inHand).toBeUndefined();
    // The same shot, or another of the plan, can still be put in from the new layout; not once
    // the balls have been moved by hand.
    expect(canUseShots(plan, doc)).toBe(false);
    const used = usePlanner.getState().plan;
    if (!used) throw new Error("the plan is gone");
    expect(canUseShots(used, doc)).toBe(true);
    const moved = { ...doc, balls: doc.balls.map((b) => ({ ...b, x: b.x + 0.01 })) };
    expect(canUseShots(used, moved)).toBe(false);
    expect(planFor(usePlanner.getState().plan, doc)?.selected).toBe(0);
    expect(panelMarkup()).toContain("Next shot (2 of 2)");
    usePlanner.getState().nextShot();
    expect(simulationFor(present(), NO_TUNING).outcome.result).toEqual(second.result);
  });

  test("any change to the document but style clears the route and cancels a search", async () => {
    await usePlanner.getState().findRoute(fastClient());
    expect(planFor(usePlanner.getState().plan, present())).toBeDefined();

    // Style only: kept.
    const styled = setStyle(present(), { theme: "dark" });
    useEditor.getState().replaceDoc(styled);
    usePlanner.getState().docChanged(present(), undefined);
    expect(usePlanner.getState().plan?.route).toBeDefined();

    // A ball moved: gone, and not drawn even before the panel notices.
    useEditor.getState().placeBall("9", { x: 0.4, y: 1.5 });
    expect(planFor(usePlanner.getState().plan, present())).toBeUndefined();
    usePlanner.getState().docChanged(present(), undefined);
    expect(usePlanner.getState().plan).toBeUndefined();
    expect(panelMarkup()).not.toContain("planner-route");

    // A running search is cancelled.
    let cancelled = 0;
    const inner = fastClient();
    const client: PlannerClient = {
      ...inner,
      cancel: () => {
        cancelled++;
        inner.cancel();
      },
    };
    const running = usePlanner.getState().findRoute(client);
    expect(usePlanner.getState().plan?.running).toBe(true);
    useEditor.getState().replaceDoc(placeBall(present(), "8", { x: 0.5, y: 1.0 }));
    usePlanner.getState().docChanged(present(), client);
    await running;
    expect(cancelled).toBe(1);
    expect(usePlanner.getState().plan).toBeUndefined();
  });

  test("nothing of the planner goes into the document", async () => {
    const before = present();
    await usePlanner.getState().findRoute(fastClient());
    expect(present()).toBe(before);
  });
});

describe("a route that changes while it is used", () => {
  test("Use this shot stops the search, the route stays, and Next shot follows it", async () => {
    useEditor.getState().openDoc(twoRedsAndTheColours());
    usePlanner.getState().setDepth(2);
    await usePlanner.getState().findRoute(fastClient(MULTI_SHOT_BUDGET));
    const first = usePlanner.getState().plan?.route;
    if (!first || first.steps.length !== 2) throw new Error("no two-step route");
    // Another route of the same balls, as a later report of the search might bring.
    const other: Route = {
      steps: first.steps.map((s) => ({ ...s })),
      expectedValue: first.expectedValue / 2,
    };

    let report: ((p: PlanProgress) => void) | undefined;
    let rejectRun: ((e: Error) => void) | undefined;
    let cancelled = 0;
    const client: PlannerClient = {
      plan: (_req, onProgress) => {
        report = onProgress;
        onProgress({ depth: 1, runnerCalls: 10, done: false, best: first });
        return new Promise<PlanProgress>((_resolve, reject) => {
          rejectRun = reject;
        });
      },
      cancel: () => {
        cancelled++;
        rejectRun?.(new Error("cancelled"));
      },
      dispose: () => undefined,
    };
    const running = usePlanner.getState().findRoute(client);
    expect(usePlanner.getState().plan?.running).toBe(true);
    expect(usePlanner.getState().plan?.route).toBe(first);

    usePlanner.getState().useShot("route", 0);
    expect(cancelled).toBe(1);
    // A report that was already on its way changes nothing.
    report?.({ depth: 2, runnerCalls: 20, done: false, best: other });
    await running;
    const plan = planFor(usePlanner.getState().plan, present());
    if (!plan) throw new Error("no plan");
    expect(plan.running).toBe(false);
    expect(plan.route).toBe(first);
    expect(nextStepOf(plan, present())).toBe(1);
    expect(panelMarkup()).toContain("Next shot (2 of 2)");

    // Were the route replaced anyway, Next shot would not play a step of another route.
    usePlanner.setState({ plan: { ...plan, route: other } });
    const replaced = usePlanner.getState().plan;
    if (!replaced) throw new Error("no plan");
    expect(nextStepOf(replaced, present())).toBeUndefined();
  });
});

describe("Next shot on a snooker route", () => {
  test("respots the potted colour and adds no other ball", async () => {
    useEditor.getState().openDoc(twoRedsAndTheColours());
    usePlanner.getState().setDepth(3);
    await usePlanner.getState().findRoute(fastClient(MULTI_SHOT_BUDGET));
    const steps = usePlanner.getState().plan?.route?.steps ?? [];
    expect(steps.length).toBe(3);
    const [, colourStep, redStep] = steps;
    if (!colourStep || !redStep) throw new Error("no three steps");
    const colour = colourStep.targetId;
    expect(SNOOKER_COLOURS as readonly string[]).toContain(colour);

    usePlanner.getState().useShot("route", 0);
    usePlanner.getState().nextShot();
    usePlanner.getState().nextShot();
    const after = present();
    const ids = after.balls.map((b) => b.id);
    const planned = sampleAt(redStep.result, 0);
    // Exactly the balls of the planner's position: same ids, none twice.
    expect(new Set(ids).size).toBe(ids.length);
    expect([...ids].sort()).toEqual(planned.map((b) => b.id).sort());
    expect(after.balls.filter((b) => b.kind === "red")).toHaveLength(1);
    // The potted colour is back where the planner put it.
    const back = after.balls.find((b) => b.id === colour);
    const there = planned.find((b) => b.id === colour);
    expect(back?.kind).toBe(colour);
    expect(back?.x).toBeCloseTo(there?.position.x ?? NaN, 9);
    expect(back?.y).toBeCloseTo(there?.position.y ?? NaN, 9);
    expect(after.shot).toEqual(shotPatch("cue", redStep));
    // So the editor plays step 3 exactly as planned.
    expect(simulationFor(after, NO_TUNING).outcome.result).toEqual(redStep.result);
  });
});

describe("what a plan belongs to", () => {
  test("a change of the debug-panel tuning drops the plan; the same values keep it", async () => {
    await usePlanner.getState().findRoute(fastClient());
    expect(usePlanner.getState().plan?.route).toBeDefined();
    useTuningStore.getState().setTuning({});
    expect(usePlanner.getState().plan?.route).toBeDefined();
    useTuningStore.getState().setTuning({ cushionRestitution: 0.5 });
    expect(usePlanner.getState().plan).toBeUndefined();
  });

  test("a change of player level, game or depth drops the plan and stops its search", async () => {
    const otherLevel = PLAYER_LEVELS.find((l) => l.id !== "club")?.id ?? "";
    await usePlanner.getState().findRoute(fastClient());
    usePlanner.getState().setLevel("club");
    expect(usePlanner.getState().plan).toBeDefined();
    usePlanner.getState().setLevel(otherLevel);
    expect(usePlanner.getState().plan).toBeUndefined();

    await usePlanner.getState().findRoute(fastClient());
    usePlanner.getState().setChosenState({ game: "straight" });
    expect(usePlanner.getState().plan).toBeUndefined();

    await usePlanner.getState().findRoute(fastClient());
    usePlanner.getState().setDepth(2);
    expect(usePlanner.getState().plan).toBeUndefined();

    await usePlanner.getState().findRoute(fastClient());
    usePlanner.getState().setInHand(undefined);
    expect(usePlanner.getState().plan).toBeDefined();
    usePlanner.getState().setInHand("anywhere");
    expect(usePlanner.getState().plan).toBeUndefined();
    usePlanner.getState().setInHand(undefined);

    let cancelled = 0;
    const inner = fastClient();
    const client: PlannerClient = {
      ...inner,
      cancel: () => {
        cancelled++;
        inner.cancel();
      },
    };
    const running = usePlanner.getState().findRoute(client);
    expect(usePlanner.getState().plan?.running).toBe(true);
    usePlanner.getState().setLevel("club");
    await running;
    expect(cancelled).toBe(1);
    expect(usePlanner.getState().plan).toBeUndefined();
  });

  test("the planner plays the ball of kind cue, even if the shot strikes another", () => {
    const doc: DiagramDoc = {
      ...docWith("pool-9@1", [
        ["9", "9", 0.5, 0.75],
        ["cue", "cue", 0.5, 0.25],
      ]),
      shot: { cueBallId: "9", aimAngleRad: 0, speedMps: 1, tipOffset: { side: 0, vertical: 0 } },
    };
    expect(cueBallIdOf(sceneOf(doc))).toBe("cue");
    const noCue: DiagramDoc = { ...doc, balls: doc.balls.filter((b) => b.kind !== "cue") };
    expect(cueBallIdOf(sceneOf(noCue))).toBe("9");
  });
});

describe("safeties", () => {
  test("are listed with the ball to hit and what they leave, and can be used", async () => {
    const doc = present();
    const scene = sceneOf(doc);
    const shot = { aimAngleRad: 1.2, speedMps: 1.5, tipOffset: { side: 0, vertical: 0 } };
    const result = editorRunner(scene)(scene.balls, { ballId: "cue", ...shot });
    const safety: PlannedShot = {
      kind: "safety",
      targetId: "9",
      shot,
      chance: 1,
      value: 0,
      result,
      cueStop: { x: 0.5, y: 0.5 },
      leaves: 0.12,
    };
    await usePlanner
      .getState()
      .findRoute(fixedClient({ depth: 1, runnerCalls: 10, done: true, safeties: [safety] }));
    const markup = panelMarkup();
    expect(markup).toContain("No good pot: safeties");
    expect(markup).toContain("Hit the 9 ball: leaves the opponent 12%");
    expect(markup).toContain('aria-label="Use safety 1"');
    // How to hit it: 1.5 m/s with no spin.
    expect(markup).toContain('Medium <span class="mono">(1.5 m/s)</span>');
    expect(markup).toContain(
      '<dd>None: centre ball<span class="sr-only">. Tip: Centre ball</span></dd>',
    );
    expect(markup).not.toContain("No route found");

    usePlanner.getState().useShot("safety", 0);
    // Planned shots are played with a level cue, whatever the shot before had.
    expect(present().shot).toEqual({ cueBallId: "cue", ...shot, elevationRad: 0 });
    expect(planFor(usePlanner.getState().plan, present())).toBeDefined();
  });
});

describe("rating the user's shot", () => {
  /** Cue ball, 9 and the corner at the far end on screen right, top: one straight line. */
  function straightPot(): DiagramDoc {
    const doc = docWith("pool-9@1", [["9", "9", 0.5, 0.5]]);
    const { lengthM } = sceneOf(doc).table.playingArea;
    return {
      ...doc,
      balls: [
        { id: "cue", kind: "cue", x: 0.6, y: lengthM - 0.6 },
        { id: "9", kind: "9", x: 0.3, y: lengthM - 0.3 },
      ],
      shot: {
        cueBallId: "cue",
        aimAngleRad: (3 * Math.PI) / 4,
        speedMps: 2,
        tipOffset: { side: 0, vertical: 0 },
      },
    };
  }

  test("shows the pot and the chance for the level, matching rateShot", () => {
    const doc = straightPot();
    useEditor.getState().openDoc(doc);
    usePlanner.getState().rateCurrentShot();
    const rating = ratingFor(usePlanner.getState().rating, present());
    const r = rating?.rating;
    if (!r) throw new Error("no rating");
    const scene = sceneOf(doc);
    const expected = rateShot(
      planInputOf({ scene, tuning: NO_TUNING, state: { game: "nine-ball" }, levelId: "club" }),
      { aimAngleRad: (3 * Math.PI) / 4, speedMps: 2, tipOffset: { side: 0, vertical: 0 } },
    );
    expect(r.potted).toEqual({ targetId: "9", pocketId: "corner-tl" });
    expect(r.chance).toBe(expected.chance);
    expect(r.leaves).toBe(expected.leaves);
    expect(r.chance).toBeGreaterThan(0.3);
    const markup = panelMarkup();
    expect(markup).toContain("the 9 ball in the top-right corner");
    expect(markup).toMatch(new RegExp(`${String(Math.round(r.chance * 100))}% for a club player`));
    expect(markup).toContain("the rack is over");
    expect(markup).not.toContain("strike higher");
  });

  test("goes by the rules of a cue ball in hand, and is dropped when that changes", () => {
    useEditor.getState().openDoc(docWith("pool-9@1", [["9", "9", 0.12, 0.06]]));
    const doc = present();
    const nine = doc.balls.find((b) => b.kind === "9");
    if (!nine) throw new Error("no 9");
    const cue = { id: "cue", kind: "cue" as const, x: nine.x + 0.3, y: nine.y + 0.3 };
    useEditor.getState().openDoc({
      ...doc,
      balls: [cue, nine],
      shot: {
        cueBallId: "cue",
        aimAngleRad: (-3 * Math.PI) / 4,
        speedMps: 2,
        // With draw, so that the cue ball does not follow the 9 in.
        tipOffset: { side: 0, vertical: -0.4 },
      },
    });
    const rated = () => {
      usePlanner.getState().rateCurrentShot();
      return ratingFor(usePlanner.getState().rating, present())?.rating;
    };
    expect(rated()?.judgement.reason).toBeUndefined();
    usePlanner.getState().setInHand("behind-line");
    expect(usePlanner.getState().rating).toBeUndefined();
    expect(rated()?.judgement.reason).toBe("ball-behind-line-first");
    expect(panelMarkup()).toContain("the first ball hit lies behind the head string");
  });

  test("a raised cue is part of the shot rated: it is harder", () => {
    const doc = straightPot();
    const chance = (elevationRad?: number) => {
      if (!doc.shot) throw new Error("no shot");
      const shot = elevationRad === undefined ? doc.shot : { ...doc.shot, elevationRad };
      useEditor.getState().openDoc({ ...doc, shot });
      usePlanner.getState().rateCurrentShot();
      return ratingFor(usePlanner.getState().rating, present())?.rating?.chance ?? 0;
    };
    expect(chance(0.4)).toBeLessThan(chance() - 0.02);
  });

  test("says when the cue cannot get as low as the shot asks", () => {
    const doc = straightPot();
    // A ball just behind the cue ball, and a shot with strong draw.
    const behind = doc.balls.flatMap((b) =>
      b.id === "cue" ? [{ id: "5", kind: "5" as const, x: b.x + 0.042, y: b.y - 0.042 }] : [],
    );
    useEditor.getState().openDoc({ ...doc, balls: [...doc.balls, ...behind] });
    useEditor.getState().setShot({ tipOffset: { side: 0, vertical: -0.45 } });
    usePlanner.getState().rateCurrentShot();
    const rating = ratingFor(usePlanner.getState().rating, present());
    expect(rating?.rating?.inReach).toBe(false);
  });

  test("says when the shot pots nothing or fouls, and is cleared by a change", () => {
    useEditor.getState().openDoc(straightPot());
    useEditor.getState().setShot({ aimAngleRad: Math.PI / 4 });
    usePlanner.getState().rateCurrentShot();
    expect(panelMarkup()).toMatch(/Foul: |Pots nothing\./);

    useEditor.getState().setShot({ speedMps: 1 });
    expect(ratingFor(usePlanner.getState().rating, present())).toBeUndefined();
    usePlanner.getState().docChanged(present(), undefined);
    expect(usePlanner.getState().rating).toBeUndefined();
  });
});
