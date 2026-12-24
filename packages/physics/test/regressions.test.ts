import { describe, expect, test } from "vitest";
import { BALL_BALL_FRICTION, cueEndMassKg, getTablePreset } from "@baize/tables";
import {
  buildTableGeometry,
  cushionContactDistance,
  frictionalBallBall,
  kineticEnergy,
  mathavanCushion,
  sampleAt,
  simulate,
} from "../src/index";
import type { SimInput, TableInput } from "../src/index";
import {
  BLACKBALL_6,
  BLACKBALL_BALLS,
  MEDIUM,
  POOL_9,
  POOL_BALLS,
  SNOOKER_12,
  SNOOKER_BALLS,
  checkInvariants,
  eventsOf,
} from "./helpers";

/**
 * Scenes that once broke an invariant, kept so that they cannot break again. Each was found
 * by the random property tests; the seed is noted so that the original run can be replayed
 * with BAIZE_PROPERTY_SEED.
 */
describe("regressions", () => {
  test("a slow ball touching a ball that is spinning on the spot does not wind its spin back up", () => {
    // Found with seed -1565606891. Three balls frozen in a line against the side cushion,
    // struck along the line with maximum side. Late in the shot the middle ball rolls back
    // at 8 mm/s into the cue ball, which by then has been spinning on the spot for 0.15 s.
    // The slow-contact solver read the cue ball's spin at the start of its spinning segment
    // instead of at the present time, so its spin (and the total energy) jumped back up.
    const input: SimInput = {
      table: POOL_9,
      cloth: {
        slidingFriction: 0.29999999999999916,
        rollingResistance: 0.007726659230571092,
        spinningFriction: 0.014564375476146918,
      },
      balls: [
        {
          id: "b0",
          radiusM: 0.028575,
          massKg: 0.163,
          x: 0.02761373370586951,
          y: 0.14632760781586207,
        },
        {
          id: "b1",
          radiusM: 0.028575,
          massKg: 0.163,
          x: 0.08476373370586951,
          y: 0.14632760781586207,
        },
        {
          id: "b2",
          radiusM: 0.028575,
          massKg: 0.163,
          x: 0.14191373370586952,
          y: 0.14632760781586207,
        },
      ],
      ballRestitution: 0.8000000000000007,
      shot: {
        ballId: "b0",
        aimAngleRad: 7.4e-323,
        speedMps: 1.8107099404323954,
        tipOffset: { side: 0.4999999999999995, vertical: 2.160622591386428e-176 },
      },
    };
    const result = simulate(input);
    expect(result.status).toBe("complete");
    checkInvariants(result, input);

    // The contact in question: the last ball-ball event, with the cue ball spinning.
    const last = eventsOf(result, "ball-ball").at(-1);
    if (!last) throw new Error("expected a ball-ball contact");
    const before = sampleAt(result, last.t - 1e-9).find((b) => b.id === "b0");
    const after = sampleAt(result, last.t + 1e-9).find((b) => b.id === "b0");
    if (!before || !after) throw new Error("missing cue ball");
    expect(before.state).toBe("spinning");
    expect(Math.abs(after.spin.z)).toBeLessThanOrEqual(Math.abs(before.spin.z));
    expect(kineticEnergy(result, last.t + 1e-9)).toBeLessThanOrEqual(
      kineticEnergy(result, last.t - 1e-9),
    );
  });

  test("a spinning ball squeezed between a rail and another ball does not creep into the rail", () => {
    // Found with seed 2004746535 (the napped-cloth property; the nap plays no part). Five
    // balls frozen in a line, the first 0.1 mm off the left rail, struck hard along the line.
    // The cue ball comes back to the rail with no speed left but plenty of top spin, so cloth
    // friction pushes it into the rail while the next ball keeps touching it. Every time the
    // slow-contact solver or a release gave it a new segment, the rail's hold was forgotten
    // and the ball sank another 0.1 micrometres before the rail was noticed again: over a
    // micrometre in a tenth of a second. The slow-contact solver now treats a rail that a
    // ball touches as a fixed contact, and a ball resting on a rail is held from the start of
    // every new segment.
    const y = 0.23278318092093614;
    const xs = [
      0.02455665218299512, 0.07535665218299512, 0.1261566521829951, 0.1769566521829951,
      0.22775665218299512,
    ];
    const input: SimInput = {
      table: BLACKBALL_6,
      cloth: {
        slidingFriction: 0.17085656009361513,
        rollingResistance: 0.008823133601671274,
        spinningFriction: 0.006715784967957485,
      },
      balls: xs.map((x, i) => ({
        id: `b${i}`,
        radiusM: 0.0254,
        massKg: 0.11448010973936898,
        x,
        y,
      })),
      ballRestitution: 0.9999999999999992,
      shot: {
        ballId: "b0",
        aimAngleRad: 5.794789024208769e-204,
        speedMps: 8.999999999999973,
        tipOffset: { side: 1.266818018105203e-162, vertical: 0 },
      },
      models: { ballBall: frictionalBallBall(BALL_BALL_FRICTION), cushion: mathavanCushion },
    };
    const result = simulate(input);
    expect(result.status).toBe("complete");
    checkInvariants(result, input);

    // A slow touch on a rail is only noticed 0.1 micrometres past the line, so allow that
    // much; before the fix the ball was over a micrometre past it and still sinking.
    const line = cushionContactDistance(0.0254, BLACKBALL_6.cushion.noseHeightM);
    const cue = result.tracks[0];
    if (!cue) throw new Error("missing cue ball");
    for (const s of cue.segments) expect(s.r0.x).toBeGreaterThan(line - 1.5e-7);
  });

  test("a ball held on a rail is let go where the rail ends, at a pocket", () => {
    // Found in review. A ball runs up the left rail of a snooker table towards the middle
    // pocket with spin that drives it into the rail. The rail takes that push, but only as
    // far as the rail goes: the held segment used to last 0.15 s and carry the ball 6 cm
    // straight across the mouth of the pocket with no friction pulling it in.
    const radiusM = 0.02625;
    const line = cushionContactDistance(radiusM, SNOOKER_12.cushion.noseHeightM);
    const rail = buildTableGeometry(SNOOKER_12).segments.find((s) => s.id === "rail-left-lower");
    if (!rail) throw new Error("missing rail");
    const railEndY = Math.max(rail.a.y, rail.b.y);
    const input: SimInput = {
      table: SNOOKER_12,
      cloth: { slidingFriction: 0.2, rollingResistance: 0.01, spinningFriction: 0.0127 },
      balls: [
        {
          id: "b",
          radiusM,
          massKg: 0.142,
          x: line + 1e-7,
          y: railEndY - 0.06,
          velocity: { x: 0, y: 0.8 },
          spin: { x: 0, y: -40, z: 0 },
        },
      ],
      ballRestitution: 0.92,
    };
    const result = simulate(input);
    checkInvariants(result, input);
    const track = result.tracks[0];
    if (!track) throw new Error("missing track");
    // While it is on the rail the ball is held: no acceleration across the table.
    const first = track.segments[0];
    expect(first?.state).toBe("sliding");
    expect(first?.a.x).toBe(0);
    // No held piece reaches beyond the end of the rail.
    for (const s of track.segments) {
      if (s.state !== "sliding" || s.a.x !== 0 || !Number.isFinite(s.duration)) continue;
      const endY = s.r0.y + s.duration * (s.v0.y + 0.5 * s.a.y * s.duration);
      expect(endY).toBeLessThan(railEndY + 1e-6);
    }
    // Past the rail, friction pulls it towards the pocket (-x here).
    const after = track.segments.find((s) => s.r0.y >= railEndY - 1e-9 && s.state === "sliding");
    expect(after?.a.x).toBeLessThan(-1);
  });

  test("a ball that starts on a rail, driven into it, is held from the start", () => {
    // Found in review. Without the hold the ball sank 0.1 micrometres and a slow cushion
    // contact was recorded 0.3 ms into the shot, which drew a cushion mark at its start.
    const radiusM = 0.02625;
    const line = cushionContactDistance(radiusM, SNOOKER_12.cushion.noseHeightM);
    const input: SimInput = {
      table: SNOOKER_12,
      cloth: { slidingFriction: 0.2, rollingResistance: 0.01, spinningFriction: 0.0127 },
      balls: [
        {
          id: "b",
          radiusM,
          massKg: 0.142,
          x: line,
          y: 0.6,
          velocity: { x: 0, y: 0.8 },
          spin: { x: 0, y: -40, z: 0 },
        },
      ],
      ballRestitution: 0.92,
    };
    const result = simulate(input);
    checkInvariants(result, input);
    expect(result.tracks[0]?.segments[0]?.a.x).toBe(0);
    expect(eventsOf(result, "ball-cushion").filter((e) => e.t < 0.01)).toHaveLength(0);
    for (const s of result.tracks[0]?.segments ?? []) expect(s.r0.x).toBeGreaterThan(line - 1e-9);
  });

  test("a ball that slides back through a slot of its own width does not stop the clock", () => {
    // Found by the review of the planner's combinations, once in 126,529 crowded shots. Three
    // balls frozen in a line across a middle pocket's mouth, a fourth touching the middle one.
    // The cue ball sends the fourth into the middle ball, which leaves the line by 0.8
    // micrometres, rebounds off the jaw and heads back between its two still neighbours. It
    // closes on both at 1 micrometre per second, though it would press in only 5e-12 m: every
    // impulse off one ball pushed it onto the other, 20,000 times at the same instant.
    const table = getTablePreset("chinese8-9@1");
    if (!table) throw new Error("no table");
    const x = 0.02751373370586951;
    const at = (id: string, bx: number, y: number) => ({
      id,
      x: bx,
      y,
      radiusM: 0.028575,
      massKg: 0.16300975796875,
    });
    const input: SimInput = {
      table,
      cloth: { slidingFriction: 0.2, rollingResistance: 0.01, spinningFriction: 0.0127 },
      balls: [
        at("b0", 0.6718889673077502, 0.6262285166140645),
        at("b1", x, 1.4157169444765896),
        at("b2", x, 1.3585669444765895),
        at("b3", x, 1.3014169444765895),
        at("b4", 0.0846637337058695, 1.3585669444765895),
      ],
      ballRestitution: 0.94,
      shot: {
        ballId: "b0",
        aimAngleRad: 2.2708107241310396,
        speedMps: 0.9360444944351911,
        tipOffset: { side: 0, vertical: -0.172571815084666 },
      },
      models: { ballBall: frictionalBallBall(BALL_BALL_FRICTION), cushion: mathavanCushion },
    };
    const result = simulate(input);
    expect(result.status).toBe("complete");
    expect(result.stats.eventCount).toBeLessThan(200);
    checkInvariants(result, input);
    // The middle ball really gets out of the line, on the table side.
    const end = sampleAt(result, result.durationS).find((b) => b.id === "b2");
    expect(end?.position.x).toBeGreaterThan(x);
  });

  test("the same slot, with cloth friction steering the ball into one of its neighbours", () => {
    // Found by a soak of balls frozen along a rail while fixing the scene above. The middle
    // ball comes off the rail between its two neighbours with side spin, so friction keeps
    // pushing it onto one of them: it closes on both and never slides clear on its own.
    const table = getTablePreset("blackball-6@1");
    if (!table) throw new Error("no table");
    const rail = 0.024460000000000003;
    const places: [number, number][] = [
      [0.6902, 1.3460200000000002],
      [rail, 0.27145],
      [rail, 0.32225000000000004],
      [rail, 0.37305000000000005],
      [rail, 0.42385000000000006],
      [rail, 0.47465],
      [0.07526000000000001, 0.32225000000000004],
      [0.11925000000000001, 0.37305000000000005],
    ];
    const input: SimInput = {
      table,
      cloth: { slidingFriction: 0.2, rollingResistance: 0.01, spinningFriction: 0.0127 },
      balls: places.map(([x, y], i) => ({ id: `b${i}`, x, y, radiusM: 0.0254, massKg: 0.163 })),
      ballRestitution: 0.94,
      shot: {
        ballId: "b0",
        aimAngleRad: -2.125111819599065,
        speedMps: 0.9864200592041016,
        tipOffset: { side: 0.19583274722099303, vertical: -0.1713993787765503 },
      },
      models: { ballBall: frictionalBallBall(BALL_BALL_FRICTION), cushion: mathavanCushion },
    };
    const result = simulate(input);
    expect(result.status).toBe("complete");
    expect(result.stats.eventCount).toBeLessThan(300);
    checkInvariants(result, input);
  });

  test("a slot between a pocket's jaw and a still ball does not stop the clock either", () => {
    // Found by the review of the two scenes above. The cue ball touches a jaw and a ball, and is
    // struck through between them: stopping it at the jaw left it closing on the ball, and
    // stopping it at the ball left it closing on the jaw, at time zero, for ever.
    const table = getTablePreset("pool-9@1");
    if (!table) throw new Error("no table");
    const input: SimInput = {
      table,
      cloth: { slidingFriction: 0.2, rollingResistance: 0.01, spinningFriction: 0.0127 },
      balls: [
        {
          id: "cue",
          x: 0.08134000000000001,
          y: 2.5125200000000003,
          radiusM: 0.028575,
          massKg: 0.163,
        },
        {
          id: "a",
          x: 0.07861000000000001,
          y: 2.4554400000000003,
          radiusM: 0.028575,
          massKg: 0.163,
        },
      ],
      ballRestitution: 0.94,
      shot: {
        ballId: "cue",
        aimAngleRad: -0.04729126243563378,
        speedMps: 1.577966999448836,
        tipOffset: { side: -0.08246932914480568, vertical: -0.11389357326552273 },
      },
      models: { ballBall: frictionalBallBall(BALL_BALL_FRICTION), cushion: mathavanCushion },
    };
    const result = simulate(input);
    expect(result.status).toBe("complete");
    expect(result.stats.eventCount).toBeLessThan(200);
    checkInvariants(result, input, 6e-5);
    // It really gets away: the shot is played up the table.
    expect(result.durationS).toBeGreaterThan(1);
  });

  test.each([
    {
      name: "with one ball",
      at: [
        [1.24249, 1.35878],
        [1.18534, 1.3588900000000002],
      ],
      shot: {
        aimAngleRad: 1.5723914372001648,
        speedMps: 1.797176967561245,
        tipOffset: { side: -0.04763409430161119, vertical: -0.047449310217052704 },
      },
      nap: 0.8914033078588546,
    },
    {
      name: "with two balls",
      at: [
        [1.24249, 1.18111],
        [1.18534, 1.1811],
        [1.12819, 1.1811],
      ],
      shot: {
        aimAngleRad: -1.5704354279368653,
        speedMps: 2.651984460838139,
        tipOffset: { side: 0.024073994345963003, vertical: 0.07109728883951903 },
      },
      nap: 6.202202928457409,
    },
  ])("a ball squeezed where a jaw meets a rail stays off the cushion, $name", (scene) => {
    // Found by the review of a first jaw fix that took the jaw as resting contact: pressed in
    // by less than the tolerance the ball slid past the end of the jaw, and the rail did not
    // see a contact that began beyond its own end. The ball went 0.1 to 0.3 mm into the cushion.
    const table = getTablePreset("chinese8-9@1");
    if (!table) throw new Error("no table");
    const input: SimInput = {
      table,
      cloth: {
        slidingFriction: 0.2,
        rollingResistance: 0.01,
        spinningFriction: 0.0127,
        napDrift: { directionRad: scene.nap, coefficient: 0.007 },
      },
      balls: scene.at.map(([x = 0, y = 0], i) => ({
        id: `b${i}`,
        x,
        y,
        radiusM: 0.028575,
        massKg: 0.163,
      })),
      ballRestitution: 0.94,
      shot: { ballId: "b0", ...scene.shot },
      models: { ballBall: frictionalBallBall(BALL_BALL_FRICTION), cushion: mathavanCushion },
    };
    const result = simulate(input);
    expect(result.status).toBe("complete");
    // Beside the right-hand rail, away from the pockets' mouths, for the first second.
    const { widthM, lengthM } = table.playingArea;
    const limit = widthM - cushionContactDistance(0.028575, table.cushion.noseHeightM);
    let beside = 0;
    for (let i = 0; i <= 4000; i++) {
      const cue = sampleAt(result, i / 4000)[0];
      if (!cue || cue.state === "pocketed") break;
      const { x, y } = cue.position;
      if (Math.abs(y - lengthM / 2) < 0.095 || y < 0.12 || y > lengthM - 0.12) continue;
      beside++;
      expect(x).toBeLessThan(limit + 3e-5);
    }
    expect(beside).toBeGreaterThan(100);
  });

  test("a ball pushed off the end of a rail does not go into the jaw", () => {
    // Found by the review of the scenes above; older than them. The ball touches the rail a
    // hair from its end, so it also touches the jaw's circle just outside the jaw's range.
    // Moving towards the jaw, the contact was turned down there and never looked at again.
    const table = getTablePreset("pool-9@1");
    if (!table) throw new Error("no table");
    const radiusM = 0.028575;
    const input: SimInput = {
      table,
      cloth: { slidingFriction: 0.2, rollingResistance: 0.01, spinningFriction: 0.0127 },
      balls: [
        { id: "b0", x: 0.6692673679254949, y: 0.3401628879830241, radiusM, massKg: 0.15 },
        { id: "b1", x: 0.027510000000000003, y: 1.20357, radiusM, massKg: 0.15 },
      ],
      ballRestitution: 0.94,
      shot: {
        ballId: "b0",
        aimAngleRad: 2.1690834920095887,
        speedMps: 1.4337819337844848,
        tipOffset: { side: 0.356885520555079, vertical: 0.2820372421294451 },
      },
      models: { ballBall: frictionalBallBall(BALL_BALL_FRICTION), cushion: mathavanCushion },
    };
    const result = simulate(input);
    expect(result.status).toBe("complete");
    const contact = cushionContactDistance(radiusM, table.cushion.noseHeightM);
    const { arcs } = buildTableGeometry(table);
    let deepest = 0;
    for (let i = 0; i <= 20000; i++) {
      for (const b of sampleAt(result, (i / 20000) * result.durationS)) {
        if (b.state === "pocketed") continue;
        for (const arc of arcs) {
          const x = b.position.x - arc.centre.x;
          const y = b.position.y - arc.centre.y;
          if (arc.from.x * y < arc.from.y * x || x * arc.to.y < y * arc.to.x) continue;
          deepest = Math.max(deepest, arc.radiusM + contact - Math.sqrt(x * x + y * y));
        }
      }
    }
    expect(deepest).toBeLessThan(3e-5);
  });

  test("a ball that rattles out of a middle pocket and curves back meets the rail", () => {
    // Found by the planner on a 6 ft snooker table. The cue ball comes off the jaw of the middle
    // pocket with its centre 0.9 mm behind the line of the rails and a lot of spin, runs out onto
    // the table and is turned back. The rail beside the pocket did not look at a ball that
    // started behind its line, and the ball left the table.
    const table = getTablePreset("snooker-6@1");
    if (!table) throw new Error("no table");
    const radiusM = 0.0238125;
    const massKg = 0.10600232725947523;
    const input: SimInput = {
      table,
      cloth: MEDIUM,
      balls: [
        { id: "yellow", x: 0.5743592042588961, y: 0.35931073129728214, radiusM, massKg },
        { id: "green", x: 0.28964079574110396, y: 0.35931073129728214, radiusM, massKg },
        { id: "brown", x: 0.432, y: 0.35931073129728214, radiusM, massKg },
        { id: "blue", x: 0.432, y: 0.87, radiusM, massKg },
        { id: "pink", x: 0.11914684084549286, y: 1.5873306132915102, radiusM, massKg },
        { id: "black", x: 0.432, y: 1.5820397870551974, radiusM, massKg },
        { id: "r0", x: 0.18100000582789655, y: 1.0475965384666341, radiusM, massKg },
        { id: "r2", x: 0.7540393098994391, y: 1.6179867807514965, radiusM, massKg },
        { id: "r3", x: 0.6228398813562817, y: 1.164662386264361, radiusM, massKg },
        { id: "cue", x: 0.8101732675954173, y: 0.9674969245232422, radiusM, massKg },
      ],
      ballRestitution: SNOOKER_BALLS.restitution,
      shot: {
        ballId: "cue",
        aimAngleRad: -2.9896668477744965,
        speedMps: 6.862531002008386,
        tipOffset: { side: 0, vertical: 0.4 },
        cueEndMassKg: cueEndMassKg(massKg),
      },
      models: { ballBall: frictionalBallBall(BALL_BALL_FRICTION), cushion: mathavanCushion },
    };
    const result = simulate(input);
    expect(result.status).toBe("complete");
    checkInvariants(result, input);
    const cushions = eventsOf(result, "ball-cushion").filter((e) => e.ballId === "cue");
    const jaw = cushions.findIndex((e) => e.cushionId === "jaw-middle-l-a");
    expect(cushions[jaw + 1]?.cushionId).toBe("rail-left-upper");
  });
});

describe("pockets of any shape are closed", () => {
  /** A small seeded generator (mulberry32). */
  function seeded(seed: number): () => number {
    let a = seed | 0;
    return () => {
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  test("balls shot at odd jaws never get behind a cushion", () => {
    // Facings of any angle, jaws with a point: 0.6 % of these shots used to leave the table,
    // between the end of a facing and the drop circle.
    const rand = seeded(20261224);
    let shots = 0;
    let capped = 0;
    while (shots < 1500) {
      const base = [POOL_9, SNOOKER_12, BLACKBALL_6][Math.floor(rand() * 3)] ?? POOL_9;
      const set =
        base === POOL_9 ? POOL_BALLS : base === SNOOKER_12 ? SNOOKER_BALLS : BLACKBALL_BALLS;
      const odd = (p: (typeof base.pockets)["corner"]) => ({
        ...p,
        jawRadiusM: rand() < 0.5 ? 0 : p.jawRadiusM * rand(),
        facingAngleRad: Math.PI * (0.5 + 0.49 * rand()),
      });
      const table: TableInput = {
        ...base,
        pockets: { corner: odd(base.pockets.corner), middle: odd(base.pockets.middle) },
      };
      let geometry;
      try {
        geometry = buildTableGeometry(table);
      } catch {
        continue; // A facing that never reaches the drop is refused.
      }
      if (geometry.arcs.some((a) => a.id.endsWith("-end"))) capped++;
      const { diameterM, massKg } = set.object;
      const radiusM = diameterM / 2;
      const { widthM: W, lengthM: L } = table.playingArea;
      const pocket = geometry.pockets[Math.floor(rand() * 6)];
      if (!pocket) continue;
      const x = W * (0.1 + 0.8 * rand());
      const y = L * (0.1 + 0.8 * rand());
      const across = 2.4 * pocket.radiusM * (rand() - 0.5);
      const input: SimInput = {
        table,
        cloth: MEDIUM,
        balls: [{ id: "cue", x, y, radiusM, massKg }],
        ballRestitution: set.restitution,
        shot: {
          ballId: "cue",
          aimAngleRad: Math.atan2(pocket.centre.y + across - y, pocket.centre.x - across - x),
          speedMps: 0.5 + 7 * rand(),
          tipOffset: { side: 0.7 * (rand() - 0.5), vertical: 0.7 * (rand() - 0.5) },
        },
        models: { ballBall: frictionalBallBall(BALL_BALL_FRICTION), cushion: mathavanCushion },
      };
      checkInvariants(simulate(input), input);
      shots++;
    }
    expect(capped).toBeGreaterThan(300);
  });
});
